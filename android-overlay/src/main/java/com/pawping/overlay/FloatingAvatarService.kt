package com.pawping.overlay

import android.Manifest
import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ActivityNotFoundException
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Point
import android.graphics.PointF
import android.hardware.display.DisplayManager
import android.media.AudioAttributes
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import android.view.Display
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowInsets
import android.view.WindowManager
import android.view.animation.DecelerateInterpolator
import android.view.animation.OvershootInterpolator
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.text.SimpleDateFormat
import java.time.OffsetDateTime
import java.util.Collections
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Foreground service hosting up to TWO independent draggable overlay bubbles:
 *  - `partner` (blush pink ring)
 *  - `circle`  (Friend Circle, mint/sky ring + member count badge)
 *
 * Gestures per bubble:
 *  - single tap (< 450 ms, no drag)  -> bounce/wiggle/hearts + CONTEXT_CLICK haptic, emits `tap`
 *  - long press (>= 500 ms, no drag) -> confirm haptic + opens `partnermap://dashboard?tab=...`, emits `longPress`
 *  - drag                            -> follows finger, snaps to nearest edge on release
 *  - drop onto bottom "×" zone       -> hides that bubble, emits `dismissed`
 *
 * Commands arrive as Intents (see ACTION_*), either via startForegroundService or, when the service
 * is already running, directly through [dispatch] on the main thread (see FloatingAvatarModule).
 */
class FloatingAvatarService : Service() {

    companion object {
        private const val TAG = "PawPingOverlay"

        const val ACTION_UPDATE = "com.pawping.overlay.action.UPDATE"
        const val ACTION_SPEECH = "com.pawping.overlay.action.SPEECH"
        const val ACTION_VIBRATE = "com.pawping.overlay.action.VIBRATE"
        const val ACTION_RESTORE = "com.pawping.overlay.action.RESTORE"
        const val ACTION_STOP = "com.pawping.overlay.action.STOP"

        const val EXTRA_STATE_JSON = "stateJson"
        const val EXTRA_BUBBLE_TYPE = "bubbleType"
        const val EXTRA_BUBBLE_ID = "bubbleId"
        const val EXTRA_TEXT = "text"
        const val EXTRA_DURATION_MS = "durationMs"
        const val EXTRA_PATTERN = "pattern"
        const val EXTRA_FROM_NOTIFICATION = "fromNotification"

        const val CHANNEL_ID = "pawping_floating_avatars"
        const val CHANNEL_NAME = "PawPing Floating Avatars"
        const val BUZZ_NORMAL_CHANNEL_ID = "buzz-normal-v2"
        const val BUZZ_SOS_CHANNEL_ID = "buzz-sos-v2"
        private const val NOTIFICATION_ID = 0x9A71
        private const val BUZZ_NOTIF_BASE_ID = 0x9B00

        const val EVENT_TAP = "tap"
        const val EVENT_LONG_PRESS = "longPress"
        const val EVENT_DISMISSED = "dismissed"

        private const val TAP_MAX_MS = 500L
        private const val LONG_PRESS_MS = 500L
        private const val NATIVE_BUZZ_COOLDOWN_MS = 4000L
        private const val POLL_INTERVAL_ACTIVE_MS = 3500L
        private const val POLL_INTERVAL_IDLE_MS = 12000L
        private const val SCREEN_OFF_ALARM_POLL_MS = 45000L
        private const val PARTNER_SYNC_INTERVAL_MS = 3500L
        private const val OWN_HEARTBEAT_INTERVAL_MS = 45000L
        private const val GPS_MOVING_GRACE_MS = 90_000L
        private const val STALE_LOCATION_MS = 15 * 60 * 1000L

        /** Timestamp (elapsedRealtime) of the last active GPS moving fix (walking/running/driving). */
        @Volatile
        var lastGpsMovingElapsedMs: Long = 0L

        fun markGpsMovingNow() {
            lastGpsMovingElapsedMs = SystemClock.elapsedRealtime()
        }
        private const val RECENT_STATUS_AWAKE_MS = 5 * 60 * 1000L
        private const val MAX_CURSOR_AGE_MS = 12L * 60L * 60L * 1000L

        private const val PREFS = "pawping_floating_avatar"
        private const val KEY_BUZZ_CONTEXT = "buzz_context_json"
        private const val KEY_REFRESHED_TOKENS = "native_refreshed_tokens_json"
        private const val KEY_PERSISTED_KEYS = "persisted_bubble_keys"
        private const val KEY_POLL_CURSOR_RAW = "buzz_poll_cursor_raw"
        private const val KEY_POLL_CURSOR_MS = "buzz_poll_cursor_ms"
        private const val KEY_SEEN_BUZZ_IDS = "seen_buzz_ids_json"
        private const val KEY_VIBRATE_IN_SILENT = "vibrate_in_silent"
        private val TYPES = listOf(BubbleState.TYPE_PARTNER, BubbleState.TYPE_CIRCLE)
        private val tokenRefreshLock = Any()
        private val headlessPollInFlight = AtomicBoolean(false)
        @Volatile private var seenHydrated = false

        /** True while JS app is in the foreground (owns Supabase Realtime & auth token refresh). */
        @Volatile
        var jsForegroundActive: Boolean = false

        /** Thread-safe set of buzz IDs already handled by JS Realtime, FCM push, or native poller. */
        private val seenBuzzIds: MutableSet<String> = Collections.synchronizedSet(LinkedHashSet())

        private fun hydrateSeenBuzzIdsLocked(context: Context?) {
            if (seenHydrated || context == null) return
            seenHydrated = true
            try {
                val raw = context.applicationContext
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .getString(KEY_SEEN_BUZZ_IDS, null) ?: return
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "").trim()
                    if (id.isNotEmpty()) seenBuzzIds.add(id)
                }
            } catch (_: Exception) {
                // ignore corrupt cache
            }
        }

        private fun persistSeenBuzzIdsLocked(context: Context?) {
            if (context == null) return
            try {
                val arr = JSONArray()
                val snapshot = seenBuzzIds.toList().takeLast(100)
                for (id in snapshot) arr.put(id)
                context.applicationContext
                    .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_SEEN_BUZZ_IDS, arr.toString())
                    .apply()
            } catch (_: Exception) {
                // non-fatal
            }
        }

        /** Atomically claims a buzz ID; returns true only on the first claim (prevents duplicate vibrations). */
        fun claimBuzzIfUnseen(buzzId: String, context: Context? = null): Boolean {
            val clean = buzzId.trim()
            if (clean.isEmpty()) return true
            synchronized(seenBuzzIds) {
                hydrateSeenBuzzIdsLocked(context ?: instance?.applicationContext)
                if (seenBuzzIds.contains(clean)) return false
                seenBuzzIds.add(clean)
                while (seenBuzzIds.size > 150) {
                    val first = seenBuzzIds.firstOrNull() ?: break
                    seenBuzzIds.remove(first)
                }
                persistSeenBuzzIdsLocked(context ?: instance?.applicationContext)
                return true
            }
        }

        fun markBuzzSeen(buzzId: String, context: Context? = null) {
            claimBuzzIfUnseen(buzzId, context)
        }

        /** Returns and clears any Supabase tokens rotated natively while JS was closed/backgrounded. */
        fun consumeRefreshedTokens(context: Context): String? {
            synchronized(tokenRefreshLock) {
                val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val raw = prefs.getString(KEY_REFRESHED_TOKENS, null)
                if (raw != null) {
                    prefs.edit().remove(KEY_REFRESHED_TOKENS).apply()
                }
                return raw
            }
        }

        fun patternForName(pattern: String?): LongArray = when (pattern) {
            "sos" -> longArrayOf(0, 200, 100, 200, 100, 200, 300, 600, 100, 600, 100, 600, 300, 200, 100, 200, 100, 200)
            "heartbeat" -> longArrayOf(0, 140, 90, 160, 420, 140, 90, 160)
            "double" -> longArrayOf(0, 180, 90, 220)
            else -> longArrayOf(0, 220, 80, 260)
        }

        fun isVibrateInSilentEnabled(context: Context): Boolean {
            return context.applicationContext
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getBoolean(KEY_VIBRATE_IN_SILENT, true)
        }

        fun setVibrateInSilentEnabled(context: Context, enabled: Boolean) {
            context.applicationContext
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .edit()
                .putBoolean(KEY_VIBRATE_IN_SILENT, enabled)
                .apply()
        }

        /** The running service (set on the first onStartCommand, cleared when stopping). Main-thread owned. */
        @Volatile
        var instance: FloatingAvatarService? = null
            private set

        val isRunning: Boolean get() = instance != null

        /** Set by FloatingAvatarModule to forward overlay events (tap/longPress/dismissed) to JS. Returns true if delivered. */
        @Volatile
        var eventSink: ((type: String, bubbleType: String, bubbleId: String) -> Boolean)? = null

        /** Plays a custom waveform `[delay, on, off, on, ...]` (ms) at full crisp amplitude. Works without an Activity. */
        fun vibratePattern(context: Context, pattern: LongArray, urgent: Boolean = false) {
            val timings = pattern.map { it.coerceIn(0L, 5000L) }.toLongArray()
            if (timings.isEmpty() || timings.all { it == 0L }) return
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
                (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator == null || !vibrator.hasVibrator()) return
            val bypassSilent = urgent || isVibrateInSilentEnabled(context)
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    val effect = if (vibrator.hasAmplitudeControl()) {
                        val amps = IntArray(timings.size) { idx ->
                            if (idx % 2 == 1 && timings[idx] > 0L) 255 else 0
                        }
                        VibrationEffect.createWaveform(timings, amps, -1)
                    } else {
                        VibrationEffect.createWaveform(timings, -1)
                    }
                    if (Build.VERSION.SDK_INT >= 33) {
                        // USAGE_ALARM prevents Android 13-15 IGNORED_BACKGROUND & silent-mode drops on PawPing buzzes
                        val usage = if (bypassSilent) {
                            VibrationAttributes.USAGE_ALARM
                        } else {
                            VibrationAttributes.USAGE_COMMUNICATION_REQUEST
                        }
                        vibrator.vibrate(effect, VibrationAttributes.createForUsage(usage))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(
                            effect,
                            AudioAttributes.Builder()
                                .setUsage(if (bypassSilent) AudioAttributes.USAGE_ALARM else AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                                .build(),
                        )
                    }
                } else {
                    @Suppress("DEPRECATION")
                    vibrator.vibrate(timings, -1)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Vibration failed", e)
            }
        }

        private fun allPersistedKeys(prefs: android.content.SharedPreferences): Set<String> {
            val keys = LinkedHashSet<String>()
            keys.addAll(TYPES)
            prefs.getStringSet(KEY_PERSISTED_KEYS, null)?.let { keys.addAll(it) }
            return keys
        }

        /** Persists the last known bubble state (without speech or transient reactions) so a sticky restart can restore cleanly. */
        fun persistState(context: Context, state: BubbleState) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val key = state.effectiveKey
            val safeReaction = when (state.reaction) {
                "sos", "buzzed", "tap_happy" -> "idle"
                else -> state.reaction
            }
            val cleanState = state.copy(reaction = safeReaction)
            val existingKeys = HashSet(prefs.getStringSet(KEY_PERSISTED_KEYS, emptySet()) ?: emptySet())
            val edit = prefs.edit()
            if (cleanState.visible) {
                existingKeys.add(key)
                edit.putString("${key}_state", cleanState.toJson(includeSpeech = false))
            } else if (key.startsWith("circle:")) {
                existingKeys.remove(key)
                edit.remove("${key}_state")
                    .remove("${key}_x")
                    .remove("${key}_y")
                    .remove("${key}_right")
            } else {
                edit.putString("${key}_state", cleanState.toJson(includeSpeech = false))
            }
            edit.putStringSet(KEY_PERSISTED_KEYS, existingKeys)
            edit.apply()
        }

        /** Returns true if at least one persisted bubble (`partner` or any `circle`) is marked visible. */
        fun hasVisiblePersistedBubble(context: Context): Boolean {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            for (key in allPersistedKeys(prefs)) {
                val json = prefs.getString("${key}_state", null) ?: continue
                try {
                    if (BubbleState.fromJson(json).visible) return true
                } catch (e: JSONException) {
                    Log.w(TAG, "Ignoring malformed persisted state for $key", e)
                }
            }
            return false
        }

        /** Returns true if closed-app Supabase buzz context is stored. */
        fun hasBuzzContext(context: Context): Boolean {
            val raw = context.applicationContext
                .getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(KEY_BUZZ_CONTEXT, null)?.trim()
            return !raw.isNullOrEmpty()
        }

        /** Persists or clears the Supabase auth + recipient context for closed-app native buzzes. */
        fun persistBuzzContext(context: Context, json: String?) {
            val edit = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            val trimmed = json?.trim()
            if (trimmed.isNullOrEmpty()) {
                edit.remove(KEY_BUZZ_CONTEXT)
            } else {
                edit.putString(KEY_BUZZ_CONTEXT, trimmed)
            }
            edit.apply()
        }

        /** Marks every persisted bubble as hidden (used by stopAllBubbles / notification "Hide"). */
        fun persistAllHidden(context: Context) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val edit = prefs.edit()
            for (key in allPersistedKeys(prefs)) {
                val json = prefs.getString("${key}_state", null) ?: continue
                try {
                    edit.putString("${key}_state", BubbleState.fromJson(json).copy(visible = false).toJson())
                } catch (e: JSONException) {
                    edit.remove("${key}_state")
                }
            }
            edit.putStringSet(KEY_PERSISTED_KEYS, emptySet())
            edit.apply()
        }

        /** Ensures `buzz-normal-v2` (HIGH) and `buzz-sos-v2` (HIGH/DND) channels exist natively with channel vibration OFF so our custom motor waveform is never cancelled by NotificationManager. */
        fun ensureBuzzNotificationChannels(context: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = context.getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(BUZZ_NORMAL_CHANNEL_ID) == null) {
                val normal = NotificationChannel(
                    BUZZ_NORMAL_CHANNEL_ID,
                    "Buzzes",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Incoming partner and friend circle buzzes"
                    enableVibration(false)
                    vibrationPattern = null
                    lightColor = 0xFFFF9EBB.toInt()
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setShowBadge(false)
                }
                nm.createNotificationChannel(normal)
            }
            if (nm.getNotificationChannel(BUZZ_SOS_CHANNEL_ID) == null) {
                val sos = NotificationChannel(
                    BUZZ_SOS_CHANNEL_ID,
                    "SOS alerts",
                    NotificationManager.IMPORTANCE_HIGH,
                ).apply {
                    description = "Urgent SOS alerts from your partner or circle"
                    enableVibration(false)
                    vibrationPattern = null
                    lightColor = 0xFFFF4D4D.toInt()
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    setBypassDnd(true)
                    setShowBadge(true)
                }
                nm.createNotificationChannel(sos)
            }
        }

        /** Builds a deep-link Intent to open PawPing straight to the Partner or specific Circle (and member) tab. */
        fun buildDashboardIntent(context: Context, key: String, type: String): Intent {
            val uri = if (type == BubbleState.TYPE_CIRCLE) {
                val rest = if (key.startsWith("circle:")) key.removePrefix("circle:") else ""
                val parts = rest.split(":")
                val gid = parts.getOrNull(0).orEmpty()
                val uid = parts.getOrNull(1).orEmpty()
                when {
                    gid.isNotEmpty() && uid.isNotEmpty() ->
                        "partnermap://dashboard?tab=friends&groupId=${Uri.encode(gid)}&memberId=${Uri.encode(uid)}"
                    gid.isNotEmpty() ->
                        "partnermap://dashboard?tab=friends&groupId=${Uri.encode(gid)}"
                    else -> "partnermap://dashboard?tab=friends"
                }
            } else {
                "partnermap://dashboard?tab=partner"
            }
            return Intent(Intent.ACTION_VIEW, Uri.parse(uri)).apply {
                setPackage(context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
        }

        /** Posts a real heads-up Android notification for a buzz received while the app is closed/backgrounded. */
        @SuppressLint("DiscouragedApi")
        fun postBuzzNotification(
            context: Context,
            buzzId: String,
            groupType: String,
            groupId: String,
            title: String,
            body: String,
            isSos: Boolean,
        ) {
            try {
                val appCtx = context.applicationContext
                if (Build.VERSION.SDK_INT >= 33 &&
                    ContextCompat.checkSelfPermission(appCtx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    return
                }
                ensureBuzzNotificationChannels(appCtx)
                val nm = appCtx.getSystemService(NotificationManager::class.java) ?: return
                val channelId = if (isSos) BUZZ_SOS_CHANNEL_ID else BUZZ_NORMAL_CHANNEL_ID
                val key = if (groupType == BubbleState.TYPE_CIRCLE) "circle:$groupId" else BubbleState.TYPE_PARTNER
                val openIntent = buildDashboardIntent(appCtx, key, groupType)
                val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
                val notifId = BUZZ_NOTIF_BASE_ID + ((buzzId.hashCode() and 0x7FFFFFFF) % 4000)
                val contentPi = PendingIntent.getActivity(
                    appCtx,
                    notifId,
                    openIntent,
                    PendingIntent.FLAG_UPDATE_CURRENT or immutable,
                )
                val customIcon = appCtx.resources.getIdentifier("notification_icon", "drawable", appCtx.packageName)
                val iconRes = if (customIcon != 0) customIcon else appCtx.applicationInfo.icon
                val notif = NotificationCompat.Builder(appCtx, channelId)
                    .setSmallIcon(iconRes)
                    .setContentTitle(title)
                    .setContentText(body)
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setColor(if (isSos) 0xFFFF4D4D.toInt() else 0xFFFF9EBB.toInt())
                    .setPriority(if (isSos) NotificationCompat.PRIORITY_MAX else NotificationCompat.PRIORITY_HIGH)
                    .setCategory(if (isSos) NotificationCompat.CATEGORY_ALARM else NotificationCompat.CATEGORY_MESSAGE)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setDefaults(NotificationCompat.DEFAULT_SOUND or NotificationCompat.DEFAULT_LIGHTS)
                    .setVibrate(null)
                    .setAutoCancel(true)
                    .setContentIntent(contentPi)
                    .build()
                nm.notify(notifId, notif)
            } catch (e: Exception) {
                Log.w(TAG, "Failed posting native buzz notification", e)
            }
        }

        private fun parseIsoMillisStatic(iso: String?): Long? {
            val clean = iso?.trim() ?: return null
            if (clean.isEmpty()) return null
            if (Build.VERSION.SDK_INT >= 26) {
                try {
                    return OffsetDateTime.parse(clean).toInstant().toEpochMilli()
                } catch (_: Exception) {
                    // fall through to legacy parser
                }
            }
            return try {
                var normalized = clean.replace("+00:00", "Z").replace("+00", "Z")
                val fracRegex = Regex("\\.(\\d+)")
                normalized = fracRegex.replace(normalized) { m ->
                    val digits = m.groupValues[1]
                    "." + digits.padEnd(3, '0').take(3)
                }
                val fmt = if (normalized.contains('.')) {
                    "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'"
                } else {
                    "yyyy-MM-dd'T'HH:mm:ss'Z'"
                }
                val sdf = SimpleDateFormat(fmt, Locale.US)
                sdf.timeZone = TimeZone.getTimeZone("UTC")
                sdf.parse(normalized)?.time
            } catch (_: Exception) {
                null
            }
        }

        private fun getJsonStatic(urlString: String, anonKey: String, accessToken: String): Pair<Int, String> {
            val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 7000
                readTimeout = 7000
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $accessToken")
                setRequestProperty("Accept", "application/json")
            }
            return try {
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                Pair(code, text)
            } finally {
                conn.disconnect()
            }
        }

        private fun refreshSupabaseTokenStatic(
            context: Context,
            supabaseUrl: String,
            anonKey: String,
        ): String? {
            synchronized(tokenRefreshLock) {
                if (jsForegroundActive) return null
                val appPrefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                val raw = appPrefs.getString(KEY_BUZZ_CONTEXT, null)?.trim() ?: return null
                val ctx = try { JSONObject(raw) } catch (_: Exception) { return null }
                val refreshToken = if (ctx.isNull("refreshToken")) "" else ctx.optString("refreshToken", "").trim()
                if (refreshToken.isEmpty()) return null
                return try {
                    val body = JSONObject().put("refresh_token", refreshToken).toString()
                    val conn = (URL("$supabaseUrl/auth/v1/token?grant_type=refresh_token").openConnection() as HttpURLConnection).apply {
                        requestMethod = "POST"
                        connectTimeout = 8000
                        readTimeout = 8000
                        doOutput = true
                        setRequestProperty("apikey", anonKey)
                        setRequestProperty("Content-Type", "application/json")
                    }
                    try {
                        val bytes = body.toByteArray(Charsets.UTF_8)
                        conn.setFixedLengthStreamingMode(bytes.size)
                        conn.outputStream.use { it.write(bytes) }
                        val code = conn.responseCode
                        val respText = (if (code in 200..299) conn.inputStream else conn.errorStream)
                            ?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                        if (code !in 200..299) return null
                        val parsed = JSONObject(respText)
                        val newAccess = parsed.optString("access_token", "").trim()
                        val newRefresh = parsed.optString("refresh_token", "").trim()
                        if (newAccess.isEmpty()) return null
                        ctx.put("accessToken", newAccess)
                        if (newRefresh.isNotEmpty()) ctx.put("refreshToken", newRefresh)
                        val refreshedPayload = JSONObject().apply {
                            put("accessToken", newAccess)
                            put("refreshToken", newRefresh.ifEmpty { refreshToken })
                            put("refreshedAtMs", System.currentTimeMillis())
                        }.toString()
                        appPrefs.edit()
                            .putString(KEY_BUZZ_CONTEXT, ctx.toString())
                            .putString(KEY_REFRESHED_TOKENS, refreshedPayload)
                            .apply()
                        newAccess
                    } finally {
                        conn.disconnect()
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "JWT refresh failed", e)
                    null
                }
            }
        }

        private fun getJsonWithRefreshStatic(
            context: Context,
            urlString: String,
            supabaseUrl: String,
            anonKey: String,
            initialToken: String,
        ): Triple<Int, String, String> {
            var token = initialToken
            var resp = getJsonStatic(urlString, anonKey, token)
            if (resp.first == 401 && !jsForegroundActive) {
                val refreshed = refreshSupabaseTokenStatic(context, supabaseUrl, anonKey)
                if (refreshed != null) {
                    token = refreshed
                    resp = getJsonStatic(urlString, anonKey, token)
                }
            }
            return Triple(resp.first, resp.second, token)
        }

        /**
         * Polls Supabase for unseen incoming buzzes using a SharedPreferences-persisted cursor.
         * Safe to invoke from either [FloatingAvatarService] or [OverlayWatchdogJobService] even
         * when no Activity or overlay window is alive. Vibrates, posts a native heads-up notification,
         * and pops the floating mascot speech bubble if attached.
         *
         * Returns the latest valid access token so callers can reuse it for Partner state sync.
         */
        fun pollBuzzesHeadless(context: Context): String? {
            if (jsForegroundActive) return null
            if (!headlessPollInFlight.compareAndSet(false, true)) return null
            val appCtx = context.applicationContext
            val appPrefs = appCtx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            try {
                val latestRaw = appPrefs.getString(KEY_BUZZ_CONTEXT, null)?.trim() ?: return null
                val ctx = JSONObject(latestRaw)
                fun optClean(k: String): String =
                    if (ctx.isNull(k)) "" else ctx.optString(k, "").trim()

                val supabaseUrl = optClean("supabaseUrl").trimEnd('/')
                val anonKey = optClean("anonKey")
                var accessToken = optClean("accessToken")
                val userId = optClean("userId")
                val partnerGroupId = optClean("partnerGroupId")
                val partnerName = optClean("partnerName").ifEmpty { "Partner" }

                if (supabaseUrl.isEmpty() || anonKey.isEmpty() || accessToken.isEmpty() || userId.isEmpty()) {
                    return null
                }

                val groupIds = LinkedHashSet<String>()
                val circleNames = HashMap<String, String>()
                val memberNames = HashMap<String, String>()
                if (partnerGroupId.isNotEmpty()) groupIds.add(partnerGroupId)
                val trackedArr = ctx.optJSONArray("trackedTargets")
                if (trackedArr != null) {
                    for (i in 0 until trackedArr.length()) {
                        val item = trackedArr.optJSONObject(i) ?: continue
                        val tgid = if (item.isNull("groupId")) "" else item.optString("groupId", "").trim()
                        val tuid = if (item.isNull("userId")) "" else item.optString("userId", "").trim()
                        val tname = if (item.isNull("name")) "" else item.optString("name", "").trim()
                        if (tgid.isNotEmpty()) groupIds.add(tgid)
                        if (tuid.isNotEmpty() && tname.isNotEmpty()) memberNames[tuid] = tname
                    }
                }
                val circlesArr = ctx.optJSONArray("circles")
                if (circlesArr != null) {
                    for (i in 0 until circlesArr.length()) {
                        val item = circlesArr.optJSONObject(i) ?: continue
                        val cid = if (item.isNull("groupId")) "" else item.optString("groupId", "").trim()
                        if (cid.isNotEmpty()) {
                            groupIds.add(cid)
                            val cname = if (item.isNull("name")) "" else item.optString("name", "").trim()
                            if (cname.isNotEmpty()) circleNames[cid] = cname
                        }
                    }
                }
                val fallbackCircleId = optClean("circleGroupId")
                if (fallbackCircleId.isNotEmpty()) groupIds.add(fallbackCircleId)
                if (groupIds.isEmpty()) return accessToken

                val groupFilter = URLEncoder.encode("(${groupIds.joinToString(",")})", "UTF-8")
                val userIdEnc = URLEncoder.encode(userId, "UTF-8")

                var cursorRaw = appPrefs.getString(KEY_POLL_CURSOR_RAW, "")?.trim().orEmpty()
                var cursorMs = appPrefs.getLong(KEY_POLL_CURSOR_MS, 0L)
                val nowMs = System.currentTimeMillis()
                val cursorTooOld = cursorMs > 0L && nowMs - cursorMs > MAX_CURSOR_AGE_MS

                // Bootstrap cursor once from Postgres server time (persisted across restarts so zero buzzes are skipped!)
                if (cursorRaw.isEmpty() || cursorTooOld) {
                    val seedUrl = "$supabaseUrl/rest/v1/buzzes?select=id,created_at&group_id=in.$groupFilter&from_user_id=neq.$userIdEnc&order=created_at.desc&limit=1"
                    val seed = getJsonWithRefreshStatic(appCtx, seedUrl, supabaseUrl, anonKey, accessToken)
                    accessToken = seed.third
                    if (seed.first in 200..299) {
                        val arr = if (seed.second.isNotEmpty()) JSONArray(seed.second) else JSONArray()
                        val latestRow = arr.optJSONObject(0)
                        val latestCreated = latestRow?.optString("created_at", "")?.trim().orEmpty()
                        val latestId = latestRow?.optString("id", "")?.trim().orEmpty()
                        if (latestId.isNotEmpty()) markBuzzSeen(latestId, appCtx)
                        if (latestCreated.isNotEmpty()) {
                            cursorRaw = latestCreated
                            cursorMs = parseIsoMillisStatic(latestCreated) ?: nowMs
                        } else {
                            val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                                timeZone = TimeZone.getTimeZone("UTC")
                            }
                            cursorMs = nowMs - 15_000L
                            cursorRaw = sdf.format(Date(cursorMs))
                        }
                        appPrefs.edit()
                            .putString(KEY_POLL_CURSOR_RAW, cursorRaw)
                            .putLong(KEY_POLL_CURSOR_MS, cursorMs)
                            .apply()
                    }
                    return accessToken
                }

                // Poll all incoming buzzes created after the persisted server cursor
                val sinceEnc = URLEncoder.encode(cursorRaw, "UTF-8")
                val buzzUrl = "$supabaseUrl/rest/v1/buzzes?select=id,group_id,from_user_id,to_user_ids,pattern,message,created_at&group_id=in.$groupFilter&from_user_id=neq.$userIdEnc&created_at=gt.$sinceEnc&order=created_at.asc&limit=8"
                val resp = getJsonWithRefreshStatic(appCtx, buzzUrl, supabaseUrl, anonKey, accessToken)
                accessToken = resp.third

                if (!jsForegroundActive && resp.first in 200..299 && resp.second.isNotEmpty()) {
                    val arr = JSONArray(resp.second)
                    var cursorChanged = false
                    for (i in 0 until arr.length()) {
                        val row = arr.optJSONObject(i) ?: continue
                        val createdAt = row.optString("created_at", "").trim()
                        val createdMs = parseIsoMillisStatic(createdAt)
                        if (createdAt.isNotEmpty() && (createdMs == null || createdMs >= cursorMs)) {
                            cursorRaw = createdAt
                            if (createdMs != null) cursorMs = createdMs
                            cursorChanged = true
                        }
                        val buzzId = row.optString("id", "").trim()
                        val fromId = row.optString("from_user_id", "").trim()
                        val gid = row.optString("group_id", "").trim()
                        if (buzzId.isEmpty() || fromId == userId) continue

                        val toArr = row.optJSONArray("to_user_ids") ?: continue
                        var addressedToMe = false
                        for (j in 0 until toArr.length()) {
                            if (toArr.optString(j, "").trim() == userId) {
                                addressedToMe = true
                                break
                            }
                        }
                        if (!addressedToMe) continue
                        if (!claimBuzzIfUnseen(buzzId, appCtx)) continue
                        if (jsForegroundActive) break

                        val pattern = row.optString("pattern", "short").trim()
                        val msg = if (row.isNull("message")) null else row.optString("message", "").trim().takeIf { it.isNotEmpty() }
                        val isPartner = gid == partnerGroupId
                        val circleLabel = circleNames[gid] ?: "Friend Circle"
                        val senderLabel = if (isPartner) partnerName else (memberNames[fromId] ?: circleLabel)
                        val speech = msg ?: when (pattern) {
                            "sos" -> "\uD83D\uDEA8 $senderLabel needs you!"
                            "heartbeat" -> "\uD83D\uDC97 $senderLabel is thinking of you"
                            "double" -> "$senderLabel says hi \uD83D\uDC4B"
                            else -> "$senderLabel buzzed you \uD83D\uDC3E"
                        }

                        // 1. Post heads-up Android notification FIRST (silent-vib v2 channel so it never cancels our waveform!)
                        val notifTitle = if (isPartner) partnerName else "$senderLabel · $circleLabel"
                        postBuzzNotification(
                            context = appCtx,
                            buzzId = buzzId,
                            groupType = if (isPartner) BubbleState.TYPE_PARTNER else BubbleState.TYPE_CIRCLE,
                            groupId = if (isPartner) gid else "$gid:$fromId",
                            title = notifTitle,
                            body = speech,
                            isSos = pattern == "sos",
                        )

                        // 2. Play crisp full-amplitude custom waveform 80ms AFTER notification so Android never cuts it off!
                        try {
                            Thread.sleep(80L)
                        } catch (_: InterruptedException) {
                            // continue
                        }
                        vibratePattern(appCtx, patternForName(pattern), urgent = pattern == "sos")

                        // 3. Pop attached speech bubble + bounce on the exact sender's floating mascot
                        val holderKey = if (isPartner) BubbleState.TYPE_PARTNER else "circle:$gid:$fromId"
                        val fallbackKey = if (isPartner) null else "circle:$gid"
                        instance?.postBuzzSpeechToHolder(holderKey, speech, fallbackKey)
                    }
                    if (cursorChanged) {
                        appPrefs.edit()
                            .putString(KEY_POLL_CURSOR_RAW, cursorRaw)
                            .putLong(KEY_POLL_CURSOR_MS, cursorMs)
                            .apply()
                    }
                }
                return accessToken
            } catch (e: Exception) {
                Log.d(TAG, "Headless buzz poll skipped: ${e.message}")
                return null
            } finally {
                headlessPollInFlight.set(false)
            }
        }
    }

    // =================================================================== bubble holder

    private inner class BubbleHolder(val key: String, val type: String, val view: AvatarBubbleView) {
        val params: WindowManager.LayoutParams = overlayParams(touchable = true).apply {
            gravity = Gravity.TOP or Gravity.START
        }

        /** Screen position of the avatar box origin (the window moves around it). */
        var anchorX = 0
        var anchorY = 0
        var attached = false
        var lastSpeech: String? = null
        var snapAnimator: ValueAnimator? = null

        /** Offset between window coordinates and real screen coordinates (measured at drag start). */
        var screenOffsetX = 0
        var screenOffsetY = 0
    }

    private lateinit var uiContext: Context
    private lateinit var windowManager: WindowManager
    private val handler = Handler(Looper.getMainLooper())
    private val holders = LinkedHashMap<String, BubbleHolder>()
    private val detaching = mutableSetOf<BubbleHolder>()
    private val lastNativeBuzzAt = HashMap<String, Long>()
    private val prefs by lazy { getSharedPreferences(PREFS, Context.MODE_PRIVATE) }
    private val stopIfIdleRunnable = Runnable { if (holders.isEmpty()) stopNow() }

    private var dismissView: DismissZoneView? = null
    private var dismissAttached = false
    private var dismissAnimator: ValueAnimator? = null
    private var lastStartId: Int = -1
    @Volatile private var destroyed = false
    @Volatile private var explicitStop = false
    private var screenReceiverRegistered = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val act = intent?.action ?: return
            when (act) {
                Intent.ACTION_SCREEN_ON, Intent.ACTION_USER_PRESENT -> {
                    OverlayRestartReceiver.cancelWakePollAlarm(applicationContext)
                    enqueueOwnPresenceHeartbeat(forceImmediate = true)
                    handler.post {
                        if (!destroyed) {
                            holders.values.forEach { it.view.setScreenInteractive(true) }
                            if (holders.isNotEmpty()) {
                                handler.removeCallbacks(pollRunnable)
                                pollerScheduled = false
                                runNativePollTick()
                                scheduleNextPoll()
                            }
                        }
                    }
                }
                Intent.ACTION_SCREEN_OFF -> {
                    // Pause 60fps overlay animations while screen is off (0% GPU/CPU drain!)
                    handler.post {
                        if (!destroyed) {
                            holders.values.forEach { it.view.setScreenInteractive(false) }
                        }
                    }
                    // Immediately publish "sleeping" (unless GPS confirms user is actively walking/driving!)
                    enqueueOwnPresenceHeartbeat(forceImmediate = true)
                }
            }
        }
    }

    // Single background executor serializes all native HTTP polling & closed-app buzz sends (zero per-tick Thread churn)
    private val networkExecutor: ExecutorService = Executors.newSingleThreadExecutor { r ->
        Thread(r, "PawPingOverlayNet").apply { isDaemon = true }
    }

    // Background native buzz & live-activity poller (ensures vibration + notification + thought/action updates work without FCM)
    private val pollInFlight = AtomicBoolean(false)
    private var pollerScheduled = false
    @Volatile private var lastPartnerSyncElapsedMs: Long = 0L
    @Volatile private var lastOwnHeartbeatElapsedMs: Long = 0L
    @Volatile private var lastPublishedOwnActivity: String = ""
    private val pollRunnable: Runnable = object : Runnable {
        override fun run() {
            pollerScheduled = false
            if (destroyed || holders.isEmpty()) return
            runNativePollTick()
            scheduleNextPoll()
        }
    }

    // =================================================================== lifecycle

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        destroyed = false
        explicitStop = false
        uiContext = if (Build.VERSION.SDK_INT >= 30) {
            val dm = getSystemService(DisplayManager::class.java)
            val display = dm?.getDisplay(Display.DEFAULT_DISPLAY)
            if (display != null) {
                createDisplayContext(display).createWindowContext(overlayWindowType(), null)
            } else {
                this
            }
        } else {
            this
        }
        windowManager = uiContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
        ensureBuzzNotificationChannels(this)
        try {
            val filter = IntentFilter().apply {
                addAction(Intent.ACTION_SCREEN_ON)
                addAction(Intent.ACTION_SCREEN_OFF)
                addAction(Intent.ACTION_USER_PRESENT)
            }
            ContextCompat.registerReceiver(this, screenReceiver, filter, ContextCompat.RECEIVER_EXPORTED)
            screenReceiverRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "Unable to register screen wake receiver", e)
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        if (!ensureForeground()) {
            stopSelfResult(startId)
            return START_NOT_STICKY
        }
        instance = this
        if (intent == null) {
            explicitStop = false
            restorePersistedBubbles() // sticky restart after process death
            return START_STICKY
        }
        if (intent.action != ACTION_STOP) {
            explicitStop = false
        }
        dispatch(intent)
        return if (intent.action == ACTION_STOP) START_NOT_STICKY else START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        // Immediately yield Supabase polling ownership to native service on Recents swipe
        jsForegroundActive = false
        if (explicitStop || !hasVisiblePersistedBubble(this) || !Settings.canDrawOverlays(this)) return
        // Dual recovery: fast Doze-safe broadcast alarm (+1s) + system-server JobScheduler backup (+2.5s & 15m)
        OverlayRestartReceiver.scheduleRestartAlarm(applicationContext, 900L)
        OverlayWatchdogJobService.scheduleImmediateRevive(applicationContext, 2_500L)
        OverlayWatchdogJobService.schedulePeriodicWatchdog(applicationContext)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        handler.post { holders.values.forEach { settleInBounds(it, animate = false) } }
    }

    override fun onDestroy() {
        val shouldAutoRevive = !explicitStop &&
            hasVisiblePersistedBubble(applicationContext) &&
            Settings.canDrawOverlays(applicationContext)
        destroyed = true
        if (instance === this) instance = null
        pollerScheduled = false
        if (screenReceiverRegistered) {
            screenReceiverRegistered = false
            try {
                unregisterReceiver(screenReceiver)
            } catch (_: Exception) {
                // ignore
            }
        }
        networkExecutor.shutdownNow()
        handler.removeCallbacksAndMessages(null)
        holders.values.toList().forEach {
            it.snapAnimator?.cancel()
            detach(it)
        }
        holders.clear()
        detaching.toList().forEach { detach(it) }
        detaching.clear()
        removeDismissZoneNow()
        if (shouldAutoRevive) {
            // Unexpected OS/OEM kill — schedule fast restart + JobScheduler watchdog
            OverlayRestartReceiver.scheduleRestartAlarm(applicationContext, 1_200L)
            OverlayWatchdogJobService.scheduleImmediateRevive(applicationContext, 2_500L)
            OverlayWatchdogJobService.schedulePeriodicWatchdog(applicationContext)
        } else {
            OverlayRestartReceiver.cancelRestartAlarm(applicationContext)
            OverlayRestartReceiver.cancelWakePollAlarm(applicationContext)
            OverlayWatchdogJobService.cancelAllJobs(applicationContext)
        }
        super.onDestroy()
    }

    // =================================================================== commands

    /** Handles a command Intent. Must be called on the main thread. */
    fun dispatch(intent: Intent) {
        when (intent.action) {
            ACTION_UPDATE -> intent.getStringExtra(EXTRA_STATE_JSON)?.let { json ->
                try {
                    applyState(BubbleState.fromJson(json))
                } catch (e: JSONException) {
                    Log.w(TAG, "Ignoring invalid bubble state: $json", e)
                }
            }

            ACTION_SPEECH -> {
                val type = BubbleState.normalizeType(intent.getStringExtra(EXTRA_BUBBLE_TYPE))
                val explicitId = intent.getStringExtra(EXTRA_BUBBLE_ID)?.trim()?.takeIf { it.isNotEmpty() }
                val text = intent.getStringExtra(EXTRA_TEXT).orEmpty()
                val duration = intent.getLongExtra(EXTRA_DURATION_MS, BubbleState.DEFAULT_SPEECH_MS)
                val holder = if (explicitId != null && explicitId.startsWith("circle:")) {
                    // Never bleed a hidden circle's speech bubble onto a different circle's widget
                    holders[explicitId]
                } else {
                    (explicitId?.let { holders[it] })
                        ?: holders[type]
                        ?: holders.values.firstOrNull { it.type == type }
                }
                if (holder == null) {
                    Log.i(TAG, "Speech for hidden '${explicitId ?: type}' bubble ignored: $text")
                } else {
                    showSpeechOn(holder, text, duration)
                }
            }

            ACTION_VIBRATE -> intent.getLongArrayExtra(EXTRA_PATTERN)?.let { vibratePattern(this, it) }

            ACTION_RESTORE -> restorePersistedBubbles()

            ACTION_STOP -> {
                stopAll(fromNotification = intent.getBooleanExtra(EXTRA_FROM_NOTIFICATION, false))
                return
            }
        }
        scheduleStopIfIdle()
    }

    private fun applyState(state: BubbleState) {
        persistState(this, state)
        val key = state.effectiveKey
        val existing = holders[key]
        if (!state.visible) {
            existing?.let { removeBubble(it) }
            return
        }
        if (!Settings.canDrawOverlays(this)) {
            Log.w(TAG, "Overlay permission missing; cannot show '$key' bubble")
            return
        }
        val holder = if (existing != null) {
            existing.view.speechBelow = existing.anchorY - existing.view.estimatedSpeechHeight() < systemInsets().top
            existing.view.applyState(state)
            existing
        } else {
            createBubble(state) ?: return
        }
        val speech = state.speechText?.trim().orEmpty()
        if (speech.isEmpty()) {
            holder.lastSpeech = null
        } else if (speech != holder.lastSpeech) {
            showSpeechOn(holder, speech, state.speechDurationMs)
        }
    }

    private fun restorePersistedBubbles() {
        for (key in allPersistedKeys(prefs)) {
            if (holders.containsKey(key)) continue
            val json = prefs.getString("${key}_state", null) ?: continue
            try {
                val state = BubbleState.fromJson(json)
                if (state.visible) applyState(state)
            } catch (e: JSONException) {
                Log.w(TAG, "Bad persisted state for $key", e)
            }
        }
        scheduleStopIfIdle()
    }

    private fun stopAll(fromNotification: Boolean) {
        explicitStop = true
        persistAllHidden(this)
        OverlayRestartReceiver.cancelRestartAlarm(applicationContext)
        OverlayRestartReceiver.cancelWakePollAlarm(applicationContext)
        OverlayWatchdogJobService.cancelAllJobs(applicationContext)
        holders.values.toList().forEach { holder ->
            if (fromNotification) eventSink?.invoke(EVENT_DISMISSED, holder.type, holder.key)
            removeBubble(holder, persist = false)
        }
        handler.removeCallbacks(stopIfIdleRunnable)
        handler.postDelayed(stopIfIdleRunnable, 220L)
    }

    private fun scheduleStopIfIdle() {
        handler.removeCallbacks(stopIfIdleRunnable)
        if (holders.isEmpty()) handler.postDelayed(stopIfIdleRunnable, 350L)
    }

    private fun stopNow() {
        if (holders.isNotEmpty()) return
        explicitStop = true
        if (instance === this) instance = null
        OverlayRestartReceiver.cancelRestartAlarm(applicationContext)
        OverlayRestartReceiver.cancelWakePollAlarm(applicationContext)
        OverlayWatchdogJobService.cancelAllJobs(applicationContext)
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        if (lastStartId > 0) {
            stopSelfResult(lastStartId)
        } else {
            stopSelf()
        }
    }

    // =================================================================== foreground notification

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < 26) return
        val nm = getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val channel = NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_LOW).apply {
            description = "Keeps your partner and friend circle avatars floating on screen"
            setShowBadge(false)
            enableVibration(false)
            setSound(null, null)
        }
        nm.createNotificationChannel(channel)
    }

    private fun ensureForeground(): Boolean {
        return try {
            val notification = buildNotification()
            if (Build.VERSION.SDK_INT >= 34) {
                startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            } else {
                startForeground(NOTIFICATION_ID, notification)
            }
            true
        } catch (e: Exception) {
            Log.e(TAG, "Unable to enter foreground", e)
            false
        }
    }

    private fun buildNotification(): Notification {
        val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
        val contentPi = PendingIntent.getActivity(
            this, 1, dashboardIntent(BubbleState.TYPE_PARTNER, BubbleState.TYPE_PARTNER),
            PendingIntent.FLAG_UPDATE_CURRENT or immutable,
        )
        val stopIntent = Intent(this, FloatingAvatarService::class.java)
            .setAction(ACTION_STOP)
            .putExtra(EXTRA_FROM_NOTIFICATION, true)
        val stopPi = if (Build.VERSION.SDK_INT >= 26) {
            PendingIntent.getForegroundService(this, 2, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or immutable)
        } else {
            PendingIntent.getService(this, 2, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or immutable)
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(smallIcon())
            .setContentTitle("Your paw pals are floating 🐾")
            .setContentText("Tap a bubble to say hi · hold to open PawPing")
            .setOngoing(true)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setColor(0xFFFF9EBB.toInt())
            .setContentIntent(contentPi)
            .addAction(0, "Hide bubbles", stopPi)
            .build()
    }

    @SuppressLint("DiscouragedApi")
    private fun smallIcon(): Int {
        val custom = resources.getIdentifier("notification_icon", "drawable", packageName)
        return if (custom != 0) custom else applicationInfo.icon
    }

    // =================================================================== window helpers

    private fun overlayWindowType(): Int =
        if (Build.VERSION.SDK_INT >= 26) {
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
        } else {
            @Suppress("DEPRECATION")
            WindowManager.LayoutParams.TYPE_PHONE
        }

    private fun overlayParams(touchable: Boolean): WindowManager.LayoutParams {
        var flags = WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
            WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
        if (!touchable) flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
        return WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            overlayWindowType(),
            flags,
            PixelFormat.TRANSLUCENT,
        )
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).roundToInt()

    private fun screenSize(): Point {
        return if (Build.VERSION.SDK_INT >= 30) {
            val b = windowManager.currentWindowMetrics.bounds
            Point(b.width(), b.height())
        } else {
            val p = Point()
            @Suppress("DEPRECATION")
            windowManager.defaultDisplay.getRealSize(p)
            p
        }
    }

    private class Edges(val left: Int, val top: Int, val right: Int, val bottom: Int)

    @SuppressLint("DiscouragedApi", "InternalInsetResource")
    private fun systemInsets(): Edges {
        if (Build.VERSION.SDK_INT >= 30) {
            val i = windowManager.currentWindowMetrics.windowInsets.getInsetsIgnoringVisibility(
                WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout(),
            )
            return Edges(i.left, i.top, i.right, i.bottom)
        }
        fun dimen(name: String): Int {
            val id = resources.getIdentifier(name, "dimen", "android")
            return if (id > 0) resources.getDimensionPixelSize(id) else 0
        }
        return Edges(0, dimen("status_bar_height"), 0, dimen("navigation_bar_height"))
    }

    private fun applyLayout(h: BubbleHolder) {
        val v = h.view
        val screen = screenSize()
        val w = v.desiredWidth()
        val extraW = max(0, w - v.boxWidth)
        if (extraW > 0) {
            // Keep avatar anchored at exact anchorX without WindowManager clamping causing edge jumps
            val idealLeft = extraW / 2
            val maxLeftBeforeLeftEdge = h.anchorX.coerceAtLeast(0)
            val maxRightBeforeRightEdge = (screen.x - (h.anchorX + v.boxWidth)).coerceAtLeast(0)
            val minLeftToFitRight = (extraW - maxRightBeforeRightEdge).coerceAtLeast(0)
            val resolvedBoxLeft = idealLeft.coerceIn(minLeftToFitRight.coerceAtMost(extraW), maxLeftBeforeLeftEdge.coerceAtMost(extraW))
            v.horizontalBias = (resolvedBoxLeft.toFloat() / extraW.toFloat()).coerceIn(0f, 1f)
        }
        h.params.width = w
        h.params.height = v.desiredHeight()
        h.params.x = (h.anchorX - v.boxLeftInView).coerceIn(0, max(0, screen.x - w))
        h.params.y = (h.anchorY - v.boxTopInView).coerceIn(0, max(0, screen.y - h.params.height))
        if (h.attached) {
            try {
                windowManager.updateViewLayout(v, h.params)
            } catch (e: IllegalArgumentException) {
                Log.w(TAG, "updateViewLayout on detached bubble", e)
            }
        }
    }

    private fun clampAnchor(h: BubbleHolder) {
        val screen = screenSize()
        h.anchorX = h.anchorX.coerceIn(0, max(0, screen.x - h.view.boxWidth))
        h.anchorY = h.anchorY.coerceIn(0, max(0, screen.y - h.view.boxHeight))
    }

    private fun savePosition(h: BubbleHolder) {
        prefs.edit()
            .putInt("${h.key}_x", h.anchorX)
            .putInt("${h.key}_y", h.anchorY)
            .putBoolean("${h.key}_right", h.view.dockedRight)
            .apply()
    }

    // =================================================================== bubbles

    private fun createBubble(state: BubbleState): BubbleHolder? {
        val key = state.effectiveKey
        val type = state.bubbleType
        val view = AvatarBubbleView(uiContext)
        val h = BubbleHolder(key, type, view)
        view.applyState(state)

        val screen = screenSize()
        val ins = systemInsets()
        val circleCountBefore = holders.values.count { it.type == BubbleState.TYPE_CIRCLE }
        val defaultRight = !(type == BubbleState.TYPE_CIRCLE && circleCountBefore % 2 == 0)
        val usableTop = (screen.y * 0.16f).roundToInt()
        val rowIndex = if (type == BubbleState.TYPE_CIRCLE) (circleCountBefore / 2) else 0
        val defaultY = if (type == BubbleState.TYPE_CIRCLE) {
            usableTop + dp(112) * ((rowIndex % 4) + (if (defaultRight) 1 else 0))
        } else {
            usableTop
        }
        val defaultX = if (defaultRight) screen.x - view.boxWidth - ins.right else ins.left

        if (prefs.contains("${key}_x")) {
            h.anchorX = prefs.getInt("${key}_x", defaultX)
            h.anchorY = prefs.getInt("${key}_y", defaultY)
            view.dockedRight = h.anchorX + view.boxWidth / 2 > screen.x / 2
        } else {
            view.dockedRight = prefs.getBoolean("${key}_right", defaultRight)
            h.anchorY = prefs.getInt("${key}_y", defaultY)
            h.anchorX = if (view.dockedRight) screen.x - view.boxWidth - ins.right else ins.left
        }
        val minX = ins.left
        val maxX = max(minX, screen.x - ins.right - view.boxWidth)
        val minY = max(0, ins.top - dp(16))
        val maxY = max(minY, screen.y - ins.bottom - view.boxHeight)
        h.anchorX = h.anchorX.coerceIn(minX, maxX)
        h.anchorY = h.anchorY.coerceIn(minY, maxY)
        view.dockedRight = h.anchorX + view.boxWidth / 2 > screen.x / 2
        view.speechBelow = h.anchorY - view.estimatedSpeechHeight() < ins.top

        view.listener = object : AvatarBubbleView.Listener {
            override fun onBubbleLayoutChanged(view: AvatarBubbleView) = applyLayout(h)
        }
        attachTouch(h)
        applyLayout(h)

        try {
            windowManager.addView(view, h.params)
            h.attached = true
        } catch (e: Exception) {
            Log.e(TAG, "Unable to add '$key' bubble overlay", e)
            return null
        }
        holders[key] = h
        explicitStop = false
        handler.removeCallbacks(stopIfIdleRunnable)
        OverlayWatchdogJobService.schedulePeriodicWatchdog(applicationContext)
        ensurePollerRunning()

        // cute pop-in
        val c = view.avatarCenterInView()
        view.pivotX = c.x
        view.pivotY = c.y
        view.scaleX = 0.3f
        view.scaleY = 0.3f
        view.alpha = 0f
        view.animate().scaleX(1f).scaleY(1f).alpha(1f)
            .setDuration(380L)
            .setInterpolator(OvershootInterpolator(2f))
            .start()
        return h
    }

    private fun removeBubble(h: BubbleHolder, persist: Boolean = true) {
        holders.remove(h.key)
        if (persist) persistState(this, h.view.state.copy(visible = false))
        h.snapAnimator?.cancel()
        h.view.listener = null
        h.view.setOnTouchListener(null)
        detaching += h
        val v = h.view
        val c = v.avatarCenterInView()
        v.pivotX = c.x
        v.pivotY = c.y
        v.animate().cancel()
        v.animate().scaleX(0f).scaleY(0f).alpha(0f)
            .setDuration(180L)
            .withEndAction { detach(h) }
            .start()
        scheduleStopIfIdle()
    }

    private fun detach(h: BubbleHolder) {
        detaching -= h
        if (!h.attached) return
        h.attached = false
        try {
            windowManager.removeViewImmediate(h.view)
        } catch (e: Exception) {
            Log.w(TAG, "removeView failed", e)
        }
    }

    private fun showSpeechOn(h: BubbleHolder, text: String, durationMs: Long) {
        val clean = text.trim()
        if (clean.isEmpty()) return
        h.lastSpeech = clean
        val ins = systemInsets()
        h.view.speechBelow = h.anchorY - h.view.estimatedSpeechHeight() < ins.top
        h.view.showSpeech(clean, durationMs)
        h.view.playTapAnimation(withHearts = false)
        h.view.announceForAccessibility(clean)
    }

    /**
     * Keeps the floating pet anywhere the user dropped it on screen — gently clamping only
     * if it overlaps system bars/cutouts — and updates bubble orientation dynamically.
     */
    private fun settleInBounds(h: BubbleHolder, animate: Boolean) {
        if (!h.attached) return
        val screen = screenSize()
        val ins = systemInsets()
        val minX = ins.left
        val maxX = max(minX, screen.x - ins.right - h.view.boxWidth)
        val minY = max(0, ins.top - dp(16))
        val maxY = max(minY, screen.y - ins.bottom - h.view.boxHeight)
        val targetX = h.anchorX.coerceIn(minX, maxX)
        val targetY = h.anchorY.coerceIn(minY, maxY)
        h.view.dockedRight = targetX + h.view.boxWidth / 2 > screen.x / 2
        h.view.speechBelow = targetY - h.view.estimatedSpeechHeight() < ins.top
        h.snapAnimator?.cancel()
        if (!animate || (targetX == h.anchorX && targetY == h.anchorY)) {
            h.anchorX = targetX
            h.anchorY = targetY
            applyLayout(h)
            savePosition(h)
            return
        }
        val sx = h.anchorX
        val sy = h.anchorY
        h.snapAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 220L
            interpolator = DecelerateInterpolator()
            addUpdateListener {
                val t = it.animatedValue as Float
                h.anchorX = (sx + (targetX - sx) * t).roundToInt()
                h.anchorY = (sy + (targetY - sy) * t).roundToInt()
                applyLayout(h)
            }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }

                override fun onAnimationEnd(animation: Animator) {
                    if (!cancelled && h.attached) {
                        h.anchorX = targetX
                        h.anchorY = targetY
                        applyLayout(h)
                        savePosition(h)
                    }
                }
            })
            start()
        }
    }

    // =================================================================== gestures

    @SuppressLint("ClickableViewAccessibility")
    private fun attachTouch(h: BubbleHolder) {
        val slop = max(ViewConfiguration.get(uiContext).scaledTouchSlop, dp(6)).toFloat()
        var downRawX = 0f
        var downRawY = 0f
        var startAnchorX = 0
        var startAnchorY = 0
        var downTime = 0L
        var dragging = false
        var longPressFired = false
        var ignoreGesture = false
        var hovering = false

        val longPress = Runnable {
            if (!dragging && !ignoreGesture) {
                longPressFired = true
                onLongPress(h)
            }
        }

        h.view.setOnTouchListener { v, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    ignoreGesture = false
                    dragging = false
                    longPressFired = false
                    hovering = false
                    if (h.view.isPointInSpeech(e.x, e.y) && !h.view.isPointOnAvatar(e.x, e.y)) {
                        // tapping the speech bubble just dismisses it
                        ignoreGesture = true
                        h.view.hideSpeech()
                        return@setOnTouchListener true
                    }
                    if (h.view.isPointInThought(e.x, e.y) && !h.view.isPointOnAvatar(e.x, e.y)) {
                        // tapping the partner thought cloud tucks it away until status changes
                        ignoreGesture = true
                        h.view.dismissThoughtForCurrentStatus()
                        return@setOnTouchListener true
                    }
                    if (!h.view.isPointOnAvatar(e.x, e.y)) {
                        // Ignore touches in empty transparent padding beside wide bubbles
                        ignoreGesture = true
                        return@setOnTouchListener false
                    }
                    h.snapAnimator?.cancel()
                    downRawX = e.rawX
                    downRawY = e.rawY
                    startAnchorX = h.anchorX
                    startAnchorY = h.anchorY
                    downTime = SystemClock.uptimeMillis()
                    v.postDelayed(longPress, LONG_PRESS_MS)
                    true
                }

                MotionEvent.ACTION_MOVE -> {
                    if (ignoreGesture || longPressFired) return@setOnTouchListener true
                    val dx = e.rawX - downRawX
                    val dy = e.rawY - downRawY
                    if (!dragging && hypot(dx, dy) > slop) {
                        dragging = true
                        v.removeCallbacks(longPress)
                        onDragStart(h)
                    }
                    if (dragging) {
                        h.anchorX = (startAnchorX + dx).roundToInt()
                        h.anchorY = (startAnchorY + dy).roundToInt()
                        clampAnchor(h)
                        val nowHovering = applyDismissMagnet(h)
                        if (nowHovering != hovering) {
                            hovering = nowHovering
                            dismissView?.isTargetActive = nowHovering
                            if (nowHovering) h.view.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
                        }
                        applyLayout(h)
                    }
                    true
                }

                MotionEvent.ACTION_UP -> {
                    v.removeCallbacks(longPress)
                    if (ignoreGesture) {
                        h.view.isDragging = false
                        return@setOnTouchListener true
                    }
                    val elapsed = SystemClock.uptimeMillis() - downTime
                    when {
                        longPressFired -> h.view.isDragging = false
                        dragging -> onDragEnd(h, dropOnDismiss = hovering)
                        elapsed < TAP_MAX_MS -> {
                            h.view.isDragging = false
                            onTap(h)
                        }
                        else -> h.view.isDragging = false
                    }
                    true
                }

                MotionEvent.ACTION_CANCEL -> {
                    v.removeCallbacks(longPress)
                    if (dragging && !ignoreGesture) {
                        onDragEnd(h, dropOnDismiss = false)
                    } else {
                        h.view.isDragging = false
                    }
                    true
                }

                else -> false
            }
        }
    }

    private fun onTap(h: BubbleHolder) {
        h.view.playTapAnimation(withHearts = true)
        h.view.performHapticFeedback(HapticFeedbackConstants.CONTEXT_CLICK)
        val deliveredToJs = eventSink?.invoke(EVENT_TAP, h.type, h.key) == true
        if (!deliveredToJs) {
            sendClosedAppBuzz(h)
        }
    }

    private fun sendClosedAppBuzz(h: BubbleHolder) {
        val now = SystemClock.elapsedRealtime()
        val last = lastNativeBuzzAt[h.key] ?: 0L
        if (last > 0L && now - last < NATIVE_BUZZ_COOLDOWN_MS) return

        val raw = prefs.getString(KEY_BUZZ_CONTEXT, null)?.trim()
        if (raw.isNullOrEmpty()) return

        val ctx = try {
            JSONObject(raw)
        } catch (e: Exception) {
            Log.w(TAG, "Malformed buzz context JSON", e)
            return
        }

        fun optClean(key: String): String =
            if (ctx.isNull(key)) "" else ctx.optString(key, "").trim()

        val supabaseUrl = optClean("supabaseUrl").trimEnd('/')
        val anonKey = optClean("anonKey")
        var accessToken = optClean("accessToken")
        val refreshToken = optClean("refreshToken")
        val userId = optClean("userId")

        var groupId = ""
        val toUserIds = ArrayList<String>()
        var targetDisplayName = ""
        if (h.type == BubbleState.TYPE_CIRCLE) {
            val rest = if (h.key.startsWith("circle:")) h.key.removePrefix("circle:") else ""
            val keyParts = rest.split(":")
            val targetGroupId = keyParts.getOrNull(0).orEmpty()
            val targetMemberId = keyParts.getOrNull(1).orEmpty()
            if (targetGroupId.isNotEmpty() && targetMemberId.isNotEmpty()) {
                // Per-member circle mascot: buzz this exact friend!
                groupId = targetGroupId
                toUserIds.add(targetMemberId)
                targetDisplayName = h.view.state.label.trim()
            } else {
                val circlesArr = ctx.optJSONArray("circles")
                var matched = false
                if (circlesArr != null && targetGroupId.isNotEmpty()) {
                    for (i in 0 until circlesArr.length()) {
                        val item = circlesArr.optJSONObject(i) ?: continue
                        val cid = if (item.isNull("groupId")) "" else item.optString("groupId", "").trim()
                        if (cid == targetGroupId) {
                            groupId = cid
                            val arr = item.optJSONArray("userIds")
                            if (arr != null) {
                                for (j in 0 until arr.length()) {
                                    if (!arr.isNull(j)) {
                                        val uid = arr.optString(j, "").trim()
                                        if (uid.isNotEmpty()) toUserIds.add(uid)
                                    }
                                }
                            }
                            matched = true
                            break
                        }
                    }
                }
                if (!matched) {
                    groupId = optClean("circleGroupId")
                    val arr = ctx.optJSONArray("circleUserIds")
                    if (arr != null) {
                        for (i in 0 until arr.length()) {
                            if (!arr.isNull(i)) {
                                val id = arr.optString(i, "").trim()
                                if (id.isNotEmpty()) toUserIds.add(id)
                            }
                        }
                    }
                }
            }
        } else {
            groupId = optClean("partnerGroupId")
            val partnerId = optClean("partnerUserId")
            targetDisplayName = optClean("partnerName")
            if (partnerId.isNotEmpty()) toUserIds.add(partnerId)
        }

        if (
            supabaseUrl.isEmpty() ||
            anonKey.isEmpty() ||
            accessToken.isEmpty() ||
            userId.isEmpty() ||
            groupId.isEmpty() ||
            toUserIds.isEmpty()
        ) {
            return
        }

        lastNativeBuzzAt[h.key] = now

        try {
            networkExecutor.execute {
                if (destroyed) return@execute
                try {
                    val buzzId = UUID.randomUUID().toString()
                    val toArray = JSONArray()
                    for (uid in toUserIds) toArray.put(uid)
                    val insertBody = JSONObject().apply {
                        put("id", buzzId)
                        put("group_id", groupId)
                        put("from_user_id", userId)
                        put("to_user_ids", toArray)
                        put("pattern", "short")
                    }.toString()

                    var insertCode = postJson(
                        urlString = "$supabaseUrl/rest/v1/buzzes",
                        anonKey = anonKey,
                        accessToken = accessToken,
                        body = insertBody,
                        preferMinimal = true,
                    )
                    if (insertCode == 401 && refreshToken.isNotEmpty() && !jsForegroundActive) {
                        val refreshed = refreshSupabaseTokenLocked(supabaseUrl, anonKey)
                        if (refreshed != null) {
                            accessToken = refreshed
                            insertCode = postJson(
                                urlString = "$supabaseUrl/rest/v1/buzzes",
                                anonKey = anonKey,
                                accessToken = accessToken,
                                body = insertBody,
                                preferMinimal = true,
                            )
                        }
                    }
                    if (insertCode in 200..299) {
                        markBuzzSeen(buzzId)
                        if (!destroyed) {
                            val confirmText = if (targetDisplayName.isNotEmpty()) {
                                "Buzzed ${targetDisplayName.split(Regex("\\s+")).first()}! \uD83D\uDC3E"
                            } else {
                                "Buzzed! \uD83D\uDC3E"
                            }
                            handler.post {
                                if (!destroyed && holders[h.key] === h) {
                                    showSpeechOn(h, confirmText, 2200L)
                                }
                            }
                        }
                        val pushBody = JSONObject().apply {
                            put("buzzId", buzzId)
                        }.toString()
                        val pushCode = postJson(
                            urlString = "$supabaseUrl/functions/v1/send-buzz-push",
                            anonKey = anonKey,
                            accessToken = accessToken,
                            body = pushBody,
                            preferMinimal = false,
                        )
                        if (pushCode !in 200..299) {
                            Log.d(TAG, "Closed-app buzz push returned HTTP $pushCode (native poller handles delivery)")
                        }
                    } else {
                        Log.w(TAG, "Closed-app buzz insert failed with HTTP $insertCode")
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Closed-app buzz failed for '${h.key}'", e)
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Closed-app buzz enqueue rejected", e)
        }
    }

    fun postBuzzSpeechToHolder(holderKey: String, speech: String, fallbackKey: String? = null) {
        if (destroyed) return
        handler.post {
            if (destroyed) return@post
            val target = holders[holderKey] ?: fallbackKey?.let { holders[it] }
            if (target != null) {
                showSpeechOn(target, speech, 5000L)
            }
        }
    }

    fun triggerImmediatePollFromWake() {
        if (destroyed) return
        handler.post {
            if (destroyed || holders.isEmpty()) return@post
            runNativePollTick()
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            val interactive = if (Build.VERSION.SDK_INT >= 20) pm?.isInteractive != false else true
            if (!interactive) {
                OverlayRestartReceiver.scheduleWakePollAlarm(applicationContext, SCREEN_OFF_ALARM_POLL_MS)
            } else if (!pollerScheduled) {
                scheduleNextPoll()
            }
        }
    }

    private fun ensurePollerRunning() {
        if (destroyed || holders.isEmpty() || pollerScheduled) return
        pollerScheduled = true
        handler.postDelayed(pollRunnable, 1500L)
    }

    private fun scheduleNextPoll() {
        if (destroyed || holders.isEmpty() || pollerScheduled) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val interactive = if (Build.VERSION.SDK_INT >= 20) pm?.isInteractive != false else true
        if (interactive) {
            OverlayRestartReceiver.cancelWakePollAlarm(applicationContext)
        } else {
            // Handler.postDelayed freezes in CPU sleep — arm Doze-safe alarm so locked phones still receive buzzes!
            OverlayRestartReceiver.scheduleWakePollAlarm(applicationContext, SCREEN_OFF_ALARM_POLL_MS)
        }
        val delay = if (interactive) POLL_INTERVAL_ACTIVE_MS else POLL_INTERVAL_IDLE_MS
        pollerScheduled = true
        handler.postDelayed(pollRunnable, delay)
    }

    private fun parseIsoMillis(iso: String?): Long? = parseIsoMillisStatic(iso)

    private fun getJsonWithRefresh(
        urlString: String,
        supabaseUrl: String,
        anonKey: String,
        initialToken: String,
    ): Triple<Int, String, String> = getJsonWithRefreshStatic(applicationContext, urlString, supabaseUrl, anonKey, initialToken)

    private fun readOwnBattery(): Pair<Int, Boolean> {
        var level = 100
        var charging = false
        try {
            val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
            if (bm != null && Build.VERSION.SDK_INT >= 21) {
                val cap = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
                if (cap in 0..100) level = cap
                if (Build.VERSION.SDK_INT >= 23) charging = bm.isCharging
            }
            val batIntent = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
            if (batIntent != null) {
                val rawLevel = batIntent.getIntExtra(BatteryManager.EXTRA_LEVEL, -1)
                val rawScale = batIntent.getIntExtra(BatteryManager.EXTRA_SCALE, -1)
                if (rawLevel >= 0 && rawScale > 0) {
                    level = ((rawLevel * 100f) / rawScale).roundToInt().coerceIn(0, 100)
                }
                val st = batIntent.getIntExtra(BatteryManager.EXTRA_STATUS, -1)
                charging = st == BatteryManager.BATTERY_STATUS_CHARGING || st == BatteryManager.BATTERY_STATUS_FULL
            }
        } catch (_: Exception) {
            // fallback defaults
        }
        return Pair(level, charging)
    }

    private fun enqueueOwnPresenceHeartbeat(forceImmediate: Boolean) {
        if (destroyed) return
        try {
            networkExecutor.execute {
                if (destroyed) return@execute
                publishOwnActivityHeartbeat(forceImmediate = forceImmediate)
            }
        } catch (_: Exception) {
            // executor shutting down
        }
    }

    /**
     * Keeps this user's own `locations.movement_state`, `battery_level`, `is_charging`, and `updated_at`
     * fresh in Supabase even when PawPing is closed/minimized — fixing the "stuck in sleeping" bug
     * whenever the user unlocks or uses their phone without foreground GPS running!
     */
    private fun publishOwnActivityHeartbeat(forceImmediate: Boolean, initialToken: String? = null) {
        if (destroyed) return
        val nowElapsed = SystemClock.elapsedRealtime()
        val activity = DeviceActivityHelper.getDeviceActivity(applicationContext)
        if (!forceImmediate &&
            activity == lastPublishedOwnActivity &&
            nowElapsed - lastOwnHeartbeatElapsedMs < OWN_HEARTBEAT_INTERVAL_MS
        ) {
            return
        }
        val latestRaw = prefs.getString(KEY_BUZZ_CONTEXT, null)?.trim() ?: return
        val ctx = try { JSONObject(latestRaw) } catch (_: Exception) { return }
        fun optClean(k: String): String = if (ctx.isNull(k)) "" else ctx.optString(k, "").trim()

        val supabaseUrl = optClean("supabaseUrl").trimEnd('/')
        val anonKey = optClean("anonKey")
        var accessToken = initialToken?.takeIf { it.isNotEmpty() } ?: optClean("accessToken")
        val userId = optClean("userId")
        if (supabaseUrl.isEmpty() || anonKey.isEmpty() || accessToken.isEmpty() || userId.isEmpty()) return

        val shareIds = LinkedHashSet<String>()
        val shareArr = ctx.optJSONArray("shareGroupIds")
        if (shareArr != null) {
            for (i in 0 until shareArr.length()) {
                val sid = if (shareArr.isNull(i)) "" else shareArr.optString(i, "").trim()
                if (sid.isNotEmpty()) shareIds.add(sid)
            }
        } else {
            // Fallback for older context payloads before shareGroupIds was added
            val pg = optClean("partnerGroupId")
            if (pg.isNotEmpty()) shareIds.add(pg)
        }
        if (shareIds.isEmpty()) return

        val (batLevel, isCharging) = readOwnBattery()
        val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
        val nowIso = sdf.format(Date(System.currentTimeMillis()))
        val recentlyMovingByGps = lastGpsMovingElapsedMs > 0L && (nowElapsed - lastGpsMovingElapsedMs) in 0L until GPS_MOVING_GRACE_MS
        val bodyObj = JSONObject().apply {
            // Never overwrite active walking/running/driving from GPS with sleeping/using_phone while phone is in pocket!
            if (!recentlyMovingByGps) {
                put("movement_state", activity)
            }
            put("battery_level", batLevel)
            put("is_charging", isCharging)
            put("updated_at", nowIso)
        }
        val body = bodyObj.toString()

        val uidEnc = URLEncoder.encode(userId, "UTF-8")
        val groupFilter = URLEncoder.encode("(${shareIds.joinToString(",")})", "UTF-8")
        val url = "$supabaseUrl/rest/v1/locations?user_id=eq.$uidEnc&group_id=in.$groupFilter"

        var code = patchJson(url, anonKey, accessToken, body)
        if (code == 401 && !jsForegroundActive) {
            val refreshed = refreshSupabaseTokenLocked(supabaseUrl, anonKey)
            if (refreshed != null) {
                accessToken = refreshed
                code = patchJson(url, anonKey, accessToken, body)
            }
        }
        if (code in 200..299) {
            lastOwnHeartbeatElapsedMs = nowElapsed
            lastPublishedOwnActivity = activity
        }
    }

    private fun runNativePollTick() {
        if (destroyed || jsForegroundActive) return
        val raw = prefs.getString(KEY_BUZZ_CONTEXT, null)?.trim()
        if (raw.isNullOrEmpty()) return
        if (!pollInFlight.compareAndSet(false, true)) return

        val activeHolderKeys = HashSet(holders.keys)
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        val isInteractive = if (Build.VERSION.SDK_INT >= 20) pm?.isInteractive != false else true

        try {
            networkExecutor.execute {
                try {
                    if (destroyed || jsForegroundActive) return@execute
                    // 1. Poll incoming buzzes via shared persisted-cursor headless engine (notifies + vibrates + pops speech)
                    val freshToken = pollBuzzesHeadless(applicationContext)

                    // 2. Keep our own live activity & battery fresh so our partner/friends never see us stuck in sleeping!
                    publishOwnActivityHeartbeat(forceImmediate = false, initialToken = freshToken)

                    // 3. Periodically batch-sync ALL active mascots (Partner + every visible Circle Member) when screen is on
                    val nowElapsed = SystemClock.elapsedRealtime()
                    if (!destroyed && !jsForegroundActive && isInteractive && activeHolderKeys.isNotEmpty() &&
                        nowElapsed - lastPartnerSyncElapsedMs >= PARTNER_SYNC_INTERVAL_MS
                    ) {
                        val latestRaw = prefs.getString(KEY_BUZZ_CONTEXT, null)?.trim() ?: return@execute
                        val ctx = JSONObject(latestRaw)
                        fun optClean(k: String): String =
                            if (ctx.isNull(k)) "" else ctx.optString(k, "").trim()
                        val supabaseUrl = optClean("supabaseUrl").trimEnd('/')
                        val anonKey = optClean("anonKey")
                        val accessToken = freshToken ?: optClean("accessToken")
                        if (supabaseUrl.isNotEmpty() && anonKey.isNotEmpty() && accessToken.isNotEmpty()) {
                            lastPartnerSyncElapsedMs = nowElapsed
                            syncAllTrackedLiveStates(supabaseUrl, anonKey, accessToken, ctx, activeHolderKeys)
                        }
                    }
                } catch (e: Exception) {
                    Log.d(TAG, "Native poll tick skipped: ${e.message}")
                } finally {
                    pollInFlight.set(false)
                }
            }
        } catch (_: Exception) {
            pollInFlight.set(false)
        }
    }

    private class TrackedTarget(
        val holderKey: String,
        val groupId: String,
        val userId: String,
    )

    private fun syncAllTrackedLiveStates(
        supabaseUrl: String,
        anonKey: String,
        accessToken: String,
        ctx: JSONObject,
        activeHolderKeys: Set<String>,
    ) {
        val targets = ArrayList<TrackedTarget>()
        val trackedArr = ctx.optJSONArray("trackedTargets")
        if (trackedArr != null) {
            for (i in 0 until trackedArr.length()) {
                val item = trackedArr.optJSONObject(i) ?: continue
                val hKey = if (item.isNull("holderKey")) "" else item.optString("holderKey", "").trim()
                val gid = if (item.isNull("groupId")) "" else item.optString("groupId", "").trim()
                val uid = if (item.isNull("userId")) "" else item.optString("userId", "").trim()
                if (hKey.isNotEmpty() && gid.isNotEmpty() && uid.isNotEmpty() && activeHolderKeys.contains(hKey)) {
                    targets.add(TrackedTarget(hKey, gid, uid))
                }
            }
        }
        // Backward-compatible fallback for Partner if trackedTargets was not provided
        if (targets.isEmpty() && activeHolderKeys.contains(BubbleState.TYPE_PARTNER)) {
            val pg = if (ctx.isNull("partnerGroupId")) "" else ctx.optString("partnerGroupId", "").trim()
            val pu = if (ctx.isNull("partnerUserId")) "" else ctx.optString("partnerUserId", "").trim()
            if (pg.isNotEmpty() && pu.isNotEmpty()) {
                targets.add(TrackedTarget(BubbleState.TYPE_PARTNER, pg, pu))
            }
        }
        if (targets.isEmpty()) return

        val groupIds = targets.map { it.groupId }.toSet()
        val userIds = targets.map { it.userId }.toSet()
        val groupFilter = URLEncoder.encode("(${groupIds.joinToString(",")})", "UTF-8")
        val userFilter = URLEncoder.encode("(${userIds.joinToString(",")})", "UTF-8")

        val locUrl = "$supabaseUrl/rest/v1/locations?select=group_id,user_id,movement_state,battery_level,is_charging,updated_at&group_id=in.$groupFilter&user_id=in.$userFilter"
        val statusUrl = "$supabaseUrl/rest/v1/statuses?select=group_id,user_id,preset_key,emoji,message,expires_at,updated_at&group_id=in.$groupFilter&user_id=in.$userFilter"

        val locResp = getJsonWithRefresh(locUrl, supabaseUrl, anonKey, accessToken)
        val statusResp = getJsonWithRefresh(statusUrl, supabaseUrl, anonKey, locResp.third)
        if (locResp.first !in 200..299 && statusResp.first !in 200..299) return

        val locMap = HashMap<String, JSONObject>()
        if (locResp.first in 200..299 && locResp.second.isNotEmpty()) {
            val arr = JSONArray(locResp.second)
            for (i in 0 until arr.length()) {
                val row = arr.optJSONObject(i) ?: continue
                val gid = row.optString("group_id", "").trim()
                val uid = row.optString("user_id", "").trim()
                if (gid.isNotEmpty() && uid.isNotEmpty()) locMap["$gid:$uid"] = row
            }
        }

        val statusFetched = statusResp.first in 200..299
        val statusMap = HashMap<String, JSONObject>()
        if (statusFetched && statusResp.second.isNotEmpty()) {
            val arr = JSONArray(statusResp.second)
            for (i in 0 until arr.length()) {
                val row = arr.optJSONObject(i) ?: continue
                val gid = row.optString("group_id", "").trim()
                val uid = row.optString("user_id", "").trim()
                if (gid.isNotEmpty() && uid.isNotEmpty()) statusMap["$gid:$uid"] = row
            }
        }

        val nowMs = System.currentTimeMillis()
        for (target in targets) {
            if (destroyed) return
            val mapKey = "${target.groupId}:${target.userId}"
            val locRow = locMap[mapKey]
            val statusRow = statusMap[mapKey]

            var newBattery: Int? = null
            var newCharging: Boolean? = null
            var rawMovement: String? = null
            var isStale = false

            if (locRow != null) {
                if (!locRow.isNull("battery_level")) newBattery = locRow.optInt("battery_level").coerceIn(0, 100)
                if (!locRow.isNull("is_charging")) newCharging = locRow.optBoolean("is_charging", false)
                rawMovement = locRow.optString("movement_state", "stationary").trim()
                val updatedMs = parseIsoMillis(locRow.optString("updated_at", ""))
                if (updatedMs != null && nowMs - updatedMs > STALE_LOCATION_MS) {
                    isStale = true
                }
            }

            var thoughtText: String? = null
            var moodEmoji: String? = null
            var presetKey: String? = null
            var statusMsg: String? = null
            var recentlyUpdatedStatus = false

            if (statusRow != null) {
                val expMs = parseIsoMillis(statusRow.optString("expires_at", ""))
                val active = expMs == null || expMs > nowMs
                val stUpdatedMs = parseIsoMillis(statusRow.optString("updated_at", ""))
                if (stUpdatedMs != null && nowMs - stUpdatedMs <= RECENT_STATUS_AWAKE_MS) {
                    recentlyUpdatedStatus = true
                }
                if (active) {
                    presetKey = if (statusRow.isNull("preset_key")) null else statusRow.optString("preset_key", "").trim().takeIf { it.isNotEmpty() }
                    moodEmoji = if (statusRow.isNull("emoji")) null else statusRow.optString("emoji", "").trim().takeIf { it.isNotEmpty() }
                    statusMsg = if (statusRow.isNull("message")) null else statusRow.optString("message", "").trim().takeIf { it.isNotEmpty() }
                    val joined = listOfNotNull(moodEmoji, statusMsg).joinToString(" ").trim()
                    if (joined.isNotEmpty()) thoughtText = joined.take(80)
                }
            }

            // If they just posted a status within 5 min, don't force sleeping due to stale GPS!
            if (isStale && recentlyUpdatedStatus) {
                isStale = false
                if (rawMovement == "sleeping") rawMovement = "using_phone"
            }

            val statusEmotion = inferStatusEmotion(presetKey, moodEmoji, statusMsg)
            val lowBatSad = newBattery != null && newBattery <= 15 && newCharging != true && rawMovement == "stationary"

            val resolvedReaction: String? = when {
                isStale || rawMovement == "sleeping" -> "sleepy"
                rawMovement == "driving" -> "driving"
                rawMovement == "running" -> "running"
                rawMovement == "walking" -> "walking"
                rawMovement == "gaming" || statusEmotion == "gaming" -> "gaming"
                statusEmotion != null -> statusEmotion
                lowBatSad -> "sad"
                rawMovement == "using_phone" -> "using_phone"
                rawMovement != null -> "idle"
                else -> null
            }

            val holderKey = target.holderKey
            handler.post {
                if (destroyed) return@post
                val holder = holders[holderKey] ?: return@post
                val cur = holder.view.state
                val keepTransient = (cur.reaction == "sos" || cur.reaction == "buzzed") && holder.view.isSpeechVisible
                val updated = cur.copy(
                    batteryLevel = newBattery ?: cur.batteryLevel,
                    isCharging = newCharging ?: cur.isCharging,
                    moodEmoji = if (statusFetched) moodEmoji else cur.moodEmoji,
                    thoughtText = if (statusFetched) thoughtText else cur.thoughtText,
                    reaction = if (keepTransient) cur.reaction else (resolvedReaction ?: cur.reaction),
                )
                if (updated != cur) {
                    persistState(this, updated)
                    holder.view.speechBelow = holder.anchorY - holder.view.estimatedSpeechHeight() < systemInsets().top
                    holder.view.applyState(updated)
                }
            }
        }
    }

    private fun inferStatusEmotion(presetKey: String?, emoji: String?, msg: String?): String? {
        val p = presetKey?.lowercase(Locale.ROOT).orEmpty()
        val e = emoji.orEmpty()
        val m = msg?.lowercase(Locale.ROOT).orEmpty()
        if (p == "in_love") return "love"
        if (p == "miss_you") return "sad"
        if (p == "grumpy") return "angry"
        if (p == "feeling_shy") return "shy"
        if (p == "working" || p == "busy_right_now") return "working"
        if (p == "gaming") return "gaming"
        if (p == "sleepy") return "sleepy"

        if (e.contains("\uD83E\uDD70") || e.contains("\uD83D\uDE0D") || e.contains("❤") || e.contains("\uD83D\uDC95") || e.contains("\uD83D\uDC96") || e.contains("\uD83D\uDC97") || e.contains("\uD83D\uDC8C")) return "love"
        if (e.contains("\uD83D\uDE22") || e.contains("\uD83E\uDD7A") || e.contains("\uD83D\uDE2D") || e.contains("\uD83D\uDE14") || e.contains("\uD83D\uDC94")) return "sad"
        if (e.contains("\uD83D\uDE20") || e.contains("\uD83D\uDE24") || e.contains("\uD83D\uDE21") || e.contains("\uD83D\uDCA2")) return "angry"
        if (e.contains("\uD83D\uDE33") || e.contains("\uD83E\uDEE3") || e.contains("\uD83D\uDE48")) return "shy"
        if (e.contains("\uD83D\uDCBB") || e.contains("\uD83D\uDCBC") || e.contains("\uD83D\uDCDA")) return "working"
        if (e.contains("\uD83C\uDFAE") || e.contains("\uD83D\uDD79")) return "gaming"
        if (e.contains("\uD83D\uDE34") || e.contains("\uD83D\uDCA4") || e.contains("\uD83E\uDD71")) return "sleepy"

        if (m.contains("love") || m.contains("kiss") || m.contains("heart")) return "love"
        if (m.contains("sad") || m.contains("miss") || m.contains("lonely") || m.contains("cry")) return "sad"
        if (m.contains("angry") || m.contains("mad") || m.contains("hangry") || m.contains("grumpy")) return "angry"
        if (m.contains("shy") || m.contains("blush")) return "shy"
        if (m.contains("work") || m.contains("study") || m.contains("meeting") || m.contains("office") || m.contains("busy")) return "working"
        if (m.contains("game") || m.contains("gaming")) return "gaming"
        if (m.contains("sleep") || m.contains("nap") || m.contains("tired") || m.contains("goodnight")) return "sleepy"
        return null
    }

    private fun refreshSupabaseTokenLocked(
        supabaseUrl: String,
        anonKey: String,
    ): String? = refreshSupabaseTokenStatic(applicationContext, supabaseUrl, anonKey)

    private fun getJson(urlString: String, anonKey: String, accessToken: String): Pair<Int, String> =
        getJsonStatic(urlString, anonKey, accessToken)

    private fun patchJson(
        urlString: String,
        anonKey: String,
        accessToken: String,
        body: String,
    ): Int {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "PATCH"
            connectTimeout = 8000
            readTimeout = 8000
            doOutput = true
            setRequestProperty("apikey", anonKey)
            setRequestProperty("Authorization", "Bearer $accessToken")
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("Prefer", "return=minimal")
        }
        return try {
            val bytes = body.toByteArray(Charsets.UTF_8)
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            stream?.use { it.readBytes() }
            code
        } finally {
            conn.disconnect()
        }
    }

    private fun postJson(
        urlString: String,
        anonKey: String,
        accessToken: String,
        body: String,
        preferMinimal: Boolean,
    ): Int {
        val conn = (URL(urlString).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            connectTimeout = 8000
            readTimeout = 8000
            doOutput = true
            setRequestProperty("apikey", anonKey)
            setRequestProperty("Authorization", "Bearer $accessToken")
            setRequestProperty("Content-Type", "application/json")
            if (preferMinimal) {
                setRequestProperty("Prefer", "return=minimal")
            }
        }
        return try {
            val bytes = body.toByteArray(Charsets.UTF_8)
            conn.setFixedLengthStreamingMode(bytes.size)
            conn.outputStream.use { it.write(bytes) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            stream?.use { it.readBytes() }
            code
        } finally {
            conn.disconnect()
        }
    }

    private fun onLongPress(h: BubbleHolder) {
        val feedback = if (Build.VERSION.SDK_INT >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.LONG_PRESS
        h.view.performHapticFeedback(feedback)
        h.view.playTapAnimation(withHearts = false)
        try {
            startActivity(dashboardIntent(h.key, h.type))
        } catch (e: ActivityNotFoundException) {
            Log.w(TAG, "Deep link not handled, falling back to launcher intent", e)
            packageManager.getLaunchIntentForPackage(packageName)?.let {
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                startActivity(it)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Unable to open dashboard", e)
        }
        eventSink?.invoke(EVENT_LONG_PRESS, h.type, h.key)
    }

    private fun dashboardIntent(key: String, type: String): Intent =
        buildDashboardIntent(this, key, type)

    private fun onDragStart(h: BubbleHolder) {
        // Measure screen offset BEFORE resizing/clearing speech or thought layout so dismiss magnet stays accurate
        val loc = IntArray(2)
        h.view.getLocationOnScreen(loc)
        h.screenOffsetX = loc[0] - h.params.x
        h.screenOffsetY = loc[1] - h.params.y
        h.view.isDragging = true
        h.view.clearSpeechNow()
        showDismissZone()
    }

    private fun onDragEnd(h: BubbleHolder, dropOnDismiss: Boolean) {
        h.view.isDragging = false
        dismissView?.isTargetActive = false
        if (holders.values.none { it.view.isDragging }) {
            hideDismissZone()
        }
        if (dropOnDismiss) {
            h.view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            removeBubble(h)
            eventSink?.invoke(EVENT_DISMISSED, h.type, h.key)
        } else {
            settleInBounds(h, animate = true)
        }
    }

    /** If the dragged avatar is near the × zone, magnetically centers it there. Returns hover state. */
    private fun applyDismissMagnet(h: BubbleHolder): Boolean {
        val zone = dismissCenterOnScreen() ?: return false
        val ax = h.anchorX + h.view.avatarCenterInBoxX + h.screenOffsetX
        val ay = h.anchorY + h.view.avatarCenterInBoxY + h.screenOffsetY
        if (hypot(ax - zone.x, ay - zone.y) > dp(72)) return false
        h.anchorX = (zone.x - h.view.avatarCenterInBoxX - h.screenOffsetX).roundToInt()
        h.anchorY = (zone.y - h.view.avatarCenterInBoxY - h.screenOffsetY).roundToInt()
        return true
    }

    // =================================================================== dismiss zone

    private fun dismissCenterOnScreen(): PointF? {
        val v = dismissView ?: return null
        if (!dismissAttached || v.width == 0) return null
        val loc = IntArray(2)
        v.getLocationOnScreen(loc)
        return PointF(loc[0] + v.width / 2f, loc[1] + v.height / 2f)
    }

    private fun showDismissZone() {
        val v = dismissView ?: DismissZoneView(uiContext).also { dismissView = it }
        if (!dismissAttached) {
            val size = dp(120)
            val p = overlayParams(touchable = false).apply {
                width = size
                height = size
                gravity = Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL
                y = dp(28) + systemInsets().bottom
            }
            try {
                windowManager.addView(v, p)
                dismissAttached = true
            } catch (e: Exception) {
                Log.w(TAG, "Unable to show dismiss zone", e)
                return
            }
        }
        animateDismiss(1f, null)
    }

    private fun hideDismissZone() {
        if (!dismissAttached) return
        animateDismiss(0f) { removeDismissZoneNow() }
    }

    private fun animateDismiss(target: Float, end: (() -> Unit)?) {
        val v = dismissView ?: return
        dismissAnimator?.cancel()
        dismissAnimator = ValueAnimator.ofFloat(v.appear, target).apply {
            duration = 200L
            interpolator = if (target > 0f) OvershootInterpolator(1.5f) else DecelerateInterpolator()
            addUpdateListener { v.appear = it.animatedValue as Float }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }

                override fun onAnimationEnd(animation: Animator) {
                    if (!cancelled) end?.invoke()
                }
            })
            start()
        }
    }

    private fun removeDismissZoneNow() {
        dismissAnimator?.cancel()
        dismissAnimator = null
        val v = dismissView ?: return
        if (dismissAttached) {
            dismissAttached = false
            try {
                windowManager.removeViewImmediate(v)
            } catch (e: Exception) {
                Log.w(TAG, "remove dismiss zone failed", e)
            }
        }
    }

    /** Bottom circular "×" drop target shown while dragging a bubble. Not touchable. */
    private class DismissZoneView(context: Context) : View(context) {
        private val density = resources.displayMetrics.density
        private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
        private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeCap = Paint.Cap.ROUND
        }
        private var hoverScale = 1f
        private var hoverAnimator: ValueAnimator? = null

        var appear: Float = 0f
            set(value) {
                field = value
                invalidate()
            }

        var isTargetActive: Boolean = false
            set(value) {
                if (field == value) return
                field = value
                hoverAnimator?.cancel()
                hoverAnimator = ValueAnimator.ofFloat(hoverScale, if (value) 1.3f else 1f).apply {
                    duration = 160L
                    interpolator = OvershootInterpolator(2f)
                    addUpdateListener {
                        hoverScale = it.animatedValue as Float
                        invalidate()
                    }
                    start()
                }
            }

        override fun onDetachedFromWindow() {
            hoverAnimator?.cancel()
            hoverAnimator = null
            super.onDetachedFromWindow()
        }

        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            if (appear <= 0.01f) return
            val a = appear.coerceIn(0f, 1f)
            val cx = width / 2f
            val cy = height / 2f
            val r = 28f * density * (0.6f + 0.4f * appear) * hoverScale
            val alpha = (a * 255).roundToInt()

            // soft glow
            fillPaint.color = if (isTargetActive) 0x55FF6B8B else 0x33000000
            fillPaint.alpha = (Color.alpha(fillPaint.color) * a).roundToInt()
            canvas.drawCircle(cx, cy, r + 8f * density, fillPaint)

            fillPaint.color = if (isTargetActive) 0xFFFF6B8B.toInt() else 0xE63A2E39.toInt()
            fillPaint.alpha = (Color.alpha(fillPaint.color) * a).roundToInt()
            canvas.drawCircle(cx, cy, r, fillPaint)

            strokePaint.color = Color.WHITE
            strokePaint.alpha = alpha
            strokePaint.strokeWidth = 2f * density
            canvas.drawCircle(cx, cy, r - 3f * density, strokePaint)

            strokePaint.strokeWidth = 3.5f * density
            val k = r * 0.32f
            canvas.drawLine(cx - k, cy - k, cx + k, cy + k, strokePaint)
            canvas.drawLine(cx + k, cy - k, cx - k, cy + k, strokePaint)
        }
    }
}
