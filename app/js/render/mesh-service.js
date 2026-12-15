// Chunk meshing service. Stateless apart from the model data: every build request carries a world slice
// (world/slice.js), so any number of these can run in parallel workers (see MeshPool).
import { initBlocks, blocks, staticCollisionBoxes } from '../world/blocks.js';
import { resolveState } from '../world/blockstates.js';
import { initBiomes } from '../world/biomes.js';
import { SliceWorld } from '../world/slice.js';
import { ModelStore } from './models.js';
import { AtlasLookup } from './atlas.js';
import { Mesher } from './mesher.js';
import { platform } from '../platform/platform.js';
import { WasmMesh263, setEngineDeps } from '../local/vanilla26/engine-wasm263.js';

export class MeshService {
  constructor(post) {
    this.post = post; // (message, transferList) => void
    this.mesher = null;
    this.pendingOptions = null;
    this.wasmMesh = null;
    this.meshJs = false;
  }

  handle(msg) {
    switch (msg.type) {
      case 'init': {
        initBlocks(msg.blocksJson, msg.shapesJson);
        initBiomes(msg.biomesJson, msg.grass, msg.foliage);
        const store = new ModelStore(msg.models, msg.blockstates, new AtlasLookup(msg.atlas));
        const opts = this.mesher ? this.mesher.options : this.pendingOptions;
        this.mesher = new Mesher(null, store);
        if (opts) Object.assign(this.mesher.options, opts);
        this.meshJs = !!msg.meshJs;
        this.wasmMesh = null;
        setEngineDeps({ blocks, staticCollisionBoxes, resolveState });
        if (!this.meshJs && typeof globalThis.__MCRS_WASM_BYTES__ === 'string') {
          try {
            const bin = atob(globalThis.__MCRS_WASM_BYTES__);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes), {});
            this.wasmMesh = new WasmMesh263(inst.exports, inst.exports.memory, this.mesher);
          } catch (e) { this.wasmMesh = null; }
        }
        this.post({ type: 'ready' });
        break;
      }
      case 'options':
        if (this.mesher) {
          Object.assign(this.mesher.options, msg.options);
          // stateModels is a plain array in both meshers (1.8 and 26.3); calling
          // .clear() here threw and killed world load after an options change.
          if (this.mesher.stateModels && typeof this.mesher.stateModels.fill === 'function') {
            this.mesher.stateModels.fill(undefined);
          } else if (this.mesher.stateModels && typeof this.mesher.stateModels.clear === 'function') {
            this.mesher.stateModels.clear();
          }
        } else this.pendingOptions = msg.options;
        break;
      case 'build': {
        if (!this.mesher) break;
        const sl = msg.slice;
        let res = null;
        const t0 = Date.now();
        const world = new SliceWorld(sl);
        try {
          if (msg.lod && this.wasmMesh && this.wasmMesh.stats) this.wasmMesh.stats.lodSkip = (this.wasmMesh.stats.lodSkip || 0) + 1;
          if (this.wasmMesh && this.wasmMesh.ok && !msg.lod && !this.meshJs && this.mesher.options.alt !== false) {
            res = this.wasmMesh.build(this.mesher, world, sl.x, sl.y, sl.z);
          }
          if (!res) res = this.mesher.buildSection(world, sl.x, sl.y, sl.z, !!msg.lod);
        } catch (err) { console.error('mesh error', err); }
        const ms = Date.now() - t0;
        const wm = this.wasmMesh
          ? { ok: this.wasmMesh.ok, error: this.wasmMesh.error, stats: { ...this.wasmMesh.stats, error: this.wasmMesh.error } }
          : { ok: false, error: this.meshJs ? 'mesh=js' : 'wasm unavailable', stats: { builds: 0, rust: 0, fallback: 0, rustMs: 0 } };
        const head = { type: 'built', x: sl.x, y: sl.y, z: sl.z, gen: msg.gen, token: msg.token, ms, wm };
        if (!res) { this.post({ ...head, empty: true }); break; }
        this.post({ ...head, ...res }, [res.solid.buffer, res.cutout.buffer, res.translucent.buffer]);
        break;
      }
      default: break;
    }
  }
}

// In-thread stand-in with the same postMessage/onmessage shape as a Worker
export class LocalMeshWorker {
  constructor() {
    this.onmessage = null;
    this.queue = [];
    this.service = new MeshService((m) => { if (this.onmessage) setTimeout(() => this.onmessage({ data: m }), 0); });
  }
  postMessage(msg) {
    // Builds are spread out so they don't block a whole frame
    if (msg.type === 'build') { this.queue.push(msg); if (!this.scheduled) { this.scheduled = true; setTimeout(() => this._drain(), 0); } }
    else this.service.handle(msg);
  }
  _drain() {
    this.scheduled = false;
    const start = Date.now();
    while (this.queue.length && Date.now() - start < 8) this.service.handle(this.queue.shift());
    if (this.queue.length) { this.scheduled = true; setTimeout(() => this._drain(), 0); }
  }
  terminate() {}
}

// Several mesh workers behind one Worker-like interface. Builds go to the least busy worker;
// other messages (init, options) are broadcast. onmessage receives results from all of them.
export class MeshPool {
  // opts.classic: the worker script is a classic (non-module) script
  constructor(url, count, opts = {}) {
    this.onmessage = null;
    this.workers = [];
    const hook = (w) => {
      w.busy = 0;
      w.onmessage = (e) => {
        if (e.data.type === 'built') w.busy--;
        if (this.onmessage) this.onmessage(e);
      };
      this.workers.push(w);
    };
    for (let i = 0; i < count; i++) {
      const w = platform().createWorker(url, opts);
      if (!w) break;
      hook(w);
    }
    if (!this.workers.length) hook(new LocalMeshWorker());
    this.size = this.workers.length;
  }

  postMessage(msg, transfer) {
    if (msg.type === 'build') {
      let best = this.workers[0];
      for (const w of this.workers) if (w.busy < best.busy) best = w;
      best.busy++;
      best.postMessage(msg, transfer);
      return;
    }
    for (const w of this.workers) w.postMessage(msg);
  }

  // Resolves when every worker has answered 'ready' to an init message
  init(msg) {
    let pending = this.workers.length;
    return new Promise((resolve) => {
      const prev = this.onmessage;
      this.onmessage = (e) => {
        if (e.data.type === 'ready') { if (--pending === 0) { this.onmessage = prev; resolve(); } } else if (prev) prev(e);
      };
      for (const w of this.workers) w.postMessage(msg);
    });
  }
}
