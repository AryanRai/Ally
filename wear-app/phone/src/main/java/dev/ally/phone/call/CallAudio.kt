package dev.ally.phone.call

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/** Where the Chief's voice plays during a call, like a phone call's audio output picker. */
data class AudioOutput(val key: String, val kind: Kind, val name: String) {
    enum class Kind { Earpiece, Speaker, Bluetooth, Wired, Usb, Hearing }
}

object AudioRoutes {
    fun kind(type: Int): AudioOutput.Kind? = when (type) {
        AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> AudioOutput.Kind.Earpiece
        AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> AudioOutput.Kind.Speaker
        AudioDeviceInfo.TYPE_BLUETOOTH_SCO, 26 /* BLE_HEADSET */, 27 /* BLE_SPEAKER */ -> AudioOutput.Kind.Bluetooth
        AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> AudioOutput.Kind.Wired
        AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE -> AudioOutput.Kind.Usb
        AudioDeviceInfo.TYPE_HEARING_AID -> AudioOutput.Kind.Hearing
        else -> null
    }

    fun label(kind: AudioOutput.Kind, product: String?): String = when (kind) {
        AudioOutput.Kind.Earpiece -> "Earpiece"
        AudioOutput.Kind.Speaker -> "Speaker"
        AudioOutput.Kind.Wired -> "Wired headset"
        AudioOutput.Kind.Usb -> product?.takeIf { it.isNotBlank() } ?: "USB headset"
        AudioOutput.Kind.Hearing -> product?.takeIf { it.isNotBlank() } ?: "Hearing aid"
        AudioOutput.Kind.Bluetooth -> product?.takeIf { it.isNotBlank() && it != Build.MODEL } ?: "Bluetooth"
    }

    /** One row per output: earpiece and speaker first, then headsets; a headset seen as both SCO and LE shows once. */
    fun list(outputs: List<AudioOutput>): List<AudioOutput> =
        outputs.distinctBy { it.kind to it.name }.sortedBy { it.kind.ordinal }

    /** Headphones win when present (as on a phone call), otherwise the speaker: the Chief is a hands-free assistant. */
    fun preferred(outputs: List<AudioOutput>): AudioOutput? =
        outputs.firstOrNull { it.kind == AudioOutput.Kind.Bluetooth || it.kind == AudioOutput.Kind.Wired || it.kind == AudioOutput.Kind.Usb || it.kind == AudioOutput.Kind.Hearing }
            ?: outputs.firstOrNull { it.kind == AudioOutput.Kind.Speaker }
            ?: outputs.firstOrNull()

    /** After a device list change: keep the user's pick while it exists, move to new headphones, else fall back. */
    fun next(outputs: List<AudioOutput>, current: AudioOutput?, added: List<AudioOutput>): AudioOutput? {
        val headset = added.firstOrNull { it.kind != AudioOutput.Kind.Earpiece && it.kind != AudioOutput.Kind.Speaker }
        if (headset != null && outputs.any { it.key == headset.key }) return headset
        return outputs.firstOrNull { it.key == current?.key } ?: preferred(outputs)
    }
}

/**
 * Audio output for the Chief call. Android 12+ routes through the communication device API (earpiece, speaker,
 * Bluetooth, wired, USB); Android 11 offers earpiece and speaker. On the earpiece a proximity wake lock turns the
 * screen off against the ear.
 */
object CallAudio {
    private val _outputs = MutableStateFlow<List<AudioOutput>>(emptyList())
    val outputs: StateFlow<List<AudioOutput>> = _outputs
    private val _selected = MutableStateFlow<AudioOutput?>(null)
    val selected: StateFlow<AudioOutput?> = _selected

    private var audio: AudioManager? = null
    private var proximity: PowerManager.WakeLock? = null
    private var previousMode = AudioManager.MODE_NORMAL
    private val main = Handler(Looper.getMainLooper())
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = changed(added.mapNotNull { output(it) })
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = changed(emptyList())
    }

    @Synchronized fun start(context: Context) {
        if (audio != null) return
        val manager = context.applicationContext.getSystemService(AudioManager::class.java) ?: return
        audio = manager
        previousMode = manager.mode
        runCatching { manager.mode = AudioManager.MODE_IN_COMMUNICATION }
        proximity = context.applicationContext.getSystemService(PowerManager::class.java)
            ?.takeIf { it.isWakeLockLevelSupported(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK) }
            ?.newWakeLock(PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK, "Ally:ChiefEarpiece")
        manager.registerAudioDeviceCallback(devices, main)
        val all = available()
        _outputs.value = all
        AudioRoutes.preferred(all)?.let { apply(it) }
    }

    @Synchronized fun stop() {
        val manager = audio ?: return
        audio = null
        runCatching { manager.unregisterAudioDeviceCallback(devices) }
        if (Build.VERSION.SDK_INT >= 31) runCatching { manager.clearCommunicationDevice() }
        else @Suppress("DEPRECATION") runCatching { manager.isSpeakerphoneOn = false; manager.stopBluetoothSco() }
        runCatching { manager.mode = previousMode }
        proximity?.let { if (it.isHeld) it.release() }
        proximity = null
        _outputs.value = emptyList(); _selected.value = null
    }

    fun select(output: AudioOutput) { if (audio != null) apply(output) }

    private fun changed(added: List<AudioOutput>) {
        if (audio == null) return
        val all = available()
        _outputs.value = all
        AudioRoutes.next(all, _selected.value, added)?.let { if (it.key != _selected.value?.key) apply(it) }
    }

    private fun apply(output: AudioOutput) {
        val manager = audio ?: return
        val ok = if (Build.VERSION.SDK_INT >= 31) {
            manager.availableCommunicationDevices.firstOrNull { key(it) == output.key }
                ?.let { runCatching { manager.setCommunicationDevice(it) }.getOrDefault(false) } ?: false
        } else @Suppress("DEPRECATION") runCatching { manager.isSpeakerphoneOn = output.kind == AudioOutput.Kind.Speaker; true }.getOrDefault(false)
        if (!ok) return
        _selected.value = output
        proximity?.let { lock ->
            if (output.kind == AudioOutput.Kind.Earpiece) { if (!lock.isHeld) lock.acquire(4 * 60 * 60 * 1000L) }
            else if (lock.isHeld) lock.release()
        }
    }

    private fun available(): List<AudioOutput> {
        val manager = audio ?: return emptyList()
        val raw = if (Build.VERSION.SDK_INT >= 31) manager.availableCommunicationDevices.mapNotNull { output(it) }
        else listOf(AudioOutput("earpiece", AudioOutput.Kind.Earpiece, "Earpiece"), AudioOutput("speaker", AudioOutput.Kind.Speaker, "Speaker"))
        return AudioRoutes.list(raw)
    }

    private fun key(device: AudioDeviceInfo) = "${device.type}:${device.id}"
    private fun output(device: AudioDeviceInfo): AudioOutput? {
        if (!device.isSink) return null
        val kind = AudioRoutes.kind(device.type) ?: return null
        return AudioOutput(key(device), kind, AudioRoutes.label(kind, device.productName?.toString()))
    }
}
