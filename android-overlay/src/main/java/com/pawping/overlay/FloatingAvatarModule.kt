package com.pawping.overlay

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.bridge.UiThreadUtil
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONException

/**
 * React Native bridge for PawPing's Android floating animal avatar overlays.
 *
 * Exposes overlay permission helpers, battery-optimization exemption prompt,
 * independent `partner` & `circle` bubble lifecycle updates, attached speech bubbles,
 * background waveform vibrations, and overlay gesture events (`tap`, `longPress`, `dismissed`).
 */
class FloatingAvatarModule(
    reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "FloatingAvatarModule"
        const val EVENT_OVERLAY = "PawPingFloatingAvatarEvent"
        private const val TAG = "PawPingOverlayModule"
    }

    private val sink: (String, String, String) -> Boolean = { eventType, bubbleType, bubbleId ->
        emitOverlayEvent(eventType, bubbleType, bubbleId)
    }

    override fun getName(): String = NAME

    override fun initialize() {
        super.initialize()
        FloatingAvatarService.eventSink = sink
    }

    override fun invalidate() {
        if (FloatingAvatarService.eventSink === sink) {
            FloatingAvatarService.eventSink = null
            FloatingAvatarService.jsForegroundActive = false
        }
        super.invalidate()
    }

    @ReactMethod
    fun hasOverlayPermission(promise: Promise) {
        try {
            val granted =
                Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                    Settings.canDrawOverlays(reactApplicationContext)
            promise.resolve(granted)
        } catch (e: Exception) {
            Log.w(TAG, "Failed checking overlay permission", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun requestOverlayPermission(promise: Promise) {
        try {
            val context = reactApplicationContext
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)) {
                promise.resolve(null)
                return
            }
            val pkgUri = Uri.parse("package:${context.packageName}")
            val primary = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri)
            val fallback = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION)
            val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)

            if (!launchSettingsIntent(primary) && !launchSettingsIntent(fallback)) {
                launchSettingsIntent(appDetails)
            }
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to launch overlay permission settings", e)
            promise.reject("E_OVERLAY_SETTINGS", "Unable to open overlay permission settings", e)
        }
    }

    @ReactMethod
    fun isIgnoringBatteryOptimizations(promise: Promise) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                promise.resolve(true)
                return
            }
            val pm = reactApplicationContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoring = pm?.isIgnoringBatteryOptimizations(reactApplicationContext.packageName) ?: false
            promise.resolve(ignoring)
        } catch (e: Exception) {
            Log.w(TAG, "Failed checking battery optimization status", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun requestIgnoreBatteryOptimizations(promise: Promise) {
        try {
            val context = reactApplicationContext
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                promise.resolve(null)
                return
            }
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm?.isIgnoringBatteryOptimizations(context.packageName) == true) {
                promise.resolve(null)
                return
            }
            val pkgUri = Uri.parse("package:${context.packageName}")
            val direct = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri)
            val listFallback = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)

            if (!launchSettingsIntent(direct)) {
                launchSettingsIntent(listFallback)
            }
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to request battery optimization exemption", e)
            promise.reject("E_BATTERY_OPT", "Unable to open battery optimization prompt", e)
        }
    }

    @ReactMethod
    fun getDeviceBackgroundInfo(promise: Promise) {
        try {
            val context = reactApplicationContext
            val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
            val ignoring = Build.VERSION.SDK_INT < Build.VERSION_CODES.M ||
                (pm?.isIgnoringBatteryOptimizations(context.packageName) == true)
            val oemIntent = findOemAutoStartIntent(context)
            val map = Arguments.createMap().apply {
                putString("manufacturer", Build.MANUFACTURER ?: "Android")
                putBoolean("ignoringBatteryOptimizations", ignoring)
                putBoolean("hasOemAutoStartIntent", oemIntent != null)
            }
            promise.resolve(map)
        } catch (e: Exception) {
            Log.w(TAG, "Failed reading device background info", e)
            val fallback = Arguments.createMap().apply {
                putString("manufacturer", Build.MANUFACTURER ?: "Android")
                putBoolean("ignoringBatteryOptimizations", false)
                putBoolean("hasOemAutoStartIntent", false)
            }
            promise.resolve(fallback)
        }
    }

    @ReactMethod
    fun openOemAutoStartSettings(promise: Promise) {
        try {
            val context = reactApplicationContext
            val oemIntent = findOemAutoStartIntent(context)
            if (oemIntent != null && launchSettingsIntent(oemIntent)) {
                promise.resolve(true)
                return
            }
            val pkgUri = Uri.parse("package:${context.packageName}")
            val appDetails = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
            launchSettingsIntent(appDetails)
            promise.resolve(false)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to open OEM AutoStart settings", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun restoreBubblesIfEnabled(promise: Promise) {
        val context = reactApplicationContext
        UiThreadUtil.runOnUiThread {
            try {
                if (FloatingAvatarService.isRunning) {
                    promise.resolve(true)
                    return@runOnUiThread
                }
                if (!FloatingAvatarService.hasVisiblePersistedBubble(context)) {
                    promise.resolve(false)
                    return@runOnUiThread
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                    promise.resolve(false)
                    return@runOnUiThread
                }
                val intent = Intent(context, FloatingAvatarService::class.java)
                    .setAction(FloatingAvatarService.ACTION_RESTORE)
                ContextCompat.startForegroundService(context, intent)
                promise.resolve(true)
            } catch (e: Exception) {
                Log.w(TAG, "Failed restoring floating bubbles", e)
                promise.resolve(false)
            }
        }
    }

    @ReactMethod
    fun updateBubble(stateJson: String, promise: Promise) {
        val state = try {
            BubbleState.fromJson(stateJson)
        } catch (e: JSONException) {
            promise.reject("E_INVALID_BUBBLE_JSON", "Invalid FloatingBubbleState JSON: ${e.message}", e)
            return
        }

        val context = reactApplicationContext
        val intent = Intent(context, FloatingAvatarService::class.java).apply {
            action = FloatingAvatarService.ACTION_UPDATE
            putExtra(FloatingAvatarService.EXTRA_STATE_JSON, stateJson)
        }

        UiThreadUtil.runOnUiThread {
            try {
                val running = FloatingAvatarService.instance
                if (running != null) {
                    running.dispatch(intent)
                    promise.resolve(null)
                    return@runOnUiThread
                }

                // Always persist latest desired state even if we don't need to start the service yet.
                FloatingAvatarService.persistState(context, state)

                if (!state.visible) {
                    promise.resolve(null)
                    return@runOnUiThread
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(context)) {
                    Log.i(TAG, "Skipping overlay start for '${state.bubbleType}': SYSTEM_ALERT_WINDOW not granted")
                    promise.resolve(null)
                    return@runOnUiThread
                }

                ContextCompat.startForegroundService(context, intent)
                promise.resolve(null)
            } catch (e: Exception) {
                Log.w(TAG, "Failed to update '${state.bubbleType}' floating bubble", e)
                promise.resolve(null)
            }
        }
    }

    @ReactMethod
    fun showSpeechBubble(bubbleType: String, text: String, durationMs: Double, promise: Promise) {
        showSpeechBubbleForId("", bubbleType, text, durationMs, promise)
    }

    @ReactMethod
    fun showSpeechBubbleForId(bubbleId: String, bubbleType: String, text: String, durationMs: Double, promise: Promise) {
        val normalizedType = BubbleState.normalizeType(bubbleType)
        val trimmed = text.trim()
        val resolvedDuration = durationMs.toLong().takeIf { it > 0L } ?: BubbleState.DEFAULT_SPEECH_MS

        if (trimmed.isEmpty()) {
            promise.resolve(null)
            return
        }

        val context = reactApplicationContext
        val intent = Intent(context, FloatingAvatarService::class.java).apply {
            action = FloatingAvatarService.ACTION_SPEECH
            putExtra(FloatingAvatarService.EXTRA_BUBBLE_TYPE, normalizedType)
            if (bubbleId.isNotBlank()) {
                putExtra(FloatingAvatarService.EXTRA_BUBBLE_ID, bubbleId.trim())
            }
            putExtra(FloatingAvatarService.EXTRA_TEXT, trimmed)
            putExtra(FloatingAvatarService.EXTRA_DURATION_MS, resolvedDuration)
        }

        UiThreadUtil.runOnUiThread {
            try {
                val running = FloatingAvatarService.instance
                if (running != null) {
                    running.dispatch(intent)
                } else {
                    Log.d(TAG, "FloatingAvatarService not active; skipping speech bubble for '${bubbleId.ifBlank { normalizedType }}'")
                }
                promise.resolve(null)
            } catch (e: Exception) {
                Log.w(TAG, "Failed showing speech bubble on '$normalizedType'", e)
                promise.resolve(null)
            }
        }
    }

    @ReactMethod
    fun triggerBackgroundVibration(patternMs: ReadableArray, promise: Promise) {
        triggerBackgroundVibrationWithUrgency(patternMs, false, promise)
    }

    @ReactMethod
    fun triggerBackgroundVibrationWithUrgency(patternMs: ReadableArray, urgent: Boolean, promise: Promise) {
        try {
            val pattern = LongArray(patternMs.size()) { index ->
                if (patternMs.isNull(index)) {
                    0L
                } else {
                    patternMs.getDouble(index).toLong().coerceIn(0L, 5000L)
                }
            }
            FloatingAvatarService.vibratePattern(reactApplicationContext, pattern, urgent = urgent)
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Background vibration failed", e)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun getVibrateInSilentMode(promise: Promise) {
        try {
            promise.resolve(FloatingAvatarService.isVibrateInSilentEnabled(reactApplicationContext))
        } catch (e: Exception) {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun setVibrateInSilentMode(enabled: Boolean, promise: Promise) {
        try {
            FloatingAvatarService.setVibrateInSilentEnabled(reactApplicationContext, enabled)
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Failed setting vibrateInSilentMode", e)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun testBuzzVibration(promise: Promise) {
        try {
            val pattern = FloatingAvatarService.patternForName("heartbeat")
            FloatingAvatarService.vibratePattern(reactApplicationContext, pattern, urgent = false)
            promise.resolve(true)
        } catch (e: Exception) {
            Log.w(TAG, "Test buzz vibration failed", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun stopAllBubbles(promise: Promise) {
        val context = reactApplicationContext
        val stopIntent = Intent(context, FloatingAvatarService::class.java).apply {
            action = FloatingAvatarService.ACTION_STOP
        }

        UiThreadUtil.runOnUiThread {
            try {
                FloatingAvatarService.persistAllHidden(context)
                val running = FloatingAvatarService.instance
                if (running != null) {
                    running.dispatch(stopIntent)
                } else {
                    context.stopService(Intent(context, FloatingAvatarService::class.java))
                }
                promise.resolve(null)
            } catch (e: Exception) {
                Log.w(TAG, "Failed stopping floating bubbles", e)
                promise.resolve(null)
            }
        }
    }

    @ReactMethod
    fun syncBuzzContext(contextJson: String?, promise: Promise) {
        try {
            FloatingAvatarService.persistBuzzContext(reactApplicationContext, contextJson)
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Failed persisting buzz context", e)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun setJsActive(active: Boolean) {
        FloatingAvatarService.jsForegroundActive = active
    }

    @ReactMethod
    fun consumeRefreshedTokens(promise: Promise) {
        try {
            promise.resolve(FloatingAvatarService.consumeRefreshedTokens(reactApplicationContext))
        } catch (e: Exception) {
            Log.w(TAG, "Failed consuming native refreshed tokens", e)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun claimBuzzIfUnseen(buzzId: String?, promise: Promise) {
        try {
            if (buzzId.isNullOrBlank()) {
                promise.resolve(true)
            } else {
                promise.resolve(FloatingAvatarService.claimBuzzIfUnseen(buzzId, reactApplicationContext))
            }
        } catch (e: Exception) {
            promise.resolve(true)
        }
    }

    @ReactMethod
    fun markBuzzSeen(buzzId: String?) {
        if (!buzzId.isNullOrBlank()) {
            FloatingAvatarService.markBuzzSeen(buzzId, reactApplicationContext)
        }
    }

    @ReactMethod
    fun notifyGpsMoving() {
        FloatingAvatarService.markGpsMovingNow()
    }

    @ReactMethod
    fun getDeviceActivity(promise: Promise) {
        try {
            promise.resolve(DeviceActivityHelper.getDeviceActivity(reactApplicationContext))
        } catch (e: Exception) {
            Log.w(TAG, "Failed detecting device activity", e)
            promise.resolve(DeviceActivityHelper.ACTIVITY_USING_PHONE)
        }
    }

    @ReactMethod
    fun hasUsageStatsPermission(promise: Promise) {
        try {
            promise.resolve(DeviceActivityHelper.hasUsageStatsPermission(reactApplicationContext))
        } catch (e: Exception) {
            Log.w(TAG, "Failed checking usage stats permission", e)
            promise.resolve(false)
        }
    }

    @ReactMethod
    fun requestUsageStatsPermission(promise: Promise) {
        try {
            val intent = DeviceActivityHelper.buildUsageAccessIntent(reactApplicationContext)
            launchSettingsIntent(intent)
            promise.resolve(null)
        } catch (e: Exception) {
            Log.w(TAG, "Failed opening usage access settings", e)
            promise.resolve(null)
        }
    }

    @ReactMethod
    fun addListener(eventName: String) {
        // Required for React Native NativeEventEmitter compatibility.
    }

    @ReactMethod
    fun removeListeners(count: Int) {
        // Required for React Native NativeEventEmitter compatibility.
    }

    private fun findOemAutoStartIntent(context: Context): Intent? {
        val candidates = listOf(
            // Xiaomi / Redmi / POCO (MIUI & HyperOS)
            ComponentName("com.miui.securitycenter", "com.miui.permcenter.autostart.AutoStartManagementActivity"),
            // OPPO / Realme / OnePlus (ColorOS & OxygenOS)
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.permission.startup.StartupAppListActivity"),
            ComponentName("com.coloros.safecenter", "com.coloros.safecenter.startupapp.StartupAppListActivity"),
            ComponentName("com.oplus.safecenter", "com.oplus.safecenter.startupapp.StartupAppListActivity"),
            ComponentName("com.oppo.safe", "com.oppo.safe.permission.startup.StartupAppListActivity"),
            ComponentName("com.oneplus.security", "com.oneplus.security.chainlaunch.view.ChainLaunchAppListActivity"),
            // Vivo / iQOO (FuntouchOS & OriginOS)
            ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.BgStartUpManager"),
            ComponentName("com.iqoo.secure", "com.iqoo.secure.ui.phoneoptimize.AddWhiteListActivity"),
            ComponentName("com.vivo.permissionmanager", "com.vivo.permissionmanager.activity.BgStartUpManagerActivity"),
            // Samsung One UI Device Care / Battery
            ComponentName("com.samsung.android.lool", "com.samsung.android.sm.battery.ui.BatteryActivity"),
            ComponentName("com.samsung.android.lool", "com.samsung.android.sm.ui.battery.BatteryActivity"),
            // Tecno / Infinix / Itel (Transsion HiOS & XOS)
            ComponentName("com.transsion.phonemaster", "com.cyin.himgr.autostart.AutoStartActivity"),
            ComponentName("com.transsion.phonemanager", "com.itel.autobootmanager.activity.AutoBootMgrActivity"),
            // Huawei / Honor (EMUI & MagicOS)
            ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"),
            ComponentName("com.huawei.systemmanager", "com.huawei.systemmanager.optimize.process.ProtectActivity"),
            // Asus / Lenovo
            ComponentName("com.asus.mobilemanager", "com.asus.mobilemanager.autostart.AutoStartActivity"),
            ComponentName("com.lenovo.security", "com.lenovo.security.purebackground.PureBackgroundActivity"),
        )
        val pm = context.packageManager
        for (cn in candidates) {
            val intent = Intent().setComponent(cn)
            val resolved = try {
                pm.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
            } catch (_: Exception) {
                null
            }
            if (resolved != null && resolved.activityInfo?.exported != false) {
                return intent
            }
        }
        return null
    }

    private fun launchSettingsIntent(intent: Intent): Boolean {
        return try {
            val activity = currentActivity
            if (activity != null) {
                activity.startActivity(intent)
            } else {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                reactApplicationContext.startActivity(intent)
            }
            true
        } catch (e: Exception) {
            false
        }
    }

    private fun emitOverlayEvent(eventType: String, bubbleType: String, bubbleId: String): Boolean {
        val context = reactApplicationContext
        if (!context.hasActiveReactInstance()) return false
        return try {
            val payload = Arguments.createMap().apply {
                putString("event", eventType)
                putString("bubbleType", bubbleType)
                putString("bubbleId", bubbleId)
                if (bubbleId.startsWith("circle:")) {
                    val rest = bubbleId.removePrefix("circle:")
                    val parts = rest.split(":")
                    val gid = parts.getOrNull(0).orEmpty()
                    val uid = parts.getOrNull(1).orEmpty()
                    if (gid.isNotEmpty()) putString("groupId", gid)
                    if (uid.isNotEmpty()) putString("memberId", uid)
                }
            }
            context
                .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
                .emit(EVENT_OVERLAY, payload)
            true
        } catch (e: Exception) {
            Log.w(TAG, "Failed emitting overlay event '$eventType' for '$bubbleId'", e)
            false
        }
    }
}
