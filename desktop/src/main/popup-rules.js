'use strict';
// Reglas `||host^$popup` de las listas, para decidir ventanas emergentes.
const { baseDomain } = require('./urls');

const RULE = /^\|\|([a-z0-9.-]+)\^\$([a-z0-9,~-]+)$/;
const ALLOWED = new Set(['popup', 'third-party', '3p', 'document', 'doc', 'all']);

/** Devuelve "host" o "3p:host" (solo terceros). */
function extract(lines) {
  const out = new Set();
  for (const raw of lines) {
    if (raw.length < 6 || raw[0] !== '|' || (!raw.includes('popup') && !raw.includes('$all'))) continue;
    const m = RULE.exec(raw.trim());
    if (!m) continue;
    const opts = m[2].split(',');
    if (opts.some((o) => !ALLOWED.has(o))) continue;
    if (!opts.includes('popup') && !opts.includes('all')) continue;
    const h = m[1].replace(/^\.+|\.+$/g, '');
    if (!h.includes('.')) continue;
    out.add(opts.includes('third-party') || opts.includes('3p') ? '3p:' + h : h);
  }
  return [...out];
}

class PopupRules {
  constructor(entries = []) {
    this.all = new Set();
    this.third = new Set();
    for (const e of entries) (e.startsWith('3p:') ? this.third.add(e.slice(3)) : this.all.add(e));
  }

  matches(h, sourceHost) {
    if (!h) return false;
    let cur = h.toLowerCase();
    for (;;) {
      if (this.all.has(cur)) return true;
      if (this.third.has(cur) && (!sourceHost || baseDomain(h) !== baseDomain(sourceHost))) return true;
      const dot = cur.indexOf('.');
      if (dot < 0) return false;
      cur = cur.slice(dot + 1);
      if (!cur.includes('.')) return false;
    }
  }
}

module.exports = { extract, PopupRules };
