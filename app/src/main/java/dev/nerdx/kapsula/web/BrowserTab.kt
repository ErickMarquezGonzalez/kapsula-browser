package dev.nerdx.kapsula.web

import android.os.Bundle
import android.webkit.WebView
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/** Estado observable de una pestaña. Su WebView puede no existir (pestaña suspendida). */
class BrowserTab(
    val id: String,
    containerId: String?,
    val isPrivate: Boolean,
    url: String = "",
    title: String = "",
) {
    /** null = "Sin contenedor". Ignorado en pestañas privadas. */
    var containerId by mutableStateOf(containerId)
    var url by mutableStateOf(url)
    var title by mutableStateOf(title)
    var progress by mutableIntStateOf(100)
    var loading by mutableStateOf(false)
    var canGoBack by mutableStateOf(false)
    var canGoForward by mutableStateOf(false)
    var blockedCount by mutableIntStateOf(0)
    var desktopMode by mutableStateOf(false)
    var findQuery by mutableStateOf<String?>(null)
    var findCurrent by mutableIntStateOf(0)
    var findTotal by mutableIntStateOf(0)
    var webView by mutableStateOf<WebView?>(null)

    /** Estado guardado al suspender el WebView para recrearlo al volver a la pestaña. */
    var savedState: Bundle? = null
    var lastActive: Long = 0L

    /** Host de la página principal; se lee desde el hilo de red del bloqueador. */
    @Volatile var pageHost: String? = null
    @Volatile var pageUrl: String? = null

    /** Datos cosméticos del bloqueador para la página actual. */
    @Volatile var cosmeticExceptions: Array<String> = emptyArray()
    @Volatile var genericHide: Boolean = false

    /** Ventana emergente aún sin decidir (no está en la barra hasta que se acepta). */
    var popup: PopupInfo? = null

    /** Registro de red y consola para las herramientas de desarrollador. */
    val dev = DevLog()

    /** Scripts de usuario que corrieron en la página actual y los comandos que registraron. */
    val scriptsRan = mutableStateListOf<String>()
    val scriptCommands = mutableStateListOf<ScriptCommand>()

    /** Espacio al que pertenece la pestaña. */
    var spaceId by mutableStateOf<String?>(null)

    /** Nombre del perfil de WebView que usa esta pestaña. */
    var profileName: String = ""

    val isBlank: Boolean get() = url.isBlank()
    val isSuspended: Boolean get() = webView == null && !isBlank
}

/** Comando que un script registró con kapsula.menu(); [run] lo ejecuta en la página. */
class ScriptCommand(val scriptName: String, val name: String, val run: () -> Unit)

/** Contexto de una ventana abierta por una página (window.open / target=_blank). */
data class PopupInfo(val openerId: String, val openerUrl: String?, val anchorHost: String?)

/** Ventana emergente bloqueada que el usuario puede abrir igualmente. */
data class BlockedPopup(val openerTabId: String, val url: String, val openerSite: String)
