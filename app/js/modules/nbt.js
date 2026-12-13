// NBT reader and writer. Pure JS, no DOM, so tests and the schematic importer
// both use it. Supports every tag type in the format (1..12), gzip and plain
// input, and a typed writer for building test files in code.

export const TAG = {
  END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
  BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12,
};

import { ungzip as ungzipPako } from '../lib/pako.esm.mjs';

const dec = new TextDecoder();
const enc = new TextEncoder();

export function isGzip(bytes) {
  return bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

// gzip -> raw bytes. Uses the platform DecompressionStream; a browser without
// it gets a clear message instead of a half-parsed file.
export async function gunzip(bytes) {
  // pako first: one DecompressionStream costs far more than the file itself
  // in a browser. The platform stream stays as a fallback.
  try {
    const out = ungzipPako(bytes);
    if (out instanceof Uint8Array) return out;
  } catch (e) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('gzip data is broken: ' + (e && e.message ? e.message : e));
    }
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress gzip files (no DecompressionStream)');
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  try {
    return new Uint8Array(await new Response(stream).arrayBuffer());
  } catch (e) {
    throw new Error('gzip data is broken: ' + (e && e.message ? e.message : e));
  }
}

// Plain or gzipped bytes -> plain bytes.
export async function inflateIfGzip(bytes) {
  return isGzip(bytes) ? await gunzip(bytes) : bytes;
}

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.off = 0;
  }
  need(n) {
    if (this.off + n > this.b.length) throw new Error('NBT data ends early at byte ' + this.off);
  }
  u8() { this.need(1); return this.b[this.off++]; }
  i8() { this.need(1); return this.dv.getInt8(this.off++); }
  u16() { this.need(2); const v = this.dv.getUint16(this.off); this.off += 2; return v; }
  i16() { this.need(2); const v = this.dv.getInt16(this.off); this.off += 2; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.off); this.off += 4; return v; }
  i64() { this.need(8); const v = this.dv.getBigInt64(this.off); this.off += 8; return v; }
  f32() { this.need(4); const v = this.dv.getFloat32(this.off); this.off += 4; return v; }
  f64() { this.need(8); const v = this.dv.getFloat64(this.off); this.off += 8; return v; }
  str() {
    const n = this.u16();
    this.need(n);
    const s = dec.decode(this.b.subarray(this.off, this.off + n));
    this.off += n;
    return s;
  }
  bytes(n) { this.need(n); const out = this.b.slice(this.off, this.off + n); this.off += n; return out; }
  payload(type, depth) {
    if (depth > 512) throw new Error('NBT is nested too deep');
    switch (type) {
      case TAG.BYTE: return this.i8();
      case TAG.SHORT: return this.i16();
      case TAG.INT: return this.i32();
      case TAG.LONG: return this.i64();
      case TAG.FLOAT: return this.f32();
      case TAG.DOUBLE: return this.f64();
      case TAG.BYTE_ARRAY: {
        const n = this.i32();
        if (n < 0 || n > 1 << 28) throw new Error('bad NBT byte array length ' + n);
        return this.bytes(n);
      }
      case TAG.STRING: return this.str();
      case TAG.LIST: {
        const item = this.u8();
        const n = this.i32();
        if (n < 0 || n > 1 << 26) throw new Error('bad NBT list length ' + n);
        const out = [];
        for (let i = 0; i < n; i++) out.push(this.payload(item, depth + 1));
        return out;
      }
      case TAG.COMPOUND: {
        const out = {};
        for (;;) {
          const t = this.u8();
          if (t === TAG.END) break;
          if (t < 1 || t > 12) throw new Error('bad NBT tag type ' + t);
          const name = this.str();
          out[name] = this.payload(t, depth + 1);
        }
        return out;
      }
      case TAG.INT_ARRAY: {
        const n = this.i32();
        if (n < 0 || n > 1 << 26) throw new Error('bad NBT int array length ' + n);
        const out = new Int32Array(n);
        for (let i = 0; i < n; i++) out[i] = this.i32();
        return out;
      }
      case TAG.LONG_ARRAY: {
        const n = this.i32();
        if (n < 0 || n > 1 << 26) throw new Error('bad NBT long array length ' + n);
        const out = new Array(n);
        for (let i = 0; i < n; i++) out[i] = this.i64();
        return out;
      }
      default: throw new Error('bad NBT tag type ' + type);
    }
  }
}

// parseNbt(bytes) -> { name, value, type }. Throws a plain message on bad data.
export function parseNbt(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!b.length) throw new Error('The file is empty');
  const r = new Reader(b);
  const type = r.u8();
  if (type === TAG.END) return { name: '', value: {}, type: TAG.COMPOUND };
  if (type < 1 || type > 12) throw new Error('This is not an NBT file (first byte ' + type + ')');
  const name = r.str();
  const value = r.payload(type, 0);
  return { name, value, type };
}

// ---------------------------------------------------------------- writer

const t = (type, value) => ({ type, value });
export const nbtByte = (v) => t(TAG.BYTE, v | 0);
export const nbtShort = (v) => t(TAG.SHORT, v | 0);
export const nbtInt = (v) => t(TAG.INT, v | 0);
export const nbtLong = (v) => t(TAG.LONG, typeof v === 'bigint' ? v : BigInt(v));
export const nbtFloat = (v) => t(TAG.FLOAT, Number(v));
export const nbtDouble = (v) => t(TAG.DOUBLE, Number(v));
export const nbtString = (v) => t(TAG.STRING, String(v));
export const nbtBytes = (arr) => t(TAG.BYTE_ARRAY, arr);
export const nbtInts = (arr) => t(TAG.INT_ARRAY, arr);
export const nbtLongs = (arr) => t(TAG.LONG_ARRAY, arr);
export const nbtCompound = (obj) => t(TAG.COMPOUND, obj);
export function nbtList(listType, items) { return t(TAG.LIST, { item: listType, items }); }

// Typed tree -> bytes. Root must be a compound.
export function encodeNbt(rootName, rootTag) {
  if (!rootTag || rootTag.type !== TAG.COMPOUND) throw new Error('NBT root must be a compound');
  const parts = [];
  const dvOut = (n) => new DataView(new ArrayBuffer(n));
  const u8 = (v) => parts.push(new Uint8Array([v & 0xff]));
  const i16 = (v) => { const d = dvOut(2); d.setInt16(0, v | 0); parts.push(new Uint8Array(d.buffer)); };
  const u16 = (v) => { const d = dvOut(2); d.setUint16(0, v & 0xffff); parts.push(new Uint8Array(d.buffer)); };
  const i32 = (v) => { const d = dvOut(4); d.setInt32(0, v | 0); parts.push(new Uint8Array(d.buffer)); };
  const i64 = (v) => { const d = dvOut(8); d.setBigInt64(0, typeof v === 'bigint' ? v : BigInt(v)); parts.push(new Uint8Array(d.buffer)); };
  const f32 = (v) => { const d = dvOut(4); d.setFloat32(0, v); parts.push(new Uint8Array(d.buffer)); };
  const f64 = (v) => { const d = dvOut(8); d.setFloat64(0, v); parts.push(new Uint8Array(d.buffer)); };
  const str = (s) => { const b = enc.encode(String(s)); u16(b.length); parts.push(b); };
  const payload = (tag) => {
    switch (tag.type) {
      case TAG.BYTE: u8(tag.value); break;
      case TAG.SHORT: i16(tag.value); break;
      case TAG.INT: i32(tag.value); break;
      case TAG.LONG: i64(tag.value); break;
      case TAG.FLOAT: f32(tag.value); break;
      case TAG.DOUBLE: f64(tag.value); break;
      case TAG.BYTE_ARRAY: i32(tag.value.length); parts.push(Uint8Array.from(tag.value, (v) => v & 0xff)); break;
      case TAG.STRING: str(tag.value); break;
      case TAG.LIST: {
        const items = tag.value.items || [];
        const itemType = tag.value.item;
        u8(itemType);
        i32(items.length);
        for (const item of items) {
          if (itemType === TAG.END) continue;
          payload(item && item.type !== undefined ? item : t(itemType, item));
        }
        break;
      }
      case TAG.COMPOUND:
        for (const [name, child] of Object.entries(tag.value)) {
          if (child === null || child === undefined) continue;
          u8(child.type);
          str(name);
          payload(child);
        }
        u8(TAG.END);
        break;
      case TAG.INT_ARRAY: i32(tag.value.length); for (const v of tag.value) i32(v); break;
      case TAG.LONG_ARRAY: i32(tag.value.length); for (const v of tag.value) i64(v); break;
      default: throw new Error('cannot write NBT tag type ' + tag.type);
    }
  };
  u8(TAG.COMPOUND);
  str(rootName || '');
  payload(rootTag);
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

// gzip a byte array (for test fixtures; browsers with CompressionStream do it).
export async function gzipBytes(bytes) {
  if (typeof CompressionStream === 'undefined') throw new Error('No CompressionStream: cannot gzip');
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

export default { TAG, parseNbt, encodeNbt, inflateIfGzip, gunzip, gzipBytes, isGzip };
