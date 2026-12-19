package dev.nerdx.kapsula.scripts

import dev.nerdx.kapsula.data.db.UserScriptEntity
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * Formato de los scripts de usuario, compatible con Kapsula para Windows (`kapsula-scripts`), y
 * piezas de JavaScript que se registran en cada WebView.
 */
object ScriptCodec {
    const val FORMAT = "kapsula-scripts"
    val RUN_AT = listOf("start", "ready", "load")
    private val MODES = listOf("isolated", "page")

    val TEMPLATE = """
        |// Se ejecuta en los sitios elegidos. API disponible:
        |//   kapsula.css(texto)                 inserta CSS en la página
        |//   kapsula.storage.get(clave, defecto) / .set(clave, valor) / .remove(clave) / .keys()
        |//   await kapsula.fetch(url, { method, headers, body })  -> { status, headers, text, json() }
        |//   kapsula.notify(texto)              aviso en Kapsula
        |//   kapsula.openTab(url)               pestaña nueva en el mismo contenedor
        |//   kapsula.copy(texto)                copia al portapapeles
        |//   kapsula.menu(nombre, funcion)      comando en el menú ⋮ → Scripts de esta página
        |//   kapsula.waitFor(selector)          promesa que espera a que aparezca un elemento
        |//   kapsula.info                       { script, url, container }
        |
        |kapsula.css(`
        |  /* ejemplo: ocultar un banner */
        |  .banner { display: none !important; }
        |`);
        |""".trimMargin()

    fun lines(text: String): List<String> = text.split('\n').map { it.trim() }.filter { it.isNotEmpty() }

    fun containerList(s: UserScriptEntity): List<String> = s.containers.split(',').map { it.trim() }.filter { it.isNotEmpty() }

    /** containers vacío = todos; "none" = sin contenedor. Las privadas solo si el script lo permite. */
    fun matchesContext(s: UserScriptEntity, containerId: String?, isPrivate: Boolean): Boolean {
        if (isPrivate) return s.inPrivate
        val list = containerList(s)
        return list.isEmpty() || (containerId ?: "none") in list
    }

    fun toJson(s: UserScriptEntity): JSONObject = JSONObject()
        .put("id", s.id)
        .put("name", s.name)
        .put("description", s.description)
        .put("sites", JSONArray(lines(s.sites)))
        .put("exclude", JSONArray(lines(s.exclude)))
        .put("runAt", s.runAt)
        .put("mode", s.mode)
        .put("allFrames", s.allFrames)
        .put("containers", JSONArray(containerList(s)))
        .put("private", s.inPrivate)
        .put("enabled", s.enabled)
        .put("code", s.code)
        .put("createdAt", s.createdAt)
        .put("updatedAt", s.updatedAt)

    private fun JSONObject.lines(key: String): String {
        val a = optJSONArray(key)
        val list = if (a != null) (0 until a.length()).map { a.optString(it) } else optString(key, "").split('\n')
        return list.map { it.trim() }.filter { it.isNotEmpty() }.joinToString("\n")
    }

    /** Normaliza un script recibido (importado o de otra versión). */
    fun fromJson(o: JSONObject, now: Long = System.currentTimeMillis()): UserScriptEntity {
        val containers = o.optJSONArray("containers")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()
        return UserScriptEntity(
            id = o.optString("id").takeIf { it.isNotBlank() && it.length <= 64 } ?: newId(),
            name = o.optString("name").trim().ifEmpty { "Script sin nombre" }.take(200),
            description = o.optString("description").trim().take(2000),
            sites = o.lines("sites"),
            exclude = o.lines("exclude"),
            runAt = o.optString("runAt").takeIf { it in RUN_AT } ?: "ready",
            mode = o.optString("mode").takeIf { it in MODES } ?: "isolated",
            allFrames = o.optBoolean("allFrames", false),
            containers = containers.filter { it.isNotBlank() }.joinToString(","),
            inPrivate = o.optBoolean("private", false),
            enabled = o.optBoolean("enabled", true),
            code = o.optString("code"),
            createdAt = o.optLong("createdAt", now).takeIf { it > 0 } ?: now,
            updatedAt = now,
        )
    }

    fun newId(): String = UUID.randomUUID().toString()

    fun export(scripts: List<UserScriptEntity>, now: Long = System.currentTimeMillis()): String = JSONObject()
        .put("format", FORMAT)
        .put("version", 1)
        .put("exportedAt", now)
        .put("scripts", JSONArray(scripts.map { toJson(it) }))
        .toString(2)

    /**
     * Lee una exportación. Los scripts entran desactivados y para todos los contenedores (los ids de
     * contenedor de otro equipo no significan nada aquí), con id nuevo para no pisar los existentes.
     */
    fun parseImport(text: String, now: Long = System.currentTimeMillis()): List<UserScriptEntity> {
        val obj = runCatching { JSONObject(text) }.getOrNull()
        val arr = obj?.optJSONArray("scripts")
        require(obj != null && obj.optString("format") == FORMAT && arr != null) {
            "El archivo no es una exportación de scripts de Kapsula"
        }
        return (0 until arr.length()).mapNotNull { arr.optJSONObject(it) }.map {
            fromJson(it, now).copy(id = newId(), containers = "", enabled = false, createdAt = now)
        }
    }

    // ------------------------------------------------------------ JavaScript

    /** Crea el registro privado donde las cabeceras dejan su entrada. Se registra primero. */
    fun begin(reg: String): String =
        "(function(){try{Object.defineProperty(window,${q(reg)},{value:{},configurable:true,enumerable:false,writable:false})}catch(e){}})();"

    fun head(template: String, s: UserScriptEntity, valuesJson: String, bridge: String, reg: String, token: String, containerName: String): String {
        val meta = JSONObject()
            .put("id", s.id)
            .put("name", s.name)
            .put("sites", JSONArray(lines(s.sites)))
            .put("exclude", JSONArray(lines(s.exclude)))
            .put("runAt", s.runAt)
            .put("allFrames", s.allFrames)
            .put("container", containerName)
            .put("tok", token)
        val values = runCatching { JSONObject(valuesJson).toString() }.getOrDefault("{}")
        return template
            .replace("__BRIDGE__", q(bridge))
            .replace("__REG__", q(reg))
            .replace("__META__", meta.toString())
            .replace("__VALUES__", values)
    }

    /** El código del usuario va en su propio registro: un error de sintaxis solo afecta a este script. */
    fun body(s: UserScriptEntity, reg: String): String =
        "(function(){var R=window[${q(reg)}];var e=R&&R[${q(s.id)}];if(!e)return;delete R[${q(s.id)}];" +
            "e.start(async function(kapsula){\n" + s.code + "\n});})();"

    /** Último registro: informa los scripts cuyo cuerpo no llegó a ejecutarse y borra los objetos globales. */
    fun end(reg: String, bridge: String): String =
        "(function(){var R=window[${q(reg)}];if(R){Object.keys(R).forEach(function(k){try{R[k].fail(new SyntaxError('El script tiene un error de sintaxis'))}catch(e){}});" +
            "try{delete window[${q(reg)}]}catch(e){}}try{delete window[${q(bridge)}]}catch(e){}})();"

    private fun q(s: String): String = JSONObject.quote(s)
}
