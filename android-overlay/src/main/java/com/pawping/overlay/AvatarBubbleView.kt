package com.pawping.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.CornerPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.SweepGradient
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.TypedValue
import android.view.View
import android.view.animation.LinearInterpolator
import android.view.animation.OvershootInterpolator
import org.json.JSONObject
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.random.Random

/**
 * Native mirror of `FloatingBubbleState` from `src/types/models.ts`.
 * Parsed from the JSON string sent by `FloatingAvatarModule.updateBubble`.
 */
data class BubbleState(
    val bubbleType: String = TYPE_PARTNER,
    val visible: Boolean = false,
    val animal: String = "bunny",
    val accentColor: String = "#FFE4EC",
    val label: String = "",
    val memberCount: Int? = null,
    val batteryLevel: Int? = null,
    val isCharging: Boolean = false,
    val moodEmoji: String? = null,
    val reaction: String = "idle",
    val speechText: String? = null,
    val speechDurationMs: Long = DEFAULT_SPEECH_MS,
) {
    val isCircle: Boolean get() = bubbleType == TYPE_CIRCLE

    fun toJson(includeSpeech: Boolean = false): String = JSONObject().apply {
        put("bubbleType", bubbleType)
        put("visible", visible)
        put("animal", animal)
        put("accentColor", accentColor)
        put("label", label)
        put("memberCount", memberCount ?: JSONObject.NULL)
        put("batteryLevel", batteryLevel ?: JSONObject.NULL)
        put("isCharging", isCharging)
        put("moodEmoji", moodEmoji ?: JSONObject.NULL)
        put("reaction", reaction)
        put("speechText", if (includeSpeech) (speechText ?: JSONObject.NULL) else JSONObject.NULL)
        put("speechDurationMs", speechDurationMs)
    }.toString()

    companion object {
        const val TYPE_PARTNER = "partner"
        const val TYPE_CIRCLE = "circle"
        const val DEFAULT_SPEECH_MS = 5000L

        fun normalizeType(raw: String?): String = if (raw == TYPE_CIRCLE) TYPE_CIRCLE else TYPE_PARTNER

        fun fromJson(json: String): BubbleState = fromJson(JSONObject(json))

        fun fromJson(o: JSONObject): BubbleState {
            fun str(key: String): String? =
                if (o.has(key) && !o.isNull(key)) o.optString(key).trim().takeIf { it.isNotEmpty() } else null

            fun num(key: String): Double? =
                if (o.has(key) && !o.isNull(key)) o.optDouble(key).takeIf { !it.isNaN() && !it.isInfinite() } else null

            return BubbleState(
                bubbleType = normalizeType(str("bubbleType")),
                visible = o.optBoolean("visible", true),
                animal = str("animal") ?: "bunny",
                accentColor = str("accentColor") ?: "#FFE4EC",
                label = str("label") ?: "",
                memberCount = num("memberCount")?.roundToInt()?.coerceAtLeast(0),
                batteryLevel = num("batteryLevel")?.roundToInt()?.coerceIn(0, 100),
                isCharging = o.optBoolean("isCharging", false),
                moodEmoji = str("moodEmoji"),
                reaction = str("reaction") ?: "idle",
                speechText = str("speechText"),
                speechDurationMs = num("speechDurationMs")?.toLong()?.takeIf { it > 0 } ?: DEFAULT_SPEECH_MS,
            )
        }
    }
}

/**
 * A cute pastel animal avatar bubble drawn entirely with Canvas vector shapes.
 *
 * Layout (in view coordinates):
 * ```
 *  ┌──────────────────────────┐
 *  │  ( speech bubble text )  │  <- only while speech is showing (above or below)
 *  │          \/              │
 *  │  ┌─────────────┐         │
 *  │  │ hearts room │         │  <- "avatar box" (fixed size: boxWidth x boxHeight)
 *  │  │   (avatar)  │         │
 *  │  │  [⚡ 82%]   │         │
 *  │  └─────────────┘         │
 *  └──────────────────────────┘
 * ```
 * The avatar box hugs the left edge when docked left and the right edge when docked right,
 * so the speech bubble always grows toward the middle of the screen.
 * The hosting service keeps the box anchored on screen and resizes the window via [Listener].
 */
class AvatarBubbleView(context: Context) : View(context) {

    interface Listener {
        /** The desired window size or the avatar box offset changed (speech shown/hidden, dock side changed). */
        fun onBubbleLayoutChanged(view: AvatarBubbleView)
    }

    private enum class EyeStyle { NORMAL, HAPPY, CLOSED, BLINK, EXCITED, WORRIED, TIRED }

    private enum class IdleGesture { NONE, LOOK_AROUND, WIGGLE, HAPPY_HOP, WAVE_PAW, COZY_STRETCH }

    private class Palette(val fur: Int, val inner: Int, val muzzle: Int, val dark: Int)

    private class Heart(val dx: Float, val delayMs: Float, val size: Float, val drift: Float, val color: Int)

    var listener: Listener? = null

    var state: BubbleState = BubbleState()
        private set

    /** When true the avatar box sits on the right side of the view (bubble snapped to right edge). */
    var dockedRight: Boolean = true
        set(value) {
            if (field != value) {
                field = value
                notifyLayoutChanged()
            }
        }

    /** When true the speech bubble is rendered below the avatar (used near the top of the screen). */
    var speechBelow: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                notifyLayoutChanged()
            }
        }

    // ---------------------------------------------------------------- geometry
    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density
    private fun sp(v: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, resources.displayMetrics)

    private val avatarDiameter = dp(56f)
    private val ringWidth = dp(3.5f)
    private val boxPad = dp(12f)
    private val heartsHeadroom = dp(20f)

    /** Fixed size of the avatar box (avatar + ring + badges + floating-hearts headroom). */
    val boxWidth: Int = ceil(avatarDiameter + boxPad * 2).toInt()
    val boxHeight: Int = ceil(avatarDiameter + boxPad * 2 + heartsHeadroom).toInt()

    /** Avatar center relative to the avatar box origin. */
    val avatarCenterInBoxX: Float get() = boxWidth / 2f
    val avatarCenterInBoxY: Float get() = heartsHeadroom + boxPad + avatarDiameter / 2f
    val avatarRadius: Float get() = avatarDiameter / 2f

    // ---------------------------------------------------------------- speech bubble
    private val speechTextPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF4A3B47.toInt()
        textSize = sp(13f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    private val speechMaxTextWidth = dp(188f).toInt()
    private val speechPadH = dp(12f)
    private val speechPadV = dp(8f)
    private val speechTail = dp(8f)
    private val speechCorner = dp(14f)
    private val overlapAbove = heartsHeadroom + boxPad - ringWidth / 2f - dp(5f)
    private val overlapBelow = dp(2f)

    private var speechLayout: StaticLayout? = null
    private var speechBoxW = 0f
    private var speechBoxH = 0f
    private var speechAppear = 0f
    private var speechAnimator: ValueAnimator? = null
    private val hideSpeechRunnable = Runnable { hideSpeech() }
    private val speechPath = Path()
    private val tailPath = Path()
    private val speechRect = RectF()

    val isSpeechVisible: Boolean get() = speechLayout != null

    // ---------------------------------------------------------------- animation state
    private var tapAnimator: ValueAnimator? = null
    private var tapElapsedMs = -1f
    private val hearts = mutableListOf<Heart>()
    private val heartColors = intArrayOf(0xFFFF7EA6.toInt(), 0xFFFFA8C5.toInt(), 0xFFFF92B5.toInt(), 0xFFFFC1D6.toInt())

    private var loopAnimator: ValueAnimator? = null
    private var loopT = 0f

    private var activeGesture: IdleGesture = IdleGesture.NONE
    private var gestureT = 0f
    private var gestureAnimator: ValueAnimator? = null
    private val scheduleGestureRunnable: Runnable = object : Runnable {
        override fun run() {
            if (isAttachedToWindow && tapElapsedMs < 0f && state.reaction != "sos") {
                playRandomIdleGesture()
            }
            postDelayed(this, 3600L + Random.nextLong(3000L))
        }
    }

    private var blinking = false
    private val endBlinkRunnable = Runnable {
        blinking = false
        invalidate()
    }
    private val blinkRunnable: Runnable = object : Runnable {
        override fun run() {
            blinking = true
            invalidate()
            postDelayed(endBlinkRunnable, 140L)
            postDelayed(this, 3200L + Random.nextLong(2800L))
        }
    }

    // ---------------------------------------------------------------- paints
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val softFillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        pathEffect = CornerPathEffect(dp(3f))
    }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
    }
    private val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    private val tmpRect = RectF()
    private val tmpPath = Path()
    private val headClip = Path()

    private val partnerRing = 0xFFFFA8C5.toInt()
    private val circleRingMint = 0xFF8FE3C8.toInt()
    private val circleRingSky = 0xFF9FD3FF.toInt()
    private val sosRed = 0xFFFF6B6B.toInt()
    private val inkColor = 0xFF3A2E39.toInt()
    private val blushColor = 0x66FF8FAB
    private val circleGradient = SweepGradient(
        0f, 0f,
        intArrayOf(circleRingMint, circleRingSky, 0xFFB8F0DC.toInt(), circleRingSky, circleRingMint),
        null,
    )

    init {
        isHapticFeedbackEnabled = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    // ================================================================= public API

    fun applyState(newState: BubbleState) {
        val old = state
        state = newState
        val name = newState.label.ifBlank { if (newState.isCircle) "Friend Circle" else "Partner" }
        contentDescription = "$name floating ${newState.animal} avatar" +
            (newState.batteryLevel?.let { ", battery $it percent" } ?: "")
        if (old.reaction != newState.reaction) {
            when (newState.reaction) {
                "tap_happy" -> playTapAnimation(withHearts = true)
                "buzzed", "sos" -> playTapAnimation(withHearts = false)
            }
        }
        updateReactionLoop()
        invalidate()
    }

    /** Ring color for the current bubble type (used by the dismiss zone / speech border too). */
    fun ringColor(): Int = if (state.isCircle) circleRingMint else partnerRing

    /** Spring bounce + wiggle (+ floating hearts). */
    fun playTapAnimation(withHearts: Boolean = true) {
        tapAnimator?.cancel()
        hearts.clear()
        if (withHearts) {
            repeat(4) { i ->
                hearts += Heart(
                    dx = (Random.nextFloat() - 0.5f) * avatarDiameter * 0.8f,
                    delayMs = i * 110f + Random.nextFloat() * 60f,
                    size = dp(7f + Random.nextFloat() * 4f),
                    drift = (Random.nextFloat() - 0.5f) * dp(14f),
                    color = heartColors[i % heartColors.size],
                )
            }
        }
        val total = if (withHearts) TAP_TOTAL_MS else TAP_BOUNCE_MS
        tapAnimator = ValueAnimator.ofFloat(0f, total).apply {
            duration = total.toLong()
            interpolator = LinearInterpolator()
            addUpdateListener {
                tapElapsedMs = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (tapAnimator === animation) {
                        tapElapsedMs = -1f
                        hearts.clear()
                        invalidate()
                    }
                }
            })
            start()
        }
    }

    /** Shows a cute rounded speech bubble attached to the avatar; auto hides after [durationMs]. */
    fun showSpeech(text: String, durationMs: Long) {
        val clean = text.trim().take(MAX_SPEECH_CHARS)
        if (clean.isEmpty()) {
            hideSpeech()
            return
        }
        val wasVisible = speechLayout != null
        val desired = min(
            speechMaxTextWidth,
            ceil(StaticLayout.getDesiredWidth(clean, speechTextPaint)).toInt(),
        ).coerceAtLeast(dp(24f).toInt())
        val layout = StaticLayout.Builder.obtain(clean, 0, clean.length, speechTextPaint, desired)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setIncludePad(false)
            .setMaxLines(3)
            .setEllipsize(TextUtils.TruncateAt.END)
            .build()
        var maxLine = 0f
        for (i in 0 until layout.lineCount) maxLine = max(maxLine, layout.getLineWidth(i))
        speechLayout = layout
        speechBoxW = max(dp(48f), ceil(maxLine) + speechPadH * 2)
        speechBoxH = layout.height + speechPadV * 2

        removeCallbacks(hideSpeechRunnable)
        postDelayed(hideSpeechRunnable, durationMs.coerceIn(1500L, 30000L))
        notifyLayoutChanged()

        speechAnimator?.cancel()
        speechAnimator = ValueAnimator.ofFloat(if (wasVisible) 0.6f else 0f, 1f).apply {
            duration = 320L
            interpolator = OvershootInterpolator(1.6f)
            addUpdateListener {
                speechAppear = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    fun hideSpeech() {
        removeCallbacks(hideSpeechRunnable)
        if (speechLayout == null) return
        speechAnimator?.cancel()
        speechAnimator = ValueAnimator.ofFloat(speechAppear.coerceIn(0f, 1f), 0f).apply {
            duration = 180L
            addUpdateListener {
                speechAppear = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }

                override fun onAnimationEnd(animation: Animator) {
                    if (!cancelled) clearSpeechNow()
                }
            })
            start()
        }
    }

    /** Removes the speech bubble immediately without animation. */
    fun clearSpeechNow() {
        removeCallbacks(hideSpeechRunnable)
        speechAnimator?.cancel()
        speechAnimator = null
        if (speechLayout != null) {
            speechLayout = null
            speechAppear = 0f
            notifyLayoutChanged()
        }
    }

    fun desiredWidth(): Int =
        if (speechLayout == null) boxWidth else max(boxWidth, ceil(speechBoxW).toInt())

    fun desiredHeight(): Int {
        if (speechLayout == null) return boxHeight
        val overlap = if (speechBelow) overlapBelow else overlapAbove
        return ceil(boxHeight - overlap + speechTail + speechBoxH).toInt()
    }

    /** Offset of the avatar box inside this view. */
    val boxLeftInView: Int get() = if (dockedRight) desiredWidth() - boxWidth else 0
    val boxTopInView: Int get() = if (speechLayout != null && !speechBelow) desiredHeight() - boxHeight else 0

    fun avatarCenterInView(): PointF =
        PointF(boxLeftInView + avatarCenterInBoxX, boxTopInView + avatarCenterInBoxY)

    /** Rough upper bound of the extra height a speech bubble adds (used to pick above/below). */
    fun estimatedSpeechHeight(): Float =
        speechTextPaint.fontSpacing * 3 + speechPadV * 2 + speechTail - overlapAbove + dp(4f)

    /** True when (x, y) in view coordinates hits the speech bubble. */
    fun isPointInSpeech(x: Float, y: Float): Boolean {
        if (speechLayout == null) return false
        computeSpeechRect(speechRect)
        return speechRect.contains(x, y)
    }

    /** True when (x, y) in view coordinates is on/near the avatar circle. */
    fun isPointOnAvatar(x: Float, y: Float): Boolean {
        val c = avatarCenterInView()
        val dx = x - c.x
        val dy = y - c.y
        val r = avatarRadius + boxPad
        return dx * dx + dy * dy <= r * r
    }

    // ================================================================= View overrides

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        setMeasuredDimension(desiredWidth(), desiredHeight())
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        updateReactionLoop()
        removeCallbacks(blinkRunnable)
        postDelayed(blinkRunnable, 2200L)
        removeCallbacks(scheduleGestureRunnable)
        postDelayed(scheduleGestureRunnable, 2600L)
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(blinkRunnable)
        removeCallbacks(endBlinkRunnable)
        removeCallbacks(hideSpeechRunnable)
        removeCallbacks(scheduleGestureRunnable)
        tapAnimator?.cancel()
        speechAnimator?.cancel()
        gestureAnimator?.cancel()
        gestureAnimator = null
        activeGesture = IdleGesture.NONE
        loopAnimator?.cancel()
        loopAnimator = null
        super.onDetachedFromWindow()
    }

    private fun playRandomIdleGesture() {
        gestureAnimator?.cancel()
        val choices = arrayOf(
            IdleGesture.LOOK_AROUND,
            IdleGesture.WIGGLE,
            IdleGesture.HAPPY_HOP,
            IdleGesture.WAVE_PAW,
            IdleGesture.COZY_STRETCH,
        )
        activeGesture = choices[Random.nextInt(choices.size)]
        val dur = when (activeGesture) {
            IdleGesture.LOOK_AROUND -> 1800L
            IdleGesture.WAVE_PAW -> 1500L
            IdleGesture.COZY_STRETCH -> 1500L
            IdleGesture.HAPPY_HOP -> 1050L
            IdleGesture.WIGGLE -> 950L
            IdleGesture.NONE -> 0L
        }
        gestureAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = dur
            interpolator = LinearInterpolator()
            addUpdateListener {
                gestureT = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (gestureAnimator === animation) {
                        activeGesture = IdleGesture.NONE
                        gestureT = 0f
                        invalidate()
                    }
                }
            })
            start()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val bx = boxLeftInView.toFloat()
        val by = boxTopInView.toFloat()
        val cx = bx + avatarCenterInBoxX
        val cy = by + avatarCenterInBoxY
        val r = avatarRadius

        var offX = 0f
        var offY = 0f
        var rot = 0f
        var scaleX = 1f
        var scaleY = 1f
        val twoPi = (2 * PI).toFloat()

        // Gentle breathing + floating bob when idle or resting so the avatar feels alive
        when (state.reaction) {
            "walking" -> offY = -dp(2.8f) * abs(sin(loopT * twoPi * 2f))
            "driving" -> offX = dp(0.9f) * sin(loopT * twoPi * 10f)
            "buzzed" -> rot = 6f * sin(loopT * twoPi * 5f)
            "sos" -> rot = 3.5f * sin(loopT * twoPi * 6f)
            "sleepy" -> {
                val breath = sin(loopT * twoPi)
                scaleX = 1f + 0.028f * breath
                scaleY = 1f - 0.02f * breath
                offY = -dp(1.2f) * breath
            }
            else -> {
                val breath = sin(loopT * twoPi)
                offY = -dp(2.2f) * breath
                rot = 2.4f * sin(loopT * twoPi * 0.5f)
                scaleX = 1f - 0.016f * breath
                scaleY = 1f + 0.022f * breath
            }
        }

        // Layer spontaneous idle gesture motion
        if (tapElapsedMs < 0f && activeGesture != IdleGesture.NONE) {
            val g = gestureT.coerceIn(0f, 1f)
            val env = sin(g * PI.toFloat())
            when (activeGesture) {
                IdleGesture.LOOK_AROUND -> {
                    rot += 6.5f * sin(g * twoPi) * env
                }
                IdleGesture.WIGGLE -> {
                    rot += 11f * sin(g * twoPi * 3f) * env
                    offY -= dp(1.5f) * env
                }
                IdleGesture.HAPPY_HOP -> {
                    val hop = abs(sin(g * twoPi))
                    offY -= dp(5.5f) * hop
                    scaleY *= 1f + 0.08f * hop
                    scaleX *= 1f - 0.05f * hop
                }
                IdleGesture.WAVE_PAW -> {
                    rot += -5f * env
                    offY -= dp(1.5f) * env
                }
                IdleGesture.COZY_STRETCH -> {
                    scaleX *= 1f + 0.08f * env
                    scaleY *= 1f - 0.06f * env
                    offY += dp(1.5f) * env
                }
                IdleGesture.NONE -> Unit
            }
        }

        if (tapElapsedMs >= 0f) {
            val t = (tapElapsedMs / TAP_BOUNCE_MS).coerceIn(0f, 1f)
            val bounce = 1f + 0.2f * exp(-4.5f * t) * sin(twoPi * 2f * t)
            scaleX *= bounce
            scaleY *= bounce
            rot += 10f * exp(-4f * t) * sin(twoPi * 3f * t)
        }

        drawRipple(canvas, cx, cy, r)

        canvas.save()
        canvas.translate(cx + offX, cy + offY)
        canvas.rotate(rot)
        canvas.scale(scaleX, scaleY)
        drawAvatar(canvas, r)
        drawIdlePawsAndSparkle(canvas, r)
        drawBadges(canvas, r)
        canvas.restore()

        if (state.reaction == "sleepy") drawSleepyZ(canvas, cx, cy, r)
        drawSpeech(canvas)
        drawHearts(canvas, cx, cy, r)
    }

    // ================================================================= internals

    private fun notifyLayoutChanged() {
        requestLayout()
        invalidate()
        listener?.onBubbleLayoutChanged(this)
    }

    private fun needsLoop(): Boolean = true

    private fun updateReactionLoop() {
        val need = isAttachedToWindow && needsLoop()
        if (need && loopAnimator == null) {
            loopAnimator = ValueAnimator.ofFloat(0f, 1f).apply {
                duration = 2400L
                repeatCount = ValueAnimator.INFINITE
                interpolator = LinearInterpolator()
                addUpdateListener {
                    loopT = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        } else if (!need && loopAnimator != null) {
            loopAnimator?.cancel()
            loopAnimator = null
            loopT = 0f
        }
    }

    private fun fill(c: Int): Paint = fillPaint.apply {
        shader = null
        color = c
    }

    private fun softFill(c: Int): Paint = softFillPaint.apply { color = c }

    private fun stroke(c: Int, w: Float): Paint = strokePaint.apply {
        shader = null
        color = c
        strokeWidth = w
    }

    private fun oval(canvas: Canvas, x: Float, y: Float, rx: Float, ry: Float, paint: Paint) {
        tmpRect.set(x - rx, y - ry, x + rx, y + ry)
        canvas.drawOval(tmpRect, paint)
    }

    private fun triangle(canvas: Canvas, x1: Float, y1: Float, x2: Float, y2: Float, x3: Float, y3: Float, paint: Paint) {
        tmpPath.reset()
        tmpPath.moveTo(x1, y1)
        tmpPath.lineTo(x2, y2)
        tmpPath.lineTo(x3, y3)
        tmpPath.close()
        canvas.drawPath(tmpPath, paint)
    }

    private fun darken(c: Int, f: Float): Int = Color.argb(
        Color.alpha(c),
        (Color.red(c) * f).roundToInt().coerceIn(0, 255),
        (Color.green(c) * f).roundToInt().coerceIn(0, 255),
        (Color.blue(c) * f).roundToInt().coerceIn(0, 255),
    )

    private fun parseColorSafe(raw: String?, fallback: Int): Int {
        if (raw.isNullOrBlank()) return fallback
        var s = raw.trim()
        if (s.length == 4 && s.startsWith("#")) {
            s = "#" + s.substring(1).map { "$it$it" }.joinToString("")
        }
        return try {
            Color.parseColor(s)
        } catch (e: IllegalArgumentException) {
            fallback
        }
    }

    private fun batteryColor(level: Int): Int = when {
        level > 50 -> 0xFF4CC38A.toInt()
        level >= 20 -> 0xFFF5B841.toInt()
        else -> sosRed
    }

    private fun eyeStyle(): EyeStyle = when {
        tapElapsedMs >= 0f && hearts.isNotEmpty() -> EyeStyle.HAPPY
        state.reaction == "tap_happy" -> EyeStyle.HAPPY
        state.reaction == "sleepy" -> EyeStyle.CLOSED
        state.reaction == "buzzed" -> EyeStyle.EXCITED
        state.reaction == "sos" -> EyeStyle.WORRIED
        state.reaction == "low_battery" -> EyeStyle.TIRED
        activeGesture == IdleGesture.HAPPY_HOP || activeGesture == IdleGesture.WAVE_PAW -> EyeStyle.HAPPY
        activeGesture == IdleGesture.COZY_STRETCH -> EyeStyle.CLOSED
        blinking -> EyeStyle.BLINK
        else -> EyeStyle.NORMAL
    }

    private fun drawIdlePawsAndSparkle(canvas: Canvas, r: Float) {
        val p = palette(state.animal)
        val pawColor = p.fur
        val pawOutline = stroke(darken(p.fur, 0.8f), dp(1.2f))
        val pawR = dp(5.5f)
        // Cute resting left paw on rim
        oval(canvas, -r * 0.54f, r * 0.68f, pawR, pawR * 0.78f, fill(pawColor))
        oval(canvas, -r * 0.54f, r * 0.68f, pawR, pawR * 0.78f, pawOutline)

        if (activeGesture == IdleGesture.WAVE_PAW) {
            val g = gestureT.coerceIn(0f, 1f)
            val env = sin(g * PI.toFloat())
            val waveAngle = -30f + 28f * sin(g * (2 * PI).toFloat() * 3f)
            canvas.save()
            canvas.translate(r * 0.72f, r * 0.2f - dp(4f) * env)
            canvas.rotate(waveAngle)
            oval(canvas, 0f, 0f, pawR * 1.15f, pawR * 0.9f, fill(pawColor))
            oval(canvas, 0f, 0f, pawR * 1.15f, pawR * 0.9f, pawOutline)
            // tiny pink paw pad
            canvas.drawCircle(0f, dp(0.6f), dp(2.2f), fill(0xFFFFA8C5.toInt()))
            canvas.restore()
        } else {
            oval(canvas, r * 0.54f, r * 0.68f, pawR, pawR * 0.78f, fill(pawColor))
            oval(canvas, r * 0.54f, r * 0.68f, pawR, pawR * 0.78f, pawOutline)
        }

        // Cute floating sparkle or mini-heart during idle gestures
        if (tapElapsedMs < 0f && (activeGesture == IdleGesture.HAPPY_HOP || activeGesture == IdleGesture.WIGGLE || activeGesture == IdleGesture.COZY_STRETCH)) {
            val g = gestureT.coerceIn(0f, 1f)
            val alpha = (sin(g * PI.toFloat()) * 235f).roundToInt().coerceIn(0, 255)
            val sy = -r * 0.92f - dp(9f) * g
            val sx = if (activeGesture == IdleGesture.WIGGLE) -r * 0.65f else r * 0.65f
            if (activeGesture == IdleGesture.HAPPY_HOP) {
                drawHeart(canvas, sx, sy, dp(8f), fill(0xFFFF8FAB.toInt()).apply { this.alpha = alpha })
            } else {
                textPaint.textSize = sp(11f)
                textPaint.color = 0xFFFFB84D.toInt()
                textPaint.alpha = alpha
                canvas.drawText("✦", sx, sy, textPaint)
                textPaint.alpha = 255
            }
        }
    }

    // ---------------------------------------------------------------- avatar

    private fun drawRipple(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        val color = when (state.reaction) {
            "sos" -> sosRed
            "buzzed" -> ringColor()
            else -> return
        }
        for (phase in floatArrayOf(0f, 0.5f)) {
            val p = (loopT + phase) % 1f
            val alpha = ((1f - p) * 150).roundToInt()
            canvas.drawCircle(cx, cy, r + p * (boxPad - dp(1f)), stroke(color, dp(2.5f)).apply { this.alpha = alpha })
        }
    }

    private fun drawAvatar(canvas: Canvas, r: Float) {
        // soft drop shadow
        canvas.drawCircle(0f, dp(2f), r + dp(0.5f), fill(0x26000000))

        // ring
        val sosPulse = state.reaction == "sos"
        if (sosPulse) {
            val t = 0.5f + 0.5f * sin(loopT * (2 * PI).toFloat() * 2f)
            canvas.drawCircle(0f, 0f, r, fill(blend(partnerRing, sosRed, t)))
        } else if (state.isCircle) {
            fillPaint.color = Color.WHITE
            fillPaint.shader = circleGradient
            canvas.drawCircle(0f, 0f, r, fillPaint)
            fillPaint.shader = null
        } else {
            canvas.drawCircle(0f, 0f, r, fill(partnerRing))
        }

        // background (user's accent color)
        val inner = r - ringWidth
        canvas.drawCircle(0f, 0f, inner, fill(parseColorSafe(state.accentColor, 0xFFFFE4EC.toInt())))

        // animal, clipped to the inner circle
        canvas.save()
        headClip.reset()
        headClip.addCircle(0f, 0f, inner, Path.Direction.CW)
        canvas.clipPath(headClip)
        drawAnimal(canvas, inner)
        canvas.restore()

        // thin white inner highlight ring
        canvas.drawCircle(0f, 0f, inner, stroke(0xCCFFFFFF.toInt(), dp(1.2f)))
    }

    private fun blend(a: Int, b: Int, t: Float): Int {
        val k = t.coerceIn(0f, 1f)
        return Color.argb(
            (Color.alpha(a) + (Color.alpha(b) - Color.alpha(a)) * k).roundToInt(),
            (Color.red(a) + (Color.red(b) - Color.red(a)) * k).roundToInt(),
            (Color.green(a) + (Color.green(b) - Color.green(a)) * k).roundToInt(),
            (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * k).roundToInt(),
        )
    }

    private fun palette(animal: String): Palette = when (animal) {
        "cat" -> Palette(0xFFFFD7A8.toInt(), 0xFFFFB3C1.toInt(), 0xFFFFF1DE.toInt(), 0xFFF0B37E.toInt())
        "shiba" -> Palette(0xFFF5B06A.toInt(), 0xFFFFF3E2.toInt(), 0xFFFFF3E2.toInt(), 0xFFD98A44.toInt())
        "bear" -> Palette(0xFFC89F7C.toInt(), 0xFFEBCBAE.toInt(), 0xFFF4E3D2.toInt(), 0xFF8E6A4E.toInt())
        "duck" -> Palette(0xFFFFE07A.toInt(), 0xFFFFA449.toInt(), 0xFFFFA449.toInt(), 0xFFE8B93F.toInt())
        "frog" -> Palette(0xFFA8DE8E.toInt(), 0xFFFFFFFF.toInt(), 0xFFD7F2C8.toInt(), 0xFF6DB257.toInt())
        "fox" -> Palette(0xFFFF9D5C.toInt(), 0xFFFFF7EF.toInt(), 0xFFFFF7EF.toInt(), 0xFF5E4134.toInt())
        "panda" -> Palette(0xFFFFFFFF.toInt(), 0xFF3D3A45.toInt(), 0xFFFFFFFF.toInt(), 0xFF3D3A45.toInt())
        else -> Palette(0xFFFFFDFB.toInt(), 0xFFFFC2D4.toInt(), 0xFFFFFFFF.toInt(), 0xFFE9D9D4.toInt()) // bunny
    }

    /** Draws the animal centered at (0,0); [u] is the inner circle radius. */
    private fun drawAnimal(canvas: Canvas, u: Float) {
        val p = palette(state.animal)
        val outline = stroke(darken(p.fur, 0.82f), u * 0.035f)
        val eyes = eyeStyle()
        when (state.animal) {
            "cat" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    triangle(canvas, s * 0.58f * u, -0.05f * u, s * 0.5f * u, -0.72f * u, s * 0.1f * u, -0.38f * u, softFill(p.fur))
                    triangle(canvas, s * 0.48f * u, -0.14f * u, s * 0.45f * u, -0.56f * u, s * 0.2f * u, -0.36f * u, softFill(p.inner))
                }
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, fill(p.fur))
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, outline)
                val stripe = stroke(p.dark, 0.05f * u)
                canvas.drawLine(0f, -0.42f * u, 0f, -0.27f * u, stripe)
                canvas.drawLine(-0.14f * u, -0.39f * u, -0.12f * u, -0.3f * u, stripe)
                canvas.drawLine(0.14f * u, -0.39f * u, 0.12f * u, -0.3f * u, stripe)
                drawBlush(canvas, u, 0.4f, 0.34f)
                drawEyePair(canvas, 0.25f * u, 0.12f * u, 0.075f * u, eyes, false)
                oval(canvas, 0f, 0.27f * u, 0.06f * u, 0.042f * u, fill(0xFFFF8FA3.toInt()))
                drawMouth(canvas, 0f, 0.31f * u, 0.09f * u, eyes)
                val whisker = stroke(0x99A0786A.toInt(), 0.022f * u)
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawLine(s * 0.44f * u, 0.27f * u, s * 0.82f * u, 0.2f * u, whisker)
                    canvas.drawLine(s * 0.44f * u, 0.34f * u, s * 0.82f * u, 0.36f * u, whisker)
                }
            }

            "shiba" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    triangle(canvas, s * 0.6f * u, -0.02f * u, s * 0.5f * u, -0.72f * u, s * 0.1f * u, -0.38f * u, softFill(p.fur))
                    triangle(canvas, s * 0.49f * u, -0.12f * u, s * 0.45f * u, -0.55f * u, s * 0.21f * u, -0.36f * u, softFill(p.inner))
                }
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, fill(p.fur))
                canvas.save()
                tmpPath.reset()
                tmpPath.addCircle(0f, 0.18f * u, 0.62f * u, Path.Direction.CW)
                canvas.clipPath(tmpPath)
                oval(canvas, 0f, 0.52f * u, 0.46f * u, 0.32f * u, fill(p.muzzle))
                oval(canvas, -0.3f * u, 0.38f * u, 0.27f * u, 0.2f * u, fill(p.muzzle))
                oval(canvas, 0.3f * u, 0.38f * u, 0.27f * u, 0.2f * u, fill(p.muzzle))
                canvas.restore()
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, outline)
                // signature shiba eyebrow dots
                oval(canvas, -0.24f * u, -0.03f * u, 0.06f * u, 0.04f * u, fill(p.muzzle))
                oval(canvas, 0.24f * u, -0.03f * u, 0.06f * u, 0.04f * u, fill(p.muzzle))
                drawBlush(canvas, u, 0.42f, 0.3f)
                drawEyePair(canvas, 0.24f * u, 0.1f * u, 0.075f * u, eyes, false)
                oval(canvas, 0f, 0.29f * u, 0.07f * u, 0.05f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.35f * u, 0.09f * u, eyes)
            }

            "bear" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawCircle(s * 0.44f * u, -0.3f * u, 0.2f * u, fill(p.fur))
                    canvas.drawCircle(s * 0.44f * u, -0.3f * u, 0.11f * u, fill(p.inner))
                }
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, fill(p.fur))
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, outline)
                oval(canvas, 0f, 0.36f * u, 0.25f * u, 0.19f * u, fill(p.muzzle))
                drawBlush(canvas, u, 0.42f, 0.3f)
                drawEyePair(canvas, 0.26f * u, 0.08f * u, 0.075f * u, eyes, false)
                oval(canvas, 0f, 0.29f * u, 0.075f * u, 0.055f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.37f * u, 0.08f * u, eyes)
            }

            "duck" -> {
                canvas.drawCircle(0f, 0.15f * u, 0.64f * u, fill(p.fur))
                canvas.drawCircle(0f, 0.15f * u, 0.64f * u, outline)
                val tuft = stroke(p.dark, 0.06f * u)
                tmpPath.reset()
                tmpPath.moveTo(0f, -0.47f * u)
                tmpPath.quadTo(-0.04f * u, -0.66f * u, 0.12f * u, -0.7f * u)
                tmpPath.moveTo(0f, -0.47f * u)
                tmpPath.quadTo(0.14f * u, -0.56f * u, 0.22f * u, -0.52f * u)
                canvas.drawPath(tmpPath, tuft)
                drawBlush(canvas, u, 0.42f, 0.24f)
                drawEyePair(canvas, 0.26f * u, 0.04f * u, 0.075f * u, eyes, false)
                val open = eyes == EyeStyle.HAPPY || eyes == EyeStyle.EXCITED || eyes == EyeStyle.WORRIED
                if (open) {
                    oval(canvas, 0f, 0.36f * u, 0.18f * u, 0.1f * u, fill(0xFFFF7A93.toInt()))
                    oval(canvas, 0f, 0.27f * u, 0.27f * u, 0.1f * u, fill(p.inner))
                    oval(canvas, 0f, 0.43f * u, 0.2f * u, 0.07f * u, fill(darken(p.inner, 0.92f)))
                } else {
                    oval(canvas, 0f, 0.32f * u, 0.27f * u, 0.13f * u, fill(p.inner))
                    canvas.drawLine(-0.19f * u, 0.32f * u, 0.19f * u, 0.32f * u, stroke(darken(p.inner, 0.8f), 0.022f * u))
                    oval(canvas, -0.07f * u, 0.27f * u, 0.025f * u, 0.015f * u, fill(darken(p.inner, 0.75f)))
                    oval(canvas, 0.07f * u, 0.27f * u, 0.025f * u, 0.015f * u, fill(darken(p.inner, 0.75f)))
                }
            }

            "frog" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawCircle(s * 0.33f * u, -0.18f * u, 0.25f * u, fill(p.fur))
                    canvas.drawCircle(s * 0.33f * u, -0.18f * u, 0.25f * u, outline)
                }
                oval(canvas, 0f, 0.25f * u, 0.72f * u, 0.52f * u, fill(p.fur))
                oval(canvas, 0f, 0.25f * u, 0.72f * u, 0.52f * u, outline)
                // re-cover the outline seam between head and eye bumps
                for (s in floatArrayOf(-1f, 1f)) canvas.drawCircle(s * 0.33f * u, -0.14f * u, 0.21f * u, fill(p.fur))
                for (s in floatArrayOf(-1f, 1f)) canvas.drawCircle(s * 0.33f * u, -0.18f * u, 0.17f * u, fill(Color.WHITE))
                drawEyePair(canvas, 0.33f * u, -0.17f * u, 0.09f * u, eyes, false)
                drawBlush(canvas, u, 0.5f, 0.36f)
                canvas.drawCircle(-0.06f * u, 0.16f * u, 0.022f * u, fill(p.dark))
                canvas.drawCircle(0.06f * u, 0.16f * u, 0.022f * u, fill(p.dark))
                if (eyes == EyeStyle.HAPPY || eyes == EyeStyle.EXCITED) {
                    tmpRect.set(-0.24f * u, 0.18f * u, 0.24f * u, 0.5f * u)
                    canvas.drawArc(tmpRect, 0f, 180f, true, fill(0xFFFF7A93.toInt()))
                } else {
                    tmpPath.reset()
                    tmpPath.moveTo(-0.3f * u, 0.3f * u)
                    tmpPath.quadTo(0f, 0.5f * u, 0.3f * u, 0.3f * u)
                    canvas.drawPath(tmpPath, stroke(p.dark, 0.04f * u))
                }
            }

            "fox" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    triangle(canvas, s * 0.62f * u, 0.02f * u, s * 0.52f * u, -0.82f * u, s * 0.08f * u, -0.36f * u, softFill(p.fur))
                    triangle(canvas, s * 0.52f * u, -0.82f * u, s * 0.55f * u, -0.53f * u, s * 0.36f * u, -0.66f * u, softFill(p.dark))
                    triangle(canvas, s * 0.5f * u, -0.1f * u, s * 0.48f * u, -0.5f * u, s * 0.22f * u, -0.34f * u, softFill(p.inner))
                }
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, fill(p.fur))
                canvas.save()
                tmpPath.reset()
                tmpPath.addCircle(0f, 0.18f * u, 0.62f * u, Path.Direction.CW)
                canvas.clipPath(tmpPath)
                oval(canvas, -0.26f * u, 0.52f * u, 0.34f * u, 0.3f * u, fill(p.muzzle))
                oval(canvas, 0.26f * u, 0.52f * u, 0.34f * u, 0.3f * u, fill(p.muzzle))
                canvas.restore()
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, outline)
                drawBlush(canvas, u, 0.42f, 0.3f)
                drawEyePair(canvas, 0.25f * u, 0.08f * u, 0.075f * u, eyes, false)
                oval(canvas, 0f, 0.31f * u, 0.07f * u, 0.05f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.37f * u, 0.08f * u, eyes)
            }

            "panda" -> {
                for (s in floatArrayOf(-1f, 1f)) canvas.drawCircle(s * 0.44f * u, -0.3f * u, 0.21f * u, fill(p.inner))
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, fill(p.fur))
                canvas.drawCircle(0f, 0.18f * u, 0.62f * u, stroke(0x33000000, u * 0.035f))
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * 25f, s * 0.25f * u, 0.12f * u)
                    oval(canvas, s * 0.25f * u, 0.12f * u, 0.13f * u, 0.17f * u, fill(p.inner))
                    canvas.restore()
                }
                drawBlush(canvas, u, 0.44f, 0.36f)
                drawEyePair(canvas, 0.25f * u, 0.11f * u, 0.07f * u, eyes, true)
                oval(canvas, 0f, 0.3f * u, 0.07f * u, 0.05f * u, fill(p.inner))
                drawMouth(canvas, 0f, 0.36f * u, 0.08f * u, eyes)
            }

            else -> { // bunny
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * 10f, s * 0.22f * u, -0.3f * u)
                    oval(canvas, s * 0.22f * u, -0.52f * u, 0.15f * u, 0.36f * u, fill(p.fur))
                    oval(canvas, s * 0.22f * u, -0.52f * u, 0.15f * u, 0.36f * u, outline)
                    oval(canvas, s * 0.22f * u, -0.49f * u, 0.075f * u, 0.26f * u, fill(p.inner))
                    canvas.restore()
                }
                canvas.drawCircle(0f, 0.2f * u, 0.6f * u, fill(p.fur))
                canvas.drawCircle(0f, 0.2f * u, 0.6f * u, outline)
                drawBlush(canvas, u, 0.38f, 0.36f)
                drawEyePair(canvas, 0.24f * u, 0.15f * u, 0.075f * u, eyes, false)
                oval(canvas, 0f, 0.3f * u, 0.055f * u, 0.04f * u, fill(0xFFFF8FA3.toInt()))
                drawMouth(canvas, 0f, 0.34f * u, 0.08f * u, eyes)
            }
        }
    }

    private fun drawBlush(canvas: Canvas, u: Float, x: Float, y: Float) {
        val paint = fill(blushColor)
        oval(canvas, -x * u, y * u, 0.13f * u, 0.075f * u, paint)
        oval(canvas, x * u, y * u, 0.13f * u, 0.075f * u, paint)
    }

    private fun drawEyePair(canvas: Canvas, dx: Float, y: Float, e: Float, style: EyeStyle, onDark: Boolean) {
        drawEye(canvas, -dx, y, e, style, isLeft = true, onDark = onDark)
        drawEye(canvas, dx, y, e, style, isLeft = false, onDark = onDark)
    }

    private fun drawEye(canvas: Canvas, x: Float, y: Float, e: Float, style: EyeStyle, isLeft: Boolean, onDark: Boolean) {
        val ink = if (onDark) Color.WHITE else inkColor
        val line = stroke(ink, e * 0.55f)
        when (style) {
            EyeStyle.NORMAL, EyeStyle.WORRIED -> {
                val gazeX = if (activeGesture == IdleGesture.LOOK_AROUND) {
                    e * 0.42f * sin(gestureT * (2 * PI).toFloat())
                } else {
                    0f
                }
                if (onDark) {
                    canvas.drawCircle(x, y, e, fill(Color.WHITE))
                    canvas.drawCircle(x + gazeX, y + e * 0.1f, e * 0.6f, fill(inkColor))
                    canvas.drawCircle(x + gazeX - e * 0.22f, y - e * 0.18f, e * 0.24f, fill(Color.WHITE))
                } else {
                    canvas.drawCircle(x + gazeX * 0.45f, y, e, fill(inkColor))
                    canvas.drawCircle(x + gazeX * 0.75f - e * 0.3f, y - e * 0.35f, e * 0.38f, fill(Color.WHITE))
                    canvas.drawCircle(x + gazeX * 0.55f + e * 0.28f, y + e * 0.28f, e * 0.18f, fill(Color.WHITE))
                }
                if (style == EyeStyle.WORRIED) {
                    val s = if (isLeft) 1f else -1f // inner end is toward the center
                    canvas.drawLine(x - s * e, y - e * 1.7f, x + s * e * 0.9f, y - e * 2.4f, stroke(ink, e * 0.4f))
                }
            }

            EyeStyle.HAPPY -> {
                tmpPath.reset()
                tmpPath.moveTo(x - e, y + e * 0.3f)
                tmpPath.quadTo(x, y - e * 1.1f, x + e, y + e * 0.3f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.CLOSED -> {
                tmpPath.reset()
                tmpPath.moveTo(x - e, y - e * 0.1f)
                tmpPath.quadTo(x, y + e * 0.9f, x + e, y - e * 0.1f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.BLINK -> canvas.drawLine(x - e, y, x + e, y, line)

            EyeStyle.EXCITED -> {
                val s = if (isLeft) 1f else -1f
                tmpPath.reset()
                tmpPath.moveTo(x - s * e * 0.8f, y - e * 0.8f)
                tmpPath.lineTo(x + s * e * 0.7f, y)
                tmpPath.lineTo(x - s * e * 0.8f, y + e * 0.8f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.TIRED -> {
                tmpRect.set(x - e, y - e, x + e, y + e)
                canvas.drawArc(tmpRect, 0f, 180f, true, fill(if (onDark) Color.WHITE else inkColor))
                canvas.drawLine(x - e * 1.1f, y, x + e * 1.1f, y, stroke(ink, e * 0.4f))
            }
        }
    }

    private fun drawMouth(canvas: Canvas, x: Float, y: Float, w: Float, eyes: EyeStyle) {
        when (eyes) {
            EyeStyle.HAPPY, EyeStyle.EXCITED -> {
                tmpRect.set(x - w * 0.8f, y - w * 0.5f, x + w * 0.8f, y + w * 1.0f)
                canvas.drawArc(tmpRect, 0f, 180f, true, fill(0xFFFF7A93.toInt()))
            }

            EyeStyle.WORRIED -> oval(canvas, x, y + w * 0.3f, w * 0.35f, w * 0.45f, stroke(inkColor, w * 0.28f))

            EyeStyle.CLOSED, EyeStyle.TIRED ->
                canvas.drawLine(x - w * 0.4f, y + w * 0.2f, x + w * 0.4f, y + w * 0.2f, stroke(inkColor, w * 0.3f))

            else -> {
                tmpPath.reset()
                tmpPath.moveTo(x - w, y)
                tmpPath.quadTo(x - w / 2f, y + w * 0.9f, x, y)
                tmpPath.quadTo(x + w / 2f, y + w * 0.9f, x + w, y)
                canvas.drawPath(tmpPath, stroke(inkColor, w * 0.32f))
            }
        }
    }

    // ---------------------------------------------------------------- badges

    private fun drawBadges(canvas: Canvas, r: Float) {
        val diag = r * 0.72f

        // mood / reaction emoji badge (top-right)
        val emoji = state.moodEmoji ?: when (state.reaction) {
            "driving" -> "🚗"
            "walking" -> "👟"
            "sos" -> "🆘"
            "buzzed" -> "📳"
            else -> null
        }
        if (emoji != null) {
            val br = dp(11f)
            canvas.drawCircle(diag, -diag, br, fill(Color.WHITE))
            canvas.drawCircle(diag, -diag, br, stroke(ringColor(), dp(1.3f)))
            drawCenteredText(canvas, emoji, diag, -diag, sp(12f), inkColor)
        }

        // friend circle member count badge (top-left)
        val count = state.memberCount
        if (state.isCircle && count != null && count > 0) {
            val br = dp(9f)
            canvas.drawCircle(-diag, -diag, br, fill(0xFF4CC9A4.toInt()))
            canvas.drawCircle(-diag, -diag, br, stroke(Color.WHITE, dp(1.5f)))
            drawCenteredText(canvas, if (count > 9) "9+" else count.toString(), -diag, -diag, sp(9.5f), Color.WHITE)
        }

        // battery pill (bottom center)
        val level = state.batteryLevel ?: return
        val color = batteryColor(level)
        val label = (if (state.isCharging) "⚡" else "") + "$level%"
        textPaint.textSize = sp(9.5f)
        val textW = textPaint.measureText(label)
        val iconW = dp(10f)
        val iconH = dp(5.5f)
        val gap = dp(3f)
        val padX = dp(5f)
        val pillH = dp(15f)
        val pillW = padX * 2 + iconW + gap + textW
        val pcy = r + dp(1f)
        tmpRect.set(-pillW / 2f, pcy - pillH / 2f, pillW / 2f, pcy + pillH / 2f)
        canvas.drawRoundRect(tmpRect, pillH / 2f, pillH / 2f, fill(Color.WHITE))
        val pulse = if (state.isCharging || level <= 15) 0.55f + 0.45f * abs(sin(loopT * PI.toFloat() * 2f)) else 1f
        canvas.drawRoundRect(
            tmpRect, pillH / 2f, pillH / 2f,
            stroke(color, dp(1.2f)).apply { alpha = (255 * pulse).roundToInt() },
        )
        // mini battery icon
        val ix = -pillW / 2f + padX
        tmpRect.set(ix, pcy - iconH / 2f, ix + iconW - dp(1.5f), pcy + iconH / 2f)
        canvas.drawRoundRect(tmpRect, dp(1.2f), dp(1.2f), stroke(0xFF7A6B78.toInt(), dp(1f)))
        val fillW = (tmpRect.width() - dp(2f)) * (level / 100f).coerceIn(0.08f, 1f)
        val inset = RectF(tmpRect.left + dp(1f), tmpRect.top + dp(1f), tmpRect.left + dp(1f) + fillW, tmpRect.bottom - dp(1f))
        canvas.drawRect(inset, fill(color))
        canvas.drawRect(ix + iconW - dp(1.5f), pcy - dp(1.3f), ix + iconW - dp(0.3f), pcy + dp(1.3f), fill(0xFF7A6B78.toInt()))
        drawCenteredText(canvas, label, ix + iconW + gap + textW / 2f, pcy, sp(9.5f), darken(color, 0.8f))
    }

    private fun drawCenteredText(canvas: Canvas, text: String, x: Float, y: Float, size: Float, color: Int) {
        textPaint.textSize = size
        textPaint.color = color
        textPaint.alpha = 255
        val fm = textPaint.fontMetrics
        canvas.drawText(text, x, y - (fm.ascent + fm.descent) / 2f, textPaint)
    }

    private fun drawSleepyZ(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        for ((i, phase) in floatArrayOf(0f, 0.5f).withIndex()) {
            val p = (loopT + phase) % 1f
            textPaint.textSize = sp(if (i == 0) 11f else 9f)
            textPaint.color = 0xFF8F86C9.toInt()
            textPaint.alpha = ((1f - p) * 255).roundToInt()
            canvas.drawText("z", cx + r * 0.7f + p * dp(6f), cy - r * 0.75f - p * dp(14f), textPaint)
        }
        textPaint.alpha = 255
    }

    private fun drawHearts(canvas: Canvas, cx: Float, cy: Float, r: Float) {
        if (tapElapsedMs < 0f || hearts.isEmpty()) return
        val startY = cy - r * 0.6f
        val rise = dp(34f)
        for (h in hearts) {
            val p = ((tapElapsedMs - h.delayMs) / HEART_LIFE_MS)
            if (p <= 0f || p >= 1f) continue
            val eased = 1f - (1f - p) * (1f - p)
            val x = cx + h.dx + h.drift * sin(p * PI.toFloat())
            val y = startY - rise * eased
            val s = h.size * min(1f, p * 5f)
            val alpha = ((1f - p * p) * 255).roundToInt().coerceIn(0, 255)
            drawHeart(canvas, x, y, s, fill(h.color).apply { this.alpha = alpha })
        }
    }

    private fun drawHeart(canvas: Canvas, x: Float, y: Float, size: Float, paint: Paint) {
        val s = size / 2f
        tmpPath.reset()
        tmpPath.moveTo(x, y + s * 0.9f)
        tmpPath.cubicTo(x - s * 1.6f, y - s * 0.1f, x - s * 0.8f, y - s * 1.3f, x, y - s * 0.45f)
        tmpPath.cubicTo(x + s * 0.8f, y - s * 1.3f, x + s * 1.6f, y - s * 0.1f, x, y + s * 0.9f)
        tmpPath.close()
        canvas.drawPath(tmpPath, paint)
    }

    // ---------------------------------------------------------------- speech drawing

    private fun computeSpeechRect(out: RectF) {
        val w = desiredWidth().toFloat()
        val left = if (dockedRight) w - speechBoxW else 0f
        val top = if (speechBelow) boxHeight - overlapBelow + speechTail else 0f
        out.set(left, top, left + speechBoxW, top + speechBoxH)
    }

    private fun drawSpeech(canvas: Canvas) {
        val layout = speechLayout ?: return
        if (speechAppear <= 0.01f) return
        computeSpeechRect(speechRect)
        val avatarX = boxLeftInView + avatarCenterInBoxX
        val half = dp(7f)
        val tailX = avatarX.coerceIn(speechRect.left + speechCorner + half, speechRect.right - speechCorner - half)
        val tipY: Float
        tailPath.reset()
        if (speechBelow) {
            tipY = speechRect.top - speechTail
            tailPath.moveTo(tailX - half, speechRect.top + dp(1f))
            tailPath.lineTo(tailX + dp(1f), tipY)
            tailPath.lineTo(tailX + half, speechRect.top + dp(1f))
        } else {
            tipY = speechRect.bottom + speechTail
            tailPath.moveTo(tailX - half, speechRect.bottom - dp(1f))
            tailPath.lineTo(tailX + dp(1f), tipY)
            tailPath.lineTo(tailX + half, speechRect.bottom - dp(1f))
        }
        tailPath.close()
        speechPath.reset()
        val inset = dp(1f)
        tmpRect.set(speechRect.left + inset, speechRect.top + inset, speechRect.right - inset, speechRect.bottom - inset)
        speechPath.addRoundRect(tmpRect, speechCorner, speechCorner, Path.Direction.CW)
        speechPath.op(tailPath, Path.Op.UNION)

        val a = speechAppear.coerceIn(0f, 1f)
        val alpha = (a * 255).roundToInt()
        val s = 0.6f + 0.4f * speechAppear
        canvas.save()
        canvas.scale(s, s, tailX, tipY)
        canvas.save()
        canvas.translate(0f, dp(1.5f))
        canvas.drawPath(speechPath, fill(0x1F000000).apply { this.alpha = (alpha * 0x1F) / 255 })
        canvas.restore()
        canvas.drawPath(speechPath, fill(Color.WHITE).apply { this.alpha = alpha })
        canvas.drawPath(speechPath, stroke(if (state.reaction == "sos") sosRed else ringColor(), dp(1.6f)).apply { this.alpha = alpha })
        speechTextPaint.alpha = alpha
        canvas.save()
        canvas.translate(speechRect.left + (speechRect.width() - layout.width) / 2f, speechRect.top + speechPadV)
        layout.draw(canvas)
        canvas.restore()
        speechTextPaint.alpha = 255
        canvas.restore()
    }

    companion object {
        private const val TAP_BOUNCE_MS = 900f
        private const val TAP_TOTAL_MS = 1300f
        private const val HEART_LIFE_MS = 800f
        private const val MAX_SPEECH_CHARS = 140
        private val LOOP_REACTIONS = setOf("sleepy", "walking", "driving", "buzzed", "sos", "charging", "low_battery")
    }
}
