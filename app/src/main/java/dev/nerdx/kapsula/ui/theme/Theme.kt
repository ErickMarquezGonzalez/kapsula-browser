package dev.nerdx.kapsula.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

/**
 * Colores de Kapsula al estilo de Firefox (Photon), claro u oscuro. Son getters sobre un estado observable:
 * al cambiar de tema se recompone todo lo que los lee, también fuera de MaterialTheme.
 * Los nombres antiguos (Neon, Cyan…) se conservan: Neon/Cyan son ahora el color de acento.
 */
object K {
    var dark by mutableStateOf(false)

    private fun c(light: Long, dark: Long) = Color(if (this.dark) dark else light)

    val Bg get() = c(0xFFF9F9FB, 0xFF2B2A33)          // fondo de pantallas y página de inicio
    val Frame get() = c(0xFFF0F0F4, 0xFF1C1B22)       // barras del navegador
    val Surface get() = c(0xFFFFFFFF, 0xFF42414D)     // tarjetas, hojas, menús
    val SurfaceHigh get() = c(0xFFF0F0F4, 0xFF52525E) // campos, botones secundarios
    val Field get() = c(0xFFF0F0F4, 0xFF1C1B22)       // barra de direcciones
    val Line get() = c(0xFFE0E0E6, 0xFF52525E)
    val Text get() = c(0xFF15141A, 0xFFFBFBFE)
    val TextDim get() = c(0xFF5B5B66, 0xFFBFBFC9)
    val Accent get() = c(0xFF0061E0, 0xFF00DDFF)
    val OnAccent get() = c(0xFFFFFFFF, 0xFF15141A)
    val Neon get() = Accent
    val Cyan get() = Accent
    val Magenta get() = c(0xFFC50080, 0xFFFF6BBA)
    val Amber get() = c(0xFFC45A27, 0xFFFFBD4F)
    val Red get() = c(0xFFD7264C, 0xFFFF848B)
    val Ok get() = c(0xFF017A40, 0xFF54FFBD)
    val Private get() = c(0xFF8000D7, 0xFFC689FF)
}

/** Letra normal en toda la interfaz (antes era monoespaciada). */
val Mono: FontFamily = FontFamily.Default

/** Monoespaciada solo para código (herramientas de desarrollador, editor de scripts). */
val Code: FontFamily = FontFamily.Monospace

val MonoSmall = TextStyle(fontFamily = Code, fontSize = 12.sp)

private val base = Typography()
private val typography = base.copy(
    titleLarge = base.titleLarge.copy(fontWeight = FontWeight.SemiBold, fontSize = 20.sp),
    titleMedium = base.titleMedium.copy(fontWeight = FontWeight.SemiBold),
)

/** theme: "system", "light" o "dark" (Ajustes → Apariencia). */
@Composable
fun KapsulaTheme(theme: String = "system", onDarkChanged: (Boolean) -> Unit = {}, content: @Composable () -> Unit) {
    val dark = when (theme) {
        "light" -> false
        "dark" -> true
        else -> isSystemInDarkTheme()
    }
    if (K.dark != dark) K.dark = dark
    SideEffect { onDarkChanged(dark) }
    val scheme = if (dark) darkColorScheme(
        primary = K.Accent, onPrimary = K.OnAccent, secondary = K.Accent, onSecondary = K.OnAccent,
        tertiary = K.Magenta, background = K.Bg, onBackground = K.Text, surface = K.Bg, onSurface = K.Text,
        surfaceVariant = K.SurfaceHigh, onSurfaceVariant = K.TextDim, surfaceContainer = K.Surface,
        surfaceContainerHigh = K.Surface, surfaceContainerHighest = K.SurfaceHigh, surfaceContainerLow = K.Surface,
        surfaceContainerLowest = K.Bg, outline = K.Line, outlineVariant = K.Line, error = K.Red,
    ) else lightColorScheme(
        primary = K.Accent, onPrimary = K.OnAccent, secondary = K.Accent, onSecondary = K.OnAccent,
        tertiary = K.Magenta, background = K.Bg, onBackground = K.Text, surface = K.Bg, onSurface = K.Text,
        surfaceVariant = K.SurfaceHigh, onSurfaceVariant = K.TextDim, surfaceContainer = K.Surface,
        surfaceContainerHigh = K.Surface, surfaceContainerHighest = K.SurfaceHigh, surfaceContainerLow = K.Surface,
        surfaceContainerLowest = K.Bg, outline = K.Line, outlineVariant = K.Line, error = K.Red,
    )
    MaterialTheme(colorScheme = scheme, typography = typography, content = content)
}
