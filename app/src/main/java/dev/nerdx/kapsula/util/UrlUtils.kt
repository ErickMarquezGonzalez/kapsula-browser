package dev.nerdx.kapsula.util

import java.net.URI
import java.net.URLEncoder

object UrlUtils {
    private val schemeRegex = Regex("^[a-zA-Z][a-zA-Z0-9+.-]*:")
    private val hostLike = Regex("^([a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}(:\\d+)?(/.*)?$")
    private val ipLike = Regex("^\\d{1,3}(\\.\\d{1,3}){3}(:\\d+)?(/.*)?$")
    private val localhost = Regex("^localhost(:\\d+)?(/.*)?$")

    /** Convierte lo que el usuario escribió en una URL navegable o en una búsqueda. */
    fun toUrl(input: String, searchTemplate: String): String {
        val text = input.trim()
        if (text.isEmpty()) return ""
        val lower = text.lowercase()
        if (lower.startsWith("http://") || lower.startsWith("https://") ||
            lower.startsWith("about:") || lower.startsWith("data:") || lower.startsWith("file:")
        ) return text
        if (!text.contains(' ') && (hostLike.matches(text) || ipLike.matches(text) || localhost.matches(text))) {
            return if (ipLike.matches(text) || localhost.matches(text)) "http://$text" else "https://$text"
        }
        if (schemeRegex.containsMatchIn(text) && !text.contains(' ') && text.contains("://")) return text
        return searchUrl(text, searchTemplate)
    }

    fun searchUrl(query: String, template: String): String {
        val q = URLEncoder.encode(query, "UTF-8")
        return if (template.contains("%s")) template.replace("%s", q) else template + q
    }

    /** Host en minúsculas sin "www." opcional. */
    fun host(url: String?): String? {
        if (url.isNullOrBlank()) return null
        return try {
            URI(url).host?.lowercase()?.trimEnd('.')
        } catch (_: Exception) {
            Regex("^[a-zA-Z]+://([^/:?#]+)").find(url)?.groupValues?.get(1)?.lowercase()
        }
    }

    fun displayHost(url: String?): String = host(url)?.removePrefix("www.") ?: (url ?: "")

    /** Dominio registrable aproximado (últimas dos etiquetas; tres para ccTLD compuestos comunes). */
    fun baseDomain(host: String): String {
        val parts = host.split('.').filter { it.isNotEmpty() }
        if (parts.size <= 2) return host
        val sld = parts[parts.size - 2]
        val tld = parts.last()
        val compound = tld.length == 2 && sld in setOf("co", "com", "net", "org", "gob", "gov", "edu", "ac", "ne", "or")
        return parts.takeLast(if (compound) 3 else 2).joinToString(".")
    }

    /** Normaliza lo que el usuario escribe como dominio de regla: "https://www.Foo.com/x" -> "foo.com". */
    fun normalizeDomain(input: String): String {
        var s = input.trim().lowercase()
        s = s.substringAfter("://")
        s = s.substringBefore('/').substringBefore('?').substringBefore('#').substringBefore(':')
        s = s.removePrefix("*.").removePrefix("www.").trim('.')
        return s
    }
}
