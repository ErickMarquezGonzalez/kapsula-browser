'use strict';
// Descargas con el DownloadItem de la sesión del contenedor (usa sus cookies). Se guardan en la
// carpeta Descargas con un nombre que no pisa archivos existentes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, shell } = require('electron');

class Downloads {
  constructor({ store, notify }) {
    this.store = store;
    this.notify = notify; // (event, payload)
    this.items = new Map();
  }

  uniquePath(dir, name) {
    const safe = (name || 'descarga').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 180) || 'descarga';
    const ext = path.extname(safe);
    const base = safe.slice(0, safe.length - ext.length);
    let candidate = path.join(dir, safe);
    for (let i = 1; fs.existsSync(candidate) || [...this.items.values()].some((x) => x.getSavePath() === candidate); i++) {
      candidate = path.join(dir, `${base} (${i})${ext}`);
    }
    return candidate;
  }

  track(item, wc, isPrivate) {
    const id = crypto.randomUUID();
    const dir = app.getPath('downloads');
    item.setSavePath(this.uniquePath(dir, item.getFilename()));
    this.items.set(id, item);
    const base = {
      id,
      url: item.getURL(),
      filename: path.basename(item.getSavePath()),
      path: item.getSavePath(),
      mime: item.getMimeType(),
      total: item.getTotalBytes(),
      received: 0,
      state: 'progressing',
      paused: false,
      startedAt: Date.now(),
      private: !!isPrivate,
    };
    this.store.upsertDownload(base);
    this.notify('download-started', base);
    this.onTrack?.(base, wc);
    let last = 0;
    item.on('updated', (_e, state) => {
      const now = Date.now();
      if (now - last < 300 && state === 'progressing') return;
      last = now;
      this.update(id, { received: item.getReceivedBytes(), total: item.getTotalBytes(), state: state === 'interrupted' ? 'interrupted' : 'progressing', paused: item.isPaused() });
    });
    item.once('done', (_e, state) => {
      this.items.delete(id);
      this.update(id, { received: item.getReceivedBytes(), total: item.getTotalBytes(), state, paused: false, finishedAt: Date.now() });
      if (state === 'completed') this.notify('download-done', { id, filename: base.filename });
    });
  }

  update(id, patch) {
    this.store.upsertDownload({ id, ...patch });
    this.onUpdate?.(id, patch);
    this.notify('downloads-changed', null);
  }

  pause(id) { this.items.get(id)?.pause(); }
  resume(id) { const it = this.items.get(id); if (it && it.canResume()) it.resume(); }
  cancel(id) { this.items.get(id)?.cancel(); }

  open(id) {
    const d = this.store.downloads.find((x) => x.id === id);
    if (d && fs.existsSync(d.path)) return shell.openPath(d.path);
    return Promise.resolve('El archivo ya no existe');
  }

  show(id) {
    const d = this.store.downloads.find((x) => x.id === id);
    if (d && fs.existsSync(d.path)) shell.showItemInFolder(d.path);
    else shell.openPath(app.getPath('downloads'));
  }
}

module.exports = { Downloads };
