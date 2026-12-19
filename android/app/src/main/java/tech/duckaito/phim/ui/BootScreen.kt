package tech.duckaito.phim.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.delay

/**
 * Màn hình chờ khi app tự đăng nhập bằng key nhúng sẵn.
 * Không có ô nhập key; nếu lỗi mạng chỉ hiện nút Thử lại.
 */
@Composable
fun BootScreen(error: String?, busy: Boolean, onRetry: () -> Unit) {
    val retryFocus = remember { FocusRequester() }

    LaunchedEffect(error) {
        if (error != null) {
            delay(400)
            runCatching { retryFocus.requestFocus() }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Bg),
    ) {
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0f to Color(0xFF1A1409),
                        0.45f to Bg,
                        1f to Bg,
                    )
                ),
        )
        Column(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            Wordmark(size = 36.sp)
            Text(
                text = "Phim từ 500phim, phát trong player sạch.",
                color = TextMuted,
                fontSize = 14.sp,
                modifier = Modifier.padding(top = 12.dp),
            )

            if (error == null) {
                CircularProgressIndicator(
                    color = Gold,
                    strokeWidth = 3.dp,
                    modifier = Modifier
                        .padding(top = 34.dp)
                        .size(32.dp),
                )
                Text(
                    text = "Đang kết nối…",
                    color = TextMuted,
                    fontSize = 13.sp,
                    modifier = Modifier.padding(top = 14.dp),
                )
            } else {
                Text(
                    text = error,
                    color = Danger,
                    fontSize = 13.sp,
                    textAlign = TextAlign.Center,
                    lineHeight = 19.sp,
                    modifier = Modifier
                        .padding(top = 28.dp)
                        .widthIn(max = 520.dp)
                        .fillMaxWidth(),
                )
                ActionButton(
                    text = "Thử lại",
                    onClick = onRetry,
                    enabled = !busy,
                    focusRequester = retryFocus,
                    height = 48.dp,
                    modifier = Modifier
                        .padding(top = 22.dp)
                        .widthIn(max = 280.dp)
                        .fillMaxWidth(),
                )
            }
        }
    }
}
