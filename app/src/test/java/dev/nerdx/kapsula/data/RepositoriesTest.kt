package dev.nerdx.kapsula.data

import dev.nerdx.kapsula.data.db.HistoryEntity
import dev.nerdx.kapsula.data.repo.BookmarkRepository
import dev.nerdx.kapsula.data.repo.ContainerRepository
import dev.nerdx.kapsula.data.repo.HistoryRepository
import dev.nerdx.kapsula.data.repo.RuleRepository
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RepositoriesTest {
    private val containerDao = FakeContainerDao()
    private val ruleDao = FakeRuleDao()
    private val historyDao = FakeHistoryDao()
    private val containers = ContainerRepository(containerDao, ruleDao, historyDao)
    private val rules = RuleRepository(ruleDao)

    @Test fun createAssignsIdAndIncreasingOrder() = runTest {
        val a = containers.create("Trabajo", 0xFF00FF00, "work")
        val b = containers.create("  ", 0xFFFF0000, "cart")
        assertEquals(16, a.id.length)
        assertEquals(0, a.sortOrder)
        assertEquals(1, b.sortOrder)
        assertEquals("Contenedor", b.name)
        assertEquals(listOf(a.id, b.id), containers.containers.first().map { it.id })
    }

    @Test fun updateKeepsNameWhenBlank() = runTest {
        val a = containers.create("Banca", 1, "money")
        containers.update(a.id, "", 2, "shield")
        val updated = containers.get(a.id)!!
        assertEquals("Banca", updated.name)
        assertEquals(2L, updated.color)
        assertEquals("shield", updated.icon)
    }

    @Test fun deleteRemovesRulesAndContainerHistory() = runTest {
        val a = containers.create("A", 1, "circle")
        val b = containers.create("B", 1, "circle")
        rules.setRule("a.com", a.id)
        rules.setRule("b.com", b.id)
        historyDao.insert(HistoryEntity(url = "https://a.com", title = "", containerId = a.id))
        historyDao.insert(HistoryEntity(url = "https://b.com", title = "", containerId = b.id))
        containers.delete(a.id)
        assertNull(containers.get(a.id))
        assertEquals(listOf("b.com"), ruleDao.items.value.map { it.domain })
        assertEquals(listOf(b.id), historyDao.items.value.map { it.containerId })
    }

    @Test fun seedOnlyWhenEmpty() = runTest {
        containers.seedDefaultsIfEmpty()
        assertEquals(4, containers.getAll().size)
        containers.seedDefaultsIfEmpty()
        assertEquals(4, containers.getAll().size)
    }

    @Test fun setRuleNormalizesAndReplacesExisting() = runTest {
        assertEquals("example.com", rules.setRule("https://www.Example.com/login", "c1"))
        assertEquals("example.com", rules.setRule("example.com", "c2"))
        assertEquals(1, ruleDao.items.value.size)
        assertEquals("c2", ruleDao.items.value.single().containerId)
    }

    @Test fun setRuleRejectsInvalidDomain() = runTest {
        assertNull(rules.setRule("no es un dominio", "c1"))
        assertNull(rules.setRule("localhost", "c1"))
        assertTrue(ruleDao.items.value.isEmpty())
    }

    @Test fun containerForUsesMostSpecificRule() = runTest {
        rules.setRule("google.com", "personal")
        rules.setRule("mail.google.com", "trabajo")
        assertEquals("trabajo", rules.containerFor("https://mail.google.com/u/0"))
        assertEquals("personal", rules.containerFor("https://www.google.com/search?q=x"))
        assertNull(rules.containerFor("https://duckduckgo.com"))
        assertNull(rules.containerFor("about:blank"))
    }

    @Test fun removeDomain() = runTest {
        rules.setRule("example.com", "c1")
        rules.removeDomain("https://www.example.com/x")
        assertTrue(ruleDao.items.value.isEmpty())
    }

    @Test fun historyDedupesConsecutiveVisits() = runTest {
        var now = 1_000L
        val history = HistoryRepository(historyDao) { now }
        history.record("https://a.com", "A", "c1")
        now += 1000
        history.record("https://a.com", "A2", "c1")
        assertEquals(1, historyDao.items.value.size)
        assertEquals("A2", historyDao.items.value.single().title)
        // Mismo sitio en otro contenedor = entrada nueva
        history.record("https://a.com", "A", "c2")
        assertEquals(2, historyDao.items.value.size)
        // Pasado el tiempo de deduplicación = entrada nueva
        now += HistoryRepository.DEDUPE_MS + 1
        history.record("https://a.com", "A", "c2")
        assertEquals(3, historyDao.items.value.size)
    }

    @Test fun historyIgnoresNonHttpAndClearsPerContainer() = runTest {
        val history = HistoryRepository(historyDao)
        history.record("about:blank", "", null)
        history.record("https://x.com", "X", null)
        history.record("https://y.com", "Y", "c1")
        assertEquals(2, historyDao.items.value.size)
        history.clearContainer("c1")
        assertEquals(listOf<String?>(null), historyDao.items.value.map { it.containerId })
        history.clearContainer(null)
        assertTrue(historyDao.items.value.isEmpty())
    }

    @Test fun bookmarkToggle() = runTest {
        val dao = FakeBookmarkDao()
        val repo = BookmarkRepository(dao)
        assertTrue(repo.toggle("https://a.com", ""))
        assertEquals("a.com", dao.items.value.single().title)
        assertTrue(repo.isBookmarked("https://a.com").first())
        assertFalse(repo.toggle("https://a.com", "A"))
        assertFalse(repo.isBookmarked("https://a.com").first())
        assertFalse(repo.toggle("", "nada"))
    }

    @Test fun clearSiteOnlyTouchesThatSiteInThatContainer() = runTest {
        val history = HistoryRepository(historyDao)
        historyDao.insert(HistoryEntity(url = "https://www.site.com/a", title = "", containerId = "c1"))
        historyDao.insert(HistoryEntity(url = "https://m.site.com/b", title = "", containerId = "c1"))
        historyDao.insert(HistoryEntity(url = "https://site.com/", title = "", containerId = "c2"))
        historyDao.insert(HistoryEntity(url = "https://othersite.com/", title = "", containerId = "c1"))
        assertEquals(2, history.clearSiteInContainer("site.com", "c1"))
        assertEquals(listOf("https://site.com/", "https://othersite.com/"), historyDao.items.value.map { it.url })
    }
}
