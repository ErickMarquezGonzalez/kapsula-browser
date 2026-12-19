'use strict';
// Almacenamiento local en archivos JSON (escritura atómica y diferida). Un solo perfil de usuario:
// favoritos, historial, ajustes, contenedores, reglas y descargas se comparten entre contenedores.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { normalizeDomain } = require('./urls');
const rules = require('./rules');

const DEFAULT_SETTINGS = {
  searchEngine: 'DUCKDUCKGO',
  theme: 'system',
  customSearch: '',
  adBlock: true,
  blockPopups: true,
  popupAllowed: [],
  restoreTabs: true,
  javascript: true,
  blockThirdPartyCookies: true,
  lastFilterUpdate: 0,
  seeded: false,
  zoomDefault: 1,
  userScripts: true,
  mcpEnabled: false,
  mcpPort: 47321,
  mcpToken: '',
  mcpAgentContainerId: '',
  mcpContainers: [],
  mcpAllowEval: false,
  mcpBringToFront: false, // el agente trabaja en segundo plano sin robar el foco
  mcpManageContainers: true, // crear/configurar/borrar SUS contenedores
  mcpCookies: true, // leer y escribir cookies de los contenedores permitidos
  mcpConfirm: 'sensitive', // sensitive | all | never
  mcpConfirmTrusted: [],
  mcpUploadDir: '',
  mcpHistory: true,
  mcpHistoryShots: false,
  checkUpdates: true, // consulta GitHub Releases cada 6 h (pedido del usuario: que se actualice sola)
  autoUpdate: true, // descarga, verifica (SHA-256) e instala al cerrar; solo la versión instalada
  lastUpdateCheck: 0,
  // Rastro (grabador de tráfico para agentes)
  spaces: [{ id: 'principal', name: 'Principal', color: '#37ADFF', containerId: null }],
  currentSpace: 'principal',
  verticalTabs: false,
  sideTabsWidth: 240,
  responderRules: [],
  rastroEnabled: false,
  rastroHosts: ['localhost', '127.0.0.1'],
  rastroAnyHost: false,
  rastroRedactCards: true,
  rastroShowSecrets: false,
  rastroIntercept: true,
  rastroMaxExchanges: 10000,
  rastroMaxMB: 512,
};

const MAX_HISTORY = 20000;
const MAX_DOWNLOADS = 500;

const newId = () => crypto.randomUUID();

/** Campos opcionales de un contenedor: identidad, proxy, aislamiento y temporal. */
function applyContainerPatch(c, p) {
  const str = (v, max = 400) => String(v ?? '').trim().slice(0, max);
  if ('ua' in p) c.ua = str(p.ua, 40);
  if ('uaCustom' in p) c.uaCustom = str(p.uaCustom);
  if ('lang' in p) c.lang = str(p.lang, 20);
  if ('tz' in p) c.tz = str(p.tz, 60);
  if ('proxy' in p) c.proxy = str(p.proxy, 500);
  if ('proxyBypass' in p) c.proxyBypass = str(p.proxyBypass, 1000);
  if ('isolated' in p) c.isolated = !!p.isolated;
  if ('temporary' in p) c.temporary = !!p.temporary;
  if ('preset' in p) c.preset = str(p.preset, 40);
  if ('agent' in p) c.agent = !!p.agent;
  for (const k of ['ua', 'uaCustom', 'lang', 'tz', 'proxy', 'proxyBypass', 'preset']) if (c[k] === '') delete c[k];
  for (const k of ['isolated', 'temporary', 'agent']) if (c[k] === false) delete c[k];
}

class Store extends EventEmitter {
  constructor(dir) {
    super();
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.timers = {};
    this.data = {
      settings: { ...DEFAULT_SETTINGS, ...this.read('settings', {}) },
      containers: this.read('containers', []),
      rules: this.read('rules', []),
      bookmarks: this.read('bookmarks', []),
      history: this.read('history', []),
      downloads: this.read('downloads', []),
      tabs: this.read('tabs', { tabs: [], selected: 0 }),
      shield: this.read('shield', []),
      filterLists: this.read('filter-lists', null),
    };
    // 1.3.0: el usuario pidió que Kapsula se actualice sola; antes la búsqueda venía apagada.
    if (!this.data.settings.updatesAuto130) {
      Object.assign(this.data.settings, { checkUpdates: true, autoUpdate: true, updatesAuto130: true });
      this.save('settings');
    }
    // 1.4.0: diseño estilo Firefox; los colores neón de antes se cambian por los equivalentes de Firefox.
    if (!this.data.settings.palette140) {
      const map = { '#00e5ff': '#37ADFF', '#39ff14': '#51CD00', '#ffb000': '#FF9F00', '#ff2bd6': '#FF4BDA', '#ff3b5c': '#FF613D', '#7c4dff': '#AF51F5', '#2979ff': '#0061E0', '#ffea00': '#FFCB00', '#ff6d00': '#FF9F00', '#1de9b6': '#00C79A' };
      const fix = (o) => { const n = map[String(o.color || '').toLowerCase()]; if (n) o.color = n; };
      this.data.containers.forEach(fix);
      (this.data.settings.spaces || []).forEach(fix);
      this.data.settings.palette140 = true;
      this.save('containers');
      this.save('settings');
    }
  }

  read(name, fallback) {
    try {
      return JSON.parse(fs.readFileSync(path.join(this.dir, name + '.json'), 'utf8'));
    } catch {
      return fallback;
    }
  }

  /** Guarda en disco con un pequeño retraso para agrupar cambios. */
  save(key, file = key, delay = 400) {
    clearTimeout(this.timers[file]);
    (this.fileKeys ||= {})[file] = key;
    this.timers[file] = setTimeout(() => this.writeNow(key, file), delay);
    this.emit('change', key);
  }

  writeNow(key, file = key) {
    clearTimeout(this.timers[file]);
    delete this.timers[file];
    const target = path.join(this.dir, file + '.json');
    const tmp = target + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(this.data[key]));
      fs.renameSync(tmp, target);
    } catch (e) {
      console.error('No se pudo guardar', file, e);
    }
  }

  flush() {
    for (const file of Object.keys(this.timers)) {
      this.writeNow(this.fileKeys?.[file] || file, file);
    }
  }

  // ------------------------------------------------------------------ ajustes
  get settings() {
    return this.data.settings;
  }

  setSetting(name, value) {
    if (!(name in DEFAULT_SETTINGS)) return;
    this.data.settings[name] = value;
    this.save('settings');
  }

  setPopupAllowed(site, allowed) {
    const set = new Set(this.data.settings.popupAllowed);
    allowed ? set.add(site) : set.delete(site);
    this.setSetting('popupAllowed', [...set].sort());
  }

  // ------------------------------------------------------------------ contenedores
  get containers() {
    return this.data.containers;
  }

  container(id) {
    return id ? this.data.containers.find((c) => c.id === id) || null : null;
  }

  seedContainersIfNeeded() {
    if (this.data.settings.seeded) return;
    if (this.data.containers.length === 0) {
      this.createContainer('Personal', '#37ADFF', 'fingerprint');
      this.createContainer('Trabajo', '#FF9F00', 'work');
      this.createContainer('Banca', '#51CD00', 'money');
      this.createContainer('Compras', '#FF4BDA', 'cart');
    }
    this.setSetting('seeded', true);
  }

  createContainer(name, color, icon, extra = {}) {
    const c = { id: newId(), name: String(name).trim() || 'Contenedor', color, icon, createdAt: Date.now() };
    applyContainerPatch(c, extra);
    this.data.containers.push(c);
    this.save('containers');
    return c;
  }

  updateContainer(id, patch) {
    const c = this.container(id);
    if (!c) return null;
    if (patch.name != null) c.name = String(patch.name).trim() || c.name;
    if (patch.color) c.color = patch.color;
    if (patch.icon) c.icon = patch.icon;
    applyContainerPatch(c, patch);
    this.save('containers');
    this.emit('container-updated', c);
    return c;
  }

  /** Contenedores temporales: se borran al cerrar su última pestaña y al iniciar. */
  get temporaryContainers() {
    return this.data.containers.filter((c) => c.temporary);
  }

  /** Elimina el contenedor, sus reglas y su historial. */
  deleteContainer(id) {
    this.data.containers = this.data.containers.filter((c) => c.id !== id);
    this.data.rules = this.data.rules.filter((r) => r.containerId !== id);
    this.data.history = this.data.history.filter((h) => h.containerId !== id);
    this.save('containers');
    this.save('rules');
    this.save('history');
  }

  moveContainer(id, delta) {
    const list = this.data.containers;
    const i = list.findIndex((c) => c.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.save('containers');
  }

  // ------------------------------------------------------------------ espacios
  get spaces() {
    const list = this.data.settings.spaces;
    return Array.isArray(list) && list.length ? list : DEFAULT_SETTINGS.spaces;
  }

  space(id) {
    return this.spaces.find((x) => x.id === id) || null;
  }

  createSpace(name, color, containerId = null) {
    const sp = { id: newId(), name: String(name || '').trim().slice(0, 40) || 'Espacio', color: color || '#37ADFF', containerId: this.container(containerId) ? containerId : null };
    this.setSetting('spaces', [...this.spaces, sp]);
    return sp;
  }

  updateSpace(id, patch) {
    const list = this.spaces.map((x) => ({ ...x }));
    const sp = list.find((x) => x.id === id);
    if (!sp) return null;
    if (patch.name != null) sp.name = String(patch.name).trim().slice(0, 40) || sp.name;
    if (patch.color) sp.color = patch.color;
    if ('containerId' in patch) sp.containerId = this.container(patch.containerId) ? patch.containerId : null;
    this.setSetting('spaces', list);
    return sp;
  }

  deleteSpace(id) {
    if (this.spaces.length < 2) return false;
    this.setSetting('spaces', this.spaces.filter((x) => x.id !== id));
    return true;
  }

  moveSpace(id, delta) {
    const list = [...this.spaces];
    const i = list.findIndex((x) => x.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.setSetting('spaces', list);
  }

  // ------------------------------------------------------------------ reglas
  get rules() {
    return this.data.rules;
  }

  /** Devuelve el dominio normalizado o null si no es válido. */
  setRule(domainOrUrl, containerId, includeSubdomains = true) {
    const domain = normalizeDomain(domainOrUrl);
    if (!rules.isValidDomain(domain) || !this.container(containerId)) return null;
    const existing = this.data.rules.find((r) => r.domain === domain);
    if (existing) Object.assign(existing, { containerId, includeSubdomains });
    else this.data.rules.push({ id: newId(), domain, containerId, includeSubdomains, createdAt: Date.now() });
    this.save('rules');
    return domain;
  }

  deleteRule(id) {
    this.data.rules = this.data.rules.filter((r) => r.id !== id);
    this.save('rules');
  }

  /** ¿El host es de un sitio con regla hacia ese contenedor? */
  belongsTo(host, containerId) {
    return !!host && this.data.rules.some((r) => r.containerId === containerId && (host === r.domain || (r.includeSubdomains && host.endsWith('.' + r.domain))));
  }

  ruleContainerFor(host) {
    const r = rules.match(host, this.data.rules);
    return r && this.container(r.containerId) ? r.containerId : null;
  }

  // ------------------------------------------------------------------ favoritos
  get bookmarks() {
    return this.data.bookmarks;
  }

  isBookmarked(url) {
    return this.data.bookmarks.some((b) => b.url === url);
  }

  toggleBookmark(url, title) {
    if (this.isBookmarked(url)) {
      this.data.bookmarks = this.data.bookmarks.filter((b) => b.url !== url);
      this.save('bookmarks');
      return false;
    }
    this.data.bookmarks.unshift({ id: newId(), url, title: title || url, createdAt: Date.now() });
    this.save('bookmarks');
    return true;
  }

  updateBookmark(id, title, url) {
    const b = this.data.bookmarks.find((x) => x.id === id);
    if (!b) return;
    if (title != null) b.title = title;
    if (url) b.url = url;
    this.save('bookmarks');
  }

  deleteBookmark(id) {
    this.data.bookmarks = this.data.bookmarks.filter((b) => b.id !== id);
    this.save('bookmarks');
  }

  // ------------------------------------------------------------------ historial
  get history() {
    return this.data.history;
  }

  recordVisit(url, title, containerId) {
    if (!/^https?:/i.test(url)) return;
    const h = this.data.history;
    const last = h[0];
    // Recargas y navegación interna inmediata a la misma URL no duplican la entrada.
    if (last && last.url === url && last.containerId === containerId && Date.now() - last.visitedAt < 30 * 60 * 1000) {
      last.visitedAt = Date.now();
      if (title) last.title = title;
    } else {
      h.unshift({ id: newId(), url, title: title || '', containerId: containerId || null, visitedAt: Date.now() });
      if (h.length > MAX_HISTORY) h.length = MAX_HISTORY;
    }
    this.save('history', 'history', 1500);
  }

  updateTitle(url, title) {
    const e = this.data.history.find((x) => x.url === url);
    if (e && title && e.title !== title) {
      e.title = title;
      this.save('history', 'history', 1500);
    }
  }

  deleteHistoryEntry(id) {
    this.data.history = this.data.history.filter((h) => h.id !== id);
    this.save('history');
  }

  clearHistory() {
    this.data.history = [];
    this.save('history');
  }

  /** containerId: null = "Sin contenedor". */
  clearHistoryForContainer(containerId) {
    this.data.history = this.data.history.filter((h) => (h.containerId || null) !== (containerId || null));
    this.save('history');
  }

  clearSiteHistoryInContainer(site, containerId, baseDomainFn) {
    this.data.history = this.data.history.filter((h) => {
      if ((h.containerId || null) !== (containerId || null)) return true;
      try {
        return baseDomainFn(new URL(h.url).hostname) !== site;
      } catch {
        return true;
      }
    });
    this.save('history');
  }

  /** Sugerencias para la barra: favoritos primero, luego historial, sin repetir URL. */
  suggest(query, limit = 8) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    const out = [];
    const seen = new Set();
    const consider = (url, title, fromBookmark) => {
      if (seen.has(url) || out.length >= limit) return;
      if (url.toLowerCase().includes(q) || (title || '').toLowerCase().includes(q)) {
        seen.add(url);
        out.push({ url, title: title || '', fromBookmark });
      }
    };
    for (const b of this.data.bookmarks) consider(b.url, b.title, true);
    for (const h of this.data.history) consider(h.url, h.title, false);
    return out;
  }

  // ------------------------------------------------------------------ descargas
  get downloads() {
    return this.data.downloads;
  }

  upsertDownload(d) {
    const list = this.data.downloads;
    const i = list.findIndex((x) => x.id === d.id);
    if (i >= 0) list[i] = { ...list[i], ...d };
    else {
      list.unshift(d);
      if (list.length > MAX_DOWNLOADS) list.length = MAX_DOWNLOADS;
    }
    this.save('downloads', 'downloads', 1000);
  }

  deleteDownload(id) {
    this.data.downloads = this.data.downloads.filter((d) => d.id !== id);
    this.save('downloads');
  }

  clearDownloads() {
    this.data.downloads = this.data.downloads.filter((d) => d.state === 'progressing');
    this.save('downloads');
  }

  // ------------------------------------------------------------------ pestañas guardadas
  saveTabs(tabs, selected) {
    this.data.tabs = { tabs, selected };
    this.save('tabs', 'tabs', 800);
  }

  // ------------------------------------------------------------------ escudo por sitio
  get shield() {
    return this.data.shield;
  }

  isExempt(site) {
    return this.data.shield.includes(site);
  }

  setExempt(site, exempt) {
    const set = new Set(this.data.shield);
    exempt ? set.add(site) : set.delete(site);
    this.data.shield = [...set].sort();
    this.save('shield');
  }

  // ------------------------------------------------------------------ listas de filtros
  get filterLists() {
    return this.data.filterLists;
  }

  setFilterLists(lists) {
    this.data.filterLists = lists;
    this.save('filterLists', 'filter-lists');
  }
}

module.exports = { applyContainerPatch, Store, DEFAULT_SETTINGS, newId };
