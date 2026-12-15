package dev.ally.phone.call

import android.annotation.SuppressLint
import android.content.Context
import android.media.*
import dev.ally.device.DeviceLink
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import okhttp3.*
import okio.ByteString
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import kotlin.math.sqrt

/** Live call with Ally's Chief of Staff through the paired desktop bridge (/v1/calls/live). One call across PC, phone and watch. */
data class CallLine(val role: String, val text: String)
data class CallState(
    val status: String = "idle", // idle | connecting | live | ended
    val error: String? = null,
    val muted: Boolean = false,
    val textMode: Boolean = false,
    val speaking: Boolean = false,
    val level: Float = 0f,
    val startedAt: Long = 0L,
    val elsewhere: String? = null,
    /** The desktop thread id of this call; its saved lines are shown from `lines` while it runs. */
    val callId: String? = null,
    val lines: List<CallLine> = emptyList(),
)

object CallPolicy {
    /** Merge streamed transcription fragments into caption lines; keep the last 40. */
    fun append(lines: List<CallLine>, role: String, text: String): List<CallLine> {
        if (text.isBlank()) return lines
        val last = lines.lastOrNull()
        val next = if (last?.role == role) lines.dropLast(1) + last.copy(text = (last.text + text).take(2000)) else lines + CallLine(role, text.trimStart())
        return next.takeLast(40)
    }
    fun url(endpoint: String, device: String = "phone"): String? {
        val base = endpoint.trimEnd('/')
        if (!base.startsWith("https://")) return null
        return base.replaceFirst("https://", "wss://") + "/v1/calls/live?device=$device"
    }
    fun level(pcm: ByteArray, size: Int): Float {
        var sum = 0.0; var n = 0; var i = 0
        while (i + 1 < size) { val s = (pcm[i].toInt() and 0xff) or (pcm[i + 1].toInt() shl 8); sum += s.toDouble() * s; n++; i += 2 }
        return if (n == 0) 0f else (sqrt(sum / n) / 6000).toFloat().coerceIn(0f, 1f)
    }
}

object AllyCall {
    private val _state = MutableStateFlow(CallState())
    val state: StateFlow<CallState> = _state
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val client by lazy { OkHttpClient.Builder().pingInterval(20, TimeUnit.SECONDS).readTimeout(0, TimeUnit.MILLISECONDS).build() }
    @Volatile private var socket: WebSocket? = null
    private var mic: Job? = null
    private var player: AudioTrack? = null
    private var lastAudio = 0L
    internal val chiefDockVisible = MutableStateFlow(false)
    internal val liveScreenVisible = MutableStateFlow(false)

    fun active() = _state.value.status == "connecting" || _state.value.status == "live"
    private var appContext: Context? = null
    @Volatile private var pendingText: String? = null
    @Volatile private var startAsText = false
    @Volatile private var lastActivity = 0L
    private var idle: Job? = null
    /** How long a typed-only session (texting the Chief) stays open with nothing said. */
    private const val TEXT_IDLE_MS = 3 * 60_000L

    /** Texting the Chief with no call open: the next session starts in text mode (no microphone) and sends this line once ready. */
    fun queueText(text: String): Boolean {
        val line = text.trim().take(4000)
        if (line.isBlank() || active()) return false
        pendingText = line; startAsText = true
        return true
    }

    fun start(context: Context) {
        if (active()) return
        val prefs = DeviceLink.prefs(context)
        val url = CallPolicy.url(prefs.getString("endpoint", "").orEmpty())
        val token = prefs.getString("token", "").orEmpty()
        if (url == null || token.isBlank()) { pendingText = null; startAsText = false; _state.value = CallState(status = "ended", error = "Pair this phone with Ally on your PC first."); return }
        appContext = context.applicationContext
        _state.value = CallState(status = "connecting", textMode = startAsText)
        // Texting needs no call audio; routing starts when the session switches to voice.
        if (!startAsText) CallAudio.start(context)
        startAsText = false
        val request = Request.Builder().url(url).header("Authorization", "Bearer $token").build()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) { if (socket === webSocket) event(context.applicationContext, text) }
            override fun onMessage(webSocket: WebSocket, bytes: ByteString) { if (socket === webSocket) play(bytes.toByteArray()) }
            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (socket !== webSocket) return
                val reason = when (response?.code) { 401 -> "Ally on your PC didn't accept this phone. Pair again."; 503, 404 -> "Calls aren't set up on your PC yet (Gemini Live)."; 409 -> "Your PC is already on another call."; else -> "Call dropped: ${t.message ?: "connection lost"}" }
                finish(reason)
            }
            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) { if (socket === webSocket) finish(reason.takeIf { code != 1000 && it.isNotBlank() }) }
        })
    }

    private fun event(context: Context, text: String) {
        val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
        when (msg.optString("type")) {
            "ready" -> {
                _state.value = _state.value.copy(status = "live", startedAt = System.currentTimeMillis(), callId = msg.optString("callId").takeIf { it.isNotBlank() })
                lastActivity = System.currentTimeMillis()
                if (!_state.value.textMode) startMic(context)
                pendingImage?.takeIf { System.currentTimeMillis() - pendingAt < 30_000 }?.let { sendImage(it) }; pendingImage = null
                pendingText?.let { pendingText = null; sendText(it) }
                watchIdle()
            }
            "transcript" -> { lastActivity = System.currentTimeMillis(); _state.value = _state.value.copy(lines = CallPolicy.append(_state.value.lines, msg.optString("role"), msg.optString("text"))) }
            "interrupted" -> { player?.run { pause(); flush(); play() }; _state.value = _state.value.copy(speaking = false) }
            "turn_complete" -> _state.value = _state.value.copy(speaking = false)
            "handoff" -> { val to = msg.optString("to"); stopMedia(); socket?.close(1000, "handoff"); socket = null; _state.value = _state.value.copy(status = "ended", elsewhere = to.ifBlank { "desktop" }, speaking = false) }
            "error" -> _state.value = _state.value.copy(error = msg.optString("error").take(300))
        }
    }

    @SuppressLint("MissingPermission") // Callers check RECORD_AUDIO before start().
    private fun startMic(context: Context) {
        mic?.cancel()
        mic = scope.launch {
            val rate = 16000
            val size = maxOf(AudioRecord.getMinBufferSize(rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT), 3200)
            val record = runCatching { AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, size * 2) }.getOrNull()
            if (record == null || record.state != AudioRecord.STATE_INITIALIZED) { _state.value = _state.value.copy(error = "Microphone unavailable"); return@launch }
            val echo = if (android.media.audiofx.AcousticEchoCanceler.isAvailable()) android.media.audiofx.AcousticEchoCanceler.create(record.audioSessionId)?.apply { enabled = true } else null
            val buffer = ByteArray(3200) // 100 ms
            record.startRecording()
            try {
                while (isActive) {
                    val n = record.read(buffer, 0, buffer.size)
                    if (n <= 0) continue
                    val muted = _state.value.muted || _state.value.textMode
                    val level = if (muted) 0f else CallPolicy.level(buffer, n)
                    _state.update { current ->
                        if (current.status != "live") current else current.copy(
                            level = if (current.muted || current.textMode) 0f else level,
                            speaking = !current.textMode && System.currentTimeMillis() - lastAudio < 400)
                    }
                    if (!muted) socket?.send(buffer.toByteString(0, n))
                }
            } finally { runCatching { record.stop() }; record.release(); echo?.release() }
        }
    }

    private fun play(pcm: ByteArray) {
        if (_state.value.textMode) return
        val track = player ?: AudioTrack.Builder()
            .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
            .setAudioFormat(AudioFormat.Builder().setSampleRate(24000).setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
            .setBufferSizeInBytes(maxOf(AudioTrack.getMinBufferSize(24000, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT), 48000))
            .setTransferMode(AudioTrack.MODE_STREAM).build().also { player = it; it.play() }
        lastAudio = System.currentTimeMillis()
        if (!_state.value.speaking) _state.update { it.copy(speaking = !it.textMode) }
        track.write(pcm, 0, pcm.size)
    }

    fun setMuted(muted: Boolean) { _state.update { it.copy(muted = muted) } }

    /** A typed line to the Chief mid-call; shown as the user's caption at once (Gemini sends no transcript for text). */
    fun setTextMode(enabled: Boolean) {
        if (!active()) return
        _state.update { it.copy(textMode = enabled, speaking = false, level = 0f) }
        if (enabled) player?.runCatching { pause(); flush(); play() }
        else appContext?.let { CallAudio.start(it); if (mic == null && _state.value.status == "live") startMic(it) }
    }

    fun sendText(text: String): Boolean {
        val line = text.trim().take(4000)
        if (line.isBlank() || _state.value.status != "live") return false
        val sent = socket?.send(JSONObject().put("type", "text").put("text", line).toString()) == true
        if (sent) { lastActivity = System.currentTimeMillis(); _state.update { it.copy(lines = (it.lines + CallLine("user", line)).takeLast(40)) } }
        return sent
    }
    private var pendingImage: ByteArray? = null
    private var pendingAt = 0L
    /** One screen frame (JPEG) for context, e.g. the screen the power-button overlay opened over. Held until the call is live. */
    fun shareImage(jpeg: ByteArray) { if (_state.value.status == "live") sendImage(jpeg) else { pendingImage = jpeg; pendingAt = System.currentTimeMillis() } }
    private fun sendImage(jpeg: ByteArray) { socket?.send(imageMessage(jpeg)) }

    /** Continuous sharing drops frames behind audio and never queues them for a later call. */
    internal fun sendLiveFrame(jpeg: ByteArray): Boolean {
        val connection = socket ?: return false
        if (_state.value.status != "live" || jpeg.size > 400_000 || connection.queueSize() > 128_000) return false
        return connection.send(imageMessage(jpeg))
    }

    private fun imageMessage(jpeg: ByteArray) =
        JSONObject().put("type", "image").put("data", android.util.Base64.encodeToString(jpeg, android.util.Base64.NO_WRAP)).toString()

    fun end() {
        socket?.send("{\"type\":\"end\"}")
        socket?.close(1000, "ended")
        finish(null)
    }

    /** A session that never used the microphone closes after a quiet spell, like a chat going idle. */
    private fun watchIdle() {
        idle?.cancel()
        idle = scope.launch {
            while (isActive && active()) {
                delay(15_000)
                val s = _state.value
                if (s.status == "live" && s.textMode && mic == null && System.currentTimeMillis() - lastActivity > TEXT_IDLE_MS) { end(); break }
            }
        }
    }

    private fun stopMedia() { mic?.cancel(); mic = null; player?.runCatching { stop(); release() }; player = null; CallAudio.stop() }
    private fun finish(error: String?) {
        socket = null; stopMedia(); idle?.cancel(); idle = null; pendingText = null
        _state.value = _state.value.copy(status = "ended", speaking = false, level = 0f, error = error ?: _state.value.error)
    }
    /** Desktop told us which device holds the call (phone notch and "Move here"). */
    fun remoteState(active: Boolean, device: String?) {
        if (active() ) return
        _state.value = _state.value.copy(elsewhere = if (active && device != "phone") device else null)
    }
}
