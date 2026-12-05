package com.walkup.alarm

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.media.AudioAttributes
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.walkup.core.HapticPattern
import com.walkup.core.StepCounts
import com.walkup.core.StepFilter
import com.walkup.core.StepFilterConfig
import kotlin.random.Random

/** Escalating vibration. Re-armed on each stage change; war mode adds random jitter. */
class Haptics(context: Context) {
  private val vibrator: Vibrator =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) context.service<VibratorManager>().defaultVibrator
    else @Suppress("DEPRECATION") context.service<Vibrator>()
  private var current: HapticPattern? = null

  fun play(p: HapticPattern) {
    if (p == current) return
    current = p
    val timings = ArrayList<Long>()
    val amps = ArrayList<Int>()
    val amp = (p.intensity * 255).toInt().coerceIn(1, 255)
    // Build ~8 bursts with jitter so the pattern isn't perfectly regular, then repeat it.
    repeat(8) {
      repeat(p.pulses) { i ->
        timings += p.onMs; amps += amp
        val jitter = if (p.jitterMs > 0) Random.nextLong(-p.jitterMs / 2, p.jitterMs) else 0L
        timings += if (i < p.pulses - 1) 120L else maxOf(p.offMs / 2, p.offMs + jitter)
        amps += 0
      }
    }
    val effect = if (vibrator.hasAmplitudeControl()) VibrationEffect.createWaveform(timings.toLongArray(), amps.toIntArray(), 0)
    else VibrationEffect.createWaveform(timings.toLongArray(), 0)
    if (Build.VERSION.SDK_INT >= 33) {
      vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM))
    } else {
      @Suppress("DEPRECATION")
      vibrator.vibrate(effect, AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build())
    }
  }

  fun pause() { current = null; vibrator.cancel() }
  fun stop() = pause()
}

/** War-mode torch strobe at ~2.5 Hz (below the 3 Hz photosensitivity guideline). */
class Torch(context: Context) {
  private val cm = context.service<CameraManager>()
  private val cameraId: String? = runCatching {
    cm.cameraIdList.firstOrNull { cm.getCameraCharacteristics(it).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true }
  }.getOrNull()
  private val handler = Handler(Looper.getMainLooper())
  private var on = false
  private var running = false

  private val tick = object : Runnable {
    override fun run() {
      if (!running) return
      on = !on
      set(on)
      handler.postDelayed(this, if (on) 120 else 280)
    }
  }

  fun setEnabled(enabled: Boolean) {
    if (enabled == running || cameraId == null) return
    running = enabled
    if (enabled) handler.post(tick) else { handler.removeCallbacks(tick); set(false) }
  }

  private fun set(v: Boolean) { runCatching { cm.setTorchMode(cameraId!!, v) } }
}

/**
 * Step counting: TYPE_STEP_COUNTER (cumulative since boot, low power) with
 * TYPE_STEP_DETECTOR as a fallback, plus the accelerometer for the anti-cheat filter.
 */
class StepSensor(context: Context, config: StepFilterConfig, private val onCounts: (StepCounts, Long) -> Unit) : SensorEventListener {
  private val sm = context.service<SensorManager>()
  private val counter = sm.getDefaultSensor(Sensor.TYPE_STEP_COUNTER)
  private val detector = sm.getDefaultSensor(Sensor.TYPE_STEP_DETECTOR)
  private val accel = sm.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
  val filter = StepFilter(config)
  private var detectorTotal = 0L
  private var started = false
  private var restoreFrom: Pair<Long?, StepCounts>? = null

  val available get() = counter != null || detector != null

  /** Pass the persisted state when resuming a session after the process was killed. */
  fun start(restore: Pair<Long?, StepCounts>? = null) {
    restoreFrom = restore
    started = false
    counter?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_FASTEST, 0) }
    if (counter == null) detector?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_FASTEST) }
    accel?.let { sm.registerListener(this, it, SensorManager.SENSOR_DELAY_GAME) }
  }

  fun stop() = sm.unregisterListener(this)

  override fun onSensorChanged(e: SensorEvent) {
    val now = SystemClock.elapsedRealtime()
    when (e.sensor.type) {
      Sensor.TYPE_ACCELEROMETER -> filter.onAccel(now, e.values[0], e.values[1], e.values[2])
      Sensor.TYPE_STEP_COUNTER, Sensor.TYPE_STEP_DETECTOR -> {
        val cumulative = if (e.sensor.type == Sensor.TYPE_STEP_COUNTER) e.values[0].toLong() else ++detectorTotal
        if (!started) {
          started = true
          val r = restoreFrom
          // First reading becomes the baseline: only steps after the alarm fired count.
          if (r != null) filter.restore(r.first ?: cumulative, r.second) else filter.start(cumulative)
          if (r == null || r.first == null) { onCounts(filter.snapshot(), cumulative); return }
        }
        onCounts(filter.onSteps(now, cumulative), cumulative)
      }
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) {}
}
