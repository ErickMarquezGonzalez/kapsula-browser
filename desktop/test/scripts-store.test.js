'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Store } = require('../src/main/store');
const { ScriptManager, matchesUrl, matchesContext } = require('../src/main/scripts');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-'));

test('patrones de sitios de los scripts', () => {
  const s = (sites, exclude = []) => ({ sites, exclude });
  assert.ok(matchesUrl(s(['*']), 'https://x.org/'));
  assert.ok(!matchesUrl(s(['*']), 'file:///x'));
  assert.ok(matchesUrl(s(['youtube.com']), 'https://m.youtube.com/watch?v=1'));
  assert.ok(matchesUrl(s(['bbc.co.uk']), 'https://www.bbc.co.uk/'));
  assert.ok(!matchesUrl(s(['www.ejemplo.com']), 'https://otra.ejemplo.com/'));
  assert.ok(matchesUrl(s(['*.google.*']), 'https://www.google.com.mx/'));
  assert.ok(matchesUrl(s(['ejemplo.com/ruta/*']), 'https://ejemplo.com/ruta/a/b'));
  assert.ok(!matchesUrl(s(['ejemplo.com/ruta/*']), 'https://ejemplo.com/otra'));
  assert.ok(matchesUrl(s(['/\\/watch\\?/']), 'https://youtube.com/watch?v=1'));
  assert.ok(!matchesUrl(s(['ejemplo.com'], ['ejemplo.com/login*']), 'https://ejemplo.com/login'));
});

test('contenedores y pestañas privadas de los scripts', () => {
  assert.ok(matchesContext({ containers: [], private: false }, 'c1', false));
  assert.ok(!matchesContext({ containers: [], private: false }, 'c1', true));
  assert.ok(matchesContext({ containers: [], private: true }, null, true));
  assert.ok(matchesContext({ containers: ['c1'], private: false }, 'c1', false));
  assert.ok(!matchesContext({ containers: ['c1'], private: false }, 'c2', false));
  assert.ok(matchesContext({ containers: ['none'], private: false }, null, false));
});

test('ScriptManager guarda, filtra por página y conserva valores', () => {
  const dir = tmp();
  const store = new Store(dir);
  const sm = new ScriptManager(store);
  const a = sm.upsert({ name: 'A', sites: 'ejemplo.com', code: 'x', runAt: 'ready', mode: 'isolated', containers: [], enabled: true });
  sm.upsert({ name: 'B', sites: 'otro.com', code: 'y', enabled: true });
  assert.deepEqual(sm.forPage('https://www.ejemplo.com/', null, false, true).map((s) => s.name), ['A']);
  sm.setEnabled(a.id, false);
  assert.equal(sm.forPage('https://www.ejemplo.com/', null, false, true).length, 0);
  sm.setValue(a.id, 'n', 3);
  store.flush();
  const again = new ScriptManager(new Store(dir));
  assert.equal(again.list.length, 2);
  assert.equal(again.values(a.id).n, 3);
});

test('Store: contenedores, reglas, favoritos e historial', () => {
  const dir = tmp();
  const store = new Store(dir);
  store.seedContainersIfNeeded();
  assert.ok(store.containers.length >= 4);
  const c = store.createContainer('Juegos', '#FF0000', 'pet');
  assert.equal(store.setRule('https://www.Juegos.com/x', c.id), 'juegos.com');
  assert.equal(store.ruleContainerFor('play.juegos.com'), c.id);
  assert.equal(store.setRule('no valido', c.id), null);
  assert.ok(store.toggleBookmark('https://a.com/', 'A'));
  assert.ok(store.isBookmarked('https://a.com/'));
  store.recordVisit('https://a.com/', 'A', c.id);
  store.recordVisit('https://a.com/', 'A', c.id);
  assert.equal(store.data.history.length, 1, 'visitas seguidas se combinan');
  assert.equal(store.suggest('a.com')[0].url, 'https://a.com/');
  store.deleteContainer(c.id);
  assert.equal(store.ruleContainerFor('juegos.com'), null);
  assert.equal(store.data.history.length, 0);
  store.flush();
  const reloaded = new Store(dir);
  assert.ok(reloaded.isBookmarked('https://a.com/'));
  assert.ok(!reloaded.container(c.id));
});
