package tech.duckaito.phim.ui

import android.content.Context
import android.content.pm.PackageManager
import android.view.KeyEvent as AndroidKeyEvent
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.blur
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.Movie
import tech.duckaito.phim.data.Shelf
import tech.duckaito.phim.data.WatchEntry
import tech.duckaito.phim.data.WatchProgress
import tech.duckaito.phim.data.remainingLabel

data class BrowsePreset(
    val label: String,
    val type: String = "all",
    val genre: String = "",
    val region: String = "",
)

private val PRESETS = listOf(
    BrowsePreset("Mới cập nhật"),
    BrowsePreset("Phim bộ", type = "series"),
    BrowsePreset("Phim lẻ", type = "single"),
    BrowsePreset("Phim 4K", genre = "phim-4k"),
    BrowsePreset("Hành động", genre = "hanh-dong"),
    BrowsePreset("Kinh dị", genre = "kinh-di"),
    BrowsePreset("Tình cảm", genre = "tinh-cam"),
    BrowsePreset("Hoạt hình", genre = "hoat-hinh"),
    BrowsePreset("Hàn Quốc", region = "han-quoc"),
    BrowsePreset("Trung Quốc", region = "trung-quoc"),
    BrowsePreset("Việt Nam", region = "viet-nam"),
)

fun isTelevision(context: Context): Boolean {
    val pm = context.packageManager
    return pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) ||
        pm.hasSystemFeature("android.hardware.type.television")
}

@Composable
fun HomeScreen(
    api: Api,
    onOpenMovie: (Movie) -> Unit,
    onPlayMovie: (Movie) -> Unit,
    onBrowse: (BrowsePreset) -> Unit,
    onSearch: (String) -> Unit,
    onPair: (() -> Unit)? = null,
    onContinue: ((WatchEntry) -> Unit)? = null,
    listState: LazyListState = rememberLazyListState(),
    initialFocusKey: String? = null,
    onFocusKeyChange: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val tv = remember { isTelevision(context) }
    val progressStore = remember { WatchProgress(context) }
    // Nhớ focus từng nút/thẻ phim trên TV để khi quay lại từ chi tiết/player
    // remote vẫn đứng đúng chỗ cũ thay vì mất focus hoặc nhảy về đầu trang.
    val focusRequesters = remember { mutableMapOf<String, FocusRequester>() }
    fun requesterFor(key: String): FocusRequester = focusRequesters.getOrPut(key) { FocusRequester() }

    var shelves by remember { mutableStateOf<List<Shelf>>(emptyList()) }
    var continueList by remember { mutableStateOf(progressStore.recent()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var reload by remember { mutableIntStateOf(0) }
    var searchOpen by remember { mutableStateOf(false) }

    LaunchedEffect(reload) {
        error = null
        continueList = progressStore.recent()
        if (shelves.isEmpty()) {
            // Vẽ ngay danh mục đã lưu (nếu có) rồi mới làm mới từ server.
            api.cachedHome()?.let { shelves = it }
            loading = shelves.isEmpty()
        }
        try {
            val fresh = api.home(force = reload > 0)
            shelves = fresh
            error = null
        } catch (e: Exception) {
            if (shelves.isEmpty()) error = e.message ?: "Không tải được danh mục"
        } finally {
            loading = false
        }
    }

    // TV: khôi phục focus vào đúng phim/nút đã xem dở khi quay lại; lần đầu thì
    // đặt vào nút QR để remote dùng được ngay và LazyColumn không tự cuộn mất nút.
    LaunchedEffect(tv, shelves.isNotEmpty()) {
        if (!tv || shelves.isEmpty()) return@LaunchedEffect
        delay(320)
        val saved = initialFocusKey?.let { focusRequesters[it] }
        val restored = saved != null && runCatching { saved.requestFocus() }.isSuccess
        if (!restored) {
            val fallbackKey = if (onPair != null) "qr" else "chip_${PRESETS.first().label}"
            runCatching { requesterFor(fallbackKey).requestFocus() }
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .background(Bg)
            .systemBarsPadding(),
    ) {
        AppTopBar(
            title = "500phim",
            actions = {
                if (!tv) {
                    TopBarIcon(Icons.Default.Search, "Tìm phim", onClick = { searchOpen = true })
                }
            },
        )

        when {
            loading && shelves.isEmpty() -> HomeSkeleton(Modifier.weight(1f))
            error != null && shelves.isEmpty() -> ErrorBox(error.orEmpty(), { reload++ }, Modifier.weight(1f))
            shelves.isEmpty() -> ErrorBox("Danh mục đang trống.", { reload++ }, Modifier.weight(1f))
            else -> {
                val featured = shelves.firstOrNull { it.id == "new" }?.items?.firstOrNull()
                    ?: shelves.firstOrNull()?.items?.firstOrNull()
                LazyColumn(state = listState, modifier = Modifier.weight(1f)) {
                    if (tv) {
                        item(key = "pair") {
                            Column(
                                Modifier
                                    .fillMaxWidth()
                                    .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 2.dp),
                                verticalArrangement = Arrangement.spacedBy(6.dp),
                            ) {
                                Row(
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    if (onPair != null) {
                                        ActionButton(
                                            text = "Quét QR — chọn phim trên điện thoại",
                                            onClick = onPair,
                                            primary = true,
                                            icon = Icons.Default.QrCode2,
                                            focusRequester = requesterFor("qr"),
                                            onFocused = { onFocusKeyChange("qr") },
                                            height = 44.dp,
                                            compact = true,
                                        )
                                    }
                                    ActionButton(
                                        text = "Tìm phim",
                                        onClick = { searchOpen = true },
                                        primary = false,
                                        icon = Icons.Default.Search,
                                        focusRequester = requesterFor("search_tv"),
                                        onFocused = { onFocusKeyChange("search_tv") },
                                        height = 44.dp,
                                        compact = true,
                                    )
                                }
                                Text(
                                    text = "Dùng remote để duyệt phim bên dưới, hoặc quét QR để chọn phim bằng điện thoại.",
                                    color = TextMuted,
                                    fontSize = 12.sp,
                                )
                            }
                        }
                    }
                    if (featured != null) {
                        item(key = "hero") {
                            HeroSection(
                                movie = featured,
                                tv = tv,
                                onPlay = { onPlayMovie(featured) },
                                onDetail = { onOpenMovie(featured) },
                                playFocusRequester = requesterFor("hero_play"),
                                detailFocusRequester = requesterFor("hero_detail"),
                                onFocusKey = onFocusKeyChange,
                            )
                        }
                    }
                    item(key = "chips") {
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            items(PRESETS) { preset ->
                                val focusKey = "chip_${preset.label}"
                                Pill(
                                    text = preset.label,
                                    onClick = { onBrowse(preset) },
                                    focusRequester = requesterFor(focusKey),
                                    onFocused = { onFocusKeyChange(focusKey) },
                                )
                            }
                        }
                    }
                    if (onContinue != null && continueList.isNotEmpty()) {
                        item(key = "continue") {
                            ContinueRow(
                                entries = continueList,
                                tv = tv,
                                onContinue = onContinue,
                                requesterFor = { key -> requesterFor(key) },
                                onFocusKey = onFocusKeyChange,
                            )
                        }
                    }
                    itemsIndexed(shelves, key = { index, shelf -> "${shelf.id}#$index" }) { _, shelf ->
                        ShelfRow(
                            shelf = shelf,
                            tv = tv,
                            onMovie = onOpenMovie,
                            onSeeAll = {
                                onBrowse(
                                    BrowsePreset(
                                        label = shelf.label,
                                        type = shelf.type,
                                        genre = shelf.genre,
                                        region = shelf.region,
                                    )
                                )
                            },
                            requesterFor = { key -> requesterFor(key) },
                            onFocusKey = onFocusKeyChange,
                        )
                    }
                    item(key = "tail") { Spacer(Modifier.height(28.dp)) }
                }
            }
        }
    }

    if (searchOpen) {
        SearchDialog(
            onDismiss = { searchOpen = false },
            onSubmit = { query ->
                searchOpen = false
                onSearch(query)
            },
        )
    }
}

@Composable
private fun HeroSection(
    movie: Movie,
    tv: Boolean,
    onPlay: () -> Unit,
    onDetail: () -> Unit,
    playFocusRequester: FocusRequester? = null,
    detailFocusRequester: FocusRequester? = null,
    onFocusKey: (String) -> Unit = {},
) {
    val posterWidth = if (tv) 104.dp else 116.dp
    Box(
        Modifier
            .fillMaxWidth()
            .height(if (tv) 216.dp else 292.dp)
            .clipToBounds(),
    ) {
        AsyncImage(
            model = movie.poster,
            contentDescription = null,
            contentScale = ContentScale.Crop,
            alpha = 0.55f,
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer {
                    scaleX = 1.12f
                    scaleY = 1.12f
                }
                .blur(20.dp),
        )
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0f to Color(0xCC07080B),
                        0.45f to Color(0x8807080B),
                        1f to Bg,
                    )
                ),
        )
        Row(
            modifier = Modifier
                .fillMaxSize()
                .padding(start = 16.dp, end = 16.dp, top = if (tv) 12.dp else 18.dp, bottom = if (tv) 12.dp else 14.dp),
            verticalAlignment = Alignment.Bottom,
        ) {
            Box(
                Modifier
                    .width(posterWidth)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Surface1)
                    .border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(14.dp)),
            ) {
                AsyncImage(
                    model = movie.poster,
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            Spacer(Modifier.width(14.dp))
            Column(
                Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(5.dp),
            ) {
                Text(
                    text = "NỔI BẬT",
                    color = Gold,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.4.sp,
                )
                Text(
                    text = movie.title,
                    color = TextPrimary,
                    fontSize = if (tv) 22.sp else 19.sp,
                    fontWeight = FontWeight.ExtraBold,
                    lineHeight = if (tv) 27.sp else 24.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (movie.alias.isNotBlank()) {
                    Text(
                        text = movie.alias,
                        color = TextMuted,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                val meta = listOf(movie.year, movie.quality, movie.lang, movie.episode.orEmpty())
                    .filter { it.isNotBlank() && it != "null" }
                    .take(3)
                if (meta.isNotEmpty()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        meta.forEach { InfoChip(it) }
                    }
                }
                Spacer(Modifier.height(2.dp))
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    ActionButton(
                        text = "Phát ngay",
                        onClick = onPlay,
                        primary = true,
                        icon = Icons.Default.PlayArrow,
                        focusRequester = playFocusRequester,
                        onFocused = { onFocusKey("hero_play") },
                        height = 40.dp,
                        compact = true,
                    )
                    ActionButton(
                        text = "Chi tiết",
                        onClick = onDetail,
                        primary = false,
                        focusRequester = detailFocusRequester,
                        onFocused = { onFocusKey("hero_detail") },
                        height = 40.dp,
                        compact = true,
                    )
                }
            }
        }
    }
}

@Composable
private fun ShelfRow(
    shelf: Shelf,
    tv: Boolean,
    onMovie: (Movie) -> Unit,
    onSeeAll: () -> Unit,
    requesterFor: (String) -> FocusRequester = { FocusRequester() },
    onFocusKey: (String) -> Unit = {},
) {
    val seeAllKey = "seeall_${shelf.id}"
    Column(Modifier.padding(bottom = 8.dp)) {
        SectionTitle(
            text = shelf.label,
            action = "Xem tất cả",
            onAction = onSeeAll,
            actionFocusRequester = requesterFor(seeAllKey),
            onActionFocused = { onFocusKey(seeAllKey) },
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            itemsIndexed(shelf.items, key = { index, movie -> "${movie.url.ifBlank { movie.title }}#$index" }) { _, movie ->
                val focusKey = "movie_${shelf.id}_${movie.url.ifBlank { movie.title }}"
                PosterCard(
                    movie = movie,
                    onClick = { onMovie(movie) },
                    width = if (tv) 152.dp else 124.dp,
                    focusRequester = requesterFor(focusKey),
                    onFocused = { onFocusKey(focusKey) },
                )
            }
        }
    }
}

@Composable
private fun ContinueRow(
    entries: List<WatchEntry>,
    tv: Boolean,
    onContinue: (WatchEntry) -> Unit,
    requesterFor: (String) -> FocusRequester = { FocusRequester() },
    onFocusKey: (String) -> Unit = {},
) {
    Column(Modifier.padding(bottom = 8.dp)) {
        SectionTitle(text = "Xem tiếp")
        LazyRow(
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            itemsIndexed(entries, key = { index, entry -> "${entry.key}#$index" }) { _, entry ->
                val focusKey = "continue_${entry.key}"
                ContinueCard(
                    entry = entry,
                    onClick = { onContinue(entry) },
                    width = if (tv) 152.dp else 124.dp,
                    focusRequester = requesterFor(focusKey),
                    onFocused = { onFocusKey(focusKey) },
                )
            }
        }
    }
}

@Composable
private fun HomeSkeleton(modifier: Modifier = Modifier) {
    val alpha = rememberSkeletonAlpha()
    Column(
        modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState()),
    ) {
        Row(Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
            SkeletonBox(Modifier.width(116.dp).aspectRatio(2f / 3f), radius = 14.dp, alpha = alpha)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                SkeletonBox(Modifier.width(64.dp).height(10.dp), radius = 4.dp, alpha = alpha)
                SkeletonBox(Modifier.fillMaxWidth().height(20.dp), radius = 6.dp, alpha = alpha)
                SkeletonBox(Modifier.fillMaxWidth(0.8f).height(20.dp), radius = 6.dp, alpha = alpha)
                SkeletonBox(Modifier.fillMaxWidth(0.55f).height(12.dp), radius = 4.dp, alpha = alpha)
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SkeletonBox(Modifier.width(96.dp).height(40.dp), radius = 12.dp, alpha = alpha)
                    SkeletonBox(Modifier.width(72.dp).height(40.dp), radius = 12.dp, alpha = alpha)
                }
            }
        }
        Row(
            Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            repeat(4) { SkeletonBox(Modifier.width(74.dp).height(34.dp), radius = 50.dp, alpha = alpha) }
        }
        repeat(2) {
            Column(Modifier.padding(top = 14.dp)) {
                SkeletonBox(Modifier.padding(start = 16.dp).width(140.dp).height(18.dp), radius = 6.dp, alpha = alpha)
                Row(
                    Modifier.padding(start = 14.dp, top = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    repeat(3) {
                        Column(Modifier.width(124.dp)) {
                            SkeletonBox(Modifier.fillMaxWidth().aspectRatio(2f / 3f), radius = 12.dp, alpha = alpha)
                            SkeletonBox(Modifier.padding(top = 8.dp).fillMaxWidth(0.9f).height(12.dp), radius = 4.dp, alpha = alpha)
                            SkeletonBox(Modifier.padding(top = 6.dp).fillMaxWidth(0.55f).height(10.dp), radius = 4.dp, alpha = alpha)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun SearchTextField(
    query: String,
    onQueryChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    onSearch: (() -> Unit)? = null,
) {
    OutlinedTextField(
        value = query,
        onValueChange = onQueryChange,
        singleLine = true,
        placeholder = { Text("Nhập tên phim…", color = TextMuted) },
        shape = RoundedCornerShape(14.dp),
        colors = OutlinedTextFieldDefaults.colors(
            focusedBorderColor = Gold,
            unfocusedBorderColor = Stroke,
            cursorColor = Gold,
            focusedTextColor = TextPrimary,
            unfocusedTextColor = TextPrimary,
            focusedContainerColor = Bg,
            unfocusedContainerColor = Bg,
        ),
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(
            onSearch = { onSearch?.invoke() },
        ),
        modifier = modifier,
    )
}

@Composable
fun SearchDialog(onDismiss: () -> Unit, onSubmit: (String) -> Unit) {
    val context = LocalContext.current
    val tv = remember { isTelevision(context) }
    val fieldFocus = remember { FocusRequester() }
    val submitFocus = remember { FocusRequester() }
    val cancelFocus = remember { FocusRequester() }
    var query by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        delay(if (tv) 350 else 180)
        runCatching { fieldFocus.requestFocus() }
    }

    fun submit() {
        if (query.isNotBlank()) onSubmit(query.trim())
    }

    if (tv) {
        // TV: dialog riêng để D-pad điều khiển chắc chắn — gõ xong bấm OK là
        // tìm ngay, hoặc ▼ xuống nút Tìm / Huỷ; ▲ quay lại ô nhập.
        Dialog(
            onDismissRequest = onDismiss,
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            Column(
                modifier = Modifier
                    .width(640.dp)
                    .clip(RoundedCornerShape(22.dp))
                    .background(Surface1)
                    .border(1.dp, Stroke, RoundedCornerShape(22.dp))
                    .padding(26.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Search, contentDescription = null, tint = Gold)
                    Spacer(Modifier.width(8.dp))
                    Text("Tìm phim", color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 20.sp)
                }
                SearchTextField(
                    query = query,
                    onQueryChange = { query = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .focusRequester(fieldFocus)
                        .onPreviewKeyEvent { event ->
                            val native = event.nativeKeyEvent
                            if (native.action != AndroidKeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
                            when (native.keyCode) {
                                AndroidKeyEvent.KEYCODE_DPAD_DOWN -> {
                                    runCatching { (if (query.isNotBlank()) submitFocus else cancelFocus).requestFocus() }
                                    true
                                }
                                AndroidKeyEvent.KEYCODE_DPAD_CENTER,
                                AndroidKeyEvent.KEYCODE_ENTER,
                                AndroidKeyEvent.KEYCODE_NUMPAD_ENTER,
                                -> {
                                    submit()
                                    true
                                }
                                else -> false
                            }
                        },
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp, Alignment.End),
                ) {
                    ActionButton(
                        text = "Huỷ",
                        onClick = onDismiss,
                        primary = false,
                        height = 46.dp,
                        compact = true,
                        focusRequester = cancelFocus,
                        modifier = Modifier.onPreviewKeyEvent { event ->
                            val native = event.nativeKeyEvent
                            if (native.action == AndroidKeyEvent.ACTION_DOWN) {
                                when (native.keyCode) {
                                    AndroidKeyEvent.KEYCODE_DPAD_UP -> {
                                        runCatching { fieldFocus.requestFocus() }
                                        return@onPreviewKeyEvent true
                                    }
                                    AndroidKeyEvent.KEYCODE_DPAD_LEFT -> {
                                        if (query.isNotBlank()) {
                                            runCatching { submitFocus.requestFocus() }
                                            return@onPreviewKeyEvent true
                                        }
                                    }
                                }
                            }
                            false
                        },
                    )
                    ActionButton(
                        text = "Tìm",
                        onClick = ::submit,
                        primary = true,
                        enabled = query.isNotBlank(),
                        height = 46.dp,
                        compact = true,
                        focusRequester = submitFocus,
                        modifier = Modifier.onPreviewKeyEvent { event ->
                            val native = event.nativeKeyEvent
                            if (native.action == AndroidKeyEvent.ACTION_DOWN) {
                                when (native.keyCode) {
                                    AndroidKeyEvent.KEYCODE_DPAD_UP -> {
                                        runCatching { fieldFocus.requestFocus() }
                                        return@onPreviewKeyEvent true
                                    }
                                    AndroidKeyEvent.KEYCODE_DPAD_RIGHT -> {
                                        runCatching { cancelFocus.requestFocus() }
                                        return@onPreviewKeyEvent true
                                    }
                                }
                            }
                            false
                        },
                    )
                }
                Text(
                    text = "Gõ tên phim bằng bàn phím trên màn hình · OK để tìm · Back để đóng",
                    color = TextMuted,
                    fontSize = 12.sp,
                )
            }
        }
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Surface1,
        shape = RoundedCornerShape(22.dp),
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Search, contentDescription = null, tint = Gold)
                Spacer(Modifier.width(8.dp))
                Text("Tìm phim", color = TextPrimary, fontWeight = FontWeight.Bold, fontSize = 18.sp)
            }
        },
        text = {
            SearchTextField(
                query = query,
                onQueryChange = { query = it },
                modifier = Modifier
                    .fillMaxWidth()
                    .focusRequester(fieldFocus),
                onSearch = ::submit,
            )
        },
        confirmButton = {
            TextButton(
                onClick = { onSubmit(query.trim()) },
                enabled = query.isNotBlank(),
            ) {
                Text(
                    "Tìm",
                    color = if (query.isNotBlank()) Gold else TextMuted,
                    fontWeight = FontWeight.Bold,
                )
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Huỷ", color = TextMuted) }
        },
    )
}
