// Minimal ZIP reader + writer. Pure helpers, no imports.
//
// Reader: parses the central directory once and can list every entry without
// touching entry data. `openZip` decompresses one entry at a time, on demand,
// and caches the result, so a 300 MB jar never has to be inflated up front.
// Handles stored and deflated entries (DecompressionStream 'deflate-raw').
//
// openZip(bytes) -> { names, count, has(name), size(name), read(name), stats() }
// unzip(bytes)   -> Promise<Map<path, Uint8Array>>   (all entries, kept for
//                   small archives and older callers)
// zipStored(files: Map<path, Uint8Array|string>) -> Uint8Array
// crc32(bytes) -> unsigned 32-bit number
//
// Total size guard: 400 MB (a real large mod jar such as Cobblemon is 140 MB).

import { inflateRaw as pakoInflateRaw } from '../lib/pako.esm.mjs';

export const MAX_ZIP_BYTES = 400 * 1024 * 1024;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const dv = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u16 = (b, o) => dv(b).getUint16(o, true);
const u32 = (b, o) => dv(b).getUint32(o, true);

export function hasInflate() { return true; }

// pako's inflateRaw is used first: one DecompressionStream per zip entry costs
// hundreds of ms in a browser, and a jar has thousands of entries. The
// platform stream stays as a fallback if pako is missing.
async function inflateRaw(data) {
  try {
    const out = pakoInflateRaw(data);
    if (out instanceof Uint8Array) return out;
  } catch (err) {
    if (!(typeof DecompressionStream !== 'undefined')) {
      throw new Error('Cannot decompress a zip entry: ' + (err && err.message ? err.message : err));
    }
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser cannot decompress zip entries (no DecompressionStream)');
  }
  let stream;
  try {
    stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  } catch (err) {
    throw new Error('Cannot start decompression: ' + (err && err.message ? err.message : err));
  }
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const tooLarge = (len) => new Error(
  'Jar too large: ' + (len / (1024 * 1024)).toFixed(1) + ' MB; this converter reads jars up to ' +
  (MAX_ZIP_BYTES / (1024 * 1024)) + ' MB. Use a smaller build of the mod, or raise the limit.');

// ------------------------------------------------------------------ reader

function checkHeader(b) {
  if (b.length > MAX_ZIP_BYTES) throw tooLarge(b.length);
  if (b.length < 22 || !(b[0] === 0x50 && b[1] === 0x4b)) throw new Error('Not a zip or jar file');
}

export function zipInfo(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  checkHeader(b);
  const entries = readCentralDirectory(b) || readLocalHeaders(b);
  if (!entries) throw new Error('Zip central directory is missing or damaged');
  let total = 0, packed = 0;
  for (const e of entries) { total += e.size || 0; packed += e.compressedSize || 0; }
  return { count: entries.length, bytes: b.length, inflatedBytes: total, packedBytes: packed };
}

export async function openZip(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  checkHeader(b);
  const entries = readCentralDirectory(b) || readLocalHeaders(b);
  if (!entries || !entries.length) throw new Error('Zip central directory is missing or damaged');
  const byName = new Map();
  for (const e of entries) byName.set(e.name, e);
  const cache = new Map();
  let inflated = 0, reads = 0;

  return {
    names: [...byName.keys()],
    count: byName.size,
    bytes: b.length,
    has(name) { return byName.has(name); },
    size(name) { const e = byName.get(name); return e ? e.size || 0 : 0; },
    entry(name) { return byName.get(name) || null; },
    // Decompress one entry (cached). Directories and missing paths return null.
    async read(name) {
      if (cache.has(name)) return cache.get(name);
      const e = byName.get(name);
      if (!e) return null;
      if (e.name.endsWith('/')) return null;
      const data = b.subarray(e.dataOffset, e.dataOffset + e.compressedSize);
      let raw;
      if (e.method === 0) {
        raw = new Uint8Array(data);
      } else if (e.method === 8) {
        try { raw = await inflateRaw(data); }
        catch (err) { throw new Error('Cannot decompress ' + e.name + ': ' + (err && err.message ? err.message : err)); }
      } else {
        throw new Error('Unsupported zip entry method ' + e.method + ' (' + e.name + ')');
      }
      if (e.size !== undefined && raw.length !== e.size) {
        throw new Error('Bad zip entry ' + e.name + ': size ' + raw.length + ', expected ' + e.size);
      }
      cache.set(name, raw);
      inflated += raw.length;
      reads++;
      return raw;
    },
    stats() { return { entries: byName.size, jarBytes: b.length, inflatedBytes: inflated, reads }; },
  };
}

// All entries, decompressed. Kept for small archives and older callers.
export async function unzip(bytes) {
  const zip = await openZip(bytes);
  const out = new Map();
  for (const name of zip.names) {
    if (name.endsWith('/')) continue;
    out.set(name, await zip.read(name));
  }
  return out;
}

function readCentralDirectory(b) {
  // Find the End Of Central Directory record by scanning backwards.
  let eocd = -1;
  const min = Math.max(0, b.length - 22 - 65536);
  for (let i = b.length - 22; i >= min; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = u16(b, eocd + 10);
  let off = u32(b, eocd + 16);
  const entries = [];
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (off + 46 > b.length) return null;
    if (!(b[off] === 0x50 && b[off + 1] === 0x4b && b[off + 2] === 0x01 && b[off + 3] === 0x02)) return null;
    const method = u16(b, off + 10);
    const crc = u32(b, off + 16);
    const compressedSize = u32(b, off + 20);
    const size = u32(b, off + 24);
    const nameLen = u16(b, off + 28);
    const extraLen = u16(b, off + 30);
    const commentLen = u16(b, off + 32);
    const localOff = u32(b, off + 42);
    const name = dec.decode(b.subarray(off + 46, off + 46 + nameLen));
    // Local header: skip its name/extra to reach the data.
    if (localOff + 30 > b.length) return null;
    const lNameLen = u16(b, localOff + 26);
    const lExtraLen = u16(b, localOff + 28);
    entries.push({ name, method, crc, compressedSize, size, dataOffset: localOff + 30 + lNameLen + lExtraLen });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readLocalHeaders(b) {
  const entries = [];
  const dec = new TextDecoder();
  let off = 0;
  while (off + 30 <= b.length && b[off] === 0x50 && b[off + 1] === 0x4b && b[off + 2] === 0x03 && b[off + 3] === 0x04) {
    const flags = u16(b, off + 6);
    const method = u16(b, off + 8);
    const nameLen = u16(b, off + 26);
    const extraLen = u16(b, off + 28);
    const name = dec.decode(b.subarray(off + 30, off + 30 + nameLen));
    const dataOffset = off + 30 + nameLen + extraLen;
    // Entries written with a data descriptor (bit 3) carry no sizes here;
    // our own writer never sets it, and central-directory reads cover the rest.
    if (flags & 0x08) throw new Error('Unsupported zip entry (data descriptor): ' + name);
    const compressedSize = u32(b, off + 18);
    const size = u32(b, off + 22);
    entries.push({ name, method, compressedSize, size, dataOffset });
    off = dataOffset + compressedSize;
  }
  return entries.length ? entries : null;
}

// ------------------------------------------------------------------ writer

const enc = new TextEncoder();

// zipStored(files) -> Uint8Array. Stored (method 0), no compression.
// files: Map<path, Uint8Array|string>. Paths must be plain relative names.
export function zipStored(files) {
  const chunks = [];
  const central = [];
  let offset = 0;

  const push = (arr) => { chunks.push(arr); offset += arr.length; };

  for (const [name, value] of files) {
    if (typeof name !== 'string' || !name || name.startsWith('/') || name.includes('..')) {
      throw new Error('Bad zip path: ' + name);
    }
    const data = typeof value === 'string' ? enc.encode(value) : value;
    const nameBytes = enc.encode(name);
    const crc = crc32(data);

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);          // version needed
    lv.setUint16(6, 0x0800, true);      // UTF-8 filename flag
    lv.setUint16(8, 0, true);           // method: stored
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true); // compressed size
    lv.setUint32(22, data.length, true); // uncompressed size
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);          // extra length
    push(local);
    push(nameBytes);
    push(data);

    const cen = new Uint8Array(46);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);          // version made by
    cv.setUint16(6, 20, true);          // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);          // method
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset - 30 - nameBytes.length - data.length, true); // local header offset
    central.push({ cen, nameBytes });
  }

  const centralStart = offset;
  for (const { cen, nameBytes } of central) { push(cen); push(nameBytes); }
  const centralSize = offset - centralStart;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, centralStart, true);
  push(eocd);

  const out = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
