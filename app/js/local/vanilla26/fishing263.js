// fishing263.js — real 26.3 fishing tables and FishingHook timing.
//
// Data: app/data/fishing263.json (copied below so the module works in the
// browser without a fetch). Verified against the official 26.3 release data
// files (data/minecraft/loot_table/gameplay/fishing.json and
// gameplay/fishing/{fish,junk,treasure}.json, copied verbatim into
// tests/fixtures/263-data/data/minecraft/loot_table/gameplay/fishing/).
// 26.3 uses the newer loot-table syntax (loot_table "value", "condition",
// "modifier", set_potion "id"); the entries, weights, quality, counts,
// functions, biome check and in_open_water condition are:
//   * fishing: junk weight 10 quality -2; treasure weight 5 quality 2 and
//     needs in_open_water; fish weight 85 quality -1.
//   * fish: cod 60, salmon 25, tropical_fish 2, pufferfish 13.
//   * junk: 13 entries (lily_pad 17, leather_boots, leather, bone, water
//     potion, string, fishing_rod, bowl, stick, ink_sac x10, tripwire_hook,
//     rotten_flesh, bamboo only in jungle/sparse_jungle/bamboo_jungle biomes).
//   * treasure: 6 entries (name_tag, saddle, enchanted bow, enchanted fishing
//     rod, enchanted book, nautilus_shell); bow/rod get set_damage 0..0.25 and
//     enchant_with_levels 30.
//
// Effective weight = max(0, weight + quality * luck), with luck = Luck of the
// Sea level + player luck (FishingRodItem 26.3: getFishingLuckBonus, clamped
// to >= 0 by FishingHook). Lure gives lureSpeed = 100 ticks per level
// (getFishingTimeReduction * 20). Wait time is nextInt(100, 600) - lureSpeed
// (Mth.nextInt is inclusive in 26.3). Hooked stage is nextInt(20, 80), bite
// (nibble) is nextInt(20, 40).
//
// Item 13: the real 26.3 fishing tables are evaluated by the same LootTable /
// LootPool rules as vanilla: entry quality uses the exact Luck of the Sea +
// player luck weight (floor(weight + quality * luck), clamped at 0), the
// in_open_water and biome conditions are checked in the real entry order, a
// single valid entry consumes no RNG draw, and nested loot_table entries roll
// their real sub-table. set_damage uses the 26.3 float formula, set_potion /
// set_count match the real modifier data, and enchant_with_levels uses the
// exact EnchantmentHelper cost, supported/primary item tags, weights,
// compatibility, book transmutation and draw order. JavaRandom seeds reproduce
// the vanilla LootTable draw order; a function RNG is accepted for tests.

import LOOT_DATA from './structure-loot-data263.js';
import { JavaRandom } from '../../util/jrandom.js';
import { Xoroshiro263, mixStafford13, seed128FromHash } from './noise263.js';
import { baseEntityValues263, spawnMeta263, sendMetaDiff263 } from './other-meta263.js';
import { playSound263 as emitSound263 } from './sounds263.js';
import { enchantmentsInTag263, enchantmentSupports263 } from './tags263.js';

export const FISHING263 = Object.freeze({
  version: '26.3',
  tables: Object.freeze({
    fishing: Object.freeze({
      type: 'minecraft:fishing',
      entries: Object.freeze([
        Object.freeze({ type: 'loot_table', table: 'junk', weight: 10, quality: -2 }),
        Object.freeze({ type: 'loot_table', table: 'treasure', weight: 5, quality: 2, condition: 'in_open_water' }),
        Object.freeze({ type: 'loot_table', table: 'fish', weight: 85, quality: -1 }),
      ]),
    }),
    fish: Object.freeze({
      type: 'minecraft:fishing',
      entries: Object.freeze([
        Object.freeze({ name: 'cod', weight: 60 }),
        Object.freeze({ name: 'salmon', weight: 25 }),
        Object.freeze({ name: 'tropical_fish', weight: 2 }),
        Object.freeze({ name: 'pufferfish', weight: 13 }),
      ]),
    }),
    junk: Object.freeze({
      type: 'minecraft:fishing',
      entries: Object.freeze([
        Object.freeze({ name: 'lily_pad', weight: 17 }),
        Object.freeze({ name: 'leather_boots', weight: 10, set_damage: Object.freeze({ min: 0.0, max: 0.9 }) }),
        Object.freeze({ name: 'leather', weight: 10 }),
        Object.freeze({ name: 'bone', weight: 10 }),
        Object.freeze({ name: 'potion', weight: 10, set_potion: 'water' }),
        Object.freeze({ name: 'string', weight: 5 }),
        Object.freeze({ name: 'fishing_rod', weight: 2, set_damage: Object.freeze({ min: 0.0, max: 0.9 }) }),
        Object.freeze({ name: 'bowl', weight: 10 }),
        Object.freeze({ name: 'stick', weight: 5 }),
        Object.freeze({ name: 'ink_sac', weight: 1, count: 10 }),
        Object.freeze({ name: 'tripwire_hook', weight: 10 }),
        Object.freeze({ name: 'rotten_flesh', weight: 10 }),
        Object.freeze({ name: 'bamboo', weight: 10, condition: 'jungle_biome' }),
      ]),
    }),
    treasure: Object.freeze({
      type: 'minecraft:fishing',
      entries: Object.freeze([
        Object.freeze({ name: 'name_tag', weight: 1 }),
        Object.freeze({ name: 'saddle', weight: 1 }),
        Object.freeze({ name: 'bow', weight: 1, set_damage: Object.freeze({ min: 0.0, max: 0.25 }), enchant_levels: 30 }),
        Object.freeze({ name: 'fishing_rod', weight: 1, set_damage: Object.freeze({ min: 0.0, max: 0.25 }), enchant_levels: 30 }),
        Object.freeze({ name: 'book', weight: 1, enchant_levels: 30 }),
        Object.freeze({ name: 'nautilus_shell', weight: 1 }),
      ]),
    }),
  }),
});

export const FISHING_TABLE_NAMES = Object.freeze(['fishing', 'fish', 'junk', 'treasure']);
export const JUNGLE_BIOMES = Object.freeze(['jungle', 'sparse_jungle', 'bamboo_jungle']);

// 26.3 FishingHook state timings (ticks).
export const FISH_HOOK_TIMING = Object.freeze({
  luredMin: 100, luredMax: 600,
  hookedMin: 20, hookedMax: 80,
  nibbleMin: 20, nibbleMax: 40,
  maxLife: 1200, maxOutOfWaterTicks: 10,
  lureTicksPerLevel: 100,
  rainSpeedChance: 0.25, coveredSpeedChance: 0.5,
});

// Exact 26.3 FishingHook physics constants (FishingHook.tick / catchingFish).
export const FISHING_HOOK_PHYSICS263 = Object.freeze({
  gravity: 0.03,
  drag: 0.92,
  waterEntry: Object.freeze([0.3, 0.2, 0.3]),
  bobDrag: 0.9,
  bobFloatGain: 0.2,
  bobBitingPush: 0.1,
  splashVolume: 0.25,
  splashPitchJitter: 0.4,
  bubbleParticleId263: 3,
  fishingParticleId263: 38,
  legacyBubbleParticleId: 4,
  legacySplashParticleId: 5,
});

// Item durability for set_damage rolls (26.3 defaults: bow 384, rod 64,
// leather boots 65).
export const FISHING_MAX_DURABILITY = Object.freeze({ bow: 384, fishing_rod: 64, leather_boots: 65 });

// Enchant ids used by the legacy NBT shape read by LocalServer.anvilEnchPairs.
// Real 26.3 on_random_loot enchantment tag + supported_items item tags decide
// the fishable enchantment pool (mending is id 78, vanishing_curse 86,
// sweeping_edge 84; classic 1.8 enchantments keep their legacy ids).
export const FISHING_ENCHANTS263 = Object.freeze(
  enchantmentsInTag263('on_random_loot').map((e) => ({
    id: e.id, name: e.name, max: e.maxLevel,
    items: ['bow', 'fishing_rod', 'book'].filter((it) => it === 'book' || enchantmentSupports263(e.name, it)),
  })).filter((e) => e.items.length)
);

const BARE = (s) => String(s || '').replace(/^minecraft:/, '');

function rngFn(rng) {
  if (typeof rng === 'function') return rng;
  if (rng && typeof rng.nextFloat === 'function') return () => rng.nextFloat();
  if (rng && typeof rng.random === 'function') return () => rng.random();
  return Math.random;
}

// ---- 26.3 RandomSequence (RandomSequences + Xoroshiro128++) --------------
// Vanilla 26.3 builds the gameplay/fishing sequence from the world seed:
//   seed = worldSeed ^ salt (RandomSequences defaults: salt 0, includeWorldSeed
//   = true, includeSequenceId = true)
//   RandomSequence(seed, key) = XoroshiroRandomSource(
//     (upgradeSeedTo128bitUnmixed(seed) ^ seedFromHashOf(key)).mixed())
// `LootTable.getRandomItems` uses this persisted RandomSource for the
// top-level gameplay/fishing table; nested loot_table entries reuse the same
// LootContext/RandomSource, so every catch advances one world sequence.
export const FISHING_RANDOM_SEQUENCE_KEY = 'minecraft:gameplay/fishing';
const RANDOM_SEQUENCE_GOLDEN_64 = 0x9E3779B97F4A7C15n;
const RANDOM_SEQUENCE_SILVER_64 = 0x6A09E667F3BCC909n;
const RANDOM_SEQUENCE_MASK64 = (1n << 64n) - 1n;

/** Real 26.3 RandomSequence.seedForKey / upgradeSeedTo128bitUnmixed mix. */
export function randomSequenceSeed128263(worldSeed, key = FISHING_RANDOM_SEQUENCE_KEY) {
  const seed = BigInt.asUintN(64, BigInt(worldSeed || 0));
  const low = seed ^ RANDOM_SEQUENCE_SILVER_64;
  const high = (low + RANDOM_SEQUENCE_GOLDEN_64) & RANDOM_SEQUENCE_MASK64;
  const hash = seed128FromHash(String(key));
  return {
    lo: mixStafford13(low ^ hash.lo),
    hi: mixStafford13(high ^ hash.hi),
  };
}

// Exact 26.3 RandomSource over Xoroshiro128++ for a saved world sequence.
export class FishingRandomSequence263 {
  constructor(worldSeed = 0, key = FISHING_RANDOM_SEQUENCE_KEY, state = null) {
    this.key = String(key || FISHING_RANDOM_SEQUENCE_KEY);
    const s = randomSequenceSeed128263(worldSeed, this.key);
    this.source = new Xoroshiro263(s.lo, s.hi);
    if (state) this.restore(state);
  }

  nextLong() { return this.source.nextLong(); }
  nextInt(bound) {
    if (bound === undefined) return this.source.nextInt();
    return this.source.nextIntBound(bound);
  }
  nextFloat() { return Math.fround(this.source.nextFloat()); }
  nextDouble() { return this.source.nextDouble(); }
  nextBoolean() { return (this.source.nextLong() & 1n) !== 0n; }

  /** Plain JSON-safe Xoroshiro state (16 hex digits per 64-bit limb). */
  state() {
    return {
      key: this.key,
      lo: '0x' + this.source.lo.toString(16).padStart(16, '0'),
      hi: '0x' + this.source.hi.toString(16).padStart(16, '0'),
    };
  }

  restore(state) {
    if (!state || typeof state !== 'object') return this;
    const parse = (v) => {
      if (typeof v === 'bigint') return BigInt.asUintN(64, v);
      if (typeof v === 'number' && Number.isFinite(v)) return BigInt.asUintN(64, BigInt(Math.trunc(v)));
      if (typeof v === 'string' && /^(0x[0-9a-f]+|-?[0-9]+)$/i.test(v)) {
        try { return BigInt.asUintN(64, BigInt(v)); } catch { return null; }
      }
      return null;
    };
    const lo = parse(state.lo), hi = parse(state.hi);
    if (lo !== null && hi !== null && !(lo === 0n && hi === 0n)) {
      this.source.lo = lo;
      this.source.hi = hi;
    }
    return this;
  }
}

/** Create the persisted gameplay/fishing RandomSequence for a world. */
export function createFishingSequence263(worldSeed = 0, key = FISHING_RANDOM_SEQUENCE_KEY, state = null) {
  return new FishingRandomSequence263(worldSeed, key, state);
}

/** Deterministic 32-bit LCG RNG returning floats in [0, 1). */
export function makeFishingRng(seed = 1) {
  let s = (seed >>> 0) || 1;
  return function next() {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function nextIntInclusive(rng, min, max) {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

/** Effective entry weight: weight + quality * luck, never below 0. */
export function effectiveWeight263(entry, luck = 0) {
  return Math.max(0, (entry.weight | 0) + (entry.quality | 0) * (luck | 0));
}

/** Luck of the Sea level + player luck, clamped to >= 0 (26.3 FishingHook). */
export function fishingLuck263(rod, playerLuck = 0) {
  let lotS = 0;
  const tag = rod && rod.nbt;
  if (tag) {
    const list = Array.isArray(tag.ench) ? tag.ench : (Array.isArray(tag.StoredEnchantments) ? tag.StoredEnchantments : []);
    for (const e of list) if (e && (e.id | 0) === 61) lotS += Math.max(0, e.lvl | 0);
  }
  return Math.max(0, lotS + (playerLuck | 0));
}

/** Lure enchant -> lureSpeed ticks (getFishingTimeReduction * 20 = 100/level). */
export function fishingLureSpeed263(rod) {
  let lure = 0;
  const tag = rod && rod.nbt;
  if (tag) {
    const list = Array.isArray(tag.ench) ? tag.ench : [];
    for (const e of list) if (e && (e.id | 0) === 62) lure += Math.max(0, e.lvl | 0);
  }
  return Math.max(0, lure) * FISH_HOOK_TIMING.lureTicksPerLevel;
}

/** Wait time in ticks before a fish is lured: nextInt(100, 600) - lureSpeed. */
export function fishingWaitTicks263(rng, lureSpeed = 0) {
  const r = rngFn(rng);
  const t = nextIntInclusive(r, FISH_HOOK_TIMING.luredMin, FISH_HOOK_TIMING.luredMax);
  return Math.max(0, t - Math.max(0, lureSpeed | 0));
}

/** Hooked wait: nextInt(20, 80) ticks (26.3 FishingHook timeUntilHooked). */
export function fishingHookedTicks263(rng) {
  return nextIntInclusive(rngFn(rng), FISH_HOOK_TIMING.hookedMin, FISH_HOOK_TIMING.hookedMax);
}

/** Bite window: nextInt(20, 40) ticks (26.3 FishingHook nibble). */
export function fishingNibbleTicks263(rng) {
  return nextIntInclusive(rngFn(rng), FISH_HOOK_TIMING.nibbleMin, FISH_HOOK_TIMING.nibbleMax);
}

/**
 * Per-tick fishing speed (26.3 catchingFish): starts at 1, +1 with 25% chance
 * while raining at the hook, -1 with 50% chance when the sky is blocked.
 */
export function fishingSpeed263(rng, { rainingAt = false, canSeeSky = true } = {}) {
  const r = rngFn(rng);
  let speed = 1;
  // 26.3 catchingFish draws two floats every tick (rain check, then sky check)
  // regardless of the weather; keep the same random stream.
  if (r() < FISH_HOOK_TIMING.rainSpeedChance && rainingAt) speed++;
  if (r() < FISH_HOOK_TIMING.coveredSpeedChance && !canSeeSky) speed--;
  return speed;
}

/** Pick one weighted entry; entries that do not pass `allow` are skipped. */
export function pickWeighted263(entries, rng, { luck = 0, allow = null } = {}) {
  const r = rngFn(rng);
  const cand = [];
  let total = 0;
  for (const e of entries) {
    if (allow && !allow(e)) continue;
    const w = effectiveWeight263(e, luck);
    if (w <= 0) continue;
    cand.push({ e, w });
    total += w;
  }
  if (!cand.length) return null;
  let roll = r() * total;
  for (const c of cand) {
    if (roll < c.w) return c.e;
    roll -= c.w;
  }
  return cand[cand.length - 1].e;
}

function entryAllowed263(entry, { inOpenWater = true, biome = '' } = {}) {
  if (entry.condition === 'in_open_water' && !inOpenWater) return false;
  if (entry.condition === 'jungle_biome') {
    const b = BARE(biome);
    return JUNGLE_BIOMES.includes(b);
  }
  return true;
}

/**
 * Roll the top-level fishing table and the chosen sub-table once.
 * Returns { category, table, entry, weight } where category is fish, junk or
 * treasure. Does not build the item stack yet (see fishingStackForEntry263).
 */
export function rollFishingCategory263({ rng, luck = 0, inOpenWater = true, biome = '' } = {}) {
  const r = rngFn(rng);
  const top = FISHING263.tables.fishing.entries;
  const total = top.reduce((a, e) => a + (entryAllowed263(e, { inOpenWater, biome }) ? effectiveWeight263(e, luck) : 0), 0);
  if (total <= 0) return null;
  let roll = r() * total;
  let chosen = null;
  for (const e of top) {
    if (!entryAllowed263(e, { inOpenWater, biome })) continue;
    const w = effectiveWeight263(e, luck);
    if (roll < w) { chosen = e; break; }
    roll -= w;
  }
  if (!chosen) return null;
  const category = chosen.table;
  const entries = FISHING263.tables[category].entries;
  const entry = pickWeighted263(entries, r, { luck: 0, allow: (e) => entryAllowed263(e, { inOpenWater, biome }) });
  if (!entry) return null;
  return { category, table: chosen, entry };
}

// ---- exact 26.3 LootTable / EnchantmentHelper evaluator -------------------
// The compiled 26.3 non-block loot data already contains the four real fishing
// tables (gameplay/fishing and its fish/junk/treasure children), the real item
// components, potion damages and all 43 enchantment definitions/tags.
const LOOT_TABLES = LOOT_DATA.tables || {};
const LOOT_ITEMS = LOOT_DATA.items || {};
const LOOT_POTIONS = LOOT_DATA.potions || {};
const LOOT_ENCHANTS = LOOT_DATA.enchantments || {};
const LOOT_ENCH_TAGS = LOOT_DATA.enchantTags || {};
const LOOT_ITEM_TAGS = LOOT_DATA.itemTags || {};
const LOOT_ENCHANT_NAMES = Object.keys(LOOT_ENCHANTS);

function makeExactRng263(opts = {}) {
  const src = opts.rng;
  if (src && typeof src === 'object' && typeof src.nextInt === 'function') return src;
  if (opts.rnd && typeof opts.rnd.nextInt === 'function') return opts.rnd;
  let fn = null;
  if (typeof src === 'function') fn = src;
  else if (src && typeof src.nextFloat === 'function') fn = () => src.nextFloat();
  if (fn) {
    return {
      nextFloat() { return Math.fround(fn()); },
      nextInt(bound) {
        if (bound === undefined) return Math.floor(fn() * 4294967296) | 0;
        const b = bound | 0;
        if (b <= 0) return 0;
        return Math.min(b - 1, Math.floor(fn() * b));
      },
      nextBoolean() { return fn() < 0.5; },
    };
  }
  const seed = opts.seed !== undefined && opts.seed !== null ? opts.seed : ((Math.random() * 4294967296) >>> 0);
  return new JavaRandom(seed);
}

function fishingConditionPass263(cond, ctx, rnd) {
  if (!cond) return true;
  if (Array.isArray(cond)) return cond.every((c) => fishingConditionPass263(c, ctx, rnd));
  if (typeof cond !== 'object') return true;
  const t = BARE(cond.type || '');
  if (t === 'random_chance') return rnd.nextFloat() < (Number(cond.chance) || 0);
  if (t === 'inverted') return !fishingConditionPass263(cond.term, ctx, rnd);
  if (t === 'entity_properties') {
    const pr = cond.predicate || {};
    const hook = pr['minecraft:type_specific/fishing_hook'] || pr['type_specific/fishing_hook'];
    if (hook && hook.in_open_water !== undefined) {
      if (!!ctx.inOpenWater !== !!hook.in_open_water) return false;
    }
    if (pr['minecraft:entity_type'] !== undefined) {
      const et = BARE(pr['minecraft:entity_type']);
      if (!et || et !== bareName263(ctx.entityType)) return false;
    }
    return true;
  }
  if (t === 'location_check') {
    const pr = cond.predicate || {};
    if (pr.biomes !== undefined) {
      const list = Array.isArray(pr.biomes) ? pr.biomes : [pr.biomes];
      const biome = bareName263(ctx.biome);
      return !!biome && list.some((b) => bareName263(b) === biome);
    }
    return true;
  }
  return false;
}

function bareName263(v) { return String(v == null ? '' : v).replace(/^minecraft:/, ''); }

function fishingResolveInt263(provider, rnd) {
  if (typeof provider === 'number') return provider | 0;
  if (provider === undefined || provider === null) return 1;
  if (typeof provider !== 'object') return Number(provider) | 0;
  const t = bareName263(provider.type || 'constant');
  if (t === 'constant') return provider.value | 0;
  if (t === 'uniform') {
    const min = provider.min | 0, max = provider.max | 0;
    if (max <= min) return min;
    return min + rnd.nextInt(max - min + 1);
  }
  return 1;
}

function fishingResolveFloat263(provider, rnd) {
  if (typeof provider === 'number') return provider;
  if (!provider || typeof provider !== 'object') return Number(provider) || 0;
  const t = bareName263(provider.type || 'constant');
  if (t === 'constant') return Number(provider.value) || 0;
  if (t === 'uniform') {
    const min = Math.fround(Number(provider.min) || 0), max = Math.fround(Number(provider.max) || 0);
    return Math.fround(min + Math.fround(rnd.nextFloat() * Math.fround(max - min)));
  }
  return 0;
}

function makeLootStack263(name, entry) {
  const n = bareName263(name);
  const info = LOOT_ITEMS[n];
  if (!info) return null;
  return {
    id: info.id | 0, count: 1, damage: info.damage | 0, nbt: null, _name: n,
    _stack: info.stackSize || 64, _maxDamage: info.maxDamage || 0,
    _enchantable: info.enchantable || 0, _potion: null,
  };
}

function lootNbt263(stack) {
  if (!stack.nbt || typeof stack.nbt !== 'object') stack.nbt = {};
  return stack.nbt;
}

function isPlainBook263(stack) {
  const b = LOOT_ITEMS.book || { id: 340, damage: 0 };
  return (stack.id | 0) === (b.id | 0) && (stack.damage | 0) === (b.damage | 0);
}

function transmuteBook263(stack) {
  const eb = LOOT_ITEMS.enchanted_book || { id: 403, damage: 0, stackSize: 1 };
  stack.id = eb.id | 0; stack.damage = eb.damage | 0;
  stack._stack = eb.stackSize || 1; stack._name = 'enchanted_book';
  stack._maxDamage = eb.maxDamage || 0; stack._enchantable = eb.enchantable || 0;
  if (stack.nbt && stack.nbt.ench) { stack.nbt.StoredEnchantments = stack.nbt.ench; delete stack.nbt.ench; }
}

function addLootEnchant263(stack, name, lvl) {
  if (isPlainBook263(stack)) transmuteBook263(stack);
  const en = LOOT_ENCHANTS[bareName263(name)];
  if (!en) return;
  const level = Math.max(1, Math.min(en.maxLevel || 1, lvl | 0));
  const nbt = lootNbt263(stack);
  const key = stack.id === 403 ? 'StoredEnchantments' : 'ench';
  let arr = Array.isArray(nbt[key]) ? nbt[key] : null;
  if (!arr) { arr = []; nbt[key] = arr; }
  const hit = arr.find((e) => e && (e.id | 0) === en.id);
  if (hit) hit.lvl = Math.max(hit.lvl | 0, level);
  else arr.push({ id: en.id, lvl: level });
}

function lootEnchantOptions263(options) {
  if (options === undefined || options === null) return LOOT_ENCHANT_NAMES.slice();
  if (Array.isArray(options)) return options.map(bareName263);
  if (typeof options !== 'string') return [];
  const o = bareName263(options);
  if (o.startsWith('#')) return (LOOT_ENCH_TAGS[bareName263(o.slice(1))] || []).slice();
  return [o];
}

function lootHolderSetItems263(spec, depth = 0) {
  if (spec == null || depth > 4) return [];
  if (typeof spec === 'string') {
    if (spec.startsWith('#')) return (LOOT_ITEM_TAGS[bareName263(spec.slice(1))] || []).slice();
    return [bareName263(spec)];
  }
  if (Array.isArray(spec)) {
    const out = [];
    for (const v of spec) for (const n of lootHolderSetItems263(v, depth + 1)) out.push(n);
    return out;
  }
  if (typeof spec === 'object') {
    for (const k of ['values', 'value', 'id']) {
      if (spec[k] !== undefined) return lootHolderSetItems263(spec[k], depth + 1);
    }
  }
  return [];
}

function lootEnchantSupports263(en, itemName) {
  return !!en && lootHolderSetItems263(en.supportedItems).includes(itemName);
}

function lootEnchantPrimary263(en, itemName) {
  if (!lootEnchantSupports263(en, itemName)) return false;
  if (en.primaryItems == null) return true;
  return lootHolderSetItems263(en.primaryItems).includes(itemName);
}

function lootEnchantCompatible263(a, b) {
  if (!a || !b || a.name === b.name) return false;
  const exA = Array.isArray(a.en.exclusiveMembers) ? a.en.exclusiveMembers : [];
  const exB = Array.isArray(b.en.exclusiveMembers) ? b.en.exclusiveMembers : [];
  return !exA.includes(b.name) && !exB.includes(a.name);
}

function lootMthNextInt263(rnd, min, max) {
  return min >= max ? min : min + rnd.nextInt(max - min + 1);
}

function lootWeightedEnchant263(list, rnd) {
  let total = 0;
  for (const e of list) total += e.en.weight | 0;
  if (total <= 0) return null;
  let pick = rnd.nextInt(total);
  for (const e of list) {
    pick -= e.en.weight | 0;
    if (pick < 0) return e;
  }
  return null;
}

function lootAvailableEnchants263(value, stack, source) {
  const results = [];
  const book = isPlainBook263(stack);
  const itemName = stack._name;
  for (const name of source) {
    const en = LOOT_ENCHANTS[bareName263(name)];
    if (!en || !(book || lootEnchantPrimary263(en, itemName))) continue;
    const minCost = en.minCost || { base: 1, per: 0 };
    const maxCost = en.maxCost || { base: 1, per: 0 };
    for (let level = en.maxLevel || 1; level >= 1; level--) {
      const lo = (minCost.base || 0) + (minCost.per || 0) * (level - 1);
      const hi = (maxCost.base || 0) + (maxCost.per || 0) * (level - 1);
      if (value >= lo && value <= hi) {
        results.push({ name: bareName263(name), en, level });
        break;
      }
    }
  }
  return results;
}

function lootEnchantWithLevels263(stack, mod, ctx, rnd) {
  const baseCost = fishingResolveInt263(mod.levels, rnd);
  let cost = baseCost;
  const source = lootEnchantOptions263(mod.options);
  const enchValue = stack._enchantable | 0;
  if (!(enchValue > 0)) { if (isPlainBook263(stack)) transmuteBook263(stack); return; }
  const bound = Math.trunc(enchValue / 4) + 1;
  cost += 1 + rnd.nextInt(bound) + rnd.nextInt(bound);
  const fsum = Math.fround(Math.fround(rnd.nextFloat()) + Math.fround(rnd.nextFloat()));
  const span = Math.fround(Math.fround(fsum - 1) * Math.fround(0.15));
  const fc = Math.fround(cost);
  const adj = Math.fround(fc + Math.fround(fc * span));
  cost = Math.round(adj);
  if (cost < 1) cost = 1;
  if (cost > 2147483647) cost = 2147483647;
  let avail = lootAvailableEnchants263(cost, stack, source);
  const results = [];
  if (avail.length) {
    const first = lootWeightedEnchant263(avail, rnd);
    if (first) results.push(first);
    while (rnd.nextInt(50) <= cost) {
      if (results.length) {
        const target = results[results.length - 1];
        avail = avail.filter((e) => lootEnchantCompatible263(target, e));
      }
      if (!avail.length) break;
      const next = lootWeightedEnchant263(avail, rnd);
      if (next) results.push(next);
      cost = Math.trunc(cost / 2);
    }
  }
  if (isPlainBook263(stack)) transmuteBook263(stack);
  for (const r of results) addLootEnchant263(stack, r.name, r.level);
}

function applyFishingModifier263(stack, mod, ctx, rnd) {
  if (!stack || !mod || typeof mod !== 'object') return;
  const t = bareName263(mod.type || '');
  if (t === 'set_count') {
    stack.count = fishingResolveInt263(mod.count, rnd);
    if (stack.count <= 0) stack._discard = true;
  } else if (t === 'set_damage') {
    const md = stack._maxDamage | 0;
    if (!(md > 0)) return;
    const frac = Math.max(0, Math.min(1, fishingResolveFloat263(mod.damage, rnd)));
    const base = mod.add ? Math.fround(1 - Math.fround((stack.damage | 0) / md)) : 0;
    const clamped = Math.max(0, Math.min(1, Math.fround(Math.fround(frac) + base)));
    const pct = Math.fround(1 - Math.fround(clamped));
    stack.damage = Math.floor(Math.fround(pct * Math.fround(md))) | 0;
  } else if (t === 'set_potion') {
    const pn = bareName263(mod.id);
    const p = LOOT_POTIONS[pn];
    if (p) {
      stack.damage = p.damage | 0;
      if (pn === 'water' && stack._name === 'potion') stack._potion = 'water';
    }
  } else if (t === 'enchant_with_levels') {
    lootEnchantWithLevels263(stack, mod, ctx, rnd);
  }
}

function applyFishingModifiers263(stack, mods, ctx, rnd) {
  if (!stack || !mods) return;
  const chain = Array.isArray(mods) ? mods : [mods];
  for (const m of chain) { if (stack._discard) break; applyFishingModifier263(stack, m, ctx, rnd); }
}

function expandFishingEntry263(entry, ctx, rnd, out, depth) {
  if (!entry || depth > 16) return;
  const t = bareName263(entry.type || '');
  if (t === 'item') {
    const base = makeLootStack263(entry.name, entry);
    if (!base) return;
    if (entry.modifier) applyFishingModifiers263(base, entry.modifier, ctx, rnd);
    if (!base._discard) out.push(base);
    return;
  }
  if (t === 'empty') return;
  if (t === 'loot_table') {
    const tmp = [];
    let category = null;
    if (typeof entry.value === 'string') {
      const key = bareName263(entry.value);
      const table = LOOT_TABLES[key] || LOOT_TABLES['gameplay/' + key];
      if (table) rollFishingTable263(table, ctx, rnd, tmp, depth + 1);
      const seg = key.split('/').pop();
      if (seg === 'fish' || seg === 'junk' || seg === 'treasure') category = seg;
    } else if (entry.value && typeof entry.value === 'object') {
      rollFishingTable263(entry.value, ctx, rnd, tmp, depth + 1);
    }
    if (category) for (const s of tmp) if (!s._category) s._category = category;
    if (entry.modifier) {
      for (const s of tmp) {
        applyFishingModifiers263(s, entry.modifier, ctx, rnd);
        if (!s._discard) out.push(s);
      }
    } else for (const s of tmp) out.push(s);
  }
}

function rollFishingTable263(table, ctx, rnd, out, depth) {
  if (!table || depth > 16) return;
  for (const pool of table.pools || []) {
    if (!pool || typeof pool !== 'object') continue;
    if (pool.condition && !fishingConditionPass263(pool.condition, ctx, rnd)) continue;
    let rolls = fishingResolveInt263(pool.rolls ?? 1, rnd);
    if (pool.bonus_rolls !== undefined) {
      rolls += Math.floor(fishingResolveFloat263(pool.bonus_rolls, rnd) * ctx.luck);
    }
    if (!(rolls > 0)) continue;
    const entries = Array.isArray(pool.entries) ? pool.entries : [];
    if (!entries.length) continue;
    for (let r = 0; r < rolls; r++) {
      const candidates = [];
      let total = 0;
      for (const e of entries) {
        if (!e || typeof e !== 'object') continue;
        if (e.condition && !fishingConditionPass263(e.condition, ctx, rnd)) continue;
        const rawWeight = e.weight === undefined ? 1 : Number(e.weight) || 0;
        const quality = e.quality === undefined ? 0 : Number(e.quality) || 0;
        const weight = Math.max(Math.floor(rawWeight + quality * ctx.luck), 0);
        if (weight > 0) { candidates.push({ e, weight }); total += weight; }
      }
      if (total <= 0) continue;
      let chosen = candidates[0].e;
      if (candidates.length > 1) {
        let pick = rnd.nextInt(total);
        for (const c of candidates) {
          if (pick < c.weight) { chosen = c.e; break; }
          pick -= c.weight;
        }
      }
      const tmp = [];
      expandFishingEntry263(chosen, ctx, rnd, tmp, depth + 1);
      for (const s of tmp) {
        if (pool.modifier) applyFishingModifiers263(s, pool.modifier, ctx, rnd);
        if (!s._discard) out.push(s);
      }
    }
  }
}

function publicFishingStack263(s) {
  const out = {
    name: s._name || bareName263(s.name || ''),
    count: Math.max(1, s.count | 0),
    damage: s.damage | 0,
    nbt: s.nbt && typeof s.nbt === 'object' ? s.nbt : null,
  };
  if (s._potion) out.potion = s._potion;
  return out;
}

function findRealFishingEntry263(name, compactEntry = null) {
  // fishing_rod exists in both junk and treasure; prefer the table that owns
  // the supplied compact entry (or the enchant shape when called standalone).
  let preferred = null;
  if (compactEntry) {
    for (const cat of ['junk', 'treasure', 'fish']) {
      if (FISHING263.tables[cat].entries.includes(compactEntry)) { preferred = cat; break; }
    }
  }
  if (!preferred && compactEntry && compactEntry.enchant_levels) preferred = 'treasure';
  if (!preferred && compactEntry && compactEntry.condition === 'jungle_biome') preferred = 'junk';
  const order = preferred ? [preferred, ...['junk', 'treasure', 'fish'].filter((c) => c !== preferred)] : ['junk', 'treasure', 'fish'];
  for (const cat of order) {
    const table = LOOT_TABLES['gameplay/fishing/' + cat];
    for (const pool of (table && table.pools) || []) {
      for (const e of pool.entries || []) {
        if (e && e.type === 'minecraft:item' && bareName263(e.name) === name) return e;
      }
    }
  }
  return null;
}

/**
 * Exact 26.3 enchant_with_levels 30 (options #minecraft:on_random_loot) for
 * the treasure bow, fishing rod and book. Returns [{ id, lvl }]. Accepts a
 * JavaRandom (nextInt/nextFloat), a float function RNG, or opts.seed.
 */
export function rollFishingEnchants263(itemName, levels, rng) {
  const name = bareName263(itemName);
  if (!LOOT_ITEMS[name]) return [];
  const rnd = makeExactRng263(typeof rng === 'object' && rng && typeof rng.nextInt === 'function' ? { rnd: rng } : { rng });
  const stack = makeLootStack263(name, {});
  if (!stack) return [];
  lootEnchantWithLevels263(stack, { type: 'enchant_with_levels', levels, options: '#minecraft:on_random_loot' }, { luck: 0 }, rnd);
  const arr = (stack.nbt && (stack.nbt.StoredEnchantments || stack.nbt.ench)) || [];
  return arr.map((e) => ({ id: e.id | 0, lvl: e.lvl | 0 }));
}

/** Build the canonical 26.3 item stack for a chosen loot entry. */
export function fishingStackForEntry263(entry, rng) {
  const name = bareName263(entry && entry.name);
  const stack = makeLootStack263(name, {});
  if (!stack) return { name, count: 1, damage: 0, nbt: null };
  const rnd = makeExactRng263({ rng });
  const real = findRealFishingEntry263(name, entry);
  if (real && real.modifier) applyFishingModifiers263(stack, real.modifier, { luck: 0 }, rnd);
  else {
    const mods = [];
    if (entry.count !== undefined) mods.push({ type: 'set_count', count: entry.count });
    if (entry.set_potion) mods.push({ type: 'set_potion', id: entry.set_potion });
    if (entry.set_damage) mods.push({ type: 'set_damage', damage: { type: 'uniform', min: entry.set_damage.min, max: entry.set_damage.max } });
    if (entry.enchant_levels) mods.push({ type: 'enchant_with_levels', levels: entry.enchant_levels, options: '#minecraft:on_random_loot' });
    applyFishingModifiers263(stack, mods, { luck: 0 }, rnd);
  }
  return publicFishingStack263(stack);
}

/**
 * Full 26.3 fishing catch roll: category + canonical item stack using the real
 * LootTable/LootPool and EnchantmentHelper rules. Options: { rng, rnd, seed,
 * luck, playerLuck, rod, inOpenWater, biome }.
 * Returns { category, item, items: [item] } or null.
 */
export function rollFishingLoot263(opts = {}) {
  const rnd = makeExactRng263(opts);
  let luck = opts.luck;
  if (luck === undefined) luck = fishingLuck263(opts.rod, opts.playerLuck || 0);
  const ctx = {
    luck: Math.max(0, Number(luck) || 0),
    inOpenWater: opts.inOpenWater !== false,
    biome: opts.biome || '',
    entityType: opts.entityType || 'fishing_bobber',
  };
  const out = [];
  const top = LOOT_TABLES['gameplay/fishing'];
  if (!top) return null;
  rollFishingTable263(top, ctx, rnd, out, 0);
  if (!out.length) return null;
  const items = out.map(publicFishingStack263);
  return { category: out[0]._category || 'fish', item: items[0], items };
}

/**
 * Convert a canonical fishing stack { name, count, damage, nbt } into a live
 * inventory stack using a row resolver (server: s.itemId263ForDrop / legacy
 * fallback). Returns null when the name has no live row.
 */
export function fishingStackToLive263(item, rowIdFor) {
  if (!item) return null;
  const id = typeof rowIdFor === 'function' ? rowIdFor(item.name) : (rowIdFor && rowIdFor[item.name]);
  if (id === null || id === undefined) return null;
  return { id: id | 0, count: Math.max(1, item.count | 0), damage: item.damage | 0, nbt: item.nbt || null };
}

// Water cell ids in the legacy store and 26.3 block names that count as water.
const WATER_NAMES = new Set(['water', 'bubble_column']);
const LEGACY_WATER_IDS = new Set([8, 9, 279]); // flowing_water, water, bubble_column

function blockNameAt(s, x, y, z) {
  try {
    const cell = s.getBlock(x, y, z) | 0;
    const id = (cell >> 4) & 0xfff;
    // lazy import-free lookup: gameplay263 is optional in fake tests
    if (typeof s.blockName263At === 'function') return s.blockName263At(x, y, z);
    return legacyName(s, id);
  } catch { return null; }
}

function legacyName(s, id) {
  try {
    const b = (s.blocks || [])[id] || (s.blockRow ? s.blockRow(id) : null);
    if (b && b.name) return String(b.name263 || b.name).replace(/^minecraft:/, '');
  } catch {}
  return null;
}

function isWaterCell263(s, x, y, z) {
  const cell = s.getBlock(x, y, z) | 0;
  const name = blockNameAt(s, x, y, z);
  if (name) return WATER_NAMES.has(name);
  return LEGACY_WATER_IDS.has((cell >> 4) & 0xfff);
}

function isSolidCell263(s, x, y, z) {
  const cell = s.getBlock(x, y, z) | 0;
  if (cell === 0) return false;
  if (isWaterCell263(s, x, y, z)) return false;
  try {
    if (typeof s.blockDef === 'function') {
      const d = s.blockDef((cell >> 4) & 0xfff);
      if (d && d.boundingBox !== undefined) return d.boundingBox === 'block';
    }
  } catch {}
  return true;
}

const OPEN_WATER_ABOVE = 1;
const OPEN_WATER_INSIDE = 2;
const OPEN_WATER_INVALID = 0;

// FishingHook.getOpenWaterTypeForBlock: air and lily pad are ABOVE_WATER; a
// water source with an empty collision shape is INSIDE_WATER; anything else
// is INVALID.
function openWaterTypeForBlock263(s, x, y, z) {
  const cell = s.getBlock(x, y, z) | 0;
  const id = (cell >> 4) & 0xfff;
  const rawName = blockNameAt(s, x, y, z);
  const name = rawName ? String(rawName).replace(/^minecraft:/, '') : null;
  if (name) {
    if (name === 'air' || name === 'cave_air' || name === 'void_air' || name === 'lily_pad') return OPEN_WATER_ABOVE;
  } else if (id === 0 || id === 111) {
    return OPEN_WATER_ABOVE;
  }
  let sourceWater = false;
  if (name === 'water') sourceWater = id !== 8; // legacy 8 is flowing water
  else if (name === 'bubble_column') sourceWater = true;
  else if (!name) sourceWater = id === 9 || id === 279;
  if (sourceWater && !isSolidCell263(s, x, y, z)) return OPEN_WATER_INSIDE;
  return OPEN_WATER_INVALID;
}

function openWaterTypeForArea263(s, x0, y, z0, x1, z1) {
  let type = null;
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
    const t = openWaterTypeForBlock263(s, x, y, z);
    if (t === OPEN_WATER_INVALID) return OPEN_WATER_INVALID;
    if (type === null) type = t;
    else if (type !== t) return OPEN_WATER_INVALID;
  }
  return type === null ? OPEN_WATER_INVALID : type;
}

/**
 * Real 26.3 FishingHook.calculateOpenWater: four 5x5 horizontal layers from
 * y-1 to y+2 must each be all INSIDE_WATER or all ABOVE_WATER. Water may not
 * start above air (ABOVE_WATER before INSIDE_WATER is broken), and the first
 * layer may not be air. Hook block (x,y,z) is the bobber's block position.
 */
export function fishingOpenWater263(s, x, y, z) {
  if (!s || typeof s.getBlock !== 'function') return false;
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  let prev = OPEN_WATER_INVALID;
  for (let dy = -1; dy <= 2; dy++) {
    const layer = openWaterTypeForArea263(s, bx - 2, by + dy, bz - 2, bx + 2, bz + 2);
    if (layer === OPEN_WATER_ABOVE) {
      if (prev === OPEN_WATER_INVALID) return false;
    } else if (layer === OPEN_WATER_INSIDE) {
      if (prev === OPEN_WATER_ABOVE) return false;
    } else {
      return false;
    }
    prev = layer;
  }
  return true;
}

/** Biome name at a position from the server generator when available. */
export function fishingBiomeAt263(s, x, z) {
  try {
    if (typeof s.biomeAt === 'function') return BARE(s.biomeAt(Math.floor(x), Math.floor(z)));
    if (s.gen && typeof s.gen.biomeAt === 'function') {
      const b = s.gen.biomeAt(Math.floor(x), Math.floor(z));
      if (typeof b === 'string') return BARE(b);
      if (b && b.name) return BARE(b.name);
    }
    if (typeof s.biomeNameAt === 'function') return BARE(s.biomeNameAt(Math.floor(x), Math.floor(z)));
  } catch {}
  return '';
}

// Real 26.3 FishingHook metadata: Entity shared fields, DATA_HOOKED_ENTITY
// (INT entity id, 0 = none) and DATA_BITING (BOOLEAN).
export function bobberMetaValues263(f = {}) {
  return {
    ...baseEntityValues263({}),
    DATA_HOOKED_ENTITY: (f.hookedEntity | 0) || 0,
    DATA_BITING: !!f.biting,
  };
}

/** Send changed bobber metadata (biting / hooked entity) as entity_metadata. */
export function sendBobberMeta263(s, f) {
  if (!f || f.id === undefined || f.id === null) return {};
  return sendMetaDiff263(s, f, 'fishing_bobber', bobberMetaValues263(f));
}

/** 26.3 bobber spawn packet (type 90 kept for the local wire). */
export function fishingBobberPacket263(id, x, y, z, ownerId = 1, rec = null) {
  const metadata = spawnMeta263('fishing_bobber', bobberMetaValues263(rec || {}), rec);
  return {
    name: 'spawn_entity', entityId: id, type: 90, x, y, z, pitch: 0, yaw: 0,
    objectData: ownerId, velocity: { x: 0, y: 0, z: 0 },
    name263: 'minecraft:fishing_bobber',
    entity263: { id: 160, name: 'fishing_bobber', width: 0.25, height: 0.25 },
    metadata,
  };
}

/**
 * Reel damage to the fishing rod (26.3 FishingHook.retrieve): a hooked entity
 * costs 3 (item entity) or 5, otherwise a nibbling/biting fish costs 1; a rod
 * on the ground always costs 2, else 0.
 */
export function fishingReelDamage263(hook) {
  if (!hook) return 0;
  let dmg = 0;
  if (hook.hookedEntity) dmg = hook.hookedItem ? 3 : 5;
  else if ((hook.nibble | 0) > 0 || hook.state === 'bite') dmg = 1;
  if (hook.onGround) dmg = 2;
  return dmg;
}

// Real 26.3 fishing bobber events. There is no separate bite event in 26.3:
// the nibble/bite cue is entity.fishing_bobber.splash.
export const FISHING_SOUND_EVENTS263 = Object.freeze({
  throw: 'entity.fishing_bobber.throw',
  splash: 'entity.fishing_bobber.splash',
  bite: 'entity.fishing_bobber.splash',
  nibble: 'entity.fishing_bobber.splash',
  retrieve: 'entity.fishing_bobber.retrieve',
});

export function fishingSoundEvent263(action) {
  const a = String(action || '').toLowerCase();
  return FISHING_SOUND_EVENTS263[a] || null;
}

/** Emit a real fishing bobber sound at the bobber and follow its entity id. */
export function playFishingSound263(s, f, action, opts = {}) {
  const event = opts.event || fishingSoundEvent263(action);
  if (!event) return null;
  const x = Number.isFinite(opts.x) ? opts.x : (f && Number.isFinite(f.x) ? f.x : 0);
  const y = Number.isFinite(opts.y) ? opts.y : (f && Number.isFinite(f.y) ? f.y : 0);
  const z = Number.isFinite(opts.z) ? opts.z : (f && Number.isFinite(f.z) ? f.z : 0);
  const volume = Number.isFinite(opts.volume) ? opts.volume : 0.5;
  const pitch = Number.isFinite(opts.pitch) ? opts.pitch : 1;
  const entityId = Number.isFinite(opts.entityId) ? opts.entityId :
    (f && Number.isFinite(f.id) ? f.id : undefined);
  return emitSound263(s, event, x, y, z, volume, pitch,
    entityId !== undefined ? { entityId } : {});
}

// ---- real FishingHook tick / physics (FishingHook.java) -------------------

function rngFloat263(rng) {
  if (typeof rng === 'function') return rng();
  if (rng && typeof rng.nextFloat === 'function') return rng.nextFloat();
  if (rng && typeof rng.random === 'function') return rng.random();
  return Math.random();
}

/** Real 26.3 fishing splash pitch: 1 + (nextFloat - nextFloat) * 0.4. */
export function fishingSplashPitch263(rng = Math.random) {
  return 1.0 + (rngFloat263(rng) - rngFloat263(rng)) * FISHING_HOOK_PHYSICS263.splashPitchJitter;
}

/** Real 26.3 catchingFish tease probability for a remaining lured timer. */
export function fishingTeaseChance263(timeUntilLured) {
  const t = timeUntilLured | 0;
  let chance = 0.15;
  if (t < 20) chance += (20 - t) * 0.05;
  else if (t < 40) chance += (40 - t) * 0.02;
  else if (t < 60) chance += (60 - t) * 0.01;
  return chance;
}

/** Real 26.3 fluid state at a block cell: water/source/height (8/9 source). */
export function fishingFluidAt263(s, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  let cell = 0;
  try { cell = typeof s.getBlock === 'function' ? (s.getBlock(bx, by, bz) | 0) : 0; } catch { cell = 0; }
  const id = (cell >> 4) & 0xfff, meta = cell & 15;
  const name = blockNameAt(s, bx, by, bz);
  const isWater = name === 'water' || (!name && (id === 8 || id === 9));
  const isBubble = name === 'bubble_column' || (!name && id === 279);
  if (!isWater && !isBubble) return { water: false, source: false, height: 0, name, id, meta };
  const source = isBubble ? true : meta === 0;
  const height = source ? 8 / 9 : Math.max(0, (8 - meta) / 9);
  return { water: true, source, height, name: isBubble ? 'bubble_column' : 'water', id, meta };
}

function fishingSolidAt263(s, x, y, z) {
  try {
    if (s.mobs && typeof s.mobs.solidAt === 'function') return !!s.mobs.solidAt(x, y, z);
    if (typeof s.solidAt === 'function') return !!s.solidAt(x, y, z);
  } catch {}
  const name = blockNameAt(s, Math.floor(x), Math.floor(y), Math.floor(z));
  if (name === 'air' || name === 'cave_air' || name === 'void_air' || name === 'water' || name === 'bubble_column') return false;
  let cell = 0;
  try { cell = typeof s.getBlock === 'function' ? (s.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) | 0) : 0; } catch { cell = 0; }
  const id = (cell >> 4) & 0xfff;
  if (id === 0 || id === 8 || id === 9 || id === 279) return false;
  try {
    if (typeof s.blockDef === 'function') {
      const d = s.blockDef(id);
      if (d && d.boundingBox !== undefined) return d.boundingBox === 'block';
    }
  } catch {}
  return true;
}

function fishingCanSeeSky263(s, x, y, z) {
  try {
    if (s.mobs && typeof s.mobs.skyOpen === 'function') return !!s.mobs.skyOpen(x, y, z);
    if (typeof s.skyOpen === 'function') return !!s.skyOpen(x, y, z);
  } catch {}
  return true;
}

function emitParticle263(s, packet) {
  if (s && typeof s.send === 'function') s.send(packet);
}

function fishingSendBubble263(s, x, y, z, count, spreadX, spreadY, spreadZ, speed) {
  emitParticle263(s, {
    name: 'world_particles',
    particleId: FISHING_HOOK_PHYSICS263.legacyBubbleParticleId,
    particleId263: FISHING_HOOK_PHYSICS263.bubbleParticleId263,
    particles: count, x, y, z, offsetX: spreadX, offsetY: spreadY, offsetZ: spreadZ,
    particleData: speed, data: [],
  });
}

function fishingSendFishing263(s, x, y, z, count, vx, vy, vz, speed) {
  emitParticle263(s, {
    name: 'world_particles',
    particleId: FISHING_HOOK_PHYSICS263.legacySplashParticleId,
    particleId263: FISHING_HOOK_PHYSICS263.fishingParticleId263,
    particles: count, x, y, z, offsetX: 0, offsetY: 0, offsetZ: 0,
    velocity: { x: vx, y: vy, z: vz }, particleData: speed, data: [],
  });
}

/**
 * Real 26.3 FishingHook.tick server half for one bobber. Returns the step
 * result (state, enteredWater, discard, splash, biting) and updates f in place.
 * Uses the exact 0.03 gravity, 0.92 drag, water-entry (0.3, 0.2, 0.3)
 * multiplier, bobbing force formula and catchingFish timers/RNG stream.
 */
export function stepFishingHook263(s, f, opts = {}) {
  if (!f) return { discard: true };
  const rng = opts.rng !== undefined ? opts.rng : Math.random;
  const r = () => rngFloat263(rng);
  const P = FISHING_HOOK_PHYSICS263;
  f.vx = Number.isFinite(f.vx) ? f.vx : 0;
  f.vy = Number.isFinite(f.vy) ? f.vy : 0;
  f.vz = Number.isFinite(f.vz) ? f.vz : 0;
  f.state = f.state || 'fly';
  if (!Number.isFinite(f.waitT)) f.waitT = 0;
  if (!Number.isFinite(f.hookedT)) f.hookedT = 0;
  if (!Number.isFinite(f.biteT)) f.biteT = f.nibble | 0;
  if (!Number.isFinite(f.outOfWaterTime)) f.outOfWaterTime = 0;
  if (!Number.isFinite(f.age)) f.age = 0;
  if (!Number.isFinite(f.life)) f.life = 0;
  f.age++;
  if (f.onGround) {
    f.life++;
    if (f.life >= FISH_HOOK_TIMING.maxLife) return { discard: true, state: f.state };
  } else {
    f.life = 0;
  }
  const fluid = fishingFluidAt263(s, f.x, f.y, f.z);
  const liquidHeight = fluid.water ? fluid.height : 0;
  const inWater = liquidHeight > 0;
  const floorY = Math.floor(f.y);
  const res = { state: f.state, discard: false, enteredWater: false, splash: false, biting: !!f.biting, fluid };

  function moveAndDrag(allowStop) {
    const nx = f.x + f.vx, ny = f.y + f.vy, nz = f.z + f.vz;
    let collided = false, onGround = false;
    const solidAtNew = fishingSolidAt263(s, nx, ny, nz);
    if (solidAtNew) {
      if (f.vy <= 0 && fishingSolidAt263(s, f.x, ny, f.z)) {
        f.y = Math.floor(ny) + 1;
        onGround = true;
        f.vx = 0; f.vy = 0; f.vz = 0;
        collided = true;
      } else {
        // Horizontal collision: keep the old horizontal position/velocity.
        f.vx = 0; f.vz = 0;
        collided = true;
      }
    }
    if (!collided) { f.x = nx; f.y = ny; f.z = nz; }
    f.onGround = onGround;
    if (allowStop && collided) { f.vx = 0; f.vy = 0; f.vz = 0; }
    f.vx *= P.drag; f.vy *= P.drag; f.vz *= P.drag;
    return { collided, onGround };
  }

  if (f.state === 'fly') {
    if (inWater) {
      f.vx *= P.waterEntry[0]; f.vy *= P.waterEntry[1]; f.vz *= P.waterEntry[2];
      f.state = 'wait';
      f.outOfWaterTime = 0;
      res.state = 'wait'; res.enteredWater = true; res.biting = false;
      f.biting = false;
      return res;
    }
    if (!fluid.water && !f.onGround) f.vy -= P.gravity;
    const moved = moveAndDrag(true);
    if (moved.onGround) { f.vy = 0; }
    res.state = f.state;
    return res;
  }

  // BOBBING (wait/bite) branch.
  let force = f.y + f.vy - floorY - liquidHeight;
  if (Math.abs(force) < 0.01) force += Math.sign(force) * 0.1;
  f.vx *= P.bobDrag;
  f.vy -= force * r() * P.bobFloatGain;
  f.vz *= P.bobDrag;
  if (inWater) {
    f.outOfWaterTime = Math.max(0, (f.outOfWaterTime | 0) - 1);
    if (f.biting) f.vy += -P.bobBitingPush * r() * r();
    // catchingFish(blockPos)
    const aboveY = floorY + 1;
    const rainingAt = opts.rainingAt !== undefined ? !!opts.rainingAt
      : (!!s.raining || !!s.thundering) && fishingCanSeeSky263(s, f.x, aboveY, f.z);
    const canSeeSky = opts.canSeeSky !== undefined ? !!opts.canSeeSky : fishingCanSeeSky263(s, f.x, aboveY, f.z);
    const speed = fishingSpeed263(r, { rainingAt, canSeeSky });
    if ((f.biteT | 0) > 0) {
      f.biteT = (f.biteT | 0) - 1;
      f.nibble = f.biteT;
      if (f.biteT <= 0) {
        f.waitT = 0; f.hookedT = 0; f.biting = false; f.state = 'wait';
        sendBobberMeta263(s, f);
      }
    } else if ((f.hookedT | 0) > 0) {
      f.hookedT = (f.hookedT | 0) - speed;
      if (f.hookedT > 0) {
        f.fishAngle = (Number.isFinite(f.fishAngle) ? f.fishAngle : 0) + (r() - r()) * 9.188;
        const angle = f.fishAngle * Math.PI / 180;
        const angleSin = Math.sin(angle), angleCos = Math.cos(angle);
        const fishX = f.x + angleSin * f.hookedT * 0.1;
        const fishY = floorY + 1.0;
        const fishZ = f.z + angleCos * f.hookedT * 0.1;
        const below = fishingFluidAt263(s, fishX, fishY - 1.0, fishZ);
        if (below.water) {
          if (r() < 0.15) {
            emitParticle263(s, {
              name: 'world_particles', particleId: P.legacyBubbleParticleId,
              particleId263: P.bubbleParticleId263, particles: 1,
              x: fishX, y: fishY - 0.1, z: fishZ,
              offsetX: angleSin, offsetY: 0.1, offsetZ: angleCos, particleData: 0, data: [],
            });
          }
          const px = angleSin * 0.04, pz = angleCos * 0.04;
          fishingSendFishing263(s, fishX, fishY, fishZ, 1, pz, 0.01, -px, 1.0);
          fishingSendFishing263(s, fishX, fishY, fishZ, 1, -pz, 0.01, px, 1.0);
        }
      } else {
        // Bite: splash sound at 0.25 and 1 + (rand-rand)*0.4, bubbles + fishing particles.
        emitSound263(s, FISHING_SOUND_EVENTS263.splash, f.x, f.y, f.z,
          P.splashVolume, fishingSplashPitch263(r), Number.isFinite(f.id) ? { entityId: f.id } : {});
        const py = f.y + 0.5;
        const count = Math.floor(1 + 0.25 * 20);
        fishingSendBubble263(s, f.x, py, f.z, count, 0.25, 0.25, 0.25, 0.2);
        fishingSendFishing263(s, f.x, py, f.z, count, 0, 0, 0, 0.2);
        f.biteT = fishingNibbleTicks263(r);
        f.nibble = f.biteT;
        f.biting = true;
        f.state = 'bite';
        res.splash = true;
        sendBobberMeta263(s, f);
      }
    } else if ((f.waitT | 0) > 0) {
      f.waitT = (f.waitT | 0) - speed;
      const tease = fishingTeaseChance263(f.waitT);
      if (r() < tease) {
        const angle = r() * Math.PI * 2;
        const dist = 25 + r() * 35;
        const fishX = f.x + Math.sin(angle) * dist * 0.1;
        const fishY = floorY + 1.0;
        const fishZ = f.z + Math.cos(angle) * dist * 0.1;
        const below = fishingFluidAt263(s, fishX, fishY - 1.0, fishZ);
        if (below.water) {
          emitParticle263(s, {
            name: 'world_particles', particleId: P.legacySplashParticleId,
            particleId263: 80, particles: 2 + Math.floor(r() * 2),
            x: fishX, y: fishY, z: fishZ,
            offsetX: 0.1, offsetY: 0, offsetZ: 0.1, particleData: 0, data: [],
          });
        }
      }
      if (f.waitT <= 0) {
        f.fishAngle = r() * 360;
        f.hookedT = fishingHookedTicks263(r);
      }
    } else {
      f.waitT = fishingWaitTicks263(r, f.lureSpeed || 0);
    }
  } else {
    f.outOfWaterTime = Math.min(FISH_HOOK_TIMING.maxOutOfWaterTicks, (f.outOfWaterTime | 0) + 1);
  }
  if (!fluid.water && !f.onGround) f.vy -= P.gravity;
  moveAndDrag(f.state === 'fly');
  res.state = f.state;
  res.biting = !!f.biting;
  return res;
}

const api = {
  FISHING263, FISHING_TABLE_NAMES, JUNGLE_BIOMES, FISH_HOOK_TIMING,
  FISHING_MAX_DURABILITY, FISHING_ENCHANTS263,
  FISHING_RANDOM_SEQUENCE_KEY, randomSequenceSeed128263, FishingRandomSequence263,
  createFishingSequence263, makeFishingRng, effectiveWeight263, fishingLuck263, fishingLureSpeed263,
  fishingWaitTicks263, fishingHookedTicks263, fishingNibbleTicks263,
  fishingSpeed263, pickWeighted263, rollFishingCategory263,
  rollFishingEnchants263, fishingStackForEntry263, rollFishingLoot263,
  fishingStackToLive263, fishingOpenWater263, fishingBiomeAt263,
  fishingBobberPacket263, bobberMetaValues263, sendBobberMeta263, fishingReelDamage263,
  FISHING_SOUND_EVENTS263, fishingSoundEvent263, playFishingSound263,
  FISHING_HOOK_PHYSICS263, fishingSplashPitch263, fishingTeaseChance263,
  fishingFluidAt263, stepFishingHook263,
};
export default api;
