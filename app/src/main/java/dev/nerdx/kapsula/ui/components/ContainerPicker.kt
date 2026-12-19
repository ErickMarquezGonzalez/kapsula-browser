package dev.nerdx.kapsula.ui.components

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

/** Selección de contenedor: null = sin contenedor. */
sealed interface PickerChoice {
    data class Container(val id: String?) : PickerChoice
    data object Private : PickerChoice
    data object Temporary : PickerChoice
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ContainerPickerSheet(
    title: String,
    subtitle: String? = null,
    containers: List<ContainerEntity>,
    containersSupported: Boolean,
    showNoContainer: Boolean = true,
    showPrivate: Boolean = true,
    onPick: (PickerChoice) -> Unit,
    onManage: (() -> Unit)? = null,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding().verticalScroll(rememberScrollState()).padding(bottom = 12.dp)) {
            Text(title, fontFamily = Mono, color = K.Neon, fontSize = 16.sp, modifier = Modifier.padding(horizontal = 20.dp))
            if (subtitle != null) {
                Text(
                    subtitle, color = K.TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.padding(horizontal = 20.dp, vertical = 2.dp),
                )
            }
            Spacer(Modifier.padding(4.dp))
            if (showNoContainer) {
                PickerRow(ContainerVisuals.look(null, false, emptyMap())) { onPick(PickerChoice.Container(null)) }
            }
            if (containersSupported) {
                containers.forEach { c ->
                    PickerRow(ContainerVisuals.look(c.id, false, mapOf(c.id to c))) { onPick(PickerChoice.Container(c.id)) }
                }
                if (showPrivate) {
                    HorizontalDivider(color = K.Line, modifier = Modifier.padding(vertical = 4.dp))
                    PickerRow(ContainerVisuals.look(null, true, emptyMap())) { onPick(PickerChoice.Private) }
                    PickerRow(ContainerVisuals.Look("Contenedor temporal (se borra al cerrar)", K.TextDim, ContainerVisuals.icon("timer"))) {
                        onPick(PickerChoice.Temporary)
                    }
                }
            } else {
                Text(
                    "Contenedores no disponibles: tu versión de WebView no soporta perfiles múltiples.",
                    color = K.Amber, fontSize = 12.sp, modifier = Modifier.padding(20.dp),
                )
            }
            if (onManage != null && containersSupported) {
                HorizontalDivider(color = K.Line, modifier = Modifier.padding(vertical = 4.dp))
                Row(
                    Modifier.fillMaxWidth().clickable(onClick = onManage).padding(horizontal = 20.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Settings, null, tint = K.TextDim)
                    Spacer(Modifier.width(16.dp))
                    Text("Gestionar contenedores", color = K.TextDim)
                }
            }
        }
    }
}

@Composable
private fun PickerRow(look: ContainerVisuals.Look, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ContainerBadge(look, size = 30.dp)
        Spacer(Modifier.width(16.dp))
        Text(look.name, color = K.Text, fontSize = 16.sp)
    }
}
