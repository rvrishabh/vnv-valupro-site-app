package com.vnvengineers.siteapp

import android.annotation.SuppressLint
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/** Opens Android's screens for this app itself, rather than a list of every app. */
class PhoneSettingsModule(private val context: ReactApplicationContext) :
    ReactContextBaseJavaModule(context) {

  override fun getName() = "PhoneSettings"

  @ReactMethod
  fun isBatteryUnrestricted(promise: Promise) {
    val power = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    promise.resolve(power.isIgnoringBatteryOptimizations(context.packageName))
  }

  /** Tracking for a whole working day is this app's purpose, which is what the prompt is for. */
  @SuppressLint("BatteryLife")
  @ReactMethod
  fun askBatteryUnrestricted(promise: Promise) =
      open(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, promise)

  @ReactMethod
  fun canSetExactAlarms(promise: Promise) {
    val alarms = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
    promise.resolve(Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms())
  }

  @ReactMethod
  fun openExactAlarmSettings(promise: Promise) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) promise.resolve(null)
    else open(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, promise)
  }

  private fun open(action: String, promise: Promise) {
    try {
      val intent = Intent(action, Uri.parse("package:${context.packageName}"))
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
      promise.resolve(null)
    } catch (error: Exception) {
      // Some makers remove these screens.
      promise.reject("SETTINGS_UNAVAILABLE", error)
    }
  }
}

class TrackingPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
      listOf(PhoneSettingsModule(reactContext), TrackingWatchdogModule(reactContext))

  override fun createViewManagers(
      reactContext: ReactApplicationContext
  ): List<ViewManager<*, *>> = emptyList()
}
