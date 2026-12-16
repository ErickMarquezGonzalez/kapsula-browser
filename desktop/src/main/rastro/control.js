'use strict';
// Rastro, fase 3: control para pruebas. Cookies del contenedor (incluidas HttpOnly, leídas del motor),
// estados guardados, scripts inyectados antes que los de la página e intercepción de peticiones
// (pausar, modificar o descartar). Todo limitado a los contenedores del agente y a los sitios permitidos.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PAUSE_LIMIT_MS = 300 * 1000;

function globToRegExp(glob) {
  const esc = String(glob).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp('^' + esc + '$', 'i');
}

class RastroControl {
  constructor(rastro) {
    this.rastro = rastro;
    this.injections = []; // {id, name, source, sha, scriptIds: Map(sessionKey -> identifier)}
    this.hooks = []; // {id, pattern, re, stage, method}
    this.paused = new Map(); // id -> {id, hookId, stage, url, method, headers, status, tabId, entry, sessionId, requestId, at, timer, postData}
    this.log = []; // eventos de intercepción (incluidos los que vencieron)
    this.seq = 0;
  }

  get recorder() {
    return this.rastro.recorder;
  }

  get settings() {
    return this.rastro.settings;
  }

  reset() {
    for (const p of this.paused.values()) clearTimeout(p.timer);
    this.paused.clear();
    this.injections = [];
    this.hooks = [];
  }

  // ------------------------------------------------------------------ sesión del recorder
  /** Se llama cada vez que el grabador activa una sesión CDP (pestaña o iframe). */
  async onSession(entry, sessionId) {
    const send = (m, p) => entry.wc.debugger.sendCommand(m, p || {}, sessionId || undefined);
    if (!sessionId) {
      for (const inj of this.injections) await this.installInjection(entry, inj).catch(() => {});
    }
    await this.applyFetch(entry, sessionId, send).catch(() => {});
  }

  /** El grabador entrega aquí los eventos Fetch.* */
  onFetchEvent(entry, sessionId, method, p) {
    if (method === 'Fetch.requestPaused') this.onPaused(entry, sessionId, p);
  }

  // ------------------------------------------------------------------ cookies
  containerFor(args, bridge) {
    if (args.tab_id) {
      const t = bridge.tab(args.tab_id);
      return { cid: t.containerId || null, tab: t };
    }
    const allowed = bridge.allowedContainers();
    const agent = this.settings.mcpAgentContainerId;
    const cid = args.container || (allowed.includes(agent) ? agent : allowed[0]);
    if (!allowed.includes(cid)) throw this.err('CONTAINER_NOT_ALLOWED', 'Ese contenedor no está permitido para el agente', 'Usa list_containers');
    return { cid: cid === 'none' ? null : cid, tab: null };
  }

  session(cid) {
    return this.rastro.tabs.sessions.get(cid, false);
  }

  err(code, message, hint) {
    const { RastroError } = require('./index');
    return new RastroError(code, message, hint);
  }

  maskCookie(c, include) {
    return {
      name: c.name,
      value: include ? c.value : `‹oculto: ${String(c.value).length} car.›`,
      domain: c.domain,
      path: c.path,
      secure: c.secure,
      httpOnly: c.httpOnly,
      sameSite: c.sameSite,
      session: c.session,
      expires: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : null,
    };
  }

  // ------------------------------------------------------------------ inyecciones
  wrapInjection(inj) {
    // El script solo corre en los sitios permitidos (se comprueba en la página, antes de todo).
    const hosts = this.settings.rastroAnyHost ? null : this.settings.rastroHosts || [];
    return `(() => { const __h = location.hostname.toLowerCase().replace(/^\\[|\\]$/g, '');
  const __ok = ${hosts ? JSON.stringify(hosts.map((x) => String(x).toLowerCase())) : 'null'};
  if (__ok && !__ok.some((d) => __h === d || __h.endsWith('.' + d))) return;
  try {
${inj.source}
  } catch (e) { console.error('[Rastro] inyección ${inj.id}:', e); }
})();`;
  }

  async installInjection(entry, inj) {
    const r = await entry.wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source: this.wrapInjection(inj), runImmediately: false });
    inj.scriptIds.set(entry.wc.id, r.identifier);
  }

  // ------------------------------------------------------------------ intercepción
  patterns() {
    const out = [...(this.rastro.interceptor?.patterns() || [])];
    for (const h of this.hooks) out.push({ urlPattern: h.pattern, requestStage: h.stage === 'response' ? 'Response' : 'Request' });
    return out;
  }

  async applyFetch(entry, sessionId, send) {
    const pats = this.patterns();
    // Las reglas de Rastro dependen del ajuste de intercepción; las del usuario (interceptor), no.
    const own = this.settings.rastroIntercept ? pats : this.rastro.interceptor?.patterns() || [];
    if (!own.length) return send('Fetch.disable');
    return send('Fetch.enable', { patterns: own });
  }

  async refreshFetch() {
    for (const entry of this.recorder.attached.values()) {
      for (const sid of entry.sessions) {
        const send = (m, p) => entry.wc.debugger.sendCommand(m, p || {}, sid || undefined);
        await this.applyFetch(entry, sid, send).catch(() => {});
      }
    }
  }

  async onPaused(entry, sessionId, p) {
    const send = (m, q) => entry.wc.debugger.sendCommand(m, q || {}, sessionId || undefined).catch(() => {});
    // Primero las respuestas falsas y pausas del usuario (interceptor de Kapsula).
    if (this.rastro.interceptor?.handles(p)) return this.rastro.interceptor.onPaused(entry.tab, send, p);
    const stage = p.responseStatusCode != null || p.responseErrorReason ? 'response' : 'request';
    const url = p.request.url;
    const hook = this.hooks.find((h) => h.stage === stage && h.re.test(url) && (!h.method || h.method === p.request.method));
    // Solo se intercepta en sitios permitidos y con una regla activa; lo demás sigue sin tocarse.
    if (!hook || !this.rastro.hostAllowed(url) || !this.settings.rastroIntercept) {
      return send(stage === 'response' ? 'Fetch.continueResponse' : 'Fetch.continueRequest', { requestId: p.requestId });
    }
    const id = 'p' + ++this.seq;
    const item = {
      id,
      hookId: hook.id,
      stage,
      url,
      method: p.request.method,
      headers: Object.entries(p.request.headers || {}).map(([name, value]) => ({ name, value })),
      postData: p.request.postData || null,
      status: p.responseStatusCode ?? null,
      responseHeaders: p.responseHeaders || null,
      resourceType: p.resourceType,
      tabId: entry.tab.id,
      entry,
      sessionId,
      requestId: p.requestId,
      at: Date.now(),
    };
    item.timer = setTimeout(() => {
      // A los 300 s sigue sola y queda registrado.
      if (!this.paused.has(id)) return;
      this.paused.delete(id);
      send(stage === 'response' ? 'Fetch.continueResponse' : 'Fetch.continueRequest', { requestId: p.requestId });
      this.log.push({ id, url, stage, action: 'continuó sola tras 300 s', at: new Date().toISOString() });
      this.rastro.notify('toast', 'Rastro: una petición en pausa continuó sola tras 5 minutos');
    }, PAUSE_LIMIT_MS);
    this.paused.set(id, item);
    this.log.push({ id, url, stage, action: 'en pausa', at: new Date().toISOString() });
    this.rastro.notify('rastro-status', this.rastro.status());
  }

  pausedFor(tabId) {
    return [...this.paused.values()].filter((p) => !tabId || p.tabId === tabId).map((p) => this.pausedView(p));
  }

  pausedView(p) {
    return { id: p.id, hookId: p.hookId, stage: p.stage, method: p.method, url: p.url, status: p.status, tab: p.tabId, resourceType: p.resourceType, waitingSeconds: Math.round((Date.now() - p.at) / 1000) };
  }

  takePaused(id) {
    const p = this.paused.get(id);
    if (!p) throw this.err('PAUSED_NOT_FOUND', 'No hay ninguna petición en pausa con ese ID', 'Usa rastro_hook_list');
    this.paused.delete(id);
    clearTimeout(p.timer);
    return p;
  }

  async resume(id, patch = {}) {
    const p = this.takePaused(id);
    const send = (m, q) => p.entry.wc.debugger.sendCommand(m, q, p.sessionId || undefined);
    if (patch.url && !this.rastro.hostAllowed(patch.url)) {
      this.paused.set(id, p);
      throw this.err('HOST_NOT_ALLOWED', 'La nueva URL no está en los sitios permitidos', 'Usa una URL de un sitio permitido');
    }
    const headers = patch.headers ? patch.headers.map((h) => ({ name: String(h.name), value: String(h.value) })) : undefined;
    if (p.stage === 'request') {
      const params = { requestId: p.requestId };
      if (patch.url) params.url = patch.url;
      if (patch.method) params.method = patch.method;
      if (headers) params.headers = headers;
      if (patch.body != null) params.postData = Buffer.from(String(patch.body), 'utf8').toString('base64');
      await send('Fetch.continueRequest', params);
    } else if (patch.body != null || headers || patch.status) {
      const params = { requestId: p.requestId, responseCode: patch.status || p.status || 200 };
      params.responseHeaders = headers || (p.responseHeaders || []).filter((h) => !/^content-length$/i.test(h.name));
      if (patch.body != null) params.body = Buffer.from(String(patch.body), 'utf8').toString('base64');
      else params.body = (await send('Fetch.getResponseBody', { requestId: p.requestId }).then((r) => (r.base64Encoded ? r.body : Buffer.from(r.body).toString('base64'))));
      await send('Fetch.fulfillRequest', params);
    } else await send('Fetch.continueResponse', { requestId: p.requestId });
    this.log.push({ id, url: p.url, stage: p.stage, action: Object.keys(patch).length ? 'continuó con cambios: ' + Object.keys(patch).join(', ') : 'continuó', at: new Date().toISOString() });
    this.rastro.notify('rastro-status', this.rastro.status());
    return { id, resumed: true, changed: Object.keys(patch) };
  }

  async drop(id) {
    const p = this.takePaused(id);
    await p.entry.wc.debugger.sendCommand('Fetch.failRequest', { requestId: p.requestId, errorReason: 'BlockedByClient' }, p.sessionId || undefined);
    this.log.push({ id, url: p.url, stage: p.stage, action: 'descartada', at: new Date().toISOString() });
    this.rastro.notify('rastro-status', this.rastro.status());
    return { id, dropped: true };
  }

  // ------------------------------------------------------------------ herramientas MCP
  registerTools(tool, z, bridge) {
    const secrets = z.boolean().optional().describe('Mostrar valores sin ocultar (solo si el usuario lo permite)');
    const where = { tab_id: z.string().optional().describe('Pestaña (usa su contenedor)'), container: z.string().optional().describe('ID de contenedor permitido') };

    // --- cookies
    tool('rastro_cookies_get', 'Rastro: cookies del contenedor leídas del motor (incluidas HttpOnly). Valores ocultos salvo que el usuario permita ver secretos.', {
      ...where,
      url: z.string().optional().describe('Solo las cookies que se enviarían a esta URL'),
      include_secrets: secrets,
    }, async (a) => {
      const inc = this.rastro.checkSecrets(a.include_secrets);
      const { cid } = this.containerFor(a, bridge);
      const list = await this.session(cid).cookies.get(a.url ? { url: a.url } : {});
      const visible = list.filter((c) => this.rastro.hostAllowed('http://' + c.domain.replace(/^\./, '') + '/'));
      return { container: cid || 'none', total: visible.length, hiddenOutsideAllowedHosts: list.length - visible.length, cookies: visible.slice(0, 100).map((c) => this.maskCookie(c, inc)) };
    });

    tool('rastro_cookies_set', 'Rastro: crea o cambia una cookie en el contenedor (solo para sitios permitidos).', {
      ...where,
      url: z.string().describe('URL del sitio de la cookie'),
      name: z.string(),
      value: z.string(),
      path: z.string().optional(),
      http_only: z.boolean().optional(),
      secure: z.boolean().optional(),
      same_site: z.enum(['unspecified', 'no_restriction', 'lax', 'strict']).optional(),
      expires_in_s: z.number().int().optional().describe('Segundos hasta que caduque; sin esto es de sesión'),
    }, async (a) => {
      this.rastro.requireHost(a.url);
      const { cid } = this.containerFor(a, bridge);
      await this.session(cid).cookies.set({ url: a.url, name: a.name, value: a.value, path: a.path, httpOnly: a.http_only, secure: a.secure, sameSite: a.same_site, expirationDate: a.expires_in_s ? Date.now() / 1000 + a.expires_in_s : undefined });
      return { set: a.name, container: cid || 'none' };
    });

    tool('rastro_cookies_clear', 'Rastro: borra las cookies de un sitio permitido (o una sola por nombre) en el contenedor.', {
      ...where,
      url: z.string().describe('Sitio permitido cuyas cookies se borran'),
      name: z.string().optional(),
    }, async (a) => {
      this.rastro.requireHost(a.url);
      const { cid } = this.containerFor(a, bridge);
      const ses = this.session(cid);
      const list = (await ses.cookies.get({ url: a.url })).filter((c) => !a.name || c.name === a.name);
      for (const c of list) {
        const host = c.domain.replace(/^\./, '');
        await ses.cookies.remove(`${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`, c.name).catch(() => {});
      }
      return { removed: list.length, container: cid || 'none' };
    });

    // --- estados
    const statesDir = () => {
      const d = path.join(this.rastro.dir, 'estados');
      fs.mkdirSync(d, { recursive: true });
      return d;
    };
    const stateFile = (name) => {
      const safe = String(name).normalize('NFD').replace(/[^\w-]+/g, '-').slice(0, 60);
      if (!safe) throw this.err('BAD_NAME', 'Nombre de estado no válido', 'Usa letras, números o guiones');
      return path.join(statesDir(), safe + '.json');
    };

    tool('rastro_state_save', 'Rastro: guarda el estado de sesión (cookies de los sitios permitidos y localStorage de la página actual) con un nombre, para restaurarlo después.', {
      ...where,
      name: z.string(),
    }, async (a) => {
      const { cid, tab } = this.containerFor(a, bridge);
      const cookies = (await this.session(cid).cookies.get({})).filter((c) => this.rastro.hostAllowed('http://' + c.domain.replace(/^\./, '') + '/'));
      let storage = null;
      if (tab?.url && this.rastro.hostAllowed(tab.url)) {
        storage = { origin: new URL(tab.url).origin, items: await bridge.exec(tab, 'Object.fromEntries(Object.entries(localStorage))').catch(() => null) };
      }
      const file = stateFile(a.name);
      fs.writeFileSync(file, JSON.stringify({ savedAt: new Date().toISOString(), container: cid || 'none', cookies, storage }, null, 1));
      return { name: a.name, path: file, cookies: cookies.length, localStorageKeys: storage?.items ? Object.keys(storage.items).length : 0 };
    });

    tool('rastro_state_load', 'Rastro: restaura un estado guardado en el contenedor (cookies; y localStorage si la pestaña está en el mismo origen). Recarga la página para verlo.', {
      ...where,
      name: z.string(),
    }, async (a) => {
      const { cid, tab } = this.containerFor(a, bridge);
      const file = stateFile(a.name);
      if (!fs.existsSync(file)) throw this.err('STATE_NOT_FOUND', 'No existe ese estado', 'Guárdalo antes con rastro_state_save');
      const st = JSON.parse(fs.readFileSync(file, 'utf8'));
      const ses = this.session(cid);
      let n = 0;
      for (const c of st.cookies || []) {
        const host = c.domain.replace(/^\./, '');
        if (!this.rastro.hostAllowed('http://' + host + '/')) continue;
        await ses.cookies.set({ url: `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`, name: c.name, value: c.value, domain: c.hostOnly ? undefined : c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate }).then(() => n++, () => {});
      }
      let storage = 0;
      if (st.storage?.items && tab?.url && new URL(tab.url).origin === st.storage.origin) {
        await bridge.exec(tab, `(() => { const d = ${JSON.stringify(st.storage.items)}; for (const k in d) localStorage.setItem(k, d[k]); return Object.keys(d).length; })()`).then((x) => (storage = x));
      }
      return { name: a.name, cookies: n, localStorageKeys: storage };
    });

    // --- inyecciones
    tool('rastro_inject_add', 'Rastro: inyecta un script que corre ANTES que los de la página en las pestañas grabadas, desde la siguiente navegación (sin reiniciar). Solo en sitios permitidos. Requiere grabación activa.', {
      source: z.string().describe('Código JavaScript'),
      name: z.string().optional(),
    }, async (a) => {
      if (!this.rastro.recording) throw this.err('NOT_RECORDING', 'Las inyecciones necesitan una grabación activa', 'Empieza con rastro_start');
      const id = 'i' + crypto.randomBytes(3).toString('hex');
      const sha = this.rastro.db.putBody(Buffer.from(a.source, 'utf8'), 'text/javascript');
      const inj = { id, name: a.name || id, source: a.source, sha, scriptIds: new Map() };
      this.injections.push(inj);
      this.rastro.db.run('INSERT INTO injections (captureId, id, sha, source) VALUES (?, ?, ?, ?)', this.recorder.capture.id, id, sha, inj.name);
      for (const entry of this.recorder.attached.values()) await this.installInjection(entry, inj).catch(() => {});
      return { id, appliesFrom: 'la siguiente navegación o recarga', tabs: this.recorder.attached.size };
    });

    tool('rastro_inject_list', 'Rastro: lista los scripts inyectados en la grabación actual.', {}, async () => ({
      injections: this.injections.map((i) => ({ id: i.id, name: i.name, sha256: i.sha, bytes: Buffer.byteLength(i.source) })),
    }));

    tool('rastro_inject_remove', 'Rastro: quita un script inyectado (deja de aplicarse desde la siguiente navegación).', { id: z.string() }, async ({ id }) => {
      const inj = this.injections.find((i) => i.id === id);
      if (!inj) throw this.err('INJECTION_NOT_FOUND', 'No existe esa inyección', 'Usa rastro_inject_list');
      for (const entry of this.recorder.attached.values()) {
        const sid = inj.scriptIds.get(entry.wc.id);
        if (sid) await entry.wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier: sid }).catch(() => {});
      }
      this.injections = this.injections.filter((i) => i !== inj);
      return { removed: id };
    });

    // --- intercepción
    const needIntercept = () => {
      if (!this.settings.rastroIntercept) throw this.err('INTERCEPT_DISABLED', 'El usuario desactivó la intercepción', 'Se activa en Ajustes → Agentes de IA → Rastro');
      if (!this.rastro.recording) throw this.err('NOT_RECORDING', 'La intercepción necesita una grabación activa', 'Empieza con rastro_start');
    };

    tool('rastro_hook_set', 'Rastro: crea una regla que PAUSA las peticiones (o respuestas) cuya URL coincide con el patrón (* comodín). Las pausadas se ven con rastro_hook_list y se continúan con rastro_hook_resume (pudiendo cambiar url, método, encabezados o cuerpo) o se descartan con rastro_hook_drop. A los 300 s continúan solas.', {
      pattern: z.string().describe('Patrón de URL, p. ej. *://127.0.0.1:*/api/*'),
      stage: z.enum(['request', 'response']).optional(),
      method: z.string().optional(),
    }, async (a) => {
      needIntercept();
      const id = 'h' + crypto.randomBytes(3).toString('hex');
      this.hooks.push({ id, pattern: a.pattern, re: globToRegExp(a.pattern), stage: a.stage || 'request', method: a.method ? a.method.toUpperCase() : null });
      await this.refreshFetch();
      return { id, pattern: a.pattern, stage: a.stage || 'request', note: 'Solo afecta a sitios permitidos' };
    });

    tool('rastro_hook_list', 'Rastro: reglas de intercepción, peticiones en pausa y registro de lo ocurrido.', {}, async () => ({
      hooks: this.hooks.map((h) => ({ id: h.id, pattern: h.pattern, stage: h.stage, method: h.method })),
      paused: this.pausedFor(null),
      log: this.log.slice(-50),
    }));

    tool('rastro_hook_remove', 'Rastro: quita una regla de intercepción (lo que ya esté en pausa sigue esperando).', { id: z.string() }, async ({ id }) => {
      const before = this.hooks.length;
      this.hooks = this.hooks.filter((h) => h.id !== id);
      if (before === this.hooks.length) throw this.err('HOOK_NOT_FOUND', 'No existe esa regla', 'Usa rastro_hook_list');
      await this.refreshFetch();
      return { removed: id };
    });

    tool('rastro_hook_resume', 'Rastro: continúa una petición en pausa, opcionalmente con cambios. En la etapa request: url, method, headers, body. En la etapa response: status, headers, body.', {
      id: z.string(),
      url: z.string().optional(),
      method: z.string().optional(),
      headers: z.array(z.object({ name: z.string(), value: z.string() })).optional().describe('Reemplaza todos los encabezados'),
      body: z.string().optional(),
      status: z.number().int().optional(),
    }, async ({ id, ...patch }) => {
      for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
      return this.resume(id, patch);
    });

    tool('rastro_hook_drop', 'Rastro: descarta una petición en pausa (la página recibe un error de red).', { id: z.string() }, async ({ id }) => this.drop(id));
  }
}

module.exports = { RastroControl, globToRegExp };
