// convert-wasm263.js — bridge from the 26.3 block-state conversion to the Rust
// core (rustcore/src/convert.rs).
//
// The Rust side has two modes over the same table:
//   * legacy convert(): maps every 26.3 block-state id to its 1.8 engine cell
//     through the compiled state table (live gameplay path);
//   * convertNative(): copies the raw global state ids (0..35722) unchanged
//     and uses the version-2 air table to decide section presence.
// Both write the 24 chunk sections in the engine window and map the 256
// surface biome columns through the biome table. The inputs and outputs live
// in the core's fixed scratch area at 28 MiB; no allocator is used. Only
// sections in the returned mask are copied out (JS nulls the rest).
//
// When the core has no convert26_* exports, the table is missing, or setup
// fails, `ready` stays false and the adapter keeps the JS conversion (also
// selected by ?convert=js). Native conversion has its own `nativeReady`;
// a legacy-only table (version 1) or core keeps `nativeReady` false and the
// adapter uses the JS native copy.
import { mcrsSync } from '../../../mcrs/loader.js';

const CONVERT_BASE = 28 * 1024 * 1024;
const SECTION_COUNT = 24;
const SECTION_CELLS = 4096;
const align16 = (n) => (n + 15) & ~15;

/** Check the header of app/data/mc263-convert.bin. */
export function parseConvertTables(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'C263') throw new Error('convert tables: bad header');
  const version = dv.getUint32(4, true);
  if (version !== 1 && version !== 2) throw new Error('convert tables: version ' + version);
  const nStates = dv.getUint32(8, true);
  const biomeAt = 12 + nStates * 2;
  if (biomeAt + 4 > bytes.length) throw new Error('convert tables: truncated state table');
  const nBiomes = dv.getUint32(biomeAt, true);
  if (biomeAt + 4 + nBiomes > bytes.length) throw new Error('convert tables: truncated biome table');
  const hasAir = version === 2;
  if (hasAir && biomeAt + 4 + nBiomes + nStates > bytes.length) {
    throw new Error('convert tables: truncated air table');
  }
  return { version, nStates, nBiomes, hasAir };
}

/**
 * @param {object} opts
 * @param {Uint8Array} opts.tables app/data/mc263-convert.bin bytes
 * @param {number} opts.minY
 * @param {number} opts.height
 * @param {number} [opts.yOffset=0]
 */
export function createWasmConvert263(opts) {
  const { tables, minY, height, yOffset = 0 } = opts || {};
  const info = { used: false, error: null, nativeUsed: false, nativeError: null };
  let ready = false;
  let nativeReady = false;
  let D = null;
  let api = null;
  let blocksPtr = 0, biomesPtr = 0, outSecPtr = 0, outBioPtr = 0;
  let blocksView = null, biomesView = null, outSecView = null, outBioView = null;

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
    nativeReady = false;
  }

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.convert26 || typeof api.convert26.chunk !== 'function') {
      throw new Error('core has no convert26 exports');
    }
    if (!tables || !tables.length) throw new Error('convert tables missing');
    parseConvertTables(tables);
    D = api.mcrsMemory().buffer;
    const blockBytes = 16 * height * 16 * 2;
    const biomesBytes = (height >> 4) * 64;
    const outSecBytes = SECTION_COUNT * SECTION_CELLS * 2;
    const outBioBytes = 256;
    const total = align16(tables.length) + align16(blockBytes) + align16(biomesBytes) +
      align16(outSecBytes) + align16(outBioBytes);
    if (CONVERT_BASE + total > D.byteLength) {
      throw new Error('convert26: tables do not fit in core memory (' + total + ')');
    }
    let ptr = CONVERT_BASE;
    const alloc = (n) => { const p = ptr; ptr += align16(n); return p; };
    const binPtr = alloc(tables.length);
    blocksPtr = alloc(blockBytes);
    biomesPtr = alloc(biomesBytes);
    outSecPtr = alloc(outSecBytes);
    outBioPtr = alloc(outBioBytes);
    new Uint8Array(D, binPtr, tables.length).set(tables);
    const rc = api.convert26.setup(binPtr, tables.length, minY, height, yOffset);
    if (rc !== 0) throw new Error('convert26_setup rc ' + rc);
    blocksView = new Uint16Array(D, blocksPtr, 16 * height * 16);
    biomesView = new Uint8Array(D, biomesPtr, biomesBytes);
    outSecView = new Uint16Array(D, outSecPtr, SECTION_COUNT * SECTION_CELLS);
    outBioView = new Uint8Array(D, outBioPtr, outBioBytes);
    ready = true;
    // Native conversion is optional: older cores / version-1 tables keep the
    // legacy path and the adapter falls back to the JS native copy.
    try {
      const raw = api.raw;
      if (raw && typeof raw.convert26_native_chunk === 'function'
        && typeof raw.convert26_native_setup === 'function'
        && parseConvertTables(tables).hasAir) {
        const nrc = raw.convert26_native_setup(binPtr, tables.length, minY, height, yOffset);
        if (nrc === 0) nativeReady = true;
        else info.nativeError = 'convert26_native_setup rc ' + nrc;
      } else {
        info.nativeError = 'core or table has no native conversion';
      }
    } catch (e) {
      info.nativeError = String((e && e.message) || e);
      nativeReady = false;
    }
  } catch (e) {
    fail(e);
  }

  function loadInputs(blocks, biomes) {
    if (blocks.length <= blocksView.length) {
      blocksView.fill(0);
      blocksView.set(blocks);
    } else {
      blocksView.set(blocks.subarray(0, blocksView.length));
    }
    if (biomes.length <= biomesView.length) {
      biomesView.fill(0);
      biomesView.set(biomes);
    } else {
      biomesView.set(biomes.subarray(0, biomesView.length));
    }
  }

  function unpack(mask) {
    const sections = new Array(SECTION_COUNT).fill(null);
    for (let s = 0; s < SECTION_COUNT; s++) {
      if (mask & (1 << s)) {
        sections[s] = outSecView.subarray(s * SECTION_CELLS, (s + 1) * SECTION_CELLS).slice();
      }
    }
    return { sections, biomes: outBioView.slice() };
  }

  function run(chunkFn, infoKey, errorLabel, label) {
    try {
      const mask = chunkFn(blocksPtr, biomesPtr, outSecPtr, outBioPtr);
      if (mask < 0) throw new Error(label + ' rc ' + mask);
      const out = unpack(mask);
      if (infoKey) info[infoKey] = true;
      return out;
    } catch (e) {
      if (errorLabel) info[errorLabel] = String((e && e.message) || e);
      if (infoKey === 'used') fail(e);
      else nativeReady = false;
      return null;
    }
  }

  function convert(blocks, biomes) {
    if (!ready) return null;
    loadInputs(blocks, biomes);
    return run(api.convert26.chunk, 'used', 'error', 'convert26_chunk');
  }

  function convertNative(blocks, biomes) {
    if (!nativeReady) return null;
    loadInputs(blocks, biomes);
    const raw = api.raw;
    return run(raw.convert26_native_chunk, 'nativeUsed', 'nativeError', 'convert26_native_chunk');
  }

  return {
    info,
    get ready() { return ready; },
    get nativeReady() { return nativeReady; },
    fail,
    convert,
    convertNative,
  };
}
