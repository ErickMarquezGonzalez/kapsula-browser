package dev.nerdx.kapsula.ui.components

import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AttachMoney
import androidx.compose.material.icons.filled.BeachAccess
import androidx.compose.material.icons.filled.Block
import androidx.compose.material.icons.filled.CardGiftcard
import androidx.compose.material.icons.filled.Circle
import androidx.compose.material.icons.filled.Code
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Fingerprint
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.LocalCafe
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Park
import androidx.compose.material.icons.filled.Pets
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.School
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.ShoppingCart
import androidx.compose.material.icons.filled.SportsEsports
import androidx.compose.material.icons.filled.Terminal
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material.icons.filled.VisibilityOff
import androidx.compose.material.icons.filled.Work
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.ui.theme.K

object ContainerVisuals {
    val icons: List<Pair<String, ImageVector>> = listOf(
        "fingerprint" to Icons.Filled.Fingerprint,
        "work" to Icons.Filled.Work,
        "money" to Icons.Filled.AttachMoney,
        "cart" to Icons.Filled.ShoppingCart,
        "vacation" to Icons.Filled.BeachAccess,
        "gift" to Icons.Filled.CardGiftcard,
        "food" to Icons.Filled.Restaurant,
        "cafe" to Icons.Filled.LocalCafe,
        "pet" to Icons.Filled.Pets,
        "tree" to Icons.Filled.Park,
        "code" to Icons.Filled.Code,
        "terminal" to Icons.Filled.Terminal,
        "school" to Icons.Filled.School,
        "home" to Icons.Filled.Home,
        "games" to Icons.Filled.SportsEsports,
        "music" to Icons.Filled.MusicNote,
        "heart" to Icons.Filled.Favorite,
        "shield" to Icons.Filled.Shield,
        "circle" to Icons.Filled.Circle,
        "timer" to Icons.Filled.Timer,
    )

    val colors: List<Long> = listOf(
        // Colores de contenedor de Firefox: azul, turquesa, verde, amarillo, naranja, rojo, rosa, morado…
        0xFF37ADFF, 0xFF00C79A, 0xFF51CD00, 0xFFFFCB00, 0xFFFF9F00,
        0xFFFF613D, 0xFFFF4BDA, 0xFFAF51F5, 0xFF0061E0, 0xFF8F8F9D,
    )

    fun icon(key: String): ImageVector = icons.firstOrNull { it.first == key }?.second ?: Icons.Filled.Circle

    val noContainerIcon: ImageVector = Icons.Filled.Block
    val privateIcon: ImageVector = Icons.Filled.VisibilityOff
    val NoContainerColor = Color(0xFF8F8F9D)

    /** Colores neón de las versiones ≤ 1.4 → su equivalente de Firefox (migración única al iniciar). */
    val legacyColors: Map<Long, Long> = mapOf(
        0xFF00E5FF to 0xFF37ADFF, 0xFF39FF14 to 0xFF51CD00, 0xFFFFB000 to 0xFFFF9F00, 0xFFFF2BD6 to 0xFFFF4BDA,
        0xFFFF3B5C to 0xFFFF613D, 0xFF7C4DFF to 0xFFAF51F5, 0xFF2979FF to 0xFF0061E0, 0xFFFFEA00 to 0xFFFFCB00,
        0xFFFF6D00 to 0xFFFF9F00, 0xFF1DE9B6 to 0xFF00C79A,
    )

    data class Look(val name: String, val color: Color, val icon: ImageVector)

    fun look(containerId: String?, isPrivate: Boolean, containers: Map<String, ContainerEntity>): Look = when {
        isPrivate -> Look("Privada", K.Private, privateIcon)
        containerId == null -> Look("Sin contenedor", NoContainerColor, noContainerIcon)
        else -> containers[containerId]?.let { Look(it.name, Color(it.color), icon(it.icon)) }
            ?: Look("Sin contenedor", NoContainerColor, noContainerIcon)
    }
}
