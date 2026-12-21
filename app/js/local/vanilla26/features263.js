// vanilla26/features263.js — native 26.3 feature/placement pipeline (ores).
//
// Mirrors ChunkGenerator.applyBiomeDecoration + FeaturePlacer + PlacementModifier
// chain + OreFeature. WorldgenRandom is a LegacyRandomSource: every placed
// feature is seeded with decorationSeed + globalIndex + 10000 * step, where
// globalIndex is the index of the PlacedFeature in FeatureSorter's per-step
// list (dumped from the jar registries). No Mojang bytes are vendored: all
// feature/placed/tag/order data is passed in by the caller.
//
// The world is a neighbourhood of generated chunks; features write into any
// chunk present in it, exactly like a WorldGenRegion during FEATURES.

import { WorldgenRandom263, LegacyRandomSource263, javaStringHash263 } from './random.js';
import { blockForState, defaultState263, isAir263, stateWith263, properties263, valueOfState263, isSolidRender263, stateCount263, stateRange263, mcrsSync } from '../../modules/shared.js';
import { getBiome263 } from '../../modules/shared.js';
import { mSin } from './carver263.js';
import { NormalNoise263, PerlinNoise263, NoiseStack263, computeParityBaseAmplitude263, NOISE_CONSTANTS } from './noise263.js';
import { JavaRandom } from '../../modules/shared.js';
import { makeTreeFeature } from './trees263.js';
import { makeGapFeature } from './features-gap263.js';

const f = Math.fround;
const PI_D = Math.PI;

// ---- vanilla biome zoom (BiomeManager.getBiome) ------------------------
// Blocks are assigned a biome through BiomeManager's fiddled 3D zoom, not by a
// plain quart lookup: every biome check that goes through LevelReader.getBiome
// (the biome placement filter, matching_biome predicates) sees this result.
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x, n) { return ((x >>> n) | (x << (32 - n))) >>> 0; }

// SHA-256 of a single 8-byte little-endian long (Guava Hashing.sha256().hashLong).
function sha256LongLE(seed) {
  const msg = new Uint8Array(64);
  let s = BigInt.asUintN(64, BigInt(seed));
  for (let i = 0; i < 8; i++) { msg[i] = Number(s & 0xffn); s >>= 8n; }
  msg[8] = 0x80;
  msg[63] = 0x40; // message length in bits (64) big-endian
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) w[i] = ((msg[i * 4] << 24) | (msg[i * 4 + 1] << 16) | (msg[i * 4 + 2] << 8) | msg[i * 4 + 3]) >>> 0;
  for (let i = 16; i < 64; i++) {
    const a = w[i - 15], b = w[i - 2];
    const s0 = (rotr32(a, 7) ^ rotr32(a, 18) ^ (a >>> 3)) >>> 0;
    const s1 = (rotr32(b, 17) ^ rotr32(b, 19) ^ (b >>> 10)) >>> 0;
    w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
  }
  let a = 0x6a09e667, b = 0xbb67ae85, c = 0x3c6ef372, d = 0xa54ff53a;
  let e = 0x510e527f, g = 0x9b05688c, h = 0x1f83d9ab, k = 0x5be0cd19;
  for (let i = 0; i < 64; i++) {
    const S1 = (rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25)) >>> 0;
    const ch = ((e & g) ^ (~e & h)) >>> 0;
    const t1 = (k + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
    const S0 = (rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22)) >>> 0;
    const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
    const t2 = (S0 + maj) >>> 0;
    k = h; h = g; g = e; e = (d + t1) >>> 0;
    d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  const h0 = (0x6a09e667 + a) >>> 0, h1 = (0xbb67ae85 + b) >>> 0, h2 = (0x3c6ef372 + c) >>> 0, h3 = (0xa54ff53a + d) >>> 0;
  const h4 = (0x510e527f + e) >>> 0, h5 = (0x9b05688c + g) >>> 0, h6 = (0x1f83d9ab + h) >>> 0, h7 = (0x5be0cd19 + k) >>> 0;
  const dig = new Uint8Array(32);
  for (const [i, v] of [h0, h1, h2, h3, h4, h5, h6, h7].entries()) {
    dig[i * 4] = v >>> 24; dig[i * 4 + 1] = (v >>> 16) & 0xff; dig[i * 4 + 2] = (v >>> 8) & 0xff; dig[i * 4 + 3] = v & 0xff;
  }
  let out = 0n;
  for (let i = 7; i >= 0; i--) out = (out << 8n) | BigInt(dig[i]);
  return BigInt.asIntN(64, out);
}

// BiomeManager.obfuscateSeed: SHA-256 of the seed long, first 8 bytes as long.
export function obfuscateSeed263(seed) { return sha256LongLE(seed); }

// LinearCongruentialGenerator.next
function lcgNext263(rval, c) {
  return BigInt.asIntN(64, rval * (rval * 6364136223846793005n + 1442695040888963407n) + BigInt(c));
}

// BiomeManager.getFiddle
function getFiddle263(rval) {
  const m = ((rval >> 24n) % 1024n + 1024n) % 1024n;
  return (Number(m) / 1024 - 0.5) * 0.9;
}

function getFiddledDistance263(seed, xRandom, yRandom, zRandom, dx, dy, dz) {
  let rval = seed;
  rval = lcgNext263(rval, xRandom);
  rval = lcgNext263(rval, yRandom);
  rval = lcgNext263(rval, zRandom);
  rval = lcgNext263(rval, xRandom);
  rval = lcgNext263(rval, yRandom);
  rval = lcgNext263(rval, zRandom);
  const fiddleX = getFiddle263(rval);
  rval = lcgNext263(rval, seed);
  const fiddleY = getFiddle263(rval);
  rval = lcgNext263(rval, seed);
  const fiddleZ = getFiddle263(rval);
  const az = dz + fiddleZ, ay = dy + fiddleY, ax = dx + fiddleX;
  return az * az + ay * ay + ax * ax;
}
const PI_F = f(Math.PI);
const AIR = 0;

const floorDiv = (a, b) => Math.floor(a / b);
const chunkKey = (cx, cz) => cx + ',' + cz;

// ---- heightmap flag tables --------------------------------------------
// Heightmap predicates are per-state constants, so evaluate them once for all
// 35,723 states instead of per block, per column, per query. Bit i is the
// state id; the six 1-byte flags per state are the six Heightmap.Types in
// HM_TYPES order. Keyed by the block tag map, which is shared by every world.
const HM_TYPES = ['OCEAN_FLOOR_WG', 'WORLD_SURFACE_WG', 'OCEAN_FLOOR', 'WORLD_SURFACE',
  'MOTION_BLOCKING', 'MOTION_BLOCKING_NO_LEAVES'];
const HM_INDEX = Object.create(null);
for (let i = 0; i < HM_TYPES.length; i++) HM_INDEX[HM_TYPES[i]] = i;
const LEAF_BLOCKS = new Set(['oak_leaves', 'birch_leaves', 'spruce_leaves', 'jungle_leaves',
  'acacia_leaves', 'dark_oak_leaves', 'mangrove_leaves', 'cherry_leaves', 'pale_oak_leaves',
  'azalea_leaves', 'flowering_azalea_leaves']);
const hmFlagCache = new WeakMap();
let hmFlagsFlat = null;

function heightmapFlags(tags) {
  const count = stateCount263();
  const cached = tags ? hmFlagCache.get(tags) : hmFlagsFlat;
  if (cached && cached.length === count * 6) return cached;
  const f = new Uint8Array(count * 6);
  const motion = tags ? tags.get('minecraft:blocks_motion_in_heightmap') : null;
  const motionNoLeaves = tags ? tags.get('minecraft:blocks_motion_in_heightmap_no_leaves') : null;
  for (let s = 0; s < count; s++) {
    const b = blockForState(s);
    const name = b ? b.name : '';
    const air = isAir263(s) ? 1 : 0;
    const solid = b && b.boundingBox === 'block' && name !== 'water' && name !== 'lava' ? 1 : 0;
    const fluid = fluidNameAtState263(s) !== 'empty' ? 1 : 0;
    const motionHit = motion ? (b && motion.has(name) ? 1 : 0) : solid;
    const noLeavesHit = motionNoLeaves ? (b && motionNoLeaves.has(name) ? 1 : 0)
      : (LEAF_BLOCKS.has(name) ? 0 : solid);
    f[s * 6 + 0] = motionHit;
    f[s * 6 + 1] = air ? 0 : 1;
    f[s * 6 + 2] = motionHit;
    f[s * 6 + 3] = air ? 0 : 1;
    f[s * 6 + 4] = motionHit | fluid;
    f[s * 6 + 5] = noLeavesHit | fluid;
  }
  if (tags) hmFlagCache.set(tags, f); else hmFlagsFlat = f;
  return f;
}

// Mth.randomBetweenInclusive
function randomBetweenInclusive(rng, min, max) {
  return min + rng.nextInt(max - min + 1);
}

function resolveAnchor(anchor, minY, height, seaLevel) {
  if (anchor == null) throw new Error('anchor missing');
  if (typeof anchor === 'number') return anchor | 0;
  if ('absolute' in anchor) return anchor.absolute | 0;
  if ('above_bottom' in anchor) return minY + (anchor.above_bottom | 0);
  if ('below_top' in anchor) return minY + height - 1 - (anchor.below_top | 0);
  if ('relative_to_sea_level' in anchor) return seaLevel + (anchor.relative_to_sea_level | 0);
  throw new Error('unknown vertical anchor ' + JSON.stringify(anchor));
}

function sampleHeight(provider, rng, ctx) {
  const min = resolveAnchor(provider.min_inclusive, ctx.minY, ctx.height, ctx.seaLevel);
  const max = resolveAnchor(provider.max_inclusive, ctx.minY, ctx.height, ctx.seaLevel);
  if (min > max) return min;
  switch (provider.type) {
    case 'minecraft:constant': return min;
    case 'minecraft:uniform':
      return randomBetweenInclusive(rng, min, max);
    case 'minecraft:trapezoid': {
      const range = max - min;
      const plateau = provider.plateau | 0;
      if (plateau >= range) return randomBetweenInclusive(rng, min, max);
      const plateauStart = Math.floor((range - plateau) / 2);
      const plateauEnd = range - plateauStart;
      return min + randomBetweenInclusive(rng, 0, plateauEnd) + randomBetweenInclusive(rng, 0, plateauStart);
    }
    case 'minecraft:very_biased_to_bottom': {
      const inner = (provider.inner ?? 1) | 0;
      if (max - min - inner + 1 <= 0) return min;
      const upper = min + inner + rng.nextInt(max - (min + inner) + 1);
      const biased = min + rng.nextInt(upper - min);
      return min + rng.nextInt(biased - min + inner);
    }
    case 'minecraft:biased_to_bottom': {
      const inner = (provider.inner ?? 1) | 0;
      if (max - min - inner + 1 <= 0) return min;
      const limit = rng.nextInt(max - min - inner + 1);
      return rng.nextInt(limit + inner) + min;
    }
    default: throw new Error('height provider ' + provider.type);
  }
}

function sampleIntProvider(provider, rng) {
  if (typeof provider === 'number') return provider | 0;
  // Fields typed as `UniformInt` in vanilla (e.g. CherryTrunkPlacer's
  // branch_start_offset_from_top) serialise without a "type" discriminator.
  const type = provider.type || (provider.min_inclusive !== undefined || provider.min !== undefined ? 'minecraft:uniform' : 'minecraft:constant');
  switch (type) {
    case 'minecraft:constant': return provider.value | 0;
    case 'minecraft:uniform': {
      const min = provider.min_inclusive | 0, max = provider.max_inclusive | 0;
      return min + rng.nextInt(max - min + 1);
    }
    case 'minecraft:clamped': {
      const v = sampleIntProvider(provider.source, rng);
      return Math.max(provider.min_inclusive | 0, Math.min(provider.max_inclusive | 0, v));
    }
    case 'minecraft:clamped_normal': {
      const min = (provider.min_inclusive ?? provider.min) | 0;
      const max = (provider.max_inclusive ?? provider.max) | 0;
      const mean = Number(provider.mean ?? 0);
      const dev = Number(provider.deviation ?? 1);
      const u1 = Math.max(1e-12, rng.nextDouble());
      const u2 = rng.nextDouble();
      const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      const v = mean + z * dev;
      return Math.max(min, Math.min(max, Math.round(v))) | 0;
    }
    case 'minecraft:biased_to_bottom': {
      const min = (provider.min_inclusive ?? provider.min) | 0;
      const max = (provider.max_inclusive ?? provider.max) | 0;
      const inner = (provider.inner ?? 1) | 0;
      if (max - min - inner + 1 <= 0) return min;
      const limit = rng.nextInt(max - min - inner + 1);
      return rng.nextInt(limit + inner) + min;
    }
    case 'minecraft:very_biased_to_bottom': {
      const min = (provider.min_inclusive ?? provider.min) | 0;
      const max = (provider.max_inclusive ?? provider.max) | 0;
      const inner = (provider.inner ?? 1) | 0;
      if (max - min - inner + 1 <= 0) return min;
      const upper = min + rng.nextInt(max - (min + inner) + 1);
      const biased = min + rng.nextInt(upper - min);
      return min + rng.nextInt(biased - min + inner);
    }
    case 'minecraft:trapezoid': {
      // 26.3 TrapezoidInt: min/max field names; triangle form draws
      // nextInt(max+1) - nextInt(max+1) when plateau == 0 and max == -min.
      const min = (provider.min ?? provider.min_inclusive) | 0;
      const max = (provider.max ?? provider.max_inclusive) | 0;
      const plateau = provider.plateau | 0;
      if (plateau === 0 && max === -min) return rng.nextInt(max + 1) - rng.nextInt(max + 1);
      const range = max - min;
      if (plateau === range) return min + rng.nextInt(range + 1);
      const plateauStart = Math.floor((range - plateau) / 2);
      const plateauEnd = range - plateauStart;
      return min + rng.nextInt(plateauEnd + 1) + rng.nextInt(plateauStart + 1);
    }
    case 'minecraft:weighted_list': {
      let total = 0;
      for (const e of provider.distribution) total += e.weight | 0;
      let pick = rng.nextInt(total);
      for (const e of provider.distribution) {
        pick -= e.weight | 0;
        if (pick < 0) return sampleIntProvider(e.data, rng);
      }
      return 0;
    }
    default: throw new Error('int provider ' + type);
  }
}

// ---- tags -------------------------------------------------------------

export function loadBlockTags263(rawTags, blockNames) {
  // rawTags: Map fullTagName -> values[] ('minecraft:stone' or '#minecraft:tag')
  const resolved = new Map();
  const nameSet = new Set(blockNames);
  const resolve = (tag, seen = new Set()) => {
    if (resolved.has(tag)) return resolved.get(tag);
    if (seen.has(tag)) return new Set();
    seen.add(tag);
    const out = new Set();
    for (const v of rawTags.get(tag) || []) {
      if (v.startsWith('#')) {
        for (const b of resolve(v.slice(1), seen)) out.add(b);
      } else {
        const name = v.replace(/^minecraft:/, '');
        if (nameSet.has(name)) out.add(name);
      }
    }
    resolved.set(tag, out);
    return out;
  };
  for (const tag of rawTags.keys()) resolve(tag);
  return resolved;
}

function stateTag(state, tags, tagName) {
  const block = blockForState(state);
  if (!block) return false;
  return (tags.get(tagName) || new Set()).has(block.name);
}

// ---- Java-compatible helpers -----------------------------------------


// net.minecraft.world.level.levelgen.synth.SimplexNoise (2D), including the
// permutation shuffle and the 16-entry gradient table. BIOME_INFO_NOISE is a
// SimplexNoise over WorldgenRandom(LegacyRandomSource(2345)) with discardNoiseOffset.
const SIMPLEX_GRADIENT = [
  [1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0],
  [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1],
  [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1],
  [1, 1, 0], [0, -1, 1], [-1, 1, 0], [0, -1, -1],
];
const SQRT_3 = Math.sqrt(3);
const SIMPLEX_F2 = 0.5 * (SQRT_3 - 1);
const SIMPLEX_G2 = (3 - SQRT_3) / 6;

class SimplexNoise263 {
  constructor(random) {
    // GradientNoise(random, 0.0): offsets consume three nextDouble() draws
    // but are multiplied by zero.
    this.offsetX = random.nextDouble() * 0.0;
    this.offsetY = random.nextDouble() * 0.0;
    this.offsetZ = random.nextDouble() * 0.0;
    this.perms = new Uint8Array(256);
    for (let i = 0; i < 256; i++) this.perms[i] = i;
    for (let i = 0; i < 256; i++) {
      const offset = random.nextInt(256 - i);
      const tmp = this.perms[i];
      this.perms[i] = this.perms[offset + i];
      this.perms[offset + i] = tmp;
    }
  }
  permute(x) { return this.perms[x & 0xFF] & 0xFF; }
  get(xin0, yin0) {
    const xin = xin0 + this.offsetX, yin = yin0 + this.offsetY;
    const s = (xin + yin) * SIMPLEX_F2;
    const i = Math.floor(xin + s);
    const j = Math.floor(yin + s);
    const t = (i + j) * SIMPLEX_G2;
    const X0 = i - t, Y0 = j - t;
    const x0 = xin - X0, y0 = yin - Y0;
    let i1, j1;
    if (x0 > y0) { i1 = 1; j1 = 0; } else { i1 = 0; j1 = 1; }
    const x1 = x0 - i1 + SIMPLEX_G2, y1 = y0 - j1 + SIMPLEX_G2;
    const x2 = x0 - 1 + 2 * SIMPLEX_G2, y2 = y0 - 1 + 2 * SIMPLEX_G2;
    const ii = i & 0xFF, jj = j & 0xFF;
    const gi0 = this.permute(ii + this.permute(jj)) % 12;
    const gi1 = this.permute(ii + i1 + this.permute(jj + j1)) % 12;
    const gi2 = this.permute(ii + 1 + this.permute(jj + 1)) % 12;
    const corner = (gi, x, y) => {
      let t0 = 0.5 - x * x - y * y;
      if (t0 < 0) return 0;
      t0 *= t0;
      const g = SIMPLEX_GRADIENT[gi];
      return t0 * t0 * (g[0] * x + g[1] * y);
    };
    return f(70 * (corner(gi0, x0, y0) + corner(gi1, x1, y1) + corner(gi2, x2, y2)));
  }
}

let BIOME_INFO_NOISE = null;
export function biomeInfoNoise263() {
  if (!BIOME_INFO_NOISE) BIOME_INFO_NOISE = new SimplexNoise263(new JavaRandom(2345));
  return BIOME_INFO_NOISE;
}

// Mth.floorDiv is used for negative chunk coordinates everywhere.
export const floorDiv263 = floorDiv;

// RuleTest subset for ore targets.
function testRule(rule, state, x, y, z, tags) {
  switch (rule.predicate_type) {
    case 'minecraft:tag_match': return stateTag(state, tags, rule.tag);
    case 'minecraft:block_match': return (blockForState(state)?.name) === String(rule.block).replace(/^minecraft:/, '');
    case 'minecraft:height_match': {
      const min = rule.min_inclusive ?? -Infinity, max = rule.max_inclusive ?? Infinity;
      return y >= min && y <= max;
    }
    case 'minecraft:all_of': return rule.rules.every((r) => testRule(r, state, x, y, z, tags));
    case 'minecraft:any_of': return rule.rules.some((r) => testRule(r, state, x, y, z, tags));
    case 'minecraft:not': return !testRule(rule.rule, state, x, y, z, tags);
    default: throw new Error('rule test ' + rule.predicate_type);
  }
}

// ---- world neighbourhood ----------------------------------------------

const OCEAN_FLOOR_TAG = 'minecraft:blocks_motion_in_heightmap';
const WATER_FLUID_BLOCKS = new Set(['water', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);

// Vanilla fluid state test for the fluids used by worldgen predicates.
function fluidNameAt263(world, x, y, z) {
  const block = blockForState(world.stateAt(x, y, z));
  if (!block) return 'empty';
  if (WATER_FLUID_BLOCKS.has(block.name)) return 'water';
  if (block.name === 'lava') return 'lava';
  return 'empty';
}

// ---- block predicates -------------------------------------------------

function isSolidBlock263(state) {
  return blockForState(state)?.boundingBox === 'block';
}

// BlockBehaviour.BlockStateBase.blocksMotion(): air and fluids don't, most
// collision blocks do. Our registry only carries bounding boxes, which is an
// exact proxy for every block the current feature set tests.
function blocksMotion263(state) {
  if (isAir263(state)) return false;
  const b = blockForState(state);
  if (!b) return false;
  if (b.name === 'water' || b.name === 'lava') return false;
  return b.boundingBox === 'block';
}

function isFaceSturdy263(world, x, y, z) {
  return isSolidBlock263(world.stateAt(x, y, z));
}

// Name lists resolve to a per-state membership table once (cached on the list
// array), so a placement filter test is one array read instead of a name loop.
const nameListTables = new WeakMap();
// Fill 1 for every state of a block by name, straight from its state range:
// a 35,723-state scan per list would cost ~1 ms each and lists are many.
function fillBlockName(tab, name) {
  const r = stateRange263(name);
  if (r) tab.fill(1, r.start, r.start + r.count);
}

function nameListTable(list, tags) {
  let e = nameListTables.get(list);
  if (e && e.tags === tags) return e.tab;
  const tab = new Uint8Array(stateCount263());
  for (let n of list) {
    n = String(n);
    if (n.startsWith('#')) {
      const set = tags && tags.get(n.slice(1));
      if (set) for (const bn of set) fillBlockName(tab, bn);
      continue;
    }
    fillBlockName(tab, n.replace(/^minecraft:/, ''));
  }
  nameListTables.set(list, { tags, tab });
  return tab;
}

function blockNameInList263(state, list, tags) {
  return nameListTable(list, tags)[state] === 1;
}

// `pred.blocks` may be a bare name; normalise once per predicate object.
const predNames = new WeakMap();
function predicateNames(pred) {
  let names = predNames.get(pred);
  if (!names) {
    names = Array.isArray(pred.blocks) ? pred.blocks : [pred.blocks];
    predNames.set(pred, names);
  }
  return names;
}

// BlockPredicate used by placement filters and lake/vegetation configs.
function testBlockPredicate263(pred, world, pos, tags) {
  if (!pred) return true;
  const off = pred.offset || [0, 0, 0];
  const x = pos.x + (off[0] | 0), y = pos.y + (off[1] | 0), z = pos.z + (off[2] | 0);
  switch (pred.type) {
    case 'minecraft:true': return true;
    case 'minecraft:false': return false;
    case 'minecraft:matching_blocks':
      return nameListTable(predicateNames(pred), world.tags)[world.stateAt(x, y, z)] === 1;
    case 'minecraft:matching_block_tag':
      return stateTag(world.stateAt(x, y, z), world.tags, String(pred.tag).replace(/^#/, ''));
    case 'minecraft:matching_fluids': {
      const fluid = fluidNameAt263(world, x, y, z);
      const names = Array.isArray(pred.fluids) ? pred.fluids : [pred.fluids];
      return names.some((n) => fluid === String(n).replace(/^minecraft:/, ''));
    }
    case 'minecraft:solid': return isSolidBlock263(world.stateAt(x, y, z));
    case 'minecraft:has_sturdy_face': {
      if (!isFaceSturdy263(world, x, y, z)) return false;
      // The registry has no per-face shapes; every full block answers all faces.
      return true;
    }
    case 'minecraft:inside_world_bounds':
      return !world.isOutsideBuildHeight(y) && world.inWorld(x, z);
    case 'minecraft:replaceable':
      return !isSolidBlock263(world.stateAt(x, y, z));
    case 'minecraft:would_survive': {
      const s = pred.state;
      let name, props;
      if (typeof s === 'string') {
        name = s.replace(/^minecraft:/, '');
      } else if (s && typeof s === 'object') {
        const nm = s.id || s.Name || s.state?.Name || s.state?.id;
        if (!nm) return false;
        name = String(nm).replace(/^minecraft:/, '');
        props = s.properties || s.Properties;
      } else {
        return false;
      }
      const state = props ? stateWith263(name, props) : defaultState263(name);
      return canSurvive263(world, state, { x, y, z });
    }
    case 'minecraft:unobstructed':
      return true;
    case 'minecraft:matching_biomes': {
      const names = Array.isArray(pred.biomes) ? pred.biomes : [pred.biomes];
      const here = world.biomeAtFuzzed(x, y, z);
      return names.some((n) => here === String(n).replace(/^minecraft:/, 'minecraft:'));
    }
    case 'minecraft:all_of': return (pred.predicates || []).every((p) => testBlockPredicate263(p, world, pos, tags));
    case 'minecraft:any_of': return (pred.predicates || []).some((p) => testBlockPredicate263(p, world, pos, tags));
    case 'minecraft:not': return !testBlockPredicate263(pred.predicate, world, pos, tags);
    case 'minecraft:volume_match': {
      const mn = pred.min || [0, 0, 0], mx = pred.max || [0, 0, 0];
      for (let py = y + (mn[1] | 0); py <= y + (mx[1] | 0); py++) {
        for (let pz = z + (mn[2] | 0); pz <= z + (mx[2] | 0); pz++) {
          for (let px = x + (mn[0] | 0); px <= x + (mx[0] | 0); px++) {
            if (!testBlockPredicate263(pred.match, world, { x: px, y: py, z: pz }, tags)) return false;
          }
        }
      }
      return true;
    }
    default: throw new Error('block predicate ' + pred.type);
  }
}

// ---- block state providers --------------------------------------------

function weightedPickIdx(rng, weights) {
  let total = 0;
  for (const w of weights) total += w;
  let roll = rng.nextInt(total);
  for (let i = 0; i < weights.length; i++) {
    roll -= weights[i];
    if (roll < 0) return i;
  }
  return weights.length - 1;
}

function withProperty263(state, prop, value) {
  const block = blockForState(state);
  if (!block) throw new Error('withProperty: no block for state ' + state);
  const props = {};
  for (const p of properties263(block.name) || []) props[p.name] = valueOfState263(state, p.name);
  props[prop] = String(value);
  return stateWith263(block.name, props);
}

function rotateState263(state, dir) {
  const steps = { north: 0, east: 1, south: 2, west: 3 }[dir] ?? 0;
  if (!steps) return state;
  const b = blockForState(state);
  if (!b) return state;
  const props = {};
  for (const p of properties263(b.name) || []) props[p.name] = valueOfState263(state, p.name);
  if ('facing' in props) {
    const order = ['north', 'east', 'south', 'west'];
    const i = order.indexOf(props.facing);
    if (i >= 0) props.facing = order[(i + steps) % 4];
  }
  if ('axis' in props && (props.axis === 'x' || props.axis === 'z') && steps % 2 === 1) {
    props.axis = props.axis === 'x' ? 'z' : 'x';
  }
  return stateWith263(b.name, props);
}

// BlockStateProvider: direct {id, properties}, weighted, randomized_int,
// rule_based (disk), and the simple_state_provider wrapper. Anything else
// (noise providers) is only used by trees, handled there.
function stateFromProvider263(provider, world, rng, pos, stateFor) {
  if (provider == null) return null;
  if (typeof provider === 'string') {
    const id = provider.startsWith('minecraft:') ? provider : 'minecraft:' + provider;
    const named = world?.providers?.get(id);
    if (named) return stateFromProvider263(named, world, rng, pos, stateFor);
    return stateFor(id.replace(/^minecraft:/, ''));
  }
  if (provider.id) {
    const name = String(provider.id).replace(/^minecraft:/, '');
    return provider.properties ? stateWith263(name, provider.properties) : stateFor(name);
  }
  switch (provider.type) {
    case 'minecraft:simple_state_provider':
      return stateFromProvider263(provider.state, world, rng, pos, stateFor);
    case 'minecraft:weighted_state_provider':
    case 'minecraft:weighted': {
      const entries = provider.entries || [];
      const idx = weightedPickIdx(rng, entries.map((e) => e.weight | 0));
      return stateFromProvider263(entries[idx].data, world, rng, pos, stateFor);
    }
    case 'minecraft:randomized_int_state_provider':
    case 'minecraft:randomized_int': {
      const base = stateFromProvider263(provider.source, world, rng, pos, stateFor);
      if (base == null) return null;
      const value = sampleIntProvider(provider.values, rng);
      return withProperty263(base, provider.property, value);
    }
    case 'minecraft:rule_based_state_provider':
    case 'minecraft:rule_based': {
      for (const rule of provider.rules || []) {
        if (!testBlockPredicate263(rule.if_true, world, pos)) continue;
        const state = stateFromProvider263(rule.then, world, rng, pos, stateFor);
        if (state != null) return state;
      }
      return provider.fallback ? stateFromProvider263(provider.fallback, world, rng, pos, stateFor) : null;
    }
    case 'minecraft:random_block': {
      const blocks = provider.blocks;
      const names = [];
      const add = (v) => {
        if (typeof v !== 'string') return;
        if (v.startsWith('#')) {
          const set = world?.tags?.get(v.slice(1));
          if (set) for (const n of set) names.push(n);
        } else names.push(v.replace(/^minecraft:/, ''));
      };
      if (Array.isArray(blocks)) for (const b of blocks) add(b);
      else add(blocks);
      if (!names.length) return null;
      names.sort();
      return stateFor(names[rng.nextInt(names.length)]);
    }
    case 'minecraft:rotated': {
      const base = stateFromProvider263(provider.state, world, rng, pos, stateFor);
      if (base == null) return null;
      return rotateState263(base, provider.direction || 'north');
    }
    default:
      return null;
  }
}

const nowMsFeat = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

export class FeatureWorld263 {
  constructor({ chunks, minY, height, tags, providers, biomeTags, biomeZoomSeed }) {
    this.chunks = chunks;         // Map "cx,cz" -> { blocks: Uint16Array, biomes: Uint8Array, cx, cz }
    this.minY = minY;
    this.height = height;
    this.tags = tags;
    this.providers = providers || new Map(); // registry block_state_provider id -> json
    this.biomeTags = biomeTags || null;      // tag id -> Set of biome names (no namespace)
    this.biomeZoomSeed = BigInt.asIntN(64, BigInt(biomeZoomSeed ?? 0));
    this.heights = new Map();     // "x,z" -> first available OCEAN_FLOOR_WG
    this._hm = new WeakMap();     // chunk -> 6 heightmap arrays (this pass only)
    // Write counter for the per-feature-step profiler. Off by default so the
    // shipped path pays nothing.
    this.countWrites = false;
    this.writes = 0;
    // Block-entity records emitted by template-backed features (for example
    // the desert well's suspicious sand loot). Keyed by chunk, then position.
    this.featureRecords = new Map();
  }

  /** BiomeManager.getBiome: fiddled 3D zoom of the surrounding quart corners. */
  biomeIdAtFuzzed(x, y, z) {
    const ax = x - 2, ay = y - 2, az = z - 2;
    const px = ax >> 2, py = ay >> 2, pz = az >> 2;
    // The corner search is pure i64/f64 math: the core does it when loaded,
    // with the BigInt twin as the fallback.
    if (this._fuzzApi === undefined) {
      const api = mcrsSync();
      if (api && typeof api.d263Fuzz === 'function') {
        this._fuzzApi = api;
        this._fuzzLo = Number(this.biomeZoomSeed & 0xffffffffn);
        this._fuzzHi = Number((this.biomeZoomSeed >> 32n) & 0xffffffffn);
      } else {
        this._fuzzApi = null;
      }
    }
    let bestI;
    if (this._fuzzApi) {
      bestI = this._fuzzApi.d263Fuzz(this._fuzzLo, this._fuzzHi, x, y, z);
    } else {
      const fx = (ax & 3) / 4, fy = (ay & 3) / 4, fz = (az & 3) / 4;
      let best = Infinity;
      bestI = 0;
      for (let i = 0; i < 8; i++) {
        const xEven = (i & 4) === 0, yEven = (i & 2) === 0, zEven = (i & 1) === 0;
        const d = getFiddledDistance263(
          this.biomeZoomSeed,
          xEven ? px : px + 1, yEven ? py : py + 1, zEven ? pz : pz + 1,
          xEven ? fx : fx - 1, yEven ? fy : fy - 1, zEven ? fz : fz - 1,
        );
        if (d < best) { best = d; bestI = i; }
      }
    }
    const qx = (bestI & 4) === 0 ? px : px + 1;
    const qy = (bestI & 2) === 0 ? py : py + 1;
    const qz = (bestI & 1) === 0 ? pz : pz + 1;
    return this.biomeIdAtQuart(qx, qy, qz);
  }

  biomeIdAtQuart(qx, qy, qz) {
    const c = this.chunks.get(chunkKey(floorDiv(qx, 4), floorDiv(qz, 4)));
    if (!c) return 0;
    const by = qy * 4;
    if (by < this.minY || by >= this.minY + this.height) return 0;
    const sy = floorDiv(by - this.minY, 16);
    const lx = qx & 3, ly = ((by - this.minY) & 15) >> 2, lz = qz & 3;
    return c.biomes[((sy * 4 + ly) * 4 + lz) * 4 + lx] | 0;
  }

  biomeAtFuzzed(x, y, z) {
    const b = getBiome263(this.biomeIdAtFuzzed(x, y, z));
    return b ? 'minecraft:' + b.name : 'minecraft:plains';
  }

  biomeHasTag(x, y, z, tag) {
    if (!this.biomeTags) return false;
    const b = getBiome263(this.biomeIdAt(x, y, z));
    const set = this.biomeTags.get(tag);
    return !!b && !!set && set.has(b.name);
  }

  /** LevelReader.getBiome semantics: BiomeManager's fiddled zoom. */
  biomeHasTagFuzzed(x, y, z, tag) {
    if (!this.biomeTags) return false;
    const b = getBiome263(this.biomeIdAtFuzzed(x, y, z));
    const set = this.biomeTags.get(tag);
    return !!b && !!set && set.has(b.name);
  }

  // Chunk lookup with a one-entry cache: feature loops read the same chunk
  // block after block, and every miss costs a string key + Map probe.
  chunkAt(x, z) {
    const cx = x >> 4, cz = z >> 4;
    if (this._lcx === cx && this._lcz === cz) return this._lastChunk;
    const c = this.chunks.get(cx + ',' + cz);
    // Only a hit is cached: a miss may still be generated later (the world's
    // chunk map generates its outer ring on demand), and a cached miss would
    // hide that chunk from a later read.
    if (c !== undefined) { this._lcx = cx; this._lcz = cz; this._lastChunk = c; }
    return c;
  }

  stateAt(x, y, z) {
    if (y < this.minY || y >= this.minY + this.height) return AIR;
    const c = this.chunkAt(x, z);
    if (!c) return AIR;
    return c.blocks[(x & 15) + ((z & 15) << 4) + ((y - this.minY) << 8)] | 0;
  }

  // Presence test only: it must NOT trigger the lazy ring generation that a
  // read does (LevelReader.hasChunkAt does not load anything).
  inWorld(x, z) { return this.chunks.has((x >> 4) + ',' + (z >> 4)); }

  isOutsideBuildHeight(y) { return y < this.minY || y >= this.minY + this.height; }

  ensureCanWrite(x, y, z) {
    return !this.isOutsideBuildHeight(y) && this.inWorld(x, z);
  }

  blockAt(x, y, z) { return blockForState(this.stateAt(x, y, z)); }

  isEmptyBlock(x, y, z) { return isAir263(this.stateAt(x, y, z)); }

  /** Heightmap.Types predicates (26.3: tag-driven, WG variants share them). */
  heightmapMatches(state, type) {
    const names = (tag) => (this.tags && this.tags.get(tag)) || null;
    const isTagged = (tag) => {
      const set = names(tag);
      if (!set) return null;
      const b = blockForState(state);
      return !!b && set.has(b.name);
    };
    switch (type) {
      case 'WORLD_SURFACE':
      case 'WORLD_SURFACE_WG':
        return !isAir263(state);
      case 'MOTION_BLOCKING': {
        const t = isTagged('minecraft:blocks_motion_in_heightmap');
        return (t === null ? blocksMotion263(state) : t) || fluidNameAtState263(state) !== 'empty';
      }
      case 'MOTION_BLOCKING_NO_LEAVES': {
        const t = isTagged('minecraft:blocks_motion_in_heightmap_no_leaves');
        return (t === null ? blocksMotion263(state) : t) || fluidNameAtState263(state) !== 'empty';
      }
      default: { // OCEAN_FLOOR / OCEAN_FLOOR_WG
        const t = isTagged('minecraft:blocks_motion_in_heightmap');
        return t === null ? blocksMotion263(state) : t;
      }
    }
  }

  // One typed-array heightmap per chunk and type, built with a tight scan and
  // a per-state flag table. The old per-column Map with string keys rebuilt the
  // key on every miss and allocated a closure per scanned block.
  heightAt(x, z, type = 'OCEAN_FLOOR_WG') {
    const ti = HM_INDEX[type] === undefined ? 0 : HM_INDEX[type];
    const chunk = this.chunkAt(x, z);
    // A column whose chunk is absent keeps the old answer (minY) for the rest
    // of the pass, exactly like the old per-(type,x,z) cache: a chunk that
    // appears later must not change it.
    if (!chunk) {
      if (!this._missHeights) this._missHeights = new Map();
      const mk = ti + '|' + x + ',' + z;
      const hi = this._missHeights.get(mk);
      if (hi !== undefined) return hi;
      this._missHeights.set(mk, this.minY);
      return this.minY;
    }
    // Cache per world: the WG heightmaps are frozen for one decoration pass,
    // so a later pass (a new FeatureWorld on the same chunk object) must not
    // reuse the earlier values.
    let per = this._hm.get(chunk);
    if (!per) {
      per = { vals: [null, null, null, null, null, null], ok: [null, null, null, null, null, null] };
      this._hm.set(chunk, per);
    }
    let vals = per.vals[ti];
    if (!vals) { vals = per.vals[ti] = new Uint16Array(256); per.ok[ti] = new Uint8Array(256); }
    const col = ((z & 15) << 4) | (x & 15);
    if (!per.ok[ti][col]) {
      vals[col] = this.scanColumn(chunk, ti, x, z);
      per.ok[ti][col] = 1;
    }
    return this.minY + vals[col];
  }

  // One column, top down. The heightmap is primed per column on its first
  // query, exactly like the old per-(type,x,z) cache: a write between two
  // columns' first queries must be seen by the later column only.
  scanColumn(chunk, ti, x, z) {
    if (!this._hmFlags) this._hmFlags = heightmapFlags(this.tags);
    const flags = this._hmFlags;
    const blocks = chunk.blocks;
    const base = (x & 15) + ((z & 15) << 4);
    for (let i = this.height - 1; i >= 0; i--) {
      if (flags[(blocks[base + (i << 8)] | 0) * 6 + ti]) return i + 1;
    }
    return 0;
  }

  setState(x, y, z, state) {
    if (!this.ensureCanWrite(x, y, z)) return false;
    const c = this.chunkAt(x, z);
    if (this.countWrites) this.writes++;
    c._dirty = true;
    c.blocks[(x & 15) + ((z & 15) << 4) + ((y - this.minY) << 8)] = state;
    // ChunkStatus.FEATURES only updates FINAL_HEIGHTMAPS (OCEAN_FLOOR,
    // WORLD_SURFACE, MOTION_BLOCKING, MOTION_BLOCKING_NO_LEAVES) on a write.
    // The WG heightmaps are primed lazily on their first query and then stay
    // frozen for the rest of feature generation, so they must NOT be dropped.
    // A write only drops the cached FINAL maps; the next query rebuilds them
    // from the blocks (same values the old delete-and-rescan produced).
    const hm = this._hm.get(c);
    if (hm) {
      const col = (x & 15) + ((z & 15) << 4);
      for (let ti = 2; ti <= 5; ti++) if (hm.ok[ti]) hm.ok[ti][col] = 0;
    }
    return true;
  }

  // The Rust feature stage wrote to a chunk: drop its FINAL heightmaps, the
  // same invalidation setState does per column. Clearing every column of the
  // chunk gives the same values (an unwritten column rescans to itself).
  invalidateFinal(chunk) {
    const hm = this._hm.get(chunk);
    if (!hm) return;
    for (let ti = 2; ti <= 5; ti++) if (hm.ok[ti]) hm.ok[ti].fill(0);
  }

  biomeIdAt(x, y, z) {
    const c = this.chunkAt(x, z);
    if (!c || y < this.minY || y >= this.minY + this.height) return 0;
    const sy = floorDiv(y - this.minY, 16);
    const qx = (x & 15) >> 2, qy = ((y - this.minY) & 15) >> 2, qz = (z & 15) >> 2;
    return c.biomes[((sy * 4 + qy) * 4 + qz) * 4 + qx] | 0;
  }

  // Biome.warmEnoughToRain without the height adjustment (worldgen checks are
  // at or below sea level + 17 for every lake/spring in the current set).
  shouldFreeze(x, y, z) {
    const b = getBiome263(this.biomeIdAt(x, y, z));
    if (!b) return false;
    let temp = b.temperature;
    if (b.temperature_modifier === 'frozen') {
      const noise = biomeInfoNoise263();
      const large = 0; // FROZEN_TEMPERATURE_NOISE only matters for frozen biomes
      const edge = noise.get(x * 0.2, z * 0.2);
      if (large + edge < 0.3 && noise.get(x * 0.09, z * 0.09) < 0.8) temp = 0.2;
    }
    return temp < 0.15;
  }

  biomeAt(x, y, z) {
    const b = getBiome263(this.biomeIdAt(x, y, z));
    return b ? 'minecraft:' + b.name : 'minecraft:plains';
  }

  /** Record block-entity NBT from a template-backed feature into its chunk. */
  recordFeatureBlockEntity(x, y, z, block, nbt) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const cx = floorDiv(x, 16), cz = floorDiv(z, 16);
    if (!this.chunks.has(cx + ',' + cz)) return;
    const key = cx + ',' + cz;
    let bucket = this.featureRecords.get(key);
    if (!bucket) { bucket = new Map(); this.featureRecords.set(key, bucket); }
    const pk = (x | 0) + ',' + (y | 0) + ',' + (z | 0);
    bucket.set(pk, {
      x: x | 0, y: y | 0, z: z | 0,
      block: String(block || '').replace(/^minecraft:/, ''),
      nbt: plainFeatureNbt(nbt),
    });
  }

  /** Take the block-entity records assigned to chunk (cx, cz). */
  takeFeatureBlockEntities(cx, cz) {
    const key = cx + ',' + cz;
    const bucket = this.featureRecords.get(key);
    if (!bucket || !bucket.size) return [];
    this.featureRecords.delete(key);
    return [...bucket.values()];
  }
}

// Structured-clone/save-safe NBT copy for feature block-entity records.
function plainFeatureNbt(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'bigint') {
    return (v >= -9007199254740991n && v <= 9007199254740991n) ? Number(v) : v.toString();
  }
  if (typeof v !== 'object') return v;
  if (depth > 32) return null;
  if (ArrayBuffer.isView(v)) return Array.from(v, (x) => plainFeatureNbt(x, depth + 1));
  if (Array.isArray(v)) return v.map((x) => plainFeatureNbt(x, depth + 1));
  const out = {};
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (x === undefined) continue;
    out[k] = plainFeatureNbt(x, depth + 1);
  }
  return out;
}

// Heightmap.Types predicates. WG variants use the same predicates during
// worldgen; OCEAN_FLOOR is blocksMotion, WORLD_SURFACE is !isAir.
function heightmapMatches263(state, type) {
  switch (type) {
    case 'WORLD_SURFACE':
    case 'WORLD_SURFACE_WG':
      return !isAir263(state);
    case 'MOTION_BLOCKING':
      return blocksMotion263(state) || fluidNameAtState263(state) !== 'empty';
    case 'MOTION_BLOCKING_NO_LEAVES': {
      const b = blockForState(state);
      if (b && (b.name === 'oak_leaves' || b.name === 'birch_leaves' || b.name === 'spruce_leaves'
        || b.name === 'jungle_leaves' || b.name === 'acacia_leaves' || b.name === 'dark_oak_leaves'
        || b.name === 'mangrove_leaves' || b.name === 'cherry_leaves' || b.name === 'pale_oak_leaves'
        || b.name === 'azalea_leaves' || b.name === 'flowering_azalea_leaves')) return false;
      return blocksMotion263(state) || fluidNameAtState263(state) !== 'empty';
    }
    default: // OCEAN_FLOOR(_WG)
      return blocksMotion263(state);
  }
}

function fluidNameAtState263(state) {
  const b = blockForState(state);
  if (!b) return 'empty';
  if (WATER_FLUID_BLOCKS.has(b.name)) return 'water';
  if (b.name === 'lava') return 'lava';
  return 'empty';
}

// ---- FeatureSorter order ----------------------------------------------

// Reconstruct the per-step global PlacedFeature order exactly like
// FeatureSorter.buildFeaturesPerStep: assign indices in biome-source order,
// build the sequence graph, then DFS post-order reversed, filtered per step.
export function buildFeatureOrder263(biomeOrder, biomeFeatures) {
  const index = new Map();
  let next = 0;
  const perStepMax = Math.max(...biomeOrder.map((b) => (biomeFeatures[b] || []).length), 0);
  const edges = new Map(); // key -> Set(keys), comparator applied at traversal
  const keyOf = (i, step, id) => step + '|' + i + '|' + id;
  const meta = new Map();
  for (const biome of biomeOrder) {
    const lists = biomeFeatures[biome] || [];
    const seq = [];
    for (let step = 0; step < lists.length; step++) {
      for (const id of lists[step]) {
        if (!index.has(id)) index.set(id, next++);
        seq.push(keyOf(index.get(id), step, id));
        meta.set(keyOf(index.get(id), step, id), { i: index.get(id), step, id });
      }
    }
    for (let i = 0; i < seq.length - 1; i++) {
      if (!edges.has(seq[i])) edges.set(seq[i], new Set());
      edges.get(seq[i]).add(seq[i + 1]);
    }
    for (const k of seq) if (!edges.has(k)) edges.set(k, new Set());
  }
  const cmp = (a, b) => {
    const A = meta.get(a), B = meta.get(b);
    return A.step - B.step || A.i - B.i;
  };
  const sortedKeys = [...edges.keys()].sort(cmp);
  const discovered = new Set();
  const visiting = new Set();
  const out = [];
  const dfs = (k) => {
    if (discovered.has(k)) return;
    if (visiting.has(k)) throw new Error('feature order cycle');
    visiting.add(k);
    for (const n of [...edges.get(k)].sort(cmp)) dfs(n);
    visiting.delete(k);
    discovered.add(k);
    out.push(k);
  };
  for (const k of sortedKeys) dfs(k);
  out.reverse();
  const steps = [];
  for (let step = 0; step < perStepMax; step++) {
    steps.push(out.filter((k) => meta.get(k).step === step).map((k) => meta.get(k).id));
  }
  return steps;
}

// ---- placement modifiers ----------------------------------------------

function modifyOnce(mod, ctx, rng, pos, out) {
  if (ctx.stats) ctx.stats['mod:' + mod.type + ':call'] = (ctx.stats['mod:' + mod.type + ':call'] || 0) + 1;
  switch (mod.type) {
    case 'minecraft:count': {
      const n = sampleIntProvider(mod.count, rng);
      for (let i = 0; i < n; i++) out.push(pos);
      return;
    }
    case 'minecraft:rarity_filter': {
      const roll = rng.nextFloat();
      if (ctx.stats) {
        ctx.stats['rarity:roll'] = (ctx.stats['rarity:roll'] || 0) + 1;
        if (roll < 1 / f(mod.chance)) ctx.stats['rarity:pass'] = (ctx.stats['rarity:pass'] || 0) + 1;
      }
      if (roll < 1 / f(mod.chance)) out.push(pos);
      return;
    }
    case 'minecraft:in_square':
      out.push({ x: pos.x + rng.nextInt(16), y: pos.y, z: pos.z + rng.nextInt(16) });
      return;
    case 'minecraft:height_range':
      out.push({ x: pos.x, y: sampleHeight(mod.height, rng, ctx), z: pos.z });
      return;
    case 'minecraft:heightmap': {
      const h = ctx.world.heightAt(pos.x, pos.z, mod.heightmap);
      if (h > ctx.minY) out.push({ x: pos.x, y: h, z: pos.z });
      return;
    }
    case 'minecraft:block_predicate_filter':
      if (testBlockPredicate263(mod.predicate, ctx.world, pos)) out.push(pos);
      return;
    case 'minecraft:surface_relative_threshold_filter': {
      const surface = ctx.world.heightAt(pos.x, pos.z, mod.heightmap);
      const minY = surface + (mod.min_inclusive ?? -2147483648);
      const maxY = surface + (mod.max_inclusive ?? 2147483647);
      if (minY <= pos.y && pos.y <= maxY) out.push(pos);
      return;
    }
    case 'minecraft:offset': {
      const ox = sampleIntProvider(mod.x, rng);
      const oy = sampleIntProvider(mod.y, rng);
      const oz = sampleIntProvider(mod.z, rng);
      if (globalThis.__MC263_TRACE === ctx.featureId) console.log('OFFSET', ctx.decorChunk.join(','), pos.x, pos.z, ox, oy, oz);
      out.push({ x: pos.x + ox, y: pos.y + oy, z: pos.z + oz });
      return;
    }
    case 'minecraft:environment_scan': {
      const dir = mod.direction_of_search === 'up' ? 1 : -1;
      const allowed = mod.allowed_search_condition || { type: 'minecraft:true' };
      let x = pos.x, y = pos.y, z = pos.z;
      if (!testBlockPredicate263(allowed, ctx.world, { x, y, z })) return;
      for (let i = 0; i < (mod.max_steps | 0); i++) {
        if (testBlockPredicate263(mod.target_condition, ctx.world, { x, y, z })) { out.push({ x, y, z }); return; }
        y += dir;
        if (ctx.world.isOutsideBuildHeight(y)) return;
        if (!testBlockPredicate263(allowed, ctx.world, { x, y, z })) break;
      }
      if (testBlockPredicate263(mod.target_condition, ctx.world, { x, y, z })) out.push({ x, y, z });
      return;
    }
    case 'minecraft:surface_water_depth_filter': {
      const floor = ctx.world.heightAt(pos.x, pos.z, 'OCEAN_FLOOR');
      const surface = ctx.world.heightAt(pos.x, pos.z, 'WORLD_SURFACE');
      if (surface - floor <= (mod.max_water_depth | 0)) out.push(pos);
      return;
    }
    case 'minecraft:count_on_every_layer': {
      let layer = 0, foundAny;
      do {
        foundAny = false;
        const n = sampleIntProvider(mod.count, rng);
        for (let i = 0; i < n; i++) {
          const x = pos.x + rng.nextInt(16);
          const z = pos.z + rng.nextInt(16);
          const yStart = ctx.world.heightAt(x, z, 'MOTION_BLOCKING');
          const y = findOnGroundY263(ctx.world, x, yStart, z, layer);
          if (y == null) continue;
          out.push({ x, y, z });
          foundAny = true;
        }
        layer++;
      } while (foundAny);
      return;
    }
    case 'minecraft:noise_threshold_count': {
      const noise = biomeInfoNoise263().get(pos.x / 200.0, pos.z / 200.0);
      const n = noise < mod.noise_level ? mod.below_noise : mod.above_noise;
      for (let i = 0; i < (n | 0); i++) out.push(pos);
      return;
    }
    case 'minecraft:noise_based_count': {
      const noise = biomeInfoNoise263().get(pos.x / mod.noise_factor, pos.z / mod.noise_factor);
      const n = Math.ceil((noise + (mod.noise_offset || 0)) * mod.noise_to_count_ratio);
      for (let i = 0; i < n; i++) out.push(pos);
      return;
    }
    case 'minecraft:fixed_placement': {
      for (const p of mod.positions || []) {
        const bp = Array.isArray(p) ? { x: p[0] | 0, y: p[1] | 0, z: p[2] | 0 } : p;
        if (floorDiv(bp.x, 16) === floorDiv(pos.x, 16) && floorDiv(bp.z, 16) === floorDiv(pos.z, 16)) out.push(bp);
      }
      return;
    }
    case 'minecraft:biome': {
      const id = ctx.featureId;
      const allowed = ctx.biomeHasFeature(ctx.world.biomeAtFuzzed(pos.x, pos.y, pos.z), id);
      if (allowed) out.push(pos);
      return;
    }
    case 'minecraft:random_chance': {
      if (rng.nextFloat() < f(mod.chance)) out.push(pos);
      return;
    }
    case 'minecraft:randomly_selected': {
      const subs = mod.placements || [];
      if (!subs.length) return;
      modifyOnce(subs[rng.nextInt(subs.length)], ctx, rng, pos, out);
      return;
    }
    case 'minecraft:cuboid': {
      const xz = sampleIntProvider(mod.xz_size, rng);
      const ys = sampleIntProvider(mod.y_size, rng);
      const hx = (xz - 1) >> 1, hy = (ys - 1) >> 1;
      for (let dy = -hy; dy <= hy; dy++) {
        for (let dz = -hx; dz <= hx; dz++) {
          for (let dx = -hx; dx <= hx; dx++) {
            const ex = dx === -hx || dx === hx ? 1 : 0;
            const ey = dy === -hy || dy === hy ? 1 : 0;
            const ez = dz === -hx || dz === hx ? 1 : 0;
            const sum = ex + ey + ez;
            if (sum === 1 || (sum >= 2 && mod.include_edges) || (sum === 0 && mod.include_interior)) {
              out.push({ x: pos.x + dx, y: pos.y + dy, z: pos.z + dz });
            }
          }
        }
      }
      return;
    }
    default:
      throw new Error('placement modifier ' + mod.type);
  }
}

// CountOnEveryLayerPlacement.findOnGroundYPosition.
function findOnGroundY263(world, x, yStart, z, layerToPlaceOn) {
  const isEmpty = (s) => isAir263(s) || fluidNameAtState263(s) !== 'empty';
  let currentLayer = 0;
  let currentBlock = world.stateAt(x, yStart, z);
  for (let y = yStart; y >= world.minY + 1; y--) {
    const below = world.stateAt(x, y - 1, z);
    const belowBlock = blockForState(below)?.name;
    if (!isEmpty(below) && isEmpty(currentBlock) && belowBlock !== 'bedrock') {
      if (currentLayer === layerToPlaceOn) return y;
      currentLayer++;
    }
    currentBlock = below;
  }
  return null;
}

function placeWithFeature(placement, featureData, ctx, rng, origin) {
  if (!placement.length) return featureData.place(ctx, rng, origin);
  const positions = [origin];
  const indices = [0];
  const outputs = [];
  let placedAny = false;
  while (positions.length) {
    const pos = positions.pop();
    const index = indices.pop();
    const mod = placement[index];
    outputs.length = 0;
    modifyOnce(mod, ctx, rng, pos, outputs);
    const next = index + 1;
    if (next < placement.length) {
      for (let i = outputs.length - 1; i >= 0; i--) {
        positions.push(outputs[i]);
        indices.push(next);
      }
    } else {
      for (const p of outputs) {
        const ok = featureData.place(ctx, rng, p);
        if (ctx.featProf) { ctx.featProf.tried++; if (ok) ctx.featProf.placed++; }
        const tr = globalThis.__MC263_TRACE;
        if (tr && (tr === ctx.featureId || tr === 'all' || (tr instanceof RegExp && tr.test(ctx.featureId)))) {
          console.log('TRACE', ctx.featureId, ctx.decorChunk.join(','), p.x, p.y, p.z, ok);
        }
        placedAny = ok || placedAny;
      }
    }
  }
  return placedAny;
}

// ---- OreFeature -------------------------------------------------------

function shouldSkipAirCheck(rng, chance) {
  if (chance <= 0) return true;
  if (chance >= 1) return false;
  return rng.nextFloat() >= chance;
}

function adjacentToAir(world, x, y, z) {
  // BlockState.isAir(): air, cave_air and void_air.
  return isAir263(world.stateAt(x, y - 1, z))
    || isAir263(world.stateAt(x, y + 1, z))
    || isAir263(world.stateAt(x, y, z - 1))
    || isAir263(world.stateAt(x, y, z + 1))
    || isAir263(world.stateAt(x - 1, y, z))
    || isAir263(world.stateAt(x + 1, y, z));
}

// Compile an ore RuleTest into a predicate. Tag and block matches become one
// 35,723-entry lookup table, so the per-block test is a single array read
// instead of name -> tag set lookups. Pure data, same answers.
// Membership tables are cached by the tag set / block name they come from;
// ore targets share tags, so the 35,723-entry build happens once per tag.
const nameSetTables = new WeakMap();
const singleNameTables = new Map();
function tagStateTable(set) {
  let tab = nameSetTables.get(set);
  if (tab) return tab;
  tab = new Uint8Array(stateCount263());
  for (const name of set) fillBlockName(tab, name);
  nameSetTables.set(set, tab);
  return tab;
}
function blockNameTable(name) {
  let tab = singleNameTables.get(name);
  if (tab) return tab;
  tab = new Uint8Array(stateCount263());
  fillBlockName(tab, name);
  singleNameTables.set(name, tab);
  return tab;
}

function compileRuleTest(rule, tags) {
  if (!rule) return () => false;
  switch (rule.predicate_type) {
    case 'minecraft:tag_match': {
      const set = (tags && tags.get(rule.tag)) || EMPTY_TAG;
      const tab = tagStateTable(set);
      return (state) => tab[state] === 1;
    }
    case 'minecraft:block_match': {
      const tab = blockNameTable(String(rule.block).replace(/^minecraft:/, ''));
      return (state) => tab[state] === 1;
    }
    case 'minecraft:height_match': {
      const min = rule.min_inclusive ?? -Infinity, max = rule.max_inclusive ?? Infinity;
      return (state, y) => y >= min && y <= max;
    }
    case 'minecraft:all_of': {
      const fs = rule.rules.map((r) => compileRuleTest(r, tags));
      return (state, y, x, z) => fs.every((f) => f(state, y, x, z));
    }
    case 'minecraft:any_of': {
      const fs = rule.rules.map((r) => compileRuleTest(r, tags));
      return (state, y, x, z) => fs.some((f) => f(state, y, x, z));
    }
    case 'minecraft:not': {
      const f = compileRuleTest(rule.rule, tags);
      return (state, y, x, z) => !f(state, y, x, z);
    }
    default:
      return (state, y, x, z) => testRule(rule, state, x, y, z, tags);
  }
}

function canPlaceOre(world, state, target, x, y, z, rng) {
  if (!target.match) target.match = compileRuleTest(target.target, world.tags);
  if (!target.match(state, y, x, z)) return false;
  if (shouldSkipAirCheck(rng, target.discard)) return true;
  return !adjacentToAir(world, x, y, z);
}

export function makeOreFeature(config, stateFor) {
  const size = config.size | 0;
  const discard = f(config.discard_chance_on_air_exposure || 0);
  const targets = (config.targets || []).map((t) => ({
    target: t.target,
    state: stateFor(String(t.state).replace('minecraft:', '')),
    discard,
  }));
  return {
    place(ctx, rng, origin) {
      if (ctx.onOrigin) ctx.onOrigin(ctx.featureId, origin.x, origin.y, origin.z, ctx.decorChunk);
      const dir = f(rng.nextFloat() * PI_F);
      const spreadXY = f(size / 8.0);
      const maxRadius = Math.ceil(f(f(f(size / 16.0) * 2.0) + 1.0) / 2.0);
      const sinDir = f(Math.sin(dir)), cosDir = f(Math.cos(dir));
      const x0 = origin.x + sinDir * spreadXY;
      const x1 = origin.x - sinDir * spreadXY;
      const z0 = origin.z + cosDir * spreadXY;
      const z1 = origin.z - cosDir * spreadXY;
      const y0 = origin.y + rng.nextInt(3) - 2;
      const y1 = origin.y + rng.nextInt(3) - 2;
      const xStart = origin.x - Math.ceil(spreadXY) - maxRadius;
      const yStart = origin.y - 2 - maxRadius;
      const zStart = origin.z - Math.ceil(spreadXY) - maxRadius;
      const sizeXZ = 2 * (Math.ceil(spreadXY) + maxRadius);
      const sizeY = 2 * (2 + maxRadius);
      let skip = true;
      for (let x = xStart; x <= xStart + sizeXZ && skip; x++) {
        for (let z = zStart; z <= zStart + sizeXZ; z++) {
          if (yStart <= ctx.world.heightAt(x, z)) { skip = false; break; }
        }
      }
      if (ctx.stats) {
        const k = (skip ? 'skip:' : 'run:') + ctx.featureId;
        ctx.stats[k] = (ctx.stats[k] || 0) + 1;
      }
      if (skip) return false;
      return doPlace(ctx, rng, x0, x1, z0, z1, y0, y1, xStart, yStart, zStart, sizeXZ, sizeY);
    },
  };

  function doPlace(ctx, rng, x0, x1, z0, z1, y0, y1, xStart, yStart, zStart, sizeXZ, sizeY) {
    const world = ctx.world;
    let placed = 0;
    const tested = new Uint8Array(sizeXZ * sizeY * sizeXZ);
    const data = new Float64Array(size * 4);
    for (let i = 0; i < size; i++) {
      const step = f(f(i) / f(size));
      const xx = x0 + step * (x1 - x0);
      const yy = y0 + step * (y1 - y0);
      const zz = z0 + step * (z1 - z0);
      const ss = rng.nextDouble() * size / 16.0;
      const r = ((f(mSin(f(PI_F * step)) + 1.0) * ss) + 1.0) / 2.0;
      data[i * 4 + 0] = xx;
      data[i * 4 + 1] = yy;
      data[i * 4 + 2] = zz;
      data[i * 4 + 3] = r;
    }
    for (let i = 0; i < size - 1; i++) {
      if (data[i * 4 + 3] <= 0) continue;
      for (let j = i + 1; j < size; j++) {
        if (data[j * 4 + 3] <= 0) continue;
        const dr = data[i * 4 + 3] - data[j * 4 + 3];
        const dx = data[i * 4 + 0] - data[j * 4 + 0];
        const dy = data[i * 4 + 1] - data[j * 4 + 1];
        const dz = data[i * 4 + 2] - data[j * 4 + 2];
        if (!(dr * dr > dx * dx + dy * dy + dz * dz)) continue;
        if (dr > 0) data[j * 4 + 3] = -1;
        else data[i * 4 + 3] = -1;
      }
    }
    for (let i = 0; i < size; i++) {
      const r = data[i * 4 + 3];
      if (r < 0) continue;
      const xx = data[i * 4 + 0], yy = data[i * 4 + 1], zz = data[i * 4 + 2];
      const xMin = Math.max(Math.floor(xx - r), xStart);
      const yMin = Math.max(Math.floor(yy - r), yStart);
      const zMin = Math.max(Math.floor(zz - r), zStart);
      const xMax = Math.max(Math.floor(xx + r), xMin);
      const yMax = Math.max(Math.floor(yy + r), yMin);
      const zMax = Math.max(Math.floor(zz + r), zMin);
      for (let x = xMin; x <= xMax; x++) {
        const xd = ((x + 0.5) - xx) / r;
        if (!(xd * xd < 1.0)) continue;
        for (let y = yMin; y <= yMax; y++) {
          const yd = ((y + 0.5) - yy) / r;
          if (!(xd * xd + yd * yd < 1.0)) continue;
          for (let z = zMin; z <= zMax; z++) {
            const zd = ((z + 0.5) - zz) / r;
            if (!(xd * xd + yd * yd + zd * zd < 1.0)) continue;
            if (world.isOutsideBuildHeight(y)) continue;
            const bi = (x - xStart) + (y - yStart) * sizeXZ + (z - zStart) * sizeXZ * sizeY;
            if (tested[bi]) continue;
            tested[bi] = 1;
            if (!world.ensureCanWrite(x, y, z)) continue;
            let state = world.stateAt(x, y, z);
            for (const target of targets) {
              if (!canPlaceOre(world, state, target, x, y, z, rng)) continue;
              world.setState(x, y, z, target.state);
              if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, target.state, state, ctx.decorChunk);
              if (ctx.stats) { const kk = ctx.featureId + '@' + ctx.decorChunk; ctx.stats[kk] = (ctx.stats[kk] || 0) + 1; }
              placed++;
              break;
            }
          }
        }
      }
    }
    return placed > 0;
  }
}

// ---- DiskFeature ------------------------------------------------------

// vanilla DiskFeature: a circular disk of `radius` columns, each column
// replacing targets from `originY + halfHeight` down to `originY - halfHeight - 1`.
export function makeDiskFeature(config, stateFor) {
  const halfHeight = config.half_height | 0;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const top = origin.y + halfHeight;
      const bottom = origin.y - halfHeight - 1;
      const radius = sampleIntProvider(config.radius, rng);
      let placedAny = false;
      for (let z = origin.z - radius; z <= origin.z + radius; z++) {
        for (let x = origin.x - radius; x <= origin.x + radius; x++) {
          const dx = x - origin.x, dz = z - origin.z;
          if (dx * dx + dz * dz > radius * radius) continue;
          let placedAbove = false;
          for (let y = top; y > bottom; y--) {
            if (!testBlockPredicate263(config.target, world, { x, y, z })) { placedAbove = false; continue; }
            const state = stateFromProvider263(config.state_provider, world, rng, { x, y, z }, stateFor);
            if (state == null) continue;
            world.setState(x, y, z, state);
            if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, state, null, ctx.decorChunk);
            placedAny = true;
            placedAbove = true;
          }
        }
      }
      return placedAny;
    },
  };
}

// ---- UnderwaterMagmaFeature -------------------------------------------

// Column.scan: origin must be water; walk down through water (up to
// floor_search_range) and return the first non-water Y, if any.
function scanFloorY263(world, origin, searchRange) {
  if (fluidNameAt263(world, origin.x, origin.y, origin.z) !== 'water') return null;
  let y = origin.y;
  for (let i = 1; i < searchRange && fluidNameAt263(world, origin.x, y, origin.z) === 'water'; i++) y--;
  return fluidNameAt263(world, origin.x, y, origin.z) === 'water' ? null : y;
}

function isFullOccluder263(world, x, y, z) {
  const block = blockForState(world.stateAt(x, y, z));
  return !!block && block.boundingBox === 'block';
}

export function makeUnderwaterMagmaFeature(config) {
  const range = config.floor_search_range | 0;
  const radius = config.placement_radius_around_floor | 0;
  const probability = f(config.placement_probability_per_valid_position);
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const floorY = scanFloorY263(world, origin, range);
      if (floorY == null) return false;
      const fx = origin.x, fz = origin.z;
      let placedAny = false;
      for (let z = fz - radius; z <= fz + radius; z++) {
        for (let y = floorY - radius; y <= floorY + radius; y++) {
          for (let x = fx - radius; x <= fx + radius; x++) {
            if (!(rng.nextFloat() < probability)) continue;
            if (fluidNameAt263(world, x, y, z) !== 'empty') continue;
            if (!isFullOccluder263(world, x, y - 1, z)) continue;
            let visible = false;
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
              if (!isFullOccluder263(world, x + dx, y, z + dz)) { visible = true; break; }
            }
            if (visible) continue;
            world.setState(x, y, z, defaultState263('magma_block'));
            if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, defaultState263('magma_block'), null, ctx.decorChunk);
            placedAny = true;
          }
        }
      }
      return placedAny;
    },
  };
}

// ---- LakeFeature ------------------------------------------------------

// Vanilla lake: four to seven overlapping ellipsoids carve a cave out of the
// terrain, filled with a fluid below y=4 (relative) and cave_air above, with a
// barrier shell where the ellipsoid meets solid blocks.
export function makeLakeFeature(config) {
  const AIR = defaultState263('cave_air');
  return {
    place(ctx, rng, origin0) {
      const world = ctx.world;
      if (origin0.y <= world.minY + 4) return false;
      const ox = origin0.x - 8, oy = origin0.y - 4, oz = origin0.z - 8;
      const grid = new Uint8Array(2048);
      const spots = rng.nextInt(4) + 4;
      for (let i = 0; i < spots; i++) {
        const xr = rng.nextDouble() * 6.0 + 3.0;
        const yr = rng.nextDouble() * 4.0 + 2.0;
        const zr = rng.nextDouble() * 6.0 + 3.0;
        const xp = rng.nextDouble() * (16.0 - xr - 2.0) + 1.0 + xr / 2.0;
        const yp = rng.nextDouble() * (8.0 - yr - 4.0) + 2.0 + yr / 2.0;
        const zp = rng.nextDouble() * (16.0 - zr - 2.0) + 1.0 + zr / 2.0;
        for (let xx = 1; xx < 15; xx++) {
          for (let zz = 1; zz < 15; zz++) {
            for (let yy = 1; yy < 7; yy++) {
              const xd = (xx - xp) / (xr / 2.0);
              const yd = (yy - yp) / (yr / 2.0);
              const zd = (zz - zp) / (zr / 2.0);
              const d = xd * xd + yd * yd + zd * zd;
              if (d < 1.0) grid[(xx * 16 + zz) * 8 + yy] = 1;
            }
          }
        }
      }
      const fluid = stateFromProvider263(config.fluid, world, rng, { x: ox, y: oy, z: oz }, ctx.stateFor);
      const border = (xx, zz, yy) => !grid[(xx * 16 + zz) * 8 + yy] && (
        (xx < 15 && grid[((xx + 1) * 16 + zz) * 8 + yy]) ||
        (xx > 0 && grid[((xx - 1) * 16 + zz) * 8 + yy]) ||
        (zz < 15 && grid[(xx * 16 + zz + 1) * 8 + yy]) ||
        (zz > 0 && grid[(xx * 16 + (zz - 1)) * 8 + yy]) ||
        (yy < 7 && grid[(xx * 16 + zz) * 8 + yy + 1]) ||
        (yy > 0 && grid[(xx * 16 + zz) * 8 + (yy - 1)]));
      for (let xx = 0; xx < 16; xx++) {
        for (let zz = 0; zz < 16; zz++) {
          for (let yy = 0; yy < 8; yy++) {
            if (!border(xx, zz, yy)) continue;
            const state = world.stateAt(ox + xx, oy + yy, oz + zz);
            if (yy >= 4 && fluidNameAtState263(state) !== 'empty') return false;
            if (yy < 4 && !isSolidBlock263(state) && state !== fluid) return false;
            if (!testBlockPredicate263(config.can_place_feature, world, { x: ox + xx, y: oy + yy, z: oz + zz })) return false;
          }
        }
      }
      for (let xx = 0; xx < 16; xx++) {
        for (let zz = 0; zz < 16; zz++) {
          for (let yy = 0; yy < 8; yy++) {
            if (!grid[(xx * 16 + zz) * 8 + yy]) continue;
            const p = { x: ox + xx, y: oy + yy, z: oz + zz };
            if (!testBlockPredicate263(config.can_replace_with_air_or_fluid, world, p)) continue;
            const placeAir = yy >= 4;
            world.setState(p.x, p.y, p.z, placeAir ? AIR : fluid);
            if (placeAir && ctx.onPlace) ctx.onPlace(ctx.featureId, p.x, p.y, p.z, AIR, null, ctx.decorChunk);
          }
        }
      }
      const barrier = stateFromProvider263(config.barrier, world, rng, { x: ox, y: oy, z: oz }, ctx.stateFor);
      const barrierName = blockForState(barrier)?.name || 'air';
      if (barrierName !== 'air' && barrierName !== 'cave_air' && barrierName !== 'void_air') {
        for (let xx = 0; xx < 16; xx++) {
          for (let zz = 0; zz < 16; zz++) {
            for (let yy = 0; yy < 8; yy++) {
              if (!border(xx, zz, yy)) continue;
              if (yy >= 4 && rng.nextInt(2) === 0) continue;
              const px = ox + xx, py = oy + yy, pz = oz + zz;
              if (!isSolidBlock263(world.stateAt(px, py, pz))) continue;
              if (!testBlockPredicate263(config.can_replace_with_barrier, world, { x: px, y: py, z: pz })) continue;
              world.setState(px, py, pz, barrier);
            }
          }
        }
      }
      if (fluidNameAtState263(fluid) === 'water') {
        const ice = defaultState263('ice');
        for (let xx = 0; xx < 16; xx++) {
          for (let zz = 0; zz < 16; zz++) {
            const px = ox + xx, py = oy + 4, pz = oz + zz;
            if (!world.shouldFreeze(px, py, pz)) continue;
            if (!testBlockPredicate263(config.can_replace_with_air_or_fluid, world, { x: px, y: py, z: pz })) continue;
            world.setState(px, py, pz, ice);
          }
        }
      }
      return true;
    },
  };
}

// ---- SpringFeature ----------------------------------------------------

export function makeSpringFeature(config) {
  const valid = config.valid_blocks;
  const state = stateFromProvider263(config.state, null, null, null, (n) => defaultState263(n));
  const requiresBelow = config.requires_block_below !== false;
  const rockCount = config.rock_count ?? 4;
  const holeCount = config.hole_count ?? 1;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const validAt = (x, y, z) => {
        const s = world.stateAt(x, y, z);
        if (Array.isArray(valid)) return blockNameInList263(s, valid, world.tags);
        return stateTag(s, world.tags, String(valid).replace(/^#/, ''));
      };
      if (!validAt(origin.x, origin.y + 1, origin.z)) return false;
      if (requiresBelow && !validAt(origin.x, origin.y - 1, origin.z)) return false;
      const current = world.stateAt(origin.x, origin.y, origin.z);
      if (!isAir263(current) && !validAt(origin.x, origin.y, origin.z)) return false;
      let rocks = 0, holes = 0;
      for (const [dx, dy, dz] of [[-1, 0, 0], [1, 0, 0], [0, 0, -1], [0, 0, 1], [0, -1, 0]]) {
        if (validAt(origin.x + dx, origin.y + dy, origin.z + dz)) rocks++;
        if (isAir263(world.stateAt(origin.x + dx, origin.y + dy, origin.z + dz))) holes++;
      }
      if (rocks !== rockCount || holes !== holeCount) return false;
      world.setState(origin.x, origin.y, origin.z, state);
      if (ctx.onPlace) ctx.onPlace(ctx.featureId, origin.x, origin.y, origin.z, state, current, ctx.decorChunk);
      return true;
    },
  };
}

// ---- canSurvive -------------------------------------------------------

const DIRT_TAG = 'minecraft:dirt';
const SUPPORTS_SMALL_DRIPLEAF_TAG = 'minecraft:supports_small_dripleaf';

// BlockState.canSurvive for the vegetation placed by the simple_block and
// block_column features. Blocks not listed here are worldgen-only and always
// survive (the vanilla feature is responsible for choosing a valid spot).
function canSurvive263(world, state, pos) {
  const name = blockForState(state)?.name;
  const below = world.stateAt(pos.x, pos.y - 1, pos.z);
  const belowName = blockForState(below)?.name;
  const fluid = fluidNameAt263(world, pos.x, pos.y, pos.z);
  switch (name) {
    case 'seagrass':
    case 'tall_seagrass':
      return fluid === 'water' && isSolidBlock263(below);
    case 'moss_carpet':
    case 'pale_moss_carpet':
      return isSolidBlock263(below);
    case 'small_dripleaf':
      return stateTag(below, world.tags, SUPPORTS_SMALL_DRIPLEAF_TAG) && fluid === 'water';
    case 'short_grass':
    case 'tall_grass':
    case 'fern':
    case 'large_fern':
    case 'azalea':
    case 'flowering_azalea':
    case 'bush':
    case 'firefly_bush':
    case 'dandelion':
    case 'poppy':
    case 'blue_orchid':
    case 'allium':
    case 'azure_bluet':
    case 'red_tulip':
    case 'orange_tulip':
    case 'white_tulip':
    case 'pink_tulip':
    case 'oxeye_daisy':
    case 'cornflower':
    case 'lily_of_the_valley':
    case 'wither_rose':
    case 'torchflower':
    case 'open_eyeblossom':
    case 'closed_eyeblossom':
    case 'brown_mushroom':
    case 'red_mushroom':
      return stateTag(below, world.tags, 'minecraft:supports_vegetation');
    default:
      break;
  }
  if (name && name.endsWith('_sapling')) {
    // SaplingBlock extends VegetationBlock: ground must be #supports_vegetation.
    return stateTag(below, world.tags, 'minecraft:supports_vegetation');
  }
  switch (name) {
    case 'mangrove_propagule':
      return stateTag(below, world.tags, 'minecraft:supports_mangrove_propagule');
    case 'sugar_cane': {
      // SugarCaneBlock.canSurvive: dirt/sand below and water (or frosted ice)
      // in one of the four horizontal neighbours of the block below.
      if (!stateTag(below, world.tags, 'minecraft:dirt') && !stateTag(below, world.tags, 'minecraft:sand')) return false;
      const wy = pos.y - 1;
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = pos.x + dx, nz = pos.z + dz;
        if (fluidNameAt263(world, nx, wy, nz) === 'water') return true;
        if (blockForState(world.stateAt(nx, wy, nz))?.name === 'frosted_ice') return true;
      }
      return false;
    }
    default:
      return true;
  }
}

// ---- AbstractHugeMushroomFeature --------------------------------------
// Vanilla AbstractHugeMushroomFeature: height 4..6 (doubled on a 1/12 roll),
// a stem column of `stem_provider` and a cap of `cap_provider`. Every cap and
// stem cell samples the provider (even when the write is skipped), so the
// provider draws stay aligned with the jar's random stream.
export function makeHugeMushroomFeature(config, red) {
  const foliageRadius = (config.foliage_radius ?? 2) | 0;
  const canPlaceOn = config.can_place_on;
  const prop = (st, name, value) => {
    const b = blockForState(st);
    if (!b || !(b.states || []).some((p) => p.name === name)) return st;
    return withProperty263(st, name, value);
  };
  const hasProps = (st, names) => {
    const b = blockForState(st);
    const p = b && b.states;
    return !!p && names.every((n) => p.some((q) => q.name === n));
  };
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const h = rng.nextInt(3) + 4;
      const treeHeight = rng.nextInt(12) === 0 ? h * 2 : h;
      const placeMushroomBlock = (x, y, z, st) => {
        const cur = world.stateAt(x, y, z);
        if (isAir263(cur) || stateTag(cur, world.tags, 'minecraft:replaceable_by_mushrooms')) {
          world.setState(x, y, z, st);
          if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, st, cur, ctx.decorChunk);
        }
      };
      const radiusFor = (yo) => (red
        ? ((yo < -1 && yo >= -4) || yo === -1 ? foliageRadius : 0)
        : (yo <= 3 ? 0 : foliageRadius));
      if (origin.y < world.minY + 1 || origin.y + treeHeight + 1 > world.minY + world.height - 1) return false;
      if (!testBlockPredicate263(canPlaceOn, world, { x: origin.x, y: origin.y - 1, z: origin.z })) return false;
      for (let dy = 0; dy <= treeHeight; dy++) {
        const r = radiusFor(dy);
        for (let dx = -r; dx <= r; dx++) {
          for (let dz = -r; dz <= r; dz++) {
            const st = world.stateAt(origin.x + dx, origin.y + dy, origin.z + dz);
            if (isAir263(st) || stateTag(st, world.tags, 'minecraft:leaves')) continue;
            return false;
          }
        }
      }
      // makeCap
      if (red) {
        for (let dy = treeHeight - 3; dy <= treeHeight; dy++) {
          const radius = dy < treeHeight ? foliageRadius : foliageRadius - 1;
          const center = foliageRadius - 2;
          for (let dx = -radius; dx <= radius; dx++) {
            for (let dz = -radius; dz <= radius; dz++) {
              const minX = dx === -radius, maxX = dx === radius;
              const minZ = dz === -radius, maxZ = dz === radius;
              const xEdge = minX || maxX, zEdge = minZ || maxZ;
              if (dy < treeHeight && xEdge === zEdge) continue;
              let st = stateFromProvider263(config.cap_provider, world, rng, origin, ctx.stateFor);
              if (st == null) continue;
              if (hasProps(st, ['up', 'west', 'east', 'north', 'south'])) {
                st = prop(st, 'up', dy >= treeHeight - 1 ? 'true' : 'false');
                st = prop(st, 'west', dx < -center ? 'true' : 'false');
                st = prop(st, 'east', dx > center ? 'true' : 'false');
                st = prop(st, 'north', dz < -center ? 'true' : 'false');
                st = prop(st, 'south', dz > center ? 'true' : 'false');
              }
              placeMushroomBlock(origin.x + dx, origin.y + dy, origin.z + dz, st);
            }
          }
        }
      } else {
        for (let dx = -foliageRadius; dx <= foliageRadius; dx++) {
          for (let dz = -foliageRadius; dz <= foliageRadius; dz++) {
            const minX = dx === -foliageRadius, maxX = dx === foliageRadius;
            const minZ = dz === -foliageRadius, maxZ = dz === foliageRadius;
            const xEdge = minX || maxX, zEdge = minZ || maxZ;
            if (xEdge && zEdge) continue;
            const west = minX || (zEdge && dx === 1 - foliageRadius);
            const east = maxX || (zEdge && dx === foliageRadius - 1);
            const north = minZ || (xEdge && dz === 1 - foliageRadius);
            const south = maxZ || (xEdge && dz === foliageRadius - 1);
            let st = stateFromProvider263(config.cap_provider, world, rng, origin, ctx.stateFor);
            if (st == null) continue;
            if (hasProps(st, ['west', 'east', 'north', 'south'])) {
              st = prop(st, 'west', west ? 'true' : 'false');
              st = prop(st, 'east', east ? 'true' : 'false');
              st = prop(st, 'north', north ? 'true' : 'false');
              st = prop(st, 'south', south ? 'true' : 'false');
            }
            placeMushroomBlock(origin.x + dx, origin.y + treeHeight, origin.z + dz, st);
          }
        }
      }
      // placeTrunk
      for (let dy = 0; dy < treeHeight; dy++) {
        const st = stateFromProvider263(config.stem_provider, world, rng, origin, ctx.stateFor);
        if (st == null) continue;
        placeMushroomBlock(origin.x, origin.y + dy, origin.z, st);
      }
      return true;
    },
  };
}

// ---- SimpleBlockFeature ------------------------------------------------

const DOUBLE_PLANTS = new Set([
  'tall_seagrass', 'tall_grass', 'large_fern', 'sunflower', 'lilac', 'rose_bush', 'peony',
  'small_dripleaf', 'pitcher_plant', 'tall_dry_grass', 'pale_hanging_moss',
]);

export function makeSimpleBlockFeature(config) {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const state = stateFromProvider263(config.to_place, world, rng, origin, ctx.stateFor);
      if (state == null) return false;
      if (!canSurvive263(world, state, origin)) return false;
      const name = blockForState(state)?.name;
      if (DOUBLE_PLANTS.has(name)) {
        const upperState = withProperty263(state, 'half', 'upper');
        const above = { x: origin.x, y: origin.y + 1, z: origin.z };
        const aboveState = world.stateAt(above.x, above.y, above.z);
        // Vanilla allows the upper half where the block above is air, or the
        // same fluid and replaceable (tall seagrass grows through water).
        if (!isAir263(aboveState)) {
          const aboveFluid = fluidNameAtState263(aboveState);
          const ownFluid = fluidNameAtState263(state);
          if (!(aboveFluid === ownFluid && aboveFluid !== 'empty')) return false;
        }
        world.setState(origin.x, origin.y, origin.z, state);
        world.setState(above.x, above.y, above.z, upperState);
        if (ctx.onPlace) {
          ctx.onPlace(ctx.featureId, origin.x, origin.y, origin.z, state, null, ctx.decorChunk);
          ctx.onPlace(ctx.featureId, above.x, above.y, above.z, upperState, null, ctx.decorChunk);
        }
        return true;
      }
      world.setState(origin.x, origin.y, origin.z, state);
      if (ctx.onPlace) ctx.onPlace(ctx.featureId, origin.x, origin.y, origin.z, state, null, ctx.decorChunk);
      return true;
    },
  };
}

// ---- BlockColumnFeature (cave vines, dripleaf stems) ------------------

function truncateColumn263(layerHeights, totalHeight, newHeight, prioritizeTip) {
  let amount = totalHeight - newHeight;
  const dir = prioritizeTip ? 1 : -1;
  const start = prioritizeTip ? 0 : layerHeights.length - 1;
  const end = prioritizeTip ? layerHeights.length : -1;
  for (let i = start; i !== end && amount > 0; i += dir) {
    const remove = Math.min(layerHeights[i], amount);
    layerHeights[i] -= remove;
    amount -= remove;
  }
}

const DIR_VEC = { down: [0, -1, 0], up: [0, 1, 0], north: [0, 0, -1], south: [0, 0, 1], west: [-1, 0, 0], east: [1, 0, 0] };
const movePos = (p, dir, n = 1) => {
  const v = DIR_VEC[dir];
  return { x: p.x + v[0] * n, y: p.y + v[1] * n, z: p.z + v[2] * n };
};

export function makeBlockColumnFeature(config) {
  const layers = config.layers || [];
  const direction = config.direction || 'up';
  const prioritizeTip = !!config.prioritize_tip;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const layerHeights = layers.map((l) => sampleIntProvider(l.height, rng));
      let totalHeight = 0;
      for (const h of layerHeights) totalHeight += h;
      if (totalHeight === 0) return false;
      let nextPos = movePos(origin, direction);
      for (let y = 0; y < totalHeight; y++) {
        if (!testBlockPredicate263(config.allowed_placement, world, nextPos)) {
          truncateColumn263(layerHeights, totalHeight, y, prioritizeTip);
          break;
        }
        nextPos = movePos(nextPos, direction);
      }
      let placePos = origin;
      for (let i = 0; i < layers.length; i++) {
        const count = layerHeights[i];
        if (count === 0) continue;
        for (let y = 0; y < count; y++) {
          const state = stateFromProvider263(layers[i].provider, world, rng, placePos, ctx.stateFor);
          if (state == null) break;
          world.setState(placePos.x, placePos.y, placePos.z, state);
          if (ctx.onPlace) ctx.onPlace(ctx.featureId, placePos.x, placePos.y, placePos.z, state, null, ctx.decorChunk);
          placePos = movePos(placePos, direction);
        }
      }
      return true;
    },
  };
}

// ---- MultifaceGrowthFeature (glow lichen) -----------------------------

function isAirOrWater263(world, x, y, z) {
  const state = world.stateAt(x, y, z);
  return isAir263(state) || blockForState(state)?.name === 'water';
}

function clonedMultifaceState263(name, oldState) {
  const oldName = blockForState(oldState)?.name;
  const props = {};
  for (const p of properties263(name) || []) {
    props[p.name] = oldName === name ? valueOfState263(oldState, p.name) : (p.type === 'bool' ? 'false' : undefined);
  }
  return props;
}

export function makeMultifaceGrowthFeature(config) {
  const name = String(config.block).replace(/^minecraft:/, '');
  const searchRange = config.search_range ?? 10;
  const canFloor = !!config.can_place_on_floor;
  const canCeiling = !!config.can_place_on_ceiling;
  const canWall = !!config.can_place_on_wall;
  const spread = config.chance_of_spreading ?? 0.5;
  const canBePlacedOn = config.can_be_placed_on;
  const validDirections = (exclude) => {
    const out = [];
    if (canCeiling && exclude !== 'up') out.push('up');
    if (canFloor && exclude !== 'down') out.push('down');
    if (canWall) for (const d of ['north', 'south', 'west', 'east']) if (d !== exclude) out.push(d);
    return out;
  };
  const shuffled = (rng, list) => {
    const a = list.slice();
    for (let i = a.length; i > 1; i--) {
      const j = rng.nextInt(i);
      const t = a[i - 1]; a[i - 1] = a[j]; a[j] = t;
    }
    return a;
  };
  const placementState = (world, oldState, pos, dir) => {
    const props = clonedMultifaceState263(name, oldState);
    props[dir] = 'true';
    props.waterlogged = fluidNameAt263(world, pos.x, pos.y, pos.z) === 'water' ? 'true' : 'false';
    return stateWith263(name, props);
  };
  const placeIfPossible = (ctx, rng, pos, oldState, dirs) => {
    const world = ctx.world;
    for (const d of dirs) {
      const v = DIR_VEC[d];
      const support = { x: pos.x + v[0], y: pos.y + v[1], z: pos.z + v[2] };
      const supportState = world.stateAt(support.x, support.y, support.z);
      if (!blockNameInList263(supportState, canBePlacedOn, world.tags)) continue;
      if (!isFaceSturdy263(world, support.x, support.y, support.z)) continue;
      const state = placementState(world, oldState, pos, d);
      world.setState(pos.x, pos.y, pos.z, state);
      if (ctx.onPlace) ctx.onPlace(ctx.featureId, pos.x, pos.y, pos.z, state, oldState, ctx.decorChunk);
      // Spreading is a post-placement growth pass; it is intentionally not
      // simulated (it only adds the same block to neighbouring faces).
      if (spread > 0) { /* MultifaceSpreader pass */ }
      return true;
    }
    return false;
  };
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      if (!isAirOrWater263(world, origin.x, origin.y, origin.z)) return false;
      const dirs = shuffled(rng, validDirections(null));
      const oldState = world.stateAt(origin.x, origin.y, origin.z);
      if (placeIfPossible(ctx, rng, origin, oldState, dirs)) return true;
      for (const searchDir of dirs) {
        const v = DIR_VEC[searchDir];
        const placementDirs = shuffled(rng, validDirections(searchDir === 'up' ? 'down' : searchDir === 'down' ? 'up' : searchDir));
        for (let i = 0; i < searchRange; i++) {
          const p = { x: origin.x + v[0] * (i + 1), y: origin.y + v[1] * (i + 1), z: origin.z + v[2] * (i + 1) };
          const state = world.stateAt(p.x, p.y, p.z);
          const nm = blockForState(state)?.name;
          if (!isAir263(state) && nm !== 'water' && nm !== name) break;
          if (placeIfPossible(ctx, rng, p, state, placementDirs)) return true;
        }
      }
      return false;
    },
  };
}

// ---- VinesFeature -----------------------------------------------------

const VINE_FACE_PROPS = ['up', 'north', 'south', 'west', 'east'];

export function makeVinesFeature() {
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      if (!isAir263(world.stateAt(origin.x, origin.y, origin.z))) return false;
      for (const d of ['down', 'up', 'north', 'south', 'west', 'east']) {
        if (d === 'down') continue;
        const v = DIR_VEC[d];
        if (!isFaceSturdy263(world, origin.x + v[0], origin.y + v[1], origin.z + v[2])) continue;
        const props = {};
        for (const p of VINE_FACE_PROPS) props[p] = 'false';
        props[d] = 'true';
        const state = stateWith263('vine', props);
        world.setState(origin.x, origin.y, origin.z, state);
        if (ctx.onPlace) ctx.onPlace(ctx.featureId, origin.x, origin.y, origin.z, state, null, ctx.decorChunk);
        return true;
      }
      return false;
    },
  };
}

// ---- VegetationPatchFeature -------------------------------------------

// Java HashSet<BlockPos> iteration order: bucket order of the backing HashMap
// at the capacity the set would have grown to. Vegetation patches iterate a
// HashSet, so draw order (and therefore output) depends on it.
function javaHashSetOrder263(points) {
  if (points.length < 2) return points;
  let cap = 16;
  while (points.length > cap * 0.75) cap *= 2;
  const buckets = new Map();
  for (const p of points) {
    const h = ((p.y + p.z * 31) * 31 + p.x) | 0;
    const k = (h ^ (h >>> 16)) & (cap - 1);
    const list = buckets.get(k);
    if (list) list.push(p);
    else buckets.set(k, [p]);
  }
  const out = [];
  for (const k of [...buckets.keys()].sort((a, b) => a - b)) out.push(...buckets.get(k));
  return out;
}

export function makeVegetationPatchFeature(config, waterlogged = false) {
  const ceiling = config.surface === 'ceiling';
  const dirIn = ceiling ? 1 : -1;
  const dirOut = -dirIn;
  const verticalRange = config.vertical_range | 0;
  const extraEdge = config.extra_edge_column_chance;
  const extraBottom = config.extra_bottom_block_chance;
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const xRadius = sampleIntProvider(config.xz_radius, rng) + 1;
      const zRadius = sampleIntProvider(config.xz_radius, rng) + 1;
      const replaceable = config.replaceable;
      const isReplaceable = (s) => Array.isArray(replaceable)
        ? blockNameInList263(s, replaceable, world.tags)
        : stateTag(s, world.tags, String(replaceable).replace(/^#/, ''));
      const surface = [];
      const seen = new Set();
      for (let dx = -xRadius; dx <= xRadius; dx++) {
        const isXEdge = dx === -xRadius || dx === xRadius;
        for (let dz = -zRadius; dz <= zRadius; dz++) {
          const isZEdge = dz === -zRadius || dz === zRadius;
          const isEdge = isXEdge || isZEdge;
          const isCorner = isXEdge && isZEdge;
          const isEdgeButNotCorner = isEdge && !isCorner;
          if (isCorner || (isEdgeButNotCorner && (extraEdge === 0 || rng.nextFloat() > extraEdge))) continue;
          let px = origin.x + dx, py = origin.y, pz = origin.z + dz;
          let off = 0;
          while (isAir263(world.stateAt(px, py, pz)) && off < verticalRange) { py += dirIn; off++; }
          off = 0;
          while (!isAir263(world.stateAt(px, py, pz)) && off < verticalRange) { py += dirOut; off++; }
          const by = py + dirIn;
          if (!isAir263(world.stateAt(px, py, pz))) continue;
          if (!isFaceSturdy263(world, px, by, pz)) continue;
          let depth = sampleIntProvider(config.depth, rng);
          if (extraBottom > 0 && rng.nextFloat() < extraBottom) depth++;
          // placeGround: sample the provider before reading the target cell.
          let gy = by, ok = true;
          for (let i = 0; i < depth; i++) {
            const stateToPlace = stateFromProvider263(config.ground_state, world, rng, { x: px, y: gy, z: pz }, ctx.stateFor);
            const belowState = world.stateAt(px, gy, pz);
            if (stateToPlace != null && blockForState(stateToPlace) === blockForState(belowState)) continue;
            if (!isReplaceable(belowState)) { ok = i !== 0; break; }
            world.setState(px, gy, pz, stateToPlace);
            if (ctx.onPlace) ctx.onPlace(ctx.featureId, px, gy, pz, stateToPlace, belowState, ctx.decorChunk);
            gy += dirIn;
          }
          if (!ok) continue;
          const key = px + ',' + by + ',' + pz;
          if (!seen.has(key)) { seen.add(key); surface.push({ x: px, y: by, z: pz }); }
        }
      }
      // placeGroundPatch returns a HashSet: iterate in Java hash-bucket order.
      let vegetationSurface = javaHashSetOrder263(surface);
      if (waterlogged) {
        const water = defaultState263('water');
        const kept = [];
        for (const p of vegetationSurface) {
          let exposed = false;
          for (const d of ['north', 'east', 'south', 'west', 'down']) {
            const v = DIR_VEC[d];
            if (!isFaceSturdy263(world, p.x + v[0], p.y + v[1], p.z + v[2])) { exposed = true; break; }
          }
          if (!exposed) kept.push(p);
        }
        vegetationSurface = javaHashSetOrder263(kept);
        for (const p of vegetationSurface) {
          world.setState(p.x, p.y, p.z, water);
          if (ctx.onPlace) ctx.onPlace(ctx.featureId, p.x, p.y, p.z, water, null, ctx.decorChunk);
        }
      }
      for (const p of vegetationSurface) {
        if (!(config.vegetation_chance > 0) || !(rng.nextFloat() < config.vegetation_chance)) continue;
        const nested = ctx.resolvePlaced(config.vegetation_feature);
        if (!nested) continue;
        // VegetationPatchFeature: place at pos.relative(surface.direction.opposite);
        // the waterlogged variant first shifts down by one (placementPos.below()).
        const base = waterlogged ? movePos(p, 'down') : p;
        const target = movePos(base, ceiling ? 'down' : 'up');
        const ok = placeWithFeature(nested.placement, nested.entry.impl, ctx, rng, target);
        if (ok && waterlogged) {
          const placed = world.stateAt(p.x, p.y, p.z);
          const props = properties263(blockForState(placed)?.name || '');
          if (props && props.some((q) => q.name === 'waterlogged')) {
            world.setState(p.x, p.y, p.z, withProperty263(placed, 'waterlogged', 'true'));
          }
        }
      }
      return vegetationSurface.length > 0;
    },
  };
}

// ---- MonsterRoomFeature (dungeons) ------------------------------------

export function makeMonsterRoomFeature() {
  const AIR = defaultState263('cave_air');
  const COBBLE = defaultState263('cobblestone');
  const MOSSY = defaultState263('mossy_cobblestone');
  const CHEST = defaultState263('chest');
  const SPAWNER = defaultState263('spawner');
  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const canReplace = (s) => stateTag(s, world.tags, 'minecraft:features_cannot_replace') === false;
      const safeSet = (x, y, z, state) => {
        if (!canReplace(world.stateAt(x, y, z))) return;
        world.setState(x, y, z, state);
        if (ctx.onPlace) ctx.onPlace(ctx.featureId, x, y, z, state, null, ctx.decorChunk);
      };
      const xr = rng.nextInt(2) + 2;
      const zr = rng.nextInt(2) + 2;
      const minX = -xr - 1, maxX = xr + 1, minZ = -zr - 1, maxZ = zr + 1;
      let holes = 0;
      for (let dx = minX; dx <= maxX; dx++) {
        for (let dy = -1; dy <= 4; dy++) {
          for (let dz = minZ; dz <= maxZ; dz++) {
            const x = origin.x + dx, y = origin.y + dy, z = origin.z + dz;
            const solid = isSolidBlock263(world.stateAt(x, y, z));
            if (dy === -1 && !solid) return false;
            if (dy === 4 && !solid) return false;
            if ((dx === minX || dx === maxX || dz === minZ || dz === maxZ) && dy === 0
              && isAir263(world.stateAt(x, y, z)) && isAir263(world.stateAt(x, y + 1, z))) holes++;
          }
        }
      }
      if (holes < 1 || holes > 5) return false;
      for (let dx = minX; dx <= maxX; dx++) {
        for (let dy = 3; dy >= -1; dy--) {
          for (let dz = minZ; dz <= maxZ; dz++) {
            const x = origin.x + dx, y = origin.y + dy, z = origin.z + dz;
            const wallState = world.stateAt(x, y, z);
            if (dx === minX || dy === -1 || dz === minZ || dx === maxX || dy === 4 || dz === maxZ) {
              if (y >= world.minY && !isSolidBlock263(world.stateAt(x, y - 1, z))) { safeSet(x, y, z, AIR); continue; }
              if (!isSolidBlock263(wallState) || blockForState(wallState)?.name === 'chest') continue;
              if (dy === -1 && rng.nextInt(4) !== 0) { safeSet(x, y, z, MOSSY); continue; }
              safeSet(x, y, z, COBBLE);
              continue;
            }
            const nm = blockForState(wallState)?.name;
            if (nm === 'chest' || nm === 'spawner') continue;
            safeSet(x, y, z, AIR);
          }
        }
      }
      outer: for (let cc = 0; cc < 2; cc++) {
        for (let i = 0; i < 3; i++) {
          const x = origin.x + rng.nextInt(xr * 2 + 1) - xr;
          const z = origin.z + rng.nextInt(zr * 2 + 1) - zr;
          const y = origin.y;
          if (!isAir263(world.stateAt(x, y, z))) continue;
          let walls = 0;
          for (const d of ['north', 'south', 'west', 'east']) {
            const v = DIR_VEC[d];
            if (isSolidBlock263(world.stateAt(x + v[0], y + v[1], z + v[2]))) walls++;
          }
          if (walls !== 1) continue;
          safeSet(x, y, z, CHEST);
          break outer;
        }
      }
      safeSet(origin.x, origin.y, origin.z, SPAWNER);
      return true;
    },
  };
}

// ---- selector features -------------------------------------------------

function placeNested263(ctx, rng, origin, ref) {
  const resolved = ctx.resolvePlaced(ref);
  if (!resolved) return false;
  return placeWithFeature(resolved.placement, resolved.entry.impl, ctx, rng, origin);
}

export function makeRandomSelectorFeature(config) {
  return {
    place(ctx, rng, origin) {
      for (const entry of config.features || []) {
        const f = rng.nextFloat();
        if (!(f < entry.chance)) continue;
        return placeNested263(ctx, rng, origin, entry.feature);
      }
      return placeNested263(ctx, rng, origin, config.default);
    },
  };
}

export function makeWeightedSelectorFeature(config) {
  const entries = config.features || [];
  return {
    place(ctx, rng, origin) {
      if (!entries.length) return false;
      const idx = weightedPickIdx(rng, entries.map((e) => e.weight | 0));
      return placeNested263(ctx, rng, origin, entries[idx].data);
    },
  };
}

export function makeSimpleSelectorFeature(config) {
  const entries = config.features || [];
  return {
    place(ctx, rng, origin) {
      if (!entries.length) return false;
      const idx = rng.nextInt(entries.length);
      return placeNested263(ctx, rng, origin, entries[idx]);
    },
  };
}

export function makeBooleanSelectorFeature(config) {
  return {
    place(ctx, rng, origin) {
      const pick = rng.nextBoolean() ? config.feature_true : config.feature_false;
      return placeNested263(ctx, rng, origin, pick);
    },
  };
}

export function makeSequenceFeature(config) {
  const entries = config.features || [];
  return {
    place(ctx, rng, origin) {
      for (const ref of entries) {
        if (!placeNested263(ctx, rng, origin, ref)) return false;
      }
      return true;
    },
  };
}

// ---- geodes (GeodeFeature) ----------------------------------------------
// The geode noise is a single-octave parity NormalNoise seeded from the world
// seed through a LegacyRandomSource (NOT the feature Xoroshiro stream).
function createGeodeNoise263(worldSeed) {
  const legacy = new LegacyRandomSource263(worldSeed);
  const firstSeed = legacy.nextLong();
  const secondSeed = legacy.nextLong();
  const baseAmplitude = computeParityBaseAmplitude263(-4, [1.0]);
  const proto = new NormalNoise263({ base_octave: -4, octave_count: 1, base_amplitude: baseAmplitude });
  const layers = [];
  for (const o of proto.octaves) {
    const name = 'octave_' + o.index;
    const firstSrc = new LegacyRandomSource263(BigInt.asIntN(64, BigInt(javaStringHash263(name)) ^ firstSeed));
    const secondSrc = new LegacyRandomSource263(BigInt.asIntN(64, BigInt(javaStringHash263(name)) ^ secondSeed));
    const first = new PerlinNoise263(firstSrc);
    const second = new PerlinNoise263(secondSrc);
    const amp = Math.fround(proto.normalizationFactor * o.amplitude);
    layers.push({ noise: first, frequency: o.frequency, amplitude: amp });
    layers.push({ noise: second, frequency: o.frequency * NOISE_CONSTANTS.INPUT_FACTOR, amplitude: amp });
  }
  return new NoiseStack263(layers);
}

function makeGeodeFeature(config, stateFor, worldSeed) {
  const bs = config.blocks;
  const layerCfg = config.layers || {};
  const filling = layerCfg.filling ?? 1.7;
  const innerLayer = layerCfg.inner_layer ?? 2.2;
  const middleLayer = layerCfg.middle_layer ?? 3.2;
  const outerLayer = layerCfg.outer_layer ?? 4.2;
  const crackCfg = config.crack || {};
  const generateCrackChance = crackCfg.generate_crack_chance ?? 1.0;
  const baseCrackSize = crackCfg.base_crack_size ?? 2.0;
  const crackPointOffset = crackCfg.crack_point_offset ?? 2;
  const usePotentialPlacementsChance = config.use_potential_placements_chance ?? 0.35;
  const useAlternateLayer0Chance = config.use_alternate_layer0_chance ?? 0.0;
  const placementsRequireLayer0Alternate = config.placements_require_layer0_alternate ?? true;
  const outerWallDistance = config.outer_wall_distance || { type: 'minecraft:uniform', min_inclusive: 4, max_inclusive: 5 };
  const distributionPoints = config.distribution_points || { type: 'minecraft:uniform', min_inclusive: 3, max_inclusive: 4 };
  const pointOffset = config.point_offset || { type: 'minecraft:uniform', min_inclusive: 1, max_inclusive: 2 };
  const minGenOffset = config.min_gen_offset ?? -16;
  const maxGenOffset = config.max_gen_offset ?? 16;
  const noiseMultiplier = config.noise_multiplier ?? 0.05;
  const invalidBlocksThreshold = config.invalid_blocks_threshold;
  const innerPlacementNames = (bs.inner_placements || []).map((id) => String(id).replace(/^minecraft:/, ''));
  const maxInclusive = (p) => (p.type === 'minecraft:constant' ? (p.value | 0) : (p.max_inclusive | 0));
  let noise = null;

  const stateName = (st) => (blockForState(st) || {}).name;
  const hasProp = (st, prop) => (properties263(stateName(st)) || []).some((q) => q.name === prop);
  const isSourceFluid = (st) => {
    const name = stateName(st);
    if (!name) return false;
    if (name === 'water') return (valueOfState263(st, 'level') ?? '0') === '0';
    return valueOfState263(st, 'waterlogged') === 'true';
  };
  const canClusterGrow = (st) => isAir263(st) || (stateName(st) === 'water' && (valueOfState263(st, 'level') ?? '0') === '0');

  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      if (!noise) noise = createGeodeNoise263(worldSeed);
      const points = [];
      const numPoints = sampleIntProvider(distributionPoints, rng);
      const crackPoints = [];
      const crackSizeAdjustment = numPoints / maxInclusive(outerWallDistance);
      const innerAir = 1.0 / Math.sqrt(filling);
      const innermostBlockLayer = 1.0 / Math.sqrt(innerLayer + crackSizeAdjustment);
      const innerCrust = 1.0 / Math.sqrt(middleLayer + crackSizeAdjustment);
      const outerCrust = 1.0 / Math.sqrt(outerLayer + crackSizeAdjustment);
      const crackSize = 1.0 / Math.sqrt(baseCrackSize + rng.nextDouble() / 2.0 + (numPoints > 3 ? crackSizeAdjustment : 0.0));
      const shouldGenerateCrack = rng.nextFloat() < generateCrackChance;
      let numInvalidPoints = 0;
      for (let i = 0; i < numPoints; i++) {
        const dx = sampleIntProvider(outerWallDistance, rng);
        const dy = sampleIntProvider(outerWallDistance, rng);
        const dz = sampleIntProvider(outerWallDistance, rng);
        const pos = { x: origin.x + dx, y: origin.y + dy, z: origin.z + dz };
        const st = world.stateAt(pos.x, pos.y, pos.z);
        if ((isAir263(st) || stateTag(st, world.tags, bs.invalid_blocks)) && ++numInvalidPoints > invalidBlocksThreshold) {
          return false;
        }
        points.push({ pos, offset: sampleIntProvider(pointOffset, rng) });
      }
      if (shouldGenerateCrack) {
        const offsetIndex = rng.nextInt(4);
        const crackOffset = numPoints * 2 + 1;
        if (offsetIndex === 0) {
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 7, z: origin.z });
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 5, z: origin.z });
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 1, z: origin.z });
        } else if (offsetIndex === 1) {
          crackPoints.push({ x: origin.x, y: origin.y + 7, z: origin.z + crackOffset });
          crackPoints.push({ x: origin.x, y: origin.y + 5, z: origin.z + crackOffset });
          crackPoints.push({ x: origin.x, y: origin.y + 1, z: origin.z + crackOffset });
        } else if (offsetIndex === 2) {
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 7, z: origin.z + crackOffset });
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 5, z: origin.z + crackOffset });
          crackPoints.push({ x: origin.x + crackOffset, y: origin.y + 1, z: origin.z + crackOffset });
        } else {
          crackPoints.push({ x: origin.x, y: origin.y + 7, z: origin.z });
          crackPoints.push({ x: origin.x, y: origin.y + 5, z: origin.z });
          crackPoints.push({ x: origin.x, y: origin.y + 1, z: origin.z });
        }
      }
      const cannotReplaceTag = bs.cannot_replace;
      const canReplace = (st) => !stateTag(st, world.tags, cannotReplaceTag);
      const safeSetBlock = (p, st) => {
        if (canReplace(world.stateAt(p.x, p.y, p.z))) world.setState(p.x, p.y, p.z, st);
      };
      const potentialCrystalPlacements = [];
      const minX = origin.x + minGenOffset, maxX = origin.x + maxGenOffset;
      const minY = origin.y + minGenOffset, maxY = origin.y + maxGenOffset;
      const minZ = origin.z + minGenOffset, maxZ = origin.z + maxGenOffset;
      const invSqrt = (v) => 1.0 / Math.sqrt(v);
      // BlockPos.betweenClosed: x fastest, then y, then z.
      for (let z = minZ; z <= maxZ; z++) {
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const p = { x, y, z };
            const noiseOffset = noise.get(x, y, z) * noiseMultiplier;
            let distSumShell = 0.0;
            for (const pt of points) {
              const dx = x - pt.pos.x, dy = y - pt.pos.y, dz = z - pt.pos.z;
              distSumShell += invSqrt(dx * dx + dy * dy + dz * dz + pt.offset) + noiseOffset;
            }
            if (distSumShell < outerCrust) continue;
            if (distSumShell >= innerAir) {
              safeSetBlock(p, stateFromProvider263(bs.filling_provider, world, rng, p, stateFor));
              continue;
            }
            let distSumCrack = 0.0;
            for (const cp of crackPoints) {
              const dx = x - cp.x, dy = y - cp.y, dz = z - cp.z;
              distSumCrack += invSqrt(dx * dx + dy * dy + dz * dz + crackPointOffset) + noiseOffset;
            }
            if (shouldGenerateCrack && distSumCrack >= crackSize) {
              safeSetBlock(p, defaultState263('air'));
              continue;
            }
            if (distSumShell >= innermostBlockLayer) {
              const useAlternateLayer = rng.nextFloat() < useAlternateLayer0Chance;
              safeSetBlock(p, stateFromProvider263(
                useAlternateLayer ? bs.alternate_inner_layer_provider : bs.inner_layer_provider,
                world, rng, p, stateFor));
              if ((placementsRequireLayer0Alternate && !useAlternateLayer) || !(rng.nextFloat() < usePotentialPlacementsChance)) continue;
              potentialCrystalPlacements.push({ x, y, z });
              continue;
            }
            if (distSumShell >= innerCrust) {
              safeSetBlock(p, stateFromProvider263(bs.middle_layer_provider, world, rng, p, stateFor));
              continue;
            }
            if (!(distSumShell >= outerCrust)) continue;
            safeSetBlock(p, stateFromProvider263(bs.outer_layer_provider, world, rng, p, stateFor));
          }
        }
      }
      if (innerPlacementNames.length > 0) {
        outer: for (const crystalPos of potentialCrystalPlacements) {
          let state = defaultState263(innerPlacementNames[rng.nextInt(innerPlacementNames.length)]);
          for (const dir of ALL_DIRECTIONS263) {
            if (hasProp(state, 'facing')) {
              state = withProperty263(state, 'facing', dirName263(dir));
            }
            const placePos = { x: crystalPos.x + dir.x, y: crystalPos.y + dir.y, z: crystalPos.z + dir.z };
            const placeState = world.stateAt(placePos.x, placePos.y, placePos.z);
            if (hasProp(state, 'waterlogged')) {
              state = withProperty263(state, 'waterlogged', isSourceFluid(placeState) ? 'true' : 'false');
            }
            if (!canClusterGrow(placeState)) continue;
            safeSetBlock(placePos, state);
            continue outer;
          }
        }
      }
      return true;
    },
  };
}

const ALL_DIRECTIONS263 = [
  { x: 0, y: -1, z: 0 }, { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 },
  { x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 },
];

function dirName263(d) {
  if (d.y < 0) return 'down';
  if (d.y > 0) return 'up';
  if (d.z < 0) return 'north';
  if (d.z > 0) return 'south';
  if (d.x < 0) return 'west';
  return 'east';
}

// ---- fallen trees (FallenTreeFeature) ------------------------------------
// Direction.Plane.HORIZONTAL iterates Direction.values(): N, S, W, E.
const HORIZONTAL_D263 = [[0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

function shuffleList263(rng, list) {
  for (let i = list.length; i > 1; i--) {
    const j = rng.nextInt(i);
    const tmp = list[i - 1];
    list[i - 1] = list[j];
    list[j] = tmp;
  }
  return list;
}

function makeFallenDecorator263(cfg) {
  const type = String(cfg.type).replace(/^minecraft:/, '');
  if (type === 'attached_to_logs') {
    const dirs = (cfg.directions || []).map((d) => DIR_VEC[d]).filter(Boolean);
    return {
      place(ctx, rng) {
        const world = ctx.world;
        for (const logPos of shuffleList263(rng, ctx.logs.slice())) {
          const v = dirs[rng.nextInt(dirs.length)];
          const p = { x: logPos.x + v[0], y: logPos.y + v[1], z: logPos.z + v[2] };
          if (rng.nextFloat() > cfg.probability) continue;
          if (!isAir263(world.stateAt(p.x, p.y, p.z))) continue;
          world.setState(p.x, p.y, p.z, stateFromProvider263(cfg.block_provider, world, rng, p, ctx.stateFor));
        }
      },
    };
  }
  if (type === 'trunk_vine') {
    return {
      place(ctx, rng) {
        const world = ctx.world;
        for (const p of ctx.logs) {
          if (rng.nextInt(3) > 0 && isAir263(world.stateAt(p.x - 1, p.y, p.z))) {
            world.setState(p.x - 1, p.y, p.z, stateWith263('vine', { east: 'true' }));
          }
          if (rng.nextInt(3) > 0 && isAir263(world.stateAt(p.x + 1, p.y, p.z))) {
            world.setState(p.x + 1, p.y, p.z, stateWith263('vine', { west: 'true' }));
          }
          if (rng.nextInt(3) > 0 && isAir263(world.stateAt(p.x, p.y, p.z - 1))) {
            world.setState(p.x, p.y, p.z - 1, stateWith263('vine', { south: 'true' }));
          }
          if (rng.nextInt(3) > 0 && isAir263(world.stateAt(p.x, p.y, p.z + 1))) {
            world.setState(p.x, p.y, p.z + 1, stateWith263('vine', { north: 'true' }));
          }
        }
      },
    };
  }
  if (type === 'shelf_mushroom') {
    const isMushroom = (state) => (blockForState(state) || {}).name === 'shelf_mushroom';
    const replaceable = (world, p) => !isSolidBlock263(world.stateAt(p.x, p.y, p.z));
    const waterNearby = (world, p) => {
      const isWater = (x, y, z) => fluidNameAtState263(world.stateAt(x, y, z)) === 'water';
      return isWater(p.x, p.y, p.z) || isWater(p.x + 1, p.y, p.z) || isWater(p.x - 1, p.y, p.z)
        || isWater(p.x, p.y, p.z - 1) || isWater(p.x, p.y, p.z + 1);
    };
    const hasMushroom = (world, p) => isMushroom(world.stateAt(p.x, p.y, p.z));
    const adjacentMushroom = (world, p) => {
      for (const v of HORIZONTAL_D263) {
        if (hasMushroom(world, { x: p.x + v[0], y: p.y, z: p.z + v[2] })) return true;
      }
      return false;
    };
    const placeMushroom = (world, rng, p, facing) => {
      const age = rng.nextInt(2);
      world.setState(p.x, p.y, p.z, stateWith263('shelf_mushroom', { age: String(age), facing }));
    };
    return {
      place(ctx, rng) {
        const world = ctx.world;
        if (rng.nextFloat() >= cfg.probability) return;
        const logs = ctx.logs;
        if (logs.length === 0) return;
        const fallen = logs[0].y === logs[logs.length - 1].y;
        if (fallen) {
          const first = logs[0], last = logs[logs.length - 1];
          const dirs = first.x !== last.x ? ['north', 'south'] : ['east', 'west'];
          for (const logPos of logs) {
            for (const dn of dirs) {
              if (rng.nextFloat() > 0.25) continue;
              const v = DIR_VEC[dn];
              const p = { x: logPos.x + v[0], y: logPos.y, z: logPos.z + v[2] };
              if (!replaceable(world, p) || waterNearby(world, p)) continue;
              if (adjacentMushroom(world, p) || adjacentMushroom(world, logPos)) continue;
              placeMushroom(world, rng, p, dn);
            }
          }
        } else {
          const firstDir = HORIZONTAL_D263[rng.nextInt(4)];
          const clockwise = [-firstDir[2], 0, firstDir[0]];
          const dirs = [firstDir, clockwise];
          const baseY = logs[0].y;
          outer: for (const logPos of logs) {
            const dy = logPos.y - baseY;
            if (dy < 1 || dy > 4) continue;
            for (const v of dirs) {
              if (rng.nextFloat() > 0.25) continue;
              const p = { x: logPos.x + v[0], y: logPos.y, z: logPos.z + v[2] };
              if (!replaceable(world, p) || waterNearby(world, p)) continue;
              if (hasMushroom(world, { x: p.x, y: p.y - 1, z: p.z })) continue;
              placeMushroom(world, rng, p, DIR_NAME_OF(v));
              continue outer;
            }
          }
        }
      },
    };
  }
  return { place() {} };
}

function DIR_NAME_OF(v) {
  for (const [name, vec] of Object.entries(DIR_VEC)) {
    if (vec[0] === v[0] && vec[1] === v[1] && vec[2] === v[2]) return name;
  }
  return 'up';
}

export function makeFallenTreeFeature(config, stateFor) {
  const trunkProvider = config.trunk_provider;
  const logLength = config.log_length;
  const stumpDecorators = (config.stump_decorators || []).map(makeFallenDecorator263);
  const logDecorators = (config.log_decorators || []).map(makeFallenDecorator263);

  const validTreePos = (world, p) => {
    const st = world.stateAt(p.x, p.y, p.z);
    return isAir263(st) || stateTag(st, world.tags, 'minecraft:replaceable_by_trees');
  };
  const overSolidGround = (world, p) => isFaceSturdy263(world, p.x, p.y - 1, p.z);

  const runDecorators = (decorators, world, rng, logPositions) => {
    if (decorators.length === 0) return;
    const seen = new Set();
    const logs = [];
    for (const p of logPositions) {
      const k = p.x + ',' + p.y + ',' + p.z;
      if (seen.has(k)) continue;
      seen.add(k);
      logs.push(p);
    }
    const ordered = javaHashSetOrder263(logs).sort((a, b) => a.y - b.y);
    const ctx = { world, stateFor, logs: ordered, leaves: [], roots: [] };
    for (const dec of decorators) dec.place(ctx, rng);
  };

  const placeLogBlock = (world, rng, p, axis) => {
    let st = stateFromProvider263(trunkProvider, world, rng, p, stateFor);
    if (axis) st = withProperty263(st, 'axis', axis);
    world.setState(p.x, p.y, p.z, st);
    return { x: p.x, y: p.y, z: p.z };
  };

  return {
    place(ctx, rng, origin) {
      const world = ctx.world;
      const stump = placeLogBlock(world, rng, origin, null);
      runDecorators(stumpDecorators, world, rng, [stump]);
      const dir = HORIZONTAL_D263[rng.nextInt(4)];
      const logLen = sampleIntProvider(logLength, rng) - 2;
      let start = {
        x: origin.x + dir[0] * (2 + rng.nextInt(2)),
        y: origin.y,
        z: origin.z + dir[2] * (2 + rng.nextInt(2)),
      };
      start = { x: start.x, y: start.y + 1, z: start.z };
      for (let i = 0; i < 6; i++) {
        if (validTreePos(world, start) && overSolidGround(world, start)) break;
        start = { x: start.x, y: start.y - 1, z: start.z };
      }
      let gap = 0;
      let ok = true;
      let cur = start;
      for (let i = 0; i < logLen; i++) {
        if (!validTreePos(world, cur)) { ok = false; break; }
        if (!overSolidGround(world, cur)) {
          if (++gap > 2) { ok = false; break; }
        } else gap = 0;
        cur = { x: cur.x + dir[0], y: cur.y + dir[1], z: cur.z + dir[2] };
      }
      if (ok) {
        const axis = dir[0] !== 0 ? 'x' : 'z';
        const placed = [];
        cur = start;
        for (let i = 0; i < logLen; i++) {
          placed.push(placeLogBlock(world, rng, cur, axis));
          cur = { x: cur.x + dir[0], y: cur.y + dir[1], z: cur.z + dir[2] };
        }
        runDecorators(logDecorators, world, rng, placed);
      }
      return true;
    },
  };
}

// Standalone TreeFeature for oracle probes (same code path as the generator).
export function makeStandaloneTree263(config) {
  const stateFor = (name) => defaultState263(String(name).replace(/^minecraft:/, ''));
  const api = {
    sampleIntProvider,
    stateFromProvider: stateFromProvider263,
    withProperty: withProperty263,
    javaHashSetOrder: javaHashSetOrder263,
    blockForState,
    isAir: isAir263,
    isSolidRender: isSolidRender263,
    fluidNameAtState: fluidNameAtState263,
    properties263,
    valueOfState: valueOfState263,
    stateWith: stateWith263,
  };
  return { feature: makeTreeFeature(config, stateFor, api), stateFor };
}

// ---- decoration driver -------------------------------------------------

export function createFeatureContext263(opts) {
  const {
    seed, order, biomeFeatures, features, placed, tags, stateFor,
    minY, height, seaLevel, blocks, onPlace, stats, structurePlacer,
    featureProf = null, featureWasm = null, placedIndex = null,
  } = opts;
  // Rust feature stage: per placed feature the driver asks the table first.
  // Features not in the table (trees, lakes, ...) stay on the JS path.
  const canRust = (id) => {
    if (!featureWasm || !featureWasm.ready || !placedIndex) return -1;
    const idx = placedIndex.get(id);
    if (idx === undefined || !featureWasm.canRun(idx)) return -1;
    return idx;
  };
  // Per-feature-step records: { ms, writes, tried, placed, calls } keyed by
  // "step:featureId". Built on demand; null on the shipped path.
  const featProf = featureProf;
  const featRec = (step, id) => {
    const key = step + ':' + id;
    let r = featProf.byKey.get(key);
    if (!r) { r = { step, id, ms: 0, writes: 0, tried: 0, placed: 0, calls: 0 }; featProf.byKey.set(key, r); }
    return r;
  };
  const featureCache = new Map();
  const decorationSeeds = new Map();
  const rng = new WorldgenRandom263(0);
  // Per-step index of the global PlacedFeature order. The driver used to call
  // order[step].indexOf(id) for every candidate feature of every decorated
  // chunk: a multi-thousand-entry array scan, tens of millions of string
  // compares per chunk. The Map answers it in one lookup.
  let orderIndex = null;
  const stepIndexOf = (step, id) => {
    if (!orderIndex) {
      orderIndex = order.map((ids) => {
        const m = new Map();
        for (let i = 0; i < ids.length; i++) if (!m.has(ids[i])) m.set(ids[i], i);
        return m;
      });
    }
    const hit = orderIndex[step].get(id);
    return hit === undefined ? -1 : hit;
  };
  if (featProf) {
    featProf.byKey = new Map();
    featProf.byStep = new Map();
  }

  const treeApi = {
    sampleIntProvider,
    stateFromProvider: stateFromProvider263,
    withProperty: withProperty263,
    javaHashSetOrder: javaHashSetOrder263,
    blockForState,
    isAir: isAir263,
    fluidNameAtState: fluidNameAtState263,
    properties263,
    valueOfState: valueOfState263,
    stateWith: stateWith263,
  };

  const gapApi = {
    stateFor,
    stateFromProvider: (p, world, rng, pos) => stateFromProvider263(p, world, rng, pos, stateFor),
    testPredicate: (pred, world, pos) => testBlockPredicate263(pred, world, pos),
    sampleInt: sampleIntProvider,
    sampleHeight: (h, rng, ctx) => sampleHeight(h, rng, ctx),
    withProperty: withProperty263,
    canSurvive: (world, state, pos) => canSurvive263(world, state, pos),
    fluidNameAt: fluidNameAt263,
    stateTag: (state, world, tag) => stateTag(state, world.tags, tag),
    placeRef: (ctx, rng, origin, ref) => placeNested263(ctx, rng, origin, ref),
    placeWithFeature: (placement, featureData, ctx, rng, origin) => placeWithFeature(placement, featureData, ctx, rng, origin),
    makeImpl: (config) => makeImpl(config),
    blockForState, isAir: isAir263, defaultState: defaultState263,
    stateWith: stateWith263, properties: properties263, valueOfState: valueOfState263,
    isSolidBlock: isSolidBlock263, blocksMotion: blocksMotion263,
    stateTagName: (state, world, tag) => stateTag(state, world.tags, tag),
    recordBlockEntity: (ctx, x, y, z, nbt, block, info) => {
      if (ctx && typeof ctx.onBlockEntity === 'function') return ctx.onBlockEntity(x, y, z, nbt, block, info);
      if (ctx && ctx.world && typeof ctx.world.recordFeatureBlockEntity === 'function') {
        return ctx.world.recordFeatureBlockEntity(x, y, z, block, nbt);
      }
    },
  };

  function makeImpl(config) {
    if (!config) return null;
    switch (config.type) {
      case 'minecraft:tree': return globalThis.__NO_TREE ? null : makeTreeFeature(config, stateFor, treeApi);
      case 'minecraft:ore': return makeOreFeature(config, stateFor);
      case 'minecraft:disk': return makeDiskFeature(config, stateFor);
      case 'minecraft:underwater_magma': return makeUnderwaterMagmaFeature(config);
      case 'minecraft:lake': return makeLakeFeature(config);
      case 'minecraft:spring_feature': return makeSpringFeature(config);
      case 'minecraft:simple_block': return makeSimpleBlockFeature(config);
      case 'minecraft:block_column': return makeBlockColumnFeature(config);
      case 'minecraft:multiface_growth': return makeMultifaceGrowthFeature(config);
      case 'minecraft:vines': return makeVinesFeature(config);
      case 'minecraft:vegetation_patch': return makeVegetationPatchFeature(config, false);
      case 'minecraft:waterlogged_vegetation_patch': return makeVegetationPatchFeature(config, true);
      case 'minecraft:monster_room': return makeMonsterRoomFeature(config);
      case 'minecraft:huge_brown_mushroom': return makeHugeMushroomFeature(config, false);
      case 'minecraft:huge_red_mushroom': return makeHugeMushroomFeature(config, true);
      case 'minecraft:fallen_tree': return makeFallenTreeFeature(config, stateFor);
      case 'minecraft:geode': return makeGeodeFeature(config, stateFor, seed);
      case 'minecraft:random_selector': return makeRandomSelectorFeature(config);
      case 'minecraft:weighted_random_selector': return makeWeightedSelectorFeature(config);
      case 'minecraft:simple_random_selector': return makeSimpleSelectorFeature(config);
      case 'minecraft:random_boolean_selector': return makeBooleanSelectorFeature(config);
      case 'minecraft:sequence': return makeSequenceFeature(config);
      default: return makeGapFeature(config, gapApi);
    }
  }

  function featureFor(id) {
    if (featureCache.has(id)) return featureCache.get(id);
    const config = features.get(id);
    const impl = makeImpl(config);
    const entry = impl ? { impl, config } : null;
    featureCache.set(id, entry);
    return entry;
  }

  const inlineCache = new WeakMap();
  function featureForConfig(config) {
    if (!config || typeof config !== 'object') return null;
    let entry = inlineCache.get(config);
    if (entry !== undefined) return entry;
    const impl = makeImpl(config);
    entry = impl ? { impl, config } : null;
    inlineCache.set(config, entry);
    return entry;
  }

  // A PlacedFeature reference: registry id (configured or placed) or the
  // inline { feature, placement } shape used by vegetation_patch configs.
  function resolvePlaced(ref) {
    if (typeof ref === 'string') {
      const id = ref.startsWith('minecraft:') ? ref : 'minecraft:' + ref;
      const placedDef = placed.get(id);
      if (placedDef) {
        const entry = featureFor(placedDef.feature);
        return entry ? { placement: placedDef.placement || [], entry } : null;
      }
      const entry = featureFor(id);
      return entry ? { placement: [], entry } : null;
    }
    if (ref && typeof ref === 'object') {
      const placement = ref.placement || [];
      if (typeof ref.feature === 'string') {
        const entry = featureFor(ref.feature);
        return entry ? { placement, entry } : null;
      }
      const entry = featureForConfig(ref.feature);
      return entry ? { placement, entry } : null;
    }
    return null;
  }

  function decorationSeedFor(cx, cz) {
    const key = cx + ',' + cz;
    const hit = decorationSeeds.get(key);
    if (hit !== undefined) return hit;
    rng.setSeed(BigInt(seed));
    const xs = rng.nextLong() | 1n;
    const zs = rng.nextLong() | 1n;
    const res = BigInt.asIntN(64, ((BigInt(cx * 16) * xs + BigInt(cz * 16) * zs) ^ BigInt(seed)));
    decorationSeeds.set(key, res);
    return res;
  }

  // Invert the biome -> step -> feature table once: "which biomes carry this
  // feature" is then one Set lookup, instead of a scan of every step list on
  // every biome filter test.
  let featureBiomes = null;
  function biomeHasFeature(biome, id) {
    if (!featureBiomes) {
      featureBiomes = new Map();
      for (const b of Object.keys(biomeFeatures)) {
        for (const step of biomeFeatures[b] || []) {
          for (const fid of step) {
            let set = featureBiomes.get(fid);
            if (!set) featureBiomes.set(fid, set = new Set());
            set.add(b);
          }
        }
      }
    }
    const set = featureBiomes.get(id);
    return !!set && set.has(biome);
  }

  // Distinct biome ids per chunk, cached on the chunk: the raw biomes array is
  // 1,536 cells and the 3x3 neighbourhood was rescanned per decorated chunk.
  const biomeIdsOf = new WeakMap();
  function possibleBiomes(chunks, cx, cz) {
    const ids = new Set();
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = chunks.get(chunkKey(cx + dx, cz + dz));
        if (!c) continue;
        let set = biomeIdsOf.get(c);
        if (!set) {
          set = new Set();
          for (const id of c.biomes) set.add(id | 0);
          biomeIdsOf.set(c, set);
        }
        for (const id of set) ids.add(id);
      }
    }
    const names = new Set();
    for (const id of ids) {
      const b = getBiome263(id);
      if (b) names.add('minecraft:' + b.name);
    }
    return names;
  }

  function applyDecorations(world, decoratedChunks) {
    if (featureWasm && featureWasm.ready) featureWasm.begin(world);
    for (const [cx, cz] of decoratedChunks) {
      const tChunk = featProf ? nowMsFeat() : 0;
      let featMs = 0;
      const tPb = featProf ? nowMsFeat() : 0;
      const biomes = possibleBiomes(world.chunks, cx, cz);
      if (featProf) featureProf.pbMs = (featureProf.pbMs || 0) + (nowMsFeat() - tPb);
      const origin = { x: cx * 16, y: minY, z: cz * 16 };
      const decoSeed = decorationSeedFor(cx, cz);
      for (let step = 0; step < order.length; step++) {
        // Structures whose GenerationStep ordinal is this step are placed
        // before that step's features (ChunkGenerator.applyBiomeDecoration).
        if (structurePlacer && step === 3) structurePlacer(world, cx, cz, decoSeed, rng);
        const candidates = new Set();
        for (const biome of biomes) {
          const lists = biomeFeatures[biome] || [];
          const stepFeatures = lists[step];
          if (!stepFeatures) continue;
          for (const id of stepFeatures) candidates.add(id);
        }
        if (!candidates.size) continue;
        const ordered = [];
        for (const id of candidates) {
          const idx = stepIndexOf(step, id);
          if (idx >= 0) ordered.push([idx, id]);
        }
        ordered.sort((a, b) => a[0] - b[0]);
        if (globalThis.__ORD_LOG && cx === 0 && cz === 0) console.log('ORDER', step, ordered.map((o) => o[1]).join(' '));
        for (const [idx, id] of ordered) {
          const placedDef = placed.get(id);
          if (!placedDef) continue;
          const entry = featureFor(placedDef.feature);
          if (!entry) continue;
          const tFeat = featProf ? nowMsFeat() : 0;
          const wFeat = featProf ? world.writes : 0;
          const seedVal = BigInt.asIntN(64, decoSeed + BigInt(idx) + BigInt(10000 * step));
          if (globalThis.__MC263_TRACE === id) console.log('SEED', cx, cz, step, idx, seedVal.toString());
          rng.setSeed(seedVal);
          const ctx = {
            world, featureId: id, minY, height, seaLevel, decorChunk: [cx, cz],
            stats,
            featProf: featProf ? { tried: 0, placed: 0 } : undefined,
            biomeHasFeature, blocks, stateFor, onPlace: onPlace, resolvePlaced,
            onBlockEntity: (x, y, z, nbt, block) => {
              if (typeof world.recordFeatureBlockEntity === 'function') {
                world.recordFeatureBlockEntity(x, y, z, block, nbt);
              }
            },
            onOrigin: globalThis.__MC263_ORIGINS && String(id).includes(globalThis.__MC263_ORIGINS)
              ? (fid, ox, oy, oz, ch) => console.log('ORIGIN', ch.join(','), fid, ox, oy, oz)
              : undefined,
          };
          const rustIdx = canRust(id);
          const ranRust = rustIdx >= 0 && featureWasm.run(rustIdx, cx, cz, seedVal,
            origin.x, origin.y, origin.z);
          if (!ranRust) placeWithFeature(placedDef.placement || [], entry.impl, ctx, rng, origin);
          else if (featProf) world.writes += featureWasm.lastWrites || 0;
          if (featProf) {
            const rec = featRec(step, id);
            const dFeat = nowMsFeat() - tFeat;
            rec.ms += dFeat;
            featMs += dFeat;
            rec.writes += world.writes - wFeat;
            rec.calls++;
            if (ctx.featProf) {
              rec.tried += ctx.featProf.tried;
              rec.placed += ctx.featProf.placed;
            }
          }
        }
      }
      if (featProf) {
        featProf.setupMs = (featProf.setupMs || 0) + (nowMsFeat() - tChunk - featMs);
        featProf.chunks = (featProf.chunks || 0) + 1;
      }
    }
  }

  return { applyDecorations, decorationSeedFor, biomeHasFeature, resolvePlaced, biomeZoomSeed: obfuscateSeed263(seed) };
}

const EMPTY_TAG = new Set();

export const FEATURE263_MIN_Y = -64;
export const FEATURE263_HEIGHT = 384;
export { AIR as FEATURE263_AIR, isAir263, defaultState263 };
