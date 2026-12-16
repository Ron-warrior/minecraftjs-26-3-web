// Nether generator: vanilla-1.8-shaped dimension. Bedrock shell (floor +
// ceiling), netherrack mass with carved caves, lava seas at low level,
// soul-sand/gravel shore patches, glowstone ceiling blobs. API mirrors
// worldgen.js: createNetherGenerator(seed) -> { genChunk(cx,cz) } where
// genChunk returns { sections, biomes } (sections[s] = Uint16Array(4096)).
//
// Sections use the engine's 24-section layout: y = -64..319, section index
// (y + 64) >> 4, local y (y + 64) & 15. The nether occupies y 0..127.
//
// New 26.3 structures (nether fortress, bastion remnant, nether fossil) come
// from the Rust structures2 module through the wasm bridge when the caller
// passes opts.structures2 = { tables, stateTable, biomes263? }. If the bridge
// is missing or fails, the legacy fortress path below runs instead.
import {
  createLegacyStructures2, resolveBiomeIds263, makeLegacyS2World,
  emptyStructures2Info, NETHER_BIOME_IDS,
} from './vanilla26/structures2-legacy263.js';

const st = (id, meta = 0) => (id << 4) | meta;
const BEDROCK = 7, NETHERRACK = 87, LAVA = 11, GRAVEL = 13, SOULSAND = 88,
  GLOWSTONE = 89, AIR = 0;
const QUARTZ_ORE = 153, NBRICK = 112, FENCE = 113, SPAWNER = 52, WART = 115;
// Fortress lattice: one candidate per 24x24-chunk cell, ~50% hash-skipped
// (vanilla-flavored spacing/density; layout is a brick cross-deck with
// blaze spawners + a soulsand/wart patch, not seed-exact).
const FORT_LATTICE = 24;

function fortressOriginFor(fx, fz, seed) {
  if (hash2(fx, fz, seed ^ 0xf07) < 0.5) return null; // skipped cell
  const ox = fx * FORT_LATTICE * 16 + 8 * 16 + Math.floor((hash2(fx, fz, seed ^ 0xa1) - 0.5) * 128);
  const oz = fz * FORT_LATTICE * 16 + 8 * 16 + Math.floor((hash2(fx, fz, seed ^ 0xb3) - 0.5) * 128);
  const deckY = 62 + Math.floor(hash2(fx, fz, seed ^ 0xb2) * 8); // 62..69
  return { ox, oz, deckY };
}

function hash2(x, z, seed) {
  let h = (x * 374761393 + z * 668265263 + seed * 974634) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function hash3(x, y, z, seed) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 2246822519) + Math.imul(z, 668265263) + Math.imul(seed, 974634)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

// smooth value noise from the integer hashes (good enough for blobs/caves)
function noise2(x, z, seed) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const sx = xf * xf * (3 - 2 * xf), sz = zf * zf * (3 - 2 * zf);
  const a = hash2(xi, zi, seed), b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed), d = hash2(xi + 1, zi + 1, seed);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export function createNetherGenerator(seed, opts) {
  const structuresEnabled = !opts || opts.structures !== false;
  const s2opts = opts && opts.structures2 ? opts.structures2 : null;
  const stateTable = s2opts && s2opts.stateTable ? s2opts.stateTable : null;
  const biomeIds = resolveBiomeIds263(s2opts && s2opts.biomes263, NETHER_BIOME_IDS);

  // Deterministic 26.3 nether biome field (smooth value noise over quart
  // columns): nether_wastes is the largest region, followed by soul sand
  // valley, crimson/warped forests and basalt deltas. Fortresses/bastions pick
  // their type from the Rust complex RNG and test the tags on this biome.
  function biomeAtQuart(qx, qy, qz) {
    const n = noise2(qx * 0.045 + 100, qz * 0.045 - 50, seed ^ 0x4e21);
    if (n < 0.32) return biomeIds.soul_sand_valley;
    if (n < 0.36) return biomeIds.basalt_deltas;
    if (n < 0.48) return biomeIds.crimson_forest;
    if (n < 0.58) return biomeIds.warped_forest;
    return biomeIds.nether_wastes;
  }

  function setIn(secs, x, y, z, s2) {
    if (y < -64 || y > 319) return;
    const si = (y + 64) >> 4;
    let s = secs[si];
    if (!s) { if ((s2 >> 4) === 0) return; s = secs[si] = new Uint16Array(4096); }
    s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] = s2;
  }

  function getIn(secs, x, y, z) {
    if (y < -64 || y > 319) return 0;
    const s = secs[(y + 64) >> 4];
    return s ? s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] : 0;
  }

  // Base terrain only: no legacy fortresses, no structures2 blocks.
  function buildBase(cx, cz) {
    const secs = new Array(24).fill(null);
    const set = (x, y, z, s2) => setIn(secs, x, y, z, s2);
    for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
      const x = cx * 16 + lx, z = cz * 16 + lz;
      const r = hash2(x, z, seed ^ 0x9e37);
      const shore = noise2(x * 0.02, z * 0.02, seed ^ 0x51f);
      const lavaLvl = 30 + Math.floor(noise2(x * 0.01, z * 0.01, seed ^ 0x77) * 4);
      for (let y = 0; y < 128; y++) {
        let s2 = st(NETHERRACK);
        // caves: carved where two noise fields both run hot (vanilla-ish worms)
        const c1 = noise2(x * 0.05 + y * 0.07, z * 0.05 - y * 0.03, seed ^ 0xca9e);
        const c2 = noise2(x * 0.05 - y * 0.04, z * 0.05 + y * 0.06, seed ^ 0xbeef);
        if (y > 4 && y < 123 && Math.abs(c1 - 0.5) < 0.035 && Math.abs(c2 - 0.5) < 0.035) s2 = st(AIR);
        if (y === 0 || (y === 127) || (y === 1 && r < 0.5) || (y === 126 && r < 0.5)) s2 = st(BEDROCK);
        else if (y <= lavaLvl && (s2 >> 4) === 0) s2 = st(LAVA);
        else if ((s2 >> 4) === NETHERRACK && y >= lavaLvl - 2 && y <= lavaLvl + 2) {
          if (shore > 0.62) s2 = st(SOULSAND);
          else if (shore < 0.38) s2 = st(GRAVEL);
        }
        if ((s2 >> 4) !== 0) set(x, y, z, s2);
      }
      // glowstone ceiling blobs: hang under high ceilings
      if (hash2(x, z, seed ^ 0x910) < 0.02) {
        const top = 120 - Math.floor(hash2(x, z, seed ^ 0x1234) * 20);
        for (let dy = 0; dy < 4 + Math.floor(hash2(x, z, seed ^ 0x5678) * 3); dy++) {
          const y = top - dy;
          if (y > 4 && hash3(x, y, z, seed) < 0.7) set(x, y, z, st(GLOWSTONE));
        }
      }
    }
    // quartz veins: 10 per chunk, 3-6 ore each (vanilla nether is rich)
    for (let i = 0; i < 10; i++) {
      let x = cx * 16 + Math.floor(hash2(cx * 32 + i, cz * 32 - i, seed ^ 0x9a) * 16);
      let y = 15 + Math.floor(hash2(cx * 16 - i, cz * 16 + i, seed ^ 0x9b) * 90);
      let z = cz * 16 + Math.floor(hash2(cx * 32 - i, cz * 32 + i, seed ^ 0x9c) * 16);
      const n = 3 + Math.floor(hash2(cx + i, cz - i, seed ^ 0x9d) * 4);
      for (let k = 0; k < n; k++) {
        const cur = getIn(secs, x, y, z);
        if ((cur >> 4) === NETHERRACK) set(x, y, z, st(QUARTZ_ORE));
        x += Math.floor(hash3(x, y, z, seed ^ 0x91) * 3) - 1;
        y += Math.floor(hash3(x, y, z, seed ^ 0x92) * 3) - 1;
        z += Math.floor(hash3(x, y, z, seed ^ 0x93) * 3) - 1;
        x = cx * 16 + Math.max(0, Math.min(15, x - cx * 16));
        z = cz * 16 + Math.max(0, Math.min(15, z - cz * 16));
        y = Math.max(5, Math.min(120, y));
      }
    }
    return secs;
  }

  // Legacy fortress pass (cross-deck over the lattice neighborhood).
  function applyLegacyFortress(secs, cx, cz, starts) {
    const set = (x, y, z, s2) => setIn(secs, x, y, z, s2);
    const lfx = Math.floor(cx / FORT_LATTICE), lfz = Math.floor(cz / FORT_LATTICE);
    for (let dfx = -1; dfx <= 1; dfx++) for (let dfz = -1; dfz <= 1; dfz++) {
      const f = fortressOriginFor(lfx + dfx, lfz + dfz, seed);
      if (!f) continue;
      const { ox, oz, deckY } = f;
      if (cx * 16 + 15 < ox - 21 || cx * 16 > ox + 21 || cz * 16 + 15 < oz - 21 || cz * 16 > oz + 21) continue;
      const onDeck = (x, z) =>
        (x >= ox - 20 && x <= ox + 20 && z >= oz - 8 && z <= oz + 8) ||
        (x >= ox - 6 && x <= ox + 6 && z >= oz - 20 && z <= oz + 20);
      const onEdge = (x, z) =>
        (x === ox - 20 || x === ox + 20 || z === oz - 8 || z === oz + 8 ||
         x === ox - 6 || x === ox + 6 || z === oz - 20 || z === oz + 20) && onDeck(x, z);
      for (let lx = 0; lx < 16; lx++) for (let lz = 0; lz < 16; lz++) {
        const x = cx * 16 + lx, z = cz * 16 + lz;
        if (!onDeck(x, z)) continue;
        set(x, deckY, z, st(NBRICK));
        for (let y = deckY + 1; y <= deckY + 4; y++) set(x, y, z, st(AIR));
        // support pillar down to solid (max 28 deep)
        for (let y = deckY - 1; y >= deckY - 28 && y > 4; y--) {
          const cur = getIn(secs, x, y, z);
          const id = cur >> 4;
          if (id === NETHERRACK || id === QUARTZ_ORE || id === SOULSAND || id === GRAVEL || id === BEDROCK || id === NBRICK) break;
          set(x, y, z, st(NBRICK));
        }
        if (onEdge(x, z)) set(x, deckY + 1, z, st(FENCE));
      }
      // blaze spawners (deck coords, may sit in neighbor chunks — set() guards)
      const sp1 = [ox - 12, deckY + 1, oz], sp2 = [ox + 12, deckY + 1, oz];
      for (const [sx, sy, sz] of [sp1, sp2]) {
        if (sx >= cx * 16 && sx < cx * 16 + 16 && sz >= cz * 16 && sz < cz * 16 + 16)
          set(sx, sy, sz, st(SPAWNER));
      }
      // Fortress start: the chunk that holds the origin records it once, in
      // the vanilla structures.starts shape (the deck box the fortress covers).
      if (Math.floor(ox / 16) === cx && Math.floor(oz / 16) === cz) {
        starts['minecraft:fortress'] = {
          id: 'minecraft:fortress', ChunkX: cx, ChunkZ: cz,
          BB: [ox - 21, deckY, oz - 21, ox + 21, deckY + 4, oz + 21],
          Children: [], pieces: [], reference: { x: ox, y: deckY, z: oz },
        };
      }
      // nether-wart patch: 3x3 soulsand + stage-3 wart
      for (let dx = 0; dx < 3; dx++) for (let dz = 0; dz < 3; dz++) {
        const x = ox + 14 + dx, z = oz + 4 + dz;
        if (x < cx * 16 || x >= cx * 16 + 16 || z < cz * 16 || z >= cz * 16 + 16) continue;
        set(x, deckY, z, st(SOULSAND));
        set(x, deckY + 1, z, st(WART, 3));
      }
    }
  }

  // Height input for structures2. Only netherrack/soul sand/gravel/ores count:
  // bedrock and lava are ignored. Mode 1 ("floor", used by the fossil y
  // placement, which requires y > 32) is the solid floor in the nether
  // habitat band starting at y = 40; the legacy nether is solid netherrack
  // below that, so scanning lower would only return the bedrock shell at y=1
  // and fossils could never place. Mode 0 is the top solid under the ceiling.
  const NETHER_FLOOR_BAND = 40;
  const heightCache = new Map();
  function heightFromBase(secs) {
    const blocks = new Uint16Array(16 * 128 * 16);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const col = (lz << 4) | lx;
        let floor = NETHER_FLOOR_BAND, top = 0;
        for (let y = NETHER_FLOOR_BAND; y < 128; y++) {
          const s = secs[(y + 64) >> 4];
          if (!s) continue;
          const id = s[(((y + 64) & 15) << 8) | col] >> 4;
          if (id === 0 || id === BEDROCK || id === 10 || id === LAVA) continue;
          floor = y; break;
        }
        for (let y = 127; y >= 0; y--) {
          const s = secs[(y + 64) >> 4];
          if (!s) continue;
          const id = s[(((y + 64) & 15) << 8) | col] >> 4;
          if (id === 0 || id === BEDROCK || id === 10 || id === LAVA) continue;
          top = y; break;
        }
        blocks[(floor << 8) | col] = 1;
        blocks[(top << 8) | col] = 1;
      }
    }
    return { blocks, minY: 0, height: 128 };
  }
  function rememberHeight(cx, cz, h) {
    const key = cx + ',' + cz;
    heightCache.set(key, h);
    if (heightCache.size > 96) heightCache.delete(heightCache.keys().next().value);
  }
  function heightChunk(cx, cz) {
    const key = cx + ',' + cz;
    const hit = heightCache.get(key);
    if (hit) return hit;
    const h = heightFromBase(buildBase(cx, cz));
    rememberHeight(cx, cz, h);
    return h;
  }

  let s2Bridge = null;
  let s2Info;
  if (!structuresEnabled) {
    s2Info = emptyStructures2Info('structures disabled');
  } else if (s2opts) {
    s2Bridge = createLegacyStructures2({
      dim: 1, seed, tables: s2opts.tables, stateTable: s2opts.stateTable,
      js: s2opts.js === true, biomeAtQuart, heightChunk,
    });
    s2Info = s2Bridge.info;
  } else {
    s2Info = emptyStructures2Info('structures2 bridge not configured');
  }

  function genChunk(cx, cz) {
    const secs = buildBase(cx, cz);
    const starts = {};
    if (structuresEnabled) {
      let placed = false;
      if (s2Bridge && s2Bridge.ready) {
        if (!heightCache.has(cx + ',' + cz)) rememberHeight(cx, cz, heightFromBase(secs));
        const world = makeLegacyS2World(secs, cx, cz, stateTable);
        placed = s2Bridge.placeChunk(0, cx, cz, world);
        if (placed) {
          for (const start of s2Bridge.startsForChunk(cx, cz)) starts[start.id] = start;
        }
      }
      // JS fallback: bridge missing/failed for this dimension -> legacy fortress.
      if (!placed) applyLegacyFortress(secs, cx, cz, starts);
    }
    return { sections: secs, biomes: new Uint8Array(256).fill(8), structures: { starts, References: {} } }; // 8 = hell
  }
  return {
    genChunk, seed, structures2Info: s2Info, biomeAtQuart,
    structures2Chunk: (cx, cz) => (s2Bridge && s2Bridge.chunkStats ? s2Bridge.chunkStats(cx, cz) : { chunks: 0, placed: 0, blocks: 0, starts: 0 }),
    fortressOriginFor: (fx, fz) => fortressOriginFor(fx, fz, seed),
    fortLattice: FORT_LATTICE,
  };
}
