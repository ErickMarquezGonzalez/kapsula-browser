package dev.nerdx.kapsula.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Tab
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.data.db.BookmarkEntity
import dev.nerdx.kapsula.data.db.HistoryEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.Screen
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.util.UrlUtils
import kotlinx.coroutines.delay

/** Busca en las pestañas abiertas (de todos los espacios), los favoritos y el historial. */
@Composable
fun SearchScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val tm = vm.tabs
    val containers by vm.containers.collectAsStateWithLifecycle()
    val names = containers.associate { it.id to it.name }
    var q by remember { mutableStateOf("") }
    var bookmarks by remember { mutableStateOf<List<BookmarkEntity>>(emptyList()) }
    var history by remember { mutableStateOf<List<HistoryEntity>>(emptyList()) }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { focus.requestFocus() } }
    LaunchedEffect(q) {
        val t = q.trim()
        if (t.isEmpty()) { bookmarks = emptyList(); history = emptyList(); return@LaunchedEffect }
        delay(150)
        bookmarks = vm.graph.bookmarks.search(t, 20)
        history = vm.graph.history.search(t, 60).distinctBy { it.url }.take(30)
    }
    val term = q.trim()
    val openTabs = if (term.isEmpty()) tm.tabs.filter { !it.isBlank } else tm.tabs.filter {
        it.title.contains(term, true) || it.url.contains(term, true)
    }
    fun openUrl(url: String, containerId: String? = null) {
        val cur = tm.selected
        if (cur != null && cur.isBlank && containerId == null) tm.load(cur, url) else tm.openTab(url, containerId ?: dev.nerdx.kapsula.web.SPACE_DEFAULT)
        vm.screen = Screen.Browser
    }

    Scaffold(
        modifier = Modifier.systemBarsPadding().imePadding(),
        containerColor = K.Bg,
        topBar = {
            Row(Modifier.fillMaxWidth().background(K.Frame).padding(4.dp), verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Atrás", tint = K.Text) }
                TextField(
                    q, { q = it }, singleLine = true,
                    placeholder = { Text("Buscar pestañas, favoritos e historial") },
                    modifier = Modifier.weight(1f).focusRequester(focus),
                    colors = TextFieldDefaults.colors(
                        focusedContainerColor = K.Surface, unfocusedContainerColor = K.Surface,
                        focusedIndicatorColor = Color.Transparent, unfocusedIndicatorColor = Color.Transparent,
                        focusedTextColor = K.Text, unfocusedTextColor = K.Text,
                    ),
                )
            }
        },
    ) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            if (openTabs.isNotEmpty()) {
                item { SectionLabel("pestañas abiertas (${openTabs.size})") }
                items(openTabs, key = { "t" + it.id }) { t ->
                    val space = tm.spaces.firstOrNull { it.id == tm.spaceOf(t) }?.name
                    val where = listOfNotNull(
                        if (t.isPrivate) "Privada" else t.containerId?.let { names[it] } ?: "Sin contenedor",
                        space.takeIf { tm.spaces.size > 1 },
                    ).joinToString(" · ")
                    ResultRow(Icons.Filled.Tab, t.title.ifBlank { UrlUtils.displayHost(t.url) }, UrlUtils.displayHost(t.url) + " · " + where) {
                        tm.select(t.id); vm.screen = Screen.Browser
                    }
                }
            }
            if (bookmarks.isNotEmpty()) {
                item { SectionLabel("favoritos") }
                items(bookmarks, key = { "b" + it.id }) { b ->
                    ResultRow(Icons.Filled.Bookmark, b.title, b.url) { openUrl(b.url) }
                }
            }
            if (history.isNotEmpty()) {
                item { SectionLabel("historial") }
                items(history, key = { "h" + it.id }) { h ->
                    val c = h.containerId?.let { names[it] }
                    ResultRow(Icons.Filled.History, h.title.ifBlank { h.url }, h.url + (c?.let { " · $it" } ?: "")) {
                        openUrl(h.url, h.containerId?.takeIf { it in names })
                    }
                }
            }
            if (term.isNotEmpty() && openTabs.isEmpty() && bookmarks.isEmpty() && history.isEmpty()) {
                item { Text("Sin resultados.", color = K.TextDim, modifier = Modifier.padding(24.dp)) }
            }
        }
    }
}

@Composable
private fun ResultRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = K.TextDim, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = K.Text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, color = K.TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
