'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/main/store');
const backup = require('../src/main/backup');
const identity = require('../src/main/identity');

const tmpStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-backup-')));

test('el respaldo no lleva contraseñas, token ni contenedores temporales', () => {
  const s = tmpStore();
  s.setSetting('mcpToken', 'secreto-del-token');
  const c = s.createContainer('Trabajo VPN', '#fff', 'work', { proxy: 'socks5://yo:clave@10.0.0.1:1080', tz: 'Europe/Madrid', isolated: true });
  s.createContainer('Temporal 1', '#fff', 'timer', { temporary: true });
  s.setRule('empresa.com', c.id, true);
  s.toggleBookmark('https://kapsula.example/', 'Kapsula');
  const out = backup.exportData(s, null);
  const text = JSON.stringify(out);
  assert.ok(!text.includes('clave') && !text.includes('yo:'), 'sin credenciales del proxy');
  assert.ok(!text.includes('secreto-del-token'), 'sin token del MCP');
  assert.ok(!text.includes('Temporal 1'));
  assert.equal(out.containers.find((x) => x.name === 'Trabajo VPN').proxy, 'socks5://10.0.0.1:1080');
  assert.equal(out.rules[0].domain, 'empresa.com');
  assert.equal(out.bookmarks.length, 1);
});

test('importar une sin duplicar y no enciende el agente', () => {
  const a = tmpStore();
  const c = a.createContainer('Banca', '#0f0', 'money', { lang: 'es-MX' });
  a.setRule('banco.mx', c.id, true);
  a.toggleBookmark('https://banco.mx/', 'Banco');
  const file = backup.exportData(a, null);
  file.settings.mcpEnabled = true;
  file.settings.rastroShowSecrets = true;
  file.settings.mcpToken = 'robado';
  const b = tmpStore();
  b.toggleBookmark('https://banco.mx/', 'Banco');
  const n = backup.importData(b, null, file);
  assert.equal(n.containers, 1);
  assert.equal(n.rules, 1);
  assert.equal(n.bookmarks, 0, 'el favorito ya existía');
  assert.equal(b.settings.mcpEnabled, false);
  assert.equal(b.settings.rastroShowSecrets, false);
  assert.notEqual(b.settings.mcpToken, 'robado');
  assert.equal(b.containers.find((x) => x.name === 'Banca').lang, 'es-MX');
  // Importar dos veces no duplica el contenedor.
  backup.importData(b, null, file);
  assert.equal(b.containers.filter((x) => x.name === 'Banca').length, 1);
  assert.throws(() => backup.importData(b, null, { format: 'otro' }));
});

test('proxy e identidad', () => {
  assert.equal(identity.parseProxy('1.2.3.4:8080').config.proxyRules, '1.2.3.4:8080');
  assert.equal(identity.parseProxy('socks5://h:1080', '*.lan').config.proxyBypassRules, '<local>,*.lan');
  assert.equal(identity.parseProxy('pac+https://x.example/p.pac').config.mode, 'pac_script');
  assert.equal(identity.parseProxy('ftp://h:21'), null);
  assert.equal(identity.parseProxy('http://sinpuerto'), null);
  assert.equal(identity.acceptLanguage('es-MX'), 'es-MX,es;q=0.9,en;q=0.8');
  assert.equal(identity.acceptLanguage('en-US'), 'en-US,en;q=0.9');
  assert.equal(identity.identityOf({ tz: 'No/Existe' }), null);
  assert.equal(identity.identityOf({ ua: 'chrome-mac' }).preset.ch, 'macOS');
  const h = { 'sec-ch-ua-platform': '"Windows"', 'Sec-CH-UA-Mobile': '?0' };
  identity.rewriteHints(h, identity.identityOf({ ua: 'chrome-android' }));
  assert.equal(h['sec-ch-ua-platform'], '"Android"');
  assert.equal(h['Sec-CH-UA-Mobile'], '?1');
});
