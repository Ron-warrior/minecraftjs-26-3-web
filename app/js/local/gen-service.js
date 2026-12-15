// Worldgen service: runs the exact vanilla-exact generators off the main
// thread. Same code + same seed as the synchronous path (worldgen.js /
// nethergen.js / endergen.js), so bytes are identical — only the location
// changes. One GenService owns generators per dimension; caches inside them
// (bio/flat/populate areas) persist across chunks, which is the whole point:
// streaming 289 chunks never re-gens an origin twice.
//
// NOTE for the single-file build (tools/build.js inlines mesh-worker.js as
// __MESH_WORKER_SOURCE__): this entry needs the same treatment as
// __GEN_WORKER_SOURCE__ (classic script in a data: URL), with the server
// preferring it when present. Until then the dev/preview path loads this
// file as a module worker from src/, and the server falls back to
// synchronous genChunk when the worker is unavailable.
import { createGenerator } from './worldgen.js';
import { createNetherGenerator } from './nethergen.js';
import { createEndGenerator } from './endergen.js';
import { initBlocks } from '../modules/shared.js';
import { computeLightsFlat, serializeChunkWithLightsFlat, getLightStats } from './chunkio.js';

export class GenService {
  constructor(post) {
    this.post = post; // (message, transferList) => void
    this.gens = new Map(); // dim -> generator
    this.seed = 0;
    this.structures = true;
    this.worldType = 'default';
    this.generatorOptions = '';
  }

  genFor(dim) {
    let g = this.gens.get(dim);
    if (!g) {
      // worldType mirrors WorldType (overworld only; Nether/End ignore it,
      // like vanilla).
      const o = dim === 0 ? { structures: this.structures, worldType: this.worldType, generatorOptions: this.generatorOptions } : { structures: this.structures };
      g = dim === -1 ? createNetherGenerator(this.seed, o)
        : dim === 1 ? createEndGenerator(this.seed)
        : createGenerator(this.seed, o);
      this.gens.set(dim, g);
    }
    return g;
  }

  handle(msg) {
    switch (msg.type) {
      case 'init': {
        this.seed = typeof msg.seed === 'string' ? msg.seed : String(msg.seed ?? 0);
        this.structures = msg.structures !== false;
        this.worldType = typeof msg.worldType === 'string' ? msg.worldType : 'default';
        this.generatorOptions = typeof msg.generatorOptions === 'string' ? msg.generatorOptions : '';
        // Block tables for computeLights (opaque/emissive/filter per id).
        // Sent once by the server; stale/empty falls back to air-only lights.
        if (msg.blocksJson) { try { initBlocks(msg.blocksJson); } catch {} }
        this.gens.clear();
        this.post({ type: 'ready' });
        break;
      }
      case 'gen': {
        const { cx, cz, dim, token, fast } = msg;
        const t0 = Date.now();
        let out = null, error = null;
        try {
          const g = this.genFor(dim);
          out = (fast && g.genChunkBase) ? g.genChunkBase(cx, cz) : g.genChunk(cx, cz);
        } catch (e) { error = String((e && e.stack) || e); }
        // Lights + wire bytes computed here so the main thread only stores +
        // sends (serialize costs ~4-8ms/chunk — the frame budget at high RD).
        let data = null, bitMap = 0, light = null;
        try {
          const ls0 = getLightStats();
          const lc0 = ls0.chunks, lr0 = ls0.rust, lf0 = ls0.fallback;
          const lights = computeLightsFlat(out.sections);
          const ser = serializeChunkWithLightsFlat(out, lights);
          data = ser.data; bitMap = ser.bitMap;
          light = { chunks: ls0.chunks - lc0, rust: ls0.rust - lr0, fallback: ls0.fallback - lf0, error: ls0.error || null };
        } catch (e) { error = String((e && e.stack) || e); }
        const ms = Date.now() - t0;
        if (error || !out || !data) {
          this.post({ type: 'chunk', cx, cz, dim, token, ms, fast: !!fast, light, error: error || 'null-chunk' });
          break;
        }
        // Transfer the big arrays (worker copies are freshly genned, safe to neuter).
        const transfer = [];
        for (const s of out.sections) if (s) transfer.push(s.buffer);
        transfer.push(out.biomes.buffer);
        transfer.push(data.buffer);
        this.post({
          type: 'chunk', cx, cz, dim, token, ms,
          fast: !!fast, light,
          sections: out.sections, biomes: out.biomes,
          data, bitMap,
          chestLoot: out.chestLoot || [], spawns: out.spawns || [],
          tileLoot: out.tileLoot || [], spawners: out.spawners || [],
        }, transfer);
        break;
      }
      default: break;
    }
  }
}
