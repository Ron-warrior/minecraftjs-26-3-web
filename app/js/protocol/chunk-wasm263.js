// chunk-wasm263.js — driver for the Rust 26.3 chunk-column decoder
// (`k_chunk26_decode_into` in rustcore/src/chunk26_abi.rs).
//
// The JS `parseChunkColumn` / `parseChunkColumnValidated` in chunk-modern.js
// stay the source of truth and the fallback on every refusal or error. This
// module returns objects with the same shape as those functions:
//   { sections: [{nonEmpty, fluids, blocks, biomes}], count, consumed }
// where a container is {kind:'single'|'indirect'|'direct', bpe, palette, value?, indices?}.
//
// The wasm call runs on a dedicated instance (same pattern as
// codec-wasm263.js) so its allocator cannot touch the main instance's fixed
// scratch arenas. It is opt-out with `?chunk=js` or
// `globalThis.MC_CHUNK_WASM = false`; Node callers opt in with
// `initChunkWasm263()` or `setChunkWasmExports(exports)`.
const SECTION_STRIDE_MAX = 9404; // 28 + 4*(256+8) + 4096*2 + 64*2
const MAX_SECTIONS = 64;
const IN_CAP = 1 << 20;
const OUT_CAP = 4 + MAX_SECTIONS * SECTION_STRIDE_MAX;
const LE_PROBE = new Uint16Array(new Uint8Array([1, 0]).buffer);

let raw = null;          // wasm exports of the dedicated instance
let inPtr = 0;
let outPtr = 0;
let initPromise = null;
let initAttempted = false;
let initError = null;
const stats = { wasm: 0, refused: 0, forcedJs: 0, lastError: 0 };

function isNodeRuntime() {
  return typeof process !== 'undefined' && !!process.versions && !!process.versions.node;
}

export function chunkForcedJs() {
  try {
    if (globalThis.__mcChunkPath === 'js') return true;
    if (globalThis.MC_CHUNK_WASM === false) return true;
    if (typeof location !== 'undefined' && typeof location.search === 'string'
      && /[?&]chunk=js(?:&|$)/.test(location.search)) return true;
  } catch {}
  return false;
}

function b64Bytes(s) {
  const b64 = String(s).startsWith('data:') ? String(s).slice(String(s).indexOf(',') + 1) : String(s);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function loadWasmBytes() {
  const emb = globalThis.__MCRS_WASM_BYTES__;
  if (emb instanceof Uint8Array) return emb;
  if (emb instanceof ArrayBuffer) return new Uint8Array(emb);
  if (typeof emb === 'string' && emb.length) return b64Bytes(emb);
  const b64 = globalThis.__MCRS_WASM_B64;
  if (typeof b64 === 'string' && b64.length) return b64Bytes(b64);
  if (typeof fetch === 'function') {
    const base = (typeof location !== 'undefined' && location && location.href) ? location.href : undefined;
    for (const file of ['mcrs/pkg/mcjs_core.wasm', 'mcrs/pkg/mcrs_core.wasm']) {
      try {
        const url = base ? new URL(file, base).href : file;
        const res = await fetch(url);
        if (!res || !res.ok) continue;
        const buf = await res.arrayBuffer();
        if (buf && buf.byteLength) return new Uint8Array(buf);
      } catch {}
    }
  }
  return null;
}

function install(ex) {
  if (!ex || !ex.memory) throw new Error('chunk wasm: memory export missing');
  for (const name of ['mc_alloc', 'k_chunk26_decode_into', 'k_chunk26_error']) {
    if (typeof ex[name] !== 'function') throw new Error('chunk wasm: ' + name + ' missing');
  }
  if (typeof ex.k_chunk26_version === 'function' && ex.k_chunk26_version() !== 1) {
    throw new Error('chunk wasm: unexpected decoder version ' + ex.k_chunk26_version());
  }
  raw = ex;
  inPtr = ex.mc_alloc(IN_CAP) >>> 0;
  outPtr = ex.mc_alloc(OUT_CAP) >>> 0;
  if (!inPtr || !outPtr) throw new Error('chunk wasm: scratch allocation failed');
  initError = null;
  return ex;
}

async function doInit() {
  const bytes = await loadWasmBytes();
  if (!bytes || !bytes.length) throw new Error('chunk wasm bytes unavailable');
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return install(instance.exports);
}

/** Start (or await) the dedicated decoder instance. Never rejects. */
export function initChunkWasm263(retry = false) {
  if (chunkForcedJs()) return Promise.resolve(null);
  if (raw) return Promise.resolve(raw);
  if (initPromise) return initPromise;
  if (initAttempted && !retry) return Promise.resolve(null);
  initAttempted = true;
  initPromise = doInit()
    .catch((e) => { initError = String((e && e.message) || e); return null; })
    .finally(() => { initPromise = null; });
  return initPromise;
}

/** Test hook: use already-instantiated wasm exports as the dedicated instance. */
export function setChunkWasmExports(ex) {
  initAttempted = true;
  return install(ex);
}

export function resetChunkWasmStats() {
  stats.wasm = 0; stats.refused = 0; stats.forcedJs = 0; stats.lastError = 0;
}

export function chunkWasmStats() {
  const forced = chunkForcedJs();
  return {
    ok: !!raw && !forced,
    ready: !!raw,
    forced,
    error: forced ? 'chunk=js' : (raw ? null : (initError || 'chunk wasm not ready')),
    wasm: stats.wasm,
    refused: stats.refused,
    forcedJs: stats.forcedJs,
    lastError: stats.lastError,
  };
}

function maybeStartInit() {
  if (chunkForcedJs() || raw || initAttempted || initPromise) return;
  // Node reference harnesses stay on JS unless they opt in explicitly.
  if (isNodeRuntime()) return;
  initChunkWasm263().catch(() => {});
}

/**
 * Decode a 26.3 chunk section buffer through Rust.
 * opts: { stateLimit, biomeLimit } (0/undefined disables that bound).
 * Returns `{sections, count, consumed}` or null so the caller runs JS.
 */
export function decodeChunkColumnWasm(buffer, sectionCount, opts = {}) {
  if (chunkForcedJs()) { stats.forcedJs++; return null; }
  const ex = raw;
  if (!ex) { stats.refused++; maybeStartInit(); return null; }
  if (!buffer || typeof buffer.length !== 'number') { stats.refused++; return null; }
  const len = buffer.length >>> 0;
  if (len > IN_CAP || !Number.isInteger(sectionCount) || sectionCount < 0 || sectionCount > MAX_SECTIONS) {
    stats.refused++;
    return null;
  }
  const mem = new Uint8Array(ex.memory.buffer);
  if (len) mem.set(buffer, inPtr);
  const stateLimit = (opts.stateLimit || 0) >>> 0;
  const biomeLimit = (opts.biomeLimit || 0) >>> 0;
  let written = 0;
  try {
    written = ex.k_chunk26_decode_into(
      inPtr, len, outPtr, OUT_CAP, sectionCount, stateLimit, biomeLimit,
    ) >>> 0;
  } catch (e) {
    initError = String((e && e.message) || e);
    stats.refused++;
    return null;
  }
  if (!written) {
    stats.refused++;
    try { stats.lastError = ex.k_chunk26_error() >>> 0; } catch {}
    return null;
  }
  try {
    const buf = ex.memory.buffer;
    const dv = new DataView(buf, outPtr, written);
    const count = dv.getUint32(0, true);
    if (count !== sectionCount) { stats.refused++; return null; }
    const littleEndian = LE_PROBE[0] === 1;
    const sections = new Array(count);
    let o = 4;
    for (let i = 0; i < count; i++) {
      const base = o;
      const nonEmpty = dv.getInt16(base, true);
      const fluids = dv.getInt16(base + 2, true);
      const bk = dv.getUint8(base + 4);
      const bbpe = dv.getUint8(base + 5);
      const bik = dv.getUint8(base + 6);
      const bibpe = dv.getUint8(base + 7);
      const bplen = dv.getUint32(base + 8, true);
      const bval = dv.getUint32(base + 12, true);
      const biplen = dv.getUint32(base + 16, true);
      const bival = dv.getUint32(base + 20, true);
      const blongs = dv.getUint16(base + 24, true);
      const bilongs = dv.getUint16(base + 26, true);
      o = base + 28;
      let blockPalette = null;
      if (bk === 1) {
        blockPalette = new Array(bplen);
        for (let j = 0; j < bplen; j++) { blockPalette[j] = dv.getUint32(o, true); o += 4; }
      }
      let biomePalette = null;
      if (bik === 1) {
        biomePalette = new Array(biplen);
        for (let j = 0; j < biplen; j++) { biomePalette[j] = dv.getUint32(o, true); o += 4; }
      }
      const statesOff = o;
      o += 4096 * 2;
      const biomesOff = o;
      o += 64 * 2;
      const states = new Uint16Array(4096);
      const biomes = new Uint16Array(64);
      if (littleEndian) {
        new Uint8Array(states.buffer).set(mem.subarray(outPtr + statesOff, outPtr + statesOff + 8192));
        new Uint8Array(biomes.buffer).set(mem.subarray(outPtr + biomesOff, outPtr + biomesOff + 128));
      } else {
        for (let s = 0; s < 4096; s++) states[s] = dv.getUint16(statesOff + s * 2, true);
        for (let b = 0; b < 64; b++) biomes[b] = dv.getUint16(biomesOff + b * 2, true);
      }
      const blocks = bk === 0
        ? { kind: 'single', bpe: 0, palette: null, value: bval }
        : { kind: bk === 1 ? 'indirect' : 'direct', bpe: bbpe, palette: blockPalette, indices: states };
      const biome = bik === 0
        ? { kind: 'single', bpe: 0, palette: null, value: bival }
        : { kind: bik === 1 ? 'indirect' : 'direct', bpe: bibpe, palette: biomePalette, indices: biomes };
      // Long counts are part of the Rust header; JS consumers do not need
      // them, but keep parity with the parsed object's semantic fields.
      void blongs; void bilongs;
      sections[i] = { nonEmpty, fluids, blocks, biomes: biome };
    }
    if (o !== written) { stats.refused++; return null; }
    stats.wasm++;
    return { sections, count: sections.length, consumed: len };
  } catch (e) {
    initError = String((e && e.message) || e);
    stats.refused++;
    return null;
  }
}

// Start loading in browser pages as soon as this module is imported (network
// chunks arrive much later than the title load, so the decoder is usually
// ready for the first chunk; otherwise the JS path handles it).
maybeStartInit();
