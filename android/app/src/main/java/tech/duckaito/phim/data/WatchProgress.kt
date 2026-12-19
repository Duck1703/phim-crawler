package tech.duckaito.phim.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/**
 * Một mốc xem dở. `key` là URL trang xem của đúng tập đang xem (mỗi tập một
 * trang riêng trên 500phim), `movieUrl` là URL trang phim lúc mở từ danh mục
 * để gom nhiều tập của cùng một phim thành một thẻ "Xem tiếp".
 */
data class WatchEntry(
    val key: String,
    val movieUrl: String,
    val server: String = "",
    val title: String = "",
    val poster: String = "",
    val year: String = "",
    val quality: String = "",
    val lang: String = "",
    val episodeLabel: String = "",
    val positionMs: Long = 0L,
    val durationMs: Long = 0L,
    val updatedAt: Long = 0L,
) {
    val progress: Float
        get() = if (durationMs > 0L) (positionMs.toFloat() / durationMs).coerceIn(0f, 1f) else 0f

    val remainingMs: Long
        get() = (durationMs - positionMs).coerceAtLeast(0L)

    fun toMovie(): Movie = Movie(
        title = title,
        url = movieUrl,
        poster = poster,
        year = year,
        quality = quality,
        episode = episodeLabel.ifBlank { null },
        lang = lang,
    )
}

/** Lưu tiến độ xem dở trong SharedPreferences để không mất khi tắt app. */
class WatchProgress(context: Context) {
    private val prefs = context.getSharedPreferences("phim", Context.MODE_PRIVATE)

    fun save(entry: WatchEntry) {
        synchronized(this) {
            val list = read().filterNot { it.key == entry.key }.toMutableList()
            list.add(0, entry)
            val trimmed = list.sortedByDescending { it.updatedAt }.take(MAX_ENTRIES)
            write(trimmed)
        }
    }

    fun get(key: String): WatchEntry? = synchronized(this) {
        if (key.isBlank()) return@synchronized null
        read().firstOrNull { it.key == key }
    }

    fun latestForMovie(movieUrl: String): WatchEntry? = synchronized(this) {
        val target = normalize(movieUrl)
        if (target.isBlank()) return@synchronized null
        read()
            .filter { normalize(it.movieUrl) == target }
            .maxByOrNull { it.updatedAt }
    }

    /** Mỗi phim chỉ lấy tập xem gần nhất, mới xem trước. */
    fun recent(limit: Int = 20): List<WatchEntry> = synchronized(this) {
        read()
            .sortedByDescending { it.updatedAt }
            .distinctBy { normalize(it.movieUrl) }
            .take(limit)
    }

    fun remove(key: String) {
        synchronized(this) {
            val list = read()
            val kept = list.filterNot { it.key == key }
            if (kept.size != list.size) write(kept)
        }
    }

    private fun read(): List<WatchEntry> {
        val raw = prefs.getString(KEY_PROGRESS, null) ?: return emptyList()
        if (raw.isBlank()) return emptyList()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).mapNotNull { i ->
                val item = array.optJSONObject(i) ?: return@mapNotNull null
                val key = item.optString("key")
                val movieUrl = item.optString("movieUrl").ifBlank { key }
                if (key.isBlank()) return@mapNotNull null
                WatchEntry(
                    key = key,
                    movieUrl = movieUrl,
                    server = item.optString("server"),
                    title = item.optString("title"),
                    poster = item.optString("poster"),
                    year = item.optString("year"),
                    quality = item.optString("quality"),
                    lang = item.optString("lang"),
                    episodeLabel = item.optString("episodeLabel"),
                    positionMs = item.optLong("positionMs", 0L),
                    durationMs = item.optLong("durationMs", 0L),
                    updatedAt = item.optLong("updatedAt", 0L),
                )
            }
        }.getOrDefault(emptyList())
    }

    private fun write(entries: List<WatchEntry>) {
        val array = JSONArray()
        entries.forEach { entry ->
            array.put(
                JSONObject()
                    .put("key", entry.key)
                    .put("movieUrl", entry.movieUrl)
                    .put("server", entry.server)
                    .put("title", entry.title)
                    .put("poster", entry.poster)
                    .put("year", entry.year)
                    .put("quality", entry.quality)
                    .put("lang", entry.lang)
                    .put("episodeLabel", entry.episodeLabel)
                    .put("positionMs", entry.positionMs)
                    .put("durationMs", entry.durationMs)
                    .put("updatedAt", entry.updatedAt)
            )
        }
        prefs.edit().putString(KEY_PROGRESS, array.toString()).apply()
    }

    private fun normalize(url: String): String = url.trim().trimEnd('/')

    private companion object {
        const val KEY_PROGRESS = "watch_progress"
        const val MAX_ENTRIES = 60
    }
}

/** "còn 12 phút" / "còn 1 giờ 5 phút" cho thẻ Xem tiếp. */
fun remainingLabel(ms: Long): String {
    val totalSec = (ms / 1000L).coerceAtLeast(0L)
    val minutes = totalSec / 60L
    return when {
        minutes >= 60L -> {
            val hours = minutes / 60L
            val mins = minutes % 60L
            if (mins > 0L) "$hours giờ $mins phút" else "$hours giờ"
        }
        minutes >= 1L -> "$minutes phút"
        totalSec > 0L -> "$totalSec giây"
        else -> "sắp hết"
    }
}
