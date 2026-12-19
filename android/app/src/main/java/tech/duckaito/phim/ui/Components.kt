package tech.duckaito.phim.ui

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.itemsIndexed
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import tech.duckaito.phim.data.Movie
import tech.duckaito.phim.data.WatchEntry
import tech.duckaito.phim.data.remainingLabel

@Composable
fun Wordmark(size: TextUnit = 23.sp) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape((size.value * 0.3f).dp))
                .background(Brush.horizontalGradient(listOf(Gold, GoldDeep)))
                .padding(horizontal = (size.value * 0.3f).dp, vertical = (size.value * 0.08f).dp),
        ) {
            Text(
                text = "500",
                color = Bg,
                fontWeight = FontWeight.ExtraBold,
                fontSize = size * 0.82f,
                letterSpacing = (-0.5).sp,
            )
        }
        Spacer(Modifier.width((size.value * 0.22f).dp))
        Text(
            text = "phim",
            color = TextPrimary,
            fontWeight = FontWeight.ExtraBold,
            fontSize = size,
            letterSpacing = (-0.5).sp,
        )
    }
}

@Composable
fun AppTopBar(
    title: String,
    onBack: (() -> Unit)? = null,
    actions: @Composable RowScope.() -> Unit = {},
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (onBack != null) {
            TopBarIcon(Icons.AutoMirrored.Filled.ArrowBack, "Quay lại", onBack)
            Spacer(Modifier.width(2.dp))
        }
        if (title == "500phim" && onBack == null) {
            Box(Modifier.padding(start = 8.dp)) { Wordmark() }
            Spacer(Modifier.weight(1f))
        } else {
            Text(
                text = title,
                color = TextPrimary,
                fontWeight = FontWeight.Bold,
                fontSize = 18.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier
                    .weight(1f)
                    .padding(start = if (onBack != null) 4.dp else 10.dp),
            )
        }
        actions()
    }
}

@Composable
fun TopBarIcon(
    icon: ImageVector,
    description: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    tint: Color = TextPrimary,
    focusRequester: FocusRequester? = null,
    onFocused: (() -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val bg by animateColorAsState(if (focused) Surface2 else Surface1, label = "topIconBg")
    val edge by animateColorAsState(if (focused) Gold else Stroke, label = "topIconEdge")
    var m = modifier
    if (focusRequester != null) m = m.focusRequester(focusRequester)
    IconButton(
        onClick = onClick,
        modifier = m
            .size(44.dp)
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused?.invoke()
            }
            .clip(CircleShape)
            .background(bg)
            .border(if (focused) 2.dp else 1.dp, edge, CircleShape),
    ) {
        Icon(icon, contentDescription = description, tint = tint, modifier = Modifier.size(22.dp))
    }
}

@Composable
fun PosterCard(
    movie: Movie,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp? = null,
    focusRequester: FocusRequester? = null,
    onFocused: (() -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) 1.04f else 1f, label = "posterScale")
    val shape = RoundedCornerShape(14.dp)
    var base = if (width != null) modifier.width(width) else modifier.fillMaxWidth()
    if (focusRequester != null) base = base.focusRequester(focusRequester)

    Column(
        modifier = base
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused?.invoke()
            }
            .clip(shape)
            .background(if (focused) Surface2 else Color.Transparent)
            .border(
                width = if (focused) 2.dp else 0.dp,
                color = if (focused) Gold else Color.Transparent,
                shape = shape,
            )
            .clickable(onClick = onClick)
            .padding(5.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(Surface1),
        ) {
            AsyncImage(
                model = movie.poster,
                contentDescription = movie.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.62f to Color.Transparent,
                            1f to Color(0xAA000000),
                        )
                    ),
            )
            val quality = movie.quality.trim()
            if (quality.isNotBlank() && !quality.equals("null", ignoreCase = true)) {
                Box(
                    Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xB307080B))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    Text(
                        text = quality,
                        color = Gold,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                    )
                }
            }
            val episode = movie.episode?.trim().orEmpty()
            if (episode.isNotBlank() && !episode.equals("null", ignoreCase = true)) {
                Box(
                    Modifier
                        .align(Alignment.BottomEnd)
                        .padding(6.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xCC07080B))
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                ) {
                    Text(
                        text = episode,
                        color = TextPrimary,
                        fontSize = 10.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.widthIn(max = 88.dp),
                    )
                }
            }
        }
        Text(
            text = movie.title,
            color = TextPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = 17.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp),
        )
        if (movie.meta.isNotBlank()) {
            Text(
                text = movie.meta,
                color = TextMuted,
                fontSize = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 3.dp, start = 2.dp, end = 2.dp, bottom = 3.dp),
            )
        }
    }
}

@Composable
fun MovieGrid(
    movies: List<Movie>,
    onMovie: (Movie) -> Unit,
    modifier: Modifier = Modifier,
    footer: (@Composable () -> Unit)? = null,
    gridState: LazyGridState = rememberLazyGridState(),
    onLoadMore: (() -> Unit)? = null,
) {
    val tv = isTelevision(LocalContext.current)
    val firstFocus = remember { FocusRequester() }
    var firstFocused by remember { mutableStateOf(false) }
    // TV: tự đưa focus vào phim đầu tiên để remote dùng được ngay, không bị kẹt.
    LaunchedEffect(tv, movies.isNotEmpty()) {
        if (!tv || movies.isEmpty() || firstFocused) return@LaunchedEffect
        repeat(8) {
            delay(180)
            if (firstFocused) return@LaunchedEffect
            runCatching { firstFocus.requestFocus() }
        }
    }
    // Tự tải trang tiếp theo khi cuộn/focus tới gần cuối danh sách (đỡ phải bấm "Tải thêm").
    val loadMore by rememberUpdatedState(onLoadMore)
    LaunchedEffect(gridState, onLoadMore != null) {
        if (onLoadMore == null) return@LaunchedEffect
        snapshotFlow {
            val lastIndex = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: -1
            lastIndex >= 0 && lastIndex >= movies.size - 5
        }
            .distinctUntilChanged()
            .collect { nearEnd -> if (nearEnd) loadMore?.invoke() }
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (tv) 152.dp else 108.dp),
        state = gridState,
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 32.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = modifier.fillMaxSize(),
    ) {
        // Key kèm vị trí: nguồn có thể trả phim trùng giữa các trang, nếu chỉ
        // dùng URL làm key LazyGrid sẽ crash khi tải thêm.
        itemsIndexed(movies, key = { index, movie -> "${movie.url.ifBlank { movie.title }}#$index" }) { index, movie ->
            PosterCard(
                movie = movie,
                onClick = { onMovie(movie) },
                focusRequester = if (index == 0) firstFocus else null,
                onFocused = if (index == 0) ({ firstFocused = true }) else null,
            )
        }
        if (footer != null) {
            item(span = { GridItemSpan(maxLineSpan) }) { footer() }
        }
    }
}

/** Thẻ phim xem dở: giống PosterCard nhưng có thanh tiến độ và tập đang xem. */
@Composable
fun ContinueCard(
    entry: WatchEntry,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp? = null,
    focusRequester: FocusRequester? = null,
    onFocused: (() -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) 1.04f else 1f, label = "continueScale")
    val shape = RoundedCornerShape(14.dp)
    var base = if (width != null) modifier.width(width) else modifier.fillMaxWidth()
    if (focusRequester != null) base = base.focusRequester(focusRequester)
    val meta = listOf(
        entry.episodeLabel.takeIf { it.isNotBlank() },
        when {
            entry.durationMs > 0L -> "còn ${remainingLabel(entry.remainingMs)}"
            entry.year.isNotBlank() -> entry.year
            else -> null
        },
    ).filterNotNull().joinToString(" · ")

    Column(
        modifier = base
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused?.invoke()
            }
            .clip(shape)
            .background(if (focused) Surface2 else Color.Transparent)
            .border(
                width = if (focused) 2.dp else 0.dp,
                color = if (focused) Gold else Color.Transparent,
                shape = shape,
            )
            .clickable(onClick = onClick)
            .padding(5.dp),
    ) {
        Box(
            Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(Surface1),
        ) {
            AsyncImage(
                model = entry.poster,
                contentDescription = entry.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            Box(
                Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            0.6f to Color.Transparent,
                            1f to Color(0xAA000000),
                        )
                    ),
            )
            Box(
                Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .height(4.dp)
                    .background(Color(0x66000000)),
            ) {
                if (entry.progress > 0f) {
                    Box(
                        Modifier
                            .fillMaxWidth(entry.progress)
                            .height(4.dp)
                            .background(Gold),
                    )
                }
            }
        }
        Text(
            text = entry.title.ifBlank { "Phim" },
            color = TextPrimary,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            lineHeight = 17.sp,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(top = 8.dp, start = 2.dp, end = 2.dp),
        )
        if (meta.isNotBlank()) {
            Text(
                text = meta,
                color = TextMuted,
                fontSize = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(top = 3.dp, start = 2.dp, end = 2.dp, bottom = 3.dp),
            )
        }
    }
}

@Composable
fun rememberSkeletonAlpha(): Float {
    val transition = rememberInfiniteTransition(label = "skeleton")
    val alpha by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0.8f,
        animationSpec = infiniteRepeatable(
            animation = tween(850, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse,
        ),
        label = "skeletonAlpha",
    )
    return alpha
}

@Composable
fun SkeletonBox(
    modifier: Modifier = Modifier,
    radius: Dp = 12.dp,
    alpha: Float = 0.5f,
) {
    Box(
        modifier
            .clip(RoundedCornerShape(radius))
            .background(Surface2.copy(alpha = alpha)),
    )
}

@Composable
fun GridSkeleton(
    modifier: Modifier = Modifier,
    count: Int = 12,
) {
    val tv = isTelevision(LocalContext.current)
    val alpha = rememberSkeletonAlpha()
    LazyVerticalGrid(
        columns = GridCells.Adaptive(if (tv) 152.dp else 108.dp),
        contentPadding = PaddingValues(start = 14.dp, end = 14.dp, top = 6.dp, bottom = 32.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = modifier.fillMaxSize(),
        userScrollEnabled = false,
    ) {
        items(count) {
            Column {
                SkeletonBox(Modifier.fillMaxWidth().aspectRatio(2f / 3f), radius = 12.dp, alpha = alpha)
                SkeletonBox(Modifier.padding(top = 8.dp).fillMaxWidth(0.85f).height(12.dp), radius = 4.dp, alpha = alpha)
                SkeletonBox(Modifier.padding(top = 6.dp).fillMaxWidth(0.5f).height(10.dp), radius = 4.dp, alpha = alpha)
            }
        }
    }
}

@Composable
fun Pill(
    text: String,
    selected: Boolean = false,
    onClick: () -> Unit,
    focusRequester: FocusRequester? = null,
    onFocused: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(50)
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused) 1.05f else 1f, label = "pillScale")
    val bg by animateColorAsState(if (selected) Gold else Surface2, label = "pillBg")
    var m = modifier
        .graphicsLayer {
            scaleX = scale
            scaleY = scale
        }
        .onFocusChanged {
            focused = it.isFocused
            if (it.isFocused) onFocused?.invoke()
        }
    if (focusRequester != null) m = m.focusRequester(focusRequester)
    m = m
        .clip(shape)
        .background(bg)
        .border(
            width = if (focused || selected) 2.dp else 1.dp,
            color = when {
                focused -> Color.White
                selected -> Gold
                else -> Stroke
            },
            shape = shape,
        )
        .clickable(onClick = onClick)

    Box(m.padding(horizontal = 14.dp, vertical = 8.dp)) {
        Text(
            text = text,
            color = if (selected) Bg else TextPrimary,
            fontSize = 13.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
            maxLines = 1,
        )
    }
}

@Composable
fun ActionButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    primary: Boolean = true,
    icon: ImageVector? = null,
    enabled: Boolean = true,
    focusRequester: FocusRequester? = null,
    onFocusChange: ((Boolean) -> Unit)? = null,
    onFocused: (() -> Unit)? = null,
    height: Dp = 52.dp,
    compact: Boolean = false,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(if (compact) 12.dp else 16.dp)
    var m = modifier
    if (focusRequester != null) m = m.focusRequester(focusRequester)
    m = m
        .height(height)
        .clip(shape)
        .then(
            when {
                primary && enabled -> Modifier.background(
                    Brush.horizontalGradient(listOf(Gold, GoldDeep)),
                    shape,
                )
                !primary -> Modifier
                    .background(Surface2, shape)
                    .border(1.dp, Stroke, shape)
                else -> Modifier
            }
        )
        .onFocusChanged {
            focused = it.isFocused
            onFocusChange?.invoke(it.isFocused)
            if (it.isFocused) onFocused?.invoke()
        }
        .border(
            width = if (focused) 2.dp else 0.dp,
            color = if (focused) Color.White else Color.Transparent,
            shape = shape,
        )

    Button(
        onClick = onClick,
        enabled = enabled,
        shape = shape,
        contentPadding = PaddingValues(
            horizontal = if (compact) 12.dp else 18.dp,
            vertical = 0.dp,
        ),
        colors = ButtonDefaults.buttonColors(
            containerColor = Color.Transparent,
            contentColor = if (primary) Bg else TextPrimary,
            disabledContainerColor = Surface2,
            disabledContentColor = TextMuted,
        ),
        modifier = m,
    ) {
        if (icon != null) {
            Icon(
                icon,
                contentDescription = null,
                modifier = Modifier.size(if (compact) 18.dp else 21.dp),
            )
            Spacer(Modifier.width(6.dp))
        }
        Text(
            text = text,
            fontWeight = FontWeight.Bold,
            fontSize = if (compact) 13.sp else 16.sp,
            maxLines = 1,
        )
    }
}

@Composable
fun InfoChip(text: String) {
    Box(
        Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(Surface2)
            .border(1.dp, Stroke, RoundedCornerShape(8.dp))
            .padding(horizontal = 9.dp, vertical = 5.dp),
    ) {
        Text(
            text = text,
            color = TextSecondary,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
        )
    }
}

@Composable
fun LoadingBox(modifier: Modifier = Modifier, text: String = "Đang tải…") {
    Box(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.Center,
    ) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            CircularProgressIndicator(color = Gold, strokeWidth = 3.dp, modifier = Modifier.size(30.dp))
            Text(text, color = TextMuted, fontSize = 13.sp, modifier = Modifier.padding(top = 14.dp))
        }
    }
}

@Composable
fun ErrorBox(message: String, onRetry: (() -> Unit)? = null, modifier: Modifier = Modifier) {
    val tv = isTelevision(LocalContext.current)
    val retryFocus = remember { FocusRequester() }
    LaunchedEffect(onRetry, tv) {
        if (onRetry != null && tv) {
            delay(350)
            runCatching { retryFocus.requestFocus() }
        }
    }

    Box(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .padding(horizontal = 20.dp, vertical = 12.dp)
                .fillMaxWidth()
                .widthIn(max = 520.dp)
                .clip(RoundedCornerShape(18.dp))
                .background(Surface1)
                .border(1.dp, Stroke, RoundedCornerShape(18.dp))
                .padding(22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Icon(
                Icons.Default.Warning,
                contentDescription = null,
                tint = Danger,
                modifier = Modifier.size(28.dp),
            )
            Text(
                text = message,
                color = TextSecondary,
                fontSize = 14.sp,
                lineHeight = 20.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(top = 10.dp),
            )
            if (onRetry != null) {
                Spacer(Modifier.height(16.dp))
                ActionButton(
                    text = "Thử lại",
                    onClick = onRetry,
                    primary = true,
                    focusRequester = retryFocus,
                    height = 44.dp,
                    compact = true,
                    modifier = Modifier.widthIn(min = 120.dp),
                )
            }
        }
    }
}

@Composable
fun SectionTitle(
    text: String,
    action: String? = null,
    onAction: (() -> Unit)? = null,
    actionFocusRequester: FocusRequester? = null,
    onActionFocused: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 8.dp, top = 10.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .width(4.dp)
                .height(18.dp)
                .clip(RoundedCornerShape(2.dp))
                .background(Gold),
        )
        Spacer(Modifier.width(9.dp))
        Text(
            text = text,
            color = TextPrimary,
            fontWeight = FontWeight.Bold,
            fontSize = 17.sp,
            modifier = Modifier.weight(1f),
        )
        if (action != null && onAction != null) {
            TextAction(
                action,
                onAction,
                focusRequester = actionFocusRequester,
                onFocused = onActionFocused,
            )
        }
    }
}

@Composable
fun TextAction(
    text: String,
    onClick: () -> Unit,
    focusRequester: FocusRequester? = null,
    onFocused: (() -> Unit)? = null,
) {
    var focused by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(50)
    var m: Modifier = Modifier
    if (focusRequester != null) m = m.focusRequester(focusRequester)
    Box(
        m
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused?.invoke()
            }
            .clip(shape)
            .background(if (focused) Surface2 else Color.Transparent)
            .border(
                width = if (focused) 2.dp else 0.dp,
                color = if (focused) Gold else Color.Transparent,
                shape = shape,
            )
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
    ) {
        Text(
            text = text,
            color = Gold,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
    }
}

@Composable
fun DividerLine() {
    Box(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .height(1.dp)
            .background(Stroke),
    )
}
