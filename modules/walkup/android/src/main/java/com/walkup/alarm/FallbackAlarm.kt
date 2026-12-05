package com.walkup.alarm

import android.content.Context
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.os.Handler
import android.os.Looper

/**
 * Safety net: if the ring service or the custom audio engine fails to start, play the
 * phone's own alarm tone on the alarm stream so the user still wakes up. Stops on its own
 * after the auto-stop limit, or as soon as a real ring session takes over.
 */
object FallbackAlarm {
  private var player: MediaPlayer? = null
  private val handler = Handler(Looper.getMainLooper())
  private val stopper = Runnable { stop() }

  @Synchronized
  fun start(context: Context, maxMs: Long = 15 * 60_000L) {
    if (player != null) return
    runCatching {
      val uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
        ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)
      player = MediaPlayer().apply {
        setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
        setDataSource(context.applicationContext, uri)
        isLooping = true
        prepare()
        start()
      }
      handler.removeCallbacks(stopper)
      handler.postDelayed(stopper, maxMs)
      DiagLog.i(context, "fallback system alarm tone started")
    }.onFailure { DiagLog.e(context, "fallback alarm tone failed", it) }
  }

  @Synchronized
  fun stop() {
    handler.removeCallbacks(stopper)
    player?.runCatching { stop(); release() }
    player = null
  }

  val isPlaying: Boolean @Synchronized get() = player != null
}
