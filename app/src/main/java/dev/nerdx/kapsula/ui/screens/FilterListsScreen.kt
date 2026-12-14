package dev.nerdx.kapsula.ui.screens

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.adblock.FilterListCatalog
import dev.nerdx.kapsula.adblock.FilterUpdateWorker
import dev.nerdx.kapsula.data.db.FilterListEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Date
import java.util.Locale

fun formatDate(time: Long): String =
    if (time <= 0) "nunca" else DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, Locale.forLanguageTag("es")).format(Date(time))

@Composable
fun FilterListsScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val graph = vm.graph
    val lists by graph.filterLists.lists.collectAsStateWithLifecycle(initialValue = emptyList())
    val status by graph.adBlocker.status.collectAsStateWithLifecycle()
    val s by vm.settings.collectAsStateWithLifecycle()
    val context = LocalContext.current
    var adding by remember { mutableStateOf(false) }

    fun reload() = graph.scope.launch { graph.adBlocker.reload() }

    Scaffold(
        modifier = Modifier.systemBarsPadding(), containerColor = K.Bg,
        topBar = {
            KTopBar("listas de filtros", onBack) {
                IconButton(onClick = { adding = true }) { Icon(Icons.Filled.Add, "Agregar lista", tint = K.Neon) }
            }
        },
    ) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            item {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        if (status.working) {
                            CircularProgressIndicator(Modifier.size(14.dp), strokeWidth = 2.dp, color = K.Neon)
                            Spacer(Modifier.width(8.dp))
                        }
                        Text(status.message, color = if (status.native) K.Neon else K.Amber, fontFamily = Mono, fontSize = 12.sp)
                    }
                    Spacer(Modifier.height(4.dp))
                    Text("Última actualización: ${formatDate(s.lastFilterUpdate)}", color = K.TextDim, fontSize = 12.sp)
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = {
                            graph.scope.launch {
                                val changed = graph.adBlocker.updateNow()
                                vm.toast(if (changed == 0) "Las listas ya estaban al día" else "$changed listas actualizadas")
                            }
                        },
                        enabled = !status.working,
                        colors = ButtonDefaults.buttonColors(containerColor = K.Neon, contentColor = Color.Black),
                    ) {
                        Icon(Icons.Filled.Refresh, null)
                        Spacer(Modifier.width(8.dp))
                        Text("Actualizar ahora", fontFamily = Mono)
                    }
                }
            }
            item {
                SwitchRow(
                    "Actualizar solo con Wi-Fi",
                    "Las listas se actualizan solas cada 7 días.",
                    s.filterUpdateWifiOnly,
                ) { on ->
                    graph.scope.launch {
                        graph.settings.setFilterUpdateWifiOnly(on)
                        FilterUpdateWorker.schedule(context.applicationContext, on, replace = true)
                    }
                }
            }
            item { SectionLabel("listas") }
            items(lists, key = { it.id }) { l ->
                FilterListRow(
                    list = l,
                    onToggle = { on -> graph.scope.launch { graph.filterLists.setEnabled(l.id, on); graph.adBlocker.reload() } },
                    onDelete = if (!l.builtin) ({ graph.scope.launch { graph.filterLists.removeCustom(l.id); graph.adBlocker.reload() } }) else null,
                    onHomepage = l.homepage?.let { url -> { runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } } },
                )
            }
            item { SectionLabel("créditos y licencias") }
            item {
                Text(
                    FilterListCatalog.ENGINE_CREDIT + "\n\n" +
                        FilterListCatalog.builtins.joinToString("\n\n") { "${it.name}\n${it.license}\n${it.homepage}" } +
                        "\n\nLas listas se incluyen sin modificar como copia de respaldo y se actualizan desde sus fuentes oficiales.",
                    color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp),
                )
                Spacer(Modifier.height(32.dp))
            }
        }
    }

    if (adding) {
        var url by remember { mutableStateOf("") }
        var error by remember { mutableStateOf<String?>(null) }
        AlertDialog(
            onDismissRequest = { adding = false },
            containerColor = K.SurfaceHigh,
            title = { Text("Agregar lista por URL", fontFamily = Mono) },
            text = {
                OutlinedTextField(
                    value = url, onValueChange = { url = it; error = null }, singleLine = true,
                    label = { Text("https://…/lista.txt") }, isError = error != null,
                    supportingText = { Text(error ?: "Formato Adblock Plus / uBlock Origin") },
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    graph.scope.launch {
                        val id = graph.filterLists.addCustom(url)
                        if (id == null) { error = "URL no válida o repetida"; return@launch }
                        adding = false
                        val entity = graph.filterLists.all().firstOrNull { it.id == id } ?: return@launch
                        graph.filterLists.download(entity)
                        graph.adBlocker.reload()
                    }
                }) { Text("Agregar") }
            },
            dismissButton = { TextButton(onClick = { adding = false }) { Text("Cancelar") } },
        )
    }
}

@Composable
private fun FilterListRow(
    list: FilterListEntity,
    onToggle: (Boolean) -> Unit,
    onDelete: (() -> Unit)?,
    onHomepage: (() -> Unit)?,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(K.Surface)
            .border(1.dp, if (list.enabled) K.Neon.copy(alpha = 0.35f) else K.Line, RoundedCornerShape(10.dp))
            .then(if (onHomepage != null) Modifier.clickable(onClick = onHomepage) else Modifier)
            .padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(list.name, color = K.Text, fontSize = 15.sp)
            if (!list.license.isNullOrBlank()) Text(list.license, color = K.TextDim, fontSize = 11.sp)
            Text(
                if (list.lastUpdated > 0) "Actualizada: ${formatDate(list.lastUpdated)}" else if (list.builtin) "Copia incluida en la app" else "Sin descargar",
                color = K.TextDim, fontSize = 11.sp, fontFamily = Mono,
            )
            list.lastError?.let { Text("Error: $it", color = K.Red, fontSize = 11.sp) }
        }
        if (onDelete != null) IconButton(onClick = onDelete) { Icon(Icons.Filled.Delete, "Eliminar", tint = K.Red) }
        Switch(
            checked = list.enabled, onCheckedChange = onToggle,
            colors = SwitchDefaults.colors(checkedThumbColor = Color.Black, checkedTrackColor = K.Neon),
        )
    }
}
