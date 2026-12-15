// d263-diff.mjs — differential check of the Rust core against the WAT core.
//
//   node rustcore/tools/d263-diff.mjs app/mcrs/pkg/mcrs_core.wasm  > /tmp/wat.json
//   node rustcore/tools/d263-diff.mjs rustcore/target/wasm32-unknown-unknown/release/mcjs_core.wasm > /tmp/rust.json
//   diff /tmp/wat.json /tmp/rust.json
//
// Loads one core through the real loader (loadMcrs + mcrsSync), builds the real
// 26.3 density tables with compileDensity263 and writes them into core memory
// exactly like app/js/local/vanilla26/density-wasm263.js. Then prints hashes of
// the density volume, the climate grid, the biome search and d263_fuzz.
import fs from 'node:fs';
import crypto from 'node:crypto';

const wasmPath = process.argv[2];
if (!wasmPath) throw new Error('usage: node d263-diff.mjs <core.wasm>');
const ROOT = new URL('../../', import.meta.url).pathname;

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + wasmPath));
const { loadMcrs, mcrsSync } = await import(ROOT + 'app/mcrs/loader.js');
const { loadDensityContext263, compileDensity263 } = await import(ROOT + 'app/js/local/vanilla26/density263.js');

const api = await loadMcrs();
if (!api || api.impl !== 'wasm') throw new Error('core did not load: ' + (api && api.impl));
const sync = mcrsSync();

const hash = (buf) => crypto.createHash('sha256').update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength)).digest('hex').slice(0, 32);

const D263_BASE = 6553600;
const D263_SLOT = 1310720;
const GRADIENT = [
  1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1, 0,
  1, 0, 1, -1, 0, 1, 1, 0, -1, -1, 0, -1,
  0, 1, 1, 0, -1, 1, 0, 1, -1, 0, -1, -1,
  1, 1, 0, 0, -1, 1, -1, 1, 0, 0, -1, -1,
];
const align16 = (n) => (n + 15) & ~15;

// Same table writer as createWasmDensity263 (kept in sync by hand; the live
// page uses that module, this script pins the core outputs).
function makeBridge({ ctx, rootId, minY, height, slot, volume: wantVolume }) {
  const base = D263_BASE + slot * D263_SLOT;
  const plan = compileDensity263(ctx, rootId);
  const mem = sync.mcrsMemory();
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
  const quartH = Math.floor(height / 4);
  const climateBytes = 4 * quartH * 4 * nroots * 4;
  const grids = plan.grids.map((g) => {
    const w = Math.ceil(16 / g.cellXZ) + 1;
    const h = Math.ceil(height / g.cellY) + 1;
    return { ...g, w, h, d: w, bytes: w * h * w * 4 };
  });
  const gridValBytes = grids.reduce((s, g) => s + g.bytes, 0);
  const outBytes = wantVolume ? 16 * height * 16 * 4 : 0;
  const total = opBytes + tblBytes + stackBytes + layerBytes + gridBytes + valBytes +
    gradBytes + dblBytes + permBytes + gridValBytes + outBytes + nroots * 4 + climateBytes;
  if (base + align16(total) > D.byteLength) throw new Error('tables do not fit: need ' + (base + align16(total)) + ' have ' + D.byteLength);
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
  const rootsPtr = alloc(nroots * 4);
  const climatePtr = alloc(climateBytes);
  const outPtr = wantVolume ? alloc(outBytes) : 0;

  const i32 = new Int32Array(D);
  const u8 = new Uint8Array(D);
  const dv = new DataView(D);
  const intervalBytes = plan.intervals.length * 4;
  const ops = plan.ops.slice();
  for (let i = 0; i < plan.opCount; i++) if (ops[i * 16] === 31) ops[i * 16 + 4] += intervalBytes;
  i32.set(ops, opsPtr >> 2);
  i32.set(plan.intervals, tblPtr >> 2);
  i32.set(plan.splines, (tblPtr + intervalBytes) >> 2);
  if (plan.doubles.length) new Float64Array(D, dblPtr, plan.doubles.length).set(plan.doubles);
  new Float32Array(D, gradPtr, GRADIENT.length).set(GRADIENT);
  i32.set(plan.roots, rootsPtr >> 2);

  let permAt = permPtr, layerAt = layerPtr, layerIndex = 0, stackAt = stackPtr;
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
  const rc = sync.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);
  if (rc !== 0) throw new Error('d263_setup failed');
  return {
    plan,
    volume: wantVolume ? new Float32Array(D, outPtr, 16 * height * 16) : null,
    climate: new Float32Array(D, climatePtr, 4 * quartH * 4 * nroots),
    nroots,
    quartH,
    fill(cx, cz) {
      sync.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);
      const r = sync.d263Chunk(plan.roots[0], cx, cz, minY, height, outPtr, plan.gridCount);
      if (r !== 0) throw new Error('d263_chunk rc ' + r);
      return new Float32Array(D, outPtr, 16 * height * 16).slice();
    },
    climateAt(cx, cz) {
      sync.d263Setup(opsPtr, tblPtr, stackPtr, layerPtr, gridPtr, valPtr, stampPtr, gradPtr, dblPtr);
      const r = sync.d263Grid(rootsPtr, this.nroots, 4, this.quartH, 4,
        cx * 16, minY, cz * 16, 4, 4, 4, climatePtr);
      if (r !== 0) throw new Error('d263_grid rc ' + r);
      return new Float32Array(D, climatePtr, 4 * this.quartH * 4 * this.nroots).slice();
    },
  };
}

const load = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const gen = load('app/data/gen263.json');
const toMap = (o) => {
  const m = new Map();
  for (const [k, v] of Object.entries(o || {})) m.set(k, v);
  return m;
};
// Optional env overrides so the engine window (minY 0, height 256) and other
// seeds are covered too: SEED=0 MINY=0 HEIGHT=256 node ...
const SEED = process.env.SEED || '42';
const minY = process.env.MINY !== undefined ? Number(process.env.MINY) : gen.settings.noise.min_y | 0;
const height = process.env.HEIGHT !== undefined ? Number(process.env.HEIGHT) : gen.settings.noise.height | 0;
const ctx = loadDensityContext263({ seed: SEED, density: toMap(gen.density), noise: toMap(gen.noise) });

const out = {
  wasm: wasmPath,
  selftest: sync.impl + ':' + (api.mcrsSelftest ? api.mcrsSelftest() : 'n/a'),
  version: api.d263Version ? api.d263Version() : null,
  density: {},
  climate: {},
  biome: {},
  fuzz: {},
};

const root = makeBridge({ ctx, rootId: 'minecraft:overworld/final_density', minY, height, slot: 0, volume: true });
const climate = makeBridge({
  ctx, minY, height, slot: 1, volume: false,
  rootId: [
    'minecraft:overworld/temperature', 'minecraft:overworld/vegetation',
    'minecraft:overworld/continents', 'minecraft:overworld/erosion',
    'minecraft:overworld/depth', 'minecraft:overworld/ridges',
  ],
});
for (const [cx, cz] of [[0, 0], [3, -2], [-7, 11]]) {
  out.density[cx + ',' + cz] = hash(root.fill(cx, cz));
  out.climate[cx + ',' + cz] = hash(climate.climateAt(cx, cz));
}

// Biome search on deterministic synthetic tables (the real row table is built
// by BiomeSource263 in JS; the WASM side only sees bounds + offsets + cells).
{
  const n = 257;
  const nb = n * 12;
  const no = n * 1;
  const maxCells = 400;
  const mem = sync.mcrsMemory();
  const D = mem.buffer;
  const base = D263_BASE + 2 * D263_SLOT;
  let ptr = base;
  const alloc = (b) => { const p = ptr; ptr += align16(b); return p; };
  const boundsPtr = alloc(nb * 4);
  const offPtr = alloc(no * 8);
  const cellsPtr = alloc(maxCells * 24);
  const resPtr = alloc(maxCells * 4);
  const bounds = new Int32Array(D, boundsPtr, nb);
  const offs = new Float64Array(D, offPtr, no);
  let s = 12345;
  const rnd = () => (s = (s * 1103515245 + 12345) >>> 0) / 4294967296;
  for (let i = 0; i < n; i++) {
    for (let d = 0; d < 6; d++) {
      const lo = Math.trunc((rnd() - 0.5) * 20000);
      const hi = lo + Math.trunc(rnd() * 6000);
      bounds[i * 12 + d * 2] = lo;
      bounds[i * 12 + d * 2 + 1] = hi;
    }
    offs[i] = rnd() * 40 - 20;
  }
  const cells = new Int32Array(D, cellsPtr, maxCells * 6);
  for (let c = 0; c < maxCells; c++) for (let d = 0; d < 6; d++) cells[c * 6 + d] = Math.trunc((rnd() - 0.5) * 30000);
  const rc = sync.d263Biome(boundsPtr, offPtr, n, cellsPtr, maxCells, resPtr);
  const res = new Int32Array(D, resPtr, maxCells);
  out.biome = { rc, hash: hash(res), first: Array.from(res.slice(0, 8)) };
}

// d263_fuzz over deterministic inputs.
{
  const parts = [];
  for (let i = 0; i < 200; i++) {
    const x = (i * 37) % 511 - 255, y = (i * 71) % 383 - 64, z = (i * 53) % 511 - 255;
    parts.push(sync.d263Fuzz(0x1234abcd >>> 0, 0x0badf00d | 0, x, y, z));
  }
  out.fuzz = { hash: hash(Int32Array.from(parts)), first: parts.slice(0, 8) };
}

console.log(JSON.stringify(out, null, 1));
