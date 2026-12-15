package dev.ally.device

import android.graphics.RuntimeShader
import android.os.Build
import androidx.compose.animation.core.*
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The desktop window glow (`WindowGlow` / `AnimatedPanelGlowWeb`) for phone and watch:
 * the palette orbits the screen edge and fades inward. Same style ids and 0–1
 * intensity as the desktop, so a synced PC look renders the same halo here.
 */
data class HaloParams(val width: Float, val speed: Float, val band: Float, val pulse: Float, val tint: Color?)

fun haloParams(style: String): HaloParams = when (style) {
    "violet-bloom" -> HaloParams(1.25f, .8f, .35f, 0f, Color(0xff8b5cf6))
    "nebula" -> HaloParams(1.6f, .55f, .3f, .15f, null)
    "neon-pulse" -> HaloParams(.7f, 1.2f, .6f, .45f, null)
    "cloud" -> HaloParams(1.5f, .7f, .25f, .1f, null)
    "spotlight" -> HaloParams(.9f, 1f, .9f, 0f, null)
    else -> HaloParams(1f, 1f, .45f, 0f, null)
}

private const val SHADER = """
uniform float2 size;
uniform float radius;
uniform float isRound;
uniform float width;
uniform float phase;
uniform float band;
uniform float alpha;
layout(color) uniform half4 c0;
layout(color) uniform half4 c1;
layout(color) uniform half4 c2;

float box(float2 p, float2 b, float r) {
    float2 q = abs(p) - b + r;
    return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

half4 main(float2 xy) {
    float2 p = xy - size * 0.5;
    float d = isRound > 0.5 ? length(p) - min(size.x, size.y) * 0.5 : box(p, size * 0.5, radius);
    float inward = max(-d, 0.0);
    float a = fract(atan(p.y, p.x) / 6.2831853 + 0.5 + phase);
    half3 col = a < 0.3333 ? mix(c0.rgb, c1.rgb, a * 3.0)
        : a < 0.6667 ? mix(c1.rgb, c2.rgb, (a - 0.3333) * 3.0) : mix(c2.rgb, c0.rgb, (a - 0.6667) * 3.0);
    float sweep = 0.5 + 0.5 * cos(6.2831853 * (a - 0.5));
    float lit = mix(1.0, pow(sweep, 1.0 + band * 6.0), band);
    float fall = exp(-inward / width) + 0.35 * exp(-inward / (width * 3.5));
    float k = clamp(fall * lit * alpha, 0.0, 1.0);
    return half4(col * k, k);
}
"""

/** Draws nothing when inactive or intensity is 0; animation stops with reduced motion. */
@Composable
fun HaloGlow(
    active: Boolean, colors: List<Color>, style: String, intensity: Float,
    modifier: Modifier = Modifier, cornerRadius: Dp = 28.dp, round: Boolean = false, reducedMotion: Boolean = false,
) {
    val fade by animateFloatAsState(if (active && intensity > 0f) 1f else 0f, tween(520), label = "halo fade")
    if (fade <= 0f || colors.size < 3) return
    val params = remember(style) { haloParams(style) }
    val phase = if (reducedMotion) 0f else {
        val t = rememberInfiniteTransition(label = "halo")
        val v by t.animateFloat(0f, 1f, infiniteRepeatable(tween((4000 / params.speed).toInt(), easing = LinearEasing)), label = "halo phase")
        v
    }
    val pulse = if (reducedMotion || params.pulse == 0f) 1f else {
        val t = rememberInfiniteTransition(label = "halo pulse")
        val v by t.animateFloat(1f - params.pulse, 1f, infiniteRepeatable(tween(1400), RepeatMode.Reverse), label = "pulse")
        v
    }
    val shown = remember(colors, params) { colors.take(3).map { c -> params.tint?.let { lerp(c, it, .35f) } ?: c } }
    val radiusPx = with(LocalDensity.current) { cornerRadius.toPx() }
    val widthPx = with(LocalDensity.current) { 22.dp.toPx() } * params.width
    val alpha = (intensity.coerceIn(0f, 1.5f) * fade * pulse * .85f)
    if (Build.VERSION.SDK_INT >= 33) {
        val shader = remember { RuntimeShader(SHADER) }
        val brush = remember(shader) { ShaderBrush(shader) }
        Canvas(modifier) {
            shader.setFloatUniform("size", size.width, size.height)
            shader.setFloatUniform("radius", radiusPx)
            shader.setFloatUniform("isRound", if (round) 1f else 0f)
            shader.setFloatUniform("width", widthPx)
            shader.setFloatUniform("phase", phase)
            shader.setFloatUniform("band", params.band)
            shader.setFloatUniform("alpha", alpha)
            shader.setColorUniform("c0", shown[0].toArgb())
            shader.setColorUniform("c1", shown[1].toArgb())
            shader.setColorUniform("c2", shown[2].toArgb())
            drawRect(brush)
        }
    } else Canvas(modifier) { fallbackHalo(shown, phase, alpha, radiusPx, widthPx, round) }
}

/** API 30–32: layered sweep strokes approximate the shader. */
private fun DrawScope.fallbackHalo(colors: List<Color>, phase: Float, alpha: Float, radius: Float, width: Float, round: Boolean) {
    // Rotate the colours, not the shape: shift where the sweep starts.
    val n = colors.size; val shift = (phase * n).toInt() % n
    val turned = List(n) { colors[(it + shift) % n] }
    val brush = Brush.sweepGradient(turned + turned.first(), center)
    run {
        listOf(1f to .5f, 2.2f to .22f, 4f to .1f).forEach { (w, a) ->
            val stroke = width * w * .5f
            if (round) drawCircle(brush, size.minDimension / 2 - stroke / 2, center, alpha * a, Stroke(stroke))
            else drawRoundRect(brush, Offset(stroke / 2, stroke / 2), Size(size.width - stroke, size.height - stroke),
                CornerRadius(radius), alpha * a, Stroke(stroke))
        }
    }
}
