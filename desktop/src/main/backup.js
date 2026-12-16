'use strict';
// Exportar e importar la configuración de Kapsula en un archivo JSON: contenedores (con su identidad
// y proxy, sin contraseñas), reglas, favoritos, scripts de usuario, sitios con el escudo apagado y
// ajustes. Nunca incluye el token del MCP ni datos de sesión (cookies, contraseñas, historial).
const { newId, applyContainerPatch, DEFAULT_SETTINGS } = require('./store');
const { proxyWithoutCredentials } = require('./identity');
const { normalizeDomain } = require('./urls');

const FORMAT = 'kapsula-backup';
const PRIVATE_SETTINGS = new Set(['mcpToken', 'lastUpdateCheck', 'lastFilterUpdate', 'seeded', 'mcpAgentContainerId', 'mcpContainers', 'mcpUploadDir']);
const SECTIONS = ['containers', 'bookmarks', 'scripts', 'settings'];
const CONTAINER_FIELDS = ['name', 'color', 'icon', 'ua', 'uaCustom', 'lang', 'tz', 'proxyBypass', 'isolated', 'preset'];

function exportData(store, scripts, sections = SECTIONS) {
  const want = new Set(sections);
  const out = { format: FORMAT, version: 1, exportedAt: new Date().toISOString() };
  if (want.has('containers')) {
    out.containers = store.containers.filter((c) => !c.temporary).map((c) => {
      const o = { id: c.id };
      for (const k of CONTAINER_FIELDS) if (c[k] != null) o[k] = c[k];
      if (c.proxy) o.proxy = proxyWithoutCredentials(c.proxy);
      return o;
    });
    const ids = new Set(out.containers.map((c) => c.id));
    out.rules = store.rules.filter((r) => ids.has(r.containerId)).map(({ domain, containerId, includeSubdomains }) => ({ domain, containerId, includeSubdomains }));
  }
  if (want.has('bookmarks')) out.bookmarks = store.bookmarks.map(({ url, title, createdAt }) => ({ url, title, createdAt }));
  if (want.has('scripts') && scripts) out.scripts = scripts.exportAll().scripts.map(({ containers, ...s }) => s);
  if (want.has('settings')) {
    out.settings = {};
    for (const [k, v] of Object.entries(store.settings)) if (!PRIVATE_SETTINGS.has(k) && k in DEFAULT_SETTINGS) out.settings[k] = v;
    out.shield = [...store.data.shield];
  }
  return out;
}

/** Une el respaldo con lo que hay: no borra nada. Devuelve cuántos elementos agregó o actualizó. */
function importData(store, scripts, obj, sections = SECTIONS) {
  if (!obj || obj.format !== FORMAT) throw new Error('El archivo no es un respaldo de Kapsula');
  const want = new Set(sections);
  const n = { containers: 0, rules: 0, bookmarks: 0, scripts: 0, settings: 0 };
  if (want.has('containers') && Array.isArray(obj.containers)) {
    const idMap = new Map();
    for (const raw of obj.containers) {
      if (!raw || typeof raw.name !== 'string') continue;
      const patch = {};
      for (const k of CONTAINER_FIELDS) if (raw[k] != null) patch[k] = raw[k];
      if (typeof raw.proxy === 'string') patch.proxy = raw.proxy;
      let c = (raw.id && store.container(raw.id)) || store.containers.find((x) => x.name === raw.name && !x.temporary);
      if (c) store.updateContainer(c.id, patch);
      else c = store.createContainer(raw.name, typeof raw.color === 'string' ? raw.color : '#00E5FF', typeof raw.icon === 'string' ? raw.icon : 'fingerprint', patch);
      idMap.set(raw.id, c.id);
      n.containers++;
    }
    for (const r of Array.isArray(obj.rules) ? obj.rules : []) {
      const cid = idMap.get(r?.containerId);
      if (cid && store.setRule(String(r.domain || ''), cid, r.includeSubdomains !== false)) n.rules++;
    }
  }
  if (want.has('bookmarks') && Array.isArray(obj.bookmarks)) {
    for (const b of obj.bookmarks) {
      if (!b || typeof b.url !== 'string' || !/^https?:\/\//i.test(b.url) || store.isBookmarked(b.url)) continue;
      store.data.bookmarks.push({ id: newId(), url: b.url, title: String(b.title || b.url).slice(0, 500), createdAt: Number(b.createdAt) || Date.now() });
      n.bookmarks++;
    }
    if (n.bookmarks) store.save('bookmarks');
  }
  if (want.has('scripts') && scripts && Array.isArray(obj.scripts)) n.scripts = scripts.importData({ format: 'kapsula-scripts', scripts: obj.scripts });
  if (want.has('settings') && obj.settings && typeof obj.settings === 'object') {
    for (const [k, v] of Object.entries(obj.settings)) {
      if (PRIVATE_SETTINGS.has(k) || !(k in DEFAULT_SETTINGS)) continue;
      const def = DEFAULT_SETTINGS[k];
      if (Array.isArray(def) ? !Array.isArray(v) : typeof v !== typeof def) continue;
      // El MCP y Rastro no se encienden desde un archivo: eso lo decide el usuario aquí.
      if (/^(mcpEnabled|rastroEnabled|rastroAnyHost|rastroShowSecrets|mcpAllowEval)$/.test(k) && v) continue;
      store.setSetting(k, v);
      n.settings++;
    }
    if (Array.isArray(obj.shield)) {
      const set = new Set(store.data.shield);
      for (const d of obj.shield) {
        const dom = normalizeDomain(String(d || ''));
        if (dom) set.add(dom);
      }
      store.data.shield = [...set].sort();
      store.save('shield');
    }
  }
  return n;
}

module.exports = { exportData, importData, SECTIONS, FORMAT };
