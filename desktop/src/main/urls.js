'use strict';
// Utilidades de URL (equivalentes a UrlUtils de Android, con dominio registrable real vía tldts).
const { getDomain } = require('tldts');

const HOST_LIKE = /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?([/?#].*)?$/i;
const IP_LIKE = /^\d{1,3}(\.\d{1,3}){3}(:\d+)?([/?#].*)?$/;
const LOCALHOST = /^localhost(:\d+)?([/?#].*)?$/i;

const SEARCH_ENGINES = {
  DUCKDUCKGO: { label: 'DuckDuckGo', template: 'https://duckduckgo.com/?q=%s' },
  BRAVE: { label: 'Brave Search', template: 'https://search.brave.com/search?q=%s' },
  STARTPAGE: { label: 'Startpage', template: 'https://www.startpage.com/do/search?q=%s' },
  ECOSIA: { label: 'Ecosia', template: 'https://www.ecosia.org/search?q=%s' },
  GOOGLE: { label: 'Google', template: 'https://www.google.com/search?q=%s' },
  BING: { label: 'Bing', template: 'https://www.bing.com/search?q=%s' },
  CUSTOM: { label: 'Personalizado', template: '' },
};

function searchUrl(query, template) {
  const q = encodeURIComponent(query);
  return template.includes('%s') ? template.replace('%s', q) : template + q;
}

/** Convierte lo que el usuario escribió en una URL navegable o en una búsqueda. */
function toUrl(input, searchTemplate) {
  const text = String(input || '').trim();
  if (!text) return '';
  const lower = text.toLowerCase();
  if (/^(https?|file|about|data|view-source):/.test(lower)) return text;
  if (!text.includes(' ')) {
    if (IP_LIKE.test(text) || LOCALHOST.test(text)) return 'http://' + text;
    if (HOST_LIKE.test(text)) return 'https://' + text;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) return text;
  }
  return searchUrl(text, searchTemplate);
}

function host(url) {
  if (!url) return null;
  try {
    const h = new URL(url).hostname.toLowerCase().replace(/\.$/, '');
    return h || null;
  } catch {
    return null;
  }
}

function displayHost(url) {
  const h = host(url);
  return h ? h.replace(/^www\./, '') : url || '';
}

/** Dominio registrable (lista de sufijos públicos). Para IPs o hosts sin sufijo devuelve el host. */
function baseDomain(h) {
  if (!h) return '';
  return getDomain(h, { allowPrivateDomains: false }) || h;
}

function sameSite(a, b) {
  const ha = host(a);
  const hb = host(b);
  return !!ha && !!hb && baseDomain(ha) === baseDomain(hb);
}

/** "https://www.Foo.com/x" -> "foo.com" */
function normalizeDomain(input) {
  let s = String(input || '').trim().toLowerCase();
  if (s.includes('://')) s = s.slice(s.indexOf('://') + 3);
  s = s.split(/[/?#:]/)[0];
  s = s.replace(/^\*\./, '').replace(/^www\./, '').replace(/^\.+|\.+$/g, '');
  return s;
}

function isHttp(url) {
  return /^https?:\/\//i.test(url || '');
}

module.exports = { SEARCH_ENGINES, toUrl, searchUrl, host, displayHost, baseDomain, sameSite, normalizeDomain, isHttp };
