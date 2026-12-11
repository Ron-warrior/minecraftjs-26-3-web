// vanilla26/noise263.js — exact 26.3 gradient noise.
//
// 26.3 replays the 1.18 worldgen noise but with a new sampler layout:
//   * Xoroshiro128++ (not xoroshiro128**), seeded through SplitMix64-style
//     Stafford mixing of a 128-bit seed;
//   * NormalNoise -> a stack of (PerlinNoise, frequency, amplitude) layers,
//     one first/second pair per octave, where the second sample runs at
//     frequency * INPUT_FACTOR (1.0181268882175227);
//   * Musical/FBM octave amplitudes from `base_amplitude`, `base_octave`,
//     `octave_count` and optional `amplitude_modifiers`;
//   * per-octave permutation/offset seeds from
//     MD5("octave_" + octaveIndex) XOR random.forkPositional().
//
// Float ops use Math.fround at each Java float step so sampled values match
// the jar bit for bit (checked by tests/test-noise263.mjs against a
// jar-backed dump).
//
// No Mojang bytes are stored here: this is a clean reimplementation of the
// documented algorithms plus the numeric parameters read from the runtime jar.

import { md5Bytes } from '../../modules/shared.js';

const M64 = (1n << 64n) - 1n;
const SILVER_RATIO_64 = 0x6A09E667F3BCC909n; // 7640891576956012809
const GOLDEN_RATIO_64 = 0x9E3779B97F4A7C15n; // -7046029254386353131 as u64

const f = Math.fround;

export function mixStafford13(x) {
  x = BigInt.asUintN(64, x);
  x = ((x ^ (x >> 30n)) * 0xBF58476D1CE4E5B9n) & M64;
  x = ((x ^ (x >> 27n)) * 0x94D049BB133111EBn) & M64;
  return (x ^ (x >> 31n)) & M64;
}

function seed128FromSeed(seed) {
  const lo = BigInt.asUintN(64, BigInt(seed)) ^ SILVER_RATIO_64;
  const hi = (lo + GOLDEN_RATIO_64) & M64;
  return { lo: mixStafford13(lo), hi: mixStafford13(hi) };
}

function rotl64(x, k) {
  x = BigInt.asUintN(64, x);
  return ((x << BigInt(k)) | (x >> BigInt(64 - k))) & M64;
}

// XXH64-independent MD5 seed used by RandomSupport.seedFromHashOf: the two
// big-endian longs of the digest, without Stafford mixing.
export function seed128FromHash(name) {
  const digest = md5Bytes(new TextEncoder().encode(name));
  const view = new DataView(digest.buffer, digest.byteOffset, 16);
  return { lo: view.getBigUint64(0), hi: view.getBigUint64(8) };
}

export class Xoroshiro263 {
  constructor(seedLo, seedHi) {
    this.lo = BigInt.asUintN(64, seedLo);
    this.hi = BigInt.asUintN(64, seedHi);
    if (this.lo === 0n && this.hi === 0n) {
      this.lo = 0x9E3779B97F4A7C15n;
      this.hi = 0x6A09E667F3BCC909n;
    }
  }

  static fromSeed(seed) {
    const s = seed128FromSeed(seed);
    return new Xoroshiro263(s.lo, s.hi);
  }

  nextLong() {
    const s0 = this.lo;
    let s1 = this.hi;
    const result = (rotl64((s0 + s1) & M64, 17) + s0) & M64;
    s1 = s1 ^ s0;
    this.lo = (rotl64(s0, 49) ^ s1 ^ ((s1 << 21n) & M64)) & M64;
    this.hi = rotl64(s1, 28);
    return result;
  }

  nextInt() {
    return Number(this.nextLong() & 0xFFFFFFFFn) | 0;
  }

  nextIntBound(bound) {
    if (bound <= 0) throw new RangeError('bound must be positive');
    const b = BigInt(bound);
    const threshold = Number((1n << 32n) % b);
    for (;;) {
      const u = BigInt(this.nextInt() >>> 0);
      const m = u * b;
      const low = Number(m & 0xFFFFFFFFn);
      if (low >= threshold) return Number(m >> 32n);
    }
  }

  nextBits(bits) {
    return Number(this.nextLong() >> BigInt(64 - bits));
  }

  nextDouble() {
    return this.nextBits(53) * 1.1102230246251565e-16;
  }

  nextFloat() {
    return this.nextBits(24) * 5.960464477539063e-8;
  }

  forkPositional() {
    const seedLo = this.nextLong(), seedHi = this.nextLong();
    return {
      seedLo, seedHi,
      at(x, y, z) {
        return new Xoroshiro263(BigInt.asIntN(64, mthGetSeed263(x, y, z) ^ seedLo), seedHi);
      },
      fromHashOf(name) { return Xoroshiro263.fromHashOf(this, name); },
    };
  }

  static fromHashOf(factory, name) {
    const s = seed128FromHash(name);
    return new Xoroshiro263(s.lo ^ factory.seedLo, s.hi ^ factory.seedHi);
  }
}

export function mthGetSeed263(x, y, z) {
  const l = BigInt(Math.imul(x, 3129871)) ^ (BigInt(z) * 116129781n) ^ BigInt(y);
  // Java long arithmetic wraps after every operation; the second term uses
  // the original l, not the multiplied value.
  const square = BigInt.asIntN(64, l * l);
  const mixed = BigInt.asIntN(64, BigInt.asIntN(64, square * 42317861n) + BigInt.asIntN(64, l * 11n));
  return BigInt.asIntN(64, mixed >> 16n);
}

// ---- float helpers (Java float order) ----
const fadd = (a, b) => Math.fround(a + b);
const fsub = (a, b) => Math.fround(a - b);
const fmul = (a, b) => Math.fround(a * b);

function flerp(a, b, t) {
  return fadd(a, fmul(t, fsub(b, a)));
}

function flerp2(d1, d2, v00, v10, v01, v11) {
  return flerp(flerp(v00, v10, d1), flerp(v01, v11, d1), d2);
}

function flerp3(dx, dy, dz, v000, v100, v010, v110, v001, v101, v011, v111) {
  return flerp(flerp2(dx, dy, v000, v100, v010, v110), flerp2(dx, dy, v001, v101, v011, v111), dz);
}

function smoothstep(t) {
  const t2 = fmul(t, t);
  const t3 = fmul(t2, t);
  const u = fsub(fmul(t, 6), 15);
  const v = fadd(fmul(t, u), 10);
  return fmul(t3, v);
}

export const F263 = Object.freeze({ f, fadd, fsub, fmul, flerp, smoothstep, wrap });

// Flattened 16 x 3 to avoid a nested array load and destructuring per corner.
const GRADIENT = new Float32Array([
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
]);

const ROUND_OFF = 33554432;
const HALF_ROUND_OFF = 16777216 - 2 ** -29;

function wrap(x) {
  return x >= -HALF_ROUND_OFF && x < HALF_ROUND_OFF
    ? x
    : x - Math.floor(x / 3.3554432e7 + 0.5) * 3.3554432e7;
}

export class PerlinNoise263 {
  constructor(random) {
    this.offsetX = random.nextDouble() * 256;
    this.offsetY = random.nextDouble() * 256;
    this.offsetZ = random.nextDouble() * 256;
    const perms = new Uint8Array(256);
    for (let i = 0; i < 256; i++) perms[i] = i;
    for (let i = 0; i < 256; i++) {
      const j = random.nextIntBound(256 - i);
      const tmp = perms[i];
      perms[i] = perms[j + i];
      perms[j + i] = tmp;
    }
    this.perms = perms;
  }

  permute(x) { return this.perms[x & 0xFF]; }

  gradDot(hash, x, y, z) {
    const g = (hash & 15) * 3;
    return fadd(fadd(fmul(GRADIENT[g], x), fmul(GRADIENT[g + 1], y)), fmul(GRADIENT[g + 2], z));
  }

  get(px, py, pz) {
    const x = wrap(px) + this.offsetX;
    const y = wrap(py) + this.offsetY;
    const z = wrap(pz) + this.offsetZ;
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const rx = f(x - ix), ry = f(y - iy), rz = f(z - iz);
    return this.sampleAndLerp(ix, iy, iz, rx, ry, rz, ry);
  }

  sampleAndLerp(x, y, z, rx, ry, rz, originalRy) {
    const perms = this.perms;
    const rx1 = fsub(rx, 1), ry1 = fsub(ry, 1), rz1 = fsub(rz, 1);
    const x0 = perms[x & 0xFF], x1 = perms[(x + 1) & 0xFF];
    const xy00 = perms[(x0 + y) & 0xFF];
    const xy01 = perms[(x0 + y + 1) & 0xFF];
    const xy10 = perms[(x1 + y) & 0xFF];
    const xy11 = perms[(x1 + y + 1) & 0xFF];
    const d000 = this.gradDot(perms[(xy00 + z) & 0xFF], rx, ry, rz);
    const d100 = this.gradDot(perms[(xy10 + z) & 0xFF], rx1, ry, rz);
    const d010 = this.gradDot(perms[(xy01 + z) & 0xFF], rx, ry1, rz);
    const d110 = this.gradDot(perms[(xy11 + z) & 0xFF], rx1, ry1, rz);
    const d001 = this.gradDot(perms[(xy00 + z + 1) & 0xFF], rx, ry, rz1);
    const d101 = this.gradDot(perms[(xy10 + z + 1) & 0xFF], rx1, ry, rz1);
    const d011 = this.gradDot(perms[(xy01 + z + 1) & 0xFF], rx, ry1, rz1);
    const d111 = this.gradDot(perms[(xy11 + z + 1) & 0xFF], rx1, ry1, rz1);
    const xa = smoothstep(rx), ya = smoothstep(originalRy), za = smoothstep(rz);
    return flerp3(xa, ya, za, d000, d100, d010, d110, d001, d101, d011, d111);
  }
}

// ---- NormalNoise (26.3 Parameters) ----

function buildOctaves(baseOctave, baseAmplitude, octaveCount, normalize, modifiers) {
  let frequency = Math.pow(2, baseOctave);
  let amplitude = baseAmplitude;
  if (normalize) {
    amplitude *= Math.pow(0.5, -(octaveCount - 1)) / (Math.pow(0.5, -octaveCount) - 1);
  }
  const out = [];
  for (let i = 0; i < octaveCount; i++) {
    const mod = !modifiers || !modifiers.length ? 1 : modifiers[i];
    if (mod !== 0) out.push({ index: baseOctave + i, frequency, amplitude: amplitude * mod });
    frequency *= 2;
    amplitude *= 0.5;
  }
  return out;
}

function estimateDeviation(octaves) {
  let variance = 0;
  for (const o of octaves) {
    const layer = 0.2702247831245211 * Math.abs(o.amplitude);
    variance += layer * layer;
  }
  return Math.sqrt(variance);
}

function computeNormalizationFactor(targetAmplitude, octaves) {
  const deviation = estimateDeviation(octaves);
  if (deviation === 0) return 0;
  return (targetAmplitude * 0.3333333333333333) / (deviation * Math.sqrt(2));
}

const INPUT_FACTOR = 1.0181268882175227;

// NormalNoise.createParity: the base amplitude that makes a parity noise's
// sampled deviation match vanilla's legacy parity expectation.
export function computeParityBaseAmplitude263(baseOctave, amplitudes) {
  const octaves = buildOctaves(baseOctave, 1.0, amplitudes.length, true, amplitudes);
  const targetAmplitude = octaves.reduce((a, o) => a + Math.abs(o.amplitude), 0);
  const newNormalization = computeNormalizationFactor263(targetAmplitude, octaves);
  if (newNormalization === 0) return 1.0;
  const oldNormalization = computeParityNormalizationFactor263(1.0, amplitudes.length, amplitudes);
  return oldNormalization / newNormalization;
}

function computeNormalizationFactor263(targetAmplitude, octaves) {
  const inputDeviation = estimateDeviation(octaves);
  if (inputDeviation === 0) return 0;
  return (targetAmplitude * 0.3333333333333333) / (inputDeviation * Math.SQRT2);
}

function computeParityNormalizationFactor263(baseAmplitude, octaveCount, modifiers) {
  let minOctave = Infinity, maxOctave = -Infinity;
  for (let i = 0; i < octaveCount; i++) {
    const modifier = !modifiers || i >= modifiers.length ? 1 : modifiers[i];
    if (modifier === 0) continue;
    minOctave = Math.min(minOctave, i);
    maxOctave = Math.max(maxOctave, i);
  }
  const expected = 0.1 * (1.0 + 1.0 / (maxOctave - minOctave + 1));
  return baseAmplitude * 0.5 * 0.3333333333333333 / expected;
}

export class NormalNoise263 {
  // params: the jar's noise JSON {base_amplitude, base_octave, octave_count,
  // amplitude_modifiers, normalize?}
  constructor(params = {}) {
    this.params = params;
    const baseOctave = params.base_octave | 0;
    const count = params.octave_count === undefined ? 1 : params.octave_count | 0;
    const baseAmplitude = params.base_amplitude === undefined ? 1 : +params.base_amplitude;
    const modifiers = Array.isArray(params.amplitude_modifiers) ? params.amplitude_modifiers : null;
    const normalize = params.normalize !== false && params.normalize !== 'disabled';
    this.octaves = buildOctaves(baseOctave, baseAmplitude, count, normalize, modifiers);
    const target = this.octaves.reduce((a, o) => a + Math.abs(o.amplitude), 0);
    this.normalizationFactor = computeNormalizationFactor(target, this.octaves);
  }

  // Consumes `random` exactly like NormalNoise.create(RandomSource).
  create(random) {
    const firstFactory = random.forkPositional();
    const secondFactory = random.forkPositional();
    const layers = [];
    for (const o of this.octaves) {
      const seed = 'octave_' + o.index;
      const first = new PerlinNoise263(Xoroshiro263.fromHashOf(firstFactory, seed));
      const second = new PerlinNoise263(Xoroshiro263.fromHashOf(secondFactory, seed));
      const amp = f(this.normalizationFactor * o.amplitude);
      layers.push({ noise: first, frequency: o.frequency, amplitude: amp });
      layers.push({ noise: second, frequency: o.frequency * INPUT_FACTOR, amplitude: amp });
    }
    return new NoiseStack263(layers);
  }
}

// SmearedPerlinNoise: legacy terrain noise with a y-fudge that keeps the
// sample on a quantised grid when close to the surface.
export class SmearedPerlinNoise263 extends PerlinNoise263 {
  constructor(random, fudgeYScale) {
    super(random);
    this.fudgeYScale = fudgeYScale;
  }

  fudgeY(y, relativeY) {
    const base = y >= 0 && y < relativeY ? y : relativeY;
    return Math.floor(base / this.fudgeYScale + 1.0000000116860974e-7) * this.fudgeYScale;
  }

  get(px, py, pz) {
    const x = wrap(px) + this.offsetX;
    const y = wrap(py) + this.offsetY;
    const z = wrap(pz) + this.offsetZ;
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const rx = f(x - ix), ry = y - iy, rz = f(z - iz);
    const fudgedRy = f(ry - this.fudgeY(py, ry));
    return this.sampleAndLerp(ix, iy, iz, rx, fudgedRy, rz, f(ry));
  }
}

// BlendedNoise.createFbm: descending octaves from -firstOctave, amplitude
// normalised so the octave sum spans the requested factor.
export function createFbm263(random, firstOctave, scale, factor) {
  if (firstOctave > 0) throw new RangeError('firstOctave>0');
  const octaves = -firstOctave + 1;
  let frequency = 1;
  factor = factor / (Math.pow(2, octaves) - 1);
  const layers = [];
  for (let i = octaves - 1; i >= 0; i--) {
    const noise = new SmearedPerlinNoise263(random, scale * frequency);
    layers.push({ noise, frequency, amplitude: f(factor) });
    frequency /= 2;
    factor *= 2;
  }
  return new NoiseStack263(layers);
}

export class NoiseStack263 {
  constructor(layers) { this.layers = layers; }

  get(x, y, z) {
    let value = 0;
    for (const l of this.layers) {
      const fr = l.frequency;
      value = fadd(value, fmul(l.amplitude, l.noise.get(x * fr, y * fr, z * fr)));
    }
    return value;
  }

  get2(x, z) { return this.get(x, 0, z); }
}

export function createNormalNoise263(params, seed) {
  const noise = new NormalNoise263(params);
  return noise.create(Xoroshiro263.fromSeed(seed));
}

export const NOISE_CONSTANTS = Object.freeze({
  INPUT_FACTOR, TARGET_DEVIATION: 0.3333333333333333, ROUND_OFF,
});
