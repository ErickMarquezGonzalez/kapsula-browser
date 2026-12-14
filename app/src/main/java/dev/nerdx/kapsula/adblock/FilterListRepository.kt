package dev.nerdx.kapsula.adblock

import android.content.Context
import dev.nerdx.kapsula.data.db.FilterListDao
import dev.nerdx.kapsula.data.db.FilterListEntity
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/** Listas de filtros: metadatos en Room, contenido descargado en filesDir/filters. */
class FilterListRepository(private val context: Context, private val dao: FilterListDao) {
    val lists: Flow<List<FilterListEntity>> = dao.observeAll()
    private val dir = File(context.filesDir, "filters").apply { mkdirs() }

    suspend fun seedBuiltins() {
        FilterListCatalog.builtins.forEachIndexed { i, b ->
            dao.insertIfMissing(
                FilterListEntity(
                    id = b.id, name = b.name, url = b.url, enabled = true, builtin = true,
                    homepage = b.homepage, license = b.license, sortOrder = i,
                )
            )
        }
    }

    suspend fun all(): List<FilterListEntity> = dao.getAll()
    suspend fun enabled(): List<FilterListEntity> = dao.getAll().filter { it.enabled }
    suspend fun setEnabled(id: String, enabled: Boolean) = dao.setEnabled(id, enabled)

    /** Agrega una lista propia. Devuelve su id, o null si la URL no es válida o ya existe. */
    suspend fun addCustom(url: String): String? {
        val u = url.trim()
        if (!u.startsWith("https://") && !u.startsWith("http://")) return null
        if (dao.getAll().any { it.url == u }) return null
        val id = "custom-" + sha1(u).take(12)
        val host = runCatching { URL(u).host }.getOrNull() ?: "lista"
        dao.upsert(FilterListEntity(id = id, name = host, url = u, enabled = true, builtin = false, sortOrder = 100))
        return id
    }

    suspend fun removeCustom(id: String) {
        dao.deleteCustom(id)
        withContext(Dispatchers.IO) { file(id).delete() }
    }

    fun file(id: String) = File(dir, "$id.txt")

    /** Texto de la lista: la copia descargada o, si no hay, la incluida en el APK. */
    suspend fun text(list: FilterListEntity): String? = withContext(Dispatchers.IO) {
        val f = file(list.id)
        if (f.exists() && f.length() > 0) return@withContext runCatching { f.readText() }.getOrNull()
        if (list.builtin) runCatching {
            context.assets.open(FilterListCatalog.assetPath(list.id)).bufferedReader().use { it.readText() }
        }.getOrNull() else null
    }

    /** Marca de versión usada para saber si el motor serializado sigue vigente. */
    fun versionTag(list: FilterListEntity): String {
        val f = file(list.id)
        return if (f.exists()) "${list.id}:${f.length()}:${f.lastModified()}" else "${list.id}:asset"
    }

    /**
     * Descarga la lista con petición condicional (ETag / If-Modified-Since).
     * Devuelve true si el contenido cambió.
     */
    suspend fun download(list: FilterListEntity): Boolean = withContext(Dispatchers.IO) {
        val now = System.currentTimeMillis()
        try {
            val conn = (URL(list.url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 20_000
                readTimeout = 60_000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", "Kapsula")
                setRequestProperty("Accept", "text/plain, */*")
                if (file(list.id).exists()) {
                    list.etag?.let { setRequestProperty("If-None-Match", it) }
                    list.lastModified?.let { setRequestProperty("If-Modified-Since", it) }
                }
            }
            try {
                when (val code = conn.responseCode) {
                    HttpURLConnection.HTTP_NOT_MODIFIED -> {
                        dao.upsert(list.copy(lastChecked = now, lastError = null)); false
                    }
                    HttpURLConnection.HTTP_OK -> {
                        val tmp = File(dir, "${list.id}.tmp")
                        conn.inputStream.use { input ->
                            tmp.outputStream().use { out ->
                                val buf = ByteArray(64 * 1024)
                                var total = 0L
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    total += n
                                    if (total > MAX_BYTES) throw IOException("Lista demasiado grande")
                                    out.write(buf, 0, n)
                                }
                            }
                        }
                        val head = tmp.bufferedReader().use { r -> CharArray(2048).let { b -> String(b, 0, r.read(b).coerceAtLeast(0)) } }
                        if (head.isBlank() || head.trimStart().startsWith("<")) {
                            tmp.delete(); throw IOException("La respuesta no es una lista de filtros")
                        }
                        val target = file(list.id)
                        val changed = !target.exists() || target.length() != tmp.length() || sha1File(target) != sha1File(tmp)
                        if (changed) {
                            if (!tmp.renameTo(target)) { tmp.copyTo(target, overwrite = true); tmp.delete() }
                        } else tmp.delete()
                        val title = Regex("^!\\s*Title:\\s*(.+)$", RegexOption.MULTILINE).find(head)?.groupValues?.get(1)?.trim()
                        dao.upsert(
                            list.copy(
                                name = if (!list.builtin && title != null) title.take(80) else list.name,
                                etag = conn.getHeaderField("ETag"),
                                lastModified = conn.getHeaderField("Last-Modified"),
                                lastChecked = now,
                                lastUpdated = if (changed) now else list.lastUpdated.takeIf { it > 0 } ?: now,
                                lastError = null,
                            )
                        )
                        changed
                    }
                    else -> throw IOException("HTTP $code")
                }
            } finally {
                conn.disconnect()
            }
        } catch (e: Exception) {
            dao.upsert(list.copy(lastChecked = now, lastError = e.message ?: e.javaClass.simpleName))
            false
        }
    }

    private fun sha1(s: String) = MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

    private fun sha1File(f: File): String {
        val md = MessageDigest.getInstance("SHA-1")
        f.inputStream().use { input ->
            val buf = ByteArray(64 * 1024)
            while (true) { val n = input.read(buf); if (n < 0) break; md.update(buf, 0, n) }
        }
        return md.digest().joinToString("") { "%02x".format(it) }
    }

    companion object {
        const val MAX_BYTES = 30L * 1024 * 1024
    }
}
