# Kapsula

Navegador Android con **contenedores** al estilo de Firefox Multi-Account Containers. Cada contenedor
(Personal, Trabajo, Banca…) tiene sus propias cookies, almacenamiento, caché y service workers, así que
puedes tener varias sesiones del mismo sitio abiertas a la vez en pestañas que conviven en la misma barra.
Favoritos, historial, ajustes, buscador y descargas son comunes.

Sin anuncios, sin rastreo y sin telemetría.

## Funciones
- Contenedores con nombre, color e ícono (perfiles de `androidx.webkit`), más "Sin contenedor".
- Pestañas de distintos contenedores en una misma barra; mantener presionado un enlace para abrirlo en otro contenedor.
- Reglas por dominio: "abrir siempre este sitio en el contenedor X".
- Pestañas privadas con perfil temporal que se borra al cerrarlas.
- Búsqueda (DuckDuckGo por defecto), favoritos, historial con el contenedor de cada visita, descargas.
- Bloqueador de anuncios y rastreadores.
- Restauración de pestañas con su contenedor y suspensión de pestañas ocultas.
- Se puede elegir como navegador predeterminado.

Requiere Android 8.0+. Los contenedores necesitan un Android System WebView con soporte de
perfiles múltiples (versiones recientes); si no lo tiene, Kapsula funciona como navegador normal.

## Compilar
Requisitos: JDK 17+ (probado con 21) y Android SDK con `platforms;android-37.2` y `build-tools;37.0.0`.

```bash
echo "sdk.dir=/ruta/al/android-sdk" > local.properties
./gradlew assembleDebug          # APK de depuración
./gradlew testDebugUnitTest      # pruebas unitarias
```

### Release firmado
Crea `keystore.properties` en la raíz (no se sube a git):

```properties
storeFile=keystore/kapsula-release.jks
storePassword=...
keyAlias=kapsula
keyPassword=...
```

y ejecuta `./gradlew assembleRelease`. El APK queda en `app/build/outputs/apk/release/`.

## Créditos
Listas de filtros: EasyList y EasyPrivacy (© The EasyList authors, GPLv3 / CC BY-SA 3.0).
