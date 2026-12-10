// Deterministic gradient/value noise for local worldgen. All state derives from
// the seed via JavaRandom — no Math.random anywhere, identical output per seed.
import { JavaRandom } from './random.js';
import { mcrsSync } from '../../mcrs/loader.js';

// --- permutation table -------------------------------------------------------
export function makePerm(seed) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return m.nzPermFill(seed);
  } catch {}
  const r = new JavaRandom(seed);
  const p = new Uint8Array(512);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = r.nextInt(i + 1);
    const t = base[i]; base[i] = base[j]; base[j] = t;
  }
  for (let i = 0; i < 512; i++) p[i] = base[i & 255];
  return p;
}

// --- 2D simplex ---------------------------------------------------------------
const G2 = (3 - Math.sqrt(3)) / 6;
const F2 = 0.5 * (Math.sqrt(3) - 1);
const GRAD = [[1,1],[-1,1],[1,-1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]];

export function makeSimplex2(seed) {
  const perm = makePerm(seed);
  // Fast path: mcrs nz_simplex2 is bit-identical (same op order); the JS body
  // below is the fallback when wasm is not yet loaded.
  return function noise2(xin, zin) {
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm') return m.nzSimplex2(perm, xin, zin);
    } catch {}
    let n0 = 0, n1 = 0, n2 = 0;
    const s = (xin + zin) * F2;
    const i = Math.floor(xin + s), j = Math.floor(zin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t), y0 = zin - (j - t);
    let i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
    const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2;
    const x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2;
    const ii = i & 255, jj = j & 255;
    let t0 = 0.5 - x0 * x0 - y0 * y0;
    if (t0 >= 0) { const g = GRAD[perm[ii + perm[jj]] & 7]; t0 *= t0; n0 = t0 * t0 * (g[0] * x0 + g[1] * y0); }
    let t1 = 0.5 - x1 * x1 - y1 * y1;
    if (t1 >= 0) { const g = GRAD[perm[ii + i1 + perm[jj + j1]] & 7]; t1 *= t1; n1 = t1 * t1 * (g[0] * x1 + g[1] * y1); }
    let t2 = 0.5 - x2 * x2 - y2 * y2;
    if (t2 >= 0) { const g = GRAD[perm[ii + 1 + perm[jj + 1]] & 7]; t2 *= t2; n2 = t2 * t2 * (g[0] * x2 + g[1] * y2); }
    return 70 * (n0 + n1 + n2); // ~[-1, 1]
  };
}

// Fractal brownian motion. scale = feature size in blocks for the first octave.
export function makeFbm(noise2, octaves, scale, gain = 0.5, lacunarity = 2) {
  let amp = 1, norm = 0;
  for (let o = 0; o < octaves; o++) { norm += amp; amp *= gain; }
  return function fbm(x, z) {
    let f = 1 / scale, a = 1, sum = 0;
    for (let o = 0; o < octaves; o++) {
      sum += a * noise2(x * f, z * f);
      f *= lacunarity; a *= gain;
    }
    return sum / norm;
  };
}

// Ridged fbm in [0,1]: sharp crests, good for mountain masks and river carving.
export function makeRidged(noise2, octaves, scale) {
  const f = makeFbm(noise2, octaves, scale);
  return (x, z) => {
    const v = f(x, z);
    return 1 - Math.abs(v);
  };
}

// --- 3D value noise (caves/overhangs) ------------------------------------------
function hash3(perm, x, y, z) {
  return perm[(perm[(perm[x & 255] + y) & 255] + z) & 255] / 255;
}

function fade(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
function lerp(a, b, t) { return a + t * (b - a); }

export function makeValueNoise3(seed) {
  const perm = makePerm(seed);
  return function noise3(x, y, z) {
    try {
      const m = mcrsSync();
      if (m && m.impl === 'wasm') return m.nzValue3(perm, x, y, z);
    } catch {}
    const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
    const xf = x - xi, yf = y - yi, zf = z - zi;
    const u = fade(xf), v = fade(yf), w = fade(zf);
    const c000 = hash3(perm, xi, yi, zi), c100 = hash3(perm, xi + 1, yi, zi);
    const c010 = hash3(perm, xi, yi + 1, zi), c110 = hash3(perm, xi + 1, yi + 1, zi);
    const c001 = hash3(perm, xi, yi, zi + 1), c101 = hash3(perm, xi + 1, yi, zi + 1);
    const c011 = hash3(perm, xi, yi + 1, zi + 1), c111 = hash3(perm, xi + 1, yi + 1, zi + 1);
    return lerp(
      lerp(lerp(c000, c100, u), lerp(c010, c110, u), v),
      lerp(lerp(c001, c101, u), lerp(c011, c111, u), v), w) * 2 - 1;
  };
}
