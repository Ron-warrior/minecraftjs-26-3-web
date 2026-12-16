// structures2-wasm263.js — bridge from the 26.3 modern-structures module
// (rustcore/src/structures2.rs) to the chunk generator.
//
// The Rust module places stronghold, ancient city, woodland mansion, trail
// ruins, nether fortress, bastion remnant, nether fossil and end city. It asks
// the host for biome ids and heightmaps through the request/provide protocol
// and renders a 16 x 16 x 384 block volume (26.3 flattened states) per chunk.
//
// The table lives at 24 MiB + 8 KiB (after the structures26 table at 24 MiB);
// the Rust fixed arena is at 24.0625..25.0625 MiB, so none of them overlap.
// When exports/tables/core are missing, or when ?structures2=js is set, the
// generator skips this bridge and keeps the existing structure path.
import { mcrsSync } from '../../../mcrs/loader.js';

const TABLE_BASE = 24 * 1024 * 1024 + 8 * 1024;
const MIN_Y = -64;
const HEIGHT = 384;
const OUT_SIZE = 16 * 16 * HEIGHT;
const SQ = 57;
const SQ_N = SQ * SQ;

function bigWords(v) {
  const u = BigInt.asUintN(64, BigInt(v));
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

/**
 * @param {object} opts
 * @param {number|bigint} opts.seed
 * @param {Uint8Array} opts.tables app/data/mc263-structures2.bin
 * @param {(qx:number,qy:number,qz:number)=>number} opts.biomeAtQuart biome id
 * @param {(rx:number,rz:number)=>Int32Array} [opts.biomeSquare] 57x57 ids
 * @param {(cx:number,cz:number)=>{blocks:Uint16Array,minY:number,height:number}} opts.heightChunk
 * @param {(state:number)=>boolean} [opts.isAir]
 * @param {number} [opts.dim=0]
 */
export function createWasmStructures2_263(opts) {
  const {
    seed, tables, biomeAtQuart, biomeSquare, heightChunk, isAir, dim = 0,
  } = opts || {};
  const info = { used: false, error: null, chunks: 0, placed: 0, blocks: 0, starts: 0 };
  let ready = false;
  let api = null;
  let squareCache = new Map();
  let heightCache = new Map();

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  function memBuf() {
    return api.mcrsMemory().buffer;
  }

  try {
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
    const ws = bigWords(BigInt(seed));
    const rc = api.structures2.setup(TABLE_BASE, tables.length, ws[0], ws[1], dim);
    if (rc !== 0) throw new Error('structures2_setup rc ' + rc);
    api.structures2.reset(0);
    api.structures2.reset(1);
    ready = true;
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

  function run(fn, ...args) {
    for (let n = 0; n < 50000; n++) {
      const rc = fn(...args);
      if (api.structures2.reqKind() !== 0) { provide(); continue; }
      return rc;
    }
    throw new Error('structures2: data request loop stuck');
  }

  /**
   * Place structures2 blocks for chunk (cx, cz) into a FeatureWorld263.
   * ctx 0 is the decorated path, ctx 1 the provisional fast path.
   */
  function placeChunk(ctx, cx, cz, world) {
    if (!ready) return false;
    try {
      const rc = run(api.structures2.chunk, ctx, cx, cz);
      if (rc !== 0) throw new Error('structures2_chunk rc ' + rc);
      info.chunks++;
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
      if (blocks) {
        info.placed++;
        info.blocks += blocks;
        const sc = run(api.structures2.startCount, ctx, cx, cz);
        if (sc > 0) info.starts += sc;
      }
      info.used = true;
      return true;
    } catch (e) {
      fail(e);
      return false;
    }
  }

  return {
    info,
    get ready() { return ready; },
    fail,
    placeChunk,
  };
}
