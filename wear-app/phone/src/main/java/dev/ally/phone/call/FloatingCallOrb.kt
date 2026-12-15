package dev.ally.phone.call

import android.animation.ValueAnimator
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.WindowManager
import android.view.animation.PathInterpolator
import android.widget.FrameLayout
import dev.ally.device.DeviceLink
import dev.ally.device.FluidAssistantOrb
import dev.ally.device.LiveControlBar
import kotlin.math.abs
import kotlin.math.roundToInt

/** The call service owns this window, so it disappears as soon as the call ends. */
internal class FloatingCallOrb(private val context: Context, private val end: () -> Unit) {
    private val windows = context.getSystemService(WindowManager::class.java)
    private val reducedMotion get() = DeviceLink.prefs(context).getBoolean("phone.look.reducedMotion", false)
    private fun dp(value: Int) = (value * context.resources.displayMetrics.density).roundToInt()
    private val params = WindowManager.LayoutParams(-2, -2, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
            WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH, PixelFormat.TRANSLUCENT).apply {
        gravity = Gravity.BOTTOM or Gravity.END
        x = dp(14); y = dp(112)
        title = "Chief floating orb"
    }
    private var root: FrameLayout? = null
    private var orb: FluidAssistantOrb? = null
    private var controls: LiveControlBar? = null
    private var look: dev.ally.device.AssistantHaloAppearance? = null
    private var expanded = false
    private var transitioning = false
    private var orbX = dp(14)
    private var orbY = dp(112)
    private var current = CallState()

    fun render(visible: Boolean, state: CallState) {
        current = state
        val keyguard = context.getSystemService(KeyguardManager::class.java)
        if (!visible || !Settings.canDrawOverlays(context) || keyguard.isDeviceLocked) { close(); return }
        if (root == null) show()
        orb?.live(look, state.status == "live", state.muted, state.speaking, state.level, reducedMotion)
        controls?.render(state.status == "live", state.muted, state.speaking, state.level, reducedMotion, CallScreenShareService.sharing.value)
    }

    private fun show() {
        val container = object : FrameLayout(context) {
            override fun onTouchEvent(event: MotionEvent): Boolean {
                if (event.actionMasked == MotionEvent.ACTION_OUTSIDE && expanded) {
                    transition(this, expand = false)
                    return true
                }
                return super.onTouchEvent(event)
            }
        }
        populate(container)
        try {
            windows.addView(container, params)
            root = container
        } catch (_: RuntimeException) { orb = null; controls = null }
    }

    private fun populate(container: FrameLayout) {
        container.removeAllViews()
        orb = null
        controls = null
        params.gravity = Gravity.BOTTOM or if (expanded) Gravity.CENTER_HORIZONTAL else Gravity.END
        params.x = if (expanded) 0 else orbX
        params.y = if (expanded) dp(18) else orbY
        if (root === container) runCatching { windows.updateViewLayout(container, params) }
        if (!expanded) {
            look = dev.ally.phone.liveLook(context)
            val handle = FluidAssistantOrb(context).apply {
                contentDescription = "Chief floating call controls"
                background = surface(0xCC060C18.toInt(), 34)
                isFocusable = true
                setOnClickListener { transition(container, expand = true) }
                live(look, current.status == "live", current.muted, current.speaking, current.level, reducedMotion)
            }
            enableDrag(handle, container)
            orb = handle
            container.addView(handle, FrameLayout.LayoutParams(dp(68), dp(68)))
            if (!reducedMotion && ValueAnimator.areAnimatorsEnabled()) {
                handle.alpha = 0f
                handle.scaleX = .72f
                handle.scaleY = .72f
                handle.animate()
                    .alpha(1f).scaleX(1.03f).scaleY(1.03f)
                    .setDuration(180L)
                    .setInterpolator(PathInterpolator(.04f, 0f, .53f, 1f))
                    .withEndAction {
                        handle.animate().scaleX(1f).scaleY(1f)
                            .setDuration(190L)
                            .setInterpolator(PathInterpolator(.35f, 0f, .26f, 1f))
                            .start()
                    }
                    .start()
            }
            return
        }
        look = dev.ally.phone.liveLook(context)
        val bar = LiveControlBar(context).apply {
            look = this@FloatingCallOrb.look
            palette(dev.ally.phone.livePalette(context))
            onCamera = { open("camera", join = true) }
            onShare = {
                if (CallScreenShareService.sharing.value) CallScreenShareService.stop(context)
                else open("share")
            }
            onAttach = { open("attach") }
            onText = { open("text") }
            onMute = { AllyCall.setMuted(!current.muted) }
            onEnd = end
            render(true, current.muted, current.speaking, current.level, reducedMotion, CallScreenShareService.sharing.value)
        }
        controls = bar
        val available = windows.currentWindowMetrics.bounds.width() - dp(24)
        container.addView(bar, FrameLayout.LayoutParams(minOf(dp(384), available.coerceAtLeast(1)), -2))
        if (!reducedMotion && ValueAnimator.areAnimatorsEnabled()) {
            bar.alpha = 0f
            bar.scaleX = .52f
            bar.scaleY = .88f
            bar.animate()
                .alpha(1f).scaleX(1.025f).scaleY(1.02f)
                .setDuration(200L)
                .setInterpolator(PathInterpolator(.04f, 0f, .53f, 1f))
                .withEndAction {
                    bar.animate().scaleX(1f).scaleY(1f)
                        .setDuration(220L)
                        .setInterpolator(PathInterpolator(.35f, 0f, .26f, 1f))
                        .start()
                }
                .start()
        }
    }

    private fun transition(container: FrameLayout, expand: Boolean) {
        if (transitioning || expanded == expand) return
        val previous = if (expand) orb else controls
        if (previous == null || reducedMotion || !ValueAnimator.areAnimatorsEnabled()) {
            expanded = expand
            populate(container)
            return
        }
        transitioning = true
        previous.animate().cancel()
        previous.animate()
            .alpha(0f)
            .scaleX(if (expand) 1.12f else .32f)
            .scaleY(if (expand) .86f else .72f)
            .setDuration(if (expand) 85L else 130L)
            .setInterpolator(PathInterpolator(.32f, 0f, .9f, 1f))
            .withEndAction {
                transitioning = false
                if (root === container) {
                    expanded = expand
                    populate(container)
                }
            }
            .start()
    }

    private fun enableDrag(view: View, container: View) {
        val slop = ViewConfiguration.get(context).scaledTouchSlop
        var rawX = 0f; var rawY = 0f
        var initialX = 0; var initialY = 0
        var dragged = false
        view.setOnTouchListener { handle, event ->
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> {
                    rawX = event.rawX; rawY = event.rawY
                    initialX = params.x; initialY = params.y
                    dragged = false
                }
                MotionEvent.ACTION_MOVE -> {
                    if (transitioning) return@setOnTouchListener true
                    val dx = (event.rawX - rawX).toInt()
                    val dy = (event.rawY - rawY).toInt()
                    if (abs(dx) > slop || abs(dy) > slop) dragged = true
                    if (dragged) {
                        val bounds = windows.currentWindowMetrics.bounds
                        params.x = (initialX - dx).coerceIn(0, (bounds.width() - dp(64)).coerceAtLeast(0))
                        params.y = (initialY - dy).coerceIn(dp(20), (bounds.height() - dp(100)).coerceAtLeast(dp(20)))
                        orbX = params.x
                        orbY = params.y
                        runCatching { windows.updateViewLayout(container, params) }
                    }
                }
                MotionEvent.ACTION_UP -> if (!dragged) handle.performClick()
            }
            true
        }
    }

    private fun open(action: String? = null, join: Boolean = false) {
        val intent = Intent(context, AllyCallActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra(AllyCallActivity.EXTRA_JOIN, join)
            .putExtra(AllyCallActivity.EXTRA_ACTION, action)
        root?.let { expanded = false; populate(it) }
        runCatching { context.startActivity(intent) }
    }

    fun close() {
        orb?.animate()?.cancel()
        controls?.animate()?.cancel()
        root?.let { runCatching { windows.removeView(it) } }
        root = null
        orb = null
        controls = null
        expanded = false
        transitioning = false
    }

    private fun surface(fill: Int, radius: Int) = GradientDrawable().apply {
        setColor(fill)
        setStroke(dp(1), Color.argb(90, 94, 152, 232))
        cornerRadius = dp(radius).toFloat()
    }
}
