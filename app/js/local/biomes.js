// Local-SP biome model: vanilla 1.8 biome IDs with 1.8-style climate placement.
// Temperature/rainfall come from seeded noise; Whittaker-style rules pick biomes.
// (Placement echoes 1.8 climate bands; it is not the GenLayer stack, so seeds
// won't match vanilla. SPEC notes this.)
import { makeSimplex2, makeFbm, makeRidged } from './noise.js';

export const SEA = 63;

// id -> gen params. h = base lift above the terrain function, surf = surface style.
export const GEN_BIOMES = {
  0:  { key: 'ocean',       surf: 'gravelWater', tree: null, h: -8,  snow: false, deco: 0.02 },
  24: { key: 'deepOcean',    surf: 'gravelWater', tree: null, h: -16, snow: false, deco: 0.0 },
  10: { key: 'frozenOcean',  surf: 'gravelWater', tree: null, h: -8,  snow: true,  deco: 0.0 },
  16: { key: 'beach',        surf: 'sand',        tree: null, h: 0,   snow: false, deco: 0.02 },
  26: { key: 'coldBeach',    surf: 'sand',        tree: null, h: 0,   snow: true,  deco: 0.01 },
  25: { key: 'stoneBeach',   surf: 'stone',       tree: null, h: 2,   snow: false, deco: 0.0 },
  7:  { key: 'river',        surf: 'gravelWater', tree: null, h: -4,  snow: false, deco: 0.05 },
  11: { key: 'frozenRiver',  surf: 'gravelWater', tree: null, h: -4,  snow: true,  deco: 0.02 },
  2:  { key: 'desert',       surf: 'sand',        tree: null, h: 1,   snow: false, deco: 0.03, cactus: true },
  17: { key: 'desertHills',  surf: 'sand',        tree: null, h: 6,   snow: false, deco: 0.03, cactus: true },
  37: { key: 'mesa',         surf: 'mesa',        tree: null, h: 4,   snow: false, deco: 0.02, cactus: true },
  38: { key: 'mesaPlateau',  surf: 'mesa',        tree: null, h: 14,  snow: false, deco: 0.05, plateau: true },
  39: { key: 'mesaPlateauF', surf: 'mesa',        tree: { type: 'oak', count: 3 }, h: 14, snow: false, deco: 0.2, plateau: true },
  35: { key: 'savanna',      surf: 'grassDry',    tree: { type: 'acacia', count: 2 }, h: 2, snow: false, deco: 0.25 },
  36: { key: 'savannaPlateau', surf: 'grassDry',  tree: { type: 'acacia', count: 3 }, h: 10, snow: false, deco: 0.25, plateau: true },
  1:  { key: 'plains',       surf: 'grass',       tree: null, h: 1,  snow: false, deco: 0.5, plainsTrees: true },
  4:  { key: 'forest',       surf: 'grass',       tree: { type: 'oak', count: 9 }, h: 2, snow: false, deco: 0.6 },
  27: { key: 'birchForest',  surf: 'grass',       tree: { type: 'birch', count: 8 }, h: 2, snow: false, deco: 0.5 },
  29: { key: 'roofedForest', surf: 'grass',       tree: { type: 'roofed', count: 14 }, h: 2, snow: false, deco: 0.4, shrooms: true },
  18: { key: 'forestHills',  surf: 'grass',       tree: { type: 'oak', count: 8 }, h: 8, snow: false, deco: 0.5 },
  5:  { key: 'taiga',        surf: 'grassSnow',   tree: { type: 'spruce', count: 9 }, h: 2, snow: false, deco: 0.4 },
  30: { key: 'coldTaiga',    surf: 'grassSnow',   tree: { type: 'spruce', count: 9 }, h: 2, snow: true, deco: 0.35 },
  32: { key: 'megaTaiga',    surf: 'podzolMix',   tree: { type: 'megaSpruce', count: 11 }, h: 3, snow: false, deco: 0.3, shrooms: true },
  6:  { key: 'swamp',        surf: 'swamp',       tree: { type: 'swamp', count: 4 }, h: -2, snow: false, deco: 0.5, lily: true },
  21: { key: 'jungle',       surf: 'grass',       tree: { type: 'jungle', count: 13 }, h: 2, snow: false, deco: 0.7 },
  23: { key: 'jungleEdge',   surf: 'grass',       tree: { type: 'jungle', count: 6 }, h: 1, snow: false, deco: 0.5 },
  3:  { key: 'extremeHills', surf: 'grassStone',  tree: { type: 'oak', count: 2 }, h: 12, snow: false, deco: 0.2, emerald: true },
  34: { key: 'extremeHillsPlus', surf: 'grassStone', tree: { type: 'spruce', count: 6 }, h: 12, snow: false, deco: 0.3, emerald: true },
  12: { key: 'icePlains',    surf: 'grassSnow',   tree: { type: 'spruce', count: 1 }, h: 1, snow: true, deco: 0.15 },
  20: { key: 'extremeHillsEdge', surf: 'grass',   tree: null, h: 6,  snow: false, deco: 0.15 },
};

export function createClimate(seed) {
  const nCont = makeFbm(makeSimplex2(seed ^ 0x11ab), 4, 900);
  const nTemp = makeFbm(makeSimplex2(seed ^ 0x22cd), 3, 1100);
  const nRain = makeFbm(makeSimplex2(seed ^ 0x33ef), 3, 1100);
  const nHills = makeFbm(makeSimplex2(seed ^ 0x4451), 4, 220);
  const nMount = makeRidged(makeSimplex2(seed ^ 0x5563), 3, 520);
  const nRiver = makeRidged(makeSimplex2(seed ^ 0x6675), 2, 340);
  const nMesa = makeFbm(makeSimplex2(seed ^ 0x7787), 2, 700);
  const nMega = makeFbm(makeSimplex2(seed ^ 0x8899), 2, 600);
  const nVary = makeFbm(makeSimplex2(seed ^ 0x99ab), 2, 260);
  return { nCont, nTemp, nRain, nHills, nMount, nRiver, nMesa, nMega, nVary };
}

// Raw climate + land/ocean fields for a block column.
export function climateAt(cl, x, z) {
  const cont = cl.nCont(x, z);                    // ~[-1,1], >0 land
  const temp = 0.5 + 0.5 * cl.nTemp(x, z);        // ~[0,1]
  const rain = 0.5 + 0.5 * cl.nRain(x, z);        // ~[0,1]
  const hills = Math.max(0, cl.nHills(x, z));     // [0,~1]
  const mount = cl.nMount(x, z);                  // ~[0,1] crest = 1
  const river = 1 - Math.abs(cl.nRiver(x, z) * 2 - 1); // 1 at river center... remapped below
  return { cont, temp, rain, hills, mount, riverR: cl.nRiver(x, z) };
}

// Pick a vanilla biome id for a column. sea = column is below sea level.
export function biomeAt(cl, x, z) {
  const c = climateAt(cl, x, z);
  const riverMask = Math.abs(c.riverR - 0.5) * 2; // 0 at river center line
  const isRiver = riverMask < 0.035 && c.cont > -0.25;
  if (isRiver) return c.temp < 0.2 ? 11 : 7;
  if (c.cont <= -0.12) {
    // ocean
    if (c.cont < -0.5) return c.temp < 0.18 ? 10 : 24;
    if (c.temp < 0.18) return 10;
    return 0;
  }
  if (c.cont < -0.03) {
    // shoreline
    if (c.temp < 0.18) return 26;
    if (c.mount > 0.9) return 25;
    return 16;
  }
  const t = c.temp, r = c.rain;
  // desert family
  if (t > 0.58 && r < 0.35) {
    if (cl.nMesa(x, z) > 0.22) return cl.nVary(x, z) > 0.2 ? 38 : 37;
    return cl.nHills(x + 999, z) > 0.45 ? 17 : 2;
  }
  if (t > 0.55 && r < 0.48) {
    if (cl.nVary(x, z) > 0.25) return 36;
    return 35;
  }
  // jungle family
  if (t > 0.68 && r > 0.55) {
    if (cl.nVary(x, z) > 0.3) return 21;
    return 23;
  }
  // swamp pockets in warm-wet lowlands
  if (t > 0.35 && t < 0.7 && r > 0.55 && cl.nVary(x + 411, z - 317) > 0.3) return 6;
  // cold family
  if (t < 0.14) return 12; // ice plains (hills noise adds the relief)
  if (t < 0.3 && r > 0.3) {
    if (cl.nMega(x, z) > 0.3) return 32;
    return 30;
  }
  // mountains (ridged noise sits ~[0.2,1], mean ~0.6 — only real crests qualify)
  if (c.mount > 0.9) return r > 0.35 ? 34 : 3;
  if (c.mount > 0.84 && t < 0.55) return 20;
  if (c.mount > 0.84) return 3;
  // forest family
  if (r > 0.55) {
    const v = cl.nVary(x - 111, z + 777);
    if (v > 0.42) return 27;
    if (v < -0.42 && t > 0.4) return 29;
    if (c.hills > 0.55) return 18;
    return 4;
  }
  if (r > 0.4) {
    if (t < 0.42) return 5;
    if (c.hills > 0.6) return 18;
    return 4;
  }
  if (t < 0.42 && r > 0.2) return 5;
  return 1;
}

// Terrain height for a column given biome + climate (pure function — no seams).
export function heightAt(cl, x, z, biome) {
  const c = climateAt(cl, x, z);
  const g = GEN_BIOMES[biome] || GEN_BIOMES[1];
  let h;
  if (c.cont <= -0.12) {
    // ocean floor
    h = 46 + (c.cont + 1) * 14 + c.hills * 4;
  } else if (c.cont < -0.03) {
    h = SEA - 1 + c.cont * 30;
  } else {
    h = SEA + 1 + c.cont * 22 + Math.pow(c.hills, 1.6) * 14;
    const m = Math.max(0, (c.mount - 0.55) / 0.45); // 0..1
    h += Math.pow(m, 2.2) * 62;
    h += g.h;
    if (g.plateau) h = SEA + 8 + Math.round((h - SEA - 8) / 9) * 9 + 6;
  }
  const riverMask = Math.abs(c.riverR - 0.5) * 2;
  if (riverMask < 0.06 && c.cont > -0.25) h -= (0.06 - riverMask) / 0.06 * 4;
  if (biome === 6) h = Math.min(h, SEA + 0.5) - 1.5; // swamp low and flat-ish
  if (biome === 37 || biome === 38 || biome === 39) h = Math.max(h, SEA + 2);
  return h;
}
