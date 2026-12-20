// codec-wasm263.js — bridge between the Rust save codec (codec.rs) and the
// JS save format (app/js/world/nbt.js + app/js/world/anvil.js).
//
// The Rust core's codec exports use the Rust global allocator, whose heap
// starts near 3.5 MiB and grows upward. The main game instance keeps fixed
// scratch arenas at 6.25 MiB (d263), 8 MiB (physics), 10 MiB (terrain) and
// above, so codec calls on that instance overwrite live game data. This bridge
// therefore instantiates a second copy of the same mcjs_core.wasm with its own
// linear memory and calls the codec exports there. The dedicated instance has
// no fixed JS arenas, so its heap is free to grow without touching the game
// instance. The JS codec stays the ground truth and the fallback on any error.
//
// Flags:
//   ?codec=js              force the JS NBT + chunk codec (test override:
//                          globalThis.__mcCodecPath === 'js')
// Stats:
//   codecWasmStats() -> { ok, forced, ready, error, errors,
//                         nbt: {rust, js, fallback},
//                         chunk: {rust, js, fallback} }
//   `rust` = calls served by Rust; `js` = calls whose result came from the JS
//   codec; `fallback` = JS calls where Rust was wanted but unavailable/failed
//   (a forced `?codec=js` call counts as js, not as a fallback).
import { Byte, Short, Int, Long, Float, Double, ByteArray, IntArray, LongArray, ListTag, TAG, plain, readNbt } from './nbt.js';
import { blockStateFor } from '../lib/blocktable263.js';
import { vanillaProperties } from './blockprops.js';
import { biomeInfo } from './biomes.js';
import { blocks as sharedBlocks } from './blocks.js';

const TENC = new TextEncoder();
const TDEC = new TextDecoder();

// ---------------------------------------------------------------------------
// stats / flags / dedicated wasm instance

const stats = {
  nbt: { rust: 0, js: 0, fallback: 0 },
  chunk: { rust: 0, js: 0, fallback: 0 },
  errors: 0,
  lastError: null,
};

let codecRaw = null;
let codecReady = false;
let codecError = null;
let initPromise = null;
let initAttempted = false;
let tableCache = null; // { key, blob, raw }

export function codecForcedJs() {
  try {
    if (typeof location !== 'undefined' && location && typeof location.search === 'string') {
      if (/[?&]codec=js(?:&|$)/.test(location.search)) return true;
    }
  } catch {}
  try {
    if (typeof globalThis !== 'undefined' && globalThis.__mcCodecPath === 'js') return true;
  } catch {}
  return false;
}

function recordError(e) {
  stats.errors++;
  const msg = String((e && e.message) || e);
  stats.lastError = msg;
  codecError = msg;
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

async function doInit() {
  const bytes = await loadWasmBytes();
  if (!bytes || !bytes.length) throw new Error('codec wasm bytes unavailable');
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;
  if (!ex || !ex.memory) throw new Error('codec wasm: memory export missing');
  for (const name of ['codec_alloc', 'codec_setup', 'codec_version', 'codec_nbt_encode',
    'codec_nbt_decode', 'codec_chunk_encode', 'codec_chunk_decode', 'codec_out_ptr', 'codec_out_len']) {
    if (typeof ex[name] !== 'function') throw new Error('codec wasm: ' + name + ' missing');
  }
  if (ex.codec_version() !== 1) throw new Error('codec wasm: unexpected version ' + ex.codec_version());
  if (typeof ex.mcrs_version === 'function' && ex.mcrs_version() !== 4) {
    throw new Error('codec wasm: unexpected core version ' + ex.mcrs_version());
  }
  codecRaw = ex;
  codecReady = true;
  codecError = null;
  return ex;
}

// Start (or await) the dedicated codec instance. Resolves to the raw exports,
// or null when forced to JS or when the core/bytes are unavailable. Failures
// never throw: callers stay on the JS fallback. Pass true to retry a failed
// load explicitly.
export function initCodecWasm(retry = false) {
  if (codecForcedJs()) return Promise.resolve(null);
  if (codecReady) return Promise.resolve(codecRaw);
  if (initPromise) return initPromise;
  if (initAttempted && !retry) return Promise.resolve(null);
  initAttempted = true;
  initPromise = doInit()
    .catch((e) => { recordError(e); return null; })
    .finally(() => { initPromise = null; });
  return initPromise;
}

function isNodeRuntime() {
  return typeof process !== 'undefined' && !!process.versions && !!process.versions.node;
}

function maybeStartInit() {
  if (codecForcedJs() || codecReady || initAttempted || initPromise) return;
  // In Node the parity harnesses (codec-diff) measure the JS reference; they
  // must not silently switch their reference path to Rust when the wasm bytes
  // happen to be present. Browser callers auto-start the codec instance; Node
  // callers opt in with initCodecWasm().
  if (isNodeRuntime()) return;
  initCodecWasm().catch(() => {});
}

export function codecWasmStats() {
  const forced = codecForcedJs();
  const ready = !!codecReady;
  // A runtime error from one call stays in `lastError`/`errors`, but once the
  // codec is ready it is usable again; `error` reports current availability.
  const error = forced ? 'codec=js' : (ready ? null : (codecError || 'codec wasm not ready'));
  return {
    ok: ready && !forced,
    forced,
    ready,
    error,
    errors: stats.errors,
    lastError: stats.lastError,
    nbt: { rust: stats.nbt.rust, js: stats.nbt.js, fallback: stats.nbt.fallback },
    chunk: { rust: stats.chunk.rust, js: stats.chunk.js, fallback: stats.chunk.fallback },
  };
}

// ---------------------------------------------------------------------------
// wasm call helpers (views are rebuilt after every call: memory may grow)

function codecCall(fn, input) {
  const raw = codecRaw;
  if (!raw) throw new Error('codec wasm not ready');
  const ptr = raw.codec_alloc(input.length);
  if (!ptr) throw new Error('codec_alloc failed');
  new Uint8Array(raw.memory.buffer).set(input, ptr);
  const rc = raw[fn](ptr, input.length);
  if (rc !== 0) throw new Error(fn + ' returned ' + rc);
  const op = raw.codec_out_ptr();
  const ol = raw.codec_out_len();
  return new Uint8Array(raw.memory.buffer.slice(op, op + ol));
}

function codecSetup(blob) {
  const raw = codecRaw;
  if (!raw) throw new Error('codec wasm not ready');
  const ptr = raw.codec_alloc(blob.length);
  if (!ptr) throw new Error('codec_alloc failed');
  new Uint8Array(raw.memory.buffer).set(blob, ptr);
  const rc = raw.codec_setup(ptr, blob.length);
  if (rc !== 0) throw new Error('codec_setup returned ' + rc);
}

// ---------------------------------------------------------------------------
// byte buffers (little-endian TDF/JDF/blobs), same layout as codec-diff.mjs

class WBuf {
  constructor(cap = 1024) {
    this.b = new Uint8Array(cap);
    this.dv = new DataView(this.b.buffer);
    this.n = 0;
  }
  need(x) {
    if (this.n + x <= this.b.length) return;
    let cap = this.b.length * 2;
    while (cap < this.n + x) cap *= 2;
    const nb = new Uint8Array(cap);
    nb.set(this.b.subarray(0, this.n));
    this.b = nb;
    this.dv = new DataView(nb.buffer);
  }
  u8(v) { this.need(1); this.b[this.n++] = v & 0xff; }
  u16le(v) { this.need(2); this.dv.setUint16(this.n, v & 0xffff, true); this.n += 2; }
  u32le(v) { this.need(4); this.dv.setUint32(this.n, v >>> 0, true); this.n += 4; }
  i32le(v) { this.need(4); this.dv.setInt32(this.n, v | 0, true); this.n += 4; }
  i64le(v) { this.need(8); this.dv.setBigInt64(this.n, BigInt.asIntN(64, BigInt(v)), true); this.n += 8; }
  f32le(v) { this.need(4); this.dv.setFloat32(this.n, v, true); this.n += 4; }
  f64le(v) { this.need(8); this.dv.setFloat64(this.n, v, true); this.n += 8; }
  i64be(v) { this.need(8); this.dv.setBigInt64(this.n, BigInt.asIntN(64, BigInt(v)), false); this.n += 8; }
  f64be(v) { this.need(8); this.dv.setFloat64(this.n, v, false); this.n += 8; }
  bytes(a) { this.need(a.length); this.b.set(a, this.n); this.n += a.length; }
  str32(s) {
    const e = TENC.encode(String(s));
    this.u32le(e.length);
    this.bytes(e);
  }
  out() { return this.b.slice(0, this.n); }
}

class RBuf {
  constructor(b) {
    this.b = b;
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    this.p = 0;
  }
  need(n) {
    if (this.p + n > this.b.length) throw new Error('buffer truncated at ' + this.p + ' (+' + n + ')');
  }
  u8() { this.need(1); return this.b[this.p++]; }
  u16le() { this.need(2); const v = this.dv.getUint16(this.p, true); this.p += 2; return v; }
  u32le() { this.need(4); const v = this.dv.getUint32(this.p, true); this.p += 4; return v; }
  i32le() { this.need(4); const v = this.dv.getInt32(this.p, true); this.p += 4; return v; }
  i16le() { this.need(2); const v = this.dv.getInt16(this.p, true); this.p += 2; return v; }
  i8() { this.need(1); const v = this.dv.getInt8(this.p); this.p += 1; return v; }
  i64le() { this.need(8); const v = this.dv.getBigInt64(this.p, true); this.p += 8; return v; }
  f32le() { this.need(4); const v = this.dv.getFloat32(this.p, true); this.p += 4; return v; }
  f64le() { this.need(8); const v = this.dv.getFloat64(this.p, true); this.p += 8; return v; }
  bytes(n) { this.need(n); const s = this.b.subarray(this.p, this.p + n); this.p += n; return s; }
  str32() { const n = this.u32le(); return TDEC.decode(this.bytes(n)); }
}

// ---------------------------------------------------------------------------
// NBT <-> TDF helpers (same typing rules as app/js/world/nbt.js)

function tdfTypeOf(v) {
  if (v instanceof Byte) return TAG.BYTE;
  if (v instanceof Short) return TAG.SHORT;
  if (v instanceof Int) return TAG.INT;
  if (v instanceof Long) return TAG.LONG;
  if (v instanceof Float) return TAG.FLOAT;
  if (v instanceof Double) return TAG.DOUBLE;
  if (v instanceof ByteArray) return TAG.BYTE_ARRAY;
  if (v instanceof IntArray) return TAG.INT_ARRAY;
  if (v instanceof LongArray) return TAG.LONG_ARRAY;
  if (v instanceof ListTag || Array.isArray(v)) return TAG.LIST;
  if (typeof v === 'string') return TAG.STRING;
  if (typeof v === 'bigint') return TAG.LONG;
  if (v && typeof v === 'object') return TAG.COMPOUND;
  return -1;
}

function tdfPayload(w, type, v) {
  switch (type) {
    case TAG.BYTE: w.u8(v instanceof Byte ? v.value : Number(v)); break;
    case TAG.SHORT: w.u16le((v instanceof Short ? v.value : Number(v)) & 0xffff); break;
    case TAG.INT: w.i32le(v instanceof Int ? v.value : Number(v)); break;
    case TAG.LONG: w.i64le(v instanceof Long || typeof v === 'bigint' ? (v.value ?? v) : BigInt(v)); break;
    case TAG.FLOAT: w.f32le(v instanceof Float ? v.value : Number(v)); break;
    case TAG.DOUBLE: w.f64le(v instanceof Double ? v.value : Number(v)); break;
    case TAG.BYTE_ARRAY: { const a = v.value; w.u32le(a.length); w.bytes(a); break; }
    case TAG.INT_ARRAY: {
      const a = v.value; w.u32le(a.length);
      for (let i = 0; i < a.length; i++) w.i32le(a[i]);
      break;
    }
    case TAG.LONG_ARRAY: {
      const a = v.value; w.u32le(a.length);
      for (let i = 0; i < a.length; i++) w.i64le(a[i]);
      break;
    }
    case TAG.STRING: w.str32(String(v)); break;
    case TAG.LIST: {
      const items = v instanceof ListTag ? v.value : v;
      let t2 = v instanceof ListTag ? v.type : (items.length ? tdfTypeOf(items[0]) : TAG.END);
      if (t2 < 0) t2 = TAG.COMPOUND;
      w.u8(t2); w.u32le(items.length);
      for (const it of items) {
        w.u8(t2);
        tdfPayloadForce(w, t2, it);
      }
      break;
    }
    case TAG.COMPOUND: {
      const es = Object.entries(v);
      w.u32le(es.length);
      for (const [k, val] of es) {
        const t2 = tdfTypeOf(val);
        if (t2 < 0) throw new Error('tdf: cannot write value at "' + k + '"');
        w.str32(k); w.u8(t2); tdfPayload(w, t2, val);
      }
      break;
    }
    default: throw new Error('tdf: bad tag type ' + type);
  }
}

function tdfPayloadForce(w, type, v) {
  if (type === TAG.COMPOUND && (!v || typeof v !== 'object' || Array.isArray(v)
    || v instanceof Int || v instanceof Byte || v instanceof Short || v instanceof Long
    || v instanceof Float || v instanceof Double)) {
    // Object.entries(primitive) is empty: an empty compound, like JS
    w.u32le(0);
    return;
  }
  if (type === TAG.LIST && !(v instanceof ListTag) && !Array.isArray(v)) {
    w.u8(TAG.END); w.u32le(0);
    return;
  }
  tdfPayload(w, type, v);
}

function tdfEncodeValue(w, v) {
  const t = tdfTypeOf(v);
  if (t < 0) throw new Error('tdfEncodeValue: bad value');
  w.u8(t);
  tdfPayload(w, t, v);
}

function tdfEncodeRoot(name, value) {
  const w = new WBuf(4096);
  w.str32(name || '');
  tdfEncodeValue(w, value);
  return w.out();
}

function tdfDecodePayload(r, t) {
  switch (t) {
    case TAG.BYTE: return new Byte(r.i8());
    case TAG.SHORT: return new Short(r.i16le());
    case TAG.INT: return new Int(r.i32le());
    case TAG.LONG: return new Long(r.i64le());
    case TAG.FLOAT: return new Float(r.f32le());
    case TAG.DOUBLE: return new Double(r.f64le());
    case TAG.BYTE_ARRAY: { const n = r.u32le(); return new ByteArray(r.bytes(n).slice()); }
    case TAG.STRING: return r.str32();
    case TAG.LIST: {
      const et = r.u8(); const n = r.u32le();
      const items = [];
      for (let i = 0; i < n; i++) {
        const t2 = r.u8();
        items.push(tdfDecodePayload(r, t2));
      }
      return new ListTag(et, items);
    }
    case TAG.COMPOUND: {
      const n = r.u32le(); const out = {};
      for (let i = 0; i < n; i++) {
        const k = r.str32();
        const t2 = r.u8();
        out[k] = tdfDecodePayload(r, t2);
      }
      return out;
    }
    case TAG.INT_ARRAY: {
      const n = r.u32le(); const a = new Int32Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i32le();
      return new IntArray(a);
    }
    case TAG.LONG_ARRAY: {
      const n = r.u32le(); const a = new BigInt64Array(n);
      for (let i = 0; i < n; i++) a[i] = r.i64le();
      return new LongArray(a);
    }
    default: throw new Error('tdf decode: bad tag ' + t);
  }
}

function tdfDecodeValue(r) {
  const t = r.u8();
  return tdfDecodePayload(r, t);
}

// ---------------------------------------------------------------------------
// JDF encoder (plain JS tree for structure starts)

function jdfEncode(w, v) {
  if (v === null || v === undefined) { w.u8(0); return; }
  if (v === false) { w.u8(1); return; }
  if (v === true) { w.u8(2); return; }
  if (typeof v === 'number') {
    if (Number.isInteger(v) && Number.isSafeInteger(v)) { w.u8(3); w.i64be(BigInt(v)); }
    else { w.u8(4); w.f64be(v); }
    return;
  }
  if (typeof v === 'bigint') { w.u8(3); w.i64be(v); return; }
  if (typeof v === 'string') { w.u8(5); w.str32(v); return; }
  if (Array.isArray(v)) {
    w.u8(6); w.u32le(v.length);
    for (const it of v) jdfEncode(w, it);
    return;
  }
  if (v instanceof Byte || v instanceof Short || v instanceof Int || v instanceof Long
    || v instanceof Float || v instanceof Double || v instanceof ByteArray
    || v instanceof IntArray || v instanceof LongArray || v instanceof ListTag) {
    const tt = tdfTypeOf(v);
    w.u8(100 + tt);
    tdfPayload(w, tt, v);
    return;
  }
  if (typeof v === 'object' && v.constructor === Object) {
    const es = Object.entries(v);
    w.u8(7); w.u32le(es.length);
    for (const [k, val] of es) { w.str32(k); jdfEncode(w, val); }
    return;
  }
  throw new Error('jdfEncode: unsupported value ' + typeof v);
}

// ---------------------------------------------------------------------------
// table binary (block states, biomes, heightmap flags, light filter/emit)

const RENAME_263 = {
  grass: 'grass_block', tallgrass: 'short_grass', double_plant: 'tall_grass',
  reeds: 'sugar_cane', log: 'oak_log', log2: 'dark_oak_log', leaves: 'oak_leaves',
  leaves2: 'dark_oak_leaves', planks: 'oak_planks', wool: 'white_wool',
  carpet: 'white_carpet', snow_layer: 'snow', water: 'water', flowing_water: 'water',
  lava: 'lava', flowing_lava: 'lava', grass_path: 'dirt_path',
  unpowered_repeater: 'repeater', powered_repeater: 'repeater',
  unpowered_comparator: 'comparator', powered_comparator: 'comparator',
  lit_redstone_ore: 'redstone_ore', lit_furnace: 'furnace',
  unlit_redstone_torch: 'redstone_torch', redstone_torch: 'redstone_torch',
  wooden_door: 'oak_door', wooden_pressure_plate: 'oak_pressure_plate',
  wooden_button: 'oak_button', double_stone_slab: 'stone_slab',
  stone_slab: 'stone_slab', double_wooden_slab: 'oak_slab', wooden_slab: 'oak_slab',
  end_portal_frame: 'end_portal_frame', mob_spawner: 'spawner',
  quartz_block: 'quartz_block', hay_block: 'hay_block', coal_block: 'coal_block',
  iron_bars: 'iron_bars', brick_block: 'bricks', nether_brick: 'nether_bricks',
  stonebrick: 'stone_bricks', flower_pot: 'flower_pot', skull: 'skeleton_skull',
  banner: 'white_banner', standing_banner: 'white_banner',
  wall_banner: 'white_banner', pufferfish: 'pufferfish', fish: 'cod', cooked_fish: 'cooked_cod',
};

const FLUID = new Set(['water', 'lava', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);
const NON_BLOCKING = /(_sapling|_flower|_torch|_sign|_banner|_carpet|_button|_pressure_plate|_rail|_vine|_grass|^short_grass$|^tall_grass$|^fern$|^large_fern$|^dandelion$|^poppy$|^dead_bush$|^brown_mushroom$|^red_mushroom$|^sugar_cane$|^lily_pad$|^snow$|^redstone_wire$|^tripwire$|^lever$|^structure_void$|^air$|^cave_air$|^void_air$|^light$)/;

function modernName(id, nf) {
  if (id === 340) return 'minecraft:copper_ore';
  if (id === 341) return 'minecraft:deepslate_copper_ore';
  const rawN = (nf(id) || 'stone').replace(/^minecraft:/, '');
  return 'minecraft:' + (RENAME_263[rawN] || rawN);
}

function stateForTable(id, meta, nf) {
  const t = blockStateFor(id, meta);
  const name = t ? t.name : modernName(id, nf);
  const rawProps = t ? { ...t.properties } : vanillaProperties(id, meta, nf(id));
  const props = [];
  for (const [k, v] of Object.entries(rawProps || {})) {
    if (v === undefined || v === null) continue;
    props.push([k, v === true ? 'true' : v === false ? 'false' : String(v)]);
  }
  return { name, props };
}

// Legacy cells: light opacity from the block row's real 26.3 lightBlock
// (`opacity`, or `opacityMeta` when the mapped meta variants differ). Before
// the block table is initialized (Node unit tests without initBlocks), keep
// the old non-air default so existing byte snapshots stay identical.
function dataOpacity263(id, meta = 0) {
  const d = sharedBlocks && sharedBlocks[id];
  if (!d) return id === 0 ? 0 : 15;
  if (Array.isArray(d.opacityMeta)) {
    const v = d.opacityMeta[meta & 15];
    if (typeof v === 'number') return v;
  }
  if (typeof d.opacity === 'number') return d.opacity;
  if (d.filterLight !== undefined) return d.filterLight;
  return id === 0 ? 0 : 15;
}

function buildTableBlob(ctx) {
  const nf = (ctx && ctx.nameForId) || (() => 'stone');
  const names = [];
  const nameIdx = new Map();
  const propSets = [];
  const propIdx = new Map();
  const stateName = new Uint16Array(65536);
  const stateProps = new Uint16Array(65536);
  for (let id = 0; id < 4096; id++) {
    for (let meta = 0; meta < 16; meta++) {
      const { name, props } = stateForTable(id, meta, nf);
      let ni = nameIdx.get(name);
      if (ni === undefined) { ni = names.length; nameIdx.set(name, ni); names.push(name); }
      stateName[id * 16 + meta] = ni;
      if (!props.length) {
        stateProps[id * 16 + meta] = 0xffff;
      } else {
        const key = JSON.stringify(props);
        let pi = propIdx.get(key);
        if (pi === undefined) { pi = propSets.length; propIdx.set(key, pi); propSets.push(props); }
        stateProps[id * 16 + meta] = pi;
      }
    }
  }
  // heightmap flags: chunkToNbt calls heightmapLongs(chunk, kind) with no ctx,
  // so stateName(id, {}) uses blockStateFor(id, 0) or 'stone'
  const hmMotion = new Uint8Array(4096);
  const hmFluid = new Uint8Array(4096);
  for (let id = 0; id < 4096; id++) {
    const t = blockStateFor(id, 0);
    const nm = t ? t.name.replace('minecraft:', '') : 'stone';
    hmMotion[id] = NON_BLOCKING.test(nm) ? 0 : 1;
    hmFluid[id] = FLUID.has(nm) ? 1 : 0;
  }
  // light tables from ctx.opacity / ctx.filterLight / ctx.emitLight (or the
  // real block-row opacity, then the old non-air default)
  const filterOf = (ctx && (ctx.opacity || ctx.filterLight)) || dataOpacity263;
  const emitOf = (ctx && ctx.emitLight) || (() => 0);
  const lightFilter = new Uint8Array(65536);
  const lightEmit = new Uint8Array(65536);
  for (let st = 0; st < 65536; st++) {
    const id = st >> 4, meta = st & 15;
    lightFilter[st] = filterOf(id, meta, nf(id)) & 0xff;
    lightEmit[st] = emitOf(id, meta, nf(id)) & 0xff;
  }
  const w = new WBuf(1 << 18);
  w.u32le(0x544a434d); // "MCJT"
  w.u32le(1);
  w.u32le(names.length);
  for (const n of names) w.str32(n);
  w.u32le(propSets.length);
  for (const p of propSets) {
    w.u32le(p.length);
    for (const [k, v] of p) { w.str32(k); w.str32(v); }
  }
  for (let i = 0; i < 65536; i++) { w.u16le(stateName[i]); w.u16le(stateProps[i]); }
  w.u32le(256);
  for (let i = 0; i < 256; i++) w.str32('minecraft:' + ((biomeInfo(i).name) || 'plains'));
  w.bytes(hmMotion);
  w.bytes(hmFluid);
  w.bytes(lightFilter);
  w.bytes(lightEmit);
  return w.out();
}

function tableKey(ctx) {
  const nf = (ctx && ctx.nameForId) || (() => 'stone');
  const names = new Array(4096);
  for (let id = 0; id < 4096; id++) names[id] = nf(id);
  const biomes = new Array(256);
  for (let i = 0; i < 256; i++) biomes[i] = biomeInfo(i).name || 'plains';
  return {
    names: names.join('\u0001'),
    biomes: biomes.join('\u0001'),
    filter: (ctx && (ctx.opacity || ctx.filterLight)) || dataOpacity263,
    emit: (ctx && ctx.emitLight) || null,
  };
}

function sameTableKey(a, b) {
  return !!a && !!b && a.names === b.names && a.biomes === b.biomes
    && a.filter === b.filter && a.emit === b.emit;
}

function ensureTable(ctx, raw) {
  const c = ctx || {};
  // All chunks of one writeRegions call share the same ctx object: reuse the
  // table without rescanning 4096 block names per chunk.
  if (tableCache && tableCache.raw === raw && tableCache.ctx === c) return;
  const key = tableKey(c);
  if (tableCache && tableCache.raw === raw && sameTableKey(tableCache.key, key)) {
    tableCache.ctx = c;
    return;
  }
  const blob = buildTableBlob(c);
  codecSetup(blob);
  tableCache = { key, blob, raw, ctx: c };
}

// ---------------------------------------------------------------------------
// chunk input building and decoded-output parsing
//
// The Rust decoder writes CDEC v1 for legacy chunks and CDEC v2 when the NBT
// carries native 26.3 sections (Freebuff.sections263/minY/height). CDEC v2 is
// the v1 layout followed by: i32 minY, i32 height, 24 u8 presence flags and
// 4096 little-endian u16 26.3 state ids per present native section.

function buildChunkInput(chunk, extras, ctx) {
  const w = new WBuf(131072);
  w.u32le(0x434e4543); // "CENC"
  w.u32le(1);
  w.i32le(chunk.cx | 0);
  w.i32le(chunk.cz | 0);
  w.i32le((ctx.dataVersion ?? 5023) | 0);
  w.i64le(ctx.lastUpdate ?? chunk.lastUpdate ?? 0);
  w.i64le(ctx.inhabitedTime ?? chunk.inhabitedTime ?? 0);
  const secs = chunk.sections || [];
  for (let s = 0; s < 24; s++) w.u8(secs[s] ? 1 : 0);
  for (let s = 0; s < 24; s++) {
    const sec = secs[s];
    if (!sec) continue;
    for (let i = 0; i < 4096; i++) w.u16le(sec[i] & 0xffff);
  }
  const bio = chunk.biomes ? Array.from(chunk.biomes) : [];
  const b256 = new Uint8Array(256);
  for (let i = 0; i < 256 && i < bio.length; i++) b256[i] = bio[i] & 0xff;
  w.bytes(b256);
  const props = (extras && extras.props) || null;
  if (props && props.size) {
    w.u32le(props.size);
    for (const [idx, p] of props) {
      w.u32le(idx >>> 0);
      const es = Object.entries(p).filter(([, v]) => v !== undefined && v !== null);
      w.u16le(es.length);
      for (const [k, v] of es) {
        w.str32(k);
        w.str32(v === true ? 'true' : v === false ? 'false' : String(v));
      }
    }
  } else {
    w.u32le(0);
  }
  const listVal = (arr) => new ListTag(TAG.COMPOUND, arr || []);
  const body = (val) => {
    const t = new WBuf(1024);
    tdfEncodeValue(t, val);
    return t.out();
  };
  w.bytes(body(listVal((extras && extras.blockEntities) || chunk.blockEntities || [])));
  w.bytes(body(listVal((extras && extras.entities) || [])));
  w.bytes(body(listVal((extras && extras.scheduledTicks) || [])));
  w.bytes(body(listVal((extras && extras.fluidTicks) || [])));
  const rawRefs = (extras && extras.structures && extras.structures.References)
    || (chunk.structures && chunk.structures.References) || {};
  const rawStarts = (extras && extras.structures && extras.structures.starts)
    || (chunk.structures && chunk.structures.starts) || {};
  w.u8(7); // JDF object { References, starts }
  w.u32le(2);
  w.str32('References'); jdfEncode(w, rawRefs);
  w.str32('starts'); jdfEncode(w, rawStarts);
  return w.out();
}

function parseDecoded(bytes) {
  const r = new RBuf(bytes);
  const magic = TDEC.decode(r.bytes(4));
  if (magic !== 'CDEC') throw new Error('decoded blob: bad magic ' + magic);
  const ver = r.u32le();
  if (ver !== 1 && ver !== 2) throw new Error('decoded blob: bad version ' + ver);
  const cx = r.i32le();
  const cz = r.i32le();
  const props = new Map();
  const hasProps = r.u8();
  if (hasProps) {
    const n = r.u32le();
    for (let i = 0; i < n; i++) {
      const cell = r.u32le();
      const wl = r.u8() !== 0;
      const hasShape = r.u8();
      const shape = hasShape ? r.str32() : null;
      props.set(cell, { waterlogged: wl, shape });
    }
  }
  const sections = new Array(24).fill(null);
  for (let s = 0; s < 24; s++) {
    if (!r.u8()) continue;
    const sec = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) sec[i] = r.u16le();
    sections[s] = sec;
  }
  const biomes = new Uint8Array(256);
  biomes.set(r.bytes(256));
  const nSB = r.u32le();
  const sectionBiomes = [];
  for (let i = 0; i < nSB; i++) {
    if (!r.u8()) { sectionBiomes.push(null); continue; }
    const len = r.u32le();
    const tdf = r.bytes(len);
    const rr = new RBuf(tdf);
    sectionBiomes.push(plain(tdfDecodeValue(rr)));
  }
  const readField = () => {
    const len = r.u32le();
    const tdf = r.bytes(len);
    const rr = new RBuf(tdf);
    return plain(tdfDecodeValue(rr));
  };
  const blockEntities = readField();
  const entities = readField();
  const scheduledTicks = readField();
  const fluidTicks = readField();
  const structures = readField();
  let sections263 = null;
  let minY;
  let height;
  let anyNative = false;
  if (ver === 2) {
    minY = r.i32le();
    height = r.i32le();
    sections263 = new Array(24).fill(null);
    for (let s = 0; s < 24; s++) {
      if (!r.u8()) continue;
      const sec = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) sec[i] = r.u16le();
      sections263[s] = sec;
      anyNative = true;
    }
  }
  if (r.p !== bytes.length) throw new Error('decoded blob: trailing bytes ' + (bytes.length - r.p));
  const out = {
    cx, cz, props: props.size ? props : null, sections, biomes, sectionBiomes,
    blockEntities, entities, scheduledTicks, fluidTicks, structures,
  };
  if (ver === 2) {
    out.sections263 = sections263;
    out.minY = minY;
    out.height = height;
    if (anyNative) {
      out.stateFormat = 'mc263';
      const b263 = new Uint8Array(1536);
      for (let s = 0; s < 24; s++) for (let c = 64 * s; c < 64 * s + 64; c++) {
        const cell = c & 63, qy = cell >> 4, qz = (cell >> 2) & 3, qx = cell & 3;
        const col = ((qz * 4) << 4) | (qx * 4);
        b263[c] = biomes[col] ?? 41;
      }
      out.biomes263 = b263;
      delete out.sections;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// public codec entry points used by nbt.js / anvil.js
// Each returns null when the JS path must run (flag, not ready, or error) and
// records the call in the stats counters. On success returns the Rust result.

export function codecEncodeNbt(rootName, rootValue) {
  if (codecForcedJs()) { stats.nbt.js++; return null; }
  if (!codecReady) { maybeStartInit(); stats.nbt.js++; stats.nbt.fallback++; return null; }
  try {
    const tdf = tdfEncodeRoot(rootName || '', rootValue);
    const out = codecCall('codec_nbt_encode', tdf);
    stats.nbt.rust++;
    return out;
  } catch (e) {
    recordError(e);
    stats.nbt.js++; stats.nbt.fallback++;
    return null;
  }
}

export function codecDecodeNbt(bytes) {
  if (codecForcedJs()) { stats.nbt.js++; return null; }
  if (!codecReady) { maybeStartInit(); stats.nbt.js++; stats.nbt.fallback++; return null; }
  try {
    const out = codecCall('codec_nbt_decode', bytes);
    const r = new RBuf(out);
    const name = r.str32();
    const value = tdfDecodeValue(r);
    if (r.p !== out.length) throw new Error('codec_nbt_decode: trailing bytes ' + (out.length - r.p));
    stats.nbt.rust++;
    return { name, value };
  } catch (e) {
    recordError(e);
    stats.nbt.js++; stats.nbt.fallback++;
    return null;
  }
}

export function codecEncodeChunk(chunk, extras, ctx = {}) {
  if (codecForcedJs()) { stats.chunk.js++; return null; }
  if (!codecReady) { maybeStartInit(); stats.chunk.js++; stats.chunk.fallback++; return null; }
  // A native 26.3 chunk makes anvil.computeLights use the 26.3 opacity and
  // emission tables; the codec table carries the legacy chunk tables the live
  // save path uses. Fall back to JS so the bytes stay identical. Native chunks
  // still decode through Rust (CDEC v2 returns sections263/minY/height);
  // ?codec=js forces both encode and decode onto the JS codec.
  if (chunk && (chunk.stateFormat === 'mc263' || chunk.sections263 || chunk.secs263 || ctx.stateFormat === 'mc263')) {
    stats.chunk.js++; stats.chunk.fallback++;
    return null;
  }
  try {
    ensureTable(ctx, codecRaw);
    const input = buildChunkInput(chunk, extras || {}, ctx);
    const out = codecCall('codec_chunk_encode', input);
    stats.chunk.rust++;
    return out;
  } catch (e) {
    recordError(e);
    stats.chunk.js++; stats.chunk.fallback++;
    return null;
  }
}

export function codecDecodeChunk(nbtBytes) {
  if (codecForcedJs()) { stats.chunk.js++; return null; }
  if (!codecReady) { maybeStartInit(); stats.chunk.js++; stats.chunk.fallback++; return null; }
  try {
    const raw = codecCall('codec_chunk_decode', nbtBytes);
    const parsed = parseDecoded(raw);
    if (parsed && parsed.stateFormat === 'mc263') {
      try {
        const { value } = readNbt(nbtBytes);
        const fb = plain(value).Freebuff;
        if (fb && fb.biomes263 && fb.biomes263.length === 1536) parsed.biomes263 = Uint8Array.from(fb.biomes263);
      } catch {}
    }
    stats.chunk.rust++;
    return parsed;
  } catch (e) {
    recordError(e);
    stats.chunk.js++; stats.chunk.fallback++;
    return null;
  }
}
