package dev.nerdx.kapsula.adblock

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import dev.nerdx.kapsula.data.SettingsStore
import dev.nerdx.kapsula.web.BrowserTab
import dev.nerdx.kapsula.web.RequestFilter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.ByteArrayInputStream

/** Bloqueador de anuncios y rastreadores para shouldInterceptRequest. */
class AdBlocker(
    private val context: Context,
    private val settings: SettingsStore,
    scope: CoroutineScope,
) : RequestFilter {
    @Volatile private var blocker: SimpleBlocker = SimpleBlocker.EMPTY
    @Volatile private var enabled = true
    private val main = Handler(Looper.getMainLooper())

    init {
        scope.launch { settings.settings.collect { enabled = it.adBlockEnabled } }
        scope.launch {
            blocker = withContext(Dispatchers.IO) { load() }
            Log.i(TAG, "Reglas cargadas: ${blocker.size}")
        }
    }

    private fun load(): SimpleBlocker = try {
        val lines = BUNDLED.asSequence().flatMap { name ->
            context.assets.open("filters/$name").bufferedReader().readLines().asSequence()
        }
        SimpleBlocker.parse(lines)
    } catch (e: Exception) {
        Log.e(TAG, "No se pudieron cargar las listas", e)
        SimpleBlocker.EMPTY
    }

    override fun intercept(tab: BrowserTab, request: WebResourceRequest): WebResourceResponse? {
        if (!enabled) return null
        val host = request.url.host ?: return null
        if (!blocker.shouldBlock(host, tab.pageHost)) return null
        main.post { tab.blockedCount++ }
        return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
    }

    companion object {
        private const val TAG = "AdBlocker"
        val BUNDLED = listOf("easylist.txt", "easyprivacy.txt")
    }
}
