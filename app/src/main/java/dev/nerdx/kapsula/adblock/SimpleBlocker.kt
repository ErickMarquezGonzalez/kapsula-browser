package dev.nerdx.kapsula.adblock

import dev.nerdx.kapsula.util.UrlUtils

/**
 * Bloqueador por dominio con reglas estilo EasyList (`||dominio^`, `||dominio^$third-party`,
 * `@@||dominio^`). Las reglas cosméticas y de ruta se ignoran.
 */
class SimpleBlocker private constructor(
    private val blocked: Set<String>,
    private val thirdPartyOnly: Set<String>,
    private val exceptions: Set<String>,
) {
    val size: Int get() = blocked.size + thirdPartyOnly.size

    fun shouldBlock(requestHost: String, pageHost: String?): Boolean {
        val host = requestHost.lowercase()
        if (anySuffix(host, exceptions)) return false
        if (anySuffix(host, blocked)) return true
        if (anySuffix(host, thirdPartyOnly)) {
            val page = pageHost ?: return true
            return UrlUtils.baseDomain(host) != UrlUtils.baseDomain(page.lowercase())
        }
        return false
    }

    private fun anySuffix(host: String, set: Set<String>): Boolean {
        if (set.isEmpty()) return false
        var h = host
        while (true) {
            if (h in set) return true
            val dot = h.indexOf('.')
            if (dot < 0 || dot == h.length - 1) return false
            h = h.substring(dot + 1)
            if (!h.contains('.')) return h in set
        }
    }

    companion object {
        private val rule = Regex("^(@@)?\\|\\|([a-z0-9.-]+)\\^(\\$(third-party|3p))?$")

        fun parse(lines: Sequence<String>): SimpleBlocker {
            val blocked = HashSet<String>()
            val third = HashSet<String>()
            val exc = HashSet<String>()
            for (raw in lines) {
                val line = raw.trim()
                if (line.isEmpty() || line[0] == '!' || line[0] == '[') continue
                if (!line.startsWith("||") && !line.startsWith("@@||")) continue
                val m = rule.matchEntire(line) ?: continue
                val domain = m.groupValues[2].trim('.')
                if (!domain.contains('.')) continue
                when {
                    m.groupValues[1].isNotEmpty() -> exc += domain
                    m.groupValues[3].isNotEmpty() -> third += domain
                    else -> blocked += domain
                }
            }
            third.removeAll(blocked)
            return SimpleBlocker(blocked, third, exc)
        }

        val EMPTY = SimpleBlocker(emptySet(), emptySet(), emptySet())
    }
}
