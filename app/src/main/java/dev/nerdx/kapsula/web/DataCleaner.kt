package dev.nerdx.kapsula.web

import android.annotation.SuppressLint
import android.app.Application
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.Profile
import dev.nerdx.kapsula.data.repo.HistoryRepository
import dev.nerdx.kapsula.util.UrlUtils
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

/**
 * Botón de limpiar ("Fire Button"): borra la sesión web de UN contenedor sin tocar los demás.
 * Se usa desde el hilo principal.
 */
// Todas las llamadas a perfiles están protegidas por ProfileManager.supported (MULTI_PROFILE).
@SuppressLint("RequiresFeature")
class DataCleaner(
    private val app: Application,
    private val tabs: TabManager,
    private val profiles: ProfileManager,
    private val history: HistoryRepository,
    private val scope: CoroutineScope,
) {
    /**
     * Cierra las pestañas del contenedor y borra cookies, almacenamiento (localStorage, IndexedDB,
     * service workers), caché y permisos de su perfil. El contenedor, sus reglas y su aspecto se conservan.
     */
    fun clearContainer(containerId: String?, isPrivate: Boolean, alsoHistory: Boolean) {
        if (isPrivate) {
            // Cerrar la última pestaña privada borra su perfil temporal completo.
            tabs.closeWhere { it.isPrivate }
            return
        }
        val name = profiles.profileNameFor(containerId)
        tabs.closeWhere { !it.isPrivate && it.containerId == containerId }
        wipeProfile(name)
        if (alsoHistory) scope.launch { history.clearContainer(containerId) }
    }

    /** Limpia todos los contenedores, "Sin contenedor" y la sesión privada. */
    fun clearAll(containerIds: List<String>, alsoHistory: Boolean) {
        tabs.closeAll()
        wipeProfile(Profile.DEFAULT_PROFILE_NAME)
        containerIds.forEach { wipeProfile(profiles.profileNameFor(it)) }
        if (alsoHistory) scope.launch { history.clear() }
    }

    private fun wipeProfile(name: String) {
        val profile = profiles.profile(name)
        val cookies = profile?.cookieManager ?: CookieManager.getInstance()
        runCatching { cookies.removeAllCookies { cookies.flush() } }
        // deleteAllData borra localStorage, IndexedDB, Cache Storage, Web SQL y registros de service workers.
        runCatching { (profile?.webStorage ?: WebStorage.getInstance()).deleteAllData() }
        runCatching { (profile?.geolocationPermissions ?: GeolocationPermissions.getInstance()).clearAll() }
        // La caché HTTP es por perfil: un WebView temporal del mismo perfil la vacía.
        runCatching {
            val wv = WebView(app)
            profiles.apply(wv, name)
            wv.clearCache(true)
            wv.destroy()
        }
        // Además, si el perfil no es el predeterminado, se borra entero y se recrea con el mismo id
        // la próxima vez que se use (getOrCreateProfile). Se reintenta mientras siga en uso.
        if (name != Profile.DEFAULT_PROFILE_NAME && profiles.supported) tabs.deleteProfileWithRetry(name)
    }

    /**
     * Borra cookies y almacenamiento solo del sitio actual dentro del contenedor de la pestaña y la recarga.
     * Devuelve el dominio limpiado o null si la pestaña no tiene un sitio.
     */
    fun clearSite(tab: BrowserTab, alsoHistory: Boolean): String? {
        val host = UrlUtils.host(tab.url)?.takeIf { tab.url.startsWith("http") } ?: return null
        val base = UrlUtils.baseDomain(host.removePrefix("www."))
        val name = tab.profileName.ifEmpty {
            if (tab.isPrivate) return null else profiles.profileNameFor(tab.containerId)
        }
        val profile = profiles.profile(name)
        val cm = profile?.cookieManager ?: CookieManager.getInstance()
        val hosts = linkedSetOf(host, base, "www.$base")
        val paths = buildList {
            add("/")
            val path = runCatching { java.net.URI(tab.url).path }.getOrNull().orEmpty()
            var acc = ""
            path.split('/').filter { it.isNotEmpty() }.dropLast(1).forEach { seg -> acc += "/$seg"; add(acc) }
        }
        val expired = "=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
        for (h in hosts) for (scheme in listOf("https", "http")) {
            val url = "$scheme://$h/"
            val names = cm.getCookie(url)?.split(';')?.mapNotNull { it.substringBefore('=').trim().takeIf { n -> n.isNotEmpty() } }.orEmpty()
            for (n in names.toSet()) for (path in paths) {
                val secure = if (scheme == "https") "; Secure" else ""
                cm.setCookie(url, "$n$expired; Path=$path$secure")
                cm.setCookie(url, "$n$expired; Path=$path; Domain=$base$secure")
                cm.setCookie(url, "$n$expired; Path=$path; Domain=$h$secure")
            }
        }
        cm.flush()
        val storage = profile?.webStorage ?: WebStorage.getInstance()
        for (h in hosts) for (scheme in listOf("https", "http")) runCatching { storage.deleteOrigin("$scheme://$h") }
        if (alsoHistory && !tab.isPrivate) {
            val container = tab.containerId
            scope.launch { history.clearSiteInContainer(base, container) }
        }
        tabs.reload(tab)
        return base
    }
}
