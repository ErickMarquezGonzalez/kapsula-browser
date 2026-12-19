package dev.nerdx.kapsula.scripts

import android.annotation.SuppressLint
import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ScriptHandler
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import dev.nerdx.kapsula.data.SettingsStore
import dev.nerdx.kapsula.data.db.UserScriptEntity
import dev.nerdx.kapsula.data.repo.ContainerRepository
import dev.nerdx.kapsula.web.BrowserTab
import dev.nerdx.kapsula.web.ScriptCommand
import dev.nerdx.kapsula.web.TabManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import org.json.JSONObject
import java.security.SecureRandom
import java.util.WeakHashMap

/**
 * Ejecuta los scripts de usuario. Cada script se registra en el WebView con
 * addDocumentStartJavaScript (cabecera + cuerpo), así corre aunque la CSP del sitio prohíba eval y
 * desde el inicio del documento. La comunicación con Kapsula va por un WebMessageListener con nombre
 * aleatorio que el último registro borra de `window` antes de que corra el código de la página.
 * Todo en el hilo principal.
 */
@SuppressLint("RequiresFeature")
class UserScriptHost(
    private val app: Application,
    private val scope: CoroutineScope,
    private val repo: UserScriptRepository,
    private val settings: SettingsStore,
    private val containers: ContainerRepository,
    private val tabs: TabManager,
) {
    private val random = SecureRandom()
    private val bridge = "_k" + randomHex(6)
    private val reg = "_k" + randomHex(6)
    private val template: String by lazy { app.assets.open("userscripts/head.js").bufferedReader().use { it.readText() } }

    private var enabled = true
    private var scripts: List<UserScriptEntity> = emptyList()
    private var containerNames: Map<String, String> = emptyMap()
    private val values = HashMap<String, JSONObject>()

    private val handlers = WeakHashMap<WebView, List<ScriptHandler>>()
    private val tokens = WeakHashMap<WebView, ArrayDeque<String>>()
    private val listening = WeakHashMap<WebView, Boolean>()
    private val lastOpen = HashMap<String, Long>()
    private var refreshJob: Job? = null

    val supported: Boolean by lazy {
        runCatching {
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) &&
                WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        }.getOrDefault(false)
    }

    init {
        scope.launch {
            values.putAll(repo.allValues())
            combine(repo.scripts, settings.settings, containers.containers) { s, st, c -> Triple(s, st.userScripts, c) }
                .collect { (s, on, c) ->
                    scripts = s
                    enabled = on
                    containerNames = c.associate { it.id to it.name }
                    scheduleRefresh()
                }
        }
    }

    private fun randomHex(bytes: Int): String = ByteArray(bytes).also { random.nextBytes(it) }.joinToString("") { "%02x".format(it) }

    /** Vuelve a registrar los scripts en todos los WebViews vivos (afecta a las próximas cargas). */
    private fun scheduleRefresh() {
        refreshJob?.cancel()
        refreshJob = scope.launch {
            delay(250)
            tabs.tabs.forEach { t -> t.webView?.let { register(t, it) } }
        }
    }

    fun setup(tab: BrowserTab, webView: WebView) {
        register(tab, webView)
    }

    fun onPageStarted(tab: BrowserTab) {
        tab.scriptsRan.clear()
        tab.scriptCommands.clear()
    }

    private fun applicable(tab: BrowserTab): List<UserScriptEntity> =
        if (!enabled) emptyList()
        else scripts.filter { it.enabled && it.code.isNotBlank() && ScriptCodec.matchesContext(it, tab.containerId, tab.isPrivate) }

    private fun register(tab: BrowserTab, webView: WebView) {
        if (!supported) return
        handlers.remove(webView)?.forEach { runCatching { it.remove() } }
        val list = applicable(tab)
        if (list.isEmpty()) return
        ensureListener(tab, webView)
        val token = randomHex(12)
        val q = tokens.getOrPut(webView) { ArrayDeque() }
        q.addLast(token)
        while (q.size > 8) q.removeFirst()
        val container = if (tab.isPrivate) "Privada" else tab.containerId?.let { containerNames[it] } ?: "Sin contenedor"
        val origins = setOf("*")
        val added = ArrayList<ScriptHandler>()
        runCatching {
            added += WebViewCompat.addDocumentStartJavaScript(webView, ScriptCodec.begin(reg), origins)
            for (s in list) {
                val vals = values[s.id]?.toString() ?: "{}"
                added += WebViewCompat.addDocumentStartJavaScript(webView, ScriptCodec.head(template, s, vals, bridge, reg, token, container), origins)
                added += WebViewCompat.addDocumentStartJavaScript(webView, ScriptCodec.body(s, reg), origins)
            }
            added += WebViewCompat.addDocumentStartJavaScript(webView, ScriptCodec.end(reg, bridge), origins)
        }.onFailure { Log.w(TAG, "No se pudieron registrar los scripts", it) }
        handlers[webView] = added
    }

    private fun ensureListener(tab: BrowserTab, webView: WebView) {
        if (listening[webView] == true) return
        listening[webView] = true
        runCatching {
            WebViewCompat.addWebMessageListener(webView, bridge, setOf("*")) { view, message, _, isMainFrame, reply ->
                handle(tab, view, message.data ?: return@addWebMessageListener, isMainFrame, reply)
            }
        }.onFailure { Log.w(TAG, "Sin canal para scripts", it) }
    }

    private fun handle(tab: BrowserTab, view: WebView, data: String, isMainFrame: Boolean, reply: JavaScriptReplyProxy) {
        if (data.length > 1_000_000) return
        val m = runCatching { JSONObject(data) }.getOrNull() ?: return
        if (tokens[view]?.contains(m.optString("tok")) != true) return
        val script = scripts.firstOrNull { it.id == m.optString("sid") && it.enabled } ?: return
        when (m.optString("t")) {
            "ran" -> if (isMainFrame && script.name !in tab.scriptsRan) tab.scriptsRan += script.name
            "error" -> {
                val text = m.optString("text").take(4000)
                scope.launch { repo.setError(script.id, text) }
                tabs.toast("Error en el script «${script.name}»")
            }
            "set" -> {
                val key = m.optString("k").take(500)
                val raw = m.optString("v")
                if (raw.length > 200_000 || raw == "undefined" || raw.isEmpty()) return
                val parsed = runCatching { JSONObject("{\"v\":$raw}").opt("v") }.getOrNull() ?: return
                values.getOrPut(script.id) { JSONObject() }.put(key, parsed)
                scope.launch { repo.putValue(script.id, key, raw) }
                scheduleRefresh()
            }
            "remove" -> {
                val key = m.optString("k")
                values[script.id]?.remove(key)
                scope.launch { repo.removeValue(script.id, key) }
                scheduleRefresh()
            }
            "notify" -> tabs.toast("${script.name}: ${m.optString("text").take(300)}")
            "openTab" -> {
                val url = m.optString("url")
                val scheme = runCatching { Uri.parse(url).scheme?.lowercase() }.getOrNull()
                if (scheme != "http" && scheme != "https") return
                val now = System.currentTimeMillis()
                if (now - (lastOpen[tab.id] ?: 0L) < 2000) return
                lastOpen[tab.id] = now
                tabs.openTab(url, tab.containerId, private = tab.isPrivate, applyRules = !tab.isPrivate, after = tab)
            }
            "copy" -> {
                val now = System.currentTimeMillis()
                if (now - (lastOpen["copy:" + tab.id] ?: 0L) < 1000) return
                lastOpen["copy:" + tab.id] = now
                val cm = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                cm.setPrimaryClip(ClipData.newPlainText(script.name, m.optString("text").take(100_000)))
            }
            "menu" -> {
                if (!isMainFrame || tab.scriptCommands.size >= 30) return
                val id = m.optString("id")
                val name = m.optString("name").take(80).ifBlank { return }
                tab.scriptCommands += ScriptCommand(script.name, name) { runCatching { reply.postMessage(id) } }
            }
        }
    }

    private companion object {
        const val TAG = "UserScripts"
    }
}
