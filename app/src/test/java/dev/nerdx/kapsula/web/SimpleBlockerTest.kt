package dev.nerdx.kapsula.web

import dev.nerdx.kapsula.adblock.SimpleBlocker
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SimpleBlockerTest {
    private val blocker = SimpleBlocker.parse(
        sequenceOf(
            "! comentario",
            "||ads.example.com^",
            "||tracker.net^\$third-party",
            "@@||good.ads.example.com^",
            "example.org##.banner",
            "||path.example.com/ads/*",
        )
    )

    @Test fun blocksDomainAndSubdomains() {
        assertTrue(blocker.shouldBlock("ads.example.com", "news.com"))
        assertTrue(blocker.shouldBlock("cdn.ads.example.com", "news.com"))
        assertFalse(blocker.shouldBlock("example.com", "news.com"))
    }

    @Test fun exceptionsWin() {
        assertFalse(blocker.shouldBlock("good.ads.example.com", "news.com"))
    }

    @Test fun thirdPartyOnly() {
        assertTrue(blocker.shouldBlock("pixel.tracker.net", "news.com"))
        assertFalse(blocker.shouldBlock("pixel.tracker.net", "www.tracker.net"))
    }

    @Test fun ignoresCosmeticAndPathRules() {
        assertFalse(blocker.shouldBlock("path.example.com", "news.com"))
        assertFalse(blocker.shouldBlock("example.org", "news.com"))
    }
}
