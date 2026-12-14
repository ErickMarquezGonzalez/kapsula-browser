package dev.nerdx.kapsula.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

object K {
    val Bg = Color(0xFF07090A)
    val Surface = Color(0xFF0E1214)
    val SurfaceHigh = Color(0xFF161C1F)
    val Line = Color(0xFF1F2A2E)
    val Neon = Color(0xFF39FF14)
    val Cyan = Color(0xFF00E5FF)
    val Magenta = Color(0xFFFF2BD6)
    val Amber = Color(0xFFFFB000)
    val Red = Color(0xFFFF3B5C)
    val Text = Color(0xFFD7FFD9)
    val TextDim = Color(0xFF7C918A)
    val Private = Color(0xFFB388FF)
}

val Mono = FontFamily.Monospace

private val colors = darkColorScheme(
    primary = K.Neon,
    onPrimary = Color.Black,
    secondary = K.Cyan,
    onSecondary = Color.Black,
    tertiary = K.Magenta,
    background = K.Bg,
    onBackground = K.Text,
    surface = K.Surface,
    onSurface = K.Text,
    surfaceVariant = K.SurfaceHigh,
    onSurfaceVariant = K.TextDim,
    surfaceContainer = K.Surface,
    surfaceContainerHigh = K.SurfaceHigh,
    surfaceContainerHighest = K.SurfaceHigh,
    surfaceContainerLow = K.Surface,
    surfaceContainerLowest = K.Bg,
    outline = K.Line,
    outlineVariant = K.Line,
    error = K.Red,
)

private val base = Typography()
private val typography = base.copy(
    headlineLarge = base.headlineLarge.copy(fontFamily = Mono, fontWeight = FontWeight.Bold),
    headlineMedium = base.headlineMedium.copy(fontFamily = Mono, fontWeight = FontWeight.Bold),
    headlineSmall = base.headlineSmall.copy(fontFamily = Mono, fontWeight = FontWeight.Bold),
    titleLarge = base.titleLarge.copy(fontFamily = Mono, fontWeight = FontWeight.Bold, fontSize = 20.sp),
    titleMedium = base.titleMedium.copy(fontFamily = Mono, fontWeight = FontWeight.SemiBold),
    titleSmall = base.titleSmall.copy(fontFamily = Mono),
    labelLarge = base.labelLarge.copy(fontFamily = Mono),
)

val MonoSmall = TextStyle(fontFamily = Mono, fontSize = 12.sp)

@Composable
fun KapsulaTheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = colors, typography = typography, content = content)
}
