// tint263.js — native 26.3 biome tint colours.
//
// 26.3 tint sources read the biome's data-driven effects: explicit
// `grass_color` / `foliage_color` / `dry_foliage_color` / `water_color`, a
// `grass_color_modifier` (swamp noise, dark forest darkening), or the shared
// grass/foliage colormaps sampled by the biome's temperature and downfall.
// Both the native 26.3 mesher and the live legacy mesher (when the world
// carries native 26.3 biome ids) use these colours; the 1.8 palette in
// world/biomes.js is fallback only, for columns or worlds with no 26.3 biome.

import { getBiome263 } from '../world/biomes263.js';
import { biomeInfoNoise } from '../world/biome-info-noise.js';

let grassMap = null;
let foliageMap = null;

export function initTint263(grassPixels, foliagePixels) {
  grassMap = grassPixels || null;
  foliageMap = foliagePixels || null;
  return api;
}

function sample(map, temp, rain) {
  if (!map) return 0x7fb238;
  // Biome climate fields are Java floats before colormap index arithmetic.
  temp = Math.min(1, Math.max(0, Math.fround(temp)));
  rain = Math.min(1, Math.max(0, Math.fround(rain))) * temp;
  const i = ((1 - temp) * 255) | 0;
  const j = ((1 - rain) * 255) | 0;
  const k = ((j << 8) | i) * 4;
  return (map[k] << 16) | (map[k + 1] << 8) | map[k + 2];
}

// Vanilla Biome.getGrassColor(x, z): data override first, then the colormap
// with the biome's grass colour modifier.
export function grassColor263(id, x = 0, z = 0) {
  const b = getBiome263(id);
  if (!b) return 0x7fb238;
  const e = b.effects || {};
  const modifier = e.grass_color_modifier;
  if (modifier === 'swamp') return biomeInfoNoise(x * 0.0225, z * 0.0225) < -0.1 ? 0x4c763c : 0x6a7039;
  let c = e.grass_color !== undefined ? e.grass_color : sample(grassMap, b.temperature, b.rainfall);
  if (modifier === 'dark_forest') c = ((c & 0xfefefe) + 0x28340a) >> 1;
  return c;
}

export function foliageColor263(id) {
  const b = getBiome263(id);
  if (!b) return 0x48b518;
  const e = b.effects || {};
  return e.foliage_color !== undefined ? e.foliage_color : sample(foliageMap, b.temperature, b.rainfall);
}

export function dryFoliageColor263(id) {
  const b = getBiome263(id);
  if (!b) return 0x9e814d;
  const e = b.effects || {};
  return e.dry_foliage_color !== undefined ? e.dry_foliage_color : foliageColor263(id);
}

export function waterColor263(id) {
  const b = getBiome263(id);
  const e = b && b.effects;
  return e && e.water_color !== undefined ? e.water_color : 0x3f76e4;
}

const api = { initTint263, grassColor263, foliageColor263, dryFoliageColor263, waterColor263 };
export default api;
