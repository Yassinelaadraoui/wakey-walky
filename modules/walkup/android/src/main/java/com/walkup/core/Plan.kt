package com.walkup.core

import org.json.JSONArray
import org.json.JSONObject

/** Mirror of src/domain/escalation/types.ts. Parsed from the JSON JS sends over the bridge. */
data class Bed(val sample: String, val gain: Double, val pan: Double)

data class EventSpec(
  val samples: List<String>,
  val ratePerMin: Double,
  val pan: Pair<Double, Double>,
  val pitch: Pair<Double, Double>,
  val gain: Pair<Double, Double>,
  val minGapMs: Double,
  val sequence: String?,
  val near: Boolean,
)

data class HapticPattern(val onMs: Long, val offMs: Long, val pulses: Int, val intensity: Double, val jitterMs: Long)

data class StageGain(val from: Double, val to: Double, val curve: String, val rampMs: Double?)

data class Stage(
  val id: String,
  val startMs: Double,
  val durationMs: Double?,
  val gain: StageGain,
  val beds: List<Bed>,
  val events: List<EventSpec>,
  val haptics: HapticPattern,
  val flash: Boolean,
)

data class EscalationPlan(
  val seed: Int,
  val masterCap: Double,
  val fadeInMs: Double,
  val duckWhileWalking: Boolean,
  val stages: List<Stage>,
) {
  fun withSeed(newSeed: Int) = copy(seed = newSeed)

  companion object {
    fun fromJson(o: JSONObject): EscalationPlan = EscalationPlan(
      seed = o.getLong("seed").toInt(),
      masterCap = o.getDouble("masterCap"),
      fadeInMs = o.optDouble("fadeInMs", 0.0),
      duckWhileWalking = o.optBoolean("duckWhileWalking", false),
      stages = o.getJSONArray("stages").objects().map(::stageFromJson),
    )

    private fun stageFromJson(s: JSONObject): Stage {
      val g = s.getJSONObject("gain")
      val h = s.getJSONObject("haptics")
      return Stage(
        id = s.getString("id"),
        startMs = s.getDouble("startMs"),
        durationMs = if (s.isNull("durationMs")) null else s.getDouble("durationMs"),
        gain = StageGain(g.getDouble("from"), g.getDouble("to"), g.getString("curve"), if (g.has("rampMs")) g.getDouble("rampMs") else null),
        beds = s.getJSONArray("beds").objects().map { Bed(it.getString("sample"), it.getDouble("gain"), it.getDouble("pan")) },
        events = s.getJSONArray("events").objects().map { e ->
          EventSpec(
            samples = e.getJSONArray("samples").strings(),
            ratePerMin = e.getDouble("ratePerMin"),
            pan = e.getJSONArray("pan").pair(),
            pitch = e.getJSONArray("pitch").pair(),
            gain = e.getJSONArray("gain").pair(),
            minGapMs = e.getDouble("minGapMs"),
            sequence = if (e.has("sequence")) e.getString("sequence") else null,
            near = e.optBoolean("near", false),
          )
        },
        haptics = HapticPattern(h.getLong("onMs"), h.getLong("offMs"), h.getInt("pulses"), h.getDouble("intensity"), h.getLong("jitterMs")),
        flash = s.getBoolean("flash"),
      )
    }
  }
}

internal fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
internal fun JSONArray.strings(): List<String> = (0 until length()).map { getString(it) }
internal fun JSONArray.pair(): Pair<Double, Double> = Pair(getDouble(0), getDouble(1))
