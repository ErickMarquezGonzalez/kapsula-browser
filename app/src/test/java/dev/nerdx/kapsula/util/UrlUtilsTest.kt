package dev.nerdx.kapsula.util

import org.junit.Assert.assertEquals
import org.junit.Test

class UrlUtilsTest {
    private val ddg = "https://duckduckgo.com/?q=%s"

    @Test fun urlsArePreserved() {
        assertEquals("https://example.com/a", UrlUtils.toUrl("https://example.com/a", ddg))
        assertEquals("http://example.com", UrlUtils.toUrl("http://example.com", ddg))
    }

    @Test fun bareDomainsGetHttps() {
        assertEquals("https://example.com", UrlUtils.toUrl("example.com", ddg))
        assertEquals("https://sub.example.com/path?x=1", UrlUtils.toUrl("sub.example.com/path?x=1", ddg))
    }

    @Test fun localAddressesGetHttp() {
        assertEquals("http://192.168.1.1", UrlUtils.toUrl("192.168.1.1", ddg))
        assertEquals("http://localhost:8080", UrlUtils.toUrl("localhost:8080", ddg))
    }

    @Test fun textBecomesSearch() {
        assertEquals("https://duckduckgo.com/?q=hola+mundo", UrlUtils.toUrl("hola mundo", ddg))
        assertEquals("https://duckduckgo.com/?q=kotlin", UrlUtils.toUrl("kotlin", ddg))
    }

    @Test fun normalizeDomain() {
        assertEquals("example.com", UrlUtils.normalizeDomain("https://www.Example.com/path?q=1"))
        assertEquals("example.com", UrlUtils.normalizeDomain("*.example.com"))
        assertEquals("mail.example.com", UrlUtils.normalizeDomain("mail.example.com:443"))
    }

    @Test fun baseDomain() {
        assertEquals("example.com", UrlUtils.baseDomain("a.b.example.com"))
        assertEquals("example.co.uk", UrlUtils.baseDomain("www.example.co.uk"))
        assertEquals("example.com.mx", UrlUtils.baseDomain("tienda.example.com.mx"))
    }
}
