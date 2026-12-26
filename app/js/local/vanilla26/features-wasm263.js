// features-wasm263.js — bridge from the 26.3 decoration stage to the Rust core.
//
// The Rust core (rustcore/src/features.rs) runs the placed features the table
// marks as supported: the placement modifier chain, ores, disks, simple
// blocks, block columns, multiface growth, vines, vegetation patches, springs,
// underwater magma and the selectors over them. Trees, lakes and the other
// features stay entirely on the JS path; the JS driver asks `canRun` first.
//
// The 5x5 chunk neighbourhood a decoration world can reach (features search up
// to 20 blocks, i.e. up to two chunks from the decorated chunk) is mirrored in
// core memory. Only chunks that changed since the last call are copied (JS
// writes set chunk._dirty; Rust writes set a dirty bit per chunk), so a chunk
// volume is not copied per chunk. Outer chunks the JS world would generate
// lazily on first read stay unloaded in the core: a read on an unloaded slot
// sets a miss bit, the bridge loads (generates) that chunk and retries the
// same placed feature. Chunks the JS world has no way to create are marked
// confirmed-absent and read as air, like JS.
//
// When the core has no features26_* exports (the WAT fallback) or the tables
// are missing, `ready` stays false and the generator keeps its JS path.
import { mcrsSync } from '../../../mcrs/loader.js';
import { obfuscateSeed263 } from './features263.js';

const FEATURES_BASE = 16 * 1024 * 1024;
const SIN_SCALE = 10430.378350470453;
const align16 = (n) => (n + 15) & ~15;
// Volume radius in chunks (2 -> 5x5 slots) and slot count.
const R = 2;
const SIDE = 2 * R + 1;
const NCH = SIDE * SIDE;

let SIN_TABLE = null;
function sinTable() {
  if (!SIN_TABLE) {
    SIN_TABLE = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) SIN_TABLE[i] = Math.sin(i / SIN_SCALE);
  }
  return SIN_TABLE;
}

/** Read the sections the bridge needs out of app/data/mc263-features.bin. */
export function parseFeatureTables(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder();
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  let p = 4;
  const version = dv.getUint32(p, true); p += 4;
  if (magic !== 'F263' || version !== 1) throw new Error('feature tables: bad header');
  const nScalars = dv.getUint32(p, true); p += 4;
  const scalars = [];
  for (let i = 0; i < nScalars; i++) { scalars.push(dv.getInt32(p, true)); p += 4; }
  const nStrings = dv.getUint32(p, true); p += 4;
  const strings = [];
  const strIdx = new Map();
  for (let i = 0; i < nStrings; i++) {
    const len = dv.getUint32(p, true); p += 4;
    const s = dec.decode(bytes.subarray(p, p + len));
    strIdx.set(s, i);
    strings.push(s);
    p += len;
  }
  const nStates = dv.getUint32(p, true); p += 4 + nStates * 2;
  const nBlocks = dv.getUint32(p, true); p += 4 + nBlocks * 24;
  const nProps = dv.getUint32(p, true); p += 4 + nProps * 16;
  const nPv = dv.getUint32(p, true); p += 4 + nPv * 4;
  const nSf = dv.getUint32(p, true); p += 4 + nSf;
  const nHf = dv.getUint32(p, true); p += 4 + nHf;
  const tagWords = dv.getUint32(p, true); p += 4 + nStates * tagWords * 4;
  const nTags = dv.getUint32(p, true); p += 4 + nTags * 4;
  const nProv = dv.getUint32(p, true); p += 4 + nProv * 8;
  const nNodes = dv.getUint32(p, true); p += 4 + nNodes * 48;
  const nDoubles = dv.getUint32(p, true); p += 4 + nDoubles * 8;
  const nInts = dv.getUint32(p, true); p += 4 + nInts * 4;
  const nPlaced = dv.getUint32(p, true); p += 4;
  const supported = new Uint8Array(nPlaced);
  for (let i = 0; i < nPlaced; i++) {
    supported[i] = dv.getUint32(p + 12, true) & 1;
    p += 16;
  }
  const nRows = dv.getUint32(p, true); p += 4;
  const nWords = dv.getUint32(p, true); p += 4;
  const nRowIds = dv.getUint32(p, true); p += 4;
  const rowIds = new Int32Array(nRowIds);
  for (let i = 0; i < nRowIds; i++) rowIds[i] = dv.getInt32(p + i * 4, true);
  return { scalars, strings, strIdx, supported, nPlaced, nRows, nWords, rowIds };
}

function bigWords(v) {
  const u = BigInt.asUintN(64, BigInt(v));
  return [Number(u & 0xffffffffn) | 0, Number((u >> 32n) & 0xffffffffn) | 0];
}

/**
 * @param {object} opts
 * @param {number|string} opts.seed
 * @param {Uint8Array} opts.tables app/data/mc263-features.bin bytes
 * @param {Array} opts.biomeNames [{id, name}] biome registry (mc263-biomes.json)
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} opts.seaLevel
 */
export function createWasmFeatures263(opts) {
  const { seed, tables, biomeNames, minY, height, seaLevel } = opts;
  const info = { used: false, error: null, placed: 0, supported: 0 };
  let ready = false;
  let parsed = null;
  let volPtr = 0, biomePtr = 0;
  let blocksView = null, biomesView = null;
  let hmOkView = null, hmValsView = null;
  const chunkBlockLen = 16 * height * 16;
  const chunkBiomeLen = (height >> 4) * 64;
  let world = null;
  let originCx = 0, originCz = 0;
  // Slot state mirrors the core: undefined = not synced, null = absent from
  // the JS chunk map. slotMode: 0 unknown, 1 loaded, 2 confirmed absent.
  const synced = new Array(NCH).fill(undefined);
  const slotMode = new Uint8Array(NCH);

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }

  try {
    const api0 = mcrsSync();
    if (!api0 || api0.impl !== 'wasm' || !api0.features26 || typeof api0.features26.chunk !== 'function') {
      throw new Error('core has no features26 exports');
    }
    if (!tables || !tables.length) throw new Error('feature tables missing');
    parsed = parseFeatureTables(tables);
    info.placed = parsed.nPlaced;
    let sup = 0;
    for (let i = 0; i < parsed.nPlaced; i++) sup += parsed.supported[i];
    info.supported = sup;

    const api = api0;
    const D = api.mcrsMemory().buffer;
    const volBytes = NCH * chunkBlockLen * 2;
    const biomeBytes = NCH * chunkBiomeLen;
    const dirtyBytes = 64;
    const maxBiomeId = biomeNames.reduce((m, b) => Math.max(m, b.id | 0), 0);
    const namesBytes = (maxBiomeId + 1) * 4;
    const sinBytes = 65536 * 4;
    const total = volBytes + biomeBytes + dirtyBytes + namesBytes + sinBytes + tables.length;
    if (FEATURES_BASE + align16(total) > D.byteLength) {
      throw new Error('features26: tables do not fit in core memory (' + total + ')');
    }
    // Keep the feature tables clear of the terrain tables below them (the
    // terrain bridge starts at 10 MiB and reports its failure if it overlaps).
    let ptr = FEATURES_BASE;
    const alloc = (n) => { const q = ptr; ptr += align16(n); return q; };
    volPtr = alloc(volBytes);
    biomePtr = alloc(biomeBytes);
    const dirtyPtr = alloc(dirtyBytes);
    const namesPtr = alloc(namesBytes);
    const sinPtr = alloc(sinBytes);
    const binPtr = alloc(tables.length);

    const u8 = new Uint8Array(D);
    const i32 = new Int32Array(D);
    u8.set(tables, binPtr);
    new Float32Array(D, sinPtr, 65536).set(sinTable());
    const biomeNameArr = new Int32Array(maxBiomeId + 1).fill(-1);
    for (const b of biomeNames) {
      const xi = parsed.strIdx.get(String(b.name).replace(/^minecraft:/, ''));
      if (xi !== undefined) biomeNameArr[b.id | 0] = xi;
    }
    i32.set(biomeNameArr, namesPtr >> 2);

    const zoom = BigInt.asUintN(64, obfuscateSeed263(BigInt(seed)));
    const zoomLo = Number(zoom & 0xffffffffn) | 0;
    const zoomHi = Number((zoom >> 32n) & 0xffffffffn) | 0;
    const rc = api.features26.setup(
      binPtr, tables.length, volPtr, biomePtr, dirtyPtr, zoomLo, zoomHi,
      minY, height, seaLevel, namesPtr, sinPtr,
    );
    if (rc !== 0) throw new Error('features26_setup rc ' + rc);
    const ws = bigWords(BigInt(seed));
    api.features26.setSeed(ws[0], ws[1]);
    if (api.features26.sinPtr() !== sinPtr) throw new Error('features26: sin table pointer mismatch');

    blocksView = new Uint16Array(D, volPtr, NCH * chunkBlockLen);
    biomesView = new Uint8Array(D, biomePtr, NCH * chunkBiomeLen);
    hmOkView = new Uint8Array(D, api.features26.hmOkPtr(), NCH * 6 * 256);
    hmValsView = new Uint16Array(D, api.features26.hmValsPtr(), NCH * 6 * 256);
    info.zoomLo = zoomLo;
    info.zoomHi = zoomHi;
    ready = true;
    info.used = true;
  } catch (e) {
    fail(e);
  }

  function chunkAt(cx, cz) {
    if (!world) return null;
    return world.chunks.get(cx + ',' + cz);
  }

  // Present chunk without the lazy terrain generation of world.chunks.get.
  function peekChunk(cx, cz) {
    if (!world) return undefined;
    const key = cx + ',' + cz;
    if (world.chunks._peek) return world.chunks._peek(key);
    return world.chunks.get(key);
  }

  function copyIn(api, ci, chunk) {
    if (chunk) {
      blocksView.set(chunk.blocks, ci * chunkBlockLen);
      biomesView.set(chunk.biomes, ci * chunkBiomeLen);
      chunk._dirty = false;
      api.features26.syncIn(ci);
    } else {
      blocksView.fill(0, ci * chunkBlockLen, (ci + 1) * chunkBlockLen);
      biomesView.fill(0, ci * chunkBiomeLen, (ci + 1) * chunkBiomeLen);
    }
    synced[ci] = chunk || null;
  }

  function copyOut(ci, chunk) {
    if (!chunk) return;
    chunk.blocks.set(blocksView.subarray(ci * chunkBlockLen, (ci + 1) * chunkBlockLen));
    chunk._dirty = false;
    if (world && world.invalidateFinal) world.invalidateFinal(chunk);
  }

  // The JS decoration world keeps its own per-chunk heightmaps (`world._hm`),
  // and its WG maps freeze at the first query of a column in that world. The
  // core caches the same tables, so the two must be the same table: push the
  // JS side in before a call and take back what the core primed, for the two
  // WG types (0,1). The final types (2..5) are invalidated per column on both
  // sides when either side writes.
  function syncHmIn() {
    for (let ci = 0; ci < NCH; ci++) {
      const chunk = synced[ci];
      const per = chunk && world && world._hm ? world._hm.get(chunk) : null;
      for (let ti = 0; ti < 2; ti++) {
        const base = (ci * 6 + ti) * 256;
        const ok = per && per.ok[ti];
        if (ok && per.vals[ti]) {
          hmOkView.set(ok, base);
          hmValsView.set(per.vals[ti], base);
        } else {
          hmOkView.fill(0, base, base + 256);
        }
      }
    }
  }

  function syncHmOut() {
    if (!world || !world._hm) return;
    for (let ci = 0; ci < NCH; ci++) {
      const chunk = synced[ci];
      if (!chunk) continue;
      let touched = false;
      for (let ti = 0; ti < 2 && !touched; ti++) {
        const base = (ci * 6 + ti) * 256;
        for (let c = 0; c < 256; c++) if (hmOkView[base + c]) { touched = true; break; }
      }
      if (!touched) continue;
      let per = world._hm.get(chunk);
      if (!per) {
        per = { vals: [null, null, null, null, null, null], ok: [null, null, null, null, null, null] };
        world._hm.set(chunk, per);
      }
      for (let ti = 0; ti < 2; ti++) {
        const base = (ci * 6 + ti) * 256;
        for (let c = 0; c < 256; c++) {
          if (!hmOkView[base + c]) continue;
          if (!per.vals[ti]) { per.vals[ti] = new Uint16Array(256); per.ok[ti] = new Uint8Array(256); }
          if (!per.ok[ti][c]) { per.ok[ti][c] = 1; per.vals[ti][c] = hmValsView[base + c]; }
        }
      }
    }
  }

  // Sync the 5x5 slots: loaded chunks are copied when they changed (or on a
  // retry, to roll the core volume back to the JS state); chunks absent from
  // the JS map are unloaded / confirmed absent.
  function syncSlots(api, cx, cz, force) {
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const ci = (dz + R) * SIDE + (dx + R);
        const chunk = peekChunk(cx + dx, cz + dz);
        if (chunk) {
          if (force || synced[ci] !== chunk || chunk._dirty) copyIn(api, ci, chunk);
          if (slotMode[ci] !== 1) {
            api.features26.slot(ci, 1);
            slotMode[ci] = 1;
          }
        } else {
          if (synced[ci] !== null) synced[ci] = null;
          if (slotMode[ci] === 1) {
            // Was loaded and is gone (a new world resets all slots anyway).
            api.features26.slot(ci, 0);
            slotMode[ci] = 0;
          }
        }
      }
    }
  }

  let lastWrites = 0;
  return {
    info,
    get ready() { return ready; },
    /** Block writes the core accepted in the last run() call. */
    get lastWrites() { return lastWrites; },
    fail,
    /** Total accepted block writes in the core (features + structures). */
    writes() {
      try { return mcrsSync().features26.writes(); } catch (e) { return 0; }
    },
    /**
     * Sync the 5x5 world for a structure pass at decorated chunk (cx, cz) and
     * make (cx, cz) the core world origin. The feature driver and the
     * structure bridge share one world volume.
     */
    prepareStructures(cx, cz) {
      if (!ready) return;
      const api = mcrsSync();
      syncSlots(api, cx, cz, false);
      syncHmIn();
      if (typeof api.features26.setOrigin === 'function') api.features26.setOrigin(cx, cz);
    },
    /** Mark one local slot confirmed absent (JS chunk map has no such chunk). */
    slotAbsent(ci) {
      if (!ready || ci < 0 || ci >= NCH) return;
      const api = mcrsSync();
      synced[ci] = null;
      slotMode[ci] = 2;
      api.features26.slot(ci, 2);
    },
    /** Copy core block/heightmap writes back to the JS world. */
    flushStructures() {
      if (!ready) return;
      const api = mcrsSync();
      syncHmOut();
      const mask = api.features26.dirty();
      if (mask) {
        for (let ci = 0; ci < NCH; ci++) {
          if (!(mask & (1 << ci))) continue;
          const chunk = synced[ci];
          if (!chunk) continue;
          copyOut(ci, chunk);
        }
        api.features26.clearDirty();
      }
    },
    /** A new JS decoration world: reset the core heightmap caches. */
    begin(w) {
      // The driver calls this for every decorated chunk; a region keeps one
      // world for many chunks, so reset only when the world object changes.
      if (w === world) return;
      world = w;
      for (let i = 0; i < NCH; i++) { synced[i] = undefined; slotMode[i] = 0; }
      try { mcrsSync().features26.begin(); } catch (e) { fail(e); }
    },
    /** True when the core has a Rust implementation for this placed feature. */
    canRun(idx) {
      return ready && idx >= 0 && idx < parsed.nPlaced && parsed.supported[idx] === 1;
    },
    /**
     * Run one placed feature in the core. Returns true when the core ran it,
     * false when the caller must use the JS path instead.
     */
    run(placedIdx, cx, cz, seedVal, ox, oy, oz) {
      if (!ready) return false;
      try {
        const api = mcrsSync();
        originCx = cx;
        originCz = cz;
        const sw = bigWords(seedVal);
        const w0 = api.features26.writes();
        let rc = 0;
        for (let attempt = 0; ; attempt++) {
          syncSlots(api, cx, cz, attempt > 0);
          syncHmIn();
          rc = api.features26.chunk(sw[0], sw[1], cx, cz, placedIdx, ox, oy, oz);
          if (rc !== 0) break;
          const miss = api.features26.missMask();
          if (!miss) break;
          let progressed = false;
          for (let ci = 0; ci < NCH; ci++) {
            if (!(miss & (1 << ci))) continue;
            if (slotMode[ci] !== 0) continue;
            const dx = (ci % SIDE) - R;
            const dz = ((ci / SIDE) | 0) - R;
            const c = chunkAt(cx + dx, cz + dz); // lazy generation, like a JS read
            if (c) {
              progressed = true;
            } else {
              api.features26.slot(ci, 2);
              slotMode[ci] = 2;
            }
          }
          if (!progressed || attempt >= 40) break;
        }
        syncHmOut();
        lastWrites = api.features26.writes() - w0;
        if (rc !== 0) throw new Error('features26_chunk rc ' + rc);
        // Template/fossil block-entity records (desert well suspicious sand).
        const recN = api.features26.recordCount ? api.features26.recordCount() : 0;
        if (recN > 0 && world && typeof world.recordFeatureBlockEntity === 'function') {
          const recPtr = api.features26.recordsPtr();
          const rec = new Int32Array(api.mcrsMemory().buffer, recPtr, recN * 8);
          for (let ri = 0; ri < recN; ri++) {
            const o = ri * 8;
            const x = rec[o], y = rec[o + 1], z = rec[o + 2];
            const block = parsed.strings[rec[o + 3] < 0 ? -1 : rec[o + 3]];
            if (block === undefined) continue;
            const kind = rec[o + 4];
            const lootIdx = rec[o + 5];
            const loot = lootIdx >= 0 ? parsed.strings[lootIdx] : null;
            let nbt = null;
            if (kind === 1) {
              nbt = { components: {}, id: 'minecraft:brushable_block' };
            } else if (kind === 2) {
              nbt = {};
            }
            if (nbt !== null) {
              if (loot !== null && loot !== undefined) nbt.LootTable = loot;
              if (lootIdx >= 0) {
                const seed = (BigInt(rec[o + 7] >>> 0) << 32n) | BigInt(rec[o + 6] >>> 0);
                nbt.LootTableSeed = BigInt.asIntN(64, seed);
              }
              world.recordFeatureBlockEntity(x, y, z, block, nbt);
            }
          }
        }
        const mask = api.features26.dirty();
        if (mask) {
          for (let ci = 0; ci < NCH; ci++) {
            if (!(mask & (1 << ci))) continue;
            const chunk = synced[ci];
            if (!chunk) continue;
            copyOut(ci, chunk);
          }
          api.features26.clearDirty();
        }
        return true;
      } catch (e) {
        fail(e);
        return false;
      }
    },
  };
}
