package dev.ally.device

import androidx.compose.runtime.*
import kotlinx.coroutines.delay

/**
 * Tells "the answer is being written" apart from "thinking or running tools": glows follow new reply text,
 * not the whole turn. [update] returns true when [text] grew from what it saw last.
 */
class TextGrowth(private val holdMs: Long = 1200) {
    private var last = ""
    private var grewAt = 0L
    fun update(text: String, now: Long = System.currentTimeMillis()): Boolean {
        val previous = last
        if (text == previous) return writing(now)
        last = text
        // Shorter or unrelated text is a new turn (or a cleared reply), not new output.
        grewAt = if (text.length > previous.length && text.startsWith(previous.take(64))) now else 0L
        return writing(now)
    }
    fun writing(now: Long = System.currentTimeMillis()) = grewAt > 0 && now - grewAt < holdMs
}

/** Compose form of [TextGrowth]: true while [text] keeps growing, off [holdMs] after it stops. */
@Composable
fun rememberTextGrowing(text: String, holdMs: Long = 1200): Boolean {
    val growth = remember { TextGrowth(holdMs) }
    var writing by remember { mutableStateOf(false) }
    LaunchedEffect(text) {
        writing = growth.update(text)
        if (writing) { delay(holdMs); writing = growth.writing() }
    }
    return writing
}
