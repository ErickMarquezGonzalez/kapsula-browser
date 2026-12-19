package dev.nerdx.kapsula.data

import dev.nerdx.kapsula.data.repo.BookmarkRepository
import dev.nerdx.kapsula.data.repo.ContainerRepository
import dev.nerdx.kapsula.data.repo.RuleRepository
import dev.nerdx.kapsula.data.repo.ShieldRepository
import dev.nerdx.kapsula.scripts.ScriptCodec
import dev.nerdx.kapsula.scripts.UserScriptRepository
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.web.Identity
import kotlinx.coroutines.flow.first
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Respaldo `kapsula-backup`, el mismo formato que Kapsula para Windows: contenedores (con identidad,
 * sin proxy ni contraseñas), reglas, favoritos, scripts, sitios con el escudo apagado y algunos ajustes.
 * Nunca incluye datos de sesión (cookies, historial) ni las credenciales del proxy. Importar fusiona: no borra nada.
 */
class Backup(
    private val containers: ContainerRepository,
    private val rules: RuleRepository,
    private val bookmarks: BookmarkRepository,
    private val scripts: UserScriptRepository,
    private val shields: ShieldRepository,
    private val settings: SettingsStore,
) {
    data class Result(val containers: Int, val rules: Int, val bookmarks: Int, val scripts: Int, val settings: Int) {
        override fun toString() = "$containers contenedores, $rules reglas, $bookmarks favoritos, $scripts scripts, $settings ajustes"
    }

    suspend fun export(): String {
        val out = JSONObject().put("format", FORMAT).put("version", 1).put("exportedAt", iso(System.currentTimeMillis()))
        val list = containers.getAll().filter { !it.temporary }
        out.put("containers", JSONArray(list.map { c ->
            JSONObject().put("id", c.id).put("name", c.name).put("color", colorHex(c.color)).put("icon", c.icon).apply {
                val ua = c.userAgent
                if (!ua.isNullOrEmpty()) { if (Identity.isPreset(ua)) put("ua", ua) else put("ua", "custom").put("uaCustom", ua) }
                c.language?.let { put("lang", it) }
                if (!c.isolated.isNullOrEmpty()) put("isolated", true)
            }
        }))
        val ids = list.map { it.id }.toSet()
        out.put("rules", JSONArray(rules.rules.first().filter { it.containerId in ids }.map {
            JSONObject().put("domain", it.domain).put("containerId", it.containerId).put("includeSubdomains", it.includeSubdomains)
        }))
        out.put("bookmarks", JSONArray(bookmarks.bookmarks.first().map {
            JSONObject().put("url", it.url).put("title", it.title).put("createdAt", it.createdAt)
        }))
        out.put("scripts", JSONArray(scripts.getAll().map { ScriptCodec.toJson(it).apply { remove("containers") } }))
        val s = settings.current()
        out.put("settings", JSONObject()
            .put("theme", s.theme)
            .put("restoreTabs", s.restoreTabs)
            .put("blockThirdPartyCookies", s.blockThirdPartyCookies)
            .put("userScripts", s.userScripts)
            .put("blockPopups", s.blockPopups)
            .put("desktopSites", JSONArray(s.desktopSites.sorted())))
        out.put("shield", JSONArray(shields.exemptions.first().map { it.domain }))
        return out.toString(2)
    }

    suspend fun import(text: String): Result {
        val obj = runCatching { JSONObject(text) }.getOrNull()
        require(obj != null && obj.optString("format") == FORMAT) { "El archivo no es un respaldo de Kapsula" }
        var nc = 0; var nr = 0; var nb = 0; var ns = 0; var nst = 0
        val idMap = HashMap<String, String>()
        val existing = containers.getAll()
        obj.optJSONArray("containers")?.let { arr ->
            for (i in 0 until arr.length()) {
                val raw = arr.optJSONObject(i) ?: continue
                val name = raw.optString("name").trim().takeIf { it.isNotEmpty() } ?: continue
                val ua = when (val u = raw.optString("ua")) {
                    "", "null" -> null
                    "custom" -> raw.optString("uaCustom").takeIf { it.isNotBlank() }
                    else -> u.takeIf { Identity.isPreset(it) }
                }
                val lang = raw.optString("lang").takeIf { Identity.validLanguage(it) }
                val color = parseColor(raw.optString("color")) ?: ContainerVisuals.colors.first()
                val icon = raw.optString("icon").takeIf { k -> ContainerVisuals.icons.any { it.first == k } } ?: "fingerprint"
                val isolated = raw.optBoolean("isolated", false)
                val match = existing.firstOrNull { it.id == raw.optString("id") } ?: existing.firstOrNull { it.name == name && !it.temporary }
                val id = if (match != null) {
                    containers.save(match.copy(name = name, color = color, icon = icon, userAgent = ua, language = lang, isolated = if (isolated) "1" else null))
                    match.id
                } else containers.create(name, color, icon, ua, lang, isolated = isolated).id
                idMap[raw.optString("id")] = id
                nc++
            }
        }
        obj.optJSONArray("rules")?.let { arr ->
            for (i in 0 until arr.length()) {
                val r = arr.optJSONObject(i) ?: continue
                val cid = idMap[r.optString("containerId")] ?: continue
                if (rules.setRule(r.optString("domain"), cid, r.optBoolean("includeSubdomains", true)) != null) nr++
            }
        }
        obj.optJSONArray("bookmarks")?.let { arr ->
            for (i in 0 until arr.length()) {
                val b = arr.optJSONObject(i) ?: continue
                val url = b.optString("url")
                if (!Regex("^https?://", RegexOption.IGNORE_CASE).containsMatchIn(url)) continue
                if (bookmarks.addIfMissing(url, b.optString("title"), b.optLong("createdAt", System.currentTimeMillis()))) nb++
            }
        }
        obj.optJSONArray("scripts")?.let { arr ->
            ns = scripts.import(JSONObject().put("format", ScriptCodec.FORMAT).put("scripts", arr).toString())
        }
        obj.optJSONObject("settings")?.let { st ->
            if (st.opt("theme") in listOf("system", "light", "dark")) { settings.setTheme(st.getString("theme")); nst++ }
            if (st.opt("restoreTabs") is Boolean) { settings.setRestoreTabs(st.getBoolean("restoreTabs")); nst++ }
            if (st.opt("blockThirdPartyCookies") is Boolean) { settings.setBlockThirdPartyCookies(st.getBoolean("blockThirdPartyCookies")); nst++ }
            if (st.opt("userScripts") is Boolean) { settings.setUserScripts(st.getBoolean("userScripts")); nst++ }
            if (st.opt("blockPopups") is Boolean) { settings.setBlockPopups(st.getBoolean("blockPopups")); nst++ }
            st.optJSONArray("desktopSites")?.let { a ->
                for (i in 0 until a.length()) a.optString(i).trim().lowercase().takeIf { it.matches(Regex("^[a-z0-9.-]+\\.[a-z0-9-]+$")) }?.let { settings.setDesktopSite(it, true) }
                nst++
            }
        }
        obj.optJSONArray("shield")?.let { a ->
            for (i in 0 until a.length()) a.optString(i).trim().takeIf { it.isNotEmpty() && !it.contains('/') }?.let { shields.setBlocking(it, false) }
        }
        return Result(nc, nr, nb, ns, nst)
    }

    companion object {
        const val FORMAT = "kapsula-backup"

        fun colorHex(c: Long): String = "#%06X".format(c and 0xFFFFFF)

        fun parseColor(hex: String?): Long? {
            val h = hex?.trim()?.removePrefix("#") ?: return null
            if (!h.matches(Regex("^[0-9a-fA-F]{6}$"))) return null
            return 0xFF000000 or h.toLong(16)
        }

        private fun iso(t: Long): String = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
            .apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(t))
    }
}
