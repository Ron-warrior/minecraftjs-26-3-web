// Chunk storage. 26.3 chunks hold native global block states
// (`sections263`, 24 slots) and native biome ids (`biomes263`, 24*64, plus the
// 16x16 surface map in `biomes`). Legacy 1.8 chunks keep their cell sections.
import { parseChunkColumnValidated } from '../protocol/chunk-modern.js';
import { blockState263FromCell } from './ids263.js';
import { biomeInfo } from './biomes.js';
import { getBiome263ByName } from './biomes263.js';

const BIOME18_ALIAS = {
  mountains: 'windswept_hills', extreme_hills: 'windswept_hills', mountain_edge: 'windswept_hills',
  snowy_tundra: 'snowy_plains', snowy_mountains: 'snowy_slopes', mushroom_field_shore: 'mushroom_fields',
  desert_hills: 'desert', wooded_hills: 'forest', taiga_hills: 'taiga', jungle_hills: 'jungle',
  jungle_edge: 'sparse_jungle', stone_shore: 'stony_shore', birch_forest_hills: 'birch_forest',
  snowy_taiga_hills: 'snowy_taiga', giant_tree_taiga: 'old_growth_pine_taiga',
  giant_tree_taiga_hills: 'old_growth_pine_taiga', wooded_mountains: 'windswept_forest',
  wooded_badlands_plateau: 'wooded_badlands', badlands_plateau: 'badlands',
};
export function biomeId18To263(id) {
  const b = biomeInfo(id | 0);
  const name = b && b.name;
  if (!name) return 41;
  const direct = getBiome263ByName(name);
  if (direct) return direct.id;
  const alias = BIOME18_ALIAS[name];
  if (alias) { const a = getBiome263ByName(alias); if (a) return a.id; }
  return 41;
}

let _cellByState = null;
export function legacyCellFromState263(state) {
  const st = state | 0;
  if (!st) return 0;
  if (!_cellByState) {
    _cellByState = new Map();
    for (let id = 0; id < 343; id++) for (let m = 0; m < 16; m++) {
      const cell = (id << 4) | m;
      let s = 0;
      try { s = blockState263FromCell(cell) | 0; } catch { continue; }
      if (!s && cell) continue;
      if (!_cellByState.has(s)) _cellByState.set(s, cell);
    }
  }
  const v = _cellByState.get(st);
  if (v !== undefined) return v;
  return 1 << 4; // unknown 26.3-only block: legacy stone stand-in
}

export function expandSurfaceTo263(surface, id = 41) {
  const out = new Uint8Array(24 * 64);
  for (let s = 0; s < 24; s++) for (let z = 0; z < 4; z++) for (let x = 0; x < 4; x++) {
    const raw = surface && surface.length >= 256 ? (surface[((z * 4) << 4) | (x * 4)] | 0) : null;
    const v = raw === null ? id : biomeId18To263(raw);
    for (let qy = 0; qy < 4; qy++) out[s * 64 + ((qy << 4) | (z << 2) | x)] = v;
  }
  return out;
}

export const MIN_Y = -64;
export const MAX_Y = 319;
export const WORLD_HEIGHT = 384;
export const SECTION_COUNT = 24;

export class Section {
  constructor(hasSky) {
    this.blocks = new Uint16Array(4096);
    this.blockLight = new Uint8Array(2048);
    this.skyLight = new Uint8Array(2048);
    if (hasSky) this.skyLight.fill(0xff);
    this.nonAir = 0;
  }

  static index(x, y, z) { return (y << 8) | (z << 4) | x; }

  get(x, y, z) { return this.blocks[(y << 8) | (z << 4) | x]; }

  set(x, y, z, state) {
    const i = (y << 8) | (z << 4) | x;
    const old = this.blocks[i];
    if ((old >> 4) === 0 && (state >> 4) !== 0) this.nonAir++;
    else if ((old >> 4) !== 0 && (state >> 4) === 0) this.nonAir--;
    this.blocks[i] = state;
  }

  getSky(i) { return (this.skyLight[i >> 1] >> ((i & 1) << 2)) & 15; }
  getBlockLight(i) { return (this.blockLight[i >> 1] >> ((i & 1) << 2)) & 15; }

  setSky(i, v) {
    const j = i >> 1;
    if (i & 1) this.skyLight[j] = (this.skyLight[j] & 0x0f) | (v << 4);
    else this.skyLight[j] = (this.skyLight[j] & 0xf0) | v;
  }

  setBlockLight(i, v) {
    const j = i >> 1;
    if (i & 1) this.blockLight[j] = (this.blockLight[j] & 0x0f) | (v << 4);
    else this.blockLight[j] = (this.blockLight[j] & 0xf0) | v;
  }

  recount() {
    let n = 0;
    for (let i = 0; i < 4096; i++) if (this.blocks[i] >> 4) n++;
    this.nonAir = n;
  }
}

export class Chunk {
  constructor(x, z, hasSky) {
    this.x = x;
    this.z = z;
    this.hasSky = hasSky;
    this.sections = new Array(SECTION_COUNT).fill(null);
    // Native 26.3 state ids (global 0..35722), same 24-section layout. The
    // single real store for 26.3 packets/chunks; legacy 1.8 chunks use sections.
    this.sections263 = null;
    this.biomes263 = null;
    this.minY = MIN_Y;
    this.height = WORLD_HEIGHT;
    this.stateFormat = 'legacy';
    this.biomes = new Uint8Array(256);
    // Native 26.3 biome ids (0..66) per column, sent alongside the legacy 1.8
    // biome map. null for legacy chunks/saves so callers fall back to biomes.
    this.biomes263 = null;
    this.heightMap = new Uint16Array(256); // y of highest light-blocking block + 1
    this.tileEntities = new Map(); // "x,y,z" -> nbt (simplified)
  }

  _si(y) { return (y - MIN_Y) >> 4; }
  _ly(y) { return (y - MIN_Y) & 15; }

  getState263(x, y, z) {
    if (y < this.minY || y >= this.minY + this.height) return 0;
    const sec = this.sections263 && this.sections263[this._si(y)];
    if (!sec) return 0;
    const i = (this._ly(y) << 8) | ((z & 15) << 4) | (x & 15);
    return sec.blocks && typeof sec.blocks.get === 'function' ? sec.blocks.get(i) | 0 : (sec[i] | 0);
  }

  getState(x, y, z) {
    if (y < MIN_Y || y > MAX_Y) return 0;
    if (this.sections263) return legacyCellFromState263(this.getState263(x, y, z));
    const s = this.sections && this.sections[this._si(y)];
    return s ? s.blocks[(this._ly(y) << 8) | (z << 4) | x] : 0;
  }

  setState(x, y, z, state) {
    if (y < MIN_Y || y > MAX_Y) return;
    const si = this._si(y);
    if (this.sections263) {
      let ns = this.sections263[si];
      if (!ns) {
        if ((state >> 4) === 0) return;
        ns = this.sections263[si] = new Uint16Array(4096);
      }
      ns[(this._ly(y) << 8) | ((z & 15) << 4) | (x & 15)] = blockState263FromCell(state) | 0;
      return;
    }
    let s = this.sections[si];
    if (!s) {
      if ((state >> 4) === 0) return;
      s = this.sections[si] = new Section(this.hasSky);
    }
    s.set(x, this._ly(y), z, state);
  }

  // Exact 26.3 state write (keeps states that do not round-trip through a
  // legacy cell, e.g. most door facings and hinges).
  setState263(x, y, z, state) {
    if (y < MIN_Y || y > MAX_Y) return;
    const si = this._si(y);
    if (!this.sections263) this.sections263 = new Array(SECTION_COUNT).fill(null);
    let ns = this.sections263[si];
    if (!ns) {
      if (!state) return;
      ns = this.sections263[si] = new Uint16Array(4096);
    }
    const idx = (this._ly(y) << 8) | ((z & 15) << 4) | (x & 15);
    if (ns.blocks && typeof ns.blocks.set === 'function') ns.blocks.set(idx, state | 0);
    else ns[idx] = state | 0;
  }

  // Section view used by the live game: native chunks return a small adapter
  // with the same nonAir/get surface, never a legacy cell array.
  getSection(sy) {
    if (this.sections263) {
      const sec = this.sections263[sy];
      if (!sec) return null;
      let n = 0;
      for (let i = 0; i < 4096; i++) if (sec[i]) n++;
      return {
        nonAir: n, hasSky: this.hasSky,
        get: (x, y, z) => sec[(y << 8) | (z << 4) | x] | 0,
      };
    }
    return this.sections ? this.sections[sy] || null : null;
  }

  getSkyLight(x, y, z) { return this._light(x, y, z, true); }
  getBlockLight(x, y, z) { return this._light(x, y, z, false); }
  _light(x, y, z, sky) {
    if (y < MIN_Y) return 0;
    if (y > MAX_Y) return sky && this.hasSky ? 15 : 0;
    if (this.sections263) {
      const key = sky ? '_sky263' : '_blk263';
      const arrs = this[key];
      const si = this._si(y);
      const arr = arrs && arrs[si];
      if (!arr) return sky && this.hasSky ? 15 : 0;
      const i = (this._ly(y) << 8) | ((z & 15) << 4) | (x & 15), j = i >> 1;
      return (arr[j] >> ((i & 1) << 2)) & 15;
    }
    const s = this.sections && this.sections[this._si(y)];
    if (!s) return sky && this.hasSky ? 15 : 0;
    return sky ? s.getSky((this._ly(y) << 8) | (z << 4) | x) : s.getBlockLight((this._ly(y) << 8) | (z << 4) | x);
  }

  _setLight263(x, y, z, v, sky) {
    if (y < MIN_Y || y > MAX_Y) return;
    const key = sky ? '_sky263' : '_blk263';
    const arrs = this[key] || (this[key] = new Array(SECTION_COUNT).fill(null));
    const si = this._si(y);
    const arr = arrs[si] || (arrs[si] = new Uint8Array(2048));
    const i = (this._ly(y) << 8) | ((z & 15) << 4) | (x & 15), j = i >> 1;
    if (i & 1) arr[j] = (arr[j] & 0x0f) | ((v & 15) << 4); else arr[j] = (arr[j] & 0xf0) | (v & 15);
  }


  setSkyLight(x, y, z, v) {
    if (y < MIN_Y || y > MAX_Y) return;
    if (this.sections263) { this._setLight263(x, y, z, v, true); return; }
    const si = this._si(y);
    let s = this.sections[si];
    if (!s) s = this.sections[si] = new Section(this.hasSky);
    s.setSky((this._ly(y) << 8) | (z << 4) | x, v);
  }

  setBlockLightAt(x, y, z, v) {
    if (y < MIN_Y || y > MAX_Y) return;
    if (this.sections263) { this._setLight263(x, y, z, v, false); return; }
    const si = this._si(y);
    let s = this.sections[si];
    if (!s) s = this.sections[si] = new Section(this.hasSky);
    s.setBlockLight((this._ly(y) << 8) | (z << 4) | x, v);
  }

  // Parse the chunk data format. Returns the number of bytes consumed.
  load(data, offset, bitMap, groundUp, skyLight) {
    const view = data;
    let o = offset;
    const present = [];
    for (let s = 0; s < SECTION_COUNT; s++) {
      if (bitMap & (1 << s)) {
        let sec = this.sections[s];
        if (!sec) sec = this.sections[s] = new Section(this.hasSky);
        const b = sec.blocks;
        for (let i = 0; i < 4096; i++) {
          b[i] = view[o] | (view[o + 1] << 8);
          o += 2;
        }
        sec.recount();
        present.push(sec);
      } else if (groundUp) {
        this.sections[s] = null;
      }
    }
    for (const sec of present) {
      sec.blockLight.set(view.subarray(o, o + 2048));
      o += 2048;
    }
    if (skyLight) {
      for (const sec of present) {
        sec.skyLight.set(view.subarray(o, o + 2048));
        o += 2048;
      }
    }
    if (groundUp) {
      this.biomes.set(view.subarray(o, o + 256));
      o += 256;
    }
    // Drop sections that are entirely air (keeps light though if sky)
    return o - offset;
  }

  // Standard 26.3 map_chunk chunkData: sectionCount sections starting at minY,
  // each with i16 nonEmpty/i16 fluids + block container + biome container.
  // Replaces the legacy store: a 26.3 chunk keeps only native sections.
  load263(data, opts = {}) {
    const sectionCount = opts.sectionCount || ((opts.height || 384) >> 4);
    const minY = Number.isFinite(opts.minY) ? opts.minY : -64;
    const height = Number.isFinite(opts.height) ? opts.height : sectionCount * 16;
    const parsed = parseChunkColumnValidated(data, sectionCount, { registrySize: 35723, biomeSize: 67 });
    const secs = new Array(SECTION_COUNT).fill(null);
    const defBiome = opts.dim === -1 ? 35 : opts.dim === 1 ? 58 : 41;
    const b263 = new Uint8Array(1536); b263.fill(defBiome);
    for (let k = 0; k < parsed.sections.length; k++) {
      const ps = parsed.sections[k];
      const si = ((minY + k * 16 + 64) >> 4);
      if (si < 0 || si >= SECTION_COUNT) continue;
      const blk = ps.blocks;
      let any = false;
      const arr = new Uint16Array(4096);
      if (blk.kind === 'single') {
        if (blk.value) { arr.fill(blk.value); any = true; }
      } else {
        const src = blk.indices;
        if (src) for (let i = 0; i < 4096; i++) { const v = src[i] | 0; arr[i] = v; if (v) any = true; }
      }
      if (any) secs[si] = arr;
      const bio = ps.biomes;
      if (bio.kind === 'single') {
        b263.fill(bio.value | 0, si * 64, si * 64 + 64);
      } else if (bio.indices) {
        for (let i = 0; i < 64; i++) b263[si * 64 + i] = bio.indices[i] | 0;
      }
    }
    this.sections263 = secs;
    this.biomesGrid263 = b263;
    this.minY = minY; this.height = height; this._sectionCount = sectionCount;
    this.sections = null;
    this.stateFormat = 'mc263';
    // Surface column map from the full native grid.
    const sampleY = opts.dim === -1 ? 32 : (opts.dim === 1 ? 0 : 63);
    const yy = Math.max(minY, Math.min(minY + height - 16, sampleY));
    const ssi = Math.max(0, Math.min(23, (yy + 64) >> 4));
    const qy = ((yy + 64) & 15) >> 2;
    const surf = new Uint8Array(256);
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      surf[(z << 4) | x] = b263[ssi * 64 + ((qy << 4) | ((z >> 2) << 2) | (x >> 2))] | 0;
    }
    this.biomes = surf;
    this.biomes263 = surf;
    if (opts.biomes263 && opts.biomes263.length === 256) this.biomes263 = Uint8Array.from(opts.biomes263);
    if (opts.biomes263 && opts.biomes263.length === 1536) this.biomesGrid263 = Uint8Array.from(opts.biomes263);
    return parsed.consumed;
  }

  // Load the native 26.3 biome columns (256 ids, 0..66). Accepts a typed
  // array or plain array; keeps the previous value when absent.
  loadBiomes263(biomes) {
    if (!biomes || biomes.length !== 256) return false;
    this.biomes263 = (biomes instanceof Uint8Array) ? new Uint8Array(biomes) : Uint8Array.from(biomes);
    return true;
  }

  loadNative(nativeData, nativeBitMap) {
    if (!nativeData || !nativeBitMap) { this.sections263 = null; this.stateFormat = 'legacy'; return false; }
    const secs = new Array(SECTION_COUNT).fill(null);
    let o = 0, any = false;
    const view = nativeData;
    for (let s = 0; s < SECTION_COUNT; s++) {
      if (!(nativeBitMap & (1 << s))) continue;
      const arr = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) { arr[i] = view[o] | (view[o + 1] << 8); o += 2; }
      secs[s] = arr; any = true;
    }
    if (!any) { this.sections263 = null; this.stateFormat = 'legacy'; return false; }
    for (let s = 0; s < SECTION_COUNT; s++) {
      if (this.sections && this.sections[s] && !secs[s]) { this.sections263 = null; this.stateFormat = 'legacy'; return false; }
    }
    this.sections263 = secs;
    this.biomesGrid263 = expandSurfaceTo263(this.biomes);
    this.minY = MIN_Y; this.height = WORLD_HEIGHT;
    this.stateFormat = 'mc263';
    const surf = new Uint8Array(256);
    for (let i = 0; i < 256; i++) surf[i] = this.biomesGrid263[8 * 64 + ((((i >> 4) & 15) >> 2) << 2) | ((i & 15) >> 2)] | 0;
    this.biomes263 = surf;
    return true;
  }

  static sizeOf(bitMap, groundUp, skyLight) {
    // (legacy 1.8 chunkData size only)
    let n = 0;
    for (let s = 0; s < SECTION_COUNT; s++) if (bitMap & (1 << s)) n++;
    return n * (8192 + 2048 + (skyLight ? 2048 : 0)) + (groundUp ? 256 : 0);
  }
}