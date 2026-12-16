'use strict';
// Exportación HAR 1.2 de una grabación de Rastro (con los campos propios _initiator y _resourceType).
const { maskHeaders, maskBodyText, isTextual } = require('./redact');

const MAX_INLINE_BODY = 8 * 1024 * 1024;

function queryString(url) {
  try {
    return [...new URL(url).searchParams].map(([name, value]) => ({ name, value }));
  } catch {
    return [];
  }
}

function cookiesFrom(headers, name, includeSecrets) {
  const out = [];
  for (const h of headers.filter((x) => x.name.toLowerCase() === name)) {
    const parts = name === 'cookie' ? h.value.split(/;\s*/) : [h.value.split(/;\s*/)[0]];
    for (const p of parts) {
      const i = p.indexOf('=');
      if (i <= 0) continue;
      const c = { name: p.slice(0, i), value: includeSecrets ? p.slice(i + 1) : '‹oculto›' };
      if (name === 'set-cookie') c.httpOnly = /;\s*httponly/i.test(h.value);
      out.push(c);
    }
  }
  return out;
}

function headerSize(headers) {
  return headers.reduce((n, h) => n + h.name.length + h.value.length + 4, 0);
}

function buildHar(db, captureId, { includeSecrets = false, version = '1.0.0' } = {}) {
  const cap = db.capture(captureId);
  const rows = db.all('SELECT * FROM exchanges WHERE captureId = ? ORDER BY seq', captureId);
  const pages = [...new Set(rows.map((r) => r.pageId))].map((id) => {
    const first = rows.find((r) => r.pageId === id);
    return { startedDateTime: new Date((first?.ts || cap.startedAt / 1000) * 1000).toISOString(), id: String(id), title: String(id), pageTimings: {} };
  });
  const entries = rows.map((r) => {
    const reqHeadersRaw = JSON.parse(r.reqHeadersJson || '[]');
    const respHeadersRaw = JSON.parse(r.respHeadersJson || '[]');
    const reqHeaders = maskHeaders(reqHeadersRaw, includeSecrets);
    const respHeaders = maskHeaders(respHeadersRaw, includeSecrets);
    const respInfo = db.bodyInfo(r.respBodySha);
    const content = { size: r.respBytes || 0, mimeType: respInfo?.contentType || r.mimeType || '' };
    if (respInfo && respInfo.bytes <= MAX_INLINE_BODY) {
      const buf = db.readBody(r.respBodySha);
      if (isTextual(content.mimeType)) content.text = maskBodyText(buf.toString('utf8'), includeSecrets);
      else {
        content.text = buf.toString('base64');
        content.encoding = 'base64';
      }
    } else if (r.bodyState !== 'stored') content.comment = r.bodyReason || '';
    const request = {
      method: r.method,
      url: r.url,
      httpVersion: r.protocol || 'unknown',
      cookies: cookiesFrom(reqHeadersRaw, 'cookie', includeSecrets),
      headers: reqHeaders,
      queryString: queryString(r.url),
      headersSize: headerSize(reqHeaders),
      bodySize: r.reqBytes || 0,
    };
    if (r.reqBodySha) {
      const info = db.bodyInfo(r.reqBodySha);
      const buf = db.readBody(r.reqBodySha);
      request.postData = { mimeType: info?.contentType || '', text: isTextual(info?.contentType) ? maskBodyText(buf.toString('utf8'), includeSecrets) : buf.toString('base64') };
      if (!isTextual(info?.contentType)) request.postData.comment = 'base64';
    }
    const location = respHeadersRaw.find((h) => h.name.toLowerCase() === 'location')?.value || '';
    const total = r.endTs && r.ts ? Math.max(0, (r.endTs - r.ts) * 1000) : 0;
    const entry = {
      pageref: String(r.pageId),
      startedDateTime: new Date((r.ts || 0) * 1000).toISOString(),
      time: total,
      request,
      response: {
        status: r.status || 0,
        statusText: r.error || '',
        httpVersion: r.protocol || 'unknown',
        cookies: cookiesFrom(respHeadersRaw, 'set-cookie', includeSecrets),
        headers: respHeaders,
        content,
        redirectURL: location,
        headersSize: headerSize(respHeaders),
        bodySize: r.respBytes || 0,
      },
      cache: {},
      timings: { send: 0, wait: total, receive: 0 },
      _resourceType: r.resourceType,
      _initiator: r.initiatorJson ? JSON.parse(r.initiatorJson) : null,
      _rastroId: r.id,
    };
    if (r.sw) entry._serviceWorker = r.sw === 'made' ? 'hecha-por' : 'respondida-por';
    if (r.remoteIP) entry.serverIPAddress = r.remoteIP.replace(/:\d*$/, '');
    if (r.redirectFromId) entry._redirectFromId = r.redirectFromId;
    if (r.redirectToId) entry._redirectToId = r.redirectToId;
    if (r.resourceType === 'WebSocket') {
      entry._webSocketMessages = db.all('SELECT * FROM frames WHERE exchangeId = ? ORDER BY id', r.id).map((f) => {
        const buf = db.readBody(f.payloadSha) || Buffer.alloc(0);
        return { type: f.dir === 'sent' ? 'send' : 'receive', time: f.ts, opcode: f.opcode, data: f.opcode === 1 ? maskBodyText(buf.toString('utf8'), includeSecrets) : buf.toString('base64') };
      });
    }
    return entry;
  });
  return {
    log: {
      version: '1.2',
      creator: { name: 'Kapsula Rastro', version, comment: `Grabación ${cap.name}${includeSecrets ? '' : ' · cookies y tokens ocultos'}` },
      browser: { name: 'Kapsula', version },
      pages,
      entries,
      comment: cap.note || '',
    },
  };
}

module.exports = { buildHar };
