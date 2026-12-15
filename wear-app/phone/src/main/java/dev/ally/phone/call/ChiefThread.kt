package dev.ally.phone.call

import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

/** One saved row of the desktop's Chief thread (`/v1/chief/thread`). */
data class ThreadRow(val id: String, val at: Long, val kind: String, val role: String = "", val text: String = "", val via: String = "",
                     val callId: String = "", val device: String = "", val endedAt: Long = 0, val voice: Boolean = false,
                     val chatId: String = "", val title: String = "", val state: String = "")

/** What the thread screen draws, oldest first. */
sealed interface ThreadItem {
    val key: String
    data class Day(val label: String) : ThreadItem { override val key = "day:$label" }
    data class Bubble(val id: String, val role: String, val text: String, val at: Long) : ThreadItem { override val key = id }
    data class Call(val callId: String, val startedAt: Long, val endedAt: Long, val device: String, val lines: List<Bubble>) : ThreadItem { override val key = "call:$callId" }
    /** Work the Chief handed to an agent chat; tapping opens that chat. */
    data class Task(val chatId: String, val title: String, val state: String, val startedAt: Long, val endedAt: Long) : ThreadItem {
        override val key = "task:$chatId"
        val running get() = state == "running"
    }
}

object ChiefThreadLayout {
    fun parse(entries: JSONArray?): List<ThreadRow> = (0 until (entries?.length() ?: 0)).mapNotNull { i ->
        val o = entries!!.optJSONObject(i) ?: return@mapNotNull null
        ThreadRow(o.optString("id"), o.optLong("at"), o.optString("kind"), o.optString("role"), o.optString("text"), o.optString("via"),
            o.optString("callId"), o.optString("device"), o.optLong("endedAt"), o.optBoolean("voice"),
            o.optString("chatId"), o.optString("title"), o.optString("state"))
    }

    /**
     * Sessions where the user spoke become one call card holding their transcript; typed sessions read as
     * plain messages. Rows of [liveCallId] are skipped: the live session shows them as they stream.
     */
    fun items(rows: List<ThreadRow>, liveCallId: String? = null, now: Long = System.currentTimeMillis()): List<ThreadItem> {
        val calls = rows.filter { it.kind == "call" }.associateBy { it.callId }
        val voiceSessions = calls.values.filter { it.voice }.map { it.callId }.toSet()
        val out = mutableListOf<ThreadItem>()
        var lastDay = ""
        fun day(at: Long) { val label = dayLabel(at, now); if (label != lastDay) { lastDay = label; out += ThreadItem.Day(label) } }
        val seen = mutableSetOf<String>()
        rows.sortedBy { it.at }.forEach { row ->
            if (row.callId.isNotBlank() && row.callId == liveCallId) return@forEach
            when {
                row.kind == "message" && row.callId in voiceSessions -> {
                    if (!seen.add(row.callId)) return@forEach
                    val call = calls.getValue(row.callId)
                    day(call.at)
                    val lines = rows.filter { it.kind == "message" && it.callId == row.callId }.sortedBy { it.at }.map { ThreadItem.Bubble(it.id, it.role, it.text, it.at) }
                    out += ThreadItem.Call(call.callId, call.at, call.endedAt, call.device, lines)
                }
                row.kind == "message" -> { day(row.at); out += ThreadItem.Bubble(row.id, row.role, row.text, row.at) }
                row.kind == "task" && row.chatId.isNotBlank() && seen.add("task:" + row.chatId) -> {
                    day(row.at); out += ThreadItem.Task(row.chatId, row.title.ifBlank { "Task" }, row.state, row.at, row.endedAt)
                }
            }
        }
        return out
    }

    fun dayLabel(at: Long, now: Long): String {
        val days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000.0)
        return when {
            days <= 0L -> "Today"
            days == 1L -> "Yesterday"
            days < 7L -> SimpleDateFormat("EEEE", Locale.getDefault()).format(Date(at))
            else -> SimpleDateFormat("d MMM", Locale.getDefault()).format(Date(at))
        }
    }

    private fun startOfDay(t: Long) = Calendar.getInstance().apply {
        timeInMillis = t; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    fun clock(at: Long): String = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date(at))
}
