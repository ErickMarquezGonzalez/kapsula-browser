package dev.nerdx.kapsula.adblock

import dev.nerdx.kapsula.util.UrlUtils

/** Reglas de ventanas emergentes (`||host^$popup`), que adblock-rust descarta al compilar. */
object PopupRules {
    private val rule = Regex("^\\|\\|([a-z0-9.-]+)\\^\\$([a-z0-9,~-]+)$")
    private val allowedOptions = setOf("popup", "third-party", "3p", "document", "doc", "all")

    /** Devuelve líneas "host" o "3p:host" (solo terceros). */
    fun extract(lines: Sequence<String>): List<String> {
        val out = LinkedHashSet<String>()
        for (raw in lines) {
            if (raw.length < 6 || raw[0] != '|' || !raw.contains("popup") && !raw.contains("\$all")) continue
            val m = rule.matchEntire(raw.trim()) ?: continue
            val opts = m.groupValues[2].split(',')
            if (opts.any { it !in allowedOptions }) continue
            if ("popup" !in opts && "all" !in opts) continue
            val host = m.groupValues[1].trim('.')
            if (!host.contains('.')) continue
            out += if ("third-party" in opts || "3p" in opts) "3p:$host" else host
        }
        return out.toList()
    }

    fun matches(host: String, sourceHost: String?, all: Set<String>, thirdParty: Set<String>): Boolean {
        var h = host.lowercase()
        while (true) {
            if (h in all) return true
            if (h in thirdParty && (sourceHost == null || UrlUtils.baseDomain(host) != UrlUtils.baseDomain(sourceHost))) return true
            val dot = h.indexOf('.')
            if (dot < 0) return false
            h = h.substring(dot + 1)
            if (!h.contains('.')) return false
        }
    }
}
