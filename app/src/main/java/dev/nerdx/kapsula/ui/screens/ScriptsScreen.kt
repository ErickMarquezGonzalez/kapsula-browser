package dev.nerdx.kapsula.ui.screens

import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.FileDownload
import androidx.compose.material.icons.filled.FileUpload
import androidx.compose.material.icons.filled.Save
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.data.db.UserScriptEntity
import dev.nerdx.kapsula.scripts.ScriptCodec
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.components.SectionLabel
import dev.nerdx.kapsula.ui.theme.Code
import dev.nerdx.kapsula.ui.theme.K
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ScriptsScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val repo = vm.graph.userScripts
    val scripts by repo.scripts.collectAsStateWithLifecycle(initialValue = emptyList())
    val settings by vm.settings.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<UserScriptEntity?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val exportLauncher = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val ok = runCatching {
                val text = repo.export()
                withContext(Dispatchers.IO) { context.contentResolver.openOutputStream(uri)?.use { it.write(text.toByteArray()) } }
            }.isSuccess
            Toast.makeText(context, if (ok) "Scripts exportados" else "No se pudo exportar", Toast.LENGTH_SHORT).show()
        }
    }
    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val msg = runCatching {
                val text = withContext(Dispatchers.IO) {
                    context.contentResolver.openInputStream(uri)?.use { it.readBytes().decodeToString() }
                } ?: error("No se pudo leer el archivo")
                val n = repo.import(text)
                "$n script(s) importados, desactivados: revísalos antes de activarlos"
            }.getOrElse { it.message ?: "No se pudo importar" }
            Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
        }
    }

    editing?.let { s ->
        ScriptEditor(vm, s, isNew = scripts.none { it.id == s.id }, onDone = { editing = null })
        return
    }

    Scaffold(
        modifier = Modifier.systemBarsPadding(),
        containerColor = K.Bg,
        topBar = {
            KTopBar("Scripts de usuario", onBack) {
                IconButton(onClick = { importLauncher.launch(arrayOf("application/json", "text/plain", "*/*")) }) {
                    Icon(Icons.Filled.FileUpload, "Importar", tint = K.Text)
                }
                IconButton(onClick = { exportLauncher.launch("kapsula-scripts.json") }, enabled = scripts.isNotEmpty()) {
                    Icon(Icons.Filled.FileDownload, "Exportar", tint = if (scripts.isNotEmpty()) K.Text else K.TextDim)
                }
            }
        },
    ) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            item {
                Row(
                    Modifier.fillMaxWidth().clickable { scope.launch { vm.graph.settings.setUserScripts(!settings.userScripts) } }
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Ejecutar scripts de usuario", color = K.Text, fontSize = 15.sp)
                        Text(
                            "Tu propio código en los sitios que elijas, sin extensiones. Mismo formato que Kapsula para Windows.",
                            color = K.TextDim, fontSize = 12.sp,
                        )
                    }
                    Switch(checked = settings.userScripts, onCheckedChange = { scope.launch { vm.graph.settings.setUserScripts(it) } })
                }
            }
            if (!vm.graph.scriptHost.supported) item {
                Text(
                    "Tu versión de Android System WebView no permite ejecutar scripts al cargar las páginas. Actualízala desde la tienda.",
                    color = K.Amber, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                )
            }
            item {
                TextButton(
                    onClick = {
                        editing = UserScriptEntity(
                            id = ScriptCodec.newId(), name = "", sites = vm.tabs.selected?.pageHost?.removePrefix("www.").orEmpty(),
                            code = ScriptCodec.TEMPLATE,
                        )
                    },
                    modifier = Modifier.padding(horizontal = 8.dp),
                ) {
                    Icon(Icons.Filled.Add, null, tint = K.Accent)
                    Spacer(Modifier.width(6.dp))
                    Text("Nuevo script", color = K.Accent)
                }
            }
            if (scripts.isEmpty()) item {
                Text("Todavía no tienes scripts.", color = K.TextDim, modifier = Modifier.padding(24.dp))
            }
            items(scripts, key = { it.id }) { s ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(K.Surface)
                        .clickable { editing = s }
                        .padding(start = 14.dp, top = 10.dp, bottom = 10.dp, end = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Code, null, tint = if (s.enabled) K.Accent else K.TextDim, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(s.name, color = K.Text, fontSize = 15.sp, fontWeight = FontWeight.Medium)
                        Text(
                            ScriptCodec.lines(s.sites).joinToString(", ").ifEmpty { "sin sitios" },
                            color = K.TextDim, fontSize = 12.sp, maxLines = 1,
                        )
                        s.lastError?.let { Text("Error: " + it.lineSequence().first(), color = K.Red, fontSize = 11.sp, maxLines = 1) }
                    }
                    Switch(checked = s.enabled, onCheckedChange = { on -> scope.launch { repo.setEnabled(s.id, on) } })
                }
            }
            item {
                Text(
                    "En Android los scripts corren dentro de la página (no en un mundo aislado) y kapsula.fetch respeta CORS.",
                    color = K.TextDim, fontSize = 11.sp, modifier = Modifier.padding(16.dp),
                )
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ScriptEditor(vm: BrowserViewModel, initial: UserScriptEntity, isNew: Boolean, onDone: () -> Unit) {
    val repo = vm.graph.userScripts
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val containers by vm.containers.collectAsStateWithLifecycle()
    var s by remember { mutableStateOf(initial) }
    var confirmDelete by remember { mutableStateOf(false) }
    BackHandler(onBack = onDone)

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedTextColor = K.Text, unfocusedTextColor = K.Text,
        focusedBorderColor = K.Accent, unfocusedBorderColor = K.Line, cursorColor = K.Accent,
        focusedLabelColor = K.Accent, unfocusedLabelColor = K.TextDim,
    )
    fun save() {
        scope.launch {
            repo.save(s)
            Toast.makeText(context, "Script guardado", Toast.LENGTH_SHORT).show()
            onDone()
        }
    }

    Scaffold(
        modifier = Modifier.systemBarsPadding().imePadding(),
        containerColor = K.Bg,
        topBar = {
            KTopBar(if (isNew) "Nuevo script" else "Editar script", onDone) {
                if (!isNew) IconButton(onClick = { confirmDelete = true }) { Icon(Icons.Filled.Delete, "Eliminar", tint = K.Red) }
                IconButton(onClick = { save() }) { Icon(Icons.Filled.Save, "Guardar", tint = K.Accent) }
            }
        },
    ) { p ->
        Column(Modifier.fillMaxSize().padding(p).verticalScroll(rememberScrollState()).padding(horizontal = 16.dp)) {
            OutlinedTextField(
                s.name, { s = s.copy(name = it) }, label = { Text("Nombre") }, singleLine = true,
                colors = fieldColors, modifier = Modifier.fillMaxWidth(),
                keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
            )
            Spacer(Modifier.size(8.dp))
            OutlinedTextField(
                s.description, { s = s.copy(description = it) }, label = { Text("Descripción (opcional)") },
                colors = fieldColors, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.size(8.dp))
            OutlinedTextField(
                s.sites, { s = s.copy(sites = it) }, label = { Text("Sitios (uno por línea)") },
                colors = fieldColors, modifier = Modifier.fillMaxWidth().heightIn(min = 80.dp),
                textStyle = TextStyle(fontFamily = Code, fontSize = 13.sp),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
            )
            Text(
                "ejemplo.com incluye subdominios · www.ejemplo.com exacto · * todos · *.ejemplo.com · ejemplo.com/ruta/* · google.* · /regex/",
                color = K.TextDim, fontSize = 11.sp, modifier = Modifier.padding(top = 4.dp),
            )
            Spacer(Modifier.size(8.dp))
            OutlinedTextField(
                s.exclude, { s = s.copy(exclude = it) }, label = { Text("Excepto (opcional)") },
                colors = fieldColors, modifier = Modifier.fillMaxWidth(),
                textStyle = TextStyle(fontFamily = Code, fontSize = 13.sp),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false),
            )

            SectionLabel("cuándo se ejecuta")
            listOf("start" to "Al empezar a cargar", "ready" to "Cuando la página está lista", "load" to "Cuando terminó de cargar todo").forEach { (v, label) ->
                Row(Modifier.fillMaxWidth().clickable { s = s.copy(runAt = v) }, verticalAlignment = Alignment.CenterVertically) {
                    RadioButton(selected = s.runAt == v, onClick = { s = s.copy(runAt = v) })
                    Text(label, color = K.Text)
                }
            }

            SectionLabel("dónde")
            if (vm.tabs.containersSupported) {
                val selected = ScriptCodec.containerList(s).toSet()
                fun toggle(id: String) {
                    val next = if (id in selected) selected - id else selected + id
                    s = s.copy(containers = next.joinToString(","))
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    val chipColors = FilterChipDefaults.filterChipColors(selectedContainerColor = K.Accent.copy(alpha = 0.18f), labelColor = K.Text, selectedLabelColor = K.Text)
                    FilterChip(selected.isEmpty(), { s = s.copy(containers = "") }, label = { Text("Todos los contenedores") }, colors = chipColors)
                    FilterChip("none" in selected, { toggle("none") }, label = { Text("Sin contenedor") }, colors = chipColors)
                    containers.forEach { c ->
                        FilterChip(c.id in selected, { toggle(c.id) }, label = { Text(c.name) }, colors = chipColors)
                    }
                }
                SwitchRow("También en pestañas privadas", s.inPrivate) { s = s.copy(inPrivate = it) }
            }
            SwitchRow("También dentro de iframes", s.allFrames) { s = s.copy(allFrames = it) }
            SwitchRow("Activado", s.enabled) { s = s.copy(enabled = it) }

            SectionLabel("código")
            initial.lastError?.let { Text(it, color = K.Red, fontSize = 11.sp, fontFamily = Code, maxLines = 6) }
            OutlinedTextField(
                s.code, { s = s.copy(code = it) },
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth().heightIn(min = 320.dp),
                textStyle = TextStyle(fontFamily = Code, fontSize = 12.sp, lineHeight = 17.sp),
                keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, capitalization = KeyboardCapitalization.None),
            )
            Spacer(Modifier.size(24.dp))
        }
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("¿Eliminar «${s.name}»?") },
            text = { Text("También se borran los datos que guardó.") },
            confirmButton = {
                TextButton(onClick = { confirmDelete = false; scope.launch { repo.delete(s.id); onDone() } }) { Text("Eliminar", color = K.Red) }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancelar") } },
            containerColor = K.SurfaceHigh,
        )
    }
}

@Composable
private fun SwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = K.Text, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChange)
    }
}
