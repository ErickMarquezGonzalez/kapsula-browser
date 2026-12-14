package dev.nerdx.kapsula.data.repo

import dev.nerdx.kapsula.data.db.ShieldDao
import dev.nerdx.kapsula.data.db.ShieldExemptionEntity
import dev.nerdx.kapsula.util.UrlUtils
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.launch
import java.util.concurrent.ConcurrentHashMap

/**
 * Escudo por sitio: la decisión se guarda por dominio registrable (ej. "ejemplo.com" cubre
 * "www.ejemplo.com" y "m.ejemplo.com") y vale para todos los contenedores.
 * Mantiene una copia en memoria para consultas rápidas desde los hilos de red.
 */
class ShieldRepository(private val dao: ShieldDao, scope: CoroutineScope) {
    val exemptions: Flow<List<ShieldExemptionEntity>> = dao.observeAll()
    private val cache = ConcurrentHashMap.newKeySet<String>()

    init {
        scope.launch {
            dao.observeAll().collect { list ->
                val domains = list.map { it.domain }.toSet()
                cache.retainAll(domains)
                cache.addAll(domains)
            }
        }
    }

    fun isExempt(host: String): Boolean = cache.contains(siteKey(host))

    /** Activa o desactiva el bloqueo en el sitio del host. Actualiza la memoria antes de guardar. */
    suspend fun setBlocking(host: String, enabled: Boolean) {
        val key = siteKey(host)
        if (key.isEmpty()) return
        if (enabled) {
            cache.remove(key); dao.delete(key)
        } else {
            cache.add(key); dao.insert(ShieldExemptionEntity(key))
        }
    }

    suspend fun remove(domain: String) {
        cache.remove(domain); dao.delete(domain)
    }

    companion object {
        fun siteKey(host: String): String = UrlUtils.baseDomain(host.lowercase().trimEnd('.').removePrefix("www."))
    }
}
