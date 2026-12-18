// codec-diff.mjs — Rust chunk save/load and NBT codec (codec.rs) vs the JS
// save path (app/js/world/nbt.js + app/js/world/anvil.js), case for case.
//
//   node rustcore/tools/codec-diff.mjs [--json] [--quick]
//
// What is compared:
//   1. NBT encode/decode: every tag type, nested compounds, empty typed lists,
//      long strings (up to 65535 bytes, UTF-8), long arrays (IntArray,
//      LongArray, ByteArray, long lists), negative numbers and special floats.
//      Rust encode bytes must equal JS writeNbt bytes; Rust decode TDF bytes
//      must equal the canonical TDF of JS readNbt (name + typed tree).
//   2. Chunks: real chunks from the game's 26.3 generator (seeds 42, 0, 263;
//      spawn and far windows, 300+ chunks) plus edge chunks: no block
//      entities, with block entities, empty sections, negative Y and negative
//      chunk coordinates, fallback block ids, every table block state,
//      long strings and long arrays inside block entities, structures,
//      heightmap edge columns and custom light filter/emit maps.
//      For every chunk:
//        * legacy parity: JS chunkToNbt + writeNbt bytes must equal Rust
//          codec_chunk_encode (for native chunks, sections263 is stripped from
//          a shallow copy so the legacy JS encoder is still compared)
//        * JS readRegion(JS region) decoded data must equal Rust
//          codec_chunk_decode of the same NBT (sections, biomes, props,
//          section biomes, block entities, entities, ticks, structures)
//        * JS readRegion of a region file built from the Rust NBT bytes must
//          agree with both (so the JS reader loads the Rust bytes)
//        * native 26.3 chunks also go through JS native encode -> JS
//          readRegion vs Rust codec_chunk_decode CDEC v2, comparing
//          sections263, minY, height and stateFormat (Rust chunk encode is
//          legacy-only by design)
//      Timing covers only the codec calls (encode: chunk NBT bytes; decode:
//      Rust raw NBT decode vs JS readRegion, which also inflates zlib).
//
// Both directions use the same context (nameForId from app/data/blocks.json,
// biome table from app/data/biomes.json, extras per chunk). The table binary
// loaded by codec_setup is built here from the same block table the JS writer
// reads (app/js/lib/blocktable263.js, app/js/world/blockprops.js).
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const QUICK = process.argv.includes('--quick');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
const nbt = await import(ROOT + 'app/js/world/nbt.js');
const {
  Byte, Short, Int, Long, Float, Double, ByteArray, IntArray, LongArray, ListTag, TAG,
  writeNbt, readNbt, plain,
} = nbt;
const anvil = await import(ROOT + 'app/js/world/anvil.js');
const { chunkToNbt, writeRegion, readRegion } = anvil;
const { blockStateFor } = await import(ROOT + 'app/js/lib/blocktable263.js');
const { vanillaProperties } = await import(ROOT + 'app/js/world/blockprops.js');
const { initBiomes, biomeInfo } = await import(ROOT + 'app/js/world/biomes.js');
const { deflate } = await import(ROOT + 'app/js/lib/pako.esm.mjs');

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
initBiomes(biomes18, null, null);

const nameForId = (id) => (blocks18[id] && blocks18[id].name) || 'stone';

const api = await loadMcrs();
try {
  const { setEngineCore } = await import(ROOT + 'app/js/local/vanilla26/engine-wasm263.js');
  if (api && api.raw) setEngineCore(api);
} catch {}
const raw = api && api.raw;
if (!raw || typeof raw.codec_chunk_encode !== 'function') {
  console.error('codec-diff: wasm core has no codec exports (run node tools/build-rust.mjs)');
  process.exit(1);
}

// ---------------------------------------------------------------------------
// wasm bridge

function memU8() { return new Uint8Array(raw.memory.buffer); }
function codecCall(fn, input) {
  const ptr = raw.codec_alloc(input.length);
  if (!ptr) throw new Error('codec_alloc failed');
  memU8().set(input, ptr);
  const rc = raw[fn](ptr, input.length);
  if (rc !== 0) throw new Error(fn + ' returned ' + rc);
  const op = raw.codec_out_ptr();
  const ol = raw.codec_out_len();
  return new Uint8Array(raw.memory.buffer.slice(op, op + ol));
}
function codecSetup(table) {
  const ptr = raw.codec_alloc(table.length);
  if (!ptr) throw new Error('codec_alloc failed');
  memU8().set(table, ptr);
  const rc = raw.codec_setup(ptr, table.length);
  if (rc !== 0) throw new Error('codec_setup returned ' + rc);
}
if (raw.codec_version() !== 1) {
  console.error('codec-diff: unexpected codec version ' + raw.codec_version());
  process.exit(1);
}

// ---------------------------------------------------------------------------
// byte buffers

const TENC = new TextEncoder();
const TDEC = new TextDecoder();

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

// payload written for a list's declared element type (JS writePayload(w, type2, it))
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

function modernName(id) {
  if (id === 340) return 'minecraft:copper_ore';
  if (id === 341) return 'minecraft:deepslate_copper_ore';
  const rawN = (nameForId(id) || 'stone').replace(/^minecraft:/, '');
  return 'minecraft:' + (RENAME_263[rawN] || rawN);
}

const FLUID = new Set(['water', 'lava', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);
const NON_BLOCKING = /(_sapling|_flower|_torch|_sign|_banner|_carpet|_button|_pressure_plate|_rail|_vine|_grass|^short_grass$|^tall_grass$|^fern$|^large_fern$|^dandelion$|^poppy$|^dead_bush$|^brown_mushroom$|^red_mushroom$|^sugar_cane$|^lily_pad$|^snow$|^redstone_wire$|^tripwire$|^lever$|^structure_void$|^air$|^cave_air$|^void_air$|^light$)/;

function stateForTable(id, meta) {
  const t = blockStateFor(id, meta);
  const name = t ? t.name : modernName(id);
  const rawProps = t ? { ...t.properties } : vanillaProperties(id, meta, nameForId(id));
  const props = [];
  for (const [k, v] of Object.entries(rawProps || {})) {
    if (v === undefined || v === null) continue;
    props.push([k, v === true ? 'true' : v === false ? 'false' : String(v)]);
  }
  return { name, props };
}

function buildTableBlob(ctx) {
  const names = [];
  const nameIdx = new Map();
  const propSets = [];
  const propIdx = new Map();
  const stateName = new Uint16Array(65536);
  const stateProps = new Uint16Array(65536);
  for (let id = 0; id < 4096; id++) {
    for (let meta = 0; meta < 16; meta++) {
      const { name, props } = stateForTable(id, meta);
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
  // light tables from ctx.filterLight / ctx.emitLight (or the JS defaults)
  const filterOf = ctx.filterLight || ((id) => (id === 0 ? 0 : 15));
  const emitOf = ctx.emitLight || (() => 0);
  const nf = ctx.nameForId || (() => 'stone');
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

// ---------------------------------------------------------------------------
// chunk input building and decoded-output parsing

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
  const out = { cx, cz, props, sections, biomes, sectionBiomes, blockEntities, entities, scheduledTicks, fluidTicks, structures };
  if (ver === 2) {
    // Native 26.3 chunks: dimension height plus raw sections263 (engine-indexed).
    out.minY = r.i32le();
    out.height = r.i32le();
    out.sections263 = new Array(24).fill(null);
    for (let s = 0; s < 24; s++) {
      if (!r.u8()) continue;
      const sec = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) sec[i] = r.u16le();
      out.sections263[s] = sec;
    }
    out.stateFormat = 'mc263';
  }
  if (r.p !== bytes.length) throw new Error('decoded blob: trailing bytes ' + (bytes.length - r.p));
  return out;
}

// ---------------------------------------------------------------------------
// comparison helpers

function bytesEqual(a, b) {
  if (a.length !== b.length) return { ok: false, why: 'length ' + a.length + ' != ' + b.length };
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return { ok: false, why: 'first diff at ' + i + ' (' + a[i] + ' != ' + b[i] + ')' };
  }
  return { ok: true };
}

function deepEq(a, b) {
  if (a === b) return true;
  if (typeof a === 'bigint' || typeof b === 'bigint') return typeof a === 'bigint' && typeof b === 'bigint' && a === b;
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return Number.isNaN(a) && Number.isNaN(b);
  const aView = ArrayBuffer.isView(a), bView = ArrayBuffer.isView(b);
  if (aView || bView) {
    if (!aView || !bView || a.constructor !== b.constructor || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEq(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    if (!deepEq(a[ka[i]], b[kb[i]])) return false;
  }
  return true;
}

function compareDecoded(jsd, rustd, label, bad) {
  const fail = (msg) => { if (bad.length < 40) bad.push(label + ': ' + msg); return false; };
  if (jsd.cx !== rustd.cx || jsd.cz !== rustd.cz) return fail('pos js ' + jsd.cx + ',' + jsd.cz + ' rust ' + rustd.cx + ',' + rustd.cz);
  const nativeDecode = jsd.stateFormat === 'mc263' || rustd.stateFormat === 'mc263';
  if (!nativeDecode) {
    for (let s = 0; s < 24; s++) {
      const a = jsd.sections[s], b = rustd.sections[s];
      if (!a !== !b) return fail('section ' + s + ' presence js=' + !!a + ' rust=' + !!b);
      if (!a) continue;
      for (let i = 0; i < 4096; i++) {
        if (a[i] !== b[i]) return fail('section ' + s + ' cell ' + i + ' js=' + a[i] + ' rust=' + b[i]);
      }
    }
  }
  for (let i = 0; i < 256; i++) {
    if (jsd.biomes[i] !== rustd.biomes[i]) return fail('biome ' + i + ' js=' + jsd.biomes[i] + ' rust=' + rustd.biomes[i]);
  }
  const jp = jsd.props || new Map();
  const rp = rustd.props || new Map();
  if (jp.size !== rp.size) return fail('props size js=' + jp.size + ' rust=' + rp.size);
  for (const [k, v] of jp) {
    const rv = rp.get(k);
    if (!rv) return fail('props missing cell ' + k);
    if (!!v.waterlogged !== !!rv.waterlogged) return fail('prop waterlogged cell ' + k);
    const jsShape = v.shape == null ? null : v.shape;
    if (jsShape !== rv.shape) return fail('prop shape cell ' + k + ' js=' + jsShape + ' rust=' + rv.shape);
  }
  if (jsd.sectionBiomes.length !== rustd.sectionBiomes.length) {
    return fail('sectionBiomes len js=' + jsd.sectionBiomes.length + ' rust=' + rustd.sectionBiomes.length);
  }
  for (let i = 0; i < jsd.sectionBiomes.length; i++) {
    if (!deepEq(jsd.sectionBiomes[i], rustd.sectionBiomes[i])) return fail('sectionBiomes[' + i + '] differs');
  }
  for (const f of ['blockEntities', 'entities', 'scheduledTicks', 'fluidTicks', 'structures']) {
    if (!deepEq(jsd[f], rustd[f])) {
      return fail(f + ' differs: js=' + safeStringify(jsd[f]).slice(0, 160) + ' rust=' + safeStringify(rustd[f]).slice(0, 160));
    }
  }
  const jsNative = jsd.sections263 || null;
  const rustNative = rustd.sections263 || null;
  if (!!jsNative !== !!rustNative) {
    return fail('native sections263 presence js=' + !!jsNative + ' rust=' + !!rustNative);
  }
  if (jsNative) {
    if (jsNative.length !== 24 || rustNative.length !== 24) {
      return fail('native sections263 length js=' + jsNative.length + ' rust=' + rustNative.length);
    }
    for (let s = 0; s < 24; s++) {
      const a = jsNative[s], b = rustNative[s];
      if (!a !== !b) return fail('native section ' + s + ' presence js=' + !!a + ' rust=' + !!b);
      if (!a) continue;
      for (let i = 0; i < 4096; i++) {
        if (a[i] !== b[i]) return fail('native section ' + s + ' cell ' + i + ' js=' + a[i] + ' rust=' + b[i]);
      }
    }
    if (jsd.minY !== rustd.minY || jsd.height !== rustd.height) {
      return fail('native height js=' + jsd.minY + '/' + jsd.height + ' rust=' + rustd.minY + '/' + rustd.height);
    }
    if (jsd.stateFormat !== rustd.stateFormat) {
      return fail('native stateFormat js=' + jsd.stateFormat + ' rust=' + rustd.stateFormat);
    }
  }
  return true;
}

function findTreeDiff(a, b, path = '') {
  if (a instanceof Byte || a instanceof Short || a instanceof Int || a instanceof Long
    || a instanceof Float || a instanceof Double || a instanceof ByteArray
    || a instanceof IntArray || a instanceof LongArray) {
    const av = a.value, bv = b && b.value;
    if (av instanceof ArrayBuffer && av.length !== undefined) { /* typed array */ }
    const eqA = (typeof av === 'bigint' || typeof av === 'number') && String(av) === String(bv);
    if (ArrayBuffer.isView(av) || ArrayBuffer.isView(bv)) {
      if (av.length === bv.length) {
        for (let i = 0; i < av.length; i++) {
          if (String(av[i]) !== String(bv[i])) return path + '[' + i + '] js=' + av[i] + ' rust=' + bv[i];
        }
        return null;
      }
    }
    return eqA ? null : path + ' js=' + String(av).slice(0, 60) + ' (' + (a.constructor && a.constructor.name) + ') rust=' + String(bv).slice(0, 60) + ' (' + (b && b.constructor && b.constructor.name) + ')';
  }
  if (a instanceof ListTag || Array.isArray(a)) {
    const ai = a instanceof ListTag ? a.value : a;
    const bi = b instanceof ListTag ? b.value : b;
    if (!bi || ai.length !== bi.length) return path + ' length js=' + ai.length + ' rust=' + (bi ? bi.length : 'none');
    if (a instanceof ListTag && a.type !== b.type) return path + ' list type js=' + a.type + ' rust=' + b.type;
    for (let i = 0; i < ai.length; i++) {
      const d = findTreeDiff(ai[i], bi[i], path + '[' + i + ']');
      if (d) return d;
    }
    return null;
  }
  if (a && typeof a === 'object') {
    const ka = Object.keys(a), kb = b && typeof b === 'object' ? Object.keys(b) : [];
    if (ka.join(',') !== kb.join(',')) return path + ' keys js=' + ka.slice(0, 8).join(',') + ' rust=' + kb.slice(0, 8).join(',');
    for (const k of ka) {
      const d = findTreeDiff(a[k], b[k], path + '.' + k);
      if (d) return d;
    }
    return null;
  }
  return String(a) === String(b) ? null : path + ' js=' + a + ' rust=' + b;
}

function safeStringify(v) {
  try {
    return JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x.toString() + 'n' : x));
  } catch { return String(v); }
}

// Build a one-chunk region file around raw NBT bytes (layout of writeRegion).
function regionFromNbt(cx, cz, nbtBytes) {
  const SECTOR = 4096;
  const packed = deflate(nbtBytes, { level: 6 });
  const payload = new Uint8Array(5 + packed.length);
  new DataView(payload.buffer).setUint32(0, packed.length + 1);
  payload[4] = 2;
  payload.set(packed, 5);
  const sectors = Math.ceil(payload.length / SECTOR);
  const out = new Uint8Array((2 + sectors) * SECTOR);
  const dv = new DataView(out.buffer);
  const ix = ((cx & 31) + 32 * (cz & 31)) & 1023;
  dv.setUint32(ix * 4, ((2 & 0xffffff) << 8) | (sectors & 0xff));
  dv.setUint32(SECTOR + ix * 4, 1700000);
  out.set(payload, 2 * SECTOR);
  return out;
}

// ---------------------------------------------------------------------------
// results / stats

const bad = [];
const stats = {
  nbtCases: 0,
  nbtMismatches: 0,
  chunks: 0,
  generated: 0,
  edge: 0,
  mismatches: 0,
  withBlockEntities: 0,
  withoutBlockEntities: 0,
  negativeY: 0,
  negativeCoords: 0,
  emptySections: 0,
  longStrings: 0,
  longArrays: 0,
  structuresChunks: 0,
  propsChunks: 0,
  customLights: 0,
  nativeChunks: 0,
  sectionsEncoded: 0,
  palettesMax: 0,
  jsEncodeMs: 0,
  jsNativeEncodeMs: 0,
  rustEncodeMs: 0,
  rustNativeDecodeMs: 0,
  jsDecodeMs: 0,
  rustDecodeMs: 0,
  jsDecodeTdfMs: 0,
  bytesNativeDecodeBlob: 0,
  bytesNbt: 0,
  bytesRegion: 0,
  bytesDecodeBlob: 0,
  seedFailures: [],
};
let baseTable = null;
let activeTable = null;

function ensureTable(blob) {
  if (activeTable === blob) return;
  codecSetup(blob);
  activeTable = blob;
}

function hasNativeSections(chunk) {
  return !!(chunk && Array.isArray(chunk.sections263) && chunk.sections263.some(Boolean));
}

function legacyOnlyChunk(chunk) {
  if (!hasNativeSections(chunk)) return chunk;
  const c = { ...chunk };
  delete c.sections263;
  delete c.secs263;
  delete c.stateFormat;
  delete c.minY;
  delete c.height;
  return c;
}

function expectedHeightInfo(chunk) {
  const netherOrEnd = chunk.dim === -1 || chunk.dim === 1;
  const minY = Number.isFinite(chunk.minY) ? chunk.minY : (netherOrEnd ? 0 : -64);
  const height = Number.isFinite(chunk.height) ? chunk.height : (netherOrEnd ? 256 : 384);
  return { minY, height };
}

function compareChunk(chunk, extras, label, ctx, tag = {}) {
  extras = extras || {};
  ctx = { ...ctx, extras: () => extras };
  try {
    ensureTable(tag.table || baseTable);
    const isNative = hasNativeSections(chunk);
    const legacyChunk = legacyOnlyChunk(chunk);
    // --- legacy encode parity (Rust chunk encode is legacy-only by design)
    let t0 = performance.now();
    const jsTree = chunkToNbt(legacyChunk, ctx);
    const jsNbt = writeNbt('', jsTree);
    stats.jsEncodeMs += performance.now() - t0;

    const input = buildChunkInput(legacyChunk, extras, ctx);
    t0 = performance.now();
    const rustNbt = codecCall('codec_chunk_encode', input);
    stats.rustEncodeMs += performance.now() - t0;

    stats.chunks++;
    if (isNative) stats.nativeChunks++;
    stats.bytesNbt += rustNbt.length;
    let ok = true;
    const eq = bytesEqual(jsNbt, rustNbt);
    if (!eq.ok) {
      ok = false;
      stats.mismatches++;
      let detail = '';
      try {
        const jt = readNbt(jsNbt), rt = readNbt(rustNbt);
        detail = ' tree: ' + findTreeDiff(jt.value, rt.value, '$');
      } catch (e) { detail = ' (tree parse: ' + e.message + ')'; }
      if (bad.length < 40) bad.push(label + ': NBT bytes differ: ' + eq.why + ' (js ' + jsNbt.length + ' B, rust ' + rustNbt.length + ' B)' + detail);
    }
    // coverage counters
    const secs = chunk.sections263 || chunk.sections || [];
    let present = 0, zeroSecs = 0;
    for (let s = 0; s < 24; s++) {
      const sec = secs[s];
      if (!sec) { zeroSecs++; continue; }
      let any = false;
      for (let i = 0; i < 4096; i++) if (sec[i]) { any = true; break; }
      if (!any) zeroSecs++; else present++;
    }
    stats.sectionsEncoded += present;
    stats.emptySections += zeroSecs;
    const hasBE = ((extras.blockEntities) || chunk.blockEntities || []).length > 0;
    if (hasBE) stats.withBlockEntities++; else stats.withoutBlockEntities++;
    let negY = false;
    for (let s = 0; s < 4; s++) {
      const sec = secs[s];
      if (!sec) continue;
      for (let i = 0; i < 4096; i++) if (sec[i]) { negY = true; break; }
      if (negY) break;
    }
    if (negY || tag.negativeY) stats.negativeY++;
    if ((chunk.cx | 0) < 0 || (chunk.cz | 0) < 0) stats.negativeCoords++;
    if ((extras.props && extras.props.size) || tag.props) stats.propsChunks++;
    const json = safeStringify(chunk.structures && chunk.structures.starts);
    if (json && json !== '{}' || (extras.structures && ((extras.structures.starts && Object.keys(extras.structures.starts).length) || Object.keys(extras.structures.References || {}).length))) {
      stats.structuresChunks++;
    }
    if (tag.longStrings) stats.longStrings++;
    if (tag.longArrays) stats.longArrays++;
    if (tag.customLights) stats.customLights++;
    if (tag.generated) stats.generated++; else stats.edge++;

    // --- decode: JS readRegion of the JS legacy region vs Rust chunk_decode
    const region = writeRegion({ rx: chunk.cx >> 5, rz: chunk.cz >> 5, chunks: [legacyChunk] }, ctx);
    stats.bytesRegion += region.length;
    t0 = performance.now();
    const jsDec = readRegion(region, 0)[0];
    stats.jsDecodeMs += performance.now() - t0;

    t0 = performance.now();
    const rustDecRaw = codecCall('codec_chunk_decode', jsNbt);
    stats.rustDecodeMs += performance.now() - t0;
    stats.bytesDecodeBlob += rustDecRaw.length;
    const rustDec = parseDecoded(rustDecRaw);
    if (rustDec.stateFormat) {
      ok = false;
      if (bad.length < 40) bad.push(label + ': legacy NBT unexpectedly decoded as native ' + rustDec.stateFormat);
    }
    if (!compareDecoded(jsDec, rustDec, label + ' (decode)', bad)) ok = false;

    // --- JS reads a region built from the Rust legacy NBT bytes
    const regionR = regionFromNbt(chunk.cx | 0, chunk.cz | 0, rustNbt);
    const jsBack = readRegion(regionR, 0)[0];
    if (!jsBack) { ok = false; if (bad.length < 40) bad.push(label + ': JS readRegion of Rust bytes returned nothing'); }
    else if (!compareDecoded(jsBack, rustDec, label + ' (JS reads Rust bytes)', bad)) ok = false;

    // --- native 26.3 path: JS native encode -> JS readRegion vs Rust CDEC v2
    if (isNative) {
      let nativeOk = true;
      const nfail = (msg) => {
        nativeOk = false;
        if (bad.length < 40) bad.push(label + ' (native): ' + msg);
      };
      const expHeight = expectedHeightInfo(chunk);
      t0 = performance.now();
      const nativeTree = chunkToNbt(chunk, ctx);
      const nativeNbt = writeNbt('', nativeTree);
      stats.jsNativeEncodeMs += performance.now() - t0;

      // NBT marker checks (Freebuff.sections263 + minY/height + yPos)
      try {
        const tree = plain(readNbt(nativeNbt).value);
        const fb = tree && tree.Freebuff;
        const yPos = tree && tree.yPos;
        if (!fb) nfail('missing Freebuff');
        else {
          if (!Array.isArray(fb.sections263)) nfail('Freebuff.sections263 is not a list');
          else {
            if (fb.sections263.length !== 24) nfail('Freebuff.sections263 length ' + fb.sections263.length);
            let present = 0;
            for (let s = 0; s < 24; s++) {
              const src = chunk.sections263[s];
              const raw = fb.sections263[s];
              const len = raw && raw.length !== undefined ? raw.length : -1;
              if (src) {
                present++;
                if (len !== 8192) nfail('Freebuff.sections263[' + s + '] length ' + len);
              } else if (len !== 0) nfail('Freebuff.sections263[' + s + '] empty length ' + len);
            }
            if (present === 0) nfail('Freebuff.sections263 has no present sections');
          }
          if (fb.minY !== expHeight.minY) nfail('Freebuff.minY ' + fb.minY + ' != ' + expHeight.minY);
          if (fb.height !== expHeight.height) nfail('Freebuff.height ' + fb.height + ' != ' + expHeight.height);
          if (yPos !== (expHeight.minY >> 4)) nfail('yPos ' + yPos + ' != ' + (expHeight.minY >> 4));
        }
      } catch (e) {
        nfail('NBT parse threw ' + e.message);
      }

      // JS readRegion of the native region
      const nregion = writeRegion({ rx: chunk.cx >> 5, rz: chunk.cz >> 5, chunks: [chunk] }, ctx);
      const jsNativeDec = readRegion(nregion, 0)[0];
      if (!jsNativeDec) {
        nfail('JS readRegion of native region returned nothing');
      } else {
        if (jsNativeDec.stateFormat !== 'mc263') nfail('JS native stateFormat ' + jsNativeDec.stateFormat);
        if (jsNativeDec.minY !== expHeight.minY || jsNativeDec.height !== expHeight.height) {
          nfail('JS native height ' + jsNativeDec.minY + '/' + jsNativeDec.height);
        }
        if (!Array.isArray(jsNativeDec.sections263)) {
          nfail('JS native readRegion missing sections263');
        } else {
          for (let s = 0; s < 24; s++) {
            const a = chunk.sections263[s], b = jsNativeDec.sections263[s];
            if (!a !== !b) { nfail('JS native section ' + s + ' presence mismatch'); continue; }
            if (!a) continue;
            for (let i = 0; i < 4096; i++) {
              if (a[i] !== b[i]) { nfail('JS native section ' + s + ' cell ' + i + ' ' + b[i] + ' != ' + a[i]); break; }
            }
          }
        }
        // Native decode must keep the legacy cell sections identical to the
        // source chunk's legacy cells (all-air sections are stored as zeros in
        // the source and stay present in the native palette).
        if (Array.isArray(legacyChunk.sections)) {
          for (let s = 0; s < 24; s++) {
            const a = legacyChunk.sections[s], b = jsNativeDec.sections[s];
            if (!a !== !b) { nfail('native legacy cells section ' + s + ' presence mismatch'); continue; }
            if (!a) continue;
            for (let i = 0; i < 4096; i++) {
              if ((a[i] | 0) !== (b[i] | 0)) { nfail('native legacy cells section ' + s + ' cell ' + i + ' ' + b[i] + ' != ' + a[i]); break; }
            }
          }
        }
      }

      // Rust CDEC v2 decode of the native NBT
      t0 = performance.now();
      const rustNativeRaw = codecCall('codec_chunk_decode', nativeNbt);
      stats.rustNativeDecodeMs += performance.now() - t0;
      stats.bytesNativeDecodeBlob += rustNativeRaw.length;
      const ver = rustNativeRaw.length >= 8
        ? new DataView(rustNativeRaw.buffer, rustNativeRaw.byteOffset, rustNativeRaw.byteLength).getUint32(4, true)
        : -1;
      if (ver !== 2) nfail('Rust CDEC version ' + ver + ' (expected 2)');
      let rustNativeDec = null;
      try {
        rustNativeDec = parseDecoded(rustNativeRaw);
      } catch (e) {
        nfail('Rust CDEC parse threw ' + e.message);
      }
      if (rustNativeDec) {
        if (rustNativeDec.stateFormat !== 'mc263') nfail('Rust native stateFormat ' + rustNativeDec.stateFormat);
        if (rustNativeDec.minY !== expHeight.minY || rustNativeDec.height !== expHeight.height) {
          nfail('Rust native height ' + rustNativeDec.minY + '/' + rustNativeDec.height);
        }
        if (jsNativeDec && !compareDecoded(jsNativeDec, rustNativeDec, label + ' (native decode)', bad)) nativeOk = false;
        const jsBackNative = readRegion(regionFromNbt(chunk.cx | 0, chunk.cz | 0, nativeNbt), 0)[0];
        if (!jsBackNative) nfail('JS readRegion of native NBT returned nothing');
        else if (!compareDecoded(jsBackNative, rustNativeDec, label + ' (JS reads Rust-native bytes)', bad)) nativeOk = false;
      }
      if (!nativeOk) {
        ok = false;
        stats.mismatches++;
      }
    }

    if (!ok) stats.seedFailures.push(label);
    return ok;
  } catch (e) {
    stats.mismatches++;
    if (bad.length < 40) bad.push(label + ': exception ' + ((e && e.stack) || e).toString().split('\n').slice(0, 3).join(' | '));
    return false;
  }
}

// ---------------------------------------------------------------------------
// 1. NBT corpus

function nbtCase(name, rootName, value) {
  stats.nbtCases++;
  const jsBytes = writeNbt(rootName, value);
  const tdf = tdfEncodeRoot(rootName, value);
  let rustBytes;
  try {
    rustBytes = codecCall('codec_nbt_encode', tdf);
  } catch (e) {
    stats.nbtMismatches++;
    if (bad.length < 40) bad.push('nbt ' + name + ': encode threw ' + e.message);
    return;
  }
  const eq = bytesEqual(jsBytes, rustBytes);
  if (!eq.ok) {
    stats.nbtMismatches++;
    if (bad.length < 40) bad.push('nbt ' + name + ': encode bytes differ: ' + eq.why);
  }
  // decode JS bytes with Rust, compare with canonical TDF of JS readNbt
  const jsRead = readNbt(jsBytes);
  const jsTdf = tdfEncodeRoot(jsRead.name, jsRead.value);
  let rustTdf;
  try {
    rustTdf = codecCall('codec_nbt_decode', jsBytes);
  } catch (e) {
    stats.nbtMismatches++;
    if (bad.length < 40) bad.push('nbt ' + name + ': decode threw ' + e.message);
    return;
  }
  const eq2 = bytesEqual(jsTdf, rustTdf);
  if (!eq2.ok) {
    stats.nbtMismatches++;
    if (bad.length < 40) bad.push('nbt ' + name + ': decode TDF differs: ' + eq2.why + ' (js ' + jsTdf.length + ', rust ' + rustTdf.length + ')');
  }
  // decode Rust bytes with JS readNbt too
  try {
    const jsReadRust = readNbt(rustBytes);
    const a = tdfEncodeRoot(jsRead.name, jsRead.value);
    const b = tdfEncodeRoot(jsReadRust.name, jsReadRust.value);
    if (!bytesEqual(a, b).ok) {
      stats.nbtMismatches++;
      if (bad.length < 40) bad.push('nbt ' + name + ': JS read of Rust bytes differs');
    }
  } catch (e) {
    stats.nbtMismatches++;
    if (bad.length < 40) bad.push('nbt ' + name + ': JS readNbt of Rust bytes threw ' + e.message);
  }
}

function runNbtTests() {
  nbtCase('simple', '', { a: new Byte(1), b: 'hi' });
  const tree = {
    byte: new Byte(-7),
    short: new Short(-30000),
    int: new Int(-2000000000),
    long: new Long(-9223372036854775807n),
    longMax: new Long(9223372036854775807n),
    float: new Float(1.5),
    double: new Double(-0.1),
    bytes: new ByteArray(new Uint8Array([0, 1, 127, 128, 255])),
    ints: new IntArray(new Int32Array([-2147483648, -1, 0, 1, 2147483647])),
    longs: new LongArray(new BigInt64Array([-9223372036854775808n, -5n, 0n, 9007199254740993n, 9223372036854775807n])),
    text: 'héllo ☃ 日本語',
    list: [new Int(1), new Int(2), new Int(3)],
    emptyTyped: new ListTag(TAG.STRING, []),
    emptyInt: new ListTag(TAG.INT, []),
    emptyListOfLists: new ListTag(TAG.LIST, []),
    emptyPlain: [],
    nested: { deep: { deeper: [new Byte(9)] } },
    floats: [new Float(0), new Float(-1.5), new Float(3.4028234663852886e38), new Float(1.401298464324817e-45)],
    doubles: [new Double(0), new Double(-0), new Double(1.7976931348623157e308), new Double(2.2250738585072014e-308), new Double(1e-300)],
    shorts: [new Short(-32768), new Short(32767)],
    boolBytes: [new Byte(0), new Byte(-1)],
  };
  nbtCase('all-types', 'root', tree);
  nbtCase('empty-compound', '', {});
  nbtCase('root-name-unicode', 'ркорень ☃', { k: new Int(1) });
  // long strings and long arrays
  const longStr = 'A'.repeat(65535);
  nbtCase('long-string-max', '', { s: longStr, n: new Int(7) });
  const longUtf8 = 'é'.repeat(20000) + '☃'.repeat(5000) + 'x'.repeat(500);
  nbtCase('long-string-utf8', '', { s: longUtf8 });
  const longArrayTag = {
    ints: new IntArray(Int32Array.from({ length: 20000 }, (_, i) => (i * 2654435761 | 0))),
    longs: new LongArray(BigInt64Array.from({ length: 8000 }, (_, i) => BigInt(i) * -812345678901234567n + 7n)),
    bytes: new ByteArray(Uint8Array.from({ length: 30000 }, (_, i) => (i * 37) & 255)),
    strings: Array.from({ length: 2000 }, (_, i) => 'str-' + i + '-' + 'z'.repeat(i % 50)),
    compounds: Array.from({ length: 1000 }, (_, i) => ({ i: new Int(i), s: 'v' + i, b: new Byte(i & 127) })),
  };
  nbtCase('long-arrays', '', longArrayTag);
  // deep nesting and unicode keys
  let deep = { leaf: new Long(42n) };
  for (let i = 0; i < 40; i++) deep = { ['level' + i]: deep, ['ключ' + i]: 'значение ☃' };
  nbtCase('deep-nested', 'deep', deep);
}

// ---------------------------------------------------------------------------
// 2. edge chunks

function emptyChunk(cx, cz) {
  return {
    cx, cz,
    sections: new Array(24).fill(null),
    biomes: Uint8Array.from({ length: 256 }, (_, i) => i % 32),
  };
}
function chunkWithBlockEntities(cx, cz, long) {
  const c = emptyChunk(cx, cz);
  const secs = c.sections;
  for (let sy = 4; sy < 12; sy++) {
    const s = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) s[i] = ((sy === 4 && i < 2048) ? 1 : (i & 255 ? 1 : 0)) << 4;
    secs[sy] = s;
  }
  const be = [
    { id: 'minecraft:spawner', x: new Int(5), y: new Int(70), z: new Int(6),
      EntityId: 'minecraft:zombie', Delay: new Int(-20), SpawnData: { id: 'minecraft:zombie' },
      MinSpawnDelay: new Int(200), MaxSpawnDelay: new Int(800), SpawnCount: new Int(4),
      MaxNearbyEntities: new Int(6), RequiredPlayerRange: new Int(16), SpawnRange: new Int(4) },
    { id: 'minecraft:banner', x: new Int(1), y: new Int(70), z: new Int(1),
      Base: new Int(4), Patterns: [{ Pattern: 'cre', Color: new Int(1) }, { Pattern: 'sku', Color: new Int(14) }] },
    { id: 'minecraft:skull', x: new Int(2), y: new Int(70), z: new Int(1), SkullType: new Byte(1), Rot: new Byte(4) },
    { id: 'minecraft:jukebox', x: new Int(3), y: new Int(70), z: new Int(1),
      Record: new Int(2257), RecordItem: { id: 'minecraft:music_disc_cat', Count: new Byte(1) } },
    { id: 'minecraft:daylight_detector', x: new Int(4), y: new Int(70), z: new Int(1), inverted: new Byte(1) },
    { id: 'minecraft:chest', x: new Int(-3), y: new Int(-60), z: new Int(9),
      Items: new ListTag(TAG.COMPOUND, Array.from({ length: 150 }, (_, i) => ({
        Slot: new Byte(i & 127), id: 'minecraft:' + (i % 2 ? 'stone' : 'dirt'),
        Count: new Byte((i % 64) + 1),
        tag: { Damage: new Int(i * 3), display: { Name: JSON.stringify({ text: 'item ' + i }) },
          longNote: long ? 'L'.repeat(3000) + '℮' : 'short' },
      }))),
      'CustomArray': new LongArray(BigInt64Array.from({ length: 3000 }, (_, i) => BigInt(i) * -77777777777n)),
      'Bytes': new ByteArray(Uint8Array.from({ length: 20000 }, (_, i) => (i * 13) & 255)),
      'Ints': new IntArray(Int32Array.from({ length: 5000 }, (_, i) => i * -104729)),
      'DeepList': new ListTag(TAG.COMPOUND, Array.from({ length: 300 }, (_, i) => ({
        k: new Int(i), v: new Double(i * 0.125), t: 'x'.repeat(i % 20),
      }))),
    },
  ];
  if (long) {
    be.push({ id: 'minecraft:command_block', x: new Int(8), y: new Int(80), z: new Int(8),
      Command: 'say ' + 'long command text '.repeat(800), auto: new Byte(1),
      LastOutput: 'out '.repeat(4000), TrackOutput: new Byte(0) });
  }
  const extras = { blockEntities: be };
  extras.entities = Array.from({ length: 40 }, (_, i) => ({
    id: 'minecraft:item',
    Pos: new ListTag(TAG.DOUBLE, [new Double(i * 0.5), new Double(64.25), new Double(-i)]),
    Motion: new ListTag(TAG.DOUBLE, [new Double(0), new Double(0), new Double(0)]),
    Rotation: new ListTag(TAG.FLOAT, [new Float(i * 15), new Float(0)]),
    Age: new Int(i), PickupDelay: new Int(10),
    Item: { id: 'minecraft:stone', Count: new Byte(1), tag: { Note: 'n' + i } },
    UUID: new IntArray(new Int32Array([i, -i, i * 17, -i * 31])),
  }));
  extras.scheduledTicks = Array.from({ length: 120 }, (_, i) => ({
    i: new Int(i + 1), t: new Int(0), x: new Int(i), y: new Int(-64 + (i % 384)), z: new Int(-i),
  }));
  extras.fluidTicks = Array.from({ length: 90 }, (_, i) => ({
    i: new Int(i + 2), t: new Int(i & 7), x: new Int(-i), y: new Int(i), z: new Int(i * 3),
  }));
  return { chunk: c, extras };
}

function stateChunkAllIds(cx, cz) {
  const c = emptyChunk(cx, cz);
  // put every state of every table block id plus fallback ids
  const states = [];
  for (let id = 0; id <= 342; id++) for (let meta = 0; meta < 16; meta++) states.push((id << 4) | meta);
  for (const id of [400, 401, 1000, 4095]) for (const meta of [0, 1, 5, 15]) states.push((id << 4) | meta);
  const props = new Map();
  let k = 0;
  for (let sy = 0; sy < 24 && k < states.length; sy++) {
    let sec = null;
    for (let i = 0; i < 4096 && k < states.length; i++) {
      const st = states[k];
      const id = st >> 4;
      // skip pure air (st === 0) so extras.props cells stay non-air
      if (st === 0) { k++; i--; continue; }
      if (!sec) sec = new Uint16Array(4096);
      sec[i] = st;
      const cell = sy * 4096 + i;
      if (id === 53 && (st & 15) === 5) props.set(cell, { waterlogged: true, shape: 'inner_left' });
      else if (id === 54 && (st & 15) === 3) props.set(cell, { type: 'left' });
      else if (id === 113 && (st & 15) === 0) props.set(cell, { up: 'true', waterlogged: 'false' });
      else if (id === 85 && (st & 15) === 0) props.set(cell, { north: 'true', east: 'false', waterlogged: 'true' });
      else if (id === 400) props.set(cell, { custom: 'value' });
      k++;
    }
    if (sec) c.sections[sy] = sec;
  }
  for (let i = 0; i < 256; i++) c.biomes[i] = (i * 7) % 32;
  return { chunk: c, extras: props.size ? { props } : {} };
}

function structureEdgeChunk(cx, cz) {
  const c = emptyChunk(cx, cz);
  const sec = new Uint16Array(4096);
  for (let i = 0; i < 4096; i += 3) sec[i] = (1 << 4);
  c.sections[5] = sec;
  const pieces = Array.from({ length: 30 }, (_, i) => ({
    id: 'piece_' + i, BB: [i, -64 + i, -i, i + 5, 80 + i, 3], GD: i, Depth: i, depth: i,
    O: 'NONE', orientation: 'CLOCKWISE_90', Mirror: 'NONE', mirror: 'NONE', Rot: 'NONE', Rotation: 'NONE',
  }));
  const starts = {
    'minecraft:village_plains': {
      id: 'minecraft:village_plains', ChunkX: cx, ChunkZ: cz,
      BB: [cx * 16, 64, cz * 16, cx * 16 + 30, 80, cz * 16 + 30],
      Children: pieces, pieces,
      reference: { x: cx * 16 + 8, y: 0, z: cz * 16 + 8 },
      references: Array.from({ length: 1500 }, (_, i) => i * 123456789 - 5000000),
    },
    'minecraft:mineshaft': { id: 'INVALID' },
    'minecraft:stronghold': {
      id: 'minecraft:stronghold', ChunkX: new Int(cx + 1), ChunkZ: new Int(cz - 1),
      BB: new IntArray([-10, 0, -20, 40, 30, 60]),
      references: [],
    },
  };
  // extras.structures overrides chunk.structures; check both in two chunks
  if ((cx & 1) === 0) {
    return { chunk: c, extras: { structures: { References: { 'minecraft:village_plains': [1, 2, 3, -9223372036854775808n, 9223372036854775807n] }, starts } } };
  }
  c.structures = { References: { 'minecraft:village_plains': [5, 6] }, starts };
  return { chunk: c, extras: {} };
}

function heightEdgeChunk() {
  const c = emptyChunk(0, 0);
  // top block at y=319 in one column, block only at y=-64 in another
  const s23 = new Uint16Array(4096);
  s23[(((319 + 64) & 15) << 8) | (1 << 4) | 2] = 1 << 4;
  s23[(((320 - 1 + 64) & 15) << 8)] = 0;
  c.sections[23] = s23;
  const s0 = new Uint16Array(4096);
  s0[0] = 1 << 4; // y=-64 at x=0,z=0
  c.sections[0] = s0;
  const sem = new Uint16Array(4096); // present but all air
  c.sections[10] = sem;
  return { chunk: c, extras: {} };
}

function runEdgeChunks() {
  // all air, all sections null
  compareChunk(emptyChunk(-9, 12), {}, 'edge all-air null sections', { nameForId }, {});
  // present but zero sections
  {
    const c = emptyChunk(4, 4);
    c.sections[3] = new Uint16Array(4096);
    c.sections[20] = new Uint16Array(4096);
    compareChunk(c, {}, 'edge zero sections', { nameForId }, {});
  }
  // no block entities, negative Y and negative coords
  {
    const c = emptyChunk(-2, -3);
    for (const sy of [0, 1, 2, 3, 12, 23]) {
      const s = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) s[i] = (i % 7 === 0 ? 1 : (i % 5 === 0 ? 3 : 2)) << 4;
      c.sections[sy] = s;
    }
    for (let i = 0; i < 256; i++) c.biomes[i] = (i * 3) % 30;
    compareChunk(c, {}, 'edge negative-y no-block-entities', { nameForId }, { negativeY: true });
  }
  // with block entities, long strings and long arrays inside
  {
    const { chunk, extras } = chunkWithBlockEntities(3, -5, true);
    compareChunk(chunk, extras, 'edge block-entities long strings/arrays', { nameForId }, { longStrings: true, longArrays: true });
  }
  {
    const { chunk, extras } = chunkWithBlockEntities(-7, 2, false);
    CompareShortBlockEntities(chunk, extras);
  }
  // all block ids and states with props
  {
    const { chunk, extras } = stateChunkAllIds(7, 9);
    compareChunk(chunk, extras, 'edge all block states + props', { nameForId }, { props: true });
  }
  // structures, negative coords, both extras and chunk.structures paths
  {
    const a = structureEdgeChunk(-500, 321);
    compareChunk(a.chunk, a.extras, 'edge structures extras (-500,321)', { nameForId }, { negativeY: true, longArrays: true });
    const b = structureEdgeChunk(-499, 320);
    compareChunk(b.chunk, b.extras, 'edge structures chunk.storage (-499,320)', { nameForId }, { negativeY: true, longArrays: true });
  }
  // heightmap edge columns (top y=319, only-block-at-y=-64 wrap)
  {
    const { chunk, extras } = heightEdgeChunk();
    compareChunk(chunk, extras, 'edge heightmap top/bottom', { nameForId }, { negativeY: true });
  }
  // custom lights (filter/emit callbacks) with a second table
  {
    const ctxL = {
      nameForId,
      filterLight: (id) => (id === 0 ? 0 : id === 20 ? 0 : id === 18 ? 1 : id === 8 || id === 9 ? 1 : 15),
      emitLight: (id) => (id === 50 ? 14 : id === 89 ? 15 : id === 10 || id === 11 ? 15 : id === 76 ? 7 : 0),
    };
    const lightTable = buildTableBlob(ctxL);
    const c = emptyChunk(1, 1);
    for (const sy of [6, 7, 8, 9, 10]) {
      const s = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) {
        const id = (i % 17 === 0) ? 50 : (i % 23 === 0) ? 89 : (i % 5 === 0) ? 20 : (i % 7 === 0) ? 18 : ((sy === 6 && i < 100) ? 8 : (i % 3 === 0 ? 1 : 0));
        s[i] = id << 4;
      }
      c.sections[sy] = s;
    }
    const extras = { blockEntities: [{ id: 'minecraft:chest', x: new Int(1), y: new Int(40), z: new Int(2), Items: new ListTag(TAG.COMPOUND, []) }] };
    compareChunk(c, extras, 'edge custom lights', { ...ctxL, extras: () => extras }, { customLights: true, table: lightTable });
  }
}
// small helper kept separate so the long path stays readable
function CompareShortBlockEntities(chunk, extras) {
  compareChunk(chunk, extras, 'edge block-entities short', { nameForId }, {});
}

// ---------------------------------------------------------------------------
// 3. real chunks from the game generator

async function runGeneratedChunks() {
  if (QUICK) return;
  const { createGenerator263Adapter } = await import(ROOT + 'app/js/local/gen263.js');
  const data = load('app/data/gen263.json');
  const blocks263 = load('app/data/mc263-blocks.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const mk = (seed) => createGenerator263Adapter({
    seed: String(seed), data, blocks263, biomes263, blocks18, biomes18, convertPath: 'auto',
  });
  const windows = [
    ['spawn', -3, -3, 3, 3],
    ['far1', 137, -88, 141, -84],
    ['far2', -200, 123, -196, 127],
    ['far3', 500, -300, 502, -298],
  ];
  let idx = 0;
  for (const seed of [42, 0, 263]) {
    const adapter = mk(seed);
    // seed 42 also generates two real structure windows (mineshaft at 4,0 and
    // village at 41,-19) so real generator starts go through both codecs
    const win = seed === 42
      ? [...windows, ['struct-mineshaft', 3, -1, 5, 1], ['struct-village', 40, -20, 42, -18]]
      : windows;
    for (const [tag, x0, z0, x1, z1] of win) {
      for (let z = z0; z <= z1; z++) {
        for (let x = x0; x <= x1; x++) {
          let chunk;
          try {
            chunk = adapter.genChunk(x, z);
          } catch (e) {
            stats.mismatches++;
            if (bad.length < 40) bad.push('gen seed' + seed + ' ' + x + ',' + z + ': ' + e.message);
            continue;
          }
          if (!chunk || !(chunk.sections || chunk.sections263) || !chunk.biomes) {
            stats.mismatches++;
            if (bad.length < 40) bad.push('gen seed' + seed + ' ' + x + ',' + z + ': empty chunk');
            continue;
          }
          if (idx % 3 === 0) { chunk.lastUpdate = BigInt(idx) * 1234567n; chunk.inhabitedTime = BigInt(idx) * 987n + 5n; }
          const extras = {};
          if (idx % 2 === 0) {
            // with block entities (spawner, chest, sign, banner)
            const lx = idx & 15, lz = (idx >> 4) & 15;
            const surX = cx16(chunk.cx, lx), surZ = cx16(chunk.cz, lz);
            const y = 70 + (idx % 40);
            extras.blockEntities = [
              { id: 'minecraft:chest', x: new Int(surX), y: new Int(y), z: new Int(surZ),
                Items: new ListTag(TAG.COMPOUND, idx % 6 === 0 ? [{
                  Slot: new Byte(0), id: 'minecraft:diamond_pickaxe', Count: new Byte(1),
                  tag: { Damage: new Int(idx), display: { Name: JSON.stringify({ text: 'Pick ' + idx }) } },
                }] : []) },
              { id: 'minecraft:spawner', x: new Int(surX + 1), y: new Int(y), z: new Int(surZ),
                EntityId: 'minecraft:zombie', Delay: new Int(20 + idx), SpawnData: { id: 'minecraft:zombie' }, SpawnRange: new Int(4) },
              { id: 'minecraft:sign', x: new Int(surX), y: new Int(y + 1), z: new Int(surZ),
                is_waxed: new Byte(0), front_text: { messages: new ListTag(TAG.STRING, [JSON.stringify({ text: 'hello ' + idx }), JSON.stringify({ text: '' }), JSON.stringify({ text: '' }), JSON.stringify({ text: '' })]), color: 'black', has_glowing_text: new Byte(0) } },
            ];
          }
          if (idx % 9 === 0 || idx % 9 === 4) {
            // extra state props (waterlogged / stair shape) on a real non-air cell
            const cell = findNonAirCell(chunk, idx);
            if (cell >= 0) extras.props = new Map([[cell, idx % 9 === 0 ? { waterlogged: true } : { shape: 'inner_left', waterlogged: false }]]);
          }
          if (idx % 13 === 0) {
            extras.entities = [{ id: 'minecraft:item', Pos: new ListTag(TAG.DOUBLE, [new Double(chunk.cx * 16 + 8.5), new Double(70.0), new Double(chunk.cz * 16 + 8.5)]), Motion: new ListTag(TAG.DOUBLE, [new Double(0), new Double(0), new Double(0)]), Rotation: new ListTag(TAG.FLOAT, [new Float(0), new Float(0)]), Age: new Int(idx), PickupDelay: new Int(10), Item: { id: 'minecraft:stone', Count: new Byte(3) } }];
            extras.scheduledTicks = [{ i: new Int(1), t: new Int(0), x: new Int(chunk.cx * 16), y: new Int(64), z: new Int(chunk.cz * 16) }];
            extras.fluidTicks = [{ i: new Int(2), t: new Int(0), x: new Int(chunk.cx * 16 + 1), y: new Int(65), z: new Int(chunk.cz * 16 + 1) }];
          }
          if (chunk.structures && chunk.structures.starts) {
            const keys = Object.keys(chunk.structures.starts);
            if (keys.length) {
              chunk.structures.References = chunk.structures.References || {};
              for (const k of keys) chunk.structures.References[k] = [idx + 1, -idx - 2, 1234567890123];
            }
          }
          compareChunk(chunk, extras, 'seed' + seed + ' ' + tag + ' ' + x + ',' + z, { nameForId }, { generated: true });
          idx++;
        }
      }
    }
  }
}
const cx16 = (c, l) => c * 16 + l;
function findNonAirCell(chunk, seed) {
  const secs = chunk.sections263 || chunk.sections || [];
  for (let s = 0; s < 24; s++) {
    const sec = secs[s];
    if (!sec) continue;
    const start = (seed * 2654435761) & 4095;
    for (let n = 0; n < 4096; n++) {
      const i = (start + n) & 4095;
      if (sec[i]) return s * 4096 + i;
    }
  }
  return -1;
}

// ---------------------------------------------------------------------------
// run

baseTable = buildTableBlob({ nameForId });
runNbtTests();
runEdgeChunks();
await runGeneratedChunks();

const nChunks = stats.chunks;
const per = (ms) => (nChunks ? +(ms / nChunks).toFixed(3) : null);
const perNbt = (b) => (nChunks ? +(b / nChunks).toFixed(1) : null);
const ok = bad.length === 0 && stats.mismatches === 0 && stats.nbtMismatches === 0;
const out = {
  nbtCases: stats.nbtCases,
  nbtMismatches: stats.nbtMismatches,
  chunksCompared: nChunks,
  nativeChunks: stats.nativeChunks,
  generatedChunks: stats.generated,
  edgeChunks: stats.edge,
  mismatches: stats.mismatches,
  bytesPerChunk: {
    nbt: perNbt(stats.bytesNbt),
    region: perNbt(stats.bytesRegion),
    rustDecodeBlob: perNbt(stats.bytesDecodeBlob),
  },
  msPerChunk: {
    jsEncode: per(stats.jsEncodeMs),
    rustEncode: per(stats.rustEncodeMs),
    jsDecodeRegion: per(stats.jsDecodeMs),
    rustDecode: per(stats.rustDecodeMs),
  },
  coverage: {
    withBlockEntities: stats.withBlockEntities,
    withoutBlockEntities: stats.withoutBlockEntities,
    negativeY: stats.negativeY,
    negativeCoords: stats.negativeCoords,
    emptyOrNullSections: stats.emptySections,
    sectionsEncoded: stats.sectionsEncoded,
    chunksWithProps: stats.propsChunks,
    structures: stats.structuresChunks,
    longStrings: stats.longStrings,
    longArrays: stats.longArrays,
    customLights: stats.customLights,
  },
  ok,
  failures: bad.slice(0, 40),
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`codec-diff: NBT ${stats.nbtCases} cases, ${stats.nbtMismatches} mismatches`);
  console.log(`codec-diff: chunks ${nChunks} compared (${stats.generated} generated + ${stats.edge} edge), ${stats.mismatches} mismatches`);
  if (stats.nativeChunks) {
    console.log(`codec-diff: native 26.3 ${stats.nativeChunks} chunks checked (JS encode + Rust CDEC v2 decode)`);
  }
  console.log(`codec-diff: encode ${out.msPerChunk.rustEncode} ms/chunk (Rust) vs ${out.msPerChunk.jsEncode} ms/chunk (JS); ` +
    `decode ${out.msPerChunk.rustDecode} ms/chunk (Rust, raw NBT) vs ${out.msPerChunk.jsDecodeRegion} ms/chunk (JS readRegion)`);
  console.log(`codec-diff: size ${out.bytesPerChunk.nbt} B/chunk NBT, ${out.bytesPerChunk.region} B/chunk region, ` +
    `${out.bytesPerChunk.rustDecodeBlob} B/chunk Rust decode blob`);
  console.log(`codec-diff: coverage ${JSON.stringify(out.coverage)}`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
