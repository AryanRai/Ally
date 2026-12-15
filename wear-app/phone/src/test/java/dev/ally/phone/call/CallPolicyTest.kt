package dev.ally.phone.call

import org.junit.Assert.*
import org.junit.Test

class CallPolicyTest {
    @Test fun mergesStreamedCaptionsPerSpeaker() {
        var lines = CallPolicy.append(emptyList(), "user", "Check the ")
        lines = CallPolicy.append(lines, "user", "build")
        lines = CallPolicy.append(lines, "assistant", "On it.")
        assertEquals(listOf(CallLine("user", "Check the build"), CallLine("assistant", "On it.")), lines.map { it.copy(text = it.text.trimEnd()) })
        assertSame(lines, CallPolicy.append(lines, "user", "  "))
    }
    @Test fun keepsLastFortyLines() {
        var lines = emptyList<CallLine>()
        repeat(50) { lines = CallPolicy.append(lines, if (it % 2 == 0) "user" else "assistant", "line $it") }
        assertEquals(40, lines.size)
        assertEquals("line 49", lines.last().text)
    }
    @Test fun onlyCallsOverHttpsBridge() {
        assertEquals("wss://ally.example/v1/calls/live?device=phone", CallPolicy.url("https://ally.example/"))
        assertNull(CallPolicy.url("http://ally.example"))
        assertEquals("wss://a/v1/calls/live?device=watch", CallPolicy.url("https://a", "watch"))
    }
    @Test fun silenceHasNoLevel() { assertEquals(0f, CallPolicy.level(ByteArray(320), 320)) }
}
