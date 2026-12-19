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

enum class Screen { Browser, Containers, Rules, Bookmarks, History, Downloads, Settings, FilterLists, ShieldSites, Scripts, Search }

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
            if (graph.settings.markPaletteMigrated()) graph.containers.migrateLegacyColors(dev.nerdx.kapsula.ui.components.ContainerVisuals.legacyColors)
            // Los contenedores temporales no sobreviven a un reinicio.
            graph.containers.getAll().filter { it.temporary }.forEach { graph.containers.delete(it.id) }
            val all = graph.containers.getAll()
            tabs.containerMap = all.associateBy { it.id }
            val ids = all.map { it.id }.toSet()
            graph.profiles.cleanupOrphans(ids)
            tabs.restore(ids)
            if (!graph.profiles.supported && !graph.settings.current().multiProfileWarningShown) {
                showMultiProfileWarning = true
            }
        }
    }

    /** Abre una pestaña en un contenedor temporal nuevo (se borra al cerrar su última pestaña). */
    fun openTemporary(url: String = "", after: dev.nerdx.kapsula.web.BrowserTab? = null) {
        if (!graph.profiles.supported) return
        viewModelScope.launch {
            val n = graph.containers.getAll().count { it.temporary } + 1
            val color = dev.nerdx.kapsula.ui.components.ContainerVisuals.colors.random()
            val c = graph.containers.create("Temporal $n", color, "timer", temporary = true)
            tabs.containerMap = tabs.containerMap + (c.id to c)
            tabs.openTab(url, c.id, applyRules = false, after = after)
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

    fun allowPopups(site: String) {
        viewModelScope.launch {
            graph.settings.setPopupAllowed(site, true)
            toast("Ventanas emergentes permitidas en $site. Vuelve a tocar el botón en la página.")
        }
    }

    suspend fun ruleContainerFor(url: String): String? = graph.rules.containerFor(url)

    // ------------------------------------------------------------------ botón de limpiar

    var fire by mutableStateOf<dev.nerdx.kapsula.ui.components.FireRequest?>(null)

    private fun startFire(message: String?, toastAfter: String?, action: () -> Unit) {
        fire = dev.nerdx.kapsula.ui.components.FireRequest({ action(); toastAfter?.let { toast(it) } }, message)
    }

    private fun containerName(id: String?): String =
        id?.let { cid -> containers.value.firstOrNull { it.id == cid }?.name } ?: "Sin contenedor"

    fun fireContainer(containerId: String?, isPrivate: Boolean, alsoHistory: Boolean) {
        val name = if (isPrivate) "sesión privada" else containerName(containerId)
        startFire("limpiando «$name»…", "«$name» quedó limpio") {
            graph.cleaner.clearContainer(containerId, isPrivate, alsoHistory)
        }
    }

    fun fireSite(tab: BrowserTab, alsoHistory: Boolean) {
        val site = UrlUtils.displayHost(tab.url)
        startFire("limpiando $site…", null) {
            val done = graph.cleaner.clearSite(tab, alsoHistory)
            toast(if (done != null) "Datos de $done borrados en «${if (tab.isPrivate) "privada" else containerName(tab.containerId)}»" else "No hay sitio que limpiar")
        }
    }

    fun fireAll(alsoHistory: Boolean) {
        startFire("limpiando todo…", "Todos los contenedores quedaron limpios") {
            graph.cleaner.clearAll(containers.value.map { it.id }, alsoHistory)
        }
    }

    var toastMessage by mutableStateOf<String?>(null)
    fun toast(msg: String) { toastMessage = msg }
}
