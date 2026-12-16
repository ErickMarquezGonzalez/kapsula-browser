// Prueba de Rastro de punta a punta por MCP (HTTP) contra un servidor local con casos difíciles.
const fs = require('fs');
const { app } = require('electron');
const os = require('os');
const path = require('path');
// Perfil temporal: la prueba nunca toca los datos reales.
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-e2e-')));
const http = require('http');
const crypto = require('crypto');

const log = (...a) => console.log('[rastro-e2e]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push([name, !!ok]); log(ok ? 'OK  ' : 'FAIL', name, extra); };

const BIG = JSON.stringify({ items: Array.from({ length: 3000 }, (_, i) => ({ i, txt: 'x'.repeat(80) })) }); // ~300 KB
const BIN = crypto.randomBytes(64 * 1024);
const PAGE = `<!doctype html><title>Rastro prueba</title><h1 id="h">Rastro</h1>
<button id="eco" onclick="fetch('/api/eco',{method:'POST',body:'original'}).then(r=>r.text()).then(t=>document.getElementById('h').textContent=t)">eco</button><script>
console.log('iny:' + (window.__rastroIny || 'no'));
document.cookie = 'visible=1; path=/';
fetch('/api/json', { headers: { Authorization: 'Bearer secreto-123' } }).then(r => r.json()).then(j => document.title = 'json:' + j.items.length);
const x = new XMLHttpRequest(); x.open('GET', '/bin'); x.responseType = 'arraybuffer'; x.send();
fetch('/api/pago', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tarjeta: '4242424242424242', access_token: 'tok-abc' }) });
fetch('/r1');
const ws = new WebSocket('ws://' + location.host + '/ws'); ws.onopen = () => ws.send('hola'); ws.onmessage = (e) => { console.log('ws:', e.data); ws.close(); };
setTimeout(() => fetch('/tarde'), 1500);
console.warn('aviso de prueba');
</script>`;

// Service worker con alcance /sw/: precarga al instalarse y contesta /sw/api pidiendo otra cosa a la red.
const SW = `self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(fetch('/precarga.txt')); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => { if (new URL(e.request.url).pathname === '/sw/api') e.respondWith(fetch('/api/sw-red').then((r) => r.text()).then((t) => new Response('sw:' + t))); });`;
const SW_PAGE = `<!doctype html><title>SW</title><h1 id="h">esperando</h1><button id="otra" onclick="go()">otra</button><script>
function go() { fetch('/sw/api').then((r) => r.text()).then((t) => (document.getElementById('h').textContent = t)); }
navigator.serviceWorker.register('/sw/sw.js', { scope: '/sw/' });
if (navigator.serviceWorker.controller) go(); else navigator.serviceWorker.addEventListener('controllerchange', go);
</script>`;

const server = http.createServer((req, res) => {
  const u = req.url;
  if (u === '/sw/sw.js') { res.setHeader('content-type', 'text/javascript'); return res.end(SW); }
  if (u.startsWith('/sw/pagina')) { res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(SW_PAGE); }
  if (u === '/precarga.txt') { res.setHeader('content-type', 'text/plain'); return res.end('precargado'); }
  if (u === '/api/sw-red') { res.setHeader('content-type', 'text/plain'); return res.end('red'); }
  if (u === '/') { res.setHeader('Set-Cookie', ['normal=n1; Path=/', 'secreta=s3cr3t; Path=/; HttpOnly']); res.setHeader('content-type', 'text/html; charset=utf-8'); return res.end(PAGE); }
  if (u === '/api/json') { res.setHeader('content-type', 'application/json'); return res.end(BIG); }
  if (u === '/bin') { res.setHeader('content-type', 'application/octet-stream'); return res.end(BIN); }
  if (u === '/api/pago') { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ recibido: JSON.parse(b).tarjeta, ok: true })); }); return; }
  if (u === '/r1') { res.writeHead(302, { Location: '/r2' }); return res.end(); }
  if (u === '/r2') { res.writeHead(302, { Location: '/final' }); return res.end(); }
  if (u === '/api/eco') { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => res.end('eco:' + b)); return; }
  if (u === '/final') { res.setHeader('content-type', 'text/plain'); return res.end('final'); }
  if (u === '/tarde') { res.setHeader('content-type', 'text/plain'); return res.end('tarde'); }
  res.writeHead(404); res.end('no');
});
server.on('upgrade', (req, sock) => {
  const accept = crypto.createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  sock.on('data', (buf) => {
    const op = buf[0] & 0x0f; if (op === 8) { sock.end(); return; }
    const len = buf[1] & 0x7f; const mask = buf.subarray(2, 6); const data = Buffer.from(buf.subarray(6, 6 + len).map((b, i) => b ^ mask[i % 4]));
    const out = Buffer.from('eco:' + data.toString()); sock.write(Buffer.concat([Buffer.from([0x81, out.length]), out]));
  });
});
server.listen(8098, '127.0.0.1');

app.on('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', () => setTimeout(() => run(win).catch((e) => log('EXCEPCIÓN', e.stack)).finally(() => {
    const fails = results.filter((r) => !r[1]);
    log(`RESULTADO: ${results.length - fails.length}/${results.length} OK`);
    process.exitCode = fails.length ? 1 : 0;
    app.quit();
  }), 2500));
});

async function run(win) {
  const ui = (c) => win.webContents.executeJavaScript(c);
  const call = (m, ...a) => ui(`kapsula.call(${JSON.stringify(m)}, ...${JSON.stringify(a)})`);
  await call('rastroSet', { rastroEnabled: true });
  const cfg = await call('mcpSet', { mcpEnabled: true });
  await sleep(300);
  let id = 0;
  const rpc = async (method, params) => {
    const r = await fetch(cfg.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + cfg.token }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) });
    return JSON.parse(await r.text());
  };
  const tool = async (name, args = {}) => {
    const r = await rpc('tools/call', { name, arguments: args });
    const c = r.result?.content?.[0];
    if (!c) return { raw: r };
    try { return JSON.parse(c.text); } catch { return { text: c.text, isError: r.result.isError }; }
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  const tools = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  check('herramientas rastro_* publicadas', ['rastro_start', 'rastro_stop', 'rastro_list', 'rastro_get', 'rastro_har', 'rastro_report', 'rastro_ws_frames', 'rastro_console', 'wait_idle'].every((n) => tools.includes(n)), tools.filter((t) => t.startsWith('rastro')).join(','));

  const st = await tool('rastro_start', { name: 'Prueba e2e' });
  check('rastro_start', st.ok && st.recording, st.captureId);
  const bad = await tool('open_tab', { url: 'http://sitio-no-permitido.test/' });
  check('rechaza host no permitido', /no está en los sitios permitidos/.test(bad.text || ''), (bad.text || '').slice(0, 80));
  const opened = await tool('open_tab', { url: 'http://127.0.0.1:8098/' });
  const tabId = (opened.text.match(/Pestaña ([\w-]+)/) || [])[1];
  check('open_tab grabando', !!tabId);
  // DevTools abiertas a la vez
  await call('devtools', tabId);
  await sleep(500);
  const idle = await tool('wait_idle', { tab_id: tabId, idle_ms: 2500, timeout_ms: 20000 });
  check('wait_idle', idle.ok && idle.idle, JSON.stringify(idle));
  // --- fase 3: cookies
  const ck = await tool('rastro_cookies_get', { tab_id: tabId });
  const sec = ck.cookies && ck.cookies.find((c) => c.name === 'secreta');
  check('cookies del motor: HttpOnly presente y oculta', sec && sec.httpOnly === true && /‹oculto/.test(sec.value), JSON.stringify(sec));
  await tool('rastro_cookies_set', { tab_id: tabId, url: 'http://127.0.0.1:8098/', name: 'puesta', value: 'v1' });
  const ck2 = await tool('rastro_cookies_get', { tab_id: tabId });
  check('rastro_cookies_set', ck2.cookies.some((c) => c.name === 'puesta'));
  const badCookie = await tool('rastro_cookies_set', { tab_id: tabId, url: 'https://banco.example/', name: 'x', value: 'y' });
  check('cookies: sitio no permitido rechazado', badCookie.code === 'HOST_NOT_ALLOWED');
  const saved = await tool('rastro_state_save', { tab_id: tabId, name: 'sesion-prueba' });
  check('rastro_state_save', saved.ok && saved.cookies >= 3, JSON.stringify(saved));
  await tool('rastro_cookies_clear', { tab_id: tabId, url: 'http://127.0.0.1:8098/' });
  const ck3 = await tool('rastro_cookies_get', { tab_id: tabId });
  check('rastro_cookies_clear (incluida HttpOnly)', ck3.total === 0, JSON.stringify(ck3.cookies));
  const loaded = await tool('rastro_state_load', { tab_id: tabId, name: 'sesion-prueba' });
  const ck4 = await tool('rastro_cookies_get', { tab_id: tabId });
  check('rastro_state_load restaura cookies', loaded.ok && ck4.cookies.some((c) => c.name === 'secreta' && c.httpOnly), JSON.stringify(loaded));
  // --- fase 3: inyección antes que los scripts de la página
  const inj = await tool('rastro_inject_add', { source: "window.__rastroIny = document.head ? 'tarde' : 'antes-del-head';", name: 'prueba' });
  check('rastro_inject_add', inj.ok, JSON.stringify(inj));
  await tool('reload', { tab_id: tabId });
  await tool('wait_idle', { tab_id: tabId, idle_ms: 2000, timeout_ms: 15000 });
  const consIny = await tool('rastro_console', {});
  check('inyección corre antes del <head>', consIny.rows.some((r) => r.text === 'iny:antes-del-head'), consIny.rows.filter((r) => r.text.startsWith('iny:')).map((r) => r.text).join(','));
  // --- fase 3: pausa y cambio de cuerpo
  const hk = await tool('rastro_hook_set', { pattern: '*://127.0.0.1:*/api/eco*', stage: 'request' });
  check('rastro_hook_set', hk.ok, JSON.stringify(hk));
  const clicked = await tool('click', { tab_id: tabId, selector: '#eco' });
  await sleep(500);
  const hl = await tool('rastro_hook_list');
  check('petición en pausa visible (sin bloquear)', hl.paused.length === 1 && hl.paused[0].method === 'POST', JSON.stringify(hl.paused) + ' | ' + (clicked.text || '').slice(0, 120));
  const resumed = await tool('rastro_hook_resume', { id: hl.paused[0].id, body: 'cambiado' });
  check('rastro_hook_resume', resumed.ok, JSON.stringify(resumed));
  await sleep(800);
  const afterEco = await tool('read_page', { tab_id: tabId });
  check('cuerpo cambiado llegó al servidor', /eco:cambiado/.test(afterEco.text || ''), (afterEco.text || '').slice(0, 120));
  await tool('click', { tab_id: tabId, selector: '#eco' });
  await sleep(500);
  const hl2 = await tool('rastro_hook_list');
  const dropped = await tool('rastro_hook_drop', { id: hl2.paused[0].id });
  check('rastro_hook_drop', dropped.ok && dropped.dropped);
  await tool('rastro_hook_remove', { id: hk.id });
  const nav = await tool('navigate', { tab_id: tabId, url: 'https://example.org/' });
  check('navigate a host no permitido rechazado', /no está en los sitios permitidos/.test(nav.text || ''));
  // --- service workers: lo que hacen se graba una sola vez aunque haya varias pestañas, con relevo al cerrar
  await tool('navigate', { tab_id: tabId, url: 'http://127.0.0.1:8098/sw/pagina' });
  await tool('wait_for', { tab_id: tabId, text: 'sw:red', timeout_ms: 15000 });
  const swPage = await tool('read_page', { tab_id: tabId });
  check('página contestada por el service worker', /sw:red/.test(swPage.text || ''), (swPage.text || '').slice(0, 80));
  const opened2 = await tool('open_tab', { url: 'http://127.0.0.1:8098/sw/pagina?2' });
  const tab2 = (opened2.text.match(/Pestaña ([\w-]+)/) || [])[1];
  await tool('wait_for', { tab_id: tab2, text: 'sw:red', timeout_ms: 15000 });
  await tool('close_tab', { tab_id: tabId });
  await sleep(500);
  await tool('click', { tab_id: tab2, selector: '#otra' });
  await tool('wait_idle', { tab_id: tab2, idle_ms: 1500, timeout_ms: 10000 });
  const stop = await tool('rastro_stop');
  check('rastro_stop complete', stop.ok && stop.complete === true, JSON.stringify({ complete: stop.complete, ex: stop.exchanges, missing: stop.bodiesMissing, dropped: stop.dropped, notes: stop.notes }));

  const list = await tool('rastro_list', { limit: 100 });
  const find = (p) => list.rows.find((r) => r.url.endsWith(p));
  const ecos = list.rows.filter((r) => r.url.endsWith('/api/eco'));
  check('eco cambiado y eco descartado grabados', ecos.length === 2 && ecos.some((r) => r.status === 200) && ecos.some((r) => r.error), JSON.stringify(ecos));
  log('peticiones:', list.rows.map((r) => `${r.id}:${r.method} ${r.url.replace('http://127.0.0.1:8098', '')} ${r.status} ${r.bodyState}`).join(' | '));
  check('documento grabado desde la 1.ª petición', list.rows[0] && list.rows[0].url.endsWith(':8098/') && list.rows[0].seq === 1);

  // Cookie HttpOnly presente y enmascarada
  const doc = await tool('rastro_get', { exchange_id: find(':8098/').id });
  const sc = doc.responseHeaders.filter((h) => h.name.toLowerCase() === 'set-cookie');
  check('Set-Cookie HttpOnly presente y oculta', sc.length === 2 && sc.some((h) => /secreta=‹oculto/.test(h.value) && /HttpOnly/i.test(h.value)) && !JSON.stringify(sc).includes('s3cr3t'), JSON.stringify(sc));
  const secretsDenied = await tool('rastro_get', { exchange_id: find(':8098/').id, include_secrets: true });
  check('include_secrets denegado sin permiso', secretsDenied.code === 'SECRETS_NOT_ALLOWED');

  // Authorization oculta
  const js = await tool('rastro_get', { exchange_id: find('/api/json').id, length: 24000 });
  const auth = js.requestHeaders.find((h) => h.name.toLowerCase() === 'authorization');
  check('Authorization oculta por defecto', auth && /Bearer ‹oculto/.test(auth.value) && !auth.value.includes('secreto-123'), auth && auth.value);
  // Cookie de la petición incluye la HttpOnly (desde el motor)
  const reqCookie = js.requestHeaders.find((h) => h.name.toLowerCase() === 'cookie');
  check('Cookie de la petición incluye la HttpOnly', reqCookie && /secreta=/.test(reqCookie.value), reqCookie && reqCookie.value);

  // JSON 300 KB por trozos: SHA idéntico
  const shaOf = async (exId) => {
    const parts = [];
    let off = 0; let info;
    do { info = await tool('rastro_get', { exchange_id: exId, offset: off, length: 24000 }); parts.push(info.body.encoding === 'base64' ? Buffer.from(info.body.data, 'base64') : Buffer.from(info.body.data, 'utf8')); off = info.body.nextOffset; } while (off != null);
    const all = Buffer.concat(parts);
    return { ok: crypto.createHash('sha256').update(all).digest('hex') === info.body.sha256, total: info.body.totalBytes, len: all.length };
  };
  const big = await shaOf(find('/api/json').id);
  check('JSON 300 KB: SHA idéntico leyendo por trozos', big.ok && big.total === Buffer.byteLength(BIG), JSON.stringify(big));
  const bin = await shaOf(find('/bin').id);
  check('binario 64 KB: SHA idéntico y bytes exactos', bin.ok && bin.total === BIN.length);

  // POST con tarjeta: redactada al guardar
  const pago = await tool('rastro_get', { exchange_id: find('/api/pago').id, part: 'request' });
  check('POST: tarjeta 4242… -> ****4242', /\*\*\*\*4242/.test(pago.body.data) && !pago.body.data.includes('4242424242424242'), pago.body.data);
  check('POST: token del cuerpo oculto', /access_token":"‹oculto/.test(pago.body.data));
  const pagoResp = await tool('rastro_get', { exchange_id: find('/api/pago').id });
  check('respuesta también redactada', /\*\*\*\*4242/.test(pagoResp.body.data));

  // Redirecciones 302 -> 302 -> 200 enlazadas
  const r1 = find('/r1'), r2 = find('/r2'), fin = find('/final');
  check('redirección enlazada 302→302→200', r1 && r2 && fin && r1.status === 302 && r2.status === 302 && fin.status === 200 && r1.redirectToId === r2.id && r2.redirectToId === fin.id);
  const d1 = await tool('rastro_get', { exchange_id: r1.id });
  check('initiator con pila', d1.initiator && d1.initiator.type === 'script' && d1.initiator.stack, d1.initiator && d1.initiator.type);

  // WebSocket: 2 tramas
  const wsRow = list.rows.find((r) => r.type === 'WebSocket');
  const frames = wsRow ? await tool('rastro_ws_frames', { exchange_id: wsRow.id }) : { total: 0 };
  check('WebSocket: 2 tramas', frames.total === 2, JSON.stringify(frames.rows));
  check('petición tardía grabada', !!find('/tarde'));

  // Service workers
  const swList = await tool('rastro_list', { service_worker: 'any', limit: 100 });
  const swRows = (p) => swList.rows.filter((r) => r.url.endsWith(p));
  log('service worker:', swList.rows.map((r) => `${r.id}:${r.url.replace('http://127.0.0.1:8098', '')} ${r.serviceWorker} t=${r.tab}`).join(' | '));
  check('SW: precarga al instalarse grabada (hecha por el SW)', swRows('/precarga.txt').length === 1 && swRows('/precarga.txt')[0].serviceWorker === 'made');
  const red = swRows('/api/sw-red');
  check('SW: sus peticiones a la red, una vez por uso (3) aunque haya dos pestañas', red.length === 3 && red.every((r) => r.serviceWorker === 'made' && r.status === 200), String(red.length));
  check('SW: sigue grabándose por la otra pestaña al cerrar la primera', red.some((r) => r.tab === tab2));
  const served = swRows('/sw/api');
  check('SW: peticiones de la página marcadas como contestadas por el SW', served.length === 3 && served.every((r) => r.serviceWorker === 'served'), String(served.length));
  const redBody = await tool('rastro_get', { exchange_id: red[0].id });
  check('SW: cuerpo de su petición guardado', redBody.body && redBody.body.data === 'red' && /hecha por un service worker/.test(redBody.serviceWorker || ''));
  const cons = await tool('rastro_console', {});
  check('consola grabada', cons.rows.some((r) => r.text.includes('aviso de prueba')) && cons.rows.some((r) => r.text.includes('ws: eco:hola')));

  // HAR válido
  const har = await tool('rastro_har', {});
  const h = JSON.parse(fs.readFileSync(har.path, 'utf8'));
  const harOk = h.log.version === '1.2' && h.log.creator.name && Array.isArray(h.log.entries) && h.log.entries.every((e) => e.request && e.response && e.startedDateTime && typeof e.time === 'number' && e.cache && e.timings && '_resourceType' in e && '_initiator' in e && Array.isArray(e.request.headers) && typeof e.response.content.size === 'number');
  check('HAR 1.2 válido con _initiator y _resourceType', harOk, har.path);
  const hdrs = JSON.stringify(h.log.entries.map((e) => [e.request.headers, e.request.cookies, e.response.headers, e.response.cookies]));
  check('HAR sin secretos en cabeceras ni cookies', !hdrs.includes('secreto-123') && !fs.readFileSync(har.path, 'utf8').includes('s3cr3t') && h.log.entries.some((e) => e.response.cookies.some((c) => c.name === 'secreta' && c.httpOnly)));
  check('HAR dentro de la carpeta de datos', har.path.includes('rastro') && har.path.includes('exportaciones'));
  const rep = await tool('rastro_report', {});
  check('informe en español', rep.ok && rep.markdown.includes('## Resumen') && rep.markdown.includes('Redirecciones'));
  check('informe y HAR con service workers', /hechas por un service worker: 5/.test(rep.markdown) && h.log.entries.some((e) => e._serviceWorker === 'hecha-por') && h.log.entries.some((e) => e._serviceWorker === 'respondida-por'));

  // Control total: secretos visibles
  await call('rastroFullControl', true);
  const full = await tool('rastro_get', { exchange_id: find('/api/json').id, include_secrets: true, length: 100 });
  const auth2 = full.requestHeaders.find((h) => h.name.toLowerCase() === 'authorization');
  check('control total: secretos visibles con include_secrets', auth2 && auth2.value === 'Bearer secreto-123');
  await call('rastroFullControl', false);
  // Pestaña fuera de los contenedores permitidos: no se graba
  const caps = await tool('rastro_captures', {});
  check('rastro_captures', caps.total >= 1);
  const wiped = await call('rastroWipe');
  const after = await tool('rastro_captures', {});
  check('borrar todo', after.total === 0);
}
