package dev.nerdx.kapsula.adblock

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.core.content.pm.PackageInfoCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import dev.nerdx.kapsula.data.SettingsStore
import dev.nerdx.kapsula.web.BrowserTab
import dev.nerdx.kapsula.web.RequestFilter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

data class BlockerStatus(
    val ready: Boolean = false,
    val working: Boolean = false,
    val native: Boolean = NativeEngine.available,
    val message: String = "Cargando listas…",
)

/**
 * Bloqueador nivel "Brave Shields": motor adblock-rust (red + cosmético). El motor compilado se
 * serializa a disco y se recarga al iniciar. Si la biblioteca nativa no carga, usa [SimpleBlocker].
 */
class AdBlocker(
    private val context: Context,
    private val settings: SettingsStore,
    private val lists: FilterListRepository,
    private val scope: CoroutineScope,
) : RequestFilter {
    private val lock = ReentrantReadWriteLock()
    private var handle = 0L
    @Volatile private var fallback: SimpleBlocker? = null
    @Volatile private var enabled = true
    private val loadMutex = Mutex()
    private val main = Handler(Looper.getMainLooper())
    private val cosmeticExecutor = Executors.newSingleThreadExecutor()
    private val dir = File(context.filesDir, "adblock").apply { mkdirs() }
    private val datFile = File(dir, "engine.dat")
    private val sigFile = File(dir, "engine.sig")
    private val popupFile = File(dir, "popup-hosts.txt")

    /** Hosts de reglas `||host^$popup` (adblock-rust no soporta la opción popup). */
    @Volatile private var popupHosts: Set<String> = emptySet()
    @Volatile private var popupThirdParty: Set<String> = emptySet()

    private val _status = MutableStateFlow(BlockerStatus())
    val status: StateFlow<BlockerStatus> = _status

    /** Devuelve true si el usuario desactivó el bloqueo en ese host (escudo por sitio). */
    @Volatile var isSiteExempt: (String) -> Boolean = { false }

    init {
        scope.launch { settings.settings.collect { enabled = it.adBlockEnabled } }
        scope.launch {
            lists.seedBuiltins()
            reload()
        }
    }

    // ------------------------------------------------------------------ motor

    private suspend fun signature(enabledLists: List<dev.nerdx.kapsula.data.db.FilterListEntity>): String {
        val pi = runCatching { context.packageManager.getPackageInfo(context.packageName, 0) }.getOrNull()
        val code = pi?.let { PackageInfoCompat.getLongVersionCode(it) } ?: 0
        return "v1|$code|" + enabledLists.sortedBy { it.id }.joinToString("|") { lists.versionTag(it) }
    }

    /** Carga el motor desde disco si sigue vigente o lo recompila con las listas activas. */
    suspend fun reload(forceRebuild: Boolean = false) = loadMutex.withLock {
        _status.value = _status.value.copy(working = true, message = "Preparando el motor…")
        withContext(Dispatchers.IO) {
            val enabledLists = lists.enabled()
            val sig = signature(enabledLists)
            if (NativeEngine.available) {
                var h = 0L
                var fromCache = false
                if (!forceRebuild && datFile.exists() && popupFile.exists() && sigFile.exists() &&
                    runCatching { sigFile.readText() }.getOrNull() == sig
                ) {
                    h = runCatching { NativeEngine.nativeDeserialize(datFile.readBytes()) }.getOrDefault(0L)
                    fromCache = h != 0L
                    if (fromCache) loadPopupHosts(runCatching { popupFile.readLines() }.getOrDefault(emptyList()))
                }
                if (h == 0L) {
                    val texts = enabledLists.mapNotNull { lists.text(it) }
                    val popupLines = PopupRules.extract(texts.asSequence().flatMap { it.lineSequence() })
                    loadPopupHosts(popupLines)
                    runCatching { popupFile.writeText(popupLines.joinToString("\n")) }
                    h = NativeEngine.nativeCreate(texts.toTypedArray())
                    if (h != 0L) {
                        NativeEngine.nativeSerialize(h)?.let { bytes ->
                            val tmp = File(dir, "engine.tmp")
                            runCatching {
                                tmp.writeBytes(bytes)
                                if (!tmp.renameTo(datFile)) { tmp.copyTo(datFile, true); tmp.delete() }
                                sigFile.writeText(sig)
                            }
                        }
                    }
                }
                val old = lock.write { val o = handle; handle = h; o }
                if (old != 0L) NativeEngine.nativeDestroy(old)
                Log.i(TAG, "Motor listo (caché=$fromCache, listas=${enabledLists.size})")
            } else {
                val texts = enabledLists.mapNotNull { lists.text(it) }
                fallback = SimpleBlocker.parse(texts.asSequence().flatMap { it.lineSequence() })
                loadPopupHosts(PopupRules.extract(texts.asSequence().flatMap { it.lineSequence() }))
            }
        }
        val n = lists.enabled().size
        _status.value = BlockerStatus(
            ready = true, working = false,
            message = (if (NativeEngine.available) "adblock-rust" else "Modo básico (sin motor nativo)") + " · $n listas activas",
        )
    }

    /** Descarga las listas activas (condicional) y recompila si alguna cambió. */
    suspend fun updateNow(): Int {
        _status.value = _status.value.copy(working = true, message = "Actualizando listas…")
        var changed = 0
        for (l in lists.enabled()) if (lists.download(l)) changed++
        settings.setLastFilterUpdate(System.currentTimeMillis())
        reload()
        return changed
    }

    private fun loadPopupHosts(lines: List<String>) {
        val all = HashSet<String>()
        val third = HashSet<String>()
        for (l in lines) {
            if (l.startsWith("3p:")) third += l.substring(3) else if (l.isNotBlank()) all += l
        }
        popupHosts = all
        popupThirdParty = third
    }

    /**
     * Navegación de documento (pestaña principal o ventana emergente) hacia [url] desde [sourceUrl].
     * Devuelve true si las listas la bloquean (reglas `$popup`, `$document`, sitios de badware).
     */
    override fun isNavigationBlocked(url: String, sourceUrl: String?, popup: Boolean): Boolean {
        if (!enabled || !url.startsWith("http")) return false
        val sourceHost = sourceUrl?.let { dev.nerdx.kapsula.util.UrlUtils.host(it) }
        if (sourceHost != null && isSiteExempt(sourceHost)) return false
        val host = dev.nerdx.kapsula.util.UrlUtils.host(url) ?: return false
        if (popup && PopupRules.matches(host, sourceHost, popupHosts, popupThirdParty)) return true
        if (!NativeEngine.available) return false
        return lock.read {
            val h = handle
            h != 0L && NativeEngine.nativeCheck(h, url, sourceUrl ?: url, "document") == 1
        }
    }

    // ------------------------------------------------------------------ red

    override fun intercept(tab: BrowserTab, request: WebResourceRequest): WebResourceResponse? {
        if (!enabled) return null
        val pageHost = tab.pageHost
        if (pageHost != null && isSiteExempt(pageHost)) return null
        val url = request.url.toString()
        if (!url.startsWith("http")) return null
        val source = tab.pageUrl ?: request.requestHeaders["Referer"] ?: url
        val block = if (NativeEngine.available) {
            lock.read {
                val h = handle
                h != 0L && NativeEngine.nativeCheck(h, url, source, requestType(request)) == 1
            }
        } else {
            val host = request.url.host
            host != null && fallback?.shouldBlock(host, pageHost) == true
        }
        if (!block) return null
        main.post { tab.blockedCount++ }
        return WebResourceResponse("text/plain", "utf-8", 403, "Blocked", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    // ------------------------------------------------------------------ cosmético

    private fun cosmeticActive(tab: BrowserTab): Boolean =
        enabled && NativeEngine.available && tab.pageHost?.let { !isSiteExempt(it) } != false

    @SuppressLint("RequiresFeature") // comprobado arriba con WebViewFeature
    override fun setupWebView(tab: BrowserTab, webView: WebView) {
        if (!NativeEngine.available) return
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return
        runCatching {
            WebViewCompat.addWebMessageListener(webView, BRIDGE, setOf("*")) { _, message, _, _, reply ->
                if (!cosmeticActive(tab) || tab.genericHide) return@addWebMessageListener
                val data = message.data ?: return@addWebMessageListener
                val exceptions = tab.cosmeticExceptions
                cosmeticExecutor.execute {
                    val css = runCatching {
                        val json = JSONObject(data)
                        val classes = json.optJSONArray("c").toStringArray()
                        val ids = json.optJSONArray("i").toStringArray()
                        val selectors = lock.read {
                            val h = handle
                            if (h == 0L) null else NativeEngine.nativeHiddenSelectors(h, classes, ids, exceptions)
                        }
                        selectors?.let { toCss(it.lineSequence()) }
                    }.getOrNull()
                    if (!css.isNullOrEmpty()) main.post { runCatching { reply.postMessage(css) } }
                }
            }
            WebViewCompat.addDocumentStartJavaScript(webView, CONTENT_SCRIPT, setOf("*"))
        }.onFailure { Log.w(TAG, "Sin bloqueo cosmético genérico", it) }
    }

    override fun onPageCommit(tab: BrowserTab, webView: WebView, url: String) {
        tab.cosmeticExceptions = emptyArray()
        tab.genericHide = false
        if (!cosmeticActive(tab) || !url.startsWith("http")) return
        val res = lock.read {
            val h = handle
            if (h == 0L) null else runCatching { NativeEngine.nativeCosmetic(h, url) }.getOrNull()
        } ?: return
        tab.genericHide = res.getOrNull(0) == "1"
        tab.cosmeticExceptions = res.getOrNull(2)?.split('\n')?.filter { it.isNotBlank() }?.toTypedArray() ?: emptyArray()
        val css = toCss(res.getOrNull(1).orEmpty().lineSequence())
        if (css.isEmpty()) return
        webView.evaluateJavascript(
            "(function(){var s=document.createElement('style');s.setAttribute('data-kapsula','s');" +
                "s.textContent=${JSONObject.quote(css)};(document.head||document.documentElement).appendChild(s);})();",
            null,
        )
    }

    /** Una regla por selector: un selector inválido no anula a los demás. */
    private fun toCss(selectors: Sequence<String>): String =
        selectors.map { it.trim() }.filter { it.isNotEmpty() && !it.contains('{') && !it.contains('}') }
            .joinToString("") { "$it{display:none!important}\n" }

    private fun JSONArray?.toStringArray(): Array<String> {
        if (this == null) return emptyArray()
        return Array(length().coerceAtMost(4000)) { optString(it) }
    }

    companion object {
        /** Tipo de recurso aproximado (WebView no lo expone): Accept + extensión. */
        fun requestType(r: WebResourceRequest): String {
            val accept = r.requestHeaders["Accept"] ?: r.requestHeaders["accept"] ?: ""
            val path = r.url.path?.lowercase() ?: ""
            return when {
                accept.startsWith("text/html") -> "sub_frame"
                accept.startsWith("text/css") || path.endsWith(".css") -> "stylesheet"
                accept.startsWith("image/") || IMG.any { path.endsWith(it) } -> "image"
                path.endsWith(".js") || path.endsWith(".mjs") -> "script"
                FONT.any { path.endsWith(it) } -> "font"
                MEDIA.any { path.endsWith(it) } -> "media"
                accept.contains("json") || accept.contains("xml") -> "xmlhttprequest"
                accept == "*/*" -> "script"
                else -> "other"
            }
        }

        private const val TAG = "AdBlocker"
        private const val BRIDGE = "__kapsulaCosmetic"
        private val IMG = listOf(".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif", ".ico", ".bmp")
        private val FONT = listOf(".woff", ".woff2", ".ttf", ".otf", ".eot")
        private val MEDIA = listOf(".mp4", ".webm", ".mp3", ".m4a", ".ogg", ".m3u8", ".mpd")

        /** Recolecta clases e ids de la página y aplica el CSS genérico que devuelve el motor. */
        private val CONTENT_SCRIPT = """
            (function(){
              if (window.__kapsulaCosRun) return; window.__kapsulaCosRun = 1;
              var port = window.$BRIDGE; if (!port) return;
              var seenC = new Set(), seenI = new Set(), pc = [], pi = [], timer = 0, style = null;
              function flush(){ timer = 0; while (pc.length || pi.length) {
                port.postMessage(JSON.stringify({c: pc.splice(0, 1500), i: pi.splice(0, 1500)})); } }
              function queue(){ if (!timer) timer = setTimeout(flush, 100); }
              function scan(el){
                if (!el || el.nodeType !== 1) return;
                var id = el.id; if (id && typeof id === 'string' && !seenI.has(id)) { seenI.add(id); pi.push(id); }
                var cl = el.classList; if (cl) for (var k = 0; k < cl.length; k++) { var c = cl[k]; if (!seenC.has(c)) { seenC.add(c); pc.push(c); } }
              }
              function scanTree(root){
                scan(root);
                if (root.querySelectorAll) { var all = root.querySelectorAll('[id],[class]'); for (var j = 0; j < all.length; j++) scan(all[j]); }
                queue();
              }
              port.onmessage = function(e){
                var css = e.data; if (!css) return;
                if (!style || !style.isConnected) { style = document.createElement('style'); style.setAttribute('data-kapsula', 'g');
                  (document.head || document.documentElement).appendChild(style); }
                style.textContent += css;
              };
              function start(){
                scanTree(document.documentElement);
                new MutationObserver(function(ms){
                  for (var i = 0; i < ms.length; i++) { var m = ms[i];
                    if (m.type === 'attributes') scan(m.target);
                    else for (var n = 0; n < m.addedNodes.length; n++) { var node = m.addedNodes[n]; if (node.nodeType === 1) scanTree(node); } }
                  queue();
                }).observe(document.documentElement, {childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id']});
              }
              if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start);
            })();
        """.trimIndent()
    }
}
