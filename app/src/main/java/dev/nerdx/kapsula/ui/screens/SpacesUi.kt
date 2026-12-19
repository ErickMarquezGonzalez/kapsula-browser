package dev.nerdx.kapsula.ui.screens

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.web.Space
import dev.nerdx.kapsula.web.Spaces
import java.util.UUID

/** Fila de espacios en el selector de pestañas: tocar cambia de espacio, mantener presionado lo edita. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun SpacesRow(vm: BrowserViewModel) {
    val tm = vm.tabs
    val containers by vm.containers.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<Space?>(null) }
    var creating by remember { mutableStateOf(false) }
    LazyRow(
        Modifier.fillMaxWidth().padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
    ) {
        items(tm.spaces, key = { it.id }) { sp ->
            val active = sp.id == tm.activeSpace
            val count = tm.tabs.count { tm.spaceOf(it) == sp.id }
            Row(
                Modifier
                    .clip(RoundedCornerShape(18.dp))
                    .background(if (active) Color(sp.color).copy(alpha = 0.18f) else K.Bg)
                    .border(1.dp, if (active) Color(sp.color) else K.Line, RoundedCornerShape(18.dp))
                    .combinedClickable(onClick = { tm.switchSpace(sp.id) }, onLongClick = { editing = sp })
                    .padding(horizontal = 12.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(8.dp).clip(CircleShape).background(Color(sp.color)))
                Spacer(Modifier.width(6.dp))
                Text("${sp.name} · $count", color = K.Text, fontSize = 13.sp)
            }
        }
        item {
            Row(
                Modifier
                    .clip(RoundedCornerShape(18.dp))
                    .border(1.dp, K.Line, RoundedCornerShape(18.dp))
                    .combinedClickable(onClick = { creating = true })
                    .padding(horizontal = 10.dp, vertical = 7.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Add, null, tint = K.Accent, modifier = Modifier.size(16.dp))
                Text("Espacio", color = K.Accent, fontSize = 13.sp)
            }
        }
    }
    if (tm.spaces.size > 1 || creating) {
        Text(
            "Mantén presionado un espacio para editarlo.",
            color = K.TextDim, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 16.dp),
        )
    }
    if (creating) {
        SpaceEditor(null, containers, onDismiss = { creating = false }, onDelete = null) { sp ->
            creating = false
            tm.saveSpaces(tm.spaces + sp)
            tm.switchSpace(sp.id)
        }
    }
    editing?.let { e ->
        SpaceEditor(
            e, containers, onDismiss = { editing = null },
            onDelete = if (e.id == Spaces.DEFAULT_ID) null else { { editing = null; tm.saveSpaces(tm.spaces.filter { it.id != e.id }) } },
        ) { sp ->
            editing = null
            tm.saveSpaces(tm.spaces.map { if (it.id == sp.id) sp else it })
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun SpaceEditor(
    initial: Space?,
    containers: List<ContainerEntity>,
    onDismiss: () -> Unit,
    onDelete: (() -> Unit)?,
    onSave: (Space) -> Unit,
) {
    var name by remember { mutableStateOf(initial?.name.orEmpty()) }
    var color by remember { mutableLongStateOf(initial?.color ?: ContainerVisuals.colors[1]) }
    var container by remember { mutableStateOf(initial?.containerId) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = K.SurfaceHigh,
        title = { Text(if (initial == null) "Nuevo espacio" else "Editar espacio") },
        text = {
            Column {
                OutlinedTextField(name, { name = it.take(30) }, label = { Text("Nombre") }, singleLine = true, modifier = Modifier.fillMaxWidth())
                Spacer(Modifier.height(12.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ContainerVisuals.colors.forEach { c ->
                        Box(
                            Modifier.size(28.dp).clip(CircleShape).background(Color(c))
                                .border(if (c == color) 3.dp else 0.dp, K.Text, CircleShape)
                                .combinedClickableCompat { color = c },
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                Text("Contenedor de las pestañas nuevas", color = K.TextDim, fontSize = 12.sp)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(container == null, { container = null }, label = { Text("Sin contenedor") })
                    containers.filter { !it.temporary }.forEach { c ->
                        FilterChip(container == c.id, { container = c.id }, label = { Text(c.name) })
                    }
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onSave(Space(initial?.id ?: UUID.randomUUID().toString().take(8), name.trim(), color, container)) },
                enabled = name.isNotBlank(),
            ) { Text("Guardar") }
        },
        dismissButton = {
            Row {
                if (onDelete != null) TextButton(onClick = onDelete) { Text("Eliminar", color = K.Red) }
                TextButton(onClick = onDismiss) { Text("Cancelar") }
            }
        },
    )
}

@OptIn(ExperimentalFoundationApi::class)
private fun Modifier.combinedClickableCompat(onClick: () -> Unit): Modifier = this.combinedClickable(onClick = onClick)
