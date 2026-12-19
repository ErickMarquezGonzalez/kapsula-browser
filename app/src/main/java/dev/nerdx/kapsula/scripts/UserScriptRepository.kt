package dev.nerdx.kapsula.scripts

import dev.nerdx.kapsula.data.db.ScriptValueEntity
import dev.nerdx.kapsula.data.db.UserScriptDao
import dev.nerdx.kapsula.data.db.UserScriptEntity
import kotlinx.coroutines.flow.Flow
import org.json.JSONObject

class UserScriptRepository(private val dao: UserScriptDao) {
    val scripts: Flow<List<UserScriptEntity>> = dao.observeAll()

    suspend fun getAll(): List<UserScriptEntity> = dao.getAll()
    suspend fun get(id: String): UserScriptEntity? = dao.get(id)

    suspend fun save(script: UserScriptEntity): UserScriptEntity {
        val existing = dao.get(script.id)
        val s = script.copy(
            name = script.name.trim().ifEmpty { "Script sin nombre" },
            sites = ScriptCodec.lines(script.sites).joinToString("\n"),
            exclude = ScriptCodec.lines(script.exclude).joinToString("\n"),
            runAt = script.runAt.takeIf { it in ScriptCodec.RUN_AT } ?: "ready",
            createdAt = existing?.createdAt ?: script.createdAt,
            updatedAt = System.currentTimeMillis(),
            // Al guardar cambios el error anterior deja de valer.
            lastError = if (existing != null && existing.code == script.code) existing.lastError else null,
        )
        dao.upsert(s)
        return s
    }

    suspend fun delete(id: String) {
        dao.delete(id)
        dao.clearValues(id)
    }

    suspend fun setEnabled(id: String, enabled: Boolean) = dao.setEnabled(id, enabled)
    suspend fun setError(id: String, error: String?) = dao.setError(id, error?.take(4000))

    /** Valores de kapsula.storage: scriptId → objeto JSON con cada clave. */
    suspend fun allValues(): Map<String, JSONObject> {
        val out = HashMap<String, JSONObject>()
        for (v in dao.allValues()) {
            val parsed = runCatching { JSONObject("{\"v\":${v.value}}").opt("v") }.getOrNull() ?: continue
            out.getOrPut(v.scriptId) { JSONObject() }.put(v.key, parsed)
        }
        return out
    }

    suspend fun putValue(scriptId: String, key: String, jsonValue: String) = dao.putValue(ScriptValueEntity(scriptId, key, jsonValue))
    suspend fun removeValue(scriptId: String, key: String) = dao.removeValue(scriptId, key)

    suspend fun export(): String = ScriptCodec.export(dao.getAll())

    /** Devuelve cuántos scripts se importaron (desactivados). */
    suspend fun import(text: String): Int {
        val list = ScriptCodec.parseImport(text)
        list.forEach { dao.upsert(it) }
        return list.size
    }
}
