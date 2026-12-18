// Single-player does not use split-screen seats in this client. These helpers
// keep the adapted Pumpkin storage/transport modules self-contained.
export function splitPlayerSeat() { return 0; }
export function scopedDbName(name) { return String(name); }
export function getPlayerItem(key) {
  try { return globalThis.localStorage ? localStorage.getItem(key) : null; } catch { return null; }
}
export function setPlayerItem(key, value) {
  try { if (globalThis.localStorage) localStorage.setItem(key, value); } catch { /* ignore */ }
}
