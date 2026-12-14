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
    )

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
