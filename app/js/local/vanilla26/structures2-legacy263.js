// structures2-legacy263.js — shared helpers for running the 26.3 structures2
// bridge on top of the legacy-shaped nether/end generators.
//
// The engine chunk store uses the 26.3 section layout: 24 sections covering
// y = -64..319, section index (y + 64) >> 4 and local y (y + 64) & 15. The
// nether/end generators therefore build sections in that layout too, and the
// bridge writes its flattened 26.3 state ids through the name-based state table
// (state263 -> 1.8 cell) here.
import { createWasmStructures2_263 } from './structures2-wasm263.js';

// Official 26.3 biome ids; used when the caller does not pass mc263-biomes.json.
export const NETHER_BIOME_IDS = {
  nether_wastes: 35, soul_sand_valley: 50, crimson_forest: 7,
  warped_forest: 61, basalt_deltas: 2,
};

export const END_BIOME_IDS = {
  the_end: 58, end_highlands: 18, end_midlands: 19,
  end_barrens: 17, small_end_islands: 45,
};

export function resolveBiomeIds263(biomes263, table) {
  const out = { ...table };
  const list = biomes263 && Array.isArray(biomes263.biomes) ? biomes263.biomes : null;
  if (!list) return out;
  for (const b of list) {
    if (!b || !b.name) continue;
    const n = String(b.name).replace(/^minecraft:/, '');
    if (Object.prototype.hasOwnProperty.call(out, n) && (b.id | 0) > 0) out[n] = b.id | 0;
  }
  return out;
}

export function emptyStructures2Info(error) {
  return { used: false, error: error || null, chunks: 0, placed: 0, blocks: 0, starts: 0 };
}

/**
 * Bridge handle for one dimension, with all failures folded into `info.error`
 * so the caller can keep its legacy path and never throw.
 */
export function createLegacyStructures2(opts) {
  const o = opts || {};
  const dim = o.dim === 2 ? 2 : 1;
  if (o.js) {
    return {
      info: emptyStructures2Info('js path selected'),
      get ready() { return false; },
      placeChunk() { return false; },
      startsForChunk() { return []; },
      chunkStats() { return { chunks: 0, placed: 0, blocks: 0, starts: 0 }; },
    };
  }
  if (!o.tables) {
    return {
      info: emptyStructures2Info('structures2 tables missing'),
      get ready() { return false; },
      placeChunk() { return false; },
      startsForChunk() { return []; },
      chunkStats() { return { chunks: 0, placed: 0, blocks: 0, starts: 0 }; },
    };
  }
  if (!o.stateTable) {
    return {
      info: emptyStructures2Info('structures2 state table missing'),
      get ready() { return false; },
      placeChunk() { return false; },
      startsForChunk() { return []; },
      chunkStats() { return { chunks: 0, placed: 0, blocks: 0, starts: 0 }; },
    };
  }
  let bridge;
  try {
    bridge = createWasmStructures2_263({
      seed: o.seed, tables: o.tables, biomeAtQuart: o.biomeAtQuart,
      heightChunk: o.heightChunk, isAir: (s) => !s, dim,
    });
  } catch (e) {
    return {
      info: emptyStructures2Info(String((e && e.message) || e)),
      get ready() { return false; },
      placeChunk() { return false; },
      startsForChunk() { return []; },
      chunkStats() { return { chunks: 0, placed: 0, blocks: 0, starts: 0 }; },
    };
  }
  return {
    get info() { return bridge.info; },
    get ready() { return bridge.ready; },
    placeChunk(ctx, cx, cz, world) {
      try { return bridge.placeChunk(ctx, cx, cz, world); } catch (e) { bridge.fail(e); return false; }
    },
    startsForChunk(cx, cz) {
      try { return bridge.startsForChunk(cx, cz); } catch { return []; }
    },
    chunkStats(cx, cz) {
      try { return bridge.chunkStats(cx, cz); } catch { return { chunks: 0, placed: 0, blocks: 0, starts: 0 }; }
    },
    setTemplateMode(on) {
      try { if (typeof bridge.setTemplateMode === 'function') bridge.setTemplateMode(!!on); } catch { /* keep procedural */ }
    },
  };
}

/**
 * FeatureWorld263-shaped writer into a legacy generator's 24-section chunk.
 * 26.3 states are converted through stateTable to engine (id << 4) cells.
 */
export function makeLegacyS2World(sections, cx, cz, stateTable) {
  return {
    setState(x, y, z, state263) {
      if (y < -64 || y > 319) return false;
      const sec = (y + 64) >> 4;
      if (sec < 0 || sec >= sections.length) return false;
      const cell = stateTable[state263] || 0;
      let s = sections[sec];
      if (!s) {
        if (!cell) return true;
        s = sections[sec] = new Uint16Array(4096);
      }
      s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] = cell;
      return true;
    },
  };
}
