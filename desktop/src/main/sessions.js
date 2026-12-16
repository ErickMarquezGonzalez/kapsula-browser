'use strict';
// Una sesión de Electron por contenedor: cookies, localStorage, IndexedDB, caché y service workers
// quedan aislados. "Sin contenedor" usa su propia partición; las privadas, una en memoria.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, session } = require('electron');
const { host, baseDomain, isHttp } = require('./urls');
const identity = require('./identity');

const DEFAULT_PARTITION = 'persist:kapsula';
const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock']);

class Sessions {
  constructor({ store, adblock, downloads, tabs }) {
    this.store = store;
    this.adblock = adblock;
    this.downloads = downloads;
    this.tabs = tabs; // se asigna después (dependencia circular)
    this.configured = new Set();
    this.privateId = null;
  }

  partition(containerId, isPrivate) {
    if (isPrivate) {
      if (!this.privateId) this.privateId = crypto.randomUUID();
      return 'kp_' + this.privateId;
    }
    return containerId ? 'persist:kc_' + containerId : DEFAULT_PARTITION;
  }

  get(containerId, isPrivate) {
    const name = this.partition(containerId, isPrivate);
    const ses = session.fromPartition(name);
    if (!this.configured.has(name)) {
      this.configured.add(name);
      this.configure(ses, !!isPrivate, isPrivate ? null : containerId || null);
    }
    return ses;
  }

  /** Sesiones ya usadas (para aplicar ajustes o limpiar). */
  existing(containerId, isPrivate) {
    const name = isPrivate ? (this.privateId ? 'kp_' + this.privateId : null) : this.partition(containerId, false);
    return name && this.configured.has(name) ? session.fromPartition(name) : null;
  }

  configure(ses, isPrivate, containerId = null) {
    this.defaultUa ||= cleanUserAgent(ses.getUserAgent());
    identity.sessionOwners.set(ses, containerId);
    this.applyContainerTo(ses, containerId ? this.store.container(containerId) : null);
    ses.setSpellCheckerLanguages(['es', 'es-MX', 'en-US'].filter((l) => ses.availableSpellCheckerLanguages.includes(l)));
    ses.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, '..', 'preload', 'page-preload.js') });
    this.adblock.setupSession(ses);

    ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
      try {
        if (details.resourceType === 'mainFrame' && isHttp(details.url) && this.tabs) {
          if (this.tabs.checkDocumentBlocked(details.webContentsId, details.url, details.referrer)) return callback({ cancel: true });
        }
        callback(this.adblock.onBeforeRequest(details));
      } catch (e) {
        console.error(e);
        callback({});
      }
    });

    // Cookies de terceros bloqueadas: no se envían ni se guardan en peticiones a otro sitio.
    ses.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => {
      const id = containerId ? identity.identityOf(this.store.container(containerId)) : null;
      const strip = details.resourceType !== 'mainFrame' && this.isThirdParty(details);
      if (!strip && !id?.preset) return callback({});
      const headers = { ...details.requestHeaders };
      if (strip) for (const k of Object.keys(headers)) if (k.toLowerCase() === 'cookie') delete headers[k];
      identity.rewriteHints(headers, id);
      callback({ requestHeaders: headers });
    });

    ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
      let headers = details.responseHeaders || {};
      let changed = false;
      if (details.resourceType !== 'mainFrame' && this.isThirdParty(details)) {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === 'set-cookie') {
            delete headers[k];
            changed = true;
          }
        }
      }
      const csp = this.adblock.headersReceived({ ...details, responseHeaders: headers });
      if (csp) {
        headers = csp;
        changed = true;
      }
      callback(changed ? { responseHeaders: headers } : {});
    });

    // Permisos web: se niegan (sin interfaz de permisos por sitio), salvo pantalla completa y copiar.
    ses.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMISSIONS.has(permission)));
    ses.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
    ses.setDisplayMediaRequestHandler((_req, cb) => cb({}));

    ses.on('will-download', (_e, item, wc) => this.downloads.track(item, wc, isPrivate));
  }

  /** Identidad (User-Agent e idioma en los encabezados) y proxy de un contenedor. */
  applyContainerTo(ses, c) {
    const id = identity.identityOf(c);
    const ua = id?.ua || this.defaultUa;
    if (id?.lang) ses.setUserAgent(ua, identity.acceptLanguage(id.lang));
    else ses.setUserAgent(ua);
    const proxy = c ? identity.parseProxy(c.proxy, c.proxyBypass) : null;
    const key = proxy ? JSON.stringify(proxy.config) : 'direct';
    if (this.proxyKeys?.get(ses) === key) return;
    (this.proxyKeys ||= new WeakMap()).set(ses, key);
    ses.setProxy(proxy ? proxy.config : { mode: 'system' }).then(() => ses.closeAllConnections?.()).catch((e) => console.error('proxy', e));
  }

  /** Se llama al editar un contenedor: aplica los cambios a su sesión si ya existe. */
  applyContainer(c) {
    const ses = this.existing(c.id, false);
    if (ses) this.applyContainerTo(ses, c);
  }

  /** Credenciales del proxy del contenedor dueño de la sesión (para el evento 'login'). */
  proxyCredentials(ses) {
    const cid = ses ? identity.sessionOwners.get(ses) : null;
    const c = cid ? this.store.container(cid) : null;
    const p = c ? identity.parseProxy(c.proxy, c.proxyBypass) : null;
    return p && p.user ? { user: p.user, pass: p.pass } : null;
  }

  isThirdParty(details) {
    if (!this.store.settings.blockThirdPartyCookies || !this.tabs) return false;
    const page = this.tabs.pageUrlFor(details.webContentsId);
    const ph = host(page);
    const rh = host(details.url);
    return !!ph && !!rh && baseDomain(ph) !== baseDomain(rh);
  }

  /** Cierra la sesión privada: borra todo y la próxima pestaña privada usa una nueva. */
  async endPrivateSession() {
    if (!this.privateId) return;
    const name = 'kp_' + this.privateId;
    this.privateId = null;
    if (this.configured.has(name)) {
      const ses = session.fromPartition(name);
      await ses.clearStorageData().catch(() => {});
      await ses.clearCache().catch(() => {});
      this.configured.delete(name);
    }
  }

  /** Borra en disco las particiones de contenedores que ya no existen (al iniciar). */
  cleanupOrphans() {
    const dir = path.join(app.getPath('userData'), 'Partitions');
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return;
    }
    const valid = new Set(this.store.containers.map((c) => 'kc_' + c.id));
    for (const e of entries) {
      if (e.startsWith('kc_') && !valid.has(e)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
      if (e.startsWith('kp_')) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    }
  }
}

/** User-Agent de Chrome normal, sin "Electron/…" ni el nombre de la app (evita bloqueos y huella). */
function cleanUserAgent(ua) {
  return ua.replace(/\s(kapsula(-desktop)?|Kapsula)\/[^\s]+/gi, '').replace(/\sElectron\/[^\s]+/, '');
}

module.exports = { Sessions, cleanUserAgent, DEFAULT_PARTITION };
