// End dimension generator: vanilla-1.8-shaped main island plus the outer end
// islands that 26.3 structures live on. The main island is an end stone disc
// with a rim falloff, 10 obsidian pillars in a ring (topped flat, iron bars +
// crystal handled by the dragon rung), and a bedrock exit fountain near the
// center. Beyond a void gap, seeded outer islands (end stone plateaus) give
// the 26.3 end city structure solid ground to stand on.
//
// Sections use the engine's 24-section layout: y = -64..319, section index
// (y + 64) >> 4, local y (y + 64) & 15. API mirrors worldgen.js:
// createEndGenerator(seed[, opts]) -> { genChunk(cx,cz) }.
//
// 26.3 end cities (with attached end ship) come from the Rust structures2
// module through the wasm bridge when opts.structures2 is supplied. The
// central island reports the_end (not an end_city biome), so cities only
// generate on the outer islands.
import {
  createLegacyStructures2, resolveBiomeIds263, makeLegacyS2World,
  emptyStructures2Info, END_BIOME_IDS,
} from './vanilla26/structures2-legacy263.js';

const st = (id, meta = 0) => (id << 4) | meta;
const AIR = 0, ENDSTONE = 121, OBSIDIAN = 49, BEDROCK = 7;

function hash2(x, z, seed) {
  let h = (x * 374761393 + z * 668265263 + seed * 974634) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// smooth value noise (end outer biome regions)
function noise2(x, z, seed) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const sx = xf * xf * (3 - 2 * xf), sz = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export function createEndGenerator(seed, opts) {
  const structuresEnabled = !opts || opts.structures !== false;
  const s2opts = opts && opts.structures2 ? opts.structures2 : null;
  const stateTable = s2opts && s2opts.stateTable ? s2opts.stateTable : null;
  const seedN = (seed ^ 0) | 0;
  const biomeIds = resolveBiomeIds263(s2opts && s2opts.biomes263, END_BIOME_IDS);
  const R = 44; // central island radius
  const THE_END_RADIUS = 512; // inside this the biome is the_end (no end cities)
  const OUTER_CELL = 160;
  const OUTER_START = 640; // minimum distance of an outer island center
  const pillars = [];
  {
    let r = seed >>> 0 || 1;
    const rnd = () => (r = (Math.imul(r, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + rnd() * 0.3;
      const d = 14 + Math.floor(rnd() * 26);
      const h = 6 + Math.floor(rnd() * 18);
      pillars.push({ x: Math.round(Math.cos(a) * d), z: Math.round(Math.sin(a) * d), h });
    }
  }

  // Seeded outer end islands: one potential island per 160x160 cell, 86% of
  // cells present, center >= 640 blocks from the origin, radius 68..119 and a
  // flat end-stone plateau top at y 62..77. Overlapping islands merge.
  function outerTopAt(x, z) {
    const ci = Math.floor(x / OUTER_CELL), cj = Math.floor(z / OUTER_CELL);
    let best = -1;
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const gx = ci + di, gz = cj + dj;
        if (hash2(gx, gz, seedN ^ 0x0e11) > 0.86) continue;
        const ox = gx * OUTER_CELL + 12 + Math.floor(hash2(gx, gz, seedN ^ 0x0e22) * (OUTER_CELL - 24));
        const oz = gz * OUTER_CELL + 12 + Math.floor(hash2(gx, gz, seedN ^ 0x0e33) * (OUTER_CELL - 24));
        if (Math.hypot(ox, oz) < OUTER_START) continue;
        const rad = 68 + Math.floor(hash2(gx, gz, seedN ^ 0x0e44) * 52);
        const d = Math.hypot(x - ox, z - oz);
        if (d >= rad) continue;
        const peak = 62 + Math.floor(hash2(gx, gz, seedN ^ 0x0e55) * 16);
        let top = peak;
        const core = rad * 0.62;
        if (d > core) top = peak - Math.floor((d - core) * 1.1);
        if (top < 40) top = 40;
        if (top > best) best = top;
      }
    }
    return best;
  }

  // Top end-stone y of a column, or -1 when the column is void.
  function columnTop(x, z) {
    const d = Math.hypot(x, z);
    if (d < R + 6) {
      // island top ~y62 with noisy rim falloff (same formula as before)
      const wob = ((x * 31 + z * 17 + seed) % 7 + 7) % 7 - 3;
      const top = d < R ? 62 : 62 - Math.floor((d - R + wob) * 2.5);
      return top >= 40 ? top : -1;
    }
    const t = outerTopAt(x, z);
    return t >= 40 ? t : -1;
  }

  // 26.3 end biomes. The central region is the_end, which is not in the
  // end_city biome tag; the outer islands get highlands/midlands (city
  // eligible) or barrens/small_end_islands.
  function biomeAtQuart(qx, qy, qz) {
    const x = qx * 4, z = qz * 4;
    if (x * x + z * z < THE_END_RADIUS * THE_END_RADIUS) return biomeIds.the_end;
    const n = noise2(qx * 0.04 + 10, qz * 0.04 - 20, seedN ^ 0x51a);
    if (n < 0.32) return biomeIds.end_barrens;
    if (n < 0.42) return biomeIds.end_midlands;
    if (n < 0.47) return biomeIds.small_end_islands;
    return biomeIds.end_highlands;
  }

  // Height input for structures2: only the top of each solid end stone
  // column is marked (mode 0 scans top-down). Outer islands report y >= 62,
  // void reports 0 and the central island reports ~62 (biome rejects it).
  const heightCache = new Map();
  function heightChunk(cx, cz) {
    const key = cx + ',' + cz;
    const hit = heightCache.get(key);
    if (hit) return hit;
    const blocks = new Uint16Array(16 * 256 * 16);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const top = columnTop(cx * 16 + lx, cz * 16 + lz);
        if (top >= 0) blocks[(top << 8) | ((lz << 4) | lx)] = 1;
      }
    }
    const h = { blocks, minY: 0, height: 256 };
    heightCache.set(key, h);
    if (heightCache.size > 256) heightCache.delete(heightCache.keys().next().value);
    return h;
  }

  let s2Bridge = null;
  let s2Info;
  if (!structuresEnabled) {
    s2Info = emptyStructures2Info('structures disabled');
  } else if (s2opts) {
    s2Bridge = createLegacyStructures2({
      dim: 2, seed, tables: s2opts.tables, stateTable: s2opts.stateTable,
      js: s2opts.js === true, biomeAtQuart, heightChunk,
    });
    s2Info = s2Bridge.info;
  } else {
    s2Info = emptyStructures2Info('structures2 bridge not configured');
  }

  function genChunk(cx, cz) {
    const secs = new Array(24).fill(null);
    const set = (x, y, z, s2) => {
      if (y < -64 || y > 319) return;
      const si = (y + 64) >> 4;
      let s = secs[si];
      if (!s) { if ((s2 >> 4) === 0) return; s = secs[si] = new Uint16Array(4096); }
      s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] = s2;
    };
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const d = Math.hypot(x, z);
      // main island + outer islands
      const top = columnTop(x, z);
      if (top >= 40) for (let y = 40; y <= top; y++) set(x, y, z, st(ENDSTONE));
      for (const p of pillars) {
        const dx = x - p.x, dz = z - p.z;
        if (dx >= -1 && dx <= 1 && dz >= -1 && dz <= 1 && d < R) {
          for (let y = 62; y < 62 + p.h; y++) set(x, y, z, st(OBSIDIAN));
        }
      }
      // exit fountain: bedrock pillar + bowl near center, exit portal in it
      if (Math.abs(x - 2) + Math.abs(z - 2) <= 4 && d < R) {
        set(x, 63, z, st(BEDROCK));
        if (Math.abs(x - 2) <= 1 && Math.abs(z - 2) <= 1 && !(x === 2 && z === 2)) set(x, 64, z, st(BEDROCK));
        if (x === 2 && z === 2) set(x, 64, z, st(119));
      }
      // entry platform (vanilla spawns arrivals away from the island)
      if (Math.abs(x - 100) <= 2 && Math.abs(z) <= 2) {
        set(x, 48, z, st(OBSIDIAN));
        for (let y = 49; y <= 51; y++) set(x, y, z, st(AIR));
      }
    }
    const starts = {};
    if (structuresEnabled && s2Bridge && s2Bridge.ready) {
      const world = makeLegacyS2World(secs, cx, cz, stateTable);
      if (s2Bridge.placeChunk(0, cx, cz, world)) {
        for (const start of s2Bridge.startsForChunk(cx, cz)) starts[start.id] = start;
      }
    }
    return { sections: secs, biomes: new Uint8Array(256).fill(9), structures: { starts, References: {} } }; // 9 = sky
  }
  return { genChunk, seed, pillars, structures2Info: s2Info, biomeAtQuart, columnTop,
    structures2Chunk: (cx, cz) => (s2Bridge && s2Bridge.chunkStats ? s2Bridge.chunkStats(cx, cz) : { chunks: 0, placed: 0, blocks: 0, starts: 0 }) };
}
