// loader.js — mcrs (MineCraft Rust Support) API v4 with WASM fast path +
// pure-JS fallback. Canonical semantics; the Rust twin is app/mcrs/mcrs.rs.
// `loadMcrs()` tries mcrs/pkg/mcrs_core.wasm and falls back to JS on
// ANY failure — the game never depends on the wasm file existing.
// `runMcrsSelfTest(api)` checks both impls agree (hardcoded cross vectors).
// `mcrsSync()` returns the best loaded impl (JS twin until the async wasm
// load resolves); outputs are bit-identical either way, so call sites can
// swap mid-stream with no visible change.

const JAVA_MULT = 0x5DEECE66Dn;
const JAVA_ADD = 0xBn;
const JAVA_MASK = (1n << 48n) - 1n;

function javaScramble(seed) {
  return (BigInt(seed) ^ JAVA_MULT) & JAVA_MASK;
}
function javaNext(state, bits) {
  const next = (BigInt(state) * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
  return { state: next, value: Number(next >> BigInt(48 - bits)) };
}

function varintEncodeU32(value) {
  value >>>= 0;
  const out = [];
  do {
    let b = value & 0x7f;
    value >>>= 7;
    if (value !== 0) b |= 0x80;
    out.push(b);
  } while (value !== 0);
  return Uint8Array.from(out);
}
function varintDecodeU32(bytes, offset = 0) {
  let value = 0, shift = 0, i = offset;
  for (; i < bytes.length; i++) {
    const b = bytes[i];
    value |= (b & 0x7f) << shift;
    shift += 7;
    if ((b & 0x80) === 0) return { value: value | 0, bytes: i - offset + 1 };
    if (shift >= 35) return { error: "overflow" };
  }
  return { error: "truncated" };
}
function varintSizeU32(value) {
  value >>>= 0;
  if (value === 0) return 1;
  return ((32 - Math.clz32(value) + 6) / 7) | 0;
}

// ---- varlong (signed LEB128) ----
function varlongEncodeU64(value) {
  let v = BigInt.asIntN(64, BigInt(value));
  const out = [];
  for (;;) {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    const done = (v === 0n && (b & 0x40) === 0) || (v === -1n && (b & 0x40) !== 0);
    if (!done) b |= 0x80;
    out.push(b);
    if (done) break;
  }
  return Uint8Array.from(out);
}
function varlongDecodeU64(bytes, offset = 0) {
  let result = 0n, shift = 0n, i = offset;
  for (; i < bytes.length; i++) {
    const b = bytes[i];
    if (shift >= 64n) return { error: "overlong" };
    result |= BigInt(b & 0x7f) << shift;
    shift += 7n;
    if ((b & 0x80) === 0) {
      if (shift < 64n && (b & 0x40) !== 0) result |= (~0n) << shift;
      return { value: BigInt.asIntN(64, result), bytes: i - offset + 1 };
    }
    if (i - offset + 1 === 10) return { error: "overlong" };
  }
  return { error: "truncated" };
}
function varlongSizeI64(value) {
  let v = BigInt.asIntN(64, BigInt(value)), n = 0;
  for (;;) {
    n++;
    const b = Number(v & 0x7fn);
    v >>= 7n;
    if ((v === 0n && (b & 0x40) === 0) || (v === -1n && (b & 0x40) !== 0)) break;
  }
  return n;
}

// ---- java full ----
function javaNextBounded(state, bound) {
  bound >>>= 0;
  if (bound === 0) return { error: "bound" };
  let st = BigInt(state);
  const draw = (bits) => {
    st = (st * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
    return Number(st >> BigInt(48 - bits));
  };
  let v;
  if ((bound & (bound - 1)) === 0) v = draw(31) >>> Math.clz32(bound);
  else {
    for (;;) {
      const bits = draw(31);
      const val = bits % bound;
      if (bits - val + (bound - 1) >= 0) { v = val; break; }
    }
  }
  return { state: st, value: v };
}
function javaNextFloat(state) {
  let st = BigInt(state);
  const draw = (bits) => {
    st = (st * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
    return Number(st >> BigInt(48 - bits));
  };
  const v = draw(24) / 16777216;
  return { state: st, value: v };
}
function javaNextDouble(state) {
  let st = BigInt(state);
  const draw = (bits) => {
    st = (st * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
    return Number(st >> BigInt(48 - bits));
  };
  const a = draw(26), b = draw(27);
  return { state: st, value: (a * 134217728 + b) / 9007199254740992 };
}
function javaNextLong(state) {
  let st = BigInt(state);
  const draw = (bits) => {
    st = (st * JAVA_MULT + JAVA_ADD) & JAVA_MASK;
    return Number(st >> BigInt(48 - bits));
  };
  const hi = draw(32), lo = draw(32);
  // signed combine exactly like jrandom.nextLong (BigInt path)
  const v = ((BigInt(hi) << 32n) + BigInt(lo)) & ((1n << 64n) - 1n);
  return { state: st, value: v };
}
function javaChunkState(seed, cx, cz) {
  const mix = (BigInt(cx) * 341873128712n + BigInt(cz) * 132897987541n) & ((1n << 64n) - 1n);
  return ((BigInt(seed) ^ mix) ^ JAVA_MULT) & JAVA_MASK;
}

// ---- GenLayer seed pipeline (BigInt; mirrors vanilla/seed.js) ----
const M64 = (1n << 64n) - 1n;
const SEED_A = 6364136223846793005n, SEED_B = 1442695040888963407n;
function seedStep(s, salt) {
  s = BigInt(s) & M64; salt = BigInt(salt) & M64;
  return (s * ((s * SEED_A + SEED_B) & M64) + salt) & M64;
}
function seedAsI64(u) {
  u &= M64;
  return u >= (1n << 63n) ? u - (1n << 64n) : u;
}
function seedFirstInt(s, m) {
  const mm = BigInt(m);
  let v = (seedAsI64(s) >> 24n) % mm;
  if (v < 0n) v += mm;
  return Number(v);
}
function seedFirstIsZero(s, m) { return seedFirstInt(s, m) === 0 ? 1 : 0; }
function seedChunk(ss, x, z) {
  let cs = (BigInt(ss) + BigInt(x)) & M64;
  cs = seedStep(cs, BigInt(z));
  cs = seedStep(cs, BigInt(x));
  cs = seedStep(cs, BigInt(z));
  return cs;
}
function seedLayerSalt(base) {
  const b = BigInt(base);
  if (b === 0n) return 0n;
  const ls = seedStep(b, b);
  return seedStep(seedStep(ls, b), b);
}
function seedStartSalt(world, ls) {
  let st = BigInt(world) & M64;
  ls = BigInt(ls) & M64;
  st = seedStep(st, ls);
  st = seedStep(st, ls);
  st = seedStep(st, ls);
  return st;
}
function seedStartSeed(world, ls) { return seedStep(seedStartSalt(world, ls), 0n); }
function seedChunkFirstInt(ss, x, z, m) { return seedFirstInt(seedChunk(ss, x, z), m); }
function seedChunkFirstIsZero(ss, x, z, m) { return seedFirstIsZero(seedChunk(ss, x, z), m); }
function zoomStep(cs) {
  cs >>>= 0;
  const ZA = 1284865837, ZB = 4150755663;
  return (Math.imul(cs, (Math.imul(cs, ZA) + ZB) >>> 0)) >>> 0;
}
function hash32(x) {
  x >>>= 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0xd168aaad) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0xaf723597) >>> 0;
  x ^= x >>> 15;
  return x >>> 0;
}

// ---- noise init (shared ctor shape: 3 doubles + Fisher-Yates over 256) ----
function noiseInit(seed) {
  let st = javaScramble(seed);
  const dbl = () => {
    const r = javaNextDouble(st);
    st = r.state;
    return r.value * 256.0;
  };
  const off = new Float64Array([dbl(), dbl(), dbl()]);
  const perm = new Uint8Array(512);
  for (let i = 0; i < 256; i++) perm[i] = i;
  for (let l = 0; l < 256; l++) {
    const r = javaNextBounded(st, 256 - l);
    st = r.state;
    const j = r.value + l;
    const t = perm[l]; perm[l] = perm[j]; perm[j] = t;
    perm[l + 256] = perm[l];
  }
  return { perm, off };
}
function nzPermFill(seed) {
  let st = javaScramble(seed);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const r = javaNextBounded(st, i + 1);
    st = r.state;
    const t = base[i]; base[i] = base[r.value]; base[r.value] = t;
  }
  const out = new Uint8Array(512);
  for (let i = 0; i < 512; i++) out[i] = base[i & 255];
  return out;
}

// ---- noise eval twins (op order mirrors vanilla ports exactly) ----
const SX_F2 = 0.5 * (Math.sqrt(3.0) - 1.0);
const SX_G2 = (3.0 - Math.sqrt(3.0)) / 6.0;
const SX_GRAD = [[1,1],[ -1,1],[1,-1],[-1,-1],[1,0],[-1,0],[1,0],[-1,0],[0,1],[0,-1],[0,1],[0,-1]];
const GRAD_X = [1,-1,1,-1,1,-1,1,-1,0,0,0,0,1,0,-1,0];
const GRAD_Y = [1,1,-1,-1,0,0,0,0,1,-1,1,-1,1,-1,1,-1];
const GRAD_Z = [0,0,0,0,1,1,-1,-1,1,1,-1,-1,0,1,0,-1];
const GRAD_2X = [1,-1,1,-1,1,-1,1,-1,0,0,0,0,1,0,-1,0];
const GRAD_2Z = [0,0,0,0,1,1,-1,-1,1,1,-1,-1,0,1,0,-1];
const NZ_F2 = SX_F2, NZ_G2 = SX_G2;
const NZ_GRAD = [[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];
const sxFl = (n) => (n > 0.0 ? Math.trunc(n) : Math.trunc(n) - 1);
const sxDot = (g, x, y) => g[0] * x + g[1] * y;

function sxSingle(perm, xin, zin) {
  const d4 = (xin + zin) * SX_F2;
  const i = sxFl(xin + d4), j = sxFl(zin + d4);
  const d6 = (i + j) * SX_G2;
  const d9 = xin - (i - d6), d10 = zin - (j - d6);
  let k, l;
  if (d9 > d10) { k = 1; l = 0; } else { k = 0; l = 1; }
  const d11 = d9 - k + SX_G2, d12 = d10 - l + SX_G2;
  const d13 = d9 - 1.0 + 2.0 * SX_G2, d14 = d10 - 1.0 + 2.0 * SX_G2;
  const i1 = i & 255, j1 = j & 255;
  const k1 = perm[i1 + perm[j1]] % 12;
  const l1 = perm[i1 + k + perm[j1 + l]] % 12;
  const i2 = perm[i1 + 1 + perm[j1 + 1]] % 12;
  let d0, d1, d2, t = 0.5 - d9 * d9 - d10 * d10;
  if (t < 0.0) d0 = 0.0;
  else { t *= t; d0 = t * t * sxDot(SX_GRAD[k1], d9, d10); }
  t = 0.5 - d11 * d11 - d12 * d12;
  if (t < 0.0) d1 = 0.0;
  else { t *= t; d1 = t * t * sxDot(SX_GRAD[l1], d11, d12); }
  t = 0.5 - d13 * d13 - d14 * d14;
  if (t < 0.0) d2 = 0.0;
  else { t *= t; d2 = t * t * sxDot(SX_GRAD[i2], d13, d14); }
  return 70.0 * (d0 + d1 + d2);
}

function sxAddgrid(perm, xo, yo, a, xOff, zOff, xSize, zSize, xScale, zScale, amp) {
  let n = 0;
  for (let j = 0; j < zSize; ++j) {
    const d0 = (zOff + j) * zScale + yo;
    for (let k = 0; k < xSize; ++k) {
      const d1 = (xOff + k) * xScale + xo;
      const d5 = (d1 + d0) * SX_F2;
      const l = sxFl(d1 + d5), i1 = sxFl(d0 + d5);
      const d6 = (l + i1) * SX_G2;
      const d9 = d1 - (l - d6), d10 = d0 - (i1 - d6);
      let j1, k1;
      if (d9 > d10) { j1 = 1; k1 = 0; } else { j1 = 0; k1 = 1; }
      const d11 = d9 - j1 + SX_G2, d12 = d10 - k1 + SX_G2;
      const d13 = d9 - 1.0 + 2.0 * SX_G2, d14 = d10 - 1.0 + 2.0 * SX_G2;
      const l1 = l & 255, i2 = i1 & 255;
      const j2 = perm[l1 + perm[i2]] % 12;
      const k2 = perm[l1 + j1 + perm[i2 + k1]] % 12;
      const l2 = perm[l1 + 1 + perm[i2 + 1]] % 12;
      let d2, d3, d4, t = 0.5 - d9 * d9 - d10 * d10;
      if (t < 0.0) d2 = 0.0;
      else { t *= t; d2 = t * t * sxDot(SX_GRAD[j2], d9, d10); }
      t = 0.5 - d11 * d11 - d12 * d12;
      if (t < 0.0) d3 = 0.0;
      else { t *= t; d3 = t * t * sxDot(SX_GRAD[k2], d11, d12); }
      t = 0.5 - d13 * d13 - d14 * d14;
      if (t < 0.0) d4 = 0.0;
      else { t *= t; d4 = t * t * sxDot(SX_GRAD[l2], d13, d14); }
      a[n++] += 70.0 * (d2 + d3 + d4) * amp;
    }
  }
  return 0;
}

const impLerp = (a, b, c) => b + a * (c - b);
const impGrad2 = (idx, x, z) => { const i = idx & 15; return GRAD_2X[i] * x + GRAD_2Z[i] * z; };
const impGrad = (idx, x, y, z) => { const i = idx & 15; return GRAD_X[i] * x + GRAD_Y[i] * y + GRAD_Z[i] * z; };
const fadeT = (t) => t * t * t * (t * (t * 6.0 - 15.0) + 10.0);

function impPopulate2d(perm, xc, yc, zc, a, xOff, zOff, xSize, zSize, xScale, zScale, nsc) {
  void yc;
  const d16 = 1.0 / nsc;
  let l5 = 0;
  for (let j2 = 0; j2 < xSize; ++j2) {
    let d17 = xOff + j2 * xScale + xc;
    let i6 = Math.trunc(d17);
    if (d17 < i6) --i6;
    const k2 = i6 & 255;
    d17 = d17 - i6;
    const d18 = fadeT(d17);
    for (let j6 = 0; j6 < zSize; ++j6) {
      let d19 = zOff + j6 * zScale + zc;
      let k6 = Math.trunc(d19);
      if (d19 < k6) --k6;
      const l6 = k6 & 255;
      d19 = d19 - k6;
      const d20 = fadeT(d19);
      const i5 = perm[k2] + 0, j5 = perm[i5] + l6;
      const j = perm[k2 + 1] + 0, k5 = perm[j] + l6;
      const d14 = impLerp(d18, impGrad2(perm[j5], d17, d19), impGrad(perm[k5], d17 - 1.0, 0.0, d19));
      const d15 = impLerp(d18, impGrad(perm[j5 + 1], d17, 0.0, d19 - 1.0), impGrad(perm[k5 + 1], d17 - 1.0, 0.0, d19 - 1.0));
      a[l5++] += impLerp(d20, d14, d15) * d16;
    }
  }
  return 0;
}

function impPopulate3d(perm, xc, yc, zc, a, xOff, yOff, zOff, xSize, ySize, zSize, xScale, yScale, zScale, nsc) {
  let i = 0;
  const d0 = 1.0 / nsc;
  let k = -1, l = 0, i1 = 0, j1 = 0, k1 = 0, l1 = 0, i2 = 0;
  let d1 = 0.0, d2 = 0.0, d3 = 0.0, d4 = 0.0;
  for (let l2 = 0; l2 < xSize; ++l2) {
    let d5 = xOff + l2 * xScale + xc;
    let i3 = Math.trunc(d5);
    if (d5 < i3) --i3;
    const j3 = i3 & 255;
    d5 = d5 - i3;
    const d6 = fadeT(d5);
    for (let k3 = 0; k3 < zSize; ++k3) {
      let d7 = zOff + k3 * zScale + zc;
      let l3 = Math.trunc(d7);
      if (d7 < l3) --l3;
      const i4 = l3 & 255;
      d7 = d7 - l3;
      const d8 = fadeT(d7);
      for (let j4 = 0; j4 < ySize; ++j4) {
        let d9 = yOff + j4 * yScale + yc;
        let k4 = Math.trunc(d9);
        if (d9 < k4) --k4;
        const l4 = k4 & 255;
        d9 = d9 - k4;
        const d10 = fadeT(d9);
        if (j4 === 0 || l4 !== k) {
          k = l4;
          l = perm[j3] + l4;
          i1 = perm[l] + i4;
          j1 = perm[l + 1] + i4;
          k1 = perm[j3 + 1] + l4;
          l1 = perm[k1] + i4;
          i2 = perm[k1 + 1] + i4;
          d1 = impLerp(d6, impGrad(perm[i1], d5, d9, d7), impGrad(perm[l1], d5 - 1.0, d9, d7));
          d2 = impLerp(d6, impGrad(perm[j1], d5, d9 - 1.0, d7), impGrad(perm[i2], d5 - 1.0, d9 - 1.0, d7));
          d3 = impLerp(d6, impGrad(perm[i1 + 1], d5, d9, d7 - 1.0), impGrad(perm[l1 + 1], d5 - 1.0, d9, d7 - 1.0));
          d4 = impLerp(d6, impGrad(perm[j1 + 1], d5, d9 - 1.0, d7 - 1.0), impGrad(perm[i2 + 1], d5 - 1.0, d9 - 1.0, d7 - 1.0));
        }
        a[i++] += impLerp(d8, impLerp(d10, d1, d2), impLerp(d10, d3, d4)) * d0;
      }
    }
  }
  return 0;
}

function nzSimplex2(perm, xin, zin) {
  let n0 = 0, n1 = 0, n2 = 0;
  const s = (xin + zin) * NZ_F2;
  const i = Math.floor(xin + s), j = Math.floor(zin + s);
  const t = (i + j) * NZ_G2;
  const x0 = xin - (i - t), y0 = zin - (j - t);
  let i1, j1;
  if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
  const x1 = x0 - i1 + NZ_G2, y1 = y0 - j1 + NZ_G2;
  const x2 = x0 - 1 + 2 * NZ_G2, y2 = y0 - 1 + 2 * NZ_G2;
  const ii = i & 255, jj = j & 255;
  let t0 = 0.5 - x0 * x0 - y0 * y0;
  if (t0 >= 0) { const g = NZ_GRAD[perm[ii + perm[jj]] & 7]; t0 *= t0; n0 = t0 * t0 * (g[0] * x0 + g[1] * y0); }
  let t1 = 0.5 - x1 * x1 - y1 * y1;
  if (t1 >= 0) { const g = NZ_GRAD[perm[ii + i1 + perm[jj + j1]] & 7]; t1 *= t1; n1 = t1 * t1 * (g[0] * x1 + g[1] * y1); }
  let t2 = 0.5 - x2 * x2 - y2 * y2;
  if (t2 >= 0) { const g = NZ_GRAD[perm[ii + 1 + perm[jj + 1]] & 7]; t2 *= t2; n2 = t2 * t2 * (g[0] * x2 + g[1] * y2); }
  return 70 * (n0 + n1 + n2);
}

function nzValue3(perm, x, y, z) {
  const hash3 = (a, b, c) => perm[(perm[(perm[a & 255] + b) & 255] + c) & 255] / 255;
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + t * (b - a);
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = fade(xf), v = fade(yf), w = fade(zf);
  return lerp(
    lerp(lerp(hash3(xi, yi, zi), hash3(xi + 1, yi, zi), u), lerp(hash3(xi, yi + 1, zi), hash3(xi + 1, yi + 1, zi), u), v),
    lerp(lerp(hash3(xi, yi, zi + 1), hash3(xi + 1, yi, zi + 1), u), lerp(hash3(xi, yi + 1, zi + 1), hash3(xi + 1, yi + 1, zi + 1), u), v), w) * 2 - 1;
}

function seedChunkBit24(ss, x, z) {
  return Number((seedChunk(ss, x, z) >> 24n) & 1n);
}

// ---- fused octave / region drivers (twins of the v3 exports) ----
// Replicate NoiseGeneratorOctaves.generateNoiseOctaves exactly, calling the
// twin populate cores per octave.
function impOctaves3d(gens, out, xOff, yOff, zOff, xs, ys, zs, xsc, ysc, zsc) {
  out.fill(0);
  let d3 = 1.0;
  for (let jj = 0; jj < gens.length; ++jj) {
    const g = gens[jj];
    const perm = g.perm || g.permutations;
    const xc = g.xc !== undefined ? g.xc : g.xCoord;
    const yc = g.yc !== undefined ? g.yc : g.yCoord;
    const zc = g.zc !== undefined ? g.zc : g.zCoord;
    const d0 = xOff * d3 * xsc, d1 = yOff * d3 * ysc, d2 = zOff * d3 * zsc;
    let kk = Math.floor(d0), ll = Math.floor(d2);
    let r0 = d0 - kk, r2 = d2 - ll;
    kk = kk % 16777216; ll = ll % 16777216;
    r0 = r0 + kk; r2 = r2 + ll;
    impPopulate3d(perm, xc, yc, zc, out, r0, d1, r2,
      xs, ys, zs, xsc * d3, ysc * d3, zsc * d3, d3);
    d3 /= 2.0;
  }
  return 0;
}

function impOctaves2d(gens, out, xOff, zOff, xs, zs, xsc, zsc) {
  out.fill(0);
  let d3 = 1.0;
  for (let jj = 0; jj < gens.length; ++jj) {
    const g = gens[jj];
    const perm = g.perm || g.permutations;
    const xc = g.xc !== undefined ? g.xc : g.xCoord;
    const yc = g.yc !== undefined ? g.yc : g.yCoord;
    const zc = g.zc !== undefined ? g.zc : g.zCoord;
    const d0 = xOff * d3 * xsc, d2 = zOff * d3 * zsc;
    let kk = Math.floor(d0), ll = Math.floor(d2);
    let r0 = d0 - kk, r2 = d2 - ll;
    kk = kk % 16777216; ll = ll % 16777216;
    r0 = r0 + kk; r2 = r2 + ll;
    impPopulate2d(perm, xc, yc, zc, out, r0, r2,
      xs, zs, xsc * d3, zsc * d3, d3);
    d3 /= 2.0;
  }
  return 0;
}

// Replicates NoiseGeneratorPerlin.region exactly.
function sxPerlinRegion(simps, out, x, z, xs, zs, xsc, zsc, exp) {
  out.fill(0);
  let d0 = 1.0, d1 = 1.0;
  for (let j = 0; j < simps.length; ++j) {
    const s = simps[j];
    sxAddgrid(s.perm, s.xo, s.yo, out, x, z,
      xs, zs, xsc * d0 * d1, zsc * d0 * d1, 0.55 / d1);
    d0 *= exp;
    d1 *= 0.5;
  }
  return 0;
}

// LSB-first SimpleBitStorage unpack — MUST match mcrs.rs `palette_unpack`
// (entry i in long floor(i/per) at bit (i%per)*bpe, per = floor(64/bpe)).
function paletteUnpack(longs /* BigUint64Array|number[] */, bpe, count) {
  const get = (i) => BigInt.asUintN(64, BigInt(longs[i]));
  const out = new Uint32Array(count);
  if (bpe === 0 || bpe > 32) throw new Error("bad bpe " + bpe);
  const mask = bpe === 32 ? 0xffffffffn : (1n << BigInt(bpe)) - 1n;
  const per = Math.floor(64 / bpe);
  for (let i = 0; i < count; i++) {
    const a = get(Math.floor(i / per));
    out[i] = Number((a >> BigInt((i % per) * bpe)) & mask);
  }
  return out;
}

// Fused twin of chunk-modern.js `unpackFused` (pairs + inline palette map).
// MUST match mcrs.rs `palette_unpack_fused` (RangeError on bad bpe).
function paletteUnpackFused(pairs, bpe, count, palette) {
  if (bpe <= 0 || bpe > 32) throw new RangeError("bad bpe " + bpe);
  const out = new Uint16Array(count);
  const per = Math.floor(64 / bpe);
  const mask = bpe === 32 ? 0xffffffff : (1 << bpe) - 1;
  for (let i = 0; i < count; i++) {
    const L = (i / per) | 0, o = (i % per) * bpe;
    const h = pairs[2 * L], l = pairs[2 * L + 1];
    let v;
    if (o + bpe <= 32) v = (l >>> o) & mask;
    else if (o >= 32) v = (h >>> (o - 32)) & mask;
    else {
      const take = 32 - o, need = bpe - take;
      v = (((h & ((1 << need) - 1)) * Math.pow(2, take) + (l >>> o)) >>> 0) & mask;
    }
    out[i] = palette ? (palette[v] ?? 0) : v;
  }
  return out;
}

// Strict twin of `palette_map_checked`: throws on OOB like the wasm wrapper.
function paletteMapChecked(pairs, bpe, count, palette) {
  if (bpe <= 0 || bpe > 32 || !palette || !palette.length) throw new RangeError("bad palette_map_checked args");
  const raw = paletteUnpackFused(pairs, bpe, count, null);
  const out = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    if (raw[i] >= palette.length) throw new Error("palette index out of range");
    out[i] = palette[raw[i]];
  }
  return out;
}

function countNonzeroU16(a) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i] !== 0) n++;
  return n;
}

// ---- chunk lighting twin (flat buffers; MUST match mcrs.rs lights_compute
// op-for-op: nibble RMW, qt<2^20 gate on sky pushes, unchecked block seeds)
const LIGHT_QN = 1 << 20;
const LIGHT_Q_TWIN = new Int32Array(LIGHT_QN);
const LIGHT_DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
function lightsCompute(secsFlat, opq, emi, flt) {
  const sky = new Uint8Array(32768), blk = new Uint8Array(32768);
  const Q = LIGHT_Q_TWIN;
  let qh = 0, qt = 0;
  const getN = (buf, x, y, z) => {
    const i = ((y & 15) << 8) | (z << 4) | x;
    return (buf[((y >> 4) * 2048) + (i >> 1)] >> ((i & 1) << 2)) & 15;
  };
  const setN = (buf, x, y, z, v) => {
    const i = ((y & 15) << 8) | (z << 4) | x, j = ((y >> 4) * 2048) + (i >> 1);
    if (i & 1) buf[j] = (buf[j] & 0x0f) | (v << 4); else buf[j] = (buf[j] & 0xf0) | v;
  };
  // 1. top-down sky seed (NOTE the vanilla seed-write quirk: odd-i writes
  // stomp the whole byte to 0xf0, wiping the even-x sibling's low nibble —
  // replicated exactly, RMW diverges)
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    for (let y = 255; y >= 0; y--) {
      const id = secsFlat[(y << 8) | (z << 4) | x] >> 4;
      if (opq[id]) break;
      const i = ((y & 15) << 8) | (z << 4) | x, j = ((y >> 4) * 2048) + (i >> 1);
      if (i & 1) sky[j] = 0xf0; else sky[j] = (sky[j] & 0xf0) | 0x0f;
      if (qt < LIGHT_QN) Q[qt++] = (y << 12) | (z << 8) | x | (15 << 20);
    }
  }
  // 2. BFS sky
  while (qh < qt) {
    const e = Q[qh++];
    const l = e >>> 20;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 8) & 15, y = (e >> 12) & 255;
    for (let d = 0; d < 6; d++) {
      const nx = x + LIGHT_DIRS[d][0], ny = y + LIGHT_DIRS[d][1], nz = z + LIGHT_DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255) continue;
      const id = secsFlat[(ny << 8) | (nz << 4) | nx] >> 4;
      if (opq[id]) continue;
      const fl = flt[id];
      const nl = l - 1 - (fl >= 3 ? 2 : fl >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      if (getN(sky, nx, ny, nz) >= nl) continue;
      setN(sky, nx, ny, nz, nl);
      if (qt < LIGHT_QN) Q[qt++] = (ny << 12) | (nz << 8) | nx | (nl << 20);
    }
  }
  // 3. block light seed + BFS
  qh = 0; qt = 0;
  for (let s = 0; s < 16; s++) {
    for (let i = 0; i < 4096; i++) {
      const li = emi[secsFlat[s * 4096 + i] >> 4];
      if (li > 0) {
        const y = (s << 4) | (i >> 8), z = (i >> 4) & 15, x = i & 15;
        setN(blk, x, y, z, li);
        Q[qt++] = (y << 12) | (z << 8) | x | (li << 20);
      }
    }
  }
  while (qh < qt) {
    const e = Q[qh++];
    const l = e >>> 20;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 8) & 15, y = (e >> 12) & 255;
    for (let d = 0; d < 6; d++) {
      const nx = x + LIGHT_DIRS[d][0], ny = y + LIGHT_DIRS[d][1], nz = z + LIGHT_DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255) continue;
      const id = secsFlat[(ny << 8) | (nz << 4) | nx] >> 4;
      if (opq[id]) continue;
      const nl = l - 1 - (flt[id] >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      if (getN(blk, nx, ny, nz) >= nl) continue;
      setN(blk, nx, ny, nz, nl);
      if (qt < LIGHT_QN) Q[qt++] = (ny << 12) | (nz << 8) | nx | (nl << 20);
    }
  }
  return { sky, blk };
}

// JS twin of d263_fuzz: BiomeManager.getFiddledDistance over BigInt. Same
// answers; the wasm path exists because this is ~100 BigInt ops per call.
export function d263FuzzJs(slo, shi, x, y, z) {
  const seed = BigInt.asIntN(64, (BigInt(shi >>> 0) << 32n) | BigInt(slo >>> 0));
  const lcg = (r, c) => BigInt.asIntN(64,
    r * (r * 6364136223846793005n + 1442695040888963407n) + (typeof c === 'bigint' ? c : BigInt(c | 0)));
  const fiddle = (r) => {
    const m = ((r >> 24n) % 1024n + 1024n) % 1024n;
    return (Number(m) / 1024 - 0.5) * 0.9;
  };
  const px = (x - 2) >> 2, py = (y - 2) >> 2, pz = (z - 2) >> 2;
  const fx = ((x - 2) & 3) / 4, fy = ((y - 2) & 3) / 4, fz = ((z - 2) & 3) / 4;
  let best = Infinity, bestI = 0;
  for (let i = 0; i < 8; i++) {
    const xEven = (i & 4) === 0, yEven = (i & 2) === 0, zEven = (i & 1) === 0;
    const xr = xEven ? px : px + 1, yr = yEven ? py : py + 1, zr = zEven ? pz : pz + 1;
    const dx = xEven ? fx : fx - 1, dy = yEven ? fy : fy - 1, dz = zEven ? fz : fz - 1;
    let r = seed;
    r = lcg(r, xr); r = lcg(r, yr); r = lcg(r, zr);
    r = lcg(r, xr); r = lcg(r, yr); r = lcg(r, zr);
    const gx = fiddle(r);
    r = lcg(r, seed); const gy = fiddle(r);
    r = lcg(r, seed); const gz = fiddle(r);
    const ax = dz + gz, ay = dy + gy, ax2 = dx + gx;
    const d = ax * ax + ay * ay + ax2 * ax2;
    if (d < best) { best = d; bestI = i; }
  }
  return bestI;
}

export const mcrsJs = {
  impl: "js", javaScramble, javaNext,
  entity: null,
  d263Fuzz: d263FuzzJs,
  varintEncodeU32, varintDecodeU32, varintSizeU32,
  varlongEncodeU64, varlongDecodeU64, varlongSizeI64,
  javaNextBounded, javaNextFloat, javaNextDouble, javaNextLong, javaChunkState,
  seedStep, seedFirstInt, seedFirstIsZero, seedChunk, seedChunkBit24,
  seedLayerSalt, seedStartSalt, seedStartSeed,
  seedChunkFirstInt, seedChunkFirstIsZero, zoomStep, hash32,
  noiseInit, nzPermFill,
  sxSingle, sxAddgrid, sxPerlinRegion,
  impPopulate2d, impPopulate3d, impOctaves2d, impOctaves3d, nzSimplex2, nzValue3,
  paletteUnpack, paletteUnpackFused, paletteMapChecked, countNonzeroU16, lightsCompute,
  lightsComputeFlat(secsFlat, opq, emi, flt) {
    const r = lightsCompute(secsFlat, opq, emi, flt);
    return { skyFlat: r.sky, blkFlat: r.blk };
  },
};

const MEM_PAGES_EXPECT = 96;
const IN_PTR = 65536, OUT_PTR = 262144;

function wrapWasm(exports, mem) {
  // rustc emits its own memory (instance.exports.memory); scratch I/O uses
  // fixed high offsets, clear of data segments and the top-growing stack
  // (our exports are leaf functions, tiny frames). Tables live at [0,512).
  const u8 = () => new Uint8Array(mem.buffer);
  const u32at = (o) => new Uint32Array(mem.buffer, o, 1)[0];
  const u64at = (o) => new BigUint64Array(mem.buffer, o, 1)[0];
  const f64at = (o) => new Float64Array(mem.buffer, o, 1)[0];
  const check = (ptr, len) => {
    if (ptr + len > mem.buffer.byteLength) throw new Error("wasm scratch overflow");
  };
  const copyInU8 = (a, ptr) => { check(ptr, a.length); u8().set(a, ptr); };
  const copyInU32 = (a, ptr) => { check(ptr, a.length * 4); new Uint32Array(mem.buffer, ptr, a.length).set(a); };
  const copyInF64 = (a, ptr) => { check(ptr, a.length * 8); new Float64Array(mem.buffer, ptr, a.length).set(a); };
  return {
    impl: "wasm",
    varintEncodeU32(value) {
      const n = exports.varint_encode_u32(value >>> 0, 32768);
      return u8().slice(32768, 32768 + n);
    },
    varintDecodeU32(bytes, offset = 0) {
      const n = Math.min(5, bytes.length - offset);
      u8().set(bytes.slice(offset, offset + n), 32768 + 8);
      const m = exports.varint_decode_u32(32768 + 8, n, 32768);
      if (m < 0) return { error: "truncated" };
      return { value: u32at(32768) | 0, bytes: m };
    },
    varintSizeU32: (v) => exports.varint_size_u32(v >>> 0),
    varlongEncodeU64(value) {
      const n = exports.varlong_encode_u64(BigInt(value), 32768);
      return u8().slice(32768, 32768 + n);
    },
    varlongDecodeU64(bytes, offset = 0) {
      const n = Math.min(10, bytes.length - offset);
      u8().set(bytes.slice(offset, offset + n), 32768 + 16);
      const m = exports.varlong_decode_u64(32768 + 16, n, 32768);
      if (m < 0) return { error: "truncated" };
      return { value: BigInt.asIntN(64, u64at(32768)), bytes: m };
    },
    varlongSizeI64: (v) => exports.varlong_size_i64(BigInt(v)),
    javaScramble: (s) => exports.java_scramble(BigInt(s)),
    javaNext: (st, bits) => {
      const v = exports.java_next(BigInt(st), bits, 32768);
      return { state: u64at(32768), value: v };
    },
    javaNextBounded: (st, bound) => {
      const v = exports.java_next_bounded(BigInt(st), bound >>> 0, 32768);
      if (v < 0) return { error: "bound" };
      return { state: u64at(32768), value: v };
    },
    javaNextFloat: (st) => {
      const v = exports.java_next_float(BigInt(st), 32768);
      return { state: u64at(32768), value: v };
    },
    javaNextDouble: (st) => {
      const v = exports.java_next_double(BigInt(st), 32768);
      return { state: u64at(32768), value: v };
    },
    javaNextLong: (st) => {
      const raw = exports.java_next_long(BigInt(st), 32768);
      return { state: u64at(32768), value: BigInt.asUintN(64, raw) };
    },
    javaChunkState: (seed, cx, cz) => exports.java_chunk_state(BigInt(seed), cx | 0, cz | 0),
    seedStep: (s, salt) => BigInt.asUintN(64, exports.seed_step(BigInt(s), BigInt(salt))),
    seedFirstInt: (s, m) => exports.seed_first_int(BigInt(s), m >>> 0),
    seedFirstIsZero: (s, m) => exports.seed_first_is_zero(BigInt(s), m >>> 0),
    seedChunk: (ss, x, z) => BigInt.asUintN(64, exports.seed_chunk(BigInt(ss), x | 0, z | 0)),
    seedChunkBit24: (ss, x, z) => exports.seed_chunk_bit24(BigInt(ss), x | 0, z | 0),
    seedLayerSalt: (b) => BigInt.asUintN(64, exports.seed_layer_salt(BigInt(b))),
    seedStartSalt: (w, ls) => BigInt.asUintN(64, exports.seed_start_salt(BigInt(w), BigInt(ls))),
    seedStartSeed: (w, ls) => BigInt.asUintN(64, exports.seed_start_seed(BigInt(w), BigInt(ls))),
    seedChunkFirstInt: (ss, x, z, m) => exports.seed_chunk_first_int(BigInt(ss), x | 0, z | 0, m >>> 0),
    seedChunkFirstIsZero: (ss, x, z, m) => exports.seed_chunk_first_is_zero(BigInt(ss), x | 0, z | 0, m >>> 0),
    zoomStep: (cs) => exports.zoom_step(cs >>> 0) >>> 0,
    hash32: (x) => exports.hash32(x >>> 0) >>> 0,
    noiseInit(seed) {
      const rc = exports.noise_init(BigInt(seed), IN_PTR, IN_PTR + 512);
      if (rc !== 0) throw new Error("wasm noise_init failed");
      return {
        perm: u8().slice(IN_PTR, IN_PTR + 512),
        off: new Float64Array(mem.buffer.slice(IN_PTR + 512, IN_PTR + 512 + 24)),
      };
    },
    nzPermFill(seed) {
      const rc = exports.nz_perm_fill(BigInt(seed), IN_PTR);
      if (rc !== 0) throw new Error("wasm nz_perm_fill failed");
      return u8().slice(IN_PTR, IN_PTR + 512);
    },
    sxSingle(perm, xin, zin) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      return exports.sx_single(IN_PTR, xin, zin);
    },
    sxAddgrid(perm, xo, yo, a, xOff, zOff, xSize, zSize, xScale, zScale, amp) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      copyInF64(a, OUT_PTR);
      const rc = exports.sx_addgrid(IN_PTR, xo, yo, OUT_PTR, xOff, zOff, xSize, zSize, xScale, zScale, amp);
      if (rc !== 0) throw new Error("wasm sx_addgrid failed");
      a.set(new Float64Array(mem.buffer, OUT_PTR, a.length));
      return 0;
    },
    impPopulate2d(perm, xc, yc, zc, a, xOff, zOff, xSize, zSize, xScale, zScale, nsc) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      copyInF64(a, OUT_PTR);
      const rc = exports.imp_populate2d(IN_PTR, xc, yc, zc, OUT_PTR, xOff, zOff, xSize, zSize, xScale, zScale, nsc);
      if (rc !== 0) throw new Error("wasm imp_populate2d failed");
      a.set(new Float64Array(mem.buffer, OUT_PTR, a.length));
      return 0;
    },
    impPopulate3d(perm, xc, yc, zc, a, xOff, yOff, zOff, xSize, ySize, zSize, xScale, yScale, zScale, nsc) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      copyInF64(a, OUT_PTR);
      const rc = exports.imp_populate3d(IN_PTR, xc, yc, zc, OUT_PTR, xOff, yOff, zOff, xSize, ySize, zSize, xScale, yScale, zScale, nsc);
      if (rc !== 0) throw new Error("wasm imp_populate3d failed");
      a.set(new Float64Array(mem.buffer, OUT_PTR, a.length));
      return 0;
    },
    // Fused octave drivers: gens = [{perm|permutations, xc|xCoord, ...}].
    // Perms + offsets uploaded once, out copied back once.
    impOctaves3d(gens, out, xOff, yOff, zOff, xSize, ySize, zSize, xScale, yScale, zScale) {
      const n = gens.length;
      const P = IN_PTR, O = (IN_PTR + n * 512 + 7) & ~7;
      check(O, n * 24);
      for (let i = 0; i < n; i++) {
        const g = gens[i];
        const p = g.perm || g.permutations;
        check(P + i * 512, 512);
        u8().set(p.length === 512 ? p : Uint8Array.from(p), P + i * 512);
        const f = new Float64Array(mem.buffer, O + i * 24, 3);
        f[0] = g.xc !== undefined ? g.xc : g.xCoord;
        f[1] = g.yc !== undefined ? g.yc : g.yCoord;
        f[2] = g.zc !== undefined ? g.zc : g.zCoord;
      }
      const rc = exports.imp_octaves3d(P, O, n, OUT_PTR, xOff, yOff, zOff,
        xSize, ySize, zSize, xScale, yScale, zScale);
      if (rc !== 0) throw new Error("wasm imp_octaves3d failed");
      out.set(new Float64Array(mem.buffer, OUT_PTR, out.length));
      return 0;
    },
    impOctaves2d(gens, out, xOff, zOff, xSize, zSize, xScale, zScale) {
      const n = gens.length;
      const P = IN_PTR, O = (IN_PTR + n * 512 + 7) & ~7;
      check(O, n * 24);
      for (let i = 0; i < n; i++) {
        const g = gens[i];
        const p = g.perm || g.permutations;
        check(P + i * 512, 512);
        u8().set(p.length === 512 ? p : Uint8Array.from(p), P + i * 512);
        const f = new Float64Array(mem.buffer, O + i * 24, 3);
        f[0] = g.xc !== undefined ? g.xc : g.xCoord;
        f[1] = g.yc !== undefined ? g.yc : g.yCoord;
        f[2] = g.zc !== undefined ? g.zc : g.zCoord;
      }
      const rc = exports.imp_octaves2d(P, O, n, OUT_PTR, xOff, zOff,
        xSize, zSize, xScale, zScale);
      if (rc !== 0) throw new Error("wasm imp_octaves2d failed");
      out.set(new Float64Array(mem.buffer, OUT_PTR, out.length));
      return 0;
    },
    sxPerlinRegion(simps, out, x, z, xSize, zSize, xScale, zScale, exp) {
      const n = simps.length;
      const P = IN_PTR, XO = (IN_PTR + n * 512 + 7) & ~7, YO = XO + n * 8;
      check(YO, n * 8);
      for (let i = 0; i < n; i++) {
        const s = simps[i];
        check(P + i * 512, 512);
        u8().set(s.perm.length === 512 ? s.perm : Uint8Array.from(s.perm), P + i * 512);
        new Float64Array(mem.buffer, XO + i * 8, 1)[0] = s.xo;
        new Float64Array(mem.buffer, YO + i * 8, 1)[0] = s.yo;
      }
      const rc = exports.sx_perlin_region(P, XO, YO, n, OUT_PTR, x, z,
        xSize, zSize, xScale, zScale, exp);
      if (rc !== 0) throw new Error("wasm sx_perlin_region failed");
      out.set(new Float64Array(mem.buffer, OUT_PTR, out.length));
      return 0;
    },
    nzSimplex2(perm, xin, zin) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      return exports.nz_simplex2(IN_PTR, xin, zin);
    },
    nzValue3(perm, x, y, z) {
      copyInU8(perm.length === 512 ? perm : Uint8Array.from(perm), IN_PTR);
      return exports.nz_value3(IN_PTR, x, y, z);
    },
    paletteUnpack(longs, bpe, count) {
      const L = 32768 + 64, O = 32768 + 8192;
      new BigUint64Array(mem.buffer, L, longs.length)
        .set(longs.map((x) => BigInt.asUintN(64, BigInt(x))));
      const rc = exports.palette_unpack(L, longs.length, bpe, count, O);
      if (rc !== 0) throw new Error("wasm palette_unpack failed");
      return new Uint32Array(mem.buffer.slice(O, O + count * 4));
    },
    paletteUnpackFused(pairs, bpe, count, palette) {
      if (bpe <= 0 || bpe > 32) throw new RangeError("bad bpe " + bpe);
      const nlongs = Math.ceil(count / Math.floor(64 / bpe));
      const L = 32768 + 64, P = L + pairs.length * 4, O = 32768 + 8192;
      new Uint32Array(mem.buffer, L, pairs.length).set(pairs);
      let palLen = 0;
      if (palette) {
        const p = Uint32Array.from(palette, (x) => (x | 0) >>> 0);
        new Uint32Array(mem.buffer, P, p.length).set(p);
        palLen = p.length;
        if (P + p.length * 4 > O) throw new Error("wasm fused scratch overflow");
      }
      const rc = exports.palette_unpack_fused(L, nlongs, bpe, palette ? P : 0, palLen, count, O);
      if (rc !== 0) throw new RangeError("wasm palette_unpack_fused failed");
      return new Uint16Array(mem.buffer.slice(O, O + count * 2));
    },
    paletteMapChecked(pairs, bpe, count, palette) {
      if (bpe <= 0 || bpe > 32 || !palette || !palette.length) throw new RangeError("bad palette_map_checked args");
      const nlongs = Math.ceil(count / Math.floor(64 / bpe));
      const L = IN_PTR, P = L + pairs.length * 4, O = OUT_PTR;
      copyInU32(pairs, L);
      const p = Uint32Array.from(palette, (x) => (x | 0) >>> 0);
      check(P, p.length * 4 + count * 2);
      new Uint32Array(mem.buffer, P, p.length).set(p);
      const rc = exports.palette_map_checked(L, nlongs, bpe, P, p.length, count, O);
      if (rc === -2) throw new Error("palette index out of range");
      if (rc !== 0) throw new Error("wasm palette_map_checked failed");
      return new Uint16Array(mem.buffer.slice(O, O + count * 2));
    },
    countNonzeroU16(a) {
      check(IN_PTR, a.length * 2);
      new Uint16Array(mem.buffer, IN_PTR, a.length).set(a);
      return exports.count_nonzero_u16(IN_PTR, a.length);
    },
    // Flat-buffer flood fill (chunkio.js fast path). Layout mirrors the WAT
    // lights region: secs 128K @1M, tables 4K each, sky/blk 32K, queue 4M.
    // lightsComputeFlat returns VIEWS into wasm memory (no copy) — valid
    // until the next wasm call; serialize from them immediately.
    lightsComputeFlat(secsFlat, opq, emi, flt) {
      const L_SECS = 1048576, L_OPQ = 1179648, L_EMI = 1183744, L_FLT = 1187840;
      const L_SKY = 1191936, L_BLK = 1224704, L_QUEUE = 1257472;
      check(L_QUEUE, (1 << 20) * 4);
      const mv = new Uint8Array(mem.buffer);
      new Uint16Array(mem.buffer, L_SECS, 65536).set(secsFlat);
      mv.set(opq, L_OPQ); mv.set(emi, L_EMI); mv.set(flt, L_FLT);
      const rc = exports.lights_compute(L_SECS, L_OPQ, L_EMI, L_FLT, L_SKY, L_BLK, L_QUEUE);
      if (rc !== 0) throw new Error("wasm lights_compute failed");
      return { skyFlat: new Uint8Array(mem.buffer, L_SKY, 32768), blkFlat: new Uint8Array(mem.buffer, L_BLK, 32768) };
    },
    lightsCompute(secsFlat, opq, emi, flt) {
      const r = this.lightsComputeFlat(secsFlat, opq, emi, flt);
      return { sky: r.skyFlat.slice(), blk: r.blkFlat.slice() };
    },
    // 1.8 chunk light via the shared Rust light_compute (24-section y -64..319
    // layout, per-16-bit-state filter/emit tables). Returns nibble views for
    // the 16 sections y 0..255 (same skyFlat/blkFlat shape as lightsComputeFlat).
    lightsEngineFlat(secsFlat, fltState, emiState) {
      if (typeof exports.light_compute !== 'function') throw new Error('light_compute missing');
      const B = 1048576;
      const P_ST = B, P_FL = B + 196608, P_EMI = P_FL + 65536;
      const P_SKY = P_EMI + 65536, P_BLK = P_SKY + 98304, P_Q = P_BLK + 98304;
      const P_SKYO = P_Q + (1 << 22), P_BLKO = P_SKYO + 32768;
      check(P_Q, 1 << 22);
      if (P_BLKO + 32768 > mem.buffer.byteLength) throw new Error('light scratch out of memory');
      const st = new Uint16Array(mem.buffer, P_ST, 24 * 4096);
      if (!this._leInit) {
        st.fill(0);
        new Uint8Array(mem.buffer, P_SKYO, 65536).fill(0);
        this._leInit = true;
      }
      st.set(secsFlat, 4 * 4096);
      new Uint8Array(mem.buffer, P_FL, 65536).set(fltState);
      new Uint8Array(mem.buffer, P_EMI, 65536).set(emiState);
      const rc = exports.light_compute(P_ST, P_FL, P_EMI, P_SKY, P_BLK, P_Q);
      if (rc !== 0) throw new Error('wasm light_compute failed');
      const sky = new Uint8Array(mem.buffer, P_SKY, 98304);
      const blk = new Uint8Array(mem.buffer, P_BLK, 98304);
      const so = new Uint8Array(mem.buffer, P_SKYO, 32768);
      const bo = new Uint8Array(mem.buffer, P_BLKO, 32768);
      for (let s = 0; s < 16; s++) {
        const sb = (s + 4) * 4096, db = s * 2048;
        for (let j = 0; j < 2048; j++) {
          so[db + j] = (sky[sb + j * 2] & 15) | ((sky[sb + j * 2 + 1] & 15) << 4);
          bo[db + j] = (blk[sb + j * 2] & 15) | ((blk[sb + j * 2 + 1] & 15) << 4);
        }
      }
      return { skyFlat: so, blkFlat: bo };
    },
    // 24-section y -64..319 chunk light for legacy 16-bit cell sections.
    // Tables are dense 65536-entry arrays indexed by the state id (opaque,
    // emission, raw filter). Result nibble planes are views into wasm memory
    // (24 * 2048 bytes) valid until the next wasm call, same as lightsComputeFlat.
    // Bit-identical to the JS BFS fallback in chunkio.js.
    lightsCompute24(secsFlat, opqState, emiState, fltState) {
      if (typeof exports.lights_compute24 !== 'function') throw new Error('lights_compute24 missing');
      const B = 16 * 1024 * 1024;
      const P_ST = B;
      const P_OPQ = P_ST + 24 * 4096 * 2;
      const P_EMI = P_OPQ + 65536;
      const P_FLT = P_EMI + 65536;
      const P_SKY = P_FLT + 65536;
      const P_BLK = P_SKY + 24 * 2048;
      const P_Q = (P_BLK + 24 * 2048 + 3) & ~3;
      const Q_BYTES = (1 << 21) * 4;
      check(P_Q, Q_BYTES);
      new Uint16Array(mem.buffer, P_ST, 24 * 4096).set(secsFlat);
      new Uint8Array(mem.buffer, P_OPQ, 65536).set(opqState);
      new Uint8Array(mem.buffer, P_EMI, 65536).set(emiState);
      new Uint8Array(mem.buffer, P_FLT, 65536).set(fltState);
      const rc = exports.lights_compute24(P_ST, P_OPQ, P_EMI, P_FLT, P_SKY, P_BLK, P_Q);
      if (rc !== 0) throw new Error('wasm lights_compute24 failed');
      return {
        skyFlat: new Uint8Array(mem.buffer, P_SKY, 24 * 2048),
        blkFlat: new Uint8Array(mem.buffer, P_BLK, 24 * 2048),
      };
    },
    // 26.3 density pipeline. The caller writes its tables into wasm memory
    // through mcrsMemory(), points d263_setup at them, then calls d263_chunk
    // once per chunk volume.
    mcrsMemory: () => mem,
    d263Version: () => exports.d263_version(),
    d263Setup: (ops, tbl, stack, layer, grid, val, stamp, grad, dbl) =>
      exports.d263_setup(ops, tbl, stack, layer, grid, val, stamp, grad, dbl),
    d263Chunk: (root, cx, cz, minY, height, out, ngrid) =>
      exports.d263_chunk(root, cx, cz, minY, height, out, ngrid),
    d263Grid: (roots, nroots, gx, gy, gz, ox, oy, oz, sx, sy, sz, out) =>
      exports.d263_grid(roots, nroots, gx, gy, gz, ox, oy, oz, sx, sy, sz, out),
    d263Biome: (bounds, off, n, cells, ncells, out) =>
      exports.d263_biome(bounds, off, n, cells, ncells, out),
    d263Fuzz: (slo, shi, x, y, z) => exports.d263_fuzz(slo, shi, x, y, z),
    // 26.3 Beardifier state for the density pipeline (op 33).
    d263BeardifierSet: typeof exports.d263_beardifier_set === "function"
      ? (rigidPtr, rigidCount, junctionPtr, junctionCount) =>
          exports.d263_beardifier_set(rigidPtr, rigidCount, junctionPtr, junctionCount)
      : () => -1,
    d263BeardifierRigidBuf: typeof exports.d263_beardifier_rigid_buf === "function"
      ? () => exports.d263_beardifier_rigid_buf() : () => 0,
    d263BeardifierJunctionBuf: typeof exports.d263_beardifier_junction_buf === "function"
      ? () => exports.d263_beardifier_junction_buf() : () => 0,
    d263BeardifierKernelBuf: typeof exports.d263_beardifier_kernel_buf === "function"
      ? () => exports.d263_beardifier_kernel_buf() : () => 0,
    d263BeardifierKernelReady: typeof exports.d263_beardifier_kernel_ready === "function"
      ? () => exports.d263_beardifier_kernel_ready() : () => -1,
    // 26.3 terrain stage (Rust core only; null on the WAT fallback so the
    // generator keeps its JS path).
    terrain26: typeof exports.terrain26_chunk === "function" ? {
      version: () => exports.terrain26_version(),
      setup: (bin, len, roots, nroots, seeds, sint, bounds, off, minY, height, sea, grids,
        dens, outBlocks, outBiomes) => exports.terrain26_setup(bin, len, roots, nroots,
        seeds, sint, bounds, off, minY, height, sea, grids, dens, outBlocks, outBiomes),
      chunk: (slo, shi, cx, cz) => exports.terrain26_chunk(slo, shi, cx, cz),
      saveTables: () => exports.terrain26_save_tables(),
    } : null,
    // 26.3 standalone overworld stages used by the staged terrain bridge.
    aquifer26: typeof exports.aquifer26_fill === "function" ? {
      version: () => exports.aquifer26_version(),
      setup: (bin, len, roots, nroots, seeds, minY, height, sea) =>
        exports.aquifer26_setup(bin, len, roots, nroots, seeds, minY, height, sea),
      reset: (cx, cz) => exports.aquifer26_reset(cx, cz),
      ready: () => exports.aquifer26_ready(),
      surfaceLevel: (x, z) => exports.aquifer26_surface_level(x, z),
      computeSubstance: (x, y, z, density) =>
        exports.aquifer26_compute_substance(x, y, z, density),
      fill: (cx, cz, densityPtr, outPtr) => exports.aquifer26_fill(cx, cz, densityPtr, outPtr),
    } : null,
    carver26: typeof exports.carver26_chunk === "function" ? {
      version: () => exports.carver26_version(),
      setup: (bin, len, sint, minY, height) =>
        exports.carver26_setup(bin, len, sint, minY, height),
      chunk: (slo, shi, cx, cz) => exports.carver26_chunk(slo, shi, cx, cz),
      maskPtr: () => exports.carver26_mask_ptr(),
      maskSize: () => exports.carver26_mask_size(),
    } : null,
    surface26: typeof exports.surface26_apply === "function" ? {
      version: () => exports.surface26_version(),
      setup: (bin, len, roots, nroots, seeds, minY, height, sea) =>
        exports.surface26_setup(bin, len, roots, nroots, seeds, minY, height, sea),
      apply: (cx, cz, blocks, biomes) => exports.surface26_apply(cx, cz, blocks, biomes),
      topMaterial: (x, y, z, underFluid, cx, cz, blocks, biomes) =>
        exports.surface26_top_material(x, y, z, underFluid, cx, cz, blocks, biomes),
    } : null,
    // 26.3 decoration stage (ore + vegetal features). Same fallback rule: null
    // on the WAT core, so the JS feature path stays in charge.
    features26: typeof exports.features26_chunk === "function" ? {
      version: () => exports.features26_version(),
      setup: (bin, len, blocks, biomes, dirty, zlo, zhi, minY, height, sea, biomeNames, sinPtr) =>
        exports.features26_setup(bin, len, blocks, biomes, dirty, zlo, zhi, minY, height, sea, biomeNames, sinPtr),
      setSeed: (slo, shi) => exports.features26_set_seed(slo, shi),
      begin: () => exports.features26_begin(),
      syncIn: (ci) => exports.features26_sync_in(ci),
      chunk: (slo, shi, cx, cz, placed, ox, oy, oz) =>
        exports.features26_chunk(slo, shi, cx, cz, placed, ox, oy, oz),
      dirty: () => exports.features26_dirty(),
      clearDirty: () => exports.features26_clear_dirty(),
      slot: (ci, mode) => exports.features26_slot(ci, mode),
      missMask: () => exports.features26_miss_mask(),
      writes: () => exports.features26_writes(),
      sinPtr: () => exports.features26_sin_ptr(),
      hmOkPtr: () => exports.features26_hm_ok_ptr(),
      hmValsPtr: () => exports.features26_hm_vals_ptr(),
      setOrigin: (cx, cz) => exports.features26_set_origin(cx, cz),
      recordCount: typeof exports.features26_record_count === "function"
        ? () => exports.features26_record_count() : () => 0,
      recordsPtr: typeof exports.features26_records_ptr === "function"
        ? () => exports.features26_records_ptr() : () => 0,
    } : null,
    // 26.3 structure placement and terrain fit. Null on the WAT core.
    structures26: typeof exports.structures26_chunk === "function" ? {
      setup: (ptr, len, slo, shi, minY, height, sea) =>
        exports.structures26_setup(ptr, len, slo, shi, minY, height, sea),
      reset: (ctx) => exports.structures26_reset(ctx),
      chunk: (ctx, cx, cz, slo, shi) => exports.structures26_chunk(ctx, cx, cz, slo, shi),
      reqCx: () => exports.structures26_req_cx(),
      reqCz: () => exports.structures26_req_cz(),
      reqMode: () => exports.structures26_req_mode(),
      scratchPtr: () => exports.structures26_scratch_ptr(),
      heightFill: () => exports.structures26_height_fill(),
      startIndex: (ctx, all, cx, cz) => exports.structures26_start_index(ctx, all, cx, cz),
      serPtr: () => exports.structures26_ser_ptr(),
      startFields: (ctx, idx) => exports.structures26_start_fields(ctx, idx),
      pieceFields: (ctx, idx) => exports.structures26_piece_fields(ctx, idx),
      shapeCount: (ctx) => exports.structures26_shape_count(ctx),
      shapePtr: (ctx) => exports.structures26_shape_ptr(ctx),
      clearShapes: (ctx) => exports.structures26_clear_shapes(ctx),
    } : null,
    // 26.3 modern structures (structures2_*): stronghold, ancient city,
    // mansion, trail ruins, nether fortress/bastion/fossil, end city.
    structures2: typeof exports.structures2_setup === "function" ? {
      setup: (ptr, len, slo, shi, dim) =>
        exports.structures2_setup(ptr, len, slo, shi, dim),
      reset: (ctx) => exports.structures2_reset(ctx),
      chunk: (ctx, cx, cz) => exports.structures2_chunk(ctx, cx, cz),
      reqKind: () => exports.structures2_req_kind(),
      reqCx: () => exports.structures2_req_cx(),
      reqCz: () => exports.structures2_req_cz(),
      reqA: () => exports.structures2_req_a(),
      scratchPtr: () => exports.structures2_scratch_ptr(),
      provide: () => exports.structures2_provide(),
      startCount: (ctx, cx, cz) => exports.structures2_start_count(ctx, cx, cz),
      ringPositions: (ctx, outPtr) => exports.structures2_ring_positions(ctx, outPtr),
      startFields: (ctx, cx, cz, si) => exports.structures2_start_fields(ctx, cx, cz, si),
      pieceFields: (ctx, cx, cz, si, pi) => exports.structures2_piece_fields(ctx, cx, cz, si, pi),
      countStart: (ctx, cx, cz, si) => exports.structures2_count_start(ctx, cx, cz, si),
      serPtr: () => exports.structures2_ser_ptr(),
      outPtr: (ctx) => exports.structures2_out_ptr(ctx),
      blockCount: (ctx) => exports.structures2_block_count(ctx),
      typeName: (i) => exports.structures2_type_name(i),
      strPtr: (i) => exports.structures2_str_ptr(i),
      strLen: (i) => exports.structures2_str_len(i),
    } : null,
    // 26.3 nether terrain stage (nether26_*) and nether_cave carver.
    // Null on the WAT core.
    nether26: typeof exports.nether26_chunk === "function" ? {
      version: () => exports.nether26_version(),
      setup: (roots, nroots, seeds, states, minY, height, sea) =>
        exports.nether26_setup(roots, nroots, seeds, states, minY, height, sea),
      chunk: (slo, shi, cx, cz, outBlocks, outBiomes) =>
        exports.nether26_chunk(slo, shi, cx, cz, outBlocks, outBiomes),
      caveChunk: typeof exports.nether_cave26_chunk === "function"
        ? (slo, shi, cx, cz, minY, height, outMask) =>
          exports.nether_cave26_chunk(slo, shi, cx, cz, minY, height, outMask)
        : null,
    } : null,
    // 26.3 end terrain stage (end26_*). Null on the WAT core.
    end26: typeof exports.end26_chunk === "function" ? {
      version: () => exports.end26_version(),
      setup: (slo, shi, baseRoot, endStone, air) =>
        exports.end26_setup(slo, shi, baseRoot, endStone, air),
      chunk: (cx, cz, outBlocks, outBiomes) =>
        exports.end26_chunk(cx, cz, outBlocks, outBiomes),
    } : null,
    // 26.3 block-state conversion. Null on the WAT core.
    convert26: typeof exports.convert26_chunk === "function" ? {
      version: () => exports.convert26_version(),
      setup: (ptr, len, minY, height, yOffset) =>
        exports.convert26_setup(ptr, len, minY, height, yOffset),
      chunk: (blocks, biomes, outSec, outBio) =>
        exports.convert26_chunk(blocks, biomes, outSec, outBio),
    } : null,
    // 26.3 fluid rules. Null on the WAT core.
    fluids26: typeof exports.fluids26_update === "function" ? {
      version: () => exports.fluids26_version(),
      update: (y, states, out) => exports.fluids26_update(y, states, out),
      tickBatch: (grid, gridCap, cells, n, out, outCap) =>
        exports.fluids26_tick_batch(grid, gridCap, cells, n, out, outCap),
    } : null,
    // Scheduled block-tick queues. Null on the WAT core.
    ticks26: typeof exports.ticks26_pop_due === "function" ? {
      version: () => exports.ticks26_version(),
      schedule: (qid, x, y, z, due, payload) =>
        exports.ticks26_schedule(qid, x, y, z, due, payload),
      set: (qid, x, y, z, due, payload) => exports.ticks26_set(qid, x, y, z, due, payload),
      cancel: (qid, x, y, z) => exports.ticks26_cancel(qid, x, y, z),
      has: (qid, x, y, z) => exports.ticks26_has(qid, x, y, z),
      size: (qid) => exports.ticks26_size(qid),
      clear: (qid) => exports.ticks26_clear(qid),
      get: (qid, index, out) => exports.ticks26_get(qid, index, out),
      popDue: (qid, tick, maxScan, out) => exports.ticks26_pop_due(qid, tick, maxScan, out),
      tickBatch: (qid, tick, maxScan, entries, n, out, outCap) =>
        exports.ticks26_tick_batch(qid, tick, maxScan, entries, n, out, outCap),
    } : null,
    // 26.3 redstone logic and piston planning. Null on the WAT core.
    redstone26: typeof exports.redstone26_wire_level === "function" ? {
      version: () => exports.redstone26_version(),
      setup: (opaquePtr, pistonPtr) => exports.redstone26_setup(opaquePtr, pistonPtr),
      strongBlock: (s, a) => exports.redstone26_strong_block(s, a),
      weakBlock: (s, a) => exports.redstone26_weak_block(s, a),
      weakPow: (s, a) => exports.redstone26_weak_pow(s, a),
      powered: (s, a) => exports.redstone26_powered(s, a),
      wireLevel: (s, a) => exports.redstone26_wire_level(s, a),
      torchWant: (s, a) => exports.redstone26_torch_want(s, a),
      repeaterFed: (s, a, m) => exports.redstone26_repeater_fed(s, a, m),
      comparatorFed: (s, a, m, measure, cmdbOk) =>
        exports.redstone26_comparator_fed(s, a, m, measure, cmdbOk),
      observerPower: (s, a) => exports.redstone26_observer_power(s, a),
      railShape: (s, curved) => exports.redstone26_rail_shape(s, curved),
      door: (s, a, id, out) => exports.redstone26_door(s, a, id, out),
      pistonPlan: (grid, nx, ny, nz, ox, oy, oz, px, py, pz, facing, extending, out) =>
        exports.redstone26_piston_plan(grid, nx, ny, nz, ox, oy, oz, px, py, pz, facing, extending, out),
      pistonPullable: (st, x, y, z, facing) =>
        exports.redstone26_piston_pullable(st, x, y, z, facing),
    } : null,
    // 26.3 entity kernels (mobs, items, projectiles). Null on the WAT core.
    entity: typeof exports.entity_mobs_tick === "function" ? {
      mobsTick: (ents, n, world, ox, oy, oz, nx, ny, nz, loaded, nchx, nchz,
        solid, sky, opaque, px, py, pz, phPtr, tickN, difficulty, dim, night,
        raining, rngPtr, evPtr, maxEv, spawnsPtr, maxSpawn, eidPtr, cntPtr) =>
        exports.entity_mobs_tick(ents, n, world, ox, oy, oz, nx, ny, nz, loaded,
          nchx, nchz, solid, sky, opaque, px, py, pz, phPtr, tickN, difficulty,
          dim, night, raining, rngPtr, evPtr, maxEv, spawnsPtr, maxSpawn, eidPtr, cntPtr),
      mobsHurt: (ents, n, row, dmg, fromX, fromZ, kbMul, hasKv, kvX, kvY, kvZ) =>
        exports.entity_mobs_hurt(ents, n, row, dmg, fromX, fromZ, kbMul, hasKv, kvX, kvY, kvZ),
      itemsTick: (items, n, world, ox, oy, oz, nx, ny, nz, opaque, px, py, pz,
        phPtr, gameMode, evPtr, maxEv, cntPtr) =>
        exports.entity_items_tick(items, n, world, ox, oy, oz, nx, ny, nz, opaque,
          px, py, pz, phPtr, gameMode, evPtr, maxEv, cntPtr),
      projectilesTick: (proj, n, world, ox, oy, oz, nx, ny, nz, solid, px, py, pz,
        playerHealth, evPtr, maxEv, cntPtr) =>
        exports.entity_projectiles_tick(proj, n, world, ox, oy, oz, nx, ny, nz,
          solid, px, py, pz, playerHealth, evPtr, maxEv, cntPtr),
      mobStride: () => exports.entity_mob_stride(),
      itemStride: () => exports.entity_item_stride(),
      projStride: () => exports.entity_proj_stride(),
      eventStride: () => exports.entity_event_stride(),
      mobMaxHp: (t) => exports.entity_mob_max_hp(t),
    } : null,
    raw: exports,
  };
}

export const MCRS_VERSION = 4;
export const MCRS_SELFTEST_MASK = 0xfffff;

// Why the core fell back to the JS twin: 'ok', 'no-bytes', 'fetch <status>',
// 'version <n>', 'selftest', 'memory', or the thrown message. The page shows
// it in gen263Log/ready so a silent fallback cannot hide again.
let loadError = 'not-started';
export function mcrsLoadError() { return loadError; }
export function mcrsVersionExpected() { return MCRS_VERSION; }

async function loadMcrsImpl() {
  try {
    let bytes = null;
    // Embedded-wasm path for bundled workers (gen-bundle.js): the build
    // inlines pkg/mcrs_core.wasm as base64 in globalThis.__MCRS_WASM_BYTES__
    // because a blob:/data: worker cannot fetch() a relative URL.
    const emb = globalThis.__MCRS_WASM_BYTES__;
    if (emb instanceof Uint8Array) bytes = emb;
    else if (emb instanceof ArrayBuffer) bytes = emb;
    else if (typeof emb === 'string' && emb.length) {
      const b64 = emb.startsWith('data:') ? emb.slice(emb.indexOf(',') + 1) : emb;
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      bytes = u8;
    }
    // Which core file came up: 'embedded' (inlined by the bundle), the Rust
    // crate build, or the hand-written WAT fallback.
    let coreFile = 'embedded';
    if (!bytes) {
      loadError = 'no-bytes';
      // The Rust core (rustcore/, tools/build-rust.mjs) is the primary build;
      // the WAT core is the fallback, so a broken Rust module never stops a
      // world from loading.
      for (const file of ["mcrs/pkg/mcjs_core.wasm", "mcrs/pkg/mcrs_core.wasm"]) {
        const res = await fetch(file);
        if (!res.ok) { loadError = 'fetch ' + file + ' ' + res.status; continue; }
        const buf = await res.arrayBuffer();
        if (!buf.byteLength) { loadError = 'empty fetch ' + file; continue; }
        bytes = buf;
        coreFile = file;
        break;
      }
      if (!bytes) return mcrsJs;
    }
    const { instance } = await WebAssembly.instantiate(bytes, {});
    if (!instance.exports.memory || typeof instance.exports.mcrs_version !== "function") { loadError = 'bad exports'; return mcrsJs; }
    if (instance.exports.mcrs_version() !== MCRS_VERSION) { loadError = 'version ' + instance.exports.mcrs_version(); return mcrsJs; }
    if (instance.exports.mcrs_selftest() !== MCRS_SELFTEST_MASK) { loadError = 'selftest'; return mcrsJs; }
    if (new Uint8Array(instance.exports.memory.buffer).length < MEM_PAGES_EXPECT * 65536) { loadError = 'memory'; return mcrsJs; }
    loadError = 'ok';
    const api = wrapWasm(instance.exports, instance.exports.memory);
    api.core = coreFile;
    return api;
  } catch (e) {
    loadError = String((e && e.message) || e);
    return mcrsJs;
  }
}

// Awaiting this installs the wasm implementation for every later mcrsSync()
// call; without it the first chunks run on the JS twin even after a warm load.
export async function loadMcrs() {
  const api = await loadMcrsImpl();
  loadStarted = true;
  current = api;
  return api;
}

// Best loaded impl: JS twin until the async wasm load resolves. Outputs are
// bit-identical either way, so mid-stream swaps are invisible. First call
// kicks the load; callers never await.
let current = mcrsJs, loadStarted = false;
export function mcrsSync() {
  if (!loadStarted) {
    loadStarted = true;
    loadMcrs().then((a) => { current = a; }).catch(() => {});
  }
  return current;
}

export function runMcrsSelfTest(api = mcrsJs) {
  const checks = [];
  const t = (name, ok) => checks.push([name, !!ok]);
  // varint vectors
  for (const v of [0, 1, 127, 128, 300, 16384, 0x1fffff, 0xfffffff, 0xffffffff]) {
    const enc = api.varintEncodeU32(v);
    const dec = api.varintDecodeU32(enc);
    t("varint-" + v, !dec.error && (dec.value >>> 0) === (v >>> 0));
  }
  t("varint-trunc", !!api.varintDecodeU32(new Uint8Array([0x80])).error);
  t("varint-size", api.varintSizeU32(0) === 1 && api.varintSizeU32(300) === 2 && api.varintSizeU32(0xffffffff) === 5);
  // varlong vectors
  for (const v of [0n, 1n, -1n, 63n, -64n, 300n, -300n, (1n << 53n), -(1n << 53n), 9223372036854775807n, -9223372036854775808n]) {
    const enc = api.varlongEncodeU64(v);
    const dec = api.varlongDecodeU64(enc);
    t("varlong-" + v, !dec.error && dec.value === BigInt.asIntN(64, v) && dec.bytes === enc.length);
  }
  t("varlong-overlong", !!api.varlongDecodeU64(new Uint8Array(10).fill(0x80)).error);
  // java random: scramble(0) == MULT&MASK; next consistency
  t("java-scramble", api.javaScramble(0) === ((0x5DEECE66Dn) & ((1n << 48n) - 1n)));
  {
    const s = api.javaScramble(12345);
    const a = api.javaNext(s, 16), b = api.javaNext(a.state, 16);
    t("java-advance", typeof a.value === "number" && typeof b.value === "number" && a.state !== b.state);
  }
  // java full draws (live vectors, seed 12345)
  {
    let st = api.javaScramble(12345);
    const seq = [];
    for (const b of [31, 31, 16]) { const r = api.javaNext(st, b); st = r.state; seq.push(r.value); }
    const i16 = api.javaNextBounded(st, 16); st = i16.state;
    const i1 = api.javaNextBounded(st, 1);
    t("java-seq", seq.join(",") === "776966251,1102109080,61144" && i16.value === 14 && i1.value === 0);
    const st9 = api.javaScramble(999n);
    const f = api.javaNextFloat(st9);
    t("java-float", f.value === 0.7106328010559082);
    const d = api.javaNextDouble(st9);
    t("java-double", d.value === 0.7106328293942568);
    const cs = api.javaChunkState(12345, -7, 19);
    t("java-chunk-state", cs === 117679573955n);
  }
  // seed pipeline vectors (live JS impls)
  {
    const eq = (a, b) => BigInt(a) === BigInt(b);
    t("seed-step", eq(api.seedStep(1n, 2n), "7806831264735756414"));
    t("seed-first", api.seedFirstInt(0x123456789abcdef0n, 299999) === 254155 && api.seedFirstIsZero(0x123456789abcdef0n, 10) === 1);
    t("seed-chunk", eq(api.seedChunk(0x5eed5eed5eed5eedn, -12345, 67890), "6759061172878926186"));
    t("seed-salts", eq(api.seedLayerSalt(2000n), "9672642253349399552") &&
      eq(api.seedStartSalt(12345n, 0x9c7d7c8f3a5b2c1dn), "1359809411641609473") &&
      eq(api.seedStartSeed(12345n, 0x9c7d7c8f3a5b2c1dn), "16691991724688086396"));
    t("seed-fused", api.seedChunkFirstInt(1n, 2, 3, 299999) === api.seedFirstInt(api.seedChunk(1n, 2, 3), 299999));
    t("zoom-hash", api.zoomStep(1) === 1140654204 && api.hash32(12345) === 1214667634);
  }
  // palette: 4 entries @2bpe {3,2,1,0}
  {
    const got = Array.from(api.paletteUnpack([0xE4n], 2, 4));
    t("palette-basic", got.join(",") === "0,1,2,3");
  }
  // fused: same bits as hi/lo pairs, with and without palette
  {
    const pairs = new Uint32Array([0, 0xe4]);
    t("fused-pal", Array.from(api.paletteUnpackFused(pairs, 2, 4, [10, 20, 30, 40])).join(",") === "10,20,30,40");
    t("fused-oob", Array.from(api.paletteUnpackFused(pairs, 2, 4, [7])).join(",") === "7,0,0,0");
    t("fused-direct", Array.from(api.paletteUnpackFused(pairs, 2, 4, null)).join(",") === "0,1,2,3");
  }
  // fused straddle across the 32-bit halves (bpe 5, 13 values)
  {
    const vals = [3, 10, 17, 24, 31, 6, 13, 20, 27, 2, 9, 16, 23];
    const bpe = 5, per = Math.floor(64 / bpe), n = Math.ceil(vals.length / per);
    const pairs = new Uint32Array(n * 2);
    vals.forEach((x, i) => {
      const L = (i / per) | 0, o = (i % per) * bpe, v = x & 31;
      if (o + bpe <= 32) pairs[2 * L + 1] |= v << o;
      else if (o >= 32) pairs[2 * L] |= v << (o - 32);
      else { pairs[2 * L + 1] |= v << o; pairs[2 * L] |= v >> (32 - o); }
    });
    const pal = Array.from({ length: 32 }, (_, i) => 100 + i);
    const got = Array.from(api.paletteUnpackFused(pairs, bpe, vals.length, pal));
    t("fused-straddle", got.join(",") === vals.map((v) => 100 + v).join(","));
  }
  // fused rejects bad bpe like unpackFused
  {
    let threw = false;
    try { api.paletteUnpackFused(new Uint32Array([0, 0]), 0, 4, null); } catch (e) { threw = e instanceof RangeError; }
    t("fused-badbpe", threw);
  }
  // checked strictness + nonzero count
  {
    const pairs = new Uint32Array([0, 0xe4]);
    t("checked-ok", Array.from(api.paletteMapChecked(pairs, 2, 4, [10, 20, 30, 40])).join(",") === "10,20,30,40");
    let threw = false;
    try { api.paletteMapChecked(pairs, 2, 4, [7]); } catch { threw = true; }
    t("checked-oob", threw);
    t("nonzero", api.countNonzeroU16(new Uint16Array([0, 5, 0, 9])) === 2);
  }
  // noise init + evals (live vectors)
  {
    const { perm, off } = api.noiseInit(1234n);
    t("noise-init", off[0] === 165.52503303447696 && perm[0] === 117 && perm[1] === 50 && perm[256] === 117);
    const p = Uint8Array.from(perm);
    t("sx-single", api.sxSingle(p, 10.25, -3.75) === -0.7541988565501971);
    const g = new Float64Array(16);
    api.sxAddgrid(p, off[0], off[1], g, 100, -50, 4, 4, 0.05, 0.05, 0.55);
    t("sx-grid", g[0] === -0.45817624052427136 && g[15] === -0.33984147537778175);
    const nz = api.nzPermFill(12345n);
    t("nz-perm", nz[0] === 200 && nz[256] === 200 && nz[3] === 121);
    t("nz-simplex", api.nzSimplex2(nz, 10.25, -3.75) === -0.9122225141044338);
    const nz2 = api.nzPermFill(777n);
    t("nz-value", api.nzValue3(nz2, 0.5, 0.5, 0.5) === -0.3529411764705883);
    const ni = api.noiseInit(555n);
    const a2 = new Float64Array(6);
    api.impPopulate2d(Uint8Array.from(ni.perm), ni.off[0], ni.off[1], ni.off[2], a2, 7.5, -3.25, 3, 2, 0.0625, 0.0625, 4.0);
    t("imp-2d", a2[0] === 0.0020587258998159817 && a2[5] === -0.025993518120827636);
    const a3 = new Float64Array(8);
    api.impPopulate3d(Uint8Array.from(ni.perm), ni.off[0], ni.off[1], ni.off[2], a3, 1.5, 2.5, -0.5, 2, 2, 2, 0.125, 0.25, 0.125, 2.0);
    t("imp-3d", a3[0] === -0.2855323458777381 && a3[7] === -0.2178819025352316);
  }
  // fused octave / region drivers (live vectors)
  {
    const ni = api.noiseInit(555n);
    const gens = [{ perm: ni.perm, xc: ni.off[0], yc: ni.off[1], zc: ni.off[2] }];
    const o1 = new Float64Array(8), o2 = new Float64Array(8);
    api.impOctaves3d(gens, o1, 1.5, 2.5, -0.5, 2, 2, 2, 0.125, 0.25, 0.125);
    // n=1 with d3=1 must equal the direct populate with wrapped coords
    // (r0 = 0.1875, d1 = 0.625, r2 = -0.0625) and nsc = d3 = 1.0
    api.impPopulate3d(Uint8Array.from(ni.perm), ni.off[0], ni.off[1], ni.off[2], o2, 0.1875, 0.625, -0.0625, 2, 2, 2, 0.125, 0.25, 0.125, 1.0);
    // n=1 with d3=1 must equal the direct populate (self-zeroed first)
    t("oct3d-1", Array.from(o1).join(",") === Array.from(o2).join(","));
    const gens2 = [gens[0], gens[0]];
    const q1 = new Float64Array(6);
    api.impOctaves2d(gens2, q1, 7.5, -3.25, 3, 2, 0.0625, 0.0625);
    t("oct2d-finite", q1.every(Number.isFinite) && q1.some((v) => v !== 0));
    const nj = api.noiseInit(1234n);
    const sx = [{ perm: nj.perm, xo: nj.off[0], yo: nj.off[1] }];
    const s1 = new Float64Array(4), s2 = new Float64Array(4);
    api.sxPerlinRegion(sx, s1, 100, -50, 2, 2, 0.05, 0.05, 1.0);
    api.sxAddgrid(Uint8Array.from(nj.perm), nj.off[0], nj.off[1], s2, 100, -50, 2, 2, 0.05, 0.05, 0.55);
    t("sx-region-1", Array.from(s1).join(",") === Array.from(s2).join(","));
    t("bit24", api.seedChunkBit24(0x5eed5eed5eed5eedn, -12345, 67890) === Number((api.seedChunk(0x5eed5eed5eed5eedn, -12345, 67890) >> 24n) & 1n) &&
      api.seedChunkBit24(1n, 2, 3) === Number((api.seedChunk(1n, 2, 3) >> 24n) & 1n));
    // lights: all-air sky saturation + stone-floor/torch vectors
    {
      const secs = new Uint16Array(65536);
      const z = new Uint8Array(4096);
      const r1 = api.lightsCompute(secs, z, z, z);
      t("lights-air", r1.sky[0] === 0xfe && r1.sky[32767] === 0xfe &&
        r1.sky[12345] === 0xfe && r1.blk[0] === 0 && r1.blk[32767] === 0);
      const s2 = new Uint16Array(65536);
      for (let x = 0; x < 16; x++) for (let zz = 0; zz < 16; zz++) s2[(zz << 4) | x] = 1 << 4;
      s2[(1 << 8) | 0] = 50 << 4;
      const opq2 = new Uint8Array(4096), emi2 = new Uint8Array(4096), flt2 = new Uint8Array(4096);
      opq2[1] = 1; emi2[50] = 14;
      const r2 = api.lightsCompute(s2, opq2, emi2, flt2);
      t("lights-torch", r2.sky[0] === 0x00 && r2.sky[128] === 0xfe && r2.blk[128] === 0xde);
    }
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n]) => n);
  return { impl: api.impl, passed: checks.length - failed.length, total: checks.length, failed };
}
