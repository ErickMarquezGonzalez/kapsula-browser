package dev.nerdx.kapsula.adblock

import android.util.Log

/** Enlace JNI con adblock-rust (native/kapsula-adblock). Los handles son punteros nativos. */
object NativeEngine {
    val available: Boolean = try {
        System.loadLibrary("kapsula_adblock")
        true
    } catch (e: Throwable) {
        Log.e("NativeEngine", "No se pudo cargar libkapsula_adblock", e)
        false
    }

    @JvmStatic external fun nativeCreate(lists: Array<String>): Long
    @JvmStatic external fun nativeDeserialize(data: ByteArray): Long
    @JvmStatic external fun nativeSerialize(handle: Long): ByteArray?
    @JvmStatic external fun nativeDestroy(handle: Long)
    @JvmStatic external fun nativeCheck(handle: Long, url: String, sourceUrl: String, requestType: String): Int
    @JvmStatic external fun nativeCosmetic(handle: Long, url: String): Array<String>?
    @JvmStatic external fun nativeHiddenSelectors(handle: Long, classes: Array<String>, ids: Array<String>, exceptions: Array<String>): String?
}
