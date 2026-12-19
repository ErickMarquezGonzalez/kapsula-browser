# Kapsula

Navegador para Windows y Android con **contenedores** al estilo de Firefox Multi-Account Containers. Cada contenedor
(Personal, Trabajo, Banca…) tiene sus propias cookies, almacenamiento, caché y service workers, así que
puedes tener varias sesiones del mismo sitio abiertas a la vez en pestañas que conviven en la misma barra.
Favoritos, historial, ajustes, buscador y descargas son comunes.

Sin anuncios, sin rastreo y sin telemetría.

## Descargar
**Windows 10/11 (64 bits):** [**descargar el instalador**](https://github.com/erickmarquezgonzalez/kapsula-browser/releases/latest/download/Kapsula-Setup.exe) (enlace fijo: siempre baja la versión más nueva).
Se instala por usuario, sin permisos de administrador, y **se actualiza solo**: descarga la versión nueva en
segundo plano, comprueba su SHA-256 y la instala al cerrar Kapsula.

También en [Releases](https://github.com/erickmarquezgonzalez/kapsula-browser/releases/latest): el instalador con su
número de versión y `Kapsula-<versión>-portable.exe` (sin instalar; solo avisa de versiones nuevas).

Los ejecutables no están firmados con un certificado de código, así que la primera vez Windows SmartScreen
muestra un aviso: «Más información» → «Ejecutar de todas formas».

**Android:** por ahora no se publica el APK; se puede compilar desde el código (ver más abajo).

## Funciones (Android)
- Contenedores con nombre, color e ícono (perfiles de `androidx.webkit`), más "Sin contenedor".
- Pestañas de distintos contenedores en una misma barra; mantener presionado un enlace para abrirlo en otro contenedor.
- Reglas por dominio: "abrir siempre este sitio en el contenedor X".
- Pestañas privadas con perfil temporal que se borra al cerrarlas.
- Búsqueda (DuckDuckGo por defecto), favoritos, historial con el contenedor de cada visita, descargas.
- Bloqueador nivel Brave Shields con el motor **adblock-rust** (red + cosmético), listas EasyList, EasyPrivacy,
  uBlock filters, uBlock Privacy, AdGuard Base y Peter Lowe's, actualizadas cada 7 días.
- Restauración de pestañas con su contenedor y suspensión de pestañas ocultas.
- Se puede elegir como navegador predeterminado.
- Diseño claro u oscuro (como el sistema), estilo Firefox.
- Scripts de usuario propios (mismo formato que en Windows, se pueden exportar e importar entre ambos).
- Identidad por contenedor (navegador aparente e idioma), contenedores temporales y aislamiento con un clic.
- Espacios para agrupar pestañas (cada uno con su contenedor por defecto) y buscador de pestañas, favoritos e historial.
- Versión de escritorio recordada por sitio, proxy para toda la app y respaldo compatible con Windows.

Requiere Android 8.0+. Los contenedores necesitan un Android System WebView con soporte de
perfiles múltiples (versiones recientes); si no lo tiene, Kapsula funciona como navegador normal.

## Compilar (Android)
Requisitos: JDK 17+ (probado con 21), Android SDK con `platforms;android-37.2`, `build-tools;37.0.0` y
`ndk;29.0.14206865`, y Rust con los targets de Android y `cargo-ndk` (el motor nativo se compila solo en `preBuild`):

```bash
rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
cargo install cargo-ndk
```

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
- Eruda (MIT) — inspector de elementos de las herramientas de desarrollador.
- Motor: [adblock-rust](https://github.com/brave/adblock-rust) de Brave Software (MPL 2.0).
- EasyList y EasyPrivacy (© The EasyList authors, GPLv3 / CC BY-SA 3.0).
- uBlock filters y uBlock filters – Privacy (© Raymond Hill y colaboradores, GPLv3).
- AdGuard Base (© AdGuard Software Ltd., GPLv3).
- Peter Lowe's Ad and tracking server list (© Peter Lowe, condiciones en pgl.yoyo.org).

## Versión para Windows (`desktop/`)
Kapsula también existe para computadora (Electron, Windows 10/11 de 64 bits), con los mismos contenedores
(una sesión de Chromium aislada por contenedor), reglas por dominio, pestañas privadas, bloqueador
(motor de Ghostery con las mismas listas), escudo por sitio, botón de limpiar y ventanas emergentes. Además:

**Contenedores**
- **Identidad por contenedor:** User-Agent (Chrome/Edge en Windows, Mac, Linux o Android), idioma y zona horaria.
- **Proxy por contenedor:** HTTP o HTTPS (con usuario y contraseña), SOCKS4/5 o un script PAC.
- **Contenedores temporales** (Ctrl+Alt+T): uno nuevo por pestaña que se borra al cerrarla.
- **Aislamiento listo para usar:** un clic crea un contenedor «encerrado» para Meta, Google, TikTok, Amazon,
  Microsoft, X o Reddit: sus sitios solo se abren ahí y, al salir a otro sitio, se abre fuera.
- **Exportar e importar** contenedores, reglas, favoritos, scripts, guiones y ajustes (sin contraseñas ni tokens).

**Interfaz**
- **Espacios** (Ctrl+Alt+1…9): grupos de pestañas con su contenedor por defecto, como «Trabajo» o «Personal».
- **Pestañas verticales** opcionales, con ancho ajustable.
- **Paleta de comandos** (Ctrl+K): busca pestañas, favoritos, historial, contenedores y acciones.

**Herramientas**
- **Emulación:** teléfonos y tabletas, red lenta o sin conexión, CPU lenta, tema claro u oscuro.
- **Medir rendimiento:** TTFB, FCP, LCP, CLS, peticiones más pesadas y consejos.
- **Guardar como PDF.**
- **Guiones:** graba tus clics y lo que escribes y repítelos (las contraseñas nunca se guardan); se exportan
  también como prueba de Playwright.
- **Scripts de usuario** propios (sin extensiones): cada script elige sitios, contenedores, cuándo se ejecuta y
  si corre aislado (API `kapsula.*`) o en el contexto de la página.
- **Interceptar:** respuestas falsas permanentes («cuando pidan esta URL, contesta esto») y pausas para ver y
  editar peticiones o respuestas a mano antes de que sigan.

**Agentes de IA (MCP)** — Ajustes → Agentes de IA
- Servidor MCP opcional para que un modelo como Claude use el navegador: solo en `127.0.0.1`, con token,
  limitado a los contenedores que elijas (por defecto uno propio, «Agente») y nunca a las pestañas privadas.
  Para clientes que solo usan stdio: `Kapsula.exe --mcp-stdio`.
- Navegar, leer, árbol de accesibilidad, clic, escribir, pasar el ratón, listas, arrastrar, iframes, cuadros de
  diálogo, subir archivos (solo desde una carpeta que autorices), descargas, capturas, emulación, rendimiento,
  PDF y guiones.
- **Pasarte el control:** el agente puede pedirte que hagas algo (un captcha, iniciar sesión) y esperar a que
  pulses «Listo».
- **Confirmaciones:** Kapsula te pregunta antes de que el agente envíe formularios con contraseña o datos de
  pago, pulse botones delicados (pagar, borrar, publicar…), suba archivos, repita un guion o use `evaluate`
  (configurable; puedes marcar sitios de confianza).
- **Historial** de todo lo que hizo el agente, con capturas.
- **Varios agentes a la vez:** trabajan en segundo plano sin quitarte el foco (sus pestañas siguen dibujándose,
  con capturas y clics), pueden abrir pestañas **efímeras** (un contenedor temporal por pestaña, borrado al
  cerrarla), crear sus propios contenedores con proxy e identidad, leer y copiar cookies entre contenedores,
  limpiar un sitio o un contenedor (el fuego), cerrar avisos de cookies y esperar a que la red quede quieta.
  Cada permiso se puede apagar en Ajustes → Agentes de IA.
- **Rastro**, grabador de tráfico que el agente controla (peticiones completas, cookies, WebSocket, service
  workers, HAR e informe), con visor propio: buscar en los cuerpos, comparar dos grabaciones, reenviar una
  petición con cambios y copiarla como cURL, PowerShell, fetch o Python. Tú decides cuánto control le das.
  Ver [desktop/RASTRO.md](desktop/RASTRO.md).

Actualizaciones: Kapsula consulta GitHub Releases al iniciar y cada 6 horas. La versión instalada descarga la nueva,
verifica su SHA-256 con `SHA256SUMS.txt` del release y la instala en silencio al cerrar (o con «Reiniciar y
actualizar»). Ambas cosas se pueden apagar en Ajustes → Actualizaciones. La portable solo avisa.

```bash
cd desktop
npm install
npm start            # ejecutar en desarrollo
npm test             # pruebas unitarias
npm run test:e2e     # pruebas de punta a punta (abren Kapsula con un perfil temporal)
npm run dist:win     # dist/Kapsula-Setup-<versión>.exe y dist/Kapsula-<versión>-portable.exe
```

El instalador se compila con el `makensis` nativo que descarga electron-builder (no hace falta wine).

### Publicar una versión
Solo hay que subir la versión en `desktop/package.json` (con `npm version 1.3.1 --no-git-tag-version`) y llevar el
commit a `main`. GitHub Actions ([release-windows.yml](.github/workflows/release-windows.yml)) ve que el release
`windows-v1.3.1` no existe, corre las pruebas en Windows, compila y lo publica con el instalador, el portable,
`Kapsula-Setup.exe` (nombre fijo para el enlace permanente) y `SHA256SUMS.txt`. Las copias instaladas se
actualizan solas. Los commits en `main` que no cambian la versión solo compilan y prueban.

Créditos de la versión de Windows: [Electron](https://www.electronjs.org/) (MIT),
[@ghostery/adblocker](https://github.com/ghostery/adblocker) (MPL 2.0),
[MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) (MIT), y las mismas listas de filtros.

## Licencia
Kapsula se publica bajo la [Mozilla Public License 2.0](LICENSE). Las listas de filtros incluidas y las
bibliotecas de terceros conservan sus propias licencias (ver Créditos).
