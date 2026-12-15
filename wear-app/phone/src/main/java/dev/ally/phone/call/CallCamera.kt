package dev.ally.phone.call

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Handler
import android.os.Looper
import android.view.Surface
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlin.math.abs

/** One JPEG per second from the rear camera, for the existing Live visual input. */
internal class CallCamera(private val context: Context) {
    private val handler = Handler(Looper.getMainLooper())
    private val _sharing = MutableStateFlow(false)
    val sharing = _sharing.asStateFlow()
    private var reader: ImageReader? = null
    private var camera: CameraDevice? = null
    private var session: CameraCaptureSession? = null
    private var request: CaptureRequest? = null
    private var onError: (() -> Unit)? = null
    private val sample = object : Runnable {
        override fun run() {
            val capture = request ?: return
            if (!_sharing.value || AllyCall.state.value.status != "live") { stop(); return }
            runCatching { session?.capture(capture, null, handler) }.onFailure { failed() }
            if (_sharing.value) handler.postDelayed(this, 1000L)
        }
    }

    @SuppressLint("MissingPermission") // Live activity obtains CAMERA before calling this.
    @Suppress("DEPRECATION")
    fun start(error: () -> Unit) {
        if (_sharing.value || AllyCall.state.value.status != "live") return
        onError = error
        try {
            val manager = context.getSystemService(CameraManager::class.java)
            val id = manager.cameraIdList.firstOrNull {
                manager.getCameraCharacteristics(it).get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
            } ?: manager.cameraIdList.first()
            val info = manager.getCameraCharacteristics(id)
            val sizes = checkNotNull(info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)?.getOutputSizes(ImageFormat.JPEG))
            val size = sizes.minBy { abs(it.width.toLong() * it.height - 640L * 480L) }
            val target = ImageReader.newInstance(size.width, size.height, ImageFormat.JPEG, 2)
            reader = target
            target.setOnImageAvailableListener({ source ->
                source.acquireLatestImage()?.use { image ->
                    if (_sharing.value && reader === source) {
                        val bytes = image.planes[0].buffer
                        AllyCall.sendLiveFrame(ByteArray(bytes.remaining()).also { bytes.get(it) })
                    }
                }
            }, handler)
            _sharing.value = true
            manager.openCamera(id, object : CameraDevice.StateCallback() {
                override fun onOpened(device: CameraDevice) {
                    if (reader !== target) { device.close(); return }
                    camera = device
                    runCatching {
                        device.createCaptureSession(listOf(target.surface), object : CameraCaptureSession.StateCallback() {
                            override fun onConfigured(configured: CameraCaptureSession) {
                                if (reader !== target) { configured.close(); return }
                                session = configured
                                runCatching {
                                    val rotation = when (context.display?.rotation) {
                                        Surface.ROTATION_90 -> 90
                                        Surface.ROTATION_180 -> 180
                                        Surface.ROTATION_270 -> 270
                                        else -> 0
                                    }
                                    val sensor = info.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 0
                                    val front = info.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_FRONT
                                    request = device.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                                        addTarget(target.surface)
                                        set(CaptureRequest.JPEG_QUALITY, 74.toByte())
                                        set(CaptureRequest.JPEG_ORIENTATION, (sensor + if (front) rotation else -rotation + 360) % 360)
                                    }.build()
                                    handler.post(sample)
                                }.onFailure { failed() }
                            }
                            override fun onConfigureFailed(configured: CameraCaptureSession) {
                                configured.close()
                                if (reader === target) failed()
                            }
                        }, handler)
                    }.onFailure { failed() }
                }
                override fun onDisconnected(device: CameraDevice) { device.close(); if (reader === target) failed() }
                override fun onError(device: CameraDevice, error: Int) { device.close(); if (reader === target) failed() }
            }, handler)
        } catch (_: Exception) { failed() }
    }

    private fun failed() {
        val notify = onError
        stop()
        notify?.invoke()
    }

    fun stop() {
        _sharing.value = false
        handler.removeCallbacks(sample)
        onError = null
        request = null
        session?.close(); session = null
        camera?.close(); camera = null
        val target = reader
        reader = null
        target?.setOnImageAvailableListener(null, null)
        target?.close()
    }
}
