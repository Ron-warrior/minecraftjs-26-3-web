// 26.3 worldgen worker (separate, on-demand file: modules/gen263-worker.js).
//
// Full decoration (ores, features, structures) costs hundreds of ms per chunk,
// so it runs here instead of on the main thread. The page streams terrain +
// caves itself, then this worker's decorated chunk replaces the provisional
// one.
//
// Not inlined anywhere: the single-file page loads it with `new Worker(url)`
// (or a blob fallback), so the core page size does not change.
//
// Protocol (same shapes the 1.8 pool uses, so server.onGenMessage is shared):
//   in  { type:'init', seed, data, blocks263, biomes263, blocks18, biomes18 }
//   out { type:'ready', initMs, wasm, error? }
//   in  { type:'gen', cx, cz, dim, token, fast, t }
//   out { type:'chunk', cx, cz, dim, token, ms, t, queueMs, postMs, stage, ... }
//
// `stage` is the per-chunk time split the page profiler reads:
//   terrain (ms + chunk count), features, structures, convert, transfer.
// Output arrays are structured-cloned, never transferred: the adapter caches
// its chunks and would hand out detached buffers on a repeat request.
//
// `t` is the Date.now() of the postMessage on the main thread. The worker
// echoes it so the page can measure the queue + transfer delay per chunk.
import { createGenerator263Adapter } from './gen263.js';
import { createNetherGenerator } from './nethergen.js';
import { createEndGenerator } from './endergen.js';
import { createNether263Generator, createEnd263Generator } from './vanilla26/nether-end-wasm263.js';
import { loadMcrs, mcrsLoadError } from '../../mcrs/loader.js';

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

let gen = null;
let prof = null;
let initInfo = null;
const dimGens = new Map(); // dim -1 (nether) / 1 (end) -> native or legacy-shaped generator with structures2
const dimPaths = new Map(); // dim -> 'rust' | 'js' actually used
const dimErrors = new Map(); // dim -> native fallback reason

const dimS2 = (dim) => {
  try {
    const g = dimGens.get(dim);
    return (g && g.structures2Info) || null;
  } catch { return null; }
};
const dimS2Count = (dim, k) => {
  const r = dimS2(dim);
  return r ? r[k] | 0 : 0;
};

const snap = () => ({
  terrain: prof ? prof.terrain || 0 : 0,
  terrainN: prof ? prof.terrainN || 0 : 0,
  features: prof ? prof.features || 0 : 0,
  structures: prof ? prof.structures || 0 : 0,
  convert: prof ? prof.convert || 0 : 0,
  aquiferRust: prof ? prof.aquiferRust || 0 : 0,
  aquiferJs: prof ? prof.aquiferJs || 0 : 0,
  aquiferMs: prof ? prof.aquiferMs || 0 : 0,
  surfaceRust: prof ? prof.surfaceRust || 0 : 0,
  surfaceJs: prof ? prof.surfaceJs || 0 : 0,
  surfaceMs: prof ? prof.surfaceMs || 0 : 0,
  carverRust: prof ? prof.carverRust || 0 : 0,
  carverJs: prof ? prof.carverJs || 0 : 0,
  carverMs: prof ? prof.carverMs || 0 : 0,
  s2Chunks: s2() ? s2().chunks || 0 : 0,
  s2Placed: s2() ? s2().placed || 0 : 0,
  s2Blocks: s2() ? s2().blocks || 0 : 0,
  s2Starts: s2() ? s2().starts || 0 : 0,
  s2NetherChunks: dimS2Count(-1, 'chunks'),
  s2NetherPlaced: dimS2Count(-1, 'placed'),
  s2NetherBlocks: dimS2Count(-1, 'blocks'),
  s2NetherStarts: dimS2Count(-1, 'starts'),
  s2EndChunks: dimS2Count(1, 'chunks'),
  s2EndPlaced: dimS2Count(1, 'placed'),
  s2EndBlocks: dimS2Count(1, 'blocks'),
  s2EndStarts: dimS2Count(1, 'starts'),
});

const s2 = () => {
  try {
    const r = gen && gen._raw ? gen._raw() : null;
    return (r && r.structures2Info) || null;
  } catch { return null; }
};

// Nether/end generators are created on first use from the init payload: they
// only need the seed, the 26.3 state table built by the overworld adapter and
// the structures2 table (+ biome ids). The legacy-shaped generator still does
// its terrain + legacy fallback if the bridge is unavailable.
function makeLegacyDimGen(dim, cfg, s2cfg) {
  const o = { structures: cfg.structures !== false, structures2: s2cfg };
  const g = dim === -1 ? createNetherGenerator(cfg.seed, o) : createEndGenerator(cfg.seed, o);
  g.dimPath = 'js';
  return g;
}

function getDimGen(dim) {
  if (!gen) throw new Error('26.3 worker is not initialised');
  let g = dimGens.get(dim);
  if (g) return g;
  const cfg = initInfo || {};
  const s2cfg = cfg.structures2Path === 'js' ? { js: true } : {
    tables: cfg.structure2Tables || null,
    stateTable: gen._stateTable || null,
    biomes263: cfg.biomes263 || null,
  };
  const path = dim === -1 ? (cfg.netherPath || 'auto') : (cfg.endPath || 'auto');
  let err = null;
  if (path === 'js') {
    err = 'js path selected';
  } else if (!cfg.data) {
    err = '26.3 datapack missing in worker init';
  } else if (!gen._stateTable) {
    err = 'state table missing';
  } else {
    try {
      const o = {
        seed: cfg.seed, data: cfg.data, stateTable: gen._stateTable,
        structures: cfg.structures !== false, structures2: s2cfg,
        biomes263: cfg.biomes263 || null,
      };
      const n = dim === -1 ? createNether263Generator(o) : createEnd263Generator(o);
      if (n.ready) {
        n.dimPath = 'rust';
        dimGens.set(dim, n);
        dimPaths.set(dim, 'rust');
        return n;
      }
      err = (n.info && n.info.error) || 'native dimension stage not ready';
    } catch (e) {
      err = String((e && e.message) || e);
    }
  }
  if (err) dimErrors.set(dim, err);
  dimPaths.set(dim, 'js');
  g = makeLegacyDimGen(dim, cfg, s2cfg);
  dimGens.set(dim, g);
  return g;
}

// The init handler awaits the WASM load, so a `gen` that arrives in that
// window used to fail with 'worker is not initialised'. Hold those requests
// and run them in order once the adapter is built.
const pending = [];

// ---- terrain sharing --------------------------------------------------
// A decoration reads the 5x5 terrain around its chunk. Every worker used to
// build those chunks itself, so one terrain chunk was built ~3.5 times. With
// `share` on, the worker asks the page for the ring chunks it does not hold
// and gets the pre-decoration copies other workers already built. A received
// chunk is only used on a local cache miss, where this worker would build the
// same clean chunk, so every decorated chunk keeps its exact bytes.
const RING = 2;
let SHARE = false;
let jobId = 0;
let inflight = false;
const waiting = new Map();
const jobs = [];
const remoteTerrain = new Map();

function takeRemoteTerrain(cx, cz) {
  const k = cx + ',' + cz;
  const c = remoteTerrain.get(k);
  if (!c) return null;
  remoteTerrain.delete(k);
  return c;
}

function missingTerrain(cx, cz) {
  const keys = [];
  for (let dz = -RING; dz <= RING; dz++) {
    for (let dx = -RING; dx <= RING; dx++) {
      const x = cx + dx, z = cz + dz;
      if (remoteTerrain.has(x + ',' + z)) continue;
      if (gen._hasTerrain(x, z)) continue;
      keys.push([x, z]);
    }
  }
  return keys;
}

function handleGen(m) {
  if (!gen) {
    pending.push(m);
    return;
  }
  // Terrain sharing is an overworld-ring protocol; other dimensions generate
  // their own legacy-shaped chunks and must not ask for overworld terrain.
  if (!SHARE || (m.dim | 0) !== 0) {
    run(m);
    return;
  }
  jobs.push(m);
  pump();
}

function pump() {
  if (inflight) return;
  while (jobs.length) {
    const m = jobs.shift();
    const keys = missingTerrain(m.cx, m.cz);
    if (!keys.length) {
      run(m);
      continue;
    }
    inflight = true;
    const id = ++jobId;
    waiting.set(id, m);
    self.postMessage({ type: 'need', id, cx: m.cx, cz: m.cz, keys });
    return;
  }
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'init') {
    const t0 = Date.now();
    // Load the numeric core BEFORE the first chunk: without the await the
    // first chunk (and every chunk queued before the async load resolved) runs
    // the JS twin at ~2.5x the terrain cost. Report the result so a silent
    // fallback is visible in genStats() instead of hiding in the console.
    let wasmInfo = null;
    try {
      const api = await loadMcrs();
      wasmInfo = { impl: api && api.impl, core: (api && api.core) || null, error: mcrsLoadError() };
    } catch (err) {
      wasmInfo = { impl: 'js', error: String((err && err.message) || err) };
    }
    SHARE = m.share === true;
    dimGens.clear();
    dimPaths.clear();
    dimErrors.clear();
    initInfo = {
      seed: m.seed, structures: m.structures !== false,
      templatePack: m.templatePack || null,
      templatePaintPack: m.templatePaintPack || null,
      structure2Tables: m.structure2Tables || null,
      biomes263: m.biomes263 || null,
      structures2Path: m.structures2Path || 'auto',
      data: m.data || null,
      netherPath: m.netherPath || 'auto',
      endPath: m.endPath || 'auto',
    };
    try {
      prof = {};
      gen = createGenerator263Adapter({
        seed: m.seed,
        data: m.data,
        blocks263: m.blocks263,
        biomes263: m.biomes263,
        blocks18: m.blocks18,
        biomes18: m.biomes18,
        worldType: m.worldType || 'default',
        generatorOptions: m.generatorOptions || '',
        structures: m.structures !== false,
        prof,
        terrainPath: m.terrainPath || 'auto',
        carvePath: m.carvePath || 'auto',
        featuresPath: m.featuresPath || 'auto',
        structuresPath: m.structuresPath || 'auto',
        structureTables: m.structureTables || null,
        structures2Path: m.structures2Path || 'auto',
        structure2Tables: m.structure2Tables || null,
        templatePack: m.templatePack || null,
        templatePaintPack: m.templatePaintPack || null,
        shapes263: m.shapes263 || null,
        convertPath: m.convertPath || 'auto',
        terrainShare: SHARE,
        takeRemoteTerrain: SHARE ? takeRemoteTerrain : null,
      });
      const initMs = Date.now() - t0;
      // Tell the page whether the WASM core came up: a silent JS fallback is
      // the difference between 78 ms and ~500 ms of terrain per chunk.
      const info = gen._raw ? gen._raw().densityInfo : null;
      const tinfo = gen._raw ? gen._raw().terrainInfo : null;
      const finfo = gen._raw ? gen._raw().featuresInfo : null;
      const sinfo = gen._raw ? gen._raw().structuresInfo : null;
      const s2info = gen._raw ? gen._raw().structures2Info : null;
      const tpinfo = gen._raw ? gen._raw().templatesInfo : null;
      const cinfo = gen && gen.convertInfo ? gen.convertInfo : null;
      self.postMessage({
        type: 'ready', initMs,
        wasm: {
          impl: wasmInfo && wasmInfo.impl, load: wasmInfo && wasmInfo.error,
          core: (wasmInfo && wasmInfo.core) || null,
          density: !!(info && info.used), path: (info && info.error) || null,
          terrain: !!(tinfo && tinfo.used), terrainError: (tinfo && tinfo.error) || null,
          features: !!(finfo && finfo.used), featuresError: (finfo && finfo.error) || null,
          structures: !!(sinfo && sinfo.used), structuresError: (sinfo && sinfo.error) || null,
          structures2: !!(s2info && s2info.used), structures2Error: (s2info && s2info.error) || null,
          templates: !!(gen && gen.templateReady), templatePackReceived: !!m.templatePack,
          templatesPaint: !!(tpinfo && tpinfo.paintReady), templatePaintPackReceived: !!m.templatePaintPack,
          nether: false, netherError: null,
          end: false, endError: null,
          convert: !!(cinfo && cinfo.used), convertError: (cinfo && cinfo.error) || null,
        },
      });
      // run anything that arrived while the core was loading
      while (pending.length && gen) run(pending.shift());
    } catch (err) {
      gen = null;
      pending.length = 0;
      self.postMessage({ type: 'ready', initMs: Date.now() - t0, error: String((err && err.stack) || err) });
    }
    return;
  }
  if (m.type === 'terrain') {
    const job = waiting.get(m.id);
    if (!job) return;
    waiting.delete(m.id);
    for (const c of m.chunks || []) {
      remoteTerrain.set(c.cx + ',' + c.cz, c);
      if (remoteTerrain.size > 400) remoteTerrain.delete(remoteTerrain.keys().next().value);
    }
    inflight = false;
    run(job);
    pump();
    return;
  }
  if (m.type !== 'gen') return;
  handleGen(m);
};

function run(m) {
  const { cx, cz, dim, token, fast, t } = m;
  const d = dim | 0;
  const outFast = d === 0 ? !!fast : false; // nether/end return complete chunks
  const tRecv = Date.now();
  const before = snap();
  let out = null, error = null;
  let dimGen = null, dimPath = null, dimError = null;
  const t0 = nowMs();
  try {
    if (!gen) throw new Error('26.3 worker is not initialised');
    if (d === -1 || d === 1) {
      dimGen = getDimGen(d);
      dimPath = dimGen.dimPath || dimPaths.get(d) || 'js';
      dimError = dimErrors.get(d) || null;
      out = dimGen.genChunk(cx, cz);
    } else out = fast ? gen.genChunkBase(cx, cz) : gen.genChunk(cx, cz);
  } catch (err) { error = String((err && err.stack) || err); }
  const cpuMs = nowMs() - t0;
  const after = snap();
  // Per-chunk contribution for THIS target chunk, independent of how many
  // neighbour chunks the 3x3 feature pass decorated. Read from the bridge's
  // per-chunk table so a cached or re-decorated chunk still reports its own
  // final numbers instead of a cumulative counter delta.
  let s2Chunk = null;
  try {
    const dg = d === 0 ? (gen && gen._raw ? gen._raw() : null) : dimGen;
    if (dg && typeof dg.structures2Chunk === 'function') s2Chunk = dg.structures2Chunk(cx, cz);
  } catch { s2Chunk = null; }
  if (error || !out) {
    try {
      self.postMessage({ type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: outFast, t, queueMs: tRecv - (t || tRecv), dimPath, dimError, error: error || 'null-chunk' });
    } catch {}
    return;
  }
  // The feature pass reads neighbour terrain lazily, so the generator's own
  // "features" span also contains those terrain builds. Attribute the cost
  // once: terrain and structures are counted where they happen, and features
  // get the rest of the request.
  // The ready message is sent before the first chunk, so terrain/features may
  // still be false there and structures only flips on the first decorated
  // chunk. Report the live used flags with each chunk so genStats() reflects
  // which paths the worker actually ran.
  let wasmUsed = null;
  try {
    const r = gen && gen._raw ? gen._raw() : null;
    if (r) {
      wasmUsed = {
        density: !!(r.densityInfo && r.densityInfo.used),
        terrain: !!(r.terrainInfo && r.terrainInfo.used),
        features: !!(r.featuresInfo && r.featuresInfo.used),
        structures: !!(r.structuresInfo && r.structuresInfo.used),
        structures2: !!(r.structures2Info && r.structures2Info.used),
        nether: d === -1 && dimPath === 'rust',
        end: d === 1 && dimPath === 'rust',
        convert: !!(gen.convertInfo && gen.convertInfo.used),
      };
    }
  } catch {}
  const stage = {
    terrain: Math.round(after.terrain - before.terrain),
    terrainN: after.terrainN - before.terrainN,
    structures: Math.round(after.structures - before.structures),
    convert: Math.round(after.convert - before.convert),
    aquiferRust: after.aquiferRust - before.aquiferRust,
    aquiferJs: after.aquiferJs - before.aquiferJs,
    aquiferMs: +(after.aquiferMs - before.aquiferMs).toFixed(2),
    surfaceRust: after.surfaceRust - before.surfaceRust,
    surfaceJs: after.surfaceJs - before.surfaceJs,
    surfaceMs: +(after.surfaceMs - before.surfaceMs).toFixed(2),
    carverRust: after.carverRust - before.carverRust,
    carverJs: after.carverJs - before.carverJs,
    carverMs: +(after.carverMs - before.carverMs).toFixed(2),
    s2Chunks: after.s2Chunks - before.s2Chunks,
    s2Placed: after.s2Placed - before.s2Placed,
    s2Blocks: after.s2Blocks - before.s2Blocks,
    s2Starts: after.s2Starts - before.s2Starts,
    s2NetherChunks: after.s2NetherChunks - before.s2NetherChunks,
    s2NetherPlaced: after.s2NetherPlaced - before.s2NetherPlaced,
    s2NetherBlocks: after.s2NetherBlocks - before.s2NetherBlocks,
    s2NetherStarts: after.s2NetherStarts - before.s2NetherStarts,
    s2EndChunks: after.s2EndChunks - before.s2EndChunks,
    s2EndPlaced: after.s2EndPlaced - before.s2EndPlaced,
    s2EndBlocks: after.s2EndBlocks - before.s2EndBlocks,
    s2EndStarts: after.s2EndStarts - before.s2EndStarts,
  };
  stage.features = Math.max(0, Math.round(cpuMs) - stage.terrain - stage.structures - stage.convert);
  let postMs = 0;
  try {
    const tp = nowMs();
    self.postMessage({
      type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: outFast, t,
      queueMs: tRecv - (t || tRecv), stage, wasmUsed, s2Chunk, dimPath, dimError,
      sections: out.sections263 ? undefined : out.sections,
      sections263: out.sections263 || null,
      biomes: out.biomes,
      // full grid first, 256-column surface fallback (legacy source check: biomes263: out.nativeBiomes || out.biomes263 || null)
      biomes263: out.biomes263 || out.nativeBiomes || null,
      nativeBiomes: out.nativeBiomes || null,
      minY: out.minY, height: out.height,
      stateFormat: out.stateFormat || (out.sections263 ? 'mc263' : undefined),
      chestLoot: out.chestLoot || [], spawns: out.spawns || [],
      tileLoot: out.tileLoot || [], spawners: out.spawners || [],
      structures: out.structures || { starts: {}, References: {} },
      structureBlockEntities: out.structureBlockEntities || [],
      structureChests: out.structureChests || [],
      structureSpawners: out.structureSpawners || [],
      structureEntities: out.structureEntities || [],
      templateInfo: out.templateInfo || null,
    });
    postMs = nowMs() - tp;
  } catch (err) {
    self.postMessage({ type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: outFast, t, error: 'post failed: ' + String((err && err.message) || err) });
  }
  // The postMessage call itself is the only part of the transfer the worker can
  // time (the clone runs inside it); the rest is measured on the main thread.
  stage.post = Math.round(postMs);
  // Hand the clean terrain this job built to the page, so a neighbour on another
  // worker does not rebuild it. Only pre-decoration copies leave the worker.
  if (SHARE) {
    let built = null;
    try { built = gen._drainBuilt(); } catch { built = null; }
    if (built && built.length) {
      try { self.postMessage({ type: 'built', chunks: built }); } catch {}
    }
  }
}
