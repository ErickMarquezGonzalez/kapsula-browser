'use strict';
// Historial de lo que hizo el agente por MCP: cada herramienta llamada, en qué pestaña y sitio, si
// funcionó y cuánto tardó. Solo local (userData/agente/historial.json), máx. 1000 entradas; con
// capturas opcionales (apagadas por defecto) en userData/agente/capturas/.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX = 1000;
const SECRET_KEYS = /^(text|value|body|headers|script|source|token|password)$/i;

class AgentHistory {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'historial.json');
    this.shotsDir = path.join(dir, 'capturas');
    this.timer = null;
    try {
      this.entries = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!Array.isArray(this.entries)) this.entries = [];
    } catch {
      this.entries = [];
    }
  }

  /** Resume los argumentos: textos largos recortados y, si la acción fue sobre un campo secreto, ocultos. */
  static summarize(args, secret) {
    const out = {};
    for (const [k, v] of Object.entries(args || {})) {
      if (v == null) continue;
      if (typeof v === 'string') {
        if (secret && SECRET_KEYS.test(k)) out[k] = `‹oculto: ${v.length} car.›`;
        else out[k] = v.length > 200 ? v.slice(0, 200) + '…' : v;
      } else if (Array.isArray(v)) out[k] = v.length > 10 ? [...v.slice(0, 10), `… ${v.length - 10} más`] : v;
      else out[k] = v;
    }
    return out;
  }

  add(entry) {
    const e = { id: crypto.randomBytes(6).toString('hex'), ts: Date.now(), ...entry };
    this.entries.push(e);
    if (this.entries.length > MAX) {
      for (const old of this.entries.splice(0, this.entries.length - MAX)) this.removeShot(old);
    }
    this.save();
    return e;
  }

  async attachShot(e, wc) {
    try {
      if (!wc || wc.isDestroyed()) return;
      const img = await wc.capturePage();
      if (img.isEmpty()) return;
      fs.mkdirSync(this.shotsDir, { recursive: true });
      const file = path.join(this.shotsDir, e.id + '.jpg');
      fs.writeFileSync(file, img.resize({ width: 360 }).toJPEG(70));
      e.shot = e.id + '.jpg';
      this.save();
    } catch {
      /* sin captura */
    }
  }

  shotDataUrl(id) {
    const e = this.entries.find((x) => x.id === id);
    if (!e?.shot) return null;
    try {
      return 'data:image/jpeg;base64,' + fs.readFileSync(path.join(this.shotsDir, e.shot)).toString('base64');
    } catch {
      return null;
    }
  }

  removeShot(e) {
    if (e?.shot) fs.rm(path.join(this.shotsDir, e.shot), { force: true }, () => {});
  }

  list({ offset = 0, limit = 200 } = {}) {
    const all = this.entries.slice().reverse();
    return { total: all.length, rows: all.slice(offset, offset + limit) };
  }

  clear() {
    this.entries = [];
    fs.rmSync(this.shotsDir, { recursive: true, force: true });
    this.save(0);
  }

  save(delay = 500) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), delay);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.entries));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch {
      /* disco lleno o carpeta sin permiso: el historial queda en memoria */
    }
  }
}

module.exports = { AgentHistory };
