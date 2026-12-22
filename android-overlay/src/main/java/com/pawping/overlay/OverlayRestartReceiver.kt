package com.pawping.overlay

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Resilient BroadcastReceiver that revives [FloatingAvatarService] after Recent Apps swipe /
 * OEM process kill, screen unlock (`ACTION_USER_PRESENT`), or Doze wake-poll alarms.
 *
 * Because PawPing holds `SYSTEM_ALERT_WINDOW`, Android 12–15 explicitly permits starting the
 * overlay foreground service from this BroadcastReceiver even when the app has no Activity open.
 */
class OverlayRestartReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "PawPingRestartReceiver"

        const val ACTION_RESTART_OVERLAY = "com.pawping.overlay.action.RESTART_OVERLAY"
        const val ACTION_POLL_WAKE = "com.pawping.overlay.action.POLL_WAKE"

        private const val RESTART_ALARM_REQ = 0x9A72
        private const val WAKE_POLL_ALARM_REQ = 0x9A75

        private const val PREFS = "pawping_floating_avatar"
        private const val KEY_LAST_RESTART_MS = "last_auto_restart_ms"
        private const val KEY_WINDOW_START_MS = "auto_restart_window_start_ms"
        private const val KEY_WINDOW_COUNT = "auto_restart_window_count"

        private const val MIN_RESTART_GAP_MS = 2_500L
        private const val MAX_RESTARTS_PER_MIN = 6

        fun scheduleRestartAlarm(context: Context, delayMs: Long = 1_000L) {
            try {
                val appCtx = context.applicationContext
                val intent = Intent(appCtx, OverlayRestartReceiver::class.java)
                    .setAction(ACTION_RESTART_OVERLAY)
                val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
                val pi = PendingIntent.getBroadcast(
                    appCtx,
                    RESTART_ALARM_REQ,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or immutable,
                )
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val triggerAt = SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(300L)
                if (Build.VERSION.SDK_INT >= 23) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed scheduling restart alarm", e)
            }
        }

        fun cancelRestartAlarm(context: Context) {
            try {
                val appCtx = context.applicationContext
                val intent = Intent(appCtx, OverlayRestartReceiver::class.java)
                    .setAction(ACTION_RESTART_OVERLAY)
                val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
                val pi = PendingIntent.getBroadcast(
                    appCtx,
                    RESTART_ALARM_REQ,
                    intent,
                    PendingIntent.FLAG_NO_CREATE or immutable,
                ) ?: return
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                am?.cancel(pi)
                pi.cancel()
            } catch (e: Exception) {
                Log.w(TAG, "Failed canceling restart alarm", e)
            }
        }

        fun scheduleWakePollAlarm(context: Context, delayMs: Long = 45_000L) {
            try {
                val appCtx = context.applicationContext
                val intent = Intent(appCtx, OverlayRestartReceiver::class.java)
                    .setAction(ACTION_POLL_WAKE)
                val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
                val pi = PendingIntent.getBroadcast(
                    appCtx,
                    WAKE_POLL_ALARM_REQ,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or immutable,
                )
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
                val triggerAt = SystemClock.elapsedRealtime() + delayMs.coerceAtLeast(15_000L)
                if (Build.VERSION.SDK_INT >= 23) {
                    am.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                } else {
                    am.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pi)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed scheduling wake-poll alarm", e)
            }
        }

        fun cancelWakePollAlarm(context: Context) {
            try {
                val appCtx = context.applicationContext
                val intent = Intent(appCtx, OverlayRestartReceiver::class.java)
                    .setAction(ACTION_POLL_WAKE)
                val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
                val pi = PendingIntent.getBroadcast(
                    appCtx,
                    WAKE_POLL_ALARM_REQ,
                    intent,
                    PendingIntent.FLAG_NO_CREATE or immutable,
                ) ?: return
                val am = appCtx.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
                am?.cancel(pi)
                pi.cancel()
            } catch (e: Exception) {
                Log.w(TAG, "Failed canceling wake-poll alarm", e)
            }
        }

        private fun allowAutoRestart(context: Context): Boolean {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val now = System.currentTimeMillis()
            val last = prefs.getLong(KEY_LAST_RESTART_MS, 0L)
            if (last > 0L && now - last in 0 until MIN_RESTART_GAP_MS) {
                return false
            }
            var windowStart = prefs.getLong(KEY_WINDOW_START_MS, 0L)
            var count = prefs.getInt(KEY_WINDOW_COUNT, 0)
            if (windowStart <= 0L || now - windowStart > 60_000L || now < windowStart) {
                windowStart = now
                count = 0
            }
            if (count >= MAX_RESTARTS_PER_MIN) {
                Log.w(TAG, "Auto-restart rate limit reached; deferring to JobScheduler watchdog")
                return false
            }
            prefs.edit()
                .putLong(KEY_LAST_RESTART_MS, now)
                .putLong(KEY_WINDOW_START_MS, windowStart)
                .putInt(KEY_WINDOW_COUNT, count + 1)
                .apply()
            return true
        }
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val appCtx = context.applicationContext

        if (action == ACTION_POLL_WAKE) {
            val running = FloatingAvatarService.instance
            if (running != null) {
                running.triggerImmediatePollFromWake()
                return
            }
            // Service died while screen was off — revive if bubbles should be visible
            if (FloatingAvatarService.hasVisiblePersistedBubble(appCtx) && Settings.canDrawOverlays(appCtx)) {
                reviveService(appCtx, action)
            } else {
                OverlayWatchdogJobService.scheduleImmediateRevive(appCtx, 1_500L)
            }
            return
        }

        if (action != ACTION_RESTART_OVERLAY && action != Intent.ACTION_USER_PRESENT) {
            return
        }

        if (!FloatingAvatarService.hasVisiblePersistedBubble(appCtx)) {
            return
        }
        if (!Settings.canDrawOverlays(appCtx)) {
            return
        }
        if (FloatingAvatarService.isRunning) {
            OverlayWatchdogJobService.schedulePeriodicWatchdog(appCtx)
            return
        }
        if (action == ACTION_RESTART_OVERLAY && !allowAutoRestart(appCtx)) {
            OverlayWatchdogJobService.scheduleImmediateRevive(appCtx, 15_000L)
            return
        }

        reviveService(appCtx, action)
    }

    private fun reviveService(appCtx: Context, reason: String) {
        OverlayWatchdogJobService.schedulePeriodicWatchdog(appCtx)
        val serviceIntent = Intent(appCtx, FloatingAvatarService::class.java)
            .setAction(FloatingAvatarService.ACTION_RESTORE)
        try {
            ContextCompat.startForegroundService(appCtx, serviceIntent)
            Log.i(TAG, "Revived FloatingAvatarService via $reason")
        } catch (e: Exception) {
            Log.w(TAG, "Foreground service revive blocked on $reason; scheduling JobScheduler fallback", e)
            OverlayWatchdogJobService.scheduleImmediateRevive(appCtx, 3_000L)
        }
    }
}
