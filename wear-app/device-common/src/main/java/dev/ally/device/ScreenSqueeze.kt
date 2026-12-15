package dev.ally.device

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.RuntimeShader
import android.os.Build
import android.graphics.SweepGradient
import android.graphics.Outline
import android.os.SystemClock
import android.view.RoundedCorner
import android.view.View
import android.view.ViewOutlineProvider
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import android.widget.ImageView
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * The invoke "squeeze": the screen behind the overlay zooms out a touch and springs back. An assistant
 * can't transform another app's window, so this draws the OS-supplied pre-overlay screenshot 1:1 over a black
 * backdrop, scales it 1 → 0.95 (corners growing from the display's own radius), springs it back
 * (damping 0.8, stiffness 150) and fades it away. If the screenshot comes too late, there is no squeeze, so it never flashes.
 * A light in the Ally palette ([colors]) traces the screen's edge as it zooms out, then fades after the spring settles.
 */
internal class ScreenSqueeze(context: Context) : FrameLayout(context) {
    private val backdrop = View(context).apply { setBackgroundColor(Color.BLACK) }
    private val shot = ImageView(context).apply { scaleType = ImageView.ScaleType.FIT_XY }
    private val glow = EdgeGlow(context)
    /** The theme palette for the edge light (three or more colors). */
    var colors: IntArray
        get() = glow.colors
        set(value) { if (value.isNotEmpty()) { glow.colors = value; glow.invalidate() } }
    private var radius = 0f
    private var animator: ValueAnimator? = null
    var shownAt = 0L
    private var pending: Bitmap? = null
    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        pending?.let { pending = null; post { play(it) } }
    }

    init {
        visibility = INVISIBLE; isClickable = false; isFocusable = false
        addView(backdrop, LayoutParams(-1, -1)); addView(shot, LayoutParams(-1, -1)); addView(glow, LayoutParams(-1, -1))
        shot.outlineProvider = object : ViewOutlineProvider() {
            override fun getOutline(view: View, outline: Outline) { outline.setRoundRect(0, 0, view.width, view.height, radius) }
        }
        shot.clipToOutline = true
    }

    /** Takes ownership of [bitmap]. Returns false (and recycles it) when it's too late to squeeze without a jump. */
    fun play(bitmap: Bitmap, maxDelayMs: Long = 260): Boolean {
        if (shownAt == 0L || SystemClock.uptimeMillis() - shownAt > maxDelayMs) { bitmap.recycle(); return false }
        // The screenshot usually lands before the overlay window is laid out: hold it until the first layout.
        if (!isAttachedToWindow || width == 0) { pending?.recycle(); pending = bitmap; return true }
        animator?.cancel()
        val d = resources.displayMetrics.density
        val bitmap = fillCutout(bitmap)
        val native = rootWindowInsets?.getRoundedCorner(RoundedCorner.POSITION_TOP_LEFT)?.radius?.toFloat() ?: 32f * d
        val peak = native + 4f * d
        shot.setImageBitmap(bitmap); shot.alpha = 1f; backdrop.alpha = 1f
        glow.animate().cancel(); glow.alpha = 1f; glow.level = 0f; glow.start = SystemClock.uptimeMillis()
        shot.scaleX = 1f; shot.scaleY = 1f; radius = native; shot.invalidateOutline()
        visibility = VISIBLE
        fun apply(scale: Float) {
            shot.scaleX = scale; shot.scaleY = scale
            radius = native + (peak - native) * ((1f - scale) / (1f - LOW)).coerceIn(0f, 1f); shot.invalidateOutline()
            glow.scale = scale; glow.radius = radius; glow.invalidate()
        }
        val ease = PathInterpolator(.2f, 0f, 0f, 1f)
        // Phase A: 320 ms zoom-out (emphasized decelerate), 140 ms hold, then phase B: a slow damped spring back to 1 (Gemini-paced).
        animator = ValueAnimator.ofFloat(0f, 1f).apply {
            duration = OUT + HOLD + BACK
            interpolator = null
            addUpdateListener {
                val ms = it.currentPlayTime
                glow.level = ease.getInterpolation((ms / (OUT + HOLD).toFloat()).coerceIn(0f, 1f))
                apply(when {
                    ms < OUT -> 1f - (1f - LOW) * ease.getInterpolation(ms / OUT.toFloat())
                    ms < OUT + HOLD -> LOW
                    else -> spring((ms - OUT - HOLD) / 1000f)
                })
            }
            addListener(object : android.animation.AnimatorListenerAdapter() {
                override fun onAnimationEnd(animation: android.animation.Animator) { fadeOut() }
            })
            start()
        }
        return true
    }

    /**
     * The OS screenshot paints the camera cutout solid black. Scaled down, that square would float around
     * the camera, so each cutout column takes the colour just below it (status-bar background or wallpaper).
     */
    private fun fillCutout(source: Bitmap): Bitmap {
        val rects = rootWindowInsets?.displayCutout?.boundingRects.orEmpty().filter { !it.isEmpty }
        if (rects.isEmpty() || width == 0) return source
        val bitmap = if (source.isMutable && source.config == Bitmap.Config.ARGB_8888) source
            else source.copy(Bitmap.Config.ARGB_8888, true)?.also { source.recycle() } ?: return source
        val sx = bitmap.width / width.toFloat(); val sy = bitmap.height / height.toFloat()
        val pad = (2 * resources.displayMetrics.density).toInt()
        for (r in rects) {
            val left = ((r.left - pad) * sx).toInt().coerceIn(0, bitmap.width - 1)
            val right = ((r.right + pad) * sx).toInt().coerceIn(left + 1, bitmap.width)
            val top = ((r.top - pad) * sy).toInt().coerceIn(0, bitmap.height - 1)
            val bottom = ((r.bottom + pad) * sy).toInt().coerceIn(top + 1, bitmap.height - 1)
            val w = right - left; val h = bottom - top
            val below = IntArray(w).also { bitmap.getPixels(it, 0, w, left, bottom, w, 1) }
            val fill = IntArray(w * h) { below[it % w] }
            bitmap.setPixels(fill, 0, w, left, top, w, h)
        }
        return bitmap
    }

    // The screen copy goes at once (the real screen is identical underneath); the edge light lingers, then fades.
    private fun fadeOut() {
        shot.animate().alpha(0f).setDuration(80).start()
        backdrop.animate().alpha(0f).setDuration(80).start()
        glow.animate().alpha(0f).setStartDelay(GLOW_HOLD).setDuration(GLOW_FADE).setInterpolator(PathInterpolator(.4f, 0f, .2f, 1f))
            .withEndAction { clear() }.start()
    }

    fun clear() {
        pending?.recycle(); pending = null
        animator?.removeAllListeners(); animator?.cancel(); animator = null; animate().cancel()
        shot.animate().cancel(); backdrop.animate().cancel(); glow.animate().cancel()
        shot.alpha = 1f; backdrop.alpha = 1f; glow.alpha = 1f; glow.level = 0f
        isClickable = false; shot.visibility = VISIBLE
        visibility = INVISIBLE; alpha = 1f
        (shot.drawable as? android.graphics.drawable.BitmapDrawable)?.bitmap?.let { shot.setImageDrawable(null); it.recycle() }
    }

    private companion object {
        const val LOW = .95f
        const val OUT = 320L
        const val HOLD = 140L
        const val BACK = 700L
        const val GLOW_HOLD = 260L
        const val GLOW_FADE = 620L
        fun spring(t: Float): Float {
            val w0 = sqrt(150f); val z = .8f; val wd = w0 * sqrt(1 - z * z)
            return 1f - (1f - LOW) * exp(-z * w0 * t) * (cos(wd * t) + z * w0 / wd * sin(wd * t))
        }
    }
}

/** The palette light around the (scaled) screen edge: a soft bloom plus a crisp rim, slowly rotating. */
private class EdgeGlow(context: Context) : View(context) {
    var colors = intArrayOf(Color.rgb(99, 140, 255), Color.rgb(178, 150, 255), Color.rgb(110, 220, 240))
    var scale = 1f
    var radius = 0f
    var level = 0f
    var start = 0L
    private val d = resources.displayMetrics.density
    private val bloom = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 14f * d; maskFilter = BlurMaskFilter(22f * d, BlurMaskFilter.Blur.NORMAL) }
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2.5f * d }
    private val rect = RectF()
    private val dots = if (Build.VERSION.SDK_INT >= 33) RuntimeShader(DOTS) else null
    private val dotPaint = Paint()
    private val spin = Matrix()
    private var shader: SweepGradient? = null
    private var shaderKey = 0

    init { isClickable = false; isFocusable = false; importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO }

    override fun onDraw(canvas: Canvas) {
        if (level <= 0f || colors.isEmpty()) return
        val w = width.toFloat(); val h = height.toFloat()
        val cx = w / 2f; val cy = h / 2f
        // Inset by half the rim so it hugs the screen copy's edge, inside the display at full scale.
        val inset = rim.strokeWidth / 2f
        rect.set(cx - w * scale / 2f + inset, cy - h * scale / 2f + inset, cx + w * scale / 2f - inset, cy + h * scale / 2f - inset)
        val key = colors.contentHashCode() * 31 + width * 7 + height
        if (shader == null || key != shaderKey) {
            shader = SweepGradient(cx, cy, colors + colors[0], null); shaderKey = key
        }
        val turn = ((SystemClock.uptimeMillis() - start) / 1000f) * 70f
        spin.setRotate(turn - 90f, cx, cy); shader!!.setLocalMatrix(spin)
        bloom.shader = shader; rim.shader = shader
        bloom.alpha = (200 * level).toInt().coerceIn(0, 255)
        rim.alpha = (255 * level).toInt().coerceIn(0, 255)
        if (dots != null && Build.VERSION.SDK_INT >= 33) {
            dots.setFloatUniform("size", w, h); dots.setFloatUniform("scale", scale)
            dots.setFloatUniform("time", (SystemClock.uptimeMillis() - start) / 1000f); dots.setFloatUniform("level", level)
            dots.setFloatUniform("density", d)
            for (i in 0 until 3) dots.setColorUniform("c$i", colors[i % colors.size])
            dotPaint.shader = dots
            canvas.save(); canvas.clipRect(rect); canvas.drawPaint(dotPaint); canvas.restore()
        }
        canvas.drawRoundRect(rect, radius, radius, bloom)
        canvas.drawRoundRect(rect, radius, radius, rim)
        postInvalidateOnAnimation()
    }

    private companion object {
        /** A slightly rotated dot grid in the palette: dense along the screen edge, plus a wave rising from the bottom edge. */
        const val DOTS = """
            uniform float2 size;
            uniform float scale;
            uniform float time;
            uniform float level;
            uniform float density;
            layout(color) uniform half4 c0;
            layout(color) uniform half4 c1;
            layout(color) uniform half4 c2;
            half4 main(float2 p) {
                float2 c = size * .5;
                float2 q = (p - c) / scale + c;
                float cell = 11. * density;
                float a = .38;
                float2 r = float2(q.x * cos(a) - q.y * sin(a), q.x * sin(a) + q.y * cos(a));
                float2 g = (fract(r / cell) - .5) * cell;
                float dotMask = 1. - smoothstep(.9 * density, 1.7 * density, length(g));
                float e = min(min(q.x, size.x - q.x), min(q.y, size.y - q.y));
                float edge = exp(-e / (70. * density));
                float rise = time * size.y * 1.1;
                float from = distance(q, float2(c.x, size.y + 40. * density));
                float wave = exp(-pow((from - rise) / (110. * density), 2.)) * (1. - smoothstep(.2, 1.2, time));
                float twinkle = .65 + .35 * sin(time * 6. + dot(floor(r / cell), float2(12.9, 78.2)));
                float mask = clamp(edge * .9 + wave, 0., 1.) * twinkle * level;
                float t = fract(q.x / size.x * .8 + q.y / size.y * .4 + time * .15) * 3.;
                half3 col = t < 1. ? mix(c0.rgb, c1.rgb, t) : t < 2. ? mix(c1.rgb, c2.rgb, t - 1.) : mix(c2.rgb, c0.rgb, t - 2.);
                float alpha = dotMask * mask * .7;
                return half4(col * alpha, alpha);
            }
        """
    }
}
