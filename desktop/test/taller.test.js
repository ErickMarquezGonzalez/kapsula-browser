'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { toCode, keyOf } = require('../src/main/rastro/taller');

const req = { method: 'POST', url: "https://api.ejemplo.com/x?q=1&b='2'", headers: [{ name: 'Content-Type', value: 'application/json' }, { name: 'X-Nota', value: "it's" }], body: '{"a":"b\'c"}' };

test('cURL escapa comillas simples y lleva método, encabezados y cuerpo', () => {
  const c = toCode(req, 'curl');
  assert.ok(c.startsWith(`curl 'https://api.ejemplo.com/x?q=1&b='\\''2'\\'''`), c);
  assert.ok(c.includes('-X POST'));
  assert.ok(c.includes(`-H 'X-Nota: it'\\''s'`));
  assert.ok(c.includes(`--data-raw '{"a":"b'\\''c"}'`));
});

test('fetch, Python y PowerShell producen JSON/cadenas válidas', () => {
  const f = toCode(req, 'fetch');
  assert.ok(f.includes(JSON.stringify(req.url)));
  assert.ok(f.includes('"method": "POST"') || f.includes('method: "POST"'));
  assert.match(toCode(req, 'python'), /requests\.(request|post)/);
  const ps = toCode(req, 'powershell');
  assert.match(ps, /Invoke-WebRequest/);
  assert.ok(ps.includes("it''s"), 'PowerShell duplica la comilla simple');
});

test('keyOf agrupa por método, ruta y nombres de parámetros', () => {
  assert.strictEqual(keyOf({ method: 'GET', url: 'https://a.com/p?id=1&t=9' }), keyOf({ method: 'GET', url: 'https://a.com/p?t=3&id=2' }));
  assert.notStrictEqual(keyOf({ method: 'GET', url: 'https://a.com/p' }), keyOf({ method: 'POST', url: 'https://a.com/p' }));
});
