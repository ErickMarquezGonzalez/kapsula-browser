package dev.nerdx.kapsula.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.ContainerChip
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

@Composable
fun RulesScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val cvm = containersViewModel(vm)
    val containers by cvm.containers.collectAsStateWithLifecycle()
    val rules by cvm.rules.collectAsStateWithLifecycle()
    val map = remember(containers) { containers.associateBy { it.id } }
    var adding by remember { mutableStateOf(false) }

    Scaffold(
        modifier = Modifier.systemBarsPadding(),
        containerColor = K.Bg,
        topBar = { KTopBar("reglas por dominio", onBack) },
        floatingActionButton = {
            if (containers.isNotEmpty()) ExtendedFloatingActionButton(
                onClick = { adding = true }, containerColor = K.Neon, contentColor = Color.Black,
                icon = { Icon(Icons.Filled.Add, null) }, text = { Text("Regla", fontFamily = Mono) },
            )
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding)) {
            item {
                Text(
                    "Los sitios con regla se abren siempre en su contenedor, incluidos sus subdominios. " +
                        "Si navegas a uno desde otro contenedor, se abre en una pestaña nueva del contenedor correcto.",
                    color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            if (rules.isEmpty()) {
                item {
                    Text(
                        "Sin reglas. Usa «Abrir siempre este sitio en…» desde el menú del navegador o el botón Regla.",
                        color = K.TextDim, fontFamily = Mono, fontSize = 13.sp, modifier = Modifier.padding(24.dp),
                    )
                }
            }
            items(rules, key = { it.id }) { r ->
                val look = ContainerVisuals.look(r.containerId, false, map)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(K.Surface)
                        .border(1.dp, K.Line, RoundedCornerShape(10.dp))
                        .padding(start = 14.dp, top = 8.dp, bottom = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(r.domain, color = K.Text, fontFamily = Mono, fontSize = 15.sp)
                        Spacer(Modifier.height(4.dp))
                        ContainerChip(look)
                    }
                    IconButton(onClick = { cvm.removeRule(r.id) }) { Icon(Icons.Filled.Delete, "Eliminar", tint = K.Red) }
                }
            }
            item { Spacer(Modifier.height(96.dp)) }
        }
    }

    if (adding) {
        var domain by remember { mutableStateOf(vm.tabs.selected?.url?.takeIf { it.startsWith("http") } ?: "") }
        var containerId by remember { mutableStateOf(containers.firstOrNull()?.id) }
        var error by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { adding = false },
            containerColor = K.SurfaceHigh,
            title = { Text("Nueva regla", fontFamily = Mono) },
            text = {
                Column {
                    OutlinedTextField(
                        value = domain, onValueChange = { domain = it; error = null }, singleLine = true,
                        label = { Text("Dominio (ej. ejemplo.com)") }, isError = error != null,
                        supportingText = error?.let { { Text(it) } }, modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(8.dp))
                    Text("Abrir siempre en:", color = K.TextDim, fontSize = 12.sp)
                    containers.forEach { c ->
                        val look = ContainerVisuals.look(c.id, false, map)
                        Row(
                            Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (c.id == containerId) look.color.copy(alpha = 0.15f) else Color.Transparent)
                                .clickable { containerId = c.id }
                                .padding(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            ContainerChip(look)
                            Spacer(Modifier.width(8.dp))
                        }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val id = containerId ?: return@TextButton
                    cvm.addRule(domain, id) { result -> if (result == null) error = "Dominio no válido" else adding = false }
                }) { Text("Guardar") }
            },
            dismissButton = { TextButton(onClick = { adding = false }) { Text("Cancelar") } },
        )
    }
}
