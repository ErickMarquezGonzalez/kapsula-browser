package dev.nerdx.kapsula.adblock

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.File

/**
 * Prueba el puente JNI con la biblioteca compilada para el host
 * (`cargo build --release` en native/kapsula-adblock). Se omite si no existe.
 */
class NativeEngineTest {
    private fun available(): Boolean {
        val dir = System.getProperty("kapsula.hostLib") ?: return false
        return File(dir, "libkapsula_adblock.so").exists() && runCatching { NativeEngine.available }.getOrDefault(false)
    }

    @Test fun networkAndCosmeticThroughJni() {
        assumeTrue(available())
        val rules = "||doubleclick.net^\n@@||good.doubleclick.net^\nexample.com##.ad-banner\n##.generic-ad\n||tracker.example^\$third-party"
        val h = NativeEngine.nativeCreate(arrayOf(rules))
        assertNotEquals(0L, h)
        assertEquals(1, NativeEngine.nativeCheck(h, "https://ad.doubleclick.net/x.js", "https://news.com/", "script"))
        assertEquals(0, NativeEngine.nativeCheck(h, "https://good.doubleclick.net/x.js", "https://news.com/", "script"))
        assertEquals(0, NativeEngine.nativeCheck(h, "https://news.com/app.js", "https://news.com/", "script"))
        assertEquals(1, NativeEngine.nativeCheck(h, "https://tracker.example/p", "https://news.com/", "image"))
        assertEquals(0, NativeEngine.nativeCheck(h, "https://tracker.example/p", "https://tracker.example/", "image"))

        val cos = NativeEngine.nativeCosmetic(h, "https://example.com/")!!
        assertEquals("0", cos[0])
        assertTrue(cos[1].split('\n').contains(".ad-banner"))
        val generic = NativeEngine.nativeHiddenSelectors(h, arrayOf("generic-ad", "x"), arrayOf("y"), emptyArray())
        assertEquals(".generic-ad", generic)

        val bytes = NativeEngine.nativeSerialize(h)!!
        val h2 = NativeEngine.nativeDeserialize(bytes)
        assertNotEquals(0L, h2)
        assertEquals(1, NativeEngine.nativeCheck(h2, "https://ad.doubleclick.net/x.js", "https://news.com/", "script"))
        assertEquals(0L, NativeEngine.nativeDeserialize(byteArrayOf(1, 2, 3)))
        NativeEngine.nativeDestroy(h)
        NativeEngine.nativeDestroy(h2)
    }
}
