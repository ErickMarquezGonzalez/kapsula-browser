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

## Bloqueador (cambio 1)
- `native/kapsula-adblock`: crate Rust (adblock 0.13.7 sin `single-thread`, así el `Engine` es Send+Sync y se
  consulta desde los hilos de red de WebView) + JNI manual (`jni` 0.21) en lugar de UniFFI: la superficie es de 7
  funciones y evita generar bindings. Gradle ejecuta `cargo ndk` en `preBuild` (`buildRustAdblock`) y empaqueta las
  `.so` desde `app/build/rustJniLibs`. ABIs: arm64-v8a, armeabi-v7a, x86_64 (alineadas a 16 KB en 64 bits).
- El motor compilado se serializa en `filesDir/adblock/engine.dat` con una firma (versión de la app + listas activas
  + tamaño/fecha de cada archivo); si coincide, se deserializa al iniciar (~15 ms en escritorio).
- Tipo de recurso inferido del encabezado Accept y la extensión (WebView no lo expone); `*/*` se trata como script.
- Cosmético: CSS específico del sitio inyectado en `onPageCommitVisible`; genérico vía script de inicio de documento
  (`addDocumentStartJavaScript`) que envía clases/ids por `addWebMessageListener` y recibe el CSS. Una regla por
  selector para que un selector inválido no anule el resto. Scriptlets/redirect resources no se usan (limitación).
- Si la `.so` no carga, se usa `SimpleBlocker` (solo reglas `||dominio^`) con las mismas listas.
- Actualización: WorkManager periódico 7 días, inicial 1 día, Wi-Fi + batería no baja; "Actualizar ahora" usa la red
  disponible. Descarga condicional con ETag / If-Modified-Since; User-Agent genérico "Kapsula".
- `NativeEngineTest` prueba el JNI en la JVM usando la build host (`cargo build --release`) si existe.

## Escudo por sitio (cambio 2)
- La excepción se guarda por dominio registrable aproximado (`UrlUtils.baseDomain`, sin lista PSL completa) en la
  tabla `shield_exemptions` (migración 2→3) y vale para todos los contenedores; copia en memoria
  (`ConcurrentHashMap`) para consultas desde los hilos de red. Desactiva bloqueo de red y cosmético.
- El contador del escudo cuenta solo peticiones de red bloqueadas en la página actual (se reinicia en onPageStarted).
