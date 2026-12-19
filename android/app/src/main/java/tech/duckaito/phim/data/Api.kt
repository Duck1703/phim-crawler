package tech.duckaito.phim.data

import android.content.Context
import android.content.SharedPreferences
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import tech.duckaito.phim.BuildConfig
import java.io.File
import java.io.IOException
import java.net.URLEncoder
import java.util.UUID
import java.util.concurrent.TimeUnit

data class Movie(
    val title: String = "",
    val alias: String = "",
    val url: String = "",
    val poster: String = "",
    val year: String = "",
    val quality: String = "",
    val episode: String? = null,
    val lang: String = "",
) {
    val meta: String
        get() = listOf(year, quality, lang, episode.orEmpty())
            .filter { it.isNotBlank() && it != "null" }
            .joinToString(" · ")
}

data class Shelf(
    val id: String,
    val label: String,
    val type: String,
    val genre: String,
    val region: String,
    val year: String,
    val items: List<Movie>,
)

data class PageData(val items: List<Movie>, val hasMore: Boolean, val page: Int)

data class Episode(val label: String, val url: String, val active: Boolean)

data class Version(
    val label: String,
    val lang: String = "",
    val quality: String = "",
    val episodes: List<Episode> = emptyList(),
)

data class Stream(
    val url: String,
    val kind: String,
    val quality: String,
    val lang: String,
    val label: String,
    val source: String = "",
    val subbed: Boolean = false,
    val dubbed: Boolean = false,
    val blocked: Boolean = false,
) {
    val isEmbed: Boolean get() = kind.equals("embed", ignoreCase = true)
}

data class Mask(val start: Double, val end: Double)

data class Best(
    val referer: String,
    val stream: Stream?,
    val episodes: List<Episode>,
    val alternatives: List<Stream>,
    val versions: List<Version> = emptyList(),
    val masks: List<Mask> = emptyList(),
)

data class TvPair(
    val token: String,
    val url: String,
    val expiresAt: Long,
    val phoneConnected: Boolean,
)

data class TvCommand(
    val type: String,
    val url: String,
    val title: String,
    val poster: String,
    val year: String,
    val quality: String,
    val lang: String,
    val episode: String,
    val server: String = "",
)

class ApiException(val code: Int, message: String) : IOException(message)

/**
 * One HTTP client for the whole app: the session cookie lives in prefs, so the
 * player's requests carry the same login as the JSON calls.
 *
 * Kết quả JSON được cache trong RAM (và riêng trang chủ ghi thêm ra đĩa) để
 * quay lại màn hình cũ / mở lại app không phải chờ server crawl lại.
 */
class Api(private val context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("phim", Context.MODE_PRIVATE)

    /** Chỉ đổi tạm trong phiên (qua intent `--es server`); mặc định luôn là VPS. */
    private var serverOverride: String? = null

    var baseUrl: String
        get() = serverOverride ?: BuildConfig.DEFAULT_SERVER
        set(value) {
            serverOverride = normalize(value)
        }

    val hasSession: Boolean
        get() = !prefs.getString("cookies", "").isNullOrBlank()

    /** Mã thiết bị ổn định của TV, dùng để xin lại đúng mã QR sau khi server khởi động lại. */
    val tvId: String
        get() {
            prefs.getString("tv_id", "")?.takeIf { it.isNotBlank() }?.let { return it }
            val value = UUID.randomUUID().toString()
            prefs.edit().putString("tv_id", value).commit()
            return value
        }

    /** Fired on the main thread when the server rejects the session. */
    var onUnauthorized: (() -> Unit)? = null

    fun forget() {
        prefs.edit().remove("cookies").commit()
    }

    private data class CacheEntry<T>(val value: T, val at: Long)

    private val cacheLock = Any()
    private var homeMem: CacheEntry<List<Shelf>>? = null
    private val listMem = LinkedHashMap<String, CacheEntry<PageData>>()
    private val searchMem = LinkedHashMap<String, CacheEntry<List<Movie>>>()
    private val bestCache = LinkedHashMap<String, CacheEntry<Best>>()

    private val homeFile: File get() = File(context.filesDir, "home.json")

    val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .cookieJar(PrefsCookieJar(prefs))
            .connectTimeout(15, TimeUnit.SECONDS)
            // /api/tv/events giữ kết nối tối đa 20 giây (long-poll) rồi mới trả lời.
            .readTimeout(40, TimeUnit.SECONDS)
            .build()
    }

    private fun normalize(raw: String): String {
        var value = raw.trim()
        if (value.isEmpty()) return BuildConfig.DEFAULT_SERVER
        if (!value.startsWith("http://") && !value.startsWith("https://")) value = "http://$value"
        return value.trimEnd('/')
    }

    /* ------------------------------ calls ------------------------------ */

    suspend fun login(key: String): JSONObject =
        post("/api/login", JSONObject().put("key", key), notifyUnauthorized = false)

    /**
     * Trả danh mục đã lưu (RAM hoặc đĩa) nếu có, không gọi mạng. Dùng để vẽ
     * ngay màn hình chính trong lúc bản mới đang tải.
     */
    suspend fun cachedHome(maxAgeMs: Long = HOME_DISK_TTL_MS): List<Shelf>? = withContext(Dispatchers.IO) {
        synchronized(cacheLock) { homeMem }?.let { return@withContext it.value }

        runCatching {
            val file = homeFile
            if (!file.exists()) return@runCatching null
            val at = file.lastModified()
            if (at <= 0 || System.currentTimeMillis() - at > maxAgeMs) return@runCatching null
            val shelves = parseShelves(JSONObject(file.readText()))
            if (shelves.isEmpty()) return@runCatching null
            synchronized(cacheLock) {
                if (homeMem == null) homeMem = CacheEntry(shelves, at)
            }
            shelves
        }.getOrNull()
    }

    suspend fun home(force: Boolean = false): List<Shelf> = withContext(Dispatchers.IO) {
        if (!force) {
            val hit = synchronized(cacheLock) { homeMem }
            if (hit != null && System.currentTimeMillis() - hit.at < HOME_MEM_TTL_MS) {
                return@withContext hit.value
            }
        }
        val json = get("/api/home")
        val shelves = parseShelves(json)
        val at = System.currentTimeMillis()
        synchronized(cacheLock) { homeMem = CacheEntry(shelves, at) }
        runCatching { writeHome(json, at) }
        shelves
    }

    private fun writeHome(json: JSONObject, at: Long) {
        val text = json.toString()
        val file = homeFile
        val tmp = File(context.filesDir, "home.json.tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(file)) {
            file.writeText(text)
            tmp.delete()
        }
        file.setLastModified(at)
    }

    suspend fun list(
        type: String = "all",
        page: Int = 1,
        genre: String = "",
        region: String = "",
        year: String = "",
    ): PageData = withContext(Dispatchers.IO) {
        val key = "$type|$page|$genre|$region|$year"
        val now = System.currentTimeMillis()
        synchronized(cacheLock) { listMem[key] }?.let {
            if (now - it.at < LIST_MEM_TTL_MS) return@withContext it.value
            synchronized(cacheLock) { listMem.remove(key) }
        }

        val params = buildList {
            add("type=" + enc(type.ifBlank { "all" }))
            add("page=$page")
            if (genre.isNotBlank()) add("genre=" + enc(genre))
            if (region.isNotBlank()) add("region=" + enc(region))
            if (year.isNotBlank()) add("year=" + enc(year))
        }
        val json = get("/api/list?" + params.joinToString("&"))
        val data = PageData(
            items = json.optJSONArray("items").toMovies(),
            hasMore = json.optBoolean("hasMore", false),
            page = json.optInt("page", page),
        )
        synchronized(cacheLock) {
            listMem[key] = CacheEntry(data, System.currentTimeMillis())
            while (listMem.size > LIST_CACHE_MAX) listMem.remove(listMem.keys.first())
        }
        data
    }

    suspend fun search(query: String): List<Movie> = withContext(Dispatchers.IO) {
        val key = query.trim().lowercase()
        val now = System.currentTimeMillis()
        synchronized(cacheLock) { searchMem[key] }?.let {
            if (now - it.at < SEARCH_MEM_TTL_MS) return@withContext it.value
            synchronized(cacheLock) { searchMem.remove(key) }
        }

        val json = get("/api/search?q=" + enc(query))
        val items = json.optJSONArray("items").toMovies()
        synchronized(cacheLock) {
            searchMem[key] = CacheEntry(items, System.currentTimeMillis())
            while (searchMem.size > SEARCH_CACHE_MAX) searchMem.remove(searchMem.keys.first())
        }
        items
    }

    /** /api/best probes the CDN, so keep the answer for the episode switcher. */
    suspend fun best(
        url: String,
        fresh: Boolean = false,
        server: String? = null,
    ): Best = withContext(Dispatchers.IO) {
        val preferred = server?.trim().orEmpty()
        val key = if (preferred.isNotBlank()) "$url|$preferred" else url
        val now = System.currentTimeMillis()
        if (!fresh) {
            synchronized(cacheLock) { bestCache[key] }?.let {
                if (now - it.at < BEST_MEM_TTL_MS) return@withContext it.value
                synchronized(cacheLock) { bestCache.remove(key) }
            }
        }
        val body = JSONObject().put("url", url)
        if (fresh) body.put("fresh", true)
        if (preferred.isNotBlank()) body.put("server", preferred)
        val json = post("/api/best", body)
        val streamJson = json.optJSONObject("best")
        val parsed = Best(
            referer = json.optString("referer"),
            stream = streamJson?.toStream(),
            episodes = json.optJSONArray("episodes").toEpisodes(),
            alternatives = json.optJSONArray("alternatives").toStreams(),
            versions = json.optJSONArray("versions").toVersions(),
            masks = json.optJSONArray("masks").toMasks(),
        )
        synchronized(cacheLock) {
            bestCache[key] = CacheEntry(parsed, System.currentTimeMillis())
            while (bestCache.size > BEST_CACHE_MAX) bestCache.remove(bestCache.keys.first())
        }
        parsed
    }

    /** TV xin mã QR ghép cặp với điện thoại; server nhớ theo tvId nên quét lại vẫn cùng mã. */
    suspend fun tvPair(): TvPair = withContext(Dispatchers.IO) {
        val json = post("/api/tv/pair", JSONObject().put("tvId", tvId))
        TvPair(
            token = json.optString("token"),
            url = json.optString("url"),
            expiresAt = json.optLong("expiresAt", 0L),
            phoneConnected = json.optBoolean("phoneConnected", false),
        )
    }

    /** Long-poll: chờ lệnh từ trang điều khiển điện thoại (tối đa ~20 giây). */
    suspend fun tvEvents(token: String): JSONObject =
        get("/api/tv/events?token=" + enc(token))

    /** The player talks to our server, never to the CDN directly. */
    fun proxyUrl(url: String, referer: String?): String {
        val base = "$baseUrl/api/proxy?url=" + enc(url)
        return if (referer.isNullOrBlank()) base else "$base&referer=" + enc(referer)
    }

    /** Có phụ đề tiếng Việt đã dựng sẵn cho tập này trên máy chủ không. */
    suspend fun hasSubs(pageUrl: String): Boolean = withContext(Dispatchers.IO) {
        if (pageUrl.isBlank()) return@withContext false
        val json = runCatching { get("/api/subs?url=" + enc(pageUrl)) }.getOrNull() ?: return@withContext false
        json.optBoolean("ok") && !json.optBoolean("missing", true)
    }

    /** URL file VTT để ExoPlayer tự tải và hiển thị như phụ đề rời. */
    fun subsFileUrl(pageUrl: String): String =
        "$baseUrl/api/subs/file?format=vtt&url=" + enc(pageUrl)

    /* ---------------------------- transport ---------------------------- */

    private suspend fun get(path: String): JSONObject =
        request(Request.Builder().url(baseUrl + path).get())

    private suspend fun post(
        path: String,
        body: JSONObject,
        notifyUnauthorized: Boolean = true,
    ): JSONObject =
        request(
            Request.Builder()
                .url(baseUrl + path)
                .post(body.toString().toRequestBody(JSON)),
            notifyUnauthorized,
        )

    private suspend fun request(
        builder: Request.Builder,
        notifyUnauthorized: Boolean = true,
    ): JSONObject = withContext(Dispatchers.IO) {
        builder.header("Accept", "application/json")
        val response = client.newCall(builder.build()).execute()
        response.use {
            val text = it.body?.string().orEmpty()
            val json = runCatching { JSONObject(text) }.getOrElse {
                JSONObject().put("error", text.take(160).ifBlank { "HTTP ${response.code}" })
            }
            if (!it.isSuccessful) {
                if (it.code == 401) {
                    forget()
                    if (notifyUnauthorized) {
                        Handler(Looper.getMainLooper()).post { onUnauthorized?.invoke() }
                    }
                }
                throw ApiException(it.code, json.optString("error").ifBlank { "HTTP ${it.code}" })
            }
            json
        }
    }

    private fun parseShelves(json: JSONObject): List<Shelf> {
        val array = json.optJSONArray("shelves") ?: return emptyList()
        return (0 until array.length()).mapNotNull { i ->
            val shelf = array.optJSONObject(i) ?: return@mapNotNull null
            val query = shelf.optJSONObject("query") ?: JSONObject()
            Shelf(
                id = shelf.optString("id"),
                label = shelf.optString("label"),
                type = query.optString("type", "all").ifBlank { "all" },
                genre = query.optString("genre"),
                region = query.optString("region"),
                year = query.optString("year"),
                items = shelf.optJSONArray("items").toMovies(),
            )
        }.filter { it.items.isNotEmpty() }
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")

    private fun JSONArray?.toMovies(): List<Movie> {
        if (this == null) return emptyList()
        return (0 until length()).mapNotNull { i ->
            optJSONObject(i)?.let {
                Movie(
                    title = it.optString("title"),
                    alias = it.optString("alias"),
                    url = it.optString("url"),
                    poster = it.optString("poster"),
                    year = it.optString("year"),
                    quality = it.optString("quality"),
                    episode = if (it.isNull("episode")) null else it.optString("episode").ifBlank { null },
                    lang = it.optString("lang"),
                )
            }
        }
    }

    private fun JSONObject.toStream(): Stream = Stream(
        url = optString("url"),
        kind = optString("kind", "hls"),
        quality = optString("quality"),
        lang = optString("lang"),
        label = optString("label"),
        source = optString("source"),
        subbed = optBoolean("subbed", false),
        dubbed = optBoolean("dubbed", false),
        blocked = optBoolean("blocked", false),
    )

    private fun JSONArray?.toStreams(): List<Stream> {
        if (this == null) return emptyList()
        return (0 until length()).mapNotNull { i -> optJSONObject(i)?.toStream() }
    }

    private fun JSONArray?.toEpisodes(): List<Episode> {
        if (this == null) return emptyList()
        return (0 until length()).mapNotNull { i ->
            optJSONObject(i)?.let {
                Episode(
                    label = it.optString("label"),
                    url = it.optString("url"),
                    active = it.optBoolean("active"),
                )
            }
        }
    }

    private fun JSONArray?.toVersions(): List<Version> {
        if (this == null) return emptyList()
        return (0 until length()).mapNotNull { i ->
            optJSONObject(i)?.let {
                Version(
                    label = it.optString("label"),
                    lang = it.optString("lang"),
                    quality = it.optString("quality"),
                    episodes = it.optJSONArray("episodes").toEpisodes(),
                )
            }
        }.filter { it.label.isNotBlank() && it.episodes.isNotEmpty() }
    }

    private fun JSONArray?.toMasks(): List<Mask> {
        if (this == null) return emptyList()
        return (0 until length()).mapNotNull { i ->
            val item = optJSONObject(i) ?: return@mapNotNull null
            val start = item.optDouble("start", -1.0)
            val end = item.optDouble("end", -1.0)
            if (start < 0.0 || end <= start) return@mapNotNull null
            Mask(start, end)
        }
    }

    private companion object {
        val JSON = "application/json; charset=utf-8".toMediaType()

        const val HOME_MEM_TTL_MS = 2 * 60_000L
        const val HOME_DISK_TTL_MS = 24 * 60 * 60_000L
        const val LIST_MEM_TTL_MS = 5 * 60_000L
        const val SEARCH_MEM_TTL_MS = 5 * 60_000L
        const val BEST_MEM_TTL_MS = 10 * 60_000L
        const val LIST_CACHE_MAX = 80
        const val SEARCH_CACHE_MAX = 30
        const val BEST_CACHE_MAX = 48
    }
}

/** Keeps just name=value, rebuilt per host — enough for the single session cookie. */
private class PrefsCookieJar(private val prefs: SharedPreferences) : CookieJar {
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (cookies.isEmpty()) return
        val keep = linkedMapOf<String, String>()
        read().forEach { (name, value) -> keep[name] = value }
        cookies.forEach { keep[it.name] = it.value }
        val array = JSONArray()
        keep.forEach { (name, value) -> array.put(JSONObject().put("n", name).put("v", value)) }
        val ok = prefs.edit().putString("cookies", array.toString()).commit()
        if (!ok) android.util.Log.w("PhimCookie", "không ghi được cookie phiên")
    }

    override fun loadForRequest(url: HttpUrl): List<Cookie> =
        read().mapNotNull { (name, value) ->
            runCatching {
                Cookie.Builder()
                    .hostOnlyDomain(url.host)
                    .name(name)
                    .value(value)
                    .path("/")
                    .build()
            }.getOrNull()
        }

    private fun read(): Map<String, String> {
        val raw = prefs.getString("cookies", "") ?: return emptyMap()
        if (raw.isBlank()) return emptyMap()
        return runCatching {
            val array = JSONArray(raw)
            (0 until array.length()).associate { i ->
                val item = array.getJSONObject(i)
                item.getString("n") to item.getString("v")
            }
        }.getOrDefault(emptyMap())
    }
}
