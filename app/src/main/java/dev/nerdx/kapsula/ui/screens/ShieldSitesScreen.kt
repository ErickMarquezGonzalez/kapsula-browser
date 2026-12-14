package dev.nerdx.kapsula.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.RemoveModerator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import dev.nerdx.kapsula.ui.BrowserViewModel
import dev.nerdx.kapsula.ui.components.KTopBar
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono
import kotlinx.coroutines.launch

@Composable
fun ShieldSitesScreen(vm: BrowserViewModel, onBack: () -> Unit) {
    val sites by vm.graph.shields.exemptions.collectAsStateWithLifecycle(initialValue = emptyList())
    Scaffold(modifier = Modifier.systemBarsPadding(), containerColor = K.Bg, topBar = { KTopBar("sitios sin bloqueo", onBack) }) { p ->
        LazyColumn(Modifier.fillMaxSize().padding(p)) {
            item {
                Text(
                    "En estos sitios no se bloquean anuncios ni rastreadores, en ningún contenedor. Quita uno para volver a bloquear.",
                    color = K.TextDim, fontSize = 12.sp, modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
                )
            }
            if (sites.isEmpty()) item {
                Text("Ninguno.", color = K.TextDim, fontFamily = Mono, modifier = Modifier.padding(24.dp))
            }
            items(sites, key = { it.domain }) { site ->
                Row(
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 12.dp, vertical = 4.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(K.Surface)
                        .border(1.dp, K.Amber.copy(alpha = 0.4f), RoundedCornerShape(10.dp))
                        .padding(start = 14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.RemoveModerator, null, tint = K.Amber, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(10.dp))
                    Column(Modifier.weight(1f)) {
                        Text(site.domain, color = K.Text, fontFamily = Mono, fontSize = 15.sp)
                        Text("desde ${formatDate(site.createdAt)}", color = K.TextDim, fontSize = 11.sp)
                    }
                    IconButton(onClick = { vm.graph.scope.launch { vm.graph.shields.remove(site.domain) } }) {
                        Icon(Icons.Filled.Delete, "Quitar", tint = K.Red)
                    }
                }
            }
        }
    }
}
