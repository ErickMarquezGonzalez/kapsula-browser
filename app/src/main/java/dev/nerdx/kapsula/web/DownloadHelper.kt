package dev.nerdx.kapsula.web

import android.app.DownloadManager
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.webkit.MimeTypeMap
import android.webkit.URLUtil
import dev.nerdx.kapsula.data.db.DownloadEntity
import dev.nerdx.kapsula.data.repo.DownloadRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch

class DownloadHelper(
    private val context: Context,
    private val repo: DownloadRepository,
    private val scope: CoroutineScope,
) {
    private val dm get() = context.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    sealed interface Result {
        data class Started(val fileName: String) : Result
        data class Failed(val reason: String) : Result
    }

    fun enqueue(
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimeType: String?,
        cookies: String?,
        referer: String?,
        containerId: String?,
        record: Boolean,
    ): Result {
        val scheme = Uri.parse(url).scheme?.lowercase()
        if (scheme != "http" && scheme != "https") {
            return Result.Failed("No se pueden descargar enlaces $scheme:")
        }
        val type = mimeType?.takeIf { it.isNotBlank() && it != "application/octet-stream" }
            ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(MimeTypeMap.getFileExtensionFromUrl(url))
            ?: mimeType
        val fileName = URLUtil.guessFileName(url, contentDisposition, type)
        return try {
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                setTitle(fileName)
                setDescription(Uri.parse(url).host ?: "")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                type?.let { setMimeType(it) }
                userAgent?.let { addRequestHeader("User-Agent", it) }
                cookies?.takeIf { it.isNotBlank() }?.let { addRequestHeader("Cookie", it) }
                referer?.takeIf { it.startsWith("http") }?.let { addRequestHeader("Referer", it) }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                } else {
                    // Sin permiso de almacenamiento en Android 8/9: carpeta propia de la app.
                    setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, fileName)
                }
            }
            val id = dm.enqueue(request)
            if (record) {
                scope.launch {
                    repo.add(DownloadEntity(systemId = id, url = url, fileName = fileName, mimeType = type, containerId = containerId))
                }
            }
            Result.Started(fileName)
        } catch (e: Exception) {
            Result.Failed(e.message ?: "Error al descargar")
        }
    }

    data class Status(val state: String, val progress: Float?, val uri: Uri?)

    fun status(systemId: Long): Status {
        return try {
            dm.query(DownloadManager.Query().setFilterById(systemId)).use { c ->
                if (!c.moveToFirst()) return Status("Eliminada", null, null)
                val st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                val done = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                val progress = if (total > 0) done.toFloat() / total else null
                when (st) {
                    DownloadManager.STATUS_SUCCESSFUL -> Status("Completada", 1f, dm.getUriForDownloadedFile(systemId))
                    DownloadManager.STATUS_FAILED -> Status("Falló", null, null)
                    DownloadManager.STATUS_PAUSED -> Status("En pausa", progress, null)
                    DownloadManager.STATUS_PENDING -> Status("En espera", null, null)
                    else -> Status("Descargando", progress, null)
                }
            }
        } catch (e: Exception) {
            Status("Desconocido", null, null)
        }
    }

    fun mimeTypeOf(systemId: Long): String? = runCatching { dm.getMimeTypeForDownloadedFile(systemId) }.getOrNull()

    fun remove(systemId: Long) {
        runCatching { dm.remove(systemId) }
    }
}
