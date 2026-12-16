'use strict';
// Dueño de las pestañas y sus WebContentsView. Pestañas de distintos contenedores conviven en la
// misma barra; cada una usa la sesión de su contenedor desde antes de cargar cualquier URL.
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { WebContentsView, View, Menu, clipboard, shell } = require('electron');
const { toUrl, host, baseDomain, sameSite, isHttp, searchUrl, SEARCH_ENGINES } = require('./urls');
const identity = require('./identity');
const cdp = require('./cdp');

const PARK_MS = 10 * 60 * 1000; // tras 10 min sin uso del agente, la pestaña oculta vuelve a pausarse
const MAX_CLOSED = 25;
const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const INTERNAL_SCHEMES = new Set(['http:', 'https:', 'about:', 'data:', 'blob:', 'javascript:', 'file:', 'chrome-error:', 'devtools:']);

class Tab {
  constructor(id, containerId, isPrivate, url = '', title = '') {
    this.id = id;
    this.containerId = isPrivate ? null : containerId || null;
    this.private = !!isPrivate;
    this.url = url;
    this.title = title;
    this.favicon = null;
    this.loading = false;
    this.canBack = false;
    this.canForward = false;
    this.blocked = 0;
    this.error = null;
    this.blockedNav = null;
    this.audible = false;
    this.muted = false;
    this.zoom = 1;
    this.find = null;
    this.view = null;
    this.pageUrl = null;
    this.pending = null; // ventana emergente aún sin decidir
    this.proceedHosts = new Set();
    this.openerId = null;
    this.agentAt = 0;
    this.scripts = [];
    this.scriptMenu = [];
    this.spaceId = null;
  }

  get isBlank() {
    return !this.url;
  }

  toJSON() {
    return {
      id: this.id,
      containerId: this.containerId,
      spaceId: this.spaceId,
      private: this.private,
      url: this.url,
      title: this.title,
      favicon: this.favicon,
      loading: this.loading,
      canBack: this.canBack,
      canForward: this.canForward,
      rastro: !!this.rastro,
      blocked: this.blocked,
      error: this.error,
      blockedNav: this.blockedNav,
      audible: this.audible,
      muted: this.muted,
      zoom: this.zoom,
      find: this.find,
      agentAt: this.agentAt,
      emulation: this.emulationLabel || null,
      scripts: this.scripts,
      scriptMenu: this.scriptMenu,
    };
  }
}

class TabManager extends EventEmitter {
  constructor({ win, store, sessions, adblock, onInput }) {
    super();
    this.win = win;
    this.store = store;
    this.sessions = sessions;
    this.adblock = adblock;
    this.onInput = onInput;
    this.tabs = [];
    this.selectedId = null;
    this.byWc = new Map();
    this.lastClick = new Map();
    this.closed = [];
    this.blockedPopup = null;
    this.bounds = { x: 0, y: 0, width: 800, height: 600 };
    this.overlay = false;
    this.fullscreen = false;
    this.emitTimer = null;
    this.park = null; // contenedor de 1 px donde siguen dibujándose las pestañas del agente que no se ven
    this.parkTimer = setInterval(() => this.layout(), 60000);
    this.parkTimer.unref?.();
  }

  /** El agente usa esta pestaña: aunque no esté al frente, se sigue dibujando (capturas, clics, animaciones). */
  keepPainting(tab) {
    tab.agentPaintAt = Date.now();
    this.layout();
  }

  parked(t) {
    return !!t.agentPaintAt && Date.now() - t.agentPaintAt < PARK_MS && this.tabs.includes(t);
  }

  get selected() {
    return this.tabs.find((t) => t.id === this.selectedId) || null;
  }

  // ------------------------------------------------------------------ espacios
  get spaces() {
    return this.store.spaces;
  }

  get currentSpace() {
    const cur = this.store.settings.currentSpace;
    return this.spaces.some((x) => x.id === cur) ? cur : this.spaces[0].id;
  }

  set currentSpace(id) {
    if (id !== this.store.settings.currentSpace) this.store.setSetting('currentSpace', id);
  }

  spaceTabs(spaceId = this.currentSpace) {
    return this.tabs.filter((t) => t.spaceId === spaceId);
  }

  /** Cambia de espacio: vuelve a la última pestaña usada en él (o abre una en blanco). */
  switchSpace(id) {
    if (!this.spaces.some((x) => x.id === id)) return;
    this.currentSpace = id;
    const list = this.spaceTabs(id);
    if (!list.length) return this.openTab({ containerId: this.store.space(id)?.containerId || null });
    const last = list.reduce((a, b) => ((b.lastActive || 0) > (a.lastActive || 0) ? b : a));
    this.select(last.id);
  }

  moveToSpace(tabId, spaceId) {
    const t = this.get(tabId);
    if (!t || !this.spaces.some((x) => x.id === spaceId) || t.spaceId === spaceId) return;
    const wasSelected = t.id === this.selectedId;
    t.spaceId = spaceId;
    if (wasSelected) {
      const rest = this.spaceTabs(this.currentSpace);
      if (rest.length) this.select(rest[rest.length - 1].id);
      else this.openTab({});
    }
    this.changed();
  }

  /** Al borrar un espacio, sus pestañas pasan al primero. */
  spaceDeleted(id) {
    const first = this.spaces[0].id;
    for (const t of this.tabs) if (t.spaceId === id || !this.spaces.some((x) => x.id === t.spaceId)) t.spaceId = first;
    if (this.store.settings.currentSpace === id) this.switchSpace(first);
    this.changed();
  }

  get(id) {
    return this.tabs.find((t) => t.id === id) || null;
  }

  // ------------------------------------------------------------------ estado
  state() {
    return {
      tabs: this.tabs.map((t) => t.toJSON()),
      selectedId: this.selectedId,
      currentSpace: this.currentSpace,
      blockedPopup: this.blockedPopup,
      fullscreen: this.fullscreen,
      canReopenClosed: this.closed.length > 0,
      rastro: this.rastroStatus ? this.rastroStatus() : null,
      agent: this.agentStatus ? this.agentStatus() : null,
      recording: this.recordingStatus ? this.recordingStatus() : null,
      interceptor: this.interceptorStatus ? this.interceptorStatus() : null,
    };
  }

  changed() {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit('state', this.state());
      this.persist();
    }, 40);
  }

  persist() {
    if (!this.store.settings.restoreTabs) return this.store.saveTabs([], 0);
    const keep = this.tabs.filter((t) => !t.private && !this.store.container(t.containerId)?.temporary);
    const saved = keep.map((t) => ({ url: t.url, title: t.title, containerId: t.containerId, spaceId: t.spaceId }));
    const sel = keep.findIndex((t) => t.id === this.selectedId);
    this.store.saveTabs(saved, Math.max(0, sel));
  }

  restore(initialUrls = []) {
    const saved = this.store.settings.restoreTabs ? this.store.data.tabs : { tabs: [] };
    for (const s of saved.tabs || []) {
      if (s.containerId && !this.store.container(s.containerId)) s.containerId = null;
      const t = new Tab(crypto.randomUUID(), s.containerId, false, s.url || '', s.title || '');
      t.spaceId = this.spaces.some((x) => x.id === s.spaceId) ? s.spaceId : this.spaces[0].id;
      this.tabs.push(t);
    }
    if (this.tabs.length) this.select(this.tabs[Math.min(saved.selected || 0, this.tabs.length - 1)].id);
    for (const u of initialUrls) this.openExternalUrl(u);
    if (!this.spaceTabs().length) this.openTab({});
  }

  // ------------------------------------------------------------------ vistas
  createView(tab, options) {
    const view = options
      ? new WebContentsView(options)
      : new WebContentsView({
          webPreferences: {
            session: this.sessions.get(tab.containerId, tab.private),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            javascript: this.store.settings.javascript,
            spellcheck: true,
            safeDialogs: true,
            backgroundThrottling: true,
          },
        });
    view.setBackgroundColor('#FFFFFF');
    tab.view = view;
    this.wire(tab, view);
    this.applyIdentity(tab);
    this.emit('view-created', tab, view.webContents);
    return view;
  }

  /** Carga una URL cuando la identidad del contenedor (zona horaria, idioma…) ya está aplicada. */
  loadIn(tab, url) {
    const wc = tab.view?.webContents;
    if (!wc) return;
    const go = () => {
      if (wc.isDestroyed()) return;
      if (tab.blankFirst) {
        // about:blank solo sirvió para aplicar la identidad: que no quede en el historial.
        tab.blankFirst = false;
        wc.once('did-navigate', () => {
          try {
            wc.navigationHistory.clear();
          } catch {
            /* sin navigationHistory */
          }
        });
      }
      wc.loadURL(url).catch(() => {});
    };
    if (tab.identityReady) tab.identityReady.then(go, go);
    else go();
  }

  /** Aplica por CDP la identidad del contenedor para que el JavaScript vea lo mismo que los encabezados. */
  applyIdentity(tab) {
    const wc = tab.view?.webContents;
    if (!wc || wc.isDestroyed() || tab.private) return;
    const id = identity.identityOf(this.store.container(tab.containerId));
    if (!id && !tab.identityOn) return;
    const send = (m, p) => wc.debugger.sendCommand(m, p).catch(() => {});
    try {
      if (id) {
        cdp.acquire(wc, 'identity');
        tab.identityOn = true;
        const cmds = identity.cdpCommands(id, this.sessions.defaultUa);
        if (!id.tz) cmds.push(['Emulation.setTimezoneOverride', { timezoneId: '' }]);
        if (!id.lang) cmds.push(['Emulation.setLocaleOverride', {}]);
        if (!id.ua && !id.lang) cmds.push(['Emulation.setUserAgentOverride', { userAgent: '' }]);
        const apply = () => Promise.all(cmds.map(([m, p]) => send(m, p)));
        // Una pestaña sin página no atiende al protocolo de depuración: primero about:blank.
        if (!wc.getURL() && !wc.isLoading()) {
          tab.blankFirst = true;
          tab.identityReady = wc.loadURL('about:blank').catch(() => {}).then(apply);
        } else tab.identityReady = apply();
      } else {
        tab.identityOn = false;
        tab.identityReady = Promise.all([
          send('Emulation.setTimezoneOverride', { timezoneId: '' }),
          send('Emulation.setLocaleOverride', {}),
          send('Emulation.setUserAgentOverride', { userAgent: '' }),
        ]).finally(() => cdp.release(wc, 'identity'));
      }
    } catch (e) {
      console.error('identidad', e.message);
      tab.identityReady = null;
    }
  }

  /** Tras editar un contenedor: aplica la identidad nueva a sus pestañas abiertas. */
  containerUpdated(c) {
    const ua = identity.identityOf(c)?.ua || this.sessions.defaultUa;
    for (const t of this.tabs) {
      if (t.containerId !== c.id || !t.view || t.view.webContents.isDestroyed()) continue;
      t.view.webContents.setUserAgent(ua); // el de la sesión solo vale para pestañas nuevas
      this.applyIdentity(t);
    }
    this.changed();
  }

  ensureView(tab) {
    if (tab.view && !tab.view.webContents.isDestroyed()) return tab.view;
    this.createView(tab);
    if (tab.url) this.loadIn(tab, tab.url);
    return tab.view;
  }

  destroyView(tab) {
    const view = tab.view;
    if (!view) return;
    tab.view = null;
    try {
      this.win.contentView.removeChildView(view);
      if (this.park?.children.includes(view)) this.park.removeChildView(view);
    } catch {
      /* no estaba agregada */
    }
    const wc = view.webContents;
    this.byWc.delete(wc.id);
    this.lastClick.delete(wc.id);
    if (!wc.isDestroyed()) wc.close();
  }

  setContentBounds(rect) {
    this.bounds = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(1, Math.round(rect.width)),
      height: Math.max(1, Math.round(rect.height)),
    };
    this.layout();
  }

  setOverlay(on) {
    this.overlay = !!on;
    this.layout();
  }

  /**
   * Solo la vista de la pestaña activa está en la ventana; la interfaz se dibuja detrás.
   * Las que usa el agente y no se ven quedan dentro de un View de 1×1 px: Chromium las sigue dibujando a tamaño
   * completo (capturas, clics por CDP, requestAnimationFrame) sin taparle nada al usuario ni robar el foco.
   * Una vista fuera de la ventana no se dibuja (las capturas salían vacías).
   */
  layout() {
    if (this.win.isDestroyed()) return;
    const sel = this.selected;
    const root = this.win.contentView;
    const children = root.children;
    for (const t of this.tabs) {
      if (!t.view) continue;
      const show = t === sel && !t.isBlank && !t.error && !t.blockedNav && (!this.overlay || this.fullscreen);
      const attached = children.includes(t.view);
      const inPark = !!this.park && this.park.children.includes(t.view);
      if (show) {
        if (inPark) this.park.removeChildView(t.view);
        if (!attached) root.addChildView(t.view);
        if (this.fullscreen) {
          const [w, h] = this.win.getContentSize();
          t.view.setBounds({ x: 0, y: 0, width: w, height: h });
        } else t.view.setBounds(this.bounds);
        continue;
      }
      if (attached) root.removeChildView(t.view);
      if (this.parked(t) && !t.view.webContents.isDestroyed()) {
        if (!this.park) {
          this.park = new View();
          root.addChildView(this.park, 0);
          this.park.setBounds({ x: 0, y: 0, width: 1, height: 1 });
        }
        if (!inPark) this.park.addChildView(t.view);
        t.view.setBounds({ x: 0, y: 0, width: this.bounds.width, height: this.bounds.height });
      } else if (inPark) this.park.removeChildView(t.view);
    }
  }

  async snapshot() {
    const t = this.selected;
    if (!t || !t.view || t.isBlank || t.error || t.blockedNav) return null;
    try {
      const img = await t.view.webContents.capturePage();
      return img.isEmpty() ? null : img.toDataURL();
    } catch {
      return null;
    }
  }

  // ------------------------------------------------------------------ pestañas
  openTab({ url = '', containerId = null, isPrivate = false, select = true, after = null, applyRules = true, spaceId = null }) {
    let cid = containerId;
    if (url && applyRules && !isPrivate) {
      const rc = this.store.ruleContainerFor(host(url));
      if (rc) cid = rc;
    }
    if (cid && !this.store.container(cid)) cid = null;
    const tab = new Tab(crypto.randomUUID(), cid, isPrivate, url);
    tab.spaceId = spaceId && this.spaces.some((x) => x.id === spaceId) ? spaceId : after?.spaceId || this.currentSpace;
    this.insert(tab, after);
    if (url) {
      this.createView(tab);
      tab.loading = true;
      this.loadIn(tab, url);
    }
    if (select) this.select(tab.id);
    this.changed();
    return tab;
  }

  insert(tab, after) {
    if (after) {
      const i = this.tabs.indexOf(after);
      // Después del que la abrió y de las que ese ya abrió (como en el escritorio de Chrome).
      let j = i + 1;
      while (j < this.tabs.length && this.tabs[j].openerId === after.id) j++;
      tab.openerId = after.id;
      this.tabs.splice(i < 0 ? this.tabs.length : j, 0, tab);
    } else this.tabs.push(tab);
  }

  select(id) {
    const tab = this.get(id);
    if (!tab) return;
    this.selectedId = id;
    if (tab.spaceId) this.currentSpace = tab.spaceId;
    tab.lastActive = Date.now();
    if (tab.url) this.ensureView(tab);
    this.layout();
    if (tab.view && !tab.isBlank) tab.view.webContents.focus();
    this.changed();
  }

  selectRelative(delta) {
    const list = this.spaceTabs();
    if (!list.length) return;
    const i = list.findIndex((t) => t.id === this.selectedId);
    this.select(list[(i + delta + list.length) % list.length].id);
  }

  selectIndex(i) {
    const list = this.spaceTabs();
    const t = i === -1 ? list[list.length - 1] : list[i];
    if (t) this.select(t.id);
  }

  close(id) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const tab = this.tabs[i];
    const temp = this.store.container(tab.containerId)?.temporary;
    if (!tab.private && !temp && tab.url) {
      this.closed.push({ url: tab.url, containerId: tab.containerId });
      if (this.closed.length > MAX_CLOSED) this.closed.shift();
    }
    this.destroyView(tab);
    this.tabs.splice(i, 1);
    for (const t of this.tabs) if (t.openerId === id) t.openerId = null;
    if (this.selectedId === id) {
      const opener = tab.openerId && this.get(tab.openerId);
      const same = (t) => t && t.spaceId === tab.spaceId;
      const after = this.tabs.slice(i).find(same);
      const before = this.tabs.slice(0, i).reverse().find(same);
      const next = (same(opener) && opener) || after || before;
      this.selectedId = null;
      if (next) this.select(next.id);
    }
    if (tab.private && !this.tabs.some((t) => t.private)) this.sessions.endPrivateSession();
    if (temp && !this.tabs.some((t) => t.containerId === tab.containerId)) this.emit('temporary-empty', tab.containerId);
    if (!this.spaceTabs().length) this.openTab({ containerId: this.store.space(this.currentSpace)?.containerId || null });
    this.layout();
    this.changed();
  }

  closeOthers(id) {
    const sp = this.get(id)?.spaceId;
    for (const t of [...this.tabs]) if (t.id !== id && t.spaceId === sp) this.close(t.id);
  }

  closeWhere(pred) {
    for (const t of [...this.tabs]) if (pred(t)) this.close(t.id);
  }

  reopenClosed() {
    const c = this.closed.pop();
    if (c) this.openTab({ url: c.url, containerId: c.containerId, applyRules: false });
  }

  /** toIndex es la posición dentro del espacio actual (lo que ve la barra). */
  moveInSpace(id, toIndex) {
    const list = this.spaceTabs();
    const target = list[Math.max(0, Math.min(toIndex, list.length - 1))];
    if (!target) return;
    this.move(id, this.tabs.indexOf(target));
  }

  move(id, toIndex) {
    const i = this.tabs.findIndex((t) => t.id === id);
    if (i < 0) return;
    const [t] = this.tabs.splice(i, 1);
    this.tabs.splice(Math.max(0, Math.min(toIndex, this.tabs.length)), 0, t);
    this.changed();
  }

  duplicate(id) {
    const t = this.get(id);
    if (t && t.url) this.openTab({ url: t.url, containerId: t.containerId, isPrivate: t.private, after: t, applyRules: false });
  }

  /** Reabre la pestaña en otro contenedor (si está en blanco, solo cambia su contenedor). */
  reopenIn(id, containerId, isPrivate = false) {
    const t = this.get(id);
    if (!t) return;
    if (t.isBlank) {
      this.destroyView(t);
      t.containerId = isPrivate ? null : containerId || null;
      t.private = !!isPrivate;
      this.changed();
      return;
    }
    this.openTab({ url: t.url, containerId, isPrivate, after: t, applyRules: false });
    this.close(t.id);
  }

  // ------------------------------------------------------------------ navegación
  get searchTemplate() {
    const s = this.store.settings;
    if (s.searchEngine === 'CUSTOM' && s.customSearch.includes('%s')) return s.customSearch;
    return (SEARCH_ENGINES[s.searchEngine] || SEARCH_ENGINES.DUCKDUCKGO).template;
  }

  navigate(id, input) {
    const tab = this.get(id);
    const url = toUrl(input, this.searchTemplate);
    if (!url) return;
    if (!tab) return this.openTab({ url });
    if (isHttp(url) && !tab.private) {
      const rc = this.store.ruleContainerFor(host(url));
      if (rc && rc !== tab.containerId) {
        if (tab.isBlank) {
          this.destroyView(tab);
          tab.containerId = rc;
        } else {
          this.openTab({ url, containerId: rc, after: tab, applyRules: false });
          return;
        }
      }
      const c = this.store.container(tab.containerId);
      if (!rc && c?.isolated && !this.store.belongsTo(host(url), c.id)) {
        if (tab.isBlank) {
          this.destroyView(tab);
          tab.containerId = null;
        } else return this.openTab({ url, containerId: null, after: tab, applyRules: false });
      }
    }
    this.load(tab, url);
  }

  load(tab, url) {
    tab.url = url;
    tab.error = null;
    tab.blockedNav = null;
    tab.loading = true;
    const view = tab.view && !tab.view.webContents.isDestroyed() ? tab.view : this.createView(tab);
    this.loadIn(tab, url);
    this.layout();
    if (tab.id === this.selectedId) view.webContents.focus();
    this.changed();
  }

  /** Abre una URL que llega de fuera (otra app, la línea de comandos). */
  openExternalUrl(url) {
    if (!url) return;
    this.openTab({ url: toUrl(url, this.searchTemplate) });
  }

  back(id) {
    const wc = this.get(id)?.view?.webContents;
    if (wc && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
  }

  forward(id) {
    const wc = this.get(id)?.view?.webContents;
    if (wc && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
  }

  reload(id, hard = false) {
    const t = this.get(id);
    if (!t) return;
    if (t.error || t.blockedNav || !t.view) {
      if (t.url) this.load(t, t.error?.url || t.url);
      return;
    }
    hard ? t.view.webContents.reloadIgnoringCache() : t.view.webContents.reload();
  }

  stop(id) {
    this.get(id)?.view?.webContents.stop();
  }

  setZoom(id, mode) {
    const t = this.get(id);
    const wc = t?.view?.webContents;
    if (!wc) return;
    let z = wc.getZoomFactor();
    if (mode === 'reset') z = 1;
    else if (mode === 'in') z = ZOOM_STEPS.find((s) => s > z + 0.001) || z;
    else if (mode === 'out') z = [...ZOOM_STEPS].reverse().find((s) => s < z - 0.001) || z;
    wc.setZoomFactor(z);
    t.zoom = z;
    this.changed();
  }

  setMuted(id, muted) {
    const t = this.get(id);
    if (!t?.view) return;
    t.view.webContents.setAudioMuted(muted);
    t.muted = muted;
    this.changed();
  }

  find(id, text, opts = {}) {
    const t = this.get(id);
    const wc = t?.view?.webContents;
    if (!wc) return;
    if (!text) {
      wc.stopFindInPage('clearSelection');
      t.find = { text: '', matches: 0, ordinal: 0 };
    } else {
      t.find = { ...(t.find || {}), text };
      wc.findInPage(text, { forward: opts.forward !== false, findNext: !!opts.findNext });
    }
    this.changed();
  }

  stopFind(id) {
    const t = this.get(id);
    if (!t) return;
    t.view?.webContents.stopFindInPage('clearSelection');
    t.find = null;
    this.changed();
  }

  toggleDevTools(id) {
    const wc = this.get(id)?.view?.webContents;
    if (!wc) return;
    if (wc.isDevToolsOpened()) wc.closeDevTools();
    else wc.openDevTools({ mode: 'detach', title: 'Kapsula DevTools' });
  }

  // ------------------------------------------------------------------ bloqueo de documentos
  pageUrlFor(wcId) {
    const t = this.byWc.get(wcId);
    return t ? t.pageUrl || t.url || null : null;
  }

  onBlocked(wcId) {
    const t = this.byWc.get(wcId);
    if (t) {
      t.blocked++;
      this.changed();
    }
  }

  /** Llamado desde onBeforeRequest de la sesión para cada navegación principal. */
  checkDocumentBlocked(wcId, url, referrer) {
    const t = this.byWc.get(wcId);
    if (!t || t.pending) return false;
    const guard = this.navGuard?.(t, url);
    if (guard) {
      t.error = { code: -20, desc: guard, url };
      t.loading = false;
      this.layout();
      this.changed();
      return true;
    }
    const h = host(url);
    if (!h || t.proceedHosts.has(h)) return false;
    if (!this.adblock.isDocumentBlocked(url, t.pageUrl || referrer)) return false;
    t.blockedNav = { url, host: h };
    t.loading = false;
    this.layout();
    this.changed();
    return true;
  }

  /** "Continuar de todos modos" en el aviso de sitio bloqueado. */
  proceedBlocked(id) {
    const t = this.get(id);
    if (!t || !t.blockedNav) return;
    const { url, host: h } = t.blockedNav;
    t.proceedHosts.add(h);
    this.load(t, url);
  }

  dismissBlocked(id) {
    const t = this.get(id);
    if (!t || !t.blockedNav) return;
    t.blockedNav = null;
    const wc = t.view?.webContents;
    t.url = wc ? wc.getURL() : '';
    if (!t.url) this.destroyView(t);
    this.layout();
    this.changed();
  }

  // ------------------------------------------------------------------ ventanas emergentes
  popupDecision(opener, url) {
    const openerUrl = opener.pageUrl || opener.url;
    if (this.adblock.isPopupListed(url, openerUrl)) return 'listed';
    const s = this.store.settings;
    if (!s.blockPopups) return 'allow';
    if (sameSite(url, openerUrl)) return 'allow';
    const click = opener.view ? this.lastClick.get(opener.view.webContents.id) : null;
    if (click && Date.now() - click.t < 2500 && click.href && (host(click.href) === host(url) || sameSite(click.href, url))) return 'allow';
    const site = host(openerUrl) ? baseDomain(host(openerUrl)) : '';
    if (site && s.popupAllowed.includes(site)) return 'allow';
    return 'block';
  }

  onWindowOpen(opener, details) {
    const url = details.url || '';
    const background = details.disposition === 'background-tab';
    if (isHttp(url)) {
      const decision = this.popupDecision(opener, url);
      if (decision === 'listed') {
        opener.blocked++;
        this.changed();
        return { action: 'deny' };
      }
      if (decision === 'block') {
        this.showBlockedPopup(opener, url);
        return { action: 'deny' };
      }
      if (!opener.private) {
        const rc = this.store.ruleContainerFor(host(url));
        if (rc && rc !== opener.containerId) {
          this.openTab({ url, containerId: rc, after: opener, select: !background, applyRules: false });
          return { action: 'deny' };
        }
      }
      return { action: 'allow', outlivesOpener: true, createWindow: (options) => this.adoptPopup(opener, options, false, background, url) };
    }
    if (url === '' || url === 'about:blank') {
      // window.open() vacío y luego cambia de dirección: se decide en su primera navegación.
      return { action: 'allow', outlivesOpener: true, createWindow: (options) => this.adoptPopup(opener, options, true, background, '') };
    }
    return { action: 'deny' };
  }

  adoptPopup(opener, options, pending, background, url) {
    const tab = new Tab(crypto.randomUUID(), opener.containerId, opener.private, url);
    tab.openerId = opener.id;
    const view = this.createView(tab, options);
    if (pending) {
      tab.pending = { openerId: opener.id, background };
      setTimeout(() => {
        if (tab.pending) this.destroyView(tab);
      }, 8000);
    } else this.acceptPopup(tab, opener, background);
    return view.webContents;
  }

  acceptPopup(tab, opener, background) {
    tab.pending = null;
    this.insert(tab, opener);
    if (!background) this.select(tab.id);
    this.changed();
  }

  decidePending(tab, url) {
    const opener = this.get(tab.pending.openerId);
    const background = tab.pending.background;
    if (!opener) {
      this.destroyView(tab);
      return false;
    }
    const d = this.popupDecision(opener, url);
    if (d === 'allow') {
      tab.url = url;
      this.acceptPopup(tab, opener, background);
      return true;
    }
    tab.pending = null;
    this.destroyView(tab);
    if (d === 'listed') opener.blocked++;
    else this.showBlockedPopup(opener, url);
    this.changed();
    return false;
  }

  showBlockedPopup(opener, url) {
    const h = host(opener.pageUrl || opener.url);
    this.blockedPopup = { openerTabId: opener.id, url, openerSite: h ? baseDomain(h) : '', at: Date.now() };
    this.changed();
  }

  openBlockedPopup() {
    const p = this.blockedPopup;
    if (!p) return;
    this.blockedPopup = null;
    const opener = this.get(p.openerTabId);
    this.openTab({ url: p.url, containerId: opener?.containerId, isPrivate: !!opener?.private, after: opener });
  }

  dismissBlockedPopup() {
    this.blockedPopup = null;
    this.changed();
  }

  // ------------------------------------------------------------------ eventos del WebContents
  wire(tab, view) {
    const wc = view.webContents;
    this.byWc.set(wc.id, tab);
    const navState = () => {
      if (wc.isDestroyed()) return;
      tab.canBack = wc.navigationHistory.canGoBack();
      tab.canForward = wc.navigationHistory.canGoForward();
    };

    wc.setWindowOpenHandler((d) => this.onWindowOpen(tab, d));
    // «¿Salir de esta página?»: Electron cancela la salida en silencio si nadie decide. El agente lo
    // recibe como diálogo (handle_dialog); el usuario, como una pregunta normal.
    wc.on('will-prevent-unload', (e) => {
      if (tab.agentLeaveOk && Date.now() - tab.agentLeaveOk < 15000) {
        tab.agentLeaveOk = 0;
        return e.preventDefault();
      }
      // Si se queda, la barra vuelve a mostrar la página actual (load() ya había puesto la nueva).
      const stay = () => {
        tab.url = wc.getURL();
        tab.loading = false;
        this.changed();
      };
      if (tab.agentAt && Date.now() - tab.agentAt < 4000) {
        tab.agentDialog = { type: 'beforeunload', message: '', at: Date.now() };
        return stay();
      }
      const { dialog } = require('electron');
      const choice = dialog.showMessageBoxSync(this.win, { type: 'question', buttons: ['Salir', 'Quedarse'], defaultId: 1, cancelId: 1, title: 'Kapsula', message: '¿Salir de esta página?', detail: 'Es posible que los cambios que hiciste no se guarden.' });
      if (choice === 0) e.preventDefault();
      else stay();
    });

    wc.on('did-start-loading', () => {
      tab.loading = true;
      this.changed();
    });
    wc.on('did-stop-loading', () => {
      tab.loading = false;
      navState();
      this.changed();
    });
    wc.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return;
      if (tab.pending) {
        if (isHttp(details.url) && !this.decidePending(tab, details.url)) return;
        if (!isHttp(details.url)) return;
      }
      tab.error = null;
      tab.blockedNav = null;
      tab.scripts = [];
      tab.scriptMenu = [];
      this.layout();
      this.changed();
    });
    wc.on('did-navigate', (_e, url) => {
      tab.url = url;
      tab.pageUrl = url;
      tab.blocked = 0;
      tab.favicon = null;
      tab.find = null;
      navState();
      this.layout();
      this.changed();
    });
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      tab.pageUrl = url;
      navState();
      if (!tab.private) this.store.recordVisit(url, tab.title, tab.containerId);
      this.changed();
    });
    wc.on('did-finish-load', () => {
      const url = wc.getURL();
      if (!tab.private && isHttp(url) && !tab.pending) this.store.recordVisit(url, wc.getTitle(), tab.containerId);
    });
    wc.on('page-title-updated', (_e, title) => {
      tab.title = title;
      if (!tab.private) this.store.updateTitle(wc.getURL(), title);
      this.changed();
    });
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons.find((f) => /^(https?|data):/.test(f)) || null;
      this.changed();
    });
    wc.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return; // -3: cancelada (otra navegación)
      if (code === -20 && tab.blockedNav) return; // bloqueada por Kapsula: se muestra el aviso
      tab.error = { code, desc, url };
      tab.loading = false;
      this.layout();
      this.changed();
    });
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return;
      const url = tab.url;
      this.destroyView(tab);
      tab.url = url;
      tab.error = { code: 'crash', desc: 'La página dejó de funcionar (' + details.reason + ')', url };
      this.layout();
      this.changed();
    });
    wc.on('will-navigate', (details) => this.onWillNavigate(tab, details, details.url));
    wc.on('will-redirect', (details) => {
      if (details.isMainFrame) this.onWillNavigate(tab, details, details.url, true);
    });
    wc.on('context-menu', (_e, params) => this.contextMenu(tab, params));
    wc.on('found-in-page', (_e, r) => {
      tab.find = { ...(tab.find || {}), matches: r.matches, ordinal: r.activeMatchOrdinal };
      this.changed();
    });
    wc.on('enter-html-full-screen', () => {
      this.fullscreen = true;
      this.win.setFullScreen(true);
      this.layout();
      this.changed();
    });
    wc.on('leave-html-full-screen', () => {
      this.fullscreen = false;
      this.win.setFullScreen(false);
      this.layout();
      this.changed();
    });
    wc.on('audio-state-changed', (e) => {
      tab.audible = !!e.audible;
      this.changed();
    });
    wc.on('zoom-changed', (_e, dir) => this.setZoom(tab.id, dir === 'in' ? 'in' : 'out'));
    wc.on('before-input-event', (e, input) => {
      if (this.onInput && this.onInput(input)) e.preventDefault();
    });
  }

  onWillNavigate(tab, event, url, redirect = false) {
    let scheme = '';
    try {
      scheme = new URL(url).protocol;
    } catch {
      return;
    }
    if (!INTERNAL_SCHEMES.has(scheme)) {
      // mailto:, tel:, apps… se pregunta antes de abrir fuera del navegador.
      event.preventDefault();
      this.emit('external-request', { tabId: tab.id, url });
      return;
    }
    if (tab.pending || tab.private || !isHttp(url)) return;
    const rc = this.store.ruleContainerFor(host(url));
    if (rc && rc !== tab.containerId) {
      event.preventDefault();
      this.openTab({ url, containerId: rc, after: tab, applyRules: false });
      if (redirect && !tab.view?.webContents.navigationHistory.canGoBack() && tab.view?.webContents.getURL() === '') this.close(tab.id);
      return;
    }
    // Contenedor aislado: lo que no es de sus sitios sale a una pestaña sin contenedor (o al de su regla).
    // Las redirecciones se quedan, para no romper inicios de sesión que pasan por otro dominio.
    const c = this.store.container(tab.containerId);
    if (c?.isolated && !rc && !redirect && !this.store.belongsTo(host(url), c.id)) {
      event.preventDefault();
      this.openTab({ url, containerId: null, after: tab, applyRules: false });
    }
  }

  // ------------------------------------------------------------------ menú contextual
  contextMenu(tab, p) {
    const items = [];
    const containers = this.store.containers;
    const sep = () => items.length && items[items.length - 1].type !== 'separator' && items.push({ type: 'separator' });
    const inContainer = (url) => [
      { label: 'Sin contenedor', click: () => this.openTab({ url, containerId: null, after: tab, applyRules: false }) },
      ...containers.map((c) => ({ label: c.name, click: () => this.openTab({ url, containerId: c.id, after: tab, applyRules: false }) })),
      { type: 'separator' },
      { label: 'Pestaña privada', click: () => this.openTab({ url, isPrivate: true, after: tab }) },
    ];
    const wc = tab.view.webContents;

    if (p.linkURL && /^(https?|file):/.test(p.linkURL)) {
      items.push(
        { label: 'Abrir enlace en pestaña nueva', click: () => this.openTab({ url: p.linkURL, containerId: tab.containerId, isPrivate: tab.private, after: tab }) },
        { label: 'Abrir en segundo plano', click: () => this.openTab({ url: p.linkURL, containerId: tab.containerId, isPrivate: tab.private, after: tab, select: false }) },
        { label: 'Abrir en contenedor', submenu: inContainer(p.linkURL) },
        { type: 'separator' },
        { label: 'Copiar dirección del enlace', click: () => clipboard.writeText(p.linkURL) },
        { label: 'Guardar enlace como…', click: () => wc.downloadURL(p.linkURL) },
      );
    }
    if (p.mediaType === 'image' && p.srcURL) {
      sep();
      items.push(
        { label: 'Abrir imagen en pestaña nueva', click: () => this.openTab({ url: p.srcURL, containerId: tab.containerId, isPrivate: tab.private, after: tab, applyRules: false }) },
        { label: 'Guardar imagen como…', click: () => wc.downloadURL(p.srcURL) },
        { label: 'Copiar imagen', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'Copiar dirección de la imagen', click: () => clipboard.writeText(p.srcURL) },
      );
    }
    if (p.isEditable) {
      sep();
      for (const s of (p.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
      if (p.misspelledWord) {
        items.push({ label: 'Añadir al diccionario', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) });
        items.push({ type: 'separator' });
      }
      items.push(
        { label: 'Deshacer', role: 'undo', enabled: p.editFlags.canUndo },
        { label: 'Rehacer', role: 'redo', enabled: p.editFlags.canRedo },
        { type: 'separator' },
        { label: 'Cortar', role: 'cut', enabled: p.editFlags.canCut },
        { label: 'Copiar', role: 'copy', enabled: p.editFlags.canCopy },
        { label: 'Pegar', role: 'paste', enabled: p.editFlags.canPaste },
        { label: 'Seleccionar todo', role: 'selectAll' },
      );
    } else if (p.selectionText && p.selectionText.trim()) {
      sep();
      const text = p.selectionText.trim();
      const short = text.length > 30 ? text.slice(0, 30) + '…' : text;
      const engine = (SEARCH_ENGINES[this.store.settings.searchEngine] || SEARCH_ENGINES.DUCKDUCKGO).label;
      items.push(
        { label: 'Copiar', role: 'copy' },
        { label: `Buscar «${short}» en ${engine}`, click: () => this.openTab({ url: searchUrl(text, this.searchTemplate), containerId: tab.containerId, isPrivate: tab.private, after: tab }) },
      );
    }
    if (!p.linkURL && p.mediaType !== 'image' && !p.isEditable && !p.selectionText) {
      items.push(
        { label: 'Atrás', enabled: wc.navigationHistory.canGoBack(), click: () => this.back(tab.id) },
        { label: 'Adelante', enabled: wc.navigationHistory.canGoForward(), click: () => this.forward(tab.id) },
        { label: 'Recargar', click: () => this.reload(tab.id) },
        { type: 'separator' },
        { label: 'Guardar página como…', click: () => this.emit('save-page', tab.id) },
        { label: 'Imprimir…', click: () => wc.print() },
      );
      if (!tab.private) {
        items.push({
          label: 'Reabrir en otro contenedor',
          submenu: [
            { label: 'Sin contenedor', enabled: !!tab.containerId, click: () => this.reopenIn(tab.id, null) },
            ...containers.map((c) => ({ label: c.name, enabled: c.id !== tab.containerId, click: () => this.reopenIn(tab.id, c.id) })),
            { type: 'separator' },
            { label: 'Pestaña privada', click: () => this.reopenIn(tab.id, null, true) },
          ],
        });
      }
    }
    sep();
    items.push({ label: 'Inspeccionar', click: () => {
      wc.inspectElement(p.x, p.y);
      if (wc.isDevToolsOpened()) wc.devToolsWebContents?.focus();
    } });
    Menu.buildFromTemplate(items).popup({ window: this.win });
  }

  openExternal(url) {
    return shell.openExternal(url).catch(() => {});
  }
}

module.exports = { TabManager, Tab };
