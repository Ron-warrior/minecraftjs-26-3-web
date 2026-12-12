import { createGenerator263 } from './vanilla26/generator263.js';
import { normalizeNoiseSettings } from './vanilla26/noise-settings.js';
import { initBiomes263, getBiome263, initBlocks263, blockForState, isAir263 } from '../modules/shared.js';

export const GEN263_SEA_LEVEL = 63;
export const GEN263_MIN_Y = -64;
export const GEN263_HEIGHT = 384;
export const ENGINE_MAX_Y = 319;

const waterId = 8, lavaId = 10;

const ID = {
  air: 0, stone: 1, grass: 2, dirt: 3, planks: 5, sand: 12, sandstone: 24,
  gravel: 13, water: waterId, lava: lavaId, log: 17, leaves: 18, glass: 20,
  lapis: 21, wool: 35, gold: 14, iron: 15, coal: 16, redstone: 73, diamond: 56,
  emerald: 129, quartz: 153, clay: 82, snow: 78, ice: 79, snow_block: 80,
  packed_ice: 174, hardened_clay: 172, bricks: 45, stone_bricks: 98, obsidian: 49,
  bedrock: 7, mossy: 48, farmland: 60, gravel_path: 208, mycelium: 110,
  cobweb: 30, podzol: 3, deepslate: 1, tuff: 1, calcite: 1,
};

const NAME_ALIAS = {
  grass_block: 'grass', short_grass: 'tallgrass', tall_grass: 'double_plant',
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

const PREFIXES = ['waxed_', 'exposed_', 'weathered_', 'oxidized_', 'cut_', 'polished_',
  'chiseled_', 'smooth_', 'mossy_', 'cracked_', 'infested_', 'stripped_', 'dead_',
  'potted_', 'snowy_'];

function familyId(name) {
  const n = name.replace(/^minecraft:/, '');
  if (n === 'air' || n === 'cave_air' || n === 'void_air') return ID.air;
  if (n.includes('water') && !n.includes('waterlogged')) return ID.water;
  if (n.includes('lava')) return ID.lava;
  if (/deepslate|tuff|calcite|dripstone|amethyst|andesite|diorite|granite/.test(n)) {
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
  if (n.includes('coral') || n.includes('kelp') || n.includes('seagrass') || n.includes('vine') || n.includes('flower') || n.includes('sapling') || n.includes('tallgrass') || n.includes('fern') || n.includes('bush') || n.includes('lichen') || n.includes('roots') || n.includes('sprouts')) return ID.air;
  return ID.stone;
}

function buildStateTable(blocks263, blocks18) {
  const byName = new Map();
  for (let i = 0; i < blocks18.length; i++) {
    const b = blocks18[i];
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
    return -1;
  };
  for (const b of blocks263.blocks) {
    const id = resolveName(b.name);
    const engine = id >= 0 ? id : familyId(b.name);
    if (id >= 0) mapped++; else fallback++;
    const cell = (engine << 4) & 0xffff;
    for (let s = b.minStateId; s <= b.maxStateId; s++) table[s] = cell;
  }
  return { table, mapped, fallback };
}

function buildBiomeMap(biomes18, biomes263) {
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

export async function loadGen263Data(assets) {
  if (!assets || typeof assets.data !== 'function') throw new Error('gen263: no asset source');
  return assets.data('gen263');
}

export function createGenerator263Adapter(opts) {
  const { seed, data, blocks263, biomes263, biomes18, blocks18, yOffset = 0, structures = true } = opts || {};
  if (!data) throw new Error('gen263: missing data pack (app/data/gen263.json)');
  if (!blocks263 || !biomes263) throw new Error('gen263: missing 26.3 block/biome tables');
  if (!biomes18 || !blocks18) throw new Error('gen263: missing 1.8 block/biome tables');

  initBiomes263(biomes263);
  initBlocks263(blocks263);
  const biomeId18 = buildBiomeMap(biomes18, biomes263);
  const { table: stateTable } = buildStateTable(blocks263, blocks18);

  const src = data.settings;
  const engineWindow = opts.engineWindow === true;
  const settings = normalizeNoiseSettings(engineWindow ? {
    ...src,
    noise: { ...(src.noise || {}), min_y: 0, height: 256 },
  } : src);
  const minY = settings.noise.minY | 0;
  const height = settings.noise.height | 0;

  const terrain = new Map();
  const TERRAIN_MAX = 160;
  const terrainFor = (cx, cz) => {
    const k = cx + ',' + cz;
    let c = terrain.get(k);
    if (c) { terrain.delete(k); terrain.set(k, c); return c; }
    c = gen.generateChunk(cx, cz);
    terrain.set(k, c);
    if (terrain.size > TERRAIN_MAX) terrain.delete(terrain.keys().next().value);
    return c;
  };

  const gen = createGenerator263({
    seed, settings,
    density: toMap(data.density), noise: toMap(data.noise),
    rules: toMap(data.rules), conditions: toMap(data.conditions),
    carvers: toMap(data.carvers), features: toMap(data.features),
    placed: toMap(data.placed), providers: toMap(data.providers),
    featureTags: toMap(data.featureTags),
    biomeTags: toMap(data.biomeTags, (v) => new Set(v)),
    featureOrder: data.featureOrder,
    biomeFeatures: data.featureOrder && data.featureOrder.biomeFeatures,
    biomeParameters: data.biomeParameters,
    blocks: blocks263, biomes: biomes263,
    spawnChunk: [0, 0], terrainProvider: terrainFor,
    structures: structures ? { biomeTags: toMap(data.biomeTags, (v) => new Set(v)) } : null,
  });
  const stats = { decorated: 0, terrainOnly: 0, featureErrors: 0, lastError: null };

  const chunks = new Map();
  const CHUNK_MAX = 64;

  const biomeIndexAt = (raw, lx, lz) => {
    const sy = Math.floor((GEN263_SEA_LEVEL - minY) / 16);
    const qy = (GEN263_SEA_LEVEL - minY - sy * 16) >> 2;
    const qx = lx >> 2, qz = lz >> 2;
    const idx = ((sy * 4 + qy) * 4 + qz) * 4 + qx;
    return raw.biomes[idx] ?? 0;
  };

  function convert(raw) {
    const sections = new Array(24).fill(null);
    const biomes = new Uint8Array(256);
    const yMax = Math.min(ENGINE_MAX_Y, minY + height - 1 + yOffset);
    const yStart = Math.max(GEN263_MIN_Y, minY + yOffset);
    for (let i = 0; i < raw.blocks.length; i++) {
      const cell = raw.blocks[i];
      if (!cell) continue;
      const lx = i & 15, lz = (i >> 4) & 15, yi = i >> 8;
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
    return { sections, biomes, chestLoot: [], spawns: [], tileLoot: [], spawners: [] };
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
      stats.featureErrors++;
      stats.lastError = String((e && e.message) || e);
      raw = terrainFor(cx, cz);
    }
    const out = convert(raw);
    chunks.set(k, out);
    if (chunks.size > CHUNK_MAX) chunks.delete(chunks.keys().next().value);
    return out;
  }

  function genChunkBase(cx, cz) {
    const out = convert(terrainFor(cx, cz));
    out.fast = true;
    return out;
  }

  function heightAt(x, z) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const ch = genChunkBase(cx, cz);
    const lx = x & 15, lz = z & 15;
    for (let y = ENGINE_MAX_Y; y >= GEN263_MIN_Y; y--) {
      const s = ch.sections[(y + 64) >> 4];
      if (s && s[((y & 15) << 8) | (lz << 4) | lx]) return y;
    }
    return -1;
  }

  function biomeAt(x, z) {
    const ch = genChunkBase(Math.floor(x / 16), Math.floor(z / 16));
    return ch.biomes[(z & 15) * 16 + (x & 15)];
  }

  function blockAt(x, y, z) {
    const ch = genChunkBase(Math.floor(x / 16), Math.floor(z / 16));
    const s = ch.sections[(y + 64) >> 4];
    if (!s) return 0;
    return (s[((y + 64) & 15) << 8 | (z & 15) << 4 | (x & 15)] >> 4) | 0;
  }

  function findSpawn() {
    const SEA = GEN263_SEA_LEVEL;
    const isWater = (id) => id === 8 || id === 9 || id === 10 || id === 11;
    for (let r = 0; r <= 64; r++) {
      const n = r === 0 ? 1 : 16;
      for (let a = 0; a < n; a++) {
        const x = r === 0 ? 0 : Math.round(Math.cos((a / n) * Math.PI * 2) * r * 16);
        const z = r === 0 ? 0 : Math.round(Math.sin((a / n) * Math.PI * 2) * r * 16);
        const h = heightAt(x, z);
        if (h < SEA - 4 || h > 200) continue;
        if (isWater(blockAt(x, h, z))) continue;
        return { x: x + 0.5, y: h + 1, z: z + 0.5 };
      }
    }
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
    seed, kind: '263', minY, height, seaLevel: GEN263_SEA_LEVEL, yOffset,
    genChunk, genChunkBase, biomeAt, heightAt, findSpawn,
    monumentNear: () => false, nearestStronghold: () => null,
    _raw: () => gen, _stats: () => ({ ...stats }),
    _stateTable: stateTable, _isAir: isAir263,
    _blockName: (state) => (blockForState(state) || {}).name || null,
    _cacheSize: () => chunks.size,
  };
}
