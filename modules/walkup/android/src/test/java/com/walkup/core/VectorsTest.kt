package com.walkup.core

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.time.Instant
import java.time.ZoneId

/**
 * Asserts the Kotlin ports reproduce the JS output in /test-vectors exactly.
 * Set -DvectorsDir=... or run from modules/walkup/core-tests (default path).
 */
class VectorsTest {
  private val dir = File(System.getProperty("vectorsDir") ?: "../../../test-vectors")
  private fun load(name: String) = JSONObject(File(dir, name).readText())

  @Test fun rngMatchesJs() {
    val v = load("rng.json")
    val rng = Mulberry32(v.getInt("seed"))
    val values = v.getJSONArray("values")
    for (i in 0 until values.length()) assertEquals(values.getDouble(i), rng.next(), 0.0)
  }

  @Test fun scheduleMatchesJs() {
    val v = load("schedule.json")
    val zone = ZoneId.of(v.getString("timeZone"))
    val now = Instant.parse(v.getString("now"))
    for (c in v.getJSONArray("cases").objects()) {
      val a = c.getJSONObject("alarm")
      val repeat = a.getJSONObject("repeat")
      val days = if (repeat.getString("kind") == "weekly") repeat.getJSONArray("days").let { d -> (0 until d.length()).map { d.getInt(it) } } else emptyList()
      val expected = c.getJSONArray("next").strings()
      val actual = Schedule.upcoming(a.getInt("hour"), a.getInt("minute"), days, now, zone, 12).map { it.toString().replace("Z", ".000Z") }
      assertEquals(c.getString("name"), expected, actual)
    }
  }

  @Test fun escalationMatchesJs() {
    val v = load("escalation.json")
    for (name in v.keys()) {
      val case = v.getJSONObject(name)
      val plan = EscalationPlan.fromJson(case.getJSONObject("plan"))

      val gains = case.getJSONArray("gain")
      for (i in 0 until gains.length()) {
        val pair = gains.getJSONArray(i)
        assertEquals("$name gain@${pair.getLong(0)}", pair.getDouble(1), Timeline.gainAt(plan, pair.getDouble(0)), 1e-6)
      }

      val expected = case.getJSONArray("events").objects()
      val actual = EventScheduler.schedule(plan, 6 * 60_000.0)
      assertEquals("$name event count", expected.size, actual.size)
      expected.zip(actual).forEachIndexed { i, (e, a) ->
        val msg = "$name event $i"
        assertEquals(msg, e.getLong("atMs"), a.atMs)
        assertEquals(msg, e.getString("sample"), a.sample)
        assertEquals(msg, e.getString("role"), a.role)
        assertEquals(msg, e.getString("stage"), a.stage)
        assertEquals(msg, e.getDouble("pan"), a.pan, 1e-9)
        assertEquals(msg, e.getDouble("pitch"), a.pitch, 1e-9)
        assertEquals(msg, e.getDouble("gain"), a.gain, 1e-9)
      }
    }
  }
}

class StepFilterTest {
  private fun walk(f: StepFilter, from: Long, start: Long, cadence: Double, durationMs: Long, shake: Boolean?): Long {
    var cumulative = start
    var exact = start.toDouble()
    var t = from
    while (t <= from + durationMs) {
      if (shake != null) {
        val (hz, amp) = if (shake) 7.0 to 9.0 else 1.9 to 3.0
        f.onAccel(t, 0f, 0f, (9.81 + amp * Math.sin(2 * Math.PI * hz * t / 1000.0)).toFloat())
      }
      if ((t - from) % 200 == 0L && t > from) {
        exact += cadence * 0.2
        val next = Math.floor(exact).toLong()
        if (next > cumulative) { cumulative = next; f.onSteps(t, cumulative) }
      }
      t += 20
    }
    return cumulative
  }

  @Test fun countsFromBaseline() {
    val f = StepFilter(); f.start(10_000)
    f.onSteps(1000, 10_003); f.onSteps(2000, 10_007)
    assertEquals(StepCounts(7, 0), f.snapshot())
  }

  @Test fun handlesCounterReset() {
    val f = StepFilter(); f.start(5_000)
    f.onSteps(1_000, 5_010); f.onSteps(60_000, 4); f.onSteps(61_000, 9)
    assertEquals(19, f.snapshot().accepted)
  }

  @Test fun acceptsWalking() {
    val f = StepFilter(); f.start(0)
    walk(f, 0, 0, 2.0, 30_000, shake = false)
    assertEquals(0, f.snapshot().rejected)
    assertTrue(f.snapshot().accepted >= 59)
  }

  @Test fun rejectsShaking() {
    val f = StepFilter(); f.start(0)
    walk(f, 0, 0, 7.0, 15_000, shake = true)
    assertTrue(f.snapshot().rejected > f.snapshot().accepted * 2)
  }

  @Test fun neverRejectsWithoutAccelerometer() {
    val f = StepFilter(); f.start(0)
    walk(f, 0, 0, 8.0, 15_000, shake = null)
    assertEquals(0, f.snapshot().rejected)
  }
}

class RingReducerTest {
  private val plan = EscalationPlan.fromJson(
    JSONObject(File(System.getProperty("vectorsDir") ?: "../../../test-vectors", "escalation.json").readText())
      .getJSONObject("normal_seed42").getJSONObject("plan"),
  )
  private val safety = SafetyConfig()
  private fun start(method: String = "steps", preview: Boolean = false) = RingState.start("a", 1_000_000, 50, method, plan, preview)

  @Test fun winsOnGoal() {
    var s = RingReducer.reduce(start(), RingEvent.Steps(49, 0), plan, safety)
    assertTrue(s.active)
    s = RingReducer.reduce(s, RingEvent.Steps(50, 1), plan, safety)
    assertEquals("victory", s.status); assertEquals("goal", s.outcome)
  }

  @Test fun autoStopsAndEmergencyStops() {
    assertEquals("auto_stop", RingReducer.reduce(start(), RingEvent.Tick(15 * 60_000), plan, safety).outcome)
    val noAuto = safety.copy(autoStopEnabled = false)
    var s = RingReducer.reduce(start(), RingEvent.Tick(9 * 60_000), plan, noAuto)
    assertFalse(s.emergencyAvailable)
    s = RingReducer.reduce(s, RingEvent.Tick(11 * 60_000), plan, noAuto)
    assertTrue(s.emergencyAvailable)
    s = RingReducer.reduce(s, RingEvent.EmergencyHold(10_000), plan, noAuto)
    assertEquals("emergency_stop", s.outcome)
  }

  @Test fun previewCapsAtTenSeconds() {
    val s = RingReducer.reduce(start(preview = true), RingEvent.Tick(10_000), plan, safety)
    assertEquals("stopped", s.status); assertEquals(null, s.outcome)
  }

  @Test fun stateRoundTripsThroughJson() {
    val s = RingReducer.reduce(start(), RingEvent.Steps(12, 3), plan, safety)
    assertEquals(s, RingState.fromJson(s.toJson(0.5)))
  }
}
