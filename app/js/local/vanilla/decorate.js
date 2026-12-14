// Vanilla 1.8 overworld populate (ChunkProviderGenerate.populate) — exact port.
//
// Stream per chunk origin (populate lines 398-401): seed the world Random,
// draw two longs, odd-ify, setSeed(x*k + z*l ^ seed). Draws then run in
// populate order; structures (mineshaft/village/stronghold/scattered/
// monument) draw FIRST via vanilla/structures.js (S1: framework + canSpawn
// wired stream-neutral; starts land per-rung).
//
// Sources (1.8 MCP decompiles): ChunkProviderGenerate.java:391-484 (order +
//   gates), WorldGenLakes.java (basin scan + rim/crust rules), World.java
//   (getHeight/getTopSolidOrLiquidBlock/getPrecipitationHeight/canBlockFreeze
//   bodies), Chunk.java (heightMap = first lightOpacity!=0 block + 1),
//   Block.java:296 (opacity = opaque?255:0 — water/lava/leaves/ice skipped),
//   Material.java (solid/movement/liquid flags), BiomeGenBase.java:407-418
//   (getFloatTemperature + Perlin(1234) temperatureNoise).
//
// Owned approximations (documented, revisited if evidence disagrees):
// - getLightFor(SKY) reads 0 during gen (no lighting yet): lake dirt rims
//   stay dirt (the common vanilla outcome), mushroom/gen light checks use
//   pseudoSky() below.
// - getLightFor(BLOCK) reads 0: freeze gates pass on water level 0 in cold
//   biomes.
// - Writes outside the origin chunk clip into the overlay; genChunk merges
//   all 9 origins (U3), so cross-border spill lands correctly; reads outside
//   use the merged carved base.
import { JavaRandom } from '../../modules/shared.js';
import { NoiseGeneratorPerlin, grassNoise } from './terrain.js';
import { structPopulate, structDesertWell } from './structures.js';
import {
  idOf, matIsSolid, matBlocksMove, matIsLiquid, matIsLeaves, matOpacity,
} from './blocks.js';
import { minableVein } from './terrain.js';
import { genDungeonLoot } from './loot.js';

// The freeze pass tests every sky cell for "movement-blocking or liquid".
// Both are pure id predicates, so fold them into one table: the y=255 walk
// below makes millions of these tests per world load.
const MOVE_OR_LIQUID = new Uint8Array(256);
for (let id = 0; id < 256; ++id) MOVE_OR_LIQUID[id] = (matBlocksMove(id) || matIsLiquid(id)) ? 1 : 0;

const M64B = (1n << 64n) - 1n;
function seed64(v) {
  const r = BigInt.asUintN(64, v) & M64B;
  return r >= (1n << 63n) ? r - (1n << 64n) : r;
}

// ---------------------------------------------------------------------------
// populate seed (verbatim lines 398-401)
// ---------------------------------------------------------------------------
export function populateKL(seedBig) {
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const base = new JavaRandom(sb);
  const odd = (v) => (v / 2n) * 2n + 1n;
  return [odd(base.nextLong()), odd(base.nextLong())];
}

export function originRand(seedBig, k, l, cx, cz) {
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  return new JavaRandom(seed64(
    ((BigInt(cx) & M64B) * (k & M64B)) ^
    ((BigInt(cz) & M64B) * (l & M64B)) ^ (sb & M64B)));
}

// ---------------------------------------------------------------------------
// biome temperatures (BiomeGenBase constructors; mutants inherit base)
// ---------------------------------------------------------------------------
const BIOME_TEMP = {
  0: 0.5, 1: 0.8, 2: 2.0, 3: 0.2, 4: 0.7, 5: 0.25, 6: 0.8, 7: 0.5,
  10: 0.0, 11: 0.0, 12: 0.0, 13: 0.0, 14: 0.9, 15: 0.9, 16: 0.8,
  17: 2.0, 18: 0.7, 19: 0.25, 20: 0.2, 21: 0.95, 22: 0.95, 23: 0.95,
  24: 0.5, 25: 0.2, 26: 0.05, 27: 0.7, 28: 0.7, 29: 0.7, 30: -0.5,
  31: -0.5, 32: 0.3, 33: 0.3, 34: 0.2, 35: 1.2, 36: 1.0, 37: 2.0,
  38: 2.0, 39: 2.0,
  129: 0.8, 130: 2.0, 131: 0.2, 132: 0.7, 133: 0.25, 134: 0.8,
  140: 0.0, 149: 0.95, 151: 0.2, 155: 0.7, 156: 0.7, 157: 0.7,
  158: 0.95, 160: 0.3, 161: 0.3, 162: 0.2, 163: 1.1, 164: 1.0, 165: 2.0,
};
const tempNoise = new NoiseGeneratorPerlin(new JavaRandom(1234n), 1);

// getFloatTemperature (BiomeGenBase.java:407)
export function floatTempAt(wx, y, wz, biome) {
  const t = BIOME_TEMP[biome] !== undefined ? BIOME_TEMP[biome] : 0.5;
  if (y > 64) {
    const f = tempNoise.single(wx / 8, wz / 8) * 4;
    return t - (f + y - 64) * 0.05 / 30;
  }
  return t;
}

// ---------------------------------------------------------------------------
// height helpers over get(x,y,z)->state (world coords, -1/undefined = void)
// ---------------------------------------------------------------------------
const stAt = (get, x, y, z) => {
  if (y < 0 || y > 255) return -1;
  const v = get(x, y, z);
  return (v === undefined || v === null) ? -1 : v;
};
const SOL = (v) => v > 0 && matIsSolid(idOf(v));

// Chunk.getHeightValue: topmost light-blocking block + 1 (water, lava,
// leaves and ice are transparent to it). Returns 0 when the column is empty.
export function getHeight(get, x, z) {
  for (let y = 255; y >= 0; --y) {
    const v = stAt(get, x, y, z);
    if (v > 0 && matOpacity(idOf(v)) !== 0) return y + 1;
  }
  return 0;
}

// World.getTopSolidOrLiquidBlock: y of the air above the topmost
// movement-blocking non-leaves block (solid ground). 0 when none.
export function getTopSolidOrLiquid(get, x, z) {
  for (let y = 255; y >= 0; --y) {
    const v = stAt(get, x, y, z);
    if (v <= 0) continue;
    const id = idOf(v);
    if (matBlocksMove(id) && !matIsLeaves(id)) return y + 1;
  }
  return 0;
}

// World.getPrecipitationHeight: y above the topmost movement-blocking or
// liquid block.
export function getPrecipHeight(get, x, z) {
  for (let y = 255; y >= 0; --y) {
    const v = stAt(get, x, y, z);
    if (v <= 0) continue;
    const id = idOf(v);
    if (matBlocksMove(id) || matIsLiquid(id)) return y + 1;
  }
  return 0;
}

// Pseudo skylight for gen-time light checks (no lighting yet): 15 minus one
// per opaque block above (diagonal-spread approximation; exact flood fill is
// out of scope for chunk-local gen).
export function pseudoSky(get, x, y, z) {
  let light = 15;
  for (let yy = 255; yy > y; --yy) {
    const v = stAt(get, x, yy, z);
    if (v > 0 && matOpacity(idOf(v)) !== 0) light -= 1;
    if (light <= 0) return 0;
  }
  return light;
}

// World.canBlockFreezeWater during gen (block light is 0): cold biome +
// still water at the surface.
export function canFreezeWater(get, x, y, z, biome) {
  if (y < 0 || y > 255) return false;
  if (floatTempAt(x, y, z, biome) > 0.15) return false;
  const v = stAt(get, x, y, z);
  if (v < 0) return false;
  const id = idOf(v);
  return (id === 9) && (v & 15) === 0;
}

// ---------------------------------------------------------------------------
// WorldGenLakes (verbatim): carves a water/lava basin or aborts.
// get/set take WORLD coords; set clips (cross-border spill lands in U3).
// biomeAt(x,z) -> biome id for the freeze/mycelium rules.
// ---------------------------------------------------------------------------
const ST_STONE = 1 << 4, ST_GRASS = 2 << 4, ST_DIRT = 3 << 4;
const ST_WATER = 9 << 4, ST_LAVA = 11 << 4;
const ST_MYCE = 110 << 4, ST_ICE = 79 << 4;
const ST_COBBLE = 4 << 4, ST_MOSSY = 48 << 4;
const ST_SAND = 12 << 4, ST_GRAVEL = 13 << 4, ST_CLAY = 82 << 4;
const ST_CHEST = 54 << 4, ST_SPAWNER = 52 << 4;
// pickMobSpawner (WorldGenDungeons.java:163): Skeleton/Zombie/Zombie/Spider.
const DUNGEON_MOBS = [51, 54, 54, 52];

// WorldGenDungeons (verbatim): validates a 5-7 wide rock pocket, hollows it
// to a cobble/mossy shell, places 0-2 loot chests (correctFacing) and a
// spawner. Spawner variant rides in the block meta (1-4 = index+1; meta 0 is
// legacy custom content) so scanChunk assigns the per-dungeon type.
// rec = { chests: [[x,y,z,loot]...] } (loot rolled on the live stream).
export function genDungeon(rand, get, set, px, py, pz, rec) {
  const j = rand.nextInt(2) + 2, k = -j - 1, l = j + 1;
  const k1 = rand.nextInt(2) + 2, l1 = -k1 - 1, i2 = k1 + 1;
  let j2 = 0;
  for (let k2 = k; k2 <= l; ++k2) for (let l2 = -1; l2 <= 4; ++l2) for (let i3 = l1; i3 <= i2; ++i3) {
    const v = stAt(get, px + k2, py + l2, pz + i3);
    const solid = v > 0 && matIsSolid(idOf(v));
    if (l2 === -1 && !solid) return false;
    if (l2 === 4 && !solid) return false;
    if ((k2 === k || k2 === l || i3 === l1 || i3 === i2) && l2 === 0 &&
        v === 0 && stAt(get, px + k2, py + 1, pz + i3) === 0) ++j2;
  }
  if (j2 < 1 || j2 > 5) return false;
  for (let k3 = k; k3 <= l; ++k3) for (let i4 = 3; i4 >= -1; --i4) for (let k4 = l1; k4 <= i2; ++k4) {
    const X = px + k3, Y = py + i4, Z = pz + k4;
    const interior = k3 !== k && i4 !== -1 && k4 !== l1 && k3 !== l && i4 !== 4 && k4 !== i2;
    if (interior) {
      if (idOf(stAt(get, X, Y, Z)) !== 54) set(X, Y, Z, 0);
    } else if (Y >= 0 && !matIsSolid(idOf(stAt(get, X, Y - 1, Z)))) {
      set(X, Y, Z, 0);
    } else {
      const cv = stAt(get, X, Y, Z);
      if (cv > 0 && matIsSolid(idOf(cv)) && idOf(cv) !== 54) {
        set(X, Y, Z, (i4 === -1 && rand.nextInt(4) === 0) ? ST_MOSSY : ST_COBBLE);
      }
    }
  }
  const DIRS = [[0, -1, 3], [0, 1, 2], [-1, 0, 5], [1, 0, 4]];
  for (let q = 0; q < 2; ++q) {
    for (let w = 0; w < 3; ++w) {
      const cxp = px + rand.nextInt(j * 2 + 1) - j;
      const czp = pz + rand.nextInt(k1 * 2 + 1) - k1;
      if (stAt(get, cxp, py, czp) !== 0) continue;
      let n = 0, face = 2, chestAdj = false;
      for (const [dx, dz, meta] of DIRS) {
        const nv = stAt(get, cxp + dx, py, czp + dz);
        if (nv > 0 && idOf(nv) === 54) { chestAdj = true; break; }
        if (nv > 0 && matIsSolid(idOf(nv))) { ++n; face = meta; }
      }
      // correctFacing: placed only with exactly one solid neighbor (j3==1);
      // a chest neighbor keeps default NORTH, else face away from the wall.
      if (n === 1) {
        set(cxp, py, czp, ST_CHEST | (chestAdj ? 2 : face));
        rec.chests.push([cxp, py, czp, genDungeonLoot(rand)]);
        break;
      }
    }
  }
  const mobIdx = rand.nextInt(4);
  set(px, py, pz, ST_SPAWNER | (mobIdx + 1));
  return true;
}

// populate dungeon gate (verbatim: dungeonChance 8 attempts; customized
// useDungeons=false skips with ZERO draws so the stream stays aligned).
export function populateDungeons(cx, cz, rnd, get, set, rec, cust) {
  if (cust && cust.useDungeons === false) return;
  const n = cust ? intOr(cust.dungeonChance, 8) : 8;
  const ox = cx * 16, oz = cz * 16;
  for (let q = 0; q < n; ++q) {
    genDungeon(rnd, get, set,
      ox + rnd.nextInt(16) + 8, rnd.nextInt(256), oz + rnd.nextInt(16) + 8, rec);
  }
}

// int field with vanilla default (customized settings; the default path
// passes no cust and keeps the hardcoded constants below).
const intOr = (v, d) => (typeof v === 'number' && isFinite(v)) ? Math.trunc(v) : d;

// Standard ore generation (BiomeDecorator.generateOres, verbatim order/counts:
// ChunkProviderSettings defaults: dirt 33x10, gravel 33x8, diorite/granite/
// andesite 33x10, coal 17x20, iron 9x20, gold 9x2, redstone 8x8, diamond 8x1,
// lapis 7x1 center-16 spread-16). Runs on the live populate stream.
const ORE_STREAM = [
  [3 << 4, 33, 10, 0, 256],   // dirt
  [13 << 4, 33, 8, 0, 256],   // gravel
  [19, 33, 10, 0, 256],       // diorite (stone:3)
  [17, 33, 10, 0, 256],       // granite (stone:1)
  [21, 33, 10, 0, 256],       // andesite (stone:5)
  [16 << 4, 17, 20, 0, 128],  // coal
  [15 << 4, 9, 20, 0, 64],    // iron
  [14 << 4, 9, 2, 0, 32],     // gold
  [73 << 4, 8, 8, 0, 16],     // redstone
  [56 << 4, 8, 1, 0, 16],     // diamond
];
// (exported for the flat provider's decoration flag; same call, no changes.
// cust carries the customized ore table — null keeps the defaults above,
// so the default path is untouched.)
export function oresInStream(rnd, get, set, ox, oz, cust, direct) {
  const stream = cust ? [
    [3 << 4, intOr(cust.dirtSize, 33), intOr(cust.dirtCount, 10), intOr(cust.dirtMinHeight, 0), intOr(cust.dirtMaxHeight, 256)],
    [13 << 4, intOr(cust.gravelSize, 33), intOr(cust.gravelCount, 8), intOr(cust.gravelMinHeight, 0), intOr(cust.gravelMaxHeight, 256)],
    [19, intOr(cust.dioriteSize, 33), intOr(cust.dioriteCount, 10), intOr(cust.dioriteMinHeight, 0), intOr(cust.dioriteMaxHeight, 256)],
    [17, intOr(cust.graniteSize, 33), intOr(cust.graniteCount, 10), intOr(cust.graniteMinHeight, 0), intOr(cust.graniteMaxHeight, 80)],
    [21, intOr(cust.andesiteSize, 33), intOr(cust.andesiteCount, 10), intOr(cust.andesiteMinHeight, 0), intOr(cust.andesiteMaxHeight, 80)],
    [16 << 4, intOr(cust.coalSize, 17), intOr(cust.coalCount, 20), intOr(cust.coalMinHeight, 0), intOr(cust.coalMaxHeight, 128)],
    [15 << 4, intOr(cust.ironSize, 9), intOr(cust.ironCount, 20), intOr(cust.ironMinHeight, 0), intOr(cust.ironMaxHeight, 64)],
    [14 << 4, intOr(cust.goldSize, 9), intOr(cust.goldCount, 2), intOr(cust.goldMinHeight, 0), intOr(cust.goldMaxHeight, 32)],
    [73 << 4, intOr(cust.redstoneSize, 8), intOr(cust.redstoneCount, 8), intOr(cust.redstoneMinHeight, 0), intOr(cust.redstoneMaxHeight, 16)],
    [56 << 4, intOr(cust.diamondSize, 8), intOr(cust.diamondCount, 1), intOr(cust.diamondMinHeight, 0), intOr(cust.diamondMaxHeight, 16)],
  ] : ORE_STREAM;
  for (const [state, size, count, minH0, maxH0] of stream) {
    let minH = minH0, maxH = maxH0;
    if (maxH < minH) { const t = minH; minH = maxH; maxH = t; }
    else if (maxH === minH) { if (minH < 255) ++maxH; else --minH; }
    for (let q = 0; q < count; ++q) {
      minableVein(rnd, get, set,
        ox + rnd.nextInt(16), rnd.nextInt(maxH - minH) + minH, oz + rnd.nextInt(16),
        state, size, direct);
    }
  }
  // lapis genStandardOre2 (triangular center/spread; vanilla would throw on
  // spread 0 — degenerate custom values fall back to a single draw range).
  const lapC = cust ? intOr(cust.lapisCenterHeight, 16) : 16;
  const lapS = cust ? intOr(cust.lapisSpread, 16) : 16;
  const lapN = cust ? intOr(cust.lapisCount, 1) : 1;
  const lapSize = cust ? intOr(cust.lapisSize, 7) : 7;
  for (let q = 0; q < lapN; ++q) {
    minableVein(rnd, get, set,
      ox + rnd.nextInt(16),
      lapS > 0 ? rnd.nextInt(lapS) + rnd.nextInt(lapS) + lapC - lapS
               : rnd.nextInt(16) + rnd.nextInt(16) + 16 - 16,
      oz + rnd.nextInt(16), 21 << 4, lapSize, direct);
  }
}

// Full populate stream for one origin chunk (vanilla order, structures
// skipped with zero draws — owned gap). Returns all writes (world coords,
// incl. cross-border spill) + rolled chest loot for the 9-origin merge.
export function computeOrigin(ox, oz, seedBig, biomeAt, getBase, structCtx, cust, fast) {
  // fast (optional, worldgen.js only): {flatAt} — enables the fast freeze
  // pass (direct base-flat scans + per-column overlay buckets instead of
  // per-cell generic get()). Bit-exact: merged values equal get() reads.
  // cust (customized ChunkProviderSettings) defaults to structCtx.settings;
  // the explicit param covers structures-disabled customized worlds, where
  // structCtx is null but lakes/ores/dungeons still obey the settings.
  if (!cust) cust = (structCtx && structCtx.settings) || null;
  const [k, l] = populateKL(seedBig);
  const rnd = originRand(seedBig, k, l, ox, oz);
  const overlay = new Map();
  // Injective numeric key, origin-relative (kx/kz biased ±2048, y biased
  // +512; magnitude < 2^44, exact in a double). The old x+','+y+','+z string
  // key allocated + hashed on every get/set (hundreds of thousands per
  // origin); numeric keys avoid all of that. NOTE: JS Maps iterate small
  // integer keys numerically, not in insertion order — safe here because
  // final per-cell values are order-independent (overlay dedupes to the
  // last write; the struct/main partition is exclusive) and cross-origin
  // order lives in the origins array, not in these arrays.
  const key = (x, y, z) => (((x - ox * 16 + 2048) * 4096 + (z - oz * 16 + 2048)) * 2048 + (y + 512));
  const get = (x, y, z) => {
    const v = overlay.get(key(x, y, z));
    if (v !== undefined) return v;
    const b = getBase(x, y, z);
    return (b === undefined || b === null) ? -1 : b;
  };
  // Structural writes (structPopulate) are tracked separately: the worldgen
  // merge applies them FIRST across all origins (vanilla populates structures
  // before everything else, and cross-chunk struct-vs-flora always resolves
  // to struct regardless of session order — unconditional struct writes beat
  // air-conditional flora writes both ways). Same-origin struct/rest
  // interactions are already resolved in-overlay in vanilla order.
  let structPhase = false;
  const structKeys = new Set();
  const set = (x, y, z, s) => {
    const kk = key(x, y, z);
    overlay.set(kk, s);
    // (per-write log arrays were dead weight — the return is rebuilt from
    // the overlay partition below; only struct membership is needed.)
    if (structPhase) structKeys.add(kk);
  };
  const rec = { chests: [], spawns: [], tiles: [], spawners: [], starts: [] };
  // Structures draw FIRST (vanilla populate 405-428); S1 hook is
  // stream-neutral (own rand, no writes); village flag gates lakes.
  structPhase = true;
  const flag = structCtx ?
    structPopulate(ox, oz, seedBig, rnd, get, set, rec, structCtx).village : false;
  structPhase = false;
  // cust rides structCtx.settings when customized (null on the default path
  // so every gate below keeps its hardcoded constant). NOTE cust must flow
  // even when structCtx is null (structures disabled): lakes/ores/dungeons
  // still obey the customized settings in vanilla.
  populateLakes(ox, oz, rnd, get, set, biomeAt, flag, cust);
  populateDungeons(ox, oz, rnd, get, set, rec, cust);
  populateTreePreHook(ox, oz, rnd, get, set, biomeAt);
  populateFloraPreHook(ox, oz, rnd, get, set, biomeAt);
  // PERF (veins): direct overlay/flat access for the ore walk (same Map,
  // same keys, same read order — skips the per-cell get/set closures).
  // structPhase is false here (and in postHook below), so no structKeys
  // tracking is needed on this path.
  const direct = (fast && fast.flatAt) ?
    { ov: overlay, flatAt: fast.flatAt, kox: ox * 16, koz: oz * 16 } : null;
  oresInStream(rnd, get, set, ox * 16, oz * 16, cust, direct);
  populatePatches(ox, oz, rnd, get, set, biomeAt);
  populateTrees(ox, oz, rnd, get, set, biomeAt);
  populateFlora(ox, oz, rnd, get, set, biomeAt);
  populatePostHook(ox, oz, rnd, get, set, biomeAt, direct);
  // Desert wells run at the END of BiomeGenDesert.decorate (after all flora).
  if (structCtx) structDesertWell(ox, oz, seedBig, rnd, get, set, (x, z) => biomeAt(x, z), rec);
  if (fast && fast.flatAt) freezeFast(ox, oz, set, biomeAt, fast.flatAt, overlay);
  else populateFreeze(ox, oz, get, set, biomeAt);
  // Partition the FINAL overlay values: same-origin main-over-struct overwrites
  // stay resolved (their final value rides in structFinal). The merge applies
  // structFinal first across all origins, then mainFinal skipping keys that
  // any origin's struct claimed (unconditional struct beats air-conditional
  // flora both session orders).
  // PERF: flat number arrays (x,y,z,s quads, no per-write array alloc) — the
  // worldgen merge iterates them with indexed loops + integer keys.
  // Bucket by target chunk (3x3 around the origin) so a chunk merge only
  // walks the writes that can land in it. The merge never applies anything
  // outside that 3x3, so dropping those entries is behaviour-identical;
  // insertion order inside each bucket is the overlay's order.
  const writes = new Array(9).fill(null);
  const structFinal = new Array(9).fill(null);
  for (const [kk, s] of overlay) {
    // Exact inverse of key() (powers of two divide evenly below 2^53).
    const y = (kk % 2048) - 512;
    const t = (kk - (kk % 2048)) / 2048;
    const kz = (t % 4096) - 2048;
    const kx = ((t - (t % 4096)) / 4096) - 2048;
    const x = ox * 16 + kx, z = oz * 16 + kz;
    const bx = (x >> 4) - ox + 1, bz = (z >> 4) - oz + 1;
    if (bx < 0 || bx > 2 || bz < 0 || bz > 2) continue;
    const bi = bx * 3 + bz;
    if (structKeys.has(kk)) (structFinal[bi] || (structFinal[bi] = [])).push(x, y, z, s);
    else (writes[bi] || (writes[bi] = [])).push(x, y, z, s);
  }
  return { ox, oz, writes, structWrites: structFinal, chests: rec.chests, spawns: rec.spawns, tiles: rec.tiles, spawners: rec.spawners, starts: rec.starts };
}

export function genLake(rand, get, set, px, py, pz, lakeState, biomeAt) {
  let x = px - 8, y = py, z = pz - 8;
  while (y > 5 && stAt(get, x, y, z) === 0) y--;
  if (y <= 4) return false;
  y -= 4;
  const bx = x, by = y, bz = z;
  const full = new Uint8Array(2048);
  const n = rand.nextInt(4) + 4;
  for (let i = 0; i < n; ++i) {
    const d0 = rand.nextDouble() * 6 + 3;
    const d1 = rand.nextDouble() * 4 + 2;
    const d2 = rand.nextDouble() * 6 + 3;
    const d3 = rand.nextDouble() * (16 - d0 - 2) + 1 + d0 / 2;
    const d4 = rand.nextDouble() * (8 - d1 - 4) + 2 + d1 / 2;
    const d5 = rand.nextDouble() * (16 - d2 - 2) + 1 + d2 / 2;
    for (let l = 1; l < 15; ++l) for (let i1 = 1; i1 < 15; ++i1) for (let j1 = 1; j1 < 7; ++j1) {
      const d6 = (l - d3) / (d0 / 2), d7 = (j1 - d4) / (d1 / 2), d8 = (i1 - d5) / (d2 / 2);
      if (d6 * d6 + d7 * d7 + d8 * d8 < 1) full[(l * 16 + i1) * 8 + j1] = 1;
    }
  }
  const edge = (k1, k, l2) => {
    if (full[(k1 * 16 + l2) * 8 + k]) return false;
    if (k1 < 15 && full[((k1 + 1) * 16 + l2) * 8 + k]) return true;
    if (k1 > 0 && full[((k1 - 1) * 16 + l2) * 8 + k]) return true;
    if (l2 < 15 && full[(k1 * 16 + l2 + 1) * 8 + k]) return true;
    if (l2 > 0 && full[(k1 * 16 + l2 - 1) * 8 + k]) return true;
    if (k < 7 && full[(k1 * 16 + l2) * 8 + k + 1]) return true;
    if (k > 0 && full[(k1 * 16 + l2) * 8 + k - 1]) return true;
    return false;
  };
  for (let k1 = 0; k1 < 16; ++k1) for (let l2 = 0; l2 < 16; ++l2) for (let k = 0; k < 8; ++k) {
    if (!edge(k1, k, l2)) continue;
    const v = stAt(get, bx + k1, by + k, bz + l2);
    if (v < 0) return false;
    const id = idOf(v);
    if (k >= 4 && matIsLiquid(id)) return false;
    if (k < 4 && !matIsSolid(id) && v !== lakeState) return false;
  }
  const isLava = lakeState === ST_LAVA;
  for (let l1 = 0; l1 < 16; ++l1) for (let i3 = 0; i3 < 16; ++i3) for (let i4 = 0; i4 < 8; ++i4) {
    if (full[(l1 * 16 + i3) * 8 + i4]) set(bx + l1, by + i4, bz + i3, i4 >= 4 ? 0 : lakeState);
  }
  // lava crust: solid rim cells bake to stone (draw-gated on k<4)
  if (isLava) {
    for (let j2 = 0; j2 < 16; ++j2) for (let k3 = 0; k3 < 16; ++k3) for (let k4 = 0; k4 < 8; ++k4) {
      if (!edge(j2, k4, k3)) continue;
      if (k4 < 4 || rand.nextInt(2) !== 0) {
        const v = stAt(get, bx + j2, by + k4, bz + k3);
        if (v > 0 && matIsSolid(idOf(v))) set(bx + j2, by + k4, bz + k3, ST_STONE);
      }
    }
  }
  // water freeze cap in cold biomes (block light is 0 at gen)
  if (!isLava) {
    for (let k2 = 0; k2 < 16; ++k2) for (let l3 = 0; l3 < 16; ++l3) {
      if (canFreezeWater(get, bx + k2, by + 4, bz + l3, biomeAt(bx + k2, bz + l3))) {
        set(bx + k2, by + 4, bz + l3, ST_ICE);
      }
    }
  }
  return true;
}

// Sand/gravel/clay underwater patches (WorldGenSand/WorldGenClay verbatim +
// BiomeDecorator.genDecorations order/counts: sandGen(sand,7) x sandPerChunk2,
// clayGen(4) x clayPerChunk, gravelAsSandGen(gravel,6) x sandPerChunk; swamp
// zeroes both sand counts. Positions are getTopSolidOrLiquidBlock of
// origin+(nextInt(16)+8); the gen itself requires water AT that position, so
// most attempts are no-ops on dry land — vanilla-correct.
export function genPatch(rand, get, set, px, py, pz, fillState, radius, isClay) {
  const pv = stAt(get, px, py, pz);
  if (pv <= 0) return false;
  const pid = idOf(pv);
  if (pid !== 8 && pid !== 9) return false;
  const i = rand.nextInt(radius - 2) + 2;
  const j = isClay ? 1 : 2;
  for (let k = px - i; k <= px + i; ++k) {
    for (let l = pz - i; l <= pz + i; ++l) {
      const i1 = k - px, j1 = l - pz;
      if (i1 * i1 + j1 * j1 > i * i) continue;
      for (let k1 = py - j; k1 <= py + j; ++k1) {
        const bv = stAt(get, k, k1, l);
        if (bv <= 0) continue;
        const bid = idOf(bv);
        if (!isClay ? (bid === 3 || bid === 2) : (bid === 3 || bid === 82)) {
          set(k, k1, l, fillState);
        }
      }
    }
  }
  return true;
}

export function populatePatches(cx, cz, rnd, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  const centerBiome = biomeAt(ox + 16, oz + 16);
  const sandPerChunk2 = isSwampDeco(centerBiome) ? 0 : 3;
  const sandPerChunk = isSwampDeco(centerBiome) ? 0 : 1;
  const clayPerChunk = 1;
  for (let q = 0; q < sandPerChunk2; ++q) {
    const jx = ox + rnd.nextInt(16) + 8, kz = oz + rnd.nextInt(16) + 8;
    genPatch(rnd, get, set, jx, getTopSolidOrLiquid(get, jx, kz), kz, ST_SAND, 7, false);
  }
  for (let q = 0; q < clayPerChunk; ++q) {
    const jx = ox + rnd.nextInt(16) + 8, kz = oz + rnd.nextInt(16) + 8;
    genPatch(rnd, get, set, jx, getTopSolidOrLiquid(get, jx, kz), kz, ST_CLAY, 4, true);
  }
  for (let q = 0; q < sandPerChunk; ++q) {
    const jx = ox + rnd.nextInt(16) + 8, kz = oz + rnd.nextInt(16) + 8;
    genPatch(rnd, get, set, jx, getTopSolidOrLiquid(get, jx, kz), kz, ST_GRAVEL, 6, false);
  }
}

const ST_LOG = 17 << 4, ST_LEAVES = 18 << 4, ST_VINE = 106 << 4, ST_COCOA = 127 << 4;

// WorldGenAbstractTree.func_150523_a (space check): air/leaves/grass/dirt/
// log/log2/sapling/vine are passable, everything else blocks.
function treeSpaceOk(get, x, y, z) {
  if (y < 0 || y > 255) return false;
  const v = stAt(get, x, y, z);
  if (v === 0) return true;
  if (v < 0) return false;
  const id = idOf(v);
  return matIsLeaves(id) || id === 2 || id === 3 || id === 17 || id === 162 ||
    id === 6 || id === 106;
}

const airOrLeafOrVine = (get, x, y, z) => {
  const v = stAt(get, x, y, z);
  if (v === 0) return true;
  if (v < 0) return false;
  const id = idOf(v);
  return matIsLeaves(id) || id === 106;
};

// Plane.HORIZONTAL order N/E/S/W (EnumFacing.java:454); ox/oz = opposite
// offset (cocoa spot), coco = facing horizIdx (S0/W1/N2/E3, BlockCocoa).
// vine = bit of the side FACING the trunk (opposite of the offset): a vine
// west of wood carries EAST (BlockVine.EAST). Bits S1/W2/N4/E8
// (BlockVine.java:437). WorldGenTrees trunk/canopy loops draw explicit
// W,E,N,S order (lines 143-161, 182-205); cocoa loop uses HORIZONTAL order.
const TREE_SIDES = [
  { dx: 0, dz: -1, ox: 0, oz: 1, vine: 1, coco: 2 },   // NORTH offset
  { dx: 1, dz: 0, ox: -1, oz: 0, vine: 2, coco: 3 },   // EAST offset
  { dx: 0, dz: 1, ox: 0, oz: -1, vine: 4, coco: 0 },   // SOUTH offset
  { dx: -1, dz: 0, ox: 1, oz: 0, vine: 8, coco: 1 },   // WEST offset
];
// Explicit W,E,N,S draw order for trunk-side + canopy-hang vine loops.
const VINE_ORDER = [TREE_SIDES[3], TREE_SIDES[1], TREE_SIDES[0], TREE_SIDES[2]];

// WorldGenTrees (verbatim): oak/small-tree shape; wood/leaves/vinesGrow params
// mirror the constructor variants (jungle passes vinesGrow=true + cocoa).
// opts: { minH, wood, leaves, vines }.
export function genTrees(rand, get, set, px, py, pz, opts) {
  const o = opts || {};
  const minH = o.minH !== undefined ? o.minH : 4;
  const wood = o.wood !== undefined ? o.wood : ST_LOG;
  const leaves = o.leaves !== undefined ? o.leaves : ST_LEAVES;
  const vines = !!o.vines;
  const i = rand.nextInt(3) + minH;
  if (py < 1 || py + i + 1 > 256) return false;
  for (let j = py; j <= py + 1 + i; ++j) {
    let k = 1;
    if (j === py) k = 0;
    if (j >= py + 1 + i - 2) k = 2;
    for (let l = px - k; l <= px + k; ++l) {
      for (let i1 = pz - k; i1 <= pz + k; ++i1) {
        if (!treeSpaceOk(get, l, j, i1)) return false;
      }
    }
  }
  const below = idOf(stAt(get, px, py - 1, pz));
  if (below !== 2 && below !== 3 && below !== 60) return false;
  if (py >= 256 - i - 1) return false;
  // func_175921_a: soil becomes dirt (block check — podzol/coarse qualify
  // as dirt and are NOT converted).
  if (idOf(stAt(get, px, py - 1, pz)) !== 3) set(px, py - 1, pz, ST_DIRT);
  for (let i3 = py - 3 + i; i3 <= py + i; ++i3) {
    const i4 = i3 - (py + i);
    const j1 = 1 - Math.trunc(i4 / 2);
    for (let k1 = px - j1; k1 <= px + j1; ++k1) {
      const l1 = k1 - px;
      for (let i2 = pz - j1; i2 <= pz + j1; ++i2) {
        const j2 = i2 - pz;
        if (Math.abs(l1) !== j1 || Math.abs(j2) !== j1 ||
            (rand.nextInt(2) !== 0 && i4 !== 0)) {
          if (airOrLeafOrVine(get, k1, i3, i2)) set(k1, i3, i2, leaves);
        }
      }
    }
  }
  for (let j3 = 0; j3 < i; ++j3) {
    if (airOrLeafOrVine(get, px, py + j3, pz)) {
      set(px, py + j3, pz, wood);
      if (vines && j3 > 0) {
        for (const s of VINE_ORDER) {
          if (rand.nextInt(3) > 0 &&
              stAt(get, px + s.dx, py + j3, pz + s.dz) === 0) {
            set(px + s.dx, py + j3, pz + s.dz, ST_VINE | s.vine);
          }
        }
      }
    }
  }
  if (vines) {
    for (let k3 = py - 3 + i; k3 <= py + i; ++k3) {
      const j4 = k3 - (py + i);
      const k4 = 2 - Math.trunc(j4 / 2);
      for (let l4 = px - k4; l4 <= px + k4; ++l4) {
        for (let i5 = pz - k4; i5 <= pz + k4; ++i5) {
          const v = stAt(get, l4, k3, i5);
          if (v > 0 && matIsLeaves(idOf(v))) {
            for (const s of VINE_ORDER) {
              if (rand.nextInt(4) === 0 &&
                  stAt(get, l4 + s.dx, k3, i5 + s.dz) === 0) {
                vineDown(get, set, l4 + s.dx, k3, i5 + s.dz, s.vine);
              }
            }
          }
        }
      }
    }
    if (rand.nextInt(5) === 0 && i > 5) {
      for (let l3 = 0; l3 < 2; ++l3) {
        for (const s of TREE_SIDES) {
          if (rand.nextInt(4 - l3) === 0) {
            const age = rand.nextInt(3);
            set(px + s.ox, py + i - 5 + l3, pz + s.oz,
              ST_COCOA | (s.coco | (age << 2)));
          }
        }
      }
    }
  }
  return true;
}

// func_181650_b: vine + up-to-4 hanging below while air.
function vineDown(get, set, x, y, z, bit) {
  set(x, y, z, ST_VINE | bit);
  let n = 4, yy = y - 1;
  while (n > 0 && stAt(get, x, yy, z) === 0) {
    set(x, yy, z, ST_VINE | bit);
    yy -= 1;
    --n;
  }
}

// !isFullBlock() for canopies (Block.java:207-210,295): fullBlock is set
// from isOpaqueCube() at registration, so on a server (no graphics level)
// leaves count as FULL while air/water/plants/snow/vine do not. Opaque cube
// in our model = matOpacity()!=0.
const canopyReplaceable = (get, x, y, z) => {
  const v = stAt(get, x, y, z);
  if (v === 0) return true;
  if (v < 0) return false;
  const id = idOf(v);
  return matOpacity(id) === 0 && !matIsLeaves(id);
};

const ST_SPRUCE_LOG = (17 << 4) | 1, ST_SPRUCE_LEAVES = (18 << 4) | 1;

// WorldGenTaiga1 (verbatim): tall spruce 7-11, radius ramps 0->l then pinches,
// corners skipped for radius>0, leaves only where !isFullBlock, trunk
// overwrites air/leaves-material only, soil grass/dirt (no farmland).
export function genTaiga1(rand, get, set, px, py, pz) {
  const i = rand.nextInt(5) + 7;
  const j = i - rand.nextInt(2) - 3;
  const k = i - j;
  const l = 1 + rand.nextInt(k + 1);
  if (py < 1 || py + i + 1 > 256) return false;
  for (let i1 = py; i1 <= py + 1 + i; ++i1) {
    const j1 = (i1 - py < j) ? 0 : l;
    for (let k1 = px - j1; k1 <= px + j1; ++k1) {
      for (let l1 = pz - j1; l1 <= pz + j1; ++l1) {
        if (!treeSpaceOk(get, k1, i1, l1)) return false;
      }
    }
  }
  const soil = idOf(stAt(get, px, py - 1, pz));
  if (soil !== 2 && soil !== 3) return false;
  if (py >= 256 - i - 1) return false;
  if (idOf(stAt(get, px, py - 1, pz)) !== 3) set(px, py - 1, pz, ST_DIRT);
  let k2 = 0;
  for (let l2 = py + i; l2 >= py + j; --l2) {
    for (let j3 = px - k2; j3 <= px + k2; ++j3) {
      const k3 = j3 - px;
      for (let i2 = pz - k2; i2 <= pz + k2; ++i2) {
        const j2 = i2 - pz;
        if (Math.abs(k3) !== k2 || Math.abs(j2) !== k2 || k2 <= 0) {
          if (canopyReplaceable(get, j3, l2, i2)) set(j3, l2, i2, ST_SPRUCE_LEAVES);
        }
      }
    }
    if (k2 >= 1 && l2 === py + j + 1) --k2;
    else if (k2 < l) ++k2;
  }
  for (let i3 = 0; i3 < i - 1; ++i3) {
    const v = stAt(get, px, py + i3, pz);
    if (v === 0 || (v > 0 && matIsLeaves(idOf(v)))) set(px, py + i3, pz, ST_SPRUCE_LOG);
  }
  return true;
}

// WorldGenShrub (verbatim, jungle undergrowth): sinks through air/leaves to
// dirt/grass, 1 log + 3 leaf layers (5/3/1, corner coin-flip), leaves where
// !isFullBlock. ALWAYS returns true (vanilla quirk — bad soil draws nothing).
export function genShrub(rand, get, set, px, py, pz, wood, leaves) {
  let y = py;
  for (;;) {
    const v = stAt(get, px, y, pz);
    const airy = v === 0 || (v > 0 && matIsLeaves(idOf(v)));
    if (!airy || y <= 0) break;
    y -= 1;
  }
  const soil = idOf(stAt(get, px, y, pz));
  if (soil === 2 || soil === 3) {
    y += 1;
    set(px, y, pz, wood);
    for (let i = y; i <= y + 2; ++i) {
      const kk = 2 - (i - y);
      for (let l = px - kk; l <= px + kk; ++l) {
        const i1 = l - px;
        for (let j1 = pz - kk; j1 <= pz + kk; ++j1) {
          const k1 = j1 - pz;
          if (Math.abs(i1) !== kk || Math.abs(k1) !== kk || rand.nextInt(2) !== 0) {
            if (canopyReplaceable(get, l, i, j1)) set(l, i, j1, leaves);
          }
        }
      }
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// U5 continued: remaining vanilla tree generators (verbatim ports).
// ---------------------------------------------------------------------------

const ST_BIRCH_LOG = (17 << 4) | 2, ST_BIRCH_LEAVES = (18 << 4) | 2;
const ST_JUNGLE_LOG = (17 << 4) | 3, ST_JUNGLE_LEAVES = (18 << 4) | 3;
const ST_ACACIA_LOG = 162 << 4, ST_ACACIA_LEAVES = 161 << 4;
const ST_DARKOAK_LOG = (162 << 4) | 1, ST_DARKOAK_LEAVES = (161 << 4) | 1;
const ST_PODZOL = (3 << 4) | 2, ST_MYCEL = 110 << 4;
const ST_BROWN_SHROOM = 99 << 4, ST_RED_SHROOM = 100 << 4;
const ST_BIGLOG_X = (17 << 4) | 4, ST_BIGLOG_Z = (17 << 4) | 8;

// material air/leaves (no vine): canopy/trunk writes in Forest/Taiga2/
// Savanna/Canopy/Mega (vanilla checks getMaterial() == air || == leaves).
const airOrLeaf = (get, x, y, z) => {
  const v = stAt(get, x, y, z);
  if (v === 0) return true;
  if (v < 0) return false;
  return matIsLeaves(idOf(v));
};
const isWaterId = (id) => id === 8 || id === 9;

// WorldGenTaiga2 (verbatim): squat spruce 6-9, radius profile driven by
// j(1-2)/l(2-3) with i3/j3/k3 state machine, strict air/leaves space check
// (NOT func_150523_a — grass/dirt/log block it), soil grass/dirt/farmland,
// !isFullBlock canopy, trunk shorter than canopy top by nextInt(3).
export function genTaiga2(rand, get, set, px, py, pz) {
  const i = rand.nextInt(4) + 6;
  const j = 1 + rand.nextInt(2);
  const k = i - j;
  const l = 2 + rand.nextInt(2);
  if (py < 1 || py + i + 1 > 256) return false;
  for (let i1 = py; i1 <= py + 1 + i; ++i1) {
    const j1 = (i1 - py < j) ? 0 : l;
    for (let k1 = px - j1; k1 <= px + j1; ++k1) {
      for (let l1 = pz - j1; l1 <= pz + j1; ++l1) {
        if (i1 < 0 || i1 >= 256) return false;
        const v = stAt(get, k1, i1, l1);
        if (!(v === 0 || (v > 0 && matIsLeaves(idOf(v))))) return false;
      }
    }
  }
  const soil = idOf(stAt(get, px, py - 1, pz));
  if (soil !== 2 && soil !== 3 && soil !== 60) return false;
  if (py >= 256 - i - 1) return false;
  if (soil !== 3) set(px, py - 1, pz, ST_DIRT);
  let i3 = rand.nextInt(2), j3 = 1, k3 = 0;
  for (let l3 = 0; l3 <= k; ++l3) {
    const j4 = py + i - l3;
    for (let i2 = px - i3; i2 <= px + i3; ++i2) {
      const j2 = i2 - px;
      for (let k2 = pz - i3; k2 <= pz + i3; ++k2) {
        const l2 = k2 - pz;
        if (Math.abs(j2) !== i3 || Math.abs(l2) !== i3 || i3 <= 0) {
          if (canopyReplaceable(get, i2, j4, k2)) set(i2, j4, k2, ST_SPRUCE_LEAVES);
        }
      }
    }
    if (i3 >= j3) {
      i3 = k3; k3 = 1; ++j3;
      if (j3 > l) j3 = l;
    } else {
      ++i3;
    }
  }
  const i4 = rand.nextInt(3);
  for (let k4 = 0; k4 < i - i4; ++k4) {
    if (airOrLeaf(get, px, py + k4, pz)) set(px, py + k4, pz, ST_SPRUCE_LOG);
  }
  return true;
}

// WorldGenForest (verbatim): birch 5-7 (+0-6 when extra), oak-shape canopy
// (radius 1-trunc(k/2), corner coin-flip), air/leaves-only writes.
export function genForest(rand, get, set, px, py, pz, extra) {
  let i = rand.nextInt(3) + 5;
  if (extra) i += rand.nextInt(7);
  if (py < 1 || py + i + 1 > 256) return false;
  for (let j = py; j <= py + 1 + i; ++j) {
    let k = 1;
    if (j === py) k = 0;
    if (j >= py + 1 + i - 2) k = 2;
    for (let l = px - k; l <= px + k; ++l) {
      for (let i1 = pz - k; i1 <= pz + k; ++i1) {
        if (j < 0 || j >= 256 || !treeSpaceOk(get, l, j, i1)) return false;
      }
    }
  }
  const soil = idOf(stAt(get, px, py - 1, pz));
  if (soil !== 2 && soil !== 3 && soil !== 60) return false;
  if (py >= 256 - i - 1) return false;
  if (soil !== 3) set(px, py - 1, pz, ST_DIRT);
  for (let i2 = py - 3 + i; i2 <= py + i; ++i2) {
    const k2 = i2 - (py + i);
    const l2 = 1 - Math.trunc(k2 / 2);
    for (let i3 = px - l2; i3 <= px + l2; ++i3) {
      const j1 = i3 - px;
      for (let k1 = pz - l2; k1 <= pz + l2; ++k1) {
        const l1 = k1 - pz;
        if (Math.abs(j1) !== l2 || Math.abs(l1) !== l2 ||
            (rand.nextInt(2) !== 0 && k2 !== 0)) {
          if (airOrLeaf(get, i3, i2, k1)) set(i3, i2, k1, ST_BIRCH_LEAVES);
        }
      }
    }
  }
  for (let j2 = 0; j2 < i; ++j2) {
    if (airOrLeaf(get, px, py + j2, pz)) set(px, py + j2, pz, ST_BIRCH_LOG);
  }
  return true;
}

// WorldGenSwamp (verbatim): sinks through water, wide top (radius 3),
// water tolerated only at base layer, soil grass/dirt (NO farmland),
// trunk overwrites air/leaves/water, W,E,N,S canopy vines with hang.
export function genSwamp(rand, get, set, px, py, pz) {
  let y = py;
  const i = rand.nextInt(4) + 5;
  for (;;) {
    const bid = idOf(stAt(get, px, y - 1, pz));
    if (!isWaterId(bid)) break;
    y -= 1;
  }
  if (y < 1 || y + i + 1 > 256) return false;
  for (let j = y; j <= y + 1 + i; ++j) {
    let k = 1;
    if (j === y) k = 0;
    if (j >= y + 1 + i - 2) k = 3;
    for (let l = px - k; l <= px + k; ++l) {
      for (let i1 = pz - k; i1 <= pz + k; ++i1) {
        if (j < 0 || j >= 256) return false;
        const v = stAt(get, l, j, i1);
        const airy = v === 0 || (v > 0 && matIsLeaves(idOf(v)));
        if (!airy) {
          if (!(isWaterId(idOf(v)) && j === y)) return false;
        }
      }
    }
  }
  const soil = idOf(stAt(get, px, y - 1, pz));
  if (soil !== 2 && soil !== 3) return false;
  if (y >= 256 - i - 1) return false;
  if (soil !== 3) set(px, y - 1, pz, ST_DIRT);
  for (let l1 = y - 3 + i; l1 <= y + i; ++l1) {
    const k2 = l1 - (y + i);
    const i3 = 2 - Math.trunc(k2 / 2);
    for (let k3 = px - i3; k3 <= px + i3; ++k3) {
      const l3 = k3 - px;
      for (let j1 = pz - i3; j1 <= pz + i3; ++j1) {
        const k1 = j1 - pz;
        if (Math.abs(l3) !== i3 || Math.abs(k1) !== i3 ||
            (rand.nextInt(2) !== 0 && k2 !== 0)) {
          if (canopyReplaceable(get, k3, l1, j1)) set(k3, l1, j1, ST_LEAVES);
        }
      }
    }
  }
  for (let i2 = 0; i2 < i; ++i2) {
    const v = stAt(get, px, y + i2, pz);
    if (v === 0 || (v > 0 && (matIsLeaves(idOf(v)) || isWaterId(idOf(v))))) {
      set(px, y + i2, pz, ST_LOG);
    }
  }
  for (let j2 = y - 3 + i; j2 <= y + i; ++j2) {
    const l2 = j2 - (y + i);
    const j3 = 2 - Math.trunc(l2 / 2);
    for (let i4 = px - j3; i4 <= px + j3; ++i4) {
      for (let j4 = pz - j3; j4 <= pz + j3; ++j4) {
        const v = stAt(get, i4, j2, j4);
        if (v > 0 && matIsLeaves(idOf(v))) {
          for (const s of VINE_ORDER) {
            if (rand.nextInt(4) === 0 &&
                stAt(get, i4 + s.dx, j2, j4 + s.dz) === 0) {
              vineDown(get, set, i4 + s.dx, j2, j4 + s.dz, s.vine);
            }
          }
        }
      }
    }
  }
  return true;
}

// WorldGenSavannaTree (verbatim): acacia 5-9 with diagonal drift trunk,
// flat-top 7x7-minus-corners canopy + 3x3 cap + 4 arms, optional second
// branch (different facing) with 5x5 canopy. Soil grass/dirt (NO farmland).
function savannaLeaf(get, set, x, y, z) {
  if (airOrLeaf(get, x, y, z)) set(x, y, z, ST_ACACIA_LEAVES);
}
export function genSavanna(rand, get, set, px, py, pz) {
  const i = rand.nextInt(3) + rand.nextInt(3) + 5;
  if (py < 1 || py + i + 1 > 256) return false;
  for (let j = py; j <= py + 1 + i; ++j) {
    let k = 1;
    if (j === py) k = 0;
    if (j >= py + 1 + i - 2) k = 2;
    for (let l = px - k; l <= px + k; ++l) {
      for (let i1 = pz - k; i1 <= pz + k; ++i1) {
        if (j < 0 || j >= 256 || !treeSpaceOk(get, l, j, i1)) return false;
      }
    }
  }
  const soil = idOf(stAt(get, px, py - 1, pz));
  if (soil !== 2 && soil !== 3) return false;
  if (py >= 256 - i - 1) return false;
  if (soil !== 3) set(px, py - 1, pz, ST_DIRT);
  const dir = TREE_SIDES[rand.nextInt(4)];
  const k2 = i - rand.nextInt(4) - 1;
  let l2 = 3 - rand.nextInt(3);
  let i3 = px, j1 = pz, k1 = 0;
  for (let l1 = 0; l1 < i; ++l1) {
    const i2 = py + l1;
    if (l1 >= k2 && l2 > 0) {
      i3 += dir.dx; j1 += dir.dz; --l2;
    }
    if (airOrLeaf(get, i3, i2, j1)) {
      set(i3, i2, j1, ST_ACACIA_LOG);
      k1 = i2;
    }
  }
  for (let j3 = -3; j3 <= 3; ++j3) {
    for (let i4 = -3; i4 <= 3; ++i4) {
      if (Math.abs(j3) !== 3 || Math.abs(i4) !== 3) savannaLeaf(get, set, i3 + j3, k1, j1 + i4);
    }
  }
  ++k1;
  for (let k3 = -1; k3 <= 1; ++k3) {
    for (let j4 = -1; j4 <= 1; ++j4) savannaLeaf(get, set, i3 + k3, k1, j1 + j4);
  }
  savannaLeaf(get, set, i3 + 2, k1, j1);
  savannaLeaf(get, set, i3 - 2, k1, j1);
  savannaLeaf(get, set, i3, k1, j1 + 2);
  savannaLeaf(get, set, i3, k1, j1 - 2);
  i3 = px; j1 = pz;
  const dir1 = TREE_SIDES[rand.nextInt(4)];
  if (dir1 !== dir) {
    const l3 = k2 - rand.nextInt(2) - 1;
    let k4 = 1 + rand.nextInt(3);
    k1 = 0;
    for (let l4 = l3; l4 < i && k4 > 0; --k4) {
      if (l4 >= 1) {
        const j2 = py + l4;
        i3 += dir1.dx; j1 += dir1.dz;
        if (airOrLeaf(get, i3, j2, j1)) {
          set(i3, j2, j1, ST_ACACIA_LOG);
          k1 = j2;
        }
      }
      ++l4;
    }
    if (k1 > 0) {
      for (let i5 = -2; i5 <= 2; ++i5) {
        for (let k5 = -2; k5 <= 2; ++k5) {
          if (Math.abs(i5) !== 2 || Math.abs(k5) !== 2) savannaLeaf(get, set, i3 + i5, k1, j1 + k5);
        }
      }
      ++k1;
      for (let j5 = -1; j5 <= 1; ++j5) {
        for (let l5 = -1; l5 <= 1; ++l5) savannaLeaf(get, set, i3 + j5, k1, j1 + l5);
      }
    }
  }
  return true;
}

// WorldGenCanopyTree (verbatim): 2x2 dark-oak 6-9, leaning trunk, 6x6
// mirrored cap layers, 8x8 disc, outer side strands. Leaves write on AIR
// only (func_150526_a); logs write where func_150523_a passes. Soil
// grass/dirt only, dirt-ifies the full 2x2.
function canopyAir(get, set, x, y, z) {
  if (stAt(get, x, y, z) === 0) set(x, y, z, ST_DARKOAK_LEAVES);
}
function canopyLog(get, set, x, y, z) {
  if (treeSpaceOk(get, x, y, z)) set(x, y, z, ST_DARKOAK_LOG);
}
function canopySpace(get, px, py, pz, h) {
  for (let l = 0; l <= h + 1; ++l) {
    let r = 1;
    if (l === 0) r = 0;
    if (l >= h - 1) r = 2;
    for (let a = -r; a <= r; ++a) {
      for (let b = -r; b <= r; ++b) {
        if (!treeSpaceOk(get, px + a, py + l, pz + b)) return false;
      }
    }
  }
  return true;
}
export function genCanopy(rand, get, set, px, py, pz) {
  const i = rand.nextInt(3) + rand.nextInt(2) + 6;
  if (py < 1 || py + i + 1 >= 256) return false;
  {
    const s = idOf(stAt(get, px, py - 1, pz));
    if (s !== 2 && s !== 3) return false;
  }
  if (!canopySpace(get, px, py, pz, i)) return false;
  if (idOf(stAt(get, px, py - 1, pz)) !== 3) set(px, py - 1, pz, ST_DIRT);
  if (idOf(stAt(get, px + 1, py - 1, pz)) !== 3) set(px + 1, py - 1, pz, ST_DIRT);
  if (idOf(stAt(get, px, py - 1, pz + 1)) !== 3) set(px, py - 1, pz + 1, ST_DIRT);
  if (idOf(stAt(get, px + 1, py - 1, pz + 1)) !== 3) set(px + 1, py - 1, pz + 1, ST_DIRT);
  const dir = TREE_SIDES[rand.nextInt(4)];
  const i1 = i - rand.nextInt(4);
  let j1 = 2 - rand.nextInt(3);
  let k1 = px, l1 = pz;
  const top = py + i - 1;
  for (let j2 = 0; j2 < i; ++j2) {
    if (j2 >= i1 && j1 > 0) {
      k1 += dir.dx; l1 += dir.dz; --j1;
    }
    const k2 = py + j2;
    canopyLog(get, set, k1, k2, l1);
    canopyLog(get, set, k1 + 1, k2, l1);
    canopyLog(get, set, k1, k2, l1 + 1);
    canopyLog(get, set, k1 + 1, k2, l1 + 1);
  }
  for (let i3 = -2; i3 <= 0; ++i3) {
    for (let l3 = -2; l3 <= 0; ++l3) {
      canopyAir(get, set, k1 + i3, top - 1, l1 + l3);
      canopyAir(get, set, 1 + k1 - i3, top - 1, l1 + l3);
      canopyAir(get, set, k1 + i3, top - 1, 1 + l1 - l3);
      canopyAir(get, set, 1 + k1 - i3, top - 1, 1 + l1 - l3);
      if ((i3 > -2 || l3 > -1) && (i3 !== -1 || l3 !== -2)) {
        canopyAir(get, set, k1 + i3, top + 1, l1 + l3);
        canopyAir(get, set, 1 + k1 - i3, top + 1, l1 + l3);
        canopyAir(get, set, k1 + i3, top + 1, 1 + l1 - l3);
        canopyAir(get, set, 1 + k1 - i3, top + 1, 1 + l1 - l3);
      }
    }
  }
  if (rand.nextBoolean()) {
    canopyAir(get, set, k1, top + 2, l1);
    canopyAir(get, set, k1 + 1, top + 2, l1);
    canopyAir(get, set, k1 + 1, top + 2, l1 + 1);
    canopyAir(get, set, k1, top + 2, l1 + 1);
  }
  for (let j3 = -3; j3 <= 4; ++j3) {
    for (let i4 = -3; i4 <= 4; ++i4) {
      if ((j3 !== -3 || i4 !== -3) && (j3 !== -3 || i4 !== 4) &&
          (j3 !== 4 || i4 !== -3) && (j3 !== 4 || i4 !== 4) &&
          (Math.abs(j3) < 3 || Math.abs(i4) < 3)) {
        canopyAir(get, set, k1 + j3, top, l1 + i4);
      }
    }
  }
  for (let k3 = -1; k3 <= 2; ++k3) {
    for (let j4 = -1; j4 <= 2; ++j4) {
      if ((k3 < 0 || k3 > 1 || j4 < 0 || j4 > 1) && rand.nextInt(3) === 0) {
        const l4 = rand.nextInt(3) + 2;
        for (let i5 = 0; i5 < l4; ++i5) {
          canopyLog(get, set, px + k3, top - i5 - 1, pz + j4);
        }
        for (let j5 = -1; j5 <= 1; ++j5) {
          for (let l2 = -1; l2 <= 1; ++l2) canopyAir(get, set, k1 + k3 + j5, top, l1 + j4 + l2);
        }
        for (let k5 = -2; k5 <= 2; ++k5) {
          for (let l5 = -2; l5 <= 2; ++l5) {
            if (Math.abs(k5) !== 2 || Math.abs(l5) !== 2) canopyAir(get, set, k1 + k3 + k5, top - 1, l1 + j4 + l5);
          }
        }
      }
    }
  }
  return true;
}

// WorldGenBlockBlob (verbatim): mossy-cobble boulder; sinks while the block
// below is air or until soil is grass/dirt/stone; 3 stacked ellipsoid
// splats (float f = (j+k+l)*0.333F+0.5F in float arithmetic).
export function genBlockBlob(rand, get, set, px, py, pz, block, radius) {
  const bl = block !== undefined ? block : ST_MOSSY;
  const rb = radius !== undefined ? radius : 0;
  let x = px, y = py, z = pz;
  for (;;) {
    if (y > 3) {
      const below = stAt(get, x, y - 1, z);
      if (below === 0) {
        y -= 1;
        continue;
      }
      const bid = idOf(below);
      if (bid !== 2 && bid !== 3 && bid !== 1) {
        y -= 1;
        continue;
      }
    }
    if (y <= 3) return false;
    let cx = x, cy = y, cz = z;
    for (let n = 0; n < 3; ++n) {
      const j = rb + rand.nextInt(2);
      const k = rb + rand.nextInt(2);
      const l = rb + rand.nextInt(2);
      const f = Math.fround(Math.fround((j + k + l) * Math.fround(0.333)) + 0.5);
      for (let bx = cx - j; bx <= cx + j; ++bx) {
        for (let by = cy - k; by <= cy + k; ++by) {
          for (let bz = cz - l; bz <= cz + l; ++bz) {
            const dx = bx - cx, dy = by - cy, dz = bz - cz;
            if (dx * dx + dy * dy + dz * dz <= f * f) set(bx, by, bz, bl);
          }
        }
      }
      cx = cx - (rb + 1) + rand.nextInt(2 + rb * 2);
      cy = cy - rand.nextInt(2);
      cz = cz - (rb + 1) + rand.nextInt(2 + rb * 2);
    }
    return true;
  }
}

// WorldGenHugeTrees shared core (verbatim): 2x2 footprint, radius-1 base /
// radius-2 body space shell, grass/dirt-only soil with 2x2 dirt-ify,
// corner-overlapping disc (func_175925_a) + plain disc (func_175928_b).
function hugeHeight(rand, base, extra) {
  let h = rand.nextInt(3) + base;
  if (extra > 1) h += rand.nextInt(extra);
  return h;
}
function hugeSpaceOk(get, px, py, pz, h) {
  if (py < 1 || py + h + 1 > 256) return false;
  for (let d = 0; d <= 1 + h; ++d) {
    let r = 2;
    if (d === 0) r = 1;
    else if (d >= 1 + h - 2) r = 2;
    for (let a = -r; a <= r; ++a) {
      for (let b = -r; b <= r; ++b) {
        const y = py + d;
        if (y < 0 || y >= 256 || !treeSpaceOk(get, px + a, y, pz + b)) return false;
      }
    }
  }
  return true;
}
function hugeSoil(get, set, px, py, pz) {
  if (py < 2) return false;
  if (idOf(stAt(get, px, py - 1, pz)) !== 2 && idOf(stAt(get, px, py - 1, pz)) !== 3) return false;
  if (idOf(stAt(get, px, py - 1, pz)) !== 3) set(px, py - 1, pz, ST_DIRT);
  if (idOf(stAt(get, px + 1, py - 1, pz)) !== 3) set(px + 1, py - 1, pz, ST_DIRT);
  if (idOf(stAt(get, px, py - 1, pz + 1)) !== 3) set(px, py - 1, pz + 1, ST_DIRT);
  if (idOf(stAt(get, px + 1, py - 1, pz + 1)) !== 3) set(px + 1, py - 1, pz + 1, ST_DIRT);
  return true;
}
function hugeDisc(get, set, cx, cy, cz, r, leaves) {
  const rr = r * r;
  for (let j = -r; j <= r + 1; ++j) {
    for (let k = -r; k <= r + 1; ++k) {
      const l = j - 1, i1 = k - 1;
      if (j * j + k * k <= rr || l * l + i1 * i1 <= rr ||
          j * j + i1 * i1 <= rr || l * l + k * k <= rr) {
        if (airOrLeaf(get, cx + j, cy, cz + k)) set(cx + j, cy, cz + k, leaves);
      }
    }
  }
}
function hugeDisc2(get, set, cx, cy, cz, r, leaves) {
  const rr = r * r;
  for (let j = -r; j <= r; ++j) {
    for (let k = -r; k <= r; ++k) {
      if (j * j + k * k <= rr && airOrLeaf(get, cx + j, cy, cz + k)) {
        set(cx + j, cy, cz + k, leaves);
      }
    }
  }
}

// 1.8 MathHelper sin/cos lookup table (float): SIN_TABLE[i] =
// (float)sin(i*2*pi/65536); sin(f)=T[(int)(f*10430.378F)&65535],
// cos(f)=T[(int)(f*10430.378F+16384)&65535]. Used by mega-jungle branches.
const SIN_TABLE = (() => {
  const t = new Float32Array(65536);
  for (let n = 0; n < 65536; ++n) t[n] = Math.fround(Math.sin(n * Math.PI * 2 / 65536));
  return t;
})();
const F_10430 = Math.fround(10430.378);
const mSin = (f) => SIN_TABLE[Math.trunc(Math.fround(f * F_10430)) & 65535];
const mCos = (f) => SIN_TABLE[Math.trunc(Math.fround(Math.fround(f * F_10430) + 16384)) & 65535];
const truncF = (v) => Math.trunc(Math.fround(v));

// WorldGenMegaPineTree (verbatim): 13-27 tall 2x2 spruce, cone top via
// floor(l/n*3.5) profile, useBaseHeight picks the 13 base for the canopy
// seed. Podzol pass (func_180711_a) exported separately for the decorator.
function megaPineTop(rand, get, set, tx, ty, tz, base) {
  const n = rand.nextInt(5) + base;
  let j = 0;
  for (let k = ty - n; k <= ty; ++k) {
    const l = ty - k;
    const i1 = Math.floor(Math.fround(l / n) * 3.5);
    hugeDisc(get, set, tx, k, tz, i1 + (l > 0 && i1 === j && (k & 1) === 0 ? 1 : 0), ST_SPRUCE_LEAVES);
    j = i1;
  }
}
export function genMegaPine(rand, get, set, px, py, pz, useBase) {
  const h = hugeHeight(rand, 13, 15);
  if (!hugeSpaceOk(get, px, py, pz, h)) return false;
  if (!hugeSoil(get, set, px, py, pz)) return false;
  megaPineTop(rand, get, set, px, py + h, pz, useBase ? 13 : 3);
  for (let j = 0; j < h; ++j) {
    if (airOrLeaf(get, px, py + j, pz)) set(px, py + j, pz, ST_SPRUCE_LOG);
    if (j < h - 1) {
      if (airOrLeaf(get, px + 1, py + j, pz)) set(px + 1, py + j, pz, ST_SPRUCE_LOG);
      if (airOrLeaf(get, px + 1, py + j, pz + 1)) set(px + 1, py + j, pz + 1, ST_SPRUCE_LOG);
      if (airOrLeaf(get, px, py + j, pz + 1)) set(px, py + j, pz + 1, ST_SPRUCE_LOG);
    }
  }
  return true;
}
function podzolAt(get, set, x, y, z) {
  for (let d = 2; d >= -3; --d) {
    const v = stAt(get, x, y + d, z);
    if (v === 0) continue;
    if (v < 0) continue;
    const id = idOf(v);
    if (id === 2 || id === 3) {
      set(x, y + d, z, ST_PODZOL);
      break;
    }
    if (d < 0) break;
  }
}
function podzolDisc(get, set, cx, cy, cz) {
  for (let a = -2; a <= 2; ++a) {
    for (let b = -2; b <= 2; ++b) {
      if (Math.abs(a) !== 2 || Math.abs(b) !== 2) podzolAt(get, set, cx + a, cy, cz + b);
    }
  }
}
export function megaPinePodzol(rand, get, set, px, py, pz) {
  podzolDisc(get, set, px - 1, py, pz - 1);
  podzolDisc(get, set, px + 2, py, pz - 1);
  podzolDisc(get, set, px - 1, py, pz + 2);
  podzolDisc(get, set, px + 2, py, pz + 2);
  for (let n = 0; n < 5; ++n) {
    const v = rand.nextInt(64);
    const kk = v % 8, ll = Math.trunc(v / 8);
    if (kk === 0 || kk === 7 || ll === 0 || ll === 7) {
      podzolDisc(get, set, px - 3 + kk, py, pz - 3 + ll);
    }
  }
}

// WorldGenMegaJungle (verbatim): 10-32 tall 2x2 jungle wood, layered top,
// sine/cosine branch arms with side-leaf discs, trunk-side single vines
// (EAST on west face, SOUTH on north face, WEST on east face, NORTH on
// south face — the bit faces the wood).
export function genMegaJungle(rand, get, set, px, py, pz, wood, leaves) {
  const w = wood !== undefined ? wood : ST_JUNGLE_LOG;
  const lf = leaves !== undefined ? leaves : ST_JUNGLE_LEAVES;
  const h = hugeHeight(rand, 10, 20);
  if (!hugeSpaceOk(get, px, py, pz, h)) return false;
  if (!hugeSoil(get, set, px, py, pz)) return false;
  for (let j = -2; j <= 0; ++j) hugeDisc(get, set, px, py + h + j, pz, 3 - j, lf);
  for (let y = py + h - 2 - rand.nextInt(4); y > py + h / 2; y -= 2 + rand.nextInt(4)) {
    const f = Math.fround(Math.fround(rand.nextFloat() * Math.fround(Math.PI)) * 2);
    const cs = mCos(f), sn = mSin(f);
    let bx = px, bz = pz;
    for (let s = 0; s < 5; ++s) {
      bx = px + truncF(1.5 + Math.fround(cs * s));
      bz = pz + truncF(1.5 + Math.fround(sn * s));
      set(bx, y - 3 + Math.trunc(s / 2), bz, w);
    }
    const j2 = 1 + rand.nextInt(2);
    for (let k1 = y - j2; k1 <= y; ++k1) {
      hugeDisc2(get, set, bx, k1, bz, 1 - (k1 - y), lf);
    }
  }
  const megaVine = (x, y, z, bit) => {
    if (rand.nextInt(3) > 0 && stAt(get, x, y, z) === 0) set(x, y, z, ST_VINE | bit);
  };
  for (let s = 0; s < h; ++s) {
    if (treeSpaceOk(get, px, py + s, pz)) {
      set(px, py + s, pz, w);
      if (s > 0) {
        megaVine(px - 1, py + s, pz, 8);
        megaVine(px, py + s, pz - 1, 1);
      }
    }
    if (s < h - 1) {
      if (treeSpaceOk(get, px + 1, py + s, pz)) {
        set(px + 1, py + s, pz, w);
        if (s > 0) {
          megaVine(px + 2, py + s, pz, 2);
          megaVine(px + 1, py + s, pz - 1, 1);
        }
      }
      if (treeSpaceOk(get, px + 1, py + s, pz + 1)) {
        set(px + 1, py + s, pz + 1, w);
        if (s > 0) {
          megaVine(px + 2, py + s, pz + 1, 2);
          megaVine(px + 1, py + s, pz + 2, 4);
        }
      }
      if (treeSpaceOk(get, px, py + s, pz + 1)) {
        set(px, py + s, pz + 1, w);
        if (s > 0) {
          megaVine(px - 1, py + s, pz + 1, 8);
          megaVine(px, py + s, pz + 2, 4);
        }
      }
    }
  }
  return true;
}

// WorldGenBigTree (verbatim): forked rand (new Random(rand.nextLong())),
// heightLimit 5-16, attenuation 0.618 canopy base, density-driven node
// count, floored sine/cosine node ring, air/leaves disc leaves, axis-log
// branches overwriting anything, 0.2*heightLimit base struts.
function bigGreatest(x, y, z) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
  return az > ax && az > ay ? az : (ay > ax ? ay : ax);
}
export function genBigTree(rand, get, set, px, py, pz, leafDist) {
  const ld = leafDist || 4;
  const r = new JavaRandom(rand.nextLong());
  let heightLimit = 5 + r.nextInt(12);
  const soil = idOf(stAt(get, px, py - 1, pz));
  if (soil !== 2 && soil !== 3 && soil !== 60) return false;
  const lineHit = (x0, y0, z0, x1, y1, z1) => {
    const n = bigGreatest(x1 - x0, y1 - y0, z1 - z0);
    if (n === 0) return -1;
    const fx = (x1 - x0) / n, fy = (y1 - y0) / n, fz = (z1 - z0) / n;
    for (let s = 0; s <= n; ++s) {
      if (!treeSpaceOk(get,
          Math.floor(x0 + 0.5 + s * fx),
          Math.floor(y0 + 0.5 + s * fy),
          Math.floor(z0 + 0.5 + s * fz))) return s;
    }
    return -1;
  };
  const hit = lineHit(px, py, pz, px, py + heightLimit - 1, pz);
  if (hit !== -1) {
    if (hit < 6) return false;
    heightLimit = hit;
  }
  let height = Math.trunc(heightLimit * 0.618);
  if (height >= heightLimit) height = heightLimit - 1;
  let nn = Math.trunc(1.382 + Math.pow(heightLimit / 13, 2));
  if (nn < 1) nn = 1;
  const topY = py + height;
  const layerSize = (kk) => {
    if (kk < heightLimit * 0.3) return -1;
    const f = Math.fround(heightLimit / 2);
    const f1 = Math.fround(f - kk);
    let f2 = Math.fround(Math.sqrt(f * f - f1 * f1));
    if (f1 === 0) f2 = f;
    else if (Math.abs(f1) >= f) return 0;
    return Math.fround(f2 * 0.5);
  };
  const nodes = [{ x: px, y: py + heightLimit - ld, z: pz, q: topY }];
  for (let kk = heightLimit - ld; kk >= 0; --kk) {
    const f = layerSize(kk);
    if (f < 0) continue;
    for (let s = 0; s < nn; ++s) {
      const d0 = f * (r.nextFloat() + 0.328);
      const d1 = r.nextFloat() * 2 * Math.PI;
      const bx = Math.floor(px + d0 * Math.sin(d1) + 0.5);
      const by = py + kk - 1;
      const bz = Math.floor(pz + d0 * Math.cos(d1) + 0.5);
      if (lineHit(bx, by, bz, bx, by + 4, bz) !== -1) continue;
      const i1 = px - bx, j1 = pz - bz;
      const d4 = by - Math.sqrt(i1 * i1 + j1 * j1) * 0.381;
      const k1 = d4 > topY ? topY : Math.trunc(d4);
      if (lineHit(px, k1, pz, bx, by, bz) !== -1) continue;
      nodes.push({ x: bx, y: by, z: bz, q: k1 });
    }
  }
  const leafDisc = (cx, cy, cz, size) => {
    if (size < 0) return;
    const rad = Math.trunc(size + 0.618);
    const rr = size * size;
    for (let j = -rad; j <= rad; ++j) {
      for (let k = -rad; k <= rad; ++k) {
        if ((Math.abs(j) + 0.5) * (Math.abs(j) + 0.5) +
            (Math.abs(k) + 0.5) * (Math.abs(k) + 0.5) <= rr) {
          const v = stAt(get, cx + j, cy, cz + k);
          if (v === 0 || (v > 0 && matIsLeaves(idOf(v)))) set(cx + j, cy, cz + k, ST_LEAVES);
        }
      }
    }
  };
  const leafSize = (m) => (m >= 0 && m < ld) ? ((m !== 0 && m !== ld - 1) ? 3 : 2) : -1;
  for (const n of nodes) {
    for (let m = 0; m < ld; ++m) leafDisc(n.x, n.y + m, n.z, leafSize(m));
  }
  const logAxis = (x0, z0, x1, z1) => {
    const i = Math.abs(x1 - x0), j = Math.abs(z1 - z0);
    const k = Math.max(i, j);
    if (k > 0) {
      if (i === k) return 1;
      if (j === k) return 2;
    }
    return 0;
  };
  const branch = (x0, y0, z0, x1, y1, z1) => {
    const n = bigGreatest(x1 - x0, y1 - y0, z1 - z0);
    const fx = n ? (x1 - x0) / n : 0;
    const fy = n ? (y1 - y0) / n : 0;
    const fz = n ? (z1 - z0) / n : 0;
    for (let s = 0; s <= n; ++s) {
      const bx = Math.floor(x0 + 0.5 + s * fx);
      const by = Math.floor(y0 + 0.5 + s * fy);
      const bz = Math.floor(z0 + 0.5 + s * fz);
      const a = logAxis(x0, z0, bx, bz);
      set(bx, by, bz, a === 1 ? ST_BIGLOG_X : (a === 2 ? ST_BIGLOG_Z : ST_LOG));
    }
  };
  branch(px, py, pz, px, py + height, pz);
  for (const n of nodes) {
    const need = (n.q - py) >= heightLimit * 0.2;
    if ((px !== n.x || n.q !== n.y || pz !== n.z) && need) {
      branch(px, n.q, pz, n.x, n.y, n.z);
    }
  }
  return true;
}

// WorldGenBigMushroom (verbatim): cap meta arithmetic (edge 5+-1/+-3,
// inner-ring NORTH_WEST/NORTH_EAST/SOUTH_WEST/SOUTH_EAST overrides, CENTER
// 5 -> ALL_INSIDE 0 below the top layer, skipped), STEM 10, soil
// dirt/grass/mycelium, NO dirt-ify, strict air/leaves space shell.
const SH_NW = 1, SH_N = 2, SH_NE = 3, SH_W = 4, SH_C = 5,
  SH_E = 6, SH_SW = 7, SH_S = 8, SH_SE = 9, SH_STEM = 10, SH_IN = 0;
export function genBigMushroom(rand, get, set, px, py, pz, type) {
  const mush = type !== undefined ? type : (rand.nextBoolean() ? 99 : 100);
  const i = rand.nextInt(3) + 4;
  if (py < 1 || py + i + 1 >= 256) return false;
  for (let j = py; j <= py + 1 + i; ++j) {
    const k = j <= py + 3 ? 0 : 3;
    for (let l = px - k; l <= px + k; ++l) {
      for (let i1 = pz - k; i1 <= pz + k; ++i1) {
        if (j < 0 || j >= 256) return false;
        const v = stAt(get, l, j, i1);
        if (!(v === 0 || (v > 0 && matIsLeaves(idOf(v))))) return false;
      }
    }
  }
  {
    const s = idOf(stAt(get, px, py - 1, pz));
    if (s !== 3 && s !== 2 && s !== 110) return false;
  }
  let k2 = py + i;
  if (mush === 100) k2 = py + i - 3;
  const cap = mush === 99 ? 99 : 100;
  for (let l2 = k2; l2 <= py + i; ++l2) {
    let j3 = 1;
    if (l2 < py + i) ++j3;
    if (mush === 99) j3 = 3;
    for (let l1 = px - j3; l1 <= px + j3; ++l1) {
      for (let i2 = pz - j3; i2 <= pz + j3; ++i2) {
        let t = SH_C;
        if (l1 === px - j3) --t;
        else if (l1 === px + j3) ++t;
        if (i2 === pz - j3) t -= 3;
        else if (i2 === pz + j3) t += 3;
        if (mush === 99 || l2 < py + i) {
          if ((l1 === px - j3 || l1 === px + j3) &&
              (i2 === pz - j3 || i2 === pz + j3)) continue;
          if (l1 === px - (j3 - 1) && i2 === pz - j3) t = SH_NW;
          if (l1 === px - j3 && i2 === pz - (j3 - 1)) t = SH_NW;
          if (l1 === px + (j3 - 1) && i2 === pz - j3) t = SH_NE;
          if (l1 === px + j3 && i2 === pz - (j3 - 1)) t = SH_NE;
          if (l1 === px - (j3 - 1) && i2 === pz + j3) t = SH_SW;
          if (l1 === px - j3 && i2 === pz + (j3 - 1)) t = SH_SW;
          if (l1 === px + (j3 - 1) && i2 === pz + j3) t = SH_SE;
          if (l1 === px + j3 && i2 === pz + (j3 - 1)) t = SH_SE;
        }
        if (t === SH_C && l2 < py + i) t = SH_IN;
        if (py < py + i - 1 && t === SH_IN) continue;
        if (canopyReplaceable(get, l1, l2, i2)) set(l1, l2, i2, (cap << 4) | t);
      }
    }
  }
  for (let i3 = 0; i3 < i; ++i3) {
    if (canopyReplaceable(get, px, py + i3, pz)) set(px, py + i3, pz, (cap << 4) | SH_STEM);
  }
  return true;
}

// ---------------------------------------------------------------------------
// U5 dispatch: per-biome tree counts + genBigTreeChance + wiring (verbatim
// BiomeDecorator.genDecorations tree loop + ChunkProviderGenerate.populate
// order; roofed-forest 4x4 grid + mega-taiga blob pre-hooks run BEFORE ores).
// Mutated biomes use their base's decorator (BiomeGenMutated.decorate), so
// counts below already resolve those (e.g. 134 swamp, 149 jungle-50,
// 163/164 savanna-2, 155/156 birch-10, 158 mega-10, 161 megaTaiga-base).
// ---------------------------------------------------------------------------
const TREES_FOR = {
  1: -999, 2: -999, 16: -999, 17: -999, 25: -999, 26: -999,
  37: -999, 39: -999, 29: -999,
  129: -999, 130: -999, 157: -999, 165: -999, 167: -999,
  14: -100, 15: -100,
  4: 10, 132: 6, 27: 10, 28: 10, 155: 10, 156: 10,
  5: 10, 19: 10, 30: 10, 31: 10, 32: 10, 33: 10,
  160: 10, 161: 10, 158: 10, 133: 10,
  6: 2, 134: 2,
  21: 50, 22: 50, 149: 50, 23: 2, 151: 2,
  35: 1, 36: 1, 163: 2, 164: 2,
  20: 3, 34: 3, 38: 5,
};
const treesFor = (biome) => (TREES_FOR[biome] !== undefined ? TREES_FOR[biome] : 0);
const isSwampDeco = (biome) => biome === 6 || biome === 134;

function defaultTree(rand) {
  return rand.nextInt(10) === 0 ? 'big' : 'oak';
}
// genBigTreeChance dispatch. Tags: big oak oak73 taiga1 taiga2 shrubJ megaJ
// birch birchTall canopy savanna swamp megaBase megaUse.
function treeChoice(rand, biome) {
  switch (biome) {
    case 6: case 134: return 'swamp';
    case 12: case 13: case 140: return 'taiga2';
    case 27: case 28: return 'birch';
    case 155: case 156: return rand.nextBoolean() ? 'birchTall' : 'birch';
    case 37: case 38: case 39: return 'oak';
    case 35: case 36: case 163: case 164:
      return rand.nextInt(5) > 0 ? 'savanna' : 'oak';
    case 3: case 20: case 34: case 131: case 162: case 159:
      return rand.nextInt(3) > 0 ? 'taiga2' : defaultTree(rand);
    case 4: case 132:
      return rand.nextInt(5) !== 0 ? 'oak' : 'birch';
    case 29:
      return rand.nextInt(3) > 0 ? 'canopy' : (rand.nextInt(5) !== 0 ? 'oak' : 'birch');
    case 5: case 19: case 30: case 31: case 133:
      return rand.nextInt(3) === 0 ? 'taiga1' : 'taiga2';
    case 32: case 33: case 160: case 161:
      if (rand.nextInt(3) === 0) {
        if (biome === 160) return 'megaUse';
        return rand.nextInt(13) !== 0 ? 'megaBase' : 'megaUse';
      }
      return rand.nextInt(3) === 0 ? 'taiga1' : 'taiga2';
    case 21: case 22: case 149:
      if (rand.nextInt(10) === 0) return 'big';
      if (rand.nextInt(2) === 0) return 'shrubJ';
      return rand.nextInt(3) === 0 ? 'megaJ' : 'oak73';
    case 23: case 151:
      if (rand.nextInt(10) === 0) return 'big';
      if (rand.nextInt(2) === 0) return 'shrubJ';
      return 'oak73';
    default: return defaultTree(rand);
  }
}
function runTreeTag(rand, get, set, tag, bx, by, bz) {
  switch (tag) {
    case 'big': return { ok: genBigTree(rand, get, set, bx, by, bz, 5), mega: false };
    case 'oak': return { ok: genTrees(rand, get, set, bx, by, bz), mega: false };
    case 'oak73':
      return {
        ok: genTrees(rand, get, set, bx, by, bz,
          { minH: 4 + rand.nextInt(7), wood: ST_JUNGLE_LOG, leaves: ST_JUNGLE_LEAVES, vines: true }),
        mega: false,
      };
    case 'shrubJ': return { ok: genShrub(rand, get, set, bx, by, bz, ST_JUNGLE_LOG, ST_LEAVES), mega: false };
    case 'taiga1': return { ok: genTaiga1(rand, get, set, bx, by, bz), mega: false };
    case 'taiga2': return { ok: genTaiga2(rand, get, set, bx, by, bz), mega: false };
    case 'birch': return { ok: genForest(rand, get, set, bx, by, bz, false), mega: false };
    case 'birchTall': return { ok: genForest(rand, get, set, bx, by, bz, true), mega: false };
    case 'canopy': return { ok: genCanopy(rand, get, set, bx, by, bz), mega: false };
    case 'savanna': return { ok: genSavanna(rand, get, set, bx, by, bz), mega: false };
    case 'swamp': return { ok: genSwamp(rand, get, set, bx, by, bz), mega: false };
    case 'megaJ': return { ok: genMegaJungle(rand, get, set, bx, by, bz), mega: false };
    case 'megaBase': return { ok: genMegaPine(rand, get, set, bx, by, bz, false), mega: true };
    case 'megaUse': return { ok: genMegaPine(rand, get, set, bx, by, bz, true), mega: true };
    default: return { ok: false, mega: false };
  }
}

// Pre-ore hooks: roofed-forest 4x4 tree grid + mega-taiga mossy boulders
// (BiomeGenForest/BiomeGenTaiga .decorate, before super.decorate).
// (Taiga/savanna/flower-forest double-plants + snow spikes follow in U6.)
export function populateTreePreHook(cx, cz, rnd, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  const biome = biomeAt(ox + 16, oz + 16);
  if (biome === 29) {
    for (let i = 0; i < 4; ++i) {
      for (let j = 0; j < 4; ++j) {
        const bx = ox + i * 4 + 1 + 8 + rnd.nextInt(3);
        const bz = oz + j * 4 + 1 + 8 + rnd.nextInt(3);
        const by = getHeight(get, bx, bz);
        if (rnd.nextInt(20) === 0) {
          genBigMushroom(rnd, get, set, bx, by, bz);
        } else {
          runTreeTag(rnd, get, set, treeChoice(rnd, 29), bx, by, bz);
        }
      }
    }
  } else if (biome === 32 || biome === 33 || biome === 160) {
    const n = rnd.nextInt(3);
    for (let q = 0; q < n; ++q) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genBlockBlob(rnd, get, set, bx, getHeight(get, bx, bz), bz, ST_MOSSY, 0);
    }
  }
}

// Decorator tree loop (BiomeDecorator.genDecorations:205-224): +1/10 bonus,
// pos = origin + nextInt(16)+8 with getHeight, func_175904_e (big leafDist
// 5) + func_180711_a (megapine podzol) around generate.
export function populateTrees(cx, cz, rnd, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  const biome = biomeAt(ox + 16, oz + 16);
  let k1 = treesFor(biome);
  if (rnd.nextInt(10) === 0) ++k1;
  for (let q = 0; q < k1; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const by = getHeight(get, bx, bz);
    const tag = treeChoice(rnd, biome);
    const t = runTreeTag(rnd, get, set, tag, bx, by, bz);
    if (t.ok && t.mega) megaPinePodzol(rnd, get, set, bx, by, bz);
  }
}

// U6 dispatch tables (BiomeDecorator fields; defaults flowers 2, grass 1).
function tulipArea(biome, ox, oz) {
  if (biome !== 1 && biome !== 129) return false;
  return grassNoise.single((ox + 8) / 200, (oz + 8) / 200) < -0.8;
}
const flowersFor = (b, tulip) => {
  if (b === 14 || b === 15) return -100;
  if (b === 132) return 100;
  if (b === 6 || b === 134) return 1;
  if (b === 21 || b === 22 || b === 23 || b === 149 || b === 151) return 4;
  if (b === 35 || b === 36) return 4;
  if (b === 163 || b === 164) return 2;
  if (b === 37 || b === 38 || b === 39 || b === 165 || b === 166 || b === 167) return 0;
  if (b === 1 || b === 129) return tulip ? 15 : 4;
  return 2;
};
const grassFor = (b, tulip) => {
  if (b === 14 || b === 15) return -100;
  if (b === 132) return 1;
  if (b === 6 || b === 134) return 5;
  if (b === 21 || b === 22 || b === 23 || b === 149 || b === 151) return 25;
  if (b === 4 || b === 27 || b === 28 || b === 155 || b === 156 || b === 157 || b === 29) return 2;
  if (b === 32 || b === 33 || b === 160 || b === 161 || b === 158) return 7;
  if (b === 5 || b === 19 || b === 30 || b === 31 || b === 133) return 1;
  if (b === 35 || b === 36) return 20;
  if (b === 163 || b === 164) return 5;
  if (b === 1 || b === 129) return tulip ? 5 : 10;
  return 1;
};
const deadBushFor = (b) => {
  if (b === 6 || b === 134) return 1;
  if (b === 2 || b === 17 || b === 130) return 2;
  if (b === 37 || b === 38 || b === 39 || b === 165 || b === 166 || b === 167) return 20;
  if (b === 32 || b === 33 || b === 160 || b === 161 || b === 158) return 1;
  return 0;
};
const mushFor = (b) => {
  if (b === 6 || b === 134) return 8;
  if (b === 32 || b === 33 || b === 160 || b === 161 || b === 158) return 3;
  if (b === 14 || b === 15) return 1;
  return 0;
};
const reedsFor = (b) => {
  if (b === 6 || b === 134) return 10;
  if (b === 2 || b === 17 || b === 130) return 50;
  if (b === 37 || b === 38 || b === 39 || b === 165 || b === 166 || b === 167) return 3;
  return 0;
};
const cactiFor = (b) => {
  if (b === 2 || b === 17 || b === 130) return 10;
  if (b === 37 || b === 38 || b === 39 || b === 165 || b === 166 || b === 167) return 5;
  return 0;
};
const liliesFor = (b) => (b === 6 || b === 134 ? 4 : 0);
const bigMushFor = (b) => (b === 14 || b === 15 ? 1 : 0);

// pickRandomFlower (verbatim). Returns [blockId, meta]: dandelion 37:0,
// red-flower 38:meta (poppy 0, orchid 1, allium 2, houstonia 3, tulips
// 4-7, oxeye 8). Flower-forest uses GRASS_COLOR_NOISE at the flower pos.
function pickFlower(rand, biome, fx, fz, tulip) {
  if (biome === 6) return [38, 1];
  if (biome === 132) {
    let d0 = (grassNoise.single(fx / 48, fz / 48) + 1) / 2;
    if (d0 < 0) d0 = 0;
    if (d0 > 0.9999) d0 = 0.9999;
    const idx = Math.trunc(d0 * 10);
    if (idx === 2) return [38, 0];
    if (idx === 0) return [37, 0];
    return [38, idx];
  }
  if (biome === 1 || biome === 129) {
    if (tulip) return [38, 4 + rand.nextInt(4)];
    if (rand.nextInt(3) > 0) {
      const t = rand.nextInt(3);
      return [38, t === 0 ? 0 : (t === 1 ? 3 : 8)];
    }
    return [37, 0];
  }
  return rand.nextInt(3) > 0 ? [37, 0] : [38, 0];
}

// getRandomWorldGenForGrass (verbatim): taiga 4/5 fern, jungle 1/4 fern.
// (Mutated wrappers use the default — only the listed ids fern.)
function grassMetaFor(rand, biome) {
  if (biome === 5 || biome === 19 || biome === 30 || biome === 31 ||
      biome === 32 || biome === 33 || biome === 160) {
    return rand.nextInt(5) > 0 ? 2 : 1;
  }
  if (biome === 21 || biome === 22 || biome === 23) {
    return rand.nextInt(4) === 0 ? 2 : 1;
  }
  return 1;
}

// U6 pre-hooks, part 2 (same stream position as the tree pre-hooks, before
// ores): snow spikes/paths, taiga fern doubles, savanna/plains doubles,
// sunflower plains, flower-forest syringa/rose/paeonia.
// (exported for the flat provider's decoration flag; same call, no changes)
export function populateFloraPreHook(cx, cz, rnd, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  const biome = biomeAt(ox + 16, oz + 16);
  if (biome === 140) {
    for (let q = 0; q < 3; ++q) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genIceSpike(rnd, get, set, bx, getHeight(get, bx, bz), bz);
    }
    for (let q = 0; q < 2; ++q) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genIcePath(rnd, get, set, bx, getHeight(get, bx, bz), bz);
    }
  }
  if (biome === 32 || biome === 33 || biome === 160) {
    for (let q = 0; q < 7; ++q) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genDoublePlant(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) + 32), bz, 3);
    }
  }
  if (biome === 35 || biome === 36) {
    for (let q = 0; q < 7; ++q) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genDoublePlant(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) + 32), bz, 2);
    }
  }
  if (biome === 1 || biome === 129) {
    if (!tulipArea(biome, ox, oz)) {
      for (let q = 0; q < 7; ++q) {
        const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
        genDoublePlant(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) + 32), bz, 2);
      }
    }
    if (biome === 129) {
      for (let q = 0; q < 10; ++q) {
        const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
        genDoublePlant(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) + 32), bz, 0);
      }
    }
  }
  if (biome === 132) {
    const j1 = rnd.nextInt(5) - 1;
    for (let q = 0; q < j1; ++q) {
      const t = rnd.nextInt(3);
      const type = t === 0 ? 1 : (t === 1 ? 4 : 5);
      for (let a = 0; a < 5; ++a) {
        const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
        if (genDoublePlant(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) + 32), bz, type)) break;
      }
    }
  }
}

// BiomeDecorator.genDecorations flora/springs body (verbatim order): big
// mushrooms, flowers, grass, dead bush, lilies, mushrooms, standalone
// mushrooms, reeds, extra reeds, pumpkin, cacti, water/lava springs.
export function populateFlora(cx, cz, rnd, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  const biome = biomeAt(ox + 16, oz + 16);
  const tulip = tulipArea(biome, ox, oz);
  for (let q = 0, n = bigMushFor(biome); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    genBigMushroom(rnd, get, set, bx, getHeight(get, bx, bz), bz);
  }
  for (let q = 0, n = flowersFor(biome, tulip); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const j14 = getHeight(get, bx, bz) + 32;
    if (j14 > 0) {
      const k17 = rnd.nextInt(j14);
      const [bl, mt] = pickFlower(rnd, biome, bx, bz, tulip);
      genFlowers(rnd, get, set, bx, k17, bz, bl, mt);
    }
  }
  for (let q = 0, n = grassFor(biome, tulip); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const k14 = getHeight(get, bx, bz) * 2;
    if (k14 > 0) genTallGrass(rnd, get, set, bx, rnd.nextInt(k14), bz, grassMetaFor(rnd, biome));
  }
  for (let q = 0, n = deadBushFor(biome); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const l14 = getHeight(get, bx, bz) * 2;
    if (l14 > 0) genDeadBush(rnd, get, set, bx, rnd.nextInt(l14), bz);
  }
  for (let q = 0, n = liliesFor(biome); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const i15 = getHeight(get, bx, bz) * 2;
    if (i15 > 0) {
      let sy = rnd.nextInt(i15);
      while (sy > 0 && stAt(get, bx, sy - 1, bz) === 0) sy -= 1;
      genWaterlily(rnd, get, set, bx, sy, bz);
    }
  }
  for (let q = 0, n = mushFor(biome); q < n; ++q) {
    if (rnd.nextInt(4) === 0) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      genMushroomPatch(rnd, get, set, bx, getHeight(get, bx, bz), bz, ST_BROWN_MUSH);
    }
    if (rnd.nextInt(8) === 0) {
      const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
      const j15 = getHeight(get, bx, bz) * 2;
      if (j15 > 0) genMushroomPatch(rnd, get, set, bx, rnd.nextInt(j15), bz, ST_RED_MUSH);
    }
  }
  if (rnd.nextInt(4) === 0) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const j12 = getHeight(get, bx, bz) * 2;
    if (j12 > 0) genMushroomPatch(rnd, get, set, bx, rnd.nextInt(j12), bz, ST_BROWN_MUSH);
  }
  if (rnd.nextInt(8) === 0) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const k12 = getHeight(get, bx, bz) * 2;
    if (k12 > 0) genMushroomPatch(rnd, get, set, bx, rnd.nextInt(k12), bz, ST_RED_MUSH);
  }
  for (let q = 0, n = reedsFor(biome); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const i16 = getHeight(get, bx, bz) * 2;
    if (i16 > 0) genReeds(rnd, get, set, bx, rnd.nextInt(i16), bz);
  }
  for (let q = 0; q < 10; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const j16 = getHeight(get, bx, bz) * 2;
    if (j16 > 0) genReeds(rnd, get, set, bx, rnd.nextInt(j16), bz);
  }
  if (rnd.nextInt(32) === 0) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const j13 = getHeight(get, bx, bz) * 2;
    if (j13 > 0) genPumpkin(rnd, get, set, bx, rnd.nextInt(j13), bz);
  }
  for (let q = 0, n = cactiFor(biome); q < n; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const l16 = getHeight(get, bx, bz) * 2;
    if (l16 > 0) genCactus(rnd, get, set, bx, rnd.nextInt(l16), bz);
  }
  for (let q = 0; q < 50; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const i17 = rnd.nextInt(248) + 8;
    if (i17 > 0) genLiquids(rnd, get, set, bx, rnd.nextInt(i17), bz, ST_FLOW_WATER);
  }
  for (let q = 0; q < 20; ++q) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    const j17 = rnd.nextInt(rnd.nextInt(rnd.nextInt(240) + 8) + 8);
    genLiquids(rnd, get, set, bx, j17, bz, ST_FLOW_LAVA);
  }
}

// Hills emerald/silverfish + jungle melon/vines post-hooks (verbatim,
// AFTER super.decorate — i.e. after springs).
export function populatePostHook(cx, cz, rnd, get, set, biomeAt, direct) {
  const ox = cx * 16, oz = cz * 16;
  const biome = biomeAt(ox + 16, oz + 16);
  if (biome === 3 || biome === 20 || biome === 34 ||
      biome === 131 || biome === 162 || biome === 159) {
    const n = 3 + rnd.nextInt(6);
    for (let q = 0; q < n; ++q) {
      const bx = ox + rnd.nextInt(16), by = rnd.nextInt(28) + 4, bz = oz + rnd.nextInt(16);
      if (idOf(stAt(get, bx, by, bz)) === 1) set(bx, by, bz, ST_EMERALD);
    }
    for (let q = 0; q < 7; ++q) {
      minableVein(rnd, get, set, ox + rnd.nextInt(16), rnd.nextInt(64), oz + rnd.nextInt(16),
        ST_SILVERFISH, 9, direct);
    }
  }
  if (biome === 21 || biome === 22 || biome === 23) {
    const bx = ox + rnd.nextInt(16) + 8, bz = oz + rnd.nextInt(16) + 8;
    genMelon(rnd, get, set, bx, rnd.nextInt(getHeight(get, bx, bz) * 2), bz);
    for (let q = 0; q < 50; ++q) {
      genVines(rnd, get, set, ox + rnd.nextInt(16) + 8, 128, oz + rnd.nextInt(16) + 8);
    }
  }
}

// Fast freeze pass (PERF-R1b): identical writes to populateFreeze, but the
// precipitation-height scan reads base flats directly (one array fetch per
// base chunk, then plain index reads) merged with per-column overlay
// buckets built in one overlay pass — instead of ~65k generic get() calls
// (key math + 2500-entry Map.get + getBase closure + per-y predicate calls
// each). Bit-exact: merged(x,y,z) == get(x,y,z) by construction (overlay
// bucket hit wins, else the same base flat getBase reads).
function freezeFast(ox, oz, set, biomeAt, flatAt, overlay) {
  const X0 = ox * 16 + 8, Z0 = oz * 16 + 8;
  // Bucket overlay entries inside the freeze window by column (flat arrays:
  // ci -> [count, maxY, y0, s0, y1, s1, ...]). One overlay pass total.
  const buckets = new Array(256).fill(null);
  for (const [kk, s] of overlay) {
    const y = (kk % 2048) - 512;
    if (y < 0 || y > 255) continue;
    const t = (kk - (kk % 2048)) / 2048;
    const kz = (t % 4096) - 2048;
    const kx = ((t - (t % 4096)) / 4096) - 2048;
    // Window X0..X0+15 = ox*16+8..ox*16+23 -> kx in [8,23]; same for z.
    // (kx/kz are small here; the subtract form matches the old dx/dz math.)
    const dx = ox * 16 + kx - X0, dz = oz * 16 + kz - Z0;
    if (dx < 0 || dx > 15 || dz < 0 || dz > 15) continue;
    const ci = dx * 16 + dz;
    let b = buckets[ci];
    if (!b) { b = buckets[ci] = [0, -1]; }
    b.push(y, s);
    b[0]++;
    if (y > b[1]) b[1] = y;
  }
  // The 2x2 base chunks the window touches.
  const f00 = flatAt(ox, oz), f10 = flatAt(ox + 1, oz);
  const f01 = flatAt(ox, oz + 1), f11 = flatAt(ox + 1, oz + 1);
  for (let dx = 0; dx < 16; ++dx) {
    for (let dz = 0; dz < 16; ++dz) {
      const x = X0 + dx, z = Z0 + dz;
      const fl = dx < 8 ? (dz < 8 ? f00 : f01) : (dz < 8 ? f10 : f11);
      const lx = x - (dx < 8 ? ox * 16 : ox * 16 + 16);
      const lz = z - (dz < 8 ? oz * 16 : oz * 16 + 16);
      const base = (lz << 4) | lx;
      const b = buckets[dx * 16 + dz];
      // Precipitation height: topmost movement-blocking-or-liquid + 1.
      // Single merged top-down walk (identical read sequence to the old
      // mget loop: bucket hit wins, else the base flat). Inlined — no
      // per-cell closure. Own ice/snow writes below intentionally read
      // stale (provably benign: ice only fires on still water, which can
      // never satisfy the snow-soil gate either way — same outcome as
      // populateFreeze).
      // Start at the base chunk's post-surface height bound (carvers only
      // lower it) or the highest overlay write, whichever is higher. Every
      // cell above that bound is base air, and every overlay write is still
      // checked, so the result is identical to the y=255 walk.
      const topY = fl.topY !== undefined ? fl.topY[base] : 255;
      const startY = b && b[1] > topY ? b[1] : topY;
      let by = 0;
      for (let y = startY; y >= 0; --y) {
        let id;
        if (b) {
          const n = b[0];
          id = -1;
          for (let i = 0; i < n; ++i) {
            if (b[2 + i * 2] === y) { id = b[3 + i * 2] >> 4; break; }
          }
          if (id === -1) id = fl[(y << 8) | base] >> 4;
        } else {
          id = fl[(y << 8) | base] >> 4;
        }
        if (MOVE_OR_LIQUID[id]) { by = y + 1; break; }
      }
      const biome = biomeAt(x, z);
      // canFreezeWater body, inlined on merged reads (same gates: bounds,
      // cold, still surface water).
      const mget = (y) => {
        if (y < 0 || y > 255) return -1;
        if (b) { const n = b[0]; for (let i = 0; i < n; ++i) if (b[2 + i * 2] === y) return b[3 + i * 2]; }
        return fl[(y << 8) | base];
      };
      if (by - 1 >= 0 && by - 1 < 256) {
        const wv = mget(by - 1);
        if (wv >= 0 && (wv >> 4) === 9 && (wv & 15) === 0 &&
            floatTempAt(x, by - 1, z, biome) <= 0.15) set(x, by - 1, z, ST_ICE);
      }
      if (by >= 0 && by < 256 && mget(by) === 0 &&
          floatTempAt(x, by, z, biome) <= 0.15) {
        const sb = mget(by - 1) >> 4;
        if (sb !== 79 && sb !== 174 &&
            (sb === 78 || sb === 80 || (matBlocksMove(sb) && matOpacity(sb) !== 0))) {
          set(x, by, z, ST_SNOW_LAYER);
        }
      }
    }
  }
}

// Freeze pass (verbatim ChunkProviderGenerate.populate:463-482): shifted
// +8 window, ice on still surface water + snow layers where placeable.
export function populateFreeze(cx, cz, get, set, biomeAt) {
  const ox = cx * 16, oz = cz * 16;
  for (let k2 = 0; k2 < 16; ++k2) {
    for (let j3 = 0; j3 < 16; ++j3) {
      const x = ox + 8 + k2, z = oz + 8 + j3;
      const by = getPrecipHeight(get, x, z);
      const biome = biomeAt(x, z);
      if (canFreezeWater(get, x, by - 1, z, biome)) set(x, by - 1, z, ST_ICE);
      if (by >= 0 && by < 256 && stAt(get, x, by, z) === 0 &&
          floatTempAt(x, by, z, biome) <= 0.15) {
        const sb = idOf(stAt(get, x, by - 1, z));
        if (sb !== 79 && sb !== 174 &&
            (sb === 78 || sb === 80 || (matBlocksMove(sb) && matOpacity(sb) !== 0))) {
          set(x, by, z, ST_SNOW_LAYER);
        }
      }
    }
  }
}
// ---------------------------------------------------------------------------
const ST_YELLOW = 37 << 4, ST_RED = 38 << 4;
const ST_TALLGRASS = 31 << 4, ST_DEADBUSH = 32 << 4, ST_LILY = 111 << 4;
const ST_BROWN_MUSH = 39 << 4, ST_RED_MUSH = 40 << 4;
const ST_REEDS = 83 << 4, ST_CACTUS = 81 << 4;
const ST_PUMPKIN = 86 << 4, ST_MELON = 103 << 4;
const ST_FLOW_WATER = 8 << 4, ST_FLOW_LAVA = 10 << 4;
const ST_DOUBLE = 175 << 4;
const ST_SNOW_LAYER = 78 << 4, ST_SNOW_BLOCK = 80 << 4;
const ST_PACKED_ICE = 174 << 4;
const ST_EMERALD = 129 << 4, ST_SILVERFISH = 97 << 4;

const soilGrassDirtFarm = (id) => id === 2 || id === 3 || id === 60;
// canSeeSky during populate (heightMap-valid): no opaque block above.
const skyExposed = (get, x, y, z) => {
  for (let yy = y + 1; yy < 256; ++yy) {
    const v = stAt(get, x, yy, z);
    if (v > 0 && matOpacity(idOf(v)) !== 0) return false;
  }
  return true;
};

// WorldGenFlowers (verbatim): 64 scatters, air + grass/dirt/farmland soil.
export function genFlowers(rand, get, set, px, py, pz, block, meta) {
  const st = (block << 4) | meta;
  for (let i = 0; i < 64; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0 && soilGrassDirtFarm(idOf(stAt(get, bx, by - 1, bz)))) {
      set(bx, by, bz, st);
    }
  }
  return true;
}

// WorldGenTallGrass (verbatim): sink through air/leaves, 128 scatters.
export function genTallGrass(rand, get, set, px, py, pz, meta) {
  let y = py;
  for (;;) {
    const v = stAt(get, px, y, pz);
    if (!((v === 0 || (v > 0 && matIsLeaves(idOf(v)))) && y > 0)) break;
    y -= 1;
  }
  for (let i = 0; i < 128; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = y + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0 && soilGrassDirtFarm(idOf(stAt(get, bx, by - 1, bz)))) {
      set(bx, by, bz, ST_TALLGRASS | meta);
    }
  }
  return true;
}

// WorldGenDeadBush (verbatim): sink, 4 scatters on sand/stained-clay/dirt.
export function genDeadBush(rand, get, set, px, py, pz) {
  let y = py;
  for (;;) {
    const v = stAt(get, px, y, pz);
    if (!((v === 0 || (v > 0 && matIsLeaves(idOf(v)))) && y > 0)) break;
    y -= 1;
  }
  for (let i = 0; i < 4; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = y + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0) {
      const s = idOf(stAt(get, bx, by - 1, bz));
      if (s === 12 || s === 159 || s === 3) set(bx, by, bz, ST_DEADBUSH);
    }
  }
  return true;
}

// WorldGenWaterlily (verbatim): 10 scatters, air + liquid below.
export function genWaterlily(rand, get, set, px, py, pz) {
  for (let i = 0; i < 10; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0) {
      const bv = stAt(get, bx, by - 1, bz);
      if (bv > 0 && matIsLiquid(idOf(bv))) set(bx, by, bz, ST_LILY);
    }
  }
  return true;
}

// GeneratorBushFeature (verbatim): 64 scatters, air + mycelium (or
// grass/dirt — gen-time light is 0 so the light<13 gate always passes).
export function genMushroomPatch(rand, get, set, px, py, pz, state) {
  for (let i = 0; i < 64; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0) {
      const s = idOf(stAt(get, bx, by - 1, bz));
      if (s === 110 || s === 2 || s === 3) set(bx, by, bz, state);
    }
  }
  return true;
}

const reedSoil = (id) => id === 2 || id === 3 || id === 12;
function reedWaterNear(get, x, y, z) {
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dz]) => {
    const v = stAt(get, x + dx, y, z + dz);
    return v > 0 && matIsLiquid(idOf(v));
  });
}
// WorldGenReed (verbatim): 20 columns; soil grass/dirt/sand + same-level
// water adjacency; column overwrites unconditionally while canBlockStay.
export function genReeds(rand, get, set, px, py, pz) {
  for (let i = 0; i < 20; ++i) {
    const bx = px + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(4) - rand.nextInt(4);
    if (stAt(get, bx, py, bz) === 0) {
      const s = idOf(stAt(get, bx, py - 1, bz));
      if ((s === 83 || reedSoil(s)) && reedWaterNear(get, bx, py - 1, bz)) {
        const j = 2 + rand.nextInt(rand.nextInt(3) + 1);
        for (let k = 0; k < j; ++k) set(bx, py + k, bz, ST_REEDS);
      }
    }
  }
  return true;
}

function cactusClear(get, x, y, z) {
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const v = stAt(get, x + dx, y, z + dz);
    if (v > 0 && (matIsSolid(idOf(v)) || idOf(v) === 10 || idOf(v) === 11)) return false;
  }
  return true;
}
// WorldGenCactus (verbatim): 10 columns; neighbors non-solid non-lava,
// soil cactus/sand (re-checked per level so columns grow).
export function genCactus(rand, get, set, px, py, pz) {
  for (let i = 0; i < 10; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0) {
      const j = 1 + rand.nextInt(rand.nextInt(3) + 1);
      if (cactusClear(get, bx, by, bz)) {
        const s = idOf(stAt(get, bx, by - 1, bz));
        if (s === 81 || s === 12) {
          for (let k = 0; k < j; ++k) set(bx, by + k, bz, ST_CACTUS);
        }
      }
    }
  }
  return true;
}

// WorldGenPumpkin (verbatim): 64 scatters, air + grass soil; facing
// HORIZONTAL.random (N/E/S/W order -> metas 2/3/0/1 via getHorizontalIndex).
const PUMPKIN_FACING = [2, 3, 0, 1];
export function genPumpkin(rand, get, set, px, py, pz) {
  for (let i = 0; i < 64; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0 && idOf(stAt(get, bx, by - 1, bz)) === 2) {
      set(bx, by, bz, ST_PUMPKIN | PUMPKIN_FACING[rand.nextInt(4)]);
    }
  }
  return true;
}

// WorldGenMelon (verbatim): 64 scatters, air + grass soil + sky exposure.
export function genMelon(rand, get, set, px, py, pz) {
  for (let i = 0; i < 64; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0 && idOf(stAt(get, bx, by - 1, bz)) === 2 &&
        skyExposed(get, bx, by, bz)) {
      set(bx, by, bz, ST_MELON);
    }
  }
  return true;
}

// WorldGenVines (verbatim, jungle 50x): climb while y<128; on air attach to
// the first full-cube HORIZONTAL neighbor (N/E/S/W), else random-walk.
const VINE_FACE = [
  { dx: 0, dz: -1, bit: 4 }, { dx: 1, dz: 0, bit: 8 },
  { dx: 0, dz: 1, bit: 1 }, { dx: -1, dz: 0, bit: 2 },
];
export function genVines(rand, get, set, px, py, pz) {
  let x = px, y = py, z = pz;
  while (y < 128) {
    if (stAt(get, x, y, z) === 0) {
      for (const f of VINE_FACE) {
        const nv = stAt(get, x + f.dx, y, z + f.dz);
        if (nv > 0 && matOpacity(idOf(nv)) !== 0) {
          set(x, y, z, ST_VINE | f.bit);
          break;
        }
      }
    } else {
      x += rand.nextInt(4) - rand.nextInt(4);
      z += rand.nextInt(4) - rand.nextInt(4);
    }
    y += 1;
  }
  return true;
}

// WorldGenDoublePlant (verbatim): 64 scatters, air above air, soil
// grass/dirt/farmland + sky exposure; lower meta type, upper type|8.
export function genDoublePlant(rand, get, set, px, py, pz, type) {
  let flag = false;
  for (let i = 0; i < 64; ++i) {
    const bx = px + rand.nextInt(8) - rand.nextInt(8);
    const by = py + rand.nextInt(4) - rand.nextInt(4);
    const bz = pz + rand.nextInt(8) - rand.nextInt(8);
    if (stAt(get, bx, by, bz) === 0 && stAt(get, bx, by + 1, bz) === 0 &&
        soilGrassDirtFarm(idOf(stAt(get, bx, by - 1, bz))) &&
        skyExposed(get, bx, by, bz)) {
      set(bx, by, bz, ST_DOUBLE | type);
      set(bx, by + 1, bz, ST_DOUBLE | (type | 8));
      flag = true;
    }
  }
  return flag;
}

// WorldGenLiquids (verbatim, springs): stone above+below, target air/stone,
// exactly 3 stone + 1 air among the 4 sides -> place flowing liquid.
// (forceBlockUpdateTick is a runtime flow concern, not a gen write.)
export function genLiquids(rand, get, set, px, py, pz, state) {
  if (idOf(stAt(get, px, py + 1, pz)) !== 1) return false;
  if (idOf(stAt(get, px, py - 1, pz)) !== 1) return false;
  const v = stAt(get, px, py, pz);
  if (!(v === 0 || idOf(v) === 1)) return false;
  let i = 0, j = 0;
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    if (idOf(stAt(get, px + dx, py, pz + dz)) === 1) ++i;
  }
  for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    if (stAt(get, px + dx, py, pz + dz) === 0) ++j;
  }
  if (i === 3 && j === 1) set(px, py, pz, state);
  return true;
}

// WorldGenIceSpike (verbatim): snow-block base, 1.8 MathHelper float profile.
export function genIceSpike(rand, get, set, px, py, pz) {
  let y = py;
  while (stAt(get, px, y, pz) === 0 && y > 2) y -= 1;
  if (idOf(stAt(get, px, y, pz)) !== 80) return false;
  y += rand.nextInt(4);
  const i = rand.nextInt(4) + 7;
  const j = Math.trunc(i / 4) + rand.nextInt(2);
  if (j > 1 && rand.nextInt(60) === 0) y += 10 + rand.nextInt(30);
  for (let k = 0; k < i; ++k) {
    const f = Math.fround((1 - Math.fround(k / i)) * j);
    const l = Math.ceil(f);
    for (let i1 = -l; i1 <= l; ++i1) {
      const f1 = Math.fround(Math.abs(i1) - 0.25);
      for (let j1 = -l; j1 <= l; ++j1) {
        const f2 = Math.fround(Math.abs(j1) - 0.25);
        if ((i1 === 0 && j1 === 0 || f1 * f1 + f2 * f2 <= f * f) &&
            (i1 !== -l && i1 !== l && j1 !== -l && j1 !== l || rand.nextFloat() <= 0.75)) {
          const av = stAt(get, px + i1, y + k, pz + j1);
          if (av === 0 || (av > 0 && (idOf(av) === 3 || idOf(av) === 80 || idOf(av) === 79))) {
            set(px + i1, y + k, pz + j1, ST_PACKED_ICE);
          }
          if (k !== 0 && l > 1) {
            const bv = stAt(get, px + i1, y - k, pz + j1);
            if (bv === 0 || (bv > 0 && (idOf(bv) === 3 || idOf(bv) === 80 || idOf(bv) === 79))) {
              set(px + i1, y - k, pz + j1, ST_PACKED_ICE);
            }
          }
        }
      }
    }
  }
  let k1 = j - 1;
  if (k1 < 0) k1 = 0;
  else if (k1 > 1) k1 = 1;
  for (let l1 = -k1; l1 <= k1; ++l1) {
    for (let i2 = -k1; i2 <= k1; ++i2) {
      let bx = px + l1, by = y - 1, bz = pz + i2;
      let j2 = 50;
      if (Math.abs(l1) === 1 && Math.abs(i2) === 1) j2 = rand.nextInt(5);
      while (by > 50) {
        const cv = stAt(get, bx, by, bz);
        const cid = cv > 0 ? idOf(cv) : -1;
        if (!(cv === 0 || cid === 3 || cid === 80 || cid === 79 || cid === 174)) break;
        set(bx, by, bz, ST_PACKED_ICE);
        by -= 1;
        --j2;
        if (j2 <= 0) {
          by -= rand.nextInt(5) + 1;
          j2 = rand.nextInt(5);
        }
      }
    }
  }
  return true;
}

// WorldGenIcePath (verbatim, basePathWidth 4): snow-block base, disc of
// packed ice over dirt/snow/ice.
export function genIcePath(rand, get, set, px, py, pz) {
  let y = py;
  while (stAt(get, px, y, pz) === 0 && y > 2) y -= 1;
  if (idOf(stAt(get, px, y, pz)) !== 80) return false;
  const i = rand.nextInt(2) + 2;
  for (let k = px - i; k <= px + i; ++k) {
    for (let l = pz - i; l <= pz + i; ++l) {
      const i1 = k - px, j1 = l - pz;
      if (i1 * i1 + j1 * j1 <= i * i) {
        for (let k1 = y - 1; k1 <= y + 1; ++k1) {
          const s = idOf(stAt(get, k, k1, l));
          if (s === 3 || s === 80 || s === 79) set(k, k1, l, ST_PACKED_ICE);
        }
      }
    }
  }
  return true;
}

// populate lake gates (verbatim ChunkProviderGenerate.populate: water roll
// needs useWaterLakes + non-desert center + nextInt(waterLakeChance)==0;
// lava roll needs useLavaLakes + nextInt(lavaLakeChance/10)==0, then the
// height gate ly < seaLevel || nextInt(lavaLakeChance/8)==0 — Java int
// division. Village flag suppresses both. Degenerate custom chances (<=0,
// or /10 and /8 truncating to 0) skip their roll instead of throwing,
// since a client must never crash on a settings string.
export function populateLakes(cx, cz, rnd, get, set, biomeAt, noLakes, cust) {
  const ox = cx * 16, oz = cz * 16;
  const useW = !cust || cust.useWaterLakes !== false;
  const useL = !cust || cust.useLavaLakes !== false;
  const wChance = cust ? intOr(cust.waterLakeChance, 4) : 4;
  const lChance = cust ? intOr(cust.lavaLakeChance, 80) : 80;
  const sea = cust ? intOr(cust.seaLevel, 63) : 63;
  const centerBiome = biomeAt(ox + 16, oz + 16);
  if (!noLakes && useW && wChance > 0 && centerBiome !== 2 && centerBiome !== 17 && rnd.nextInt(wChance) === 0) {
    genLake(rnd, get, set,
      ox + rnd.nextInt(16) + 8, rnd.nextInt(256), oz + rnd.nextInt(16) + 8,
      ST_WATER, biomeAt);
  }
  const lavaDiv10 = Math.trunc(lChance / 10), lavaDiv8 = Math.trunc(lChance / 8);
  if (!noLakes && useL && lChance > 0 && lavaDiv10 > 0 && rnd.nextInt(lavaDiv10) === 0) {
    const lx = ox + rnd.nextInt(16) + 8;
    const ly = rnd.nextInt(rnd.nextInt(248) + 8);
    const lz = oz + rnd.nextInt(16) + 8;
    if (ly < sea || (lavaDiv8 > 0 && rnd.nextInt(lavaDiv8) === 0)) {
      genLake(rnd, get, set, lx, ly, lz, ST_LAVA, biomeAt);
    }
  }
}
