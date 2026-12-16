'use strict';
// Puente entre la interfaz (sin acceso a Node) y el proceso principal.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map();
ipcRenderer.on('kapsula:event', (_e, channel, payload) => {
  for (const cb of listeners.get(channel) || []) {
    try {
      cb(payload);
    } catch (err) {
      console.error(err);
    }
  }
});

contextBridge.exposeInMainWorld('kapsula', {
  call: (method, ...args) => ipcRenderer.invoke('kapsula:api', method, ...args),
  on: (channel, cb) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel).add(cb);
  },
});
