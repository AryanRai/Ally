package dev.ally.phone

import dev.ally.device.*
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.*
import androidx.compose.ui.graphics.toArgb

class AllyPhoneApplication : AssistantApplication() {
    var activityVisible = false
    val model: PhoneModel by lazy { PhoneModel(this) }
    override fun onCreate() { super.onCreate(); dev.ally.phone.call.CallLink.install(); dev.ally.phone.codex.PhoneCodex.install(this); ControlBridge.install(this); DeviceLink.closeNotificationShade = { AllyControlService.instance?.dismissShade() == true }; PhysicalTapService.install();PhoneStream.install();NativeMedia.install();AcousticProbeService.install(); dev.ally.phone.notch.PhoneNotch.resume(this) }
    override val assistantHost: AssistantHost by lazy { object : AssistantHost {
        override val provider get() = model.state.value.provider
        override fun permissionFor(chatId: String) = DeviceLink.prefs(this@AllyPhoneApplication).getString("phonePermission:$chatId", "readonly")!!
        override fun acceptTurn(chatId: String, turnId: String) = model.acceptAssistantTurn(chatId, turnId)
        override fun openChat(chatId: String) = model.select(chatId)
        override fun prepareVoice() { AcousticProbeService.instance?.cancelForVoice(); model.stopSpeaking() }
        override fun phoneCodexAvailable() = dev.ally.phone.codex.PhoneCodex.available(this@AllyPhoneApplication)
        override fun openPhoneCodex(text: String) { startActivity(android.content.Intent(this@AllyPhoneApplication,dev.ally.phone.codex.CodexPhoneActivity::class.java).putExtra("draft",text).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK)) }
        override suspend fun routePhoneCodex(text: String, requestId: String): Boolean {
            val runtime=dev.ally.phone.codex.PhoneCodex
            val engine=dev.ally.phone.codex.PhoneEngine
            // The engine picks this phone (or the request is explicitly about the phone): run here. Decided before any send.
            val here=engine.runsOnPhone(this@AllyPhoneApplication) || (engine.mode(this@AllyPhoneApplication)!="pc" && DeviceLink.prefs(this@AllyPhoneApplication).getBoolean("phone.codex.autoRoute",true) && dev.ally.phone.codex.PhoneExecutionRouter.target(text)==dev.ally.phone.codex.PhoneExecutionRouter.Target.PHONE)
            if(!runtime.status.value.signedIn || !here)return false
            val id=runtime.routedChat(this@AllyPhoneApplication,requestId)
            val result=runtime.request("/v1/messages",org.json.JSONObject().put("chatId",id).put("requestId",requestId).put("text",text))?:return false
            withContext(Dispatchers.Main){model.acceptAssistantTurn(id,result.getString("id"))}
            return true
        }
        override fun phoneCodexSignedIn() = dev.ally.phone.codex.PhoneCodex.knownSignedIn(this@AllyPhoneApplication)
        override fun phoneCodexChats() = dev.ally.phone.codex.PhoneCodex.recentChats().map { AssistantChoice(it.getString("id"), it.optString("title").ifBlank { "Phone chat" }, AssistantRoutePicker.PHONE) }
        override suspend fun sendPhoneCodex(chatId: String?, text: String, requestId: String): String? {
            val runtime=dev.ally.phone.codex.PhoneCodex
            val id=chatId?.takeIf(runtime::owns) ?: runtime.routedChat(this@AllyPhoneApplication,requestId)
            val result=runtime.request("/v1/messages",org.json.JSONObject().put("chatId",id).put("requestId",requestId).put("text",text))?:return null
            withContext(Dispatchers.Main){model.acceptAssistantTurn(id,result.getString("id"))}
            return id
        }
        override fun speechDetector() = PhoneSpeechDetector(this@AllyPhoneApplication)
        override fun haloAppearance(): AssistantHaloAppearance = liveLook(this@AllyPhoneApplication)
        override fun presentationVisible(visible: Boolean) { model.foreground = visible || activityVisible }
        override fun chiefAvailable(): Boolean {
            val prefs = DeviceLink.prefs(this@AllyPhoneApplication)
            return prefs.getBoolean("phone.assistant.chief", true) && dev.ally.phone.call.CallPolicy.url(prefs.getString("endpoint", "").orEmpty()) != null && !prefs.getString("token", "").isNullOrBlank()
        }
        override val chief = dev.ally.phone.call.AllyCall.state.map { c -> ChiefSession(c.status, c.error, c.lines.map { ChiefLine(it.role, it.text) }, c.level, c.speaking, c.muted) }
        override fun chiefActive() = dev.ally.phone.call.AllyCall.active()
        override fun chiefDockVisible(visible: Boolean) { dev.ally.phone.call.AllyCall.chiefDockVisible.value = visible }
        override fun chiefStart() {
            if (dev.ally.phone.call.AllyCall.active()) return
            // The microphone foreground service owns the call, as with the in-app call button.
            runCatching { startForegroundService(android.content.Intent(this@AllyPhoneApplication, dev.ally.phone.call.AllyCallService::class.java)) }
                .onFailure { dev.ally.phone.call.AllyCall.start(this@AllyPhoneApplication) }
        }
        override fun chiefEnd() { if (dev.ally.phone.call.AllyCall.active()) startService(android.content.Intent(this@AllyPhoneApplication, dev.ally.phone.call.AllyCallService::class.java).setAction(dev.ally.phone.call.AllyCallService.ACTION_END)) }
        override fun chiefMute(muted: Boolean) = dev.ally.phone.call.AllyCall.setMuted(muted)
        override fun chiefText(text: String) = dev.ally.phone.call.AllyCall.sendText(text)
        override fun chiefImage(jpeg: ByteArray) = dev.ally.phone.call.AllyCall.shareImage(jpeg)
        // Swiping the power-button sheet up opens the whole Chief thread; the call screen is one tap from there.
        override fun chiefLiveIntent(action: String) = if (action == "open") android.content.Intent(this@AllyPhoneApplication, dev.ally.phone.call.ChiefThreadActivity::class.java).addFlags(android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP)
            else android.content.Intent(this@AllyPhoneApplication, dev.ally.phone.call.AllyCallActivity::class.java)
            .putExtra(dev.ally.phone.call.AllyCallActivity.EXTRA_ACTION, action)
            .putExtra(dev.ally.phone.call.AllyCallActivity.EXTRA_JOIN, action == "camera")
            .addFlags(android.content.Intent.FLAG_ACTIVITY_SINGLE_TOP)
        override fun chiefRecent(done: (String?) -> Unit) {
            scope.launch {
                val rows = runCatching { dev.ally.phone.call.ChiefThreadLayout.parse(dev.ally.phone.call.ChiefThreadActivity.get(this@AllyPhoneApplication, "/v1/chief/thread?limit=12").optJSONArray("entries")) }.getOrNull()
                done(rows?.lastOrNull { it.kind == "message" && it.role == "chief" }?.text)
            }
        }
        override fun chiefTextMode(enabled: Boolean) = dev.ally.phone.call.AllyCall.setTextMode(enabled)
        override fun chiefScreenSharing() = dev.ally.phone.call.CallScreenShareService.sharing.value
        override fun chiefStopScreenSharing() = dev.ally.phone.call.CallScreenShareService.stop(this@AllyPhoneApplication)
        override val snapshots = model.state.map { s -> AssistantSnapshot(
            readReceipt = s.readReceipt.takeIf { s.voiceDraft.isBlank() && !s.recording && !s.transcribing && (s.liveText.isBlank() || s.liveText == s.messages.lastOrNull { m -> m.role == "assistant" }?.text) },
            title = s.selected?.title ?: "Choose a chat", status = when {
                s.recording -> "Listening · release to send"
                s.transcribing -> "Finishing your words…"
                s.error.isNotBlank() -> s.error
                s.approval != null -> "Approval needed · expand to review"
                s.inputStatus.isNotBlank() -> s.inputStatus
                s.busy || s.externalRunning -> s.activity.ifBlank { "Working…" }
                s.loading -> "Connecting…"
                else -> "Hold the orb to talk"
            }, text = if (s.recording || s.transcribing) s.liveTranscript else s.voiceDraft.ifBlank { s.liveText }.ifBlank { s.progress.lastOrNull()?.text.orEmpty() }.ifBlank { s.messages.lastOrNull { it.role == "assistant" }?.text ?: "" },
            chatId = s.selected?.id, recording = s.recording, working = s.busy || s.externalRunning || s.transcribing, level = if(s.recording) s.microphoneLevel else s.speakerLevel, mode = s.inputMode, speaking = s.speaking,
            needsAttention = s.approval != null || s.error.isNotBlank()) }
        private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
        override fun refresh() { scope.launch { model.refreshSelected() } }
        override fun start() = model.startRecording()
        override fun release() = model.finishAssistantRecording()
        override fun cancel() = model.cancelRecording()
        override fun send(text: String) = model.send(text)
        override suspend fun viewed(receipt: ChatReadReceipt) = model.viewed(receipt)
        override fun mode(value: String) = model.inputMode(value)
    } }
}
