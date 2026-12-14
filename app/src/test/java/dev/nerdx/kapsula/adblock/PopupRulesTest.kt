package dev.nerdx.kapsula.adblock

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PopupRulesTest {
    private val lines = PopupRules.extract(
        sequenceOf(
            "||popads.net^\$popup",
            "||adnet.example^\$popup,third-party",
            "||scam.example^\$document,popup",
            "||only-domain.example^\$popup,domain=foo.com",
            "||script.example^\$script",
            "! comentario",
        )
    )
    private val all = lines.filterNot { it.startsWith("3p:") }.toSet()
    private val third = lines.filter { it.startsWith("3p:") }.map { it.removePrefix("3p:") }.toSet()

    @Test fun extractsOnlyPlainPopupRules() {
        assertEquals(listOf("popads.net", "3p:adnet.example", "scam.example"), lines)
    }

    @Test fun matchesHostsAndSubdomains() {
        assertTrue(PopupRules.matches("c1.popads.net", "cine.example", all, third))
        assertTrue(PopupRules.matches("scam.example", null, all, third))
        assertFalse(PopupRules.matches("example.com", "cine.example", all, third))
    }

    @Test fun thirdPartyOnlyFromOtherSites() {
        assertTrue(PopupRules.matches("go.adnet.example", "cine.example", all, third))
        assertFalse(PopupRules.matches("go.adnet.example", "www.adnet.example", all, third))
    }
}
