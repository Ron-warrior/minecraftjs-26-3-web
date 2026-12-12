// Local singleplayer RNG: java.util.Random-compatible (48-bit LCG), re-exported
// from the client's own port so both sides share identical sequences.
import { JavaRandom } from '../modules/shared.js';
import { mcrsSync } from '../modules/shared.js';

export { JavaRandom };

// Mix a world seed with chunk coordinates the way vanilla mixes region seeds:
// deterministic per (seed, cx, cz), no shared mutable state.
export function chunkRandom(seed, cx, cz) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') {
      const st = Number(BigInt(m.javaChunkState(seed, cx, cz)) & 0xffffffffffffn);
      const r = new JavaRandom(0);
      r.s0 = st % 65536;
      r.s1 = Math.floor(st / 65536) % 65536;
      r.s2 = Math.floor(st / 4294967296);
      return r;
    }
  } catch {}
  const s = (BigInt.asIntN(64, BigInt(seed)) ^ BigInt.asIntN(64, (BigInt(cx) * 341873128712n + BigInt(cz) * 132897987541n))) & ((1n << 64n) - 1n);
  return new JavaRandom(Number(BigInt.asIntN(64, s)));
}

// Seed from player-typed text, vanilla GuiCreateWorld parity: empty ->
// random long; numeric int64 (nonzero) -> value ("0" stays random,
// out-of-range falls through); anything else -> Java String.hashCode (int32).
// Returns a signed 64-bit value as a decimal string so every bit survives
// JSON storage and worker messages (a JS number cannot hold int64 exact).
export function seedFromText(text) {
  const s = String(text ?? '');
  if (s.length === 0) return randomLong();
  if (/^-?\d+$/.test(s)) {
    try {
      const v = BigInt(s);
      if (v === 0n) return randomLong();
      if (v >= -(2n ** 63n) && v <= (2n ** 63n) - 1n) return v.toString();
    } catch {}
  }
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(31, h) + s.charCodeAt(i)) | 0;
  return String(h);
}

function randomLong() {
  const hi = Math.floor(Math.random() * 0x100000000);
  const lo = Math.floor(Math.random() * 0x100000000);
  return BigInt.asIntN(64, (BigInt(hi) << 32n) | BigInt(lo)).toString();
}

// Normalize any stored seed (number from old saves, bigint, or string) to a
// signed 64-bit decimal string. Old saves stored the 32-bit-truncated
// value, which widens to the same world when read back.
export function seedString(v) {
  if (typeof v === 'string' && /^-?\d+$/.test(v)) {
    try { return BigInt.asIntN(64, BigInt(v)).toString(); } catch { return '0'; }
  }
  if (typeof v === 'bigint') return BigInt.asIntN(64, v).toString();
  const n = Number(v);
  return BigInt.asIntN(64, BigInt(Math.trunc(isFinite(n) ? n : 0))).toString();
}

// Signed 64-bit bigint for the generators (they accept bigint or number).
export function seedBigInt(v) { return BigInt(seedString(v)); }
