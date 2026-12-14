# Kapsula — notas para agentes

Navegador Android con contenedores (perfiles de androidx.webkit). Paquete `dev.nerdx.kapsula`.

## Compilar
- JDK 21, Android SDK en `/opt/android-sdk` (`local.properties`), Gradle wrapper 9.9.4.
- `./gradlew assembleDebug`, `./gradlew testDebugUnitTest`, `./gradlew assembleRelease`.

## Decisiones tomadas (sin confirmación del usuario)
- AGP 9.5 con Kotlin integrado (sin plugin `kotlin-android`), Kotlin 2.4.21, KSP 2.3.15.
- `compileSdk 37.2` porque Compose BOM 2026.12 lo exige; `targetSdk 36` como se pidió.
- Las versiones debug usan sufijo `.debug` para poder convivir con el release.
- Sin navegación de Compose: la pantalla activa es un estado del ViewModel (menos dependencias).
- Arquitectura: `AppGraph` (DI manual) en `KapsulaApp`; `TabManager` vive a nivel de proceso y es dueño de los
  WebViews (creados con `MutableContextWrapper` que apunta a la Activity mientras existe).
- Contenedor ↔ perfil: `kc_<id>`; "Sin contenedor" = perfil `Default`; privadas comparten un perfil `kp_<uuid>`
  por sesión que se borra (con reintentos) al cerrar la última pestaña privada. Perfiles huérfanos se limpian al iniciar.
- Si `MULTI_PROFILE` no está soportado: se muestra un aviso una vez, se ocultan contenedores y pestañas privadas
  (una pestaña "privada" sin perfil propio compartiría cookies, sería engañoso).
- Suspensión: solo el WebView visible + 2 en segundo plano (pausados) siguen vivos; el resto guarda `saveState` y se
  destruye. En `onTrimMemory` se suspenden todos los ocultos.
- Reglas: la regla más específica gana; incluye subdominios. Navegar a un sitio con regla desde otro contenedor abre
  una pestaña nueva en el correcto (si la pestaña está en blanco, solo cambia su contenedor).
- Privacidad: Safe Browsing desactivado (consulta a Google), métricas de WebView desactivadas en el manifiesto,
  cookies de terceros bloqueadas por defecto, sin respaldo en la nube (`allowBackup=false`).
- Descargas con DownloadManager pasando las cookies del perfil del contenedor. En Android 8/9 se guardan en la carpeta
  de la app (sin pedir permiso de almacenamiento). `blob:` y `data:` no se descargan.
- Permisos web (cámara, micrófono, ubicación) se deniegan siempre: no hay UI de permisos por sitio.
- Pruebas de repositorios con DAOs falsos en memoria (sin Robolectric) para mantener las pruebas rápidas.
- No hay emulador con aceleración en el entorno de CI: la app se verificó compilando y con pruebas unitarias.
