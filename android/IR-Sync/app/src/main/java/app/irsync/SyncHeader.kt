package app.irsync

import android.content.Context
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.graphics.drawable.StateListDrawable
import android.view.View
import android.widget.ImageButton

internal fun Context.px(n: Int) = (n * resources.displayMetrics.density + .5f).toInt()

internal fun Context.rounded(fill: Int, radius: Int) = GradientDrawable().apply {
    setColor(fill)
    cornerRadius = px(radius).toFloat()
}

internal fun Context.iconButton(icon: Int, label: String, ink: Int, fill: Int, click: () -> Unit) =
    ImageButton(this).apply {
        setImageResource(icon)
        contentDescription = label
        setColorFilter(ink)
        setPadding(px(11),px(11),px(11),px(11))
        scaleType = android.widget.ImageView.ScaleType.FIT_CENTER
        background = RippleDrawable(android.content.res.ColorStateList.valueOf(0x285e71bb),
            rounded(fill, 24), rounded(Color.WHITE, 24))
        setOnClickListener { click() }
    }

internal class SyncHeader(context: Context, private val dark: Boolean) : android.widget.LinearLayout(context) {
    private val wash = Paint(Paint.ANTI_ALIAS_FLAG)
    private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if(dark) 0x30ffffff else 0x9bffffff.toInt()
        strokeWidth = resources.displayMetrics.density
        style = Paint.Style.STROKE
    }
    private val arc = Path()
    private val radius = context.px(22).toFloat()
    init { orientation = VERTICAL; setWillNotDraw(false) }
    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        if (w<=0 || h<=0) return
        val colors = if(dark) intArrayOf(0xff343552.toInt(),0xff263553.toInt(),0xff393461.toInt())
            else intArrayOf(0xffffeedd.toInt(),0xffdbeaff.toInt(),0xffe6ddff.toInt())
        wash.shader = LinearGradient(0f,0f,w.toFloat(),h.toFloat(),colors,null,Shader.TileMode.CLAMP)
        arc.reset()
        arc.moveTo(w*.61f,h.toFloat())
        arc.cubicTo(w*.78f,h*.86f,w*.86f,h*.25f,w.toFloat(),h*.21f)
    }
    override fun onDraw(c: Canvas) {
        c.drawRoundRect(0f,0f,width.toFloat(),height.toFloat(),radius,radius,wash)
        c.drawPath(arc,rim)
    }
}
