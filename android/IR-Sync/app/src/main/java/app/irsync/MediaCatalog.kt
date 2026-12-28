package app.irsync

import android.content.ContentResolver
import android.content.ContentUris
import android.database.Cursor
import android.net.Uri
import android.os.CancellationSignal
import android.provider.MediaStore
import java.util.Locale

data class LocalMedia(val uri: Uri, val fingerprint: Fingerprint)
data class Album(val path: String, val name: String, val files: List<LocalMedia>) {
    val cover = files.maxByOrNull { it.fingerprint.mtime }
    val bytes: Long = files.sumOf { it.fingerprint.size }
}
data class Catalog(val albums: List<Album>, val omitted: Int)

object MediaCatalog {
    private val roots = setOf("dcim", "pictures", "movies", "download")
    private val extensions = setOf("jpg", "jpeg", "png", "webp", "gif", "bmp", "tif", "tiff", "heic", "heif",
        "avif", "mp4", "mov", "m4v", "3gp", "webm", "mkv", "avi")
    private const val minTime = 631152000000L
    private const val maxBytes = 64L * 1024 * 1024 * 1024

    fun read(resolver: ContentResolver, signal: CancellationSignal): Catalog {
        val grouped = HashMap<String, MutableList<LocalMedia>>()
        val names = HashMap<String, String>()
        val identities = HashSet<Fingerprint>()
        val latest = System.currentTimeMillis() + 86_400_000L
        var omitted = 0
        val usable = arrayOf(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, MediaStore.Video.Media.EXTERNAL_CONTENT_URI)
        val projection = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.RELATIVE_PATH, MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.BUCKET_DISPLAY_NAME)
        for (base in usable) {
            signal.throwIfCanceled()
            val rows = try { resolver.query(base, projection, null, null, null, signal) } catch (_: SecurityException) { null }
            rows?.use {
                while (it.moveToNext()) {
                    signal.throwIfCanceled()
                    val id = it.getLong(0)
                    val name = it.safeText(1)
                    val folder = it.safeText(2).trimEnd('/')
                    val bytes = it.getLong(3)
                    val seconds = it.getLong(4)
                    val mtime = if (seconds in 1..(latest / 1000)) seconds * 1000 else 0L
                    val path = "$folder/$name"
                    if (name.isEmpty() || '/' in name || bytes !in 1..maxBytes || mtime !in minTime..latest || !validPath(path)) {
                        omitted++
                        continue
                    }
                    val fingerprint = Fingerprint(path, bytes, mtime)
                    if (identities.add(fingerprint)) {
                        grouped.getOrPut(folder) { ArrayList() }.add(LocalMedia(ContentUris.withAppendedId(base, id), fingerprint))
                        names.putIfAbsent(folder, it.safeText(5).ifBlank { folder.substringAfterLast('/') })
                    }
                }
            }
        }
        val albums = grouped.map { (path, files) -> Album(path, names.getValue(path), files) }
            .sortedWith(compareBy<Album> { it.name.lowercase(Locale.getDefault()) }.thenBy { it.path })
        return Catalog(albums, omitted)
    }

    private fun Cursor.safeText(index: Int): String = if (isNull(index)) "" else getString(index)

    private fun validPath(path: String): Boolean {
        if (path.length > 560 || path.any { it == '\\' || it.isISOControl() }) return false
        val parts = path.split('/')
        return parts.size > 1 && parts.first().lowercase(Locale.ROOT) in roots &&
            parts.none { it.isEmpty() || it.startsWith('.') || it.equals("cache", ignoreCase = true) } &&
            parts.last().substringAfterLast('.', "").lowercase(Locale.ROOT) in extensions
    }
}
