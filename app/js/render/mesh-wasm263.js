// mesh-wasm263.js — live driver for the ported Rust 26.3 section builder
// (k_section_build from rustcore's mc_render port of the friend's mc-render
// crate). Entry points: k_section_build, k_section_batch_build, k_section_offsets,
// k_visgraph_build.
//
// Our JS Mesher263 (app/js/render/mesher263.js) is the visual source of truth:
// this driver feeds Rust our ModelStore's baked quads (same quads the JS mesher
// draws), our 26.3 state props/tints/biomes, and asks for the same three layer
// buffers plus the 6-byte visibility mask. Any failure returns null / throws so
// MeshService falls back to the JS mesher for that section (or permanently).
//
// Adapted from the friend's client/js/render/mesh-wasm.js (see
// docs/mesher26-wasm263.md for every difference).
import {
  LOD_SKIP, GRASS_TINT, DRY_GRASS_TINT,
} from './mesher263.js';
import {
  faceMask263, shade263, renderShape263, solidRender263, emission263,
  sameStateCull263,
} from '../world/render263.js';
import { blockForState } from '../world/blocks263.js';
import { resolveState263 } from '../world/blockstates263.js';
import { getBiome263 } from '../world/biomes263.js';

const WINDOW = 20;
const MARGIN = 2;
const MIN_Y = -64;
// Worst case a 16^3 section can emit: every block, all six faces, four verts.
const LAYER_CAP = 4096 * 6 * 4 * 20;
const PROPS_STRIDE = 24;
const BIOME_STRIDE = 64;

const REQUIRED_EXPORTS = [
  'mc_alloc', 'k_section_begin', 'k_section_world', 'k_section_section',
  'k_section_origin', 'k_section_props', 'k_section_offsets', 'k_section_fluids',
  'k_section_model', 'k_section_model_multi', 'k_section_biome_ids8',
  'k_section_biome_static', 'k_section_blend_radius', 'k_section_uv',
  'k_section_options', 'k_section_resolve', 'k_section_build', 'k_section_vis',
];

export function wasmExportsOk(E) {
  for (const name of REQUIRED_EXPORTS) {
    if (typeof E[name] !== 'function') return name;
  }
  return null;
}

// Tint classification matching Mesher263.tintFor (app/js/render/mesher263.js).
function tintKindFor(name) {
  if (GRASS_TINT.has(name)) return 1;
  if (DRY_GRASS_TINT.has(name)) return 11;
  if (name.endsWith('_leaves')) {
    if (name === 'spruce_leaves') return 3;
    if (name === 'birch_leaves') return 4;
    return 2;
  }
  if (name === 'vine') return 2;
  if (name === 'lily_pad') return 5;
  if (name === 'water_cauldron') return 12;
  if (name === 'pumpkin_stem' || name === 'melon_stem'
    || name === 'attached_pumpkin_stem' || name === 'attached_melon_stem') return 7;
  if (name === 'redstone_wire') return 8;
  return 0;
}

export class WasmSection263 {
  constructor(ex, mem, mesher, env = {}) {
    this.ex = ex;
    this.mem = mem;
    this.mesher = mesher;
    this.env = env; // { grassPixels, foliagePixels }
    this.ok = false;
    this.error = null;
    this.stats = {
      builds: 0, rust: 0, fallback: 0, truncated: 0, ms: 0, rustMs: 0,
      models: 0, dynamic: 0, tables: 0, tablesMs: 0, batch: 0, error: null,
    };
    this._ready = false;
    this._tables = null;
    const bad = wasmExportsOk(ex);
    if (bad) { this.error = 'missing export ' + bad; return; }
    this.view = new DataView(mem.buffer);
    this.mem8 = new Uint8Array(mem.buffer);
    this.caps = new Map();
    this.outPtr = [0, 1, 2, 3, 4].map(() => ex.mc_alloc(LAYER_CAP));
    this.outPtrs = ex.mc_alloc(20);
    this.outCaps = ex.mc_alloc(20);
    this.outLens = ex.mc_alloc(20);
    this.visPtr = ex.mc_alloc(8);
    this._sync();
    for (let i = 0; i < 5; i++) {
      this.view.setUint32(this.outPtrs + i * 4, this.outPtr[i], true);
      this.view.setUint32(this.outCaps + i * 4, LAYER_CAP, true);
      this.view.setUint32(this.outLens + i * 4, 0, true);
    }
    this.ok = true;
  }

  _sync() {
    if (this.mem8.buffer !== this.ex.memory.buffer) {
      this.mem8 = new Uint8Array(this.ex.memory.buffer);
      this.view = new DataView(this.ex.memory.buffer);
    }
  }

  _buf(key, bytes) {
    const have = this.caps.get(key);
    if (have && have.cap >= bytes) return have.ptr;
    const ptr = this.ex.mc_alloc(bytes);
    this._sync();
    this.caps.set(key, { ptr, cap: bytes });
    return ptr;
  }

  _bytes(key, src) {
    const ptr = this._buf(key, Math.max(1, src.length));
    this._sync();
    this.mem8.set(src, ptr);
    return ptr;
  }

  _str(key, text) {
    const bytes = new TextEncoder().encode(text);
    const ptr = this._buf(key, Math.max(1, bytes.length));
    this._sync();
    this.mem8.set(bytes, ptr);
    return { ptr, len: bytes.length };
  }

  // Build every per-state table once (lazy: the first section build in a
  // worker pays this; later builds reuse it).
  _ensureTables() {
    if (this._ready) return true;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      this._buildTables();
      this._ready = true;
      this.stats.tables++;
      if (t0) this.stats.tablesMs += performance.now() - t0;
      return true;
    } catch (e) {
      this.error = String((e && e.message) || e);
      this.stats.error = this.error;
      this.ok = false;
      return false;
    }
  }

  _buildTables() {
    const E = this.ex;
    const mesher = this.mesher;
    const store = mesher.store;
    if (!store) throw new Error('26.3 model store missing');
    const count = mesher.opaqueLight.length;
    const props = new Uint8Array(count * PROPS_STRIDE);
    const propsView = new DataView(props.buffer);
    const fluids = new Uint8Array(count * 4);
    const offsets = new Uint8Array(count * 9);
    const offsetsView = new DataView(offsets.buffer);
    const models = []; // { quads: Uint8Array, n, ao }
    const multi = []; // { index, variants: [modelIndex], weights: [] }
    const stateModel = new Int32Array(count).fill(-1);
    const bakedQuads = new Map();
    const geomQuads = new Map();
    let quadBytes = [];
    const pushQuads = (baked) => {
      const qd = baked.quads;
      const out = new Uint8Array(qd.length * 168);
      const dv = new DataView(out.buffer);
      for (let qi = 0; qi < qd.length; qi++) {
        const q = qd[qi];
        const o = qi * 168;
        dv.setUint8(o, q.dir & 255);
        dv.setInt8(o + 1, q.cull ?? -1);
        dv.setInt8(o + 2, q.tint ?? -1);
        const layer = (q.layer ?? (q.alpha ? 1 : 0)) & 3;
        dv.setUint8(o + 3, (q.shade ? 1 : 0) | (q.alpha ? 2 : 0) | (layer << 2));
        for (let i = 0; i < 12; i++) dv.setFloat64(o + 8 + i * 8, q.pos[i], true);
        for (let i = 0; i < 8; i++) dv.setFloat64(o + 104 + i * 8, q.uv[i], true);
      }
      return out;
    };
    const addModel = (baked) => {
      let hit = bakedQuads.get(baked);
      if (hit !== undefined) return hit;
      const quads = pushQuads(baked);
      hit = models.length;
      models.push({ quads, n: baked.quads.length, ao: baked.ao ? 1 : 0 });
      bakedQuads.set(baked, hit);
      return hit;
    };
    const geomSig = (m) => {
      let s = '';
      for (const q of m.quads) {
        s += Array.from(q.pos).join(',') + '|' + Array.from(q.uv).join(',') + '|' +
          q.dir + ',' + q.cull + ',' + (q.layer ?? (q.alpha ? 1 : 0)) + ',' +
          (q.tint ?? -1) + ',' + (q.shade ? 1 : 0) + ';';
      }
      return s;
    };
    const resolveModel = (state, info) => {
      const rs = resolveState263(mesher.statesData, store.blockstates, state);
      if (!rs) return -1;
      const file = store.resolveFile(rs.file);
      const bs = store.blockstates[file];
      if (!bs) return -1;
      if (bs.multipart) {
        const a2 = store.aliasState(file, rs.props, rs.variant);
        const m = store.bakeMultipartMerged(file, a2.props, 0);
        if (m && m.quads.length) {
          const key = 'mp:' + geomSig(m);
          let hit = geomQuads.get(key);
          if (hit === undefined) {
            hit = addModel(m);
            geomQuads.set(key, hit);
          }
          return hit;
        }
        return -1;
      }
      const v = store.findVariant(file, rs.props, rs.variant);
      if (Array.isArray(v)) {
        const ids = [];
        const weights = [];
        for (const e of v) {
          const m = store.bakeModel(e.model, e.x || 0, e.y || 0, !!e.uvlock);
          if (m && m.quads.length) {
            ids.push(addModel(m));
            weights.push(e.weight || 1);
          }
        }
        if (!ids.length) return -1;
        if (ids.length === 1) return ids[0];
        const index = models.length;
        models.push({ quads: new Uint8Array(0), n: 0, ao: 1, variants: ids, weights });
        return index;
      }
      if (v) {
        const m = store.bakeModel(v.model, v.x || 0, v.y || 0, !!v.uvlock);
        if (m && m.quads.length) return addModel(m);
      }
      return -1;
    };
    let dynamic = 0;
    for (let state = 0; state < count; state++) {
      const info = mesher.info(state);
      const name = info.name;
      const b = blockForState(state);
      // NOTE: per-state props are built once; the fancy leaf flag is sent on
      // every k_section_build via k_section_options, so k_section_build sees
      // s.fancy from the last options call regardless of table build order.
      const base = state * PROPS_STRIDE;
      const opaqueLight = state !== 0 && mesher.opaqueLight[state] ? 1 : 0;
      const isWaterOrLava = !!(info.water || info.lava);
      const solid = solidRender263(state) ? 1 : 0;
      const hasModel = renderShape263(state) === 2;
      const faceMask = faceMask263(state);
      const lodSkip = LOD_SKIP.has(name) ? 1 : 0;
      const offset = info.offset || null;
      const tintKind = tintKindFor(name);
      let tintProp = 0;
      if (tintKind === 7) tintProp = Math.max(0, Math.min(7, Number(info.combo.age || 0)));
      else if (tintKind === 8) tintProp = Math.max(0, Math.min(15, Number(info.combo.power || 0)));
      const f0 = (opaqueLight ? 1 : 0) | (isWaterOrLava ? 4 : 0) |
        (name.endsWith('_leaves') ? 8 : 0) | (hasModel ? 128 : 0);
      const f1 = (solid ? 1 : 0) | (offset ? 2 : 0) | (lodSkip ? 8 : 0) |
        (sameStateCull263(state) ? 64 : 0) | (opaqueLight ? 128 : 0);
      props[base] = f0;
      props[base + 1] = f1;
      props[base + 2] = 0;
      props[base + 3] = offset ? offset.type | 0 : 0;
      const mi = state === 0 ? -1 : resolveModel(state, info);
      if (mi >= 0 && models[mi].variants) { dynamic++; }
      stateModel[state] = mi;
      propsView.setInt32(base + 4, mi, true);
      propsView.setUint16(base + 8, b ? b.id & 0xffff : 0, true);
      props[base + 10] = 0;
      props[base + 11] = emission263(state);
      propsView.setFloat64(base + 12, state === 0 ? 1 : shade263(state), true);
      props[base + 20] = tintKind;
      props[base + 21] = faceMask;
      props[base + 22] = tintProp;
      props[base + 23] = 0;
      const fk = mesher.fluidKind(state);
      const fb = state * 4;
      fluids[fb] = fk !== 0 ? 1 : 0;
      fluids[fb + 1] = fk === 2 ? 1 : 0;
      fluids[fb + 2] = mesher.fluidLevel(state);
      const at = state * 9;
      if (offset && offset.type) {
        offsets[at] = offset.type | 0;
        offsetsView.setFloat32(at + 1, offset.horizontal || 0, true);
        offsetsView.setFloat32(at + 5, offset.vertical || 0, true);
      }
    }

    // Upload: begin clears all tables + biome statics; order matters.
    E.k_section_begin();
    E.k_section_resolve(0);
    const propsPtr = this._bytes('props', props);
    E.k_section_props(propsPtr, count);
    const fluidsPtr = this._bytes('fluids', fluids);
    E.k_section_fluids(fluidsPtr, count);
    const offPtr = this._bytes('offsets', offsets);
    E.k_section_offsets(offPtr, count);
    // Models (single + weighted multi).
    let staging = null;
    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      if (m.variants) {
        const v = Int32Array.from(m.variants);
        const w = Uint32Array.from(m.weights);
        const vp = this._bytes('mv', new Uint8Array(v.buffer));
        const wp = this._bytes('mw', new Uint8Array(w.buffer));
        E.k_section_model_multi(i, vp, wp, m.variants.length);
        continue;
      }
      if (m.n === 0) { E.k_section_model(i, 0, 0, m.ao); continue; }
      let ptr;
      if (m.quads.length <= LAYER_CAP) {
        ptr = this._bytes('modelQuads', m.quads);
      } else {
        if (!staging || staging.length < m.quads.length) staging = new Uint8Array(m.quads.length);
        ptr = this._bytes('modelQuadsBig', staging.subarray(0, m.quads.length));
        this._sync();
        this.mem8.set(m.quads, ptr);
      }
      E.k_section_model(i, ptr, m.n, m.ao);
    }
    this.stats.models = models.length;
    this.stats.dynamic = dynamic;

    // Biome table (64-byte rows) + colormaps.
    const rows = new Uint8Array(256 * BIOME_STRIDE);
    const rdv = new DataView(rows.buffer);
    for (let id = 0; id < 256; id++) {
      const b = getBiome263(id);
      const e = (b && b.effects) || {};
      const o = id * BIOME_STRIDE;
      rdv.setFloat64(o + 0, Number((b && b.temperature) ?? 0.8), true);
      rdv.setFloat64(o + 8, Number((b && b.rainfall) ?? 0.4), true);
      rdv.setBigInt64(o + 16, BigInt(typeof e.grass_color === 'number' ? e.grass_color : -1), true);
      rdv.setBigInt64(o + 24, BigInt(typeof e.foliage_color === 'number' ? e.foliage_color : -1), true);
      rdv.setBigInt64(o + 32, BigInt(typeof e.water_color === 'number' ? e.water_color : -1), true);
      rdv.setBigInt64(o + 40, BigInt(typeof e.dry_foliage_color === 'number' ? e.dry_foliage_color : -1), true);
      rdv.setUint8(o + 48, e.grass_color_modifier === 'dark_forest' ? 1 : e.grass_color_modifier === 'swamp' ? 2 : 0);
      rdv.setUint8(o + 49, b && (b.name === 'swamp' || b.name === 'swamp_hills') ? 1 : 0);
    }
    const tablePtr = this._bytes('biomeTable', rows);
    const grass = this.env.grassPixels;
    const foliage = this.env.foliagePixels;
    const grassPtr = this._bytes('grassMap', grass && grass.length ? grass : new Uint8Array(256 * 256 * 4));
    const foliagePtr = this._bytes('foliageMap', foliage && foliage.length ? foliage : new Uint8Array(256 * 256 * 4));
    E.k_section_biome_static(tablePtr, 256, grassPtr, foliagePtr);
    E.k_section_blend_radius(1); // Mesher263 always blends a 3x3 radius-1 window.
    this._tables = { count, models: models.length };
  }

  /** Terrain batcher (`k_section_batch_build`) for the friend's batch ABI. */
  get batchSupported() {
    return typeof this.ex.k_section_batch_build === 'function'
      && typeof this.ex.k_section_batch_size === 'function';
  }

  buildBatch(blob) {
    if (!this.batchSupported || !blob || !blob.byteLength) return null;
    const E = this.ex;
    const inPtr = this._buf('batchIn', blob.byteLength);
    this._sync();
    this.mem8.set(blob, inPtr);
    const need = E.k_section_batch_size(inPtr, blob.byteLength) >>> 0;
    if (!need) return null;
    const outPtr = this._buf('batchOut', need);
    const written = E.k_section_batch_build(inPtr, blob.byteLength, outPtr, need) >>> 0;
    if (!written) return null;
    this._sync();
    const out = new Uint8Array(written);
    out.set(this.mem8.subarray(outPtr, outPtr + written));
    this.stats.batch++;
    return out;
  }

  /**
   * Build one 26.3 section. `world` is a SliceWorld263; `lod`/options follow
   * Mesher263.buildSection(world, cx, sy, cz, lod).
   * Returns { solid, cutout, translucent, vis, lod } or null for fallback.
   */
  build(mesher, world, cx, sy, cz, lod = false) {
    const st = this.stats;
    st.builds++;
    if (!this.ok) { st.fallback++; return null; }
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const sl = world.sl;
      // Tile entities need the JS mesher's dynamic model path.
      if (sl.props && sl.props.length) { st.fallback++; return null; }
      const blocksArr = world.getSectionBlocks();
      if (!blocksArr) {
        st.rust++;
        return {
          solid: new Uint8Array(0), cutout: new Uint8Array(0), translucent: new Uint8Array(0),
          vis: new Uint8Array([63, 63, 63, 63, 63, 63]), lod: !!lod,
        };
      }
      if (!this._ensureTables()) { st.fallback++; return null; }
      const E = this.ex;
      // World window 20^3 (the slice), section 16^3, origin.
      const statesPtr = this._bytes('worldStates', new Uint8Array(sl.states.buffer, sl.states.byteOffset, sl.states.byteLength));
      const lightPtr = this._bytes('worldLight', sl.light);
      E.k_section_world(statesPtr, lightPtr, WINDOW, sl.ox, sl.oy, sl.oz, 15);
      // Center 16^3 states, index (y << 8) | (z << 4) | x.
      const sec = this._section16 || (this._section16 = new Uint16Array(4096));
      const src = sl.states;
      for (let y = 0; y < 16; y++) {
        for (let z = 0; z < 16; z++) {
          const s0 = (y + MARGIN) * WINDOW * WINDOW + (z + MARGIN) * WINDOW + MARGIN;
          const d0 = (y << 8) | (z << 4);
          for (let x = 0; x < 16; x++) sec[d0 | x] = src[s0 + x];
        }
      }
      const secPtr = this._buf('section16', 8192);
      this._sync();
      this.mem8.set(new Uint8Array(sec.buffer, sec.byteOffset, 8192), secPtr);
      E.k_section_section(secPtr);
      E.k_section_origin(sl.x * 16, sl.y * 16 + MIN_Y, sl.z * 16);
      const grid = sl.biomes263 || sl.biomes;
      const idsPtr = this._bytes('biomeIds', grid);
      E.k_section_biome_ids8(idsPtr, WINDOW, 1, sl.ox, sl.oy, sl.oz);
      E.k_section_blend_radius(1);
      const opts = mesher.options || {};
      const smooth = lod ? 0 : (opts.smooth ? 1 : 0);
      E.k_section_options(smooth, opts.fancy === false ? 0 : 1, lod ? 1 : 0, 0);
      const uvs = [mesher.waterStill, mesher.waterFlow, mesher.lavaStill, mesher.lavaFlow];
      for (let i = 0; i < 4; i++) {
        const uv = uvs[i] || [0, 0, 1, 1];
        const ptr = this._buf('uv' + i, 32);
        this._sync();
        for (let k = 0; k < 4; k++) this.view.setFloat64(ptr + k * 8, uv[k], true);
        E.k_section_uv(i, ptr);
      }
      E.k_section_build(this.outPtrs, this.outCaps, this.outLens);
      this._sync();
      if (typeof E.k_section_dropped === 'function' && E.k_section_dropped() > 0) {
        const err = new Error('Rust section builder truncated a layer');
        err.truncated = true;
        throw err;
      }
      const lens = [0, 0, 0, 0, 0];
      for (let i = 0; i < 5; i++) lens[i] = this.view.getUint32(this.outLens + i * 4, true);
      const copy = (i) => {
        const arr = new Uint8Array(lens[i]);
        if (lens[i]) arr.set(this.mem8.subarray(this.outPtr[i], this.outPtr[i] + lens[i]));
        return arr;
      };
      const out = {
        solid: copy(0),
        cutout: copy(2),
        translucent: copy(3),
        lod: !!lod,
      };
      if (lens[0] + lens[1] + lens[2] + lens[3] + lens[4] === 0) {
        // JS `buildSection` returns its `empty` object (ALL_VISIBLE) when no
        // quad was emitted, before running the visibility flood fill.
        out.vis = new Uint8Array([63, 63, 63, 63, 63, 63]);
      } else {
        E.k_section_vis(this.visPtr);
        this._sync();
        const vis = new Uint8Array(6);
        vis.set(this.mem8.subarray(this.visPtr, this.visPtr + 6));
        out.vis = vis;
      }
      st.rust++;
      if (t0) st.rustMs += performance.now() - t0;
      return out;
    } catch (e) {
      if (e && e.truncated) { st.truncated++; st.fallback++; throw e; }
      st.fallback++;
      st.error = String((e && e.message) || e);
      throw e;
    }
  }
}

export default WasmSection263;
