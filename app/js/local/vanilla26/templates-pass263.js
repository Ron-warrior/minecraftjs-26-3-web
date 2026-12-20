// templates-pass263.js — paints real 26.3 NBT structure templates into a
// decorated chunk. Structure starts come from the real structure JSON data:
// jigsaw structures use jigsaw263.generateJigsawStart (vanilla
// JigsawStructure.findGenerationPoint + JigsawPlacement.addPieces), and the
// non-jigsaw template families use template-structures263's vanilla layout
// ports. Each assembled start is cached so a multi-chunk structure is built
// once and painted per chunk with a clip rectangle.
//
// Painting uses template263 placeTemplate/processTemplate (air is placed,
// processors run in vanilla order, gravity on terrain_matching, block
// entities and entities are emitted). Pieces with no processors and a rigid
// projection paint their block states through the Rust template painter
// (templates-wasm263.js); every JS-painted piece is recorded in the fallback
// flag and stats. Block entities, chests, spawners and entities are collected
// per chunk and returned on the chunk result as structureBlockEntities,
// structureChests, structureSpawners and structureEntities.

import {
  SETS, S2_OWNED_SETS, StructureRandom, refreshSets263, setBiomeTags263, structureDefBiomes263,
  dimensionAllowsStructure263, biomeAllowedForStructure263, structureTag,
} from './structures263.js';
import {
  hasTemplatePack, tryLoadDefaultPackNode, getTemplate, getTemplateRaw, getStructureDef,
  getProcessorList, transformedSize, resolveId, placeTemplate, processTemplate, mthGetSeed,
} from './template263.js';
import {
  generateJigsawStart, paintPiece, startRecordFromPieces, pieceComponents,
} from './jigsaw263.js';
import {
  TEMPLATE_PIECE_TYPES, isTemplatePieceType, assembleTemplateStructure,
  collectPieceMarkers,
} from './template-structures263.js';
import {
  JavaRandom, blockForState, defaultState263, isAir263, valueOfState263, stateWith263,
} from '../../modules/shared.js';
import {
  templatePaintReady, rustTemplatePaint, templatePaintStats, resetTemplatePaintStats,
  loadTemplatePaintPack,
} from './templates-wasm263.js';
import { applyTerrainFit263 } from './terrain-fit263.js';

const NS = 'minecraft:';
const MAX_CACHE = 48;
const S26_RADIUS = 9;

const bare = (id) => resolveId(String(id ?? ''));

export function isTemplateHandledId(id) {
  const s = bare(id);
  if (isTemplatePieceType(s)) return true;
  if (s === 'trial_chambers' || s === 'pillager_outpost') return true;
  if (s.startsWith('village_') || s.startsWith('abandoned_camp_')) return true;
  return s === 'ancient_city' || s === 'trail_ruins' || s === 'bastion_remnant';
}

// Every structures26 id whose geometry is template-backed.
export const TEMPLATE_S26_IDS = new Set();
for (const set of SETS) {
  for (const entry of set.entries) {
    if (isTemplateHandledId(entry.structure)) TEMPLATE_S26_IDS.add(entry.structure);
  }
}
for (const extra of TEMPLATE_PIECE_TYPES) {
  if (!TEMPLATE_S26_IDS.has(extra)) TEMPLATE_S26_IDS.add(extra);
}

// structures2 dimension sets (real 26.3 structure_set JSONs, refreshed from
// the template pack). Nether and End template families stay in their dims.
export const S2_DIM_SETS = {
  0: [
    { name: 'ancient_cities', spacing: 24, separation: 8, salt: 20083232, triangular: false, radius: 9, ids: ['minecraft:ancient_city'] },
    { name: 'trail_ruins', spacing: 34, separation: 8, salt: 83469867, triangular: false, radius: 7, ids: ['minecraft:trail_ruins'] },
    { name: 'woodland_mansions', spacing: 80, separation: 20, salt: 10387319, triangular: true, radius: 8, ids: ['minecraft:mansion'] },
  ],
  1: [
    { name: 'nether_complexes', spacing: 27, separation: 4, salt: 30084232, triangular: false, radius: 6, ids: ['minecraft:fortress', 'minecraft:bastion_remnant'] },
    { name: 'nether_fossils', spacing: 2, separation: 1, salt: 14357921, triangular: false, radius: 2, ids: ['minecraft:nether_fossil'] },
  ],
  2: [
    { name: 'end_cities', spacing: 20, separation: 11, salt: 10387313, triangular: true, radius: 8, ids: ['minecraft:end_city'] },
  ],
};

function refreshS2Sets(dim) {
  refreshSets263();
  const base = S2_DIM_SETS[dim] || S2_DIM_SETS[0];
  const out = [];
  for (const def of base) {
    const s = SETS.find((x) => x.name === def.name);
    if (!s) continue;
    out.push({
      name: def.name, spacing: s.spacing, separation: s.separation, salt: s.salt,
      triangular: s.spread === 'triangular', radius: def.radius,
      ids: s.entries.map((e) => e.structure),
    });
  }
  return out;
}

function floorDiv(a, b) { return Math.floor(a / b); }

// Chunk radius a start can paint into around its start chunk.
function radiusForSid(id) {
  const s = bare(id);
  if (s === 'trial_chambers' || s === 'ancient_city') return 9;
  if (s === 'bastion_remnant') return 6;
  if (s === 'trail_ruins' || s === 'pillager_outpost' || s.startsWith('village_') || s.startsWith('abandoned_camp_')) return 6;
  if (s === 'end_city' || s === 'mansion') return 8;
  if (s === 'nether_fossil') return 2;
  return 4;
}

/** Potential chunks of `set` inside cx±R, cz±R. */
export function potentialChunksNear(set, seedBig, cx, cz, R) {
  const out = [];
  const rx0 = floorDiv(cx - R, set.spacing), rx1 = floorDiv(cx + R, set.spacing);
  const rz0 = floorDiv(cz - R, set.spacing), rz1 = floorDiv(cz + R, set.spacing);
  for (let rz = rz0; rz <= rz1; rz++) {
    for (let rx = rx0; rx <= rx1; rx++) {
      const rxS = rx * set.spacing, rzS = rz * set.spacing;
      const r = new JavaRandom(0);
      r.setSeed(BigInt(rx) * 341873128712n + BigInt(rz) * 132897987541n + seedBig + BigInt(set.salt));
      const range = set.spacing - set.separation;
      const ox = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
      const oz = set.triangular ? (r.nextInt(range) + r.nextInt(range)) >> 1 : r.nextInt(range);
      const px = rxS + ox, pz = rzS + oz;
      if (px >= cx - R && px <= cx + R && pz >= cz - R && pz <= cz + R) out.push([px, pz]);
    }
  }
  return out;
}

/** WorldgenRandom over setLargeFeatureSeed(seed, cx, cz) (vanilla order). */
function makeVanillaRng(cx, cz, seedBig) {
  const r = new StructureRandom(0);
  r.setLargeFeatureSeed(BigInt.asIntN(64, seedBig), cx, cz);
  return {
    nextInt(n) { return r.nextInt(n); },
    nextFloat() { return r.nextFloat(); },
    nextDouble() { return r.nextDouble(); },
    nextBoolean() { return r.nextBoolean(); },
    nextLong() { return r.nextLong ? r.nextLong() : BigInt(r.nextInt() << 32) ^ BigInt(r.nextInt() >>> 0); },
  };
}

function bbIntersectsClip(bb, clip, margin = 0) {
  return bb[0] - margin <= clip[3] && bb[3] + margin >= clip[0]
    && bb[1] - margin <= clip[4] && bb[4] + margin >= clip[1]
    && bb[2] - margin <= clip[5] && bb[5] + margin >= clip[2];
}

function insideClip(clip, x, y, z) {
  return x >= clip[0] && x <= clip[3] && y >= clip[1] && y <= clip[4] && z >= clip[2] && z <= clip[5];
}

function isAirWaterLava(state) {
  if (!state || isAir263(state)) return true;
  const b = blockForState(state);
  if (!b) return true;
  return b.name === 'water' || b.name === 'lava' || b.name === 'cave_air' || b.name === 'void_air';
}

function blockNameOfState(state) {
  const b = blockForState(state);
  return b ? bare(b.name) : '';
}

// ---- plain NBT / record helpers ------------------------------------------

/** Convert NBT values (BigInt, typed arrays) into structured-clone-safe data. */
export function toPlainNbt(v, depth = 0) {
  if (v === null || v === undefined) return v;
  if (typeof v === 'bigint') {
    return (v >= -9007199254740991n && v <= 9007199254740991n) ? Number(v) : v.toString();
  }
  if (typeof v !== 'object') return v;
  if (depth > 32) return null;
  if (ArrayBuffer.isView(v)) return Array.from(v, (x) => toPlainNbt(x, depth + 1));
  if (Array.isArray(v)) return v.map((x) => toPlainNbt(x, depth + 1));
  const out = {};
  for (const k of Object.keys(v)) {
    const x = v[k];
    if (x === undefined) continue;
    out[k] = toPlainNbt(x, depth + 1);
  }
  return out;
}

function seedPair(seed, fallbackBig) {
  let b;
  if (typeof seed === 'bigint') b = BigInt.asUintN(64, seed);
  else if (typeof seed === 'number' && Number.isFinite(seed)) b = BigInt.asUintN(64, BigInt(Math.trunc(seed)));
  else if (typeof seed === 'string' && /^-?\d+$/.test(seed)) b = BigInt.asUintN(64, BigInt(seed));
  else if (Array.isArray(seed) && seed.length >= 2) return [seed[0] | 0, seed[1] | 0];
  else b = BigInt.asUintN(64, fallbackBig ?? 0n);
  return [
    Number(BigInt.asIntN(32, b & 0xffffffffn)) | 0,
    Number(BigInt.asIntN(32, (b >> 32n) & 0xffffffffn)) | 0,
  ];
}

const CONTAINER_BLOCKS = new Set([
  'chest', 'trapped_chest', 'barrel', 'dispenser', 'dropper', 'hopper',
  'furnace', 'smoker', 'blast_furnace', 'brewing_stand', 'crafter',
  'copper_chest', 'exposed_copper_chest', 'weathered_copper_chest', 'oxidized_copper_chest',
  'waxed_copper_chest', 'waxed_exposed_copper_chest', 'waxed_weathered_copper_chest',
  'waxed_oxidized_copper_chest',
  // Single-slot loot containers (real 26.3 pots/* tables, e.g. trial chambers).
  'decorated_pot',
]);

const SPAWNER_BLOCKS = new Set(['spawner', 'mob_spawner']);

function lootTableFromNbt(nbt) {
  if (!nbt || typeof nbt !== 'object') return null;
  const lt = nbt.LootTable ?? nbt.loot_table ?? (nbt.config && nbt.config.loot_table) ?? null;
  return typeof lt === 'string' && lt.length ? bare(lt) : null;
}

function entityFromSpawnerNbt(nbt) {
  if (!nbt || typeof nbt !== 'object') return null;
  const sd = nbt.SpawnData;
  let id = sd && sd.entity && sd.entity.id;
  if (!id && Array.isArray(nbt.SpawnPotentials) && nbt.SpawnPotentials.length) {
    const p0 = nbt.SpawnPotentials[0];
    id = p0 && p0.data && p0.data.entity && p0.data.entity.id;
  }
  return typeof id === 'string' && id.length ? (id.startsWith(NS) ? id : NS + id) : null;
}

// trial_spawner normal_config like "minecraft:trial_chamber/ranged/skeleton/normal"
// names its entity in the second-to-last path segment.
function entityFromTrialSpawnerNbt(nbt) {
  if (!nbt || typeof nbt !== 'object') return null;
  const cfg = nbt.normal_config ?? nbt.ominous_config ?? null;
  if (typeof cfg === 'string' && cfg.length) {
    const parts = bare(cfg).split('/').filter(Boolean);
    if (parts.length >= 2) {
      const token = parts[parts.length - 2];
      if (token && token !== 'trial_chamber') return NS + token;
    }
  }
  return null;
}

function makeBucket(cx, cz) {
  return {
    cx, cz,
    structureBlockEntities: [],
    structureChests: [],
    structureSpawners: [],
    structureEntities: [],
    templateInfo: { rustBlocks: 0, jsBlocks: 0, jsFallbacks: 0, fallbackTemplates: [] },
    _beIndex: new Map(),
    _seen: new Set(),
  };
}

function addBlockEntityRecord(bucket, x, y, z, block, nbt) {
  const plain = toPlainNbt(nbt);
  const key = `be|${x},${y},${z}`;
  const existingIdx = bucket._beIndex.get(key);
  const rec = { x, y, z, block: bare(block), nbt: plain };
  if (existingIdx !== undefined) {
    bucket.structureBlockEntities[existingIdx] = rec;
    return rec;
  }
  bucket._beIndex.set(key, bucket.structureBlockEntities.length);
  bucket.structureBlockEntities.push(rec);
  return rec;
}

function addChestRecord(bucket, x, y, z, block, lootTable, nbtSeed, fallbackSeed) {
  const table = bare(lootTable);
  const blk = bare(block);
  const [seedLo, seedHi] = seedPair(nbtSeed, fallbackSeed);
  const key = `ch|${x},${y},${z}`;
  // structureBlockEntities: keep the container NBT, adding the loot table.
  const plain = toPlainNbt({ ...(bucket.structureBlockEntities[bucket._beIndex.get(`be|${x},${y},${z}`)]?.nbt || {}), id: NS + blk, LootTable: NS + table, LootTableSeed: nbtSeed ?? fallbackSeed });
  addBlockEntityRecord(bucket, x, y, z, blk, plain);
  if (bucket._seen.has(key)) return;
  bucket._seen.add(key);
  bucket.structureChests.push({ x, y, z, block: blk, lootTable: table, seedLo, seedHi });
}

function addSpawnerRecord(bucket, x, y, z, block, entity, nbt) {
  const plain = toPlainNbt(nbt);
  const key = `sp|${x},${y},${z}`;
  if (bucket._seen.has(key)) return;
  bucket._seen.add(key);
  const blk = bare(block);
  const ent = entity ? (String(entity).startsWith(NS) ? String(entity) : NS + String(entity)) : null;
  bucket.structureSpawners.push({ x, y, z, block: blk, entity: ent, nbt: plain });
  addBlockEntityRecord(bucket, x, y, z, blk, plain);
}

function addEntityRecord(bucket, x, y, z, nbt) {
  const plain = toPlainNbt(nbt);
  const entId = plain && typeof plain.id === 'string' ? plain.id : '';
  const key = `en|${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}|${entId}`;
  if (bucket._seen.has(key)) return;
  bucket._seen.add(key);
  bucket.structureEntities.push({ x, y, z, nbt: plain });
}

function handleBlockEntityEmit(bucket, world, x, y, z, nbt, info, fallbackSeed) {
  if (!nbt || typeof nbt !== 'object') return;
  const state = world.stateAt(x, y, z);
  const block = bare((info && info.name) || blockNameOfState(state) || (nbt.id ? bare(nbt.id) : ''));
  addBlockEntityRecord(bucket, x, y, z, block, nbt);
  const table = lootTableFromNbt(nbt);
  if (table && CONTAINER_BLOCKS.has(block)) {
    addChestRecord(bucket, x, y, z, block, table, nbt.LootTableSeed, fallbackSeed);
  }
  if (SPAWNER_BLOCKS.has(block) || block === 'mob_spawner') {
    addSpawnerRecord(bucket, x, y, z, 'spawner', entityFromSpawnerNbt(nbt), nbt);
  } else if (block === 'trial_spawner') {
    addSpawnerRecord(bucket, x, y, z, 'trial_spawner', entityFromTrialSpawnerNbt(nbt), nbt);
  } else if (block === 'vault') {
    addSpawnerRecord(bucket, x, y, z, 'vault', null, nbt);
  }
}

function templateExists263(id) {
  if (!id) return false;
  try { getTemplateRaw(id); return true; } catch { return false; }
}

function templatePaletteCount(id) {
  try {
    const t = getTemplate(id);
    return Array.isArray(t.palettes) && t.palettes.length ? t.palettes.length : 1;
  } catch { return 1; }
}

/** True when a processor spec only repeats the default structure_block ignore. */
function processorsAreDefaultOnly(spec) {
  if (spec === null || spec === undefined) return true;
  let list = spec;
  if (typeof spec === 'string') {
    const b = bare(spec);
    if (!b || b === 'empty') return true;
    try {
      const j = getProcessorList(b);
      list = j && j.processors ? j.processors : null;
    } catch { list = null; }
    if (!list) return false;
  } else if (!Array.isArray(spec)) {
    if (spec && Array.isArray(spec.processors)) list = spec.processors;
    else if (spec && (spec.processor_type || spec.type)) list = [spec];
    else return false;
  }
  if (!list.length) return true;
  for (const p of list) {
    const type = bare(p.processor_type ?? p.type ?? '');
    if (type !== 'block_ignore') return false;
    const blocks = (p.blocks || []).map(bare);
    if (!blocks.length) continue;
    for (const b of blocks) if (b !== 'structure_block') return false;
  }
  return true;
}

function templateHasRecords(id) {
  try {
    const t = getTemplate(id);
    if (Array.isArray(t.entities) && t.entities.length) return true;
    for (const b of t.blocks || []) if (b.nbt != null) return true;
  } catch { /* missing */ }
  return false;
}

// ---- terrain adaptation ---------------------------------------------------

function solidAt(world, x, y, z) {
  const s = world.stateAt(x, y, z);
  if (!s || isAir263(s)) return false;
  const b = blockForState(s);
  return !!b && b.name !== 'water' && b.name !== 'lava' && b.name !== 'cave_air' && b.name !== 'void_air';
}

function groundState(dim, depth, top) {
  if (dim === 1) return defaultState263('netherrack');
  if (dim === 2) return defaultState263('end_stone');
  if (depth >= 3) return defaultState263('stone');
  return defaultState263(top ? 'grass_block' : 'dirt');
}

function topBelow(world, x, z, yStart, yMin) {
  let y = yStart;
  while (y >= yMin) {
    if (solidAt(world, x, y, z)) return y;
    y--;
  }
  return yMin - 1;
}
function topInColumn(world, x, z, yStart, yMin) {
  let y = yStart;
  while (y >= yMin) {
    if (solidAt(world, x, y, z)) return y;
    y--;
  }
  return yMin;
}

/**
 * Terrain adaptation for one structure's pieces inside `clip`.
 * Handles beard_thin, beard_box, bury and encapsulate without ever replacing
 * a non-air template block or a template air cell inside a piece box.
 */
function applyAdaptationFallback(world, pieces, clip, adaptation, opts = {}) {
  const { dim = 0, minY = clip[1] } = opts;
  if (!adaptation || adaptation === 'none') return;
  const pieceBoxes = pieces.map((p) => p && p.boundingBox).filter(Boolean);
  const inAnyPiece = (x, y, z) => {
    for (const b of pieceBoxes) {
      if (x >= b[0] && x <= b[3] && y >= b[1] && y <= b[4] && z >= b[2] && z <= b[5]) return true;
    }
    return false;
  };
  const footprintFill = (b, matTop) => {
    const x0 = Math.max(b[0], clip[0]), x1 = Math.min(b[3], clip[3]);
    const z0 = Math.max(b[2], clip[2]), z1 = Math.min(b[5], clip[5]);
    if (x0 > x1 || z0 > z1) return;
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const base = b[1];
        if (base - 1 < clip[1]) continue;
        let top = base - 1;
        while (top >= clip[1] && !solidAt(world, x, top, z)) top--;
        if (top >= base - 1) continue;
        for (let y = top + 1; y <= base - 1; y++) {
          const depth = base - 1 - y;
          const st = groundState(dim, depth, y === base - 1 && matTop);
          if (isAirWaterLava(world.stateAt(x, y, z))) world.setState(x, y, z, st);
        }
      }
    }
  };

  if (adaptation === 'encapsulate') {
    // Shell around every piece box plus fill under the footprint.
    const mat = dim === 1 ? defaultState263('netherrack') : defaultState263('tuff');
    const near = [];
    for (const b of pieceBoxes) {
      if (!bbIntersectsClip(b, clip, 1)) continue;
      near.push(b);
      footprintFill(b, false);
    }
    const visit = (x, y, z) => {
      if (!insideClip(clip, x, y, z)) return;
      if (inAnyPiece(x, y, z)) return;
      if (isAirWaterLava(world.stateAt(x, y, z))) world.setState(x, y, z, mat);
    };
    for (const b of near) {
      const x0 = b[0] - 1, x1 = b[3] + 1, y0 = b[1] - 1, y1 = b[4] + 1, z0 = b[2] - 1, z1 = b[5] + 1;
      for (let x = x0; x <= x1; x++) {
        for (let z = z0; z <= z1; z++) { visit(x, y0, z); visit(x, y1, z); }
      }
      for (let x = x0; x <= x1; x++) {
        for (let y = y0; y <= y1; y++) { visit(x, y, z0); visit(x, y, z1); }
      }
      for (let y = y0; y <= y1; y++) {
        for (let z = z0; z <= z1; z++) { visit(x0, y, z); visit(x1, y, z); }
      }
    }
    return;
  }

  if (adaptation === 'bury') {
    for (const b of pieceBoxes) {
      if (!bbIntersectsClip(b, clip, 2)) continue;
      footprintFill(b, false);
      const x0 = Math.max(b[0], clip[0]), x1 = Math.min(b[3], clip[3]);
      const z0 = Math.max(b[2], clip[2]), z1 = Math.min(b[5], clip[5]);
      if (x0 > x1 || z0 > z1) continue;
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          // Natural terrain height sampled just outside the piece footprint.
          let ref = b[4] + 2;
          for (const [dx, dz] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
            const rt = topInColumn(world, x + dx, z + dz, clip[4], clip[1] + 1);
            if (rt > ref) ref = rt;
          }
          const cap = Math.min(ref + 1, clip[4]);
          for (let y = b[4] + 1; y <= cap; y++) {
            if (inAnyPiece(x, y, z)) continue;
            if (isAirWaterLava(world.stateAt(x, y, z))) {
              world.setState(x, y, z, groundState(dim, 3, y === cap));
            }
          }
        }
      }
    }
    return;
  }

  // beard_thin / beard_box: fill below every rigid piece, and soften the
  // terrain ring up to 12 blocks out toward the piece ground level.
  const matTop = adaptation !== 'beard_box';
  for (const b of pieceBoxes) {
    if (!bbIntersectsClip(b, clip, 12)) continue;
    footprintFill(b, matTop);
    const groundY = b[1] - 1;
    const R = 12;
    const x0 = Math.max(b[0] - R, clip[0]), x1 = Math.min(b[3] + R, clip[3]);
    const z0 = Math.max(b[2] - R, clip[2]), z1 = Math.min(b[5] + R, clip[5]);
    for (let z = z0; z <= z1; z++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x < b[0] ? b[0] - x : (x > b[3] ? x - b[3] : 0);
        const dz = z < b[2] ? b[2] - z : (z > b[5] ? z - b[5] : 0);
        const d = Math.max(dx, dz);
        if (d === 0 || d > R) continue;
        const curTop = topInColumn(world, x, z, clip[4], clip[1]);
        if (curTop >= groundY) continue; // never cut into high terrain
        const w = 1 - d / (R + 1);
        const target = Math.round(curTop + (groundY - curTop) * w);
        if (target <= curTop) continue;
        for (let y = curTop + 1; y <= target; y++) {
          if (inAnyPiece(x, y, z)) continue;
          if (isAirWaterLava(world.stateAt(x, y, z))) {
            world.setState(x, y, z, groundState(dim, adaptation === 'beard_box' ? 3 : (target - y >= 3 ? 3 : 1), y === target && matTop));
          }
        }
      }
    }
  }
}

// ---- painting -------------------------------------------------------------

function writeWaterlogged(world, x, y, z, state) {
  const b = blockForState(state);
  if (!b) return state;
  let wl = false;
  for (const p of (b.states || [])) if (p.name === 'waterlogged') { wl = true; break; }
  if (!wl) return state;
  let cur;
  try { cur = world.stateAt(x, y, z); } catch { return state; }
  if (!cur) return state;
  const cb = blockForState(cur);
  if (!cb || (cb.name !== 'water' && cb.name !== 'lava')) return state;
  const lvl = valueOfState263(cur, 'level');
  if (lvl !== undefined && String(lvl) !== '0') return state;
  try { return stateWith263(b.name, { waterlogged: true }); } catch { return state; }
}

function pieceRandomSeed(piece, ci, worldSeedNum) {
  const base = piece.position || { x: 0, y: 0, z: 0 };
  const comps = pieceComponents(piece);
  const off = (comps[ci] && comps[ci].offset) || [0, 0, 0];
  const rot = ((piece.rotation | 0) % 4 + 4) % 4;
  const v = mthGetSeed(
    (base.x | 0) + (off[0] | 0),
    (base.y | 0) + (off[1] | 0) + ci,
    (base.z | 0) + (off[2] | 0) + rot + (worldSeedNum | 0),
  );
  return typeof v === 'bigint' ? v : BigInt(v);
}

// Structures whose vanilla generation point uses the OCEAN_FLOOR_WG heightmap
// (first free cell above the sea floor, water ignored).
const OCEAN_FLOOR_FAMILIES = new Set(['shipwreck', 'ocean_ruin_cold', 'ocean_ruin_warm', 'ruined_portal_ocean']);

function familyHeightFn(sid, surfaceHeightAt) {
  if (OCEAN_FLOOR_FAMILIES.has(bare(sid))) return (x, z) => surfaceHeightAt(x, z, 'ocean');
  return (x, z) => surfaceHeightAt(x, z);
}

function encapsulateBoxes(pieces) {
  let bb = null;
  for (const p of pieces || []) {
    const b = p && p.boundingBox;
    if (!b) continue;
    if (!bb) { bb = [b[0], b[1], b[2], b[3], b[4], b[5]]; continue; }
    bb[0] = Math.min(bb[0], b[0]); bb[1] = Math.min(bb[1], b[1]); bb[2] = Math.min(bb[2], b[2]);
    bb[3] = Math.max(bb[3], b[3]); bb[4] = Math.max(bb[4], b[4]); bb[5] = Math.max(bb[5], b[5]);
  }
  return bb;
}

function componentSpec(c, piece) {
  return c.processors !== undefined ? c.processors : piece.processors;
}

/** Paint one template piece into the world for chunk clip; collect records. */
function paintOnePiece(piece, world, clip, firstFree, bucket, stats, dim, worldSeedNum) {
  if (!piece || !piece.templateId) return 0;
  const comps = pieceComponents(piece);
  if (!comps.length) return 0;
  const mirror = normalizeMirror263(piece.mirror);
  const rotation = ((piece.rotation | 0) % 4 + 4) % 4;
  const heightFn = (x, z, type) => firstFree(x, z, type || 'WORLD_SURFACE_WG');
  const legacyByComp = comps.map((c) => c && c.elementType === 'legacy_single_pool_element');
  const pieceLiquid = piece.liquidSettings || 'APPLY_WATERLOGGING';
  const base = piece.position || { x: 0, y: 0, z: 0 };

  // Rust painter eligibility: no element processors (default structure_block
  // ignore is added by template263 itself), rigid projection, real template.
  let canRust = templatePaintReady();
  if (canRust) {
    for (let ci = 0; ci < comps.length; ci++) {
      const c = comps[ci];
      if (!c || !c.templateId) { canRust = false; break; }
      if (c.elementType === 'feature_pool_element' || c.feature) { canRust = false; break; }
      if ((c.projection || piece.projection) === 'terrain_matching') { canRust = false; break; }
      if (!processorsAreDefaultOnly(componentSpec(c, piece))) { canRust = false; break; }
      if (!templateExists263(c.templateId)) { canRust = false; break; }
    }
  }

  const attemptedRust = canRust;
  if (canRust) {
    const writes = [];
    let failed = false;
    for (let ci = 0; ci < comps.length; ci++) {
      const c = comps[ci];
      const off = c.offset || [0, 0, 0];
      const origin = { x: (base.x | 0) + (off[0] | 0), y: (base.y | 0) + (off[1] | 0), z: (base.z | 0) + (off[2] | 0) };
      const seed = pieceRandomSeed(piece, ci, worldSeedNum);
      const palN = templatePaletteCount(c.templateId);
      const palette = palN > 1 ? (new JavaRandom(seed).nextInt(palN) >>> 0) : 0;
      const res = rustTemplatePaint(c.templateId, { origin, rotation, mirror, clip, palette });
      if (!res || res.fallback) { failed = true; break; }
      const legacy = legacyByComp[ci];
      for (const blk of res.blocks) {
        const st = blk.state | 0;
        if (!insideClip(clip, blk.x, blk.y, blk.z)) continue;
        if (legacy && blockNameOfState(st) === 'air') continue;
        const out = pieceLiquid !== 'IGNORE_WATERLOGGING'
          ? writeWaterlogged(world, blk.x, blk.y, blk.z, st) : st;
        writes.push([blk.x, blk.y, blk.z, out]);
      }
      // Block entities / entities (and their LootTableSeed) are always
      // collected through template263's JS path with the same piece RNG.
      let hasRec = false;
      if (templateExists263(c.templateId)) {
        try { hasRec = templateHasRecords(c.templateId); } catch { hasRec = false; }
      }
      if (hasRec) {
        const rng = new JavaRandom(seed);
        try {
          processTemplate(c.templateId, {
            origin, rotation, mirror, processors: componentSpec(c, piece), projection: 'rigid',
            random: rng, rng, clip,
            onBlockEntity: (x, y, z, nbt, info) => handleBlockEntityEmit(bucket, world, x, y, z, nbt, info, seed),
            onEntity: (x, y, z, nbt) => addEntityRecord(bucket, x, y, z, nbt),
          });
        } catch { /* keep the Rust block paint */ }
      }
    }
    if (!failed) {
      let n = 0;
      for (const w of writes) { world.setState(w[0], w[1], w[2], w[3]); n++; }
      bucket.templateInfo.rustBlocks += n;
      stats.rustBlocks += n;
      stats.rustPainted += 1;
      return n;
    }
    // Fall through to the JS path for the whole piece. Nothing from the Rust
    // arrays was written yet, so the JS paint is the only writer.
  }

  // JS path: template263 placeTemplate through jigsaw263 paintPiece (handles
  // list components, processors, gravity, legacy air ignore, air placement).
  let count = 0;
  try {
    count = paintPiece(piece, {
      world, clip, heightAt: heightFn, mirror, seed: worldSeedNum,
      onBlockEntity: (x, y, z, nbt, info) => handleBlockEntityEmit(bucket, world, x, y, z, nbt, info, 0n),
      onEntity: (x, y, z, nbt) => addEntityRecord(bucket, x, y, z, nbt),
    });
  } catch (e) {
    count = 0; // a missing template is vanilla's empty template
  }
  bucket.templateInfo.jsBlocks += count;
  stats.jsBlocks += count;
  stats.jsPainted += 1;
  stats.jsFallback += 1;
  const tid = bare(piece.templateId);
  stats.fallbackTemplates.add(tid);
  if (attemptedRust) stats.missedTemplates.add(tid);
  bucket.templateInfo.jsFallbacks += 1;
  if (!bucket.templateInfo.fallbackTemplates.includes(tid)) bucket.templateInfo.fallbackTemplates.push(tid);
  return count;
}

function normalizeMirror263(m) {
  if (m === true) return 'LEFT_RIGHT';
  if (!m) return false;
  return m;
}

function chestState(block, facing) {
  const name = bare(block || 'chest');
  try {
    const props = { facing: facing || 'north' };
    if (name.endsWith('_chest') || name === 'chest' || name === 'trapped_chest') props.type = 'single';
    return stateWith263(name, props);
  } catch {
    try { return defaultState263(name); } catch { return defaultState263('chest'); }
  }
}

/** Apply the non-jigsaw data markers (chests, mobs, item frames, ...) of a piece list. */
function applyMarkers(pieces, world, clip, bucket, stats, worldSeedNum) {
  let markers;
  try { markers = collectPieceMarkers(pieces); } catch { markers = []; }
  for (const m of markers) {
    if (!m) continue;
    const t = m.target || { x: m.x, y: m.y, z: m.z };
    const tx = t.x | 0, ty = t.y | 0, tz = t.z | 0;
    if (!insideClip(clip, tx, ty, tz)) continue;
    const mk = `mk|${m.kind || m.marker}|${tx},${ty},${tz}`;
    if (bucket._seen.has(mk)) continue;
    bucket._seen.add(mk);
    const rng = new JavaRandom(mthGetSeed(tx + worldSeedNum, ty, tz));
    if (m.kind === 'chest') {
      const block = bare(m.block || 'chest');
      if (m.replaceMarker) {
        // The data-marker cell is cleared first; when the chest target is that
        // same cell (ocean ruin, mansion) the chest then replaces the marker.
        const cx = m.x | 0, cy = m.y | 0, cz = m.z | 0;
        if (insideClip(clip, cx, cy, cz)) {
          try { world.setState(cx, cy, cz, defaultState263('air')); } catch { /* ignore */ }
        }
        try { world.setState(tx, ty, tz, chestState(block, m.facing)); } catch { /* ignore */ }
      }
      const seed = rng.nextLong();
      addChestRecord(bucket, tx, ty, tz, block, m.lootTable || 'chests/simple_dungeon', seed, seed);
    } else if (m.kind === 'entity') {
      const ent = m.entity ? (String(m.entity).startsWith(NS) ? String(m.entity) : NS + String(m.entity)) : null;
      if (!ent) continue;
      let count = 1;
      if (Array.isArray(m.countRange) && m.countRange.length >= 2) {
        const lo = m.countRange[0] | 0, hi = m.countRange[1] | 0;
        count = lo + rng.nextInt(Math.max(1, hi - lo + 1));
      }
      if (m.replaceMarker) {
        const cx = m.x | 0, cy = m.y | 0, cz = m.z | 0;
        if (insideClip(clip, cx, cy, cz)) {
          try { world.setState(cx, cy, cz, defaultState263('air')); } catch { /* ignore */ }
        }
      }
      for (let i = 0; i < count; i++) {
        const nbt = {
          id: ent,
          Pos: [tx + 0.5 + (i ? i * 0.45 : 0), ty, tz + 0.5],
          Rotation: [rng.nextFloat() * 360, 0],
        };
        if (m.item) nbt.Item = { id: m.item, count: 1 };
        if (m.facing) nbt.Facing = String(m.facing).toLowerCase();
        addEntityRecord(bucket, tx + 0.5 + (i ? i * 0.45 : 0), ty, tz + 0.5, nbt);
      }
    }
  }
}

// ---- pass -----------------------------------------------------------------

/**
 * @param {object} opts
 * @param {number|string|bigint} opts.seed
 * @param {object} opts.primaryCtx   decorated-path structure context/facade
 * @param {object} [opts.primaryFastCtx] fast-path structure context/facade
 * @param {object} [opts.s2Bridge]   structures2 bridge
 * @param {(x:number,z:number,type?:string)=>number} opts.surfaceHeightAt first free surface Y
 * @param {number} [opts.minY]
 * @param {number} [opts.height]
 * @param {number} [opts.dim]
 * @param {Map<string,Set<string>>} [opts.biomeTags]
 * @param {(qx:number,qy:number,qz:number)=>string} [opts.biomeAtQuart]
 */
export function createTemplatePass263(opts) {
  const {
    seed, primaryCtx, primaryFastCtx, s2Bridge, surfaceHeightAt,
    minY = -64, height = 384, startYForS2, dim = 0, sets,
    biomeAtQuart = null, biomeTags = null, templatePaintPack = null,
  } = opts || {};
  let active = hasTemplatePack();
  if (!active) {
    try { active = tryLoadDefaultPackNode(); } catch { active = false; }
  }
  refreshSets263();
  if (biomeTags) setBiomeTags263(biomeTags);
  if (templatePaintPack) {
    try { loadTemplatePaintPack(templatePaintPack); } catch { /* JS fallback stays */ }
  }
  const seedBig = BigInt.asIntN(64, BigInt(seed ?? 0));
  const worldSeedNum = Number(BigInt.asIntN(32, seedBig)) | 0;
  const cache = new Map();
  const buckets = new Map();
  const stats = {
    assembledStarts: 0, paintedBlocks: 0, cached: 0,
    rustPainted: 0, jsPainted: 0, jsFallback: 0,
    rustBlocks: 0, jsBlocks: 0,
    fallbackTemplates: new Set(), missedTemplates: new Set(), biomeRejected: 0,
  };
  const s2SetDefs = sets || refreshS2Sets(dim);

  function cacheGet(key) {
    const v = cache.get(key);
    if (!v) return null;
    cache.delete(key);
    cache.set(key, v);
    return v;
  }
  function cacheSet(key, v) {
    if (cache.has(key)) cache.delete(key);
    cache.set(key, v);
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    stats.cached = cache.size;
    return v;
  }

  const heightCb = (x, z, type) => {
    try {
      const h = surfaceHeightAt(x, z, undefined);
      return Number.isFinite(h) ? (h | 0) : 64;
    } catch { return 64; }
  };

  // Re-validate the start biome against the structure JSON's own 26.3 biome
  // tag. Accepts if any natural height sample for the start column matches.
  function startBiomeOk(sid, info, cx, cz) {
    const b = bare(sid);
    if (!dimensionAllowsStructure263(b, dim)) return false;
    if (!biomeAtQuart) return true; // the start source already biome-gated
    const def = structureDefBiomes263(b, biomeTags);
    if (!def.biomes.length) return true;
    const centerX = cx * 16 + 8, centerZ = cz * 16 + 8;
    const ys = [];
    if (info && Array.isArray(info.bb)) ys.push(info.bb[1] | 0);
    if (info && info.startPos) ys.push(info.startPos.y | 0);
    let surf = null;
    try { const s = surfaceHeightAt(centerX, centerZ); if (Number.isFinite(s)) { surf = s | 0; ys.push(surf); } } catch { /* none */ }
    if (surf !== null && b === 'trail_ruins') ys.push((surf - 15) | 0);
    ys.push(64);
    for (const y of ys) {
      let biome = null;
      try { biome = biomeAtQuart(centerX >> 2, y >> 2, centerZ >> 2); } catch { biome = null; }
      if (biome && biomeAllowedForStructure263(b, biome, biomeTags)) return true;
    }
    return false;
  }

  // ---- assembly: structures26 ------------------------------------------
  function assembleS26(sid, cx, cz, baseRecord, ctx, fromRust) {
    const key = `s26|${sid}|${cx}|${cz}`;
    const hit = cacheGet(key);
    if (hit) return hit.empty ? null : hit;
    const bareId = bare(sid);
    let pieces = null, startRes = null, bb = null, adaptation = null;
    try {
      if (!dimensionAllowsStructure263(bareId, dim)) {
        stats.biomeRejected++;
        cacheSet(key, { empty: true, rejected: 'dimension' });
        return null;
      }
      const def = getStructureDef(bareId);
      adaptation = def && def.terrain_adaptation ? bare(def.terrain_adaptation) : null;
      if (isTemplatePieceType(bareId)) {
        const rng = makeVanillaRng(cx, cz, seedBig);
        pieces = assembleTemplateStructure({
          structure: sid, chunkX: cx, chunkZ: cz,
          boundingBox: baseRecord && baseRecord.BB ? baseRecord.BB : null,
        }, { rng, seed: Number(seedBig & 0x7fffffffn), terrainHeightAt: familyHeightFn(sid, surfaceHeightAt) });
        if (pieces && pieces.length) {
          bb = encapsulateBoxes(pieces);
          if (fromRust && !startBiomeOk(sid, { bb }, cx, cz)) {
            stats.biomeRejected++;
            cacheSet(key, { empty: true, rejected: 'biome' });
            return null;
          }
        }
      } else if (def && bare(def.type) === 'jigsaw') {
        startRes = generateJigsawStart(bareId, {
          seed: seedBig, chunkX: cx, chunkZ: cz,
          firstFreeHeight: heightCb, heightAt: heightCb,
          terrainHeightAt: (x, z) => heightCb(x, z, 'WORLD_SURFACE_WG'),
          minY, height, maxY: minY + height - 1, dim,
        });
        if (!startRes || startRes.empty || !Array.isArray(startRes.pieces) || !startRes.pieces.length) {
          cacheSet(key, { empty: true, error: startRes && startRes.error });
          return null;
        }
        pieces = startRes.pieces;
        bb = startRes.boundingBox || encapsulateBoxes(pieces);
        if (fromRust && !startBiomeOk(sid, { bb, startPos: startRes.startPos }, cx, cz)) {
          stats.biomeRejected++;
          cacheSet(key, { empty: true, rejected: 'biome' });
          return null;
        }
      }
    } catch (e) {
      pieces = null;
    }
    if (!pieces || !pieces.length) {
      cacheSet(key, { empty: true });
      return null;
    }
    const record = startRecordFromPieces(sid, cx, cz, pieces, bb ? { boundingBox: bb } : {});
    const entry = { key, kind: 's26', sid, cx, cz, pieces, record, adaptation, dim };
    stats.assembledStarts++;
    return cacheSet(key, entry);
  }

  // ---- assembly: structures2 -------------------------------------------
  function assembleS2(rec) {
    const sid = rec.id;
    const cx = rec.ChunkX | 0, cz = rec.ChunkZ | 0;
    const bareId = bare(sid);
    const key = `s2|${sid}|${cx}|${cz}`;
    const hit = cacheGet(key);
    if (hit) return hit.empty ? null : hit;
    let pieces = null, startRes = null, bb = null, adaptation = null;
    try {
      if (!dimensionAllowsStructure263(bareId, dim)) {
        stats.biomeRejected++;
        cacheSet(key, { empty: true, rejected: 'dimension' });
        return null;
      }
      const def = getStructureDef(bareId);
      adaptation = def && def.terrain_adaptation ? bare(def.terrain_adaptation) : null;
      if (isTemplatePieceType(bareId)) {
        const rng = makeVanillaRng(cx, cz, seedBig);
        pieces = assembleTemplateStructure({
          structure: sid, chunkX: cx, chunkZ: cz, boundingBox: rec.BB,
        }, { rng, seed: Number(seedBig & 0x7fffffffn), terrainHeightAt: familyHeightFn(sid, surfaceHeightAt) });
        if (pieces && pieces.length) {
          bb = encapsulateBoxes(pieces);
          if (!startBiomeOk(sid, { bb }, cx, cz)) {
            stats.biomeRejected++;
            cacheSet(key, { empty: true, rejected: 'biome' });
            return null;
          }
        }
      } else if (def && bare(def.type) === 'jigsaw') {
        startRes = generateJigsawStart(bareId, {
          seed: seedBig, chunkX: cx, chunkZ: cz,
          firstFreeHeight: heightCb, heightAt: heightCb,
          terrainHeightAt: (x, z) => heightCb(x, z, 'WORLD_SURFACE_WG'),
          minY, height, maxY: minY + height - 1, dim,
        });
        if (!startRes || startRes.empty || !Array.isArray(startRes.pieces) || !startRes.pieces.length) {
          cacheSet(key, { empty: true, error: startRes && startRes.error });
          return null;
        }
        pieces = startRes.pieces;
        bb = startRes.boundingBox || encapsulateBoxes(pieces);
        if (!startBiomeOk(sid, { bb, startPos: startRes.startPos }, cx, cz)) {
          stats.biomeRejected++;
          cacheSet(key, { empty: true, rejected: 'biome' });
          return null;
        }
      }
    } catch (e) {
      pieces = null;
    }
    if (!pieces || !pieces.length) {
      cacheSet(key, { empty: true });
      return null;
    }
    const record = startRecordFromPieces(sid, cx, cz, pieces, bb ? { boundingBox: bb } : {});
    const entry = { key, kind: 's2', sid, cx, cz, pieces, record, adaptation, dim };
    stats.assembledStarts++;
    return cacheSet(key, entry);
  }

  // ---- gather real starts near one chunk --------------------------------
  // Only the sets owned by the JS structures26 path. Sets owned by the
  // structures2 bridge (ancient cities, trail ruins, woodland mansions,
  // strongholds, nether complexes, nether fossils, end cities) are placed and
  // gated there and painted from gatherS2(); accepting the Rust facade's
  // synthetic starts for them here doubles the work, makes Rust and JS mode
  // disagree, and makes jigsaw height lookups generate terrain for nothing.
  const s26Sets = () => SETS.filter((s) =>
    (!s.placementType || s.placementType === 'random_spread') && !S2_OWNED_SETS.has(s.name));

  function gatherS26(cx, cz, ctx) {
    const out = [];
    if (!ctx || typeof ctx.startForChunk !== 'function') return out;
    const s2Ids = new Set();
    for (const set of SETS) {
      if (!S2_OWNED_SETS.has(set.name)) continue;
      for (const e of set.entries || []) s2Ids.add(e.structure);
    }
    for (const set of s26Sets()) {
      const entries = set.entries.filter((e) => isTemplateHandledId(e.structure));
      if (!entries.length) continue;
      const setDef = {
        spacing: set.spacing, separation: set.separation, salt: set.salt,
        triangular: set.spread === 'triangular',
      };
      for (const e of entries) {
        if (s2Ids.has(e.structure)) continue;
        if (!dimensionAllowsStructure263(e.structure, dim)) continue;
        const R = radiusForSid(e.structure);
        const cand = potentialChunksNear(setDef, seedBig, cx, cz, R);
        for (const [px, pz] of cand) {
          let st = null;
          try { st = ctx.startForChunk(e.structure, px, pz); } catch { st = null; }
          if (!st) continue;
          let rec = null;
          try { rec = ctx.serializeStart(st); } catch { rec = null; }
          if (!rec || rec.id !== e.structure) continue;
          out.push({ sid: e.structure, cx: px, cz: pz, rec, fromRust: !!st.__rustStart });
        }
      }
    }
    return out;
  }

  function gatherS2(cx, cz, ctxIndex) {
    if (!s2Bridge || !s2Bridge.ready) return [];
    const out = [];
    for (const set of s2SetDefs) {
      const cand = potentialChunksNear(set, seedBig, cx, cz, set.radius || S26_RADIUS);
      for (const [px, pz] of cand) {
        let starts = [];
        try { starts = s2Bridge.startsForChunk(px, pz, ctxIndex | 0) || []; } catch { starts = []; }
        for (const st of starts) {
          if (!set.ids.includes(st.id)) continue;
          if ((st.ChunkX | 0) !== px || (st.ChunkZ | 0) !== pz) continue;
          if (!isTemplateHandledId(st.id)) continue;
          out.push(st);
        }
      }
    }
    return out;
  }

  function paintEntry(entry, world, clip, bucket) {
    const pieces = entry.pieces;
    let wrote = 0;
    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      if (!p || !p.templateId) continue;
      const b = p.boundingBox;
      if (b && !bbIntersectsClip(b, clip, 8)) continue;
      wrote += paintOnePiece(p, world, clip, heightCb, bucket, stats, dim, worldSeedNum);
    }
    applyMarkers(pieces, world, clip, bucket, stats, worldSeedNum);
    // Terrain adaptation runs after painting: template blocks are never
    // overwritten; only terrain air/water gaps and the ring around rigid
    // pieces are adjusted (Beardifier / bury / encapsulate behaviour).
    const adapt = entry.adaptation;
    if (adapt && adapt !== 'none') {
      const rigid = adapt === 'encapsulate' ? pieces
        : pieces.filter((p) => p && (p.projection || 'rigid') !== 'terrain_matching');
      // Pass every piece so cells inside neighboring (e.g. terrain_matching)
      // pieces stay protected; only the rigid set gets the adaptation.
      const rigidSet = new Set(rigid);
      const fitPieces = pieces.filter((p) => p && p.boundingBox).map((p) => ({
        boundingBox: p.boundingBox, projection: p.projection || 'rigid',
        groundLevelDelta: p.groundLevelDelta || 0, junctions: p.junctions || p.junctions263,
        structureId: entry.sid, terrainAdaptation: rigidSet.has(p) ? adapt : 'none',
      }));
      let fitDone = false;
      // bury keeps the conservative fallback (air/fluid fill only, never
      // cuts into natural terrain above the piece top).
      if (fitPieces.length && adapt !== 'bury') {
        try {
          const fs = applyTerrainFit263(world, clip, fitPieces, {
            dim, minY, height, clip, structureId: entry.sid, adaptation: adapt,
            includeTerrainMatching: adapt === 'encapsulate',
          });
          fitDone = !!(fs && (fs.pieces > 0 || fs.filled > 0 || fs.carved > 0));
        } catch { fitDone = false; }
      }
      if (!fitDone) {
        try { applyAdaptationFallback(world, rigid, clip, adapt, { dim, minY }); }
        catch { /* a fit approximation must never break chunk generation */ }
      }
    }
    return wrote;
  }

  /**
   * Paint real templates for chunk (cx, cz). `ctxIndex` 0 = decorated path,
   * 1 = fast/provisional path.
   */
  function paintChunk(world, cx, cz, o = {}) {
    if (!active) return 0;
    const ctxIndex = o.ctxIndex | 0;
    const ctx = ctxIndex === 1 && primaryFastCtx ? primaryFastCtx : primaryCtx;
    const clip = [cx * 16, minY, cz * 16, cx * 16 + 15, minY + height - 1, cz * 16 + 15];
    const bucket = makeBucket(cx, cz);
    buckets.set(`${cx},${cz}`, bucket);
    const before = stats.paintedBlocks;
    const seen = new Set();
    for (const g of gatherS26(cx, cz, ctx)) {
      const key = `s26|${g.sid}|${g.cx}|${g.cz}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = assembleS26(g.sid, g.cx, g.cz, g.rec, ctx, g.fromRust);
      if (entry) stats.paintedBlocks += paintEntry(entry, world, clip, bucket);
    }
    for (const st of gatherS2(cx, cz, ctxIndex)) {
      const key = `s2|${st.id}|${st.ChunkX | 0}|${st.ChunkZ | 0}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const entry = assembleS2(st);
      if (entry) stats.paintedBlocks += paintEntry(entry, world, clip, bucket);
    }
    return stats.paintedBlocks - before;
  }

  /** Real Children/pieces for a structures26 start, or null. */
  function recordForS26(sid, cx, cz) {
    const hit = cacheGet(`s26|${sid}|${cx}|${cz}`);
    return hit && !hit.empty ? hit : null;
  }

  /** Assembled structures2 start records whose start chunk is (cx, cz). */
  function s2RecordsAtChunk(cx, cz) {
    const out = [];
    for (const v of cache.values()) {
      if (v && !v.empty && v.kind === 's2' && v.cx === cx && v.cz === cz) out.push(v.record);
    }
    return out;
  }

  /** Chunk records painted by the last paintChunk() call for (cx, cz). */
  function takeChunkRecords(cx, cz) {
    const key = `${cx},${cz}`;
    const b = buckets.get(key);
    if (!b) return null;
    buckets.delete(key);
    return {
      structureBlockEntities: b.structureBlockEntities,
      structureChests: b.structureChests,
      structureSpawners: b.structureSpawners,
      structureEntities: b.structureEntities,
      templateInfo: b.templateInfo,
    };
  }

  function peekChunkRecords(cx, cz) {
    const b = buckets.get(`${cx},${cz}`);
    if (!b) return null;
    return {
      structureBlockEntities: b.structureBlockEntities,
      structureChests: b.structureChests,
      structureSpawners: b.structureSpawners,
      structureEntities: b.structureEntities,
      templateInfo: b.templateInfo,
    };
  }

  /** Debug/test helper: assembled real pieces for a start key, if cached. */
  function debugEntry(kind, sid, cx, cz) {
    const v = cacheGet(`${kind}|${sid}|${cx}|${cz}`);
    return v && !v.empty ? v : null;
  }

  return {
    get active() { return active; },
    paintChunk,
    recordForS26,
    s2RecordsAtChunk,
    takeChunkRecords,
    peekChunkRecords,
    debugEntry,
    potentialChunksNear: (set, cx, cz, R) => potentialChunksNear(set, seedBig, cx, cz, R),
    startBiomeOk: (sid, info, cx, cz) => startBiomeOk(sid, info, cx, cz),
    revalidateStartBiome: (sid, cx, cz, y) => {
      const info = { startPos: { x: cx * 16, y: y | 0, z: cz * 16 }, bb: [cx * 16, y | 0, cz * 16, cx * 16, y | 0, cz * 16] };
      return startBiomeOk(sid, info, cx, cz);
    },
    get stats() {
      return {
        assembledStarts: stats.assembledStarts, paintedBlocks: stats.paintedBlocks, cached: stats.cached,
        rustPainted: stats.rustPainted, jsPainted: stats.jsPainted, jsFallback: stats.jsFallback,
        rustBlocks: stats.rustBlocks, jsBlocks: stats.jsBlocks,
        fallbackTemplates: [...stats.fallbackTemplates],
        missedTemplates: [...stats.missedTemplates],
        biomeRejected: stats.biomeRejected,
        rustPaint: templatePaintStats(),
      };
    },
    get fallbackFlag() { return stats.jsFallback > 0; },
    get templateInfo() {
      return {
        rustBlocks: stats.rustBlocks, jsBlocks: stats.jsBlocks,
        jsFallbacks: stats.jsFallback, fallbackTemplates: [...stats.fallbackTemplates],
        rustPainted: stats.rustPainted, jsPainted: stats.jsPainted,
        paintReady: templatePaintReady(),
      };
    },
    resetStats() {
      stats.assembledStarts = 0; stats.paintedBlocks = 0;
      stats.rustPainted = 0; stats.jsPainted = 0; stats.jsFallback = 0;
      stats.rustBlocks = 0; stats.jsBlocks = 0; stats.biomeRejected = 0;
      stats.fallbackTemplates.clear(); stats.missedTemplates.clear();
      resetTemplatePaintStats();
    },
    _seedBig: seedBig,
  };
}
