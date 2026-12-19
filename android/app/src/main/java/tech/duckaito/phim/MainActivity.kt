package tech.duckaito.phim

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.ApiException
import tech.duckaito.phim.data.Mask
import tech.duckaito.phim.data.Movie
import tech.duckaito.phim.data.TvPair
import tech.duckaito.phim.data.WatchEntry
import tech.duckaito.phim.ui.Bg
import tech.duckaito.phim.ui.BootScreen
import tech.duckaito.phim.ui.BrowsePreset
import tech.duckaito.phim.ui.BrowseScreen
import tech.duckaito.phim.ui.DetailScreen
import tech.duckaito.phim.ui.HomeScreen
import tech.duckaito.phim.ui.PhimTheme
import tech.duckaito.phim.ui.PlayerScreen
import tech.duckaito.phim.ui.SearchScreen
import tech.duckaito.phim.ui.TvPairScreen
import tech.duckaito.phim.ui.isTelevision

sealed interface Screen {
    data class Browse(val preset: BrowsePreset) : Screen
    data class Search(val query: String) : Screen
    data class Detail(
        val movie: Movie,
        val autoPlay: Boolean = false,
        val server: String? = null,
        val startUrl: String? = null,
    ) : Screen
    data class Play(
        val url: String,
        val kind: String,
        val referer: String,
        val movie: Movie? = null,
        val resumeKey: String = "",
        val server: String = "",
        val episodeLabel: String = "",
        val masks: List<Mask> = emptyList(),
        val nextWatchUrl: String = "",
        val nextEpisodeLabel: String = "",
    ) : Screen
}

/** Key/server handed to the app by `adb shell am start -e key ...`. */
data class Provision(val key: String, val server: String?)

class MainActivity : ComponentActivity() {
    private val api: Api by lazy { Api(applicationContext) }
    private var provision by mutableStateOf<Provision?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        provision = readProvision(intent)?.also { applyServer(api, it) }
        setContent {
            PhimTheme {
                androidx.compose.foundation.layout.Box(
                    Modifier
                        .fillMaxSize()
                        .background(Bg),
                ) {
                    AppRoot(api, provision)
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        provision = readProvision(intent)?.also { applyServer(api, it) }
    }

    private fun readProvision(intent: Intent?): Provision? {
        val key = intent?.getStringExtra("key").orEmpty().trim()
        val server = intent?.getStringExtra("server")?.trim()?.takeIf { it.isNotEmpty() }
        if (key.isEmpty() && server == null) return null
        return Provision(key, server)
    }

    private fun applyServer(api: Api, provision: Provision) {
        provision.server?.let { api.baseUrl = it }
    }
}

@Composable
fun AppRoot(api: Api, provision: Provision?) {
    val context = LocalContext.current
    val tv = remember { isTelevision(context) }
    val stack = remember { mutableStateListOf<Screen>() }
    // Giữ vị trí cuộn + focus trên trang chủ khi vào chi tiết/player rồi bấm Back.
    val homeListState = rememberLazyListState()
    var homeFocusKey by remember { mutableStateOf<String?>(null) }
    var loggedIn by remember { mutableStateOf(api.hasSession) }
    var booting by remember { mutableStateOf(!api.hasSession) }
    var bootError by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }

    var tvPair by remember { mutableStateOf<TvPair?>(null) }
    var tvPairError by remember { mutableStateOf<String?>(null) }
    var tvPhoneConnected by remember { mutableStateOf(false) }
    var showPair by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        api.onUnauthorized = {
            stack.clear()
            loggedIn = false
        }
    }

    // TV luôn giữ một long-poll tới server: điện thoại gửi phim nào thì TV mở
    // phát phim đó ngay, kể cả khi đang ở trang chủ hay đang xem phim khác.
    LaunchedEffect(tv, loggedIn) {
        if (!tv || !loggedIn) return@LaunchedEffect
        while (isActive) {
            try {
                val current = tvPair ?: api.tvPair().also {
                    tvPair = it
                    tvPhoneConnected = it.phoneConnected
                    tvPairError = null
                }
                val res = api.tvEvents(current.token)
                tvPairError = null
                if (res.has("phoneConnected")) {
                    tvPhoneConnected = res.optBoolean("phoneConnected", tvPhoneConnected)
                }
                val cmdJson = res.optJSONObject("command") ?: continue
                when (cmdJson.optString("type")) {
                    "hello" -> tvPhoneConnected = true
                    "play" -> {
                        val url = cmdJson.optString("url")
                        if (url.isBlank()) continue
                        val commandTitle = cmdJson.optString("title").ifBlank { "Phim" }
                        val commandEpisode = cmdJson.optString("episode").trim()
                        val commandServer = cmdJson.optString("server").trim().ifBlank { null }
                        val movie = Movie(
                            title = commandTitle,
                            url = url,
                            poster = cmdJson.optString("poster"),
                            year = cmdJson.optString("year"),
                            quality = cmdJson.optString("quality"),
                            episode = commandEpisode.ifBlank { null },
                            lang = cmdJson.optString("lang"),
                        )
                        showPair = false
                        stack.clear()
                        stack.add(Screen.Detail(movie, autoPlay = true, server = commandServer))
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiException) {
                if (e.code == 404 || e.code == 410 || e.code == 401) {
                    // Mã QR cũ hết hạn (hoặc server vừa khởi động lại): xin mã mới.
                    tvPair = null
                    tvPhoneConnected = false
                    delay(800)
                } else {
                    tvPairError = e.message
                    delay(2500)
                }
            } catch (e: Exception) {
                tvPairError = e.message
                delay(2500)
            }
        }
    }

    // Không có màn hình nhập key: tự đăng nhập bằng key nhúng trong APK
    // (hoặc key/server truyền qua intent khi cần test).
    LaunchedEffect(provision, loggedIn, attempt) {
        if (api.hasSession) {
            loggedIn = true
            booting = false
            return@LaunchedEffect
        }
        val key = provision?.key?.takeIf { it.isNotBlank() } ?: BuildConfig.APP_KEY
        if (key.isBlank()) {
            booting = false
            bootError = "App chưa có key truy cập."
            return@LaunchedEffect
        }
        booting = true
        bootError = null
        try {
            provision?.server?.let { api.baseUrl = it }
            api.login(key)
            loggedIn = true
        } catch (e: Exception) {
            bootError = e.message ?: "Không kết nối được tới server"
        } finally {
            booting = false
        }
    }

    BackHandler(enabled = stack.isNotEmpty()) {
        stack.removeAt(stack.lastIndex)
    }

    if (!loggedIn) {
        BootScreen(
            error = bootError,
            busy = booting,
            onRetry = {
                bootError = null
                attempt++
            },
        )
        return
    }

    val back: () -> Unit = {
        if (stack.isNotEmpty()) stack.removeAt(stack.lastIndex)
    }

    if (tv && showPair) {
        TvPairScreen(
            pair = tvPair,
            error = tvPairError,
            phoneConnected = tvPhoneConnected,
            onBack = { showPair = false },
        )
        return
    }

    when (val screen = stack.lastOrNull()) {
        null -> HomeScreen(
            api = api,
            onOpenMovie = { stack.add(Screen.Detail(it)) },
            onPlayMovie = { stack.add(Screen.Detail(it, autoPlay = true)) },
            onContinue = { entry: WatchEntry ->
                stack.add(
                    Screen.Detail(
                        movie = entry.toMovie(),
                        autoPlay = true,
                        server = entry.server.ifBlank { null },
                        startUrl = entry.key,
                    )
                )
            },
            onBrowse = { stack.add(Screen.Browse(it)) },
            onSearch = { stack.add(Screen.Search(it)) },
            onPair = if (tv) ({ showPair = true }) else null,
            listState = homeListState,
            initialFocusKey = homeFocusKey,
            onFocusKeyChange = { homeFocusKey = it },
        )

        is Screen.Browse -> BrowseScreen(
            api = api,
            preset = screen.preset,
            onMovie = { stack.add(Screen.Detail(it)) },
            onBack = back,
        )

        is Screen.Search -> SearchScreen(
            api = api,
            query = screen.query,
            onMovie = { stack.add(Screen.Detail(it)) },
            onBack = back,
        )

        is Screen.Detail -> DetailScreen(
            api = api,
            movie = screen.movie,
            autoPlayOnLoad = screen.autoPlay,
            preferServer = screen.server,
            startWatchUrl = screen.startUrl,
            onPlay = { url, kind, referer, watchUrl, server, episodeLabel, masks, nextWatchUrl, nextEpisodeLabel ->
                // Nhớ lại đúng tập/phiên bản đang xem để khi bấm Back từ player
                // về chi tiết không bị nhảy lại tập đầu.
                val top = stack.lastOrNull()
                if (top is Screen.Detail) {
                    // Đánh dấu đã tự phát: về lại chi tiết không tự phát lần nữa.
                    stack[stack.lastIndex] = top.copy(
                        autoPlay = false,
                        server = server.ifBlank { top.server },
                        startUrl = watchUrl.ifBlank { top.startUrl },
                    )
                }
                stack.add(
                    Screen.Play(
                        url = url,
                        kind = kind,
                        referer = referer,
                        movie = screen.movie,
                        resumeKey = watchUrl,
                        server = server,
                        episodeLabel = episodeLabel,
                        masks = masks,
                        nextWatchUrl = nextWatchUrl,
                        nextEpisodeLabel = nextEpisodeLabel,
                    )
                )
            },
            onBack = back,
        )

        is Screen.Play -> PlayerScreen(
            api = api,
            url = screen.url,
            kind = screen.kind,
            referer = screen.referer,
            movie = screen.movie,
            resumeKey = screen.resumeKey,
            server = screen.server,
            episodeLabel = screen.episodeLabel,
            masks = screen.masks,
            nextEpisodeLabel = screen.nextEpisodeLabel,
            onNextEpisode = if (screen.nextWatchUrl.isBlank()) {
                null
            } else {
                {
                    // Quay lại màn chi tiết của phim và tự phát tập kế tiếp: dùng
                    // lại đúng luồng chọn phiên bản/tiến độ như khi bấm từ danh sách tập.
                    if (stack.lastOrNull() is Screen.Play) stack.removeAt(stack.lastIndex)
                    val prev = stack.lastOrNull()
                    if (prev is Screen.Detail) {
                        stack[stack.lastIndex] = prev.copy(
                            autoPlay = true,
                            server = screen.server.ifBlank { prev.server },
                            startUrl = screen.nextWatchUrl,
                        )
                    } else if (screen.movie != null) {
                        stack.add(
                            Screen.Detail(
                                movie = screen.movie,
                                autoPlay = true,
                                server = screen.server.ifBlank { null },
                                startUrl = screen.nextWatchUrl,
                            )
                        )
                    }
                }
            },
            onBack = back,
        )
    }
}
