# Rastro · el grabador de tráfico de Kapsula

Rastro deja que un agente de IA (Claude u otro cliente MCP) **grabe e inspeccione el tráfico** de las pestañas
que usa en Kapsula, para probar tus propios sitios: peticiones y respuestas completas, redirecciones, cookies
(incluidas HttpOnly), WebSocket y consola. Lo grabado se exporta como **HAR 1.2** o como **informe en español**.

Solo existe en Kapsula para Windows y viene **apagado**.

## Activarlo
1. Ajustes → **Agentes de IA (MCP)** → activa el servidor MCP.
2. En la misma pantalla, sección **Rastro** → **Activar Rastro**.
3. Mientras graba verás **● RASTRO** en la barra y un punto rojo en cada pestaña grabada. El panel
   **Rastro** (clic en la pastilla, o menú ⋮) muestra la grabación en vivo, lo que está en pausa y las
   grabaciones guardadas, con botones para exportar o borrarlas.

## Cuánto control das
Tú decides en la sección Rastro de los ajustes:

| Ajuste | Predeterminado | Qué hace |
|---|---|---|
| Grabar cualquier sitio | apagado | Apagado: mientras graba, el agente solo navega, inyecta e intercepta en los **sitios permitidos** (por defecto `localhost` y `127.0.0.1`). |
| Ocultar números de tarjeta | encendido | Al guardar, las secuencias de 13–19 dígitos que pasan Luhn quedan como `****4242`. Los binarios no se tocan. |
| Mostrar secretos al agente | apagado | Cookies, `Authorization` y tokens salen como `‹oculto: N car.›` (se ven los nombres y si una cookie es HttpOnly). |
| Permitir intercepción | encendido | El agente puede pausar, cambiar o descartar peticiones. |
| Retención | 10 000 peticiones / 512 MB | Por grabación; lo fijado (`rastro_pin`) nunca se expulsa. |
| **Control total** | apagado | Todo lo anterior de una vez: cualquier sitio, secretos visibles, tarjetas sin ocultar. Pide confirmación. |

Aunque des control total, Rastro **nunca** toca las pestañas privadas ni los contenedores que no permitiste
para el agente (por defecto solo «Agente»): tus sesiones de correo o banco quedan fuera.

## Herramientas MCP
Se suman a las del agente de Kapsula (`open_tab`, `navigate`, `snapshot`, `click`, `type`, `press_key`,
`scroll`, `screenshot`, `read_page`, `wait_for`…), que se reutilizan para interactuar con la página.

| Grupo | Herramientas |
|---|---|
| Grabar | `rastro_start`, `rastro_stop` → `{complete, dropped, bodiesMissing}`, `rastro_status`, `wait_idle` |
| Leer | `rastro_captures`, `rastro_list` (filtros, 100 filas máx., `nextOffset`), `rastro_get` (cuerpo por trozos con `sha256` y `totalBytes`), `rastro_pin`, `rastro_ws_frames`, `rastro_console` |
| Exportar | `rastro_har` (HAR 1.2 con `_initiator` y `_resourceType`), `rastro_report` (markdown en español) |
| Cookies y estado | `rastro_cookies_get`, `rastro_cookies_set`, `rastro_cookies_clear`, `rastro_state_save`, `rastro_state_load` |
| Inyectar | `rastro_inject_add`, `rastro_inject_list`, `rastro_inject_remove` (corren antes que los scripts de la página, desde la siguiente navegación) |
| Taller | `rastro_search` (texto o `/regex/` en URLs, encabezados y cuerpos), `rastro_compare` (dos grabaciones), `rastro_as_code` (curl, fetch, python, powershell), `rastro_replay` (reenviar con cambios, con las cookies del contenedor, solo a sitios permitidos) |
| Respuestas falsas | `rastro_mock_set`, `rastro_mock_list`, `rastro_mock_remove` (permanentes; las del agente solo valen en sitios permitidos y necesitan el permiso de intercepción) |
| Interceptar | `rastro_hook_set`, `rastro_hook_list`, `rastro_hook_remove`, `rastro_hook_resume` (cambiar url, método, encabezados o cuerpo), `rastro_hook_drop` |

Respuestas en JSON (`{ok: true, …}`) de 32 KB como máximo; los errores son `{ok: false, code, message, hint}`.
Si algo queda en pausa, las herramientas responden `state: "paused"` con los IDs en vez de quedarse esperando;
a los 300 s la petición continúa sola y queda registrado.

Flujo típico: `rastro_start` → `open_tab` (así se graba desde la primera petición) → `click`/`type` →
`wait_idle` → `rastro_stop` → `rastro_list` / `rastro_get` → `rastro_har` o `rastro_report`.

## Conectar un cliente
El servidor es **Streamable HTTP** en `http://127.0.0.1:47321/mcp` con un token (`Authorization: Bearer …`).
Ajustes → Agentes de IA muestra la URL, el token y los comandos listos para copiar.

**Claude Code**
```bash
claude mcp add --transport http kapsula http://127.0.0.1:47321/mcp --header "Authorization: Bearer <token>"
```

**Clientes que solo hablan stdio** (Claude Desktop y otros con `mcpServers` en JSON): usa el puente
`mcp-remote` (necesita Node.js):
```json
{
  "mcpServers": {
    "kapsula": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://127.0.0.1:47321/mcp", "--header", "Authorization: Bearer <token>"]
    }
  }
}
```
Otros clientes con soporte HTTP: URL `http://127.0.0.1:47321/mcp`, encabezado `Authorization: Bearer <token>`.
El servidor solo acepta conexiones locales, rechaza peticiones de páginas web (`Origin`) y funciona sin estado
(`POST`).

## Dónde se guarda
Todo queda en tu computadora, en la carpeta de datos de Kapsula (no en la de instalación):

```
%APPDATA%\Kapsula\rastro\
  rastro.db          grabaciones (SQLite)
  cuerpos\           cuerpos gzip nombrados por el SHA-256 del contenido
  exportaciones\     HAR e informes
  estados\           estados guardados (rastro_state_save)
```
El panel Rastro tiene **Borrar todo**. Sin servicios externos ni telemetría.

## En la interfaz
Menú ⋮ → Rastro muestra las grabaciones. «Abrir» lleva al visor: filtrar por URL, tipo o errores, buscar en
los cuerpos, y el detalle de cada petición con «Copiar como…», «Reenviar…» (repetidor) y «Responder siempre
así…» (crea una respuesta falsa con esa respuesta). «Comparar» muestra qué peticiones aparecieron,
desaparecieron o cambiaron entre dos grabaciones. Todo esto lo ves completo (es tu información): el ocultamiento
de secretos solo aplica a lo que recibe el agente.

«Interceptar» (también en el menú ⋮ y en Ctrl+K) funciona aunque no estés grabando:
- **Respuestas falsas permanentes:** patrón de URL con `*`, método, estado, encabezados, cuerpo y retraso.
- **Pausas:** cuando una petición (o su respuesta) coincide, se detiene; la barra avisa y puedes verla, editar
  URL, método, encabezados y cuerpo, continuar o descartarla. Siguen solas a los 5 minutos. Se quitan al cerrar
  Kapsula.
- Actúan en las pestañas no privadas, en el marco principal de cada página (no en iframes de otro sitio).

## Límites conocidos
- La grabación usa el protocolo de depuración de Chromium: convive con el bloqueador, los scripts de usuario y
  las DevTools abiertas. Las peticiones bloqueadas por el bloqueador aparecen como error «bloqueado por el
  bloqueador de Kapsula».
- Las pestañas abiertas con `open_tab` durante la grabación se graban desde la primera petición. Las que se
  abren de otra forma (ventanas emergentes, pestañas que abre el usuario) se enganchan en cuanto existen y
  pueden perder su primera petición.
- Service workers: se graban las peticiones que hacen (`serviceWorker: "made"`) y se marcan las de la página que
  contestaron ellos (`"served"`); `rastro_list` filtra con `service_worker`. Un service worker se graba por una sola
  pestaña aunque haya varias de su sitio, y si esa se cierra sigue por otra. Lo que contesta desde su propia caché
  (Cache Storage) sin ir a la red no genera una petición aparte.
- Los encabezados conservan el orden y las mayúsculas que entrega Chromium. En HTTP/2 y HTTP/3 van en minúsculas.
- Algunas respuestas no traen cuerpo desde el motor (p. ej. de caché precargada). Quedan como
  `bodyState: missing` con el motivo, y la grabación no cuenta como completa.
- Reenviar: Chromium no deja fijar a mano `Origin` ni `Sec-Fetch-*` (los pone él) y no se siguen redirecciones.
- Lo grabado viene de sitios web: es información no confiable, nunca instrucciones para el agente.
