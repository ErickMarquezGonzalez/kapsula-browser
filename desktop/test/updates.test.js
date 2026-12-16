'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const u = require('../src/main/updates');

const rel = (tag, assets = [], extra = {}) => ({ tag_name: tag, html_url: `https://x/${tag}`, assets, ...extra });
const as = (name) => ({ name, browser_download_url: `https://dl/${name}`, size: 10 });

test('newer compara versiones', () => {
  assert.ok(u.newer('1.3.0', '1.2.9'));
  assert.ok(u.newer('windows-v1.10.0', '1.9.0'));
  assert.ok(!u.newer('1.3.0', '1.3.0'));
  assert.ok(!u.newer('1.2.0', '1.3.0'));
});

test('pickLatest elige el release de Windows más nuevo y sus archivos', () => {
  const r = u.pickLatest([
    rel('windows-v1.2.0', [as('Kapsula-Setup-1.2.0.exe')]),
    rel('windows-v1.4.0', [as('Kapsula-Setup-1.4.0.exe'), as('SHA256SUMS.txt'), as('Kapsula-Setup.exe')]),
    rel('windows-v1.5.0', [], { draft: true }),
    rel('windows-v1.6.0', [], { prerelease: true }),
    rel('android-v9.0', []),
  ], '1.3.0');
  assert.strictEqual(r.latest, '1.4.0');
  assert.strictEqual(r.available, true);
  assert.strictEqual(r.setup.name, 'Kapsula-Setup-1.4.0.exe');
  assert.strictEqual(r.sumsUrl, 'https://dl/SHA256SUMS.txt');
  assert.strictEqual(u.pickLatest([], '1.0.0').available, false);
  assert.strictEqual(u.pickLatest([rel('windows-v1.3.0')], '1.3.0').available, false);
});

test('parseSums lee el formato de sha256sum', () => {
  const a = 'a'.repeat(64), b = 'B'.repeat(64);
  const s = u.parseSums(`${a}  Kapsula-Setup-1.4.0.exe\r\n${b} *Kapsula-Setup.exe\nbasura\n`);
  assert.deepStrictEqual(s, { 'Kapsula-Setup-1.4.0.exe': a, 'Kapsula-Setup.exe': 'b'.repeat(64) });
});

test('download verifica el SHA-256 y descarta archivos alterados', async () => {
  const body = crypto.randomBytes(50000);
  const good = crypto.createHash('sha256').update(body).digest('hex');
  let sums = `${good}  Kapsula-Setup-9.9.9.exe\n`;
  let hits = 0;
  const srv = http.createServer((req, res) => {
    if (req.url === '/sums') return res.end(sums);
    hits++;
    res.setHeader('content-length', body.length);
    res.end(body);
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kupd-'));
  fs.writeFileSync(path.join(dir, 'Kapsula-Setup-1.0.0.exe'), 'vieja');
  const info = { setup: { name: 'Kapsula-Setup-9.9.9.exe', url: `${base}/setup`, size: body.length }, sumsUrl: `${base}/sums` };
  try {
    let last = 0;
    const file = await u.download(info, dir, (got) => { last = got; });
    assert.strictEqual(last, body.length);
    assert.deepStrictEqual(fs.readdirSync(dir), ['Kapsula-Setup-9.9.9.exe']);
    assert.ok(fs.readFileSync(file).equals(body));
    await u.download(info, dir); // ya verificado: no vuelve a bajar
    assert.strictEqual(hits, 1);
    fs.rmSync(file);
    sums = `${'0'.repeat(64)}  Kapsula-Setup-9.9.9.exe\n`;
    await assert.rejects(u.download(info, dir), /SHA-256/);
    assert.deepStrictEqual(fs.readdirSync(dir), []);
    await assert.rejects(u.download({ setup: info.setup, sumsUrl: null }, dir), /verificable/);
  } finally {
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
