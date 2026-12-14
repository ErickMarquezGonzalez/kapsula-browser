package dev.nerdx.kapsula

import android.annotation.SuppressLint
import android.graphics.Bitmap
import android.os.Bundle
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import dev.nerdx.kapsula.ui.theme.KapsulaTheme
import dev.nerdx.kapsula.util.UrlUtils

class MainActivity : ComponentActivity() {
    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val webView = WebView(this).apply { settings.javaScriptEnabled = true; settings.domStorageEnabled = true }
        setContent {
            KapsulaTheme {
                var address by remember { mutableStateOf("") }
                var progress by remember { mutableFloatStateOf(0f) }
                LaunchedEffect(Unit) {
                    webView.webViewClient = object : WebViewClient() {
                        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) { address = url }
                    }
                    webView.webChromeClient = object : android.webkit.WebChromeClient() {
                        override fun onProgressChanged(view: WebView, newProgress: Int) { progress = newProgress / 100f }
                    }
                }
                BackHandler(enabled = true) { if (webView.canGoBack()) webView.goBack() else finish() }
                Column(Modifier.fillMaxSize().systemBarsPadding().imePadding()) {
                    OutlinedTextField(
                        value = address, onValueChange = { address = it }, singleLine = true,
                        modifier = Modifier.fillMaxWidth().padding(8.dp),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = {
                            webView.loadUrl(UrlUtils.toUrl(address, "https://duckduckgo.com/?q=%s"))
                        }),
                    )
                    if (progress in 0.01f..0.99f) LinearProgressIndicator(progress = { progress }, Modifier.fillMaxWidth())
                    AndroidView(factory = { webView }, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}
