package dev.nerdx.kapsula

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.webkit.WebChromeClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.getValue
import androidx.compose.runtime.collectAsState
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.snapshotFlow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.KapsulaRoot
import dev.nerdx.kapsula.ui.theme.KapsulaTheme
import dev.nerdx.kapsula.web.BrowserEvent
import dev.nerdx.kapsula.web.FileChooserRequest
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val graph get() = (application as KapsulaApp).graph

    private val vm: BrowserViewModel by viewModels {
        viewModelFactory { initializer { BrowserViewModel(graph) } }
    }

    private var pendingChooser: FileChooserRequest? = null

    private val fileLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val req = pendingChooser ?: return@registerForActivityResult
        pendingChooser = null
        req.callback.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data))
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        graph.tabs.attach(this)
        if (savedInstanceState == null) vm.handleIntent(intent)

        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                launch { graph.tabs.events.collect { handleEvent(it) } }
                launch { snapshotFlow { vm.toastMessage }.filterNotNull().collect { toast(it); vm.toastMessage = null } }
                launch { snapshotFlow { graph.tabs.fileChooser }.filterNotNull().collect { launchChooser(it) } }
            }
        }

        setContent {
            val settings by vm.settings.collectAsState()
            KapsulaTheme(theme = settings.theme, onDarkChanged = { dark -> applySystemBars(dark) }) {
                KapsulaRoot(vm)
            }
        }
    }

    private var barsDark: Boolean? = null

    /** Iconos de la barra de estado y de navegación claros u oscuros según el tema de Kapsula. */
    private fun applySystemBars(dark: Boolean) {
        if (barsDark == dark) return
        barsDark = dark
        val style = if (dark) androidx.activity.SystemBarStyle.dark(android.graphics.Color.TRANSPARENT)
        else androidx.activity.SystemBarStyle.light(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT)
        enableEdgeToEdge(statusBarStyle = style, navigationBarStyle = style)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        vm.handleIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        graph.tabs.attach(this)
        graph.tabs.onForeground()
    }

    override fun onStop() {
        graph.tabs.onBackground()
        super.onStop()
    }

    override fun onDestroy() {
        graph.tabs.detach(this)
        super.onDestroy()
    }

    private fun launchChooser(req: FileChooserRequest) {
        graph.tabs.fileChooser = null
        pendingChooser = req
        try {
            fileLauncher.launch(req.params.createIntent())
        } catch (e: ActivityNotFoundException) {
            pendingChooser = null
            req.callback.onReceiveValue(null)
            toast("No hay una app para elegir archivos")
        }
    }

    private fun handleEvent(event: BrowserEvent) {
        when (event) {
            is BrowserEvent.Toast -> toast(event.message)
            is BrowserEvent.External -> {
                try {
                    startActivity(event.intent)
                } catch (e: ActivityNotFoundException) {
                    val fallback = event.fallbackUrl
                    val tab = graph.tabs.tabs.firstOrNull { it.id == event.tabId }
                    if (fallback != null && tab != null && (fallback.startsWith("https://") || fallback.startsWith("http://"))) {
                        graph.tabs.load(tab, fallback)
                    } else {
                        toast("No hay ninguna app para abrir este enlace")
                    }
                } catch (e: SecurityException) {
                    toast("No se pudo abrir el enlace")
                }
            }
        }
    }

    private fun toast(msg: String) = Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
}
