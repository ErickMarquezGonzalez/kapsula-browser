package dev.nerdx.kapsula.scripts

import dev.nerdx.kapsula.data.db.UserScriptEntity
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ScriptCodecTest {
    private val sample = UserScriptEntity(
        id = "s1", name = "Ocultar banner", sites = "ejemplo.com\n*.otro.org", exclude = "ejemplo.com/privado*",
        runAt = "start", containers = "abc,none", inPrivate = true, code = "kapsula.css('.x{}')",
    )

    @Test
    fun exportUsesDesktopFormat() {
        val o = JSONObject(ScriptCodec.export(listOf(sample)))
        assertEquals("kapsula-scripts", o.getString("format"))
        val s = o.getJSONArray("scripts").getJSONObject(0)
        assertEquals(2, s.getJSONArray("sites").length())
        assertEquals("none", s.getJSONArray("containers").getString(1))
        assertTrue(s.getBoolean("private"))
        assertEquals("start", s.getString("runAt"))
    }

    @Test
    fun importEntersDisabledForAllContainersWithNewIds() {
        val imported = ScriptCodec.parseImport(ScriptCodec.export(listOf(sample)))
        assertEquals(1, imported.size)
        val s = imported[0]
        assertFalse(s.enabled)
        assertEquals("", s.containers)
        assertNotEquals("s1", s.id)
        assertEquals("ejemplo.com\n*.otro.org", s.sites)
        assertEquals(sample.code, s.code)
    }

    @Test
    fun importNormalizesBadValues() {
        val text = """{"format":"kapsula-scripts","version":1,"scripts":[{"name":"  ","sites":"a.com\n\n b.com ","runAt":"nunca","code":"x"}]}"""
        val s = ScriptCodec.parseImport(text).single()
        assertEquals("Script sin nombre", s.name)
        assertEquals("a.com\nb.com", s.sites)
        assertEquals("ready", s.runAt)
    }

    @Test(expected = IllegalArgumentException::class)
    fun rejectsOtherFiles() {
        ScriptCodec.parseImport("""{"format":"kapsula-backup"}""")
    }

    @Test
    fun contextMatching() {
        assertTrue(ScriptCodec.matchesContext(sample, "abc", false))
        assertTrue(ScriptCodec.matchesContext(sample, null, false))
        assertFalse(ScriptCodec.matchesContext(sample, "zzz", false))
        assertTrue(ScriptCodec.matchesContext(sample, null, true))
        val all = sample.copy(containers = "", inPrivate = false)
        assertTrue(ScriptCodec.matchesContext(all, "zzz", false))
        assertFalse(ScriptCodec.matchesContext(all, null, true))
    }

    @Test
    fun headFillsEveryPlaceholder() {
        val template = File("src/main/assets/userscripts/head.js").readText()
        val js = ScriptCodec.head(template, sample, """{"n":1}""", "_kb", "_kr", "tok", "Personal")
        assertFalse(js.contains("__BRIDGE__") || js.contains("__REG__") || js.contains("__META__") || js.contains("__VALUES__"))
        assertTrue(js.contains("\"tok\":\"tok\""))
        assertTrue(js.contains("var values = {\"n\":1};"))
        val body = ScriptCodec.body(sample, "_kr")
        assertTrue(body.contains(sample.code))
    }
}
