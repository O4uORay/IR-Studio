package app.irsync

import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

internal fun words(zh: String, en: String): String =
    if (Locale.getDefault().language == "zh") zh else en

// TextureView accounts for sensor orientation before its content is stretched
// to the view. Undo the stretch, then compensate only the display rotation.
internal data class ScanFit(
    val scaleX: Float, val scaleY: Float, val rotate: Float,
    val cropSide: Int, val finder: Float
) {
    companion object {
        fun side(w: Int, h: Int) = min(w * .74f, h * .54f)
        fun calculate(w: Int, h: Int, bw: Int, bh: Int, sensor: Int, display: Int): ScanFit {
            val naturalW = if (sensor % 180 == 0) bw else bh
            val naturalH = if (sensor % 180 == 0) bh else bw
            val rotated = display % 180 != 0
            val ratio = max(w.toFloat() / if (rotated) naturalH else naturalW,
                h.toFloat() / if (rotated) naturalW else naturalH)
            val edge = side(w, h)
            return ScanFit(naturalW * ratio / w, naturalH * ratio / h, -display.toFloat(),
                (edge / ratio).roundToInt().coerceIn(1, min(bw,bh)), edge)
        }
    }
}

internal fun filterAlbums(rows: List<Album>, query: String): List<Album> {
    val q = query.trim()
    return if (q.isEmpty()) rows else rows.filter {
        it.name.contains(q, ignoreCase = true) || it.path.contains(q, ignoreCase = true)
    }
}

internal fun toggleVisible(chosen: MutableSet<String>, rows: List<Album>) {
    val clear = rows.all { it.path in chosen }
    for (row in rows) if (clear) chosen.remove(row.path) else chosen.add(row.path)
}
