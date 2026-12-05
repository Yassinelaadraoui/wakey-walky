package com.walkup.core

import kotlin.math.sqrt

/** Port of src/domain/steps/stepFilter.ts. See that file for the rationale. */
data class StepFilterConfig(
  val windowMs: Long = 2_000,
  val maxCadence: Double = 4.0,
  val sustainMs: Long = 3_000,
  val shakeMinVariance: Double = 8.0,
  val shakeMinFrequencyHz: Double = 3.5,
  val minAccelSamples: Int = 20,
)

data class StepCounts(val accepted: Int, val rejected: Int)

class StepFilter(private val cfg: StepFilterConfig = StepFilterConfig()) {
  private class Increment(val t: Long, val n: Int)
  private class Accel(val t: Long, val mag: Double)

  private var last: Long? = null
  private val increments = ArrayDeque<Increment>()
  private val accel = ArrayDeque<Accel>()
  private var overCadenceSince: Long? = null
  private var accepted = 0
  private var rejected = 0
  private var lastStepAt: Long? = null

  val lastCumulative: Long? get() = last

  fun start(baselineCumulative: Long) {
    last = baselineCumulative
    increments.clear(); accel.clear()
    overCadenceSince = null; lastStepAt = null
    accepted = 0; rejected = 0
  }

  fun restore(lastCumulative: Long, counts: StepCounts) {
    start(lastCumulative)
    accepted = counts.accepted; rejected = counts.rejected
  }

  fun onAccel(tMs: Long, x: Float, y: Float, z: Float) {
    accel.addLast(Accel(tMs, sqrt((x * x + y * y + z * z).toDouble())))
    val cutoff = tMs - cfg.windowMs
    while (accel.isNotEmpty() && accel.first().t < cutoff) accel.removeFirst()
  }

  fun onSteps(tMs: Long, cumulative: Long): StepCounts {
    val prev = last ?: cumulative
    // Counter reset (reboot mid-session): the new value is fresh steps from 0.
    val delta = (if (cumulative < prev) cumulative else cumulative - prev).toInt()
    last = cumulative
    if (delta <= 0) return snapshot()

    increments.addLast(Increment(tMs, delta))
    val cutoff = tMs - cfg.windowMs
    while (increments.isNotEmpty() && increments.first().t < cutoff) increments.removeFirst()
    val cadence = increments.sumOf { it.n } / (cfg.windowMs / 1000.0)

    if (cadence > cfg.maxCadence) {
      if (overCadenceSince == null) overCadenceSince = tMs
    } else {
      overCadenceSince = null
    }
    val since = overCadenceSince
    val suspect = since != null && tMs - since >= cfg.sustainMs
    if (suspect && looksLikeShaking()) {
      rejected += delta
    } else {
      accepted += delta
      lastStepAt = tMs
    }
    return snapshot()
  }

  fun isWalking(nowMs: Long): Boolean = lastStepAt?.let { nowMs - it <= 3_000 } ?: false

  fun snapshot() = StepCounts(accepted, rejected)

  private fun looksLikeShaking(): Boolean {
    if (accel.size < cfg.minAccelSamples) return false
    val mean = accel.sumOf { it.mag } / accel.size
    val variance = accel.sumOf { (it.mag - mean) * (it.mag - mean) } / accel.size
    if (variance < cfg.shakeMinVariance) return false
    var crossings = 0
    var prev = accel.first().mag - mean
    for (i in 1 until accel.size) {
      val cur = accel[i].mag - mean
      if ((prev < 0 && cur >= 0) || (prev >= 0 && cur < 0)) crossings++
      prev = cur
    }
    val durationS = (accel.last().t - accel.first().t) / 1000.0
    if (durationS <= 0) return false
    return crossings / 2.0 / durationS >= cfg.shakeMinFrequencyHz
  }
}
