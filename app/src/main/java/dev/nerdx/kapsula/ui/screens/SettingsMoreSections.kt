package dev.nerdx.kapsula.ui.screens

import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.Screen
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.web.ProxyManager
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Scripts, versión de escritorio, proxy y respaldo. */
@Composable
fun SettingsMoreSections(vm: BrowserViewModel) {
    val s by vm.settings.collectAsStateWithLifecycle()
    val store = vm.graph.settings
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    SectionLabel("scripts de usuario")
    SettingRow("Scripts de usuario", if (s.userScripts) "Activados · tu propio código en los sitios que elijas" else "Desactivados") {
        vm.screen = Screen.Scripts
    }

    SectionLabel("versión de escritorio")
    Text(
        "Los sitios donde activaste «Versión de escritorio» (menú ⋮) se abren siempre así, en cualquier contenedor.",
        color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
    )
    if (s.desktopSites.isEmpty()) {
        Text("Ninguno.", color = K.TextDim, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp))
    }
    s.desktopSites.sorted().forEach { site ->
        Row(Modifier.fillMaxWidth().padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(site, color = K.Text, modifier = Modifier.weight(1f))
            IconButton(onClick = { scope.launch { store.setDesktopSite(site, false) } }) { Icon(Icons.Filled.Close, "Quitar", tint = K.TextDim) }
        }
    }

    SectionLabel("proxy")
    if (!ProxyManager.supported) {
        Text(
            "Tu versión de Android System WebView no permite usar un proxy.",
            color = K.Amber, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp),
        )
    } else {
        var url by remember { mutableStateOf(s.proxyUrl) }
        var bypass by remember { mutableStateOf(s.proxyBypass) }
        var user by remember { mutableStateOf(s.proxyUser) }
        var pass by remember { mutableStateOf(s.proxyPass) }
        val valid = ProxyManager.normalize(url) != null
        SwitchRow(
            "Usar un proxy",
            "Para toda la app: todas las pestañas y contenedores (Android no permite uno por contenedor).",
            s.proxyEnabled,
            enabled = valid || s.proxyEnabled,
        ) { on -> scope.launch { store.setProxy(on, url, bypass, user, pass) } }
        Column(Modifier.padding(horizontal = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            OutlinedTextField(
                url, { url = it }, label = { Text("Servidor") }, placeholder = { Text("http://host:8080 o socks5://host:1080") },
                singleLine = true, isError = url.isNotBlank() && !valid, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false),
            )
            OutlinedTextField(
                bypass, { bypass = it }, label = { Text("Sin proxy para (separados por comas)") },
                placeholder = { Text("*.ejemplo.com, 192.168.1.0/24") }, singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedTextField(user, { user = it }, label = { Text("Usuario") }, singleLine = true, modifier = Modifier.weight(1f))
                OutlinedTextField(
                    pass, { pass = it }, label = { Text("Contraseña") }, singleLine = true, modifier = Modifier.weight(1f),
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
            }
            Text(
                "El usuario y la contraseña solo sirven con proxies HTTP; no se incluyen en el respaldo.",
                color = K.TextDim, fontSize = 11.sp,
            )
            TextButton(
                onClick = {
                    scope.launch {
                        store.setProxy(s.proxyEnabled && valid, url, bypass, user, pass)
                        Toast.makeText(context, if (valid || url.isBlank()) "Proxy guardado" else "La dirección del proxy no es válida", Toast.LENGTH_SHORT).show()
                    }
                },
            ) { Text("Guardar proxy") }
        }
    }

    SectionLabel("respaldo")
    Text(
        "Contenedores (con su identidad), reglas, favoritos, scripts, sitios sin bloqueo y ajustes, en un archivo. " +
            "Compatible con Kapsula para Windows. No incluye cookies, historial ni contraseñas. Importar no borra nada.",
        color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
    )
    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val ok = runCatching {
                val text = vm.graph.backup.export()
                withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray()) } ?: error("") }
            }.isSuccess
            Toast.makeText(context, if (ok) "Respaldo guardado" else "No se pudo guardar el respaldo", Toast.LENGTH_SHORT).show()
        }
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val msg = runCatching {
                val text = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes().decodeToString() }
                } ?: error("No se pudo leer el archivo")
                "Importado: " + vm.graph.backup.import(text)
            }.getOrElse { it.message ?: "No se pudo importar" }
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
        }
    }
    Row(Modifier.padding(horizontal = 16.dp, vertical = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedButton(onClick = { exportLauncher.launch("kapsula-respaldo.json") }) { Text("Exportar") }
        OutlinedButton(onClick = { importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }) { Text("Importar") }
    }
}
