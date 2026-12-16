'use strict';
// Reglas "abrir siempre este sitio en el contenedor X". La regla más específica gana.
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/;

function isValidDomain(d) {
  return DOMAIN_RE.test(d);
}

function matches(h, rule) {
  const host = String(h).toLowerCase().replace(/\.$/, '');
  const d = rule.domain.toLowerCase();
  if (host === d || host === 'www.' + d) return true;
  return rule.includeSubdomains !== false && host.endsWith('.' + d);
}

function match(h, rules) {
  if (!h) return null;
  let best = null;
  for (const r of rules) if (matches(h, r) && (!best || r.domain.length > best.domain.length)) best = r;
  return best;
}

module.exports = { isValidDomain, matches, match };
