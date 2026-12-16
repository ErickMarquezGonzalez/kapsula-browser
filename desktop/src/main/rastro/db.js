'use strict';
// Base de datos de Rastro (el grabador de tráfico de Kapsula). SQLite integrado en Electron
// (node:sqlite): sin módulos nativos que compilar para Windows. Los cuerpos van aparte,
// comprimidos con gzip y nombrados por el SHA-256 del contenido guardado (sin comprimir).
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS captures (
  id TEXT PRIMARY KEY, name TEXT, startedAt INTEGER, endedAt INTEGER, ua TEXT, lang TEXT, tz TEXT,
  viewport TEXT, redact INTEGER, state TEXT, dropped INTEGER DEFAULT 0, note TEXT
);
CREATE TABLE IF NOT EXISTS exchanges (
  id INTEGER PRIMARY KEY AUTOINCREMENT, captureId TEXT, pageId TEXT, seq INTEGER, ts REAL, method TEXT, url TEXT,
  resourceType TEXT, status INTEGER, protocol TEXT, remoteIP TEXT, initiatorJson TEXT, reqHeadersJson TEXT,
  reqBodySha TEXT, reqBytes INTEGER DEFAULT 0, respHeadersJson TEXT, respBodySha TEXT, respBytes INTEGER DEFAULT 0,
  redirectFromId INTEGER, redirectToId INTEGER, fromCache INTEGER DEFAULT 0, bodyState TEXT, bodyReason TEXT,
  redacted INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, error TEXT, mimeType TEXT, endTs REAL, sw TEXT
);
CREATE INDEX IF NOT EXISTS ex_capture ON exchanges(captureId, seq);
CREATE TABLE IF NOT EXISTS bodies (sha TEXT PRIMARY KEY, bytes INTEGER, encoding TEXT, contentType TEXT, path TEXT);
CREATE TABLE IF NOT EXISTS frames (
  id INTEGER PRIMARY KEY AUTOINCREMENT, exchangeId INTEGER, ts REAL, dir TEXT, opcode INTEGER, payloadSha TEXT, bytes INTEGER
);
CREATE INDEX IF NOT EXISTS fr_exchange ON frames(exchangeId);
CREATE TABLE IF NOT EXISTS console (
  id INTEGER PRIMARY KEY AUTOINCREMENT, captureId TEXT, ts REAL, level TEXT, text TEXT, url TEXT, pageId TEXT
);
CREATE INDEX IF NOT EXISTS co_capture ON console(captureId);
CREATE TABLE IF NOT EXISTS injections (captureId TEXT, id TEXT, sha TEXT, source TEXT);
`;

const nul = (v) => (v === undefined ? null : v);

class RastroDb {
  constructor(dir) {
    this.dir = dir;
    this.open();
  }

  open() {
    const { DatabaseSync } = require('node:sqlite');
    this.bodiesDir = path.join(this.dir, 'cuerpos');
    this.exportsDir = path.join(this.dir, 'exportaciones');
    fs.mkdirSync(this.bodiesDir, { recursive: true });
    fs.mkdirSync(this.exportsDir, { recursive: true });
    this.db = new DatabaseSync(path.join(this.dir, 'rastro.db'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = OFF;');
    this.db.exec(SCHEMA);
    // Bases creadas por Kapsula 1.1.0, antes de grabar service workers.
    const cols = this.db.prepare('PRAGMA table_info(exchanges)').all().map((c) => c.name);
    if (!cols.includes('sw')) this.db.exec('ALTER TABLE exchanges ADD COLUMN sw TEXT');
    this.stmts = new Map();
  }

  close() {
    try {
      this.db.close();
    } catch {
      /* ya cerrada */
    }
  }

  q(sql) {
    let s = this.stmts.get(sql);
    if (!s) {
      s = this.db.prepare(sql);
      this.stmts.set(sql, s);
    }
    return s;
  }

  // node:sqlite no acepta undefined: se guarda como NULL.
  run(sql, ...a) {
    return this.q(sql).run(...a.map(nul));
  }

  get(sql, ...a) {
    return this.q(sql).get(...a.map(nul));
  }

  all(sql, ...a) {
    return this.q(sql).all(...a.map(nul));
  }

  // ------------------------------------------------------------------ cuerpos
  /** Guarda un cuerpo y devuelve su SHA-256 (del contenido sin comprimir). */
  putBody(buf, contentType = '') {
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (!this.get('SELECT sha FROM bodies WHERE sha = ?', sha)) {
      const rel = path.join(sha.slice(0, 2), sha + '.gz');
      const file = path.join(this.bodiesDir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, zlib.gzipSync(buf, { level: 6 }));
      this.run('INSERT OR IGNORE INTO bodies (sha, bytes, encoding, contentType, path) VALUES (?, ?, ?, ?, ?)', sha, buf.length, 'gzip', contentType, rel);
    }
    return sha;
  }

  readBody(sha) {
    const row = sha && this.get('SELECT * FROM bodies WHERE sha = ?', sha);
    if (!row) return null;
    return zlib.gunzipSync(fs.readFileSync(path.join(this.bodiesDir, row.path)));
  }

  bodyInfo(sha) {
    return sha ? this.get('SELECT * FROM bodies WHERE sha = ?', sha) : null;
  }

  /** Borra los cuerpos que ya no usa ninguna petición, trama ni inyección. */
  gcBodies() {
    const orphans = this.all(`SELECT sha, path FROM bodies WHERE sha NOT IN (
      SELECT reqBodySha FROM exchanges WHERE reqBodySha IS NOT NULL UNION
      SELECT respBodySha FROM exchanges WHERE respBodySha IS NOT NULL UNION
      SELECT payloadSha FROM frames WHERE payloadSha IS NOT NULL UNION
      SELECT sha FROM injections WHERE sha IS NOT NULL)`);
    for (const o of orphans) {
      try {
        fs.unlinkSync(path.join(this.bodiesDir, o.path));
      } catch {
        /* ya no estaba */
      }
      this.run('DELETE FROM bodies WHERE sha = ?', o.sha);
    }
    return orphans.length;
  }

  // ------------------------------------------------------------------ capturas
  createCapture(c) {
    this.run('INSERT INTO captures (id, name, startedAt, ua, lang, tz, viewport, redact, state, dropped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)',
      c.id, c.name, c.startedAt, c.ua, c.lang, c.tz, c.viewport, c.redact ? 1 : 0, 'recording');
  }

  capture(id) {
    return this.get('SELECT * FROM captures WHERE id = ?', id);
  }

  captures() {
    return this.all(`SELECT c.*, (SELECT COUNT(*) FROM exchanges e WHERE e.captureId = c.id) AS exchanges,
      (SELECT COALESCE(SUM(reqBytes + respBytes), 0) FROM exchanges e WHERE e.captureId = c.id) AS bytes
      FROM captures c ORDER BY startedAt DESC`);
  }

  captureStats(id) {
    return this.get(`SELECT COUNT(*) AS exchanges, COALESCE(SUM(reqBytes + respBytes), 0) AS bytes,
      SUM(CASE WHEN bodyState = 'missing' THEN 1 ELSE 0 END) AS bodiesMissing,
      SUM(CASE WHEN pinned = 1 THEN 1 ELSE 0 END) AS pinned FROM exchanges WHERE captureId = ?`, id);
  }

  deleteCapture(id) {
    const ex = this.all('SELECT id FROM exchanges WHERE captureId = ?', id).map((r) => r.id);
    for (const e of ex) this.run('DELETE FROM frames WHERE exchangeId = ?', e);
    this.run('DELETE FROM exchanges WHERE captureId = ?', id);
    this.run('DELETE FROM console WHERE captureId = ?', id);
    this.run('DELETE FROM injections WHERE captureId = ?', id);
    this.run('DELETE FROM captures WHERE id = ?', id);
    this.gcBodies();
  }

  /** Borra todas las grabaciones, cuerpos y exportaciones. */
  wipe() {
    this.close();
    for (const f of ['rastro.db', 'rastro.db-wal', 'rastro.db-shm']) fs.rmSync(path.join(this.dir, f), { force: true });
    fs.rmSync(this.bodiesDir, { recursive: true, force: true });
    fs.rmSync(this.exportsDir, { recursive: true, force: true });
    this.open();
  }

  /**
   * Retención: si la captura pasa de maxExchanges o maxBytes, expulsa las peticiones más antiguas
   * que no estén fijadas y suma las expulsadas a `dropped`.
   */
  enforceRetention(captureId, maxExchanges, maxBytes) {
    let st = this.captureStats(captureId);
    let evicted = 0;
    while (st.exchanges > maxExchanges || st.bytes > maxBytes) {
      const victims = this.all('SELECT id, reqBytes + respBytes AS b FROM exchanges WHERE captureId = ? AND pinned = 0 ORDER BY seq LIMIT 50', captureId);
      if (!victims.length) break;
      let over = Math.max(0, st.exchanges - maxExchanges);
      let overBytes = Math.max(0, st.bytes - maxBytes);
      for (const v of victims) {
        if (over <= 0 && overBytes <= 0) break;
        this.run('DELETE FROM frames WHERE exchangeId = ?', v.id);
        this.run('DELETE FROM exchanges WHERE id = ?', v.id);
        over--;
        overBytes -= v.b;
        evicted++;
      }
      st = this.captureStats(captureId);
    }
    if (evicted) {
      this.run('UPDATE captures SET dropped = dropped + ? WHERE id = ?', evicted, captureId);
      this.gcBodies();
    }
    return evicted;
  }
}

module.exports = { RastroDb };
