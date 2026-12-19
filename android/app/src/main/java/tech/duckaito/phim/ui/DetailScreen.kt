package tech.duckaito.phim.ui

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.view.KeyEvent as AndroidKeyEvent
import android.widget.Toast
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.OpenInBrowser
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.ApiException
import tech.duckaito.phim.data.Best
import tech.duckaito.phim.data.Episode
import tech.duckaito.phim.data.Mask
import tech.duckaito.phim.data.Movie
import tech.duckaito.phim.data.WatchEntry
import tech.duckaito.phim.data.WatchProgress
import tech.duckaito.phim.data.remainingLabel

@Composable
fun DetailScreen(
    api: Api,
    movie: Movie,
    autoPlayOnLoad: Boolean = false,
    preferServer: String? = null,
    startWatchUrl: String? = null,
    onPlay: (
        url: String,
        kind: String,
        referer: String,
        watchUrl: String,
        server: String,
        episodeLabel: String,
        masks: List<Mask>,
        nextWatchUrl: String,
        nextEpisodeLabel: String,
    ) -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val tv = remember { isTelevision(context) }
    val scope = rememberCoroutineScope()
    val retryFocus = remember { FocusRequester() }
    val playFocus = remember { FocusRequester() }
    val versionFocus = remember { FocusRequester() }
    val selectedEpisodeFocus = remember { FocusRequester() }
    var initialFocusDone by remember { mutableStateOf(false) }
    val progressStore = remember { WatchProgress(context) }
    val versionListState = rememberLazyListState()
    val episodeListState = rememberLazyListState()
    // Mở lại phim từ danh mục: chọn sẵn tập/phiên bản xem dở gần nhất (nếu có).
    val savedEntry: WatchEntry? = remember(movie.url, startWatchUrl) {
        if (!startWatchUrl.isNullOrBlank()) null else progressStore.latestForMovie(movie.url)
    }
    var best by remember { mutableStateOf<Best?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var watchUrl by remember {
        mutableStateOf(
            startWatchUrl?.takeIf { it.isNotBlank() }
                ?: savedEntry?.key?.takeIf { it.isNotBlank() }
                ?: movie.url
        )
    }
    var autoPlay by remember { mutableStateOf(autoPlayOnLoad) }
    var reload by remember { mutableIntStateOf(0) }
    val initialServer = preferServer?.takeIf { it.isNotBlank() } ?: savedEntry?.server.orEmpty()
    var selectedServer by remember { mutableStateOf(initialServer) }
    var requestServer by remember { mutableStateOf(initialServer) }

    LaunchedEffect(watchUrl, reload, requestServer) {
        loading = true
        error = null
        try {
            val data = api.best(
                watchUrl,
                fresh = reload > 0,
                server = requestServer.ifBlank { null },
            )
            best = data
            val labels = data.versions.map { it.label }
            val chosenServer = if (selectedServer.isBlank() || (labels.isNotEmpty() && selectedServer !in labels)) {
                val next = data.stream?.source?.takeIf { it in labels }
                    ?: labels.firstOrNull()
                    ?: selectedServer
                selectedServer = next
                next
            } else {
                selectedServer
            }
            val stream = data.stream
            if (autoPlay && stream != null) {
                autoPlay = false
                // Trang nhúng không phải file media — ExoPlayer sẽ nhận 403.
                if (!stream.isEmbed) {
                    val resolved = resolveEpisode(data, chosenServer, watchUrl, movie)
                    val nextEpisode = nextEpisodeFor(data, chosenServer, resolved.url)
                    onPlay(
                        stream.url,
                        stream.kind,
                        data.referer,
                        resolved.url,
                        chosenServer,
                        resolved.label,
                        data.masks,
                        nextEpisode?.url.orEmpty(),
                        nextEpisode?.label.orEmpty(),
                    )
                }
            }
        } catch (e: Exception) {
            // Phiên bản đã lưu/từ TV không còn phát được: thử lại bản mặc định
            // thay vì bắt người xem tự quay lại chọn.
            if (requestServer.isNotBlank() && e is ApiException && e.code == 422) {
                selectedServer = ""
                requestServer = ""
                loading = false
                return@LaunchedEffect
            }
            autoPlay = false
            error = e.message ?: "Không mở được phim"
        } finally {
            loading = false
        }
    }

    val versions = best?.versions.orEmpty()
    val currentVersion = versions.firstOrNull { it.label == selectedServer } ?: versions.firstOrNull()
    val episodes = currentVersion?.episodes?.takeIf { it.isNotEmpty() } ?: best?.episodes.orEmpty()
    val stream = best?.stream
    // Đang đứng ở trang phim (chưa chọn tập) thì tập thật sự được phát là
    // tập server trả về (best.label) — lưu tiến độ theo đúng URL tập đó
    // để mỗi tập có mốc xem dở riêng và thẻ Xem tiếp ghi đúng số tập.
    val resolved = resolveEpisode(best, currentVersion?.label ?: selectedServer, watchUrl, movie)
    val playWatchUrl = resolved.url
    val currentEpisodeLabel = resolved.label
    val nextEpisode = nextEpisodeFor(best, currentVersion?.label ?: selectedServer, playWatchUrl)
    val resumeEntry = remember(playWatchUrl, loading, stream?.url) {
        progressStore.get(playWatchUrl)?.takeIf { entry ->
            entry.positionMs >= RESUME_MIN_MS &&
                (entry.durationMs <= 0L || entry.positionMs < entry.durationMs - RESUME_END_MARGIN_MS)
        }
    }
    val selectedVersionIndex = versions.indexOfFirst { it.label == currentVersion?.label }
    val selectedEpisodeIndex = episodes.indexOfFirst { it.url == playWatchUrl }
        .let { index -> if (index >= 0) index else episodes.indexOfFirst { it.url == watchUrl } }
    val focusEpisodeIndex = selectedEpisodeIndex.coerceAtLeast(0)

    // Đưa focus tới tập đang chọn; nếu tập đó nằm ngoài màn hình thì cuộn tới
    // trước để pill được compose rồi mới nhận focus (remote TV không bị nhảy
    // sang pill giữa hàng như focus search mặc định).
    fun focusSelectedEpisode() {
        if (episodes.size <= 1) return
        val index = focusEpisodeIndex
        scope.launch {
            delay(40)
            runCatching { episodeListState.scrollToItem((index - 1).coerceAtLeast(0)) }
            delay(80)
            runCatching { selectedEpisodeFocus.requestFocus() }
        }
    }

    // TV: đưa focus vào nút phát / tập đầu tiên sau khi có dữ liệu (chỉ lần đầu
    // mở trang, không cướp focus khi người dùng đang chuyển phiên bản).
    LaunchedEffect(loading, error, best?.stream?.url, best?.episodes?.size) {
        if (!tv || loading || error != null || initialFocusDone) return@LaunchedEffect
        val current = best?.stream ?: return@LaunchedEffect
        initialFocusDone = true
        delay(350)
        when {
            current.isEmbed && episodes.size > 1 -> focusSelectedEpisode()
            current.isEmbed -> runCatching { retryFocus.requestFocus() }
            else -> runCatching { playFocus.requestFocus() }
        }
    }

    // Cuộn hàng phiên bản / tập tới mục đang chọn để khi quay lại từ
    // player luôn thấy ngay tập đang xem thay vì bắt đầu từ Tập 1.
    LaunchedEffect(versions.size, selectedVersionIndex) {
        if (versions.size > 1 && selectedVersionIndex >= 0) {
            versionListState.scrollToItem(selectedVersionIndex)
        }
    }
    LaunchedEffect(episodes.size, selectedEpisodeIndex) {
        if (episodes.size > 1 && selectedEpisodeIndex >= 0) {
            episodeListState.scrollToItem((selectedEpisodeIndex - 1).coerceAtLeast(0))
        }
    }

    Box(Modifier.fillMaxSize().background(Bg)) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .systemBarsPadding(),
        ) {
            Box(
                Modifier
                    .fillMaxWidth()
                    .height(if (tv) 220.dp else 310.dp)
                    .clipToBounds(),
            ) {
                AsyncImage(
                    model = movie.poster,
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    alpha = 0.65f,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = 1.15f
                            scaleY = 1.15f
                        }
                        .blur(16.dp),
                )
                Box(
                    Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                0f to Color(0x6607080B),
                                0.5f to Color(0x9907080B),
                                0.82f to Color(0xE607080B),
                                1f to Bg,
                            )
                        ),
                )
                Column(
                    Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(horizontal = 18.dp, vertical = 14.dp),
                ) {
                    Text(
                        text = movie.title,
                        color = TextPrimary,
                        fontSize = if (tv) 26.sp else 25.sp,
                        fontWeight = FontWeight.ExtraBold,
                        lineHeight = if (tv) 31.sp else 30.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (movie.alias.isNotBlank()) {
                        Text(
                            text = movie.alias,
                            color = TextSecondary,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.padding(top = 3.dp),
                        )
                    }
                }
            }

            val streamQuality = best?.stream?.quality
                ?.takeIf { it.isNotBlank() && !it.equals("Embed", ignoreCase = true) }
            val chips = listOf(movie.year, streamQuality ?: movie.quality, movie.lang, movie.episode.orEmpty())
                .filter { it.isNotBlank() && it != "null" }
            if (chips.isNotEmpty()) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 18.dp, vertical = 6.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    chips.forEach { InfoChip(it) }
                }
            }

            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = 8.dp)) {
                when {
                    loading -> Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Surface1)
                            .border(1.dp, Stroke, RoundedCornerShape(16.dp))
                            .padding(18.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.Center,
                    ) {
                        CircularProgressIndicator(
                            color = Gold,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(20.dp),
                        )
                        Spacer(Modifier.width(10.dp))
                        Text("Đang tìm bản phát…", color = TextSecondary, fontSize = 13.sp)
                    }

                    error != null -> ErrorBox(
                        message = error.orEmpty(),
                        onRetry = { reload++ },
                        modifier = Modifier.fillMaxWidth(),
                    )

                    stream == null -> ErrorBox(
                        message = "Phim này chưa có bản phát.",
                        onRetry = { reload++ },
                        modifier = Modifier.fillMaxWidth(),
                    )

                    stream.isEmbed -> Column(
                        Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(16.dp))
                            .background(Surface1)
                            .border(1.dp, Stroke, RoundedCornerShape(16.dp))
                            .padding(16.dp),
                    ) {
                        // Một số phim mới thêm chỉ có server nhúng c500 của 500phim;
                        // host nhúng hay chặn Cloudflare nên mở trình duyệt cũng
                        // không xem được. Nói rõ để người xem không tưởng app lỗi.
                        Text(
                            text = if (stream.blocked) {
                                "Phim này mới chỉ có nguồn nhúng c500 từ 500phim và nguồn đó đang bị chặn truy cập. " +
                                    "Có thể phim mới được thêm, chưa có bản phát trực tiếp — thử lại sau ít phút."
                            } else {
                                "Phim này chỉ có nguồn nhúng từ 500phim, app không phát trực tiếp trong app được."
                            },
                            color = TextSecondary,
                            fontSize = 13.sp,
                            lineHeight = 19.sp,
                        )
                        Spacer(Modifier.height(12.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            if (!stream.blocked && !tv) {
                                ActionButton(
                                    text = "Mở trong trình duyệt",
                                    onClick = { openInBrowser(context, stream.url) },
                                    modifier = Modifier.weight(1f),
                                    primary = false,
                                    icon = Icons.Default.OpenInBrowser,
                                    height = 48.dp,
                                )
                            }
                            ActionButton(
                                text = "Thử lại",
                                onClick = { reload++ },
                                modifier = Modifier.weight(1f),
                                primary = stream.blocked || tv,
                                height = 48.dp,
                                focusRequester = if (tv) retryFocus else null,
                            )
                        }
                    }

                    else -> ActionButton(
                        text = when {
                            resumeEntry != null && resumeEntry.durationMs > 0L ->
                                "Tiếp tục · còn ${remainingLabel(resumeEntry.remainingMs)}"
                            resumeEntry != null -> "Tiếp tục xem"
                            else -> listOf(
                                "Phát phim",
                                stream.quality.takeIf {
                                    it.isNotBlank() && !it.equals("HD", ignoreCase = true) && !it.equals("Embed", ignoreCase = true)
                                }.orEmpty(),
                            ).filter { it.isNotBlank() }.joinToString(" · ")
                        },
                        onClick = {
                            onPlay(
                                stream.url,
                                stream.kind,
                                best?.referer.orEmpty(),
                                playWatchUrl,
                                selectedServer,
                                currentEpisodeLabel,
                                best?.masks.orEmpty(),
                                nextEpisode?.url.orEmpty(),
                                nextEpisode?.label.orEmpty(),
                            )
                        },
                        modifier = Modifier
                            .fillMaxWidth()
                            .then(
                                if (tv) {
                                    Modifier.onPreviewKeyEvent { event ->
                                        val native = event.nativeKeyEvent
                                        if (native.action == AndroidKeyEvent.ACTION_DOWN &&
                                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_DOWN
                                        ) {
                                            when {
                                                versions.size > 1 -> runCatching { versionFocus.requestFocus() }
                                                episodes.size > 1 -> focusSelectedEpisode()
                                            }
                                            true
                                        } else {
                                            false
                                        }
                                    }
                                } else {
                                    Modifier
                                }
                            ),
                        primary = true,
                        icon = Icons.Default.PlayArrow,
                        focusRequester = playFocus,
                        height = 54.dp,
                    )
                }
            }

            // Các phiên bản/server của phim, giống tab server trên 500phim; server
            // chỉ có embed/không phát được đã bị backend lọc từ trước.
            if (versions.size > 1) {
                Text(
                    text = "Phiên bản",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    modifier = Modifier.padding(start = 18.dp, top = 8.dp, bottom = 2.dp),
                )
                LazyRow(
                    state = versionListState,
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    itemsIndexed(versions, key = { index, version -> "${version.label}#$index" }) { _, version ->
                        val count = version.episodes.size
                        val label = if (count > 1) "${version.label} · $count tập" else version.label
                        val isCurrentVersion = version.label == currentVersion?.label
                        Pill(
                            text = label,
                            selected = isCurrentVersion,
                            onClick = {
                                if (version.label != (currentVersion?.label ?: selectedServer)) {
                                    selectedServer = version.label
                                    requestServer = version.label
                                    autoPlay = false
                                    val target = version.episodes.firstOrNull()?.url
                                    if (!target.isNullOrBlank() && target != watchUrl) {
                                        watchUrl = target
                                    }
                                }
                            },
                            modifier = if (tv) {
                                Modifier.onPreviewKeyEvent { event ->
                                    val native = event.nativeKeyEvent
                                    when {
                                        native.action == AndroidKeyEvent.ACTION_DOWN &&
                                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_DOWN -> {
                                            when {
                                                episodes.size > 1 -> focusSelectedEpisode()
                                                !loading && error == null && stream != null && !stream.isEmbed ->
                                                    runCatching { playFocus.requestFocus() }
                                            }
                                            true
                                        }
                                        native.action == AndroidKeyEvent.ACTION_DOWN &&
                                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_UP -> {
                                            if (!loading && error == null && stream != null) {
                                                val target = if (stream.isEmbed) retryFocus else playFocus
                                                runCatching { target.requestFocus() }
                                            }
                                            true
                                        }
                                        else -> false
                                    }
                                }
                            } else {
                                Modifier
                            },
                            focusRequester = if (tv && isCurrentVersion) versionFocus else null,
                        )
                    }
                }
            }

            if (episodes.size > 1) {
                Text(
                    text = "Tập phim",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    modifier = Modifier.padding(start = 18.dp, top = 8.dp, bottom = 2.dp),
                )
                LazyRow(
                    state = episodeListState,
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    itemsIndexed(episodes, key = { index, e -> "${e.url}#$index" }) { index, episode ->
                        val selected =
                            episode.url == watchUrl ||
                                (episodes.none { it.url == watchUrl } && episode.active)
                        Pill(
                            text = episode.label.ifBlank { "Tập" },
                            selected = selected,
                            onClick = {
                                val chosen = currentVersion?.label ?: selectedServer
                                val needsFetch =
                                    (episode.url != playWatchUrl && episode.url.isNotBlank()) ||
                                        (chosen.isNotBlank() && chosen != requestServer)
                                if (needsFetch) {
                                    if (chosen.isNotBlank()) requestServer = chosen
                                    if (episode.url != watchUrl && episode.url.isNotBlank()) {
                                        watchUrl = episode.url
                                    }
                                    autoPlay = true
                                } else {
                                    best?.stream?.let {
                                        if (!it.isEmbed) {
                                            onPlay(
                                                it.url,
                                                it.kind,
                                                best?.referer.orEmpty(),
                                                playWatchUrl,
                                                selectedServer,
                                                currentEpisodeLabel,
                                                best?.masks.orEmpty(),
                                                nextEpisode?.url.orEmpty(),
                                                nextEpisode?.label.orEmpty(),
                                            )
                                        }
                                    }
                                }
                            },
                            modifier = if (tv) {
                                Modifier.onPreviewKeyEvent { event ->
                                    val native = event.nativeKeyEvent
                                    when {
                                        native.action == AndroidKeyEvent.ACTION_DOWN &&
                                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_UP -> {
                                            val target = if (versions.size > 1) versionFocus else playFocus
                                            runCatching { target.requestFocus() }
                                            true
                                        }
                                        native.action == AndroidKeyEvent.ACTION_DOWN &&
                                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_DOWN -> true
                                        else -> false
                                    }
                                }
                            } else {
                                Modifier
                            },
                            focusRequester = if (tv && index == focusEpisodeIndex) selectedEpisodeFocus else null,
                        )
                    }
                }
            }

            val alternatives = best?.alternatives.orEmpty()
            if (versions.isEmpty() && alternatives.isNotEmpty()) {
                Text(
                    text = "Bản khác",
                    color = TextPrimary,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    modifier = Modifier.padding(start = 18.dp, top = 8.dp, bottom = 2.dp),
                )
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 18.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    items(alternatives) { alt ->
                        val title = alt.source.ifBlank { alt.lang.ifBlank { alt.label } }
                        // Bản 4K gốc của 500phim không có phụ đề Việt; ghi rõ để
                        // người xem không chọn nhầm rồi tưởng app mất phụ đề.
                        val note = if (!alt.isEmbed && !alt.subbed && !alt.dubbed) "Không phụ đề" else ""
                        val label = listOf(title, alt.quality, note)
                            .filter { it.isNotBlank() }
                            .joinToString(" · ")
                        Pill(
                            text = label.ifBlank { "Bản khác" },
                            onClick = {
                                if (alt.isEmbed) {
                                    openInBrowser(context, alt.url)
                                } else {
                                    onPlay(
                                        alt.url,
                                        alt.kind,
                                        best?.referer.orEmpty(),
                                        playWatchUrl,
                                        selectedServer,
                                        currentEpisodeLabel,
                                        best?.masks.orEmpty(),
                                        nextEpisode?.url.orEmpty(),
                                        nextEpisode?.label.orEmpty(),
                                    )
                                }
                            },
                        )
                    }
                }
            }

            Spacer(Modifier.height(24.dp))
        }

        Row(
            modifier = Modifier
                .align(Alignment.TopStart)
                .fillMaxWidth()
                .systemBarsPadding()
                .padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            val streamNow = best?.stream
            TopBarIcon(
                Icons.AutoMirrored.Filled.ArrowBack,
                "Quay lại",
                onBack,
                // Nút Back nằm lớp nổi phía trên danh sách cuộn nên điều hướng
                // D-pad xuống dưới không tự tìm thấy nút phát — tự chuyển focus.
                modifier = if (tv) {
                    Modifier.onPreviewKeyEvent { event ->
                        val native = event.nativeKeyEvent
                        if (native.action == AndroidKeyEvent.ACTION_DOWN &&
                            native.keyCode == AndroidKeyEvent.KEYCODE_DPAD_DOWN
                        ) {
                            if (!loading && error == null && streamNow != null) {
                                if (streamNow.isEmbed) {
                                    if (episodes.size > 1) {
                                        focusSelectedEpisode()
                                    } else {
                                        runCatching { retryFocus.requestFocus() }
                                    }
                                } else {
                                    runCatching { playFocus.requestFocus() }
                                }
                            }
                            true
                        } else {
                            false
                        }
                    }
                } else {
                    Modifier
                },
            )
        }
    }
}

private const val RESUME_MIN_MS = 10_000L
private const val RESUME_END_MARGIN_MS = 15_000L

private data class ResolvedEpisode(val url: String, val label: String)

/**
 * Xác định tập thật sự sẽ phát. Khi người xem bấm "Phát phim" từ trang phim,
 * `watchUrl` còn là URL trang phim chứ không phải URL tập; server trả `best.label`
 * (số tập) nên đối chiếu sang URL tập tương ứng trong phiên bản đang chọn.
 */
private fun resolveEpisode(best: Best?, server: String, watchUrl: String, movie: Movie): ResolvedEpisode {
    val versions = best?.versions.orEmpty()
    val version = versions.firstOrNull { it.label == server } ?: versions.firstOrNull()
    val episodes = version?.episodes?.takeIf { it.isNotEmpty() } ?: best?.episodes.orEmpty()
    val exact = episodes.firstOrNull { it.url == watchUrl }
        ?: best?.episodes?.firstOrNull { it.url == watchUrl }
    val streamLabel = best?.stream?.label.orEmpty().trim()
    val byStream = if (streamLabel.isBlank()) {
        null
    } else {
        episodes.firstOrNull { it.label == "Tập $streamLabel" || it.label == streamLabel }
    }
    val active = exact ?: byStream ?: episodes.firstOrNull { it.active } ?: episodes.firstOrNull()
    val url = active?.url?.takeIf { it.isNotBlank() } ?: watchUrl.ifBlank { movie.url }
    val label = active?.label?.takeIf { it.isNotBlank() } ?: movie.episode.orEmpty()
    return ResolvedEpisode(url, label)
}

private fun nextEpisodeFor(best: Best?, server: String, playWatchUrl: String): Episode? {
    val versions = best?.versions.orEmpty()
    val version = versions.firstOrNull { it.label == server } ?: versions.firstOrNull()
    val episodes = version?.episodes?.takeIf { it.isNotEmpty() } ?: best?.episodes.orEmpty()
    val index = episodes.indexOfFirst { it.url == playWatchUrl }
    return if (index >= 0) episodes.getOrNull(index + 1) else null
}

private fun openInBrowser(context: Context, url: String) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (e: Exception) {
        Toast.makeText(context, "Không có trình duyệt nào trên thiết bị", Toast.LENGTH_SHORT).show()
    }
}
