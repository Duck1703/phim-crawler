package tech.duckaito.phim.ui

import android.graphics.Bitmap
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import kotlinx.coroutines.delay
import tech.duckaito.phim.data.TvPair

/**
 * Màn hình QR trên TV: điện thoại quét mã là mở trang web chọn phim, chạm phim
 * trên điện thoại thì TV tự phát. Bố cục ngang để vừa màn hình TV 16:9 (540dp).
 */
@Composable
fun TvPairScreen(
    pair: TvPair?,
    error: String?,
    phoneConnected: Boolean,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val tv = remember { isTelevision(context) }
    val closeFocus = remember { FocusRequester() }

    BackHandler(onBack = onBack)

    LaunchedEffect(Unit) {
        delay(350)
        runCatching { closeFocus.requestFocus() }
    }

    Box(Modifier.fillMaxSize().background(Bg)) {
        Row(
            modifier = Modifier
                .fillMaxSize()
                .systemBarsPadding()
                .padding(
                    horizontal = if (tv) 48.dp else 22.dp,
                    vertical = if (tv) 16.dp else 24.dp,
                ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(if (tv) 42.dp else 24.dp),
        ) {
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(if (tv) 14.dp else 16.dp),
            ) {
                Text(
                    text = "ĐIỀU KHIỂN BẰNG ĐIỆN THOẠI",
                    color = Gold,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.6.sp,
                )
                Text(
                    text = "Chọn phim trên điện thoại",
                    color = TextPrimary,
                    fontSize = if (tv) 30.sp else 25.sp,
                    fontWeight = FontWeight.ExtraBold,
                    lineHeight = if (tv) 36.sp else 31.sp,
                )
                Text(
                    text = "Quét mã QR bằng camera điện thoại — iPhone hay Android đều được. " +
                        "Chạm vào phim trên trang mở ra là TV tự phát.",
                    color = TextSecondary,
                    fontSize = if (tv) 15.sp else 14.sp,
                    lineHeight = if (tv) 23.sp else 21.sp,
                )

                statusCard(
                    text = when {
                        error != null && pair == null -> "Không kết nối được máy chủ — đang thử lại…"
                        pair == null -> "Đang tạo mã QR…"
                        phoneConnected -> "Điện thoại đã kết nối — chọn phim trên điện thoại để phát"
                        else -> "Đang chờ điện thoại quét mã…"
                    },
                    connected = phoneConnected,
                )

                pair?.let { current ->
                    Text(
                        text = current.url.removePrefix("https://").removePrefix("http://"),
                        color = TextMuted,
                        fontFamily = FontFamily.Monospace,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }

                Spacer(Modifier.height(2.dp))
                ActionButton(
                    text = "Đóng",
                    onClick = onBack,
                    primary = false,
                    compact = true,
                    height = 42.dp,
                    focusRequester = closeFocus,
                )
            }

            Box(
                modifier = Modifier
                    .size(if (tv) 336.dp else 270.dp)
                    .clip(RoundedCornerShape(24.dp))
                    .background(if (pair != null) Color.White else Surface1)
                    .border(
                        width = 1.dp,
                        color = if (pair != null) Color.Transparent else Stroke,
                        shape = RoundedCornerShape(24.dp),
                    )
                    .padding(if (pair != null) 14.dp else 20.dp),
                contentAlignment = Alignment.Center,
            ) {
                if (pair != null) {
                    val bitmap = remember(pair.url) { qrBitmap(pair.url, 900) }
                    if (bitmap != null) {
                        Image(
                            bitmap = bitmap.asImageBitmap(),
                            contentDescription = "Mã QR mở trang chọn phim trên điện thoại",
                            contentScale = ContentScale.Fit,
                            filterQuality = FilterQuality.None,
                            modifier = Modifier.fillMaxSize(),
                        )
                    } else {
                        Text(
                            text = "Không tạo được mã QR.\nMở trên điện thoại:\n${pair.url}",
                            color = Color.Black,
                            fontSize = 12.sp,
                            lineHeight = 17.sp,
                        )
                    }
                } else {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        CircularProgressIndicator(
                            color = Gold,
                            strokeWidth = 2.dp,
                            modifier = Modifier.size(26.dp),
                        )
                        Text(
                            text = "Đang tạo mã QR…",
                            color = TextSecondary,
                            fontSize = 13.sp,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun statusCard(text: String, connected: Boolean) {
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(Surface1)
            .border(1.dp, if (connected) Color(0x5546C46A) else Stroke, RoundedCornerShape(14.dp))
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(
            Modifier
                .size(9.dp)
                .clip(CircleShape)
                .background(if (connected) Color(0xFF6FD184) else Gold),
        )
        Text(
            text = text,
            color = if (connected) Color(0xFFC8F2D0) else TextSecondary,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
            lineHeight = 19.sp,
        )
    }
}

private fun qrBitmap(text: String, size: Int): Bitmap? {
    return runCatching {
        val hints = mapOf(
            EncodeHintType.MARGIN to 1,
            EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
            EncodeHintType.CHARACTER_SET to "UTF-8",
        )
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, hints)
        val pixels = IntArray(size * size)
        for (y in 0 until size) {
            val offset = y * size
            for (x in 0 until size) {
                pixels[offset + x] = if (matrix[x, y]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt()
            }
        }
        Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
    }.getOrNull()
}
