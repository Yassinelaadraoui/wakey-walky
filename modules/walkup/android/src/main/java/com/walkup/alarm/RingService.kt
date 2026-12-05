package com.walkup.alarm

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import com.walkup.core.EscalationPlan
import com.walkup.core.RingEvent
import com.walkup.core.RingReducer
import com.walkup.core.RingState
import com.walkup.core.Safety
import com.walkup.core.SafetyConfig
import com.walkup.core.StepCounts
import com.walkup.core.Timeline
import org.json.JSONObject
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Foreground service that owns a ring session end to end: audio, haptics,
 * torch, step counting, the state machine, persistence and the full-screen
 * notification. It keeps running when the UI is closed, swiped away or killed.
 *
 * Keep-alive layers:
 *  1. Foreground service (type mediaPlayback) + partial wake lock.
 *  2. START_STICKY: the OS restarts it after a kill; state is restored from AlarmStore.
 *  3. Watchdog: while ringing, an exact alarm 60 s ahead restarts the service if
 *     it died; it is pushed forward on every persist and cancelled at the end.
 *  4. Dismissed notification is re-posted; the full-screen intent re-launches the UI.
 */
class RingService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private lateinit var store: AlarmStore
  private lateinit var audio: AudioEngine
  private lateinit var haptics: Haptics
  private lateinit var torch: Torch
  private var steps: StepSensor? = null
  private var wakeLock: PowerManager.WakeLock? = null
  private var focusRequest: AudioFocusRequest? = null
  private val am by lazy { service<AudioManager>() }

  private var spec: AlarmSpec? = null
  private var plan: EscalationPlan? = null
  private var planJson: JSONObject? = null
  private var safety = SafetyConfig()
  private var state: RingState? = null
  private var startedAtElapsed = 0L
  private var lastCumulative: Long? = null
  private var focusLost = false
  private var tickCount = 0

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    installCrashLogger(applicationContext)
    store = AlarmStore(this)
    audio = AudioEngine(this)
    haptics = Haptics(this)
    torch = Torch(this)
    createChannel()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    // Must call startForeground within a few seconds of startForegroundService().
    try {
      goForeground()
    } catch (t: Throwable) {
      DiagLog.e(this, "startForeground failed", t)
    }
    DiagLog.i(this, "service command: ${intent?.action ?: "sticky restart"}")
    try {
      when (intent?.action) {
        ACTION_RING -> {
          val id = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID)
          val alarm = id?.let { store.alarm(it) }
          runCatching { AlarmScheduler(this).let { s -> id?.let(s::onRung) } }.onFailure { DiagLog.e(this, "reschedule after ring failed", it) }
          if (state?.active == true) DiagLog.i(this, "alarm $id fired during an active session; ignored")
          else if (alarm != null) begin(alarm, preview = false)
          else {
            // The native list didn't know this alarm: ring anyway with the system tone rather than stay silent.
            DiagLog.e(this, "alarm $id fired but its spec is missing; using the system alarm tone")
            FallbackAlarm.start(this, Safety.autoStopMs(store.safety()))
          }
        }
        ACTION_START_SPEC -> {
          val alarm = AlarmSpec.fromJson(JSONObject(intent.getStringExtra(EXTRA_SPEC)!!))
          intent.getStringExtra(EXTRA_CONFIG)?.let { store.saveConfig(JSONObject(it)) }
          if (state?.active != true) begin(alarm, preview = intent.getBooleanExtra(EXTRA_PREVIEW, false))
        }
        ACTION_REPOST -> if (state?.active == true) postNotification(force = true)
        else -> if (state?.active != true) restoreOrStop() // ACTION_RESUME or sticky restart (null intent)
      }
    } catch (t: Throwable) {
      DiagLog.e(this, "ring start failed (${intent?.action})", t)
      if (intent?.action == ACTION_RING || intent?.action == ACTION_RESUME) FallbackAlarm.start(this)
    }
    return START_STICKY
  }

  // ---- Session lifecycle ----------------------------------------------------

  private fun begin(alarm: AlarmSpec, preview: Boolean) {
    val firedAt = System.currentTimeMillis()
    val p = alarm.plan.withSeed(firedAt.toInt())
    val pj = JSONObject(alarm.planJson.toString()).put("seed", firedAt.toInt().toLong() and 0xffffffffL)
    spec = alarm; plan = p; planJson = pj
    safety = store.safety()
    startedAtElapsed = SystemClock.elapsedRealtime()
    lastCumulative = null
    state = RingState.start(alarm.id, firedAt, alarm.stepGoal, alarm.dismissMethod, p, preview)
    DiagLog.i(this, "ring session started: ${alarm.id}${if (preview) " (preview)" else ""}")
    persist() // before anything that could fail, so a restart resumes this session
    startEngines(0.0, null)
    emit()
  }

  private fun restoreOrStop() {
    val saved = store.session()
    if (saved == null || !saved.state.active) return stopIfIdle()
    spec = saved.spec; plan = saved.plan; planJson = saved.planJson
    safety = store.safety()
    val s = saved.state
    // Same boot: elapsedRealtime is monotonic. After a reboot, fall back to wall clock.
    val elapsed = if (saved.bootCount == bootCount()) SystemClock.elapsedRealtime() - saved.startedAtElapsedRealtime
    else System.currentTimeMillis() - s.firedAt
    startedAtElapsed = SystemClock.elapsedRealtime() - elapsed
    lastCumulative = if (saved.bootCount == bootCount()) saved.lastCumulativeSteps else null
    state = s
    Log.i(AlarmScheduler.TAG, "Resuming ring session ${s.alarmId} at ${elapsed / 1000}s with ${s.steps} steps")
    startEngines(elapsed.toDouble(), lastCumulative to StepCounts(s.steps, s.rejectedSteps))
    dispatch(RingEvent.Tick(elapsed))
  }

  private fun startEngines(elapsedMs: Double, restore: Pair<Long?, StepCounts>?) {
    val p = plan ?: return
    // Each part is isolated: a sensor or audio failure must never leave the alarm silent.
    step("wake lock") { acquireWakeLock() }
    step("audio focus") { requestFocus() }
    step("route callback") { am.registerAudioDeviceCallback(deviceCallback, handler) }
    val audioOk = step("audio engine") { audio.start(p, elapsedMs) }
    if (audioOk) FallbackAlarm.stop() else FallbackAlarm.start(this, Safety.autoStopMs(safety))
    val s = state!!
    if (s.dismissMethod == "steps") {
      step("step sensor") {
        steps = StepSensor(this, store.stepFilterConfig()) { counts, cumulative ->
          lastCumulative = cumulative
          handler.post { dispatch(RingEvent.Steps(counts.accepted, counts.rejected)) }
        }.also { it.start(restore) }
      }
    }
    handler.removeCallbacks(ticker)
    handler.post(ticker)
    step("notification") { postNotification(force = true) }
  }

  private inline fun step(name: String, block: () -> Unit): Boolean =
    try { block(); true } catch (t: Throwable) { DiagLog.e(this, "$name failed", t); false }

  private val ticker = object : Runnable {
    override fun run() {
      val s = state ?: return
      if (!s.active) return
      val elapsed = SystemClock.elapsedRealtime() - startedAtElapsed
      val inCall = am.mode == AudioManager.MODE_IN_CALL || am.mode == AudioManager.MODE_IN_COMMUNICATION || am.mode == AudioManager.MODE_RINGTONE
      val interrupted = inCall || focusLost
      if (interrupted != (s.status == "interrupted")) dispatch(RingEvent.Interruption(interrupted))
      dispatch(RingEvent.Tick(elapsed))
      tickCount++
      if (tickCount % 8 == 0) persist()            // every 2 s
      if (tickCount % 8 == 4) postNotification()   // every 2 s, offset
      if (tickCount % 120 == 0 && focusLost && !inCall) requestFocus() // retry focus every 30 s
      handler.postDelayed(this, TICK_MS)
    }
  }

  private fun dispatch(e: RingEvent) {
    val s = state ?: return
    val p = plan ?: return
    val next = RingReducer.reduce(s, e, p, safety)
    if (next == s) return
    state = next
    applyEffects(next)
    if (!next.active) finish(next) else emit()
  }

  private fun applyEffects(s: RingState) {
    val p = plan ?: return
    audio.update(s.elapsedMs.toDouble())
    audio.audible = s.audible
    audio.walking = steps?.filter?.isWalking(SystemClock.elapsedRealtime()) ?: false
    val stage = Timeline.stageAt(p, s.elapsedMs.toDouble())
    if (s.audible) haptics.play(stage.haptics) else haptics.pause()
    torch.setEnabled(s.audible && stage.flash && !safety.photosensitivityMode && !s.preview)
  }

  private fun finish(s: RingState) {
    DiagLog.i(this, "ring session ended: ${s.alarmId} status=${s.status}")
    FallbackAlarm.stop()
    handler.removeCallbacks(ticker)
    audio.stop()
    haptics.stop()
    torch.setEnabled(false)
    steps?.stop(); steps = null
    runCatching { am.unregisterAudioDeviceCallback(deviceCallback) }
    abandonFocus()
    cancelWatchdog()
    if (s.status == "victory") audio.playVictory()
    if (s.outcome != null) {
      store.appendWakeLog(JSONObject().apply {
        put("id", "${s.alarmId}-${s.firedAt}"); put("alarmId", s.alarmId); put("firedAt", s.firedAt)
        put("dismissedAt", s.endedAt ?: System.currentTimeMillis()); put("stepsTaken", s.steps)
        put("rejectedSteps", s.rejectedSteps); put("stageReached", s.stageReached); put("outcome", s.outcome)
      })
    }
    store.saveSession(null)
    emit() // final snapshot stays in `lastSnapshot` until JS acknowledges it
    stopForeground(STOP_FOREGROUND_REMOVE)
    releaseWakeLock()
    state = null
    handler.postDelayed({ stopSelf() }, 3_000) // let the victory chime finish
  }

  private fun stopIfIdle() {
    if (state?.active == true) return
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  // ---- Commands from JS ------------------------------------------------------

  fun mathSolved(required: Int) = handler.post { dispatch(RingEvent.MathSolved(required)) }
  fun emergencyHold(heldMs: Long) = handler.post { dispatch(RingEvent.EmergencyHold(heldMs)) }
  fun dismissPreview() = handler.post { dispatch(RingEvent.PreviewDismiss) }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // User swiped the app away from Recents: keep ringing and bring the UI back.
    if (state?.active == true) postNotification(force = true)
  }

  override fun onDestroy() {
    handler.removeCallbacksAndMessages(null)
    if (state?.active == true) persist() // the watchdog / START_STICKY will bring us back
    instance = null
    super.onDestroy()
  }

  // ---- Persistence & watchdog -----------------------------------------------

  private fun persist() {
    val s = state ?: return
    val sp = spec ?: return
    store.saveSession(PersistedSession(sp, s, plan!!, planJson!!, startedAtElapsed, bootCount(), lastCumulative))
    if (s.active) armWatchdog()
  }

  private fun watchdogIntent() = PendingIntent.getBroadcast(
    this, 0x5741,
    Intent(this, SystemEventReceiver::class.java).setAction(ACTION_WATCHDOG),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  private fun armWatchdog() {
    val alarmManager = service<AlarmManager>()
    val at = System.currentTimeMillis() + 60_000
    runCatching {
      if (Build.VERSION.SDK_INT < 31 || alarmManager.canScheduleExactAlarms()) alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, watchdogIntent())
      else alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, watchdogIntent())
    }
  }

  private fun cancelWatchdog() = service<AlarmManager>().cancel(watchdogIntent())

  private fun bootCount(): Int = Settings.Global.getInt(contentResolver, Settings.Global.BOOT_COUNT, 0)

  // ---- Audio focus & routing -------------------------------------------------

  private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
    // Only a transient loss (incoming call, voice assistant) pauses the alarm. A permanent
    // loss (another media app) or a duck request is ignored: the alarm keeps full volume.
    focusLost = change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT
  }

  private fun requestFocus() {
    val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
      .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
      .setOnAudioFocusChangeListener(focusListener, handler)
      .setWillPauseWhenDucked(false)
      .build()
    focusRequest = req
    am.requestAudioFocus(req) // USAGE_ALARM plays even if focus is refused; calls are detected via audio mode
    focusLost = false
  }

  private fun abandonFocus() { focusRequest?.let { am.abandonAudioFocusRequest(it) }; focusRequest = null }

  /** Headphones or Bluetooth connected/disconnected: force output back to the phone speaker. */
  private val deviceCallback = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = audio.onRouteChanged()
    override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = audio.onRouteChanged()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    wakeLock = service<PowerManager>()
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "WalkUp:ring")
      .apply { acquire(45 * 60_000L) } // hard upper bound; auto-stop max is 30 min
  }

  private fun releaseWakeLock() { wakeLock?.takeIf { it.isHeld }?.release(); wakeLock = null }

  // ---- Notification ----------------------------------------------------------

  private var lastNotified = 0L

  private fun createChannel() {
    val nm = service<NotificationManager>()
    val channel = NotificationChannel(CHANNEL_ID, "Ringing alarms", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Shows the alarm and step counter while an alarm is ringing"
      setSound(null, null) // audio comes from our own engine on the alarm stream
      enableVibration(false)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      setBypassDnd(true) // only effective if the user grants DND access; alarms category already passes by default
    }
    nm.createNotificationChannel(channel)
  }

  private fun buildNotification(): Notification {
    val s = state
    val launch = (packageManager.getLaunchIntentForPackage(packageName) ?: Intent())
      .setData(Uri.parse("walkup://ring"))
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    val content = PendingIntent.getActivity(this, 1, launch, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    val deleted = PendingIntent.getBroadcast(this, 2, Intent(this, NotificationDismissedReceiver::class.java), PendingIntent.FLAG_IMMUTABLE)
    val stageName = mapOf("gentle" to "Gentle Morning", "annoyed" to "Annoyed", "alarmed" to "Alarmed", "war" to "WAR MODE")[s?.stage] ?: ""
    val text = when {
      s == null -> "Alarm"
      s.dismissMethod == "math" -> "Solve ${3 - s.mathSolved} more problems to stop it · $stageName"
      else -> "${s.steps} / ${s.stepGoal} steps · $stageName"
    }
    return Notification.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle(if (s?.preview == true) "Alarm preview" else spec?.label?.ifBlank { null } ?: "Walk to stop the alarm")
      .setContentText(text)
      .setProgress(s?.stepGoal ?: 0, s?.steps ?: 0, false)
      .setCategory(Notification.CATEGORY_ALARM)
      .setVisibility(Notification.VISIBILITY_PUBLIC)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setContentIntent(content)
      .setFullScreenIntent(content, true)
      .setDeleteIntent(deleted)
      .build()
  }

  private fun goForeground() {
    if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    else startForeground(NOTIFICATION_ID, buildNotification())
  }

  private fun postNotification(force: Boolean = false) {
    val now = SystemClock.elapsedRealtime()
    if (!force && now - lastNotified < 1_500) return
    lastNotified = now
    service<NotificationManager>().notify(NOTIFICATION_ID, buildNotification())
  }

  // ---- Events to JS ----------------------------------------------------------

  private fun emit() {
    val s = state ?: return
    val gain = plan?.let { Timeline.gainAt(it, s.elapsedMs.toDouble()) } ?: 0.0
    val snap = s.toJson(gain)
    lastSnapshot = snap
    listeners.forEach { runCatching { it(snap) } }
  }

  companion object {
    @Volatile private var crashLoggerInstalled = false

    /** Records an uncaught crash in the diagnostics log, then lets the default handler run. */
    fun installCrashLogger(context: Context) {
      if (crashLoggerInstalled) return
      crashLoggerInstalled = true
      val previous = Thread.getDefaultUncaughtExceptionHandler()
      Thread.setDefaultUncaughtExceptionHandler { thread, t ->
        DiagLog.e(context, "CRASH in ${thread.name}", t)
        previous?.uncaughtException(thread, t)
      }
    }

    const val ACTION_RING = "com.walkup.alarm.RING"
    const val ACTION_START_SPEC = "com.walkup.alarm.START_SPEC"
    const val ACTION_RESUME = "com.walkup.alarm.RESUME"
    const val ACTION_REPOST = "com.walkup.alarm.REPOST"
    const val ACTION_WATCHDOG = "com.walkup.alarm.WATCHDOG"
    const val EXTRA_SPEC = "spec"
    const val EXTRA_CONFIG = "config"
    const val EXTRA_PREVIEW = "preview"
    private const val CHANNEL_ID = "walkup_ringing"
    private const val NOTIFICATION_ID = 0x5755
    private const val TICK_MS = 250L

    @Volatile var instance: RingService? = null
      private set

    /** Last snapshot, kept after the session ends until JS calls acknowledgeEnd(). */
    @Volatile var lastSnapshot: JSONObject? = null
    val listeners = CopyOnWriteArraySet<(JSONObject) -> Unit>()

    fun startRing(context: Context, alarmId: String) = context.startForegroundService(
      Intent(context, RingService::class.java).setAction(ACTION_RING).putExtra(AlarmScheduler.EXTRA_ALARM_ID, alarmId),
    )

    fun startSpec(context: Context, spec: JSONObject, config: JSONObject, preview: Boolean) = context.startForegroundService(
      Intent(context, RingService::class.java).setAction(ACTION_START_SPEC)
        .putExtra(EXTRA_SPEC, spec.toString()).putExtra(EXTRA_CONFIG, config.toString()).putExtra(EXTRA_PREVIEW, preview),
    )

    fun resume(context: Context) = context.startForegroundService(Intent(context, RingService::class.java).setAction(ACTION_RESUME))

    fun repostNotification(context: Context) {
      if (instance != null) context.startService(Intent(context, RingService::class.java).setAction(ACTION_REPOST))
    }
  }
}
