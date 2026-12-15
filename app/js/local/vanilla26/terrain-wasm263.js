// terrain-wasm263.js — bridge from the 26.3 terrain stage to the Rust core.
//
// The terrain stage (density volume, climate/biome grid, aquifer, material
// rules, carvers) runs inside rustcore's `terrain26_chunk`. This module
// compiles the seed-dependent part of its tables (the density op array with
// the aquifer / material noise roots) into core memory, copies the compiled
// data file (app/data/mc263-terrain.bin) plus the per-name random seeds and
// the sine table, and returns the block + biome volume of a chunk.
//
// When the core has no terrain26_* exports (the WAT fallback) or anything
// throws, `ready` stays false and the generator keeps its JS path.
import { loadDensityContext263, compileDensity263 } from './density263.js';
import { Xoroshiro263 } from './noise263.js';
import { mcrsSync } from '../../../mcrs/loader.js';

const D263_BASE = 6553600;
const D263_SLOT = 1310720;
// Slots 0..2 belong to the density/climate/biome bridges; the terrain tables
// own everything from 10 MiB up (inside the 32 MiB the core starts with).
const TERRAIN_BASE = D263_BASE + 3 * D263_SLOT;

const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
];
const align16 = (n) => (n + 15) & ~15;

// The carver sine table: exact float32 of JS Math.sin(i / SIN_SCALE).
const SIN_SCALE = 10430.378350470453;
let SIN_TABLE = null;
function sinTable() {
  if (!SIN_TABLE) {
    SIN_TABLE = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) SIN_TABLE[i] = Math.sin(i / SIN_SCALE);
  }
  return SIN_TABLE;
}

/** Walk the compiled table file and return its root list (JSON/id/noise). */
export function readTerrainRoots(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  let p = 4;
  const version = dv.getUint32(p, true); p += 4;
  if (version !== 1) throw new Error('terrain tables: version ' + version);
  const nScalars = dv.getUint32(p, true); p += 4 + nScalars * 4;
  const nRecords = dv.getUint32(p, true); p += 4 + nRecords * 16 * 4;
  const nPool = dv.getUint32(p, true); p += 4 + nPool * 4;
  const nNames = dv.getUint32(p, true); p += 4;
  const names = [];
  for (let i = 0; i < nNames; i++) {
    const len = dv.getUint32(p, true); p += 4;
    names.push(dec.decode(bytes.subarray(p, p + len))); p += len;
  }
  const nBiomeIds = dv.getUint32(p, true); p += 4 + nBiomeIds * 4;
  const nCarvers = dv.getUint32(p, true); p += 4 + nCarvers * 64 * 4;
  const nRoots = dv.getUint32(p, true); p += 4;
  const roots = [];
  for (let i = 0; i < nRoots; i++) {
    const kind = dv.getUint32(p, true); p += 4;
    const len = dv.getUint32(p, true); p += 4;
    roots.push({ kind, text: dec.decode(bytes.subarray(p, p + len)) }); p += len;
  }
  return { names, roots, scalarCount: nScalars };
}

function bigWords(v) {
  const u = BigInt.asUintN(64, v);
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

/**
 * @param {object} opts
 * @param {number|string} opts.seed
 * @param {Map} opts.density
 * @param {Map} opts.noise
 * @param {object} opts.biomeSource BiomeSource263
 * @param {Uint8Array} opts.tables app/data/mc263-terrain.bin bytes
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} opts.seaLevel
 */
export function createWasmTerrain263(opts) {
  const { seed, density, noise, biomeSource, tables, minY, height, seaLevel } = opts;
  const info = { used: false, error: null, roots: 0, ops: 0 };
  let ready = false;
  let plan = null;
  let ptrs = null;
  let outPtrs = null;
  let binLen = 0;
  let names = null;

  try {
    const api0 = mcrsSync();
    if (!api0 || api0.impl !== 'wasm' || !api0.terrain26 || typeof api0.terrain26.chunk !== 'function') {
      info.error = 'core has no terrain26 exports';
      return failed();
    }
    if (!tables || !tables.length) {
      info.error = 'terrain tables missing';
      return failed();
    }
    const parsed = readTerrainRoots(tables);
    names = parsed.names;

    // Augmented density context: synthetic ids for the aquifer JSON nodes and
    // the raw noise roots, on top of the datapack density map.
    const defs = new Map(density);
    const rootIds = [];
    for (let i = 0; i < parsed.roots.length; i++) {
      const r = parsed.roots[i];
      if (r.kind === 1) {
        rootIds.push(r.text);
      } else {
        const id = 'terrain26/root[' + i + ']';
        defs.set(id, r.kind === 0
          ? JSON.parse(r.text)
          : { type: 'minecraft:noise', noise: r.text, xz_scale: 1, y_scale: 1 });
        rootIds.push(id);
      }
    }
    const ctx = loadDensityContext263({ seed, density: defs, noise });
    plan = compileDensity263(ctx, rootIds);
    info.roots = plan.roots.length;
    info.ops = plan.opCount;

    const api = api0;
    const mem = api.mcrsMemory();
    const D = mem.buffer;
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
    const grids = plan.grids.map((g) => {
      const w = Math.ceil(16 / g.cellXZ) + 1;
      const h = Math.ceil(height / g.cellY) + 1;
      return { ...g, w, h, d: w, bytes: w * h * w * 4 };
    });
    const gridValBytes = grids.reduce((s, g) => s + g.bytes, 0);
    const nCells = 16 * height * height; // blocks volume (u16)
    const volBytes = 16 * height * 16 * 4;
    const outBlocksBytes = 16 * height * 16 * 2;
    const outBiomesBytes = (height >> 4) * 64;
    const seedBytes = names.length * 16;
    const sinBytes = 65536 * 4;
    const nrows = biomeSource.names.length;
    const boundsBytes = nrows * 48;
    const offBytes = nrows * 8;
    const rootBytes = nroots * 4;
    const total = opBytes + tblBytes + stackBytes + layerBytes + gridBytes + valBytes +
      gradBytes + dblBytes + permBytes + gridValBytes + rootBytes +
      tables.length + seedBytes + sinBytes + boundsBytes + offBytes +
      volBytes + outBlocksBytes + outBiomesBytes;
    void nCells;
    if (TERRAIN_BASE + align16(total) > D.byteLength) {
      throw new Error('terrain26: tables do not fit in core memory (' + total + ')');
    }
    let ptr = TERRAIN_BASE;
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
    const rootsPtr = alloc(rootBytes);
    const binPtr = alloc(tables.length);
    const seedsPtr = alloc(seedBytes);
    const sinPtr = alloc(sinBytes);
    const boundsPtr = alloc(boundsBytes);
    const offPtr = alloc(offBytes);
    const densPtr = alloc(volBytes);
    const blocksPtr = alloc(outBlocksBytes);
    const biomesPtr = alloc(outBiomesBytes);

    const i32 = new Int32Array(D);
    const u8 = new Uint8Array(D);
    const dv = new DataView(D);

    const intervalBytes = plan.intervals.length * 4;
    const ops = plan.ops.slice();
    for (let i = 0; i < plan.opCount; i++) {
      if (ops[i * 16] === 31) ops[i * 16 + 4] += intervalBytes;
    }
    i32.set(ops, opsPtr >> 2);
    i32.set(plan.intervals, tblPtr >> 2);
    i32.set(plan.splines, (tblPtr + intervalBytes) >> 2);
    if (plan.doubles.length) new Float64Array(D, dblPtr, plan.doubles.length).set(plan.doubles);
    new Float32Array(D, gradPtr, GRADIENT.length).set(GRADIENT);
    i32.set(plan.roots, rootsPtr >> 2);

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
    new Int32Array(D, stampPtr, plan.opCount).fill(0);
    new Float32Array(D, valPtr, plan.opCount).fill(0);

    // data file + per-name random factory seeds + sine table + biome bounds
    u8.set(tables, binPtr);
    binLen = tables.length;
    const rootFactory = XoshiroFor(seed);
    for (let i = 0; i < names.length; i++) {
      const f = Xoroshiro263.fromHashOf(rootFactory, names[i]).forkPositional();
      i32[(seedsPtr >> 2) + i * 4] = bigWords(f.seedLo)[0];
      i32[(seedsPtr >> 2) + i * 4 + 1] = bigWords(f.seedLo)[1];
      i32[(seedsPtr >> 2) + i * 4 + 2] = bigWords(f.seedHi)[0];
      i32[(seedsPtr >> 2) + i * 4 + 3] = bigWords(f.seedHi)[1];
    }
    new Float32Array(D, sinPtr, 65536).set(sinTable());
    new Int32Array(D, boundsPtr, nrows * 12).set(biomeSource.bounds);
    new Float64Array(D, offPtr, nrows).set(biomeSource.offsets);

    ptrs = {
      opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr,
    };
    outPtrs = { densPtr, blocksPtr, biomesPtr };
    const seedWords = bigWords(BigInt(seed));
    info.seedLo = seedWords[0];
    info.seedHi = seedWords[1];

    const rc = api.terrain26.setup(
      binPtr, binLen, rootsPtr, nroots, seedsPtr, sinPtr,
      boundsPtr, offPtr, minY, height, seaLevel, plan.gridCount,
      densPtr, blocksPtr, biomesPtr,
    );
    if (rc !== 0) throw new Error('terrain26_setup rc ' + rc);
    pushTables(api);
    ready = true;
    info.used = true;
  } catch (e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  function failed() {
    return {
      info,
      get ready() { return false; },
      fail(e) { info.error = String((e && e.message) || e); },
      terrain() { return null; },
    };
  }

  function pushTables(api) {
    api.d263Setup(ptrs.opsPtr, ptrs.tblPtr, ptrs.stackPtr, ptrs.layerPtr, ptrs.gridPtr,
      ptrs.valPtr, ptrs.stampPtr, ptrs.gradPtr, ptrs.dblPtr);
    if (typeof api.terrain26.saveTables === 'function') api.terrain26.saveTables();
  }

  const blocksView = () => null;
  void blocksView;

  return {
    info,
    get ready() { return ready; },
    fail(e) { info.error = String((e && e.message) || e); ready = false; },
    /**
     * @returns {{blocks: Uint16Array, biomes: Uint8Array, minY: number, height: number}|null}
     */
    terrain(cx, cz) {
      if (!ready) return null;
      try {
        const api = mcrsSync();
        if (!api || !api.terrain26) return null;
        pushTables(api);
        const seedWords = bigWords(BigInt(seed));
        const rc = api.terrain26.chunk(seedWords[0], seedWords[1], cx | 0, cz | 0);
        if (rc !== 0) throw new Error('terrain26_chunk rc ' + rc);
        const mem = api.mcrsMemory();
        const D = mem.buffer;
        const blocks = new Uint16Array(D, outPtrs.blocksPtr, 16 * height * 16).slice();
        const biomes = new Uint8Array(D, outPtrs.biomesPtr, (height >> 4) * 64).slice();
        return { blocks, biomes, minY, height };
      } catch (e) {
        this.fail(e);
        return null;
      }
    },
  };
}

function XoshiroFor(seed) {
  return Xoroshiro263.fromSeed(BigInt(seed)).forkPositional();
}
