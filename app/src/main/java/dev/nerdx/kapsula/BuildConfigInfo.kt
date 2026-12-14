package dev.nerdx.kapsula

import android.content.Context
import androidx.webkit.WebViewCompat

object BuildConfigInfo {
    fun versionName(context: Context): String =
        runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: "?"

    fun webViewVersion(context: Context): String =
        runCatching { WebViewCompat.getCurrentWebViewPackage(context)?.versionName }.getOrNull() ?: "desconocida"
}
