package dev.ally.phone.codex

import android.content.Context
import dev.ally.device.DeviceLink

/**
 * Where new Codex work runs. Decided before anything is sent: a send that already went to the PC is
 * never re-sent here, and existing chats keep the runtime that owns them (no forks, no provider switch).
 * - auto: the PC while it is connected, otherwise Codex on this phone (when signed in).
 * - phone: always this phone; the PC, when connected, is only a tool (desktop_chats, reviewed handoffs).
 * - pc: always the PC, as before.
 */
object PhoneEngine {
    const val KEY = "phone.engine"
    val modes = listOf("auto", "phone", "pc")
    fun mode(c: Context) = DeviceLink.prefs(c).getString(KEY, "auto")!!.takeIf { it in modes } ?: "auto"
    fun set(c: Context, mode: String) { require(mode in modes); DeviceLink.prefs(c).edit().putString(KEY, mode).apply() }
    /** Pure policy, for tests. */
    fun runsOnPhone(mode: String, pcConnected: Boolean, phoneReady: Boolean) = phoneReady && (mode == "phone" || (mode == "auto" && !pcConnected))
    fun pcConnected() = DeviceLink.status.value == "Connected"
    fun phoneReady(c: Context) = PhoneCodex.available(c) && PhoneCodex.knownSignedIn(c)
    fun runsOnPhone(c: Context) = runsOnPhone(mode(c), pcConnected(), phoneReady(c))
    fun label(mode: String) = when (mode) { "phone" -> "This phone"; "pc" -> "PC"; else -> "Auto" }
}
