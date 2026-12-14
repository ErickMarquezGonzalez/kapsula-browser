package dev.nerdx.kapsula.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.nerdx.kapsula.AppGraph
import dev.nerdx.kapsula.data.Settings
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.util.UrlUtils
import dev.nerdx.kapsula.web.BrowserTab
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

enum class Screen { Browser, Containers, Rules, Bookmarks, History, Downloads, Settings, FilterLists, ShieldSites }

data class Suggestion(val title: String, val url: String, val fromBookmark: Boolean)

class BrowserViewModel(val graph: AppGraph) : ViewModel() {
    val tabs = graph.tabs

    val containers: StateFlow<List<ContainerEntity>> =
        graph.containers.containers.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val settings: StateFlow<Settings> =
        graph.settings.settings.stateIn(viewModelScope, SharingStarted.Eagerly, Settings())

    var screen by mutableStateOf(Screen.Browser)
    var showMultiProfileWarning by mutableStateOf(false)

    init {
        viewModelScope.launch {
            if (graph.settings.markSeededFirstTime() && graph.profiles.supported) graph.containers.seedDefaultsIfEmpty()
            val ids = graph.containers.getAll().map { it.id }.toSet()
            graph.profiles.cleanupOrphans(ids)
            tabs.restore(ids)
            if (!graph.profiles.supported && !graph.settings.current().multiProfileWarningShown) {
                showMultiProfileWarning = true
            }
        }
    }

    fun dismissMultiProfileWarning() {
        showMultiProfileWarning = false
        viewModelScope.launch { graph.settings.setMultiProfileWarningShown() }
    }

    /** Intents VIEW / WEB_SEARCH / SEND desde otras apps. */
    fun handleIntent(intent: Intent?) {
        intent ?: return
        val url: String? = when (intent.action) {
            Intent.ACTION_VIEW -> intent.dataString?.takeIf {
                val s = Uri.parse(it).scheme?.lowercase(); s == "http" || s == "https"
            }
            Intent.ACTION_WEB_SEARCH -> intent.getStringExtra("query")?.let { UrlUtils.toUrl(it, settings.value.searchTemplate) }
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)?.let { text ->
                Regex("https?://\\S+").find(text)?.value ?: UrlUtils.toUrl(text, settings.value.searchTemplate)
            }
            else -> null
        }
        if (url.isNullOrBlank()) return
        viewModelScope.launch {
            snapshotFlow { tabs.restored }.first { it }
            val current = tabs.selected
            // Reutiliza una pestaña en blanco "Sin contenedor" si es la actual.
            if (current != null && current.isBlank && !current.isPrivate && current.containerId == null) tabs.load(current, url)
            else tabs.openTab(url)
            screen = Screen.Browser
        }
    }

    suspend fun suggest(query: String): List<Suggestion> {
        val q = query.trim()
        if (q.length < 2) return emptyList()
        val b = graph.bookmarks.search(q, 4).map { Suggestion(it.title, it.url, true) }
        val h = graph.history.search(q, 8).map { Suggestion(it.title, it.url, false) }
        return (b + h).distinctBy { it.url }.take(8)
    }

    fun isBookmarked(url: String) = graph.bookmarks.isBookmarked(url)

    fun toggleBookmark(tab: BrowserTab) {
        viewModelScope.launch {
            val saved = graph.bookmarks.toggle(tab.url, tab.title)
            toast(if (saved) "Añadido a favoritos" else "Quitado de favoritos")
        }
    }

    fun assignSiteToContainer(tab: BrowserTab, containerId: String) {
        viewModelScope.launch {
            val domain = graph.rules.setRule(tab.url, containerId)
            if (domain == null) toast("Dominio no válido")
            else {
                val name = containers.value.firstOrNull { it.id == containerId }?.name ?: ""
                toast("$domain se abrirá siempre en $name")
                if (!tab.isPrivate && tab.containerId != containerId) tabs.reopenIn(tab, containerId)
            }
        }
    }

    fun removeSiteRule(tab: BrowserTab) {
        viewModelScope.launch { graph.rules.removeDomain(tab.url); toast("Regla eliminada") }
    }

    /** Escudo por sitio: guarda la decisión (todos los contenedores) y recarga la pestaña. */
    fun setSiteBlocking(tab: BrowserTab, host: String, enabled: Boolean) {
        viewModelScope.launch {
            graph.shields.setBlocking(host, enabled)
            tabs.reload(tab)
        }
    }

    suspend fun ruleContainerFor(url: String): String? = graph.rules.containerFor(url)

    var toastMessage by mutableStateOf<String?>(null)
    fun toast(msg: String) { toastMessage = msg }
}
