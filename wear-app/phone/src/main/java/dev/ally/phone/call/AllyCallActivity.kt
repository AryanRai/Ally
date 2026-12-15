package dev.ally.phone.call

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.lifecycleScope
import dev.ally.device.DeviceLink
import dev.ally.device.FluidAssistantOrb
import dev.ally.phone.PhoneLook
import dev.ally.phone.Tanker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream

/** The full-screen voice and text views of the same Chief call. */
class AllyCallActivity : ComponentActivity() {
    private val camera by lazy { CallCamera(this) }
    private var notice by mutableStateOf<String?>(null)
    private var pendingCall: Long = 0L
    private var floatingAllowed by mutableStateOf(false)
    private val micPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { if (it) startCall() else notice = "Microphone access is required for voice." }
    private val cameraPermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) {
        if (it) startCamera() else notice = "Camera access was declined."
    }
    private val projection = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val grant = result.data
        if (result.resultCode == Activity.RESULT_OK && grant != null && sameCall(pendingCall)) {
            CallScreenShareService.start(this, grant)
        }
    }
    private val attachments = registerForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) attach(uri, pendingCall)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        pendingCall = savedInstanceState?.getLong("pendingCall") ?: 0L
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        getSystemService(NotificationManager::class.java).cancel("chief-call", 1)
        val look = PhoneLook.load(DeviceLink.prefs(this))
        setContent {
            val cameraOn by camera.sharing.collectAsState()
            val screenOn by CallScreenShareService.sharing.collectAsState()
            val shareError by CallScreenShareService.error.collectAsState()
            MaterialTheme(colorScheme = darkColorScheme(primary = Color(0xFFB8CDEE))) {
                val call by AllyCall.state.collectAsState()
                val saved = rememberSaveableStateHolder()
                if (call.textMode) {
                    saved.SaveableStateProvider("chief-thread") {
                        ChiefConversation(onCall = ::join, onEnd = ::end, onAttach = ::chooseAttachment,
                            onShare = ::toggleShare, screenOn = screenOn, notice = notice ?: shareError)
                    }
                } else {
                    CallScreen(look, cameraOn, screenOn, notice ?: shareError, ::join, ::end, ::finish,
                        ::toggleCamera, ::toggleShare, ::chooseAttachment,
                        if (floatingAllowed) null else ::allowFloating)
                }
            }
        }
        lifecycleScope.launch {
            AllyCall.state.collect {
                if (it.status != "live" || it.textMode) camera.stop()
            }
        }
        if (savedInstanceState == null) handle(intent)
    }
    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); handle(intent) }
    override fun onSaveInstanceState(outState: Bundle) {
        outState.putLong("pendingCall", pendingCall)
        super.onSaveInstanceState(outState)
    }
    override fun onStart() { super.onStart(); AllyCall.liveScreenVisible.value = true }
    override fun onResume() {
        super.onResume()
        floatingAllowed = Settings.canDrawOverlays(this)
    }
    override fun onStop() {
        camera.stop()
        AllyCall.liveScreenVisible.value = false
        super.onStop()
    }

    private fun handle(intent: Intent) {
        if (intent.getBooleanExtra(EXTRA_JOIN, false)) {
            join()
        }
        when (intent.getStringExtra(EXTRA_ACTION)) {
            "text" -> AllyCall.setTextMode(true)
            "attach" -> chooseAttachment()
            "share" -> toggleShare()
            "camera" -> window.decorView.post { toggleCamera() }
        }
    }

    private fun join() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) startCall() else micPermission.launch(Manifest.permission.RECORD_AUDIO)
    }
    // Always through the microphone service, so a texting session that turns into a call keeps its mic with the screen off.
    private fun startCall() {
        notice = null
        if (AllyCall.active() && AllyCall.state.value.textMode) AllyCall.setTextMode(false)
        startForegroundService(Intent(this, AllyCallService::class.java))
    }
    private fun allowFloating() {
        startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName")))
    }
    private fun end() {
        camera.stop()
        CallScreenShareService.stop(this)
        startService(Intent(this, AllyCallService::class.java).setAction(AllyCallService.ACTION_END))
        finish()
    }

    private fun toggleCamera() {
        if (camera.sharing.value) { camera.stop(); return }
        if (AllyCall.state.value.status != "live") return
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) startCamera()
        else cameraPermission.launch(Manifest.permission.CAMERA)
    }

    private fun startCamera() {
        notice = null
        CallScreenShareService.stop(this)
        camera.start { notice = "Couldn't open the camera." }
    }

    private fun toggleShare() {
        notice = null
        if (CallScreenShareService.sharing.value) { CallScreenShareService.stop(this); return }
        pendingCall = AllyCall.state.value.startedAt
        if (!sameCall(pendingCall)) return
        projection.launch(getSystemService(MediaProjectionManager::class.java).createScreenCaptureIntent())
    }

    private fun chooseAttachment() {
        notice = null
        pendingCall = AllyCall.state.value.startedAt
        if (sameCall(pendingCall)) attachments.launch("image/*")
    }

    private fun sameCall(startedAt: Long) = AllyCall.state.value.let { it.status == "live" && it.startedAt == startedAt }

    private fun attach(uri: Uri, startedAt: Long) {
        lifecycleScope.launch {
            val jpeg = withContext(Dispatchers.IO) {
                runCatching {
                    val source = ImageDecoder.createSource(contentResolver, uri)
                    val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
                        val size = info.size
                        val ratio = minOf(1f, 720f / maxOf(size.width, size.height))
                        decoder.setTargetSize((size.width * ratio).toInt().coerceAtLeast(1), (size.height * ratio).toInt().coerceAtLeast(1))
                        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                    }
                    try { ByteArrayOutputStream().apply { bitmap.compress(Bitmap.CompressFormat.JPEG, 72, this) }.toByteArray() }
                    finally { bitmap.recycle() }
                }.getOrNull()
            }
            notice = when {
                jpeg == null -> "Couldn't read that image."
                !sameCall(startedAt) -> "The call ended before the image was ready."
                else -> if (AllyCall.sendLiveFrame(jpeg)) "Image shared" else "Couldn't share that image. Try again."
            }
        }
    }

    companion object {
        const val EXTRA_JOIN = "join"
        const val EXTRA_ACTION = "callAction"
    }
}

private val DEVICE = mapOf("desktop" to "your PC", "watch" to "your watch", "phone" to "this phone")

internal fun callDuration(ms: Long): String { val s = (ms / 1000).coerceAtLeast(0); val h = s / 3600; val m = (s % 3600) / 60; val sec = s % 60; return if (h > 0) "%d:%02d:%02d".format(h, m, sec) else "%d:%02d".format(m, sec) }

@Composable
private fun CallScreen(look: PhoneLook, cameraOn: Boolean, screenOn: Boolean, notice: String?,
    onCall: () -> Unit, onEnd: () -> Unit, onClose: () -> Unit, onCamera: () -> Unit,
    onShare: () -> Unit, onAttach: () -> Unit, onAllowFloating: (() -> Unit)?) {
    val state by AllyCall.state.collectAsState()
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(state.status) { while (state.status == "live") { now = System.currentTimeMillis(); delay(1000) } }
    val live = state.status == "live"; val calling = state.status == "connecting"
    val status = when { state.elsewhere != null && !live && !calling -> "On ${DEVICE[state.elsewhere] ?: state.elsewhere}"; calling -> "Calling…"; live -> callDuration(now - state.startedAt); state.error != null -> "Call failed"; state.status == "ended" -> "Call ended"; else -> "Chief of Staff" }
    val list = rememberLazyListState()
    val captions = state.lines.takeLast(12)
    LaunchedEffect(captions.size, captions.lastOrNull()?.text) { if (captions.isNotEmpty()) list.animateScrollToItem(captions.lastIndex) }
    val motionReduced = look.reducedMotion

    Column(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF101C32), Color(0xFF030611), Color(0xFF090E1C)))).systemBarsPadding().imePadding().padding(horizontal = 16.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onClose) { Text("Minimize", color = Color(0xFFB8CDEE)) }
            TextButton(onClick = { if (live) AllyCall.setTextMode(true) }, enabled = live) {
                Text("Switch to text", color = Color(0xFFB8CDEE))
            }
        }
        AndroidView(factory = { FluidAssistantOrb(it) }, update = {
            it.live(dev.ally.phone.liveLook(it.context), live, state.muted, state.speaking, state.level, motionReduced)
        }, modifier = Modifier.size(220.dp).semantics { contentDescription = "Chief Live voice orb" })
        Text("Chief Live", color = Color.White, fontSize = 28.sp, fontFamily = Tanker)
        val activity = when {
            screenOn -> "Sharing screen"
            cameraOn -> "Sharing camera"
            live && state.muted -> "Muted"
            live && state.speaking -> "Speaking"
            live -> "Listening"
            else -> null
        }
        Text(listOfNotNull(activity, status).joinToString("  ·  "), color = Color(0xFFACBFDF), fontSize = 14.sp, modifier = Modifier.padding(top = 6.dp))
        state.error?.let { Text(it, color = Color(0xFFFF9C9C), fontSize = 13.sp, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 8.dp)) }
        notice?.let { Text(it, color = Color(0xFFBBD2F8), fontSize = 13.sp, modifier = Modifier.padding(top = 8.dp)) }
        if (onAllowFloating != null && live) TextButton(onClick = onAllowFloating) { Text("Enable floating orb") }
        LazyColumn(Modifier.weight(1f).fillMaxWidth().padding(vertical = 12.dp), state = list, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(captions) { line ->
                Text(line.text, color = Color.White.copy(alpha = if (line.role == "user") .55f else .92f), fontSize = 16.sp, lineHeight = 22.sp,
                    textAlign = if (line.role == "user") TextAlign.End else TextAlign.Start, modifier = Modifier.fillMaxWidth())
            }
        }
        Row(Modifier.fillMaxWidth().padding(bottom = 16.dp), horizontalArrangement = Arrangement.SpaceEvenly) {
            if (live || calling) {
                RoundAction(if (state.muted) "Unmute" else "Mute", CallIcon.Mic, enabled = live, selected = state.muted) { AllyCall.setMuted(!state.muted) }
                AudioOutputAction()
                RoundAction(if (cameraOn) "Stop cam" else "Camera", CallIcon.Camera, enabled = live, selected = cameraOn, onClick = onCamera)
                RoundAction(if (screenOn) "Stop share" else "Screen", CallIcon.Screen, enabled = live, selected = screenOn, onClick = onShare)
                RoundAction("Attach", CallIcon.Attach, enabled = live, onClick = onAttach)
                RoundAction("End", CallIcon.End, onClick = onEnd)
            } else RoundAction(if (state.elsewhere != null) "Move here" else "Call", CallIcon.Mic, onClick = onCall)
        }
    }
}

internal enum class CallIcon { Mic, Camera, Screen, Attach, End, Speaker, Earpiece, Headset, Phone }

/** Audio output button: the label is the current output; tapping lists every output, like a phone call's picker. */
@Composable
internal fun AudioOutputAction() {
    val outputs by CallAudio.outputs.collectAsState()
    val selected by CallAudio.selected.collectAsState()
    var open by remember { mutableStateOf(false) }
    val icon = { kind: AudioOutput.Kind? -> when (kind) { AudioOutput.Kind.Earpiece -> CallIcon.Earpiece; AudioOutput.Kind.Speaker, null -> CallIcon.Speaker; else -> CallIcon.Headset } }
    Box {
        RoundAction(selected?.name?.let { if (it.length > 10) it.take(9) + "…" else it } ?: "Audio", icon(selected?.kind),
            enabled = outputs.size > 1, selected = selected?.kind == AudioOutput.Kind.Speaker) { open = true }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = Color(0xFF16233A)) {
            Text("Audio output", color = Color(0xFF9DB2D4), fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp))
            outputs.forEach { output ->
                DropdownMenuItem(
                    text = { Text(output.name, color = Color.White) },
                    leadingIcon = { CallGlyph(icon(output.kind), Color(0xFFE3EDFF), false) },
                    trailingIcon = if (output.key == selected?.key) ({ Text("✓", color = Color(0xFFB8CDEE)) }) else null,
                    onClick = { CallAudio.select(output); open = false })
            }
        }
    }
}

@Composable
internal fun RoundAction(label: String, icon: CallIcon, enabled: Boolean = true, selected: Boolean = false, onClick: () -> Unit) {
    val background = when { icon == CallIcon.End -> Color(0xFF943D4D); selected -> Color(0xFFC4DBFF); else -> Color(0xFF1C2C46) }
    val content = if (selected) Color(0xFF11213B) else Color(0xFFE3EDFF)
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        FilledIconButton(onClick = onClick, enabled = enabled, shape = CircleShape,
            modifier = Modifier.size(48.dp).semantics { contentDescription = label },
            colors = IconButtonDefaults.filledIconButtonColors(containerColor = background, contentColor = content)) {
            CallGlyph(icon, LocalContentColor.current, selected)
        }
        Text(label, color = Color(0xFFA9BEDD), fontSize = 11.sp, modifier = Modifier.padding(top = 5.dp))
    }
}

@Composable
internal fun CallGlyph(icon: CallIcon, color: Color, selected: Boolean) {
    Canvas(Modifier.size(23.dp)) {
        val s = size.width / 24f
        fun point(x: Float, y: Float) = Offset(x * s, y * s)
        fun line(x: Float, y: Float, u: Float, v: Float) = drawLine(color, point(x, y), point(u, v), 1.8f * s)
        fun box(x: Float, y: Float, w: Float, h: Float, r: Float) = drawRoundRect(color, point(x, y), Size(w * s, h * s),
            androidx.compose.ui.geometry.CornerRadius(r * s), style = Stroke(1.7f * s))
        when (icon) {
            CallIcon.Mic -> {
                box(9f, 3f, 6f, 12f, 3f)
                drawArc(color, 0f, 180f, false, point(6f, 7f), Size(12f * s, 11f * s), style = Stroke(1.7f * s))
                line(12f, 18f, 12f, 22f)
                if (selected) line(4f, 3f, 20f, 21f)
            }
            CallIcon.Camera -> { box(2f, 6f, 13f, 12f, 2f); line(15f, 10f, 22f, 6f); line(22f, 6f, 22f, 18f); line(22f, 18f, 15f, 14f) }
            CallIcon.Screen -> { box(2f, 4f, 20f, 15f, 2f); line(8f, 22f, 16f, 22f); line(12f, 15f, 12f, 8f); line(9f, 11f, 12f, 8f); line(12f, 8f, 15f, 11f) }
            CallIcon.Attach -> { drawCircle(color, 9f * s, point(12f, 12f), style = Stroke(1.7f * s)); line(7f, 12f, 17f, 12f); line(12f, 7f, 12f, 17f) }
            CallIcon.End -> { line(6f, 6f, 18f, 18f); line(18f, 6f, 6f, 18f) }
            CallIcon.Speaker -> {
                line(3f, 9f, 7f, 9f); line(3f, 9f, 3f, 15f); line(3f, 15f, 7f, 15f); line(7f, 9f, 12f, 4f); line(12f, 4f, 12f, 20f); line(12f, 20f, 7f, 15f)
                drawArc(color, -50f, 100f, false, point(11f, 8f), Size(6f * s, 8f * s), style = Stroke(1.7f * s))
                drawArc(color, -55f, 110f, false, point(11f, 4f), Size(10f * s, 16f * s), style = Stroke(1.7f * s))
            }
            CallIcon.Earpiece -> { box(7f, 2f, 10f, 20f, 3f); line(10f, 5f, 14f, 5f) }
            CallIcon.Phone -> {
                // Classic handset: earpiece top-left, mouthpiece bottom-right, joined by a curved grip.
                val p = androidx.compose.ui.graphics.Path().apply {
                    moveTo(5f * s, 3.5f * s); lineTo(8.5f * s, 3.5f * s); lineTo(10f * s, 8f * s); lineTo(7.8f * s, 9.6f * s)
                    cubicTo(9f * s, 12.3f * s, 11.7f * s, 15f * s, 14.4f * s, 16.2f * s)
                    lineTo(16f * s, 14f * s); lineTo(20.5f * s, 15.5f * s); lineTo(20.5f * s, 19f * s)
                    cubicTo(20.5f * s, 20f * s, 19.6f * s, 20.8f * s, 18.6f * s, 20.6f * s)
                    cubicTo(10.5f * s, 19.6f * s, 4.4f * s, 13.5f * s, 3.4f * s, 5.4f * s)
                    cubicTo(3.2f * s, 4.4f * s, 4f * s, 3.5f * s, 5f * s, 3.5f * s); close()
                }
                drawPath(p, color, style = Stroke(1.7f * s, join = androidx.compose.ui.graphics.StrokeJoin.Round))
            }
            CallIcon.Headset -> {
                drawArc(color, 180f, 180f, false, point(4f, 4f), Size(16f * s, 16f * s), style = Stroke(1.7f * s))
                box(3f, 12f, 4f, 8f, 1.5f); box(17f, 12f, 4f, 8f, 1.5f)
            }
        }
    }
}
