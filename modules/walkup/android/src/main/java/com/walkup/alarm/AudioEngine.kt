package com.walkup.alarm

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.util.Log
import com.walkup.core.EscalationPlan
import com.walkup.core.EventScheduler
import com.walkup.core.ScheduledEvent
import com.walkup.core.Timeline
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.sin

/**
 * Small software mixer on a single AudioTrack (USAGE_ALARM, 48 kHz stereo float).
 *
 * - Beds: looping samples for the current stage, crossfaded on stage change.
 * - One-shots: from EventScheduler (same seeded schedule as JS), with
 *   equal-power pan, pitch by resampling, per-event gain, and bed ducking for booms.
 * - Master gain from Timeline.gainAt, smoothed per block to avoid zipper noise.
 *
 * AudioTrack instead of Oboe: no NDK/C++ toolchain, and latency doesn't matter for an alarm.
 */
class AudioEngine(private val context: Context) {
  private val sampleRate = 48_000
  private val blockFrames = 960 // 20 ms
  private val samples = HashMap<String, FloatArray?>() // interleaved stereo at 48 kHz, null = missing
  private val am = context.service<AudioManager>()

  @Volatile private var plan: EscalationPlan? = null
  @Volatile private var elapsedMs = 0.0
  @Volatile var audible = true
  @Volatile var walking = false
  @Volatile private var running = false

  private var thread: Thread? = null
  private var track: AudioTrack? = null
  private var events: List<ScheduledEvent> = emptyList()
  private var nextEvent = 0
  private var scheduledUntil = 0.0
  private val voices = ArrayList<Voice>()
  private val beds = HashMap<String, BedVoice>()
  private var smoothedGain = 0.0
  private var duck = 1.0
  private var originalAlarmVolume = -1

  private class Voice(val data: FloatArray, val rate: Double, val gl: Float, val gr: Float) {
    var pos = 0.0
  }

  private class BedVoice(val data: FloatArray, val pan: Double, val gain: Double) {
    var pos = 0
    var fade = 0.0 // 0..1, ramps towards target
    var target = 1.0
  }

  fun start(plan: EscalationPlan, startElapsedMs: Double) {
    stop()
    this.plan = plan
    this.elapsedMs = startElapsedMs
    events = EventScheduler.schedule(plan, startElapsedMs + 10 * 60_000.0)
    scheduledUntil = startElapsedMs + 10 * 60_000.0
    nextEvent = events.indexOfFirst { it.atMs >= startElapsedMs }.let { if (it < 0) events.size else it }
    raiseAlarmStreamVolume()

    val attrs = AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()
    val format = AudioFormat.Builder()
      .setEncoding(AudioFormat.ENCODING_PCM_FLOAT)
      .setSampleRate(sampleRate)
      .setChannelMask(AudioFormat.CHANNEL_OUT_STEREO)
      .build()
    val minBuf = AudioTrack.getMinBufferSize(sampleRate, AudioFormat.CHANNEL_OUT_STEREO, AudioFormat.ENCODING_PCM_FLOAT)
    val t = AudioTrack.Builder()
      .setAudioAttributes(attrs)
      .setAudioFormat(format)
      .setBufferSizeInBytes(maxOf(minBuf, blockFrames * 2 * 4 * 4))
      .setTransferMode(AudioTrack.MODE_STREAM)
      .build()
    forceSpeaker(t)
    t.play()
    track = t
    running = true
    thread = Thread({ loop(t) }, "walkup-audio").apply { priority = Thread.MAX_PRIORITY; start() }
  }

  /** Called by the ring service on each tick with the session clock. */
  fun update(elapsedMs: Double) {
    this.elapsedMs = elapsedMs
  }

  /** Re-route to the speaker when headphones / Bluetooth connect or disconnect. */
  fun onRouteChanged() {
    track?.let(::forceSpeaker)
  }

  fun stop() {
    running = false
    thread?.join(500)
    thread = null
    track?.runCatching { stop(); release() }
    track = null
    voices.clear(); beds.clear()
    smoothedGain = 0.0
    restoreAlarmStreamVolume()
  }

  /** Short victory jingle on the same alarm stream, then release. */
  fun playVictory() {
    val data = sample("victory_chime") ?: return
    Thread {
      val attrs = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
      val format = AudioFormat.Builder().setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setSampleRate(sampleRate).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build()
      val t = AudioTrack.Builder().setAudioAttributes(attrs).setAudioFormat(format).setBufferSizeInBytes(data.size * 4).setTransferMode(AudioTrack.MODE_STATIC).build()
      val scaled = FloatArray(data.size) { data[it] * 0.6f }
      t.write(scaled, 0, scaled.size, AudioTrack.WRITE_BLOCKING)
      t.play()
      Thread.sleep(data.size / 2 * 1000L / sampleRate + 200)
      t.release()
    }.start()
  }

  private fun loop(t: AudioTrack) {
    val out = FloatArray(blockFrames * 2)
    var clock = elapsedMs
    var lastStage: String? = null
    while (running) {
      val p = plan ?: break
      // Follow the service clock but advance smoothly between ticks.
      clock = if (kotlin.math.abs(elapsedMs - clock) > 500) elapsedMs else clock + blockFrames * 1000.0 / sampleRate
      val stage = Timeline.stageAt(p, clock)
      if (stage.id != lastStage) {
        switchBeds(stage.beds.map { it.sample to (it.pan to it.gain) })
        lastStage = stage.id
      }
      if (clock + 60_000 > scheduledUntil) extendSchedule(p)
      while (nextEvent < events.size && events[nextEvent].atMs <= clock) {
        trigger(events[nextEvent]); nextEvent++
      }

      val target = if (audible) Timeline.gainAt(p, clock, walking) else 0.0
      mix(out, target)
      t.write(out, 0, out.size, AudioTrack.WRITE_BLOCKING)
    }
  }

  /** Extends the event list another 10 minutes; the schedule is deterministic, so earlier events are identical. */
  private fun extendSchedule(p: EscalationPlan) {
    val lastFired = if (nextEvent > 0) events[nextEvent - 1].atMs else -1L
    val firedCount = events.subList(0, nextEvent).count { it.atMs == lastFired }
    scheduledUntil += 10 * 60_000.0
    events = EventScheduler.schedule(p, scheduledUntil)
    val firstSame = events.indexOfFirst { it.atMs >= lastFired }.let { if (it < 0) events.size else it }
    nextEvent = if (lastFired < 0) firstSame else minOf(events.size, firstSame + firedCount)
  }

  private fun switchBeds(next: List<Pair<String, Pair<Double, Double>>>) {
    val wanted = next.map { it.first }.toSet()
    beds.values.forEach { it.target = 0.0 } // fade out old beds
    for ((id, pg) in next) {
      val existing = beds[id]
      if (existing != null) existing.target = 1.0
      else sample(id)?.let { beds[id] = BedVoice(it, pg.first, pg.second) }
    }
    beds.entries.removeIf { it.key !in wanted && it.value.fade <= 0.0 && it.value.target == 0.0 }
  }

  private fun trigger(e: ScheduledEvent) {
    val data = sample(e.sample) ?: return
    val angle = (e.pan + 1) * PI / 4 // equal-power pan
    val rate = 2.0.pow(e.pitch / 12.0)
    if (e.role == "boom" || e.role == "guaranteed") duck = 0.35
    if (voices.size >= MAX_VOICES) voices.removeAt(0)
    voices += Voice(data, rate, (cos(angle) * e.gain).toFloat(), (sin(angle) * e.gain).toFloat())
  }

  private fun mix(out: FloatArray, targetGain: Double) {
    java.util.Arrays.fill(out, 0f)
    val frames = out.size / 2
    val gStart = smoothedGain
    val gEnd = gStart + (targetGain - gStart) * 0.25 // ~80 ms time constant at 20 ms blocks
    smoothedGain = gEnd
    val duckStart = duck
    duck = minOf(1.0, duck + 0.02) // recover over ~1 s

    for (bed in beds.values) {
      val fadeStep = (bed.target - bed.fade) / 25.0 // ~0.5 s crossfade
      val angle = (bed.pan + 1) * PI / 4
      val gl = cos(angle) * bed.gain
      val gr = sin(angle) * bed.gain
      for (i in 0 until frames) {
        val f = (bed.fade + fadeStep * i / frames).toFloat()
        out[2 * i] += bed.data[bed.pos] * gl.toFloat() * f * duckStart.toFloat()
        out[2 * i + 1] += bed.data[bed.pos + 1] * gr.toFloat() * f * duckStart.toFloat()
        bed.pos += 2
        if (bed.pos >= bed.data.size - 1) bed.pos = 0
      }
      bed.fade = (bed.fade + fadeStep).coerceIn(0.0, 1.0)
    }
    beds.entries.removeIf { it.value.target == 0.0 && it.value.fade <= 0.001 }

    val it = voices.iterator()
    while (it.hasNext()) {
      val v = it.next()
      val len = v.data.size / 2
      for (i in 0 until frames) {
        val idx = v.pos.toInt()
        if (idx >= len - 1) break
        val frac = (v.pos - idx).toFloat()
        val l = v.data[2 * idx] * (1 - frac) + v.data[2 * idx + 2] * frac
        val r = v.data[2 * idx + 1] * (1 - frac) + v.data[2 * idx + 3] * frac
        out[2 * i] += l * v.gl
        out[2 * i + 1] += r * v.gr
        v.pos += v.rate
      }
      if (v.pos.toInt() >= len - 1) it.remove()
    }

    for (i in 0 until frames) {
      val g = (gStart + (gEnd - gStart) * i / frames).toFloat()
      out[2 * i] = softClip(out[2 * i] * g)
      out[2 * i + 1] = softClip(out[2 * i + 1] * g)
    }
  }

  /** Transparent below 0.8, smoothly saturating above, so stacked explosions never hard-clip. */
  private fun softClip(x: Float): Float {
    val a = kotlin.math.abs(x)
    if (a <= 0.8f) return x
    val y = 0.8f + 0.2f * kotlin.math.tanh((a - 0.8f) / 0.2f)
    return if (x < 0) -y else y
  }

  /** Loads assets/audio/<id>.wav once. Missing files (placeholders not generated yet) return null. */
  private fun sample(id: String): FloatArray? = samples.getOrPut(id) {
    runCatching { context.assets.open("audio/$id.wav").use { WavDecoder.decode(it.readBytes(), sampleRate) } }
      .onFailure { Log.w(AlarmScheduler.TAG, "Missing sample $id: ${it.message}") }
      .getOrNull()
  }

  private fun forceSpeaker(t: AudioTrack) {
    val speaker = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
    if (speaker != null) t.setPreferredDevice(speaker)
  }

  /**
   * The alarm stream's system volume goes to max for the session and is restored
   * afterwards. The user's safety cap is enforced by our own gain (plan.masterCap
   * inside Timeline.gainAt), so the cap holds whatever the system volume was.
   */
  private fun raiseAlarmStreamVolume() {
    runCatching {
      originalAlarmVolume = am.getStreamVolume(AudioManager.STREAM_ALARM)
      am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
    }
  }

  private fun restoreAlarmStreamVolume() {
    if (originalAlarmVolume >= 0) runCatching { am.setStreamVolume(AudioManager.STREAM_ALARM, originalAlarmVolume, 0) }
    originalAlarmVolume = -1
  }

  companion object {
    private const val MAX_VOICES = 24
  }
}

/** Minimal RIFF/WAVE decoder: 16-bit PCM, mono or stereo, any rate (linearly resampled to the target). */
object WavDecoder {
  fun decode(bytes: ByteArray, targetRate: Int): FloatArray {
    val buf = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
    require(String(bytes, 0, 4) == "RIFF" && String(bytes, 8, 4) == "WAVE") { "not a WAV file" }
    var pos = 12
    var channels = 1
    var rate = targetRate
    var bits = 16
    var dataStart = -1
    var dataLen = 0
    while (pos + 8 <= bytes.size) {
      val id = String(bytes, pos, 4)
      val len = buf.getInt(pos + 4)
      if (id == "fmt ") {
        channels = buf.getShort(pos + 10).toInt()
        rate = buf.getInt(pos + 12)
        bits = buf.getShort(pos + 22).toInt()
      } else if (id == "data") {
        dataStart = pos + 8
        dataLen = minOf(len, bytes.size - dataStart)
        break
      }
      pos += 8 + len + (len and 1)
    }
    require(dataStart >= 0 && bits == 16) { "unsupported WAV (need 16-bit PCM)" }
    val frames = dataLen / (2 * channels)
    val src = FloatArray(frames * 2)
    for (i in 0 until frames) {
      val l = buf.getShort(dataStart + i * 2 * channels) / 32768f
      val r = if (channels > 1) buf.getShort(dataStart + i * 2 * channels + 2) / 32768f else l
      src[2 * i] = l; src[2 * i + 1] = r
    }
    if (rate == targetRate) return src
    val outFrames = (frames.toLong() * targetRate / rate).toInt()
    val out = FloatArray(outFrames * 2)
    val step = rate.toDouble() / targetRate
    for (i in 0 until outFrames) {
      val p = i * step
      val idx = p.toInt().coerceAtMost(frames - 2)
      val f = (p - idx).toFloat()
      out[2 * i] = src[2 * idx] * (1 - f) + src[2 * idx + 2] * f
      out[2 * i + 1] = src[2 * idx + 1] * (1 - f) + src[2 * idx + 3] * f
    }
    return out
  }
}
