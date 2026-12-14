package dev.nerdx.kapsula.web

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build

/** App instalada (que no es un navegador) capaz de abrir un enlace http/https. */
data class AppTarget(val packageName: String, val label: String)

/** Enlace que una app podría abrir: Kapsula pregunta antes de seguir. */
data class AppLinkPrompt(val tabId: String, val url: String, val apps: List<AppTarget>, val kopia: Boolean)

/**
 * Detecta apps que manejan un enlace y lo abre en ellas o en una copia de Kopia
 * (clonador de apps, `dev.nerdx.kopia` ≥ 0.4.2, acción `OPEN_URL`).
 */
class AppLinks(private val context: Context) {
    private val pm: PackageManager get() = context.packageManager

    @Suppress("DEPRECATION")
    private fun query(intent: Intent) = if (Build.VERSION.SDK_INT >= 33) {
        pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()))
    } else pm.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)

    private fun viewIntent(url: String) = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)

    /** Apps que no son navegadores (los navegadores también abren un dominio genérico inventado). */
    fun appsFor(url: String): List<AppTarget> {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return emptyList()
        return runCatching {
            val browsers = query(viewIntent(GENERIC_URL)).map { it.activityInfo.packageName }.toSet()
            query(viewIntent(url))
                .map { it.activityInfo }
                .filter { it.packageName != context.packageName && it.packageName !in browsers && it.packageName != KOPIA }
                .distinctBy { it.packageName }
                .map { AppTarget(it.packageName, it.applicationInfo.loadLabel(pm).toString()) }
        }.getOrDefault(emptyList())
    }

    fun kopiaInstalled(): Boolean = runCatching {
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 33) pm.getPackageInfo(KOPIA, PackageManager.PackageInfoFlags.of(0)) else pm.getPackageInfo(KOPIA, 0)
        true
    }.getOrDefault(false)

    /** Abre en la app real. Devuelve false si no se pudo. */
    fun openInApp(ctx: Context, url: String, pkg: String): Boolean = launch(ctx, viewIntent(url).setPackage(pkg))

    /** Abre el selector de copias de Kopia; con [pkg] solo muestra las copias de esa app. */
    fun openInKopia(ctx: Context, url: String, pkg: String?): Boolean {
        val i = Intent(KOPIA_OPEN_URL, Uri.parse(url)).setPackage(KOPIA)
        if (pkg != null) i.putExtra(KOPIA_EXTRA_PACKAGE, pkg)
        return launch(ctx, i)
    }

    private fun launch(ctx: Context, intent: Intent): Boolean = try {
        if (ctx !is android.app.Activity) intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ctx.startActivity(intent); true
    } catch (_: ActivityNotFoundException) { false } catch (_: SecurityException) { false }

    companion object {
        const val KOPIA = "dev.nerdx.kopia"
        const val KOPIA_OPEN_URL = "dev.nerdx.kopia.action.OPEN_URL"
        const val KOPIA_EXTRA_PACKAGE = "dev.nerdx.kopia.extra.PACKAGE"
        private const val GENERIC_URL = "https://example.invalid/"
    }
}
