package dev.nerdx.kapsula.data.db

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

@Entity(tableName = "containers")
data class ContainerEntity(
    @PrimaryKey val id: String,
    val name: String,
    val color: Long,
    val icon: String,
    val sortOrder: Int = 0,
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "domain_rules", indices = [Index(value = ["domain"], unique = true), Index("containerId")])
data class DomainRuleEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val domain: String,
    val containerId: String,
    val includeSubdomains: Boolean = true,
)

@Entity(tableName = "bookmarks", indices = [Index(value = ["url"], unique = true)])
data class BookmarkEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val url: String,
    val title: String,
    val createdAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "history", indices = [Index("visitedAt"), Index("containerId"), Index("url")])
data class HistoryEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val url: String,
    val title: String,
    /** null = "Sin contenedor". */
    val containerId: String?,
    val visitedAt: Long = System.currentTimeMillis(),
)

@Entity(tableName = "downloads")
data class DownloadEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val systemId: Long,
    val url: String,
    val fileName: String,
    val mimeType: String?,
    val containerId: String?,
    val createdAt: Long = System.currentTimeMillis(),
)

/** Pestañas abiertas (no privadas) para restaurarlas al reabrir la app. */
@Entity(tableName = "tabs")
data class TabEntity(
    @PrimaryKey val id: String,
    val url: String,
    val title: String,
    val containerId: String?,
    val position: Int,
    val selected: Boolean,
)

/** Listas de filtros del bloqueador (incluidas y propias). */
@Entity(tableName = "filter_lists")
data class FilterListEntity(
    @PrimaryKey val id: String,
    val name: String,
    val url: String,
    val enabled: Boolean = true,
    val builtin: Boolean = false,
    val homepage: String? = null,
    val license: String? = null,
    /** Última vez que cambió el contenido descargado (0 = solo la copia incluida). */
    val lastUpdated: Long = 0,
    val lastChecked: Long = 0,
    val etag: String? = null,
    val lastModified: String? = null,
    val lastError: String? = null,
    val sortOrder: Int = 0,
)

/** Sitios (dominio registrable) donde el usuario desactivó el bloqueador. Aplica a todos los contenedores. */
@Entity(tableName = "shield_exemptions")
data class ShieldExemptionEntity(
    @PrimaryKey val domain: String,
    val createdAt: Long = System.currentTimeMillis(),
)
