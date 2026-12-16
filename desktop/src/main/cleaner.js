'use strict';
// Botón de limpiar ("Fire Button"): actúa solo sobre la sesión de un contenedor.
const { host, baseDomain } = require('./urls');

class Cleaner {
  constructor({ store, sessions, tabs }) {
    this.store = store;
    this.sessions = sessions;
    this.tabs = tabs;
  }

  async wipeSession(ses) {
    if (!ses) return;
    await ses.clearStorageData().catch(() => {}); // cookies, localStorage, IndexedDB, Cache Storage, service workers…
    await ses.clearCache().catch(() => {});
    await ses.clearAuthCache().catch(() => {});
    await ses.clearCodeCaches({}).catch(() => {});
    await ses.clearHostResolverCache().catch(() => {});
  }

  /** Cierra las pestañas del contenedor y borra su sesión. Conserva nombre, color y reglas. */
  async clearContainer(containerId, isPrivate, includeHistory) {
    if (isPrivate) {
      this.tabs.closeWhere((t) => t.private);
      await this.sessions.endPrivateSession();
      return;
    }
    const cid = containerId || null;
    this.tabs.closeWhere((t) => !t.private && (t.containerId || null) === cid);
    await this.wipeSession(this.sessions.get(cid, false));
    if (includeHistory) this.store.clearHistoryForContainer(cid);
  }

  /** Borra cookies y datos del sitio actual solo dentro del contenedor de la pestaña, y recarga. */
  async clearSite(tabId, includeHistory) {
    const tab = this.tabs.get(tabId);
    const h = host(tab?.url);
    if (!tab || !h) return null;
    const ses = this.sessions.get(tab.containerId, tab.private);
    const base = baseDomain(h);
    const hosts = new Set([h, base, 'www.' + base]);
    for (const hh of hosts) {
      for (const scheme of ['https', 'http']) {
        await ses.clearStorageData({ origin: `${scheme}://${hh}` }).catch(() => {});
      }
    }
    const cookies = await ses.cookies.get({}).catch(() => []);
    for (const c of cookies) {
      const d = (c.domain || '').replace(/^\./, '');
      if (d === base || d.endsWith('.' + base)) {
        const url = `${c.secure ? 'https' : 'http'}://${d}${c.path || '/'}`;
        await ses.cookies.remove(url, c.name).catch(() => {});
      }
    }
    if (includeHistory && !tab.private) this.store.clearSiteHistoryInContainer(base, tab.containerId, baseDomain);
    this.tabs.reload(tab.id, true);
    return base;
  }

  async clearAll(includeHistory) {
    const ids = [null, ...this.store.containers.map((c) => c.id)];
    this.tabs.closeWhere(() => true);
    await this.sessions.endPrivateSession();
    for (const id of ids) await this.wipeSession(this.sessions.get(id, false));
    if (includeHistory) this.store.clearHistory();
  }

  /** Elimina un contenedor: cierra sus pestañas y borra todos sus datos. */
  async deleteContainer(id) {
    this.tabs.closeWhere((t) => t.containerId === id);
    await this.wipeSession(this.sessions.get(id, false));
    this.store.deleteContainer(id);
  }
}

module.exports = { Cleaner };
