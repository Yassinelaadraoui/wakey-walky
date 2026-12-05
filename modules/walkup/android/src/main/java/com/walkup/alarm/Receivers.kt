package com.walkup.alarm

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log

/** AlarmManager fired: start the foreground ring service (allowed: setAlarmClock is FGS-start exempt). */
class AlarmReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra(AlarmScheduler.EXTRA_ALARM_ID) ?: return
    Log.i(AlarmScheduler.TAG, "Alarm fired: $id")
    RingService.startRing(context, id)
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
    Log.i(AlarmScheduler.TAG, "Rescheduling after ${intent.action}")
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
