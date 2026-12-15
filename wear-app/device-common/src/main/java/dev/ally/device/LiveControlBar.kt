package dev.ally.device

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Paint
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.RuntimeShader
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.widget.FrameLayout
import android.widget.LinearLayout
import kotlin.math.roundToInt

/** The floating call's expanded controls: one illuminated glass capsule over the current app. */
internal class LiveControlBar(context: Context) : LinearLayout(context) {
    var onCamera: () -> Unit = {}
    var onShare: () -> Unit = {}
    var onText: () -> Unit = {}
    var onAttach: () -> Unit = {}
    var onMute: () -> Unit = {}
    var onEnd: () -> Unit = {}

    private val orb = FluidAssistantOrb(context)
    /** The chat input's orb look; set by the owner. */
    var look: AssistantHaloAppearance? = null
    private val mute = LiveDockButton(context, LiveDockIcon.Mic)
    private val share = LiveDockButton(context, LiveDockIcon.Screen)
    private val plateBackdrop = LiveDockBackdropDrawable(resources.displayMetrics.density)
    private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

    init {
        gravity = Gravity.CENTER_VERTICAL
        isClickable = true
        setPadding(dp(7), dp(5), dp(7), dp(5))
        background = plateBackdrop
        elevation = dp(10).toFloat()
        button(LiveDockButton(context, LiveDockIcon.Camera), "Camera") { onCamera() }
        button(share, "Share screen") { onShare() }
        val mode = FrameLayout(context).apply {
            contentDescription = "Switch to text"
            isFocusable = true
            setOnClickListener { onText() }
            addView(orb, FrameLayout.LayoutParams(-1, -1))
            addView(LiveDockButton(context, LiveDockIcon.Text), FrameLayout.LayoutParams(dp(22), dp(22), Gravity.BOTTOM or Gravity.END))
        }
        addView(mode, LayoutParams(0, dp(64), 1.48f))
        button(LiveDockButton(context, LiveDockIcon.Attach), "Attach image") { onAttach() }
        button(mute, "Mute microphone") { onMute() }
        button(LiveDockButton(context, LiveDockIcon.End), "End call") { onEnd() }
    }

    private fun button(view: LiveDockButton, label: String, click: () -> Unit) {
        view.contentDescription = label
        view.isFocusable = true
        view.setOnClickListener { click() }
        addView(view, LayoutParams(0, dp(52), 1f))
    }

    /** Tints the orb, the capsule glow and the buttons from the user's palette. */
    fun palette(colors: IntArray) {
        plateBackdrop.colors = colors
        for (i in 0 until childCount) (getChildAt(i) as? LiveDockButton)?.tint = colors[0]
    }

    fun render(live: Boolean, muted: Boolean, speaking: Boolean, level: Float, reduced: Boolean, sharing: Boolean = false) {
        val energy = if (speaking) maxOf(level, .52f) else if (live && !muted) level else 0f
        orb.live(look, live, muted, speaking, level, reduced)
        plateBackdrop.update(live, energy, reduced)
        mute.selectedState = muted
        mute.contentDescription = if (muted) "Unmute microphone" else "Mute microphone"
        share.selectedState = sharing
        share.contentDescription = if (sharing) "Stop sharing screen" else "Share screen"
        if (!reduced && ValueAnimator.areAnimatorsEnabled() && isShown) invalidate()
    }
}

/**
 * AGSL glass-capsule plate with elliptical radial depth, soft ambient edge glow,
 * bottom rim bevel, and faint drifting dot-matrix shimmer along the top/bottom edges.
 */
private class LiveDockBackdropDrawable(private val density: Float) : Drawable() {
    private val shader = if (Build.VERSION.SDK_INT >= 33) RuntimeShader(PLATE_SHADER) else null
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val fallback = GradientDrawable(
        GradientDrawable.Orientation.TOP_BOTTOM,
        intArrayOf(0xF5152035.toInt(), 0xFA090F1B.toInt())
    ).apply {
        cornerRadius = 26f * density
        setStroke((1f * density).roundToInt().coerceAtLeast(1), 0x8F6D98D8.toInt())
    }
    private val startMs = SystemClock.uptimeMillis()
    private var active = true
    private var energy = 0f
    private var targetEnergy = 0f
    private var reduced = false
    var colors: IntArray = allyPalette(null)
        set(value) {
            if (field.contentEquals(value)) return
            field = value
            fallback.setStroke((1f * density).roundToInt().coerceAtLeast(1), blendColor(value[0], Color.WHITE, .3f) and 0x8FFFFFFF.toInt())
            invalidateSelf()
        }

    fun update(live: Boolean, level: Float, reducedMotion: Boolean) {
        active = live
        targetEnergy = level.coerceIn(0f, 1f)
        reduced = reducedMotion
        invalidateSelf()
    }

    override fun onBoundsChange(bounds: Rect) {
        super.onBoundsChange(bounds)
        fallback.bounds = bounds
    }

    override fun draw(canvas: Canvas) {
        val b = bounds
        if (b.isEmpty) return
        val s = shader
        if (Build.VERSION.SDK_INT < 33 || s == null) {
            fallback.draw(canvas)
            return
        }
        val animate = !reduced && ValueAnimator.areAnimatorsEnabled()
        val elapsed = if (animate) (SystemClock.uptimeMillis() - startMs) / 1000f else 0.5f
        energy += (targetEnergy - energy) * if (targetEnergy > energy) 0.25f else 0.08f
        s.setFloatUniform("size", b.width().toFloat(), b.height().toFloat())
        s.setFloatUniform("density", density)
        s.setFloatUniform("time", elapsed)
        s.setFloatUniform("energy", energy)
        s.setFloatUniform("live", if (active) 1f else 0.35f)
        s.setColorUniform("glowTint", colors[0])
        s.setColorUniform("rimTint", blendColor(colors[2], Color.WHITE, .3f))
        paint.shader = s
        canvas.drawRect(b, paint)
        paint.shader = null
    }

    override fun setAlpha(alpha: Int) {
        paint.alpha = alpha
        fallback.alpha = alpha
    }

    override fun setColorFilter(colorFilter: ColorFilter?) {
        paint.colorFilter = colorFilter
        fallback.colorFilter = colorFilter
    }

    @Deprecated("Deprecated in Java")
    override fun getOpacity(): Int = PixelFormat.TRANSLUCENT

    private companion object {
        const val PLATE_SHADER = """
            uniform float2 size;
            uniform float density;
            uniform float time;
            uniform float energy;
            uniform float live;
            layout(color) uniform half4 glowTint;
            layout(color) uniform half4 rimTint;

            float sdRoundedBox(float2 p, float2 b, float r) {
                float2 q = abs(p) - b + r;
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            half4 main(float2 coord) {
                float2 center = size * 0.5;
                float2 p = coord - center;
                float2 halfDims = max(center - float2(1.5 * density), float2(1.0));
                float radius = min(halfDims.y, 28.0 * density);

                float dist = sdRoundedBox(p, halfDims, radius);
                float aa = max(1.0, 1.15 * density);
                float mask = 1.0 - smoothstep(-aa * 0.5, aa * 0.8, dist);
                if (mask <= 0.001) return half4(0.0);

                // Local pill UV [0..1]
                float2 uv = clamp(coord / max(size, float2(1.0)), 0.0, 1.0);

                // Elliptical radial depth (slightly offset toward top-center)
                float2 delta = (uv - float2(0.50, 0.16)) / float2(0.72, 0.88);
                float radialT = clamp(length(delta), 0.0, 1.0);
                float3 centerCol = mix(float3(0.075, 0.08, 0.11), float3(glowTint.rgb), 0.12);
                float3 edgeCol = mix(float3(0.03, 0.033, 0.045), float3(glowTint.rgb), 0.06);
                float3 col = mix(centerCol, edgeCol, smoothstep(0.08, 1.0, radialT));

                // Ambient inner edge glow + bottom rim bevel
                float dInside = max(0.0, -dist);
                float innerGlow = pow(1.0 - clamp(dInside / max(15.0 * density, 1.0), 0.0, 1.0), 2.2);
                float rimShift = sdRoundedBox(p - float2(0.0, 2.0 * density), halfDims, radius);
                float bottomRim = smoothstep(-2.4 * density, 2.4 * density, rimShift);

                float3 glowBlue = float3(glowTint.rgb);
                float3 rimCyan = float3(rimTint.rgb);
                col += glowBlue * innerGlow * (0.20 + 0.18 * energy) * live;
                col = mix(col, rimCyan, bottomRim * (0.14 + 0.10 * energy));

                // Subtle edge dot-matrix shimmer near top/bottom of the capsule
                float2 dp = coord / max(density, 1.0);
                float c45 = 0.70710678;
                float2 rot = float2((dp.x + dp.y) * c45, (-dp.x + dp.y) * c45) / 7.5;
                float2 cell = floor(rot);
                float2 local = fract(rot) - 0.5;
                float driftX = sin(cell.y * 0.6 + time * 1.4) * 0.16;
                float driftY = cos(cell.x * 0.6 - time * 1.2) * 0.16;
                float dDot = length(local - float2(driftX, driftY));
                float dotVal = smoothstep(0.20, 0.07, dDot);
                float edgeBand = max(smoothstep(0.62, 1.0, abs(uv.y - 0.5) * 2.0), innerGlow);
                float wave = 0.55 + 0.45 * sin(uv.x * 6.2831 - time * 1.8);
                col += rimCyan * dotVal * edgeBand * wave * (0.10 + 0.12 * energy) * live;

                // Crisp 1dp hairline border
                float border = exp(-abs(dist) / max(0.85 * density, 0.8));
                col += mix(glowBlue, rimCyan, 0.45) * border * 0.34;

                float alpha = mask * 0.96;
                return half4(half3(clamp(col * alpha, 0.0, alpha)), half(alpha));
            }
        """
    }
}

private enum class LiveDockIcon { Camera, Screen, Text, Attach, Mic, End }

private class LiveDockButton(context: Context, private val icon: LiveDockIcon) : View(context) {
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    var selectedState = false
        set(value) { if (field != value) { field = value; invalidate() } }
    var tint = Color.rgb(46, 120, 255)
        set(value) { if (field != value) { field = value; invalidate() } }

    override fun onDraw(canvas: Canvas) {
        val density = resources.displayMetrics.density
        val radius = minOf(width, height) * .39f
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        paint.style = Paint.Style.FILL
        paint.color = when {
            icon == LiveDockIcon.End -> Color.argb(66, 255, 118, 140)
            selectedState -> blendColor(tint, Color.BLACK, .38f)
            else -> blendColor(tint, Color.WHITE, .45f) and 0x2EFFFFFF
        }
        canvas.drawRoundRect(-radius, -radius, radius, radius, 14f * density, 14f * density, paint)
        val glyphScale = if (icon == LiveDockIcon.Text) .63f * density else density
        canvas.scale(glyphScale, glyphScale)
        paint.style = Paint.Style.STROKE
        paint.color = if (icon == LiveDockIcon.End) Color.rgb(255, 186, 198) else Color.rgb(225, 238, 255)
        paint.strokeWidth = 1.75f
        paint.strokeCap = Paint.Cap.ROUND
        fun line(x: Float, y: Float, u: Float, v: Float) = canvas.drawLine(x, y, u, v, paint)
        when (icon) {
            LiveDockIcon.Camera -> {
                canvas.drawRoundRect(-10f, -6f, 3f, 6f, 2f, 2f, paint)
                line(3f, -2f, 9f, -6f); line(9f, -6f, 9f, 6f); line(9f, 6f, 3f, 2f)
            }
            LiveDockIcon.Screen -> {
                canvas.drawRoundRect(-10f, -7f, 10f, 6f, 2f, 2f, paint)
                line(-4f, 9f, 4f, 9f); line(0f, 3f, 0f, -4f)
                line(-3f, -1f, 0f, -4f); line(0f, -4f, 3f, -1f)
            }
            LiveDockIcon.Attach -> { line(-6f, 0f, 6f, 0f); line(0f, -6f, 0f, 6f) }
            LiveDockIcon.Text -> {
                canvas.drawRoundRect(-10f, -6f, 10f, 6f, 2f, 2f, paint)
                for (x in -6..6 step 4) { line(x.toFloat(), -2f, x + .8f, -2f) }
                line(-4f, 2f, 4f, 2f)
            }
            LiveDockIcon.Mic -> {
                canvas.drawRoundRect(-3f, -9f, 3f, 3f, 3f, 3f, paint)
                canvas.drawArc(-6f, -5f, 6f, 6f, 0f, 180f, false, paint)
                line(0f, 6f, 0f, 10f)
                if (selectedState) line(-8f, -8f, 8f, 9f)
            }
            LiveDockIcon.End -> { line(-6f, -6f, 6f, 6f); line(6f, -6f, -6f, 6f) }
        }
        canvas.restore()
    }
}
