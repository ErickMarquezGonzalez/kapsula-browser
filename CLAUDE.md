# Kapsula — notas para agentes

Navegador Android con contenedores (perfiles de androidx.webkit). Paquete `dev.nerdx.kapsula`.

## Commits (pedido del usuario)
- Autor: la cuenta del usuario (ya configurada en `git config` local); sin líneas `Co-Authored-By` ni `Claude-Session`.
  El historial se reescribió para que todos los commits sean suyos.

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

## Botón de limpiar (cambio 3)
- `DataCleaner`: "Limpiar este contenedor" cierra sus pestañas, borra cookies (`removeAllCookies`), `WebStorage.deleteAllData`
  (localStorage, IndexedDB, Cache Storage, registros de service workers), permisos de ubicación y la caché HTTP (con un
  WebView temporal del mismo perfil y `clearCache(true)`); además, para perfiles que no son el predeterminado, borra el
  perfil entero con `deleteProfile` (con reintentos mientras siga en uso) y se recrea con el mismo nombre al volver a usarlo.
  `ServiceWorkerController` no permite desregistrar workers, por eso se usa `deleteAllData` + `deleteProfile`.
- "Sin contenedor" usa el perfil `Default`, que no se puede borrar: solo se limpia con las APIs.
- "Limpiar solo este sitio": caduca las cookies del dominio (host, dominio base y www, rutas `/` y las del path actual)
  y `deleteOrigin` para http/https de esos hosts. La caché HTTP no se puede borrar por sitio (limitación).
- La casilla de historial borra el historial del contenedor; en modo "solo este sitio" borra solo las visitas a ese sitio
  dentro del contenedor (decisión: es lo coherente con la opción elegida).
- En una pestaña privada, "limpiar el contenedor" cierra todas las privadas (su perfil temporal se borra).
- La acción real corre detrás de la animación de fuego (a los ~700 ms) para no mostrar la página a medio borrar.

## Entregas
- v1.0 (versionCode 1): fases 1–7, bloqueador simple. v1.1 (versionCode 2): + adblock-rust, escudo por sitio y botón de
  limpiar. Ambas firmadas con el mismo keystore (no versionado); la base de datos migra 1→2→3 al actualizar.
- v1.2 (vc3): ventanas emergentes. v1.3 (vc4): barra seleccionable + herramientas de desarrollador. v1.4 (vc5): enlaces de apps + Kopia.
- v1.5 (vc6): diseño estilo Firefox, scripts de usuario, identidad/temporales/aislamiento, respaldo, proxy, escritorio por sitio, espacios y buscador. Base de datos 3→4.
- Los APK y el keystore se copian a `dist/` (ignorado por git).

## Ventanas emergentes (v1.2, a raíz de un popup de estafa en un sitio de películas)
- adblock-rust descarta las reglas `$popup`; `PopupRules` extrae `||host^$popup[,third-party]` de las listas y se
  guarda junto al motor (`popup-hosts.txt`).
- `onCreateWindow` crea el WebView fuera de la barra; la primera navegación decide (`TabManager.decidePopup`):
  bloqueada si las listas la marcan (`$popup`, `$document`, badware); se abre si es del mismo sitio, viene de un
  enlace real cuyo host coincide con el destino, o el sitio que la abrió está en "permitidos". Si no, barra
  "Ventana emergente bloqueada" con Abrir / Permitir en el sitio. Ajuste "Bloquear ventanas emergentes" (activo).
- Navegaciones de la pestaña principal a sitios bloqueados por `$document` se cancelan con aviso.
- Se añadió la lista "uBlock filters – Badware risks" (sitios de descargas falsas/estafas).
- `ksp.incremental=false`: la caché incremental de KSP se corrompía con AGP 9 al cambiar muchos archivos.

## Barra de direcciones y herramientas de desarrollador (v1.3)
- La barra no permitía seleccionar/copiar: el campo real se movía de lugar en el árbol al enfocarse (se recreaba).
  Ahora siempre está en el mismo sitio (invisible sin foco, con el host encima) y al enfocar aparece una fila
  Copiar / Compartir / Editar / Pegar e ir.
- Menú ⋮ → "Herramientas de desarrollador": panel acoplado bajo la página (Red, Consola, Fuente, Almacén, Info).
  Solo graba mientras está abierto (`DevLog.recording`), máx. 1500 peticiones / 1000 mensajes por pestaña; se vacía en
  cada navegación principal salvo "Conservar". WebView no expone respuestas correctas: solo se ve el código HTTP de
  errores (`onReceivedHttpError`), el resto aparece como "ok". Tipo de recurso aproximado (Accept + extensión).
- Consola: `eval` envuelto para formatear resultados y errores; si la CSP prohíbe eval se ejecuta tal cual con
  `evaluateJavascript`. "Fuente" muestra el DOM actual, no el HTML original descargado.
- Inspector de elementos: Eruda 3.4.3 (MIT) incluido en `assets/devtools` (sin red), inyectado anulando
  define/module/exports para que las páginas con AMD no lo capturen.
- Ajustes → "Depuración remota" (`WebView.setWebContentsDebuggingEnabled`, apagado por defecto) para chrome://inspect.

## Enlaces de apps y Kopia (v1.4, a pedido del usuario vía la sesión de Kopia)
- Al tocar (con gesto) un enlace http/https a OTRO sitio, si una app instalada que no es navegador lo declara
  (`queryIntentActivities` VIEW+BROWSABLE, menos los paquetes que también abren `https://example.invalid/`), se
  cancela la navegación y se muestra una hoja: "Abrir en <App>" / "Abrir en una copia (Kopia)" / "Seguir en Kapsula"
  + casilla "abrir siempre <sitio> en Kapsula" (guardada en DataStore, se quita en Ajustes). Ajuste para apagarlo.
- No se pregunta para enlaces del mismo sitio ni para redirecciones sin gesto (limitación: un acortador que redirige
  a tiktok.com no muestra la hoja).
- Kopia (`dev.nerdx.kopia` ≥ 0.4.2): `Intent("dev.nerdx.kopia.action.OPEN_URL", url).setPackage(kopia)` con
  `extra.PACKAGE` = paquete de la app real si hay una sola. También en el menú largo de un enlace (sin paquete).
- `<queries>` en el manifiesto para ver Kopia y las apps que abren http/https en Android 11+.

## Windows (desktop/, Electron) — a pedido del usuario: Windows, Electron, carpeta desktop/
- Electron 45 + electron-builder 26. Sin frameworks de UI: `src/ui/ui.js` (DOM a mano), `src/main/*` (Node).
- Contenedor = `session.fromPartition('persist:kc_<id>')`; "Sin contenedor" = `persist:kapsula`; privadas comparten
  `kp_<uuid>` en memoria por sesión. Cada pestaña es un `WebContentsView`.
- La vista de la página se dibuja encima de la UI: para menús y paneles se oculta la vista y se muestra una captura
  difuminada (`overlay`).
- Bloqueador: @ghostery/adblocker-electron (MPL 2.0), no adblock-rust (no hay binding mantenido para Electron).
  `enableBlockingInSession` no sirve con varias sesiones (registra los mismos handlers IPC): se registra a mano el
  preload de Ghostery por sesión y un solo handler IPC. Motor compilado en un `utilityProcess` y serializado en
  `userData/adblock/engine.bin`. Documentos `||host^$document/all` bloqueados con aviso "Continuar" (estilo uBO).
  El cosmético genérico no se aplica en IPs ni `localhost` (lo decide el motor).
- Scripts de usuario: sistema propio, NO compatible con Tampermonkey (pedido explícito). Se ejecutan desde el preload de
  página con `webFrame.executeJavaScriptInIsolatedWorld` (aislado, API `kapsula.*` vía CustomEvents con nombre secreto
  por página) o `executeJavaScript` (contexto de la página). Patrones: `ejemplo.com` incluye subdominios, `www.x` es
  exacto, `*`, `*.x`, `x/ruta/*`, `google.*`, `/regex/`. Importados entran desactivados.
- MCP: Streamable HTTP sin estado en 127.0.0.1 (puerto 47321), token Bearer con comparación en tiempo constante,
  se rechazan peticiones con Origin y Host distinto (anti DNS-rebinding). Apagado por defecto. Contenedor "Agente"
  propio; nunca pestañas privadas; `evaluate` solo si se activa. Las pestañas usadas por el agente muestran 🤖 20 s.
- Instalador: wine no funciona en el contenedor de CI (segfault), y electron-builder necesita wine para su NSIS.
  Por eso electron-builder solo hace el portable (y `win-unpacked`, con ícono y metadatos sin wine) y
  `build/make-installer.js` compila `build/kapsula.nsi` con el makensis nativo de la caché. Instalación por usuario
  (sin admin) en `%LOCALAPPDATA%\Programs\Kapsula`, registra Capabilities/URLAssociations para aparecer como navegador.
- Sin firma de código (no hay certificado): SmartScreen avisará la primera vez ("Más información → Ejecutar de todas formas").
- No se pudo ejecutar en Windows real: verificado en Linux con xvfb (aislamiento de cookies, scripts, bloqueo cosmético,
  MCP de punta a punta) y pruebas unitarias (`npm test`).

## Rastro (grabador de tráfico, solo Windows) — encargo del usuario vía otra sesión, adaptado a la marca
- Nombre de marca «Rastro»: código en `desktop/src/main/rastro/`, datos en `%APPDATA%\Kapsula\rastro\`
  (`rastro.db`, `cuerpos/`, `exportaciones/`, `estados/`), herramientas `rastro_*`. Doc de usuario: `desktop/RASTRO.md`.
- Se amplía el servidor MCP existente (no hay servidor aparte ni adb). Guía original pedía TypeScript/better-sqlite3/
  vitest: se mantuvo JS + `node:test` del proyecto y se usa `node:sqlite` (integrado en Electron 45), sin módulos nativos
  que compilar para Windows.
- Captura con `webContents.debugger` (CDP). Una pestaña sin página no responde a `Network.enable`: `Rastro.openTab`
  carga `about:blank`, engancha y luego navega (y limpia el historial). Page/Runtime/Log se piden sin esperar.
  iframes de otro proceso con `Target.setAutoAttach` (flatten, pausados hasta enganchar).
- Permisos (pedido del usuario: que pueda dar control absoluto o no): ajustes por separado (cualquier sitio, ocultar
  tarjetas, mostrar secretos, intercepción, retención) + «Control total» con confirmación. Ni con control total se tocan
  pestañas privadas ni contenedores no permitidos para el agente.
- Tarjetas se redactan al guardar (el SHA es del contenido guardado); secretos se ocultan al mostrar/exportar.
- Intercepción con `Fetch` de CDP solo con reglas activas y en sitios permitidos; pausadas no bloquean (state: paused),
  continúan solas a los 300 s; al detener, todo lo pausado continúa.
- Service workers (1.1.1, a pedido del usuario): llegan por el auto-attach de la pestaña (`service_worker`) y se graban
  como un iframe. Uno solo lo graba la primera pestaña que lo ve; las demás quedan de reserva y toman el relevo cuando
  esa lo suelta (`Target.detachedFromTarget` llega antes que el cierre de la pestaña). Columna `exchanges.sw`:
  `made` (la hizo el SW) / `served` (la página la pidió y el SW la contestó; ya no cuenta como `fromCache`).
  Migración: `ALTER TABLE` si falta la columna. El script del propio SW (`sw.js`) aparece como `made`.
- Prueba e2e real por MCP HTTP: `npm run test:e2e` (50 comprobaciones; en Linux con xvfb).

## Windows 1.2.0 (a pedido del usuario: «todas las mejoras posibles» + lista elegida; sin panel lateral de IA)
- Depuración compartida (`cdp.js`): un solo cliente de `webContents.debugger` por pestaña con dueños
  (mcp, rastro, identity, emulation, perf, interceptor); se suelta al irse el último.
- Identidad por contenedor por CDP (`Emulation.setUserAgentOverride` con acceptLanguage ponderado y
  userAgentMetadata, locale y zona horaria) + `ses.setUserAgent` y Client Hints reescritos. Una pestaña nueva
  carga about:blank primero (CDP no responde sin página). No se ofrece ubicación falsa: los permisos de ubicación
  siempre se niegan. No es anti-detección (pedido de no evadir protecciones anti-bot).
- Proxy por contenedor con `ses.setProxy`; credenciales con `app.on('login')`, no se exportan. `<local>` siempre exento.
- Temporales: no se guardan en la sesión ni en «cerradas»; se borran al cerrar su última pestaña y al iniciar.
- Aislamiento: preset con dominios; navegar fuera (sin redirección) abre una pestaña sin contenedor.
- Respaldo `kapsula-backup`: importar fusiona y nunca enciende MCP, Rastro ni permisos.
- Espacios: `tab.spaceId`; cada espacio puede tener contenedor por defecto. Paleta Ctrl+K con búsqueda difusa.
- Herramientas: emulación por CDP (ancho real = `screen.width`; sin meta viewport innerWidth es 980), medir
  con la página visible (oculta no registra FCP/LCP), PDF con `printToPDF`, guiones grabados desde el preload
  (clics en campos de texto no se graban; contraseñas nunca) y exportables a Playwright.
- Interceptor (`interceptor.js`): reglas de respuesta falsa en `settings.responderRules` y pausas en memoria con
  `Fetch` de CDP. Un solo dominio Fetch por pestaña: si Rastro graba la pestaña, Rastro incluye los patrones y
  delega en `interceptor.handles()`. No cubre iframes de otro proceso en pestañas no grabadas (limitación).
- Reenviar (`taller.js`): `ses.fetch` con `redirect: manual`; se quitan `Origin` y `Sec-Fetch-*` (Chromium los
  rechaza). Comparar agrupa por método + origen + ruta + nombres de parámetros.
- MCP: diálogos, subir archivos solo desde una carpeta autorizada, descargas, hover/select/drag/iframes,
  `ask_user`/`wait_user`, confirmaciones configurables, historial con capturas, puente `--mcp-stdio`.
- Actualizaciones: consulta GitHub Releases (tag `windows-v*`). Desde 1.3.0 ver «Actualización automática».
- Pruebas e2e: `npm run test:e2e` (Rastro 50, agente 35, funciones 89 en 1.2.0).

## Windows 1.3.0 — control para varios agentes (pedido del usuario, lista de 8 mejoras)
- Segundo plano: `front()` ya no selecciona la pestaña (ajuste `mcpBringToFront`, apagado). Las pestañas del agente que
  no se ven quedan dentro de un `View` de 1×1 px en la ventana (`tabs.keepPainting`, 10 min sin uso): Chromium las
  dibuja a tamaño completo (capturas, clics CDP, rAF). Probado: una vista fuera de la ventana o en una ventana oculta /
  fuera de pantalla NO se dibuja (capturePage vacía = el bug de «0 bytes»); `incrementCapturerCount` ya no existe.
- `screenshot`: capturePage y, si sale vacía, `Page.captureScreenshot` (con tope de 8 s; minimizada puede no haber cuadro).
- `open_tab {ephemeral, proxy, foreground}`: contenedor `temporary` + `agent`; se borra al cerrar la pestaña.
- Contenedores `agent: true` (create_container): siempre permitidos para el agente; set_proxy/delete_container solo
  en esos y en «Agente». Ajuste `mcpManageContainers` (encendido); las efímeras siempre se permiten.
- `get_cookies`/`set_cookies` en contenedores permitidos (incluye httpOnly), ajuste `mcpCookies` (encendido).
- `clear_storage {site|container}`: site = `cleaner.clearSite`; container = `wipeSession` + recargar sus pestañas, con
  aprobación (kind `clear`) salvo contenedores del agente o temporales.
- `accept_cookies`: selectores de gestores conocidos + texto en varios idiomas dentro de algo con pinta de aviso, en
  todos los marcos (`framesInSubtree`, mundo principal, `el.click()`).
- `wait_for` devuelve `{found, reason}` sin excepción (también gone/visible/url_includes); `wait_network_idle` cuenta
  peticiones del marco principal por CDP Network (ignora WebSocket/EventSource y las abiertas más de 15 s).
- Pruebas: funciones e2e 131 (incluye todo lo anterior; 1.3.1 comprueba que Ajustes se dibuje).

## Actualización automática (1.3.0, pedido del usuario: no publicar a mano)
- Publicar = subir la versión en `desktop/package.json` en `main`: el workflow crea el release `windows-v<v>` si no
  existe (tag sobre ese commit) con Setup versionado, portable, `Kapsula-Setup.exe` (enlace fijo
  `releases/latest/download/Kapsula-Setup.exe`) y `SHA256SUMS.txt`. Un tag manual sigue funcionando.
- La app instalada (win32, empaquetada, no portable) consulta cada 6 h, descarga a `userData/actualizaciones`,
  verifica el SHA-256 contra `SHA256SUMS.txt` (sin él no instala) y lanza `Kapsula-Setup-<v>.exe /S` en
  `before-quit` (o `/S /RELAUNCH` con «Reiniciar y actualizar»). El NSIS en silencio espera hasta 30 s al cierre,
  luego `taskkill`, y no recrea el acceso del escritorio. La portable solo avisa.
- `checkUpdates`/`autoUpdate` se encienden una vez para todos al llegar a 1.3.0 (`updatesAuto130`).
- La 1.2.0 no tiene actualizador: quien la tenga debe instalar 1.3.0 a mano una vez.
- Sin firma de código: la actualización silenciosa no muestra SmartScreen (el instalador lo lanza la app), pero no
  se pudo probar en un Windows real.

## Windows 1.4.0 — diseño estilo Firefox (pedido del usuario: «se ve muy hacker, algo más normal tipo Firefox»)
- Tokens Photon en `ui.css` (`--frame`, `--toolbar`, `--field`, `--surface`, `--hover`, `--accent`…) con
  `@media (prefers-color-scheme: dark)`; `--neon`/`--cyan` quedan como alias. Letra Segoe UI; monoespaciada solo para
  código (`.mono`, `code-view`, tablas de Rastro).
- Ajuste `theme` (`system`/`light`/`dark`) → `nativeTheme.themeSource`; en `nativeTheme.updated` se cambian
  `setTitleBarOverlay` y el fondo de la ventana. Las páginas web también reciben ese esquema de color.
- Ya no se tiñe el acento con el color del contenedor; la línea de color en la pestaña solo aparece en contenedores
  y privadas.
- Colores de contenedor estilo Firefox; migración única `palette140` cambia los neón guardados por su equivalente.
- Ícono nuevo (cápsula) en `build/icon.svg` → `icon.png`/`icon.ico` (renderizado con Electron: no hay rsvg aquí) y
  `src/ui/logo.svg` en la página de inicio. Android conserva su diseño propio (no se tocó).


## Android 1.5 (pedido del usuario: diseño nuevo, scripts, identidad y demás; sin agentes/MCP en el celular)
- Diseño: tokens en `ui/theme/Theme.kt` (`object K` con getters sobre `mutableStateOf(dark)`, así todo recompone al
  cambiar de tema). Ajuste `theme` (system/light/dark). Letra normal; monoespaciada solo en código (`Code`).
  Paleta de contenedores de Firefox; migración única `palette15` cambia los neón guardados. Ícono nuevo (cápsula).
- Migración Room 3→4: `containers` + `userAgent`, `language`, `temporary` (DEFAULT 0), `isolated`; `tabs.spaceId`;
  tablas `user_scripts` y `script_values`. El SQL se copió del esquema exportado (`schemas/…/4.json`).
- Scripts de usuario: mismo formato que Windows (`kapsula-scripts`; los importados entran desactivados y para
  todos los contenedores). Cada script se registra con `addDocumentStartJavaScript` en dos partes: cabecera
  (`assets/userscripts/head.js`: patrones de sitio, API `kapsula.*`) y cuerpo con el código del usuario, así un error
  de sintaxis solo rompe ese script (el registro final lo informa). Corre aunque la CSP prohíba eval.
  Canal: `addWebMessageListener` con nombre aleatorio por proceso + token por registro; el registro final borra el
  objeto de `window` antes de que corra la página. Límites: corre en el mundo de la página (no aislado),
  `kapsula.fetch` es el fetch normal (respeta CORS, a propósito), `openTab` y `copy` con límite de frecuencia.
  `kapsula.menu` aparece en el menú ⋮. Los cambios de `storage` se ven en otras pestañas al recargar.
- Identidad: User-Agent por contenedor (presets de Windows o personalizado) e idioma (navigator.language(s) por
  script de inicio + Accept-Language en las cargas de documento: las navegaciones GET principales se vuelven a pedir
  con la cabecera). Subrecursos y fetch siguen con el idioma del sistema (limitación). Sin zona horaria (WebView no
  lo permite). Cambiar la identidad recrea los WebViews de ese contenedor.
- Temporales: desde el selector de contenedor; no se guardan en la sesión, se borran (perfil incluido) al cerrar su
  última pestaña y al iniciar la app.
- Aislamiento: `isolated = "1"`; los presets (Facebook, Google, TikTok, Amazon, Microsoft, X, Reddit) crean el
  contenedor y reglas para sus dominios. Navegar (sin redirección) a un sitio sin regla abre una pestaña sin contenedor.
- Versión de escritorio por sitio (`desktopSites`, dominio base): al navegar a otro sitio se cambia el User-Agent y la
  navegación se vuelve a pedir para que ya lo lleve.
- Proxy para toda la app con `ProxyController` (PROXY_OVERRIDE). Autenticación solo para proxies HTTP
  (`onReceivedHttpAuthRequest`); SOCKS con usuario no se puede. Credenciales en DataStore, nunca en el respaldo.
- Respaldo `kapsula-backup` compatible con Windows (colores como #RRGGBB, `ua`/`uaCustom`, `lang`, `isolated`);
  importar fusiona y no borra nada.
- Espacios: JSON en ajustes (`spacesJson`, `activeSpace`); la barra y el selector muestran solo el espacio activo;
  `openTab()` sin contenedor explícito usa el del espacio (`SPACE_DEFAULT`). "Cerrar todas" cierra solo el espacio.
  Buscador (menú ⋮ o lupa del selector): pestañas de todos los espacios, favoritos e historial.
- Sin emulador en el entorno: verificado compilando, con pruebas unitarias y la cabecera de scripts probada en Node.
