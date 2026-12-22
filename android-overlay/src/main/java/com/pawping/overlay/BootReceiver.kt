package com.pawping.overlay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Restores persisted floating chibi animal bubbles and re-arms the JobScheduler watchdog
 * after device reboot, quickboot, or app update.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "PawPingBootReceiver"
        private const val ACTION_QUICKBOOT = "android.intent.action.QUICKBOOT_POWERON"
        private const val ACTION_HTC_QUICKBOOT = "com.htc.intent.action.QUICKBOOT_POWERON"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        val allowed = action == Intent.ACTION_BOOT_COMPLETED ||
            action == Intent.ACTION_LOCKED_BOOT_COMPLETED ||
            action == Intent.ACTION_MY_PACKAGE_REPLACED ||
            action == ACTION_QUICKBOOT ||
            action == ACTION_HTC_QUICKBOOT
        if (!allowed) return

        val appCtx = context.applicationContext
        val hasBubbles = FloatingAvatarService.hasVisiblePersistedBubble(appCtx)
        val hasContext = FloatingAvatarService.hasBuzzContext(appCtx)

        if (hasBubbles || hasContext) {
            OverlayWatchdogJobService.schedulePeriodicWatchdog(appCtx)
        }
        if (!hasBubbles) return
        if (!Settings.canDrawOverlays(appCtx)) {
            Log.i(TAG, "Overlay permission not granted; skipping bubble restore on $action")
            return
        }

        val serviceIntent = Intent(appCtx, FloatingAvatarService::class.java)
            .setAction(FloatingAvatarService.ACTION_RESTORE)
        try {
            ContextCompat.startForegroundService(appCtx, serviceIntent)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to restore FloatingAvatarService directly on $action; scheduling watchdog", e)
            OverlayWatchdogJobService.scheduleImmediateRevive(appCtx, 3_000L)
        }
    }
}
