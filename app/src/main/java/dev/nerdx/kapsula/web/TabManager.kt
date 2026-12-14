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

    var linkMenu by mutableStateOf<LinkMenuRequest?>(null)
    var blockedPopup by mutableStateOf<BlockedPopup?>(null)
    var fileChooser by mutableStateOf<FileChooserRequest?>(null)
    var customView by mutableStateOf<View?>(null)
        private set
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null

    private val _events = MutableSharedFlow<BrowserEvent>(extraBufferCapacity = 16)
    val events: SharedFlow<BrowserEvent> = _events

    @Volatile var requestFilter: RequestFilter? = null

    private var rules: List<DomainRuleEntity> = emptyList()
    var settings: Settings = Settings()
        private set
    private var privateProfile: String? = null
    var restored by mutableStateOf(false)
        private set

    val containersSupported: Boolean get() = profiles.supported

    init {
        scope.launch { rulesRepo.rules.collect { rules = it } }
        scope.launch {
            settingsStore.settings.collect { s ->
                val old = settings
                settings = s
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
        for (t in saved) {
            val container = t.containerId?.takeIf { it in validContainers && profiles.supported }
            tabs += BrowserTab(t.id, container, false, t.url, t.title)
        }
        val sel = saved.firstOrNull { it.selected }?.id ?: tabs.lastOrNull()?.id
        restored = true
        if (sel != null) select(sel) else openTab()
        scope.launch {
            snapshotFlow {
                tabs.filter { !it.isPrivate }.map { SavedTab(it.id, it.url, it.title, it.containerId, it.id == selectedId) }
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
        containerId: String? = null,
        private: Boolean = false,
        select: Boolean = true,
        applyRules: Boolean = true,
        after: BrowserTab? = null,
    ): BrowserTab {
        val isPrivate = private && profiles.supported
        var container = if (isPrivate || !profiles.supported) null else containerId
        if (!isPrivate && applyRules && url.isNotBlank()) ruleContainerFor(url)?.let { container = it }
        val tab = BrowserTab(UUID.randomUUID().toString(), container, isPrivate, url, "")
        val index = after?.let { tabs.indexOf(it) }?.takeIf { it >= 0 }?.plus(1) ?: tabs.size
        tabs.add(index, tab)
        if (select) select(tab.id)
        return tab
    }

    fun select(id: String) {
        val tab = tabs.firstOrNull { it.id == id } ?: return
        val previous = selected
        if (previous != null && previous.id != id) previous.webView?.onPause()
        selectedId = id
        tab.lastActive = System.currentTimeMillis()
        ensureWebView(tab)
        tab.webView?.onResume()
        trimLiveWebViews()
    }

    fun close(id: String) {
        val tab = tabs.firstOrNull { it.id == id } ?: return
        val index = tabs.indexOf(tab)
        destroyWebView(tab)
        tabs.remove(tab)
        if (tab.isPrivate && tabs.none { it.isPrivate }) endPrivateSession()
        if (selectedId == id) {
            selectedId = null
            val next = tabs.getOrNull(index) ?: tabs.getOrNull(index - 1)
            if (next != null) select(next.id) else openTab()
        }
    }

    fun closeAll() {
        tabs.toList().forEach { destroyWebView(it) }
        val hadPrivate = tabs.any { it.isPrivate }
        tabs.clear()
        selectedId = null
        if (hadPrivate) endPrivateSession()
        openTab()
    }

    /** Cierra (sin abrir otra) todas las pestañas que cumplan [predicate]. */
    fun closeWhere(predicate: (BrowserTab) -> Boolean) {
        val victims = tabs.filter(predicate)
        if (victims.isEmpty()) return
        val selWasVictim = victims.any { it.id == selectedId }
        victims.forEach { destroyWebView(it); tabs.remove(it) }
        if (victims.any { it.isPrivate } && tabs.none { it.isPrivate }) endPrivateSession()
        if (selWasVictim) {
            selectedId = null
            val next = tabs.lastOrNull()
            if (next != null) select(next.id) else openTab()
        }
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
            }
        }
        tab.url = url
        val wv = tab.webView ?: createWebView(tab)
        wv.loadUrl(url)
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
        val wv = createWebView(tab)
        tab.savedState = null
        val restoredList = state?.let { runCatching { wv.restoreState(it) }.getOrNull() }
        if (restoredList == null || restoredList.size == 0) wv.loadUrl(tab.url)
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
            userAgentString = if (tab.desktopMode) desktopUserAgent(mobile) else mobile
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
        wv.setFindListener { active, total, done ->
            if (done) { tab.findCurrent = if (total == 0) 0 else active + 1; tab.findTotal = total }
        }
        tab.webView = wv
        return wv
    }

    private var mobileUserAgent: String? = null

    private fun desktopUserAgent(mobile: String): String =
        mobile.replace(Regex("\\(Linux; Android [^)]*\\)"), "(X11; Linux x86_64)").replace(" Mobile", "")

    fun setDesktopMode(tab: BrowserTab, enabled: Boolean) {
        tab.desktopMode = enabled
        val wv = tab.webView ?: return
        val mobile = mobileUserAgent ?: return
        wv.settings.userAgentString = if (enabled) desktopUserAgent(mobile) else mobile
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

    private fun toast(msg: String) { _events.tryEmit(BrowserEvent.Toast(msg)) }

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
                    if (request.isForMainFrame && !tab.isPrivate) {
                        val rc = ruleContainerFor(uri.toString())
                        if (rc != null && rc != tab.containerId) {
                            openTab(uri.toString(), rc, applyRules = false, after = tab)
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
            if (request.isForMainFrame) return null
            return requestFilter?.intercept(tab, request)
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
