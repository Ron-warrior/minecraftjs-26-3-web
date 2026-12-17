// map-colours263.js — biome-tinted map pixel colours for the live map path.
//
// Minecraft maps store a MapColor base index plus a 2-bit shade. For 26.3
// worlds the server additionally keeps the exact base RGB per pixel so grass,
// foliage and water copy the biome's 26.3 effects (grass_color/foliage_color/
// water_color, swamp/dark_forest modifier or the shared colormaps) instead of
// the fixed 1.8 MapColor swatches. The legacy base-index palette stays as the
// fallback when a chunk has no 26.3 biome column.
//
// Worker/server-safe: only depends on the 26.3 biome tint helpers.

import { grassColor263, foliageColor263, waterColor263 } from '../render/tint263.js';

// Vanilla 1.8.9 MapColor base colours (r, g, b), same order as the client
// renderer palette. Index 0 = transparent/skip.
export const MAP_BASE_COLORS = [
  [0, 0, 0], [127, 178, 56], [247, 233, 163], [199, 199, 199], [255, 0, 0],
  [160, 160, 255], [167, 167, 167], [0, 124, 0], [255, 255, 255], [164, 168, 184],
  [151, 109, 77], [112, 112, 112], [64, 64, 255], [143, 119, 72], [255, 252, 245],
  [216, 127, 51], [178, 76, 216], [102, 153, 216], [229, 229, 51], [127, 204, 25],
  [242, 127, 165], [76, 76, 76], [153, 153, 153], [76, 127, 153], [127, 63, 178],
  [51, 76, 178], [102, 76, 51], [102, 127, 51], [153, 51, 51], [25, 25, 25],
  [250, 238, 77], [92, 219, 213], [74, 128, 255], [0, 217, 58], [129, 86, 49],
  [112, 2, 0],
];

export const LEAF_SPRUCE = 0x619961;
export const LEAF_BIRCH = 0x80a755;
export const LILY_PAD = 0x208030;
export const LEGACY_WATER_MAP = [64, 64, 255]; // MapColor.WATER (index 12)

// Legacy (1.8) cell ids that maps treat as biome-tinted surfaces.
const GRASS_IDS = new Set([2, 31, 83, 175, 349, 440]);
const FOLIAGE_IDS = new Set([18, 161, 106, 418, 419, 420, 421, 422, 423, 424, 425, 426, 427, 428, 429, 430, 431]);
const WATER_IDS = new Set([8, 9]);
const LILY_IDS = new Set([111]);

// Kind of 26.3 biome tint a map surface block uses: 'grass', 'foliage',
// 'water', 'lily', or null when the block keeps its flat MapColor.
export function mapTintKind263(id, meta = 0) {
  if (GRASS_IDS.has(id)) {
    // double_plant: only tall grass / fern (meta 2, 3) take the grass tint.
    if (id === 175) return (meta & 7) === 2 || (meta & 7) === 3 ? 'grass' : null;
    return 'grass';
  }
  if (FOLIAGE_IDS.has(id)) {
    if (id === 18) {
      const t = meta & 3;
      if (t === 1) return 'spruce';
      if (t === 2) return 'birch';
    }
    if (id === 419) return 'spruce';
    if (id === 420) return 'birch';
    return 'foliage';
  }
  if (WATER_IDS.has(id)) return 'water';
  if (LILY_IDS.has(id)) return 'lily';
  return null;
}

// Exact biome-tinted RGB for a block on a map, or null when the block has no
// biome tint or the column has no 26.3 biome (legacy fallback).
export function biomeTintRgb263(id, meta, biomeId, x = 0, z = 0) {
  if (biomeId === null || biomeId === undefined || biomeId < 0) return null;
  const kind = mapTintKind263(id, meta);
  if (!kind) return null;
  switch (kind) {
    case 'grass': return intToRgb(grassColor263(biomeId, x, z));
    case 'foliage': return intToRgb(foliageColor263(biomeId));
    case 'spruce': return intToRgb(LEAF_SPRUCE);
    case 'birch': return intToRgb(LEAF_BIRCH);
    case 'lily': return intToRgb(LILY_PAD);
    case 'water': return intToRgb(waterColor263(biomeId));
    default: return null;
  }
}

export function intToRgb(c) {
  return [(c >> 16) & 255, (c >> 8) & 255, c & 255];
}

// Base RGB for a map pixel: biome 26.3 tint first, then the flat MapColor
// palette index from the server mapBase() function.
export function mapPixelRgb263(baseIndex, id, meta, biomeId, x = 0, z = 0) {
  const tint = biomeTintRgb263(id, meta, biomeId, x, z);
  if (tint) return tint;
  if (WATER_IDS.has(id) && (biomeId === null || biomeId === undefined || biomeId < 0)) return LEGACY_WATER_MAP.slice();
  return (MAP_BASE_COLORS[baseIndex] || MAP_BASE_COLORS[11]).slice();
}
