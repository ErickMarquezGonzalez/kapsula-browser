package dev.nerdx.kapsula.ui.screens

import android.content.ActivityNotFoundException
import android.content.Intent
import android.widget.Toast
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
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.data.db.BookmarkEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.Screen
import dev.nerdx.kapsula.ui.components.ContainerChip
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import dev.nerdx.kapsula.util.UrlUtils
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private fun BrowserViewModel.openFromLibrary(url: String, containerId: String? = null, keepContainer: Boolean = false) {
    val current = tabs.selected
    val validContainer = containerId?.takeIf { id -> containers.value.any { it.id == id } }
    if (current != null && current.isBlank && !current.isPrivate && (!keepContainer || current.containerId == validContainer)) {
        tabs.load(current, url)
    } else {
        tabs.openTab(url, if (keepContainer) validContainer else current?.containerId?.takeIf { current.isPrivate.not() }, applyRules = true)
    }
    screen = Screen.Browser
}

@Composable
private fun LibraryRow(
    title: String,
    subtitle: String,
    onClick: () -> Unit,
    leading: (@Composable () -> Unit)? = null,
    trailing: @Composable () -> Unit = {},
    extra: (@Composable () -> Unit)? = null,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 3.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(K.Surface)
            .border(1.dp, K.Line, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(start = 14.dp, top = 8.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading?.let { it(); Spacer(Modifier.width(10.dp)) }
        Column(Modifier.weight(1f)) {
            Text(title, color = K.Text, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, color = K.TextDim, fontSize = 11.sp, fontFamily = Mono, maxLines = 1, overflow = TextOverflow.Ellipsis)
            extra?.let { Spacer(Modifier.height(4.dp)); it() }
        }
        trailing()
    }
}

@Composable
private fun EmptyText(text: String) {
    Text(text, color = K.TextDim, fontFamily = Mono, fontSize = 13.sp, modifier = Modifier.padding(24.dp))
}

// ---------------------------------------------------------------- favoritos

@Composable
fun BookmarksScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val bookmarks by vm.graph.bookmarks.bookmarks.collectAsStateWithLifecycle(initialValue = emptyList())
    val scope = rememberCoroutineScope()
    var editing by remember { mutableStateOf<BookmarkEntity?>(null) }
    Scaffold(modifier = Modifier.systemBarsPadding(), containerColor = K.Bg, topBar = { KTopBar("favoritos", onBack) }) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            if (bookmarks.isEmpty()) item { EmptyText("Aún no tienes favoritos. Usa «Añadir a favoritos» en el menú.") }
            items(bookmarks, key = { it.id }) { b ->
                LibraryRow(
                    title = b.title.ifBlank { b.url }, subtitle = b.url,
                    onClick = { vm.openFromLibrary(b.url) },
                    trailing = {
                        IconButton(onClick = { editing = b }) { Icon(Icons.Filled.Edit, "Editar", tint = K.TextDim) }
                        IconButton(onClick = { scope.launch { vm.graph.bookmarks.delete(b.id) } }) {
                            Icon(Icons.Filled.Delete, "Eliminar", tint = K.Red)
                        }
                    },
                )
            }
        }
    }
    editing?.let { b ->
        var title by remember(b.id) { mutableStateOf(b.title) }
        var url by remember(b.id) { mutableStateOf(b.url) }
        AlertDialog(
            onDismissRequest = { editing = null },
            containerColor = K.SurfaceHigh,
            title = { Text("Editar favorito", fontFamily = Mono) },
            text = {
                Column {
                    OutlinedTextField(title, { title = it }, label = { Text("Título") }, singleLine = true)
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(url, { url = it }, label = { Text("URL") }, singleLine = true)
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    scope.launch { runCatching { vm.graph.bookmarks.rename(b, title, url) } }
                    editing = null
                }, enabled = url.startsWith("http")) { Text("Guardar") }
            },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancelar") } },
        )
    }
}

// ---------------------------------------------------------------- historial

@Composable
fun HistoryScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val history by vm.graph.history.recent(1000).collectAsStateWithLifecycle(initialValue = emptyList())
    val containers by vm.containers.collectAsStateWithLifecycle()
    val map = remember(containers) { containers.associateBy { it.id } }
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var confirmClear by remember { mutableStateOf(false) }
    val dayFormat = remember { DateFormat.getDateInstance(DateFormat.FULL, Locale.forLanguageTag("es")) }
    val timeFormat = remember { SimpleDateFormat("HH:mm", Locale.getDefault()) }
    val filtered = remember(history, query) {
        if (query.isBlank()) history else history.filter { it.url.contains(query, true) || it.title.contains(query, true) }
    }
    Scaffold(
        modifier = Modifier.systemBarsPadding(), containerColor = K.Bg,
        topBar = {
            KTopBar("historial", onBack) {
                IconButton(onClick = { confirmClear = true }) { Icon(Icons.Filled.DeleteSweep, "Borrar todo", tint = K.Red) }
            }
        },
    ) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            item {
                OutlinedTextField(
                    value = query, onValueChange = { query = it }, singleLine = true,
                    leadingIcon = { Icon(Icons.Filled.Search, null) }, placeholder = { Text("Buscar en el historial") },
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                )
            }
            if (filtered.isEmpty()) item { EmptyText("Sin entradas.") }
            var lastDay = ""
            filtered.forEach { h ->
                val day = dayFormat.format(Date(h.visitedAt))
                if (day != lastDay) {
                    lastDay = day
                    item(key = "d$day") { SectionLabel(day) }
                }
                item(key = h.id) {
                    val look = ContainerVisuals.look(h.containerId, false, map)
                    LibraryRow(
                        title = h.title.ifBlank { UrlUtils.displayHost(h.url) },
                        subtitle = timeFormat.format(Date(h.visitedAt)) + "  " + h.url,
                        onClick = { vm.openFromLibrary(h.url, h.containerId, keepContainer = true) },
                        extra = { ContainerChip(look) },
                        trailing = {
                            IconButton(onClick = { scope.launch { vm.graph.history.delete(h.id) } }) {
                                Icon(Icons.Filled.Delete, "Eliminar", tint = K.TextDim)
                            }
                        },
                    )
                }
            }
        }
    }
    if (confirmClear) {
        AlertDialog(
            onDismissRequest = { confirmClear = false },
            containerColor = K.SurfaceHigh,
            title = { Text("¿Borrar todo el historial?", fontFamily = Mono) },
            text = { Text("Se borra el historial de todos los contenedores. Las cookies y sesiones no se tocan.") },
            confirmButton = {
                TextButton(onClick = { scope.launch { vm.graph.history.clear() }; confirmClear = false }) { Text("Borrar", color = K.Red) }
            },
            dismissButton = { TextButton(onClick = { confirmClear = false }) { Text("Cancelar") } },
        )
    }
}

// ---------------------------------------------------------------- descargas

@Composable
fun DownloadsScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val downloads by vm.graph.downloadsRepo.downloads.collectAsStateWithLifecycle(initialValue = emptyList())
    val containers by vm.containers.collectAsStateWithLifecycle()
    val map = remember(containers) { containers.associateBy { it.id } }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var tick by remember { mutableIntStateOf(0) }
    var deleting by remember { mutableStateOf<Long?>(null) }
    LaunchedEffect(Unit) { while (true) { delay(1000); tick++ } }
    Scaffold(modifier = Modifier.systemBarsPadding(), containerColor = K.Bg, topBar = { KTopBar("descargas", onBack) }) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            if (downloads.isEmpty()) item { EmptyText("Sin descargas.") }
            items(downloads, key = { it.id }) { d ->
                val status = remember(d.systemId, tick) { vm.graph.downloads.status(d.systemId) }
                LibraryRow(
                    title = d.fileName,
                    subtitle = status.state + " · " + UrlUtils.displayHost(d.url),
                    onClick = {
                        val uri = status.uri
                        if (uri == null) {
                            Toast.makeText(context, "La descarga no está disponible", Toast.LENGTH_SHORT).show()
                        } else {
                            val intent = Intent(Intent.ACTION_VIEW)
                                .setDataAndType(uri, vm.graph.downloads.mimeTypeOf(d.systemId) ?: d.mimeType ?: "*/*")
                                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                            try { context.startActivity(intent) } catch (e: ActivityNotFoundException) {
                                Toast.makeText(context, "No hay una app para abrir este archivo", Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                    extra = {
                        Column {
                            if (status.state == "Descargando") {
                                val pr = status.progress
                                if (pr != null) LinearProgressIndicator(progress = { pr }, modifier = Modifier.fillMaxWidth().padding(end = 8.dp), color = K.Neon)
                                else LinearProgressIndicator(modifier = Modifier.fillMaxWidth().padding(end = 8.dp), color = K.Neon)
                                Spacer(Modifier.height(4.dp))
                            }
                            ContainerChip(ContainerVisuals.look(d.containerId, false, map))
                        }
                    },
                    trailing = {
                        IconButton(onClick = { deleting = d.id }) { Icon(Icons.Filled.Delete, "Eliminar", tint = K.TextDim) }
                    },
                )
            }
        }
    }
    deleting?.let { id ->
        val d = downloads.firstOrNull { it.id == id }
        var alsoFile by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { deleting = null },
            containerColor = K.SurfaceHigh,
            title = { Text("Quitar descarga", fontFamily = Mono) },
            text = {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { alsoFile = !alsoFile }) {
                    Checkbox(alsoFile, { alsoFile = it })
                    Text("Borrar también el archivo")
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (d != null) {
                        if (alsoFile) vm.graph.downloads.remove(d.systemId)
                        scope.launch { vm.graph.downloadsRepo.delete(d.id) }
                    }
                    deleting = null
                }) { Text("Quitar", color = K.Red) }
            },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancelar", color = Color.Unspecified) } },
        )
    }
}
