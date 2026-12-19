package dev.nerdx.kapsula.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import dev.nerdx.kapsula.ui.screens.BrowserScreen
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

@Composable
fun KapsulaRoot(vm: BrowserViewModel) {
    Box(Modifier.fillMaxSize().background(K.Bg)) {
        // El navegador siempre está compuesto para no desmontar el WebView visible.
        BrowserScreen(vm)
        if (vm.screen != Screen.Browser) {
            BackHandler { vm.screen = Screen.Browser }
            Box(Modifier.fillMaxSize().background(K.Bg)) {
                SecondaryScreen(vm)
            }
        }
        vm.fire?.let { req -> dev.nerdx.kapsula.ui.components.FireOverlay(req) { if (vm.fire === req) vm.fire = null } }
    }
    if (vm.showMultiProfileWarning) {
        AlertDialog(
            onDismissRequest = { vm.dismissMultiProfileWarning() },
            title = { Text("Contenedores no disponibles", fontFamily = Mono) },
            text = {
                Text(
                    "La versión de Android System WebView de este dispositivo no soporta perfiles múltiples. " +
                        "Kapsula funciona como navegador normal, sin contenedores ni pestañas privadas aisladas. " +
                        "Actualiza Android System WebView desde la tienda para activarlos."
                )
            },
            confirmButton = { TextButton(onClick = { vm.dismissMultiProfileWarning() }) { Text("Entendido") } },
            containerColor = K.SurfaceHigh,
        )
    }
}

@Composable
private fun SecondaryScreen(vm: BrowserViewModel) {
    val back = { vm.screen = Screen.Browser }
    when (vm.screen) {
        Screen.Browser -> Unit
        Screen.Containers -> dev.nerdx.kapsula.ui.screens.ContainersScreen(vm, back)
        Screen.Rules -> dev.nerdx.kapsula.ui.screens.RulesScreen(vm, back)
        Screen.Bookmarks -> dev.nerdx.kapsula.ui.screens.BookmarksScreen(vm, back)
        Screen.History -> dev.nerdx.kapsula.ui.screens.HistoryScreen(vm, back)
        Screen.Downloads -> dev.nerdx.kapsula.ui.screens.DownloadsScreen(vm, back)
        Screen.Settings -> dev.nerdx.kapsula.ui.screens.SettingsScreen(vm, back)
        Screen.FilterLists -> dev.nerdx.kapsula.ui.screens.FilterListsScreen(vm) { vm.screen = Screen.Settings }
        Screen.ShieldSites -> dev.nerdx.kapsula.ui.screens.ShieldSitesScreen(vm) { vm.screen = Screen.Settings }
        Screen.Scripts -> dev.nerdx.kapsula.ui.screens.ScriptsScreen(vm, back)
        Screen.Search -> dev.nerdx.kapsula.ui.screens.SearchScreen(vm, back)
    }
}
