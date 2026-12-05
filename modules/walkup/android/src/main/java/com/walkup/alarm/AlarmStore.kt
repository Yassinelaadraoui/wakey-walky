package com.walkup.alarm

import android.content.Context
import com.walkup.core.EscalationPlan
import com.walkup.core.RingState
import com.walkup.core.SafetyConfig
import com.walkup.core.StepFilterConfig
import org.json.JSONArray
import org.json.JSONObject

/** One alarm as JS sent it (NativeAlarmSpec in src/platform/types.ts). */
data class AlarmSpec(
  val id: String,
  val hour: Int,
  val minute: Int,
  val days: List<Int>,
  val label: String,
  val stepGoal: Int,
  val dismissMethod: String,
  val planJson: JSONObject,
) {
  val plan: EscalationPlan get() = EscalationPlan.fromJson(planJson)

  fun toJson() = JSONObject().apply {
    put("id", id); put("hour", hour); put("minute", minute); put("days", JSONArray(days)); put("label", label)
    put("stepGoal", stepGoal); put("dismissMethod", dismissMethod); put("plan", planJson)
  }

  companion object {
    fun fromJson(o: JSONObject) = AlarmSpec(
      o.getString("id"), o.getInt("hour"), o.getInt("minute"),
      o.getJSONArray("days").let { d -> (0 until d.length()).map { d.getInt(it) } },
      o.optString("label", ""), o.getInt("stepGoal"), o.getString("dismissMethod"), o.getJSONObject("plan"),
    )
  }
}

/** Persisted snapshot of a ringing session so a killed process resumes where it was. */
data class PersistedSession(
  val spec: AlarmSpec,
  val state: RingState,
  val plan: EscalationPlan,
  val planJson: JSONObject,
  val startedAtElapsedRealtime: Long,
  val bootCount: Int,
  val lastCumulativeSteps: Long?,
)

/**
 * The native mirror of the alarm list plus ring config, active session and wake
 * logs not yet imported by JS. Lives in device-protected storage so it can be
 * read at LOCKED_BOOT_COMPLETED, before the user unlocks the phone.
 */
class AlarmStore(context: Context) {
  private val prefs = context.createDeviceProtectedStorageContext()
    .getSharedPreferences("walkup_native", Context.MODE_PRIVATE)

  fun saveAlarms(alarms: List<AlarmSpec>) =
    prefs.edit().putString(KEY_ALARMS, JSONArray(alarms.map { it.toJson() }).toString()).commit()

  fun alarms(): List<AlarmSpec> = prefs.getString(KEY_ALARMS, null)?.let { s ->
    JSONArray(s).let { a -> (0 until a.length()).map { AlarmSpec.fromJson(a.getJSONObject(it)) } }
  } ?: emptyList()

  fun alarm(id: String) = alarms().firstOrNull { it.id == id } ?: testAlarm()?.takeIf { it.id == id }

  /** One-shot "test alarm" (Settings > Test alarm). Kept apart so rescheduling never touches it. */
  fun saveTestAlarm(spec: AlarmSpec?) {
    if (spec == null) prefs.edit().remove(KEY_TEST_ALARM).commit()
    else prefs.edit().putString(KEY_TEST_ALARM, spec.toJson().toString()).commit()
  }

  fun testAlarm(): AlarmSpec? = prefs.getString(KEY_TEST_ALARM, null)?.let { runCatching { AlarmSpec.fromJson(JSONObject(it)) }.getOrNull() }

  fun saveConfig(config: JSONObject) = prefs.edit().putString(KEY_CONFIG, config.toString()).commit()

  fun safety(): SafetyConfig = config()?.optJSONObject("safety")?.let(SafetyConfig::fromJson) ?: SafetyConfig()

  fun stepFilterConfig(): StepFilterConfig = config()?.optJSONObject("stepFilter")?.let { o ->
    StepFilterConfig(
      o.optLong("windowMs", 2_000), o.optDouble("maxCadence", 4.0), o.optLong("sustainMs", 3_000),
      o.optDouble("shakeMinVariance", 8.0), o.optDouble("shakeMinFrequencyHz", 3.5), o.optInt("minAccelSamples", 20),
    )
  } ?: StepFilterConfig()

  private fun config(): JSONObject? = prefs.getString(KEY_CONFIG, null)?.let(::JSONObject)

  fun saveSession(s: PersistedSession?) {
    if (s == null) {
      prefs.edit().remove(KEY_SESSION).commit()
      return
    }
    val o = JSONObject().apply {
      put("spec", s.spec.toJson()); put("state", s.state.toJson(0.0)); put("plan", s.planJson)
      put("startedAtElapsed", s.startedAtElapsedRealtime); put("bootCount", s.bootCount)
      put("lastCumulative", s.lastCumulativeSteps ?: JSONObject.NULL)
    }
    // commit(): synchronous, because the process may be killed right after.
    prefs.edit().putString(KEY_SESSION, o.toString()).commit()
  }

  fun session(): PersistedSession? = prefs.getString(KEY_SESSION, null)?.let { str ->
    runCatching {
      val o = JSONObject(str)
      val planJson = o.getJSONObject("plan")
      PersistedSession(
        AlarmSpec.fromJson(o.getJSONObject("spec")), RingState.fromJson(o.getJSONObject("state")),
        EscalationPlan.fromJson(planJson), planJson, o.getLong("startedAtElapsed"), o.getInt("bootCount"),
        if (o.isNull("lastCumulative")) null else o.getLong("lastCumulative"),
      )
    }.getOrNull()
  }

  fun appendWakeLog(log: JSONObject) {
    val arr = JSONArray(prefs.getString(KEY_LOGS, "[]"))
    arr.put(log)
    prefs.edit().putString(KEY_LOGS, arr.toString()).commit()
  }

  fun consumeWakeLogs(): JSONArray {
    val arr = JSONArray(prefs.getString(KEY_LOGS, "[]"))
    prefs.edit().putString(KEY_LOGS, "[]").commit()
    return arr
  }

  companion object {
    private const val KEY_ALARMS = "alarms"
    private const val KEY_TEST_ALARM = "test_alarm"
    private const val KEY_CONFIG = "config"
    private const val KEY_SESSION = "session"
    private const val KEY_LOGS = "wake_logs"
  }
}
