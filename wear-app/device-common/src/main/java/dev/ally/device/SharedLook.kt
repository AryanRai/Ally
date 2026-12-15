package dev.ally.device

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

/**
 * The desktop's orb style, palette and halo glow, as the PC last published it
 * (`look` on the device socket). Phone and watch render from it while
 * "Match PC" is on; it never changes pairing, permissions or chats.
 */
data class PcLook(
    /** energy-orb | siri-orb | cloud-wave-orb | agent-avatar */
    val orbStyle: String,
    /** Three ARGB colors. */
    val colors: List<Int>,
    /** default | violet-bloom | nebula | neon-pulse | cloud | spotlight */
    val glowStyle: String,
    /** 0–100 */
    val glowIntensity: Int,
    val responseGlow: Boolean,
    val inputGlow: Boolean,
) {
    /** The phone/watch orb enum name for this desktop style. */
    val orbName get() = when (orbStyle) { "siri-orb" -> "SIRI"; "cloud-wave-orb" -> "CLOUD"; "agent-avatar" -> "PIXEL"; else -> "ENERGY" }
    /** OFF / LOW / MEDIUM / HIGH, matching the device glow levels. */
    val glowLevel get() = when {
        !responseGlow || glowIntensity <= 0 -> "OFF"
        glowIntensity < 40 -> "LOW"
        glowIntensity < 80 -> "MEDIUM"
        else -> "HIGH"
    }

    companion object {
        private val ORB = setOf("energy-orb", "siri-orb", "cloud-wave-orb", "agent-avatar")
        private val HEX = Regex("^#[0-9a-fA-F]{6}$")

        fun parse(json: JSONObject?): PcLook? {
            json ?: return null
            val style = json.optString("orbStyle")
            val raw = json.optJSONArray("colors") ?: return null
            val colors = (0 until raw.length()).map { raw.optString(it) }.filter { HEX.matches(it) }
                .map { (0xff000000 or it.substring(1).toLong(16)).toInt() }
            if (style !in ORB || colors.size < 3) return null
            return PcLook(style, colors.take(3), json.optString("glowStyle", "default").ifBlank { "default" },
                json.optInt("glowIntensity", 65).coerceIn(0, 100), json.optBoolean("responseGlow", true), json.optBoolean("inputGlow", true))
        }
    }

    fun toJson(): JSONObject = JSONObject().put("orbStyle", orbStyle)
        .put("colors", org.json.JSONArray(colors.map { "#%06X".format(it and 0xffffff) }))
        .put("glowStyle", glowStyle).put("glowIntensity", glowIntensity)
        .put("responseGlow", responseGlow).put("inputGlow", inputGlow)
}

object SharedLook {
    private const val KEY = "ally.pcLook"
    const val MATCH_KEY = "ally.look.matchPc"
    private val current = MutableStateFlow<PcLook?>(null)
    private var loaded = false
    val state: StateFlow<PcLook?> get() = current

    fun load(c: Context): PcLook? = load(DeviceLink.prefs(c))
    fun load(prefs: SharedPreferences): PcLook? {
        if (!loaded) {
            loaded = true
            current.value = runCatching { PcLook.parse(JSONObject(prefs.getString(KEY, null) ?: return null)) }.getOrNull()
        }
        return current.value
    }

    /** The PC look to render, or null when there is none or "Match PC" is off. */
    fun active(prefs: SharedPreferences): PcLook? = if (matching(prefs)) load(prefs) else null

    /** Whether this device follows the PC look (default on). */
    fun matching(prefs: SharedPreferences) = prefs.getBoolean(MATCH_KEY, true)
    fun matching(c: Context) = matching(DeviceLink.prefs(c))
    fun setMatching(c: Context, on: Boolean) { DeviceLink.prefs(c).edit().putBoolean(MATCH_KEY, on).apply() }

    fun receive(c: Context, json: JSONObject?) {
        val look = PcLook.parse(json) ?: return
        loaded = true
        if (look == current.value) return
        DeviceLink.prefs(c).edit().putString(KEY, look.toJson().toString()).apply()
        current.value = look
    }
}
