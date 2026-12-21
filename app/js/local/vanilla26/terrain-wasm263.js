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
import { writeBeardifierForWasm } from './density-wasm263.js';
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
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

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
  const stagedInfo = { ready: false, error: null, aquifer: false, surface: false, carver: false };
  let ready = false;
  let stagedReady = false;
  let plan = null;
  let ptrs = null;
  let outPtrs = null;
  let stagedPtrs = null;
  let binLen = 0;
  let names = null;
  let biomeIdByParam = null;
  let states = null;
  let beardArmed = false;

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
    const quartH = height >> 2;
    const nQuarterCells = quartH * 16;
    const climateBytes = nQuarterCells * 6 * 4;
    const rowsBytes = nQuarterCells * 4;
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
    // Reuse memory that is not live yet to keep the whole bridge below the
    // structures bridge base at 24 MiB: aquifer26_fill runs in place on
    // densPtr, and the climate grid + biome rows live in blocksPtr before the
    // block volume is written.
    const aqOutPtr = densPtr;
    const climatePtr = blocksPtr;
    const rowsPtr = blocksPtr + climateBytes;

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
    stagedPtrs = {
      binPtr, binLen, rootsPtr, nroots, seedsPtr, sinPtr, boundsPtr, offPtr,
      densPtr, blocksPtr, biomesPtr, aqOutPtr, climatePtr, rowsPtr,
      quartH, nQuarterCells, nrows,
    };
    states = {
      stone: dv.getInt32(binPtr + 12, true),
      water: dv.getInt32(binPtr + 16, true),
      lava: dv.getInt32(binPtr + 20, true),
      bedrock: dv.getInt32(binPtr + 24, true),
      grass: dv.getInt32(binPtr + 28, true),
      mycelium: dv.getInt32(binPtr + 32, true),
      dirt: dv.getInt32(binPtr + 36, true),
    };
    biomeIdByParam = new Int32Array(biomeSource.names.length);
    for (let i = 0; i < biomeSource.names.length; i++) {
      biomeIdByParam[i] = biomeSource.idFor(biomeSource.names[i]) | 0;
    }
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

    // Set up the three standalone overworld stages on the same table
    // memory. Old terrain26_chunk stays available as the fallback.
    try {
      if (!api.aquifer26 || !api.carver26 || !api.surface26) {
        throw new Error('core has no standalone terrain stage exports');
      }
      const rca = api.aquifer26.setup(binPtr, binLen, rootsPtr, nroots, seedsPtr, minY, height, seaLevel);
      if (rca !== 0) throw new Error('aquifer26_setup rc ' + rca);
      const rcs = api.surface26.setup(binPtr, binLen, rootsPtr, nroots, seedsPtr, minY, height, seaLevel);
      if (rcs !== 0) throw new Error('surface26_setup rc ' + rcs);
      const rcc = api.carver26.setup(binPtr, binLen, sinPtr, minY, height);
      if (rcc !== 0) throw new Error('carver26_setup rc ' + rcc);
      stagedInfo.aquifer = true;
      stagedInfo.surface = true;
      stagedInfo.carver = true;
      stagedInfo.ready = true;
      stagedReady = true;
    } catch (e) {
      stagedInfo.error = String((e && e.message) || e);
      stagedReady = false;
    }
  } catch (e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  function failed() {
    return {
      info,
      stagedInfo,
      get ready() { return false; },
      get stagedReady() { return false; },
      fail(e) { info.error = String((e && e.message) || e); },
      terrain() { return null; },
      stagedChunk() { return null; },
    };
  }

  function pushTables(api) {
    api.d263Setup(ptrs.opsPtr, ptrs.tblPtr, ptrs.stackPtr, ptrs.layerPtr, ptrs.gridPtr,
      ptrs.valPtr, ptrs.stampPtr, ptrs.gradPtr, ptrs.dblPtr);
    if (typeof api.terrain26.saveTables === 'function') api.terrain26.saveTables();
  }

  const blocksView = () => null;
  void blocksView;

  const applyCarvingMask = (api, cx, cz, blocks, mask, D) => {
    const { bedrock, grass, mycelium, dirt, water, lava } = states;
    const x0 = cx * 16, z0 = cz * 16;
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const base = lx + (lz << 4);
        let hasGrass = false;
        for (let iy = height - 1; iy >= 0; iy--) {
          const idx = base + (iy << 8);
          if (!mask[idx]) continue;
          const old = blocks[idx];
          if (old === bedrock) continue;
          if (old === grass || old === mycelium) hasGrass = true;
          const x = x0 + lx, y = minY + iy, z = z0 + lz;
          const sub = api.aquifer26.computeSubstance(x, y, z, 0);
          if (sub < 0) continue;
          blocks[idx] = sub;
          if (!hasGrass || y <= minY) continue;
          const below = idx - 256;
          if (blocks[below] !== dirt) continue;
          const under = (sub === water || sub === lava) ? 1 : 0;
          const top = api.surface26.topMaterial(x, y - 1, z, under, cx, cz,
            stagedPtrs.blocksPtr, stagedPtrs.biomesPtr);
          if (top >= 0) blocks[below] = top;
        }
      }
    }
    void D;
  };

  return {
    info,
    stagedInfo,
    get ready() { return ready; },
    get stagedReady() { return stagedReady && ready; },
    fail(e) {
      info.error = String((e && e.message) || e);
      ready = false;
    },
    /**
     * Upload (or clear, with null) the Beardifier for the next terrain call.
     * stagedChunk(cx, cz, beard) and terrain(cx, cz, beard) also accept the
     * descriptor directly and always clear the Rust state afterwards.
     */
    setBeardifier(beard) {
      const api = mcrsSync();
      if (!api || api.impl !== 'wasm' || typeof api.d263BeardifierSet !== 'function') return false;
      const ok = writeBeardifierForWasm(api, beard);
      beardArmed = !!beard;
      return ok;
    },
    /**
     * Run the standalone Rust stages (density -> biomes -> aquifer ->
     * surface/material rules -> carver) for one overworld chunk.
     * Returns null on failure (with info.error set).
     * @param {object|null} [beard] Beardifier descriptor ({rigids, junctions})
     */
    stagedChunk(cx, cz, beard) {
      if (!ready || !stagedReady) return null;
      const tStart = nowMs();
      const hasArg = beard !== undefined;
      let api = null;
      try {
        api = mcrsSync();
        if (!api || !api.aquifer26 || !api.carver26 || !api.surface26) return null;
        if (hasArg || !beardArmed) writeBeardifierForWasm(api, hasArg ? beard : null);
        beardArmed = false;
        pushTables(api);
        const mem = api.mcrsMemory();
        const D = mem.buffer;
        const nblocks = 16 * height * 16;
        const sp = stagedPtrs;
        const x = cx | 0, z = cz | 0;

        // 1. density volume (same d263 root as terrain26_chunk)
        const tD0 = nowMs();
        let rc = api.d263Chunk(plan.roots[0], x, z, minY, height, sp.densPtr, plan.gridCount);
        if (rc !== 0) throw new Error('d263_chunk rc ' + rc);
        const tD1 = nowMs();

        // 2. climate grid + biome row search
        const tB0 = nowMs();
        // 26.3 overworld climate roots: temperature/vegetation/continents/
        // erosion/ridges have y_scale 0 (constant over y); depth is a y
        // gradient plus that same xz column. Evaluate the five flat roots on
        // the 4x4 columns once, depth on the full grid, and fall back to the
        // full 6-root grid if a sample shows any root varies with y.
        const flats = [[1, 0], [2, 1], [3, 2], [4, 3], [6, 5]]; // [table root, cell root]
        const flatVals = new Array(6).fill(null);
        let flatOK = true;
        for (const [ri, slot] of flats) {
          rc = api.d263Grid(sp.rootsPtr + ri * 4, 1, 4, 1, 4,
            x * 16, minY, z * 16, 4, 4, 4, sp.climatePtr);
          if (rc !== 0) throw new Error('d263_grid rc ' + rc);
          const lo = Array.from(new Float32Array(D, sp.climatePtr, 16));
          rc = api.d263Grid(sp.rootsPtr + ri * 4, 1, 4, 1, 4,
            x * 16, minY + height - 4, z * 16, 4, 4, 4, sp.climatePtr + 64);
          if (rc !== 0) throw new Error('d263_grid rc ' + rc);
          const hi = new Float32Array(D, sp.climatePtr + 64, 16);
          for (let i = 0; i < 16; i++) if (!Object.is(lo[i], hi[i])) flatOK = false;
          flatVals[slot] = lo;
        }
        const ci = new Int32Array(D, sp.climatePtr, sp.nQuarterCells * 6);
        if (flatOK) {
          rc = api.d263Grid(sp.rootsPtr + 5 * 4, 1, 4, sp.quartH, 4,
            x * 16, minY, z * 16, 4, 4, 4, sp.climatePtr);
          if (rc !== 0) throw new Error('d263_grid rc ' + rc);
          const depth = new Float32Array(D, sp.climatePtr, sp.nQuarterCells);
          // Write cells descending so the 6-int cell record does not clobber
          // depth values not yet read in the shared buffer.
          for (let c = sp.nQuarterCells - 1; c >= 0; c--) {
            const col = c & 15, o = c * 6;
            const dval = depth[c];
            ci[o] = Math.trunc(flatVals[0][col] * 10000);
            ci[o + 1] = Math.trunc(flatVals[1][col] * 10000);
            ci[o + 2] = Math.trunc(flatVals[2][col] * 10000);
            ci[o + 3] = Math.trunc(flatVals[3][col] * 10000);
            ci[o + 4] = Math.trunc(dval * 10000);
            ci[o + 5] = Math.trunc(flatVals[5][col] * 10000);
          }
        } else {
          rc = api.d263Grid(sp.rootsPtr + 4, 6, 4, sp.quartH, 4,
            x * 16, minY, z * 16, 4, 4, 4, sp.climatePtr);
          if (rc !== 0) throw new Error('d263_grid rc ' + rc);
          const cf = new Float32Array(D, sp.climatePtr, sp.nQuarterCells * 6);
          for (let c = 0, o = 0; c < sp.nQuarterCells; c++, o += 6) {
            const a0 = cf[o], a1 = cf[o + 1], a2 = cf[o + 2];
            const a3 = cf[o + 3], a4 = cf[o + 4], a5 = cf[o + 5];
            ci[o] = Math.trunc(a0 * 10000);
            ci[o + 1] = Math.trunc(a1 * 10000);
            ci[o + 2] = Math.trunc(a2 * 10000);
            ci[o + 3] = Math.trunc(a3 * 10000);
            ci[o + 4] = Math.trunc(a4 * 10000);
            ci[o + 5] = Math.trunc(a5 * 10000);
          }
        }
        rc = api.d263Biome(sp.boundsPtr, sp.offPtr, sp.nrows, sp.climatePtr, sp.nQuarterCells, sp.rowsPtr);
        if (rc !== 0) throw new Error('d263_biome rc ' + rc);
        const rows = new Int32Array(D, sp.rowsPtr, sp.nQuarterCells);
        const biomes = new Uint8Array(D, sp.biomesPtr, (height >> 4) * 64);
        for (let i = 0; i < sp.nQuarterCells; i++) {
          const row = rows[i];
          biomes[i] = (row >= 0 && row < sp.nrows) ? (biomeIdByParam[row] & 255) : 0;
        }
        const tB1 = nowMs();

        // 3. aquifer fills the fluid/solid assignment from the density volume
        const tA0 = nowMs();
        rc = api.aquifer26.fill(x, z, sp.densPtr, sp.aqOutPtr);
        if (rc !== 0) throw new Error('aquifer26_fill rc ' + rc);
        const aqOut = new Int32Array(D, sp.aqOutPtr, nblocks);
        const blocks = new Uint16Array(D, sp.blocksPtr, nblocks);
        const stone = states.stone;
        for (let i = 0; i < nblocks; i++) {
          const v = aqOut[i];
          blocks[i] = v < 0 ? stone : v;
        }
        const tA1 = nowMs();

        // 4. surface/material rules in place
        const tS0 = nowMs();
        const changed = api.surface26.apply(x, z, sp.blocksPtr, sp.biomesPtr);
        if (changed < 0) throw new Error('surface26_apply rc ' + changed);
        const tS1 = nowMs();

        // 5. carver mask + apply pass (uses Rust aquifer + surface exports)
        const tC0 = nowMs();
        const sw = bigWords(BigInt(seed));
        const carved = api.carver26.chunk(sw[0], sw[1], x, z);
        if (carved < 0) throw new Error('carver26_chunk rc ' + carved);
        const maskPtr = api.carver26.maskPtr();
        const maskSize = api.carver26.maskSize();
        if (maskSize !== nblocks) throw new Error('carver26 mask size ' + maskSize + ' != ' + nblocks);
        const mask = new Uint8Array(D, maskPtr, nblocks);
        if (carved > 0) applyCarvingMask(api, x, z, blocks, mask, D);
        const tC1 = nowMs();

        const timings = {
          terrain: nowMs() - tStart,
          density: tD1 - tD0,
          biome: tB1 - tB0,
          aquifer: tA1 - tA0,
          surface: tS1 - tS0,
          carver: tC1 - tC0,
        };
        return {
          blocks: blocks.slice(),
          biomes: biomes.slice(),
          minY, height, timings,
        };
      } catch (e) {
        info.error = String((e && e.message) || e);
        return null;
      } finally {
        beardArmed = false;
        if (api) writeBeardifierForWasm(api, null);
      }
    },
    /**
     * @param {object|null} [beard] Beardifier descriptor ({rigids, junctions})
     * @returns {{blocks: Uint16Array, biomes: Uint8Array, minY: number, height: number}|null}
     */
    terrain(cx, cz, beard) {
      if (!ready) return null;
      const hasArg = beard !== undefined;
      let api = null;
      try {
        api = mcrsSync();
        if (!api || !api.terrain26) return null;
        if (hasArg || !beardArmed) writeBeardifierForWasm(api, hasArg ? beard : null);
        beardArmed = false;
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
      } finally {
        beardArmed = false;
        if (api) writeBeardifierForWasm(api, null);
      }
    },
  };
}

function XoshiroFor(seed) {
  return Xoroshiro263.fromSeed(BigInt(seed)).forkPositional();
}
