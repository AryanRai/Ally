package dev.ally.device

/** Agent chats Ally can open, as `provider:sessionId`; mirrors the desktop's `CHAT_KEY_RE` (agent/providers.ts). */
object ChatKey {
    /** Provider id to display name, in menu order. */
    val providers = linkedMapOf("claude" to "Claude Code", "codex" to "Codex", "antigravity" to "Antigravity", "grok" to "Grok Build")
    private const val ids = "claude|codex|antigravity|grok"
    val pattern = Regex("($ids):[\\w.-]{1,200}")
    /** A bare session id, or one with its provider prefix. */
    val loose = Regex("(?:(?:$ids):)?[A-Za-z0-9_.-]{1,200}")
    fun valid(key: String) = pattern.matches(key)
    fun label(provider: String) = providers[provider] ?: provider.replaceFirstChar { it.uppercase() }
    /** Short name for chips and cards. */
    /** One colour per engine (ARGB), so a chat's engine reads at a glance on every surface. Not brand marks. */
    fun color(provider: String): Long = when (provider) {
        "claude" -> 0xFFE3906F    // clay
        "codex" -> 0xFF72A7FF     // sky
        "antigravity" -> 0xFFB79CFF // violet
        "grok" -> 0xFFC8CDD6      // silver
        else -> 0xFF99999E
    }
    fun short(provider: String) = when (provider) { "claude" -> "Claude"; "codex" -> "Codex"; "antigravity" -> "Antigravity"; "grok" -> "Grok"; else -> label(provider) }
}
