// Chunk meshing service. Stateless apart from the model data: every build request carries a world slice
// (world/slice.js), so any number of these can run in parallel workers (see MeshPool).
import { initBlocks, blocks, staticCollisionBoxes } from '../world/blocks.js';
import { resolveState } from '../world/blockstates.js';
import { initBiomes } from '../world/biomes.js';
import { SliceWorld } from '../world/slice.js';
import { ModelStore } from './models.js';
import { AtlasLookup } from './atlas.js';
import { Mesher } from './mesher.js';
import { Mesher263, SliceWorld263 } from './mesher263.js';
import { initBlocks263 } from '../world/blocks263.js';
import { initRender263, renderStateCount263 } from '../world/render263.js';
import { initBiomes263 } from '../world/biomes263.js';
import { initShapes263 } from '../world/shapes263.js';
import { initTint263 } from './tint263.js';
import { platform } from '../platform/platform.js';
import { WasmMesh263, setEngineDeps } from '../local/vanilla26/engine-wasm263.js';
import { WasmSection263 } from './mesh-wasm263.js';

export class MeshService {
  constructor(post) {
    this.post = post; // (message, transferList) => void
    this.mesher = null;
    this.mesher263 = null;
    this.pendingOptions = null;
    this.wasmMesh = null;
    this.wasmMesh263 = null;
    this.wasmSection263 = null;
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
        let wasmBytes = null, wasmModule = null;
        if (!this.meshJs && typeof globalThis.__MCRS_WASM_BYTES__ === 'string') {
          try {
            const bin = atob(globalThis.__MCRS_WASM_BYTES__);
            wasmBytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) wasmBytes[i] = bin.charCodeAt(i);
            wasmModule = new WebAssembly.Module(wasmBytes);
            const inst = new WebAssembly.Instance(wasmModule, {});
            this.wasmMesh = new WasmMesh263(inst.exports, inst.exports.memory, this.mesher);
          } catch (e) { this.wasmMesh = null; wasmModule = null; }
        }
        // Optional native 26.3 mesher: the page init message must carry the
        // 26.3 registries/assets (see the report / game init wiring). Without
        // them the legacy mesher above still runs unchanged.
        this.mesher263 = null; this.wasmMesh263 = null; this.wasmSection263 = null;
        try {
          const m = msg.mc263 || {};
          if (m.blocks || msg.blocks263) { try { initBlocks263(m.blocks || msg.blocks263); } catch {} }
          if (m.render || msg.render263) { try { initRender263(m.render || msg.render263); } catch {} }
          if (m.biomes || msg.biomes263) { try { initBiomes263(m.biomes || msg.biomes263); } catch {} }
          if (m.shapes || msg.shapes263) { try { initShapes263(m.shapes || msg.shapes263, m.states || msg.states263 || msg.mc263States || null); } catch {} }
          const grassMap = m.grassMap || msg.grassMap263;
          const foliageMap = m.foliageMap || msg.foliageMap263;
          if (grassMap && foliageMap) { try { initTint263(grassMap, foliageMap); } catch {} }
          const statesData = m.states || msg.states263 || msg.mc263States;
          if (statesData && renderStateCount263() > 0) {
            this.mesher263 = new Mesher263(store, statesData);
            if (opts) Object.assign(this.mesher263.options, opts);
            // Default 26.3 fast path: the ported Rust section builder
            // (k_section_build); the JS Mesher263 is the fallback on any error.
            if (!this.meshJs && wasmModule) {
              try {
                const inst = new WebAssembly.Instance(wasmModule, {});
                const section = new WasmSection263(inst.exports, inst.exports.memory, this.mesher263, {
                  grassPixels: grassMap || msg.grass || null,
                  foliagePixels: foliageMap || msg.foliage || null,
                });
                this.wasmSection263 = section.ok ? section : null;
              } catch (e) {
                console.warn('[mesh] Rust 26.3 section builder unavailable, using JS', e);
                this.wasmSection263 = null;
              }
            }
          }
        } catch (e) { this.mesher263 = null; this.wasmMesh263 = null; this.wasmSection263 = null; }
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
        if (this.mesher263) {
          Object.assign(this.mesher263.options, msg.options);
          if (this.mesher263.stateModels && typeof this.mesher263.stateModels.fill === 'function') {
            this.mesher263.stateModels.fill(undefined);
          }
        }
        break;
      case 'build': {
        if (!this.mesher && !this.mesher263) break;
        const sl = msg.slice;
        let res = null;
        const t0 = Date.now();
        const native = sl.stateFormat === 'mc263';
        const world = native ? new SliceWorld263(sl) : new SliceWorld(sl);
        const mesher = native ? this.mesher263 : this.mesher;
        const wasm = native ? this.wasmSection263 : this.wasmMesh;
        if (mesher) {
          try {
            let useWasm = wasm && wasm.ok && !this.meshJs && mesher.options.alt !== false;
            if (useWasm) {
              try {
                res = wasm.build(native ? mesher : mesher, world, sl.x, sl.y, sl.z, !!msg.lod);
              } catch (err) {
                if (err && err.truncated) {
                  // Dense section exceeded the fixed layer cap: rebuild in JS.
                  res = null;
                } else {
                  console.warn('[mesh] Rust section build failed, falling back to JS', err);
                  if (native) { if (this.wasmSection263) this.wasmSection263.ok = false; }
                  else this.wasmMesh = null;
                  res = null;
                }
              }
            }
            if (!res) res = mesher.buildSection(world, sl.x, sl.y, sl.z, !!msg.lod);
          } catch (err) { console.error('mesh error', err); }
        }
        const ms = Date.now() - t0;
        const wm = wasm
          ? { ok: wasm.ok, error: wasm.error, stats: { ...wasm.stats, error: wasm.error } }
          : { ok: false, error: native ? (this.meshJs ? 'mesh=js' : '26.3 wasm unavailable') : (this.meshJs ? 'mesh=js' : 'wasm unavailable'), stats: { builds: 0, rust: 0, fallback: 0, rustMs: 0 } };
        const head = { type: 'built', x: sl.x, y: sl.y, z: sl.z, gen: msg.gen, token: msg.token, ms, wm };
        if (!res) { this.post({ ...head, empty: true }); break; }
        this.post({ ...head, ...res }, [res.solid.buffer, res.cutout.buffer, res.translucent.buffer]);
        break;
      }
      case 'batch': {
        // Terrain draw batching: merge one bucket's sections with the Rust
        // batcher (k_section_batch_build) inside this worker. Never throw.
        const id = msg.id;
        try {
          const b = this.wasmSection263;
          if (!b || !b.ok || !b.batchSupported) {
            this.post({ type: 'batch', id, unsupported: true });
            break;
          }
          const blob = b.buildBatch(msg.blob);
          if (!blob) { this.post({ type: 'batch', id, failed: true }); break; }
          this.post({ type: 'batch', id, blob }, [blob.buffer]);
        } catch (e) {
          this.post({ type: 'batch', id, failed: true });
        }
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
    for (let i = 0; i < count; i++) {
      const w = platform().createWorker(url, opts);
      if (!w) break;
      this._attach(w);
    }
    if (!this.workers.length) this._attach(new LocalMeshWorker());
    this.size = this.workers.length;
  }

  _attach(w) {
    w.busy = 0;
    w.onmessage = (e) => {
      if (e.data?.type === 'built') w.busy = Math.max(0, (w.busy || 1) - 1);
      if (this.onmessage) this.onmessage(e);
    };
    this.workers.push(w);
    this.size = this.workers.length;
  }

  postMessage(msg, transfer) {
    if (msg.type === 'batch') {
      // A merge goes to one worker (least busy); replies carry the request id.
      let best = this.workers[0];
      for (const w of this.workers) if ((w.busy || 0) < (best.busy || 0)) best = w;
      best.postMessage(msg, transfer || (msg.blob ? [msg.blob.buffer] : undefined));
      return;
    }
    if (msg.type === 'build') {
      let best = this.workers[0];
      for (const w of this.workers) if (w.busy < best.busy) best = w;
      best.busy++;
      best.postMessage(msg, transfer);
      return;
    }
    for (const w of this.workers) w.postMessage(msg);
  }

  // Resolves when the surviving workers have answered 'ready' to an init
  // message. Failed or stalled workers are removed; if none survive, one
  // in-thread LocalMeshWorker is started instead of hanging boot forever.
  init(msg, { timeoutMs = 30000 } = {}) {
    const waitMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 30000;
    return new Promise((resolve, reject) => {
      let settled = false;
      let fallbackTried = false;
      const pending = new Set();
      const states = new Map();
      const errors = [];

      const restore = (w) => {
        const s = states.get(w);
        if (!s) return;
        if (s.timer) { clearTimeout(s.timer); s.timer = null; }
        if (w.onmessage === s.wrappedMessage) w.onmessage = s.message;
        if (w.onerror === s.wrappedError) w.onerror = s.error;
        if (w.onmessageerror === s.wrappedMessageError) w.onmessageerror = s.messageerror;
        states.delete(w);
      };
      const cleanup = () => { for (const w of [...states.keys()]) restore(w); };
      const finish = (err) => {
        if (settled) return;
        settled = true;
        cleanup();
        this.size = this.workers.length;
        if (err) reject(err); else resolve();
      };
      const settleOrFallback = () => {
        if (settled || pending.size) return;
        if (!this.workers.length && !fallbackTried) {
          fallbackTried = true;
          try { console.warn('Mesh workers failed to initialize; using in-thread meshing'); } catch {}
          let w;
          try { w = new LocalMeshWorker(); this._attach(w); } catch (e) { finish(e); return; }
          arm(w);
          try { w.postMessage(msg); } catch (e) { fail(w, e?.message || String(e)); }
          return;
        }
        if (!this.workers.length) {
          finish(new Error('Mesh worker initialization failed' + (errors.length ? ': ' + errors[errors.length - 1] : '')));
          return;
        }
        finish();
      };
      const fail = (w, reason) => {
        if (settled || !pending.has(w)) return;
        pending.delete(w);
        restore(w);
        const i = this.workers.indexOf(w);
        if (i >= 0) this.workers.splice(i, 1);
        this.size = this.workers.length;
        try { w.terminate?.(); } catch {}
        if (reason) errors.push(String(reason));
        settleOrFallback();
      };
      const ready = (w) => {
        if (settled || !pending.has(w)) return;
        pending.delete(w);
        restore(w);
        settleOrFallback();
      };
      function arm(w) {
        pending.add(w);
        const state = { message: w.onmessage, error: w.onerror || null, messageerror: w.onmessageerror || null, timer: null };
        state.wrappedMessage = (e) => {
          if (e?.data?.type === 'ready') { ready(w); return; }
          if (state.message) state.message(e);
        };
        state.wrappedError = (e) => fail(w, (e && (e.message || e.error?.message)) || 'worker error');
        state.wrappedMessageError = () => fail(w, 'worker message error');
        w.onmessage = state.wrappedMessage;
        w.onerror = state.wrappedError;
        w.onmessageerror = state.wrappedMessageError;
        state.timer = setTimeout(() => fail(w, `worker init timed out after ${waitMs} ms`), waitMs);
        states.set(w, state);
      }
      if (!this.workers.length) { finish(new Error('No mesh workers')); return; }
      for (const w of [...this.workers]) arm(w);
      for (const w of [...this.workers]) {
        try { w.postMessage(msg); } catch (e) { fail(w, e?.message || String(e)); }
      }
    });
  }
}
