package dev.ally.device

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RuntimeShader
import android.os.Build
import android.os.SystemClock
import android.view.animation.PathInterpolator

/**
 * The Chief composer's lit "plate": a capsule with a soft radial fill, an inner edge glow in the user's palette,
 * a thin bottom bevel, a travelling shimmer while the Chief is thinking, and a drifting field of tiny diamonds
 * that hugs the top and bottom edges and spills a little outside the capsule ([pad]).
 *
 * The owning view draws it under its children at the pill's position (see [ChiefPanel.dispatchDraw]).
 * Needs API 33 (RuntimeShader); below that [supported] is false and the pill keeps its flat background.
 */
internal class ChiefPlate(private val density: Float) {
    /** How far particles may spill outside the capsule. */
    val pad = 14f * density
    var colors: IntArray = intArrayOf(Color.rgb(66, 133, 244), Color.rgb(155, 114, 203), Color.rgb(46, 196, 232))
    /** 1 while the Chief is working (shimmer sweeps), 0 at rest. Eased per frame. */
    var thinking = false
    var level = 0f
    /** 0..1, set by the appear/morph timelines. */
    var particles = 1f
    /** 0 = circle, 1 = capsule. */
    var shape = 1f
    var alpha = 1f
    var liquid = false

    private val shader = if (Build.VERSION.SDK_INT >= 33) RuntimeShader(SRC) else null
    val supported get() = shader != null
    private val paint = Paint()
    private val origin = SystemClock.uptimeMillis()
    private var shimmer = 0f

    /** Draws the plate centred on ([cx],[cy]) at [w]×[h]. Returns true while it wants another frame. */
    fun draw(c: Canvas, cx: Float, cy: Float, w: Float, h: Float, animate: Boolean): Boolean {
        val s = shader ?: return false
        if (Build.VERSION.SDK_INT < 33 || w <= 1f || h <= 1f || alpha <= 0f) return false
        shimmer += ((if (thinking) 1f else 0f) - shimmer) * .08f
        val fw = w + 2 * pad; val fh = h + 2 * pad
        val t = if (animate) (SystemClock.uptimeMillis() - origin) / 1000f else 2.5f
        s.setFloatUniform("size", fw, fh)
        s.setFloatUniform("extent", w / 2f, h / 2f)
        s.setFloatUniform("pad", pad)
        s.setFloatUniform("dp", density)
        s.setFloatUniform("time", t)
        s.setFloatUniform("shape", shape.coerceIn(0f, 1f))
        s.setFloatUniform("shimmer", shimmer)
        s.setFloatUniform("dots", particles.coerceIn(0f, 1f))
        s.setFloatUniform("level", level.coerceIn(0f, 1f))
        s.setFloatUniform("opacity", alpha.coerceIn(0f, 1f) * (if (liquid) .93f else 1f))
        for (i in 0 until 3) s.setColorUniform("c$i", colors[i % colors.size])
        paint.shader = s
        c.save(); c.translate(cx - fw / 2f, cy - fh / 2f)
        c.drawRect(0f, 0f, fw, fh, paint)
        c.restore()
        return animate && (shimmer > .01f || thinking || particles > 0f)
    }

    companion object {
        /** Quick rise, long settle: the curve used for the composer ↔ Live orb morph. */
        fun emphasized() = PathInterpolator(Path().apply {
            moveTo(0f, 0f)
            cubicTo(.05f, 0f, .133333f, .06f, .166666f, .4f)
            cubicTo(.208333f, .82f, .25f, 1f, 1f, 1f)
        })

        /** Original AGSL; all sizes in pixels, `dp` converts. Output is premultiplied. */
        private const val SRC = """
            uniform float2 size;
            uniform float2 extent;
            uniform float pad;
            uniform float dp;
            uniform float time;
            uniform float shape;
            uniform float shimmer;
            uniform float dots;
            uniform float level;
            uniform float opacity;
            layout(color) uniform half4 c0;
            layout(color) uniform half4 c1;
            layout(color) uniform half4 c2;

            float capsule(float2 p, float2 h) {
                float r = min(h.x, h.y);
                float2 q = abs(p) - h + r;
                return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
            }
            float hash(float2 p) { return fract(sin(dot(p, float2(41.3, 289.1))) * 15731.743); }
            float vnoise(float2 p) {
                float2 i = floor(p); float2 f = fract(p);
                float2 u = f * f * (3. - 2. * f);
                return mix(mix(hash(i), hash(i + float2(1., 0.)), u.x),
                           mix(hash(i + float2(0., 1.)), hash(i + float2(1., 1.)), u.x), u.y);
            }
            // Divergence-free drift: the rotated gradient of a scalar noise field.
            float2 drift(float2 p) {
                float e = .05;
                float a = vnoise(p + float2(0., e)) - vnoise(p - float2(0., e));
                float b = vnoise(p + float2(e, 0.)) - vnoise(p - float2(e, 0.));
                return float2(a, -b) / (2. * e);
            }

            half4 main(float2 fc) {
                float2 p = fc - size * .5;
                float m = min(extent.x, extent.y);
                float2 h = mix(float2(m), extent, shape);
                float d = capsule(p, h);
                float inside = 1. - smoothstep(-.75, .75, d);
                float2 uv = (p + h) / max(2. * h, float2(1.));

                // Body: dark glass, slightly lighter near the top centre.
                float g = length((uv - float2(.5, .15)) / float2(.7, .85));
                half3 body = mix(half3(.19, .20, .25), half3(.10, .105, .135), smoothstep(.1, 1.05, g));
                half3 hue = mix(mix(c0.rgb, c1.rgb, smoothstep(0., .6, uv.x)), c2.rgb, smoothstep(.5, 1., uv.x));
                float sway = .5 + .5 * sin(time * .45 + uv.x * 2.6);
                half3 lit = mix(hue, mix(c1.rgb, c2.rgb, sway), .35);

                // Inner edge light, stronger with voice level.
                float edge = exp(min(d, 0.) / (9. * dp));
                body += lit * edge * (.20 + .28 * level);
                // Thin bevel along the bottom rim.
                float bevel = exp(-abs(d + 1.6 * dp) / (1.2 * dp)) * smoothstep(.45, 1., uv.y);
                body += half3(.9, .92, 1.) * bevel * .10;
                // Thinking: an arch of light sweeping left to right.
                float head = fract(time * .42) * 1.9 - .45;
                float arch = clamp((uv.x - head) / .7 + .5, 0., 1.);
                arch = pow(sin(arch * 3.14159), 3.) * (.65 + .35 * (1. - uv.y));
                body += mix(c0.rgb, c2.rgb, uv.x) * arch * shimmer * .42;

                float a = inside * .97;
                half3 col = body * a;

                // Diamond grid, staggered by a 45° turn, carried along by the drift field.
                float cell = 7. * dp;
                float2 q = fc / cell;
                q = float2(q.x + q.y, q.y - q.x) * .7071;
                float2 flow = drift(fc / (36. * dp) + float2(time * .06, -time * .045));
                q += clamp(flow * .45, -1.4, 1.4);
                float2 id = floor(q);
                float2 f = fract(q) - .5;
                float rnd = hash(id);
                float r = mix(.05, .13, rnd) * (1. + .5 * level);
                float dia = (1. - smoothstep(r, r + .07, abs(f.x) + abs(f.y))) * step(.35, hash(id + 7.1));
                // Only near the top and bottom edges, fading inward and outward.
                float band = smoothstep(-8. * dp, 0., d) * (1. - smoothstep(0., pad * .7, d));
                float poles = smoothstep(.25, .85, abs(p.y) / max(h.y, 1.));
                float twinkle = .45 + .55 * sin(time * (1.2 + rnd * 1.6) + rnd * 6.283);
                float da = dia * band * poles * max(twinkle, 0.) * dots * (.45 + .45 * level);
                half3 dc = mix(mix(c0.rgb, c1.rgb, rnd), half3(1.), .35);
                col += dc * da * (1. - a * .4);
                a = a + da * (1. - a);
                return half4(col, a) * opacity;
            }
        """
    }
}
