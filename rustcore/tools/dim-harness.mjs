// dim-harness.mjs — shared helpers for the 26.3 nether/end/surface harnesses.
//
// Reads the jar-derived fixture tree under tests/fixtures/263-data directly
// (the fixture has density functions, noise registry entries, biome parameter
// lists and noise settings for the nether and end, which are not packed into
// app/data/gen263.json). Compiles one root list per seed into the shared d263
// op tables in wasm memory, using the same allocation layout as
// carver-aquifer-harness.mjs / terrain-wasm263.js.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './carver-aquifer-harness.mjs';

export const FIXTURE_WORLDGEN = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/worldgen');
// Same region the terrain bridge uses (10 MiB up), inside the 32 MiB the core
// starts with. One process runs one harness at a time.
export const TABLES_BASE = 6553600 + 3 * 1310720;
const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, -1, -1, -1,
];
const align16 = (n) => (n + 15) & ~15;

function walkJson(dir, prefix, out) {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    const st = fs.statSync(q);
    if (st.isDirectory()) walkJson(q, prefix + f + '/', out);
    else if (f.endsWith('.json')) {
      out['minecraft:' + prefix + f.slice(0, -5)] = JSON.parse(fs.readFileSync(q, 'utf8'));
    }
  }
}

/** Load all fixture worldgen density functions, noises and noise settings. */
export function loadFixtureData() {
  const density = {};
  const noise = {};
  walkJson(path.join(FIXTURE_WORLDGEN, 'density_function'), '', density);
  walkJson(path.join(FIXTURE_WORLDGEN, 'noise'), '', noise);
  const read = (p) => JSON.parse(fs.readFileSync(path.join(FIXTURE_WORLDGEN, p), 'utf8'));
  return {
    density: new Map(Object.entries(density)),
    noise: new Map(Object.entries(noise)),
    settings: {
      nether: read('noise_settings/nether.json'),
      end: read('noise_settings/end.json'),
    },
  };
}

export function bigWords(v) {
  const u = BigInt.asUintN(64, v);
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

export function seedWords(seed) {
  const w = bigWords(BigInt(seed));
  return { seedLo: w[0], seedHi: w[1] };
}

/**
 * Write the per-name positional random factories (4 i32 each: seedLo lo/hi,
 * seedHi lo/hi), matching carver-aquifer-harness setupCore.
 */
export async function writeSeedTable(i32, ptr, ctx, names) {
  const { Xoroshiro263 } = await import(ROOT + 'app/js/local/vanilla26/noise263.js');
  for (let i = 0; i < names.length; i++) {
    const f = Xoroshiro263.fromHashOf(ctx.rootFactory, names[i]).forkPositional();
    const lo = bigWords(f.seedLo), hi = bigWords(f.seedHi);
    i32[(ptr >> 2) + i * 4] = lo[0];
    i32[(ptr >> 2) + i * 4 + 1] = lo[1];
    i32[(ptr >> 2) + i * 4 + 2] = hi[0];
    i32[(ptr >> 2) + i * 4 + 3] = hi[1];
  }
}

/**
 * Compile a fixture density root list for one seed and upload all d263 tables
 * (ops, intervals/splines, stacks, layers, interpolation grids, gradient,
 * doubles, roots) plus optional extra buffers to wasm memory. Calls
 * api.d263Setup so the core can evaluate the roots.
 *
 * @param {object} api loadCore() result
 * @param {object} opts {seed, defs, noise, rootIds, height, extras?: number[]}
 * @returns {Promise<{ctx, plan, rootsPtr, nroots, seedLo, seedHi, extraPtrs: number[], mem: object}>}
 */
export async function compileFixturePlan(api, opts) {
  const { seed, defs, noise, rootIds, height, extras = [] } = opts;
  const { loadDensityContext263, compileDensity263 } = await import(ROOT + 'app/js/local/vanilla26/density263.js');
  const ctx = loadDensityContext263({ seed, density: defs, noise });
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
  const rootBytes = nroots * 4;
  const extraTotal = extras.reduce((s, n) => s + align16(n), 0);
  const total = opBytes + tblBytes + stackBytes + layerBytes + gridBytes + valBytes +
    gradBytes + dblBytes + permBytes + gridValBytes + rootBytes + extraTotal;
  if (TABLES_BASE + align16(total) > D.byteLength) {
    throw new Error('dim-harness: tables do not fit in core memory (' + total + ')');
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
  const extraPtrs = extras.map((n) => alloc(n));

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
  api.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);

  const sw = seedWords(seed);
  return {
    ctx, plan, rootsPtr, nroots, seedLo: sw.seedLo, seedHi: sw.seedHi, extraPtrs,
    mem: { D, opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr },
  };
}

export function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

export const SNAPSHOT_DIR = path.join(ROOT, 'rustcore/tools/snapshots');

export function readSnapshot(name) {
  const p = path.join(SNAPSHOT_DIR, name);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function writeSnapshot(name, obj) {
  fs.mkdirSync(SNAPSHOT_DIR, { recursive: true });
  const p = path.join(SNAPSHOT_DIR, name);
  fs.writeFileSync(p, JSON.stringify(obj, null, 1) + '\n');
  return p;
}

/** Compare per-chunk hash entries against a snapshot file. */
export function compareSnapshot(snap, entries) {
  if (!snap || !Array.isArray(snap.chunks)) return { ok: false, mismatches: entries.length, first: 'missing or invalid snapshot' };
  if (snap.chunks.length !== entries.length) {
    return { ok: false, mismatches: Math.abs(snap.chunks.length - entries.length), first: 'chunk count ' + snap.chunks.length + ' != ' + entries.length };
  }
  let mismatches = 0, first = null;
  for (let i = 0; i < entries.length; i++) {
    const a = snap.chunks[i], b = entries[i];
    if (a.seed !== b.seed || a.cx !== b.cx || a.cz !== b.cz ||
        a.blockHash !== b.blockHash || a.biomeHash !== b.biomeHash) {
      mismatches++;
      if (!first) first = `${b.seed} ${b.cx},${b.cz} snapshot=${a.blockHash}/${a.biomeHash} got=${b.blockHash}/${b.biomeHash}`;
    }
  }
  return { ok: mismatches === 0, mismatches, first };
}
