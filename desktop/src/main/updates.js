'use strict';
// Actualizaciones desde GitHub Releases (tags windows-v<versión>).
// La versión instalada descarga el instalador nuevo en segundo plano, comprueba su SHA-256 contra el
// SHA256SUMS.txt del mismo release y lo ejecuta en silencio al cerrar Kapsula (o al pulsar «Reiniciar»).
// La versión portable no se puede reemplazar a sí misma: solo avisa.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REPO = 'erickmarquezgonzalez/kapsula-browser';
const PAGE = `https://github.com/${REPO}/releases`;
const LATEST_SETUP = `https://github.com/${REPO}/releases/latest/download/Kapsula-Setup.exe`;

const parse = (v) => String(v || '').replace(/^windows-v|^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
function newer(a, b) {
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

const headers = { accept: 'application/vnd.github+json', 'user-agent': 'Kapsula' };

async function check(current) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { headers, signal: AbortSignal.timeout(15000) });
  if (res.status === 404) throw new Error('No se encontró la página de versiones (¿el repositorio es privado?)');
  if (!res.ok) throw new Error(`GitHub respondió ${res.status}`);
  return pickLatest(await res.json(), current);
}

/** Elige el release más nuevo de Windows y sus archivos (separado para probarlo sin red). */
function pickLatest(releases, current) {
  const list = releases.filter((r) => !r.draft && !r.prerelease && /^windows-v\d/.test(r.tag_name));
  if (!list.length) return { current, latest: null, available: false, url: PAGE };
  list.sort((a, b) => (newer(a.tag_name, b.tag_name) ? -1 : 1));
  const top = list[0];
  const latest = top.tag_name.replace(/^windows-v/, '');
  const asset = (name) => (top.assets || []).find((a) => a.name === name);
  const setup = asset(`Kapsula-Setup-${latest}.exe`);
  const sums = asset('SHA256SUMS.txt');
  return {
    current,
    latest,
    available: newer(latest, current),
    url: top.html_url || PAGE,
    name: top.name,
    publishedAt: top.published_at,
    setup: setup ? { name: setup.name, url: setup.browser_download_url, size: setup.size } : null,
    sumsUrl: sums ? sums.browser_download_url : null,
  };
}

/** «<sha256>  <archivo>» por línea (formato de sha256sum). */
function parseSums(text) {
  const out = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([0-9a-f]{64})\s+\*?(.+?)\s*$/i.exec(line.trim());
    if (m) out[m[2]] = m[1].toLowerCase();
  }
  return out;
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

/**
 * Descarga el instalador de `info` a `dir` y verifica su SHA-256. Si ya estaba descargado y es correcto, no lo
 * vuelve a bajar. Sin SHA256SUMS.txt en el release no se instala nada (no hay cómo comprobar el archivo).
 */
async function download(info, dir, onProgress) {
  if (!info?.setup || !info.sumsUrl) throw new Error('El release no trae instalador verificable');
  const sumsRes = await fetch(info.sumsUrl, { headers: { 'user-agent': 'Kapsula' }, signal: AbortSignal.timeout(30000) });
  if (!sumsRes.ok) throw new Error(`No se pudo leer SHA256SUMS.txt (${sumsRes.status})`);
  const want = parseSums(await sumsRes.text())[info.setup.name];
  if (!want) throw new Error('SHA256SUMS.txt no incluye el instalador');
  fs.mkdirSync(dir, { recursive: true });
  // Solo queda la descarga de esta versión.
  for (const f of fs.readdirSync(dir)) if (f !== info.setup.name) fs.rmSync(path.join(dir, f), { force: true, recursive: true });
  const file = path.join(dir, info.setup.name);
  if (fs.existsSync(file) && (await sha256File(file)) === want) return file;
  const res = await fetch(info.setup.url, { headers: { 'user-agent': 'Kapsula' }, signal: AbortSignal.timeout(30 * 60 * 1000) });
  if (!res.ok || !res.body) throw new Error(`Descarga fallida (${res.status})`);
  const total = Number(res.headers.get('content-length')) || info.setup.size || 0;
  const tmp = file + '.part';
  const out = fs.createWriteStream(tmp);
  const h = crypto.createHash('sha256');
  let got = 0;
  try {
    for await (const chunk of res.body) {
      h.update(chunk);
      got += chunk.length;
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
      onProgress?.(got, total);
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
  } catch (e) {
    out.destroy();
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  const got256 = h.digest('hex');
  if (got256 !== want) {
    fs.rmSync(tmp, { force: true });
    throw new Error('El instalador descargado no coincide con su SHA-256: se descartó');
  }
  fs.renameSync(tmp, file);
  return file;
}

/** Lanza el instalador en silencio, separado de Kapsula (espera a que se cierre y reemplaza los archivos). */
function install(file, { relaunch }) {
  const { spawn } = require('child_process');
  const args = ['/S'];
  if (relaunch) args.push('/RELAUNCH');
  spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
}

module.exports = { check, pickLatest, parseSums, sha256File, download, install, newer, PAGE, LATEST_SETUP };
