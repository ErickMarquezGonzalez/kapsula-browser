package dev.nerdx.kapsula.ui.components

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Public
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.sin
import kotlin.random.Random

val FireOrange = Color(0xFFFF6A00)
private val FireYellow = Color(0xFFFFE066)
private val FireRed = Color(0xFFFF2D00)

/** Petición de animación: [action] se ejecuta detrás de las llamas, a mitad de la animación. */
class FireRequest(val action: () -> Unit, val message: String?) {
    val id = System.nanoTime()
}

@Composable
fun FireButton(onClick: () -> Unit) {
    val t = rememberInfiniteTransition(label = "flicker")
    val s by t.animateFloat(0.92f, 1.06f, infiniteRepeatable(tween(700), RepeatMode.Reverse), label = "s")
    IconButton(onClick = onClick) {
        Icon(Icons.Filled.LocalFireDepartment, "Limpiar contenedor", tint = FireOrange, modifier = Modifier.scale(s))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FireSheet(
    look: ContainerVisuals.Look,
    isPrivate: Boolean,
    site: String?,
    onClearContainer: (alsoHistory: Boolean) -> Unit,
    onClearSite: (alsoHistory: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var alsoHistory by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Filled.LocalFireDepartment, null, tint = FireOrange, modifier = Modifier.size(28.dp))
                Spacer(Modifier.width(10.dp))
                Text("Limpiar datos", color = K.Text, fontSize = 18.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
                Spacer(Modifier.width(10.dp))
                ContainerChip(look)
            }
            Spacer(Modifier.height(16.dp))
            FireOption(
                title = if (isPrivate) "Cerrar y borrar la sesión privada" else "Limpiar este contenedor",
                subtitle = if (isPrivate) "Cierra todas las pestañas privadas y borra su perfil temporal."
                else "Cierra sus pestañas y borra cookies, almacenamiento, caché y service workers de «${look.name}». " +
                    "Se conservan el contenedor, su color y sus reglas.",
                icon = Icons.Filled.LocalFireDepartment,
                color = FireOrange,
            ) { onClearContainer(alsoHistory) }
            if (site != null) {
                Spacer(Modifier.height(10.dp))
                FireOption(
                    title = "Limpiar solo este sitio",
                    subtitle = "Borra cookies y datos de $site únicamente en «${look.name}» y recarga la pestaña.",
                    icon = Icons.Filled.Public,
                    color = K.Amber,
                ) { onClearSite(alsoHistory) }
            }
            if (!isPrivate) {
                Spacer(Modifier.height(8.dp))
                Row(
                    Modifier.fillMaxWidth().clickable { alsoHistory = !alsoHistory },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(alsoHistory, { alsoHistory = it }, colors = CheckboxDefaults.colors(checkedColor = FireOrange))
                    Text("Borrar también el historial de este contenedor", color = K.Text, fontSize = 14.sp)
                }
            }
            Spacer(Modifier.height(6.dp))
            Text("Los demás contenedores y sus sesiones no se tocan.", color = K.TextDim, fontSize = 12.sp, fontFamily = Mono)
        }
    }
}

@Composable
private fun FireOption(title: String, subtitle: String, icon: androidx.compose.ui.graphics.vector.ImageVector, color: Color, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(color.copy(alpha = 0.10f))
            .border(1.dp, color.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = color)
        Spacer(Modifier.width(12.dp))
        Column {
            Text(title, color = color, fontSize = 16.sp, fontFamily = Mono)
            Text(subtitle, color = K.TextDim, fontSize = 12.sp)
        }
    }
}

/** Diálogo de limpieza desde la pantalla de contenedores (uno o todos). */
@Composable
fun FireConfirmDialog(
    title: String,
    text: String,
    historyLabel: String,
    onConfirm: (alsoHistory: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var alsoHistory by remember { mutableStateOf(false) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = K.SurfaceHigh,
        icon = { Icon(Icons.Filled.LocalFireDepartment, null, tint = FireOrange) },
        title = { Text(title, fontFamily = Mono) },
        text = {
            Column {
                Text(text)
                Spacer(Modifier.height(8.dp))
                Row(Modifier.clickable { alsoHistory = !alsoHistory }, verticalAlignment = Alignment.CenterVertically) {
                    Checkbox(alsoHistory, { alsoHistory = it }, colors = CheckboxDefaults.colors(checkedColor = FireOrange))
                    Text(historyLabel)
                }
            }
        },
        confirmButton = { TextButton(onClick = { onConfirm(alsoHistory) }) { Text("Limpiar", color = FireOrange) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancelar") } },
    )
}

private class Ember(
    val x: Float, val speed: Float, val size: Float, val wobble: Float, val delay: Float,
)

/** Llamas que suben y cubren la pantalla mientras se borra la sesión. */
@Composable
fun FireOverlay(request: FireRequest, onFinished: () -> Unit) {
    val progress = remember(request.id) { Animatable(0f) }
    val embers = remember(request.id) {
        List(110) {
            Ember(Random.nextFloat(), 0.7f + Random.nextFloat() * 0.8f, 10f + Random.nextFloat() * 34f, Random.nextFloat() * 6.28f, Random.nextFloat() * 0.35f)
        }
    }
    LaunchedEffect(request.id) {
        launch { delay(700); runCatching { request.action() } }
        progress.animateTo(1f, tween(1700, easing = LinearEasing))
        onFinished()
    }
    Box(Modifier.fillMaxSize().pointerInput(request.id) { awaitPointerEventScope { while (true) awaitPointerEvent().changes.forEach { it.consume() } } }) {
        Canvas(Modifier.fillMaxSize()) {
            val p = progress.value
            val rise = (p / 0.5f).coerceIn(0f, 1f)
            val fade = if (p < 0.62f) 1f else (1f - (p - 0.62f) / 0.38f).coerceIn(0f, 1f)
            // Fondo oscuro que tapa la página mientras se limpia.
            drawRect(K.Bg.copy(alpha = (rise * 0.9f).coerceAtMost(0.9f) * fade))
            val top = size.height * (1f - rise * 1.25f)
            drawRect(
                Brush.verticalGradient(
                    0f to Color.Transparent,
                    0.3f to FireRed.copy(alpha = 0.55f * fade),
                    0.7f to FireOrange.copy(alpha = 0.85f * fade),
                    1f to FireYellow.copy(alpha = 0.95f * fade),
                    startY = top, endY = size.height,
                ),
            )
            for (e in embers) {
                val t = ((p - e.delay) / (1f - e.delay)).coerceIn(0f, 1f)
                if (t <= 0f) continue
                val y = size.height * (1.05f - t * e.speed * 1.25f)
                val x = size.width * e.x + sin(t * 9f + e.wobble) * 22.dp.toPx()
                val r = e.size * (1f - t * 0.55f) * density / 2f
                val c = lerp(FireYellow, FireRed, t).copy(alpha = (1f - t) * fade)
                drawCircle(Brush.radialGradient(listOf(c, Color.Transparent), center = Offset(x, y), radius = r * 2f), radius = r * 2f, center = Offset(x, y))
            }
        }
        if (request.message != null && progress.value in 0.35f..0.9f) {
            Text(
                request.message, color = Color.White, fontFamily = Mono, fontSize = 18.sp,
                modifier = Modifier.align(Alignment.Center),
            )
        }
    }
}
