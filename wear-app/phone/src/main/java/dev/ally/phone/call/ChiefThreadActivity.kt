package dev.ally.phone.call

import android.content.Context
import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.repeatOnLifecycle
import dev.ally.device.DeviceLink
import dev.ally.phone.Geist
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * The Chief of Staff as one ongoing conversation: typed exchanges read like texting, spoken ones collapse
 * into call cards, and the live session streams in at the bottom. Calling opens the call screen.
 */
class ChiefThreadActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFFB8CDEE))) {
                ChiefConversation(onCall = {
                    startActivity(Intent(this, AllyCallActivity::class.java)
                        .putExtra(AllyCallActivity.EXTRA_JOIN, true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP))
                })
            }
        }
    }

    companion object {
        /** Authorized GET on the paired bridge; HTTPS only, like the rest of the phone's bridge calls. */
        internal suspend fun get(context: Context, path: String): JSONObject = withContext(Dispatchers.IO) {
            val prefs = DeviceLink.prefs(context)
            val url = URL(prefs.getString("endpoint", "").orEmpty().trimEnd('/') + path)
            require(url.protocol == "https") { "Use an HTTPS bridge" }
            val c = url.openConnection() as HttpURLConnection
            try {
                c.connectTimeout = 8000; c.readTimeout = 15000; c.instanceFollowRedirects = false
                c.setRequestProperty("Authorization", "Bearer ${prefs.getString("token", "")}")
                val status = c.responseCode
                require(status in 200..299) { "HTTP $status" }
                JSONObject(c.inputStream.bufferedReader().use { it.readText() })
            } finally { c.disconnect() }
        }

        /** Texting the Chief: into the live session if there is one, otherwise a quiet text-only session. */
        fun send(context: Context, text: String): Boolean {
            val s = AllyCall.state.value
            if (s.status == "live") return AllyCall.sendText(text)
            if (AllyCall.active()) return false
            if (!AllyCall.queueText(text)) return false
            AllyCall.start(context.applicationContext)
            return AllyCall.active()
        }
    }
}

// Claude-app look: flat neutral dark, replies as plain text, only your words in a soft bubble, one pill composer.
private val Ink = Color(0xFFECECEC)
private val Muted = Color(0xFF9A9A9E)
private val Bg = Color(0xFF141415)
private val Surface = Color(0xFF1F1F21)
private val Hairline = Color(0x1AFFFFFF)
private val Running = Color(0xFF6FE3A1)

/** Both entry points use the same history, live transcript, task navigation and composer. */
@Composable
internal fun ComponentActivity.ChiefConversation(
    onCall: () -> Unit,
    onEnd: (() -> Unit)? = null,
    onAttach: (() -> Unit)? = null,
    onShare: (() -> Unit)? = null,
    screenOn: Boolean = false,
    notice: String? = null,
) {
    var rows by remember { mutableStateOf<List<ThreadRow>>(emptyList()) }
    var tasks by remember { mutableStateOf<List<Pair<String, String>>>(emptyList()) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var loaded by remember { mutableStateOf(false) }

    fun openTask(key: String) {
        if (!dev.ally.device.ChatKey.valid(key)) return
        startActivity(Intent(this, dev.ally.phone.MainActivity::class.java).putExtra("openChat", key).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP))
    }

    suspend fun refresh() {
        val thread = runCatching { ChiefThreadActivity.get(this, "/v1/chief/thread?limit=300") }
        thread.onSuccess { rows = ChiefThreadLayout.parse(it.optJSONArray("entries")); loadError = null }
            .onFailure { e ->
                loadError = when {
                    e.message == "HTTP 404" -> "Update Ally on your PC to keep your conversation history here."
                    rows.isEmpty() -> "Couldn't reach Ally on your PC."
                    else -> "Offline · showing what was last loaded"
                }
            }
        loaded = true
        runCatching { ChiefThreadActivity.get(this, "/v1/running") }.onSuccess { j ->
            val a = j.optJSONArray("chats")
            tasks = (0 until (a?.length() ?: 0)).mapNotNull { i ->
                val c = a!!.optJSONObject(i) ?: return@mapNotNull null
                val session = c.optString("sessionId").takeIf { it.isNotBlank() && it != "null" } ?: c.optString("id").substringAfter(':')
                c.optString("title", "Task").ifBlank { "Task" } to "${c.optString("provider", "codex")}:$session"
            }.distinctBy { it.second }
        }
    }

    LaunchedEffect(this@ChiefConversation) {
        repeatOnLifecycle(Lifecycle.State.STARTED) {
            // Faster while a handed-off task is running, so its card flips to done promptly.
            launch { while (true) { refresh(); delay(if (rows.any { it.kind == "task" && it.state == "running" }) 4_000 else 30_000) } }
            // A session that just ended has its saved lines on the desktop now.
            var wasActive = AllyCall.active()
            AllyCall.state.collect { s ->
                val active = s.status == "connecting" || s.status == "live"
                if (wasActive && !active) { delay(600); refresh() }
                wasActive = active
            }
        }
    }
    val live by AllyCall.state.collectAsState()
    val active = live.status == "connecting" || live.status == "live"
    val activeId = live.callId.takeIf { active }
    val items = remember(rows, activeId) { ChiefThreadLayout.items(rows, activeId) }
    val liveLines = if (active || live.status == "ended" && live.callId != null && rows.none { it.callId == live.callId }) live.lines else emptyList()
    val list = rememberLazyListState()
    val total = items.size + liveLines.size
    LaunchedEffect(total, liveLines.lastOrNull()?.text) { if (total > 0) list.scrollToItem(total - 1) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(live.status) { while (live.status == "live") { now = System.currentTimeMillis(); delay(1000) } }
    val subtitle = when {
        live.status == "connecting" -> if (live.textMode) "Connecting…" else "Calling…"
        live.status == "live" && live.textMode -> null
        live.status == "live" -> "On a call · ${callDuration(now - live.startedAt)}"
        live.status == "ended" && live.error != null -> live.error.orEmpty()
        live.elsewhere != null -> "On a call on ${mapOf("desktop" to "your PC", "watch" to "your watch")[live.elsewhere] ?: live.elsewhere}"
        tasks.isNotEmpty() -> "${tasks.size} ${if (tasks.size == 1) "agent" else "agents"} working"
        else -> null
    }
    var draft by rememberSaveable { mutableStateOf("") }
    var showExtras by remember { mutableStateOf(false) }
    val inCall = active && onEnd != null

    Column(Modifier.fillMaxSize().background(Bg).systemBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { finish() }, modifier = Modifier.semantics { contentDescription = if (inCall) "Minimize" else "Back" }) { Text("‹", color = Ink, fontSize = 28.sp) }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Chief of Staff", color = Ink, fontSize = 16.sp, fontFamily = Geist)
                subtitle?.let { Text(it, color = if (live.status == "live" && !live.textMode) Running else Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
            }
            IconButton(onClick = onCall, modifier = Modifier.semantics { contentDescription = if (inCall) "Switch to voice" else if (active && !live.textMode) "Open call" else "Call Chief" }) {
                CallGlyph(CallIcon.Phone, if (active && !live.textMode) Running else Ink, false)
            }
            if (inCall) {
                TextButton(onClick = { onEnd?.invoke() }, contentPadding = PaddingValues(horizontal = 8.dp)) {
                    Text("End", color = Color(0xFFFF9595), fontFamily = Geist)
                }
            }
        }
        if (screenOn && onShare != null) {
            TextButton(onClick = onShare, modifier = Modifier.fillMaxWidth()) {
                Text("Sharing screen  ·  Stop sharing", color = Running, fontFamily = Geist)
            }
        }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = list, contentPadding = PaddingValues(horizontal = 18.dp, vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (loaded && items.isEmpty() && liveLines.isEmpty()) item("empty") {
                Column(Modifier.fillMaxWidth().padding(top = 120.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("What can I take off your plate?", color = Ink, fontSize = 24.sp, fontFamily = Geist, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    Text(loadError ?: "Text or call. It hands real work to your agents and keeps this one conversation.", color = Muted, fontSize = 14.sp, lineHeight = 20.sp,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center, modifier = Modifier.padding(top = 10.dp, start = 12.dp, end = 12.dp))
                }
            }
            items(items, key = { it.key }) { item ->
                when (item) {
                    is ThreadItem.Day -> Text(item.label, color = Muted, fontSize = 11.sp, modifier = Modifier.fillMaxWidth().padding(top = 8.dp), textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                    is ThreadItem.Bubble -> Bubble(item.role, item.text)
                    is ThreadItem.Call -> CallCard(item)
                    is ThreadItem.Task -> TaskCard(item) { openTask(item.chatId) }
                }
            }
            if (liveLines.isNotEmpty()) items(liveLines.size, key = { "live$it" }) { i -> Bubble(liveLines[i].role, liveLines[i].text) }
            if (loadError != null && items.isNotEmpty()) item("error") { Text(loadError.orEmpty(), color = Muted, fontSize = 11.sp) }
        }
        notice?.let { Text(it, color = Muted, fontSize = 13.sp, modifier = Modifier.align(Alignment.CenterHorizontally).padding(horizontal = 16.dp)) }
        // One pill: text on top, send when there's text, call when empty (Claude's voice button).
        Row(Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp).clip(RoundedCornerShape(26.dp)).background(Surface)
            .border(0.5.dp, Hairline, RoundedCornerShape(26.dp)).padding(start = if (inCall) 4.dp else 18.dp, end = 6.dp, top = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            if (inCall && onAttach != null && onShare != null) {
                Box {
                    IconButton(onClick = { showExtras = true }, enabled = live.status == "live",
                        modifier = Modifier.semantics { contentDescription = "Attach or share screen" }) {
                        CallGlyph(CallIcon.Attach, Muted, false)
                    }
                    DropdownMenu(expanded = showExtras, onDismissRequest = { showExtras = false }, containerColor = Surface) {
                        DropdownMenuItem(text = { Text("Attach image", color = Ink) }, leadingIcon = { CallGlyph(CallIcon.Attach, Ink, false) },
                            onClick = { showExtras = false; onAttach() })
                        DropdownMenuItem(text = { Text(if (screenOn) "Stop sharing" else "Share screen", color = Ink) },
                            leadingIcon = { CallGlyph(CallIcon.Screen, Ink, false) }, onClick = { showExtras = false; onShare() })
                    }
                }
            }
            androidx.compose.foundation.text.BasicTextField(draft, { draft = it.take(4000) }, modifier = Modifier.weight(1f).padding(vertical = 10.dp).semantics { contentDescription = "Message Chief" },
                textStyle = androidx.compose.ui.text.TextStyle(color = Ink, fontSize = 16.sp, lineHeight = 22.sp, fontFamily = Geist), maxLines = 5,
                cursorBrush = androidx.compose.ui.graphics.SolidColor(Ink),
                decorationBox = { inner -> Box { if (draft.isEmpty()) Text("Message Chief", color = Muted, fontSize = 16.sp); inner() } })
            val sending = draft.isNotBlank()
            Box(Modifier.padding(start = 6.dp).size(40.dp).clip(CircleShape).background(if (sending) Ink else Color.Transparent)
                .clickable(enabled = !sending || live.status != "connecting") { if (sending) { if (ChiefThreadActivity.send(this@ChiefConversation, draft)) draft = "" } else onCall() }
                .semantics { contentDescription = if (sending) "Send" else "Call Chief" }, contentAlignment = Alignment.Center) {
                if (sending) Text("↑", color = Bg, fontSize = 19.sp) else CallGlyph(CallIcon.Phone, Ink, false)
            }
        }
    }
}

@Composable
private fun Bubble(role: String, text: String) {
    if (role != "user") { Text(text, color = Ink, fontSize = 16.sp, lineHeight = 24.sp, fontFamily = Geist, modifier = Modifier.fillMaxWidth()); return }
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
        Text(text, color = Ink, fontSize = 16.sp, lineHeight = 22.sp, fontFamily = Geist,
            modifier = Modifier.widthIn(max = 290.dp).clip(RoundedCornerShape(20.dp)).background(Surface).padding(horizontal = 15.dp, vertical = 10.dp))
    }
}

@Composable
private fun TaskCard(task: ThreadItem.Task, onOpen: () -> Unit) {
    val (label, color) = when (task.state) {
        "running" -> "Working" to Running
        "failed" -> "Failed" to Color(0xFFFF8A80)
        "stopped" -> "Stopped" to Muted
        else -> "Done" to Muted
    }
    val pulse = rememberInfiniteTransition(label = "task").animateFloat(0.35f, 1f, infiniteRepeatable(tween(800), RepeatMode.Reverse), label = "dot")
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).border(0.5.dp, Hairline, RoundedCornerShape(14.dp))
        .clickable(onClick = onOpen).padding(horizontal = 14.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(8.dp).clip(CircleShape).background(color.copy(alpha = if (task.running) pulse.value else 1f)))
        Column(Modifier.weight(1f).padding(start = 12.dp)) {
            Text(task.title, color = Ink, fontSize = 14.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
            val provider = dev.ally.device.ChatKey.short(task.chatId.substringBefore(':'))
            Row(Modifier.padding(top = 3.dp), verticalAlignment = Alignment.CenterVertically) {
                dev.ally.phone.ProviderTag(task.chatId.substringBefore(':'), label = provider)
                Text("$label" + if (!task.running && task.endedAt > task.startedAt) " · ${callDuration(task.endedAt - task.startedAt)}" else "", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(start = 6.dp))
            }
        }
        Text("›", color = Muted, fontSize = 20.sp)
    }
}

@Composable
private fun CallCard(call: ThreadItem.Call) {
    var open by remember { mutableStateOf(false) }
    val where = mapOf("phone" to "", "watch" to " · watch", "desktop" to " · PC")[call.device].orEmpty()
    val last = call.lines.lastOrNull { it.role != "user" }?.text ?: call.lines.lastOrNull()?.text.orEmpty()
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).border(0.5.dp, Hairline, RoundedCornerShape(14.dp))
        .clickable { open = !open }.animateContentSize().padding(horizontal = 14.dp, vertical = 12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CallGlyph(CallIcon.Phone, Muted, false)
            Column(Modifier.weight(1f).padding(start = 12.dp)) {
                Text("Call · ${callDuration(call.endedAt - call.startedAt)}$where", color = Ink, fontSize = 14.sp)
                Text(ChiefThreadLayout.clock(call.startedAt), color = Muted, fontSize = 12.sp)
            }
            Text(if (open) "Hide" else "Transcript", color = Muted, fontSize = 12.sp)
        }
        if (!open && last.isNotBlank()) Text(last, color = Muted, fontSize = 13.sp, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 8.dp))
        if (open) Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            call.lines.forEach { line ->
                if (line.role == "user") Text(line.text, color = Muted, fontSize = 14.sp, lineHeight = 20.sp, modifier = Modifier.fillMaxWidth(), textAlign = androidx.compose.ui.text.style.TextAlign.End)
                else Text(line.text, color = Ink, fontSize = 14.sp, lineHeight = 20.sp)
            }
        }
    }
}
