// engine-wasm263.js — bridge for the 1.8 game engine to the Rust core:
// section mesher (mesher26_*), light flood fill (light_compute) and player
// physics / collision (physics_*).  The JS paths stay the ground truth; every
// Rust use is gated by a parity self-test or by an explicit unsupported-input
// fallback, and `?mesh=js` / `?physics=js` force the JS paths.
let DEPS = {};
export function setEngineDeps(d) { DEPS = { ...DEPS, ...d }; }

const B64 = (s) => {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export function engineFlags() {
  const q = typeof location !== 'undefined' ? location.search : '';
  return {
    meshJs: /[?&]mesh=js(?:&|$)/.test(q),
    physicsJs: /[?&]physics=js(?:&|$)/.test(q),
  };
}

// ------------------------------------------------------------------ mesh
import { grassColor, foliageColor, waterColor, biomeInfo } from '../../world/biomes.js';
import {
  blockForState, isAir263, resolveState263,
  renderStateCount263, faceMask263, shade263, renderShape263, solidRender263,
  emission263, lightOpacity263,
  grassColor263, foliageColor263, dryFoliageColor263, waterColor263,
} from '../../modules/shared.js';

function positionRandom(x, y, z) {
  const i = Math.imul(x, 3129871) ^ Math.imul(z, 116129781) ^ y;
  return (Math.imul(Math.imul(i, i), 42317861) + Math.imul(i, 11)) | 0;
}

export class WasmMesh263 {
  constructor(ex, mem, mesher) {
    this.ex = ex;
    this.mem = mem;
    this.mesher = mesher;
    this.ok = false;
    this.error = null;
    this.stats = { builds: 0, rust: 0, fallback: 0, unsafe: 0, layerFail: 0, rcFail: 0, safeCount: 0, firstUnsafe: 0, ms: 0, rustMs: 0, models: 0, dynamic: 0, error: null };
    this.tables = null;
    this.native = !!(mesher && mesher.is263);
    this._nativeReady = false;
    this._tryInit();
  }

  _allocFrom(base, end) {
    let cur = (base + 3) & ~3;
    return {
      alloc(bytes, align = 4) {
        cur = (cur + align - 1) & ~(align - 1);
        const p = cur; cur += bytes;
        if (cur > end) throw new Error('engine-wasm263: out of scratch');
        return p;
      },
    };
  }

  _tryInit() {
    try {
      const ex = this.ex;
      if (this.native) {
        if (typeof ex.mesher26_chunk !== 'function' || typeof ex.mesher26_setup !== 'function') {
          this.error = 'mesher26 exports missing'; return;
        }
        // Native tables are built lazily on the first 26.3 build so legacy
        // worlds and the page boot do not pay for the whole state table.
        this.ok = true;
        return;
      }
      if (typeof ex.mesher26_chunk !== 'function' || typeof ex.mesher26_setup !== 'function' ||
          typeof ex.mesher18_chunk !== 'function' || typeof ex.mesher18_set_mode !== 'function') {
        this.error = 'mesher18 exports missing'; return;
      }
      this._buildTables(this.mesher);
      this.ok = true;
    } catch (e) {
      this.error = String((e && e.message) || e);
      this.ok = false;
    }
  }

  _buildTables(mesher) {
    const { blocks, resolveState } = DEPS;
    if (!blocks || !resolveState) throw new Error('engine deps missing (mesh)');
    const ex = this.ex, mem = this.mem;
    const store = mesher.store;
    const n = 65536;
    let base = 4 * 1024 * 1024, end = 31 * 1024 * 1024;
    if (typeof ex.mesher26_scratch_ptr === 'function') {
      base = ex.mesher26_scratch_ptr(); end = base + ex.mesher26_scratch_len();
    }
    const OUT_VERTS = 65536, OUT_CAP = OUT_VERTS * 20;
    const a = this._allocFrom(base, end);
    const solidPtr = a.alloc(OUT_CAP, 4), cutoutPtr = a.alloc(OUT_CAP, 4), transPtr = a.alloc(OUT_CAP, 4);
    const visPtr = a.alloc(6), countsPtr = a.alloc(12, 4);
    const statesPtr = a.alloc(8000 * 2, 2), lightPtr = a.alloc(8000), biomesPtr = a.alloc(400);
    const grassPtr = a.alloc(20 * 400 * 4, 4), foliagePtr = a.alloc(20 * 400 * 4, 4),
      dryPtr = a.alloc(400 * 4, 4), waterPtr = a.alloc(400 * 4, 4);
    const overridesPtr = a.alloc(4096 * 4, 4);
    const t = this._allocFrom(a.alloc(0), end);
    const put = (arr, Type, align) => {
      const p = t.alloc(arr.length * arr.BYTES_PER_ELEMENT, align);
      new Type(mem.buffer, p, arr.length).set(arr);
      return p;
    };

    const faceMask = new Uint8Array(n), shade = new Float32Array(n), renderShape = new Uint8Array(n);
    const solidRender = new Uint8Array(n), emission = new Uint8Array(n), fluidKind = new Uint8Array(n);
    const fluidLevel = new Uint8Array(n), fluidSource = new Uint8Array(n), opaqueLight = new Uint8Array(n);
    const sameStateCull = new Uint8Array(n), tintKind = new Uint8Array(n), tintColor = new Uint32Array(n);
    const offsetType = new Uint8Array(n), offsetH = new Float32Array(n), offsetV = new Float32Array(n);
    const modelIndex = new Int32Array(n).fill(-1);
    const dynamicMask = new Uint8Array(n);
    const modelRecs = [], variantRecs = [], quadData = [];
    const SAME_STATE_CULL = new Set(['glass', 'stained_glass', 'ice', 'slime', 'portal']);
    const OFFSET_TYPES = { yellow_flower: [1, 0.25, 0], red_flower: [1, 0.25, 0], tallgrass: [2, 0.25, 0.2], double_plant: [1, 0.25, 0] };
    let staticModels = 0, dynamicStates = 0;

    const pushQuads = (baked, translucent) => {
      const qoff = quadData.length / 25;
      let cnt = 0;
      for (const q of baked.quads) {
        for (let i = 0; i < 12; i++) quadData.push(q.pos[i]);
        for (let i = 0; i < 8; i++) quadData.push(q.uv[i]);
        const layer = translucent ? 2 : (q.alpha ? 1 : 0);
        quadData.push(q.dir, q.cull, layer, q.tint ?? -1, q.shade ? 1 : 0);
        cnt++;
      }
      return { qoff, cnt };
    };

    shade[0] = 1;
    for (let id = 1; id < blocks.length; id++) {
      const b = blocks[id];
      if (!b) continue;
      const baseState = id << 4;
      const isLiquid = !!b.isLiquid;
      const liquidKind = isLiquid ? (b.isLava ? 2 : 1) : 0;
      const opaque = !!b.opaque;
      const fullBox = b.boundingBox === 'block' && b.id !== 0;
      let tk = 0, tc = 0xffffff;
      const name = b.name;
      if (['grass', 'tallgrass', 'reeds', 'double_plant'].includes(name)) tk = 1;
      else if (name === 'leaves2' || name === 'vine') tk = 3;
      else if (name === 'waterlily') { tk = 4; tc = 0x208030; }
      for (let meta = 0; meta < 16; meta++) {
        const state = baseState | meta;
        faceMask[state] = opaque ? 63 : 0;
        shade[state] = b.aoLight === undefined ? 1 : b.aoLight;
        renderShape[state] = (b.hasModel && !isLiquid) ? 2 : 0;
        solidRender[state] = fullBox ? 1 : 0;
        emission[state] = b.emitLight || 0;
        fluidKind[state] = liquidKind;
        fluidLevel[state] = meta;
        fluidSource[state] = isLiquid ? 1 : 0;
        opaqueLight[state] = opaque ? 1 : 0;
        sameStateCull[state] = SAME_STATE_CULL.has(name) ? 1 : 0;
        let kind = 0, color = 0xffffff;
        if (tk === 1) kind = 1;
        else if (tk === 3) kind = 3;
        else if (name === 'leaves') {
          const t = meta & 3;
          if (t === 1) { kind = 4; color = 0x619961; }
          else if (t === 2) { kind = 4; color = 0x80a755; }
          else kind = 3;
        } else if (name === 'pumpkin_stem' || name === 'melon_stem') {
          const age = meta & 7;
          kind = 4; color = ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4);
        } else if (name === 'redstone_wire') {
          const f = meta / 15;
          let r = f * 0.6 + 0.4; if (meta === 0) r = 0.3;
          const g = Math.max(0, f * f * 0.7 - 0.5);
          const bl = Math.max(0, f * f * 0.6 - 0.7);
          kind = 4; color = ((r * 255) << 16) | ((g * 255) << 8) | (bl * 255);
        } else if (name === 'waterlily') { kind = 4; color = 0x208030; }
        tintKind[state] = kind;
        tintColor[state] = color >>> 0;
        const off = OFFSET_TYPES[name];
        if (off) { offsetType[state] = off[0]; offsetH[state] = off[1]; offsetV[state] = off[2]; }
      }
      if (isLiquid || !b.hasModel) continue;
      for (let meta = 0; meta < 16; meta++) {
        const state = baseState | meta;
        let reads = 0;
        let rs = null;
        try { rs = resolveState(state, () => { reads++; return 0; }, 0, 0, 0); } catch { rs = null; }
        if (!rs) continue;
        const file0 = store.resolveFile(rs.file);
        const bs0 = store.blockstates[file0];
        const isDyn = reads > 0 || (bs0 && bs0.multipart);
        if (isDyn) { dynamicMask[state] = 1; dynamicStates++; continue; }
        const bs = bs0;
        if (!bs) continue;
        const v = store.findVariant(file0, rs.props, rs.variant);
        if (!v) continue;
        const list = Array.isArray(v) ? v : [v];
        const voff = variantRecs.length / 4;
        let vcount = 0;
        for (let vi = 0; vi < list.length; vi++) {
          let baked;
          try { baked = store.bakeVariant(rs.file, rs.props, rs.variant, vi); } catch { baked = null; }
          if (!baked || !baked.quads || !baked.quads.length) continue;
          const { qoff, cnt } = pushQuads(baked, !!b.translucent);
          if (!cnt) continue;
          variantRecs.push(Array.isArray(v) ? (list[vi].weight || 1) : 1, qoff, cnt, baked.ao ? 1 : 0);
          vcount++;
        }
        if (!vcount) continue;
        modelIndex[state] = modelRecs.length / 2;
        modelRecs.push(vcount, voff);
        staticModels++;
      }
    }

    const modelsCap = modelRecs.length / 2 + 8192;
    const variantsCap = variantRecs.length / 4 + 16384;
    const quadsCap = quadData.length / 25 + 40000;
    const faceMaskPtr = put(faceMask, Uint8Array, 1), shadePtr = put(shade, Float32Array, 4);
    const renderShapePtr = put(renderShape, Uint8Array, 1), solidRenderPtr = put(solidRender, Uint8Array, 1);
    const emissionPtr = put(emission, Uint8Array, 1), fluidKindPtr = put(fluidKind, Uint8Array, 1);
    const fluidLevelPtr = put(fluidLevel, Uint8Array, 1), fluidSourcePtr = put(fluidSource, Uint8Array, 1);
    const opaqueLightPtr = put(opaqueLight, Uint8Array, 1), sameStateCullPtr = put(sameStateCull, Uint8Array, 1);
    const tintKindPtr = put(tintKind, Uint8Array, 1), tintColorPtr = put(tintColor, Uint32Array, 4);
    const offsetTypePtr = put(offsetType, Uint8Array, 1), offsetHPtr = put(offsetH, Float32Array, 4);
    const offsetVPtr = put(offsetV, Float32Array, 4), modelIndexPtr = put(modelIndex, Int32Array, 4);
    const modelsPtr = t.alloc(modelsCap * 2 * 4, 4);
    const variantsPtr = t.alloc(variantsCap * 4 * 4, 4);
    const quadsPtr = t.alloc(quadsCap * 25 * 4, 4);
    new Uint32Array(mem.buffer, modelsPtr, modelsCap * 2).fill(0);
    new Uint32Array(mem.buffer, variantsPtr, variantsCap * 4).fill(0);
    new Float32Array(mem.buffer, quadsPtr, quadsCap * 25).fill(0);
    new Uint32Array(mem.buffer, modelsPtr, modelRecs.length).set(modelRecs);
    new Uint32Array(mem.buffer, variantsPtr, variantRecs.length).set(variantRecs);
    new Float32Array(mem.buffer, quadsPtr, quadData.length).set(quadData);
    const waterUV = mesher.waterStill || [0, 0, 1, 1];
    const waterFlowUV = mesher.waterFlow || [0, 0, 1, 1];
    const lavaStillUV = mesher.lavaStill || [0, 0, 1, 1];
    const lavaFlowUV = mesher.lavaFlow || [0, 0, 1, 1];
    const uvPtr = (arr) => put(Float32Array.from(arr), Float32Array, 4);
    const waterStillPtr = uvPtr(waterUV), waterFlowPtr = uvPtr(waterFlowUV);
    const lavaStillPtr = uvPtr(lavaStillUV), lavaFlowPtr = uvPtr(lavaFlowUV);
    const rc = ex.mesher26_setup(n, faceMaskPtr, shadePtr, renderShapePtr, solidRenderPtr, emissionPtr,
      fluidKindPtr, fluidLevelPtr, fluidSourcePtr, opaqueLightPtr, sameStateCullPtr,
      tintKindPtr, tintColorPtr, offsetTypePtr, offsetHPtr, offsetVPtr,
      modelIndexPtr, modelsPtr, variantsPtr, quadsPtr,
      waterStillPtr, waterFlowPtr, lavaStillPtr, lavaFlowPtr,
      modelRecs.length / 2, variantRecs.length / 4, quadData.length / 25);
    if (rc !== 0) throw new Error('mesher26_setup failed ' + rc);
    ex.mesher18_set_mode(mesher.waterVisualState | 0, grassPtr, foliagePtr);
    ex.mesher18_set_counts(modelRecs.length / 2, variantRecs.length / 4, quadData.length / 25);
    this.memLayout = {
      solidPtr, cutoutPtr, transPtr, visPtr, countsPtr, statesPtr, lightPtr, biomesPtr,
      grassPtr, foliagePtr, dryPtr, waterPtr, overridesPtr, OUT_VERTS,
      modelsPtr, variantsPtr, quadsPtr, modelsCap, variantsCap, quadsCap,
    };
    this.safe = new Uint8Array(n);
    this.safe.fill(1);
    this.safeCount = 0;
    for (let i = 0; i < n; i++) if (this.safe[i]) this.safeCount++;
    this.dynamicMask = dynamicMask;
    this.dynModels = new Map();
    this.modelCount = modelRecs.length / 2;
    this.variantCount = variantRecs.length / 4;
    this.quadCount = quadData.length / 25;
    this.stats.models = staticModels;
    this.stats.dynamicStates = dynamicStates;
    this.tintKind = tintKind;
    // Cache key includes y over the full -64..319 range plus the 2-block slice
    // margin (-66..321), so negative and high sections never read stale slots.
    this.grassCache = new Int32Array(256 * 388); this.grassCache.fill(-1);
    this.foliageCache = new Int32Array(256 * 388); this.foliageCache.fill(-1);
    this.waterCache = new Int32Array(256); this.waterCache.fill(-1);
  }

  _addDynamicModel(baked, translucent) {
    const m = this.memLayout, mem = this.mem;
    if (!baked || !baked.quads || !baked.quads.length) return -1;
    const cached = this.dynModels.get(baked);
    if (cached !== undefined) return cached;
    if (this.modelCount >= m.modelsCap || this.variantCount >= m.variantsCap || this.quadCount + baked.quads.length > m.quadsCap) return -1;
    const mi = this.modelCount++;
    const voff = this.variantCount++;
    const qoff = this.quadCount;
    const qcount = baked.quads.length;
    this.quadCount += qcount;
    const u32 = new Uint32Array(mem.buffer), f32 = new Float32Array(mem.buffer);
    u32[(m.modelsPtr >> 2) + mi * 2] = 1;
    u32[(m.modelsPtr >> 2) + mi * 2 + 1] = voff;
    u32[(m.variantsPtr >> 2) + voff * 4] = 1;
    u32[(m.variantsPtr >> 2) + voff * 4 + 1] = qoff;
    u32[(m.variantsPtr >> 2) + voff * 4 + 2] = qcount;
    u32[(m.variantsPtr >> 2) + voff * 4 + 3] = baked.ao ? 1 : 0;
    let qi = (m.quadsPtr >> 2) + qoff * 25;
    for (const q of baked.quads) {
      for (let i = 0; i < 12; i++) f32[qi++] = q.pos[i];
      for (let i = 0; i < 8; i++) f32[qi++] = q.uv[i];
      f32[qi++] = q.dir; f32[qi++] = q.cull;
      f32[qi++] = translucent ? 2 : (q.alpha ? 1 : 0);
      f32[qi++] = q.tint ?? -1; f32[qi++] = q.shade ? 1 : 0;
    }
    this.dynModels.set(baked, mi);
    this.ex.mesher18_set_counts(this.modelCount, this.variantCount, this.quadCount);
    return mi;
  }

  // ---- native 26.3 tables (global state ids 0..35722) ---------------------
  // Dense per-state tables for mesher26_*; model quads are shared between
  // states that resolve to the same baked geometry so all 35,723 states fit in
  // the core scratch area. Falls back to the JS Mesher263 when they do not.
  _ensureNativeTables() {
    if (this._nativeReady) return true;
    if (!this.ok) return false;
    try {
      this._buildNativeTables(this.mesher);
      this._nativeReady = true;
      return true;
    } catch (e) {
      this.error = String((e && e.message) || e);
      this.stats.error = this.error;
      this.ok = false;
      return false;
    }
  }

  _buildNativeTables(mesher) {
    const ex = this.ex, mem = this.mem;
    const store = mesher.store;
    if (!store || typeof store.bakeModel !== 'function') throw new Error('native mesh: model store missing');
    const statesData = mesher.statesData;
    const n = renderStateCount263();
    if (!n || !statesData) throw new Error('native mesh: 26.3 state tables missing');
    let base = 4 * 1024 * 1024, end = 31 * 1024 * 1024;
    if (typeof ex.mesher26_scratch_ptr === 'function') {
      base = ex.mesher26_scratch_ptr(); end = base + ex.mesher26_scratch_len();
    }
    const OUT_VERTS = 65536, OUT_CAP = OUT_VERTS * 20;
    const a = this._allocFrom(base, end);
    const solidPtr = a.alloc(OUT_CAP, 4), cutoutPtr = a.alloc(OUT_CAP, 4), transPtr = a.alloc(OUT_CAP, 4);
    const visPtr = a.alloc(6), countsPtr = a.alloc(12, 4);
    const statesPtr = a.alloc(8000 * 2, 2), lightPtr = a.alloc(8000), biomesPtr = a.alloc(400);
    const grassPtr = a.alloc(20 * 400 * 4, 4), foliagePtr = a.alloc(20 * 400 * 4, 4),
      dryPtr = a.alloc(400 * 4, 4), waterPtr = a.alloc(400 * 4, 4);
    const t = this._allocFrom(a.alloc(0), end);
    const put = (arr, Type, align) => {
      const p = t.alloc(arr.length * arr.BYTES_PER_ELEMENT, align);
      new Type(mem.buffer, p, arr.length).set(arr);
      return p;
    };

    const faceMask = new Uint8Array(n), shade = new Float32Array(n), renderShape = new Uint8Array(n);
    const solidRender = new Uint8Array(n), emission = new Uint8Array(n), fluidKind = new Uint8Array(n);
    const fluidLevel = new Uint8Array(n), fluidSource = new Uint8Array(n), opaqueLight = new Uint8Array(n);
    const sameStateCull = new Uint8Array(n), tintKind = new Uint8Array(n), tintColor = new Uint32Array(n);
    const offsetType = new Uint8Array(n), offsetH = new Float32Array(n), offsetV = new Float32Array(n);
    const modelIndex = new Int32Array(n).fill(-1);
    const modelRecs = [], variantRecs = [], quadData = [];
    const SAME_STATE_CULL = new Set([
      'glass', 'tinted_glass', 'ice', 'frosted_ice', 'slime_block', 'honey_block',
      'white_stained_glass', 'orange_stained_glass', 'magenta_stained_glass', 'light_blue_stained_glass',
      'yellow_stained_glass', 'lime_stained_glass', 'pink_stained_glass', 'gray_stained_glass',
      'light_gray_stained_glass', 'cyan_stained_glass', 'purple_stained_glass', 'blue_stained_glass',
      'brown_stained_glass', 'green_stained_glass', 'red_stained_glass', 'black_stained_glass',
    ]);
    const GRASS_TINT = new Set([
      'grass_block', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'sugar_cane',
      'potted_fern', 'potted_short_grass',
    ]);
    const DRY_GRASS_TINT = new Set(['short_dry_grass', 'tall_dry_grass']);
    const tintKindColor = (state) => {
      const info = mesher.info(state);
      const name = info.name;
      if (GRASS_TINT.has(name)) return [1, 0xffffff];
      if (DRY_GRASS_TINT.has(name)) return [2, 0xffffff];
      if (name.endsWith('_leaves')) {
        if (name === 'spruce_leaves') return [4, 0x619961];
        if (name === 'birch_leaves') return [4, 0x80a755];
        return [3, 0xffffff];
      }
      if (name === 'vine') return [3, 0xffffff];
      if (name === 'lily_pad') return [4, 0x208030];
      if (name === 'water_cauldron') return [5, 0xffffff];
      if (name === 'pumpkin_stem' || name === 'melon_stem'
        || name === 'attached_pumpkin_stem' || name === 'attached_melon_stem') {
        const age = Math.max(0, Math.min(7, Number(info.combo.age || 0)));
        return [4, ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4)];
      }
      if (name === 'redstone_wire') {
        const power = Math.max(0, Math.min(15, Number(info.combo.power || 0)));
        const f = power / 15;
        const r = f * 0.6 + 0.4;
        const g = Math.max(0, f * f * 0.7 - 0.5);
        const bl = Math.max(0, f * f * 0.6 - 0.7);
        return [4, ((r * 255) << 16) | ((g * 255) << 8) | (bl * 255)];
      }
      return [0, 0xffffff];
    };

    // Shared quad storage: regular variants reuse the ModelStore's cached baked
    // object; multipart merges are interned by their exact quad signature.
    const bakedQuads = new Map(), geomQuads = new Map();
    const pushQuads = (qd, qoff) => {
      for (const q of qd.quads) {
        for (let i = 0; i < 12; i++) quadData.push(q.pos[i]);
        for (let i = 0; i < 8; i++) quadData.push(q.uv[i]);
        quadData.push(q.dir, q.cull, q.layer ?? (q.alpha ? 1 : 0), q.tint ?? -1, q.shade ? 1 : 0);
      }
      return { qoff, qcount: qd.quads.length };
    };
    const getQuads = (baked, geomKey) => {
      if (geomKey !== null) {
        let hit = geomQuads.get(geomKey);
        if (hit) return hit;
        hit = pushQuads(baked, quadData.length / 25);
        geomQuads.set(geomKey, hit);
        return hit;
      }
      let hit = bakedQuads.get(baked);
      if (hit) return hit;
      hit = pushQuads(baked, quadData.length / 25);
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
    const addVariant = (baked, weight, geomKey) => {
      const { qoff, qcount } = getQuads(baked, geomKey);
      variantRecs.push(weight, qoff, qcount, baked.ao ? 1 : 0);
    };

    shade[0] = 1; // air: full AO strength, like the JS faceCorners path
    for (let state = 1; state < n; state++) {
      faceMask[state] = faceMask263(state);
      shade[state] = shade263(state);
      renderShape[state] = renderShape263(state);
      solidRender[state] = solidRender263(state) ? 1 : 0;
      emission[state] = emission263(state);
      fluidKind[state] = mesher.fluidKind(state);
      fluidLevel[state] = mesher.fluidLevel(state);
      const info = mesher.info(state);
      fluidSource[state] = info.water || info.lava ? 1 : 0;
      opaqueLight[state] = mesher.opaqueLight[state];
      const b = blockForState(state);
      sameStateCull[state] = (b && SAME_STATE_CULL.has(b.name) ? 1 : 0) | (b && b.name.endsWith('_leaves') ? 2 : 0);
      const [tk, tc] = tintKindColor(state);
      tintKind[state] = tk;
      tintColor[state] = tc >>> 0;
      if (info.offset) {
        offsetType[state] = info.offset.type | 0;
        offsetH[state] = info.offset.horizontal || 0;
        offsetV[state] = info.offset.vertical || 0;
      }

      const rs = resolveState263(statesData, store.blockstates, state);
      if (!rs) continue;
      const file = store.resolveFile ? store.resolveFile(rs.file) : rs.file;
      const bs = store.blockstates[file];
      if (!bs) continue;
      const voff = variantRecs.length / 4;
      let vcount = 0;
      if (bs.multipart) {
        const a2 = store.aliasState ? store.aliasState(file, rs.props, rs.variant) : { props: rs.props };
        const m = store.bakeMultipartMerged ? store.bakeMultipartMerged(file, a2.props, 0) : null;
        if (m && m.quads.length) { addVariant(m, 1, geomSig(m)); vcount++; }
      } else {
        const v = store.findVariant(file, rs.props, rs.variant);
        if (Array.isArray(v)) {
          for (const e of v) {
            const m = store.bakeModel(e.model, e.x || 0, e.y || 0, !!e.uvlock);
            if (m && m.quads.length) { addVariant(m, e.weight || 1, null); vcount++; }
          }
        } else if (v) {
          const m = store.bakeModel(v.model, v.x || 0, v.y || 0, !!v.uvlock);
          if (m && m.quads.length) { addVariant(m, 1, null); vcount++; }
        }
      }
      if (vcount) {
        modelIndex[state] = modelRecs.length / 2;
        modelRecs.push(vcount, voff);
      }
    }

    const faceMaskPtr = put(faceMask, Uint8Array, 1), shadePtr = put(shade, Float32Array, 4);
    const renderShapePtr = put(renderShape, Uint8Array, 1), solidRenderPtr = put(solidRender, Uint8Array, 1);
    const emissionPtr = put(emission, Uint8Array, 1), fluidKindPtr = put(fluidKind, Uint8Array, 1);
    const fluidLevelPtr = put(fluidLevel, Uint8Array, 1), fluidSourcePtr = put(fluidSource, Uint8Array, 1);
    const opaqueLightPtr = put(opaqueLight, Uint8Array, 1), sameStateCullPtr = put(sameStateCull, Uint8Array, 1);
    const tintKindPtr = put(tintKind, Uint8Array, 1), tintColorPtr = put(tintColor, Uint32Array, 4);
    const offsetTypePtr = put(offsetType, Uint8Array, 1), offsetHPtr = put(offsetH, Float32Array, 4);
    const offsetVPtr = put(offsetV, Float32Array, 4), modelIndexPtr = put(modelIndex, Int32Array, 4);
    const modelsPtr = put(Uint32Array.from(modelRecs), Uint32Array, 4);
    const variantsPtr = put(Uint32Array.from(variantRecs), Uint32Array, 4);
    const quadsPtr = put(Float32Array.from(quadData), Float32Array, 4);
    const uvPtr = (arr) => put(Float32Array.from(arr || [0, 0, 1, 1]), Float32Array, 4);
    const waterStillPtr = uvPtr(mesher.waterStill), waterFlowPtr = uvPtr(mesher.waterFlow);
    const lavaStillPtr = uvPtr(mesher.lavaStill), lavaFlowPtr = uvPtr(mesher.lavaFlow);
    const rc = ex.mesher26_setup(n, faceMaskPtr, shadePtr, renderShapePtr, solidRenderPtr, emissionPtr,
      fluidKindPtr, fluidLevelPtr, fluidSourcePtr, opaqueLightPtr, sameStateCullPtr,
      tintKindPtr, tintColorPtr, offsetTypePtr, offsetHPtr, offsetVPtr,
      modelIndexPtr, modelsPtr, variantsPtr, quadsPtr,
      waterStillPtr, waterFlowPtr, lavaStillPtr, lavaFlowPtr,
      modelRecs.length / 2, variantRecs.length / 4, quadData.length / 25);
    if (rc !== 0) throw new Error('mesher26_setup failed ' + rc);
    this.memLayout = {
      solidPtr, cutoutPtr, transPtr, visPtr, countsPtr, statesPtr, lightPtr, biomesPtr,
      grassPtr, foliagePtr, dryPtr, waterPtr, OUT_VERTS,
      tintKindPtr, tintColorPtr, modelIndexPtr, modelsPtr, variantsPtr, quadsPtr, stateCount: n,
    };
    this.modelCount = modelRecs.length / 2;
    this.variantCount = variantRecs.length / 4;
    this.quadCount = quadData.length / 25;
    this.stats.models = this.modelCount;
    this.stats.nativeTables = this.quadCount;
  }

  build(mesher, world, cx, sy, cz) {
    if (this.native) return this._buildNative(mesher, world, cx, sy, cz);
    const st = this.stats;
    const blocks = DEPS.blocks;
    mesher.world = world;
    st.builds++;
    if (!this.ok) { st.fallback++; return null; }
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const blocksArr = world.getSectionBlocks();
      if (!blocksArr) { st.rust++; return null; }
      const sl = world.sl;
      const m = this.memLayout, mem = this.mem;
      const u8 = new Uint8Array(mem.buffer), u16 = new Uint16Array(mem.buffer),
        u32 = new Uint32Array(mem.buffer), i32 = new Int32Array(mem.buffer);
      u16.set(sl.states, m.statesPtr >> 1);
      u8.set(sl.light, m.lightPtr);
      u8.set(sl.biomes, m.biomesPtr);
      // Dynamic blocks in the center section: resolve at world position.
      // The same scan records which biome tint grids this section needs.
      const tkArr = this.tintKind;
      const dm = this.dynamicMask;
      const usedDyn = [];
      let needGrass = false, needFoliage = false, needWater = false;
      for (let i = 0; i < 4096; i++) {
        const s = blocksArr[i];
        if (s === 0) continue;
        if (!this.safe[s]) { st.fallback++; st.unsafe++; st.firstUnsafe = s; st.safeCount = this.safeCount; return null; }
        if (dm[s]) usedDyn.push(i);
        const tk = tkArr[s];
        if (tk === 1) needGrass = true;
        else if (tk === 3) needFoliage = true;
        const id = s >> 4;
        if (id === 8 || id === 9 || id === 10 || id === 11) needWater = true;
      }
      // Biome tint grids: grass/foliage per y (20 layers), water per cell.
      // Skipped entirely for sections with no tinted state; non-swamp biome
      // colours are cached per (biome, y) across sections.
      if (needGrass || needFoliage) {
        const gcache = this.grassCache, fcache = this.foliageCache;
        for (let ly = 0; ly < 20; ly++) {
          const y = sl.oy + ly;
          const yk = y + 66;
          const row = ly * 400;
          for (let lz = 0; lz < 20; lz++) {
            const z = sl.oz + lz;
            for (let lx = 0; lx < 20; lx++) {
              const x = sl.ox + lx;
              const b = sl.biomes[lz * 20 + lx];
              const i = row + lz * 20 + lx;
              if (needGrass) {
                let c;
                const ck = b * 388 + yk;
                if (biomeInfo(b).name === 'swamp') c = grassColor(b, y, x, z);
                else { c = gcache[ck]; if (c === -1) { c = grassColor(b, y, 0, 0); gcache[ck] = c; } }
                u32[(m.grassPtr >> 2) + i] = c >>> 0;
              }
              if (needFoliage) {
                const ck = b * 388 + yk;
                let c = fcache[ck];
                if (c === -1) { c = foliageColor(b, y); fcache[ck] = c; }
                u32[(m.foliagePtr >> 2) + i] = c >>> 0;
              }
            }
          }
        }
      }
      if (needWater) {
        const wcache = this.waterCache;
        for (let lz = 0; lz < 20; lz++) {
          for (let lx = 0; lx < 20; lx++) {
            const i = lz * 20 + lx;
            const b = sl.biomes[i];
            let c = wcache[b];
            if (c === -1) { c = waterColor(b); wcache[b] = c; }
            u32[(m.waterPtr >> 2) + i] = c >>> 0;
          }
        }
      }
      // Dynamic / tile-property model overrides for this section.
      const ov = i32.subarray(m.overridesPtr >> 2, (m.overridesPtr >> 2) + 4096);
      let hasOverride = false;
      const props = sl.props;
      if (props && props.length) {
        ov.fill(-1);
        hasOverride = true;
        for (const [px, py, pz, pv] of props) {
          const lx = px & 15, lz = pz & 15, ly = py - (sl.oy + 2);
          if (ly < 0 || ly > 15) continue;
          const idx = (ly << 8) | (lz << 4) | lx;
          const state = blocksArr[idx];
          const b = blocks[state >> 4];
          const baked = mesher.getModel(state, px, py, pz);
          const mi = this._addDynamicModel(baked, !!(b && b.translucent));
          if (mi >= 0) ov[idx] = mi;
        }
      }
      if (usedDyn.length) {
        st.dynamic += usedDyn.length;
        if (!hasOverride) { ov.fill(-1); hasOverride = true; }
        const bx0 = sl.ox + 2, by0 = sl.oy + 2, bz0 = sl.oz + 2;
        for (const idx of usedDyn) {
          const lx = idx & 15, lz = (idx >> 4) & 15, ly = idx >> 8;
          const x = bx0 + lx, y = by0 + ly, z = bz0 + lz;
          const state = blocksArr[idx];
          const b = blocks[state >> 4];
          const baked = mesher.getModel(state, x, y, z);
          const mi = this._addDynamicModel(baked, !!(b && b.translucent));
          if (mi >= 0) ov[idx] = mi;
        }
      }
      const rc = this.ex.mesher18_chunk(m.statesPtr, m.lightPtr, m.biomesPtr,
        m.grassPtr, m.foliagePtr, m.dryPtr, m.waterPtr,
        sl.ox, sl.oy, sl.oz,
        m.solidPtr, m.OUT_VERTS, m.cutoutPtr, m.OUT_VERTS, m.transPtr, m.OUT_VERTS,
        m.visPtr, m.countsPtr,
        hasOverride ? m.overridesPtr : 0);
      const counts = new Uint32Array(mem.buffer, m.countsPtr, 3);
      if (rc !== 0) { st.fallback++; st.rcFail++; return null; }
      const ns = counts[0], nc = counts[1], nt = counts[2];
      if (ns + nc + nt === 0) { st.rust++; if (t0) st.rustMs += performance.now() - t0; return { solid: new Uint8Array(0), cutout: new Uint8Array(0), translucent: new Uint8Array(0), vis: new Uint8Array(mem.buffer, m.visPtr, 6).slice(), lod: !!mesher.options.lod }; }
      let solid = new Uint8Array(mem.buffer, m.solidPtr, ns * 20).slice();
      let cutout = new Uint8Array(mem.buffer, m.cutoutPtr, nc * 20).slice();
      const translucent = new Uint8Array(mem.buffer, m.transPtr, nt * 20).slice();
      if (mesher.options.fancy && solid.length && cutout.length) {
        const merged = new Uint8Array(solid.length + cutout.length);
        merged.set(solid, 0); merged.set(cutout, solid.length);
        cutout = merged; solid = new Uint8Array(0);
      }
      const vis = new Uint8Array(mem.buffer, m.visPtr, 6).slice();
      st.rust++;
      if (t0) st.rustMs += performance.now() - t0;
      return { solid, cutout, translucent, vis, lod: !!mesher.options.lod };
    } catch (e) {
      st.fallback++;
      st.error = String((e && e.message) || e);
      return null;
    }
  }

  // 26.3 section build: native global state ids + Rust mesher26_chunk.
  _buildNative(mesher, world, cx, sy, cz) {
    const st = this.stats;
    mesher.world = world;
    st.builds++;
    if (!this.ok) { st.fallback++; return null; }
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const blocksArr = world.getSectionBlocks();
      if (!blocksArr) {
        st.rust++;
        return { solid: new Uint8Array(0), cutout: new Uint8Array(0), translucent: new Uint8Array(0),
          vis: new Uint8Array([63, 63, 63, 63, 63, 63]), lod: !!mesher.options.lod };
      }
      const sl = world.sl;
      // Native 26.3 biome columns drive the 26.3 tints; a slice without them
      // (mixed/legacy columns) keeps the 1.8 palette as fallback.
      const nativeBiomes = sl.biomes263 || null;
      // Tile properties (signs, chests, flower pots) need the JS mesher's
      // dynamic model override path; return null so MeshService uses it.
      if (sl.props && sl.props.length) { st.fallback++; return null; }
      if (!this._ensureNativeTables()) { st.fallback++; return null; }
      const m = this.memLayout, mem = this.mem;
      const u8 = new Uint8Array(mem.buffer), u16 = new Uint16Array(mem.buffer), u32 = new Uint32Array(mem.buffer);
      u16.set(sl.states, m.statesPtr >> 1);
      u8.set(sl.light, m.lightPtr);
      u8.set(nativeBiomes || sl.biomes, m.biomesPtr);
      const grass = new Uint32Array(400), foliage = new Uint32Array(400);
      const dry = new Uint32Array(400), water = new Uint32Array(400);
      for (let lz = 0; lz < 20; lz++) for (let lx = 0; lx < 20; lx++) {
        const i = lz * 20 + lx;
        const b = nativeBiomes ? nativeBiomes[i] : sl.biomes[i];
        const x = sl.ox + lx, z = sl.oz + lz;
        if (nativeBiomes) {
          grass[i] = grassColor263(b, x, z) >>> 0;
          foliage[i] = foliageColor263(b) >>> 0;
          dry[i] = dryFoliageColor263(b) >>> 0;
          water[i] = waterColor263(b) >>> 0;
        } else {
          grass[i] = grassColor(b, sl.oy + 8, x, z) >>> 0;
          foliage[i] = foliageColor(b, sl.oy + 8) >>> 0;
          dry[i] = foliageColor(b, sl.oy + 8) >>> 0;
          water[i] = waterColor(b) >>> 0;
        }
      }
      u32.set(grass, m.grassPtr >> 2);
      u32.set(foliage, m.foliagePtr >> 2);
      u32.set(dry, m.dryPtr >> 2);
      u32.set(water, m.waterPtr >> 2);
      if (typeof this.ex.mesher26_set_fancy === 'function') this.ex.mesher26_set_fancy(mesher.options.fancy === false ? 0 : 1);
      const rc = this.ex.mesher26_chunk(m.statesPtr, m.lightPtr, m.biomesPtr,
        m.grassPtr, m.foliagePtr, m.dryPtr, m.waterPtr,
        sl.ox, sl.oy, sl.oz,
        m.solidPtr, m.OUT_VERTS, m.cutoutPtr, m.OUT_VERTS, m.transPtr, m.OUT_VERTS,
        m.visPtr, m.countsPtr);
      const counts = new Uint32Array(mem.buffer, m.countsPtr, 3);
      if (rc !== 0) { st.fallback++; st.rcFail++; return null; }
      const ns = counts[0], nc = counts[1], nt = counts[2];
      const vis = new Uint8Array(mem.buffer, m.visPtr, 6).slice();
      if (ns + nc + nt === 0) {
        st.rust++;
        if (t0) st.rustMs += performance.now() - t0;
        return { solid: new Uint8Array(0), cutout: new Uint8Array(0), translucent: new Uint8Array(0), vis, lod: !!mesher.options.lod };
      }
      const solid = new Uint8Array(mem.buffer, m.solidPtr, ns * 20).slice();
      const cutout = new Uint8Array(mem.buffer, m.cutoutPtr, nc * 20).slice();
      const translucent = new Uint8Array(mem.buffer, m.transPtr, nt * 20).slice();
      st.rust++;
      if (t0) st.rustMs += performance.now() - t0;
      return { solid, cutout, translucent, vis, lod: !!mesher.options.lod };
    } catch (e) {
      st.fallback++;
      st.error = String((e && e.message) || e);
      return null;
    }
  }
}

// ------------------------------------------------------------------ light
// Dense per-state light tables for the native 26.3 palette: index = global
// state id, values = 26.3 light opacity / emission (0..15). Same shape the
// Rust light_compute kernel wants.
export function nativeLightTables263() {
  const n = renderStateCount263();
  const filter = new Uint8Array(65536), emit = new Uint8Array(65536);
  for (let s = 0; s < n; s++) {
    filter[s] = lightOpacity263(s) & 255;
    emit[s] = emission263(s) & 255;
  }
  return { filter, emit, stateCount: n };
}

export class WasmLight263 {
  constructor(ex, mem) {
    this.ex = ex; this.mem = mem; this.ok = false; this.error = null;
    this.stats = (typeof globalThis !== 'undefined' && (globalThis.__mcLightStats || (globalThis.__mcLightStats = { chunks: 0, rust: 0, fallback: 0, error: null }))) ||
      { chunks: 0, rust: 0, fallback: 0, error: null };
    try {
      if (typeof ex.light_compute !== 'function') throw new Error('light_compute missing');
      this.base = 12 * 1024 * 1024;
      const u8 = new Uint8Array(mem.buffer);
      // states 384*256 u16, tables 65536 u8 each, sky/blk 98304, queue 1<<20 u32 = ~4.6MB
      let p = this.base;
      this.statesPtr = p; p += 256 * 384 * 2;
      this.filterPtr = p; p += 65536;
      this.emitPtr = p; p += 65536;
      this.skyPtr = p; p += 256 * 384;
      this.blkPtr = p; p += 256 * 384;
      p = (p + 3) & ~3;
      this.queuePtr = p; p += (1 << 20) * 4;
      if (p > mem.buffer.byteLength) throw new Error('light scratch out of memory');
      this.ok = true;
    } catch (e) { this.error = String((e && e.message) || e); }
  }

  // chunk: { sections: array of Uint16Array(4096) } indexed (y+64)>>4; ctx callbacks as anvil.computeLights.
  compute(chunk, ctx = {}) {
    this.stats.chunks++;
    if (!this.ok) { this.stats.fallback++; return null; }
    const filterOf = ctx.filterLight || ((id) => (id === 0 ? 0 : 15));
    const emitOf = ctx.emitLight || (() => 0);
    const nameForId = ctx.nameForId || (() => 'stone');
    const mem = this.mem, u16 = new Uint16Array(mem.buffer), u8 = new Uint8Array(mem.buffer);
    const native = chunk.stateFormat === 'mc263' || ctx.stateFormat === 'mc263' || !!(chunk.sections263 || chunk.secs263);
    if (native) {
      const n = renderStateCount263();
      if (!n) { this.stats.fallback++; return null; }
      if (!this._nativeFilter || this._nativeN !== n) {
        const nf = new Uint8Array(65536), ne = new Uint8Array(65536);
        for (let s = 0; s < n; s++) {
          nf[s] = lightOpacity263(s) & 255;
          ne[s] = emission263(s) & 255;
        }
        this._nativeFilter = nf; this._nativeEmit = ne; this._nativeN = n;
      }
      u8.set(this._nativeFilter, this.filterPtr); u8.set(this._nativeEmit, this.emitPtr);
    } else {
      const filter = new Uint8Array(65536), emit = new Uint8Array(65536);
      if (this._ctxFilter !== filterOf || this._ctxEmit !== emitOf || this._ctxName !== nameForId) {
        for (let s = 0; s < 65536; s++) {
          const id = s >> 4, meta = s & 15, name = nameForId(id);
          filter[s] = filterOf(id, meta, name) & 255;
          emit[s] = emitOf(id, meta, name) & 255;
        }
        this._ctxFilter = filterOf; this._ctxEmit = emitOf; this._ctxName = nameForId;
        this._filter = filter; this._emit = emit;
      }
      u8.set(this._filter, this.filterPtr); u8.set(this._emit, this.emitPtr);
    }
    const states = new Uint16Array(24 * 4096);
    const secs = native ? (chunk.sections263 || chunk.secs263 || chunk.sections || []) : (chunk.sections || []);
    for (let sy = 0; sy < 24; sy++) {
      const sec = secs[sy];
      if (!sec) continue;
      const off = sy * 4096;
      if (sec.blocks && typeof sec.blocks.get === 'function') {
        for (let i = 0; i < 4096; i++) states[off + i] = sec.blocks.get(i);
      } else if (typeof sec.get === 'function') {
        for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
          states[off + ((y << 8) | (z << 4) | x)] = sec.get(x, y, z);
        }
      } else if (sec.blocks && typeof sec.blocks.length === 'number') {
        states.set(sec.blocks, off);
      } else if (typeof sec.length === 'number') {
        states.set(sec, off);
      }
    }
    u16.set(states, this.statesPtr >> 1);
    const rc = this.ex.light_compute(this.statesPtr, this.filterPtr, this.emitPtr, this.skyPtr, this.blkPtr, this.queuePtr);
    if (rc !== 0) { this.stats.fallback++; return null; }
    const size = 24 * 4096;
    const sky = new Uint8Array(mem.buffer, this.skyPtr, size).slice();
    const blk = new Uint8Array(mem.buffer, this.blkPtr, size).slice();
    this.stats.rust++;
    return { sky, block: blk, blk };
  }
}

// ------------------------------------------------------------------ physics
export class WasmPhysics263 {
  constructor(ex, mem) {
    this.ex = ex; this.mem = mem; this.ok = false; this.error = null;
    this.flags = engineFlags();
    this.stats = {
      ticks: 0, rust: 0, fallback: 0, error: null, worldSyncs: 0,
      bubbleCalls: 0, bubbleRust: 0, bubbleFallback: 0,
      placementCalls: 0, placementRust: 0, placementFallback: 0,
      detachCalls: 0, detachRust: 0, detachFallback: 0,
    };
    this.NX = 32; this.NY = 48; this.NZ = 32;
    this.worldPtr = 0; this.loadedPtr = 0; this.worldReady = false;
    this.gridKey = '';
    this.ev = { water: 0, fallCount: 0, fallDmg: 0, fallState: 0, stepCount: 0, stepX: 0, stepY: 0, stepZ: 0, stepState: 0, swimCount: 0, swimVol: 0, ability: 0 };
    try { this._init(); } catch (e) { this.error = String((e && e.message) || e); this.ok = false; this.stats.error = this.error; }
  }

  _init() {
    const { blocks, staticCollisionBoxes } = DEPS;
    if (!blocks || !staticCollisionBoxes) throw new Error('engine deps missing (physics)');
    const ex = this.ex, mem = this.mem;
    if (typeof ex.physics_setup !== 'function' || typeof ex.physics_player_tick !== 'function') throw new Error('physics exports missing');
    if (this.flags.physicsJs) { this.ok = false; this.error = 'physics=js'; this.stats.error = this.error; return; }
    // compact bump allocator at 8 MiB
    let cur = 8 * 1024 * 1024;
    const alloc = (bytes, align = 8) => {
      cur = (cur + align - 1) & ~(align - 1);
      const p = cur; cur += bytes;
      if (cur > mem.buffer.byteLength) throw new Error('physics scratch out of memory');
      return p;
    };
    // Block table identical to rustcore/tools/physics-diff.mjs.
    const nBlocks = 4096, flags = new Uint32Array(nBlocks), slip = new Float64Array(nBlocks);
    const stateOff = new Uint32Array(nBlocks * 16), stateCnt = new Uint32Array(nBlocks * 16);
    const shapeMap = new Map(), boxes = [];
    const getShape = (arr) => {
      const key = arr.length === 0 ? '[]' : JSON.stringify(arr);
      let e = shapeMap.get(key);
      if (e === undefined) {
        e = { off: boxes.length / 12, cnt: arr.length };
        for (const b of arr) for (let i = 0; i < 6; i++) boxes.push(b[i]);
        shapeMap.set(key, e);
      }
      return e;
    };
    for (let id = 0; id < nBlocks; id++) {
      const b = blocks[id];
      let f = 0;
      if (!b) { f = 1 << 22; slip[id] = 0.6; }
      else {
        f = 1 << 24; const name = b.name;
        const set = (cond, bit) => { if (cond) f |= 1 << bit; };
        set(b.opaque, 0); set(b.isLiquid, 1); set(b.isWater, 2); set(b.isLava, 3);
        set(b.isFence, 4); set(b.isFenceGate, 5); set(b.isPane, 6); set(b.isWall, 7);
        set(b.isDoor, 8); set(b.isStairs, 9); set(name === 'nether_brick_fence', 10);
        set(name === 'turtle_egg', 11); set(name === 'piston_extension', 12);
        set(name === 'web', 13); set(name === 'soul_sand', 14); set(name === 'slime', 15);
        set(name === 'hay_block', 16); set(name === 'ladder', 17); set(name === 'vine', 18);
        set(name === 'bubble_column', 19); set(name === 'glass' || name === 'stained_glass', 20);
        set(name === 'pumpkin' || name === 'lit_pumpkin' || name === 'melon_block', 21);
        set(b.id === 0 || name === 'air', 22); set(b.boundingBox === 'block', 23);
        slip[id] = b.slipperiness;
      }
      flags[id] = f;
      for (let m = 0; m < 16; m++) {
        const st = id * 16 + m;
        const arr = b ? staticCollisionBoxes(id, m) : [];
        const e = getShape(arr);
        stateOff[st] = e.off; stateCnt[st] = e.cnt;
      }
    }
    const nBoxes = boxes.length / 6;
    const len = 16 + nBlocks * 4 + nBlocks * 8 + nBlocks * 16 * 4 * 2 + nBoxes * 6 * 8;
    const buf = new ArrayBuffer(len), dv = new DataView(buf);
    new Uint8Array(buf).set([0x50, 0x32, 0x36, 0x33], 0);
    dv.setUint32(4, 1, true); dv.setUint32(8, nBlocks, true); dv.setUint32(12, nBoxes, true);
    let o = 16;
    for (let i = 0; i < nBlocks; i++, o += 4) dv.setUint32(o, flags[i], true);
    for (let i = 0; i < nBlocks; i++, o += 8) dv.setFloat64(o, slip[i], true);
    for (let i = 0; i < nBlocks * 16; i++, o += 4) dv.setUint32(o, stateOff[i], true);
    for (let i = 0; i < nBlocks * 16; i++, o += 4) dv.setUint32(o, stateCnt[i], true);
    for (let i = 0; i < boxes.length; i++, o += 8) dv.setFloat64(o, boxes[i], true);
    const tablePtr = alloc(len, 8);
    new Uint8Array(mem.buffer, tablePtr, len).set(new Uint8Array(buf));
    const sinTable = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) sinTable[i] = Math.sin(i * Math.PI * 2 / 65536);
    const sinPtr = alloc(65536 * 4, 4);
    new Float32Array(mem.buffer, sinPtr, 65536).set(sinTable);
    const setupRc = ex.physics_setup(tablePtr, len, sinPtr);
    if (setupRc !== 0) throw new Error('physics_setup failed ' + setupRc);
    this.worldPtr = alloc(this.NX * this.NY * this.NZ * 2, 2);
    this.loadedPtr = alloc(this.NX * this.NZ, 1);
    this.statePtr = alloc(107 * 8, 8);
    this.stateView = new Float64Array(mem.buffer, this.statePtr, 107);
    // Scratch for the pure live helpers (placement boxes + entity detach).
    // Kept in the same 8 MiB physics bump arena; total stays below the
    // 10 MiB terrain base and the 12 MiB light arena.
    this.placementCap = 1024;
    this.detachRemCap = 64;
    this.detachEntityCap = 1024;
    this.placementBoxesPtr = alloc(this.placementCap * 6 * 8, 8);
    this.placementEbPtr = alloc(6 * 8, 8);
    this.detachRemPtr = alloc(this.detachRemCap * 4, 4);
    this.detachGamePtr = alloc(6 * 4, 4);
    this.detachEntPtr = alloc(this.detachEntityCap * 20 * 4, 4);
    new Uint8Array(mem.buffer, this.loadedPtr, this.NX * this.NZ).fill(1);
    this.ok = true;
  }

  _syncWorld(p, world) {
    // Quantise the grid origin to 8 blocks so it is rebuilt only every 8 blocks.
    const ox = Math.floor(p.x / 8) * 8 - 8;
    const oy = Math.floor(p.y) - 16;
    const oz = Math.floor(p.z / 8) * 8 - 8;
    const ver = world.chunkVer | 0;
    const key = ox + ',' + oy + ',' + oz + ',' + ver;
    if (key === this.gridKey && this.worldReady) return true;
    const ex = this.ex;
    if (!this.worldReady) {
      const rc = ex.physics_world_setup(this.worldPtr, ox, oy, oz, this.NX, this.NY, this.NZ, this.loadedPtr);
      if (rc !== 0) return false;
      this.worldReady = true;
    }
    // Rust world_setup fixes origin, so re-setup whenever origin moves.
    if (this.ox !== ox || this.oy !== oy || this.oz !== oz) {
      const rc = ex.physics_world_setup(this.worldPtr, ox, oy, oz, this.NX, this.NY, this.NZ, this.loadedPtr);
      if (rc !== 0) return false;
    }
    this.ox = ox; this.oy = oy; this.oz = oz;
    const view = new Uint16Array(this.mem.buffer, this.worldPtr, this.NX * this.NY * this.NZ);
    let i = 0;
    for (let ly = 0; ly < this.NY; ly++) {
      const y = oy + ly;
      for (let lz = 0; lz < this.NZ; lz++) {
        const z = oz + lz;
        for (let lx = 0; lx < this.NX; lx++) view[i++] = world.getState(ox + lx, y, z) & 0xffff;
      }
    }
    this.gridKey = key;
    this.stats.worldSyncs++;
    return true;
  }

  _snapshot(p) {
    const a = this.stateView, n = (v) => (v === undefined || v === null ? 0 : v), P = PHYS_P, ev = this.ev;
    a.fill(0);
    a[P.X] = p.x; a[P.Y] = p.y; a[P.Z] = p.z;
    a[P.PREV_X] = n(p.prevX); a[P.PREV_Y] = n(p.prevY); a[P.PREV_Z] = n(p.prevZ);
    a[P.MOTION_X] = p.motionX; a[P.MOTION_Y] = p.motionY; a[P.MOTION_Z] = p.motionZ;
    a[P.YAW] = p.yaw; a[P.PITCH] = p.pitch; a[P.PREV_YAW] = n(p.prevYaw); a[P.PREV_PITCH] = n(p.prevPitch);
    a[P.WIDTH] = p.width; a[P.HEIGHT] = p.height; a[P.STEP_HEIGHT] = p.stepHeight;
    a[P.LAND_FACTOR] = p.landMovementFactor; a[P.JUMP_FACTOR] = p.jumpMovementFactor;
    a[P.ON_GROUND] = p.onGround ? 1 : 0;
    a[P.COLLIDED_H] = p.collidedH ? 1 : 0; a[P.COLLIDED_V] = p.collidedV ? 1 : 0;
    a[P.IN_WATER] = p.inWater ? 1 : 0; a[P.IN_LAVA] = p.inLava ? 1 : 0; a[P.IN_WEB] = p.inWeb ? 1 : 0;
    a[P.FALL_DISTANCE] = p.fallDistance; a[P.JUMP_TICKS] = p.jumpTicks;
    a[P.SNEAKING] = p.sneaking ? 1 : 0; a[P.SPRINTING] = p.sprinting ? 1 : 0; a[P.SWIMMING] = p.swimming ? 1 : 0;
    a[P.SWIM_EYE_Y] = n(p.swimEyeY);
    const hasSurf = p.swimSurfaceY !== null && p.swimSurfaceY !== undefined;
    a[P.SWIM_SURFACE_Y] = hasSurf ? p.swimSurfaceY : 0; a[P.HAS_SWIM_SURFACE] = hasSurf ? 1 : 0;
    a[P.FLYING] = p.flying ? 1 : 0; a[P.ALLOW_FLYING] = p.allowFlying ? 1 : 0;
    a[P.CREATIVE] = p.creative ? 1 : 0; a[P.INVULNERABLE] = p.invulnerable ? 1 : 0;
    a[P.SPECTATOR] = p.spectator ? 1 : 0; a[P.NO_CLIP] = p.noClip ? 1 : 0;
    a[P.FLY_SPEED] = p.flySpeed; a[P.WALK_SPEED] = p.walkSpeed; a[P.FOOD] = p.food;
    a[P.SPRINT_TOGGLE] = p.sprintToggleTimer; a[P.FLY_TOGGLE] = p.flyToggleTimer;
    a[P.PREV_JUMP] = p.prevJump ? 1 : 0; a[P.PREV_FORWARD] = p.prevForwardHeld ? 1 : 0;
    a[P.PREV_SNEAK] = p.prevSneak ? 1 : 0; a[P.USING_ITEM] = p.usingItem ? 1 : 0; a[P.BLIND] = p.blind ? 1 : 0;
    a[P.JUMP_BOOST] = p.jumpBoost; a[P.DEPTH_STRIDER] = p.depthStrider; a[P.DOLPHINS] = p.dolphinsGrace ? 1 : 0;
    a[P.DISTANCE_WALKED] = p.distanceWalked; a[P.PREV_DISTANCE_WALKED] = n(p.prevDistanceWalked);
    a[P.NEXT_STEP_DISTANCE] = p.nextStepDistance; a[P.STEP_DISTANCE] = n(p.stepDistance);
    a[P.CAMERA_YAW] = p.cameraYaw; a[P.PREV_CAMERA_YAW] = n(p.prevCameraYaw);
    a[P.CAMERA_PITCH] = p.cameraPitch; a[P.PREV_CAMERA_PITCH] = n(p.prevCameraPitch);
    a[P.TICKS_EXISTED] = p.ticksExisted; a[P.HEALTH] = p.health; a[P.RIDING] = p.ridingEntity ? 1 : 0;
    a[P.SLEEPING] = p.sleeping ? 1 : 0;
    const sp = p.speedAttr || { base: 0.1, modifiers: [] };
    a[P.SPEED_BASE] = sp.base === undefined ? 0.1 : sp.base;
    const mods = sp.modifiers || [];
    for (let i = 0; i < 4; i++) {
      const m = mods[i];
      if (m) { a[P.MOD_BASE + i * 3] = m.operation; a[P.MOD_BASE + i * 3 + 1] = m.amount; a[P.MOD_BASE + i * 3 + 2] = m.uuid === SPRINT_UUID ? 1 : 0; }
      else { a[P.MOD_BASE + i * 3] = -1; a[P.MOD_BASE + i * 3 + 1] = 0; a[P.MOD_BASE + i * 3 + 2] = 0; }
    }
    a[P.HAS_FALL_CB] = p.onFall ? 1 : 0; a[P.HAS_STEP_CB] = p.onStep ? 1 : 0;
    a[P.HAS_SWIM_CB] = p.onSwim ? 1 : 0; a[P.HAS_WATER_CB] = p.onWaterEnter ? 1 : 0;
    a[P.WATER_ENTER_COUNT] = ev.water; a[P.FALL_COUNT] = ev.fallCount;
    a[P.LAST_FALL_DAMAGE] = ev.fallDmg; a[P.LAST_FALL_STATE] = ev.fallState;
    a[P.STEP_COUNT] = ev.stepCount; a[P.LAST_STEP_X] = ev.stepX; a[P.LAST_STEP_Y] = ev.stepY;
    a[P.LAST_STEP_Z] = ev.stepZ; a[P.LAST_STEP_STATE] = ev.stepState;
    a[P.SWIM_SOUND_COUNT] = ev.swimCount; a[P.LAST_SWIM_VOLUME] = ev.swimVol;
    a[P.LAST_X] = n(p._lastX); a[P.LAST_Y] = n(p._lastY); a[P.LAST_Z] = n(p._lastZ);
    a[P.BOAT_YAW] = n(p.boatYaw); a[P.BOAT_SPEED_MULT] = n(p.boatSpeedMult);
    a[P.HAS_BB] = p._bb ? 1 : 0;
    if (p._bb) for (let i = 0; i < 6; i++) a[P.BB_BASE + i] = p._bb[i];
  }

  _apply(p, input) {
    const a = this.stateView, n = (v) => (v === undefined || v === null ? 0 : v), P = PHYS_P, ev = this.ev;
    p.x = a[P.X]; p.y = a[P.Y]; p.z = a[P.Z];
    p.prevX = a[P.PREV_X]; p.prevY = a[P.PREV_Y]; p.prevZ = a[P.PREV_Z];
    p.motionX = a[P.MOTION_X]; p.motionY = a[P.MOTION_Y]; p.motionZ = a[P.MOTION_Z];
    p.yaw = a[P.YAW]; p.pitch = a[P.PITCH]; p.prevYaw = a[P.PREV_YAW]; p.prevPitch = a[P.PREV_PITCH];
    p.width = a[P.WIDTH]; p.height = a[P.HEIGHT]; p.stepHeight = a[P.STEP_HEIGHT];
    p.landMovementFactor = a[P.LAND_FACTOR]; p.jumpMovementFactor = a[P.JUMP_FACTOR];
    p.onGround = !!a[P.ON_GROUND]; p.collidedH = !!a[P.COLLIDED_H]; p.collidedV = !!a[P.COLLIDED_V];
    p.inWater = !!a[P.IN_WATER]; p.inLava = !!a[P.IN_LAVA]; p.inWeb = !!a[P.IN_WEB];
    p.fallDistance = a[P.FALL_DISTANCE]; p.jumpTicks = a[P.JUMP_TICKS];
    p.sneaking = !!a[P.SNEAKING]; p.sprinting = !!a[P.SPRINTING]; p.swimming = !!a[P.SWIMMING];
    p.swimEyeY = a[P.SWIM_EYE_Y];
    p.swimSurfaceY = a[P.HAS_SWIM_SURFACE] ? a[P.SWIM_SURFACE_Y] : null;
    p.flying = !!a[P.FLYING]; p.allowFlying = !!a[P.ALLOW_FLYING];
    p.creative = !!a[P.CREATIVE]; p.invulnerable = !!a[P.INVULNERABLE];
    p.spectator = !!a[P.SPECTATOR]; p.noClip = !!a[P.NO_CLIP];
    p.flySpeed = a[P.FLY_SPEED]; p.walkSpeed = a[P.WALK_SPEED]; p.food = a[P.FOOD];
    p.sprintToggleTimer = a[P.SPRINT_TOGGLE]; p.flyToggleTimer = a[P.FLY_TOGGLE];
    p.prevJump = !!a[P.PREV_JUMP]; p.prevForwardHeld = !!a[P.PREV_FORWARD];
    p.prevSneak = !!a[P.PREV_SNEAK]; p.usingItem = !!a[P.USING_ITEM]; p.blind = !!a[P.BLIND];
    p.jumpBoost = a[P.JUMP_BOOST]; p.depthStrider = a[P.DEPTH_STRIDER]; p.dolphinsGrace = !!a[P.DOLPHINS];
    p.distanceWalked = a[P.DISTANCE_WALKED]; p.prevDistanceWalked = a[P.PREV_DISTANCE_WALKED];
    p.nextStepDistance = a[P.NEXT_STEP_DISTANCE]; p.stepDistance = a[P.STEP_DISTANCE];
    p.cameraYaw = a[P.CAMERA_YAW]; p.prevCameraYaw = a[P.PREV_CAMERA_YAW];
    p.cameraPitch = a[P.CAMERA_PITCH]; p.prevCameraPitch = a[P.PREV_CAMERA_PITCH];
    p.ticksExisted = a[P.TICKS_EXISTED]; p.health = a[P.HEALTH]; p.sleeping = !!a[P.SLEEPING];
    p._lastX = a[P.LAST_X]; p._lastY = a[P.LAST_Y]; p._lastZ = a[P.LAST_Z];
    if (a[P.HAS_BB]) { p._bb = [a[P.BB_BASE], a[P.BB_BASE + 1], a[P.BB_BASE + 2], a[P.BB_BASE + 3], a[P.BB_BASE + 4], a[P.BB_BASE + 5]]; }
    // callbacks for events that happened during this tick
    if (a[P.WATER_ENTER_COUNT] > ev.water) { ev.water = a[P.WATER_ENTER_COUNT]; if (p.onWaterEnter) p.onWaterEnter(); }
    if (a[P.FALL_COUNT] > ev.fallCount) { ev.fallCount = a[P.FALL_COUNT]; ev.fallDmg = a[P.LAST_FALL_DAMAGE]; ev.fallState = a[P.LAST_FALL_STATE]; if (p.onFall) p.onFall(ev.fallDmg, ev.fallState); }
    if (a[P.STEP_COUNT] > ev.stepCount) {
      ev.stepCount = a[P.STEP_COUNT]; ev.stepX = a[P.LAST_STEP_X]; ev.stepY = a[P.LAST_STEP_Y];
      ev.stepZ = a[P.LAST_STEP_Z]; ev.stepState = a[P.LAST_STEP_STATE];
      if (p.onStep) p.onStep(ev.stepX, ev.stepY, ev.stepZ, ev.stepState);
    }
    if (a[P.SWIM_SOUND_COUNT] > ev.swimCount) { ev.swimCount = a[P.SWIM_SOUND_COUNT]; ev.swimVol = a[P.LAST_SWIM_VOLUME]; if (p.onSwim) p.onSwim(ev.swimVol); }
  }

  tick(p, world, input) {
    const st = this.stats;
    // ticks = every player tick attempted; rust + fallback = ticks.
    st.ticks++;
    if (!this.ok) { st.fallback++; return null; }
    try {
      if (!this._syncWorld(p, world)) { st.fallback++; return null; }
      this._snapshot(p);
      const set = this.ex.physics_player_set_state(0, this.statePtr);
      if (set !== 0) throw new Error('physics_player_set_state ' + set);
      let mask = 0;
      if (input.forward) mask |= 1; if (input.back) mask |= 2; if (input.left) mask |= 4;
      if (input.right) mask |= 8; if (input.jump) mask |= 16; if (input.sneak) mask |= 32; if (input.sprint) mask |= 64;
      const ability = this.ex.physics_player_tick(0, mask) ? 1 : 0;
      const rc = this.ex.physics_player_get_state(0, this.statePtr);
      if (rc !== 0) throw new Error('physics_player_get_state ' + rc);
      this._apply(p, input);
      st.rust++;
      return { abilitiesChanged: !!ability };
    } catch (e) {
      this.error = String((e && e.message) || e); st.error = this.error; st.fallback++;
      return null;
    }
  }

  // Bubble column vertical motion (BlockBubbleColumn.entityInside). Returns
  // null when the JS path must run (?physics=js, missing export, or NaN).
  bubbleMotionY(motionY, drag, airAbove) {
    const st = this.stats;
    st.bubbleCalls++;
    const fb = () => { st.bubbleFallback++; return null; };
    if (!this.ok || typeof this.ex.physics_bubble_motion_y !== 'function') return fb();
    if (typeof motionY !== 'number' || Number.isNaN(motionY)) return fb();
    try {
      const r = this.ex.physics_bubble_motion_y(motionY, drag ? 1 : 0, airAbove ? 1 : 0);
      st.bubbleRust++;
      return r;
    } catch (e) {
      this.error = String((e && e.message) || e); st.error = this.error;
      return fb();
    }
  }

  // Block placement against entity boxes. Returns null to use the JS path.
  placementIntersects(boxes, pos, entityBox) {
    const st = this.stats;
    st.placementCalls++;
    const fb = () => { st.placementFallback++; return null; };
    if (!this.ok || typeof this.ex.physics_placement_intersects !== 'function') return fb();
    try {
      // Keep strict JS-equivalence: live callers pass arrays of numeric boxes
      // and numeric positions. Other shapes go through the JS path so its
      // coercion and error behaviour stay byte-for-byte the same.
      if (!Array.isArray(boxes) || boxes.length > this.placementCap) return fb();
      if (!Array.isArray(entityBox) || entityBox.length < 6) return fb();
      if (!pos || typeof pos.x !== 'number' || typeof pos.y !== 'number' || typeof pos.z !== 'number') return fb();
      for (let j = 0; j < 6; j++) if (typeof entityBox[j] !== 'number') return fb();
      const n = boxes.length | 0;
      const bv = new Float64Array(this.mem.buffer, this.placementBoxesPtr, Math.max(1, n * 6));
      for (let i = 0; i < n; i++) {
        const b = boxes[i];
        if (!Array.isArray(b) || b.length < 6) return fb();
        for (let j = 0; j < 6; j++) {
          if (typeof b[j] !== 'number') return fb();
          bv[i * 6 + j] = b[j];
        }
      }
      const ev = new Float64Array(this.mem.buffer, this.placementEbPtr, 6);
      for (let j = 0; j < 6; j++) ev[j] = entityBox[j];
      const r = this.ex.physics_placement_intersects(this.placementBoxesPtr, n, pos.x, pos.y, pos.z, this.placementEbPtr);
      st.placementRust++;
      return !!r;
    } catch (e) {
      this.error = String((e && e.message) || e); st.error = this.error;
      return fb();
    }
  }

  // Detach riders of removed entities. Returns true on Rust completion, null
  // when the JS path must run. The scratch form keeps JS-visible object
  // identity unless a field actually changes.
  detachRemoved(manager, ids) {
    const st = this.stats;
    st.detachCalls++;
    const fb = () => { st.detachFallback++; return null; };
    if (!this.ok || typeof this.ex.physics_detach_removed !== 'function') return fb();
    try {
      if (!manager || !manager.game || !manager.map || typeof manager.map.values !== 'function') return fb();
      // `new Set(ids)` accepts arrays, Sets and typed arrays (and throws for
      // null/undefined/non-iterables). Only convert the reusable forms; other
      // iterables/strings let the JS path consume them exactly once.
      if (!(Array.isArray(ids) || ids instanceof Set || ArrayBuffer.isView(ids))) return fb();
      const list = Array.from(ids);
      if (list.length > this.detachRemCap) return fb();
      for (const id of list) {
        if (!Number.isInteger(id) || id < 0 || id > 0x7fffffff) return fb();
      }
      const g = manager.game;
      const player = g.player || null;
      const ridingEnt = player && player.ridingEntity ? player.ridingEntity : null;
      let prId = -1;
      if (ridingEnt) {
        if (!Number.isInteger(ridingEnt.id) || ridingEnt.id < 0 || ridingEnt.id > 0x7fffffff) return fb();
        prId = ridingEnt.id;
      }
      if (!Number.isInteger(g.ridingEntityId) || g.ridingEntityId < -0x80000000 || g.ridingEntityId > 0x7fffffff) return fb();
      const ents = [];
      for (const entity of manager.map.values()) {
        if (!entity) return fb();
        const riding = entity.riding, passenger = entity.passenger;
        if (!Number.isInteger(riding) || riding < -0x80000000 || riding > 0x7fffffff) return fb();
        if (!Number.isInteger(passenger) || passenger < -0x80000000 || passenger > 0x7fffffff) return fb();
        const pl = entity.passengerList;
        if (pl !== undefined && pl !== null) {
          if (!Array.isArray(pl) || pl.length > 16) return fb();
          for (const p of pl) {
            if (!Number.isInteger(p) || p < 0 || p > 0x7fffffff) return fb();
          }
        }
        ents.push(entity);
      }
      if (ents.length > this.detachEntityCap) return fb();
      const remView = new Int32Array(this.mem.buffer, this.detachRemPtr, Math.max(1, list.length));
      for (let i = 0; i < list.length; i++) remView[i] = list[i];
      const gameView = new Int32Array(this.mem.buffer, this.detachGamePtr, 6);
      gameView[0] = g.ridingEntityId;
      gameView[1] = prId;
      gameView[2] = player && player.ridingBoat ? 1 : 0;
      gameView[3] = manager.self && Number.isInteger(manager.self.riding) ? manager.self.riding : -1;
      gameView[4] = 0;
      gameView[5] = player ? 1 : 0;
      const entView = new Int32Array(this.mem.buffer, this.detachEntPtr, Math.max(1, ents.length) * 20);
      for (let i = 0; i < ents.length; i++) {
        const e = ents[i], b = i * 20;
        entView[b] = Number.isInteger(e.id) ? e.id : 0;
        entView[b + 1] = e.riding;
        entView[b + 2] = e.passenger;
        const pl = e.passengerList;
        if (pl === undefined || pl === null) entView[b + 3] = -1;
        else {
          entView[b + 3] = pl.length;
          for (let j = 0; j < pl.length; j++) entView[b + 4 + j] = pl[j];
        }
      }
      const rc = this.ex.physics_detach_removed(this.detachRemPtr, list.length, this.detachGamePtr, this.detachEntPtr, ents.length);
      if (rc !== 0) throw new Error('physics_detach_removed ' + rc);
      const dropped = gameView[4] !== 0;
      if (dropped) {
        g.ridingEntityId = gameView[0];
        if (g.player) { g.player.ridingEntity = null; g.player.ridingBoat = false; }
        g._dropVehicle?.();
        if (manager.self) manager.self.riding = -1;
      }
      for (let i = 0; i < ents.length; i++) {
        const e = ents[i], b = i * 20;
        e.riding = entView[b + 1];
        e.passenger = entView[b + 2];
        if (e.passengerList) {
          const len = entView[b + 3];
          let changed = len !== e.passengerList.length;
          if (!changed) {
            for (let j = 0; j < len; j++) {
              if (e.passengerList[j] !== entView[b + 4 + j]) { changed = true; break; }
            }
          }
          if (changed) {
            const next = [];
            for (let j = 0; j < len; j++) next.push(entView[b + 4 + j]);
            e.passengerList = next;
          }
        }
      }
      st.detachRust++;
      return true;
    } catch (e) {
      this.error = String((e && e.message) || e); st.error = this.error;
      return fb();
    }
  }
}

const SPRINT_UUID = '662a6b8d-da3e-4c1c-8813-96ea6097278d';
const PHYS_P = {
  X: 0, Y: 1, Z: 2, PREV_X: 3, PREV_Y: 4, PREV_Z: 5,
  MOTION_X: 6, MOTION_Y: 7, MOTION_Z: 8, YAW: 9, PITCH: 10, PREV_YAW: 11, PREV_PITCH: 12,
  WIDTH: 13, HEIGHT: 14, STEP_HEIGHT: 15, LAND_FACTOR: 16, JUMP_FACTOR: 17,
  ON_GROUND: 18, COLLIDED_H: 19, COLLIDED_V: 20, IN_WATER: 21, IN_LAVA: 22, IN_WEB: 23,
  FALL_DISTANCE: 24, JUMP_TICKS: 25, SNEAKING: 26, SPRINTING: 27, SWIMMING: 28,
  SWIM_EYE_Y: 29, SWIM_SURFACE_Y: 30, HAS_SWIM_SURFACE: 31,
  FLYING: 32, ALLOW_FLYING: 33, CREATIVE: 34, INVULNERABLE: 35, SPECTATOR: 36, NO_CLIP: 37,
  FLY_SPEED: 38, WALK_SPEED: 39, FOOD: 40, SPRINT_TOGGLE: 41, FLY_TOGGLE: 42,
  PREV_JUMP: 43, PREV_FORWARD: 44, PREV_SNEAK: 45, USING_ITEM: 46, BLIND: 47,
  JUMP_BOOST: 48, DEPTH_STRIDER: 49, DOLPHINS: 50,
  DISTANCE_WALKED: 51, PREV_DISTANCE_WALKED: 52, NEXT_STEP_DISTANCE: 53, STEP_DISTANCE: 54,
  CAMERA_YAW: 55, PREV_CAMERA_YAW: 56, CAMERA_PITCH: 57, PREV_CAMERA_PITCH: 58,
  TICKS_EXISTED: 59, HEALTH: 60, RIDING: 61, SLEEPING: 62, SPEED_BASE: 63,
  MOD_BASE: 64, HAS_FALL_CB: 76, HAS_STEP_CB: 77, HAS_SWIM_CB: 78, HAS_WATER_CB: 79,
  ABILITY_CHANGED: 80, WATER_ENTER_COUNT: 81, FALL_COUNT: 82, LAST_FALL_DAMAGE: 83,
  LAST_FALL_STATE: 84, STEP_COUNT: 85, LAST_STEP_X: 86, LAST_STEP_Y: 87, LAST_STEP_Z: 88,
  LAST_STEP_STATE: 89, SWIM_SOUND_COUNT: 90, LAST_SWIM_VOLUME: 91,
  LAST_X: 92, LAST_Y: 93, LAST_Z: 94, BOAT_YAW: 95, BOAT_SPEED_MULT: 96,
  HAS_BB: 100, BB_BASE: 101, STATE_COUNT: 107,
};

// Main-thread singleton (created once the loader has the Rust core).
let mainCore = null;
export function setEngineCore(api) {
  try {
    const mem = api.mcrsMemory();
    const raw = api.raw || api;
    const light = new WasmLight263(raw, mem);
    const physics = new WasmPhysics263(raw, mem);
    mainCore = { api, raw, mem, light, physics, flags: engineFlags() };
  } catch (e) { mainCore = { error: String((e && e.message) || e) }; }
  if (typeof globalThis !== 'undefined') globalThis.__mcEngineCore = mainCore;
  return mainCore;
}
export function getEngineCore() { return mainCore; }
