// gen263.js — adapter that makes the native 26.3 generator (vanilla26/
// generator263.js) look like the generator the 1.8 engine already streams
// chunks from: { seed, biomeAt, heightAt, genChunk, genChunkBase, findSpawn,
// monumentNear, nearestStronghold }.
//
// DATA
//   The 26.3 generator is data-driven (density graph, noise, material rules,
//   carvers, features, structured tags). `tools/build-gen263-data.mjs` packs
//   the jar's worldgen JSON into `app/data/gen263.json` (1.25 MB). Load it once
//   with loadGen263Data() and pass it here. Without that file the adapter
//   cannot run: there is no fallback density graph.
//
// HEIGHT
//   26.3 worlds run y = -64..320 (sea level 63); the engine stores 24 sections
//   (384 blocks, y = -64..319), so the adapter keeps y unchanged (`Y_OFFSET
//   = 0`) and keeps every block in the range. Y_OFFSET can be overridden to
//   shift the window for diagnostics.
//
// BLOCKS
//   Chunk cells are 26.3 flattened states (35,723 ids). Two conversions exist:
//   * legacy `convert`/`genChunk`/`genChunkBase`: maps each state to a 1.8
//     `(id << 4) | meta` cell by block name (modern-only blocks fall back to
//     the closest 1.8 block). This keeps the live 1.8 gameplay path working.
//   * native `convertNative`/`genChunkNative`/`genChunkBaseNative`: keeps the
//     exact 26.3 global state id (deepslate, ores, copper, amethyst, tuff,
//     calcite, dripstone, moss, azalea, sculk, sculk vein, brick/tile variants,
//     and all property states: stairs, slabs, logs, leaves, waterlogged).
//     Rust `convert26_native_chunk` is used when available; `?convert=js`
//     selects the JS copy path. Native chunks carry `stateFormat: 'mc263'`.
//
// BIOMES
//   26.3 picks a biome per 4x4x4 cell. The adapter takes the biome at sea
//   level for each column and maps its name to a 1.8 biome id, so
//   gen.biomeAt(x, z) stays a 1.8 biome id like the rest of the engine.
//
// WHAT DOES NOT FIT
//   - structure chests/spawners and block entities from the 26.3 feature pass
//     are not exported by this engine's chunk shape (the decorated chunk only
//     returns blocks + biomes), so mineshaft chests/spawners are lost.
//   - monster-room/jigsaw structures beyond the 26.3 structure context are
//     not surfaced; monumentNear()/nearestStronghold() return false/null.
//   - the legacy 1.8 conversion collapses modern block variants to their base
//     1.8 block; the native path preserves them exactly.
import { createGenerator263 } from './vanilla26/generator263.js';
import { normalizeNoiseSettings } from './vanilla26/noise-settings.js';
import { setTemplatePack, tryLoadDefaultPackNode, hasTemplatePack, setTemplateShapeTable263 } from './vanilla26/template263.js';
import { createWasmConvert263 } from './vanilla26/convert-wasm263.js';
import {
  normalizeWorldType263, variantNoiseSettings263, resolveFixedBiome263,
  createFlat263, createDebug263,
} from './vanilla26/presets263.js';
// core registries go through the module boundary (build rule: modules reach
// core files only through js/modules/shared.js)
import { initBiomes263, getBiome263, initBlocks263, blockForState, isAir263, blockState263FromCell } from '../modules/shared.js';

export const GEN263_SEA_LEVEL = 63;
export const GEN263_MIN_Y = -64;
export const GEN263_HEIGHT = 384;
export const ENGINE_MAX_Y = 319;

const waterId = 8, lavaId = 10;

// Stage clock for the page profiler (workers report the deltas per chunk).
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

// 1.8 block ids used by the fallbacks (app/data/blocks.json names in comments)
const ID = {
  air: 0, stone: 1, grass: 2, dirt: 3, planks: 5, sand: 12, sandstone: 24,
  gravel: 13, water: waterId, lava: lavaId, log: 17, leaves: 18, glass: 20,
  lapis: 21, wool: 35, gold: 14, iron: 15, coal: 16, redstone: 73, diamond: 56,
  emerald: 129, quartz: 153, clay: 82, snow: 78, ice: 79, snow_block: 80,
  packed_ice: 174, hardened_clay: 172, bricks: 45, stone_bricks: 98, obsidian: 49,
  bedrock: 7, mossy: 48, farmland: 60, gravel_path: 208, mycelium: 110,
  cobweb: 30, podzol: 3, deepslate: 1, tuff: 1, calcite: 1,
};

// Name renames from 26.3 -> 1.8. Everything not listed is either an exact name
// match or falls back through the family rules below.
const NAME_ALIAS = {
  grass_block: 'grass', short_grass: 'tallgrass', tall_grass: 'double_plant',
  nether_bricks: 'nether_brick', end_stone_bricks: 'end_bricks',
  polished_blackstone: 'blackstone', polished_blackstone_bricks: 'blackstone',
  gilded_blackstone: 'blackstone',
  sugar_cane: 'reeds', cobblestone: 'cobblestone', moss_block: 'grass',
  dirt_path: 'grass_path', rooted_dirt: 'dirt', coarse_dirt: 'dirt',
  mycelium: 'mycelium', podzol: 'dirt', snow: 'snow_layer',
  snowy_grass_block: 'grass', mud: 'dirt', muddy_mangrove_roots: 'dirt',
  bamboo_block: 'planks', bamboo_planks: 'planks',
  crimson_planks: 'planks', warped_planks: 'planks',
  crimson_stem: 'log', warped_stem: 'log', stripped_crimson_stem: 'log',
  stripped_warped_stem: 'log', nether_wart_block: 'nether_wart_block',
  warped_wart_block: 'wool', shroomlight: 'glowstone', magma_block: 'magma',
  ancient_debris: 'obsidian', crying_obsidian: 'obsidian', soul_sand: 'soul_sand',
  soul_soil: 'soul_sand', basalt: 'stone', smooth_basalt: 'stone',
  blackstone: 'stone', deepslate: 'stone', cobbled_deepslate: 'stone',
  tuff: 'stone', calcite: 'stone', dripstone_block: 'stone',
  amethyst_block: 'stone', budding_amethyst: 'stone',
  copper_block: 'iron_block', exposed_copper: 'iron_block',
  weathered_copper: 'iron_block', oxidized_copper: 'iron_block',
  raw_iron_block: 'iron_block', raw_copper_block: 'iron_block',
  raw_gold_block: 'gold_block', deepslate_iron_ore: 'iron_ore',
  deepslate_gold_ore: 'gold_ore', deepslate_coal_ore: 'coal_ore',
  deepslate_diamond_ore: 'diamond_ore', deepslate_redstone_ore: 'redstone_ore',
  deepslate_lapis_ore: 'lapis_ore', deepslate_emerald_ore: 'emerald_ore',
  copper_grate: 'iron_bars',
};

// Sample the 256-column surface biome array from the full 4x4x4 section grid.
// Keeps the same sea-level quart sample the old surface helper used so the
// surface map matches the stored native grid.
function surfaceFromFullBiomes263(full, dimMinY, dimHeight, sampleY) {
  const out = new Uint8Array(256);
  let y = sampleY;
  if (!(y >= dimMinY && y < dimMinY + dimHeight)) y = dimMinY + Math.floor(dimHeight / 2);
  const sy = Math.max(0, Math.min(23, Math.floor((y + 64) / 16)));
  const qy = ((y + 64) & 15) >> 2;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const bx = x >> 2, bz = z >> 2;
    out[(z << 4) | x] = full[sy * 64 + ((qy << 4) | (bz << 2) | bx)] || 0;
  }
  return out;
}

const PREFIXES = ['waxed_', 'exposed_', 'weathered_', 'oxidized_', 'cut_', 'polished_',
  'chiseled_', 'smooth_', 'mossy_', 'cracked_', 'infested_', 'stripped_', 'dead_',
  'potted_', 'snowy_'];

function familyId(name) {
  const n = name.replace(/^minecraft:/, '');
  if (n === 'air' || n === 'cave_air' || n === 'void_air') return ID.air;
  if (n.includes('water') && !n.includes('waterlogged')) return ID.water;
  if (n.includes('lava')) return ID.lava;
  if (/deepslate|tuff|calcite|dripstone|amethyst|andesite|diorite|granite/.test(n)) {
    // granite/diorite/andesite keep their 1.8 stone variants where possible
    if (n.startsWith('granite')) return ID.stone;
    if (n.startsWith('diorite')) return ID.stone;
    if (n.startsWith('andesite')) return ID.stone;
    return ID.stone;
  }
  if (n.includes('bedrock')) return ID.bedrock;
  if (n.includes('obsidian')) return ID.obsidian;
  if (n.includes('snow_block') || n === 'powder_snow') return ID.snow_block;
  if (n.includes('snow')) return ID.snow;
  if (n.includes('packed_ice') || n.includes('blue_ice')) return ID.packed_ice;
  if (n.includes('ice')) return ID.ice;
  if (n.includes('coal_ore')) return ID.coal;
  if (n.includes('iron_ore')) return ID.iron;
  if (n.includes('gold_ore') || n.includes('nether_gold')) return ID.gold;
  if (n.includes('diamond_ore')) return ID.diamond;
  if (n.includes('redstone_ore')) return ID.redstone;
  if (n.includes('lapis_ore')) return ID.lapis;
  if (n.includes('emerald_ore')) return ID.emerald;
  if (n.includes('quartz_ore')) return ID.quartz;
  if (n.includes('ore')) return ID.stone;
  if (n.includes('planks') || n.includes('bamboo_mosaic')) return ID.planks;
  if (n.includes('_log') || n.includes('_wood') || n.includes('stem') || n.includes('hyphae')) return ID.log;
  if (n.includes('leaves') || n.includes('azalea_leaves')) return ID.leaves;
  if (n.includes('wool') || n.includes('carpet')) return ID.wool;
  if (n.includes('terracotta') || n.includes('hardened_clay')) return ID.hardened_clay;
  if (n.includes('concrete')) return ID.wool;
  if (n.includes('glass')) return ID.glass;
  if (n.includes('sandstone') || n.includes('red_sand')) return ID.sandstone;
  if (n.includes('sand')) return ID.sand;
  if (n.includes('gravel')) return ID.gravel;
  if (n.includes('clay')) return ID.clay;
  if (n.includes('cobweb')) return ID.cobweb;
  if (n.includes('brick')) return ID.stone_bricks;
  if (n.includes('dirt') || n.includes('mud')) return ID.dirt;
  if (n.includes('grass') || n.includes('moss')) return ID.grass;
  if (n.includes('farmland')) return ID.farmland;
  if (n.includes('sculk') || n.includes('mushroom_block')) return ID.stone;
  if (n.includes('coral') || n.includes('kelp') || n.includes('seagrass') ||
    n.includes('vine') || n.includes('flower') || n.includes('sapling') ||
    n.includes('tallgrass') || n.includes('fern') || n.includes('bush') ||
    n.includes('lichen') || n.includes('roots') || n.includes('sprouts')) return ID.air;
  // stairs/slabs/walls/fences/doors become their base material; keep them solid
  return ID.stone;
}

// Build state id -> engine state once (35,723 states, ~70 KB table).
export function buildStateTable(blocks263, blocks18) {
  const byName = new Map();
  for (let i = 0; i < blocks18.length; i++) {
    const b = blocks18[i];
    // Legacy 1.8 conversion must only target the 1.8 rows (id <= 342).
    // Appended full-26.3 rows carry name263 and stay on the native path so
    // legacy chunk bytes never change when the live table grows.
    if (b && (b.name263 || (b.id !== undefined && b.id > 342))) continue;
    if (b && !byName.has(b.name)) byName.set(b.name, b.id !== undefined ? b.id : i);
  }
  let max = 0;
  for (const b of blocks263.blocks) if (b.maxStateId > max) max = b.maxStateId;
  const table = new Uint16Array(max + 1);
  let mapped = 0, fallback = 0;
  const resolveName = (raw) => {
    let n = String(raw).replace(/^minecraft:/, '');
    for (let guard = 0; guard < 4; guard++) {
      if (byName.has(n)) return byName.get(n);
      const hit = PREFIXES.find((p) => n.startsWith(p));
      if (!hit) break;
      n = n.slice(hit.length);
    }
    if (NAME_ALIAS[n] !== undefined && byName.has(NAME_ALIAS[n])) return byName.get(NAME_ALIAS[n]);
    if (byName.has(n)) return byName.get(n);
    // 26.3 spells the default wood variant out (oak_fence, oak_log, ...); the
    // 1.8 table calls it fence, log, planks, ...
    if (n.startsWith('oak_') && byName.has(n.slice(4))) return byName.get(n.slice(4));
    return -1;
  };
  for (const b of blocks263.blocks) {
    const id = resolveName(b.name);
    const engine = id >= 0 ? id : familyId(b.name);
    if (id >= 0) mapped++; else fallback++;
    // 12 bits of block id + 4 bits of meta. The old 8-bit mask cut every
    // engine id above 255 down to its low byte, so 26.3-only blocks could
    // never have a real id of their own (copper ore became iron ore).
    const cell = (engine << 4) & 0xffff;
    for (let s = b.minStateId; s <= b.maxStateId; s++) table[s] = cell;
  }
  return { table, mapped, fallback };
}

// 26.3 biome name -> 1.8 biome id. Exact names first, then renames, then the
// 26.3 category.
export function buildBiomeMap(biomes18, biomes263) {
  const idByName = new Map();
  for (const b of biomes18) if (b && !idByName.has(b.name)) idByName.set(b.name, b.id);
  const rename = {
    windswept_hills: 'extreme_hills', windswept_forest: 'extreme_hills',
    windswept_gravelly_hills: 'extreme_hills', windswept_savanna: 'savanna',
    snowy_plains: 'ice_plains', snowy_taiga: 'cold_taiga', snowy_beach: 'cold_beach',
    stony_shore: 'stone_beach', mushroom_fields: 'mushroom_island',
    badlands: 'mesa', eroded_badlands: 'mesa', wooded_badlands: 'mesa_plateau_f',
    old_growth_birch_forest: 'birch_forest', birch_forest: 'birch_forest',
    old_growth_pine_taiga: 'mega_taiga', old_growth_spruce_taiga: 'mega_spruce_taiga',
    sparse_jungle: 'jungle_edge', bamboo_jungle: 'jungle', jungle: 'jungle',
    deep_dark: 'extreme_hills', dripstone_caves: 'extreme_hills', lush_caves: 'jungle',
    meadow: 'plains', grove: 'ice_plains', jagged_peaks: 'extreme_hills',
    frozen_peaks: 'ice_plains', stony_peaks: 'extreme_hills', cherry_grove: 'forest',
    mangrove_swamp: 'swamp', swamp: 'swamp', ocean: 'ocean', deep_ocean: 'deep_ocean',
    warm_ocean: 'ocean', lukewarm_ocean: 'ocean', cold_ocean: 'frozen_ocean',
    deep_cold_ocean: 'frozen_ocean', frozen_ocean: 'frozen_ocean',
    deep_frozen_ocean: 'frozen_ocean', river: 'river', frozen_river: 'frozen_river',
    beach: 'beach', desert: 'desert', savanna: 'savanna', savanna_plateau: 'savanna_plateau',
    forest: 'forest', flower_forest: 'forest', plains: 'plains', sunflower_plains: 'plains',
    taiga: 'taiga', dark_forest: 'roofed_forest', ice_spikes: 'ice_plains_spikes',
  };
  const category = {
    ocean: 0, plains: 1, desert: 2, extreme_hills: 3, forest: 4, taiga: 5,
    swamp: 6, river: 7, beach: 16, jungle: 21, savanna: 35, mesa: 37,
    mushroom: 14, icy: 12, the_end: 9, nether: 8,
  };
  return (id263) => {
    const b = getBiome263(id263);
    if (!b) return 1;
    if (idByName.has(b.name)) return idByName.get(b.name);
    if (rename[b.name] && idByName.has(rename[b.name])) return idByName.get(rename[b.name]);
    if (b.category && category[b.category] !== undefined) return category[b.category];
    return 1;
  };
}

function toMap(o, fn) {
  const m = new Map();
  for (const [k, v] of Object.entries(o || {})) m.set(k, fn ? fn(v) : v);
  return m;
}

// Structure-template pack wiring. Bytes can arrive from the worker/server
// (opts.templatePack) or from a Node test (auto-loaded from cwd). A bad pack
// never breaks the generator: procedural structure fallback stays active.
let lastTemplatePackRef = null;
function applyTemplatePack(bytes) {
  if (bytes) {
    if (lastTemplatePackRef === bytes && hasTemplatePack()) return true;
    try {
      setTemplatePack(bytes);
      lastTemplatePackRef = bytes;
      return true;
    } catch (e) {
      try { console.warn('[gen263] structure template pack rejected: ' + ((e && e.message) || e)); } catch {}
      return false;
    }
  }
  return tryLoadDefaultPackNode();
}

// Read + normalize the packed datapack. `assets` is the game's asset source
// (anything with data(name) -> Promise<object>); tests pass the parsed JSON.
export async function loadGen263Data(assets) {
  if (!assets || typeof assets.data !== 'function') throw new Error('gen263: no asset source');
  tryLoadDefaultPackNode(); // Node tests: no-op in a browser
  return assets.data('gen263');
}

// The structures26 Rust table carries only the 14 sets that the structures26
// Rust pass implements (mineshafts .. abandoned_camp, 44 structures). The
// template pack's 21 real structure sets also list the 7 sets owned by the
// structures2 Rust bridge (strongholds, ancient cities, ...). When the table
// is rebuilt from the template-backed SETS export, those extra sets would be
// read by structures26 too, which would synthesize placeholder starts for
// them (for example a fake stronghold at chunk 0,0 seed 62), scan their
// candidate chunks and disagree with the JS path. Trim the table back to the
// 26.3 structures26 prefix here so auto and ?structures=js stay identical.
const S2_OWNED_SET_NAMES = new Set([
  'ancient_cities', 'end_cities', 'nether_complexes', 'nether_fossils',
  'strongholds', 'trail_ruins', 'woodland_mansions',
]);
function sanitizeStructureTables263(bytesIn) {
  if (!bytesIn) return bytesIn;
  const bytes = bytesIn instanceof Uint8Array ? bytesIn : new Uint8Array(bytesIn);
  if (bytes.length < 32) return bytesIn;
  if (bytes[0] !== 0x53 || bytes[1] !== 0x32 || bytes[2] !== 0x36 || bytes[3] !== 0x33) return bytesIn;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 4;
  if (dv.getUint32(p, true) !== 1) return bytesIn;
  p += 4;
  if (p + 4 > bytes.length) return bytesIn;
  const nScalars = dv.getUint32(p, true); p += 4 + nScalars * 4;
  if (p + 4 > bytes.length) return bytesIn;
  const nTypes = dv.getUint32(p, true); p += 4 + nTypes * 16;
  if (p + 4 > bytes.length) return bytesIn;
  const nStrings = dv.getUint32(p, true); p += 4;
  const strings = [];
  const dec = new TextDecoder();
  for (let i = 0; i < nStrings; i++) {
    if (p + 4 > bytes.length) return bytesIn;
    const len = dv.getUint32(p, true); p += 4;
    if (p + len > bytes.length) return bytesIn;
    strings.push(dec.decode(bytes.subarray(p, p + len)));
    p += len;
  }
  if (p + 4 > bytes.length) return bytesIn;
  const nOrient = dv.getUint32(p, true); p += 4 + nOrient * 14;
  if (p + 4 > bytes.length) return bytesIn;
  const nTags = dv.getUint32(p, true); p += 4;
  for (let i = 0; i < nTags; i++) {
    if (p + 8 > bytes.length) return bytesIn;
    const cnt = dv.getUint32(p + 4, true);
    p += 8 + cnt * 4;
  }
  if (p + 4 > bytes.length) return bytesIn;
  const nStructOff = p;
  const nStruct = dv.getUint32(p, true); p += 4 + nStruct * 20;
  if (p + 4 > bytes.length) return bytesIn;
  const nSetsOff = p;
  const nSets = dv.getUint32(p, true); p += 4;
  if (p + nSets * 48 > bytes.length) return bytesIn;
  let keptSets = nSets;
  for (let i = 0; i < nSets; i++) {
    const nameStr = dv.getInt32(p + i * 48, true);
    const name = strings[nameStr] || '';
    if (S2_OWNED_SET_NAMES.has(name)) { keptSets = i; break; }
  }
  let keptStructs = 0;
  for (let i = 0; i < keptSets; i++) {
    const eoff = dv.getInt32(p + i * 48 + 32, true);
    const ecnt = dv.getInt32(p + i * 48 + 36, true);
    keptStructs = Math.max(keptStructs, eoff + ecnt);
  }
  keptStructs = Math.min(keptStructs, nStruct);
  if (keptSets === nSets && keptStructs === nStruct) return bytesIn;
  if (keptSets <= 0 || keptStructs <= 0) return bytesIn;
  const tailStart = nSetsOff + 4 + nSets * 48;
  const parts = [
    bytes.subarray(0, nStructOff),
    new Uint8Array(4),
    bytes.subarray(nStructOff + 4, nStructOff + 4 + keptStructs * 20),
    new Uint8Array(4),
    bytes.subarray(nSetsOff + 4, nSetsOff + 4 + keptSets * 48),
    bytes.subarray(tailStart),
  ];
  new DataView(parts[1].buffer).setUint32(0, keptStructs, true);
  new DataView(parts[3].buffer).setUint32(0, keptSets, true);
  let total = 0;
  for (const part of parts) total += part.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const part of parts) { out.set(part, o); o += part.length; }
  return out;
}

/**
 * @param {object} opts
 * @param {number|string} opts.seed
 * @param {object} opts.data            app/data/gen263.json
 * @param {object} opts.blocks263       app/data/mc263-blocks.json
 * @param {object} opts.biomes263       app/data/mc263-biomes.json
 * @param {Array}  opts.biomes18        app/data/biomes.json
 * @param {Array}  opts.blocks18        app/data/blocks.json
 * @param {number} [opts.yOffset=0]     engine y = 26.3 y + yOffset
 * @param {boolean} [opts.structures=true]
 * @param {string} [opts.worldType='default'] default | flat | largeBiomes |
 *   amplified | singleBiome | debug
 * @param {string} [opts.generatorOptions=''] flat settings string, or the
 *   Single Biome choice (biome name / id)
 */
export function createGenerator263Adapter(opts) {
  const {
    seed, data, blocks263, biomes263, biomes18, blocks18,
    worldType = 'default', generatorOptions = '',
    yOffset = 0, structures = true, prof = null, densityPath = 'auto',
    terrainPath = null, terrainTables = null,
    featuresPath = null, featureTables = null,
    structuresPath = null, structureTables = null,
    structures2Path = null, structure2Tables = null,
    convertPath = null, convertTables = null,
    carvePath = null, templatePack = null, shapes263 = null,
    takeRemoteTerrain = null, terrainShare = false,
  } = opts || {};
  let terrainBin = terrainTables;
  if (!terrainBin && data && typeof data.terrainTablesB64 === 'string') {
    const bin = atob(data.terrainTablesB64);
    terrainBin = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) terrainBin[i] = bin.charCodeAt(i);
  }
  let featureBin = featureTables;
  if (!featureBin && data && typeof data.featuresTablesB64 === 'string') {
    const bin = atob(data.featuresTablesB64);
    featureBin = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) featureBin[i] = bin.charCodeAt(i);
  }
  let structureBin = structureTables;
  if (!structureBin && data && typeof data.structuresTablesB64 === 'string') {
    const bin = atob(data.structuresTablesB64);
    structureBin = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) structureBin[i] = bin.charCodeAt(i);
  }
  structureBin = sanitizeStructureTables263(structureBin);
  let structure2Bin = structure2Tables;
  if (!structure2Bin && data && typeof data.structures2TablesB64 === 'string') {
    const bin = atob(data.structures2TablesB64);
    structure2Bin = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) structure2Bin[i] = bin.charCodeAt(i);
  }
  let convertBin = convertTables;
  if (!convertBin && data && typeof data.convertTablesB64 === 'string') {
    const bin = atob(data.convertTablesB64);
    convertBin = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) convertBin[i] = bin.charCodeAt(i);
  }
  if (!data) throw new Error('gen263: missing data pack (app/data/gen263.json)');
  if (!blocks263 || !biomes263) throw new Error('gen263: missing 26.3 block/biome tables');
  if (!biomes18 || !blocks18) throw new Error('gen263: missing 1.8 block/biome tables');

  // Load the real 26.3 structure templates before any structure/feature work.
  // Browser callers pass the fetched pack bytes; Node tests auto-load from
  // app/assets/minecraft/structure-templates.bin via process.getBuiltinModule.
  applyTemplatePack(templatePack || (data && data.templatePack) || null);
  if (shapes263) setTemplateShapeTable263(shapes263);

  initBiomes263(biomes263);
  initBlocks263(blocks263);
  const biomeId18 = buildBiomeMap(biomes18, biomes263);
  const { table: stateTable } = buildStateTable(blocks263, blocks18);
  const wt = normalizeWorldType263(worldType);
  const go = generatorOptions == null ? '' : String(generatorOptions);

  // Flat and debug worlds do not run the noise generator; wrap their chunk
  // functions in the same adapter interface as the default 26.3 generator.
  const simpleAdapter = (impl) => {
    const convInfo = { used: false, error: 'preset ' + wt + ' has no noise conversion' };
    const wrap = (c) => nativeFromLegacy(c, {
      biome263Id: impl.biome263Id, minY: GEN263_MIN_Y, height: GEN263_HEIGHT,
    });
    return {
      seed, kind: '263', preset: wt, minY: GEN263_MIN_Y,
      height: GEN263_HEIGHT, seaLevel: GEN263_SEA_LEVEL, yOffset,
      get templateReady() { return hasTemplatePack(); },
      genChunk: (cx, cz) => { const c = wrap(impl.genChunk(cx, cz)); const st = impl._stats ? impl._stats() : null; void st; return c; },
      genChunkBase: (cx, cz) => wrap(impl.genChunkBase(cx, cz)),
      biomeAt: (x, z) => impl.biomeAt(x, z),
      heightAt: (x, z) => impl.heightAt(x, z),
      findSpawn: () => impl.findSpawn(),
      monumentNear: () => false,
      nearestStronghold: () => null,
      _raw: () => impl._raw(),
      convertInfo: convInfo,
      _convertRaw: null,
      _stats: () => ({ decorated: 1, terrainOnly: 0, featureErrors: 0, lastError: null }),
      _stateTable: stateTable,
      _isAir: isAir263,
      _blockName: (state) => (blockForState(state) || {}).name || null,
      _cacheSize: () => impl._cacheSize(),
      _hasTerrain: (cx, cz) => impl._hasTerrain ? impl._hasTerrain(cx, cz) : true,
      _drainBuilt: () => impl._drainBuilt ? impl._drainBuilt() : [],
      _presetInfo: { worldType: wt, generatorOptions: go },
    };
  };
  if (wt === 'flat') {
    return simpleAdapter(createFlat263({ seed, settings: go, structures, blocks18, biomes18, biomes263 }));
  }
  if (wt === 'debug') {
    return simpleAdapter(createDebug263({ seed, structures, blocks18 }));
  }
  const fixedBiome = wt === 'singleBiome' ? resolveFixedBiome263(go, biomes263) : null;

  // Engine window: this engine has y 0..255 and drops everything below 0 and
  // above 255 anyway, so sample only that slice. Density is sampled at absolute
  // world y, so rows y >= 0 are identical to the full -64..320 pass; the pass
  // is just 2/3 cheaper (measured 481 ms -> ~300 ms per chunk).
  let src = data.settings;
  if (wt === 'largeBiomes') {
    src = variantNoiseSettings263(src, 'minecraft:overworld_large_biomes', data.density);
  } else if (wt === 'amplified') {
    src = variantNoiseSettings263(src, 'minecraft:overworld_amplified', data.density);
  }
  const engineWindow = opts.engineWindow === true;
  const settings = normalizeNoiseSettings(engineWindow ? {
    ...src,
    noise: { ...(src.noise || {}), min_y: 0, height: 256 },
  } : src);
  const minY = settings.noise.minY | 0;
  const height = settings.noise.height | 0;

  // Block-state conversion in Rust (state id -> 1.8 cell, biome map).
  // ?convert=js (or a missing table/core) keeps the JS convert below.
  const wasmConvert = (convertPath !== 'js' && convertBin)
    ? createWasmConvert263({ tables: convertBin, minY, height, yOffset })
    : null;

  // Shared terrain cache: generateDecoratedChunk asks for its 5x5 terrain area
  // on every call (via `opts.terrainProvider`), so neighbouring chunks reuse
  // almost all of it. Without this a single chunk costs ~10 s of terrain work.
  const terrain = new Map();
  // Terrain ring cache. Sharing covers cross-worker misses, but a worker that
  // evicts a chunk it just built rebuilds it locally. One worker sees a 6x6
  // decorated tile plus the fast-streamed area around it (~256 chunks), so the
  // cache holds that working set: 160 made the fast path evict decoration
  // terrain and left 2.15 builds per decorated chunk, 288 holds the set.
  const TERRAIN_MAX = 288;
  // Counters for the page profiler: how many terrain chunks a decorated chunk
  // really builds, and how long those builds take. A ring that is already
  // cached costs nothing here, which is how the page reaches the node numbers.
  const pstats = prof || null;
  if (pstats) { pstats.terrainN = 0; pstats.convert = 0; }
  // Terrain this worker built and has not handed to the pool yet. Each entry
  // is a COPY of the freshly generated terrain, taken before any decoration
  // write reaches it: the terrain cache below is mutated by feature spills, so
  // only this pre-decoration snapshot is safe to give another worker. A
  // received chunk is only ever used on a cache miss (where this worker would
  // otherwise build the same clean chunk), which keeps every decorated chunk
  // byte-identical to the single-worker path.
  let terrainBuilt = [];
  const terrainFor = (cx, cz) => {
    const k = cx + ',' + cz;
    let c = terrain.get(k);
    if (c) { terrain.delete(k); terrain.set(k, c); return c; }
    if (takeRemoteTerrain) {
      c = takeRemoteTerrain(cx, cz);
      if (c) {
        if (prof) { prof.remoteN = (prof.remoteN || 0) + 1; }
        terrain.set(k, c);
        if (terrain.size > TERRAIN_MAX) terrain.delete(terrain.keys().next().value);
        return c;
      }
    }
    const t0 = prof ? nowMs() : 0;
    c = gen.generateChunk(cx, cz);
    if (prof) { prof.terrainN++; }
    terrain.set(k, c);
    if (terrain.size > TERRAIN_MAX) terrain.delete(terrain.keys().next().value);
    if (terrainShare) {
      terrainBuilt.push({ cx, cz, blocks: c.blocks.slice(), biomes: c.biomes, minY: c.minY, height: c.height });
      if (terrainBuilt.length > 32) terrainBuilt.shift();
    }
    void t0;
    return c;
  };

  const gen = createGenerator263({
    seed,
    settings,
    density: toMap(data.density),
    noise: toMap(data.noise),
    rules: toMap(data.rules),
    conditions: toMap(data.conditions),
    carvers: toMap(data.carvers),
    features: toMap(data.features),
    placed: toMap(data.placed),
    providers: toMap(data.providers),
    featureTags: toMap(data.featureTags),
    biomeTags: toMap(data.biomeTags, (v) => new Set(v)),
    featureOrder: data.featureOrder,
    biomeFeatures: data.featureOrder && data.featureOrder.biomeFeatures,
    biomeParameters: data.biomeParameters,
    blocks: blocks263,
    biomes: biomes263,
    fixedBiome,
    spawnChunk: [0, 0],
    terrainProvider: terrainFor,
    structures: structures ? { biomeTags: toMap(data.biomeTags, (v) => new Set(v)) } : null,
    prof, densityPath, terrainPath, terrainTables: terrainBin, carvePath,
    featuresPath, featureTables: featureBin, featureProf: opts.featureProf || null,
    structuresPath, structureTables: structureBin,
    structures2Path, structure2Tables: structure2Bin,
    templatePaintPack: opts.templatePaintPack || null,
    beardifier: opts.beardifier,
  });
  const stats = { decorated: 0, terrainOnly: 0, featureErrors: 0, lastError: null };

  // Template pass side-channel records (block entities, chests, spawners and
  // entities painted from real 26.3 templates) travel on the chunk result.
  const templateExtras = (raw) => ({
    structureBlockEntities: raw.structureBlockEntities || [],
    structureChests: raw.structureChests || [],
    structureSpawners: raw.structureSpawners || [],
    structureEntities: raw.structureEntities || [],
    templateInfo: raw.templateInfo || null,
  });

  // Final chunks, keyed the same way (16 sections + biomes are reused by
  // biomeAt/heightAt and by the server's streaming). Note: generateDecoratedChunk
  // builds its own 5x5 terrain area per call (its `terrainProvider` option is
  // read from the generator's construction opts, not per call), so the first
  // chunk of an area costs the full decoration pass.
  const chunks = new Map();
  const nativeChunks = new Map();
  const CHUNK_MAX = 64;

  const biomeIndexAt = (raw, lx, lz) => {
    const sy = Math.floor((GEN263_SEA_LEVEL - minY) / 16);
    const qy = (GEN263_SEA_LEVEL - minY - sy * 16) >> 2;
    const qx = lx >> 2, qz = lz >> 2;
    const idx = ((sy * 4 + qy) * 4 + qz) * 4 + qx;
    return raw.biomes[idx] ?? 0;
  };

  function convert(raw) {
    if (wasmConvert && wasmConvert.ready) {
      const r = wasmConvert.convert(raw.blocks, raw.biomes);
      if (r) {
        return {
          sections: r.sections, biomes: r.biomes,
          chestLoot: [], spawns: [], tileLoot: [], spawners: [],
          structures: raw.structures || { starts: {}, References: {} },
          ...templateExtras(raw),
        };
      }
    }
    const sections = new Array(24).fill(null);
    const biomes = new Uint8Array(256);
    const yMax = Math.min(ENGINE_MAX_Y, minY + height - 1 + yOffset);
    const yStart = Math.max(GEN263_MIN_Y, minY + yOffset);
    for (let i = 0; i < raw.blocks.length; i++) {
      const cell = raw.blocks[i];
      if (!cell) continue;
      const lx = i & 15, lz = (i >> 4) & 15, yi = i >> 8; // 26.3 y index
      const y = minY + yi + yOffset;
      if (y < yStart || y > yMax) continue;
      const sec = Math.floor((y + 64) / 16), off = ((y + 64) & 15) << 8;
      let s = sections[sec];
      if (!s) s = sections[sec] = new Uint16Array(4096);
      s[off | (lz << 4) | lx] = stateTable[cell] || 0;
    }
    for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
      biomes[lz * 16 + lx] = biomeId18(biomeIndexAt(raw, lx, lz));
    }
    const structures = raw.structures || { starts: {}, References: {} };
    return { sections, biomes, chestLoot: [], spawns: [], tileLoot: [], spawners: [], structures, ...templateExtras(raw) };
  }

  // Native 26.3 conversion: exact global state ids (0..35722) in the same
  // 24-section layout. Uses Rust when ready, else the JS copy below.
  function convertNative(raw) {
    let sections = null;
    if (wasmConvert && wasmConvert.nativeReady) {
      const r = wasmConvert.convertNative(raw.blocks, raw.biomes);
      if (r) sections = r.sections;
    }
    const rawMinY = Number.isFinite(raw.minY) ? raw.minY : minY;
    const rawHeight = Number.isFinite(raw.height) ? raw.height : height;
    if (!sections) {
      sections = new Array(24).fill(null);
      const yMax = Math.min(ENGINE_MAX_Y, rawMinY + rawHeight - 1 + yOffset);
      const yStart = Math.max(GEN263_MIN_Y, rawMinY + yOffset);
      for (let i = 0; i < raw.blocks.length; i++) {
        const cell = raw.blocks[i];
        if (!cell || isAir263(cell)) continue;
        const lx = i & 15, lz = (i >> 4) & 15, yi = i >> 8;
        const y = rawMinY + yi + yOffset;
        if (y < yStart || y > yMax) continue;
        const sec = Math.floor((y + 64) / 16), off = ((y + 64) & 15) << 8;
        let s = sections[sec];
        if (!s) s = sections[sec] = new Uint16Array(4096);
        s[off | (lz << 4) | lx] = cell;
      }
      // Pass 2: inside present sections copy every raw state (air included)
      // so cave_air/void_air ids are preserved exactly.
      for (let i = 0; i < raw.blocks.length; i++) {
        const yi = i >> 8;
        const y = rawMinY + yi + yOffset;
        if (y < yStart || y > yMax) continue;
        const sec = Math.floor((y + 64) / 16);
        const s = sections[sec];
        if (!s) continue;
        s[((y + 64) & 15) << 8 | ((i >> 4) & 15) << 4 | (i & 15)] = raw.blocks[i];
      }
    }
    // Full 4x4x4 native biome grid aligned to the engine's 24-section layout.
    const biomes263 = new Uint8Array(24 * 64);
    const srcBiomes = raw.biomes || new Uint8Array(0);
    const rawSecs = Math.min(24, Math.floor(Math.min(rawHeight, (srcBiomes.length / 64) * 16) / 16));
    for (let rs = 0; rs < rawSecs; rs++) {
      const destSi = ((rawMinY + rs * 16 + 64) >> 4);
      if (destSi < 0 || destSi >= 24) continue;
      biomes263.set(srcBiomes.subarray(rs * 64, rs * 64 + 64), destSi * 64);
    }
    const nativeBiomes = new Uint8Array(256);
    for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
      nativeBiomes[lz * 16 + lx] = raw.biomes ? biomeIndexAt(raw, lx, lz) : 0;
    }
    return {
      sections263: sections, biomes: nativeBiomes, biomes263, nativeBiomes,
      minY, height, stateFormat: 'mc263',
      chestLoot: [], spawns: [], tileLoot: [], spawners: [],
      structures: raw.structures || { starts: {}, References: {} },
      ...templateExtras(raw),
    };
  }

  // Preset generators still build engine cells internally; lift their result
  // into the single native 26.3 shape (real states + 26.3 biome ids).
  function nativeFromLegacy(out, opts = {}) {
    if (!out) return out;
    if (Array.isArray(out.sections263)) return out;
    const sections263 = new Array(24).fill(null);
    for (let s = 0; s < 24; s++) {
      const sec = out.sections && out.sections[s];
      if (!sec) continue;
      const ns = new Uint16Array(4096);
      let any = false;
      for (let i = 0; i < 4096; i++) {
        const cell = sec[i];
        if (!cell) continue;
        const st = blockState263FromCell(cell) | 0;
        ns[i] = st;
        if (st) any = true;
      }
      if (any) sections263[s] = ns;
    }
    const id = opts.biome263Id !== undefined && opts.biome263Id !== null ? (opts.biome263Id | 0) : 41;
    const biomes = new Uint8Array(256).fill(id);
    const biomes263 = new Uint8Array(24 * 64);
    for (let s = 0; s < 24; s++) for (let c = 0; c < 64; c++) biomes263[s * 64 + c] = id;
    const res = { ...out, sections263, biomes, biomes263, nativeBiomes: biomes, stateFormat: 'mc263' };
    delete res.sections;
    return res;
  }

  // Attach the native 26.3 state sections (same raw chunk) to a legacy result
  // so workers/servers can store native data without generating it twice.
  function attachNative(raw, out) {
    if (!out || out.sections263) return out;
    const n = convertNative(raw);
    out.sections263 = n.sections263;
    out.nativeBiomes = n.nativeBiomes;
    out.biomes263 = n.biomes263;
    out.stateFormat = 'mc263';
    delete out.sections;
    return out;
  }

  function genChunk(cx, cz) {
    const k = cx + ',' + cz;
    const hit = chunks.get(k);
    if (hit) return hit;
    let raw;
    try {
      raw = gen.generateDecoratedChunk(cx, cz);
      stats.decorated++;
    } catch (e) {
      // Some 26.3 placed features use providers the feature pipeline does not
      // implement yet (e.g. minecraft:clamped_normal). Keep the world usable:
      // that chunk keeps terrain + caves, and the error is counted here.
      stats.featureErrors++;
      stats.lastError = String((e && e.message) || e);
      raw = terrainFor(cx, cz);
    }
    const tConv = prof ? nowMs() : 0;
    const out = convertNative(raw);
    if (prof) prof.convert += nowMs() - tConv;
    chunks.set(k, out);
    if (chunks.size > CHUNK_MAX) chunks.delete(chunks.keys().next().value);
    return out;
  }

  // Terrain + carvers only (no features, no structures), converted. Height and
  // biome lookups use this so a painted provisional chunk never changes them.
  function terrainOut(cx, cz) {
    const out = convertNative(terrainFor(cx, cz));
    out.fast = true;
    return out;
  }

  // Provisional (fast) chunk: terrain + carvers, plus its full structure on a
  // private copy of the chunk. A chunk that is streamed before its neighbours
  // therefore still shows structures, whatever order chunks generate in.
  function genChunkBase(cx, cz) {
    let raw = terrainFor(cx, cz);
    try {
      // Diagnostic switch for tests: __MC263_FAST_STRUCTS=false skips it.
      const painted = globalThis.__MC263_FAST_STRUCTS === false ? null : gen.generateStructures(cx, cz);
      if (painted) raw = painted;
    } catch (e) {
      stats.featureErrors++;
      stats.lastError = String((e && e.message) || e);
    }
    const tConv = prof ? nowMs() : 0;
    const out = convertNative(raw);
    if (prof) prof.convert += nowMs() - tConv;
    out.fast = true;
    return out;
  }

  // Native-state variants of genChunk/genChunkBase. Same raw chunk, exact
  // 26.3 global state ids; legacy IDs/caches above are untouched.
  function genChunkNative(cx, cz) { return genChunk(cx, cz); }

  function genChunkBaseNative(cx, cz) {
    let raw = terrainFor(cx, cz);
    try {
      const painted = globalThis.__MC263_FAST_STRUCTS === false ? null : gen.generateStructures(cx, cz);
      if (painted) raw = painted;
    } catch (e) {
      stats.featureErrors++;
      stats.lastError = String((e && e.message) || e);
    }
    const tConv = prof ? nowMs() : 0;
    const out = convertNative(raw);
    if (prof) prof.convert += nowMs() - tConv;
    out.fast = true;
    return out;
  }

  function heightAt(x, z) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const ch = terrainOut(cx, cz); // terrain height: decorations only add on top
    const lx = x & 15, lz = z & 15;
    for (let y = ENGINE_MAX_Y; y >= GEN263_MIN_Y; y--) {
      const s = ch.sections263[(y + 64) >> 4];
      if (s && !isAir263(s[((y & 15) << 8) | (lz << 4) | lx])) return y;
    }
    return -1;
  }

  function biomeAt(x, z) {
    const ch = terrainOut(Math.floor(x / 16), Math.floor(z / 16));
    return biomeId18(ch.biomes[(z & 15) * 16 + (x & 15)]);
  }

  // Block id at (x,y,z) from the terrain chunk (1.8 id, water=8/9).
  function blockAt(x, y, z) {
    const ch = terrainOut(Math.floor(x / 16), Math.floor(z / 16));
    const s = ch.sections263[(y + 64) >> 4];
    if (!s) return 0;
    const st = s[((y + 64) & 15) << 8 | (z & 15) << 4 | (x & 15)];
    const name = (blockForState(st) || {}).name;
    if (name === 'water' || name === 'bubble_column') return waterId;
    if (name === 'lava') return lavaId;
    return st ? 1 : 0;
  }

  // Vanilla-style spiral spawn search on the engine surface. Reject water /
  // lava surfaces and walk further out instead of falling back to the origin.
  function findSpawn() {
    const SEA = GEN263_SEA_LEVEL;
    const isWater = (id) => id === 8 || id === 9 || id === 10 || id === 11;
    for (let r = 0; r <= 64; r++) {
      const n = r === 0 ? 1 : 16;
      for (let a = 0; a < n; a++) {
        const x = r === 0 ? 0 : Math.round(Math.cos((a / n) * Math.PI * 2) * r * 16);
        const z = r === 0 ? 0 : Math.round(Math.sin((a / n) * Math.PI * 2) * r * 16);
        const h = heightAt(x, z);
        if (h < SEA - 4 || h > 200) continue; // no open ocean, no clipped peaks
        if (isWater(blockAt(x, h, z))) continue; // never spawn in/on water
        return { x: x + 0.5, y: h + 1, z: z + 0.5 };
      }
    }
    // last resort: any non-water column, or the origin only if it truly passes
    for (let r = 0; r <= 128; r++) {
      const n = r === 0 ? 1 : 16;
      for (let a = 0; a < n; a++) {
        const x = r === 0 ? 0 : Math.round(Math.cos((a / n) * Math.PI * 2) * r * 16);
        const z = r === 0 ? 0 : Math.round(Math.sin((a / n) * Math.PI * 2) * r * 16);
        const h = heightAt(x, z);
        if (h < 1 || h > 319) continue;
        if (isWater(blockAt(x, h, z))) continue;
        return { x: x + 0.5, y: h + 1, z: z + 0.5 };
      }
    }
    return { x: 0.5, y: 64, z: 0.5 };
  }

  return {
    seed, kind: '263', preset: wt, minY, height, seaLevel: GEN263_SEA_LEVEL, yOffset,
    get templateReady() { return hasTemplatePack(); },
    genChunk, genChunkBase, genChunkNative, genChunkBaseNative,
    biomeAt, heightAt, findSpawn,
    monumentNear: () => false,
    nearestStronghold: () => null,
    // for tests/diagnostics
    _raw: () => gen,
    convertInfo: wasmConvert ? wasmConvert.info : {
      used: false, nativeUsed: false,
      error: convertPath === 'js' ? 'js path selected' : 'convert tables missing',
      nativeError: convertPath === 'js' ? 'js path selected' : 'convert tables missing',
    },
    get nativeConvertInfo() {
      return wasmConvert ? {
        ready: wasmConvert.nativeReady,
        used: wasmConvert.info.nativeUsed,
        error: wasmConvert.info.nativeError,
      } : {
        ready: false, used: false,
        error: convertPath === 'js' ? 'js path selected' : 'convert tables missing',
      };
    },
    _convertRaw: convert,
    _convertNativeRaw: convertNative,
    _stats: () => ({ ...stats }),
    _stateTable: stateTable,
    _isAir: isAir263,
    _blockName: (state) => (blockForState(state) || {}).name || null,
    _cacheSize: () => chunks.size,
    _cacheNativeSize: () => nativeChunks.size,
    // Terrain sharing with the page's pool: does this worker already hold the
    // chunk, and hand over the pre-decoration copies it built this job.
    _hasTerrain: (cx, cz) => terrain.has(cx + ',' + cz),
    _drainBuilt: () => { const out = terrainBuilt; terrainBuilt = []; return out; },
    _presetInfo: { worldType: wt, generatorOptions: go, fixedBiome },
  };
}
