// chunk-modern.js — modern (1.18+ / 26.x) chunk section parser: paletted
// containers for block states + biomes, heightmaps, light masks.
//
// Format (26.3 / protocol 777, verified against native captures and javap):
// a chunk column holds SECTION_COUNT vertical 16^3 sections (overworld 26.3:
// minY -64, height 384 -> 24 sections). chunkData (map_chunk ByteArray)
// concatenates the sections; each section = block_states container + biomes
// container, where a container is: **one byte** bitsPerEntry, then either
//   bpe == 0: single value -> VarInt state/biome id, no data array;
//   indirect (blocks bpe 1..8, biomes bpe 1..3): VarInt paletteLength,
//     paletteLength VarInts, then a **fixed-size** int64 array (no length);
//   direct (blocks bpe > 8, biomes bpe > 3): a fixed-size int64 array
//     (indices address the GLOBAL palette: block state id / biome id).
// The long-array length is computed from bpe/entryCount, not sent. Earlier
// 1.18-1.20 code read bitsPerEntry as a VarInt and expected a VarInt length;
// 26.3 uses a byte and no length, so genuine 26.3 frames underflowed there.
// Blocks: 4096 entries/section. Biomes: 64 entries/section (4x4x4 samples).
//
// The bit-unpacking hot loop lives here in plain JS and mirrors
// app/mcrs/mcrs.rs `palette_unpack` (Rust/WASM fast path): same function,
// same edge semantics (values never span more than 2 longs since bpe <= 15
// for blocks... covered generally up to bpe 32).

import { Reader } from "./buffer.js";
import { mcrsSync } from "../../mcrs/loader.js";
import { decodeChunkColumnWasm } from "./chunk-wasm263.js";

export const BLOCKS_PER_SECTION = 4096;
export const BIOMES_PER_SECTION = 64;

// WASM fast path (mcrs `palette_unpack_fused` / `palette_map_checked`, same
// function + edge semantics as `unpackFused` below): mcrsSync() returns the
// JS twin until the async wasm load resolves, then the wasm impl — output
// is identical either way, so early chunks just use the twin.
function fastUnpack(pairs, bpe, count, pal) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return m.paletteUnpackFused(pairs, bpe, count, pal);
  } catch {}
  return null;
}
function fastChecked(pairs, bpe, count, pal) {
  try {
    const m = mcrsSync();
    if (m && m.impl === 'wasm') return m.paletteMapChecked(pairs, bpe, count, pal);
  } catch {}
  return null;
}

// Unpack `count` indices of `bpe` bits each from vanilla SimpleBitStorage
// longs: LSB-first, entry i lives in long floor(i/per) at bit (i%per)*bpe
// where per = floor(64/bpe). Entries NEVER span longs (remainder bits are
// padding) — verified against horizon-protocol chunk.rs storage_get/pack.
export function unpackPaletteIndices(longs, bpe, count) {
  const out = new Uint32Array(count);
  if (bpe === 0) return out; // caller fills single value
  if (bpe > 32) throw new RangeError("bad bpe " + bpe);
  const mask = (1n << BigInt(bpe)) - 1n;
  const per = Math.floor(64 / bpe);
  const get = (i) => BigInt.asUintN(64, BigInt(longs[i] ?? 0));
  for (let i = 0; i < count; i++) {
    const a = get(Math.floor(i / per));
    out[i] = Number((a >> BigInt((i % per) * bpe)) & mask);
  }
  return out;
}

// ---- Pumpkin-style fast path: u32 pairs + fused palette map, zero BigInt ----
// A long's numeric value is hi*2^32+lo, so bit o of the value is bit o of lo
// for o<32 else bit o-32 of hi (endianness-independent once split). Entries
// never span longs, so each entry touches at most one lo/hi pair with plain
// 32-bit ops — no BigInt anywhere (BigInt allocs dominated chunk-parse time).
// `pairs` is Uint32Array(2n) laid out [hi0,lo0,hi1,lo1,...] (big-endian read:
// hi at the lower address). When `palette` is given, indices are mapped
// through it inline, so the indirect path emits final state ids in ONE pass
// (no temp raw array + second loop); direct path passes null and emits raw
// global ids. Output is Uint16Array (state ids < 2^16).
export function readLongsAsPairs(r, n) {
  const pairs = new Uint32Array(n * 2);
  for (let i = 0; i < n; i++) {
    r._check(8);
    pairs[i * 2] = r.view.getUint32(r.offset);       // hi
    pairs[i * 2 + 1] = r.view.getUint32(r.offset + 4); // lo
    r.offset += 8;
  }
  return pairs;
}

export function unpackFused(pairs, bpe, count, palette) {
  if (bpe <= 0 || bpe > 32) throw new RangeError("bad bpe " + bpe);
  const out = new Uint16Array(count);
  const per = Math.floor(64 / bpe);
  const mask = bpe === 32 ? 0xFFFFFFFF : (1 << bpe) - 1;
  for (let i = 0; i < count; i++) {
    const L = (i / per) | 0, o = (i % per) * bpe;
    const h = pairs[2 * L], l = pairs[2 * L + 1];
    let v;
    if (o + bpe <= 32) v = (l >>> o) & mask;
    else if (o >= 32) v = (h >>> (o - 32)) & mask;
    else {
      const take = 32 - o, need = bpe - take; // 1 <= take,need <= 31
      v = (((h & ((1 << need) - 1)) * Math.pow(2, take) + (l >>> o)) >>> 0) & mask;
    }
    out[i] = palette ? (palette[v] ?? 0) : v;
  }
  return out;
}

// Parse one paletted container; returns {kind, bpe, palette|null, indices}.
// `directBpeLimit`: bpe <= limit with no palette would be invalid; blocks use
// 8, biomes use 3. `entryCount`: 4096 blocks / 64 biomes.
//
// Validation (ported from the 1.20.6 readPalette762 hardening,
// client/js/world/chunk-1.19.4.js, GPL-3.0): wire widths, palette lengths,
// long-array lengths and (when `registrySize` is given) value bounds are
// checked with section/byte context. Previously any garbage decoded into
// plausible-looking blocks; now it throws with the section attached.
export function readPalettedContainer(r, entryCount, directBpeLimit, opts = {}) {
  const start = r.offset;
  // 26.3: PalettedContainer.read reads bitsPerEntry with readUnsignedByte,
  // not readVarInt. Values below 128 happen to be identical on the wire, but
  // direct containers (bits 9..32) are two VarInt bytes and must not be
  // misinterpreted.
  const bpe = r.u8();
  const where = () => " (section " + (opts.section ?? "?") + " byte " + start + ")";
  if (!Number.isSafeInteger(bpe) || bpe < 0 || bpe > 32) {
    throw new Error("Invalid palette bits " + bpe + where());
  }
  if (bpe === 0) {
    const value = r.varint();
    if (value < 0 || (opts.registrySize && value >= opts.registrySize)) {
      throw new Error("Invalid single palette value " + value + where());
    }
    return { kind: "single", bpe, palette: null, value };
  }
  if (bpe <= directBpeLimit) {
    const paletteLength = r.varint();
    if (!Number.isSafeInteger(paletteLength) || paletteLength < 1 || paletteLength > (2 ** bpe)) {
      throw new Error("Invalid local palette length " + paletteLength + where());
    }
    const palette = new Array(paletteLength);
    for (let i = 0; i < paletteLength; i++) {
      palette[i] = r.varint();
      if (palette[i] < 0 || (opts.registrySize && palette[i] >= opts.registrySize)) {
        throw new Error("Palette entry out of range " + palette[i] + where());
      }
    }
    const per = Math.floor(64 / bpe);
    const expect = Math.ceil(entryCount / per);
    // 26.3 sends the long array with no length prefix; the count is implicit.
    const pairs = readLongsAsPairs(r, expect);
    // Validated path: mcrs `palette_map_checked` does raw unpack + OOB-index
    // check + palette map in ONE call (bit-identical output). It throws on
    // the first OOB index, like the JS raw-validate below — rethrow with
    // section context to preserve error behavior.
    try {
      const fast = fastChecked(pairs, bpe, entryCount, palette);
      if (fast) {
        if (opts.registrySize) {
          for (let i = 0; i < fast.length; i++) {
            if (fast[i] < 0 || fast[i] >= opts.registrySize) {
              throw new Error("Block state out of range " + fast[i] + where());
            }
          }
        }
        return { kind: "indirect", bpe, palette, indices: fast };
      }
    } catch (e) {
      if (e && /palette index out of range|palette_map_checked|bad palette_map/.test(String((e && e.message) || e))) {
        throw new Error("Local palette index out of range " + where(), { cause: e });
      }
      throw e;
    }
    // NOTE: unpackFused/fastUnpack map through `palette` inline, so the
    // returned array holds registry ids, not raw indices. Validate the raw
    // indices first (separate raw unpack), like 766 readPalette762 does.
    const _fu = fastUnpack(pairs, bpe, entryCount, null);
    const raw = _fu ? _fu : unpackFused(pairs, bpe, entryCount, null);
    for (let i = 0; i < raw.length; i++) {
      if (raw[i] >= paletteLength) throw new Error("Local palette index out of range " + where());
    }
    const indices = new Uint16Array(entryCount);
    if (opts.registrySize) {
      for (let i = 0; i < entryCount; i++) {
        const v = palette[raw[i]] ?? 0;
        if (v < 0 || v >= opts.registrySize) {
          throw new Error("Block state out of range " + v + where());
        }
        indices[i] = v;
      }
    } else {
      for (let i = 0; i < entryCount; i++) indices[i] = palette[raw[i]] ?? 0;
    }
    return { kind: "indirect", bpe, palette, indices };
  }
  // direct palette: indices ARE global ids
  const per = Math.floor(64 / bpe);
  const expect = Math.ceil(entryCount / per);
  // 26.3 sends the long array with no length prefix; the count is implicit.
  const pairs = readLongsAsPairs(r, expect);
  const _fd = fastUnpack(pairs, bpe, entryCount, null);
  const indices = _fd ? _fd : unpackFused(pairs, bpe, entryCount, null);
  if (opts.registrySize) {
    for (let i = 0; i < indices.length; i++) {
      if (indices[i] < 0 || indices[i] >= opts.registrySize) {
        throw new Error("Direct palette value out of range " + indices[i] + where());
      }
    }
  }
  return { kind: "direct", bpe, palette: null, indices };
}

export function readBlockSection(r) {
  return readPalettedContainer(r, BLOCKS_PER_SECTION, 8);
}

export function readBiomeSection(r) {
  return readPalettedContainer(r, BIOMES_PER_SECTION, 3);
}

// Parse a full modern chunk column body (map_chunk chunkData bytes).
// Each section is prefixed by non_empty (i16) + fluids (i16) counts, then the
// two paletted containers (horizon-protocol Section::read). Returns
// {sections: [{nonEmpty, fluids, blocks, biomes}], count}.
export function readChunkSection(r) {
  const nonEmpty = r.i16();
  const fluids = r.i16();
  const blocks = readBlockSection(r);
  const biomes = readBiomeSection(r);
  return { nonEmpty, fluids, blocks, biomes };
}

export function parseChunkColumn(chunkDataBytes, sectionCount) {
  const wasm = decodeChunkColumnWasm(chunkDataBytes, sectionCount, {});
  if (wasm) return wasm;
  const r = new Reader(chunkDataBytes);
  const sections = [];
  for (let s = 0; s < sectionCount; s++) {
    try {
      sections.push(readChunkSection(r));
    } catch (e) {
      throw new Error(e.message + " (chunk section " + s + " byte " + r.offset + ")", { cause: e });
    }
  }
  if (r.remaining() !== 0) throw new Error("Trailing chunk column data: " + r.remaining() + " bytes");
  return { sections, count: sections.length, consumed: r.offset };
}

// Validated variant with registry bounds + per-section error context.
// registrySize: block state count (35,723 for 26.3); biomeSize: biome count.
export function parseChunkColumnValidated(chunkDataBytes, sectionCount, opts = {}) {
  const wasm = decodeChunkColumnWasm(chunkDataBytes, sectionCount, {
    stateLimit: opts.registrySize || 0, biomeLimit: opts.biomeSize || 0,
  });
  if (wasm) return wasm;
  const r = new Reader(chunkDataBytes);
  const sections = [];
  for (let s = 0; s < sectionCount; s++) {
    const start = r.offset;
    try {
      const nonEmpty = r.i16();
      const fluids = r.i16();
      const blocks = readPalettedContainer(r, BLOCKS_PER_SECTION, 8,
        { section: s, registrySize: opts.registrySize });
      const biomes = readPalettedContainer(r, BIOMES_PER_SECTION, 3,
        { section: s, registrySize: opts.biomeSize });
      sections.push({ nonEmpty, fluids, blocks, biomes });
    } catch (e) {
      throw new Error(String(e.message || e) + " (chunk section " + s + " byte " + start + ")", { cause: e });
    }
  }
  if (r.remaining() !== 0) throw new Error("Trailing chunk column data: " + r.remaining() + " bytes");
  return { sections, count: sections.length, consumed: r.offset };
}

// Heightmap long arrays (MOTION_BLOCKING etc.) arrive as varint-long-arrays in
// map_chunk; decode one entry list (array of i64) from the reader.
export function readHeightmapData(r) {
  const n = r.varint();
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = r.i64();
  return out;
}

// ---- self-test (synthetic round-trips, no network) ----
function packIndices(indices, bpe) {
  // LSB-first inverse of unpackPaletteIndices (vanilla SimpleBitStorage:
  // entries never span longs; remainder bits are padding).
  const per = Math.floor(64 / bpe);
  const nLongs = Math.ceil(indices.length / per);
  const longs = new Array(nLongs).fill(0n);
  for (let i = 0; i < indices.length; i++) {
    longs[Math.floor(i / per)] |= BigInt(indices[i]) << BigInt((i % per) * bpe);
  }
  return longs.map((v) => BigInt.asIntN(64, v));
}

export function runChunkModernSelfTest() {
  const checks = [];
  const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  // 1. round-trip at several bpe values (incl. straddling bpe 5/6/15)
  for (const bpe of [1, 2, 4, 5, 6, 8, 15]) {
    const n = 128;
    const max = Math.min((1 << Math.min(bpe, 15)) - 1, 30000);
    const vals = Array.from({ length: n }, (_, i) => (i * 2654435761) % (max + 1));
    const longs = packIndices(vals, bpe);
    const got = Array.from(unpackPaletteIndices(longs, bpe, n));
    checks.push(["roundtrip-bpe-" + bpe, eq(got, vals)]);
  }
  // 1b. vanilla vector: bpe=4, longs=[0x21] -> [1,2] (LSB-first; MSB-first
  // would give [2,1] — this is the regression test for the old bug).
  checks.push(["lsb-order", eq(Array.from(unpackPaletteIndices([0x21n], 4, 2)), [1, 2])]);
  // 1b2. fast path agrees with reference on every round-trip vector above,
  // plus hi/lo-crossing entries (bpe 5..7 straddle the 32-bit half).
  for (const bpe of [1, 2, 3, 4, 5, 6, 7, 8, 15]) {
    const n = 130;
    const max = Math.min((1 << Math.min(bpe, 15)) - 1, 60000);
    const vals = Array.from({ length: n }, (_, i) => (i * 2654435761 + 97) % (max + 1));
    const longs = packIndices(vals, bpe);
    const pairs = new Uint32Array(longs.length * 2);
    for (let i = 0; i < longs.length; i++) {
      pairs[2 * i] = Number((longs[i] >> 32n) & 0xFFFFFFFFn);
      pairs[2 * i + 1] = Number(longs[i] & 0xFFFFFFFFn);
    }
    const ref = Array.from(unpackPaletteIndices(longs, bpe, n));
    const fast = Array.from(unpackFused(pairs, bpe, n, null));
    checks.push(["fused-bpe-" + bpe, eq(ref, vals) && eq(fast, vals)]);
  }
  // 1c. non-divisible bpe=5: index 12 lives in longs[1] bits 0..4.
  {
    const vals = Array.from({ length: 13 }, (_, i) => (i * 7 + 3) % 32);
    const longs = packIndices(vals, 5);
    const okLen = longs.length === 2;
    const got = Array.from(unpackPaletteIndices(longs, 5, 13));
    checks.push(["bpe5-nosplit", okLen && eq(got, vals)]);
  }
  // 2. single-value container parse
  {
    // bpe=0, value=5
    const bytes = new Uint8Array([0x00, 0x05]);
    const c = readPalettedContainer(new Reader(bytes), 4096, 8);
    checks.push(["single", c.kind === "single" && c.value === 5]);
  }
  // 3. indirect container parse: byte bpe=2, palette [7,9], 4096 zero-indices,
  //    fixed-size long array (26.3 has no VarInt data length).
  {
    const dataLongs = Math.ceil(4096 * 2 / 64); // 128
    const bytes = new Uint8Array(1 + 1 + 2 + dataLongs * 8);
    let o = 0;
    bytes[o++] = 2; bytes[o++] = 2; bytes[o++] = 7; bytes[o++] = 9;
    // data longs all zero -> all indices 0 -> state 7
    const c = readPalettedContainer(new Reader(bytes), 4096, 8);
    checks.push(["indirect", c.kind === "indirect" && c.indices[0] === 7 && c.indices[4095] === 7]);
  }
  // 3b. direct container: byte bpe=9 (a VarInt would decode differently),
  //     fixed-size longs, indices are global ids.
  {
    const longs = Math.ceil(4096 / Math.floor(64 / 9));
    const bytes = new Uint8Array(1 + longs * 8);
    bytes[0] = 9;
    const c = readPalettedContainer(new Reader(bytes), 4096, 8);
    checks.push(["direct-byte-bits", c.kind === "direct" && c.indices[0] === 0 && c.indices[4095] === 0]);
  }
  // 4. two-section column: all-air singles (bpe0 blocks + bpe0 biomes) x2
  {
    // per section: non_empty i16, fluids i16, blocks bpe0 value, biomes bpe0 value
    const bytes = new Uint8Array([0, 5, 0, 1, 0, 0, 0, 1, 0, 9, 0, 0, 0, 0, 0, 2]);
    const col = parseChunkColumn(bytes, 2);
    checks.push(["column-2x-air", col.count === 2 && col.sections[0].blocks.value === 0 &&
      col.sections[0].nonEmpty === 5 && col.sections[0].fluids === 1 &&
      col.sections[1].blocks.value === 0 && col.sections[1].nonEmpty === 9 &&
      col.sections[1].biomes.value === 2 && col.consumed === 16]);
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n]) => n);
  return { passed: checks.length - failed.length, total: checks.length, failed };
}
