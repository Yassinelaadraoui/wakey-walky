package com.walkup.core

import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime

/**
 * Port of src/domain/alarm/schedule.ts using java.time (API 26+).
 * ZonedDateTime.of resolves a DST gap by moving forward by the gap length and
 * an overlap by taking the earlier offset, matching the JS behaviour.
 */
object Schedule {
  /** [days] uses 0 = Sunday ... 6 = Saturday; empty = one-time. */
  fun nextOccurrence(hour: Int, minute: Int, days: List<Int>, now: Instant, zone: ZoneId): Instant? {
    val today = now.atZone(zone).toLocalDate()
    for (offset in 0..7) {
      val date = today.plusDays(offset.toLong())
      val weekday = date.dayOfWeek.value % 7 // java: Mon=1..Sun=7 -> Sun=0
      if (days.isNotEmpty() && weekday !in days) continue
      val fire = ZonedDateTime.of(date, LocalTime.of(hour, minute), zone).toInstant()
      if (fire.isAfter(now)) return fire
    }
    return null
  }

  fun upcoming(hour: Int, minute: Int, days: List<Int>, now: Instant, zone: ZoneId, count: Int): List<Instant> {
    val out = ArrayList<Instant>()
    var cursor = now
    while (out.size < count) {
      val next = nextOccurrence(hour, minute, days, cursor, zone) ?: break
      out += next
      if (days.isEmpty()) break
      cursor = next
    }
    return out
  }
}
