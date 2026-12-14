package dev.nerdx.kapsula.web

import android.annotation.SuppressLint
import android.util.Log
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * Cada contenedor es un Profile de androidx.webkit. "Sin contenedor" usa el perfil por defecto.
 * Todas las llamadas deben hacerse en el hilo principal.
 */
// Todas las llamadas a perfiles están protegidas por ProfileManager.supported (MULTI_PROFILE).
@SuppressLint("RequiresFeature")
class ProfileManager {
    val supported: Boolean by lazy {
        runCatching { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }.getOrDefault(false)
    }

    fun profileNameFor(containerId: String?): String =
        if (containerId == null) Profile.DEFAULT_PROFILE_NAME else CONTAINER_PREFIX + containerId

    fun newPrivateProfileName(): String = PRIVATE_PREFIX + java.util.UUID.randomUUID().toString().replace("-", "")

    /** Asigna el perfil al WebView. Debe llamarse antes de cargar cualquier URL. */
    fun apply(webView: WebView, profileName: String) {
        if (!supported) return
        if (profileName == Profile.DEFAULT_PROFILE_NAME) return
        val store = ProfileStore.getInstance()
        store.getOrCreateProfile(profileName)
        WebViewCompat.setProfile(webView, profileName)
    }

    fun profile(profileName: String): Profile? {
        if (!supported) return null
        return runCatching { ProfileStore.getInstance().getOrCreateProfile(profileName) }.getOrNull()
    }

    fun cookieManager(profileName: String): CookieManager =
        profile(profileName)?.cookieManager ?: CookieManager.getInstance()

    /** Borra el perfil y todos sus datos. Falla (false) si algún WebView aún lo usa. */
    fun delete(profileName: String): Boolean {
        if (!supported || profileName == Profile.DEFAULT_PROFILE_NAME) return false
        return try {
            ProfileStore.getInstance().deleteProfile(profileName)
        } catch (e: IllegalStateException) {
            Log.w(TAG, "Perfil en uso, no se pudo borrar todavía: $profileName")
            false
        } catch (e: IllegalArgumentException) {
            false
        }
    }

    fun allProfileNames(): List<String> =
        if (!supported) emptyList() else runCatching { ProfileStore.getInstance().allProfileNames }.getOrDefault(emptyList())

    /** Elimina perfiles privados huérfanos y perfiles de contenedores que ya no existen. */
    fun cleanupOrphans(validContainerIds: Set<String>) {
        for (name in allProfileNames()) {
            val orphanContainer = name.startsWith(CONTAINER_PREFIX) &&
                name.removePrefix(CONTAINER_PREFIX) !in validContainerIds
            if (name.startsWith(PRIVATE_PREFIX) || orphanContainer) delete(name)
        }
    }

    companion object {
        private const val TAG = "ProfileManager"
        const val CONTAINER_PREFIX = "kc_"
        const val PRIVATE_PREFIX = "kp_"
    }
}
