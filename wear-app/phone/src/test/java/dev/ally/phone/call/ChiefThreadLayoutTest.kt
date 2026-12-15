package dev.ally.phone.call

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ChiefThreadLayoutTest {
    private val day = 86_400_000L
    private val now = 20 * day + 12 * 3_600_000L
    private fun msg(id: String, at: Long, role: String, call: String, via: String = "voice") = ThreadRow(id, at, "message", role, "text $id", via, call)
    private fun call(id: String, at: Long, voice: Boolean) = ThreadRow("c$id", at, "call", callId = id, device = "phone", endedAt = at + 60_000, voice = voice)

    @Test fun spokenSessionsBecomeOneCallCard() {
        val rows = listOf(call("a", now - 1000, true), msg("1", now - 900, "user", "a"), msg("2", now - 800, "chief", "a"))
        val items = ChiefThreadLayout.items(rows, now = now)
        assertEquals(listOf("Today"), items.filterIsInstance<ThreadItem.Day>().map { it.label })
        val card = items.single { it is ThreadItem.Call } as ThreadItem.Call
        assertEquals(listOf("user", "chief"), card.lines.map { it.role })
    }

    @Test fun typedSessionsReadAsMessages() {
        val rows = listOf(call("t", now - 500, false), msg("1", now - 400, "user", "t", "text"), msg("2", now - 300, "chief", "t", "text"))
        val items = ChiefThreadLayout.items(rows, now = now)
        assertEquals(2, items.filterIsInstance<ThreadItem.Bubble>().size)
        assertTrue(items.none { it is ThreadItem.Call })
    }

    @Test fun liveSessionAndDaysAreHandled() {
        val rows = listOf(msg("old", now - day, "user", "x", "text"), msg("live", now - 10, "user", "live", "text"))
        val items = ChiefThreadLayout.items(rows, liveCallId = "live", now = now)
        assertEquals(listOf("Yesterday"), items.filterIsInstance<ThreadItem.Day>().map { it.label })
        assertEquals(listOf("old"), items.filterIsInstance<ThreadItem.Bubble>().map { it.id })
    }

    @Test fun delegatedTasksBecomeOneCard() {
        val rows = listOf(ThreadRow("t", now - 100, "task", chatId = "claude:abcdefgh-1", title = "Phone: timer", state = "running"),
            msg("m", now - 50, "chief", "On it", "text"))
        val tasks = ChiefThreadLayout.items(rows, now = now).filterIsInstance<ThreadItem.Task>()
        assertEquals(1, tasks.size)
        assertTrue(tasks[0].running)
        assertEquals("claude:abcdefgh-1", tasks[0].chatId)
    }
}
