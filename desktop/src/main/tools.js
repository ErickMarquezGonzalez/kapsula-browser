'use strict';
// Herramientas de página de Kapsula: emulación (dispositivo, red, CPU, tema), medición de
// rendimiento, guardar como PDF y guiones (grabar acciones del usuario y repetirlas).
// Todo por pestaña y con la conexión de depuración compartida (cdp.js).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const cdp = require('./cdp');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const DEVICES = {
  'iphone-15': { label: 'iPhone 15', width: 393, height: 852, dsf: 3, mobile: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  'iphone-se': { label: 'iPhone SE', width: 375, height: 667, dsf: 2, mobile: true, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1' },
  'pixel-8': { label: 'Pixel 8', width: 412, height: 915, dsf: 2.625, mobile: true, ua: 'android' },
  'galaxy-s24': { label: 'Galaxy S24', width: 360, height: 780, dsf: 3, mobile: true, ua: 'android' },
  'ipad': { label: 'iPad', width: 820, height: 1180, dsf: 2, mobile: true, ua: 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  'laptop': { label: 'Portátil 1366×768', width: 1366, height: 768, dsf: 1, mobile: false },
  'desktop-hd': { label: 'Escritorio 1920×1080', width: 1920, height: 1080, dsf: 1, mobile: false },
};

// Velocidades como las de las herramientas de Chrome (bytes/s y ms de latencia).
const NETWORKS = {
  offline: { label: 'Sin conexión', offline: true, latency: 0, down: 0, up: 0 },
  'slow-3g': { label: '3G lenta', offline: false, latency: 2000, down: (500 * 1024) / 8, up: (500 * 1024) / 8 },
  '3g': { label: '3G', offline: false, latency: 563, down: (1.6 * 1024 * 1024) / 8, up: (750 * 1024) / 8 },
  '4g': { label: '4G', offline: false, latency: 170, down: (9 * 1024 * 1024) / 8, up: (9 * 1024 * 1024) / 8 },
};

const CPU = { 1: 'Normal', 4: '4× más lenta', 6: '6× más lenta' };

class PageTools {
  constructor({ store, tabs, notify, downloadsDir }) {
    this.store = store;
    this.tabs = tabs;
    this.notify = notify || (() => {});
    this.downloadsDir = downloadsDir;
    this.recording = null; // { tabId, wcId, steps, startedAt }
    this.data = { macros: store.read('macros', []) };
    store.data.macros = this.data.macros;
    tabs.on('view-created', (tab) => tab.emulation && this.applyEmulation(tab).catch(() => {}));
  }

  get macros() {
    return this.data.macros;
  }

  saveMacros() {
    this.store.data.macros = this.data.macros;
    this.store.save('macros');
  }

  // ------------------------------------------------------------------ emulación
  options() {
    return {
      devices: Object.entries(DEVICES).map(([key, d]) => ({ key, label: d.label, width: d.width, height: d.height })),
      networks: Object.entries(NETWORKS).map(([key, n]) => ({ key, label: n.label })),
      cpu: Object.entries(CPU).map(([key, label]) => ({ key: Number(key), label })),
    };
  }

  /** e: { device, width, height, network, cpu, scheme, reducedMotion } (campos vacíos = sin cambio respecto al normal). */
  async setEmulation(tabId, e) {
    const t = this.tabs.get(tabId);
    if (!t) throw new Error('La pestaña ya no existe');
    const clean = {};
    if (e?.device && (DEVICES[e.device] || e.device === 'custom')) clean.device = e.device;
    if (clean.device === 'custom') {
      clean.width = Math.max(200, Math.min(4000, Number(e.width) || 0));
      clean.height = Math.max(200, Math.min(4000, Number(e.height) || 0));
      if (!e.width || !e.height) delete clean.device;
    }
    if (e?.network && NETWORKS[e.network]) clean.network = e.network;
    if (e?.cpu && CPU[e.cpu] && Number(e.cpu) > 1) clean.cpu = Number(e.cpu);
    if (e?.scheme === 'dark' || e?.scheme === 'light') clean.scheme = e.scheme;
    if (e?.reducedMotion) clean.reducedMotion = true;
    const had = t.emulation;
    t.emulation = Object.keys(clean).length ? clean : null;
    t.emulationLabel = this.describe(t.emulation);
    if (t.view && !t.view.webContents.isDestroyed()) await this.applyEmulation(t, had);
    this.tabs.changed();
    return this.describe(t.emulation);
  }

  describe(em) {
    if (!em) return null;
    const parts = [];
    if (em.device) parts.push(em.device === 'custom' ? `${em.width}×${em.height}` : DEVICES[em.device].label);
    if (em.network) parts.push(NETWORKS[em.network].label);
    if (em.cpu) parts.push(`CPU ${em.cpu}×`);
    if (em.scheme) parts.push(em.scheme === 'dark' ? 'tema oscuro' : 'tema claro');
    if (em.reducedMotion) parts.push('sin animaciones');
    return parts.join(' · ');
  }

  async applyEmulation(t, previous) {
    const wc = t.view?.webContents;
    if (!wc || wc.isDestroyed()) return;
    const em = t.emulation;
    if (!em) {
      if (!cdp.holds(wc, 'emulation')) return;
      const send = (m, p) => wc.debugger.sendCommand(m, p).catch(() => {});
      await Promise.all([
        send('Emulation.clearDeviceMetricsOverride', {}),
        send('Emulation.setTouchEmulationEnabled', { enabled: false }),
        send('Emulation.setEmitTouchEventsForMouse', { enabled: false }),
        send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
        send('Emulation.setCPUThrottlingRate', { rate: 1 }),
        send('Emulation.setEmulatedMedia', { features: [] }),
      ]);
      if (t.emuUa) await this.restoreUa(t);
      cdp.release(wc, 'emulation');
      return;
    }
    if (!wc.getURL()) await wc.loadURL('about:blank').catch(() => {});
    cdp.acquire(wc, 'emulation');
    const send = (m, p) => wc.debugger.sendCommand(m, p);
    const tasks = [];
    if (em.device) {
      const d = em.device === 'custom' ? { width: em.width, height: em.height, dsf: 1, mobile: false } : DEVICES[em.device];
      tasks.push(send('Emulation.setDeviceMetricsOverride', { width: d.width, height: d.height, deviceScaleFactor: d.dsf, mobile: d.mobile, screenWidth: d.width, screenHeight: d.height }));
      tasks.push(send('Emulation.setTouchEmulationEnabled', { enabled: d.mobile, maxTouchPoints: d.mobile ? 5 : 0 }));
      tasks.push(send('Emulation.setEmitTouchEventsForMouse', { enabled: d.mobile, configuration: 'mobile' }));
      if (d.ua) {
        const ua = d.ua === 'android' ? require('./identity').UA_PRESETS['chrome-android'].ua : d.ua;
        tasks.push(send('Emulation.setUserAgentOverride', { userAgent: ua }));
        wc.setUserAgent(ua);
        t.emuUa = true;
      } else if (t.emuUa) tasks.push(this.restoreUa(t));
    } else if (previous?.device) {
      tasks.push(send('Emulation.clearDeviceMetricsOverride', {}));
      tasks.push(send('Emulation.setTouchEmulationEnabled', { enabled: false }));
      tasks.push(send('Emulation.setEmitTouchEventsForMouse', { enabled: false }));
      if (t.emuUa) tasks.push(this.restoreUa(t));
    }
    tasks.push(send('Network.enable', {}).then(() => {
      const n = em.network ? NETWORKS[em.network] : null;
      return send('Network.emulateNetworkConditions', n ? { offline: n.offline, latency: n.latency, downloadThroughput: n.down, uploadThroughput: n.up } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    }));
    tasks.push(send('Emulation.setCPUThrottlingRate', { rate: em.cpu || 1 }));
    const features = [];
    if (em.scheme) features.push({ name: 'prefers-color-scheme', value: em.scheme });
    if (em.reducedMotion) features.push({ name: 'prefers-reduced-motion', value: 'reduce' });
    tasks.push(send('Emulation.setEmulatedMedia', { features }));
    await Promise.all(tasks.map((p) => p.catch((err) => console.error('emulación', err.message))));
  }

  /** Devuelve el User-Agent al del contenedor (o al normal) tras emular un dispositivo. */
  async restoreUa(t) {
    const wc = t.view?.webContents;
    t.emuUa = false;
    if (!wc || wc.isDestroyed()) return;
    const id = require('./identity').identityOf(this.store.container(t.containerId));
    const ua = (!t.private && id?.ua) || this.tabs.sessions.defaultUa;
    wc.setUserAgent(ua);
    if (wc.debugger.isAttached()) await wc.debugger.sendCommand('Emulation.setUserAgentOverride', { userAgent: ua }).catch(() => {});
    this.tabs.applyIdentity(t);
  }

  // ------------------------------------------------------------------ rendimiento
  /** Recarga la página midiendo la carga y devuelve un resumen con sugerencias. */
  async measure(tabId, { reload = true, trace = false } = {}) {
    const t = this.tabs.get(tabId);
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed() || !/^https?:/.test(wc.getURL())) throw new Error('Abre una página web para medirla');
    let tracePath = null;
    const { contentTracing } = require('electron');
    if (trace) {
      await contentTracing.startRecording({
        included_categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'disabled-by-default-devtools.timeline.stack', 'toplevel', 'blink.console', 'blink.user_timing', 'loading', 'latencyInfo', 'v8.execute', 'disabled-by-default-v8.cpu_profiler'],
      });
    }
    cdp.acquire(wc, 'perf');
    try {
      await wc.debugger.sendCommand('Performance.enable', { timeDomain: 'timeTicks' }).catch(() => {});
      if (reload) {
        const loaded = new Promise((res) => {
          const done = () => res();
          wc.once('did-finish-load', done);
          wc.once('did-fail-load', done);
          setTimeout(done, 45000);
        });
        wc.reloadIgnoringCache();
        await loaded;
        await sleep(2500); // LCP y desplazamientos de diseño tardíos
      }
      const metrics = await wc.debugger.sendCommand('Performance.getMetrics').then((r) => Object.fromEntries(r.metrics.map((m) => [m.name, m.value]))).catch(() => ({}));
      const page = await wc.executeJavaScript(PERF_JS, true);
      if (trace) {
        const host = new URL(wc.getURL()).hostname.replace(/[^\w.-]/g, '_');
        tracePath = path.join(this.downloadsDir, `kapsula-traza-${host}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`);
        await contentTracing.stopRecording(tracePath);
      }
      return summarize(page, metrics, t, tracePath);
    } finally {
      await wc.debugger.sendCommand('Performance.disable').catch(() => {});
      cdp.release(wc, 'perf');
      if (trace && !tracePath) contentTracing.stopRecording().catch(() => {});
    }
  }

  // ------------------------------------------------------------------ PDF
  async pdf(tabId, filePath, { landscape = false, pageSize = 'A4', background = true } = {}) {
    const t = this.tabs.get(tabId);
    const wc = t?.view?.webContents;
    if (!wc || wc.isDestroyed() || !wc.getURL()) throw new Error('No hay página que guardar');
    const data = await wc.printToPDF({ landscape: !!landscape, pageSize, printBackground: !!background, generateDocumentOutline: true });
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, data);
    return { path: filePath, bytes: data.length };
  }

  defaultPdfPath(tab) {
    const name = (tab.title || hostOf(tab.url) || 'pagina').replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').trim().slice(0, 80) || 'pagina';
    return path.join(this.downloadsDir, name + '.pdf');
  }

  // ------------------------------------------------------------------ guiones (grabar y repetir)
  startRecording(tabId) {
    const t = this.tabs.get(tabId);
    if (!t || t.private) throw new Error(t?.private ? 'No se graban acciones en pestañas privadas' : 'La pestaña ya no existe');
    if (this.recording) this.stopRecording(true);
    this.recording = { tabId, steps: [], startedAt: Date.now(), startUrl: t.url || '' };
    if (t.url && /^https?:/.test(t.url)) this.recording.steps.push({ type: 'navigate', url: t.url });
    t.view?.webContents.send('kapsula:rec', true);
    this.tabs.changed();
    return this.status();
  }

  /** ¿Está grabando ese webContents? (lo pregunta el preload al cargar cada página). */
  isRecordingWc(wc) {
    const t = this.recording && this.tabs.get(this.recording.tabId);
    return !!t && t.view?.webContents === wc;
  }

  onStep(wc, step) {
    if (!this.isRecordingWc(wc) || !step || typeof step.type !== 'string') return;
    const steps = this.recording.steps;
    const s = sanitizeStep(step);
    if (!s) return;
    const last = steps[steps.length - 1];
    // Varias pulsaciones en el mismo campo se juntan en un solo paso "escribir".
    if (s.type === 'type' && last?.type === 'type' && last.selector === s.selector) last.value = s.value, (last.secret = s.secret);
    else if (s.type === 'navigate' && last?.type === 'navigate' && last.url === s.url) return;
    else if (s.type === 'navigate' && last && last.type === 'click' && Date.now() - (last.at || 0) < 1500) {
      last.navigates = true; // la navegación vino del clic: al repetir, se espera la carga
      return;
    } else steps.push({ ...s, at: Date.now() });
    if (steps.length > 500) steps.shift();
    this.tabs.changed();
  }

  onNavigate(tab, url) {
    if (!this.recording || this.recording.tabId !== tab.id || !/^https?:/.test(url)) return;
    this.onStep(tab.view?.webContents, { type: 'navigate', url });
  }

  stopRecording(discard = false, name = '') {
    const r = this.recording;
    if (!r) return null;
    this.recording = null;
    this.tabs.get(r.tabId)?.view?.webContents.send('kapsula:rec', false);
    this.tabs.changed();
    if (discard || !r.steps.some((s) => s.type !== 'navigate') && r.steps.length < 2) return null;
    const m = { id: crypto.randomUUID(), name: String(name || '').trim().slice(0, 80) || `Guion ${this.macros.length + 1}`, createdAt: Date.now(), steps: r.steps.map(({ at, ...s }) => s) };
    this.macros.unshift(m);
    this.saveMacros();
    return m;
  }

  status() {
    const r = this.recording;
    return r ? { tabId: r.tabId, steps: r.steps.length, startedAt: r.startedAt } : null;
  }

  renameMacro(id, name) {
    const m = this.macros.find((x) => x.id === id);
    if (m) m.name = String(name || '').trim().slice(0, 80) || m.name;
    this.saveMacros();
  }

  deleteMacro(id) {
    this.data.macros = this.macros.filter((x) => x.id !== id);
    this.saveMacros();
  }

  importMacro(obj) {
    if (!obj || obj.format !== 'kapsula-guion' || !Array.isArray(obj.steps)) throw new Error('El archivo no es un guion de Kapsula');
    const steps = obj.steps.map(sanitizeStep).filter(Boolean);
    const m = { id: crypto.randomUUID(), name: String(obj.name || 'Guion importado').slice(0, 80), createdAt: Date.now(), steps };
    this.macros.unshift(m);
    this.saveMacros();
    return m;
  }

  exportMacro(id) {
    const m = this.macros.find((x) => x.id === id);
    if (!m) return null;
    return { format: 'kapsula-guion', version: 1, name: m.name, steps: m.steps };
  }

  /** Repite un guion en una pestaña. values: { índice: texto } para los pasos con contraseña. */
  async runMacro(id, tabId, { values = {}, speed = 1, onProgress } = {}) {
    const m = this.macros.find((x) => x.id === id) || (Array.isArray(id) ? { name: 'pasos', steps: id.map(sanitizeStep).filter(Boolean) } : null);
    if (!m) throw new Error('No existe ese guion');
    const { clickAt, pressKey } = require('./mcp');
    const log = [];
    let t = this.tabs.get(tabId);
    if (!t) throw new Error('La pestaña ya no existe');
    if (t.private) throw new Error('Los guiones no se ejecutan en pestañas privadas');
    const wc = () => {
      t = this.tabs.get(tabId);
      const w = t?.view?.webContents;
      if (!w || w.isDestroyed()) throw new Error('La pestaña se cerró');
      return w;
    };
    const waitIdle = async (ms = 15000) => {
      const end = Date.now() + ms;
      await sleep(150);
      while (Date.now() < end && (!t.view || t.view.webContents.isLoading())) await sleep(150);
      await sleep(200 / speed);
    };
    for (let i = 0; i < m.steps.length; i++) {
      const s = m.steps[i];
      onProgress?.(i, s);
      try {
        if (s.type === 'navigate') {
          if (i === 0 || !m.steps[i - 1]?.navigates) {
            this.tabs.navigate(tabId, s.url);
            await waitIdle();
          }
          log.push(`${i + 1}. abrir ${s.url}`);
          continue;
        }
        if (s.type === 'wait') {
          await sleep(Math.min(30000, s.ms || 500));
          log.push(`${i + 1}. esperar ${s.ms} ms`);
          continue;
        }
        if (s.type === 'press') {
          await pressKey(wc(), s.key);
          if (s.key === 'Enter') await waitIdle(8000);
          log.push(`${i + 1}. tecla ${s.key}`);
          continue;
        }
        const at = await findElement(wc(), s);
        if (!at) throw new Error(`no encontré ${s.selector}${s.text ? ` («${s.text}»)` : ''}`);
        if (s.type === 'click') {
          await clickAt(wc(), at.x, at.y);
          if (s.navigates) await waitIdle();
          else await sleep(250 / speed);
          log.push(`${i + 1}. clic en ${s.text || s.selector}`);
        } else if (s.type === 'type') {
          const value = s.secret ? values[i] : s.value;
          if (s.secret && value == null) {
            log.push(`${i + 1}. contraseña en ${s.selector}: omitida (escríbela tú)`);
            continue;
          }
          await wc().executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(s.selector)}); if (el) { el.focus(); if ('select' in el) el.select(); } })()`);
          await clickAt(wc(), at.x, at.y);
          await wc().executeJavaScript(`(() => { const el = document.activeElement; if (el && 'value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
          wc().insertText(String(value));
          await wc().executeJavaScript(`(() => { const el = document.activeElement; if (el) el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
          await sleep(120 / speed);
          log.push(`${i + 1}. escribir en ${s.selector}${s.secret ? ' (contraseña)' : ''}`);
        } else if (s.type === 'select') {
          await wc().executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(s.selector)}); if (!el) return false; el.value = ${JSON.stringify(s.value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
          log.push(`${i + 1}. elegir ${s.value} en ${s.selector}`);
        } else if (s.type === 'check') {
          const now = await wc().executeJavaScript(`!!document.querySelector(${JSON.stringify(s.selector)})?.checked`);
          if (now !== !!s.checked) await clickAt(wc(), at.x, at.y);
          log.push(`${i + 1}. ${s.checked ? 'marcar' : 'desmarcar'} ${s.selector}`);
        }
      } catch (e) {
        log.push(`${i + 1}. ERROR: ${e.message}`);
        return { ok: false, failedAt: i, log };
      }
    }
    return { ok: true, log };
  }

  /** Script de Playwright equivalente (para usarlo fuera de Kapsula). */
  toPlaywright(id) {
    const m = this.macros.find((x) => x.id === id);
    if (!m) return '';
    const q = (s) => JSON.stringify(s);
    const L = [`// ${m.name} · exportado de Kapsula`, "const { test, expect } = require('@playwright/test');", '', `test(${q(m.name)}, async ({ page }) => {`];
    m.steps.forEach((s, i) => {
      if (s.type === 'navigate') {
        if (!(i > 0 && m.steps[i - 1].navigates)) L.push(`  await page.goto(${q(s.url)});`);
      } else if (s.type === 'click') L.push(`  await page.locator(${q(s.selector)}).click();`);
      else if (s.type === 'type') L.push(s.secret ? `  await page.locator(${q(s.selector)}).fill(process.env.KAPSULA_SECRETO_${i + 1} || ''); // contraseña: no se guarda en el guion` : `  await page.locator(${q(s.selector)}).fill(${q(s.value)});`);
      else if (s.type === 'select') L.push(`  await page.locator(${q(s.selector)}).selectOption(${q(s.value)});`);
      else if (s.type === 'check') L.push(`  await page.locator(${q(s.selector)}).${s.checked ? 'check' : 'uncheck'}();`);
      else if (s.type === 'press') L.push(`  await page.keyboard.press(${q(s.key)});`);
      else if (s.type === 'wait') L.push(`  await page.waitForTimeout(${s.ms});`);
    });
    L.push('});', '');
    return L.join('\n');
  }
}

function hostOf(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

const STEP_TYPES = new Set(['navigate', 'click', 'type', 'select', 'check', 'press', 'wait']);
function sanitizeStep(s) {
  if (!s || !STEP_TYPES.has(s.type)) return null;
  const str = (v, n = 500) => String(v ?? '').slice(0, n);
  const out = { type: s.type };
  if (s.type === 'navigate') {
    if (!/^https?:\/\//i.test(String(s.url || ''))) return null;
    out.url = str(s.url, 2000);
  } else if (s.type === 'press') out.key = str(s.key, 30);
  else if (s.type === 'wait') out.ms = Math.max(0, Math.min(30000, Number(s.ms) || 500));
  else {
    out.selector = str(s.selector, 600);
    if (!out.selector) return null;
    if (s.text) out.text = str(s.text, 80);
    if (s.type === 'type') {
      out.secret = !!s.secret;
      if (!out.secret) out.value = str(s.value, 5000);
    }
    if (s.type === 'select') out.value = str(s.value, 500);
    if (s.type === 'check') out.checked = !!s.checked;
    if (s.navigates) out.navigates = true;
  }
  return out;
}

/** Busca el elemento del paso (selector y, si no, el texto) y devuelve su centro en pantalla. */
async function findElement(wc, s, timeout = 6000) {
  const code = `(() => {
    let el = null;
    try { el = document.querySelector(${JSON.stringify(s.selector)}); } catch {}
    const want = ${JSON.stringify(s.text || '')};
    if ((!el || !el.getClientRects().length) && want) {
      el = [...document.querySelectorAll('a,button,[role=button],input[type=submit],input[type=button],label,summary,[onclick]')]
        .find((x) => (x.innerText || x.value || x.getAttribute('aria-label') || '').trim().replace(/\\s+/g, ' ').slice(0, 80) === want && x.getClientRects().length) || el;
    }
    if (!el || !el.getClientRects().length) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const at = await wc.executeJavaScript(code).catch(() => null);
    if (at) return at;
    await sleep(250);
  }
  return null;
}

const PERF_JS = `(async () => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paints = Object.fromEntries(performance.getEntriesByType('paint').map((p) => [p.name, p.startTime]));
  const observe = (type) => new Promise((res) => {
    const out = [];
    try {
      const o = new PerformanceObserver((l) => out.push(...l.getEntries()));
      o.observe({ type, buffered: true });
      setTimeout(() => { o.disconnect(); res(out); }, 60);
    } catch { res(out); }
  });
  const lcpE = await observe('largest-contentful-paint');
  const cls = (await observe('layout-shift')).filter((e) => !e.hadRecentInput).reduce((a, e) => a + e.value, 0);
  const longTasks = await observe('longtask');
  const lcp = lcpE.length ? lcpE[lcpE.length - 1] : null;
  const here = location.hostname;
  const site = (h) => h.split('.').slice(-2).join('.');
  const res = performance.getEntriesByType('resource').map((r) => {
    let host = ''; try { host = new URL(r.name).hostname; } catch {}
    return { url: r.name.slice(0, 300), type: r.initiatorType, ms: Math.round(r.duration), size: r.transferSize || 0, decoded: r.decodedBodySize || 0, third: !!host && site(host) !== site(here), host,
      blocking: r.renderBlockingStatus === 'blocking' };
  });
  return {
    url: location.href,
    ttfb: Math.round((nav.responseStart || 0) - (nav.requestStart || 0)),
    domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
    load: Math.round(nav.loadEventEnd || 0),
    fcp: Math.round(paints['first-contentful-paint'] || 0),
    lcp: lcp ? Math.round(lcp.startTime) : 0,
    lcpElement: lcp && lcp.element ? (lcp.element.tagName.toLowerCase() + (lcp.element.id ? '#' + lcp.element.id : '') + (lcp.url ? ' ' + lcp.url.slice(0, 120) : '')) : '',
    cls: Math.round(cls * 1000) / 1000,
    longTasks: longTasks.length,
    longTaskMs: Math.round(longTasks.reduce((a, t) => a + t.duration, 0)),
    docSize: nav.transferSize || 0,
    domNodes: document.getElementsByTagName('*').length,
    resources: res,
  };
})()`;

const kb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');

function summarize(p, metrics, tab, tracePath) {
  const total = p.resources.reduce((a, r) => a + r.size, 0) + (p.docSize || 0);
  const byType = {};
  for (const r of p.resources) {
    const k = r.type || 'otro';
    byType[k] ||= { count: 0, size: 0 };
    byType[k].count++;
    byType[k].size += r.size;
  }
  const third = p.resources.filter((r) => r.third);
  const thirdHosts = {};
  for (const r of third) thirdHosts[r.host] = (thirdHosts[r.host] || 0) + r.size;
  const heavy = [...p.resources].sort((a, b) => b.size - a.size).slice(0, 8);
  const slow = [...p.resources].sort((a, b) => b.ms - a.ms).slice(0, 8);
  const rate = (v, good, poor) => (v <= good ? 'bueno' : v <= poor ? 'mejorable' : 'malo');
  const tips = [];
  if (p.ttfb > 800) tips.push(`El servidor tarda ${p.ttfb} ms en empezar a responder (TTFB). Lo ideal es menos de 800 ms: caché en el servidor o una CDN.`);
  if (p.lcp > 2500) tips.push(`El contenido principal aparece a los ${(p.lcp / 1000).toFixed(1)} s (LCP${p.lcpElement ? ': ' + p.lcpElement : ''}). Precárgalo y reduce lo que bloquea el renderizado.`);
  if (p.cls > 0.1) tips.push(`La página "salta" mientras carga (CLS ${p.cls}). Reserva el espacio de imágenes, anuncios e iframes con width/height.`);
  const bigImg = p.resources.filter((r) => r.type === 'img' && r.size > 300 * 1024);
  if (bigImg.length) tips.push(`${bigImg.length} imágenes pesan más de 300 KB. Usa WebP/AVIF y tamaños adecuados.`);
  const blocking = p.resources.filter((r) => r.blocking);
  if (blocking.length) tips.push(`${blocking.length} archivos bloquean el primer dibujo (CSS/JS en <head>). Usa defer/async o carga diferida.`);
  if (third.length > 30) tips.push(`${third.length} peticiones van a ${Object.keys(thirdHosts).length} servicios de terceros. Cada uno añade conexiones y trabajo.`);
  if (p.longTaskMs > 300) tips.push(`El hilo principal estuvo ocupado ${p.longTaskMs} ms en ${p.longTasks} tareas largas: JavaScript pesado que retrasa la interacción.`);
  if (p.domNodes > 1500) tips.push(`El documento tiene ${p.domNodes} elementos; más de 1500 hace lento el diseño y el estilo.`);
  if (total > 5 * 1048576) tips.push(`La página descarga ${kb(total)} en total.`);
  if (!tips.length) tips.push('Sin problemas importantes: la carga es rápida.');
  return {
    url: p.url,
    blockedByKapsula: tab.blocked || 0,
    timings: { ttfb: p.ttfb, fcp: p.fcp, lcp: p.lcp, domContentLoaded: p.domContentLoaded, load: p.load },
    ratings: { lcp: p.lcp ? rate(p.lcp, 2500, 4000) : 'sin dato', cls: rate(p.cls, 0.1, 0.25), fcp: p.fcp ? rate(p.fcp, 1800, 3000) : 'sin dato', ttfb: rate(p.ttfb, 800, 1800) },
    cls: p.cls,
    lcpElement: p.lcpElement,
    requests: p.resources.length + 1,
    totalBytes: total,
    byType,
    thirdParty: { requests: third.length, hosts: Object.entries(thirdHosts).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([host, size]) => ({ host, size })) },
    heaviest: heavy.map(({ url, type, size, ms }) => ({ url, type, size, ms })),
    slowest: slow.map(({ url, type, size, ms }) => ({ url, type, size, ms })),
    longTasks: { count: p.longTasks, ms: p.longTaskMs },
    domNodes: p.domNodes,
    jsHeapMB: metrics.JSHeapUsedSize ? Math.round(metrics.JSHeapUsedSize / 1048576) : null,
    tips,
    tracePath,
  };
}

/** Texto para el agente o para copiar. */
function perfText(r) {
  const L = [`Rendimiento de ${r.url}`, '',
    `TTFB ${r.timings.ttfb} ms (${r.ratings.ttfb}) · FCP ${r.timings.fcp} ms (${r.ratings.fcp}) · LCP ${r.timings.lcp} ms (${r.ratings.lcp}) · CLS ${r.cls} (${r.ratings.cls})`,
    `DOMContentLoaded ${r.timings.domContentLoaded} ms · carga completa ${r.timings.load} ms`,
    `${r.requests} peticiones · ${kb(r.totalBytes)} · ${r.thirdParty.requests} de terceros · ${r.blockedByKapsula} bloqueadas por Kapsula · ${r.domNodes} elementos${r.jsHeapMB != null ? ` · ${r.jsHeapMB} MB de JS` : ''}`,
    '', 'Sugerencias:', ...r.tips.map((t) => '- ' + t), '', 'Más pesados:', ...r.heaviest.map((x) => `- ${kb(x.size)} · ${x.type} · ${x.url}`)];
  if (r.tracePath) L.push('', `Traza guardada en ${r.tracePath} (ábrela en las herramientas de desarrollador → Rendimiento → Cargar perfil).`);
  return L.join('\n');
}

/** Herramientas MCP (se registran con mcp.extraTools). */
function registerMcpTools(tools) {
  return (server, z, mcp, { tool, text, json, tabId }) => {
    tool('emulate', 'Emula un dispositivo, una red lenta, una CPU lenta o el tema claro/oscuro en una pestaña. Sin parámetros (o reset=true) vuelve a lo normal.', {
      tab_id: tabId,
      device: z.enum([...Object.keys(DEVICES), 'custom']).optional().describe(Object.entries(DEVICES).map(([k, d]) => `${k}=${d.label}`).join(', ')),
      width: z.number().int().optional().describe('Ancho con device=custom'),
      height: z.number().int().optional().describe('Alto con device=custom'),
      network: z.enum(Object.keys(NETWORKS)).optional(),
      cpu: z.number().int().optional().describe('Ralentizar la CPU: 4 o 6'),
      color_scheme: z.enum(['dark', 'light']).optional(),
      reduced_motion: z.boolean().optional(),
      reset: z.boolean().optional(),
    }, async (a) => {
      const t = mcp.tab(a.tab_id);
      const label = await tools.setEmulation(t.id, a.reset ? null : { device: a.device, width: a.width, height: a.height, network: a.network, cpu: a.cpu, scheme: a.color_scheme, reducedMotion: a.reduced_motion });
      return text(label ? `Emulando: ${label}. Recarga la página (reload) para medir con estas condiciones desde el principio.` : 'Sin emulación');
    });
    tool('measure_performance', 'Recarga la página y mide su carga: TTFB, FCP, LCP, CLS, peticiones, peso, terceros, tareas largas y sugerencias. Con trace=true guarda además una traza para las herramientas de desarrollador.', {
      tab_id: tabId,
      trace: z.boolean().optional(),
    }, async ({ tab_id, trace }) => text(perfText(await tools.measure(mcp.tab(tab_id).id, { trace: !!trace }))));
    tool('save_pdf', 'Guarda la página como PDF en la carpeta de descargas y devuelve la ruta.', {
      tab_id: tabId,
      landscape: z.boolean().optional(),
    }, async ({ tab_id, landscape }) => {
      const t = mcp.tab(tab_id);
      const r = await tools.pdf(t.id, uniquePath(tools.defaultPdfPath(t)), { landscape });
      return text(`PDF guardado: ${r.path} (${kb(r.bytes)})`);
    });
    tool('list_macros', 'Lista los guiones que grabó el usuario (pasos repetibles: abrir, clic, escribir, elegir, teclas).', {}, async () =>
      text(tools.macros.map((m) => `${m.id}  ${m.name}  (${m.steps.length} pasos)\n${m.steps.map((s, i) => `   ${i + 1}. ${stepText(s)}`).join('\n')}`).join('\n\n') || 'No hay guiones. El usuario los graba desde el menú → Grabar acciones.'));
    tool('run_macro', 'Repite un guion del usuario en una pestaña. Los pasos con contraseña se omiten (el usuario los escribe).', {
      tab_id: tabId,
      macro_id: z.string(),
    }, async ({ tab_id, macro_id }) => {
      const t = mcp.tab(tab_id);
      const m = tools.macros.find((x) => x.id === macro_id);
      if (!m) throw new Error('No existe ese guion (usa list_macros)');
      return mcp.gate(t, 'macro', null, `Repetir el guion «${m.name}» (${m.steps.length} pasos)`, async () => {
        const r = await tools.runMacro(m.id, t.id);
        return text((r.ok ? 'Guion completado' : 'El guion se detuvo') + '\n' + r.log.join('\n'));
      });
    });
  };
}

function stepText(s) {
  if (s.type === 'navigate') return `abrir ${s.url}`;
  if (s.type === 'click') return `clic en ${s.text ? `«${s.text}» ` : ''}(${s.selector})`;
  if (s.type === 'type') return s.secret ? `contraseña en ${s.selector}` : `escribir «${s.value}» en ${s.selector}`;
  if (s.type === 'select') return `elegir ${s.value} en ${s.selector}`;
  if (s.type === 'check') return `${s.checked ? 'marcar' : 'desmarcar'} ${s.selector}`;
  if (s.type === 'press') return `tecla ${s.key}`;
  if (s.type === 'wait') return `esperar ${s.ms} ms`;
  return s.type;
}

/** "archivo.pdf" → "archivo (2).pdf" si ya existe. */
function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p);
  const base = p.slice(0, -ext.length);
  for (let i = 2; i < 1000; i++) if (!fs.existsSync(`${base} (${i})${ext}`)) return `${base} (${i})${ext}`;
  return p;
}

module.exports = { registerMcpTools, stepText, uniquePath, PageTools, DEVICES, NETWORKS, sanitizeStep, perfText, kb };
