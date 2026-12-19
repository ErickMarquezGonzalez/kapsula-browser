package dev.nerdx.kapsula.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.RemoveModerator
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

enum class ShieldState { On, OffForSite, OffGlobal }

fun shieldColor(state: ShieldState): Color = when (state) {
    ShieldState.On -> K.Neon
    ShieldState.OffForSite -> K.Amber
    ShieldState.OffGlobal -> K.TextDim
}

@Composable
fun ShieldButton(state: ShieldState, count: Int, onClick: () -> Unit) {
    val color = shieldColor(state)
    IconButton(onClick = onClick) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                if (state == ShieldState.On) Icons.Filled.Shield else Icons.Filled.RemoveModerator,
                "Escudo", tint = color, modifier = Modifier.size(24.dp),
            )
            if (state == ShieldState.On && count > 0) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 9.dp, y = (-6).dp)
                        .widthIn(min = 16.dp)
                        .height(14.dp)
                        .background(K.Bg, RoundedCornerShape(7.dp))
                        .padding(horizontal = 3.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(if (count > 999) "999+" else "$count", color = color, fontSize = 9.sp, fontFamily = Mono, maxLines = 1)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ShieldPanel(
    site: String,
    state: ShieldState,
    blockedCount: Int,
    onToggleSite: (Boolean) -> Unit,
    onOpenSettings: () -> Unit,
    onDismiss: () -> Unit,
) {
    val color = shieldColor(state)
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding().padding(horizontal = 20.dp).padding(bottom = 16.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(if (state == ShieldState.On) Icons.Filled.Shield else Icons.Filled.RemoveModerator, null, tint = color, modifier = Modifier.size(28.dp))
                Spacer(Modifier.width(12.dp))
                Column {
                    Text("Protección de rastreo", color = K.Text, fontSize = 17.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
                    Text(site, color = K.Text, fontFamily = Mono, fontSize = 14.sp)
                }
            }
            Spacer(Modifier.height(16.dp))
            Text(
                when (state) {
                    ShieldState.On -> "$blockedCount anuncios y rastreadores bloqueados en esta página"
                    ShieldState.OffForSite -> "El bloqueo está desactivado en este sitio"
                    ShieldState.OffGlobal -> "El bloqueador está desactivado en los ajustes"
                },
                color = K.TextDim, fontSize = 13.sp,
            )
            Spacer(Modifier.height(12.dp))
            Row(
                Modifier.fillMaxWidth().clickable(enabled = state != ShieldState.OffGlobal) { onToggleSite(state != ShieldState.On) },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text("Bloquear anuncios en este sitio", color = K.Text, fontSize = 15.sp)
                    Text("Se aplica en todos los contenedores. La página se recarga.", color = K.TextDim, fontSize = 12.sp)
                }
                Switch(
                    checked = state == ShieldState.On,
                    onCheckedChange = { onToggleSite(it) },
                    enabled = state != ShieldState.OffGlobal,
                    colors = SwitchDefaults.colors(checkedThumbColor = K.OnAccent, checkedTrackColor = K.Neon),
                )
            }
            Spacer(Modifier.height(8.dp))
            Text(
                "Ajustes del bloqueador",
                color = K.Cyan, fontSize = 14.sp,
                modifier = Modifier.clickable(onClick = onOpenSettings).padding(vertical = 10.dp),
            )
        }
    }
}
