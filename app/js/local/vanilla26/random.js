// vanilla26/random.js — modern (post-1.18) worldgen RNG: SplitMix64 seeding +
// Xoroshiro128** (star-star) stream, matching vanilla's XoroshiroRandomSource.
//
// No Mojang bytes here: SplitMix64 (Steele et al.) and xoroshiro128** 1.0
// (Vigna, public domain) as used unmodified by vanilla. BigInt math =>
// bit-exact u64 semantics by construction.
//
// SHIPPED (exact): splitmix64, xoroshiroSeed, nextLong, next(bits),
// nextInt32 (unbounded), nextFloat (24-bit).
// TODO-verify vs jar bytecode (adapter/jvm.js can read the class):
// bounded nextInt(int) fast-range rejection shape, nextDouble mantissa shape,
// fork() child-seeding shape.

const M64 = (1n << 64n) - 1n;

// ---- SplitMix64 (seeding) ----
const SM_GAMMA = 0x9E3779B97F4A7C15n;
const SM_M1 = 0xBF58476D1CE4E5B9n;
const SM_M2 = 0x94D049BB133111EBn;

export function splitmix64(state) {
  // state: BigInt seed; returns {state: next, value: u64 output}
  const z = (BigInt.asUintN(64, state) + SM_GAMMA) & M64;
  let r = z;
  r = (((r ^ (r >> 30n)) * SM_M1) & M64);
  r = (((r ^ (r >> 27n)) * SM_M2) & M64);
  r = (r ^ (r >> 31n)) & M64;
  return { state: z, value: r };
}

function rotl64(x, k) {
  x &= M64;
  return ((x << k) | (x >> (64n - k))) & M64;
}

// seed a 128-bit xoroshiro state from a single long, exactly like
// XoroshiroRandomSource(seed): splitmix draws lo then hi.
export function xoroshiroSeed(seedLong) {
  const st = BigInt.asUintN(64, BigInt(seedLong));
  const a = splitmix64(st);
  const b = splitmix64(a.state);
  return [a.value, b.value]; // [s0, s1]
}

export class Xoroshiro128StarStar {
  constructor(s0, s1) {
    this.s0 = BigInt.asUintN(64, BigInt(s0));
    this.s1 = BigInt.asUintN(64, BigInt(s1));
    if (this.s0 === 0n && this.s1 === 0n) this.s1 = 1n; // unreachable via splitmix
  }
  static fromSeed(seedLong) {
    const [a, b] = xoroshiroSeed(seedLong);
    return new Xoroshiro128StarStar(a, b);
  }
  nextLong() {
    const s0 = this.s0;
    let s1 = this.s1;
    const result = (rotl64((s0 * 5n) & M64, 7n) * 9n) & M64;
    s1 ^= s0;
    this.s0 = (rotl64(s0, 24n) ^ s1 ^ ((s1 << 16n) & M64)) & M64;
    this.s1 = rotl64(s1, 37n);
    return result;
  }
  // next(bits): top `bits` bits of the next long, like BaseRandom.next(bits)
  next(bits) {
    if (bits <= 0 || bits > 64) throw new Error("vanilla26: bits out of range");
    return this.nextLong() >> (64n - BigInt(bits));
  }
  // unbounded int: low 32 bits as signed i32 (vanilla nextInt() shape)
  nextInt32() {
    const v = Number(this.nextLong() & 0xFFFFFFFFn);
    return v >= 0x80000000 ? v - 0x100000000 : v;
  }
  nextFloat() {
    // 24 random bits / 2^24
    return Number(this.next(24)) / 16777216;
  }
}

// ---- Xoroshiro128++ (vanilla's Xoroshiro128PlusPlus) ------------------
// Added for 26.3 feature/structure RNG: WorldgenRandom wraps an
// XoroshiroRandomSource for FEATURES, while carvers keep LegacyRandomSource.

export function mixStafford13(z) {
  z = BigInt.asUintN(64, z);
  z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n);
  z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94D049BB133111EBn);
  return BigInt.asUintN(64, z ^ (z >> 31n));
}

export function upgradeSeedTo128bit(legacySeed) {
  const seed = BigInt.asUintN(64, BigInt(legacySeed));
  const low = BigInt.asUintN(64, seed ^ 0x6A09E667F3BCC909n);
  const high = BigInt.asUintN(64, low + 0x9E3779B97F4A7C15n);
  return [mixStafford13(low), mixStafford13(high)];
}

export class Xoroshiro128PlusPlus {
  constructor(seedLo, seedHi) {
    this.s0 = BigInt.asUintN(64, BigInt(seedLo));
    this.s1 = BigInt.asUintN(64, BigInt(seedHi));
    if ((this.s0 | this.s1) === 0n) {
      this.s0 = 0x9E3779B97F4A7C15n;
      this.s1 = 0x6A09E667F3BCC909n;
    }
  }
  static fromSeed(seed) {
    const [lo, hi] = upgradeSeedTo128bit(seed);
    return new Xoroshiro128PlusPlus(lo, hi);
  }
  nextLong() {
    const s0 = this.s0, s1 = this.s1;
    const result = BigInt.asUintN(64, rotl64(BigInt.asUintN(64, s0 + s1), 17n) + s0);
    const ns1 = s1 ^ s0;
    this.s0 = BigInt.asUintN(64, rotl64(s0, 49n) ^ ns1 ^ (ns1 << 21n));
    this.s1 = rotl64(ns1, 28n);
    return result;
  }
}

// WorldgenRandom over Xoroshiro128PlusPlus: extends LegacyRandomSource but
// overrides next()/setSeed() only, so nextInt/nextLong/nextFloat/nextDouble
// use BitRandomSource's java.util.Random-shaped defaults over next(bits).
export class WorldgenRandom263 {
  constructor(seed = 0) { this.setSeed(seed); }
  setSeed(seed) {
    this.rng = Xoroshiro128PlusPlus.fromSeed(BigInt.asIntN(64, BigInt(seed)));
  }
  next(bits) {
    if (this.trackDraws) this.draws = (this.draws || 0) + 1;
    const v = this.rng.nextLong() >> BigInt(64 - bits);
    return Number(BigInt.asIntN(32, v));
  }
  nextInt(bound) {
    if (bound === undefined) return this.next(32);
    if ((bound & (bound - 1)) === 0) {
      const v = (BigInt(bound) * BigInt(this.next(31))) >> 31n;
      return Number(BigInt.asIntN(32, v));
    }
    let sample, modulo;
    do {
      sample = this.next(31);
      modulo = sample % bound;
    } while (sample - modulo + (bound - 1) < 0);
    return modulo;
  }
  nextLong() {
    const upper = this.next(32), lower = this.next(32);
    return BigInt.asIntN(64, (BigInt(upper) << 32n) + BigInt(lower));
  }
  nextBoolean() { return this.next(1) !== 0; }
  nextFloat() { return this.next(24) / 16777216; }
  nextDouble() {
    const upper = this.next(26), lower = this.next(27);
    return Number((BigInt(upper) << 27n) + BigInt(lower)) / 9007199254740992;
  }
}

// ---- LegacyRandomSource (java.util.Random LCG) -------------------------
// 26.3's GeodeFeature builds its parity noise from
// `new WorldgenRandom(new LegacyRandomSource(level.getSeed()))`, which
// delegates to this LCG and uses BitRandomSource-shaped draws (31-bit
// nextInt, 26+27 nextDouble), NOT XoroshiroRandomSource's.
export function javaStringHash263(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (Math.imul(31, h) + name.charCodeAt(i)) | 0;
  return h;
}

const LCG_MULT = 25214903917n;
const LCG_INC = 11n;
const LCG_MASK = 281474976710655n;

export class LegacyRandomSource263 {
  constructor(seed = 0n) { this.setSeed(seed); }

  setSeed(seed) {
    this.seed = (BigInt.asUintN(64, BigInt(seed)) ^ LCG_MULT) & LCG_MASK;
  }

  next(bits) {
    this.seed = (this.seed * LCG_MULT + LCG_INC) & LCG_MASK;
    return Number(BigInt.asIntN(32, this.seed >> BigInt(48 - bits)));
  }

  nextInt(bound) {
    if (bound === undefined) return this.next(32);
    if ((bound & (bound - 1)) === 0) {
      const v = (BigInt(bound) * BigInt(this.next(31))) >> 31n;
      return Number(BigInt.asIntN(32, v));
    }
    let sample, modulo;
    do {
      sample = this.next(31);
      modulo = sample % bound;
    } while (sample - modulo + (bound - 1) < 0);
    return modulo;
  }

  nextIntBound(bound) { return this.nextInt(bound); }

  nextLong() {
    const upper = this.next(32), lower = this.next(32);
    return BigInt.asIntN(64, (BigInt(upper) << 32n) + BigInt(lower));
  }

  nextBoolean() { return this.next(1) !== 0; }
  nextFloat() { return this.next(24) / 16777216; }
  nextDouble() {
    const upper = this.next(26), lower = this.next(27);
    return Number((BigInt(upper) << 27n) + BigInt(lower)) / 9007199254740992;
  }

  forkPositional() {
    const seed = this.nextLong();
    return {
      seed,
      fromHashOf(name) { return new LegacyRandomSource263(BigInt.asIntN(64, BigInt(javaStringHash263(name)) ^ seed)); },
      at(x, y, z) { return new LegacyRandomSource263(BigInt.asIntN(64, mthGetSeed263Big(x, y, z) ^ seed)); },
    };
  }
}

function mthGetSeed263Big(x, y, z) {
  const seed = BigInt(x) * 3129871n ^ BigInt(z) * 116129781n ^ BigInt(y);
  return BigInt.asIntN(64, seed * seed * 42317861n + seed * 11n);
}
