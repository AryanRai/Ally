package dev.ally.device

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.GradientDrawable
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.animation.PathInterpolator
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import kotlin.math.roundToInt

/**
 * The phone assistant shortcut opens a compact composer with call controls and live captions.
 * Closing the composer only hides it: the
 * call keeps running in the background behind its status-bar chip, and only End hangs up.
 * The call itself is the shared Ally call (`/v1/calls/live`). Approvals still go to explicit device confirmation.
 */
internal class ChiefPanel(context: Context) : LinearLayout(context) {
    var onText: (String) -> Boolean = { false }
    var onMute: (Boolean) -> Unit = {}
    var onEnd: () -> Unit = {}
    var onOpen: () -> Unit = {}
    /** Hide the card and keep the call going in the background. */
    var onClose: () -> Unit = {}
    /** Dragged up (or tapped) on the grab bar: open the Chief screen in the app. */
    var onExpand: () -> Unit = {}

    private val ink = Color.rgb(236,237,242)
    private val muted = Color.rgb(150,153,165)
    private fun dp(v: Int) = (v*resources.displayMetrics.density).roundToInt()
    private fun font(name: String) = resources.getIdentifier(name,"font",context.packageName).takeIf { it!=0 }?.let { resources.getFont(it) }
    private fun label(size: Float, color: Int = ink, face: String = "geist_regular") = TextView(context).apply {
        textSize=size; setTextColor(color); font(face)?.let { typeface=it }; includeFontPadding=false
    }
    private fun round(fill: Int, radius: Int, border: Int = 0) = GradientDrawable().apply { setColor(fill); cornerRadius=dp(radius).toFloat(); if(border!=0) setStroke(dp(1),border) }

    val orb = FluidAssistantOrb(context)
    private val dot = View(context)
    private val title = label(15.5f, face = "geist_medium").apply { text="Chief of Staff" }
    private val state = label(12.5f, muted).apply { text="Connecting…"; maxLines=1; ellipsize=TextUtils.TruncateAt.END }
    private val you = label(14f, muted).apply { maxLines=2; ellipsize=TextUtils.TruncateAt.START; visibility=GONE }
    private val reply = label(16f).apply { setLineSpacing(dp(3).toFloat(),1f) }
    private val captions = CappedScroll(context, dp(136))
    private val chips = HorizontalScrollView(context)
    /** The Chief's last line from the ongoing thread, shown until this session says something. Swipe up opens the whole thread. */
    private val recent = label(13.5f, muted).apply { maxLines=2; ellipsize=TextUtils.TruncateAt.END; visibility=GONE }
    private var recentText: String? = null
    private val input = EditText(context)
    private val send = SendIcon(context)
    private val mute = ChiefButton(context, ChiefButton.Kind.MIC)
    private val end = ChiefButton(context, ChiefButton.Kind.END)
    private var isMuted = false
    private var live = false
    private var lastLines: List<ChiefLine> = emptyList()
    val pill = LinearLayout(context)
    private val liveButton = label(14f, Color.rgb(205, 227, 255), "geist_medium")

    /** Empty space above the composer that the grab bar's drag opens up. */
    private val room = View(context)
    private val rim = GlowCardDrawable(resources.displayMetrics.density).apply { glow = 0f }
    private val plate = ChiefPlate(resources.displayMetrics.density)
    /** Set by the sheet: false under reduced motion. */
    var motion = true
    /** Plate size override while a timeline runs (px); <0 means the pill's own size. */
    private var plateW = -1f
    private var plateH = -1f
    private var timeline: ValueAnimator? = null

    init {
        orientation=VERTICAL; isClickable=true; clipChildren=false; clipToPadding=false; setWillNotDraw(false)
        val b=rim.bloomPad.roundToInt()
        setPadding(dp(12)+b,dp(4)+b,dp(8)+b,dp(8)+b)
        background=rim

        // Grab bar: dragging up stretches the card taller (its composer stays put) until it's big enough to open
        // the app's Chief screen; released short of that, it springs back.
        val grab = android.widget.FrameLayout(context).apply {
            contentDescription = "Drag up to open Chief in Ally"; isClickable = true; isFocusable = true
            addView(View(context).apply { background = round(Color.argb(90,255,255,255), 2) }, android.widget.FrameLayout.LayoutParams(dp(36), dp(4), Gravity.CENTER))
        }
        var origin = 0f; var lastY = 0f; var lastT = 0L; var speed = 0f
        grab.setOnTouchListener { v, e -> when (e.actionMasked) {
            android.view.MotionEvent.ACTION_DOWN -> { origin = e.rawY; lastY = e.rawY; lastT = e.eventTime; speed = 0f; stretchAnim?.cancel(); true }
            android.view.MotionEvent.ACTION_MOVE -> {
                if (expanding) return@setOnTouchListener true
                val dt = (e.eventTime - lastT).coerceAtLeast(1L); speed = (e.rawY - lastY) / dt; lastY = e.rawY; lastT = e.eventTime
                val up = (origin - e.rawY).coerceAtLeast(0f)
                // Grows with the finger, a little stiffer the taller it gets.
                stretch(up * (1f - (up / (up + dp(900))) * .35f))
                // Once the card would cover most of the screen, it opens without waiting for the release.
                if (height > openHeight()) expand()
                true
            }
            android.view.MotionEvent.ACTION_UP -> {
                val up = origin - e.rawY
                if (expanding) Unit
                else if (up < dp(6)) { v.performClick(); expand() }
                else if (stretched > dp(160) || speed < -1.2f) expand()
                else springBack()
                true
            }
            android.view.MotionEvent.ACTION_CANCEL -> { if (!expanding) springBack(); true }
            else -> true
        } }
        addView(grab, LayoutParams(-1, dp(16)))

        // Keep status and window actions separate from the composer.
        val header = LinearLayout(context).apply { gravity=Gravity.CENTER_VERTICAL }
        val status = LinearLayout(context).apply { gravity=Gravity.CENTER_VERTICAL }
        dot.background=GradientDrawable().apply { shape=GradientDrawable.OVAL; setColor(Color.rgb(240,190,90)) }
        status.addView(dot,LayoutParams(dp(6),dp(6)).apply { rightMargin=dp(6) })
        status.addView(state,LayoutParams(-2,-2))
        val names = LinearLayout(context).apply { orientation = VERTICAL }
        names.addView(title)
        names.addView(status, LayoutParams(-1, -2).apply { topMargin = dp(2) })
        header.addView(names, LayoutParams(0, -2, 1f))
        end.contentDescription="End call with your Chief"; end.setOnClickListener { it.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); onEnd() }
        header.addView(end, LayoutParams(dp(48), dp(48)))
        header.addView(MinimizeIcon(context).apply { contentDescription="Hide, keep talking in the background"; setOnClickListener { onClose() } },LayoutParams(dp(48),dp(48)))
        addView(header,LayoutParams(-1,-2))

        // Captions: what you said (small) and the Chief's latest answer.
        val lines = LinearLayout(context).apply { orientation=VERTICAL; setPadding(dp(2),0,dp(6),0) }
        lines.addView(you,LayoutParams(-1,-2).apply { bottomMargin=dp(8) })
        lines.addView(reply,LayoutParams(-1,-2))
        reply.setTextIsSelectable(true); reply.autoLinkMask=android.text.util.Linkify.WEB_URLS; reply.setLinkTextColor(Color.rgb(174,193,255))
        captions.addView(lines); captions.isVerticalScrollBarEnabled=false; captions.overScrollMode=OVER_SCROLL_NEVER
        addView(captions,LayoutParams(-1,-2).apply { topMargin=dp(6); bottomMargin=dp(8) })

        addView(recent,LayoutParams(-1,-2).apply { topMargin=dp(4); bottomMargin=dp(10) })

        // Starters, shown until the conversation begins.
        val chipRow = LinearLayout(context)
        listOf("What's on my screen?","What needs me today?","How are my agents doing?").forEach { text ->
            chipRow.addView(label(13.5f, Color.rgb(214,216,226)).apply {
                this.text=text; gravity=Gravity.CENTER; setPadding(dp(14),0,dp(14),0)
                background=round(Color.argb(12,255,255,255),12,Color.argb(24,255,255,255))
                isClickable=true; isFocusable=true; setOnClickListener { if(onText(text)) performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY) }
            },LayoutParams(-2,dp(36)).apply { rightMargin=dp(8) })
        }
        chips.addView(chipRow); chips.isHorizontalScrollBarEnabled=false; chips.overScrollMode=OVER_SCROLL_NEVER
        addView(chips,LayoutParams(-1,-2).apply { bottomMargin=dp(8) })

        // Voice, typing and call controls share one row.
        pill.gravity=Gravity.CENTER_VERTICAL
        input.apply {
            hint="Ask Chief"; contentDescription="Type to your Chief of Staff"; textSize=16f; setTextColor(Color.WHITE); setHintTextColor(Color.rgb(173,177,190))
            background=null; setPadding(0,0,dp(4),0); setSingleLine(); inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
            imeOptions=EditorInfo.IME_ACTION_SEND; font("geist_regular")?.let { typeface=it }
            setOnEditorActionListener { _,action,_ -> if(action==EditorInfo.IME_ACTION_SEND) { submit(); true } else false }
            addTextChangedListener(object: android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(s: android.text.Editable?) {
                    send.visibility=if(s.isNullOrBlank()) GONE else VISIBLE
                    if(hasFocus() && !s.isNullOrEmpty()) { lastKey=android.os.SystemClock.uptimeMillis(); rimCheck() }
                }
            })
        }
        orb.contentDescription="Mute or unmute"; orb.isClickable=true; orb.setOnClickListener { toggleMute() }
        pill.addView(orb, LayoutParams(dp(48), dp(48)).apply { marginEnd = dp(6) })
        pill.addView(input, LayoutParams(0, dp(48), 1f))
        send.visibility=GONE; send.contentDescription="Send to your Chief"; send.setOnClickListener { submit() }
        pill.addView(send, LayoutParams(dp(48), dp(48)))
        mute.contentDescription="Mute microphone"; mute.setOnClickListener { toggleMute() }
        pill.addView(mute, LayoutParams(dp(48), dp(48)).apply { marginStart = dp(2) })
        pill.addView(liveButton.apply {
            text = "Live"; gravity = Gravity.CENTER; contentDescription = "Open Chief Live voice mode"
            background = round(Color.rgb(30, 49, 89), 22)
            isFocusable = true
            setOnClickListener { onOpen() }
        }, LayoutParams(dp(60), dp(44)).apply { marginStart = dp(4); marginEnd = dp(4) })
        addView(room, LayoutParams(-1, 0))
        addView(pill, LayoutParams(-1, dp(52)))
        glass(false)
        showIdle()
    }

    private fun submit() {
        val text=input.text.toString()
        if(text.isBlank()) return
        if(onText(text)) { input.setText(""); input.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY) }
        else state.text="Wait for the call to connect, then send"
    }
    fun toggleMute() { isMuted=!isMuted; performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); onMute(isMuted) }
    fun focusText() {
        input.requestFocus()
        input.post { context.getSystemService(android.view.inputmethod.InputMethodManager::class.java).showSoftInput(input, 0) }
    }
    fun discardFocus() {
        context.getSystemService(android.view.inputmethod.InputMethodManager::class.java).hideSoftInputFromWindow(input.windowToken, 0)
        input.clearFocus()
    }
    fun recent(text: String?) {
        recentText=text?.replace(Regex("\\s+")," ")?.trim()?.takeIf { it.isNotEmpty() }?.take(240)
        recent.text=recentText?.let { "Earlier · $it" }.orEmpty()
        recent.visibility=if(recentText!=null && lastLines.isEmpty()) VISIBLE else GONE
    }
    private fun showIdle() {
        recent.visibility=if(recentText!=null) VISIBLE else GONE
        you.visibility=GONE
        reply.text = ""
        captions.visibility = GONE
        chips.visibility=VISIBLE
    }

    fun render(s: ChiefSession, appearance: AssistantHaloAppearance?) {
        isMuted=s.muted
        live=s.status=="live"
        (dot.background as GradientDrawable).setColor(when { s.error!=null -> Color.rgb(234,140,120); live -> Color.rgb(94,214,140); else -> Color.rgb(240,190,90) })
        state.text=when {
            s.error!=null -> s.error
            s.status=="connecting" || s.status=="idle" -> "Connecting…"
            s.status=="ended" -> "Call ended"
            s.muted -> "Muted"
            s.speaking -> "Speaking"
            else -> "Listening"
        }
        state.setTextColor(if(s.error!=null) Color.rgb(234,191,165) else muted)
        if(s.lines!=lastLines || s.lines.isEmpty()) {
            lastLines=s.lines
            if(s.lines.isEmpty()) showIdle() else {
                recent.visibility=GONE
                val answer=s.lines.lastOrNull { it.role=="assistant" }
                val asked=s.lines.lastOrNull { it.role=="user" }
                val askedAfter=asked!=null && s.lines.indexOfLast { it.role=="user" } > s.lines.indexOfLast { it.role=="assistant" }
                you.text=asked?.text.orEmpty(); you.visibility=if(asked!=null) VISIBLE else GONE
                reply.text=if(answer!=null && !askedAfter) answer.text else "Thinking…"
                reply.setTextColor(if(answer!=null && !askedAfter) ink else muted)
                captions.visibility = VISIBLE
                chips.visibility=GONE
                captions.post { captions.fullScroll(View.FOCUS_DOWN) }
            }
        }
        mute.active=s.muted; mute.contentDescription=if(s.muted) "Unmute microphone" else "Mute microphone"; mute.invalidate()
        orb.appearance=appearance; orb.active=true
        appearance?.colors?.takeIf { it.size>=2 }?.let { rim.colors=it.toIntArray(); plate.colors=rim.colors }
        rim.level=rim.level*.7f + (if(s.speaking || (live && !s.muted)) s.level.coerceIn(0f,1f) else 0f)*.3f
        plate.level=rim.level
        val tone=allyPalette(appearance?.colors)[0]
        (liveButton.background as? GradientDrawable)?.setColor(blendColor(tone, Color.rgb(14,15,20), .62f))
        liveButton.setTextColor(blendColor(tone, Color.WHITE, .72f))
        plate.thinking=s.status=="connecting" || reply.text=="Thinking…"
        val text=reply.text.toString()
        if(text!=replySeen) { if(replySeen.isNotEmpty() || text.isNotEmpty()) lastGrowth=android.os.SystemClock.uptimeMillis(); replySeen=text }
        waiting=plate.thinking; talking=s.speaking
        rimCheck()
        invalidate()
        orb.recording=live && !s.muted && !s.speaking; orb.speaking=s.speaking; orb.level=s.level; orb.working=s.status=="connecting"; orb.invalidate()
    }
    /** A near-opaque card so captions never mix with the app underneath, with a brighter rim under Liquid Glass. */
    fun glass(liquid: Boolean) {
        rim.fillTop=Color.argb(if(liquid) 234 else 252,30,31,39)
        rim.fillBottom=Color.argb(if(liquid) 238 else 252,17,18,24)
        rim.radius=dp(24).toFloat(); background=rim; invalidate()
        pill.background=if(plate.supported) null else round(Color.argb(24, 0, 0, 0), 16)
        plate.liquid=liquid
        mute.liquid=liquid; mute.invalidate()
    }
    fun reset() { input.setText(""); lastLines=emptyList(); live=false; showIdle() }

    // Rim light, after Gemini's invoke glow: on [appear] it rises from the bottom edge to the top, flares, and
    // fades within ~1.4 s. Afterwards it comes back only while the user types or Chief is thinking, speaking or
    // streaming a reply, and fades after a short pause.
    private var rimAnim: ValueAnimator? = null
    private var rimOn = false
    private var intro = false
    private var replySeen = ""
    private var lastGrowth = 0L
    private var lastKey = 0L
    private var waiting = false
    private var talking = false
    private val rimRecheck = Runnable { rimCheck() }
    private val rimEase = PathInterpolator(.05f,.7f,.1f,1f)
    private fun rimBusy(): Boolean {
        val now=android.os.SystemClock.uptimeMillis()
        return waiting || talking || now-lastGrowth < STREAM_QUIET_MS || now-lastKey < TYPING_QUIET_MS
    }
    private fun rimCheck() {
        removeCallbacks(rimRecheck)
        val busy=rimBusy()
        if(busy && !waiting && !talking) postDelayed(rimRecheck, 250)
        if(!intro) rimTo(busy)
    }
    private fun rimTo(on: Boolean) {
        if(on==rimOn) return
        rimOn=on; stopRim()
        if(!motion) { rim.reveal=1f; rim.flare=0f; rim.glow=if(on) 1f else 0f; invalidate(); return }
        val from=rim.glow
        if(on && from<.05f) { rimRise(hold=false); return }
        rimAnim=ValueAnimator.ofFloat(from, if(on) 1f else 0f).apply {
            duration=if(on) 280 else 650; interpolator=if(on) rimEase else PathInterpolator(.3f,0f,.2f,1f)
            addUpdateListener { rim.glow=it.animatedValue as Float; rim.reveal=1f; invalidate() }
            start()
        }
    }
    /** Bottom-to-top sweep; with [hold] false the rim stays lit, otherwise it flares, holds and hands off to [rimCheck]. */
    private fun rimRise(hold: Boolean) {
        stopRim()
        rim.glow=1f; rim.reveal=0f; rim.flare=if(hold) 1f else 0f
        rimAnim=ValueAnimator.ofFloat(0f, if(hold) 1400f else 450f).apply {
            duration=if(hold) 1400 else 450; interpolator=null
            addUpdateListener {
                val ms=it.animatedValue as Float
                rim.reveal=rimEase.getInterpolation(span(ms,0f,450f))
                if(hold) {
                    val out=PathInterpolator(.3f,0f,.2f,1f).getInterpolation(span(ms,700f,1400f))
                    rim.flare=1f-span(ms,250f,900f)
                    rim.glow=if(rimBusy()) 1f else 1f-out
                }
                invalidate()
            }
            doOnEnd { if(hold) { intro=false; rim.flare=0f; rimOn=rim.glow>.5f; rimCheck() } }
            start()
        }
    }
    private fun rimIntro() {
        removeCallbacks(rimRecheck)
        replySeen=reply.text.toString(); lastGrowth=0L; lastKey=0L
        if(!motion) { intro=false; rimOn=false; rim.glow=0f; rim.reveal=1f; rim.flare=0f; rimCheck(); invalidate(); return }
        intro=true; rimOn=true; rimRise(hold=true)
    }
    private fun stopRim() { rimAnim?.removeAllListeners(); rimAnim?.cancel(); rimAnim=null }
    override fun onDetachedFromWindow() { stopRim(); removeCallbacks(rimRecheck); intro=false; super.onDetachedFromWindow() }

    override fun dispatchDraw(canvas: Canvas) {
        if(plate.supported && pill.visibility==VISIBLE && pill.width>0) {
            val w=if(plateW>=0f) plateW else pill.width.toFloat()
            val h=if(plateH>=0f) plateH else pill.height.toFloat()
            // Keep the spill inside the card's fill, not over its rim.
            val b=rim.bloomPad+dp(2); val r=rim.radius-dp(2)
            canvas.save(); clip.reset(); clip.addRoundRect(b,b,width-b,height-b,r,r,android.graphics.Path.Direction.CW); canvas.clipPath(clip)
            val more=plate.draw(canvas, pill.left+pill.width/2f+pill.translationX, pill.top+pill.height/2f+pill.translationY, w, h, motion)
            canvas.restore()
            if(more && isAttachedToWindow && windowVisibility==VISIBLE) postInvalidateOnAnimation()
        }
        super.dispatchDraw(canvas)
    }

    private val clip=android.graphics.Path()
    private fun pillContent(alpha: Float) { for(i in 0 until pill.childCount) pill.getChildAt(i).alpha=alpha }
    private fun span(t: Float, a: Float, b: Float) = ((t-a)/(b-a)).coerceIn(0f,1f)
    private fun settle() { timeline?.cancel(); timeline=null; plateW=-1f; plateH=-1f; plate.shape=1f; plate.particles=1f; plate.alpha=1f; pillContent(1f); invalidate() }

    /**
     * The composer "bubbles" in: a 70dp seed, an overshoot to width+12dp, then a settle (533 ms),
     * with the diamonds fading in from 50 to 283 ms and the controls following.
     */
    fun appear() {
        settle()
        rimIntro()
        if(!motion || !plate.supported) return
        val seed=dp(70).toFloat(); val over=dp(12).toFloat()
        val rise=PathInterpolator(.04f,0f,.53f,1f); val fall=PathInterpolator(.35f,0f,.26f,1f)
        plateW=seed; plate.particles=0f; plate.shape=0f; pillContent(0f)
        timeline=ValueAnimator.ofFloat(0f,533f).apply {
            duration=533; interpolator=null
            addUpdateListener {
                val ms=it.animatedValue as Float; val full=pill.width.toFloat()
                plateW=when {
                    ms<83f -> seed
                    ms<283f -> seed+(full+over-seed)*rise.getInterpolation(span(ms,83f,283f))
                    else -> full+over-over*fall.getInterpolation(span(ms,283f,533f))
                }
                plate.shape=span(ms,83f,283f)
                plate.particles=span(ms,50f,283f)
                pillContent(span(ms,150f,380f))
                invalidate()
            }
            doOnEnd { settle() }
            start()
        }
    }

    /** Composer → Live: the plate shrinks into an 80×64 orb over 500 ms, then [done] shows the Live dock. */
    fun morphToLive(done: () -> Unit) {
        settle()
        if(!motion || !plate.supported || pill.width<=0) { done(); return }
        val w0=pill.width.toFloat(); val h0=pill.height.toFloat(); val w1=dp(80).toFloat(); val h1=dp(64).toFloat()
        val ease=ChiefPlate.emphasized()
        timeline=ValueAnimator.ofFloat(0f,500f).apply {
            duration=500; interpolator=null
            addUpdateListener {
                val ms=it.animatedValue as Float; val k=ease.getInterpolation(ms/500f)
                plateW=w0+(w1-w0)*k; plateH=h0+(h1-h0)*k
                plate.particles=1f-span(ms,0f,200f)
                plate.alpha=1f-span(ms,480f,500f)
                pillContent(1f-span(ms,0f,150f))
                invalidate()
            }
            var cancelled=false
            addListener(object: android.animation.AnimatorListenerAdapter() {
                override fun onAnimationCancel(a: android.animation.Animator) { cancelled=true }
                override fun onAnimationEnd(a: android.animation.Animator) { if(!cancelled) { timeline=null; done(); post { settle() } } }
            })
            start()
        }
    }
    val morphing get() = timeline?.isRunning==true

    private var expanding = false
    private var stretched = 0f
    private var stretchAnim: ValueAnimator? = null
    private fun stretch(px: Float) {
        stretched = px.coerceAtLeast(0f)
        val lp = room.layoutParams ?: return
        val h = stretched.roundToInt()
        if (lp.height != h) { lp.height = h; room.layoutParams = lp }
    }
    private fun openHeight() = (rootView?.height ?: resources.displayMetrics.heightPixels) * .66f
    private fun animateStretch(to: Float, ms: Long, ease: android.animation.TimeInterpolator, end: () -> Unit = {}) {
        stretchAnim?.cancel()
        stretchAnim = ValueAnimator.ofFloat(stretched, to).apply {
            duration = if (motion) ms else 0; interpolator = ease
            addUpdateListener { stretch(it.animatedValue as Float) }
            doOnEnd { end() }
            start()
        }
    }
    private fun springBack() = animateStretch(0f, 380, PathInterpolator(.2f, 1.15f, .3f, 1f))
    /** Grows the card to fill the screen and fades it, then hands over to the app. */
    fun expand() {
        if (expanding) return
        expanding = true
        performHapticFeedback(HapticFeedbackConstants.GESTURE_END)
        discardFocus()
        val finish: () -> Unit = { expanding = false; onExpand(); post { stretchAnim?.cancel(); stretch(0f); alpha = 1f } }
        if (!motion) { finish(); return }
        val full = (rootView?.height ?: height).toFloat()
        animateStretch(stretched + (full - height).coerceAtLeast(0f), 280, PathInterpolator(.3f, 0f, .2f, 1f)) { finish() }
        animate().alpha(0f).setStartDelay(140).setDuration(160).withEndAction { animate().setStartDelay(0) }.start()
    }
    fun cancelMotion() = settle()

    /** Frosts the card with a blur of the screen it opened over; null goes back to the solid fill. Takes ownership. */
    fun backdrop(shot: FrostedBackdrop?) {
        val old = rim.backdrop
        rim.backdrop = shot
        if (old != null && old !== shot) old.recycle()
        invalidate()
    }
    private val onScreen = IntArray(2)
    override fun draw(canvas: Canvas) {
        if (rim.backdrop != null) { getLocationOnScreen(onScreen); rim.screenX = onScreen[0].toFloat(); rim.screenY = onScreen[1].toFloat() }
        super.draw(canvas)
    }
}

private const val STREAM_QUIET_MS = 900L
private const val TYPING_QUIET_MS = 1200L

private fun ValueAnimator.doOnEnd(f: () -> Unit) = addListener(object: android.animation.AnimatorListenerAdapter() {
    private var cancelled=false
    override fun onAnimationCancel(a: android.animation.Animator) { cancelled=true }
    override fun onAnimationEnd(a: android.animation.Animator) { if(!cancelled) f() }
})

/** A ScrollView that wraps its content up to [max] pixels, then scrolls. */
private class CappedScroll(context: Context, private val max: Int) : ScrollView(context) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) =
        super.onMeasure(widthMeasureSpec, MeasureSpec.makeMeasureSpec(max, MeasureSpec.AT_MOST))
}

/** A downward chevron: hide the card, the call carries on. */
private class MinimizeIcon(context: Context) : View(context) {
    private val p=Paint(Paint.ANTI_ALIAS_FLAG).apply { color=Color.rgb(162,166,178); strokeWidth=resources.displayMetrics.density*1.6f; style=Paint.Style.STROKE; strokeCap=Paint.Cap.ROUND; strokeJoin=Paint.Join.ROUND }
    init { isClickable=true; isFocusable=true }
    override fun onDraw(c: Canvas) {
        val x=width/2f; val y=height/2f; val r=resources.displayMetrics.density*5.5f
        c.drawLine(x-r,y-r*.45f,x,y+r*.45f,p); c.drawLine(x,y+r*.45f,x+r,y-r*.45f,p)
    }
}

/** Call controls: a microphone (slashed when muted) and the red End pill. */
internal class ChiefButton(context: Context, private val kind: Kind) : View(context) {
    enum class Kind { MIC, END }
    var active=false
    var liquid=false
    private val fill=Paint(Paint.ANTI_ALIAS_FLAG)
    private val line=Paint(Paint.ANTI_ALIAS_FLAG).apply { style=Paint.Style.STROKE; strokeCap=Paint.Cap.ROUND; strokeJoin=Paint.Join.ROUND; strokeWidth=resources.displayMetrics.density*1.8f }
    init { isClickable=true; isFocusable=true }
    override fun onDraw(c: Canvas) {
        val x=width/2f; val y=height/2f; val d=resources.displayMetrics.density
        val inset=4f*d; val r=12f*d
        fill.color=when { kind==Kind.END -> Color.argb(45,251,112,126); active -> Color.rgb(242,242,245); else -> Color.argb(if(liquid) 30 else 20,255,255,255) }
        c.drawRoundRect(inset,inset,width-inset,height-inset,r,r,fill)
        line.color=when { kind==Kind.END -> Color.rgb(255,160,169); active -> Color.rgb(18,18,22); else -> Color.WHITE }
        if(kind==Kind.END) { val s=5.5f*d; c.drawLine(x-s,y-s,x+s,y+s,line); c.drawLine(x+s,y-s,x-s,y+s,line); return }
        val w=3.6f*d; c.drawRoundRect(x-w,y-9*d,x+w,y+2*d,w,w,line)
        c.drawArc(x-6.5f*d,y-6*d,x+6.5f*d,y+5.5f*d,20f,140f,false,line)
        c.drawLine(x,y+5.5f*d,x,y+8.5f*d,line)
        if(active) c.drawLine(x-8*d,y-9*d,x+8*d,y+8*d,line)
    }
}
