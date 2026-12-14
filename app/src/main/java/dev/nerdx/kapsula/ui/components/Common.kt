package dev.nerdx.kapsula.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.nerdx.kapsula.ui.theme.K
import dev.nerdx.kapsula.ui.theme.Mono

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun KTopBar(title: String, onBack: () -> Unit, actions: @Composable () -> Unit = {}) {
    TopAppBar(
        title = {
            Text("> $title", fontFamily = Mono, color = K.Neon, fontSize = 18.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
        },
        navigationIcon = {
            IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Atrás", tint = K.Text) }
        },
        actions = { actions() },
        colors = TopAppBarDefaults.topAppBarColors(containerColor = K.Bg),
    )
}

@Composable
fun ContainerBadge(look: ContainerVisuals.Look, modifier: Modifier = Modifier, size: Dp = 26.dp) {
    Box(
        modifier
            .size(size)
            .background(look.color.copy(alpha = 0.16f), CircleShape)
            .border(1.5.dp, look.color, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Icon(look.icon, look.name, tint = look.color, modifier = Modifier.size(size * 0.58f))
    }
}

@Composable
fun ContainerChip(look: ContainerVisuals.Look, modifier: Modifier = Modifier) {
    Row(
        modifier
            .border(1.dp, look.color.copy(alpha = 0.7f), RoundedCornerShape(50))
            .padding(horizontal = 8.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Start,
    ) {
        Icon(look.icon, null, tint = look.color, modifier = Modifier.size(12.dp))
        Spacer(Modifier.width(4.dp))
        Text(look.name, color = look.color, fontSize = 11.sp, fontFamily = Mono, maxLines = 1)
    }
}

@Composable
fun SectionLabel(text: String, color: Color = K.Cyan) {
    Text(
        "// $text", color = color, fontFamily = Mono, fontSize = 12.sp,
        modifier = Modifier.padding(start = 16.dp, top = 16.dp, bottom = 6.dp),
    )
}
