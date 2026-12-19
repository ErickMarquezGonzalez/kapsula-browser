package dev.nerdx.kapsula.web

import org.json.JSONArray

/**
 * Identidad por contenedor (mismos valores que Kapsula para Windows): navegador aparente e idioma.
 * WebView no permite cambiar la zona horaria ni el proxy por contenedor.
 */
object Identity {
    class UaPreset(val key: String, val label: String, val template: String, val mobile: Boolean)

    val UA_PRESETS = listOf(
        UaPreset("chrome-android", "Chrome · Android", "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Mobile Safari/537.36", true),
        UaPreset("chrome-windows", "Chrome · Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36", false),
        UaPreset("edge-windows", "Edge · Windows", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36 Edg/%s", false),
        UaPreset("chrome-mac", "Chrome · macOS", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36", false),
        UaPreset("chrome-linux", "Chrome · Linux", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/%s Safari/537.36", false),
    )

    val LANGS = listOf("es-MX", "es-ES", "es-US", "es-AR", "es-CO", "en-US", "en-GB", "pt-BR", "fr-FR", "de-DE", "it-IT", "ja-JP")

    /** Versión reducida de Chrome ("131.0.0.0") a partir del User-Agent real del WebView. */
    fun reducedChrome(realUa: String): String =
        Regex("Chrome/(\\d+)").find(realUa)?.groupValues?.get(1)?.let { "$it.0.0.0" } ?: "131.0.0.0"

    /**
     * [value] = clave de un preset o un User-Agent completo (personalizado). null/vacío = el de Kapsula.
     */
    fun userAgentFor(value: String?, realUa: String): String? {
        if (value.isNullOrBlank()) return null
        val preset = UA_PRESETS.firstOrNull { it.key == value } ?: return value.trim().take(500)
        val v = reducedChrome(realUa)
        return preset.template.replace("%s", v)
    }

    fun isPreset(value: String?): Boolean = UA_PRESETS.any { it.key == value }

    fun label(value: String?): String = when {
        value.isNullOrBlank() -> "El de Kapsula"
        else -> UA_PRESETS.firstOrNull { it.key == value }?.label ?: "Personalizado"
    }

    fun validLanguage(lang: String?): Boolean = lang != null && Regex("^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})?$").matches(lang)

    fun acceptLanguage(lang: String): String {
        val base = lang.substringBefore('-')
        val out = mutableListOf(lang)
        if (base != lang) out += "$base;q=0.9"
        if (base != "en") out += "en;q=0.8"
        return out.joinToString(",")
    }

    /** Script de inicio de documento que cambia navigator.language(s). */
    fun languageScript(lang: String): String {
        val base = lang.substringBefore('-')
        val list = JSONArray(listOfNotNull(lang, base.takeIf { it != lang }, "en".takeIf { base != "en" }))
        return "(function(){var l=$list;try{var d=function(n,f){Object.defineProperty(Navigator.prototype,n,{get:f,configurable:true})};" +
            "d('languages',function(){return l.slice()});d('language',function(){return l[0]})}catch(e){}})();"
    }

    class IsolationPreset(val key: String, val name: String, val color: Long, val domains: List<String>)

    val ISOLATION_PRESETS = listOf(
        IsolationPreset("meta", "Facebook", 0xFF0061E0, listOf("facebook.com", "fb.com", "fb.me", "messenger.com", "instagram.com", "threads.net", "threads.com", "whatsapp.com", "meta.com", "oculus.com", "workplace.com")),
        IsolationPreset("google", "Google", 0xFF51CD00, listOf("google.com", "google.com.mx", "google.es", "google.com.ar", "google.com.co", "google.cl", "google.com.pe", "youtube.com", "youtu.be", "gmail.com", "blogger.com", "android.com", "withgoogle.com")),
        IsolationPreset("tiktok", "TikTok", 0xFFFF4BDA, listOf("tiktok.com", "tiktokv.com", "capcut.com")),
        IsolationPreset("amazon", "Amazon", 0xFFFF9F00, listOf("amazon.com", "amazon.com.mx", "amazon.es", "amazon.co.uk", "primevideo.com", "audible.com", "audible.com.mx", "twitch.tv")),
        IsolationPreset("microsoft", "Microsoft", 0xFF37ADFF, listOf("microsoft.com", "live.com", "outlook.com", "office.com", "microsoft365.com", "microsoftonline.com", "bing.com", "msn.com", "linkedin.com", "xbox.com", "skype.com")),
        IsolationPreset("x", "X", 0xFF8F8F9D, listOf("x.com", "twitter.com")),
        IsolationPreset("reddit", "Reddit", 0xFFFF613D, listOf("reddit.com", "redd.it")),
    )
}
