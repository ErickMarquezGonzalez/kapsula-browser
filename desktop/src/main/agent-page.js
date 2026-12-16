'use strict';
// Scripts que el agente ejecuta dentro de las páginas. En el marco principal corren en un mundo
// aislado (la página no ve las referencias); en iframes de otro sitio, en el mundo de ese marco
// (Electron no ofrece mundos aislados en subframes).

const HELPERS = `
const __kVis = (el) => { const r = el.getBoundingClientRect(); const s = el.ownerDocument.defaultView.getComputedStyle(el);
  return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
const __kSel = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=option],[role=switch],[role=combobox],[role=textbox],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
const __kName = (el) => (el.getAttribute('aria-label') || el.innerText || el.value || el.placeholder || el.title || el.alt || el.name || '').replace(/\\s+/g, ' ').trim().slice(0, 100);
const __kInfo = (el) => {
  const form = el.form || el.closest('form');
  const isSubmit = (el.tagName === 'BUTTON' && (el.getAttribute('type') || 'submit') === 'submit' && !!form) || (el.tagName === 'INPUT' && /^(submit|image)$/.test(el.type));
  return { tag: el.tagName, type: el.type || '', label: __kName(el).slice(0, 80), password: el.type === 'password', isSubmit, inForm: !!form,
    formPassword: !!form && !!form.querySelector('input[type=password]'),
    formCard: !!form && !!form.querySelector('[autocomplete^="cc-"],input[name*="card" i],input[name*="tarjeta" i],input[name*="cvv" i],input[name*="cvc" i]'),
    editable: el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) };
};
const __kWalk = (doc, ox, oy, depth, prefix, base, refs, out, cross) => {
  for (const el of doc.querySelectorAll(__kSel)) {
    if (refs.length >= 500 || !__kVis(el)) continue;
    const role = el.getAttribute('role') || (el.tagName === 'A' ? 'link' : el.tagName === 'INPUT' ? (el.type || 'text') : el.tagName.toLowerCase());
    const name = __kName(el);
    refs.push({ el, ox, oy });
    let line = prefix + '[' + (base + refs.length) + '] ' + role + (name ? ' "' + name + '"' : '');
    if (el.tagName === 'A') line += ' -> ' + el.href.slice(0, 120);
    if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA') && el.value && el.type !== 'password') line += ' value="' + String(el.value).slice(0, 60) + '"';
    if (el.tagName === 'SELECT') line += ' = "' + (el.selectedOptions[0]?.text || '').trim().slice(0, 40) + '" (' + el.options.length + ' opciones: usa select_option)';
    if (el.type === 'file') line += ' (archivo: usa upload_file)';
    if (el.type === 'checkbox' || el.type === 'radio') line += el.checked ? ' (marcado)' : ' (sin marcar)';
    if (el.disabled) line += ' (deshabilitado)';
    out.push(line);
  }
  if (depth > 4) return;
  const frames = [...doc.querySelectorAll('iframe,frame')];
  frames.forEach((f, idx) => {
    if (!__kVis(f)) return;
    const r = f.getBoundingClientRect();
    const fx = ox + r.left + f.clientLeft, fy = oy + r.top + f.clientTop;
    let d = null;
    try { d = f.contentDocument; } catch (e) { d = null; }
    if (d && d.documentElement) {
      out.push(prefix + '— iframe ' + (f.src || '(mismo sitio)').slice(0, 100));
      __kWalk(d, fx, fy, depth + 1, prefix + '  ', base, refs, out, cross);
    } else if (cross && depth === 0) cross.push({ idx, src: f.src || '', name: f.name || '' });
  });
};
const __kFind = (refsName, ref, selector, text) => {
  let r = null;
  if (ref != null) r = (window[refsName] || [])[ref - 1] || null;
  else if (selector) { const el = document.querySelector(selector); r = el ? { el, ox: 0, oy: 0 } : null; }
  else if (text) {
    const t = text.toLowerCase();
    const cands = [...document.querySelectorAll('a,button,[role=button],[role=link],[role=tab],[role=menuitem],input[type=submit],input[type=button],label,summary,[onclick]')];
    const el = cands.find((e) => __kName(e).toLowerCase() === t) || cands.find((e) => __kName(e).toLowerCase().includes(t)) || null;
    r = el ? { el, ox: 0, oy: 0 } : null;
  }
  return r && r.el.isConnected ? r : null;
};
`;

const SNAPSHOT_TOP = `(() => { ${HELPERS}
  const refs = [], out = [], cross = [];
  __kWalk(document, 0, 0, 0, '', 0, refs, out, cross);
  window.__kapsulaRefs = refs;
  return { header: 'URL: ' + location.href + '\\nTítulo: ' + document.title + '\\nDesplazamiento: ' + Math.round(scrollY) + ' / ' + Math.max(0, document.documentElement.scrollHeight - innerHeight),
    text: out.join('\\n'), count: refs.length, cross };
})()`;

const SNAPSHOT_FRAME = (base) => `(() => { ${HELPERS}
  const refs = [], out = [];
  __kWalk(document, 0, 0, 1, '  ', ${base}, refs, out, null);
  window.__kapsulaFrameRefs = refs;
  return { text: out.join('\\n'), count: refs.length };
})()`;

/** Ubica un elemento, lo trae a la vista y devuelve su centro (en px CSS del marco) e información. */
const LOCATE = (refsName, ref, selector, text) => `(() => { ${HELPERS}
  const r = __kFind(${JSON.stringify(refsName)}, ${JSON.stringify(ref ?? null)}, ${JSON.stringify(selector ?? null)}, ${JSON.stringify(text ?? null)});
  if (!r) return null;
  r.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  // Dentro de iframes del mismo sitio, la posición del iframe puede cambiar al desplazar.
  let ox = 0, oy = 0, w = r.el.ownerDocument.defaultView;
  while (w && w !== window && w.frameElement) { const fe = w.frameElement; const fr = fe.getBoundingClientRect(); ox += fr.left + fe.clientLeft; oy += fr.top + fe.clientTop; w = w.parent; }
  const b = r.el.getBoundingClientRect();
  return { x: ox + b.left + b.width / 2, y: oy + b.top + b.height / 2, ...__kInfo(r.el) };
})()`;

/** Posición actual del iframe número idx del documento principal (para refs dentro de iframes de otro sitio). */
const FRAME_OFFSET = (idx) => `(() => {
  const f = document.querySelectorAll('iframe,frame')[${Number(idx)}];
  if (!f) return null;
  f.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  const r = f.getBoundingClientRect();
  return { x: r.left + f.clientLeft, y: r.top + f.clientTop };
})()`;

/** Marca el <input type=file> del elemento indicado (o el único de la página) para encontrarlo por CDP. */
const MARK_FILE_INPUT = (refsName, ref, selector, nonce) => `(() => { ${HELPERS}
  const r = __kFind(${JSON.stringify(refsName)}, ${JSON.stringify(ref ?? null)}, ${JSON.stringify(selector ?? null)}, null);
  let input = null;
  if (r) {
    const el = r.el;
    if (el.tagName === 'INPUT' && el.type === 'file') input = el;
    else input = el.querySelector?.('input[type=file]') || el.control || (el.closest('label') && el.closest('label').querySelector('input[type=file]')) || null;
    if (input && input.type !== 'file') input = null;
  }
  if (!input && ${JSON.stringify(ref ?? null)} == null && !${JSON.stringify(selector ?? null)}) {
    const all = document.querySelectorAll('input[type=file]');
    if (all.length === 1) input = all[0];
  }
  if (!input) return null;
  input.setAttribute('data-kapsula-upload', ${JSON.stringify(nonce)});
  return { multiple: input.multiple, accept: input.accept || '' };
})()`;

const UNMARK_FILE_INPUT = (nonce) => `(() => { for (const el of document.querySelectorAll('[data-kapsula-upload="${nonce}"]')) el.removeAttribute('data-kapsula-upload'); })()`;

/** Elige una opción de un <select> por valor o por texto, como lo haría el usuario (eventos input y change). */
const SELECT_OPTION = (refsName, ref, selector, value, label) => `(() => { ${HELPERS}
  const r = __kFind(${JSON.stringify(refsName)}, ${JSON.stringify(ref ?? null)}, ${JSON.stringify(selector ?? null)}, null);
  if (!r) return { error: 'No encontré el elemento. Vuelve a llamar a snapshot.' };
  const el = r.el;
  if (el.tagName !== 'SELECT') return { error: 'No es una lista <select>: ábrela con click y elige la opción con click.' };
  const value = ${JSON.stringify(value ?? null)}, label = ${JSON.stringify(label ?? null)};
  const opts = [...el.options];
  const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
  const o = (value != null ? opts.find((x) => x.value === value) : null) || (label != null ? (opts.find((x) => norm(x.text) === norm(label)) || opts.find((x) => norm(x.text).includes(norm(label)))) : null);
  if (!o) return { error: 'Esa opción no existe', options: opts.slice(0, 50).map((x) => ({ value: x.value, text: x.text.trim() })) };
  el.focus();
  el.value = o.value;
  o.selected = true;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return { selected: o.text.trim(), value: o.value, info: __kInfo(el) };
})()`;

/** Información de un elemento resuelto por CDP (modo accesibilidad), para las confirmaciones. */
const INFO_FN = `function () { const el = this.nodeType === 1 ? this : this.parentElement; if (!el) return null; ${HELPERS} return __kInfo(el); }`;

// Palabras de botones que suelen tener consecuencias (pagar, publicar, borrar…). Sin «aceptar» ni
// «iniciar sesión»: aparecen en avisos de cookies y accesos normales.
const SENSITIVE = /(?:^|[^\p{L}])(pagar|pago|comprar|compra|checkout|pay|buy|purchase|order|pedido|ordenar|enviar|send|submit|publicar|post|tweet|twittear|borrar|eliminar|delete|remove|vaciar|transferir|transfer|donar|donate|suscrib\p{L}*|subscribe|contratar|reservar|book|firmar|cancelar suscripción|unsubscribe|desactivar cuenta|deactivate)(?:$|[^\p{L}])/iu;
const isSensitiveLabel = (s) => SENSITIVE.test(String(s || ''));

module.exports = { isSensitiveLabel, SNAPSHOT_TOP, SNAPSHOT_FRAME, LOCATE, FRAME_OFFSET, MARK_FILE_INPUT, UNMARK_FILE_INPUT, SELECT_OPTION, INFO_FN };
