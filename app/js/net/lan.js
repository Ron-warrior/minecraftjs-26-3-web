// Browser-side helpers kept for the adapted Pumpkin split-screen code. The
// normal singleplayer path does not open a second seat, but the transport
// still builds its status objects and can carry BroadcastChannel messages.
export const LAN_CHANNEL = 'mcjs-pumpkin-lan';
export const LAN_MAX_PLAYERS = 4;

export function randomLanId(prefix = 'id') {
  const bytes = new Uint8Array(6);
  try { globalThis.crypto.getRandomValues(bytes); } catch { for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256); }
  let out = '';
  for (const b of bytes) out += b.toString(36).padStart(2, '0');
  return prefix + '-' + out;
}

export function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (value && value.buffer instanceof ArrayBuffer) return new Uint8Array(value.buffer, value.byteOffset || 0, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return null;
}
