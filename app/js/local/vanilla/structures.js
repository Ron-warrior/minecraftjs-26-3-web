// Vanilla 1.8 overworld structures — exact port (G4d-U7, S1: framework).
//
// Sources (1.8 decompile mirror, struct/*.java; structures unchanged
// 1.8 -> 1.8.9; cross-checked vs ChunkProviderGenerate.java
// populate order 405-428 + World.java:3679 setRandomSeed + MapGenBase.java):
//   MapGenBase.generate: range 8, world-seeded j/k longs, per-candidate
//     setSeed(l*j ^ i1*k ^ seed), then recursiveGenerate.
//   MapGenStructure.recursiveGenerate: rand.nextInt() burn, canSpawn, Start.
//   MapGenStructure.generateStructure(world, populateRand, chunkCoord):
//     iterates ALL registered starts; intersecting + sizeable starts place
//     blocks into the world with the POPULATE rand (chest loot rolls, etc.)
//     — this is why structures shift the populate stream near structures.
//   ChunkProviderGenerate.populate order: mineshaft, village (flag suppresses
//     water/lava lakes), stronghold, scattered(temples), monument, lakes...
//   World.setRandomSeed(x,z,salt): fresh Random(x*341873128712 + z*132897987541
//     + seed + salt) — vanilla reuses world rand but re-seeds every call, so
//     a fresh Random per call is exactly equivalent.
//   WorldChunkManager.areBiomesViable/findBiomePosition sample the 1:4
//     genBiomes layer at quarter coords (x-r)>>2 (arithmetic shift).
//
// S1 covers: EnumFacing, setChunkSeed, StructureBoundingBox, the base-walk
// with per-seed candidate/start caches, canSpawn x5 (positions only, no
// Start construction yet), and the populate-phase hook wired FIRST in
// computeOrigin (stream-neutral until starts land: own rand only, zero
// populate draws, zero writes, flag false).
import { JavaRandom } from '../../modules/shared.js';
import { biomeHeight } from './terrain.js';
import { matIsLiquid, matOpacity, matBlocksMove, matIsLeaves } from './blocks.js';
import { bookStack, genChestLoot, MINESHAFT_CHEST, TEMPLE_CHEST, ARROWS, VILLAGE_SMITH, STRONGHOLD_CORR, STRONGHOLD_XING, STRONGHOLD_LIB } from './loot.js';

// ---------------------------------------------------------------------------
// EnumFacing (vanilla indices; horizontal index differs from ordinal)
// ---------------------------------------------------------------------------
export const F = { DOWN: 0, UP: 1, NORTH: 2, SOUTH: 3, WEST: 4, EAST: 5 };
export const HORIZONTAL = [3, 4, 2, 5]; // SOUTH, WEST, NORTH, EAST
export const horizIndex = (f) => (f === 3 ? 0 : f === 4 ? 1 : f === 2 ? 2 : f === 5 ? 3 : -1);
export const horizFacing = (h) => HORIZONTAL[h & 3];
const OPP = [1, 0, 3, 2, 5, 4];
export const opposite = (f) => OPP[f];
const ROT_CW = [0, 1, 5, 4, 2, 3];   // rotateY:  N->E S->W W->N E->S
const ROT_CCW = [0, 1, 4, 5, 3, 2];  // rotateYCCW: N->W S->E W->S E->N
export const rotateY = (f) => ROT_CW[f];
export const rotateYCCW = (f) => ROT_CCW[f];

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------
const M64B = (1n << 64n) - 1n;
function seed64(v) {
  const r = BigInt.asUintN(64, v) & M64B;
  return r >= (1n << 63n) ? r - (1n << 64n) : r;
}
// World.setRandomSeed(x, z, salt) exact.
export function setChunkSeed(chunkX, chunkZ, seedBig, salt) {
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const s = seed64(BigInt(chunkX) * 341873128712n + BigInt(chunkZ) * 132897987541n + sb + BigInt(salt));
  return new JavaRandom(s);
}
// MapGenBase j/k longs: rand.setSeed(worldSeed); j=nextLong, k=nextLong.
const jkCache = new Map();
export function baseJK(seedBig) {
  const key = String(seedBig);
  let e = jkCache.get(key);
  if (!e) {
    const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
    const r = new JavaRandom(sb);
    e = { j: r.nextLong(), k: r.nextLong() };
    if (jkCache.size > 8) jkCache.delete(jkCache.keys().next().value);
    jkCache.set(key, e);
  }
  return e;
}

// ---------------------------------------------------------------------------
// StructureBoundingBox (StructureBoundingBox.java verbatim)
// ---------------------------------------------------------------------------
export class BBox {
  constructor(minX, minY, minZ, maxX, maxY, maxZ) {
    this.minX = minX; this.minY = minY; this.minZ = minZ;
    this.maxX = maxX; this.maxY = maxY; this.maxZ = maxZ;
  }
  static getNew() {
    return new BBox(2147483647, 2147483647, 2147483647, -2147483648, -2147483648, -2147483648);
  }
  intersectsWith(o, z1, x2, z2) {
    if (typeof o === 'number') {
      // intersectsWith(x1, z1, x2, z2): X/Z-only overlap (chunk test).
      const x1 = o;
      return this.maxX >= x1 && this.minX <= x2 && this.maxZ >= z1 && this.minZ <= z2;
    }
    return this.maxX >= o.minX && this.minX <= o.maxX &&
      this.maxZ >= o.minZ && this.minZ <= o.maxZ &&
      this.maxY >= o.minY && this.minY <= o.maxY;
  }
  expandTo(o) {
    if (o.minX < this.minX) this.minX = o.minX;
    if (o.minY < this.minY) this.minY = o.minY;
    if (o.minZ < this.minZ) this.minZ = o.minZ;
    if (o.maxX > this.maxX) this.maxX = o.maxX;
    if (o.maxY > this.maxY) this.maxY = o.maxY;
    if (o.maxZ > this.maxZ) this.maxZ = o.maxZ;
  }
  isVecInside(x, y, z) {
    if (typeof x === 'object') { z = x.z; y = x.y; x = x.x; }
    return x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ &&
      y >= this.minY && y <= this.maxY;
  }
  getCenter() {
    return {
      x: this.minX + ((this.maxX - this.minX + 1) >> 1),
      y: this.minY + ((this.maxY - this.minY + 1) >> 1),
      z: this.minZ + ((this.maxZ - this.minZ + 1) >> 1),
    };
  }
  getXSize() { return this.maxX - this.minX + 1; }
  getYSize() { return this.maxY - this.minY + 1; }
  getZSize() { return this.maxZ - this.minZ + 1; }
  clone() { return new BBox(this.minX, this.minY, this.minZ, this.maxX, this.maxY, this.maxZ); }
  offset(dx, dy, dz) {
    this.minX += dx; this.minY += dy; this.minZ += dz;
    this.maxX += dx; this.maxY += dy; this.maxZ += dz;
  }
  // getComponentToAddBoundingBox verbatim (NORTH/SOUTH/WEST/EAST).
  static componentToAdd(x, y, z, ox, oy, oz, sx, sy, sz, facing) {
    if (facing === F.NORTH) {
      return new BBox(x + ox, y + oy, z - sz + 1 + oz, x + sx - 1 + ox, y + sy - 1 + oy, z + oz);
    } else if (facing === F.SOUTH) {
      return new BBox(x + ox, y + oy, z + oz, x + sx - 1 + ox, y + sy - 1 + oy, z + sz - 1 + oz);
    } else if (facing === F.WEST) {
      return new BBox(x - sz + 1 + oz, y + oy, z + ox, x + oz, y + sy - 1 + oy, z + sx - 1 + ox);
    } else { // EAST
      return new BBox(x + oz, y + oy, z + ox, x + sz - 1 + oz, y + sy - 1 + oy, z + sx - 1 + ox);
    }
  }
}

// ---------------------------------------------------------------------------
// Biome helpers over injected samplers (WorldChunkManager.java:182-238)
// ctx: { bio1(x,z)->id, bio4(x,z,w,h)->int[] row-major }
// ---------------------------------------------------------------------------
export function areBiomesViable(ctx, x, z, radius, allowed) {
  const i = (x - radius) >> 2, j = (z - radius) >> 2;
  const k = (x + radius) >> 2, l = (z + radius) >> 2;
  const w = k - i + 1, h = l - j + 1;
  const a = ctx.bio4(i, j, w, h);
  for (let n = 0; n < w * h; ++n) {
    if (!allowed.includes(a[n])) return false;
  }
  return true;
}
export function findBiomePosition(ctx, rand, x, z, range, allowed) {
  const i = (x - range) >> 2, j = (z - range) >> 2;
  const k = (x + range) >> 2, l = (z + range) >> 2;
  const w = k - i + 1, h = l - j + 1;
  const a = ctx.bio4(i, j, w, h);
  let pos = null, count = 0;
  for (let n = 0; n < w * h; ++n) {
    if (allowed.includes(a[n])) {
      const i2 = (i + (n % w)) << 2, j2 = (j + Math.trunc(n / w)) << 2;
      if (pos === null || rand.nextInt(count + 1) === 0) pos = { x: i2, z: j2 };
      ++count;
    }
  }
  return pos;
}

// Biome id sets (vanilla lists; ids are 1.8 numerics).
export const VILLAGE_BIOMES = [1, 2, 35];
export const SCATTERED_BIOMES = [2, 17, 21, 22, 6];
export const MONUMENT_BIOMES = [0, 24, 7, 10, 11];
// Stronghold list: every registered biome with minHeight > 0 (MapGenStronghold
// ctor loops getBiomeGenArray; H[] is the verified 1.8 height table).
const STRONGHOLD_BIOMES = (() => {
  const out = [];
  for (let id = 0; id < 40; ++id) {
    const h = biomeHeight(id);
    if (h && h[0] > 0.0) out.push(id);
  }
  for (const m of [129, 130, 131, 132, 133, 134, 140, 149, 151, 155, 156, 157,
    158, 160, 161, 162, 163, 164, 165, 166, 167]) {
    const h = biomeHeight(m);
    if (h && h[0] > 0.0) out.push(m);
  }
  return out;
})();

// ---------------------------------------------------------------------------
// canSpawnStructureAtCoords x5 (positions only — S1)
// ---------------------------------------------------------------------------
export function canSpawnMineshaft(rand, chunkX, chunkZ) {
  return rand.nextDouble() < 0.004 &&
    rand.nextInt(80) < Math.max(Math.abs(chunkX), Math.abs(chunkZ));
}
export function canSpawnVillage(ctx, seedBig, chunkX, chunkZ) {
  const G = 32, S = 8;
  let cx = chunkX, cz = chunkZ;
  if (cx < 0) cx -= G - 1;
  if (cz < 0) cz -= G - 1;
  let k = Math.trunc(cx / G), l = Math.trunc(cz / G);
  const r = setChunkSeed(k, l, seedBig, 10387312);
  k = k * G + r.nextInt(G - S);
  l = l * G + r.nextInt(G - S);
  if (chunkX !== k || chunkZ !== l) return false;
  return areBiomesViable(ctx, chunkX * 16 + 8, chunkZ * 16 + 8, 0, VILLAGE_BIOMES);
}
export function canSpawnScattered(ctx, seedBig, chunkX, chunkZ) {
  const G = 32, S = 8;
  let cx = chunkX, cz = chunkZ;
  if (cx < 0) cx -= G - 1;
  if (cz < 0) cz -= G - 1;
  let k = Math.trunc(cx / G), l = Math.trunc(cz / G);
  const r = setChunkSeed(k, l, seedBig, 14357617);
  k = k * G + r.nextInt(G - S);
  l = l * G + r.nextInt(G - S);
  if (chunkX !== k || chunkZ !== l) return false;
  const b = ctx.bio1(chunkX * 16 + 8, chunkZ * 16 + 8);
  return SCATTERED_BIOMES.includes(b);
}
export function canSpawnMonument(ctx, seedBig, chunkX, chunkZ) {
  const G = 32, S = 5;
  let cx = chunkX, cz = chunkZ;
  if (cx < 0) cx -= G - 1;
  if (cz < 0) cz -= G - 1;
  let k = Math.trunc(cx / G), l = Math.trunc(cz / G);
  const r = setChunkSeed(k, l, seedBig, 10387313);
  k = k * G + ((r.nextInt(G - S) + r.nextInt(G - S)) >> 1);
  l = l * G + ((r.nextInt(G - S) + r.nextInt(G - S)) >> 1);
  if (chunkX !== k || chunkZ !== l) return false;
  if (ctx.bio1(chunkX * 16 + 8, chunkZ * 16 + 8) !== 24) return false;
  return areBiomesViable(ctx, chunkX * 16 + 8, chunkZ * 16 + 8, 29, MONUMENT_BIOMES);
}
// Stronghold ring (MapGenStronghold.canSpawnStructureAtCoords verbatim).
// Cached per seed: first call burns the world-seeded Random exactly once.
const strongholdCache = new Map();
export function strongholdCoords(ctx, seedBig) {
  const key = String(seedBig) + '|' + ctxTag(ctx);
  let e = strongholdCache.get(key);
  if (!e) {
    const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
    const rand = new JavaRandom(sb);
    const d0 = rand.nextDouble() * Math.PI * 2;
    let d = d0, i = 1, spread = 3;
    const coords = [null, null, null];
    for (let j = 0; j < 3; ++j) {
      const d1 = (1.25 * i + rand.nextDouble()) * 32.0 * i;
      let k = Math.round(Math.cos(d) * d1);
      let l = Math.round(Math.sin(d) * d1);
      const pos = findBiomePosition(ctx, rand, (k << 4) + 8, (l << 4) + 8, 112, STRONGHOLD_BIOMES);
      if (pos !== null) { k = pos.x >> 4; l = pos.z >> 4; }
      coords[j] = { x: k, z: l };
      d += (Math.PI * 2 * i) / spread;
      if (j === spread) {
        i += 2 + rand.nextInt(5);
        spread += 1 + rand.nextInt(2);
      }
    }
    e = coords;
    if (strongholdCache.size > 8) strongholdCache.delete(strongholdCache.keys().next().value);
    strongholdCache.set(key, e);
  }
  return e;
}
export function canSpawnStronghold(ctx, seedBig, chunkX, chunkZ) {
  for (const c of strongholdCoords(ctx, seedBig)) {
    if (c && chunkX === c.x && chunkZ === c.z) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Generation-phase walk (MapGenBase.generate verbatim): candidate origins in
// [cx-8, cx+8] x [cz-8, cz+8], each seeded setSeed(l*j ^ i1*k ^ seed), one
// nextInt() burn, then canSpawn. Returns origin-chunk keys that spawn for
// the named generator. Per-seed candidate cache: canSpawn is pure per
// (candidate, seed) except stronghold ring (cached) — cache hits per chunk.
// ctx.tag disambiguates ctx-dependent starts (village/scattered/ring use
// ctx.bio1): same-seed generators with different biomes (default vs flat)
// must not share starts. Flat passes tag 'flat:<biome>'; default is ''.
const ctxTag = (ctx) => (ctx && typeof ctx.tag === 'string' && ctx.tag) || '';
// ---------------------------------------------------------------------------
const RANGE = 8;
// Candidate origins around (cx,cz) for one generator, with canSpawn results.
// S1: positions only (starts land in S2+).
export function spawnCandidates(ctx, seedBig, gen, cx, cz) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const out = [];
  for (let l = cx - RANGE; l <= cx + RANGE; ++l) {
    for (let i1 = cz - RANGE; i1 <= cz + RANGE; ++i1) {
      const r = new JavaRandom(seed64(
        ((BigInt(l) & M64B) * (j & M64B)) ^
        ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
      r.nextInt(); // recursiveGenerate burn (MapGenStructure.java:46)
      let hit = false;
      if (gen === 'mineshaft') hit = canSpawnMineshaft(r, l, i1);
      else if (gen === 'village') hit = canSpawnVillage(ctx, seedBig, l, i1);
      else if (gen === 'stronghold') hit = canSpawnStronghold(ctx, seedBig, l, i1);
      else if (gen === 'scattered') hit = canSpawnScattered(ctx, seedBig, l, i1);
      else if (gen === 'monument') hit = canSpawnMonument(ctx, seedBig, l, i1);
      if (hit) out.push({ x: l, z: i1 });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// S2: mineshafts (StructureMineshaftPieces.java +
// StructureMineshaftStart.java + MapGenMineshaft.java, verbatim).
// Mineshaft corridor chests are chest-MINECART entities in vanilla: the rail
// goes into block writes, loot + entity data into rec.spawns
// ({t:'chestcart', x,y,z, loot}) for the server spawn rung. Cave-spider
// spawners are 52:0 blocks — typed 59 by the existing scanChunk
// mineshaft-signature rule (same corridor palette, so the rule keeps working).
// ---------------------------------------------------------------------------
const ST_PLANKS = 5 << 4, ST_FENCE = 85 << 4, ST_RAIL = 66 << 4;
const ST_WEB = 30 << 4, ST_TORCH_UP = (50 << 4) | 5, ST_SPAWNER = 52 << 4;
const ST_DIRT = 3 << 4, ST_CHEST = 54 << 4, ST_DISPENSER = 23 << 4;
const STAIR_IDS = new Set([53, 67, 109, 114, 128]); // S4-verified: villages use oak/stone/sandstone (128 via desert map)
const DOOR_IDS = new Set([64, 71]);

// getMetadataWithOffset (StructureComponent.java:225-461) over numeric ids.
// Facing indices (EnumFacing.getIndex): D0 U1 N2 S3 W4 E5; horizontal: S0 W1 N2 E3.
export function metaOffset(blockId, meta, face) {
  if (blockId === 66) { // rail
    if (face === F.WEST || face === F.EAST) return meta === 1 ? 0 : 1;
    return meta;
  }
  if (DOOR_IDS.has(blockId)) {
    if (face === F.SOUTH) { if (meta === 0) return 2; if (meta === 2) return 0; }
    else if (face === F.WEST) return (meta + 1) & 3;
    else if (face === F.EAST) return (meta + 3) & 3;
    return meta;
  }
  if (STAIR_IDS.has(blockId)) {
    if (face === F.SOUTH) { if (meta === 2) return 3; if (meta === 3) return 2; }
    else if (face === F.WEST) { if (meta === 0) return 2; if (meta === 1) return 3; if (meta === 2) return 0; if (meta === 3) return 1; }
    else if (face === F.EAST) { if (meta === 0) return 2; if (meta === 1) return 3; if (meta === 2) return 1; if (meta === 3) return 0; }
    return meta;
  }
  if (blockId === 65) { // ladder (full indices N2 S3 W4 E5)
    if (face === F.SOUTH) { if (meta === 2) return 3; if (meta === 3) return 2; }
    else if (face === F.WEST) { if (meta === 2) return 4; if (meta === 3) return 5; if (meta === 4) return 2; if (meta === 5) return 3; }
    else if (face === F.EAST) { if (meta === 2) return 5; if (meta === 3) return 4; if (meta === 4) return 2; if (meta === 5) return 3; }
    return meta;
  }
  if (blockId === 77) { // stone button (3/4 = W/E-ish, 1/2 = S/N-ish)
    if (face === F.SOUTH) { if (meta === 3) return 4; if (meta === 4) return 3; }
    else if (face === F.WEST) { if (meta === 3) return 1; if (meta === 4) return 2; if (meta === 2) return 3; if (meta === 1) return 4; }
    else if (face === F.EAST) { if (meta === 3) return 2; if (meta === 4) return 1; if (meta === 2) return 3; if (meta === 1) return 4; }
    return meta;
  }
  if (blockId === 33 || blockId === 29 || blockId === 69 || blockId === 23) { // piston/sticky/lever/dispenser
    if (face === F.SOUTH) { if (meta === 2 || meta === 3) return meta === 2 ? 3 : 2; }
    else if (face === F.WEST) { if (meta === 2) return 4; if (meta === 3) return 5; if (meta === 4) return 2; if (meta === 5) return 3; }
    else if (face === F.EAST) { if (meta === 2) return 5; if (meta === 3) return 4; if (meta === 4) return 2; if (meta === 5) return 3; }
    return meta;
  }
  if (blockId === 131 || blockId === 23 || blockId === 158 || blockId === 93 || blockId === 94) { // tripwire_hook / directional incl. diodes
    // Horizontal indices S0 W1 N2 E3; SOUTH swaps N<->S; WEST: N->W S->E W->N E->S; EAST: N->E S->W W->N E->S.
    // Hook/diode metas ARE horizontal indices (0-3); facing-index inputs map first.
    const h = (meta >= 0 && meta <= 3) ? meta : horizIndex(meta);
    if (face === F.SOUTH) { if (h === 0) return 2; if (h === 2) return 0; }
    else if (face === F.WEST) { if (h === 2) return 1; if (h === 0) return 3; if (h === 1) return 2; if (h === 3) return 0; }
    else if (face === F.EAST) { if (h === 2) return 3; if (h === 0) return 1; if (h === 1) return 2; if (h === 3) return 0; }
    return meta;
  }
  return meta;
}

// Component runtime base (StructureComponent.java helpers over integer states;
// w = {get(x,y,z)->raw state (<=0 = air/void), set(x,y,z,state)}).
class Comp {
  constructor(type) { this.type = type; this.bb = null; this.face = null; }
  xO(x, z) {
    if (this.face === null) return x;
    if (this.face === F.NORTH || this.face === F.SOUTH) return this.bb.minX + x;
    if (this.face === F.WEST) return this.bb.maxX - z;
    return this.bb.minX + z; // EAST
  }
  yO(y) { return this.face === null ? y : y + this.bb.minY; }
  zO(x, z) {
    if (this.face === null) return z;
    if (this.face === F.NORTH) return this.bb.maxZ - z;
    if (this.face === F.SOUTH) return this.bb.minZ + z;
    return this.bb.minZ + x; // WEST/EAST
  }
  setS(w, sbb, x, y, z, s) {
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (sbb.isVecInside(p)) w.set(p.x, p.y, p.z, s);
  }
  getS(w, x, y, z, sbb) {
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (sbb && !sbb.isVecInside(p)) return 0;
    const v = w.get(p.x, p.y, p.z);
    return v > 0 ? v : 0;
  }
  fillAir(w, sbb, x0, y0, z0, x1, y1, z1) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z)
      this.setS(w, sbb, x, y, z, 0);
  }
  fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, edge, inside, existingOnly) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      if (!existingOnly || this.getS(w, x, y, z, sbb) !== 0) {
        const isEdge = y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1;
        this.setS(w, sbb, x, y, z, isEdge ? edge : inside);
      }
    }
  }
  fillChance(w, sbb, rand, chance, x0, y0, z0, x1, y1, z1, edge, inside, existingOnly) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      if (rand.nextFloat() <= chance && (!existingOnly || this.getS(w, x, y, z, sbb) !== 0)) {
        const isEdge = y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1;
        this.setS(w, sbb, x, y, z, isEdge ? edge : inside);
      }
    }
  }
  placeRand(w, sbb, rand, chance, x, y, z, s) {
    if (rand.nextFloat() < chance) this.setS(w, sbb, x, y, z, s);
  }
  rareFill(w, sbb, x0, y0, z0, x1, y1, z1, s, existingOnly) {
    const fx = x1 - x0 + 1, fy = y1 - y0 + 1, fz = z1 - z0 + 1;
    const cx = x0 + fx / 2, cz = z0 + fz / 2;
    for (let y = y0; y <= y1; ++y) {
      const f5 = (y - y0) / fy;
      for (let x = x0; x <= x1; ++x) {
        const f6 = (x - cx) / (fx * 0.5);
        for (let z = z0; z <= z1; ++z) {
          const f7 = (z - cz) / (fz * 0.5);
          if ((!existingOnly || this.getS(w, x, y, z, sbb) !== 0) &&
            f6 * f6 + f5 * f5 + f7 * f7 <= 1.05) this.setS(w, sbb, x, y, z, s);
        }
      }
    }
  }
  liquidInBox(w, sbb) {
    const b = this.bb;
    const x0 = Math.max(b.minX - 1, sbb.minX), x1 = Math.min(b.maxX + 1, sbb.maxX);
    const y0 = Math.max(b.minY - 1, sbb.minY), y1 = Math.min(b.maxY + 1, sbb.maxY);
    const z0 = Math.max(b.minZ - 1, sbb.minZ), z1 = Math.min(b.maxZ + 1, sbb.maxZ);
    const liq = (x, y, z) => { const v = w.get(x, y, z); return v > 0 && matIsLiquid(v >> 4); };
    for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      if (liq(x, y0, z) || liq(x, y1, z)) return true;
    }
    for (let x = x0; x <= x1; ++x) for (let y = y0; y <= y1; ++y) {
      if (liq(x, y, z0) || liq(x, y, z1)) return true;
    }
    for (let z = z0; z <= z1; ++z) for (let y = y0; y <= y1; ++y) {
      if (liq(x0, y, z) || liq(x1, y, z)) return true;
    }
    return false;
  }
  shift(dx, dy, dz) { this.bb.offset(dx, dy, dz); }
}
function findIntersecting(list, bb) {
  for (const c of list) if (c.bb.intersectsWith(bb)) return c;
  return null;
}

// Corridor.generateChestContents: rail + chest-minecart ENTITY (loot via rec).
function corridorChest(w, sbb, comp, rand, x, y, z, rec) {
  if (rand.nextInt(100) !== 0) return;
  const book = bookStack(rand);
  const rolls = 3 + rand.nextInt(4);
  const p = { x: comp.xO(x, z), y: comp.yO(y), z: comp.zO(x, z) };
  if (!sbb.isVecInside(p)) return;
  const cur = w.get(p.x, p.y, p.z);
  // vanilla requires Material.air strictly; our void (-1, outside the merged
  // base range) never occurs at mineshaft depths — treat both as placeable.
  if (cur > 0) return;
  w.set(p.x, p.y, p.z, ST_RAIL | metaOffset(66, rand.nextBoolean() ? 1 : 0, comp.face === null ? F.NORTH : comp.face));
  rec.spawns.push({
    t: 'chestcart', x: p.x + 0.5, y: p.y + 0.5, z: p.z + 0.5,
    loot: genChestLoot(rand, MINESHAFT_CHEST, rolls, book),
  });
}

class MineCorridor extends Comp {
  constructor(type, rand, bb, face) {
    super(type);
    this.face = face; this.bb = bb;
    this.hasRails = rand.nextInt(3) === 0;
    this.hasSpiders = !this.hasRails && rand.nextInt(23) === 0;
    this.spawnerPlaced = false;
    this.sectionCount = (face !== F.NORTH && face !== F.SOUTH) ? bb.getXSize() / 5 : bb.getZSize() / 5;
    this.sectionCount = Math.trunc(this.sectionCount);
  }
  static boxFor(list, rand, x, y, z, face) {
    const bb = new BBox(x, y, z, x, y + 2, z);
    let i = rand.nextInt(3) + 2;
    for (; i > 0; --i) {
      const j = i * 5;
      if (face === F.NORTH) { bb.maxX = x + 2; bb.minZ = z - (j - 1); }
      else if (face === F.SOUTH) { bb.maxX = x + 2; bb.maxZ = z + (j - 1); }
      else if (face === F.WEST) { bb.minX = x - (j - 1); bb.maxZ = z + 2; }
      else { bb.maxX = x + (j - 1); bb.maxZ = z + 2; }
      if (!findIntersecting(list, bb)) break;
    }
    return i > 0 ? bb : null;
  }
  build(parent, list, rand) {
    const i = this.type, j = rand.nextInt(4);
    if (this.face !== null) {
      const F2 = this.face;
      if (F2 === F.NORTH) {
        if (j <= 1) mineLink(parent, list, rand, this.bb.minX, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ - 1, this.face, i);
        else if (j === 2) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ, F.WEST, i);
        else mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ, F.EAST, i);
      } else if (F2 === F.SOUTH) {
        if (j <= 1) mineLink(parent, list, rand, this.bb.minX, this.bb.minY - 1 + rand.nextInt(3), this.bb.maxZ + 1, this.face, i);
        else if (j === 2) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.maxZ - 3, F.WEST, i);
        else mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.maxZ - 3, F.EAST, i);
      } else if (F2 === F.WEST) {
        if (j <= 1) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ, this.face, i);
        else if (j === 2) mineLink(parent, list, rand, this.bb.minX, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ - 1, F.NORTH, i);
        else mineLink(parent, list, rand, this.bb.minX, this.bb.minY - 1 + rand.nextInt(3), this.bb.maxZ + 1, F.SOUTH, i);
      } else {
        if (j <= 1) mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ, this.face, i);
        else if (j === 2) mineLink(parent, list, rand, this.bb.maxX - 3, this.bb.minY - 1 + rand.nextInt(3), this.bb.minZ - 1, F.NORTH, i);
        else mineLink(parent, list, rand, this.bb.maxX - 3, this.bb.minY - 1 + rand.nextInt(3), this.bb.maxZ + 1, F.SOUTH, i);
      }
    }
    if (i < 8) {
      if (this.face !== F.NORTH && this.face !== F.SOUTH) {
        for (let i1 = this.bb.minX + 3; i1 + 3 <= this.bb.maxX; i1 += 5) {
          const j1 = rand.nextInt(5);
          if (j1 === 0) mineLink(parent, list, rand, i1, this.bb.minY, this.bb.minZ - 1, F.NORTH, i + 1);
          else if (j1 === 1) mineLink(parent, list, rand, i1, this.bb.minY, this.bb.maxZ + 1, F.SOUTH, i + 1);
        }
      } else {
        for (let k = this.bb.minZ + 3; k + 3 <= this.bb.maxZ; k += 5) {
          const l = rand.nextInt(5);
          if (l === 0) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY, k, F.WEST, i + 1);
          else if (l === 1) mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY, k, F.EAST, i + 1);
        }
      }
    }
  }
  addParts(w, rand, sbb, rec) {
    if (this.liquidInBox(w, sbb)) return false;
    const i1 = this.sectionCount * 5 - 1;
    this.fillBlocks(w, sbb, 0, 0, 0, 2, 1, i1, 0, 0, false);
    this.fillChance(w, sbb, rand, 0.8, 0, 2, 0, 2, 2, i1, 0, 0, false);
    if (this.hasSpiders) this.fillChance(w, sbb, rand, 0.6, 0, 0, 0, 2, 1, i1, ST_WEB, 0, false);
    for (let j1 = 0; j1 < this.sectionCount; ++j1) {
      const k1 = 2 + j1 * 5;
      this.fillBlocks(w, sbb, 0, 0, k1, 0, 1, k1, ST_FENCE, 0, false);
      this.fillBlocks(w, sbb, 2, 0, k1, 2, 1, k1, ST_FENCE, 0, false);
      if (rand.nextInt(4) === 0) {
        this.fillBlocks(w, sbb, 0, 2, k1, 0, 2, k1, ST_PLANKS, 0, false);
        this.fillBlocks(w, sbb, 2, 2, k1, 2, 2, k1, ST_PLANKS, 0, false);
      } else {
        this.fillBlocks(w, sbb, 0, 2, k1, 2, 2, k1, ST_PLANKS, 0, false);
      }
      this.placeRand(w, sbb, rand, 0.1, 0, 2, k1 - 1, ST_WEB);
      this.placeRand(w, sbb, rand, 0.1, 2, 2, k1 - 1, ST_WEB);
      this.placeRand(w, sbb, rand, 0.1, 0, 2, k1 + 1, ST_WEB);
      this.placeRand(w, sbb, rand, 0.1, 2, 2, k1 + 1, ST_WEB);
      this.placeRand(w, sbb, rand, 0.05, 0, 2, k1 - 2, ST_WEB);
      this.placeRand(w, sbb, rand, 0.05, 2, 2, k1 - 2, ST_WEB);
      this.placeRand(w, sbb, rand, 0.05, 0, 2, k1 + 2, ST_WEB);
      this.placeRand(w, sbb, rand, 0.05, 2, 2, k1 + 2, ST_WEB);
      this.placeRand(w, sbb, rand, 0.05, 1, 2, k1 - 1, ST_TORCH_UP);
      this.placeRand(w, sbb, rand, 0.05, 1, 2, k1 + 1, ST_TORCH_UP);
      corridorChest(w, sbb, this, rand, 2, 0, k1 - 1, rec);
      corridorChest(w, sbb, this, rand, 0, 0, k1 + 1, rec);
      if (this.hasSpiders && !this.spawnerPlaced) {
        const l1 = this.yO(0);
        let i2 = k1 - 1 + rand.nextInt(3);
        const j2 = this.xO(1, i2);
        i2 = this.zO(1, i2);
        const p = { x: j2, y: l1, z: i2 };
        if (sbb.isVecInside(p)) {
          this.spawnerPlaced = true;
          w.set(p.x, p.y, p.z, ST_SPAWNER);
        }
      }
    }
    for (let k2 = 0; k2 <= 2; ++k2) for (let i3 = 0; i3 <= i1; ++i3) {
      if (this.getS(w, k2, -1, i3, sbb) === 0) this.setS(w, sbb, k2, -1, i3, ST_PLANKS);
    }
    if (this.hasRails) {
      for (let l2 = 0; l2 <= i1; ++l2) {
        const b = this.getS(w, 1, -1, l2, sbb);
        if (b !== 0 && matOpacity(b >> 4) !== 0) {
          this.placeRand(w, sbb, rand, 0.7, 1, 0, l2, ST_RAIL | metaOffset(66, 0, this.face));
        }
      }
    }
    return true;
  }
}

class MineCross extends Comp {
  constructor(type, rand, bb, face) {
    super(type);
    this.dir = face; this.bb = bb;
    this.multi = bb.getYSize() > 3;
  }
  static boxFor(list, rand, x, y, z, face) {
    const bb = new BBox(x, y, z, x, y + 2, z);
    if (rand.nextInt(4) === 0) bb.maxY += 4;
    if (face === F.NORTH) { bb.minX = x - 1; bb.maxX = x + 3; bb.minZ = z - 4; }
    else if (face === F.SOUTH) { bb.minX = x - 1; bb.maxX = x + 3; bb.maxZ = z + 4; }
    else if (face === F.WEST) { bb.minX = x - 4; bb.minZ = z - 1; bb.maxZ = z + 3; }
    else { bb.maxX = x + 4; bb.minZ = z - 1; bb.maxZ = z + 3; }
    return findIntersecting(list, bb) ? null : bb;
  }
  build(parent, list, rand) {
    const i = this.type;
    if (this.dir === F.NORTH) {
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.minZ - 1, F.NORTH, i);
      mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY, this.bb.minZ + 1, F.WEST, i);
      mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY, this.bb.minZ + 1, F.EAST, i);
    } else if (this.dir === F.SOUTH) {
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.maxZ + 1, F.SOUTH, i);
      mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY, this.bb.minZ + 1, F.WEST, i);
      mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY, this.bb.minZ + 1, F.EAST, i);
    } else if (this.dir === F.WEST) {
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.minZ - 1, F.NORTH, i);
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.maxZ + 1, F.SOUTH, i);
      mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY, this.bb.minZ + 1, F.WEST, i);
    } else {
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.minZ - 1, F.NORTH, i);
      mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY, this.bb.maxZ + 1, F.SOUTH, i);
      mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY, this.bb.minZ + 1, F.EAST, i);
    }
    if (this.multi) {
      if (rand.nextBoolean()) mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY + 4, this.bb.minZ - 1, F.NORTH, i);
      if (rand.nextBoolean()) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY + 4, this.bb.minZ + 1, F.WEST, i);
      if (rand.nextBoolean()) mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY + 4, this.bb.minZ + 1, F.EAST, i);
      if (rand.nextBoolean()) mineLink(parent, list, rand, this.bb.minX + 1, this.bb.minY + 4, this.bb.maxZ + 1, F.SOUTH, i);
    }
  }
  addParts(w, rand, sbb) {
    void rand;
    if (this.liquidInBox(w, sbb)) return false;
    const b = this.bb;
    if (this.multi) {
      this.fillBlocks(w, sbb, b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.minY + 2, b.maxZ, 0, 0, false);
      this.fillBlocks(w, sbb, b.minX, b.minY, b.minZ + 1, b.maxX, b.minY + 2, b.maxZ - 1, 0, 0, false);
      this.fillBlocks(w, sbb, b.minX + 1, b.maxY - 2, b.minZ, b.maxX - 1, b.maxY, b.maxZ, 0, 0, false);
      this.fillBlocks(w, sbb, b.minX, b.maxY - 2, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, 0, 0, false);
      this.fillBlocks(w, sbb, b.minX + 1, b.minY + 3, b.minZ + 1, b.maxX - 1, b.minY + 3, b.maxZ - 1, 0, 0, false);
    } else {
      this.fillBlocks(w, sbb, b.minX + 1, b.minY, b.minZ, b.maxX - 1, b.maxY, b.maxZ, 0, 0, false);
      this.fillBlocks(w, sbb, b.minX, b.minY, b.minZ + 1, b.maxX, b.maxY, b.maxZ - 1, 0, 0, false);
    }
    // NOTE: crosses use WORLD coords directly (this.boundingBox.minX...), NOT
    // the offset system — vanilla quirk replicated: pass-through placement.
    this.fillBlocksWorld(w, sbb, b.minX + 1, b.minY, b.minZ + 1, b.minX + 1, b.maxY, b.minZ + 1, ST_PLANKS, 0, false);
    this.fillBlocksWorld(w, sbb, b.minX + 1, b.minY, b.maxZ - 1, b.minX + 1, b.maxY, b.maxZ - 1, ST_PLANKS, 0, false);
    this.fillBlocksWorld(w, sbb, b.maxX - 1, b.minY, b.minZ + 1, b.maxX - 1, b.maxY, b.minZ + 1, ST_PLANKS, 0, false);
    this.fillBlocksWorld(w, sbb, b.maxX - 1, b.minY, b.maxZ - 1, b.maxX - 1, b.maxY, b.maxZ - 1, ST_PLANKS, 0, false);
    for (let x = b.minX; x <= b.maxX; ++x) for (let z = b.minZ; z <= b.maxZ; ++z) {
      const v = w.get(x, b.minY - 1, z);
      if (!(v > 0)) w.set(x, b.minY - 1, z, ST_PLANKS);
    }
    return true;
  }
  fillBlocksWorld(w, sbb, x0, y0, z0, x1, y1, z1, edge, inside, existingOnly) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      const v = w.get(x, y, z);
      if (!existingOnly || (v > 0)) {
        const isEdge = y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1;
        const p = { x, y, z };
        if (sbb.isVecInside(p)) w.set(x, y, z, isEdge ? edge : inside);
      }
    }
  }
}

class MineRoom extends Comp {
  constructor(type, rand, x, z) {
    super(type);
    this.bb = new BBox(x, 50, z, x + 7 + rand.nextInt(6), 54 + rand.nextInt(6), z + 7 + rand.nextInt(6));
    this.linked = [];
  }
  shift(dx, dy, dz) { super.shift(dx, dy, dz); for (const b of this.linked) b.offset(dx, dy, dz); }
  build(parent, list, rand) {
    const i = this.type;
    let j = this.bb.getYSize() - 4;
    if (j <= 0) j = 1;
    for (let k = 0; k < this.bb.getXSize(); k += 4) {
      k += rand.nextInt(this.bb.getXSize());
      if (k + 3 > this.bb.getXSize()) break;
      const c = mineLink(parent, list, rand, this.bb.minX + k, this.bb.minY + rand.nextInt(j) + 1, this.bb.minZ - 1, F.NORTH, i);
      if (c) {
        const cb = c.bb;
        this.linked.push(new BBox(cb.minX, cb.minY, this.bb.minZ, cb.maxX, cb.maxY, this.bb.minZ + 1));
      }
    }
    for (let k = 0; k < this.bb.getXSize(); k += 4) {
      k += rand.nextInt(this.bb.getXSize());
      if (k + 3 > this.bb.getXSize()) break;
      const c = mineLink(parent, list, rand, this.bb.minX + k, this.bb.minY + rand.nextInt(j) + 1, this.bb.maxZ + 1, F.SOUTH, i);
      if (c) {
        const cb = c.bb;
        this.linked.push(new BBox(cb.minX, cb.minY, this.bb.maxZ - 1, cb.maxX, cb.maxY, this.bb.maxZ));
      }
    }
    for (let k = 0; k < this.bb.getZSize(); k += 4) {
      k += rand.nextInt(this.bb.getZSize());
      if (k + 3 > this.bb.getZSize()) break;
      const c = mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY + rand.nextInt(j) + 1, this.bb.minZ + k, F.WEST, i);
      if (c) {
        const cb = c.bb;
        this.linked.push(new BBox(this.bb.minX, cb.minY, cb.minZ, this.bb.minX + 1, cb.maxY, cb.maxZ));
      }
    }
    for (let k = 0; k < this.bb.getZSize(); k += 4) {
      k += rand.nextInt(this.bb.getZSize());
      if (k + 3 > this.bb.getZSize()) break;
      const c = mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY + rand.nextInt(j) + 1, this.bb.minZ + k, F.EAST, i);
      if (c) {
        const cb = c.bb;
        this.linked.push(new BBox(this.bb.maxX - 1, cb.minY, cb.minZ, this.bb.maxX, cb.maxY, cb.maxZ));
      }
    }
  }
  addParts(w, rand, sbb) {
    void rand;
    if (this.liquidInBox(w, sbb)) return false;
    const b = this.bb;
    // NOTE: room uses WORLD coords directly too (same vanilla quirk as Cross).
    this.fillBlocksWorld(w, sbb, b.minX, b.minY, b.minZ, b.maxX, b.minY, b.maxZ, ST_DIRT, 0, true);
    this.fillBlocksWorld(w, sbb, b.minX, b.minY + 1, b.minZ, b.maxX, Math.min(b.minY + 3, b.maxY), b.maxZ, 0, 0, false);
    for (const e of this.linked) {
      this.fillBlocksWorld(w, sbb, e.minX, e.maxY - 2, e.minZ, e.maxX, e.maxY, e.maxZ, 0, 0, false);
    }
    this.rareFillWorld(w, sbb, b.minX, b.minY + 4, b.minZ, b.maxX, b.maxY, b.maxZ, 0, false);
    return true;
  }
  fillBlocksWorld(w, sbb, x0, y0, z0, x1, y1, z1, edge, inside, existingOnly) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      const v = w.get(x, y, z);
      if (!existingOnly || (v > 0)) {
        const isEdge = y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1;
        const p = { x, y, z };
        if (sbb.isVecInside(p)) w.set(x, y, z, isEdge ? edge : inside);
      }
    }
  }
  rareFillWorld(w, sbb, x0, y0, z0, x1, y1, z1, s, existingOnly) {
    const fx = x1 - x0 + 1, fy = y1 - y0 + 1, fz = z1 - z0 + 1;
    const cx = x0 + fx / 2, cz = z0 + fz / 2;
    for (let y = y0; y <= y1; ++y) {
      const f5 = (y - y0) / fy;
      for (let x = x0; x <= x1; ++x) {
        const f6 = (x - cx) / (fx * 0.5);
        for (let z = z0; z <= z1; ++z) {
          const f7 = (z - cz) / (fz * 0.5);
          const v = w.get(x, y, z);
          if ((!existingOnly || (v > 0)) && f6 * f6 + f5 * f5 + f7 * f7 <= 1.05) {
            const p = { x, y, z };
            if (sbb.isVecInside(p)) w.set(x, y, z, s);
          }
        }
      }
    }
  }
}

class MineStairs extends Comp {
  constructor(type, rand, bb, face) {
    super(type);
    void rand;
    this.face = face; this.bb = bb;
  }
  static boxFor(list, rand, x, y, z, face) {
    void rand;
    const bb = new BBox(x, y - 5, z, x, y + 2, z);
    if (face === F.NORTH) { bb.maxX = x + 2; bb.minZ = z - 8; }
    else if (face === F.SOUTH) { bb.maxX = x + 2; bb.maxZ = z + 8; }
    else if (face === F.WEST) { bb.minX = x - 8; bb.maxZ = z + 2; }
    else { bb.maxX = x + 8; bb.maxZ = z + 2; }
    return findIntersecting(list, bb) ? null : bb;
  }
  build(parent, list, rand) {
    const i = this.type;
    if (this.face === F.NORTH) mineLink(parent, list, rand, this.bb.minX, this.bb.minY, this.bb.minZ - 1, F.NORTH, i);
    else if (this.face === F.SOUTH) mineLink(parent, list, rand, this.bb.minX, this.bb.minY, this.bb.maxZ + 1, F.SOUTH, i);
    else if (this.face === F.WEST) mineLink(parent, list, rand, this.bb.minX - 1, this.bb.minY, this.bb.minZ, F.WEST, i);
    else mineLink(parent, list, rand, this.bb.maxX + 1, this.bb.minY, this.bb.minZ, F.EAST, i);
  }
  addParts(w, rand, sbb) {
    void rand;
    if (this.liquidInBox(w, sbb)) return false;
    this.fillBlocks(w, sbb, 0, 5, 0, 2, 7, 1, 0, 0, false);
    this.fillBlocks(w, sbb, 0, 0, 7, 2, 2, 8, 0, 0, false);
    for (let i = 0; i < 5; ++i) {
      this.fillBlocks(w, sbb, 0, 5 - i - (i < 4 ? 1 : 0), 2 + i, 2, 7 - i, 2 + i, 0, 0, false);
    }
    return true;
  }
}

// func_175892_a (piece picker) + func_175890_b (depth/leash gate + recurse).
function minePiece(list, rand, x, y, z, face, type) {
  const i = rand.nextInt(100);
  if (i >= 80) {
    const bb = MineCross.boxFor(list, rand, x, y, z, face);
    if (bb) return new MineCross(type, rand, bb, face);
  } else if (i >= 70) {
    const bb = MineStairs.boxFor(list, rand, x, y, z, face);
    if (bb) return new MineStairs(type, rand, bb, face);
  } else {
    const bb = MineCorridor.boxFor(list, rand, x, y, z, face);
    if (bb) return new MineCorridor(type, rand, bb, face);
  }
  return null;
}
function mineLink(parent, list, rand, x, y, z, face, type) {
  if (type > 8) return null;
  if (Math.abs(x - parent.bb.minX) > 80 || Math.abs(z - parent.bb.minZ) > 80) return null;
  const c = minePiece(list, rand, x, y, z, face, type + 1);
  if (c) { list.push(c); c.build(parent, list, rand); }
  return c;
}

// StructureMineshaftStart + markAvailableHeight (StructureStart.java:106).
const mineStartCache = new Map();
function mineBuildStart(seedBig, rand, ox, oz) {
  const ck = String(seedBig) + ':mine:' + ox + ',' + oz;
  let st = mineStartCache.get(ck);
  if (!st) {
    const comps = [];
    const room = new MineRoom(0, rand, (ox << 4) + 2, (oz << 4) + 2);
    comps.push(room);
    room.build(room, comps, rand);
    let bb = BBox.getNew();
    for (const c of comps) bb.expandTo(c.bb);
    // markAvailableHeight(worldIn seaLevel 63, 10)
    let j = bb.getYSize() + 1;
    const top = 63 - 10;
    if (j < top) j += rand.nextInt(top - j);
    const k = j - bb.maxY;
    bb.offset(0, k, 0);
    for (const c of comps) c.shift(0, k, 0);
    st = { ox, oz, comps, bb };
    if (mineStartCache.size > 64) mineStartCache.delete(mineStartCache.keys().next().value);
    mineStartCache.set(ck, st);
  }
  return st;
}

// ---------------------------------------------------------------------------
// S3: scattered features — desert/jungle temples + witch huts (exact port of
// ComponentScatteredFeaturePieces.java:1-634 + MapGenScatteredFeature.java +
// WorldGenDesertWells.java + BiomeGenDesert.java:24-35).
//
// Rand threading (MapGenBase/MapGenStructure/Feature ctor): per candidate
// (l,i1) the walk rand is seeded (l*j ^ i1*k ^ seed) and burned once
// (nextInt). canSpawnScattered ignores it (fresh setChunkSeed(14357617) on
// the 32-grid). The Start is built with the WALK rand: facing =
// HORIZONTAL-plane random = [N,E,S,W][nextInt(4)] (Plane.HORIZONTAL facings
// order — NOT the S,W,N,E HORIZONTALS index order). Component PLACE draws
// (stones selector, chest/dispenser rolls, lever/piston metas are pure)
// come from the POPULATE rand, clipped per chunk.
// Ground (Feature.func_74935_a): avg over bbox cells of max(topSolidOrLiquid,
// 64); desert pyramids skip it (fixed y=64). Jungle/swamp fit inside the
// origin chunk, so the full-bbox average has no first-chunk-wins ambiguity.
// Desert spillover (5 blocks E/S) rides the 9-origin merge like mineshafts.
// Chests use correctFacing simplified to default NORTH (temple chests sit in
// open rooms; the full neighbor rule is an owned gap — loot is exact, facing
// may differ in rare walled cases). Flower-pot contents (tile NBT) skipped:
// block 140:0 written. Dispenser loot rides rec.tiles (9 slots) -> genChunk
// tileLoot -> server disp seeding. Witches ride rec.spawns.
// Desert wells run AFTER the flora post-hook (end of BiomeGenDesert.decorate)
// on the same populate rand: 1/1000 draw (nothing random follows, so the gate
// is stream-neutral), pos +8..+23, start at topOpaque+2, must land on sand
// 12:0 with no 2-deep air pocket; build is rand-free.
// ---------------------------------------------------------------------------
const ST_SS = 24 << 4, ST_SS_CH = (24 << 4) | 1, ST_SS_SM = (24 << 4) | 2;
const ST_CLAY_O = (159 << 4) | 1, ST_CLAY_B = (159 << 4) | 11; // ~ORANGE&15, ~BLUE&15
const ST_SANDST_ST = 128 << 4, ST_STONE_ST = 67 << 4;
const ST_SPRUCE_ST = 134 << 4, ST_OAK_ST = 53 << 4;
const ST_SLAB_SAND = (44 << 4) | 1, ST_TNT = 46 << 4, ST_PLATE = 70 << 4;
const ST_HOOK = 131 << 4, ST_WIRE = 55 << 4, ST_MOSSY = 48 << 4, ST_COBBLE = 4 << 4;
const ST_VINE = (106 << 4) | 15, ST_STICKY = 29 << 4;
const ST_SBRICK = 98 << 4, ST_SBRICK_CH = (98 << 4) | 3;
const ST_PLANKS_SP = (5 << 4) | 1, ST_LOG = 17 << 4, ST_CRAFT = 58 << 4;
const ST_CAULDRON = 118 << 4, ST_POT = 140 << 4, ST_WATER = 8 << 4, ST_SAND = 12 << 4;

// BlockLever.getMetadataForFacing over facing indices (wall 1-4, up 5, down 0).
function leverMetaForFacing(idx) {
  if (idx === F.EAST) return 1;
  if (idx === F.WEST) return 2;
  if (idx === F.SOUTH) return 3;
  if (idx === F.NORTH) return 4;
  if (idx === F.UP) return 5;
  return 0;
}
// Plane.HORIZONTAL.random: facings() order N,E,S,W.
function scatFace(rand) {
  const r = rand.nextInt(4);
  return r === 0 ? F.NORTH : r === 1 ? F.EAST : r === 2 ? F.SOUTH : F.WEST;
}

export class ScatComp extends Comp {
  // fillWithRandomizedBlocks with the jungle Stones selector (40% cobble).
  fillStones(w, sbb, rand, x0, y0, z0, x1, y1, z1) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z)
      this.setS(w, sbb, x, y, z, rand.nextFloat() < 0.4 ? ST_COBBLE : ST_MOSSY);
  }
  // replaceAirAndLiquidDownwards (vanilla: air OR liquid, stop at y<=1).
  repDown(w, s, x, y, z) {
    let yy = y;
    for (;;) {
      const p = { x: this.xO(x, z), y: this.yO(yy), z: this.zO(x, z) };
      const v = w.get(p.x, p.y, p.z);
      const air = v <= 0, liq = v > 0 && matIsLiquid(v >> 4);
      if ((!air && !liq) || yy <= 1) return;
      w.set(p.x, p.y, p.z, s);
      --yy;
    }
  }
  // generateChestContents: default NORTH facing (owned simplification), loot
  // via TEMPLE_CHEST + pre-rolled book. Draw order (Java arg evaluation):
  // book FIRST, then max — drawn after the outer one-shot flag check but
  // BEFORE the bbox/occupied checks, so failed placements still consume.
  chestAt(w, sbb, rand, rec, flags, fi, x, y, z) {
    if (flags[fi]) return false;
    const book = bookStack(rand);
    const rolls = 2 + rand.nextInt(5);
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (!sbb.isVecInside(p)) return false;
    if ((w.get(p.x, p.y, p.z) >> 4) === 54) return false;
    w.set(p.x, p.y, p.z, ST_CHEST | F.NORTH);
    rec.chests.push([p.x, p.y, p.z, genChestLoot(rand, TEMPLE_CHEST, rolls, book)]);
    flags[fi] = true;
    return true;
  }
  // generateDispenserContents: facing-index meta rotated, ARROWS x2, 9 slots.
  dispAt(w, sbb, rand, rec, flags, fi, x, y, z, faceIdx, rolls) {
    if (flags[fi]) return true;
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (!sbb.isVecInside(p)) return false;
    if ((w.get(p.x, p.y, p.z) >> 4) === 23) return false;
    w.set(p.x, p.y, p.z, ST_DISPENSER | metaOffset(23, faceIdx, this.face));
    rec.tiles.push([p.x, p.y, p.z, genChestLoot(rand, ARROWS, rolls, null, 9)]);
    flags[fi] = true;
    return true;
  }
  // func_74935_a: average max(topSolidOrLiquid, 64) over the bbox, shift once.
  // Vanilla averages only the cells inside the calling populate chunk's box
  // with first-chunk-wins persistence (session order — unknowable); we
  // average the FULL bbox instead: caller-independent, so every chunk that
  // renders the temple agrees bit-for-bit (owned micro-delta, documented).
  ground(w) {
    let sum = 0, n = 0;
    for (let x = this.bb.minX; x <= this.bb.maxX; ++x) for (let z = this.bb.minZ; z <= this.bb.maxZ; ++z) {
      let top = -1;
      for (let y = 319; y >= -64; --y) {
        const v = w.get(x, y, z);
        if (v > 0) {
          const id = v >> 4;
          if (matIsLeaves(id)) continue;
          if (matBlocksMove(id) || matIsLiquid(id)) { top = y; break; }
        }
      }
      sum += Math.max(top, 64);
      ++n;
    }
    if (n === 0) return false;
    const h = Math.trunc(sum / n);
    const k = h - this.bb.minY;
    this.bb.offset(0, k, 0);
    return true;
  }
}

// Desert pyramid (size 21,15,21 at y=64; NO ground adapt).
export function scatDesertPlace(c, w, sbb, rand, rec) {
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.setS(w, sbb, x, y, z, s);
  const SX = 21, SZ = 21;
  Fb(0, -4, 0, SX - 1, 0, SZ - 1, ST_SS, ST_SS);
  for (let i = 1; i <= 9; ++i) {
    Fb(i, i, i, SX - 1 - i, i, SZ - 1 - i, ST_SS, ST_SS);
    Fb(i + 1, i, i + 1, SX - 2 - i, i, SZ - 2 - i, 0, 0);
  }
  for (let j2 = 0; j2 < SX; ++j2) for (let j = 0; j < SZ; ++j) c.repDown(w, ST_SS, j2, -5, j);
  const k2 = ST_SANDST_ST | metaOffset(128, 3, c.face);
  const l2 = ST_SANDST_ST | metaOffset(128, 2, c.face);
  const i3 = ST_SANDST_ST | metaOffset(128, 0, c.face);
  const l = ST_SANDST_ST | metaOffset(128, 1, c.face);
  Fb(0, 0, 0, 4, 9, 4, ST_SS, 0);
  Fb(1, 10, 1, 3, 10, 3, ST_SS, ST_SS);
  S(k2, 2, 10, 0); S(l2, 2, 10, 4); S(i3, 0, 10, 2); S(l, 4, 10, 2);
  Fb(SX - 5, 0, 0, SX - 1, 9, 4, ST_SS, 0);
  Fb(SX - 4, 10, 1, SX - 2, 10, 3, ST_SS, ST_SS);
  S(k2, SX - 3, 10, 0); S(l2, SX - 3, 10, 4); S(i3, SX - 5, 10, 2); S(l, SX - 1, 10, 2);
  Fb(8, 0, 0, 12, 4, 4, ST_SS, 0);
  Fb(9, 1, 0, 11, 3, 4, 0, 0);
  S(ST_SS_SM, 9, 1, 1); S(ST_SS_SM, 9, 2, 1); S(ST_SS_SM, 9, 3, 1);
  S(ST_SS_SM, 10, 3, 1); S(ST_SS_SM, 11, 3, 1); S(ST_SS_SM, 11, 2, 1); S(ST_SS_SM, 11, 1, 1);
  Fb(4, 1, 1, 8, 3, 3, ST_SS, 0);
  Fb(4, 1, 2, 8, 2, 2, 0, 0);
  Fb(12, 1, 1, 16, 3, 3, ST_SS, 0);
  Fb(12, 1, 2, 16, 2, 2, 0, 0);
  Fb(5, 4, 5, SX - 6, 4, SZ - 6, ST_SS, ST_SS);
  Fb(9, 4, 9, 11, 4, 11, 0, 0);
  Fb(8, 1, 8, 8, 3, 8, ST_SS_SM, ST_SS_SM);
  Fb(12, 1, 8, 12, 3, 8, ST_SS_SM, ST_SS_SM);
  Fb(8, 1, 12, 8, 3, 12, ST_SS_SM, ST_SS_SM);
  Fb(12, 1, 12, 12, 3, 12, ST_SS_SM, ST_SS_SM);
  Fb(1, 1, 5, 4, 4, 11, ST_SS, ST_SS);
  Fb(SX - 5, 1, 5, SX - 2, 4, 11, ST_SS, ST_SS);
  Fb(6, 7, 9, 6, 7, 11, ST_SS, ST_SS);
  Fb(SX - 7, 7, 9, SX - 7, 7, 11, ST_SS, ST_SS);
  Fb(5, 5, 9, 5, 7, 11, ST_SS_SM, ST_SS_SM);
  Fb(SX - 6, 5, 9, SX - 6, 7, 11, ST_SS_SM, ST_SS_SM);
  S(0, 5, 5, 10); S(0, 5, 6, 10); S(0, 6, 6, 10);
  S(0, SX - 6, 5, 10); S(0, SX - 6, 6, 10); S(0, SX - 7, 6, 10);
  Fb(2, 4, 4, 2, 6, 4, 0, 0);
  Fb(SX - 3, 4, 4, SX - 3, 6, 4, 0, 0);
  S(k2, 2, 4, 5); S(k2, 2, 3, 4); S(k2, SX - 3, 4, 5); S(k2, SX - 3, 3, 4);
  Fb(1, 1, 3, 2, 2, 3, ST_SS, ST_SS);
  Fb(SX - 3, 1, 3, SX - 2, 2, 3, ST_SS, ST_SS);
  S(128 << 4, 1, 1, 2); S(128 << 4, SX - 2, 1, 2);
  S(ST_SLAB_SAND, 1, 2, 2); S(ST_SLAB_SAND, SX - 2, 2, 2);
  S(l, 2, 1, 2); S(i3, SX - 3, 1, 2);
  Fb(4, 3, 5, 4, 3, 18, ST_SS, ST_SS);
  Fb(SX - 5, 3, 5, SX - 5, 3, 17, ST_SS, ST_SS);
  Fb(3, 1, 5, 4, 2, 16, 0, 0);
  Fb(SX - 6, 1, 5, SX - 5, 2, 16, 0, 0);
  for (let k1 = 5; k1 <= 17; k1 += 2) {
    S(ST_SS_SM, 4, 1, k1); S(ST_SS_CH, 4, 2, k1);
    S(ST_SS_SM, SX - 5, 1, k1); S(ST_SS_CH, SX - 5, 2, k1);
  }
  S(ST_CLAY_O, 10, 0, 7); S(ST_CLAY_O, 10, 0, 8);
  S(ST_CLAY_O, 9, 0, 9); S(ST_CLAY_O, 11, 0, 9);
  S(ST_CLAY_O, 8, 0, 10); S(ST_CLAY_O, 12, 0, 10);
  S(ST_CLAY_O, 7, 0, 10); S(ST_CLAY_O, 13, 0, 10);
  S(ST_CLAY_O, 9, 0, 11); S(ST_CLAY_O, 11, 0, 11);
  S(ST_CLAY_O, 10, 0, 12); S(ST_CLAY_O, 10, 0, 13);
  S(ST_CLAY_B, 10, 0, 10);
  for (let j3 = 0; j3 <= SX - 1; j3 += SX - 1) {
    S(ST_SS_SM, j3, 2, 1); S(ST_CLAY_O, j3, 2, 2); S(ST_SS_SM, j3, 2, 3);
    S(ST_SS_SM, j3, 3, 1); S(ST_CLAY_O, j3, 3, 2); S(ST_SS_SM, j3, 3, 3);
    S(ST_CLAY_O, j3, 4, 1); S(ST_SS_CH, j3, 4, 2); S(ST_CLAY_O, j3, 4, 3);
    S(ST_SS_SM, j3, 5, 1); S(ST_CLAY_O, j3, 5, 2); S(ST_SS_SM, j3, 5, 3);
    S(ST_CLAY_O, j3, 6, 1); S(ST_SS_CH, j3, 6, 2); S(ST_CLAY_O, j3, 6, 3);
    S(ST_CLAY_O, j3, 7, 1); S(ST_CLAY_O, j3, 7, 2); S(ST_CLAY_O, j3, 7, 3);
    S(ST_SS_SM, j3, 8, 1); S(ST_SS_SM, j3, 8, 2); S(ST_SS_SM, j3, 8, 3);
  }
  for (let k3 = 2; k3 <= SX - 3; k3 += SX - 3 - 2) {
    S(ST_SS_SM, k3 - 1, 2, 0); S(ST_CLAY_O, k3, 2, 0); S(ST_SS_SM, k3 + 1, 2, 0);
    S(ST_SS_SM, k3 - 1, 3, 0); S(ST_CLAY_O, k3, 3, 0); S(ST_SS_SM, k3 + 1, 3, 0);
    S(ST_CLAY_O, k3 - 1, 4, 0); S(ST_SS_CH, k3, 4, 0); S(ST_CLAY_O, k3 + 1, 4, 0);
    S(ST_SS_SM, k3 - 1, 5, 0); S(ST_CLAY_O, k3, 5, 0); S(ST_SS_SM, k3 + 1, 5, 0);
    S(ST_CLAY_O, k3 - 1, 6, 0); S(ST_SS_CH, k3, 6, 0); S(ST_CLAY_O, k3 + 1, 6, 0);
    S(ST_CLAY_O, k3 - 1, 7, 0); S(ST_CLAY_O, k3, 7, 0); S(ST_CLAY_O, k3 + 1, 7, 0);
    S(ST_SS_SM, k3 - 1, 8, 0); S(ST_SS_SM, k3, 8, 0); S(ST_SS_SM, k3 + 1, 8, 0);
  }
  Fb(8, 4, 0, 12, 6, 0, ST_SS_SM, ST_SS_SM);
  S(0, 8, 6, 0); S(0, 12, 6, 0);
  S(ST_CLAY_O, 9, 5, 0); S(ST_SS_CH, 10, 5, 0); S(ST_CLAY_O, 11, 5, 0);
  Fb(8, -14, 8, 12, -11, 12, ST_SS_SM, ST_SS_SM);
  Fb(8, -10, 8, 12, -10, 12, ST_SS_CH, ST_SS_CH);
  Fb(8, -9, 8, 12, -9, 12, ST_SS_SM, ST_SS_SM);
  Fb(8, -8, 8, 12, -1, 12, ST_SS, ST_SS);
  Fb(9, -11, 9, 11, -1, 11, 0, 0);
  S(ST_PLATE, 10, -11, 10);
  Fb(9, -13, 9, 11, -13, 11, ST_TNT, 0);
  S(0, 8, -11, 10); S(0, 8, -10, 10);
  S(ST_SS_CH, 7, -10, 10); S(ST_SS_SM, 7, -11, 10);
  S(0, 12, -11, 10); S(0, 12, -10, 10);
  S(ST_SS_CH, 13, -10, 10); S(ST_SS_SM, 13, -11, 10);
  S(0, 10, -11, 8); S(0, 10, -10, 8);
  S(ST_SS_CH, 10, -10, 7); S(ST_SS_SM, 10, -11, 7);
  S(0, 10, -11, 12); S(0, 10, -10, 12);
  S(ST_SS_CH, 10, -10, 13); S(ST_SS_SM, 10, -11, 13);
  // Chest loop in Plane.HORIZONTAL (N,E,S,W) order; flags by horizontal index.
  const order = [F.NORTH, F.EAST, F.SOUTH, F.WEST];
  const offs = { [F.NORTH]: [0, -1], [F.EAST]: [1, 0], [F.SOUTH]: [0, 1], [F.WEST]: [-1, 0] };
  for (const f of order) {
    const hi = horizIndex(f);
    const [dx, dz] = offs[f];
    c.chestAt(w, sbb, rand, rec, c.flags, hi, 10 + dx * 2, -11, 10 + dz * 2);
  }
}

// Jungle pyramid (size 12,10,15; ground-adapted).
export function scatJunglePlace(c, w, sbb, rand, rec) {
  const Fr = (x0, y0, z0, x1, y1, z1) => c.fillStones(w, sbb, rand, x0, y0, z0, x1, y1, z1);
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const Fa = (x0, y0, z0, x1, y1, z1) => c.fillAir(w, sbb, x0, y0, z0, x1, y1, z1);
  const S = (s, x, y, z) => c.setS(w, sbb, x, y, z, s);
  const i = ST_STONE_ST | metaOffset(67, 3, c.face);
  const j = ST_STONE_ST | metaOffset(67, 2, c.face);
  const k = ST_STONE_ST | metaOffset(67, 0, c.face);
  const l = ST_STONE_ST | metaOffset(67, 1, c.face);
  Fr(0, -4, 0, 11, 0, 14);
  Fr(2, 1, 2, 9, 2, 2); Fr(2, 1, 12, 9, 2, 12);
  Fr(2, 1, 3, 2, 2, 11); Fr(9, 1, 3, 9, 2, 11);
  Fr(1, 3, 1, 10, 6, 1); Fr(1, 3, 13, 10, 6, 13);
  Fr(1, 3, 2, 1, 6, 12); Fr(10, 3, 2, 10, 6, 12);
  Fr(2, 3, 2, 9, 3, 12); Fr(2, 6, 2, 9, 6, 12);
  Fr(3, 7, 3, 8, 7, 11); Fr(4, 8, 4, 7, 8, 10);
  Fa(3, 1, 3, 8, 2, 11); Fa(4, 3, 6, 7, 3, 9);
  Fa(2, 4, 2, 9, 5, 12); Fa(4, 6, 5, 7, 6, 9);
  Fa(5, 7, 6, 6, 7, 8); Fa(5, 1, 2, 6, 2, 2);
  Fa(5, 2, 12, 6, 2, 12); Fa(5, 5, 1, 6, 5, 1); Fa(5, 5, 13, 6, 5, 13);
  S(0, 1, 5, 5); S(0, 10, 5, 5); S(0, 1, 5, 9); S(0, 10, 5, 9);
  for (let i1 = 0; i1 <= 14; i1 += 14) {
    Fr(2, 4, i1, 2, 5, i1); Fr(4, 4, i1, 4, 5, i1);
    Fr(7, 4, i1, 7, 5, i1); Fr(9, 4, i1, 9, 5, i1);
  }
  Fr(5, 6, 0, 6, 6, 0);
  for (let k1 = 0; k1 <= 11; k1 += 11) {
    for (let j1 = 2; j1 <= 12; j1 += 2) Fr(k1, 4, j1, k1, 5, j1);
    Fr(k1, 6, 5, k1, 6, 5); Fr(k1, 6, 9, k1, 6, 9);
  }
  Fr(2, 7, 2, 2, 9, 2); Fr(9, 7, 2, 9, 9, 2);
  Fr(2, 7, 12, 2, 9, 12); Fr(9, 7, 12, 9, 9, 12);
  Fr(4, 9, 4, 4, 9, 4); Fr(7, 9, 4, 7, 9, 4);
  Fr(4, 9, 10, 4, 9, 10); Fr(7, 9, 10, 7, 9, 10);
  Fr(5, 9, 7, 6, 9, 7);
  S(i, 5, 9, 6); S(i, 6, 9, 6); S(j, 5, 9, 8); S(j, 6, 9, 8);
  S(i, 4, 0, 0); S(i, 5, 0, 0); S(i, 6, 0, 0); S(i, 7, 0, 0);
  S(i, 4, 1, 8); S(i, 4, 2, 9); S(i, 4, 3, 10);
  S(i, 7, 1, 8); S(i, 7, 2, 9); S(i, 7, 3, 10);
  Fr(4, 1, 9, 4, 1, 9); Fr(7, 1, 9, 7, 1, 9);
  Fr(4, 1, 10, 7, 2, 10); Fr(5, 4, 5, 6, 4, 5);
  S(k, 4, 4, 5); S(l, 7, 4, 5);
  for (let l1 = 0; l1 < 4; ++l1) {
    S(j, 5, -l1, 6 + l1); S(j, 6, -l1, 6 + l1);
    Fa(5, -l1, 7 + l1, 6, -l1, 9 + l1);
  }
  Fa(1, -3, 12, 10, -1, 13); Fa(1, -3, 1, 3, -1, 13); Fa(1, -3, 1, 9, -1, 5);
  for (let i2 = 1; i2 <= 13; i2 += 2) Fr(1, -3, i2, 1, -2, i2);
  for (let j2 = 2; j2 <= 12; j2 += 2) Fr(1, -1, j2, 3, -1, j2);
  Fr(2, -2, 1, 5, -2, 1); Fr(7, -2, 1, 9, -2, 1);
  Fr(6, -3, 1, 6, -3, 1); Fr(6, -1, 1, 6, -1, 1);
  S(ST_HOOK | (metaOffset(131, 3, c.face) | 4), 1, -3, 8);
  S(ST_HOOK | (metaOffset(131, 1, c.face) | 4), 4, -3, 8);
  S((132 << 4) | 1, 2, -3, 8); S((132 << 4) | 1, 3, -3, 8);
  S(ST_WIRE, 5, -3, 7); S(ST_WIRE, 5, -3, 6); S(ST_WIRE, 5, -3, 5);
  S(ST_WIRE, 5, -3, 4); S(ST_WIRE, 5, -3, 3); S(ST_WIRE, 5, -3, 2);
  S(ST_WIRE, 5, -3, 1); S(ST_WIRE, 4, -3, 1);
  S(ST_MOSSY, 3, -3, 1);
  c.dispAt(w, sbb, rand, rec, c.flags, 't1', 3, -2, 1, F.NORTH, 2);
  S(ST_VINE, 3, -2, 2);
  S(ST_HOOK | (metaOffset(131, 2, c.face) | 4), 7, -3, 1);
  S(ST_HOOK | (metaOffset(131, 0, c.face) | 4), 7, -3, 5);
  S((132 << 4) | 1, 7, -3, 2); S((132 << 4) | 1, 7, -3, 3); S((132 << 4) | 1, 7, -3, 4);
  S(ST_WIRE, 8, -3, 6); S(ST_WIRE, 9, -3, 6); S(ST_WIRE, 9, -3, 5);
  S(ST_MOSSY, 9, -3, 4); S(ST_WIRE, 9, -2, 4);
  c.dispAt(w, sbb, rand, rec, c.flags, 't2', 9, -2, 3, F.WEST, 2);
  S(ST_VINE, 8, -1, 3); S(ST_VINE, 8, -2, 3);
  c.chestAt(w, sbb, rand, rec, c.flags, 'm', 8, -3, 3);
  S(ST_MOSSY, 9, -3, 2); S(ST_MOSSY, 8, -3, 1);
  S(ST_MOSSY, 4, -3, 5); S(ST_MOSSY, 5, -2, 5); S(ST_MOSSY, 5, -1, 5);
  S(ST_MOSSY, 6, -3, 5); S(ST_MOSSY, 7, -2, 5); S(ST_MOSSY, 7, -1, 5);
  S(ST_MOSSY, 8, -3, 5);
  Fr(9, -1, 1, 9, -1, 5);
  Fa(8, -3, 8, 10, -1, 10);
  S(ST_SBRICK_CH, 8, -2, 11); S(ST_SBRICK_CH, 9, -2, 11); S(ST_SBRICK_CH, 10, -2, 11);
  const lm = 69 << 4 | leverMetaForFacing((() => { const r = metaOffset(69, F.NORTH, c.face); return r; })());
  S(lm, 8, -2, 12); S(lm, 9, -2, 12); S(lm, 10, -2, 12);
  Fr(8, -3, 8, 8, -3, 10); Fr(10, -3, 8, 10, -3, 10);
  S(ST_MOSSY, 10, -2, 9);
  S(ST_WIRE, 8, -2, 9); S(ST_WIRE, 8, -2, 10); S(ST_WIRE, 10, -1, 9);
  S(ST_STICKY | F.UP, 9, -2, 8);
  S(ST_STICKY | metaOffset(29, F.WEST, c.face), 10, -2, 8);
  S(ST_STICKY | metaOffset(29, F.WEST, c.face), 10, -1, 8);
  S((93 << 4) | metaOffset(93, 2, c.face), 10, -2, 10);
  c.chestAt(w, sbb, rand, rec, c.flags, 'h', 9, -3, 10);
}

// Witch hut (size 7,7,9; ground-adapted; witch entity via rec.spawns).
function scatSwampPlace(c, w, sbb, rand, rec) {
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.setS(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 5, 1, 7, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(1, 4, 2, 5, 4, 7, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(2, 1, 0, 4, 1, 0, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(2, 2, 2, 3, 3, 2, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(1, 2, 3, 1, 3, 6, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(5, 2, 3, 5, 3, 6, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(2, 2, 7, 4, 3, 7, ST_PLANKS_SP, ST_PLANKS_SP);
  Fb(1, 0, 2, 1, 3, 2, ST_LOG, ST_LOG);
  Fb(5, 0, 2, 5, 3, 2, ST_LOG, ST_LOG);
  Fb(1, 0, 7, 1, 3, 7, ST_LOG, ST_LOG);
  Fb(5, 0, 7, 5, 3, 7, ST_LOG, ST_LOG);
  S(85 << 4, 2, 3, 2); S(85 << 4, 3, 3, 7);
  S(0, 1, 3, 4); S(0, 5, 3, 4); S(0, 5, 3, 5);
  S(ST_POT, 1, 3, 5);
  S(ST_CRAFT, 3, 2, 6); S(ST_CAULDRON, 4, 2, 6);
  S(85 << 4, 1, 2, 1); S(85 << 4, 5, 2, 1);
  const i = ST_SPRUCE_ST | metaOffset(134, 3, c.face);
  const j = ST_SPRUCE_ST | metaOffset(134, 1, c.face);
  const k = ST_SPRUCE_ST | metaOffset(134, 0, c.face);
  const l = ST_SPRUCE_ST | metaOffset(134, 2, c.face);
  Fb(0, 4, 1, 6, 4, 1, i, i);
  Fb(0, 4, 2, 0, 4, 7, k, k);
  Fb(6, 4, 2, 6, 4, 7, j, j);
  Fb(0, 4, 8, 6, 4, 8, l, l);
  for (let i1 = 2; i1 <= 7; i1 += 5) for (let j1 = 1; j1 <= 5; j1 += 4) c.repDown(w, ST_LOG, j1, -1, i1);
  if (!c.flags.witch) {
    const p = { x: c.xO(2, 5), y: c.yO(2), z: c.zO(2, 5) };
    if (sbb.isVecInside(p)) {
      c.flags.witch = true;
      rec.spawns.push({ t: 'witch', x: p.x + 0.5, y: p.y, z: p.z + 0.5 });
    }
  }
}

// Record a placed structure start for the save (chunk NBT structures.starts).
// Vanilla keeps one start per type in the chunk it starts in; the worldgen
// merge keeps only the starts whose own chunk is the chunk being built.
function noteStart(rec, id, cx, cz, bb) {
  if (!rec) return;
  if (!rec.starts) rec.starts = [];
  rec.starts.push({
    id,
    cx: cx | 0,
    cz: cz | 0,
    bb: [bb.minX | 0, bb.minY | 0, bb.minZ | 0, bb.maxX | 0, bb.maxY | 0, bb.maxZ | 0],
  });
}

// Scattered start cache: facing + bbox + ground shift only (all pure
// functions of seed/candidate/base terrain — safe to persist). One-shot
// placed-flags are deliberately NOT cached: vanilla persists them in the
// session structure map, but our chunks re-gen on reboot/stream, so cached
// flags would delete chest blocks and loot on re-gen. Instead each populate
// call uses fresh flags (full deterministic re-roll) and worldgen dedups
// chest/tile/spawn entries by position (first origin wins).
const scatStartCache = new Map();
export function scatBuildStart(seedBig, r, l, i1, bio, tag) {
  const ck = String(seedBig) + ':scat:' + l + ',' + i1 + '|' + (tag || '');
  let st = scatStartCache.get(ck);
  if (!st) {
    const face = scatFace(r);
    const b = bio(l * 16 + 8, i1 * 16 + 8);
    const kind = (b === 21 || b === 22) ? 'jungle' : b === 6 ? 'swamp' : 'desert';
    const [sx, sy, sz] = kind === 'desert' ? [21, 15, 21] : kind === 'jungle' ? [12, 10, 15] : [7, 7, 9];
    const x = l * 16, y = 64, z = i1 * 16;
    const bb = (face === F.NORTH || face === F.SOUTH)
      ? new BBox(x, y, z, x + sx - 1, y + sy - 1, z + sz - 1)
      : new BBox(x, y, z, x + sz - 1, y + sy - 1, z + sx - 1);
    st = { ox: l, oz: i1, kind, face, bb, grounded: false, groundDy: 0 };
    if (scatStartCache.size > 256) scatStartCache.delete(scatStartCache.keys().next().value);
    scatStartCache.set(ck, st);
  }
  return st;
}

// Populate-phase scattered pass for origin (ox,oz): candidate walk mirrors
// mineBuildStart (walk-rand facing draws), starts intersecting the chunk box
// place with the POPULATE rand, sorted by origin.
export function structScattered(ox, oz, seedBig, rnd, get, set, rec, ctx) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const w = { get: (x, y, z) => get(x, y, z), set: (x, y, z, s) => set(x, y, z, s) };
  const chunkBox = new BBox(ox * 16 + 8, 1, oz * 16 + 8, ox * 16 + 23, 512, oz * 16 + 23);
  const starts = [];
  for (let l = ox - RANGE; l <= ox + RANGE; ++l) {
    for (let i1 = oz - RANGE; i1 <= oz + RANGE; ++i1) {
      const ck = String(seedBig) + ':scat:' + l + ',' + i1 + '|' + ctxTag(ctx);
      let st = scatStartCache.get(ck);
      if (st === undefined) {
        const r = new JavaRandom(seed64(
          ((BigInt(l) & M64B) * (j & M64B)) ^
          ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
        r.nextInt(); // recursiveGenerate burn
        if (canSpawnScattered(ctx, seedBig, l, i1)) {
          st = scatBuildStart(seedBig, r, l, i1, ctx.bio1, ctxTag(ctx));
        } else {
          st = null;
        }
        if (scatStartCache.size > 4096) scatStartCache.clear();
        scatStartCache.set(ck, st);
      }
      if (st && st.bb.intersectsWith(chunkBox)) starts.push(st);
    }
  }
  starts.sort((a, b) => a.ox - b.ox || a.oz - b.oz);
  for (const st of starts) {
    const c = new ScatComp('scat');
    c.face = st.face;
    c.bb = new BBox(st.bb.minX, st.bb.minY, st.bb.minZ, st.bb.maxX, st.bb.maxY, st.bb.maxZ);
    c.flags = {}; // fresh per populate call (see cache note above)
    if (st.kind === 'jungle' || st.kind === 'swamp') {
      if (st.grounded) {
        c.bb.offset(0, st.groundDy, 0);
      } else {
        const before = c.bb.minY;
        if (!c.ground(w)) continue;
        st.groundDy = c.bb.minY - before;
        st.grounded = true;
      }
    }
    if (st.kind === 'desert') scatDesertPlace(c, w, chunkBox, rnd, rec);
    else if (st.kind === 'jungle') scatJunglePlace(c, w, chunkBox, rnd, rec);
    else scatSwampPlace(c, w, chunkBox, rnd, rec);
    noteStart(rec, st.kind === 'desert' ? 'minecraft:desert_pyramid'
      : st.kind === 'jungle' ? 'minecraft:jungle_pyramid' : 'minecraft:swamp_hut',
      st.ox, st.oz, c.bb);
  }
}

// Desert wells (WorldGenDesertWells + BiomeGenDesert.decorate tail): 1/1000
// on the populate stream AFTER the flora post-hook; rand-free build.
export function structDesertWell(ox, oz, seedBig, rnd, get, set, biomeAt, rec) {
  const center = biomeAt(ox * 16 + 8, oz * 16 + 8);
  if (center !== 2 && center !== 17) return;
  if (rnd.nextInt(1000) !== 0) return;
  const bx = ox * 16 + rnd.nextInt(16) + 8, bz = oz * 16 + rnd.nextInt(16) + 8;
  let top = -1;
  for (let y = 255; y >= 0; --y) {
    const v = get(bx, y, bz);
    if (v > 0 && matOpacity(v >> 4) !== 0) { top = y; break; }
  }
  if (top < 0) return;
  let by = top + 2;
  while (by > 2 && get(bx, by, bz) <= 0) --by;
  if ((get(bx, by, bz) >> 4) !== 12 || (get(bx, by, bz) & 15) !== 0) return;
  for (let i = -2; i <= 2; ++i) for (let j = -2; j <= 2; ++j) {
    if (get(bx + i, by - 1, bz + j) <= 0 && get(bx + i, by - 2, bz + j) <= 0) return;
  }
  const S = (x, y, z, s) => set(x, y, z, s);
  for (let l = -1; l <= 0; ++l) for (let l1 = -2; l1 <= 2; ++l1) for (let k1 = -2; k1 <= 2; ++k1)
    S(bx + l1, by + l, bz + k1, ST_SS);
  S(bx, by, bz, ST_WATER);
  S(bx + 1, by, bz, ST_WATER); S(bx - 1, by, bz, ST_WATER);
  S(bx, by, bz + 1, ST_WATER); S(bx, by, bz - 1, ST_WATER);
  for (let i1 = -2; i1 <= 2; ++i1) for (let i2 = -2; i2 <= 2; ++i2) {
    if (i1 === -2 || i1 === 2 || i2 === -2 || i2 === 2) S(bx + i1, by + 1, bz + i2, ST_SS);
  }
  S(bx + 2, by + 1, bz, ST_SLAB_SAND); S(bx - 2, by + 1, bz, ST_SLAB_SAND);
  S(bx, by + 1, bz + 2, ST_SLAB_SAND); S(bx, by + 1, bz - 2, ST_SLAB_SAND);
  for (let j1 = -1; j1 <= 1; ++j1) for (let j2 = -1; j2 <= 1; ++j2)
    S(bx + j1, by + 4, bz + j2, (j1 === 0 && j2 === 0) ? ST_SS : ST_SLAB_SAND);
  for (let k1 = 1; k1 <= 3; ++k1) {
    S(bx - 1, by + k1, bz - 1, ST_SS); S(bx - 1, by + k1, bz + 1, ST_SS);
    S(bx + 1, by + k1, bz - 1, ST_SS); S(bx + 1, by + k1, bz + 1, ST_SS);
  }
  noteStart(rec, 'minecraft:desert_well', bx >> 4, bz >> 4,
    new BBox(bx - 2, by - 2, bz - 2, bx + 2, by + 4, bz + 2));
}

// ---------------------------------------------------------------------------
// S4: villages (StructureVillagePieces.java + MapGenVillage.java, verbatim).
// Vanilla order in populate: mineshaft, village(flag), stronghold,
// scattered, monument — village placement draws consume the populate rand
// between mineshaft and scattered (hashes from S2/S3 shift accordingly).
// The village flag (sizeable start whose origin IS this chunk intersecting
// the chunk box) suppresses both lake rolls in populateLakes (already
// plumbed via structPopulate's return). Villagers ride rec.spawns
// ({t:'villager', prof}); blacksmith loot rides rec.chests (NORTH facing,
// same owned simplification as S3 temples). Cached starts hold ONLY assembly
// state (bboxes, weights, groundK first-wins shift — pure functions of
// seed/candidate/base terrain, bit-identical on re-gen). One-shot placed-flags
// are deliberately NOT cached (same standing rule as S3): our chunks re-gen on
// reboot/stream (unloadChunk deletes them), so sticky flags would delete chest
// blocks and loot on re-gen. Each vilPlace call uses fresh flags (full
// deterministic re-roll); worldgen dedups chest/tile entries by position and
// the server dedups villagers/witches by proximity (first gen wins). rec.*
// are fresh per populate call.
// Owned deltas: isNormalCube for door hinges ~= opaque cube (exact for all
// real door neighbors: planks/cobble/air); provider average ground = 64
// (WorldProvider.getAverageGroundLevel); village-vs-village and
// structure-vs-structure cross-chunk reads see only the carved base +
// own-origin writes (session order unknowable, same standing rule as S2).
// ---------------------------------------------------------------------------
const getHorizontal = (h) => (h === 0 ? F.SOUTH : h === 1 ? F.WEST : h === 2 ? F.NORTH : F.EAST);
const rotYCCW = (f) => (f === F.NORTH ? F.WEST : f === F.WEST ? F.SOUTH : f === F.SOUTH ? F.EAST : f === F.EAST ? F.NORTH : f);
const torchMeta = (f) => (f === F.EAST ? 1 : f === F.WEST ? 2 : f === F.SOUTH ? 3 : f === F.NORTH ? 4 : 5);
// Village block states (id<<4|meta; furnace/chest defaults face NORTH).
const ST_FARM = 60 << 4, ST_WHEAT = 59 << 4, ST_CARROT = 141 << 4, ST_POTATO = 142 << 4;
const ST_FLOW_WATER = 8 << 4, ST_FLOW_LAVA = 10 << 4, ST_FURN = (61 << 4) | 2;
const ST_GRAVEL = 13 << 4, ST_PANE = 102 << 4, ST_BOOK = 47 << 4;
const ST_SLAB = 44 << 4, ST_DSLAB = 43 << 4, ST_WPLATE = 72 << 4;
const ST_CHESTN = (54 << 4) | 2, ST_BARS = 101 << 4, ST_WOOL = 35 << 4;
const ST_OAKST = 53 << 4, ST_LADDER = 65 << 4;
class VComp extends Comp {
  constructor(kind, start, type, bb, face, extra) {
    super(type);
    this.kind = kind; this.start = start; this.face = face; this.bb = bb;
    this.k = -1; this.extra = extra || null;
    this.flags = null; // per-vilPlace-call one-shot flags (set by structVillage)
  }
  // func_175847_a: desert villages remap wood/cobble/gravel/stairs.
  map(s) {
    if (!this.start || !this.start.inDesert) return s;
    const id = s >> 4, m = s & 15;
    if (id === 17 || id === 162) return 24 << 4;
    if (id === 4) return 24 << 4;
    if (id === 5) return (24 << 4) | 2;
    if (id === 53 || id === 67) return (128 << 4) | m;
    if (id === 13) return 24 << 4;
    return s;
  }
  vset(w, sbb, x, y, z, s) { this.setS(w, sbb, x, y, z, this.map(s)); }
  vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, eo) {
    this.fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, this.map(e), this.map(i), eo);
  }
  // clearCurrentPositionBlocksUpwards (air only stops; liquid stops too).
  clearUp(w, sbb, x, y, z) {
    const px = this.xO(x, z), pz = this.zO(x, z);
    let py = this.yO(y);
    if (!sbb.isVecInside({ x: px, y: py, z: pz })) return;
    while (py < 319 && w.get(px, py, pz) > 0) { w.set(px, py, pz, 0); ++py; }
  }
  // replaceAirAndLiquidDownwards (world-Y gate, mapped block).
  replaceDown(w, sbb, s, x, y, z) {
    const st = this.map(s);
    const px = this.xO(x, z), pz = this.zO(x, z);
    let py = this.yO(y);
    if (!sbb.isVecInside({ x: px, y: py, z: pz })) return;
    for (;;) {
      const v = w.get(px, py, pz);
      if (!((v <= 0 || matIsLiquid(v >> 4)) && py > 1)) break;
      w.set(px, py, pz, st); --py;
    }
  }
  // getBlockStateFromPos (air default outside the box).
  gstate(w, sbb, x, y, z) {
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (!sbb.isVecInside(p)) return 0;
    const v = w.get(p.x, p.y, p.z);
    return v > 0 ? v : 0;
  }
  // getAverageGroundLevel over (component bbox ∩ chunk box), max(top,64).
  // (max(top, providerAvg): default provider 64; flat passes its layer
  // thickness via ctx.avgGround — ChunkProviderFlat.func_181544_b(j).)
  groundK(w, sbb) {
    let sum = 0, n = 0;
    const avg = (this.start && this.start.ctx && this.start.ctx.avgGround) || 64;
    for (let x = this.bb.minX; x <= this.bb.maxX; ++x) for (let z = this.bb.minZ; z <= this.bb.maxZ; ++z) {
      if (!sbb.isVecInside({ x, y: 64, z })) continue;
      let top = -1;
      for (let y = 319; y >= -64; --y) {
        const v = w.get(x, y, z);
        if (v > 0) {
          const id = v >> 4;
          if (matIsLeaves(id)) continue;
          if (matBlocksMove(id) || matIsLiquid(id)) { top = y; break; }
        }
      }
      sum += Math.max(top, avg); ++n;
    }
    return n === 0 ? -1 : Math.trunc(sum / n);
  }
  // placeDoorCurrentPosition + ItemDoor.placeDoor (hinge via opaque cube).
  placeDoor(w, sbb, x, y, z) {
    const f2 = rotYCCW(getHorizontal(metaOffset(64, 1, this.face)));
    const px = this.xO(x, z), py = this.yO(y), pz = this.zO(x, z);
    if (!sbb.isVecInside({ x: px, y: py, z: pz })) return;
    const dx = f2 === F.EAST ? 1 : f2 === F.WEST ? -1 : 0;
    const dz = f2 === F.SOUTH ? 1 : f2 === F.NORTH ? -1 : 0;
    const solidAt = (sx, sy, sz) => {
      const v = w.get(sx, sy, sz);
      return v > 0 && matOpacity(v >> 4) !== 0;
    };
    const i = (solidAt(px - dz, py, pz + dx) ? 1 : 0) + (solidAt(px - dz, py + 1, pz + dx) ? 1 : 0);
    const j = (solidAt(px + dz, py, pz - dx) ? 1 : 0) + (solidAt(px + dz, py + 1, pz - dx) ? 1 : 0);
    const hingeRight = (w.get(px - dz, py, pz + dx) > 0 && (w.get(px - dz, py, pz + dx) >> 4) === 64) ||
      (w.get(px - dz, py + 1, pz + dx) > 0 && (w.get(px - dz, py + 1, pz + dx) >> 4) === 64)
      ? false : j > i;
    this.setS(w, sbb, x, y, z, (64 << 4) | horizIndex(f2));
    this.setS(w, sbb, x, y + 1, z, (64 << 4) | (8 | (hingeRight ? 1 : 0)));
  }
  // spawnVillagers (fresh-villager profession is 0; per-class overrides).
  // One-shot state lives on this.flags (fresh {} per vilPlace call, set by
  // structVillage — re-gen re-rolls deterministically, server dedups spawns).
  spawnVils(w, sbb, rec, x, y, z, n, prof) {
    const flags = this.flags;
    for (let i = flags.vils | 0; i < n; ++i) {
      const j = this.xO(x + i, z), k = this.yO(y), l = this.zO(x + i, z);
      if (!sbb.isVecInside({ x: j, y: k, z: l })) break;
      flags.vils = i + 1;
      rec.spawns.push({ t: 'villager', x: j + 0.5, y: k, z: l + 0.5, prof: prof(i) });
    }
  }
  // Blacksmith chest (generateChestContents: NORTH default, 3+nextInt(6)).
  smithChest(w, sbb, rand, rec, x, y, z) {
    const flags = this.flags;
    if (flags.chest) return;
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (!sbb.isVecInside(p)) return;
    if ((w.get(p.x, p.y, p.z) >> 4) === 54) return;
    flags.chest = true;
    w.set(p.x, p.y, p.z, ST_CHESTN);
    rec.chests.push([p.x, p.y, p.z, genChestLoot(rand, VILLAGE_SMITH, 3 + rand.nextInt(6), null)]);
  }
}
// Weighted piece list (getStructureVillageWeightedPieceList, terrainType 0).
function vilWeights(rand) {
  const ri = (a, b) => a + rand.nextInt(b - a + 1);
  const list = [
    { cls: 'garden', w: 4, spawned: 0, limit: ri(2, 4) },
    { cls: 'church', w: 20, spawned: 0, limit: ri(0, 1) },
    { cls: 'house1', w: 20, spawned: 0, limit: ri(0, 2) },
    { cls: 'hut', w: 3, spawned: 0, limit: ri(2, 5) },
    { cls: 'hall', w: 15, spawned: 0, limit: ri(0, 2) },
    { cls: 'field1', w: 3, spawned: 0, limit: ri(1, 4) },
    { cls: 'field2', w: 3, spawned: 0, limit: ri(2, 4) },
    { cls: 'house2', w: 15, spawned: 0, limit: ri(0, 1) },
    { cls: 'house3', w: 8, spawned: 0, limit: ri(0, 3) },
  ];
  return list.filter((e) => e.limit !== 0);
}
// Piece factories (func_1758xx_a): bbox + ctor draws with the START rand.
// Sizes: garden 5,6,5 / church 5,12,9 / house1 9,9,6 / hut 4,6,5 /
// hall 9,7,11 / field1 13,4,9 / field2 7,4,9 / house2 10,6,7 / house3 9,7,12.
function vilCreate(start, cls, list, rand, x, y, z, face, depth) {
  const box = (sx, sy, sz) => BBox.componentToAdd(x, y, z, 0, 0, 0, sx, sy, sz, face);
  const free = (bb) => bb && bb.minY > 10 && !findIntersecting(list, bb);
  let bb = null;
  switch (cls) {
    case 'garden': bb = box(5, 6, 5); if (!bb || findIntersecting(list, bb)) return null;
      return new VComp('garden', start, depth, bb, face, { roof: rand.nextBoolean() });
    case 'church': bb = box(5, 12, 9); if (!free(bb)) return null; return new VComp('church', start, depth, bb, face);
    case 'house1': bb = box(9, 9, 6); if (!free(bb)) return null; return new VComp('house1', start, depth, bb, face);
    case 'hut': bb = box(4, 6, 5); if (!free(bb)) return null;
      return new VComp('hut', start, depth, bb, face, { tall: rand.nextBoolean(), table: rand.nextInt(3) });
    case 'hall': bb = box(9, 7, 11); if (!free(bb)) return null; return new VComp('hall', start, depth, bb, face);
    case 'field1': bb = box(13, 4, 9); if (!free(bb)) return null; {
      const pick = () => { const r = rand.nextInt(5); return r === 0 ? ST_CARROT : r === 1 ? ST_POTATO : ST_WHEAT; };
      return new VComp('field1', start, depth, bb, face, { crops: [pick(), pick(), pick(), pick()] });
    }
    case 'field2': bb = box(7, 4, 9); if (!free(bb)) return null; {
      const pick = () => { const r = rand.nextInt(5); return r === 0 ? ST_CARROT : r === 1 ? ST_POTATO : ST_WHEAT; };
      return new VComp('field2', start, depth, bb, face, { crops: [pick(), pick()] });
    }
    case 'house2': bb = box(10, 6, 7); if (!free(bb)) return null; return new VComp('house2', start, depth, bb, face);
    case 'house3': bb = box(9, 7, 12); if (!free(bb)) return null; return new VComp('house3', start, depth, bb, face);
  }
  return null;
}
// func_176067_c: weighted pick (<=5 tries) else torch fallback.
function vilPick(start, list, rand, x, y, z, face, depth) {
  let tot = 0, any = false;
  for (const wt of start.weights) {
    if (wt.spawned < wt.limit) any = true;
    tot += wt.w;
  }
  if (any && tot > 0) {
    for (let j = 0; j < 5; ++j) {
      let kk = rand.nextInt(tot);
      for (const wt of start.weights) {
        kk -= wt.w;
        if (kk < 0) {
          if (!(wt.spawned < wt.limit) || (wt === start.lastWt && start.weights.length > 1)) break;
          const c = vilCreate(start, wt.cls, list, rand, x, y, z, face, depth);
          if (c !== null) {
            ++wt.spawned; start.lastWt = wt;
            if (!(wt.spawned < wt.limit)) start.weights.splice(start.weights.indexOf(wt), 1);
            return c;
          }
        }
      }
    }
  }
  const bb = BBox.componentToAdd(x, y, z, 0, 0, 0, 3, 4, 2, face);
  if (bb && !findIntersecting(list, bb)) return new VComp('torch', start, depth, bb, face);
  return null;
}
// func_176066_d: house branch (depth>50 + 112 leash + biome viability).
function vilD(start, list, rand, x, y, z, face, depth) {
  if (depth > 50) return null;
  if (Math.abs(x - start.bb.minX) > 112 || Math.abs(z - start.bb.minZ) > 112) return null;
  const c = vilPick(start, list, rand, x, y, z, face, depth + 1);
  if (c === null) return null;
  const cx = Math.trunc((c.bb.minX + c.bb.maxX) / 2), cz = Math.trunc((c.bb.minZ + c.bb.maxZ) / 2);
  const sz = Math.max(c.bb.maxX - c.bb.minX, c.bb.maxZ - c.bb.minZ);
  // getWorldChunkManager().areBiomesViable over the 1:4 layer.
  const vctx = { bio1: start.ctx.bio1, bio4: start.ctx.bio4 };
  if (!areBiomesViable(vctx, cx, cz, Math.trunc(sz / 2) + 4, VILLAGE_BIOMES)) return null;
  list.push(c); start.list2.push(c);
  return c;
}
// func_176069_e: road branch (depth>3 + leash + minY>10 + viability).
function vilE(start, list, rand, x, y, z, face, depth) {
  if (depth > 3 + start.terrainType) return null;
  if (Math.abs(x - start.bb.minX) > 112 || Math.abs(z - start.bb.minZ) > 112) return null;
  const len = 7 * (3 + rand.nextInt(3));
  let bb = null;
  for (let i = len; i >= 7; i -= 7) {
    const b = BBox.componentToAdd(x, y, z, 0, 0, 0, 3, 3, i, face);
    if (!findIntersecting(list, b)) { bb = b; break; }
  }
  if (bb === null || !(bb.minY > 10)) return null;
  const c = new VComp('path', start, depth, bb, face);
  const cx = Math.trunc((bb.minX + bb.maxX) / 2), cz = Math.trunc((bb.minZ + bb.maxZ) / 2);
  const sz = Math.max(bb.maxX - bb.minX, bb.maxZ - bb.minZ);
  const vctx = { bio1: start.ctx.bio1, bio4: start.ctx.bio4 };
  if (!areBiomesViable(vctx, cx, cz, Math.trunc(sz / 2) + 4, VILLAGE_BIOMES)) return null;
  list.push(c); start.list1.push(c);
  return c;
}
// Village Start assembly (MapGenVillage.Start ctor + build queue).
function vilStart(seedBig, r, l, i1, ctx) {
  const weights = vilWeights(r);
  const sx = (l << 4) + 2, sz = (i1 << 4) + 2;
  const start = {
    kind: 'start', ox: l, oz: i1, weights, lastWt: null, list1: [], list2: [],
    bb: null, inDesert: false, terrainType: 0, sizeable: false, ctx,
  };
  const b = ctx.bio1(sx, sz);
  start.inDesert = (b === 2 || b === 17);
  const HORD = [F.NORTH, F.EAST, F.SOUTH, F.WEST];
  const face = HORD[r.nextInt(4)];
  const well = new VComp('well', start, 0, new BBox(sx, 64, sz, sx + 5, 78, sz + 5), face);
  start.bb = well.bb; // Start IS-A Well: the 112-leash reads the well box until updateBoundingBox
  const comps = [well];
  vilWellBuild(well, comps, r);
  while (start.list1.length > 0 || start.list2.length > 0) {
    let c;
    if (start.list1.length === 0) {
      c = start.list2.splice(r.nextInt(start.list2.length), 1)[0];
    } else {
      c = start.list1.splice(r.nextInt(start.list1.length), 1)[0];
    }
    vilBuild(c, comps, r);
  }
  const bb = BBox.getNew();
  for (const c of comps) bb.expandTo(c.bb);
  start.bb = bb; start.comps = comps;
  let n = 0;
  for (const c of comps) if (c.kind !== 'path') ++n;
  start.sizeable = n > 2;
  return start;
}
const vilStartCache = new Map();
// Debug/verification entry: assemble (or fetch cached) the start for a
// candidate origin with the exact MapGenBase-seeded rand.
export function vilAssemble(seedBig, l, i1, ctx) {
  const ck = String(seedBig) + ':vil:' + l + ',' + i1 + '|' + ctxTag(ctx);
  let st = vilStartCache.get(ck);
  if (st === undefined) {
    const { j, k } = baseJK(seedBig);
    const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
    const r = new JavaRandom(seed64(
      ((BigInt(l) & M64B) * (j & M64B)) ^
      ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
    r.nextInt();
    st = canSpawnVillage(ctx, seedBig, l, i1) ? vilStart(seedBig, r, l, i1, ctx) : null;
    if (vilStartCache.size > 4096) vilStartCache.clear();
    vilStartCache.set(ck, st);
  }
  return st;
}
// getNextComponentNN/PP (Village.getNextComponentNN/PP: WEST+NORTH / EAST+SOUTH).
function vilNN(c, start, list, rand, ox, oy) {
  const f = c.face, bb = c.bb, t = c.type;
  if (f === F.NORTH || f === F.SOUTH)
    return vilD(start, list, rand, bb.minX - 1, bb.minY + ox, bb.minZ + oy, F.WEST, t);
  return vilD(start, list, rand, bb.minX + oy, bb.minY + ox, bb.minZ - 1, F.NORTH, t);
}
function vilPP(c, start, list, rand, ox, oy) {
  const f = c.face, bb = c.bb, t = c.type;
  if (f === F.NORTH || f === F.SOUTH)
    return vilD(start, list, rand, bb.maxX + 1, bb.minY + ox, bb.minZ + oy, F.EAST, t);
  return vilD(start, list, rand, bb.minX + oy, bb.minY + ox, bb.maxZ + 1, F.SOUTH, t);
}
// Well.buildComponent: 4 roads (depth = well type 0).
function vilWellBuild(c, list, rand) {
  const st = c.start, bb = c.bb, t = c.type;
  vilE(st, list, rand, bb.minX - 1, bb.maxY - 4, bb.minZ + 1, F.WEST, t);
  vilE(st, list, rand, bb.maxX + 1, bb.maxY - 4, bb.minZ + 1, F.EAST, t);
  vilE(st, list, rand, bb.minX + 1, bb.maxY - 4, bb.minZ - 1, F.NORTH, t);
  vilE(st, list, rand, bb.minX + 1, bb.maxY - 4, bb.minZ + 1, F.SOUTH, t);
}
// Path.buildComponent: sprout houses along both sides + 2 arterial forks.
function vilPathBuild(c, list, rand) {
  const st = c.start, bb = c.bb;
  const length = Math.max(bb.maxX - bb.minX + 1, bb.maxZ - bb.minZ + 1);
  let flag = false;
  for (let i = rand.nextInt(5); i < length - 8; i += 2 + rand.nextInt(5)) {
    const cc = vilNN(c, st, list, rand, 0, i);
    if (cc !== null) { i += Math.max(cc.bb.maxX - cc.bb.minX + 1, cc.bb.maxZ - cc.bb.minZ + 1); flag = true; }
  }
  for (let j = rand.nextInt(5); j < length - 8; j += 2 + rand.nextInt(5)) {
    const cc = vilPP(c, st, list, rand, 0, j);
    if (cc !== null) { j += Math.max(cc.bb.maxX - cc.bb.minX + 1, cc.bb.maxZ - cc.bb.minZ + 1); flag = true; }
  }
  if (flag && rand.nextInt(3) > 0 && c.face !== null) {
    if (c.face === F.NORTH) vilE(st, list, rand, bb.minX - 1, bb.minY, bb.minZ, F.WEST, c.type);
    else if (c.face === F.SOUTH) vilE(st, list, rand, bb.minX - 1, bb.minY, bb.maxZ - 2, F.WEST, c.type);
    else if (c.face === F.WEST) vilE(st, list, rand, bb.minX, bb.minY, bb.minZ - 1, F.NORTH, c.type);
    else vilE(st, list, rand, bb.maxX - 2, bb.minY, bb.minZ - 1, F.NORTH, c.type);
  }
  if (flag && rand.nextInt(3) > 0 && c.face !== null) {
    if (c.face === F.NORTH) vilE(st, list, rand, bb.maxX + 1, bb.minY, bb.minZ, F.EAST, c.type);
    else if (c.face === F.SOUTH) vilE(st, list, rand, bb.maxX + 1, bb.minY, bb.maxZ - 2, F.EAST, c.type);
    else if (c.face === F.WEST) vilE(st, list, rand, bb.minX, bb.minY, bb.maxZ + 1, F.SOUTH, c.type);
    else vilE(st, list, rand, bb.maxX - 2, bb.minY, bb.maxZ + 1, F.SOUTH, c.type);
  }
}
// Queue buildComponent dispatch (Well/Path build; houses are leaves).
function vilBuild(c, list, rand) {
  if (c.kind === 'well') vilWellBuild(c, list, rand);
  else if (c.kind === 'path') vilPathBuild(c, list, rand);
}
// Ground-shift helper (field_143015_k + offset once, first placement wins).
function vilGround(c, w, sbb, H) {
  if (c.k < 0) {
    c.k = c.groundK(w, sbb);
    if (c.k < 0) return false;
    c.bb.offset(0, c.k - c.bb.maxY + H - 1, 0);
  }
  return true;
}
const vilOpp = (f) => (f === F.NORTH ? F.SOUTH : f === F.SOUTH ? F.NORTH : f === F.EAST ? F.WEST : F.EAST);
const vilRotY = (f) => (f === F.NORTH ? F.EAST : f === F.EAST ? F.SOUTH : f === F.SOUTH ? F.WEST : F.NORTH);
function vilPlaceTorch(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 4)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(0, 0, 0, 2, 3, 1, 0, 0);
  S(ST_FENCE, 1, 0, 0); S(ST_FENCE, 1, 1, 0); S(ST_FENCE, 1, 2, 0);
  S(ST_WOOL, 1, 3, 0);
  const fl = (c.face === F.EAST || c.face === F.NORTH);
  S((50 << 4) | torchMeta(vilRotY(c.face)), fl ? 2 : 0, 3, 0);
  S((50 << 4) | torchMeta(c.face), 1, 3, 1);
  S((50 << 4) | torchMeta(rotYCCW(c.face)), fl ? 0 : 2, 3, 0);
  S((50 << 4) | torchMeta(vilOpp(c.face)), 1, 3, -1);
}
function vilPlacePath(c, w, sbb, rand, rec) {
  const top = c.map(ST_GRAVEL), below = c.map(ST_COBBLE);
  for (let x = c.bb.minX; x <= c.bb.maxX; ++x) for (let z = c.bb.minZ; z <= c.bb.maxZ; ++z) {
    if (!sbb.isVecInside({ x, y: 64, z })) continue;
    let ty = -1;
    for (let y = 319; y >= -64; --y) {
      const v = w.get(x, y, z);
      if (v > 0) {
        const id = v >> 4;
        if (matIsLeaves(id)) continue;
        if (matBlocksMove(id) || matIsLiquid(id)) { ty = y - 1; break; }
      }
    }
    if (ty < 0) continue;
    w.set(x, ty, z, top);
    w.set(x, ty - 1, z, below);
  }
}
function vilPlaceWell(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 3)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 0, 1, 4, 12, 4, ST_COBBLE, ST_FLOW_WATER);
  S(0, 2, 12, 2); S(0, 3, 12, 2); S(0, 2, 12, 3); S(0, 3, 12, 3);
  S(ST_FENCE, 1, 13, 1); S(ST_FENCE, 1, 14, 1);
  S(ST_FENCE, 4, 13, 1); S(ST_FENCE, 4, 14, 1);
  S(ST_FENCE, 1, 13, 4); S(ST_FENCE, 1, 14, 4);
  S(ST_FENCE, 4, 13, 4); S(ST_FENCE, 4, 14, 4);
  Fb(1, 15, 1, 4, 15, 4, ST_COBBLE, ST_COBBLE);
  for (let i = 0; i <= 5; ++i) for (let j = 0; j <= 5; ++j) {
    if (j === 0 || j === 5 || i === 0 || i === 5) {
      S(ST_GRAVEL, j, 11, i);
      c.clearUp(w, sbb, j, 12, i);
    }
  }
}
function vilPlaceChurch(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 12)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 3, 3, 7, 0, 0); Fb(1, 5, 1, 3, 9, 3, 0, 0);
  Fb(1, 0, 0, 3, 0, 8, ST_COBBLE, ST_COBBLE);
  Fb(1, 1, 0, 3, 10, 0, ST_COBBLE, ST_COBBLE);
  Fb(0, 1, 1, 0, 10, 3, ST_COBBLE, ST_COBBLE);
  Fb(4, 1, 1, 4, 10, 3, ST_COBBLE, ST_COBBLE);
  Fb(0, 0, 4, 0, 4, 7, ST_COBBLE, ST_COBBLE);
  Fb(4, 0, 4, 4, 4, 7, ST_COBBLE, ST_COBBLE);
  Fb(1, 1, 8, 3, 4, 8, ST_COBBLE, ST_COBBLE);
  Fb(1, 5, 4, 3, 10, 4, ST_COBBLE, ST_COBBLE);
  Fb(1, 5, 5, 3, 5, 7, ST_COBBLE, ST_COBBLE);
  Fb(0, 9, 0, 4, 9, 4, ST_COBBLE, ST_COBBLE);
  Fb(0, 4, 0, 4, 4, 4, ST_COBBLE, ST_COBBLE);
  S(ST_COBBLE, 0, 11, 2); S(ST_COBBLE, 4, 11, 2); S(ST_COBBLE, 2, 11, 0); S(ST_COBBLE, 2, 11, 4);
  S(ST_COBBLE, 1, 1, 6); S(ST_COBBLE, 1, 1, 7); S(ST_COBBLE, 2, 1, 7);
  S(ST_COBBLE, 3, 1, 6); S(ST_COBBLE, 3, 1, 7);
  S(ST_STONE_ST | metaOffset(67, 3, c.face), 1, 1, 5);
  S(ST_STONE_ST | metaOffset(67, 3, c.face), 2, 1, 6);
  S(ST_STONE_ST | metaOffset(67, 3, c.face), 3, 1, 5);
  S(ST_STONE_ST | metaOffset(67, 1, c.face), 1, 2, 7);
  S(ST_STONE_ST | metaOffset(67, 0, c.face), 3, 2, 7);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 0, 3, 2); S(ST_PANE, 4, 2, 2); S(ST_PANE, 4, 3, 2);
  S(ST_PANE, 0, 6, 2); S(ST_PANE, 0, 7, 2); S(ST_PANE, 4, 6, 2); S(ST_PANE, 4, 7, 2);
  S(ST_PANE, 2, 6, 0); S(ST_PANE, 2, 7, 0); S(ST_PANE, 2, 6, 4); S(ST_PANE, 2, 7, 4);
  S(ST_PANE, 0, 3, 6); S(ST_PANE, 4, 3, 6); S(ST_PANE, 2, 3, 8);
  S((50 << 4) | torchMeta(vilOpp(c.face)), 2, 4, 7);
  S((50 << 4) | torchMeta(vilRotY(c.face)), 1, 4, 6);
  S((50 << 4) | torchMeta(rotYCCW(c.face)), 3, 4, 6);
  S((50 << 4) | torchMeta(c.face), 2, 4, 5);
  for (let j = 1; j <= 9; ++j) S(ST_LADDER | metaOffset(65, 4, c.face), 3, j, 3);
  S(0, 2, 1, 0); S(0, 2, 2, 0);
  c.placeDoor(w, sbb, 2, 1, 0);
  if (c.gstate(w, sbb, 2, 0, -1) === 0 && c.gstate(w, sbb, 2, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 2, 0, -1);
  for (let l = 0; l < 9; ++l) for (let k = 0; k < 5; ++k) {
    c.clearUp(w, sbb, k, 12, l);
    c.replaceDown(w, sbb, ST_COBBLE, k, -1, l);
  }
  c.spawnVils(w, sbb, rec, 2, 1, 2, 1, () => 2);
}
function vilPlaceField1(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 4)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(0, 1, 0, 12, 4, 8, 0, 0);
  Fb(1, 0, 1, 2, 0, 7, ST_FARM, ST_FARM);
  Fb(4, 0, 1, 5, 0, 7, ST_FARM, ST_FARM);
  Fb(7, 0, 1, 8, 0, 7, ST_FARM, ST_FARM);
  Fb(10, 0, 1, 11, 0, 7, ST_FARM, ST_FARM);
  Fb(0, 0, 0, 0, 0, 8, ST_LOG, ST_LOG);
  Fb(6, 0, 0, 6, 0, 8, ST_LOG, ST_LOG);
  Fb(12, 0, 0, 12, 0, 8, ST_LOG, ST_LOG);
  Fb(1, 0, 0, 11, 0, 0, ST_LOG, ST_LOG);
  Fb(1, 0, 8, 11, 0, 8, ST_LOG, ST_LOG);
  Fb(3, 0, 1, 3, 0, 7, ST_FLOW_WATER, ST_FLOW_WATER);
  Fb(9, 0, 1, 9, 0, 7, ST_FLOW_WATER, ST_FLOW_WATER);
  const cr = c.extra.crops;
  for (let i = 1; i <= 7; ++i) {
    S(cr[0] | (2 + rand.nextInt(6)), 1, 1, i); S(cr[0] | (2 + rand.nextInt(6)), 2, 1, i);
    S(cr[1] | (2 + rand.nextInt(6)), 4, 1, i); S(cr[1] | (2 + rand.nextInt(6)), 5, 1, i);
    S(cr[2] | (2 + rand.nextInt(6)), 7, 1, i); S(cr[2] | (2 + rand.nextInt(6)), 8, 1, i);
    S(cr[3] | (2 + rand.nextInt(6)), 10, 1, i); S(cr[3] | (2 + rand.nextInt(6)), 11, 1, i);
  }
  for (let k = 0; k < 9; ++k) for (let j = 0; j < 13; ++j) {
    c.clearUp(w, sbb, j, 4, k);
    c.replaceDown(w, sbb, ST_DIRT, j, -1, k);
  }
}
function vilPlaceField2(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 4)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(0, 1, 0, 6, 4, 8, 0, 0);
  Fb(1, 0, 1, 2, 0, 7, ST_FARM, ST_FARM);
  Fb(4, 0, 1, 5, 0, 7, ST_FARM, ST_FARM);
  Fb(0, 0, 0, 0, 0, 8, ST_LOG, ST_LOG);
  Fb(6, 0, 0, 6, 0, 8, ST_LOG, ST_LOG);
  Fb(1, 0, 0, 5, 0, 0, ST_LOG, ST_LOG);
  Fb(1, 0, 8, 5, 0, 8, ST_LOG, ST_LOG);
  Fb(3, 0, 1, 3, 0, 7, ST_FLOW_WATER, ST_FLOW_WATER);
  const cr = c.extra.crops;
  for (let i = 1; i <= 7; ++i) {
    S(cr[0] | (2 + rand.nextInt(6)), 1, 1, i); S(cr[0] | (2 + rand.nextInt(6)), 2, 1, i);
    S(cr[1] | (2 + rand.nextInt(6)), 4, 1, i); S(cr[1] | (2 + rand.nextInt(6)), 5, 1, i);
  }
  for (let k = 0; k < 9; ++k) for (let j = 0; j < 7; ++j) {
    c.clearUp(w, sbb, j, 4, k);
    c.replaceDown(w, sbb, ST_DIRT, j, -1, k);
  }
}
function vilPlaceHall(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 7)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 7, 4, 4, 0, 0); Fb(2, 1, 6, 8, 4, 10, 0, 0);
  Fb(2, 0, 6, 8, 0, 10, ST_DIRT, ST_DIRT);
  S(ST_COBBLE, 6, 0, 6);
  Fb(2, 1, 6, 2, 1, 10, ST_FENCE, ST_FENCE);
  Fb(8, 1, 6, 8, 1, 10, ST_FENCE, ST_FENCE);
  Fb(3, 1, 10, 7, 1, 10, ST_FENCE, ST_FENCE);
  Fb(1, 0, 1, 7, 0, 4, ST_PLANKS, ST_PLANKS);
  Fb(0, 0, 0, 0, 3, 5, ST_COBBLE, ST_COBBLE);
  Fb(8, 0, 0, 8, 3, 5, ST_COBBLE, ST_COBBLE);
  Fb(1, 0, 0, 7, 1, 0, ST_COBBLE, ST_COBBLE);
  Fb(1, 0, 5, 7, 1, 5, ST_COBBLE, ST_COBBLE);
  Fb(1, 2, 0, 7, 3, 0, ST_PLANKS, ST_PLANKS);
  Fb(1, 2, 5, 7, 3, 5, ST_PLANKS, ST_PLANKS);
  Fb(0, 4, 1, 8, 4, 1, ST_PLANKS, ST_PLANKS);
  Fb(0, 4, 4, 8, 4, 4, ST_PLANKS, ST_PLANKS);
  Fb(0, 5, 2, 8, 5, 3, ST_PLANKS, ST_PLANKS);
  S(ST_PLANKS, 0, 4, 2); S(ST_PLANKS, 0, 4, 3);
  S(ST_PLANKS, 8, 4, 2); S(ST_PLANKS, 8, 4, 3);
  const stI = ST_OAK_ST | metaOffset(53, 3, c.face), stJ = ST_OAK_ST | metaOffset(53, 2, c.face);
  for (let k = -1; k <= 2; ++k) for (let l = 0; l <= 8; ++l) {
    S(stI, l, 4 + k, k); S(stJ, l, 4 + k, 5 - k);
  }
  S(ST_LOG, 0, 2, 1); S(ST_LOG, 0, 2, 4); S(ST_LOG, 8, 2, 1); S(ST_LOG, 8, 2, 4);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 0, 2, 3); S(ST_PANE, 8, 2, 2); S(ST_PANE, 8, 2, 3);
  S(ST_PANE, 2, 2, 5); S(ST_PANE, 3, 2, 5); S(ST_PANE, 5, 2, 0); S(ST_PANE, 6, 2, 5);
  S(ST_FENCE, 2, 1, 3); S(ST_WPLATE, 2, 2, 3);
  S(ST_PLANKS, 1, 1, 4);
  S(ST_OAK_ST | metaOffset(53, 3, c.face), 2, 1, 4);
  S(ST_OAK_ST | metaOffset(53, 1, c.face), 1, 1, 3);
  Fb(5, 0, 1, 7, 0, 3, ST_DSLAB, ST_DSLAB);
  S(ST_DSLAB, 6, 1, 1); S(ST_DSLAB, 6, 1, 2);
  S(0, 2, 1, 0); S(0, 2, 2, 0);
  S((50 << 4) | torchMeta(c.face), 2, 3, 1);
  c.placeDoor(w, sbb, 2, 1, 0);
  if (c.gstate(w, sbb, 2, 0, -1) === 0 && c.gstate(w, sbb, 2, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 2, 0, -1);
  S(0, 6, 1, 5); S(0, 6, 2, 5);
  S((50 << 4) | torchMeta(vilOpp(c.face)), 6, 3, 4);
  c.placeDoor(w, sbb, 6, 1, 5);
  for (let i1 = 0; i1 < 5; ++i1) for (let j1 = 0; j1 < 9; ++j1) {
    c.clearUp(w, sbb, j1, 7, i1);
    c.replaceDown(w, sbb, ST_COBBLE, j1, -1, i1);
  }
  c.spawnVils(w, sbb, rec, 4, 1, 2, 2, (i) => (i === 0 ? 4 : 0));
}
function vilPlaceHouse1(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 9)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 7, 5, 4, 0, 0);
  Fb(0, 0, 0, 8, 0, 5, ST_COBBLE, ST_COBBLE);
  Fb(0, 5, 0, 8, 5, 5, ST_COBBLE, ST_COBBLE);
  Fb(0, 6, 1, 8, 6, 4, ST_COBBLE, ST_COBBLE);
  Fb(0, 7, 2, 8, 7, 3, ST_COBBLE, ST_COBBLE);
  const stI = ST_OAK_ST | metaOffset(53, 3, c.face), stJ = ST_OAK_ST | metaOffset(53, 2, c.face);
  for (let k = -1; k <= 2; ++k) for (let l = 0; l <= 8; ++l) {
    S(stI, l, 6 + k, k); S(stJ, l, 6 + k, 5 - k);
  }
  Fb(0, 1, 0, 0, 1, 5, ST_COBBLE, ST_COBBLE);
  Fb(1, 1, 5, 8, 1, 5, ST_COBBLE, ST_COBBLE);
  Fb(8, 1, 0, 8, 1, 4, ST_COBBLE, ST_COBBLE);
  Fb(2, 1, 0, 7, 1, 0, ST_COBBLE, ST_COBBLE);
  Fb(0, 2, 0, 0, 4, 0, ST_COBBLE, ST_COBBLE);
  Fb(0, 2, 5, 0, 4, 5, ST_COBBLE, ST_COBBLE);
  Fb(8, 2, 5, 8, 4, 5, ST_COBBLE, ST_COBBLE);
  Fb(8, 2, 0, 8, 4, 0, ST_COBBLE, ST_COBBLE);
  Fb(0, 2, 1, 0, 4, 4, ST_PLANKS, ST_PLANKS);
  Fb(1, 2, 5, 7, 4, 5, ST_PLANKS, ST_PLANKS);
  Fb(8, 2, 1, 8, 4, 4, ST_PLANKS, ST_PLANKS);
  Fb(1, 2, 0, 7, 4, 0, ST_PLANKS, ST_PLANKS);
  S(ST_PANE, 4, 2, 0); S(ST_PANE, 5, 2, 0); S(ST_PANE, 6, 2, 0);
  S(ST_PANE, 4, 3, 0); S(ST_PANE, 5, 3, 0); S(ST_PANE, 6, 3, 0);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 0, 2, 3); S(ST_PANE, 0, 3, 2); S(ST_PANE, 0, 3, 3);
  S(ST_PANE, 8, 2, 2); S(ST_PANE, 8, 2, 3); S(ST_PANE, 8, 3, 2); S(ST_PANE, 8, 3, 3);
  S(ST_PANE, 2, 2, 5); S(ST_PANE, 3, 2, 5); S(ST_PANE, 5, 2, 5); S(ST_PANE, 6, 2, 5);
  Fb(1, 4, 1, 7, 4, 1, ST_PLANKS, ST_PLANKS);
  Fb(1, 4, 4, 7, 4, 4, ST_PLANKS, ST_PLANKS);
  Fb(1, 3, 4, 7, 3, 4, ST_BOOK, ST_BOOK);
  S(ST_PLANKS, 7, 1, 4);
  S(ST_OAK_ST | metaOffset(53, 0, c.face), 7, 1, 3);
  const st1 = ST_OAK_ST | metaOffset(53, 3, c.face);
  S(st1, 6, 1, 4); S(st1, 5, 1, 4); S(st1, 4, 1, 4); S(st1, 3, 1, 4);
  S(ST_FENCE, 6, 1, 3); S(ST_WPLATE, 6, 2, 3);
  S(ST_FENCE, 4, 1, 3); S(ST_WPLATE, 4, 2, 3);
  S(ST_CRAFT, 7, 1, 1);
  S(0, 1, 1, 0); S(0, 1, 2, 0);
  c.placeDoor(w, sbb, 1, 1, 0);
  if (c.gstate(w, sbb, 1, 0, -1) === 0 && c.gstate(w, sbb, 1, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 1, 0, -1);
  for (let k1 = 0; k1 < 6; ++k1) for (let i1 = 0; i1 < 9; ++i1) {
    c.clearUp(w, sbb, i1, 9, k1);
    c.replaceDown(w, sbb, ST_COBBLE, i1, -1, k1);
  }
  c.spawnVils(w, sbb, rec, 2, 1, 2, 1, () => 1);
}
function vilPlaceHouse2(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 6)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(0, 1, 0, 9, 4, 6, 0, 0);
  Fb(0, 0, 0, 9, 0, 6, ST_COBBLE, ST_COBBLE);
  Fb(0, 4, 0, 9, 4, 6, ST_COBBLE, ST_COBBLE);
  Fb(0, 5, 0, 9, 5, 6, ST_SLAB, ST_SLAB);
  Fb(1, 5, 1, 8, 5, 5, 0, 0);
  Fb(1, 1, 0, 2, 3, 0, ST_PLANKS, ST_PLANKS);
  Fb(0, 1, 0, 0, 4, 0, ST_LOG, ST_LOG);
  Fb(3, 1, 0, 3, 4, 0, ST_LOG, ST_LOG);
  Fb(0, 1, 6, 0, 4, 6, ST_LOG, ST_LOG);
  S(ST_PLANKS, 3, 3, 1);
  Fb(3, 1, 2, 3, 3, 2, ST_PLANKS, ST_PLANKS);
  Fb(4, 1, 3, 5, 3, 3, ST_PLANKS, ST_PLANKS);
  Fb(0, 1, 1, 0, 3, 5, ST_PLANKS, ST_PLANKS);
  Fb(1, 1, 6, 5, 3, 6, ST_PLANKS, ST_PLANKS);
  Fb(5, 1, 0, 5, 3, 0, ST_FENCE, ST_FENCE);
  Fb(9, 1, 0, 9, 3, 0, ST_FENCE, ST_FENCE);
  Fb(6, 1, 4, 9, 4, 6, ST_COBBLE, ST_COBBLE);
  S(ST_FLOW_LAVA, 7, 1, 5); S(ST_FLOW_LAVA, 8, 1, 5);
  S(ST_BARS, 9, 2, 5); S(ST_BARS, 9, 2, 4);
  Fb(7, 2, 4, 8, 2, 5, 0, 0);
  S(ST_COBBLE, 6, 1, 3);
  S(ST_FURN, 6, 2, 3); S(ST_FURN, 6, 3, 3);
  S(ST_DSLAB, 8, 1, 1);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 0, 2, 4); S(ST_PANE, 2, 2, 6); S(ST_PANE, 4, 2, 6);
  S(ST_FENCE, 2, 1, 4); S(ST_WPLATE, 2, 2, 4);
  S(ST_PLANKS, 1, 1, 5);
  S(ST_OAK_ST | metaOffset(53, 3, c.face), 2, 1, 5);
  S(ST_OAK_ST | metaOffset(53, 1, c.face), 1, 1, 4);
  c.smithChest(w, sbb, rand, rec, 5, 1, 5);
  for (let i = 6; i <= 8; ++i) {
    if (c.gstate(w, sbb, i, 0, -1) === 0 && c.gstate(w, sbb, i, -1, -1) !== 0)
      S(ST_STONE_ST | metaOffset(67, 3, c.face), i, 0, -1);
  }
  for (let k = 0; k < 7; ++k) for (let j = 0; j < 10; ++j) {
    c.clearUp(w, sbb, j, 6, k);
    c.replaceDown(w, sbb, ST_COBBLE, j, -1, k);
  }
  c.spawnVils(w, sbb, rec, 7, 1, 1, 1, () => 3);
}
function vilPlaceHouse3(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 7)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 7, 4, 4, 0, 0); Fb(2, 1, 6, 8, 4, 10, 0, 0);
  Fb(2, 0, 5, 8, 0, 10, ST_PLANKS, ST_PLANKS);
  Fb(1, 0, 1, 7, 0, 4, ST_PLANKS, ST_PLANKS);
  Fb(0, 0, 0, 0, 3, 5, ST_COBBLE, ST_COBBLE);
  Fb(8, 0, 0, 8, 3, 10, ST_COBBLE, ST_COBBLE);
  Fb(1, 0, 0, 7, 2, 0, ST_COBBLE, ST_COBBLE);
  Fb(1, 0, 5, 2, 1, 5, ST_COBBLE, ST_COBBLE);
  Fb(2, 0, 6, 2, 3, 10, ST_COBBLE, ST_COBBLE);
  Fb(3, 0, 10, 7, 3, 10, ST_COBBLE, ST_COBBLE);
  Fb(1, 2, 0, 7, 3, 0, ST_PLANKS, ST_PLANKS);
  Fb(1, 2, 5, 2, 3, 5, ST_PLANKS, ST_PLANKS);
  Fb(0, 4, 1, 8, 4, 1, ST_PLANKS, ST_PLANKS);
  Fb(0, 4, 4, 3, 4, 4, ST_PLANKS, ST_PLANKS);
  Fb(0, 5, 2, 8, 5, 3, ST_PLANKS, ST_PLANKS);
  S(ST_PLANKS, 0, 4, 2); S(ST_PLANKS, 0, 4, 3);
  S(ST_PLANKS, 8, 4, 2); S(ST_PLANKS, 8, 4, 3); S(ST_PLANKS, 8, 4, 4);
  const stI = ST_OAK_ST | metaOffset(53, 3, c.face), stJ = ST_OAK_ST | metaOffset(53, 2, c.face);
  for (let k = -1; k <= 2; ++k) for (let l = 0; l <= 8; ++l) {
    S(stI, l, 4 + k, k);
    if ((k > -1 || l <= 1) && (k > 0 || l <= 3) && (k > 1 || l <= 4 || l >= 6)) S(stJ, l, 4 + k, 5 - k);
  }
  Fb(3, 4, 5, 3, 4, 10, ST_PLANKS, ST_PLANKS);
  Fb(7, 4, 2, 7, 4, 10, ST_PLANKS, ST_PLANKS);
  Fb(4, 5, 4, 4, 5, 10, ST_PLANKS, ST_PLANKS);
  Fb(6, 5, 4, 6, 5, 10, ST_PLANKS, ST_PLANKS);
  Fb(5, 6, 3, 5, 6, 10, ST_PLANKS, ST_PLANKS);
  const stK = ST_OAK_ST | metaOffset(53, 0, c.face);
  for (let l1 = 4; l1 >= 1; --l1) {
    S(ST_PLANKS, l1, 2 + l1, 7 - l1);
    for (let i1 = 8 - l1; i1 <= 10; ++i1) S(stK, l1, 2 + l1, i1);
  }
  const st2 = ST_OAK_ST | metaOffset(53, 1, c.face);
  S(ST_PLANKS, 6, 6, 3); S(ST_PLANKS, 7, 5, 4);
  S(st2, 6, 6, 4);
  for (let j2 = 6; j2 <= 8; ++j2) for (let j1 = 5; j1 <= 10; ++j1) S(st2, j2, 12 - j2, j1);
  S(ST_LOG, 0, 2, 1); S(ST_LOG, 0, 2, 4);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 0, 2, 3);
  S(ST_LOG, 4, 2, 0); S(ST_PANE, 5, 2, 0); S(ST_LOG, 6, 2, 0);
  S(ST_LOG, 8, 2, 1); S(ST_PANE, 8, 2, 2); S(ST_PANE, 8, 2, 3); S(ST_LOG, 8, 2, 4);
  S(ST_PLANKS, 8, 2, 5); S(ST_LOG, 8, 2, 6);
  S(ST_PANE, 8, 2, 7); S(ST_PANE, 8, 2, 8); S(ST_LOG, 8, 2, 9);
  S(ST_LOG, 2, 2, 6); S(ST_PANE, 2, 2, 7); S(ST_PANE, 2, 2, 8); S(ST_LOG, 2, 2, 9);
  S(ST_LOG, 4, 4, 10); S(ST_PANE, 5, 4, 10); S(ST_LOG, 6, 4, 10); S(ST_PLANKS, 5, 5, 10);
  S(0, 2, 1, 0); S(0, 2, 2, 0);
  S((50 << 4) | torchMeta(c.face), 2, 3, 1);
  c.placeDoor(w, sbb, 2, 1, 0);
  Fb(1, 0, -1, 3, 2, -1, 0, 0);
  if (c.gstate(w, sbb, 2, 0, -1) === 0 && c.gstate(w, sbb, 2, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 2, 0, -1);
  for (let k2 = 0; k2 < 5; ++k2) for (let i3 = 0; i3 < 9; ++i3) {
    c.clearUp(w, sbb, i3, 7, k2);
    c.replaceDown(w, sbb, ST_COBBLE, i3, -1, k2);
  }
  for (let l2 = 5; l2 < 11; ++l2) for (let j3 = 2; j3 < 9; ++j3) {
    c.clearUp(w, sbb, j3, 7, l2);
    c.replaceDown(w, sbb, ST_COBBLE, j3, -1, l2);
  }
  c.spawnVils(w, sbb, rec, 4, 1, 2, 2, (i) => 0);
}
function vilPlaceGarden(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 6)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(0, 0, 0, 4, 0, 4, ST_COBBLE, ST_COBBLE);
  Fb(0, 4, 0, 4, 4, 4, ST_LOG, ST_LOG);
  Fb(1, 4, 1, 3, 4, 3, ST_PLANKS, ST_PLANKS);
  S(ST_COBBLE, 0, 1, 0); S(ST_COBBLE, 0, 2, 0); S(ST_COBBLE, 0, 3, 0);
  S(ST_COBBLE, 4, 1, 0); S(ST_COBBLE, 4, 2, 0); S(ST_COBBLE, 4, 3, 0);
  S(ST_COBBLE, 0, 1, 4); S(ST_COBBLE, 0, 2, 4); S(ST_COBBLE, 0, 3, 4);
  S(ST_COBBLE, 4, 1, 4); S(ST_COBBLE, 4, 2, 4); S(ST_COBBLE, 4, 3, 4);
  Fb(0, 1, 1, 0, 3, 3, ST_PLANKS, ST_PLANKS);
  Fb(4, 1, 1, 4, 3, 3, ST_PLANKS, ST_PLANKS);
  Fb(1, 1, 4, 3, 3, 4, ST_PLANKS, ST_PLANKS);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 2, 2, 4); S(ST_PANE, 4, 2, 2);
  S(ST_PLANKS, 1, 1, 0); S(ST_PLANKS, 1, 2, 0); S(ST_PLANKS, 1, 3, 0);
  S(ST_PLANKS, 2, 3, 0); S(ST_PLANKS, 3, 3, 0);
  S(ST_PLANKS, 3, 2, 0); S(ST_PLANKS, 3, 1, 0);
  if (c.gstate(w, sbb, 2, 0, -1) === 0 && c.gstate(w, sbb, 2, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 2, 0, -1);
  Fb(1, 1, 1, 3, 3, 3, 0, 0);
  if (c.extra.roof) {
    S(ST_FENCE, 0, 5, 0); S(ST_FENCE, 1, 5, 0); S(ST_FENCE, 2, 5, 0); S(ST_FENCE, 3, 5, 0); S(ST_FENCE, 4, 5, 0);
    S(ST_FENCE, 0, 5, 4); S(ST_FENCE, 1, 5, 4); S(ST_FENCE, 2, 5, 4); S(ST_FENCE, 3, 5, 4); S(ST_FENCE, 4, 5, 4);
    S(ST_FENCE, 4, 5, 1); S(ST_FENCE, 4, 5, 2); S(ST_FENCE, 4, 5, 3);
    S(ST_FENCE, 0, 5, 1); S(ST_FENCE, 0, 5, 2); S(ST_FENCE, 0, 5, 3);
  }
  if (c.extra.roof) {
    const li = ST_LADDER | metaOffset(65, 3, c.face);
    S(li, 3, 1, 3); S(li, 3, 2, 3); S(li, 3, 3, 3); S(li, 3, 4, 3);
  }
  S((50 << 4) | torchMeta(c.face), 2, 3, 1);
  for (let k = 0; k < 5; ++k) for (let j = 0; j < 5; ++j) {
    c.clearUp(w, sbb, j, 6, k);
    c.replaceDown(w, sbb, ST_COBBLE, j, -1, k);
  }
  c.spawnVils(w, sbb, rec, 1, 1, 2, 1, (i) => 0);
}
function vilPlaceHut(c, w, sbb, rand, rec) {
  if (!vilGround(c, w, sbb, 6)) return;
  const Fb = (x0, y0, z0, x1, y1, z1, e, i) => c.vfill(w, sbb, x0, y0, z0, x1, y1, z1, e, i, false);
  const S = (s, x, y, z) => c.vset(w, sbb, x, y, z, s);
  Fb(1, 1, 1, 3, 5, 4, 0, 0);
  Fb(0, 0, 0, 3, 0, 4, ST_COBBLE, ST_COBBLE);
  Fb(1, 0, 1, 2, 0, 3, ST_DIRT, ST_DIRT);
  if (c.extra.tall) Fb(1, 4, 1, 2, 4, 3, ST_LOG, ST_LOG);
  else Fb(1, 5, 1, 2, 5, 3, ST_LOG, ST_LOG);
  S(ST_LOG, 1, 4, 0); S(ST_LOG, 2, 4, 0); S(ST_LOG, 1, 4, 4); S(ST_LOG, 2, 4, 4);
  S(ST_LOG, 0, 4, 1); S(ST_LOG, 0, 4, 2); S(ST_LOG, 0, 4, 3);
  S(ST_LOG, 3, 4, 1); S(ST_LOG, 3, 4, 2); S(ST_LOG, 3, 4, 3);
  Fb(0, 1, 0, 0, 3, 0, ST_LOG, ST_LOG);
  Fb(3, 1, 0, 3, 3, 0, ST_LOG, ST_LOG);
  Fb(0, 1, 4, 0, 3, 4, ST_LOG, ST_LOG);
  Fb(3, 1, 4, 3, 3, 4, ST_LOG, ST_LOG);
  Fb(0, 1, 1, 0, 3, 3, ST_PLANKS, ST_PLANKS);
  Fb(3, 1, 1, 3, 3, 3, ST_PLANKS, ST_PLANKS);
  Fb(1, 1, 0, 2, 3, 0, ST_PLANKS, ST_PLANKS);
  Fb(1, 1, 4, 2, 3, 4, ST_PLANKS, ST_PLANKS);
  S(ST_PANE, 0, 2, 2); S(ST_PANE, 3, 2, 2);
  if (c.extra.table > 0) {
    S(ST_FENCE, c.extra.table, 1, 3);
    S(ST_WPLATE, c.extra.table, 2, 3);
  }
  S(0, 1, 1, 0); S(0, 1, 2, 0);
  c.placeDoor(w, sbb, 1, 1, 0);
  if (c.gstate(w, sbb, 1, 0, -1) === 0 && c.gstate(w, sbb, 1, -1, -1) !== 0)
    S(ST_STONE_ST | metaOffset(67, 3, c.face), 1, 0, -1);
  for (let i = 0; i < 5; ++i) for (let j = 0; j < 4; ++j) {
    c.clearUp(w, sbb, j, 6, i);
    c.replaceDown(w, sbb, ST_COBBLE, j, -1, i);
  }
  c.spawnVils(w, sbb, rec, 1, 1, 2, 1, (i) => 0);
}
// Placement dispatch by piece kind.
function vilPlace(c, w, rnd, sbb, rec) {
  c.flags = {}; // fresh one-shot state per populate call (see header note)
  switch (c.kind) {
    case 'torch': return vilPlaceTorch(c, w, sbb, rnd, rec);
    case 'path': return vilPlacePath(c, w, sbb, rnd, rec);
    case 'well': return vilPlaceWell(c, w, sbb, rnd, rec);
    case 'church': return vilPlaceChurch(c, w, sbb, rnd, rec);
    case 'field1': return vilPlaceField1(c, w, sbb, rnd, rec);
    case 'field2': return vilPlaceField2(c, w, sbb, rnd, rec);
    case 'hall': return vilPlaceHall(c, w, sbb, rnd, rec);
    case 'house1': return vilPlaceHouse1(c, w, sbb, rnd, rec);
    case 'house2': return vilPlaceHouse2(c, w, sbb, rnd, rec);
    case 'house3': return vilPlaceHouse3(c, w, sbb, rnd, rec);
    case 'garden': return vilPlaceGarden(c, w, sbb, rnd, rec);
    case 'hut': return vilPlaceHut(c, w, sbb, rnd, rec);
  }
}
// Populate-phase village pass (MapGenVillage.generateStructure verbatim):
// per-candidate seeded rands build starts (cached); intersecting starts
// place with the POPULATE rand, sorted by origin. Returns the lake-
// suppress flag (sizeable start owned by this chunk intersecting its box).
export function structVillage(ox, oz, seedBig, rnd, get, set, rec, ctx) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const w = { get: (x, y, z) => get(x, y, z), set: (x, y, z, s) => set(x, y, z, s) };
  const chunkBox = new BBox(ox * 16 + 8, 1, oz * 16 + 8, ox * 16 + 23, 512, oz * 16 + 23);
  const starts = [];
  for (let l = ox - RANGE; l <= ox + RANGE; ++l) {
    for (let i1 = oz - RANGE; i1 <= oz + RANGE; ++i1) {
      const ck = String(seedBig) + ':vil:' + l + ',' + i1 + '|' + ctxTag(ctx);
      let st = vilStartCache.get(ck);
      if (st === undefined) {
        const r = new JavaRandom(seed64(
          ((BigInt(l) & M64B) * (j & M64B)) ^
          ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
        r.nextInt(); // recursiveGenerate burn
        st = canSpawnVillage(ctx, seedBig, l, i1) ? vilStart(seedBig, r, l, i1, ctx) : null;
        if (vilStartCache.size > 4096) vilStartCache.clear();
        vilStartCache.set(ck, st);
      }
      if (st && st.bb.intersectsWith(chunkBox)) starts.push(st);
    }
  }
  starts.sort((a, b) => a.ox - b.ox || a.oz - b.oz);
  for (const st of starts) noteStart(rec, 'minecraft:village', st.ox, st.oz, st.bb);
  let flag = false;
  for (const st of starts) {
    if (st.sizeable && st.ox === ox && st.oz === oz && st.bb.intersectsWith(chunkBox)) flag = true;
    for (const c of st.comps) {
      if (c.bb.intersectsWith(chunkBox)) vilPlace(c, w, rnd, chunkBox, rec);
    }
  }
  return flag;
}
// Populate-phase mineshaft pass for origin (ox,oz): candidate origins in the
// range-8 walk use ONE continuous MapGenBase rand each (seed -> nextInt burn
// -> canSpawn draws -> Start construction draws); starts intersecting the
// chunk box place components with the POPULATE rand, sorted by origin.
export function structMineshaft(ox, oz, seedBig, rnd, get, set, rec) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const w = { get: (x, y, z) => get(x, y, z), set: (x, y, z, s) => set(x, y, z, s) };
  const chunkBox = new BBox(ox * 16 + 8, 1, oz * 16 + 8, ox * 16 + 23, 512, oz * 16 + 23);
  const starts = [];
  for (let l = ox - RANGE; l <= ox + RANGE; ++l) {
    for (let i1 = oz - RANGE; i1 <= oz + RANGE; ++i1) {
      const ck = String(seedBig) + ':mine:' + l + ',' + i1;
      let st = mineStartCache.get(ck);
      if (st === undefined) {
        const r = new JavaRandom(seed64(
          ((BigInt(l) & M64B) * (j & M64B)) ^
          ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
        r.nextInt();
        if (canSpawnMineshaft(r, l, i1)) {
          st = mineBuildStart(seedBig, r, l, i1);
        } else {
          st = null;
        }
        if (mineStartCache.size > 4096) mineStartCache.clear();
        mineStartCache.set(ck, st);
      }
      if (st && st.bb.intersectsWith(chunkBox)) starts.push(st);
    }
  }
  starts.sort((a, b) => a.ox - b.ox || a.oz - b.oz);
  for (const st of starts) noteStart(rec, 'minecraft:mineshaft', st.ox, st.oz, st.bb);
  for (const st of starts) {
    for (const c of st.comps) {
      // Fresh spawner one-shot per populate call (same standing rule as S3/S4
      // village): cached starts hold assembly state only, so re-gen re-rolls
      // deterministically instead of losing the spawner on re-stream.
      if (c.bb.intersectsWith(chunkBox)) { c.spawnerPlaced = false; c.addParts(w, rnd, chunkBox, rec); }
    }
  }
}

// Populate-phase structure hook (S2/S3/S4/S5/S6 live). Vanilla order:
// mineshaft, village(flag), stronghold, scattered(temples), monument.
// Populate-phase structure hook (S2/S3/S4/S5/S6 live). Vanilla order:
// mineshaft, village(flag), stronghold, scattered(temples), monument.
// ctx.settings carries the CUSTOMIZED ChunkProviderSettings (null/undefined
// on the default path): each use flag gates its generator with ZERO draws
// when false (so the populate stream stays aligned for everything after).
// mapFeaturesEnabled=false is the null structCtx (whole hook skipped).
export function structPopulate(ox, oz, seedBig, rnd, get, set, rec, ctx) {
  const cf = (ctx && ctx.settings) || null;
  const on = (k) => !cf || cf[k] !== false;
  if (on('useMineShafts')) structMineshaft(ox, oz, seedBig, rnd, get, set, rec);
  const village = on('useVillages') ? structVillage(ox, oz, seedBig, rnd, get, set, rec, ctx) : false;
  if (on('useStrongholds')) structStronghold(ox, oz, seedBig, rnd, get, set, rec, ctx);
  if (on('useTemples')) structScattered(ox, oz, seedBig, rnd, get, set, rec, ctx);
  if (on('useMonuments')) structMonument(ox, oz, seedBig, rnd, get, set, rec, ctx);
  return { village };
}

// ---------------------------------------------------------------------------
// S5: strongholds (StructureStrongholdPieces.java:1-1356 +
// MapGenStronghold.java:110-142 + StructureStart.java:106-120, verbatim).
// Start = Stairs2 spiral-stair source at ((ox<<4)+2, 64, (oz<<4)+2) with
// random HORIZONTAL facing [N,E,S,W][nextInt(4)]; random-order pending queue;
// depth>50 or >112 from start aborts branches (func_175953_c); weighted picks
// (func_175955_b: canAdd gate, Crossing forced first via Stairs source flag,
// 5 tries, no-repeat of last weight, limit-exhausted removal, Corridor filler
// with the shrink-to-fit rule); retry-until-portal-room; markAvailableHeight
// to seaLevel-10 (63-10=53). Placement draws come from the POPULATE rand,
// clipped per chunk; one-shot chest/spawner flags are per-place-call (same
// S3/S4 standing rule — cached starts hold assembly state only).
// Portal-room silverfish spawners ride rec.spawners (block coords) -> genChunk
// -> server types them 60 directly + runs the pre-lit portal check (moved
// from the old scanChunk ring rule, which is retired with the custom ring).
// Chest loot rides rec.chests (NORTH default, same owned simplification as
// S3/S4); library appends a (1-5 count, wt 2) pre-rolled level-30 book.
// Owned deltas: isLiquidInStructureBoundingBox over carved base + own-origin
// writes (session order unknowable, same standing rule as S2/S4); door hinge
// for placeDoor oak/iron doors is unrotated vanilla default (only the Prison
// cell doors use getMetadataWithOffset, verbatim).
// ---------------------------------------------------------------------------
const ST_SBR_M = (98 << 4) | 1, ST_SBR_C = (98 << 4) | 2, ST_INF_SBR = (97 << 4) | 2;
const ST_SLAB_BR = (44 << 4) | 5, ST_BR_ST = 109 << 4, ST_CB_ST = 67 << 4;
const ST_IRON_D = 71 << 4, ST_DOOR = 64 << 4, ST_BTN = 77 << 4;
const ST_FRAME = 120 << 4;
// Stronghold.placeDoor kinds (Stronghold.Door enum order).
const SD_OPEN = 0, SD_WOOD = 1, SD_GRATE = 2, SD_IRON = 3;
function strongRandDoor(rand) {
  const r = rand.nextInt(5);
  return r <= 1 ? SD_OPEN : r === 2 ? SD_WOOD : r === 3 ? SD_GRATE : SD_IRON;
}
class Strong extends Comp {
  // fillWithRandomizedBlocks with the stronghold Stones selector
  // (edge -> 20% cracked / 30% mossy / 5% infested / else plain stonebrick;
  // interior -> air). One nextFloat per processed cell: alwaysReplace=false
  // processes every cell (even air/outside-sbb — vanilla getBlockStateFromPos
  // reads air outside the box); alwaysReplace=true skips air cells.
  fillStones(w, sbb, rand, x0, y0, z0, x1, y1, z1, alwaysReplace) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
      const inside = sbb.isVecInside(p);
      const cur = inside ? w.get(p.x, p.y, p.z) : 0;
      if (alwaysReplace && cur <= 0) continue;
      const f = rand.nextFloat();
      const isEdge = y === y0 || y === y1 || x === x0 || x === x1 || z === z0 || z === z1;
      if (inside) w.set(p.x, p.y, p.z, isEdge ? (f < 0.2 ? ST_SBR_C : f < 0.5 ? ST_SBR_M : f < 0.55 ? ST_INF_SBR : ST_SBRICK) : 0);
    }
  }
  // randomlyPlaceBlock (vanilla <=): exactly one draw per call.
  randomlyPlace(w, sbb, rand, chance, x, y, z, s) {
    if (rand.nextFloat() <= chance) this.setS(w, sbb, x, y, z, s);
  }
  // Stronghold.placeDoor (verbatim): OPENING clears 3x2x1; WOOD/IRON frame +
  // default-meta doors (oak unrotated, prison iron rotated); IRON adds two
  // rotated stone buttons.
  strongDoor(w, sbb, kind, x, y, z) {
    const S = (s, dx, dy, dz) => this.setS(w, sbb, x + dx, y + dy, z + dz, s);
    if (kind === SD_OPEN) {
      this.fillAir(w, sbb, x, y, z, x + 2, y + 2, z);
    } else if (kind === SD_GRATE) {
      S(0, 1, 0, 0); S(0, 1, 1, 0);
      S(ST_BARS, 0, 0, 0); S(ST_BARS, 0, 1, 0); S(ST_BARS, 0, 2, 0);
      S(ST_BARS, 1, 2, 0); S(ST_BARS, 2, 2, 0); S(ST_BARS, 2, 1, 0); S(ST_BARS, 2, 0, 0);
    } else {
      const iron = kind === SD_IRON;
      const dst = iron ? ST_IRON_D : ST_DOOR;
      S(ST_SBRICK, 0, 0, 0); S(ST_SBRICK, 0, 1, 0); S(ST_SBRICK, 0, 2, 0);
      S(ST_SBRICK, 1, 2, 0); S(ST_SBRICK, 2, 2, 0); S(ST_SBRICK, 2, 1, 0); S(ST_SBRICK, 2, 0, 0);
      S(dst, 1, 0, 0); S(dst | 8, 1, 1, 0);
      if (iron) {
        S(ST_BTN | metaOffset(77, 4, this.face), 2, 1, 1);
        S(ST_BTN | metaOffset(77, 3, this.face), 2, 1, -1);
      }
    }
  }
  // generateChestContents (vanilla order: book/count rolls inline at call
  // sites; NORTH default facing, same owned simplification as S3/S4).
  strongChest(w, sbb, rand, rec, x, y, z, rows, rolls, book) {
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (!sbb.isVecInside(p)) return;
    if ((w.get(p.x, p.y, p.z) >> 4) === 54) return;
    w.set(p.x, p.y, p.z, ST_CHESTN);
    rec.chests.push([p.x, p.y, p.z, genChestLoot(rand, rows, rolls, book)]);
  }
}
// Piece weights (pieceWeightArray order; Library/PortalRoom carry their
// depth+1 gates: Library needs depth+1 > 4, PortalRoom depth+1 > 5).
function strongWeights() {
  return [
    { cls: 'straight', w: 40, spawned: 0, limit: 0 },
    { cls: 'prison', w: 5, spawned: 0, limit: 5 },
    { cls: 'left', w: 20, spawned: 0, limit: 0 },
    { cls: 'right', w: 20, spawned: 0, limit: 0 },
    { cls: 'roomxing', w: 10, spawned: 0, limit: 6 },
    { cls: 'stairsstraight', w: 5, spawned: 0, limit: 5 },
    { cls: 'stairs', w: 5, spawned: 0, limit: 5 },
    { cls: 'crossing', w: 5, spawned: 0, limit: 4 },
    { cls: 'chestcorr', w: 5, spawned: 0, limit: 4 },
    { cls: 'library', w: 10, spawned: 0, limit: 2, gate: (d) => d > 4 },
    { cls: 'portal', w: 20, spawned: 0, limit: 1, gate: (d) => d > 5 },
  ];
}
const strongCanAtDepth = (e, d) => (e.limit === 0 || e.spawned < e.limit) && (!e.gate || e.gate(d));
// Corridor filler bbox (func_175869_a): 5x5x(4-j) shrink-to-fit against the
// intersecting component; null when freestanding or below y<=1.
function strongCorridorBox(comps, x, y, z, face) {
  let bb = BBox.componentToAdd(x, y, z, -1, -1, 0, 5, 5, 4, face);
  const hit = findIntersecting(comps, bb);
  if (!hit) return null;
  if (hit.bb.minY === bb.minY) {
    for (let j = 3; j >= 1; --j) {
      bb = BBox.componentToAdd(x, y, z, -1, -1, 0, 5, 5, j - 1, face);
      if (!hit.bb.intersectsWith(bb)) return BBox.componentToAdd(x, y, z, -1, -1, 0, 5, 5, j, face);
    }
  }
  return null;
}
// Weighted pick (func_175955_b verbatim): canAdd gate over limited types,
// forced-class override (Stairs source -> Crossing), 5 tries over the live
// total, per-depth spawn gate + no-repeat of the last weight, limit-exhausted
// removal; Corridor filler fallback.
function strongPick(start, comps, rand, x, y, z, face, depth) {
  let total = 0, canAdd = false;
  for (const e of start.weights) {
    if (e.limit > 0 && e.spawned < e.limit) canAdd = true;
    total += e.w;
  }
  if (!canAdd) return null;
  const nd = depth + 1; // children are one deeper (func_175955_b threading)
  if (start.forceCls !== null) {
    const fc = strongCreate(start, comps, rand, start.forceCls, x, y, z, face, nd);
    start.forceCls = null;
    if (fc !== null) return fc;
  }
  for (let q = 0; q < 5; ++q) {
    let i = rand.nextInt(total);
    for (let wi = 0; wi < start.weights.length; ++wi) {
      const e = start.weights[wi];
      i -= e.w;
      if (i < 0) {
        if (!strongCanAtDepth(e, nd) || e === start.lastWeight) break;
        const c = strongCreate(start, comps, rand, e.cls, x, y, z, face, nd);
        if (c !== null) {
          ++e.spawned; start.lastWeight = e;
          if (!(e.limit === 0 || e.spawned < e.limit)) start.weights.splice(wi, 1);
          return c;
        }
        break;
      }
    }
  }
  const bb = strongCorridorBox(comps, x, y, z, face);
  if (bb !== null && bb.minY > 1) {
    const c = strongNew('corridor', start, nd, bb, face, {});
    c.steps = face === F.NORTH || face === F.SOUTH ? bb.getZSize() : bb.getXSize();
    return c;
  }
  return null;
}
// Depth/leash gate + queue (func_175953_c verbatim). The leash anchors on
// the Stairs2 source box (the vanilla componentIn), NOT the union box
// (which only exists after assembly) — start.leash is fixed at creation.
function strongLink(start, comps, rand, x, y, z, face, depth) {
  if (depth > 50) return null;
  if (Math.abs(x - start.leash.minX) > 112 || Math.abs(z - start.leash.minZ) > 112) return null;
  const c = strongPick(start, comps, rand, x, y, z, face, depth);
  if (c !== null) { comps.push(c); start.pending.push(c); }
  return c;
}
// Next-component transforms (Stronghold.getNextComponentNormal/X/Z verbatim).
function strongNextNormal(start, c, comps, rand, ox, oy) {
  const bb = c.bb, f = c.face, d = c.depth;
  if (f === F.NORTH) return strongLink(start, comps, rand, bb.minX + ox, bb.minY + oy, bb.minZ - 1, f, d);
  if (f === F.SOUTH) return strongLink(start, comps, rand, bb.minX + ox, bb.minY + oy, bb.maxZ + 1, f, d);
  if (f === F.WEST) return strongLink(start, comps, rand, bb.minX - 1, bb.minY + oy, bb.minZ + ox, f, d);
  return strongLink(start, comps, rand, bb.maxX + 1, bb.minY + oy, bb.minZ + ox, f, d);
}
function strongNextX(start, c, comps, rand, ox, oy) {
  const bb = c.bb, f = c.face, d = c.depth;
  if (f === F.NORTH || f === F.SOUTH) return strongLink(start, comps, rand, bb.minX - 1, bb.minY + ox, bb.minZ + oy, F.WEST, d);
  return strongLink(start, comps, rand, bb.minX + oy, bb.minY + ox, bb.minZ - 1, F.NORTH, d);
}
function strongNextZ(start, c, comps, rand, ox, oy) {
  const bb = c.bb, f = c.face, d = c.depth;
  if (f === F.NORTH || f === F.SOUTH) return strongLink(start, comps, rand, bb.maxX + 1, bb.minY + ox, bb.minZ + oy, F.EAST, d);
  return strongLink(start, comps, rand, bb.minX + oy, bb.minY + ox, bb.maxZ + 1, F.SOUTH, d);
}

// Strong component record (assembly state only; one-shot flags live on
// c.flags, fresh per place call).
function strongNew(kind, start, depth, bb, face, extra) {
  const c = new Strong();
  c.kind = kind; c.start = start; c.depth = depth; c.bb = bb; c.face = face;
  c.flags = null;
  if (extra) Object.assign(c, extra);
  return c;
}
// Piece factories (func_17586X_a verbatim): bbox first (no draws), deeper +
// intersection gates, then ctor draws.
function strongCreate(start, comps, rand, cls, x, y, z, face, depth) {
  const box = (ox, oy, oz, sx, sy, sz) => BBox.componentToAdd(x, y, z, ox, oy, oz, sx, sy, sz, face);
  const free = (bb) => bb !== null && bb.minY > 10 && findIntersecting(comps, bb) === null;
  let bb = null;
  if (cls === 'straight') {
    bb = box(-1, -1, 0, 5, 5, 7); if (!free(bb)) return null;
    return strongNew('straight', start, depth, bb, face, { door: strongRandDoor(rand), expandsX: rand.nextBoolean(), expandsZ: rand.nextBoolean() });
  }
  if (cls === 'prison') {
    bb = box(-1, -1, 0, 9, 5, 11); if (!free(bb)) return null;
    return strongNew('prison', start, depth, bb, face, { door: strongRandDoor(rand) });
  }
  if (cls === 'left' || cls === 'right') {
    bb = box(-1, -1, 0, 5, 5, 5); if (!free(bb)) return null;
    return strongNew(cls, start, depth, bb, face, { door: strongRandDoor(rand) });
  }
  if (cls === 'chestcorr') {
    bb = box(-1, -1, 0, 5, 5, 7); if (!free(bb)) return null;
    return strongNew('chestcorr', start, depth, bb, face, { door: strongRandDoor(rand) });
  }
  if (cls === 'corridor') { // filler has no factory (built inline by strongPick)
    return null;
  }
  return strongCreateB(start, comps, rand, cls, x, y, z, face, depth);
}
Strong.prototype.placeStraight = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 4, 6, true);
  this.strongDoor(w, sbb, c.door, 1, 1, 0);
  this.strongDoor(w, sbb, SD_OPEN, 1, 1, 6);
  this.randomlyPlace(w, sbb, rand, 0.1, 1, 2, 1, ST_TORCH_UP);
  this.randomlyPlace(w, sbb, rand, 0.1, 3, 2, 1, ST_TORCH_UP);
  this.randomlyPlace(w, sbb, rand, 0.1, 1, 2, 5, ST_TORCH_UP);
  this.randomlyPlace(w, sbb, rand, 0.1, 3, 2, 5, ST_TORCH_UP);
  if (c.expandsX) this.fillBlocks(w, sbb, 0, 1, 2, 0, 3, 4, 0, 0, false);
  if (c.expandsZ) this.fillBlocks(w, sbb, 4, 1, 2, 4, 3, 4, 0, 0, false);
};
Strong.prototype.placePrison = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 8, 4, 10, true);
  this.strongDoor(w, sbb, c.door, 1, 1, 0);
  this.fillBlocks(w, sbb, 1, 1, 10, 3, 3, 10, 0, 0, false);
  this.fillStones(w, sbb, rand, 4, 1, 1, 4, 3, 1, false);
  this.fillStones(w, sbb, rand, 4, 1, 3, 4, 3, 3, false);
  this.fillStones(w, sbb, rand, 4, 1, 7, 4, 3, 7, false);
  this.fillStones(w, sbb, rand, 4, 1, 9, 4, 3, 9, false);
  this.fillBlocks(w, sbb, 4, 1, 4, 4, 3, 6, ST_BARS, ST_BARS, false);
  this.fillBlocks(w, sbb, 5, 1, 5, 7, 3, 5, ST_BARS, ST_BARS, false);
  this.setS(w, sbb, 4, 3, 2, ST_BARS);
  this.setS(w, sbb, 4, 3, 8, ST_BARS);
  const dm = metaOffset(71, 3, this.face);
  this.setS(w, sbb, 4, 1, 2, ST_IRON_D | dm);
  this.setS(w, sbb, 4, 2, 2, ST_IRON_D | dm | 8);
  this.setS(w, sbb, 4, 1, 8, ST_IRON_D | dm);
  this.setS(w, sbb, 4, 2, 8, ST_IRON_D | dm | 8);
};
Strong.prototype.placeLeft = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 4, 4, true);
  this.strongDoor(w, sbb, c.door, 1, 1, 0);
  if (this.face !== F.NORTH && this.face !== F.EAST) this.fillBlocks(w, sbb, 4, 1, 1, 4, 3, 3, 0, 0, false);
  else this.fillBlocks(w, sbb, 0, 1, 1, 0, 3, 3, 0, 0, false);
};
Strong.prototype.placeRight = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 4, 4, true);
  this.strongDoor(w, sbb, c.door, 1, 1, 0);
  if (this.face !== F.NORTH && this.face !== F.EAST) this.fillBlocks(w, sbb, 0, 1, 1, 0, 3, 3, 0, 0, false);
  else this.fillBlocks(w, sbb, 4, 1, 1, 4, 3, 3, 0, 0, false);
};
Strong.prototype.placeChestCorr = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 4, 6, true);
  this.strongDoor(w, sbb, c.door, 1, 1, 0);
  this.strongDoor(w, sbb, SD_OPEN, 1, 1, 6);
  this.fillBlocks(w, sbb, 3, 1, 2, 3, 1, 4, ST_SBRICK, ST_SBRICK, false);
  this.setS(w, sbb, 3, 1, 1, ST_SLAB_BR);
  this.setS(w, sbb, 3, 1, 5, ST_SLAB_BR);
  this.setS(w, sbb, 3, 2, 2, ST_SLAB_BR);
  this.setS(w, sbb, 3, 2, 4, ST_SLAB_BR);
  for (let i = 2; i <= 4; ++i) this.setS(w, sbb, 2, 1, i, ST_SLAB_BR);
  if (!this.flags.chest) {
    const p = { x: this.xO(3, 3), y: this.yO(2), z: this.zO(3, 3) };
    if (sbb.isVecInside(p) && (w.get(p.x, p.y, p.z) >> 4) !== 54) {
      this.flags.chest = true;
      const book = bookStack(rand), rolls = 2 + rand.nextInt(2);
      w.set(p.x, p.y, p.z, ST_CHESTN);
      rec.chests.push([p.x, p.y, p.z, genChestLoot(rand, STRONGHOLD_CORR, rolls, book)]);
    }
  }
};
Strong.prototype.placeCorridor = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  for (let i = 0; i < c.steps; ++i) {
    this.fillBlocks(w, sbb, 0, 0, i, 4, 0, i, ST_SBRICK, ST_SBRICK, false);
    for (let j = 1; j <= 3; ++j) {
      this.fillBlocks(w, sbb, 0, j, i, 0, j, i, ST_SBRICK, ST_SBRICK, false);
      this.fillBlocks(w, sbb, 1, j, i, 3, j, i, 0, 0, false);
      this.fillBlocks(w, sbb, 4, j, i, 4, j, i, ST_SBRICK, ST_SBRICK, false);
    }
    this.fillBlocks(w, sbb, 0, 4, i, 4, 4, i, ST_SBRICK, ST_SBRICK, false);
  }
};

// Second factory half (crossing/roomxing/stairs/stairsstraight/library/portal).
function strongCreateB(start, comps, rand, cls, x, y, z, face, depth) {
  const box = (ox, oy, oz, sx, sy, sz) => BBox.componentToAdd(x, y, z, ox, oy, oz, sx, sy, sz, face);
  const free = (bb) => bb !== null && bb.minY > 10 && findIntersecting(comps, bb) === null;
  let bb = null;
  if (cls === 'crossing') {
    bb = box(-4, -3, 0, 10, 9, 11); if (!free(bb)) return null;
    return strongNew('crossing', start, depth, bb, face, { door: strongRandDoor(rand), leftLow: rand.nextBoolean(), leftHigh: rand.nextBoolean(), rightLow: rand.nextBoolean(), rightHigh: rand.nextInt(3) > 0 });
  }
  if (cls === 'roomxing') {
    bb = box(-4, -1, 0, 11, 7, 11); if (!free(bb)) return null;
    return strongNew('roomxing', start, depth, bb, face, { door: strongRandDoor(rand), roomType: rand.nextInt(5) });
  }
  if (cls === 'stairs') {
    bb = box(-1, -7, 0, 5, 11, 5); if (!free(bb)) return null;
    return strongNew('stairs', start, depth, bb, face, { door: strongRandDoor(rand) });
  }
  if (cls === 'stairsstraight') {
    bb = box(-1, -7, 0, 5, 11, 8); if (!free(bb)) return null;
    return strongNew('stairsstraight', start, depth, bb, face, { door: strongRandDoor(rand) });
  }
  if (cls === 'library') {
    bb = box(-4, -1, 0, 14, 11, 15);
    if (!free(bb)) {
      bb = box(-4, -1, 0, 14, 6, 15);
      if (!free(bb)) return null;
    }
    return strongNew('library', start, depth, bb, face, { door: strongRandDoor(rand), big: bb.getYSize() > 6 });
  }
  if (cls === 'portal') {
    bb = box(-4, -1, 0, 11, 8, 16); if (!free(bb)) return null;
    return strongNew('portal', start, depth, bb, face, {});
  }
  return null;
}
Strong.prototype.placeCrossing = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 9, 8, 10, true);
  this.strongDoor(w, sbb, c.door, 4, 3, 0);
  if (c.leftLow) this.fillBlocks(w, sbb, 0, 3, 1, 0, 5, 3, 0, 0, false);
  if (c.rightLow) this.fillBlocks(w, sbb, 9, 3, 1, 9, 5, 3, 0, 0, false);
  if (c.leftHigh) this.fillBlocks(w, sbb, 0, 5, 7, 0, 7, 9, 0, 0, false);
  if (c.rightHigh) this.fillBlocks(w, sbb, 9, 5, 7, 9, 7, 9, 0, 0, false);
  this.fillBlocks(w, sbb, 5, 1, 10, 7, 3, 10, 0, 0, false);
  this.fillStones(w, sbb, rand, 1, 2, 1, 8, 2, 6, false);
  this.fillStones(w, sbb, rand, 4, 1, 5, 4, 4, 9, false);
  this.fillStones(w, sbb, rand, 8, 1, 5, 8, 4, 9, false);
  this.fillStones(w, sbb, rand, 1, 4, 7, 3, 4, 9, false);
  this.fillStones(w, sbb, rand, 1, 3, 5, 3, 3, 6, false);
  this.fillBlocks(w, sbb, 1, 3, 4, 3, 3, 4, ST_SLAB, ST_SLAB, false);
  this.fillBlocks(w, sbb, 1, 4, 6, 3, 4, 6, ST_SLAB, ST_SLAB, false);
  this.fillStones(w, sbb, rand, 5, 1, 7, 7, 1, 8, false);
  this.fillBlocks(w, sbb, 5, 1, 9, 7, 1, 9, ST_SLAB, ST_SLAB, false);
  this.fillBlocks(w, sbb, 5, 2, 7, 7, 2, 7, ST_SLAB, ST_SLAB, false);
  this.fillBlocks(w, sbb, 4, 5, 7, 4, 5, 9, ST_SLAB, ST_SLAB, false);
  this.fillBlocks(w, sbb, 8, 5, 7, 8, 5, 9, ST_SLAB, ST_SLAB, false);
  this.fillBlocks(w, sbb, 5, 5, 7, 7, 5, 9, ST_DSLAB, ST_DSLAB, false);
  this.setS(w, sbb, 6, 5, 6, ST_TORCH_UP);
};
Strong.prototype.placeRoomXing = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 10, 6, 10, true);
  this.strongDoor(w, sbb, c.door, 4, 1, 0);
  this.fillBlocks(w, sbb, 4, 1, 10, 6, 3, 10, 0, 0, false);
  this.fillBlocks(w, sbb, 0, 1, 4, 0, 3, 6, 0, 0, false);
  this.fillBlocks(w, sbb, 10, 1, 4, 10, 3, 6, 0, 0, false);
  if (c.roomType === 0) {
    this.setS(w, sbb, 5, 1, 5, ST_SBRICK); this.setS(w, sbb, 5, 2, 5, ST_SBRICK); this.setS(w, sbb, 5, 3, 5, ST_SBRICK);
    this.setS(w, sbb, 4, 3, 5, ST_TORCH_UP); this.setS(w, sbb, 6, 3, 5, ST_TORCH_UP);
    this.setS(w, sbb, 5, 3, 4, ST_TORCH_UP); this.setS(w, sbb, 5, 3, 6, ST_TORCH_UP);
    for (const [sx, sz] of [[4, 4], [4, 5], [4, 6], [6, 4], [6, 5], [6, 6], [5, 4], [5, 6]]) this.setS(w, sbb, sx, 1, sz, ST_SLAB);
  } else if (c.roomType === 1) {
    for (let i1 = 0; i1 < 5; ++i1) {
      this.setS(w, sbb, 3, 1, 3 + i1, ST_SBRICK); this.setS(w, sbb, 7, 1, 3 + i1, ST_SBRICK);
      this.setS(w, sbb, 3 + i1, 1, 3, ST_SBRICK); this.setS(w, sbb, 3 + i1, 1, 7, ST_SBRICK);
    }
    this.setS(w, sbb, 5, 1, 5, ST_SBRICK); this.setS(w, sbb, 5, 2, 5, ST_SBRICK); this.setS(w, sbb, 5, 3, 5, ST_SBRICK);
    this.setS(w, sbb, 5, 4, 5, ST_FLOW_WATER);
  } else if (c.roomType === 2) {
    for (let i = 1; i <= 9; ++i) { this.setS(w, sbb, 1, 3, i, ST_COBBLE); this.setS(w, sbb, 9, 3, i, ST_COBBLE); }
    for (let j = 1; j <= 9; ++j) { this.setS(w, sbb, j, 3, 1, ST_COBBLE); this.setS(w, sbb, j, 3, 9, ST_COBBLE); }
    this.setS(w, sbb, 5, 1, 4, ST_COBBLE); this.setS(w, sbb, 5, 1, 6, ST_COBBLE);
    this.setS(w, sbb, 5, 3, 4, ST_COBBLE); this.setS(w, sbb, 5, 3, 6, ST_COBBLE);
    this.setS(w, sbb, 4, 1, 5, ST_COBBLE); this.setS(w, sbb, 6, 1, 5, ST_COBBLE);
    this.setS(w, sbb, 4, 3, 5, ST_COBBLE); this.setS(w, sbb, 6, 3, 5, ST_COBBLE);
    for (let k = 1; k <= 3; ++k) {
      this.setS(w, sbb, 4, k, 4, ST_COBBLE); this.setS(w, sbb, 6, k, 4, ST_COBBLE);
      this.setS(w, sbb, 4, k, 6, ST_COBBLE); this.setS(w, sbb, 6, k, 6, ST_COBBLE);
    }
    this.setS(w, sbb, 5, 3, 5, ST_TORCH_UP);
    for (let l = 2; l <= 8; ++l) {
      this.setS(w, sbb, 2, 3, l, ST_PLANKS); this.setS(w, sbb, 3, 3, l, ST_PLANKS);
      if (l <= 3 || l >= 7) {
        this.setS(w, sbb, 4, 3, l, ST_PLANKS); this.setS(w, sbb, 5, 3, l, ST_PLANKS); this.setS(w, sbb, 6, 3, l, ST_PLANKS);
      }
      this.setS(w, sbb, 7, 3, l, ST_PLANKS); this.setS(w, sbb, 8, 3, l, ST_PLANKS);
    }
    const lm = ST_LADDER | metaOffset(65, 4, this.face);
    this.setS(w, sbb, 9, 1, 3, lm); this.setS(w, sbb, 9, 2, 3, lm); this.setS(w, sbb, 9, 3, 3, lm);
    if (!this.flags.chest) {
      const p = { x: this.xO(3, 8), y: this.yO(4), z: this.zO(3, 8) };
      if (sbb.isVecInside(p) && (w.get(p.x, p.y, p.z) >> 4) !== 54) {
        this.flags.chest = true;
        const book = bookStack(rand), rolls = 1 + rand.nextInt(4);
        w.set(p.x, p.y, p.z, ST_CHESTN);
        rec.chests.push([p.x, p.y, p.z, genChestLoot(rand, STRONGHOLD_XING, rolls, book)]);
      }
    }
  }
};
Strong.prototype.placeStairs = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 10, 4, true);
  this.strongDoor(w, sbb, c.door, 1, 7, 0);
  this.strongDoor(w, sbb, SD_OPEN, 1, 1, 4);
  const B = (x, y, z, s) => this.setS(w, sbb, x, y, z, s);
  B(2, 6, 1, ST_SBRICK); B(1, 5, 1, ST_SBRICK); B(1, 6, 1, ST_SLAB);
  B(1, 5, 2, ST_SBRICK); B(1, 4, 3, ST_SBRICK); B(1, 5, 3, ST_SLAB);
  B(2, 4, 3, ST_SBRICK); B(3, 3, 3, ST_SBRICK); B(3, 4, 3, ST_SLAB);
  B(3, 3, 2, ST_SBRICK); B(3, 2, 1, ST_SBRICK); B(3, 3, 1, ST_SLAB);
  B(2, 2, 1, ST_SBRICK); B(1, 1, 1, ST_SBRICK); B(1, 2, 1, ST_SLAB);
  B(1, 1, 2, ST_SBRICK); B(1, 1, 3, ST_SLAB);
};
Strong.prototype.placeStairsStraight = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  this.fillStones(w, sbb, rand, 0, 0, 0, 4, 10, 7, true);
  this.strongDoor(w, sbb, c.door, 1, 7, 0);
  this.strongDoor(w, sbb, SD_OPEN, 1, 1, 7);
  const m = ST_CB_ST | metaOffset(67, 2, this.face);
  for (let j = 0; j < 6; ++j) {
    this.setS(w, sbb, 1, 6 - j, 1 + j, m);
    this.setS(w, sbb, 2, 6 - j, 1 + j, m);
    this.setS(w, sbb, 3, 6 - j, 1 + j, m);
    if (j < 5) {
      this.setS(w, sbb, 1, 5 - j, 1 + j, ST_SBRICK);
      this.setS(w, sbb, 2, 5 - j, 1 + j, ST_SBRICK);
      this.setS(w, sbb, 3, 5 - j, 1 + j, ST_SBRICK);
    }
  }
};

Strong.prototype.placeLibrary = function (c, w, sbb, rand, rec) {
  if (this.liquidInBox(w, sbb)) return;
  const big = c.big;
  this.fillStones(w, sbb, rand, 0, 0, 0, 13, big ? 10 : 5, 14, true);
  this.strongDoor(w, sbb, c.door, 4, 1, 0);
  this.fillChance(w, sbb, rand, 0.07, 2, 1, 1, 11, 4, 13, ST_WEB, ST_WEB, false);
  for (let l = 1; l <= 13; ++l) {
    if ((l - 1) % 4 === 0) {
      this.fillBlocks(w, sbb, 1, 1, l, 1, 4, l, ST_PLANKS, ST_PLANKS, false);
      this.fillBlocks(w, sbb, 12, 1, l, 12, 4, l, ST_PLANKS, ST_PLANKS, false);
      this.setS(w, sbb, 2, 3, l, ST_TORCH_UP);
      this.setS(w, sbb, 11, 3, l, ST_TORCH_UP);
      if (big) {
        this.fillBlocks(w, sbb, 1, 6, l, 1, 9, l, ST_PLANKS, ST_PLANKS, false);
        this.fillBlocks(w, sbb, 12, 6, l, 12, 9, l, ST_PLANKS, ST_PLANKS, false);
      }
    } else {
      this.fillBlocks(w, sbb, 1, 1, l, 1, 4, l, ST_BOOK, ST_BOOK, false);
      this.fillBlocks(w, sbb, 12, 1, l, 12, 4, l, ST_BOOK, ST_BOOK, false);
      if (big) {
        this.fillBlocks(w, sbb, 1, 6, l, 1, 9, l, ST_BOOK, ST_BOOK, false);
        this.fillBlocks(w, sbb, 12, 6, l, 12, 9, l, ST_BOOK, ST_BOOK, false);
      }
    }
  }
  for (let k1 = 3; k1 < 12; k1 += 2) {
    this.fillBlocks(w, sbb, 3, 1, k1, 4, 3, k1, ST_BOOK, ST_BOOK, false);
    this.fillBlocks(w, sbb, 6, 1, k1, 7, 3, k1, ST_BOOK, ST_BOOK, false);
    this.fillBlocks(w, sbb, 9, 1, k1, 10, 3, k1, ST_BOOK, ST_BOOK, false);
  }
  if (big) {
    this.fillBlocks(w, sbb, 1, 5, 1, 3, 5, 13, ST_PLANKS, ST_PLANKS, false);
    this.fillBlocks(w, sbb, 10, 5, 1, 12, 5, 13, ST_PLANKS, ST_PLANKS, false);
    this.fillBlocks(w, sbb, 4, 5, 1, 9, 5, 2, ST_PLANKS, ST_PLANKS, false);
    this.fillBlocks(w, sbb, 4, 5, 12, 9, 5, 13, ST_PLANKS, ST_PLANKS, false);
    this.setS(w, sbb, 9, 5, 11, ST_PLANKS); this.setS(w, sbb, 8, 5, 11, ST_PLANKS); this.setS(w, sbb, 9, 5, 10, ST_PLANKS);
    this.fillBlocks(w, sbb, 3, 6, 2, 3, 6, 12, ST_FENCE, ST_FENCE, false);
    this.fillBlocks(w, sbb, 10, 6, 2, 10, 6, 10, ST_FENCE, ST_FENCE, false);
    this.fillBlocks(w, sbb, 4, 6, 2, 9, 6, 2, ST_FENCE, ST_FENCE, false);
    this.fillBlocks(w, sbb, 4, 6, 12, 8, 6, 12, ST_FENCE, ST_FENCE, false);
    this.setS(w, sbb, 9, 6, 11, ST_FENCE); this.setS(w, sbb, 8, 6, 11, ST_FENCE); this.setS(w, sbb, 9, 6, 10, ST_FENCE);
    const lm = ST_LADDER | metaOffset(65, 3, this.face);
    for (let ly = 1; ly <= 7; ++ly) this.setS(w, sbb, 10, ly, 13, lm);
    for (const [fx, fy, fz] of [[6, 9, 7], [7, 9, 7], [6, 8, 7], [7, 8, 7], [6, 7, 7], [7, 7, 7], [5, 7, 7], [8, 7, 7], [6, 7, 6], [6, 7, 8], [7, 7, 6], [7, 7, 8]])
      this.setS(w, sbb, fx, fy, fz, ST_FENCE);
    for (const [tx2, ty, tz] of [[5, 8, 7], [8, 8, 7], [6, 8, 6], [6, 8, 8], [7, 8, 6], [7, 8, 8]])
      this.setS(w, sbb, tx2, ty, tz, ST_TORCH_UP);
  }
  const book1 = { stack: bookStack(rand), wt: 2, mn: 1, mx: 5 };
  this.strongChest(w, sbb, rand, rec, 3, 3, 5, STRONGHOLD_LIB, 1 + rand.nextInt(4), book1);
  if (big) {
    this.setS(w, sbb, 12, 9, 1, 0);
    const book2 = { stack: bookStack(rand), wt: 2, mn: 1, mx: 5 };
    this.strongChest(w, sbb, rand, rec, 12, 8, 1, STRONGHOLD_LIB, 1 + rand.nextInt(4), book2);
  }
};
Strong.prototype.placePortal = function (c, w, sbb, rand, rec) {
  // No liquid guard (verbatim — PortalRoom.addComponentParts skips it).
  this.fillStones(w, sbb, rand, 0, 0, 0, 10, 7, 15, false);
  this.strongDoor(w, sbb, SD_GRATE, 4, 1, 0);
  this.fillStones(w, sbb, rand, 1, 6, 1, 1, 6, 14, false);
  this.fillStones(w, sbb, rand, 9, 6, 1, 9, 6, 14, false);
  this.fillStones(w, sbb, rand, 2, 6, 1, 8, 6, 2, false);
  this.fillStones(w, sbb, rand, 2, 6, 14, 8, 6, 14, false);
  this.fillStones(w, sbb, rand, 1, 1, 1, 2, 1, 4, false);
  this.fillStones(w, sbb, rand, 8, 1, 1, 9, 1, 4, false);
  this.fillBlocks(w, sbb, 1, 1, 1, 1, 1, 3, ST_FLOW_LAVA, ST_FLOW_LAVA, false);
  this.fillBlocks(w, sbb, 9, 1, 1, 9, 1, 3, ST_FLOW_LAVA, ST_FLOW_LAVA, false);
  this.fillStones(w, sbb, rand, 3, 1, 8, 7, 1, 12, false);
  this.fillBlocks(w, sbb, 4, 1, 9, 6, 1, 11, ST_FLOW_LAVA, ST_FLOW_LAVA, false);
  for (let j = 3; j < 14; j += 2) {
    this.fillBlocks(w, sbb, 0, 3, j, 0, 4, j, ST_BARS, ST_BARS, false);
    this.fillBlocks(w, sbb, 10, 3, j, 10, 4, j, ST_BARS, ST_BARS, false);
  }
  for (let k1 = 2; k1 < 9; k1 += 2) {
    this.fillBlocks(w, sbb, k1, 3, 15, k1, 4, 15, ST_BARS, ST_BARS, false);
  }
  this.fillStones(w, sbb, rand, 4, 1, 5, 6, 1, 7, false);
  this.fillStones(w, sbb, rand, 4, 2, 6, 6, 2, 7, false);
  this.fillStones(w, sbb, rand, 4, 3, 7, 6, 3, 7, false);
  const l1 = ST_BR_ST | metaOffset(109, 3, this.face);
  for (let k = 4; k <= 6; ++k) {
    this.setS(w, sbb, k, 1, 4, l1);
    this.setS(w, sbb, k, 2, 5, l1);
    this.setS(w, sbb, k, 3, 6, l1);
  }
  // Frame facings (horizontal indices S0 W1 N2 E3), rotated by coordBaseMode;
  // eye bit 4 on nextFloat() > 0.9 (one draw per frame, verbatim order).
  const f = this.face;
  let i2 = 2, l = 0, i1 = 3, j1 = 1;
  if (f === F.SOUTH) { i2 = 0; l = 2; }
  else if (f === F.WEST) { i2 = 1; l = 3; i1 = 0; j1 = 2; }
  else if (f === F.EAST) { i2 = 3; l = 1; i1 = 0; j1 = 2; }
  const frame = (x, y, z, h) => this.setS(w, sbb, x, y, z, ST_FRAME | h | (rand.nextFloat() > 0.9 ? 4 : 0));
  frame(4, 3, 8, i2); frame(5, 3, 8, i2); frame(6, 3, 8, i2);
  frame(4, 3, 12, l); frame(5, 3, 12, l); frame(6, 3, 12, l);
  frame(3, 3, 9, i1); frame(3, 3, 10, i1); frame(3, 3, 11, i1);
  frame(7, 3, 9, j1); frame(7, 3, 10, j1); frame(7, 3, 11, j1);
  if (!this.flags.sp) {
    const p = { x: this.xO(5, 6), y: this.yO(3), z: this.zO(5, 6) };
    if (sbb.isVecInside(p)) {
      this.flags.sp = true;
      w.set(p.x, p.y, p.z, ST_SPAWNER);
      rec.spawners.push([p.x, p.y, p.z]);
    }
  }
};
// buildComponent dispatch (Stairs/Stairs2/Straight/Prison/ChestCorridor/
// StairsStraight/LeftTurn/RightTurn/RoomCrossing/Crossing/PortalRoom;
// Library + Corridor filler are leaves).
function strongBuild(start, c, comps, rand) {
  switch (c.kind) {
    case 'stairs2': start.forceCls = 'crossing'; strongNextNormal(start, c, comps, rand, 1, 1); break;
    case 'stairs': strongNextNormal(start, c, comps, rand, 1, 1); break;
    case 'straight':
      strongNextNormal(start, c, comps, rand, 1, 1);
      if (c.expandsX) strongNextX(start, c, comps, rand, 1, 2);
      if (c.expandsZ) strongNextZ(start, c, comps, rand, 1, 2);
      break;
    case 'prison': case 'chestcorr': case 'stairsstraight':
      strongNextNormal(start, c, comps, rand, 1, 1); break;
    case 'left':
      if (c.face === F.NORTH || c.face === F.EAST) strongNextX(start, c, comps, rand, 1, 1);
      else strongNextZ(start, c, comps, rand, 1, 1); break;
    case 'right':
      if (c.face === F.NORTH || c.face === F.EAST) strongNextZ(start, c, comps, rand, 1, 1);
      else strongNextX(start, c, comps, rand, 1, 1); break;
    case 'roomxing':
      strongNextNormal(start, c, comps, rand, 4, 1);
      strongNextX(start, c, comps, rand, 1, 4);
      strongNextZ(start, c, comps, rand, 1, 4); break;
    case 'crossing': {
      strongNextNormal(start, c, comps, rand, 5, 1);
      let i = 3, j = 5;
      if (c.face === F.WEST || c.face === F.NORTH) { i = 8 - i; j = 8 - j; }
      if (c.leftLow) strongNextX(start, c, comps, rand, i, 1);
      if (c.leftHigh) strongNextX(start, c, comps, rand, j, 7);
      if (c.rightLow) strongNextZ(start, c, comps, rand, i, 1);
      if (c.rightHigh) strongNextZ(start, c, comps, rand, j, 7);
      break; }
    case 'portal': start.portalRoom = c; break;
    default: break; // library + corridor filler are leaves
  }
}
// MapGenStronghold.Start (verbatim): retry with the SAME walk rand until a
// portal room attaches; updateBoundingBox; markAvailableHeight to 53.
const strongStartCache = new Map();
function strongBuildStart(seedBig, rand, ox, oz) {
  const ck = String(seedBig) + ':strong:' + ox + ',' + oz;
  let st = strongStartCache.get(ck);
  if (st === undefined) {
    for (;;) {
      const start = { ox, oz, weights: strongWeights(), lastWeight: null, forceCls: null, pending: [], comps: [], portalRoom: null, bb: null };
      const fr = rand.nextInt(4);
      const face = fr === 0 ? F.NORTH : fr === 1 ? F.EAST : fr === 2 ? F.SOUTH : F.WEST;
      const c0 = strongNew('stairs2', start, 0, new BBox((ox << 4) + 2, 64, (oz << 4) + 2, (ox << 4) + 6, 74, (oz << 4) + 2), face, { door: SD_OPEN, source: true });
      start.leash = c0.bb;
      start.comps.push(c0);
      strongBuild(start, c0, start.comps, rand);
      while (start.pending.length) {
        const i = rand.nextInt(start.pending.length);
        strongBuild(start, start.pending.splice(i, 1)[0], start.comps, rand);
      }
      let bb = BBox.getNew();
      for (const c of start.comps) bb.expandTo(c.bb);
      start.bb = bb;
      let j = start.bb.getYSize() + 1;
      if (j < 53) j += rand.nextInt(53 - j);
      const k = j - start.bb.maxY;
      start.bb.offset(0, k, 0);
      for (const c of start.comps) c.bb.offset(0, k, 0);
      if (start.portalRoom !== null) { st = start; break; }
    }
    if (strongStartCache.size > 64) strongStartCache.delete(strongStartCache.keys().next().value);
    strongStartCache.set(ck, st);
  }
  return st;
}
// Debug/verification export (mirrors vilAssemble): full assembly for a
// candidate origin with a caller-built walk rand.
export function strongAssemble(seedBig, rand, ox, oz) {
  return strongBuildStart(seedBig, rand, ox, oz);
}
// Populate-phase stronghold pass (MapGenStructure.generateStructure verbatim:
// sizeable starts intersecting the chunk box place components with the
// POPULATE rand, sorted by origin; fresh one-shot flags per place call).
export function structStronghold(ox, oz, seedBig, rnd, get, set, rec, ctx) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const w = { get: (x, y, z) => get(x, y, z), set: (x, y, z, s) => set(x, y, z, s) };
  const chunkBox = new BBox(ox * 16 + 8, 1, oz * 16 + 8, ox * 16 + 23, 512, oz * 16 + 23);
  const starts = [];
  for (let l = ox - RANGE; l <= ox + RANGE; ++l) {
    for (let i1 = oz - RANGE; i1 <= oz + RANGE; ++i1) {
      if (!canSpawnStronghold(ctx, seedBig, l, i1)) continue;
      const ck = String(seedBig) + ':strong:' + l + ',' + i1;
      let st = strongStartCache.get(ck);
      if (st === undefined) {
        const r = new JavaRandom(seed64(
          ((BigInt(l) & M64B) * (j & M64B)) ^
          ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
        r.nextInt(); // recursiveGenerate burn
        st = strongBuildStart(seedBig, r, l, i1);
        if (strongStartCache.size > 4096) strongStartCache.clear();
        strongStartCache.set(ck, st);
      }
      if (st && st.bb.intersectsWith(chunkBox)) starts.push(st);
    }
  }
  starts.sort((a, b) => a.ox - b.ox || a.oz - b.oz);
  for (const st of starts) noteStart(rec, 'minecraft:stronghold', st.ox, st.oz, st.bb);
  for (const st of starts) {
    for (const c of st.comps) {
      if (c.bb.intersectsWith(chunkBox)) { c.flags = {}; strongPlace(c, w, rnd, chunkBox, rec); }
    }
  }
}
function strongPlace(c, w, rnd, sbb, rec) {
  switch (c.kind) {
    case 'straight': return c.placeStraight(c, w, sbb, rnd, rec);
    case 'prison': return c.placePrison(c, w, sbb, rnd, rec);
    case 'left': return c.placeLeft(c, w, sbb, rnd, rec);
    case 'right': return c.placeRight(c, w, sbb, rnd, rec);
    case 'chestcorr': return c.placeChestCorr(c, w, sbb, rnd, rec);
    case 'corridor': return c.placeCorridor(c, w, sbb, rnd, rec);
    case 'crossing': return c.placeCrossing(c, w, sbb, rnd, rec);
    case 'roomxing': return c.placeRoomXing(c, w, sbb, rnd, rec);
    case 'stairs': case 'stairs2': return c.placeStairs(c, w, sbb, rnd, rec);
    case 'stairsstraight': return c.placeStairsStraight(c, w, sbb, rnd, rec);
    case 'library': return c.placeLibrary(c, w, sbb, rnd, rec);
    case 'portal': return c.placePortal(c, w, sbb, rnd, rec);
  }
}

// ---------------------------------------------------------------------------
// S6: ocean monuments (StructureOceanMonumentPieces.java:1-1893 +
// StructureOceanMonument.java:50-122 StartMonument + MapGenOceanMonument
// spacing/salt, verbatim). Monument = 58x23x58 prismarine shell at y39..61
// with a 5x3x5 room graph (layers 0-1 full 5x4, layer 2 partial), wings,
// penthouse, gold core room, 3 elder guardians. curChunk-clipped placement
// with the POPULATE rand; assembly (graph + variant rolls) on the
// Start-reseeded BUILD rand — cached starts hold assembly state only
// (same standing rule as S2-S5; elders re-emit per re-gen, server dedups).
// Owned deltas: isVecInside clip in mcarve openings (vanilla reads the real
// world; ours reads merged base + own-origin overlay — session order
// unknowable, same standing rule as S2/S4/S5); sea level 63 for the carve
// threshold (World.func_181545_F; terrain seaLevel 63); wing int-wrap via
// |0; ambient (non-elder) guardians spawn-gated to monument water via
// worldgen monumentNear (RS-6c; grid math mirrors canSpawnMonument).
// ---------------------------------------------------------------------------
const M_ROUGH = 168 << 4, M_BRICK = (168 << 4) | 1, M_DARK = (168 << 4) | 2;
const M_LANTERN = 169 << 4, M_WATER = 9 << 4, M_SPONGE = (19 << 4) | 1, M_GOLD = 41 << 4;
const SEA_MON = 63;
const FACI = [F.DOWN, F.UP, F.NORTH, F.SOUTH, F.WEST, F.EAST]; // EnumFacing.getIndex order
const FHH = [F.NORTH, F.EAST, F.SOUTH, F.WEST]; // Plane.HORIZONTAL.facings order
// RoomDefinition (verbatim): idx = y*25+z*5+x; n[] linked neighbors,
// c[] open connections; used = claimed by a piece; src = entry/stub anchor.
function monRoomDef(idx) {
  return {
    idx, n: [null, null, null, null, null, null], c: [false, false, false, false, false, false],
    used: false, src: false, mark: 0,
    connFill() { for (let i = 0; i < 6; ++i) this.c[i] = this.n[i] !== null; },
    conn() { let n = 0; for (let i = 0; i < 6; ++i) if (this.c[i]) ++n; return n; },
    reach(m) {
      if (this.src) return true;
      this.mark = m;
      for (let i = 0; i < 6; ++i) {
        if (this.n[i] && this.c[i] && this.n[i].mark !== m && this.n[i].reach(m)) return true;
      }
      return false;
    },
  };
}
function monLink(a, f, b) { a.n[f] = b; b.n[OPP[f]] = a; }
// func_175836_a (verbatim): grid + entry/core/stub claims + shuffle + prune.
function monGraph(R) {
  const A = new Array(75).fill(null);
  const idx = (x, y, z) => y * 25 + z * 5 + x;
  for (let i = 0; i < 5; ++i) for (let j = 0; j < 4; ++j) A[idx(i, 0, j)] = monRoomDef(idx(i, 0, j));
  for (let i = 0; i < 5; ++i) for (let j = 0; j < 4; ++j) A[idx(i, 1, j)] = monRoomDef(idx(i, 1, j));
  for (let j = 1; j < 4; ++j) for (let i = 0; i < 2; ++i) A[idx(j, 2, i)] = monRoomDef(idx(j, 2, i));
  const entry = A[2]; // idx(2,0,0) = field_175823_g
  const DX = [0, 0, 0, 0, -1, 1], DY = [-1, 1, 0, 0, 0, 0], DZ = [0, 0, -1, 1, 0, 0];
  for (let x = 0; x < 5; ++x) for (let z = 0; z < 5; ++z) for (let y = 0; y < 3; ++y) {
    const l4 = idx(x, y, z);
    if (!A[l4]) continue;
    for (let f = 0; f < 6; ++f) {
      const nx = x + DX[f], ny = y + DY[f], nz = z + DZ[f];
      if (nx < 0 || nx >= 5 || nz < 0 || nz >= 5 || ny < 0 || ny >= 3) continue;
      const l1 = idx(nx, ny, nz);
      if (!A[l1]) continue;
      if (nz !== z) monLink(A[l4], OPP[f], A[l1]);
      else monLink(A[l4], f, A[l1]);
    }
  }
  const stubUp = monRoomDef(1003); monLink(A[52], F.UP, stubUp);
  const stubS1 = monRoomDef(1001); monLink(A[25], F.SOUTH, stubS1);
  const stubS2 = monRoomDef(1002); monLink(A[29], F.SOUTH, stubS2);
  stubUp.used = stubS1.used = stubS2.used = true;
  entry.src = true;
  const core = A[idx(R.nextInt(4), 0, 2)];
  core.used = true;
  core.n[F.EAST].used = true;
  core.n[F.NORTH].used = true;
  core.n[F.EAST].n[F.NORTH].used = true;
  core.n[F.UP].used = true;
  core.n[F.EAST].n[F.UP].used = true;
  core.n[F.NORTH].n[F.UP].used = true;
  core.n[F.EAST].n[F.NORTH].n[F.UP].used = true;
  const list = [];
  for (const r of A) if (r) { r.connFill(); list.push(r); }
  stubUp.connFill(); stubS1.connFill(); stubS2.connFill();
  for (let i = list.length; i > 1; --i) {
    const t = R.nextInt(i), tmp = list[i - 1]; list[i - 1] = list[t]; list[t] = tmp;
  }
  let i5 = 1;
  for (const r of list) {
    let j5 = 0, k5 = 0;
    while (j5 < 2 && k5 < 5) {
      ++k5;
      const l5 = R.nextInt(6);
      if (r.c[l5]) {
        const i6 = OPP[l5];
        r.c[l5] = false;
        r.n[l5].c[i6] = false;
        if (r.reach(i5++) && r.n[l5].reach(i5++)) ++j5;
        else { r.c[l5] = true; r.n[l5].c[i6] = true; }
      }
    }
  }
  list.push(stubUp, stubS1, stubS2);
  return { list, entry, core };
}
// Piece bbox (Piece ctor offset switch verbatim).
function monBox(face, idx, sx, sy, sz) {
  const j = idx % 5, k = Math.trunc(idx / 5) % 5, l = Math.trunc(idx / 25);
  let bb;
  if (face !== F.NORTH && face !== F.SOUTH) bb = new BBox(0, 0, 0, sz * 8 - 1, sy * 4 - 1, sx * 8 - 1);
  else bb = new BBox(0, 0, 0, sx * 8 - 1, sy * 4 - 1, sz * 8 - 1);
  if (face === F.NORTH) bb.offset(j * 8, l * 4, -(k + sz) * 8 + 1);
  else if (face === F.SOUTH) bb.offset(j * 8, l * 4, k * 8);
  else if (face === F.WEST) bb.offset(-(k + sz) * 8 + 1, l * 4, j * 8);
  else bb.offset(k * 8, l * 4, j * 8);
  return bb;
}
function monCorner(face, bb, x, y, z) {
  const c = new Comp('t'); c.face = face; c.bb = bb;
  return [c.xO(x, z), c.yO(y), c.zO(x, z)];
}
function monBBox(face, bb, x1, y1, z1, x2, y2, z2) {
  const a = monCorner(face, bb, x1, y1, z1), b = monCorner(face, bb, x2, y2, z2);
  return new BBox(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
    Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2]));
}
class MRoom extends Comp {
  constructor(kind) { super(kind); this.kind = kind; this.rd = null; this.variant = 0; this.side = 0; }
  mfill(w, sbb, x0, y0, z0, x1, y1, z1, s) {
    this.fillBlocks(w, sbb, x0, y0, z0, x1, y1, z1, s, s, false);
  }
  mset(w, sbb, s, x, y, z) { this.setS(w, sbb, x, y, z, s); }
  // func_181655_a: always-replace here; above sea level -> air, else water.
  mcarve(w, sbb, x0, y0, z0, x1, y1, z1) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      if (this.yO(y) >= SEA_MON) this.setS(w, sbb, x, y, z, 0);
      else this.setS(w, sbb, x, y, z, M_WATER);
    }
  }
  // func_175819_a: replace water with the given state.
  mwaterfill(w, sbb, x0, y0, z0, x1, y1, z1, s) {
    for (let y = y0; y <= y1; ++y) for (let x = x0; x <= x1; ++x) for (let z = z0; z <= z1; ++z) {
      if (this.getS(w, x, y, z, sbb) === M_WATER) this.setS(w, sbb, x, y, z, s);
    }
  }
  // func_175821_a: room floor detail (flag = room below opens DOWN).
  mfloor(w, sbb, x, z, flag) {
    if (flag) {
      this.mfill(w, sbb, x + 0, 0, z + 0, x + 2, 0, z + 7, M_ROUGH);
      this.mfill(w, sbb, x + 5, 0, z + 0, x + 7, 0, z + 7, M_ROUGH);
      this.mfill(w, sbb, x + 3, 0, z + 0, x + 4, 0, z + 2, M_ROUGH);
      this.mfill(w, sbb, x + 3, 0, z + 5, x + 4, 0, z + 7, M_ROUGH);
      this.mfill(w, sbb, x + 3, 0, z + 2, x + 4, 0, z + 2, M_BRICK);
      this.mfill(w, sbb, x + 3, 0, z + 5, x + 4, 0, z + 5, M_BRICK);
      this.mfill(w, sbb, x + 2, 0, z + 3, x + 2, 0, z + 4, M_BRICK);
      this.mfill(w, sbb, x + 5, 0, z + 3, x + 5, 0, z + 4, M_BRICK);
    } else {
      this.mfill(w, sbb, x + 0, 0, z + 0, x + 7, 0, z + 7, M_ROUGH);
    }
  }
  // func_175817_a: elder guardian (rides rec.spawns; server spawnElder).
  melder(w, sbb, R, x, y, z, rec) {
    const p = { x: this.xO(x, z), y: this.yO(y), z: this.zO(x, z) };
    if (sbb.isVecInside(p)) rec.spawns.push({ t: 'elder', x: p.x + 0.5, y: p.y, z: p.z + 0.5 });
  }
  // replaceAirAndLiquidDownwards (vanilla sets unclipped past the first cell).
  mreplaceDown(w, sbb, s, x, y, z) {
    const i = this.xO(x, z); let j = this.yO(y); const k = this.zO(x, z);
    if (!sbb.isVecInside({ x: i, y: j, z: k })) return;
    for (;;) {
      const v = w.get(i, j, k);
      const air = !(v > 0), liq = v > 0 && matIsLiquid(v >> 4);
      if ((!air && !liq) || j <= 1) break;
      w.set(i, j, k, s);
      --j;
    }
  }
  // func_175818_a: rotated 2D box test against the chunk box.
  mhit(sbb, x1, z1, x2, z2) {
    const i = this.xO(x1, z1), j = this.zO(x1, z1);
    const k = this.xO(x2, z2), l = this.zO(x2, z2);
    return sbb.intersectsWith(Math.min(i, k), Math.min(j, l), Math.max(i, k), Math.max(j, l));
  }
  dblX(w, sbb, R, rec) {
  let rd = this.rd.n[F.EAST];
  let rd1 = this.rd;
  
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 8, 0, rd.c[F.DOWN]);
    this.mfloor(w, sbb, 0, 0, rd1.c[F.DOWN]);
  }
  
  if (rd1.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 4, 1, 7, 4, 6, M_ROUGH);
  }
  
  if (rd.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 8, 4, 1, 14, 4, 6, M_ROUGH);
  }
  
  this.mfill(w, sbb, 0, 3, 0, 0, 3, 7, M_BRICK);
  this.mfill(w, sbb, 15, 3, 0, 15, 3, 7, M_BRICK);
  this.mfill(w, sbb, 1, 3, 0, 15, 3, 0, M_BRICK);
  this.mfill(w, sbb, 1, 3, 7, 14, 3, 7, M_BRICK);
  this.mfill(w, sbb, 0, 2, 0, 0, 2, 7, M_ROUGH);
  this.mfill(w, sbb, 15, 2, 0, 15, 2, 7, M_ROUGH);
  this.mfill(w, sbb, 1, 2, 0, 15, 2, 0, M_ROUGH);
  this.mfill(w, sbb, 1, 2, 7, 14, 2, 7, M_ROUGH);
  this.mfill(w, sbb, 0, 1, 0, 0, 1, 7, M_BRICK);
  this.mfill(w, sbb, 15, 1, 0, 15, 1, 7, M_BRICK);
  this.mfill(w, sbb, 1, 1, 0, 15, 1, 0, M_BRICK);
  this.mfill(w, sbb, 1, 1, 7, 14, 1, 7, M_BRICK);
  this.mfill(w, sbb, 5, 1, 0, 10, 1, 4, M_BRICK);
  this.mfill(w, sbb, 6, 2, 0, 9, 2, 3, M_ROUGH);
  this.mfill(w, sbb, 5, 3, 0, 10, 3, 4, M_BRICK);
  this.mset(w, sbb, M_LANTERN, 6, 2, 3);
  this.mset(w, sbb, M_LANTERN, 9, 2, 3);
  
  if (rd1.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  if (rd1.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 7, 4, 2, 7);
  }
  
  if (rd1.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 0, 2, 4);
  }
  
  if (rd.c[F.SOUTH]) {
    this.mcarve(w, sbb, 11, 1, 0, 12, 2, 0);
  }
  
  if (rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 11, 1, 7, 12, 2, 7);
  }
  
  if (rd.c[F.EAST]) {
    this.mcarve(w, sbb, 15, 1, 3, 15, 2, 4);
  }
  
  return true;
  }
  dblXY(w, sbb, R, rec) {
  let rd = this.rd.n[F.EAST];
  let rd1 = this.rd;
  let rd2 = rd1.n[F.UP];
  let rd3 = rd.n[F.UP];
  
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 8, 0, rd.c[F.DOWN]);
    this.mfloor(w, sbb, 0, 0, rd1.c[F.DOWN]);
  }
  
  if (rd2.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 8, 1, 7, 8, 6, M_ROUGH);
  }
  
  if (rd3.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 8, 8, 1, 14, 8, 6, M_ROUGH);
  }
  
  for (let i = 1; i <= 7; ++i) {
    let iblockstate = M_BRICK;
    
    if (i == 2 || i == 6) {
      iblockstate = M_ROUGH;
    }
  
  this.mfill(w, sbb, 0, i, 0, 0, i, 7, iblockstate);
  this.mfill(w, sbb, 15, i, 0, 15, i, 7, iblockstate);
  this.mfill(w, sbb, 1, i, 0, 15, i, 0, iblockstate);
  this.mfill(w, sbb, 1, i, 7, 14, i, 7, iblockstate);
  }
  
  this.mfill(w, sbb, 2, 1, 3, 2, 7, 4, M_BRICK);
  this.mfill(w, sbb, 3, 1, 2, 4, 7, 2, M_BRICK);
  this.mfill(w, sbb, 3, 1, 5, 4, 7, 5, M_BRICK);
  this.mfill(w, sbb, 13, 1, 3, 13, 7, 4, M_BRICK);
  this.mfill(w, sbb, 11, 1, 2, 12, 7, 2, M_BRICK);
  this.mfill(w, sbb, 11, 1, 5, 12, 7, 5, M_BRICK);
  this.mfill(w, sbb, 5, 1, 3, 5, 3, 4, M_BRICK);
  this.mfill(w, sbb, 10, 1, 3, 10, 3, 4, M_BRICK);
  this.mfill(w, sbb, 5, 7, 2, 10, 7, 5, M_BRICK);
  this.mfill(w, sbb, 5, 5, 2, 5, 7, 2, M_BRICK);
  this.mfill(w, sbb, 10, 5, 2, 10, 7, 2, M_BRICK);
  this.mfill(w, sbb, 5, 5, 5, 5, 7, 5, M_BRICK);
  this.mfill(w, sbb, 10, 5, 5, 10, 7, 5, M_BRICK);
  this.mset(w, sbb, M_BRICK, 6, 6, 2);
  this.mset(w, sbb, M_BRICK, 9, 6, 2);
  this.mset(w, sbb, M_BRICK, 6, 6, 5);
  this.mset(w, sbb, M_BRICK, 9, 6, 5);
  this.mfill(w, sbb, 5, 4, 3, 6, 4, 4, M_BRICK);
  this.mfill(w, sbb, 9, 4, 3, 10, 4, 4, M_BRICK);
  this.mset(w, sbb, M_LANTERN, 5, 4, 2);
  this.mset(w, sbb, M_LANTERN, 5, 4, 5);
  this.mset(w, sbb, M_LANTERN, 10, 4, 2);
  this.mset(w, sbb, M_LANTERN, 10, 4, 5);
  
  if (rd1.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  if (rd1.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 7, 4, 2, 7);
  }
  
  if (rd1.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 0, 2, 4);
  }
  
  if (rd.c[F.SOUTH]) {
    this.mcarve(w, sbb, 11, 1, 0, 12, 2, 0);
  }
  
  if (rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 11, 1, 7, 12, 2, 7);
  }
  
  if (rd.c[F.EAST]) {
    this.mcarve(w, sbb, 15, 1, 3, 15, 2, 4);
  }
  
  if (rd2.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 5, 0, 4, 6, 0);
  }
  
  if (rd2.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 5, 7, 4, 6, 7);
  }
  
  if (rd2.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 5, 3, 0, 6, 4);
  }
  
  if (rd3.c[F.SOUTH]) {
    this.mcarve(w, sbb, 11, 5, 0, 12, 6, 0);
  }
  
  if (rd3.c[F.NORTH]) {
    this.mcarve(w, sbb, 11, 5, 7, 12, 6, 7);
  }
  
  if (rd3.c[F.EAST]) {
    this.mcarve(w, sbb, 15, 5, 3, 15, 6, 4);
  }
  
  return true;
  }
  dblY(w, sbb, R, rec) {
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 0, 0, this.rd.c[F.DOWN]);
  }
  
  let rd = this.rd.n[F.UP];
  
  if (rd.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 8, 1, 6, 8, 6, M_ROUGH);
  }
  
  this.mfill(w, sbb, 0, 4, 0, 0, 4, 7, M_BRICK);
  this.mfill(w, sbb, 7, 4, 0, 7, 4, 7, M_BRICK);
  this.mfill(w, sbb, 1, 4, 0, 6, 4, 0, M_BRICK);
  this.mfill(w, sbb, 1, 4, 7, 6, 4, 7, M_BRICK);
  this.mfill(w, sbb, 2, 4, 1, 2, 4, 2, M_BRICK);
  this.mfill(w, sbb, 1, 4, 2, 1, 4, 2, M_BRICK);
  this.mfill(w, sbb, 5, 4, 1, 5, 4, 2, M_BRICK);
  this.mfill(w, sbb, 6, 4, 2, 6, 4, 2, M_BRICK);
  this.mfill(w, sbb, 2, 4, 5, 2, 4, 6, M_BRICK);
  this.mfill(w, sbb, 1, 4, 5, 1, 4, 5, M_BRICK);
  this.mfill(w, sbb, 5, 4, 5, 5, 4, 6, M_BRICK);
  this.mfill(w, sbb, 6, 4, 5, 6, 4, 5, M_BRICK);
  let rd1 = this.rd;
  
  for (let i = 1; i <= 5; i += 4) {
    let j = 0;
    
    if (rd1.c[F.SOUTH]) {
      this.mfill(w, sbb, 2, i, j, 2, i + 2, j, M_BRICK);
      this.mfill(w, sbb, 5, i, j, 5, i + 2, j, M_BRICK);
      this.mfill(w, sbb, 3, i + 2, j, 4, i + 2, j, M_BRICK);
    } else {
    this.mfill(w, sbb, 0, i, j, 7, i + 2, j, M_BRICK);
    this.mfill(w, sbb, 0, i + 1, j, 7, i + 1, j, M_ROUGH);
  }
  
  j = 7;
  
  if (rd1.c[F.NORTH]) {
    this.mfill(w, sbb, 2, i, j, 2, i + 2, j, M_BRICK);
    this.mfill(w, sbb, 5, i, j, 5, i + 2, j, M_BRICK);
    this.mfill(w, sbb, 3, i + 2, j, 4, i + 2, j, M_BRICK);
  } else {
  this.mfill(w, sbb, 0, i, j, 7, i + 2, j, M_BRICK);
  this.mfill(w, sbb, 0, i + 1, j, 7, i + 1, j, M_ROUGH);
  }
  
  let k = 0;
  
  if (rd1.c[F.WEST]) {
    this.mfill(w, sbb, k, i, 2, k, i + 2, 2, M_BRICK);
    this.mfill(w, sbb, k, i, 5, k, i + 2, 5, M_BRICK);
    this.mfill(w, sbb, k, i + 2, 3, k, i + 2, 4, M_BRICK);
  } else {
  this.mfill(w, sbb, k, i, 0, k, i + 2, 7, M_BRICK);
  this.mfill(w, sbb, k, i + 1, 0, k, i + 1, 7, M_ROUGH);
  }
  
  k = 7;
  
  if (rd1.c[F.EAST]) {
    this.mfill(w, sbb, k, i, 2, k, i + 2, 2, M_BRICK);
    this.mfill(w, sbb, k, i, 5, k, i + 2, 5, M_BRICK);
    this.mfill(w, sbb, k, i + 2, 3, k, i + 2, 4, M_BRICK);
  } else {
  this.mfill(w, sbb, k, i, 0, k, i + 2, 7, M_BRICK);
  this.mfill(w, sbb, k, i + 1, 0, k, i + 1, 7, M_ROUGH);
  }
  
  rd1 = rd;
  }
  
  return true;
  }
  dblYZ(w, sbb, R, rec) {
  let rd = this.rd.n[F.NORTH];
  let rd1 = this.rd;
  let rd2 = rd.n[F.UP];
  let rd3 = rd1.n[F.UP];
  
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 0, 8, rd.c[F.DOWN]);
    this.mfloor(w, sbb, 0, 0, rd1.c[F.DOWN]);
  }
  
  if (rd3.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 8, 1, 6, 8, 7, M_ROUGH);
  }
  
  if (rd2.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 8, 8, 6, 8, 14, M_ROUGH);
  }
  
  for (let i = 1; i <= 7; ++i) {
    let iblockstate = M_BRICK;
    
    if (i == 2 || i == 6) {
      iblockstate = M_ROUGH;
    }
  
  this.mfill(w, sbb, 0, i, 0, 0, i, 15, iblockstate);
  this.mfill(w, sbb, 7, i, 0, 7, i, 15, iblockstate);
  this.mfill(w, sbb, 1, i, 0, 6, i, 0, iblockstate);
  this.mfill(w, sbb, 1, i, 15, 6, i, 15, iblockstate);
  }
  
  for (let j = 1; j <= 7; ++j) {
    let iblockstate1 = M_DARK;
    
    if (j == 2 || j == 6) {
      iblockstate1 = M_LANTERN;
    }
  
  this.mfill(w, sbb, 3, j, 7, 4, j, 8, iblockstate1);
  }
  
  if (rd1.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  if (rd1.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 1, 3, 7, 2, 4);
  }
  
  if (rd1.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 0, 2, 4);
  }
  
  if (rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 15, 4, 2, 15);
  }
  
  if (rd.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 11, 0, 2, 12);
  }
  
  if (rd.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 1, 11, 7, 2, 12);
  }
  
  if (rd3.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 5, 0, 4, 6, 0);
  }
  
  if (rd3.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 5, 3, 7, 6, 4);
    this.mfill(w, sbb, 5, 4, 2, 6, 4, 5, M_BRICK);
    this.mfill(w, sbb, 6, 1, 2, 6, 3, 2, M_BRICK);
    this.mfill(w, sbb, 6, 1, 5, 6, 3, 5, M_BRICK);
  }
  
  if (rd3.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 5, 3, 0, 6, 4);
    this.mfill(w, sbb, 1, 4, 2, 2, 4, 5, M_BRICK);
    this.mfill(w, sbb, 1, 1, 2, 1, 3, 2, M_BRICK);
    this.mfill(w, sbb, 1, 1, 5, 1, 3, 5, M_BRICK);
  }
  
  if (rd2.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 5, 15, 4, 6, 15);
  }
  
  if (rd2.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 5, 11, 0, 6, 12);
    this.mfill(w, sbb, 1, 4, 10, 2, 4, 13, M_BRICK);
    this.mfill(w, sbb, 1, 1, 10, 1, 3, 10, M_BRICK);
    this.mfill(w, sbb, 1, 1, 13, 1, 3, 13, M_BRICK);
  }
  
  if (rd2.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 5, 11, 7, 6, 12);
    this.mfill(w, sbb, 5, 4, 10, 6, 4, 13, M_BRICK);
    this.mfill(w, sbb, 6, 1, 10, 6, 3, 10, M_BRICK);
    this.mfill(w, sbb, 6, 1, 13, 6, 3, 13, M_BRICK);
  }
  
  return true;
  }
  dblZ(w, sbb, R, rec) {
  let rd = this.rd.n[F.NORTH];
  let rd1 = this.rd;
  
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 0, 8, rd.c[F.DOWN]);
    this.mfloor(w, sbb, 0, 0, rd1.c[F.DOWN]);
  }
  
  if (rd1.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 4, 1, 6, 4, 7, M_ROUGH);
  }
  
  if (rd.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 4, 8, 6, 4, 14, M_ROUGH);
  }
  
  this.mfill(w, sbb, 0, 3, 0, 0, 3, 15, M_BRICK);
  this.mfill(w, sbb, 7, 3, 0, 7, 3, 15, M_BRICK);
  this.mfill(w, sbb, 1, 3, 0, 7, 3, 0, M_BRICK);
  this.mfill(w, sbb, 1, 3, 15, 6, 3, 15, M_BRICK);
  this.mfill(w, sbb, 0, 2, 0, 0, 2, 15, M_ROUGH);
  this.mfill(w, sbb, 7, 2, 0, 7, 2, 15, M_ROUGH);
  this.mfill(w, sbb, 1, 2, 0, 7, 2, 0, M_ROUGH);
  this.mfill(w, sbb, 1, 2, 15, 6, 2, 15, M_ROUGH);
  this.mfill(w, sbb, 0, 1, 0, 0, 1, 15, M_BRICK);
  this.mfill(w, sbb, 7, 1, 0, 7, 1, 15, M_BRICK);
  this.mfill(w, sbb, 1, 1, 0, 7, 1, 0, M_BRICK);
  this.mfill(w, sbb, 1, 1, 15, 6, 1, 15, M_BRICK);
  this.mfill(w, sbb, 1, 1, 1, 1, 1, 2, M_BRICK);
  this.mfill(w, sbb, 6, 1, 1, 6, 1, 2, M_BRICK);
  this.mfill(w, sbb, 1, 3, 1, 1, 3, 2, M_BRICK);
  this.mfill(w, sbb, 6, 3, 1, 6, 3, 2, M_BRICK);
  this.mfill(w, sbb, 1, 1, 13, 1, 1, 14, M_BRICK);
  this.mfill(w, sbb, 6, 1, 13, 6, 1, 14, M_BRICK);
  this.mfill(w, sbb, 1, 3, 13, 1, 3, 14, M_BRICK);
  this.mfill(w, sbb, 6, 3, 13, 6, 3, 14, M_BRICK);
  this.mfill(w, sbb, 2, 1, 6, 2, 3, 6, M_BRICK);
  this.mfill(w, sbb, 5, 1, 6, 5, 3, 6, M_BRICK);
  this.mfill(w, sbb, 2, 1, 9, 2, 3, 9, M_BRICK);
  this.mfill(w, sbb, 5, 1, 9, 5, 3, 9, M_BRICK);
  this.mfill(w, sbb, 3, 2, 6, 4, 2, 6, M_BRICK);
  this.mfill(w, sbb, 3, 2, 9, 4, 2, 9, M_BRICK);
  this.mfill(w, sbb, 2, 2, 7, 2, 2, 8, M_BRICK);
  this.mfill(w, sbb, 5, 2, 7, 5, 2, 8, M_BRICK);
  this.mset(w, sbb, M_LANTERN, 2, 2, 5);
  this.mset(w, sbb, M_LANTERN, 5, 2, 5);
  this.mset(w, sbb, M_LANTERN, 2, 2, 10);
  this.mset(w, sbb, M_LANTERN, 5, 2, 10);
  this.mset(w, sbb, M_BRICK, 2, 3, 5);
  this.mset(w, sbb, M_BRICK, 5, 3, 5);
  this.mset(w, sbb, M_BRICK, 2, 3, 10);
  this.mset(w, sbb, M_BRICK, 5, 3, 10);
  
  if (rd1.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  if (rd1.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 1, 3, 7, 2, 4);
  }
  
  if (rd1.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 0, 2, 4);
  }
  
  if (rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 15, 4, 2, 15);
  }
  
  if (rd.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 11, 0, 2, 12);
  }
  
  if (rd.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 1, 11, 7, 2, 12);
  }
  
  return true;
  }
  entry(w, sbb, R, rec) {
  this.mfill(w, sbb, 0, 3, 0, 2, 3, 7, M_BRICK);
  this.mfill(w, sbb, 5, 3, 0, 7, 3, 7, M_BRICK);
  this.mfill(w, sbb, 0, 2, 0, 1, 2, 7, M_BRICK);
  this.mfill(w, sbb, 6, 2, 0, 7, 2, 7, M_BRICK);
  this.mfill(w, sbb, 0, 1, 0, 0, 1, 7, M_BRICK);
  this.mfill(w, sbb, 7, 1, 0, 7, 1, 7, M_BRICK);
  this.mfill(w, sbb, 0, 1, 7, 7, 3, 7, M_BRICK);
  this.mfill(w, sbb, 1, 1, 0, 2, 3, 0, M_BRICK);
  this.mfill(w, sbb, 5, 1, 0, 6, 3, 0, M_BRICK);
  
  if (this.rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 7, 4, 2, 7);
  }
  
  if (this.rd.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 1, 2, 4);
  }
  
  if (this.rd.c[F.EAST]) {
    this.mcarve(w, sbb, 6, 1, 3, 7, 2, 4);
  }
  
  return true;
  }
  core(w, sbb, R, rec) {
  this.mwaterfill(w, sbb, 1, 8, 0, 14, 8, 14, M_ROUGH);
  let i = 7;
  let iblockstate = M_BRICK;
  this.mfill(w, sbb, 0, i, 0, 0, i, 15, iblockstate);
  this.mfill(w, sbb, 15, i, 0, 15, i, 15, iblockstate);
  this.mfill(w, sbb, 1, i, 0, 15, i, 0, iblockstate);
  this.mfill(w, sbb, 1, i, 15, 14, i, 15, iblockstate);
  
  for (i = 1; i <= 6; ++i) {
    iblockstate = M_BRICK;
    
    if (i == 2 || i == 6) {
      iblockstate = M_ROUGH;
    }
  
  for (let j = 0; j <= 15; j += 15) {
    this.mfill(w, sbb, j, i, 0, j, i, 1, iblockstate);
    this.mfill(w, sbb, j, i, 6, j, i, 9, iblockstate);
    this.mfill(w, sbb, j, i, 14, j, i, 15, iblockstate);
  }
  
  this.mfill(w, sbb, 1, i, 0, 1, i, 0, iblockstate);
  this.mfill(w, sbb, 6, i, 0, 9, i, 0, iblockstate);
  this.mfill(w, sbb, 14, i, 0, 14, i, 0, iblockstate);
  this.mfill(w, sbb, 1, i, 15, 14, i, 15, iblockstate);
  }
  
  this.mfill(w, sbb, 6, 3, 6, 9, 6, 9, M_DARK);
  this.mfill(w, sbb, 7, 4, 7, 8, 5, 8, M_GOLD);
  
  for (i = 3; i <= 6; i += 3) {
    for (let k = 6; k <= 9; k += 3) {
      this.mset(w, sbb, M_LANTERN, k, i, 6);
      this.mset(w, sbb, M_LANTERN, k, i, 9);
    }
  }
  
  this.mfill(w, sbb, 5, 1, 6, 5, 2, 6, M_BRICK);
  this.mfill(w, sbb, 5, 1, 9, 5, 2, 9, M_BRICK);
  this.mfill(w, sbb, 10, 1, 6, 10, 2, 6, M_BRICK);
  this.mfill(w, sbb, 10, 1, 9, 10, 2, 9, M_BRICK);
  this.mfill(w, sbb, 6, 1, 5, 6, 2, 5, M_BRICK);
  this.mfill(w, sbb, 9, 1, 5, 9, 2, 5, M_BRICK);
  this.mfill(w, sbb, 6, 1, 10, 6, 2, 10, M_BRICK);
  this.mfill(w, sbb, 9, 1, 10, 9, 2, 10, M_BRICK);
  this.mfill(w, sbb, 5, 2, 5, 5, 6, 5, M_BRICK);
  this.mfill(w, sbb, 5, 2, 10, 5, 6, 10, M_BRICK);
  this.mfill(w, sbb, 10, 2, 5, 10, 6, 5, M_BRICK);
  this.mfill(w, sbb, 10, 2, 10, 10, 6, 10, M_BRICK);
  this.mfill(w, sbb, 5, 7, 1, 5, 7, 6, M_BRICK);
  this.mfill(w, sbb, 10, 7, 1, 10, 7, 6, M_BRICK);
  this.mfill(w, sbb, 5, 7, 9, 5, 7, 14, M_BRICK);
  this.mfill(w, sbb, 10, 7, 9, 10, 7, 14, M_BRICK);
  this.mfill(w, sbb, 1, 7, 5, 6, 7, 5, M_BRICK);
  this.mfill(w, sbb, 1, 7, 10, 6, 7, 10, M_BRICK);
  this.mfill(w, sbb, 9, 7, 5, 14, 7, 5, M_BRICK);
  this.mfill(w, sbb, 9, 7, 10, 14, 7, 10, M_BRICK);
  this.mfill(w, sbb, 2, 1, 2, 2, 1, 3, M_BRICK);
  this.mfill(w, sbb, 3, 1, 2, 3, 1, 2, M_BRICK);
  this.mfill(w, sbb, 13, 1, 2, 13, 1, 3, M_BRICK);
  this.mfill(w, sbb, 12, 1, 2, 12, 1, 2, M_BRICK);
  this.mfill(w, sbb, 2, 1, 12, 2, 1, 13, M_BRICK);
  this.mfill(w, sbb, 3, 1, 13, 3, 1, 13, M_BRICK);
  this.mfill(w, sbb, 13, 1, 12, 13, 1, 13, M_BRICK);
  this.mfill(w, sbb, 12, 1, 13, 12, 1, 13, M_BRICK);
  return true;
  }
  pent(w, sbb, R, rec) {
  this.mfill(w, sbb, 2, -1, 2, 11, -1, 11, M_BRICK);
  this.mfill(w, sbb, 0, -1, 0, 1, -1, 11, M_ROUGH);
  this.mfill(w, sbb, 12, -1, 0, 13, -1, 11, M_ROUGH);
  this.mfill(w, sbb, 2, -1, 0, 11, -1, 1, M_ROUGH);
  this.mfill(w, sbb, 2, -1, 12, 11, -1, 13, M_ROUGH);
  this.mfill(w, sbb, 0, 0, 0, 0, 0, 13, M_BRICK);
  this.mfill(w, sbb, 13, 0, 0, 13, 0, 13, M_BRICK);
  this.mfill(w, sbb, 1, 0, 0, 12, 0, 0, M_BRICK);
  this.mfill(w, sbb, 1, 0, 13, 12, 0, 13, M_BRICK);
  
  for (let i = 2; i <= 11; i += 3) {
    this.mset(w, sbb, M_LANTERN, 0, 0, i);
    this.mset(w, sbb, M_LANTERN, 13, 0, i);
    this.mset(w, sbb, M_LANTERN, i, 0, 0);
  }
  
  this.mfill(w, sbb, 2, 0, 3, 4, 0, 9, M_BRICK);
  this.mfill(w, sbb, 9, 0, 3, 11, 0, 9, M_BRICK);
  this.mfill(w, sbb, 4, 0, 9, 9, 0, 11, M_BRICK);
  this.mset(w, sbb, M_BRICK, 5, 0, 8);
  this.mset(w, sbb, M_BRICK, 8, 0, 8);
  this.mset(w, sbb, M_BRICK, 10, 0, 10);
  this.mset(w, sbb, M_BRICK, 3, 0, 10);
  this.mfill(w, sbb, 3, 0, 3, 3, 0, 7, M_DARK);
  this.mfill(w, sbb, 10, 0, 3, 10, 0, 7, M_DARK);
  this.mfill(w, sbb, 6, 0, 10, 7, 0, 10, M_DARK);
  let l = 3;
  
  for (let j = 0; j < 2; ++j) {
    for (let k = 2; k <= 8; k += 3) {
      this.mfill(w, sbb, l, 0, k, l, 2, k, M_BRICK);
    }
  
  l = 10;
  }
  
  this.mfill(w, sbb, 5, 0, 10, 5, 2, 10, M_BRICK);
  this.mfill(w, sbb, 8, 0, 10, 8, 2, 10, M_BRICK);
  this.mfill(w, sbb, 6, -1, 7, 7, -1, 8, M_DARK);
  this.mcarve(w, sbb, 6, -1, 3, 7, -1, 4);
  this.melder(w, sbb, R, 6, 1, 6, rec);
  return true;
  }
  simple(w, sbb, R, rec) {
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 0, 0, this.rd.c[F.DOWN]);
  }
  
  if (this.rd.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 4, 1, 6, 4, 6, M_ROUGH);
  }
  
  let flag = this.variant != 0 && R.nextBoolean() && !this.rd.c[F.DOWN] && !this.rd.c[F.UP] && this.rd.conn() > 1;
  
  if (this.variant == 0) {
    this.mfill(w, sbb, 0, 1, 0, 2, 1, 2, M_BRICK);
    this.mfill(w, sbb, 0, 3, 0, 2, 3, 2, M_BRICK);
    this.mfill(w, sbb, 0, 2, 0, 0, 2, 2, M_ROUGH);
    this.mfill(w, sbb, 1, 2, 0, 2, 2, 0, M_ROUGH);
    this.mset(w, sbb, M_LANTERN, 1, 2, 1);
    this.mfill(w, sbb, 5, 1, 0, 7, 1, 2, M_BRICK);
    this.mfill(w, sbb, 5, 3, 0, 7, 3, 2, M_BRICK);
    this.mfill(w, sbb, 7, 2, 0, 7, 2, 2, M_ROUGH);
    this.mfill(w, sbb, 5, 2, 0, 6, 2, 0, M_ROUGH);
    this.mset(w, sbb, M_LANTERN, 6, 2, 1);
    this.mfill(w, sbb, 0, 1, 5, 2, 1, 7, M_BRICK);
    this.mfill(w, sbb, 0, 3, 5, 2, 3, 7, M_BRICK);
    this.mfill(w, sbb, 0, 2, 5, 0, 2, 7, M_ROUGH);
    this.mfill(w, sbb, 1, 2, 7, 2, 2, 7, M_ROUGH);
    this.mset(w, sbb, M_LANTERN, 1, 2, 6);
    this.mfill(w, sbb, 5, 1, 5, 7, 1, 7, M_BRICK);
    this.mfill(w, sbb, 5, 3, 5, 7, 3, 7, M_BRICK);
    this.mfill(w, sbb, 7, 2, 5, 7, 2, 7, M_ROUGH);
    this.mfill(w, sbb, 5, 2, 7, 6, 2, 7, M_ROUGH);
    this.mset(w, sbb, M_LANTERN, 6, 2, 6);
    
    if (this.rd.c[F.SOUTH]) {
      this.mfill(w, sbb, 3, 3, 0, 4, 3, 0, M_BRICK);
    } else {
    this.mfill(w, sbb, 3, 3, 0, 4, 3, 1, M_BRICK);
    this.mfill(w, sbb, 3, 2, 0, 4, 2, 0, M_ROUGH);
    this.mfill(w, sbb, 3, 1, 0, 4, 1, 1, M_BRICK);
  }
  
  if (this.rd.c[F.NORTH]) {
    this.mfill(w, sbb, 3, 3, 7, 4, 3, 7, M_BRICK);
  } else {
  this.mfill(w, sbb, 3, 3, 6, 4, 3, 7, M_BRICK);
  this.mfill(w, sbb, 3, 2, 7, 4, 2, 7, M_ROUGH);
  this.mfill(w, sbb, 3, 1, 6, 4, 1, 7, M_BRICK);
  }
  
  if (this.rd.c[F.WEST]) {
    this.mfill(w, sbb, 0, 3, 3, 0, 3, 4, M_BRICK);
  } else {
  this.mfill(w, sbb, 0, 3, 3, 1, 3, 4, M_BRICK);
  this.mfill(w, sbb, 0, 2, 3, 0, 2, 4, M_ROUGH);
  this.mfill(w, sbb, 0, 1, 3, 1, 1, 4, M_BRICK);
  }
  
  if (this.rd.c[F.EAST]) {
    this.mfill(w, sbb, 7, 3, 3, 7, 3, 4, M_BRICK);
  } else {
  this.mfill(w, sbb, 6, 3, 3, 7, 3, 4, M_BRICK);
  this.mfill(w, sbb, 7, 2, 3, 7, 2, 4, M_ROUGH);
  this.mfill(w, sbb, 6, 1, 3, 7, 1, 4, M_BRICK);
  }
  } else if (this.variant == 1) {
  this.mfill(w, sbb, 2, 1, 2, 2, 3, 2, M_BRICK);
  this.mfill(w, sbb, 2, 1, 5, 2, 3, 5, M_BRICK);
  this.mfill(w, sbb, 5, 1, 5, 5, 3, 5, M_BRICK);
  this.mfill(w, sbb, 5, 1, 2, 5, 3, 2, M_BRICK);
  this.mset(w, sbb, M_LANTERN, 2, 2, 2);
  this.mset(w, sbb, M_LANTERN, 2, 2, 5);
  this.mset(w, sbb, M_LANTERN, 5, 2, 5);
  this.mset(w, sbb, M_LANTERN, 5, 2, 2);
  this.mfill(w, sbb, 0, 1, 0, 1, 3, 0, M_BRICK);
  this.mfill(w, sbb, 0, 1, 1, 0, 3, 1, M_BRICK);
  this.mfill(w, sbb, 0, 1, 7, 1, 3, 7, M_BRICK);
  this.mfill(w, sbb, 0, 1, 6, 0, 3, 6, M_BRICK);
  this.mfill(w, sbb, 6, 1, 7, 7, 3, 7, M_BRICK);
  this.mfill(w, sbb, 7, 1, 6, 7, 3, 6, M_BRICK);
  this.mfill(w, sbb, 6, 1, 0, 7, 3, 0, M_BRICK);
  this.mfill(w, sbb, 7, 1, 1, 7, 3, 1, M_BRICK);
  this.mset(w, sbb, M_ROUGH, 1, 2, 0);
  this.mset(w, sbb, M_ROUGH, 0, 2, 1);
  this.mset(w, sbb, M_ROUGH, 1, 2, 7);
  this.mset(w, sbb, M_ROUGH, 0, 2, 6);
  this.mset(w, sbb, M_ROUGH, 6, 2, 7);
  this.mset(w, sbb, M_ROUGH, 7, 2, 6);
  this.mset(w, sbb, M_ROUGH, 6, 2, 0);
  this.mset(w, sbb, M_ROUGH, 7, 2, 1);
  
  if (!this.rd.c[F.SOUTH]) {
    this.mfill(w, sbb, 1, 3, 0, 6, 3, 0, M_BRICK);
    this.mfill(w, sbb, 1, 2, 0, 6, 2, 0, M_ROUGH);
    this.mfill(w, sbb, 1, 1, 0, 6, 1, 0, M_BRICK);
  }
  
  if (!this.rd.c[F.NORTH]) {
    this.mfill(w, sbb, 1, 3, 7, 6, 3, 7, M_BRICK);
    this.mfill(w, sbb, 1, 2, 7, 6, 2, 7, M_ROUGH);
    this.mfill(w, sbb, 1, 1, 7, 6, 1, 7, M_BRICK);
  }
  
  if (!this.rd.c[F.WEST]) {
    this.mfill(w, sbb, 0, 3, 1, 0, 3, 6, M_BRICK);
    this.mfill(w, sbb, 0, 2, 1, 0, 2, 6, M_ROUGH);
    this.mfill(w, sbb, 0, 1, 1, 0, 1, 6, M_BRICK);
  }
  
  if (!this.rd.c[F.EAST]) {
    this.mfill(w, sbb, 7, 3, 1, 7, 3, 6, M_BRICK);
    this.mfill(w, sbb, 7, 2, 1, 7, 2, 6, M_ROUGH);
    this.mfill(w, sbb, 7, 1, 1, 7, 1, 6, M_BRICK);
  }
  } else if (this.variant == 2) {
  this.mfill(w, sbb, 0, 1, 0, 0, 1, 7, M_BRICK);
  this.mfill(w, sbb, 7, 1, 0, 7, 1, 7, M_BRICK);
  this.mfill(w, sbb, 1, 1, 0, 6, 1, 0, M_BRICK);
  this.mfill(w, sbb, 1, 1, 7, 6, 1, 7, M_BRICK);
  this.mfill(w, sbb, 0, 2, 0, 0, 2, 7, M_DARK);
  this.mfill(w, sbb, 7, 2, 0, 7, 2, 7, M_DARK);
  this.mfill(w, sbb, 1, 2, 0, 6, 2, 0, M_DARK);
  this.mfill(w, sbb, 1, 2, 7, 6, 2, 7, M_DARK);
  this.mfill(w, sbb, 0, 3, 0, 0, 3, 7, M_BRICK);
  this.mfill(w, sbb, 7, 3, 0, 7, 3, 7, M_BRICK);
  this.mfill(w, sbb, 1, 3, 0, 6, 3, 0, M_BRICK);
  this.mfill(w, sbb, 1, 3, 7, 6, 3, 7, M_BRICK);
  this.mfill(w, sbb, 0, 1, 3, 0, 2, 4, M_DARK);
  this.mfill(w, sbb, 7, 1, 3, 7, 2, 4, M_DARK);
  this.mfill(w, sbb, 3, 1, 0, 4, 2, 0, M_DARK);
  this.mfill(w, sbb, 3, 1, 7, 4, 2, 7, M_DARK);
  
  if (this.rd.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  if (this.rd.c[F.NORTH]) {
    this.mcarve(w, sbb, 3, 1, 7, 4, 2, 7);
  }
  
  if (this.rd.c[F.WEST]) {
    this.mcarve(w, sbb, 0, 1, 3, 0, 2, 4);
  }
  
  if (this.rd.c[F.EAST]) {
    this.mcarve(w, sbb, 7, 1, 3, 7, 2, 4);
  }
  }
  
  if (flag) {
    this.mfill(w, sbb, 3, 1, 3, 4, 1, 4, M_BRICK);
    this.mfill(w, sbb, 3, 2, 3, 4, 2, 4, M_ROUGH);
    this.mfill(w, sbb, 3, 3, 3, 4, 3, 4, M_BRICK);
  }
  
  return true;
  }
  simpleTop(w, sbb, R, rec) {
  if (Math.trunc(this.rd.idx / 25) > 0) {
    this.mfloor(w, sbb, 0, 0, this.rd.c[F.DOWN]);
  }
  
  if (this.rd.n[F.UP] == null) {
    this.mwaterfill(w, sbb, 1, 4, 1, 6, 4, 6, M_ROUGH);
  }
  
  for (let i = 1; i <= 6; ++i) {
    for (let j = 1; j <= 6; ++j) {
      if (R.nextInt(3) != 0) {
        let k = 2 + (R.nextInt(4) == 0 ? 0 : 1);
        this.mfill(w, sbb, i, k, j, i, 3, j, M_SPONGE);
      }
  }
  }
  
  this.mfill(w, sbb, 0, 1, 0, 0, 1, 7, M_BRICK);
  this.mfill(w, sbb, 7, 1, 0, 7, 1, 7, M_BRICK);
  this.mfill(w, sbb, 1, 1, 0, 6, 1, 0, M_BRICK);
  this.mfill(w, sbb, 1, 1, 7, 6, 1, 7, M_BRICK);
  this.mfill(w, sbb, 0, 2, 0, 0, 2, 7, M_DARK);
  this.mfill(w, sbb, 7, 2, 0, 7, 2, 7, M_DARK);
  this.mfill(w, sbb, 1, 2, 0, 6, 2, 0, M_DARK);
  this.mfill(w, sbb, 1, 2, 7, 6, 2, 7, M_DARK);
  this.mfill(w, sbb, 0, 3, 0, 0, 3, 7, M_BRICK);
  this.mfill(w, sbb, 7, 3, 0, 7, 3, 7, M_BRICK);
  this.mfill(w, sbb, 1, 3, 0, 6, 3, 0, M_BRICK);
  this.mfill(w, sbb, 1, 3, 7, 6, 3, 7, M_BRICK);
  this.mfill(w, sbb, 0, 1, 3, 0, 2, 4, M_DARK);
  this.mfill(w, sbb, 7, 1, 3, 7, 2, 4, M_DARK);
  this.mfill(w, sbb, 3, 1, 0, 4, 2, 0, M_DARK);
  this.mfill(w, sbb, 3, 1, 7, 4, 2, 7, M_DARK);
  
  if (this.rd.c[F.SOUTH]) {
    this.mcarve(w, sbb, 3, 1, 0, 4, 2, 0);
  }
  
  return true;
  }
  wing(w, sbb, R, rec) {
  if (this.side == 0) {
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, 10 - i, 3 - i, 20 - i, 12 + i, 3 - i, 20, M_BRICK);
    }
  
  this.mfill(w, sbb, 7, 0, 6, 15, 0, 16, M_BRICK);
  this.mfill(w, sbb, 6, 0, 6, 6, 3, 20, M_BRICK);
  this.mfill(w, sbb, 16, 0, 6, 16, 3, 20, M_BRICK);
  this.mfill(w, sbb, 7, 1, 7, 7, 1, 20, M_BRICK);
  this.mfill(w, sbb, 15, 1, 7, 15, 1, 20, M_BRICK);
  this.mfill(w, sbb, 7, 1, 6, 9, 3, 6, M_BRICK);
  this.mfill(w, sbb, 13, 1, 6, 15, 3, 6, M_BRICK);
  this.mfill(w, sbb, 8, 1, 7, 9, 1, 7, M_BRICK);
  this.mfill(w, sbb, 13, 1, 7, 14, 1, 7, M_BRICK);
  this.mfill(w, sbb, 9, 0, 5, 13, 0, 5, M_BRICK);
  this.mfill(w, sbb, 10, 0, 7, 12, 0, 7, M_DARK);
  this.mfill(w, sbb, 8, 0, 10, 8, 0, 12, M_DARK);
  this.mfill(w, sbb, 14, 0, 10, 14, 0, 12, M_DARK);
  
  for (let i1 = 18; i1 >= 7; i1 -= 3) {
    this.mset(w, sbb, M_LANTERN, 6, 3, i1);
    this.mset(w, sbb, M_LANTERN, 16, 3, i1);
  }
  
  this.mset(w, sbb, M_LANTERN, 10, 0, 10);
  this.mset(w, sbb, M_LANTERN, 12, 0, 10);
  this.mset(w, sbb, M_LANTERN, 10, 0, 12);
  this.mset(w, sbb, M_LANTERN, 12, 0, 12);
  this.mset(w, sbb, M_LANTERN, 8, 3, 6);
  this.mset(w, sbb, M_LANTERN, 14, 3, 6);
  this.mset(w, sbb, M_BRICK, 4, 2, 4);
  this.mset(w, sbb, M_LANTERN, 4, 1, 4);
  this.mset(w, sbb, M_BRICK, 4, 0, 4);
  this.mset(w, sbb, M_BRICK, 18, 2, 4);
  this.mset(w, sbb, M_LANTERN, 18, 1, 4);
  this.mset(w, sbb, M_BRICK, 18, 0, 4);
  this.mset(w, sbb, M_BRICK, 4, 2, 18);
  this.mset(w, sbb, M_LANTERN, 4, 1, 18);
  this.mset(w, sbb, M_BRICK, 4, 0, 18);
  this.mset(w, sbb, M_BRICK, 18, 2, 18);
  this.mset(w, sbb, M_LANTERN, 18, 1, 18);
  this.mset(w, sbb, M_BRICK, 18, 0, 18);
  this.mset(w, sbb, M_BRICK, 9, 7, 20);
  this.mset(w, sbb, M_BRICK, 13, 7, 20);
  this.mfill(w, sbb, 6, 0, 21, 7, 4, 21, M_BRICK);
  this.mfill(w, sbb, 15, 0, 21, 16, 4, 21, M_BRICK);
  this.melder(w, sbb, R, 11, 2, 16, rec);
  } else if (this.side == 1) {
  this.mfill(w, sbb, 9, 3, 18, 13, 3, 20, M_BRICK);
  this.mfill(w, sbb, 9, 0, 18, 9, 2, 18, M_BRICK);
  this.mfill(w, sbb, 13, 0, 18, 13, 2, 18, M_BRICK);
  let j1 = 9;
  let j = 20;
  let k = 5;
  
  for (let l = 0; l < 2; ++l) {
    this.mset(w, sbb, M_BRICK, j1, k + 1, j);
    this.mset(w, sbb, M_LANTERN, j1, k, j);
    this.mset(w, sbb, M_BRICK, j1, k - 1, j);
    j1 = 13;
  }
  
  this.mfill(w, sbb, 7, 3, 7, 15, 3, 14, M_BRICK);
  j1 = 10;
  
  for (let k1 = 0; k1 < 2; ++k1) {
    this.mfill(w, sbb, j1, 0, 10, j1, 6, 10, M_BRICK);
    this.mfill(w, sbb, j1, 0, 12, j1, 6, 12, M_BRICK);
    this.mset(w, sbb, M_LANTERN, j1, 0, 10);
    this.mset(w, sbb, M_LANTERN, j1, 0, 12);
    this.mset(w, sbb, M_LANTERN, j1, 4, 10);
    this.mset(w, sbb, M_LANTERN, j1, 4, 12);
    j1 = 12;
  }
  
  j1 = 8;
  
  for (let l1 = 0; l1 < 2; ++l1) {
    this.mfill(w, sbb, j1, 0, 7, j1, 2, 7, M_BRICK);
    this.mfill(w, sbb, j1, 0, 14, j1, 2, 14, M_BRICK);
    j1 = 14;
  }
  
  this.mfill(w, sbb, 8, 3, 8, 8, 3, 13, M_DARK);
  this.mfill(w, sbb, 14, 3, 8, 14, 3, 13, M_DARK);
  this.melder(w, sbb, R, 11, 5, 13, rec);
  }
  
  return true;
  }
}
function monRoom(kind, face, rd, sx, sy, sz, variant) {
  const c = new MRoom(kind);
  c.face = face; c.rd = rd;
  c.bb = monBox(face, rd.idx, sx, sy, sz);
  if (variant !== undefined) c.variant = variant;
  return c;
}
// Fit helpers (order: XY, YZ, Z, X, Y, Top, Simple).
function fitXY(face, r) {
  if (r.c[F.EAST] && !r.n[F.EAST].used && r.c[F.UP] && !r.n[F.UP].used) {
    const e = r.n[F.EAST];
    if (e.c[F.UP] && !e.n[F.UP].used) {
      r.used = e.used = true; r.n[F.UP].used = true; e.n[F.UP].used = true;
      return monRoom('dblXY', face, r, 2, 2, 1);
    }
  }
  return null;
}
function fitYZ(face, r) {
  if (r.c[F.NORTH] && !r.n[F.NORTH].used && r.c[F.UP] && !r.n[F.UP].used) {
    const n = r.n[F.NORTH];
    if (n.c[F.UP] && !n.n[F.UP].used) {
      r.used = n.used = true; r.n[F.UP].used = true; n.n[F.UP].used = true;
      return monRoom('dblYZ', face, r, 1, 2, 2);
    }
  }
  return null;
}
function fitZ(face, r) {
  if (r.c[F.NORTH] && !r.n[F.NORTH].used) {
    let b = r;
    if (!r.c[F.NORTH] || r.n[F.NORTH].used) b = r.n[F.SOUTH];
    b.used = true; b.n[F.NORTH].used = true;
    return monRoom('dblZ', face, b, 1, 1, 2);
  }
  return null;
}
function fitX(face, r) {
  if (r.c[F.EAST] && !r.n[F.EAST].used) {
    r.used = true; r.n[F.EAST].used = true;
    return monRoom('dblX', face, r, 2, 1, 1);
  }
  return null;
}
function fitY(face, r) {
  if (r.c[F.UP] && !r.n[F.UP].used) {
    r.used = true; r.n[F.UP].used = true;
    return monRoom('dblY', face, r, 1, 2, 1);
  }
  return null;
}
function fitTop(face, r) {
  if (!r.c[F.WEST] && !r.c[F.EAST] && !r.c[F.NORTH] && !r.c[F.SOUTH] && !r.c[F.UP]) {
    r.used = true;
    return monRoom('simpleTop', face, r, 1, 1, 1);
  }
  return null;
}
function fitSimple(face, r, R) {
  r.used = true;
  return monRoom('simple', face, r, 1, 1, 1, R.nextInt(3));
}
function monFit(face, r, R) {
  return fitXY(face, r) || fitYZ(face, r) || fitZ(face, r) || fitX(face, r) ||
    fitY(face, r) || fitTop(face, r) || fitSimple(face, r, R);
}
function monPlace(c, w, sbb, R, rec) {
  switch (c.kind) {
    case 'dblX': return c.dblX(w, sbb, R, rec);
    case 'dblXY': return c.dblXY(w, sbb, R, rec);
    case 'dblY': return c.dblY(w, sbb, R, rec);
    case 'dblYZ': return c.dblYZ(w, sbb, R, rec);
    case 'dblZ': return c.dblZ(w, sbb, R, rec);
    case 'entry': return c.entry(w, sbb, R, rec);
    case 'core': return c.core(w, sbb, R, rec);
    case 'pent': return c.pent(w, sbb, R, rec);
    case 'simple': return c.simple(w, sbb, R, rec);
    case 'simpleTop': return c.simpleTop(w, sbb, R, rec);
    case 'wing': return c.wing(w, sbb, R, rec);
  }
}
class MonBuilding extends MRoom {
  constructor(face, ox, oz, R) {
    super('monument');
    this.face = face;
    this.ox = Math.floor((ox + 29 - 8) / 16); this.oz = Math.floor((oz + 29 - 8) / 16);
    this.bb = new BBox(ox, 39, oz, ox + 57, 61, oz + 57);
    const g = monGraph(R);
    g.entry.used = true;
    this.pieces = [
      monRoom('entry', face, g.entry, 1, 1, 1),
      monRoom('core', face, g.core, 2, 2, 2),
    ];
    for (const r of g.list) {
      if (!r.used && r.idx < 75) {
        const p = monFit(face, r, R);
        if (p) this.pieces.push(p);
      }
    }
    const k = this.xO(9, 22), l = this.zO(9, 22);
    for (const p of this.pieces) p.bb.offset(k, 39, l);
    const b1 = monBBox(face, this.bb, 1, 1, 1, 23, 8, 21);
    const b2 = monBBox(face, this.bb, 34, 1, 1, 56, 8, 21);
    const b3 = monBBox(face, this.bb, 22, 13, 22, 35, 17, 35);
    let wi = R.nextInt();
    const w1 = new MRoom('wing'); w1.face = face; w1.bb = b1; w1.side = wi & 1; wi = (wi + 1) | 0;
    const w2 = new MRoom('wing'); w2.face = face; w2.bb = b2; w2.side = wi & 1; wi = (wi + 1) | 0;
    const ph = new MRoom('pent'); ph.face = face; ph.bb = b3;
    this.pieces.push(w1, w2, ph);
  }
  shell(w, sbb, R, rec) {
    const i = 64 - this.bb.minY;
    this.mcarve(w, sbb, 0, 0, 0, 58, i, 58);
    this.buildA(false, 0, w, sbb, R, rec);
    this.buildA(true, 33, w, sbb, R, rec);
    this.buildB(w, sbb, R, rec);
    this.buildC(w, sbb, R, rec);
    this.buildD(w, sbb, R, rec);
    this.buildE(w, sbb, R, rec);
    this.buildF(w, sbb, R, rec);
    this.buildG(w, sbb, R, rec);
    for (let j = 0; j < 7; ++j) {
      let k = 0;
      while (k < 7) {
        if (k === 0 && j === 3) k = 6;
        const l = j * 9, i1 = k * 9;
        for (let j1 = 0; j1 < 4; ++j1) for (let k1 = 0; k1 < 4; ++k1) {
          this.mset(w, sbb, M_BRICK, l + j1, 0, i1 + k1);
          this.mreplaceDown(w, sbb, M_BRICK, l + j1, -1, i1 + k1);
        }
        if (j !== 0 && j !== 6) k += 6;
        else ++k;
      }
    }
    for (let l1 = 0; l1 < 5; ++l1) {
      this.mcarve(w, sbb, -1 - l1, 0 + l1 * 2, -1 - l1, -1 - l1, 23, 58 + l1);
      this.mcarve(w, sbb, 58 + l1, 0 + l1 * 2, -1 - l1, 58 + l1, 23, 58 + l1);
      this.mcarve(w, sbb, 0 - l1, 0 + l1 * 2, -1 - l1, 57 + l1, 23, -1 - l1);
      this.mcarve(w, sbb, 0 - l1, 0 + l1 * 2, 58 + l1, 57 + l1, 23, 58 + l1);
    }
    for (const pc of this.pieces) {
      if (pc.bb.intersectsWith(sbb)) monPlace(pc, w, sbb, R, rec);
    }
    return true;
  }
  buildA(up, off, w, sbb, R, rec) {
  let i = 24;
  
  if (this.mhit(sbb, off, 0, off + 23, 20)) {
    this.mfill(w, sbb, off + 0, 0, 0, off + 24, 0, 20, M_ROUGH);
    this.mcarve(w, sbb, off + 0, 1, 0, off + 24, 10, 20);
    
    for (let j = 0; j < 4; ++j) {
      this.mfill(w, sbb, off + j, j + 1, j, off + j, j + 1, 20, M_BRICK);
      this.mfill(w, sbb, off + j + 7, j + 5, j + 7, off + j + 7, j + 5, 20, M_BRICK);
      this.mfill(w, sbb, off + 17 - j, j + 5, j + 7, off + 17 - j, j + 5, 20, M_BRICK);
      this.mfill(w, sbb, off + 24 - j, j + 1, j, off + 24 - j, j + 1, 20, M_BRICK);
      this.mfill(w, sbb, off + j + 1, j + 1, j, off + 23 - j, j + 1, j, M_BRICK);
      this.mfill(w, sbb, off + j + 8, j + 5, j + 7, off + 16 - j, j + 5, j + 7, M_BRICK);
    }
  
  this.mfill(w, sbb, off + 4, 4, 4, off + 6, 4, 20, M_ROUGH);
  this.mfill(w, sbb, off + 7, 4, 4, off + 17, 4, 6, M_ROUGH);
  this.mfill(w, sbb, off + 18, 4, 4, off + 20, 4, 20, M_ROUGH);
  this.mfill(w, sbb, off + 11, 8, 11, off + 13, 8, 20, M_ROUGH);
  this.mset(w, sbb, M_BRICK, off + 12, 9, 12);
  this.mset(w, sbb, M_BRICK, off + 12, 9, 15);
  this.mset(w, sbb, M_BRICK, off + 12, 9, 18);
  let j1 = up ? off + 19 : off + 5;
  let k = up ? off + 5 : off + 19;
  
  for (let l = 20; l >= 5; l -= 3) {
    this.mset(w, sbb, M_BRICK, j1, 5, l);
  }
  
  for (let k1 = 19; k1 >= 7; k1 -= 3) {
    this.mset(w, sbb, M_BRICK, k, 5, k1);
  }
  
  for (let l1 = 0; l1 < 4; ++l1) {
    let i1 = up ? off + (24 - (17 - l1 * 3)) : off + 17 - l1 * 3;
    this.mset(w, sbb, M_BRICK, i1, 5, 5);
  }
  
  this.mset(w, sbb, M_BRICK, k, 5, 5);
  this.mfill(w, sbb, off + 11, 1, 12, off + 13, 7, 12, M_ROUGH);
  this.mfill(w, sbb, off + 12, 1, 11, off + 12, 7, 13, M_ROUGH);
  }
  }
  buildB(w, sbb, R, rec) {
  if (this.mhit(sbb, 22, 5, 35, 17)) {
    this.mcarve(w, sbb, 25, 0, 0, 32, 8, 20);
    
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, 24, 2, 5 + i * 4, 24, 4, 5 + i * 4, M_BRICK);
      this.mfill(w, sbb, 22, 4, 5 + i * 4, 23, 4, 5 + i * 4, M_BRICK);
      this.mset(w, sbb, M_BRICK, 25, 5, 5 + i * 4);
      this.mset(w, sbb, M_BRICK, 26, 6, 5 + i * 4);
      this.mset(w, sbb, M_LANTERN, 26, 5, 5 + i * 4);
      this.mfill(w, sbb, 33, 2, 5 + i * 4, 33, 4, 5 + i * 4, M_BRICK);
      this.mfill(w, sbb, 34, 4, 5 + i * 4, 35, 4, 5 + i * 4, M_BRICK);
      this.mset(w, sbb, M_BRICK, 32, 5, 5 + i * 4);
      this.mset(w, sbb, M_BRICK, 31, 6, 5 + i * 4);
      this.mset(w, sbb, M_LANTERN, 31, 5, 5 + i * 4);
      this.mfill(w, sbb, 27, 6, 5 + i * 4, 30, 6, 5 + i * 4, M_ROUGH);
    }
  }
  }
  buildC(w, sbb, R, rec) {
  if (this.mhit(sbb, 15, 20, 42, 21)) {
    this.mfill(w, sbb, 15, 0, 21, 42, 0, 21, M_ROUGH);
    this.mcarve(w, sbb, 26, 1, 21, 31, 3, 21);
    this.mfill(w, sbb, 21, 12, 21, 36, 12, 21, M_ROUGH);
    this.mfill(w, sbb, 17, 11, 21, 40, 11, 21, M_ROUGH);
    this.mfill(w, sbb, 16, 10, 21, 41, 10, 21, M_ROUGH);
    this.mfill(w, sbb, 15, 7, 21, 42, 9, 21, M_ROUGH);
    this.mfill(w, sbb, 16, 6, 21, 41, 6, 21, M_ROUGH);
    this.mfill(w, sbb, 17, 5, 21, 40, 5, 21, M_ROUGH);
    this.mfill(w, sbb, 21, 4, 21, 36, 4, 21, M_ROUGH);
    this.mfill(w, sbb, 22, 3, 21, 26, 3, 21, M_ROUGH);
    this.mfill(w, sbb, 31, 3, 21, 35, 3, 21, M_ROUGH);
    this.mfill(w, sbb, 23, 2, 21, 25, 2, 21, M_ROUGH);
    this.mfill(w, sbb, 32, 2, 21, 34, 2, 21, M_ROUGH);
    this.mfill(w, sbb, 28, 4, 20, 29, 4, 21, M_BRICK);
    this.mset(w, sbb, M_BRICK, 27, 3, 21);
    this.mset(w, sbb, M_BRICK, 30, 3, 21);
    this.mset(w, sbb, M_BRICK, 26, 2, 21);
    this.mset(w, sbb, M_BRICK, 31, 2, 21);
    this.mset(w, sbb, M_BRICK, 25, 1, 21);
    this.mset(w, sbb, M_BRICK, 32, 1, 21);
    
    for (let i = 0; i < 7; ++i) {
      this.mset(w, sbb, M_DARK, 28 - i, 6 + i, 21);
      this.mset(w, sbb, M_DARK, 29 + i, 6 + i, 21);
    }
  
  for (let j = 0; j < 4; ++j) {
    this.mset(w, sbb, M_DARK, 28 - j, 9 + j, 21);
    this.mset(w, sbb, M_DARK, 29 + j, 9 + j, 21);
  }
  
  this.mset(w, sbb, M_DARK, 28, 12, 21);
  this.mset(w, sbb, M_DARK, 29, 12, 21);
  
  for (let k = 0; k < 3; ++k) {
    this.mset(w, sbb, M_DARK, 22 - k * 2, 8, 21);
    this.mset(w, sbb, M_DARK, 22 - k * 2, 9, 21);
    this.mset(w, sbb, M_DARK, 35 + k * 2, 8, 21);
    this.mset(w, sbb, M_DARK, 35 + k * 2, 9, 21);
  }
  
  this.mcarve(w, sbb, 15, 13, 21, 42, 15, 21);
  this.mcarve(w, sbb, 15, 1, 21, 15, 6, 21);
  this.mcarve(w, sbb, 16, 1, 21, 16, 5, 21);
  this.mcarve(w, sbb, 17, 1, 21, 20, 4, 21);
  this.mcarve(w, sbb, 21, 1, 21, 21, 3, 21);
  this.mcarve(w, sbb, 22, 1, 21, 22, 2, 21);
  this.mcarve(w, sbb, 23, 1, 21, 24, 1, 21);
  this.mcarve(w, sbb, 42, 1, 21, 42, 6, 21);
  this.mcarve(w, sbb, 41, 1, 21, 41, 5, 21);
  this.mcarve(w, sbb, 37, 1, 21, 40, 4, 21);
  this.mcarve(w, sbb, 36, 1, 21, 36, 3, 21);
  this.mcarve(w, sbb, 33, 1, 21, 34, 1, 21);
  this.mcarve(w, sbb, 35, 1, 21, 35, 2, 21);
  }
  }
  buildD(w, sbb, R, rec) {
  if (this.mhit(sbb, 21, 21, 36, 36)) {
    this.mfill(w, sbb, 21, 0, 22, 36, 0, 36, M_ROUGH);
    this.mcarve(w, sbb, 21, 1, 22, 36, 23, 36);
    
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, 21 + i, 13 + i, 21 + i, 36 - i, 13 + i, 21 + i, M_BRICK);
      this.mfill(w, sbb, 21 + i, 13 + i, 36 - i, 36 - i, 13 + i, 36 - i, M_BRICK);
      this.mfill(w, sbb, 21 + i, 13 + i, 22 + i, 21 + i, 13 + i, 35 - i, M_BRICK);
      this.mfill(w, sbb, 36 - i, 13 + i, 22 + i, 36 - i, 13 + i, 35 - i, M_BRICK);
    }
  
  this.mfill(w, sbb, 25, 16, 25, 32, 16, 32, M_ROUGH);
  this.mfill(w, sbb, 25, 17, 25, 25, 19, 25, M_BRICK);
  this.mfill(w, sbb, 32, 17, 25, 32, 19, 25, M_BRICK);
  this.mfill(w, sbb, 25, 17, 32, 25, 19, 32, M_BRICK);
  this.mfill(w, sbb, 32, 17, 32, 32, 19, 32, M_BRICK);
  this.mset(w, sbb, M_BRICK, 26, 20, 26);
  this.mset(w, sbb, M_BRICK, 27, 21, 27);
  this.mset(w, sbb, M_LANTERN, 27, 20, 27);
  this.mset(w, sbb, M_BRICK, 26, 20, 31);
  this.mset(w, sbb, M_BRICK, 27, 21, 30);
  this.mset(w, sbb, M_LANTERN, 27, 20, 30);
  this.mset(w, sbb, M_BRICK, 31, 20, 31);
  this.mset(w, sbb, M_BRICK, 30, 21, 30);
  this.mset(w, sbb, M_LANTERN, 30, 20, 30);
  this.mset(w, sbb, M_BRICK, 31, 20, 26);
  this.mset(w, sbb, M_BRICK, 30, 21, 27);
  this.mset(w, sbb, M_LANTERN, 30, 20, 27);
  this.mfill(w, sbb, 28, 21, 27, 29, 21, 27, M_ROUGH);
  this.mfill(w, sbb, 27, 21, 28, 27, 21, 29, M_ROUGH);
  this.mfill(w, sbb, 28, 21, 30, 29, 21, 30, M_ROUGH);
  this.mfill(w, sbb, 30, 21, 28, 30, 21, 29, M_ROUGH);
  }
  }
  buildE(w, sbb, R, rec) {
  if (this.mhit(sbb, 0, 21, 6, 58)) {
    this.mfill(w, sbb, 0, 0, 21, 6, 0, 57, M_ROUGH);
    this.mcarve(w, sbb, 0, 1, 21, 6, 7, 57);
    this.mfill(w, sbb, 4, 4, 21, 6, 4, 53, M_ROUGH);
    
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, i, i + 1, 21, i, i + 1, 57 - i, M_BRICK);
    }
  
  for (let j = 23; j < 53; j += 3) {
    this.mset(w, sbb, M_BRICK, 5, 5, j);
  }
  
  this.mset(w, sbb, M_BRICK, 5, 5, 52);
  
  for (let k = 0; k < 4; ++k) {
    this.mfill(w, sbb, k, k + 1, 21, k, k + 1, 57 - k, M_BRICK);
  }
  
  this.mfill(w, sbb, 4, 1, 52, 6, 3, 52, M_ROUGH);
  this.mfill(w, sbb, 5, 1, 51, 5, 3, 53, M_ROUGH);
  }
  
  if (this.mhit(sbb, 51, 21, 58, 58)) {
    this.mfill(w, sbb, 51, 0, 21, 57, 0, 57, M_ROUGH);
    this.mcarve(w, sbb, 51, 1, 21, 57, 7, 57);
    this.mfill(w, sbb, 51, 4, 21, 53, 4, 53, M_ROUGH);
    
    for (let l = 0; l < 4; ++l) {
      this.mfill(w, sbb, 57 - l, l + 1, 21, 57 - l, l + 1, 57 - l, M_BRICK);
    }
  
  for (let i1 = 23; i1 < 53; i1 += 3) {
    this.mset(w, sbb, M_BRICK, 52, 5, i1);
  }
  
  this.mset(w, sbb, M_BRICK, 52, 5, 52);
  this.mfill(w, sbb, 51, 1, 52, 53, 3, 52, M_ROUGH);
  this.mfill(w, sbb, 52, 1, 51, 52, 3, 53, M_ROUGH);
  }
  
  if (this.mhit(sbb, 0, 51, 57, 57)) {
    this.mfill(w, sbb, 7, 0, 51, 50, 0, 57, M_ROUGH);
    this.mcarve(w, sbb, 7, 1, 51, 50, 10, 57);
    
    for (let j1 = 0; j1 < 4; ++j1) {
      this.mfill(w, sbb, j1 + 1, j1 + 1, 57 - j1, 56 - j1, j1 + 1, 57 - j1, M_BRICK);
    }
  }
  }
  buildF(w, sbb, R, rec) {
  if (this.mhit(sbb, 7, 21, 13, 50)) {
    this.mfill(w, sbb, 7, 0, 21, 13, 0, 50, M_ROUGH);
    this.mcarve(w, sbb, 7, 1, 21, 13, 10, 50);
    this.mfill(w, sbb, 11, 8, 21, 13, 8, 53, M_ROUGH);
    
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, i + 7, i + 5, 21, i + 7, i + 5, 54, M_BRICK);
    }
  
  for (let j = 21; j <= 45; j += 3) {
    this.mset(w, sbb, M_BRICK, 12, 9, j);
  }
  }
  
  if (this.mhit(sbb, 44, 21, 50, 54)) {
    this.mfill(w, sbb, 44, 0, 21, 50, 0, 50, M_ROUGH);
    this.mcarve(w, sbb, 44, 1, 21, 50, 10, 50);
    this.mfill(w, sbb, 44, 8, 21, 46, 8, 53, M_ROUGH);
    
    for (let k = 0; k < 4; ++k) {
      this.mfill(w, sbb, 50 - k, k + 5, 21, 50 - k, k + 5, 54, M_BRICK);
    }
  
  for (let l = 21; l <= 45; l += 3) {
    this.mset(w, sbb, M_BRICK, 45, 9, l);
  }
  }
  
  if (this.mhit(sbb, 8, 44, 49, 54)) {
    this.mfill(w, sbb, 14, 0, 44, 43, 0, 50, M_ROUGH);
    this.mcarve(w, sbb, 14, 1, 44, 43, 10, 50);
    
    for (let i1 = 12; i1 <= 45; i1 += 3) {
      this.mset(w, sbb, M_BRICK, i1, 9, 45);
      this.mset(w, sbb, M_BRICK, i1, 9, 52);
      
      if (i1 == 12 || i1 == 18 || i1 == 24 || i1 == 33 || i1 == 39 || i1 == 45) {
        this.mset(w, sbb, M_BRICK, i1, 9, 47);
        this.mset(w, sbb, M_BRICK, i1, 9, 50);
        this.mset(w, sbb, M_BRICK, i1, 10, 45);
        this.mset(w, sbb, M_BRICK, i1, 10, 46);
        this.mset(w, sbb, M_BRICK, i1, 10, 51);
        this.mset(w, sbb, M_BRICK, i1, 10, 52);
        this.mset(w, sbb, M_BRICK, i1, 11, 47);
        this.mset(w, sbb, M_BRICK, i1, 11, 50);
        this.mset(w, sbb, M_BRICK, i1, 12, 48);
        this.mset(w, sbb, M_BRICK, i1, 12, 49);
      }
  }
  
  for (let j1 = 0; j1 < 3; ++j1) {
    this.mfill(w, sbb, 8 + j1, 5 + j1, 54, 49 - j1, 5 + j1, 54, M_ROUGH);
  }
  
  this.mfill(w, sbb, 11, 8, 54, 46, 8, 54, M_BRICK);
  this.mfill(w, sbb, 14, 8, 44, 43, 8, 53, M_ROUGH);
  }
  }
  buildG(w, sbb, R, rec) {
  if (this.mhit(sbb, 14, 21, 20, 43)) {
    this.mfill(w, sbb, 14, 0, 21, 20, 0, 43, M_ROUGH);
    this.mcarve(w, sbb, 14, 1, 22, 20, 14, 43);
    this.mfill(w, sbb, 18, 12, 22, 20, 12, 39, M_ROUGH);
    this.mfill(w, sbb, 18, 12, 21, 20, 12, 21, M_BRICK);
    
    for (let i = 0; i < 4; ++i) {
      this.mfill(w, sbb, i + 14, i + 9, 21, i + 14, i + 9, 43 - i, M_BRICK);
    }
  
  for (let j = 23; j <= 39; j += 3) {
    this.mset(w, sbb, M_BRICK, 19, 13, j);
  }
  }
  
  if (this.mhit(sbb, 37, 21, 43, 43)) {
    this.mfill(w, sbb, 37, 0, 21, 43, 0, 43, M_ROUGH);
    this.mcarve(w, sbb, 37, 1, 22, 43, 14, 43);
    this.mfill(w, sbb, 37, 12, 22, 39, 12, 39, M_ROUGH);
    this.mfill(w, sbb, 37, 12, 21, 39, 12, 21, M_BRICK);
    
    for (let k = 0; k < 4; ++k) {
      this.mfill(w, sbb, 43 - k, k + 9, 21, 43 - k, k + 9, 43 - k, M_BRICK);
    }
  
  for (let l = 23; l <= 39; l += 3) {
    this.mset(w, sbb, M_BRICK, 38, 13, l);
  }
  }
  
  if (this.mhit(sbb, 15, 37, 42, 43)) {
    this.mfill(w, sbb, 21, 0, 37, 36, 0, 43, M_ROUGH);
    this.mcarve(w, sbb, 21, 1, 37, 36, 14, 43);
    this.mfill(w, sbb, 21, 12, 37, 36, 12, 39, M_ROUGH);
    
    for (let i1 = 0; i1 < 4; ++i1) {
      this.mfill(w, sbb, 15 + i1, i1 + 9, 43 - i1, 42 - i1, i1 + 9, 43 - i1, M_BRICK);
    }
  
  for (let j1 = 21; j1 <= 36; j1 += 3) {
    this.mset(w, sbb, M_BRICK, j1, 13, 38);
  }
  }
  }
}
// StartMonument (verbatim): reseed from the world seed, origin at
// (chunk*16+8-29), random horizontal facing.
function monBuildStart(seedBig, ox, oz) {
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const R = new JavaRandom(sb);
  const i = R.nextLong(), j = R.nextLong();
  R.setSeed(seed64(seed64(BigInt(ox) * i) ^ seed64(BigInt(oz) * j) ^ (sb & M64B)));
  const face = FHH[R.nextInt(4)];
  return new MonBuilding(face, ox * 16 + 8 - 29, oz * 16 + 8 - 29, R);
}
// Debug/verification export (mirrors monAssemble): full building for a
// candidate origin with a caller-built walk rand.
export function monAssemble(seedBig, rand, ox, oz) {
  return monBuildStart(seedBig, ox, oz);
}
// Populate-phase monument pass (MapGenStructure.generateStructure verbatim:
// sizeable starts intersecting the chunk box place with the POPULATE rand,
// origin-sorted; no one-shot flags — elders dedup server-side).
const monStartCache = new Map();
export function structMonument(ox, oz, seedBig, rnd, get, set, rec, ctx) {
  const { j, k } = baseJK(seedBig);
  const sb = typeof seedBig === 'bigint' ? seedBig : BigInt(Math.trunc(Number(seedBig)));
  const w = { get: (x, y, z) => get(x, y, z), set: (x, y, z, s) => set(x, y, z, s) };
  const chunkBox = new BBox(ox * 16 + 8, 1, oz * 16 + 8, ox * 16 + 23, 512, oz * 16 + 23);
  const starts = [];
  for (let l = ox - RANGE; l <= ox + RANGE; ++l) {
    for (let i1 = oz - RANGE; i1 <= oz + RANGE; ++i1) {
      if (!canSpawnMonument(ctx, seedBig, l, i1)) continue;
      const ck = String(seedBig) + ':mon:' + l + ',' + i1;
      let st = monStartCache.get(ck);
      if (st === undefined) {
        const r = new JavaRandom(seed64(
          ((BigInt(l) & M64B) * (j & M64B)) ^
          ((BigInt(i1) & M64B) * (k & M64B)) ^ (sb & M64B)));
        r.nextInt(); // recursiveGenerate burn
        st = monBuildStart(seedBig, l, i1);
        if (monStartCache.size > 4096) monStartCache.clear();
        monStartCache.set(ck, st);
      }
      if (st && st.bb.intersectsWith(chunkBox)) starts.push(st);
    }
  }
  starts.sort((a, b) => a.ox - b.ox || a.oz - b.oz);
  for (const st of starts) noteStart(rec, 'minecraft:monument', st.ox, st.oz, st.bb);
  for (const st of starts) st.shell(w, chunkBox, rnd, rec);
}
