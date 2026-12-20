// Serialize generated sections to Map Chunk column bytes, with sky-light +
// block-light flood fills so the client never sees black terrain.
//
// Chunk columns carry up to 24 sections (world y -64..319). The legacy 1.8
// generator still returns 16 sections (y 0..255); both layouts are accepted:
// a 24+ entry `secs` array uses section s = world y (s<<4)-64, and a 16 entry
// array keeps the old y = s<<4 indexing so old saves and generators still
// serialize bit-identically.
import { blocks as blockDefs } from '../modules/shared.js';
import { mcrsSync, Writer, isAir263, blockForState } from '../modules/shared.js';

const B263 = 35723, BIOME263 = 67;
const ceilLog2n = (n) => { let b = 0, v = 1; while (v < n) { v <<= 1; b++; } return b; };
const packLongs263 = (get, count, bits) => {
  const per = Math.floor(64 / bits);
  const out = new Array(Math.ceil(count / per)).fill(0n);
  for (let i = 0; i < count; i++) out[(i / per) | 0] |= BigInt(get(i)) << BigInt((i % per) * bits);
  return out;
};
function writeContainer263(w, get, count, directLimit, registrySize, minBits, values) {
  const pal = [];
  const map = new Map();
  const idx = new Uint16Array(count);
  for (let i = 0; i < count; i++) {
    const v = get(i) | 0;
    let k = map.get(v);
    if (k === undefined) { k = pal.length; map.set(v, k); pal.push(v); }
    idx[i] = k;
  }
  if (pal.length === 1) { w.varint(0).varint(pal[0]); return; }
  if (pal.length <= (1 << directLimit)) {
    const bits = Math.max(minBits, ceilLog2n(pal.length));
    w.varint(bits).varint(pal.length);
    for (const v of pal) w.varint(v);
    for (const L of packLongs263((i) => idx[i], count, bits)) w.i64(BigInt.asIntN(64, L));
    return;
  }
  const bits = Math.max(directLimit + 1, ceilLog2n(registrySize));
  w.varint(bits);
  for (const L of packLongs263((i) => values[i] | 0, count, bits)) w.i64(BigInt.asIntN(64, L));
}

// Standard 26.3 chunkData column: `height >> 4` sections starting at minY;
// each section = i16 nonEmpty, i16 fluids, block container, biome container.
// Works on native state arrays (or Section263) and the flat 24*64 biome grid.
export function serializeChunk263(sections263, biomes263, opts = {}) {
  const minY = Number.isFinite(opts.minY) ? opts.minY : -64;
  const height = Number.isFinite(opts.height) ? opts.height : 384;
  const count = height >> 4;
  const w = new Writer(4096);
  const zero = new Uint16Array(4096);
  let bitMap = 0;
  for (let k = 0; k < count; k++) {
    const worldY = minY + k * 16;
    const si = (worldY + 64) >> 4;
    const sec = sections263 && sections263[si];
    let states = zero, getBlock;
    if (sec) {
      if (sec.blocks && typeof sec.blocks.get === 'function') {
        states = new Uint16Array(4096);
        for (let i = 0; i < 4096; i++) states[i] = sec.blocks.get(i) | 0;
      } else if (typeof sec.get === 'function') {
        states = new Uint16Array(4096);
        for (let i = 0; i < 4096; i++) states[i] = sec.get(i & 15, i >> 8, (i >> 4) & 15) | 0;
      } else states = sec;
      getBlock = (i) => states[i] | 0;
    } else getBlock = () => 0;
    let nonEmpty = 0, fluids = 0;
    for (let i = 0; i < 4096; i++) {
      const st = getBlock(i);
      if (!st || isAir263(st)) continue;
      nonEmpty++;
      const nm = (blockForState(st) || {}).name;
      if (nm === 'water' || nm === 'lava' || nm === 'bubble_column') fluids++;
    }
    if (nonEmpty) bitMap |= 1 << si;
    w.i16(nonEmpty); w.i16(fluids);
    writeContainer263(w, getBlock, 4096, 8, B263, 4, states);
    const bs = new Uint8Array(64);
    if (biomes263 && biomes263.length >= si * 64 + 64) bs.set(biomes263.subarray(si * 64, si * 64 + 64));
    else bs.fill(41);
    writeContainer263(w, (i) => bs[i], 64, 3, BIOME263, 1, bs);
  }
  return { data: w.build(), bitMap, sectionCount: count, minY, height };
}

// Rebuild the 4x4x4 native biome grid from a 16x16 surface column map.
export function expandSurfaceBiomes263(surface, lastId = 41) {
  const out = new Uint8Array(24 * 64);
  for (let s = 0; s < 24; s++) for (let cz = 0; cz < 4; cz++) for (let cx = 0; cx < 4; cx++) {
    const v = surface ? (surface[((cz * 4) << 4) | (cx * 4)] ?? lastId) : lastId;
    for (let qy = 0; qy < 4; qy++) out[s * 64 + ((qy << 4) | (cz << 2) | cx)] = v;
  }
  return out;
}
export function surfaceFromFullBiomes263(full, minY = -64, height = 384, sampleY = 64) {
  const out = new Uint8Array(256);
  if (!full) { out.fill(41); return out; }
  let y = sampleY;
  if (!(y >= minY && y < minY + height)) y = minY + (height >> 1);
  const sy = Math.max(0, Math.min(23, (y + 64) >> 4));
  const qy = ((y + 64) & 15) >> 2;
  for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const idx = sy * 64 + ((qy << 4) | ((z >> 2) << 2) | (x >> 2));
    out[(z << 4) | x] = full[idx] ?? 41;
  }
  return out;
}
export function nativeBiomeIdsFromLegacy(biomes18, legacyId) {
  return null;
}

export const MAX_SECTIONS = 24;
export const MIN_WORLD_Y = -64;
export const MAX_WORLD_Y = 319;
const SECTION_CELLS = 4096;
const LIGHT_BYTES = 2048;

// Opaque/emissive/filter tables rebuilt from the client's block defs.
const OPQ = new Uint8Array(4096), EMI = new Uint8Array(4096), FLT = new Uint8Array(4096);
let tablesReady = false;
function tables() {
  if (tablesReady) return;
  tablesReady = true;
  OPQ.fill(0); EMI.fill(0); FLT.fill(15);
  for (let id = 0; id < 4096; id++) {
    const d = blockDefs[id];
    if (!d) continue;
    OPQ[id] = d.opaque ? 1 : 0;
    EMI[id] = d.emitLight || 0;
    // Legacy cells: real 26.3 lightBlock from the block row (`opacity`),
    // else the legacy 1.8 filterLight for mod/unknown rows.
    FLT[id] = typeof d.opacity === 'number' ? d.opacity : (d.filterLight === undefined ? 15 : d.filterLight);
  }
}

const DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
// Packed BFS queue: x 0..3, z 4..7, y offset 8..16 (9 bits, up to 384),
// light level 17..20. 2^21 entries covers 24 sections with re-enqueues.
const Q = new Uint32Array(1 << 21);
const Q_MASK = Q.length - 1;
// PERF: shared scratch (single-threaded page/worker per module instance —
// compute+serialize run back-to-back, never reentrantly). Saves ~200KB of
// alloc + copies per chunk (flat pack, sky/blk split).
const SHARED_FLAT = new Uint16Array(MAX_SECTIONS * SECTION_CELLS);
const SHARED_SKY = new Uint8Array(MAX_SECTIONS * LIGHT_BYTES);
const SHARED_BLK = new Uint8Array(MAX_SECTIONS * LIGHT_BYTES);
// Shared light counters: the main-thread Rust light wrapper and chunkio both
// add into this object so genStats().wasm.lightStats counts real light builds.
const LIGHT_STATS = (globalThis.__mcLightStats || (globalThis.__mcLightStats = {
  chunks: 0, rust: 0, fallback: 0, error: null,
}));
export function getLightStats() { return LIGHT_STATS; }
const FLT_STATE = new Uint8Array(65536), EMI_STATE = new Uint8Array(65536);
// Dense state tables for the Rust 24-section light kernel (same BFS rules as
// the JS fallback: opaque flag, emission, raw filter 0..15).
const OPQ_STATE = new Uint8Array(65536), FLT_RAW_STATE = new Uint8Array(65536);
let stateTablesReady = false;
function stateTables() {
  if (stateTablesReady) return;
  stateTablesReady = true;
  for (let s = 0; s < 65536; s++) {
    const id = s >> 4, meta = s & 15;
    const d = blockDefs[id];
    const om = d && Array.isArray(d.opacityMeta) ? d.opacityMeta[meta] : undefined;
    const f = typeof om === 'number' ? om : FLT[id];
    // Match the 1.8 chunkio attenuation: 0->-1, 1/2->-2, 3->-3, 15 opaque.
    FLT_STATE[s] = f >= 15 ? 15 : f <= 0 ? 0 : f === 1 ? 1 : f === 2 ? 1 : f - 1;
    EMI_STATE[s] = EMI[id];
    OPQ_STATE[s] = OPQ[id];
    FLT_RAW_STATE[s] = f;
  }
}

// A 24-entry column is the full-height -64..319 layout. A 16-entry column is
// the legacy 0..255 path. Anything shorter than 24 is treated as legacy.
function layout(secs) {
  const n = secs && secs.length >= MAX_SECTIONS ? MAX_SECTIONS : (secs ? Math.min(secs.length, 16) : 0);
  return { n, minY: n >= MAX_SECTIONS ? MIN_WORLD_Y : 0 };
}

const packCell = (x, z, yOff, l) => (x | (z << 4) | (yOff << 8) | (l << 17)) >>> 0;

// Flat variant: returns { skyFlat, blkFlat } (24*2048-byte nibble planes,
// section s at [s*2048, s*2048+2048)). Wasm views are zero-copy (valid until
// the next wasm call — serialize from them immediately); twin/fallback fills
// the shared arrays. Bit-identical bytes to computeLights for each layout.
export function computeLightsFlat(secs) {
  tables(); stateTables();
  LIGHT_STATS.chunks++;
  const { n, minY } = layout(secs);
  try {
    const m = mcrsSync();
    if (n === 16 && m && m.lightsComputeFlat) {
      const flat = new Uint16Array(16 * SECTION_CELLS);
      for (let s = 0; s < 16; s++) { const sec = secs[s]; if (sec) flat.set(sec, s * SECTION_CELLS); }
      const r = m.lightsComputeFlat(flat, OPQ, EMI, FLT);
      LIGHT_STATS.rust++;
      const skyFlat = new Uint8Array(MAX_SECTIONS * LIGHT_BYTES);
      const blkFlat = new Uint8Array(MAX_SECTIONS * LIGHT_BYTES);
      skyFlat.set(r.skyFlat, 0);
      blkFlat.set(r.blkFlat, 0);
      return { skyFlat, blkFlat };
    }
    if (n === MAX_SECTIONS && m && typeof m.lightsCompute24 === 'function') {
      SHARED_FLAT.fill(0);
      for (let s = 0; s < MAX_SECTIONS; s++) { const sec = secs[s]; if (sec) SHARED_FLAT.set(sec, s * SECTION_CELLS); }
      const r = m.lightsCompute24(SHARED_FLAT, OPQ_STATE, EMI_STATE, FLT_RAW_STATE);
      if (r && r.skyFlat && r.blkFlat) {
        LIGHT_STATS.rust++;
        return { skyFlat: r.skyFlat, blkFlat: r.blkFlat };
      }
      if (r && r.sky && r.blk) {
        LIGHT_STATS.rust++;
        SHARED_SKY.fill(0); SHARED_BLK.fill(0);
        for (let s = 0; s < MAX_SECTIONS; s++) {
          if (r.blk[s]) SHARED_BLK.set(r.blk[s], s * LIGHT_BYTES);
          if (r.sky[s]) SHARED_SKY.set(r.sky[s], s * LIGHT_BYTES);
        }
        return { skyFlat: SHARED_SKY, blkFlat: SHARED_BLK };
      }
    }
  } catch (e) { LIGHT_STATS.error = String((e && e.message) || e); }
  LIGHT_STATS.fallback++;
  const { sky, blk } = computeLights(secs);
  SHARED_SKY.fill(0); SHARED_BLK.fill(0);
  for (let s = 0; s < n; s++) {
    if (sky[s]) SHARED_SKY.set(sky[s], s * LIGHT_BYTES);
    if (blk[s]) SHARED_BLK.set(blk[s], s * LIGHT_BYTES);
  }
  return { skyFlat: SHARED_SKY, blkFlat: SHARED_BLK };
}

// Fill light arrays for one chunk. secs[s] = Uint16Array(4096) or null.
// Allocates all sections (air-only uppers still carry sky); callers serialize
// only block-bearing sections.
export function computeLights(secs) {
  tables(); stateTables();
  const { n, minY } = layout(secs);
  const maxY = minY + n * 16 - 1;
  // Fast path: one fused mcrs call on flat buffers for the legacy 16-section
  // layout. The 0..255 Rust export is not valid for the 24-section column; if
  // the core exposes lightsCompute24 we use it, otherwise the JS BFS below.
  try {
    const m = mcrsSync();
    if (n === 16 && m && m.lightsCompute) {
      const flat = new Uint16Array(16 * SECTION_CELLS);
      for (let s = 0; s < 16; s++) { const sec = secs[s]; if (sec) flat.set(sec, s * SECTION_CELLS); }
      const { sky: sf, blk: bf } = m.lightsCompute(flat, OPQ, EMI, FLT);
      const sky = new Array(n), blk = new Array(n);
      for (let s = 0; s < n; s++) {
        sky[s] = sf.slice(s * LIGHT_BYTES, s * LIGHT_BYTES + LIGHT_BYTES);
        blk[s] = bf.slice(s * LIGHT_BYTES, s * LIGHT_BYTES + LIGHT_BYTES);
      }
      return { sky, blk };
    }
    if (n === MAX_SECTIONS && m && typeof m.lightsCompute24 === 'function') {
      SHARED_FLAT.fill(0);
      for (let s = 0; s < MAX_SECTIONS; s++) { const sec = secs[s]; if (sec) SHARED_FLAT.set(sec, s * SECTION_CELLS); }
      const r = m.lightsCompute24(SHARED_FLAT, OPQ_STATE, EMI_STATE, FLT_RAW_STATE);
      if (r && r.sky && r.blk) {
        const sky = new Array(n), blk = new Array(n);
        for (let s = 0; s < n; s++) {
          sky[s] = r.sky[s] ? r.sky[s].slice() : new Uint8Array(LIGHT_BYTES);
          blk[s] = r.blk[s] ? r.blk[s].slice() : new Uint8Array(LIGHT_BYTES);
        }
        return { sky, blk };
      }
      if (r && r.skyFlat && r.blkFlat) {
        const sky = new Array(n), blk = new Array(n);
        for (let s = 0; s < n; s++) {
          sky[s] = r.skyFlat.slice(s * LIGHT_BYTES, (s + 1) * LIGHT_BYTES);
          blk[s] = r.blkFlat.slice(s * LIGHT_BYTES, (s + 1) * LIGHT_BYTES);
        }
        return { sky, blk };
      }
    }
  } catch (e) { LIGHT_STATS.error = String((e && e.message) || e); }
  const sky = new Array(n), blk = new Array(n);
  for (let s = 0; s < n; s++) { sky[s] = new Uint8Array(LIGHT_BYTES); blk[s] = new Uint8Array(LIGHT_BYTES); }
  let qh = 0, qt = 0;
  const push = (x, z, y, l) => {
    if (qt - qh >= Q_MASK) return; // full: keep existing entries, drop newest
    Q[qt & Q_MASK] = packCell(x, z, y - minY, l);
    qt++;
  };

  // 1. top-down sky seed: 15 above the first opaque block per column
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    for (let y = maxY; y >= minY; y--) {
      const sec = secs[(y - minY) >> 4];
      const ly = (y - minY) & 15;
      const id = sec ? (sec[(ly << 8) | (z << 4) | x] >> 4) : 0;
      if (OPQ[id]) break;
      const s = sky[(y - minY) >> 4], i = (ly << 8) | (z << 4) | x, j = i >> 1;
      if (i & 1) s[j] = 0xf0; else s[j] = (s[j] & 0xf0) | 0x0f;
      if (qt - qh < Q_MASK) push(x, z, y, 15);
    }
  }
  // 2. BFS sky through transparent cells
  while (qh < qt) {
    const e = Q[qh & Q_MASK]; qh++;
    const l = (e >>> 17) & 15;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 4) & 15, y = ((e >>> 8) & 511) + minY;
    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < minY || ny > maxY) continue;
      const si = (ny - minY) >> 4, ly = (ny - minY) & 15;
      const sec = secs[si];
      const st = sec ? sec[(ly << 8) | (nz << 4) | nx] : 0;
      const id = st >> 4;
      if (OPQ[id]) continue;
      const fl = FLT_RAW_STATE[st];
      const nl = l - 1 - (fl >= 3 ? 2 : fl >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      const s = sky[si], i = (ly << 8) | (nz << 4) | nx, j = i >> 1;
      const cur = (s[j] >> ((i & 1) << 2)) & 15;
      if (cur >= nl) continue;
      if (i & 1) s[j] = (s[j] & 0x0f) | (nl << 4); else s[j] = (s[j] & 0xf0) | nl;
      if (qt - qh < Q_MASK) push(nx, nz, ny, nl);
    }
  }
  // 3. block light: seed emissive cells, same BFS with (light - 1 - filter>=1)
  qh = 0; qt = 0;
  for (let s = 0; s < n; s++) {
    const sec = secs[s]; if (!sec) continue;
    for (let i = 0; i < SECTION_CELLS; i++) {
      const li = EMI[sec[i] >> 4];
      if (li > 0) {
        const y = minY + (s << 4) + (i >> 8), z = (i >> 4) & 15, x = i & 15;
        const b = blk[s], j = i >> 1;
        if (i & 1) b[j] = (b[j] & 0x0f) | (li << 4); else b[j] = (b[j] & 0xf0) | li;
        Q[qt & Q_MASK] = packCell(x, z, y - minY, li); qt++;
      }
    }
  }
  while (qh < qt) {
    const e = Q[qh & Q_MASK]; qh++;
    const l = (e >>> 17) & 15;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 4) & 15, y = ((e >>> 8) & 511) + minY;
    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < minY || ny > maxY) continue;
      const si = (ny - minY) >> 4, ly = (ny - minY) & 15;
      const sec = secs[si];
      const st = sec ? sec[(ly << 8) | (nz << 4) | nx] : 0;
      const id = st >> 4;
      if (OPQ[id]) continue;
      const nl = l - 1 - (FLT_RAW_STATE[st] >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      const b = blk[si], i = (ly << 8) | (nz << 4) | nx, j = i >> 1;
      const cur = (b[j] >> ((i & 1) << 2)) & 15;
      if (cur >= nl) continue;
      if (i & 1) b[j] = (b[j] & 0x0f) | (nl << 4); else b[j] = (b[j] & 0xf0) | nl;
      if (qt - qh < Q_MASK) push(nx, nz, ny, nl);
    }
  }
  return { sky, blk };
}

// Build the exact byte layout Chunk.load consumes: per section (blocks u16LE,
// blocklight, skylight), then 256 biome bytes. Returns { data, bitMap }.
export function serializeChunk(gen) {
  const { sections } = gen;
  return serializeChunkWithLightsFlat(gen, computeLightsFlat(sections));
}

// Same layout with precomputed lights (gen workers compute lights off the
// main thread; the server sends the bytes without recomputing).
export function serializeChunkWithLights(gen, lights) {
  const { sections, biomes } = gen;
  const { sky, blk } = lights;
  const { n } = layout(sections);
  let bitMap = 0, count = 0;
  for (let s = 0; s < n; s++) if (sections[s]) { bitMap |= (1 << s); count++; }
  const data = new Uint8Array(count * (8192 + 2048 + 2048) + 256);
  let o = 0;
  for (let s = 0; s < n; s++) {
    const sec = sections[s]; if (!sec) continue;
    for (let i = 0; i < 4096; i++) { data[o++] = sec[i] & 255; data[o++] = sec[i] >> 8; }
  }
  for (let s = 0; s < n; s++) if (sections[s]) {
    if (blk[s]) data.set(blk[s], o);
    o += 2048;
  }
  for (let s = 0; s < n; s++) if (sections[s]) {
    if (sky[s]) data.set(sky[s], o);
    o += 2048;
  }
  if (biomes) data.set(biomes, o);
  o += 256;
  return { data, bitMap };
}

// Flat-lights variant: copies nibble planes straight from the flats into the
// packet — skips the per-section split. Bit-identical bytes to
// serializeChunkWithLights.
export function serializeChunkWithLightsFlat(gen, lightsFlat) {
  const { sections, biomes } = gen;
  const { skyFlat, blkFlat } = lightsFlat;
  const { n } = layout(sections);
  let bitMap = 0, count = 0;
  for (let s = 0; s < n; s++) if (sections[s]) { bitMap |= (1 << s); count++; }
  const data = new Uint8Array(count * (8192 + 2048 + 2048) + 256);
  let o = 0;
  for (let s = 0; s < n; s++) {
    const sec = sections[s]; if (!sec) continue;
    for (let i = 0; i < 4096; i++) { data[o++] = sec[i] & 255; data[o++] = sec[i] >> 8; }
  }
  for (let s = 0; s < n; s++) if (sections[s]) {
    data.set(blkFlat.subarray(s * 2048, s * 2048 + 2048), o); o += 2048;
  }
  for (let s = 0; s < n; s++) if (sections[s]) {
    data.set(skyFlat.subarray(s * 2048, s * 2048 + 2048), o); o += 2048;
  }
  if (biomes) data.set(biomes, o);
  o += 256;
  return { data, bitMap };
}


// Native 26.3 state sections: only the raw u16 state ids per present section
// (light comes from the legacy chunkData packet). Layout: 4096 u16LE per
// present section, in section order; bitMap bit s marks section s present.
export function serializeNativeSections(sections) {
  let bitMap = 0, count = 0;
  for (let s = 0; s < MAX_SECTIONS; s++) if (sections && sections[s]) { bitMap |= (1 << s); count++; }
  const data = new Uint8Array(count * 8192);
  let o = 0;
  for (let s = 0; s < MAX_SECTIONS; s++) {
    const sec = sections && sections[s];
    if (!sec) continue;
    for (let i = 0; i < 4096; i++) {
      const v = sec[i] || 0;
      data[o++] = v & 255; data[o++] = v >> 8;
    }
  }
  return { data, bitMap };
}
