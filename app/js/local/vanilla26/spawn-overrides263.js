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
export function naturalSpawnGroupPlacement263(params) {
  const p = params || {};
  const rng = p.rng;
  const spawns = Array.isArray(p.spawns) ? p.spawns : [];
  const onSpawn = typeof p.onSpawn === 'function' ? p.onSpawn : () => true;
  const validSpawn = typeof p.validSpawn === 'function' ? p.validSpawn : () => true;
  const pick = typeof p.pick === 'function' ? p.pick : (r) => weightedPick263(spawns, r);
  const cap = p.cap === undefined ? Infinity : Math.max(0, p.cap | 0);
  const maxClusterSize = p.maxClusterSize === undefined ? 4 : Math.max(1, p.maxClusterSize | 0);
  const maxGroupSize = p.maxGroupSize === undefined ? Infinity : p.maxGroupSize;
  let clusterSize = 0;
  if (!rng || !spawns.length || cap <= 0) return 0;
  for (let groupCount = 0; groupCount < 3; groupCount++) {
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
        current = pick(rng);
        if (!current) break;
        const lo = Math.max(0, current.minCount | 0);
        const hi = Math.max(lo, current.maxCount | 0);
        max = lo === hi ? lo : lo + rng.nextInt(hi - lo + 1);
        if (max <= 0) break;
      }
      if (!onSpawn(current.type, x, p.startY | 0, z, current)) continue;
      clusterSize++;
      groupSize++;
      if (clusterSize >= cap || clusterSize >= maxClusterSize) return clusterSize;
      if (groupSize >= maxGroupSize) break;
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
};
