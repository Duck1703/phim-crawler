package tech.duckaito.phim.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.net.Uri
import android.util.TypedValue
import android.view.KeyEvent
import android.view.View
import androidx.activity.compose.BackHandler
import androidx.annotation.OptIn
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.KeyEvent as ComposeKeyEvent
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import tech.duckaito.phim.data.Api
import tech.duckaito.phim.data.Mask
import tech.duckaito.phim.data.Movie
import tech.duckaito.phim.data.WatchEntry
import tech.duckaito.phim.data.WatchProgress
import java.util.Locale

private val SPEED_STEPS = listOf(1f, 1.25f, 1.5f, 1.75f, 2f)
private const val SEEK_STEP_MS = 10_000L
private const val RESUME_MIN_MS = 10_000L
private const val RESUME_END_MARGIN_MS = 15_000L
private const val BANNER_BAND = 0.15f

private enum class TvControl { Back, Rewind, PlayPause, Forward, Speed, Next }

private val TV_HANDLED_KEYS = setOf(
    KeyEvent.KEYCODE_DPAD_LEFT,
    KeyEvent.KEYCODE_DPAD_RIGHT,
    KeyEvent.KEYCODE_DPAD_UP,
    KeyEvent.KEYCODE_DPAD_DOWN,
    KeyEvent.KEYCODE_DPAD_CENTER,
    KeyEvent.KEYCODE_ENTER,
    KeyEvent.KEYCODE_NUMPAD_ENTER,
    KeyEvent.KEYCODE_BUTTON_A,
    KeyEvent.KEYCODE_MENU,
    KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE,
    KeyEvent.KEYCODE_HEADSETHOOK,
    KeyEvent.KEYCODE_MEDIA_PLAY,
    KeyEvent.KEYCODE_MEDIA_PAUSE,
    KeyEvent.KEYCODE_MEDIA_REWIND,
    KeyEvent.KEYCODE_MEDIA_FAST_FORWARD,
    KeyEvent.KEYCODE_MEDIA_NEXT,
    KeyEvent.KEYCODE_MEDIA_PREVIOUS,
)

@OptIn(UnstableApi::class)
@Composable
fun PlayerScreen(
    api: Api,
    url: String,
    kind: String,
    referer: String,
    movie: Movie? = null,
    resumeKey: String = "",
    server: String = "",
    episodeLabel: String = "",
    masks: List<Mask> = emptyList(),
    nextEpisodeLabel: String = "",
    onNextEpisode: (() -> Unit)? = null,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val tv = remember { isTelevision(context) }
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val dataSource = remember { OkHttpDataSource.Factory(api.client) }
    val mediaSourceFactory = remember(dataSource) { DefaultMediaSourceFactory(dataSource) }
    val progressStore = remember { WatchProgress(context) }
    val prefs = remember { context.getSharedPreferences("phim", Context.MODE_PRIVATE) }
    val tvRootFocus = remember { FocusRequester() }

    var speed by remember {
        val saved = prefs.getFloat("player_speed", 1f)
        mutableFloatStateOf(if (saved in SPEED_STEPS) saved else 1f)
    }
    var isPlaying by remember { mutableStateOf(false) }
    var playerState by remember { mutableIntStateOf(Player.STATE_IDLE) }
    var positionMs by remember { mutableLongStateOf(0L) }
    var durationMs by remember { mutableLongStateOf(0L) }
    var tvPanelVisible by remember { mutableStateOf(false) }
    var tvSelected by remember { mutableIntStateOf(2) }
    var tvInteraction by remember { mutableIntStateOf(0) }
    var showTvIntro by remember { mutableStateOf(tv) }

    // Nút Back trên remote TV có thể bị PlayerView giữ lại; bắt trực tiếp ở
    // tầng view để luôn quay về màn hình chi tiết. Cử chỉ back trên điện thoại
    // đi qua BackHandler của Compose.
    val player = remember {
        ExoPlayer.Builder(context)
            .setMediaSourceFactory(mediaSourceFactory)
            // Nút tua trên điều khiển mặc định (điện thoại) cũng tua 10 giây
            // cho khớp với phím trái/phải trên remote TV.
            .setSeekBackIncrementMs(SEEK_STEP_MS)
            .setSeekForwardIncrementMs(SEEK_STEP_MS)
            .build()
            .apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(),
                    true,
                )
                // Rút tai nghe thì tự tạm dừng thay vì phát oang lên loa ngoài.
                setHandleAudioBecomingNoisy(true)
                playbackParameters = PlaybackParameters(speed)
                trackSelectionParameters = trackSelectionParameters
                    .buildUpon()
                    .setPreferredTextLanguage("vi")
                    .setSelectUndeterminedTextLanguage(true)
                    .build()
            }
    }

    var errorText by remember { mutableStateOf<String?>(null) }
    var attempt by remember { mutableIntStateOf(0) }
    // Đồng bộ với thanh điều khiển của PlayerView: chạm màn hình / bấm OK thì
    // hiện nút Back, ẩn cùng lúc với thanh điều khiển.
    var controlsVisible by remember { mutableStateOf(false) }
    var seekHint by remember { mutableStateOf<String?>(null) }
    var hintToken by remember { mutableIntStateOf(0) }
    var ended by remember { mutableStateOf(false) }
    var adMasked by remember { mutableStateOf(false) }
    var videoAspect by remember { mutableFloatStateOf(16f / 9f) }
    var playerView by remember { mutableStateOf<PlayerView?>(null) }

    val retryFocus = remember { FocusRequester() }
    val backFocus = remember { FocusRequester() }
    val replayFocus = remember { FocusRequester() }
    val nextFocus = remember { FocusRequester() }
    val hasNext = onNextEpisode != null
    val tvControls = remember(hasNext) {
        buildList {
            add(TvControl.Back)
            add(TvControl.Rewind)
            add(TvControl.PlayPause)
            add(TvControl.Forward)
            add(TvControl.Speed)
            if (hasNext) add(TvControl.Next)
        }
    }

    fun saveProgress() {
        if (resumeKey.isBlank() || movie == null) return
        val duration = player.duration.let { if (it > 0L) it else 0L }
        val position = player.currentPosition.coerceAtLeast(0L)
        if (position < RESUME_MIN_MS) return
        if (duration > 0L && position >= duration - RESUME_END_MARGIN_MS) {
            progressStore.remove(resumeKey)
            return
        }
        progressStore.save(
            WatchEntry(
                key = resumeKey,
                movieUrl = movie.url.ifBlank { resumeKey },
                server = server,
                title = movie.title,
                poster = movie.poster,
                year = movie.year,
                quality = movie.quality,
                lang = movie.lang,
                episodeLabel = episodeLabel,
                positionMs = position,
                durationMs = duration,
                updatedAt = System.currentTimeMillis(),
            )
        )
    }

    fun showHint(text: String, ms: Long = 1200L) {
        seekHint = text
        val token = ++hintToken
        scope.launch {
            delay(ms)
            if (hintToken == token) seekHint = null
        }
    }

    fun seekBy(deltaMs: Long) {
        if (player.playbackState == Player.STATE_ENDED) return
        val duration = player.duration.takeIf { it > 0L }
        val target = (player.currentPosition + deltaMs).coerceIn(0L, duration ?: Long.MAX_VALUE)
        player.seekTo(target)
        positionMs = target
        durationMs = duration ?: 0L
        val arrow = if (deltaMs >= 0) "⏩" else "⏪"
        val time = if (duration != null) {
            "${formatTime(target)} / ${formatTime(duration)}"
        } else {
            formatTime(target)
        }
        showHint("$arrow ${deltaMs / 1000} giây · $time")
    }

    fun togglePlayback(announce: Boolean) {
        if (player.isPlaying) {
            player.pause()
            if (announce) showHint("⏸ Đã tạm dừng")
        } else {
            player.play()
            if (announce) showHint("▶ Đang phát")
        }
    }

    fun cycleSpeed() {
        val next = SPEED_STEPS[(SPEED_STEPS.indexOf(speed) + 1) % SPEED_STEPS.size]
        speed = next
        player.playbackParameters = PlaybackParameters(next)
        prefs.edit().putFloat("player_speed", next).apply()
    }

    val exitPlayer: () -> Unit = {
        saveProgress()
        onBack()
    }
    val currentExit by rememberUpdatedState(exitPlayer)
    BackHandler(onBack = exitPlayer)

    fun openTvPanel() {
        positionMs = player.currentPosition.coerceAtLeast(0L)
        durationMs = player.duration.takeIf { it > 0L } ?: 0L
        tvSelected = tvControls.indexOf(TvControl.PlayPause).coerceAtLeast(0)
        tvPanelVisible = true
        tvInteraction++
    }

    fun activateTvControl(control: TvControl?) {
        when (control) {
            TvControl.Back -> exitPlayer()
            TvControl.Rewind -> seekBy(-SEEK_STEP_MS)
            TvControl.PlayPause -> togglePlayback(announce = false)
            TvControl.Forward -> seekBy(SEEK_STEP_MS)
            TvControl.Speed -> cycleSpeed()
            TvControl.Next -> {
                saveProgress()
                onNextEpisode?.invoke()
            }
            null -> Unit
        }
    }

    // Toàn bộ phím remote TV được xử lý ở đây khi player đang giữ focus, để
    // không phụ thuộc vào bộ điều khiển mặc định nhỏ bé của PlayerView:
    // - Bình thường: ◀ ▶ tua 10 giây, OK/Menu mở bảng điều khiển, Play/Pause.
    // - Khi bảng mở: ◀ ▶ chọn nút, OK xác nhận, ▲ ẩn bảng, Back thoát.
    fun handleTvKey(event: ComposeKeyEvent): Boolean {
        val native = event.nativeKeyEvent
        val keyCode = native.keyCode
        if (keyCode == KeyEvent.KEYCODE_BACK) {
            if (native.action == KeyEvent.ACTION_DOWN) exitPlayer()
            return true
        }
        if (errorText != null || ended) return false
        if (native.action != KeyEvent.ACTION_DOWN) return keyCode in TV_HANDLED_KEYS
        showTvIntro = false
        when (keyCode) {
            KeyEvent.KEYCODE_DPAD_LEFT -> {
                if (tvPanelVisible) {
                    val size = tvControls.size
                    if (size > 0) tvSelected = (tvSelected - 1 + size) % size
                    tvInteraction++
                } else {
                    seekBy(-SEEK_STEP_MS)
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_RIGHT -> {
                if (tvPanelVisible) {
                    val size = tvControls.size
                    if (size > 0) tvSelected = (tvSelected + 1) % size
                    tvInteraction++
                } else {
                    seekBy(SEEK_STEP_MS)
                }
                return true
            }
            KeyEvent.KEYCODE_DPAD_UP -> {
                if (tvPanelVisible) {
                    tvPanelVisible = false
                    return true
                }
                return false
            }
            KeyEvent.KEYCODE_DPAD_DOWN -> {
                return tvPanelVisible
            }
            KeyEvent.KEYCODE_DPAD_CENTER,
            KeyEvent.KEYCODE_ENTER,
            KeyEvent.KEYCODE_NUMPAD_ENTER,
            KeyEvent.KEYCODE_BUTTON_A,
            KeyEvent.KEYCODE_MENU,
            -> {
                if (tvPanelVisible) {
                    activateTvControl(tvControls.getOrNull(tvSelected))
                    tvInteraction++
                } else {
                    openTvPanel()
                }
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
                togglePlayback(announce = !tvPanelVisible)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PLAY -> {
                player.play()
                if (!tvPanelVisible) showHint("▶ Đang phát")
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                player.pause()
                if (!tvPanelVisible) showHint("⏸ Đã tạm dừng")
                return true
            }
            KeyEvent.KEYCODE_MEDIA_REWIND -> {
                seekBy(-SEEK_STEP_MS)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                seekBy(SEEK_STEP_MS)
                return true
            }
            KeyEvent.KEYCODE_MEDIA_NEXT -> {
                if (hasNext) {
                    saveProgress()
                    onNextEpisode?.invoke()
                }
                return true
            }
            KeyEvent.KEYCODE_MEDIA_PREVIOUS -> return true
            else -> return false
        }
    }

    DisposableEffect(player) {
        val listener = object : Player.Listener {
            override fun onIsPlayingChanged(playing: Boolean) {
                isPlaying = playing
            }

            override fun onPlayerError(error: PlaybackException) {
                errorText = playbackErrorText(error)
            }

            override fun onPlaybackStateChanged(playbackState: Int) {
                playerState = playbackState
                when (playbackState) {
                    Player.STATE_READY -> {
                        errorText = null
                        ended = false
                    }
                    Player.STATE_ENDED -> {
                        ended = true
                        adMasked = false
                        tvPanelVisible = false
                        if (resumeKey.isNotBlank()) progressStore.remove(resumeKey)
                    }
                    Player.STATE_BUFFERING -> ended = false
                }
            }

            override fun onVideoSizeChanged(videoSize: VideoSize) {
                val rotated = videoSize.unappliedRotationDegrees == 90 || videoSize.unappliedRotationDegrees == 270
                val rawWidth = if (rotated) videoSize.height else videoSize.width
                val rawHeight = if (rotated) videoSize.width else videoSize.height
                val width = rawWidth * videoSize.pixelWidthHeightRatio
                if (width > 0f && rawHeight > 0) videoAspect = width / rawHeight
            }
        }
        player.addListener(listener)
        onDispose {
            saveProgress()
            player.removeListener(listener)
            player.release()
        }
    }

    // Lưu tiến độ định kỳ để tắt app đột ngột vẫn không mất mốc xem dở.
    LaunchedEffect(player) {
        while (isActive) {
            delay(5000)
            if (player.isPlaying) saveProgress()
        }
    }

    // Về màn hình chính / chuyển app khác: lưu mốc rồi tạm dừng, không để tiếng
    // phim tiếp tục chạy nền.
    DisposableEffect(lifecycleOwner, player) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) {
                saveProgress()
                player.pause()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Phim ngang: xoay máy và ẩn thanh hệ thống khi đang xem, trả lại khi thoát.
    // TV vốn đã nằm ngang nên không đụng tới orientation.
    DisposableEffect(activity) {
        val window = activity?.window
        val controller = window?.let { WindowCompat.getInsetsController(it, it.decorView) }
        val original = activity?.requestedOrientation
        if (!tv) activity?.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        controller?.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller?.hide(WindowInsetsCompat.Type.systemBars())
        onDispose {
            controller?.show(WindowInsetsCompat.Type.systemBars())
            if (!tv) {
                // Trả UNSPECIFIED không đủ chắc khi máy đang nằm phẳng (cảm biến
                // không xác định hướng) — display giữ nguyên ngang. Đặt thẳng PORTRAIT.
                val restore = if (original == null || original == ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED) {
                    ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                } else {
                    original
                }
                activity?.requestedOrientation = restore
            }
        }
    }

    // Báo lỗi: TV đưa focus vào nút Thử lại; kết thúc phim: focus nút Xem lại.
    LaunchedEffect(errorText) {
        if (errorText != null && tv) {
            delay(280)
            runCatching { retryFocus.requestFocus() }
        }
    }
    LaunchedEffect(ended) {
        if (ended && errorText == null && tv) {
            delay(280)
            runCatching { if (hasNext) nextFocus.requestFocus() else replayFocus.requestFocus() }
        }
    }
    // TV: đưa focus vào gốc player để remote điều khiển được ngay từ đầu.
    LaunchedEffect(tv) {
        if (!tv) return@LaunchedEffect
        delay(90)
        runCatching { tvRootFocus.requestFocus() }
        delay(4600)
        showTvIntro = false
    }
    // Tự ẩn bảng điều khiển TV sau ít giây không thao tác.
    LaunchedEffect(tvPanelVisible, tvInteraction) {
        if (tvPanelVisible) {
            delay(6500)
            tvPanelVisible = false
        }
    }
    // Cập nhật thanh tiến độ của bảng điều khiển TV.
    LaunchedEffect(tv, tvPanelVisible) {
        if (!tv) return@LaunchedEffect
        while (isActive) {
            if (tvPanelVisible) {
                positionMs = player.currentPosition.coerceAtLeast(0L)
                durationMs = player.duration.takeIf { it > 0L } ?: 0L
            }
            delay(250)
        }
    }

    LaunchedEffect(url, kind, attempt) {
        errorText = null
        ended = false
        adMasked = false
        tvPanelVisible = false
        val saved = if (resumeKey.isNotBlank()) progressStore.get(resumeKey) else null
        val resumePos = saved?.takeIf { entry ->
            entry.positionMs >= RESUME_MIN_MS &&
                (entry.durationMs <= 0L || entry.positionMs < entry.durationMs - RESUME_END_MARGIN_MS)
        }?.positionMs ?: 0L
        // Tập đã có phụ đề Việt dựng sẵn trên máy chủ thì gắn luôn vào player.
        val hasSubs = if (resumeKey.isNotBlank()) api.hasSubs(resumeKey) else false
        val itemBuilder = MediaItem.Builder()
            .setUri(api.proxyUrl(url, referer))
        if (kind.equals("hls", ignoreCase = true)) {
            itemBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
        }
        if (hasSubs) {
            itemBuilder.setSubtitleConfigurations(
                listOf(
                    MediaItem.SubtitleConfiguration.Builder(Uri.parse(api.subsFileUrl(resumeKey)))
                        .setMimeType(MimeTypes.TEXT_VTT)
                        .setLanguage("vi")
                        .setLabel("Tiếng Việt")
                        .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
                        .build()
                )
            )
        }
        // DefaultMediaSourceFactory mới ghép được phụ đề rời khai báo trong
        // MediaItem vào nguồn HLS/progressive; dựng thẳng HlsMediaSource sẽ mất
        // danh sách subtitleConfigurations.
        val source = mediaSourceFactory.createMediaSource(itemBuilder.build())
        player.setMediaSource(source, resumePos)
        player.prepare()
        player.playbackParameters = PlaybackParameters(speed)
        player.playWhenReady = true
    }

    // Che dải banner quảng cáo in sẵn trong khung hình (giống bản web).
    LaunchedEffect(player, masks) {
        if (masks.isEmpty()) {
            adMasked = false
            return@LaunchedEffect
        }
        while (isActive) {
            val t = player.currentPosition / 1000.0
            val inside = player.playbackState != Player.STATE_IDLE &&
                t >= 0 && masks.any { t >= it.start - 0.2 && t <= it.end + 0.2 }
            if (inside != adMasked) adMasked = inside
            delay(200)
        }
    }

    BoxWithConstraints(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .then(
                if (tv) {
                    Modifier
                        .onKeyEvent { event -> handleTvKey(event) }
                        .focusRequester(tvRootFocus)
                        .focusable()
                } else {
                    Modifier
                }
            ),
    ) {
        AndroidView(
            factory = { ctx ->
                PlayerView(ctx).apply {
                    playerView = this
                    this.player = player
                    keepScreenOn = true
                    subtitleView?.apply {
                        setApplyEmbeddedStyles(false)
                        setApplyEmbeddedFontSizes(false)
                        setStyle(
                            CaptionStyleCompat(
                                android.graphics.Color.WHITE,
                                android.graphics.Color.TRANSPARENT,
                                android.graphics.Color.TRANSPARENT,
                                CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                                android.graphics.Color.BLACK,
                                null,
                            )
                        )
                        setFixedTextSize(TypedValue.COMPLEX_UNIT_DIP, if (tv) 26f else 20f)
                        setBottomPaddingFraction(0.06f)
                    }
                    if (tv) {
                        // TV dùng bảng điều khiển riêng to rõ, điều khiển hoàn
                        // toàn bằng D-pad; tắt bộ điều khiển mặc định để không
                        // còn các nút nhỏ khó bấm và focus nhảy lộn xộn.
                        useController = false
                        isFocusable = false
                        isFocusableInTouchMode = false
                        setShowBuffering(PlayerView.SHOW_BUFFERING_NEVER)
                    } else {
                        useController = true
                        // Không hiện tiêu đề/nút nào đè lên phim. Chạm màn hình
                        // mới hiện thanh điều khiển, rồi tự ẩn.
                        controllerAutoShow = false
                        controllerShowTimeoutMs = 3000
                        setControllerVisibilityListener(PlayerView.ControllerVisibilityListener { visibility ->
                            controlsVisible = visibility == View.VISIBLE
                        })
                        setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
                        setOnKeyListener { _, keyCode, event ->
                            if (keyCode == KeyEvent.KEYCODE_BACK) {
                                // Back: xử lý ngay lúc DOWN, không chờ UP (UP có
                                // thể không tới sau khi view đã tiêu thụ DOWN).
                                if (event.action == KeyEvent.ACTION_DOWN) currentExit()
                                return@setOnKeyListener true
                            }
                            if (event.action != KeyEvent.ACTION_DOWN) return@setOnKeyListener false
                            when (keyCode) {
                                KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> {
                                    seekBy(-SEEK_STEP_MS)
                                    true
                                }
                                KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                                    seekBy(SEEK_STEP_MS)
                                    true
                                }
                                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, KeyEvent.KEYCODE_HEADSETHOOK -> {
                                    if (player.isPlaying) player.pause() else player.play()
                                    true
                                }
                                KeyEvent.KEYCODE_MEDIA_PLAY -> {
                                    player.play()
                                    true
                                }
                                KeyEvent.KEYCODE_MEDIA_PAUSE -> {
                                    player.pause()
                                    true
                                }
                                else -> false
                            }
                        }
                        post {
                            requestFocus()
                            hideController()
                        }
                    }
                }
            },
            modifier = Modifier.fillMaxSize(),
        )

        // Dải che banner quảng cáo nằm trong vùng hình thật của video (không che
        // thanh đen letterbox nếu phim không cùng tỉ lệ màn hình).
        if (adMasked && errorText == null && !ended) {
            val cw = maxWidth.value
            val ch = maxHeight.value
            var fitW = cw
            var fitH = ch
            if (cw > 0f && ch > 0f && videoAspect > 0f) {
                if (cw / ch > videoAspect) {
                    fitH = ch
                    fitW = ch * videoAspect
                } else {
                    fitW = cw
                    fitH = cw / videoAspect
                }
            }
            Box(
                Modifier
                    .offset(x = ((cw - fitW) / 2f).dp, y = ((ch - fitH) / 2f).dp)
                    .width(fitW.dp)
                    .height((fitH * BANNER_BAND).dp)
                    .background(Color(0xF507080B)),
            )
        }

        if (!tv && controlsVisible && errorText == null && !ended) {
            IconButton(
                onClick = exitPlayer,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(14.dp)
                    .background(Color(0x99000000), CircleShape)
                    .border(1.dp, Color(0x33FFFFFF), CircleShape),
            ) {
                Icon(
                    Icons.AutoMirrored.Filled.ArrowBack,
                    contentDescription = "Quay lại",
                    tint = Color.White,
                )
            }
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(14.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color(0x99000000))
                    .border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(50))
                    .clickable { cycleSpeed() }
                    .padding(horizontal = 14.dp, vertical = 10.dp),
            ) {
                Text(
                    text = formatSpeed(speed),
                    color = if (speed == 1f) Color.White else Gold,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
        }

        if (tv && playerState == Player.STATE_BUFFERING && errorText == null && !ended &&
            seekHint == null
        ) {
            CircularProgressIndicator(
                color = Gold,
                strokeWidth = 3.dp,
                modifier = Modifier.align(Alignment.Center).size(46.dp),
            )
        }

        if (tv && !tvPanelVisible && !isPlaying && playerState == Player.STATE_READY &&
            errorText == null && !ended && seekHint == null
        ) {
            Text(
                text = "⏸ Đã tạm dừng · bấm OK để mở điều khiển",
                color = TextPrimary,
                fontSize = 16.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(50))
                    .background(Color(0xCC11141B))
                    .border(1.dp, Stroke, RoundedCornerShape(50))
                    .padding(horizontal = 22.dp, vertical = 12.dp),
            )
        }

        if (tv && showTvIntro && !tvPanelVisible && errorText == null && !ended) {
            Text(
                text = "◀ ▶ tua 10 giây · OK mở điều khiển · Back thoát",
                color = TextPrimary,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(bottom = 26.dp)
                    .clip(RoundedCornerShape(50))
                    .background(Color(0xCC11141B))
                    .border(1.dp, Stroke, RoundedCornerShape(50))
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            )
        }

        if (tv && tvPanelVisible && errorText == null && !ended) {
            val progress = if (durationMs > 0L) {
                (positionMs.toFloat() / durationMs.toFloat()).coerceIn(0f, 1f)
            } else {
                0f
            }
            val safeSelected = tvSelected.coerceIn(0, (tvControls.size - 1).coerceAtLeast(0))
            Column(
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .fillMaxWidth()
                    .padding(horizontal = 20.dp, vertical = 16.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color(0xEE11141B))
                    .border(1.dp, Stroke, RoundedCornerShape(18.dp))
                    .padding(horizontal = 18.dp, vertical = 14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (durationMs > 0L) {
                            "${formatTime(positionMs)} / ${formatTime(durationMs)}"
                        } else {
                            formatTime(positionMs)
                        },
                        color = TextPrimary,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Spacer(Modifier.weight(1f))
                    if (episodeLabel.isNotBlank()) {
                        Text(
                            text = episodeLabel,
                            color = Gold,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                }
                Box(
                    Modifier
                        .fillMaxWidth()
                        .height(5.dp)
                        .clip(RoundedCornerShape(3.dp))
                        .background(Color(0xFF2A2F3B)),
                ) {
                    Box(
                        Modifier
                            .fillMaxWidth(progress)
                            .height(5.dp)
                            .background(Gold),
                    )
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    tvControls.forEachIndexed { index, control ->
                        TvControlButton(
                            label = tvControlLabel(control, speed, isPlaying),
                            selected = index == safeSelected,
                            primary = control == TvControl.PlayPause,
                        )
                    }
                }
                Text(
                    text = "◀ ▶ chọn · OK xác nhận · ▲ ẩn bảng · Back thoát",
                    color = TextMuted,
                    fontSize = 11.sp,
                    modifier = Modifier.fillMaxWidth(),
                    textAlign = TextAlign.Center,
                )
            }
        }

        seekHint?.let { hint ->
            Text(
                text = hint,
                color = Color.White,
                fontSize = if (tv) 18.sp else 15.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .align(Alignment.Center)
                    .clip(RoundedCornerShape(50))
                    .background(Color(0xB3000000))
                    .padding(horizontal = 18.dp, vertical = 10.dp),
            )
        }

        errorText?.let { message ->
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(24.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color(0xE611141B))
                    .border(1.dp, Stroke, RoundedCornerShape(18.dp))
                    .padding(22.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "Không phát được phim",
                    color = Danger,
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    textAlign = TextAlign.Center,
                )
                Text(
                    text = message,
                    color = TextSecondary,
                    fontSize = 13.sp,
                    lineHeight = 19.sp,
                    textAlign = TextAlign.Center,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    ActionButton(
                        text = "Thử lại",
                        onClick = {
                            errorText = null
                            attempt++
                            if (tv) {
                                runCatching { tvRootFocus.requestFocus() }
                            } else {
                                playerView?.let { pv ->
                                    pv.post {
                                        pv.requestFocus()
                                        pv.hideController()
                                    }
                                }
                            }
                        },
                        primary = true,
                        focusRequester = retryFocus,
                        height = 44.dp,
                        compact = true,
                    )
                    ActionButton(
                        text = "Quay lại",
                        onClick = exitPlayer,
                        primary = false,
                        focusRequester = backFocus,
                        height = 44.dp,
                        compact = true,
                    )
                }
            }
        }

        if (ended && errorText == null) {
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(24.dp)
                    .clip(RoundedCornerShape(18.dp))
                    .background(Color(0xE611141B))
                    .border(1.dp, Stroke, RoundedCornerShape(18.dp))
                    .padding(22.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "Đã xem hết",
                    color = TextPrimary,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                )
                if (episodeLabel.isNotBlank()) {
                    Text(
                        text = episodeLabel,
                        color = TextSecondary,
                        fontSize = 13.sp,
                    )
                }
                if (hasNext) {
                    ActionButton(
                        text = if (nextEpisodeLabel.isNotBlank()) "Tập tiếp theo · $nextEpisodeLabel" else "Tập tiếp theo",
                        onClick = { onNextEpisode?.invoke() },
                        primary = true,
                        focusRequester = nextFocus,
                        height = 44.dp,
                        compact = true,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    ActionButton(
                        text = "Xem lại từ đầu",
                        onClick = {
                            ended = false
                            player.seekTo(0L)
                            player.play()
                            if (tv) {
                                runCatching { tvRootFocus.requestFocus() }
                            } else {
                                playerView?.let { pv -> pv.post { pv.requestFocus() } }
                            }
                        },
                        primary = !hasNext,
                        focusRequester = replayFocus,
                        height = 44.dp,
                        compact = true,
                    )
                    ActionButton(
                        text = "Quay lại",
                        onClick = exitPlayer,
                        primary = false,
                        height = 44.dp,
                        compact = true,
                    )
                }
            }
        }
    }
}

private fun formatSpeed(speed: Float): String =
    if (speed == speed.toInt().toFloat()) "${speed.toInt()}×" else "$speed×"

private fun tvControlLabel(control: TvControl, speed: Float, isPlaying: Boolean): String =
    when (control) {
        TvControl.Back -> "← Quay lại"
        TvControl.Rewind -> "−10 giây"
        TvControl.PlayPause -> if (isPlaying) "⏸ Tạm dừng" else "▶ Phát"
        TvControl.Forward -> "+10 giây"
        TvControl.Speed -> "Tốc độ ${formatSpeed(speed)}"
        TvControl.Next -> "Tập tiếp ▶"
    }

@Composable
private fun TvControlButton(label: String, selected: Boolean, primary: Boolean) {
    val shape = RoundedCornerShape(12.dp)
    val bg = when {
        primary -> Gold
        selected -> Surface3
        else -> Surface2
    }
    Box(
        Modifier
            .clip(shape)
            .background(bg)
            .border(if (selected) 2.dp else 1.dp, if (selected) Color.White else Stroke, shape)
            .padding(horizontal = 14.dp, vertical = 11.dp),
    ) {
        Text(
            text = label,
            color = if (primary) Bg else TextPrimary,
            fontSize = 14.sp,
            fontWeight = if (selected || primary) FontWeight.Bold else FontWeight.Medium,
            maxLines = 1,
        )
    }
}

private fun formatTime(ms: Long): String {
    val total = ms.coerceAtLeast(0L) / 1000L
    val h = total / 3600L
    val m = (total % 3600L) / 60L
    val s = total % 60L
    return if (h > 0) {
        String.format(Locale.US, "%d:%02d:%02d", h, m, s)
    } else {
        String.format(Locale.US, "%02d:%02d", m, s)
    }
}

private fun playbackErrorText(error: PlaybackException): String {
    val cause = error.cause
    val httpCode = (cause as? androidx.media3.datasource.HttpDataSource.InvalidResponseCodeException)?.responseCode
    return when (error.errorCode) {
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT ->
            "Không kết nối được tới máy chủ phim. Kiểm tra mạng rồi thử lại."
        PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS ->
            if (httpCode != null) {
                "Nguồn phim trả về lỗi HTTP $httpCode. Bản này có thể đang lỗi — thử lại hoặc quay lại chọn bản khác."
            } else {
                "Nguồn phim từ chối yêu cầu. Thử lại hoặc quay lại chọn bản khác."
            }
        PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND ->
            "Nguồn phim không còn tồn tại. Quay lại chọn bản khác."
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
        PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
        PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
        PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED ->
            "Nguồn phim bị lỗi định dạng nên không phát được."
        PlaybackException.ERROR_CODE_DECODING_FAILED,
        PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
        PlaybackException.ERROR_CODE_DECODER_INIT_FAILED ->
            "Thiết bị không giải mã được định dạng của phim này."
        else -> "Có lỗi khi phát phim (${error.errorCodeName})."
    }
}

private fun Context.findActivity(): Activity? {
    var ctx = this
    while (ctx is ContextWrapper) {
        if (ctx is Activity) return ctx
        ctx = ctx.baseContext
    }
    return null
}
