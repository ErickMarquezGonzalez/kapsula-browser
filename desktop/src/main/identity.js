'use strict';
// Identidad por contenedor (navegador que se anuncia, idioma y zona horaria), proxy y servicios
// listos para aislar. El motor siempre es Chromium: solo se ofrecen identidades de Chrome/Edge para
// que la página no vea una mezcla incoherente (un "Firefox" con APIs de Chrome delata más).
const { session } = require('electron');

const CHROME = process.versions.chrome || '140.0.0.0';
const MAJOR = CHROME.split('.')[0];
const REDUCED = `${MAJOR}.0.0.0`;

const brands = (extra) => [
  { brand: 'Chromium', version: MAJOR },
  { brand: 'Not.A/Brand', version: '99' },
  ...(extra ? [extra] : [{ brand: 'Google Chrome', version: MAJOR }]),
];

/** platform: navigator.platform · ch: Sec-CH-UA-Platform · mobile */
const UA_PRESETS = {
  'chrome-windows': {
    label: 'Chrome · Windows',
    ua: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${REDUCED} Safari/537.36`,
    platform: 'Win32', ch: 'Windows', chVersion: '19.0.0', mobile: false,
  },
  'edge-windows': {
    label: 'Edge · Windows',
    ua: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${REDUCED} Safari/537.36 Edg/${REDUCED}`,
    platform: 'Win32', ch: 'Windows', chVersion: '19.0.0', mobile: false, brand: { brand: 'Microsoft Edge', version: MAJOR },
  },
  'chrome-mac': {
    label: 'Chrome · macOS',
    ua: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${REDUCED} Safari/537.36`,
    platform: 'MacIntel', ch: 'macOS', chVersion: '15.0.0', mobile: false,
  },
  'chrome-linux': {
    label: 'Chrome · Linux',
    ua: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${REDUCED} Safari/537.36`,
    platform: 'Linux x86_64', ch: 'Linux', chVersion: '6.0.0', mobile: false,
  },
  'chrome-android': {
    label: 'Chrome · Android (móvil)',
    ua: `Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${REDUCED} Mobile Safari/537.36`,
    platform: 'Linux armv81', ch: 'Android', chVersion: '15.0.0', mobile: true,
  },
};

const LANGS = ['es-MX', 'es-ES', 'es-US', 'es-AR', 'es-CO', 'en-US', 'en-GB', 'pt-BR', 'fr-FR', 'de-DE', 'it-IT', 'ja-JP'];

const TIMEZONES = ['America/Mexico_City', 'America/Tijuana', 'America/Cancun', 'America/Monterrey', 'America/Bogota', 'America/Lima',
  'America/Argentina/Buenos_Aires', 'America/Santiago', 'America/Caracas', 'America/New_York', 'America/Chicago', 'America/Denver',
  'America/Los_Angeles', 'America/Sao_Paulo', 'Europe/Madrid', 'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Asia/Tokyo', 'UTC'];

function validTimezone(tz) {
  if (!tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function validLang(l) {
  if (!l) return false;
  try {
    return Intl.getCanonicalLocales(l).length === 1;
  } catch {
    return false;
  }
}

/** Accept-Language con pesos: "es-MX" → "es-MX,es;q=0.9,en;q=0.8". */
function acceptLanguage(lang) {
  const base = lang.split('-')[0];
  const out = [lang];
  if (base !== lang) out.push(`${base};q=0.9`);
  if (base !== 'en') out.push('en;q=0.8');
  return out.join(',');
}

/** Identidad efectiva de un contenedor o null si usa la predeterminada. */
function identityOf(c) {
  if (!c) return null;
  const preset = c.ua && c.ua !== 'custom' ? UA_PRESETS[c.ua] : null;
  const customUa = c.ua === 'custom' && c.uaCustom ? String(c.uaCustom).slice(0, 400) : '';
  const lang = validLang(c.lang) ? c.lang : '';
  const tz = validTimezone(c.tz) ? c.tz : '';
  if (!preset && !customUa && !lang && !tz) return null;
  return { preset, ua: preset ? preset.ua : customUa, lang, tz };
}

function uaMetadata(preset) {
  return {
    brands: brands(preset.brand),
    fullVersionList: brands(preset.brand).map((b) => ({ brand: b.brand, version: b.brand === 'Not.A/Brand' ? '99.0.0.0' : CHROME })),
    fullVersion: CHROME,
    platform: preset.ch,
    platformVersion: preset.chVersion,
    architecture: preset.mobile ? '' : 'x86',
    model: preset.mobile ? 'K' : '',
    mobile: preset.mobile,
    bitness: preset.mobile ? '' : '64',
    wow64: false,
  };
}

/** Comandos CDP para que la página (JS) vea la misma identidad que los encabezados. */
function cdpCommands(id, defaultUa) {
  const cmds = [];
  if (id.ua || id.lang) {
    const p = { userAgent: id.ua || defaultUa };
    if (id.lang) p.acceptLanguage = acceptLanguage(id.lang);
    if (id.preset) {
      p.platform = id.preset.platform;
      p.userAgentMetadata = uaMetadata(id.preset);
    }
    cmds.push(['Emulation.setUserAgentOverride', p]);
  }
  if (id.lang) cmds.push(['Emulation.setLocaleOverride', { locale: id.lang }]);
  if (id.tz) cmds.push(['Emulation.setTimezoneOverride', { timezoneId: id.tz }]);
  return cmds;
}

/** Reescribe los Client Hints que delatarían el sistema real cuando la identidad es otra. */
function rewriteHints(headers, id) {
  if (!id?.preset) return false;
  let changed = false;
  for (const k of Object.keys(headers)) {
    const l = k.toLowerCase();
    if (l === 'sec-ch-ua-platform') headers[k] = `"${id.preset.ch}"`, (changed = true);
    else if (l === 'sec-ch-ua-mobile') headers[k] = id.preset.mobile ? '?1' : '?0', (changed = true);
    else if (l === 'sec-ch-ua' && id.preset.brand) headers[k] = brands(id.preset.brand).map((b) => `"${b.brand}";v="${b.version}"`).join(', '), (changed = true);
    else if (l === 'sec-ch-ua-platform-version') headers[k] = `"${id.preset.chVersion}"`, (changed = true);
  }
  return changed;
}

// ------------------------------------------------------------------ proxy
/**
 * Acepta "http://host:puerto", "socks5://usuario:clave@host:1080", "host:puerto" (http) o "pac+https://…/proxy.pac".
 * Devuelve { config, user, pass, label } o null si no es válido.
 */
function parseProxy(text, bypass = '') {
  let s = String(text || '').trim();
  if (!s) return null;
  if (/^pac\+https?:\/\//i.test(s)) {
    try {
      const u = new URL(s.slice(4));
      return { config: { mode: 'pac_script', pacScript: u.href }, user: '', pass: '', label: 'PAC ' + u.host };
    } catch {
      return null;
    }
  }
  if (!/^[a-z0-9]+:\/\//i.test(s)) s = 'http://' + s;
  let u;
  try {
    u = new URL(s);
  } catch {
    return null;
  }
  const scheme = u.protocol.slice(0, -1).toLowerCase();
  if (!['http', 'https', 'socks4', 'socks5', 'socks'].includes(scheme) || !u.hostname || !u.port) return null;
  const hostPort = `${u.hostname}:${u.port}`;
  const rules = scheme === 'http' ? hostPort : `${scheme}://${hostPort}`;
  const bypassRules = ['<local>', ...String(bypass || '').split(/[\s,;]+/).filter(Boolean)].join(',');
  return {
    config: { mode: 'fixed_servers', proxyRules: rules, proxyBypassRules: bypassRules },
    user: decodeURIComponent(u.username || ''),
    pass: decodeURIComponent(u.password || ''),
    label: `${scheme}://${hostPort}`,
  };
}

/** URL del proxy sin usuario ni contraseña (para mostrar o exportar). */
function proxyWithoutCredentials(text) {
  const p = parseProxy(text);
  if (!p) return '';
  return p.config.mode === 'pac_script' ? 'pac+' + p.config.pacScript : p.label;
}

// ------------------------------------------------------------------ servicios para aislar
const ISOLATION_PRESETS = [
  { key: 'meta', name: 'Facebook', color: '#4D7CFE', icon: 'shield', domains: ['facebook.com', 'fb.com', 'fb.me', 'messenger.com', 'instagram.com', 'threads.net', 'threads.com', 'whatsapp.com', 'meta.com', 'oculus.com', 'workplace.com'] },
  { key: 'google', name: 'Google', color: '#51CD00', icon: 'shield', domains: ['google.com', 'google.com.mx', 'google.es', 'google.com.ar', 'google.com.co', 'google.cl', 'google.com.pe', 'youtube.com', 'youtu.be', 'gmail.com', 'blogger.com', 'android.com', 'withgoogle.com'] },
  { key: 'tiktok', name: 'TikTok', color: '#FF4BDA', icon: 'shield', domains: ['tiktok.com', 'tiktokv.com', 'capcut.com'] },
  { key: 'amazon', name: 'Amazon', color: '#FF9F00', icon: 'shield', domains: ['amazon.com', 'amazon.com.mx', 'amazon.es', 'amazon.co.uk', 'primevideo.com', 'audible.com', 'audible.com.mx', 'twitch.tv'] },
  { key: 'microsoft', name: 'Microsoft', color: '#37ADFF', icon: 'shield', domains: ['microsoft.com', 'live.com', 'outlook.com', 'office.com', 'microsoft365.com', 'microsoftonline.com', 'bing.com', 'msn.com', 'linkedin.com', 'xbox.com', 'skype.com'] },
  { key: 'x', name: 'X', color: '#C0C0C0', icon: 'shield', domains: ['x.com', 'twitter.com'] },
  { key: 'reddit', name: 'Reddit', color: '#FF5F1F', icon: 'shield', domains: ['reddit.com', 'redd.it'] },
];

/** Sesión → contenedor, para la autenticación del proxy. */
const sessionOwners = new WeakMap();

module.exports = {
  UA_PRESETS, LANGS, TIMEZONES, ISOLATION_PRESETS, identityOf, acceptLanguage, cdpCommands, rewriteHints,
  parseProxy, proxyWithoutCredentials, validTimezone, validLang, sessionOwners, session,
};
