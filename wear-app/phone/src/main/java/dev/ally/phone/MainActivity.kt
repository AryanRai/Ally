package dev.ally.phone

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.LocalActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.compose.foundation.*
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.onClick
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.ally.device.AttachmentView
import dev.ally.device.AttachmentParser
import dev.ally.device.DeviceLink
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private val model get() = (application as AllyPhoneApplication).model
    private var destination by mutableStateOf<Pair<String, Int>?>(null)
    private val wallpaper = WallpaperGlass(this)
    override fun onDestroy() { wallpaper.detach(); super.onDestroy() }
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        acceptDestination(intent)
        window.statusBarColor = android.graphics.Color.rgb(12,12,13)
        window.navigationBarColor = android.graphics.Color.rgb(12,12,13)
        wallpaper.set(PhoneLook.load(DeviceLink.prefs(this)).liquidGlass)
        setContent {
            val prefs = remember { DeviceLink.prefs(this) }
            var base by remember { mutableStateOf(PhoneLook.load(prefs)) }
            val pc by dev.ally.device.SharedLook.state.collectAsState()
            var matching by remember { mutableStateOf(dev.ally.device.SharedLook.matching(prefs)) }
            val look = remember(base, pc, matching) { base.synced(if (matching) pc else null) }
            val match = LookMatch(matching, pc != null) { matching = it; dev.ally.device.SharedLook.setMatching(this, it); AllyAgentWidget.render(this) }
            LaunchedEffect(look.liquidGlass) { wallpaper.set(look.liquidGlass) }
            CompositionLocalProvider(LocalPhoneLook provides look, LocalLookMatch provides match) {
            val body = TextStyle(fontFamily=Geist,fontSize=14.sp,lineHeight=22.sp)
            MaterialTheme(colorScheme=darkColorScheme(primary=White,onPrimary=Ink,background=Ink,surface=Panel,onSurface=White,outline=Line),
                typography=Typography(bodyLarge=body,bodyMedium=body,bodySmall=body.copy(fontSize=12.sp),labelLarge=body, labelMedium=body.copy(fontSize=12.sp))) {
                Surface(Modifier.fillMaxSize(),color=if(look.liquidGlass && GLASS_SUPPORTED) Color.Transparent else Ink,contentColor=White) { PhoneApp(model,destination) { base=it; it.save(prefs); AllyAgentWidget.render(this) } }
            }
            }
        }
    }
    override fun onPause() { if(!dev.ally.device.AssistantVisibility.visible && model.state.value.recording) model.cancelRecording(); super.onPause() }
    override fun onResume() {
        super.onResume(); DeviceLink.resume(this); (application as AllyPhoneApplication).activityVisible = true; model.foreground = true
        val prefs=DeviceLink.prefs(this)
        if(android.os.Build.VERSION.SDK_INT>=31 && prefs.getBoolean("hold.enabled",false) && prefs.getBoolean("tap.capture",false) &&
            checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN)==PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT)==PackageManager.PERMISSION_GRANTED) {
            runCatching { startForegroundService(Intent(this,PhysicalTapService::class.java)) }
                .onFailure { PhysicalTapService.status.value="Hold-close paused · open its settings to Resume" }
        }
    }
    override fun onStop() { (application as AllyPhoneApplication).activityVisible = false; model.foreground = dev.ally.device.AssistantVisibility.visible; super.onStop() }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); acceptDestination(intent) }
    private fun acceptDestination(intent: Intent) {
        dev.ally.device.SurfaceActions.handle(this,intent) { model.select(it); destination="Chat" to ((destination?.second ?: 0)+1) }
        if(intent.getBooleanExtra("allyAgentMonitor",false)) {
            intent.removeExtra("allyAgentMonitor")
            window.decorView.post { dev.ally.device.AllyAssistantService.showMonitor() }
        }
        intent.getStringExtra("openChat")?.takeIf { dev.ally.device.ChatKey.valid(it) }?.let {
            model.select(it); destination = "Chat" to ((destination?.second ?: 0)+1); intent.removeExtra("openChat")
        }
        if (intent.action == Intent.ACTION_ASSIST || intent.getBooleanExtra("allyAssistant", false)) {
            destination = "Chat" to ((destination?.second ?: 0)+1)
            intent.removeExtra("allyAssistant")
        }
        if (intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE) {
            startActivity(Intent(intent).setClass(this, dev.ally.device.ShareToChatActivity::class.java))
            return
            intent.action = Intent.ACTION_MAIN; intent.removeExtra(Intent.EXTRA_STREAM); intent.removeExtra(Intent.EXTRA_TEXT); intent.clipData = null
        }
        intent.getStringExtra("allyPage")?.takeIf { it=="Inbox" || it=="Settings" || it=="Chat" }?.let {
            destination=it to ((destination?.second ?: 0)+1)
        }
    }
}

@Composable
private fun PhoneApp(model: PhoneModel,destination: Pair<String,Int>?, changeLook: (PhoneLook)->Unit) {
    val state by model.state.collectAsStateWithLifecycle()
    PhoneRecordingAwake(state.recording)
    val link by DeviceLink.status.collectAsStateWithLifecycle()
    val inbox by DeviceLink.inbox.collectAsStateWithLifecycle()
    val pendingRequests = dev.ally.device.DeviceInteractions.pending(inbox)
    var page by rememberSaveable { mutableStateOf("Chat") }
    val draftPrefs = DeviceLink.prefs(LocalContext.current)
    var draft by remember(state.selected?.id) { mutableStateOf(draftPrefs.getString("composer:${state.selected?.id}", "")!!) }
    LaunchedEffect(draft, state.selected?.id) { draftPrefs.edit().putString("composer:${state.selected?.id}", draft).apply() }
    val submittedDrafts = remember { mutableMapOf<String?, Pair<String, String>>() }
    LaunchedEffect(state.selected?.id, state.sentSequence) {
        if (state.sentSequence > 0) {
            submittedDrafts[state.selected?.id]?.let { (original, message) -> if (draft == original && state.sentText == message) draft = "" }
            submittedDrafts.remove(state.selected?.id)
        }
    }
    val drawer = rememberDrawerState(DrawerValue.Closed)
    val recents by model.recents.collectAsStateWithLifecycle()
    LaunchedEffect(drawer.isOpen) { if (drawer.isOpen) model.loadRecents() }
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    val monitorContext=LocalContext.current
    fun navigate(target: String) { model.cancelRecording(); keyboard?.hide(); page=target; scope.launch { drawer.close() }; if(target=="Chats") model.catalog() }
    LaunchedEffect(state.voiceDraft) { if(state.voiceDraft.isNotBlank()) { draft=listOf(draft,state.voiceDraft).filter { it.isNotBlank() }.joinToString(" "); model.voiceDraftRead() } }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) { lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
        while (isActive) { model.refreshSelected(); model.refreshUnread(); delay(2500) }
    } }
    LaunchedEffect(destination) { destination?.let { navigate(it.first) } }
    BackHandler(drawer.isOpen || page!="Chat") { if(drawer.isOpen) scope.launch { drawer.close() } else page="Chat" }
    ModalNavigationDrawer(drawerState=drawer,gesturesEnabled=true,drawerContent={
        ModalDrawerSheet(drawerContainerColor=if(LocalPhoneLook.current.liquidGlass && GLASS_SUPPORTED) Ink.copy(alpha=.72f) else Ink,drawerShape=RoundedCornerShape(topEnd=24.dp,bottomEnd=24.dp),modifier=Modifier.widthIn(max=330.dp)) {
            val blocking = dev.ally.device.DeviceAlerts.ordered(inbox).count { dev.ally.device.DeviceAlerts.blocking(it) }
            DrawerPanel(state,page,link,if(inbox.isEmpty()) "All caught up" else "$blocking need you · ${inbox.size} alerts",blocking,!state.recording && !state.transcribing,
                onNew={ model.newChat(); navigate("Chat") },onPage={ navigate(it) },onChat={ id -> model.select(id); navigate("Chat") },
                onMonitor={ model.cancelRecording(); keyboard?.hide(); scope.launch { drawer.close() }; if(!dev.ally.device.AllyAssistantService.showMonitor()) android.widget.Toast.makeText(monitorContext,"Select Ally as your assistant first",android.widget.Toast.LENGTH_SHORT).show() },
                onClose={ scope.launch { drawer.close() } },
                inbox=inbox,recents=recents,
                onChief={ monitorContext.startActivity(Intent(monitorContext,dev.ally.phone.call.ChiefThreadActivity::class.java)) })
        }
    }) {
        Box(Modifier.fillMaxSize()) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
            val context = LocalContext.current
            TopBar(page,state.selected?.title?.replace(Regex("\\s+")," ").orEmpty(),
                listOfNotNull(state.selected?.engine, state.selected?.cwd?.let(::folderName), if(link=="Connected") null else if(link.contains("connecting",true)) "Connecting" else "Offline").joinToString(" · ").ifBlank { if(link=="Connected") "Connected" else "Offline" },
                link,!state.recording && !state.transcribing,
                onMenu={ keyboard?.hide(); scope.launch { drawer.open() } },onBack={ page="Chat" },onTitle={ navigate("Chats") },
                onCall={ context.startActivity(Intent(context,dev.ally.phone.call.ChiefThreadActivity::class.java)) },
                onNew={ model.newChat(); page="Chat" })
            pendingRequests.firstOrNull()?.let { request ->
                TextButton({ model.select(request.optString("chatId")); navigate("Chat") },enabled=!state.recording && !state.transcribing,modifier=Modifier.fillMaxWidth().heightIn(min=48.dp)) {
                    Text("${pendingRequests.size} ${if(pendingRequests.size == 1) "request needs" else "requests need"} your answer · Open chat",color=Warm,fontSize=12.sp)
                }
            }
            when(page) {
                "Chat" -> {
                    Conversation(state,model,Modifier.weight(1f),readerVisible=drawer.isClosed,onBrowse={ navigate("Chats") })
                    dev.ally.device.MessageQueueStack(state.queue,state.queueChanging,state.queueError,model::queueChange,Modifier.padding(horizontal=12.dp,vertical=4.dp))
                    ComposerBar(state,draft,{draft=it},model,link,onChief={ context.startActivity(Intent(context,dev.ally.phone.call.ChiefThreadActivity::class.java)) }) { submittedDrafts[state.selected?.id] = draft to listOf(state.share.text, draft).filter { it.isNotBlank() }.joinToString("\n\n"); model.send(draft); keyboard?.hide() }
                }
                "Chats" -> ChatLibrary(state,model,Modifier.weight(1f)) { page="Chat" }
                "Inbox" -> AlertInbox(inbox,(state.chats+state.running+listOfNotNull(state.selected)).distinctBy { it.id },Modifier.weight(1f)) { id -> navigate("Chat"); model.select(id) }
                "Styles" -> PhoneAppearance(Modifier.weight(1f),changeLook)
                "Settings" -> PhoneSettings(link,Modifier.weight(1f)) { navigate("Styles") }
            }
        }
        // Lights while the reply is being written (or while listening), not while the agent only thinks.
        val writing = dev.ally.device.rememberTextGrowing(if (state.busy || state.externalRunning) state.liveText else "")
        PhoneScreenHalo(state.recording || writing, Modifier.matchParentSize())
        }
    }
}

@Composable
private fun Conversation(state: PhoneState,model: PhoneModel,modifier: Modifier,readerVisible: Boolean,onBrowse: ()->Unit) {
    val deviceInbox by DeviceLink.inbox.collectAsStateWithLifecycle()
    val requests = dev.ally.device.DeviceInteractions.forChat(deviceInbox,state.selected?.id,state.selected?.sessionKey,state.readReceipt?.key)
    val activeRequests = if(state.busy && state.activityStartedAt > 0) requests.filter { dev.ally.device.DeviceInteractions.requestedAt(it) >= state.activityStartedAt } else emptyList()
    val timeline = dev.ally.device.DeviceInteractions.timeline(requests - activeRequests.toSet(),state.messages,{it.id},{it.timestamp},{it.role})
    val scroll=rememberLazyListState()
    val scrollScope = rememberCoroutineScope()
    var followLatest by remember(state.selected?.id) { mutableStateOf(true) }
    LaunchedEffect(scroll) {
        snapshotFlow { scroll.firstVisibleItemIndex to scroll.firstVisibleItemScrollOffset }.collect {
            if (scroll.isScrollInProgress) followLatest = !scroll.canScrollForward
        }
    }
    val awayFromLatest by remember { derivedStateOf { scroll.canScrollForward } }
    var lastSeenTail by remember(state.selected?.id) { mutableStateOf<String?>(null) }
    LaunchedEffect(awayFromLatest, state.messages.lastOrNull()?.id) {
        if (!awayFromLatest) { lastSeenTail = state.messages.lastOrNull()?.id; followLatest = true }
    }
    val readerLifecycle = LocalLifecycleOwner.current.lifecycle
    val receipt = state.readReceipt
    val latestReplyId = state.messages.lastOrNull { it.role == "assistant" }?.id
    LaunchedEffect(receipt, latestReplyId, readerVisible, state.busy, state.externalRunning) {
        if (receipt?.unread == true && readerVisible && !state.busy && !state.externalRunning && latestReplyId != null) {
            readerLifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
                while (isActive) {
                    delay(500)
                    if (scroll.layoutInfo.visibleItemsInfo.any { it.key == latestReplyId }) model.viewed(receipt)
                    delay(2000)
                }
            }
        }
    }
    // Pagination prepends must keep the reader's position; only follow new tail messages.
    var previousChat by remember { mutableStateOf<String?>(null) }
    var previousTail by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(state.selected?.id,state.messages.lastOrNull()?.id,state.busy,state.liveText,state.approval?.optString("id")) {
        val changedChat=previousChat!=state.selected?.id
        val changedTail=previousTail!=state.messages.lastOrNull()?.id
        if(changedChat || (followLatest && (changedTail || state.busy || state.approval!=null))) { withFrameNanos { }; scroll.scrollToItem((scroll.layoutInfo.totalItemsCount-1).coerceAtLeast(0)) }
        previousChat=state.selected?.id; previousTail=state.messages.lastOrNull()?.id
    }
    Box(modifier.fillMaxWidth()) {
        if(requests.isEmpty() && state.messages.isEmpty() && !state.loading && state.error.isBlank() && !state.busy && state.liveText.isBlank()) {
            FlowBackdrop(Modifier.matchParentSize())
            Column(Modifier.align(Alignment.Center).padding(horizontal=32.dp).offset(y=(-28).dp),horizontalAlignment=Alignment.CenterHorizontally) {
                PresenceOrb(Modifier.size(104.dp),state.busy)
                Spacer(Modifier.height(20.dp))
                Text("Hey, what’s on\nyour mind?",fontFamily=Geist,fontSize=30.sp,lineHeight=37.sp,letterSpacing=(-1).sp,textAlign=androidx.compose.ui.text.style.TextAlign.Center)
                Text(if(state.selected==null) "A little closer to your desktop." else "Pick up where you left off.",fontSize=13.sp,color=Muted,modifier=Modifier.padding(top=14.dp))
                if(state.selected==null) OutlinedButton(onBrowse,modifier=Modifier.padding(top=28.dp),shape=RoundedCornerShape(8.dp),border=BorderStroke(1.dp,Line)) { Text("Your conversations",fontSize=13.sp); Spacer(Modifier.width(16.dp)); Glyph("chevron",Modifier.size(14.dp)) }
            }
        }
        if(requests.isNotEmpty() || state.messages.isNotEmpty() || state.loading || state.error.isNotBlank() || state.busy || state.liveText.isNotBlank() || state.approval!=null) LazyColumn(Modifier.fillMaxSize(),state=scroll,contentPadding=PaddingValues(start=24.dp,end=24.dp,top=12.dp,bottom=24.dp),verticalArrangement=Arrangement.spacedBy(28.dp)) {
            if(state.before!=null) item(key="older") { TextButton(model::older,enabled=!state.loading,modifier=Modifier.fillMaxWidth()) { Text("Load earlier messages",color=Muted,fontSize=12.sp) } }
            if(state.loading && state.messages.isEmpty()) item { Text("Opening your conversation…",color=Muted,fontSize=13.sp) }
            // A reply can arrive live and again from history; duplicate keys would crash the list (and the control service with it).
            items(timeline.distinctBy { it.id },key={it.id}) { entry ->
                entry.request?.let { DeviceInteractionCard(it) }
                entry.message?.let { message ->
                Column(Modifier.fillMaxWidth(),horizontalAlignment=if(message.role=="user") Alignment.End else Alignment.Start) {
                    if(message.role=="user") {
                        androidx.compose.foundation.text.selection.SelectionContainer {
                            Text(message.text,fontSize=15.sp,lineHeight=24.sp,fontFamily=Geist,modifier=Modifier.widthIn(max=310.dp).clip(RoundedCornerShape(16.dp,16.dp,4.dp,16.dp)).background(Panel).padding(horizontal=16.dp,vertical=12.dp))
                        }
                    } else {
                        Row(verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(6.dp),modifier=Modifier.padding(bottom=10.dp)) {
                            PresenceOrb(Modifier.size(24.dp)); MicroLabel(state.selected?.engine ?: dev.ally.device.ChatKey.short(state.provider),color=providerColor(state.selected?.provider ?: state.provider))
                        }
                        AssistantTurn(message.steps, message.commentary, message.timeline, message.plan, message.text, running = state.externalRunning && message.id == state.messages.lastOrNull()?.id, durationMs = message.durationMs, activity = "Working in another app…", requests=entry.requests)
                        message.cards.forEachIndexed { index, card -> key(message.id, index) {
                            Spacer(Modifier.height(16.dp))
                            ReplyCardView(card, !state.busy && !state.loading && !state.recording && !state.transcribing, model::send)
                        } }
                    }
                    AttachmentView(message.attachments.filterNot { asset -> message.steps.any { step -> step.attachments.any { it.id == asset.id } } })
                }
                }
            }
            if(state.busy) item(key="live-activity") {
                AssistantTurn(state.steps, state.progress.filter { it.kind == "commentary" }.map { it.text }, state.timeline, state.plan, "", running=true, startedAt=state.activityStartedAt, activity=state.activity, requests=activeRequests)
            }
            if(state.speaking) item(key="stop-progress-audio") { Row(Modifier.fillMaxWidth(),horizontalArrangement=Arrangement.End) { IconControl("stop", "Stop reply audio", onClick=model::stopSpeaking) } }
            if(state.speechError.isNotBlank()) item(key="speech-status") { Text(state.speechError,color=Muted,fontSize=12.sp) }
            // While the turn runs, an ordered timeline already shows the reply text in place; liveText still drives the glow.
            val liveInline = state.busy && dev.ally.device.chatTimelineHasText(state.timeline)
            if((state.liveText.isNotBlank() && !liveInline) || state.liveAttachments.isNotEmpty()) item(key="live-reply") { Column {
                if(!liveInline) { MicroLabel(if(state.busy) "Reply in progress" else "Latest reply",Modifier.padding(bottom=10.dp))
                MessageBody(state.liveText) }
                AttachmentView(state.liveAttachments.filterNot { asset -> state.steps.any { step -> step.attachments.any { it.id == asset.id } } })
            } }
            if(state.externalRunning && state.messages.lastOrNull()?.let { it.role == "assistant" && (it.steps.isNotEmpty() || it.commentary.isNotEmpty() || it.timeline.isNotEmpty() || it.plan != null) } != true) item(key="external-activity") {
                ChatActivity(emptyList(), emptyList(), running=true, activity="Working in another app…")
            }
            if(state.syncStatus.isNotBlank()) item(key="sync-status") { Text(state.syncStatus,color=Muted,fontSize=12.sp) }
            state.approval?.takeIf { approval -> requests.none { it.optString("id") == approval.optString("id") } }?.let { approval -> item(key="approval") { ChatApproval(approval,state.loading,model::answer) } }
            if(state.inputStatus.isNotBlank()) item(key="input-status") {
                val uncertain = state.inputStatus.startsWith("Your last message may not have arrived")
                StatusNote(state.inputStatus, if (uncertain) Warm else Muted, if (uncertain) "Resend" to model::retry else null, if (uncertain) "Discard" to model::dismissInput else null, !state.loading)
            }
            // Stopping is something you did, not a failure: a quiet note like Claude's "Interrupted", no buttons.
            if(state.error == "Stopped by you") item(key="error") { StatusNote("You stopped this response", Muted, null, null, true) }
            else if(state.error.isNotBlank()) item(key="error") { StatusNote(state.error, Warm, "Try again" to model::retry, "Dismiss" to model::dismissInput, !state.loading) }
        }
        if (awayFromLatest && !state.recording && !state.transcribing) FilledTonalButton(
            onClick = { followLatest = true; scrollScope.launch { scroll.animateScrollToItem((scroll.layoutInfo.totalItemsCount - 1).coerceAtLeast(0)) } },
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom=8.dp)) {
            Text(if (lastSeenTail != state.messages.lastOrNull()?.id) "↓ New reply · Latest" else "↓ Latest", fontSize=12.sp)
        }
        if(state.recording || state.transcribing) Column(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(124.dp).background(Ink).padding(horizontal=20.dp,vertical=8.dp)) {
            Text(state.liveTranscript.ifBlank { if(state.transcribing) "Finishing your words…" else "Listening…" },fontSize=12.sp,color=White,maxLines=3,overflow=TextOverflow.Ellipsis,modifier=Modifier.weight(1f))
            TextButton(model::cancelRecording,modifier=Modifier.height(48.dp)) { Text("Cancel voice",color=Muted,fontSize=11.sp) }
        }
    }
}

@Composable
private fun ChatLibrary(state: PhoneState,model: PhoneModel,modifier: Modifier,onSelect: ()->Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (isActive) { model.refreshRunning(); delay(5000) }
        }
    }
    var search by rememberSaveable { mutableStateOf("") }
    val visible=(state.chats+state.attentionChats).distinctBy { it.id }.filter { it.title.contains(search,true) || it.cwd.contains(search,true) }
    LazyColumn(modifier.fillMaxWidth(),contentPadding=PaddingValues(24.dp),verticalArrangement=Arrangement.spacedBy(8.dp)) {
        item { MicroLabel("Your workspace"); Text("Conversations",fontFamily=Geist,fontSize=29.sp,letterSpacing=(-.8).sp,modifier=Modifier.padding(top=8.dp,bottom=20.dp)) }
        item { Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Panel).padding(horizontal=14.dp,vertical=14.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(10.dp)) { Glyph("search",Modifier.size(17.dp),Muted); BasicTextField(search,{search=it},textStyle=TextStyle(color=White,fontFamily=Geist,fontSize=14.sp),singleLine=true,cursorBrush=SolidColor(White),modifier=Modifier.weight(1f).semantics { contentDescription="Search conversations" },decorationBox={inner -> if(search.isEmpty()) Text("Search chats or projects",color=Muted,fontSize=13.sp); inner() }) } }
        item { Row(Modifier.padding(vertical=10.dp).horizontalScroll(rememberScrollState()),horizontalArrangement=Arrangement.spacedBy(8.dp)) { dev.ally.device.ChatKey.providers.keys.forEach { provider ->
            val selected=state.provider==provider
            TextButton({model.catalog(provider)},enabled=!state.loading,shape=RoundedCornerShape(8.dp),colors=ButtonDefaults.textButtonColors(containerColor=if(selected) Panel else Color.Transparent),contentPadding=PaddingValues(horizontal=18.dp)) { Box(Modifier.size(6.dp).background(providerColor(provider),CircleShape)); Text(dev.ally.device.ChatKey.short(provider),color=if(selected) White else Muted,fontSize=13.sp,modifier=Modifier.padding(start=6.dp)) }
        } } }
        item { Text("Switch freely · each chat keeps working",color=Muted,fontSize=12.sp) }
        item { MicroLabel("Running · ${state.running.size}",color=Warm) }
        items(state.running.filter { it.title.contains(search,true) || it.cwd.contains(search,true) },key={"running:${it.id}"}) { chat ->
            LibraryChoice(chat,state.selected?.id,!state.recording && !state.transcribing) { model.select(chat.id); onSelect() }
        }
        if(state.runningStatus.isNotBlank()) item { Text(state.runningStatus,color=Muted,fontSize=12.sp,modifier=Modifier.padding(vertical=8.dp)) }
        if(search.isBlank() && (state.chats.isNotEmpty() || state.attentionChats.isNotEmpty())) {
            item { MicroLabel("Recent & unread") }
            items((state.chats+state.attentionChats).distinctBy { it.id }.sortedWith(compareByDescending<PhoneChat> { it.createdAt }.thenByDescending { it.id }),key={"recent:${it.id}"}) { chat -> LibraryChoice(chat,state.selected?.id,!state.recording && !state.transcribing) { model.select(chat.id); onSelect() } }
        }
        visible.groupBy { it.cwd }.forEach { (folder,chats) ->
            item(key="folder:$folder") { Row(Modifier.padding(top=14.dp,bottom=8.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(8.dp)) { Glyph("folder",Modifier.size(14.dp),Muted); MicroLabel(folderName(folder)); Text("${chats.size}",fontFamily=Mono,color=Muted,fontSize=9.sp) } }
            items(chats,key={it.id}) { chat ->
                val selected=state.selected?.id==chat.id
                Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(if(selected) Panel else Color.Transparent).clickable(enabled=!state.recording && !state.transcribing) { model.select(chat.id); onSelect() }.padding(horizontal=12.dp,vertical=15.dp),verticalAlignment=Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) { Text(chat.title.replace(Regex("\\s+")," "),fontFamily=Geist,fontSize=14.sp,lineHeight=21.sp,maxLines=2,overflow=TextOverflow.Ellipsis); if(selected) Text("Current conversation",color=Muted,fontSize=10.sp,modifier=Modifier.padding(top=4.dp)) }
                    if(chat.unread) PhoneUnreadDot()
                    if(selected) Glyph("check",Modifier.padding(start=12.dp).size(14.dp),Muted)
                }
            }
        }
        if(visible.isEmpty() && !state.loading) item { Text(if(search.isBlank()) "No conversations yet." else "No matches in loaded conversations.",color=Muted,modifier=Modifier.padding(vertical=24.dp)) }
        if(state.more!=null) item { TextButton({model.catalog(more=true)},enabled=!state.loading) { Text("Load more conversations") } }
        if(state.loading) item { LinearProgressIndicator(Modifier.fillMaxWidth(),color=Muted,trackColor=Panel) }
        if(state.error.isNotBlank()) item { Text(state.error,color=Warm); TextButton({model.catalog()}) { Text("Retry") } }
    }
}

@Composable
private fun LibraryChoice(chat: PhoneChat,selectedId: String?,enabled: Boolean,choose: ()->Unit) {
    Row(Modifier.fillMaxWidth().clip(RoundedCornerShape(8.dp)).background(if(chat.id==selectedId) Panel else Color.Transparent).clickable(enabled=enabled,onClick=choose).padding(horizontal=12.dp,vertical=12.dp),verticalAlignment=Alignment.CenterVertically) {
        Column(Modifier.weight(1f),verticalArrangement=Arrangement.spacedBy(4.dp)) {
            Text(chat.title.replace(Regex("\\s+")," "),fontSize=14.sp,maxLines=2,overflow=TextOverflow.Ellipsis)
            Row(verticalAlignment=Alignment.CenterVertically) { ProviderTag(chat.provider,label=chat.engine); Text(folderName(chat.cwd),fontSize=10.sp,color=Muted,maxLines=1,overflow=TextOverflow.Ellipsis,modifier=Modifier.padding(start=6.dp)) }
        }
        if(chat.unread) PhoneUnreadDot()
        if(chat.id==selectedId) Glyph("check",Modifier.padding(start=12.dp).size(14.dp),Muted)
    }
}

@Composable
private fun PhoneSettings(link: String,modifier: Modifier, appearance: ()->Unit) {
    val context=LocalContext.current
    val prefs=remember { DeviceLink.prefs(context) }
    var quiet by remember { mutableStateOf(prefs.getBoolean("deviceQuietHours",false)) }
    var muted by remember { mutableStateOf(prefs.getBoolean("muted",false)) }
    var haptics by remember { mutableStateOf(prefs.getBoolean("phone.haptics",true)) }
    var reviewVoice by remember { mutableStateOf(prefs.getBoolean("phone.voice.review",false)) }
    var pairing by rememberSaveable { mutableStateOf(false) }
    var endpoint by remember { mutableStateOf(prefs.getString("endpoint","https://ally.prxptn.com")!!) }
    var token by remember { mutableStateOf(prefs.getString("token","")!!) }
    var error by remember { mutableStateOf("") }
    val permission=rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed -> if(allowed) DeviceLink.start(context) }
    Column(modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal=16.dp,vertical=12.dp),verticalArrangement=Arrangement.spacedBy(6.dp)) {
        SettingsGroup(null) {
            Row(Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=14.dp),verticalAlignment=Alignment.CenterVertically) {
                PresenceOrb(Modifier.size(36.dp)); Column(Modifier.padding(start=12.dp).weight(1f)) { Text("Your PC",fontSize=15.sp); Text(link,color=Muted,fontSize=12.sp) }
            }
            GroupDivider()
            SettingRow("shield","Pairing","Private connection to Ally",onClick={pairing=!pairing})
            if(pairing) Column(Modifier.padding(horizontal=16.dp,vertical=8.dp),verticalArrangement=Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(endpoint,{endpoint=it},label={Text("HTTPS bridge address")},singleLine=true,modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(12.dp))
                OutlinedTextField(token,{token=it},label={Text("Pairing token")},singleLine=true,visualTransformation=PasswordVisualTransformation(),modifier=Modifier.fillMaxWidth(),shape=RoundedCornerShape(12.dp))
                Button({
                    if(!endpoint.trim().startsWith("https://") || token.isBlank()) error="Enter an HTTPS address and pairing token."
                    else { prefs.edit().putString("endpoint",endpoint.trim()).putString("token",token.trim()).apply(); DeviceLink.stop(context); error=""; pairing=false
                        if(android.os.Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) permission.launch(Manifest.permission.POST_NOTIFICATIONS) else DeviceLink.start(context)
                    }
                },shape=RoundedCornerShape(50)) { Text("Save & connect") }
                if(error.isNotEmpty()) Text(error,color=Warm,fontSize=12.sp)
            }
            GroupDivider()
            SettingRow("chat",if(prefs.getBoolean("deviceConnected",false)) "Disconnect" else "Keep connected","Receive notes while Ally is in the background") {
                if(prefs.getBoolean("deviceConnected",false)) DeviceLink.stop(context)
                else if(android.os.Build.VERSION.SDK_INT>=33 && context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                else DeviceLink.start(context)
            }
        }
        SettingsGroup("Chief & voice") {
            var powerChief by remember { mutableStateOf(prefs.getBoolean("phone.assistant.chief",true)) }
            ToggleRow("Power button talks to Chief","Off picks a chat instead",powerChief) { powerChief=it; prefs.edit().putBoolean("phone.assistant.chief",it).apply() }
            GroupDivider()
            ToggleRow("Review before sending","Put your words in the composer when you release",reviewVoice) { reviewVoice=it; prefs.edit().putBoolean("phone.voice.review",it).apply() }
            GroupDivider()
            PhoneAssistantSetting()
            GroupDivider()
            SettingRow("shield","Microphone & app permissions","Manage access in Android settings") {
                context.startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,android.net.Uri.parse("package:${context.packageName}")))
            }
        }
        SettingsGroup("Notifications") {
            ToggleRow("Quiet hours","10 pm–8 am",quiet) { quiet=it; prefs.edit().putBoolean("deviceQuietHours",it).apply() }
            GroupDivider()
            ToggleRow("Mute alerts","Still listed in Activity",muted) { muted=it; prefs.edit().putBoolean("muted",it).apply() }
            GroupDivider()
            SettingRow("inbox","Android notification settings","Sound, vibration & notification access") {
                context.startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,context.packageName))
            }
        }
        SettingsGroup("Appearance") {
            SettingRow("styles","Styles","Orb, colours, glow & motion",appearance)
            GroupDivider()
            SettingRow("styles","Phone notch","Top pill, event cards and control glow") {
                context.startActivity(Intent(context,dev.ally.phone.notch.PhoneNotchSettingsActivity::class.java))
            }
            GroupDivider()
            ToggleRow("Touch feedback","Gentle pulses for voice, sends and decisions",haptics) { haptics=it; prefs.edit().putBoolean("phone.haptics",it).apply(); if(it) PhoneHaptics.pulse(context,true) }
        }
        SettingsGroup("Engines & devices") {
            SettingRow("phone","Codex on this phone","Auto, this phone or PC; sign in to run here") {
                context.startActivity(Intent(context,dev.ally.phone.codex.CodexPhoneActivity::class.java))
            }
            GroupDivider()
            val holdOn=prefs.getBoolean("hold.enabled",false)
            val holdNote=when{ !holdOn->"Off · hold your phone by your PC to hand off"; AllyControlService.instance==null->"Needs Ally accessibility · tap to fix"; else->"On · hold your phone by your PC to hand off" }
            SettingRow("shield","Hold-close handoff",holdNote) {
                context.startActivity(Intent(context,PhysicalTapSettingsActivity::class.java))
            }
            GroupDivider()
            SettingRow("laptop","Let your PC reach this phone","Wireless-debugging pairing for mirroring and installs") {
                context.startActivity(Intent(context,dev.ally.device.DeviceAccessActivity::class.java))
            }
        }
        Text("Choose access in each conversation. Device actions, payments and deletions always need your approval on a device.",color=Muted,fontSize=12.sp,lineHeight=18.sp,modifier=Modifier.padding(horizontal=8.dp,vertical=12.dp))
    }
}

/** A titled rounded card of rows, like the grouped lists in Claude's and ChatGPT's settings. */
@Composable
internal fun SettingsGroup(title: String?, content: @Composable ColumnScope.() -> Unit) {
    if(title!=null) Text(title,color=Muted,fontSize=13.sp,modifier=Modifier.padding(start=8.dp,top=18.dp,bottom=8.dp))
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Panel),content=content)
}
@Composable
internal fun GroupDivider() = HorizontalDivider(color=Line,thickness=.5.dp,modifier=Modifier.padding(start=50.dp))

@Composable
internal fun SettingRow(icon: String,title: String,subtitle: String,onClick: ()->Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick=onClick).padding(horizontal=16.dp,vertical=13.dp),verticalAlignment=Alignment.CenterVertically,horizontalArrangement=Arrangement.spacedBy(14.dp)) {
        Glyph(icon,Modifier.size(20.dp),White.copy(alpha=.8f)); Column(Modifier.weight(1f)) { Text(title,fontSize=15.sp); Text(subtitle,color=Muted,fontSize=12.sp,lineHeight=16.sp) }; Glyph("chevron",Modifier.size(14.dp),Muted)
    }
}

@Composable
internal fun ToggleRow(title: String,subtitle: String,value: Boolean,change: (Boolean)->Unit) {
    val m=Modifier.fillMaxWidth().padding(horizontal=16.dp,vertical=11.dp)
    if(LocalPhoneLook.current.liquidGlass) { Row(m,verticalAlignment=Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Text(title,fontSize=15.sp); Text(subtitle,color=Muted,fontSize=12.sp) }; GlassSwitch(value,title,change) }; return }
    Row(m,verticalAlignment=Alignment.CenterVertically) { Column(Modifier.weight(1f)) { Text(title,fontSize=15.sp); Text(subtitle,color=Muted,fontSize=12.sp) }; Switch(value,change,colors=SwitchDefaults.colors(checkedThumbColor=Ink,checkedTrackColor=White,uncheckedTrackColor=Panel,uncheckedBorderColor=Line)
) }
}
@Composable
internal fun ChatApproval(request: JSONObject, sending: Boolean, answer: (String, Map<String, String>) -> Unit) {
    var values by remember(request.optString("id")) { mutableStateOf<Map<String, String>>(emptyMap()) }
    val fields = request.optJSONArray("fields"); val actions = request.optJSONArray("actions")
    // Claude's permission prompt: who is asking, what, then the choices. Same decisions, same rules.
    val asker = dev.ally.device.DeviceAlerts.chat(request)?.substringBefore(':')
    val question = request.optString("kind") == "question"
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(18.dp)).background(Panel).border(.5.dp, Line, RoundedCornerShape(18.dp)).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(8.dp).background(asker?.let { providerColor(it) } ?: Warm, CircleShape))
            Text("${asker?.let { dev.ally.device.ChatKey.label(it) } ?: "Ally"} ${if (question) "has a question" else "wants your OK"}", color = Muted, fontSize = 12.sp)
        }
        Text(request.optString("title"), fontFamily = Geist, fontSize = 16.sp, lineHeight = 22.sp)
        request.optString("detail").takeIf { it.isNotBlank() }?.let { detail ->
            androidx.compose.foundation.text.selection.SelectionContainer { Text(detail, fontFamily = Mono, fontSize = 12.sp, lineHeight = 17.sp, color = White.copy(alpha = .8f), maxLines = 12, overflow = TextOverflow.Ellipsis,
                modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(10.dp)).background(Ink).padding(12.dp)) }
        }
        AttachmentView(AttachmentParser.list(request))
        for (i in 0 until (fields?.length() ?: 0)) { val field = fields!!.getJSONObject(i); val id = field.getString("id"); val options = field.optJSONArray("options")
            Text(field.optString("label"), fontSize = 12.sp)
            for (j in 0 until (options?.length() ?: 0)) { val option = options!!.getJSONObject(j); FilterChip(selected = values[id] == option.optString("value"), onClick = { values = values + (id to option.optString("value")) }, label = { Text(option.optString("label")) }, enabled = !sending) }
            if (field.optBoolean("freeText")) OutlinedTextField(values[id] ?: "", { values = values + (id to it.take(4000)) }, enabled = !sending, label = {Text("Your answer")}, visualTransformation = if (field.optBoolean("secret")) PasswordVisualTransformation() else androidx.compose.ui.text.input.VisualTransformation.None)
        }
        val complete = (0 until (fields?.length() ?: 0)).all { val f = fields!!.getJSONObject(it); !f.optBoolean("required") || !values[f.getString("id")].isNullOrBlank() }
        if(sending) Text("Sending your decision…",color=Muted,fontSize=12.sp)
        val refusals = setOf("decline", "cancel", "reject", "deny")
        val choices = (0 until (actions?.length() ?: 0)).map { actions!!.getJSONObject(it) }
        val stacked = choices.size > 2 || choices.any { it.optString("label").length > 14 }
        @Composable fun Choices(slot: Modifier) {
            // Refusal on the left, outlined; the approving choice filled white, like Claude's Deny / Allow.
            choices.sortedBy { it.optString("value") !in refusals }.forEach { action ->
                val refuse = action.optString("value") in refusals
                val enabled = !sending && (complete || refuse)
                if (refuse) OutlinedButton({ answer(action.getString("value"), values) }, slot.heightIn(min = 48.dp), enabled = enabled, shape = RoundedCornerShape(50), border = BorderStroke(1.dp, Line)) { Text(action.optString("label"), color = White, fontSize = 14.sp, maxLines = 1) }
                else Button({ answer(action.getString("value"), values) }, slot.heightIn(min = 48.dp), enabled = enabled, shape = RoundedCornerShape(50), colors = ButtonDefaults.buttonColors(containerColor = White, contentColor = Ink)) { Text(action.optString("label"), fontSize = 14.sp, maxLines = 1) }
            }
        }
        if (stacked) Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) { Choices(Modifier.fillMaxWidth()) }
        else Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) { Choices(Modifier.weight(1f)) }
    }
}

@Composable
internal fun PhoneUnreadDot() { Box(Modifier.padding(horizontal=8.dp).size(6.dp).background(Color(0xFF60A5FA), CircleShape).semantics { contentDescription = "Unread reply" }) }

