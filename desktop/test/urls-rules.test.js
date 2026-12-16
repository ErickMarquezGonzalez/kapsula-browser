'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { toUrl, host, baseDomain, sameSite, normalizeDomain } = require('../src/main/urls');
const rules = require('../src/main/rules');
const { extract, PopupRules } = require('../src/main/popup-rules');

const DDG = 'https://duckduckgo.com/?q=%s';

test('toUrl distingue direcciones de búsquedas', () => {
  assert.equal(toUrl('ejemplo.com', DDG), 'https://ejemplo.com');
  assert.equal(toUrl('localhost:3000', DDG), 'http://localhost:3000');
  assert.equal(toUrl('192.168.1.1', DDG), 'http://192.168.1.1');
  assert.equal(toUrl('https://a.b/c?d', DDG), 'https://a.b/c?d');
  assert.equal(toUrl('hola mundo', DDG), 'https://duckduckgo.com/?q=hola%20mundo');
  assert.equal(toUrl('kapsula', DDG), 'https://duckduckgo.com/?q=kapsula');
  assert.equal(toUrl('  ', DDG), '');
});

test('dominios', () => {
  assert.equal(host('https://WWW.Ejemplo.com./x'), 'www.ejemplo.com');
  assert.equal(baseDomain('a.b.bbc.co.uk'), 'bbc.co.uk');
  assert.ok(sameSite('https://mail.google.com', 'https://accounts.google.com'));
  assert.ok(!sameSite('https://google.com', 'https://youtube.com'));
  assert.equal(normalizeDomain('https://www.Ejemplo.com/ruta'), 'ejemplo.com');
});

test('reglas: gana la más específica e incluye subdominios', () => {
  const list = [
    { domain: 'google.com', containerId: 'a', includeSubdomains: true },
    { domain: 'mail.google.com', containerId: 'b', includeSubdomains: true },
    { domain: 'solo.com', containerId: 'c', includeSubdomains: false },
  ];
  assert.equal(rules.match('docs.google.com', list).containerId, 'a');
  assert.equal(rules.match('x.mail.google.com', list).containerId, 'b');
  assert.equal(rules.match('www.solo.com', list).containerId, 'c');
  assert.equal(rules.match('sub.solo.com', list), null);
  assert.equal(rules.match('notgoogle.com', list), null);
  assert.ok(rules.isValidDomain('ejemplo.com'));
  assert.ok(!rules.isValidDomain('no valido'));
});

test('reglas $popup de las listas', () => {
  const entries = extract(['||pop.example^$popup', '||terceros.net^$popup,third-party', '||otro.com^$script', '||bad.org^$all', '||x.com/ruta^$popup']);
  const p = new PopupRules(entries);
  assert.ok(p.matches('pop.example', 'sitio.com'));
  assert.ok(p.matches('a.pop.example', 'sitio.com'));
  assert.ok(p.matches('terceros.net', 'sitio.com'));
  assert.ok(!p.matches('terceros.net', 'terceros.net'));
  assert.ok(p.matches('bad.org', 'x.com'));
  assert.ok(!p.matches('otro.com', 'x.com'));
});
