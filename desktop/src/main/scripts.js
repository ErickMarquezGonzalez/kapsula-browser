'use strict';
// Scripts de usuario de Kapsula: sistema propio (no compatible con Tampermonkey). Cada script se
// configura con campos (sitios, momento, modo, contenedores) y usa la API `kapsula.*`.
const crypto = require('crypto');

const RUN_AT = ['start', 'ready', 'load'];
const MODES = ['isolated', 'page'];

function escapeRe(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Convierte un patrón de sitio en una función que prueba una URL.
 *  - "*"                    todas las páginas http/https
 *  - "ejemplo.com"          ese dominio y sus subdominios, cualquier ruta
 *  - "*.ejemplo.com"        igual que el anterior
 *  - "www.ejemplo.com"      solo ese host exacto
 *  - "ejemplo.com/ruta/*"   host (y subdominios) + ruta con comodines
 *  - "/expresión/i"         expresión regular contra la URL completa
 */
function compilePattern(raw) {
  const p = String(raw || '').trim();
  if (!p) return null;
  if (p === '*' || p === '*://*/*') return (u) => /^https?:/i.test(u.href);
  const re = /^\/(.+)\/([a-z]*)$/i.exec(p);
  if (re) {
    try {
      const rx = new RegExp(re[1], re[2].replace(/[gy]/g, ''));
      return (u) => rx.test(u.href);
    } catch {
      return null;
    }
  }
  let s = p.replace(/^[a-z*]+:\/\//i, '');
  const slash = s.indexOf('/');
  let hostPart = (slash < 0 ? s : s.slice(0, slash)).toLowerCase();
  const pathPart = slash < 0 ? null : s.slice(slash);
  let anySub = false;
  if (hostPart.startsWith('*.')) {
    anySub = true;
    hostPart = hostPart.slice(2);
  } else if (!hostPart.startsWith('www.') && !hostPart.includes('*')) {
    anySub = true; // "ejemplo.com" incluye subdominios; "www.ejemplo.com" es exacto
  }
  let hostSrc = hostPart.split('*').map(escapeRe).join('[^.]*');
  if (hostPart.endsWith('.*')) hostSrc = hostSrc.slice(0, -'\\.[^.]*'.length) + '(\\.[^.]+)+'; // "google.*" = cualquier sufijo
  const hostRx = hostPart === '*' ? null : new RegExp('^' + hostSrc + '$');
  const pathRx = pathPart ? new RegExp('^' + pathPart.split('*').map(escapeRe).join('.*') + '$') : null;
  return (u) => {
    if (!/^https?:/i.test(u.href)) return false;
    const h = u.hostname.toLowerCase();
    if (hostRx) {
      let ok = hostRx.test(h);
      if (!ok && anySub) {
        const parts = h.split('.');
        for (let i = 1; i < parts.length - 1 && !ok; i++) ok = hostRx.test(parts.slice(i).join('.'));
      }
      if (!ok) return false;
    }
    return pathRx ? pathRx.test(u.pathname + u.search) : true;
  };
}

function matchesUrl(script, href) {
  let u;
  try {
    u = new URL(href);
  } catch {
    return false;
  }
  const inc = (script.sites || []).map(compilePattern).filter(Boolean);
  if (!inc.some((f) => f(u))) return false;
  const exc = (script.exclude || []).map(compilePattern).filter(Boolean);
  return !exc.some((f) => f(u));
}

/** containers: [] = todos; si no, ids de contenedor, "none" (sin contenedor). private: también en privadas. */
function matchesContext(script, containerId, isPrivate) {
  if (isPrivate) return !!script.private;
  const list = script.containers || [];
  if (!list.length) return true;
  return list.includes(containerId || 'none');
}

function normalize(input, existing = {}) {
  const lines = (v) => (Array.isArray(v) ? v : String(v || '').split('\n')).map((x) => String(x).trim()).filter(Boolean);
  return {
    id: existing.id || crypto.randomUUID(),
    name: String(input.name ?? existing.name ?? '').trim() || 'Script sin nombre',
    description: String(input.description ?? existing.description ?? '').trim(),
    sites: lines(input.sites ?? existing.sites ?? []),
    exclude: lines(input.exclude ?? existing.exclude ?? []),
    runAt: RUN_AT.includes(input.runAt) ? input.runAt : existing.runAt || 'ready',
    mode: MODES.includes(input.mode) ? input.mode : existing.mode || 'isolated',
    allFrames: !!(input.allFrames ?? existing.allFrames),
    containers: Array.isArray(input.containers) ? input.containers.map(String) : existing.containers || [],
    private: !!(input.private ?? existing.private),
    enabled: input.enabled ?? existing.enabled ?? true,
    code: String(input.code ?? existing.code ?? ''),
    createdAt: existing.createdAt || Date.now(),
    updatedAt: Date.now(),
    lastError: existing.lastError || null,
  };
}

const TEMPLATE = `// Se ejecuta en los sitios elegidos. API disponible (modo aislado):
//   kapsula.css(texto)                 inserta CSS en la página
//   kapsula.storage.get(clave, defecto) / .set(clave, valor) / .remove(clave) / .keys()
//   await kapsula.fetch(url, { method, headers, body })  -> { status, headers, text, json() }
//   kapsula.notify(texto)              aviso en Kapsula
//   kapsula.openTab(url)               pestaña nueva en el mismo contenedor
//   kapsula.copy(texto)                copia al portapapeles
//   kapsula.menu(nombre, funcion)      comando en el botón de scripts de la barra
//   kapsula.waitFor(selector)          promesa que espera a que aparezca un elemento
//   kapsula.info                       { script, url, container }

kapsula.css(\`
  /* ejemplo: ocultar un banner */
  .banner { display: none !important; }
\`);
`;

class ScriptManager {
  constructor(store) {
    this.store = store;
    this.data = {
      scripts: store.read('scripts', []),
      values: store.read('script-values', {}),
    };
    store.data.scripts = this.data.scripts;
    store.data.scriptValues = this.data.values;
  }

  get list() {
    return this.data.scripts;
  }

  save() {
    this.store.data.scripts = this.data.scripts;
    this.store.save('scripts');
  }

  saveValues() {
    this.store.data.scriptValues = this.data.values;
    this.store.save('scriptValues', 'script-values', 800);
  }

  get(id) {
    return this.data.scripts.find((s) => s.id === id) || null;
  }

  upsert(input) {
    const existing = input.id ? this.get(input.id) : null;
    const s = normalize(input, existing || {});
    if (existing) Object.assign(existing, s, { lastError: null });
    else this.data.scripts.push(s);
    this.save();
    return existing || s;
  }

  setEnabled(id, enabled) {
    const s = this.get(id);
    if (!s) return;
    s.enabled = !!enabled;
    this.save();
  }

  remove(id) {
    this.data.scripts = this.data.scripts.filter((s) => s.id !== id);
    delete this.data.values[id];
    this.save();
    this.saveValues();
  }

  setError(id, message) {
    const s = this.get(id);
    if (!s) return;
    s.lastError = message ? { message: String(message).slice(0, 2000), at: Date.now() } : null;
    this.save();
  }

  values(id) {
    return this.data.values[id] || {};
  }

  setValue(id, key, value) {
    if (!this.get(id)) return;
    const v = (this.data.values[id] ||= {});
    if (value === undefined) delete v[key];
    else v[key] = value;
    this.saveValues();
  }

  /** Scripts que corresponden a una URL en un contexto (contenedor, privada, marco). */
  forPage(href, containerId, isPrivate, isTop) {
    if (!this.store.settings.userScripts) return [];
    return this.data.scripts.filter((s) => s.enabled && (isTop || s.allFrames) && matchesContext(s, containerId, isPrivate) && matchesUrl(s, href));
  }

  exportAll(ids) {
    const list = this.data.scripts.filter((s) => !ids || ids.includes(s.id));
    return { format: 'kapsula-scripts', version: 1, exportedAt: new Date().toISOString(), scripts: list.map(({ lastError, ...s }) => s) };
  }

  importData(obj) {
    if (!obj || obj.format !== 'kapsula-scripts' || !Array.isArray(obj.scripts)) throw new Error('El archivo no es una exportación de scripts de Kapsula');
    let n = 0;
    for (const raw of obj.scripts) {
      const s = normalize({ ...raw, containers: [] }, {});
      s.enabled = false; // se importan desactivados para revisarlos antes
      this.data.scripts.push(s);
      n++;
    }
    this.save();
    return n;
  }
}

module.exports = { ScriptManager, compilePattern, matchesUrl, matchesContext, normalize, TEMPLATE };
