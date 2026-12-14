package dev.nerdx.kapsula

import android.app.Application
import android.content.ComponentCallbacks2
import dev.nerdx.kapsula.adblock.FilterUpdateWorker
import kotlinx.coroutines.launch

class KapsulaApp : Application() {
    lateinit var graph: AppGraph
        private set

    override fun onCreate() {
        super.onCreate()
        graph = AppGraph(this)
        graph.scope.launch {
            val wifiOnly = graph.settings.current().filterUpdateWifiOnly
            FilterUpdateWorker.schedule(this@KapsulaApp, wifiOnly, replace = false)
        }
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW && ::graph.isInitialized) {
            graph.tabs.trimMemory()
        }
    }
}
