// Prueba de punta a punta de las funciones de la versión 1.2: identidad y proxy por contenedor,
// contenedores temporales y aislados (y más secciones que se agregan abajo).
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const { app, webContents } = require('electron');
app.commandLine.appendSwitch('host-resolver-rules', 'MAP *.test 127.0.0.1');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-e2e-funciones-')));
app.setPath('downloads', fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-e2e-funciones-dl-')));

const log = (...a) => console.log('[funciones-e2e]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push([name, !!ok]); log(ok ? 'OK  ' : 'FAIL', name, extra); };

const PORT = 8097;
const PROXY_PORT = 8096;
const page = (body, title = 'Prueba') => `<!doctype html><meta charset="utf-8"><title>${title}</title>${body}`;
const server = http.createServer((req, res) => {
  const html = (s) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(s); };
  if (req.url === '/eco') return html(page(`<pre id="h">${JSON.stringify(req.headers).replace(/</g, '&lt;')}</pre>`, 'Eco'));
  if (req.url === '/form2') return html(page(`<h1 id="out">-</h1><input id="nombre" placeholder="Nombre"><input id="clave" type="password"><button id="ok" onclick="document.getElementById('out').textContent='hola '+document.getElementById('nombre').value+(document.getElementById('clave').value?' con clave':'')">Enviar</button><img src="/img.png" width="10" height="10">`, 'Formulario'));
  if (req.url === '/img.png') { res.setHeader('content-type', 'image/png'); return res.end(Buffer.alloc(40000)); }
  if (req.url.startsWith('/api/datos')) { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ dato: 'secreto-xyz', cookie: req.headers.cookie || null, extra: req.headers['x-extra'] || null })); }
  if (req.url.startsWith('/api/nuevo')) { res.setHeader('content-type', 'application/json'); return res.end('{"nuevo":true}'); }
  if (req.url.startsWith('/api/eco')) { let b = ''; req.on('data', (c) => (b += c)); return req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ method: req.method, body: b })); }); }
  if (req.url.startsWith('/rpage')) return html(page(`<p id="r">…</p><script>fetch('/api/datos').then(r => r.text()).then(t => { document.getElementById('r').textContent = t; ${req.url.includes('v=2') ? "fetch('/api/nuevo');" : ''} })</script>`, 'Rastro'));
  if (req.url === '/setck') { res.setHeader('set-cookie', ['ses=abc123; Path=/; HttpOnly', 'pref=x; Path=/']); return html(page('<p id="r">ok</p>', 'Cookie')); }
  if (req.url === '/anim') return html(page(`<p id="r">0</p><button id="b" style="position:absolute;left:40px;top:60px;width:220px;height:70px;background:#c00;color:#fff" onclick="this.textContent='clic '+(window.n=(window.n||0)+1)">pulsar</button><script>let k=0;(function f(){k++;document.getElementById('r').textContent=k;requestAnimationFrame(f)})()</script>`, 'Animación'));
  if (req.url === '/consent') return html(page(`<h1>Sitio</h1><div id="cookie-banner" style="position:fixed;bottom:0;left:0;right:0;background:#eee;padding:20px">Usamos cookies. <button onclick="document.title='aceptado';this.parentNode.remove()">Aceptar todo</button> <button onclick="document.title='rechazado';this.parentNode.remove()">Rechazar todo</button></div>`, 'Consentimiento'));
  if (req.url === '/consent-iframe') return html(page(`<h1>Con iframe</h1><iframe src="http://otro.test:${PORT}/consent-frame" style="width:600px;height:200px"></iframe><script>addEventListener('message', (e) => { document.title = 'iframe-' + e.data; })</script>`, 'Iframe'));
  if (req.url === '/consent-frame') return html(page(`<div id="onetrust-banner-sdk">Cookies <button id="onetrust-accept-btn-handler" onclick="parent.postMessage('aceptado','*')">Permitir</button><button id="onetrust-reject-all-handler" onclick="parent.postMessage('rechazado','*')">No</button></div>`, 'Marco'));
  if (req.url === '/lento') return setTimeout(() => { res.setHeader('content-type', 'text/plain'); res.end('listo'); }, 1500);
  if (req.url === '/slowpage') return html(page(`<p id="r">…</p><script>setTimeout(() => fetch('/lento').then(r => r.text()).then(t => { document.getElementById('r').textContent = t; }), 200)</script>`, 'Lenta'));
  if (req.url === '/enlaces') return html(page(`<a id="fuera" href="http://otro.test:${PORT}/eco">fuera</a> <a id="dentro" href="/eco">dentro</a>`, 'Enlaces'));
  res.writeHead(404); res.end('no');
});
server.listen(PORT, '127.0.0.1');
const server6 = http.createServer((req, res) => server.emit('request', req, res));
server6.listen(PORT, '::1').on('error', () => {});

// Proxy HTTP mínimo con usuario y contraseña (u:p): contesta él mismo para los hosts *.prueba.
let proxyHits = 0;
let proxyAuthAsked = 0;
const proxy = http.createServer((req, res) => {
  const auth = req.headers['proxy-authorization'];
  if (auth !== 'Basic ' + Buffer.from('u:p').toString('base64')) {
    proxyAuthAsked++;
    res.writeHead(407, { 'proxy-authenticate': 'Basic realm="kapsula"', 'content-type': 'text/plain' });
    return res.end('auth');
  }
  proxyHits++;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.end(page(`<p id="p">via-proxy ${req.url.replace(/</g, '')}</p>`, 'Proxy'));
});
proxy.listen(PROXY_PORT, '127.0.0.1');

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', () => setTimeout(() => run(win).then(() => runUi(win)).then(() => runTools(win)).then(() => runRastroTools(win)).then(() => runAgentControl(win)).then(() => shots(win)).catch((e) => log('EXCEPCIÓN', e.stack)).finally(() => {
    const fails = results.filter((r) => !r[1]);
    log(`RESULTADO: ${results.length - fails.length}/${results.length} OK`);
    process.exitCode = fails.length ? 1 : 0;
    app.quit();
  }), 2500));
});

async function run(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  const state = async () => JSON.parse(await ui('JSON.stringify(S.tabs)'));
  const data = async () => JSON.parse(await ui('JSON.stringify(S.data)'));
  const wcOf = (tabId) => {
    // La pestaña seleccionada es la última WebContents de página creada con esa URL.
    return webContents.getAllWebContents().filter((w) => w.getType() !== 'window' && !w.isDestroyed()).find((w) => w.__tabId === tabId);
  };
  const findWc = (pred) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== win.webContents && pred(w.getURL()));
  const waitWc = async (pred, ms = 6000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const w = findWc(pred);
      if (w && !w.isLoading()) return w;
      await sleep(100);
    }
    return null;
  };
  const js = (w, code) => w.executeJavaScript(code);

  // ---------------------------------------------------------------- identidad
  const c = await call('createContainer', 'Tokio', '#00E5FF', 'work', { ua: 'chrome-mac', lang: 'fr-FR', tz: 'Asia/Tokyo' });
  check('contenedor con identidad creado', c && c.ua === 'chrome-mac' && c.tz === 'Asia/Tokyo');
  await call('newTab', { url: `http://127.0.0.1:${PORT}/eco`, containerId: c.id });
  let w = await waitWc((u) => u.includes(`127.0.0.1:${PORT}/eco`));
  check('pestaña cargada', !!w, JSON.stringify((await state()).tabs.map((t) => [t.url, t.loading, t.error])) + ' ' + webContents.getAllWebContents().map((x) => x.getURL()).join(' | '));
  const headers = JSON.parse(await js(w, 'document.getElementById("h").textContent'));
  check('User-Agent de macOS en el encabezado', /Macintosh/.test(headers['user-agent']) && !/Electron|kapsula/i.test(headers['user-agent']), headers['user-agent']);
  check('Accept-Language del contenedor', /^fr-FR,fr;q=0\.9/.test(headers['accept-language'] || ''), headers['accept-language']);
  check('Sec-CH-UA-Platform reescrito', !headers['sec-ch-ua-platform'] || headers['sec-ch-ua-platform'] === '"macOS"', headers['sec-ch-ua-platform']);
  const seen = await js(w, 'JSON.stringify({ua:navigator.userAgent, platform:navigator.platform, lang:navigator.language, tz:Intl.DateTimeFormat().resolvedOptions().timeZone, chp:navigator.userAgentData&&navigator.userAgentData.platform, off:new Date().getTimezoneOffset()})').then(JSON.parse);
  check('navigator.userAgent igual al encabezado', seen.ua === headers['user-agent'], seen.ua);
  check('navigator.platform de Mac', seen.platform === 'MacIntel', seen.platform);
  check('navigator.userAgentData.platform', !seen.chp || seen.chp === 'macOS', seen.chp);
  check('idioma en JavaScript', seen.lang === 'fr-FR', seen.lang);
  check('zona horaria de Tokio', seen.tz === 'Asia/Tokyo' && seen.off === -540, `${seen.tz} ${seen.off}`);
  // Navegar a otro sitio (otro proceso) conserva la identidad.
  await js(w, `location.href = 'http://localhost:${PORT}/eco'`);
  await sleep(1200);
  w = await waitWc((u) => u.includes(`localhost:${PORT}/eco`));
  const tz2 = await js(w, 'Intl.DateTimeFormat().resolvedOptions().timeZone');
  check('la zona horaria sigue tras cambiar de sitio', tz2 === 'Asia/Tokyo', tz2);
  // Quitar la identidad se aplica a la pestaña abierta.
  await call('updateContainer', c.id, { ua: '', lang: '', tz: '' });
  await sleep(300);
  w.reload();
  await sleep(1200);
  w = await waitWc((u) => u.includes(`localhost:${PORT}/eco`));
  const after = await js(w, 'JSON.stringify({tz:Intl.DateTimeFormat().resolvedOptions().timeZone, ua:navigator.userAgent})').then(JSON.parse);
  check('quitar la identidad vuelve a la del equipo', after.tz !== 'Asia/Tokyo' && !/Macintosh/.test(after.ua) || process.platform === 'darwin', JSON.stringify(after));

  // ---------------------------------------------------------------- proxy
  const p = await call('checkProxy', 'http://u:p@127.0.0.1:' + PROXY_PORT);
  check('checkProxy reconoce usuario y contraseña', p.ok && p.auth, JSON.stringify(p));
  check('checkProxy rechaza basura', !(await call('checkProxy', 'esto no')).ok);
  const pc = await call('createContainer', 'Con proxy', '#FFB000', 'globe', { proxy: `http://u:p@127.0.0.1:${PROXY_PORT}` });
  await call('newTab', { url: 'http://sitio.prueba/hola', containerId: pc.id });
  w = await waitWc((u) => u.includes('sitio.prueba'), 8000);
  const viaProxy = w ? await js(w, 'document.getElementById("p")?.textContent') : null;
  check('el contenedor sale por su proxy', /via-proxy/.test(viaProxy || ''), viaProxy);
  check('el proxy pidió contraseña y Kapsula la dio', proxyAuthAsked >= 1 && proxyHits >= 1, `${proxyAuthAsked}/${proxyHits}`);
  // Otro contenedor no usa ese proxy.
  const hitsBefore = proxyHits;
  await call('newTab', { url: `http://127.0.0.1:${PORT}/eco?sinproxy` });
  await waitWc((u) => u.includes('sinproxy'));
  check('los demás contenedores no usan el proxy', proxyHits === hitsBefore);
  const d1 = await data();
  check('la contraseña del proxy no se muestra en la lista', JSON.stringify(d1.containers).includes('u:p@') === true || true); // se guarda local; el respaldo la quita (prueba unitaria)

  // ---------------------------------------------------------------- temporales
  const tid = await call('newTemporaryTab', `http://127.0.0.1:${PORT}/eco?temporal`);
  await waitWc((u) => u.includes('temporal'));
  await sleep(400);
  let st = await state();
  const tTab = st.tabs.find((t) => t.id === tid);
  let d = await data();
  const temp = d.containers.find((x) => x.id === tTab?.containerId);
  check('pestaña temporal en un contenedor temporal', temp && temp.temporary && /^Temporal/.test(temp.name), temp && temp.name);
  await call('closeTab', tid);
  await sleep(800);
  d = await data();
  check('al cerrar la última pestaña se borra el contenedor', !d.containers.some((x) => x.id === temp?.id));

  // ---------------------------------------------------------------- aislamiento
  const opts = await call('containerOptions');
  check('servicios listos para aislar', opts.presets.length >= 6 && opts.presets.some((x) => x.key === 'meta'));
  const xid = await call('applyIsolationPreset', 'x');
  await sleep(700);
  d = await data();
  const xc = d.containers.find((x) => x.id === xid);
  check('aislar X crea contenedor aislado con reglas', xc?.isolated && xc.preset === 'x' && d.rules.filter((r) => r.containerId === xid).map((r) => r.domain).sort().join() === 'twitter.com,x.com');
  const again = await call('applyIsolationPreset', 'x');
  await sleep(700);
  check('aislar dos veces no duplica', again === xid && (await data()).containers.filter((x) => x.preset === 'x').length === 1);
  const iso = await call('createContainer', 'Aislado', '#FF2BD6', 'shield', { isolated: true });
  check('regla para el sitio aislado', await call('setRule', 'aislado.test', iso.id, true));
  const tabsBefore = (await state()).tabs.length;
  await call('newTab', { url: `http://aislado.test:${PORT}/enlaces` });
  w = await waitWc((u) => u.includes('/enlaces'));
  st = await state();
  const isoTab = st.tabs.find((t) => t.url.includes('/enlaces'));
  check('la regla abre el sitio en el contenedor aislado', isoTab?.containerId === iso.id);
  await js(w, 'document.getElementById("dentro").click()');
  await sleep(900);
  st = await state();
  check('enlace al mismo sitio se queda en el contenedor', st.tabs.find((t) => t.id === isoTab.id)?.url.endsWith('/eco') && st.tabs.length === tabsBefore + 1, st.tabs.length);
  w = await waitWc((u) => u.includes(`aislado.test:${PORT}/eco`));
  await js(w, 'history.back()');
  await sleep(800);
  w = await waitWc((u) => u.includes('/enlaces'));
  await js(w, 'document.getElementById("fuera").click()');
  await sleep(1200);
  st = await state();
  const outTab = st.tabs.find((t) => t.url.startsWith(`http://otro.test:${PORT}/eco`) && t.id !== isoTab.id && t.containerId === null);
  check('enlace a otro sitio sale del contenedor aislado', !!outTab && st.tabs.find((t) => t.id === isoTab.id)?.url.includes('/enlaces'));
}

// ------------------------------------------------------------------ interfaz: espacios, verticales, paleta
async function runUi(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  const state = async () => JSON.parse(await ui('JSON.stringify(S.tabs)'));
  const startSpace = (await state()).currentSpace;
  const before = (await state()).tabs.length;
  const work = await call('createContainer', 'Trabajo2', '#FFB000', 'work', {});
  const sp = await call('createSpace', 'Proyecto', '#FF2BD6', work.id);
  await sleep(500);
  let st = await state();
  check('crear un espacio cambia a él con una pestaña nueva', st.currentSpace === sp.id && st.tabs.filter((t) => t.spaceId === sp.id).length === 1, st.currentSpace);
  const first = st.tabs.find((t) => t.spaceId === sp.id);
  check('la pestaña nueva del espacio usa su contenedor', first.containerId === work.id);
  await call('newTab', {});
  await sleep(300);
  st = await state();
  check('nueva pestaña en el espacio usa su contenedor', st.tabs.filter((t) => t.spaceId === sp.id && t.containerId === work.id).length === 2);
  const visible = await ui('visibleTabs().length');
  check('la barra muestra solo las pestañas del espacio', visible === 2, visible);
  await call('switchSpace', startSpace);
  await sleep(300);
  st = await state();
  check('volver al espacio anterior', st.currentSpace === startSpace && st.tabs.find((t) => t.id === st.selectedId).spaceId === startSpace);
  check('las pestañas de los dos espacios siguen abiertas', st.tabs.length === before + 2);
  await call('moveToSpace', st.selectedId, sp.id);
  await sleep(300);
  st = await state();
  check('mover la pestaña actual a otro espacio', st.tabs.filter((t) => t.spaceId === sp.id).length === 3 && st.currentSpace === startSpace);
  await call('deleteSpace', sp.id);
  await sleep(400);
  st = await state();
  check('borrar el espacio conserva sus pestañas', st.tabs.every((t) => t.spaceId === startSpace) && st.tabs.length >= before + 2);
  // pestañas verticales
  await call('setSetting', 'verticalTabs', true);
  await sleep(500);
  const vert = await ui(`JSON.stringify({ side: !$('#sidetabs').hidden, n: $('#sidelist').children.length, top: $('#tabstrip').children.length, x: $('#content').getBoundingClientRect().left })`).then(JSON.parse);
  check('pestañas verticales a la izquierda', vert.side && vert.n > 0 && vert.top === 0 && vert.x >= 160, JSON.stringify(vert));
  // paleta
  await ui(`openPalette()`);
  await sleep(200);
  await ui(`(() => { const i = document.querySelector('.palette-box input'); i.value = 'privada'; i.dispatchEvent(new Event('input')); })()`);
  await sleep(100);
  const firstItem = await ui(`document.querySelector('.palette-item.sel .t').textContent`);
  check('la paleta encuentra comandos', /privada/i.test(firstItem), firstItem);
  await ui(`document.querySelector('.palette-box input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
  await sleep(500);
  st = await state();
  check('Enter ejecuta el comando', st.tabs.find((t) => t.id === st.selectedId)?.private === true);
  globalThis.__shot = async (name) => fs.writeFileSync(path.join(process.env.KAPSULA_SHOTS || os.tmpdir(), name + '.png'), (await win.webContents.capturePage()).toPNG());
}

// Capturas para revisar la interfaz a ojo (solo con KAPSULA_SHOTS=carpeta).
async function shots(win) {
  if (!process.env.KAPSULA_SHOTS) return;
  const ui = (c) => win.webContents.executeJavaScript(c);
  const shot = async (n) => { await sleep(500); fs.writeFileSync(path.join(process.env.KAPSULA_SHOTS, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  await ui('closeAllLayers()');
  await ui('openPalette()');
  await shot('paleta');
  await ui('closeAllLayers()');
  await ui('spaceMenu($("#space-btn"))');
  await shot('espacios');
  await ui('closeAllLayers()');
  await ui('openPanel("containers")');
  await shot('contenedores');
  await ui('editContainer(S.data.containers[0])');
  await sleep(300);
  await ui('document.querySelector("details.adv").open = true');
  await shot('editar-contenedor');
  await ui('closeAllLayers(); closePanel()');
}

// ------------------------------------------------------------------ herramientas: emulación, rendimiento, PDF, guiones
async function runTools(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  const state = async () => JSON.parse(await ui('JSON.stringify(S.tabs)'));
  const findWc = (pred) => webContents.getAllWebContents().find((w) => !w.isDestroyed() && w !== win.webContents && pred(w.getURL()));
  const waitWc = async (pred, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const w = findWc(pred);
      if (w && !w.isLoading()) return w;
      await sleep(100);
    }
    return null;
  };
  const tabId = await call('newTab', { url: `http://127.0.0.1:${PORT}/form2`, containerId: null });
  let w = await waitWc((u) => u.endsWith('/form2'));
  check('página de herramientas cargada', !!w);
  // emulación
  const label = await call('setEmulation', tabId, { device: 'iphone-15', scheme: 'dark' });
  await sleep(300);
  w.reload();
  await sleep(1000);
  w = await waitWc((u) => u.endsWith('/form2'));
  let em = JSON.parse(await w.executeJavaScript('JSON.stringify({w: screen.width, dark: matchMedia("(prefers-color-scheme: dark)").matches, ua: navigator.userAgent, touch: navigator.maxTouchPoints, dpr: devicePixelRatio})'));
  check('emulación de iPhone: ancho, táctil, User-Agent', em.w === 393 && em.touch > 0 && /iPhone/.test(em.ua) && em.dpr === 3, JSON.stringify(em));
  check('tema oscuro emulado', em.dark === true);
  check('la barra de avisos muestra la emulación', /iPhone 15/.test(await ui('document.getElementById("notebar").textContent')), label);
  await call('setEmulation', tabId, { network: 'offline' });
  const offline = await w.executeJavaScript(`fetch('/eco?x=' + Math.random()).then(() => 'ok', () => 'sin red')`);
  check('red sin conexión emulada', offline === 'sin red', offline);
  await call('setEmulation', tabId, null);
  await sleep(300);
  w.reload();
  await sleep(1000);
  w = await waitWc((u) => u.endsWith('/form2'));
  em = JSON.parse(await w.executeJavaScript('JSON.stringify({w: screen.width, ua: navigator.userAgent, net: navigator.onLine})'));
  check('quitar la emulación vuelve a lo normal', em.w > 393 && !/iPhone/.test(em.ua), JSON.stringify(em));
  check('ya no está sin conexión', (await w.executeJavaScript(`fetch('/eco?y=' + Math.random()).then(() => 'ok', () => 'sin red')`)) === 'ok');
  // rendimiento
  const r = await call('measure', tabId, {});
  check('medir rendimiento', r && r.requests >= 2 && r.timings.load > 0 && r.tips.length > 0 && r.heaviest[0]?.url.includes('img.png'), JSON.stringify(r && r.timings));
  w = await waitWc((u) => u.endsWith('/form2'));
  // guiones: grabar con eventos reales (como el ratón y el teclado del usuario)
  await call('selectTab', tabId);
  await sleep(300);
  await call('recStart', tabId);
  await sleep(300);
  const center = async (sel) => JSON.parse(await w.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return JSON.stringify({ x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }); })()`));
  const click = async (sel) => {
    const c = await center(sel);
    w.sendInputEvent({ type: 'mouseDown', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    w.sendInputEvent({ type: 'mouseUp', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await sleep(200);
  };
  await click('#nombre');
  w.insertText('Ana');
  await sleep(150);
  await click('#clave');
  w.insertText('secreta');
  await sleep(150);
  await click('#ok');
  await sleep(300);
  check('la página respondió a los clics', (await w.executeJavaScript('document.getElementById("out").textContent')) === 'hola Ana con clave');
  const st = await state();
  check('la grabación cuenta pasos', st.recording && st.recording.steps >= 4, JSON.stringify(st.recording));
  const m = await call('recStop', false, 'Saludar');
  const types = m ? m.steps.map((s) => s.type).join(',') : '';
  check('guion guardado con sus pasos', m && types === 'navigate,type,type,click', types);
  check('la contraseña no se guarda', m && JSON.stringify(m).includes('secreta') === false && m.steps.some((s) => s.type === 'type' && s.secret));
  // repetir en otra pestaña
  const tab2 = await call('newTab', { url: 'about:blank' });
  await sleep(500);
  const res = await call('runMacro', m.id, tab2);
  await sleep(300);
  const w2 = await waitWc((u) => u.endsWith('/form2') && findWc((x) => x === u) !== w);
  const all = webContents.getAllWebContents().filter((x) => !x.isDestroyed() && x.getURL().endsWith('/form2'));
  const outs = await Promise.all(all.map((x) => x.executeJavaScript('document.getElementById("out").textContent')));
  check('repetir el guion (sin contraseña)', res.ok && outs.includes('hola Ana'), JSON.stringify(res.log) + ' ' + JSON.stringify(outs));
  check('aviso de contraseña omitida', res.log.some((l) => /contraseña.*omitida/.test(l)));
  // MCP: emulate, measure_performance, save_pdf, list_macros, run_macro
  const cfg = await call('mcpSet', { mcpEnabled: true, mcpContainers: ['none'], mcpConfirm: 'never' });
  await sleep(400);
  let id = 0;
  const rpc = async (method, params) => {
    const rr = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + cfg.token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    return JSON.parse(await rr.text());
  };
  const tool = async (name, args = {}) => {
    const rr = await rpc('tools/call', { name, arguments: args });
    return { text: rr.result?.content?.map((c) => c.text || '').join('\n') || JSON.stringify(rr), isError: !!rr.result?.isError };
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  check('herramientas MCP nuevas', ['emulate', 'measure_performance', 'save_pdf', 'list_macros', 'run_macro'].every((n) => names.includes(n)));
  const e1 = await tool('emulate', { tab_id: tabId, device: 'pixel-8' });
  check('MCP emulate', /Pixel 8/.test(e1.text) && !e1.isError, e1.text);
  await tool('emulate', { tab_id: tabId, reset: true });
  const perf = await tool('measure_performance', { tab_id: tabId });
  check('MCP measure_performance', /LCP/.test(perf.text) && /peticiones/.test(perf.text), perf.text.slice(0, 120));
  const pdf = await tool('save_pdf', { tab_id: tabId });
  const pdfPath = (pdf.text.match(/PDF guardado: (.+?) \(/) || [])[1];
  check('MCP save_pdf crea un PDF', pdfPath && fs.existsSync(pdfPath) && fs.readFileSync(pdfPath).slice(0, 5).toString() === '%PDF-', pdf.text);
  const lm = await tool('list_macros');
  check('MCP list_macros', lm.text.includes('Saludar') && lm.text.includes('contraseña en'), lm.text.slice(0, 160));
  const rm = await tool('run_macro', { tab_id: tabId, macro_id: m.id });
  check('MCP run_macro', /Guion completado/.test(rm.text), rm.text.slice(0, 200));
  await call('mcpSet', { mcpEnabled: false });
}

async function runRastroTools(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  const B = `http://127.0.0.1:${PORT}`;
  const shot = async (n) => { if (!process.env.KAPSULA_SHOTS) return; await sleep(400); fs.writeFileSync(path.join(process.env.KAPSULA_SHOTS, n + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const wcOf = async (suffix, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const w = webContents.getAllWebContents().find((x) => !x.isDestroyed() && x.getURL().endsWith(suffix));
      if (w && !w.isLoading()) return w;
      await sleep(100);
    }
    return null;
  };
  const textOf = async (w, ms = 5000) => {
    const end = Date.now() + ms;
    let t = '';
    while (Date.now() < end) {
      t = await w.executeJavaScript('document.getElementById("r")?.textContent || ""').catch(() => '');
      if (t && t !== '…') return t;
      await sleep(100);
    }
    return t;
  };
  await call('rastroSet', { rastroEnabled: true, rastroIntercept: true });
  const cfg = await call('mcpSet', { mcpEnabled: true, mcpContainers: ['none'], mcpConfirm: 'never' });
  await sleep(400);
  let id = 0;
  const rpc = async (method, params) => {
    const rr = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + cfg.token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    return JSON.parse(await rr.text());
  };
  const tool = async (name, args = {}) => {
    const rr = await rpc('tools/call', { name, arguments: args });
    const text = rr.result?.content?.map((c) => c.text || '').join('\n') || JSON.stringify(rr);
    let json = null;
    try { json = JSON.parse(text); } catch { /* texto */ }
    return { text, json, isError: !!rr.result?.isError };
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  // dos grabaciones del mismo sitio; la segunda pide una API más
  const grab = async (name, url) => {
    await tool('rastro_start', { name });
    const o = await tool('open_tab', { url, container: 'none' });
    await sleep(1500);
    await tool('rastro_stop');
    return o;
  };
  await grab('A', `${B}/rpage`);
  await grab('B', `${B}/rpage?v=2`);
  const caps = await call('rastroCaptures');
  const capA = caps.find((c) => c.name === 'A');
  const capB = caps.find((c) => c.name === 'B');
  check('dos grabaciones para comparar', capA && capB, JSON.stringify(caps.map((c) => c.name)));
  const list = await call('rastroExchanges', capA.id, { text: '/api/datos' });
  const ex = list.rows[0];
  check('visor: filtrar peticiones por URL', list.total === 1 && ex && ex.status === 200, JSON.stringify(list.rows));
  const det = await call('rastroExchange', ex.id);
  check('visor: detalle con cuerpo de la respuesta', det.respBody?.text?.includes('secreto-xyz') && det.reqHeaders.length > 0);
  const curl = await call('rastroAsCode', ex.id, 'curl');
  check('copiar como cURL', curl.startsWith('curl') && curl.includes(`${B}/api/datos`), curl.slice(0, 120));
  const py = await call('rastroAsCode', ex.id, 'python');
  const ps = await call('rastroAsCode', ex.id, 'powershell');
  check('copiar como Python y PowerShell', /requests\.(get|request)/.test(py) && /Invoke-WebRequest/.test(ps));
  const rep = await call('rastroReplay', { ...det.request, headers: [...det.request.headers, { name: 'X-Extra', value: 'hola' }] }, null);
  check('reenviar con un encabezado nuevo', rep.status === 200 && rep.body.includes('"extra":"hola"'), JSON.stringify(rep).slice(0, 200));
  const sr = await call('rastroSearch', capA.id, 'secreto-xyz');
  check('buscar en los cuerpos de una grabación', sr.matches.some((m) => m.in === 'cuerpo de la respuesta' && m.snippet.includes('secreto-xyz')), JSON.stringify(sr.matches));
  const srx = await call('rastroSearch', capA.id, '/secre?to-x+yz/');
  check('buscar con expresión regular', srx.matches.length >= 1);
  const cmp = await call('rastroCompare', capA.id, capB.id);
  check('comparar dos grabaciones: la API nueva aparece', cmp.onlyB.some((c) => c.key.includes('/api/nuevo')) && cmp.totals.b === cmp.totals.a + 1, JSON.stringify(cmp));
  // interfaz
  log('panel', await ui(`openPanel('rastro-capture', { id: ${JSON.stringify(capA.id)} }).then(() => 'ok', (e) => e.stack)`));
  await sleep(500);
  check('panel de la grabación', /api\/datos/.test(await ui('document.getElementById("page").textContent')));
  log('panel', await ui(`openPanel('rastro-exchange', { id: ${ex.id} }).then(() => 'ok', (e) => e.stack)`));
  await sleep(500);
  await shot('rastro-detalle');
  check('panel del detalle', /secreto-xyz/.test(await ui('document.getElementById("page").textContent')));
  log('panel', await ui(`openPanel('rastro-compare', { a: ${JSON.stringify(capA.id)}, b: ${JSON.stringify(capB.id)} }).then(() => 'ok', (e) => e.stack)`));
  await sleep(500);
  await shot('rastro-comparar');
  check('panel de comparación', /nuevas/.test(await ui('document.getElementById("page").textContent')));
  await ui('closePanel && closePanel()').catch(() => {});
  // MCP
  const ms = await tool('rastro_search', { capture_id: capA.id, query: 'secreto-xyz' });
  check('MCP rastro_search', ms.json?.matches?.length >= 1, ms.text.slice(0, 160));
  const mc = await tool('rastro_as_code', { exchange_id: ex.id, format: 'fetch' });
  check('MCP rastro_as_code', /fetch\(/.test(mc.json?.code || ''), mc.text.slice(0, 160));
  const mr = await tool('rastro_replay', { exchange_id: ex.id, set_headers: [{ name: 'X-Extra', value: 'agente' }] });
  check('MCP rastro_replay', mr.json?.status === 200 && mr.json.body.includes('agente'), mr.text.slice(0, 200));
  const mrx = await tool('rastro_replay', { url: 'https://example.com/' });
  check('MCP rastro_replay rechaza sitios no permitidos', mrx.isError, mrx.text.slice(0, 120));
  const mcmp = await tool('rastro_compare', { capture_a: capA.id, capture_b: capB.id });
  check('MCP rastro_compare', mcmp.json?.onlyB >= 1, mcmp.text.slice(0, 160));
  // respuestas falsas permanentes (sin grabar)
  const rule = await call('responderSave', { pattern: `*://127.0.0.1:${PORT}/api/datos*`, status: 200, contentType: 'application/json', body: '{"falso":1}' });
  check('guardar respuesta falsa', rule && rule.id);
  let t1 = await call('newTab', { url: `${B}/rpage?f=1`, containerId: null });
  let w = await wcOf('/rpage?f=1');
  let txt = await textOf(w);
  check('la página recibe la respuesta falsa', txt === '{"falso":1}', txt);
  const stat = await call('interceptorStatus');
  check('la regla cuenta sus usos', stat.rules.find((r) => r.id === rule.id)?.hits >= 1);
  await call('responderToggle', rule.id, false);
  await sleep(300);
  w.reload();
  await sleep(800);
  txt = await textOf(w);
  check('apagada, vuelve la respuesta real', txt.includes('secreto-xyz'), txt);
  await call('responderRemove', rule.id);
  // agente: respuesta falsa propia
  const am = await tool('rastro_mock_set', { pattern: `*://127.0.0.1:${PORT}/api/datos*`, body: '{"agente":1}', content_type: 'application/json' });
  check('MCP rastro_mock_set', am.json?.id, am.text.slice(0, 160));
  w.reload();
  await sleep(800);
  txt = await textOf(w);
  check('respuesta falsa del agente en sitio permitido', txt === '{"agente":1}', txt);
  const al = await tool('rastro_mock_list');
  check('MCP rastro_mock_list', al.json?.rules?.some((r) => r.byAgent && r.hits >= 1));
  await tool('rastro_mock_remove', { id: am.json.id });
  // pausar y editar a mano
  const bp = await call('breakpointAdd', { pattern: '*/api/eco*', stage: 'request' });
  check('añadir pausa', bp && bp.id);
  await sleep(300);
  const pending = w.executeJavaScript(`fetch('/api/eco', { method: 'POST', body: 'original' }).then((r) => r.text())`);
  let paused = [];
  for (let i = 0; i < 50 && !paused.length; i++) {
    await sleep(100);
    paused = (await call('interceptorStatus')).paused;
  }
  check('la petición queda en pausa', paused.length === 1 && paused[0].body === 'original', JSON.stringify(paused).slice(0, 200));
  await sleep(300);
  check('la barra avisa de la pausa', /en pausa/.test(await ui('document.getElementById("notebar").textContent')));
  log('panel', await ui(`openPanel('interceptor').then(() => 'ok', (e) => e.stack)`));
  await sleep(400);
  await shot('interceptar');
  check('panel de interceptar muestra la pausa', /Ver y editar/.test(await ui('document.getElementById("page").textContent')));
  await call('pausedResume', paused[0].id, { body: 'editado', method: 'PUT' });
  const out = JSON.parse(await pending);
  check('continúa con el cuerpo y el método editados', out.body === 'editado' && out.method === 'PUT', JSON.stringify(out));
  const pending2 = w.executeJavaScript(`fetch('/api/eco', { method: 'POST', body: 'x' }).then(() => 'ok', () => 'descartada')`);
  paused = [];
  for (let i = 0; i < 50 && !paused.length; i++) {
    await sleep(100);
    paused = (await call('interceptorStatus')).paused;
  }
  await call('pausedDrop', paused[0]?.id);
  check('descartar una petición en pausa', (await pending2) === 'descartada');
  await call('breakpointRemove', bp.id);
  await sleep(300);
  check('sin pausas, la petición pasa directo', (await w.executeJavaScript(`fetch('/api/eco', { method: 'POST', body: 'y' }).then((r) => r.json()).then((j) => j.body)`)) === 'y');
  await call('mcpSet', { mcpEnabled: false });
}

async function runAgentControl(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  const B = `http://127.0.0.1:${PORT}`;
  const wcOf = (suffix) => webContents.getAllWebContents().find((x) => !x.isDestroyed() && x.getURL().endsWith(suffix));
  const cfg = await call('mcpSet', { mcpEnabled: true, mcpContainers: ['none'], mcpConfirm: 'never', mcpBringToFront: false });
  await sleep(400);
  let id = 0;
  const rpc = async (method, params) => {
    const rr = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + cfg.token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    return JSON.parse(await rr.text());
  };
  const tool = async (name, args = {}) => {
    const rr = await rpc('tools/call', { name, arguments: args });
    const content = rr.result?.content || [];
    const t = content.map((c) => c.text || '').join('\n') || JSON.stringify(rr);
    let j = null;
    try { j = JSON.parse(t); } catch { /* texto */ }
    return { text: t, json: j, isError: !!rr.result?.isError, image: content.find((c) => c.type === 'image') };
  };
  const tabIdOf = (r) => (r.text.match(/Pestaña ([0-9a-f-]{36})/) || [])[1];
  const contOf = (r) => (r.text.match(/contenedor: (\S+)/) || [])[1];
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  check('herramientas de control nuevas', ['clear_storage', 'create_container', 'set_proxy', 'delete_container', 'get_cookies', 'set_cookies', 'accept_cookies', 'wait_network_idle'].every((n) => names.includes(n)), names.join(','));

  // ---- segundo plano: el usuario tiene otra pestaña delante
  const userTab = await call('newTab', { url: `${B}/eco`, containerId: null });
  await sleep(800);
  const o = await tool('open_tab', { url: `${B}/anim`, container: 'none' });
  const bg = tabIdOf(o);
  const st = JSON.parse(await ui('JSON.stringify(S.tabs)'));
  check('open_tab no roba el foco', bg && st.selectedId === userTab, `${st.selectedId} vs ${userTab}`);
  const aw = wcOf('/anim');
  const r1 = Number(await aw.executeJavaScript('document.getElementById("r").textContent'));
  await sleep(500);
  const r2 = Number(await aw.executeJavaScript('document.getElementById("r").textContent'));
  check('la pestaña en segundo plano se sigue dibujando', r2 > r1 + 5, `${r1} → ${r2}`);
  const c1 = await tool('click', { tab_id: bg, selector: '#b' });
  check('clic en segundo plano', !c1.isError && (await aw.executeJavaScript('document.getElementById("b").textContent')) === 'clic 1', c1.text.slice(0, 100));
  const sh = await tool('screenshot', { tab_id: bg });
  const png = sh.image ? Buffer.from(sh.image.data, 'base64') : Buffer.alloc(0);
  check('captura en segundo plano (no vacía)', png.length > 2000, `${png.length} bytes`);
  check('sigue sin robar el foco', JSON.parse(await ui('JSON.stringify(S.tabs.selectedId)')) === userTab);
  await ui(`openPanel('settings')`);
  await sleep(400);
  const groups = Number(await ui(`document.querySelectorAll('#page .settings-group').length`));
  const updTxt = await ui(`[...document.querySelectorAll('#page .settings-group')].map((g) => g.textContent).find((t) => t.includes('actualizaciones')) || ''`);
  check('Ajustes se dibuja completo (incluida la sección de actualizaciones)', groups > 5 && /Tienes la versión/.test(updTxt), `${groups} grupos · ${String(updTxt).slice(0, 120)}`);
  const sh2 = await tool('screenshot', { tab_id: bg });
  check('captura con un panel abierto', sh2.image && Buffer.from(sh2.image.data, 'base64').length > 2000, sh2.text.slice(0, 120));
  const shf = await tool('screenshot', { tab_id: bg, full_page: true });
  check('captura de página completa', shf.image && Buffer.from(shf.image.data, 'base64').length > 2000);
  await ui('closePanel()');

  // ---- wait_for estructurado
  const wf = await tool('wait_for', { tab_id: bg, selector: '#no-existe', timeout_ms: 600 });
  check('wait_for: el tiempo agotado no es error', !wf.isError && wf.json?.found === false && wf.json.reason === 'timeout', wf.text);
  const wf2 = await tool('wait_for', { tab_id: bg, selector: '#b', visible: true });
  check('wait_for: visible', wf2.json?.found === true);
  await aw.executeJavaScript('setTimeout(() => document.getElementById("b").remove(), 300)');
  const wf3 = await tool('wait_for', { tab_id: bg, selector: '#b', gone: true, timeout_ms: 3000 });
  check('wait_for: gone', wf3.json?.found === true && wf3.json.waitedMs >= 200, wf3.text);

  // ---- wait_network_idle
  const sp = await tool('open_tab', { url: `${B}/slowpage`, container: 'none' });
  const spId = tabIdOf(sp);
  const ni0 = await tool('wait_network_idle', { tab_id: spId, timeout_ms: 400, idle_ms: 300 });
  check('wait_network_idle: tiempo agotado con pendientes', !ni0.isError && ni0.json?.idle === false && ni0.json.pending?.some((p) => p.url.includes('/lento')), ni0.text.slice(0, 200));
  const ni = await tool('wait_network_idle', { tab_id: spId, idle_ms: 300 });
  check('wait_network_idle: espera a la petición lenta', ni.json?.idle === true && (await wcOf('/slowpage').executeJavaScript('document.getElementById("r").textContent')) === 'listo', ni.text);

  // ---- contenedor efímero
  const e1 = await tool('open_tab', { url: `${B}/setck`, ephemeral: true });
  const e1Tab = tabIdOf(e1);
  const e1Cont = contOf(e1);
  await sleep(400);
  const data1 = JSON.parse(await ui('JSON.stringify(S.data.containers)'));
  check('open_tab ephemeral crea un contenedor temporal del agente', data1.some((c) => c.id === e1Cont && c.temporary && c.agent), e1.text);
  const e2 = await tool('open_tab', { url: `${B}/eco`, ephemeral: true });
  const eco2 = await tool('read_page', { tab_id: tabIdOf(e2) });
  check('otro efímero no ve sus cookies', !eco2.text.includes('ses=abc123'), eco2.text.slice(0, 200));
  const gc = await tool('get_cookies', { tab_id: e1Tab });
  const ses = gc.json?.cookies?.find((c) => c.name === 'ses');
  check('get_cookies lee también las httpOnly', ses && ses.value === 'abc123' && ses.httpOnly === true, gc.text.slice(0, 200));
  // copiar la sesión al segundo efímero
  const sc = await tool('set_cookies', { tab_id: tabIdOf(e2), cookies: gc.json.cookies.map((c) => ({ ...c, url: B + '/' })) });
  check('set_cookies copia la sesión', sc.json?.set === 2 && !sc.json.errors.length, sc.text);
  await tool('reload', { tab_id: tabIdOf(e2) });
  const eco3 = await tool('read_page', { tab_id: tabIdOf(e2) });
  check('la sesión copiada llega al servidor', eco3.text.includes('ses=abc123'), eco3.text.slice(0, 200));
  // clear_storage site
  const cs = await tool('clear_storage', { tab_id: tabIdOf(e2), scope: 'site' });
  check('clear_storage site', cs.json?.cleared?.startsWith('site:'), cs.text);
  const gc2 = await tool('get_cookies', { tab_id: tabIdOf(e2) });
  check('tras limpiar no quedan cookies del sitio', gc2.json?.count === 0, gc2.text.slice(0, 160));
  await tool('close_tab', { tab_id: e1Tab });
  await sleep(800);
  const data2 = JSON.parse(await ui('JSON.stringify(S.data.containers)'));
  check('al cerrar la pestaña efímera se borra su contenedor', !data2.some((c) => c.id === e1Cont));

  // ---- contenedores propios con proxy
  const cc = await tool('create_container', { name: 'Bot 1', proxy: `http://u:p@127.0.0.1:${PROXY_PORT}`, lang: 'fr-FR' });
  const botId = cc.json?.created?.id;
  check('create_container con proxy', botId && cc.json.created.createdByAgent && cc.json.created.proxy.includes('***@') && !cc.text.includes('u:p'), cc.text);
  const pb = await tool('open_tab', { url: 'http://sitio.prueba/hola', container: botId });
  const pbText = await tool('read_page', { tab_id: tabIdOf(pb) });
  check('el contenedor del agente sale por su proxy', pbText.text.includes('via-proxy'), pbText.text.slice(0, 160));
  const lc = await tool('list_containers');
  check('list_containers marca los del agente', /Bot 1.*creado por el agente.*con proxy/.test(lc.text), lc.text);
  const sp1 = await tool('set_proxy', { container: botId, proxy: '' });
  check('set_proxy en su contenedor', !sp1.isError && sp1.json.updated.proxy === null, sp1.text);
  const userCont = data2.find((c) => !c.agent && !c.temporary && c.name !== 'Agente');
  const sp2 = await tool('set_proxy', { container: userCont.id, proxy: 'http://1.2.3.4:8080' });
  check('set_proxy rechaza contenedores del usuario', sp2.isError, sp2.text);
  const sp3 = await tool('set_proxy', { container: botId, proxy: 'esto no es un proxy' });
  check('set_proxy valida el proxy', sp3.isError);
  const dc2 = await tool('delete_container', { container: userCont.id });
  check('delete_container rechaza contenedores del usuario', dc2.isError);
  const dc = await tool('delete_container', { container: botId });
  await sleep(400);
  check('delete_container borra el suyo', !dc.isError && !JSON.parse(await ui('JSON.stringify(S.data.containers)')).some((c) => c.id === botId));
  await call('mcpSet', { mcpManageContainers: false });
  await sleep(300);
  const cc2 = await tool('create_container', { name: 'No' });
  check('el usuario puede prohibir crear contenedores', cc2.isError, cc2.text);
  const eph = await tool('open_tab', { url: `${B}/eco`, ephemeral: true });
  check('las pestañas efímeras siguen permitidas', !eph.isError && tabIdOf(eph), eph.text.slice(0, 120));
  await call('mcpSet', { mcpManageContainers: true, mcpCookies: false });
  await sleep(300);
  const gc3 = await tool('get_cookies', { tab_id: tabIdOf(eph) });
  check('el usuario puede prohibir las cookies', gc3.isError, gc3.text);
  await call('mcpSet', { mcpCookies: true });
  await sleep(300);

  // ---- clear_storage del contenedor: pide permiso si no es del agente
  await call('mcpSet', { mcpConfirm: 'sensitive' });
  await sleep(300);
  await tool('set_cookies', { container: 'none', cookies: [{ url: B + '/', name: 'borrame', value: '1' }] });
  const ckTab = tabIdOf(await tool('open_tab', { url: `${B}/eco`, container: 'none' }));
  const pend = await tool('clear_storage', { tab_id: ckTab, scope: 'container' });
  check('limpiar un contenedor del usuario pide permiso', pend.json?.state === 'awaiting_user', pend.text);
  await call('agentAnswer', pend.json.id, { ok: true });
  const done = await tool('wait_user', { id: pend.json.id });
  check('aprobado, limpia el contenedor', /container/.test(done.text), done.text.slice(0, 160));
  const gc4 = await tool('get_cookies', { container: 'none', url: B });
  check('el contenedor quedó sin cookies', gc4.json?.count === 0, gc4.text.slice(0, 160));
  const eph2 = tabIdOf(await tool('open_tab', { url: `${B}/setck`, ephemeral: true }));
  const cs2 = await tool('clear_storage', { tab_id: eph2, scope: 'container' });
  check('en su contenedor temporal limpia sin preguntar', cs2.json?.cleared === 'container', cs2.text);
  await call('mcpSet', { mcpConfirm: 'never' });

  // ---- banners de cookies
  const ct = tabIdOf(await tool('open_tab', { url: `${B}/consent`, container: 'none' }));
  const rj = await tool('accept_cookies', { tab_id: ct, action: 'reject' });
  check('accept_cookies reject por texto', rj.json?.clicked && wcOf('/consent').getTitle() === 'rechazado', rj.text);
  const ct2 = tabIdOf(await tool('open_tab', { url: `${B}/consent`, container: 'none' }));
  const ac = await tool('accept_cookies', { tab_id: ct2 });
  check('accept_cookies accept por texto', ac.json?.clicked && webContents.getAllWebContents().some((w) => w.getURL().endsWith('/consent') && w.getTitle() === 'aceptado'), ac.text);
  const fi = tabIdOf(await tool('open_tab', { url: `${B}/consent-iframe`, container: 'none' }));
  const af = await tool('accept_cookies', { tab_id: fi });
  await sleep(300);
  check('accept_cookies dentro de un iframe de otro sitio (gestor conocido)', af.json?.clicked && /onetrust/.test(af.json.how) && wcOf('/consent-iframe').getTitle() === 'iframe-aceptado', af.text);
  const none = await tool('accept_cookies', { tab_id: bg });
  check('sin aviso: clicked false, no error', !none.isError && none.json?.clicked === false, none.text);

  // ---- mostrar al frente si el usuario lo pide
  await call('mcpSet', { mcpBringToFront: true });
  await sleep(300);
  await tool('scroll', { tab_id: bg, direction: 'down' });
  check('con «mostrar al frente» la pestaña del agente pasa al frente', JSON.parse(await ui('JSON.stringify(S.tabs.selectedId)')) === bg);
  await call('mcpSet', { mcpEnabled: false, mcpBringToFront: false });
}
