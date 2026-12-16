// NBT (Named Binary Tag) codec: big-endian, every tag type, gzip or raw.
//
// Values are plain JS plus small typed wrappers, so a field keeps its tag type
// on the way back out (a Byte stays a Byte, a Long stays a 64-bit value):
//   compound  -> plain object
//   list      -> array (or ListTag for an empty/typed list)
//   string    -> string
//   Byte/Short/Int/Float/Double -> wrapper with `.value`
//   Long      -> wrapper with BigInt `.value`
//   ByteArray/IntArray/LongArray -> wrapper with a typed array `.value`
import { deflate, inflate, gzip as gzipBytes, ungzip } from '../lib/pako.esm.mjs';
import { codecEncodeNbt, codecDecodeNbt } from './codec-wasm263.js';

export const TAG = {
  END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
  BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12,
};

export class Byte { constructor(v) { this.value = v | 0; } }
export class Short { constructor(v) { this.value = v | 0; } }
export class Int { constructor(v) { this.value = v | 0; } }
export class Long { constructor(v) { this.value = BigInt(v); } }
export class Float { constructor(v) { this.value = v; } }
export class Double { constructor(v) { this.value = v; } }
export class ByteArray { constructor(v) { this.value = v instanceof Uint8Array ? v : new Uint8Array(v); } }
export class IntArray { constructor(v) { this.value = v instanceof Int32Array ? v : new Int32Array(v); } }
export class LongArray { constructor(v) { this.value = v instanceof BigInt64Array ? v : BigInt64Array.from(v, (x) => BigInt(x)); } }
export class ListTag { constructor(type, value) { this.type = type; this.value = value || []; } }

// Growable big-endian writer.
class Writer {
  constructor(cap = 1024) { this.buf = new Uint8Array(cap); this.len = 0; }
  ensure(n) {
    if (this.len + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.len + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.len));
    this.buf = next;
  }
  u8(v) { this.ensure(1); this.buf[this.len++] = v & 0xff; }
  u16(v) { this.ensure(2); const b = this.buf; b[this.len++] = (v >>> 8) & 0xff; b[this.len++] = v & 0xff; }
  i32(v) { this.ensure(4); const b = this.buf; const x = v | 0; b[this.len++] = (x >>> 24) & 0xff; b[this.len++] = (x >>> 16) & 0xff; b[this.len++] = (x >>> 8) & 0xff; b[this.len++] = x & 0xff; }
  i64(v) {
    let x = BigInt(v);
    if (x < 0n) x += 1n << 64n;
    this.ensure(8);
    const b = this.buf;
    for (let i = 7; i >= 0; i--) { b[this.len++] = Number((x >> BigInt(i * 8)) & 0xffn); }
  }
  f32(v) { this.ensure(4); new DataView(this.buf.buffer, this.buf.byteOffset + this.len, 4).setFloat32(0, v); this.len += 4; }
  f64(v) { this.ensure(8); new DataView(this.buf.buffer, this.buf.byteOffset + this.len, 8).setFloat64(0, v); this.len += 8; }
  bytes(a) { this.ensure(a.length); this.buf.set(a, this.len); this.len += a.length; }
  str(s) { const b = new TextEncoder().encode(String(s)); if (b.length > 65535) throw new Error('NBT string too long'); this.u16(b.length); this.bytes(b); }
  done() { return this.buf.subarray(0, this.len); }
}

function tagTypeOf(v) {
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

function writePayload(w, type, v) {
  switch (type) {
    case TAG.BYTE: w.u8(v instanceof Byte ? v.value : v); break;
    case TAG.SHORT: w.u16((v instanceof Short ? v.value : v) & 0xffff); break;
    case TAG.INT: w.i32(v instanceof Int ? v.value : v); break;
    case TAG.LONG: w.i64(v instanceof Long || typeof v === 'bigint' ? v.value ?? v : BigInt(v)); break;
    case TAG.FLOAT: w.f32(v instanceof Float ? v.value : v); break;
    case TAG.DOUBLE: w.f64(v instanceof Double ? v.value : v); break;
    case TAG.BYTE_ARRAY: { const a = v.value; w.i32(a.length); w.bytes(a); break; }
    case TAG.INT_ARRAY: {
      const a = v.value; w.i32(a.length);
      for (let i = 0; i < a.length; i++) w.i32(a[i]);
      break;
    }
    case TAG.LONG_ARRAY: {
      const a = v.value; w.i32(a.length);
      for (let i = 0; i < a.length; i++) w.i64(a[i]);
      break;
    }
    case TAG.STRING: w.str(v); break;
    case TAG.LIST: {
      const items = v instanceof ListTag ? v.value : v;
      let type2 = v instanceof ListTag ? v.type : (items.length ? tagTypeOf(items[0]) : TAG.END);
      if (type2 < 0) type2 = TAG.COMPOUND;
      w.u8(type2); w.i32(items.length);
      for (const it of items) writePayload(w, type2, it);
      break;
    }
    case TAG.COMPOUND: {
      for (const [k, val] of Object.entries(v)) {
        const t = tagTypeOf(val);
        if (t < 0) throw new Error('NBT: cannot write value of type ' + typeof val + ' at "' + k + '"');
        w.u8(t); w.str(k); writePayload(w, t, val);
      }
      w.u8(TAG.END);
      break;
    }
    default: throw new Error('NBT: bad tag type ' + type);
  }
}

// Write a root compound. level.dat wants the root name "", chunk NBT too.
export function writeNbt(rootName, rootValue, opts = {}) {
  // Rust codec first (byte-identical); JS writer on flag/not-ready/error.
  let raw = codecEncodeNbt(rootName || '', rootValue);
  if (!raw) {
    const w = new Writer(4096);
    w.u8(TAG.COMPOUND); w.str(rootName || '');
    writePayload(w, TAG.COMPOUND, rootValue);
    raw = w.done();
  }
  if (opts.gzip) return gzipBytes(raw, { level: opts.level ?? 6 });
  if (opts.deflate) return deflate(raw, { level: opts.level ?? 6 });
  return raw;
}

class Reader {
  constructor(bytes) {
    this.b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    this.dv = new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength);
    this.p = 0;
  }
  need(n) { if (this.p + n > this.b.length) throw new Error('NBT: truncated input'); }
  u8() { this.need(1); return this.b[this.p++]; }
  i8() { this.need(1); const v = this.dv.getInt8(this.p); this.p += 1; return v; }
  u16() { this.need(2); const v = this.dv.getUint16(this.p); this.p += 2; return v; }
  i16() { this.need(2); const v = this.dv.getInt16(this.p); this.p += 2; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.p); this.p += 4; return v; }
  i64() { this.need(8); const v = this.dv.getBigInt64(this.p); this.p += 8; return v; }
  f32() { this.need(4); const v = this.dv.getFloat32(this.p); this.p += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.p); this.p += 8; return v; }
  str() { const n = this.u16(); this.need(n); const s = new TextDecoder().decode(this.b.subarray(this.p, this.p + n)); this.p += n; return s; }
  bytes(n) { this.need(n); const a = this.b.subarray(this.p, this.p + n); this.p += n; return a; }
}

function readPayload(r, type) {
  switch (type) {
    case TAG.BYTE: return new Byte(r.i8());
    case TAG.SHORT: return new Short(r.i16());
    case TAG.INT: return new Int(r.i32());
    case TAG.LONG: return new Long(r.i64());
    case TAG.FLOAT: return new Float(r.f32());
    case TAG.DOUBLE: return new Double(r.f64());
    case TAG.BYTE_ARRAY: { const n = r.i32(); return new ByteArray(new Uint8Array(r.bytes(Math.max(0, n)))); }
    case TAG.STRING: return r.str();
    case TAG.LIST: {
      const t = r.u8(); const n = r.i32();
      const out = [];
      for (let i = 0; i < n; i++) out.push(readPayload(r, t));
      return new ListTag(t, out);
    }
    case TAG.COMPOUND: {
      const out = {};
      for (;;) {
        const t = r.u8();
        if (t === TAG.END) break;
        const name = r.str();
        out[name] = readPayload(r, t);
      }
      return out;
    }
    case TAG.INT_ARRAY: {
      const n = r.i32(); const a = new Int32Array(Math.max(0, n));
      for (let i = 0; i < n; i++) a[i] = r.i32();
      return new IntArray(a);
    }
    case TAG.LONG_ARRAY: {
      const n = r.i32(); const a = new BigInt64Array(Math.max(0, n));
      for (let i = 0; i < n; i++) a[i] = r.i64();
      return new LongArray(a);
    }
    default: throw new Error('NBT: unknown tag type ' + type);
  }
}

// Read a root compound. Gzip is detected from the 1f 8b magic.
export function readNbt(bytes) {
  let b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length >= 2 && b[0] === 0x1f && b[1] === 0x8b) b = ungzip(b);
  // Rust codec first (same tag wrappers); JS reader on flag/not-ready/error.
  const dec = codecDecodeNbt(b);
  if (dec) return { name: dec.name, value: dec.value, bytesRead: b.length };
  const r = new Reader(b);
  const t = r.u8();
  if (t !== TAG.COMPOUND) throw new Error('NBT: root tag is not a compound (' + t + ')');
  const name = r.str();
  return { name, value: readPayload(r, TAG.COMPOUND), bytesRead: r.p };
}

// Convenience: unwrap wrappers to plain JS (used by tests and the level.dates).
export function plain(v) {
  if (v instanceof Byte || v instanceof Short || v instanceof Int || v instanceof Float || v instanceof Double) return v.value;
  if (v instanceof Long) return v.value;
  if (v instanceof ByteArray) return v.value;
  if (v instanceof IntArray) return v.value;
  if (v instanceof LongArray) return v.value;
  if (v instanceof ListTag) return v.value.map(plain);
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') {
    const out = {};
    for (const [k, val] of Object.entries(v)) out[k] = plain(val);
    return out;
  }
  return v;
}

export const nbtInflate = inflate;
