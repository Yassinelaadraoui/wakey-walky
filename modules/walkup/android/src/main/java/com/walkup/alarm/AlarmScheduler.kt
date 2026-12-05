package com.walkup.alarm

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import com.walkup.core.Schedule
import java.time.Instant
import java.time.ZoneId

data class ScheduledAlarm(val alarmId: String, val nextFireAt: Long, val exact: Boolean)

/**
 * Schedules the next occurrence of each alarm with AlarmManager.setAlarmClock(),
 * the only API that is exact, survives Doze, shows the system "next alarm" icon
 * and exempts the app from background foreground-service start limits.
 * Re-run on every change, on boot, on time/time-zone change and after each ring.
 */
class AlarmScheduler(private val context: Context) {
  private val am = context.service<AlarmManager>()
  private val store = AlarmStore(context)

  fun canScheduleExact(): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()

  fun sync(alarms: List<AlarmSpec>): List<ScheduledAlarm> {
    val previous = store.alarms().map { it.id }.toSet()
    store.saveAlarms(alarms)
    (previous - alarms.map { it.id }.toSet()).forEach { cancel(it) }
    val result = rescheduleAll()
    DiagLog.i(context, "sync: ${alarms.size} enabled alarm(s), exactAllowed=${canScheduleExact()}, scheduled=${result.size}")
    return result
  }

  /** Settings > Test alarm: a one-shot through the exact same AlarmManager path as real alarms. */
  fun scheduleTest(spec: AlarmSpec, delayMs: Long): ScheduledAlarm {
    store.saveTestAlarm(spec)
    return schedule(spec, System.currentTimeMillis() + delayMs)
  }

  fun rescheduleAll(now: Instant = Instant.now()): List<ScheduledAlarm> {
    val zone = ZoneId.systemDefault()
    return store.alarms().mapNotNull { spec ->
      val next = Schedule.nextOccurrence(spec.hour, spec.minute, spec.days, now, zone)
      if (next == null) {
        cancel(spec.id); null
      } else {
        schedule(spec, next.toEpochMilli())
      }
    }
  }

  /** After a one-time alarm rings it is removed from the native list (JS disables it on next launch). */
  fun onRung(alarmId: String) {
    if (store.testAlarm()?.id == alarmId) { store.saveTestAlarm(null); return }
    val spec = store.alarm(alarmId) ?: return
    if (spec.days.isEmpty()) {
      store.saveAlarms(store.alarms().filter { it.id != alarmId })
      cancel(alarmId)
    }
    rescheduleAll(Instant.now().plusSeconds(1))
  }

  private fun schedule(spec: AlarmSpec, at: Long): ScheduledAlarm {
    val fire = firePendingIntent(spec.id)
    return if (canScheduleExact()) {
      val show = PendingIntent.getActivity(
        context, spec.id.hashCode(),
        context.packageManager.getLaunchIntentForPackage(context.packageName),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
      am.setAlarmClock(AlarmManager.AlarmClockInfo(at, show), fire)
      DiagLog.i(context, "scheduled ${spec.id} (exact) for ${java.util.Date(at)}")
      ScheduledAlarm(spec.id, at, true)
    } else {
      // Permission revoked: best effort, may be delayed by Doze. Onboarding/settings warn the user.
      DiagLog.e(context, "Exact alarms NOT permitted; inexact alarm for ${spec.id} at ${java.util.Date(at)}")
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, fire)
      ScheduledAlarm(spec.id, at, false)
    }
  }

  fun cancel(alarmId: String) = am.cancel(firePendingIntent(alarmId))

  private fun firePendingIntent(alarmId: String): PendingIntent = PendingIntent.getBroadcast(
    context, alarmId.hashCode(),
    Intent(context, AlarmReceiver::class.java).setAction(ACTION_FIRE).putExtra(EXTRA_ALARM_ID, alarmId),
    PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
  )

  companion object {
    const val TAG = "WalkUp"
    const val ACTION_FIRE = "com.walkup.alarm.FIRE"
    const val EXTRA_ALARM_ID = "alarmId"
  }
}
