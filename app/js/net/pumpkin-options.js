// Map MCJS CreateWorldScreen / world-list options to the options the
// in-tab Pumpkin WASM server accepts. Pure helpers so Node tests can use them.
import { FLAT_PRESETS, SINGLE_BIOMES, GAME_RULES, gameRuleBits } from './pumpkin-options-data.js';

export const PUMPKIN_WORLD_PRESET = Object.freeze({
  normal: 0, flat: 1, large_biomes:2, amplified: 3, single_biome_surface: 4,
  debug_all_block_states: 5, flat_all_dimensions: 6,
});

// MCJS world types -> friend/Pumpkin preset key.
export const WORLD_TYPE_MAP = Object.freeze({
  default: 'normal',
  normal: 'normal',
  flat: 'flat',
  largeBiomes: 'large_biomes',
  large_biomes: 'large_biomes',
  amplified: 'amplified',
  singleBiome: 'single_biome_surface',
  single_biome_surface: 'single_biome_surface',
  debug: 'debug_all_block_states',
  debug_all_block_states: 'debug_all_block_states',
  customized: 'normal', // Pumpkin WASM has no customized-noise preset.
});

export function mapWorldType(worldType) {
  return WORLD_TYPE_MAP[String(worldType || 'default')] || 'normal';
}

// Our 1.8 flat presets use layer strings. Recognise the vanilla presets and
// map them to Pumpkin's flat preset order. Custom strings fall back to the
// closest named preset (classic flat).
const FLAT_HINTS = [
  [/minecraft:water|water/i, 'water_world'],
  [/230\*minecraft:stone/, 'tunnelers_dream'],
  [/snow_layer/, 'snowy_kingdom'],
  [/52\*minecraft:sandstone,8\*minecraft:sand/, 'desert'],
  [/52\*minecraft:sandstone;/, 'redstone_ready'],
  [/2\*minecraft:cobblestone/, 'bottomless_pit'],
  [/59\*minecraft:stone/, 'overworld'],
  [/bedrock,2\*minecraft:dirt,minecraft:grass/, 'classic_flat'],
  [/^3;(?:minecraft:air|)$|the_void/i, 'the_void'],
];

export function mapFlatPreset(entry = {}) {
  const explicit = entry.flatPreset;
  if (typeof explicit === 'string' && FLAT_PRESETS.includes(explicit)) return explicit;
  const text = String(entry.generatorOptions || '');
  for (const [re, id] of FLAT_HINTS) if (re.test(text)) return id;
  return 'classic_flat';
}

// Our single-biome list is larger than Pumpkin's 20-biome table. Map the
// nearest vanilla biome for the entries Pumpkin does not expose.
const BIOME_ALIASES = Object.freeze({
  snowy_taiga: 'taiga',
  flower_forest: 'birch_forest',
  frozen_peaks: 'mountains',
  grove: 'snowy_plains',
  jagged_peaks: 'mountains',
  lush_caves: 'plains',
  dripstone_caves: 'plains',
  mangrove_swamp: 'swamp',
  warm_ocean: 'ocean',
  lukewarm_ocean: 'ocean',
  cold_ocean: 'deep_ocean',
  deep_lukewarm_ocean: 'ocean',
  deep_cold_ocean: 'deep_ocean',
  deep_frozen_ocean: 'deep_ocean',
  frozen_ocean: 'deep_ocean',
  old_growth_birch_forest: 'birch_forest',
  old_growth_pine_taiga: 'taiga',
  old_growth_spruce_taiga: 'taiga',
  snowy_beach: 'snowy_plains',
  snowy_slopes: 'snowy_plains',
  sparse_jungle: 'jungle',
  stony_peaks: 'mountains',
  stony_shore: 'beach',
  sunflower_plains: 'plains',
  windswept_forest: 'forest',
  windswept_hills: 'mountains',
  windswept_gravelly_hills: 'mountains',
  windswept_savanna: 'savanna',
});

export function mapSingleBiome(entry = {}) {
  let name = entry.singleBiome;
  if (!name) {
    name = entry.worldType === 'singleBiome' || entry.worldType === 'single_biome_surface'
      ? entry.generatorOptions : '';
  }
  name = String(name || 'plains').trim().replace(/^minecraft:/, '').replace(/^.*:/, '');
  if (SINGLE_BIOMES.includes(name)) return name;
  if (BIOME_ALIASES[name]) return BIOME_ALIASES[name];
  return 'plains';
}

// Map the rules we have to Pumpkin's 12 boolean rule bits. Rules Pumpkin does
// not expose keep their sane default; our rules stay saved in the world list.
export function mapGameRules(rules = {}) {
  const r = rules && typeof rules === 'object' ? rules : {};
  return {
    advance_time: r.doDaylightCycle ?? true,
    advance_weather: true,
    keep_inventory: !!r.keepInventory,
    mob_griefing: r.mobGriefing ?? true,
    spawn_mobs: r.doMobSpawning ?? true,
    fall_damage: true,
    fire_damage: true,
    drowning_damage: true,
    pvp: true,
    natural_health_regeneration: r.naturalRegeneration ?? true,
    immediate_respawn: false,
    tnt_explodes: true,
  };
}

export function mapGameMode(entry = {}) {
  if (entry.hardcore) return 0;
  if (String(entry.worldType) === 'debug' || entry.gameMode === 'spectator') return 3;
  const gm = entry.gameMode;
  if (gm === 1 || gm === '1' || gm === 'creative') return 1;
  if (gm === 2 || gm === '2' || gm === 'adventure') return 2;
  if (gm === 3 || gm === '3' || gm === 'spectator') return 3;
  return 0;
}

const clamp = (v, lo, hi, def) => {
  const n = Number(v);
  return Math.max(lo, Math.min(hi, Number.isFinite(n) ? Math.trunc(n) : def));
};

// World entry + live client settings -> options passed to the Pumpkin worker.
export function buildPumpkinWorldOptions(entry = {}, game = null, levelDat = null) {
  const settings = (game && game.settings) || {};
  const hardcore = !!entry.hardcore;
  const worldType = mapWorldType(entry.worldType || entry.type);
  const allowCommands = entry.allowCheats !== undefined ? !!entry.allowCheats
    : (entry.allowCommands !== undefined ? !!entry.allowCommands : false);
  const rules = mapGameRules(entry.rules || entry.gameRules || {});
  const world = {
    id: entry.key || entry.id || 'world',
    name: entry.name || 'World',
    seed: String(entry.seed ?? ''),
    gameMode: mapGameMode(entry),
    type: worldType,
    preset: PUMPKIN_WORLD_PRESET[worldType] ?? 0,
    difficulty: clamp(entry.difficulty, 0, 3, 2),
    hardcore,
    allowCommands: worldType === 'debug_all_block_states' ? true : (hardcore ? false : allowCommands),
    bonusChest: !hardcore && worldType !== 'debug_all_block_states' && !!entry.bonusChest,
    generateStructures: entry.generateStructures !== false,
    flatPreset: mapFlatPreset(entry),
    singleBiome: mapSingleBiome(entry),
    gameRules: rules,
    gameRuleBits: gameRuleBits(rules),
    viewDistance: clamp(settings.renderDistance, 2, 32, 8),
    simulationDistance: clamp(settings.simulationDistance, 5, 32, 12),
  };
  if (levelDat) world.levelDat = levelDat instanceof Uint8Array ? levelDat : new Uint8Array(levelDat);
  return world;
}

// Helpers for UI labels and tests.
export function pumpkinRuleSummary(entry = {}) {
  const mapped = mapGameRules(entry.rules || entry.gameRules || {});
  return GAME_RULES.filter(([name]) => mapped[name] !== GAME_RULES.find(([n]) => n === name)[1]).map(([name]) => name);
}
