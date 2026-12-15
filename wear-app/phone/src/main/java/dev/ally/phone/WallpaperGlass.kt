package dev.ally.phone

import android.app.Activity
import android.graphics.drawable.ColorDrawable
import android.os.Build
import android.view.WindowManager
import androidx.compose.ui.graphics.toArgb
import java.util.function.Consumer

/** Android 12+ can blur the wallpaper behind the app; older phones keep the solid dark look. */
internal val GLASS_SUPPORTED = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

/**
 * The Liquid glass theme's background (from the Liquid Glass experiment): the window is see-through
 * (theme `AllyMainGlass`), shows the wallpaper and frosts it with Android 12+ background blur under a
 * dark tint. Off, the same window paints solid Ink, so it looks exactly like before. When the system
 * turns blur off (battery saver, some devices) the wallpaper stays under a heavier tint so text reads.
 */
internal class WallpaperGlass(private val activity: Activity) {
    private var listener: Consumer<Boolean>? = null
    private val tint = ColorDrawable(Ink.toArgb())
    private var on = false

    fun set(enabled: Boolean) {
        val window = activity.window
        window.decorView // setBackgroundBlurRadius needs the decor; it is created lazily.
        on = enabled && GLASS_SUPPORTED
        // The window format follows the background's opacity when it is set, so tint first, then set it,
        // and pin the format: a solid Ink drawable would otherwise make the window opaque (wallpaper hidden).
        tint.color = if (on) Ink.copy(alpha = TINT_PLAIN).toArgb() else Ink.toArgb()
        window.setBackgroundDrawable(tint)
        window.setFormat(if (on) android.graphics.PixelFormat.TRANSLUCENT else android.graphics.PixelFormat.OPAQUE)
        // Newer Android can still treat the activity as occluding (wallpaper not composed) despite the
        // translucent theme; say so explicitly. Off, it occludes again so nothing behind is drawn.
        runCatching { activity.setTranslucent(on) }
        if (on) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
            window.statusBarColor = android.graphics.Color.TRANSPARENT
            window.navigationBarColor = android.graphics.Color.TRANSPARENT
            if (listener == null) {
                val update = Consumer<Boolean> { blur -> if (on) apply(blur) }
                listener = update
                activity.windowManager.addCrossWindowBlurEnabledListener(activity.mainExecutor, update)
            }
            apply(activity.windowManager.isCrossWindowBlurEnabled)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WALLPAPER)
            tint.color = Ink.toArgb()
            window.clearFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
            window.statusBarColor = Ink.toArgb()
            window.navigationBarColor = Ink.toArgb()
        }
    }

    private fun apply(blur: Boolean) {
        if (!GLASS_SUPPORTED) return
        tint.color = Ink.copy(alpha = if (blur) TINT_BLUR else TINT_PLAIN).toArgb()
        // Blur-behind, not the window background blur: on Pixel (API 37) the background blur samples
        // black instead of the wallpaper, while blur-behind frosts the wallpaper as intended.
        val window = activity.window
        if (blur) window.addFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND) else window.clearFlags(WindowManager.LayoutParams.FLAG_BLUR_BEHIND)
        window.attributes = window.attributes.apply { blurBehindRadius = if (blur) (BLUR_DP * activity.resources.displayMetrics.density).toInt() else 0 }
    }

    fun detach() {
        if (!GLASS_SUPPORTED) return
        listener?.let { activity.windowManager.removeCrossWindowBlurEnabledListener(it) }
        listener = null
    }

    private companion object {
        const val BLUR_DP = 60f
        const val TINT_BLUR = 0.45f
        const val TINT_PLAIN = 0.82f
    }
}
