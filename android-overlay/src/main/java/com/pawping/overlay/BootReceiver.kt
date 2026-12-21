package com.pawping.overlay

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat

/**
 * Restores persisted floating chibi animal bubbles after device reboot or app update
 * when overlay permission is granted and at least one bubble was visible.
 */
class BootReceiver : BroadcastReceiver() {

    companion object {
        private const val TAG = "PawPingBootReceiver"
    }

    override fun onReceive(context: Context, intent: Intent?) {
        val action = intent?.action ?: return
        if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) {
            return
        }
        if (!Settings.canDrawOverlays(context)) {
            Log.i(TAG, "Overlay permission not granted; skipping bubble restore on $action")
            return
        }
        if (!FloatingAvatarService.hasVisiblePersistedBubble(context)) {
            return
        }
        val serviceIntent = Intent(context, FloatingAvatarService::class.java)
            .setAction(FloatingAvatarService.ACTION_RESTORE)
        try {
            ContextCompat.startForegroundService(context, serviceIntent)
        } catch (e: Exception) {
            // Android 12+ may restrict background foreground service starts in certain states
            Log.w(TAG, "Unable to restore FloatingAvatarService on $action", e)
        }
    }
}
