'use strict';
// El taller de Rastro: copiar una petición como código (cURL, fetch, Python), reenviarla con cambios
// (como un "repetidor"), comparar dos grabaciones y buscar texto en todos los cuerpos.
const { maskHeaders, maskBodyText, isTextual } = require('./redact');

// Encabezados que pone el propio navegador o el cliente HTTP: no se copian.
const SKIP = new Set(['host', 'content-length', 'connection', 'accept-encoding', 'te', 'upgrade', 'keep-alive', 'proxy-connection', 'transfer-encoding']);

/** Petición de un intercambio grabado: { method, url, headers: [{name, value}], body (texto o null), binary }. */
function requestOf(db, e, includeSecrets) {
  let headers = JSON.parse(e.reqHeadersJson || '[]').filter((h) => !h.name.startsWith(':') && !SKIP.has(h.name.toLowerCase()));
  if (!includeSecrets) headers = maskHeaders(headers, false);
  let body = null;
  let binary = false;
  if (e.reqBodySha) {
    const info = db.bodyInfo(e.reqBodySha);
    const buf = db.readBody(e.reqBodySha);
    if (buf) {
      if (isTextual(info?.contentType || headerValue(headers, 'content-type'))) body = includeSecrets ? buf.toString('utf8') : maskBodyText(buf.toString('utf8'), false);
      else {
        body = buf.toString('base64');
        binary = true;
      }
    }
  }
  return { method: e.method || 'GET', url: e.url, headers, body, binary };
}

function headerValue(headers, name) {
  const h = headers.find((x) => x.name.toLowerCase() === name);
  return h ? h.value : '';
}

const shq = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";

function toCode(req, format) {
  const { method, url, headers, body, binary } = req;
  if (format === 'curl') {
    const L = [`curl ${shq(url)}`];
    if (method !== 'GET' || (body && method === 'GET')) L.push(`-X ${method}`);
    for (const h of headers) L.push(`-H ${shq(`${h.name}: ${h.value}`)}`);
    if (body != null) L.push(binary ? `--data-binary @cuerpo.bin  # cuerpo binario (base64 en el HAR)` : `--data-raw ${shq(body)}`);
    L.push('--compressed');
    return L.join(' \\\n  ');
  }
  if (format === 'powershell') {
    const hs = headers.filter((h) => !/^(user-agent|content-type)$/i.test(h.name));
    const L = ['$headers = @{'];
    for (const h of hs) L.push(`  ${psq(h.name)} = ${psq(h.value)}`);
    L.push('}');
    const ua = headerValue(headers, 'user-agent');
    const ct = headerValue(headers, 'content-type');
    let cmd = `Invoke-WebRequest -Uri ${psq(url)} -Method ${method} -Headers $headers`;
    if (ua) cmd += ` -UserAgent ${psq(ua)}`;
    if (ct) cmd += ` -ContentType ${psq(ct)}`;
    if (body != null && !binary) cmd += ` -Body ${psq(body)}`;
    L.push(cmd);
    return L.join('\n');
  }
  if (format === 'fetch') {
    const init = { method, headers: Object.fromEntries(headers.map((h) => [h.name, h.value])) };
    if (body != null && !binary) init.body = body;
    return `const res = await fetch(${JSON.stringify(url)}, ${JSON.stringify(init, null, 2)});\nconsole.log(res.status, await res.text());`;
  }
  if (format === 'python') {
    const py = (v) => JSON.stringify(v);
    const L = ['import requests', '', `headers = {`];
    for (const h of headers) L.push(`    ${py(h.name)}: ${py(h.value)},`);
    L.push('}', '');
    let call = `r = requests.request(${py(method)}, ${py(url)}, headers=headers`;
    if (body != null) call += binary ? ', data=base64.b64decode(cuerpo)' : `, data=${py(body)}.encode("utf-8")`;
    L.push(call + ')', 'print(r.status_code)', 'print(r.text[:2000])');
    if (binary) L.splice(1, 0, 'import base64', `cuerpo = ${py(body)}`);
    return L.join('\n');
  }
  throw new Error('Formato desconocido: usa curl, fetch, python o powershell');
}

/**
 * Reenvía una petición con la sesión de un contenedor (cookies incluidas). No sigue redirecciones:
 * devuelve la respuesta tal cual para verla. maxBody: bytes de cuerpo devueltos.
 */
async function replay(ses, req, { maxBody = 64000, timeoutMs = 30000 } = {}) {
  const headers = {};
  for (const h of req.headers || []) {
    const k = String(h.name).trim();
    // Chromium rechaza Sec-Fetch-* puestos a mano y trata Origin como CORS (falla): se los pone él.
    if (!k || k.startsWith(':') || SKIP.has(k.toLowerCase()) || /^sec-fetch-|^origin$/i.test(k)) continue;
    headers[k] = String(h.value);
  }
  const init = { method: (req.method || 'GET').toUpperCase(), headers, redirect: 'manual', credentials: 'include', bypassCustomProtocolHandlers: true };
  if (req.body != null && req.body !== '' && !/^(GET|HEAD)$/.test(init.method)) init.body = req.binary ? Buffer.from(req.body, 'base64') : String(req.body);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  init.signal = ctrl.signal;
  const t0 = Date.now();
  try {
    const res = await ses.fetch(req.url, init);
    const buf = Buffer.from(await res.arrayBuffer());
    const respHeaders = [];
    res.headers.forEach((value, name) => respHeaders.push({ name, value }));
    const ct = res.headers.get('content-type') || '';
    const textual = isTextual(ct) || (!ct && buf.length < 65536 && !buf.includes(0));
    return {
      status: res.status,
      statusText: res.statusText,
      headers: respHeaders,
      bytes: buf.length,
      ms: Date.now() - t0,
      contentType: ct,
      body: textual ? buf.subarray(0, maxBody).toString('utf8') : buf.subarray(0, Math.min(maxBody, 16000)).toString('base64'),
      encoding: textual ? 'utf8' : 'base64',
      truncated: buf.length > maxBody,
    };
  } finally {
    clearTimeout(timer);
  }
}

// ------------------------------------------------------------------ comparar grabaciones
/** Clave estable de una petición: método + origen + ruta + nombres de parámetros (los valores cambian). */
function keyOf(e) {
  try {
    const u = new URL(e.url);
    const params = [...new Set([...u.searchParams.keys()])].sort().join('&');
    return `${e.method} ${u.origin}${u.pathname}${params ? '?' + params : ''}`;
  } catch {
    return `${e.method} ${e.url}`;
  }
}

function compare(db, a, b) {
  const rows = (cid) => db.all('SELECT id, method, url, status, respBytes, resourceType, error, ts, endTs FROM exchanges WHERE captureId = ? ORDER BY seq', cid);
  const group = (list) => {
    const m = new Map();
    for (const e of list) {
      const k = keyOf(e);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e);
    }
    return m;
  };
  const A = group(rows(a));
  const B = group(rows(b));
  const onlyA = [];
  const onlyB = [];
  const changed = [];
  const ms = (e) => (e.endTs && e.ts ? Math.round((e.endTs - e.ts) * 1000) : null);
  for (const [k, la] of A) {
    const lb = B.get(k);
    if (!lb) {
      onlyA.push({ key: k, count: la.length, status: la[0].status, type: la[0].resourceType, id: la[0].id });
      continue;
    }
    const ea = la[0];
    const eb = lb[0];
    const diffs = [];
    if ((ea.status || 0) !== (eb.status || 0)) diffs.push(`estado ${ea.status ?? 'error'} → ${eb.status ?? 'error'}`);
    if (!!ea.error !== !!eb.error) diffs.push(eb.error ? `ahora falla: ${eb.error}` : 'ya no falla');
    const sa = ea.respBytes || 0;
    const sb = eb.respBytes || 0;
    if (Math.abs(sa - sb) > 1024 && Math.abs(sa - sb) / Math.max(sa, sb, 1) > 0.2) diffs.push(`tamaño ${sa} → ${sb} bytes`);
    const ta = ms(ea);
    const tb = ms(eb);
    if (ta != null && tb != null && Math.abs(ta - tb) > 300 && Math.abs(ta - tb) / Math.max(ta, tb, 1) > 0.5) diffs.push(`tiempo ${ta} → ${tb} ms`);
    if (la.length !== lb.length) diffs.push(`veces ${la.length} → ${lb.length}`);
    if (diffs.length) changed.push({ key: k, diffs, a: ea.id, b: eb.id });
  }
  for (const [k, lb] of B) if (!A.has(k)) onlyB.push({ key: k, count: lb.length, status: lb[0].status, type: lb[0].resourceType, id: lb[0].id });
  const total = (m) => [...m.values()].reduce((n, l) => n + l.length, 0);
  return { a, b, totals: { a: total(A), b: total(B) }, same: [...A.keys()].filter((k) => B.has(k)).length - changed.length, changed, onlyA, onlyB };
}

function compareText(r) {
  const L = [`Comparación ${r.a} → ${r.b}`, `${r.totals.a} → ${r.totals.b} peticiones · ${r.same} iguales · ${r.changed.length} cambiaron · ${r.onlyA.length} solo en la primera · ${r.onlyB.length} solo en la segunda`];
  if (r.changed.length) L.push('', 'Cambiaron:', ...r.changed.slice(0, 80).map((c) => `- ${c.key}: ${c.diffs.join('; ')} (ids ${c.a} → ${c.b})`));
  if (r.onlyA.length) L.push('', 'Solo en la primera:', ...r.onlyA.slice(0, 80).map((c) => `- ${c.key} (${c.status ?? 'error'}, id ${c.id})`));
  if (r.onlyB.length) L.push('', 'Solo en la segunda:', ...r.onlyB.slice(0, 80).map((c) => `- ${c.key} (${c.status ?? 'error'}, id ${c.id})`));
  return L.join('\n');
}

// ------------------------------------------------------------------ buscar en cuerpos
/**
 * Busca texto (o /regex/flags) en la URL, los encabezados y los cuerpos de texto de una grabación.
 * Devuelve hasta `limit` coincidencias con un fragmento alrededor. Los cuerpos se leen una sola vez por SHA.
 */
function search(db, captureId, query, { where = ['url', 'headers', 'request', 'response'], limit = 100, includeSecrets = false, maxScanBytes = 200 * 1048576 } = {}) {
  let re;
  const m = /^\/(.+)\/([a-z]*)$/.exec(query);
  try {
    re = m ? new RegExp(m[1], m[2].includes('i') ? m[2] : m[2] + 'i') : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  } catch (e) {
    throw new Error('Expresión regular no válida: ' + e.message);
  }
  const want = new Set(where);
  const out = [];
  let scanned = 0;
  let truncated = false;
  const cache = new Map();
  const bodyText = (sha) => {
    if (!sha) return null;
    if (cache.has(sha)) return cache.get(sha);
    const info = db.bodyInfo(sha);
    let text = null;
    if (info && isTextual(info.contentType) && scanned < maxScanBytes) {
      const buf = db.readBody(sha);
      if (buf) {
        scanned += buf.length;
        text = buf.toString('utf8');
      }
    } else if (scanned >= maxScanBytes) truncated = true;
    cache.set(sha, text);
    return text;
  };
  const snippet = (text, idx, len) => {
    const a = Math.max(0, idx - 60);
    const b = Math.min(text.length, idx + len + 60);
    let s = (a > 0 ? '…' : '') + text.slice(a, b).replace(/\s+/g, ' ') + (b < text.length ? '…' : '');
    if (!includeSecrets) s = maskBodyText(s, false);
    return s;
  };
  const rows = db.all('SELECT id, method, url, status, resourceType, reqHeadersJson, respHeadersJson, reqBodySha, respBodySha FROM exchanges WHERE captureId = ? ORDER BY seq', captureId);
  for (const e of rows) {
    if (out.length >= limit) {
      truncated = true;
      break;
    }
    const hit = (part, text) => {
      if (text == null) return false;
      re.lastIndex = 0;
      const mm = re.exec(text);
      if (!mm) return false;
      out.push({ id: e.id, method: e.method, url: e.url.slice(0, 300), status: e.status, type: e.resourceType, in: part, snippet: snippet(text, mm.index, mm[0].length) });
      return true;
    };
    if (want.has('url') && hit('url', e.url)) continue;
    if (want.has('headers')) {
      const hs = [...JSON.parse(e.reqHeadersJson || '[]'), ...JSON.parse(e.respHeadersJson || '[]')].map((h) => `${h.name}: ${h.value}`).join('\n');
      if (hit('encabezados', hs)) continue;
    }
    if (want.has('request') && hit('cuerpo de la petición', bodyText(e.reqBodySha))) continue;
    if (want.has('response')) hit('cuerpo de la respuesta', bodyText(e.respBodySha));
  }
  return { query, matches: out, scannedBytes: scanned, truncated };
}

module.exports = { requestOf, toCode, replay, compare, compareText, search, keyOf };
