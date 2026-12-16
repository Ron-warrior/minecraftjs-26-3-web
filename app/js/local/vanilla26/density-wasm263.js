// density-wasm263.js — bridge from the 26.3 density tree to the WASM core.
//
// The tree is compiled once (compileDensity263) into flat tables, uploaded to
// the mcrs core, and then each chunk asks one call for its whole density
// volume: `d263_chunk` fills the 5 interpolated corner grids and evaluates the
// rest of the tree per block. `d263_grid` does the same for a list of roots on
// a regular grid (the six climate functions on the 4 x height/4 x 4 biome
// cells). Values are Java-float identical to the JS samplers;
// tests/test-worldgen-parity.mjs compares whole chunks.
//
// The JS samplers stay the fallback: when the core is not loaded (or the
// graph uses an op the interpreter does not carry) the fill calls return null
// and the generator keeps its JS loops.
import { compileDensity263 } from './density263.js';
import { mcrsSync } from '../../../mcrs/loader.js';

// Above the lights queue region (1.26 MB + 4 MB) and inside the core's memory.
// Each bridge owns one slot so a density bridge and a climate bridge can both
// hold tables at the same time.
const D263_BASE = 6553600;
const D263_SLOT = 1310720; // 1.25 MiB, 16-byte aligned

// The same 16 x 3 unit gradients as noise263.js, uploaded so both paths read
// one table.
const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
];

const align16 = (n) => (n + 15) & ~15;

/**
 * @param {object} opts
 * @param {object} opts.ctx        DensityContext263 of the generator
 * @param {string|string[]} opts.rootId density function id(s)
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} [opts.slot=0]   memory slot (0 density, 1 climate)
 * @param {boolean} [opts.volume=true] allocate a chunk volume buffer
 */
export function createWasmDensity263(opts) {
  const { ctx, rootId, minY, height, slot = 0, volume: wantVolume = true } = opts;
  const base = D263_BASE + slot * D263_SLOT;
  let plan = null;
  let error = null;
  let built = false;
  let volume = null;
  let climateOut = null;
  let ptrs = null;
  let rootsPtr = 0;
  const info = { ops: 0, grids: 0, stacks: 0, layers: 0, roots: 0, used: false, error: null };

  try {
    plan = compileDensity263(ctx, rootId);
    info.ops = plan.opCount;
    info.grids = plan.gridCount;
    info.stacks = plan.stackCount;
    info.layers = plan.layerCount;
    info.roots = plan.roots.length;
  } catch (e) {
    error = String((e && e.message) || e);
    info.error = error;
  }

  function fail(e) {
    error = String((e && e.message) || e);
    info.error = error;
    plan = null;
    return null;
  }

  function build(api) {
    const mem = api.mcrsMemory();
    const D = mem.buffer;
    if (D.byteLength < base + D263_SLOT) throw new Error('d263: core memory too small');
    const layerCount = plan.layerCount;
    const permBytes = layerCount * 256;
    const opBytes = plan.ops.length * 4;
    const tblBytes = (plan.intervals.length + plan.splines.length) * 4;
    const stackBytes = plan.stackCount * 8;
    const layerBytes = layerCount * 56;
    const gridBytes = plan.gridCount * 32;
    const valBytes = plan.opCount * 4;
    const dblBytes = plan.doubles.length * 8;
    const gradBytes = GRADIENT.length * 4;
    const nroots = plan.roots.length;
    const quartH = Math.floor(height / 4);
    // The climate slot also serves 57x57 structure-search grids (3,249 cells).
    const climateCells = Math.max(4 * quartH * 4, 4096);
    const climateBytes = climateCells * nroots * 4;
    const grids = plan.grids.map((g) => {
      const w = Math.ceil(16 / g.cellXZ) + 1;
      const h = Math.ceil(height / g.cellY) + 1;
      return { ...g, w, h, d: w, bytes: w * h * w * 4 };
    });
    const gridValBytes = grids.reduce((s, g) => s + g.bytes, 0);
    const outBytes = wantVolume ? 16 * height * 16 * 4 : 0;
    const total = opBytes + tblBytes + stackBytes + layerBytes + gridBytes + valBytes +
      gradBytes + dblBytes + permBytes + gridValBytes + outBytes + nroots * 4 + climateBytes;
    if (base + align16(total) > D.byteLength) throw new Error('d263: tables do not fit in core memory');

    let ptr = base;
    const alloc = (n) => { const p = ptr; ptr += align16(n); return p; };
    const opsPtr = alloc(opBytes);
    const tblPtr = alloc(tblBytes);
    const stackPtr = alloc(stackBytes);
    const layerPtr = alloc(layerBytes);
    const gridPtr = alloc(gridBytes);
    const valPtr = alloc(valBytes);
    const stampPtr = alloc(valBytes);
    const gradPtr = alloc(gradBytes);
    const dblPtr = alloc(dblBytes);
    const permPtr = alloc(permBytes);
    const gridVals = grids.map((g) => alloc(g.bytes));
    rootsPtr = alloc(nroots * 4);
    const climatePtr = alloc(climateBytes);
    const outPtr = wantVolume ? alloc(outBytes) : 0;

    const i32 = new Int32Array(D);
    const u8 = new Uint8Array(D);
    const dv = new DataView(D);

    // Ops: table offsets were written as byte offsets into (intervals then
    // splines); shift the spline ones past the interval area.
    const intervalBytes = plan.intervals.length * 4;
    const ops = plan.ops.slice();
    for (let i = 0; i < plan.opCount; i++) {
      if (ops[i * 16] === 31) ops[i * 16 + 4] += intervalBytes; // SPLINE
    }
    i32.set(ops, opsPtr >> 2);
    i32.set(plan.intervals, tblPtr >> 2);
    i32.set(plan.splines, (tblPtr + intervalBytes) >> 2);
    if (plan.doubles.length) new Float64Array(D, dblPtr, plan.doubles.length).set(plan.doubles);
    new Float32Array(D, gradPtr, GRADIENT.length).set(GRADIENT);
    i32.set(plan.roots, rootsPtr >> 2);

    // Layers: one 56-byte record each, followed by the stack index table.
    let permAt = permPtr;
    let layerAt = layerPtr;
    let layerIndex = 0;
    let stackAt = stackPtr;
    for (const stack of plan.stacks) {
      i32[(stackAt >> 2)] = layerIndex;
      i32[(stackAt >> 2) + 1] = stack.layers.length;
      stackAt += 8;
      for (const l of stack.layers) {
        const n = l.noise;
        const smeared = n.fudgeYScale !== undefined;
        u8.set(n.perms, permAt);
        i32[layerAt >> 2] = permAt;
        dv.setFloat64(layerAt + 4, n.offsetX, true);
        dv.setFloat64(layerAt + 12, n.offsetY, true);
        dv.setFloat64(layerAt + 20, n.offsetZ, true);
        dv.setFloat64(layerAt + 28, l.frequency, true);
        dv.setFloat32(layerAt + 36, l.amplitude, true);
        dv.setFloat64(layerAt + 40, smeared ? n.fudgeYScale : 0, true);
        i32[(layerAt + 48) >> 2] = smeared ? 1 : 0;
        permAt += 256;
        layerAt += 56;
        layerIndex++;
      }
    }
    grids.forEach((g, i) => {
      const at = gridPtr + i * 32;
      i32[(at >> 2)] = g.input;
      i32[(at >> 2) + 1] = g.cellXZ;
      i32[(at >> 2) + 2] = g.cellY;
      i32[(at >> 2) + 3] = g.w;
      i32[(at >> 2) + 4] = g.h;
      i32[(at >> 2) + 5] = g.d;
      i32[(at >> 2) + 6] = gridVals[i];
    });
    // Zero the stamps so the first epoch never matches a stale slot.
    new Int32Array(D, stampPtr, plan.opCount).fill(0);
    new Float32Array(D, valPtr, plan.opCount).fill(0);

    ptrs = { opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr };
    const rc = api.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);
    if (rc !== 0) throw new Error('d263_setup failed');
    if (wantVolume) volume = new Float32Array(D, outPtr, 16 * height * 16);
    climateOut = { ptr: climatePtr, nroots, quartH, cells: climateCells, view: null };
    built = true;
  }

  const ensure = (api) => {
    if (!built) build(api);
    // d263_setup only stores the pointer set; repeat it per call so two
    // bridges can take turns without sharing state.
    api.d263Setup(ptrs.opsPtr, ptrs.tblPtr, ptrs.stackPtr, ptrs.layerPtr, ptrs.gridPtr,
      ptrs.valPtr, ptrs.stampPtr, ptrs.gradPtr, ptrs.dblPtr);
  };

  return {
    info,
    get error() { return error; },
    get ready() { return built; },
    get roots() { return plan ? plan.roots : null; },
    /** @returns {Float32Array|null} dense volume, layout (y<<8)|(z<<4)|x */
    fill(cx, cz) {
      if (!plan || !wantVolume) return null;
      const api = mcrsSync();
      if (!api || api.impl !== 'wasm' || typeof api.d263Chunk !== 'function') return null;
      try {
        ensure(api);
        const rc = api.d263Chunk(plan.roots[0], cx, cz, minY, height, volume.byteOffset, plan.gridCount);
        if (rc !== 0) return fail('d263_chunk rc ' + rc);
        info.used = true;
        return volume;
      } catch (e) {
        return fail(e);
      }
    },
    /**
     * Six climate roots on the 4 x height/4 x 4 biome cells of one chunk.
     * @returns {Float32Array|null} nroots floats per cell, cell order
     *   ((yQuart*4 + qz)*4 + qx)
     */
    climate(cx, cz) {
      if (!plan || plan.gridCount !== 0) return null;
      const api = mcrsSync();
      if (!api || api.impl !== 'wasm' || typeof api.d263Grid !== 'function') return null;
      try {
        ensure(api);
        const rc = api.d263Grid(rootsPtr, climateOut.nroots, 4, climateOut.quartH, 4,
          cx * 16, minY, cz * 16, 4, 4, 4, climateOut.ptr);
        if (rc !== 0) return fail('d263_grid rc ' + rc);
        if (!climateOut.view) climateOut.view = new Float32Array(api.mcrsMemory().buffer, climateOut.ptr, 4 * climateOut.quartH * 4 * climateOut.nroots);
        info.used = true;
        return climateOut.view;
      } catch (e) {
        return fail(e);
      }
    },
    /**
     * Six climate roots on an arbitrary regular grid of world coordinates.
     * Returns nroots floats per point, point order (y major, then z, then x).
     * @returns {Float32Array|null}
     */
    climateGrid(ox, oy, oz, gx, gy, gz, sx, sy, sz) {
      if (!plan || plan.gridCount !== 0) return null;
      const api = mcrsSync();
      if (!api || api.impl !== 'wasm' || typeof api.d263Grid !== 'function') return null;
      try {
        ensure(api);
        const count = gx * gy * gz;
        if (count > climateOut.cells) return null;
        const rc = api.d263Grid(rootsPtr, climateOut.nroots, gx, gy, gz,
          ox, oy, oz, sx, sy, sz, climateOut.ptr);
        if (rc !== 0) return fail('d263_grid rc ' + rc);
        info.used = true;
        return new Float32Array(api.mcrsMemory().buffer, climateOut.ptr, count * climateOut.nroots);
      } catch (e) {
        return fail(e);
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Biome selection: the 7,600-row parameter search on the quantized climate
// cells. Same branch-and-bound order as BiomeSource263.find, so the same
// parameter row wins; the caller maps the row index to a biome id.
// ---------------------------------------------------------------------------

/**
 * @param {object} opts
 * @param {object} opts.biomeSource BiomeSource263 (bounds + offsets)
 * @param {number} [opts.slot=2]
 */
export function createWasmBiome263({ biomeSource, slot = 2, maxCells = 4096 }) {
  const base = D263_BASE + slot * D263_SLOT;
  const n = biomeSource.names.length;
  let state = null;
  let built = false;
  let error = null;
  const info = { rows: n, used: false, error: null };

  function build(api) {
    const mem = api.mcrsMemory();
    const D = mem.buffer;
    const boundsBytes = n * 48;
    const offBytes = n * 8;
    const cellsBytes = maxCells * 24;
    const outBytes = maxCells * 4;
    const total = boundsBytes + offBytes + cellsBytes + outBytes;
    if (base + align16(total) > D.byteLength) throw new Error('d263b: tables do not fit');
    let ptr = base;
    const alloc = (b) => { const p = ptr; ptr += align16(b); return p; };
    const boundsPtr = alloc(boundsBytes);
    const offPtr = alloc(offBytes);
    const cellsPtr = alloc(cellsBytes);
    const outPtr = alloc(outBytes);
    new Int32Array(D, boundsPtr, n * 12).set(biomeSource.bounds);
    new Float64Array(D, offPtr, n).set(biomeSource.offsets);
    state = {
      boundsPtr, offPtr, cellsPtr, outPtr,
      cells: new Int32Array(D, cellsPtr, maxCells * 6),
      indices: new Int32Array(D, outPtr, maxCells),
    };
    built = true;
  }

  return {
    info,
    get error() { return error; },
    /** Quantized climate cells (6 i32 per cell) for the caller to fill. */
    cellView(count) {
      const api = mcrsSync();
      if (!api || api.impl !== 'wasm' || typeof api.d263Biome !== 'function') return null;
      try {
        if (!built) build(api);
        if (count > maxCells) return null;
        return state.cells;
      } catch (e) {
        error = String((e && e.message) || e);
        info.error = error;
        return null;
      }
    },
    /** @returns {Int32Array|null} parameter row per cell */
    run(count) {
      const api = mcrsSync();
      if (!api || !built || typeof api.d263Biome !== 'function') return null;
      try {
        const rc = api.d263Biome(state.boundsPtr, state.offPtr, n, state.cellsPtr, count, state.outPtr);
        if (rc !== 0) throw new Error('d263_biome rc ' + rc);
        info.used = true;
        return state.indices;
      } catch (e) {
        error = String((e && e.message) || e);
        info.error = error;
        return null;
      }
    },
  };
}
