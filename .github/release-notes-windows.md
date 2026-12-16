Kapsula para Windows 10/11 (64 bits). Compilado por GitHub Actions a partir del código de este tag.

**Descargas**
- `Kapsula-Setup-<versión>.exe`: instalador por usuario (no pide administrador). Se instala en `%LOCALAPPDATA%\Programs\Kapsula` y puede elegirse como navegador predeterminado.
- `Kapsula-<versión>-portable.exe`: sin instalar.

Los ejecutables no están firmados con certificado de código: la primera vez Windows SmartScreen avisa. Pulsa «Más información» → «Ejecutar de todas formas».

**Qué trae**
- Contenedores (sesiones aisladas), reglas por dominio, pestañas privadas.
- Bloqueador de anuncios y rastreadores con escudo por sitio, bloqueo de ventanas emergentes y botón de limpiar por contenedor.
- Scripts de usuario propios, sin extensiones.
- Servidor MCP opcional para agentes de IA (apagado por defecto; solo en 127.0.0.1, con token).
- Rastro: grabador de tráfico controlado por el agente. Ver `desktop/RASTRO.md`.

Sin anuncios, sin rastreo y sin telemetría.
