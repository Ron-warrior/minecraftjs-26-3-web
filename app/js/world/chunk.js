// Chunk storage: 24 sections of 16^3 block states (id << 4 | meta), covering
// world y -64..319 (height 384), nibble arrays for block light and sky light,
// and a 16x16 biome array.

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
    // Native 26.3 state ids (global 0..35722), same 24-section layout. Optional:
    // absent for legacy 1.8 saves and cleared on local block edits.
    this.sections263 = null;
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

  getState(x, y, z) {
    if (y < MIN_Y || y > MAX_Y) return 0;
    const s = this.sections[this._si(y)];
    return s ? s.blocks[(this._ly(y) << 8) | (z << 4) | x] : 0;
  }

  setState(x, y, z, state) {
    if (y < MIN_Y || y > MAX_Y) return;
    const si = this._si(y);
    let s = this.sections[si];
    if (!s) {
      if ((state >> 4) === 0) return;
      s = this.sections[si] = new Section(this.hasSky);
    }
    s.set(x, this._ly(y), z, state);
  }

  getSkyLight(x, y, z) {
    if (y < MIN_Y) return 0;
    if (y > MAX_Y) return this.hasSky ? 15 : 0;
    const s = this.sections[this._si(y)];
    if (!s) return this.hasSky ? 15 : 0;
    return s.getSky((this._ly(y) << 8) | (z << 4) | x);
  }

  getBlockLight(x, y, z) {
    if (y < MIN_Y || y > MAX_Y) return 0;
    const s = this.sections[this._si(y)];
    if (!s) return 0;
    return s.getBlockLight((this._ly(y) << 8) | (z << 4) | x);
  }

  setSkyLight(x, y, z, v) {
    if (y < MIN_Y || y > MAX_Y) return;
    const si = this._si(y);
    let s = this.sections[si];
    if (!s) s = this.sections[si] = new Section(this.hasSky);
    s.setSky((this._ly(y) << 8) | (z << 4) | x, v);
  }

  setBlockLightAt(x, y, z, v) {
    if (y < MIN_Y || y > MAX_Y) return;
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

  // Load the native 26.3 state sections that rode along with the legacy
  // packet. Returns true when the native copy is complete enough to mesh with;
  // otherwise falls back to legacy cells for the whole column.
  // Store the native 26.3 biome columns (256 ids, 0..66). Accepts a typed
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
    // Every legacy section must have a native counterpart; mixing palettes in
    // one mesh column would read legacy ids as 26.3 states.
    for (let s = 0; s < SECTION_COUNT; s++) {
      if (this.sections[s] && !secs[s]) { this.sections263 = null; this.stateFormat = 'legacy'; return false; }
    }
    this.sections263 = secs;
    this.stateFormat = 'mc263';
    return true;
  }

  static sizeOf(bitMap, groundUp, skyLight) {
    let n = 0;
    for (let s = 0; s < SECTION_COUNT; s++) if (bitMap & (1 << s)) n++;
    return n * (8192 + 2048 + (skyLight ? 2048 : 0)) + (groundUp ? 256 : 0);
  }
}