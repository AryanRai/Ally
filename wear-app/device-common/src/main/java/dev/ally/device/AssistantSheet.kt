package dev.ally.device

import android.animation.LayoutTransition
import android.animation.ValueAnimator
import android.content.Context
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.SystemClock
import android.text.InputType
import android.view.*
import android.view.animation.PathInterpolator
import android.view.inputmethod.EditorInfo
import android.widget.*
import kotlin.math.*

/** Compact Orbit-style input dock, in Android's own assistant window. */
internal class AssistantSheet(context: Context, private val hold: AssistantHold, private val send: (String) -> Unit,
    private val mode: (String) -> Unit, private val open: () -> Unit, private val dismiss: () -> Unit, private val choose: (String) -> Unit,
    private val selectChat: (String) -> Unit, private val beginMonitor: () -> Boolean,
    private val reviewPending: () -> Unit = open, private val search: (String) -> Unit = {},
    private val finishRecording: () -> Unit = {}, private val beginTyping: () -> Unit = {},
    private val haloAppearance: () -> AssistantHaloAppearance? = { null }) : FrameLayout(context) {
    private val round = resources.configuration.isScreenRound
    private val muted = Color.rgb(155,158,169)
    private val motion get() = ValueAnimator.areAnimatorsEnabled() && !DeviceLink.prefs(context).getBoolean(if(round) "look.reducedMotion" else "phone.look.reducedMotion", false)
    private val panel = LinearLayout(context)
    private val dock = LinearLayout(context)
    private val orb = FluidAssistantOrb(context)
    private val status = label("Hold the orb to talk", 11f, muted)
    private val approvals = label("Approval waiting · Review", 11f, muted)
    private val chat = label("", 11f, muted)
    private val reply = label("", if(round) 12f else 15f)
    private val replyScroll = ScrollView(context)
    private val modes = LinearLayout(context)
    private val routeOptions = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
    private val routeScroll = ScrollView(context)
    private var shownChoices = emptyList<AssistantChoice>() to (null as String?)
    private val routeSend = label("Send", if(round) 12f else 15f, Color.rgb(12,12,13))
    private var sideSend: View? = null
    private val routeSearch = EditText(context)
    private var searchOpen = false
    private var syncingSearch = false
    private val activityToggle = label("Agents · checking…", 11f, muted)
    private val activityRows = LinearLayout(context).apply { orientation=LinearLayout.VERTICAL }
    private val activityScroll = ScrollView(context)
    private var activityExpanded = false
    private var lastSnapshot: AssistantSnapshot? = null
    private var lastActivity = AssistantActivityState()
    private var activitySignature = ""
    private val queue = label("Queue", 12f)
    private val steer = label("Steer now", 12f)
    private var interacted = false
    private var firstText: String? = null
    private var hasLiveReply = false
    private var expanding = false
    // Bottom-edge aura (Gemini-style): a soft wash of the halo colours rising from the screen edge,
    // breathing with the microphone level. Drawn by this view, under the panel, ignoring insets.
    private var auraIn = 0f
    private var auraLevel = 0f
    private val replyGrowth = TextGrowth()
    private var auraColors = intArrayOf(Color.rgb(99,140,255), Color.rgb(178,150,255), Color.rgb(110,220,240))
    private val auraPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private val auraOrigin = SystemClock.uptimeMillis()
    private val auraShader = if(Build.VERSION.SDK_INT>=33) RuntimeShader(AURA) else null
    private var auraAnim: ValueAnimator? = null
    /** Direct Chief of Staff call (phone): replaces the chat panel while the power-button overlay is in Chief mode. */
    val chiefPanel: ChiefPanel? = if(round) null else ChiefPanel(context)
    val chiefLiveDock: ChiefLiveDock? = if (round) null else ChiefLiveDock(context)
    private val squeeze = ScreenSqueeze(context)
    /** Frosts the Chief card with a blur of the frame the overlay opened over. Does not take [shot]. */
    fun backdrop(shot: Bitmap?) { chiefPanel?.backdrop(shot?.let { FrostedBackdrop.from(it) }) }
    /** Takes ownership of the OS's pre-overlay frame for the local animation. */
    fun squeeze(shot: Bitmap) {
        if (round || !motion) {
            shot.recycle()
        } else {
            squeeze.colors = allyPalette(haloAppearance()?.colors)
            squeeze.play(shot)
        }
    }

    private val windowPos = IntArray(2)
    /** The squeeze ignores this sheet's insets and padding: it must sit 1:1 over the whole window to match the real screen. */
    override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
        super.onLayout(changed, left, top, right, bottom)
        if(round) return
        val root=rootView ?: return
        getLocationInWindow(windowPos)
        // Match the full decor before laying out the animation. The normal sheet's
        // measurement leaves room for system bars, gutters and the keyboard.
        squeeze.measure(MeasureSpec.makeMeasureSpec(root.width, MeasureSpec.EXACTLY),
            MeasureSpec.makeMeasureSpec(root.height, MeasureSpec.EXACTLY))
        squeeze.layout(-windowPos[0], -windowPos[1], root.width-windowPos[0], root.height-windowPos[1])
    }
    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if(round) return
        clipChildren=false; clipToPadding=false
        var p=parent
        while(p is ViewGroup) { p.clipChildren=false; p.clipToPadding=false; p=p.parent }
    }
    var chiefMode = false; private set
    private var voiceDockVisible = false
    private var morphed = false
    private val front: ViewGroup get() = when {
        voiceDockVisible -> chiefLiveDock ?: panel
        chiefMode -> chiefPanel ?: panel
        else -> panel
    }
    private val liquidGlass get() = !round && DeviceLink.prefs(context).getBoolean("phone.look.glass", false)
    private fun dp(v: Int) = (v*resources.displayMetrics.density).roundToInt()
    private fun label(text: String, size: Float, color: Int = Color.rgb(242,242,245)) = TextView(context).apply {
        this.text = text; textSize = size; setTextColor(color); gravity = Gravity.CENTER_VERTICAL
        val font = resources.getIdentifier("geist_regular", "font", context.packageName)
        if(font != 0) typeface = resources.getFont(font)
    }
    private fun background(fill: Int, radius: Int, border: Int = 0) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat(); if(border != 0) setStroke(dp(1), border)
    }
    init {
        setBackgroundColor(Color.TRANSPARENT); setOnClickListener { dismiss() }; isFocusableInTouchMode = true
        setWillNotDraw(round)
        panel.orientation = LinearLayout.VERTICAL; panel.setPadding(dp(16), dp(8), dp(12), dp(12))
        panel.background = background(Color.TRANSPARENT, 28, Color.argb(35,255,255,255))
        panel.isClickable = true
        if(motion) panel.layoutTransition = LayoutTransition().apply { setDuration(210); setAnimateParentHierarchy(false) }
        if(!round) addView(squeeze, LayoutParams(-1,-1))
        addView(panel, LayoutParams(-1,-2,Gravity.BOTTOM))
        chiefPanel?.let { it.visibility=GONE; addView(it, LayoutParams(-1,-2,Gravity.BOTTOM)) }
        chiefLiveDock?.let { it.visibility=GONE; addView(it, LayoutParams(-2,-2,Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply { bottomMargin=dp(14) }) }
        val handle = FrameLayout(context).apply { contentDescription = "Swipe up to expand Ally"; setOnClickListener { open() } }
        handle.addView(View(context).apply { background = background(Color.argb(75,255,255,255),2) },LayoutParams(dp(25),dp(3),Gravity.CENTER))
        panel.addView(handle,LinearLayout.LayoutParams(-1,dp(17)))
        var origin = 0f
        handle.setOnTouchListener { v,e -> when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { origin=e.rawY; panel.animate().cancel(); true }
            MotionEvent.ACTION_MOVE -> { panel.translationY = min(0f,(e.rawY-origin)*.7f); true }
            MotionEvent.ACTION_UP -> { if(origin-e.rawY>dp(36)) open() else { panel.animate().translationY(0f).setDuration(if(motion) 220 else 0).start(); v.performClick() }; true }
            MotionEvent.ACTION_CANCEL -> { panel.animate().translationY(0f).setDuration(180).start(); true }
            else -> true
        } }
        val header=LinearLayout(context).apply { gravity=Gravity.CENTER_VERTICAL }
        val brand=label("ALLY",if(round) 15f else 18f).apply {
            val font=resources.getIdentifier("tanker","font",context.packageName); if(font!=0) typeface=resources.getFont(font)
            letterSpacing=.035f
        }
        header.addView(brand,LinearLayout.LayoutParams(-2,dp(32)))
        chat.maxLines=1; chat.ellipsize=android.text.TextUtils.TruncateAt.END; chat.setPadding(dp(9),0,0,0)
        header.addView(chat,LinearLayout.LayoutParams(0,dp(32),1f))
        if(!round) header.addView(SheetIcon(context,false).apply { contentDescription="Expand into full Ally app"; setOnClickListener { open() } },LinearLayout.LayoutParams(dp(40),dp(40)))
        header.addView(SheetIcon(context,true).apply { contentDescription="Dismiss assistant"; setOnClickListener { dismiss() } },LinearLayout.LayoutParams(dp(36),dp(40)))
        panel.addView(header)
        reply.setPadding(dp(2),dp(if(round) 4 else 8),dp(5),dp(if(round) 5 else 10)); reply.setTextIsSelectable(true); reply.autoLinkMask=android.text.util.Linkify.WEB_URLS; reply.setLinkTextColor(Color.rgb(174,193,255))
        replyScroll.addView(reply); replyScroll.visibility=GONE
        panel.addView(replyScroll,LinearLayout.LayoutParams(-1,dp(if(round) 40 else 118)))
        dock.apply { gravity=Gravity.CENTER_VERTICAL; setPadding(dp(1),dp(1),dp(4),dp(1)); background=background(Color.argb(13,255,255,255),24,Color.argb(18,255,255,255)) }
        orb.contentDescription="Hold to talk, release to send"; orb.isClickable=true
        orb.setOnClickListener {
            interacted=true
            if(lastSnapshot?.recording==true && lastSnapshot?.title=="New request") { hold.down(); hold.up() }
            else if(hold.held) hold.up() else hold.down()
        }
        var x=0f; var y=0f
        orb.setOnTouchListener { _,e -> when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { interacted=true; x=e.rawX; y=e.rawY; orb.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY); hold.down(); orb.pressed(true); true }
            MotionEvent.ACTION_MOVE -> { if(abs(e.rawX-x)>dp(64)||abs(e.rawY-y)>dp(64)) { hold.abort(); orb.pressed(false) }; true }
            MotionEvent.ACTION_UP -> { if(Build.VERSION.SDK_INT>=30) orb.performHapticFeedback(HapticFeedbackConstants.CONFIRM); hold.up(); orb.pressed(false); true }
            MotionEvent.ACTION_CANCEL -> { hold.abort(); orb.pressed(false); true }
            else -> false
        } }
        dock.addView(orb,LinearLayout.LayoutParams(dp(if(round) 44 else 48),dp(if(round) 44 else 48)))
        if(round) {
            dock.addView(label("Hold to talk",12f,Color.rgb(195,197,206)).apply { setOnClickListener { open() } },LinearLayout.LayoutParams(0,dp(44),1f))
        } else {
            val input=EditText(context).apply {
                hint="Ask Ally…"; contentDescription="Message Ally"; textSize=16f; setTextColor(Color.WHITE); setHintTextColor(Color.rgb(146,149,161))
                background=null; setPadding(dp(3),0,dp(4),0); setSingleLine(); inputType=InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
                imeOptions=EditorInfo.IME_ACTION_SEND
                val font=resources.getIdentifier("geist_regular","font",context.packageName); if(font!=0) typeface=resources.getFont(font)
            }
            fun submit() {
                interacted=true
                when (AssistantSend.action(input.text.toString(), lastSnapshot?.recording==true)) {
                    AssistantSend.Action.TEXT -> send(input.text.toString())
                    AssistantSend.Action.FINISH_VOICE -> finishRecording()
                    AssistantSend.Action.NONE -> Unit
                }
            }
            // EditText can receive initial focus automatically. Only an actual
            // touch/edit switches input modes, so showing the sheet still listens.
            input.setOnTouchListener { _, event ->
                if(event.actionMasked==MotionEvent.ACTION_DOWN) { interacted=true; beginTyping() }
                false
            }
            input.addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: android.text.Editable?) { if(!s.isNullOrBlank()) beginTyping() }
            })
            input.setOnEditorActionListener { _,action,_ -> if(action==EditorInfo.IME_ACTION_SEND) { submit(); true } else false }
            dock.addView(input,LinearLayout.LayoutParams(0,dp(48),1f))
            sideSend=SendIcon(context).apply { contentDescription="Send message"; isFocusable=true; setOnClickListener { submit() } }
            dock.addView(sideSend,LinearLayout.LayoutParams(dp(40),dp(44)))
        }
        panel.addView(dock,LinearLayout.LayoutParams(-1,-2).apply { topMargin=dp(6) })
        status.gravity=Gravity.CENTER; status.maxLines=2; status.setPadding(dp(2),dp(9),dp(2),0)
        panel.addView(status,LinearLayout.LayoutParams(-1,-2))
        approvals.visibility=GONE; approvals.gravity=Gravity.CENTER
        approvals.setPadding(dp(4),0,dp(4),0); approvals.isFocusable=true
        approvals.setOnClickListener { reviewPending() }
        panel.addView(approvals,LinearLayout.LayoutParams(-1,dp(36)))
        activityToggle.gravity=Gravity.CENTER_VERTICAL
        activityToggle.maxLines=1; activityToggle.ellipsize=android.text.TextUtils.TruncateAt.END
        activityToggle.isFocusable=true; activityToggle.isClickable=true
        activityToggle.setPadding(dp(4),0,dp(4),0)
        activityToggle.setOnClickListener {
            if(activityExpanded || beginMonitor()) {
                activityExpanded=!activityExpanded
                lastSnapshot?.let { render(it,lastActivity) }
            }
        }
        panel.addView(activityToggle,LinearLayout.LayoutParams(-1,dp(28)))
        activityScroll.addView(activityRows); activityScroll.visibility=GONE
        panel.addView(activityScroll,LinearLayout.LayoutParams(-1,dp(if(round) 88 else 144)))
        // Send stays fixed above the compact list so confirming is always one tap.
        routeSend.gravity=Gravity.CENTER; routeSend.maxLines=1; routeSend.ellipsize=android.text.TextUtils.TruncateAt.END
        routeSend.setPadding(dp(12),0,dp(12),0); routeSend.isClickable=true; routeSend.isFocusable=true; routeSend.visibility=GONE
        routeSend.background=background(Color.rgb(244,244,245),if(round) 18 else 22)
        routeSend.setOnClickListener { choose(AssistantRoutePicker.SEND) }
        panel.addView(routeSend,LinearLayout.LayoutParams(-1,dp(if(round) 36 else 44)).apply { topMargin=dp(4) })
        routeSearch.apply {
            hint="Search chats"; contentDescription="Search chats"; textSize=if(round) 12f else 14f; setTextColor(Color.WHITE); setHintTextColor(Color.rgb(146,149,161))
            setSingleLine(); inputType=InputType.TYPE_CLASS_TEXT; imeOptions=EditorInfo.IME_ACTION_SEARCH; visibility=GONE
            setPadding(dp(10),0,dp(10),0); background=background(Color.argb(20,255,255,255),12,Color.argb(40,255,255,255))
            val font=resources.getIdentifier("geist_regular","font",context.packageName); if(font!=0) typeface=resources.getFont(font)
            addTextChangedListener(object: android.text.TextWatcher {
                override fun beforeTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(t: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun afterTextChanged(t: android.text.Editable?) { if(!syncingSearch) search(t.toString()) }
            })
            setOnEditorActionListener { v,action,_ -> if(action==EditorInfo.IME_ACTION_SEARCH) { hideKeyboard(v); true } else false }
        }
        panel.addView(routeSearch,LinearLayout.LayoutParams(-1,dp(if(round) 34 else 40)).apply { topMargin=dp(4) })
        routeScroll.addView(routeOptions); routeScroll.visibility=GONE
        panel.addView(routeScroll,LinearLayout.LayoutParams(-1,dp(if(round) 84 else 156)))
        modes.gravity=Gravity.CENTER; modes.visibility=GONE
        queue.gravity=Gravity.CENTER; steer.gravity=Gravity.CENTER
        queue.contentDescription="Queue after current response"; steer.contentDescription="Add guidance to current work"
        queue.setOnClickListener { mode("queue") }; steer.setOnClickListener { mode("steer") }
        modes.addView(queue,LinearLayout.LayoutParams(0,dp(36),1f)); modes.addView(steer,LinearLayout.LayoutParams(0,dp(36),1f))
        panel.addView(modes)
    }
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        // Restore preferred heights on every pass, including keyboard dismissal.
        // Only scrollable content gives up space; input and actions retain theirs.
        val scrolls = listOf(replyScroll to dp(if(round) 40 else 118),
            activityScroll to dp(if(round) 88 else 144), routeScroll to dp(if(round) 84 else 156))
        scrolls.forEach { (view, height) -> view.layoutParams.height = height }
        if (!round && MeasureSpec.getMode(heightMeasureSpec) != MeasureSpec.UNSPECIFIED) {
            val panelWidth = getChildMeasureSpec(widthMeasureSpec, paddingLeft + paddingRight, panel.layoutParams.width)
            panel.measure(panelWidth, MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED))
            val visible = scrolls.filter { it.first.visibility != GONE }
            val preferred = visible.map { it.second }
            val fixed = panel.measuredHeight - preferred.sum()
            val fitted = AssistantImeLayout.fit(preferred,
                (MeasureSpec.getSize(heightMeasureSpec) - paddingTop - paddingBottom - fixed).coerceAtLeast(0))
            visible.forEachIndexed { index, (view, _) -> view.layoutParams.height = fitted[index] }
        }
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
    fun reveal() {
        if (!round) {
            // Keep the transition above the dock only while opening Live.
            front.bringToFront()
        }
        squeeze.shownAt = SystemClock.uptimeMillis()
        expanding=false; activityExpanded=false; interacted=false; firstText=null; hasLiveReply=false; replyScroll.visibility=GONE; modes.visibility=GONE
        if (chiefMode) {
            auraAnim?.cancel()
            auraIn = 0f
            val dock = front
            val animate = motion
            dock.animate().cancel()
            dock.scaleX = 1f
            dock.scaleY = 1f
            dock.alpha = if (animate) 0f else 1f
            dock.translationY = if (animate) dp(22).toFloat() else 0f
            if (animate) dock.animate().alpha(1f).translationY(0f).setDuration(240L)
                .setInterpolator(PathInterpolator(.16f, 1f, .3f, 1f)).start()
            if (dock === chiefPanel) chiefPanel.appear()
            invalidate()
            return
        }
        val animate=motion
        val panel=front
        panel.animate().cancel(); panel.alpha=if(animate) 0f else 1f; panel.translationY=if(animate) dp(56).toFloat() else 0f
        panel.scaleX=if(animate) .94f else 1f; panel.scaleY=panel.scaleX; panel.pivotY=panel.height.toFloat().coerceAtLeast(1f)
        // Emphasized decelerate: quick lift, long settle (the Gemini / Material 3 entrance).
        panel.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f).setDuration(if(animate) 480 else 0).setInterpolator(PathInterpolator(.05f,.7f,.1f,1f)).start()
        // Contents follow a beat behind, one row at a time.
        for(i in 0 until panel.childCount) panel.getChildAt(i).apply {
            animate().cancel()
            if(animate) { alpha=0f; translationY=dp(10).toFloat(); animate().alpha(1f).translationY(0f).setStartDelay(90L+i*28L).setDuration(300).setInterpolator(PathInterpolator(.2f,.8f,.2f,1f)).start() }
            else { alpha=1f; translationY=0f }
        }
        auraAnim?.cancel(); auraIn=if(animate) 0f else 1f
        if(animate && !round) auraAnim=ValueAnimator.ofFloat(0f,1f).apply { duration=650; interpolator=PathInterpolator(.2f,.8f,.2f,1f); addUpdateListener { auraIn=it.animatedValue as Float; invalidate() }; start() }
        glass(lastGlass)
        orb.active=motion; orb.invalidate(); invalidate()
    }
    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if(round || chiefMode || auraIn<=0f) return
        val w=width.toFloat(); val h=height.toFloat(); val band=dp(340).toFloat()
        val target=(lastSnapshot?.let { if(it.recording || it.speaking) sqrt(it.level.coerceIn(0f,1f))*1.8f else if(it.working && replyGrowth.writing()) .3f else 0f } ?: 0f).coerceAtMost(1f)
        auraLevel+=(target-auraLevel)*(if(target>auraLevel) .35f else .08f)
        // A scrim so the panel reads over any app, then the coloured edge light.
        auraPaint.shader=LinearGradient(0f,h-band*1.25f,0f,h,intArrayOf(Color.TRANSPARENT,Color.argb((205*auraIn).toInt(),0,0,0)),null,Shader.TileMode.CLAMP)
        canvas.drawRect(0f,h-band*1.25f,w,h,auraPaint)
        val t=if(motion) (SystemClock.uptimeMillis()-auraOrigin)/1000f else 1.2f
        val shader=auraShader
        if(shader!=null && Build.VERSION.SDK_INT>=33) {
            shader.setFloatUniform("size",w,band); shader.setFloatUniform("time",t); shader.setFloatUniform("level",auraLevel); shader.setFloatUniform("reveal",auraIn)
            auraColors.forEachIndexed { i,c -> shader.setColorUniform("c$i",c) }
            auraPaint.shader=shader; canvas.save(); canvas.translate(0f,h-band); canvas.drawRect(0f,0f,w,band,auraPaint); canvas.restore()
        } else {
            auraColors.forEachIndexed { i,c ->
                val cx=w*(.2f+.3f*i)+sin(t*.6f+i*2f)*w*.08f; val r=band*(.55f+auraLevel*.35f)*auraIn
                auraPaint.shader=RadialGradient(cx,h,r.coerceAtLeast(1f),intArrayOf(Color.argb((150*auraIn).toInt(),Color.red(c),Color.green(c),Color.blue(c)),Color.TRANSPARENT),null,Shader.TileMode.CLAMP)
                canvas.drawCircle(cx,h,r.coerceAtLeast(1f),auraPaint)
            }
        }
        auraPaint.shader=null
        if(motion && isAttachedToWindow && windowVisibility==VISIBLE) postInvalidateOnAnimation()
    }
    fun followChat() { activityExpanded=false; interacted=true; firstText=null; hasLiveReply=false }
    fun openMonitor() { activityExpanded=true; lastSnapshot?.let { render(it,lastActivity) } }
    fun render(s: AssistantSnapshot, agents: AssistantActivityState = lastActivity) {
        // The assistant window has its own lifecycle, separate from MainActivity.
        // Only microphone capture holds the display; release/cancel restores AOD.
        keepScreenOn = s.recording
        replyGrowth.update(if(s.working) s.text else "")
        approvals.visibility=if(!round && DeviceLink.inbox.value.any { DeviceAlerts.blocking(it) }) VISIBLE else GONE
        lastSnapshot=s; lastActivity=agents
        activityToggle.text="${agents.summary} ${if(activityExpanded) "▴" else "▾"}"
        activityToggle.contentDescription="${agents.summary}. ${if(activityExpanded) "Collapse" else "Show"} agent chats"
        activityToggle.setTextColor(if(agents.stale) muted else if(agents.chats.any { it.status=="needs_input" || it.status=="error" }) Color.rgb(234,191,165) else Color.rgb(177,190,222))
        activityToggle.visibility=VISIBLE
        activityScroll.visibility=if(activityExpanded) VISIBLE else GONE
        dock.visibility=if(round && (activityExpanded || s.choices.isNotEmpty())) GONE else VISIBLE
        status.visibility=if(round && activityExpanded) GONE else VISIBLE
        val signature="${s.chatId}|${agents.stale}|${agents.chats}"
        if(signature!=activitySignature) {
            activitySignature=signature; activityRows.removeAllViews()
            if(agents.chats.isEmpty()) activityRows.addView(label(if(agents.stale) "Reconnect to see agent status" else if(!agents.checked) "Checking agent status…" else "No active or recent replies",11f,muted))
            agents.chats.forEach { agent ->
                val selected=agent.id==s.chatId
                val indicator=when(agent.status) { "running" -> "●"; "needs_input" -> "!"; "unread" -> "•"; "completed" -> "✓"; "stopped" -> "■"; else -> "!" }
                activityRows.addView(label("${if(selected) "› " else ""}${agent.title}\n$indicator ${if(agents.stale) "Last seen · " else ""}${agent.label} · ${agent.provider}",if(round) 10f else 12f,
                    if(agent.status=="needs_input" || agent.status=="error") Color.rgb(234,191,165) else Color.rgb(212,219,234)).apply {
                    maxLines=2; ellipsize=android.text.TextUtils.TruncateAt.END
                    setPadding(dp(7),dp(3),dp(7),dp(3)); isClickable=true; isFocusable=true
                    contentDescription="${agent.title}. ${if(agents.stale) "Last known status" else "Status"}: ${agent.label}. ${agent.provider}. ${agent.detail}. Open chat"
                    background=background(Color.argb(if(selected) 34 else 16,180,199,255),10)
                    setOnClickListener { selectChat(agent.id) }
                },LinearLayout.LayoutParams(-1,dp(if(round) 42 else 46)).apply { topMargin=dp(2) })
            }
        }
        if (s.choices to s.selected != shownChoices) {
            shownChoices=s.choices to s.selected; routeOptions.removeAllViews()
            s.choices.forEach { choice ->
                val picked=choice.id==s.selected
                val name=if(choice.id.startsWith("__")) choice.title else "${choice.title} · ${choice.provider}"
                routeOptions.addView(label((if(picked) "✓ " else "")+name, if(round) 11f else 14f, if(picked) Color.WHITE else Color.rgb(212,215,224)).apply {
                    setPadding(dp(8),0,dp(8),0); maxLines=1; ellipsize=android.text.TextUtils.TruncateAt.END
                    contentDescription=if(picked) "$name, selected" else name
                    isClickable=true; isFocusable=true
                    background=background(Color.argb(if(picked) 46 else 16,if(picked) 180 else 255,if(picked) 199 else 255,255),12,if(picked) Color.argb(90,180,199,255) else 0)
                    setOnClickListener { if(choice.id==AssistantRoutePicker.SEARCH) toggleSearch(); choose(choice.id) }
                },LinearLayout.LayoutParams(-1,dp(if(round) 34 else 40)).apply { topMargin=dp(3) })
            }
        }
        val destination=s.choices.find { it.id==s.selected }
        routeSend.text=destination?.let { "Send to ${if(it.id==AssistantRoutePicker.NEW) it.title.replaceFirstChar { c -> c.lowercase() } else it.title}" } ?: "Send"
        routeSend.contentDescription=routeSend.text
        routeSend.visibility=if(destination==null || activityExpanded) GONE else VISIBLE
        if(s.choices.none { it.id==AssistantRoutePicker.SEARCH } && searchOpen) { searchOpen=false; setSearch("") }
        routeSearch.visibility=if(searchOpen && !activityExpanded) VISIBLE else GONE
        routeScroll.visibility=if(s.choices.isEmpty() || activityExpanded) GONE else VISIBLE
        if(round && s.choices.isNotEmpty()) activityToggle.visibility=GONE
        if(firstText==null) { firstText=s.text; hasLiveReply=false }
        chat.text=s.title; status.text=notice?.takeIf { android.os.SystemClock.uptimeMillis() < noticeUntil } ?: if(round && s.choices.isNotEmpty() && s.text.isNotBlank()) "“${s.text.take(55)}” · ${s.status}" else s.status
        status.setTextColor(if(s.needsAttention) Color.rgb(234,191,165) else muted)
        if(s.working && s.text.isNotBlank() && s.text!=firstText) hasLiveReply=true
        val show=(s.recording || interacted || s.needsAttention || hasLiveReply || s.working) && s.text.isNotBlank() && !(round && s.choices.isNotEmpty())
        reply.text=s.text
        replyScroll.visibility=if(show&&!activityExpanded) VISIBLE else GONE
        if(round && show && !activityExpanded) status.visibility=GONE
        modes.visibility=if(s.working&&!s.recording&&s.title!="New request"&&!activityExpanded) VISIBLE else GONE
        queue.alpha=if(s.mode=="queue") 1f else .4f; steer.alpha=if(s.mode=="steer") 1f else .4f
        orb.appearance=haloAppearance(); orb.appearance?.colors?.takeIf { it.size==3 }?.let { auraColors=it.toIntArray() }
        if(!motion) invalidate()
        orb.recording=s.recording; orb.speaking=s.speaking && !s.recording; orb.working=s.working; orb.level=s.level; orb.invalidate()
        sideSend?.contentDescription=if(s.recording) "Finish recording and send" else "Send message"
        orb.contentDescription=if(s.recording && s.title=="New request") "Listening. Tap to finish and review your words." else "Hold to talk, release to send"
    }
    private fun setSearch(value: String) { syncingSearch=true; routeSearch.setText(value); syncingSearch=false }
    fun fitInsets(insets: WindowInsets) {
        if(round) return
        val bars=insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
        val ime=insets.getInsets(WindowInsets.Type.ime())
        setPadding(bars.left + dp(12), bars.top, bars.right + dp(12), maxOf(bars.bottom, ime.bottom)+dp(18))
    }
    // Tap off the panel (on the home screen or app behind it) closes Ally, like Gemini/ChatGPT overlays.
    // Decided here rather than by a click listener so the panel's own children never see it.
    private var outsideDown = false
    override fun dispatchTouchEvent(e: MotionEvent): Boolean {
        if(!round) when(e.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                val r=Rect(); front.getHitRect(r)
                outsideDown=!r.contains(e.x.toInt(), e.y.toInt())
                if(outsideDown) return true
            }
            MotionEvent.ACTION_MOVE -> if(outsideDown) return true
            MotionEvent.ACTION_CANCEL -> if(outsideDown) { outsideDown=false; return true }
            MotionEvent.ACTION_UP -> if(outsideDown) { outsideDown=false; performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY); dismiss(); return true }
        }
        return super.dispatchTouchEvent(e)
    }
    fun panelBounds(): Rect = Rect().also { bounds ->
        val origin=IntArray(2); panel.getLocationInWindow(origin)
        bounds.set(origin[0],origin[1],origin[0]+panel.width,origin[1]+panel.height)
    }
    private var lastGlass = false
    fun glass(enabled: Boolean) {
        lastGlass=enabled
        val liquid=liquidGlass
        // Liquid glass theme: a lighter, see-through panel with a bright rim (from the Liquid Glass experiment).
        // Nothing blurs behind this panel (the host window must not frost the app), so even the glass
        // look stays dense enough that text never mixes with the app underneath.
        val top=if(liquid) 212 else if(enabled) 225 else 245; val bottom=if(liquid) 200 else if(enabled) 220 else 245
        fun surface() = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(
            Color.argb(top,36,38,48),Color.argb(bottom,18,20,27))).apply {
            cornerRadius=dp(if(liquid) 32 else 28).toFloat(); setStroke(dp(1),Color.argb(if(liquid) 85 else 35,255,255,255))
        }
        panel.background=surface()
        chiefPanel?.glass(liquid)
        dock.background=background(Color.argb(if(liquid) 26 else 13,255,255,255),24,Color.argb(if(liquid) 48 else 18,255,255,255))
    }
    private fun hideKeyboard(v: View) { context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.hideSoftInputFromWindow(v.windowToken,0) }
    /** Search only filters the destination list; the entry clears its query via choose(SEARCH). */
    private fun toggleSearch() {
        searchOpen=!searchOpen; setSearch("")
        routeSearch.visibility=if(searchOpen) VISIBLE else GONE
        if(searchOpen) { routeSearch.requestFocus(); context.getSystemService(android.view.inputmethod.InputMethodManager::class.java)?.showSoftInput(routeSearch,0) }
        else hideKeyboard(routeSearch)
    }
    val showingReply get() = replyScroll.visibility == VISIBLE && isShown && reply.text.isNotBlank()
    fun message(text: String) { status.text=text }
    private var notice: String? = null
    private var noticeUntil = 0L
    /** A status line that survives re-renders for a few seconds (e.g. why the Chief couldn't be reached). */
    fun notice(text: String, millis: Long = 5000) { notice=text; noticeUntil=android.os.SystemClock.uptimeMillis()+millis; status.text=text }
    fun expand(done: () -> Unit) {
        if(expanding) return; expanding=true
        if(!motion) { done(); return }
        auraAnim?.cancel(); auraAnim=ValueAnimator.ofFloat(auraIn,0f).apply { duration=200; addUpdateListener { auraIn=it.animatedValue as Float; invalidate() }; start() }
        front.animate().translationY(-dp(26).toFloat()).scaleX(1.03f).scaleY(1.03f).alpha(0f).setDuration(180).setInterpolator(PathInterpolator(.3f,0f,.8f,.15f)).withEndAction { done() }.start()
    }
    /** Switches between the Chief call panel and the classic chat panel (the fallback when the Chief can't connect). */
    fun chief(on: Boolean) {
        val panelOn=on && chiefPanel!=null
        if(panelOn==chiefMode) return
        chiefMode=panelOn
        if(panelOn) chiefPanel?.reset()
        panel.visibility=if(panelOn) GONE else VISIBLE
        voiceDock(false)
        front.alpha=1f; front.translationY=0f; front.scaleX=1f; front.scaleY=1f
        glass(lastGlass)
    }
    fun voiceDock(show: Boolean, focusText: Boolean = false) {
        val wasVisible = voiceDockVisible
        val chiefCard = chiefPanel
        chiefCard?.motion = motion
        // Composer → Live: the capsule collapses into the orb first, then the orb takes over in place.
        if (show && chiefMode && !wasVisible && motion && !morphed && chiefCard != null && chiefCard.isShown) {
            if (!chiefCard.morphing) chiefCard.morphToLive { morphed = true; voiceDock(true, focusText); morphed = false }
            return
        }
        if (!show) chiefCard?.cancelMotion()
        // Where the collapsed orb sits on screen right now (before the card goes away).
        val from = if (morphed && chiefCard != null) IntArray(2).also { chiefCard.pill.getLocationOnScreen(it); it[0] += chiefCard.pill.width / 2; it[1] += chiefCard.pill.height / 2 } else null
        voiceDockVisible = show && chiefMode
        chiefPanel?.visibility = if (chiefMode && !voiceDockVisible) VISIBLE else GONE
        chiefLiveDock?.visibility = if (voiceDockVisible) VISIBLE else GONE
        if (voiceDockVisible) {
            chiefPanel?.discardFocus()
            chiefLiveDock?.apply {
                bringToFront()
                animate().cancel(); alpha = 1f; translationX = 0f; translationY = 0f
                if (from != null) {
                    // Start exactly where the morph left the orb, then glide to its resting spot.
                    alpha = 0f
                    viewTreeObserver.addOnPreDrawListener(object : android.view.ViewTreeObserver.OnPreDrawListener {
                        override fun onPreDraw(): Boolean {
                            viewTreeObserver.removeOnPreDrawListener(this)
                            val at = IntArray(2); getLocationOnScreen(at)
                            translationX = (from[0] - (at[0] + width / 2)).toFloat()
                            translationY = (from[1] - (at[1] + height / 2)).toFloat()
                            alpha = 1f
                            animate().translationX(0f).translationY(0f).setDuration(350L)
                                .setInterpolator(PathInterpolator(.2f, 0f, 0f, 1f)).start()
                            return true
                        }
                    })
                }
            }
        }
        if (wasVisible && !voiceDockVisible && chiefMode && motion) chiefPanel?.appear()
        if (focusText) chiefPanel?.focusText()
    }

    fun renderChief(s: ChiefSession) {
        val chief=chiefPanel ?: return
        keepScreenOn=s.status=="live"
        chief.motion = motion
        val look = haloAppearance()
        chief.render(s, look)
        val palette = allyPalette(look?.colors)
        chiefLiveDock?.palette(palette)
        chiefLiveDock?.look(look)
        chiefLiveDock?.render(s.status == "live", s.muted, s.speaking, s.level, !motion)
    }
    fun pause() {
        chiefPanel?.backdrop(null)
        chiefLiveDock?.animate()?.cancel()
        squeeze.clear(); squeeze.shownAt=0L; keepScreenOn=false; panel.animate().cancel(); chiefPanel?.animate()?.cancel(); chiefPanel?.cancelMotion(); chiefPanel?.orb?.active=false; auraAnim?.cancel(); orb.active=false; hold.abort()
    }
    private companion object {
        /** Three soft lights drifting along the bottom edge; they rise with the voice level. */
        const val AURA = """
            uniform float2 size;
            uniform float time;
            uniform float level;
            uniform float reveal;
            layout(color) uniform half4 c0;
            layout(color) uniform half4 c1;
            layout(color) uniform half4 c2;
            half4 main(float2 p) {
                float2 uv=p/size;
                float d=1.-uv.y;
                float x=uv.x;
                float w0=exp(-pow((x-(.18+.10*sin(time*.55)))*2.4,2.));
                float w1=exp(-pow((x-(.52+.12*sin(time*.42+2.1)))*2.2,2.));
                float w2=exp(-pow((x-(.84+.09*sin(time*.63+4.2)))*2.4,2.));
                float rise=(.30+.35*level)*reveal;
                float h=exp(-d/max(rise,.02))*(.75+.25*sin(time*1.3+x*6.));
                half3 col=(c0.rgb*w0+c1.rgb*w1+c2.rgb*w2)/max(w0+w1+w2,.001);
                float a=clamp(h*(.8+.2*level)*reveal,0.,1.);
                return half4(col*a,a);
            }
        """
    }
}

internal class SheetIcon(context: Context, private val close: Boolean) : View(context) {
    private val p=Paint(Paint.ANTI_ALIAS_FLAG).apply { color=Color.rgb(162,166,178); strokeWidth=resources.displayMetrics.density*1.5f; style=Paint.Style.STROKE; strokeCap=Paint.Cap.ROUND }
    init { isClickable=true; isFocusable=true }
    override fun onDraw(c: Canvas) {
        val x=width/2f; val y=height/2f; val r=resources.displayMetrics.density*4.5f
        if(close) { c.drawLine(x-r,y-r,x+r,y+r,p); c.drawLine(x+r,y-r,x-r,y+r,p) }
        else { c.drawLine(x-r,y+r,x+r,y-r,p); c.drawLine(x-r*.4f,y-r,x+r,y-r,p); c.drawLine(x+r,y-r,x+r,y+r*.4f,p) }
    }
}
internal class SendIcon(context: Context) : View(context) {
    private val p=Paint(Paint.ANTI_ALIAS_FLAG).apply { color=Color.rgb(206,209,220); strokeWidth=resources.displayMetrics.density*1.7f; style=Paint.Style.STROKE; strokeCap=Paint.Cap.ROUND; strokeJoin=Paint.Join.ROUND }
    init { isClickable=true; isFocusable=true }
    override fun onDraw(c: Canvas) { val x=width/2f; val y=height/2f; val r=resources.displayMetrics.density*5; c.drawLine(x,y+r,x,y-r,p); c.drawLine(x-r,y,x,y-r,p); c.drawLine(x+r,y,x,y-r,p) }
}

/** AGSL port of Orbit/Ally's energy shader; no static bevel or bitmap orb.
 * Below API33, animated moving gradients preserve the same soft palette. */
internal class FluidAssistantOrb(context: Context) : View(context) {
    var active=false; var recording=false; var speaking=false; var working=false; var level=0f
    var appearance: AssistantHaloAppearance? = null
    private var eased=0f
    private val paint=Paint(Paint.ANTI_ALIAS_FLAG)
    private val origin=SystemClock.uptimeMillis()
    private val shader=if(Build.VERSION.SDK_INT>=33) RuntimeShader(SHADER) else null
    /** Drives the orb from a Live call's state. */
    fun live(look: AssistantHaloAppearance?, live: Boolean, muted: Boolean, speaking: Boolean, level: Float, reduced: Boolean) {
        appearance = look; active = !reduced
        recording = live && !muted && !speaking; this.speaking = speaking; working = !live; this.level = level
        alpha = if (muted) .45f else 1f; invalidate()
    }
    fun pressed(value: Boolean) { animate().scaleX(if(value) 1.09f else 1f).scaleY(if(value) 1.09f else 1f).setDuration(if(ValueAnimator.areAnimatorsEnabled()) 180 else 0).start() }
    override fun onDraw(c: Canvas) {
        super.onDraw(c)
        // RMS values for quiet speech are small. Give the halo visible attack
        // and a softer release; all motion still follows actual microphone PCM.
        val target=if(recording || speaking) (kotlin.math.sqrt(level.coerceIn(0f,1f))*2.2f).coerceAtMost(1f) else 0f
        eased+=(target-eased)*(if(target>eased) .4f else .12f)
        val t=if(active) (SystemClock.uptimeMillis()-origin)/1000f else 1.8f
        val theme=appearance?.takeIf { it.colors.size==3 }
        if(theme!=null) {
            drawPhoneHalo(c, theme, t)
        } else if(Build.VERSION.SDK_INT>=33&&shader!=null) {
            shader.setFloatUniform("resolution",width.toFloat(),height.toFloat()); shader.setFloatUniform("time",t)
            shader.setFloatUniform("speed",if(recording) 1.25f else if(working) 1.55f else .55f); shader.setFloatUniform("amplitude",eased)
            paint.shader=shader; c.drawRect(0f,0f,width.toFloat(),height.toFloat(),paint)
        } else {
            val x=width/2f; val y=height/2f; val r=min(x,y)*(.70f+eased*.22f)
            paint.shader=RadialGradient(x+sin(t*.7f)*r*.2f,y+cos(t*.5f)*r*.2f,r,intArrayOf(Color.rgb(206,199,255),Color.rgb(108,147,230),Color.TRANSPARENT),floatArrayOf(0f,.3f,1f),Shader.TileMode.CLAMP)
            c.drawCircle(x,y,r,paint)
        }
        if(active&&isAttachedToWindow&&windowVisibility==VISIBLE) postInvalidateDelayed(if(resources.configuration.isScreenRound) 33 else 16)
    }
    /** Same style names, palette order and geometry as the main phone halo. */
    private fun drawPhoneHalo(c: Canvas, theme: AssistantHaloAppearance, t: Float) {
        val x=width/2f; val y=height/2f
        val phase=if(active) t*(if(speaking) 2.99f else 1.40f) else .61f
        val r=min(width,height)*(if(recording || speaking) .36f+eased*.12f else .47f)
        val dx=cos(phase)*r*.2f; val dy=sin(phase)*r*.18f
        val colors=theme.colors
        fun alpha(color: Int, value: Float)=Color.argb((value.coerceIn(0f,1f)*255).toInt(),Color.red(color),Color.green(color),Color.blue(color))
        fun glow(cx: Float, cy: Float, radius: Float, color: Int, strength: Float) {
            paint.style=Paint.Style.FILL
            paint.shader=RadialGradient(cx,cy,radius,intArrayOf(alpha(color,strength),alpha(color,strength*.35f),Color.TRANSPARENT),floatArrayOf(0f,.35f,1f),Shader.TileMode.CLAMP)
            c.drawCircle(cx,cy,radius,paint); paint.shader=null
        }
        when(theme.style) {
            "SIRI" -> {
                glow(x,y,r,colors[0],.65f)
                val ring=Path()
                for(i in 0..100) {
                    val a=i*Math.PI*2/100; val radius=r*(.65+.12*sin(a*3+phase))
                    val px=x+(cos(a)*radius).toFloat(); val py=y+(sin(a)*radius).toFloat()
                    if(i==0)ring.moveTo(px,py)else ring.lineTo(px,py)
                }
                ring.close();paint.shader=SweepGradient(x,y,(colors+colors[0]).toIntArray(),null);paint.style=Paint.Style.STROKE;paint.strokeWidth=r*.12f;c.drawPath(ring,paint);paint.shader=null;paint.style=Paint.Style.FILL
                paint.color=alpha(colors[2],.7f);c.drawCircle(x-dx,y-dy,r*.13f,paint)
            }
            "CLOUD" -> {
                glow(x,y,r,colors[1],.4f)
                colors.forEachIndexed { index,color ->
                    val wave=Path()
                    for(i in 0..60) {
                        val u=i/60f; val px=x+(u*2-1)*r*.85f
                        val py=y+(sin(u*Math.PI*2+phase+index*1.7)*sin(u*Math.PI)*r*.38).toFloat()
                        if(i==0)wave.moveTo(px,py)else wave.lineTo(px,py)
                    }
                    paint.style=Paint.Style.STROKE;paint.strokeCap=Paint.Cap.ROUND
                    paint.color=alpha(color,.18f);paint.strokeWidth=r*.32f;c.drawPath(wave,paint)
                    paint.color=alpha(color,.9f);paint.strokeWidth=r*.07f;c.drawPath(wave,paint)
                };paint.style=Paint.Style.FILL
            }
            "PIXEL" -> {
                val cell=r*.23f
                listOf("0011100","0111110","1111111","1111111","1111111","0111110","0011100").forEachIndexed { row,line -> line.forEachIndexed { col,value ->
                    if(value=='1') {paint.color=colors[(row/3).coerceAtMost(2)];val left=x+(col-3.5f)*cell;val top=y+(row-3.5f)*cell;c.drawRect(left,top,left+cell*.87f,top+cell*.87f,paint)}
                } }
            }
            else -> { glow(x+dx,y+dy,r,colors[1],.6f);glow(x-dx,y-dy,r*.8f,colors[0],.95f);glow(x-r*.15f,y-r*.2f,r*.55f,colors[2],.95f) }
        }
        paint.shader=null;paint.style=Paint.Style.FILL
    }
    companion object { const val SHADER = """
        uniform float2 resolution;
        uniform float time;
        uniform float speed;
        uniform float amplitude;
        half4 main(float2 point) {
            float2 uv=(point-.5*resolution)/resolution.y;
            float r=length(uv)/(1.+amplitude*.18);
            float wave=mix(.48,1.,sin(r*2.-time*speed)*.5+.5);
            float glow=(1.-smoothstep(.2,.46,r))*wave*1.75;
            float t1=sin(time*.8+r*6.)*.5+.5;
            float t2=sin(time*.5+r*3.)*.5+.5;
            float3 color=mix(mix(float3(.39,.55,1.),float3(.70,.59,1.),t1),float3(.82,.90,1.),t2)*glow;
            color+=.15*(1.-smoothstep(.3,.55,r))*float3(.6,.7,1.);
            float alpha=clamp((1.-smoothstep(.22,.48,r))*glow,0.,1.);
            return half4(half3(clamp(color,0.,1.)*alpha),half(alpha));
        }
    """ }
}
