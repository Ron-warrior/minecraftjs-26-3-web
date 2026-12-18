// chunk263.js — native 26.3 (protocol 777, world version 5023) chunk storage.
//
// This is the world-format foundation for the 26.3 singleplayer migration. It
// deliberately does NOT replace the 1.8 Chunk used by the current renderer:
// the local server and the renderer still speak `id << 4 | meta` (0..255).
// This module gives the new simulation a lossless home for the real format:
//
//   * 24 sections, world y -64..319 (height 384), not 16 sections / 0..255
//   * global block-state ids 0..35722, not 1.8 block ids + 4-bit metadata
//   * vanilla paletted containers (single / indirect / direct) on the wire
//   * 4x4x4 biome containers (64 entries per section)
//   * block entities and the wire light arrays kept next to the sections
//
// Storage is compact until a section is edited: a section decoded from the
// wire keeps its palette + local indices (usually 4-8 bits), and only
// materializes/rewrites when set() is called. This keeps a render-distance
// world at roughly the memory cost of the vanilla client instead of 8 KiB per
// section for a flat Uint16 state array.
//
// Wire format (stable since 1.18, used unchanged by 26.3):
//   section = i16 nonEmptyBlockCount, i16 fluidCount,
//             block container, biome container
//   container = VarInt bitsPerEntry
//     bits == 0: VarInt single value
//     bits <= directLimit (8 blocks / 3 biomes):
//        VarInt paletteLength, palette VarInts,
//        VarInt dataLongCount, dataLongCount i64 (LSB-first SimpleBitStorage)
//     otherwise: VarInt dataLongCount, dataLongCount i64 (global ids)
//
// Verified against native 26.3 level_chunk_with_light captures (see
// tests/test-chunk263.mjs). No Mojang bytes are stored here.

import { Reader, Writer } from "../protocol/buffer.js";
import { readPalettedContainer, parseChunkColumnValidated } from "../protocol/chunk-modern.js";
import { Chunk, Section } from "./chunk.js";

export const MIN_Y = -64;
export const WORLD_HEIGHT = 384;
export const SECTION_COUNT = 24;
export const BLOCKS_PER_SECTION = 4096;
export const BIOMES_PER_SECTION = 64;
export const BLOCK_STATE_COUNT = 35723;
export const BIOME_COUNT = 67;

const BLOCK_DIRECT_LIMIT = 8;
const BIOME_DIRECT_LIMIT = 3;

// Smallest bit width that can address `n` palette entries (n >= 1).
function ceilLog2(n) {
  let bits = 0;
  let v = 1;
  while (v < n) {
    v <<= 1;
    bits++;
  }
  return bits;
}

// Pack `count` values of `bits` each into vanilla SimpleBitStorage longs:
// LSB-first, floor(64 / bits) values per long, entries never span longs.
function packIndices(getValue, count, bits) {
  const per = Math.floor(64 / bits);
  const longs = new Array(Math.ceil(count / per)).fill(0n);
  for (let i = 0; i < count; i++) {
    const v = getValue(i);
    const li = (i / per) | 0;
    longs[li] |= BigInt(v) << BigInt((i % per) * bits);
  }
  return longs;
}

// 26.3 writes the fixed-size long array with no length prefix (the count is
// implied by bitsPerEntry and the entry count). Writing a VarInt here shifts
// every following byte and turns the first long into apparent palette data.
function writeLongs(w, longs) {
  for (const v of longs) w.i64(BigInt.asIntN(64, v));
}

// One paletted container, either block states (4096 entries) or biomes (64).
// `palette` holds registry ids; `indices` hold local palette indices.
export class PalettedContainer263 {
  constructor(entryCount, directLimit, registrySize, emptyValue = 0) {
    this.entryCount = entryCount;
    this.directLimit = directLimit;
    this.registrySize = registrySize;
    this.emptyValue = emptyValue;
    this.single = emptyValue; // number while the container is uniform
    this.palette = null;      // Uint16Array of registry ids
    this.indices = null;      // Uint8Array (<=256 palette) or Uint16Array
    this._lookup = null;      // Map registry id -> local index
  }

  static fromParsed(parsed, entryCount, directLimit, registrySize, emptyValue = 0) {
    const c = new PalettedContainer263(entryCount, directLimit, registrySize, emptyValue);
    if (!parsed) return c;
    if (parsed.kind === "single") {
      c.single = parsed.value;
      return c;
    }
    const src = parsed.indices;
    if (!src || src.length !== entryCount) {
      throw new Error("Paletted container entry count mismatch: " + (src ? src.length : "none"));
    }
    // Re-palettize the already-mapped global ids, first occurrence order.
    const lookup = new Map();
    const palette = [];
    const wide = new Uint16Array(entryCount);
    for (let i = 0; i < entryCount; i++) {
      const v = src[i];
      let local = lookup.get(v);
      if (local === undefined) {
        local = palette.length;
        lookup.set(v, local);
        palette.push(v);
      }
      wide[i] = local;
    }
    c.palette = Uint16Array.from(palette);
    c.indices = palette.length <= 256 ? Uint8Array.from(wide) : wide;
    c._lookup = lookup;
    c.single = null;
    return c;
  }

  get(i) {
    if (this.single !== null) return this.single;
    return this.palette[this.indices[i]];
  }

  getUniform() { return this.single; }

  _materialize() {
    if (this.single === null) return;
    const v = this.single;
    this.palette = Uint16Array.of(v);
    this.indices = new Uint8Array(this.entryCount);
    this._lookup = new Map([[v, 0]]);
    this.single = null;
  }

  // Returns the previous registry id.
  set(i, value) {
    if (!Number.isInteger(value) || value < 0 || value >= this.registrySize) {
      throw new RangeError("State/biome id out of range: " + value);
    }
    if (this.single !== null) {
      if (this.single === value) return value;
      this._materialize();
    }
    const old = this.palette[this.indices[i]];
    if (old === value) return old;
    let local = this._lookup.get(value);
    if (local === undefined) {
      local = this.palette.length;
      if (local > 0xffff) throw new RangeError("Palette overflow");
      const np = new Uint16Array(local + 1);
      np.set(this.palette);
      np[local] = value;
      this.palette = np;
      this._lookup.set(value, local);
      if (local > 255 && this.indices instanceof Uint8Array) {
        const ni = new Uint16Array(this.entryCount);
        ni.set(this.indices);
        this.indices = ni;
      }
    }
    this.indices[i] = local;
    return old;
  }

  // Rebuild local indices after an in-place global value change (not used by
  // set(), which keeps the palette; exposed for bulk loaders).
  rebuild(palette, indices) {
    this.single = null;
    this.palette = Uint16Array.from(palette);
    this.indices = palette.length <= 256 ? Uint8Array.from(indices) : Uint16Array.from(indices);
    this._lookup = new Map();
    for (let i = 0; i < this.palette.length; i++) this._lookup.set(this.palette[i], i);
  }

  encode(w) {
    if (this.single !== null) {
      w.varint(0).varint(this.single);
      return;
    }
    const palette = this.palette;
    if (palette.length === 1) {
      w.varint(0).varint(palette[0]);
      return;
    }
    if (palette.length <= (1 << this.directLimit)) {
      // Block-state palettes have a 4-bit minimum; biome palettes go down to
      // 1 bit. Using 4 for biomes makes 26.3 read the container as direct
      // (bits > 3), which desynchronises every following section.
      const minBits = this.directLimit === BIOME_DIRECT_LIMIT ? 1 : 4;
      const bits = Math.max(minBits, ceilLog2(palette.length));
      w.varint(bits).varint(palette.length);
      for (let i = 0; i < palette.length; i++) w.varint(palette[i]);
      writeLongs(w, packIndices((i) => this.indices[i], this.entryCount, bits));
      return;
    }
    // Direct/global: ids address the registry directly, not the local palette.
    const bits = Math.max(this.directLimit + 1, ceilLog2(this.registrySize));
    w.varint(bits);
    writeLongs(w, packIndices((i) => palette[this.indices[i]], this.entryCount, bits));
  }

  static decode(r, entryCount, directLimit, registrySize) {
    const parsed = readPalettedContainer(r, entryCount, directLimit, { registrySize });
    return PalettedContainer263.fromParsed(parsed, entryCount, directLimit, registrySize);
  }
}

// One 16^3 section: block container + 4x4x4 biome container + server counts.
export class Section263 {
  constructor(registrySize = BLOCK_STATE_COUNT, biomeSize = BIOME_COUNT) {
    this.blocks = new PalettedContainer263(BLOCKS_PER_SECTION, BLOCK_DIRECT_LIMIT, registrySize);
    this.biomes = new PalettedContainer263(BIOMES_PER_SECTION, BIOME_DIRECT_LIMIT, biomeSize, 1);
    this.nonEmpty = 0;
    this.fluids = 0;
  }

  static fromParsed(parsed, registrySize = BLOCK_STATE_COUNT, biomeSize = BIOME_COUNT) {
    const s = new Section263(registrySize, biomeSize);
    s.nonEmpty = parsed.nonEmpty | 0;
    s.fluids = parsed.fluids | 0;
    s.blocks = PalettedContainer263.fromParsed(
      parsed.blocks, BLOCKS_PER_SECTION, BLOCK_DIRECT_LIMIT, registrySize);
    s.biomes = PalettedContainer263.fromParsed(
      parsed.biomes, BIOMES_PER_SECTION, BIOME_DIRECT_LIMIT, biomeSize, 1);
    return s;
  }

  static index(x, y, z) { return (y << 8) | (z << 4) | x; }

  get(x, y, z) { return this.blocks.get(Section263.index(x, y, z)); }

  set(x, y, z, state, isAir = (v) => v === 0) {
    const i = Section263.index(x, y, z);
    const old = this.blocks.get(i);
    if (old === state) return old;
    this.blocks.set(i, state);
    if (isAir(old) && !isAir(state)) this.nonEmpty++;
    else if (!isAir(old) && isAir(state)) this.nonEmpty--;
    return old;
  }

  getBiome(x, y, z) {
    const i = ((y >> 2) << 4) | ((z >> 2) << 2) | (x >> 2);
    return this.biomes.get(i);
  }

  setBiome(x, y, z, id) {
    const i = ((y >> 2) << 4) | ((z >> 2) << 2) | (x >> 2);
    return this.biomes.set(i, id);
  }

  encode(w) {
    w.i16(this.nonEmpty | 0).i16(this.fluids | 0);
    this.blocks.encode(w);
    this.biomes.encode(w);
  }

  static decode(r, registrySize = BLOCK_STATE_COUNT, biomeSize = BIOME_COUNT) {
    const s = new Section263(registrySize, biomeSize);
    s.nonEmpty = r.i16();
    s.fluids = r.i16();
    s.blocks = PalettedContainer263.decode(r, BLOCKS_PER_SECTION, BLOCK_DIRECT_LIMIT, registrySize);
    s.biomes = PalettedContainer263.decode(r, BIOMES_PER_SECTION, BIOME_DIRECT_LIMIT, biomeSize);
    return s;
  }
}

// A full 26.3 chunk column (24 sections, y -64..319).
export class Chunk263 {
  constructor(x, z, opts = {}) {
    this.x = x;
    this.z = z;
    this.registrySize = opts.registrySize ?? BLOCK_STATE_COUNT;
    this.biomeSize = opts.biomeSize ?? BIOME_COUNT;
    this.hasSky = opts.hasSky !== false;
    // Every column starts with 24 empty (single-air) sections so a fresh and
    // a decoded column have the same shape; the objects are tiny until edited.
    this.sections = Array.from({ length: SECTION_COUNT }, () =>
      new Section263(this.registrySize, this.biomeSize));
    this.blockEntities = []; // parsed wire records, kept verbatim
    this.heightmaps = [];
    this.light = null;
    this._air = opts.airStates ?? null; // Set<number> when cave/void air matter
  }

  _isAir(state) { return this._air ? this._air.has(state) : state === 0; }

  _sectionIndex(y) { return (y - MIN_Y) >> 4; }

  getSection(sy) { return this.sections[sy] || null; }

  _ensureSection(sy) {
    let s = this.sections[sy];
    if (!s) s = this.sections[sy] = new Section263(this.registrySize, this.biomeSize);
    return s;
  }

  getState(x, y, z) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 0;
    const s = this.sections[(y - MIN_Y) >> 4];
    return s ? s.get(x & 15, y & 15, z & 15) : 0;
  }

  setState(x, y, z, state) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 0;
    const sy = (y - MIN_Y) >> 4;
    const s = this._ensureSection(sy);
    const old = s.set(x & 15, y & 15, z & 15, state, (v) => this._isAir(v));
    return old;
  }

  getBiome(x, y, z) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return 1;
    const s = this.sections[(y - MIN_Y) >> 4];
    return s ? s.getBiome(x & 15, y & 15, z & 15) : 1;
  }

  setBiome(x, y, z, id) {
    if (y < MIN_Y || y >= MIN_Y + WORLD_HEIGHT) return;
    const s = this._ensureSection((y - MIN_Y) >> 4);
    s.setBiome(x & 15, y & 15, z & 15, id);
  }

  static fromParsed(parsed, opts = {}) {
    const c = new Chunk263(opts.x | 0, opts.z | 0, opts);
    const n = parsed.sections.length;
    if (n !== SECTION_COUNT) throw new Error("Expected " + SECTION_COUNT + " sections, got " + n);
    for (let i = 0; i < n; i++) {
      c.sections[i] = Section263.fromParsed(parsed.sections[i], c.registrySize, c.biomeSize);
    }
    c.blockEntities = opts.blockEntities || [];
    c.heightmaps = opts.heightmaps || [];
    c.light = opts.light || null;
    return c;
  }

  static decodeColumn(bytes, opts = {}) {
    // Use the shared validated column parser (Rust decoder when ready, JS
    // fallback otherwise), then build the compact native section objects.
    const c = new Chunk263(opts.x | 0, opts.z | 0, opts);
    const parsed = parseChunkColumnValidated(bytes, SECTION_COUNT, {
      registrySize: c.registrySize, biomeSize: c.biomeSize,
    });
    for (let i = 0; i < SECTION_COUNT; i++) {
      c.sections[i] = Section263.fromParsed(parsed.sections[i], c.registrySize, c.biomeSize);
    }
    return c;
  }

  encodeColumn() {
    const w = new Writer(1024);
    for (let i = 0; i < SECTION_COUNT; i++) {
      const s = this.sections[i] || new Section263(this.registrySize, this.biomeSize);
      s.encode(w);
    }
    return w.build();
  }

  // Bridge for the current 1.8 renderer/local server. The new simulation
  // should consume Chunk263 directly; this exists so world loading can be
  // migrated one path at a time without a flag day.
  //   mapState: (globalStateId) -> (baseBlockId << 4 | meta)
  toLegacyChunk(mapState, hasSky = this.hasSky) {
    const out = new Chunk(this.x, this.z, hasSky);
    for (let s = 0; s < 24; s++) {
      const src = this.sections[s]; // native section s is world y s*16-64
      if (!src) continue;
      let any = false;
      const dst = new Section(hasSky);
      for (let y = 0; y < 16; y++) {
        for (let z = 0; z < 16; z++) {
          for (let x = 0; x < 16; x++) {
            const g = src.get(x, y, z);
            if (g !== 0) any = true;
            dst.blocks[(y << 8) | (z << 4) | x] = mapState(g);
          }
        }
      }
      if (any) {
        dst.recount();
        out.sections[s] = dst;
      }
    }
    // Biomes: the 1.8 column is 2D. Sample the native 4x4x4 container at y=0
    // for the centre of each 4x4 block cell.
    for (let z = 0; z < 16; z++) {
      for (let x = 0; x < 16; x++) {
        out.biomes[(z << 4) | x] = this.getBiome(x, 0, z);
      }
    }
    return out;
  }
}
