'use strict';
// Proceso utilitario: compila las listas en un motor serializado sin bloquear la interfaz.
const fs = require('fs');
const { FiltersEngine } = require('@ghostery/adblocker');
const { extract } = require('./popup-rules');
const { ENGINE_CONFIG } = require('./adblock-config');

function build({ files, resourcesPath }) {
  const texts = [];
  for (const f of files) {
    try {
      texts.push(fs.readFileSync(f, 'utf8'));
    } catch {
      /* lista ausente: se omite */
    }
  }
  const all = texts.join('\n');
  const engine = FiltersEngine.parse(all, ENGINE_CONFIG);
  try {
    const res = fs.readFileSync(resourcesPath, 'utf8');
    engine.updateResources(res, String(res.length));
  } catch {
    /* sin recursos: no hay scriptlets */
  }
  const popup = extract(all.split('\n'));
  return { engine: engine.serialize(), popup };
}

if (process.parentPort) process.parentPort.on('message', (e) => {
  try {
    const out = build(e.data);
    process.parentPort.postMessage({ ok: true, engine: out.engine, popup: out.popup });
  } catch (err) {
    process.parentPort.postMessage({ ok: false, error: String((err && err.stack) || err) });
  }
});

module.exports = { build };
