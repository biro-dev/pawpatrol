package com.pawping.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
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
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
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
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID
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
        private const val NOTIFICATION_ID = 0x9A71
        private const val RESTART_REQUEST_CODE = 0x9A72

        const val EVENT_TAP = "tap"
        const val EVENT_LONG_PRESS = "longPress"
        const val EVENT_DISMISSED = "dismissed"

        private const val TAP_MAX_MS = 450L
        private const val LONG_PRESS_MS = 500L
        private const val NATIVE_BUZZ_COOLDOWN_MS = 5000L

        private const val PREFS = "pawping_floating_avatar"
        private const val KEY_BUZZ_CONTEXT = "buzz_context_json"
        private const val KEY_PERSISTED_KEYS = "persisted_bubble_keys"
        private val TYPES = listOf(BubbleState.TYPE_PARTNER, BubbleState.TYPE_CIRCLE)

        /** The running service (set on the first onStartCommand, cleared when stopping). Main-thread owned. */
        @Volatile
        var instance: FloatingAvatarService? = null
            private set

        val isRunning: Boolean get() = instance != null

        /** Set by FloatingAvatarModule to forward overlay events (tap/longPress/dismissed) to JS. */
        @Volatile
        var eventSink: ((type: String, bubbleType: String, bubbleId: String) -> Unit)? = null

        /** Plays a custom waveform `[delay, on, off, on, ...]` (ms). Works without an Activity. */
        fun vibratePattern(context: Context, pattern: LongArray) {
            val timings = pattern.map { it.coerceIn(0L, 5000L) }.toLongArray()
            if (timings.isEmpty() || timings.all { it == 0L }) return
            val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= 31) {
                (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            if (vibrator == null || !vibrator.hasVibrator()) return
            try {
                if (Build.VERSION.SDK_INT >= 26) {
                    val effect = VibrationEffect.createWaveform(timings, -1)
                    if (Build.VERSION.SDK_INT >= 33) {
                        vibrator.vibrate(effect, VibrationAttributes.createForUsage(VibrationAttributes.USAGE_NOTIFICATION))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(
                            effect,
                            AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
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

        /** Persists the last known bubble state (without speech) so a sticky restart can restore it. */
        fun persistState(context: Context, state: BubbleState) {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val key = state.effectiveKey
            val existingKeys = HashSet(prefs.getStringSet(KEY_PERSISTED_KEYS, emptySet()) ?: emptySet())
            val edit = prefs.edit()
            if (state.visible) {
                existingKeys.add(key)
                edit.putString("${key}_state", state.toJson(includeSpeech = false))
            } else {
                edit.putString("${key}_state", state.toJson(includeSpeech = false))
                if (key.startsWith("circle:")) {
                    existingKeys.remove(key)
                }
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

    // =================================================================== lifecycle

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        uiContext = if (Build.VERSION.SDK_INT >= 30) {
            val display = getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY)
            createDisplayContext(display).createWindowContext(overlayWindowType(), null)
        } else {
            this
        }
        windowManager = uiContext.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!ensureForeground()) {
            stopSelf()
            return START_NOT_STICKY
        }
        instance = this
        if (intent == null) {
            restorePersistedBubbles() // sticky restart after process death
        } else {
            dispatch(intent)
        }
        return START_STICKY
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (!hasVisiblePersistedBubble(this) || !Settings.canDrawOverlays(this)) return
        try {
            val restartIntent = Intent(applicationContext, FloatingAvatarService::class.java)
                .setAction(ACTION_RESTORE)
            val immutable = if (Build.VERSION.SDK_INT >= 23) PendingIntent.FLAG_IMMUTABLE else 0
            val flags = PendingIntent.FLAG_ONE_SHOT or immutable
            val pi = if (Build.VERSION.SDK_INT >= 26) {
                PendingIntent.getForegroundService(applicationContext, RESTART_REQUEST_CODE, restartIntent, flags)
            } else {
                PendingIntent.getService(applicationContext, RESTART_REQUEST_CODE, restartIntent, flags)
            }
            val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager
            alarmManager?.set(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                SystemClock.elapsedRealtime() + 300L,
                pi,
            )
        } catch (e: SecurityException) {
            Log.w(TAG, "Unable to schedule overlay restart after task removal", e)
        } catch (e: Exception) {
            Log.w(TAG, "Failed to schedule overlay restart after task removal", e)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        handler.post { holders.values.forEach { snapToEdge(it, animate = false) } }
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        handler.removeCallbacksAndMessages(null)
        holders.values.toList().forEach {
            it.snapAnimator?.cancel()
            detach(it)
        }
        holders.clear()
        detaching.toList().forEach { detach(it) }
        detaching.clear()
        removeDismissZoneNow()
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
                val holder = (explicitId?.let { holders[it] })
                    ?: holders[type]
                    ?: holders.values.firstOrNull { it.type == type }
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
        persistAllHidden(this)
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
        if (instance === this) instance = null
        if (Build.VERSION.SDK_INT >= 24) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        stopSelf()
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
        val stopPi = PendingIntent.getService(this, 2, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or immutable)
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
        h.params.width = v.desiredWidth()
        h.params.height = v.desiredHeight()
        h.params.x = h.anchorX - v.boxLeftInView
        h.params.y = h.anchorY - v.boxTopInView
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
        val defaultRight = if (type == BubbleState.TYPE_CIRCLE && circleCountBefore % 2 == 1) false else true
        view.dockedRight = prefs.getBoolean("${key}_right", defaultRight)
        val defaultY = if (type == BubbleState.TYPE_CIRCLE) {
            val slot = circleCountBefore + 1
            (screen.y * 0.22f).roundToInt() + dp(108) * slot
        } else {
            (screen.y * 0.22f).roundToInt()
        }
        h.anchorY = prefs.getInt("${key}_y", defaultY)
        h.anchorX = if (view.dockedRight) screen.x - view.boxWidth - ins.right else ins.left
        clampAnchor(h)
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
        handler.removeCallbacks(stopIfIdleRunnable)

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

    private fun snapToEdge(h: BubbleHolder, animate: Boolean) {
        if (!h.attached) return
        val screen = screenSize()
        val ins = systemInsets()
        val toRight = h.anchorX + h.view.boxWidth / 2 > screen.x / 2
        h.view.dockedRight = toRight
        val targetX = if (toRight) screen.x - h.view.boxWidth - ins.right else ins.left
        val minY = max(0, ins.top - dp(16))
        val maxY = max(minY, screen.y - ins.bottom - h.view.boxHeight)
        val targetY = h.anchorY.coerceIn(minY, maxY)
        h.view.speechBelow = targetY - h.view.estimatedSpeechHeight() < ins.top
        h.snapAnimator?.cancel()
        if (!animate) {
            h.anchorX = targetX
            h.anchorY = targetY
            applyLayout(h)
            savePosition(h)
            return
        }
        val sx = h.anchorX
        val sy = h.anchorY
        h.snapAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = 340L
            interpolator = OvershootInterpolator(1.1f)
            addUpdateListener {
                val t = it.animatedValue as Float
                h.anchorX = (sx + (targetX - sx) * t).roundToInt()
                h.anchorY = (sy + (targetY - sy) * t.coerceAtMost(1f)).roundToInt()
                applyLayout(h)
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    h.anchorX = targetX
                    h.anchorY = targetY
                    applyLayout(h)
                    savePosition(h)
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
        val sink = eventSink
        if (sink != null) {
            sink.invoke(EVENT_TAP, h.type, h.key)
        } else {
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
        val accessToken = optClean("accessToken")
        val userId = optClean("userId")

        var groupId = ""
        val toUserIds = ArrayList<String>()
        if (h.type == BubbleState.TYPE_CIRCLE) {
            val targetGroupId = if (h.key.startsWith("circle:")) h.key.removePrefix("circle:") else ""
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
        } else {
            groupId = optClean("partnerGroupId")
            val partnerId = optClean("partnerUserId")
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

        val worker = Thread(
            {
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

                    val insertCode = postJson(
                        urlString = "$supabaseUrl/rest/v1/buzzes",
                        anonKey = anonKey,
                        accessToken = accessToken,
                        body = insertBody,
                        preferMinimal = true,
                    )
                    if (insertCode in 200..299) {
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
                        if (pushCode in 200..299) {
                            handler.post {
                                if (holders[h.key] === h) {
                                    showSpeechOn(h, "Buzzed! \uD83D\uDC3E", 2200L)
                                }
                            }
                        } else {
                            Log.w(TAG, "Closed-app buzz push failed with HTTP $pushCode")
                        }
                    } else {
                        Log.w(TAG, "Closed-app buzz insert failed with HTTP $insertCode")
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Closed-app buzz failed for '${h.key}'", e)
                }
            },
            "PawPingNativeBuzz",
        ).apply {
            isDaemon = true
        }
        worker.start()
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

    private fun dashboardIntent(key: String, type: String): Intent {
        val uri = if (type == BubbleState.TYPE_CIRCLE) {
            val gid = if (key.startsWith("circle:")) key.removePrefix("circle:") else ""
            if (gid.isNotEmpty()) {
                "partnermap://dashboard?tab=friends&groupId=${Uri.encode(gid)}"
            } else {
                "partnermap://dashboard?tab=friends"
            }
        } else {
            "partnermap://dashboard?tab=partner"
        }
        return Intent(Intent.ACTION_VIEW, Uri.parse(uri)).apply {
            setPackage(packageName)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
    }

    private fun onDragStart(h: BubbleHolder) {
        h.view.isDragging = true
        h.view.clearSpeechNow()
        val loc = IntArray(2)
        h.view.getLocationOnScreen(loc)
        h.screenOffsetX = loc[0] - h.params.x
        h.screenOffsetY = loc[1] - h.params.y
        showDismissZone()
    }

    private fun onDragEnd(h: BubbleHolder, dropOnDismiss: Boolean) {
        h.view.isDragging = false
        dismissView?.isTargetActive = false
        hideDismissZone()
        if (dropOnDismiss) {
            h.view.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS)
            removeBubble(h)
            eventSink?.invoke(EVENT_DISMISSED, h.type, h.key)
        } else {
            snapToEdge(h, animate = true)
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
