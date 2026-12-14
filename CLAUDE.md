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
