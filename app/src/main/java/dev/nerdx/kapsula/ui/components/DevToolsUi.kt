package dev.nerdx.kapsula.ui.components

import android.content.ClipData
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteSweep
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.TouchApp
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import dev.nerdx.kapsula.util.UrlUtils
import dev.nerdx.kapsula.web.BrowserTab
import dev.nerdx.kapsula.web.ConsoleEntry
import dev.nerdx.kapsula.web.ConsoleLevel
import dev.nerdx.kapsula.web.NetEntry
import dev.nerdx.kapsula.web.TabManager
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private enum class DevPane(val label: String) { Network("Red"), Console("Consola"), Source("Fuente"), Storage("Almacén"), Info("Info") }

private val timeFmt = SimpleDateFormat("HH:mm:ss.SSS", Locale.ROOT)

/**
 * Panel de herramientas de desarrollador acoplado bajo la página (como en el escritorio).
 * Graba la red y la consola de la pestaña solo mientras está abierto.
 */
@Composable
fun DevToolsPanel(
    tm: TabManager,
    tab: BrowserTab,
    containerLabel: String,
    onOpenUrl: (String) -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    var pane by remember { mutableStateOf(DevPane.Network) }
    var expanded by remember { mutableStateOf(false) }
    Column(
        modifier
            .fillMaxWidth()
            .then(if (expanded) Modifier.fillMaxSize() else Modifier.height(320.dp))
            .background(K.Surface)
            .border(1.dp, K.Line),
    ) {
        Row(Modifier.fillMaxWidth().background(K.SurfaceHigh), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).horizontalScroll(rememberScrollState())) {
                DevPane.entries.forEach { p ->
                    val sel = p == pane
                    Text(
                        p.label,
                        color = if (sel) K.Neon else K.TextDim,
                        fontFamily = Mono, fontSize = 13.sp,
                        fontWeight = if (sel) FontWeight.Bold else FontWeight.Normal,
                        modifier = Modifier.clickable { pane = p }.padding(horizontal = 10.dp, vertical = 10.dp),
                    )
                }
            }
            IconButton(onClick = { tm.openInspector(tab) }) { Icon(Icons.Filled.TouchApp, "Inspector de elementos", tint = K.Cyan) }
            Text(
                if (expanded) "▾" else "▴",
                color = K.Text, fontSize = 18.sp,
                modifier = Modifier.clickable { expanded = !expanded }.padding(horizontal = 8.dp, vertical = 6.dp),
            )
            IconButton(onClick = onClose) { Icon(Icons.Filled.Close, "Cerrar", tint = K.TextDim) }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            when (pane) {
                DevPane.Network -> NetworkPane(tm, tab, onOpenUrl)
                DevPane.Console -> ConsolePane(tm, tab)
                DevPane.Source -> SourcePane(tm, tab)
                DevPane.Storage -> StoragePane(tm, tab)
                DevPane.Info -> InfoPane(tab, containerLabel)
            }
        }
    }
}

// ------------------------------------------------------------------ red

private enum class NetFilter(val label: String) { All("Todo"), Blocked("Bloqueadas"), Third("Terceros"), Doc("doc"), Fetch("fetch"), Js("js"), Css("css"), Img("img"), Media("media") }

@Composable
private fun NetworkPane(tm: TabManager, tab: BrowserTab, onOpenUrl: (String) -> Unit) {
    val dev = tab.dev
    @Suppress("UNUSED_VARIABLE") val v = dev.version
    val all = remember(v) { dev.network() }
    val query = rememberTextFieldState()
    var filter by remember { mutableStateOf(NetFilter.All) }
    var detail by remember { mutableStateOf<NetEntry?>(null) }
    val q = query.text.toString().trim().lowercase()
    val shown = all.filter { e ->
        val okF = when (filter) {
            NetFilter.All -> true
            NetFilter.Blocked -> e.blocked
            NetFilter.Third -> e.thirdParty
            NetFilter.Doc -> e.type == "document" || e.type == "frame"
            NetFilter.Fetch -> e.type == "fetch"
            NetFilter.Js -> e.type == "js"
            NetFilter.Css -> e.type == "css"
            NetFilter.Img -> e.type == "img"
            NetFilter.Media -> e.type == "media" || e.type == "font"
        }
        okF && (q.isEmpty() || e.url.lowercase().contains(q))
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            DevInput(query, "Filtrar URL", Modifier.weight(1f))
            Checkbox(
                checked = dev.preserve, onCheckedChange = { dev.preserve = it },
                colors = CheckboxDefaults.colors(checkedColor = K.Neon, checkmarkColor = Color.Black, uncheckedColor = K.TextDim),
            )
            Text("Conservar", color = K.TextDim, fontSize = 11.sp)
            IconButton(onClick = { dev.clear() }) { Icon(Icons.Filled.DeleteSweep, "Vaciar", tint = K.TextDim) }
            IconButton(onClick = { tm.reload() }) { Icon(Icons.Filled.Refresh, "Recargar", tint = K.TextDim) }
        }
        Row(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 6.dp), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            NetFilter.entries.forEach { f ->
                val sel = f == filter
                Text(
                    f.label, fontFamily = Mono, fontSize = 11.sp,
                    color = if (sel) Color.Black else K.TextDim,
                    modifier = Modifier
                        .clip6()
                        .background(if (sel) K.Cyan else K.SurfaceHigh)
                        .clickable { filter = f }
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                )
            }
        }
        val blocked = all.count { it.blocked }
        Text(
            "${shown.size} de ${all.size} peticiones · $blocked bloqueadas" + if (all.isEmpty()) " · recarga la página para registrar todo" else "",
            color = K.TextDim, fontFamily = Mono, fontSize = 11.sp, modifier = Modifier.padding(horizontal = 10.dp, vertical = 3.dp),
        )
        val listState = rememberLazyListState()
        LazyColumn(Modifier.fillMaxSize(), state = listState) {
            items(shown, key = { it.id }) { e -> NetRow(e) { detail = e } }
        }
    }
    detail?.let { e -> NetDetail(e, onOpen = { detail = null; onOpenUrl(e.url) }, onDismiss = { detail = null }) }
}

@Composable
private fun NetRow(e: NetEntry, onClick: () -> Unit) {
    val (tag, color) = when {
        e.blocked -> "BLOQ" to K.Red
        e.error != null -> "ERR" to K.Red
        e.status >= 400 -> e.status.toString() to K.Amber
        else -> "ok" to K.Neon
    }
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 10.dp, vertical = 5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(tag, color = color, fontFamily = Mono, fontSize = 11.sp, modifier = Modifier.width(40.dp))
        Text(e.type, color = K.Cyan, fontFamily = Mono, fontSize = 11.sp, modifier = Modifier.width(52.dp))
        Column(Modifier.weight(1f)) {
            val path = runCatching { android.net.Uri.parse(e.url) }.getOrNull()
            val name = path?.lastPathSegment?.takeIf { it.isNotBlank() } ?: (path?.path?.ifBlank { "/" } ?: e.url)
            Text(name, color = if (e.blocked) K.TextDim else K.Text, fontFamily = Mono, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                (if (e.method != "GET") e.method + " · " else "") + e.host + if (e.thirdParty) " · 3º" else "",
                color = K.TextDim, fontSize = 10.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun NetDetail(e: NetEntry, onOpen: () -> Unit, onDismiss: () -> Unit) {
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    fun copy(label: String, text: String) { scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText(label, text))) } }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = K.SurfaceHigh,
        title = { Text("${e.method} · ${e.type}", fontFamily = Mono, color = K.Neon, fontSize = 16.sp) },
        text = {
            SelectionContainer {
                Column(Modifier.heightIn(max = 420.dp).verticalScroll(rememberScrollState())) {
                    Text(e.url, color = K.Text, fontFamily = Mono, fontSize = 12.sp)
                    Spacer(Modifier.height(8.dp))
                    val status = when {
                        e.blocked -> "Bloqueada por Kapsula"
                        e.error != null -> "Error: ${e.error}"
                        e.status > 0 -> "HTTP ${e.status}"
                        else -> "Sin error (WebView no expone el código de las respuestas correctas)"
                    }
                    KV("Estado", status)
                    KV("Hora", timeFmt.format(Date(e.time)))
                    KV("Origen", if (e.thirdParty) "tercero" else "mismo sitio")
                    Spacer(Modifier.height(8.dp))
                    Text("Encabezados de la petición", color = K.Cyan, fontFamily = Mono, fontSize = 12.sp)
                    if (e.headers.isEmpty()) Text("—", color = K.TextDim, fontSize = 12.sp)
                    e.headers.forEach { (k, v) -> KV(k, v) }
                }
            }
        },
        confirmButton = {
            Row {
                TextButton(onClick = { copy("url", e.url) }) { Text("Copiar URL", color = K.Cyan) }
                TextButton(onClick = { copy("curl", curl(e)) }) { Text("cURL", color = K.Cyan) }
                TextButton(onClick = onOpen) { Text("Abrir", color = K.Neon) }
            }
        },
    )
}

private fun curl(e: NetEntry): String = buildString {
    append("curl '").append(e.url.replace("'", "'\\''")).append("'")
    if (e.method != "GET") append(" -X ").append(e.method)
    e.headers.forEach { (k, v) -> append(" \\\n  -H '").append(k).append(": ").append(v.replace("'", "'\\''")).append("'") }
}

// ------------------------------------------------------------------ consola

@Composable
private fun ConsolePane(tm: TabManager, tab: BrowserTab) {
    val dev = tab.dev
    @Suppress("UNUSED_VARIABLE") val v = dev.version
    val entries = remember(v) { dev.console() }
    val input = rememberTextFieldState()
    val listState = rememberLazyListState()
    LaunchedEffect(entries.size) { if (entries.isNotEmpty()) listState.scrollToItem(entries.size - 1) }
    Column(Modifier.fillMaxSize()) {
        LazyColumn(Modifier.weight(1f).fillMaxWidth(), state = listState) {
            if (entries.isEmpty()) item {
                Text(
                    "Los mensajes de console.log aparecen aquí mientras el panel está abierto. Escribe JavaScript abajo para ejecutarlo en la página.",
                    color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(10.dp),
                )
            }
            items(entries, key = { it.id }) { ConsoleRow(it) }
        }
        Row(Modifier.fillMaxWidth().background(K.SurfaceHigh).padding(horizontal = 8.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("›", color = K.Neon, fontFamily = Mono, fontSize = 16.sp)
            Spacer(Modifier.width(6.dp))
            BasicTextField(
                state = input,
                lineLimits = TextFieldLineLimits.MultiLine(maxHeightInLines = 4),
                textStyle = TextStyle(color = K.Text, fontFamily = Mono, fontSize = 13.sp),
                cursorBrush = SolidColor(K.Neon),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Ascii, autoCorrectEnabled = false, imeAction = ImeAction.Default),
                modifier = Modifier.weight(1f),
            )
            IconButton(onClick = { dev.clear() }) { Icon(Icons.Filled.DeleteSweep, "Vaciar", tint = K.TextDim) }
            IconButton(onClick = {
                val code = input.text.toString()
                if (code.isNotBlank()) { tm.evalJs(tab, code); input.clearText() }
            }) { Icon(Icons.AutoMirrored.Filled.Send, "Ejecutar", tint = K.Neon) }
        }
    }
}

@Composable
private fun ConsoleRow(e: ConsoleEntry) {
    val (prefix, color, bg) = when (e.level) {
        ConsoleLevel.ERROR -> Triple("✖", K.Red, K.Red.copy(alpha = 0.08f))
        ConsoleLevel.WARN -> Triple("⚠", K.Amber, K.Amber.copy(alpha = 0.08f))
        ConsoleLevel.INFO -> Triple("ℹ", K.Cyan, Color.Transparent)
        ConsoleLevel.DEBUG -> Triple("·", K.TextDim, Color.Transparent)
        ConsoleLevel.INPUT -> Triple("›", K.Neon, Color.Transparent)
        ConsoleLevel.RESULT -> Triple("‹", K.Magenta, Color.Transparent)
        ConsoleLevel.LOG -> Triple(" ", K.Text, Color.Transparent)
    }
    SelectionContainer {
        Column(Modifier.fillMaxWidth().background(bg).padding(horizontal = 10.dp, vertical = 3.dp)) {
            Row {
                Text(prefix, color = color, fontFamily = Mono, fontSize = 12.sp, modifier = Modifier.width(16.dp))
                Text(e.message, color = if (e.level == ConsoleLevel.LOG) K.Text else color, fontFamily = Mono, fontSize = 12.sp)
            }
            if (!e.source.isNullOrBlank()) {
                Text(
                    "${e.source.substringAfterLast('/').take(60)}:${e.line}",
                    color = K.TextDim, fontSize = 10.sp, modifier = Modifier.padding(start = 16.dp),
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

// ------------------------------------------------------------------ fuente

@Composable
private fun SourcePane(tm: TabManager, tab: BrowserTab) {
    var html by remember(tab.id) { mutableStateOf<String?>(null) }
    var reloadKey by remember { mutableStateOf(0) }
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()
    LaunchedEffect(tab.id, tab.url, reloadKey) { html = null; tm.pageSource(tab) { html = it } }
    val lines = remember(html) { html?.take(MAX_SOURCE)?.lines() ?: emptyList() }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                if (html == null) "Cargando…" else "DOM actual · ${lines.size} líneas" + if ((html?.length ?: 0) > MAX_SOURCE) " (recortado)" else "",
                color = K.TextDim, fontFamily = Mono, fontSize = 11.sp, modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { html?.let { h -> scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("html", h))) } } }) {
                Text("Copiar", color = K.Cyan)
            }
            IconButton(onClick = { reloadKey++ }) { Icon(Icons.Filled.Refresh, "Actualizar", tint = K.TextDim) }
        }
        SelectionContainer {
            LazyColumn(Modifier.fillMaxSize()) {
                itemsIndexed(lines) { i, line ->
                    Row(Modifier.padding(horizontal = 6.dp)) {
                        Text("${i + 1}", color = K.TextDim, fontFamily = Mono, fontSize = 10.sp, modifier = Modifier.width(36.dp))
                        Text(line.take(MAX_LINE), color = K.Text, fontFamily = Mono, fontSize = 11.sp)
                    }
                }
            }
        }
    }
}

private const val MAX_SOURCE = 1_500_000
private const val MAX_LINE = 6_000

// ------------------------------------------------------------------ almacenamiento

@Composable
private fun StoragePane(tm: TabManager, tab: BrowserTab) {
    var data by remember(tab.id) { mutableStateOf<Triple<List<Pair<String, String>>, List<Pair<String, String>>, List<Pair<String, String>>>?>(null) }
    var reloadKey by remember { mutableStateOf(0) }
    LaunchedEffect(tab.id, tab.url, reloadKey) { data = null; tm.pageStorage(tab) { c, l, s -> data = Triple(c, l, s) } }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Datos de ${UrlUtils.displayHost(tab.url)} en este contenedor", color = K.TextDim, fontSize = 11.sp, modifier = Modifier.weight(1f))
            IconButton(onClick = { reloadKey++ }) { Icon(Icons.Filled.Refresh, "Actualizar", tint = K.TextDim) }
        }
        val d = data
        if (d == null) {
            Text("Cargando…", color = K.TextDim, modifier = Modifier.padding(10.dp))
        } else SelectionContainer {
            LazyColumn(Modifier.fillMaxSize()) {
                storageSection("Cookies", d.first)
                storageSection("localStorage", d.second)
                storageSection("sessionStorage", d.third)
            }
        }
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.storageSection(title: String, rows: List<Pair<String, String>>) {
    item { Text("$title (${rows.size})", color = K.Cyan, fontFamily = Mono, fontSize = 12.sp, modifier = Modifier.padding(start = 10.dp, top = 8.dp, bottom = 2.dp)) }
    if (rows.isEmpty()) item { Text("—", color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(start = 10.dp)) }
    items(rows) { (k, v) ->
        Column(Modifier.padding(horizontal = 10.dp, vertical = 2.dp)) {
            Text(k, color = K.Neon, fontFamily = Mono, fontSize = 12.sp)
            Text(v.take(2000), color = K.Text, fontFamily = Mono, fontSize = 11.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
        }
    }
}

// ------------------------------------------------------------------ info

@Composable
private fun InfoPane(tab: BrowserTab, containerLabel: String) {
    SelectionContainer {
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(10.dp)) {
            KV("URL", tab.url)
            KV("Título", tab.title)
            KV("Contenedor", containerLabel)
            KV("Perfil WebView", tab.profileName.ifEmpty { "Default" })
            KV("Bloqueados", tab.blockedCount.toString())
            KV("User-Agent", tab.webView?.settings?.userAgentString ?: "—")
            Spacer(Modifier.height(10.dp))
            Text(
                "Inspector (ícono de la mano): abre Eruda dentro de la página para ver y editar elementos, estilos y recursos. " +
                    "Para usar Chrome DevTools de la computadora, activa \"Depuración remota\" en Ajustes, conecta el teléfono por USB " +
                    "con la depuración USB activada y abre chrome://inspect.",
                color = K.TextDim, fontSize = 12.sp,
            )
        }
    }
}

@Composable
private fun KV(k: String, v: String) {
    Row(Modifier.padding(vertical = 2.dp)) {
        Text(k, color = K.TextDim, fontFamily = Mono, fontSize = 11.sp, modifier = Modifier.width(110.dp))
        Text(v, color = K.Text, fontFamily = Mono, fontSize = 11.sp)
    }
}

@Composable
private fun DevInput(state: androidx.compose.foundation.text.input.TextFieldState, hint: String, modifier: Modifier = Modifier) {
    Box(
        modifier.height(32.dp).clip6().background(K.SurfaceHigh).padding(horizontal = 8.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        if (state.text.isEmpty()) Text(hint, color = K.TextDim, fontSize = 12.sp)
        BasicTextField(
            state = state,
            lineLimits = TextFieldLineLimits.SingleLine,
            textStyle = TextStyle(color = K.Text, fontFamily = Mono, fontSize = 12.sp),
            cursorBrush = SolidColor(K.Neon),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
            modifier = Modifier.fillMaxWidth(),
        )
    }
}

private fun Modifier.clip6(): Modifier = clip(RoundedCornerShape(6.dp))
