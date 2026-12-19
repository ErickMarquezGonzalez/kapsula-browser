package dev.nerdx.kapsula.web

import org.json.JSONArray
import org.json.JSONObject

/** Espacio: grupo de pestañas con un contenedor por defecto para las pestañas nuevas. */
data class Space(val id: String, val name: String, val color: Long, val containerId: String? = null)

object Spaces {
    const val DEFAULT_ID = "principal"
    val DEFAULT = Space(DEFAULT_ID, "Principal", 0xFF37ADFF)

    /** Siempre devuelve el espacio principal primero. */
    fun parse(json: String): List<Space> {
        val list = runCatching {
            val a = JSONArray(json)
            (0 until a.length()).mapNotNull { a.optJSONObject(it) }.mapNotNull { o ->
                val id = o.optString("id").takeIf { it.isNotBlank() } ?: return@mapNotNull null
                Space(
                    id = id,
                    name = o.optString("name").trim().ifEmpty { "Espacio" }.take(30),
                    color = o.optLong("color", DEFAULT.color),
                    containerId = o.optString("containerId").takeIf { it.isNotBlank() && it != "null" },
                )
            }
        }.getOrDefault(emptyList())
        val main = list.firstOrNull { it.id == DEFAULT_ID } ?: DEFAULT
        return listOf(main) + list.filter { it.id != DEFAULT_ID }.distinctBy { it.id }
    }

    fun encode(spaces: List<Space>): String = JSONArray(spaces.map { s ->
        JSONObject().put("id", s.id).put("name", s.name).put("color", s.color).apply { s.containerId?.let { put("containerId", it) } }
    }).toString()
}
