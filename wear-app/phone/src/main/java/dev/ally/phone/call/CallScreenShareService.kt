package dev.ally.phone.call

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import android.view.WindowManager
import dev.ally.phone.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer

/** Shares JPEG samples with the active voice call after Android grants projection access. */
class CallScreenShareService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val main = Handler(Looper.getMainLooper())
    private val worker = HandlerThread("Chief screen frames")
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private val density get() = resources.displayMetrics.densityDpi
    private var lastFrameAt = 0L

    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { stopSelf(); return START_NOT_STICKY }
        if (projection != null) return START_NOT_STICKY
        val grant = intent?.getParcelableExtra<Intent>(GRANT)
        if (grant == null || AllyCall.state.value.status != "live") {
            stopSelf()
            return START_NOT_STICKY
        }
        try {
            val notifications = getSystemService(NotificationManager::class.java)
            notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Chief screen sharing", NotificationManager.IMPORTANCE_LOW))
            val stop = PendingIntent.getService(this, 86, Intent(this, javaClass).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
            val notification = Notification.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_ally)
                .setContentTitle("Sharing your screen with Chief").setOngoing(true)
                .addAction(Notification.Action.Builder(null, "Stop sharing", stop).build()).build()
            startForeground(86, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
            val capture = checkNotNull(getSystemService(MediaProjectionManager::class.java).getMediaProjection(Activity.RESULT_OK, grant))
            projection = capture
            capture.registerCallback(object : MediaProjection.Callback() {
                override fun onStop() { stopSelf() }
                override fun onCapturedContentResize(width: Int, height: Int) {
                    if (width > 0 && height > 0 && display != null) {
                        runCatching { resize(width, height) }.onFailure { stopSelf() }
                    }
                }
            }, main)
            worker.start()
            val bounds = getSystemService(WindowManager::class.java).maximumWindowMetrics.bounds
            val initial = makeReader(bounds.width(), bounds.height())
            reader = initial
            display = capture.createVirtualDisplay("Chief screen sharing", initial.width, initial.height, density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, initial.surface, null, main)
            checkNotNull(display)
            _sharing.value = true
            val startedAt = AllyCall.state.value.startedAt
            scope.launch { AllyCall.state.first { it.status != "live" || it.startedAt != startedAt }; stopSelf() }
        } catch (_: Exception) {
            _error.value = "Couldn't start screen sharing."
            stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun resize(width: Int, height: Int) {
        val previous = reader
        val next = makeReader(width, height)
        if (previous?.width == next.width && previous.height == next.height) { next.close(); return }
        reader = next
        display?.resize(next.width, next.height, density)
        display?.surface = next.surface
        previous?.close()
    }

    private fun makeReader(width: Int, height: Int): ImageReader {
        val scale = minOf(1f, 896f / maxOf(width, height))
        return ImageReader.newInstance((width * scale).toInt().coerceAtLeast(2),
            (height * scale).toInt().coerceAtLeast(2), PixelFormat.RGBA_8888, 2).apply {
            setOnImageAvailableListener({ source ->
                runCatching {
                    source.acquireLatestImage()?.use { image ->
                        val now = SystemClock.elapsedRealtime()
                        if (!_sharing.value || now - lastFrameAt < 1000L) return@use
                        lastFrameAt = now
                        val plane = image.planes[0]
                        val rowBytes = image.width * 4
                        val packed = ByteArray(rowBytes * image.height)
                        for (row in 0 until image.height) {
                            plane.buffer.position(row * plane.rowStride)
                            plane.buffer.get(packed, row * rowBytes, rowBytes)
                        }
                        val bitmap = Bitmap.createBitmap(image.width, image.height, Bitmap.Config.ARGB_8888)
                        try {
                            bitmap.copyPixelsFromBuffer(ByteBuffer.wrap(packed))
                            val jpeg = ByteArrayOutputStream().apply { bitmap.compress(Bitmap.CompressFormat.JPEG, 67, this) }.toByteArray()
                            if (_sharing.value) AllyCall.sendLiveFrame(jpeg)
                        } finally { bitmap.recycle() }
                    }
                }
            }, Handler(worker.looper))
        }
    }

    override fun onDestroy() {
        _sharing.value = false
        scope.cancel()
        display?.release()
        display = null
        reader?.close()
        projection?.stop()
        if (worker.isAlive) worker.quitSafely()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "ally-chief-screen"
        private const val GRANT = "grant"
        private const val STOP = "dev.ally.phone.call.STOP_SCREEN"
        private val _sharing = MutableStateFlow(false)
        val sharing = _sharing.asStateFlow()
        private val _error = MutableStateFlow<String?>(null)
        val error = _error.asStateFlow()

        fun start(context: Context, grant: Intent) {
            _error.value = null
            runCatching {
                context.startForegroundService(Intent(context, CallScreenShareService::class.java).putExtra(GRANT, grant))
            }.onFailure { _error.value = "Couldn't start screen sharing." }
        }

        fun stop(context: Context) { context.stopService(Intent(context, CallScreenShareService::class.java)) }
    }
}
