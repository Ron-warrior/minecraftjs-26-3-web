// 26.3 worldgen worker (separate, on-demand file: modules/gen263-worker.js).
//
// Full decoration (ores, features, structures) costs ~2.4 s per chunk, so it
// runs here instead of on the main thread. The page streams terrain + caves
// itself, then this worker's decorated chunk replaces the provisional one.
//
// Not inlined anywhere: the single-file page loads it with `new Worker(url)`
// (or a blob fallback), so the core page size does not change.
//
// Protocol (same shapes the 1.8 pool uses, so server.onGenMessage is shared):
//   in  { type:'init', seed, data, blocks263, biomes263, blocks18, biomes18 }
//   out { type:'ready', error? }
//   in  { type:'gen', cx, cz, dim, token, fast }
//   out { type:'chunk', cx, cz, dim, token, ms, fast, sections, biomes, ... }
//
// `fast` asks for terrain + caves only (the provisional chunk); otherwise the
// full decorated chunk. Output arrays are structured-cloned, never
// transferred: the adapter caches its chunks and would hand out detached
// buffers on a repeat request.
import { createGenerator263Adapter } from './gen263.js';

let gen = null;

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'init') {
    try {
      gen = createGenerator263Adapter({
        seed: m.seed,
        data: m.data,
        blocks263: m.blocks263,
        biomes263: m.biomes263,
        blocks18: m.blocks18,
        biomes18: m.biomes18,
      });
      self.postMessage({ type: 'ready' });
    } catch (err) {
      gen = null;
      self.postMessage({ type: 'ready', error: String((err && err.stack) || err) });
    }
    return;
  }
  if (m.type !== 'gen') return;
  const { cx, cz, dim, token, fast } = m;
  const t0 = Date.now();
  let out = null, error = null;
  try {
    if (!gen) throw new Error('26.3 worker is not initialised');
    out = fast ? gen.genChunkBase(cx, cz) : gen.genChunk(cx, cz);
  } catch (err) { error = String((err && err.stack) || err); }
  const ms = Date.now() - t0;
  if (error || !out) {
    self.postMessage({ type: 'chunk', cx, cz, dim, token, ms, fast: !!fast, error: error || 'null-chunk' });
    return;
  }
  self.postMessage({
    type: 'chunk', cx, cz, dim, token, ms, fast: !!fast,
    sections: out.sections, biomes: out.biomes,
    chestLoot: out.chestLoot || [], spawns: out.spawns || [],
    tileLoot: out.tileLoot || [], spawners: out.spawners || [],
    structures: out.structures || { starts: {}, References: {} },
  });
};
