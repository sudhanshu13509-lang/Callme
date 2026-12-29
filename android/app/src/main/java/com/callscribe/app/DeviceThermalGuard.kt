package com.callscribe.app

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

/**
 * Monitors real Android hardware thermal status, battery temperature, and RAM pressure.
 * Automatically pauses transcription when the phone overheats (>= 42C or SEVERE thermal state)
 * or when heavy apps reduce free RAM below 15%, then auto-resumes once cool (<= 38.5C) and free.
 */
class DeviceThermalGuard(
    private val context: Context,
    private val onStateChanged: (overloaded: Boolean) -> Unit
) {
    private val handler = Handler(Looper.getMainLooper())
    private val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
    private val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    private var thermalLevel = 0
    private var lastOverloaded = false
    private var thermalListener: Any? = null

    private val checker = object : Runnable {
        override fun run() {
            val overloaded = isDeviceHotOrBusy()
            if (overloaded != lastOverloaded) {
                lastOverloaded = overloaded
                onStateChanged(overloaded)
            }
            handler.postDelayed(this, 8_000L)
        }
    }

    fun start() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val listener = PowerManager.OnThermalStatusChangedListener { status ->
                thermalLevel = status
                val overloaded = isDeviceHotOrBusy()
                if (overloaded != lastOverloaded) {
                    lastOverloaded = overloaded
                    onStateChanged(overloaded)
                }
            }
            thermalListener = listener
            powerManager.addThermalStatusListener(listener)
        }
        handler.post(checker)
    }

    fun stop() {
        handler.removeCallbacks(checker)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            (thermalListener as? PowerManager.OnThermalStatusChangedListener)?.let {
                powerManager.removeThermalStatusListener(it)
            }
        }
    }

    fun isDeviceHotOrBusy(): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && thermalLevel >= PowerManager.THERMAL_STATUS_SEVERE) {
            return true
        }
        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val tempTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
        val tempC = tempTenths / 10f
        if (lastOverloaded && tempC > 38.5f) return true
        if (!lastOverloaded && tempC >= 42.0f) return true

        val memInfo = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memInfo)
        val availRatio = if (memInfo.totalMem > 0) memInfo.availMem.toDouble() / memInfo.totalMem else 1.0
        if (memInfo.lowMemory) return true
        if (lastOverloaded && availRatio < 0.22) return true
        if (!lastOverloaded && availRatio < 0.15) return true

        return false
    }
}
