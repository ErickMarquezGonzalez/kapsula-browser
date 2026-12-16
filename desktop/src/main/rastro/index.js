'use strict';
// Rastro: el grabador de tráfico de Kapsula para agentes de IA. Reúne la base de datos, el grabador,
// los sitios permitidos, las exportaciones (HAR e informe) y las herramientas MCP `rastro_*`.
// Apagado por defecto; el usuario decide en Ajustes cuánto control da al agente.
const fs = require('fs');
const path = require('path');
const { RastroDb } = require('./db');
const { Recorder } = require('./recorder');
const { maskHeaders, maskBodyText, isTextual } = require('./redact');
const { buildHar } = require('./har');
const { buildReport } = require('./report');
const { RastroControl } = require('./control');
const taller = require('./taller');

const MAX_OUT = 32 * 1024;
const MAX_ROWS = 100;

class RastroError extends Error {
  constructor(code, message, hint) {
    super(message);
    this.code = code;
    this.hint = hint;
  }
}

class Rastro {
  constructor({ dir, store, tabs, canUse, notify }) {
    this.store = store;
    this.tabs = tabs;
    this.canUse = canUse;
    this.notify = notify;
    this.dir = dir;
    this._db = null;
    this._recorder = null;
    this.control = new RastroControl(this);
    tabs.navGuard = (tab, url) => this.navGuard(tab, url);
    tabs.on('view-created', (tab) => {
      if (this._recorder?.recording && this.canUse(tab)) this._recorder.attach(tab);
    });
  }

  get settings() {
    return this.store.settings;
  }

  get enabled() {
    return !!this.settings.rastroEnabled;
  }

  /** La base de datos se abre al usarla por primera vez. */
  get db() {
    if (!this._db) this._db = new RastroDb(this.dir);
    return this._db;
  }

  get recorder() {
    if (!this._recorder) {
      this._recorder = new Recorder({ db: this.db, settings: () => this.settings, tabs: this.tabs, canUse: this.canUse });
      this._recorder.onSession = (entry, sid) => this.control.onSession(entry, sid);
      this._recorder.onFetch = (entry, sid, m, p) => this.control.onFetchEvent(entry, sid, m, p);
      this._recorder.onDetached = (tab, wc) => this.interceptor?.attach(tab, wc);
      this._recorder.beforeStop = async () => {
        // Nada se queda colgado al detener: lo que estaba en pausa continúa.
        for (const id of [...this.control.paused.keys()]) await this.control.resume(id).catch(() => {});
        this.control.reset();
      };
      this._recorder.on('status', (st) => {
        this.notify('rastro-status', st);
        this.tabs.changed();
      });
    }
    return this._recorder;
  }

  get recording() {
    return !!this._recorder?.recording;
  }

  status() {
    const st = this._recorder ? this._recorder.status() : { recording: false };
    if (st.recording) {
      st.paused = this.control.pausedFor(null);
      st.hooks = this.control.hooks.length;
      st.injections = this.control.injections.length;
    }
    return st;
  }

  /** Para las herramientas que esperan una carga: si hay algo en pausa en la pestaña, no se bloquean. */
  pausedFor(tabId) {
    return this.control.paused.size ? this.control.pausedFor(tabId) : [];
  }

  // ------------------------------------------------------------------ sitios permitidos
  hostAllowed(url) {
    if (this.settings.rastroAnyHost) return true;
    let h;
    try {
      const u = new URL(url);
      if (!/^https?:$/.test(u.protocol)) return u.protocol === 'about:';
      h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    } catch {
      return false;
    }
    return (this.settings.rastroHosts || []).some((d) => {
      const e = String(d).toLowerCase().trim();
      return e && (h === e || h.endsWith('.' + e));
    });
  }

  /** Mientras se graba, las pestañas grabadas solo navegan a los sitios permitidos. */
  navGuard(tab, url) {
    if (!this.recording || !tab.rastro || this.hostAllowed(url)) return null;
    return `Rastro: ${safeHost(url)} no está en los sitios permitidos para grabar (Ajustes → Agentes de IA → Rastro).`;
  }

  requireHost(url) {
    if (!this.hostAllowed(url)) throw new RastroError('HOST_NOT_ALLOWED', `${safeHost(url)} no está en los sitios permitidos de Rastro`, 'El usuario puede añadirlo en Ajustes → Agentes de IA → Rastro → Sitios permitidos');
  }

  checkSecrets(include) {
    if (include && !this.settings.rastroShowSecrets) throw new RastroError('SECRETS_NOT_ALLOWED', 'El usuario no permite que el agente vea cookies ni tokens', 'Se activa en Ajustes → Agentes de IA → Rastro → «Mostrar secretos al agente»');
    return !!include;
  }

  // ------------------------------------------------------------------ control
  async start(opts = {}) {
    if (!this.enabled) throw new RastroError('RASTRO_DISABLED', 'Rastro está desactivado', 'El usuario lo activa en Ajustes → Agentes de IA → Rastro');
    const redact = this.settings.rastroRedactCards ? true : opts.redact ?? false;
    return this.recorder.start({ name: opts.name, redact });
  }

  async stop() {
    if (!this.recording) throw new RastroError('NOT_RECORDING', 'No hay ninguna grabación en curso', 'Empieza una con rastro_start');
    return this.recorder.stop();
  }

  async shutdown() {
    if (this.recording) await this.recorder.stop().catch(() => {});
    this._db?.close();
  }

  /** Abre una pestaña grabándola desde la primera petición. */
  async openTab(url, containerId, { select = true } = {}) {
    const t = this.tabs.openTab({ url: '', containerId, applyRules: false, select });
    const wc = this.tabs.createView(t).webContents;
    this.tabs.keepPainting(t);
    if (this.recording) {
      // Una pestaña sin página no atiende al protocolo de depuración: se carga about:blank,
      // se activa la grabación y solo entonces se navega (y about:blank sale del historial).
      await wc.loadURL('about:blank').catch(() => {});
      await this.recorder.attach(t);
      wc.once('did-navigate', () => {
        try {
          wc.navigationHistory.clear();
        } catch {
          /* versión sin navigationHistory */
        }
      });
    }
    this.tabs.load(t, url);
    return t;
  }

  captureId(id) {
    const cid = id || this._recorder?.capture?.id || this.db.get('SELECT id FROM captures ORDER BY startedAt DESC LIMIT 1')?.id;
    if (!cid || !this.db.capture(cid)) throw new RastroError('CAPTURE_NOT_FOUND', 'No existe esa grabación', 'Usa rastro_captures para ver las que hay');
    return cid;
  }

  exchange(id) {
    const e = this.db.get('SELECT * FROM exchanges WHERE id = ?', Number(id));
    if (!e) throw new RastroError('EXCHANGE_NOT_FOUND', 'No existe esa petición', 'Usa rastro_list para ver los IDs');
    return e;
  }

  // ------------------------------------------------------------------ datos para la interfaz
  captures() {
    return this.db.captures().map((c) => ({ ...c, recording: this._recorder?.capture?.id === c.id }));
  }

  deleteCapture(id) {
    if (this._recorder?.capture?.id === id) throw new RastroError('RECORDING', 'No se puede borrar la grabación en curso', 'Detenla primero');
    this.db.deleteCapture(id);
  }

  async wipe() {
    if (this.recording) await this.recorder.stop().catch(() => {});
    this.db.wipe();
    this._recorder = null;
  }

  exportPath(captureId, ext) {
    const cap = this.db.capture(captureId);
    const slug = String(cap?.name || captureId).normalize('NFD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'grabacion';
    return path.join(this.db.exportsDir, `${captureId}-${slug}.${ext}`);
  }

  exportHar(captureId, includeSecrets) {
    const har = buildHar(this.db, captureId, { includeSecrets, version: require('../../../package.json').version });
    const file = this.exportPath(captureId, 'har');
    fs.writeFileSync(file, JSON.stringify(har, null, 1));
    return { path: file, entries: har.log.entries.length, bytes: fs.statSync(file).size };
  }

  exportReport(captureId) {
    const md = buildReport(this.db, captureId, this.recorder.summary(captureId));
    const file = this.exportPath(captureId, 'md');
    fs.writeFileSync(file, md);
    return { path: file, markdown: md };
  }

  // ------------------------------------------------------------------ herramientas MCP
  registerTools(server, z, bridge) {
    const json = (o) => {
      let s = JSON.stringify(o, null, 1);
      if (s.length > MAX_OUT) s = JSON.stringify({ ...o, truncated: true, hint: 'Respuesta recortada a 32 KB: usa offset/limit' }).slice(0, MAX_OUT);
      return { content: [{ type: 'text', text: s }] };
    };
    const tool = (name, description, schema, fn) => server.registerTool(name, { description, inputSchema: schema }, async (args) => {
      try {
        return json({ ok: true, ...(await fn(args || {})) });
      } catch (e) {
        return { isError: true, content: [{ type: 'text', text: JSON.stringify({ ok: false, code: e.code || 'ERROR', message: String(e.message || e), hint: e.hint || '' }) }] };
      }
    });
    const page = { offset: z.number().int().min(0).optional(), limit: z.number().int().min(1).max(MAX_ROWS).optional() };
    const secrets = z.boolean().optional().describe('Mostrar cookies y tokens sin ocultar (solo si el usuario lo permite)');

    tool('rastro_start', 'Rastro: empieza a grabar el tráfico de las pestañas del agente (y de las que se abran después). Graba peticiones, respuestas con cuerpo, redirecciones, WebSocket y consola. Abre las pestañas con open_tab DESPUÉS de empezar para grabar desde la primera petición.', {
      name: z.string().optional().describe('Nombre de la grabación'),
      redact: z.boolean().optional().describe('Ocultar números de tarjeta al guardar (si el usuario lo exige, siempre se ocultan)'),
    }, async (a) => {
      const st = await this.start(a);
      return { ...st, allowedHosts: this.settings.rastroAnyHost ? 'cualquiera' : this.settings.rastroHosts };
    });

    tool('rastro_stop', 'Rastro: detiene la grabación. complete=true solo si no se perdió nada (dropped=0, bodiesMissing=0).', {}, async () => this.stop());

    tool('rastro_status', 'Rastro: estado de la grabación y permisos que dio el usuario.', {}, async () => ({
      ...this.status(),
      enabled: this.enabled,
      permissions: {
        allowedHosts: this.settings.rastroAnyHost ? 'cualquiera' : this.settings.rastroHosts,
        cardsRedactedAlways: !!this.settings.rastroRedactCards,
        secretsVisible: !!this.settings.rastroShowSecrets,
        interception: !!this.settings.rastroIntercept,
      },
    }));

    tool('rastro_captures', 'Rastro: lista las grabaciones guardadas.', page, async ({ offset = 0, limit = 50 }) => {
      const all = this.captures();
      const rows = all.slice(offset, offset + limit).map((c) => ({ id: c.id, name: c.name, state: c.recording ? 'recording' : c.state, startedAt: new Date(c.startedAt).toISOString(), exchanges: c.exchanges, bytes: c.bytes, dropped: c.dropped }));
      return { total: all.length, rows, nextOffset: offset + limit < all.length ? offset + limit : null };
    });

    tool('rastro_list', 'Rastro: lista las peticiones de una grabación (resumen). Filtra por url (texto), método, estado HTTP, tipo de recurso o pestaña.', {
      capture_id: z.string().optional().describe('Por defecto, la grabación en curso o la última'),
      url: z.string().optional(),
      method: z.string().optional(),
      status: z.number().int().optional(),
      type: z.string().optional().describe('Document, Script, XHR, Fetch, Image, WebSocket…'),
      tab_id: z.string().optional(),
      only_errors: z.boolean().optional(),
      service_worker: z.enum(['made', 'served', 'any']).optional().describe('made: hechas por un service worker; served: de la página, contestadas por un service worker; any: ambas'),
      ...page,
    }, async ({ capture_id, url, method, status, type, tab_id, only_errors, service_worker, offset = 0, limit = 50 }) => {
      const cid = this.captureId(capture_id);
      const where = ['captureId = ?'];
      const args = [cid];
      if (url) {
        where.push('url LIKE ?');
        args.push(`%${url}%`);
      }
      if (method) {
        where.push('method = ?');
        args.push(method.toUpperCase());
      }
      if (status != null) {
        where.push('status = ?');
        args.push(status);
      }
      if (type) {
        where.push('LOWER(resourceType) = ?');
        args.push(type.toLowerCase());
      }
      if (tab_id) {
        where.push('pageId = ?');
        args.push(tab_id);
      }
      if (only_errors) where.push('(error IS NOT NULL OR status >= 400)');
      if (service_worker === 'any') where.push('sw IS NOT NULL');
      else if (service_worker) {
        where.push('sw = ?');
        args.push(service_worker);
      }
      const w = where.join(' AND ');
      const total = this.db.get(`SELECT COUNT(*) AS n FROM exchanges WHERE ${w}`, ...args).n;
      const rows = this.db.all(`SELECT id, seq, pageId AS tab, method, url, resourceType AS type, status, respBytes AS bytes, bodyState, redirectToId, pinned, error, sw AS serviceWorker FROM exchanges WHERE ${w} ORDER BY seq LIMIT ? OFFSET ?`, ...args, limit, offset)
        .map((r) => ({ ...r, url: r.url.length > 300 ? r.url.slice(0, 300) + '…' : r.url }));
      return { captureId: cid, total, rows, nextOffset: offset + limit < total ? offset + limit : null };
    });

    tool('rastro_get', 'Rastro: detalle de una petición: encabezados, redirecciones, iniciador y el cuerpo por trozos (offset/length en bytes). Los cuerpos binarios vienen en base64.', {
      exchange_id: z.number().int(),
      part: z.enum(['response', 'request']).optional().describe('Cuerpo de la respuesta (predeterminado) o de la petición'),
      offset: z.number().int().min(0).optional(),
      length: z.number().int().min(1).max(24000).optional().describe('Bytes del cuerpo a devolver (máx. 24000)'),
      include_secrets: secrets,
    }, async ({ exchange_id, part = 'response', offset = 0, length = 16000, include_secrets }) => {
      const inc = this.checkSecrets(include_secrets);
      const e = this.exchange(exchange_id);
      const sha = part === 'request' ? e.reqBodySha : e.respBodySha;
      const info = this.db.bodyInfo(sha);
      let body = null;
      if (info) {
        const buf = this.db.readBody(sha);
        const textual = isTextual(info.contentType);
        // Los binarios van en base64 (crece 4/3): trozos más pequeños para no pasar de 32 KB.
        let end = Math.min(buf.length, offset + (textual ? length : Math.min(length, 16000)));
        // Un trozo de texto nunca corta un carácter UTF-8 por la mitad (así el SHA cuadra al unirlos).
        if (textual) while (end < buf.length && end > offset && (buf[end] & 0xc0) === 0x80) end--;
        const chunk = buf.subarray(offset, end);
        body = {
          sha256: sha,
          contentType: info.contentType,
          totalBytes: buf.length,
          offset,
          length: chunk.length,
          nextOffset: offset + chunk.length < buf.length ? offset + chunk.length : null,
          encoding: textual && inc ? 'utf8' : textual ? 'utf8-masked' : 'base64',
          data: textual ? (inc ? chunk.toString('utf8') : maskBodyText(chunk.toString('utf8'), false)) : chunk.toString('base64'),
          note: textual && !inc ? 'Valores con pinta de secreto ocultos; el SHA corresponde al cuerpo guardado completo' : undefined,
        };
      }
      return {
        id: e.id,
        tab: e.pageId,
        method: e.method,
        url: e.url,
        type: e.resourceType,
        status: e.status,
        protocol: e.protocol,
        remoteIP: e.remoteIP,
        fromCache: !!e.fromCache,
        serviceWorker: e.sw === 'made' ? 'hecha por un service worker' : e.sw === 'served' ? 'contestada por un service worker' : null,
        startedAt: e.ts ? new Date(e.ts * 1000).toISOString() : null,
        durationMs: e.endTs && e.ts ? Math.round((e.endTs - e.ts) * 1000) : null,
        redirectFromId: e.redirectFromId,
        redirectToId: e.redirectToId,
        initiator: e.initiatorJson ? JSON.parse(e.initiatorJson) : null,
        requestHeaders: maskHeaders(JSON.parse(e.reqHeadersJson || '[]'), inc),
        responseHeaders: maskHeaders(JSON.parse(e.respHeadersJson || '[]'), inc),
        requestBytes: e.reqBytes,
        responseBytes: e.respBytes,
        bodyState: e.bodyState,
        bodyReason: e.bodyReason,
        cardsRedacted: e.redacted,
        pinned: !!e.pinned,
        error: e.error,
        body,
      };
    });

    tool('rastro_pin', 'Rastro: fija (o suelta) una petición para que la retención nunca la expulse.', { exchange_id: z.number().int(), pinned: z.boolean().optional() }, async ({ exchange_id, pinned = true }) => {
      this.exchange(exchange_id);
      this.db.run('UPDATE exchanges SET pinned = ? WHERE id = ?', pinned ? 1 : 0, Number(exchange_id));
      return { id: exchange_id, pinned };
    });

    tool('rastro_har', 'Rastro: exporta una grabación como HAR 1.2 (con _initiator y _resourceType) a la carpeta de exportaciones de Kapsula. Devuelve la ruta.', { capture_id: z.string().optional(), include_secrets: secrets }, async ({ capture_id, include_secrets }) => {
      const inc = this.checkSecrets(include_secrets);
      return this.exportHar(this.captureId(capture_id), inc);
    });

    tool('rastro_report', 'Rastro: informe en español (markdown) de una grabación: resumen, errores, redirecciones, dominios y lo que no se pudo capturar.', { capture_id: z.string().optional() }, async ({ capture_id }) => {
      const r = this.exportReport(this.captureId(capture_id));
      return { path: r.path, markdown: r.markdown.slice(0, 20000) };
    });

    tool('rastro_ws_frames', 'Rastro: tramas de un WebSocket grabado.', { exchange_id: z.number().int(), ...page, include_secrets: secrets }, async ({ exchange_id, offset = 0, limit = 50, include_secrets }) => {
      const inc = this.checkSecrets(include_secrets);
      this.exchange(exchange_id);
      const total = this.db.get('SELECT COUNT(*) AS n FROM frames WHERE exchangeId = ?', Number(exchange_id)).n;
      const rows = this.db.all('SELECT * FROM frames WHERE exchangeId = ? ORDER BY id LIMIT ? OFFSET ?', Number(exchange_id), limit, offset).map((f) => {
        const buf = this.db.readBody(f.payloadSha) || Buffer.alloc(0);
        const text = f.opcode === 1;
        const data = text ? buf.toString('utf8').slice(0, 2000) : buf.subarray(0, 1500).toString('base64');
        return { id: f.id, dir: f.dir, opcode: f.opcode, bytes: f.bytes, ts: f.ts, encoding: text ? 'utf8' : 'base64', data: text ? maskBodyText(data, inc) : data };
      });
      return { total, rows, nextOffset: offset + limit < total ? offset + limit : null };
    });

    tool('rastro_console', 'Rastro: mensajes de consola y excepciones de las páginas grabadas.', { capture_id: z.string().optional(), level: z.string().optional(), ...page }, async ({ capture_id, level, offset = 0, limit = 100 }) => {
      const cid = this.captureId(capture_id);
      const lv = level ? ' AND level LIKE ?' : '';
      const args = level ? [cid, `%${level}%`] : [cid];
      const total = this.db.get(`SELECT COUNT(*) AS n FROM console WHERE captureId = ?${lv}`, ...args).n;
      const rows = this.db.all(`SELECT id, ts, level, text, url, pageId AS tab FROM console WHERE captureId = ?${lv} ORDER BY id LIMIT ? OFFSET ?`, ...args, limit, offset)
        .map((r) => ({ ...r, text: r.text.slice(0, 1000) }));
      return { total, rows, nextOffset: offset + limit < total ? offset + limit : null };
    });

    this.control.registerTools(tool, z, bridge);

    // --- taller: código, reenviar, comparar, buscar
    tool('rastro_as_code', 'Rastro: convierte una petición grabada en código para repetirla fuera del navegador: curl, fetch (JavaScript), python (requests) o powershell.', {
      exchange_id: z.number().int(),
      format: z.enum(['curl', 'fetch', 'python', 'powershell']).optional(),
      include_secrets: secrets,
    }, async ({ exchange_id, format = 'curl', include_secrets }) => {
      const inc = this.checkSecrets(include_secrets);
      const req = taller.requestOf(this.db, this.exchange(exchange_id), inc);
      return { format, code: taller.toCode(req, format), note: inc ? undefined : 'Cookies y tokens ocultos (el usuario no permitió mostrar secretos)' };
    });

    tool('rastro_replay', 'Rastro: reenvía una petición grabada (con cambios opcionales) usando las cookies del contenedor, sin abrir la página. No sigue redirecciones. Solo a sitios permitidos.', {
      exchange_id: z.number().int().optional().describe('Petición grabada de base'),
      url: z.string().optional(),
      method: z.string().optional(),
      headers: z.array(z.object({ name: z.string(), value: z.string() })).optional().describe('Reemplaza todos los encabezados'),
      set_headers: z.array(z.object({ name: z.string(), value: z.string() })).optional().describe('Añade o cambia solo estos'),
      body: z.string().optional(),
      tab_id: z.string().optional().describe('Usar el contenedor de esta pestaña'),
      container: z.string().optional(),
      max_body: z.number().int().min(100).max(24000).optional(),
    }, async (a) => {
      const base = a.exchange_id != null ? taller.requestOf(this.db, this.exchange(a.exchange_id), true) : { method: 'GET', url: '', headers: [], body: null };
      const req = { ...base, url: a.url || base.url, method: (a.method || base.method).toUpperCase() };
      if (!req.url) throw new RastroError('NO_URL', 'Falta la URL', 'Pasa exchange_id o url');
      this.requireHost(req.url);
      if (a.headers) req.headers = a.headers;
      for (const h of a.set_headers || []) {
        req.headers = req.headers.filter((x) => x.name.toLowerCase() !== h.name.toLowerCase());
        req.headers.push(h);
      }
      if (a.body != null) {
        req.body = a.body;
        req.binary = false;
      }
      const { cid } = this.control.containerFor(a, bridge);
      const r = await taller.replay(this.control.session(cid), req, { maxBody: a.max_body || 16000 });
      const inc = !!this.settings.rastroShowSecrets;
      return { container: cid || 'none', request: { method: req.method, url: req.url }, ...r, headers: maskHeaders(r.headers, inc), body: r.encoding === 'utf8' && !inc ? maskBodyText(r.body, false) : r.body };
    });

    tool('rastro_compare', 'Rastro: compara dos grabaciones: peticiones nuevas, desaparecidas y las que cambiaron de estado, tamaño o tiempo (agrupadas por método + ruta).', {
      capture_a: z.string(),
      capture_b: z.string(),
    }, async ({ capture_a, capture_b }) => {
      const r = taller.compare(this.db, this.captureId(capture_a), this.captureId(capture_b));
      return { summary: taller.compareText(r), changed: r.changed.length, onlyA: r.onlyA.length, onlyB: r.onlyB.length };
    });

    tool('rastro_search', 'Rastro: busca texto (o /regex/) en las URLs, encabezados y cuerpos de texto de una grabación.', {
      capture_id: z.string().optional(),
      query: z.string(),
      in: z.array(z.enum(['url', 'headers', 'request', 'response'])).optional(),
      limit: z.number().int().min(1).max(200).optional(),
      include_secrets: secrets,
    }, async (a) => {
      const inc = this.checkSecrets(a.include_secrets);
      return taller.search(this.db, this.captureId(a.capture_id), a.query, { where: a.in, limit: a.limit || 50, includeSecrets: inc });
    });

    // --- respuestas falsas permanentes (las del agente solo valen en los sitios permitidos)
    const ic = () => {
      if (!this.interceptor) throw new RastroError('NO_INTERCEPTOR', 'Interceptor no disponible', '');
      if (!this.settings.rastroIntercept) throw new RastroError('INTERCEPT_DISABLED', 'El usuario desactivó la intercepción', 'Se activa en Ajustes → Agentes de IA → Rastro');
      return this.interceptor;
    };
    tool('rastro_mock_set', 'Rastro: respuesta falsa permanente: cuando una pestaña pida una URL que coincide con el patrón (* comodín), Kapsula contesta con esto sin ir a la red. Sigue activa hasta quitarla (rastro_mock_remove) aunque no se grabe. Las del agente solo valen en sitios permitidos. Pasa id para cambiar una existente.', {
      id: z.string().optional(),
      pattern: z.string().describe('p. ej. *://localhost:*/api/usuarios*'),
      method: z.string().optional(),
      status: z.number().int().optional(),
      content_type: z.string().optional(),
      headers: z.array(z.object({ name: z.string(), value: z.string() })).optional(),
      body: z.string().optional(),
      delay_ms: z.number().int().min(0).max(60000).optional(),
      name: z.string().optional(),
      enabled: z.boolean().optional(),
    }, async (a) => {
      const r = ic().upsertRule({ id: a.id, name: a.name, pattern: a.pattern, method: a.method, status: a.status, contentType: a.content_type, headers: a.headers, body: a.body, delayMs: a.delay_ms, enabled: a.enabled }, { byAgent: true });
      return { id: r.id, pattern: r.pattern, note: 'Solo en sitios permitidos; recarga la página para verla' };
    });
    tool('rastro_mock_list', 'Rastro: respuestas falsas permanentes (del usuario y del agente) y cuántas veces se usaron.', {}, async () => ({
      rules: ic().status().rules.map((r) => ({ id: r.id, name: r.name, pattern: r.pattern, method: r.method, status: r.status, enabled: r.enabled, byAgent: !!r.byAgent, hits: r.hits, bodyBytes: Buffer.byteLength(r.body || '') })),
    }));
    tool('rastro_mock_remove', 'Rastro: quita una respuesta falsa creada por el agente.', { id: z.string() }, async ({ id }) => {
      ic().removeRule(id, { byAgent: true });
      return { removed: id };
    });

    tool('wait_idle', 'Espera a que la pestaña no tenga peticiones de red pendientes (útil tras clics que cargan datos).', {
      tab_id: z.string(),
      idle_ms: z.number().int().min(100).max(10000).optional(),
      timeout_ms: z.number().int().min(500).max(60000).optional(),
    }, async ({ tab_id, idle_ms = 500, timeout_ms = 15000 }) => {
      const t = bridge.tab(tab_id);
      if (!this.recording || !t.rastro) {
        const end = Date.now() + timeout_ms;
        while (Date.now() < end && t.view?.webContents.isLoading()) await sleep(150);
        await sleep(idle_ms);
        return { idle: !t.view?.webContents.isLoading(), note: 'Sin grabación: solo se esperó a que terminara la carga' };
      }
      const r = await this.recorder.waitIdle(t.id, idle_ms, timeout_ms, () => this.pausedFor(t.id).length > 0);
      const paused = this.pausedFor(t.id);
      return paused.length ? { ...r, state: 'paused', paused } : r;
    });
  }
}

function safeHost(url) {
  try {
    return new URL(url).host || url;
  } catch {
    return String(url).slice(0, 80);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { Rastro, RastroError };
