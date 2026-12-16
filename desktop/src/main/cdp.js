'use strict';
// Conexión de depuración (CDP) compartida por pestaña: el agente MCP y Rastro la usan a la vez.
// Se engancha con el primer usuario y se suelta con el último (antes, Rastro la soltaba al detener
// la grabación aunque el agente la estuviera usando).
const owners = new WeakMap(); // webContents -> Set de dueños

function acquire(wc, owner) {
  if (!wc || wc.isDestroyed()) throw new Error('La pestaña ya no existe');
  if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
  let set = owners.get(wc);
  if (!set) owners.set(wc, (set = new Set()));
  set.add(owner);
}

function release(wc, owner) {
  const set = owners.get(wc);
  if (set) set.delete(owner);
  if (set && set.size) return;
  try {
    if (!wc.isDestroyed() && wc.debugger.isAttached()) wc.debugger.detach();
  } catch {
    /* pestaña cerrada */
  }
}

function holds(wc, owner) {
  return !!owners.get(wc)?.has(owner) && !wc.isDestroyed() && wc.debugger.isAttached();
}

module.exports = { acquire, release, holds };
