package dev.ally.device

import android.graphics.Bitmap
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * A frosted copy of the screen the assistant opened over: shrunk to about 1/12 size, then box-blurred
 * three times (close to a Gaussian). Drawn back scaled up with filtering, it reads as a heavy blur
 * for a few kilobytes and a millisecond of work. The source bitmap is left untouched.
 */
internal class FrostedBackdrop(val bitmap: Bitmap, val scale: Float) {
    fun recycle() = bitmap.recycle()

    companion object {
        fun from(source: Bitmap, shrink: Int = 12, radius: Int = 3): FrostedBackdrop? = runCatching {
            // Hardware bitmaps can't be scaled on the CPU; work from a software copy.
            val shot = if (source.config == Bitmap.Config.HARDWARE) source.copy(Bitmap.Config.ARGB_8888, false) else source
            val w = max(1, (shot.width / shrink.toFloat()).roundToInt()); val h = max(1, (shot.height / shrink.toFloat()).roundToInt())
            val small = Bitmap.createScaledBitmap(shot, w, h, true).let { if (it.isMutable && it.config == Bitmap.Config.ARGB_8888) it else it.copy(Bitmap.Config.ARGB_8888, true).also { c -> if (c !== it) it.recycle() } }
            val px = IntArray(w * h); small.getPixels(px, 0, w, 0, 0, w, h)
            val tmp = IntArray(w * h)
            repeat(3) { boxPass(px, tmp, w, h, radius, horizontal = true); boxPass(tmp, px, w, h, radius, horizontal = false) }
            small.setPixels(px, 0, w, 0, 0, w, h)
            val scale = shot.width / w.toFloat()
            if (shot !== source) shot.recycle()
            FrostedBackdrop(small, scale)
        }.getOrNull()

        /** One box-blur pass along rows or columns, clamping at the edges. */
        private fun boxPass(src: IntArray, dst: IntArray, w: Int, h: Int, r: Int, horizontal: Boolean) {
            val lines = if (horizontal) h else w; val len = if (horizontal) w else h
            val span = 2 * r + 1
            for (line in 0 until lines) {
                fun at(i: Int): Int { val k = i.coerceIn(0, len - 1); return if (horizontal) line * w + k else k * w + line }
                var a = 0; var rr = 0; var g = 0; var b = 0
                for (i in -r..r) { val c = src[at(i)]; a += c ushr 24; rr += (c shr 16) and 255; g += (c shr 8) and 255; b += c and 255 }
                for (i in 0 until len) {
                    dst[at(i)] = ((a / span) shl 24) or ((rr / span) shl 16) or ((g / span) shl 8) or (b / span)
                    val out = src[at(i - r)]; val inn = src[at(i + r + 1)]
                    a += (inn ushr 24) - (out ushr 24); rr += ((inn shr 16) and 255) - ((out shr 16) and 255)
                    g += ((inn shr 8) and 255) - ((out shr 8) and 255); b += (inn and 255) - (out and 255)
                }
            }
        }
    }
}
