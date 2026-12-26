// 26.3 structure spawn overrides (StructureSpawnOverride + ChunkGenerator.getMobsAt).
//
// Each structure JSON may carry `spawn_overrides`: a map of MobCategory name
// (monster, creature, water_creature, axolotls, ...) to
//   { bounding_box: 'piece' | 'full', spawns: [{ type, weight, count }] }.
// When a natural spawn attempt is inside the override box, vanilla replaces
// the biome's spawn list for that category with this list. An empty `spawns`
// list blocks that category inside the box (ancient_city, trial_chambers, ...).
//
// All data comes from the real 26.3 structure definitions in the template pack
// (app/assets/minecraft/structure-templates.bin); no hand-coded tables.
import {
  tryLoadDefaultPackNode, hasTemplatePack, listStructureIds, getStructureDef,
} from './template263.js';
import { spawnRule263 } from './mob-spawn-data263.js';
import { mobStats263 } from './mob-stats263.js';
import { hasTag263, tagSet263 } from './tags263.js';
import { blockName263 } from '../../world/ids263.js';
import { blocks as LEGACY_BLOCKS263, staticCollisionBoxes } from '../../modules/shared.js';
import {
  maxSpawnClusterSize263, isMaxGroupSizeReached263, mobCategory263,
  isNotInPeaceful263, isFireImmune263, canSpawnFarFromPlayer263,
  LEGACY_SPAWN_PLACEMENTS263, MOB_DIMS263,
} from './spawn-cluster-data263.js';

const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '').replace(/^entity\./, '');

// Legacy repo mob type ids 50..159 -> 26.3 entity name. Kept in step with
// mobs.js MOB_NAME263 (the test compares both tables).
export const MOB_NAME263_SPAWN = {
  50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie', 55: 'slime', 56: 'ghast',
  57: 'zombified_piglin', 58: 'enderman', 59: 'cave_spider', 60: 'silverfish', 61: 'blaze',
  62: 'magma_cube', 63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch', 67: 'endermite',
  68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow', 93: 'chicken', 94: 'squid', 95: 'wolf',
  96: 'mooshroom', 97: 'snow_golem', 98: 'ocelot', 99: 'iron_golem', 100: 'horse', 101: 'rabbit',
  102: 'turtle', 103: 'drowned', 104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish',
  108: 'tropical_fish', 109: 'dolphin', 110: 'husk', 111: 'stray', 112: 'polar_bear',
  113: 'vindicator', 114: 'evoker', 115: 'vex', 116: 'llama', 117: 'parrot', 118: 'zombie_horse',
  119: 'donkey', 120: 'villager',
  121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee', 125: 'bogged',
  126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat', 130: 'copper_golem',
  131: 'creaking', 132: 'elder_guardian', 133: 'fox', 134: 'frog', 135: 'happy_ghast',
  136: 'glow_squid', 137: 'goat', 138: 'hoglin', 139: 'illusioner', 140: 'mule',
  141: 'nautilus', 142: 'panda', 143: 'parched', 144: 'piglin', 145: 'piglin_brute',
  146: 'pillager', 147: 'ravager', 148: 'skeleton_horse', 149: 'sniffer', 150: 'strider',
  151: 'sulfur_cube', 152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader',
  155: 'warden', 156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus',
  159: 'zombie_villager',
};

const MOB_TYPE_BY_NAME = (() => {
  const m = new Map();
  for (const [id, name] of Object.entries(MOB_NAME263_SPAWN)) m.set(name, id | 0);
  return m;
})();

/** 26.3 entity name ("minecraft:pillager") -> repo mob type id, or -1. */
export function repoMobTypeForName263(name) {
  return MOB_TYPE_BY_NAME.get(bare(name)) ?? -1;
}

function ensurePack() {
  if (hasTemplatePack()) return true;
  try { return !!tryLoadDefaultPackNode(); } catch { return false; }
}

function normCount(c) {
  if (typeof c === 'number' && Number.isFinite(c)) {
    const n = Math.max(0, Math.trunc(c));
    return { minCount: n, maxCount: n };
  }
  if (c && typeof c === 'object') {
    if (c.value !== undefined) {
      const n = Math.max(0, Math.trunc(Number(c.value) || 0));
      return { minCount: n, maxCount: n };
    }
    const lo = Number(c.min_inclusive !== undefined ? c.min_inclusive : c.min);
    const hi = Number(c.max_inclusive !== undefined ? c.max_inclusive : c.max);
    const min = Number.isFinite(lo) ? Math.max(0, Math.trunc(lo)) : 1;
    const max = Number.isFinite(hi) ? Math.max(0, Math.trunc(hi)) : min;
    return { minCount: Math.min(min, max), maxCount: Math.max(min, max) };
  }
  return { minCount: 1, maxCount: 1 };
}

function normSpawns(list) {
  if (!Array.isArray(list)) return [];
  return list.map((e) => {
    const { minCount, maxCount } = normCount(e && e.count);
    return {
      type: bare(e && e.type),
      weight: Math.max(0, Number(e && e.weight) | 0),
      minCount, maxCount,
      count: minCount === maxCount ? minCount : { min_inclusive: minCount, max_inclusive: maxCount },
    };
  });
}

// Normalized override map cached per structure id. Pack contents do not
// change during a session; keep the raw JSON too for callers that want it.
const OVERRIDE_CACHE = new Map();

/** Normalized spawn_overrides for one structure id, or null when none. */
export function structureSpawnOverrides263(structureId) {
  const id = bare(structureId);
  if (OVERRIDE_CACHE.has(id)) return OVERRIDE_CACHE.get(id);
  let out = null;
  const hadPack = ensurePack();
  if (!hadPack) return null; // pack may load later; do not cache a miss
  try {
    const def = getStructureDef(id);
    const raw = def && def.spawn_overrides;
    if (raw && typeof raw === 'object') {
      const cats = {};
      let any = false;
      for (const [category, ov] of Object.entries(raw)) {
        if (!ov || typeof ov !== 'object') continue;
        any = true;
        cats[category] = {
          boundingBox: ov.bounding_box === 'piece' ? 'piece' : 'full',
          spawns: normSpawns(ov.spawns),
        };
      }
      if (any) out = cats;
    }
  } catch { out = null; }
  OVERRIDE_CACHE.set(id, out);
  return out;
}

/** Summary of every real 26.3 structure that has spawn overrides. */
export function structureSpawnOverrideList263() {
  const out = [];
  try {
    ensurePack();
    for (const id of listStructureIds()) {
      const categories = structureSpawnOverrides263(id);
      if (categories) out.push({ structure: bare(id), categories });
    }
  } catch { /* no pack */ }
  return out;
}

function boxOf(b) {
  if (!b) return null;
  if (Array.isArray(b) && b.length >= 6) {
    return { minX: +b[0], minY: +b[1], minZ: +b[2], maxX: +b[3], maxY: +b[4], maxZ: +b[5] };
  }
  if (typeof b === 'object') {
    if ('minX' in b) return { minX: +b.minX, minY: +b.minY, minZ: +b.minZ, maxX: +b.maxX, maxY: +b.maxY, maxZ: +b.maxZ };
    if (Array.isArray(b.min) && Array.isArray(b.max)) {
      return { minX: +b.min[0], minY: +b.min[1], minZ: +b.min[2], maxX: +b.max[0], maxY: +b.max[1], maxZ: +b.max[2] };
    }
    if (b.BB) return boxOf(b.BB);
    if (b.boundingBox) return boxOf(b.boundingBox);
  }
  return null;
}

/** Vanilla BoundingBox.isInside(BlockPos): inclusive on every axis. */
export function pointInBox263(bbox, x, y, z) {
  const b = boxOf(bbox);
  if (!b) return false;
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  return bx >= b.minX && bx <= b.maxX && by >= b.minY && by <= b.maxY && bz >= b.minZ && bz <= b.maxZ;
}

function pieceBoxesOf(src) {
  if (!src) return [];
  const arr = Array.isArray(src) ? src : (Array.isArray(src.pieceBoxes) ? src.pieceBoxes
    : Array.isArray(src.pieces) ? src.pieces : Array.isArray(src.Children) ? src.Children : []);
  const out = [];
  for (const p of arr) {
    const b = boxOf(p);
    if (b) out.push(b);
  }
  return out;
}

function weightedPick263(spawns, rng) {
  if (!Array.isArray(spawns) || !spawns.length) return null;
  let total = 0;
  for (const s of spawns) total += Math.max(0, s.weight | 0);
  if (!(total > 0)) return null;
  let roll;
  if (rng && typeof rng.nextInt === 'function') roll = rng.nextInt(total);
  else if (typeof rng === 'function') roll = Math.floor(Math.abs(Number(rng()) || 0) * total) % total;
  else if (rng && typeof rng.nextFloat === 'function') roll = Math.floor(rng.nextFloat() * total);
  else roll = Math.floor(Math.random() * total);
  let acc = 0;
  for (const s of spawns) {
    acc += Math.max(0, s.weight | 0);
    if (roll < acc) return s;
  }
  return spawns[spawns.length - 1] || null;
}

/**
 * Single-structure check, matching ChunkGenerator.getMobsAt for one structure.
 * Returns null when no override applies at (x,y,z); otherwise
 *   { override:true, structure, category, boundingBox, empty, spawns,
 *     type, weight, minCount, maxCount, spawn }
 * where `empty:true` means the override blocks that mob category.
 */
/**
 * Real NaturalSpawner.spawnCategoryForPosition group placement for a
 * structure spawn-override list. Three group attempts, each starts at
 * (startX, startZ); max = ceil(nextFloat()*4) until the first valid position
 * picks a weighted SpawnerData and sets max to its sampled count; each step
 * walks x/z by nextInt(6)-nextInt(6). onSpawn(type, x, y, z, entry) returns
 * true when a mob was placed. Returns the number of spawned mobs.
 */
function normSpawnEntry263(e) {
  if (!e || typeof e !== 'object') return null;
  let lo = e.minCount;
  let hi = e.maxCount;
  if (lo === undefined) lo = e.min;
  if (hi === undefined) hi = e.max;
  if (e.count !== undefined) {
    if (typeof e.count === 'number') { lo = e.count; hi = e.count; }
    else if (e.count && typeof e.count === 'object') {
      lo = e.count.min_inclusive !== undefined ? e.count.min_inclusive : e.count.min;
      hi = e.count.max_inclusive !== undefined ? e.count.max_inclusive : e.count.max;
    }
  }
  const min = Number.isFinite(Number(lo)) ? Math.max(0, Math.trunc(Number(lo))) : 1;
  const max = Number.isFinite(Number(hi)) ? Math.max(0, Math.trunc(Number(hi))) : min;
  return {
    ...e,
    type: bare(e.type || e.mob),
    weight: Math.max(0, Number(e.weight) | 0),
    minCount: Math.min(min, max),
    maxCount: Math.max(min, max),
  };
}

/**
 * Real NaturalSpawner.spawnCategoryForPosition group placement.
 *
 * Three group attempts from (startX, startZ). Each group starts with
 * max = ceil(nextFloat() * 4); the first valid position picks a weighted
 * SpawnerData and replaces max with count.sample(random) (real 26.3 biome /
 * structure weights and min..max counts). Random-walk steps use
 * nextInt(6) - nextInt(6). Per-mob cluster sizes come from the real 26.3
 * Mob.getMaxSpawnClusterSize() overrides (default 4); isMaxGroupSizeReached()
 * is the real TropicalFish !isSchool rule. `maxClusterSize` stays available
 * only as an explicit caller override for tests.
 *
 * validSpawn(x, y, z) is the pre-pick distance/chunk gate;
 * validSpawn(x, y, z, typeName) is called again after the weighted pick for
 * the real SpawnPlacements/collision check (extra argument is ignored by
 * two-argument callbacks). onSpawn(type, x, y, z, entry) returns true when a
 * mob was placed. Returns the number of spawned mobs.
 */
export function naturalSpawnGroupPlacement263(params) {
  const p = params || {};
  const rng = p.rng;
  const spawns = (Array.isArray(p.spawns) ? p.spawns : []).map(normSpawnEntry263).filter(Boolean);
  const onSpawn = typeof p.onSpawn === 'function' ? p.onSpawn : () => true;
  const validSpawn = typeof p.validSpawn === 'function' ? p.validSpawn : () => true;
  const pick = typeof p.pick === 'function' ? p.pick : (r) => weightedPick263(spawns, r);
  const cap = p.cap === undefined ? Infinity : Math.max(0, p.cap | 0);
  const maxClusterOverride = p.maxClusterSize === undefined ? 0 : Math.max(1, p.maxClusterSize | 0);
  const maxClusterFor = typeof p.maxClusterSizeFor === 'function'
    ? p.maxClusterSizeFor
    : (name) => maxSpawnClusterSize263(name);
  const groupLimitReached = typeof p.isMaxGroupSizeReached === 'function'
    ? p.isMaxGroupSizeReached
    : (name, groupSize, entry) => isMaxGroupSizeReached263(name, groupSize, p);
  const maxGroupSize = p.maxGroupSize === undefined ? Infinity : p.maxGroupSize;
  const groupAttempts = p.groupAttempts === undefined ? 3 : Math.max(1, p.groupAttempts | 0);
  let clusterSize = 0;
  if (!rng || !spawns.length || cap <= 0) return 0;
  for (let groupCount = 0; groupCount < groupAttempts; groupCount++) {
    let x = p.startX | 0, z = p.startZ | 0;
    let current = null;
    let groupSize = 0;
    let max = Math.ceil(rng.nextFloat() * 4);
    for (let ll = 0; ll < max; ll++) {
      x += rng.nextInt(6) - rng.nextInt(6);
      z += rng.nextInt(6) - rng.nextInt(6);
      if (!validSpawn(x, p.startY | 0, z)) continue;
      if (clusterSize >= cap) return clusterSize;
      if (current === null) {
        const picked = pick(rng);
        current = normSpawnEntry263(picked);
        if (!current) break;
        const lo = current.minCount;
        const hi = current.maxCount;
        max = lo === hi ? lo : lo + rng.nextInt(hi - lo + 1);
        if (max <= 0) break;
      }
      if (validSpawn(x, p.startY | 0, z, current.type) === false) continue;
      if (!onSpawn(current.type, x, p.startY | 0, z, current)) continue;
      clusterSize++;
      groupSize++;
      const clusterMax = maxClusterOverride || Math.max(1, maxClusterFor(current.type, current) | 0);
      if (clusterSize >= cap || clusterSize >= clusterMax) return clusterSize;
      if (groupSize >= maxGroupSize || groupLimitReached(current.type, groupSize, current)) break;
    }
  }
  return clusterSize;
}

export function structureSpawnOverrideAt263(params) {
  const p = params || {};
  const category = p.category;
  if (!category) return null;
  if (Array.isArray(p.starts)) {
    for (const st of p.starts) {
      const r = structureSpawnOverrideAt263({
        structureId: p.structureId || (st && (st.id || st.structure)),
        bbox: st && (st.bbox || st.BB || st.boundingBox),
        pieceBoxes: st && (st.pieceBoxes || st.pieces || st.Children),
        x: p.x, y: p.y, z: p.z, category, rng: p.rng,
      });
      if (r) return r;
    }
    return null;
  }
  const id = bare(p.structureId);
  const overrides = structureSpawnOverrides263(id);
  const ov = overrides && overrides[category];
  if (!ov) return null;
  const inside = ov.boundingBox === 'piece'
    ? pieceBoxesOf(p.pieceBoxes || p.pieces || p.Children).some((b) => pointInBox263(b, p.x, p.y, p.z))
    : pointInBox263(p.bbox || p.BB || p.boundingBox, p.x, p.y, p.z);
  if (!inside) return null;
  // A presence check (rng: null) must not draw from the spawn RNG or pick a
  // weighted entry; the real pick happens only when a pack is spawned.
  const pick = p.rng !== undefined && p.rng !== null ? weightedPick263(ov.spawns, p.rng) : null;
  return {
    override: true,
    structure: id,
    category,
    boundingBox: ov.boundingBox,
    empty: ov.spawns.length === 0,
    spawns: ov.spawns,
    type: pick ? pick.type : null,
    weight: pick ? pick.weight : 0,
    minCount: pick ? pick.minCount : 0,
    maxCount: pick ? pick.maxCount : 0,
    spawn: pick,
  };
}

/**
 * Spawn-list replacement helper (natural-spawn hook, pure): if `ov` applies,
 * return the override list in biome spawn-table shape ({mob, weight, min, max});
 * an empty override returns []; no override returns the input list unchanged.
 */
export function spawnListWithOverride263(biomeEntries, ov) {
  if (!ov) return biomeEntries || [];
  if (ov.empty) return [];
  return OvSpawnEntriesCache(ov);
}
function OvSpawnEntriesCache(ov) {
  return ov.spawns.map((s) => ({
    mob: s.type, weight: s.weight, min: s.minCount, max: s.maxCount,
    override: true, structure: ov.structure, category: ov.category,
  }));
}

// ---- server / world plumbing ----------------------------------------------

function startsFromChunks263(server, x, y, z, radiusChunks) {
  const out = [];
  const chunks = server && server.chunks;
  if (!chunks || typeof chunks.get !== 'function') return out;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  const R = radiusChunks | 0;
  const seen = new Set();
  const add = (sid, rec, chunkX, chunkZ) => {
    if (!rec || typeof rec !== 'object') return;
    const id = bare(sid || rec.id);
    if (!id) return;
    const dedupe = id + '|' + (rec.ChunkX ?? chunkX) + '|' + (rec.ChunkZ ?? chunkZ);
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push({
      id,
      chunkX: rec.ChunkX ?? chunkX,
      chunkZ: rec.ChunkZ ?? chunkZ,
      bbox: rec.BB || rec.bbox || rec.boundingBox || null,
      pieceBoxes: rec.Children || rec.pieces || rec.pieceBoxes || null,
    });
  };
  for (let dz = -R; dz <= R; dz++) {
    for (let dx = -R; dx <= R; dx++) {
      const kx = cx + dx, kz = cz + dz;
      const key = (server && typeof server.key === 'function')
        ? server.key(kx, kz)
        : ((server && server.dim !== undefined ? server.dim : 0) + ':' + kx + ',' + kz);
      if (typeof chunks.has === 'function' && !chunks.has(key)) continue;
      const c = chunks.get(key);
      const starts = c && c.structures && c.structures.starts;
      if (!starts || typeof starts !== 'object') continue;
      for (const [sid, rec] of Object.entries(starts)) add(sid, rec, kx, kz);
    }
  }
  return out;
}

/** Collect active structure starts (with bounding boxes) near a position. */
export function collectStartsNear263(server, x, y, z, opts = {}) {
  const radiusChunks = opts.radiusChunks === undefined ? 6 : opts.radiusChunks;
  let out = [];
  try { out = startsFromChunks263(server, x, y, z, radiusChunks); } catch { out = []; }
  // Optional explicit list (tests / custom servers).
  const extra = opts.starts || (server && (server.structureStarts263 || server.allStructureStarts));
  if (extra) {
    const arr = Array.isArray(extra) ? extra : (extra instanceof Map ? [...extra.values()] : []);
    for (const st of arr) {
      if (!st || typeof st !== 'object') continue;
      const id = bare(st.id || st.structure);
      if (!id) continue;
      out.push({
        id,
        chunkX: st.chunkX ?? st.ChunkX,
        chunkZ: st.chunkZ ?? st.ChunkZ,
        bbox: st.bbox || st.BB || st.boundingBox || null,
        pieceBoxes: st.pieceBoxes || st.pieces || st.Children || null,
      });
    }
  }
  return out;
}

/**
 * World hook: return the spawn override for `category` at (x,y,z) over all
 * active structure starts near the position, or null. Reads only loaded
 * chunks (server.chunks), so it never forces chunk generation.
 */
export function mobSpawnOverrideFor263(server, category, x, y, z, rng, opts = {}) {
  let starts = opts.starts;
  if (!starts) starts = collectStartsNear263(server, x, y, z, opts);
  if (!starts.length) return null;
  return structureSpawnOverrideAt263({ starts, category, x, y, z, rng });
}

/** Per-attempt helper: collect starts once, then query categories cheaply. */
export function mobSpawnOverridesAt263(server, x, y, z, opts = {}) {
  const starts = collectStartsNear263(server, x, y, z, opts);
  return {
    starts,
    // Presence/box check without a weighted draw (no RNG consumed).
    has(category) {
      if (!starts.length) return null;
      return structureSpawnOverrideAt263({ starts, category, x, y, z, rng: null });
    },
    at(category, rng) {
      if (!starts.length) return null;
      return structureSpawnOverrideAt263({ starts, category, x, y, z, rng });
    },
  };
}

// ---- real 26.3 SpawnPlacements / SpawnPlacementTypes -----------------------

function placementFor263(name) {
  const key = bare(name);
  let rule = null;
  try { rule = spawnRule263(key); } catch { rule = null; }
  if (rule && rule.placement) {
    return {
      placement: rule.placement,
      heightmap: rule.heightmap || 'MOTION_BLOCKING_NO_LEAVES',
      predicate: rule.spawnPredicate || null,
    };
  }
  const legacy = LEGACY_SPAWN_PLACEMENTS263[key];
  if (legacy) return legacy;
  return { placement: 'NO_RESTRICTIONS', heightmap: 'MOTION_BLOCKING_NO_LEAVES', predicate: null };
}

export function spawnPlacementType263(name) { return placementFor263(name).placement; }
export function spawnHeightmapType263(name) { return placementFor263(name).heightmap; }
export function spawnPredicateName263(name) { return placementFor263(name).predicate; }

export function maxSpawnClusterFor263(nameOrType) {
  if (typeof nameOrType === 'number') return maxSpawnClusterSize263(MOB_NAME263_SPAWN[nameOrType] || '');
  return maxSpawnClusterSize263(nameOrType);
}

export function spawnIsMaxGroupSizeReached263(nameOrType, groupSize, opts = {}) {
  const name = typeof nameOrType === 'number' ? (MOB_NAME263_SPAWN[nameOrType] || '') : nameOrType;
  return isMaxGroupSizeReached263(name, groupSize, opts);
}

export function mobCategoryFor263(nameOrType) {
  const name = typeof nameOrType === 'number' ? (MOB_NAME263_SPAWN[nameOrType] || '') : nameOrType;
  return mobCategory263(name);
}

// Legacy id fallback for worlds where ids263 has not been initialised yet.
const LEGACY_BLOCK_NAMES263 = Object.freeze({
  0: 'air', 1: 'stone', 2: 'grass_block', 3: 'dirt', 4: 'cobblestone', 8: 'water', 9: 'water',
  10: 'lava', 11: 'lava', 12: 'sand', 13: 'gravel', 24: 'sandstone', 50: 'torch',
  78: 'snow', 79: 'ice', 80: 'snow_block', 81: 'cactus', 82: 'clay', 83: 'sugar_cane',
  87: 'netherrack', 88: 'soul_sand', 89: 'glowstone', 110: 'mycelium', 112: 'nether_bricks',
  172: 'terracotta',
});

const AIR_NAMES263 = new Set(['air', 'cave_air', 'void_air']);
const LIQUID_NAMES263 = new Set(['water', 'lava', 'bubble_column']);
const NON_FULL_NAMES263 = /(?:^air$|_air$|water$|lava$|bubble_column$|_torch$|^torch$|_sign$|^sign$|_banner$|_button$|_pressure_plate$|_plate$|_sapling$|_flower$|_tulip$|_orchid$|_daisy$|_rose$|^grass$|^tall_grass$|^fern$|_grass$|_fern$|_vine$|_vines$|_seagrass$|_kelp$|_crop$|crop$|_wart$|^wheat$|^carrots$|^potatoes$|^beetroots$|_lily_pad$|_rail$|^rail$|redstone_wire|^lever$|_repeater$|_comparator$|^tripwire|^string$|^fire$|^soul_fire$|_carpet$|_moss_carpet$|_candle$|_candles$|_bed$|_slab$|_stairs$|_trapdoor$|_door$|_fence$|_fence_gate$|_wall$|_pane$|_bars$|_ladder$|_chain$|_lantern$|_bud$|_cluster$|_dripleaf$|_coral$|_fan$|_pickle$|_egg$|_frogspawn$|_lily_pad$)/;

function isAirName263(n) { return AIR_NAMES263.has(n); }
function isLiquidName263(n) { return LIQUID_NAMES263.has(n); }

function serverOf263(world) { return world && world.s ? world.s : world; }

function blockAt263(world, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  let name = '', props = {}, air = false, id = 0, meta = 0, fluid = '', state = null, row = null;
  const server = serverOf263(world);
  if (world && typeof world.blockAt263 === 'function') {
    const b = world.blockAt263(bx, by, bz);
    if (b) {
      name = bare(b.name); props = b.props || {}; air = !!b.air || isAirName263(name);
      fluid = b.fluid || ''; id = b.id || 0; meta = b.meta || 0;
      state = b.state ?? null; row = b.row || null;
    }
  }
  if (!name) {
    let nb = null;
    try {
      if (world && typeof world.nativeBlock263At === 'function') nb = world.nativeBlock263At(bx, by, bz);
      else if (server && typeof server.nativeBlock263At === 'function') nb = server.nativeBlock263At(bx, by, bz);
    } catch { nb = null; }
    if (nb) {
      name = bare(nb.name); props = nb.props || {}; air = !!nb.air || isAirName263(name);
      state = nb.state ?? null; row = nb.row || null;
      if (!id && row && row.id) id = row.id | 0;
    } else {
      let cell = 0;
      try {
        if (world && typeof world.getBlock === 'function') cell = world.getBlock(bx, by, bz) | 0;
        else if (server && typeof server.getBlock === 'function') cell = server.getBlock(bx, by, bz) | 0;
      } catch { cell = 0; }
      if (cell && typeof cell === 'object') {
        if (cell.name) name = bare(cell.name);
        props = cell.props || {};
        id = cell.id || 0; meta = cell.meta || 0; air = !!cell.air;
        state = cell.state ?? null; row = cell.row || null;
      } else {
        id = (cell >> 4) & 0xfff; meta = cell & 15; air = id === 0;
      }
      if (!name) {
        try {
          if (world && typeof world.blockName263At === 'function') name = bare(world.blockName263At(bx, by, bz));
        } catch { name = ''; }
        if (!name) { try { name = bare(blockName263(id, meta)); } catch { name = ''; } }
        if (!name && LEGACY_BLOCK_NAMES263[id]) name = LEGACY_BLOCK_NAMES263[id];
        if (!name) name = id === 0 ? 'air' : '';
      }
      if (id === 8 || id === 9) fluid = 'water';
      else if (id === 10 || id === 11) fluid = 'lava';
    }
  }
  if (air || isAirName263(name)) air = true;
  if (!fluid) {
    if (name === 'water' || name === 'bubble_column' || String(props.waterlogged ?? '') === 'true') fluid = 'water';
    else if (name === 'lava') fluid = 'lava';
  }
  return { name, props, air, id, meta, fluid, bx, by, bz, state, row };
}

// Exact 26.3 shape table comes from the already-loaded browser asset table on
// the server object (no extra core import across the module boundary).
// Headless tests keep using the legacy/collision-shape or bounding-box
// fallback below.
let RAW_SHAPES263 = null;
function rawShapeTable263(world) {
  if (RAW_SHAPES263) return RAW_SHAPES263;
  try {
    const server = serverOf263(world);
    const data = server && server.game && server.game.assets && server.game.assets.data;
    const src = data && (data['mc263-shapes'] || data.shapes263);
    if (!src || !src.blocks || !src.shapes) return null;
    const starts = new Map();
    const states = data['mc263-states'] || data.states263;
    if (states && Array.isArray(states.blocks)) {
      for (const b of states.blocks) if (Array.isArray(b) && b.length > 3) starts.set(b[0], b[3]);
    }
    RAW_SHAPES263 = { src, starts };
    return RAW_SHAPES263;
  } catch { return null; }
}

function rawCollisionBoxes263(world, b) {
  if (!b || !b.name) return null;
  const tbl = rawShapeTable263(world);
  if (!tbl) return null;
  const raw = tbl.src.blocks[b.name];
  if (raw === undefined) return null;
  let local = 0;
  if (b.state !== null && b.state !== undefined) {
    const start = b.row && Number.isFinite(b.row.minStateId) ? b.row.minStateId : tbl.starts.get(b.name);
    if (Number.isFinite(start)) local = (b.state | 0) - (start | 0);
  }
  let sid = raw;
  if (Array.isArray(raw)) {
    const i = Math.max(0, Math.min(raw.length - 1, local));
    sid = raw[i];
  }
  if (sid === null || sid === undefined) return [];
  const boxes = tbl.src.shapes[sid];
  return Array.isArray(boxes) ? boxes : [];
}

function isFullCubeBoxes263(boxes) {
  if (!Array.isArray(boxes) || boxes.length !== 1) return false;
  const b = boxes[0];
  const eps = 1e-6;
  return !!b && Math.abs(b[0]) <= eps && Math.abs(b[1]) <= eps && Math.abs(b[2]) <= eps
    && Math.abs(b[3] - 1) <= eps && Math.abs(b[4] - 1) <= eps && Math.abs(b[5] - 1) <= eps;
}

function exactCollisionBoxes263(world, b) {
  if (!b || b.air || b.fluid || isLiquidName263(b.name)) return { known: true, boxes: [] };
  if (b.state !== null && b.state !== undefined && b.name) {
    const raw = rawCollisionBoxes263(world, b);
    if (raw) return { known: true, boxes: raw };
  }
  if (b.row && Array.isArray(b.row.shapeBoxes)
    && (b.state === null || b.state === undefined || b.row.defaultState === undefined || b.state === b.row.defaultState)) {
    return { known: true, boxes: b.row.shapeBoxes };
  }
  if (b.id && LEGACY_BLOCKS263[b.id]) {
    try {
      const boxes = staticCollisionBoxes(b.id, b.meta || 0);
      return { known: true, boxes: Array.isArray(boxes) ? boxes : [] };
    } catch { /* safe fallback */ }
  }
  return { known: false, boxes: null };
}

function collisionHosts263(world) {
  const out = [];
  const add = (h) => { if (h && typeof h === 'object' && !out.includes(h)) out.push(h); };
  add(world); add(serverOf263(world));
  return out;
}

function isFullBlock263(world, b) {
  if (!b || b.air || b.fluid || isLiquidName263(b.name)) return false;
  if (world && typeof world.isFullBlock263 === 'function') {
    try { return !!world.isFullBlock263(b.bx, b.by, b.bz); } catch { /* fall through */ }
  }
  const exact = exactCollisionBoxes263(world, b);
  if (exact.known) return isFullCubeBoxes263(exact.boxes);
  if (world && typeof world.solidAt === 'function') {
    try { return !!world.solidAt(b.bx, b.by, b.bz); } catch { /* fall through */ }
  }
  const server = serverOf263(world);
  if (server && server.mobs && typeof server.mobs.solidAt === 'function') {
    try { return !!server.mobs.solidAt(b.bx, b.by, b.bz); } catch { /* fall through */ }
  }
  if (b.name && NON_FULL_NAMES263.test(b.name)) return false;
  if (server && b.id && typeof server.blockDef === 'function') {
    try { const d = server.blockDef(b.id); if (d && d.boundingBox) return d.boundingBox === 'block'; } catch { /* ignore */ }
  }
  return !!b.name;
}

// Local collision boxes [x0,y0,z0,x1,y1,z1] for a block record.
function collisionBoxesForBlock263(world, b, opts = {}) {
  if (!b || b.air || b.fluid || isLiquidName263(b.name)) return [];
  if (!opts.skipHostHook) {
    for (const host of collisionHosts263(world)) {
      if (typeof host.blockCollisionBoxes263 === 'function') {
        try {
          const boxes = host.blockCollisionBoxes263(b.bx, b.by, b.bz);
          if (Array.isArray(boxes)) return boxes;
        } catch { /* fall through */ }
      }
    }
  }
  const exact = exactCollisionBoxes263(world, b);
  if (exact.known) return exact.boxes;
  if (!opts.skipHostHook) {
    for (const host of collisionHosts263(world)) {
      if (typeof host.blockHasCollision263 === 'function') {
        try { return host.blockHasCollision263(b.bx, b.by, b.bz) ? [[0, 0, 0, 1, 1, 1]] : []; } catch { /* fall through */ }
      }
    }
  }
  if (isFullBlock263(world, b)) return [[0, 0, 0, 1, 1, 1]];
  if (b.name && NON_FULL_NAMES263.test(b.name)) return [];
  return b.name ? [[0, 0, 0, 1, 1, 1]] : [];
}

/** Exact block collision boxes at rest for live Mobs/path hooks. */
export function blockCollisionBoxesAtRest263(world, x, y, z) {
  const b = blockAt263(world, x, y, z);
  return collisionBoxesForBlock263(world, b, { skipHostHook: true });
}

function blockHasTag(world, name, tag) {
  if (!name) return false;
  if (world && typeof world.blockHasTag263 === 'function') {
    try { return !!world.blockHasTag263(name, tag); } catch { /* ignore */ }
  }
  try { return hasTag263('block', tag, name); } catch { return false; }
}

const LIGHT_EMISSION263 = Object.freeze({
  lava: 15, glowstone: 15, sea_lantern: 15, jack_o_lantern: 15, beacon: 15, conduit: 15,
  torch: 14, wall_torch: 14, soul_torch: 14, end_rod: 14, fire: 15, soul_fire: 10,
  campfire: 15, soul_campfire: 10, magma_block: 3, redstone_lamp: 15, lantern: 15,
  soul_lantern: 10, glow_lichen: 7, shroomlight: 15, crying_obsidian: 10,
  respawn_anchor: 10, enchanting_table: 7, end_portal_frame: 1, brewing_stand: 1,
  nether_portal: 11, sculk_catalyst: 6, ochre_froglight: 15, verdant_froglight: 15,
  pearlescent_froglight: 15, copper_bulb: 15, copper_lantern: 15,
});

function lightEmission263(world, b) {
  if (!b) return 0;
  if (b.name && Object.prototype.hasOwnProperty.call(LIGHT_EMISSION263, b.name)) {
    if (b.name === 'redstone_lamp' && String(b.props?.lit ?? '') === 'false') return 0;
    if ((b.name === 'campfire' || b.name === 'soul_campfire') && String(b.props?.lit ?? 'true') === 'false') return 0;
    return LIGHT_EMISSION263[b.name];
  }
  const server = serverOf263(world);
  if (b.id && server && typeof server.blockDef === 'function') {
    try { const d = server.blockDef(b.id); if (d && Number.isFinite(d.light)) return d.light | 0; } catch { /* ignore */ }
  }
  if (b.id === 50) return 14;
  if (b.id === 89 || b.id === 10 || b.id === 11) return 15;
  return 0;
}

function lightSourceOf263(world) {
  const server = serverOf263(world);
  if (world && typeof world.skyRawAt === 'function') return world;
  if (server && server.mobs && typeof server.mobs.skyRawAt === 'function') return server.mobs;
  return null;
}

function skyBrightness263(world, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  if (world && typeof world.getSkyBrightness263 === 'function') return world.getSkyBrightness263(bx, by, bz) | 0;
  const m = lightSourceOf263(world);
  if (m) {
    try {
      const sub = typeof m.skySub === 'function' ? m.skySub() : 0;
      return Math.max(0, m.skyRawAt(bx, by, bz) - sub);
    } catch { /* fall through */ }
  }
  return canSeeSky263(world, bx, by, bz) ? 15 : 0;
}

function blockBrightness263(world, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  if (world && typeof world.getBlockBrightness263 === 'function') return world.getBlockBrightness263(bx, by, bz) | 0;
  const m = lightSourceOf263(world);
  if (m) {
    try {
      if (typeof m.blockLightAt === 'function') return m.blockLightAt(bx, by, bz) | 0;
      if (typeof m.blockLitAbove === 'function') {
        let best = 0;
        for (let r = 0; r < 15; r++) { if (!m.blockLitAbove(bx, by, bz, r)) break; best = r + 1; }
        return best;
      }
    } catch { /* fall through */ }
  }
  return 0;
}

function rawBrightness263(world, x, y, z, ambient = 0) {
  return Math.max(skyBrightness263(world, x, y, z), blockBrightness263(world, x, y, z), ambient);
}

function canSeeSky263(world, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  if (world && typeof world.canSeeSky263 === 'function') { try { return !!world.canSeeSky263(bx, by, bz); } catch { /* ignore */ } }
  if (world && typeof world.skyOpen === 'function') { try { return !!world.skyOpen(bx, by, bz); } catch { /* ignore */ } }
  const m = lightSourceOf263(world);
  if (m && typeof m.skyOpen === 'function') { try { return !!m.skyOpen(bx, by, bz); } catch { /* ignore */ } }
  const server = serverOf263(world);
  for (let yy = by + 1; yy <= 319; yy++) {
    const b = blockAt263(server || world, bx, yy, bz);
    if (!b.air && b.name && !NON_FULL_NAMES263.test(b.name) && !/leaves$/.test(b.name)) return false;
  }
  return true;
}

function seaLevel263(world) {
  if (world && Number.isFinite(world.seaLevel263)) return world.seaLevel263 | 0;
  if (world && typeof world.getSeaLevel === 'function') { try { return world.getSeaLevel() | 0; } catch { /* ignore */ } }
  if (world && world.s && Number.isFinite(world.s.seaLevel)) return world.s.seaLevel | 0;
  return 63;
}

function canSeeSkyFromBelowWater263(world, x, y, z) {
  const bx = Math.floor(x), by = Math.floor(y), bz = Math.floor(z);
  const sea = seaLevel263(world);
  if (by >= sea) return canSeeSky263(world, bx, by, bz);
  if (!canSeeSky263(world, bx, sea, bz)) return false;
  for (let yy = sea - 1; yy > by; yy--) {
    const b = blockAt263(world, bx, yy, bz);
    if (!b || b.air || b.fluid || isLiquidName263(b.name)) continue;
    if (isFullBlock263(world, b) || /leaves$/.test(b.name || '')) return false;
  }
  return true;
}

function difficulty263(world) {
  const server = serverOf263(world);
  if (world && world.difficulty !== undefined) return world.difficulty | 0;
  if (server && server.difficulty !== undefined) return server.difficulty | 0;
  return 2;
}

function rngOf263(world, opts) {
  if (opts && opts.rng) return opts.rng;
  if (world && world.rnd) return world.rnd;
  const server = serverOf263(world);
  if (server && server.rnd) return server.rnd;
  return {
    nextInt(n) { return Math.floor(Math.random() * Math.max(1, n | 0)); },
    nextFloat() { return Math.random(); },
    nextBoolean() { return Math.random() < 0.5; },
  };
}

function isSignalSourceName263(name) {
  return /(?:^|_)(?:rail|button|pressure_plate|lever|repeater|comparator|torch|redstone_wire|redstone_block|redstone_lamp|redstone_torch|tripwire_hook|daylight_detector|observer|target|sculk_sensor|calibrated_sculk_sensor|lightning_rod|lectern|tripwire)$/.test(name || '')
    || /(?:^|_)(?:redstone_torch|redstone_wire|tripwire|powered_rail|detector_rail|activator_rail|redstone_block|daylight_detector|sculk_sensor|calibrated_sculk_sensor|lightning_rod)$/.test(name || '');
}

function blockDangerous263(world, b, name) {
  if (!b || !b.name) return false;
  if (name === 'fox' && blockHasTag(world, b.name, 'fox_immune_to')) return false;
  if (name === 'polar_bear' && blockHasTag(world, b.name, 'polar_bear_immune_to')) return false;
  if (name === 'stray' && blockHasTag(world, b.name, 'stray_immune_to')) return false;
  if (name === 'snow_golem' && blockHasTag(world, b.name, 'snow_golem_immune_to')) return false;
  if ((name === 'wither' || name === 'wither_skeleton') && (blockHasTag(world, b.name, 'wither_immune_to') || blockHasTag(world, b.name, 'wither_skeleton_immune_to'))) return false;
  const burning = blockHasTag(world, b.name, 'fire') || b.name === 'lava' || b.name === 'magma_block'
    || ((b.name === 'campfire' || b.name === 'soul_campfire') && String(b.props?.lit ?? 'true') !== 'false')
    || b.name === 'lava_cauldron';
  if (burning && !isFireImmune263(name)) return true;
  return b.name === 'wither_rose' || b.name === 'sweet_berry_bush' || b.name === 'cactus' || b.name === 'powder_snow';
}

function blockValidSpawn263(world, b, name) {
  if (!b || b.air || !b.name || b.fluid || isLiquidName263(b.name)) return false;
  const n = b.name;
  if (n === 'bedrock' || n === 'glass' || n === 'stained_glass' || n.endsWith('_stained_glass')
    || n === 'tinted_glass' || n === 'moving_piston' || n === 'barrier' || n === 'chorus_flower'
    || n === 'scaffolding' || /_trapdoor$/.test(n) || n === 'glass_pane' || n.endsWith('_stained_glass_pane')) return false;
  if (n === 'soul_sand' || n === 'carved_pumpkin' || n === 'jack_o_lantern' || n === 'redstone_lamp' || n === 'mud') return true;
  if (n === 'ice' || n === 'frosted_ice') return name === 'polar_bear';
  if (n === 'magma_block') return isFireImmune263(name);
  if (/_leaves$/.test(n)) return name === 'ocelot' || name === 'parrot';
  if (!isFullBlock263(world, b)) return false;
  return lightEmission263(world, b) < 14;
}

function validEmptySpawnBlock263(world, b, name) {
  if (!b || b.air) return true;
  if (isFullBlock263(world, b)) return false;
  if (isSignalSourceName263(b.name)) return false;
  if (b.fluid) return false;
  if (blockHasTag(world, b.name, 'prevent_mob_spawning_inside')) return false;
  if (blockDangerous263(world, b, name)) return false;
  return true;
}

function isValidSpawnPositionOk263(name, world, x, y, z) {
  const placement = spawnPlacementType263(name);
  if (placement === 'NO_RESTRICTIONS') return true;
  const b = blockAt263(world, x, y, z);
  if (placement === 'IN_WATER') {
    if (b.fluid !== 'water') return false;
    const above = blockAt263(world, x, y + 1, z);
    return !isFullBlock263(world, above);
  }
  if (placement === 'IN_LAVA') return b.fluid === 'lava';
  if (placement === 'ON_GROUND') {
    const below = blockAt263(world, x, y - 1, z);
    if (!blockValidSpawn263(world, below, name)) return false;
    if (!validEmptySpawnBlock263(world, b, name)) return false;
    const above = blockAt263(world, x, y + 1, z);
    return validEmptySpawnBlock263(world, above, name);
  }
  if (placement === 'IN_AIR') return b.air;
  if (placement === 'ON_PLANTS') {
    const below = blockAt263(world, x, y - 1, z);
    return blockValidSpawn263(world, below, name) && validEmptySpawnBlock263(world, b, name);
  }
  return true;
}

function checkMobSpawnRules263(world, name, x, y, z) {
  return blockValidSpawn263(world, blockAt263(world, x, y - 1, z), name);
}

function darkEnoughToSpawn263(world, x, y, z, rng) {
  const sky = skyBrightness263(world, x, y, z);
  if (sky > rng.nextInt(32)) return false;
  const blockLimit = 15; // overworld DimensionType.monsterSpawnBlockLightLimit()
  if (blockLimit < 15 && blockBrightness263(world, x, y, z) > blockLimit) return false;
  const server = serverOf263(world);
  const thunder = !!(server && (server.thundering || world.thundering));
  const brightness = rawBrightness263(world, x, y, z, thunder ? 10 : 0);
  return brightness <= rng.nextInt(8); // overworld monster_spawn_light_level uniform 0..7
}

function playerDistanceSq263(world, opts, x, y, z) {
  if (opts && Number.isFinite(opts.distanceSq)) return opts.distanceSq;
  if (opts && Number.isFinite(opts.playerDistanceSq)) return opts.playerDistanceSq;
  const server = serverOf263(world);
  const p = (world && world.pos) || (server && server.pos) || null;
  if (!p) return Infinity;
  const dx = (Math.floor(x) + 0.5) - p.x;
  const dy = y - p.y;
  const dz = (Math.floor(z) + 0.5) - p.z;
  return dx * dx + dy * dy + dz * dz;
}

function checkSpawnRulesPredicate263(name, world, x, y, z, rng, opts = {}) {
  const pred = spawnPredicateName263(name);
  const below = blockAt263(world, x, y - 1, z);
  const at = blockAt263(world, x, y, z);
  const above = blockAt263(world, x, y + 1, z);
  const sea = seaLevel263(world);
  const diff = difficulty263(world);
  const bright8 = () => rawBrightness263(world, x, y, z, 0) > 8;
  const surfaceWater = () => Math.floor(y) >= sea - 13 && Math.floor(y) <= sea
    && blockAt263(world, x, y - 1, z).fluid === 'water'
    && blockAt263(world, x, y + 1, z).name === 'water';
  const mobRules = () => checkMobSpawnRules263(world, name, x, y, z);
  const dark = () => darkEnoughToSpawn263(world, x, y, z, rng);
  const monster = () => dark() && mobRules();
  const anyLight = () => mobRules();
  const surfaceMonster = () => monster() && canSeeSky263(world, x, y, z);
  const belowTag = (tag) => blockHasTag(world, below.name, tag);
  const nearPlayer5 = () => playerDistanceSq263(world, opts, x, y, z) <= 25;
  switch (pred) {
    case null:
      return true;
    case 'Mob.checkMobSpawnRules':
      return mobRules();
    case 'Monster.checkMonsterSpawnRules':
      return monster();
    case 'Monster.checkAnyLightMonsterSpawnRules':
      return anyLight();
    case 'Monster.checkSurfaceMonstersSpawnRules':
      return surfaceMonster();
    case 'PatrollingMonster.checkPatrollingMonsterSpawnRules':
      return blockBrightness263(world, x, y, z) <= 8 && anyLight();
    case 'Animal.checkAnimalSpawnRules':
      return belowTag('animals_spawnable_on') && bright8();
    case 'Armadillo.checkArmadilloSpawnRules':
      return belowTag('armadillo_spawnable_on') && bright8();
    case 'Camel.checkCamelSpawnRules':
      return belowTag('camels_spawnable_on') && bright8();
    case 'Fox.checkFoxSpawnRules':
      return belowTag('foxes_spawnable_on') && bright8();
    case 'Frog.checkFrogSpawnRules':
      return belowTag('frogs_spawnable_on') && bright8();
    case 'Goat.checkGoatSpawnRules':
      return belowTag('goats_spawnable_on') && bright8();
    case 'Parrot.checkParrotSpawnRules':
      return belowTag('parrots_spawnable_on') && bright8();
    case 'Rabbit.checkRabbitSpawnRules':
      return belowTag('rabbits_spawnable_on') && bright8();
    case 'Wolf.checkWolfSpawnRules':
      return belowTag('wolves_spawnable_on') && bright8();
    case 'MushroomCow.checkMushroomSpawnRules':
      return belowTag('mooshrooms_spawnable_on') && bright8();
    case 'PolarBear.checkPolarBearSpawnRules':
      if (opts.polarBearAlternate) return belowTag('polar_bears_spawnable_on_alternate') && bright8();
      return belowTag('animals_spawnable_on') && bright8();
    case 'Turtle.checkTurtleSpawnRules':
      return Math.floor(y) < sea + 4 && belowTag('sand') && bright8();
    case 'Axolotl.checkAxolotlSpawnRules':
      return belowTag('axolotls_spawnable_on');
    case 'GlowSquid.checkGlowSquidSpawnRules':
      return Math.floor(y) <= sea - 33 && rawBrightness263(world, x, y, z, 0) === 0 && at.name === 'water';
    case 'WaterAnimal.checkSurfaceWaterAnimalSpawnRules':
    case 'AgeableWaterCreature.checkSurfaceAgeableWaterCreatureSpawnRules':
      return surfaceWater();
    case 'TropicalFish.checkTropicalFishSpawnRules':
      return blockAt263(world, x, y - 1, z).fluid === 'water' && above.name === 'water'
        && (opts.biomeAllowsTropicalFishAnyHeight || surfaceWater());
    case 'AbstractNautilus.checkNautilusSpawnRules':
      return Math.floor(y) >= sea - 25 && Math.floor(y) <= sea - 5
        && blockAt263(world, x, y - 1, z).fluid === 'water' && above.name === 'water';
    case 'Guardian.checkGuardianSpawnRules': {
      const roll = rng.nextInt(20) === 0;
      return (roll || !canSeeSkyFromBelowWater263(world, x, y, z))
        && diff !== 0 && blockAt263(world, x, y, z).fluid === 'water'
        && blockAt263(world, x, y - 1, z).fluid === 'water';
    }
    case 'Drowned.checkDrownedSpawnRules': {
      if (blockAt263(world, x, y - 1, z).fluid !== 'water') return false;
      const canMonster = diff !== 0 && dark() && blockAt263(world, x, y, z).fluid === 'water';
      if (!canMonster) return false;
      if (opts.moreFrequentDrowned) return rng.nextInt(15) === 0;
      return rng.nextInt(40) === 0 && Math.floor(y) < sea - 5;
    }
    case 'Endermite.checkEndermiteSpawnRules':
    case 'Silverfish.checkSilverfishSpawnRules':
      return anyLight() && !nearPlayer5();
    case 'Ghast.checkGhastSpawnRules':
      return diff !== 0 && rng.nextInt(20) === 0 && mobRules();
    case 'MagmaCube.checkMagmaCubeSpawnRules':
      return diff !== 0;
    case 'Slime.checkSlimeSpawnRules':
      if (diff === 0) return false;
      if (opts.surfaceSlime) {
        if (rng.nextFloat() < (opts.surfaceSlimeChance ?? 0.5)
          && rawBrightness263(world, x, y, z, 0) <= rng.nextInt(8)) return mobRules();
        return false;
      }
      return rng.nextInt(10) === 0 && !!opts.slimeChunk && Math.floor(y) < 40 && mobRules();
    case 'Hoglin.checkHoglinSpawnRules':
    case 'Piglin.checkPiglinSpawnRules':
      return below.name !== 'nether_wart_block';
    case 'ZombifiedPiglin.checkZombifiedPiglinSpawnRules':
      return diff !== 0 && below.name !== 'nether_wart_block';
    case 'Strider.checkStriderSpawnRules': {
      let yy = Math.floor(y);
      while (yy < 320 && blockAt263(world, x, yy, z).fluid === 'lava') yy++;
      return !!blockAt263(world, x, yy, z).air;
    }
    case 'SulfurCube.checkSulfurCubeSpawnRules':
      return true;
    case 'SkeletonHorse.checkSkeletonHorseSpawnRules':
      return belowTag('animals_spawnable_on') && bright8();
    case 'Stray.checkStraySpawnRules': {
      let yy = Math.floor(y);
      while (yy < 320 && blockAt263(world, x, yy, z).name === 'powder_snow') yy++;
      return monster() && canSeeSky263(world, x, yy - 1, z);
    }
    case 'Bat.checkBatSpawnRules': {
      if (Math.floor(y) >= spawnHeightmapY263(world, 'WORLD_SURFACE', x, z)) return false;
      if (rng.nextBoolean()) return false;
      if (rawBrightness263(world, x, y, z, 0) > rng.nextInt(4)) return false;
      return belowTag('bats_spawnable_on') && mobRules();
    }
    case 'Ocelot.checkOcelotSpawnRules':
      return rng.nextInt(3) !== 0;
    default:
      return true;
  }
}

function blockHasCollision263(world, b) {
  return collisionBoxesForBlock263(world, b).length > 0;
}

function spawnDimensions263(name, opts = {}) {
  if (Number.isFinite(opts.width) && Number.isFinite(opts.height)) return [opts.width, opts.height];
  try {
    const st = mobStats263(name);
    if (st && Number.isFinite(st.width) && Number.isFinite(st.height)) return [st.width, st.height];
  } catch { /* fall through */ }
  const dims = MOB_DIMS263[bare(name)];
  if (dims) return dims;
  return [0.6, 1.8];
}

function spawnAabbFree263(world, name, x, y, z, opts = {}) {
  const [w, h] = spawnDimensions263(name, opts);
  const cx = Math.floor(x) + 0.5, cz = Math.floor(z) + 0.5, by = Math.floor(y);
  const half = w / 2;
  const minX = cx - half, maxX = cx + half, minZ = cz - half, maxZ = cz + half;
  const minY = by, maxY = by + h;
  const x0 = Math.floor(minX), x1 = Math.floor(maxX - 1e-7);
  const z0 = Math.floor(minZ), z1 = Math.floor(maxZ - 1e-7);
  const y0 = by, y1 = Math.floor(by + h - 1e-7);
  for (let bx = x0; bx <= x1; bx++) for (let bz = z0; bz <= z1; bz++) for (let yy = y0; yy <= y1; yy++) {
    const b = blockAt263(world, bx, yy, bz);
    const boxes = collisionBoxesForBlock263(world, b);
    for (const box of boxes) {
      if (!Array.isArray(box) || box.length < 6) continue;
      const wx0 = bx + box[0], wy0 = yy + box[1], wz0 = bz + box[2];
      const wx1 = bx + box[3], wy1 = yy + box[4], wz1 = bz + box[5];
      if (wx1 > minX && wx0 < maxX && wy1 > minY && wy0 < maxY && wz1 > minZ && wz0 < maxZ) return false;
    }
  }
  return true;
}

function bboxContainsLiquid263(world, name, x, y, z, opts = {}) {
  const [w, h] = spawnDimensions263(name, opts);
  const cx = Math.floor(x) + 0.5, cz = Math.floor(z) + 0.5, by = Math.floor(y);
  const half = w / 2;
  const x0 = Math.floor(cx - half), x1 = Math.floor(cx + half - 1e-7);
  const z0 = Math.floor(cz - half), z1 = Math.floor(cz + half - 1e-7);
  const y0 = by, y1 = Math.floor(by + h - 1e-7);
  for (let bx = x0; bx <= x1; bx++) for (let bz = z0; bz <= z1; bz++) for (let yy = y0; yy <= y1; yy++) {
    const b = blockAt263(world, bx, yy, bz);
    if (b.fluid) return true;
  }
  return false;
}

const WATER_OBSTRUCTION_EXEMPT263 = new Set([
  'axolotl', 'cod', 'dolphin', 'elder_guardian', 'glow_squid', 'guardian', 'nautilus',
  'pufferfish', 'salmon', 'squid', 'strider', 'tropical_fish', 'tadpole',
]);

function spawnObstructionOk263(name, world, x, y, z, opts = {}) {
  if (!spawnAabbFree263(world, name, x, y, z, opts)) return false;
  if (!WATER_OBSTRUCTION_EXEMPT263.has(name) && bboxContainsLiquid263(world, name, x, y, z, opts)) return false;
  if (name === 'ocelot') {
    if (Math.floor(y) < seaLevel263(world)) return false;
    const below = blockAt263(world, x, y - 1, z);
    if (below.name !== 'grass_block' && !/_leaves$/.test(below.name || '')) return false;
  }
  return true;
}

/**
 * Real SpawnPlacements validity check for one 26.3 mob type at a block pos.
 * Used both by the natural-spawner group placement hook and directly by tests.
 * Order matches NaturalSpawner.isValidSpawnPostitionForType:
 *   1. category not MISC; canSummon; player distance (>24 from player, and
 *      <= despawn distance unless canSpawnFarFromPlayer);
 *   2. SpawnPlacements.isSpawnPositionOk (placement type: block/fluid/ground,
 *      heightmap-backed predicates such as Bat's WORLD_SURFACE check);
 *   3. SpawnPlacements.checkSpawnRules (peaceful gate + real entity predicate:
 *      block tags, raw/block/sky light, randomness, height, biome flags);
 *   4. noCollision(type.getSpawnAABB) and Mob.checkSpawnObstruction.
 * `world` may be a Mobs instance (with .s server) or a server object with
 * getBlock/blockDef/pos; block names 26.3 first, legacy ids as fallback.
 */
export function spawnPlacementValid263(nameOrType, world, x, y, z, opts = {}) {
  const name = typeof nameOrType === 'number' ? (MOB_NAME263_SPAWN[nameOrType] || '') : bare(nameOrType);
  if (!name) return false;
  const category = mobCategory263(name);
  if (category.name === 'misc') return false;
  const rng = rngOf263(world, opts);
  const distSq = playerDistanceSq263(world, opts, x, y, z);
  if (Number.isFinite(distSq) && distSq <= 576) return false; // 24 blocks
  if (Number.isFinite(distSq) && !canSpawnFarFromPlayer263(name)) {
    const despawn = category.despawnDistance;
    if (distSq > despawn * despawn) return false;
  }
  if (!isValidSpawnPositionOk263(name, world, x, y, z)) return false;
  if (isNotInPeaceful263(name) && difficulty263(world) === 0) return false;
  if (!checkSpawnRulesPredicate263(name, world, x, y, z, rng, opts)) return false;
  if (!spawnAabbFree263(world, name, x, y, z, opts)) return false;
  // isValidPositionForMob (after creation): far-away removal and obstruction.
  if (Number.isFinite(distSq)) {
    const despawn = category.despawnDistance;
    const removeFar = !(category.name === 'creature' && !/^(?:axolotl|cod|pufferfish|salmon|tropical_fish|tadpole)$/.test(name));
    if (distSq > despawn * despawn && removeFar) return false;
  }
  return spawnObstructionOk263(name, world, x, y, z, opts);
}

/** Real SpawnPlacements.getHeightmapType(name). */
export { spawnHeightmapType263 as getHeightmapType263 };

/** Real heightmap height (first free Y) for the named 26.3 heightmap type. */
export function spawnHeightmapY263(world, heightmap, x, z, opts = {}) {
  const type = String(heightmap || 'MOTION_BLOCKING_NO_LEAVES').replace(/^minecraft:/, '');
  if (world && typeof world.getHeightmapY263 === 'function') {
    try {
      const h = world.getHeightmapY263(type, Math.floor(x), Math.floor(z));
      if (Number.isFinite(h)) return h | 0;
    } catch { /* fall through */ }
  }
  const maxY = Number.isFinite(opts.maxY) ? opts.maxY : 319;
  const minY = Number.isFinite(opts.minY) ? opts.minY : -64;
  for (let y = maxY; y >= minY; y--) {
    const b = blockAt263(world, x, y, z);
    if (!b || b.air) continue;
    if (type === 'OCEAN_FLOOR' || type === 'OCEAN_FLOOR_WG') {
      if (b.name === 'water' || b.name === 'lava' || b.fluid) continue;
      return y + 1;
    }
    if (type === 'WORLD_SURFACE' || type === 'WORLD_SURFACE_WG') return y + 1;
    if (type === 'MOTION_BLOCKING' || type === 'MOTION_BLOCKING_NO_LEAVES' || type === 'MOTION_BLOCKING_WG') {
      if (b.fluid) return y + 1;
      if (type !== 'MOTION_BLOCKING' && /_leaves$/.test(b.name || '')) continue;
      if (!NON_FULL_NAMES263.test(b.name || '')) return y + 1;
    }
  }
  return minY;
}

export default {
  repoMobTypeForName263,
  structureSpawnOverrides263,
  structureSpawnOverrideList263,
  pointInBox263,
  structureSpawnOverrideAt263,
  naturalSpawnGroupPlacement263,
  spawnListWithOverride263,
  collectStartsNear263,
  mobSpawnOverrideFor263,
  mobSpawnOverridesAt263,
  spawnPlacementType263,
  spawnHeightmapType263,
  spawnPredicateName263,
  maxSpawnClusterFor263,
  spawnIsMaxGroupSizeReached263,
  mobCategoryFor263,
  spawnPlacementValid263,
  spawnHeightmapY263,
  blockCollisionBoxesAtRest263,
};
