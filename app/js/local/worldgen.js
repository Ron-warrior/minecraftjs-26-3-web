// Local-SP overworld generator: vanilla 1.8.9 base terrain (density, surface,
// carvers) + populate (lakes, dungeons, tree pre-hooks, ores, sand/clay/
// gravel, trees — exact ports in vanilla/, wired per chunk with 9-origin
// spill merge) + custom mineshafts, strongholds (pending exact-port
// structures rung).
// Deterministic per (seed, cx, cz); columns are pure functions of (x, z) so
// chunk borders agree by construction (canopy clipped at most 2 blocks for edge
// trees — see TREE_MARGIN).
//
// API: createGenerator(seed) -> { biomeAt(x,z), heightAt(x,z), genChunk(cx,cz),
//   findSpawn() }. genChunk returns { sections, biomes } where sections[s] is a
// Uint16Array(4096) of states (id<<4|meta) or null, biomes a Uint8Array(256).
import { GEN_BIOMES, SEA } from './biomes.js';
import { chunkRandom } from './random.js';
import { buildStack18, applySeed18, entryForScale, genArea } from './vanilla/genlayer.js';
import { createTerrain } from './vanilla/terrain.js';
import { computeOrigin } from './vanilla/decorate.js';
import { setChunkSeed, areBiomesViable, MONUMENT_BIOMES, strongholdCoords } from './vanilla/structures.js';
import { makeStructureStart } from './structure-starts.js';
import { createFlatGenerator } from './vanilla/flat.js';
import { parseCustomSettings } from './vanilla/custom.js';

// Vanilla 1.8 block ids (asserted against data/blocks.json at server boot).
const B = {
  STONE: 1, GRASS: 2, DIRT: 3, COBBLE: 4, BEDROCK: 7,
  WATER: 9, LAVA: 11, SAND: 12, GRAVEL: 13,
  COAL_ORE: 16, IRON_ORE: 15, GOLD_ORE: 14, REDSTONE_ORE: 73, DIAMOND_ORE: 56,
  LAPIS_ORE: 21, EMERALD_ORE: 129,
  LOG: 17, LOG2: 162, LEAVES: 18, LEAVES2: 19,
  TALLGRASS: 31, DEADBUSH: 32, FLOWER_Y: 37, FLOWER_R: 38, MUSHROOM_B: 39, MUSHROOM_R: 40,
  TORCH: 50, CHEST: 54, PUMPKIN: 86, SNOW: 78, ICE: 79, CLAY: 82, REEDS: 83,
  CACTUS: 81, LILY: 111, COBWEB: 30, SPAWNER: 52, MOSSY: 48, MONSTER_EGG: 97,
  STONEBRICK: 98, FRAME: 120, IRON_BARS: 101,
  STAINED_CLAY: 159, RED_SANDSTONE: 179,
  RAIL: 66, PLANKS: 5, FENCE: 85,
};
const st = (id, meta = 0) => (id << 4) | meta;
const idOf = (s) => s >> 4;

// (S5 retired the custom stronghold ring: exact MapGenStronghold coordinates
// live in vanilla/structures.js strongholdCoords/canSpawnStronghold.)

const TREE_MARGIN = 2; // columns generated around the chunk so canopies fit

export function createGenerator(seed, opts) {
  // WorldType.FLAT routes to the flat provider (W2; generatorOptions
  // carries the flat settings string, "" = default preset). CUSTOMIZED
  // (W3a) stays on the ChunkProviderGenerate path with the parsed
  // ChunkProviderSettings (custom.js; "" = vanilla defaults).
  if (opts && opts.worldType === 'flat') {
    return createFlatGenerator(seed, { structures: !opts || opts.structures !== false, settings: opts.generatorOptions || '' });
  }
  // Vanilla-exact base terrain (G5a): GenLayer 1.8 stack for biomes (1:1 chunk
  // biomes + 1:4 density input), ChunkProviderGenerate density +
  // replaceBlocksForBiome surface + carvers via vanilla/terrain.js.
  // opts.structures === false mirrors WorldSettings mapFeatures=false: no
  // villages/mineshafts/strongholds/temples/monuments/desert wells (ores,
  // trees, lakes, dungeons still generate).
  // opts.worldType mirrors WorldType: 'largeBiomes' adds the two extra
  // hills zooms (initializeAllBiomeGenerators i=6); 'customized' takes
  // biomeSize/riverSize/fixedBiome from its settings (defaults 4/4/-1 =
  // default stack).
  const cust = (opts && opts.worldType === 'customized') ? parseCustomSettings(opts.generatorOptions || '') : null;
  const G = buildStack18(cust
    ? { biomeSize: cust.biomeSize, riverSize: cust.riverSize, fixedBiome: cust.fixedBiome }
    : { large: opts && opts.worldType === 'largeBiomes' });
  applySeed18(G, seed);
  // 'amplified' applies the AMPLIFIED density branch in terrain.js
  // (ChunkProviderGenerate.func_147423_a); all other types are inactive.
  const T = createTerrain(seed, cust || undefined, opts && opts.worldType);
  const seedBig = typeof seed === 'bigint' ? seed : BigInt(typeof seed === 'string' ? seed : Math.trunc(Number(seed))); // string seeds keep full 64 bits
  // settings tag for the ctx objects below: same-seed generators with
  // different settings (default vs customized vs flat) must not share
  // structure starts or stronghold rings (ctxTag in structures.js).
  const custTag = cust ? ('custom:' + (opts.generatorOptions || '')) : '';
  // LRU caches: 1:1 biome areas + vanilla base flats (shared by genChunk,
  // heightAt and the margin ring so one chunk generates its base once).
  // Numeric chunk keys (cx*2^32+cz, exact < 2^53 inside the vanilla border,
  // bijective there): no per-lookup string alloc/GC on the hottest path
  // (getBase runs ~10^5x per origin through flatAt). PERF-R1a, bit-exact.
  const bio1Cache = new Map();
  const flatCache = new Map();
  const ckey = (cx, cz) => cx * 4294967296 + cz;
  function bio1At(cx, cz) {
    const k = ckey(cx, cz);
    let a = bio1Cache.get(k);
    if (!a) {
      a = genArea(entryForScale(G, 1), cx * 16, cz * 16, 16, 16);
      if (bio1Cache.size > 128) bio1Cache.delete(bio1Cache.keys().next().value);
      bio1Cache.set(k, a);
    }
    return a;
  }
  function flatAt(cx, cz) {
    const k = ckey(cx, cz);
    let a = flatCache.get(k);
    if (!a) {
      const b4 = genArea(entryForScale(G, 4), cx * 4 - 2, cz * 4 - 2, 10, 10);
      const ox = cx * 4 - 2, oz = cz * 4 - 2;
      // Heights sample the 1:4 field; surface tops + carver re-topping sample
      // the 1:1 column grid (vanilla biomesForGeneration) — feeding the 1:4
      // array to the surface misindexed by the scale gap and mottled tops at
      // every biome border (grass in deserts, sand in plains).
      const colAt = (wx, wz) => {
        const qx = Math.floor(wx / 16), qz = Math.floor(wz / 16);
        return bio1At(qx, qz)[(wz - qz * 16) * 16 + (wx - qx * 16)];
      };
      a = T.genBaseChunk(cx, cz, (bx, bz) => b4[(bx - ox) + (bz - oz) * 10], colAt);
      if (flatCache.size > 96) flatCache.delete(flatCache.keys().next().value);
      flatCache.set(k, a);
    }
    return a;
  }

  const biomeAtXZ = (x, z) => {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    return bio1At(cx, cz)[(z - cz * 16) * 16 + (x - cx * 16)];
  };
  const heightAtXZ = (x, z) => {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const fl = flatAt(cx, cz);
    const lx = x - cx * 16, lz = z - cz * 16;
    for (let y = 255; y >= 0; --y) {
      if (fl[(y << 8) | (lz << 4) | lx] !== 0) return y;
    }
    return 0;
  };

  // (surface is vanilla replaceBlocksForBiome now — see vanilla/terrain.js)

  // ---- populate merge --------------------------------------------------------
  // Vanilla populate writes cross chunk borders, so every chunk merges the
  // full populate streams (structures, lakes, dungeons, ores — U3) of all
  // 9 neighboring origins, clipped to its own
  // 16x16 (G5b/U3: matches a world where every chunk ran its own populate).
  // Origins run in ascending nx,nz order (vanilla session order is
  // unknowable — owned); later origins overwrite earlier ones at overlaps.
  const popCache = new Map();
  function popAt(ox, oz) {
    const k = ckey(ox, oz);
    let o = popCache.get(k);
    if (!o) {
      const bio4 = (x, z, w, h) => genArea(entryForScale(G, 4), x, z, w, h);
      // avgGround mirrors worldIn.func_181544_b(seaLevel): the village
      // ground-level average (default provider 64; customized uses its
      // seaLevel; flat uses its thickness). settings gates structPopulate.
      const structCtx = (opts && opts.structures === false) ? null : {
        bio1: (x, z) => biomeAtXZ(x, z), bio4,
        tag: cust ? custTag : '',
        avgGround: cust ? cust.seaLevel : undefined,
        settings: cust || undefined,
      };
      // Last-chunk memo for the base read: populate phases walk localized
      // cells, so consecutive getBase calls almost always hit the same base
      // chunk — skip the cache Map + key math on hits. PERF-R1a, bit-exact
      // (same flat array the lookup would return).
      let mNX = 2147483647, mNZ = 2147483647, mFl = null;
      const getBaseFast = (x, y, z) => {
        if (y < 0 || y > 255) return -1;
        const nx = Math.floor(x / 16), nz = Math.floor(z / 16);
        let fl = (nx === mNX && nz === mNZ) ? mFl : null;
        if (!fl) { fl = flatAt(nx, nz); mNX = nx; mNZ = nz; mFl = fl; }
        return fl[(y << 8) | ((z - nz * 16) << 4) | (x - nx * 16)];
      };
      o = computeOrigin(ox, oz, seedBig, (x, z) => biomeAtXZ(x, z),
        getBaseFast, structCtx, cust, { flatAt });
      if (popCache.size > 64) popCache.delete(popCache.keys().next().value);
      popCache.set(k, o);
    }
    return o;
  }

  // (caves are vanilla MapGenCaves now — see vanilla/terrain.js)

  // (strongholds are the exact S5 port now — see vanilla/structures.js
  // structStronghold; the S5 rung retired the custom portal-room approx.)

  // ---- public --------------------------------------------------------------------
  function genChunk(cx, cz) {
    // Vanilla base: density + surface + carvers in one flat array
    // (index (y<<8)|(z<<4)|x, local coords).
    const flat = flatAt(cx, cz);
    const bio1 = bio1At(cx, cz);
    // section storage
    const secs = new Array(16).fill(null);
    for (let s = 0; s < 16; ++s) {
      // Scan in place and copy only non-empty sections: slicing first
      // allocated 65k elements per chunk even for the all-air sections
      // above/below the terrain.
      const off = s * 4096;
      let any = false;
      for (let i = 0; i < 4096; ++i) if (flat[off + i] !== 0) { any = true; break; }
      if (any) secs[s] = flat.slice(off, off + 4096);
    }
    const get = (x, y, z) => {
      if (y < 0 || y > 255) return 0;
      const s = secs[y >> 4];
      return s ? s[((y & 15) << 8) | ((z & 15) << 4) | (x & 15)] : 0;
    };
    const set = (x, y, z, state, onlyAir = false) => {
      if (y < 0 || y > 255) return;
      const lx = x - cx * 16, lz = z - cz * 16;
      if (lx < 0 || lx > 15 || lz < 0 || lz > 15) return; // clip margin writes
      const i = ((y & 15) << 8) | ((lz & 15) << 4) | (lx & 15);
      let s = secs[y >> 4];
      if (!s) s = secs[y >> 4] = new Uint16Array(4096);
      if (onlyAir && (s[i] >> 4) !== 0) return;
      s[i] = state;
    };
    // columns for populate phases: populate reads the vanilla base via the
    // getBaseFast closure below (last-chunk memoized flat read) and biomes
    // via biomeAt — no precomputed column table needed.
    // G4d populate merge: replay all 9 origins' streams (lakes, dungeons,
    // tree/flora pre-hooks, ores, patches, trees, flora, post-hooks, freeze)
    // clipped to this chunk. Custom mineshaft/stronghold still run after on
    // the merged base (their exact ports land in the structures rung).
    const mergedChests = [];
    const mergedSpawns = [];
    const mergedTiles = [];
    const mergedSpawners = [];
    const seenChest = new Set(), seenTile = new Set(), seenSpawn = new Set(), seenSpawner = new Set();
    // Two-phase merge: struct finals first (all origins, ascending), then main
    // finals skipping any cell a foreign struct claimed. Same-origin
    // struct/rest overwrites are already resolved in-overlay (structFinal
    // holds the final value), so skipping is safe. Skipped main cells drop
    // their chest/tile loot entries (no block to hold them).
    const origins = [];
    for (let nx = cx - 1; nx <= cx + 1; ++nx) for (let nz = cz - 1; nz <= cz + 1; ++nz) {
      origins.push(popAt(nx, nz));
    }
    // In-chunk integer key (lx,lz in [0,15], y in [0,255] — unique there):
    // out-of-chunk/out-of-range writes are skipped BEFORE keying (set()
    // would clip them anyway; skipped/chest keys can never match them).
    // Writes arrive bucketed by their target chunk (3x3 around the origin,
    // index (dx+1)*3 + (dz+1)); this chunk only ever applies its own bucket.
    const EMPTY = [];
    const bucketOf = (o) => ((cx - o.ox) + 1) * 3 + ((cz - o.oz) + 1);
    const structSet = new Set();
    for (const o of origins) {
      const sw = o.structWrites[bucketOf(o)] || EMPTY;
      for (let i = 0; i < sw.length; i += 4) {
        const lx = sw[i] - cx * 16; if (lx < 0 || lx > 15) continue;
        const y = sw[i + 1]; if (y < 0 || y > 255) continue;
        const lz = sw[i + 2] - cz * 16; if (lz < 0 || lz > 15) continue;
        structSet.add((lz * 16 + lx) * 256 + y);
      }
    }
    for (const o of origins) {
      const sw = o.structWrites[bucketOf(o)] || EMPTY;
      for (let i = 0; i < sw.length; i += 4) set(sw[i], sw[i + 1], sw[i + 2], sw[i + 3]);
    }
    const skipped = new Set();
    for (const o of origins) {
      const w = o.writes[bucketOf(o)] || EMPTY;
      for (let i = 0; i < w.length; i += 4) {
        const x = w[i], y = w[i + 1], z = w[i + 2];
        const lx = x - cx * 16; if (lx < 0 || lx > 15) continue;
        if (y < 0 || y > 255) continue;
        const lz = z - cz * 16; if (lz < 0 || lz > 15) continue;
        const kk = (lz * 16 + lx) * 256 + y;
        if (structSet.has(kk)) { skipped.add(kk); continue; }
        set(x, y, z, w[i + 3]);
      }
    }
    for (let nx = cx - 1; nx <= cx + 1; ++nx) for (let nz = cz - 1; nz <= cz + 1; ++nz) {
      const o = popAt(nx, nz);
      for (const ch of o.chests) {
        const lx = ch[0] - cx * 16; if (lx < 0 || lx > 15) continue;
        const lz = ch[2] - cz * 16; if (lz < 0 || lz > 15) continue;
        const k = (lz * 16 + lx) * 256 + ch[1];
        if (skipped.has(k)) continue;
        if (seenChest.has(k)) continue; // same temple chest rolled by two
        seenChest.add(k);               // covering origins — first wins
        mergedChests.push(ch);
      }
      for (const sp of (o.spawns || [])) {
        if (sp.x - cx * 16 >= 0 && sp.x - cx * 16 < 16 && sp.z - cz * 16 >= 0 && sp.z - cz * 16 < 16) {
          const k = sp.t + ':' + Math.round(sp.x * 2) + ',' + Math.round(sp.y * 2) + ',' + Math.round(sp.z * 2);
          if (seenSpawn.has(k)) continue;
          seenSpawn.add(k);
          mergedSpawns.push(sp);
        }
      }
      for (const t of (o.tiles || [])) {
        const lx = t[0] - cx * 16; if (lx < 0 || lx > 15) continue;
        const lz = t[2] - cz * 16; if (lz < 0 || lz > 15) continue;
        const k = (lz * 16 + lx) * 256 + t[1];
        if (skipped.has(k)) continue;
        if (seenTile.has(k)) continue;
        seenTile.add(k);
        mergedTiles.push(t);
      }
      for (const sp of (o.spawners || [])) {
        const lx = sp[0] - cx * 16; if (lx < 0 || lx > 15) continue;
        const lz = sp[2] - cz * 16; if (lz < 0 || lz > 15) continue;
        const k = (lz * 16 + lx) * 256 + sp[1];
        if (seenSpawner.has(k)) continue;
        seenSpawner.add(k);
        mergedSpawners.push(sp);
      }
    }
    // Structure starts this chunk owns, keyed by type. A start belongs to the
    // chunk it starts in (vanilla structures.starts), so keep only that chunk;
    // the nine origins above all see it, hence the dedupe.
    const starts = {};
    const seenStart = new Set();
    for (const o of origins) {
      for (const s of (o.starts || [])) {
        if ((s.cx | 0) !== cx || (s.cz | 0) !== cz) continue;
        const sk = s.id + '|' + s.cx + ',' + s.cz;
        if (seenStart.has(sk)) continue;
        seenStart.add(sk);
        starts[s.id] = makeStructureStart(s.id, s.cx, s.cz, s.bb);
      }
    }
    const biomes = new Uint8Array(256);
    for (let i = 0; i < 256; ++i) biomes[i] = bio1[i];
    return { sections: secs, biomes, chestLoot: mergedChests, spawns: mergedSpawns, tileLoot: mergedTiles, spawners: mergedSpawners, structures: { starts, References: {} } };
  }

  // Fast far path: base terrain (density + surface + carvers) + biomes only.
  // Skips the 9-origin populate merge (computeOrigin: lakes, dungeons, ores,
  // trees, structures) which dominates cost. Shape-identical base: the exact
  // path never modifies base cells except through populate writes, so a far
  // chunk's stone/dirt/grass/water shell matches; trees/ores/structures pop
  // in on upgrade to exact as the player approaches. Returns fast:true so
  // the server files it as non-exact and upgrades it later.
  function genChunkBase(cx, cz) {
    const flat = flatAt(cx, cz);
    const bio1 = bio1At(cx, cz);
    const secs = new Array(16).fill(null);
    for (let s = 0; s < 16; ++s) {
      const off = s * 4096;
      let any = false;
      for (let i = 0; i < 4096; ++i) if (flat[off + i] !== 0) { any = true; break; }
      if (any) secs[s] = flat.slice(off, off + 4096);
    }
    const biomes = new Uint8Array(256);
    for (let i = 0; i < 256; ++i) biomes[i] = bio1[i];
    return { sections: secs, biomes, chestLoot: [], spawns: [], tileLoot: [], spawners: [], fast: true };
  }

  function findSpawn() {
    const gentle = new Set([1, 4, 5, 27, 35, 18]);
    // customized spawn follows its sea level (func_181544_b worldIn use).
    const spawnSea = cust ? cust.seaLevel : SEA;
    let fallback = null;
    for (let r = 0; r < 96; r++) {
      for (let a = 0; a < 16; a++) {
        const x = Math.round(Math.cos(a / 16 * Math.PI * 2) * r * 16);
        const z = Math.round(Math.sin(a / 16 * Math.PI * 2) * r * 16);
        const b = biomeAtXZ(x, z);
        if (b === 0 || b === 24 || b === 10 || b === 7 || b === 11) continue;
        const h = Math.floor(heightAtXZ(x, z));
        if (h < spawnSea + 1 || h > 130) continue;
        const spot = { x: x + 0.5, y: h + 1, z: z + 0.5 };
        if (gentle.has(b) && h <= 80) return spot;
        if (!fallback) fallback = spot;
      }
    }
    return fallback || { x: 8.5, y: 80, z: 8.5 };
  }

  // RS-6c: vanilla guardian gate — nearest ocean-monument origin within XZ
  // radius (shell is 58 wide; corners ~41 from center; 44 covers the box +
  // margin). Per-region cached: one setChunkSeed + bio checks per 32x32
  // region, then cache lookups per query. Grid math mirrors
  // canSpawnMonument (G=32, S=5, salt 10387313).
  const monRegionCache = new Map();
  const regionOf = (c) => Math.trunc((c - (c < 0 ? 31 : 0)) / 32);
  function monumentOrigin(rx, rz) {
    const key = rx + ',' + rz;
    if (monRegionCache.has(key)) return monRegionCache.get(key);
    let out = null;
    const r = setChunkSeed(rx, rz, seedBig, 10387313);
    const k = rx * 32 + ((r.nextInt(27) + r.nextInt(27)) >> 1);
    const l = rz * 32 + ((r.nextInt(27) + r.nextInt(27)) >> 1);
    const ctx = {
      bio1: (x, z) => biomeAtXZ(x, z),
      bio4: (x, z, w, h) => genArea(entryForScale(G, 4), x, z, w, h),
      tag: cust ? custTag : '',
    };
    if (ctx.bio1(k * 16 + 8, l * 16 + 8) === 24 &&
        areBiomesViable(ctx, k * 16 + 8, l * 16 + 8, 29, MONUMENT_BIOMES)) {
      out = { x: k * 16 + 8, z: l * 16 + 8 };
    }
    if (monRegionCache.size > 128) monRegionCache.delete(monRegionCache.keys().next().value);
    monRegionCache.set(key, out);
    return out;
  }
  function monumentNear(x, z, radius = 44) {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const rx0 = regionOf(cx), rz0 = regionOf(cz);
    const r2 = radius * radius;
    for (let arx = -1; arx <= 1; arx++) for (let arz = -1; arz <= 1; arz++) {
      const o = monumentOrigin(rx0 + arx, rz0 + arz);
      if (!o) continue;
      const dx = x - o.x, dz = z - o.z;
      if (dx * dx + dz * dz <= r2) return true;
    }
    return false;
  }

  // RS-6d: vanilla eye-of-ender target — nearest stronghold ring position
  // (EntityEnderEye flies at the structure start, not the portal room; the
  // room only exists once those chunks generate). Cached per seed.
  function nearestStronghold(x, z) {
    const ctx = {
      bio1: (bx, bz) => biomeAtXZ(bx, bz),
      bio4: (bx, bz, w, h) => genArea(entryForScale(G, 4), bx, bz, w, h),
      tag: cust ? custTag : '',
    };
    let best = null, bd = Infinity;
    for (const c of strongholdCoords(ctx, seedBig)) {
      if (!c) continue;
      const bx = c.x * 16 + 8, bz = c.z * 16 + 8;
      const d = (bx - x) * (bx - x) + (bz - z) * (bz - z);
      if (d < bd) { bd = d; best = { x: bx, z: bz }; }
    }
    return best;
  }

  return { biomeAt: biomeAtXZ, heightAt: heightAtXZ, genChunk, genChunkBase, findSpawn, monumentNear, nearestStronghold, seed };
}
