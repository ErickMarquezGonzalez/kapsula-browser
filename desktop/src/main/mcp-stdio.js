'use strict';
// Puente stdio → MCP HTTP local: «Kapsula.exe --mcp-stdio». Para clientes MCP que solo lanzan
// programas (Claude Desktop y otros) sin instalar Node ni mcp-remote. Lee el puerto y el token de
// los ajustes de Kapsula; Kapsula tiene que estar abierto y con el servidor MCP activado.
// No abre ventanas ni toca los datos del navegador (solo lee data/settings.json).
const fs = require('fs');
const path = require('path');
const http = require('http');
const readline = require('readline');

function readSettings(userData) {
  try {
    return JSON.parse(fs.readFileSync(path.join(userData, 'data', 'settings.json'), 'utf8'));
  } catch {
    return {};
  }
}

function post(port, token, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/mcp', method: 'POST', headers: {
      host: `127.0.0.1:${port}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
      'content-length': Buffer.byteLength(body),
    } }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(10 * 60 * 1000, () => req.destroy(new Error('Sin respuesta de Kapsula')));
    req.end(body);
  });
}

/** Respuestas en SSE (por si el servidor las manda así): se extraen los mensajes JSON. */
function messagesFrom(text) {
  const t = text.trim();
  if (!t) return [];
  if (t.startsWith('{') || t.startsWith('[')) return [t];
  return t.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trim()).filter(Boolean);
}

function run(userData, onExit) {
  const write = (obj) => process.stdout.write((typeof obj === 'string' ? obj : JSON.stringify(obj)) + '\n');
  const errorFor = (msg, message) => {
    const ids = (Array.isArray(msg) ? msg : [msg]).filter((m) => m && m.id != null).map((m) => m.id);
    for (const id of ids) write({ jsonrpc: '2.0', id, error: { code: -32000, message } });
  };
  let pending = 0;
  let ended = false;
  const maybeExit = () => {
    if (ended && pending === 0) onExit();
  };
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', async (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido' } });
    }
    const s = readSettings(userData); // se relee: si el usuario cambia el token, sigue funcionando
    pending++;
    try {
      if (!s.mcpEnabled || !s.mcpToken) throw new Error('El servidor MCP de Kapsula está apagado (Ajustes → Agentes de IA)');
      const res = await post(s.mcpPort || 47321, s.mcpToken, line);
      if (res.status === 401) throw new Error('Token inválido: vuelve a copiar la configuración desde Kapsula');
      if (res.status >= 400) throw new Error(`Kapsula respondió ${res.status}: ${res.text.slice(0, 200)}`);
      for (const m of messagesFrom(res.text)) write(m);
    } catch (e) {
      const offline = e.code === 'ECONNREFUSED';
      errorFor(msg, offline ? 'Kapsula no está abierto o el servidor MCP está apagado' : e.message);
    } finally {
      pending--;
      maybeExit();
    }
  });
  rl.on('close', () => {
    ended = true;
    maybeExit();
  });
}

module.exports = { run, messagesFrom };
