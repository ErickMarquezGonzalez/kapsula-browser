'use strict';
// Interceptor de Kapsula (para el usuario, en sus pestañas no privadas):
//  - Respuestas falsas permanentes: "cuando pidan esta URL, contesta con esto" (como un autorrespondedor).
//    Se guardan y valen hasta que las apagues. Las que crea un agente solo valen en los sitios de Rastro.
//  - Pausas manuales: detiene las peticiones (o respuestas) que coinciden para verlas y editarlas a mano.
// Usa el dominio Fetch de CDP con patrones: solo se detienen las URLs que coinciden con alguna regla.
// Si Rastro está grabando una pestaña, Rastro atiende los eventos y consulta aquí primero.
const crypto = require('crypto');
const cdp = require('./cdp');
const { globToRegExp } = require('./rastro/control');

const PAUSE_LIMIT_MS = 300 * 1000;

class Interceptor {
  constructor({ store, tabs, notify }) {
    this.store = store;
    this.tabs = tabs;
    this.notify = notify || (() => {});
    this.breakpoints = []; // {id, pattern, re, stage, method}
    this.paused = new Map(); // id -> {...}
    this.seq = 0;
    this.listeners = new Map(); // wc.id -> listener
    this.isRecorded = () => false; // lo asigna main: ¿Rastro graba este webContents?
    this.hostAllowed = () => false; // sitios permitidos de Rastro (para reglas creadas por agentes)
    this.compile();
    tabs.on('view-created', (tab, wc) => this.attach(tab, wc));
  }

  get rules() {
    return Array.isArray(this.store.settings.responderRules) ? this.store.settings.responderRules : [];
  }

  compile() {
    this.compiled = this.rules.filter((r) => r.enabled !== false && r.pattern).map((r) => ({ ...r, re: globToRegExp(r.pattern) }));
  }

  get active() {
    return this.compiled.length > 0 || this.breakpoints.length > 0;
  }

  /** Patrones para Fetch.enable (también los usa Rastro en las pestañas que graba). */
  patterns() {
    const out = [];
    for (const r of this.compiled) out.push({ urlPattern: r.pattern, requestStage: 'Request' });
    for (const b of this.breakpoints) out.push({ urlPattern: b.pattern, requestStage: b.stage === 'response' ? 'Response' : 'Request' });
    return out;
  }

  // ------------------------------------------------------------------ reglas de respuesta falsa
  saveRules(list) {
    this.store.setSetting('responderRules', list);
    this.compile();
    this.refreshAll();
  }

  upsertRule(raw, { byAgent = false } = {}) {
    const r = normalizeRule(raw);
    if (!r.pattern) throw new Error('Falta el patrón de URL');
    const list = [...this.rules];
    const i = list.findIndex((x) => x.id === raw.id);
    if (i >= 0) {
      if (byAgent && !list[i].byAgent) throw new Error('Esa regla la creó el usuario: el agente no puede cambiarla');
      list[i] = { ...list[i], ...r, id: list[i].id, byAgent: list[i].byAgent };
    } else list.unshift({ ...r, id: 'r' + crypto.randomBytes(4).toString('hex'), byAgent, createdAt: Date.now() });
    this.saveRules(list);
    return list[i >= 0 ? i : 0];
  }

  removeRule(id, { byAgent = false } = {}) {
    const r = this.rules.find((x) => x.id === id);
    if (!r) throw new Error('No existe esa regla');
    if (byAgent && !r.byAgent) throw new Error('Esa regla la creó el usuario: el agente no puede quitarla');
    this.saveRules(this.rules.filter((x) => x.id !== id));
  }

  setRuleEnabled(id, on) {
    this.saveRules(this.rules.map((x) => (x.id === id ? { ...x, enabled: !!on } : x)));
  }

  matchRule(url, method) {
    return this.compiled.find((r) => r.re.test(url) && (!r.method || r.method === method) && (!r.byAgent || this.hostAllowed(url))) || null;
  }

  // ------------------------------------------------------------------ pausas manuales
  addBreakpoint({ pattern, stage = 'request', method = '' }) {
    if (!pattern) throw new Error('Falta el patrón de URL');
    const b = { id: 'b' + crypto.randomBytes(3).toString('hex'), pattern: String(pattern).trim(), re: globToRegExp(String(pattern).trim()), stage: stage === 'response' ? 'response' : 'request', method: method ? String(method).toUpperCase() : '' };
    this.breakpoints.push(b);
    this.refreshAll();
    this.changed();
    return b;
  }

  removeBreakpoint(id) {
    this.breakpoints = this.breakpoints.filter((b) => b.id !== id);
    this.refreshAll();
    this.changed();
  }

  matchBreakpoint(url, method, stage) {
    return this.breakpoints.find((b) => b.stage === stage && b.re.test(url) && (!b.method || b.method === method)) || null;
  }

  /** ¿Este evento Fetch es nuestro? (Rastro lo pregunta antes de aplicar sus propias reglas.) */
  handles(p) {
    const stage = p.responseStatusCode != null || p.responseErrorReason ? 'response' : 'request';
    return (stage === 'request' && !!this.matchRule(p.request.url, p.request.method)) || !!this.matchBreakpoint(p.request.url, p.request.method, stage);
  }

  // ------------------------------------------------------------------ conexión con las pestañas
  attach(tab, wc) {
    if (tab.private || !this.active || !wc || wc.isDestroyed()) return;
    this.enableOn(tab, wc).catch(() => {});
  }

  async enableOn(tab, wc) {
    if (this.isRecorded(wc)) return; // Rastro ya tiene Fetch activo con nuestros patrones
    if (!this.active) return this.disableOn(wc);
    if (!wc.getURL()) await wc.loadURL('about:blank').catch(() => {});
    cdp.acquire(wc, 'interceptor');
    if (!this.listeners.has(wc.id)) {
      const fn = (_e, method, params, sessionId) => {
        if (method !== 'Fetch.requestPaused' || sessionId || this.isRecorded(wc)) return;
        const send = (m, q) => wc.debugger.sendCommand(m, q || {});
        this.onPaused(tab, send, params);
      };
      wc.debugger.on('message', fn);
      this.listeners.set(wc.id, fn);
      wc.once('destroyed', () => this.listeners.delete(wc.id));
    }
    await wc.debugger.sendCommand('Fetch.enable', { patterns: this.patterns() });
  }

  async disableOn(wc) {
    if (!cdp.holds(wc, 'interceptor')) return;
    const fn = this.listeners.get(wc.id);
    if (fn) wc.debugger.removeListener('message', fn);
    this.listeners.delete(wc.id);
    if (!this.isRecorded(wc)) await wc.debugger.sendCommand('Fetch.disable').catch(() => {});
    cdp.release(wc, 'interceptor');
  }

  refreshAll() {
    for (const t of this.tabs.tabs) {
      const wc = t.view?.webContents;
      if (!wc || wc.isDestroyed() || t.private) continue;
      (this.active ? this.enableOn(t, wc) : this.disableOn(wc)).catch(() => {});
    }
    this.onRefresh?.(); // Rastro vuelve a aplicar sus patrones (que incluyen los nuestros)
  }

  /** Atiende una petición detenida. send = sendCommand de la sesión correcta. Devuelve true si la atendió. */
  async onPaused(tab, send, p) {
    const stage = p.responseStatusCode != null || p.responseErrorReason ? 'response' : 'request';
    const url = p.request.url;
    const method = p.request.method;
    const rule = stage === 'request' ? this.matchRule(url, method) : null;
    if (rule) {
      if (rule.delayMs) await new Promise((r) => setTimeout(r, Math.min(rule.delayMs, 60000)));
      const headers = [...(rule.headers || [])];
      if (rule.contentType && !headers.some((h) => h.name.toLowerCase() === 'content-type')) headers.push({ name: 'Content-Type', value: rule.contentType });
      headers.push({ name: 'X-Kapsula-Respuesta-Falsa', value: rule.id });
      await send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: rule.status || 200, responseHeaders: headers, body: Buffer.from(rule.body || '', 'utf8').toString('base64') }).catch(() => send('Fetch.continueRequest', { requestId: p.requestId }).catch(() => {}));
      rule.hits = (rule.hits || 0) + 1;
      this.notify('interceptor', this.status());
      return true;
    }
    const bp = this.matchBreakpoint(url, method, stage);
    if (!bp) {
      await send(stage === 'response' ? 'Fetch.continueResponse' : 'Fetch.continueRequest', { requestId: p.requestId }).catch(() => {});
      return false;
    }
    const id = 'q' + ++this.seq;
    let body = p.request.postData || null;
    if (stage === 'response') {
      body = await send('Fetch.getResponseBody', { requestId: p.requestId }).then((r) => (r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body)).catch(() => null);
    }
    const item = {
      id, stage, url, method, tabId: tab.id, send, requestId: p.requestId, at: Date.now(), resourceType: p.resourceType,
      headers: stage === 'request' ? Object.entries(p.request.headers || {}).map(([name, value]) => ({ name, value })) : (p.responseHeaders || []),
      status: p.responseStatusCode ?? null,
      body,
    };
    item.timer = setTimeout(() => this.resume(id).catch(() => {}), PAUSE_LIMIT_MS);
    this.paused.set(id, item);
    this.changed();
    this.notify('toast', `En pausa: ${method} ${url.slice(0, 80)}`);
    return true;
  }

  take(id) {
    const p = this.paused.get(id);
    if (!p) throw new Error('Esa petición ya no está en pausa');
    this.paused.delete(id);
    clearTimeout(p.timer);
    return p;
  }

  async resume(id, patch = {}) {
    const p = this.take(id);
    try {
      const headers = patch.headers ? patch.headers.filter((h) => h && h.name).map((h) => ({ name: String(h.name), value: String(h.value ?? '') })) : undefined;
      if (p.stage === 'request') {
        const q = { requestId: p.requestId };
        if (patch.url && patch.url !== p.url) q.url = patch.url;
        if (patch.method && patch.method !== p.method) q.method = patch.method;
        if (headers) q.headers = headers;
        if (patch.body != null && patch.body !== p.body) q.postData = Buffer.from(String(patch.body), 'utf8').toString('base64');
        await p.send('Fetch.continueRequest', q);
      } else if (patch.body != null || headers || patch.status) {
        const hs = (headers || p.headers).filter((h) => !/^content-length$/i.test(h.name));
        await p.send('Fetch.fulfillRequest', { requestId: p.requestId, responseCode: Number(patch.status) || p.status || 200, responseHeaders: hs, body: Buffer.from(String(patch.body ?? p.body ?? ''), 'utf8').toString('base64') });
      } else await p.send('Fetch.continueResponse', { requestId: p.requestId });
    } finally {
      this.changed();
    }
    return { id, resumed: true };
  }

  async drop(id) {
    const p = this.take(id);
    await p.send('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }).catch(() => {});
    this.changed();
    return { id, dropped: true };
  }

  async resumeAll() {
    for (const id of [...this.paused.keys()]) await this.resume(id).catch(() => {});
  }

  pausedView(p) {
    return { id: p.id, stage: p.stage, method: p.method, url: p.url, status: p.status, tabId: p.tabId, headers: p.headers, body: p.body, resourceType: p.resourceType, waitingSeconds: Math.round((Date.now() - p.at) / 1000) };
  }

  status() {
    return {
      rules: this.rules.map((r) => ({ ...r, hits: this.compiled.find((c) => c.id === r.id)?.hits || 0 })),
      breakpoints: this.breakpoints.map(({ re, ...b }) => b),
      paused: [...this.paused.values()].map((p) => this.pausedView(p)),
    };
  }

  changed() {
    this.notify('interceptor', this.status());
    this.tabs.changed();
  }
}

function normalizeRule(r) {
  const str = (v, n) => String(v ?? '').slice(0, n);
  return {
    name: str(r.name, 80),
    pattern: str(r.pattern, 1000).trim(),
    method: r.method ? str(r.method, 10).toUpperCase() : '',
    status: Math.max(100, Math.min(599, Number(r.status) || 200)),
    contentType: str(r.contentType || 'application/json; charset=utf-8', 200),
    headers: Array.isArray(r.headers) ? r.headers.filter((h) => h && h.name && !/^content-length$/i.test(h.name)).slice(0, 50).map((h) => ({ name: str(h.name, 200), value: str(h.value, 4000) })) : [],
    body: str(r.body, 5 * 1048576),
    delayMs: Math.max(0, Math.min(60000, Number(r.delayMs) || 0)),
    enabled: r.enabled !== false,
  };
}

module.exports = { Interceptor, normalizeRule };
