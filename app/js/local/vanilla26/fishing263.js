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
// Approximations (reported in NOTES):
//  - The junk and treasure tables were checked against the real 26.3 release
//    files and are identical to 1.21.1 in content (only the file syntax
//    changed in 26.3).
//  - The loot roll uses one float per pick from a supplied RNG; Java's LootTable
//    RNG draw order differs, so the same seed does not give the same item.
//  - enchant_with_levels 30 is approximated with the standard enchantment
//    pools and level ranges (not Java's exact EnchantmentHelper draw order).
//  - The water bottle junk entry keeps legacy potion damage 0 (water bottle).
//  - set_damage uses floor((1 - fraction) * maxDurability), clamped to max-1.

import { baseEntityValues263, spawnMeta263, sendMetaDiff263 } from './other-meta263.js';
import { playSound263 as emitSound263 } from './sounds263.js';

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

// Item durability for set_damage rolls (26.3 defaults: bow 384, rod 64,
// leather boots 65).
export const FISHING_MAX_DURABILITY = Object.freeze({ bow: 384, fishing_rod: 64, leather_boots: 65 });

// Enchant ids used by the legacy NBT shape read by LocalServer.anvilEnchPairs.
// on_random_loot pool is approximated by this list.
export const FISHING_ENCHANTS263 = Object.freeze([
  { id: 34, name: 'unbreaking', max: 3, items: ['bow', 'fishing_rod', 'book'] },
  { id: 70, name: 'mending', max: 1, items: ['bow', 'fishing_rod', 'book'] },
  { id: 71, name: 'vanishing_curse', max: 1, items: ['bow', 'fishing_rod', 'book'] },
  { id: 48, name: 'power', max: 5, items: ['bow', 'book'] },
  { id: 49, name: 'punch', max: 2, items: ['bow', 'book'] },
  { id: 50, name: 'flame', max: 1, items: ['bow', 'book'] },
  { id: 51, name: 'infinity', max: 1, items: ['bow', 'book'] },
  { id: 61, name: 'luck_of_the_sea', max: 3, items: ['fishing_rod', 'book'] },
  { id: 62, name: 'lure', max: 3, items: ['fishing_rod', 'book'] },
  { id: 0, name: 'protection', max: 4, items: ['book'] },
  { id: 1, name: 'fire_protection', max: 4, items: ['book'] },
  { id: 2, name: 'feather_falling', max: 4, items: ['book'] },
  { id: 3, name: 'blast_protection', max: 4, items: ['book'] },
  { id: 4, name: 'projectile_protection', max: 4, items: ['book'] },
  { id: 5, name: 'respiration', max: 3, items: ['book'] },
  { id: 6, name: 'aqua_affinity', max: 1, items: ['book'] },
  { id: 7, name: 'thorns', max: 3, items: ['book'] },
  { id: 8, name: 'depth_strider', max: 3, items: ['book'] },
  { id: 9, name: 'frost_walker', max: 2, items: ['book'] },
  { id: 10, name: 'binding_curse', max: 1, items: ['book'] },
  { id: 16, name: 'sharpness', max: 5, items: ['book'] },
  { id: 17, name: 'smite', max: 5, items: ['book'] },
  { id: 18, name: 'bane_of_arthropods', max: 5, items: ['book'] },
  { id: 19, name: 'knockback', max: 2, items: ['book'] },
  { id: 20, name: 'fire_aspect', max: 2, items: ['book'] },
  { id: 21, name: 'looting', max: 3, items: ['book'] },
  { id: 22, name: 'sweeping_edge', max: 3, items: ['book'] },
  { id: 32, name: 'efficiency', max: 5, items: ['book'] },
  { id: 33, name: 'silk_touch', max: 1, items: ['book'] },
  { id: 35, name: 'fortune', max: 3, items: ['book'] },
  { id: 52, name: 'loyalty', max: 3, items: ['book'] },
  { id: 53, name: 'impaling', max: 5, items: ['book'] },
  { id: 54, name: 'riptide', max: 3, items: ['book'] },
  { id: 55, name: 'channeling', max: 1, items: ['book'] },
  { id: 56, name: 'multishot', max: 1, items: ['book'] },
  { id: 57, name: 'quick_charge', max: 3, items: ['book'] },
  { id: 58, name: 'piercing', max: 4, items: ['book'] },
]); // Book-only ids beyond the real bow/rod entries are a simplified pool.

const BARE = (s) => String(s || '').replace(/^minecraft:/, '');

function rngFn(rng) {
  if (typeof rng === 'function') return rng;
  if (rng && typeof rng.nextFloat === 'function') return () => rng.nextFloat();
  if (rng && typeof rng.random === 'function') return () => rng.random();
  return Math.random;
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

function rollEnchantmentLevel263(rng, ench, modified) {
  const r = rngFn(rng);
  // Higher modified levels lean toward the maximum level.
  const level = 1 + Math.floor(r() * Math.min(ench.max, Math.max(1, Math.floor(modified / (ench.max > 2 ? 8 : 16)))));
  return Math.max(1, Math.min(ench.max, level));
}

/**
 * Approximate enchant_with_levels 30 (options #minecraft:on_random_loot) for
 * the treasure bow, fishing rod and book. Returns [{ id, lvl }].
 */
export function rollFishingEnchants263(itemName, levels, rng) {
  const r = rngFn(rng);
  const name = BARE(itemName);
  const itemKey = name === 'book' ? 'book' : name;
  const pool = FISHING_ENCHANTS263.filter((e) => e.items.includes(itemKey));
  if (!pool.length) return [];
  const modified = levels + 1 + Math.floor(r() * Math.floor(levels / 4 + 1)) + Math.floor(r() * Math.floor(levels / 4 + 1));
  const out = [];
  const used = new Set();
  const rolls = 1 + (modified >= 30 ? 1 : 0) + (r() < 0.5 ? 1 : 0);
  for (let i = 0; i < rolls; i++) {
    const avail = pool.filter((e) => !used.has(e.id));
    if (!avail.length) break;
    const pick = avail[Math.floor(r() * avail.length)];
    used.add(pick.id);
    out.push({ id: pick.id, lvl: rollEnchantmentLevel263(r, pick, modified) });
  }
  return out;
}

/** Build the canonical 26.3 item stack for a chosen loot entry. */
export function fishingStackForEntry263(entry, rng) {
  const r = rngFn(rng);
  const name = BARE(entry.name);
  const stack = {
    name,
    count: Math.max(1, (entry.count | 0) || 1),
    damage: 0,
    nbt: null,
  };
  if (entry.set_potion === 'water') stack.potion = 'water';
  if (entry.set_damage) {
    const max = FISHING_MAX_DURABILITY[name] || 1;
    const f = entry.set_damage.min + r() * (entry.set_damage.max - entry.set_damage.min);
    stack.damage = Math.max(0, Math.min(max - 1, Math.floor((1 - f) * max)));
  }
  if (entry.enchant_levels) {
    const list = rollFishingEnchants263(name, entry.enchant_levels, r);
    if (list.length) {
      if (name === 'book') stack.nbt = { StoredEnchantments: list };
      else stack.nbt = { ench: list };
    }
  }
  return stack;
}

/**
 * Full 26.3 fishing catch roll: category + canonical item stack.
 * Options: { rng, luck, playerLuck, rod, inOpenWater, biome }.
 * Returns { category, item, items: [item] } or null.
 */
export function rollFishingLoot263(opts = {}) {
  const rng = rngFn(opts.rng);
  let luck = opts.luck;
  if (luck === undefined) luck = fishingLuck263(opts.rod, opts.playerLuck || 0);
  const hit = rollFishingCategory263({
    rng, luck: luck | 0,
    inOpenWater: opts.inOpenWater !== false,
    biome: opts.biome || '',
  });
  if (!hit) return null;
  const item = fishingStackForEntry263(hit.entry, rng);
  return { category: hit.category, item, items: [item] };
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

const api = {
  FISHING263, FISHING_TABLE_NAMES, JUNGLE_BIOMES, FISH_HOOK_TIMING,
  FISHING_MAX_DURABILITY, FISHING_ENCHANTS263,
  makeFishingRng, effectiveWeight263, fishingLuck263, fishingLureSpeed263,
  fishingWaitTicks263, fishingHookedTicks263, fishingNibbleTicks263,
  fishingSpeed263, pickWeighted263, rollFishingCategory263,
  rollFishingEnchants263, fishingStackForEntry263, rollFishingLoot263,
  fishingStackToLive263, fishingOpenWater263, fishingBiomeAt263,
  fishingBobberPacket263, bobberMetaValues263, sendBobberMeta263, fishingReelDamage263,
  FISHING_SOUND_EVENTS263, fishingSoundEvent263, playFishingSound263,
};
export default api;
