package dev.nerdx.kapsula.ui.screens

import android.content.ClipData
import android.content.Intent
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.TextFieldState
import androidx.compose.foundation.text.input.clearText
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.FindInPage
import androidx.compose.material.icons.filled.DesktopWindows
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Checkbox
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.rememberSwipeToDismissBoxState
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Inventory2
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Public
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.automirrored.filled.Rule
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.DataObject
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Edit
import androidx.compose.runtime.DisposableEffect
import dev.nerdx.kapsula.ui.components.DevToolsPanel
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.ClipEntry
import androidx.compose.ui.platform.LocalClipboard
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.Screen
import dev.nerdx.kapsula.ui.Suggestion
import dev.nerdx.kapsula.ui.components.ContainerBadge
import dev.nerdx.kapsula.ui.components.ContainerChip
import dev.nerdx.kapsula.ui.components.ContainerPickerSheet
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.ui.components.PickerChoice
import dev.nerdx.kapsula.ui.components.ShieldButton
import dev.nerdx.kapsula.ui.components.FireButton
import dev.nerdx.kapsula.ui.components.FireSheet
import dev.nerdx.kapsula.ui.components.ShieldPanel
import dev.nerdx.kapsula.ui.components.ShieldState
import dev.nerdx.kapsula.data.repo.ShieldRepository
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import dev.nerdx.kapsula.util.UrlUtils
import dev.nerdx.kapsula.web.BrowserTab
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import androidx.compose.runtime.snapshotFlow
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope

private sealed interface Picker {
    data object NewTab : Picker
    data object Reopen : Picker
    data object AssignRule : Picker
    data class Link(val url: String) : Picker
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BrowserScreen(vm: BrowserViewModel) {
    val tm = vm.tabs
    val tab = tm.selected
    val containers by vm.containers.collectAsStateWithLifecycle()
    val containerMap = remember(containers) { containers.associateBy { it.id } }
    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val context = LocalContext.current
    val clipboard = LocalClipboard.current
    val scope = rememberCoroutineScope()

    var addressFocused by remember { mutableStateOf(false) }
    val address = rememberTextFieldState()
    var picker by remember { mutableStateOf<Picker?>(null) }
    var showMenu by remember { mutableStateOf(false) }
    var showOverview by remember { mutableStateOf(false) }
    var devTools by remember { mutableStateOf(false) }
    val suggestions = remember { mutableStateListOf<Suggestion>() }

    val look = ContainerVisuals.look(tab?.containerId, tab?.isPrivate == true, containerMap)

    LaunchedEffect(addressFocused, tab?.id) {
        if (addressFocused) {
            val url = tab?.url.orEmpty()
            address.edit { replace(0, length, url); selection = TextRange(0, url.length) }
        }
    }
    LaunchedEffect(addressFocused) {
        if (!addressFocused) { suggestions.clear(); return@LaunchedEffect }
        snapshotFlow { address.text.toString() }.collectLatest { text ->
            delay(120)
            val list = if (text == tab?.url) emptyList() else vm.suggest(text)
            suggestions.clear(); suggestions.addAll(list)
        }
    }

    fun submit(text: String) {
        focusManager.clearFocus(); keyboard?.hide()
        tm.submit(text)
    }

    BackHandler(enabled = addressFocused) { focusManager.clearFocus() }
    BackHandler(enabled = !addressFocused && (tm.customView != null || tab?.canGoBack == true)) { tm.goBack() }
    BackHandler(enabled = !addressFocused && tm.customView == null && tab?.canGoBack != true && tab != null && !tab.isBlank) {
        // Sin historial atrás: si la pestaña fue abierta desde otra, ciérrala; si no, vuelve al inicio.
        if (tm.visibleTabs.size > 1) tab?.let { tm.close(it.id) } else tm.goHome()
    }

    Box(Modifier.fillMaxSize().background(K.Frame)) {
        Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
            // ------------------------------------------------ barra superior
            Row(
                Modifier.fillMaxWidth().background(K.Frame).padding(horizontal = 8.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.clip(RoundedCornerShape(50)).clickable { picker = Picker.Reopen }.padding(4.dp)) {
                    ContainerBadge(look, size = 30.dp)
                }
                Spacer(Modifier.width(6.dp))
                AddressField(
                    value = address,
                    focused = addressFocused,
                    tab = tab,
                    accent = look.color,
                    onFocus = { addressFocused = it },
                    onSubmit = { submit(address.text.toString()) },
                    modifier = Modifier.weight(1f),
                )
                if (addressFocused) {
                    IconButton(onClick = { address.clearText() }) { Icon(Icons.Filled.Close, "Borrar", tint = K.TextDim) }
                } else {
                    TopBarExtras(vm, tab)
                    IconButton(onClick = { tm.reload() }) {
                        Icon(if (tab?.loading == true) Icons.Filled.Close else Icons.Filled.Refresh, "Recargar", tint = K.Text)
                    }
                }
            }
            // ------------------------------------------------ progreso
            Box(Modifier.fillMaxWidth().height(2.dp).background(if (tab != null && (tab.isPrivate || tab.containerId != null)) look.color.copy(alpha = 0.6f) else K.Line)) {
                if (tab != null && tab.loading && tab.progress < 100) {
                    Box(Modifier.fillMaxWidth(tab.progress / 100f).height(2.dp).background(K.Accent))
                }
            }
            if (addressFocused && tab != null && tab.url.startsWith("http")) {
                AddressActions(
                    url = tab.url,
                    onCopy = {
                        scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("url", tab.url))) }
                        vm.toast("Dirección copiada")
                    },
                    onShare = {
                        focusManager.clearFocus()
                        context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, tab.url), null))
                    },
                    onEdit = { address.edit { selection = TextRange(length) } },
                    onPasteGo = {
                        scope.launch {
                            val text = clipboard.getClipEntry()?.clipData?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(context)?.toString()?.trim()
                            if (text.isNullOrEmpty()) vm.toast("El portapapeles está vacío") else submit(text)
                        }
                    },
                )
            }
            if (tab != null && tab.findQuery != null) FindBar(vm, tab)
            // ------------------------------------------------ contenido
            Box(Modifier.weight(1f).fillMaxWidth()) {
                val wv = tab?.webView
                if (tab == null || wv == null) {
                    StartPage(vm, tab, look, containers, onOpen = { submit(it) }, onPickContainer = { picker = Picker.NewTab })
                } else {
                    WebViewHost(wv, Modifier.fillMaxSize())
                }
                if (addressFocused) {
                    SuggestionPanel(address.text.toString(), suggestions, onPick = { submit(it) })
                }
            }
            if (devTools && tab != null && !addressFocused) {
                DisposableEffect(tab.id) {
                    tm.setDevRecording(tab, true)
                    onDispose { tm.setDevRecording(tab, false) }
                }
                DevToolsPanel(
                    tm = tm, tab = tab,
                    containerLabel = if (tab.isPrivate) "Privada" else containerMap[tab.containerId]?.name ?: "Sin contenedor",
                    onOpenUrl = { tm.openTab(it, tab.containerId, private = tab.isPrivate, applyRules = false, after = tab) },
                    onClose = { devTools = false },
                )
            }
            tm.blockedPopup?.let { bp -> BlockedPopupBar(vm, bp) }
            if (!addressFocused) {
                TabStrip(
                    tabs = tm.visibleTabs,
                    selectedId = tm.selectedId,
                    containerMap = containerMap,
                    onSelect = { tm.select(it) },
                    onClose = { tm.close(it) },
                    onNew = { picker = Picker.NewTab },
                )
                BottomBar(
                    canBack = tab?.canGoBack == true || tm.customView != null,
                    canForward = tab?.canGoForward == true,
                    tabCount = tm.visibleTabs.size,
                    onBack = { tm.goBack() },
                    onForward = { tm.goForward() },
                    onHome = { tm.goHome() },
                    onTabs = { showOverview = true },
                    onMenu = { showMenu = true },
                    menu = {
                        BrowserMenu(
                            vm = vm, tab = tab, expanded = showMenu, onDismiss = { showMenu = false },
                            onNewTabIn = { picker = Picker.NewTab },
                            onReopen = { picker = Picker.Reopen },
                            onAssign = { picker = Picker.AssignRule },
                            onDevTools = { devTools = !devTools },
                        )
                    },
                )
            }
        }

        // ------------------------------------------------ pantalla completa (video)
        tm.customView?.let { view ->
            AndroidView(
                factory = { ctx -> FrameLayout(ctx).apply { setBackgroundColor(android.graphics.Color.BLACK) } },
                update = { frame ->
                    if (frame.childCount == 0 || frame.getChildAt(0) !== view) {
                        frame.removeAllViews()
                        (view.parent as? ViewGroup)?.removeView(view)
                        frame.addView(view, FrameLayout.LayoutParams(-1, -1))
                    }
                },
                onRelease = { it.removeAllViews() },
                modifier = Modifier.fillMaxSize(),
            )
        }
        BrowserOverlays(vm)
    }

    // ------------------------------------------------ hojas y diálogos
    when (val p = picker) {
        null -> Unit
        Picker.NewTab -> ContainerPickerSheet(
            title = "Nueva pestaña en…",
            containers = containers,
            containersSupported = tm.containersSupported,
            onPick = { choice ->
                picker = null
                when (choice) {
                    is PickerChoice.Container -> tm.openTab(containerId = choice.id)
                    PickerChoice.Private -> tm.openTab(private = true)
                    PickerChoice.Temporary -> vm.openTemporary()
                }
            },
            onManage = { picker = null; vm.screen = Screen.Containers },
            onDismiss = { picker = null },
        )
        Picker.Reopen -> if (tab != null) ContainerPickerSheet(
            title = if (tab.isBlank) "Cambiar contenedor de esta pestaña" else "Reabrir en otro contenedor",
            subtitle = tab.url.takeIf { it.isNotBlank() },
            containers = containers,
            containersSupported = tm.containersSupported,
            onPick = { choice ->
                picker = null
                when (choice) {
                    is PickerChoice.Container -> tm.reopenIn(tab, choice.id)
                    PickerChoice.Private -> tm.reopenIn(tab, null, private = true)
                    PickerChoice.Temporary -> vm.openTemporary(tab.url.takeIf { !tab.isBlank }.orEmpty(), tab)
                }
            },
            onManage = { picker = null; vm.screen = Screen.Containers },
            onDismiss = { picker = null },
        ) else picker = null
        Picker.AssignRule -> if (tab != null && !tab.isBlank) ContainerPickerSheet(
            title = "Abrir siempre ${UrlUtils.displayHost(tab.url)} en…",
            containers = containers,
            containersSupported = tm.containersSupported,
            showNoContainer = false,
            showPrivate = false,
            onPick = { choice ->
                picker = null
                if (choice is PickerChoice.Container && choice.id != null) vm.assignSiteToContainer(tab, choice.id)
            },
            onManage = { picker = null; vm.screen = Screen.Rules },
            onDismiss = { picker = null },
        ) else picker = null
        is Picker.Link -> ContainerPickerSheet(
            title = "Abrir enlace en…",
            subtitle = p.url,
            containers = containers,
            containersSupported = tm.containersSupported,
            onPick = { choice ->
                picker = null
                when (choice) {
                    is PickerChoice.Container -> tm.openTab(p.url, choice.id, applyRules = false, after = tab)
                    PickerChoice.Private -> tm.openTab(p.url, private = true, after = tab)
                    PickerChoice.Temporary -> vm.openTemporary(p.url, tab)
                }
            },
            onDismiss = { picker = null },
        )
    }

    if (showOverview) {
        TabsOverview(
            tabs = tm.visibleTabs, selectedId = tm.selectedId, containerMap = containerMap,
            header = { SpacesRow(vm) },
            onSearch = { showOverview = false; vm.screen = Screen.Search },
            onSelect = { tm.select(it); showOverview = false },
            onClose = { tm.close(it) },
            onCloseAll = { tm.closeAll(); showOverview = false },
            onNew = { showOverview = false; picker = Picker.NewTab },
            onDismiss = { showOverview = false },
        )
    }

    tm.appLinkPrompt?.let { p ->
        AppLinkSheet(
            prompt = p,
            onApp = { pkg ->
                tm.appLinkPrompt = null
                if (!tm.appLinks.openInApp(context, p.url, pkg)) vm.toast("No se pudo abrir la app")
            },
            onKopia = {
                tm.appLinkPrompt = null
                val pkg = p.apps.singleOrNull()?.packageName
                if (!tm.appLinks.openInKopia(context, p.url, pkg)) vm.toast("No se pudo abrir Kopia (requiere la versión 0.4.2 o posterior)")
            },
            onBrowser = { never -> tm.continueAppLinkInBrowser(p, never) },
            onDismiss = { tm.appLinkPrompt = null },
        )
    }

    tm.linkMenu?.let { req ->
        val source = tm.tabs.firstOrNull { it.id == req.tabId }
        LinkMenuSheet(
            linkUrl = req.linkUrl, imageUrl = req.imageUrl,
            onDismiss = { tm.linkMenu = null },
            onOpenNew = { url -> tm.linkMenu = null; tm.openTab(url, source?.containerId, private = source?.isPrivate == true, after = source) },
            onOpenBackground = { url -> tm.linkMenu = null; tm.openTab(url, source?.containerId, private = source?.isPrivate == true, select = false, after = source) },
            onOpenInContainer = { url -> tm.linkMenu = null; picker = Picker.Link(url) },
            containersSupported = tm.containersSupported,
            onCopy = { url ->
                tm.linkMenu = null
                scope.launch { clipboard.setClipEntry(ClipEntry(ClipData.newPlainText("url", url))) }
                vm.toast("Enlace copiado")
            },
            onShare = { url ->
                tm.linkMenu = null
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url), null))
            },
            onDownload = { url -> tm.linkMenu = null; source?.let { tm.download(it, url) } },
            kopiaInstalled = remember(req) { tm.appLinks.kopiaInstalled() },
            onOpenInKopia = { url ->
                tm.linkMenu = null
                if (!tm.appLinks.openInKopia(context, url, null)) vm.toast("No se pudo abrir Kopia (requiere la versión 0.4.2 o posterior)")
            },
        )
    }
}

/** Huecos para elementos que agregan fases posteriores (escudo, botón de limpiar). */
@Composable
fun TopBarExtras(vm: BrowserViewModel, tab: BrowserTab?) {
    ShieldControl(vm, tab)
    FireControl(vm, tab)
}

@Composable
private fun BlockedPopupBar(vm: BrowserViewModel, popup: dev.nerdx.kapsula.web.BlockedPopup) {
    val tm = vm.tabs
    LaunchedEffect(popup) { delay(12_000); if (tm.blockedPopup == popup) tm.blockedPopup = null }
    Column(
        Modifier
            .fillMaxWidth()
            .background(K.SurfaceHigh)
            .border(1.dp, K.Amber.copy(alpha = 0.5f))
            .padding(start = 14.dp, top = 8.dp, end = 4.dp, bottom = 2.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(Icons.Filled.Block, null, tint = K.Amber, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text("Ventana emergente bloqueada", color = K.Amber, fontFamily = Mono, fontSize = 13.sp)
                Text(UrlUtils.displayHost(popup.url), color = K.TextDim, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            IconButton(onClick = { tm.blockedPopup = null }) { Icon(Icons.Filled.Close, "Cerrar", tint = K.TextDim) }
        }
        Row {
            TextButton(onClick = { tm.openBlockedPopup(popup) }) { Text("Abrir", color = K.Text) }
            if (popup.openerSite.isNotEmpty()) {
                TextButton(onClick = { tm.blockedPopup = null; vm.allowPopups(popup.openerSite) }) {
                    Text("Permitir en ${popup.openerSite}", color = K.Cyan, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
private fun FireControl(vm: BrowserViewModel, tab: BrowserTab?) {
    val containers by vm.containers.collectAsStateWithLifecycle()
    var open by remember { mutableStateOf(false) }
    FireButton { open = true }
    if (open && tab != null) {
        val look = ContainerVisuals.look(tab.containerId, tab.isPrivate, containers.associateBy { it.id })
        FireSheet(
            look = look,
            isPrivate = tab.isPrivate,
            site = tab.url.takeIf { it.startsWith("http") }?.let { UrlUtils.displayHost(it) },
            onClearContainer = { h -> open = false; vm.fireContainer(tab.containerId, tab.isPrivate, h) },
            onClearSite = { h -> open = false; vm.fireSite(tab, h) },
            onDismiss = { open = false },
        )
    }
}

@Composable
private fun ShieldControl(vm: BrowserViewModel, tab: BrowserTab?) {
    val settings by vm.settings.collectAsStateWithLifecycle()
    val exemptions by vm.graph.shields.exemptions.collectAsStateWithLifecycle(initialValue = emptyList())
    var panel by remember { mutableStateOf(false) }
    val host = tab?.url?.takeIf { it.startsWith("http") }?.let { UrlUtils.host(it) }
    if (tab == null || host == null) return
    val key = ShieldRepository.siteKey(host)
    val state = when {
        !settings.adBlockEnabled -> ShieldState.OffGlobal
        exemptions.any { it.domain == key } -> ShieldState.OffForSite
        else -> ShieldState.On
    }
    ShieldButton(state, tab.blockedCount) { panel = true }
    if (panel) {
        ShieldPanel(
            site = key,
            state = state,
            blockedCount = tab.blockedCount,
            onToggleSite = { on -> vm.setSiteBlocking(tab, host, on) },
            onOpenSettings = { panel = false; vm.screen = Screen.Settings },
            onDismiss = { panel = false },
        )
    }
}

/** Capas superpuestas que agregan fases posteriores. */
@Composable
fun BrowserOverlays(vm: BrowserViewModel) {
}

@Composable
private fun FindBar(vm: BrowserViewModel, tab: BrowserTab) {
    val tm = vm.tabs
    val state = rememberTextFieldState(tab.findQuery.orEmpty())
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) { focus.requestFocus() }
    LaunchedEffect(state) { snapshotFlow { state.text.toString() }.collectLatest { tm.find(tab, it) } }
    Row(
        Modifier.fillMaxWidth().background(K.Surface).padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.FindInPage, null, tint = K.Cyan, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(8.dp))
        BasicTextField(
            state = state,
            lineLimits = TextFieldLineLimits.SingleLine,
            textStyle = TextStyle(color = K.Text, fontSize = 15.sp),
            cursorBrush = SolidColor(K.Cyan),
            onKeyboardAction = { tm.findNext(tab, true) },
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            modifier = Modifier.weight(1f).focusRequester(focus),
        )
        Text(
            if (tab.findTotal == 0) "0/0" else "${tab.findCurrent}/${tab.findTotal}",
            color = K.TextDim, fontFamily = Mono, fontSize = 12.sp,
        )
        IconButton(onClick = { tm.findNext(tab, false) }) { Icon(Icons.Filled.KeyboardArrowUp, "Anterior", tint = K.Text) }
        IconButton(onClick = { tm.findNext(tab, true) }) { Icon(Icons.Filled.KeyboardArrowDown, "Siguiente", tint = K.Text) }
        IconButton(onClick = { tm.closeFind(tab) }) { Icon(Icons.Filled.Close, "Cerrar", tint = K.TextDim) }
    }
}

@Composable
private fun AddressField(
    value: TextFieldState,
    focused: Boolean,
    tab: BrowserTab?,
    accent: Color,
    onFocus: (Boolean) -> Unit,
    onSubmit: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val focusRequester = remember { FocusRequester() }
    Box(
        modifier
            .height(40.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (focused) K.Surface else K.Field.let { if (K.dark) it else K.Surface })
            .border(if (focused) 2.dp else 0.dp, if (focused) K.Accent else Color.Transparent, RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        BasicTextField(
            state = value,
            lineLimits = TextFieldLineLimits.SingleLine,
            textStyle = TextStyle(color = K.Text, fontSize = 15.sp),
            cursorBrush = SolidColor(accent),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go, autoCorrectEnabled = false),
            onKeyboardAction = { onSubmit() },
            modifier = Modifier.fillMaxWidth().focusRequester(focusRequester).onFocusChanged { onFocus(it.isFocused) },
            decorator = { inner ->
                // El campo real siempre ocupa el mismo lugar (no se recrea al enfocar), así la
                // selección, los controladores y el menú de copiar/pegar funcionan con normalidad.
                Box(contentAlignment = Alignment.CenterStart) {
                    Box(Modifier.fillMaxWidth().alpha(if (focused) 1f else 0f)) { inner() }
                    if (!focused) Row(verticalAlignment = Alignment.CenterVertically) {
                        val url = tab?.url.orEmpty()
                        if (url.startsWith("https://")) {
                            Icon(Icons.Filled.Lock, "Segura", tint = K.TextDim, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(6.dp))
                        } else if (url.isNotEmpty()) {
                            Icon(Icons.Filled.Public, null, tint = K.Amber, modifier = Modifier.size(14.dp))
                            Spacer(Modifier.width(6.dp))
                        }
                        Text(
                            if (url.isEmpty()) "Buscar o escribir dirección" else UrlUtils.displayHost(url),
                            color = if (url.isEmpty()) K.TextDim else K.Text,
                            fontFamily = Mono, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            },
        )
    }
}

@Composable
private fun AddressActions(url: String, onCopy: () -> Unit, onShare: () -> Unit, onEdit: () -> Unit, onPasteGo: () -> Unit) {
    Column(Modifier.fillMaxWidth().background(K.Surface).padding(horizontal = 12.dp, vertical = 6.dp)) {
        Text(url, color = K.TextDim, fontFamily = Mono, fontSize = 11.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = onCopy) { Icon(Icons.Filled.ContentCopy, null, tint = K.TextDim, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text("Copiar", color = K.Text, fontSize = 13.sp) }
            TextButton(onClick = onShare) { Icon(Icons.Filled.Share, null, tint = K.TextDim, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text("Compartir", color = K.Text, fontSize = 13.sp) }
            TextButton(onClick = onEdit) { Icon(Icons.Filled.Edit, null, tint = K.TextDim, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text("Editar", color = K.Text, fontSize = 13.sp) }
            TextButton(onClick = onPasteGo) { Icon(Icons.Filled.ContentPaste, null, tint = K.TextDim, modifier = Modifier.size(16.dp)); Spacer(Modifier.width(4.dp)); Text("Pegar e ir", color = K.Text, fontSize = 13.sp) }
        }
    }
}

@Composable
fun WebViewHost(webView: WebView, modifier: Modifier = Modifier) {
    AndroidView(
        factory = { ctx -> FrameLayout(ctx) },
        update = { frame ->
            if (frame.childCount != 1 || frame.getChildAt(0) !== webView) {
                frame.removeAllViews()
                (webView.parent as? ViewGroup)?.removeView(webView)
                frame.addView(webView, FrameLayout.LayoutParams(-1, -1))
            }
        },
        onRelease = { it.removeAllViews() },
        modifier = modifier,
    )
}

@Composable
private fun SuggestionPanel(query: String, items: List<Suggestion>, onPick: (String) -> Unit) {
    LazyColumn(Modifier.fillMaxSize().background(K.Bg)) {
        if (query.isNotBlank()) {
            item {
                SuggestionRow(Icons.Filled.Search, query, "Buscar o ir") { onPick(query) }
            }
        }
        items(items, key = { it.url }) { s ->
            SuggestionRow(
                if (s.fromBookmark) Icons.Filled.Bookmark else Icons.Filled.History,
                s.title.ifBlank { s.url }, s.url,
            ) { onPick(s.url) }
        }
    }
}

@Composable
private fun SuggestionRow(icon: ImageVector, title: String, subtitle: String, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = K.TextDim, modifier = Modifier.size(18.dp))
        Spacer(Modifier.width(14.dp))
        Column {
            Text(title, color = K.Text, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
            Text(subtitle, color = K.TextDim, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 12.sp, fontFamily = Mono)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun TabStrip(
    tabs: List<BrowserTab>,
    selectedId: String?,
    containerMap: Map<String, ContainerEntity>,
    onSelect: (String) -> Unit,
    onClose: (String) -> Unit,
    onNew: () -> Unit,
) {
    val state = rememberLazyListState()
    val selIndex = tabs.indexOfFirst { it.id == selectedId }
    LaunchedEffect(selIndex, tabs.size) { if (selIndex >= 0) state.animateScrollToItem(selIndex) }
    Row(
        Modifier.fillMaxWidth().background(K.Frame).padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LazyRow(
            state = state,
            modifier = Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 6.dp),
        ) {
            items(tabs, key = { it.id }) { t ->
                val look = ContainerVisuals.look(t.containerId, t.isPrivate, containerMap)
                val selected = t.id == selectedId
                Row(
                    Modifier
                        .height(34.dp)
                        .widthIn(max = 168.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (selected) K.Surface else Color.Transparent)
                        .clickable { onSelect(t.id) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.width(3.dp).fillMaxHeightCompat().background(if (t.isPrivate || t.containerId != null) look.color else Color.Transparent))
                    Spacer(Modifier.width(6.dp))
                    Icon(look.icon, null, tint = look.color, modifier = Modifier.size(13.dp))
                    Spacer(Modifier.width(5.dp))
                    Text(
                        tabLabel(t), color = if (selected) K.Text else K.TextDim, fontSize = 12.sp,
                        maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false),
                    )
                    Box(
                        Modifier.size(28.dp).clip(RoundedCornerShape(50)).clickable { onClose(t.id) },
                        contentAlignment = Alignment.Center,
                    ) { Icon(Icons.Filled.Close, "Cerrar", tint = K.TextDim, modifier = Modifier.size(14.dp)) }
                }
            }
        }
        IconButton(onClick = onNew) { Icon(Icons.Filled.Add, "Nueva pestaña", tint = K.Text) }
    }
}

private fun Modifier.fillMaxHeightCompat() = this.then(Modifier.height(34.dp))

fun tabLabel(t: BrowserTab): String = when {
    t.title.isNotBlank() -> t.title
    t.url.isNotBlank() -> UrlUtils.displayHost(t.url)
    else -> "Nueva pestaña"
}

@Composable
private fun BottomBar(
    canBack: Boolean,
    canForward: Boolean,
    tabCount: Int,
    onBack: () -> Unit,
    onForward: () -> Unit,
    onHome: () -> Unit,
    onTabs: () -> Unit,
    onMenu: () -> Unit,
    menu: @Composable () -> Unit,
) {
    Row(
        Modifier.fillMaxWidth().background(K.Frame).padding(horizontal = 4.dp),
        horizontalArrangement = Arrangement.SpaceAround,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack, enabled = canBack) {
            Icon(Icons.AutoMirrored.Filled.ArrowBack, "Atrás", tint = if (canBack) K.Text else K.TextDim.copy(alpha = 0.4f))
        }
        IconButton(onClick = onForward, enabled = canForward) {
            Icon(Icons.AutoMirrored.Filled.ArrowForward, "Adelante", tint = if (canForward) K.Text else K.TextDim.copy(alpha = 0.4f))
        }
        IconButton(onClick = onHome) { Icon(Icons.Filled.Home, "Inicio", tint = K.Text) }
        IconButton(onClick = onTabs) {
            Box(
                Modifier.size(22.dp).border(1.8.dp, K.Text, RoundedCornerShape(5.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Text(if (tabCount > 99) "∞" else "$tabCount", color = K.Text, fontSize = 11.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.Bold)
            }
        }
        Box {
            IconButton(onClick = onMenu) { Icon(Icons.Filled.MoreVert, "Menú", tint = K.Text) }
            menu()
        }
    }
}

@Composable
private fun BrowserMenu(
    vm: BrowserViewModel,
    tab: BrowserTab?,
    expanded: Boolean,
    onDismiss: () -> Unit,
    onNewTabIn: () -> Unit,
    onReopen: () -> Unit,
    onAssign: () -> Unit,
    onDevTools: () -> Unit,
) {
    val context = LocalContext.current
    val tm = vm.tabs
    val hasPage = tab != null && !tab.isBlank
    val bookmarked by (if (hasPage) vm.isBookmarked(tab.url) else kotlinx.coroutines.flow.flowOf(false))
        .collectAsState(initial = false)
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss, containerColor = K.Surface) {
        MenuItem("Nueva pestaña en…", Icons.Filled.Add) { onDismiss(); onNewTabIn() }
        if (tm.containersSupported) {
            MenuItem("Nueva pestaña privada", Icons.Filled.VisibilityOff) { onDismiss(); tm.openTab(private = true) }
        }
        if (hasPage) {
            HorizontalDivider(color = K.Line)
            MenuItem(if (bookmarked) "Quitar de favoritos" else "Añadir a favoritos", if (bookmarked) Icons.Filled.Bookmark else Icons.Filled.BookmarkBorder) {
                onDismiss(); vm.toggleBookmark(tab)
            }
            MenuItem("Buscar en la página", Icons.Filled.FindInPage) { onDismiss(); tm.find(tab, "") }
            DropdownMenuItem(
                text = { Text("Versión de escritorio", color = K.Text) },
                leadingIcon = { Icon(Icons.Filled.DesktopWindows, null, tint = K.Cyan) },
                trailingIcon = { Checkbox(checked = tab.desktopMode, onCheckedChange = null) },
                onClick = { onDismiss(); tm.setDesktopMode(tab, !tab.desktopMode) },
            )
            MenuItem("Compartir", Icons.Filled.Share) {
                onDismiss()
                context.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, tab.url), null))
            }
            MenuItem("Herramientas de desarrollador", Icons.Filled.Code) { onDismiss(); onDevTools() }
            if (tm.containersSupported) {
                MenuItem("Reabrir en otro contenedor", Icons.Filled.SwapHoriz) { onDismiss(); onReopen() }
                MenuItem("Abrir siempre este sitio en…", Icons.AutoMirrored.Filled.Rule) { onDismiss(); onAssign() }
            }
            if (tab.scriptsRan.isNotEmpty() || tab.scriptCommands.isNotEmpty()) {
                HorizontalDivider(color = K.Line)
                Text(
                    "Scripts: " + tab.scriptsRan.joinToString(", ").ifEmpty { "—" },
                    color = K.TextDim, fontSize = 12.sp, maxLines = 2,
                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                )
                tab.scriptCommands.forEach { cmd ->
                    MenuItem(cmd.name, Icons.Filled.Code) { onDismiss(); cmd.run() }
                }
            }
        }
        HorizontalDivider(color = K.Line)
        MenuItem("Favoritos", Icons.Filled.Bookmark) { onDismiss(); vm.screen = Screen.Bookmarks }
        MenuItem("Historial", Icons.Filled.History) { onDismiss(); vm.screen = Screen.History }
        MenuItem("Descargas", Icons.Filled.Download) { onDismiss(); vm.screen = Screen.Downloads }
        MenuItem("Buscar pestañas, favoritos e historial", Icons.Filled.Search) { onDismiss(); vm.screen = Screen.Search }
        MenuItem("Scripts de usuario", Icons.Filled.DataObject) { onDismiss(); vm.screen = Screen.Scripts }
        if (tm.containersSupported) {
            MenuItem("Contenedores", Icons.Filled.Inventory2) { onDismiss(); vm.screen = Screen.Containers }
            MenuItem("Reglas por dominio", Icons.AutoMirrored.Filled.Rule) { onDismiss(); vm.screen = Screen.Rules }
        }
        MenuItem("Ajustes", Icons.Filled.Settings) { onDismiss(); vm.screen = Screen.Settings }
    }
}

@Composable
private fun MenuItem(text: String, icon: ImageVector, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(text, color = K.Text) },
        leadingIcon = { Icon(icon, null, tint = K.Cyan) },
        onClick = onClick,
    )
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun StartPage(
    vm: BrowserViewModel,
    tab: BrowserTab?,
    look: ContainerVisuals.Look,
    containers: List<ContainerEntity>,
    onOpen: (String) -> Unit,
    onPickContainer: () -> Unit,
) {
    val bookmarks by vm.graph.bookmarks.bookmarks.collectAsStateWithLifecycle(initialValue = emptyList())
    Column(
        Modifier.fillMaxSize().background(K.Bg).verticalScroll(rememberScrollState()).padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Spacer(Modifier.height(40.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            androidx.compose.foundation.Image(androidx.compose.ui.res.painterResource(dev.nerdx.kapsula.R.drawable.ic_logo), null, Modifier.size(48.dp))
            Spacer(Modifier.width(12.dp))
            Text("Kapsula", color = K.Text, fontSize = 32.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
        }
        Spacer(Modifier.height(6.dp))
        Text(
            when {
                tab?.isPrivate == true -> "Pestaña privada"
                tab?.containerId != null -> "Esta pestaña está en el contenedor ${look.name}"
                else -> "Esta pestaña no está en ningún contenedor"
            },
            color = K.TextDim, fontSize = 13.sp,
        )
        Spacer(Modifier.height(16.dp))
        Row(
            Modifier.clip(RoundedCornerShape(50)).clickable(enabled = tab != null && vm.tabs.containersSupported) { onPickContainer() },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ContainerChip(look)
        }
        if (tab?.isPrivate == true) {
            Spacer(Modifier.height(16.dp))
            Text(
                "Pestaña privada: no guarda historial y sus cookies se borran al cerrar la última pestaña privada.",
                color = K.Private, fontSize = 13.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center,
            )
        }
        if (bookmarks.isNotEmpty()) {
            Spacer(Modifier.height(32.dp))
            Text("Favoritos", color = K.Text, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(8.dp))
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                bookmarks.take(12).forEach { b ->
                    Column(
                        Modifier
                            .width(96.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(K.Surface)
                            .clickable { onOpen(b.url) }
                            .padding(10.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) {
                        Box(
                            Modifier.size(36.dp).background(K.Accent.copy(alpha = 0.12f), RoundedCornerShape(50)),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(UrlUtils.displayHost(b.url).take(1).uppercase(), color = K.Accent, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
                        }
                        Spacer(Modifier.height(6.dp))
                        Text(b.title, color = K.Text, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
        if (vm.tabs.containersSupported && containers.isNotEmpty()) {
            Spacer(Modifier.height(28.dp))
            Text("Abrir una pestaña en", color = K.Text, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(8.dp))
            val map = containers.associateBy { it.id }
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                containers.forEach { c ->
                    Box(Modifier.clip(RoundedCornerShape(50)).clickable { vm.tabs.openTab(containerId = c.id) }.padding(2.dp)) {
                        ContainerChip(ContainerVisuals.look(c.id, false, map))
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TabsOverview(
    tabs: List<BrowserTab>,
    selectedId: String?,
    containerMap: Map<String, ContainerEntity>,
    header: @Composable () -> Unit,
    onSearch: () -> Unit,
    onSelect: (String) -> Unit,
    onClose: (String) -> Unit,
    onCloseAll: () -> Unit,
    onNew: () -> Unit,
    onDismiss: () -> Unit,
) {
    var confirmCloseAll by remember { mutableStateOf(false) }
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding()) {
            Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Pestañas (${tabs.size})", color = K.Text, fontSize = 18.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold, modifier = Modifier.weight(1f))
                IconButton(onClick = onSearch) { Icon(Icons.Filled.Search, "Buscar", tint = K.Text) }
                TextButton(onClick = { confirmCloseAll = true }) { Text("Cerrar todas", color = K.Red) }
                IconButton(onClick = onNew) { Icon(Icons.Filled.Add, "Nueva", tint = K.Neon) }
            }
            header()
            LazyColumn(Modifier.heightIn(max = 520.dp)) {
                itemsIndexed(tabs, key = { _, t -> t.id }) { _, t ->
                    val look = ContainerVisuals.look(t.containerId, t.isPrivate, containerMap)
                    val selected = t.id == selectedId
                    val dismissState = rememberSwipeToDismissBoxState()
                    LaunchedEffect(dismissState.currentValue) {
                        if (dismissState.currentValue != SwipeToDismissBoxValue.Settled) onClose(t.id)
                    }
                    SwipeToDismissBox(
                        state = dismissState,
                        backgroundContent = {
                            Box(Modifier.fillMaxSize().padding(horizontal = 24.dp), contentAlignment = Alignment.CenterEnd) {
                                Icon(Icons.Filled.Close, null, tint = K.Red)
                            }
                        },
                        modifier = Modifier.animateItem(),
                    ) {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 4.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (selected) K.Accent.copy(alpha = 0.10f) else K.Bg)
                            .border(if (selected) 2.dp else 0.dp, if (selected) K.Accent else Color.Transparent, RoundedCornerShape(8.dp))
                            .clickable { onSelect(t.id) }
                            .padding(start = 0.dp, end = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Box(Modifier.width(4.dp).height(56.dp).background(if (t.isPrivate || t.containerId != null) look.color else Color.Transparent))
                        Spacer(Modifier.width(10.dp))
                        ContainerBadge(look, size = 26.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(tabLabel(t), color = K.Text, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 14.sp)
                            Text(
                                (if (t.url.isBlank()) "" else UrlUtils.displayHost(t.url) + "  ·  ") + look.name +
                                    if (t.isSuspended) "  ·  suspendida" else "",
                                color = K.TextDim, maxLines = 1, overflow = TextOverflow.Ellipsis, fontSize = 11.sp, fontFamily = Mono,
                            )
                        }
                        IconButton(onClick = { onClose(t.id) }) { Icon(Icons.Filled.Close, "Cerrar", tint = K.TextDim) }
                    }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
        }
    }
    if (confirmCloseAll) {
        AlertDialog(
            onDismissRequest = { confirmCloseAll = false },
            title = { Text("¿Cerrar todas las pestañas de este espacio?", fontFamily = Mono) },
            confirmButton = { TextButton(onClick = { confirmCloseAll = false; onCloseAll() }) { Text("Cerrar", color = K.Red) } },
            dismissButton = { TextButton(onClick = { confirmCloseAll = false }) { Text("Cancelar") } },
            containerColor = K.SurfaceHigh,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LinkMenuSheet(
    linkUrl: String?,
    imageUrl: String?,
    containersSupported: Boolean,
    onDismiss: () -> Unit,
    onOpenNew: (String) -> Unit,
    onOpenBackground: (String) -> Unit,
    onOpenInContainer: (String) -> Unit,
    onCopy: (String) -> Unit,
    onShare: (String) -> Unit,
    onDownload: (String) -> Unit,
    kopiaInstalled: Boolean,
    onOpenInKopia: (String) -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text(
                linkUrl ?: imageUrl ?: "", color = K.TextDim, fontFamily = Mono, fontSize = 12.sp, maxLines = 2,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
            if (linkUrl != null) {
                SheetAction("Abrir en pestaña nueva") { onOpenNew(linkUrl) }
                SheetAction("Abrir en segundo plano") { onOpenBackground(linkUrl) }
                if (containersSupported) SheetAction("Abrir en otro contenedor…", K.Cyan) { onOpenInContainer(linkUrl) }
                if (kopiaInstalled && linkUrl.startsWith("http")) SheetAction("Abrir en copia de Kopia", K.Magenta) { onOpenInKopia(linkUrl) }
                SheetAction("Copiar enlace") { onCopy(linkUrl) }
                SheetAction("Compartir enlace") { onShare(linkUrl) }
                SheetAction("Descargar enlace") { onDownload(linkUrl) }
            }
            if (imageUrl != null && (imageUrl.startsWith("http"))) {
                HorizontalDivider(color = K.Line, modifier = Modifier.padding(vertical = 4.dp))
                SheetAction("Abrir imagen en pestaña nueva") { onOpenNew(imageUrl) }
                SheetAction("Descargar imagen") { onDownload(imageUrl) }
                SheetAction("Copiar dirección de la imagen") { onCopy(imageUrl) }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun AppLinkSheet(
    prompt: dev.nerdx.kapsula.web.AppLinkPrompt,
    onApp: (String) -> Unit,
    onKopia: () -> Unit,
    onBrowser: (neverAsk: Boolean) -> Unit,
    onDismiss: () -> Unit,
) {
    var never by remember { mutableStateOf(false) }
    val site = UrlUtils.host(prompt.url)?.let { UrlUtils.baseDomain(it) } ?: ""
    ModalBottomSheet(onDismissRequest = onDismiss, containerColor = K.Surface) {
        Column(Modifier.navigationBarsPadding().padding(bottom = 12.dp)) {
            Text("Este enlace se puede abrir en una app", color = K.Neon, fontFamily = Mono, fontSize = 16.sp, modifier = Modifier.padding(horizontal = 20.dp))
            Text(
                prompt.url, color = K.TextDim, fontFamily = Mono, fontSize = 12.sp, maxLines = 2,
                overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp),
            )
            prompt.apps.forEach { app -> SheetAction("Abrir en ${app.label}") { onApp(app.packageName) } }
            if (prompt.kopia) {
                val label = prompt.apps.singleOrNull()?.let { "Abrir en una copia de ${it.label} (Kopia)" } ?: "Abrir en una copia de Kopia"
                SheetAction(label, K.Magenta) { onKopia() }
            }
            SheetAction("Seguir en Kapsula", K.Cyan) { onBrowser(never) }
            if (site.isNotEmpty()) {
                Row(
                    Modifier.fillMaxWidth().clickable { never = !never }.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(checked = never, onCheckedChange = { never = it })
                    Text("Abrir siempre $site en Kapsula sin preguntar", color = K.TextDim, fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
private fun SheetAction(text: String, color: Color = K.Text, onClick: () -> Unit) {
    Text(
        text, color = color, fontSize = 15.sp,
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 20.dp, vertical = 13.dp),
    )
}
