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
import { loadMcrs, mcrsLoadError } from '../../mcrs/loader.js';

const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now());

let gen = null;
let prof = null;

const snap = () => ({
  terrain: prof ? prof.terrain || 0 : 0,
  terrainN: prof ? prof.terrainN || 0 : 0,
  features: prof ? prof.features || 0 : 0,
  structures: prof ? prof.structures || 0 : 0,
  convert: prof ? prof.convert || 0 : 0,
});

// The init handler awaits the WASM load, so a `gen` that arrives in that
// window used to fail with 'worker is not initialised'. Hold those requests
// and run them in order once the adapter is built.
const pending = [];

function handleGen(m) {
  if (!gen) {
    pending.push(m);
    return;
  }
  run(m);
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
      wasmInfo = { impl: api && api.impl, error: mcrsLoadError() };
    } catch (err) {
      wasmInfo = { impl: 'js', error: String((err && err.message) || err) };
    }
    try {
      prof = {};
      gen = createGenerator263Adapter({
        seed: m.seed,
        data: m.data,
        blocks263: m.blocks263,
        biomes263: m.biomes263,
        blocks18: m.blocks18,
        biomes18: m.biomes18,
        prof,
      });
      const initMs = Date.now() - t0;
      // Tell the page whether the WASM core came up: a silent JS fallback is
      // the difference between 78 ms and ~500 ms of terrain per chunk.
      const info = gen._raw ? gen._raw().densityInfo : null;
      self.postMessage({
        type: 'ready', initMs,
        wasm: {
          impl: wasmInfo && wasmInfo.impl, load: wasmInfo && wasmInfo.error,
          density: !!(info && info.used), path: (info && info.error) || null,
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
  if (m.type !== 'gen') return;
  handleGen(m);
};

function run(m) {
  const { cx, cz, dim, token, fast, t } = m;
  const tRecv = Date.now();
  const before = snap();
  let out = null, error = null;
  const t0 = nowMs();
  try {
    if (!gen) throw new Error('26.3 worker is not initialised');
    out = fast ? gen.genChunkBase(cx, cz) : gen.genChunk(cx, cz);
  } catch (err) { error = String((err && err.stack) || err); }
  const cpuMs = nowMs() - t0;
  const after = snap();
  if (error || !out) {
    try {
      self.postMessage({ type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: !!fast, t, queueMs: tRecv - (t || tRecv), error: error || 'null-chunk' });
    } catch {}
    return;
  }
  // The feature pass reads neighbour terrain lazily, so the generator's own
  // "features" span also contains those terrain builds. Attribute the cost
  // once: terrain and structures are counted where they happen, and features
  // get the rest of the request.
  const stage = {
    terrain: Math.round(after.terrain - before.terrain),
    terrainN: after.terrainN - before.terrainN,
    structures: Math.round(after.structures - before.structures),
    convert: Math.round(after.convert - before.convert),
  };
  stage.features = Math.max(0, Math.round(cpuMs) - stage.terrain - stage.structures - stage.convert);
  let postMs = 0;
  try {
    const tp = nowMs();
    self.postMessage({
      type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: !!fast, t,
      queueMs: tRecv - (t || tRecv), stage,
      sections: out.sections, biomes: out.biomes,
      chestLoot: out.chestLoot || [], spawns: out.spawns || [],
      tileLoot: out.tileLoot || [], spawners: out.spawners || [],
      structures: out.structures || { starts: {}, References: {} },
    });
    postMs = nowMs() - tp;
  } catch (err) {
    self.postMessage({ type: 'chunk', cx, cz, dim, token, ms: Math.round(cpuMs), fast: !!fast, t, error: 'post failed: ' + String((err && err.message) || err) });
  }
  // The postMessage call itself is the only part of the transfer the worker can
  // time (the clone runs inside it); the rest is measured on the main thread.
  stage.post = Math.round(postMs);
}
