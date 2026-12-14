package dev.nerdx.kapsula.web

import dev.nerdx.kapsula.data.db.DomainRuleEntity

/** Lógica pura de reglas "abrir siempre este sitio en el contenedor X". */
object DomainRuleMatcher {
    private val domainRegex = Regex("^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z0-9-]{2,63}$")

    fun isValidDomain(domain: String): Boolean = domainRegex.matches(domain)

    fun matches(host: String, rule: DomainRuleEntity): Boolean {
        val h = host.lowercase().trimEnd('.')
        val d = rule.domain.lowercase()
        if (h == d || h == "www.$d") return true
        return rule.includeSubdomains && h.endsWith(".$d")
    }

    /** La regla más específica (dominio más largo) gana. */
    fun match(host: String, rules: List<DomainRuleEntity>): DomainRuleEntity? =
        rules.filter { matches(host, it) }.maxByOrNull { it.domain.length }
}
