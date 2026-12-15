package dev.ally.device

import org.json.JSONObject

/** Display metadata never creates an approval; only an actual pending request can block. */
object DeviceAlerts {
    fun notificationId(item: JSONObject): Int = if(kind(item)=="Reply" && chat(item)!=null) ("ally-response:"+chat(item)).hashCode() else item.optString("id").hashCode()
    private val chatKey = ChatKey.pattern
    fun chat(item: JSONObject, knownChats: List<String> = emptyList()): String? {
        item.optString("chatId").takeIf { chatKey.matches(it) }?.let { return it }
        val session = item.optString("sessionId")
        if (chatKey.matches(session)) return session
        val provider = item.optString("provider")
        "$provider:$session".takeIf { chatKey.matches(it) }?.let { return it }
        return knownChats.filter { chatKey.matches(it) && it.substringAfter(':') == session }.distinct().singleOrNull()
    }
    fun kind(item: JSONObject): String = when {
        item.optBoolean("interaction") && item.optString("kind") == "question" -> "Question"
        item.optBoolean("interaction") || item.optBoolean("command") -> "Approval"
        item.optString("kind") == "attention" -> "Needs attention"
        item.optString("kind") == "response" || item.optString("id").startsWith("reply:") -> "Reply"
        else -> "Note"
    }
    /**
     * Notification wording the way ChatGPT and Claude write it: a reply is titled by its chat, with the engine
     * as the small line; a request says which engine is asking and what for. Returns title, text and engine label.
     */
    fun headline(item: JSONObject): Triple<String, String, String?> {
        val provider = chat(item)?.substringBefore(':') ?: item.optString("provider").takeIf { it in ChatKey.providers }
        val engine = provider?.let { ChatKey.label(it) }
        val title = item.optString("title").trim()
        val body = item.optString("body").ifBlank { item.optString("detail") }.trim()
        return when {
            item.optBoolean("authorized") -> Triple("Continue approved action", title.ifBlank { body }, engine)
            item.optBoolean("command") -> Triple("Allow ${item.optString("action").removePrefix("phone_").replace('_', ' ')}?", title.ifBlank { body }, engine)
            kind(item) == "Question" -> Triple("${engine ?: "Ally"} has a question", listOf(title, body).filter { it.isNotBlank() }.distinct().joinToString(" · "), engine)
            kind(item) == "Approval" -> Triple("${engine ?: "Ally"} needs your OK", listOf(title, body).filter { it.isNotBlank() }.distinct().joinToString(" · "), engine)
            kind(item) == "Reply" -> Triple(title.ifBlank { engine ?: "Ally" }, body, engine)
            kind(item) == "Needs attention" -> Triple(title.ifBlank { "${engine ?: "Ally"} needs you" }, body, engine)
            else -> Triple(title.ifBlank { "Ally" }, body, engine)
        }
    }
    fun blocking(item: JSONObject, now: Long = System.currentTimeMillis()): Boolean =
        (item.optBoolean("interaction") && DeviceInteractions.awaiting(item, now)) ||
        ((item.optBoolean("command") || item.optBoolean("authorized")) && item.optLong("expiresAt") > now)
    fun unread(item: JSONObject) = item.optLong("_viewedAt") == 0L
    fun ordered(items: List<JSONObject>, now: Long = System.currentTimeMillis()): List<JSONObject> =
        items.distinctBy { it.optString("id") }.sortedWith(compareByDescending<JSONObject> { blocking(it, now) }
            .thenByDescending { it.optLong("createdAt").takeIf { time -> time > 0 } ?: it.optLong("_receivedAt") })
    fun status(item: JSONObject, now: Long = System.currentTimeMillis()): String = when {
        item.optBoolean("interaction") -> if (DeviceInteractions.awaiting(item,now)) "Waiting for you" else DeviceInteractions.status(item,now)
        item.optBoolean("command") -> if (item.optLong("expiresAt") > now) "Waiting for approval" else "Expired"
        item.optString("kind") == "attention" -> "Open chat to review"
        unread(item) -> "New"
        else -> "Viewed"
    }
}
