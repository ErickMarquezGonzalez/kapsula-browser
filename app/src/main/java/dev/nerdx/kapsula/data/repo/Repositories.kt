package dev.nerdx.kapsula.data.repo

import dev.nerdx.kapsula.data.db.BookmarkDao
import dev.nerdx.kapsula.data.db.BookmarkEntity
import dev.nerdx.kapsula.data.db.ContainerDao
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.data.db.DomainRuleDao
import dev.nerdx.kapsula.data.db.DomainRuleEntity
import dev.nerdx.kapsula.data.db.DownloadDao
import dev.nerdx.kapsula.data.db.DownloadEntity
import dev.nerdx.kapsula.data.db.HistoryDao
import dev.nerdx.kapsula.data.db.HistoryEntity
import dev.nerdx.kapsula.data.db.TabDao
import dev.nerdx.kapsula.data.db.TabEntity
import dev.nerdx.kapsula.util.UrlUtils
import dev.nerdx.kapsula.web.DomainRuleMatcher
import kotlinx.coroutines.flow.Flow
import java.util.UUID

class ContainerRepository(
    private val dao: ContainerDao,
    private val ruleDao: DomainRuleDao,
    private val historyDao: HistoryDao,
) {
    val containers: Flow<List<ContainerEntity>> = dao.observeAll()

    suspend fun getAll(): List<ContainerEntity> = dao.getAll()
    suspend fun get(id: String): ContainerEntity? = dao.get(id)

    suspend fun create(
        name: String, color: Long, icon: String,
        userAgent: String? = null, language: String? = null, temporary: Boolean = false, isolated: Boolean = false,
    ): ContainerEntity {
        val entity = ContainerEntity(
            id = UUID.randomUUID().toString().replace("-", "").take(16),
            name = name.trim().ifEmpty { "Contenedor" }.take(40),
            color = color,
            icon = icon,
            sortOrder = dao.nextSortOrder(),
            userAgent = userAgent?.takeIf { it.isNotBlank() },
            language = language?.takeIf { it.isNotBlank() },
            temporary = temporary,
            isolated = if (isolated) "1" else null,
        )
        dao.insert(entity)
        return entity
    }

    suspend fun update(id: String, name: String, color: Long, icon: String) {
        val current = dao.get(id) ?: return
        dao.update(current.copy(name = name.trim().ifEmpty { current.name }, color = color, icon = icon))
    }

    /** Guarda todos los campos editables (nombre, color, ícono, identidad, aislamiento). */
    suspend fun save(c: ContainerEntity) {
        val current = dao.get(c.id) ?: return
        dao.update(
            current.copy(
                name = c.name.trim().ifEmpty { current.name }.take(40), color = c.color, icon = c.icon,
                userAgent = c.userAgent?.trim()?.takeIf { it.isNotEmpty() },
                language = c.language?.trim()?.takeIf { it.isNotEmpty() },
                isolated = c.isolated?.takeIf { it.isNotEmpty() },
            )
        )
    }

    /** Borra el contenedor y sus reglas. El historial se conserva pero queda "sin contenedor". */
    suspend fun delete(id: String) {
        ruleDao.deleteByContainer(id)
        historyDao.clearContainer(id)
        dao.delete(id)
    }

    /** Crea los contenedores de ejemplo la primera vez. */
    suspend fun seedDefaultsIfEmpty() {
        if (dao.getAll().isNotEmpty()) return
        create("Personal", 0xFF37ADFF, "fingerprint")
        create("Trabajo", 0xFFFF9F00, "work")
        create("Banca", 0xFF51CD00, "money")
        create("Compras", 0xFFFF4BDA, "cart")
    }

    /** Cambia los colores neón de versiones anteriores por los de Firefox. */
    suspend fun migrateLegacyColors(map: Map<Long, Long>) {
        dao.getAll().forEach { c -> map[c.color]?.let { dao.update(c.copy(color = it)) } }
    }
}

class RuleRepository(private val dao: DomainRuleDao) {
    val rules: Flow<List<DomainRuleEntity>> = dao.observeAll()

    /** Asigna un dominio a un contenedor. Devuelve el dominio normalizado o null si no es válido. */
    suspend fun setRule(domainOrUrl: String, containerId: String, includeSubdomains: Boolean = true): String? {
        val domain = UrlUtils.normalizeDomain(domainOrUrl)
        if (!DomainRuleMatcher.isValidDomain(domain)) return null
        val existing = dao.getByDomain(domain)
        dao.upsert(
            DomainRuleEntity(
                id = existing?.id ?: 0,
                domain = domain,
                containerId = containerId,
                includeSubdomains = includeSubdomains,
            )
        )
        return domain
    }

    suspend fun remove(id: Long) = dao.delete(id)
    suspend fun removeDomain(domainOrUrl: String) = dao.deleteByDomain(UrlUtils.normalizeDomain(domainOrUrl))

    /** Contenedor asignado para la URL, o null si ninguna regla aplica. */
    suspend fun containerFor(url: String): String? {
        val host = UrlUtils.host(url) ?: return null
        return DomainRuleMatcher.match(host, dao.getAll())?.containerId
    }

    suspend fun ruleFor(url: String): DomainRuleEntity? {
        val host = UrlUtils.host(url) ?: return null
        return DomainRuleMatcher.match(host, dao.getAll())
    }
}

class BookmarkRepository(private val dao: BookmarkDao) {
    val bookmarks: Flow<List<BookmarkEntity>> = dao.observeAll()

    fun isBookmarked(url: String): Flow<Boolean> = dao.observeIsBookmarked(url)

    /** Agrega o quita el favorito. Devuelve true si quedó guardado. */
    suspend fun toggle(url: String, title: String): Boolean {
        if (url.isBlank()) return false
        val existing = dao.getByUrl(url)
        return if (existing != null) {
            dao.delete(existing.id); false
        } else {
            dao.insert(BookmarkEntity(url = url, title = title.ifBlank { UrlUtils.displayHost(url) })); true
        }
    }

    suspend fun rename(bookmark: BookmarkEntity, title: String, url: String) =
        dao.update(bookmark.copy(title = title, url = url))

    suspend fun delete(id: Long) = dao.delete(id)
    suspend fun search(q: String, limit: Int = 5) = dao.search(q, limit)

    /** Para importar: agrega solo si no existe. Devuelve true si lo agregó. */
    suspend fun addIfMissing(url: String, title: String, createdAt: Long): Boolean {
        if (url.isBlank() || dao.getByUrl(url) != null) return false
        dao.insert(BookmarkEntity(url = url, title = title.ifBlank { UrlUtils.displayHost(url) }.take(500), createdAt = createdAt))
        return true
    }
}

class HistoryRepository(
    private val dao: HistoryDao,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    fun recent(limit: Int = 500): Flow<List<HistoryEntity>> = dao.observeRecent(limit)

    /**
     * Registra una visita. Si la última entrada es la misma URL en el mismo contenedor
     * (recarga o redirección repetida) dentro de [DEDUPE_MS], solo actualiza la hora y el título.
     */
    suspend fun record(url: String, title: String, containerId: String?) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        val now = clock()
        val last = dao.latest()
        if (last != null && last.url == url && last.containerId == containerId && now - last.visitedAt < DEDUPE_MS) {
            dao.update(last.copy(title = title.ifBlank { last.title }, visitedAt = now))
        } else {
            dao.insert(HistoryEntity(url = url, title = title, containerId = containerId, visitedAt = now))
        }
    }

    suspend fun updateTitle(url: String, title: String) {
        if (title.isNotBlank()) dao.updateLatestTitle(url, title)
    }

    suspend fun search(q: String, limit: Int = 8) = dao.search(q, limit)
    suspend fun delete(id: Long) = dao.delete(id)
    suspend fun clear() = dao.clear()
    suspend fun clearContainer(containerId: String?) = dao.clearContainer(containerId)

    /** Borra el historial de un sitio (dominio y subdominios) dentro de un contenedor. */
    suspend fun clearSiteInContainer(siteDomain: String, containerId: String?): Int {
        val ids = dao.byContainer(containerId).filter { e ->
            val h = UrlUtils.host(e.url) ?: return@filter false
            h == siteDomain || h.endsWith(".$siteDomain")
        }.map { it.id }
        ids.chunked(500).forEach { dao.deleteIds(it) }
        return ids.size
    }

    companion object {
        const val DEDUPE_MS = 30 * 60 * 1000L
    }
}

class DownloadRepository(private val dao: DownloadDao) {
    val downloads: Flow<List<DownloadEntity>> = dao.observeAll()
    suspend fun add(entity: DownloadEntity) = dao.insert(entity)
    suspend fun delete(id: Long) = dao.delete(id)
    suspend fun clear() = dao.clear()
}

data class SavedTab(val id: String, val url: String, val title: String, val containerId: String?, val selected: Boolean, val spaceId: String? = null)

class TabRepository(private val dao: TabDao) {
    suspend fun load(): List<SavedTab> = dao.getAll().map {
        SavedTab(it.id, it.url, it.title, it.containerId, it.selected, it.spaceId)
    }

    suspend fun save(tabs: List<SavedTab>) {
        dao.replaceAll(tabs.mapIndexed { i, t -> TabEntity(t.id, t.url, t.title, t.containerId, i, t.selected, t.spaceId) })
    }
}
