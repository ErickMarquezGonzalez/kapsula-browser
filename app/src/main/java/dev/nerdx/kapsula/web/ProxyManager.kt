package dev.nerdx.kapsula.web

import android.annotation.SuppressLint
import android.util.Log
import androidx.webkit.ProxyConfig
import androidx.webkit.ProxyController
import androidx.webkit.WebViewFeature
import dev.nerdx.kapsula.data.Settings

/**
 * Proxy para toda la app (Android no permite uno por contenedor). Usa ProxyController de androidx.webkit;
 * la autenticación de proxies HTTP la contesta TabManager con el usuario y contraseña guardados.
 */
@SuppressLint("RequiresFeature")
object ProxyManager {
    val supported: Boolean by lazy { runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.PROXY_OVERRIDE) }.getOrDefault(false) }

    private var applied: String? = null

    /** Normaliza "host:puerto", "http://…", "socks5://…". Devuelve null si no es válido. */
    fun normalize(raw: String): String? {
        val t = raw.trim().removeSuffix("/")
        if (t.isEmpty()) return null
        val m = Regex("^(?:(https?|socks5?|socks)://)?([A-Za-z0-9.\\-]+|\\[[0-9a-fA-F:]+])(?::(\\d{1,5}))?$").matchEntire(t) ?: return null
        val scheme = when (m.groupValues[1].lowercase()) { "", "http" -> "http"; "https" -> "https"; else -> "socks" }
        val port = m.groupValues[3].toIntOrNull()
        if (port != null && port !in 1..65535) return null
        return "$scheme://${m.groupValues[2]}" + (port?.let { ":$it" } ?: "")
    }

    fun apply(s: Settings) {
        if (!supported) return
        val rule = if (s.proxyEnabled) normalize(s.proxyUrl) else null
        val key = rule?.let { it + "|" + s.proxyBypass } ?: ""
        if (key == applied) return
        applied = key
        runCatching {
            val controller = ProxyController.getInstance()
            if (rule == null) {
                controller.clearProxyOverride({ it.run() }, {})
            } else {
                val builder = ProxyConfig.Builder().addProxyRule(rule).bypassSimpleHostnames()
                s.proxyBypass.split(',', '\n', ' ').map { it.trim() }.filter { it.isNotEmpty() }.forEach { builder.addBypassRule(it) }
                builder.addBypassRule("127.0.0.1").addBypassRule("localhost")
                controller.setProxyOverride(builder.build(), { it.run() }, {})
            }
        }.onFailure { Log.w("ProxyManager", "No se pudo aplicar el proxy", it) }
    }
}
