package dev.ally.phone

import android.content.SharedPreferences
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.toArgb

internal enum class OrbStyle(val label: String) { ENERGY("Energy"), SIRI("Siri"), CLOUD("Cloud wave"), PIXEL("Pixel") }
internal enum class OrbPalette(val label: String, val colors: List<Color>) {
    SUNSET("Sunset", listOf(Color(0xffff6b35), Color(0xfff72585), Color(0xffffb347))),
    DEFAULT("Default", listOf(Color(0xff4d80ff), Color(0xffff4d80), Color(0xff80ff4d))),
    AURORA("Aurora", listOf(Color(0xff00d4aa), Color(0xff7b61ff), Color(0xffff6ec7))),
    OCEAN("Ocean", listOf(Color(0xff0077b6), Color(0xff00b4d8), Color(0xff90e0ef))),
}
internal enum class GlowLevel(val label: String, val strength: Float) { OFF("Off", 0f), LOW("Low", .45f), MEDIUM("Medium", 1f), HIGH("High", 1.5f) }

/** Local appearance only; never changes pairing, permissions or other devices. */
internal data class PhoneLook(
    val style: OrbStyle = OrbStyle.ENERGY,
    val palette: OrbPalette = OrbPalette.OCEAN,
    val glow: GlowLevel = GlowLevel.MEDIUM,
    val listeningEyes: Boolean = true,
    val reducedMotion: Boolean = false,
    val backdrop: Boolean = true,
    /** The PC palette while "Match PC" is on; the preset otherwise. */
    val colorsOverride: List<Color>? = null,
    /** The PC halo glow style (desktop PanelGlowStyle id). */
    val glowStyle: String = "default",
    /** Liquid glass theme: the wallpaper shows through, frosted, and controls turn to glass (Android 12+). */
    val liquidGlass: Boolean = false,
) {
    val colors: List<Color> get() = colorsOverride ?: palette.colors

    /** Style, palette and glow follow the PC; motion and eyes stay this device's choice. */
    fun synced(pc: dev.ally.device.PcLook?): PhoneLook = if (pc == null) copy(colorsOverride = null, glowStyle = "default") else copy(
        style = OrbStyle.entries.find { it.name == pc.orbName } ?: style,
        glow = GlowLevel.entries.find { it.name == pc.glowLevel } ?: glow,
        colorsOverride = pc.colors.map { Color(it) },
        glowStyle = pc.glowStyle,
    )

    fun save(prefs: SharedPreferences) {
        prefs.edit().putString("phone.look.style", style.name).putString("phone.look.palette", palette.name)
            .putString("phone.look.glow", glow.name).putBoolean("phone.look.eyes", listeningEyes)
            .putBoolean("phone.look.reducedMotion", reducedMotion).putBoolean("phone.look.backdrop", backdrop).putBoolean("phone.look.glass", liquidGlass).apply()
    }
    companion object {
        fun load(prefs: SharedPreferences) = PhoneLook(
            style = OrbStyle.entries.find { it.name == prefs.getString("phone.look.style", null) } ?: OrbStyle.ENERGY,
            palette = OrbPalette.entries.find { it.name == prefs.getString("phone.look.palette", null) } ?: OrbPalette.OCEAN,
            glow = GlowLevel.entries.find { it.name == prefs.getString("phone.look.glow", null) } ?: GlowLevel.MEDIUM,
            listeningEyes = prefs.getBoolean("phone.look.eyes", true),
            reducedMotion = prefs.getBoolean("phone.look.reducedMotion", false),
            backdrop = prefs.getBoolean("phone.look.backdrop", true),
            liquidGlass = prefs.getBoolean("phone.look.glass", false),
        ).synced(dev.ally.device.SharedLook.active(prefs))
    }
}

internal val LocalPhoneLook = staticCompositionLocalOf { PhoneLook() }

/** The look the chat input's orb and the Chief overlay draw with: this phone's, or the PC's while "Match PC" is on. */
internal fun liveLook(context: android.content.Context): dev.ally.device.AssistantHaloAppearance =
    PhoneLook.load(dev.ally.device.DeviceLink.prefs(context)).let { look ->
        dev.ally.device.AssistantHaloAppearance(look.style.name, look.colors.map { it.toArgb() }, look.listeningEyes)
    }

/** The same look as a three-color palette, for glass tints. */
internal fun livePalette(context: android.content.Context): IntArray = dev.ally.device.allyPalette(liveLook(context).colors)

/** Whether this phone follows the PC look, and how to change that. */
internal data class LookMatch(val on: Boolean = false, val available: Boolean = false, val set: (Boolean) -> Unit = {})
internal val LocalLookMatch = staticCompositionLocalOf { LookMatch() }
