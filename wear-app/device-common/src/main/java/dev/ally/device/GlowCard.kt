package dev.ally.device

import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ColorFilter
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.LinearGradient
import android.graphics.PixelFormat
import android.graphics.PorterDuff
import android.graphics.PorterDuffXfermode
import android.graphics.Shader
import android.graphics.RectF
import android.graphics.SweepGradient
import android.graphics.drawable.Drawable

/**
 * The Chief card's 3-layer rim: a soft blurred bloom just outside the card, a crisp 2dp sweep-gradient stroke
 * flush with the card edge, and an opaque fill inset 1.75dp (a 0.25dp overlap under the stroke so no seam shows).
 * Colors come from the user's selected Ally palette, and [phase] turns the sweep. [level] (0..1) brightens the bloom.
 * [glow] (0..1) lights the colored rim; at 0 only a faint neutral hairline remains. [reveal] (0..1) uncovers the
 * colored rim from the bottom edge upward behind a soft front.
 */
internal class GlowCardDrawable(private val density: Float) : Drawable() {
    /** Space around the card for the bloom; the owning view pads its content by this much. */
    val bloomPad = 9f * density
    var radius = 30f * density
    var colors: IntArray = intArrayOf(Color.rgb(66,133,244), Color.rgb(155,114,203), Color.rgb(46,196,232))
        set(value) { if (!field.contentEquals(value)) { field = value; shaderFor = -1 to -1 } }
    var phase = 0f
    var level = 0f
    var glow = 1f
    var reveal = 1f
    /** Extra bloom (0..1) for the brief flash when the panel is summoned. */
    var flare = 0f
    /** A blurred copy of the screen behind the card; when set, the fill frosts it instead of covering it. */
    var backdrop: FrostedBackdrop? = null
    /** Where this drawable's origin sits on screen, so [backdrop] lines up with what's really behind. */
    var screenX = 0f
    var screenY = 0f
    var frostTop = Color.argb(168, 24, 25, 32)
    var frostBottom = Color.argb(196, 12, 13, 18)
    private val backdropPaint = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
    private val clip = android.graphics.Path()
    var fillTop = Color.rgb(22,22,25)
    var fillBottom = Color.rgb(9,9,11)

    private val card = RectF(); private val stroke = RectF(); private val fill = RectF()
    private val strokeW = 2f * density
    private val bloomPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { maskFilter = BlurMaskFilter(7f * density, BlurMaskFilter.Blur.NORMAL) }
    private val strokePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = strokeW }
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val hairPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 1f * density; color = Color.argb(26, 255, 255, 255) }
    private val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { xfermode = PorterDuffXfermode(PorterDuff.Mode.DST_IN) }
    private var sweep: SweepGradient? = null
    private var shaderFor = -1 to -1
    private val spin = Matrix()

    override fun draw(c: Canvas) {
        val b = bounds
        card.set(b.left + bloomPad, b.top + bloomPad, b.right - bloomPad, b.bottom - bloomPad)
        if (card.width() <= 0f || card.height() <= 0f) return
        val cx = card.centerX(); val cy = card.centerY()
        if (sweep == null || shaderFor != (b.width() to b.height())) {
            val stops = colors + colors.first()
            sweep = SweepGradient(cx, cy, stops, null); shaderFor = b.width() to b.height()
        }
        spin.setRotate(phase, cx, cy); sweep!!.setLocalMatrix(spin)
        stroke.set(card); stroke.inset(strokeW / 2f, strokeW / 2f)
        // 1. A neutral hairline keeps the card's edge when the rim is dark
        c.drawRoundRect(stroke, radius - strokeW / 2f, radius - strokeW / 2f, hairPaint)
        // 2. Bloom and colored stroke, uncovered from the bottom by [reveal]
        val lit = glow.coerceIn(0f, 1f); val up = reveal.coerceIn(0f, 1f)
        if (lit > .004f && up > 0f) {
            val masked = up < 1f
            val layer = if (masked) c.saveLayer(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), b.bottom.toFloat(), null) else -1
            bloomPaint.shader = sweep
            bloomPaint.alpha = (255 * lit * (.30f + .45f * level.coerceIn(0f, 1f) + .55f * flare.coerceIn(0f, 1f))).toInt().coerceIn(0, 255)
            c.drawRoundRect(card, radius, radius, bloomPaint)
            strokePaint.shader = sweep
            strokePaint.alpha = (255 * lit).toInt().coerceIn(0, 255)
            c.drawRoundRect(stroke, radius - strokeW / 2f, radius - strokeW / 2f, strokePaint)
            if (masked) {
                val h = b.height().toFloat(); val soft = h * .35f
                val front = b.bottom - up * (h + soft)
                maskPaint.shader = LinearGradient(0f, front, 0f, front + soft, Color.TRANSPARENT, Color.BLACK, Shader.TileMode.CLAMP)
                c.drawRect(b.left.toFloat(), b.top.toFloat(), b.right.toFloat(), b.bottom.toFloat(), maskPaint)
                c.restoreToCount(layer)
            }
        }
        // 3. Opaque fill, concentric radius
        val inset = strokeW - .25f * density
        fill.set(card); fill.inset(inset, inset)
        val frost = backdrop?.takeIf { !it.bitmap.isRecycled }
        if (frost != null) {
            c.save(); clip.reset(); clip.addRoundRect(fill, radius - inset, radius - inset, android.graphics.Path.Direction.CW); c.clipPath(clip)
            c.translate(-screenX, -screenY); c.scale(frost.scale, frost.scale)
            c.drawBitmap(frost.bitmap, 0f, 0f, backdropPaint)
            c.restore()
        }
        fillPaint.shader = android.graphics.LinearGradient(0f, fill.top, 0f, fill.bottom, if (frost != null) frostTop else fillTop, if (frost != null) frostBottom else fillBottom, android.graphics.Shader.TileMode.CLAMP)
        c.drawRoundRect(fill, radius - inset, radius - inset, fillPaint)
    }

    override fun setAlpha(alpha: Int) {}
    override fun setColorFilter(colorFilter: ColorFilter?) {}
    @Deprecated("Deprecated in Java") override fun getOpacity() = PixelFormat.TRANSLUCENT
}
