package dev.nerdx.kapsula

import android.app.Application
import dev.nerdx.kapsula.adblock.AdBlocker
import dev.nerdx.kapsula.adblock.FilterListRepository
import dev.nerdx.kapsula.data.SettingsStore
import dev.nerdx.kapsula.data.db.KapsulaDatabase
import dev.nerdx.kapsula.data.repo.BookmarkRepository
import dev.nerdx.kapsula.data.repo.ContainerRepository
import dev.nerdx.kapsula.data.repo.DownloadRepository
import dev.nerdx.kapsula.data.repo.HistoryRepository
import dev.nerdx.kapsula.data.repo.RuleRepository
import dev.nerdx.kapsula.data.repo.ShieldRepository
import dev.nerdx.kapsula.data.repo.TabRepository
import dev.nerdx.kapsula.scripts.UserScriptHost
import dev.nerdx.kapsula.scripts.UserScriptRepository
import dev.nerdx.kapsula.web.DataCleaner
import dev.nerdx.kapsula.web.ProxyManager
import dev.nerdx.kapsula.web.DownloadHelper
import dev.nerdx.kapsula.web.ProfileManager
import dev.nerdx.kapsula.web.TabManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Inyección de dependencias manual: un único grafo por proceso. */
class AppGraph(val app: Application) {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    val db = KapsulaDatabase.build(app)
    val settings = SettingsStore(app)
    val containers = ContainerRepository(db.containers(), db.rules(), db.history())
    val rules = RuleRepository(db.rules())
    val bookmarks = BookmarkRepository(db.bookmarks())
    val history = HistoryRepository(db.history())
    val downloadsRepo = DownloadRepository(db.downloads())
    val tabsRepo = TabRepository(db.tabs())
    val profiles = ProfileManager()
    val downloads = DownloadHelper(app, downloadsRepo, scope)
    val tabs = TabManager(app, scope, profiles, settings, history, rules, tabsRepo, downloads)
    val filterLists = FilterListRepository(app, db.filterLists())
    val cleaner = DataCleaner(app, tabs, profiles, history, scope)
    val shields = ShieldRepository(db.shields(), scope)
    val adBlocker = AdBlocker(app, settings, filterLists, scope).also {
        it.isSiteExempt = shields::isExempt
        tabs.requestFilter = it
    }
    init {
        scope.launch { containers.containers.collect { list -> tabs.containerMap = list.associateBy { it.id } } }
        scope.launch { settings.settings.collect { ProxyManager.apply(it) } }
        tabs.onTemporaryEmpty = { id ->
            tabs.deleteProfileWithRetry(profiles.profileNameFor(id))
            scope.launch { containers.delete(id) }
        }
    }
    val userScripts = UserScriptRepository(db.userScripts())
    val scriptHost = UserScriptHost(app, scope, userScripts, settings, containers, tabs).also { tabs.scriptHost = it }
    val backup = dev.nerdx.kapsula.data.Backup(containers, rules, bookmarks, userScripts, shields, settings)
}
