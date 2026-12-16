'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { luhn, redactCards, redactBody, maskHeaders, maskBodyText } = require('../src/main/rastro/redact');
const { RastroDb } = require('../src/main/rastro/db');
const { parseHeadersText, headerList } = require('../src/main/rastro/recorder');

test('Luhn y redacción de tarjetas', () => {
  assert.ok(luhn('4242424242424242'));
  assert.ok(!luhn('4242424242424241'));
  assert.equal(redactCards('pago 4242424242424242.').text, 'pago ****4242.');
  assert.equal(redactCards('pedido 1234567890123').text, 'pedido 1234567890123', 'sin Luhn no se toca');
  assert.equal(redactCards('id 42424242424242424242').text, 'id 42424242424242424242', '20 dígitos no es tarjeta');
  const bin = Buffer.from('4242424242424242');
  assert.equal(redactBody(bin, 'application/octet-stream').buf, bin, 'los binarios no se tocan');
  assert.equal(redactBody(bin, 'application/json; charset=utf-8').buf.toString(), '****4242');
});

test('secretos ocultos al mostrar', () => {
  const h = maskHeaders([{ name: 'authorization', value: 'Basic dXNlcjpwYXNz' }, { name: 'X-Api-Key', value: 'k' }, { name: 'Accept', value: 'a' }], false);
  assert.match(h[0].value, /^Basic ‹oculto/);
  assert.match(h[1].value, /‹oculto/);
  assert.equal(h[2].value, 'a');
  assert.equal(maskHeaders([{ name: 'Cookie', value: 'a=1' }], true)[0].value, 'a=1');
  assert.match(maskBodyText('{"refresh_token":"x","nombre":"y"}', false), /"refresh_token":"‹oculto: 1 car.›","nombre":"y"/);
});

test('encabezados crudos: orden, mayúsculas y duplicados', () => {
  const list = parseHeadersText('HTTP/1.1 200 OK\r\nSet-Cookie: a=1\r\nX-Uno: 1\r\nset-cookie: b=2\r\n\r\n');
  assert.deepEqual(list.map((x) => x.name), ['Set-Cookie', 'X-Uno', 'set-cookie']);
  assert.equal(headerList({ 'set-cookie': 'a=1\nb=2' }).length, 2);
});

test('RastroDb: cuerpos por SHA, retención y fijados', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rastro-'));
  const db = new RastroDb(dir);
  const buf = crypto.randomBytes(5000);
  const sha = db.putBody(buf, 'application/octet-stream');
  assert.equal(sha, crypto.createHash('sha256').update(buf).digest('hex'));
  assert.ok(db.readBody(sha).equals(buf));
  db.createCapture({ id: 'c1', name: 'x', startedAt: Date.now(), redact: true });
  for (let i = 1; i <= 12; i++) db.run('INSERT INTO exchanges (captureId, seq, method, url, respBytes, pinned, respBodySha) VALUES (?, ?, ?, ?, ?, ?, ?)', 'c1', i, 'GET', 'http://x/' + i, 10, i === 1 ? 1 : 0, i === 2 ? sha : null);
  const evicted = db.enforceRetention('c1', 5, 1e9);
  assert.equal(evicted, 7);
  assert.equal(db.capture('c1').dropped, 7);
  assert.ok(db.get("SELECT id FROM exchanges WHERE url = 'http://x/1'"), 'lo fijado no se expulsa');
  assert.equal(db.bodyInfo(sha), undefined, 'el cuerpo huérfano se borró');
  db.wipe();
  assert.equal(db.captures().length, 0);
  db.close();
});

test('RastroDb: una base de Kapsula 1.1.0 gana la columna sw al abrirse', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rastro-mig-'));
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(path.join(dir, 'rastro.db'));
  old.exec('CREATE TABLE exchanges (id INTEGER PRIMARY KEY AUTOINCREMENT, captureId TEXT, seq INTEGER, url TEXT)');
  old.exec("INSERT INTO exchanges (captureId, url) VALUES ('c', 'https://a.test/')");
  old.close();
  const db = new RastroDb(dir);
  const row = db.get('SELECT url, sw FROM exchanges');
  assert.equal(row.url, 'https://a.test/');
  assert.equal(row.sw, null);
  db.close();
});
