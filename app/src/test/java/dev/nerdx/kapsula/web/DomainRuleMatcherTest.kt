package dev.nerdx.kapsula.web

import dev.nerdx.kapsula.data.db.DomainRuleEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DomainRuleMatcherTest {
    private fun rule(domain: String, container: String, subs: Boolean = true, id: Long = 0) =
        DomainRuleEntity(id = id, domain = domain, containerId = container, includeSubdomains = subs)

    @Test fun exactMatch() {
        assertTrue(DomainRuleMatcher.matches("example.com", rule("example.com", "a")))
    }

    @Test fun wwwMatchesEvenWithoutSubdomains() {
        assertTrue(DomainRuleMatcher.matches("www.example.com", rule("example.com", "a", subs = false)))
    }

    @Test fun subdomainMatchesWhenIncluded() {
        assertTrue(DomainRuleMatcher.matches("mail.example.com", rule("example.com", "a")))
        assertFalse(DomainRuleMatcher.matches("mail.example.com", rule("example.com", "a", subs = false)))
    }

    @Test fun suffixWithoutDotDoesNotMatch() {
        assertFalse(DomainRuleMatcher.matches("notexample.com", rule("example.com", "a")))
        assertFalse(DomainRuleMatcher.matches("example.com.evil.net", rule("example.com", "a")))
    }

    @Test fun caseAndTrailingDotIgnored() {
        assertTrue(DomainRuleMatcher.matches("WWW.Example.COM.", rule("example.com", "a")))
    }

    @Test fun mostSpecificRuleWins() {
        val rules = listOf(rule("google.com", "personal", id = 1), rule("mail.google.com", "trabajo", id = 2))
        assertEquals("trabajo", DomainRuleMatcher.match("mail.google.com", rules)?.containerId)
        assertEquals("personal", DomainRuleMatcher.match("drive.google.com", rules)?.containerId)
        assertNull(DomainRuleMatcher.match("duckduckgo.com", rules))
    }

    @Test fun domainValidation() {
        assertTrue(DomainRuleMatcher.isValidDomain("example.com"))
        assertTrue(DomainRuleMatcher.isValidDomain("sub.example.co.uk"))
        assertFalse(DomainRuleMatcher.isValidDomain("localhost"))
        assertFalse(DomainRuleMatcher.isValidDomain("exa mple.com"))
        assertFalse(DomainRuleMatcher.isValidDomain(""))
    }
}
