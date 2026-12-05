package com.walkup.alarm

import android.content.Context
import android.util.Log
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * Tiny persistent event log (last 300 lines) so a missed alarm can be diagnosed on a
 * user's phone without adb: scheduling, firing, service start, and any error or crash.
 * Shown in Settings > Diagnostics. Device-protected storage, so it works before unlock.
 */
object DiagLog {
  private const val KEY = "diag_log"
  private const val MAX_LINES = 300
  private val lock = Any()
  private val fmt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US)

  private fun prefs(context: Context) =
    context.applicationContext.createDeviceProtectedStorageContext().getSharedPreferences("walkup_diag", Context.MODE_PRIVATE)

  fun i(context: Context, msg: String) = write(context, "I", msg, null)
  fun e(context: Context, msg: String, t: Throwable? = null) = write(context, "E", msg, t)

  private fun write(context: Context, level: String, msg: String, t: Throwable?) {
    if (level == "E") Log.e(AlarmScheduler.TAG, msg, t) else Log.i(AlarmScheduler.TAG, msg)
    runCatching {
      val line = buildString {
        append(fmt.format(Date())).append(' ').append(level).append(' ').append(msg)
        if (t != null) append(" | ").append(t.javaClass.simpleName).append(": ").append(t.message)
          .append(" @ ").append(t.stackTrace.take(4).joinToString(" < ") { "${it.fileName}:${it.lineNumber}" })
      }
      synchronized(lock) {
        val p = prefs(context)
        val lines = (p.getString(KEY, "") ?: "").split('\n').filter { it.isNotEmpty() } + line
        p.edit().putString(KEY, lines.takeLast(MAX_LINES).joinToString("\n")).commit()
      }
    }
  }

  fun read(context: Context): String = prefs(context).getString(KEY, "") ?: ""

  fun clear(context: Context) { prefs(context).edit().remove(KEY).commit() }
}
