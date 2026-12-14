package dev.nerdx.kapsula.web

import android.os.Handler
import android.os.Looper
import android.webkit.ConsoleMessage
import android.webkit.WebResourceRequest
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import dev.nerdx.kapsula.util.UrlUtils
import java.util.concurrent.atomic.AtomicLong

/** Petición vista en shouldInterceptRequest. El estado HTTP solo se conoce si hubo error. */
class NetEntry(
    val id: Long,
    val time: Long,
    val method: String,
    val url: String,
    val type: String,
    val mainFrame: Boolean,
    val thirdParty: Boolean,
    val blocked: Boolean,
    val headers: Map<String, String>,
) {
    @Volatile var status: Int = 0
    @Volatile var error: String? = null
    val host: String get() = UrlUtils.host(url) ?: ""
}

enum class ConsoleLevel { LOG, INFO, WARN, ERROR, DEBUG, INPUT, RESULT }

class ConsoleEntry(val id: Long, val time: Long, val level: ConsoleLevel, val message: String, val source: String?, val line: Int)

/**
 * Registro de herramientas de desarrollador de una pestaña. Solo graba mientras [recording] está
 * activo (se enciende al abrir el panel), así no cuesta nada cuando no se usa. Las peticiones llegan
 * desde los hilos de red de WebView: las listas se protegen con un candado y la UI observa [version].
 */
class DevLog {
    @Volatile var recording = false
    var preserve by mutableStateOf(false)
    var version by mutableIntStateOf(0)
        private set

    private val lock = Any()
    private val net = ArrayList<NetEntry>()
    private val console = ArrayList<ConsoleEntry>()
    private val ids = AtomicLong()
    @Volatile private var bumpPending = false

    fun network(): List<NetEntry> = synchronized(lock) { net.toList() }
    fun console(): List<ConsoleEntry> = synchronized(lock) { console.toList() }

    fun logRequest(r: WebResourceRequest, pageHost: String?, blocked: Boolean) {
        if (!recording) return
        if (r.isForMainFrame && !preserve) synchronized(lock) { net.clear(); console.clear() }
        val url = r.url.toString()
        val host = r.url.host
        val third = pageHost != null && host != null && UrlUtils.baseDomain(host) != UrlUtils.baseDomain(pageHost)
        val e = NetEntry(
            ids.incrementAndGet(), System.currentTimeMillis(), r.method ?: "GET", url,
            if (r.isForMainFrame) "document" else displayType(r), r.isForMainFrame, third, blocked,
            r.requestHeaders?.toMap() ?: emptyMap(),
        )
        synchronized(lock) {
            net.add(e)
            if (net.size > MAX_NET) net.subList(0, net.size - MAX_NET).clear()
        }
        bump()
    }

    fun markStatus(url: String, status: Int, error: String? = null) {
        if (!recording) return
        synchronized(lock) {
            net.lastOrNull { it.url == url && it.status == 0 && it.error == null }?.let { it.status = status; it.error = error }
        }
        bump()
    }

    fun logConsole(m: ConsoleMessage) {
        if (!recording) return
        val level = when (m.messageLevel()) {
            ConsoleMessage.MessageLevel.ERROR -> ConsoleLevel.ERROR
            ConsoleMessage.MessageLevel.WARNING -> ConsoleLevel.WARN
            ConsoleMessage.MessageLevel.TIP -> ConsoleLevel.INFO
            ConsoleMessage.MessageLevel.DEBUG -> ConsoleLevel.DEBUG
            else -> ConsoleLevel.LOG
        }
        addConsole(level, m.message() ?: "", m.sourceId(), m.lineNumber())
    }

    fun addConsole(level: ConsoleLevel, message: String, source: String? = null, line: Int = 0) {
        val e = ConsoleEntry(ids.incrementAndGet(), System.currentTimeMillis(), level, message.take(MAX_MSG), source, line)
        synchronized(lock) {
            console.add(e)
            if (console.size > MAX_CONSOLE) console.subList(0, console.size - MAX_CONSOLE).clear()
        }
        bump()
    }

    fun clear() {
        synchronized(lock) { net.clear(); console.clear() }
        bump()
    }

    private fun bump() {
        if (bumpPending) return
        bumpPending = true
        main.postDelayed({ bumpPending = false; version++ }, 150)
    }

    companion object {
        private const val MAX_NET = 1500
        private const val MAX_CONSOLE = 1000
        private const val MAX_MSG = 20_000
        private val main = Handler(Looper.getMainLooper())

        private val IMG = listOf(".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif", ".ico", ".bmp")
        private val FONT = listOf(".woff", ".woff2", ".ttf", ".otf", ".eot")
        private val MEDIA = listOf(".mp4", ".webm", ".mp3", ".m4a", ".ogg", ".m3u8", ".mpd", ".ts", ".m4s")

        /** Tipo legible para el panel de red (aproximado: WebView no expone el tipo real). */
        fun displayType(r: WebResourceRequest): String {
            val accept = (r.requestHeaders?.get("Accept") ?: r.requestHeaders?.get("accept") ?: "").lowercase()
            val path = r.url.path?.lowercase() ?: ""
            return when {
                accept.startsWith("text/html") -> "frame"
                accept.startsWith("text/css") || path.endsWith(".css") -> "css"
                accept.startsWith("image/") || IMG.any { path.endsWith(it) } -> "img"
                path.endsWith(".js") || path.endsWith(".mjs") -> "js"
                FONT.any { path.endsWith(it) } -> "font"
                MEDIA.any { path.endsWith(it) } -> "media"
                path.endsWith(".json") || accept.contains("json") || accept.contains("xml") -> "fetch"
                accept == "*/*" || accept.isEmpty() -> "fetch"
                else -> "otro"
            }
        }
    }
}
