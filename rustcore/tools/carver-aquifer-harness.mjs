// carver-aquifer-harness.mjs — shared setup and chunk plan for the standalone
// carver and aquifer parity tools (carver-diff.mjs / aquifer-diff.mjs).
//
// It loads the real wasm core and prepares the same compiled tables the
// terrain bridge (app/js/local/vanilla26/terrain-wasm263.js) uploads:
//   * the density op array for the fixed root list in mc263-terrain.bin,
//     including the synthetic aquifer JSON nodes (root slots 8..13),
//   * the per-name positional random factory seeds,
//   * the float32 carver sine table,
//   * the raw terrain table bytes (scalars + carver records).
// It then points d263_setup at those tables so the Rust aquifer noise samples
// use the shared d263 op interpreter. The standalone Rust modules
// (aquifer26_*, carver26_*) have their own setup exports that the tools call
// with these pointers.
import fs from 'node:fs';
import { decodeTerrainTables } from '../../tools/build-terrain-tables.mjs';

const ROOT = new URL('../../', import.meta.url).pathname;

const D263_BASE = 6553600;
const D263_SLOT = 1310720;
// Same region the terrain bridge uses (10 MiB up), inside the 32 MiB the core
// starts with. The tools never run the terrain bridge at the same time.
const TABLES_BASE = D263_BASE + 3 * D263_SLOT;
const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
];
const SIN_SCALE = 10430.378350470453;
const align16 = (n) => (n + 15) & ~15;

export { ROOT };

export async function loadCore(wasmRel = 'app/mcrs/pkg/mcjs_core.wasm') {
  globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + wasmRel));
  const { loadMcrs } = await import(ROOT + 'app/mcrs/loader.js');
  return loadMcrs();
}

export function loadGameData() {
  const read = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
  return {
    data: read('app/data/gen263.json'),
    blocks263: read('app/data/mc263-blocks.json'),
    biomes263: read('app/data/mc263-biomes.json'),
  };
}

function sinTable() {
  const t = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) t[i] = Math.sin(i / SIN_SCALE);
  return t;
}

function bigWords(v) {
  const u = BigInt.asUintN(64, v);
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

/**
 * Compile and upload one seed's tables. Returns pointers and the density
 * context (used by the JS reference classes and for biome labels).
 */
export async function setupCore(api, seed, game, minY, height, sea) {
  const { readTerrainRoots } = await import(ROOT + 'app/js/local/vanilla26/terrain-wasm263.js');
  const { loadDensityContext263, compileDensity263 } = await import(ROOT + 'app/js/local/vanilla26/density263.js');
  const { Xoroshiro263 } = await import(ROOT + 'app/js/local/vanilla26/noise263.js');

  const tables = new Uint8Array(Buffer.from(game.data.terrainTablesB64, 'base64'));
  const scalars = decodeTerrainTables(tables).scalars;
  const parsed = readTerrainRoots(tables);
  const names = parsed.names;

  const defs = new Map(Object.entries(game.data.density));
  const rootIds = [];
  for (let i = 0; i < parsed.roots.length; i++) {
    const r = parsed.roots[i];
    if (r.kind === 1) {
      rootIds.push(r.text);
    } else {
      const id = 'ca26/root[' + i + ']';
      defs.set(id, r.kind === 0
        ? JSON.parse(r.text)
        : { type: 'minecraft:noise', noise: r.text, xz_scale: 1, y_scale: 1 });
      rootIds.push(id);
    }
  }
  const ctx = loadDensityContext263({
    seed, density: defs, noise: new Map(Object.entries(game.data.noise)),
  });
  const plan = compileDensity263(ctx, rootIds);

  const D = api.mcrsMemory().buffer;
  const layerCount = plan.layerCount;
  const opBytes = plan.ops.length * 4;
  const tblBytes = (plan.intervals.length + plan.splines.length) * 4;
  const stackBytes = plan.stackCount * 8;
  const layerBytes = layerCount * 56;
  const gridBytes = plan.gridCount * 32;
  const valBytes = plan.opCount * 4;
  const dblBytes = plan.doubles.length * 8;
  const gradBytes = GRADIENT.length * 4;
  const permBytes = layerCount * 256;
  const nroots = plan.roots.length;
  const grids = plan.grids.map((g) => {
    const w = Math.ceil(16 / g.cellXZ) + 1;
    const h = Math.ceil(height / g.cellY) + 1;
    return { ...g, w, h, d: w, bytes: w * h * w * 4 };
  });
  const gridValBytes = grids.reduce((s, g) => s + g.bytes, 0);
  const seedBytes = names.length * 16;
  const sinBytes = 65536 * 4;
  const rootBytes = nroots * 4;
  const nblocks = 16 * height * 16;
  const densBytes = nblocks * 4;
  const outBytes = nblocks * 4;
  const total = opBytes + tblBytes + stackBytes + layerBytes + gridBytes + valBytes +
    gradBytes + dblBytes + permBytes + gridValBytes + rootBytes + tables.length +
    seedBytes + sinBytes + densBytes + outBytes;
  if (TABLES_BASE + align16(total) > D.byteLength) {
    throw new Error('ca-harness: tables do not fit in core memory (' + total + ')');
  }
  let ptr = TABLES_BASE;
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
  const densPtr = alloc(densBytes);
  const outPtr = alloc(outBytes);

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
    i32[stackAt >> 2] = layerIndex;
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

  u8.set(tables, binPtr);
  const rootFactory = ctx.rootFactory;
  for (let i = 0; i < names.length; i++) {
    const f = Xoroshiro263.fromHashOf(rootFactory, names[i]).forkPositional();
    i32[(seedsPtr >> 2) + i * 4] = bigWords(f.seedLo)[0];
    i32[(seedsPtr >> 2) + i * 4 + 1] = bigWords(f.seedLo)[1];
    i32[(seedsPtr >> 2) + i * 4 + 2] = bigWords(f.seedHi)[0];
    i32[(seedsPtr >> 2) + i * 4 + 3] = bigWords(f.seedHi)[1];
  }
  new Float32Array(D, sinPtr, 65536).set(sinTable());
  api.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);

  return {
    seed, ctx, names, scalars, plan, tables, tablesBytes: tables.length,
    binPtr, binLen: tables.length, rootsPtr, nroots, seedsPtr, sinPtr,
    densPtr, outPtr, nblocks, minY, height, sea,
    seedLo: bigWords(BigInt(seed))[0], seedHi: bigWords(BigInt(seed))[1],
  };
}

/** Re-point d263 at this setup (after any other module touched the shared tables). */
export function repushD263(api, s) {
  // The shared setup keeps one plan per seed; callers that interleave modules
  // must re-upload their own tables. Here a no-op because only one setup is
  // live at a time, but kept as a hook for the tools.
  void api; void s;
}

/** Biome label for a chunk at sea-level climate (JS climate samplers). */
export function biomeForChunk(s, biomeSource, cx, cz) {
  const ids = [
    'minecraft:overworld/temperature', 'minecraft:overworld/vegetation',
    'minecraft:overworld/continents', 'minecraft:overworld/erosion',
    'minecraft:overworld/depth', 'minecraft:overworld/ridges',
  ];
  const wx = cx * 16 + 8, wy = 63, wz = cz * 16 + 8;
  const sample = (id) => s.ctx.sampler(id).sample(s.ctx, wx, wy, wz);
  return biomeSource.find({
    temperature: sample(ids[0]), humidity: sample(ids[1]),
    continentalness: sample(ids[2]), erosion: sample(ids[3]),
    depth: sample(ids[4]), weirdness: sample(ids[5]),
  });
}

/**
 * 5 seeds x 84 chunks = 420 chunks. Each seed walks a 7 x 12 grid of chunks
 * with a 17-chunk step (272 blocks) from a different base, so the samples span
 * wide terrain: oceans, deserts, mountains and forests.
 */
export const PLAN_SEEDS = [42, 0, 263, 1234, -987654321];
export const GRID_X = 7;
export const GRID_Z = 12;
export const SEED_BASES = [
  [0, 0], [150, -90], [-220, 180], [320, 240], [-280, -210],
];
export function chunkPlan() {
  const out = [];
  for (let si = 0; si < PLAN_SEEDS.length; si++) {
    const [bx, bz] = SEED_BASES[si];
    for (let gz = 0; gz < GRID_Z; gz++) {
      for (let gx = 0; gx < GRID_X; gx++) {
        out.push({ seed: PLAN_SEEDS[si], cx: bx + gx * 17, cz: bz + gz * 17 });
      }
    }
  }
  return out;
}
