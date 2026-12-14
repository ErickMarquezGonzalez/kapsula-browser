package dev.nerdx.kapsula.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import dev.nerdx.kapsula.AppGraph
import dev.nerdx.kapsula.data.db.ContainerEntity
import dev.nerdx.kapsula.data.db.DomainRuleEntity
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

class ContainersViewModel(private val graph: AppGraph) : ViewModel() {
    val containers: StateFlow<List<ContainerEntity>> =
        graph.containers.containers.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val rules: StateFlow<List<DomainRuleEntity>> =
        graph.rules.rules.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    fun create(name: String, color: Long, icon: String) {
        viewModelScope.launch { graph.containers.create(name, color, icon) }
    }

    fun update(id: String, name: String, color: Long, icon: String) {
        viewModelScope.launch { graph.containers.update(id, name, color, icon) }
    }

    /** Cierra sus pestañas, borra el perfil de WebView (todos sus datos) y el contenedor con sus reglas. */
    fun delete(id: String) {
        val tabs = graph.tabs
        tabs.closeWhere { !it.isPrivate && it.containerId == id }
        tabs.deleteProfileWithRetry(graph.profiles.profileNameFor(id))
        viewModelScope.launch { graph.containers.delete(id) }
    }

    fun tabCount(id: String): Int = graph.tabs.tabs.count { !it.isPrivate && it.containerId == id }

    fun addRule(domain: String, containerId: String, onResult: (String?) -> Unit) {
        viewModelScope.launch { onResult(graph.rules.setRule(domain, containerId)) }
    }

    fun removeRule(id: Long) {
        viewModelScope.launch { graph.rules.remove(id) }
    }
}
