package com.vnvengineers.siteapp

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.util.Log
import com.facebook.react.HeadlessJsTaskService
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.jstasks.HeadlessJsTaskConfig

/**
 * Wakes tracking after a silence. The location library reports only movement of
 * 50 m, or a heartbeat once Android says the phone is still. Someone walking
 * about one building gives neither, and would look offline.
 */
class TrackingWatchdogModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  override fun getName() = "TrackingWatchdog"

  /** Replaces the alarm already set, so it only goes off if nobody calls this in time. */
  @ReactMethod
  fun arm(delayMs: Double) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    val at = SystemClock.elapsedRealtime() + delayMs.toLong()
    val type = AlarmManager.ELAPSED_REALTIME_WAKEUP
    val exact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()
    if (exact) alarms.setExactAndAllowWhileIdle(type, at, intent(context))
    else alarms.setAndAllowWhileIdle(type, at, intent(context))
  }

  @ReactMethod
  fun cancel() {
    (context.getSystemService(Context.ALARM_SERVICE) as AlarmManager).cancel(intent(context))
  }

  private fun intent(context: Context) =
      PendingIntent.getBroadcast(
          context,
          0,
          Intent(context, TrackingWatchdogReceiver::class.java),
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )
}

class TrackingWatchdogReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    try {
      context.startService(Intent(context, TrackingWatchdogService::class.java))
      HeadlessJsTaskService.acquireWakeLockNow(context)
    } catch (error: IllegalStateException) {
      // Android refuses this when tracking is not running and battery use is restricted.
      Log.w("TrackingWatchdog", "Not allowed to start", error)
    }
  }
}

class TrackingWatchdogService : HeadlessJsTaskService() {
  override fun getTaskConfig(intent: Intent?) =
      HeadlessJsTaskConfig("TrackingWatchdog", Arguments.createMap(), 120_000, true)
}
