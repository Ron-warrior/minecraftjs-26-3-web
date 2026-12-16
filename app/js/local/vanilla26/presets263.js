// vanilla26/presets263.js — Create New World world-type presets for the 26.3
// generator: flat (superflat), single biome, large biomes, amplified and debug.
//
// The default / large-biomes / amplified noise presets all live in the same
// 26.3 datapack JSON (density_function has overworld_amplified/* and
// overworld_large_biomes/* roots); this module rewrites the root references in
// a copy of the overworld noise settings so the existing generator can run the
// preset without touching the default graph.
import { FLAT_BLOCKS } from '../vanilla/flatblocks.js';

export const WORLD_TYPES_263 = [
  'default', 'flat', 'largeBiomes', 'amplified', 'singleBiome', 'debug',
];

// Server/UI spellings (including the 1.8 ids and 26.3 folder names) -> the
// canonical names the adapter uses internally.
export function normalizeWorldType263(t) {
  const s = String(t == null ? '' : t).trim();
  switch (s) {
    case '': case 'default': case 'normal': case 'customized': return 'default';
    case 'flat': case 'superflat': case 'minecraft:flat': return 'flat';
    case 'largeBiomes': case 'large_biomes': case 'largebiomes':
    case 'minecraft:large_biomes': return 'largeBiomes';
    case 'amplified': case 'minecraft:amplified': return 'amplified';
    case 'singleBiome': case 'single_biome': case 'singlebiome':
    case 'single_biome_surface': case 'minecraft:single_biome_surface':
      return 'singleBiome';
    case 'debug': case 'debug_all_block_states':
    case 'minecraft:debug_all_block_states': return 'debug';
    default: return 'default';
  }
}

function hasDensity(density, id) {
  if (!density) return false;
  if (typeof density.has === 'function') return density.has(id);
  return Object.prototype.hasOwnProperty.call(density, id);
}

function remapRootString(s, prefix, density) {
  if (typeof s !== 'string' || !s.startsWith('minecraft:overworld/')) return s;
  const cand = prefix + s.slice('minecraft:overworld'.length);
  return hasDensity(density, cand) ? cand : s;
}

function remapRootsDeep(o, prefix, density) {
  if (typeof o === 'string') return remapRootString(o, prefix, density);
  if (Array.isArray(o)) return o.map((v) => remapRootsDeep(v, prefix, density));
  if (o && typeof o === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(o)) out[k] = remapRootsDeep(v, prefix, density);
    return out;
  }
  return o;
}

const DEFAULT_ROUTER = {
  chunk_surface_level: 'minecraft:overworld/preliminary_surface_level',
  continents: 'minecraft:overworld/continents',
  depth: 'minecraft:overworld/depth',
  erosion: 'minecraft:overworld/erosion',
  final_density: 'minecraft:overworld/final_density',
  ridges: 'minecraft:overworld/ridges',
  temperature: 'minecraft:overworld/temperature',
  vegetation: 'minecraft:overworld/vegetation',
};

// Copy overworld noise settings and point every root reference that has a
// variant density function at the variant (overworld_amplified/* or
// overworld_large_biomes/*). Missing roots stay on the overworld graph, which
// is exactly how the 26.3 variant noise_settings are wired.
export function variantNoiseSettings263(base, prefix, density) {
  if (!base || typeof base !== 'object') return base;
  const out = JSON.parse(JSON.stringify(base));
  out.noise_router = remapRootsDeep(base.noise_router || DEFAULT_ROUTER, prefix, density);
  if (base.aquifers && typeof base.aquifers === 'object') {
    out.aquifers = remapRootsDeep(base.aquifers, prefix, density);
  }
  if (Array.isArray(base.debug_functions)) {
    out.debug_functions = base.debug_functions.map((d) => ({
      ...d,
      function: remapRootsDeep(d.function, prefix, density),
    }));
  }
  return out;
}

// Resolve a Single Biome choice: accepts 'minecraft:desert', 'desert', a
// numeric 26.3 id, or JSON like {"biome":"minecraft:desert"}.
export function resolveFixedBiome263(value, biomes263) {
  const list = Array.isArray(biomes263) ? biomes263 : (biomes263 && biomes263.biomes) || [];
  let v = value;
  if (v && typeof v === 'object') v = v.biome !== undefined ? v.biome : (v.id !== undefined ? v.id : v.name);
  if (typeof v === 'string') {
    const s = v.trim();
    if (s.startsWith('{')) {
      try { const j = JSON.parse(s); v = j.biome !== undefined ? j.biome : (j.id !== undefined ? j.id : j.name); }
      catch { /* keep string */ }
    } else if (/^\d+$/.test(s)) v = parseInt(s, 10);
    else v = s;
  }
  let found = null;
  if (typeof v === 'number' && Number.isFinite(v)) {
    found = list.find((b) => (b.id | 0) === (v | 0)) || null;
  } else if (typeof v === 'string') {
    const bare = v.replace(/^minecraft:/, '');
    found = list.find((b) => b.name === bare || b.name === v) || null;
  }
  if (!found) found = list.find((b) => b.name === 'plains') || list[0] || null;
  if (!found) return null;
  return { id: found.id | 0, name: 'minecraft:' + found.name, bare: found.name };
}

// ---- flat -----------------------------------------------------------------
// Parse the version-3 flat string used by the existing Customize screen
// (3;layers;biome;features), or the numeric version. The modern 26.3 flat
// world starts at min_y = -64, so layers are stacked upward from y = -64.
const FLAT_ALIASES = {
  'minecraft:grass_block': 'minecraft:grass',
  'minecraft:grass_path': 'minecraft:grass_path',
  'minecraft:grass': 'minecraft:grass',
  'minecraft:stone': 'minecraft:stone',
  'minecraft:dirt': 'minecraft:dirt',
  'minecraft:bedrock': 'minecraft:bedrock',
  'minecraft:sand': 'minecraft:sand',
  'minecraft:gravel': 'minecraft:gravel',
  'minecraft:sandstone': 'minecraft:sandstone',
  'minecraft:stonebrick': 'minecraft:stonebrick',
  'minecraft:stone_bricks': 'minecraft:stonebrick',
  'minecraft:planks': 'minecraft:planks',
  'minecraft:log': 'minecraft:log',
  'minecraft:leaves': 'minecraft:leaves',
  'minecraft:glass': 'minecraft:glass',
  'minecraft:water': 'minecraft:water',
  'minecraft:flowing_water': 'minecraft:flowing_water',
  'minecraft:lava': 'minecraft:lava',
  'minecraft:flowing_lava': 'minecraft:flowing_lava',
  'minecraft:snow_layer': 'minecraft:snow_layer',
  'minecraft:snow': 'minecraft:snow_layer',
  'minecraft:mycelium': 'minecraft:mycelium',
  'minecraft:air': 'minecraft:air',
};

const FLAT_DEFAULT_LAYERS = [
  { block: 'minecraft:bedrock', count: 1 },
  { block: 'minecraft:dirt', count: 2 },
  { block: 'minecraft:grass', count: 1 },
];

function resolveFlatBlock(token) {
  let name = String(token || '').trim();
  if (!name) return null;
  if (/^\d+$/.test(name)) {
    const id = parseInt(name, 10);
    return { id, meta: 0 };
  }
  let meta = 0;
  const parts = name.split(':');
  // 26.3 flat strings may carry blockstate properties; ignore them for 1.8 ids.
  name = parts.slice(0, 2).join(':');
  if (!name.startsWith('minecraft:')) name = 'minecraft:' + name;
  const alias = FLAT_ALIASES[name] || name;
  let id = FLAT_BLOCKS[alias];
  if (id === undefined) {
    // allow a plain numeric meta suffix like minecraft:wool:14
    const m = /^(.*):(\d+)$/.exec(name);
    if (m) {
      const base = m[1].startsWith('minecraft:') ? m[1] : 'minecraft:' + m[1];
      id = FLAT_BLOCKS[FLAT_ALIASES[base] || base];
      meta = parseInt(m[2], 10) & 15;
    }
  }
  if (id === undefined) id = 1; // unknown modern block -> stone (closest 1.8 solid)
  return { id, meta };
}

function flatLayersFromString(s) {
  const raw = String(s == null ? '' : s).trim();
  if (!raw) return FLAT_DEFAULT_LAYERS.map((l) => ({ ...l }));
  const parts = raw.split(';');
  let version = 3;
  let layerPart = parts[0];
  let biomePart = null;
  if (parts.length > 1) {
    version = parseInt(parts[0], 10);
    if (!Number.isFinite(version)) version = 3;
    layerPart = parts[1] || '';
    biomePart = parts[2] || null;
  }
  const layers = [];
  for (const tokRaw of String(layerPart).split(',')) {
    const tok = tokRaw.trim();
    if (!tok) continue;
    const sep = version >= 3 ? '*' : 'x';
    const a = tok.split(sep);
    let count = 1, blockTok = tok;
    if (a.length === 2) {
      const n = parseInt(a[0], 10);
      if (Number.isFinite(n) && n > 0) { count = n; blockTok = a.slice(1).join(sep); }
    } else if (version < 3 && a.length === 2) {
      count = parseInt(a[0], 10) || 1; blockTok = a[1];
    }
    const b = resolveFlatBlock(blockTok);
    if (!b) continue;
    layers.push({ id: b.id | 0, meta: b.meta | 0, count: Math.max(1, Math.min(384, count | 0)) });
  }
  if (!layers.length) return FLAT_DEFAULT_LAYERS.map((l) => ({ ...l }));
  const out = { layers, biomePart };
  return out;
}

function resolveFlatBiome(biomePart, biomes18, biomes263) {
  const list263 = Array.isArray(biomes263) ? biomes263 : (biomes263 && biomes263.biomes) || [];
  if (biomePart != null && String(biomePart).trim() !== '') {
    const s = String(biomePart).trim();
    if (/^\d+$/.test(s)) {
      const n = parseInt(s, 10);
      // Flat strings from this project's editor use 1.8 biome ids.
      const b18 = (biomes18 || []).find((b) => (b.id | 0) === n);
      if (b18) {
        const bare = String(b18.name || '').replace(/^minecraft:/, '');
        const hit = list263.find((b) => b.name === bare || b.name === s);
        if (hit) return hit;
      }
      const hit263 = list263.find((b) => (b.id | 0) === n);
      if (hit263) return hit263;
    } else {
      const bare = s.replace(/^minecraft:/, '');
      const hit = list263.find((b) => b.name === bare) || list263.find((b) => b.name === s);
      if (hit) return hit;
    }
  }
  return list263.find((b) => b.name === 'plains') || list263[0] || { id: 41, name: 'plains' };
}

/**
 * 26.3 flat / superflat generator. Returns the same chunk shape as gen263.js
 * and direct biomeAt/heightAt/findSpawn helpers (1.8 biome ids for the engine).
 */
export function createFlat263(opts) {
  const { seed, settings, structures, blocks18, biomes18, biomes263 } = opts || {};
  const parsedRaw = flatLayersFromString(settings);
  const layerList = Array.isArray(parsedRaw) ? parsedRaw : parsedRaw.layers;
  const biomePart = Array.isArray(parsedRaw) ? null : parsedRaw.biomePart;
  const biome263 = resolveFlatBiome(biomePart, biomes18, biomes263);
  const biome263Id = biome263 ? (biome263.id | 0) : 41;
  const biome18Id = (() => {
    const bare = biome263 && biome263.name ? biome263.name.replace(/^minecraft:/, '') : 'plains';
    const b18 = (biomes18 || []).find((b) => b.name === bare)
      || (biomes18 || []).find((b) => b.name === 'plains');
    return b18 ? (b18.id | 0) : 1;
  })();

  // Layer stack from y=-64 upward. Air layers stay zero.
  const col = new Uint16Array(384);
  let y = -64;
  let topY = -65;
  for (const L of layerList) {
    if (L.block) {
      const b = resolveFlatBlock(L.block);
      if (!b) continue;
      L.id = b.id | 0; L.meta = b.meta | 0; L.count = L.count | 0;
    }
    const state = L.id === 0 ? 0 : ((L.id << 4) | (L.meta & 15));
    for (let i = 0; i < L.count; i++, y++) {
      if (y < -64 || y > 319) continue;
      col[y + 64] = state;
      if (state !== 0) topY = y;
    }
  }
  if (topY < -64) topY = -64;
  const topLayerY = topY;

  // Build a per-section template once, then copy per chunk so edits in one
  // chunk never leak into another.
  const sectionTemplate = new Array(24).fill(null);
  for (let sy = 0; sy < 24; sy++) {
    let any = false;
    for (let iy = 0; iy < 16 && !any; iy++) if (col[sy * 16 + iy]) any = true;
    if (!any) continue;
    const sec = new Uint16Array(4096);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const base = (lz << 4) | lx;
        for (let iy = 0; iy < 16; iy++) {
          const v = col[sy * 16 + iy];
          if (v) sec[(iy << 8) | base] = v;
        }
      }
    }
    sectionTemplate[sy] = sec;
  }
  const biomeArr = new Uint8Array(256).fill(biome18Id);
  const cache = new Map();
  const CHUNK_MAX = 64;
  const encode = (state) => ({ state, biome263Id, biome18Id });
  void encode;

  function makeChunk(cx, cz) {
    const k = cx + ',' + cz;
    let c = cache.get(k);
    if (c) return c;
    const sections = new Array(24).fill(null);
    for (let sy = 0; sy < 24; sy++) if (sectionTemplate[sy]) sections[sy] = sectionTemplate[sy].slice();
    c = {
      sections,
      biomes: biomeArr.slice(),
      chestLoot: [], spawns: [], tileLoot: [], spawners: [],
      structures: { starts: {}, References: {} },
      cx, cz,
    };
    cache.set(k, c);
    if (cache.size > CHUNK_MAX) cache.delete(cache.keys().next().value);
    return c;
  }

  function heightAt(x, z) { void x; void z; return topLayerY; }
  function biomeAt(x, z) { void x; void z; return biome18Id; }
  function findSpawn() { return { x: 8.5, y: topLayerY + 1, z: 8.5 }; }

  return {
    kind: 'flat', genChunk: makeChunk, genChunkBase: makeChunk,
    biomeAt, heightAt, findSpawn,
    biome263Id, biome18Id, topY: topLayerY,
    structures: structures !== false,
    // Terrain sharing: flat chunks are trivial and deterministic, so workers
    // never need to ask the page for neighbours.
    _hasTerrain: () => true,
    _drainBuilt: () => [],
    _cacheSize: () => cache.size,
    _raw: () => ({
      densityInfo: { used: false, error: 'flat preset' },
      terrainInfo: { used: false, error: 'flat preset' },
      featuresInfo: { used: false, error: 'flat preset' },
      structuresInfo: { used: false, error: 'flat preset' },
      flat: { biome263Id, biome18Id, topY: topLayerY },
    }),
  };
}

// ---- debug ----------------------------------------------------------------
// 26.3 debug_all_block_states uses a DebugLevelSource grid instead of noise
// terrain. The 1.8 engine has a smaller block palette, so this builds the
// closest real equivalent: a barrier floor at y=-64 and a 3D lattice of the
// engine's block ids above it, with air between the grid cells. The world is
// normally played in Spectator mode.
export function createDebug263(opts) {
  const { blocks18 } = opts || {};
  const palette = [];
  const seen = new Set();
  for (const b of blocks18 || []) {
    const id = b && b.id !== undefined ? b.id | 0 : -1;
    if (id <= 0 || id >= 256 || seen.has(id)) continue;
    if (String(b.name || '').includes('air')) continue;
    seen.add(id);
    palette.push(id);
  }
  if (!palette.length) palette.push(1, 2, 3, 7);
  const barrierId = (blocks18 || []).find((b) => b && b.name === 'barrier');
  const barrier = barrierId && barrierId.id >= 0 && barrierId.id < 256 ? barrierId.id : 7;
  const TOP_Y = 255;
  const cache = new Map();
  const CHUNK_MAX = 64;

  function makeChunk(cx, cz) {
    const k = cx + ',' + cz;
    let c = cache.get(k);
    if (c) return c;
    const sections = new Array(24).fill(null);
    const getSec = (sy) => sections[sy] || (sections[sy] = new Uint16Array(4096));
    // y=-64: barrier floor
    {
      const sec = getSec(0);
      const st = (barrier << 4) & 0xffff;
      for (let i = 0; i < 4096; i++) sec[i] = st;
    }
    for (let y = -63; y <= TOP_Y; y++) {
      const sy = (y + 64) >> 4;
      const iy = (y + 64) & 15;
      const sec = getSec(sy);
      const layer = y + 64;
      for (let lz = 0; lz < 16; lz++) {
        for (let lx = 0; lx < 16; lx++) {
          // every other block on x and z makes the classic debug grid; air is
          // the default zero cell between the grid blocks.
          if ((lx & 1) || (lz & 1)) continue;
          const idx = (layer * 4 + (lx >> 1) + (lz >> 1) * 8) % palette.length;
          const id = palette[idx] & 0xfff;
          sec[(iy << 8) | (lz << 4) | lx] = (id << 4) & 0xffff;
        }
      }
    }
    c = {
      sections,
      biomes: new Uint8Array(256).fill(1), // plains (1.8 id)
      chestLoot: [], spawns: [], tileLoot: [], spawners: [],
      structures: { starts: {}, References: {} },
      cx, cz,
    };
    cache.set(k, c);
    if (cache.size > CHUNK_MAX) cache.delete(cache.keys().next().value);
    return c;
  }

  function heightAt(x, z) {
    // Top layer is y=255; only even/even lattice cells hold blocks above the
    // barrier floor at y=-64.
    const lx = ((x % 16) + 16) % 16, lz = ((z % 16) + 16) % 16;
    return ((lx & 1) || (lz & 1)) ? -64 : TOP_Y;
  }
  function biomeAt() { return 1; }
  function findSpawn() { return { x: 8.5, y: TOP_Y + 1, z: 8.5 }; }

  return {
    kind: 'debug', genChunk: makeChunk, genChunkBase: makeChunk,
    biomeAt, heightAt, findSpawn,
    topY: TOP_Y,
    _hasTerrain: () => true,
    _drainBuilt: () => [],
    _cacheSize: () => cache.size,
    _raw: () => ({
      densityInfo: { used: false, error: 'debug preset' },
      terrainInfo: { used: false, error: 'debug preset' },
      featuresInfo: { used: false, error: 'debug preset' },
      structuresInfo: { used: false, error: 'debug preset' },
      debug: { palette: palette.length, topY: TOP_Y },
    }),
  };
}
