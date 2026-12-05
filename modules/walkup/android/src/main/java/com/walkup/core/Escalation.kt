package com.walkup.core

/**
 * Ports of src/domain/escalation/timeline.ts and scheduler.ts. Uses StrictMath
 * (fdlibm, like V8) for log so event times match the JS vectors bit for bit.
 */
object Timeline {
  const val WAR_DENSITY_RAMP_MS = 120_000.0
  const val WAR_DENSITY_MAX_BOOST = 0.5

  fun stageAt(plan: EscalationPlan, tMs: Double): Stage {
    val t = maxOf(0.0, tMs)
    for (i in plan.stages.indices.reversed()) if (t >= plan.stages[i].startMs) return plan.stages[i]
    return plan.stages[0]
  }

  fun rampProgress(stage: Stage, tMs: Double): Double {
    val length = stage.durationMs ?: stage.gain.rampMs ?: 0.0
    if (length <= 0) return 1.0
    return ((tMs - stage.startMs) / length).coerceIn(0.0, 1.0)
  }

  fun gainAt(plan: EscalationPlan, tMs: Double, walking: Boolean = false): Double {
    val t = maxOf(0.0, tMs)
    val stage = stageAt(plan, t)
    val p = rampProgress(stage, t)
    val (from, to) = stage.gain.from to stage.gain.to
    var g = if (stage.gain.curve == "exp" && from > 0 && to > 0) from * StrictMath.pow(to / from, p) else from + (to - from) * p
    if (plan.fadeInMs > 0 && t < plan.fadeInMs) g *= t / plan.fadeInMs
    if (plan.duckWhileWalking && walking) g *= 0.5
    return (g * plan.masterCap).coerceIn(0.0, 1.0)
  }

  fun densityMultiplier(stage: Stage, tMs: Double): Double {
    if (stage.id != "war") return 1.0
    val p = ((tMs - stage.startMs) / WAR_DENSITY_RAMP_MS).coerceIn(0.0, 1.0)
    return 1 + WAR_DENSITY_MAX_BOOST * p
  }
}

data class ScheduledEvent(
  val atMs: Long,
  val stage: String,
  val sample: String,
  val pan: Double,
  val pitch: Double,
  val gain: Double,
  val role: String,
)

object EventScheduler {
  const val NEAR_HIT_MAX_GAP_MS = 25_000L
  const val BOMB_WHISTLE_MS = 2_200L
  private val BOMB_GAP_RANGE = 600.0 to 1_400.0

  private fun stageEnd(stage: Stage, untilMs: Double): Double =
    if (stage.durationMs == null) untilMs else minOf(untilMs, stage.startMs + stage.durationMs)

  private fun eventsForSpec(plan: EscalationPlan, stage: Stage, spec: EventSpec, index: Int, untilMs: Double): List<ScheduledEvent> {
    val rng = Mulberry32(Rng.deriveSeed(plan.seed, "${stage.id}:$index"))
    val out = ArrayList<ScheduledEvent>()
    val end = stageEnd(stage, untilMs)
    var t = stage.startMs
    while (true) {
      val meanMs = 60_000.0 / (spec.ratePerMin * Timeline.densityMultiplier(stage, t))
      val extraMeanMs = maxOf(meanMs - spec.minGapMs, meanMs * 0.25)
      val u = rng.next()
      val interval = spec.minGapMs - StrictMath.log(1 - u) * extraMeanMs
      t += interval
      if (t >= end) break
      val sample = spec.samples[Math.floor(rng.next() * spec.samples.size).toInt()]
      val pan = Rng.round(rng.uniform(spec.pan.first, spec.pan.second), 3)
      val pitch = Rng.round(rng.uniform(spec.pitch.first, spec.pitch.second), 2)
      val gain = Rng.round(rng.uniform(spec.gain.first, spec.gain.second), 3)
      val atMs = Rng.jsRound(t).toLong()
      if (spec.sequence == "bomb_drop") {
        val gap = Rng.jsRound(rng.uniform(BOMB_GAP_RANGE.first, BOMB_GAP_RANGE.second)).toLong()
        out += ScheduledEvent(atMs, stage.id, "war_bomb_whistle", pan, 0.0, Rng.round(gain * 0.8, 3), "whistle")
        out += ScheduledEvent(atMs + BOMB_WHISTLE_MS + gap, stage.id, sample, pan, pitch, gain, "boom")
      } else {
        out += ScheduledEvent(atMs, stage.id, sample, pan, pitch, gain, "oneshot")
      }
    }
    return out
  }

  private fun isNearHit(e: ScheduledEvent, plan: EscalationPlan): Boolean {
    if (e.role == "whistle") return false
    if (e.role == "guaranteed" || e.role == "boom") return true
    val stage = plan.stages.firstOrNull { it.id == e.stage } ?: return false
    return stage.events.any { it.near && it.samples.contains(e.sample) }
  }

  /** All one-shots from ring start until [untilMs], sorted. Same algorithm as scheduleEvents() in JS. */
  fun schedule(plan: EscalationPlan, untilMs: Double): List<ScheduledEvent> {
    var events = ArrayList<ScheduledEvent>()
    for (stage in plan.stages) {
      if (stage.startMs >= untilMs) break
      stage.events.forEachIndexed { i, spec -> events.addAll(eventsForSpec(plan, stage, spec, i, untilMs)) }
    }
    events = ArrayList(events.filter { it.atMs < untilMs })

    val war = plan.stages.firstOrNull { it.id == "war" }
    if (war != null && war.startMs < untilMs) {
      val rng = Mulberry32(Rng.deriveSeed(plan.seed, "war:guaranteed"))
      val nearTimes = events.filter { it.stage == "war" && isNearHit(it, plan) }.map { it.atMs }.sorted()
      var last = war.startMs.toLong()
      var i = 0
      while (last + NEAR_HIT_MAX_GAP_MS < untilMs) {
        while (i < nearTimes.size && nearTimes[i] <= last) i++
        val nextNear = if (i < nearTimes.size) nearTimes[i] else Long.MAX_VALUE
        if (nextNear == Long.MAX_VALUE || nextNear - last > NEAR_HIT_MAX_GAP_MS) {
          last += NEAR_HIT_MAX_GAP_MS
          val variant = 1 + Math.floor(rng.next() * 3).toInt()
          events += ScheduledEvent(
            atMs = last,
            stage = "war",
            sample = "war_explosion_close_$variant",
            pan = Rng.round(rng.uniform(-0.8, 0.8), 3),
            pitch = Rng.round(rng.uniform(-3.0, 1.0), 2),
            gain = 1.0,
            role = "guaranteed",
          )
        } else {
          last = nextNear
        }
      }
    }
    return events.sortedWith(compareBy<ScheduledEvent> { it.atMs }.thenBy { it.sample }.thenBy { it.role })
  }
}
