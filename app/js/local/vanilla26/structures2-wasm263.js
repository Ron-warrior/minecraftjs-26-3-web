// structures2-wasm263.js — bridge from the 26.3 modern-structures module
// (rustcore/src/structures2.rs) to the chunk generator.
//
// The Rust module places stronghold, ancient city, woodland mansion, trail
// ruins, nether fortress, bastion remnant, nether fossil and end city. It asks
// the host for biome ids and heightmaps through the request/provide protocol
// and renders a 16 x 16 x 384 block volume (26.3 flattened states) per chunk.
//
// The table lives at 24 MiB + 56 KiB (the structures26 table at 24 MiB is
// about 32 KiB now); the Rust fixed arena is at 24.0625..25.0625 MiB, so none
// of them overlap.
// When exports/tables/core are missing, or when ?structures2=js is set, the
// generator skips this bridge and keeps the existing structure path.
//
// The Rust side keeps the active dimension/seed/table in globals, so every
// handle re-activates its own setup right before it calls into the core. That
// is what lets the overworld (dim 0), nether (dim 1) and end (dim 2) bridges
// share one core instance and switch dimensions without corrupting each other.
import { mcrsSync } from '../../../mcrs/loader.js';

const TABLE_BASE = 24 * 1024 * 1024 + 56 * 1024;
const MIN_Y = -64;
const HEIGHT = 384;
const OUT_SIZE = 16 * 16 * HEIGHT;
const SQ = 57;
const SQ_N = SQ * SQ;
const TYPE_NAMES = ['stronghold', 'ancient_city', 'mansion', 'trail_ruins',
  'fortress', 'bastion_remnant', 'nether_fossil', 'end_city'];

// The one active Rust setup across every bridge handle in this module.
let ACTIVE = null;
let decoder = null;
// Template mode: keep starts/placement in Rust, skip procedural block paint
// for template-backed types. Off by default; applied on every setup.
let TEMPLATE_MODE = false;

function bigWords(v) {
  const u = BigInt.asUintN(64, BigInt(v));
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

function readString(api, buf, idx) {
  const p = api.structures2.strPtr(idx);
  const l = api.structures2.strLen(idx);
  if (p < 0 || l <= 0) return '';
  if (!decoder) decoder = new TextDecoder();
  return decoder.decode(new Uint8Array(buf, p, l));
}

/**
 * @param {object} opts
 * @param {number|bigint} opts.seed
 * @param {Uint8Array} opts.tables app/data/mc263-structures2.bin
 * @param {(qx:number,qy:number,qz:number)=>number} opts.biomeAtQuart biome id
 * @param {(rx:number,rz:number)=>Int32Array} [opts.biomeSquare] 57x57 ids
 * @param {(cx:number,cz:number)=>{blocks:Uint16Array,minY:number,height:number}} opts.heightChunk
 * @param {(state:number)=>boolean} [opts.isAir]
 * @param {number} [opts.dim=0] 0 overworld, 1 nether, 2 end
 */
export function createWasmStructures2_263(opts) {
  const {
    seed, tables, biomeAtQuart, biomeSquare, heightChunk, isAir, dim = 0,
  } = opts || {};
  const info = { used: false, error: null, chunks: 0, placed: 0, blocks: 0, starts: 0 };
  const chunkStats = new Map();
  const zeroStats = () => ({ chunks: 0, placed: 0, blocks: 0, starts: 0 });
  const statsFor = (cx, cz) => {
    const id = cx + ',' + cz;
    const s = chunkStats.get(id);
    return s ? { chunks: s.chunks, placed: s.placed, blocks: s.blocks, starts: s.starts } : zeroStats();
  };
  let ready = false;
  let api = null;
  let slo = 0, shi = 0;
  const squareCache = new Map();
  const heightCache = new Map();

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
    ACTIVE = null;
  }

  function memBuf() {
    return api.mcrsMemory().buffer;
  }

  // Install this handle's dim/seed/table setup into the shared Rust core.
  // Clears both chunk contexts because their starts/dim results are stale.
  // Call the wasm setter directly through api.raw (no loader.js binding
  // needed); fall back to a loader-provided helper when present.
  function applyTemplateMode() {
    if (api && api.raw && typeof api.raw.structures2_set_template_mode === 'function') {
      api.raw.structures2_set_template_mode(TEMPLATE_MODE ? 1 : 0);
    } else if (api && api.structures2 && typeof api.structures2.setTemplateMode === 'function') {
      api.structures2.setTemplateMode(TEMPLATE_MODE ? 1 : 0);
    }
  }

  function doSetup() {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.structures2 || typeof api.structures2.chunk !== 'function') {
      throw new Error('core has no structures2 exports');
    }
    if (!tables || !tables.length) throw new Error('structures2 tables missing');
    if (!biomeAtQuart) throw new Error('structures2 biome source missing');
    if (!heightChunk) throw new Error('structures2 height source missing');
    const D = memBuf();
    const need = TABLE_BASE + tables.length;
    if (need > D.byteLength) {
      throw new Error('structures2: tables do not fit in core memory (' + tables.length + ')');
    }
    new Uint8Array(D, TABLE_BASE, tables.length).set(tables);
    const rc = api.structures2.setup(TABLE_BASE, tables.length, slo, shi, dim | 0);
    if (rc !== 0) throw new Error('structures2_setup rc ' + rc);
    api.structures2.reset(0);
    api.structures2.reset(1);
    applyTemplateMode();
    ACTIVE = { api, dim: dim | 0, slo, shi, tables };
    ready = true;
  }

  function ensureActive() {
    if (!ready) return false;
    if (ACTIVE && ACTIVE.api === api && ACTIVE.dim === (dim | 0) &&
        ACTIVE.slo === slo && ACTIVE.shi === shi && ACTIVE.tables === tables) {
      return true;
    }
    try {
      doSetup();
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  try {
    const ws = bigWords(BigInt(seed));
    slo = ws[0];
    shi = ws[1];
    doSetup();
  } catch (e) {
    fail(e);
  }

  // The generator always runs the overworld 384-high window; the Rust output
  // volume index is (y+64)<<8 | z<<4 | x, the same as the raw chunk layout.
  if (ready && (MIN_Y !== -64 || HEIGHT !== 384)) {
    fail(new Error('structures2: unsupported world height'));
  }

  function heightsFor(cx, cz, mode) {
    const key = cx + ',' + cz + ',' + mode;
    let out = heightCache.get(key);
    if (out) return out;
    const raw = heightChunk(cx, cz);
    const blocks = raw && raw.blocks;
    if (!blocks) throw new Error('structures2: height chunk missing ' + cx + ',' + cz);
    const h = (raw.height | 0) || HEIGHT;
    const baseY = Number.isFinite(raw.minY) ? raw.minY | 0 : MIN_Y;
    out = new Int32Array(256);
    for (let lz = 0; lz < 16; lz++) {
      for (let lx = 0; lx < 16; lx++) {
        const col = lz * 16 + lx;
        let found = baseY;
        if (mode === 0) {
          for (let yi = Math.min(h, HEIGHT) - 1; yi >= 0; yi--) {
            const s = blocks[(yi << 8) | col];
            if (s && !(isAir && isAir(s))) { found = baseY + yi; break; }
          }
        } else {
          for (let yi = 0; yi < Math.min(h, HEIGHT); yi++) {
            const s = blocks[(yi << 8) | col];
            if (s && !(isAir && isAir(s))) { found = baseY + yi; break; }
          }
        }
        out[col] = found;
      }
    }
    heightCache.set(key, out);
    if (heightCache.size > 512) heightCache.delete(heightCache.keys().next().value);
    return out;
  }

  function squareFor(rx, rz) {
    const key = rx + ',' + rz;
    let out = squareCache.get(key);
    if (out) return out;
    if (biomeSquare) {
      out = biomeSquare(rx, rz);
      if (out && out.length === SQ_N) {
        if (!(out instanceof Int32Array)) out = Int32Array.from(out);
      } else {
        out = null;
      }
    }
    if (!out) {
      out = new Int32Array(SQ_N);
      const qx0 = rx * 4 + 2 - 28, qz0 = rz * 4 + 2 - 28;
      for (let dz = -28; dz <= 28; dz++) {
        for (let dx = -28; dx <= 28; dx++) {
          out[(dz + 28) * SQ + (dx + 28)] = biomeAtQuart(qx0 + dx, 0, qz0 + dz);
        }
      }
    }
    squareCache.set(key, out);
    if (squareCache.size > 160) squareCache.delete(squareCache.keys().next().value);
    return out;
  }

  function provide() {
    const kind = api.structures2.reqKind();
    const cx = api.structures2.reqCx();
    const cz = api.structures2.reqCz();
    const a = api.structures2.reqA();
    const ptr = api.structures2.scratchPtr();
    const len = kind === 4 ? SQ_N : kind === 2 ? 256 : 1;
    const buf = new Int32Array(memBuf(), ptr, len);
    if (kind === 1) {
      buf[0] = biomeAtQuart(cx * 4 + 2, a, cz * 4 + 2);
    } else if (kind === 2) {
      buf.set(heightsFor(cx, cz, a));
    } else if (kind === 3) {
      buf[0] = biomeAtQuart(cx, a, cz);
    } else if (kind === 4) {
      buf.set(squareFor(cx, cz));
    } else {
      throw new Error('structures2: unknown request kind ' + kind);
    }
    api.structures2.provide();
  }

  // One retry after an internal cache reset: the Rust height cache is a
  // 128-slot table that overwrites on probe collision once full, so after
  // many chunks in one context two needed height entries can evict each other
  // (the same request repeats forever). Resetting the context clears that
  // cache; a single chunk's ring needs fewer than 128 heights, so the retry
  // completes. The JS height provider cache stays warm across the reset.
  function run(fn, ...args) {
    let rc = 0;
    for (let n = 0; n < 50000; n++) {
      rc = fn(...args);
      const k = api.structures2.reqKind();
      if (k !== 0) {
        provide();
        if (n > 4096) {
          const e = new Error('structures2: data request loop stuck');
          e.s2Reset = true;
          throw e;
        }
        continue;
      }
      return rc;
    }
    throw new Error('structures2: data request loop stuck');
  }

  function runReset(ctx, fn, ...args) {
    try {
      return run(fn, ...args);
    } catch (e) {
      if (!e || !e.s2Reset) throw e;
      api.structures2.reset(ctx);
      return run(fn, ...args);
    }
  }

  /**
   * Place structures2 blocks for chunk (cx, cz) into a FeatureWorld263.
   * ctx 0 is the decorated path, ctx 1 the provisional fast path.
   * `count` is false for neighbour chunks decorated only to feed the target
   * chunk's feature pass: those chunks are not returned and must not be
   * counted as generated chunks or placed structures.
   */
  function placeChunk(ctx, cx, cz, world, count = true) {
    if (!ensureActive()) return false;
    try {
      const rc = runReset(ctx, api.structures2.chunk, ctx, cx, cz);
      if (rc !== 0) throw new Error('structures2_chunk rc ' + rc);
      const ptr = api.structures2.outPtr(ctx);
      if (ptr < 0) throw new Error('structures2: bad out pointer');
      const out = new Uint16Array(memBuf(), ptr, OUT_SIZE);
      let blocks = 0;
      for (let i = 0; i < OUT_SIZE; i++) {
        const state = out[i];
        if (!state) continue;
        const lx = i & 15;
        const lz = (i >> 4) & 15;
        const y = MIN_Y + (i >> 8);
        if (world.setState(cx * 16 + lx, y, cz * 16 + lz, state)) blocks++;
      }
      let starts = 0;
      if (blocks) {
        const sc = runReset(ctx, api.structures2.startCount, ctx, cx, cz);
        if (sc > 0) starts = sc;
      }
      if (count) {
        // One entry per real chunk: a later decoration of the same chunk
        // replaces its previous contribution instead of adding to it again.
        const id = cx + ',' + cz;
        const old = chunkStats.get(id) || zeroStats();
        const cur = { chunks: 1, placed: blocks ? 1 : 0, blocks, starts };
        info.chunks += cur.chunks - old.chunks;
        info.placed += cur.placed - old.placed;
        info.blocks += cur.blocks - old.blocks;
        info.starts += cur.starts - old.starts;
        chunkStats.set(id, cur);
        info.used = true;
      }
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  // Structure starts recorded for one chunk: ids, boxes and piece names (the
  // end city ship is the piece "ship"). Uses ctx 0 after the chunk was placed.
  function startsForChunk(cx, cz, ctx = 0, retry = true) {
    if (!ensureActive()) return [];
    try {
      const cnt = runReset(ctx, api.structures2.startCount, ctx, cx, cz);
      if (!(cnt > 0)) return [];
      const out = [];
      for (let si = 0; si < cnt; si++) {
        const rc = runReset(ctx, api.structures2.startFields, ctx, cx, cz, si);
        if (rc !== 0) continue;
        const sf = Array.from(new Int32Array(memBuf(), api.structures2.serPtr(), 12));
        const ty = sf[0] | 0;
        const start = {
          id: 'minecraft:' + (TYPE_NAMES[ty] || ('type_' + ty)),
          ChunkX: sf[1], ChunkZ: sf[2],
          BB: [sf[3], sf[4], sf[5], sf[6], sf[7], sf[8]],
          Children: [], pieces: [],
          reference: {
            x: Math.round((sf[3] + sf[6]) / 2),
            y: sf[4],
            z: Math.round((sf[5] + sf[8]) / 2),
          },
        };
        const pcnt = sf[10] | 0;
        for (let pi = 0; pi < pcnt; pi++) {
          const prc = runReset(ctx, api.structures2.pieceFields, ctx, cx, cz, si, pi);
          if (prc !== 1) break;
          const pf = Array.from(new Int32Array(memBuf(), api.structures2.serPtr(), 16));
          start.pieces.push({
            id: readString(api, memBuf(), pf[1]),
            kind: pf[0], ty: pf[2], frame: pf[3], rot: pf[4], depth: pf[5],
            BB: [pf[6], pf[7], pf[8], pf[9], pf[10], pf[11]],
          });
        }
        out.push(start);
      }
      return out;
    } catch (e) {
      if (retry && e && e.s2Reset) {
        api.structures2.reset(ctx);
        return startsForChunk(cx, cz, ctx, false);
      }
      fail(e);
      return [];
    }
  }

  function setTemplateMode(on) {
    TEMPLATE_MODE = !!on;
    if (ready && api) applyTemplateMode();
  }

  // Stronghold ring start chunks (concentric rings placement). The landed
  // chunk list is computed once per seed in Rust; expose it as [cx, cz] pairs
  // so the terrain-time Beardifier can find a stronghold start without
  // scanning every nearby chunk. Requests for biome squares during the ring
  // search are serviced through the same run() loop as every other call.
  let ringCache = null;
  function strongholdRings() {
    if ((dim | 0) !== 0) return [];
    if (ringCache) return ringCache;
    if (!ensureActive()) return [];
    const raw = api.raw;
    const fn = raw && typeof raw.structures2_ring_positions === 'function'
      ? raw.structures2_ring_positions
      : (api.structures2 && typeof api.structures2.ringPositions === 'function'
        ? (ctx, outPtr) => api.structures2.ringPositions(ctx, outPtr)
        : null);
    const out = [];
    if (!fn) { ringCache = out; return out; }
    try {
      const outPtr = api.structures2.scratchPtr();
      const count = run(fn, 0, outPtr);
      if (count > 0) {
        const n = Math.min(count, 128);
        const buf = new Int32Array(memBuf(), outPtr, n * 2);
        for (let i = 0; i < n; i++) out.push([buf[i * 2] | 0, buf[i * 2 + 1] | 0]);
      }
    } catch (e) {
      fail(e);
      return [];
    }
    ringCache = out;
    return out;
  }

  // Stronghold starts whose ring chunk lies near (cx, cz). A stronghold is
  // ~40-70 blocks across, so ring chunks within 8 chunks are the only ones
  // whose pieces can reach the chunk; cache the result per chunk/context.
  const shNearCache = new Map();
  function strongholdStartsNear(cx, cz, ctx = 0, reach = 8) {
    const ci = ctx | 0;
    const key = ci + '|' + (cx | 0) + ',' + (cz | 0);
    const hit = shNearCache.get(key);
    if (hit) return hit;
    const out = [];
    const rings = strongholdRings();
    if (rings.length && ensureActive()) {
      const x0 = (cx | 0) - reach, x1 = (cx | 0) + reach;
      const z0 = (cz | 0) - reach, z1 = (cz | 0) + reach;
      for (const [rx, rz] of rings) {
        if (rx < x0 || rx > x1 || rz < z0 || rz > z1) continue;
        let starts = [];
        try { starts = startsForChunk(rx, rz, ci) || []; } catch { starts = []; }
        for (const st of starts) {
          if (st && st.id === 'minecraft:stronghold') out.push(st);
        }
      }
    }
    shNearCache.set(key, out);
    if (shNearCache.size > 2048) shNearCache.delete(shNearCache.keys().next().value);
    return out;
  }

  return {
    info,
    get ready() { return ready; },
    fail,
    placeChunk,
    startsForChunk,
    strongholdRings,
    strongholdStartsNear,
    setTemplateMode,
    chunkStats: statsFor,
  };
}
