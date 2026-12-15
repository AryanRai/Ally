package dev.ally.device

import android.content.Context
import android.os.Build
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.VibrationEffect.Composition
import android.os.VibratorManager

/** Assistant haptic cues: the composed primitives Pixel's actuator renders cleanly, quiet when unsupported. */
internal object AssistantHaptics {
    enum class Cue { INVOKE, LIVE_START, MIC, MUTE, END }

    fun play(context: Context, cue: Cue) {
        if (Build.VERSION.SDK_INT < 33) return
        val vibrator = context.getSystemService(VibratorManager::class.java)?.defaultVibrator ?: return
        if (!vibrator.hasVibrator()) return
        val steps: List<Triple<Int, Float, Int>> = when (cue) {
            // The power long-press already buzzed in SystemUI: keep the invoke light so it isn't a double thump.
            Cue.INVOKE -> listOf(Triple(Composition.PRIMITIVE_LOW_TICK, .5f, 0), Triple(Composition.PRIMITIVE_TICK, .75f, 45))
            Cue.LIVE_START -> listOf(Triple(Composition.PRIMITIVE_SLOW_RISE, .6f, 0), Triple(Composition.PRIMITIVE_CLICK, .85f, 30), Triple(Composition.PRIMITIVE_TICK, .5f, 55))
            Cue.MIC -> listOf(Triple(Composition.PRIMITIVE_CLICK, .65f, 0), Triple(Composition.PRIMITIVE_TICK, .45f, 35))
            Cue.MUTE -> listOf(Triple(Composition.PRIMITIVE_TICK, .5f, 0))
            Cue.END -> listOf(Triple(Composition.PRIMITIVE_QUICK_FALL, .65f, 0), Triple(Composition.PRIMITIVE_THUD, .45f, 35))
        }
        if (!vibrator.areAllPrimitivesSupported(*steps.map { it.first }.toIntArray())) return
        val composition = VibrationEffect.startComposition()
        steps.forEach { (primitive, scale, delay) -> composition.addPrimitive(primitive, scale, delay) }
        val usage = if (cue == Cue.MIC || cue == Cue.MUTE) VibrationAttributes.USAGE_TOUCH else VibrationAttributes.USAGE_HARDWARE_FEEDBACK
        runCatching { vibrator.vibrate(composition.compose(), VibrationAttributes.Builder().setUsage(usage).build()) }
    }
}
