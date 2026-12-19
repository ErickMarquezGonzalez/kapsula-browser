package dev.nerdx.kapsula.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Switch
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.ContainersViewModel
import dev.nerdx.kapsula.ui.components.ContainerBadge
import dev.nerdx.kapsula.ui.components.ContainerVisuals
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.components.FireConfirmDialog
import dev.nerdx.kapsula.web.Identity
import dev.nerdx.kapsula.ui.components.FireOrange
import androidx.compose.material.icons.filled.LocalFireDepartment
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

@Composable
fun containersViewModel(vm: BrowserViewModel): ContainersViewModel =
    viewModel(factory = viewModelFactory { initializer { ContainersViewModel(vm.graph) } })

/** Acciones extra por contenedor que agregan fases posteriores (botón de limpiar). */
@Composable
fun ContainerRowExtras(vm: BrowserViewModel, container: ContainerEntity?) {
    var confirm by remember { mutableStateOf(false) }
    IconButton(onClick = { confirm = true }) {
        Icon(Icons.Filled.LocalFireDepartment, "Limpiar", tint = FireOrange)
    }
    if (confirm) {
        val name = container?.name ?: "Sin contenedor"
        FireConfirmDialog(
            title = "Limpiar «$name»",
            text = "Se cierran sus pestañas y se borran sus cookies, almacenamiento, caché y service workers. " +
                "El contenedor, su color y sus reglas se conservan. Los demás contenedores no se tocan.",
            historyLabel = "Borrar también su historial",
            onConfirm = { h -> confirm = false; vm.fireContainer(container?.id, false, h) },
            onDismiss = { confirm = false },
        )
    }
}

/** Acciones extra en la barra de la pantalla de contenedores. */
@Composable
fun ContainersTopActions(vm: BrowserViewModel) {
    var confirm by remember { mutableStateOf(false) }
    TextButton(onClick = { confirm = true }) {
        Icon(Icons.Filled.LocalFireDepartment, null, tint = FireOrange)
        Text(" Limpiar todo", color = FireOrange, fontFamily = Mono)
    }
    if (confirm) {
        FireConfirmDialog(
            title = "¿Limpiar todo?",
            text = "Se cierran todas las pestañas y se borran las cookies y datos de todos los contenedores, " +
                "de «Sin contenedor» y de la sesión privada. Los contenedores y sus reglas se conservan.",
            historyLabel = "Borrar también todo el historial",
            onConfirm = { h -> confirm = false; vm.fireAll(h) },
            onDismiss = { confirm = false },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ContainersScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val cvm = containersViewModel(vm)
    val containers by cvm.containers.collectAsStateWithLifecycle()
    val rules by cvm.rules.collectAsStateWithLifecycle()
    var editing by remember { mutableStateOf<ContainerEntity?>(null) }
    var creating by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf<ContainerEntity?>(null) }

    Scaffold(
        modifier = Modifier.systemBarsPadding(),
        containerColor = K.Bg,
        topBar = { KTopBar("contenedores", onBack) { ContainersTopActions(vm) } },
        floatingActionButton = {
            ExtendedFloatingActionButton(
                onClick = { creating = true },
                containerColor = K.Neon, contentColor = K.OnAccent,
                icon = { Icon(Icons.Filled.Add, null) },
                text = { Text("Nuevo", fontFamily = Mono) },
            )
        },
    ) { padding ->
        LazyColumn(Modifier.fillMaxSize().padding(padding)) {
            item {
                Text(
                    "Cada contenedor tiene sus propias cookies, almacenamiento y caché. Favoritos, historial y ajustes son compartidos.",
                    color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            item {
                ContainerRow(
                    look = ContainerVisuals.look(null, false, emptyMap()),
                    subtitle = "Sesión por defecto · ${vm.tabs.tabs.count { !it.isPrivate && it.containerId == null }} pestañas",
                    extras = { ContainerRowExtras(vm, null) },
                )
            }
            items(containers, key = { it.id }) { c ->
                val look = ContainerVisuals.look(c.id, false, mapOf(c.id to c))
                val ruleCount = rules.count { it.containerId == c.id }
                ContainerRow(
                    look = look,
                    subtitle = listOfNotNull(
                        "${cvm.tabCount(c.id)} pestañas · $ruleCount reglas",
                        "temporal".takeIf { c.temporary },
                        "aislado".takeIf { !c.isolated.isNullOrEmpty() },
                        Identity.label(c.userAgent).takeIf { !c.userAgent.isNullOrEmpty() },
                        c.language,
                    ).joinToString(" · "),
                    onClick = { editing = c },
                    extras = {
                        ContainerRowExtras(vm, c)
                        IconButton(onClick = { editing = c }) { Icon(Icons.Filled.Edit, "Editar", tint = K.TextDim) }
                        IconButton(onClick = { deleting = c }) { Icon(Icons.Filled.Delete, "Eliminar", tint = K.Red) }
                    },
                )
            }
            item {
                val context = androidx.compose.ui.platform.LocalContext.current
                val existing = containers.map { it.name }.toSet()
                val available = Identity.ISOLATION_PRESETS.filter { it.name !in existing }
                if (available.isNotEmpty()) {
                    Column(Modifier.padding(horizontal = 16.dp, vertical = 12.dp)) {
                        Text("Aislamiento con un clic", color = K.Text, fontSize = 15.sp, fontWeight = androidx.compose.ui.text.font.FontWeight.SemiBold)
                        Text(
                            "Crea un contenedor aislado con reglas para todos los dominios del servicio: siempre se abren ahí y lo demás sale fuera.",
                            color = K.TextDim, fontSize = 12.sp,
                        )
                        Spacer(Modifier.height(6.dp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            available.forEach { p ->
                                androidx.compose.material3.AssistChip(
                                    onClick = {
                                        cvm.addIsolationPreset(p) { n ->
                                            android.widget.Toast.makeText(context, "Contenedor «$n» creado con ${p.domains.size} reglas", android.widget.Toast.LENGTH_SHORT).show()
                                        }
                                    },
                                    label = { Text(p.name) },
                                    leadingIcon = { Box(Modifier.size(10.dp).clip(CircleShape).background(Color(p.color))) },
                                )
                            }
                        }
                    }
                }
            }
            item { Spacer(Modifier.height(96.dp)) }
        }
    }

    if (creating) {
        ContainerEditor(null, onDismiss = { creating = false }) { c ->
            cvm.create(c); creating = false
        }
    }
    editing?.let { c ->
        ContainerEditor(c, onDismiss = { editing = null }) { edited ->
            cvm.save(edited); editing = null
        }
    }
    deleting?.let { c ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("¿Eliminar «${c.name}»?", fontFamily = Mono) },
            text = { Text("Se cerrarán sus pestañas y se borrarán sus cookies, datos de sitios y reglas. Esta acción no se puede deshacer.") },
            confirmButton = { TextButton(onClick = { cvm.delete(c.id); deleting = null }) { Text("Eliminar", color = K.Red) } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancelar") } },
            containerColor = K.SurfaceHigh,
        )
    }
}

@Composable
private fun ContainerRow(
    look: ContainerVisuals.Look,
    subtitle: String,
    onClick: (() -> Unit)? = null,
    extras: @Composable () -> Unit = {},
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 4.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(K.Surface)
            .border(1.dp, look.color.copy(alpha = 0.35f), RoundedCornerShape(12.dp))
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
            .padding(start = 12.dp, top = 10.dp, bottom = 10.dp, end = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ContainerBadge(look, size = 36.dp)
        Spacer(Modifier.width(14.dp))
        Column(Modifier.weight(1f)) {
            Text(look.name, color = K.Text, fontSize = 16.sp, fontFamily = Mono)
            Text(subtitle, color = K.TextDim, fontSize = 12.sp)
        }
        extras()
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ContainerEditor(
    initial: ContainerEntity?,
    onDismiss: () -> Unit,
    onSave: (ContainerEntity) -> Unit,
) {
    var name by remember { mutableStateOf(initial?.name ?: "") }
    var color by remember { mutableLongStateOf(initial?.color ?: ContainerVisuals.colors.first()) }
    var icon by remember { mutableStateOf(initial?.icon ?: "fingerprint") }
    var ua by remember { mutableStateOf(initial?.userAgent.orEmpty()) }
    var customUa by remember { mutableStateOf(ua.isNotEmpty() && !Identity.isPreset(ua)) }
    var lang by remember { mutableStateOf(initial?.language.orEmpty()) }
    var isolated by remember { mutableStateOf(!initial?.isolated.isNullOrEmpty()) }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = K.SurfaceHigh,
        title = { Text(if (initial == null) "Nuevo contenedor" else "Editar contenedor", fontFamily = Mono) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState())) {
                OutlinedTextField(
                    value = name, onValueChange = { name = it.take(40) }, singleLine = true,
                    label = { Text("Nombre") }, modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(14.dp))
                Text("Color", color = K.TextDim, fontSize = 12.sp)
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    ContainerVisuals.colors.forEach { c ->
                        Box(
                            Modifier
                                .size(32.dp)
                                .clip(CircleShape)
                                .background(Color(c))
                                .border(if (c == color) 3.dp else 0.dp, Color.White, CircleShape)
                                .clickable { color = c },
                        )
                    }
                }
                Spacer(Modifier.height(14.dp))
                Text("Ícono", color = K.TextDim, fontSize = 12.sp)
                Spacer(Modifier.height(6.dp))
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    ContainerVisuals.icons.forEach { (key, vector) ->
                        val selected = key == icon
                        Box(
                            Modifier
                                .size(38.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (selected) Color(color).copy(alpha = 0.2f) else K.Surface)
                                .border(1.dp, if (selected) Color(color) else K.Line, RoundedCornerShape(8.dp))
                                .clickable { icon = key },
                            contentAlignment = Alignment.Center,
                        ) { Icon(vector, key, tint = if (selected) Color(color) else K.TextDim, modifier = Modifier.size(20.dp)) }
                    }
                }
                Spacer(Modifier.height(16.dp))
                Text("Navegador aparente", color = K.TextDim, fontSize = 12.sp)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(ua.isEmpty() && !customUa, { ua = ""; customUa = false }, label = { Text("El de Kapsula") })
                    Identity.UA_PRESETS.forEach { p ->
                        FilterChip(ua == p.key, { ua = p.key; customUa = false }, label = { Text(p.label) })
                    }
                    FilterChip(customUa, { customUa = true; if (Identity.isPreset(ua)) ua = "" }, label = { Text("Personalizado") })
                }
                if (customUa) {
                    OutlinedTextField(
                        value = ua, onValueChange = { ua = it.take(500) }, label = { Text("User-Agent") },
                        modifier = Modifier.fillMaxWidth(), textStyle = androidx.compose.ui.text.TextStyle(fontSize = 12.sp),
                    )
                }
                Spacer(Modifier.height(12.dp))
                Text("Idioma de los sitios", color = K.TextDim, fontSize = 12.sp)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    FilterChip(lang.isEmpty(), { lang = "" }, label = { Text("El del sistema") })
                    Identity.LANGS.forEach { l -> FilterChip(lang == l, { lang = l }, label = { Text(l) }) }
                }
                Spacer(Modifier.height(12.dp))
                Row(Modifier.fillMaxWidth().clickable { isolated = !isolated }, verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("Aislar", color = K.Text)
                        Text(
                            "Los sitios que no tienen regla para este contenedor se abren en una pestaña sin contenedor.",
                            color = K.TextDim, fontSize = 11.sp,
                        )
                    }
                    Switch(checked = isolated, onCheckedChange = { isolated = it })
                }
            }
        },
        confirmButton = {
            TextButton(
                onClick = {
                    val base = initial ?: ContainerEntity(id = "", name = name, color = color, icon = icon)
                    onSave(
                        base.copy(
                            name = name, color = color, icon = icon,
                            userAgent = ua.trim().takeIf { it.isNotEmpty() },
                            language = lang.takeIf { it.isNotEmpty() },
                            isolated = if (isolated) "1" else null,
                        )
                    )
                },
                enabled = name.isNotBlank(),
            ) { Text("Guardar") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancelar") } },
    )
}
