package com.walkup.alarm

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.hardware.Sensor
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.interfaces.permissions.PermissionsResponseListener
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject

/**
 * JS bridge. Implements the WalkUpNative contract in src/platform/types.ts.
 * Registered as "WalkUp"; session updates are sent as the "onSession" event.
 */
class WalkUpModule : Module() {
  private val context: Context get() = appContext.reactContext ?: throw IllegalStateException("No React context")
  private val prefs get() = context.getSharedPreferences("walkup_permissions", Context.MODE_PRIVATE)
  private val sessionListener: (JSONObject) -> Unit = { snap ->
    sendEvent("onSession", snap.toMap())
    appContext.currentActivity?.let { a -> a.runOnUiThread { applyLockScreenFlags(a, snap.optString("status") in ACTIVE) } }
  }

  override fun definition() = ModuleDefinition {
    Name("WalkUp")
    Events("onSession")

    OnCreate { RingService.listeners.add(sessionListener) }
    OnDestroy { RingService.listeners.remove(sessionListener) }

    // When the full-screen intent opens the app over the lock screen, show it there and wake the screen.
    OnActivityEntersForeground {
      val active = RingService.lastSnapshot?.optString("status") in ACTIVE
      appContext.currentActivity?.let { applyLockScreenFlags(it, active) }
    }

    AsyncFunction("syncAlarms") { alarms: List<Map<String, Any?>>, config: Map<String, Any?> ->
      val store = AlarmStore(context)
      store.saveConfig(JSONObject(config))
      val specs = alarms.map { AlarmSpec.fromJson(JSONObject(it)) }
      AlarmScheduler(context).sync(specs).map { s ->
        mapOf("alarmId" to s.alarmId, "nextFireAt" to s.nextFireAt.toDouble(), "mechanism" to "alarm_manager", "exact" to s.exact)
      }
    }

    AsyncFunction("scheduleTestAlarm") { spec: Map<String, Any?>, config: Map<String, Any?>, delayMs: Double ->
      AlarmStore(context).saveConfig(JSONObject(config))
      val s = AlarmScheduler(context).scheduleTest(AlarmSpec.fromJson(JSONObject(spec)), delayMs.toLong())
      DiagLog.i(context, "test alarm scheduled in ${delayMs.toLong() / 1000}s (exact=${s.exact})")
      s.nextFireAt.toDouble()
    }

    AsyncFunction("getDiagnostics") {
      val sched = AlarmScheduler(context)
      val am = context.service<android.app.AlarmManager>()
      val next = am.nextAlarmClock
      val pm = context.service<PowerManager>()
      val nm = context.service<NotificationManager>()
      buildString {
        appendLine("device: ${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT})")
        appendLine("exact alarms allowed: ${sched.canScheduleExact()}")
        appendLine("next system alarm clock: ${next?.let { java.util.Date(it.triggerTime) } ?: "none"}")
        appendLine("notifications enabled: ${nm.areNotificationsEnabled()}")
        if (Build.VERSION.SDK_INT >= 34) appendLine("full-screen intents allowed: ${nm.canUseFullScreenIntent()}")
        appendLine("battery optimization ignored: ${pm.isIgnoringBatteryOptimizations(context.packageName)}")
        appendLine("native alarms: ${AlarmStore(context).alarms().joinToString { "${it.id.take(8)} ${it.hour}:${"%02d".format(it.minute)} days=${it.days}" }.ifEmpty { "none" }}")
        appendLine("--- log ---")
        append(DiagLog.read(context))
      }
    }

    AsyncFunction("clearDiagnostics") { DiagLog.clear(context) }

    AsyncFunction("getActiveSession") {
      val snap = RingService.lastSnapshot ?: AlarmStore(context).session()?.state?.toJson(0.0)?.also {
        // Session persisted but service not running (e.g. killed): bring it back.
        if (it.optString("status") in ACTIVE) RingService.resume(context)
      }
      snap?.toMap()
    }

    AsyncFunction("startPreview") { spec: Map<String, Any?>, config: Map<String, Any?> ->
      RingService.startSpec(context, JSONObject(spec), JSONObject(config), preview = true)
    }

    AsyncFunction("ringNow") { spec: Map<String, Any?>, config: Map<String, Any?> ->
      RingService.startSpec(context, JSONObject(spec), JSONObject(config), preview = false)
    }

    AsyncFunction("submitMathSolved") { required: Int -> RingService.instance?.mathSolved(required) }
    AsyncFunction("emergencyStop") { heldMs: Double -> RingService.instance?.emergencyHold(heldMs.toLong()) }
    AsyncFunction("dismissPreview") { RingService.instance?.dismissPreview() }
    AsyncFunction("acknowledgeEnd") {
      val snap = RingService.lastSnapshot
      if (snap == null || snap.optString("status") !in ACTIVE) RingService.lastSnapshot = null
      appContext.currentActivity?.let { a -> a.runOnUiThread { applyLockScreenFlags(a, false) } }
    }

    AsyncFunction("consumeWakeLogs") {
      val arr = AlarmStore(context).consumeWakeLogs()
      (0 until arr.length()).map { arr.getJSONObject(it).toMap() }
    }

    AsyncFunction("getDeviceInfo") {
      val sm = context.service<SensorManager>()
      mapOf(
        "platform" to "android",
        "osVersion" to Build.VERSION.RELEASE,
        "pedometerAvailable" to (sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER) != null || sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR) != null),
        "alarmKitAvailable" to false,
        "manufacturer" to Build.MANUFACTURER,
        "isSimulator" to (Build.FINGERPRINT.contains("generic") || Build.MODEL.contains("sdk_gphone")),
      )
    }

    AsyncFunction("getPermissions") { allPermissions() }

    AsyncFunction("requestPermission") { kind: String, promise: Promise ->
      val runtime = runtimePermission(kind)
      if (runtime != null && state(kind) != "granted") {
        val perms = appContext.permissions
        if (perms == null) return@AsyncFunction promise.resolve(state(kind))
        prefs.edit().putBoolean("asked_$kind", true).apply()
        perms.askForPermissions(PermissionsResponseListener { result ->
          promise.resolve(if (result[runtime]?.status == PermissionsStatus.GRANTED) "granted" else "denied")
        }, runtime)
      } else {
        if (state(kind) != "granted" && state(kind) != "unavailable") openSettings(kind)
        promise.resolve(state(kind))
      }
    }

    AsyncFunction("openSystemSettings") { kind: String -> openSettings(kind) }
  }

  // ---- Permissions -------------------------------------------------------------

  private fun runtimePermission(kind: String): String? = when (kind) {
    "motion" -> if (Build.VERSION.SDK_INT >= 29) Manifest.permission.ACTIVITY_RECOGNITION else null
    "notifications" -> if (Build.VERSION.SDK_INT >= 33) Manifest.permission.POST_NOTIFICATIONS else null
    else -> null
  }

  private fun allPermissions() = listOf("motion", "notifications", "exactAlarms", "fullScreenIntent", "batteryOptimization", "alarmKit", "criticalAlerts")
    .associateWith { state(it) }

  private fun state(kind: String): String {
    val runtime = runtimePermission(kind)
    if (runtime != null) {
      return when {
        context.checkSelfPermission(runtime) == PackageManager.PERMISSION_GRANTED -> "granted"
        prefs.getBoolean("asked_$kind", false) -> "denied"
        else -> "undetermined"
      }
    }
    val nm = context.service<NotificationManager>()
    return when (kind) {
      "motion" -> "granted" // below API 29 no runtime permission is needed
      "notifications" -> if (nm.areNotificationsEnabled()) "granted" else "denied"
      "exactAlarms" -> if (AlarmScheduler(context).canScheduleExact()) "granted" else "denied"
      "fullScreenIntent" -> if (Build.VERSION.SDK_INT < 34 || nm.canUseFullScreenIntent()) "granted" else "denied"
      "batteryOptimization" ->
        if (context.service<PowerManager>().isIgnoringBatteryOptimizations(context.packageName)) "granted" else "undetermined"
      else -> "unavailable" // alarmKit, criticalAlerts are iOS-only
    }
  }

  private fun openSettings(kind: String) {
    val pkg = Uri.parse("package:${context.packageName}")
    val intent = when (kind) {
      "exactAlarms" -> if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, pkg) else null
      "fullScreenIntent" -> if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, pkg) else null
      // The general list screen (not the direct request dialog) keeps us within Play's battery-optimization policy.
      "batteryOptimization" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
      "notifications" -> Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
      else -> null
    } ?: Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkg)
    val activity = appContext.currentActivity
    if (activity != null) activity.startActivity(intent)
    else context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
  }

  // ---- Lock screen -------------------------------------------------------------

  private fun applyLockScreenFlags(activity: Activity, ringing: Boolean) {
    activity.setShowWhenLocked(ringing)
    activity.setTurnScreenOn(ringing)
    if (ringing) activity.window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    else activity.window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
  }

  companion object {
    private val ACTIVE = setOf("ringing", "interrupted")
  }
}

internal fun JSONObject.toMap(): Map<String, Any?> = keys().asSequence().associateWith { k -> unwrap(opt(k)) }

private fun unwrap(v: Any?): Any? = when (v) {
  JSONObject.NULL, null -> null
  is JSONObject -> v.toMap()
  is JSONArray -> (0 until v.length()).map { unwrap(v.opt(it)) }
  is Long -> v.toDouble()
  is Int -> v.toDouble()
  else -> v
}
