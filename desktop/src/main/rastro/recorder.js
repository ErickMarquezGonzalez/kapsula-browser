'use strict';
// Rastro: graba el tráfico de las pestañas del agente usando el protocolo de depuración de Chromium
// (webContents.debugger). Una grabación a la vez; solo pestañas de los contenedores permitidos
// para el agente y nunca privadas. Todo se guarda en disco; las herramientas devuelven resúmenes.
const cdp = require('../cdp');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { redactBody, redactHeaders } = require('./redact');

const MAX_REQUEST_BODY = 20 * 1024 * 1024;

/** {a: '1', b: 'x\ny'} -> [{name, value}], separando valores unidos con salto de línea (Set-Cookie). */
function headerList(obj) {
  const out = [];
  for (const [name, value] of Object.entries(obj || {})) {
    for (const v of String(value).split('\n')) out.push({ name, value: v });
  }
  return out;
}

/** Encabezados crudos HTTP/1.x tal como llegaron (orden, mayúsculas y duplicados). */
function parseHeadersText(text) {
  const lines = String(text || '').split(/\r?\n/).slice(1);
  const out = [];
  for (const l of lines) {
    const i = l.indexOf(':');
    if (i > 0) out.push({ name: l.slice(0, i), value: l.slice(i + 1).trim() });
  }
  return out;
}

/** Hora de reloj (segundos) para un instante del reloj monotónico de CDP. */
const wall = (r, t) => (r.wallTime != null && r.ts != null && t != null ? r.wallTime + (t - r.ts) : Date.now() / 1000);

const headerValue = (list, name) => (list || []).find((h) => h.name.toLowerCase() === name)?.value || '';

class Recorder extends EventEmitter {
  constructor({ db, settings, tabs, canUse, log = console.error }) {
    super();
    this.db = db;
    this.settings = settings; // función que devuelve los ajustes actuales
    this.tabs = tabs;
    this.canUse = canUse;
    this.log = log;
    this.capture = null; // grabación activa
    this.attached = new Map(); // webContents.id -> { tab, wc, onMessage, onDetach, sessions:Set }
    this.reqs = new Map(); // `${wcId}:${session}:${requestId}` -> estado de la petición
    this.swTargets = new Map(); // targetId del service worker -> { wcId, sessionId } (la pestaña que lo graba)
    this.extra = new Map(); // ExtraInfo que llegó antes que requestWillBeSent
    this.pending = new Set(); // lecturas de cuerpos en curso
    this.inflight = new Map(); // tabId -> nº de peticiones sin terminar
    this.lastActivity = new Map(); // tabId -> ms de la última actividad de red
    this.notes = [];
  }

  get recording() {
    return !!this.capture;
  }

  // ------------------------------------------------------------------ control
  async start({ name, redact = true } = {}) {
    if (this.capture) throw Object.assign(new Error('Ya hay una grabación en curso'), { code: 'ALREADY_RECORDING', hint: 'Detenla con rastro_stop' });
    const id = 'r_' + new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14) + '_' + crypto.randomBytes(3).toString('hex');
    const c = {
      id,
      name: String(name || 'Grabación ' + new Date().toLocaleString('es')).slice(0, 120),
      startedAt: Date.now(),
      ua: '',
      lang: Intl.DateTimeFormat().resolvedOptions().locale,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      viewport: '',
      redact: !!redact,
      seq: 0,
      disconnected: false,
    };
    this.capture = c;
    this.notes = [];
    this.db.createCapture(c);
    for (const t of this.tabs.tabs) if (this.canUse(t) && t.view && !t.view.webContents.isDestroyed()) await this.attach(t);
    const first = [...this.attached.values()][0];
    if (first) {
      c.ua = first.wc.getUserAgent();
      const b = first.tab.view.getBounds();
      c.viewport = `${b.width}x${b.height}`;
      this.db.run('UPDATE captures SET ua = ?, viewport = ? WHERE id = ?', c.ua, c.viewport, c.id);
    }
    this.emit('status', this.status());
    return this.status();
  }

  async stop() {
    const c = this.capture;
    if (!c) throw Object.assign(new Error('No hay ninguna grabación en curso'), { code: 'NOT_RECORDING', hint: 'Empieza una con rastro_start' });
    // Espera las lecturas de cuerpos pendientes (máx. 10 s).
    const until = Date.now() + 10000;
    while (this.pending.size && Date.now() < until) await Promise.race([...this.pending, sleep(200)]);
    if (this.beforeStop) await this.beforeStop().catch(() => {});
    this.swTargets.clear(); // sin relevos: se desenganchan todas
    for (const a of [...this.attached.values()]) this.detach(a.wc, false);
    // Peticiones que no terminaron: cuerpo perdido.
    for (const r of this.reqs.values()) {
      if (r.captureId === c.id && !r.done) this.db.run("UPDATE exchanges SET bodyState = 'missing', bodyReason = ? WHERE id = ?", 'La petición no terminó antes de detener la grabación', r.exId);
    }
    this.reqs.clear();
    this.extra.clear();
    this.inflight.clear();
    this.db.enforceRetention(c.id, this.limits().maxExchanges, this.limits().maxBytes);
    const state = c.disconnected ? 'incomplete' : 'stopped';
    this.db.run('UPDATE captures SET endedAt = ?, state = ?, note = ? WHERE id = ?', Date.now(), state, this.notes.join('\n') || null, c.id);
    this.capture = null;
    const summary = this.summary(c.id);
    this.emit('status', this.status());
    return summary;
  }

  limits() {
    const s = this.settings();
    return { maxExchanges: s.rastroMaxExchanges || 10000, maxBytes: (s.rastroMaxMB || 512) * 1024 * 1024 };
  }

  summary(id) {
    const cap = this.db.capture(id);
    if (!cap) return null;
    const st = this.db.captureStats(id);
    const bodiesMissing = st.bodiesMissing || 0;
    return {
      captureId: id,
      name: cap.name,
      state: cap.state,
      complete: cap.state === 'stopped' && cap.dropped === 0 && bodiesMissing === 0,
      exchanges: st.exchanges,
      bytes: st.bytes,
      dropped: cap.dropped,
      bodiesMissing,
      startedAt: new Date(cap.startedAt).toISOString(),
      endedAt: cap.endedAt ? new Date(cap.endedAt).toISOString() : null,
      notes: cap.note ? cap.note.split('\n') : this.capture?.id === id ? this.notes : [],
    };
  }

  status() {
    const c = this.capture;
    if (!c) return { recording: false };
    const st = this.db.captureStats(c.id);
    return {
      recording: true,
      captureId: c.id,
      name: c.name,
      startedAt: new Date(c.startedAt).toISOString(),
      tabs: [...this.attached.values()].map((a) => a.tab.id),
      exchanges: st.exchanges,
      bytes: st.bytes,
      bodiesPending: this.pending.size,
      redact: c.redact,
      notes: this.notes,
    };
  }

  note(msg) {
    if (!this.notes.includes(msg)) this.notes.push(msg);
  }

  // ------------------------------------------------------------------ conexión a las pestañas
  /** Se engancha a una pestaña. Llamar antes de cargar la URL para no perder la primera petición. */
  async attach(tab) {
    if (!this.capture || !this.canUse(tab) || !tab.view) return false;
    const wc = tab.view.webContents;
    if (wc.isDestroyed()) return false;
    if (this.attached.has(wc.id)) {
      await this.attached.get(wc.id).ready;
      return true;
    }
    const dbg = wc.debugger;
    try {
      cdp.acquire(wc, 'rastro');
    } catch (e) {
      this.note(`No se pudo grabar la pestaña ${tab.id}: ${e.message}`);
      return false;
    }
    const entry = { tab, wc, sessions: new Set(), swSessions: new Set() };
    entry.onMessage = (_e, method, params, sessionId) => {
      try {
        this.onMessage(entry, method, params, sessionId || '');
      } catch (err) {
        this.log('[rastro]', method, err);
      }
    };
    entry.onDetach = (_e, reason) => {
      if (!this.attached.has(wc.id)) return;
      this.attached.delete(wc.id);
      this.releaseServiceWorkers(wc.id);
      if (this.capture && reason !== 'target closed') {
        this.capture.disconnected = true;
        this.note(`Se perdió la conexión con la pestaña ${tab.id} (${reason}): la grabación queda incompleta`);
      }
      this.emit('status', this.status());
    };
    entry.onDestroyed = () => {
      this.attached.delete(wc.id);
      this.releaseServiceWorkers(wc.id);
    };
    dbg.on('message', entry.onMessage);
    dbg.on('detach', entry.onDetach);
    wc.once('destroyed', entry.onDestroyed);
    this.attached.set(wc.id, entry);
    tab.rastro = true;
    entry.ready = this.enableSession(entry, '');
    await entry.ready;
    this.emit('status', this.status());
    return true;
  }

  async enableSession(entry, sessionId) {
    const dbg = entry.wc.debugger;
    const send = (m, p) => dbg.sendCommand(m, p || {}, sessionId || undefined).catch((e) => this.log('[rastro]', m, e.message));
    // Chromium solo responde cuando la pestaña ya tiene un proceso de página (ver Rastro.openTab).
    await Promise.race([send('Network.enable', { maxTotalBufferSize: 256 * 1024 * 1024, maxResourceBufferSize: 64 * 1024 * 1024, maxPostDataSize: 1024 * 1024 }), sleep(5000)]);
    // Page, Runtime y Log viven en el proceso de la página y no responden hasta que esta existe:
    // se piden sin esperar (la red, que es lo que no puede perderse, ya está activa).
    if (!sessionId) send('Page.enable');
    send('Runtime.enable');
    send('Log.enable');
    // iframes de otros sitios (procesos aparte) y workers: se enganchan pausados hasta activar la red.
    await Promise.race([send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }), sleep(1500)]);
    entry.sessions.add(sessionId);
    // Inyecciones e intercepción (fase 3) antes de dejar correr un iframe pausado.
    if (this.onSession) await Promise.race([this.onSession(entry, sessionId).catch(() => {}), sleep(1500)]);
    if (sessionId) await send('Runtime.runIfWaitingForDebugger');
  }

  detach(wc, emit = true) {
    const entry = this.attached.get(wc.id);
    if (!entry) return;
    this.attached.delete(wc.id);
    this.releaseServiceWorkers(wc.id);
    entry.tab.rastro = false;
    try {
      wc.debugger.removeListener('message', entry.onMessage);
      wc.debugger.removeListener('detach', entry.onDetach);
      wc.removeListener('destroyed', entry.onDestroyed);
      cdp.release(wc, 'rastro');
    } catch {
      /* pestaña cerrada */
    }
    this.onDetached?.(entry.tab, wc);
    if (emit) this.emit('status', this.status());
  }

  /**
   * Un service worker atiende a todas las pestañas de su sitio y llega por cada pestaña grabada:
   * se graba por una sola (la primera) para no duplicar sus peticiones.
   */
  claimServiceWorker(entry, targetId, sessionId) {
    const owner = this.swTargets.get(targetId);
    if (owner && owner.wcId !== entry.wc.id && this.attached.has(owner.wcId)) {
      // Queda de reserva: si la pestaña que lo graba se cierra, sigue grabándose por esta.
      owner.spare.set(entry.wc.id, sessionId);
      return false;
    }
    this.swTargets.set(targetId, { wcId: entry.wc.id, sessionId, spare: owner?.spare || new Map() });
    entry.swSessions.add(sessionId);
    return true;
  }

  releaseServiceWorkers(wcId, sessionId = null) {
    for (const [tid, o] of this.swTargets) {
      if (o.spare.get(wcId) === sessionId || sessionId == null) o.spare.delete(wcId);
      if (o.wcId !== wcId || (sessionId != null && o.sessionId !== sessionId)) continue;
      this.swTargets.delete(tid);
      if (this.capture) this.handOverServiceWorker(tid, o);
    }
  }

  /** La pestaña que grababa un service worker lo soltó: pasa a otra pestaña grabada que también lo ve. */
  handOverServiceWorker(tid, o) {
    for (const [spareWc, sid] of o.spare) {
      const next = this.attached.get(spareWc);
      o.spare.delete(spareWc);
      if (!next) continue;
      this.swTargets.set(tid, { wcId: spareWc, sessionId: sid, spare: o.spare });
      next.swSessions.add(sid);
      this.enableSession(next, sid);
      return;
    }
  }

  // ------------------------------------------------------------------ eventos CDP
  key(entry, sessionId, requestId) {
    return `${entry.wc.id}:${sessionId}:${requestId}`;
  }

  onMessage(entry, method, p, sessionId) {
    const c = this.capture;
    if (!c) return;
    const tabId = entry.tab.id;
    if (method.startsWith('Fetch.')) return this.onFetch?.(entry, sessionId, method, p);
    switch (method) {
      case 'Target.attachedToTarget': {
        const sid = p.sessionId;
        const type = p.targetInfo?.type;
        if (type === 'iframe' || type === 'worker' || type === 'shared_worker') this.enableSession(entry, sid);
        else if (type === 'service_worker' && this.claimServiceWorker(entry, p.targetInfo.targetId, sid)) this.enableSession(entry, sid);
        else entry.wc.debugger.sendCommand('Runtime.runIfWaitingForDebugger', {}, sid).catch(() => {});
        return;
      }
      case 'Target.detachedFromTarget': {
        entry.swSessions.delete(p.sessionId);
        entry.sessions.delete(p.sessionId);
        this.releaseServiceWorkers(entry.wc.id, p.sessionId);
        return;
      }
      case 'Network.requestWillBeSent':
        return this.onRequest(entry, sessionId, p, tabId);
      case 'Network.requestWillBeSentExtraInfo': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        const headers = headerList(p.headers);
        if (r && !r.done && !r.reqExtra) {
          r.reqExtra = true;
          this.setReqHeaders(r, headers);
        } else if (!r) this.extra.set(this.key(entry, sessionId, p.requestId) + ':req', headers);
        return;
      }
      case 'Network.responseReceived':
        return this.onResponse(entry, sessionId, p);
      case 'Network.responseReceivedExtraInfo': {
        const headers = p.headersText ? parseHeadersText(p.headersText) : headerList(p.headers);
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (r && r.responded && !r.done) this.setRespHeaders(r, headers, p.statusCode);
        else this.extra.set(this.key(entry, sessionId, p.requestId) + ':resp', { headers, status: p.statusCode });
        return;
      }
      case 'Network.loadingFinished':
        return this.onFinished(entry, sessionId, p);
      case 'Network.loadingFailed':
        return this.onFailed(entry, sessionId, p);
      case 'Network.webSocketCreated': {
        const exId = this.insertExchange({ tabId, method: 'GET', url: p.url, resourceType: 'WebSocket', initiator: p.initiator, ts: Date.now() / 1000, headers: [] });
        this.reqs.set(this.key(entry, sessionId, p.requestId), { exId, captureId: c.id, tabId, ws: true, done: false });
        return;
      }
      case 'Network.webSocketWillSendHandshakeRequest': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (r) this.setReqHeaders(r, headerList(p.request?.headers));
        return;
      }
      case 'Network.webSocketHandshakeResponseReceived': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (!r) return;
        const headers = p.response.headersText ? parseHeadersText(p.response.headersText) : headerList(p.response.headers);
        this.setRespHeaders(r, headers, p.response.status);
        this.db.run("UPDATE exchanges SET protocol = 'websocket', bodyState = 'none', bodyReason = ? WHERE id = ?", 'WebSocket: ver tramas con rastro_ws_frames', r.exId);
        return;
      }
      case 'Network.webSocketFrameSent':
      case 'Network.webSocketFrameReceived': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (!r) return;
        const f = p.response;
        let buf = f.opcode === 2 ? Buffer.from(f.payloadData || '', 'base64') : Buffer.from(f.payloadData || '', 'utf8');
        if (c.redact && f.opcode === 1) buf = redactBody(buf, 'text/plain').buf;
        const sha = this.db.putBody(buf, f.opcode === 1 ? 'text/plain' : 'application/octet-stream');
        this.db.run('INSERT INTO frames (exchangeId, ts, dir, opcode, payloadSha, bytes) VALUES (?, ?, ?, ?, ?, ?)', r.exId, p.timestamp, method.endsWith('Sent') ? 'sent' : 'received', f.opcode, sha, buf.length);
        this.touch(tabId);
        return;
      }
      case 'Network.webSocketClosed': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (r) {
          r.done = true;
          this.db.run('UPDATE exchanges SET endTs = ? WHERE id = ?', Date.now() / 1000, r.exId);
        }
        return;
      }
      case 'Network.webSocketFrameError': {
        const r = this.reqs.get(this.key(entry, sessionId, p.requestId));
        if (r) this.db.run('UPDATE exchanges SET error = ? WHERE id = ?', p.errorMessage, r.exId);
        return;
      }
      case 'Runtime.consoleAPICalled': {
        const text = (p.args || []).map((a) => (a.value !== undefined ? (typeof a.value === 'string' ? a.value : JSON.stringify(a.value)) : a.description || a.type)).join(' ');
        const url = p.stackTrace?.callFrames?.[0]?.url || '';
        this.db.run('INSERT INTO console (captureId, ts, level, text, url, pageId) VALUES (?, ?, ?, ?, ?, ?)', c.id, p.timestamp / 1000 || Date.now() / 1000, p.type, text.slice(0, 10000), url, tabId);
        return;
      }
      case 'Runtime.exceptionThrown': {
        const d = p.exceptionDetails || {};
        const text = d.exception?.description || d.text || 'Excepción';
        this.db.run('INSERT INTO console (captureId, ts, level, text, url, pageId) VALUES (?, ?, ?, ?, ?, ?)', c.id, p.timestamp / 1000 || Date.now() / 1000, 'exception', text.slice(0, 10000), d.url || '', tabId);
        return;
      }
      case 'Log.entryAdded': {
        const e = p.entry;
        this.db.run('INSERT INTO console (captureId, ts, level, text, url, pageId) VALUES (?, ?, ?, ?, ?, ?)', c.id, e.timestamp / 1000, `${e.source}:${e.level}`, String(e.text).slice(0, 10000), e.url || '', tabId);
        return;
      }
      default:
    }
  }

  insertExchange({ tabId, method, url, resourceType, initiator, ts, headers, redirectFromId = null, sw = null }) {
    const c = this.capture;
    const seq = ++c.seq;
    const info = this.db.run(`INSERT INTO exchanges (captureId, pageId, seq, ts, method, url, resourceType, initiatorJson, reqHeadersJson, redirectFromId, bodyState, sw)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`, c.id, tabId, seq, ts, method, url, resourceType || 'Other', initiator ? JSON.stringify(initiator) : null, JSON.stringify(headers || []), redirectFromId, sw);
    const id = Number(info.lastInsertRowid);
    if (seq % 200 === 0) this.db.enforceRetention(c.id, this.limits().maxExchanges, this.limits().maxBytes);
    return id;
  }

  setReqHeaders(r, headers) {
    let list = headers;
    if (this.capture?.redact) {
      const red = redactHeaders(list);
      list = red.headers;
      if (red.count) this.db.run('UPDATE exchanges SET redacted = redacted + ? WHERE id = ?', red.count, r.exId);
    }
    this.db.run('UPDATE exchanges SET reqHeadersJson = ? WHERE id = ?', JSON.stringify(list), r.exId);
  }

  setRespHeaders(r, headers, status) {
    let list = headers;
    if (this.capture?.redact) {
      const red = redactHeaders(list);
      list = red.headers;
      if (red.count) this.db.run('UPDATE exchanges SET redacted = redacted + ? WHERE id = ?', red.count, r.exId);
    }
    r.respHeaders = list;
    this.db.run('UPDATE exchanges SET respHeadersJson = ?, status = COALESCE(?, status) WHERE id = ?', JSON.stringify(list), status ?? null, r.exId);
  }

  touch(tabId) {
    this.lastActivity.set(tabId, Date.now());
  }

  inflightAdd(tabId, d) {
    this.inflight.set(tabId, Math.max(0, (this.inflight.get(tabId) || 0) + d));
    this.touch(tabId);
  }

  onRequest(entry, sessionId, p, tabId) {
    const c = this.capture;
    const k = this.key(entry, sessionId, p.requestId);
    let redirectFromId = null;
    const prev = this.reqs.get(k);
    if (p.redirectResponse && prev && !prev.done) {
      // Cada salto de la redirección es un intercambio propio, enlazado con el siguiente.
      const rr = p.redirectResponse;
      const extra = this.extra.get(k + ':resp');
      this.extra.delete(k + ':resp');
      this.applyResponse(prev, rr, extra);
      this.db.run("UPDATE exchanges SET bodyState = 'none', bodyReason = 'redirección', endTs = ? WHERE id = ?", wall(prev, p.timestamp), prev.exId);
      prev.done = true;
      this.inflightAdd(prev.tabId, -1);
      redirectFromId = prev.exId;
    }
    const req = p.request;
    const reqExtra = this.extra.get(k + ':req');
    this.extra.delete(k + ':req');
    const exId = this.insertExchange({
      tabId,
      sw: entry.swSessions.has(sessionId) ? 'made' : null,
      method: req.method,
      url: req.url + (req.urlFragment || ''),
      resourceType: p.type,
      initiator: p.initiator,
      ts: p.wallTime,
      headers: [],
      redirectFromId,
    });
    if (redirectFromId) this.db.run('UPDATE exchanges SET redirectToId = ? WHERE id = ?', exId, redirectFromId);
    const r = { exId, captureId: c.id, tabId, done: false, responded: false, reqExtra: !!reqExtra, wallTime: p.wallTime, ts: p.timestamp, mimeType: '', status: 0, method: req.method };
    this.reqs.set(k, r);
    this.setReqHeaders(r, reqExtra || headerList(req.headers));
    this.inflightAdd(tabId, 1);
    // Cuerpo de la petición.
    if (req.hasPostData) {
      const entries = req.postDataEntries;
      if (entries?.length && entries.every((e) => e.bytes != null)) this.storeRequestBody(r, Buffer.concat(entries.map((e) => Buffer.from(e.bytes, 'base64'))), headerValue(reqExtra || headerList(req.headers), 'content-type'));
      else if (req.postData != null && !entries) this.storeRequestBody(r, Buffer.from(req.postData, 'utf8'), headerValue(headerList(req.headers), 'content-type'));
      else r.needPostData = { entry, sessionId, requestId: p.requestId, contentType: headerValue(reqExtra || headerList(req.headers), 'content-type') };
    }
  }

  storeRequestBody(r, buf, contentType) {
    if (buf.length > MAX_REQUEST_BODY) buf = buf.subarray(0, MAX_REQUEST_BODY);
    let out = buf;
    if (this.capture?.redact) {
      const red = redactBody(buf, contentType);
      out = red.buf;
      if (red.count) this.db.run('UPDATE exchanges SET redacted = redacted + ? WHERE id = ?', red.count, r.exId);
    }
    const sha = this.db.putBody(out, contentType);
    this.db.run('UPDATE exchanges SET reqBodySha = ?, reqBytes = ? WHERE id = ?', sha, out.length, r.exId);
  }

  applyResponse(r, res, extra) {
    r.responded = true;
    r.status = res.status;
    r.mimeType = res.mimeType || '';
    const fromCache = res.fromDiskCache || res.fromPrefetchCache || res.fromEarlyHints ? 1 : 0;
    this.db.run('UPDATE exchanges SET status = ?, protocol = ?, remoteIP = ?, fromCache = ?, mimeType = ? WHERE id = ?',
      res.status, res.protocol || null, res.remoteIPAddress ? `${res.remoteIPAddress}:${res.remotePort || ''}` : null, fromCache, r.mimeType, r.exId);
    // La página pidió esto y lo contestó un service worker (la petición real a la red, si la hubo, es otra fila con sw = 'made').
    if (res.fromServiceWorker) this.db.run("UPDATE exchanges SET sw = 'served' WHERE id = ?", r.exId);
    if (extra) this.setRespHeaders(r, extra.headers, extra.status ?? res.status);
    else this.setRespHeaders(r, res.headersText ? parseHeadersText(res.headersText) : headerList(res.headers), res.status);
  }

  onResponse(entry, sessionId, p) {
    const k = this.key(entry, sessionId, p.requestId);
    const r = this.reqs.get(k);
    if (!r || r.done) return;
    const extra = this.extra.get(k + ':resp');
    this.extra.delete(k + ':resp');
    this.applyResponse(r, p.response, extra);
    this.touch(r.tabId);
  }

  onFinished(entry, sessionId, p) {
    const k = this.key(entry, sessionId, p.requestId);
    const r = this.reqs.get(k);
    if (!r || r.done || r.ws) return;
    r.done = true;
    this.db.run('UPDATE exchanges SET endTs = ? WHERE id = ?', wall(r, p.timestamp), r.exId);
    const job = this.readBodies(entry, sessionId, p.requestId, r).finally(() => {
      this.pending.delete(job);
      this.inflightAdd(r.tabId, -1);
      this.reqs.delete(k);
    });
    this.pending.add(job);
  }

  async readBodies(entry, sessionId, requestId, r) {
    const dbg = entry.wc.debugger;
    const sid = sessionId || undefined;
    if (r.needPostData) {
      try {
        const { postData, base64Encoded } = await dbg.sendCommand('Network.getRequestPostData', { requestId }, sid);
        this.storeRequestBody(r, Buffer.from(postData, base64Encoded ? 'base64' : 'utf8'), r.needPostData.contentType);
      } catch (e) {
        this.db.run('UPDATE exchanges SET bodyReason = ? WHERE id = ?', 'No se pudo leer el cuerpo de la petición: ' + e.message, r.exId);
      }
    }
    if (r.status === 204 || r.status === 304 || r.method === 'HEAD' || (r.status >= 100 && r.status < 200)) {
      this.db.run("UPDATE exchanges SET bodyState = 'none', bodyReason = ? WHERE id = ?", `Sin cuerpo (HTTP ${r.status})`, r.exId);
      return;
    }
    try {
      const { body, base64Encoded } = await dbg.sendCommand('Network.getResponseBody', { requestId }, sid);
      let buf = Buffer.from(body, base64Encoded ? 'base64' : 'utf8');
      const ct = headerValue(r.respHeaders, 'content-type') || r.mimeType;
      let red = 0;
      if (this.capture?.redact) {
        const out = redactBody(buf, ct);
        buf = out.buf;
        red = out.count;
      }
      const sha = this.db.putBody(buf, ct);
      this.db.run("UPDATE exchanges SET respBodySha = ?, respBytes = ?, bodyState = 'stored', bodyReason = NULL, redacted = redacted + ? WHERE id = ?", sha, buf.length, red, r.exId);
    } catch (e) {
      const msg = String(e.message || e);
      // Chromium no conserva cuerpos de algunas respuestas (p. ej. de caché precargada o descargas).
      this.db.run("UPDATE exchanges SET bodyState = 'missing', bodyReason = ? WHERE id = ?", 'El motor no entregó el cuerpo: ' + msg, r.exId);
    }
  }

  onFailed(entry, sessionId, p) {
    const k = this.key(entry, sessionId, p.requestId);
    const r = this.reqs.get(k);
    if (!r || r.done) return;
    r.done = true;
    const reason = p.blockedReason === 'other' || p.errorText === 'net::ERR_BLOCKED_BY_CLIENT' ? 'bloqueado por el bloqueador de Kapsula' : p.canceled ? 'cancelada' : p.errorText;
    this.db.run("UPDATE exchanges SET error = ?, bodyState = 'none', bodyReason = ?, endTs = ? WHERE id = ?", p.errorText + (p.blockedReason ? ` (${p.blockedReason})` : ''), 'La petición falló: ' + reason, wall(r, p.timestamp), r.exId);
    this.inflightAdd(r.tabId, -1);
    this.reqs.delete(k);
  }

  /** Espera a que una pestaña no tenga peticiones pendientes durante idleMs. */
  async waitIdle(tabId, idleMs = 500, timeoutMs = 15000, stopIf = null) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (stopIf && stopIf()) return { idle: false, inflight: this.inflight.get(tabId) || 0 };
      const busy = this.inflight.get(tabId) || 0;
      const quiet = Date.now() - (this.lastActivity.get(tabId) || 0);
      if (!busy && quiet >= idleMs) return { idle: true, inflight: 0 };
      await sleep(100);
    }
    return { idle: false, inflight: this.inflight.get(tabId) || 0 };
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { Recorder, headerList, parseHeadersText };
