package app.irsync

// Keep the exact selection across album navigation and rescans. A newly
// captured file in a previously selected folder is never silently included.
internal class MediaSelection {
    private val items = LinkedHashSet<Fingerprint>()
    private val counts = mutableMapOf<String,Int>()
    var bytes = 0L
        private set
    val size get() = items.size
    val albumCount get() = counts.size
    operator fun contains(f: Fingerprint) = f in items
    fun count(path: String) = counts[path] ?: 0
    fun full(album: Album) = album.files.isNotEmpty() && count(album.path) == album.files.size

    fun set(file: Fingerprint, value: Boolean) {
        if (!(if (value) items.add(file) else items.remove(file))) return
        val folder = file.relativePath.substringBeforeLast('/')
        val delta = if (value) 1 else -1
        val n = count(folder) + delta
        if (n == 0) counts.remove(folder) else counts[folder] = n
        bytes += delta * file.size
    }

    fun toggle(album: Album) = toggle(listOf(album))
    fun toggle(rows: List<Album>) {
        val select = !rows.all(::full)
        for (row in rows) for (file in row.files) set(file.fingerprint,select)
    }

    fun clear() { items.clear(); counts.clear(); bytes = 0 }
    fun retain(albums: List<Album>) {
        if (items.isEmpty()) return
        val existing = albums.asSequence().flatMap { it.files.asSequence() }
            .map { it.fingerprint }.filter { it in items }.toHashSet()
        items.filterNot { it in existing }.forEach { set(it,false) }
    }
    fun files(albums: List<Album>): List<LocalMedia> = albums.asSequence()
        .filter { count(it.path)>0 }.flatMap { it.files.asSequence() }
        .filter { it.fingerprint in items }.toList()
}
