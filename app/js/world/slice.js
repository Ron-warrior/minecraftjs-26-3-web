// World slices (like Sodium's WorldSlice): a self-contained copy of the blocks, light and biomes around
// one 16^3 section with a 2 block margin, so mesh workers need no copy of the world and can run in parallel.
// Sections are indexed 0..23 for world y -64..319 (sy * 16 - 64).
import { isAir263 } from './blocks263.js';

export const SLICE = 20;          // edge length: section + 2 blocks each side
export const SLICE_MARGIN = 2;
export const MIN_Y = -64;
export const SECTION_COUNT = 24;
const SLICE_AREA = SLICE * SLICE;
const SLICE_VOLUME = SLICE_AREA * SLICE;

// A chunk may hold native 26.3 sections (global state ids) next to the legacy
// 1.8 cells. Prefer the native copy when it exists so the 26.3 mesher sees the
// real palette.
function nativeSectionsOf(c) {
  if (!c) return null;
  if (Array.isArray(c.sections263)) return c.sections263;
  if (Array.isArray(c.secs263)) return c.secs263;
  return null;
}

function nativeStateAt(sec, bx, ly, bz) {
  if (!sec) return 0;
  const i = (ly << 8) | (bz << 4) | bx;
  // Section263: get(x,y,z); raw typed-array section: index directly.
  if (sec.blocks && typeof sec.blocks.get === 'function') return sec.blocks.get(i);
  if (typeof sec.get === 'function') return sec.get(bx, ly, bz);
  if (sec.blocks && typeof sec.blocks.length === 'number') return sec.blocks[i] || 0;
  return sec[i] || 0;
}

function nativeLightAt(sec, i) {
  if (!sec || !sec.skyLight || !sec.blockLight) return -1;
  const sh = (i & 1) << 2, j = i >> 1;
  return (((sec.skyLight[j] >> sh) & 15) << 4) | ((sec.blockLight[j] >> sh) & 15);
}

// Copy the neighbourhood of section (cx, sy, cz). tileProps: Map 'x,y,z' -> props (flower pots etc.)
export function buildSlice(world, cx, sy, cz, tileProps) {
  const states = new Uint16Array(SLICE_VOLUME);
  const light = new Uint8Array(SLICE_VOLUME); // sky << 4 | block
  const biomes = new Uint8Array(SLICE_AREA);
  const ox = cx * 16 - SLICE_MARGIN, oy = sy * 16 + MIN_Y - SLICE_MARGIN, oz = cz * 16 - SLICE_MARGIN;
  const chunks = [];
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) chunks.push(world.getChunk(cx + dx, cz + dz) || null);
  const center = chunks[4];
  const hasSky = center ? center.hasSky : true;
  const centerNative = !!nativeSectionsOf(center) || !!(center && center.stateFormat === 'mc263');
  // Never mix palettes in one slice: every loaded column in the 3x3 must have
  // its native 26.3 copy, or the whole slice uses legacy 1.8 cells.
  const native = centerNative && chunks.every((c) => !c || !!nativeSectionsOf(c));
  // x segments of a slice row: [local start, length, chunk dx, block offset in that chunk]
  const segs = [[0, 2, -1, 14], [2, 16, 0, 0], [18, 2, 1, 0]];
  for (let ly = 0; ly < SLICE; ly++) {
    const y = oy + ly;
    for (let lz = 0; lz < SLICE; lz++) {
      const z = oz + lz;
      const czOff = Math.floor(z / 16) - cz; // -1, 0, 1
      const bz = z & 15;
      const row = ly * SLICE_AREA + lz * SLICE;
      for (const [lx0, len, dx, bx0] of segs) {
        const c = chunks[(czOff + 1) * 3 + dx + 1];
        const o = row + lx0;
        if (!c) { light.fill(0xf0, o, o + len); continue; }
        if (y < MIN_Y) continue; // below the world: void, air, no light
        if (y >= MIN_Y + SECTION_COUNT * 16) { light.fill(c.hasSky ? 0xf0 : 0, o, o + len); continue; }
        const si = (y - MIN_Y) >> 4;
        const nsecs = native ? nativeSectionsOf(c) : null;
        const s = nsecs ? nsecs[si] : c.sections[si];
        if (!s) { if (c.hasSky) light.fill(0xf0, o, o + len); continue; }
        const lsec = c.sections ? c.sections[si] : null;
        const base = (((y - MIN_Y) & 15) << 8) | (bz << 4);
        for (let k = 0; k < len; k++) {
          const i = base | (bx0 + k);
          if (nsecs) {
            states[o + k] = nativeStateAt(s, bx0 + k, (y - MIN_Y) & 15, bz);
            let l = nativeLightAt(s, i);
            if (l < 0 && lsec && lsec.skyLight) {
              // Native sections carry no light array; reuse the legacy light
              // computed for the same column (same geometry, light mapped).
              const sh = (i & 1) << 2, j = i >> 1;
              l = (((lsec.skyLight[j] >> sh) & 15) << 4) | ((lsec.blockLight[j] >> sh) & 15);
            }
            if (l < 0) l = c.hasSky ? 0xf0 : 0;
            light[o + k] = l;
          } else {
            states[o + k] = s.blocks[i];
            const sh = (i & 1) << 2, j = i >> 1;
            light[o + k] = (((s.skyLight[j] >> sh) & 15) << 4) | ((s.blockLight[j] >> sh) & 15);
          }
        }
      }
    }
  }
  // Native 26.3 biomes are copied only when the centre chunk and every
  // loaded neighbour carry them. Unloaded edge columns fall back to the
  // centre chunk's clamped column (never biome id 0 / badlands).
  const centre263 = !!(center && center.biomes263 && center.biomes263.length === 256);
  const have263 = centre263 && chunks.every((c) => !c || !!(c.biomes263 && c.biomes263.length === 256));
  const biomes263 = have263 ? new Uint8Array(SLICE_AREA) : null;
  const fallbackBiome263 = have263 ? center.biomes263[(((cz & 15) & 15) << 4) | ((cx & 15) & 15)] : 0;
  for (let lz = 0; lz < SLICE; lz++) {
    const z = oz + lz, czOff = Math.floor(z / 16) - cz;
    for (let lx = 0; lx < SLICE; lx++) {
      const x = ox + lx, cxOff = Math.floor(x / 16) - cx;
      const c = chunks[(czOff + 1) * 3 + cxOff + 1];
      const idx = ((z & 15) << 4) | (x & 15);
      const nativeCol = (cc) => {
        if (!cc || !cc.biomes263) return null;
        if (cc.biomes263.length === 256) return cc.biomes263[idx];
        if (cc.biomes263.length === 1536) {
          if (cc.biomes && cc.biomes.length >= 256 && cc.stateFormat === 'mc263') return cc.biomes[idx];
          const qy = 2;
          return cc.biomes263[sy * 64 + ((qy << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2))];
        }
        return null;
      };
      const nb = c ? nativeCol(c) : null;
      biomes[lz * SLICE + lx] = c ? (c.sections263 ? nb : c.biomes[idx]) : 1;
      if (biomes263) {
        if (nb !== null && nb !== undefined) biomes263[lz * SLICE + lx] = nb;
        else if (!c) {
          const bz = z < cz * 16 ? 0 : z > cz * 16 + 15 ? 15 : (z & 15);
          const bx = x < cx * 16 ? 0 : x > cx * 16 + 15 ? 15 : (x & 15);
          const cidx = (bz << 4) | bx;
          let cb = nativeCol(center);
          if (cb === null || cb === undefined) cb = center && center.biomes ? center.biomes[cidx] : fallbackBiome263;
          biomes263[lz * SLICE + lx] = cb ?? fallbackBiome263;
        }
      }
    }
  }
  let props = null;
  if (tileProps && tileProps.size) {
    for (const [k, v] of tileProps) {
      const [x, y, z] = k.split(',').map(Number);
      if ((x >> 4) === cx && ((y + 64) >> 4) === sy && (z >> 4) === cz) (props ||= []).push([x, y, z, v]);
    }
  }
  const sl = { x: cx, y: sy, z: cz, ox, oy, oz, hasSky, states, light, biomes, props };
  if (biomes263) sl.biomes263 = biomes263;
  if (native) sl.stateFormat = 'mc263';
  return sl;
}

// World-like accessors over a slice (used by the mesher). Coordinates are world coordinates.
export class SliceWorld {
  constructor(sl) {
    this.sl = sl;
    this.ox = sl.ox; this.oy = sl.oy; this.oz = sl.oz;
    this.states = sl.states; this.light = sl.light; this.biomes = sl.biomes;
    this.biomes263 = sl.biomes263 || null;
    this.hasBiomes263 = !!this.biomes263;
    this.stateFormat = sl.stateFormat || 'legacy';
    this.tileProps = new Map();
    if (sl.props) for (const [x, y, z, v] of sl.props) this.tileProps.set(x + ',' + y + ',' + z, v);
    this.getStateFn = (x, y, z) => this.getState(x, y, z);
  }

  getState(x, y, z) {
    const lx = x - this.ox, ly = y - this.oy, lz = z - this.oz;
    if (lx < 0 || ly < 0 || lz < 0 || lx >= SLICE || ly >= SLICE || lz >= SLICE) return 0;
    return this.states[ly * SLICE_AREA + lz * SLICE + lx];
  }

  // sky << 4 | block
  getLight(x, y, z) {
    let lx = x - this.ox, ly = y - this.oy, lz = z - this.oz;
    // outside the slice: clamp to the nearest copied block (only reached by rare neighbour lookups)
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (ly < 0) ly = 0; else if (ly >= SLICE) ly = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.light[ly * SLICE_AREA + lz * SLICE + lx];
  }

  // 1.8 mesher compatibility: light as sky << 4 | block. 26.3 code calls
  // getLight too, so both meshers use the same accessor name.
  getBiome(x, z) {
    let lx = x - this.ox, lz = z - this.oz;
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.biomes[lz * SLICE + lx];
  }

  // Native 26.3 biome id (0..66) for the column, or -1 when the slice carries
  // no native biome data (legacy world): callers then use getBiome.
  getBiome263(x, z) {
    if (!this.biomes263) return -1;
    let lx = x - this.ox, lz = z - this.oz;
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.biomes263[lz * SLICE + lx];
  }

  // Raw states of the section itself (16^3, vanilla index order y, z, x)
  getSectionBlocks() {
    const out = new Uint16Array(4096);
    let empty = true;
    const native = this.stateFormat === 'mc263';
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) {
      const src = (y + SLICE_MARGIN) * SLICE_AREA + (z + SLICE_MARGIN) * SLICE + SLICE_MARGIN;
      const dst = (y << 8) | (z << 4);
      for (let x = 0; x < 16; x++) {
        const v = this.states[src + x];
        out[dst | x] = v;
        if (native ? !isAir263(v) : (v >> 4) !== 0) empty = false;
      }
    }
    return empty ? null : out;
  }
}
