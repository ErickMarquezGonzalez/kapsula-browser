'use strict';
// Herramientas MCP de control fino para agentes que trabajan en paralelo: limpiar (el «fuego»), contenedores
// propios con proxy, cookies, banners de cookies e inactividad de red. Se registran desde McpBridge.buildServer.
const { parseProxy } = require('./identity');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ banner de cookies
// Se ejecuta en cada marco (los avisos de consentimiento suelen ir en un iframe del proveedor). Busca primero los
// botones de los gestores conocidos y luego por texto, solo dentro de algo que parezca un aviso de cookies.
const CONSENT_JS = (action) => `(() => {
  const want = ${JSON.stringify(action)};
  const KNOWN = {
    accept: ['#onetrust-accept-btn-handler', '#accept-recommended-btn-handler', '.fc-cta-consent', '.fc-button.fc-cta-consent',
      '#didomi-notice-agree-button', '[data-testid="uc-accept-all-button"]', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
      '#CybotCookiebotDialogBodyButtonAccept', '.qc-cmp2-summary-buttons button[mode="primary"]', '#truste-consent-button',
      'button[data-cookiebanner="accept_button"]', '.cky-btn-accept', '#cookie_action_close_header', '.cc-allow', '.cc-accept-all',
      '[data-cookie-accept]', '#L2AGLb', 'button[aria-label="Accept all"]', 'button[aria-label="Aceptar todo"]',
      '.sp_choice_type_11', 'button[title="Accept all"]', 'button[title="Aceptar todo"]', '#sp-cc-accept', '.js-accept-cookies'],
    reject: ['#onetrust-reject-all-handler', '.fc-cta-do-not-consent', '#didomi-notice-disagree-button', '[data-testid="uc-deny-all-button"]',
      '#CybotCookiebotDialogBodyButtonDecline', '.qc-cmp2-summary-buttons button[mode="secondary"]', '.cky-btn-reject', '.cc-deny',
      '#W0wltc', 'button[aria-label="Reject all"]', 'button[aria-label="Rechazar todo"]', '.sp_choice_type_13', '#sp-cc-rejectall-link'],
  };
  const TEXT = {
    accept: /^(aceptar( todo| todas| todas las cookies| cookies| y cerrar| y continuar)?|acepto|accept( all| all cookies| cookies| & close| and close)?|allow( all| all cookies| cookies)?|agree( and close)?|i agree|i accept|ok(ay)?|got it|entendido|de acuerdo|estoy de acuerdo|consentir|permitir( todo| todas| cookies)?|tout accepter|accepter( et fermer)?|j'accepte|alle akzeptieren|akzeptieren|zustimmen|accetta( tutto| tutti)?|aceitar( tudo| todos)?|concordo)[\\s.!]*$/i,
    reject: /^(rechazar( todo| todas| cookies)?|no aceptar|denegar|solo (las )?necesarias|usar solo cookies necesarias|continuar sin aceptar|reject( all| all cookies| cookies)?|decline( all)?|deny( all)?|refuse( all)?|only necessary|necessary only|use necessary cookies only|continue without accepting|tout refuser|refuser|continuer sans accepter|alle ablehnen|ablehnen|nur notwendige|rifiuta( tutto| tutti)?|rejeitar( tudo)?)[\\s.!]*$/i,
  };
  const BOX = /cookie|consent|gdpr|privacy|privacidad|cmp|onetrust|didomi|usercentrics|cookiebot|qc-cmp|sp_message|truste|cky-|cc-window|banner|notice|aviso/i;
  const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 2 && r.height > 2 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  const roots = [];
  const walk = (root) => { roots.push(root); for (const el of root.querySelectorAll('*')) if (el.shadowRoot) walk(el.shadowRoot); };
  walk(document);
  const all = (sel) => roots.flatMap((r) => { try { return [...r.querySelectorAll(sel)]; } catch { return []; } });
  const label = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').replace(/\\s+/g, ' ').trim();
  const inBox = (el) => {
    for (let n = el, i = 0; n && i < 12; i++) {
      if (n.nodeType === 1) {
        const id = (n.id || '') + ' ' + (typeof n.className === 'string' ? n.className : '') + ' ' + (n.getAttribute('aria-label') || '') + ' ' + (n.getAttribute('aria-describedby') || '');
        if (BOX.test(id) || n.getAttribute('role') === 'dialog' || n.getAttribute('aria-modal') === 'true') return true;
        const pos = getComputedStyle(n).position;
        if ((pos === 'fixed' || pos === 'sticky') && /cookie|consent|privac/i.test(n.innerText || '')) return true;
      }
      n = n.parentNode || n.host;
    }
    return /cookie|consent|privac/i.test(location.href + ' ' + document.title);
  };
  const click = (el, how) => { el.scrollIntoView?.({ block: 'center' }); el.click(); return { clicked: true, how, text: label(el).slice(0, 80) }; };
  for (const sel of KNOWN[want]) for (const el of all(sel)) if (visible(el)) return click(el, 'gestor conocido: ' + sel);
  const cands = all('button, a, [role="button"], input[type="button"], input[type="submit"]').filter((el) => visible(el) && label(el).length <= 60);
  for (const el of cands) if (TEXT[want].test(label(el)) && inBox(el)) return click(el, 'texto');
  const other = want === 'accept' ? 'reject' : 'accept';
  const otherFound = cands.some((el) => TEXT[other].test(label(el)) && inBox(el)) || KNOWN[other].some((s) => all(s).some(visible));
  return { clicked: false, otherFound };
})()`;

// ------------------------------------------------------------------ inactividad de red
const IGNORED_TYPES = new Set(['WebSocket', 'EventSource']);

function netTracker(wc) {
  if (wc._kapsulaNet) return wc._kapsulaNet;
  const st = { inflight: new Map(), lastChange: Date.now() };
  const done = (id) => {
    if (st.inflight.delete(id)) st.lastChange = Date.now();
  };
  wc.debugger.on('message', (_e, method, p, sessionId) => {
    if (sessionId) return; // iframes de otro proceso: el marco principal manda
    if (method === 'Network.requestWillBeSent') {
      if (IGNORED_TYPES.has(p.type)) return;
      if (!st.inflight.has(p.requestId)) st.inflight.set(p.requestId, { url: p.request.url, at: Date.now() });
      st.lastChange = Date.now();
    } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') done(p.requestId);
    else if (method === 'Network.webSocketCreated') done(p.requestId);
  });
  wc._kapsulaNet = st;
  return st;
}

function register(bridge, { tool, text, json, tabId, z, waitLoad }) {
  const containerOf = (args) => {
    let cid;
    if (args.tab_id) cid = bridge.tab(args.tab_id).containerId || 'none';
    else cid = args.container || bridge.settings.mcpAgentContainerId;
    if (!bridge.allowedContainers().includes(cid)) throw new Error('Contenedor no permitido. Usa list_containers.');
    return cid;
  };
  const sessionOf = (cid) => bridge.sessions.get(cid === 'none' ? null : cid, false);
  const needCookies = () => {
    if (bridge.settings.mcpCookies === false) throw new Error('El usuario no permite que el agente lea o escriba cookies (Ajustes → Agentes de IA)');
  };
  const containerInfo = (c) => ({ id: c.id, name: c.name, temporary: !!c.temporary, createdByAgent: !!c.agent, proxy: c.proxy ? c.proxy.replace(/\/\/[^@/]*@/, '//***@') : null, ua: c.ua || null, lang: c.lang || null, tz: c.tz || null });

  // ---------------------------------------------------------------- limpiar
  tool('clear_storage', 'El botón de limpiar (fuego) como acción: scope "site" borra cookies y datos del sitio de la pestaña en su contenedor y la recarga; scope "container" borra TODO el contenedor de la pestaña (cookies, almacenamiento, caché, service workers) y recarga sus pestañas. Sustituye a cerrar sesión. En contenedores que no creó el agente, borrar el contenedor entero puede pedir aprobación del usuario.', {
    tab_id: tabId,
    scope: z.enum(['site', 'container']).optional(),
    then_url: z.string().optional().describe('Tras limpiar, navegar la pestaña aquí (si no, se recarga)'),
  }, async ({ tab_id, scope = 'site', then_url }) => {
    const t = bridge.tab(tab_id);
    const cid = t.containerId || 'none';
    const finish = async (what) => {
      if (then_url) bridge.tabs.load(t, require('./urls').toUrl(then_url, bridge.tabs.searchTemplate));
      await sleep(300);
      await waitLoad(t, 20000);
      return json({ cleared: what, container: cid, url: t.url });
    };
    if (scope === 'site') {
      const base = await bridge.cleaner.clearSite(t.id, false);
      if (!base) throw new Error('La pestaña no tiene un sitio que limpiar');
      return finish('site:' + base);
    }
    const run = async () => {
      await bridge.cleaner.wipeSession(sessionOf(cid));
      const same = bridge.tabs.tabs.filter((x) => !x.private && (x.containerId || 'none') === cid && x.url);
      for (const x of same) if (x !== t || !then_url) bridge.tabs.reload(x.id, true);
      return finish('container');
    };
    if (bridge.ownsContainer(cid) || bridge.store.container(cid)?.temporary) return run();
    return bridge.gate(t, 'clear', null, `Borrar todas las cookies y datos del contenedor «${bridge.containerName(cid)}»`, run);
  });

  // ---------------------------------------------------------------- contenedores propios
  tool('create_container', 'Crea un contenedor propio del agente (sesión aislada) con proxy, User-Agent, idioma y zona horaria opcionales. El agente puede usarlo, cambiarle el proxy (set_proxy) y borrarlo (delete_container). temporary=true se borra al cerrar su última pestaña.', {
    name: z.string().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    proxy: z.string().optional().describe('http://usuario:clave@host:puerto, https://…, socks5://host:puerto o pac+https://…/proxy.pac'),
    proxy_bypass: z.string().optional().describe('Hosts sin proxy, separados por comas'),
    ua: z.enum(['chrome-windows', 'edge-windows', 'chrome-mac', 'chrome-linux', 'chrome-android']).optional().describe('Navegador que dice ser'),
    lang: z.string().optional().describe('Idioma, p. ej. es-MX'),
    tz: z.string().optional().describe('Zona horaria IANA, p. ej. America/Mexico_City'),
    temporary: z.boolean().optional(),
  }, async (a) => {
    const c = bridge.createAgentContainer({ name: a.name, color: a.color, temporary: !!a.temporary, proxy: a.proxy, proxyBypass: a.proxy_bypass, ua: a.ua, lang: a.lang, tz: a.tz });
    return json({ created: containerInfo(c), hint: 'Abre pestañas en él con open_tab { container: id }' });
  });

  tool('set_proxy', 'Cambia (o quita, con proxy vacío) el proxy de un contenedor creado por el agente o del contenedor «Agente». Las pestañas abiertas de ese contenedor lo usan desde la siguiente petición.', {
    container: z.string(),
    proxy: z.string().describe('Vacío para quitarlo'),
    bypass: z.string().optional(),
  }, async ({ container, proxy, bypass }) => {
    if (!bridge.ownsContainer(container)) throw new Error('Solo puedes cambiar el proxy de contenedores que creaste tú (create_container) o del contenedor «Agente»');
    if (proxy && !parseProxy(proxy)) throw new Error('Proxy no válido. Ejemplos: http://usuario:clave@host:8080, socks5://host:1080, pac+https://ejemplo.com/proxy.pac');
    const c = bridge.store.updateContainer(container, { proxy: proxy || '', proxyBypass: bypass || '' });
    return json({ updated: containerInfo(c) });
  });

  tool('delete_container', 'Borra un contenedor creado por el agente: cierra sus pestañas y elimina todos sus datos.', { container: z.string() }, async ({ container }) => {
    const c = bridge.store.container(container);
    if (!c || !c.agent) throw new Error('Solo puedes borrar contenedores que creaste tú (create_container u open_tab con ephemeral)');
    await bridge.cleaner.deleteContainer(container);
    return json({ deleted: container });
  });

  // ---------------------------------------------------------------- cookies
  const cookieOut = (c) => ({ name: c.name, value: String(c.value).slice(0, 4096), domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, session: c.session, ...(c.expirationDate ? { expirationDate: Math.round(c.expirationDate) } : {}) });
  tool('get_cookies', 'Lee las cookies de un contenedor (también las httpOnly) sin navegar. Filtra por url, domain o name. Úsalo para copiar una sesión a otro contenedor con set_cookies.', {
    tab_id: tabId.optional(),
    container: z.string().optional(),
    url: z.string().optional(),
    domain: z.string().optional(),
    name: z.string().optional(),
  }, async (a) => {
    needCookies();
    const cid = containerOf(a);
    const filter = {};
    if (a.url) filter.url = a.url;
    if (a.domain) filter.domain = a.domain;
    if (a.name) filter.name = a.name;
    const list = await sessionOf(cid).cookies.get(filter);
    return json({ container: cid, count: list.length, cookies: list.slice(0, 500).map(cookieOut), ...(list.length > 500 ? { truncated: true } : {}) });
  });

  tool('set_cookies', 'Escribe (o borra, con remove) cookies en un contenedor sin navegar. Cada cookie necesita url o domain. Formato compatible con la salida de get_cookies.', {
    tab_id: tabId.optional(),
    container: z.string().optional(),
    cookies: z.array(z.object({
      url: z.string().optional(),
      domain: z.string().optional(),
      name: z.string(),
      value: z.string(),
      path: z.string().optional(),
      secure: z.boolean().optional(),
      httpOnly: z.boolean().optional(),
      sameSite: z.enum(['unspecified', 'no_restriction', 'lax', 'strict']).optional(),
      expirationDate: z.number().optional().describe('Segundos desde 1970; sin él es de sesión'),
    })).optional(),
    remove: z.array(z.object({ url: z.string().optional(), domain: z.string().optional(), name: z.string(), path: z.string().optional() })).optional(),
  }, async (a) => {
    needCookies();
    const cid = containerOf(a);
    const ses = sessionOf(cid);
    const urlOf = (c) => {
      if (c.url) return c.url;
      if (!c.domain) throw new Error(`La cookie «${c.name}» necesita url o domain`);
      return `${c.secure === false ? 'http' : 'https'}://${c.domain.replace(/^\./, '')}${c.path || '/'}`;
    };
    const out = { container: cid, set: 0, removed: 0, errors: [] };
    for (const c of a.cookies || []) {
      try {
        const d = { url: urlOf(c), name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, expirationDate: c.expirationDate };
        if (c.domain && c.domain.startsWith('.')) d.domain = c.domain;
        for (const k of Object.keys(d)) if (d[k] === undefined) delete d[k];
        await ses.cookies.set(d);
        out.set++;
      } catch (e) {
        out.errors.push(`${c.name}: ${e.message}`);
      }
    }
    for (const c of a.remove || []) {
      try {
        await ses.cookies.remove(urlOf(c), c.name);
        out.removed++;
      } catch (e) {
        out.errors.push(`${c.name}: ${e.message}`);
      }
    }
    await ses.cookies.flushStore().catch(() => {});
    return json(out);
  });

  // ---------------------------------------------------------------- banner de cookies
  tool('accept_cookies', 'Cierra el aviso de cookies de la página pulsando su botón: action "accept" (predeterminado) o "reject" (rechazar / solo necesarias). Reconoce los gestores más comunes (OneTrust, Didomi, Cookiebot, Usercentrics, Quantcast, Google…) y busca por texto en varios idiomas, también dentro de iframes.', {
    tab_id: tabId,
    action: z.enum(['accept', 'reject']).optional(),
  }, async ({ tab_id, action = 'accept' }) => {
    const t = bridge.tab(tab_id);
    const wc = await bridge.front(t);
    if (t.agentDialog) throw new Error(bridge.dialogText(t));
    const code = CONSENT_JS(action);
    let frames = [];
    try {
      frames = wc.mainFrame.framesInSubtree;
    } catch {
      frames = [wc.mainFrame];
    }
    let other = false;
    for (let round = 0; round < 2; round++) {
      for (const f of frames) {
        let r = null;
        try {
          r = await Promise.race([f.executeJavaScript(code), sleep(3000).then(() => null)]);
        } catch {
          r = null;
        }
        if (r?.clicked) {
          await sleep(600);
          return json({ clicked: true, action, button: r.text, how: r.how, frame: f === wc.mainFrame ? 'principal' : f.url });
        }
        if (r?.otherFound) other = true;
      }
      if (round === 0) await sleep(800); // los avisos suelen aparecer un instante después de cargar
      try {
        frames = wc.mainFrame.framesInSubtree;
      } catch {
        /* igual */
      }
    }
    return json({ clicked: false, action, reason: 'no_button', ...(other ? { hint: action === 'reject' ? 'Hay botón de aceptar pero no de rechazar: prueba action "accept" o busca «Configurar» con snapshot' : 'Solo se encontró un botón de rechazar: prueba action "reject"' } : { hint: 'No se encontró aviso de cookies (o es uno no reconocido: usa snapshot y click)' }) });
  });

  // ---------------------------------------------------------------- red
  tool('wait_network_idle', 'Espera a que la pestaña no tenga peticiones de red en curso durante idle_ms (WebSocket y EventSource no cuentan). No falla al agotarse el tiempo: devuelve {idle:false} con las peticiones pendientes.', {
    tab_id: tabId,
    idle_ms: z.number().int().min(100).max(10000).optional(),
    timeout_ms: z.number().int().min(100).max(120000).optional(),
    ignore_long_ms: z.number().int().min(1000).max(120000).optional().describe('No esperar peticiones abiertas más de esto (long polling); predeterminado 15000'),
  }, async ({ tab_id, idle_ms = 500, timeout_ms = 15000, ignore_long_ms = 15000 }) => {
    const t = bridge.tab(tab_id);
    const wc = await bridge.front(t);
    const st = netTracker(wc);
    await bridge.send(t, 'Network.enable', {}).catch(() => {});
    const t0 = Date.now();
    const pending = () => [...st.inflight.values()].filter((r) => Date.now() - r.at < ignore_long_ms);
    let quietSince = pending().length ? 0 : Date.now();
    for (;;) {
      const p = pending();
      if (t.agentDialog) return json({ idle: false, reason: 'dialog', waitedMs: Date.now() - t0, dialog: { type: t.agentDialog.type, message: t.agentDialog.message } });
      if (p.length || wc.isLoading()) quietSince = 0;
      else if (!quietSince) quietSince = Date.now();
      if (quietSince && Date.now() - quietSince >= idle_ms) return json({ idle: true, waitedMs: Date.now() - t0, url: t.url });
      if (Date.now() - t0 >= timeout_ms) return json({ idle: false, reason: 'timeout', waitedMs: Date.now() - t0, pending: p.slice(0, 20).map((r) => ({ url: r.url.slice(0, 200), openMs: Date.now() - r.at })) });
      await sleep(100);
    }
  });
}

module.exports = { register, CONSENT_JS };
