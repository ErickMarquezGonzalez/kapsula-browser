// Prueba de punta a punta de las herramientas del agente (MCP por HTTP real y por el puente stdio)
// contra un servidor local: diálogos, iframes (mismo sitio y otro sitio), hover, select, arrastrar,
// subir archivos, descargas, permisos del usuario, ask_user, árbol de accesibilidad e historial.
const fs = require('fs');
const { app } = require('electron');
const os = require('os');
const path = require('path');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-e2e-agente-')));
app.setPath('downloads', fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-e2e-descargas-')));
process.env.KAPSULA_WAIT_USER_MS = '1500';
const http = require('http');
const { spawn } = require('child_process');

const log = (...a) => console.log('[agente-e2e]', ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, extra = '') => { results.push([name, !!ok]); log(ok ? 'OK  ' : 'FAIL', name, extra); };

const PORT = 8099;
const FORM = `<!doctype html><meta charset="utf-8"><title>Formulario</title>
<style>.menu .sub{display:none}.menu:hover .sub{display:block} #src,#dst{position:absolute;width:90px;height:50px} #src{left:20px;top:420px;background:#c33} #dst{left:300px;top:420px;background:#33c}</style>
<h1 id="out">listo</h1>
<button id="al" onclick="alert('hola desde alert');document.getElementById('out').textContent='tras-alert'">Alerta</button>
<button id="cf" onclick="document.getElementById('out').textContent='confirm:'+confirm('¿seguro?')">Confirmar</button>
<button id="pay" onclick="document.getElementById('out').textContent='pagado'">Pagar ahora</button>
<div class="menu"><span id="m">Menú</span><div class="sub">Submenú visible</div></div>
<select id="sel" onchange="document.getElementById('out').textContent='elegido:'+this.value"><option value="a">Uno</option><option value="b">Dos</option><option value="c">Tres</option></select>
<input type="file" id="hid" style="display:none" onchange="document.getElementById('out').textContent='archivo:'+this.files[0].name+':'+this.files[0].size">
<button id="up" onclick="document.getElementById('hid').click()">Subir archivo</button>
<input type="file" id="vis" multiple onchange="document.getElementById('out').textContent='varios:'+[...this.files].map(f=>f.name).join(',')">
<form id="login" onsubmit="event.preventDefault();document.getElementById('out').textContent='entró'"><input id="user" name="user"><input id="pw" type="password" name="pw"><button>Entrar</button></form>
<a id="dl" href="/descarga.txt" download>Descargar informe</a>
<iframe id="same" src="/marco" style="width:300px;height:60px"></iframe>
<iframe id="xo" src="http://localhost:${PORT}/otro" style="width:300px;height:60px"></iframe>
<div id="src" draggable="true" ondragstart="event.dataTransfer.setData('text/plain','arrastrado')">mover</div>
<div id="dst" ondragover="event.preventDefault()" ondrop="event.preventDefault();document.getElementById('out').textContent='soltado:'+event.dataTransfer.getData('text/plain')">aquí</div>
<script>addEventListener('message', (e) => { if (e.data && e.data.xo) document.getElementById('out').textContent = 'xo:' + e.data.xo; });</script>`;
const MARCO = `<!doctype html><button onclick="parent.document.getElementById('out').textContent='marco-mismo-sitio'">Botón del marco</button>`;
const OTRO = `<!doctype html><button onclick="parent.postMessage({xo:'clic'}, '*')">Botón de otro sitio</button>`;
const SALIR = `<!doctype html><title>Salir</title><input id="t" value=""><script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = ''; });</script>`;

const server = http.createServer((req, res) => {
  const u = req.url;
  const html = (s) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(s); };
  if (u === '/form') return html(FORM);
  if (u === '/marco') return html(MARCO);
  if (u === '/otro') return html(OTRO);
  if (u === '/salir') return html(SALIR);
  if (u === '/descarga.txt') { res.setHeader('content-type', 'text/plain'); res.setHeader('content-disposition', 'attachment; filename="informe.txt"'); return res.end('contenido del informe'); }
  res.writeHead(404); res.end('no');
});
server.listen(PORT, '127.0.0.1');
const server2 = http.createServer((req, res) => server.emit('request', req, res));
server2.listen(PORT, '::1').on('error', () => {});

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
  const upDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kapsula-subir-'));
  fs.writeFileSync(path.join(upDir, 'a.txt'), 'hola');
  fs.writeFileSync(path.join(upDir, 'b.txt'), 'adiós');
  fs.writeFileSync(path.join(path.dirname(upDir), 'fuera-kapsula.txt'), 'secreto');
  const cfg = await call('mcpSet', { mcpEnabled: true, mcpUploadDir: upDir });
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
    let parsed = null;
    try { parsed = JSON.parse(c.text); } catch { /* texto */ }
    return { text: c.text, json: parsed, isError: !!r.result.isError };
  };
  const pending = async () => JSON.parse(await ui('JSON.stringify((S.tabs.agent && S.tabs.agent.requests) || [])'));
  const answerNext = async (ans, timeout = 5000) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const p = await pending();
      if (p.length) { await call('agentAnswer', p[0].id, ans); return p[0]; }
      await sleep(100);
    }
    return null;
  };
  const out = async (tabId) => {
    const r = await tool('read_page', { tab_id: tabId });
    return ((r.text || '').split('\n\n')[1] || '').split('\n')[0];
  };
  await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  const names = (await rpc('tools/list', {})).result.tools.map((t) => t.name);
  check('herramientas nuevas publicadas', ['hover', 'select_option', 'drag', 'handle_dialog', 'upload_file', 'list_upload_files', 'list_downloads', 'wait_download', 'ask_user', 'wait_user'].every((n) => names.includes(n)));

  const opened = await tool('open_tab', { url: `http://127.0.0.1:${PORT}/form` });
  const tab = (opened.text.match(/Pestaña ([\w-]+)/) || [])[1];
  check('open_tab', !!tab);
  await sleep(800);

  // snapshot con iframes
  const snap = await tool('snapshot', { tab_id: tab });
  const refOf = (txt, label) => { const m = txt.split('\n').find((l) => l.includes(label)); return m ? Number(m.match(/\[(\d+)\]/)[1]) : null; };
  const sameRef = refOf(snap.text, 'Botón del marco');
  const xoRef = refOf(snap.text, 'Botón de otro sitio');
  check('snapshot incluye iframe del mismo sitio y de otro sitio', sameRef && xoRef && /iframe de otro sitio/.test(snap.text), `${sameRef} ${xoRef}`);
  await tool('click', { tab_id: tab, ref: sameRef });
  check('clic dentro de iframe del mismo sitio', (await out(tab)) === 'marco-mismo-sitio');
  const xc = await tool('click', { tab_id: tab, ref: xoRef });
  await sleep(300);
  check('clic dentro de iframe de otro sitio', (await out(tab)) === 'xo:clic');

  // hover y select
  await tool('hover', { tab_id: tab, selector: '#m' });
  const hov = await tool('read_page', { tab_id: tab });
  check('hover abre el submenú', /Submenú visible/.test(hov.text));
  await tool('select_option', { tab_id: tab, selector: '#sel', label: 'Tres' });
  check('select_option por texto', (await out(tab)) === 'elegido:c');
  const badSel = await tool('select_option', { tab_id: tab, selector: '#sel', label: 'Cuatro' });
  check('select_option inexistente lista las opciones', badSel.isError && /Uno/.test(badSel.text));

  // arrastrar y soltar
  const dr = await tool('drag', { tab_id: tab, from_selector: '#src', to_selector: '#dst' });
  check('drag HTML5', (await out(tab)) === 'soltado:arrastrado', dr.text);

  // diálogos
  const al = await tool('click', { tab_id: tab, selector: '#al' });
  check('click avisa del alert abierto', /diálogo \(alert\)/.test(al.text) && /hola desde alert/.test(al.text), al.text.slice(0, 200));
  const blocked = await tool('read_page', { tab_id: tab });
  check('leer con un diálogo abierto avisa en vez de colgarse', blocked.isError && /handle_dialog/.test(blocked.text));
  await tool('handle_dialog', { tab_id: tab, accept: true });
  check('handle_dialog acepta el alert', (await out(tab)) === 'tras-alert');
  await tool('click', { tab_id: tab, selector: '#cf' });
  await tool('handle_dialog', { tab_id: tab, accept: false });
  check('handle_dialog cancela el confirm', (await out(tab)) === 'confirm:false');

  // permisos: acción delicada rechazada, luego pendiente y aprobada con wait_user
  const rej = tool('click', { tab_id: tab, selector: '#pay' });
  const asked = await answerNext({ ok: false });
  const rejR = await rej;
  check('botón «Pagar» pide permiso y el rechazo llega al agente', asked && /Pagar ahora/.test(asked.message) && rejR.isError && /no permitió/.test(rejR.text), rejR.text);
  check('la página no cambió tras el rechazo', (await out(tab)) === 'confirm:false');
  const pend = await tool('click', { tab_id: tab, selector: '#pay' });
  check('sin respuesta: state awaiting_user', pend.json && pend.json.state === 'awaiting_user', pend.text);
  await answerNext({ ok: true });
  const ran = await tool('wait_user', { id: pend.json.id });
  check('wait_user ejecuta la acción aprobada', /Clic en BUTTON/.test(ran.text) && (await out(tab)) === 'pagado', ran.text);

  // formulario con contraseña: pide permiso; la contraseña no queda en el historial
  await tool('type', { tab_id: tab, selector: '#user', text: 'ana' });
  const pw = tool('type', { tab_id: tab, selector: '#pw', text: 'clave-super-secreta', submit: true });
  const pwAsk = await answerNext({ ok: true });
  await pw;
  check('enviar formulario con contraseña pide permiso', pwAsk && /contraseña/.test(pwAsk.reason) && (await out(tab)) === 'entró', pwAsk && pwAsk.reason);

  // subir archivos: con el selector abierto por un clic, y por selector; fuera de la carpeta: rechazado
  const files = await tool('list_upload_files');
  check('list_upload_files', /a\.txt/.test(files.text) && /b\.txt/.test(files.text));
  const outside = await tool('upload_file', { tab_id: tab, files: ['../fuera-kapsula.txt'], selector: '#vis' });
  check('upload_file fuera de la carpeta autorizada: rechazado', outside.isError && /fuera de la carpeta/.test(outside.text), outside.text);
  const ch = await tool('click', { tab_id: tab, selector: '#up' });
  check('clic en «Subir» abre el selector interceptado', /selector de archivos/.test(ch.text), ch.text.slice(0, 160));
  const upP = tool('upload_file', { tab_id: tab, files: ['a.txt'] });
  const upAsk = await answerNext({ ok: true, always: true });
  await upP;
  check('upload_file por el selector (con permiso, «siempre en el sitio»)', upAsk && (await out(tab)) === 'archivo:a.txt:4');
  const up2 = await tool('upload_file', { tab_id: tab, files: ['a.txt', 'b.txt'], selector: '#vis' });
  check('upload_file varios por selector, sin volver a preguntar', !up2.isError && (await out(tab)) === 'varios:a.txt,b.txt', up2.text);
  const s2 = await call('mcpStatus');
  void s2;

  // descargas
  await call('mcpSet', { mcpConfirmTrusted: [] });
  await tool('click', { tab_id: tab, selector: '#dl' });
  const wd = await tool('wait_download', { timeout_ms: 15000 });
  check('wait_download', wd.json && wd.json.state === 'completed' && /informe/.test(wd.json.filename), wd.text);
  const ld = await tool('list_downloads');
  check('list_downloads', /informe/.test(ld.text));

  // árbol de accesibilidad
  const ax = await tool('snapshot', { tab_id: tab, mode: 'accessibility' });
  const axRef = refOf(ax.text, 'button "Confirmar"');
  check('snapshot de accesibilidad', /button "Pagar ahora"/.test(ax.text) && axRef, ax.text.slice(0, 120));
  await tool('click', { tab_id: tab, ref: axRef });
  await tool('handle_dialog', { tab_id: tab, accept: true });
  check('clic por ref de accesibilidad', (await out(tab)) === 'confirm:true');

  // ¿salir de esta página?
  await tool('navigate', { tab_id: tab, url: `http://127.0.0.1:${PORT}/salir` });
  await tool('type', { tab_id: tab, selector: '#t', text: 'cambios' });
  const nav1 = await tool('navigate', { tab_id: tab, url: `http://127.0.0.1:${PORT}/form` });
  check('salir con cambios: el agente recibe el aviso', /confirmar antes de salir/.test(nav1.text) && /\/salir/.test(nav1.text), JSON.stringify(nav1.text));
  await tool('handle_dialog', { tab_id: tab, accept: true });
  const nav2 = await tool('navigate', { tab_id: tab, url: `http://127.0.0.1:${PORT}/form` });
  check('tras handle_dialog se puede salir', /\/form/.test(nav2.text), nav2.text.slice(0, 120));

  // ask_user + wait_user
  const ask = await tool('ask_user', { message: 'Resuelve el captcha, por favor', tab_id: tab, wait_s: 1 });
  check('ask_user sin respuesta: waiting', ask.json && ask.json.state === 'waiting');
  const shown = await pending();
  check('la barra del agente muestra la pregunta', shown.length === 1 && shown[0].kind === 'ask' && !(await ui("document.getElementById('agentbar').hidden")));
  await call('agentAnswer', shown[0].id, { ok: true, text: 'hecho' });
  const wu = await tool('wait_user', { id: ask.json.id });
  check('wait_user devuelve la respuesta', wu.json && wu.json.done === true && wu.json.text === 'hecho');

  // historial
  const hist = await call('agentHistory', { limit: 500 });
  const pwEntry = hist.rows.find((e) => e.tool === 'type' && e.args && /oculto/.test(e.args.text || ''));
  check('historial registra las acciones', hist.total > 20 && hist.rows.some((e) => e.tool === 'drag'));
  check('historial no guarda la contraseña', pwEntry && !JSON.stringify(hist.rows).includes('clave-super-secreta'));

  // puente stdio (el mismo código que «Kapsula.exe --mcp-stdio»)
  const bridge = spawn(process.execPath, ['-e', `require(${JSON.stringify(path.join(__dirname, '..', '..', 'src', 'main', 'mcp-stdio.js'))}).run(${JSON.stringify(app.getPath('userData'))}, () => process.exit(0))`], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  await call('flushSettings').catch(() => {});
  await sleep(700);
  let buf = '';
  const replies = [];
  bridge.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { replies.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
  });
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'stdio', version: '1' } } }) + '\n');
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_tabs', arguments: {} } }) + '\n');
  const end = Date.now() + 8000;
  while (replies.length < 2 && Date.now() < end) await sleep(100);
  bridge.stdin.end();
  const listReply = replies.find((r) => r.id === 2);
  check('puente stdio: initialize y list_tabs', replies.find((r) => r.id === 1)?.result?.serverInfo?.name === 'kapsula' && /form/.test(listReply?.result?.content?.[0]?.text || ''), JSON.stringify(replies).slice(0, 200));
}
