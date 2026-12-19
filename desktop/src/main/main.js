'use strict';
// Kapsula para escritorio: navegador con contenedores (sesiones aisladas de Electron), sin anuncios,
// sin rastreo y sin telemetría.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme, Menu, clipboard } = require('electron');
const { Store } = require('./store');
const { AdBlock } = require('./adblock');
const { Downloads } = require('./downloads');
const { Sessions } = require('./sessions');
const { TabManager } = require('./tabs');
const { Cleaner } = require('./cleaner');
const { ScriptManager, TEMPLATE: SCRIPT_TEMPLATE } = require('./scripts');
const { McpBridge } = require('./mcp');
const updates = require('./updates');
const identity = require('./identity');
const backup = require('./backup');
const { PageTools, registerMcpTools, perfText, uniquePath } = require('./tools');
const { Interceptor } = require('./interceptor');
const taller = require('./rastro/taller');
const { Rastro } = require('./rastro');
const { SEARCH_ENGINES, host, baseDomain, isHttp } = require('./urls');
const { ENGINE_CREDIT } = require('./filter-catalog');

const ROOT = path.join(__dirname, '..', '..');
const ASSETS = path.join(ROOT, 'assets');

app.setName('Kapsula');
if (process.platform === 'win32') app.setAppUserModelId('dev.nerdx.kapsula');
// Sin informes de fallos ni componentes que llaman a casa.
app.commandLine.appendSwitch('disable-features', 'MediaRouter,OptimizationHints,AutofillServerCommunication,InterestFeedContentSuggestions,CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-background-networking');

if (process.argv.includes('--mcp-stdio')) {
  // Puente para clientes MCP por stdio: sin ventanas y sin abrir el perfil del navegador.
  const userData = app.getPath('userData');
  app.setPath('userData', path.join(app.getPath('temp'), 'kapsula-mcp-stdio'));
  require('./mcp-stdio').run(userData, () => app.exit(0));
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let win = null;
  let store = null;
  let tabs = null;
  let adblock = null;
  let downloads = null;
  let sessions = null;
  let cleaner = null;
  let scripts = null;
  let mcp = null;
  let rastro = null;
  let tools = null;
  let interceptor = null;
  const pendingUrls = urlsFromArgv(process.argv);

  const send = (channel, payload) => {
    if (win && !win.isDestroyed()) win.webContents.send('kapsula:event', channel, payload);
  };
  const toast = (message) => send('toast', message);

  app.on('second-instance', (_e, argv) => {
    const urls = urlsFromArgv(argv);
    if (tabs) urls.forEach((u) => tabs.openExternalUrl(u));
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.on('open-url', (e, url) => {
    e.preventDefault();
    if (tabs) tabs.openExternalUrl(url);
    else pendingUrls.push(url);
  });

  // Tema claro u oscuro (ajuste «Tema»: system / light / dark). Los colores coinciden con --frame de ui.css.
  const themeColors = () => (nativeTheme.shouldUseDarkColors ? { frame: '#1C1B22', symbol: '#FBFBFE' } : { frame: '#F0F0F4', symbol: '#15141A' });
  function applyTheme() {
    const t = store?.settings.theme;
    nativeTheme.themeSource = t === 'light' || t === 'dark' ? t : 'system';
  }
  nativeTheme.on('updated', () => {
    if (!win || win.isDestroyed()) return;
    const c = themeColors();
    win.setBackgroundColor(c.frame);
    if (process.platform !== 'darwin') try { win.setTitleBarOverlay({ color: c.frame, symbolColor: c.symbol, height: 40 }); } catch {}
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
    store = new Store(path.join(app.getPath('userData'), 'data'));
    store.seedContainersIfNeeded();
    applyTheme();
    // Contenedores temporales de la sesión anterior: se borran (sus datos los quita cleanupOrphans).
    for (const c of store.temporaryContainers) store.deleteContainer(c.id);

    const bounds = store.read('window', null);
    win = new BrowserWindow({
      width: bounds?.width || 1280,
      height: bounds?.height || 820,
      x: bounds?.x,
      y: bounds?.y,
      minWidth: 640,
      minHeight: 420,
      show: false,
      backgroundColor: themeColors().frame,
      title: 'Kapsula',
      icon: path.join(ROOT, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
      titleBarStyle: 'hidden',
      titleBarOverlay: process.platform === 'darwin' ? true : { color: themeColors().frame, symbolColor: themeColors().symbol, height: 40 },
      webPreferences: {
        preload: path.join(__dirname, '..', 'preload', 'ui-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: true,
      },
    });
    if (bounds?.maximized) win.maximize();

    downloads = new Downloads({ store, notify: (ev, p) => onDownloadEvent(ev, p) });
    adblock = new AdBlock({
      store,
      assetsDir: ASSETS,
      pageUrlFor: (id) => (tabs ? tabs.pageUrlFor(id) : null),
      onBlocked: (id) => tabs && tabs.onBlocked(id),
      onStatus: (s) => send('adblock-status', s),
    });
    sessions = new Sessions({ store, adblock, downloads });
    sessions.cleanupOrphans();
    tabs = new TabManager({ win, store, sessions, adblock, onInput: (input) => handleShortcut(input) });
    sessions.tabs = tabs;
    cleaner = new Cleaner({ store, sessions, tabs });
    scripts = new ScriptManager(store);
    mcp = new McpBridge({ store, tabs, notify: send, dataDir: app.getPath('userData') });
    mcp.attachDownloads(downloads);
    rastro = new Rastro({
      dir: path.join(app.getPath('userData'), 'rastro'),
      store,
      tabs,
      canUse: (t) => !!store.settings.mcpEnabled && mcp.canUse(t),
      notify: send,
    });
    mcp.rastro = rastro;
    mcp.cleaner = cleaner;
    mcp.sessions = sessions;
    interceptor = new Interceptor({ store, tabs, notify: send });
    interceptor.isRecorded = (wc) => !!rastro._recorder?.attached?.has(wc.id);
    interceptor.hostAllowed = (url) => rastro.hostAllowed(url);
    interceptor.onRefresh = () => rastro.recording && rastro.control.refreshFetch().catch(() => {});
    rastro.interceptor = interceptor;
    tabs.interceptorStatus = () => {
      const n = interceptor.paused.size;
      return n || interceptor.breakpoints.length || interceptor.compiled.length ? { paused: n, breakpoints: interceptor.breakpoints.length, rules: interceptor.compiled.length } : null;
    };
    tools = new PageTools({ store, tabs, notify: send, downloadsDir: app.getPath('downloads') });
    mcp.extraTools = registerMcpTools(tools);
    tabs.recordingStatus = () => tools.status();
    tabs.on('view-created', (tab, wc) => wc.on('did-navigate', (_e, url) => tools.onNavigate(tab, url)));
    tabs.rastroStatus = () => (rastro.recording ? rastro.status() : null);

    tabs.on('state', (s) => send('tabs', s));
    tabs.on('temporary-empty', (cid) => {
      if (store.container(cid)?.temporary) cleaner.deleteContainer(cid).catch((e) => console.error(e));
    });
    store.on('container-updated', (c) => {
      sessions.applyContainer(c);
      tabs.containerUpdated(c);
    });
    tabs.on('external-request', (r) => send('external-request', r));
    tabs.on('save-page', (id) => savePage(id));
    store.on('change', (key) => {
      if (['containers', 'rules', 'bookmarks', 'settings', 'shield', 'filterLists', 'downloads', 'history', 'scripts', 'macros'].includes(key)) send('data-changed', key);
    });

    win.webContents.on('before-input-event', (e, input) => {
      if (handleShortcut(input)) e.preventDefault();
    });
    win.webContents.setWindowOpenHandler(({ url }) => {
      if (isHttp(url)) tabs.openTab({ url });
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.on('enter-full-screen', () => send('window-fullscreen', true));
    win.on('leave-full-screen', () => {
      send('window-fullscreen', false);
      if (tabs.fullscreen) {
        tabs.fullscreen = false;
        tabs.selected?.view?.webContents.executeJavaScript('document.fullscreenElement && document.exitFullscreen()', true).catch(() => {});
        tabs.layout();
        tabs.changed();
      }
    });
    win.on('resize', () => tabs.layout());
    win.on('close', () => saveWindowBounds());
    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(__dirname, '..', 'ui', 'index.html'));

    win.webContents.once('did-finish-load', () => {
      tabs.restore(pendingUrls.splice(0));
      mcp.apply().catch(() => {});
      autoCheckUpdates();
      adblock.load().then(() => adblock.scheduleAutoUpdate()).catch((e) => adblock.setStatus('error', 'Error al cargar el motor: ' + e.message));
    });
  });

  // Actualizaciones: busca al iniciar y cada 6 h; la versión instalada descarga, verifica e instala al cerrar.
  const updater = { state: 'idle', info: null, file: null, progress: 0, error: null, installing: false };
  const canSelfUpdate = () => process.platform === 'win32' && app.isPackaged && !process.env.PORTABLE_EXECUTABLE_FILE;
  const updateView = () => ({ state: updater.state, latest: updater.info?.latest || null, current: app.getVersion(), progress: updater.progress, error: updater.error, selfUpdate: canSelfUpdate(), url: updater.info?.url || updates.PAGE });
  const pushUpdate = () => send('update-state', updateView());
  async function downloadUpdate(info) {
    if (!canSelfUpdate() || !store.settings.autoUpdate || !info?.available) return;
    if (updater.state === 'downloading' || (updater.state === 'ready' && updater.info?.latest === info.latest)) return;
    updater.info = info;
    updater.state = 'downloading';
    updater.progress = 0;
    updater.error = null;
    pushUpdate();
    let last = 0;
    try {
      updater.file = await updates.download(info, path.join(app.getPath('userData'), 'actualizaciones'), (got, total) => {
        updater.progress = total ? Math.round((got / total) * 100) : 0;
        if (Date.now() - last > 1000) {
          last = Date.now();
          pushUpdate();
        }
      });
      updater.state = 'ready';
      pushUpdate();
      toast(`Kapsula ${info.latest} está lista: se instalará al cerrar Kapsula (o reinicia ahora desde la barra).`);
    } catch (e) {
      updater.state = 'error';
      updater.error = e.message;
      pushUpdate();
    }
  }
  async function checkForUpdates() {
    store.setSetting('lastUpdateCheck', Date.now());
    const r = await updates.check(app.getVersion());
    if (r.available) {
      updater.info = updater.state === 'idle' || updater.state === 'error' ? r : updater.info;
      if (canSelfUpdate() && store.settings.autoUpdate) downloadUpdate(r);
      else {
        updater.state = updater.state === 'idle' ? 'available' : updater.state;
        updater.info = r;
        pushUpdate();
      }
    }
    return { ...r, ...updateView() };
  }
  function autoCheckUpdates() {
    const run = () => {
      if (!store.settings.checkUpdates || Date.now() - (store.settings.lastUpdateCheck || 0) < 6 * 3600 * 1000) return;
      checkForUpdates().catch(() => {});
    };
    setTimeout(run, 15000);
    setInterval(run, 3600 * 1000).unref();
  }

  app.on('window-all-closed', () => app.quit());
  // Proxy con usuario y contraseña: se responden con los datos del contenedor dueño de la sesión.
  app.on('login', (event, wc, _details, authInfo, callback) => {
    if (!authInfo.isProxy || !sessions) return;
    const cred = sessions.proxyCredentials(wc?.session);
    if (!cred) return;
    event.preventDefault();
    callback(cred.user, cred.pass);
  });
  app.on('before-quit', () => {
    // Instala la versión ya descargada y verificada al cerrar (el instalador espera a que Kapsula termine).
    if (updater.state === 'ready' && updater.file && !updater.installing && store?.settings.autoUpdate) {
      updater.installing = true;
      try {
        updates.install(updater.file, { relaunch: false });
      } catch (e) {
        console.error(e);
      }
    }
    if (mcp) {
      mcp.stop();
      mcp.history.flush();
    }
    if (rastro) rastro.shutdown();
    if (tabs) tabs.persist();
    if (store) store.flush();
  });

  function saveWindowBounds() {
    if (!win || win.isDestroyed()) return;
    const b = win.getNormalBounds();
    fs.writeFileSync(path.join(store.dir, 'window.json'), JSON.stringify({ ...b, maximized: win.isMaximized() }));
  }

  function onDownloadEvent(ev, p) {
    if (ev === 'download-started') toast(`Descargando ${p.filename}`);
    if (ev === 'download-done') toast(`Descarga completa: ${p.filename}`);
    send('downloads-changed', null);
  }

  async function savePage(id) {
    const t = tabs.get(id);
    const wc = t?.view?.webContents;
    if (!wc) return;
    const name = (t.title || host(t.url) || 'pagina').replace(/[<>:"/\\|?*]/g, '_').slice(0, 120);
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), name + '.html'), filters: [{ name: 'Página web completa', extensions: ['html'] }] });
    if (!r.canceled && r.filePath) wc.savePage(r.filePath, 'HTMLComplete').then(() => toast('Página guardada')).catch(() => toast('No se pudo guardar la página'));
  }

  // ------------------------------------------------------------------ atajos de teclado
  function handleShortcut(input) {
    if (input.type !== 'keyDown') return false;
    const ctrl = process.platform === 'darwin' ? input.meta : input.control;
    const k = input.key.toLowerCase();
    const sel = tabs?.selected;
    const id = sel?.id;
    const act = (fn) => {
      fn();
      return true;
    };
    if (ctrl && input.shift) {
      if (k === 't') return act(() => tabs.reopenClosed());
      if (k === 'n' || k === 'p') return act(() => tabs.openTab({ isPrivate: true }));
      if (k === 'i' || k === 'j') return act(() => id && tabs.toggleDevTools(id));
      if (k === 'tab') return act(() => tabs.selectRelative(-1));
      if (k === 'delete') return act(() => send('open-panel', 'fire'));
      if (k === 'r') return act(() => id && tabs.reload(id, true));
      if (k === 'b') return act(() => send('open-panel', 'bookmarks'));
      return false;
    }
    if (ctrl && input.alt && !input.shift && k === 't') return act(() => api.newTemporaryTab());
    if (ctrl && input.alt && !input.shift && /^[1-9]$/.test(k)) return act(() => tabs.spaces[Number(k) - 1] && tabs.switchSpace(tabs.spaces[Number(k) - 1].id));
    if (ctrl && !input.alt) {
      if (k === 't') return act(() => send('new-tab', null));
      if (k === 'w' || k === 'f4') return act(() => id && tabs.close(id));
      if (k === 'l' || k === 'e') return act(() => send('focus-address', null));
      if (k === 'k') return act(() => send('palette', null));
      if (k === 'r') return act(() => id && tabs.reload(id));
      if (k === 'f') return act(() => send('find', null));
      if (k === 'd') return act(() => send('toggle-bookmark', null));
      if (k === 'h') return act(() => send('open-panel', 'history'));
      if (k === 'j') return act(() => send('open-panel', 'downloads'));
      if (k === 'p') return act(() => sel?.view?.webContents.print());
      if (k === 's') return act(() => id && savePage(id));
      if (k === 'u') return act(() => id && tabs.toggleDevTools(id));
      if (k === 'tab') return act(() => tabs.selectRelative(1));
      if (k === 'pagedown') return act(() => tabs.selectRelative(1));
      if (k === 'pageup') return act(() => tabs.selectRelative(-1));
      if (k === '+' || k === '=' || k === 'add') return act(() => id && tabs.setZoom(id, 'in'));
      if (k === '-' || k === 'subtract') return act(() => id && tabs.setZoom(id, 'out'));
      if (k === '0') return act(() => id && tabs.setZoom(id, 'reset'));
      if (k === ',') return act(() => send('open-panel', 'settings'));
      if (/^[1-8]$/.test(k)) return act(() => tabs.selectIndex(Number(k) - 1));
      if (k === '9') return act(() => tabs.selectIndex(-1));
      return false;
    }
    if (input.alt && !ctrl) {
      if (k === 'arrowleft') return act(() => id && tabs.back(id));
      if (k === 'arrowright') return act(() => id && tabs.forward(id));
      if (k === 'home') return act(() => send('new-tab', null));
      return false;
    }
    if (k === 'f5') return act(() => id && tabs.reload(id));
    if (k === 'f12') return act(() => id && tabs.toggleDevTools(id));
    if (k === 'f11') return act(() => win.setFullScreen(!win.isFullScreen()));
    if (k === 'f6') return act(() => send('focus-address', null));
    if (k === 'escape' && sel?.find) return act(() => tabs.stopFind(id));
    return false;
  }

  // ------------------------------------------------------------------ API para la interfaz
  const containerLabel = (cid, priv) => (priv ? 'Privada' : store.container(cid)?.name || 'Sin contenedor');

  const api = {
    init: () => ({
      platform: process.platform,
      version: app.getVersion(),
      selfUpdate: canSelfUpdate(),
      portable: !!process.env.PORTABLE_EXECUTABLE_FILE,
      versions: { electron: process.versions.electron, chrome: process.versions.chrome },
      engines: Object.entries(SEARCH_ENGINES).map(([id, e]) => ({ id, label: e.label })),
      data: dataSnapshot(),
      tabs: tabs.state(),
      adblock: adblock.status,
      credits: ENGINE_CREDIT,
    }),
    data: () => dataSnapshot(),

    // pestañas
    newTab: (o = {}) => {
      // Sin contenedor elegido, se usa el predeterminado del espacio actual (si tiene).
      const cid = o.containerId === undefined && !o.private ? store.space(tabs.currentSpace)?.containerId || null : o.containerId || null;
      return tabs.openTab({ url: o.url || '', containerId: cid, isPrivate: !!o.private, applyRules: o.url ? true : false }).id;
    },
    switchSpace: (id) => tabs.switchSpace(id),
    moveToSpace: (tabId, spaceId) => tabs.moveToSpace(tabId, spaceId),
    createSpace: (name, color, cid) => {
      const sp = store.createSpace(name, color, cid);
      tabs.switchSpace(sp.id);
      return sp;
    },
    updateSpace: (id, patch) => store.updateSpace(id, patch),
    deleteSpace: (id) => {
      if (!store.deleteSpace(id)) return false;
      tabs.spaceDeleted(id);
      return true;
    },
    moveSpace: (id, d) => store.moveSpace(id, d),
    closeTab: (id) => tabs.close(id),
    closeOthers: (id) => tabs.closeOthers(id),
    selectTab: (id) => tabs.select(id),
    moveTab: (id, i) => tabs.moveInSpace(id, i),
    duplicateTab: (id) => tabs.duplicate(id),
    reopenClosed: () => tabs.reopenClosed(),
    reopenIn: (id, cid, priv) => tabs.reopenIn(id, cid, priv),
    navigate: (id, input) => tabs.navigate(id, input),
    back: (id) => tabs.back(id),
    forward: (id) => tabs.forward(id),
    reload: (id, hard) => tabs.reload(id, hard),
    stop: (id) => tabs.stop(id),
    zoom: (id, mode) => tabs.setZoom(id, mode),
    mute: (id, m) => tabs.setMuted(id, m),
    find: (id, text, opts) => tabs.find(id, text, opts),
    stopFind: (id) => tabs.stopFind(id),
    devtools: (id) => tabs.toggleDevTools(id),
    print: (id) => tabs.get(id)?.view?.webContents.print(),
    savePage: (id) => savePage(id),
    savePdf: async (id, opts = {}) => {
      const t = tabs.get(id);
      if (!t?.url) return null;
      const r = await dialog.showSaveDialog(win, { defaultPath: uniquePath(tools.defaultPdfPath(t)), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return null;
      try {
        await tools.pdf(id, r.filePath, opts);
        toast('PDF guardado');
        return r.filePath;
      } catch (e) {
        toast('No se pudo guardar el PDF: ' + e.message);
        return null;
      }
    },
    emulationOptions: () => tools.options(),
    getEmulation: (id) => tabs.get(id)?.emulation || null,
    setEmulation: (id, e) => tools.setEmulation(id, e),
    measure: (id, opts) => tools.measure(id, opts || {}),
    perfText: (r) => perfText(r),
    showFile: (p) => p && fs.existsSync(p) && shell.showItemInFolder(p),
    recStart: (id) => tools.startRecording(id),
    recStop: (discard, name) => tools.stopRecording(!!discard, name),
    macros: () => tools.macros,
    renameMacro: (id, name) => tools.renameMacro(id, name),
    deleteMacro: (id) => tools.deleteMacro(id),
    runMacro: async (id, tabId, values) => {
      const r = await tools.runMacro(id, tabId, { values: values || {} });
      toast(r.ok ? 'Guion completado' : 'El guion se detuvo: ' + r.log[r.log.length - 1]);
      return r;
    },
    exportMacro: async (id, kind) => {
      const m = tools.macros.find((x) => x.id === id);
      if (!m) return null;
      const pw = kind === 'playwright';
      const safe = m.name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'guion';
      const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), safe + (pw ? '.spec.js' : '.kapsula-guion.json')), filters: [pw ? { name: 'Prueba de Playwright', extensions: ['js'] } : { name: 'Guion de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, pw ? tools.toPlaywright(id) : JSON.stringify(tools.exportMacro(id), null, 2));
      toast('Guion exportado');
      return r.filePath;
    },
    importMacro: async () => {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Guion de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      try {
        return tools.importMacro(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
      } catch (e) {
        toast(e.message);
        return null;
      }
    },
    proceedBlocked: (id) => tabs.proceedBlocked(id),
    dismissBlocked: (id) => tabs.dismissBlocked(id),
    focusPage: () => tabs.selected?.view?.webContents.focus(),

    // vista
    contentBounds: (r) => tabs.setContentBounds(r),
    overlay: (on) => tabs.setOverlay(on),
    snapshot: () => tabs.snapshot(),
    toggleFullscreen: () => win.setFullScreen(!win.isFullScreen()),

    // ventanas emergentes y enlaces externos
    openBlockedPopup: () => tabs.openBlockedPopup(),
    dismissBlockedPopup: () => tabs.dismissBlockedPopup(),
    allowPopups: (site) => {
      store.setPopupAllowed(site, true);
      tabs.openBlockedPopup();
    },
    removePopupSite: (site) => store.setPopupAllowed(site, false),
    openExternal: (url) => {
      if (!/^(javascript|file|data):/i.test(url)) shell.openExternal(url).catch(() => toast('No hay ninguna app para abrir este enlace'));
    },

    // sugerencias, favoritos, historial
    suggest: (q) => store.suggest(q),
    toggleBookmark: (url, title) => store.toggleBookmark(url, title),
    updateBookmark: (id, title, url) => store.updateBookmark(id, title, url),
    deleteBookmark: (id) => store.deleteBookmark(id),
    history: (q, limit = 300) => {
      const s = String(q || '').toLowerCase();
      const out = [];
      for (const h of store.history) {
        if (!s || h.url.toLowerCase().includes(s) || (h.title || '').toLowerCase().includes(s)) out.push(h);
        if (out.length >= limit) break;
      }
      return out;
    },
    deleteHistory: (id) => store.deleteHistoryEntry(id),
    clearHistory: () => store.clearHistory(),

    // descargas
    downloads: () => store.downloads,
    openDownload: (id) => downloads.open(id),
    showDownload: (id) => downloads.show(id),
    pauseDownload: (id) => downloads.pause(id),
    resumeDownload: (id) => downloads.resume(id),
    cancelDownload: (id) => downloads.cancel(id),
    removeDownload: (id) => store.deleteDownload(id),
    clearDownloads: () => store.clearDownloads(),
    openDownloadsFolder: () => shell.openPath(app.getPath('downloads')),

    // contenedores y reglas
    createContainer: (name, color, icon, extra) => store.createContainer(name, color, icon, extra || {}),
    containerOptions: () => ({
      ua: Object.entries(identity.UA_PRESETS).map(([key, p]) => ({ key, label: p.label })),
      langs: identity.LANGS,
      timezones: identity.TIMEZONES,
      presets: identity.ISOLATION_PRESETS.map((p) => ({ ...p, active: store.containers.some((c) => c.preset === p.key) })),
    }),
    checkProxy: (text) => {
      const p = identity.parseProxy(text);
      return p ? { ok: true, label: p.label, auth: !!p.user } : { ok: false };
    },
    applyIsolationPreset: (key) => {
      const p = identity.ISOLATION_PRESETS.find((x) => x.key === key);
      if (!p) return null;
      let c = store.containers.find((x) => x.preset === key);
      if (!c) c = store.createContainer(p.name, p.color, p.icon, { isolated: true, preset: key });
      else store.updateContainer(c.id, { isolated: true });
      for (const d of p.domains) store.setRule(d, c.id, true);
      toast(`«${c.name}» aislado: ${p.domains.length} sitios`);
      return c.id;
    },
    newTemporaryTab: (url) => {
      const n = store.containers.filter((c) => c.temporary).length + 1;
      const colors = ['#FF9F00', '#FFCB00', '#00C79A', '#AF51F5', '#FF613D', '#0061E0'];
      const c = store.createContainer(`Temporal ${n}`, colors[(n - 1) % colors.length], 'timer', { temporary: true });
      return tabs.openTab({ url: url || '', containerId: c.id, applyRules: false }).id;
    },
    exportBackup: async (sections) => {
      const date = new Date().toISOString().slice(0, 10);
      const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), `kapsula-respaldo-${date}.json`), filters: [{ name: 'Respaldo de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, JSON.stringify(backup.exportData(store, scripts, sections), null, 2));
      toast('Respaldo guardado');
      return r.filePath;
    },
    importBackup: async (sections) => {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Respaldo de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      try {
        const n = backup.importData(store, scripts, JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')), sections);
        toast(`Importado: ${n.containers} contenedores, ${n.rules} reglas, ${n.bookmarks} favoritos, ${n.scripts} scripts, ${n.settings} ajustes`);
        return n;
      } catch (e) {
        toast(e.message);
        return null;
      }
    },
    updateContainer: (id, patch) => store.updateContainer(id, patch),
    deleteContainer: (id) => cleaner.deleteContainer(id),
    moveContainer: (id, d) => store.moveContainer(id, d),
    setRule: (domain, cid, sub) => store.setRule(domain, cid, sub),
    deleteRule: (id) => store.deleteRule(id),
    assignSite: (tabId, cid) => {
      const t = tabs.get(tabId);
      const h = host(t?.url);
      if (!h) return null;
      const domain = store.setRule(h, cid, true);
      if (domain && t.containerId !== cid && !t.private) tabs.reopenIn(t.id, cid);
      return domain;
    },

    // ajustes
    setSetting: (name, value) => {
      store.setSetting(name, value);
      if (name === 'restoreTabs') tabs.persist();
      if (name === 'theme') applyTheme();
    },
    makeDefaultBrowser: () => {
      if (process.platform === 'win32') shell.openExternal('ms-settings:defaultapps?registeredAppUser=Kapsula').catch(() => shell.openExternal('ms-settings:defaultapps'));
      else {
        app.setAsDefaultProtocolClient('http');
        app.setAsDefaultProtocolClient('https');
        toast('Kapsula se registró para abrir enlaces web');
      }
    },
    isDefaultBrowser: () => app.isDefaultProtocolClient('https'),

    // bloqueador y escudo
    adblockStatus: () => adblock.status,
    setSiteBlocking: (tabId, on) => {
      const t = tabs.get(tabId);
      const h = host(t?.url);
      if (!h) return;
      store.setExempt(baseDomain(h).replace(/^www\./, ''), !on);
      tabs.reload(tabId);
    },
    removeExemption: (site) => store.setExempt(site, false),
    setListEnabled: (id, on) => adblock.setListEnabled(id, on),
    addCustomList: async (url) => {
      try {
        await adblock.addCustomList(String(url).trim());
        return null;
      } catch (e) {
        return e.message;
      }
    },
    removeList: (id) => adblock.removeList(id),
    updateLists: async () => {
      const n = await adblock.updateNow();
      toast(n > 0 ? `Listas actualizadas (${n} con cambios)` : 'Las listas ya estaban al día');
    },

    // limpiar
    fireContainer: async (cid, priv, history) => {
      await cleaner.clearContainer(cid, priv, history);
      toast(`Se limpió ${containerLabel(cid, priv)}`);
    },
    fireSite: async (tabId, history) => {
      const site = await cleaner.clearSite(tabId, history);
      if (site) toast(`Se borraron los datos de ${site} en este contenedor`);
    },
    fireAll: async (history) => {
      await cleaner.clearAll(history);
      toast('Se limpiaron todos los contenedores');
    },

    // scripts de usuario
    scripts: () => scripts.list,
    scriptTemplate: () => SCRIPT_TEMPLATE,
    saveScript: (s) => scripts.upsert(s),
    setScriptEnabled: (id, on) => {
      scripts.setEnabled(id, on);
    },
    deleteScript: (id) => scripts.remove(id),
    runScriptCommand: (tabId, cmdId) => tabs.get(tabId)?.view?.webContents.send('kapsula:script-command', cmdId),
    exportScripts: async (ids) => {
      const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('downloads'), 'kapsula-scripts.json'), filters: [{ name: 'Scripts de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePath) return null;
      fs.writeFileSync(r.filePath, JSON.stringify(scripts.exportAll(ids), null, 2));
      toast('Scripts exportados');
      return r.filePath;
    },
    importScripts: async () => {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Scripts de Kapsula', extensions: ['json'] }] });
      if (r.canceled || !r.filePaths[0]) return null;
      try {
        const n = scripts.importData(JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')));
        toast(`${n} scripts importados (desactivados para que los revises)`);
        return n;
      } catch (e) {
        toast(e.message);
        return null;
      }
    },

    // agentes de IA (MCP)
    mcpStatus: () => ({ ...mcp.status, ...(store.settings.mcpEnabled ? mcp.clientConfig() : {}) }),
    mcpSet: async (patch) => {
      for (const [k, v] of Object.entries(patch || {})) if (k.startsWith('mcp')) store.setSetting(k, v);
      if (!store.settings.mcpEnabled && rastro.recording) await rastro.stop().catch(() => {});
      await mcp.apply();
      return { ...mcp.status, ...(store.settings.mcpEnabled ? mcp.clientConfig() : {}) };
    },
    // Rastro (grabador de tráfico)
    rastroStatus: () => ({ ...rastro.status(), enabled: rastro.enabled, dir: rastro.dir }),
    rastroSet: async (patch) => {
      for (const [k, v] of Object.entries(patch || {})) if (k.startsWith('rastro')) store.setSetting(k, v);
      if (!store.settings.rastroEnabled && rastro.recording) await rastro.stop().catch(() => {});
      return { ...rastro.status(), enabled: rastro.enabled };
    },
    rastroFullControl: (on) => {
      store.setSetting('rastroAnyHost', !!on);
      store.setSetting('rastroShowSecrets', !!on);
      store.setSetting('rastroRedactCards', !on);
      store.setSetting('rastroIntercept', true);
    },
    rastroCaptures: () => (rastro.enabled || require('fs').existsSync(path.join(rastro.dir, 'rastro.db')) ? rastro.captures() : []),
    rastroStart: (name) => rastro.start({ name }).catch((e) => {
      toast(e.message);
      return null;
    }),
    rastroStop: () => rastro.stop().catch((e) => {
      toast(e.message);
      return null;
    }),
    rastroDelete: (id) => rastro.deleteCapture(id),
    rastroResume: (id) => rastro.control.resume(id).catch((e) => toast(e.message)),
    rastroDrop: (id) => rastro.control.drop(id).catch((e) => toast(e.message)),
    rastroWipe: () => rastro.wipe(),
    rastroExportHar: (id) => {
      const r = rastro.exportHar(id, !!store.settings.rastroShowSecrets);
      shell.showItemInFolder(r.path);
      return r;
    },
    rastroReport: (id) => {
      const r = rastro.exportReport(id);
      shell.openPath(r.path);
      return r.path;
    },
    interceptorStatus: () => interceptor.status(),
    responderSave: (rule) => {
      try {
        return interceptor.upsertRule(rule);
      } catch (e) {
        toast(e.message);
        return null;
      }
    },
    responderRemove: (id) => interceptor.removeRule(id),
    responderToggle: (id, on) => interceptor.setRuleEnabled(id, on),
    breakpointAdd: (b) => {
      try {
        return interceptor.addBreakpoint(b);
      } catch (e) {
        toast(e.message);
        return null;
      }
    },
    breakpointRemove: (id) => interceptor.removeBreakpoint(id),
    pausedResume: (id, patch) => interceptor.resume(id, patch || {}).catch((e) => toast(e.message)),
    pausedDrop: (id) => interceptor.drop(id).catch((e) => toast(e.message)),
    rastroExchanges: (captureId, filter = {}, offset = 0) => {
      const cid = rastro.captureId(captureId);
      const where = ['captureId = ?'];
      const args = [cid];
      if (filter.text) {
        where.push('url LIKE ?');
        args.push(`%${filter.text}%`);
      }
      if (filter.errors) where.push('(error IS NOT NULL OR status >= 400)');
      if (filter.type) {
        where.push('LOWER(resourceType) = ?');
        args.push(String(filter.type).toLowerCase());
      }
      const w = where.join(' AND ');
      const total = rastro.db.get(`SELECT COUNT(*) AS n FROM exchanges WHERE ${w}`, ...args).n;
      const rows = rastro.db.all(`SELECT id, method, url, resourceType AS type, status, respBytes AS bytes, error, sw, ts, endTs FROM exchanges WHERE ${w} ORDER BY seq LIMIT 300 OFFSET ?`, ...args, offset);
      return { captureId: cid, capture: rastro.db.capture(cid), total, rows };
    },
    rastroExchange: (id) => {
      // La interfaz es del usuario: ve sus propios datos completos (el ocultamiento es para el agente).
      const e = rastro.exchange(id);
      const body = (sha) => {
        if (!sha) return null;
        const info = rastro.db.bodyInfo(sha);
        const buf = rastro.db.readBody(sha);
        if (!buf) return null;
        const textual = require('./rastro/redact').isTextual(info?.contentType);
        return { contentType: info?.contentType, bytes: buf.length, text: textual ? buf.subarray(0, 256 * 1024).toString('utf8') : null, truncated: textual && buf.length > 256 * 1024 };
      };
      return { ...e, reqHeaders: JSON.parse(e.reqHeadersJson || '[]'), respHeaders: JSON.parse(e.respHeadersJson || '[]'), reqBody: body(e.reqBodySha), respBody: body(e.respBodySha), request: taller.requestOf(rastro.db, e, true) };
    },
    rastroAsCode: (id, format) => taller.toCode(taller.requestOf(rastro.db, rastro.exchange(id), true), format),
    rastroReplay: async (req, containerId) => {
      try {
        return await taller.replay(sessions.get(containerId || null, false), req);
      } catch (e) {
        return { error: e.message };
      }
    },
    rastroCompare: (a, b) => {
      const r = taller.compare(rastro.db, rastro.captureId(a), rastro.captureId(b));
      return { ...r, text: taller.compareText(r) };
    },
    rastroSearch: (cid, q) => {
      try {
        return taller.search(rastro.db, rastro.captureId(cid), q, { includeSecrets: true, limit: 200 });
      } catch (e) {
        return { error: e.message, matches: [] };
      }
    },
    rastroOpenFolder: () => {
      require('fs').mkdirSync(rastro.dir, { recursive: true });
      shell.openPath(rastro.dir);
    },
    agentAnswer: (id, ans) => mcp.answer(id, ans),
    agentHistory: (opts) => mcp.history.list(opts),
    agentHistoryShot: (id) => mcp.history.shotDataUrl(id),
    agentHistoryClear: () => {
      mcp.history.clear();
      return true;
    },
    mcpChooseUploadDir: async () => {
      const r = await dialog.showOpenDialog(win, { title: 'Carpeta que el agente puede subir a sitios web', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return store.settings.mcpUploadDir;
      store.setSetting('mcpUploadDir', r.filePaths[0]);
      return r.filePaths[0];
    },
    mcpOpenUploadDir: () => store.settings.mcpUploadDir && shell.openPath(store.settings.mcpUploadDir),
    checkUpdates: () => checkForUpdates(),
    updateState: () => updateView(),
    updateNow: () => {
      if (updater.state !== 'ready' || !updater.file) return false;
      updater.installing = true;
      updates.install(updater.file, { relaunch: true });
      setTimeout(() => app.quit(), 300);
      return true;
    },
    openUpdatePage: (url) => tabs.openTab({ url: url && url.startsWith('https://github.com/') ? url : updates.PAGE }),
    mcpRegenerateToken: () => {
      mcp.regenerateToken();
      return mcp.clientConfig();
    },

    copy: (text) => clipboard.writeText(String(text)),
    quit: () => app.quit(),
  };

  function dataSnapshot() {
    return {
      settings: store.settings,
      containers: store.containers,
      rules: store.rules,
      bookmarks: store.bookmarks,
      shield: store.shield,
      filterLists: store.filterLists,
      downloadsActive: store.downloads.filter((d) => d.state === 'progressing').length,
    };
  }

  ipcMain.handle('kapsula:api', async (event, method, ...args) => {
    if (!win || event.sender !== win.webContents) throw new Error('origen no permitido');
    const fn = api[method];
    if (!fn) throw new Error('método desconocido: ' + method);
    return fn(...args);
  });

  // ------------------------------------------------------------------ canales de las páginas (scripts)
  const tabOf = (event) => (tabs ? tabs.byWc.get(event.sender.id) : null);
  ipcMain.on('kapsula:scripts-for', (event, href, isTop) => {
    const t = tabOf(event);
    if (!t || !scripts) {
      event.returnValue = [];
      return;
    }
    const list = scripts.forPage(String(href), t.containerId, t.private, !!isTop);
    event.returnValue = list.map((s) => ({
      id: s.id,
      name: s.name,
      code: s.code,
      runAt: s.runAt,
      mode: s.mode,
      world: 1000 + Math.max(0, scripts.list.indexOf(s)),
      values: scripts.values(s.id),
      containerName: t.private ? 'Privada' : store.container(t.containerId)?.name || 'Sin contenedor',
    }));
  });
  ipcMain.on('kapsula:scripts-ran', (event, ids) => {
    const t = tabOf(event);
    if (!t) return;
    t.scripts = (ids || []).filter((id) => scripts.get(id));
    tabs.changed();
  });
  ipcMain.on('kapsula:script-value', (event, sid, key, value) => {
    if (tabOf(event)) scripts.setValue(String(sid), String(key), value);
  });
  ipcMain.on('kapsula:script-error', (event, sid, message) => {
    if (!tabOf(event)) return;
    scripts.setError(String(sid), message);
    send('toast', `Error en el script «${scripts.get(String(sid))?.name || ''}»`);
  });
  ipcMain.on('kapsula:script-menu', (event, sid, cmdId, name) => {
    const t = tabOf(event);
    if (!t || !scripts.get(String(sid))) return;
    t.scriptMenu = [...t.scriptMenu.filter((c) => c.id !== cmdId), { id: String(cmdId), sid: String(sid), name: String(name).slice(0, 80) }];
    tabs.changed();
  });
  ipcMain.on('kapsula:script-action', (event, sid, type, args) => {
    const t = tabOf(event);
    const s = scripts.get(String(sid));
    if (!t || !s) return;
    const a = Array.isArray(args) ? args : [];
    if (type === 'notify') send('toast', `${s.name}: ${String(a[0]).slice(0, 300)}`);
    else if (type === 'copy') clipboard.writeText(String(a[0]));
    else if (type === 'openTab' && isHttp(String(a[0]))) tabs.openTab({ url: String(a[0]), containerId: t.containerId, isPrivate: t.private, after: t, applyRules: false });
  });
  ipcMain.handle('kapsula:script-fetch', async (event, sid, url, opts = {}) => {
    const t = tabOf(event);
    if (!t || !scripts.get(String(sid))) throw new Error('No permitido');
    if (!isHttp(String(url))) throw new Error('Solo URLs http/https');
    const res = await event.sender.session.fetch(String(url), { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body, credentials: 'include' });
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > 10 * 1024 * 1024) throw new Error('Respuesta demasiado grande (más de 10 MB)');
    return { status: res.status, ok: res.ok, url: res.url, headers: Object.fromEntries(res.headers.entries()), text: buf.toString('utf8') };
  });

  ipcMain.on('kapsula:rec-state', (event) => {
    event.returnValue = !!tools?.isRecordingWc(event.sender);
  });
  ipcMain.on('kapsula:rec-step', (event, step) => tools?.onStep(event.sender, step));
  ipcMain.on('kapsula:link-click', (event, href) => {
    if (tabs) tabs.lastClick.set(event.sender.id, { href: String(href || ''), t: Date.now() });
  });
}

/** URLs o archivos .html recibidos por línea de comandos (al elegir Kapsula como navegador). */
function urlsFromArgv(argv) {
  const args = argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-'));
  const out = [];
  for (const a of args) {
    if (/^https?:\/\//i.test(a)) out.push(a);
    else if (/\.(html?|xhtml|svg|pdf)$/i.test(a) && fs.existsSync(a)) out.push('file:///' + path.resolve(a).replace(/\\/g, '/').replace(/^\/+/, ''));
  }
  return out;
}
