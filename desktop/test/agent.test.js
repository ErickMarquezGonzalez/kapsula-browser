'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isSensitiveLabel } = require('../src/main/agent-page');
const { AgentHistory } = require('../src/main/agent-history');
const { newer } = require('../src/main/updates');
const { messagesFrom } = require('../src/main/mcp-stdio');

test('botones delicados', () => {
  for (const s of ['Pagar ahora', 'Comprar', 'Eliminar cuenta', 'Publicar', 'Enviar', 'Place order', 'Delete', 'Suscribirse', 'Transferir']) assert.ok(isSensitiveLabel(s), s);
  for (const s of ['Aceptar cookies', 'Iniciar sesión', 'Buscar', 'Repost', 'Siguiente', 'Ver pedido?']) assert.equal(isSensitiveLabel(s), s === 'Ver pedido?', s);
});

test('historial: recorta y oculta secretos', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-'));
  const h = new AgentHistory(dir);
  assert.deepEqual(AgentHistory.summarize({ text: 'clave', tab_id: 'x' }, true), { text: '‹oculto: 5 car.›', tab_id: 'x' });
  assert.equal(AgentHistory.summarize({ url: 'a'.repeat(300) }).url.length, 201);
  for (let i = 0; i < 1005; i++) h.add({ tool: 't' + i });
  assert.equal(h.list().total, 1000);
  assert.equal(h.list({ limit: 1 }).rows[0].tool, 't1004');
  h.flush();
  assert.equal(new AgentHistory(dir).list().total, 1000);
  h.clear();
  assert.equal(h.list().total, 0);
});

test('versiones', () => {
  assert.ok(newer('1.2.0', '1.1.9'));
  assert.ok(newer('windows-v1.10.0', '1.9.0'));
  assert.ok(!newer('1.1.1', '1.1.1'));
  assert.ok(!newer('1.0.9', '1.1.0'));
});

test('puente stdio: JSON y SSE', () => {
  assert.deepEqual(messagesFrom('{"a":1}'), ['{"a":1}']);
  assert.deepEqual(messagesFrom('event: message\ndata: {"b":2}\n\n'), ['{"b":2}']);
  assert.deepEqual(messagesFrom(''), []);
});
