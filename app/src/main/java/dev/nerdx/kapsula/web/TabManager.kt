package dev.nerdx.kapsula.web

import android.annotation.SuppressLint
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.ConsoleMessage
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import dev.nerdx.kapsula.data.Settings
import dev.nerdx.kapsula.data.SettingsStore
import dev.nerdx.kapsula.data.db.DomainRuleEntity
import dev.nerdx.kapsula.data.repo.HistoryRepository
import dev.nerdx.kapsula.data.repo.RuleRepository
import dev.nerdx.kapsula.data.repo.SavedTab
import dev.nerdx.kapsula.data.repo.TabRepository
import dev.nerdx.kapsula.util.UrlUtils
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import java.util.UUID

sealed interface BrowserEvent {
    data class Toast(val message: String) : BrowserEvent
    data class External(val intent: Intent, val fallbackUrl: String?, val tabId: String) : BrowserEvent
}

data class LinkMenuRequest(val tabId: String, val linkUrl: String?, val imageUrl: String?)

class FileChooserRequest(
    val callback: ValueCallback<Array<Uri>>,
    val params: WebChromeClient.FileChooserParams,
)

/** Decide si una petición de subrecurso debe bloquearse. */
interface RequestFilter {
    /** Devuelve una respuesta vacía si la petición se bloquea, o null para dejarla pasar. */
    fun intercept(tab: BrowserTab, request: WebResourceRequest): WebResourceResponse?

    /** Configura un WebView recién creado (scripts de documento, listeners). */
    fun setupWebView(tab: BrowserTab, webView: WebView) {}

    /** La página empezó a mostrarse: momento para inyectar el CSS cosmético. */
    fun onPageCommit(tab: BrowserTab, webView: WebView, url: String) {}

    /** Navegación de documento bloqueada por las listas (sitios maliciosos, `$popup`, `$document`). */
    fun isNavigationBlocked(url: String, sourceUrl: String?, popup: Boolean): Boolean = false
}

/**
 * Dueño de todas las pestañas y sus WebViews. Vive en el Application para sobrevivir a la
 * Activity; los WebViews usan un MutableContextWrapper que apunta a la Activity mientras existe.
 * Todo se ejecuta en el hilo principal salvo [RequestFilter.intercept].
 */
private const val EVAL_BLOCKED = "__kapsula_eval_blocked__"

/** Valor por defecto de openTab: usar el contenedor por defecto del espacio activo. */
const val SPACE_DEFAULT = "\u0000space"

class TabManager(
    private val app: Application,
    private val scope: CoroutineScope,
    private val profiles: ProfileManager,
    private val settingsStore: SettingsStore,
    private val history: HistoryRepository,
    private val rulesRepo: RuleRepository,
    private val tabRepo: TabRepository,
    private val downloads: DownloadHelper,
) {
    private val contextWrapper = MutableContextWrapper(app)
    private val mainHandler = Handler(Looper.getMainLooper())

    val tabs = mutableStateListOf<BrowserTab>()
    var selectedId by mutableStateOf<String?>(null)
        private set
    val selected: BrowserTab? get() = tabs.firstOrNull { it.id == selectedId }

    /** Espacios (grupos de pestañas). La barra y el selector solo muestran las del espacio activo. */
    var spaces by mutableStateOf(listOf(Spaces.DEFAULT))
        private set
    var activeSpace by mutableStateOf(Spaces.DEFAULT_ID)
        private set

    fun spaceOf(tab: BrowserTab): String = tab.spaceId?.takeIf { id -> spaces.any { it.id == id } } ?: Spaces.DEFAULT_ID
    val visibleTabs: List<BrowserTab> get() = tabs.filter { spaceOf(it) == activeSpace }

    /** Cambia de espacio y selecciona su última pestaña usada (o abre una). */
    fun switchSpace(id: String) {
        if (spaces.none { it.id == id }) return
        activeSpace = id
        scope.launch { settingsStore.setActiveSpace(id) }
        val target = visibleTabs.maxByOrNull { it.lastActive }
        if (target != null) select(target.id) else openTab()
    }

    fun saveSpaces(list: List<Space>) {
        val fixed = Spaces.parse(Spaces.encode(list))
        // Las pestañas de un espacio eliminado pasan al principal.
        tabs.filter { t -> t.spaceId != null && fixed.none { it.id == t.spaceId } }.forEach { it.spaceId = null }
        spaces = fixed
        scope.launch { settingsStore.setSpaces(Spaces.encode(fixed)) }
        if (fixed.none { it.id == activeSpace }) switchSpace(Spaces.DEFAULT_ID)
    }

    var linkMenu by mutableStateOf<LinkMenuRequest?>(null)
    var blockedPopup by mutableStateOf<BlockedPopup?>(null)
    var appLinkPrompt by mutableStateOf<AppLinkPrompt?>(null)
    val appLinks = AppLinks(app)
    var fileChooser by mutableStateOf<FileChooserRequest?>(null)
    var customView by mutableStateOf<View?>(null)
        private set
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    private val _events = MutableSharedFlow<BrowserEvent>(extraBufferCapacity = 16)
    val events: SharedFlow<BrowserEvent> = _events

    @Volatile var requestFilter: RequestFilter? = null
    var scriptHost: dev.nerdx.kapsula.scripts.UserScriptHost? = null

    /** Contenedores por id (identidad, temporal, aislamiento). Lo actualiza el AppGraph. */
    var containerMap: Map<String, dev.nerdx.kapsula.data.db.ContainerEntity> = emptyMap()

    /** Se cerró la última pestaña de un contenedor temporal. */
    var onTemporaryEmpty: (String) -> Unit = {}

    private var rules: List<DomainRuleEntity> = emptyList()
    var settings: Settings = Settings()
        private set
    private var privateProfile: String? = null
    var restored by mutableStateOf(false)
        private set

    val containersSupported: Boolean get() = profiles.supported
    private var remoteDebugApplied = false
    private var erudaSource: String? = null

    init {
        scope.launch { rulesRepo.rules.collect { rules = it } }
        scope.launch {
            settingsStore.settings.collect { s ->
                val old = settings
                settings = s
                if (s.spacesJson != old.spacesJson || spaces.size == 1) spaces = Spaces.parse(s.spacesJson)
                if (s.remoteDebugging != remoteDebugApplied) {
                    remoteDebugApplied = s.remoteDebugging
                    runCatching { WebView.setWebContentsDebuggingEnabled(s.remoteDebugging) }
                }
                if (old.javaScriptEnabled != s.javaScriptEnabled || old.blockThirdPartyCookies != s.blockThirdPartyCookies) {
                    tabs.forEach { t -> t.webView?.let { applySettings(it, t.profileName) } }
                }
            }
        }
    }

    // ---------------------------------------------------------------- ciclo de vida

    fun attach(context: Context) {
        contextWrapper.baseContext = context
    }

    fun detach(context: Context) {
        if (contextWrapper.baseContext === context) {
            tabs.forEach { t -> t.webView?.let { (it.parent as? ViewGroup)?.removeView(it) } }
            contextWrapper.baseContext = app
        }
    }

    fun onForeground() {
        runCatching { selected?.webView?.resumeTimers() }
        selected?.webView?.onResume()
    }

    fun onBackground() {
        selected?.webView?.onPause()
        runCatching { selected?.webView?.pauseTimers() }
        CookieManager.getInstance().flush()
        tabs.forEach { t -> if (!t.isPrivate && t.profileName.isNotEmpty()) runCatching { profiles.cookieManager(t.profileName).flush() } }
    }

    /** Suspende todos los WebViews que no se ven (presión de memoria). */
    fun trimMemory() {
        tabs.filter { it.id != selectedId && it.webView != null }.forEach { suspendTab(it) }
    }

    /** Restaura las pestañas guardadas. Se llama una vez al iniciar. */
    @OptIn(FlowPreview::class)
    suspend fun restore(validContainers: Set<String>) {
        if (restored) return
        val s = settingsStore.current()
        settings = s
        val saved = if (s.restoreTabs) tabRepo.load() else emptyList()
        spaces = Spaces.parse(s.spacesJson)
        activeSpace = s.activeSpace.takeIf { id -> spaces.any { it.id == id } } ?: Spaces.DEFAULT_ID
        for (t in saved) {
            val container = t.containerId?.takeIf { it in validContainers && profiles.supported }
            tabs += BrowserTab(t.id, container, false, t.url, t.title).also { it.spaceId = t.spaceId }
        }
        val sel = saved.firstOrNull { it.selected }?.id?.takeIf { id -> visibleTabs.any { it.id == id } }
            ?: visibleTabs.lastOrNull()?.id
        restored = true
        if (sel != null) select(sel) else openTab()
        scope.launch {
            snapshotFlow {
                tabs.filter { !it.isPrivate && containerMap[it.containerId]?.temporary != true }.map { SavedTab(it.id, it.url, it.title, it.containerId, it.id == selectedId, it.spaceId) }
            }.distinctUntilChanged().debounce(600).collect { tabRepo.save(it) }
        }
    }

    // ---------------------------------------------------------------- pestañas

    fun ruleContainerFor(url: String): String? {
        if (!profiles.supported) return null
        val host = UrlUtils.host(url) ?: return null
        return DomainRuleMatcher.match(host, rules)?.containerId
    }

    /**
     * Abre una pestaña. Si [applyRules] y hay una regla para la URL, la regla decide el contenedor.
     */
    fun openTab(
        url: String = "",
        containerId: String? = SPACE_DEFAULT,
        private: Boolean = false,
        select: Boolean = true,
        applyRules: Boolean = true,
        after: BrowserTab? = null,
    ): BrowserTab {
        val isPrivate = private && profiles.supported
        val space = after?.let { spaceOf(it) } ?: activeSpace
        val requested = if (containerId == SPACE_DEFAULT) {
            spaces.firstOrNull { it.id == space }?.containerId?.takeIf { it in containerMap }
        } else containerId
        var container = if (isPrivate || !profiles.supported) null else requested
        if (!isPrivate && applyRules && url.isNotBlank()) ruleContainerFor(url)?.let { container = it }
        val tab = BrowserTab(UUID.randomUUID().toString(), container, isPrivate, url, "")
        tab.spaceId = space.takeIf { it != Spaces.DEFAULT_ID }
        val index = after?.let { tabs.indexOf(it) }?.takeIf { it >= 0 }?.plus(1) ?: tabs.size
        tabs.add(index, tab)
        if (select) select(tab.id)
        return tab
    }

    fun select(id: String) {
        val tab = tabs.firstOrNull { it.id == id } ?: return
        val previous = selected
        if (previous != null && previous.id != id) previous.webView?.onPause()
        val space = spaceOf(tab)
        if (space != activeSpace) { activeSpace = space; scope.launch { settingsStore.setActiveSpace(space) } }
        selectedId = id
        tab.lastActive = System.currentTimeMillis()
        ensureWebView(tab)
        tab.webView?.onResume()
        trimLiveWebViews()
    }

    fun close(id: String) {
        val tab = tabs.firstOrNull { it.id == id } ?: return
        val index = visibleTabs.indexOf(tab)
        destroyWebView(tab)
        tabs.remove(tab)
        if (tab.isPrivate && tabs.none { it.isPrivate }) endPrivateSession()
        checkTemporary(setOf(tab.containerId))
        if (selectedId == id) {
            selectedId = null
            val vis = visibleTabs
            val next = vis.getOrNull(index) ?: vis.getOrNull(index - 1)
            if (next != null) select(next.id) else openTab()
        }
    }

    /** Cierra todas las pestañas del espacio activo. */
    fun closeAll() {
        val victims = visibleTabs
        victims.forEach { destroyWebView(it) }
        val containers = victims.map { it.containerId }.toSet()
        tabs.removeAll(victims.toSet())
        selectedId = null
        if (victims.any { it.isPrivate } && tabs.none { it.isPrivate }) endPrivateSession()
        checkTemporary(containers)
        openTab()
    }

    /** Cierra (sin abrir otra) todas las pestañas que cumplan [predicate]. */
    fun closeWhere(predicate: (BrowserTab) -> Boolean) {
        val victims = tabs.filter(predicate)
        if (victims.isEmpty()) return
        val selWasVictim = victims.any { it.id == selectedId }
        victims.forEach { destroyWebView(it); tabs.remove(it) }
        if (victims.any { it.isPrivate } && tabs.none { it.isPrivate }) endPrivateSession()
        checkTemporary(victims.map { it.containerId }.toSet())
        if (selWasVictim) {
            selectedId = null
            val next = visibleTabs.maxByOrNull { it.lastActive }
            if (next != null) select(next.id) else openTab()
        }
    }

    private fun checkTemporary(ids: Set<String?>) {
        for (id in ids) {
            if (id == null || containerMap[id]?.temporary != true) continue
            if (tabs.none { !it.isPrivate && it.containerId == id }) onTemporaryEmpty(id)
        }
    }

    /** Recrea los WebViews de un contenedor (cambió su identidad); conservan su historial. */
    fun refreshContainer(id: String) {
        tabs.filter { !it.isPrivate && it.containerId == id && it.webView != null }.forEach { t ->
            suspendTab(t)
            if (t.id == selectedId) ensureWebView(t)
        }
    }

    // ---------------------------------------------------------------- escritorio por sitio, aislamiento

    private fun siteOf(url: String): String? = UrlUtils.host(url)?.let { UrlUtils.baseDomain(it.removePrefix("www.")) }

    fun wantsDesktop(url: String): Boolean = siteOf(url)?.let { it in settings.desktopSites } ?: false

    /** Contenedor aislado: si [url] no es de sus sitios (ninguna regla), debe abrirse fuera. */
    private fun leavesIsolation(tab: BrowserTab, url: String): Boolean {
        if (tab.isPrivate) return false
        val c = tab.containerId?.let { containerMap[it] } ?: return false
        if (c.isolated.isNullOrEmpty()) return false
        if (ruleContainerFor(url) != null) return false
        val host = UrlUtils.host(url) ?: return false
        val current = tab.pageHost
        return current == null || UrlUtils.baseDomain(current) != UrlUtils.baseDomain(host)
    }

    private fun containerLanguage(tab: BrowserTab): String? =
        if (tab.isPrivate) null else tab.containerId?.let { containerMap[it]?.language }?.takeIf { Identity.validLanguage(it) }

    private fun userAgentFor(tab: BrowserTab, desktop: Boolean): String? {
        val mobile = mobileUserAgent ?: return null
        val custom = if (tab.isPrivate) null else tab.containerId?.let { containerMap[it]?.userAgent }
        val base = Identity.userAgentFor(custom, mobile) ?: mobile
        return if (desktop) desktopUserAgent(base) else base
    }

    /** Carga con el idioma del contenedor en Accept-Language (solo la petición del documento). */
    private fun loadInto(tab: BrowserTab, wv: WebView, url: String, referer: String? = null) {
        val lang = containerLanguage(tab)
        if (lang == null && referer == null) { wv.loadUrl(url); return }
        val headers = HashMap<String, String>()
        if (lang != null) headers["Accept-Language"] = Identity.acceptLanguage(lang)
        if (referer != null) headers["Referer"] = referer
        wv.loadUrl(url, headers)
    }

    fun move(from: Int, to: Int) {
        if (from !in tabs.indices || to !in tabs.indices) return
        tabs.add(to, tabs.removeAt(from))
    }

    // ---------------------------------------------------------------- navegación

    /** Navega desde lo que el usuario escribió en la barra. */
    fun submit(input: String) {
        val tab = selected ?: openTab()
        val url = UrlUtils.toUrl(input, settings.searchTemplate)
        if (url.isNotBlank()) load(tab, url)
    }

    fun load(tab: BrowserTab, url: String) {
        if (!tab.isPrivate) {
            val rc = ruleContainerFor(url)
            if (rc != null && rc != tab.containerId) {
                if (tab.isBlank && tab.savedState == null) {
                    destroyWebView(tab)
                    tab.containerId = rc
                } else {
                    openTab(url, rc, applyRules = false, after = tab)
                    return
                }
            } else if (rc == null && leavesIsolation(tab, url)) {
                if (tab.isBlank && tab.savedState == null) {
                    destroyWebView(tab)
                    tab.containerId = null
                } else {
                    openTab(url, null, applyRules = false, after = tab)
                    return
                }
            }
        }
        tab.url = url
        val desktop = wantsDesktop(url)
        val existing = tab.webView
        if (existing != null && desktop != tab.desktopMode) userAgentFor(tab, desktop)?.let { existing.settings.userAgentString = it }
        tab.desktopMode = desktop
        val wv = existing ?: createWebView(tab)
        loadInto(tab, wv, url)
    }

    /** Reabre la URL actual en otro contenedor (pestaña nueva). */
    fun reopenIn(tab: BrowserTab, containerId: String?, private: Boolean = false) {
        if (tab.isBlank) {
            if (private != tab.isPrivate) {
                close(tab.id); openTab(containerId = containerId, private = private); return
            }
            destroyWebView(tab)
            tab.containerId = if (profiles.supported) containerId else null
            return
        }
        openTab(tab.url, containerId, private = private, applyRules = false, after = tab)
    }

    fun goBack(): Boolean {
        val wv = selected?.webView ?: return false
        if (customView != null) { exitFullscreen(); return true }
        return if (wv.canGoBack()) { wv.goBack(); true } else false
    }

    fun goForward() { selected?.webView?.takeIf { it.canGoForward() }?.goForward() }

    fun reload() {
        val tab = selected ?: return
        val wv = tab.webView
        if (wv == null) { if (!tab.isBlank) ensureWebView(tab) } else if (tab.loading) wv.stopLoading() else wv.reload()
    }

    fun reload(tab: BrowserTab) { tab.webView?.reload() }

    fun goHome() {
        val tab = selected ?: return
        destroyWebView(tab)
        tab.savedState = null
        tab.url = ""
        tab.title = ""
        tab.canGoBack = false
        tab.canGoForward = false
    }

    // ---------------------------------------------------------------- WebViews

    private fun ensureWebView(tab: BrowserTab) {
        if (tab.webView != null) return
        val state = tab.savedState
        if (tab.isBlank && state == null) return
        tab.desktopMode = wantsDesktop(tab.url)
        val wv = createWebView(tab)
        tab.savedState = null
        val restoredList = state?.let { runCatching { wv.restoreState(it) }.getOrNull() }
        if (restoredList == null || restoredList.size == 0) loadInto(tab, wv, tab.url)
    }

    private fun profileFor(tab: BrowserTab): String = when {
        tab.isPrivate -> privateProfile ?: profiles.newPrivateProfileName().also { privateProfile = it }
        else -> profiles.profileNameFor(tab.containerId)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView(tab: BrowserTab): WebView {
        val wv = WebView(contextWrapper)
        tab.profileName = profileFor(tab)
        // El perfil se asigna ANTES de cualquier carga.
        profiles.apply(wv, tab.profileName)
        wv.settings.apply {
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            mediaPlaybackRequiresUserGesture = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            allowFileAccess = false
            allowContentAccess = false
            setGeolocationEnabled(false)
            // Quita la marca "wv" para que los sitios no traten a Kapsula como WebView embebido.
            val mobile = mobileUserAgent ?: userAgentString.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
                .also { mobileUserAgent = it }
            userAgentString = userAgentFor(tab, tab.desktopMode) ?: mobile
        }
        containerLanguage(tab)?.let { lang ->
            if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                runCatching { androidx.webkit.WebViewCompat.addDocumentStartJavaScript(wv, Identity.languageScript(lang), setOf("*")) }
            }
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.SAFE_BROWSING_ENABLE)) {
            // Sin consultas a servicios de Google.
            WebSettingsCompat.setSafeBrowsingEnabled(wv.settings, false)
        }
        if (tab.isPrivate) wv.settings.cacheMode = android.webkit.WebSettings.LOAD_NO_CACHE
        applySettings(wv, tab.profileName)
        wv.isFocusable = true
        wv.isFocusableInTouchMode = true
        wv.webViewClient = Client(tab)
        wv.webChromeClient = Chrome(tab)
        wv.setDownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            startDownload(tab, url, userAgent, contentDisposition, mimeType)
        }
        wv.setOnLongClickListener { onLongPress(tab, wv) }
        requestFilter?.setupWebView(tab, wv)
        scriptHost?.setup(tab, wv)
        wv.setFindListener { active, total, done ->
            if (done) { tab.findCurrent = if (total == 0) 0 else active + 1; tab.findTotal = total }
        }
        tab.webView = wv
        return wv
    }

    private var mobileUserAgent: String? = null

    private fun desktopUserAgent(mobile: String): String =
        mobile.replace(Regex("\\(Linux; Android [^)]*\\)"), "(X11; Linux x86_64)").replace(" Mobile", "")

    /** Versión de escritorio: se recuerda por sitio (todas las pestañas y contenedores). */
    fun setDesktopMode(tab: BrowserTab, enabled: Boolean) {
        tab.desktopMode = enabled
        siteOf(tab.url)?.let { site ->
            settings = settings.copy(desktopSites = if (enabled) settings.desktopSites + site else settings.desktopSites - site)
            scope.launch { settingsStore.setDesktopSite(site, enabled) }
        }
        val wv = tab.webView ?: return
        userAgentFor(tab, enabled)?.let { wv.settings.userAgentString = it }
        wv.reload()
    }

    fun find(tab: BrowserTab, query: String) {
        tab.findQuery = query
        if (query.isEmpty()) { tab.webView?.clearMatches(); tab.findCurrent = 0; tab.findTotal = 0 }
        else tab.webView?.findAllAsync(query)
    }

    fun findNext(tab: BrowserTab, forward: Boolean) { tab.webView?.findNext(forward) }

    fun closeFind(tab: BrowserTab) {
        tab.webView?.clearMatches()
        tab.findQuery = null
        tab.findCurrent = 0
        tab.findTotal = 0
    }

    // ---------------------------------------------------------------- herramientas de desarrollador

    fun setDevRecording(tab: BrowserTab, on: Boolean) { tab.dev.recording = on }

    /** Ejecuta código en la página. Intenta con eval (mejor formato y errores); si la CSP lo prohíbe, lo envía tal cual. */
    fun evalJs(tab: BrowserTab, code: String) {
        val wv = tab.webView ?: return
        tab.dev.addConsole(ConsoleLevel.INPUT, code)
        val wrapped = "(function(){try{var r=(0,eval)(" + org.json.JSONObject.quote(code) + ");" +
            "if(r===undefined)return 'undefined';if(typeof r==='function')return String(r);" +
            "if(r instanceof Element)return r.outerHTML.slice(0,4000);" +
            "if(typeof r==='object'&&r!==null){try{return JSON.stringify(r,null,2)}catch(e){return String(r)}}" +
            "return typeof r==='string'?JSON.stringify(r):String(r)}catch(e){" +
            "if(e instanceof EvalError)return '$EVAL_BLOCKED';return '\u26a0 '+(e&&e.stack?e.stack:e)}})()"
        wv.evaluateJavascript(wrapped) { raw ->
            val result = decodeJsString(raw)
            if (result == EVAL_BLOCKED) {
                wv.evaluateJavascript(code) { r2 -> tab.dev.addConsole(ConsoleLevel.RESULT, r2 ?: "undefined") }
            } else {
                tab.dev.addConsole(if (result.startsWith("\u26a0")) ConsoleLevel.ERROR else ConsoleLevel.RESULT, result)
            }
        }
    }

    /** HTML del DOM actual (no el original descargado). */
    fun pageSource(tab: BrowserTab, onResult: (String) -> Unit) {
        val wv = tab.webView ?: return onResult("")
        val js = "(document.doctype?'<!DOCTYPE '+document.doctype.name+'>\\n':'')+document.documentElement.outerHTML"
        wv.evaluateJavascript(js) { onResult(decodeJsString(it)) }
    }

    /** Cookies del perfil del contenedor para la URL actual + localStorage y sessionStorage. */
    fun pageStorage(tab: BrowserTab, onResult: (cookies: List<Pair<String, String>>, local: List<Pair<String, String>>, session: List<Pair<String, String>>) -> Unit) {
        val wv = tab.webView ?: return onResult(emptyList(), emptyList(), emptyList())
        val url = tab.url
        val cm = if (tab.profileName.isNotEmpty()) profiles.cookieManager(tab.profileName) else CookieManager.getInstance()
        val cookies = runCatching { cm.getCookie(url) }.getOrNull().orEmpty()
            .split(";").map { it.trim() }.filter { it.isNotEmpty() }
            .map { c -> c.substringBefore('=') to c.substringAfter('=', "") }
        val js = "(function(){function d(s){var o=[];try{for(var i=0;i<s.length;i++){var k=s.key(i);o.push([k,String(s.getItem(k)).slice(0,4000)])}}catch(e){}return o}" +
            "var r={l:[],s:[]};try{r.l=d(localStorage)}catch(e){}try{r.s=d(sessionStorage)}catch(e){}return JSON.stringify(r)})()"
        wv.evaluateJavascript(js) { raw ->
            fun parse(a: org.json.JSONArray?): List<Pair<String, String>> =
                if (a == null) emptyList() else (0 until a.length()).mapNotNull { i -> a.optJSONArray(i)?.let { it.optString(0) to it.optString(1) } }
            val o = runCatching { org.json.JSONObject(decodeJsString(raw)) }.getOrNull()
            onResult(cookies, parse(o?.optJSONArray("l")), parse(o?.optJSONArray("s")))
        }
    }

    /** Inyecta Eruda (incluido en la app, sin red) en la página: elementos, estilos, consola, recursos. */
    fun openInspector(tab: BrowserTab) {
        val wv = tab.webView ?: return
        scope.launch {
            val src = erudaSource ?: kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.IO) {
                runCatching { app.assets.open("devtools/eruda.js").bufferedReader().use { it.readText() } }.getOrNull()
            }?.also { erudaSource = it }
            if (src == null) { toast("No se pudo cargar el inspector"); return@launch }
            // Se anulan define/module/exports para que la página (AMD/CommonJS) no capture el módulo.
            val js = "(function(){if(!window.eruda){(function(define,module,exports){\n" + src +
                "\n}).call(window,undefined,undefined,undefined)}" +
                "if(window.eruda){if(!window.__kapsulaEruda){window.__kapsulaEruda=1;eruda.init({defaults:{theme:'Dark'}})}eruda.show()}})()"
            wv.evaluateJavascript(js, null)
        }
    }

    private fun decodeJsString(raw: String?): String {
        if (raw == null || raw == "null") return ""
        return runCatching { org.json.JSONTokener(raw).nextValue() as? String }.getOrNull() ?: raw
    }

    private fun applySettings(wv: WebView, profileName: String) {
        @Suppress("SetJavaScriptEnabled")
        wv.settings.javaScriptEnabled = settings.javaScriptEnabled
        val cm = if (profileName.isNotEmpty()) profiles.cookieManager(profileName) else CookieManager.getInstance()
        runCatching { cm.setAcceptThirdPartyCookies(wv, !settings.blockThirdPartyCookies) }
    }

    private fun suspendTab(tab: BrowserTab) {
        val wv = tab.webView ?: return
        val bundle = Bundle()
        runCatching { wv.saveState(bundle) }
        tab.savedState = if (bundle.isEmpty) null else bundle
        destroyWebView(tab)
    }

    fun destroyWebView(tab: BrowserTab) {
        val wv = tab.webView ?: return
        tab.webView = null
        tab.loading = false
        runCatching {
            wv.stopLoading()
            (wv.parent as? ViewGroup)?.removeView(wv)
            wv.setOnLongClickListener(null)
            wv.setDownloadListener(null)
            wv.webChromeClient = null
            wv.destroy()
        }
    }

    /** Mantiene vivos solo el WebView visible y los [MAX_BACKGROUND_LIVE] más recientes. */
    private fun trimLiveWebViews() {
        tabs.filter { it.webView != null && it.id != selectedId }
            .sortedByDescending { it.lastActive }
            .drop(MAX_BACKGROUND_LIVE)
            .forEach { suspendTab(it) }
    }

    /** Destruye los WebViews de las pestañas indicadas (sin cerrarlas) para liberar sus perfiles. */
    fun releaseWebViews(predicate: (BrowserTab) -> Boolean) {
        tabs.filter(predicate).forEach { destroyWebView(it); it.savedState = null }
    }

    private fun endPrivateSession() {
        val name = privateProfile ?: return
        privateProfile = null
        deleteProfileWithRetry(name)
    }

    fun deleteProfileWithRetry(name: String, onDone: (Boolean) -> Unit = {}) {
        scope.launch {
            repeat(6) {
                delay(400L + it * 600L)
                if (profiles.delete(name)) { onDone(true); return@launch }
            }
            onDone(false)
        }
    }

    // ---------------------------------------------------------------- acciones

    private fun startDownload(tab: BrowserTab, url: String, userAgent: String?, disposition: String?, mime: String?) {
        val cookies = runCatching {
            if (tab.profileName.isNotEmpty()) profiles.cookieManager(tab.profileName).getCookie(url)
            else CookieManager.getInstance().getCookie(url)
        }.getOrNull()
        when (val r = downloads.enqueue(url, userAgent, disposition, mime, cookies, tab.pageUrl, tab.containerId, record = true)) {
            is DownloadHelper.Result.Started -> toast("Descargando ${r.fileName}")
            is DownloadHelper.Result.Failed -> toast(r.reason)
        }
    }

    fun download(tab: BrowserTab, url: String) =
        startDownload(tab, url, tab.webView?.settings?.userAgentString, null, null)

    private fun onLongPress(tab: BrowserTab, wv: WebView): Boolean {
        val r = wv.hitTestResult
        return when (r.type) {
            WebView.HitTestResult.SRC_ANCHOR_TYPE -> {
                linkMenu = LinkMenuRequest(tab.id, r.extra, null); true
            }
            WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE -> {
                val image = r.extra
                val handler = Handler(Looper.getMainLooper()) { msg ->
                    linkMenu = LinkMenuRequest(tab.id, msg.data.getString("url") ?: image, image); true
                }
                wv.requestFocusNodeHref(handler.obtainMessage())
                true
            }
            WebView.HitTestResult.IMAGE_TYPE -> {
                linkMenu = LinkMenuRequest(tab.id, null, r.extra); true
            }
            else -> false
        }
    }

    fun exitFullscreen() {
        customViewCallback?.onCustomViewHidden()
        customView = null
        customViewCallback = null
    }

    fun toast(msg: String) { _events.tryEmit(BrowserEvent.Toast(msg)) }

    /**
     * Decide si una ventana emergente pendiente se abre. Devuelve true si se acepta (y entra en la barra).
     * - Bloqueada siempre si las listas la marcan (anuncios, `$popup`, sitios de badware).
     * - Se abre si es del mismo sitio que la página que la abrió, si viene de un enlace real cuyo destino
     *   coincide, o si el usuario permitió las ventanas emergentes en ese sitio.
     * - Si no, se bloquea y se ofrece abrirla con la barra de aviso.
     */
    private fun decidePopup(tab: BrowserTab, view: WebView, url: String): Boolean {
        val info = tab.popup ?: return true
        tab.popup = null
        val opener = tabs.firstOrNull { it.id == info.openerId }
        val openerHost = UrlUtils.host(info.openerUrl)
        val host = UrlUtils.host(url)
        val filter = requestFilter
        val listed = filter?.isNavigationBlocked(url, info.openerUrl, popup = true) == true
        val sameSite = host != null && openerHost != null && UrlUtils.baseDomain(host) == UrlUtils.baseDomain(openerHost)
        val fromRealLink = host != null && info.anchorHost != null && host == info.anchorHost
        val openerSite = openerHost?.let { UrlUtils.baseDomain(it.removePrefix("www.")) } ?: ""
        val allowedSite = openerSite in settings.popupAllowedSites
        val accept = !listed && (!settings.blockPopups || sameSite || fromRealLink || allowedSite)
        if (accept) {
            val index = opener?.let { tabs.indexOf(it) }?.takeIf { it >= 0 }?.plus(1) ?: tabs.size
            tabs.add(index, tab)
            select(tab.id)
            return true
        }
        mainHandler.post { destroyWebView(tab) }
        if (opener != null) opener.blockedCount++
        if (!listed && url.startsWith("http")) {
            blockedPopup = BlockedPopup(info.openerId, url, openerSite)
        }
        return false
    }

    /** Abre una ventana emergente bloqueada como pestaña normal en el contenedor de la página. */
    fun openBlockedPopup(popup: BlockedPopup) {
        blockedPopup = null
        val opener = tabs.firstOrNull { it.id == popup.openerTabId }
        openTab(popup.url, opener?.containerId, private = opener?.isPrivate == true, applyRules = true, after = opener)
    }

    // ---------------------------------------------------------------- enlaces de apps

    /**
     * El usuario tocó un enlace a otro sitio que una app instalada sabe abrir (p. ej. tiktok.com):
     * se detiene la navegación y se pregunta (app real, copia de Kopia o seguir en Kapsula).
     */
    private fun offerAppLink(tab: BrowserTab, url: String): Boolean {
        if (!settings.offerAppLinks) return false
        val host = UrlUtils.host(url) ?: return false
        val site = UrlUtils.baseDomain(host)
        val current = tab.pageHost
        if (current != null && UrlUtils.baseDomain(current) == site) return false
        if (site in settings.appLinkIgnoredSites) return false
        val apps = appLinks.appsFor(url)
        if (apps.isEmpty()) return false
        appLinkPrompt = AppLinkPrompt(tab.id, url, apps, appLinks.kopiaInstalled())
        return true
    }

    /** "Seguir en Kapsula": carga el enlace respetando las reglas por dominio. */
    fun continueAppLinkInBrowser(prompt: AppLinkPrompt, neverAskForSite: Boolean) {
        appLinkPrompt = null
        if (neverAskForSite) {
            UrlUtils.host(prompt.url)?.let { h -> scope.launch { settingsStore.setAppLinkIgnored(UrlUtils.baseDomain(h), true) } }
        }
        val tab = tabs.firstOrNull { it.id == prompt.tabId } ?: return
        val rc = if (tab.isPrivate) null else ruleContainerFor(prompt.url)
        if (rc != null && rc != tab.containerId) openTab(prompt.url, rc, applyRules = false, after = tab) else load(tab, prompt.url)
    }

    private fun updateNav(tab: BrowserTab, view: WebView) {
        tab.canGoBack = view.canGoBack()
        tab.canGoForward = view.canGoForward()
    }

    private inner class Client(private val tab: BrowserTab) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            val scheme = uri.scheme?.lowercase() ?: return false
            if (tab.popup != null && request.isForMainFrame) {
                if (scheme == "about" && uri.toString() == "about:blank") return false
                return !decidePopup(tab, view, uri.toString())
            }
            when (scheme) {
                "http", "https" -> {
                    if (request.isForMainFrame && requestFilter?.isNavigationBlocked(uri.toString(), tab.pageUrl, popup = false) == true) {
                        toast("Kapsula bloqueó un sitio peligroso: ${uri.host}")
                        return true
                    }
                    if (request.isForMainFrame && request.hasGesture() && offerAppLink(tab, uri.toString())) return true
                    if (request.isForMainFrame && !tab.isPrivate) {
                        val rc = ruleContainerFor(uri.toString())
                        if (rc != null && rc != tab.containerId) {
                            openTab(uri.toString(), rc, applyRules = false, after = tab)
                            return true
                        }
                        // Contenedor aislado: lo que no es de sus sitios sale a una pestaña sin contenedor.
                        // Las redirecciones se quedan, para no romper inicios de sesión.
                        if (!request.isRedirect && leavesIsolation(tab, uri.toString())) {
                            openTab(uri.toString(), null, applyRules = false, after = tab)
                            return true
                        }
                    }
                    if (request.isForMainFrame && !request.isRedirect && request.method.equals("GET", true)) {
                        val url = uri.toString()
                        val desktop = wantsDesktop(url)
                        val switchUa = desktop != tab.desktopMode
                        if (switchUa) {
                            tab.desktopMode = desktop
                            userAgentFor(tab, desktop)?.let { view.settings.userAgentString = it }
                        }
                        // Con idioma propio se vuelve a pedir con Accept-Language; con otro User-Agent, para que la petición ya lo lleve.
                        if (switchUa || containerLanguage(tab) != null) {
                            loadInto(tab, view, url, tab.pageUrl?.takeIf { it.startsWith("http") })
                            return true
                        }
                    }
                    return false
                }
                "about", "data", "blob", "javascript" -> return false
                "intent" -> {
                    val intent = runCatching { Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME) }.getOrNull() ?: return true
                    intent.addCategory(Intent.CATEGORY_BROWSABLE)
                    intent.component = null
                    intent.selector = null
                    val fallback = intent.getStringExtra("browser_fallback_url")
                    _events.tryEmit(BrowserEvent.External(intent, fallback, tab.id))
                    return true
                }
                else -> {
                    if (request.hasGesture() || request.isForMainFrame) {
                        val intent = Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)
                        _events.tryEmit(BrowserEvent.External(intent, null, tab.id))
                    }
                    return true
                }
            }
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            if (tab.popup != null && url != "about:blank") {
                if (!decidePopup(tab, view, url)) { view.stopLoading(); return }
            }
            tab.url = url
            tab.pageUrl = url
            tab.pageHost = UrlUtils.host(url)
            tab.loading = true
            tab.blockedCount = 0
            scriptHost?.onPageStarted(tab)
            updateNav(tab, view)
        }

        override fun onPageCommitVisible(view: WebView, url: String) {
            requestFilter?.onPageCommit(tab, view, url)
        }

        override fun onPageFinished(view: WebView, url: String) {
            tab.loading = false
            tab.progress = 100
            updateNav(tab, view)
            view.title?.takeIf { it.isNotBlank() }?.let { tab.title = it }
            if (!tab.isPrivate) {
                val title = tab.title
                val container = tab.containerId
                scope.launch { history.record(url, title, container) }
            }
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            tab.url = url
            tab.pageUrl = url
            tab.pageHost = UrlUtils.host(url)
            updateNav(tab, view)
        }

        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val response = if (request.isForMainFrame) null else requestFilter?.intercept(tab, request)
            if (tab.dev.recording) tab.dev.logRequest(request, tab.pageHost, blocked = response != null)
            return response
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, errorResponse: WebResourceResponse) {
            tab.dev.markStatus(request.url.toString(), errorResponse.statusCode)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            tab.dev.markStatus(request.url.toString(), 0, error.description?.toString() ?: "error ${error.errorCode}")
        }

        override fun onReceivedHttpAuthRequest(view: WebView, handler: android.webkit.HttpAuthHandler, host: String, realm: String?) {
            val s = settings
            val proxyHost = runCatching { Uri.parse(if (s.proxyUrl.contains("://")) s.proxyUrl else "http://" + s.proxyUrl).host }.getOrNull()
            if (s.proxyEnabled && s.proxyUser.isNotEmpty() && proxyHost != null && host.equals(proxyHost, true)) {
                handler.proceed(s.proxyUser, s.proxyPass)
            } else super.onReceivedHttpAuthRequest(view, handler, host, realm)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // El renderizador murió: descartamos el WebView; se recarga al volver a la pestaña.
            mainHandler.post {
                if (tab.webView === view) {
                    destroyWebView(tab)
                    tab.savedState = null
                    if (tab.id == selectedId) ensureWebView(tab)
                }
            }
            return true
        }
    }

    private inner class Chrome(private val tab: BrowserTab) : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) {
            tab.progress = newProgress
            updateNav(tab, view)
        }

        override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
            if (!tab.dev.recording) return super.onConsoleMessage(consoleMessage)
            tab.dev.logConsole(consoleMessage)
            return true
        }

        override fun onReceivedTitle(view: WebView, title: String?) {
            if (title.isNullOrBlank()) return
            tab.title = title
            val url = view.url ?: return
            if (!tab.isPrivate) scope.launch { history.updateTitle(url, title) }
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            // Sin gesto del usuario nunca se abre nada.
            if (!isUserGesture) return false
            val hit = view.hitTestResult
            val anchorHost = if (hit.type == WebView.HitTestResult.SRC_ANCHOR_TYPE) UrlUtils.host(hit.extra) else null
            val newTab = BrowserTab(UUID.randomUUID().toString(), tab.containerId, tab.isPrivate)
            newTab.popup = PopupInfo(tab.id, tab.pageUrl ?: tab.url, anchorHost)
            // El WebView se crea fuera de la barra: solo entra si la primera navegación pasa los filtros.
            val wv = createWebView(newTab)
            val transport = resultMsg.obj as? WebView.WebViewTransport ?: run { destroyWebView(newTab); return false }
            transport.webView = wv
            resultMsg.sendToTarget()
            mainHandler.postDelayed({
                if (newTab.popup != null && newTab !in tabs) destroyWebView(newTab)
            }, 6000)
            return true
        }

        override fun onCloseWindow(window: WebView) {
            if (tab.popup != null && tab !in tabs) { mainHandler.post { destroyWebView(tab) }; return }
            tabs.firstOrNull { it.webView === window }?.let { close(it.id) }
        }

        override fun onShowFileChooser(
            webView: WebView,
            filePathCallback: ValueCallback<Array<Uri>>,
            fileChooserParams: FileChooserParams,
        ): Boolean {
            fileChooser?.callback?.onReceiveValue(null)
            fileChooser = FileChooserRequest(filePathCallback, fileChooserParams)
            return true
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view
            customViewCallback = callback
        }

        override fun onHideCustomView() {
            customView = null
            customViewCallback = null
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            // Cámara, micrófono y similares: denegados por defecto (sin UI de permisos web).
            request.deny()
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            callback.invoke(origin, false, false)
        }
    }

    companion object {
        /** WebViews en segundo plano que se mantienen vivos (pausados); el resto se suspende. */
        const val MAX_BACKGROUND_LIVE = 2
    }
}
