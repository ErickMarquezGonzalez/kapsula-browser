'use strict';
// Búsqueda de versiones nuevas en GitHub Releases. Apagada por defecto (es una consulta a un
// servidor externo); el usuario la activa o pulsa «Buscar ahora». No descarga nada sola: avisa y
// abre la página del release.
const REPO = 'erickmarquezgonzalez/kapsula-browser';
const PAGE = `https://github.com/${REPO}/releases`;

const parse = (v) => String(v || '').replace(/^windows-v|^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
function newer(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

async function check(current) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Kapsula' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) throw new Error('No se encontró la página de versiones (¿el repositorio es privado?)');
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  const list = (await res.json()).filter((r) => !r.draft && !r.prerelease && /^windows-v\d/.test(r.tag_name));
  if (!list.length) return { current, latest: null, available: false, url: PAGE };
  list.sort((a, b) => (newer(a.tag_name, b.tag_name) ? -1 : 1));
  const top = list[0];
  const latest = top.tag_name.replace(/^windows-v/, '');
  return { current, latest, available: newer(latest, current), url: top.html_url || PAGE, name: top.name, publishedAt: top.published_at };
}

module.exports = { check, newer, PAGE };
