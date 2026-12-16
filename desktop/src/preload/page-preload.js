'use strict';
// Se ejecuta en cada marco de las páginas, aislado del código de la página:
//  1. Informa qué enlace tocó el usuario (para distinguir enlaces reales de ventanas emergentes).
//  2. Ejecuta los scripts de usuario de Kapsula que correspondan a esta página.
const { ipcRenderer, webFrame } = require('electron');

function report(e) {
  if (!e.isTrusted) return;
  const path = e.composedPath ? e.composedPath() : [];
  for (const el of path) {
    if (el && el.tagName === 'A' && el.href) {
      ipcRenderer.send('kapsula:link-click', String(el.href));
      return;
    }
  }
  ipcRenderer.send('kapsula:link-click', '');
}
window.addEventListener('click', report, true);
window.addEventListener('auxclick', report, true);

// ------------------------------------------------------------------ scripts de usuario
const isTop = window === window.top;
let scripts = [];
if (/^https?:/.test(location.href)) {
  try {
    scripts = ipcRenderer.sendSync('kapsula:scripts-for', location.href, isTop) || [];
  } catch {
    scripts = [];
  }
}

if (scripts.length) {
  const secret = 'k' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const commands = new Map();
  const reply = (id, ok, value) =>
    document.dispatchEvent(new CustomEvent(secret + '-res', { detail: JSON.stringify({ id, ok, value }) }));

  // Peticiones que hacen los scripts aislados a través de eventos con nombre secreto.
  document.addEventListener(secret + '-req', async (e) => {
    let msg;
    try {
      msg = JSON.parse(e.detail);
    } catch {
      return;
    }
    const { id, sid, type, args } = msg;
    try {
      switch (type) {
        case 'set':
          ipcRenderer.send('kapsula:script-value', sid, args[0], args[1]);
          break;
        case 'error':
          ipcRenderer.send('kapsula:script-error', sid, args[0]);
          break;
        case 'menu':
          commands.set(args[0], sid);
          ipcRenderer.send('kapsula:script-menu', sid, args[0], args[1]);
          break;
        case 'fetch':
          reply(id, true, await ipcRenderer.invoke('kapsula:script-fetch', sid, args[0], args[1]));
          break;
        default:
          ipcRenderer.send('kapsula:script-action', sid, type, args);
      }
    } catch (err) {
      if (id) reply(id, false, String((err && err.message) || err));
    }
  });
  ipcRenderer.on('kapsula:script-command', (_e, cmdId) => {
    document.dispatchEvent(new CustomEvent(secret + '-cmd', { detail: String(cmdId) }));
  });

  const run = (s) => {
    try {
      if (s.mode === 'page') {
        webFrame.executeJavaScript(`try{${s.code}\n}catch(e){console.error('[Kapsula script ${JSON.stringify(s.name).slice(1, -1)}]',e)}`).catch(() => {});
      } else {
        webFrame.executeJavaScriptInIsolatedWorld(s.world, [{ code: buildIsolated(s, secret), url: 'kapsula-script://' + encodeURIComponent(s.name) }]).catch(() => {});
      }
    } catch (err) {
      ipcRenderer.send('kapsula:script-error', s.id, String(err));
    }
  };
  const byTime = (t) => scripts.filter((s) => s.runAt === t).forEach(run);
  byTime('start');
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => byTime('ready'), { once: true });
  else byTime('ready');
  if (document.readyState === 'complete') byTime('load');
  else window.addEventListener('load', () => byTime('load'), { once: true });
  if (isTop) ipcRenderer.send('kapsula:scripts-ran', scripts.map((s) => s.id));
}

/** Envuelve el código del script con la API `kapsula` para ejecutarlo en un mundo aislado. */
function buildIsolated(s, secret) {
  const api = `
const kapsula = (() => {
  const SID = ${JSON.stringify(s.id)}, EV = ${JSON.stringify(secret)};
  const values = ${JSON.stringify(s.values || {})};
  let seq = 0; const pending = new Map(); const cmds = new Map();
  const send = (type, args, wait) => {
    const id = wait ? ++seq : 0;
    const p = wait ? new Promise((res, rej) => pending.set(id, { res, rej })) : undefined;
    document.dispatchEvent(new CustomEvent(EV + '-req', { detail: JSON.stringify({ id, sid: SID, type, args }) }));
    return p;
  };
  document.addEventListener(EV + '-res', (e) => {
    let m; try { m = JSON.parse(e.detail); } catch { return; }
    const p = pending.get(m.id); if (!p) return; pending.delete(m.id);
    m.ok ? p.res(m.value) : p.rej(new Error(m.value));
  });
  document.addEventListener(EV + '-cmd', (e) => { const f = cmds.get(e.detail); if (f) try { f(); } catch (err) { console.error(err); } });
  const clone = (v) => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  return Object.freeze({
    info: Object.freeze({ script: ${JSON.stringify(s.name)}, url: location.href, container: ${JSON.stringify(s.containerName || 'Sin contenedor')} }),
    css(text) {
      const el = document.createElement('style'); el.textContent = String(text);
      (document.head || document.documentElement).appendChild(el); return el;
    },
    storage: Object.freeze({
      get(key, def) { return key in values ? clone(values[key]) : def; },
      set(key, value) { values[key] = clone(value); send('set', [String(key), values[key]]); },
      remove(key) { delete values[key]; send('set', [String(key), undefined]); },
      keys() { return Object.keys(values); },
    }),
    async fetch(url, opts = {}) {
      const r = await send('fetch', [String(new URL(url, location.href)), { method: opts.method, headers: opts.headers, body: opts.body == null ? undefined : String(opts.body) }], true);
      return { ...r, json() { return JSON.parse(r.text); } };
    },
    notify(text) { send('notify', [String(text)]); },
    openTab(url) { send('openTab', [String(new URL(url, location.href))]); },
    copy(text) { send('copy', [String(text)]); },
    menu(name, fn) { const id = SID + ':' + (cmds.size + 1); cmds.set(id, fn); send('menu', [id, String(name)]); },
    waitFor(selector, timeout = 15000) {
      return new Promise((res, rej) => {
        const found = document.querySelector(selector); if (found) return res(found);
        const obs = new MutationObserver(() => { const el = document.querySelector(selector); if (el) { obs.disconnect(); res(el); } });
        obs.observe(document.documentElement, { childList: true, subtree: true });
        setTimeout(() => { obs.disconnect(); rej(new Error('No apareció ' + selector)); }, timeout);
      });
    },
    log: (...a) => console.log('[' + ${JSON.stringify(s.name)} + ']', ...a),
  });
})();`;
  return `(async () => {${api}
try {
${s.code}
} catch (e) {
  console.error('[Kapsula script]', e);
  document.dispatchEvent(new CustomEvent(${JSON.stringify(secret)} + '-req', { detail: JSON.stringify({ id: 0, sid: ${JSON.stringify(s.id)}, type: 'error', args: [String(e && e.stack || e)] }) }));
}
})();`;
}

// ------------------------------------------------------------------ guiones: grabar acciones
// Solo mientras el usuario graba un guion en esta pestaña. Se registran clics, texto escrito
// (las contraseñas nunca: solo se marca que ahí va una), opciones elegidas y Enter.
if (isTop && /^https?:/.test(location.href)) {
  let rec = false;
  try {
    rec = !!ipcRenderer.sendSync('kapsula:rec-state');
  } catch {
    rec = false;
  }
  ipcRenderer.on('kapsula:rec', (_e, on) => (rec = !!on));
  const unique = (sel) => {
    try {
      return document.querySelectorAll(sel).length === 1;
    } catch {
      return false;
    }
  };
  const generated = (s) => /\d{4,}|[a-f0-9]{8,}|^(ember|react|mui|radix|:r)/i.test(s);
  const attrSel = (el, a) => `${el.tagName.toLowerCase()}[${a}="${CSS.escape(el.getAttribute(a))}"]`;
  const selectorFor = (el) => {
    if (el.id && !generated(el.id) && unique('#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id);
    for (const a of ['data-testid', 'data-test', 'data-qa', 'data-cy', 'name', 'aria-label', 'placeholder']) {
      if (el.hasAttribute(a) && el.getAttribute(a) && el.getAttribute(a).length < 80 && unique(attrSel(el, a))) return attrSel(el, a);
    }
    if (el.tagName === 'A' && el.getAttribute('href') && el.getAttribute('href').length < 150 && unique(attrSel(el, 'href'))) return attrSel(el, 'href');
    const parts = [];
    let cur = el;
    for (let depth = 0; cur && cur.nodeType === 1 && cur !== document.documentElement && depth < 6; depth++) {
      if (cur.id && !generated(cur.id) && unique('#' + CSS.escape(cur.id))) {
        parts.unshift('#' + CSS.escape(cur.id));
        break;
      }
      const tag = cur.tagName.toLowerCase();
      const same = cur.parentElement ? [...cur.parentElement.children].filter((x) => x.tagName === cur.tagName) : [];
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(cur) + 1})` : tag);
      const sel = parts.join(' > ');
      if (unique(sel)) return sel;
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  };
  const labelOf = (el) => (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const textLike = (el) => el.matches && (el.matches('textarea,[contenteditable=""],[contenteditable=true]') || (el.tagName === 'INPUT' && !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/i.test(el.type)));
  const send = (step) => ipcRenderer.send('kapsula:rec-step', step);
  document.addEventListener('click', (e) => {
    if (!rec || !e.isTrusted) return;
    const target = e.composedPath ? e.composedPath()[0] : e.target;
    if (!target || target.nodeType !== 1) return;
    if (textLike(target) || target.tagName === 'SELECT' || target.tagName === 'OPTION') return;
    if (target.tagName === 'INPUT' && /^(checkbox|radio)$/i.test(target.type)) return send({ type: 'check', selector: selectorFor(target), checked: target.checked });
    const el = target.closest('a,button,[role=button],[role=link],[role=menuitem],[role=tab],[role=option],input,label,summary,[onclick]') || target;
    send({ type: 'click', selector: selectorFor(el), text: labelOf(el) });
  }, true);
  document.addEventListener('input', (e) => {
    if (!rec || !e.isTrusted) return;
    const el = e.target;
    if (!textLike(el)) return;
    const secret = el.type === 'password' || /cc-|card|cvc|cvv/i.test(el.autocomplete || '') ;
    send({ type: 'type', selector: selectorFor(el), secret, value: secret ? '' : el.isContentEditable ? el.innerText : el.value });
  }, true);
  document.addEventListener('change', (e) => {
    if (!rec || !e.isTrusted || e.target.tagName !== 'SELECT') return;
    send({ type: 'select', selector: selectorFor(e.target), value: e.target.value });
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!rec || !e.isTrusted || e.key !== 'Enter' || e.isComposing) return;
    if (textLike(e.target) && e.target.tagName !== 'TEXTAREA') send({ type: 'press', key: 'Enter' });
  }, true);
}
