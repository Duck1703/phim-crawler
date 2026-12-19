package tech.duckaito.phim.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

val Bg = Color(0xFF07080B)
val Surface1 = Color(0xFF11141B)
val Surface2 = Color(0xFF1A1E28)
val Surface3 = Color(0xFF242A37)
val Stroke = Color(0xFF232936)
val Gold = Color(0xFFF0B85A)
val GoldDeep = Color(0xFFD89B3A)
val GoldSoft = Color(0x33F0B85A)
val TextPrimary = Color(0xFFF4F5F7)
val TextSecondary = Color(0xFFC5CAD4)
val TextMuted = Color(0xFF8D95A3)
val Danger = Color(0xFFE56B6F)

private val scheme = darkColorScheme(
    primary = Gold,
    onPrimary = Bg,
    secondary = Gold,
    onSecondary = Bg,
    background = Bg,
    onBackground = TextPrimary,
    surface = Surface1,
    onSurface = TextPrimary,
    surfaceVariant = Surface2,
    onSurfaceVariant = TextMuted,
    outline = Stroke,
    error = Danger,
)

private val typography = Typography(
    headlineSmall = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Bold, lineHeight = 28.sp),
    titleLarge = TextStyle(fontSize = 19.sp, fontWeight = FontWeight.Bold, lineHeight = 25.sp),
    titleMedium = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontSize = 12.sp, lineHeight = 17.sp),
    labelLarge = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold, lineHeight = 18.sp),
)

@Composable
fun PhimTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, typography = typography, content = content)
}
