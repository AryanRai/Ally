package dev.ally.phone.call

import android.Manifest
import android.app.*
import android.content.*
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.IBinder
import dev.ally.phone.R
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.first

/** Keeps a live Ally call running while the screen is off, with an ongoing call notification and End. */
class AllyCallService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val floating by lazy { FloatingCallOrb(this) { AllyCall.end(); stopSelf() } }
    override fun onBind(intent: Intent?): IBinder? = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_END) { AllyCall.end(); stopSelf(); return START_NOT_STICKY }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { stopSelf(); return START_NOT_STICKY }
        channels(this)
        val open = PendingIntent.getActivity(this, 81, Intent(this, AllyCallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
        val end = PendingIntent.getService(this, 82, Intent(this, AllyCallService::class.java).setAction(ACTION_END), PendingIntent.FLAG_IMMUTABLE)
        // Tapping the notification or the status-bar call chip brings the floating overlay back.
        val back = PendingIntent.getActivity(this, 85, Intent(this, CallReturnActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION), PendingIntent.FLAG_IMMUTABLE)
        val chief = Person.Builder().setName("Chief of Staff").setImportant(true).setIcon(android.graphics.drawable.Icon.createWithResource(this, R.drawable.ic_ally)).build()
        // CallStyle is what puts the green call chip in the status bar while the call runs in the background.
        val notification = Notification.Builder(this, CHANNEL_ONGOING).setSmallIcon(R.drawable.ic_ally).setContentTitle("Chief of Staff")
            .setContentText("On a call with Ally").setUsesChronometer(true).setWhen(System.currentTimeMillis()).setOngoing(true).setCategory(Notification.CATEGORY_CALL)
            .setStyle(Notification.CallStyle.forOngoingCall(chief, end)).setContentIntent(back).build()
        try { startForeground(ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE) } catch (_: Exception) { stopSelf(); return START_NOT_STICKY }
        AllyCall.start(this)
        scope.coroutineContext.cancelChildren()
        scope.launch { AllyCall.state.first { it.status == "ended" }; stopSelf() }
        scope.launch {
            combine(AllyCall.state, AllyCall.chiefDockVisible, AllyCall.liveScreenVisible) { state, dock, live ->
                state to (!dock && !live && state.status == "live")
            }.collect { (state, visible) -> floating.render(visible, state) }
        }
        return START_NOT_STICKY
    }
    override fun onDestroy() { scope.cancel(); floating.close(); if (AllyCall.active()) AllyCall.end(); super.onDestroy() }

    companion object {
        const val ACTION_END = "dev.ally.phone.call.END"
        private const val ID = 81
        const val CHANNEL_ONGOING = "ally-call"
        const val CHANNEL_INVITE = "ally-call-invite"
        fun channels(c: Context) = c.getSystemService(NotificationManager::class.java).run {
            createNotificationChannel(NotificationChannel(CHANNEL_ONGOING, "Ally calls", NotificationManager.IMPORTANCE_LOW).apply { setSound(null, null) })
            createNotificationChannel(NotificationChannel(CHANNEL_INVITE, "Ally wants to talk", NotificationManager.IMPORTANCE_HIGH))
        }
        /** Desktop Chief update with no active call: notification with a Join call button. */
        fun invite(c: Context, id: String, title: String, text: String) {
            val manager = c.getSystemService(NotificationManager::class.java)
            if (!manager.areNotificationsEnabled()) return
            channels(c)
            val join = PendingIntent.getActivity(c, 83, Intent(c, AllyCallActivity::class.java).putExtra(AllyCallActivity.EXTRA_JOIN, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
            val open = PendingIntent.getActivity(c, 84, Intent(c, AllyCallActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE)
            manager.notify("chief-call", 1, Notification.Builder(c, CHANNEL_INVITE).setSmallIcon(R.drawable.ic_ally).setContentTitle(title.take(80)).setContentText(text.take(400))
                .setStyle(Notification.BigTextStyle().bigText(text.take(400))).setAutoCancel(true).setContentIntent(open).setCategory(Notification.CATEGORY_MESSAGE)
                .addAction(Notification.Action.Builder(null, "Join call", join).build()).build())
        }
    }
}
