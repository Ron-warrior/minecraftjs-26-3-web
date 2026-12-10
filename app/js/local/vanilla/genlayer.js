// Vanilla 1.8.9 GenLayer biome stack — exact port of vanilla GenLayer*.java
// (1.8.8/1.8.9 MCP decompiles) via cubiomes layers.c. 1.8 == 1.7 stack: no
// bamboo, no ocean-temp mixing (largeBiomes adds two zooms — see
// buildStack18 opts.large, GenLayer.initializeAllBiomeGenerators i=6).
// Hills-branch zoom salts are
// 1000/1001 (GenLayerZoom.magnify(1000L, genlayerriverinit, 2) etc. in BOTH
// MCP trees + upstream cubiomes fix 2020-09-21). G2 gates (proven vs real
// C on Compiler Explorer, external/remote vanilla-gen notes (b10.c) mc=11): bits6 =
// 0x2ee07b66, bits10 = 0x70f9ac07 (with biome 161: vanilla 1.8 slot 161 is
// filled by megaTaiga.createMutatedBiome(161), "Redwood Taiga Hills M").
// History: stale-salt values 0xbc75e996 / 0xb3363967 are VOID (hills salts
// were 0,0 not 1000,1001); no-161 values 0x33ff6ff2 / 0x44e25bac are VOID
// (161 wrongly removed; BiomeGenBase.java:615 was missed).
//
// Buffer model (load-bearing for exactness): cubiomes runs every layer of
// one area query in a SINGLE zeroed scratch buffer. A layer writes its
// parent's area at out[o .. o+pW*pH) and its own output at buf =
// out[o+pW*pH ...]. Zoom layers read one row/column PAST their parent area,
// which therefore aliases the layer's own previously-written buf output (or
// zeros). Every function below takes (L, out, o, x, z, w, h) and reproduces
// those offsets literally. Do not "simplify" to fresh arrays.
//
// Seeds: full 64-bit BigInt pipeline from ./seed.js (mask & M64 after every
// op; negative coords wrap via & M64 — same bits as C int->uint64).
// Zoom layers use the LOW 32 BITS with 32-bit wraparound per op
// (Math.imul + >>>0), like C uint32_t arithmetic.
// All other layers use full 64-bit chunk/step seeds.

import {
  stepSeed, firstInt, firstIsZero, chunkSeed,
  layerSaltFromBase, startSaltFor, startSeedFor,
} from './seed.js';
import { mcrsSync } from '../../../mcrs/loader.js';

const M64 = (1n << 64n) - 1n;

// ---------------------------------------------------------------------------
// Version constants (only comparisons against MC_1_7/MC_1_6 matter here)
// ---------------------------------------------------------------------------
export const MC_1_6 = 6, MC_1_7 = 7, MC_1_8 = 8, MC_1_15 = 15;
const MC = MC_1_8;

// ---------------------------------------------------------------------------
// Biome IDs (cubiomes biomes.h — identical to vanilla 1.8 numeric IDs)
// ---------------------------------------------------------------------------
export const ocean = 0, plains = 1, desert = 2, mountains = 3, forest = 4;
export const taiga = 5, swamp = 6, river = 7, hell = 8, sky = 9;
export const frozenOcean = 10, frozenRiver = 11, icePlains = 12, iceMountains = 13;
export const mushroomIsland = 14, mushroomIslandShore = 15, beach = 16;
export const desertHills = 17, forestHills = 18, taigaHills = 19;
export const extremeHillsEdge = 20, jungle = 21, jungleHills = 22, jungleEdge = 23;
export const deepOcean = 24, stoneBeach = 25, coldBeach = 26, birchForest = 27;
export const birchForestHills = 28, roofedForest = 29, coldTaiga = 30;
export const coldTaigaHills = 31, megaTaiga = 32, megaTaigaHills = 33;
export const extremeHillsPlus = 34, savanna = 35, savannaPlateau = 36;
export const mesa = 37, mesaPlateau_F = 38, mesaPlateau = 39;
// 1.13+ ocean variants (defined for helper bit-sets; never emitted on 1.8)
export const warmOcean = 44, lukewarmOcean = 45, coldOcean = 46;
export const deepWarmOcean = 47, deepLukewarmOcean = 48, deepColdOcean = 49;
export const deepFrozenOcean = 50;
// mutated variants (+128)
export const sunflower_plains = 129, desertLakes = 130, gravellyMountains = 131;
export const flowerForest = 132, taigaMountains = 133, swampHills = 134;
export const iceSpikes = 140, modifiedJungle = 149, modifiedJungleEdge = 151;
export const tallBirchForest = 155, tallBirchHills = 156, darkForestHills = 157;
export const snowyTaigaMountains = 158, giantSpruceTaiga = 160;
export const giantSpruceTaigaHills = 161, modifiedGravellyMountains = 162;
export const shatteredSavanna = 163, shatteredSavannaPlateau = 164;
export const erodedBadlands = 165, modifiedMesaPlateauF = 166, modifiedMesaPlateau = 167;
// aliases matching cubiomes names used in the ported functions
export const snowy_tundra = icePlains, snowy_mountains = iceMountains;
export const mushroom_fields = mushroomIsland, mushroom_field_shore = mushroomIslandShore;
export const desert_hills = desertHills, wooded_hills = forestHills;
export const taiga_hills = taigaHills, mountain_edge = extremeHillsEdge;
export const jungle_hills = jungleHills, jungle_edge = jungleEdge;
export const stone_shore = stoneBeach, snowy_beach = coldBeach;
export const birch_forest = birchForest, birch_forest_hills = birchForestHills;
export const dark_forest = roofedForest, snowy_taiga = coldTaiga;
export const snowy_taiga_hills = coldTaigaHills, giant_tree_taiga = megaTaiga;
export const giant_tree_taiga_hills = megaTaigaHills, wooded_mountains = extremeHillsPlus;
export const savanna_plateau = savannaPlateau, badlands = mesa;
export const wooded_badlands_plateau = mesaPlateau_F, badlands_plateau = mesaPlateau;
export const warm_ocean = warmOcean, lukewarm_ocean = lukewarmOcean;
export const cold_ocean = coldOcean, deep_ocean = deepOcean;
export const deep_warm_ocean = deepWarmOcean, deep_lukewarm_ocean = deepLukewarmOcean;
export const deep_cold_ocean = deepColdOcean, deep_frozen_ocean = deepFrozenOcean;
export const frozen_ocean = frozenOcean, frozen_river = frozenRiver;
export const snowy_taiga_mountains = snowyTaigaMountains;
export const giant_spruce_taiga = giantSpruceTaiga;
export const giant_spruce_taiga_hills = giantSpruceTaigaHills;
export const none = -1;
// climate-category temporaries: vanilla reuses IDs 0..4 (see mapSnow)
export const Oceanic = 0, Warm = 1, Lush = 2, Cold = 3, Freezing = 4, Special = 5;

// ---------------------------------------------------------------------------
// Biome helpers (cubiomes biomes.c, MC fixed at 1.8)
// ---------------------------------------------------------------------------
export function getMutated(id) {
  switch (id) {
    case plains: return sunflower_plains;
    case desert: return desertLakes;
    case mountains: return gravellyMountains;
    case forest: return flowerForest;
    case taiga: return taigaMountains;
    case swamp: return swampHills;
    case snowy_tundra: return iceSpikes;
    case jungle: return modifiedJungle;
    case jungle_edge: return modifiedJungleEdge;
    case birch_forest: return tallBirchForest;
    case birch_forest_hills: return tallBirchHills;
    case dark_forest: return darkForestHills;
    case snowy_taiga: return snowy_taiga_mountains;
    case giant_tree_taiga: return giant_spruce_taiga;
    // 161 IS emitted by vanilla 1.8: BiomeGenBase static block line 615 does
    // megaTaiga.createMutatedBiome(megaTaigaHills.biomeID + 128), so slot 161
    // ("Redwood Taiga Hills M", base megaTaiga) is non-null and
    // GenLayerHills.getInts k+128 / i1+128 null-checks pass it through
    // (see tests/mcp/1.8.8/layer/GenLayerHills.java:43-53,139-149).
    case giant_tree_taiga_hills: return giant_spruce_taiga_hills;
    case wooded_mountains: return modifiedGravellyMountains;
    case savanna: return shatteredSavanna;
    case savanna_plateau: return shatteredSavannaPlateau;
    case badlands: return erodedBadlands;
    case wooded_badlands_plateau: return modifiedMesaPlateauF;
    case badlands_plateau: return modifiedMesaPlateau;
    default: return none;
  }
}

export function getCategory(id) {
  switch (id) {
    case beach: case snowy_beach: return beach;
    case desert: case desert_hills: case desertLakes: return desert;
    case mountains: case mountain_edge: case wooded_mountains:
    case gravellyMountains: case modifiedGravellyMountains: return mountains;
    case forest: case wooded_hills: case birch_forest: case birch_forest_hills:
    case dark_forest: case flowerForest: case tallBirchForest: case tallBirchHills:
    case darkForestHills: return forest;
    case snowy_tundra: case snowy_mountains: case iceSpikes: return snowy_tundra;
    case jungle: case jungle_hills: case jungle_edge:
    case modifiedJungle: case modifiedJungleEdge: return jungle;
    case badlands: case erodedBadlands:
    case modifiedMesaPlateauF: case modifiedMesaPlateau: return mesa;
    case wooded_badlands_plateau: case badlands_plateau:
      return MC <= MC_1_15 ? mesa : badlands_plateau;
    case mushroom_fields: case mushroom_field_shore: return mushroom_fields;
    case stone_shore: return stone_shore;
    case ocean: case frozen_ocean: case deep_ocean:
    case warm_ocean: case lukewarm_ocean: case cold_ocean:
    case deep_warm_ocean: case deep_lukewarm_ocean:
    case deep_cold_ocean: case deep_frozen_ocean: return ocean;
    case plains: case sunflower_plains: return plains;
    case river: case frozen_river: return river;
    case savanna: case savanna_plateau:
    case shatteredSavanna: case shatteredSavannaPlateau: return savanna;
    case swamp: case swampHills: return swamp;
    case taiga: case taiga_hills: case snowy_taiga: case snowy_taiga_hills:
    case giant_tree_taiga: case giant_tree_taiga_hills: case taigaMountains:
    case snowy_taiga_mountains: case giant_spruce_taiga:
    case giant_spruce_taiga_hills: return taiga;
    default: return none;
  }
}

export function areSimilar(id1, id2) {
  if (id1 === id2) return 1;
  if (MC <= MC_1_15) {
    if (id1 === wooded_badlands_plateau || id1 === badlands_plateau)
      return (id2 === wooded_badlands_plateau || id2 === badlands_plateau) ? 1 : 0;
  }
  return getCategory(id1) === getCategory(id2) ? 1 : 0;
}

export function isMesa(id) {
  return (id === badlands || id === erodedBadlands ||
    id === modifiedMesaPlateauF || id === modifiedMesaPlateau ||
    id === wooded_badlands_plateau || id === badlands_plateau) ? 1 : 0;
}

export function isShallowOcean(id) {
  if (id < 0 || id >= 64) return 0;
  const bits = (1n << 0n) | (1n << 10n) | (1n << 44n) | (1n << 45n) | (1n << 46n);
  return ((bits >> BigInt(id)) & 1n) ? 1 : 0;
}

export function isDeepOcean(id) {
  if (id < 0 || id >= 64) return 0;
  const bits = (1n << 24n) | (1n << 47n) | (1n << 48n) | (1n << 49n) | (1n << 50n);
  return ((bits >> BigInt(id)) & 1n) ? 1 : 0;
}

export function isOceanic(id) {
  if (id < 0 || id >= 64) return 0;
  const bits = (1n << 0n) | (1n << 10n) | (1n << 44n) | (1n << 45n) | (1n << 46n) |
    (1n << 24n) | (1n << 47n) | (1n << 48n) | (1n << 49n) | (1n << 50n);
  return ((bits >> BigInt(id)) & 1n) ? 1 : 0;
}

export function isSnowy(id) {
  switch (id) {
    case frozen_ocean: case frozen_river: case snowy_tundra: case snowy_mountains:
    case snowy_beach: case snowy_taiga: case snowy_taiga_hills: case iceSpikes:
    case snowy_taiga_mountains: return 1;
    default: return 0;
  }
}

// ---------------------------------------------------------------------------
// 32-bit zoom stepping (C uint32_t arithmetic)
// ---------------------------------------------------------------------------
const ZA = 1284865837, ZB = 4150755663;
function zstep(cs) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return m.zoomStep(cs >>> 0) >>> 0;
  } catch {}
  // cs = cs * (cs * ZA + ZB), all mod 2^32
  return Math.imul(cs, (Math.imul(cs, ZA) + ZB) >>> 0) >>> 0;
}

// Fused per-cell draws: one wasm crossing instead of chunkSeed + first*.
// mcrs seed_chunk_first_int/is_zero are bit-identical to the two-step form.
function fusedFirstInt(ss, x, z, m) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return mc.seedChunkFirstInt(ss, x, z, m);
  } catch {}
  return firstInt(chunkSeed(ss, x, z), m);
}
function fusedIsZero(ss, x, z, m) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return mc.seedChunkFirstIsZero(ss, x, z, m);
  } catch {}
  return firstIsZero(chunkSeed(ss, x, z), m);
}

function fusedBit24(ss, x, z) {
  try {
    const mc = mcrsSync();
    if (mc && mc.impl === 'wasm') return mc.seedChunkBit24(ss, x, z);
  } catch {}
  return Number((chunkSeed(ss, x, z) >> 24n) & 1n);
}

function select4(cs, st, v00, v01, v10, v11) {
  const cv00 = (v00 === v10) + (v00 === v01) + (v00 === v11);
  const cv10 = (v10 === v01) + (v10 === v11);
  const cv01 = (v01 === v11);
  if (cv00 > cv10 && cv00 > cv01) return v00;
  if (cv10 > cv00) return v10;
  if (cv01 > cv00) return v01;
  cs = zstep(cs) >>> 0; cs = (cs + st) >>> 0;
  const r = (cs >>> 24) & 3;
  return r === 0 ? v00 : r === 1 ? v10 : r === 2 ? v01 : v11;
}

// ---------------------------------------------------------------------------
// Map functions — (L, out, o, x, z, w, h); parent area at out[o..], buf follows
// ---------------------------------------------------------------------------
function mapContinent(L, out, o, x, z, w, h) {
  const ss = L.startSeed;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      out[o + j * w + i] = fusedIsZero(ss, i + x, j + z, 10);
  if (x > -w && x <= 0 && z > -h && z <= 0)
    out[o + (-z) * w - x] = 1;
}

function mapZoomFuzzy(L, out, o, x, z, w, h) {
  const pX = x >> 1, pZ = z >> 1;
  const pW = ((x + w) >> 1) - pX + 1, pH = ((z + h) >> 1) - pZ + 1;
  L.p.getMap(L.p, out, o, pX, pZ, pW, pH);
  const newW = pW * 2;
  const b = o + pW * pH;
  const st = Number(L.startSalt & 0xffffffffn) >>> 0;
  const ss = Number(L.startSeed & 0xffffffffn) >>> 0;
  for (let j = 0; j < pH; j++) {
    let idx = (j * 2) * newW;
    let v00 = out[o + j * pW], v01 = out[o + (j + 1) * pW];
    for (let i = 0; i < pW; i++) {
      const v10 = out[o + i + 1 + j * pW], v11 = out[o + i + 1 + (j + 1) * pW];
      if (v00 === v01 && v00 === v10 && v00 === v11) {
        out[b + idx] = v00; out[b + idx + 1] = v00;
        out[b + idx + newW] = v00; out[b + idx + newW + 1] = v00;
        idx += 2;
      } else {
        const chunkX = (i + pX) * 2, chunkZ = (j + pZ) * 2;
        let cs = (ss + chunkX) >>> 0;
        cs = zstep(cs); cs = (cs + chunkZ) >>> 0;
        cs = zstep(cs); cs = (cs + chunkX) >>> 0;
        cs = zstep(cs); cs = (cs + chunkZ) >>> 0;
        out[b + idx] = v00;
        out[b + idx + newW] = ((cs >>> 24) & 1) ? v01 : v00;
        idx++;
        cs = zstep(cs); cs = (cs + st) >>> 0;
        out[b + idx] = ((cs >>> 24) & 1) ? v10 : v00;
        cs = zstep(cs); cs = (cs + st) >>> 0;
        const r = (cs >>> 24) & 3;
        out[b + idx + newW] = r === 0 ? v00 : r === 1 ? v10 : r === 2 ? v01 : v11;
        idx++;
      }
      v00 = v10; v01 = v11;
    }
  }
  const ox = x & 1, oz = z & 1;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      out[o + j * w + i] = out[b + (j + oz) * newW + (i + ox)];
}

function mapZoom(L, out, o, x, z, w, h) {
  const pX = x >> 1, pZ = z >> 1;
  const pW = ((x + w) >> 1) - pX + 1, pH = ((z + h) >> 1) - pZ + 1;
  L.p.getMap(L.p, out, o, pX, pZ, pW, pH);
  const newW = pW * 2;
  const b = o + pW * pH;
  const st = Number(L.startSalt & 0xffffffffn) >>> 0;
  const ss = Number(L.startSeed & 0xffffffffn) >>> 0;
  for (let j = 0; j < pH; j++) {
    let idx = (j * 2) * newW;
    let v00 = out[o + j * pW], v01 = out[o + (j + 1) * pW];
    for (let i = 0; i < pW; i++) {
      const v10 = out[o + i + 1 + j * pW], v11 = out[o + i + 1 + (j + 1) * pW];
      if (v00 === v01 && v00 === v10 && v00 === v11) {
        out[b + idx] = v00; out[b + idx + 1] = v00;
        out[b + idx + newW] = v00; out[b + idx + newW + 1] = v00;
        idx += 2;
      } else {
        const chunkX = (i + pX) * 2, chunkZ = (j + pZ) * 2;
        let cs = (ss + chunkX) >>> 0;
        cs = zstep(cs); cs = (cs + chunkZ) >>> 0;
        cs = zstep(cs); cs = (cs + chunkX) >>> 0;
        cs = zstep(cs); cs = (cs + chunkZ) >>> 0;
        out[b + idx] = v00;
        out[b + idx + newW] = ((cs >>> 24) & 1) ? v01 : v00;
        idx++;
        cs = zstep(cs); cs = (cs + st) >>> 0;
        out[b + idx] = ((cs >>> 24) & 1) ? v10 : v00;
        out[b + idx + newW] = select4(cs, st, v00, v01, v10, v11);
        idx++;
      }
      v00 = v10; v01 = v11;
    }
  }
  const ox = x & 1, oz = z & 1;
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      out[o + j * w + i] = out[b + (j + oz) * newW + (i + ox)];
}

function mapLand(L, out, o, x, z, w, h) {
  const pX = x - 1, pZ = z - 1, pW = w + 2, pH = h + 2;
  L.p.getMap(L.p, out, o, pX, pZ, pW, pH);
  const st = L.startSalt, ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    const vz0 = o + j * pW, vz1 = o + (j + 1) * pW, vz2 = o + (j + 2) * pW;
    let v00 = out[vz0], vt0 = out[vz0 + 1];
    let v02 = out[vz2], vt2 = out[vz2 + 1];
    for (let i = 0; i < w; i++) {
      const v11 = out[vz1 + i + 1];
      const v20 = out[vz0 + i + 2], v22 = out[vz2 + i + 2];
      let v = v11;
      if (v11 === ocean) {
        if (v00 || v20 || v02 || v22) {
          let cs = chunkSeed(ss, i + x, j + z);
          let inc = 0;
          v = 1;
          if (v00 !== ocean) { ++inc; v = v00; cs = stepSeed(cs, st); }
          if (v20 !== ocean) {
            if (++inc === 1 || firstIsZero(cs, 2)) v = v20;
            cs = stepSeed(cs, st);
          }
          if (v02 !== ocean) {
            switch (++inc) {
              case 1: v = v02; break;
              case 2: if (firstIsZero(cs, 2)) v = v02; break;
              default: if (firstIsZero(cs, 3)) v = v02;
            }
            cs = stepSeed(cs, st);
          }
          if (v22 !== ocean) {
            switch (++inc) {
              case 1: v = v22; break;
              case 2: if (firstIsZero(cs, 2)) v = v22; break;
              case 3: if (firstIsZero(cs, 3)) v = v22; break;
              default: if (firstIsZero(cs, 4)) v = v22;
            }
            cs = stepSeed(cs, st);
          }
          if (v !== forest && !firstIsZero(cs, 3)) v = ocean;
        }
      } else if (v11 !== forest) {
        if (v00 === 0 || v20 === 0 || v02 === 0 || v22 === 0) {
          if (fusedIsZero(ss, i + x, j + z, 5)) v = 0;
        }
      }
      out[o + i + j * w] = v;
      v00 = vt0; vt0 = v20;
      v02 = vt2; vt2 = v22;
    }
  }
}

function mapIsland(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  const ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const v11 = out[o + i + 1 + (j + 1) * pW];
      let v = v11;
      if (v11 === Oceanic &&
        out[o + i + 1 + j * pW] === Oceanic && out[o + i + 2 + (j + 1) * pW] === Oceanic &&
        out[o + i + (j + 1) * pW] === Oceanic && out[o + i + 1 + (j + 2) * pW] === Oceanic) {
        if (fusedIsZero(ss, i + x, j + z, 2)) v = 1;
      }
      out[o + i + j * w] = v;
    }
  }
}

function mapSnow(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  const ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      if (!isShallowOcean(v11)) {
        const r = fusedFirstInt(ss, i + x, j + z, 6);
        if (r === 0) v11 = Freezing;
        else if (r <= 1) v11 = Cold;
        else v11 = Warm;
      }
      out[o + i + j * w] = v11;
    }
  }
}

function mapCool(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      if (v11 === Warm) {
        const v10 = out[o + i + 1 + j * pW], v21 = out[o + i + 2 + (j + 1) * pW];
        const v01 = out[o + i + (j + 1) * pW], v12 = out[o + i + 1 + (j + 2) * pW];
        if (v10 === Cold || v21 === Cold || v01 === Cold || v12 === Cold ||
            v10 === Freezing || v21 === Freezing || v01 === Freezing || v12 === Freezing)
          v11 = Lush;
      }
      out[o + i + j * w] = v11;
    }
  }
}

function mapHeat(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      if (v11 === Freezing) {
        const v10 = out[o + i + 1 + j * pW], v21 = out[o + i + 2 + (j + 1) * pW];
        const v01 = out[o + i + (j + 1) * pW], v12 = out[o + i + 1 + (j + 2) * pW];
        if (v10 === Warm || v21 === Warm || v01 === Warm || v12 === Warm ||
            v10 === Lush || v21 === Lush || v01 === Lush || v12 === Lush)
          v11 = Cold;
      }
      out[o + i + j * w] = v11;
    }
  }
}

function mapSpecial(L, out, o, x, z, w, h) {
  L.p.getMap(L.p, out, o, x, z, w, h);
  const st = L.startSalt, ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      let v = out[idx];
      if (v !== Oceanic) {
        const cs0 = chunkSeed(ss, i + x, j + z);
        if (firstIsZero(cs0, 13)) {
          const cs = stepSeed(cs0, st);
          v |= (((1 + firstInt(cs, 15)) << 8) & 0xf00);
        }
      }
      out[idx] = v;
    }
  }
}

function mapMushroom(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  const ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      if (v11 === 0 && !out[o + i + j * pW] && !out[o + i + 2 + j * pW] &&
          !out[o + i + (j + 2) * pW] && !out[o + i + 2 + (j + 2) * pW]) {
        if (fusedIsZero(ss, i + x, j + z, 100)) v11 = mushroom_fields;
      }
      out[o + i + j * w] = v11;
    }
  }
}

function mapDeepOcean(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      if (isShallowOcean(v11)) {
        let oceans = 0;
        if (isShallowOcean(out[o + i + 1 + j * pW])) oceans++;
        if (isShallowOcean(out[o + i + 2 + (j + 1) * pW])) oceans++;
        if (isShallowOcean(out[o + i + (j + 1) * pW])) oceans++;
        if (isShallowOcean(out[o + i + 1 + (j + 2) * pW])) oceans++;
        if (oceans >= 4) {
          switch (v11) {
            case warm_ocean: v11 = deep_warm_ocean; break;
            case lukewarm_ocean: v11 = deep_lukewarm_ocean; break;
            case ocean: v11 = deep_ocean; break;
            case cold_ocean: v11 = deep_cold_ocean; break;
            case frozen_ocean: v11 = deep_frozen_ocean; break;
            default: v11 = deep_ocean;
          }
        }
      }
      out[o + i + j * w] = v11;
    }
  }
}

const warmBiomes = [desert, desert, desert, savanna, savanna, plains];
const lushBiomes = [forest, dark_forest, mountains, plains, birch_forest, swamp];
const coldBiomes = [forest, mountains, taiga, plains];
const snowBiomes = [snowy_tundra, snowy_tundra, snowy_tundra, snowy_taiga];

function mapBiome(L, out, o, x, z, w, h) {
  L.p.getMap(L.p, out, o, x, z, w, h);
  const ss = L.startSeed;
  // CUSTOMIZED fixedBiome (GenLayerBiome verbatim: when the settings carry
  // fixedBiome >= 0 the layer emits it for EVERY cell, before the
  // oceanic/mushroom checks — even oceans become the fixed biome).
  const fixed = (typeof L.fixed === 'number' && isFinite(L.fixed)) ? Math.trunc(L.fixed) : -1;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      if (fixed >= 0) { out[idx] = fixed; continue; }
      const id = out[idx];
      if (isOceanic(id) || id === mushroom_fields) continue;
      const hasHighBit = id & 0xf00;
      const base = id & ~0xf00;
      const cX = i + x, cZ = j + z;
      let v;
      switch (base) {
        case Warm:
          v = hasHighBit ? (fusedIsZero(ss, cX, cZ, 3) ? badlands_plateau : wooded_badlands_plateau)
                         : warmBiomes[fusedFirstInt(ss, cX, cZ, 6)];
          break;
        case Lush:
          v = hasHighBit ? jungle : lushBiomes[fusedFirstInt(ss, cX, cZ, 6)];
          break;
        case Cold:
          v = hasHighBit ? giant_tree_taiga : coldBiomes[fusedFirstInt(ss, cX, cZ, 4)];
          break;
        case Freezing:
          v = snowBiomes[fusedFirstInt(ss, cX, cZ, 4)];
          break;
        default:
          v = mushroom_fields;
      }
      out[idx] = v;
    }
  }
}

function mapNoise(L, out, o, x, z, w, h) {
  L.p.getMap(L.p, out, o, x, z, w, h);
  const ss = L.startSeed;
  const mod = 299999; // MC >= 1.7
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      if (out[idx] > 0) {
        out[idx] = fusedFirstInt(ss, i + x, j + z, mod) + 2;
      } else out[idx] = 0;
    }
  }
}

function replaceEdge(out, idx, v10, v21, v01, v12, id, baseID, edgeID) {
  if (id !== baseID) return 0;
  if (areSimilar(v10, baseID) && areSimilar(v21, baseID) &&
      areSimilar(v01, baseID) && areSimilar(v12, baseID)) out[idx] = id;
  else out[idx] = edgeID;
  return 1;
}

function mapBiomeEdge(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      const v11 = out[o + i + 1 + (j + 1) * pW];
      const v10 = out[o + i + 1 + j * pW], v21 = out[o + i + 2 + (j + 1) * pW];
      const v01 = out[o + i + (j + 1) * pW], v12 = out[o + i + 1 + (j + 2) * pW];
      if (!replaceEdge(out, idx, v10, v21, v01, v12, v11, wooded_badlands_plateau, badlands) &&
          !replaceEdge(out, idx, v10, v21, v01, v12, v11, badlands_plateau, badlands) &&
          !replaceEdge(out, idx, v10, v21, v01, v12, v11, giant_tree_taiga, taiga)) {
        if (v11 === desert) {
          out[idx] = (v10 === snowy_tundra || v21 === snowy_tundra ||
            v01 === snowy_tundra || v12 === snowy_tundra) ? wooded_mountains : v11;
        } else if (v11 === swamp) {
          if (v10 !== desert && v21 !== desert && v01 !== desert && v12 !== desert &&
              v10 !== snowy_taiga && v21 !== snowy_taiga && v01 !== snowy_taiga && v12 !== snowy_taiga &&
              v10 !== snowy_tundra && v21 !== snowy_tundra && v01 !== snowy_tundra && v12 !== snowy_tundra) {
            out[idx] = (v10 === jungle || v21 === jungle || v01 === jungle || v12 === jungle)
              ? jungle_edge : v11;
          } else out[idx] = plains;
        } else out[idx] = v11;
      }
    }
  }
}

function mapHills(L, out, o, x, z, w, h) {
  const pW = w + 2, pH = h + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, pH);
  const r = o + pW * pH;
  L.p2.getMap(L.p2, out, r, x - 1, z - 1, pW, pH);
  const st = L.startSalt, ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const a11 = out[o + i + 1 + (j + 1) * pW];
      const b11 = out[r + i + 1 + (j + 1) * pW];
      const idx = o + i + j * w;
      const bn = (b11 - 2) % 29;
      if (bn === 1 && b11 >= 2 && !isShallowOcean(a11)) {
        const m = getMutated(a11);
        out[idx] = m > 0 ? m : a11;
      } else {
        let cs = chunkSeed(ss, i + x, j + z);
        if (bn === 0 || fusedIsZero(ss, i + x, j + z, 3)) {
          let hillID = a11;
          switch (a11) {
            case desert: hillID = desert_hills; break;
            case forest: hillID = wooded_hills; break;
            case birch_forest: hillID = birch_forest_hills; break;
            case dark_forest: hillID = plains; break;
            case taiga: hillID = taiga_hills; break;
            case giant_tree_taiga: hillID = giant_tree_taiga_hills; break;
            case snowy_taiga: hillID = snowy_taiga_hills; break;
            case plains:
              cs = stepSeed(cs, st);
              hillID = firstIsZero(cs, 3) ? wooded_hills : forest;
              break;
            case snowy_tundra: hillID = snowy_mountains; break;
            case jungle: hillID = jungle_hills; break;
            case ocean: hillID = deep_ocean; break;
            case mountains: hillID = wooded_mountains; break;
            case savanna: hillID = savanna_plateau; break;
            default:
              if (areSimilar(a11, wooded_badlands_plateau)) hillID = badlands;
              else if (isDeepOcean(a11)) {
                cs = stepSeed(cs, st);
                if (firstIsZero(cs, 3)) {
                  cs = stepSeed(cs, st);
                  hillID = firstIsZero(cs, 2) ? plains : forest;
                }
              }
              break;
          }
          if (bn === 0 && hillID !== a11) {
            hillID = getMutated(hillID);
            if (hillID < 0) hillID = a11;
          }
          if (hillID !== a11) {
            let equals = 0;
            if (areSimilar(out[o + i + 1 + j * pW], a11)) equals++;
            if (areSimilar(out[o + i + 2 + (j + 1) * pW], a11)) equals++;
            if (areSimilar(out[o + i + (j + 1) * pW], a11)) equals++;
            if (areSimilar(out[o + i + 1 + (j + 2) * pW], a11)) equals++;
            out[idx] = equals >= 3 ? hillID : a11;
          } else out[idx] = a11;
        } else out[idx] = a11;
      }
    }
  }
}

function reduceID(id) {
  return id >= 2 ? 2 + (id & 1) : id;
}

function mapRiver(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const v01 = reduceID(out[o + i + (j + 1) * pW]);
      const v11 = reduceID(out[o + i + 1 + (j + 1) * pW]);
      const v21 = reduceID(out[o + i + 2 + (j + 1) * pW]);
      const v10 = reduceID(out[o + i + 1 + j * pW]);
      const v12 = reduceID(out[o + i + 1 + (j + 2) * pW]);
      out[o + i + j * w] = (v11 === v01 && v11 === v10 && v11 === v12 && v11 === v21) ? -1 : river;
    }
  }
}

function mapSmooth(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  const ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v11 = out[o + i + 1 + (j + 1) * pW];
      const v01 = out[o + i + (j + 1) * pW];
      const v10 = out[o + i + 1 + j * pW];
      if (v11 !== v01 || v11 !== v10) {
        const v21 = out[o + i + 2 + (j + 1) * pW];
        const v12 = out[o + i + 1 + (j + 2) * pW];
        if (v01 === v21 && v10 === v12) {
          v11 = fusedBit24(ss, i + x, j + z) ? v10 : v01;
        } else {
          if (v01 === v21) v11 = v01;
          if (v10 === v12) v11 = v10;
        }
      }
      out[o + i + j * w] = v11;
    }
  }
}

function mapSunflower(L, out, o, x, z, w, h) {
  L.p.getMap(L.p, out, o, x, z, w, h);
  const ss = L.startSeed;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      if (out[idx] === plains) {
        if (fusedIsZero(ss, i + x, j + z, 57)) out[idx] = sunflower_plains;
      }
    }
  }
}

function replaceOcean(out, idx, v10, v21, v01, v12, id, replaceID) {
  if (isOceanic(id)) return 1;
  out[idx] = (isOceanic(v10) || isOceanic(v21) || isOceanic(v01) || isOceanic(v12)) ? replaceID : id;
  return 1;
}

function isAll4JFTO(v10, v21, v01, v12) {
  return (getCategory(v10) === jungle || v10 === forest || v10 === taiga || isOceanic(v10)) &&
    (getCategory(v21) === jungle || v21 === forest || v21 === taiga || isOceanic(v21)) &&
    (getCategory(v01) === jungle || v01 === forest || v01 === taiga || isOceanic(v01)) &&
    (getCategory(v12) === jungle || v12 === forest || v12 === taiga || isOceanic(v12));
}

function mapShore(L, out, o, x, z, w, h) {
  const pW = w + 2;
  L.p.getMap(L.p, out, o, x - 1, z - 1, pW, h + 2);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const idx = o + i + j * w;
      const v11 = out[o + i + 1 + (j + 1) * pW];
      const v10 = out[o + i + 1 + j * pW], v21 = out[o + i + 2 + (j + 1) * pW];
      const v01 = out[o + i + (j + 1) * pW], v12 = out[o + i + 1 + (j + 2) * pW];
      if (v11 === mushroom_fields) {
        out[idx] = (v10 === ocean || v21 === ocean || v01 === ocean || v12 === ocean)
          ? mushroom_field_shore : v11;
      } else if (getCategory(v11) === jungle) {
        if (isAll4JFTO(v10, v21, v01, v12)) {
          out[idx] = (isOceanic(v10) || isOceanic(v21) || isOceanic(v01) || isOceanic(v12))
            ? beach : v11;
        } else out[idx] = jungle_edge;
      } else if (v11 === mountains || v11 === wooded_mountains) {
        replaceOcean(out, idx, v10, v21, v01, v12, v11, stone_shore);
      } else if (isSnowy(v11)) {
        replaceOcean(out, idx, v10, v21, v01, v12, v11, snowy_beach);
      } else if (v11 === badlands || v11 === wooded_badlands_plateau) {
        if (!isOceanic(v10) && !isOceanic(v21) && !isOceanic(v01) && !isOceanic(v12)) {
          out[idx] = (isMesa(v10) && isMesa(v21) && isMesa(v01) && isMesa(v12)) ? v11 : desert;
        } else out[idx] = v11;
      } else {
        if (v11 !== ocean && v11 !== deep_ocean && v11 !== river && v11 !== swamp) {
          out[idx] = (isOceanic(v10) || isOceanic(v21) || isOceanic(v01) || isOceanic(v12))
            ? beach : v11;
        } else out[idx] = v11;
      }
    }
  }
}

function mapRiverMix(L, out, o, x, z, w, h) {
  L.p.getMap(L.p, out, o, x, z, w, h);
  const len = w * h;
  const b = o + len;
  L.p2.getMap(L.p2, out, b, x, z, w, h);
  for (let k = 0; k < len; k++) {
    let v = out[o + k];
    if (out[b + k] === river && v !== ocean && !isOceanic(v)) {
      if (v === snowy_tundra) v = frozen_river;
      else if (v === mushroom_fields || v === mushroom_field_shore) v = mushroom_field_shore;
      else v = river;
    }
    out[o + k] = v;
  }
}

function mapVoronoi114(L, out, o, x, z, w, h) {
  x -= 2; z -= 2;
  const pX = x >> 2, pZ = z >> 2;
  const pW = ((x + w) >> 2) - pX + 2, pH = ((z + h) >> 2) - pZ + 2;
  L.p.getMap(L.p, out, o, pX, pZ, pW, pH);
  const b = o + pW * pH;
  const st = L.startSalt, ss = L.startSeed;
  for (let pj = 0; pj < pH - 1; pj++) {
    let v00 = out[o + pj * pW], v01 = out[o + (pj + 1) * pW];
    const pjz = pZ + pj, j4 = pjz * 4 - z;
    for (let pi = 0; pi < pW - 1; pi++) {
      const pix = pX + pi, i4 = pix * 4 - x;
      const v10 = out[o + pi + 1 + pj * pW], v11 = out[o + pi + 1 + (pj + 1) * pW];
      if (v00 === v01 && v00 === v10 && v00 === v11) {
        for (let jj = 0; jj < 4; jj++) {
          const j = j4 + jj;
          if (j < 0 || j >= h) continue;
          for (let ii = 0; ii < 4; ii++) {
            const i = i4 + ii;
            if (i < 0 || i >= w) continue;
            out[b + j * w + i] = v00;
          }
        }
      } else {
        let cs = chunkSeed(ss, (pi + pX) * 4, (pj + pZ) * 4);
        const da1 = (firstInt(cs, 1024) - 512) * 36;
        cs = stepSeed(cs, st);
        const da2 = (firstInt(cs, 1024) - 512) * 36;
        cs = chunkSeed(ss, (pi + pX + 1) * 4, (pj + pZ) * 4);
        const db1 = (firstInt(cs, 1024) - 512) * 36 + 40 * 1024;
        cs = stepSeed(cs, st);
        const db2 = (firstInt(cs, 1024) - 512) * 36;
        cs = chunkSeed(ss, (pi + pX) * 4, (pj + pZ + 1) * 4);
        const dc1 = (firstInt(cs, 1024) - 512) * 36;
        cs = stepSeed(cs, st);
        const dc2 = (firstInt(cs, 1024) - 512) * 36 + 40 * 1024;
        cs = chunkSeed(ss, (pi + pX + 1) * 4, (pj + pZ + 1) * 4);
        const dd1 = (firstInt(cs, 1024) - 512) * 36 + 40 * 1024;
        cs = stepSeed(cs, st);
        const dd2 = (firstInt(cs, 1024) - 512) * 36 + 40 * 1024;
        for (let jj = 0; jj < 4; jj++) {
          const j = j4 + jj;
          if (j < 0 || j >= h) continue;
          const mj = 10240 * jj;
          const sja = (mj - da2) * (mj - da2);
          const sjb = (mj - db2) * (mj - db2);
          const sjc = (mj - dc2) * (mj - dc2);
          const sjd = (mj - dd2) * (mj - dd2);
          for (let ii = 0; ii < 4; ii++) {
            const i = i4 + ii;
            if (i < 0 || i >= w) continue;
            const mi = 10240 * ii;
            const da = (mi - da1) * (mi - da1) + sja;
            const db = (mi - db1) * (mi - db1) + sjb;
            const dc = (mi - dc1) * (mi - dc1) + sjc;
            const dd = (mi - dd1) * (mi - dd1) + sjd;
            let v;
            if (da < db && da < dc && da < dd) v = v00;
            else if (db < da && db < dc && db < dd) v = v10;
            else if (dc < da && dc < db && dc < dd) v = v01;
            else v = v11;
            out[b + j * w + i] = v;
          }
        }
      }
      v00 = v10; v01 = v11;
    }
  }
  // C: memmove(out, buf, w*h) — copy back over the parent area
  for (let k = 0; k < w * h; k++) out[o + k] = out[b + k];
}

// ---------------------------------------------------------------------------
// Layer plumbing
// ---------------------------------------------------------------------------
function makeLayer(fn, zoom, edge, saltbase, p, p2) {
  const L = {
    getMap: null, zoom, edge, saltbase,
    // layerSalt depends only on the salt base (not the world seed), so it is
    // fixed at build time; startSalt/startSeed are derived per world seed.
    layerSalt: saltbase === 0 ? 0n : layerSaltFromBase(BigInt(saltbase)),
    startSalt: 0n, startSeed: 0n, p, p2, _seeded: null,
  };
  L.getMap = (l, out, o, x, z, w, h) => fn(l, out, o, x, z, w, h);
  return L;
}

function setLayerSeed(L, worldSeed) {
  if (!L || L._seeded === worldSeed) return;
  if (L.p2) setLayerSeed(L.p2, worldSeed);
  if (L.p) setLayerSeed(L.p, worldSeed);
  if (L.layerSalt === 0n) {
    L.startSalt = 0n; L.startSeed = 0n;
  } else {
    L.startSalt = startSaltFor(worldSeed, L.layerSalt);
    L.startSeed = startSeedFor(worldSeed, L.layerSalt);
  }
  L._seeded = worldSeed;
}

// 1.8 stack (== 1.7 stack, no bamboo / no largeBiomes / no ocean temp).
// Args: (fn, zoom, edge, salt, parent, parent2) — zoom/edge mirror cubiomes
// setupLayer() so getMaxArea() sizes the scratch buffer exactly like C.
// opts.large mirrors WorldType.LARGE_BIOMES, opts.biomeSize/riverSize/
// fixedBiome mirror the CUSTOMIZED ChunkProviderSettings: vanilla
// GenLayer.initializeAllBiomeGenerators takes i=biomeSize / j=riverSize
// (defaults 4/4, LARGE forces i=6) and runs the hills loop i times
// (zoom 1000+k; +AddIsland(3) after k=0; +Shore after k=1, or after k=0
// when i==1) and the river chain 2+j zooms (1000,1001 then 1000..1000+j-1).
// Default path (no sizes) is untouched.
export function buildStack18(opts) {
  let i = 4, j = 4;
  if (opts && opts.large) i = 6;
  if (opts && typeof opts.biomeSize === 'number' && isFinite(opts.biomeSize)) i = Math.trunc(opts.biomeSize);
  if (opts && typeof opts.riverSize === 'number' && isFinite(opts.riverSize)) j = Math.trunc(opts.riverSize);
  if (!(i >= 0)) i = 4;
  if (!(j >= 0)) j = 4;
  const fixed = (opts && typeof opts.fixedBiome === 'number' && isFinite(opts.fixedBiome)) ? Math.trunc(opts.fixedBiome) : -1;
  const S = {};
  S.continent = makeLayer(mapContinent, 1, 0, 1, null, null);
  S.zoomFuzzy = makeLayer(mapZoomFuzzy, 2, 3, 2000, S.continent, null);
  S.land2048 = makeLayer(mapLand, 1, 2, 1, S.zoomFuzzy, null);
  S.zoom1024 = makeLayer(mapZoom, 2, 3, 2001, S.land2048, null);
  S.landA = makeLayer(mapLand, 1, 2, 2, S.zoom1024, null);
  S.landB = makeLayer(mapLand, 1, 2, 50, S.landA, null);
  S.landC = makeLayer(mapLand, 1, 2, 70, S.landB, null);
  S.island = makeLayer(mapIsland, 1, 2, 2, S.landC, null);
  S.snow = makeLayer(mapSnow, 1, 2, 2, S.island, null);
  S.landD = makeLayer(mapLand, 1, 2, 3, S.snow, null);
  S.cool = makeLayer(mapCool, 1, 2, 2, S.landD, null);
  S.heat = makeLayer(mapHeat, 1, 2, 2, S.cool, null);
  S.special = makeLayer(mapSpecial, 1, 2, 3, S.heat, null);
  S.zoom512 = makeLayer(mapZoom, 2, 3, 2002, S.special, null);
  S.zoom256 = makeLayer(mapZoom, 2, 3, 2003, S.zoom512, null);
  S.land256 = makeLayer(mapLand, 1, 2, 4, S.zoom256, null);
  S.mushroom = makeLayer(mapMushroom, 1, 2, 5, S.land256, null);
  S.deepOcean = makeLayer(mapDeepOcean, 1, 2, 4, S.mushroom, null);
  S.biome256 = makeLayer(mapBiome, 1, 0, 200, S.deepOcean, null);
  if (fixed >= 0) S.biome256.fixed = fixed; // CUSTOMIZED GenLayerBiome
  S.zoom128 = makeLayer(mapZoom, 2, 3, 1000, S.biome256, null);
  S.zoom64 = makeLayer(mapZoom, 2, 3, 1001, S.zoom128, null);
  S.biomeEdge = makeLayer(mapBiomeEdge, 1, 2, 1000, S.zoom64, null);
  // river chain from deepOcean (hills-branch zooms parent onto riverInit,
  // so the river chain is built before the hills branch below)
  // (main chain from sunflower onward is built after hills, below)
  // river chain from deepOcean: magnify(1000, riverInit, 2) then
  // magnify(1000, that, j) — default j=4 salts are byte-identical to the
  // old hardcoded chain.
  S.riverInit = makeLayer(mapNoise, 1, 0, 100, S.deepOcean, null);
  let rcur = S.riverInit;
  rcur = makeLayer(mapZoom, 2, 3, 1000, rcur, null);
  rcur = makeLayer(mapZoom, 2, 3, 1001, rcur, null);
  for (let k = 0; k < j; ++k) rcur = makeLayer(mapZoom, 2, 3, 1000 + k, rcur, null);
  S.river4 = makeLayer(mapRiver, 1, 2, 1, rcur, null);
  S.smoothRiver = makeLayer(mapSmooth, 1, 2, 1000, S.river4, null);
  // hills branch (vanilla 1.8 salts 1000, 1001 — GenLayerZoom.magnify(1000L/1001L,
  // GenLayerRiverInit chain); zooms run on the river-noise chain
  S.zoom128h = makeLayer(mapZoom, 2, 3, 1000, S.riverInit, null);
  S.zoom64h = makeLayer(mapZoom, 2, 3, 1001, S.zoom128h, null);
  S.hills = makeLayer(mapHills, 1, 2, 1000, S.biomeEdge, S.zoom64h);
  // main chain continues from hills: the i-loop (vanilla
  // initializeAllBiomeGenerators k=0..i-1: zoom 1000+k, +AddIsland(3)
  // after k=0, +Shore after k=1 — or after k=0 when i==1). Default i=4
  // and large i=6 reproduce the old hardcoded salts exactly.
  S.sunflower = makeLayer(mapSunflower, 1, 0, 1001, S.hills, null);
  let preSmooth = S.sunflower, shoreLayer = null;
  for (let k = 0; k < i; ++k) {
    preSmooth = makeLayer(mapZoom, 2, 3, 1000 + k, preSmooth, null);
    if (k === 0) preSmooth = makeLayer(mapLand, 1, 2, 3, preSmooth, null);
    if (k === 1 || i === 1) { preSmooth = makeLayer(mapShore, 1, 2, 1000, preSmooth, null); shoreLayer = preSmooth; }
  }
  S.shore = shoreLayer;
  S.smooth = makeLayer(mapSmooth, 1, 2, 1000, preSmooth, null);
  // mix + voronoi
  S.riverMix = makeLayer(mapRiverMix, 1, 0, 100, S.smooth, S.smoothRiver);
  S.voronoi = makeLayer(mapVoronoi114, 4, 3, 10, S.riverMix, null);
  S.entry_1 = S.voronoi;
  S.entry_4 = S.riverMix;
  S.entry_16 = S.shore;
  S.entry_64 = S.sunflower;
  S.entry_256 = S.biome256;
  return S;
}

export function entryForScale(S, scale) {
  if (scale === 1) return S.entry_1;
  if (scale === 4) return S.entry_4;
  if (scale === 16) return S.entry_16;
  if (scale === 64) return S.entry_64;
  return S.entry_256;
}

export function applySeed18(S, worldSeed) {
  setLayerSeed(S.entry_1, BigInt(worldSeed) & M64);
}

// getMaxArea port (cubiomes generator.c): minimum scratch sizing.
function getMaxArea(layer, areaX, areaZ, m) {
  if (!layer) return;
  areaX += layer.edge; areaZ += layer.edge;
  if (layer.p2 || layer.zoom !== 1) m.size += areaX * areaZ;
  if (areaX > m.maxX) m.maxX = areaX;
  if (areaZ > m.maxZ) m.maxZ = areaZ;
  if (layer.zoom === 2) { areaX >>= 1; areaZ >>= 1; }
  else if (layer.zoom === 4) { areaX >>= 2; areaZ >>= 2; }
  getMaxArea(layer.p, areaX, areaZ, m);
  if (layer.p2) getMaxArea(layer.p2, areaX, areaZ, m);
}

export function minCacheSize(entry, w, h) {
  const m = { maxX: w, maxZ: h, size: 0 };
  getMaxArea(entry, w, h, m);
  return m.size + m.maxX * m.maxZ;
}

const scratchCache = { buf: null, size: 0 };

export function genArea(entry, x, z, w, h) {
  const need = minCacheSize(entry, w, h) + 64;
  if (!scratchCache.buf || scratchCache.size < need) {
    scratchCache.buf = new Int32Array(need);
    scratchCache.size = need;
  }
  const buf = scratchCache.buf;
  buf.fill(0);
  entry.getMap(entry, buf, 0, x, z, w, h);
  return buf.slice(0, w * h);
}

export function getBiomeAt(S, scale, x, y, z) {
  void y;
  const e = entryForScale(S, scale);
  const need = minCacheSize(e, 1, 1) + 64;
  if (!scratchCache.buf || scratchCache.size < need) {
    scratchCache.buf = new Int32Array(need);
    scratchCache.size = need;
  }
  const buf = scratchCache.buf;
  buf.fill(0);
  e.getMap(e, buf, 0, x, z, 1, 1);
  return buf[0];
}

// ---------------------------------------------------------------------------
// Verification harness (cubiomes tests.c getRef)
// ---------------------------------------------------------------------------
export function hash32(x) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return m.hash32(x >>> 0) >>> 0;
  } catch {}
  x >>>= 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0xd168aaad) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0xaf723597) >>> 0;
  x ^= x >>> 15;
  return x >>> 0;
}

// XOR-accumulate over z rows [z0, z1); lets bits=10 split across evals.
// NOTE (tests.c getRef): the WORLD SEED varies per sample —
// applySeed(seed = (z<<bits)^x) before every single query.
export function getRefRange(S, bits, z0, z1) {
  const r = 1 << (bits - 1);
  let h = 0;
  const sh = 1 << (2 * bits);
  for (let x = -r; x < r; x++) {
    for (let z = z0; z < z1; z++) {
      const s = ((z << bits) ^ x) | 0;
      applySeed18(S, s);
      const y = (((hash32(s) & 0x7fffffff) % 384 - 64) >> 2);
      const id = getBiomeAt(S, 4, x, y, z);
      h ^= hash32((s ^ (id * sh)) | 0);
    }
  }
  return h >>> 0;
}

export function getRef(S, bits) {
  const r = 1 << (bits - 1);
  return getRefRange(S, bits, -r, r);
}
