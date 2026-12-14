package dev.nerdx.kapsula.data

import dev.nerdx.kapsula.data.db.BookmarkDao
import dev.nerdx.kapsula.data.db.BookmarkEntity
import dev.nerdx.kapsula.data.db.ContainerDao
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.data.db.DomainRuleDao
import dev.nerdx.kapsula.data.db.DomainRuleEntity
import dev.nerdx.kapsula.data.db.HistoryDao
import dev.nerdx.kapsula.data.db.HistoryEntity
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map

/** DAOs en memoria que imitan la semántica de Room para probar los repositorios. */
class FakeContainerDao : ContainerDao {
    val items = MutableStateFlow<List<ContainerEntity>>(emptyList())
    override fun observeAll(): Flow<List<ContainerEntity>> = items.map { l -> l.sortedWith(compareBy({ it.sortOrder }, { it.createdAt })) }
    override suspend fun getAll() = items.value.sortedWith(compareBy({ it.sortOrder }, { it.createdAt }))
    override suspend fun get(id: String) = items.value.firstOrNull { it.id == id }
    override suspend fun insert(container: ContainerEntity) {
        require(items.value.none { it.id == container.id }); items.value = items.value + container
    }
    override suspend fun update(container: ContainerEntity) {
        items.value = items.value.map { if (it.id == container.id) container else it }
    }
    override suspend fun delete(id: String) { items.value = items.value.filterNot { it.id == id } }
    override suspend fun nextSortOrder() = (items.value.maxOfOrNull { it.sortOrder } ?: -1) + 1
}

class FakeRuleDao : DomainRuleDao {
    val items = MutableStateFlow<List<DomainRuleEntity>>(emptyList())
    private var nextId = 1L
    override fun observeAll(): Flow<List<DomainRuleEntity>> = items.map { l -> l.sortedBy { it.domain } }
    override suspend fun getAll() = items.value
    override suspend fun getByDomain(domain: String) = items.value.firstOrNull { it.domain == domain }
    override suspend fun upsert(rule: DomainRuleEntity) {
        val r = if (rule.id == 0L) rule.copy(id = nextId++) else rule
        items.value = items.value.filterNot { it.id == r.id || it.domain == r.domain } + r
    }
    override suspend fun delete(id: Long) { items.value = items.value.filterNot { it.id == id } }
    override suspend fun deleteByDomain(domain: String) { items.value = items.value.filterNot { it.domain == domain } }
    override suspend fun deleteByContainer(containerId: String) { items.value = items.value.filterNot { it.containerId == containerId } }
}

class FakeHistoryDao : HistoryDao {
    val items = MutableStateFlow<List<HistoryEntity>>(emptyList())
    private var nextId = 1L
    override fun observeRecent(limit: Int) = items.map { l -> l.sortedByDescending { it.visitedAt }.take(limit) }
    override suspend fun search(q: String, limit: Int) =
        items.value.filter { it.url.contains(q) || it.title.contains(q) }.sortedByDescending { it.visitedAt }.take(limit)
    override suspend fun latest() = items.value.maxByOrNull { it.visitedAt }
    override suspend fun insert(entry: HistoryEntity): Long {
        val e = entry.copy(id = nextId++); items.value = items.value + e; return e.id
    }
    override suspend fun update(entry: HistoryEntity) { items.value = items.value.map { if (it.id == entry.id) entry else it } }
    override suspend fun updateLatestTitle(url: String, title: String) {
        val target = items.value.filter { it.url == url }.maxByOrNull { it.visitedAt } ?: return
        update(target.copy(title = title))
    }
    override suspend fun delete(id: Long) { items.value = items.value.filterNot { it.id == id } }
    override suspend fun clear() { items.value = emptyList() }
    override suspend fun clearContainer(containerId: String?) { items.value = items.value.filterNot { it.containerId == containerId } }
    override suspend fun byContainer(containerId: String?) = items.value.filter { it.containerId == containerId }
    override suspend fun deleteIds(ids: List<Long>) { items.value = items.value.filterNot { it.id in ids } }
}

class FakeBookmarkDao : BookmarkDao {
    val items = MutableStateFlow<List<BookmarkEntity>>(emptyList())
    private var nextId = 1L
    override fun observeAll() = items.map { l -> l.sortedByDescending { it.createdAt } }
    override suspend fun getByUrl(url: String) = items.value.firstOrNull { it.url == url }
    override fun observeIsBookmarked(url: String) = items.map { l -> l.any { it.url == url } }
    override suspend fun search(q: String, limit: Int) = items.value.filter { it.url.contains(q) || it.title.contains(q) }.take(limit)
    override suspend fun insert(bookmark: BookmarkEntity): Long {
        if (items.value.any { it.url == bookmark.url }) return -1
        val b = bookmark.copy(id = nextId++); items.value = items.value + b; return b.id
    }
    override suspend fun update(bookmark: BookmarkEntity) { items.value = items.value.map { if (it.id == bookmark.id) bookmark else it } }
    override suspend fun delete(id: Long) { items.value = items.value.filterNot { it.id == id } }
    override suspend fun deleteByUrl(url: String) { items.value = items.value.filterNot { it.url == url } }
}
