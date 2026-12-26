// mesher263.js — native 26.3 section mesher.
//
// Separate from render/mesher.js (the 1.8 `id << 4 | meta` mesher) so both
// paths can be measured side by side. Input is native 26.3 global states
// (0..35722) from Chunk263/World263; resolution needs no neighbour lookup
// because 26.3 states carry every property.
//
// Differences from the 1.8 mesher that matter:
//   * models resolve through blockstates263 + the real 26.3 blockstate/model
//     assets (the ModelStore already loads them);
//   * face culling uses the per-state occlusion shape (a slab bottom only
//     culls the face below it, a chest only culls where its box touches);
//   * quads are routed to the three 26.3 chunk layers — SOLID, CUTOUT,
//     TRANSLUCENT — by the sprite's contents, not a per-block flag;
//   * tint comes from 26.3 biome effects and colormaps;
//   * AO strength is the per-state shade value (stone 0.2, glass 1.0).
//
// Vertex layout is unchanged (10 floats / 20 bytes, gfx FORMAT.terrain), so
// the existing renderer can draw the native buffers once the live column
// type is switched.

import { VBuf, FACE_SHADE, AO_AXES, positionRandom } from './mesher.js';
import { decode } from '../protocol/mc-states.js';
import { resolveState263 } from '../world/blockstates263.js';
import { blockForState, isAir263 } from '../world/blocks263.js';
import {
  emission263, shade263, renderShape263, solidRender263,
  faceMask263, faceMaskTable263, shouldRenderFace263, renderStateCount263,
} from '../world/render263.js';
import { modelOffset263 } from '../world/shapes263.js';
import { MIN_Y, SECTION_COUNT } from '../world/chunk263.js';
import { SLICE, SLICE_MARGIN } from '../world/slice.js';
import { grassColor263, foliageColor263, dryFoliageColor263, waterColor263 } from './tint263.js';

const SLICE_AREA = SLICE * SLICE;
const SLICE_VOLUME = SLICE_AREA * SLICE;
const DIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const ZERO_OFFSET = Object.freeze([0, 0, 0]);

// Far thin geometry skipped only in LOD passes (full geometry returns on approach).
export const LOD_SKIP = new Set([
  'short_grass', 'tall_grass', 'fern', 'large_fern', 'dandelion', 'poppy', 'blue_orchid',
  'allium', 'azure_bluet', 'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip',
  'oxeye_daisy', 'cornflower', 'lily_of_the_valley', 'torchflower', 'wither_rose',
  'dead_bush', 'brown_mushroom', 'red_mushroom', 'lily_pad', 'cobweb',
  'rail', 'powered_rail', 'detector_rail', 'activator_rail',
  'redstone_wire', 'lever', 'stone_button', 'oak_button',
  'stone_pressure_plate', 'oak_pressure_plate', 'light_weighted_pressure_plate',
  'heavy_weighted_pressure_plate', 'tripwire_hook', 'tripwire', 'redstone_torch',
]);

// 26.3 grass-tinted blocks (BlockColors.register for grass). Leaves are handled
// by species because spruce/birch use fixed colours.
export const GRASS_TINT = new Set([
  'grass_block', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'sugar_cane',
  'potted_fern', 'potted_short_grass',
]);
export const DRY_GRASS_TINT = new Set(['short_dry_grass', 'tall_dry_grass']);

const ALL_VISIBLE = new Uint8Array([63, 63, 63, 63, 63, 63]);
const visStack = new Int32Array(4096);
const visSeen = new Uint8Array(4096);

// Port of vanilla VisGraph using 26.3 occlusion: a state is opaque to vision
// when its occlusion shape covers all six faces.
export function computeVisibility263(blocksArr, fancy = true) {
  visSeen.fill(0);
  const mask = faceMaskTable263();
  let opaqueCount = 0;
  for (let i = 0; i < 4096; i++) {
    const st = blocksArr[i];
    const leaf = !!blockForState(st)?.name.endsWith('_leaves');
    if ((!fancy && leaf) || (mask[st] === 63 && !(fancy && leaf))) { visSeen[i] = 1; opaqueCount++; }
  }
  if (opaqueCount < 256) return ALL_VISIBLE.slice();
  const vis = new Uint8Array(6);
  if (opaqueCount === 4096) return vis;
  for (let i = 0; i < 4096; i++) {
    if (visSeen[i]) continue;
    const x = i & 15, z = (i >> 4) & 15, y = i >> 8;
    if (x !== 0 && x !== 15 && y !== 0 && y !== 15 && z !== 0 && z !== 15) continue;
    let faces = 0, sp = 0;
    visStack[sp++] = i; visSeen[i] = 1;
    while (sp > 0) {
      const j = visStack[--sp];
      const jx = j & 15, jz = (j >> 4) & 15, jy = j >> 8;
      if (jy === 0) faces |= 1; else if (!visSeen[j - 256]) { visSeen[j - 256] = 1; visStack[sp++] = j - 256; }
      if (jy === 15) faces |= 2; else if (!visSeen[j + 256]) { visSeen[j + 256] = 1; visStack[sp++] = j + 256; }
      if (jz === 0) faces |= 4; else if (!visSeen[j - 16]) { visSeen[j - 16] = 1; visStack[sp++] = j - 16; }
      if (jz === 15) faces |= 8; else if (!visSeen[j + 16]) { visSeen[j + 16] = 1; visStack[sp++] = j + 16; }
      if (jx === 0) faces |= 16; else if (!visSeen[j - 1]) { visSeen[j - 1] = 1; visStack[sp++] = j - 1; }
      if (jx === 15) faces |= 32; else if (!visSeen[j + 1]) { visSeen[j + 1] = 1; visStack[sp++] = j + 1; }
    }
    for (let a = 0; a < 6; a++) if (faces & (1 << a)) vis[a] |= faces;
  }
  return vis;
}

// Copy a 20^3 neighbourhood of a native column section (2 blocks of margin).
// Light is full sky unless the world supplies it; captured 26.3 chunks carry
// no light array yet, and the mesher's geometry does not depend on light.
export function buildSlice263(world, cx, sy, cz, opts = {}) {
  const states = new Uint16Array(SLICE_VOLUME);
  const light = new Uint8Array(SLICE_VOLUME).fill(0xf0);
  const biomes = new Uint8Array(SLICE_AREA);
  const ox = cx * 16 - SLICE_MARGIN;
  const oy = sy * 16 + MIN_Y - SLICE_MARGIN;
  const oz = cz * 16 - SLICE_MARGIN;
  for (let lz = 0; lz < SLICE; lz++) {
    const z = oz + lz, ccz = Math.floor(z / 16), bz = z & 15;
    for (let lx = 0; lx < SLICE; lx++) {
      const x = ox + lx, ccx = Math.floor(x / 16), bx = x & 15;
      const c = world.getChunk ? world.getChunk(ccx, ccz) : null;
      const col = lz * SLICE + lx;
      if (!c) continue;
      for (let ly = 0; ly < SLICE; ly++) {
        const y = oy + ly;
        const si = (y - MIN_Y) >> 4;
        if (si < 0 || si >= SECTION_COUNT) continue;
        const sec = (c.sections263 && c.sections263[si]) || (c.sections && c.sections[si]);
        if (!sec) continue;
        const lly = (y - MIN_Y) & 15;
        const st = sec.blocks && typeof sec.blocks.get === "function" ? sec.blocks.get((lly << 8) | (bz << 4) | bx)
          : (typeof sec.get === "function" ? sec.get(bx, lly, bz) : sec[((lly << 8) | (bz << 4) | bx)]);
        states[ly * SLICE_AREA + lz * SLICE + lx] = st | 0;
      }
      // Native biomes are 4x4x4; sample the section's middle for the column.
      // Client chunks carry the 16x16 native biome column array (biomes263);
      // 26.3 Chunk263 sections expose getBiome(worldX, worldY, worldZ).
      if (c.biomes263 && c.biomes263.length === 256) {
        biomes[col] = c.biomes263[((z & 15) << 4) | (x & 15)];
      } else if (typeof c.getBiome === 'function') {
        biomes[col] = c.getBiome(x, sy * 16 + MIN_Y + 8, z);
      } else if (c.biomes && c.biomes.length >= 256) {
        biomes[col] = c.biomes[((z & 15) << 4) | (x & 15)];
      }
    }
  }
  return { x: cx, y: sy, z: cz, ox, oy, oz, hasSky: true, states, light, biomes };
}

export class SliceWorld263 {
  constructor(sl) {
    this.sl = sl;
    this.ox = sl.ox; this.oy = sl.oy; this.oz = sl.oz;
    this.states = sl.states; this.light = sl.light;
    this.biomes = sl.biomes263 || sl.biomes; // native 26.3 ids when present
    this.biomes263 = sl.biomes263 || null;
    this.hasBiomes263 = !!this.biomes263;
  }

  getState(x, y, z) {
    const lx = x - this.ox, ly = y - this.oy, lz = z - this.oz;
    if (lx < 0 || ly < 0 || lz < 0 || lx >= SLICE || ly >= SLICE || lz >= SLICE) return 0;
    return this.states[ly * SLICE_AREA + lz * SLICE + lx];
  }

  getLight(x, y, z) {
    let lx = x - this.ox, ly = y - this.oy, lz = z - this.oz;
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (ly < 0) ly = 0; else if (ly >= SLICE) ly = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.light[ly * SLICE_AREA + lz * SLICE + lx];
  }

  getBiome(x, z) {
    let lx = x - this.ox, lz = z - this.oz;
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.biomes[lz * SLICE + lx];
  }

  // Native 26.3 biome id (0..66), or -1 for legacy slices without it.
  getBiome263(x, z) {
    if (!this.biomes263) return -1;
    let lx = x - this.ox, lz = z - this.oz;
    if (lx < 0) lx = 0; else if (lx >= SLICE) lx = SLICE - 1;
    if (lz < 0) lz = 0; else if (lz >= SLICE) lz = SLICE - 1;
    return this.biomes263[lz * SLICE + lx];
  }

  getSectionBlocks(out) {
    if (!out) out = new Uint16Array(4096);
    let any = false;
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) {
      const src = (y + SLICE_MARGIN) * SLICE_AREA + (z + SLICE_MARGIN) * SLICE + SLICE_MARGIN;
      const dst = (y << 8) | (z << 4);
      for (let x = 0; x < 16; x++) { const v = this.states[src + x]; out[dst | x] = v; if (!isAir263(v)) any = true; }
    }
    return any ? out : null;
  }
}

export class Mesher263 {
  // store: ModelStore over the 26.3 blockstates/models/atlas
  // statesData: data/mc263-states.json (for decode/resolution)
  constructor(store, statesData, opts = {}) {
    if (!store || !statesData) throw new Error('Mesher263 needs a model store and the 26.3 state table');
    this.is263 = true;
    this.store = store;
    this.statesData = statesData;
    this.atlas = store.atlas;
    this.options = { smooth: 2, fancy: true, lodFastLeaves: true, ...opts };
    // Dense per-state tables: state ids are < 35723, so an array beats a Map
    // in the per-block hot loop and avoids hashing on every lookup.
    const stateCount = renderStateCount263();
    this.stateModels = new Array(stateCount).fill(undefined);
    this.infoCache = new Array(stateCount).fill(undefined);
    this.fluidCache = new Uint8Array(stateCount).fill(255);
    this.isLeafState = new Uint8Array(stateCount);
    for (let s = 1; s < stateCount; s++) {
      const b = blockForState(s);
      if (b && b.name.endsWith('_leaves')) this.isLeafState[s] = 1;
    }
    // solidRender && full face occlusion: the mesher's smooth-light opacity.
    this.opaqueLight = new Uint8Array(stateCount);
    for (let s = 1; s < stateCount; s++) {
      this.opaqueLight[s] = solidRender263(s) && faceMask263(s) === 63 ? 1 : 0;
    }
    this._sectionBlocks = new Uint16Array(4096);
    this._bufs = [new VBuf(), new VBuf(), new VBuf()];
    this._fluidSides = [false, false, false, false];
    this._visible = new Uint8Array(6);
    this._corners = [];
    for (let i = 0; i < 12; i++) this._corners.push([new Float32Array(3), new Float32Array(3), new Float32Array(3), new Float32Array(3)]);
    this._cornerValid = new Uint8Array(12);
    this._tintCache = [];
    this._reads = 0;
    this.waterStill = this.atlas.uv('block/water_still');
    this.waterFlow = this.atlas.uv('block/water_flow');
    this.lavaStill = this.atlas.uv('block/lava_still');
    this.lavaFlow = this.atlas.uv('block/lava_flow');
  }

  // Per-state name and properties, decoded once.
  info(state) {
    let x = this.infoCache[state];
    if (x !== undefined && x !== null) return x;
    const r = decode(this.statesData, state);
    const b = blockForState(state);
    const combo = r.combo || {};
    const name = r.block || (b && b.name) || '';
    x = {
      name,
      combo,
      level: combo.level !== undefined ? Number(combo.level) : 0,
      waterlogged: combo.waterlogged === 'true' || combo.waterlogged === true,
      water: name === 'water',
      lava: name === 'lava',
      offset: modelOffset263(name),
    };
    this.infoCache[state] = x;
    return x;
  }

  fluidKind(state) {
    if (state === 0) return 0;
    const cached = this.fluidCache[state];
    if (cached !== 255) return cached;
    const i = this.info(state);
    let kind = 0;
    if (i.water || i.lava) kind = i.water ? 1 : 2;
    // Bubble columns replace their block's model with a water volume (the
    // vanilla BubbleColumnRenderer draws the column, the fluid layer the water).
    else if (i.waterlogged || i.name === 'bubble_column') kind = 1;
    this.fluidCache[state] = kind;
    return kind;
  }

  fluidLevel(state) {
    const i = this.info(state);
    return i.water || i.lava ? i.level : 0;
  }

  getModel(state, x, y, z) {
    let m = this.stateModels[state];
    if (m !== undefined) return this._pick(m, x, y, z);
    const rs = resolveState263(this.statesData, this.store.blockstates, state);
    if (!rs) { this.stateModels[state] = null; return null; }
    const bs = this.store.blockstates[rs.file];
    if (!bs) { this.stateModels[state] = null; return null; }
    if (Array.isArray(bs.multipart)) {
      m = this.store.bakeMultipartMerged(rs.file, rs.props, positionRandom(x, y, z));
    } else {
      const v = this.store.findVariant(rs.file, rs.props, rs.variant);
      if (Array.isArray(v)) {
        const baked = v.map((e) => this.store.bakeModel(e.model, e.x || 0, e.y || 0, !!e.uvlock));
        m = { multi: baked, weights: v.map((e) => e.weight || 1) };
      } else if (v) {
        m = this.store.bakeModel(v.model, v.x || 0, v.y || 0, !!v.uvlock);
      } else {
        m = null;
      }
    }
    this.stateModels[state] = m;
    return this._pick(m, x, y, z);
  }

  _pick(m, x, y, z) {
    if (m && m.multi) {
      if (this.options.alt === false) return m.multi[0];
      const total = m.weights.reduce((a, b) => a + b, 0);
      let r = Math.abs(positionRandom(x, y, z) >> 16) % total;
      for (let i = 0; i < m.multi.length; i++) { r -= m.weights[i]; if (r < 0) return m.multi[i]; }
      return m.multi[0];
    }
    return m;
  }

  _biomeBlend(x, y, z, fn) {
    let r = 0, g = 0, b = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const c = fn(this.world.getBiome(x + dx, z + dz), x + dx, z + dz);
        r += (c >> 16) & 255; g += (c >> 8) & 255; b += c & 255;
      }
    }
    return (((r / 9) | 0) << 16) | (((g / 9) | 0) << 8) | ((b / 9) | 0);
  }

  tintFor(state, tint, x, y, z) {
    if (tint < 0) return 0xffffff;
    const { name, combo } = this.info(state);
    if (GRASS_TINT.has(name)) return this._biomeBlend(x, y, z, (id, bx, bz) => grassColor263(id, bx, bz));
    if (DRY_GRASS_TINT.has(name)) return this._biomeBlend(x, y, z, (id) => dryFoliageColor263(id));
    if (name.endsWith('_leaves')) {
      if (name === 'spruce_leaves') return 0x619961;
      if (name === 'birch_leaves') return 0x80a755;
      return this._biomeBlend(x, y, z, (id) => foliageColor263(id));
    }
    if (name === 'vine') return this._biomeBlend(x, y, z, (id) => foliageColor263(id));
    if (name === 'lily_pad') return 0x208030;
    if (name === 'water_cauldron') return this._biomeBlend(x, y, z, (id) => waterColor263(id));
    if (name === 'pumpkin_stem' || name === 'melon_stem' ||
        name === 'attached_pumpkin_stem' || name === 'attached_melon_stem') {
      const age = Math.max(0, Math.min(7, Number(combo.age || 0)));
      return ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4);
    }
    if (name === 'redstone_wire') {
      const power = Math.max(0, Math.min(15, Number(combo.power || 0)));
      const f = power / 15;
      const r = f * 0.6 + 0.4;
      const g = Math.max(0, f * f * 0.7 - 0.5);
      const bl = Math.max(0, f * f * 0.6 - 0.7);
      return ((r * 255) << 16) | ((g * 255) << 8) | (bl * 255);
    }
    return 0xffffff;
  }

  offsetFor(state, x, y, z) {
    const p = this.info(state).offset;
    if (!p) return ZERO_OFFSET;
    const r = positionRandom(x, y, z);
    const h = p.horizontal || 0, v = p.vertical || 0;
    return [
      (((r >>> 16) & 15) / 15 - 0.5) * 2 * h,
      p.type >= 2 ? (((r >>> 20) & 15) / 15 - 1) * v : 0,
      (((r >>> 24) & 15) / 15 - 0.5) * 2 * h,
    ];
  }

  // Opaque to smooth lighting/AO: the state is a full solid render (stone,
  // dirt, …), not glass, leaves, plants or a chest.
  _opaqueForLight(state) {
    return this.opaqueLight[state] === 1;
  }

  lightAt(x, y, z) {
    const s = this.world.getState(x, y, z);
    if (this._opaqueForLight(s)) return null;
    return this.world.getLight(x, y, z);
  }

  _lightOf(state, x, y, z) {
    if (this._opaqueForLight(state)) return null;
    return this.world.getLight(x, y, z);
  }

  faceCorners(px, py, pz, dir, out) {
    const [e1, e2] = AO_AXES[dir];
    const w = this.world;
    const sP = w.getState(px, py, pz);
    const center = this._lightOf(sP, px, py, pz);
    const cAO = shade263(sP);
    const cSky = center === null ? 0 : center >> 4, cBlk = center === null ? 0 : center & 15;
    for (let k = 0; k < 4; k++) {
      const s1 = k === 0 || k === 3 ? -1 : 1;
      const s2 = k < 2 ? -1 : 1;
      const ax = px + e1[0] * s1, ay = py + e1[1] * s1, az = pz + e1[2] * s1;
      const bx = px + e2[0] * s2, by = py + e2[1] * s2, bz = pz + e2[2] * s2;
      const cx = ax + e2[0] * s2, cy = ay + e2[1] * s2, cz = az + e2[2] * s2;
      const sA = w.getState(ax, ay, az), sB = w.getState(bx, by, bz);
      const aoA = shade263(sA), aoB = shade263(sB);
      const tA = !this._opaqueForLight(sA), tB = !this._opaqueForLight(sB);
      const lA = this._lightOf(sA, ax, ay, az);
      const lB = this._lightOf(sB, bx, by, bz);
      let aoC, lC;
      if (tA || tB) { const sC = w.getState(cx, cy, cz); aoC = shade263(sC); lC = this._lightOf(sC, cx, cy, cz); } else { aoC = aoA; lC = lA; }
      const ao = (aoA + aoB + aoC + cAO) * 0.25;
      const sky = ((lA === null || lA === 0 ? cSky : lA >> 4) + (lB === null || lB === 0 ? cSky : lB >> 4) + (lC === null || lC === 0 ? cSky : lC >> 4) + cSky) / 4;
      const blk = ((lA === null || lA === 0 ? cBlk : lA & 15) + (lB === null || lB === 0 ? cBlk : lB & 15) + (lC === null || lC === 0 ? cBlk : lC & 15) + cBlk) / 4;
      const c = out[k];
      c[0] = ao; c[1] = sky; c[2] = blk;
    }
    return out;
  }

  // ---- fluids (26.3 fluid states share the 1.8 height/flow maths) ----

  fluidMatches(state, kind) {
    return kind !== 0 && this.fluidKind(state) === kind;
  }

  fluidHeight(x, y, z, kind) {
    let count = 0, sum = 0;
    for (let j = 0; j < 4; j++) {
      const bx = x - (j & 1), bz = z - ((j >> 1) & 1);
      if (this.fluidMatches(this.world.getState(bx, y + 1, bz), kind)) return 1;
      const s = this.world.getState(bx, y, bz);
      if (!this.fluidMatches(s, kind)) {
        if (!solidRender263(s)) { sum += 1; count++; }
      } else {
        const k = this.fluidLevel(s);
        const pct = ((k >= 8 ? 0 : k) + 1) / 9;
        if (k >= 8 || k === 0) { sum += pct * 10; count += 10; }
        sum += pct;
        count++;
      }
    }
    return 1 - sum / count;
  }

  flowDecay(x, y, z, kind) {
    const s = this.world.getState(x, y, z);
    if (!this.fluidMatches(s, kind)) return -1;
    const l = this.fluidLevel(s);
    return l >= 8 ? 0 : l;
  }

  flowDirection(x, y, z, kind) {
    let vx = 0, vz = 0;
    const i = this.flowDecay(x, y, z, kind);
    for (let n = 0; n < 4; n++) {
      const dx = n === 1 ? 1 : n === 3 ? -1 : 0;
      const dz = n === 0 ? -1 : n === 2 ? 1 : 0;
      let j = this.flowDecay(x + dx, y, z + dz, kind);
      if (j < 0) {
        if (!solidRender263(this.world.getState(x + dx, y, z + dz))) {
          j = this.flowDecay(x + dx, y - 1, z + dz, kind);
          if (j >= 0) { const k = j - (i - 8); vx += dx * k; vz += dz * k; }
        }
      } else {
        const k = j - i; vx += dx * k; vz += dz * k;
      }
    }
    if (vx === 0 && vz === 0) return -1000;
    return Math.atan2(vz, vx) - Math.PI / 2;
  }

  renderFluid(state, kind, x, y, z, buf, lx, ly, lz) {
    const lava = kind === 2;
    const w = this.world;
    const still = lava ? this.lavaStill : this.waterStill;
    const flow = lava ? this.lavaFlow : this.waterFlow;
    if (!still || !flow) return;
    const col = lava ? 0xffffff : waterColor263(w.getBiome(x, z));
    const cr = ((col >> 16) & 255) / 255, cg = ((col >> 8) & 255) / 255, cb = (col & 255) / 255;
    const up = w.getState(x, y + 1, z);
    const renderTop = !this.fluidMatches(up, kind);
    const down = w.getState(x, y - 1, z);
    const renderBottom = !this.fluidMatches(down, kind) && !solidRender263(down);
    const sides = this._fluidSides;
    sides[0] = !this.fluidMatches(w.getState(x, y, z - 1), kind) && !solidRender263(w.getState(x, y, z - 1));
    sides[1] = !this.fluidMatches(w.getState(x, y, z + 1), kind) && !solidRender263(w.getState(x, y, z + 1));
    sides[2] = !this.fluidMatches(w.getState(x - 1, y, z), kind) && !solidRender263(w.getState(x - 1, y, z));
    sides[3] = !this.fluidMatches(w.getState(x + 1, y, z), kind) && !solidRender263(w.getState(x + 1, y, z));
    if (!renderTop && !renderBottom && !sides[0] && !sides[1] && !sides[2] && !sides[3]) return;

    let h00 = this.fluidHeight(x, y, z, kind);
    let h01 = this.fluidHeight(x, y, z + 1, kind);
    let h11 = this.fluidHeight(x + 1, y, z + 1, kind);
    let h10 = this.fluidHeight(x + 1, y, z, kind);
    const U = (uv, t) => uv[0] + (uv[2] - uv[0]) * t / 16;
    const V = (uv, t) => uv[1] + (uv[3] - uv[1]) * t / 16;
    const lt = Math.max(w.getLight(x, y, z) >> 4, w.getLight(x, y + 1, z) >> 4);
    const lb = Math.max(w.getLight(x, y, z) & 15, w.getLight(x, y + 1, z) & 15);
    const emitL = lava ? 15 : 0;

    const quad = (verts, shade, sky, blk) => {
      const rr = cr * shade, gg = cg * shade, bb = cb * shade, ll = Math.max(blk, emitL);
      for (let i = 0; i < 4; i++) { const v = verts[i]; buf.push10(lx + v[0], ly + v[1], lz + v[2], v[3], v[4], rr, gg, bb, sky, ll, state); }
      for (let i = 3; i >= 0; i--) { const v = verts[i]; buf.push10(lx + v[0], ly + v[1], lz + v[2], v[3], v[4], rr, gg, bb, sky, ll, state); }
    };

    if (renderTop) {
      h00 -= 0.001; h01 -= 0.001; h11 -= 0.001; h10 -= 0.001;
      const dirA = this.flowDirection(x, y, z, kind);
      let uvs;
      if (dirA < -999) {
        uvs = [[U(still, 0), V(still, 0)], [U(still, 0), V(still, 16)], [U(still, 16), V(still, 16)], [U(still, 16), V(still, 0)]];
      } else {
        const s = Math.sin(dirA) * 0.25, c = Math.cos(dirA) * 0.25;
        uvs = [
          [U(flow, 8 + (-c - s) * 16), V(flow, 8 + (-c + s) * 16)],
          [U(flow, 8 + (-c + s) * 16), V(flow, 8 + (c + s) * 16)],
          [U(flow, 8 + (c + s) * 16), V(flow, 8 + (c - s) * 16)],
          [U(flow, 8 + (c - s) * 16), V(flow, 8 + (-c - s) * 16)],
        ];
      }
      quad([
        [0, h00, 0, uvs[0][0], uvs[0][1]],
        [0, h01, 1, uvs[1][0], uvs[1][1]],
        [1, h11, 1, uvs[2][0], uvs[2][1]],
        [1, h10, 0, uvs[3][0], uvs[3][1]],
      ], 1.0, lt, lb);
    }
    if (renderBottom) {
      const l = w.getLight(x, y - 1, z);
      quad([
        [0, 0, 1, U(still, 0), V(still, 16)],
        [0, 0, 0, U(still, 0), V(still, 0)],
        [1, 0, 0, U(still, 16), V(still, 0)],
        [1, 0, 1, U(still, 16), V(still, 16)],
      ], 0.5, l >> 4, l & 15);
    }
    const sideDefs = [
      [h00, h10, 0, 1, 0.001, 0.001, [0, 0, -1]],
      [h11, h01, 1, 0, 0.999, 0.999, [0, 0, 1]],
      [h01, h00, 0.001, 0.001, 1, 0, [-1, 0, 0]],
      [h10, h11, 0.999, 0.999, 0, 1, [1, 0, 0]],
    ];
    for (let j = 0; j < 4; j++) {
      if (!sides[j]) continue;
      const [f20, f21, d3, d4, d5, d6, o] = sideDefs[j];
      const u0 = U(flow, 0), u1 = U(flow, 8);
      const v0 = V(flow, (1 - f20) * 16 * 0.5), v1 = V(flow, (1 - f21) * 16 * 0.5), v2 = V(flow, 8);
      const l = w.getLight(x + o[0], y, z + o[2]);
      const shade = j < 2 ? 0.8 : 0.6;
      quad([
        [d3, f20, d5, u0, v0],
        [d4, f21, d6, u1, v1],
        [d4, 0, d6, u1, v2],
        [d3, 0, d5, u0, v2],
      ], shade, l >> 4, l & 15);
    }
  }

  // world: SliceWorld263 around section (cx, sy, cz); sy is the native section
  // index 0..23 (world y = sy*16 - 64).
  buildSection(world, cx, sy, cz, lod = false) {
    if (lod) {
      const saved = this.options;
      this.options = { ...saved, smooth: 0, lod: true };
      try { return this.buildSection(world, cx, sy, cz, false); } finally { this.options = saved; }
    }
    this.world = world;
    const blocksArr = world.getSectionBlocks(this._sectionBlocks);
    const empty = {
      solid: new Uint8Array(0), cutout: new Uint8Array(0), translucent: new Uint8Array(0),
      vis: ALL_VISIBLE.slice(), lod: !!this.options.lod,
    };
    if (!blocksArr) return empty;

    const solid = this._bufs[0].reset(), cutout = this._bufs[1].reset(), trans = this._bufs[2].reset();
    const bx0 = cx * 16, by0 = sy * 16 + MIN_Y, bz0 = cz * 16;
    let anyQuad = false;
    for (let i = 0; i < 4096; i++) {
      const state = blocksArr[i];
      if (state === 0) continue;
      const lx = i & 15, lz = (i >> 4) & 15, ly = i >> 8;
      const x = bx0 + lx, y = by0 + ly, z = bz0 + lz;
      const info = this.info(state);
      const kind = this.fluidKind(state);
      if (kind !== 0) {
        const fbuf = kind === 2 ? solid : trans;
        const before = fbuf.n;
        this.renderFluid(state, kind, x, y, z, fbuf, lx, ly, lz);
        if (fbuf.n > before) anyQuad = true;
        if (info.water || info.lava) continue;
      }
      if (renderShape263(state) !== 2) continue;
      if (this.options.lod && LOD_SKIP.has(info.name)) continue;
      const model = this.getModel(state, x, y, z);
      if (!model || !model.quads || !model.quads.length) continue;
      let ox = 0, oy = 0, oz = 0;
      if (info.offset) { const o = this.offsetFor(state, x, y, z); ox = o[0]; oy = o[1]; oz = o[2]; }
      const useAO = this.options.smooth && model.ao && emission263(state) === 0;
      const visible = this._visible;
      const fastLeaves = !this.options.fancy && this.isLeafState[state] === 1;
      for (let d = 0; d < 6; d++) {
        const o = DIRS[d];
        const ns = world.getState(x + o[0], y + o[1], z + o[2]);
        let show = shouldRenderFace263(state, ns, d);
        // Fast/fuzzy-off leaves are opaque cubes: no face between two leaves.
        if (show && !this.options.fancy && ns < this.isLeafState.length && this.isLeafState[ns]) show = false;
        visible[d] = show ? 1 : 0;
      }
      this._cornerValid.fill(0);
      const ownLight = this.lightAt(x, y, z);
      const tintCache = this._tintCache; tintCache.length = 0;
      const quads = model.quads;
      for (let qi = 0; qi < quads.length; qi++) {
        const q = quads[qi];
        if (q.cull >= 0 && !visible[q.cull]) continue;
        const layer = q.layer ?? (q.alpha ? 1 : 0);
        const buf = layer === 2 ? trans : layer === 1 && !fastLeaves ? cutout : solid;
        let tint = q.tint < 0 ? 0xffffff : tintCache[q.tint];
        if (tint === undefined) tint = tintCache[q.tint] = this.tintFor(state, q.tint, x, y, z);
        const tr = ((tint >> 16) & 255) / 255, tg = ((tint >> 8) & 255) / 255, tb = (tint & 255) / 255;
        const shade = q.shade ? FACE_SHADE[q.dir] : 1;
        const p = q.pos, uv = q.uv;
        const axis = q.dir >> 1;
        const ci = axis === 0 ? 1 : axis === 1 ? 2 : 0;
        const planeVal = p[ci];
        const aligned = Math.abs(p[3 + ci] - planeVal) < 1e-4 && Math.abs(p[6 + ci] - planeVal) < 1e-4 && Math.abs(p[9 + ci] - planeVal) < 1e-4;
        if (useAO && aligned) {
          const flush = (q.dir & 1) ? planeVal > 0.9999 : planeVal < 0.0001;
          const o = DIRS[q.dir];
          const px = flush ? x + o[0] : x, py = flush ? y + o[1] : y, pz = flush ? z + o[2] : z;
          const ck = q.dir * 2 + (flush ? 1 : 0);
          const corners = this._corners[ck];
          if (!this._cornerValid[ck]) { this.faceCorners(px, py, pz, q.dir, corners); this._cornerValid[ck] = 1; }
          const [e1, e2] = AO_AXES[q.dir];
          for (let v = 0; v < 4; v++) {
            const vx = p[v * 3], vy = p[v * 3 + 1], vz = p[v * 3 + 2];
            const t1 = vx * e1[0] + vy * e1[1] + vz * e1[2];
            const t2 = vx * e2[0] + vy * e2[1] + vz * e2[2];
            const w0 = (1 - t1) * (1 - t2), w1 = t1 * (1 - t2), w2 = t1 * t2, w3 = (1 - t1) * t2;
            const ao = corners[0][0] * w0 + corners[1][0] * w1 + corners[2][0] * w2 + corners[3][0] * w3;
            const sky = corners[0][1] * w0 + corners[1][1] * w1 + corners[2][1] * w2 + corners[3][1] * w3;
            const blk = corners[0][2] * w0 + corners[1][2] * w1 + corners[2][2] * w2 + corners[3][2] * w3;
            const f = shade * ao;
            buf.push10(lx + vx + ox, ly + vy + oy, lz + vz + oz, uv[v * 2], uv[v * 2 + 1], tr * f, tg * f, tb * f, sky, blk, state);
          }
        } else {
          let l = ownLight;
          if (q.cull >= 0) {
            const o = DIRS[q.cull];
            const nl = this.lightAt(x + o[0], y + o[1], z + o[2]);
            if (nl !== null) l = nl;
          }
          if (l === null) l = world.getLight(x, y, z);
          const sky = l >> 4, blk = l & 15;
          for (let v = 0; v < 4; v++) {
            buf.push10(lx + p[v * 3] + ox, ly + p[v * 3 + 1] + oy, lz + p[v * 3 + 2] + oz, uv[v * 2], uv[v * 2 + 1], tr * shade, tg * shade, tb * shade, sky, blk, state);
          }
        }
        anyQuad = true;
      }
    }
    if (!anyQuad) return empty;
    return {
      solid: solid.result(), cutout: cutout.result(), translucent: trans.result(),
      vis: computeVisibility263(blocksArr, this.options.fancy), lod: !!this.options.lod,
    };
  }
}

export default Mesher263;
