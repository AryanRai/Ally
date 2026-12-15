package dev.ally.phone

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.ui.Alignment
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ally.device.*
import kotlinx.coroutines.delay

private fun activityTime(ms: Long): String {
    val seconds = (ms / 1000).coerceAtLeast(1)
    return if (seconds >= 60) "${seconds / 60}m ${seconds % 60}s" else "${seconds}s"
}

@Composable
private fun elapsedMs(running: Boolean, startedAt: Long, durationMs: Long): Long {
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(running, startedAt) { while (running && startedAt > 0) { now = System.currentTimeMillis(); delay(1000) } }
    return if (running && startedAt > 0) (now - startedAt).coerceAtLeast(0) else durationMs
}

/**
 * One assistant reply as the desktop shows it: the agent's plan, then text, thinking and tool groups
 * in the order they happened. Older bridges send no reply text in the timeline; those replies keep the
 * activity summary above the text.
 */
@Composable
internal fun AssistantTurn(steps: List<ChatStep>, commentary: List<String>, timeline: List<ChatActivityEntry>, plan: ChatPlan?, text: String,
                           running: Boolean = false, durationMs: Long = 0, startedAt: Long = 0, activity: String = "Working…", requests: List<org.json.JSONObject> = emptyList()) {
    plan?.let { PlanCard(it, running) }
    if (!chatTimelineHasText(timeline)) {
        ChatActivity(steps, commentary, timeline, running, durationMs, startedAt, activity, requests)
        if (text.isNotBlank()) MessageBody(text)
        return
    }
    val blocks = remember(steps, timeline, requests) { chatActivityBlocks(steps, emptyList(), timeline, requests) }
    val elapsed = elapsedMs(running, startedAt, durationMs)
    // Like Claude Code remote control: a finished reply folds everything before its final answer
    // (tools, thinking, working notes) into one "Worked for 2m 10s" row; the answer stays in full.
    val answerStart = blocks.indexOfLast { it.text.isBlank() } + 1
    val summarize = !running && answerStart in 1 until blocks.size && requests.none { DeviceInteractions.awaiting(it) }
    Column(Modifier.fillMaxWidth()) {
        if (summarize) {
            var open by rememberSaveable(blocks.firstOrNull()?.id) { mutableStateOf(false) }
            val folded = blocks.subList(0, answerStart)
            WorkedHeader(open, elapsed, folded.sumOf { it.steps.size }, folded.sumOf { b -> b.steps.count { it.status == "error" } }) { open = !open }
            if (open) FoldedActivity { folded.forEach { block -> key(block.id) { ActivityBlockView(block, false, activity, elapsed) } } }
            blocks.subList(answerStart, blocks.size).forEach { block -> key(block.id) { ActivityBlockView(block, false, activity, elapsed) } }
        } else blocks.forEachIndexed { index, block -> key(block.id) { ActivityBlockView(block, running && index == blocks.lastIndex, activity, elapsed) } }
        if (running && blocks.lastOrNull()?.let { it.steps.isEmpty() && it.thinking.isBlank() } != false) WorkingRow(activity, elapsed)
    }
}

/** Chevron that turns down when its section is open. */
@Composable
private fun Disclosure(open: Boolean, color: Color = Muted) {
    Glyph("chevron", Modifier.size(13.dp).graphicsLayer { rotationZ = if (open) 90f else 0f }, color)
}

/** The one-line summary Claude shows above a finished answer: "Worked for 2m 10s · 14 steps ›". */
@Composable
private fun WorkedHeader(open: Boolean, elapsed: Long, steps: Int, failed: Int, toggle: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier.clip(RoundedCornerShape(8.dp)).clickable(onClick = toggle).padding(vertical = 8.dp, horizontal = 2.dp)) {
        Text(buildString {
            append(if (elapsed > 0) "Worked for ${activityTime(elapsed)}" else "Worked")
            if (steps > 0) append(" · $steps ${if (steps == 1) "step" else "steps"}")
            if (failed > 0) append(" · $failed failed")
        }, color = Muted, fontSize = 13.sp, fontFamily = Geist)
        Disclosure(open)
    }
}

/** Opened activity sits behind a thin rail so it reads as detail, not as part of the answer. */
@Composable
private fun FoldedActivity(content: @Composable ColumnScope.() -> Unit) {
    Column(Modifier.fillMaxWidth().padding(start = 6.dp, bottom = 6.dp)
        .drawBehind { drawLine(Line, Offset(0f, 0f), Offset(0f, size.height), 1.dp.toPx()) }.padding(start = 14.dp), content = content)
}

/** Plain-language verb for a tool, like Claude's "Read", "Ran", "Edited". */
private fun stepVerb(step: ChatStep): String {
    val n = step.name.substringAfterLast("__").lowercase()
    // A bare path reads as its file name, like Claude's "Read ChatActivity.kt".
    val what = step.detail.lineSequence().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
        .let { if (!it.contains(' ') && (it.contains('/') || it.contains('\\'))) it.trimEnd('/', '\\').substringAfterLast('/').substringAfterLast('\\') else it }.take(80)
    val verb = when {
        n in setOf("bash", "shell", "commandexecution", "exec_command", "powershell", "run_shell_command") -> "Ran"
        n in setOf("read", "read_file", "view") -> "Read"
        n in setOf("edit", "write", "multiedit", "filechange", "apply_patch", "write_file", "replace") -> "Edited"
        n in setOf("grep", "glob", "search", "find", "websearch", "web_search", "search_files") -> "Searched"
        n in setOf("webfetch", "fetch", "web_fetch") -> "Fetched"
        n.startsWith("todo") || n == "update_plan" -> "Updated plan"
        n in setOf("task", "agent") -> "Delegated"
        else -> return step.label + if (what.isNotBlank()) " · $what" else ""
    }
    return if (what.isNotBlank() && verb != "Updated plan") "$verb $what" else verb
}

@Composable
private fun WorkingRow(activity: String, elapsed: Long) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 10.dp)) {
        CircularProgressIndicator(Modifier.size(14.dp), color = Muted, strokeWidth = 2.dp)
        Text("${activity.ifBlank { "Working…" }}${if (elapsed > 0) " · ${activityTime(elapsed)}" else ""}", color = Muted, fontSize = 12.sp)
    }
}

@Composable
private fun ActivityBlockView(block: ChatActivityBlock, live: Boolean, activity: String, elapsed: Long) {
    when {
        block.request != null -> DeviceInteractionCard(block.request)
        block.text.isNotBlank() -> Box(Modifier.padding(vertical = 6.dp)) { MessageBody(block.text) }
        block.update.isNotBlank() -> Box(Modifier.padding(vertical = 6.dp)) { MessageBody(block.update) }
        block.thinking.isNotBlank() -> ThinkingBlock(block.id, block.thinking, live)
        block.steps.isNotEmpty() -> StepGroup(block, live, activity, elapsed)
    }
}

/** Collapsed like the desktop's Reasoning block; open to read it. */
@Composable
private fun ThinkingBlock(id: String, thinking: String, live: Boolean) {
    var open by rememberSaveable(id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().clickable { open = !open }.padding(vertical = 10.dp)) {
            if (live) CircularProgressIndicator(Modifier.size(14.dp), color = Muted, strokeWidth = 2.dp)
            Text(if (live) "Thinking…" else "Thought", color = Muted, fontSize = 13.sp, fontFamily = Geist)
            Disclosure(open)
        }
        if (open) androidx.compose.foundation.text.selection.SelectionContainer {
            Text(thinking, color = Muted, fontSize = 13.sp, lineHeight = 20.sp, fontFamily = Geist,
                modifier = Modifier.fillMaxWidth().padding(start = 4.dp, bottom = 8.dp)
                    .drawBehind { drawLine(Line, Offset(0f, 0f), Offset(0f, size.height), 1.5.dp.toPx()) }.padding(start = 12.dp))
        }
    }
}

/** A run of consecutive tool calls, one collapsible group, as the desktop's ToolActivity. */
@Composable
private fun StepGroup(block: ChatActivityBlock, live: Boolean, activity: String, elapsed: Long) {
    var groupOpen by rememberSaveable(block.id) { mutableStateOf(false) }
    val active = block.steps.any { it.status == "running" }
    val errors = block.steps.count { it.status == "error" }
    val start = block.steps.map { it.startedAt }.filter { it > 0 }.minOrNull() ?: 0
    val end = block.steps.maxOfOrNull { it.endedAt } ?: 0
    val time = if (start > 0 && end >= start && !active) " · ${activityTime(end - start)}" else ""
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth().clickable { groupOpen = !groupOpen }.padding(vertical = 10.dp)) {
        if (live) CircularProgressIndicator(Modifier.size(14.dp), color = Muted, strokeWidth = 2.dp)
        // One tool reads as the tool itself ("Ran npm test"); several read as a count.
        val title = if (live) activity.ifBlank { "Working…" } else if (block.steps.size == 1) stepVerb(block.steps[0]) else "Used ${block.steps.size} tools"
        Text("$title${if (live && elapsed > 0) " · ${activityTime(elapsed)}" else time}${if (errors > 0) " · $errors failed" else ""}",
            color = Muted, fontSize = 13.sp, fontFamily = Geist, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        Disclosure(groupOpen)
    }
    if (groupOpen) Column(Modifier.padding(start = 4.dp, bottom = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) { block.steps.forEach { step -> key(step.id) {
        var detail by rememberSaveable(step.id) { mutableStateOf(false) }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).clickable { detail = !detail }.padding(vertical = 7.dp, horizontal = 4.dp)) {
            when (step.status) {
                "running" -> CircularProgressIndicator(Modifier.size(10.dp), color = Muted, strokeWidth = 1.5.dp)
                "error" -> Box(Modifier.size(7.dp).background(Warm, CircleShape))
                else -> Box(Modifier.size(7.dp).background(Muted.copy(alpha = if (step.status == "interrupted") .3f else .6f), CircleShape))
            }
            Text(stepVerb(step), color = if (step.status == "error") Warm else White.copy(alpha = .78f), fontSize = 13.sp, fontFamily = Geist,
                maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        }
        if (detail) androidx.compose.foundation.text.selection.SelectionContainer {
            Text(step.detail.ifBlank { "No additional detail" }, fontFamily = Mono, color = Muted, fontSize = 11.sp, lineHeight = 16.sp,
                modifier = Modifier.fillMaxWidth().padding(start = 17.dp, bottom = 6.dp).clip(RoundedCornerShape(10.dp)).background(Panel).border(.5.dp, Line, RoundedCornerShape(10.dp)).padding(12.dp))
        }
        AttachmentView(step.attachments)
    } } }
}

/** The agent's own todo list, pinned above its activity: the phone's copy of the desktop PlanCard. */
@Composable
internal fun PlanCard(plan: ChatPlan, running: Boolean) {
    var open by rememberSaveable { mutableStateOf(true) }
    val total = plan.steps.size
    val complete = total > 0 && plan.done == total
    val active = plan.steps.firstOrNull { it.state == ChatPlanState.ACTIVE }
    Column(Modifier.fillMaxWidth().padding(bottom = 10.dp).clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = .03f)).border(1.dp, Line, RoundedCornerShape(14.dp))) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().clickable { open = !open }.padding(horizontal = 14.dp, vertical = 11.dp)) {
            Text(if (complete) "Plan complete" else "Plan", color = White.copy(alpha = .85f), fontSize = 13.sp, fontWeight = FontWeight.Medium)
            if (total > 0) {
                Text("${plan.done} of $total", color = Muted.copy(alpha = .8f), fontSize = 12.sp)
                Box(Modifier.width(56.dp).height(3.dp).clip(CircleShape).background(Color.White.copy(alpha = .10f))) {
                    Box(Modifier.fillMaxHeight().fillMaxWidth(plan.done.toFloat() / total).clip(CircleShape).background(Muted))
                }
            }
            Text(if (!open && active != null) active.text else "", color = Muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
            Text(if (open) "⌄" else "›", color = Muted, fontSize = 13.sp)
        }
        if (open) Column(Modifier.fillMaxWidth().padding(start = 14.dp, end = 14.dp, bottom = 12.dp), verticalArrangement = Arrangement.spacedBy(9.dp)) {
            (plan.focus.ifBlank { plan.note }).takeIf { it.isNotBlank() }?.let { Text(it, color = Muted, fontSize = 12.sp) }
            plan.steps.forEach { step -> key(step.id) {
                Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Box(Modifier.padding(top = 2.dp).size(16.dp), contentAlignment = Alignment.Center) { PlanMark(step.state, running) }
                    Text(step.text, fontSize = 14.sp, lineHeight = 20.sp, fontFamily = Geist,
                        color = when (step.state) { ChatPlanState.DONE -> Muted.copy(alpha = .6f); ChatPlanState.ACTIVE -> White; ChatPlanState.PENDING -> Muted },
                        fontWeight = if (step.state == ChatPlanState.ACTIVE) FontWeight.Medium else FontWeight.Normal,
                        textDecoration = if (step.state == ChatPlanState.DONE) TextDecoration.LineThrough else null)
                }
            } }
        }
    }
}

@Composable
private fun PlanMark(state: ChatPlanState, running: Boolean) {
    when {
        state == ChatPlanState.DONE -> Box(Modifier.size(15.dp).clip(CircleShape).background(Color.White.copy(alpha = .16f)), contentAlignment = Alignment.Center) {
            Text("✓", color = White.copy(alpha = .75f), fontSize = 10.sp, lineHeight = 10.sp)
        }
        state == ChatPlanState.ACTIVE && running -> CircularProgressIndicator(Modifier.size(14.dp), color = White.copy(alpha = .85f), strokeWidth = 1.6.dp)
        state == ChatPlanState.ACTIVE -> Box(Modifier.size(15.dp).border(1.4.dp, White.copy(alpha = .7f), CircleShape), contentAlignment = Alignment.Center) {
            Box(Modifier.size(6.dp).clip(CircleShape).background(White.copy(alpha = .85f)))
        }
        else -> Canvas(Modifier.size(15.dp)) {
            drawCircle(Muted.copy(alpha = .7f), radius = size.minDimension / 2 - 1.dp.toPx(), center = Offset(size.width / 2, size.height / 2),
                style = Stroke(width = 1.3.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(2.6.dp.toPx(), 2.4.dp.toPx()))))
        }
    }
}

/** Legacy replies (no reply text in the timeline): the activity summary above the answer. */
@Composable
internal fun ChatActivity(steps: List<ChatStep>, commentary: List<String>, timeline: List<ChatActivityEntry> = emptyList(), running: Boolean = false, durationMs: Long = 0, startedAt: Long = 0, activity: String = "Working…", requests: List<org.json.JSONObject> = emptyList()) {
    val blocks = remember(steps, commentary, timeline, requests) { chatActivityBlocks(steps, commentary, timeline, requests) }
    if (blocks.isEmpty() && !running) return
    var expanded by rememberSaveable(running) { mutableStateOf(false) }
    val elapsed = elapsedMs(running, startedAt, durationMs)
    val count = blocks.sumOf { it.steps.size }
    Column(Modifier.fillMaxWidth().padding(bottom=12.dp)) {
        if (!running) WorkedHeader(expanded, elapsed, count, blocks.sumOf { b -> b.steps.count { it.status == "error" } }) { expanded = !expanded }
        val body: @Composable () -> Unit = { blocks.forEachIndexed { index, block -> key(block.id) {
            ActivityBlockView(block, running && index == blocks.lastIndex && block.steps.isNotEmpty(), activity, elapsed)
        } } }
        if (running || requests.any { DeviceInteractions.awaiting(it) }) body()
        else if (expanded) FoldedActivity { body() }
        if (running && blocks.lastOrNull()?.let { it.steps.isEmpty() && it.thinking.isBlank() } != false) WorkingRow(activity, elapsed)
    }
}
