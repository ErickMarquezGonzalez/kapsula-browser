package dev.nerdx.kapsula.web

import dev.nerdx.kapsula.data.Backup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class IdentityTest {
    private val real = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.7204.63 Mobile Safari/537.36"

    @Test
    fun presetsUseReducedChromeVersion() {
        val ua = Identity.userAgentFor("chrome-windows", real)!!
        assertTrue(ua.contains("Windows NT 10.0"))
        assertTrue(ua.contains("Chrome/138.0.0.0"))
        assertTrue(Identity.userAgentFor("edge-windows", real)!!.endsWith("Edg/138.0.0.0"))
        assertNull(Identity.userAgentFor(null, real))
        assertNull(Identity.userAgentFor("  ", real))
        assertEquals("Mi navegador/1.0", Identity.userAgentFor("Mi navegador/1.0", real))
    }

    @Test
    fun acceptLanguageLikeDesktop() {
        assertEquals("es-MX,es;q=0.9,en;q=0.8", Identity.acceptLanguage("es-MX"))
        assertEquals("en-US,en;q=0.9", Identity.acceptLanguage("en-US"))
        assertTrue(Identity.validLanguage("pt-BR"))
        assertFalse(Identity.validLanguage("es_MX\"><script>"))
    }

    @Test
    fun languageScriptListsLanguages() {
        val js = Identity.languageScript("fr-FR")
        assertTrue(js.contains("[\"fr-FR\",\"fr\",\"en\"]"))
    }

    @Test
    fun proxyNormalization() {
        assertEquals("http://10.0.0.1:8080", ProxyManager.normalize("10.0.0.1:8080"))
        assertEquals("socks://proxy.example:1080", ProxyManager.normalize("socks5://proxy.example:1080/"))
        assertEquals("https://p.example", ProxyManager.normalize("https://p.example"))
        assertNull(ProxyManager.normalize("ftp://x:21"))
        assertNull(ProxyManager.normalize("http://host:99999"))
        assertNull(ProxyManager.normalize("http://user:pass@host:80"))
        assertNull(ProxyManager.normalize(""))
    }

    @Test
    fun backupColorsMatchDesktopHex() {
        assertEquals("#37ADFF", Backup.colorHex(0xFF37ADFF))
        assertEquals(0xFF37ADFF, Backup.parseColor("#37adff"))
        assertNull(Backup.parseColor("red"))
    }
}
