package dev.nerdx.kapsula.data

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

enum class SearchEngine(val label: String, val template: String) {
    DUCKDUCKGO("DuckDuckGo", "https://duckduckgo.com/?q=%s"),
    BRAVE("Brave Search", "https://search.brave.com/search?q=%s"),
    STARTPAGE("Startpage", "https://www.startpage.com/do/search?q=%s"),
    ECOSIA("Ecosia", "https://www.ecosia.org/search?q=%s"),
    QWANT("Qwant", "https://www.qwant.com/?q=%s"),
    GOOGLE("Google", "https://www.google.com/search?q=%s"),
    BING("Bing", "https://www.bing.com/search?q=%s"),
    CUSTOM("Personalizado", ""),
}

data class Settings(
    val searchEngine: SearchEngine = SearchEngine.DUCKDUCKGO,
    val customSearchTemplate: String = "",
    val adBlockEnabled: Boolean = true,
    val restoreTabs: Boolean = true,
    val javaScriptEnabled: Boolean = true,
    val blockThirdPartyCookies: Boolean = true,
    val multiProfileWarningShown: Boolean = false,
    val filterUpdateWifiOnly: Boolean = true,
    val lastFilterUpdate: Long = 0,
    val blockPopups: Boolean = true,
    val remoteDebugging: Boolean = false,
    val offerAppLinks: Boolean = true,
    val appLinkIgnoredSites: Set<String> = emptySet(),
    val popupAllowedSites: Set<String> = emptySet(),
    /** "system", "light" o "dark". */
    val theme: String = "system",
    val userScripts: Boolean = true,
    /** Sitios (dominio base) que siempre se abren en versión de escritorio. */
    val desktopSites: Set<String> = emptySet(),
    /** Proxy para toda la app (Android no permite uno por contenedor). */
    val proxyEnabled: Boolean = false,
    val proxyUrl: String = "",
    val proxyBypass: String = "",
    val proxyUser: String = "",
    val proxyPass: String = "",
    /** Espacios: JSON con [{id,name,color,containerId}] y el espacio activo. */
    val spacesJson: String = "",
    val activeSpace: String = "principal",
) {
    val searchTemplate: String
        get() = if (searchEngine == SearchEngine.CUSTOM && customSearchTemplate.contains("%s"))
            customSearchTemplate else if (searchEngine == SearchEngine.CUSTOM) SearchEngine.DUCKDUCKGO.template
        else searchEngine.template
}

private val Context.dataStore by preferencesDataStore(name = "settings")

class SettingsStore(private val context: Context) {
    private object Keys {
        val engine = stringPreferencesKey("search_engine")
        val custom = stringPreferencesKey("custom_search")
        val adBlock = booleanPreferencesKey("adblock")
        val restore = booleanPreferencesKey("restore_tabs")
        val js = booleanPreferencesKey("javascript")
        val thirdParty = booleanPreferencesKey("block_third_party_cookies")
        val mpWarn = booleanPreferencesKey("multi_profile_warning_shown")
        val seeded = booleanPreferencesKey("containers_seeded")
        val wifiOnly = booleanPreferencesKey("filter_update_wifi_only")
        val lastFilterUpdate = longPreferencesKey("last_filter_update")
        val blockPopups = booleanPreferencesKey("block_popups")
        val remoteDebug = booleanPreferencesKey("remote_debugging")
        val offerAppLinks = booleanPreferencesKey("offer_app_links")
        val appLinkIgnored = stringSetPreferencesKey("app_link_ignored_sites")
        val popupAllowed = stringSetPreferencesKey("popup_allowed_sites")
        val theme = stringPreferencesKey("theme")
        val userScripts = booleanPreferencesKey("user_scripts")
        val desktopSites = stringSetPreferencesKey("desktop_sites")
        val proxyEnabled = booleanPreferencesKey("proxy_enabled")
        val proxyUrl = stringPreferencesKey("proxy_url")
        val proxyBypass = stringPreferencesKey("proxy_bypass")
        val proxyUser = stringPreferencesKey("proxy_user")
        val proxyPass = stringPreferencesKey("proxy_pass")
        val spaces = stringPreferencesKey("spaces")
        val activeSpace = stringPreferencesKey("active_space")
        val palette15 = booleanPreferencesKey("palette_15")
    }

    val settings: Flow<Settings> = context.dataStore.data.map { it.toSettings() }

    suspend fun current(): Settings = settings.first()

    private fun Preferences.toSettings() = Settings(
        searchEngine = this[Keys.engine]?.let { runCatching { SearchEngine.valueOf(it) }.getOrNull() } ?: SearchEngine.DUCKDUCKGO,
        customSearchTemplate = this[Keys.custom] ?: "",
        adBlockEnabled = this[Keys.adBlock] ?: true,
        restoreTabs = this[Keys.restore] ?: true,
        javaScriptEnabled = this[Keys.js] ?: true,
        blockThirdPartyCookies = this[Keys.thirdParty] ?: true,
        multiProfileWarningShown = this[Keys.mpWarn] ?: false,
        filterUpdateWifiOnly = this[Keys.wifiOnly] ?: true,
        lastFilterUpdate = this[Keys.lastFilterUpdate] ?: 0L,
        blockPopups = this[Keys.blockPopups] ?: true,
        remoteDebugging = this[Keys.remoteDebug] ?: false,
        offerAppLinks = this[Keys.offerAppLinks] ?: true,
        appLinkIgnoredSites = this[Keys.appLinkIgnored] ?: emptySet(),
        popupAllowedSites = this[Keys.popupAllowed] ?: emptySet(),
        theme = this[Keys.theme] ?: "system",
        userScripts = this[Keys.userScripts] ?: true,
        desktopSites = this[Keys.desktopSites] ?: emptySet(),
        proxyEnabled = this[Keys.proxyEnabled] ?: false,
        proxyUrl = this[Keys.proxyUrl] ?: "",
        proxyBypass = this[Keys.proxyBypass] ?: "",
        proxyUser = this[Keys.proxyUser] ?: "",
        proxyPass = this[Keys.proxyPass] ?: "",
        spacesJson = this[Keys.spaces] ?: "",
        activeSpace = this[Keys.activeSpace] ?: "principal",
    )

    suspend fun setTheme(theme: String) = context.dataStore.edit { it[Keys.theme] = theme }
    suspend fun setUserScripts(enabled: Boolean) = context.dataStore.edit { it[Keys.userScripts] = enabled }
    suspend fun setDesktopSite(site: String, on: Boolean) = context.dataStore.edit {
        val cur = it[Keys.desktopSites] ?: emptySet()
        it[Keys.desktopSites] = if (on) cur + site else cur - site
    }
    suspend fun setProxy(enabled: Boolean, url: String, bypass: String, user: String, pass: String) = context.dataStore.edit {
        it[Keys.proxyEnabled] = enabled
        it[Keys.proxyUrl] = url.trim()
        it[Keys.proxyBypass] = bypass.trim()
        it[Keys.proxyUser] = user
        it[Keys.proxyPass] = pass
    }
    suspend fun setSpaces(json: String) = context.dataStore.edit { it[Keys.spaces] = json }
    suspend fun setActiveSpace(id: String) = context.dataStore.edit { it[Keys.activeSpace] = id }

    /** Devuelve true solo la primera vez (migración de colores neón a los de Firefox en 1.5). */
    suspend fun markPaletteMigrated(): Boolean {
        var first = false
        context.dataStore.edit { if (it[Keys.palette15] != true) { first = true; it[Keys.palette15] = true } }
        return first
    }

    suspend fun setSearchEngine(engine: SearchEngine) = context.dataStore.edit { it[Keys.engine] = engine.name }
    suspend fun setCustomSearch(template: String) = context.dataStore.edit { it[Keys.custom] = template.trim() }
    suspend fun setAdBlock(enabled: Boolean) = context.dataStore.edit { it[Keys.adBlock] = enabled }
    suspend fun setRestoreTabs(enabled: Boolean) = context.dataStore.edit { it[Keys.restore] = enabled }
    suspend fun setJavaScript(enabled: Boolean) = context.dataStore.edit { it[Keys.js] = enabled }
    suspend fun setBlockThirdPartyCookies(enabled: Boolean) = context.dataStore.edit { it[Keys.thirdParty] = enabled }
    suspend fun setFilterUpdateWifiOnly(enabled: Boolean) = context.dataStore.edit { it[Keys.wifiOnly] = enabled }
    suspend fun setLastFilterUpdate(time: Long) = context.dataStore.edit { it[Keys.lastFilterUpdate] = time }
    suspend fun setRemoteDebugging(enabled: Boolean) = context.dataStore.edit { it[Keys.remoteDebug] = enabled }
    suspend fun setBlockPopups(enabled: Boolean) = context.dataStore.edit { it[Keys.blockPopups] = enabled }
    suspend fun setPopupAllowed(site: String, allowed: Boolean) = context.dataStore.edit {
        val cur = it[Keys.popupAllowed] ?: emptySet()
        it[Keys.popupAllowed] = if (allowed) cur + site else cur - site
    }
    suspend fun setOfferAppLinks(enabled: Boolean) = context.dataStore.edit { it[Keys.offerAppLinks] = enabled }
    suspend fun setAppLinkIgnored(site: String, ignored: Boolean) = context.dataStore.edit {
        val cur = it[Keys.appLinkIgnored] ?: emptySet()
        it[Keys.appLinkIgnored] = if (ignored) cur + site else cur - site
    }
    suspend fun setMultiProfileWarningShown() = context.dataStore.edit { it[Keys.mpWarn] = true }

    /** Devuelve true solo la primera vez (para crear contenedores de ejemplo). */
    suspend fun markSeededFirstTime(): Boolean {
        var first = false
        context.dataStore.edit { if (it[Keys.seeded] != true) { first = true; it[Keys.seeded] = true } }
        return first
    }
}
