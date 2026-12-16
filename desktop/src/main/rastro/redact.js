'use strict';
// Redacción de Rastro: números de tarjeta (Luhn) al guardar, y secretos (cookies, Authorization,
// tokens) ocultos al mostrar o exportar, salvo que se pidan con includeSecrets.

function luhn(digits) {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

const CARD = /(?<!\d)\d{13,19}(?!\d)/g;

/** Sustituye las secuencias de 13-19 dígitos que pasan Luhn por ****últimos4. Devuelve {text, count}. */
function redactCards(text) {
  let count = 0;
  const out = String(text).replace(CARD, (m) => {
    if (!luhn(m)) return m;
    count++;
    return '****' + m.slice(-4);
  });
  return { text: out, count };
}

const TEXTUAL = /^(text\/|application\/(json|.*\+json|javascript|ecmascript|xml|.*\+xml|x-www-form-urlencoded|graphql)|image\/svg)/i;
function isTextual(contentType) {
  return TEXTUAL.test(String(contentType || '').split(';')[0].trim());
}

/** Redacta tarjetas en un cuerpo si es de texto; los binarios no se tocan. */
function redactBody(buf, contentType) {
  if (!buf || !buf.length || !isTextual(contentType)) return { buf, count: 0 };
  const r = redactCards(buf.toString('utf8'));
  return r.count ? { buf: Buffer.from(r.text, 'utf8'), count: r.count } : { buf, count: 0 };
}

function redactHeaders(headers) {
  let count = 0;
  const out = headers.map((h) => {
    const r = redactCards(h.value);
    count += r.count;
    return r.count ? { name: h.name, value: r.text } : h;
  });
  return { headers: out, count };
}

// ------------------------------------------------------------------ secretos (al mostrar)
const SECRET_HEADER = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|x-access-token|x-csrf-token|x-xsrf-token|x-amz-security-token)$|token|secret|session|api[-_]?key|password/i;
const hidden = (v) => `‹oculto: ${String(v).length} car.›`;

/** Cookie: a=1; b=2 -> a=‹oculto›; b=‹oculto› (se ven los nombres). Set-Cookie conserva los atributos. */
function maskCookieHeader(name, value) {
  const n = name.toLowerCase();
  if (n === 'cookie') return value.split(/;\s*/).map((p) => {
    const i = p.indexOf('=');
    return i < 0 ? p : p.slice(0, i) + '=' + hidden(p.slice(i + 1));
  }).join('; ');
  if (n === 'set-cookie') {
    const [first, ...attrs] = value.split(/;\s*/);
    const i = first.indexOf('=');
    return [i < 0 ? first : first.slice(0, i) + '=' + hidden(first.slice(i + 1)), ...attrs].join('; ');
  }
  return null;
}

function maskHeaders(headers, includeSecrets) {
  if (includeSecrets || !headers) return headers || [];
  return headers.map((h) => {
    if (!SECRET_HEADER.test(h.name)) return h;
    const c = maskCookieHeader(h.name, h.value);
    if (c != null) return { name: h.name, value: c };
    const v = String(h.value);
    const m = /^(Bearer|Basic|Token|Digest)\s+/i.exec(v);
    return { name: h.name, value: (m ? m[0] : '') + hidden(m ? v.slice(m[0].length) : v) };
  });
}

const SECRET_JSON = /("(?:[a-z_]*?(?:token|secret|password|passwd|api_?key|authorization|session_?id|refresh|credential)[a-z_]*)"\s*:\s*)"([^"\\]*(?:\\.[^"\\]*)*)"/gi;
const SECRET_FORM = /((?:^|&)(?:[a-z_]*?(?:token|secret|password|passwd|api_?key|session_?id)[a-z_]*)=)([^&]*)/gi;

/** Oculta valores de claves con pinta de secreto en cuerpos JSON o de formulario. */
function maskBodyText(text, includeSecrets) {
  if (includeSecrets) return text;
  return String(text).replace(SECRET_JSON, (_, k, v) => `${k}"${hidden(v)}"`).replace(SECRET_FORM, (_, k, v) => k + hidden(v));
}

module.exports = { luhn, redactCards, redactBody, redactHeaders, maskHeaders, maskBodyText, isTextual };
