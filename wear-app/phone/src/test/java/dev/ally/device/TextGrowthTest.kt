package dev.ally.device

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TextGrowthTest {
    @Test fun glowsOnlyWhileReplyTextGrows() {
        val g = TextGrowth(1000)
        assertFalse("thinking, no text yet", g.update("", 0))
        assertTrue(g.update("Hel", 100))
        assertTrue(g.update("Hello", 700))
        assertTrue(g.update("Hello", 1500))
        assertFalse("paused to think or run a tool", g.update("Hello", 1800))
        assertFalse("new turn clears the reply", g.update("", 2000))
        g.update("Short", 2100)
        assertFalse("unrelated text is not growth", g.update("A different and longer reply", 3500))
    }
}
