// Serialize generated sections to vanilla 1.8 Map Chunk column bytes, with
// sky-light + block-light flood fills so the client never sees black terrain.
import { blocks as blockDefs } from '../modules/shared.js';
import { mcrsSync } from '../modules/shared.js';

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
    FLT[id] = d.filterLight === undefined ? 15 : d.filterLight;
  }
}

const DIRS = [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]];
const Q = new Int32Array(1 << 20);
// PERF: shared scratch (single-threaded page/worker per module instance —
// compute+serialize run back-to-back, never reentrantly). Saves ~200KB of
// alloc + copies per chunk (flat pack, sky/blk split).
const SHARED_FLAT = new Uint16Array(65536);
const SHARED_SKY = new Uint8Array(32768);
const SHARED_BLK = new Uint8Array(32768);
// Shared light counters: the main-thread Rust light wrapper and chunkio both
// add into this object so genStats().wasm.lightStats counts real light builds.
const LIGHT_STATS = (globalThis.__mcLightStats || (globalThis.__mcLightStats = {
  chunks: 0, rust: 0, fallback: 0, error: null,
}));
export function getLightStats() { return LIGHT_STATS; }
const FLT_STATE = new Uint8Array(65536), EMI_STATE = new Uint8Array(65536);
let stateTablesReady = false;
function stateTables() {
  if (stateTablesReady) return;
  stateTablesReady = true;
  for (let s = 0; s < 65536; s++) {
    const id = s >> 4;
    const f = FLT[id];
    // Match the 1.8 chunkio attenuation: 0->-1, 1/2->-2, 3->-3, 15 opaque.
    FLT_STATE[s] = f >= 15 ? 15 : f <= 0 ? 0 : f === 1 ? 1 : f === 2 ? 1 : f - 1;
    EMI_STATE[s] = EMI[id];
  }
}

// Flat variant: returns { skyFlat, blkFlat } (32768-byte nibble planes,
// section s at [s*2048, s*2048+2048)). Wasm views are zero-copy (valid until
// the next wasm call — serialize from them immediately); twin/fallback
// fills the shared arrays. Bit-identical bytes to computeLights.
export function computeLightsFlat(secs) {
  tables();
  LIGHT_STATS.chunks++;
  try {
    const m = mcrsSync();
    if (m && m.lightsComputeFlat) {
      SHARED_FLAT.fill(0);
      for (let s = 0; s < 16; s++) { const sec = secs[s]; if (sec) SHARED_FLAT.set(sec, s * 4096); }
      const r = m.lightsComputeFlat(SHARED_FLAT, OPQ, EMI, FLT);
      LIGHT_STATS.rust++;
      return r;
    }
  } catch (e) { LIGHT_STATS.error = String((e && e.message) || e); }
  LIGHT_STATS.fallback++;
  const { sky, blk } = computeLights(secs);
  for (let s = 0; s < 16; s++) { SHARED_SKY.set(sky[s], s * 2048); SHARED_BLK.set(blk[s], s * 2048); }
  return { skyFlat: SHARED_SKY, blkFlat: SHARED_BLK };
}

// Fill light arrays for one chunk. secs[s] = Uint16Array(4096) or null.
// Allocates all 16 sections (air-only uppers still carry sky); callers serialize
// only block-bearing sections.
export function computeLights(secs) {  tables();
  // Fast path: one fused mcrs call on flat buffers (twin when wasm is still
  // loading, wasm after — bit-identical either way, nulls pack as air/0).
  try {
    const m = mcrsSync();
    if (m && m.lightsCompute) {
      SHARED_FLAT.fill(0);
      for (let s = 0; s < 16; s++) { const sec = secs[s]; if (sec) SHARED_FLAT.set(sec, s * 4096); }
      const { sky: sf, blk: bf } = m.lightsCompute(SHARED_FLAT, OPQ, EMI, FLT);
      const sky = new Array(16), blk = new Array(16);
      for (let s = 0; s < 16; s++) {
        sky[s] = sf.slice(s * 2048, s * 2048 + 2048);
        blk[s] = bf.slice(s * 2048, s * 2048 + 2048);
      }
      return { sky, blk };
    }
  } catch {}
  const sky = new Array(16), blk = new Array(16);
  for (let s = 0; s < 16; s++) { sky[s] = new Uint8Array(2048); blk[s] = new Uint8Array(2048); }
  let qh = 0, qt = 0;

  // 1. top-down sky seed: 15 above the first opaque block per column
  for (let x = 0; x < 16; x++) for (let z = 0; z < 16; z++) {
    for (let y = 255; y >= 0; y--) {
      const sec = secs[y >> 4];
      const id = sec ? (sec[((y & 15) << 8) | (z << 4) | x] >> 4) : 0;
      if (OPQ[id]) break;
      const s = sky[y >> 4], i = ((y & 15) << 8) | (z << 4) | x, j = i >> 1;
      if (i & 1) s[j] = 0xf0; else s[j] = (s[j] & 0xf0) | 0x0f;
      if (qt < Q.length) Q[qt++] = (y << 12) | (z << 8) | x | (15 << 20);
    }
  }
  // 2. BFS sky through transparent cells
  while (qh < qt) {
    const e = Q[qh++];
    const l = e >>> 20;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 8) & 15, y = (e >> 12) & 255;
    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255) continue;
      const sec = secs[ny >> 4];
      const id = sec ? (sec[((ny & 15) << 8) | (nz << 4) | nx] >> 4) : 0;
      if (OPQ[id]) continue;
      const fl = FLT[id];
      const nl = l - 1 - (fl >= 3 ? 2 : fl >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      const s = sky[ny >> 4], i = ((ny & 15) << 8) | (nz << 4) | nx, j = i >> 1;
      const cur = (s[j] >> ((i & 1) << 2)) & 15;
      if (cur >= nl) continue;
      if (i & 1) s[j] = (s[j] & 0x0f) | (nl << 4); else s[j] = (s[j] & 0xf0) | nl;
      if (qt < Q.length) Q[qt++] = (ny << 12) | (nz << 8) | nx | (nl << 20);
    }
  }
  // 3. block light: seed emissive cells, same BFS with (light - 1 - filter>=1)
  qh = 0; qt = 0;
  for (let s = 0; s < 16; s++) {
    const sec = secs[s]; if (!sec) continue;
    for (let i = 0; i < 4096; i++) {
      const li = EMI[sec[i] >> 4];
      if (li > 0) {
        const y = (s << 4) | (i >> 8), z = (i >> 4) & 15, x = i & 15;
        const b = blk[s], j = i >> 1;
        if (i & 1) b[j] = (b[j] & 0x0f) | (li << 4); else b[j] = (b[j] & 0xf0) | li;
        Q[qt++] = (y << 12) | (z << 8) | x | (li << 20);
      }
    }
  }
  while (qh < qt) {
    const e = Q[qh++];
    const l = e >>> 20;
    if (l <= 1) continue;
    const x = e & 15, z = (e >> 8) & 15, y = (e >> 12) & 255;
    for (let d = 0; d < 6; d++) {
      const nx = x + DIRS[d][0], ny = y + DIRS[d][1], nz = z + DIRS[d][2];
      if (nx < 0 || nx > 15 || nz < 0 || nz > 15 || ny < 0 || ny > 255) continue;
      const sec = secs[ny >> 4];
      const id = sec ? (sec[((ny & 15) << 8) | (nz << 4) | nx] >> 4) : 0;
      if (OPQ[id]) continue;
      const nl = l - 1 - (FLT[id] >= 1 ? 1 : 0);
      if (nl <= 0) continue;
      const b = blk[ny >> 4], i = ((ny & 15) << 8) | (nz << 4) | nx, j = i >> 1;
      const cur = (b[j] >> ((i & 1) << 2)) & 15;
      if (cur >= nl) continue;
      if (i & 1) b[j] = (b[j] & 0x0f) | (nl << 4); else b[j] = (b[j] & 0xf0) | nl;
      if (qt < Q.length) Q[qt++] = (ny << 12) | (nz << 8) | nx | (nl << 20);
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
  const { sky, blk } = lights;  let bitMap = 0;
  for (let s = 0; s < 16; s++) if (sections[s]) bitMap |= (1 << s);
  let n = 0;
  for (let s = 0; s < 16; s++) if (sections[s]) n++;
  const data = new Uint8Array(n * (8192 + 2048 + 2048) + 256);
  let o = 0;
  for (let s = 0; s < 16; s++) {
    const sec = sections[s]; if (!sec) continue;
    for (let i = 0; i < 4096; i++) { data[o++] = sec[i] & 255; data[o++] = sec[i] >> 8; }
  }
  for (let s = 0; s < 16; s++) if (sections[s]) { data.set(blk[s], o); o += 2048; }
  for (let s = 0; s < 16; s++) if (sections[s]) { data.set(sky[s], o); o += 2048; }
  data.set(biomes, o); o += 256;
  return { data, bitMap };
}

// Flat-lights variant: copies nibble planes straight from the 32768-byte
// flats (zero-copy from wasm views) into the packet — skips the 32-way
// section split. Bit-identical bytes to serializeChunkWithLights.
export function serializeChunkWithLightsFlat(gen, lightsFlat) {
  const { sections, biomes } = gen;
  const { skyFlat, blkFlat } = lightsFlat;
  let bitMap = 0;
  for (let s = 0; s < 16; s++) if (sections[s]) bitMap |= (1 << s);
  let n = 0;
  for (let s = 0; s < 16; s++) if (sections[s]) n++;
  const data = new Uint8Array(n * (8192 + 2048 + 2048) + 256);
  let o = 0;
  for (let s = 0; s < 16; s++) {
    const sec = sections[s]; if (!sec) continue;
    for (let i = 0; i < 4096; i++) { data[o++] = sec[i] & 255; data[o++] = sec[i] >> 8; }
  }
  for (let s = 0; s < 16; s++) if (sections[s]) { data.set(blkFlat.subarray(s * 2048, s * 2048 + 2048), o); o += 2048; }
  for (let s = 0; s < 16; s++) if (sections[s]) { data.set(skyFlat.subarray(s * 2048, s * 2048 + 2048), o); o += 2048; }
  data.set(biomes, o); o += 256;
  return { data, bitMap };
}
