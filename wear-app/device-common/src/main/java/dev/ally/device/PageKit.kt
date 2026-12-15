package dev.ally.device

import android.app.Activity
import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.text.TextUtils
import android.view.Gravity
import android.view.ViewGroup
import android.widget.*

/**
 * One look for the small View-based pages (pairing, viewer, media, acoustic, share):
 * the same flat dark background, back + centred title, quiet body text, rounded cards and pill buttons as
 * the Compose screens. Styling only; each page keeps its own logic and safety checks.
 */
object PageKit {
    val bg = Color.rgb(20, 20, 21)
    val surface = Color.rgb(31, 31, 33)
    val line = Color.argb(28, 255, 255, 255)
    val ink = Color.rgb(236, 236, 236)
    val muted = Color.rgb(154, 154, 158)
    val warm = Color.rgb(255, 190, 120)

    private fun Context.dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private fun rounded(fill: Int, radius: Float, stroke: Int? = null, ctx: Context) = GradientDrawable().apply {
        setColor(fill); cornerRadius = radius * ctx.resources.displayMetrics.density
        if (stroke != null) setStroke(ctx.dp(1), stroke)
    }

    /** Sets the activity's content to a scrolling page and returns the column to add to. */
    fun page(activity: Activity, title: String, back: Boolean = true): LinearLayout {
        val ctx = activity
        val column = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL; setPadding(ctx.dp(18), ctx.dp(4), ctx.dp(18), ctx.dp(32)) }
        val header = FrameLayout(ctx).apply { minimumHeight = ctx.dp(56) }
        if (back) header.addView(TextView(ctx).apply {
            text = "‹"; textSize = 30f; setTextColor(ink); gravity = Gravity.CENTER; contentDescription = "Back"
            setOnClickListener { activity.finish() }
        }, FrameLayout.LayoutParams(ctx.dp(48), ctx.dp(56), Gravity.START or Gravity.CENTER_VERTICAL))
        header.addView(TextView(ctx).apply {
            text = title; textSize = 17f; setTextColor(ink); gravity = Gravity.CENTER; maxLines = 1; ellipsize = TextUtils.TruncateAt.END
        }, FrameLayout.LayoutParams(-2, -2, Gravity.CENTER))
        val outer = LinearLayout(ctx).apply { orientation = LinearLayout.VERTICAL; setBackgroundColor(bg); fitsSystemWindows = true }
        outer.addView(header, LinearLayout.LayoutParams(-1, -2))
        outer.addView(ScrollView(ctx).apply { addView(column) }, LinearLayout.LayoutParams(-1, 0, 1f))
        activity.setContentView(outer)
        activity.window.statusBarColor = bg; activity.window.navigationBarColor = bg
        return column
    }

    fun heading(ctx: Context, text: String) = TextView(ctx).apply {
        this.text = text; textSize = 22f; setTextColor(ink); setPadding(0, ctx.dp(8), 0, ctx.dp(6))
    }

    fun body(ctx: Context, text: String) = TextView(ctx).apply {
        this.text = text; textSize = 14f; setTextColor(muted); setLineSpacing(0f, 1.25f); setPadding(0, ctx.dp(6), 0, ctx.dp(6))
    }

    fun section(ctx: Context, text: String) = TextView(ctx).apply {
        this.text = text; textSize = 13f; setTextColor(muted); setPadding(ctx.dp(4), ctx.dp(18), 0, ctx.dp(8))
    }

    /** A status line in a soft rounded note. */
    fun note(ctx: Context, text: String = "") = TextView(ctx).apply {
        this.text = text; textSize = 13f; setTextColor(ink); setLineSpacing(0f, 1.2f)
        background = rounded(surface, 14f, null, ctx); setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = ctx.dp(8); bottomMargin = ctx.dp(8) }
    }

    fun card(ctx: Context) = LinearLayout(ctx).apply {
        orientation = LinearLayout.VERTICAL; background = rounded(surface, 18f, null, ctx)
        setPadding(ctx.dp(16), ctx.dp(8), ctx.dp(16), ctx.dp(8))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = ctx.dp(6); bottomMargin = ctx.dp(6) }
    }

    /** Pill button: primary is white on dark, the rest are quiet outlined pills. */
    fun button(ctx: Context, text: String, primary: Boolean = false, onClick: () -> Unit) = Button(ctx).apply {
        this.text = text; isAllCaps = false; textSize = 15f; stateListAnimator = null; minHeight = ctx.dp(48); minimumHeight = ctx.dp(48)
        setTextColor(ColorStateList(arrayOf(intArrayOf(-android.R.attr.state_enabled), intArrayOf()),
            intArrayOf(muted, if (primary) bg else ink)))
        background = if (primary) rounded(ink, 24f, null, ctx) else rounded(Color.TRANSPARENT, 24f, line, ctx)
        typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
        setOnClickListener { onClick() }
        layoutParams = LinearLayout.LayoutParams(-1, ctx.dp(48)).apply { topMargin = ctx.dp(6); bottomMargin = ctx.dp(4) }
    }

    fun field(ctx: Context, hint: String) = EditText(ctx).apply {
        this.hint = hint; textSize = 15f; setTextColor(ink); setHintTextColor(muted); setSingleLine()
        background = rounded(surface, 14f, line, ctx); setPadding(ctx.dp(14), ctx.dp(12), ctx.dp(14), ctx.dp(12))
        layoutParams = LinearLayout.LayoutParams(-1, -2).apply { topMargin = ctx.dp(6); bottomMargin = ctx.dp(6) }
    }

    fun switch(ctx: Context, text: String) = Switch(ctx).apply {
        this.text = text; textSize = 15f; setTextColor(ink); setPadding(ctx.dp(4), ctx.dp(12), 0, ctx.dp(12))
        thumbTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(bg, muted))
        trackTintList = ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked), intArrayOf()), intArrayOf(ink, surface))
        layoutParams = LinearLayout.LayoutParams(-1, -2)
    }

    fun gap(ctx: Context, dp: Int) = Space(ctx).apply { layoutParams = ViewGroup.LayoutParams(1, ctx.dp(dp)) }
}
