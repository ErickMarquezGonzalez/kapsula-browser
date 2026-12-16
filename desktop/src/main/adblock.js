'use strict';
// Bloqueador de anuncios y rastreadores: motor de Ghostery (@ghostery/adblocker, MPL 2.0) con las
// mismas listas que la app Android, copia de respaldo incluida, motor serializado en disco y
// actualización semanal con ETag / If-Modified-Since.
const fs = require('fs');
const path = require('path');
const { app, ipcMain, net, utilityProcess } = require('electron');
const { ElectronBlocker, Request, fromElectronDetails } = require('@ghostery/adblocker-electron');
const PRELOAD_PATH = require.resolve('@ghostery/adblocker-electron-preload');
const { BUILTIN_LISTS } = require('./filter-catalog');
const { PopupRules } = require('./popup-rules');
const { host, baseDomain, isHttp } = require('./urls');

const WEEK = 7 * 24 * 3600 * 1000;
const UA = 'Kapsula';

class AdBlock {
  /**
   * @param {object} o
   * @param {import('./store').Store} o.store
   * @param {(wcId:number)=>string|null} o.pageUrlFor URL de la página principal de una pestaña
   * @param {(wcId:number,url:string)=>void} o.onBlocked
   */
  constructor({ store, assetsDir, pageUrlFor, onBlocked, onStatus }) {
    this.store = store;
    this.assetsDir = assetsDir;
    this.dir = path.join(app.getPath('userData'), 'adblock');
    this.listsDir = path.join(this.dir, 'lists');
    fs.mkdirSync(this.listsDir, { recursive: true });
    this.pageUrlFor = pageUrlFor;
    this.onBlocked = onBlocked;
    this.onStatus = onStatus || (() => {});
    this.engine = null;
    this.popupRules = new PopupRules();
    this.status = { state: 'loading', message: 'Cargando listas…' };
    this.sessions = new Set();
    this.ensureLists();
    this.installIpc();
  }

  // ------------------------------------------------------------------ listas
  ensureLists() {
    let lists = this.store.filterLists;
    if (!Array.isArray(lists)) lists = [];
    for (const b of BUILTIN_LISTS) {
      const cur = lists.find((l) => l.id === b.id);
      if (cur) Object.assign(cur, { name: b.name, url: b.url, homepage: b.homepage, license: b.license, builtin: true });
      else lists.push({ ...b, builtin: true, enabled: true, etag: null, lastModified: null, lastUpdated: 0, error: null });
    }
    this.store.setFilterLists(lists);
  }

  get lists() {
    return this.store.filterLists;
  }

  listFile(l) {
    const downloaded = path.join(this.listsDir, l.id + '.txt');
    if (fs.existsSync(downloaded)) return downloaded;
    if (l.builtin) return path.join(this.assetsDir, 'filters', l.id + '.txt');
    return null;
  }

  signature() {
    const parts = [app.getVersion(), require('@ghostery/adblocker/package.json').version];
    for (const l of this.lists.filter((x) => x.enabled)) {
      const f = this.listFile(l);
      let st = null;
      try {
        st = f && fs.statSync(f);
      } catch {
        st = null;
      }
      parts.push(`${l.id}:${st ? st.size + ':' + st.mtimeMs : 'none'}`);
    }
    return parts.join('|');
  }

  // ------------------------------------------------------------------ motor
  async load(forceRebuild = false) {
    const sig = this.signature();
    const engineFile = path.join(this.dir, 'engine.bin');
    const sigFile = path.join(this.dir, 'engine.sig');
    const popupFile = path.join(this.dir, 'popup-hosts.json');
    if (!forceRebuild) {
      try {
        if (fs.readFileSync(sigFile, 'utf8') === sig) {
          const t = Date.now();
          this.engine = ElectronBlocker.deserialize(new Uint8Array(fs.readFileSync(engineFile)));
          this.popupRules = new PopupRules(JSON.parse(fs.readFileSync(popupFile, 'utf8')));
          this.setStatus('ready', `Listo · motor en caché (${Date.now() - t} ms)`);
          return;
        }
      } catch {
        /* caché inválida: se recompila */
      }
    }
    this.setStatus('loading', 'Compilando listas…');
    const files = this.lists.filter((l) => l.enabled).map((l) => this.listFile(l)).filter(Boolean);
    const job = { files, resourcesPath: path.join(this.assetsDir, 'resources.json') };
    const t = Date.now();
    let out;
    try {
      out = await this.buildInUtility(job);
    } catch (e) {
      console.warn('Proceso utilitario falló, compilando en el principal:', e);
      out = require('./adblock-worker').build(job);
    }
    const bytes = out.engine instanceof Uint8Array ? out.engine : new Uint8Array(out.engine);
    this.engine = ElectronBlocker.deserialize(bytes);
    this.popupRules = new PopupRules(out.popup);
    try {
      fs.writeFileSync(engineFile, bytes);
      fs.writeFileSync(popupFile, JSON.stringify(out.popup));
      fs.writeFileSync(sigFile, sig);
    } catch (e) {
      console.warn('No se pudo guardar el motor', e);
    }
    this.setStatus('ready', `Listo · ${files.length} listas compiladas en ${((Date.now() - t) / 1000).toFixed(1)} s`);
  }

  buildInUtility(job) {
    return new Promise((resolve, reject) => {
      const child = utilityProcess.fork(path.join(__dirname, 'adblock-worker.js'), [], { serviceName: 'Kapsula adblock' });
      const timer = setTimeout(() => {
        child.kill();
        reject(new Error('tiempo agotado'));
      }, 120000);
      child.once('message', (m) => {
        clearTimeout(timer);
        child.kill();
        m && m.ok ? resolve(m) : reject(new Error(m ? m.error : 'sin respuesta'));
      });
      child.once('exit', (code) => {
        clearTimeout(timer);
        reject(new Error('salió con código ' + code));
      });
      child.postMessage(job);
    });
  }

  setStatus(state, message) {
    this.status = { state, message };
    this.onStatus(this.status);
  }

  get enabled() {
    return this.store.settings.adBlock && !!this.engine;
  }

  isSiteExempt(pageUrl) {
    const h = host(pageUrl);
    return !!h && this.store.isExempt(baseDomain(h).replace(/^www\./, ''));
  }

  // ------------------------------------------------------------------ sesiones (una por contenedor)
  setupSession(ses) {
    if (this.sessions.has(ses)) return;
    this.sessions.add(ses);
    ses.registerPreloadScript({ type: 'frame', filePath: PRELOAD_PATH });
  }

  /** Encabezados de respuesta con la CSP que piden las listas, o null si no hay cambios. */
  headersReceived(details) {
    if (!this.enabled || (details.resourceType !== 'mainFrame' && details.resourceType !== 'subFrame')) return null;
    const page = details.resourceType === 'mainFrame' ? details.url : this.pageUrlFor(details.webContentsId);
    if (this.isSiteExempt(page)) return null;
    let out = null;
    try {
      this.engine.onHeadersReceived(details, (r) => {
        out = r && r.responseHeaders ? r.responseHeaders : null;
      });
    } catch {
      out = null;
    }
    return out;
  }

  onBeforeRequest(details) {
    if (!this.enabled || !isHttp(details.url)) return {};
    if (details.resourceType === 'mainFrame') return {};
    const page = this.pageUrlFor(details.webContentsId) || details.referrer;
    if (page && this.isSiteExempt(page)) return {};
    const req = fromElectronDetails({ ...details, referrer: page || details.referrer });
    if (req.type === 'other') req.guessTypeOfRequest();
    const { redirect, match } = this.engine.match(req);
    if (redirect) {
      this.onBlocked(details.webContentsId, details.url);
      return { redirectURL: redirect.dataUrl };
    }
    if (match) {
      this.onBlocked(details.webContentsId, details.url);
      return { cancel: true };
    }
    return {};
  }

  /** Navegación de documento a un sitio marcado por las listas (badware, `$document`). */
  isDocumentBlocked(url, sourceUrl) {
    if (!this.enabled || !isHttp(url)) return false;
    if (sourceUrl && this.isSiteExempt(sourceUrl)) return false;
    const req = Request.fromRawDetails({ url, sourceUrl: sourceUrl || url, type: 'main_frame' });
    const r = this.engine.match(req);
    if (!r.match || !r.filter) return false;
    // Como el "bloqueo estricto" de uBlock Origin: solo reglas que apuntan al dominio entero
    // (`||host^`, `||host^$document`), nunca reglas de rutas o de otros tipos de recurso.
    const text = r.filter.toString();
    const m = /^\|\|([^/^$*|]+)\^(?:\$(.*))?$/.exec(text);
    if (!m) return false;
    const opts = m[2] ? m[2].split(',') : [];
    return opts.every((o) => o === 'document' || o === 'doc' || o === 'all' || o === 'important');
  }

  /** Ventana emergente marcada por las listas (`$popup`) o a un sitio peligroso. */
  isPopupListed(url, openerUrl) {
    if (!this.enabled) return false;
    if (openerUrl && this.isSiteExempt(openerUrl)) return false;
    return this.popupRules.matches(host(url), host(openerUrl)) || this.isDocumentBlocked(url, openerUrl);
  }

  installIpc() {
    // Canales que usa el script de precarga de Ghostery en cada marco de las páginas.
    ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', async (event, url, msg) => {
      if (!this.enabled) return;
      const top = event.sender.getURL();
      if (this.isSiteExempt(top) || this.isSiteExempt(url)) return;
      return this.engine.onInjectCosmeticFilters(event, url, msg);
    });
    ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', async () => !!this.engine?.config.enableMutationObserver);
  }

  // ------------------------------------------------------------------ actualización
  async download(l) {
    const headers = { 'User-Agent': UA };
    const file = path.join(this.listsDir, l.id + '.txt');
    const haveFile = fs.existsSync(file);
    if (haveFile && l.etag) headers['If-None-Match'] = l.etag;
    if (haveFile && l.lastModified) headers['If-Modified-Since'] = l.lastModified;
    const res = await net.fetch(l.url, { headers, cache: 'no-store' });
    if (res.status === 304) return false;
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    if (text.length < 50 || /^\s*<(!doctype|html)/i.test(text)) throw new Error('respuesta no válida');
    fs.writeFileSync(file + '.tmp', text);
    fs.renameSync(file + '.tmp', file);
    l.etag = res.headers.get('etag');
    l.lastModified = res.headers.get('last-modified');
    return true;
  }

  /** Descarga las listas activas. Devuelve cuántas cambiaron. */
  async updateNow(onlyIds = null) {
    if (this.updating) return this.updating;
    this.updating = (async () => {
      this.setStatus('loading', 'Actualizando listas…');
      let changed = 0;
      const lists = this.lists;
      for (const l of lists.filter((x) => x.enabled && (!onlyIds || onlyIds.includes(x.id)))) {
        try {
          if (await this.download(l)) changed++;
          l.lastUpdated = Date.now();
          l.error = null;
        } catch (e) {
          l.error = String(e.message || e);
        }
      }
      this.store.setFilterLists(lists);
      if (!onlyIds) this.store.setSetting('lastFilterUpdate', Date.now());
      await this.load(false);
      return changed;
    })();
    try {
      return await this.updating;
    } finally {
      this.updating = null;
    }
  }

  scheduleAutoUpdate() {
    const check = () => {
      if (Date.now() - (this.store.settings.lastFilterUpdate || 0) > WEEK && net.isOnline()) {
        this.updateNow().catch((e) => console.warn('Actualización de listas', e));
      }
    };
    setTimeout(check, 60 * 1000);
    setInterval(check, 6 * 3600 * 1000);
  }

  async setListEnabled(id, enabled) {
    const lists = this.lists;
    const l = lists.find((x) => x.id === id);
    if (!l) return;
    l.enabled = enabled;
    this.store.setFilterLists(lists);
    if (enabled && !this.listFile(l)) await this.updateNow([id]);
    else await this.load(false);
  }

  async addCustomList(url) {
    if (!/^https?:\/\//i.test(url)) throw new Error('La URL debe empezar con http:// o https://');
    const lists = this.lists;
    if (lists.some((l) => l.url === url)) throw new Error('Esa lista ya está agregada');
    let name = url;
    try {
      name = new URL(url).pathname.split('/').pop() || new URL(url).hostname;
    } catch {
      /* nombre por defecto */
    }
    const l = { id: 'custom-' + Date.now().toString(36), name, url, homepage: url, license: 'Lista propia', builtin: false, enabled: true, etag: null, lastModified: null, lastUpdated: 0, error: null };
    lists.push(l);
    this.store.setFilterLists(lists);
    await this.updateNow([l.id]);
    if (l.error) throw new Error('No se pudo descargar: ' + l.error);
  }

  async removeList(id) {
    const lists = this.lists.filter((l) => l.id !== id || l.builtin);
    this.store.setFilterLists(lists);
    fs.rmSync(path.join(this.listsDir, id + '.txt'), { force: true });
    await this.load(false);
  }
}

module.exports = { AdBlock };
