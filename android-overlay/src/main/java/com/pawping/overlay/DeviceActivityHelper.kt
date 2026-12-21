package com.pawping.overlay

import android.app.AppOpsManager
import android.app.KeyguardManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.util.Log

/**
 * Lightweight native Android activity detector used when the user is stationary:
 *  - Screen off / locked           -> "sleeping"    (no extra permission required)
 *  - Foreground app is a game      -> "gaming"      (uses optional Usage Access permission)
 *  - Screen on & unlocked          -> "using_phone" (no extra permission required)
 */
object DeviceActivityHelper {
    private const val TAG = "PawPingDeviceActivity"
    const val ACTIVITY_SLEEPING = "sleeping"
    const val ACTIVITY_GAMING = "gaming"
    const val ACTIVITY_USING_PHONE = "using_phone"

    fun hasUsageStatsPermission(context: Context): Boolean {
        return try {
            val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager
                ?: return false
            val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                appOps.unsafeCheckOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName,
                )
            } else {
                @Suppress("DEPRECATION")
                appOps.checkOpNoThrow(
                    AppOpsManager.OPSTR_GET_USAGE_STATS,
                    Process.myUid(),
                    context.packageName,
                )
            }
            mode == AppOpsManager.MODE_ALLOWED
        } catch (e: Exception) {
            Log.w(TAG, "Unable to check usage stats permission", e)
            false
        }
    }

    fun buildUsageAccessIntent(context: Context): Intent {
        return Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun getDeviceActivity(context: Context): String {
        val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        val km = context.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager

        val screenOn = if (pm == null) {
            true
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT_WATCH) {
            pm.isInteractive
        } else {
            @Suppress("DEPRECATION")
            pm.isScreenOn
        }
        val locked = km?.isKeyguardLocked == true

        if (!screenOn || locked) {
            return ACTIVITY_SLEEPING
        }

        if (hasUsageStatsPermission(context) && isForegroundAppAGame(context)) {
            return ACTIVITY_GAMING
        }

        return ACTIVITY_USING_PHONE
    }

    private fun isForegroundAppAGame(context: Context): Boolean {
        return try {
            val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
                ?: return false
            val end = System.currentTimeMillis()
            // Look back 45 minutes so long continuous gaming sessions stay detected
            val start = end - 45 * 60_000L
            val events = usm.queryEvents(start, end)
            var lastPkg: String? = null
            var lastTime = 0L
            if (events != null) {
                val event = UsageEvents.Event()
                while (events.hasNextEvent()) {
                    events.getNextEvent(event)
                    val isResume = event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND ||
                        (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
                            event.eventType == UsageEvents.Event.ACTIVITY_RESUMED)
                    if (isResume && event.timeStamp >= lastTime && !event.packageName.isNullOrBlank()) {
                        lastPkg = event.packageName
                        lastTime = event.timeStamp
                    }
                }
            }
            // Fallback to queryUsageStats if no recent transition occurred (e.g. >45m continuous session)
            if (lastPkg == null) {
                val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, end - 3 * 3600_000L, end)
                val mostRecent = stats?.maxByOrNull { it.lastTimeUsed }
                if (mostRecent != null && mostRecent.lastTimeUsed > 0L) {
                    lastPkg = mostRecent.packageName
                }
            }
            val pkg = lastPkg ?: return false
            if (pkg == context.packageName) return false

            val appInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getApplicationInfo(pkg, PackageManager.ApplicationInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getApplicationInfo(pkg, 0)
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && appInfo.category == ApplicationInfo.CATEGORY_GAME) {
                return true
            }
            @Suppress("DEPRECATION")
            (appInfo.flags and ApplicationInfo.FLAG_IS_GAME) != 0
        } catch (e: Exception) {
            Log.d(TAG, "Foreground game check skipped: ${e.message}")
            false
        }
    }
}
