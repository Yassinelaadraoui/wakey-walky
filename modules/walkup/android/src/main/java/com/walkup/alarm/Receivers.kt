package com.walkup.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** AlarmManager fired: start the foreground ring service (allowed: setAlarmClock is FGS-start exempt). */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID) ?: return
    DiagLog.i(context, "alarm fired: $id")
    try {
      RingService.startRing(context, id)
    } catch (t: Throwable) {
      // e.g. ForegroundServiceStartNotAllowedException. Last resort: the system alarm tone.
      DiagLog.e(context, "could not start ring service", t)
      FallbackAlarm.start(context)
    }
  }
}

/** Boot, app update, clock and time-zone changes: recompute and reschedule everything. */
class SystemEventReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action == RingService.ACTION_WATCHDOG) {
      // The ring service missed its heartbeat (killed): bring it back.
      if (AlarmStore(context).session()?.state?.active == true && RingService.instance == null) RingService.resume(context)
      return
    }
    DiagLog.i(context, "rescheduling after ${intent.action}")
    AlarmScheduler(context).rescheduleAll()
    // A session that was ringing when the phone rebooted resumes (counted from the original fire time).
    if (intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_LOCKED_BOOT_COMPLETED) {
      if (AlarmStore(context).session()?.state?.active == true) RingService.resume(context)
    }
  }
}

/** The ring notification was swiped away: the service immediately posts it again. */
class NotificationDismissedReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    RingService.repostNotification(context)
  }
}
