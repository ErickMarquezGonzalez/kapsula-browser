Kapsula para Windows 10/11 (64 bits). Compilado por GitHub Actions a partir del código de este tag.

**Descargas**
- `Kapsula-Setup.exe` / `Kapsula-Setup-<versión>.exe`: instalador por usuario (no pide administrador). Se instala en `%LOCALAPPDATA%\Programs\Kapsula`, puede elegirse como navegador predeterminado y **se actualiza solo** (desde la 1.3.0; si tienes la 1.2.0, instala esta una vez).
- `Kapsula-<versión>-portable.exe`: sin instalar.

Los ejecutables no están firmados con certificado de código: la primera vez Windows SmartScreen avisa. Pulsa «Más información» → «Ejecutar de todas formas».

**Qué trae**
- Diseño estilo Firefox, claro u oscuro según Windows (Ajustes → Apariencia → Tema).
- Contenedores (sesiones aisladas), reglas por dominio, pestañas privadas.
- Bloqueador de anuncios y rastreadores con escudo por sitio, bloqueo de ventanas emergentes y botón de limpiar por contenedor.
- Por contenedor: identidad (User-Agent, idioma, zona horaria) y proxy. Contenedores temporales y aislamiento listo para Meta, Google, TikTok, Amazon, Microsoft, X y Reddit.
- Espacios, pestañas verticales y paleta de comandos (Ctrl+K). Exportar e importar todo.
- Emulación de dispositivos y red, medir rendimiento, guardar como PDF y guiones (grabar y repetir acciones).
- Interceptar: respuestas falsas permanentes y pausas para editar peticiones a mano.
- Scripts de usuario propios, sin extensiones.
- Se actualiza sola: descarga la versión nueva en segundo plano, comprueba su SHA-256 y la instala al cerrar.
- Servidor MCP opcional para agentes de IA (apagado por defecto; solo en 127.0.0.1, con token), con confirmaciones, historial y «pasarte el control». Varios agentes a la vez en segundo plano, pestañas efímeras, contenedores propios con proxy, cookies, limpiar y cerrar avisos de cookies.
- Rastro: grabador de tráfico controlado por el agente, con visor, búsqueda en cuerpos, comparar, reenviar y copiar como cURL. Ver `desktop/RASTRO.md`.

Sin anuncios, sin rastreo y sin telemetría.
