package dev.ally.device

import android.app.Application
import kotlinx.coroutines.flow.Flow

data class AssistantSnapshot(val title: String, val status: String, val text: String = "", val recording: Boolean = false,
    val working: Boolean = false, val level: Float = 0f, val mode: String = "queue", val needsAttention: Boolean = false, val readReceipt: ChatReadReceipt? = null, val choices: List<AssistantChoice> = emptyList(), val chatId: String? = null, val selected: String? = null, val speaking: Boolean = false)

/** The Chief of Staff live session as the power-button overlay shows it (phone only). */
data class ChiefLine(val role: String, val text: String)
data class ChiefSession(val status: String = "idle", val error: String? = null, val lines: List<ChiefLine> = emptyList(),
    val level: Float = 0f, val speaking: Boolean = false, val muted: Boolean = false)

data class AssistantHaloAppearance(val style: String, val colors: List<Int>, val listeningEyes: Boolean)

interface AssistantHost {
    val provider: String
    fun permissionFor(chatId: String): String
    fun acceptTurn(chatId: String, turnId: String)
    fun openChat(chatId: String)
    fun prepareVoice() {}
    fun phoneCodexAvailable(): Boolean = false
    fun openPhoneCodex(text: String) {}
    suspend fun routePhoneCodex(text: String, requestId: String): Boolean = false
    /** Last known phone sign-in; a phone turn still checks the account before it runs. */
    fun phoneCodexSignedIn(): Boolean = false
    /** Phone Codex chats, newest first, as provider "phone". */
    fun phoneCodexChats(): List<AssistantChoice> = emptyList()
    /** Sends [text] to an existing phone chat, or to a new one when [chatId] is null. Returns the chat id. */
    suspend fun sendPhoneCodex(chatId: String?, text: String, requestId: String): String? = null
    fun speechDetector(): dev.ally.device.voice.PcmSpeechDetector? = null
    fun haloAppearance(): AssistantHaloAppearance? = null
    fun presentationVisible(visible: Boolean) {}
    /** True when the power button should talk to the Chief of Staff directly (paired PC, enabled). */
    fun chiefAvailable(): Boolean = false
    val chief: Flow<ChiefSession> get() = kotlinx.coroutines.flow.emptyFlow()
    /** A Chief call is connecting or live (it keeps running in the background while the overlay is closed). */
    fun chiefActive(): Boolean = false
    fun chiefDockVisible(visible: Boolean) {}
    fun chiefStart() {}
    fun chiefEnd() {}
    fun chiefMute(muted: Boolean) {}
    fun chiefText(text: String): Boolean = false
    fun chiefImage(jpeg: ByteArray) {}
    /** Full-screen call UI; the call keeps running. */
    fun chiefLiveIntent(action: String): android.content.Intent? = null
    /** The Chief's last line from its ongoing thread, delivered on the main thread (null when unknown). */
    fun chiefRecent(done: (String?) -> Unit) {}
    fun chiefTextMode(enabled: Boolean) {}
    fun chiefScreenSharing(): Boolean = false
    fun chiefStopScreenSharing() {}
    val snapshots: Flow<AssistantSnapshot>
    fun refresh()
    fun start()
    fun release()
    fun cancel()
    fun send(text: String)
    suspend fun viewed(receipt: ChatReadReceipt) {}
    fun mode(value: String)
}
abstract class AssistantApplication : Application() { abstract val assistantHost: AssistantHost }
object AssistantVisibility { var visible: Boolean = false; var recording: Boolean = false }

/** Only an observed press owns a release. Cancellation never submits audio. */
class AssistantHold(private val start: () -> Unit, private val release: () -> Unit, private val cancel: () -> Unit) {
    var held: Boolean = false; private set
    fun down() { if (!held) { held = true; start() } }
    fun up() { if (held) { held = false; release() } }
    fun abort() { if (held) { held = false; cancel() } }
}
