package dev.ally.device

import android.graphics.Color

/** The user's three-color Ally palette (phone look, or the PC's while "Match PC" is on), with a blue fallback. */
internal fun allyPalette(colors: List<Int>?): IntArray =
    colors?.takeIf { it.size >= 3 }?.take(3)?.toIntArray() ?: intArrayOf(Color.rgb(46, 120, 255), Color.rgb(120, 92, 255), Color.rgb(90, 210, 255))

internal fun blendColor(a: Int, b: Int, t: Float): Int {
    val k = t.coerceIn(0f, 1f)
    fun ch(x: Int, y: Int) = (x + (y - x) * k).toInt().coerceIn(0, 255)
    return Color.argb(ch(Color.alpha(a), Color.alpha(b)), ch(Color.red(a), Color.red(b)), ch(Color.green(a), Color.green(b)), ch(Color.blue(a), Color.blue(b)))
}
