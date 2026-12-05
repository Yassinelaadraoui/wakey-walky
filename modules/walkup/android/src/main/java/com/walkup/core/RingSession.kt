package com.walkup.core

import org.json.JSONObject

/** Port of src/domain/ring/session.ts (the ring state machine) and the safety constants it uses. */
data class SafetyConfig(
  val autoStopEnabled: Boolean = true,
  val autoStopMinutes: Int = 15,
  val emergencyStopEnabled: Boolean = true,
  val photosensitivityMode: Boolean = false,
) {
  companion object {
    fun fromJson(o: JSONObject) = SafetyConfig(
      o.optBoolean("autoStopEnabled", true),
      o.optInt("autoStopMinutes", 15),
      o.optBoolean("emergencyStopEnabled", true),
      o.optBoolean("photosensitivityMode", false),
    )
  }
}

object Safety {
  const val EMERGENCY_AVAILABLE_AFTER_MS = 10 * 60_000L
  const val EMERGENCY_HOLD_MS = 10_000L
  const val PREVIEW_MAX_MS = 10_000L

  fun autoStopMs(c: SafetyConfig): Long = c.autoStopMinutes.coerceIn(5, 30) * 60_000L
}

private val STAGE_RANK = mapOf("gentle" to 0, "annoyed" to 1, "alarmed" to 2, "war" to 3)

data class RingState(
  val alarmId: String,
  val preview: Boolean,
  val status: String, // ringing | interrupted | victory | stopped
  val dismissMethod: String, // steps | math
  val firedAt: Long,
  val elapsedMs: Long,
  val stepGoal: Int,
  val steps: Int,
  val rejectedSteps: Int,
  val stage: String,
  val stageReached: String,
  val mathSolved: Int,
  val emergencyAvailable: Boolean,
  val outcome: String?,
  val stopReason: String?,
  val endedAt: Long?,
) {
  val active get() = status == "ringing" || status == "interrupted"
  val audible get() = status == "ringing"

  fun toJson(gain: Double): JSONObject = JSONObject().apply {
    put("alarmId", alarmId); put("preview", preview); put("status", status); put("dismissMethod", dismissMethod)
    put("firedAt", firedAt); put("elapsedMs", elapsedMs); put("stepGoal", stepGoal); put("steps", steps)
    put("rejectedSteps", rejectedSteps); put("stage", stage); put("stageReached", stageReached)
    put("mathSolved", mathSolved); put("emergencyAvailable", emergencyAvailable)
    put("outcome", outcome ?: JSONObject.NULL); put("stopReason", stopReason ?: JSONObject.NULL)
    put("endedAt", endedAt ?: JSONObject.NULL); put("gain", gain)
  }

  companion object {
    fun start(alarmId: String, firedAt: Long, stepGoal: Int, dismissMethod: String, plan: EscalationPlan, preview: Boolean): RingState {
      val stage = Timeline.stageAt(plan, 0.0).id
      return RingState(alarmId, preview, "ringing", dismissMethod, firedAt, 0, stepGoal, 0, 0, stage, stage, 0, false, null, null, null)
    }

    fun fromJson(o: JSONObject) = RingState(
      o.getString("alarmId"), o.getBoolean("preview"), o.getString("status"), o.getString("dismissMethod"),
      o.getLong("firedAt"), o.getLong("elapsedMs"), o.getInt("stepGoal"), o.getInt("steps"), o.getInt("rejectedSteps"),
      o.getString("stage"), o.getString("stageReached"), o.getInt("mathSolved"), o.getBoolean("emergencyAvailable"),
      if (o.isNull("outcome")) null else o.getString("outcome"),
      if (o.isNull("stopReason")) null else o.getString("stopReason"),
      if (o.isNull("endedAt")) null else o.getLong("endedAt"),
    )
  }
}

sealed class RingEvent {
  data class Tick(val elapsedMs: Long) : RingEvent()
  data class Steps(val accepted: Int, val rejected: Int) : RingEvent()
  data class MathSolved(val required: Int) : RingEvent()
  data class EmergencyHold(val heldMs: Long) : RingEvent()
  data class Interruption(val active: Boolean) : RingEvent()
  object PreviewDismiss : RingEvent()
}

object RingReducer {
  fun reduce(s: RingState, e: RingEvent, plan: EscalationPlan, safety: SafetyConfig): RingState {
    if (!s.active) return s
    return when (e) {
      is RingEvent.Tick -> {
        val elapsed = maxOf(s.elapsedMs, e.elapsedMs)
        val stage = Timeline.stageAt(plan, elapsed.toDouble()).id
        val reached = if (STAGE_RANK.getValue(stage) > STAGE_RANK.getValue(s.stageReached)) stage else s.stageReached
        val next = s.copy(
          elapsedMs = elapsed, stage = stage, stageReached = reached,
          emergencyAvailable = !s.preview && safety.emergencyStopEnabled && elapsed >= Safety.EMERGENCY_AVAILABLE_AFTER_MS,
        )
        when {
          s.preview && elapsed >= Safety.PREVIEW_MAX_MS -> stop(next, "preview")
          !s.preview && safety.autoStopEnabled && elapsed >= Safety.autoStopMs(safety) -> stop(next, "auto_stop")
          else -> next
        }
      }
      is RingEvent.Steps -> {
        val next = s.copy(steps = maxOf(s.steps, e.accepted), rejectedSteps = maxOf(s.rejectedSteps, e.rejected))
        if (s.dismissMethod == "steps" && next.steps >= s.stepGoal) win(next, "goal") else next
      }
      is RingEvent.MathSolved -> {
        if (s.dismissMethod != "math") s
        else s.copy(mathSolved = s.mathSolved + 1).let { if (it.mathSolved >= e.required) win(it, "math") else it }
      }
      is RingEvent.EmergencyHold ->
        if (s.emergencyAvailable && e.heldMs >= Safety.EMERGENCY_HOLD_MS) stop(s, "emergency_stop") else s
      is RingEvent.Interruption -> s.copy(status = if (e.active) "interrupted" else "ringing")
      RingEvent.PreviewDismiss -> if (s.preview) stop(s, "preview") else s
    }
  }

  private fun win(s: RingState, outcome: String) =
    s.copy(status = "victory", outcome = if (s.preview) null else outcome, endedAt = s.firedAt + s.elapsedMs)

  private fun stop(s: RingState, reason: String) =
    s.copy(status = "stopped", stopReason = reason, outcome = if (reason == "preview") null else reason, endedAt = s.firedAt + s.elapsedMs)
}
