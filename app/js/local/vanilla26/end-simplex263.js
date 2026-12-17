// vanilla26/end-simplex263.js — exact 26.3 End simplex noise.
//
// Clean JS port of Java's LegacyRandomSource LCG, SimplexNoise (2D getValue),
// and the 26.3 EndIslandFunction (`minecraft:end_outer_islands`):
//
//   LegacyRandomSource(seed):
//     state = (seed ^ 25214903917) & (2^48 - 1)
//     next(bits): state = (state * 25214903917 + 11) & (2^48 - 1)
//                 return (int)(state >> (48 - bits))
//   EndIslandFunction sampler:
//     LegacyRandomSource rng = new LegacyRandomSource(seed);
//     rng.consumeCount(17292);
//     SimplexNoise noise = new SimplexNoise(rng);
//   getHeightValue(noise, sectionX, sectionZ):
//     starts at -100.0F (26.3 no longer computes the main island here; the
//     main island is a separate density node in `end/islands`), scans the
//     -12..12 chunk neighbourhood, and for every chunk beyond 4096 chunks^2
//     whose SimplexNoise sample is < -0.9F raises the height to
//     clamp(100 - dist * islandSize, -100, 80).
//   density(blockX, blockZ):
//     (getHeightValue(noise, truncDiv(blockX, 8), truncDiv(blockZ, 8)) - 8) / 128
//
// All Java float steps use Math.fround so results are bit-identical to the
// jar's float sampler. Nothing here depends on worldgen tables or the WASM
// core; it is a reference used by density263.js and end-ref263.js.

const MASK48 = (1n << 48n) - 1n;
const MULTIPLIER = 25214903917n;
const INCREMENT = 11n;
const DOUBLE_UNIT = 1.1102230246251565e-16; // (double)1.110223E-16F == 2^-53
const FLOAT_UNIT = 5.960464477539063e-8; // (double)5.9604645E-8F == 2^-24

const f = Math.fround;

// Mth.floor returns an int; for the simplex inputs it is a normal floor.
const javaFloor = (v) => Math.floor(v);
const javaTruncDiv = (a, b) => Math.trunc(a / b);
const javaTruncRem = (a, b) => a - Math.trunc(a / b) * b;

/** Java LegacyRandomSource (48-bit LCG), exact BitRandomSource defaults. */
export class LegacyRandomSource263 {
  constructor(seed) {
    this.setSeed(seed);
  }

  setSeed(seed) {
    this.seed = (BigInt.asUintN(64, BigInt(seed)) ^ MULTIPLIER) & MASK48;
  }

  next(bits) {
    this.seed = (this.seed * MULTIPLIER + INCREMENT) & MASK48;
    const v = Number(this.seed >> BigInt(48 - bits));
    // Java casts the shifted long to int; for bits=32 this wraps signed.
    return bits === 32 ? (v | 0) : v;
  }

  nextInt() {
    return this.next(32);
  }

  nextIntBound(bound) {
    if (bound <= 0) throw new RangeError('Bound must be positive');
    if ((bound & (bound - 1)) === 0) {
      // (int)((long)bound * (long)this.next(31) >> 31)
      const product = bound * this.next(31);
      return Math.floor(product / 2147483648);
    }
    for (;;) {
      const sample = this.next(31);
      const modulo = sample % bound;
      // Java int arithmetic: sample - modulo + (bound - 1) can overflow.
      if (((sample - modulo + (bound - 1)) | 0) >= 0) return modulo;
    }
  }

  nextLong() {
    const upper = this.next(32);
    const lower = this.next(32);
    return (BigInt(upper) << 32n) + BigInt(lower);
  }

  nextFloat() {
    return f(this.next(24) * FLOAT_UNIT);
  }

  nextDouble() {
    const upper = this.next(26);
    const lower = this.next(27);
    const combined = (BigInt(upper) << 27n) + BigInt(lower);
    return Number(combined) * DOUBLE_UNIT;
  }

  /** RandomSource.consumeCount: n calls to nextInt() / next(32). */
  consumeCount(count) {
    for (let i = 0; i < count; i++) this.nextInt();
  }
}

// Java SimplexNoise GRADIENT (the first 12 rows are used; % 12 indexes them).
const GRADIENT = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
];
const SQRT_3 = Math.sqrt(3.0);
const F2 = 0.5 * (SQRT_3 - 1.0);
const G2 = (3.0 - SQRT_3) / 6.0;

/** Java SimplexNoise (constructor consumes random; 2D getValue exact). */
export class SimplexNoise263 {
  constructor(random) {
    const rng = random instanceof LegacyRandomSource263
      ? random
      : new LegacyRandomSource263(random);
    // The constructor always consumes the three origin offsets first.
    this.xo = rng.nextDouble() * 256.0;
    this.yo = rng.nextDouble() * 256.0;
    this.zo = rng.nextDouble() * 256.0;
    const p = new Uint8Array(256);
    for (let i = 0; i < 256; i++) p[i] = i;
    for (let i = 0; i < 256; i++) {
      const offset = rng.nextIntBound(256 - i);
      const tmp = p[i];
      p[i] = p[offset + i];
      p[offset + i] = tmp;
    }
    this.p = p;
  }

  perm(x) {
    return this.p[x & 255];
  }

  cornerNoise(index, x, y, base) {
    let t0 = base - x * x - y * y;
    if (t0 < 0.0) return 0.0;
    t0 *= t0;
    const g = GRADIENT[index];
    return t0 * t0 * (g[0] * x + g[1] * y);
  }

  getValue(xin, yin) {
    const s = (xin + yin) * F2;
    const i = javaFloor(xin + s);
    const j = javaFloor(yin + s);
    const t = (i + j) * G2;
    const x0 = xin - (i - t);
    const y0 = yin - (j - t);
    const i1 = x0 > y0 ? 1 : 0;
    const j1 = x0 > y0 ? 0 : 1;
    const x1 = x0 - i1 + G2;
    const y1 = y0 - j1 + G2;
    const x2 = x0 - 1.0 + 2.0 * G2;
    const y2 = y0 - 1.0 + 2.0 * G2;
    const ii = i & 255;
    const jj = j & 255;
    const gi0 = this.perm(ii + this.perm(jj)) % 12;
    const gi1 = this.perm(ii + i1 + this.perm(jj + j1)) % 12;
    const gi2 = this.perm(ii + 1 + this.perm(jj + 1)) % 12;
    const n0 = this.cornerNoise(gi0, x0, y0, 0.5);
    const n1 = this.cornerNoise(gi1, x1, y1, 0.5);
    const n2 = this.cornerNoise(gi2, x2, y2, 0.5);
    return 70.0 * (n0 + n1 + n2);
  }
}

const ISLAND_THRESHOLD = Math.fround(-0.9); // (double)-0.9F

/**
 * 26.3 EndIslandFunction: outer-islands noise seeded from the world seed.
 * `density(blockX, blockZ)` returns the float density value the sampler uses.
 */
export class EndIslandNoise263 {
  constructor(seed) {
    const rng = new LegacyRandomSource263(seed);
    rng.consumeCount(17292);
    this.simplex = new SimplexNoise263(rng);
  }

  /** getHeightValue(SimplexNoise, sectionX, sectionZ) -> float. */
  getHeightValue(sectionX, sectionZ) {
    return endIslandHeightValue(this.simplex, sectionX, sectionZ);
  }

  /** 26.3 `minecraft:end_outer_islands` float sampler at (blockX, y, blockZ). */
  density(blockX, blockZ) {
    const h = this.getHeightValue(javaTruncDiv(blockX, 8), javaTruncDiv(blockZ, 8));
    return f(f(h - 8.0) / 128.0);
  }
}

/** Exact getHeightValue for a prepared SimplexNoise. Returns a float. */
export function endIslandHeightValue(islandNoise, sectionX, sectionZ) {
  const chunkX = javaTruncDiv(sectionX, 2);
  const chunkZ = javaTruncDiv(sectionZ, 2);
  const subSectionX = javaTruncRem(sectionX, 2);
  const subSectionZ = javaTruncRem(sectionZ, 2);
  let doffs = f(-100.0);
  for (let xo = -12; xo <= 12; xo++) {
    for (let zo = -12; zo <= 12; zo++) {
      const totalChunkX = chunkX + xo;
      const totalChunkZ = chunkZ + zo;
      if (totalChunkX * totalChunkX + totalChunkZ * totalChunkZ > 4096 &&
          islandNoise.getValue(totalChunkX, totalChunkZ) < ISLAND_THRESHOLD) {
        // float islandSize = (abs((float)cx) * 3439.0F + abs((float)cz) * 147.0F) % 13.0F + 9.0F
        const ax = f(Math.abs(f(totalChunkX)));
        const az = f(Math.abs(f(totalChunkZ)));
        const term1 = f(ax * f(3439.0));
        const term2 = f(az * f(147.0));
        const sum = f(term1 + term2);
        const rem = f(sum % f(13.0));
        const islandSize = f(rem + f(9.0));
        // float xd = (float)(subSectionX - xo * 2)
        const xd = f(subSectionX - xo * 2);
        const zd = f(subSectionZ - zo * 2);
        const dist2 = f(f(xd * xd) + f(zd * zd));
        const dist = f(Math.sqrt(dist2));
        const newDoffs = f(f(100.0) - f(dist * islandSize));
        const clamped = newDoffs < f(-100.0) ? f(-100.0)
          : (newDoffs > f(80.0) ? f(80.0) : newDoffs);
        if (clamped > doffs) doffs = clamped;
      }
    }
  }
  return doffs;
}

/** Convenience: one outer-islands noise instance for a seed. */
export function createEndIslandNoise263(seed) {
  return new EndIslandNoise263(seed);
}
