package dev.ally.phone

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.view.HapticFeedbackConstants
import android.view.View
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.*
import androidx.compose.animation.core.*
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.ally.device.DeviceLink
import dev.ally.phone.codex.PhoneEngine
import java.util.Calendar

// ── Haptics ────────────────────────────────────────────────────────────────
// One vocabulary for the whole app, like the desktop's single motion system:
// tick for taps and menu picks, confirm for send/sent, reject for stop/errors,
// press for hold-to-talk start, release for its end. Honors Ally mute, the
// "Touch feedback" switch and Android's own touch-feedback setting (View API).
internal class Haptics(private val view: View) {
    private fun on() = DeviceLink.prefs(view.context).let { !it.getBoolean("muted", false) && it.getBoolean("phone.haptics", true) }
    private fun fire(constant: Int) { if (on()) view.performHapticFeedback(constant) }
    fun tick() = fire(HapticFeedbackConstants.CLOCK_TICK)
    fun click() = fire(HapticFeedbackConstants.VIRTUAL_KEY)
    fun confirm() = fire(HapticFeedbackConstants.CONFIRM)
    fun reject() = fire(HapticFeedbackConstants.REJECT)
    fun press() = fire(HapticFeedbackConstants.LONG_PRESS)
    fun release() = fire(HapticFeedbackConstants.GESTURE_END)
}

@Composable
internal fun rememberHaptics(): Haptics { val view = LocalView.current; return remember(view) { Haptics(view) } }

// ── Screen halo ────────────────────────────────────────────────────────────
/** The desktop's window glow around the phone's screen edge while Ally works or listens. */
@Composable
internal fun PhoneScreenHalo(active: Boolean, modifier: Modifier = Modifier) {
    val look = LocalPhoneLook.current
    dev.ally.device.HaloGlow(active, look.colors, look.glowStyle, look.glow.strength * .8f, modifier,
        cornerRadius = 30.dp, reducedMotion = look.reducedMotion)
}

// ── Menu chips (the composer's "Claude Code ▾ default ▾ Can edit ▾" line) ──
@Composable
internal fun MenuChip(label: String, description: String, enabled: Boolean = true, accent: Color = White.copy(alpha = .72f), icon: String? = null,
                      content: @Composable ColumnScope.(close: () -> Unit) -> Unit) {
    var open by remember { mutableStateOf(false) }
    val haptics = rememberHaptics()
    Box {
        val glass = glassOn
        Row(Modifier.then(if (glass) Modifier.glass(RoundedCornerShape(50), if (open) 1.4f else .8f) else Modifier.clip(RoundedCornerShape(50)).background(if (open) White.copy(alpha = .1f) else Color.Transparent))
            .clickable(enabled = enabled) { haptics.tick(); open = true }
            .heightIn(min = 36.dp).padding(horizontal = 10.dp).semantics { contentDescription = "$description: $label"; role = Role.DropdownList },
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            icon?.let { Glyph(it, Modifier.size(14.dp), if (enabled) accent else Muted.copy(alpha = .4f)) }
            Text(label, color = if (enabled) accent else Muted.copy(alpha = .4f), fontFamily = Geist, fontSize = 13.sp, maxLines = 1)
            Glyph("down", Modifier.size(11.dp), Muted.copy(alpha = if (enabled) .7f else .3f))
        }
        DropdownMenu(open, { open = false }, containerColor = menuColor, shape = RoundedCornerShape(if (glass) 22.dp else 16.dp),
            border = BorderStroke(if (glass) .8.dp else .5.dp, if (glass) White.copy(alpha = .22f) else Line), tonalElevation = 0.dp, shadowElevation = 16.dp) { content { open = false } }
    }
}

@Composable
internal fun MenuHeader(text: String) = MicroLabel(text, Modifier.padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 4.dp))

@Composable
internal fun MenuRow(label: String, hint: String? = null, selected: Boolean = false, enabled: Boolean = true, icon: String? = null, onClick: () -> Unit) {
    val haptics = rememberHaptics()
    DropdownMenuItem(
        text = { Column { Text(label, fontFamily = Geist, fontSize = 14.sp, color = if (enabled) White else Muted)
            hint?.let { Text(it, color = Muted, fontSize = 11.sp, lineHeight = 15.sp) } } },
        leadingIcon = icon?.let { { Glyph(it, Modifier.size(18.dp), if (enabled) White else Muted) } },
        trailingIcon = if (selected) ({ Glyph("check", Modifier.size(16.dp)) }) else null,
        enabled = enabled, onClick = { haptics.tick(); onClick() }, modifier = Modifier.widthIn(min = 220.dp, max = 300.dp))
}

/** Where new work runs: Auto / This phone / PC (same choice as the desktop's device menu). */
@Composable
internal fun DeviceChip(link: String, enabled: Boolean, onPhoneChosen: () -> Unit = {}) {
    val context = LocalContext.current
    var mode by remember { mutableStateOf(PhoneEngine.mode(context)) }
    val onPhone = remember(mode, link) { PhoneEngine.runsOnPhone(context) }
    val ready = remember(link) { PhoneEngine.phoneReady(context) }
    MenuChip((if (mode == "auto") "Auto · " else "") + if (onPhone) "Phone" else "PC", "Device", enabled, icon = if (onPhone) "phone" else "laptop") { close ->
        MenuHeader("Runs on")
        listOf(Triple("auto", "Auto", "PC while it’s connected, otherwise this phone"),
            Triple("pc", "PC", if (link == "Connected") "Your desktop runs every engine" else "Desktop is offline"),
            Triple("phone", "This phone", if (ready) "Codex on this phone, no PC needed" else "Sign in to Codex on this phone first")).forEach { (value, label, hint) ->
            MenuRow(label, hint, mode == value, icon = when (value) { "pc" -> "laptop"; "phone" -> "phone"; else -> "auto" }) {
                close()
                if (value == "phone" && !ready) context.startActivity(Intent(context, dev.ally.phone.codex.CodexPhoneActivity::class.java))
                else { PhoneEngine.set(context, value); mode = value; if (value == "phone") onPhoneChosen() }
            }
        }
        HorizontalDivider(color = Line, modifier = Modifier.padding(vertical = 4.dp))
        MenuRow("Engine settings", icon = "settings") { close(); context.startActivity(Intent(context, dev.ally.phone.codex.CodexPhoneActivity::class.java)) }
    }
}

// ── Composer ───────────────────────────────────────────────────────────────
/** ChatGPT/Claude-style message bar: text on top; +, device, engine, access, voice and send below. */
@Composable
internal fun ComposerBar(state: PhoneState, draft: String, onDraft: (String) -> Unit, model: PhoneModel, link: String, onChief: () -> Unit = {}, send: () -> Unit) {
    val haptics = rememberHaptics()
    val context = LocalContext.current
    val files = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { if (it.isNotEmpty()) { haptics.confirm(); model.importUris(it) } }
    val media = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(10)) { if (it.isNotEmpty()) { haptics.confirm(); model.importUris(it) } }
    val editable = !state.loading && !state.pendingSend && !state.importingShare && !state.recording && !state.transcribing
    val hasContent = draft.isNotBlank() || state.share.text.isNotBlank() || state.share.files.isNotEmpty()
    val canSend = state.selected != null && hasContent && editable
    val working = state.busy || state.externalRunning
    Column(Modifier.fillMaxWidth().padding(start = 10.dp, end = 10.dp, bottom = 8.dp, top = 4.dp)) {
        if (state.permissionStatus.isNotBlank()) Text(state.permissionStatus, color = Muted, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        if (state.importingShare) Text("Copying shared content…", color = Muted, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp))
        // Attachments tray, like the desktop composer's: chips above the text.
        if (state.share.files.isNotEmpty() || state.share.text.isNotBlank()) Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            if (state.share.text.isNotBlank()) AttachmentChip("Shared text", "text", editable) { model.shareText("") }
            state.share.files.forEach { file -> AttachmentChip(file.name, if (file.name.substringAfterLast('.').lowercase() in setOf("png", "jpg", "jpeg", "webp", "gif", "heic")) "image" else "file", editable) { haptics.tick(); model.removeShared(file.key) } }
        }
        Column(if (glassOn) Modifier.fillMaxWidth().glass(RoundedCornerShape(28.dp), if (draft.isNotBlank()) 1.2f else .9f)
            else Modifier.fillMaxWidth().clip(RoundedCornerShape(26.dp)).background(Color(0xff17171a))
            .border(.5.dp, if (draft.isNotBlank()) White.copy(alpha = .2f) else Line, RoundedCornerShape(26.dp))) {
            BasicTextField(draft, { onDraft(it.take(12000)) }, enabled = editable,
                modifier = Modifier.fillMaxWidth().padding(start = 18.dp, end = 18.dp, top = 15.dp, bottom = 4.dp).heightIn(min = 24.dp, max = 160.dp)
                    .semantics { contentDescription = "Message Ally" },
                textStyle = TextStyle(color = White, fontFamily = Geist, fontSize = 16.sp, lineHeight = 23.sp), cursorBrush = SolidColor(White), maxLines = 7,
                decorationBox = { inner -> Box { if (draft.isEmpty()) Text(when { state.recording -> state.liveTranscript.ifBlank { "Listening…" }; state.transcribing -> "Finishing your words…"; working -> if (state.inputMode == "queue") "Queue a follow-up…" else "Steer the current work…"; else -> "Ask Ally" },
                    color = Muted, fontSize = 16.sp, maxLines = 2, overflow = TextOverflow.Ellipsis); inner() } })
            Row(Modifier.fillMaxWidth().padding(start = 6.dp, end = 6.dp, bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                var attach by remember { mutableStateOf(false) }
                Box {
                    IconButton({ haptics.tick(); attach = true }, enabled = editable, modifier = Modifier.size(40.dp).semantics { contentDescription = "Add photos and files" }) { Glyph("plus", Modifier.size(20.dp), if (editable) White else Muted) }
                    DropdownMenu(attach, { attach = false }, containerColor = menuColor, shape = RoundedCornerShape(if (glassOn) 22.dp else 16.dp), border = BorderStroke(if (glassOn) .8.dp else .5.dp, if (glassOn) White.copy(alpha = .22f) else Line)) {
                        MenuRow("Photos", "Images and videos", icon = "image") { attach = false; media.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) }
                        MenuRow("Files", "Documents, code and more", icon = "file") { attach = false; files.launch(arrayOf("*/*")) }
                    }
                }
                Row(Modifier.weight(1f).horizontalScroll(rememberScrollState()), verticalAlignment = Alignment.CenterVertically) {
                    // Both stay usable while a chat works: a new chat runs alongside it.
                    DeviceChip(link, editable) { if (state.provider != "codex") { model.useProvider("codex"); model.catalog("codex") } }
                    val onPhone = remember(link, state.provider) { PhoneEngine.runsOnPhone(context) }
                    MenuChip(state.selected?.engine ?: dev.ally.device.ChatKey.short(state.provider), "Engine", editable, providerColor(state.selected?.provider ?: state.provider)) { close ->
                        MenuHeader("New chat with")
                        dev.ally.device.ChatKey.providers.forEach { (p, label) ->
                            val pcOnly = p != "codex" && onPhone
                            MenuRow(label, if (pcOnly) (if (link == "Connected") "Runs on your PC" else "Needs your PC") else null, (state.selected?.provider ?: state.provider) == p,
                                enabled = !pcOnly || link == "Connected") { close(); model.newChat(p); model.catalog(p) }
                        }
                    }
                    val access = when (state.permission) { "edit" -> "Can edit"; "full" -> "Full access"; else -> "Read only" }
                    MenuChip(access, "Permissions", !state.permissionChanging && editable && state.selected != null, if (state.permission == "full") Warm else White.copy(alpha = .72f)) { close ->
                        MenuHeader("Permissions")
                        listOf(Triple("readonly", "Read only", "Reads files; asks before changes"), Triple("edit", "Can edit", "Workspace edits; asks for approvals"), Triple("full", "Full access", "Fewer prompts; confirmations still apply")).forEach { (value, label, hint) ->
                            MenuRow(label, hint, state.permission == value) { close(); model.permission(value) }
                        }
                    }
                }
                if (!hasContent && !working) VoiceOrb(state, model, 40.dp)
                // ChatGPT's voice-mode button: empty composer → talk to the Chief instead of dictating.
                if (!hasContent && !working && state.resumeToken == null) RoundAction("call", "Talk to the Chief", true, filled = true) { haptics.tick(); onChief() }
                when {
                    working && !hasContent -> RoundAction("stop", "Stop response", true, filled = true) { haptics.reject(); model.stop() }
                    state.resumeToken != null && !state.externalRunning && !hasContent -> RoundAction("play", "Resume response", !state.loading, filled = false) { haptics.tick(); model.resume() }
                    !hasContent && !working -> Unit
                    else -> RoundAction("send", if (working) (if (state.inputMode == "queue") "Queue message" else "Steer now") else "Send message", canSend, filled = true) { haptics.confirm(); send() }
                }
            }
        }
        // Mid-response: queue or steer, like the desktop composer.
        AnimatedVisibility(working) {
            Row(Modifier.fillMaxWidth().padding(top = 6.dp, start = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                listOf("queue" to "Queue", "steer" to "Steer now").forEach { (mode, label) ->
                    val on = state.inputMode == mode
                    Box(Modifier.clip(RoundedCornerShape(50)).background(if (on) White.copy(alpha = .12f) else Color.Transparent).border(.5.dp, if (on) White.copy(alpha = .2f) else Line, RoundedCornerShape(50))
                        .clickable(enabled = editable) { haptics.tick(); model.inputMode(mode) }.padding(horizontal = 12.dp, vertical = 7.dp)) { Text(label, fontSize = 12.sp, color = if (on) White else Muted) }
                }
                Text(if (state.inputMode == "queue") "Sends after this response" else "Guides the current work", color = Muted, fontSize = 11.sp)
            }
        }
    }
}

@Composable
private fun AttachmentChip(name: String, icon: String, enabled: Boolean, remove: () -> Unit) {
    Row(Modifier.clip(RoundedCornerShape(12.dp)).background(Panel).border(.5.dp, Line, RoundedCornerShape(12.dp)).padding(start = 10.dp, end = 2.dp, top = 2.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Glyph(icon, Modifier.size(15.dp), Muted)
        Text(name, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 150.dp).padding(start = 6.dp))
        IconButton(remove, enabled = enabled, modifier = Modifier.size(32.dp).semantics { contentDescription = "Remove $name" }) { Glyph("close", Modifier.size(12.dp), Muted) }
    }
}

@Composable
internal fun RoundAction(icon: String, label: String, enabled: Boolean, filled: Boolean, onClick: () -> Unit) {
    val glass = glassOn
    val bg by animateColorAsState(if (glass) Color.Transparent else if (enabled && filled) White else White.copy(alpha = .08f), tween(160), label = "action")
    Box(Modifier.padding(start = 4.dp).size(40.dp).then(if (glass) Modifier.glass(CircleShape, if (enabled && filled) 2.4f else 1f) else Modifier).clip(CircleShape).background(bg).clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .semantics { contentDescription = label }, contentAlignment = Alignment.Center) {
        Glyph(icon, Modifier.size(if (icon == "stop") 14.dp else 18.dp), if (glass) (if (enabled) White else Muted) else if (enabled && filled) Ink else Muted)
    }
}

/** Hold to talk (release sends or puts words in the composer); the orb is the mic, as on the desktop. */
@Composable
internal fun VoiceOrb(state: PhoneState, model: PhoneModel, size: Dp) {
    val context = LocalContext.current
    val haptics = rememberHaptics()
    val keyboard = LocalSoftwareKeyboardController.current
    val review = DeviceLink.prefs(context).getBoolean("phone.voice.review", false)
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted) model.voiceError("Microphone permission is needed to talk. You can still type.")
    }
    val enabled = state.selected != null && !state.loading && !state.transcribing
    val currentEnabled by rememberUpdatedState(enabled)
    val recording by rememberUpdatedState(state.recording)
    val start by rememberUpdatedState<() -> Unit>({
        keyboard?.hide()
        if (context.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) { haptics.press(); model.startRecording() }
        else permission.launch(Manifest.permission.RECORD_AUDIO)
    })
    PresenceOrb(Modifier.size(size).semantics {
        contentDescription = if (state.recording) "Listening. Release to ${if (review) "review" else "send"}." else "Hold to talk to Ally"
        role = Role.Button
        onClick(label = "Start or finish voice message") { if (recording) model.finishRecording() else if (currentEnabled) start(); true }
    }.pointerInput(Unit) {
        detectTapGestures(onPress = {
            if (currentEnabled) {
                start()
                try { if (tryAwaitRelease()) { haptics.release(); model.finishRecording() } else model.cancelRecording() }
                catch (e: kotlinx.coroutines.CancellationException) { model.cancelRecording(); throw e }
            }
        })
    }, state.recording || state.transcribing || state.busy, if (state.recording) state.microphoneLevel else state.speakerLevel, state.recording, state.speaking && !state.recording)
}

// ── Top bar ────────────────────────────────────────────────────────────────
@Composable
internal fun TopBar(page: String, title: String, subtitle: String, link: String, canNew: Boolean, onMenu: () -> Unit, onBack: () -> Unit, onTitle: () -> Unit, onCall: () -> Unit, onNew: () -> Unit) {
    val haptics = rememberHaptics()
    Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        IconControl(if (page == "Chat") "menu" else "back", if (page == "Chat") "Open navigation" else "Back to chat") { haptics.tick(); if (page == "Chat") onMenu() else onBack() }
        Column(Modifier.weight(1f).clip(RoundedCornerShape(12.dp)).clickable(enabled = page == "Chat") { haptics.tick(); onTitle() }.padding(horizontal = 8.dp, vertical = 4.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (page == "Chat" && title.isBlank()) Text("ALLY", fontFamily = Tanker, fontSize = 22.sp, letterSpacing = .7.sp)
                else Text(if (page == "Chat") title else if (page == "Inbox") "Activity" else page, fontFamily = Geist, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, false))
                if (page == "Chat") Glyph("down", Modifier.padding(start = 4.dp).size(12.dp), Muted)
            }
            if (page == "Chat") Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.size(5.dp).background(if (link == "Connected") Color(0xff7fd4a0) else Muted.copy(alpha = .6f), CircleShape))
                Text(subtitle, color = Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        IconControl("call", "Chief of Staff") { haptics.tick(); onCall() }
        IconControl("new", "New chat", canNew) { haptics.confirm(); onNew() }
    }
}

// ── Sidebar ────────────────────────────────────────────────────────────────
internal fun dateGroup(createdAt: Long, now: Long = System.currentTimeMillis()): String {
    if (createdAt <= 0) return "Earlier"
    val start = Calendar.getInstance().apply { timeInMillis = now; set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }.timeInMillis
    val day = 86_400_000L
    return when { createdAt >= start -> "Today"; createdAt >= start - day -> "Yesterday"; createdAt >= start - 6 * day -> "Previous 7 days"; createdAt >= start - 29 * day -> "Previous 30 days"; else -> "Earlier" }
}

/**
 * Drawer laid out like Claude's and ChatGPT's: search + new chat on top, a few places, then the list.
 * What needs you sits at the top of that list (no separate Inbox to visit); recents follow by date, tagged by engine.
 */
@Composable
internal fun DrawerPanel(state: PhoneState, page: String, link: String, inboxLabel: String, inboxCount: Int, enabled: Boolean,
                         onNew: () -> Unit, onPage: (String) -> Unit, onChat: (String) -> Unit, onMonitor: () -> Unit, onClose: () -> Unit, onChief: () -> Unit = {},
                         inbox: List<org.json.JSONObject> = emptyList(), recents: List<PhoneChat> = emptyList()) {
    val haptics = rememberHaptics()
    var search by remember { mutableStateOf("") }
    val chats = remember(state.chats, state.attentionChats, state.running, recents, search) {
        (state.running + (recents.ifEmpty { state.chats }) + state.attentionChats).distinctBy { it.id }
            .filter { search.isBlank() || it.title.contains(search, true) || it.cwd.contains(search, true) }
    }
    val running = state.running.map { it.id }.toSet()
    val known = remember(chats) { chats.flatMap { listOf(it.id, it.sessionKey) } }
    val needs = remember(inbox, known) { dev.ally.device.DeviceAlerts.ordered(inbox).filter { dev.ally.device.DeviceAlerts.blocking(it) } }
    val updates = inbox.size - needs.size
    Column(Modifier.fillMaxHeight().statusBarsPadding().navigationBarsPadding()) {
        Row(Modifier.fillMaxWidth().padding(start = 14.dp, end = 6.dp, top = 10.dp, bottom = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).then(if (glassOn) Modifier.glass(RoundedCornerShape(50), .8f) else Modifier.clip(RoundedCornerShape(50)).background(Panel)).padding(horizontal = 14.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Glyph("search", Modifier.size(16.dp), Muted)
                BasicTextField(search, { search = it }, textStyle = TextStyle(color = White, fontFamily = Geist, fontSize = 15.sp), singleLine = true, cursorBrush = SolidColor(White),
                    modifier = Modifier.weight(1f).semantics { contentDescription = "Search chats" }, decorationBox = { inner -> if (search.isEmpty()) Text("Search", color = Muted, fontSize = 15.sp); inner() })
            }
            IconControl("new", "New chat", enabled) { haptics.confirm(); onNew() }
        }
        DrawerRow("call", "Chief of Staff", null, false, true) { haptics.tick(); onClose(); onChief() }
        DrawerRow("folder", "Chats", null, page == "Chats", true) { haptics.tick(); onPage("Chats") }
        // Finished replies and notes already reach you as notifications and unread dots; this stays only as history.
        if (updates > 0 || page == "Inbox") DrawerRow("inbox", "Activity", null, page == "Inbox", true, 0) { haptics.tick(); onPage("Inbox") }
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), contentPadding = PaddingValues(start = 8.dp, end = 8.dp, top = 4.dp, bottom = 12.dp)) {
            if (needs.isNotEmpty() && search.isBlank()) {
                item(key = "h:needs") { MicroLabel("Needs you · ${needs.size}", Modifier.padding(start = 14.dp, top = 16.dp, bottom = 6.dp), Warm) }
                needs.take(6).forEach { alert ->
                    item(key = "n:${alert.optString("id")}") {
                        val target = dev.ally.device.DeviceAlerts.chat(alert, known)
                        val chatTitle = chats.firstOrNull { it.id == target || it.sessionKey == target }?.title
                        Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Warm.copy(alpha = .07f))
                            .clickable(enabled = enabled) { haptics.tick(); if (target != null) onChat(target) else onPage("Inbox") }.padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically) {
                            Box(Modifier.size(7.dp).background(Warm, CircleShape))
                            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                                Text(alert.optString("title").ifBlank { dev.ally.device.DeviceAlerts.kind(alert) }, fontFamily = Geist, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text(listOfNotNull(dev.ally.device.DeviceAlerts.kind(alert), chatTitle).joinToString(" · "), color = Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                    }
                }
            }
            var last = ""
            chats.forEach { chat ->
                val group = if (chat.id in running) "Running" else dateGroup(chat.createdAt)
                if (group != last) { last = group; item(key = "h:$group:${chat.id}") { MicroLabel(group, Modifier.padding(start = 14.dp, top = 16.dp, bottom = 6.dp), if (group == "Running") White else Muted) } }
                item(key = "c:${chat.id}") {
                    val selected = state.selected?.id == chat.id
                    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (selected) Panel else Color.Transparent)
                        .clickable(enabled = enabled) { haptics.tick(); onChat(chat.id) }.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(chat.title.replace(Regex("\\s+"), " ").ifBlank { "Untitled chat" }, fontFamily = Geist, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            color = if (selected || chat.unread) White else White.copy(alpha = .8f), modifier = Modifier.weight(1f))
                        ProviderTag(chat.provider, Modifier.padding(start = 8.dp))
                        if (chat.id in running) Box(Modifier.padding(start = 8.dp).size(6.dp).background(White, CircleShape))
                        else if (chat.unread) PhoneUnreadDot()
                    }
                }
            }
            if (chats.isEmpty()) item { Text(if (search.isBlank()) "No conversations yet." else "No matches.", color = Muted, fontSize = 13.sp, modifier = Modifier.padding(16.dp)) }
        }
        HorizontalDivider(color = Line, thickness = .5.dp)
        // Footer like the account row in Claude/ChatGPT: settings, with the PC link as its status.
        Row(Modifier.fillMaxWidth().clickable { haptics.tick(); onPage("Settings") }.padding(start = 20.dp, end = 8.dp, top = 10.dp, bottom = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(32.dp).clip(CircleShape).background(Panel), contentAlignment = Alignment.Center) { Glyph("settings", Modifier.size(17.dp), White) }
            Column(Modifier.padding(start = 12.dp).weight(1f)) {
                Text("Settings", fontFamily = Geist, fontSize = 14.sp)
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.size(6.dp).background(if (link == "Connected") Color(0xff7fd4a0) else Muted, CircleShape))
                    Text(if (link == "Connected") "PC connected" else link, color = Muted, fontSize = 11.sp, modifier = Modifier.padding(start = 6.dp))
                }
            }
            IconButton({ haptics.tick(); onMonitor() }, Modifier.size(40.dp).semantics { contentDescription = "Agent monitor" }) { Glyph("pulse", Modifier.size(18.dp), Muted) }
        }
    }
}

@Composable
private fun DrawerRow(icon: String, label: String, detail: String?, selected: Boolean, enabled: Boolean, badge: Int = 0, onClick: () -> Unit) {
    Row(Modifier.padding(horizontal = 8.dp, vertical = 1.dp).fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(if (selected) Panel else Color.Transparent)
        .clickable(enabled = enabled, onClick = onClick).padding(horizontal = 14.dp, vertical = 11.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Glyph(icon, Modifier.size(19.dp), if (enabled) White else Muted)
        Column(Modifier.weight(1f)) {
            Text(label, fontFamily = Geist, fontSize = 15.sp, color = if (enabled) White else Muted)
            detail?.let { Text(it, color = Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
        if (badge > 0) Box(Modifier.clip(RoundedCornerShape(50)).background(Warm).padding(horizontal = 7.dp, vertical = 1.dp)) { Text("$badge", color = Ink, fontSize = 11.sp, textAlign = TextAlign.Center) }
    }
}

// ── Liquid glass controls (Styles › Liquid glass) ─────────────────────────
// The phone's take on the desktop's WebGL glass: a frosted fill that is lighter at the top,
// a bright rim that fades down the edge, and the wallpaper blur showing through behind.
internal val glassOn: Boolean @Composable get() = LocalPhoneLook.current.liquidGlass

internal fun Modifier.glass(shape: androidx.compose.ui.graphics.Shape, strength: Float = 1f): Modifier =
    this.clip(shape)
        .background(androidx.compose.ui.graphics.Brush.verticalGradient(listOf(White.copy(alpha = .16f * strength), White.copy(alpha = .06f * strength))))
        .border(.8.dp, androidx.compose.ui.graphics.Brush.verticalGradient(listOf(White.copy(alpha = .5f * strength), White.copy(alpha = .08f * strength))), shape)

/** Menus: translucent dark glass instead of the solid panel. */
internal val menuColor: Color @Composable get() = if (glassOn) Color(0xd81c1c20) else Color(0xff1c1c1f)

/** A switch whose thumb is a glass lens sliding over a tinted track, with a confirm tick. */
@Composable
internal fun GlassSwitch(checked: Boolean, label: String, onChange: (Boolean) -> Unit) {
    val haptics = rememberHaptics()
    val offset by animateDpAsState(if (checked) 18.dp else 2.dp, spring(dampingRatio = .62f, stiffness = 520f), label = "thumb")
    val track by animateColorAsState(if (checked) LocalPhoneLook.current.colors[0].copy(alpha = .75f) else White.copy(alpha = .1f), tween(260), label = "track")
    Box(Modifier.size(width = 52.dp, height = 32.dp).clip(RoundedCornerShape(50)).background(track).border(.6.dp, White.copy(alpha = .15f), RoundedCornerShape(50))
        .clickable(role = Role.Switch) { haptics.tick(); onChange(!checked) }.semantics { contentDescription = label; stateDescription = if (checked) "On" else "Off" },
        contentAlignment = Alignment.CenterStart) {
        Box(Modifier.offset(x = offset).size(width = 32.dp, height = 28.dp).glass(RoundedCornerShape(50), 2.2f))
    }
}

/** One-line status under the conversation (stopped, failed, unsent), with at most two small actions; replaces the old bordered boxes. */
@Composable
internal fun StatusNote(text: String, tone: Color, primary: Pair<String, () -> Unit>?, secondary: Pair<String, () -> Unit>?, enabled: Boolean) {
    val haptics = rememberHaptics()
    Row(Modifier.fillMaxWidth().padding(vertical = 6.dp).clip(RoundedCornerShape(14.dp)).background(White.copy(alpha = .04f)).padding(start = 14.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(6.dp).background(tone, CircleShape))
        Text(text, color = if (tone == Muted) Muted else White.copy(alpha = .86f), fontSize = 13.sp, lineHeight = 18.sp, modifier = Modifier.weight(1f).padding(start = 10.dp, top = 8.dp, bottom = 8.dp))
        secondary?.let { (label, act) -> Text(label, color = Muted, fontSize = 13.sp, modifier = Modifier.clip(RoundedCornerShape(50)).clickable(enabled) { haptics.tick(); act() }.padding(horizontal = 10.dp, vertical = 8.dp)) }
        primary?.let { (label, act) -> Text(label, color = Ink, fontSize = 13.sp, modifier = Modifier.padding(start = 2.dp).clip(RoundedCornerShape(50)).background(if (enabled) White else Muted).clickable(enabled) { haptics.confirm(); act() }.padding(horizontal = 12.dp, vertical = 7.dp)) }
    }
}

internal fun providerColor(provider: String) = Color(dev.ally.device.ChatKey.color(provider))

/** The engine as a small tinted tag: same colour for Claude, Codex, Antigravity and Grok everywhere a chat appears. */
@Composable
internal fun ProviderTag(provider: String, modifier: Modifier = Modifier, label: String = dev.ally.device.ChatKey.short(provider)) {
    val c = providerColor(provider)
    Row(modifier.clip(RoundedCornerShape(50)).background(c.copy(alpha = .14f)).padding(horizontal = 7.dp, vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(5.dp).background(c, CircleShape))
        Text(label, color = c, fontSize = 10.sp, fontFamily = Geist, maxLines = 1, modifier = Modifier.padding(start = 4.dp))
    }
}
