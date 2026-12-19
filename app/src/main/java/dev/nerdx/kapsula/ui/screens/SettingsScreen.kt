package dev.nerdx.kapsula.ui.screens

import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.provider.Settings as AndroidSettings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.BuildConfigInfo
import dev.nerdx.kapsula.data.SearchEngine
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import kotlinx.coroutines.launch

/** Secciones que agregan fases posteriores (bloqueador). */
@Composable
fun SettingsExtraSections(vm: BrowserViewModel) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val status by vm.graph.adBlocker.status.collectAsStateWithLifecycle()
    SectionLabel("bloqueador")
    SwitchRow("Bloquear anuncios y rastreadores", "Motor adblock-rust: bloqueo de red y cosmético. " + status.message, s.adBlockEnabled) {
        scope.launch { vm.graph.settings.setAdBlock(it) }
    }
    SettingRow("Listas de filtros", "Activar listas, agregar las tuyas, actualizar · última: ${formatDate(s.lastFilterUpdate)}") {
        vm.screen = dev.nerdx.kapsula.ui.Screen.FilterLists
    }
    SwitchRow(
        "Bloquear ventanas emergentes",
        "Solo se abren las del mismo sitio o las de enlaces reales. Las demás muestran un aviso para abrirlas.",
        s.blockPopups,
    ) { scope.launch { vm.graph.settings.setBlockPopups(it) } }
    s.popupAllowedSites.sorted().forEach { site ->
        SettingRow("Ventanas permitidas en $site", "Toca para quitar") {
            scope.launch { vm.graph.settings.setPopupAllowed(site, false) }
        }
    }
    SwitchRow(
        "Ofrecer abrir enlaces en apps",
        "Al tocar un enlace a otro sitio que una app instalada sabe abrir, pregunta si abrirlo en la app, en una copia de Kopia o seguir aquí.",
        s.offerAppLinks,
    ) { scope.launch { vm.graph.settings.setOfferAppLinks(it) } }
    s.appLinkIgnoredSites.sorted().forEach { site ->
        SettingRow("Sin preguntar en $site", "Se abre siempre en Kapsula · toca para quitar") {
            scope.launch { vm.graph.settings.setAppLinkIgnored(site, false) }
        }
    }
    val exempt by vm.graph.shields.exemptions.collectAsStateWithLifecycle(initialValue = emptyList())
    SettingRow("Sitios con el bloqueo desactivado", if (exempt.isEmpty()) "Ninguno" else "${exempt.size} sitios") {
        vm.screen = dev.nerdx.kapsula.ui.Screen.ShieldSites
    }
}

@Composable
fun SettingsScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val store = vm.graph.settings
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val roleLauncher = rememberLauncherForActivityResult(ActivityResultContracts.StartActivityForResult()) { }

    Scaffold(modifier = Modifier.systemBarsPadding(), containerColor = K.Bg, topBar = { KTopBar("ajustes", onBack) }) { p ->
        Column(Modifier.fillMaxSize().padding(p).verticalScroll(rememberScrollState())) {
            SectionLabel("apariencia")
            listOf("system" to "Como el sistema", "light" to "Claro", "dark" to "Oscuro").forEach { (key, label) ->
                Row(
                    Modifier.fillMaxWidth().clickable { scope.launch { store.setTheme(key) } }.padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = s.theme == key, onClick = { scope.launch { store.setTheme(key) } })
                    Text(label, color = K.Text)
                }
            }

            SectionLabel("navegador predeterminado")
            SettingRow(
                "Usar Kapsula como navegador predeterminado",
                if (isDefaultBrowser(context)) "Kapsula ya es tu navegador predeterminado" else "Abre los enlaces http y https con Kapsula",
                onClick = { requestDefaultBrowser(context) { roleLauncher.launch(it) } },
            )

            SectionLabel("motor de búsqueda")
            SearchEngine.entries.forEach { engine ->
                Row(
                    Modifier.fillMaxWidth().clickable { scope.launch { store.setSearchEngine(engine) } }.padding(horizontal = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(selected = s.searchEngine == engine, onClick = { scope.launch { store.setSearchEngine(engine) } })
                    Text(engine.label, color = K.Text)
                }
            }
            if (s.searchEngine == SearchEngine.CUSTOM) {
                var custom by remember { mutableStateOf(s.customSearchTemplate) }
                OutlinedTextField(
                    value = custom,
                    onValueChange = { custom = it; scope.launch { store.setCustomSearch(it) } },
                    label = { Text("URL con %s en lugar de la búsqueda") },
                    placeholder = { Text("https://buscador.example/?q=%s") },
                    isError = !custom.contains("%s"),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                )
            }

            SettingsExtraSections(vm)
            SettingsMoreSections(vm)

            SectionLabel("privacidad")
            SwitchRow("Bloquear cookies de terceros", "Recomendado. Algunos inicios de sesión integrados pueden requerirlas.", s.blockThirdPartyCookies) {
                scope.launch { store.setBlockThirdPartyCookies(it) }
            }
            SwitchRow("JavaScript", "Desactivarlo rompe muchos sitios.", s.javaScriptEnabled) {
                scope.launch { store.setJavaScript(it) }
            }
            Text(
                "Kapsula no tiene anuncios, rastreo ni telemetría. Safe Browsing de Google y las métricas de WebView están desactivados.",
                color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )

            SectionLabel("pestañas")
            SwitchRow("Restaurar pestañas al abrir", "Vuelve a abrir tus pestañas con su contenedor. Las privadas nunca se guardan.", s.restoreTabs) {
                scope.launch { store.setRestoreTabs(it) }
            }

            SectionLabel("desarrollo")
            SwitchRow(
                "Depuración remota",
                "Permite inspeccionar las pestañas desde Chrome DevTools en una computadora (chrome://inspect, por USB). Desactívalo cuando no lo uses.",
                s.remoteDebugging,
            ) { scope.launch { store.setRemoteDebugging(it) } }
            Text(
                "Las herramientas del teléfono (red, consola, fuente, almacenamiento e inspector) están en el menú ⋮ → Herramientas de desarrollador.",
                color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )

            SectionLabel("acerca de")
            Text(
                "Kapsula ${BuildConfigInfo.versionName(context)}\nWebView: ${BuildConfigInfo.webViewVersion(context)}\n" +
                    "Contenedores: " + if (vm.tabs.containersSupported) "disponibles" else "no soportados por este WebView",
                color = K.TextDim, fontFamily = Mono, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp),
            )
            Spacer(Modifier.height(32.dp))
        }
    }
}

@Composable
fun SettingRow(title: String, subtitle: String? = null, onClick: () -> Unit) {
    Column(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp)) {
        Text(title, color = K.Text, fontSize = 15.sp)
        if (subtitle != null) Text(subtitle, color = K.TextDim, fontSize = 12.sp)
    }
}

@Composable
fun SwitchRow(title: String, subtitle: String?, checked: Boolean, enabled: Boolean = true, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(enabled = enabled) { onChange(!checked) }.padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(title, color = if (enabled) K.Text else K.TextDim, fontSize = 15.sp)
            if (subtitle != null) Text(subtitle, color = K.TextDim, fontSize = 12.sp)
        }
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked, onCheckedChange = onChange, enabled = enabled,
            colors = SwitchDefaults.colors(checkedThumbColor = K.OnAccent, checkedTrackColor = K.Neon),
        )
    }
}

fun isDefaultBrowser(context: Context): Boolean {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val rm = context.getSystemService(RoleManager::class.java)
        return rm?.isRoleHeld(RoleManager.ROLE_BROWSER) == true
    }
    val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse("https://example.com"))
    val info = context.packageManager.resolveActivity(intent, android.content.pm.PackageManager.MATCH_DEFAULT_ONLY)
    return info?.activityInfo?.packageName == context.packageName
}

private fun requestDefaultBrowser(context: Context, launch: (Intent) -> Unit) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val rm = context.getSystemService(RoleManager::class.java)
        if (rm != null && rm.isRoleAvailable(RoleManager.ROLE_BROWSER) && !rm.isRoleHeld(RoleManager.ROLE_BROWSER)) {
            launch(rm.createRequestRoleIntent(RoleManager.ROLE_BROWSER)); return
        }
    }
    runCatching {
        context.startActivity(Intent(AndroidSettings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
}
