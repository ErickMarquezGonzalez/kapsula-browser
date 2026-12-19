'use strict';
/* global kapsula, icon, CONTAINER_ICONS, CONTAINER_COLORS */
// Interfaz de Kapsula (barra de pestañas, direcciones, menús y paneles). Sin frameworks.

const $ = (s, root = document) => root.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const call = (m, ...a) => kapsula.call(m, ...a);

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k.startsWith('--')) el.style.setProperty(k, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
const ic = (name) => {
  const t = document.createElement('template');
  t.innerHTML = icon(name);
  return t.content.firstChild;
};

const S = {
  info: null,
  data: null,
  tabs: { tabs: [], selectedId: null },
  panel: null, // pantalla completa abierta (contenedores, historial…)
  panelArg: null,
  adblock: { state: 'loading', message: '' },
  mcp: null,
  editingAddress: false,
};
const sel = () => S.tabs.tabs.find((t) => t.id === S.tabs.selectedId) || null;
const containerOf = (id) => S.data.containers.find((c) => c.id === id) || null;

function look(tab) {
  if (!tab) return { name: 'Sin contenedor', color: '#55636A', icon: 'block' };
  if (tab.private) return { name: 'Privada', color: '#9059FF', icon: 'private' };
  const c = containerOf(tab.containerId);
  return c ? { name: c.name, color: c.color, icon: c.icon } : { name: 'Sin contenedor', color: '#55636A', icon: 'block' };
}
const lookOf = (cid, priv) => look({ containerId: cid, private: priv });

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// ------------------------------------------------------------------ notificaciones
function toast(msg) {
  const el = h('div', { class: 'toast' }, msg);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 3200);
}

// ------------------------------------------------------------------ capas sobre la página
// La página es una vista nativa encima de la interfaz: para mostrar menús encima se toma una
// captura, se muestra difuminada detrás y se oculta la vista mientras la capa está abierta.
let overlayCount = 0;
async function overlayOn() {
  overlayCount++;
  if (overlayCount > 1) return;
  if (!S.panel) {
    const shot = await call('snapshot');
    const img = $('#snapshot');
    if (shot && overlayCount > 0) {
      img.src = shot;
      img.hidden = false;
    }
  }
  if (overlayCount > 0) await call('overlay', true);
}
function overlayOff() {
  overlayCount = Math.max(0, overlayCount - 1);
  if (overlayCount) return;
  $('#snapshot').hidden = true;
  $('#snapshot').removeAttribute('src');
  syncOverlay();
}
function syncOverlay() {
  call('overlay', overlayCount > 0 || !!S.panel);
}

const layers = [];
function openLayer(el, { dark = false, onClose } = {}) {
  const scrim = h('div', { class: 'scrim' + (dark ? ' dark' : '') });
  const entry = { scrim, el, onClose };
  scrim.addEventListener('mousedown', () => closeLayer(entry));
  $('#layer').append(scrim, el);
  layers.push(entry);
  overlayOn();
  return entry;
}
function closeLayer(entry) {
  const i = layers.indexOf(entry || layers[layers.length - 1]);
  if (i < 0) return;
  const [e] = layers.splice(i, 1);
  e.scrim.remove();
  e.el.remove();
  overlayOff();
  e.onClose?.();
}
function closeAllLayers() {
  while (layers.length) closeLayer();
}

/** Menú desplegable junto a un elemento. items: {label, icon, key, onClick, disabled} | 'sep' | {header} | {node} */
function menu(anchor, items, { align = 'left', width } = {}) {
  const m = h('div', { class: 'menu' });
  if (width) m.style.width = width + 'px';
  let entry;
  for (const it of items) {
    if (!it) continue;
    if (it === 'sep') m.append(h('div', { class: 'sep' }));
    else if (it.header) m.append(h('div', { class: 'mh' }, it.header));
    else if (it.node) m.append(it.node);
    else {
      const row = h('div', { class: 'mi' + (it.disabled ? ' disabled' : ''), onclick: () => {
        closeLayer(entry);
        it.onClick?.();
      } }, it.icon ? (typeof it.icon === 'string' ? ic(it.icon) : it.icon) : h('span', { style: { width: '17px' } }), h('span', {}, it.label), it.key ? h('span', { class: 'k' }, it.key) : null);
      if (it.color) row.querySelector('svg')?.style.setProperty('color', it.color);
      m.append(row);
    }
  }
  entry = openLayer(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth;
  let left = align === 'right' ? r.right - mw : r.left;
  left = Math.max(6, Math.min(left, innerWidth - mw - 6));
  m.style.left = left + 'px';
  m.style.top = Math.min(r.bottom + 4, innerHeight - m.offsetHeight - 6) + 'px';
  return entry;
}

function dialog({ title, body, actions = [], dark = true, onClose, width }) {
  const d = h('div', { class: 'dialog' }, title ? h('h2', {}, title) : null, body);
  if (width) d.style.width = `min(${width}px, 94vw)`;
  let entry;
  if (actions.length) {
    d.append(h('div', { class: 'actions' }, ...actions.map((a) => h('button', { class: 'btn ' + (a.cls || ''), onclick: async () => {
      if ((await a.onClick?.()) === false) return;
      closeLayer(entry);
    } }, a.icon ? ic(a.icon) : null, a.label))));
  }
  entry = openLayer(d, { dark, onClose });
  setTimeout(() => d.querySelector('input,textarea,select')?.focus(), 30);
  return entry;
}

function confirmDialog(title, text, okLabel = 'Aceptar', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    dialog({
      title,
      body: h('p', {}, text),
      onClose: () => !done && resolve(false),
      actions: [
        { label: 'Cancelar', onClick: () => { done = true; resolve(false); } },
        { label: okLabel, cls: danger ? 'danger solid' : 'primary', onClick: () => { done = true; resolve(true); } },
      ],
    });
  });
}

function containerPicker(anchor, { title, onPick, showNone = true, showPrivate = true, current } = {}) {
  const items = [];
  if (title) items.push({ header: title });
  if (showNone) items.push({ label: 'Sin contenedor', icon: 'block', color: '#55636A', onClick: () => onPick(null, false), key: current === null ? '✓' : '' });
  for (const c of S.data.containers) items.push({ label: c.name, icon: c.icon, color: c.color, onClick: () => onPick(c.id, false), key: current === c.id ? '✓' : '' });
  if (showPrivate) items.push('sep', { label: 'Pestaña privada', icon: 'private', color: '#9059FF', onClick: () => onPick(null, true) });
  items.push('sep', { label: 'Administrar contenedores', icon: 'containers', onClick: () => openPanel('containers') });
  return menu(anchor, items);
}

// ------------------------------------------------------------------ barra de pestañas
let dragId = null;
const spaces = () => S.data?.settings.spaces?.length ? S.data.settings.spaces : [{ id: 'principal', name: 'Principal', color: '#37ADFF' }];
const currentSpace = () => spaces().find((x) => x.id === S.tabs.currentSpace) || spaces()[0];
const visibleTabs = () => S.tabs.tabs.filter((t) => !t.spaceId || t.spaceId === currentSpace().id);

function renderSpaceButton() {
  const sp = currentSpace();
  const list = spaces();
  const b = $('#space-btn');
  b.style.setProperty('--sc', sp.color);
  b.replaceChildren(...[h('span', { class: 'dot' }), h('span', {}, sp.name), list.length > 1 ? h('span', { class: 'n' }, `${list.findIndex((x) => x.id === sp.id) + 1}/${list.length}`) : null].filter(Boolean));
}

function spaceMenu(anchor) {
  const t = sel();
  const items = [{ header: 'Espacios' }];
  spaces().forEach((sp, i) => {
    const n = S.tabs.tabs.filter((x) => (x.spaceId || spaces()[0].id) === sp.id).length;
    items.push({ label: `${sp.name}  ·  ${n}`, icon: h('span', { class: 'space-dot', '--sc': sp.color, style: { margin: '0 4px' } }), key: (sp.id === currentSpace().id ? '✓ ' : '') + (i < 9 ? `Ctrl+Alt+${i + 1}` : ''), onClick: () => call('switchSpace', sp.id) });
  });
  items.push('sep', { label: 'Nuevo espacio…', icon: 'add', onClick: () => editSpace(null) },
    { label: `Editar «${currentSpace().name}»…`, icon: 'edit', onClick: () => editSpace(currentSpace()) });
  if (spaces().length > 1) {
    items.push({ label: `Eliminar «${currentSpace().name}»`, icon: 'delete', onClick: async () => {
      const sp = currentSpace();
      if (await confirmDialog(`Eliminar el espacio «${sp.name}»`, `Sus pestañas pasan al espacio «${spaces().find((x) => x.id !== sp.id).name}». No se cierra ninguna.`, 'Eliminar', true)) call('deleteSpace', sp.id);
    } });
    if (t) items.push({ label: 'Mover esta pestaña a…', icon: 'swap', onClick: () => moveTabToSpace(anchor, t) });
  }
  items.push('sep', { label: S.data.settings.verticalTabs ? 'Pestañas arriba' : 'Pestañas verticales', icon: 'swap', onClick: () => setS('verticalTabs', !S.data.settings.verticalTabs) });
  menu(anchor, items, { width: 300 });
}

function moveTabToSpace(anchor, t) {
  menu(anchor, [{ header: 'Mover a…' }, ...spaces().filter((sp) => sp.id !== (t.spaceId || spaces()[0].id)).map((sp) => ({
    label: sp.name, icon: h('span', { class: 'space-dot', '--sc': sp.color, style: { margin: '0 4px' } }), onClick: () => call('moveToSpace', t.id, sp.id),
  }))]);
}

function editSpace(sp) {
  let color = sp?.color || CONTAINER_COLORS[(spaces().length + 1) % CONTAINER_COLORS.length];
  const name = h('input', { type: 'text', value: sp?.name || '', placeholder: 'Trabajo, Proyecto, Ocio…', maxlength: '40' });
  const pal = h('div', { class: 'palette' });
  const paint = () => pal.replaceChildren(...CONTAINER_COLORS.map((col) => h('button', { class: 'sw' + (col === color ? ' sel' : ''), '--c': col, onclick: () => {
    color = col;
    paint();
  } })));
  paint();
  const cont = h('select', {}, h('option', { value: '' }, 'El que elija cada vez (sin contenedor)'), ...S.data.containers.filter((c) => !c.temporary).map((c) => h('option', { value: c.id, selected: sp?.containerId === c.id }, c.name)));
  dialog({
    title: sp ? 'Editar espacio' : 'Nuevo espacio',
    body: h('div', {}, h('p', { class: 'dim small' }, 'Un espacio es un grupo de pestañas: la barra muestra solo las del espacio actual. Cambia con el botón de la izquierda o Ctrl+Alt+número.'),
      h('label', { class: 'field' }, h('span', {}, 'nombre'), name), h('div', { class: 'field' }, h('span', {}, 'color'), pal),
      h('label', { class: 'field' }, h('span', {}, 'contenedor para pestañas nuevas'), cont)),
    actions: [{ label: 'Cancelar' }, { label: sp ? 'Guardar' : 'Crear', cls: 'primary', onClick: async () => {
      if (!name.value.trim()) return name.focus(), false;
      if (sp) await call('updateSpace', sp.id, { name: name.value, color, containerId: cont.value || null });
      else await call('createSpace', name.value, color, cont.value || null);
    } }],
  });
}

function renderTabs() {
  const vertical = !!S.data?.settings.verticalTabs;
  document.body.classList.toggle('vertical', vertical);
  $('#sidetabs').hidden = !vertical;
  $('#sidetabs').style.setProperty('--sidew', (S.data?.settings.sideTabsWidth || 240) + 'px');
  renderSpaceButton();
  const strip = vertical ? $('#sidelist') : $('#tabstrip');
  (vertical ? $('#tabstrip') : $('#sidelist')).replaceChildren();
  const now = Date.now();
  const shown = visibleTabs();
  strip.replaceChildren(...shown.map((t) => {
    const lk = look(t);
    const fav = h('span', { class: 'fav' });
    if (t.favicon && !t.loading) {
      const img = h('img', { src: t.favicon, alt: '' });
      img.onerror = () => img.replaceWith(ic(lk.icon));
      fav.append(img);
    } else fav.append(ic(t.url ? 'globe' : lk.icon));
    fav.querySelector('svg')?.style.setProperty('color', lk.color);
    const title = t.title || (t.url ? hostOf(t.url) || t.url : 'Nueva pestaña');
    const agent = t.agentAt && now - t.agentAt < 20000;
    const el = h('div', {
      class: 'tab' + (t.id === S.tabs.selectedId ? ' active' : '') + (t.loading ? ' loading' : ''),
      '--tc': t.private || t.containerId ? lk.color : 'transparent',
      title: `${title}\n${lk.name}${t.url ? '\n' + t.url : ''}`,
      draggable: 'true',
      role: 'tab',
      onmousedown: (e) => {
        if (e.button === 0) call('selectTab', t.id);
        if (e.button === 1) e.preventDefault();
      },
      onauxclick: (e) => e.button === 1 && call('closeTab', t.id),
      oncontextmenu: (e) => {
        e.preventDefault();
        tabMenu(el, t);
      },
      ondragstart: (e) => {
        dragId = t.id;
        el.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
      },
      ondragend: () => {
        dragId = null;
        el.classList.remove('dragging');
        document.querySelectorAll('.drop-before').forEach((x) => x.classList.remove('drop-before'));
      },
      ondragover: (e) => {
        if (!dragId) return;
        e.preventDefault();
        el.classList.add('drop-before');
      },
      ondragleave: () => el.classList.remove('drop-before'),
      ondrop: (e) => {
        e.preventDefault();
        const to = shown.findIndex((x) => x.id === t.id);
        const from = shown.findIndex((x) => x.id === dragId);
        if (dragId && from !== to) call('moveTab', dragId, from < to ? to - 1 : to);
      },
    }, fav, t.rastro ? h('span', { class: 'rec-dot', title: 'Rastro está grabando esta pestaña' }) : null, h('span', { class: 'title' }, (agent ? '🤖 ' : '') + title),
    t.audible || t.muted ? h('span', { class: 'audio', title: t.muted ? 'Activar sonido' : 'Silenciar', onmousedown: (e) => {
      e.stopPropagation();
      call('mute', t.id, !t.muted);
    } }, ic(t.muted ? 'mute' : 'volume')) : null,
    h('button', { class: 'close', title: 'Cerrar (Ctrl+W)', onmousedown: (e) => e.stopPropagation(), onclick: (e) => {
      e.stopPropagation();
      call('closeTab', t.id);
    } }, ic('close')));
    return el;
  }));
  strip.querySelector('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function tabMenu(anchor, t) {
  menu(anchor, [
    { label: 'Recargar', icon: 'reload', onClick: () => call('reload', t.id) },
    { label: 'Duplicar', icon: 'copy', onClick: () => call('duplicateTab', t.id), disabled: !t.url },
    { label: t.muted ? 'Activar sonido' : 'Silenciar pestaña', icon: t.muted ? 'volume' : 'mute', onClick: () => call('mute', t.id, !t.muted) },
    { label: 'Reabrir en otro contenedor…', icon: 'swap', onClick: () => containerPicker(anchor, { title: 'Reabrir en…', current: t.private ? undefined : t.containerId, onPick: (cid, p) => call('reopenIn', t.id, cid, p) }) },
    spaces().length > 1 ? { label: 'Mover a otro espacio…', icon: 'swap', onClick: () => moveTabToSpace(anchor, t) } : { label: 'Nuevo espacio con esta pestaña…', icon: 'add', onClick: () => editSpace(null) },
    'sep',
    { label: 'Cerrar pestaña', icon: 'close', key: 'Ctrl+W', onClick: () => call('closeTab', t.id) },
    { label: 'Cerrar las demás', onClick: () => call('closeOthers', t.id), disabled: visibleTabs().length < 2 },
    { label: 'Reabrir pestaña cerrada', key: 'Ctrl+Mayús+T', onClick: () => call('reopenClosed'), disabled: !S.tabs.canReopenClosed },
  ]);
}

// ------------------------------------------------------------------ paleta de comandos (Ctrl+K)
function paletteCommands() {
  const t = sel();
  const hasPage = !!t?.url && /^https?:/.test(t.url);
  const cmd = (group, title, run, o = {}) => ({ group, title, run, ...o });
  const out = [];
  for (const x of S.tabs.tabs) {
    const sp = spaces().find((y) => y.id === x.spaceId);
    const lk = look(x);
    out.push(cmd('Pestañas', x.title || (x.url ? hostOf(x.url) : 'Nueva pestaña'), () => call('selectTab', x.id), { sub: [hostOf(x.url), lk.name, spaces().length > 1 ? sp?.name : null].filter(Boolean).join(' · '), icon: lk.icon, color: lk.color }));
  }
  out.push(cmd('Acciones', 'Nueva pestaña', () => call('newTab', {}), { icon: 'add', key: 'Ctrl+T' }),
    cmd('Acciones', 'Nueva pestaña privada', () => call('newTab', { private: true }), { icon: 'private', key: 'Ctrl+Mayús+N' }),
    cmd('Acciones', 'Nueva pestaña temporal', () => call('newTemporaryTab'), { icon: 'timer', key: 'Ctrl+Alt+T' }),
    cmd('Acciones', 'Reabrir pestaña cerrada', () => call('reopenClosed'), { icon: 'reload', key: 'Ctrl+Mayús+T' }));
  for (const c of S.data.containers) out.push(cmd('Contenedores', `Nueva pestaña en ${c.name}`, () => call('newTab', { containerId: c.id }), { icon: c.icon, color: c.color }));
  if (t) for (const c of S.data.containers) if (c.id !== t.containerId && !t.private) out.push(cmd('Contenedores', `Reabrir esta pestaña en ${c.name}`, () => call('reopenIn', t.id, c.id, false), { icon: 'swap', color: c.color }));
  spaces().forEach((sp, i) => out.push(cmd('Espacios', `Ir al espacio ${sp.name}`, () => call('switchSpace', sp.id), { icon: 'containers', color: sp.color, key: i < 9 ? `Ctrl+Alt+${i + 1}` : '' })));
  out.push(cmd('Espacios', 'Nuevo espacio…', () => editSpace(null), { icon: 'add' }));
  if (t && spaces().length > 1) for (const sp of spaces()) if (sp.id !== t.spaceId) out.push(cmd('Espacios', `Mover esta pestaña a ${sp.name}`, () => call('moveToSpace', t.id, sp.id), { icon: 'swap', color: sp.color }));
  if (hasPage) {
    out.push(cmd('Página', 'Recargar', () => call('reload', t.id), { icon: 'reload', key: 'F5' }),
      cmd('Página', 'Buscar en la página', () => openFind(), { icon: 'search', key: 'Ctrl+F' }),
      cmd('Página', 'Añadir o quitar de favoritos', () => toggleBookmark(), { icon: 'star', key: 'Ctrl+D' }),
      cmd('Página', 'Imprimir…', () => call('print', t.id), { icon: 'print', key: 'Ctrl+P' }),
      cmd('Página', 'Guardar página como…', () => call('savePage', t.id), { icon: 'save', key: 'Ctrl+S' }),
      cmd('Página', 'Limpiar este sitio (botón de fuego)', () => fireDialog({ mode: 'site' }), { icon: 'fire' }),
      cmd('Página', `Abrir siempre ${hostOf(t.url)} en un contenedor…`, () => containerPicker($('#btn-menu'), { title: `Abrir siempre ${hostOf(t.url)} en…`, showNone: false, showPrivate: false, onPick: (cid) => call('assignSite', t.id, cid) }), { icon: 'rules' }),
      cmd('Página', 'Herramientas de desarrollador', () => call('devtools', t.id), { icon: 'code', key: 'F12' }),
      cmd('Página', 'Guardar como PDF…', () => call('savePdf', t.id), { icon: 'save' }),
      cmd('Página', 'Medir rendimiento', () => openPanel('perf', 'run'), { icon: 'reload' }),
      cmd('Página', 'Emulación (dispositivo, red, CPU, tema)…', () => emulationDialog(), { icon: 'fullscreen' }),
      t.emulation ? cmd('Página', 'Quitar emulación', () => call('setEmulation', t.id, null), { icon: 'close' }) : null,
      S.tabs.recording ? cmd('Página', 'Detener grabación de acciones', () => stopRecordingDialog(), { icon: 'pause' }) : cmd('Página', 'Grabar acciones (guion)', () => call('recStart', t.id), { icon: 'play' }));
    for (const extra of window.KAPSULA_PAGE_COMMANDS || []) out.push(extra(t));
  }
  out.push(cmd('Abrir', 'Favoritos', () => openPanel('bookmarks'), { icon: 'bookmark', key: 'Ctrl+Mayús+B' }),
    cmd('Abrir', 'Historial', () => openPanel('history'), { icon: 'history', key: 'Ctrl+H' }),
    cmd('Abrir', 'Descargas', () => openPanel('downloads'), { icon: 'download', key: 'Ctrl+J' }),
    cmd('Abrir', 'Contenedores', () => openPanel('containers'), { icon: 'containers' }),
    cmd('Abrir', 'Reglas por dominio', () => openPanel('rules'), { icon: 'rules' }),
    cmd('Abrir', 'Scripts de usuario', () => openPanel('scripts'), { icon: 'script' }),
    cmd('Abrir', 'Guiones (acciones grabadas)', () => openPanel('macros'), { icon: 'script' }),
    cmd('Abrir', 'Interceptar: respuestas falsas y pausas', () => openPanel('interceptor'), { icon: 'pause' }),
    cmd('Abrir', 'Reenviar una petición (repetidor)', () => openPanel('repeater'), { icon: 'reload' }),
    cmd('Abrir', 'Agentes de IA (MCP)', () => openPanel('agent'), { icon: 'terminal' }),
    cmd('Abrir', 'Listas de filtros', () => openPanel('filters'), { icon: 'shield' }),
    cmd('Abrir', 'Ajustes', () => openPanel('settings'), { icon: 'settings', key: 'Ctrl+,' }),
    S.data.settings.rastroEnabled ? cmd('Abrir', 'Rastro (grabaciones)', () => openPanel('rastro'), { icon: 'history' }) : null,
    cmd('Ajustes', S.data.settings.verticalTabs ? 'Pestañas arriba' : 'Pestañas verticales', () => setS('verticalTabs', !S.data.settings.verticalTabs), { icon: 'swap' }),
    cmd('Ajustes', S.data.settings.adBlock ? 'Desactivar el bloqueador' : 'Activar el bloqueador', () => setS('adBlock', !S.data.settings.adBlock), { icon: 'shield' }),
    cmd('Ajustes', 'Exportar respaldo…', () => backupDialog('export'), { icon: 'save' }),
    cmd('Ajustes', 'Importar respaldo…', () => backupDialog('import'), { icon: 'folder' }),
    cmd('Ajustes', 'Limpiar este contenedor (botón de fuego)', () => fireDialog(), { icon: 'fire', key: 'Ctrl+Mayús+Supr' }));
  for (const b of S.data.bookmarks.slice(0, 300)) out.push(cmd('Favoritos', b.title || b.url, () => openUrl(b.url), { sub: hostOf(b.url), icon: 'star' }));
  return out.filter(Boolean);
}

/** Coincidencia aproximada: todas las letras en orden; puntúa inicios de palabra y seguidas. */
function fuzzy(text, q) {
  if (!q) return { score: 0, marks: [] };
  const t = text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const qq = q.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
  const direct = t.indexOf(qq);
  if (direct >= 0) return { score: 100 - direct + (direct === 0 || t[direct - 1] === ' ' ? 50 : 0), marks: [[direct, direct + qq.length]] };
  let score = 0;
  let last = -2;
  const marks = [];
  let pos = 0;
  for (const ch of qq) {
    if (ch === ' ') continue;
    const i = t.indexOf(ch, pos);
    if (i < 0) return null;
    score += i === last + 1 ? 5 : i === 0 || t[i - 1] === ' ' ? 4 : 1;
    marks.push([i, i + 1]);
    last = i;
    pos = i + 1;
  }
  return { score, marks };
}

function marked(text, marks) {
  if (!marks.length) return text;
  const out = [];
  let at = 0;
  for (const [a, b] of marks) {
    if (a > at) out.push(text.slice(at, a));
    out.push(h('mark', {}, text.slice(a, b)));
    at = b;
  }
  out.push(text.slice(at));
  return out;
}

let paletteOpen = null;
function openPalette() {
  if (paletteOpen) return;
  if (S.panel) closePanel();
  const all = paletteCommands();
  const input = h('input', { type: 'text', placeholder: 'Escribe un comando, una pestaña, un favorito o una dirección…', spellcheck: 'false' });
  const list = h('div', { class: 'palette-list' });
  const box = h('div', { class: 'palette-box' }, input, list);
  let items = [];
  let idx = 0;
  const run = (it) => {
    closeLayer(paletteOpen);
    setTimeout(() => it.run(), 30);
  };
  const paint = () => {
    const q = input.value.trim();
    let res;
    if (!q) res = all.filter((c) => c.group !== 'Favoritos').map((c) => ({ c, m: [] }));
    else {
      res = [];
      for (const c of all) {
        const f = fuzzy(c.title, q) || (c.sub && fuzzy(c.sub, q) && { score: fuzzy(c.sub, q).score / 2, marks: [] });
        if (f) res.push({ c, m: f.marks, score: f.score + (c.group === 'Acciones' || c.group === 'Pestañas' ? 3 : 0) });
      }
      res.sort((a, b) => b.score - a.score);
      res = res.slice(0, 60);
      const go = { c: { group: 'Ir', title: /^\S+\.\S+$|^https?:\/\//.test(q) ? `Abrir ${q}` : `Buscar «${q}»`, run: () => submitAddress(q, false), icon: /^\S+\.\S+$|^https?:\/\//.test(q) ? 'globe' : 'search', sub: 'Enter en la pestaña actual · Alt+Enter en una nueva' }, m: [] };
      res.push(go);
    }
    items = res;
    idx = Math.min(idx, Math.max(0, items.length - 1));
    const rows = [];
    let group = null;
    items.forEach(({ c, m }, i) => {
      if (!q && c.group !== group) rows.push(h('div', { class: 'palette-group' }, (group = c.group)));
      const icn = c.icon ? ic(c.icon) : h('span', { style: { width: '18px' } });
      if (c.color) icn.style?.setProperty('color', c.color);
      rows.push(h('div', { class: 'palette-item' + (i === idx ? ' sel' : ''), onmousemove: () => {
        if (idx !== i) {
          idx = i;
          paint();
        }
      }, onclick: () => run(c) }, icn, h('span', { class: 't' }, marked(c.title, m)), c.sub ? h('span', { class: 's' }, c.sub) : null, c.key ? h('span', { class: 's' }, c.key) : null));
    });
    list.replaceChildren(...(rows.length ? rows : [h('div', { class: 'palette-empty' }, 'Nada coincide')]));
    list.querySelector('.sel')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => {
    idx = 0;
    paint();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) idx = Math.min(items.length - 1, idx + 1);
    else if (e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) idx = Math.max(0, idx - 1);
    else if (e.key === 'Enter') {
      const it = items[idx]?.c;
      if (!it) return;
      if (e.altKey && it.group === 'Ir') {
        closeLayer(paletteOpen);
        return submitAddress(input.value.trim(), true);
      }
      return run(it);
    } else if (e.key === 'Escape') return closeLayer(paletteOpen);
    else return;
    e.preventDefault();
    paint();
  });
  paletteOpen = openLayer(box, { dark: true, onClose: () => (paletteOpen = null) });
  paint();
  setTimeout(() => input.focus(), 20);
}

// ------------------------------------------------------------------ barra de herramientas
function renderToolbar() {
  const t = sel();
  const lk = look(t);
  $('#btn-back').disabled = !t?.canBack;
  $('#btn-forward').disabled = !t?.canForward;
  $('#btn-reload').innerHTML = icon(t?.loading ? 'close' : 'reload');
  $('#btn-reload').title = t?.loading ? 'Detener' : 'Recargar (F5)';
  const badge = $('#container-badge');
  badge.style.setProperty('--cc', lk.color);
  badge.innerHTML = icon(lk.icon) + `<span>${esc(lk.name)}</span>`;

  const addr = $('#address');
  if (!S.editingAddress) {
    const shown = t?.blockedNav ? t.blockedNav.url : t?.error ? t.error.url || t.url : t?.url || '';
    if (addr.value !== shown) addr.value = shown;
  }
  const secure = $('#secure-icon');
  const url = t?.url || '';
  secure.className = t?.private ? 'private' : url.startsWith('https:') ? 'secure' : url ? 'insecure' : '';
  secure.innerHTML = url ? icon(t?.private ? 'private' : url.startsWith('https:') ? 'lock' : 'globe') : icon('search');
  secure.title = url.startsWith('https:') ? 'Conexión segura (HTTPS)' : url ? 'Conexión no segura' : '';

  const isWeb = /^https?:/.test(url);
  const shield = $('#btn-shield');
  shield.hidden = !isWeb;
  const site = hostOf(url);
  const exempt = site && S.data.shield.some((d) => site === d || site.endsWith('.' + d));
  const state = !S.data.settings.adBlock ? 'off-global' : exempt ? 'off-site' : 'on';
  shield.className = 'icon-btn ' + state;
  shield.innerHTML = icon('shield') + (state === 'on' && t?.blocked ? `<span class="badge">${t.blocked > 99 ? '99+' : t.blocked}</span>` : '');
  const star = $('#btn-star');
  star.hidden = !isWeb;
  const marked = S.data.bookmarks.some((b) => b.url === url);
  star.className = 'icon-btn' + (marked ? ' on' : '');
  star.innerHTML = icon(marked ? 'star' : 'starBorder');
  star.title = marked ? 'Quitar de favoritos (Ctrl+D)' : 'Añadir a favoritos (Ctrl+D)';

  const sb = $('#btn-scripts');
  if (sb) {
    const n = t?.scripts?.length || 0;
    sb.hidden = !S.data.settings.userScripts;
    sb.innerHTML = icon('script') + (n ? `<span class="badge">${n}</span>` : '');
    sb.title = n ? `${n} scripts activos en esta página` : 'Scripts de usuario';
  }
  const rp = $('#btn-rastro');
  const rs = S.tabs.rastro;
  if (rp) {
    rp.hidden = !rs;
    if (rs) {
      const paused = rs.paused?.length || 0;
      rp.classList.toggle('paused', paused > 0);
      rp.textContent = paused ? `● RASTRO · ${paused} en pausa` : `● RASTRO · ${rs.exchanges}`;
      rp.title = `Rastro está grabando «${rs.name}»: ${rs.exchanges} peticiones en ${rs.tabs.length} pestañas${paused ? ` · ${paused} en pausa` : ''}. Clic para ver.`;
    }
  }
  const dl = $('#btn-downloads');
  dl.innerHTML = icon('download') + (S.data.downloadsActive ? `<span class="badge">${S.data.downloadsActive}</span>` : '');
}

function renderFind() {
  const t = sel();
  const bar = $('#findbar');
  const show = !!t?.find;
  if (bar.hidden === show) bar.hidden = !show;
  if (show) $('#find-count').textContent = t.find.text ? `${t.find.ordinal || 0}/${t.find.matches || 0}` : '';
}

let popupTimer = null;
function renderPopupBar() {
  const p = S.tabs.blockedPopup;
  const bar = $('#popupbar');
  if (!p) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  bar.replaceChildren(
    ic('block'),
    h('span', { class: 'msg' }, `Ventana emergente bloqueada: ${hostOf(p.url) || p.url}`),
    h('button', { class: 'btn', onclick: () => call('openBlockedPopup') }, 'Abrir'),
    p.openerSite ? h('button', { class: 'btn ghost', onclick: () => call('allowPopups', p.openerSite) }, `Permitir en ${p.openerSite}`) : null,
    h('button', { class: 'icon-btn small', title: 'Cerrar', onclick: () => call('dismissBlockedPopup') }, ic('close')),
  );
  clearTimeout(popupTimer);
  popupTimer = setTimeout(() => call('dismissBlockedPopup'), 12000);
}

// Barra del agente: preguntas (ask_user) y acciones que esperan tu permiso.
let agentBarKey = '';
function renderAgentBar() {
  const bar = $('#agentbar');
  const reqs = S.tabs.agent?.requests || [];
  const r = reqs.find((x) => x.tabId && x.tabId === S.tabs.selectedId) || reqs[0];
  if (!r) {
    bar.hidden = true;
    agentBarKey = '';
    return;
  }
  const key = r.id + ':' + reqs.length;
  if (key === agentBarKey && !bar.hidden) return; // no se reconstruye mientras escribes la respuesta
  agentBarKey = key;
  bar.hidden = false;
  const answer = (ans) => call('agentAnswer', r.id, ans);
  const more = reqs.length > 1 ? h('span', { class: 'more' }, `+${reqs.length - 1}`) : null;
  const goTab = r.tabId && r.tabId !== S.tabs.selectedId ? h('button', { class: 'btn ghost', onclick: () => call('selectTab', r.tabId) }, 'Ver pestaña') : null;
  if (r.kind === 'ask') {
    const input = h('input', { type: 'text', placeholder: 'Respuesta (opcional)' });
    input.addEventListener('keydown', (e) => e.key === 'Enter' && answer({ ok: true, text: input.value }));
    bar.replaceChildren(h('span', { class: 'who' }, '🤖 el agente pide'), h('span', { class: 'msg', title: r.message }, r.message), more, goTab, input,
      h('button', { class: 'btn primary', onclick: () => answer({ ok: true, text: input.value }) }, 'Listo'),
      h('button', { class: 'btn', onclick: () => answer({ ok: false, text: input.value }) }, 'No puedo'));
  } else {
    bar.replaceChildren(h('span', { class: 'who' }, '🤖 ¿permitir?'), h('span', { class: 'msg', title: r.message }, r.message, h('span', { class: 'why' }, r.reason || '')), more, goTab,
      h('button', { class: 'btn primary', onclick: () => answer({ ok: true }) }, 'Permitir'),
      r.site ? h('button', { class: 'btn ghost', onclick: () => answer({ ok: true, always: true }) }, `Siempre en ${r.site}`) : null,
      h('button', { class: 'btn danger', onclick: () => answer({ ok: false }) }, 'Rechazar'));
  }
}

// ------------------------------------------------------------------ contenido (inicio, avisos, paneles)
let lastPageKey = '';
function renderPage(force = false) {
  const t = sel();
  const page = $('#page');
  let key;
  if (S.panel) key = 'panel:' + S.panel + ':' + (S.panelArg || '');
  else if (!t) key = 'none';
  else if (t.blockedNav) key = 'blocked:' + t.id + t.blockedNav.url;
  else if (t.error) key = 'error:' + t.id + t.error.code + t.error.url;
  else if (!t.url) key = 'start:' + t.id + ':' + t.containerId + t.private;
  else key = 'web';
  if (!force && key === lastPageKey) return;
  lastPageKey = key;
  if (S.panel) return renderPanel();
  page.replaceChildren();
  if (key === 'web' || key === 'none') return;
  if (t.blockedNav) page.append(blockedPage(t));
  else if (t.error) page.append(errorPage(t));
  else page.append(startPage(t));
}

function startPage(t) {
  const lk = look(t);
  const chips = h('div', { class: 'chips' },
    h('span', { class: 'chip' + (!t.private && !t.containerId ? ' selected' : ''), '--cc': '#55636A', onclick: () => call('reopenIn', t.id, null, false) }, ic('block'), 'Sin contenedor'),
    ...S.data.containers.map((c) => h('span', { class: 'chip' + (!t.private && t.containerId === c.id ? ' selected' : ''), '--cc': c.color, onclick: () => call('reopenIn', t.id, c.id, false) }, ic(c.icon), c.name)),
    h('span', { class: 'chip' + (t.private ? ' selected' : ''), '--cc': '#9059FF', onclick: () => call('reopenIn', t.id, null, true) }, ic('private'), 'Privada'),
  );
  const tiles = h('div', { class: 'tiles' }, ...S.data.bookmarks.slice(0, 12).map((b) => h('div', { class: 'tile', title: b.url, onclick: () => call('navigate', t.id, b.url) }, h('div', { class: 't' }, b.title || hostOf(b.url)), h('div', { class: 'u' }, hostOf(b.url)))));
  return h('div', { class: 'start' },
    h('div', { class: 'logo' }, h('img', { src: 'logo.svg', alt: '' }), 'Kapsula'),
    h('div', { class: 'prompt' }, t.private ? 'Pestaña privada: al cerrarla no queda historial, cookies ni datos.' : t.containerId ? `Esta pestaña está en el contenedor ${lk.name}.` : 'Esta pestaña no está en ningún contenedor.'),
    h('div', { class: 'start-search', onclick: () => focusAddress() }, ic('search'), 'Buscar o escribir dirección'),
    h('div', { class: 'section-label' }, 'abrir esta pestaña en'),
    chips,
    S.data.bookmarks.length ? h('div', { class: 'section-label' }, 'favoritos') : null,
    S.data.bookmarks.length ? tiles : null,
  );
}

function blockedPage(t) {
  return h('div', { class: 'notice danger' },
    h('div', { class: 'big' }, ic('shield')),
    h('h1', {}, 'Kapsula bloqueó este sitio'),
    h('p', {}, 'Las listas de filtros marcan este sitio como publicidad, rastreo o riesgo (descargas falsas, estafas, malware). Por eso no se abrió.'),
    h('p', { class: 'code' }, t.blockedNav.url),
    h('div', { class: 'row' },
      h('button', { class: 'btn primary', onclick: () => call('dismissBlocked', t.id) }, 'Volver a un lugar seguro'),
      h('button', { class: 'btn danger', onclick: () => call('proceedBlocked', t.id) }, 'Continuar de todos modos')));
}

const ERRORS = {
  '-105': 'No se encontró la dirección del servidor.',
  '-106': 'No hay conexión a internet.',
  '-102': 'El servidor rechazó la conexión.',
  '-118': 'El servidor tardó demasiado en responder.',
  '-7': 'El servidor tardó demasiado en responder.',
  '-200': 'El certificado del sitio no es válido.',
  '-201': 'El certificado del sitio no es válido.',
  '-202': 'El certificado del sitio no es de confianza.',
  '-137': 'No se pudo resolver el nombre del sitio.',
  '-21': 'La red cambió durante la carga.',
  '-100': 'Se cerró la conexión.',
  '-101': 'Se reinició la conexión.',
  '-310': 'El sitio redirige demasiadas veces.',
};
function errorPage(t) {
  const e = t.error;
  return h('div', { class: 'notice error' },
    h('div', { class: 'big' }, ic('warning')),
    h('h1', {}, 'No se pudo abrir la página'),
    h('p', {}, ERRORS[String(e.code)] || e.desc || 'Error desconocido'),
    h('p', { class: 'code' }, `${e.url || t.url}  ·  ${e.desc || ''} (${e.code})`),
    h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: () => call('reload', t.id) }, ic('reload'), 'Reintentar')));
}

// ------------------------------------------------------------------ barra de direcciones
let suggestEntry = null;
let suggestSel = -1;
let suggestItems = [];
let suggestSeq = 0;

function focusAddress(prefill) {
  const a = $('#address');
  a.focus();
  if (prefill != null) a.value = prefill === '?' ? '' : prefill;
  a.select();
}

function setupAddress() {
  const a = $('#address');
  const box = $('#addressbox');
  a.addEventListener('focus', () => {
    S.editingAddress = true;
    box.classList.add('focused');
    setTimeout(() => a.select(), 0);
  });
  a.addEventListener('blur', () => {
    setTimeout(() => {
      if (document.activeElement === a) return;
      S.editingAddress = false;
      box.classList.remove('focused');
      closeSuggest();
      renderToolbar();
    }, 120);
  });
  a.addEventListener('input', () => updateSuggest());
  a.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!suggestItems.length) return;
      e.preventDefault();
      suggestSel = (suggestSel + (e.key === 'ArrowDown' ? 1 : -1) + suggestItems.length) % suggestItems.length;
      paintSuggest();
      a.value = suggestItems[suggestSel].url || suggestItems[suggestSel].query;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const v = a.value.trim();
      if (!v) return;
      submitAddress(v, e.altKey || e.ctrlKey);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeSuggest();
      S.editingAddress = false;
      renderToolbar();
      a.select();
      call('focusPage');
    }
  });
}

function submitAddress(v, newTab) {
  closeSuggest();
  S.editingAddress = false;
  $('#address').blur();
  const t = sel();
  if (newTab || !t) call('newTab', { url: v, containerId: t?.containerId, private: t?.private });
  else call('navigate', t.id, v);
}

async function updateSuggest() {
  const q = $('#address').value.trim();
  const seq = ++suggestSeq;
  if (!q) return closeSuggest();
  const list = await call('suggest', q);
  if (seq !== suggestSeq || document.activeElement !== $('#address')) return;
  suggestItems = [{ query: q }, ...list];
  suggestSel = -1;
  if (!suggestEntry) {
    const el = h('div', { class: 'suggest' });
    suggestEntry = { el };
    $('#layer').append(el);
    overlayOn();
  }
  paintSuggest();
}

function paintSuggest() {
  if (!suggestEntry) return;
  const box = $('#addressbox').getBoundingClientRect();
  const el = suggestEntry.el;
  el.style.left = box.left + 'px';
  el.style.top = box.bottom + 4 + 'px';
  el.style.width = box.width + 'px';
  el.replaceChildren(...suggestItems.map((s, i) => h('div', {
    class: 'mi' + (i === suggestSel ? ' sel' : ''),
    onmousedown: (e) => {
      e.preventDefault();
      submitAddress(s.url || s.query);
    },
  }, ic(s.query ? 'search' : s.fromBookmark ? 'bookmark' : 'history'), h('span', { class: 't' }, s.query ? s.query : s.title || s.url), h('span', { class: 'u' }, s.query ? '— buscar o ir' : s.url))));
}

function closeSuggest() {
  suggestSeq++;
  suggestItems = [];
  if (!suggestEntry) return;
  suggestEntry.el.remove();
  suggestEntry = null;
  overlayOff();
}

// ------------------------------------------------------------------ escudo, fuego, menú, scripts
function shieldPanel() {
  const t = sel();
  if (!t?.url) return;
  const site = hostOf(t.url);
  const base = S.data.shield.find((d) => site === d || site.endsWith('.' + d));
  const global = S.data.settings.adBlock;
  const on = global && !base;
  const sw = h('button', { class: 'switch' + (on ? ' on' : ''), disabled: !global, onclick: () => {
    closeLayer(entry);
    call('setSiteBlocking', t.id, !on);
  } });
  const panel = h('div', { class: 'menu shield-panel' },
    h('div', { class: 'mono dim small' }, site),
    h('div', { class: 'row', style: { justifyContent: 'space-between', margin: '10px 0' } }, h('div', {}, h('div', { class: 'count' }, String(on ? t.blocked : 0)), h('div', { class: 'dim small' }, 'elementos bloqueados en esta página')), ic('shield')),
    h('div', { class: 'setting', style: { padding: '8px 0' } }, h('div', { class: 'main' }, 'Bloquear anuncios en este sitio', h('div', { class: 's' }, global ? 'Se aplica en todos los contenedores. La página se recarga.' : 'El bloqueador está desactivado en Ajustes.')), sw),
    h('div', { class: 'row' }, h('button', { class: 'btn ghost', onclick: () => {
      closeLayer(entry);
      openPanel('settings');
    } }, 'Ajustes del bloqueador')));
  panel.querySelector('.row svg').style.cssText = `width:40px;height:40px;color:${on ? 'var(--neon)' : 'var(--amber)'}`;
  const entry = openLayer(panel);
  const r = $('#btn-shield').getBoundingClientRect();
  panel.style.left = Math.min(r.left, innerWidth - 310) + 'px';
  panel.style.top = r.bottom + 6 + 'px';
}

function fireDialog(preset) {
  const t = sel();
  const lk = look(t);
  const site = t?.url && /^https?:/.test(t.url) ? hostOf(t.url) : null;
  let mode = preset?.mode || 'container';
  const hist = h('input', { type: 'checkbox' });
  const opt = (value, title, sub) => {
    const el = h('label', { class: 'opt' + (mode === value ? ' sel' : ''), onclick: () => {
      mode = value;
      body.querySelectorAll('label.opt').forEach((x) => x.classList.toggle('sel', x === el));
    } }, h('div', {}, h('div', {}, title), h('div', { class: 's' }, sub)));
    return el;
  };
  const body = h('div', {},
    h('p', {}, 'Solo afecta a ', h('b', { style: { color: lk.color } }, lk.name), '. Los demás contenedores y sus sesiones no se tocan.'),
    opt('container', t?.private ? 'Cerrar todas las pestañas privadas' : 'Limpiar este contenedor', t?.private ? 'Se borra la sesión privada completa.' : 'Cierra sus pestañas y borra cookies, localStorage, IndexedDB, caché y service workers. Conserva el contenedor, su nombre, su color y sus reglas.'),
    site && !t.private ? opt('site', `Limpiar solo ${site}`, 'Borra cookies y datos de este sitio dentro del contenedor y recarga la pestaña.') : null,
    t?.private ? null : h('label', { class: 'check' }, hist, 'Borrar también el historial de este contenedor'),
  );
  dialog({
    title: '🔥 Limpiar',
    body,
    actions: [
      { label: 'Cancelar' },
      { label: 'Limpiar', cls: 'fire', icon: 'fire', onClick: () => {
        const history = hist.checked;
        fireAnimation(() => {
          if (mode === 'site') call('fireSite', t.id, history);
          else call('fireContainer', t?.containerId || null, !!t?.private, history);
        });
      } },
    ],
  });
}

function fireAnimation(action) {
  const box = $('#fire-anim');
  box.replaceChildren(h('div', { class: 'glow' }));
  for (let i = 0; i < 26; i++) {
    const w = 80 + Math.random() * 160;
    box.append(h('div', { class: 'flame', '--x': Math.random() * 100 - 5 + 'vw', '--w': w + 'px', '--h': w * 1.6 + 'px', '--d': 0.9 + Math.random() * 0.7 + 's', '--delay': Math.random() * 0.35 + 's' }));
  }
  box.hidden = false;
  setTimeout(action, 700);
  setTimeout(() => {
    box.hidden = true;
    box.replaceChildren();
  }, 1900);
}

function mainMenu() {
  const t = sel();
  const hasPage = !!t?.url && /^https?:/.test(t.url);
  const zoomRow = h('div', { class: 'zoom' }, h('span', {}, 'Zoom'),
    h('button', { class: 'icon-btn small', onclick: () => call('zoom', t?.id, 'out') }, '−'),
    h('span', { class: 'mono', style: { flex: 'none', width: '46px', textAlign: 'center' } }, Math.round((t?.zoom || 1) * 100) + '%'),
    h('button', { class: 'icon-btn small', onclick: () => call('zoom', t?.id, 'in') }, ic('add')),
    h('button', { class: 'icon-btn small', title: 'Pantalla completa (F11)', onclick: () => call('toggleFullscreen') }, ic('fullscreen')));
  menu($('#btn-menu'), [
    { label: 'Nueva pestaña', icon: 'add', key: 'Ctrl+T', onClick: () => call('newTab', {}) },
    { label: 'Nueva pestaña en…', icon: 'containers', onClick: () => containerPicker($('#btn-menu'), { title: 'Nueva pestaña en…', onPick: (cid, p) => call('newTab', { containerId: cid, private: p }) }) },
    { label: 'Nueva pestaña privada', icon: 'private', key: 'Ctrl+Mayús+N', onClick: () => call('newTab', { private: true }) },
    { label: 'Nueva pestaña temporal', icon: 'timer', key: 'Ctrl+Alt+T', onClick: () => call('newTemporaryTab') },
    'sep',
    { label: 'Favoritos', icon: 'bookmark', key: 'Ctrl+Mayús+B', onClick: () => openPanel('bookmarks') },
    { label: 'Historial', icon: 'history', key: 'Ctrl+H', onClick: () => openPanel('history') },
    { label: 'Descargas', icon: 'download', key: 'Ctrl+J', onClick: () => openPanel('downloads') },
    { label: 'Contenedores', icon: 'containers', onClick: () => openPanel('containers') },
    { label: 'Reglas por dominio', icon: 'rules', onClick: () => openPanel('rules') },
    { label: 'Scripts de usuario', icon: 'script', onClick: () => openPanel('scripts') },
    S.data.settings.rastroEnabled ? { label: 'Rastro (grabaciones)', icon: 'history', onClick: () => openPanel('rastro') } : null,
    'sep',
    hasPage ? { label: 'Abrir siempre este sitio en…', icon: 'rules', onClick: () => containerPicker($('#btn-menu'), { title: `Abrir siempre ${hostOf(t.url)} en…`, showNone: false, showPrivate: false, onPick: async (cid) => {
      const d = await call('assignSite', t.id, cid);
      if (d) toast(`${d} se abrirá siempre en ${containerOf(cid)?.name}`);
    } }) } : null,
    { label: 'Buscar en la página', icon: 'findPage', key: 'Ctrl+F', onClick: () => openFind(), disabled: !hasPage },
    { node: zoomRow },
    { label: 'Imprimir…', icon: 'print', key: 'Ctrl+P', onClick: () => call('print', t.id), disabled: !hasPage },
    { label: 'Guardar página como…', icon: 'save', key: 'Ctrl+S', onClick: () => call('savePage', t.id), disabled: !hasPage },
    { label: 'Guardar como PDF…', icon: 'save', onClick: () => call('savePdf', t.id), disabled: !hasPage },
    'sep',
    S.tabs.recording ? { label: 'Detener grabación de acciones', icon: 'pause', onClick: () => stopRecordingDialog() }
      : { label: 'Grabar acciones (guion)', icon: 'play', onClick: () => call('recStart', t.id).then(() => toast('Grabando: haz los pasos y pulsa «Detener y guardar»')), disabled: !t || t.private },
    { label: 'Guiones', icon: 'script', onClick: () => openPanel('macros') },
    { label: 'Emulación…', icon: 'fullscreen', onClick: () => emulationDialog(), disabled: !t?.url },
    { label: 'Medir rendimiento', icon: 'reload', onClick: () => openPanel('perf', 'run'), disabled: !hasPage },
    { label: 'Interceptar (respuestas falsas, pausas)', icon: 'pause', onClick: () => openPanel('interceptor') },
    { label: 'Herramientas de desarrollador', icon: 'code', key: 'F12', onClick: () => call('devtools', t.id), disabled: !t?.url },
    'sep',
    { label: 'Ajustes', icon: 'settings', key: 'Ctrl+,', onClick: () => openPanel('settings') },
    { label: 'Salir', icon: 'exit', onClick: () => call('quit') },
  ], { align: 'right', width: 330 });
}

function scriptsMenu() {
  const t = sel();
  const running = (t?.scripts || []).map((id) => S.scripts?.find((s) => s.id === id)).filter(Boolean);
  const items = [];
  if (running.length) {
    items.push({ header: 'Activos en esta página' });
    for (const s of running) items.push({ label: s.name, icon: 'check', color: 'var(--neon)', onClick: () => openPanel('script-edit', s.id) });
  } else items.push({ header: 'Ningún script activo en esta página' });
  if (t?.scriptMenu?.length) {
    items.push('sep', { header: 'Comandos' });
    for (const c of t.scriptMenu) items.push({ label: c.name, icon: 'play', onClick: () => call('runScriptCommand', t.id, c.id) });
  }
  items.push('sep');
  if (t?.url && /^https?:/.test(t.url)) items.push({ label: `Nuevo script para ${hostOf(t.url)}`, icon: 'add', onClick: () => openPanel('script-edit', 'new:' + hostOf(t.url)) });
  items.push({ label: 'Administrar scripts', icon: 'script', onClick: () => openPanel('scripts') });
  menu($('#btn-scripts'), items, { align: 'right', width: 300 });
}

function openFind() {
  const t = sel();
  if (!t?.url) return;
  call('find', t.id, '', {});
  setTimeout(() => {
    $('#find-input').focus();
    $('#find-input').select();
  }, 30);
}

function setupFind() {
  const input = $('#find-input');
  input.addEventListener('input', () => call('find', sel()?.id, input.value, {}));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') call('find', sel()?.id, input.value, { forward: !e.shiftKey, findNext: true });
    if (e.key === 'Escape') {
      call('stopFind', sel()?.id);
      call('focusPage');
    }
  });
  $('#find-next').append(ic('down'));
  $('#find-prev').append(ic('up'));
  $('#find-close').append(ic('close'));
  $('#find-next').onclick = () => call('find', sel()?.id, input.value, { forward: true, findNext: true });
  $('#find-prev').onclick = () => call('find', sel()?.id, input.value, { forward: false, findNext: true });
  $('#find-close').onclick = () => call('stopFind', sel()?.id);
}

// ------------------------------------------------------------------ paneles de pantalla completa
async function openPanel(name, arg = null) {
  closeAllLayers();
  closeSuggest();
  S.panel = name;
  S.panelArg = arg;
  syncOverlay();
  renderPage(true);
}

function closePanel() {
  S.panel = null;
  S.panelArg = null;
  syncOverlay();
  renderPage(true);
}

function panelShell(title, actions, ...body) {
  return h('div', { class: 'panel' },
    h('div', { class: 'panel-head' }, h('h1', {}, title), ...(actions || []), h('button', { class: 'icon-btn', title: 'Cerrar (Esc)', onclick: closePanel }, ic('close'))),
    ...body);
}

async function renderPanel() {
  const page = $('#page');
  const name = S.panel;
  const renderers = { 'rastro-capture': panelRastroCapture, 'rastro-exchange': panelRastroExchange, 'rastro-compare': panelRastroCompare, repeater: panelRepeater, interceptor: panelInterceptor, perf: panelPerf, macros: panelMacros, containers: panelContainers, rules: panelRules, bookmarks: panelBookmarks, history: panelHistory, downloads: panelDownloads, settings: panelSettings, filters: panelFilters, scripts: panelScripts, 'script-edit': panelScriptEdit, agent: panelAgent, 'agent-history': panelAgentHistory, rastro: panelRastro };
  const fn = renderers[name];
  if (!fn) return closePanel();
  const scroll = page.scrollTop;
  const node = await fn(S.panelArg);
  if (S.panel !== name) return;
  page.replaceChildren(node);
  page.scrollTop = scroll;
}
const refreshPanel = () => S.panel && renderPanel();

function cbadge(lk) {
  const b = h('span', { class: 'cbadge', '--cc': lk.color });
  b.append(ic(lk.icon));
  return b;
}

// contenedores
function panelContainers() {
  const counts = {};
  for (const r of S.data.rules) counts[r.containerId] = (counts[r.containerId] || 0) + 1;
  const fireBtn = (cid, label) => h('button', { class: 'icon-btn', title: 'Limpiar ' + label, onclick: async () => {
    if (await confirmDialog(`Limpiar ${label}`, 'Se cerrarán sus pestañas y se borrarán cookies, almacenamiento, caché y service workers. El contenedor, su nombre, su color y sus reglas se conservan.', 'Limpiar', true)) fireAnimation(() => call('fireContainer', cid, false, false));
  } }, ic('fire'));
  const rows = [
    h('div', { class: 'item' }, cbadge(lookOf(null, false)), h('div', { class: 'main' }, h('div', { class: 't' }, 'Sin contenedor'), h('div', { class: 's' }, 'Sesión predeterminada')), h('div', { class: 'acts show' }, fireBtn(null, 'Sin contenedor'))),
    ...S.data.containers.map((c, i) => h('div', { class: 'item' }, cbadge(c),
      h('div', { class: 'main' }, h('div', { class: 't' }, c.name), h('div', { class: 's' }, [`${counts[c.id] || 0} reglas`, ...containerTags(c), c.id === S.data.settings.mcpAgentContainerId ? 'usado por el agente de IA' : null].filter(Boolean).join(' · '))),
      h('div', { class: 'acts show' },
        h('button', { class: 'icon-btn', title: 'Subir', disabled: i === 0, onclick: () => call('moveContainer', c.id, -1) }, ic('up')),
        h('button', { class: 'icon-btn', title: 'Bajar', disabled: i === S.data.containers.length - 1, onclick: () => call('moveContainer', c.id, 1) }, ic('down')),
        h('button', { class: 'icon-btn', title: 'Nueva pestaña aquí', onclick: () => {
          closePanel();
          call('newTab', { containerId: c.id });
        } }, ic('add')),
        h('button', { class: 'icon-btn', title: 'Editar', onclick: () => editContainer(c) }, ic('edit')),
        fireBtn(c.id, c.name),
        h('button', { class: 'icon-btn', title: 'Eliminar', onclick: async () => {
          if (await confirmDialog(`Eliminar «${c.name}»`, 'Se cerrarán sus pestañas y se borrarán sus cookies, datos, reglas e historial. No se puede deshacer.', 'Eliminar', true)) call('deleteContainer', c.id);
        } }, ic('delete'))))),
  ];
  const presets = h('div', { class: 'chips' });
  call('containerOptions').then((o) => presets.replaceChildren(...o.presets.map((p) => h('button', { class: 'chip' + (p.active ? ' selected' : ''), '--cc': p.color, title: p.domains.join(', '), onclick: async () => {
    if (await confirmDialog(`Aislar ${p.name}`, `Se ${p.active ? 'actualizará' : 'creará'} el contenedor «${p.name}» con reglas para ${p.domains.join(', ')}. Los enlaces a otros sitios saldrán del contenedor, así ${p.name} no te sigue por la web. Tendrás que iniciar sesión de nuevo en ${p.name} dentro del contenedor.`, 'Aislar')) call('applyIsolationPreset', p.key);
  } }, p.active ? ic('check') : ic('shield'), p.name))));
  return panelShell('Contenedores', [
    h('button', { class: 'btn', title: 'Contenedor nuevo que se borra con todos sus datos al cerrar su última pestaña', onclick: () => {
      closePanel();
      call('newTemporaryTab');
    } }, ic('timer'), 'Pestaña temporal'),
    h('button', { class: 'btn danger', onclick: async () => {
      if (await confirmDialog('Limpiar todo', 'Se cerrarán todas las pestañas y se borrarán las sesiones de todos los contenedores (cookies, almacenamiento, caché). Los contenedores y sus reglas se conservan.', 'Limpiar todo', true)) fireAnimation(() => call('fireAll', false));
    } }, ic('fire'), 'Limpiar todo'),
    h('button', { class: 'btn primary', onclick: () => editContainer(null) }, ic('add'), 'Nuevo contenedor'),
  ], h('p', { class: 'dim' }, 'Cada contenedor tiene su propia sesión: cookies, localStorage, IndexedDB, caché y service workers aislados. Favoritos, historial y ajustes se comparten.'), h('div', { class: 'list' }, rows),
    h('div', { class: 'section-label', style: { marginTop: '22px' } }, 'aislamiento listo para usar'),
    h('p', { class: 'dim small' }, 'Un toque crea un contenedor aislado con las reglas de todos los dominios del servicio. Lo que abras desde ahí hacia otros sitios sale del contenedor.'),
    presets);
}

async function editContainer(c) {
  const opts = await call('containerOptions');
  let color = c?.color || CONTAINER_COLORS[S.data.containers.length % CONTAINER_COLORS.length];
  let iconName = c?.icon || 'fingerprint';
  const name = h('input', { type: 'text', value: c?.name || '', placeholder: 'Nombre', maxlength: '40' });
  const pal = h('div', { class: 'palette' });
  const icons = h('div', { class: 'icons' });
  const paint = () => {
    pal.replaceChildren(...CONTAINER_COLORS.map((col) => h('button', { class: 'sw' + (col === color ? ' sel' : ''), '--c': col, onclick: () => {
      color = col;
      paint();
    } })));
    icons.style.setProperty('--cc', color);
    icons.replaceChildren(...CONTAINER_ICONS.map((n) => {
      const b = h('button', { class: n === iconName ? 'sel' : '', title: n, onclick: () => {
        iconName = n;
        paint();
      } });
      b.append(ic(n));
      return b;
    }));
  };
  paint();
  // identidad
  const ua = h('select', {}, h('option', { value: '' }, 'Predeterminado (Chrome en este equipo)'),
    ...opts.ua.map((o) => h('option', { value: o.key, selected: c?.ua === o.key }, o.label)),
    h('option', { value: 'custom', selected: c?.ua === 'custom' }, 'Personalizado…'));
  const uaCustom = h('input', { type: 'text', value: c?.uaCustom || '', placeholder: 'Mozilla/5.0 …', hidden: c?.ua !== 'custom' });
  ua.addEventListener('change', () => (uaCustom.hidden = ua.value !== 'custom'));
  const lang = h('input', { type: 'text', value: c?.lang || '', placeholder: 'predeterminado', list: 'k-langs', style: { width: '150px' } });
  const tz = h('input', { type: 'text', value: c?.tz || '', placeholder: 'la del equipo', list: 'k-tz', style: { width: '230px' } });
  const lists = h('div', {}, h('datalist', { id: 'k-langs' }, ...opts.langs.map((l) => h('option', { value: l }))), h('datalist', { id: 'k-tz' }, ...opts.timezones.map((t) => h('option', { value: t }))));
  // proxy
  const proxy = h('input', { type: 'text', value: c?.proxy || '', placeholder: 'socks5://host:1080 · http://usuario:clave@host:8080 · pac+https://…/proxy.pac', style: { width: '100%' } });
  const bypass = h('input', { type: 'text', value: c?.proxyBypass || '', placeholder: 'sin proxy para: *.empresa.lan, 10.0.0.0/8', style: { width: '100%' } });
  const proxyMsg = h('div', { class: 's small dim' });
  const checkProxy = async () => {
    if (!proxy.value.trim()) return (proxyMsg.textContent = 'Sin proxy: el contenedor usa la conexión del sistema.');
    const r = await call('checkProxy', proxy.value);
    proxyMsg.textContent = r.ok ? `Proxy ${r.label}${r.auth ? ' con usuario y contraseña' : ''}` : 'Dirección no válida (ejemplo: socks5://127.0.0.1:1080)';
    proxyMsg.style.color = r.ok ? '' : 'var(--red)';
    return r.ok;
  };
  proxy.addEventListener('input', checkProxy);
  checkProxy();
  const isolated = h('input', { type: 'checkbox', checked: !!c?.isolated });
  const adv = h('details', { class: 'adv', open: !!(c && (c.ua || c.lang || c.tz || c.proxy || c.isolated)) },
    h('summary', {}, 'Identidad, proxy y aislamiento'),
    h('div', { class: 'section-label' }, 'identidad'),
    h('p', { class: 'dim small' }, 'Cómo se presenta este contenedor a los sitios. El motor sigue siendo Chromium: solo cambia lo que se anuncia.'),
    h('label', { class: 'field' }, h('span', {}, 'navegador'), ua), uaCustom,
    h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'idioma'), lang), h('label', { class: 'field' }, h('span', {}, 'zona horaria'), tz)),
    h('div', { class: 'section-label' }, 'proxy'),
    h('label', { class: 'field' }, h('span', {}, 'servidor'), proxy), bypass, proxyMsg,
    h('div', { class: 'section-label' }, 'aislamiento'),
    h('label', { class: 'row small' }, isolated, 'Aislar: los enlaces a sitios sin regla hacia este contenedor se abren fuera de él'),
    lists);
  dialog({
    title: c ? 'Editar contenedor' : 'Nuevo contenedor',
    width: 560,
    body: h('div', {}, h('label', { class: 'field' }, h('span', {}, 'nombre'), name), h('div', { class: 'field' }, h('span', {}, 'color'), pal), h('div', { class: 'field' }, h('span', {}, 'ícono'), icons), adv),
    actions: [
      { label: 'Cancelar' },
      { label: c ? 'Guardar' : 'Crear', cls: 'primary', onClick: async () => {
        if (!name.value.trim()) {
          name.focus();
          return false;
        }
        if (proxy.value.trim() && !(await checkProxy())) {
          adv.open = true;
          proxy.focus();
          return false;
        }
        const extra = { ua: ua.value, uaCustom: uaCustom.value, lang: lang.value, tz: tz.value, proxy: proxy.value, proxyBypass: bypass.value, isolated: isolated.checked };
        if (c) await call('updateContainer', c.id, { name: name.value, color, icon: iconName, ...extra });
        else await call('createContainer', name.value, color, iconName, extra);
      } },
    ],
  });
}

function containerTags(c) {
  const t = [];
  if (c.temporary) t.push('temporal');
  if (c.agent) t.push('del agente');
  if (c.isolated) t.push('aislado');
  if (c.proxy) t.push('proxy');
  if (c.ua || c.lang || c.tz) t.push('identidad propia');
  return t;
}

// reglas
function panelRules() {
  const domain = h('input', { type: 'text', placeholder: 'ejemplo.com', style: { flex: '1' } });
  const select = h('select', {}, ...S.data.containers.map((c) => h('option', { value: c.id }, c.name)));
  const sub = h('input', { type: 'checkbox', checked: true });
  const add = async () => {
    if (!S.data.containers.length) return toast('Primero crea un contenedor');
    const d = await call('setRule', domain.value, select.value, sub.checked);
    if (!d) return toast('Dominio no válido');
    domain.value = '';
  };
  domain.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const rows = S.data.rules.slice().sort((a, b) => a.domain.localeCompare(b.domain)).map((r) => {
    const c = containerOf(r.containerId);
    const s = h('select', { onchange: () => call('setRule', r.domain, s.value, r.includeSubdomains) }, ...S.data.containers.map((x) => h('option', { value: x.id, selected: x.id === r.containerId }, x.name)));
    return h('div', { class: 'item' }, cbadge(c || lookOf(null)), h('div', { class: 'main' }, h('div', { class: 't mono' }, r.domain), h('div', { class: 's' }, r.includeSubdomains ? 'incluye subdominios' : 'solo este dominio')), s,
      h('button', { class: 'icon-btn', title: 'Eliminar regla', onclick: () => call('deleteRule', r.id) }, ic('delete')));
  });
  return panelShell('Reglas por dominio', null,
    h('p', { class: 'dim' }, 'Los sitios con regla se abren siempre en su contenedor. La regla más específica gana e incluye subdominios.'),
    h('div', { class: 'row', style: { marginBottom: '16px' } }, domain, select, h('label', { class: 'row small' }, sub, 'subdominios'), h('button', { class: 'btn primary', onclick: add }, ic('add'), 'Agregar')),
    h('div', { class: 'list' }, rows.length ? rows : h('div', { class: 'empty' }, 'Sin reglas. Usa el menú → «Abrir siempre este sitio en…» o agrégalas aquí.')));
}

// favoritos
function panelBookmarks() {
  const q = h('input', { type: 'search', class: 'searchbox', placeholder: 'Buscar en favoritos' });
  const list = h('div', { class: 'list' });
  const paint = () => {
    const s = q.value.toLowerCase();
    const items = S.data.bookmarks.filter((b) => !s || b.url.toLowerCase().includes(s) || (b.title || '').toLowerCase().includes(s));
    list.replaceChildren(...(items.length ? items.map((b) => h('div', { class: 'item', ondblclick: () => openUrl(b.url) },
      ic('bookmark'), h('div', { class: 'main', onclick: () => openUrl(b.url) }, h('div', { class: 't' }, b.title || b.url), h('div', { class: 's' }, b.url)),
      h('div', { class: 'acts' },
        h('button', { class: 'icon-btn', title: 'Abrir en pestaña nueva', onclick: () => call('newTab', { url: b.url }) }, ic('add')),
        h('button', { class: 'icon-btn', title: 'Editar', onclick: () => editBookmark(b) }, ic('edit')),
        h('button', { class: 'icon-btn', title: 'Eliminar', onclick: () => call('deleteBookmark', b.id) }, ic('delete'))))) : [h('div', { class: 'empty' }, 'Sin favoritos')]));
  };
  q.addEventListener('input', paint);
  paint();
  return panelShell('Favoritos', [q], list);
}

function editBookmark(b) {
  const title = h('input', { type: 'text', value: b.title || '' });
  const url = h('input', { type: 'text', value: b.url });
  dialog({ title: 'Editar favorito', body: h('div', {}, h('label', { class: 'field' }, h('span', {}, 'título'), title), h('label', { class: 'field' }, h('span', {}, 'dirección'), url)), actions: [{ label: 'Cancelar' }, { label: 'Guardar', cls: 'primary', onClick: () => call('updateBookmark', b.id, title.value, url.value) }] });
}

function openUrl(url) {
  const t = sel();
  closePanel();
  if (t && !t.url) call('navigate', t.id, url);
  else call('newTab', { url, containerId: t?.containerId, private: t?.private });
}

// historial
async function panelHistory() {
  const q = h('input', { type: 'search', class: 'searchbox', placeholder: 'Buscar en el historial' });
  const list = h('div', { class: 'list' });
  const fmtDay = (d) => {
    const today = new Date();
    const y = new Date(Date.now() - 864e5);
    if (d.toDateString() === today.toDateString()) return 'Hoy';
    if (d.toDateString() === y.toDateString()) return 'Ayer';
    return d.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: d.getFullYear() !== today.getFullYear() ? 'numeric' : undefined });
  };
  const paint = async () => {
    const items = await call('history', q.value, 400);
    const out = [];
    let day = '';
    for (const e of items) {
      const d = new Date(e.visitedAt);
      const label = fmtDay(d);
      if (label !== day) {
        day = label;
        out.push(h('div', { class: 'day' }, label));
      }
      const lk = lookOf(e.containerId, false);
      out.push(h('div', { class: 'item' },
        h('span', { class: 'time' }, d.toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })),
        h('div', { class: 'main', onclick: () => {
          closePanel();
          call('newTab', { url: e.url, containerId: e.containerId });
        } }, h('div', { class: 't' }, e.title || e.url), h('div', { class: 's' }, e.url)),
        h('span', { class: 'cdot', '--cc': lk.color }, lk.name),
        h('div', { class: 'acts' }, h('button', { class: 'icon-btn', title: 'Eliminar', onclick: async () => {
          await call('deleteHistory', e.id);
          paint();
        } }, ic('delete')))));
    }
    list.replaceChildren(...(out.length ? out : [h('div', { class: 'empty' }, 'El historial está vacío')]));
  };
  let timer;
  q.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(paint, 150);
  });
  await paint();
  return panelShell('Historial', [q, h('button', { class: 'btn danger', onclick: async () => {
    if (await confirmDialog('Borrar historial', 'Se borrará todo el historial de navegación de todos los contenedores.', 'Borrar', true)) {
      await call('clearHistory');
      paint();
    }
  } }, 'Borrar historial')], h('p', { class: 'dim small' }, 'Cada visita muestra el contenedor en el que se abrió; al tocarla se abre en ese mismo contenedor. Las pestañas privadas no guardan historial.'), list);
}

// descargas
async function panelDownloads() {
  const list = await call('downloads');
  const fmt = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n > 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B');
  const states = { completed: 'Completada', cancelled: 'Cancelada', interrupted: 'Interrumpida', progressing: 'Descargando' };
  const rows = list.map((d) => {
    const prog = d.state === 'progressing';
    const pct = d.total > 0 ? Math.round((d.received / d.total) * 100) : null;
    return h('div', { class: 'item' }, ic(prog ? 'download' : d.state === 'completed' ? 'check' : 'warning'),
      h('div', { class: 'main', onclick: () => d.state === 'completed' && call('openDownload', d.id) },
        h('div', { class: 't' }, d.filename),
        h('div', { class: 's' }, prog ? `${fmt(d.received)}${d.total ? ' de ' + fmt(d.total) : ''}${d.paused ? ' · en pausa' : ''}` : `${states[d.state] || d.state}${d.total ? ' · ' + fmt(d.total) : ''} · ${hostOf(d.url)}`),
        prog ? h('div', { class: 'progress' }, h('div', { style: { width: (pct ?? 30) + '%' } })) : null),
      h('div', { class: 'acts show' },
        prog ? h('button', { class: 'icon-btn', title: d.paused ? 'Reanudar' : 'Pausar', onclick: () => call(d.paused ? 'resumeDownload' : 'pauseDownload', d.id) }, ic(d.paused ? 'play' : 'pause')) : null,
        prog ? h('button', { class: 'icon-btn', title: 'Cancelar', onclick: () => call('cancelDownload', d.id) }, ic('close')) : null,
        d.state === 'completed' ? h('button', { class: 'icon-btn', title: 'Mostrar en la carpeta', onclick: () => call('showDownload', d.id) }, ic('folder')) : null,
        !prog ? h('button', { class: 'icon-btn', title: 'Quitar de la lista', onclick: () => call('removeDownload', d.id) }, ic('delete')) : null));
  });
  return panelShell('Descargas', [
    h('button', { class: 'btn', onclick: () => call('openDownloadsFolder') }, ic('folder'), 'Abrir carpeta'),
    h('button', { class: 'btn', onclick: () => call('clearDownloads') }, 'Limpiar lista'),
  ], h('div', { class: 'list' }, rows.length ? rows : h('div', { class: 'empty' }, 'Sin descargas')));
}

// ajustes
function sw(on, onChange, disabled) {
  const b = h('button', { class: 'switch' + (on ? ' on' : ''), disabled, onclick: () => onChange(!on) });
  return b;
}
function setting(title, sub, control) {
  return h('div', { class: 'setting' }, h('div', { class: 'main' }, h('div', {}, title), sub ? h('div', { class: 's' }, sub) : null), control);
}
const setS = (name, value) => call('setSetting', name, value);

function panelSettings() {
  const s = S.data.settings;
  const engine = h('select', { onchange: () => setS('searchEngine', engine.value) }, ...S.info.engines.map((e) => h('option', { value: e.id, selected: e.id === s.searchEngine }, e.label)));
  const custom = h('input', { type: 'text', value: s.customSearch, placeholder: 'https://buscador.com/?q=%s', style: { width: '320px' }, onchange: () => setS('customSearch', custom.value.trim()) });
  return panelShell('Ajustes', null,
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'búsqueda'),
      setting('Motor de búsqueda', 'Se usa al escribir texto que no es una dirección.', engine),
      s.searchEngine === 'CUSTOM' ? setting('Plantilla personalizada', 'Usa %s donde va el texto buscado.', custom) : null),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'bloqueador'),
      setting('Bloquear anuncios y rastreadores', 'Bloqueo de red y cosmético con las listas activas. ' + (S.adblock.message || ''), sw(s.adBlock, (v) => setS('adBlock', v))),
      h('div', { class: 'setting', onclick: () => openPanel('filters') }, h('div', { class: 'main' }, h('div', {}, 'Listas de filtros'), h('div', { class: 's' }, `Activar listas, agregar las tuyas, actualizar · última actualización: ${fmtDate(s.lastFilterUpdate)}`)), ic('forward')),
      setting('Bloquear ventanas emergentes', 'Solo se abren las del mismo sitio o las de enlaces reales. Las demás muestran un aviso para abrirlas.', sw(s.blockPopups, (v) => setS('blockPopups', v))),
      ...s.popupAllowed.map((site) => setting(`Ventanas permitidas en ${site}`, null, h('button', { class: 'btn ghost', onclick: () => call('removePopupSite', site) }, 'Quitar'))),
      h('div', { class: 'setting' }, h('div', { class: 'main' }, h('div', {}, 'Sitios con el bloqueo desactivado'), h('div', { class: 's' }, S.data.shield.length ? 'Se aplican en todos los contenedores.' : 'Ninguno. Se desactiva desde el escudo de la barra.'))),
      ...S.data.shield.map((site) => setting(h('span', { class: 'mono' }, site), null, h('button', { class: 'btn ghost', onclick: () => call('removeExemption', site) }, 'Quitar')))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'privacidad'),
      setting('Bloquear cookies de terceros', 'Recomendado. Algunos inicios de sesión integrados pueden requerirlas.', sw(s.blockThirdPartyCookies, (v) => setS('blockThirdPartyCookies', v))),
      setting('JavaScript', 'Se aplica a las pestañas nuevas. Desactivarlo rompe muchos sitios.', sw(s.javascript, (v) => setS('javascript', v))),
      h('p', { class: 'dim small', style: { padding: '0 10px' } }, 'Kapsula no tiene anuncios, rastreo ni telemetría. Cámara, micrófono, ubicación y notificaciones se niegan siempre.')),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'scripts y agentes'),
      setting('Scripts de usuario', 'Ejecuta tus scripts en los sitios que elijas.', sw(s.userScripts, (v) => setS('userScripts', v))),
      h('div', { class: 'setting', onclick: () => openPanel('agent') }, h('div', { class: 'main' }, h('div', {}, 'Agentes de IA (MCP)'), h('div', { class: 's' }, s.mcpEnabled ? 'Activado · un modelo puede usar los contenedores permitidos' : 'Desactivado · permite que un modelo como Claude use Kapsula')), ic('forward'))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'apariencia'),
      setting('Tema', 'Claro u oscuro. «Como Windows» sigue el modo de color del sistema. Los sitios que lo admiten también lo usan.',
        h('select', { onchange: (e) => setS('theme', e.target.value) }, ...[['system', 'Como Windows'], ['light', 'Claro'], ['dark', 'Oscuro']].map(([v, l]) => h('option', { value: v, selected: (s.theme || 'system') === v }, l))))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'pestañas'),
      setting('Restaurar pestañas al abrir', 'Vuelve a abrir tus pestañas con su contenedor y su espacio. Las privadas y las temporales nunca se guardan.', sw(s.restoreTabs, (v) => setS('restoreTabs', v))),
      setting('Pestañas verticales', 'Lista de pestañas a la izquierda en lugar de arriba. El ancho se ajusta arrastrando el borde.', sw(!!s.verticalTabs, (v) => setS('verticalTabs', v))),
      setting('Espacios', `${spaces().length} · grupos de pestañas, cada uno con su contenedor para pestañas nuevas.`, h('button', { class: 'btn', onclick: () => editSpace(null) }, ic('add'), 'Nuevo espacio'))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'navegador predeterminado'),
      setting('Usar Kapsula para abrir enlaces', S.info.platform === 'win32' ? 'Abre la configuración de Windows: elige Kapsula como navegador web.' : 'Registra Kapsula para abrir enlaces http y https.', h('button', { class: 'btn', onclick: () => call('makeDefaultBrowser') }, 'Hacer predeterminado'))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'actualizaciones'),
      setting('Buscar versiones nuevas', 'Consulta las versiones de Kapsula en GitHub al iniciar y cada 6 horas.', sw(!!s.checkUpdates, (v) => setS('checkUpdates', v))),
      S.info.selfUpdate ? setting('Actualizar automáticamente', 'Descarga la versión nueva en segundo plano, comprueba que el archivo sea el publicado (SHA-256) y la instala al cerrar Kapsula. Tus datos, pestañas y ajustes se conservan.', sw(s.autoUpdate !== false, (v) => setS('autoUpdate', v)))
        : setting('Actualizar automáticamente', S.info.portable ? 'La versión portable no puede reemplazarse a sí misma: te avisa y abre la descarga. Usa el instalador para tener actualizaciones automáticas.' : 'Solo en la versión instalada de Windows.', null),
      setting('Estado', updateText(), h('div', { class: 'row' },
        S.updateState?.state === 'ready' ? h('button', { class: 'btn primary', onclick: () => call('updateNow') }, 'Reiniciar y actualizar') : null,
        S.updateState?.state === 'available' ? h('button', { class: 'btn primary', onclick: () => {
          closePanel();
          call('openUpdatePage', S.updateState.url);
        } }, 'Descargar') : null,
        h('button', { class: 'btn', onclick: async () => {
          try {
            const r = await call('checkUpdates');
            S.updateState = r;
            if (!r.available) S.updateState = { ...r, state: 'latest' };
          } catch (e) {
            S.updateState = { state: 'error', error: String(e.message || e).replace(/^Error invoking remote method[^:]*: (Error: )?/, '') };
          }
          refreshPanel();
        } }, 'Buscar ahora')))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'respaldo'),
      setting('Exportar e importar', 'Un archivo JSON con contenedores (identidad y proxy sin contraseñas), reglas, favoritos, scripts y ajustes. No incluye cookies, historial ni el token del agente. Al importar se suma a lo que tienes.',
        h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => backupDialog('export') }, 'Exportar…'), h('button', { class: 'btn', onclick: () => backupDialog('import') }, 'Importar…')))),
    h('div', { class: 'settings-group' }, h('div', { class: 'section-label' }, 'acerca de'),
      h('p', { class: 'mono small dim', style: { padding: '0 10px', lineHeight: 1.7 } }, `Kapsula ${S.info.version} · Electron ${S.info.versions.electron} · Chromium ${S.info.versions.chrome}`, h('br'), S.info.credits)),
  );
}

function backupDialog(mode) {
  const parts = [['containers', 'Contenedores y reglas'], ['bookmarks', 'Favoritos'], ['scripts', 'Scripts de usuario'], ['settings', 'Ajustes y sitios con el escudo apagado']];
  const boxes = parts.map(([k, label]) => [k, h('input', { type: 'checkbox', checked: true }), label]);
  dialog({
    title: mode === 'export' ? 'Exportar respaldo' : 'Importar respaldo',
    body: h('div', {}, ...boxes.map(([, b, label]) => h('label', { class: 'row small', style: { margin: '6px 0' } }, b, label)),
      h('p', { class: 'dim small' }, mode === 'export' ? 'Las contraseñas de los proxies y el token del agente nunca se exportan.' : 'Los scripts importados entran desactivados. El agente de IA y Rastro no se encienden desde un archivo.')),
    actions: [{ label: 'Cancelar' }, { label: mode === 'export' ? 'Exportar' : 'Elegir archivo', cls: 'primary', onClick: () => {
      const sections = boxes.filter(([, b]) => b.checked).map(([k]) => k);
      if (!sections.length) return false;
      call(mode === 'export' ? 'exportBackup' : 'importBackup', sections);
    } }],
  });
}

// listas de filtros
function panelFilters() {
  const s = S.data.settings;
  const url = h('input', { type: 'text', placeholder: 'https://ejemplo.com/lista.txt', style: { flex: 1 } });
  const add = async () => {
    const v = url.value.trim();
    if (!v) return;
    toast('Descargando lista…');
    const err = await call('addCustomList', v);
    if (err) toast(err);
    else {
      url.value = '';
      toast('Lista agregada');
    }
  };
  url.addEventListener('keydown', (e) => e.key === 'Enter' && add());
  const rows = (S.data.filterLists || []).map((l) => setting(
    h('span', {}, l.name, l.builtin ? null : h('span', { class: 'tag', style: { marginLeft: '6px' } }, 'propia')),
    h('span', {}, `${l.license} · `, h('a', { class: 'link', onclick: () => call('newTab', { url: l.homepage }) }, 'sitio'), ` · actualizada: ${l.lastUpdated ? new Date(l.lastUpdated).toLocaleDateString('es') : l.builtin ? 'copia incluida' : 'nunca'}`, l.error ? h('span', { class: 'tag err', style: { marginLeft: '6px' } }, l.error) : null),
    h('div', { class: 'row' }, l.builtin ? null : h('button', { class: 'icon-btn', title: 'Quitar lista', onclick: () => call('removeList', l.id) }, ic('delete')), sw(l.enabled, (v) => call('setListEnabled', l.id, v)))));
  return panelShell('Listas de filtros', [h('button', { class: 'btn primary', onclick: () => {
    toast('Actualizando listas…');
    call('updateLists');
  } }, ic('reload'), 'Actualizar ahora')],
  h('p', { class: 'dim' }, `Estado: ${S.adblock.message || S.adblock.state} · Se actualizan solas cada 7 días (descarga condicional con ETag / If-Modified-Since). Última actualización: ${s.lastFilterUpdate ? new Date(s.lastFilterUpdate).toLocaleString('es') : 'nunca (se usan las copias incluidas)'}.`),
  h('div', { class: 'list' }, rows),
  h('div', { class: 'section-label', style: { margin: '20px 0 8px' } }, 'agregar lista propia'),
  h('div', { class: 'row' }, url, h('button', { class: 'btn', onclick: add }, ic('add'), 'Agregar')),
  h('p', { class: 'dim small', style: { marginTop: '22px' } }, S.info.credits));
}

// scripts de usuario
async function panelScripts() {
  S.scripts = await call('scripts');
  const rows = S.scripts.map((s) => {
    const where = s.containers.length ? s.containers.map((id) => (id === 'none' ? 'Sin contenedor' : containerOf(id)?.name || '?')).join(', ') : 'todos los contenedores';
    return h('div', { class: 'item' },
      ic('script'),
      h('div', { class: 'main', onclick: () => openPanel('script-edit', s.id) },
        h('div', { class: 't' }, s.name, s.lastError ? h('span', { class: 'tag err', style: { marginLeft: '8px' } }, 'error') : null),
        h('div', { class: 's' }, `${s.sites.join(', ') || 'sin sitios'} · ${where}${s.private ? ' + privadas' : ''} · ${{ start: 'al iniciar', ready: 'página lista', load: 'al cargar todo' }[s.runAt]} · ${s.mode === 'page' ? 'contexto de la página' : 'aislado'}`)),
      h('div', { class: 'acts show' },
        h('button', { class: 'icon-btn', title: 'Editar', onclick: () => openPanel('script-edit', s.id) }, ic('edit')),
        h('button', { class: 'icon-btn', title: 'Eliminar', onclick: async () => {
          if (await confirmDialog(`Eliminar «${s.name}»`, 'Se borrará el script y sus datos guardados.', 'Eliminar', true)) {
            await call('deleteScript', s.id);
            refreshPanel();
          }
        } }, ic('delete')),
        sw(s.enabled, async (v) => {
          await call('setScriptEnabled', s.id, v);
          refreshPanel();
        })));
  });
  return panelShell('Scripts de usuario', [
    h('button', { class: 'btn', onclick: async () => {
      if (await call('importScripts')) refreshPanel();
    } }, 'Importar'),
    h('button', { class: 'btn', onclick: () => call('exportScripts', null), disabled: !S.scripts.length }, 'Exportar'),
    h('button', { class: 'btn primary', onclick: () => openPanel('script-edit', 'new') }, ic('add'), 'Nuevo script'),
  ],
  h('p', { class: 'dim' }, 'Tus scripts se ejecutan solos en los sitios que elijas, en los contenedores que elijas. Los cambios se aplican al recargar la página.' + (S.data.settings.userScripts ? '' : ' Ahora están desactivados en Ajustes.')),
  h('div', { class: 'list' }, rows.length ? rows : h('div', { class: 'empty' }, 'Aún no tienes scripts. Crea uno para cambiar cómo se ve o funciona un sitio.')));
}

async function panelScriptEdit(arg) {
  const list = (S.scripts = await call('scripts'));
  const isNew = String(arg).startsWith('new');
  const s = isNew ? { sites: arg.includes(':') ? [arg.split(':')[1]] : [], exclude: [], runAt: 'ready', mode: 'isolated', containers: [], private: false, enabled: true, code: await call('scriptTemplate'), name: '', description: '' } : list.find((x) => x.id === arg);
  if (!s) return panelShell('Script', null, h('div', { class: 'empty' }, 'No existe'));
  const name = h('input', { type: 'text', value: s.name, placeholder: 'Nombre del script', style: { width: '100%' } });
  const desc = h('input', { type: 'text', value: s.description, placeholder: 'Descripción (opcional)', style: { width: '100%' } });
  const sites = h('textarea', { rows: 3, class: 'mono', placeholder: 'youtube.com\n*.ejemplo.com\nejemplo.com/ruta/*\n/expresión regular/', style: { width: '100%' } }, s.sites.join('\n'));
  const exclude = h('textarea', { rows: 2, class: 'mono', placeholder: 'ejemplo.com/login*', style: { width: '100%' } }, s.exclude.join('\n'));
  const runAt = h('select', {}, h('option', { value: 'start', selected: s.runAt === 'start' }, 'Al iniciar (antes que la página)'), h('option', { value: 'ready', selected: s.runAt === 'ready' }, 'Con la página lista (DOM cargado)'), h('option', { value: 'load', selected: s.runAt === 'load' }, 'Al terminar de cargar todo'));
  const mode = h('select', {}, h('option', { value: 'isolated', selected: s.mode !== 'page' }, 'Aislado — con la API kapsula, protegido de la página'), h('option', { value: 'page', selected: s.mode === 'page' }, 'Página — acceso a las variables del sitio, sin API'));
  const frames = h('input', { type: 'checkbox', checked: !!s.allFrames });
  const priv = h('input', { type: 'checkbox', checked: !!s.private });
  let chosen = new Set(s.containers);
  const chips = h('div', { class: 'chips', style: { justifyContent: 'flex-start' } });
  const paintChips = () => {
    const all = chosen.size === 0;
    chips.replaceChildren(
      h('span', { class: 'chip' + (all ? ' selected' : ''), '--cc': '#51CD00', onclick: () => {
        chosen = new Set();
        paintChips();
      } }, 'Todos'),
      h('span', { class: 'chip' + (chosen.has('none') ? ' selected' : ''), '--cc': '#55636A', onclick: () => toggle('none') }, ic('block'), 'Sin contenedor'),
      ...S.data.containers.map((c) => h('span', { class: 'chip' + (chosen.has(c.id) ? ' selected' : ''), '--cc': c.color, onclick: () => toggle(c.id) }, ic(c.icon), c.name)));
  };
  const toggle = (id) => {
    chosen.has(id) ? chosen.delete(id) : chosen.add(id);
    paintChips();
  };
  paintChips();
  const code = h('textarea', { class: 'mono', spellcheck: 'false', style: { width: '100%', minHeight: '360px', fontSize: '12.5px', lineHeight: '1.5', tabSize: 2, whiteSpace: 'pre' } }, s.code);
  code.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const { selectionStart: a, selectionEnd: b } = code;
      code.setRangeText('  ', a, b, 'end');
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save();
    }
  });
  const save = async () => {
    const saved = await call('saveScript', { id: isNew ? undefined : s.id, name: name.value, description: desc.value, sites: sites.value, exclude: exclude.value, runAt: runAt.value, mode: mode.value, allFrames: frames.checked, private: priv.checked, containers: [...chosen], code: code.value, enabled: s.enabled });
    toast('Script guardado. Recarga la página para aplicarlo.');
    if (isNew) openPanel('script-edit', saved.id);
  };
  const field = (label, el, help) => h('label', { class: 'field', style: { display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '14px' } }, h('span', { class: 'section-label' }, label), el, help ? h('span', { class: 'dim small' }, help) : null);
  return panelShell(isNew ? 'Nuevo script' : s.name, [
    h('button', { class: 'btn', onclick: () => openPanel('scripts') }, 'Volver'),
    h('button', { class: 'btn primary', onclick: save }, ic('save'), 'Guardar'),
  ],
  s.lastError ? h('div', { class: 'notice error', style: { margin: '0 0 16px', maxWidth: 'none', padding: 0 } }, h('p', { class: 'code', style: { color: 'var(--red)' } }, 'Último error: ' + s.lastError.message)) : null,
  field('nombre', name), field('descripción', desc),
  field('sitios', sites, 'Uno por línea. «ejemplo.com» incluye subdominios; «www.ejemplo.com» es exacto; «*» = todos; /regex/ contra la URL completa.'),
  field('excepciones', exclude, 'Páginas donde no debe ejecutarse (mismo formato).'),
  h('div', { class: 'row', style: { gap: '18px', marginBottom: '14px' } }, field('cuándo', runAt), field('modo', mode)),
  field('contenedores', chips),
  h('div', { class: 'row', style: { gap: '18px', marginBottom: '14px' } }, h('label', { class: 'row small' }, priv, 'También en pestañas privadas'), h('label', { class: 'row small' }, frames, 'También dentro de iframes')),
  field('código', code, 'Ctrl+S guarda. En modo aislado el objeto «kapsula» da acceso a almacenamiento, CSS, peticiones con las cookies del contenedor, avisos, pestañas y comandos.'));
}

// agentes de IA (MCP)
async function panelAgent() {
  const s = S.data.settings;
  const st = await call('mcpStatus');
  const allowed = new Set(s.mcpContainers || []);
  const chips = h('div', { class: 'chips', style: { justifyContent: 'flex-start' } },
    h('span', { class: 'chip' + (allowed.has('none') ? ' selected' : ''), '--cc': '#55636A', onclick: () => toggleC('none') }, ic('block'), 'Sin contenedor'),
    ...S.data.containers.map((c) => h('span', { class: 'chip' + (allowed.has(c.id) ? ' selected' : ''), '--cc': c.color, onclick: () => toggleC(c.id) }, ic(c.icon), c.name)));
  const toggleC = async (id) => {
    allowed.has(id) ? allowed.delete(id) : allowed.add(id);
    await call('mcpSet', { mcpContainers: [...allowed] });
    refreshPanel();
  };
  const copyBtn = (text, label = 'Copiar') => h('button', { class: 'btn', onclick: () => {
    call('copy', text);
    toast('Copiado');
  } }, ic('copy'), label);
  const pre = (text) => h('pre', { class: 'mono small', style: { background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: '8px', padding: '10px', whiteSpace: 'pre-wrap', wordBreak: 'break-all', userSelect: 'text', margin: '6px 0' } }, text);
  const port = h('input', { type: 'number', value: s.mcpPort, min: '1024', max: '65535', style: { width: '110px' }, onchange: async () => {
    await call('mcpSet', { mcpPort: Number(port.value) || 47321 });
    refreshPanel();
  } });
  return panelShell('Agentes de IA (MCP)', null,
    h('p', { class: 'dim' }, 'Permite que un modelo como Claude use Kapsula a través del protocolo MCP: abrir pestañas, leer páginas, hacer clic, escribir y tomar capturas. Solo escucha en tu computadora (127.0.0.1), exige un token y solo puede usar los contenedores que elijas. Nunca puede tocar pestañas privadas. Las pestañas que usa muestran 🤖.'),
    setting('Activar servidor MCP', st.message || '', sw(s.mcpEnabled, async (v) => {
      await call('mcpSet', { mcpEnabled: v });
      refreshPanel();
    })),
    s.mcpEnabled ? h('div', {},
      h('div', { class: 'section-label', style: { margin: '16px 0 6px' } }, 'contenedores permitidos'),
      chips,
      h('p', { class: 'dim small' }, 'Por defecto solo «Agente», un contenedor aparte: el modelo no ve tus sesiones de correo, banco o redes. Si permites otro contenedor, el modelo podrá usar las cuentas abiertas ahí.'),
      setting('Permitir ejecutar JavaScript', 'Agrega la herramienta «evaluate» (ejecuta código en las páginas). Desactivado por defecto.', sw(s.mcpAllowEval, async (v) => {
        await call('mcpSet', { mcpAllowEval: v });
        refreshPanel();
      })),
      setting('Mostrar al frente lo que hace el agente', 'Apagado: el agente trabaja en segundo plano sin quitarte el foco (sus pestañas siguen dibujándose aunque no las veas). Encendido: cada acción trae su pestaña al frente.', sw(s.mcpBringToFront, async (v) => {
        await call('mcpSet', { mcpBringToFront: v });
        refreshPanel();
      })),
      setting('Puede crear sus propios contenedores', 'Contenedores marcados «del agente», con proxy e identidad si los pide; solo puede cambiar o borrar esos. Las pestañas efímeras (temporales) siempre están permitidas.', sw(s.mcpManageContainers !== false, async (v) => {
        await call('mcpSet', { mcpManageContainers: v });
        refreshPanel();
      })),
      setting('Puede leer y escribir cookies', 'En los contenedores permitidos, incluidas las de inicio de sesión: así copia sesiones de un contenedor a otro. Quien tenga tus cookies puede entrar a tus cuentas.', sw(s.mcpCookies !== false, async (v) => {
        await call('mcpSet', { mcpCookies: v });
        refreshPanel();
      })),
      setting('Puerto', 'Cambia si otro programa usa el mismo.', port),
      h('div', { class: 'section-label', style: { margin: '18px 0 6px' } }, 'permisos y seguridad'),
      setting('Pedir permiso antes de', 'El agente espera tu respuesta en una barra sobre la pestaña.', (() => {
        const sel = h('select', { onchange: () => call('mcpSet', { mcpConfirm: sel.value }) },
          h('option', { value: 'sensitive', selected: (s.mcpConfirm || 'sensitive') === 'sensitive' }, 'Acciones delicadas (pagar, publicar, borrar, contraseñas, subir archivos)'),
          h('option', { value: 'all', selected: s.mcpConfirm === 'all' }, 'Cualquier acción (clic, escribir, navegar)'),
          h('option', { value: 'never', selected: s.mcpConfirm === 'never' }, 'Nunca'));
        return sel;
      })()),
      ...(s.mcpConfirmTrusted || []).map((site) => setting(h('span', {}, 'Sin preguntar en ', h('span', { class: 'mono' }, site)), null, h('button', { class: 'btn ghost', onclick: async () => {
        await call('mcpSet', { mcpConfirmTrusted: (s.mcpConfirmTrusted || []).filter((x) => x !== site) });
        refreshPanel();
      } }, 'Quitar'))),
      setting('Carpeta para subir archivos', s.mcpUploadDir ? h('span', { class: 'mono' }, s.mcpUploadDir) : 'Ninguna: el agente no puede subir archivos a sitios web. Solo podrá subir los de la carpeta que elijas.', h('div', { class: 'row' },
        h('button', { class: 'btn', onclick: async () => {
          await call('mcpChooseUploadDir');
          refreshPanel();
        } }, s.mcpUploadDir ? 'Cambiar' : 'Elegir'),
        s.mcpUploadDir ? h('button', { class: 'btn ghost', onclick: () => call('mcpOpenUploadDir') }, 'Abrir') : null,
        s.mcpUploadDir ? h('button', { class: 'btn ghost', onclick: async () => {
          await call('mcpSet', { mcpUploadDir: '' });
          refreshPanel();
        } }, 'Quitar') : null)),
      setting('Historial de acciones', 'Guarda en tu computadora cada acción del agente (herramienta, sitio y resultado). Lo que escribe en campos de contraseña no se guarda.', sw(s.mcpHistory !== false, async (v) => {
        await call('mcpSet', { mcpHistory: v });
        refreshPanel();
      })),
      setting('Captura tras cada acción', 'Agrega al historial una miniatura de la página después de cada clic, escritura o navegación.', sw(!!s.mcpHistoryShots, (v) => call('mcpSet', { mcpHistoryShots: v }))),
      h('div', { class: 'row', style: { marginTop: '8px' } }, h('button', { class: 'btn', onclick: () => openPanel('agent-history') }, ic('history'), 'Ver historial del agente')),
      h('div', { class: 'section-label', style: { margin: '18px 0 6px' } }, 'conectar'),
      h('p', { class: 'small' }, 'Claude Code (terminal):'), pre(st.claudeCode || ''), copyBtn(st.claudeCode || ''),
      h('p', { class: 'small', style: { marginTop: '14px' } }, 'Claude Desktop u otro cliente con configuración JSON (sin instalar nada: Kapsula hace de puente; tiene que estar abierto):'), pre(st.json || ''), copyBtn(st.json || ''),
      h('p', { class: 'small dim', style: { marginTop: '10px' } }, 'Alternativa con Node.js (mcp-remote):'), pre(st.jsonRemote || ''), copyBtn(st.jsonRemote || ''),
      h('p', { class: 'small', style: { marginTop: '14px' } }, `URL: ${st.url} · Token:`), h('div', { class: 'row' }, copyBtn(st.token || '', 'Copiar token'), h('button', { class: 'btn danger', onclick: async () => {
        if (await confirmDialog('Generar token nuevo', 'Los clientes conectados con el token anterior dejarán de funcionar.', 'Generar', true)) {
          await call('mcpRegenerateToken');
          refreshPanel();
        }
      } }, 'Generar token nuevo')),
      h('p', { class: 'dim small', style: { marginTop: '14px' } }, 'Herramientas: list_tabs, open_tab, navigate, go_back, go_forward, reload, close_tab, read_page, snapshot (también árbol de accesibilidad e iframes), click, type, press_key, hover, select_option, drag, scroll, screenshot, wait_for, handle_dialog, upload_file, list_upload_files, list_downloads, wait_download, ask_user, wait_user, list_containers' + (s.mcpAllowEval ? ', evaluate' : '') + (s.rastroEnabled ? ', wait_idle y las de Rastro (rastro_*)' : '') + '.'),
      rastroSettings(s),
    ) : null);
}

// historial del agente
async function panelAgentHistory() {
  const { rows, total } = await call('agentHistory', { limit: 300 });
  const fmt = (t) => new Date(t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const day = (t) => new Date(t).toLocaleDateString('es');
  let lastDay = '';
  const items = [];
  for (const e of rows) {
    if (day(e.ts) !== lastDay) {
      lastDay = day(e.ts);
      items.push(h('div', { class: 'section-label', style: { margin: '14px 10px 4px' } }, lastDay));
    }
    const det = h('div', { class: 'det' }, Object.keys(e.args || {}).length ? JSON.stringify(e.args) : '', e.result ? h('div', {}, '→ ' + e.result) : null);
    const shotBox = h('div');
    items.push(h('div', { class: 'hist-row' },
      h('div', { class: 'when' }, fmt(e.ts), h('div', {}, `${e.ms} ms`)),
      h('div', {}, h('div', {}, h('span', { class: 'tool' }, e.tool), ' ', e.ok ? null : h('span', { class: 'tag err' }, 'error'), e.container ? h('span', { class: 'dim small' }, ` · ${e.container}`) : null, e.url ? h('span', { class: 'dim small' }, ` · ${hostOf(e.url) || e.url}`) : null), det, shotBox),
      e.shot ? h('button', { class: 'btn ghost', onclick: async () => {
        if (shotBox.firstChild) return shotBox.replaceChildren();
        const src = await call('agentHistoryShot', e.id);
        if (src) shotBox.replaceChildren(h('img', { src }));
      } }, 'Captura') : h('span')));
  }
  return panelShell('Historial del agente', [
    h('button', { class: 'btn', onclick: () => openPanel('agent') }, 'Volver'),
    h('button', { class: 'btn danger', onclick: async () => {
      if (await confirmDialog('Borrar historial del agente', 'Se borran todas las entradas y capturas.', 'Borrar', true)) {
        await call('agentHistoryClear');
        refreshPanel();
      }
    } }, ic('delete'), 'Borrar'),
  ],
  h('p', { class: 'dim' }, total ? `${total} acciones guardadas en tu computadora (máx. 1000). Lo más reciente arriba.` : 'El agente todavía no ha hecho nada.'),
  h('div', { class: 'list' }, items));
}

// ------------------------------------------------------------------ Rastro (grabador de tráfico)
function rastroSettings(s) {
  const set = async (patch) => {
    await call('rastroSet', patch);
  };
  const full = s.rastroAnyHost && s.rastroShowSecrets && !s.rastroRedactCards;
  const hosts = h('textarea', { rows: 3, class: 'mono', style: { width: '100%' }, placeholder: 'localhost\n127.0.0.1\nmi-sitio-de-pruebas.com', disabled: s.rastroAnyHost }, (s.rastroHosts || []).join('\n'));
  hosts.addEventListener('change', () => set({ rastroHosts: hosts.value.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean) }));
  const num = (key, min, max, width = '110px') => {
    const el = h('input', { type: 'number', value: s[key], min, max, style: { width } });
    el.addEventListener('change', () => set({ [key]: Math.max(min, Math.min(max, Number(el.value) || min)) }));
    return el;
  };
  return h('div', { class: 'rastro-box' },
    h('div', { class: 'section-label', style: { margin: '22px 0 6px' } }, 'rastro · grabador de tráfico'),
    h('p', { class: 'dim small' }, 'Rastro deja que el agente grabe el tráfico de sus pestañas para pruebas: peticiones y respuestas completas, redirecciones, cookies, WebSocket y consola, y exportarlo como HAR o informe. Solo graba los contenedores permitidos arriba, nunca pestañas privadas. Mientras graba verás ● RASTRO en la barra.'),
    setting('Activar Rastro', 'Añade al agente las herramientas rastro_*. Las grabaciones se guardan solo en tu computadora.', sw(s.rastroEnabled, (v) => set({ rastroEnabled: v }))),
    s.rastroEnabled ? h('div', {},
      h('div', { class: 'setting' + (full ? ' danger-zone' : '') }, h('div', { class: 'main' }, h('div', {}, 'Control total'), h('div', { class: 's' }, full ? 'El agente puede grabar e intervenir cualquier sitio y ver cookies, tokens y números de tarjeta sin ocultar. Úsalo solo con agentes y sitios de confianza.' : 'Activa de una vez: cualquier sitio, secretos visibles y tarjetas sin ocultar. O ajústalo por partes abajo.')),
        sw(full, async (v) => {
          if (v && !(await confirmDialog('Dar control total a Rastro', 'El agente podrá grabar e interceptar cualquier sitio de sus contenedores y ver cookies, tokens y números de tarjeta sin ocultar. Sigue sin poder tocar tus otros contenedores ni las pestañas privadas.', 'Dar control total', true))) return;
          await call('rastroFullControl', v);
        })),
      setting('Grabar cualquier sitio', 'Si está apagado, mientras graba el agente solo puede navegar, inyectar e interceptar en los sitios de la lista.', sw(s.rastroAnyHost, (v) => set({ rastroAnyHost: v }))),
      s.rastroAnyHost ? null : h('div', { style: { padding: '4px 10px 10px' } }, h('div', { class: 'dim small', style: { marginBottom: '6px' } }, 'Sitios permitidos (uno por línea; incluye subdominios):'), hosts),
      setting('Ocultar números de tarjeta', 'Al guardar, las secuencias de 13 a 19 dígitos que son tarjetas válidas quedan como ****1234.', sw(s.rastroRedactCards, (v) => set({ rastroRedactCards: v }))),
      setting('Mostrar secretos al agente', 'Cookies, encabezados Authorization y tokens. Apagado: el agente ve solo los nombres y la longitud.', sw(s.rastroShowSecrets, (v) => set({ rastroShowSecrets: v }))),
      setting('Permitir intercepción', 'El agente puede pausar peticiones, cambiarlas o descartarlas (continúan solas a los 5 minutos).', sw(s.rastroIntercept, (v) => set({ rastroIntercept: v }))),
      setting('Retención por grabación', 'Al pasar el límite se descartan las peticiones más antiguas que no estén fijadas.', h('div', { class: 'row' }, num('rastroMaxExchanges', 100, 1000000), h('span', { class: 'dim small' }, 'peticiones'), num('rastroMaxMB', 16, 16384, '90px'), h('span', { class: 'dim small' }, 'MB'))),
      h('div', { class: 'row', style: { marginTop: '10px' } }, h('button', { class: 'btn primary', onclick: () => openPanel('rastro') }, ic('history'), 'Ver grabaciones')),
    ) : null);
}

async function panelRastro() {
  const s = S.data.settings;
  const [st, caps] = await Promise.all([call('rastroStatus'), call('rastroCaptures')]);
  const fmt = (n) => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : n > 1e3 ? Math.round(n / 1e3) + ' KB' : n + ' B');
  const head = [];
  if (st.recording) head.push(h('button', { class: 'btn danger', onclick: async () => {
    await call('rastroStop');
    refreshPanel();
  } }, '■ Detener'));
  else head.push(h('button', { class: 'btn primary', disabled: !s.rastroEnabled || !s.mcpEnabled, title: s.rastroEnabled && s.mcpEnabled ? 'Graba las pestañas de los contenedores del agente' : 'Activa el servidor MCP y Rastro en Agentes de IA', onclick: async () => {
    await call('rastroStart', null);
    refreshPanel();
  } }, '● Grabar'));
  head.push(h('button', { class: 'btn', onclick: () => call('rastroOpenFolder') }, ic('folder'), 'Carpeta'));
  head.push(h('button', { class: 'btn', disabled: caps.length < 2, title: 'Qué cambió entre dos grabaciones', onclick: () => compareDialog(caps) }, ic('swap'), 'Comparar'));
  head.push(h('button', { class: 'btn', title: 'Respuestas falsas permanentes y pausas manuales', onclick: () => openPanel('interceptor') }, ic('pause'), 'Interceptar'));
  head.push(h('button', { class: 'btn danger', disabled: !caps.length, onclick: async () => {
    if (await confirmDialog('Borrar todas las grabaciones', 'Se borrarán todas las grabaciones de Rastro, sus cuerpos y las exportaciones (HAR e informes). No se puede deshacer.', 'Borrar todo', true)) {
      await call('rastroWipe');
      refreshPanel();
    }
  } }, ic('delete'), 'Borrar todo'));
  const live = st.recording ? h('div', { class: 'rastro-live' },
    h('div', { class: 'row', style: { justifyContent: 'space-between' } }, h('div', {}, h('div', { class: 'rec-title' }, '● grabando · ' + st.name), h('div', { class: 'dim small' }, `${st.exchanges} peticiones · ${fmt(st.bytes)} · ${st.tabs.length} pestañas · desde ${new Date(st.startedAt).toLocaleTimeString('es')}${st.hooks ? ` · ${st.hooks} reglas de intercepción` : ''}${st.injections ? ` · ${st.injections} inyecciones` : ''}`))),
    ...(st.paused || []).map((p) => h('div', { class: 'item' }, h('span', { class: 'tag err' }, 'en pausa'), h('div', { class: 'main' }, h('div', { class: 't mono' }, `${p.method} ${p.url}`), h('div', { class: 's' }, `${p.stage === 'request' ? 'petición' : 'respuesta'} · ${p.waitingSeconds} s esperando (sigue sola a los 300 s)`)),
      h('button', { class: 'btn', onclick: () => call('rastroResume', p.id).then(refreshPanel) }, 'Continuar'),
      h('button', { class: 'btn danger', onclick: () => call('rastroDrop', p.id).then(refreshPanel) }, 'Descartar'))),
    ...(st.notes || []).map((n) => h('p', { class: 'small', style: { color: 'var(--amber)' } }, '⚠ ' + n))) : null;
  const rows = caps.map((c) => h('div', { class: 'item' },
    h('span', { class: 'tag' + (c.state === 'stopped' && !c.dropped ? '' : ' err') }, c.recording ? 'grabando' : c.state === 'stopped' ? (c.dropped ? 'incompleta' : 'completa') : 'incompleta'),
    h('div', { class: 'main' }, h('div', { class: 't' }, c.name), h('div', { class: 's' }, `${new Date(c.startedAt).toLocaleString('es')} · ${c.exchanges} peticiones · ${fmt(c.bytes)}${c.dropped ? ` · ${c.dropped} descartadas por retención` : ''} · ${c.id}`)),
    h('div', { class: 'acts show' },
      h('button', { class: 'btn primary', title: 'Ver las peticiones, buscar en los cuerpos, reenviar…', onclick: () => openPanel('rastro-capture', { id: c.id }) }, 'Abrir'),
      h('button', { class: 'btn', title: 'Exportar HAR 1.2', onclick: async () => {
        const r = await call('rastroExportHar', c.id);
        toast(`HAR exportado: ${r.entries} peticiones`);
      } }, 'HAR'),
      h('button', { class: 'btn', title: 'Informe en español (markdown)', onclick: () => call('rastroReport', c.id) }, 'Informe'),
      h('button', { class: 'icon-btn', title: 'Borrar', disabled: c.recording, onclick: async () => {
        if (await confirmDialog('Borrar grabación', `Se borrará «${c.name}» con sus cuerpos.`, 'Borrar', true)) {
          await call('rastroDelete', c.id);
          refreshPanel();
        }
      } }, ic('delete')))));
  return panelShell('Rastro', head,
    h('p', { class: 'dim' }, `El grabador de tráfico de Kapsula para agentes de IA. ${s.rastroEnabled ? `Sitios: ${s.rastroAnyHost ? 'cualquiera' : (s.rastroHosts || []).join(', ')} · secretos ${s.rastroShowSecrets ? 'visibles' : 'ocultos'} · tarjetas ${s.rastroRedactCards ? 'ocultas' : 'sin ocultar'}.` : 'Está desactivado: actívalo en Ajustes → Agentes de IA.'} Todo se guarda en ${st.dir}.`),
    live,
    h('div', { class: 'section-label', style: { margin: '18px 0 6px' } }, 'grabaciones'),
    h('div', { class: 'list' }, rows.length ? rows : h('div', { class: 'empty' }, 'Sin grabaciones. El agente las crea con rastro_start, o pulsa ● Grabar.')));
}

function compareDialog(caps) {
  const opt = (c, i) => h('option', { value: c.id, selected: undefined }, `${c.name} · ${new Date(c.startedAt).toLocaleString('es')} · ${c.exchanges}`);
  const a = h('select', {}, ...caps.map(opt));
  const b = h('select', {}, ...caps.map(opt));
  if (caps[1]) a.value = caps[1].id;
  b.value = caps[0].id;
  dialog({ title: 'Comparar grabaciones', width: 620, body: h('div', {}, h('label', { class: 'field' }, h('span', {}, 'antes'), a), h('label', { class: 'field' }, h('span', {}, 'después'), b)),
    actions: [{ label: 'Cancelar' }, { label: 'Comparar', cls: 'primary', onClick: () => openPanel('rastro-compare', { a: a.value, b: b.value }) }] });
}

const statusTag = (r) => h('span', { class: 'tag' + (r.error || r.status >= 400 ? ' err' : '') }, r.error ? 'error' : String(r.status ?? '…'));
const shortUrl = (u) => (u.length > 140 ? u.slice(0, 140) + '…' : u);

async function panelRastroCapture(arg) {
  const st = (S.rcap ||= { text: '', type: '', errors: false, q: '', search: null });
  if (st.id !== arg.id) Object.assign(st, { id: arg.id, text: '', type: '', errors: false, q: '', search: null });
  const data = await call('rastroExchanges', arg.id, { text: st.text, type: st.type, errors: st.errors }, 0);
  const filter = h('input', { type: 'text', value: st.text, placeholder: 'filtrar por URL', style: { flex: '1' } });
  let ft;
  filter.addEventListener('input', () => {
    clearTimeout(ft);
    ft = setTimeout(() => {
      st.text = filter.value;
      refreshPanel();
    }, 250);
  });
  const types = ['', 'Document', 'XHR', 'Fetch', 'Script', 'Stylesheet', 'Image', 'Font', 'Media', 'WebSocket', 'Other'];
  const type = h('select', { onchange: () => {
    st.type = type.value;
    refreshPanel();
  } }, ...types.map((t) => h('option', { value: t, selected: t === st.type }, t || 'todos los tipos')));
  const errors = h('label', { class: 'row small' }, h('input', { type: 'checkbox', checked: st.errors, onchange: (e) => {
    st.errors = e.target.checked;
    refreshPanel();
  } }), 'solo errores');
  const q = h('input', { type: 'text', value: st.q, placeholder: 'buscar en cuerpos y encabezados (texto o /regex/)', style: { flex: '1' } });
  const doSearch = async () => {
    st.q = q.value.trim();
    st.search = st.q ? await call('rastroSearch', arg.id, st.q) : null;
    refreshPanel();
  };
  q.addEventListener('keydown', (e) => e.key === 'Enter' && doSearch());
  const rowOf = (r) => h('tr', { class: 'clickable', onclick: () => openPanel('rastro-exchange', { id: r.id, back: arg }) },
    h('td', {}, statusTag(r)), h('td', {}, r.method), h('td', {}, r.type || ''), h('td', {}, r.bytes ? fmtBytes(r.bytes) : ''), h('td', { title: r.url }, shortUrl(r.url)));
  const body = [
    h('div', { class: 'row', style: { marginBottom: '8px' } }, q, h('button', { class: 'btn', onclick: doSearch }, ic('search'), 'Buscar')),
  ];
  if (st.search) {
    body.push(st.search.error ? h('p', { style: { color: 'var(--red)' } }, st.search.error) : h('div', {},
      h('div', { class: 'section-label' }, `${st.search.matches.length} coincidencias${st.search.truncated ? ' (recortado)' : ''} · ${fmtBytes(st.search.scannedBytes)} revisados`),
      h('table', { class: 'perf-table' }, ...st.search.matches.map((m) => h('tr', { class: 'clickable', onclick: () => openPanel('rastro-exchange', { id: m.id, back: arg }) },
        h('td', {}, statusTag(m)), h('td', {}, m.in), h('td', { title: m.url }, h('div', {}, shortUrl(m.url)), h('div', { class: 'dim' }, m.snippet)))))));
  }
  body.push(h('div', { class: 'row', style: { margin: '14px 0 8px' } }, filter, type, errors),
    h('div', { class: 'dim small' }, `${data.total} peticiones${data.total > data.rows.length ? ` (se muestran ${data.rows.length})` : ''}`),
    h('table', { class: 'perf-table' }, ...data.rows.map(rowOf)));
  return panelShell(`Rastro · ${data.capture?.name || arg.id}`, [h('button', { class: 'btn', onclick: () => openPanel('rastro') }, ic('back'), 'Grabaciones')], ...body);
}

function headersBlock(title, list) {
  return h('div', {}, h('div', { class: 'section-label' }, title),
    h('table', { class: 'perf-table' }, ...list.map((x) => h('tr', {}, h('td', { style: { color: 'var(--cyan)', width: '1%' } }, x.name), h('td', { style: { whiteSpace: 'normal', wordBreak: 'break-all' } }, x.value)))));
}

function bodyBlock(title, b) {
  if (!b) return null;
  let text = b.text;
  if (text && /json/.test(b.contentType || '')) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch { /* no era JSON completo */ }
  }
  return h('div', {}, h('div', { class: 'section-label' }, `${title} · ${b.contentType || ''} · ${fmtBytes(b.bytes)}${b.truncated ? ' (se muestran 256 KB)' : ''}`),
    text != null ? h('pre', { class: 'code-view' }, text.slice(0, 200000)) : h('p', { class: 'dim' }, 'Contenido binario (exporta el HAR para verlo).'));
}

async function panelRastroExchange(arg) {
  const e = await call('rastroExchange', arg.id);
  const copy = async (fmt, label) => {
    navigator.clipboard.writeText(await call('rastroAsCode', e.id, fmt));
    toast(`Copiado como ${label} (incluye tus cookies y tokens: no lo compartas)`);
  };
  const ms = e.endTs && e.ts ? Math.round((e.endTs - e.ts) * 1000) : null;
  return panelShell(`${e.method} ${statusLabel(e)}`, [
    arg.back ? h('button', { class: 'btn', onclick: () => openPanel('rastro-capture', arg.back) }, ic('back'), 'Volver') : null,
    h('button', { class: 'btn', onclick: (ev) => menu(ev.currentTarget, [
      { label: 'cURL (bash)', icon: 'terminal', onClick: () => copy('curl', 'cURL') },
      { label: 'PowerShell', icon: 'terminal', onClick: () => copy('powershell', 'PowerShell') },
      { label: 'fetch (JavaScript)', icon: 'code', onClick: () => copy('fetch', 'fetch') },
      { label: 'Python (requests)', icon: 'code', onClick: () => copy('python', 'Python') },
    ]) }, ic('copy'), 'Copiar como…'),
    h('button', { class: 'btn', onclick: () => {
      const r = e.respBody;
      responderDialog({ pattern: e.url.split('#')[0], method: e.method, status: e.status || 200, contentType: (e.respHeaders.find((x) => x.name.toLowerCase() === 'content-type') || {}).value || 'text/plain', body: r?.text || '' });
    } }, ic('pause'), 'Responder siempre así…'),
    h('button', { class: 'btn primary', onclick: () => openPanel('repeater', { req: e.request, from: e.id }) }, ic('reload'), 'Reenviar…'),
  ],
  h('div', { class: 'mono small', style: { wordBreak: 'break-all', margin: '4px 0 10px' } }, e.url),
  h('div', { class: 'dim small' }, [e.resourceType, e.protocol, e.remoteIP, ms != null ? ms + ' ms' : null, e.fromCache ? 'de caché' : null, e.sw ? (e.sw === 'made' ? 'hecha por service worker' : 'contestada por service worker') : null, e.error].filter(Boolean).join(' · ')),
  headersBlock('encabezados de la petición', e.reqHeaders),
  bodyBlock('cuerpo de la petición', e.reqBody),
  headersBlock('encabezados de la respuesta', e.respHeaders),
  bodyBlock('cuerpo de la respuesta', e.respBody));
}
const statusLabel = (e) => (e.error ? 'error' : String(e.status ?? ''));

const headersToText = (list) => (list || []).map((x) => `${x.name}: ${x.value}`).join('\n');
const textToHeaders = (t) => t.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
  const i = l.indexOf(':', l.startsWith(':') ? 1 : 0);
  return i > 0 ? { name: l.slice(0, i).trim(), value: l.slice(i + 1).trim() } : null;
}).filter(Boolean);

async function panelRepeater(arg) {
  const st = (S.rep ||= {});
  if (arg?.req && st.from !== (arg.from ?? 'x')) Object.assign(st, { from: arg.from ?? 'x', req: { ...arg.req }, res: null, container: sel()?.private ? '' : sel()?.containerId || '' });
  st.req ||= { method: 'GET', url: 'https://', headers: [], body: '' };
  const method = h('select', {}, ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => h('option', { selected: m === st.req.method }, m)));
  const url = h('input', { type: 'text', value: st.req.url, style: { flex: '1' }, spellcheck: 'false' });
  const headers = h('textarea', { rows: 8, spellcheck: 'false', class: 'code-input' }, headersToText(st.req.headers));
  const body = h('textarea', { rows: 6, spellcheck: 'false', class: 'code-input', placeholder: 'cuerpo (opcional)' }, st.req.binary ? '' : st.req.body || '');
  const cont = h('select', {}, h('option', { value: '' }, 'Sin contenedor'), ...S.data.containers.map((c) => h('option', { value: c.id, selected: c.id === st.container }, c.name)));
  const collect = () => {
    st.req = { method: method.value, url: url.value.trim(), headers: textToHeaders(headers.value), body: body.value, binary: false };
    st.container = cont.value;
  };
  const sendIt = async () => {
    collect();
    st.res = { sending: true };
    refreshPanel();
    st.res = await call('rastroReplay', st.req, st.container || null);
    refreshPanel();
  };
  const r = st.res;
  let out = null;
  if (r?.sending) out = h('div', { class: 'empty' }, 'Enviando…');
  else if (r?.error) out = h('p', { style: { color: 'var(--red)' } }, r.error);
  else if (r) {
    let text = r.body;
    if (r.encoding === 'utf8' && /json/.test(r.contentType)) {
      try {
        text = JSON.stringify(JSON.parse(r.body), null, 2);
      } catch { /* recortado */ }
    }
    out = h('div', {}, h('div', { class: 'row' }, statusTag(r), h('span', { class: 'mono small' }, `${r.statusText || ''} · ${r.ms} ms · ${fmtBytes(r.bytes)}${r.truncated ? ' (recortado)' : ''}`)),
      headersBlock('encabezados de la respuesta', r.headers),
      h('div', { class: 'section-label' }, 'cuerpo'), r.encoding === 'utf8' ? h('pre', { class: 'code-view' }, text) : h('p', { class: 'dim' }, 'Contenido binario'));
  }
  return panelShell('Reenviar petición', [h('button', { class: 'btn primary', onclick: sendIt }, ic('play'), 'Enviar')],
    h('p', { class: 'dim small' }, 'Se envía con las cookies del contenedor elegido, sin abrir la página. Las redirecciones no se siguen: verás la respuesta tal cual.'),
    h('div', { class: 'row' }, method, url), h('label', { class: 'field' }, h('span', {}, 'contenedor (cookies)'), cont),
    h('label', { class: 'field' }, h('span', {}, 'encabezados (uno por línea: Nombre: valor)'), headers),
    h('label', { class: 'field' }, h('span', {}, 'cuerpo'), body),
    out ? h('div', { class: 'section-label', style: { marginTop: '18px' } }, 'respuesta') : null, out);
}

async function panelRastroCompare(arg) {
  const r = await call('rastroCompare', arg.a, arg.b);
  const list = (title, items, fn) => items.length ? h('div', {}, h('div', { class: 'section-label' }, `${title} (${items.length})`), h('table', { class: 'perf-table' }, ...items.slice(0, 300).map(fn))) : null;
  return panelShell('Comparar grabaciones', [h('button', { class: 'btn', onclick: () => openPanel('rastro') }, ic('back'), 'Grabaciones'),
    h('button', { class: 'btn', onclick: () => {
      navigator.clipboard.writeText(r.text);
      toast('Comparación copiada');
    } }, ic('copy'), 'Copiar')],
  h('p', {}, `${r.totals.a} → ${r.totals.b} peticiones · ${r.same} iguales · ${r.changed.length} cambiaron · ${r.onlyA.length} desaparecieron · ${r.onlyB.length} nuevas`),
  h('p', { class: 'dim small' }, 'Se agrupan por método + ruta + nombres de parámetros (los valores suelen cambiar en cada visita).'),
  list('cambiaron', r.changed, (c) => h('tr', { class: 'clickable', onclick: () => openPanel('rastro-exchange', { id: c.b }) }, h('td', { style: { color: 'var(--amber)' } }, c.diffs.join(' · ')), h('td', { title: c.key }, shortUrl(c.key)))),
  list('solo en la segunda (nuevas)', r.onlyB, (c) => h('tr', { class: 'clickable', onclick: () => openPanel('rastro-exchange', { id: c.id }) }, h('td', { style: { color: 'var(--neon)' } }, '+ ' + (c.status ?? 'error')), h('td', { title: c.key }, shortUrl(c.key)))),
  list('solo en la primera (desaparecieron)', r.onlyA, (c) => h('tr', { class: 'clickable', onclick: () => openPanel('rastro-exchange', { id: c.id }) }, h('td', { style: { color: 'var(--red)' } }, '− ' + (c.status ?? 'error')), h('td', { title: c.key }, shortUrl(c.key)))));
}

function responderDialog(rule = {}) {
  const name = h('input', { type: 'text', value: rule.name || '', placeholder: 'opcional' });
  const pattern = h('input', { type: 'text', value: rule.pattern || '', placeholder: '*://api.ejemplo.com/usuarios*', spellcheck: 'false', style: { width: '100%' } });
  const method = h('select', {}, ...['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => h('option', { value: m, selected: (rule.method || '') === m }, m || 'cualquier método')));
  const status = h('input', { type: 'number', value: rule.status || 200, min: 100, max: 599, style: { width: '90px' } });
  const ctype = h('input', { type: 'text', value: rule.contentType || 'application/json; charset=utf-8', style: { flex: '1' } });
  const delay = h('input', { type: 'number', value: rule.delayMs || 0, min: 0, max: 60000, style: { width: '90px' } });
  const headers = h('textarea', { rows: 3, class: 'code-input', spellcheck: 'false', placeholder: 'Access-Control-Allow-Origin: *' }, headersToText(rule.headers));
  const body = h('textarea', { rows: 10, class: 'code-input', spellcheck: 'false', placeholder: '{"ok": true}' }, rule.body || '');
  dialog({
    title: rule.id ? 'Editar respuesta falsa' : 'Nueva respuesta falsa',
    width: 720,
    body: h('div', {}, h('p', { class: 'dim small' }, 'Cuando una pestaña (no privada) pida una URL que coincide, Kapsula contesta con esto sin ir a la red. * es comodín. Sigue activa hasta que la apagues.'),
      h('label', { class: 'field' }, h('span', {}, 'patrón de URL'), pattern),
      h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'método'), method), h('label', { class: 'field' }, h('span', {}, 'estado'), status), h('label', { class: 'field', style: { flex: '1' } }, h('span', {}, 'tipo de contenido'), ctype), h('label', { class: 'field' }, h('span', {}, 'retraso ms'), delay)),
      h('label', { class: 'field' }, h('span', {}, 'encabezados extra'), headers),
      h('label', { class: 'field' }, h('span', {}, 'cuerpo'), body),
      h('label', { class: 'field' }, h('span', {}, 'nombre'), name)),
    actions: [{ label: 'Cancelar' }, { label: 'Guardar', cls: 'primary', onClick: async () => {
      if (!pattern.value.trim()) return pattern.focus(), false;
      const r = await call('responderSave', { id: rule.id, name: name.value, pattern: pattern.value, method: method.value, status: Number(status.value), contentType: ctype.value, delayMs: Number(delay.value), headers: textToHeaders(headers.value), body: body.value, enabled: rule.enabled !== false });
      if (r) toast('Respuesta falsa guardada: recarga la página para verla');
      if (S.panel === 'interceptor') refreshPanel();
    } }],
  });
}

function pausedEditor(p) {
  const isReq = p.stage === 'request';
  const method = h('select', {}, ...['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].map((m) => h('option', { selected: m === p.method }, m)));
  const url = h('input', { type: 'text', value: p.url, spellcheck: 'false', style: { width: '100%' } });
  const status = h('input', { type: 'number', value: p.status || 200, min: 100, max: 599, style: { width: '90px' } });
  const headers = h('textarea', { rows: 8, class: 'code-input', spellcheck: 'false' }, headersToText(p.headers));
  const body = h('textarea', { rows: 10, class: 'code-input', spellcheck: 'false' }, p.body || '');
  dialog({
    title: isReq ? 'Petición en pausa' : 'Respuesta en pausa',
    width: 760,
    body: h('div', {}, h('p', { class: 'dim small' }, `${p.method} ${p.url} · sigue sola a los 5 minutos.`),
      isReq ? h('div', { class: 'row' }, method, url) : h('label', { class: 'field' }, h('span', {}, 'estado'), status),
      h('label', { class: 'field' }, h('span', {}, 'encabezados'), headers),
      h('label', { class: 'field' }, h('span', {}, 'cuerpo'), body)),
    actions: [
      { label: 'Descartar', cls: 'danger', onClick: () => call('pausedDrop', p.id) },
      { label: 'Continuar sin cambios', onClick: () => call('pausedResume', p.id, {}) },
      { label: 'Continuar con cambios', cls: 'primary', onClick: () => call('pausedResume', p.id, isReq ? { method: method.value, url: url.value, headers: textToHeaders(headers.value), body: body.value } : { status: Number(status.value), headers: textToHeaders(headers.value), body: body.value }) },
    ],
  });
}

async function panelInterceptor() {
  const st = await call('interceptorStatus');
  const pat = h('input', { type: 'text', placeholder: '*://ejemplo.com/api/*', spellcheck: 'false', style: { flex: '1' } });
  const stage = h('select', {}, h('option', { value: 'request' }, 'petición'), h('option', { value: 'response' }, 'respuesta'));
  const addBp = async () => {
    if (!pat.value.trim()) return pat.focus();
    await call('breakpointAdd', { pattern: pat.value.trim(), stage: stage.value });
    refreshPanel();
  };
  pat.addEventListener('keydown', (e) => e.key === 'Enter' && addBp());
  return panelShell('Interceptar', [h('button', { class: 'btn primary', onclick: () => responderDialog({}) }, ic('add'), 'Respuesta falsa')],
    h('p', { class: 'dim' }, 'Herramientas para probar sitios: respuestas falsas permanentes y pausas para ver y editar peticiones a mano. Actúan en tus pestañas no privadas, en el marco principal de cada página.'),
    st.paused.length ? h('div', {}, h('div', { class: 'section-label' }, `en pausa (${st.paused.length})`),
      h('div', { class: 'list' }, ...st.paused.map((p) => h('div', { class: 'item' }, h('span', { class: 'tag err' }, p.stage === 'request' ? 'petición' : 'respuesta'),
        h('div', { class: 'main' }, h('div', { class: 't mono' }, `${p.method} ${shortUrl(p.url)}`), h('div', { class: 's' }, `${p.waitingSeconds} s esperando`)),
        h('div', { class: 'acts show' }, h('button', { class: 'btn primary', onclick: () => pausedEditor(p) }, 'Ver y editar'), h('button', { class: 'btn', onclick: () => call('pausedResume', p.id, {}) }, 'Continuar'), h('button', { class: 'btn danger', onclick: () => call('pausedDrop', p.id) }, 'Descartar')))))) : null,
    h('div', { class: 'section-label', style: { marginTop: '14px' } }, 'pausas'),
    h('div', { class: 'row', style: { marginBottom: '8px' } }, pat, stage, h('button', { class: 'btn', onclick: addBp }, ic('pause'), 'Pausar')),
    h('div', { class: 'list' }, st.breakpoints.length ? st.breakpoints.map((b) => h('div', { class: 'item' }, h('div', { class: 'main' }, h('div', { class: 't mono' }, b.pattern), h('div', { class: 's' }, `pausa la ${b.stage === 'request' ? 'petición' : 'respuesta'}${b.method ? ' · ' + b.method : ''} · se quitan al cerrar Kapsula`)),
      h('button', { class: 'icon-btn', title: 'Quitar', onclick: async () => {
        await call('breakpointRemove', b.id);
        refreshPanel();
      } }, ic('delete')))) : h('div', { class: 'empty' }, 'Sin pausas.')),
    h('div', { class: 'section-label', style: { marginTop: '14px' } }, 'respuestas falsas'),
    h('div', { class: 'list' }, st.rules.length ? st.rules.map((r) => h('div', { class: 'item' },
      sw(r.enabled !== false, async (v) => {
        await call('responderToggle', r.id, v);
        refreshPanel();
      }),
      h('div', { class: 'main' }, h('div', { class: 't mono' }, (r.method ? r.method + ' ' : '') + r.pattern), h('div', { class: 's' }, [r.name, `responde ${r.status}`, r.contentType, r.delayMs ? `tras ${r.delayMs} ms` : null, `${r.hits} usos`, r.byAgent ? 'creada por el agente (solo en sitios de Rastro)' : null].filter(Boolean).join(' · '))),
      h('div', { class: 'acts show' }, h('button', { class: 'icon-btn', title: 'Editar', onclick: () => responderDialog(r) }, ic('edit')),
        h('button', { class: 'icon-btn', title: 'Eliminar', onclick: async () => {
          await call('responderRemove', r.id);
          refreshPanel();
        } }, ic('delete'))))) : h('div', { class: 'empty' }, 'Sin respuestas falsas.')));
}

// ------------------------------------------------------------------ eventos
const fmtDate = (t) => (t ? new Date(t).toLocaleString('es') : 'nunca');

function updateText() {
  const u = S.updateState;
  const s = S.data.settings;
  if (!u || u.state === 'idle') return `Tienes la versión ${S.info.version} · última comprobación: ${fmtDate(s.lastUpdateCheck)}`;
  if (u.state === 'latest') return `Tienes la última versión (${S.info.version})`;
  if (u.state === 'downloading') return `Descargando Kapsula ${u.latest}… ${u.progress || 0} %`;
  if (u.state === 'ready') return `Kapsula ${u.latest} está lista` + (s.autoUpdate !== false ? ': se instalará al cerrar Kapsula.' : '. Pulsa «Reiniciar y actualizar».');
  if (u.state === 'available') return `Hay una versión nueva: ${u.latest} (tienes ${S.info.version})`;
  if (u.state === 'error') return 'No se pudo actualizar: ' + (u.error || 'error desconocido');
  return '';
}

function renderNoteBar() {
  const bar = $('#notebar');
  const t = sel();
  const rec = S.tabs.recording;
  const notes = [];
  if (rec) notes.push(h('span', { class: 'note rec' }, `grabando guion · ${rec.steps} pasos${rec.tabId !== t?.id ? ' (en otra pestaña)' : ''}`),
    h('button', { class: 'btn primary', onclick: () => stopRecordingDialog() }, 'Detener y guardar'),
    h('button', { class: 'btn ghost', onclick: () => call('recStop', true) }, 'Descartar'));
  const icp = S.tabs.interceptor;
  if (S.updateState?.state === 'ready') notes.push(h('span', { class: 'note' }, `Kapsula ${S.updateState.latest} está lista`),
    h('button', { class: 'btn primary', onclick: () => call('updateNow') }, 'Reiniciar y actualizar'));
  if (icp?.paused) notes.push(h('span', { class: 'note rec' }, `${icp.paused} ${icp.paused === 1 ? 'petición en pausa' : 'peticiones en pausa'}`),
    h('button', { class: 'btn primary', onclick: () => openPanel('interceptor') }, 'Revisar'));
  if (t?.emulation) notes.push(h('span', { class: 'note' }, ic('code'), 'emulando: ' + t.emulation),
    h('button', { class: 'btn ghost', onclick: () => emulationDialog() }, 'Cambiar'),
    h('button', { class: 'btn ghost', onclick: () => call('setEmulation', t.id, null) }, 'Quitar'));
  bar.hidden = !notes.length;
  const key = JSON.stringify([rec, t?.id, t?.emulation, icp?.paused, S.updateState?.state]);
  if (bar.dataset.key !== key) {
    bar.dataset.key = key;
    bar.replaceChildren(...notes);
  }
}

function stopRecordingDialog() {
  const name = h('input', { type: 'text', placeholder: 'Ej.: Entrar al panel y descargar el informe', maxlength: '80' });
  dialog({
    title: 'Guardar guion',
    body: h('div', {}, h('label', { class: 'field' }, h('span', {}, 'nombre'), name), h('p', { class: 'dim small' }, 'Las contraseñas no se guardan: al repetir el guion, esos pasos se omiten y los escribes tú.')),
    actions: [{ label: 'Descartar', onClick: () => call('recStop', true) }, { label: 'Guardar', cls: 'primary', onClick: async () => {
      const m = await call('recStop', false, name.value);
      toast(m ? `Guion «${m.name}» guardado (${m.steps.length} pasos)` : 'No había acciones que guardar');
    } }],
  });
}

async function emulationDialog() {
  const t = sel();
  if (!t) return;
  const o = await call('emulationOptions');
  const cur = (await call('getEmulation', t.id)) || {};
  const opt = (v, label, selv) => h('option', { value: v, selected: String(selv ?? '') === String(v) }, label);
  const device = h('select', {}, opt('', 'Normal (ventana actual)', cur.device), ...o.devices.map((d) => opt(d.key, `${d.label} · ${d.width}×${d.height}`, cur.device)), opt('custom', 'Personalizado…', cur.device));
  const w = h('input', { type: 'number', value: cur.width || 1024, min: 200, max: 4000, style: { width: '90px' } });
  const hh = h('input', { type: 'number', value: cur.height || 768, min: 200, max: 4000, style: { width: '90px' } });
  const custom = h('div', { class: 'row', hidden: cur.device !== 'custom' }, w, '×', hh);
  device.addEventListener('change', () => (custom.hidden = device.value !== 'custom'));
  const net = h('select', {}, opt('', 'Sin límite', cur.network), ...o.networks.map((n) => opt(n.key, n.label, cur.network)));
  const cpu = h('select', {}, ...o.cpu.map((c) => opt(c.key, c.label, cur.cpu || 1)));
  const scheme = h('select', {}, opt('', 'El de la página', cur.scheme), opt('dark', 'Oscuro', cur.scheme), opt('light', 'Claro', cur.scheme));
  const motion = h('input', { type: 'checkbox', checked: !!cur.reducedMotion });
  dialog({
    title: 'Emulación en esta pestaña',
    body: h('div', {}, h('p', { class: 'dim small' }, 'Solo afecta a esta pestaña y se quita al cerrarla. Recarga para ver la carga completa con estas condiciones.'),
      h('label', { class: 'field' }, h('span', {}, 'dispositivo'), device), custom,
      h('div', { class: 'row' }, h('label', { class: 'field' }, h('span', {}, 'red'), net), h('label', { class: 'field' }, h('span', {}, 'cpu'), cpu), h('label', { class: 'field' }, h('span', {}, 'tema'), scheme)),
      h('label', { class: 'row small' }, motion, 'Reducir animaciones (prefers-reduced-motion)')),
    actions: [{ label: 'Quitar todo', onClick: () => call('setEmulation', t.id, null) }, { label: 'Aplicar', cls: 'primary', onClick: async () => {
      await call('setEmulation', t.id, { device: device.value, width: Number(w.value), height: Number(hh.value), network: net.value, cpu: Number(cpu.value), scheme: scheme.value, reducedMotion: motion.checked });
    } }, { label: 'Aplicar y recargar', cls: 'primary', onClick: async () => {
      await call('setEmulation', t.id, { device: device.value, width: Number(w.value), height: Number(hh.value), network: net.value, cpu: Number(cpu.value), scheme: scheme.value, reducedMotion: motion.checked });
      call('reload', t.id);
    } }],
  });
}

const fmtBytes = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b >= 1024 ? Math.round(b / 1024) + ' KB' : (b || 0) + ' B');
async function panelPerf(arg) {
  const t = sel();
  // La página tiene que verse mientras carga (una página oculta no registra FCP ni LCP).
  const run = async (trace) => {
    if (!t) return;
    S.perf = { running: true, tabId: t.id };
    closePanel();
    toast('Midiendo el rendimiento: la página se recarga…');
    try {
      S.perf = { result: await call('measure', t.id, { trace }), tabId: t.id };
    } catch (e) {
      S.perf = { error: String(e.message || e).replace(/^Error invoking remote method[^:]*: (Error: )?/, ''), tabId: t.id };
    }
    openPanel('perf');
  };
  if (arg === 'run' && !S.perf?.running) {
    S.panelArg = null;
    setTimeout(() => run(false), 0);
  }
  const acts = [h('button', { class: 'btn', disabled: S.perf?.running, onclick: () => run(true), title: 'Además guarda una traza para abrir en las herramientas de desarrollador (Rendimiento → Cargar perfil)' }, 'Medir y guardar traza'),
    h('button', { class: 'btn primary', disabled: S.perf?.running, onclick: () => run(false) }, ic('reload'), 'Medir')];
  const p = S.perf;
  const body = [];
  body.push(h('p', { class: 'dim' }, 'Recarga la pestaña actual sin caché y mide cuánto tarda en aparecer el contenido, cuánto pesa, qué la frena y qué se puede mejorar. Combínalo con la emulación (red 3G, CPU lenta) para ver la experiencia en un teléfono.'));
  if (!p) body.push(h('div', { class: 'empty' }, 'Pulsa «Medir» con una página abierta.'));
  else if (p.running) body.push(h('div', { class: 'empty' }, 'Midiendo… (recargando la página)'));
  else if (p.error) body.push(h('div', { class: 'empty' }, p.error));
  else {
    const r = p.result;
    const card = (label, value, rating) => h('div', { class: 'perf-card ' + (rating || '') }, h('div', { class: 'l' }, label), h('div', { class: 'v' }, value));
    body.push(h('div', { class: 'mono small dim' }, r.url),
      h('div', { class: 'perf-grid' },
        card('LCP · contenido', r.timings.lcp ? (r.timings.lcp / 1000).toFixed(2) + ' s' : '—', r.ratings.lcp),
        card('FCP · primer dibujo', r.timings.fcp ? (r.timings.fcp / 1000).toFixed(2) + ' s' : '—', r.ratings.fcp),
        card('CLS · saltos', String(r.cls), r.ratings.cls),
        card('TTFB · servidor', r.timings.ttfb + ' ms', r.ratings.ttfb),
        card('Carga completa', (r.timings.load / 1000).toFixed(2) + ' s'),
        card('Peticiones', String(r.requests)),
        card('Peso', fmtBytes(r.totalBytes)),
        card('Terceros', `${r.thirdParty.requests} · ${r.thirdParty.hosts.length} sitios`),
        card('Bloqueadas', String(r.blockedByKapsula)),
        card('Tareas largas', `${r.longTasks.count} · ${r.longTasks.ms} ms`)),
      h('div', { class: 'section-label' }, 'sugerencias'),
      h('ul', {}, ...r.tips.map((x) => h('li', { style: { margin: '6px 0' } }, x))),
      h('div', { class: 'section-label' }, 'lo más pesado'),
      h('table', { class: 'perf-table' }, ...r.heaviest.map((x) => h('tr', {}, h('td', {}, fmtBytes(x.size)), h('td', {}, x.type), h('td', {}, x.ms + ' ms'), h('td', { title: x.url }, x.url)))),
      h('div', { class: 'section-label' }, 'lo más lento'),
      h('table', { class: 'perf-table' }, ...r.slowest.map((x) => h('tr', {}, h('td', {}, x.ms + ' ms'), h('td', {}, x.type), h('td', {}, fmtBytes(x.size)), h('td', { title: x.url }, x.url)))),
      r.thirdParty.hosts.length ? h('div', { class: 'section-label' }, 'terceros') : null,
      r.thirdParty.hosts.length ? h('table', { class: 'perf-table' }, ...r.thirdParty.hosts.map((x) => h('tr', {}, h('td', {}, fmtBytes(x.size)), h('td', {}, x.host)))) : null,
      h('div', { class: 'row', style: { marginTop: '16px' } },
        h('button', { class: 'btn', onclick: async () => {
          navigator.clipboard.writeText(await call('perfText', r));
          toast('Resumen copiado');
        } }, ic('copy'), 'Copiar resumen'),
        r.tracePath ? h('button', { class: 'btn', onclick: () => call('showFile', r.tracePath) }, ic('folder'), 'Ver traza') : null));
  }
  return panelShell('Rendimiento', acts, ...body);
}

async function panelMacros() {
  const list = await call('macros');
  const t = sel();
  const stepText = (s) => s.type === 'navigate' ? `abrir ${s.url}` : s.type === 'click' ? `clic en ${s.text ? '«' + s.text + '»' : s.selector}` : s.type === 'type' ? (s.secret ? `contraseña en ${s.selector}` : `escribir «${s.value}»`) : s.type === 'select' ? `elegir ${s.value}` : s.type === 'check' ? (s.checked ? 'marcar ' : 'desmarcar ') + s.selector : s.type === 'press' ? `tecla ${s.key}` : `esperar ${s.ms} ms`;
  const rows = list.map((m) => {
    const steps = h('ol', { class: 'steps', hidden: true }, ...m.steps.map((s) => h('li', {}, stepText(s))));
    return h('div', { class: 'item', style: { flexWrap: 'wrap' } },
      h('div', { class: 'main' }, h('div', { class: 't' }, m.name), h('div', { class: 's' }, `${m.steps.length} pasos · ${new Date(m.createdAt).toLocaleString('es')}${m.steps.some((s) => s.secret) ? ' · con contraseña' : ''}`)),
      h('div', { class: 'acts show' },
        h('button', { class: 'btn primary', disabled: !t || t.private, onclick: async () => {
          closePanel();
          toast(`Repitiendo «${m.name}»…`);
          await call('runMacro', m.id, t.id);
        } }, ic('play'), 'Repetir aquí'),
        h('button', { class: 'icon-btn', title: 'Ver pasos', onclick: () => (steps.hidden = !steps.hidden) }, ic('caret')),
        h('button', { class: 'icon-btn', title: 'Renombrar', onclick: () => {
          const name = h('input', { type: 'text', value: m.name, maxlength: '80' });
          dialog({ title: 'Renombrar guion', body: name, actions: [{ label: 'Cancelar' }, { label: 'Guardar', cls: 'primary', onClick: () => call('renameMacro', m.id, name.value) }] });
        } }, ic('edit')),
        h('button', { class: 'icon-btn', title: 'Exportar…', onclick: (e) => menu(e.currentTarget, [
          { label: 'Guion de Kapsula (.json)', icon: 'save', onClick: () => call('exportMacro', m.id, 'json') },
          { label: 'Prueba de Playwright (.js)', icon: 'code', onClick: () => call('exportMacro', m.id, 'playwright') },
        ]) }, ic('save')),
        h('button', { class: 'icon-btn', title: 'Eliminar', onclick: async () => {
          if (await confirmDialog(`Eliminar «${m.name}»`, 'No se puede deshacer.', 'Eliminar', true)) call('deleteMacro', m.id);
        } }, ic('delete'))),
      h('div', { style: { flexBasis: '100%' } }, steps));
  });
  const recording = S.tabs.recording;
  return panelShell('Guiones', [
    h('button', { class: 'btn', onclick: () => call('importMacro') }, ic('folder'), 'Importar'),
    recording ? h('button', { class: 'btn danger', onclick: () => stopRecordingDialog() }, 'Detener grabación')
      : h('button', { class: 'btn primary', disabled: !t || t.private, onclick: () => {
        closePanel();
        call('recStart', t.id);
        toast('Grabando: haz los pasos en la página y pulsa «Detener y guardar»');
      } }, ic('play'), 'Grabar en esta pestaña'),
  ], h('p', { class: 'dim' }, 'Un guion repite lo que hiciste: abrir páginas, clics, texto, opciones y Enter. Las contraseñas no se guardan nunca. Los agentes de IA pueden verlos y repetirlos (con tu permiso), y se exportan como prueba de Playwright.'),
  h('div', { class: 'list' }, rows.length ? rows : h('div', { class: 'empty' }, 'Sin guiones. Pulsa «Grabar en esta pestaña».')));
}

function render() {
  document.body.classList.toggle('fullscreen-page', !!S.tabs.fullscreen);
  renderNoteBar();
  renderTabs();
  renderToolbar();
  renderFind();
  renderPopupBar();
  renderAgentBar();
  renderPage();
}

function setupToolbar() {
  $('#newtab').append(ic('add'));
  $('#newtab-in').append(ic('caret'));
  $('#newtab').onclick = () => call('newTab', {});
  $('#newtab').oncontextmenu = (e) => {
    e.preventDefault();
    containerPicker($('#newtab'), { title: 'Nueva pestaña en…', onPick: (cid, p) => call('newTab', { containerId: cid, private: p }) });
  };
  $('#newtab-in').onclick = () => containerPicker($('#newtab-in'), { title: 'Nueva pestaña en…', onPick: (cid, p) => call('newTab', { containerId: cid, private: p }) });
  $('#space-btn').onclick = () => spaceMenu($('#space-btn'));
  $('#side-new').append(ic('add'));
  $('#side-new-in').append(ic('caret'));
  $('#side-new').onclick = () => call('newTab', {});
  $('#side-new-in').onclick = () => containerPicker($('#side-new-in'), { title: 'Nueva pestaña en…', onPick: (cid, p) => call('newTab', { containerId: cid, private: p }) });
  $('#side-resize').onmousedown = (e) => {
    e.preventDefault();
    const side = $('#sidetabs');
    const move = (ev) => side.style.setProperty('--sidew', Math.max(160, Math.min(480, ev.clientX)) + 'px');
    const up = (ev) => {
      removeEventListener('mousemove', move);
      removeEventListener('mouseup', up);
      setS('sideTabsWidth', Math.max(160, Math.min(480, ev.clientX)));
    };
    addEventListener('mousemove', move);
    addEventListener('mouseup', up);
  };
  $('#btn-back').append(ic('back'));
  $('#btn-forward').append(ic('forward'));
  $('#btn-back').onclick = () => call('back', sel()?.id);
  $('#btn-forward').onclick = () => call('forward', sel()?.id);
  $('#btn-reload').onclick = (e) => {
    const t = sel();
    if (!t) return;
    t.loading ? call('stop', t.id) : call('reload', t.id, e.shiftKey || e.ctrlKey);
  };
  $('#container-badge').onclick = () => {
    const t = sel();
    if (!t) return;
    const items = [{ header: t.url ? 'Reabrir en otro contenedor' : 'Contenedor de esta pestaña' }];
    items.push({ label: 'Sin contenedor', icon: 'block', color: '#55636A', disabled: !t.private && !t.containerId, onClick: () => call('reopenIn', t.id, null, false) });
    for (const c of S.data.containers) items.push({ label: c.name, icon: c.icon, color: c.color, disabled: !t.private && t.containerId === c.id, onClick: () => call('reopenIn', t.id, c.id, false) });
    items.push('sep', { label: 'Pestaña privada', icon: 'private', color: '#9059FF', disabled: t.private, onClick: () => call('reopenIn', t.id, null, true) });
    if (t.url && /^https?:/.test(t.url)) {
      items.push('sep', { label: `Abrir siempre ${hostOf(t.url)} en…`, icon: 'rules', onClick: () => containerPicker($('#container-badge'), { title: `Abrir siempre ${hostOf(t.url)} en…`, showNone: false, showPrivate: false, onPick: async (cid) => {
        const d = await call('assignSite', t.id, cid);
        if (d) toast(`${d} se abrirá siempre en ${containerOf(cid)?.name}`);
      } }) });
    }
    menu($('#container-badge'), items);
  };
  $('#btn-shield').onclick = () => shieldPanel();
  $('#btn-star').onclick = () => toggleBookmark();
  $('#btn-fire').append(ic('fire'));
  $('#btn-fire').onclick = () => fireDialog();
  $('#btn-menu').append(ic('more'));
  $('#btn-menu').onclick = () => mainMenu();
  $('#btn-downloads').onclick = () => openPanel('downloads');
  const rp = h('button', { id: 'btn-rastro', class: 'rec-pill', hidden: true, onclick: () => openPanel('rastro') });
  $('#addressbox').after(rp);
  const sb = h('button', { id: 'btn-scripts', class: 'icon-btn', title: 'Scripts de usuario' });
  $('#btn-fire').before(sb);
  sb.onclick = async () => {
    S.scripts = await call('scripts');
    scriptsMenu();
  };
}

async function toggleBookmark() {
  const t = sel();
  if (!t?.url || !/^https?:/.test(t.url)) return;
  const added = await call('toggleBookmark', t.url, t.title);
  toast(added ? 'Añadido a favoritos' : 'Quitado de favoritos');
}

function setupGlobalKeys() {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (layers.length) {
        e.preventDefault();
        closeLayer();
      } else if (S.panel && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        closePanel();
      } else if (S.panel && document.activeElement?.tagName !== 'TEXTAREA') {
        document.activeElement.blur();
      }
    }
  });
  window.addEventListener('resize', () => {
    if (layers.length) closeAllLayers();
    closeSuggest();
  });
}

function reportBounds() {
  const r = $('#content').getBoundingClientRect();
  call('contentBounds', { x: r.left, y: r.top, width: r.width, height: r.height });
}

async function refreshData() {
  S.data = await call('data');
  render();
  if (S.panel) renderPanel();
}

async function init() {
  S.info = await call('init');
  S.data = S.info.data;
  S.tabs = S.info.tabs;
  S.adblock = S.info.adblock;
  setupToolbar();
  setupAddress();
  setupFind();
  setupGlobalKeys();
  new ResizeObserver(reportBounds).observe($('#content'));
  reportBounds();

  kapsula.on('tabs', (state) => {
    const prevSel = S.tabs.selectedId;
    S.tabs = state;
    if (prevSel !== state.selectedId && S.panel && !S.tabs.fullscreen) {
      /* cambiar de pestaña con un panel abierto lo mantiene abierto */
    }
    render();
    if (S.panel === 'scripts' || S.panel === 'agent') return;
  });
  kapsula.on('toast', toast);
  let dataTimer;
  kapsula.on('data-changed', () => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(refreshData, 60);
  });
  kapsula.on('downloads-changed', () => {
    clearTimeout(dataTimer);
    dataTimer = setTimeout(refreshData, 200);
  });
  kapsula.on('adblock-status', (st) => {
    S.adblock = st;
    if (S.panel === 'filters' || S.panel === 'settings') renderPanel();
  });
  kapsula.on('mcp-status', () => S.panel === 'agent' && renderPanel());
  let histTimer;
  kapsula.on('agent-history', () => {
    clearTimeout(histTimer);
    if (S.panel === 'agent-history') histTimer = setTimeout(renderPanel, 400);
  });
  kapsula.on('update-state', (st) => {
    const was = S.updateState?.state;
    S.updateState = st;
    if (st.state === 'available' && was !== 'available') toast(`Kapsula ${st.latest} está disponible · Ajustes → Actualizaciones`);
    renderNoteBar();
    if (S.panel === 'settings') refreshPanel();
  });
  call('updateState').then((st) => {
    S.updateState = st;
  });
  let rastroTimer;
  kapsula.on('rastro-status', (st) => {
    S.tabs.rastro = st && st.recording ? st : null;
    renderToolbar();
    renderTabs();
    clearTimeout(rastroTimer);
    if (S.panel === 'rastro') rastroTimer = setTimeout(renderPanel, 250);
  });
  kapsula.on('focus-address', (prefill) => {
    if (S.panel) closePanel();
    focusAddress(prefill);
  });
  kapsula.on('new-tab', async () => {
    await call('newTab', {});
    setTimeout(() => focusAddress(), 50);
  });
  kapsula.on('find', () => openFind());
  kapsula.on('palette', () => openPalette());
  let icpTimer;
  kapsula.on('interceptor', () => {
    clearTimeout(icpTimer);
    if (S.panel === 'interceptor') icpTimer = setTimeout(renderPanel, 150);
  });
  kapsula.on('toggle-bookmark', () => toggleBookmark());
  kapsula.on('open-panel', (name) => (name === 'fire' ? fireDialog() : openPanel(name)));
  kapsula.on('window-fullscreen', () => setTimeout(reportBounds, 50));
  kapsula.on('external-request', async (r) => {
    const scheme = r.url.split(':')[0];
    if (await confirmDialog('¿Abrir en otra aplicación?', `La página quiere abrir un enlace «${scheme}:» fuera de Kapsula:\n${r.url.slice(0, 200)}`, 'Abrir')) call('openExternal', r.url);
  });
  setInterval(() => {
    // el indicador 🤖 de las pestañas usadas por el agente se apaga solo
    if (S.tabs.tabs.some((t) => t.agentAt && Date.now() - t.agentAt < 25000)) renderTabs();
  }, 5000);
  render();
  const t = sel();
  if (t && !t.url) focusAddress();
}

init();
