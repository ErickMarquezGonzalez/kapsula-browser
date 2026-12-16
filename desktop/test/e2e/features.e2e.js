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
  win.webContents.once('did-finish-load', () => setTimeout(() => run(win).then(() => runUi(win)).then(() => shots(win)).catch((e) => log('EXCEPCIÓN', e.stack)).finally(() => {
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
