package dev.ally.device

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.widget.FrameLayout
import kotlin.math.roundToInt

/**
 * Live, Gemini-style: the composer capsule collapses into this small glass orb and stays as one.
 * The same composer plate (at 80×64) carries the chat input's orb shader, so the hand-off has no seam.
 * Tap returns to the composer; long-press mutes. Camera and screen sharing live in the app's Chief screen.
 */
internal class ChiefLiveDock(context: Context) : FrameLayout(context) {
    var onText: () -> Unit = {}
    var onMute: () -> Unit = {}

    private val density = resources.displayMetrics.density
    private val plate = ChiefPlate(density).apply { particles = 0f }
    private val orb = FluidAssistantOrb(context)
    private var reduced = false
    private fun dp(value: Int) = (value * density).roundToInt()

    init {
        setWillNotDraw(false)
        clipChildren = false; clipToPadding = false
        isClickable = true; isFocusable = true; isLongClickable = true
        contentDescription = "Live. Tap for text, hold to mute"
        if (!plate.supported) background = GradientDrawable().apply {
            cornerRadius = dp(32).toFloat(); setColor(Color.rgb(22, 23, 29))
            setStroke(dp(1).coerceAtLeast(1), Color.argb(70, 255, 255, 255))
        }
        addView(orb, LayoutParams(dp(52), dp(52), Gravity.CENTER))
        orb.isClickable = false
        setOnClickListener { onText() }
        setOnLongClickListener { performHapticFeedback(HapticFeedbackConstants.LONG_PRESS); onMute(); true }
    }

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        super.onMeasure(MeasureSpec.makeMeasureSpec(dp(W), MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(dp(H), MeasureSpec.EXACTLY))
    }

    override fun onDraw(c: Canvas) {
        super.onDraw(c)
        if (plate.draw(c, width / 2f, height / 2f, width.toFloat(), height.toFloat(), !reduced) && isShown) postInvalidateOnAnimation()
    }

    /** Tints the plate from the user's palette (the orb follows [look]). */
    fun palette(colors: IntArray) { plate.colors = colors }

    fun look(appearance: AssistantHaloAppearance?) { orb.appearance = appearance }

    fun render(live: Boolean, muted: Boolean, speaking: Boolean, level: Float, reduced: Boolean) {
        this.reduced = reduced
        orb.live(orb.appearance, live, muted, speaking, level, reduced)
        plate.level = if (speaking || (live && !muted)) level.coerceIn(0f, 1f) else 0f
        contentDescription = if (muted) "Live, muted. Tap for text, hold to unmute" else "Live. Tap for text, hold to mute"
        if (!reduced && ValueAnimator.areAnimatorsEnabled() && isShown) invalidate()
    }

    companion object { const val W = 80; const val H = 64 }
}
