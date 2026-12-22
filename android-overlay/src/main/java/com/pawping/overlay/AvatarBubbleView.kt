package com.pawping.overlay

import android.animation.Animator
import android.animation.AnimatorListenerAdapter
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.CornerPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.PointF
import android.graphics.RectF
import android.graphics.Typeface
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import android.text.TextUtils
import android.util.LruCache
import android.util.TypedValue
import android.view.View
import android.view.animation.LinearInterpolator
import android.view.animation.OvershootInterpolator
import org.json.JSONObject
import java.util.Locale
import java.util.concurrent.Executors
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.cos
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
    val bubbleId: String = "",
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
    val thoughtText: String? = null,
) {
    val isCircle: Boolean get() = bubbleType == TYPE_CIRCLE
    val effectiveKey: String get() = bubbleId.ifBlank { bubbleType }

    fun toJson(includeSpeech: Boolean = false): String = JSONObject().apply {
        put("bubbleType", bubbleType)
        put("bubbleId", effectiveKey)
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
        put("thoughtText", thoughtText ?: JSONObject.NULL)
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

            val normalizedType = normalizeType(str("bubbleType"))
            val parsedId = str("bubbleId") ?: normalizedType
            return BubbleState(
                bubbleType = normalizedType,
                bubbleId = parsedId,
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
                thoughtText = str("thoughtText"),
            )
        }
    }
}

/**
 * A cute full-body seated chibi animal companion drawn entirely with Canvas vector shapes
 * (no rigid circular chat-head frame). Sits neatly wherever the user places it, with lively
 * in-place idle animations and playfully dangling legs while being dragged.
 *
 * Layout (in view coordinates):
 * ```
 *  ┌──────────────────────────┐
 *  │  ( speech bubble text )  │  <- only while speech is showing (above or below)
 *  │          \/              │
 *  │  ┌─────────────┐         │
 *  │  │ hearts room │         │  <- "avatar box" (fixed size: boxWidth x boxHeight)
 *  │  │  chibi pet  │         │
 *  │  │  [😊 ⚡82%] │         │
 *  │  └─────────────┘         │
 *  └──────────────────────────┘
 * ```
 */
class AvatarBubbleView(context: Context) : View(context) {

    interface Listener {
        /** The desired window size or the avatar box offset changed (speech shown/hidden, dock side changed). */
        fun onBubbleLayoutChanged(view: AvatarBubbleView)
    }

    private enum class EyeStyle { NORMAL, HAPPY, CLOSED, BLINK, EXCITED, WORRIED, TIRED }

    private enum class MascotPose(val key: String) {
        IDLE("idle"),
        HAPPY("happy"),
        SLEEP("sleep"),
        BLINK("blink"),
        SURPRISED("surprised"),
        SHY("shy"),
        LOVE("love"),
        SAD("sad"),
        ANGRY("angry"),
        YAWN("yawn"),
        PHONE("phone"),
        GAMING("gaming"),
        DRIVING("driving"),
        WALKING("walking"),
        RUNNING("running"),
        WORKING("working"),
    }

    private enum class IdleGesture {
        NONE,
        SIP_BOBA,
        EAT_SNACK,
        LISTEN_MUSIC,
        CHASE_BUTTERFLY,
        JUGGLE_STARS,
        YAWN_STRETCH,
        CATNAP,
        SHY_GIGGLE,
        HAPPY_HOP,
    }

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

    /** Horizontal alignment ratio (0f = flush left, 0.5f = centered, 1f = flush right) for wide bubbles. */
    var horizontalBias: Float = 0.5f

    /** When true (user is dragging the pet), the chibi's legs dangle and thought bubble collapses cleanly. */
    var isDragging: Boolean = false
        set(value) {
            if (field != value) {
                field = value
                if (thoughtLayout != null) {
                    notifyLayoutChanged()
                } else {
                    invalidate()
                }
            }
        }

    // ---------------------------------------------------------------- geometry
    private val density = resources.displayMetrics.density
    private fun dp(v: Float): Float = v * density
    private fun sp(v: Float): Float =
        TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, v, resources.displayMetrics)

    /** Showcase mascot size (~78dp tall so cel-shading, glowing eyes & live props pop cleanly). */
    private val petUnit = dp(35f)
    private val mascotSize = dp(78f)
    private val boxPadH = dp(18f)
    private val heartsHeadroom = dp(26f)
    private val bubbleOuterMargin = dp(4f)

    /** Fixed size of the avatar box (illustrated mascot + live action props + micro-pill + hearts headroom). */
    val boxWidth: Int = ceil(mascotSize + boxPadH * 2f).toInt()
    val boxHeight: Int = ceil(mascotSize + heartsHeadroom + dp(38f)).toInt()

    /** Character visual center relative to the avatar box origin. */
    val avatarCenterInBoxX: Float get() = boxWidth / 2f
    val avatarCenterInBoxY: Float get() = heartsHeadroom + mascotSize * 0.52f
    val avatarRadius: Float get() = mascotSize * 0.46f

    private val bitmapPaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
    private val mascotDstRect = RectF()
    private var preloadedAnimal: String? = null
    private var screenInteractive: Boolean = true
    private var exprPopScale: Float = 1f
    private var exprPopAnimator: ValueAnimator? = null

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
    private val overlapAbove = dp(18f)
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

    // ---------------------------------------------------------------- partner cloud thought bubble
    private val thoughtTextPaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
        color = 0xFF4A3B47.toInt()
        textSize = sp(11.5f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
    }
    private val thoughtMaxTextWidth = dp(156f).toInt()
    private val thoughtPadH = dp(14f)
    private val thoughtPadV = dp(8.5f)
    private val thoughtCrownExtra = dp(6f)
    private val thoughtDotsHeight = dp(13f)

    private var thoughtLayout: StaticLayout? = null
    private var thoughtBoxW = 0f
    private var thoughtBoxH = 0f
    private var thoughtAppear = 0f
    private var thoughtAnimator: ValueAnimator? = null
    private var activeThoughtText: String? = null
    private var dismissedThoughtText: String? = null
    private val thoughtPath = Path()
    private val thoughtRect = RectF()
    private val puffPath = Path()

    val isSpeechVisible: Boolean get() = speechLayout != null
    val isThoughtVisible: Boolean get() = speechLayout == null && !isDragging && thoughtLayout != null
    val hasActiveBubble: Boolean get() = speechLayout != null || isThoughtVisible

    // ---------------------------------------------------------------- animation state
    private var tapAnimator: ValueAnimator? = null
    private var tapElapsedMs = -1f
    private val hearts = mutableListOf<Heart>()
    private val heartColors = intArrayOf(
        0xFFFF7EA6.toInt(),
        0xFFFF9EBB.toInt(),
        0xFFFF8CB0.toInt(),
        0xFFFFC1D6.toInt(),
    )

    private var loopAnimator: ValueAnimator? = null
    private var loopT = 0f

    private var activeGesture: IdleGesture = IdleGesture.NONE
    private var gestureT = 0f
    private var gestureAnimator: ValueAnimator? = null
    private val scheduleGestureRunnable: Runnable = object : Runnable {
        override fun run() {
            val allowIdle = state.reaction == "idle"
            if (isAttachedToWindow && tapElapsedMs < 0f && !isDragging && allowIdle && state.reaction != "sos") {
                playRandomIdleGesture()
            }
            postDelayed(this, 3800L + Random.nextLong(3200L))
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
    private val tmpRect2 = RectF()
    private val tmpPath = Path()
    private val tmpFontMetrics = Paint.FontMetrics()

    private val partnerAccent = 0xFFFF9EBB.toInt()
    private val circleAccentMint = 0xFF7ED9C3.toInt()
    private val circleAccentSky = 0xFF9FD3FF.toInt()
    private val sosRed = 0xFFFF6B6B.toInt()
    private val inkColor = 0xFF3A2E39.toInt()
    private val blushColor = 0x70FF8FAB
    private val pawPadPink = 0xFFFFA8C5.toInt()

    init {
        isHapticFeedbackEnabled = true
        importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_YES
    }

    // ================================================================= public API

    fun applyState(newState: BubbleState) {
        val old = state
        state = newState
        val name = newState.label.ifBlank { if (newState.isCircle) "Friend Circle" else "Partner" }
        contentDescription = "$name floating ${newState.animal} companion" +
            (newState.batteryLevel?.let { ", battery $it percent" } ?: "")
        if (old.animal != newState.animal && old.visible) {
            playTapAnimation(withHearts = true)
        } else if (old.reaction != newState.reaction) {
            when (newState.reaction) {
                "tap_happy" -> playTapAnimation(withHearts = true)
                "buzzed", "sos" -> playTapAnimation(withHearts = false)
                else -> playExpressionPop()
            }
        }
        if (preloadedAnimal != newState.animal) {
            preloadedAnimal = newState.animal
            preloadAnimalPosesAsync(newState.animal)
        }
        // Cloud thought bubble for active status text (both Partner & Circle Member mascots!)
        val desiredThought = newState.thoughtText?.trim()?.take(MAX_THOUGHT_CHARS)?.takeIf { it.isNotEmpty() }
        syncThoughtBubble(desiredThought)
        updateReactionLoop()
        invalidate()
    }

    /** Pauses 60fps animations and idle timers while the screen is locked to save battery. */
    fun setScreenInteractive(interactive: Boolean) {
        if (screenInteractive == interactive) return
        screenInteractive = interactive
        if (!interactive) {
            removeCallbacks(blinkRunnable)
            removeCallbacks(endBlinkRunnable)
            removeCallbacks(scheduleGestureRunnable)
            blinking = false
            gestureAnimator?.cancel()
            activeGesture = IdleGesture.NONE
            loopAnimator?.cancel()
            loopAnimator = null
        } else if (isAttachedToWindow) {
            updateReactionLoop()
            removeCallbacks(blinkRunnable)
            postDelayed(blinkRunnable, 2000L)
            removeCallbacks(scheduleGestureRunnable)
            postDelayed(scheduleGestureRunnable, 2400L)
            invalidate()
        }
    }

    private fun playExpressionPop() {
        if (!screenInteractive) return
        exprPopAnimator?.cancel()
        exprPopAnimator = ValueAnimator.ofFloat(0.90f, 1.07f, 1f).apply {
            duration = 260L
            interpolator = OvershootInterpolator(1.2f)
            addUpdateListener {
                exprPopScale = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: Animator) {
                    if (exprPopAnimator === animation) {
                        exprPopScale = 1f
                        invalidate()
                    }
                }
            })
            start()
        }
    }

    private fun syncThoughtBubble(newText: String?) {
        if (newText == null) {
            dismissedThoughtText = null
            if (activeThoughtText != null || thoughtLayout != null) {
                activeThoughtText = null
                hideThoughtAnimated()
            }
            return
        }
        if (newText != dismissedThoughtText) {
            dismissedThoughtText = null
        }
        if (newText == dismissedThoughtText) {
            return
        }
        if (newText == activeThoughtText && thoughtLayout != null) {
            return
        }
        val wasVisible = thoughtLayout != null
        activeThoughtText = newText
        val desired = min(
            thoughtMaxTextWidth,
            ceil(StaticLayout.getDesiredWidth(newText, thoughtTextPaint)).toInt(),
        ).coerceAtLeast(dp(30f).toInt())
        val layout = StaticLayout.Builder.obtain(newText, 0, newText.length, thoughtTextPaint, desired)
            .setAlignment(Layout.Alignment.ALIGN_CENTER)
            .setIncludePad(false)
            .setMaxLines(2)
            .setEllipsize(TextUtils.TruncateAt.END)
            .build()
        var maxLine = 0f
        for (i in 0 until layout.lineCount) maxLine = max(maxLine, layout.getLineWidth(i))
        thoughtLayout = layout
        thoughtBoxW = max(dp(72f), ceil(maxLine) + thoughtPadH * 2f)
        thoughtBoxH = layout.height + thoughtPadV * 2f + thoughtCrownExtra
        notifyLayoutChanged()

        thoughtAnimator?.cancel()
        thoughtAnimator = ValueAnimator.ofFloat(if (wasVisible) 0.7f else 0f, 1f).apply {
            duration = 320L
            interpolator = OvershootInterpolator(1.5f)
            addUpdateListener {
                thoughtAppear = it.animatedValue as Float
                invalidate()
            }
            start()
        }
    }

    /** Hides the current thought cloud until the partner posts a different status. */
    fun dismissThoughtForCurrentStatus() {
        if (activeThoughtText != null) {
            dismissedThoughtText = activeThoughtText
        }
        hideThoughtAnimated()
    }

    private fun hideThoughtAnimated() {
        if (thoughtLayout == null) return
        thoughtAnimator?.cancel()
        thoughtAnimator = ValueAnimator.ofFloat(thoughtAppear.coerceIn(0f, 1f), 0f).apply {
            duration = 180L
            addUpdateListener {
                thoughtAppear = it.animatedValue as Float
                invalidate()
            }
            addListener(object : AnimatorListenerAdapter() {
                private var cancelled = false
                override fun onAnimationCancel(animation: Animator) {
                    cancelled = true
                }

                override fun onAnimationEnd(animation: Animator) {
                    if (!cancelled) {
                        thoughtLayout = null
                        thoughtAppear = 0f
                        notifyLayoutChanged()
                    }
                }
            })
            start()
        }
    }

    /** Accent color for the current bubble type (used by scarf, speech border, and dismiss zone). */
    fun ringColor(): Int = if (state.isCircle) circleAccentMint else partnerAccent

    /** Joyful spring jump + wiggle (+ floating pastel hearts). */
    fun playTapAnimation(withHearts: Boolean = true) {
        tapAnimator?.cancel()
        hearts.clear()
        if (withHearts) {
            repeat(4) { i ->
                hearts += Heart(
                    dx = (Random.nextFloat() - 0.5f) * petUnit * 1.5f,
                    delayMs = i * 110f + Random.nextFloat() * 60f,
                    size = dp(7.5f + Random.nextFloat() * 4f),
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

    /** Shows a cute rounded speech bubble attached to the chibi; auto hides after [durationMs]. */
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

    fun desiredWidth(): Int = when {
        speechLayout != null -> max(boxWidth, ceil(speechBoxW + bubbleOuterMargin * 2f).toInt())
        isThoughtVisible -> max(boxWidth, ceil(thoughtBoxW + bubbleOuterMargin * 2f).toInt())
        else -> boxWidth
    }

    fun desiredHeight(): Int = when {
        speechLayout != null -> {
            val overlap = if (speechBelow) overlapBelow else overlapAbove
            ceil(boxHeight - overlap + speechTail + speechBoxH + bubbleOuterMargin * 2f).toInt()
        }
        isThoughtVisible -> {
            val overlap = if (speechBelow) overlapBelow else dp(12f)
            ceil(boxHeight - overlap + thoughtDotsHeight + thoughtBoxH + bubbleOuterMargin * 2f).toInt()
        }
        else -> boxHeight
    }

    /** Offset of the avatar box inside this view. */
    val boxLeftInView: Int
        get() {
            val extra = desiredWidth() - boxWidth
            if (extra <= 0) return 0
            return when {
                isThoughtVisible -> (extra * horizontalBias.coerceIn(0f, 1f)).roundToInt()
                dockedRight -> extra
                else -> 0
            }
        }
    val boxTopInView: Int get() = if (hasActiveBubble && !speechBelow) desiredHeight() - boxHeight else 0

    fun avatarCenterInView(): PointF =
        PointF(boxLeftInView + avatarCenterInBoxX, boxTopInView + avatarCenterInBoxY)

    /** Rough upper bound of the extra height a speech/thought bubble adds (used to pick above/below). */
    fun estimatedSpeechHeight(): Float =
        speechTextPaint.fontSpacing * 3 + speechPadV * 2 + speechTail - overlapAbove + dp(8f)

    /** True when (x, y) in view coordinates hits the speech bubble. */
    fun isPointInSpeech(x: Float, y: Float): Boolean {
        if (speechLayout == null) return false
        computeSpeechRect(speechRect)
        return speechRect.contains(x, y)
    }

    /** True when (x, y) in view coordinates hits the partner cloud thought bubble. */
    fun isPointInThought(x: Float, y: Float): Boolean {
        if (!isThoughtVisible) return false
        computeThoughtRect(thoughtRect)
        return thoughtRect.contains(x, y)
    }

    /** True when (x, y) in view coordinates is on/near the chibi companion. */
    fun isPointOnAvatar(x: Float, y: Float): Boolean {
        val c = avatarCenterInView()
        val dx = (x - c.x) / (petUnit + dp(12f))
        val dy = (y - (c.y + dp(3f))) / (petUnit + dp(16f))
        return dx * dx + dy * dy <= 1f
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
        exprPopAnimator?.cancel()
        exprPopAnimator = null
        exprPopScale = 1f
        speechAnimator?.cancel()
        thoughtAnimator?.cancel()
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
            IdleGesture.SIP_BOBA,
            IdleGesture.EAT_SNACK,
            IdleGesture.LISTEN_MUSIC,
            IdleGesture.CHASE_BUTTERFLY,
            IdleGesture.JUGGLE_STARS,
            IdleGesture.YAWN_STRETCH,
            IdleGesture.CATNAP,
            IdleGesture.SHY_GIGGLE,
            IdleGesture.HAPPY_HOP,
        )
        activeGesture = choices[Random.nextInt(choices.size)]
        val dur = when (activeGesture) {
            IdleGesture.CATNAP -> 4600L
            IdleGesture.LISTEN_MUSIC -> 4400L
            IdleGesture.CHASE_BUTTERFLY -> 4000L
            IdleGesture.SIP_BOBA -> 3600L
            IdleGesture.EAT_SNACK -> 3400L
            IdleGesture.JUGGLE_STARS -> 3400L
            IdleGesture.YAWN_STRETCH -> 2900L
            IdleGesture.SHY_GIGGLE -> 2200L
            IdleGesture.HAPPY_HOP -> 1300L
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

    private fun resolveMascotPose(allowIdleGesture: Boolean): MascotPose {
        // 1. Immediate interactive states (tap / being dragged)
        if (tapElapsedMs >= 0f) return MascotPose.HAPPY
        if (isDragging) return MascotPose.SURPRISED

        // 2. Reaction-driven expressions & emotions
        when (state.reaction) {
            "sos" -> return MascotPose.SURPRISED
            "tap_happy", "buzzed" -> return MascotPose.HAPPY
            "love" -> return MascotPose.LOVE
            "sad", "low_battery" -> return MascotPose.SAD
            "angry" -> return MascotPose.ANGRY
            "shy" -> return MascotPose.SHY
            "sleepy" -> return MascotPose.SLEEP
            "driving" -> return MascotPose.DRIVING
            "running" -> return MascotPose.RUNNING
            "walking" -> return MascotPose.WALKING
            "gaming" -> return if (loopT > 0.86f && loopT < 0.94f) MascotPose.SURPRISED else MascotPose.GAMING
            "using_phone" -> return if (blinking) MascotPose.BLINK else MascotPose.PHONE
            "working" -> return if (blinking) MascotPose.BLINK else MascotPose.WORKING
        }

        // 3. Autonomous idle mini-activities (dynamic facial expression choreography!)
        if (allowIdleGesture && activeGesture != IdleGesture.NONE) {
            val g = gestureT.coerceIn(0f, 1f)
            return when (activeGesture) {
                IdleGesture.SIP_BOBA -> when {
                    g < 0.22f -> MascotPose.IDLE
                    g < 0.70f -> MascotPose.BLINK
                    else -> MascotPose.HAPPY
                }
                IdleGesture.EAT_SNACK -> when {
                    g > 0.78f -> MascotPose.HAPPY
                    ((g * 10f).toInt() % 2 == 1) -> MascotPose.BLINK
                    else -> MascotPose.IDLE
                }
                IdleGesture.LISTEN_MUSIC -> if (sin(g * (2 * PI).toFloat() * 2f) >= -0.25f) MascotPose.BLINK else MascotPose.IDLE
                IdleGesture.CHASE_BUTTERFLY -> when {
                    g < 0.42f -> MascotPose.WALKING
                    g < 0.65f -> MascotPose.SURPRISED
                    else -> MascotPose.HAPPY
                }
                IdleGesture.JUGGLE_STARS -> if (g > 0.72f) MascotPose.HAPPY else MascotPose.GAMING
                IdleGesture.YAWN_STRETCH -> if (g in 0.14f..0.78f) MascotPose.YAWN else MascotPose.BLINK
                IdleGesture.CATNAP -> when {
                    g < 0.82f -> MascotPose.SLEEP
                    g < 0.94f -> MascotPose.SURPRISED
                    else -> MascotPose.IDLE
                }
                IdleGesture.SHY_GIGGLE -> MascotPose.SHY
                IdleGesture.HAPPY_HOP -> MascotPose.HAPPY
                IdleGesture.NONE -> MascotPose.IDLE
            }
        }

        // 4. Natural blinking so the pet never stares unblinkingly!
        if (blinking) return MascotPose.BLINK
        return MascotPose.IDLE
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val bx = boxLeftInView.toFloat()
        val by = boxTopInView.toFloat()
        val cx = bx + avatarCenterInBoxX
        val cy = by + avatarCenterInBoxY
        val u = petUnit
        val twoPi = (2 * PI).toFloat()

        var offX = 0f
        var offY = 0f
        var rot = 0f
        var scaleX = 1f
        var scaleY = 1f
        var headTilt = 0f
        var earBob = sin(loopT * twoPi) * 3.2f
        var tailWag = sin(loopT * twoPi * 2f) * 14f

        val liveAction = if (!isDragging && tapElapsedMs < 0f) state.reaction else null
        val allowIdleGesture = liveAction == null || liveAction == "idle"
        val resolvedPose = resolveMascotPose(allowIdleGesture)
        val isLyingDown = resolvedPose == MascotPose.SLEEP

        // Base breathing & reaction motion (in-place, no roaming)
        if (isDragging) {
            // Gently lifted & startled playful sway while carried by the user
            val sway = sin(loopT * twoPi * 2.5f)
            offY = -dp(4.5f)
            rot = 8.0f * sway
            headTilt = -4.0f * sway
            tailWag = sin(loopT * twoPi * 4f) * 20f
            earBob = sin(loopT * twoPi * 2f) * 5.5f
        } else {
            when (state.reaction) {
                "running" -> {
                    val pace = loopT * twoPi * 3.5f
                    val step = abs(sin(pace))
                    offY = -dp(4.2f) * step
                    offX = dp(1.8f) * sin(pace)
                    rot = 8.5f + 4.5f * sin(pace)
                    scaleX = 1.07f + 0.04f * step
                    scaleY = 0.92f - 0.03f * step
                    tailWag = sin(pace) * 24f
                }
                "walking" -> {
                    val pace = loopT * twoPi * 2.2f
                    val step = abs(sin(pace))
                    offY = -dp(2.6f) * step
                    offX = dp(1.2f) * sin(pace)
                    rot = 5.5f + 3.2f * sin(pace)
                    scaleX = 1.04f + 0.025f * step
                    scaleY = 0.95f - 0.02f * step
                    tailWag = sin(pace) * 18f
                }
                "driving" -> {
                    val pedal = loopT * twoPi * 3f
                    offX = dp(0.7f) * sin(pedal * 2f)
                    offY = -dp(5.5f) - dp(1.3f) * abs(sin(pedal))
                    rot = 3.8f + 1.8f * sin(pedal)
                }
                "using_phone" -> {
                    val breath = sin(loopT * twoPi)
                    scaleX = 1f + 0.02f * breath
                    scaleY = 1f - 0.02f * breath
                    offY = dp(0.6f) * breath
                    headTilt = 2.8f + 1.4f * sin(loopT * twoPi * 1.5f)
                }
                "working" -> {
                    val typeBeat = sin(loopT * twoPi * 3.5f)
                    scaleX = 1f + 0.015f * sin(loopT * twoPi)
                    scaleY = 1f - 0.015f * sin(loopT * twoPi)
                    offY = dp(0.5f) * abs(typeBeat)
                    rot = 1.6f * typeBeat
                }
                "gaming" -> {
                    val focus = sin(loopT * twoPi * 4f)
                    rot = 2.8f * focus
                    offY = -dp(1.2f) * abs(focus)
                    headTilt = 2.5f * focus
                }
                "love" -> {
                    val sway = sin(loopT * twoPi * 1.2f)
                    rot = 5.0f * sway
                    offY = -dp(1.4f) * abs(sway)
                    scaleX = 1f + 0.03f * sin(loopT * twoPi * 2f)
                    scaleY = 1f - 0.025f * sin(loopT * twoPi * 2f)
                }
                "sad", "low_battery" -> {
                    val sigh = sin(loopT * twoPi * 0.8f)
                    scaleX = 1.03f + 0.025f * sigh
                    scaleY = 0.94f - 0.025f * sigh
                    offY = dp(2.4f) + dp(1.1f) * sigh
                    rot = -2.2f
                }
                "angry" -> {
                    val puff = sin(loopT * twoPi * 5f)
                    offX = dp(1.1f) * puff
                    scaleX = 1.04f + 0.03f * abs(puff)
                    scaleY = 0.96f - 0.02f * abs(puff)
                    rot = 2.5f * puff
                }
                "shy" -> {
                    val wiggle = sin(loopT * twoPi * 1.8f)
                    rot = 5.5f * wiggle
                    scaleX = 0.98f + 0.02f * abs(wiggle)
                    scaleY = 1.01f - 0.015f * abs(wiggle)
                }
                "buzzed" -> {
                    rot = 6.5f * sin(loopT * twoPi * 5f)
                    tailWag = sin(loopT * twoPi * 5f) * 24f
                }
                "sos" -> {
                    rot = 4.5f * sin(loopT * twoPi * 6f)
                    offY = -dp(1.6f) * abs(sin(loopT * twoPi * 6f))
                }
                "sleepy" -> {
                    // Slow, peaceful lying-down belly breathing (no upright tilting!)
                    val breath = sin(loopT * twoPi * 0.7f)
                    scaleX = 1.02f + 0.032f * breath
                    scaleY = 0.98f - 0.042f * breath
                    offY = dp(5.5f) + dp(0.8f) * breath
                    rot = 0f
                    headTilt = 0f
                }
                else -> {
                    val breath = sin(loopT * twoPi)
                    scaleX = 1f + 0.024f * breath
                    scaleY = 1f - 0.022f * breath
                    offY = dp(0.8f) * breath
                    headTilt = 2.0f * sin(loopT * twoPi * 0.5f)
                }
            }
        }

        // Layer autonomous idle mini-activity motions
        if (!isDragging && tapElapsedMs < 0f && allowIdleGesture && activeGesture != IdleGesture.NONE) {
            val g = gestureT.coerceIn(0f, 1f)
            val env = sin(g * PI.toFloat())
            when (activeGesture) {
                IdleGesture.SIP_BOBA -> {
                    val sip = sin(g * twoPi * 2f) * env
                    rot += -3.5f * env + 2.0f * sip
                    scaleY *= 1f + 0.03f * sin(g * twoPi * 3f) * env
                }
                IdleGesture.EAT_SNACK -> {
                    val chew = abs(sin(g * twoPi * 5f)) * env
                    scaleX *= 1f + 0.055f * chew
                    scaleY *= 1f - 0.045f * chew
                    offY += dp(0.9f) * chew
                }
                IdleGesture.LISTEN_MUSIC -> {
                    val beat = sin(g * twoPi * 4f) * env
                    rot += 6.5f * beat
                    offY -= dp(2.6f) * abs(beat)
                }
                IdleGesture.CHASE_BUTTERFLY -> {
                    if (g < 0.65f) {
                        rot += 7.5f * sin(g * twoPi * 2f)
                        offX += dp(2.2f) * sin(g * twoPi * 1.5f)
                    } else {
                        val hop = abs(sin((g - 0.65f) / 0.35f * PI.toFloat()))
                        offY -= dp(9.0f) * hop
                        scaleY *= 1f + 0.08f * hop
                    }
                }
                IdleGesture.JUGGLE_STARS -> {
                    val sway = sin(g * twoPi * 3f) * env
                    rot += 4.5f * sway
                    offY -= dp(1.8f) * abs(sway)
                }
                IdleGesture.YAWN_STRETCH -> {
                    scaleX *= 1f + 0.09f * env
                    scaleY *= 1f - 0.07f * env
                    offY += dp(2.0f) * env
                }
                IdleGesture.CATNAP -> {
                    if (g < 0.82f) {
                        val napBreath = sin(g * twoPi * 2f)
                        scaleX *= 1.02f + 0.03f * napBreath
                        scaleY *= 0.98f - 0.04f * napBreath
                        offY += dp(5.0f)
                        rot = 0f
                        headTilt = 0f
                    } else {
                        // Cute startled wake-up hop!
                        val wake = sin(((g - 0.82f) / 0.18f) * PI.toFloat())
                        offY -= dp(7.0f) * wake
                        scaleY *= 1f + 0.09f * wake
                    }
                }
                IdleGesture.SHY_GIGGLE -> {
                    val shySway = sin(g * twoPi * 2.5f) * env
                    rot += 7.0f * shySway
                    offX += dp(1.2f) * shySway
                }
                IdleGesture.HAPPY_HOP -> {
                    val hop = abs(sin(g * twoPi))
                    offY -= dp(8.5f) * hop
                    scaleY *= 1f + 0.09f * hop
                    scaleX *= 1f - 0.06f * hop
                }
                IdleGesture.NONE -> Unit
            }
        }

        // Joyful spring jump + wiggle on tap
        if (tapElapsedMs >= 0f) {
            val t = (tapElapsedMs / TAP_BOUNCE_MS).coerceIn(0f, 1f)
            val jump = sin(t * PI.toFloat()) * exp(-1.6f * t)
            val bounce = 1f + 0.18f * exp(-4.2f * t) * sin(twoPi * 2f * t)
            offY -= dp(12f) * jump
            scaleX *= 1f / bounce * 0.35f + bounce * 0.65f
            scaleY *= bounce
            rot += 10f * exp(-3.8f * t) * sin(twoPi * 3f * t)
            earBob += 12f * exp(-3f * t) * sin(twoPi * 2.5f * t)
            tailWag += 28f * sin(twoPi * 4f * t) * (1f - t)
        }

        // Alert ripple behind character (SOS / buzzed)
        drawRipple(canvas, cx, cy, u)

        // Soft ground drop shadow + subtle Partner (blush) / Friend Circle (mint) ambient glow
        val liftRatio = ((-offY) / dp(14f)).coerceIn(0f, 1f)
        val shadowScale = (if (isDragging) 0.55f else if (isLyingDown) 1.20f else 1f) * (1f - 0.28f * liftRatio)
        val shadowAlpha = ((if (isDragging) 24f else 54f) * (1f - 0.35f * liftRatio)).roundToInt().coerceIn(0, 255)
        val baseY = cy + mascotSize * 0.48f
        oval(
            canvas,
            cx + offX * 0.4f,
            baseY,
            mascotSize * 0.36f * shadowScale,
            dp(6.5f) * shadowScale,
            fill(ringColor()).apply { alpha = (shadowAlpha * 1.15f).roundToInt().coerceIn(0, 120) },
        )
        oval(
            canvas,
            cx + offX * 0.4f,
            baseY + dp(1.5f),
            mascotSize * 0.28f * shadowScale,
            dp(4.5f) * shadowScale,
            fill(0xFF3A2E39.toInt()).apply { alpha = shadowAlpha },
        )

        // Cozy pillow/backdrop (live actions for Partner & Circle Members OR autonomous CATNAP cushion)
        if (liveAction != null) {
            drawPartnerActionBack(canvas, cx, cy, baseY, u, liveAction)
        } else if (isLyingDown) {
            drawSleepingPillow(canvas, cx, baseY, isPartnerSleep = false)
        }

        // Draw the illustrated kawaii mascot sprite with exact pose & expression
        val sprite = loadMascotBitmap(state.animal, resolvedPose)

        canvas.save()
        canvas.translate(cx + offX, cy + offY)
        canvas.rotate(rot + headTilt * 0.35f)
        // Pivot squish/stretch + expression-change pop at the mascot's grounded base
        canvas.scale(scaleX * exprPopScale, scaleY * exprPopScale, 0f, mascotSize * 0.44f)
        if (sprite != null) {
            val halfW = if (isLyingDown) mascotSize * 0.56f else mascotSize * 0.50f
            val halfH = if (isLyingDown) mascotSize * 0.47f else mascotSize * 0.50f
            val topShift = if (isLyingDown) dp(4f) else 0f
            mascotDstRect.set(-halfW, -halfH + topShift, halfW, halfH + topShift)
            canvas.drawBitmap(sprite, null, mascotDstRect, bitmapPaint)
            // Friend Circle member-count badge tucked neatly at top-right corner
            if (state.isCircle) {
                val count = state.memberCount
                if (count != null && count > 1) {
                    val cr = dp(8.5f)
                    val bxBadge = halfW * 0.62f
                    val byBadge = -halfH * 0.62f
                    val badgeLabel = if (count > 9) "9+" else count.toString()
                    canvas.drawCircle(bxBadge, byBadge, cr, fill(Color.WHITE))
                    canvas.drawCircle(bxBadge, byBadge, cr, stroke(ringColor(), dp(1.5f)))
                    drawCenteredText(canvas, badgeLabel, bxBadge, byBadge, sp(8.5f), 0xFF2B6F5F.toInt())
                }
            }
        } else {
            drawFullBodyChibi(canvas, u, headTilt, earBob, tailWag)
        }
        canvas.restore()

        // Live action foreground props (blanket, glowing phone, laptop, mini bike, crawling paws, controller)
        if (liveAction != null && liveAction != "idle") {
            drawPartnerActionFront(canvas, cx + offX * 0.5f, cy + offY * 0.6f, baseY, u, liveAction)
        }

        // Autonomous idle mini-activity animated props (boba, snack, headphones, butterfly, juggling stars, etc.)
        if (!isDragging && tapElapsedMs < 0f && allowIdleGesture && activeGesture != IdleGesture.NONE) {
            drawIdleActivityFront(canvas, cx + offX * 0.5f, cy + offY * 0.5f, baseY, u)
        }

        // Animated emotion effects (hearts for love, teardrop for sad, anger mark for angry, sparkles for shy, ! for drag/SOS)
        drawEmotionEffects(canvas, cx, cy, baseY, u, resolvedPose)

        // Clean micro-pill tucked below the mascot (short name on circle members + battery %, NO bottom emoji!)
        drawMicroPill(canvas, cx, baseY + dp(20f))

        if (isLyingDown) drawSleepyZ(canvas, cx, cy, u, isPartnerSleep = (state.reaction == "sleepy"))
        if (speechLayout != null) {
            drawSpeech(canvas)
        } else if (!isDragging && thoughtLayout != null) {
            drawThoughtBubble(canvas)
        }
        drawHearts(canvas, cx, cy, u)
    }

    private fun safeAnimalKey(animal: String): String = when (animal.lowercase(Locale.ROOT)) {
        "bunny", "cat", "shiba", "bear", "duck", "frog", "fox", "panda", "cow", "dragon" -> animal.lowercase(Locale.ROOT)
        else -> "bunny"
    }

    @Suppress("DiscouragedApi")
    private fun decodeMascotSampled(key: String): Bitmap? {
        val resId = resources.getIdentifier(key, "drawable", context.packageName)
        if (resId == 0) return null
        val opts = BitmapFactory.Options().apply {
            // Mascot renders at ~78dp (~200-235px); downsampling 512->256 saves 75% RAM & 70% decode time
            inSampleSize = 2
            inPreferredConfig = Bitmap.Config.ARGB_8888
        }
        return BitmapFactory.decodeResource(resources, resId, opts)
    }

    private fun preloadAnimalPosesAsync(animal: String) {
        val safe = safeAnimalKey(animal)
        val appRes = resources
        val pkg = context.packageName
        try {
            spritePreloadExecutor.execute {
                for (pose in MascotPose.values()) {
                    val key = "mascot_${safe}_${pose.key}"
                    if (sharedBitmapCache.get(key) != null || missingSpriteKeys.contains(key)) continue
                    @Suppress("DiscouragedApi")
                    val resId = appRes.getIdentifier(key, "drawable", pkg)
                    if (resId == 0) {
                        missingSpriteKeys.add(key)
                        continue
                    }
                    val opts = BitmapFactory.Options().apply {
                        inSampleSize = 2
                        inPreferredConfig = Bitmap.Config.ARGB_8888
                    }
                    val bmp = try {
                        BitmapFactory.decodeResource(appRes, resId, opts)
                    } catch (_: OutOfMemoryError) {
                        null
                    }
                    if (bmp != null) {
                        sharedBitmapCache.put(key, bmp)
                    } else {
                        missingSpriteKeys.add(key)
                    }
                }
                post { invalidate() }
            }
        } catch (_: Exception) {
            // non-fatal
        }
    }

    private fun loadMascotBitmap(animal: String, pose: MascotPose): Bitmap? {
        val safeAnimal = safeAnimalKey(animal)
        val key = "mascot_${safeAnimal}_${pose.key}"
        sharedBitmapCache.get(key)?.let { return it }
        if (!missingSpriteKeys.contains(key)) {
            val bmp = try {
                decodeMascotSampled(key)
            } catch (_: OutOfMemoryError) {
                null
            }
            if (bmp != null) {
                sharedBitmapCache.put(key, bmp)
                return bmp
            }
            missingSpriteKeys.add(key)
        }
        return if (pose != MascotPose.IDLE) loadMascotBitmap(safeAnimal, MascotPose.IDLE) else null
    }

    // ================================================================= internals

    private fun notifyLayoutChanged() {
        requestLayout()
        invalidate()
        listener?.onBubbleLayoutChanged(this)
    }

    private fun updateReactionLoop() {
        val need = isAttachedToWindow && screenInteractive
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

    private fun blend(a: Int, b: Int, t: Float): Int {
        val k = t.coerceIn(0f, 1f)
        return Color.argb(
            (Color.alpha(a) + (Color.alpha(b) - Color.alpha(a)) * k).roundToInt(),
            (Color.red(a) + (Color.red(b) - Color.red(a)) * k).roundToInt(),
            (Color.green(a) + (Color.green(b) - Color.green(a)) * k).roundToInt(),
            (Color.blue(a) + (Color.blue(b) - Color.blue(a)) * k).roundToInt(),
        )
    }

    private fun batteryColor(level: Int): Int = when {
        level > 20 -> 0xFF4CC38A.toInt()
        level > 10 -> 0xFFF5B841.toInt()
        else -> sosRed
    }

    private fun eyeStyle(): EyeStyle = when {
        tapElapsedMs >= 0f && hearts.isNotEmpty() -> EyeStyle.HAPPY
        state.reaction == "tap_happy" || state.reaction == "love" -> EyeStyle.HAPPY
        state.reaction == "sleepy" -> EyeStyle.CLOSED
        state.reaction == "buzzed" -> EyeStyle.EXCITED
        state.reaction == "sos" || state.reaction == "angry" -> EyeStyle.WORRIED
        state.reaction == "low_battery" || state.reaction == "sad" -> EyeStyle.TIRED
        !isDragging && activeGesture == IdleGesture.HAPPY_HOP -> EyeStyle.HAPPY
        !isDragging && (activeGesture == IdleGesture.YAWN_STRETCH || activeGesture == IdleGesture.CATNAP) -> EyeStyle.CLOSED
        blinking -> EyeStyle.BLINK
        else -> EyeStyle.NORMAL
    }

    private fun palette(animal: String): Palette = when (animal) {
        "cat" -> Palette(0xFFFFD7A8.toInt(), 0xFFFFB3C1.toInt(), 0xFFFFF3E4.toInt(), 0xFFE5A46C.toInt())
        "shiba" -> Palette(0xFFF5B06A.toInt(), 0xFFFFF3E2.toInt(), 0xFFFFF5E8.toInt(), 0xFFD2833E.toInt())
        "bear" -> Palette(0xFFC89F7C.toInt(), 0xFFEBCBAE.toInt(), 0xFFF5E6D6.toInt(), 0xFF8E6A4E.toInt())
        "duck" -> Palette(0xFFFFE07A.toInt(), 0xFFFFA449.toInt(), 0xFFFFF1B8.toInt(), 0xFFE2B136.toInt())
        "frog" -> Palette(0xFFA8DE8E.toInt(), 0xFFFFFFFF.toInt(), 0xFFE0F6D4.toInt(), 0xFF69AE53.toInt())
        "fox" -> Palette(0xFFFF9D5C.toInt(), 0xFFFFF7EF.toInt(), 0xFFFFF7EF.toInt(), 0xFF5E4134.toInt())
        "panda" -> Palette(0xFFFFFFFF.toInt(), 0xFF3D3A45.toInt(), 0xFFFFFFFF.toInt(), 0xFF3D3A45.toInt())
        "cow" -> Palette(0xFFFDFBFA.toInt(), 0xFFFFC8D6.toInt(), 0xFFFFDFE8.toInt(), 0xFF44485E.toInt())
        "dragon" -> Palette(0xFF7CE09B.toInt(), 0xFFD4F8B0.toInt(), 0xFFE8FCE0.toInt(), 0xFF3A9159.toInt())
        else -> Palette(0xFFFFFDFB.toInt(), 0xFFFFC2D4.toInt(), 0xFFFFF4F7.toInt(), 0xFFD9C3BE.toInt()) // bunny
    }

    private fun outlineColorFor(animal: String, p: Palette): Int = when (animal) {
        "panda" -> 0xFF555060.toInt()
        "bunny" -> 0xFFCDB7B2.toInt()
        else -> darken(p.fur, 0.76f)
    }

    // ================================================================= full-body chibi drawing

    private fun drawRipple(canvas: Canvas, cx: Float, cy: Float, u: Float) {
        val color = when (state.reaction) {
            "sos" -> sosRed
            "buzzed" -> ringColor()
            else -> return
        }
        for (phase in floatArrayOf(0f, 0.5f)) {
            val p = (loopT + phase) % 1f
            val alpha = ((1f - p) * 145).roundToInt().coerceIn(0, 255)
            canvas.drawCircle(
                cx,
                cy + 0.05f * u,
                u * 0.92f + p * dp(14f),
                stroke(color, dp(2.4f)).apply { this.alpha = alpha },
            )
        }
    }

    private fun drawFullBodyChibi(
        canvas: Canvas,
        u: Float,
        headTilt: Float,
        earBob: Float,
        tailWag: Float,
    ) {
        val animal = state.animal
        val p = palette(animal)
        val outlineCol = outlineColorFor(animal, p)
        val outlineW = dp(1.45f)

        // 1. Wagging tail (or duck tail / frog hind legs) behind the body
        drawTail(canvas, animal, p, outlineCol, outlineW, u, tailWag)

        // 2. Plump seated chibi torso
        drawTorso(canvas, animal, p, outlineCol, outlineW, u)

        // 3. Seated bottom feet (or dangling & swinging legs when isDragging == true!)
        drawFeet(canvas, animal, p, outlineCol, outlineW, u)

        // 4. Cute pastel scarf / collar accent around the neck (+ circle member-count pill)
        drawScarfAndCirclePill(canvas, u)

        // 5. Resting front paws (fallback vector chibi)
        val isWaving = false
        drawFrontPaws(canvas, animal, p, outlineCol, outlineW, u, drawRightPaw = !isWaving)

        // 6. Oversized expressive chibi head
        canvas.save()
        canvas.translate(0f, -0.26f * u)
        canvas.rotate(headTilt, 0f, 0.45f * u)
        drawChibiHead(canvas, animal, p, outlineCol, outlineW, u, earBob)
        canvas.restore()

        // 7. Raised waving paw with pink pad in front of cheek during WAVE_PAW
        if (isWaving) {
            drawWavingRightPaw(canvas, animal, p, outlineCol, outlineW, u)
        }
    }

    private fun drawTail(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
        tailWag: Float,
    ) {
        val out = stroke(outlineCol, outlineW)
        when (animal) {
            "cat" -> {
                canvas.save()
                canvas.translate(0.36f * u, 0.78f * u)
                canvas.rotate(tailWag * 0.85f)
                tmpPath.reset()
                tmpPath.moveTo(0f, 0f)
                tmpPath.cubicTo(0.38f * u, -0.02f * u, 0.48f * u, -0.34f * u, 0.30f * u, -0.48f * u)
                canvas.drawPath(tmpPath, stroke(outlineCol, 0.21f * u))
                canvas.drawPath(tmpPath, stroke(p.fur, 0.14f * u))
                canvas.restore()
            }

            "fox" -> {
                canvas.save()
                canvas.translate(0.30f * u, 0.82f * u)
                canvas.rotate(-12f + tailWag * 0.75f)
                oval(canvas, 0.30f * u, -0.10f * u, 0.34f * u, 0.19f * u, fill(p.fur))
                // Fluffy cream tip
                oval(canvas, 0.48f * u, -0.14f * u, 0.16f * u, 0.13f * u, fill(p.muzzle))
                oval(canvas, 0.30f * u, -0.10f * u, 0.34f * u, 0.19f * u, out)
                canvas.restore()
            }

            "shiba" -> {
                canvas.save()
                canvas.translate(0.34f * u, 0.74f * u)
                canvas.rotate(tailWag * 0.7f)
                canvas.drawCircle(0.18f * u, -0.12f * u, 0.19f * u, fill(p.fur))
                canvas.drawCircle(0.18f * u, -0.12f * u, 0.19f * u, out)
                canvas.drawCircle(0.20f * u, -0.12f * u, 0.09f * u, fill(p.muzzle))
                canvas.restore()
            }

            "duck" -> {
                // Cute upturned duck tail feathers
                canvas.save()
                canvas.translate(0.38f * u, 0.78f * u)
                canvas.rotate(tailWag * 0.65f)
                triangle(
                    canvas,
                    -0.06f * u, 0.08f * u,
                    0.26f * u, -0.12f * u,
                    0.02f * u, -0.16f * u,
                    softFill(p.fur),
                )
                canvas.drawLine(-0.02f * u, 0.05f * u, 0.22f * u, -0.10f * u, out)
                canvas.restore()
            }

            "frog" -> {
                // Cute tucked frog hind legs peeking out on both sides
                val wiggle = tailWag * 0.25f
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.translate(s * 0.42f * u, 0.80f * u)
                    canvas.rotate(s * (-18f + wiggle))
                    oval(canvas, 0f, 0f, 0.17f * u, 0.14f * u, fill(p.fur))
                    oval(canvas, 0f, 0f, 0.17f * u, 0.14f * u, out)
                    canvas.restore()
                }
            }

            "panda" -> {
                canvas.save()
                canvas.translate(0.38f * u, 0.80f * u)
                canvas.rotate(tailWag * 0.6f)
                canvas.drawCircle(0.10f * u, -0.02f * u, 0.14f * u, fill(p.dark))
                canvas.restore()
            }

            "bear" -> {
                canvas.save()
                canvas.translate(0.38f * u, 0.80f * u)
                canvas.rotate(tailWag * 0.6f)
                canvas.drawCircle(0.10f * u, -0.02f * u, 0.14f * u, fill(p.fur))
                canvas.drawCircle(0.10f * u, -0.02f * u, 0.14f * u, out)
                canvas.restore()
            }

            else -> { // bunny cotton-ball puff tail
                canvas.save()
                canvas.translate(0.38f * u, 0.80f * u)
                canvas.rotate(tailWag * 0.6f)
                canvas.drawCircle(0.12f * u, -0.02f * u, 0.16f * u, fill(Color.WHITE))
                canvas.drawCircle(0.12f * u, -0.02f * u, 0.16f * u, out)
                canvas.restore()
            }
        }
    }

    private fun drawTorso(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
    ) {
        val bodyY = 0.69f * u
        val rx = 0.46f * u
        val ry = 0.37f * u

        // Plump seated chibi body
        oval(canvas, 0f, bodyY, rx, ry, fill(p.fur))

        // Cute soft belly patch (or panda shoulder band)
        if (animal == "panda") {
            // Classic panda dark shoulder band across upper chest
            tmpRect.set(-rx * 0.92f, bodyY - ry * 0.85f, rx * 0.92f, bodyY + ry * 0.15f)
            canvas.drawRoundRect(tmpRect, 0.18f * u, 0.18f * u, fill(p.dark))
            // Re-draw lower white tummy nicely
            oval(canvas, 0f, bodyY + 0.10f * u, 0.34f * u, 0.24f * u, fill(p.fur))
        } else {
            val bellyColor = when (animal) {
                "duck" -> 0xFFFFF2BD.toInt()
                "frog" -> p.muzzle
                "bunny" -> 0xFFFFF0F4.toInt()
                else -> p.muzzle
            }
            oval(canvas, 0f, bodyY + 0.06f * u, 0.29f * u, 0.24f * u, fill(bellyColor))
        }

        // Torso outline
        oval(canvas, 0f, bodyY, rx, ry, stroke(outlineCol, outlineW))
    }

    private fun drawFeet(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
    ) {
        val out = stroke(outlineCol, outlineW)
        val twoPi = (2 * PI).toFloat()
        val footColor = when (animal) {
            "duck" -> p.inner // orange duck feet
            "panda" -> p.dark
            else -> p.fur
        }
        val footOutline = if (animal == "duck") stroke(darken(p.inner, 0.78f), outlineW) else out
        val padColor = when (animal) {
            "duck" -> darken(p.inner, 0.9f)
            "frog" -> p.dark
            "panda" -> 0xFF6B6675.toInt()
            else -> pawPadPink
        }

        if (isDragging) {
            // Dangling & gently swinging little legs while dragged!
            val swing = sin(loopT * twoPi * 3f) * 22f
            for (s in floatArrayOf(-1f, 1f)) {
                val angle = s * 10f + (if (s < 0f) swing else -swing * 0.85f)
                canvas.save()
                canvas.translate(s * 0.21f * u, 0.94f * u)
                canvas.rotate(angle)
                // Little dangling leg + foot
                oval(canvas, 0f, 0.15f * u, 0.12f * u, 0.18f * u, fill(footColor))
                oval(canvas, 0f, 0.15f * u, 0.12f * u, 0.18f * u, footOutline)
                // Tiny sole pad peeking at bottom
                if (animal != "duck" && animal != "frog") {
                    canvas.drawCircle(0f, 0.21f * u, 0.055f * u, fill(padColor))
                }
                canvas.restore()
            }
        } else {
            // Cozy seated bottom feet tucked forward
            val hopKick = if (activeGesture == IdleGesture.HAPPY_HOP && tapElapsedMs < 0f) {
                abs(sin(gestureT * twoPi)) * 0.06f * u
            } else {
                0f
            }
            for (s in floatArrayOf(-1f, 1f)) {
                canvas.save()
                canvas.translate(s * 0.26f * u, 0.98f * u + hopKick)
                canvas.rotate(s * -14f)
                oval(canvas, 0f, 0f, 0.16f * u, 0.115f * u, fill(footColor))
                oval(canvas, 0f, 0f, 0.16f * u, 0.115f * u, footOutline)
                if (animal != "duck" && animal != "frog") {
                    // Cute pink paw pad on seated sole
                    canvas.drawCircle(0f, 0.01f * u, 0.055f * u, fill(padColor))
                    canvas.drawCircle(-0.055f * u, -0.04f * u, 0.022f * u, fill(padColor))
                    canvas.drawCircle(0f, -0.055f * u, 0.022f * u, fill(padColor))
                    canvas.drawCircle(0.055f * u, -0.04f * u, 0.022f * u, fill(padColor))
                }
                canvas.restore()
            }
        }
    }

    private fun drawScarfAndCirclePill(canvas: Canvas, u: Float) {
        val isSos = state.reaction == "sos"
        val baseColor = when {
            isSos -> {
                val pulse = 0.5f + 0.5f * sin(loopT * (2 * PI).toFloat() * 2f)
                blend(ringColor(), sosRed, pulse)
            }
            state.isCircle -> circleAccentMint
            else -> partnerAccent
        }
        val tailColor = when {
            isSos -> darken(baseColor, 0.92f)
            state.isCircle -> circleAccentSky
            else -> blend(partnerAccent, Color.WHITE, 0.25f)
        }
        val scarfBorder = darken(baseColor, 0.78f)
        val sw = dp(1.1f)

        // Draped scarf tail on the left-front side
        canvas.save()
        canvas.translate(-0.22f * u, 0.45f * u)
        canvas.rotate(12f + sin(loopT * (2 * PI).toFloat()) * 3f)
        tmpRect.set(-0.10f * u, 0f, 0.10f * u, 0.30f * u)
        canvas.drawRoundRect(tmpRect, 0.07f * u, 0.07f * u, fill(tailColor))
        canvas.drawRoundRect(tmpRect, 0.07f * u, 0.07f * u, stroke(scarfBorder, sw))
        canvas.restore()

        // Main cozy pastel scarf wrap around the neck
        tmpRect.set(-0.42f * u, 0.33f * u, 0.42f * u, 0.50f * u)
        canvas.drawRoundRect(tmpRect, 0.10f * u, 0.10f * u, fill(baseColor))
        canvas.drawRoundRect(tmpRect, 0.10f * u, 0.10f * u, stroke(scarfBorder, sw))

        // Tiny soft highlight/charm at the collar center
        canvas.drawCircle(0f, 0.42f * u, 0.045f * u, fill(0xFFFFF7D6.toInt()))

        // Tiny circular member-count pill when Friend Circle has > 1 member
        val count = state.memberCount
        if (state.isCircle && count != null && count > 1) {
            val px = 0.52f * u
            val py = 0.43f * u
            val pr = dp(8.2f)
            canvas.drawCircle(px, py, pr, fill(0xFF4CC9A4.toInt()))
            canvas.drawCircle(px, py, pr, stroke(Color.WHITE, dp(1.4f)))
            drawCenteredText(
                canvas,
                if (count > 9) "9+" else count.toString(),
                px,
                py,
                sp(8.8f),
                Color.WHITE,
            )
        }
    }

    private fun drawFrontPaws(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
        drawRightPaw: Boolean,
    ) {
        val pawColor = if (animal == "panda") p.dark else p.fur
        val pawOutline = stroke(outlineCol, outlineW)
        val pawRx = if (animal == "duck") 0.15f * u else 0.135f * u
        val pawRy = if (animal == "duck") 0.19f * u else 0.115f * u
        val twoPi = (2 * PI).toFloat()

        // Left front paw (or little duck wing)
        canvas.save()
        if (isDragging) {
            // Raised slightly in a cute "being carried!" pose
            canvas.translate(-0.44f * u, 0.52f * u)
            canvas.rotate(-28f + sin(loopT * twoPi * 2f) * 8f)
        } else {
            canvas.translate(-0.37f * u, 0.67f * u)
            canvas.rotate(18f + sin(loopT * twoPi) * 3f)
        }
        oval(canvas, 0f, 0f, pawRx, pawRy, fill(pawColor))
        oval(canvas, 0f, 0f, pawRx, pawRy, pawOutline)
        canvas.restore()

        if (drawRightPaw) {
            canvas.save()
            if (isDragging) {
                canvas.translate(0.44f * u, 0.52f * u)
                canvas.rotate(28f - sin(loopT * twoPi * 2f) * 8f)
            } else {
                canvas.translate(0.37f * u, 0.67f * u)
                canvas.rotate(-18f - sin(loopT * twoPi) * 3f)
            }
            oval(canvas, 0f, 0f, pawRx, pawRy, fill(pawColor))
            oval(canvas, 0f, 0f, pawRx, pawRy, pawOutline)
            canvas.restore()
        }
    }

    private fun drawWavingRightPaw(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
    ) {
        val pawColor = if (animal == "panda") p.dark else p.fur
        val pawOutline = stroke(outlineCol, outlineW)
        val pawRx = if (animal == "duck") 0.15f * u else 0.135f * u
        val pawRy = if (animal == "duck") 0.19f * u else 0.115f * u
        val twoPi = (2 * PI).toFloat()
        val g = gestureT.coerceIn(0f, 1f)
        val env = sin(g * PI.toFloat())
        val waveAngle = -35f + 28f * sin(g * twoPi * 3f)
        canvas.save()
        canvas.translate(0.56f * u, 0.34f * u - dp(5f) * env)
        canvas.rotate(waveAngle)
        oval(canvas, 0f, 0f, pawRx * 1.15f, pawRy * 1.1f, fill(pawColor))
        oval(canvas, 0f, 0f, pawRx * 1.15f, pawRy * 1.1f, pawOutline)
        if (animal != "duck") {
            canvas.drawCircle(0f, 0.01f * u, 0.055f * u, fill(pawPadPink))
        }
        canvas.restore()
    }

    /** Draws the oversized expressive chibi head centered at (0, 0). */
    private fun drawChibiHead(
        canvas: Canvas,
        animal: String,
        p: Palette,
        outlineCol: Int,
        outlineW: Float,
        u: Float,
        earBob: Float,
    ) {
        val outline = stroke(outlineCol, outlineW)
        val eyes = eyeStyle()
        val headRx = 0.68f * u
        val headRy = 0.60f * u

        when (animal) {
            "cat" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * earBob * 0.7f, s * 0.36f * u, -0.34f * u)
                    triangle(canvas, s * 0.60f * u, -0.14f * u, s * 0.52f * u, -0.84f * u, s * 0.12f * u, -0.46f * u, softFill(p.fur))
                    triangle(canvas, s * 0.60f * u, -0.14f * u, s * 0.52f * u, -0.84f * u, s * 0.12f * u, -0.46f * u, outline)
                    triangle(canvas, s * 0.49f * u, -0.22f * u, s * 0.46f * u, -0.66f * u, s * 0.22f * u, -0.44f * u, softFill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                val stripe = stroke(p.dark, 0.052f * u)
                canvas.drawLine(0f, -0.52f * u, 0f, -0.35f * u, stripe)
                canvas.drawLine(-0.15f * u, -0.49f * u, -0.13f * u, -0.38f * u, stripe)
                canvas.drawLine(0.15f * u, -0.49f * u, 0.13f * u, -0.38f * u, stripe)
                drawBlush(canvas, u, 0.44f, 0.22f)
                drawEyePair(canvas, 0.26f * u, 0.02f * u, 0.095f * u, eyes, onDark = false)
                oval(canvas, 0f, 0.18f * u, 0.065f * u, 0.045f * u, fill(0xFFFF8FA3.toInt()))
                drawMouth(canvas, 0f, 0.23f * u, 0.095f * u, eyes)
                val whisker = stroke(0x999C7466.toInt(), 0.026f * u)
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawLine(s * 0.46f * u, 0.16f * u, s * 0.80f * u, 0.10f * u, whisker)
                    canvas.drawLine(s * 0.46f * u, 0.23f * u, s * 0.80f * u, 0.26f * u, whisker)
                }
            }

            "shiba" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * earBob * 0.7f, s * 0.36f * u, -0.34f * u)
                    triangle(canvas, s * 0.62f * u, -0.10f * u, s * 0.52f * u, -0.84f * u, s * 0.12f * u, -0.46f * u, softFill(p.fur))
                    triangle(canvas, s * 0.62f * u, -0.10f * u, s * 0.52f * u, -0.84f * u, s * 0.12f * u, -0.46f * u, outline)
                    triangle(canvas, s * 0.50f * u, -0.20f * u, s * 0.47f * u, -0.65f * u, s * 0.22f * u, -0.44f * u, softFill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                canvas.save()
                tmpPath.reset()
                tmpRect.set(-headRx, 0.04f * u - headRy, headRx, 0.04f * u + headRy)
                tmpPath.addOval(tmpRect, Path.Direction.CW)
                canvas.clipPath(tmpPath)
                oval(canvas, 0f, 0.40f * u, 0.50f * u, 0.34f * u, fill(p.muzzle))
                oval(canvas, -0.32f * u, 0.26f * u, 0.29f * u, 0.22f * u, fill(p.muzzle))
                oval(canvas, 0.32f * u, 0.26f * u, 0.29f * u, 0.22f * u, fill(p.muzzle))
                canvas.restore()
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                // Signature shiba eyebrow dots
                oval(canvas, -0.25f * u, -0.15f * u, 0.068f * u, 0.044f * u, fill(p.muzzle))
                oval(canvas, 0.25f * u, -0.15f * u, 0.068f * u, 0.044f * u, fill(p.muzzle))
                drawBlush(canvas, u, 0.45f, 0.20f)
                drawEyePair(canvas, 0.25f * u, 0.01f * u, 0.095f * u, eyes, onDark = false)
                oval(canvas, 0f, 0.19f * u, 0.075f * u, 0.052f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.26f * u, 0.095f * u, eyes)
            }

            "bear" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * earBob * 0.5f, s * 0.44f * u, -0.34f * u)
                    canvas.drawCircle(s * 0.48f * u, -0.40f * u, 0.22f * u, fill(p.fur))
                    canvas.drawCircle(s * 0.48f * u, -0.40f * u, 0.22f * u, outline)
                    canvas.drawCircle(s * 0.48f * u, -0.40f * u, 0.12f * u, fill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                oval(canvas, 0f, 0.24f * u, 0.27f * u, 0.20f * u, fill(p.muzzle))
                drawBlush(canvas, u, 0.45f, 0.19f)
                drawEyePair(canvas, 0.27f * u, -0.01f * u, 0.095f * u, eyes, onDark = false)
                oval(canvas, 0f, 0.17f * u, 0.08f * u, 0.058f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.25f * u, 0.085f * u, eyes)
            }

            "duck" -> {
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                // Bouncy top feather tuft
                canvas.save()
                canvas.rotate(earBob * 1.1f, 0f, -0.54f * u)
                val tuft = stroke(p.dark, 0.068f * u)
                tmpPath.reset()
                tmpPath.moveTo(0f, -0.54f * u)
                tmpPath.quadTo(-0.05f * u, -0.76f * u, 0.13f * u, -0.80f * u)
                tmpPath.moveTo(0f, -0.54f * u)
                tmpPath.quadTo(0.15f * u, -0.64f * u, 0.24f * u, -0.59f * u)
                canvas.drawPath(tmpPath, tuft)
                canvas.restore()
                drawBlush(canvas, u, 0.45f, 0.14f)
                drawEyePair(canvas, 0.27f * u, -0.04f * u, 0.095f * u, eyes, onDark = false)
                val open = eyes == EyeStyle.HAPPY || eyes == EyeStyle.EXCITED || eyes == EyeStyle.WORRIED
                if (open) {
                    oval(canvas, 0f, 0.25f * u, 0.20f * u, 0.11f * u, fill(0xFFFF7A93.toInt()))
                    oval(canvas, 0f, 0.16f * u, 0.29f * u, 0.105f * u, fill(p.inner))
                    oval(canvas, 0f, 0.33f * u, 0.21f * u, 0.075f * u, fill(darken(p.inner, 0.9f)))
                } else {
                    oval(canvas, 0f, 0.21f * u, 0.29f * u, 0.135f * u, fill(p.inner))
                    canvas.drawLine(-0.20f * u, 0.21f * u, 0.20f * u, 0.21f * u, stroke(darken(p.inner, 0.78f), 0.025f * u))
                    oval(canvas, -0.07f * u, 0.16f * u, 0.026f * u, 0.016f * u, fill(darken(p.inner, 0.72f)))
                    oval(canvas, 0.07f * u, 0.16f * u, 0.026f * u, 0.016f * u, fill(darken(p.inner, 0.72f)))
                }
            }

            "frog" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawCircle(s * 0.36f * u, -0.32f * u, 0.26f * u, fill(p.fur))
                    canvas.drawCircle(s * 0.36f * u, -0.32f * u, 0.26f * u, outline)
                }
                oval(canvas, 0f, 0.10f * u, 0.74f * u, 0.52f * u, fill(p.fur))
                oval(canvas, 0f, 0.10f * u, 0.74f * u, 0.52f * u, outline)
                // Smoothly blend eye bumps into head
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.drawCircle(s * 0.36f * u, -0.26f * u, 0.22f * u, fill(p.fur))
                    canvas.drawCircle(s * 0.36f * u, -0.32f * u, 0.18f * u, fill(Color.WHITE))
                }
                drawEyePair(canvas, 0.36f * u, -0.31f * u, 0.10f * u, eyes, onDark = false)
                drawBlush(canvas, u, 0.52f, 0.22f)
                canvas.drawCircle(-0.07f * u, 0.03f * u, 0.024f * u, fill(p.dark))
                canvas.drawCircle(0.07f * u, 0.03f * u, 0.024f * u, fill(p.dark))
                if (eyes == EyeStyle.HAPPY || eyes == EyeStyle.EXCITED) {
                    tmpRect.set(-0.25f * u, 0.06f * u, 0.25f * u, 0.38f * u)
                    canvas.drawArc(tmpRect, 0f, 180f, true, fill(0xFFFF7A93.toInt()))
                } else {
                    tmpPath.reset()
                    tmpPath.moveTo(-0.31f * u, 0.18f * u)
                    tmpPath.quadTo(0f, 0.38f * u, 0.31f * u, 0.18f * u)
                    canvas.drawPath(tmpPath, stroke(p.dark, 0.044f * u))
                }
            }

            "fox" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * earBob * 0.8f, s * 0.36f * u, -0.34f * u)
                    triangle(canvas, s * 0.64f * u, -0.08f * u, s * 0.54f * u, -0.92f * u, s * 0.10f * u, -0.44f * u, softFill(p.fur))
                    triangle(canvas, s * 0.54f * u, -0.92f * u, s * 0.57f * u, -0.62f * u, s * 0.37f * u, -0.74f * u, softFill(p.dark))
                    triangle(canvas, s * 0.64f * u, -0.08f * u, s * 0.54f * u, -0.92f * u, s * 0.10f * u, -0.44f * u, outline)
                    triangle(canvas, s * 0.51f * u, -0.18f * u, s * 0.49f * u, -0.58f * u, s * 0.22f * u, -0.42f * u, softFill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                canvas.save()
                tmpPath.reset()
                tmpRect.set(-headRx, 0.04f * u - headRy, headRx, 0.04f * u + headRy)
                tmpPath.addOval(tmpRect, Path.Direction.CW)
                canvas.clipPath(tmpPath)
                oval(canvas, -0.28f * u, 0.40f * u, 0.37f * u, 0.32f * u, fill(p.muzzle))
                oval(canvas, 0.28f * u, 0.40f * u, 0.37f * u, 0.32f * u, fill(p.muzzle))
                canvas.restore()
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                drawBlush(canvas, u, 0.45f, 0.19f)
                drawEyePair(canvas, 0.26f * u, -0.01f * u, 0.095f * u, eyes, onDark = false)
                oval(canvas, 0f, 0.20f * u, 0.075f * u, 0.052f * u, fill(inkColor))
                drawMouth(canvas, 0f, 0.27f * u, 0.085f * u, eyes)
            }

            "panda" -> {
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * earBob * 0.5f, s * 0.44f * u, -0.34f * u)
                    canvas.drawCircle(s * 0.48f * u, -0.40f * u, 0.22f * u, fill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.04f * u, headRx, headRy, fill(p.fur))
                oval(canvas, 0f, 0.04f * u, headRx, headRy, outline)
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * 24f, s * 0.27f * u, 0.02f * u)
                    oval(canvas, s * 0.27f * u, 0.02f * u, 0.15f * u, 0.19f * u, fill(p.inner))
                    canvas.restore()
                }
                drawBlush(canvas, u, 0.46f, 0.24f)
                drawEyePair(canvas, 0.27f * u, 0.01f * u, 0.085f * u, eyes, onDark = true)
                oval(canvas, 0f, 0.19f * u, 0.075f * u, 0.052f * u, fill(p.inner))
                drawMouth(canvas, 0f, 0.26f * u, 0.085f * u, eyes)
            }

            else -> { // bunny
                for (s in floatArrayOf(-1f, 1f)) {
                    canvas.save()
                    canvas.rotate(s * (11f + earBob), s * 0.24f * u, -0.40f * u)
                    oval(canvas, s * 0.24f * u, -0.68f * u, 0.165f * u, 0.39f * u, fill(p.fur))
                    oval(canvas, s * 0.24f * u, -0.68f * u, 0.165f * u, 0.39f * u, outline)
                    oval(canvas, s * 0.24f * u, -0.65f * u, 0.085f * u, 0.28f * u, fill(p.inner))
                    canvas.restore()
                }
                oval(canvas, 0f, 0.05f * u, headRx * 0.98f, headRy * 0.98f, fill(p.fur))
                oval(canvas, 0f, 0.05f * u, headRx * 0.98f, headRy * 0.98f, outline)
                drawBlush(canvas, u, 0.42f, 0.22f)
                drawEyePair(canvas, 0.25f * u, 0.03f * u, 0.095f * u, eyes, onDark = false)
                oval(canvas, 0f, 0.19f * u, 0.06f * u, 0.044f * u, fill(0xFFFF8FA3.toInt()))
                drawMouth(canvas, 0f, 0.24f * u, 0.085f * u, eyes)
            }
        }
    }

    private fun drawBlush(canvas: Canvas, u: Float, x: Float, y: Float) {
        val paint = fill(blushColor)
        oval(canvas, -x * u, y * u, 0.145f * u, 0.082f * u, paint)
        oval(canvas, x * u, y * u, 0.145f * u, 0.082f * u, paint)
    }

    private fun drawEyePair(canvas: Canvas, dx: Float, y: Float, e: Float, style: EyeStyle, onDark: Boolean) {
        drawEye(canvas, -dx, y, e, style, isLeft = true, onDark = onDark)
        drawEye(canvas, dx, y, e, style, isLeft = false, onDark = onDark)
    }

    private fun drawEye(canvas: Canvas, x: Float, y: Float, e: Float, style: EyeStyle, isLeft: Boolean, onDark: Boolean) {
        val ink = if (onDark) Color.WHITE else inkColor
        val line = stroke(ink, e * 0.50f)
        when (style) {
            EyeStyle.NORMAL, EyeStyle.WORRIED -> {
                val gazeX = 0f
                if (onDark) {
                    canvas.drawCircle(x, y, e, fill(Color.WHITE))
                    canvas.drawCircle(x + gazeX * 0.65f, y + e * 0.08f, e * 0.62f, fill(inkColor))
                    // Glossy double highlights
                    canvas.drawCircle(x + gazeX * 0.75f - e * 0.22f, y - e * 0.22f, e * 0.28f, fill(Color.WHITE))
                    canvas.drawCircle(x + gazeX * 0.55f + e * 0.22f, y + e * 0.24f, e * 0.14f, fill(Color.WHITE))
                } else {
                    canvas.drawCircle(x + gazeX * 0.45f, y, e, fill(inkColor))
                    // Glossy double highlights
                    canvas.drawCircle(x + gazeX * 0.78f - e * 0.28f, y - e * 0.32f, e * 0.38f, fill(Color.WHITE))
                    canvas.drawCircle(x + gazeX * 0.55f + e * 0.28f, y + e * 0.28f, e * 0.18f, fill(Color.WHITE))
                }
                if (style == EyeStyle.WORRIED) {
                    val s = if (isLeft) 1f else -1f
                    canvas.drawLine(x - s * e, y - e * 1.55f, x + s * e * 0.9f, y - e * 2.15f, stroke(ink, e * 0.38f))
                }
            }

            EyeStyle.HAPPY -> {
                tmpPath.reset()
                tmpPath.moveTo(x - e, y + e * 0.28f)
                tmpPath.quadTo(x, y - e * 1.05f, x + e, y + e * 0.28f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.CLOSED -> {
                tmpPath.reset()
                tmpPath.moveTo(x - e, y - e * 0.1f)
                tmpPath.quadTo(x, y + e * 0.85f, x + e, y - e * 0.1f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.BLINK -> canvas.drawLine(x - e, y, x + e, y, line)

            EyeStyle.EXCITED -> {
                val s = if (isLeft) 1f else -1f
                tmpPath.reset()
                tmpPath.moveTo(x - s * e * 0.78f, y - e * 0.78f)
                tmpPath.lineTo(x + s * e * 0.68f, y)
                tmpPath.lineTo(x - s * e * 0.78f, y + e * 0.78f)
                canvas.drawPath(tmpPath, line)
            }

            EyeStyle.TIRED -> {
                tmpRect.set(x - e, y - e, x + e, y + e)
                canvas.drawArc(tmpRect, 0f, 180f, true, fill(if (onDark) Color.WHITE else inkColor))
                canvas.drawLine(x - e * 1.08f, y, x + e * 1.08f, y, stroke(ink, e * 0.38f))
            }
        }
    }

    private fun drawMouth(canvas: Canvas, x: Float, y: Float, w: Float, eyes: EyeStyle) {
        when (eyes) {
            EyeStyle.HAPPY, EyeStyle.EXCITED -> {
                tmpRect.set(x - w * 0.8f, y - w * 0.45f, x + w * 0.8f, y + w * 1.0f)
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

    // ---------------------------------------------------------------- sleeping pillow, emotion FX & idle activities

    private fun drawSleepingPillow(canvas: Canvas, cx: Float, baseY: Float, isPartnerSleep: Boolean) {
        val cw = if (isPartnerSleep) mascotSize * 0.58f else mascotSize * 0.50f
        val ch = if (isPartnerSleep) dp(12.5f) else dp(10f)
        val py = baseY - dp(1.5f)
        val fillCol = if (isPartnerSleep) 0xFFE6E0FF.toInt() else 0xFFFFE7F0.toInt()
        val strokeCol = if (isPartnerSleep) 0xFFB0A4E8.toInt() else 0xFFFFB2C8.toInt()
        // Plush tufted pastel bed pillow
        oval(canvas, cx, py, cw, ch, fill(fillCol))
        oval(canvas, cx, py, cw, ch, stroke(strokeCol, dp(1.4f)))
        oval(canvas, cx - cw * 0.24f, py - dp(2.8f), cw * 0.34f, ch * 0.34f, fill(0x66FFFFFF))
        if (isPartnerSleep) {
            // Subtle pastel moon emblem tucked on pillow corner
            textPaint.textSize = sp(8.5f)
            textPaint.color = 0xFF9F90DF.toInt()
            textPaint.alpha = 200
            canvas.drawText("☽", cx - cw * 0.68f, py + dp(3f), textPaint)
            textPaint.alpha = 255
        }
    }

    private fun drawEmotionEffects(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        baseY: Float,
        u: Float,
        pose: MascotPose,
    ) {
        val twoPi = (2 * PI).toFloat()
        if (isDragging || state.reaction == "sos") {
            // Crisp startled pop marks (!) above head
            val pulse = 0.65f + 0.35f * abs(sin(loopT * twoPi * 4f))
            val markCol = if (state.reaction == "sos") sosRed else 0xFFFF8C42.toInt()
            textPaint.textSize = sp(12.5f)
            textPaint.color = markCol
            textPaint.alpha = (pulse * 255).roundToInt().coerceIn(0, 255)
            canvas.drawText("!", cx + u * 0.85f, cy - u * 0.72f, textPaint)
            textPaint.alpha = 255
            return
        }

        when (pose) {
            MascotPose.LOVE -> {
                for (i in 0..1) {
                    val p = (loopT * 1.4f + i * 0.5f) % 1f
                    val hx = cx + (if (i == 0) -0.78f else 0.78f) * u + sin(p * twoPi) * dp(3f)
                    val hy = cy - u * 0.48f - p * dp(18f)
                    val alpha = (sin(p * PI.toFloat()) * 235).roundToInt().coerceIn(0, 255)
                    drawHeart(canvas, hx, hy, dp(if (i == 0) 9.5f else 7.5f), fill(0xFFFF76A4.toInt()).apply { this.alpha = alpha })
                }
            }
            MascotPose.SAD -> {
                // Cute glistening falling teardrop + tiny moody cloud puff
                val p = (loopT * 1.3f) % 1f
                val dropX = cx + u * 0.78f
                val dropY = cy - u * 0.52f + p * dp(15f)
                val alpha = ((1f - p * p) * 230).roundToInt().coerceIn(0, 255)
                tmpPath.reset()
                tmpPath.moveTo(dropX, dropY - dp(3.5f))
                tmpPath.quadTo(dropX + dp(3.2f), dropY + dp(1.5f), dropX, dropY + dp(3.6f))
                tmpPath.quadTo(dropX - dp(3.2f), dropY + dp(1.5f), dropX, dropY - dp(3.5f))
                tmpPath.close()
                canvas.drawPath(tmpPath, fill(0xFF7EC8F8.toInt()).apply { this.alpha = alpha })
            }
            MascotPose.ANGRY -> {
                // Classic pulsing anime anger mark (💢) + tiny rising steam puffs!
                val pulse = 1f + 0.14f * sin(loopT * twoPi * 4f)
                val ax = cx + u * 0.78f
                val ay = cy - u * 0.75f
                canvas.save()
                canvas.translate(ax, ay)
                canvas.scale(pulse, pulse)
                val angStroke = stroke(0xFFFF5A70.toInt(), dp(1.8f))
                val r = dp(4.2f)
                tmpRect.set(-r * 1.4f, -r * 1.4f, -dp(0.8f), -dp(0.8f))
                canvas.drawArc(tmpRect, 10f, 70f, false, angStroke)
                tmpRect.set(dp(0.8f), -r * 1.4f, r * 1.4f, -dp(0.8f))
                canvas.drawArc(tmpRect, 100f, 70f, false, angStroke)
                tmpRect.set(dp(0.8f), dp(0.8f), r * 1.4f, r * 1.4f)
                canvas.drawArc(tmpRect, 190f, 70f, false, angStroke)
                tmpRect.set(-r * 1.4f, dp(0.8f), -dp(0.8f), r * 1.4f)
                canvas.drawArc(tmpRect, 280f, 70f, false, angStroke)
                canvas.restore()

                // Tiny white angry steam puff rising on left
                val spP = (loopT * 2f) % 1f
                val spAlpha = ((1f - spP) * 200).roundToInt().coerceIn(0, 255)
                canvas.drawCircle(cx - u * 0.72f, cy - u * 0.65f - spP * dp(11f), dp(3.2f) * (1f - spP * 0.4f), fill(Color.WHITE).apply { alpha = spAlpha })
            }
            MascotPose.SHY -> {
                val p = (loopT * 1.8f) % 1f
                val alpha = (sin(p * PI.toFloat()) * 230).roundToInt().coerceIn(0, 255)
                textPaint.textSize = sp(10.5f)
                textPaint.color = 0xFFFF8EB6.toInt()
                textPaint.alpha = alpha
                canvas.drawText("✦", cx + u * 0.80f, cy - u * 0.56f - p * dp(5f), textPaint)
                canvas.drawText("✦", cx - u * 0.82f, cy - u * 0.42f - p * dp(4f), textPaint)
                textPaint.alpha = 255
            }
            else -> Unit
        }
    }

    private fun drawIdleActivityFront(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        baseY: Float,
        u: Float,
    ) {
        val g = gestureT.coerceIn(0f, 1f)
        val env = sin(g * PI.toFloat())
        val alpha = (env * 255f).roundToInt().coerceIn(0, 255)
        val twoPi = (2 * PI).toFloat()

        when (activeGesture) {
            IdleGesture.SIP_BOBA -> {
                // Cute pastel boba cup with straw & tapioca pearls lifted up to mouth!
                val cupX = cx + dp(14f)
                val cupY = cy + mascotSize * 0.14f - dp(4f) * env
                val cupW = dp(12.5f)
                val cupH = dp(15.5f)
                canvas.save()
                canvas.translate(cupX, cupY)
                canvas.rotate(-12f * env)
                // Straw
                canvas.drawLine(dp(1f), -cupH / 2f, dp(3f), -cupH / 2f - dp(6.5f), stroke(0xFFFF8FAB.toInt(), dp(2.2f)).apply { this.alpha = alpha })
                // Cup body
                tmpRect.set(-cupW / 2f, -cupH / 2f, cupW / 2f, cupH / 2f)
                canvas.drawRoundRect(tmpRect, dp(3.5f), dp(3.5f), fill(0xFFFFF3DD.toInt()).apply { this.alpha = alpha })
                // Milk tea fill
                tmpRect2.set(-cupW / 2f + dp(1.3f), -cupH * 0.18f, cupW / 2f - dp(1.3f), cupH / 2f - dp(1.3f))
                canvas.drawRoundRect(tmpRect2, dp(2.5f), dp(2.5f), fill(0xFFF3C892.toInt()).apply { this.alpha = alpha })
                // Tiny boba pearls at bottom
                val pearlPaint = fill(0xFF4A3638.toInt()).apply { this.alpha = alpha }
                canvas.drawCircle(-dp(2.6f), cupH * 0.28f, dp(1.4f), pearlPaint)
                canvas.drawCircle(dp(0.4f), cupH * 0.30f, dp(1.4f), pearlPaint)
                canvas.drawCircle(dp(3.0f), cupH * 0.26f, dp(1.4f), pearlPaint)
                // Cup outline + lid
                canvas.drawRoundRect(tmpRect, dp(3.5f), dp(3.5f), stroke(inkColor, dp(1.2f)).apply { this.alpha = alpha })
                canvas.restore()
                if (g > 0.65f) {
                    textPaint.textSize = sp(11f)
                    textPaint.color = 0xFFFFB84D.toInt()
                    textPaint.alpha = alpha
                    canvas.drawText("✦", cx - u * 0.74f, cy - u * 0.72f - (g - 0.65f) * dp(12f), textPaint)
                    textPaint.alpha = 255
                }
            }

            IdleGesture.EAT_SNACK -> {
                // Cute pastel frosted cookie / snack with tiny flying crumbs!
                val chewBob = abs(sin(g * twoPi * 5f)) * dp(2.5f)
                val sx = cx + dp(10f)
                val sy = cy + mascotSize * 0.16f - chewBob
                val r = dp(7.5f) * (1f - g * 0.35f)
                canvas.drawCircle(sx, sy, r, fill(0xFFF4C58D.toInt()).apply { this.alpha = alpha })
                canvas.drawCircle(sx, sy, r * 0.72f, fill(0xFFFFB2C8.toInt()).apply { this.alpha = alpha })
                canvas.drawCircle(sx, sy, r, stroke(inkColor, dp(1.1f)).apply { this.alpha = alpha })
                // Tiny crumbs bouncing away
                val crumbP = (g * 4f) % 1f
                val crumbA = ((1f - crumbP) * alpha).roundToInt().coerceIn(0, 255)
                canvas.drawCircle(sx + dp(6f) + crumbP * dp(6f), sy + crumbP * dp(8f), dp(1.5f), fill(0xFFE5A46C.toInt()).apply { this.alpha = crumbA })
                canvas.drawCircle(sx - dp(5f) - crumbP * dp(4f), sy + dp(2f) + crumbP * dp(7f), dp(1.3f), fill(0xFFFF9EBB.toInt()).apply { this.alpha = crumbA })
            }

            IdleGesture.LISTEN_MUSIC -> {
                // Cute pastel over-ear headphones resting across the top of the pet + floating ♪ ♫ notes!
                val headY = cy - mascotSize * 0.34f
                val bandR = mascotSize * 0.34f
                val bandCol = if (state.isCircle) circleAccentMint else partnerAccent
                tmpRect.set(cx - bandR, headY - bandR * 0.70f, cx + bandR, headY + bandR * 0.90f)
                canvas.drawArc(tmpRect, 195f, 150f, false, stroke(inkColor, dp(4.6f)).apply { this.alpha = alpha })
                canvas.drawArc(tmpRect, 195f, 150f, false, stroke(bandCol, dp(2.8f)).apply { this.alpha = alpha })
                // Soft earcups on left & right
                for (side in floatArrayOf(-1f, 1f)) {
                    val ex = cx + side * bandR * 0.96f
                    val ey = headY + dp(4f)
                    oval(canvas, ex, ey, dp(5.2f), dp(7.6f), fill(bandCol).apply { this.alpha = alpha })
                    oval(canvas, ex, ey, dp(5.2f), dp(7.6f), stroke(inkColor, dp(1.2f)).apply { this.alpha = alpha })
                }
                // Floating pastel music notes
                for (i in 0..1) {
                    val np = (g * 2.2f + i * 0.5f) % 1f
                    val nAlpha = (sin(np * PI.toFloat()) * alpha).roundToInt().coerceIn(0, 255)
                    textPaint.textSize = sp(if (i == 0) 11.5f else 10f)
                    textPaint.color = if (i == 0) 0xFF9F7AEA.toInt() else 0xFFFF7EA6.toInt()
                    textPaint.alpha = nAlpha
                    val nx = cx + (if (i == 0) 0.78f else -0.78f) * u + sin(np * twoPi) * dp(4f)
                    val ny = cy - u * 0.75f - np * dp(18f)
                    canvas.drawText(if (i == 0) "♪" else "♫", nx, ny, textPaint)
                }
                textPaint.alpha = 255
            }

            IdleGesture.CHASE_BUTTERFLY -> {
                // Animated pastel butterfly fluttering in a figure-8 arc around the pet's head!
                val t = g * twoPi
                val bx = cx + sin(t) * u * 0.95f
                val by = cy - u * 0.78f + sin(t * 2f) * dp(7f)
                val flap = 0.45f + 0.55f * abs(sin(g * twoPi * 9f))
                val wingR = dp(4.8f) * flap
                oval(canvas, bx - dp(3.2f), by - dp(1f), wingR, dp(3.8f), fill(0xFFFFB2D8.toInt()).apply { this.alpha = alpha })
                oval(canvas, bx + dp(3.2f), by - dp(1f), wingR, dp(3.8f), fill(0xFFCBB9FF.toInt()).apply { this.alpha = alpha })
                canvas.drawLine(bx, by - dp(3f), bx, by + dp(3f), stroke(inkColor, dp(1.3f)).apply { this.alpha = alpha })
            }

            IdleGesture.JUGGLE_STARS -> {
                // 3 cute pastel stars arcing cleanly in a playful juggle!
                val starColors = intArrayOf(0xFFFFC15E.toInt(), 0xFFFF8FAB.toInt(), 0xFF7FD4FF.toInt())
                for (i in 0..2) {
                    val phase = (g * 2.5f + i / 3f) % 1f
                    val angle = phase * twoPi
                    val sx = cx + cos(angle) * dp(20f)
                    val sy = cy - dp(6f) - abs(sin(angle)) * dp(22f)
                    textPaint.textSize = sp(11f)
                    textPaint.color = starColors[i]
                    textPaint.alpha = alpha
                    canvas.drawText("★", sx, sy, textPaint)
                }
                textPaint.alpha = 255
            }

            IdleGesture.HAPPY_HOP -> {
                val sy = cy - u * 0.96f - dp(10f) * g
                drawHeart(canvas, cx + 0.72f * u, sy, dp(9f), fill(0xFFFF8FAB.toInt()).apply { this.alpha = alpha })
            }

            else -> Unit
        }
    }

    // ---------------------------------------------------------------- partner live action props

    private fun drawPartnerActionBack(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        baseY: Float,
        u: Float,
        action: String,
    ) {
        val twoPi = (2 * PI).toFloat()
        when (action) {
            "sleepy" -> drawSleepingPillow(canvas, cx, baseY, isPartnerSleep = true)

            "idle" -> {
                // Soft pastel chilling cushion underneath the pet
                val cw = mascotSize * 0.46f
                val ch = dp(9f)
                oval(canvas, cx, baseY - dp(1f), cw, ch, fill(0xFFFFE5EE.toInt()))
                oval(canvas, cx, baseY - dp(1f), cw, ch, stroke(0xFFFFA8C5.toInt(), dp(1.3f)))
                oval(canvas, cx - cw * 0.22f, baseY - dp(3f), cw * 0.32f, ch * 0.35f, fill(0x55FFFFFF))
            }

            "walking", "running" -> {
                // Trailing pastel dust puffs behind the crawling/scooting animal
                val speed = if (action == "running") 3f else 1.8f
                for (i in 0..2) {
                    val p = (loopT * speed + i * 0.33f) % 1f
                    val px = cx - mascotSize * 0.28f - p * dp(if (action == "running") 20f else 14f)
                    val py = baseY - dp(4f) - p * dp(6f)
                    val pr = dp(if (action == "running") 4.8f else 3.6f) * (1f - p * 0.55f)
                    val alpha = ((1f - p) * 195).roundToInt().coerceIn(0, 255)
                    canvas.drawCircle(px, py, pr, fill(0xFFF3ECE7.toInt()).apply { this.alpha = alpha })
                    canvas.drawCircle(px, py, pr, stroke(0xFFD9C7BD.toInt(), dp(0.9f)).apply { this.alpha = alpha })
                }
                if (action == "running") {
                    // Quick horizontal motion ticks
                    val dashAlpha = (140 + 90 * abs(sin(loopT * twoPi * 3f))).roundToInt().coerceIn(0, 255)
                    val p = stroke(0xFFFFA97A.toInt(), dp(1.6f)).apply { alpha = dashAlpha }
                    canvas.drawLine(cx - u * 1.18f, cy - dp(4f), cx - u * 0.85f, cy - dp(4f), p)
                    canvas.drawLine(cx - u * 1.28f, cy + dp(6f), cx - u * 0.92f, cy + dp(6f), p)
                }
            }

            "driving" -> {
                // Animated cool sky breeze streaks zooming past behind the cyclist
                for (i in 0..2) {
                    val p = (loopT * 2.4f + i * 0.33f) % 1f
                    val ly = cy - dp(12f) + i * dp(11f)
                    val startX = cx - mascotSize * 0.32f - p * dp(14f)
                    val len = dp(10f + (i % 2) * 4f)
                    val alpha = (sin(p * PI.toFloat()) * 200).roundToInt().coerceIn(0, 255)
                    canvas.drawLine(startX, ly, startX - len, ly, stroke(0xFF8CC8F8.toInt(), dp(1.6f)).apply { this.alpha = alpha })
                }
            }
        }
    }

    private fun drawPartnerActionFront(
        canvas: Canvas,
        cx: Float,
        cy: Float,
        baseY: Float,
        u: Float,
        action: String,
    ) {
        val twoPi = (2 * PI).toFloat()
        when (action) {
            "sleepy" -> {
                // Cozy soft pastel blanket tucked over the rear half of the laying-down sleeping pet!
                val breath = sin(loopT * twoPi * 0.7f)
                val bx1 = cx + dp(1f)
                val bx2 = cx + mascotSize * 0.44f
                val byTop = baseY - dp(24f) + breath * dp(1.2f)
                val byBot = baseY + dp(1.5f)
                tmpPath.reset()
                tmpPath.moveTo(bx1, byTop + dp(4f))
                tmpPath.quadTo((bx1 + bx2) / 2f, byTop - dp(3f), bx2, byTop + dp(6f))
                tmpPath.quadTo(bx2 + dp(2f), byBot, bx2 - dp(6f), byBot)
                tmpPath.lineTo(bx1 - dp(2f), byBot)
                tmpPath.quadTo(bx1 - dp(4f), (byTop + byBot) / 2f, bx1, byTop + dp(4f))
                tmpPath.close()
                canvas.drawPath(tmpPath, fill(0xFFDFD5FF.toInt()))
                canvas.drawPath(tmpPath, stroke(0xFF9E90DF.toInt(), dp(1.3f)))
                // Cute soft folded blanket cuff along the top edge
                canvas.drawLine(bx1 + dp(1f), byTop + dp(5f), bx2 - dp(3f), byTop + dp(7f), stroke(Color.WHITE, dp(2.4f)))

                // Translucent expanding/shrinking anime sleep bubble near the pet's nose!
                val bubR = dp(3.8f) + dp(2.8f) * (0.5f + 0.5f * breath)
                val bubX = cx - mascotSize * 0.28f
                val bubY = baseY - dp(14f)
                canvas.drawCircle(bubX, bubY, bubR, fill(0x70D8EEFF))
                canvas.drawCircle(bubX, bubY, bubR, stroke(0xB89CC7F5.toInt(), dp(1.1f)))
                canvas.drawCircle(bubX - bubR * 0.32f, bubY - bubR * 0.32f, bubR * 0.28f, fill(0xDDFFFFFF.toInt()))
            }

            "working" -> {
                // Cute glowing pastel mini laptop open in front of the studious pet + rhythmic typing paws!
                val lx = cx + dp(6f)
                val ly = baseY - dp(6f)
                val lw = dp(26f)
                val lh = dp(15f)
                // Soft screen glow
                canvas.drawCircle(lx, ly - lh * 0.5f, dp(16f), fill(0x3890D8FF))
                // Laptop lid / screen
                tmpRect.set(lx - lw / 2f, ly - lh, lx + lw / 2f, ly)
                canvas.drawRoundRect(tmpRect, dp(3.2f), dp(3.2f), fill(0xFFEBF7FF.toInt()))
                canvas.drawRoundRect(tmpRect, dp(3.2f), dp(3.2f), stroke(0xFF5D768E.toInt(), dp(1.4f)))
                // Tiny pastel code/doc bars on laptop screen
                val scan = (loopT * 2f) % 1f
                canvas.drawLine(lx - lw * 0.32f, ly - lh * 0.68f, lx + lw * 0.20f, ly - lh * 0.68f, stroke(0xFF7ED9C3.toInt(), dp(1.8f)))
                canvas.drawLine(lx - lw * 0.32f, ly - lh * 0.42f, lx + lw * (0.05f + 0.25f * scan), ly - lh * 0.42f, stroke(0xFFFF9EBB.toInt(), dp(1.8f)))
                // Laptop keyboard base
                tmpRect2.set(lx - lw * 0.60f, ly - dp(1f), lx + lw * 0.60f, ly + dp(3.2f))
                canvas.drawRoundRect(tmpRect2, dp(2f), dp(2f), fill(0xFFCDE6F5.toInt()))
                canvas.drawRoundRect(tmpRect2, dp(2f), dp(2f), stroke(0xFF5D768E.toInt(), dp(1.2f)))
                // Alternating tiny typing paws tapping the keyboard!
                val tapL = abs(sin(loopT * twoPi * 5f)) * dp(2.0f)
                val tapR = abs(cos(loopT * twoPi * 5f)) * dp(2.0f)
                canvas.drawCircle(lx - dp(7f), ly - dp(0.5f) - tapL, dp(3.2f), fill(0xFFFFF2EA.toInt()))
                canvas.drawCircle(lx - dp(7f), ly - dp(0.5f) - tapL, dp(3.2f), stroke(inkColor, dp(1.1f)))
                canvas.drawCircle(lx + dp(7f), ly - dp(0.5f) - tapR, dp(3.2f), fill(0xFFFFF2EA.toInt()))
                canvas.drawCircle(lx + dp(7f), ly - dp(0.5f) - tapR, dp(3.2f), stroke(inkColor, dp(1.1f)))
            }

            "using_phone" -> {
                // Cute glowing pastel smartphone held right in front of the pet's paws
                val bob = sin(loopT * twoPi * 1.5f) * dp(1.1f)
                val px = cx + dp(11f)
                val py = cy + mascotSize * 0.14f + bob
                val pw = dp(16.5f)
                val ph = dp(24f)

                canvas.save()
                canvas.translate(px, py)
                canvas.rotate(-10f)

                // Soft cyan screen glow halo
                val glowAlpha = (45 + 30 * abs(sin(loopT * twoPi))).roundToInt()
                canvas.drawCircle(0f, 0f, ph * 0.68f, fill(0xFF7FD4FF.toInt()).apply { alpha = glowAlpha })

                // Phone chassis
                tmpRect.set(-pw / 2f, -ph / 2f, pw / 2f, ph / 2f)
                canvas.drawRoundRect(tmpRect, dp(4f), dp(4f), fill(0xFF4A3B47.toInt()))
                canvas.drawRoundRect(tmpRect, dp(4f), dp(4f), stroke(Color.WHITE, dp(1.1f)))

                // Glowing pastel screen
                tmpRect2.set(-pw / 2f + dp(2f), -ph / 2f + dp(2.8f), pw / 2f - dp(2f), ph / 2f - dp(3.2f))
                canvas.drawRoundRect(tmpRect2, dp(2.2f), dp(2.2f), fill(0xFFD8F3FF.toInt()))

                // Animated tiny chat lines on screen
                val scroll = (loopT * 2f) % 1f
                val lineY1 = tmpRect2.top + dp(4f) + scroll * dp(2.5f)
                val lineY2 = lineY1 + dp(4.5f)
                canvas.drawLine(tmpRect2.left + dp(2f), lineY1, tmpRect2.right - dp(3f), lineY1, stroke(0xFF63B3ED.toInt(), dp(1.7f)))
                canvas.drawLine(tmpRect2.left + dp(2f), lineY2, tmpRect2.right - dp(5f), lineY2, stroke(0xFFFF9EBB.toInt(), dp(1.7f)))

                // Two cute rounded paws gripping the sides of the phone
                val tapShift = abs(sin(loopT * twoPi * 3f)) * dp(1.4f)
                canvas.drawCircle(-pw / 2f - dp(1f), dp(2f), dp(3.4f), fill(0xFFFFF1E6.toInt()))
                canvas.drawCircle(-pw / 2f - dp(1f), dp(2f), dp(3.4f), stroke(inkColor, dp(1.1f)))
                canvas.drawCircle(pw / 2f + dp(0.8f), dp(2.5f) - tapShift, dp(3.4f), fill(0xFFFFF1E6.toInt()))
                canvas.drawCircle(pw / 2f + dp(0.8f), dp(2.5f) - tapShift, dp(3.4f), stroke(inkColor, dp(1.1f)))
                canvas.restore()
            }

            "walking", "running" -> {
                // Animated paddling crawling paws scooting forward along the ground
                val speed = if (action == "running") 3.5f else 2.2f
                val swing = sin(loopT * twoPi * speed)
                val pawY = baseY - dp(2.5f)
                val leftPawX = cx - dp(13f) + swing * dp(5f)
                val leftPawY = pawY - max(0f, swing) * dp(3.2f)
                val rightPawX = cx + dp(13f) - swing * dp(5f)
                val rightPawY = pawY - max(0f, -swing) * dp(3.2f)

                for (paw in arrayOf(floatArrayOf(leftPawX, leftPawY), floatArrayOf(rightPawX, rightPawY))) {
                    oval(canvas, paw[0], paw[1], dp(5.2f), dp(3.6f), fill(0xFFFFF2EA.toInt()))
                    oval(canvas, paw[0], paw[1], dp(5.2f), dp(3.6f), stroke(inkColor, dp(1.2f)))
                    canvas.drawCircle(paw[0], paw[1] + dp(0.3f), dp(1.5f), fill(pawPadPink))
                }
                if (action == "walking") {
                    // Cheerful strolling whistling note ♪
                    val np = (loopT * 1.4f) % 1f
                    val na = (sin(np * PI.toFloat()) * 210).roundToInt().coerceIn(0, 255)
                    textPaint.textSize = sp(10.5f)
                    textPaint.color = 0xFF6BBBF7.toInt()
                    textPaint.alpha = na
                    canvas.drawText("♪", cx + u * 0.72f + np * dp(5f), cy - u * 0.65f - np * dp(10f), textPaint)
                    textPaint.alpha = 255
                }
            }

            "driving" -> {
                // Cute pastel mini bicycle underneath the pet with continuously spinning spoked wheels!
                val wheelR = dp(10.0f)
                val wheelY = baseY - dp(3.5f)
                val backWheelX = cx - dp(18f)
                val frontWheelX = cx + dp(18f)
                val frameColor = 0xFF6BBBF7.toInt()
                val frameDark = 0xFF3E7CB1.toInt()
                val spinDeg = loopT * 360f * 3f

                // Draw both spoked wheels
                for (wx in floatArrayOf(backWheelX, frontWheelX)) {
                    canvas.drawCircle(wx, wheelY, wheelR, fill(0xEBFFFFFF.toInt()))
                    canvas.drawCircle(wx, wheelY, wheelR, stroke(inkColor, dp(2.3f)))
                    canvas.drawCircle(wx, wheelY, wheelR - dp(2.2f), stroke(frameColor, dp(1.2f)))
                    // Spinning spokes
                    for (s in 0 until 4) {
                        val rad = Math.toRadians((spinDeg + s * 45f).toDouble())
                        val dx = (cos(rad) * (wheelR - dp(2.6f))).toFloat()
                        val dy = (sin(rad) * (wheelR - dp(2.6f))).toFloat()
                        canvas.drawLine(wx - dx, wheelY - dy, wx + dx, wheelY + dy, stroke(0xFFA0AEC0.toInt(), dp(1f)))
                    }
                    canvas.drawCircle(wx, wheelY, dp(2.2f), fill(frameDark))
                }

                // Mini bicycle frame connecting wheels + pedal hub + handlebars
                val pedalX = cx - dp(1f)
                val pedalY = wheelY + dp(0.5f)
                val seatX = cx - dp(8f)
                val seatY = wheelY - dp(11f)
                val headX = cx + dp(11f)
                val headY = wheelY - dp(13f)

                tmpPath.reset()
                tmpPath.moveTo(backWheelX, wheelY)
                tmpPath.lineTo(pedalX, pedalY)
                tmpPath.lineTo(headX, headY)
                tmpPath.lineTo(frontWheelX, wheelY)
                tmpPath.moveTo(backWheelX, wheelY)
                tmpPath.lineTo(seatX, seatY)
                tmpPath.lineTo(headX, headY)
                tmpPath.moveTo(seatX, seatY)
                tmpPath.lineTo(pedalX, pedalY)
                canvas.drawPath(tmpPath, stroke(frameDark, dp(3.6f)))
                canvas.drawPath(tmpPath, stroke(frameColor, dp(2.5f)))

                // Handlebars curving neatly toward the animal's paws
                val barEndX = headX - dp(4f)
                val barEndY = headY - dp(6.5f)
                canvas.drawLine(headX, headY, headX + dp(1.5f), headY - dp(6f), stroke(frameDark, dp(2.4f)))
                canvas.drawLine(headX + dp(1.5f), headY - dp(6f), barEndX, barEndY, stroke(0xFFFF9EBB.toInt(), dp(2.8f)))

                // Rotating pedal crank
                val crankRad = Math.toRadians(spinDeg.toDouble())
                val crankX = pedalX + (cos(crankRad) * dp(4.5f)).toFloat()
                val crankY = pedalY + (sin(crankRad) * dp(4.5f)).toFloat()
                canvas.drawLine(pedalX, pedalY, crankX, crankY, stroke(frameDark, dp(1.6f)))
                canvas.drawCircle(crankX, crankY, dp(2f), fill(0xFFFF9EBB.toInt()))
            }

            "gaming" -> {
                // Cute pastel lavender game controller held in front of the pet
                val jiggle = sin(loopT * twoPi * 4f) * dp(1f)
                val gx = cx
                val gy = cy + mascotSize * 0.22f + jiggle
                val gw = dp(28f)
                val gh = dp(15f)

                canvas.save()
                canvas.translate(gx, gy)
                canvas.rotate(3f * sin(loopT * twoPi * 4f))

                // Controller handles + body
                canvas.drawCircle(-gw * 0.36f, gh * 0.15f, dp(6.5f), fill(0xFFB8A2F8.toInt()))
                canvas.drawCircle(gw * 0.36f, gh * 0.15f, dp(6.5f), fill(0xFFB8A2F8.toInt()))
                tmpRect.set(-gw / 2f, -gh / 2f, gw / 2f, gh / 2f)
                canvas.drawRoundRect(tmpRect, dp(7f), dp(7f), fill(0xFFCBB9FF.toInt()))
                canvas.drawRoundRect(tmpRect, dp(7f), dp(7f), stroke(inkColor, dp(1.3f)))

                // D-pad on left
                canvas.drawLine(-gw * 0.26f - dp(2.8f), 0f, -gw * 0.26f + dp(2.8f), 0f, stroke(inkColor, dp(2f)))
                canvas.drawLine(-gw * 0.26f, -dp(2.8f), -gw * 0.26f, dp(2.8f), stroke(inkColor, dp(2f)))

                // Animated A/B buttons on right
                val btnFlash = sin(loopT * twoPi * 6f) > 0f
                canvas.drawCircle(gw * 0.22f, -dp(1.5f), dp(1.9f), fill(if (btnFlash) 0xFFFF6B9D.toInt() else 0xFFFFC1D6.toInt()))
                canvas.drawCircle(gw * 0.32f, dp(1.5f), dp(1.9f), fill(if (!btnFlash) 0xFF6EE7B7.toInt() else 0xFFD0F4DE.toInt()))
                canvas.restore()

                // Tiny floating pixel sparkle above the gamer pet
                val spP = (loopT * 2f) % 1f
                val spAlpha = (sin(spP * PI.toFloat()) * 230).roundToInt().coerceIn(0, 255)
                textPaint.textSize = sp(10f)
                textPaint.color = 0xFF9F7AEA.toInt()
                textPaint.alpha = spAlpha
                canvas.drawText("✦", cx + u * 0.72f, cy - u * 0.72f - spP * dp(8f), textPaint)
                textPaint.alpha = 255
            }

            "idle" -> {
                // Cozy tiny pastel boba/tea cup beside the chilling pet with rising steam wisps
                val cupX = cx + mascotSize * 0.34f
                val cupY = baseY - dp(6f)
                val cupW = dp(11f)
                val cupH = dp(12.5f)
                tmpRect.set(cupX - cupW / 2f, cupY - cupH / 2f, cupX + cupW / 2f, cupY + cupH / 2f)
                canvas.drawRoundRect(tmpRect, dp(2.6f), dp(2.6f), fill(0xFFFFF6E5.toInt()))
                canvas.drawRoundRect(tmpRect, dp(2.6f), dp(2.6f), stroke(inkColor, dp(1.1f)))
                // Cup handle + warm tea rim
                tmpRect2.set(cupX + cupW / 2f - dp(2f), cupY - dp(3f), cupX + cupW / 2f + dp(3.2f), cupY + dp(2.6f))
                canvas.drawArc(
                    tmpRect2,
                    -90f,
                    180f,
                    false,
                    stroke(inkColor, dp(1.2f)),
                )
                canvas.drawLine(cupX - cupW / 2f + dp(1.5f), cupY - cupH / 2f + dp(2.2f), cupX + cupW / 2f - dp(1.5f), cupY - cupH / 2f + dp(2.2f), stroke(0xFFFFB2C8.toInt(), dp(1.6f)))

                // Gentle rising steam wisp
                val steamP = loopT % 1f
                val steamAlpha = (sin(steamP * PI.toFloat()) * 170).roundToInt().coerceIn(0, 255)
                val sy = cupY - cupH / 2f - dp(2f) - steamP * dp(7f)
                val sx = cupX + sin(steamP * twoPi) * dp(1.8f)
                canvas.drawCircle(sx, sy, dp(1.6f), fill(Color.WHITE).apply { alpha = steamAlpha })
                canvas.drawCircle(sx - dp(2f), sy - dp(3f), dp(1.2f), fill(Color.WHITE).apply { alpha = (steamAlpha * 0.7f).roundToInt() })
            }
        }
    }

    // ---------------------------------------------------------------- clean micro-pill below feet (short name on circle members + battery %, no bottom emoji!)

    private fun drawMicroPill(canvas: Canvas, cx: Float, pcy: Float) {
        val level = state.batteryLevel
        val shortName = if (state.isCircle) {
            state.label.trim().split(Regex("\\s+")).firstOrNull()?.take(8)?.takeIf { it.isNotEmpty() }
        } else {
            null
        }
        if (level == null && shortName == null) return

        val padX = dp(6f)
        val pillH = dp(15f)
        val gap = dp(3f)
        val iconW = if (level != null) dp(10f) else 0f
        val iconH = dp(5.5f)
        val batText = if (level != null) (if (state.isCharging) "⚡" else "") + "$level%" else null
        textPaint.textSize = sp(9.0f)
        val nameW = if (shortName != null) textPaint.measureText(shortName) else 0f
        val batW = if (batText != null) textPaint.measureText(batText) else 0f
        val sepW = if (shortName != null && level != null) dp(5f) else 0f
        val contentW = nameW + sepW + (if (level != null) iconW + gap + batW else 0f)

        val pillW = max(dp(26f), padX * 2f + contentW)
        val left = cx - pillW / 2f
        tmpRect.set(left, pcy - pillH / 2f, left + pillW, pcy + pillH / 2f)

        // Subtle pill shadow + crisp white capsule
        tmpRect2.set(tmpRect.left, tmpRect.top + dp(1f), tmpRect.right, tmpRect.bottom + dp(1f))
        canvas.drawRoundRect(tmpRect2, pillH / 2f, pillH / 2f, fill(0x18000000))
        canvas.drawRoundRect(tmpRect, pillH / 2f, pillH / 2f, fill(0xF5FFFFFF.toInt()))

        val borderColor = when {
            state.reaction == "sos" -> sosRed
            level != null -> batteryColor(level)
            else -> ringColor()
        }
        val pulse = if (level != null && (state.isCharging || level <= 15)) {
            0.55f + 0.45f * abs(sin(loopT * PI.toFloat() * 2f))
        } else {
            1f
        }
        canvas.drawRoundRect(
            tmpRect,
            pillH / 2f,
            pillH / 2f,
            stroke(borderColor, dp(1.15f)).apply { alpha = (255 * pulse).roundToInt() },
        )

        var cursorX = left + padX
        if (shortName != null) {
            drawCenteredText(canvas, shortName, cursorX + nameW / 2f, pcy, sp(9.0f), 0xFF3A2E39.toInt())
            cursorX += nameW
            if (level != null) {
                canvas.drawCircle(cursorX + sepW / 2f, pcy, dp(1.1f), fill(0xFFA095A0.toInt()))
                cursorX += sepW
            }
        }
        if (level != null && batText != null) {
            val bColor = batteryColor(level)
            tmpRect.set(cursorX, pcy - iconH / 2f, cursorX + iconW - dp(1.5f), pcy + iconH / 2f)
            canvas.drawRoundRect(tmpRect, dp(1.2f), dp(1.2f), stroke(0xFF7A6B78.toInt(), dp(1f)))
            val fillW = (tmpRect.width() - dp(2f)) * (level / 100f).coerceIn(0.08f, 1f)
            tmpRect2.set(tmpRect.left + dp(1f), tmpRect.top + dp(1f), tmpRect.left + dp(1f) + fillW, tmpRect.bottom - dp(1f))
            canvas.drawRect(tmpRect2, fill(bColor))
            canvas.drawRect(
                cursorX + iconW - dp(1.5f),
                pcy - dp(1.3f),
                cursorX + iconW - dp(0.3f),
                pcy + dp(1.3f),
                fill(0xFF7A6B78.toInt()),
            )
            drawCenteredText(canvas, batText, cursorX + iconW + gap + batW / 2f, pcy, sp(9.0f), darken(bColor, 0.8f))
        }
    }

    private fun drawCenteredText(canvas: Canvas, text: String, x: Float, y: Float, size: Float, color: Int) {
        textPaint.textSize = size
        textPaint.color = color
        textPaint.alpha = 255
        textPaint.getFontMetrics(tmpFontMetrics)
        canvas.drawText(text, x, y - (tmpFontMetrics.ascent + tmpFontMetrics.descent) / 2f, textPaint)
    }

    private fun drawSleepyZ(canvas: Canvas, cx: Float, cy: Float, u: Float, isPartnerSleep: Boolean = true) {
        val count = if (isPartnerSleep) 3 else 1
        for (i in 0 until count) {
            val phase = i / count.toFloat()
            val p = (loopT * 0.85f + phase) % 1f
            textPaint.textSize = sp(if (i == 0) 11.5f else if (i == 1) 9.5f else 8f)
            textPaint.color = 0xFF8F86C9.toInt()
            textPaint.alpha = ((1f - p * p) * 245).roundToInt().coerceIn(0, 255)
            val zx = cx + u * 0.55f + p * dp(10f) + sin(p * PI.toFloat() * 2f) * dp(2.5f)
            val zy = cy - u * 0.45f - p * dp(20f)
            canvas.drawText(if (i == 0) "Z" else "z", zx, zy, textPaint)
        }
        if (isPartnerSleep) {
            // Subtle twinkling night star above the sleeping pet
            val starA = (110 + 110 * abs(sin(loopT * PI.toFloat() * 2f))).roundToInt().coerceIn(0, 255)
            textPaint.textSize = sp(9f)
            textPaint.color = 0xFFFFD166.toInt()
            textPaint.alpha = starA
            canvas.drawText("✦", cx - u * 0.72f, cy - u * 0.62f, textPaint)
        }
        textPaint.alpha = 255
    }

    private fun drawHearts(canvas: Canvas, cx: Float, cy: Float, u: Float) {
        if (tapElapsedMs < 0f || hearts.isEmpty()) return
        val startY = cy - u * 0.80f
        val rise = dp(24f)
        for (h in hearts) {
            val p = (tapElapsedMs - h.delayMs) / HEART_LIFE_MS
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
        val left = when {
            speechBoxW + bubbleOuterMargin * 2f <= boxWidth ->
                (boxLeftInView + avatarCenterInBoxX - speechBoxW / 2f).coerceIn(bubbleOuterMargin, max(bubbleOuterMargin, w - speechBoxW - bubbleOuterMargin))
            dockedRight -> w - speechBoxW - bubbleOuterMargin
            else -> bubbleOuterMargin
        }
        val top = if (speechBelow) boxHeight - overlapBelow + speechTail else bubbleOuterMargin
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
        canvas.drawPath(
            speechPath,
            stroke(if (state.reaction == "sos") sosRed else ringColor(), dp(1.6f)).apply { this.alpha = alpha },
        )
        speechTextPaint.alpha = alpha
        canvas.save()
        canvas.translate(speechRect.left + (speechRect.width() - layout.width) / 2f, speechRect.top + speechPadV)
        layout.draw(canvas)
        canvas.restore()
        speechTextPaint.alpha = 255
        canvas.restore()
    }

    // ---------------------------------------------------------------- partner cloud thought bubble

    private fun computeThoughtRect(out: RectF) {
        val w = desiredWidth().toFloat()
        val avatarX = boxLeftInView + avatarCenterInBoxX
        val left = (avatarX - thoughtBoxW / 2f).coerceIn(bubbleOuterMargin, max(bubbleOuterMargin, w - thoughtBoxW - bubbleOuterMargin))
        val top = if (speechBelow) boxHeight - overlapBelow + thoughtDotsHeight else bubbleOuterMargin
        out.set(left, top, left + thoughtBoxW, top + thoughtBoxH)
    }

    /**
     * Builds a smooth, clean single-contour minimalist cloud silhouette (zero jagged union seams):
     * a soft rounded pill body topped by a gentle three-bump cloud crown.
     */
    private fun buildCleanCloudPath(out: Path, rect: RectF) {
        out.reset()
        val pad = dp(1.5f)
        val l = rect.left + pad
        val r = rect.right - pad
        val b = rect.bottom - pad
        val crownH = thoughtCrownExtra
        val bodyT = rect.top + crownH
        val w = max(dp(32f), r - l)
        val bodyH = max(dp(20f), b - bodyT)
        val corner = min(bodyH * 0.5f, dp(14f))

        // Start at top-left shoulder, sweep across 3 gentle smooth cloud arches on top
        out.moveTo(l + corner, bodyT)
        out.cubicTo(
            l + corner + w * 0.06f, bodyT - crownH * 0.72f,
            l + w * 0.30f, bodyT - crownH * 0.72f,
            l + w * 0.36f, bodyT - crownH * 0.22f,
        )
        out.cubicTo(
            l + w * 0.43f, bodyT - crownH * 1.05f,
            l + w * 0.57f, bodyT - crownH * 1.05f,
            l + w * 0.64f, bodyT - crownH * 0.22f,
        )
        out.cubicTo(
            l + w * 0.70f, bodyT - crownH * 0.72f,
            r - corner - w * 0.06f, bodyT - crownH * 0.72f,
            r - corner, bodyT,
        )
        // Smooth right capsule end
        out.quadTo(r, bodyT, r, bodyT + corner)
        out.lineTo(r, b - corner)
        out.quadTo(r, b, r - corner, b)
        // Clean flat-soft bottom edge
        out.lineTo(l + corner, b)
        // Smooth left capsule end
        out.quadTo(l, b, l, b - corner)
        out.lineTo(l, bodyT + corner)
        out.quadTo(l, bodyT, l + corner, bodyT)
        out.close()
    }

    private fun drawThoughtBubble(canvas: Canvas) {
        val layout = thoughtLayout ?: return
        if (thoughtAppear <= 0.01f) return
        computeThoughtRect(thoughtRect)

        val bobY = if (isDragging) 0f else sin(loopT * (2 * PI).toFloat()) * dp(1.0f)
        val avatarX = boxLeftInView + avatarCenterInBoxX
        buildCleanCloudPath(thoughtPath, thoughtRect)

        val dotX = avatarX.coerceIn(thoughtRect.left + dp(14f), thoughtRect.right - dp(14f))
        val dotBigR = dp(3.4f)
        val dotSmallR = dp(2.0f)
        val dotBigY: Float
        val dotSmallY: Float
        val pivotY: Float
        if (speechBelow) {
            dotBigY = thoughtRect.top - dp(2.5f)
            dotSmallY = thoughtRect.top - dp(9.0f)
            pivotY = dotSmallY
        } else {
            dotBigY = thoughtRect.bottom + dp(3.2f)
            dotSmallY = thoughtRect.bottom + dp(9.4f)
            pivotY = dotSmallY
        }

        val a = thoughtAppear.coerceIn(0f, 1f)
        val alpha = (a * 255).roundToInt()
        val s = 0.72f + 0.28f * thoughtAppear
        val cleanBorder = if (state.isCircle) 0xFF9BE4D1.toInt() else 0xFFFFB2C8.toInt()

        canvas.save()
        canvas.translate(0f, bobY)
        canvas.scale(s, s, dotX, pivotY)

        // Delicate trailing circular thought dots (• o) centered above pet's crown
        val shadowAlpha = (alpha * 0x16) / 255
        canvas.drawCircle(dotX, dotSmallY + dp(0.8f), dotSmallR, fill(0x16000000).apply { this.alpha = shadowAlpha })
        canvas.drawCircle(dotX, dotSmallY, dotSmallR, fill(0xFFFFFDFB.toInt()).apply { this.alpha = alpha })
        canvas.drawCircle(dotX, dotSmallY, dotSmallR, stroke(cleanBorder, dp(1.1f)).apply { this.alpha = alpha })

        canvas.drawCircle(dotX, dotBigY + dp(0.8f), dotBigR, fill(0x16000000).apply { this.alpha = shadowAlpha })
        canvas.drawCircle(dotX, dotBigY, dotBigR, fill(0xFFFFFDFB.toInt()).apply { this.alpha = alpha })
        canvas.drawCircle(dotX, dotBigY, dotBigR, stroke(cleanBorder, dp(1.15f)).apply { this.alpha = alpha })

        // Soft drop shadow + clean creamy-white cloud fill + sleek pastel blush outline
        canvas.save()
        canvas.translate(0f, dp(1.4f))
        canvas.drawPath(thoughtPath, fill(0x1A000000).apply { this.alpha = (alpha * 0x1A) / 255 })
        canvas.restore()

        canvas.drawPath(thoughtPath, fill(0xFFFFFDFB.toInt()).apply { this.alpha = alpha })
        canvas.drawPath(thoughtPath, stroke(cleanBorder, dp(1.25f)).apply { this.alpha = alpha })

        // Center text cleanly inside the cloud body (below the top crown curve)
        val bodyTop = thoughtRect.top + thoughtCrownExtra
        val bodyHeight = thoughtRect.bottom - bodyTop
        thoughtTextPaint.alpha = alpha
        canvas.save()
        canvas.translate(
            thoughtRect.left + (thoughtRect.width() - layout.width) / 2f,
            bodyTop + (bodyHeight - layout.height) / 2f,
        )
        layout.draw(canvas)
        canvas.restore()
        thoughtTextPaint.alpha = 255
        canvas.restore()
    }

    companion object {
        private const val TAP_BOUNCE_MS = 900f
        private const val TAP_TOTAL_MS = 1300f
        private const val HEART_LIFE_MS = 800f
        private const val MAX_SPEECH_CHARS = 140
        private const val MAX_THOUGHT_CHARS = 80

        // Shared cross-bubble LRU cache (24 MB cap -> holds ~96 downsampled 256x256 sprites across all mascots!)
        private val sharedBitmapCache = object : LruCache<String, Bitmap>(24 * 1024) {
            override fun sizeOf(key: String, value: Bitmap): Int = (value.byteCount / 1024).coerceAtLeast(1)
        }
        private val missingSpriteKeys = java.util.Collections.synchronizedSet(HashSet<String>())
        private val spritePreloadExecutor = Executors.newSingleThreadExecutor { r ->
            Thread(r, "PawPingSpriteLoader").apply {
                isDaemon = true
                priority = Thread.NORM_PRIORITY - 1
            }
        }
    }
}
