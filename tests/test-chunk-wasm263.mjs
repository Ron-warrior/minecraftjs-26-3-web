// Rust 26.3 chunk-column decoder parity + edge tests.
// Run: node tests/test-chunk-wasm263.mjs
//
// Compares app/js/protocol/chunk-wasm263.js (k_chunk26_decode_into in the built
// mcjs_core.wasm) against the JS decoder in chunk-modern.js for:
//   * both captured 26.3 level_chunk_with_light frames (all 48 sections);
//   * synthetic single/indirect/direct containers for every relevant width,
//     including 32-bit longs, hi/lo crossings and u16 truncation;
//   * strict rejection cases (trailing bytes, short input, bad palette,
//     out-of-range registry values, OOB local indices, bad VarInts);
//   * the live paths parseLevelChunkSections, parseChunkColumnValidated and
//     Chunk263.decodeColumn.
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import { Reader } from '../app/js/protocol/buffer.js';
import { decodeLevelChunkWithLight, parseLevelChunkSections } from '../app/js/protocol/proto-modern.js';
import {
  parseChunkColumn, parseChunkColumnValidated,
} from '../app/js/protocol/chunk-modern.js';
import {
  initChunkWasm263, decodeChunkColumnWasm, chunkWasmStats, resetChunkWasmStats,
} from '../app/js/protocol/chunk-wasm263.js';
import {
  Chunk263, SECTION_COUNT, BLOCK_STATE_COUNT, BIOME_COUNT, BLOCKS_PER_SECTION,
} from '../app/js/world/chunk263.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
const check = (name, cond, detail = '') => {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
};
const eq = (a, b, name) => check(name, Object.is(a, b), `${a} !== ${b}`);

// ---------------------------------------------------------------- wire builders
const u8 = (v) => [v & 255];
const i16be = (v) => [(v >> 8) & 255, v & 255];
function varint(v) {
  let x = v >>> 0;
  const out = [];
  do { let b = x & 0x7f; x >>>= 7; if (x) b |= 0x80; out.push(b); } while (x);
  return out;
}
function packLongs(values, bits, count) {
  const per = Math.floor(64 / bits);
  const nLongs = Math.ceil(count / per);
  const longs = new Array(nLongs).fill(0n);
  const mask = (1n << BigInt(bits)) - 1n;
  for (let i = 0; i < count; i++) {
    const v = BigInt(values[i] >>> 0) & mask;
    longs[Math.floor(i / per)] |= v << BigInt((i % per) * bits);
  }
  return longs.map((v) => BigInt.asUintN(64, v));
}
function longBytes(longs) {
  const out = new Uint8Array(longs.length * 8);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < longs.length; i++) dv.setBigUint64(i * 8, BigInt.asUintN(64, longs[i]), false);
  return out;
}
function concat(parts) {
  const arrs = parts.map((p) => (p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const total = arrs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
function cSingle(value) { return concat([u8(0), varint(value)]); }
function cIndirect(bits, palette, indices, entryCount = 4096) {
  const vals = new Array(entryCount).fill(0);
  for (let i = 0; i < entryCount; i++) vals[i] = indices[i % indices.length];
  return concat([u8(bits), varint(palette.length), palette.flatMap(varint),
    longBytes(packLongs(vals, bits, entryCount))]);
}
function cDirect(bits, values, entryCount = 4096) {
  const vals = new Array(entryCount).fill(0);
  for (let i = 0; i < entryCount; i++) vals[i] = values[i % values.length];
  return concat([u8(bits), longBytes(packLongs(vals, bits, entryCount))]);
}
function section(blocks, biomes, nonEmpty = 3, fluids = 1) {
  return concat([i16be(nonEmpty), i16be(fluids), blocks, biomes]);
}
function col(sections) { return concat(sections); }

// Deterministic pseudo-random indices.
function idx(seed, n, mod) {
  const a = new Array(n);
  let x = seed >>> 0;
  for (let i = 0; i < n; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; a[i] = mod ? (x % mod) : x; }
  return a;
}

// Semantic comparison of two parsed column results (all fields incl. palette).
function sameContainer(a, b) {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind || a.bpe !== b.bpe) return false;
  if (a.kind === 'single') return a.value === b.value;
  if ((a.palette === null) !== (b.palette === null)) return false;
  if (a.palette) {
    if (a.palette.length !== b.palette.length) return false;
    for (let i = 0; i < a.palette.length; i++) if (a.palette[i] !== b.palette[i]) return false;
  }
  if (a.indices.length !== b.indices.length) return false;
  for (let i = 0; i < a.indices.length; i++) if (a.indices[i] !== b.indices[i]) return false;
  return true;
}
function sameParsed(a, b) {
  if (!a || !b || a.count !== b.count || a.consumed !== b.consumed) return false;
  if (a.sections.length !== b.sections.length) return false;
  for (let s = 0; s < a.sections.length; s++) {
    const x = a.sections[s], y = b.sections[s];
    if (!x || !y || x.nonEmpty !== y.nonEmpty || x.fluids !== y.fluids) return false;
    if (!sameContainer(x.blocks, y.blocks) || !sameContainer(x.biomes, y.biomes)) return false;
  }
  return true;
}

// ---------------------------------------------------------------- reference vs wasm
globalThis.MC_CHUNK_WASM = false; // JS reference first
const jsParse = (bytes, n, opts = {}) =>
  (opts.validated ? parseChunkColumnValidated(bytes, n, opts) : parseChunkColumn(bytes, n));

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
globalThis.MC_CHUNK_WASM = true;
const ex = await initChunkWasm263(true);
check('init failure detail', !!ex, JSON.stringify(chunkWasmStats()));
check('wasm decoder initialises', !!ex);
check('wasm decoder stats ready', chunkWasmStats().ready && chunkWasmStats().ok);
check('k_chunk26_version is 1', typeof ex.k_chunk26_version === 'function' && ex.k_chunk26_version() === 1);
globalThis.MC_CHUNK_WASM = true;

function parity(name, bytes, n, opts = {}) {
  globalThis.MC_CHUNK_WASM = false;
  let js, jsErr = null;
  try { js = jsParse(bytes, n, opts); } catch (e) { jsErr = e; }
  globalThis.MC_CHUNK_WASM = true;
  const beforeRefused = chunkWasmStats().refused;
  const beforeWasm = chunkWasmStats().wasm;
  let was, wasErr = null;
  try { was = jsParse(bytes, n, opts); } catch (e) { wasErr = e; }
  const after = chunkWasmStats();
  if (!jsErr) {
    check(name + ' wasm path used', after.wasm === beforeWasm + 1 && after.refused === beforeRefused,
      JSON.stringify({ wasm: after.wasm - beforeWasm, refused: after.refused - beforeRefused, lastError: after.lastError }));
    check(name + ' no error', !wasErr, wasErr && wasErr.message);
    check(name + ' byte-parity', sameParsed(js, was), 'parsed objects differ');
  } else {
    check(name + ' js rejects', !!jsErr);
    check(name + ' wasm refuses/fallback rejects', !!wasErr && wasErr.message === jsErr.message,
      `wasError=${wasErr && wasErr.message} jsError=${jsErr.message} stats=${JSON.stringify(after)}`);
    check(name + ' refusal increments stats', after.refused > beforeRefused && after.lastError !== 0,
      JSON.stringify({ wasm: after.wasm - beforeWasm, refused: after.refused - beforeRefused, lastError: after.lastError }));
  }
  return { js, was, jsErr, wasErr };
}

// ---------------------------------------------------------------- 1. real fixtures
const fixture = JSON.parse(fs.readFileSync(root + 'tests/fixtures/chunk-26.3.json', 'utf8'));
check('fixture has 2+ frames', Array.isArray(fixture.frames) && fixture.frames.length >= 2);
const packets = [];
for (let f = 0; f < fixture.frames.length; f++) {
  const frame = fixture.frames[f];
  const bytes = Uint8Array.from(Buffer.from(frame.hex, 'hex'));
  const r = new Reader(bytes);
  eq(r.varint(), frame.id, `f${f} fixture packet id`);
  const pkt = decodeLevelChunkWithLight(r);
  packets.push(pkt);
  parity(`fixture f${f} plain`, pkt.sectionBytes, SECTION_COUNT);
  parity(`fixture f${f} validated`, pkt.sectionBytes, SECTION_COUNT,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });

  // Live wiring: parseLevelChunkSections must call the wasm decoder.
  resetChunkWasmStats();
  globalThis.MC_CHUNK_WASM = false;
  const jsLive = parseLevelChunkSections(pkt, SECTION_COUNT);
  globalThis.MC_CHUNK_WASM = true;
  resetChunkWasmStats();
  const wasLive = parseLevelChunkSections(pkt, SECTION_COUNT);
  check(`fixture f${f} parseLevelChunkSections uses wasm`, chunkWasmStats().wasm === 1 && chunkWasmStats().refused === 0,
    JSON.stringify(chunkWasmStats()));
  check(`fixture f${f} parseLevelChunkSections parity`, sameParsed(jsLive, wasLive));

  // Live validated path + Chunk263.decodeColumn.
  resetChunkWasmStats();
  globalThis.MC_CHUNK_WASM = false;
  const jsChunk = Chunk263.decodeColumn(pkt.sectionBytes, { x: pkt.x, z: pkt.z });
  globalThis.MC_CHUNK_WASM = true;
  resetChunkWasmStats();
  const wasChunk = Chunk263.decodeColumn(pkt.sectionBytes, { x: pkt.x, z: pkt.z });
  check(`fixture f${f} Chunk263.decodeColumn uses wasm`, chunkWasmStats().wasm === 1 && chunkWasmStats().refused === 0,
    JSON.stringify(chunkWasmStats()));
  let bad = 0;
  for (let s = 0; s < SECTION_COUNT; s++) {
    const a = jsChunk.sections[s], b = wasChunk.sections[s];
    if (a.nonEmpty !== b.nonEmpty || a.fluids !== b.fluids) { bad++; continue; }
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) if (a.blocks.get(i) !== b.blocks.get(i)) { bad++; break; }
    for (let i = 0; i < 64; i++) if (a.biomes.get(i) !== b.biomes.get(i)) { bad++; break; }
  }
  check(`fixture f${f} Chunk263.decodeColumn values parity`, bad === 0, `${bad} section mismatches`);

  // validated path with the real registries also goes through wasm
  resetChunkWasmStats();
  parseChunkColumnValidated(pkt.sectionBytes, SECTION_COUNT,
    { registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  check(`fixture f${f} parseChunkColumnValidated uses wasm`, chunkWasmStats().wasm === 1,
    JSON.stringify(chunkWasmStats()));
}

// ---------------------------------------------------------------- 2. synthetic valid columns
{
  // Empty column, zero sections.
  parity('empty-0-sections', new Uint8Array(0), 0);

  // Single containers + varint edge (i32 max) on the plain path (no registry bound).
  const sSingle = section(cSingle(0), cSingle(1));
  const sMax = section(cSingle(0x7fffffff), cSingle(0x7fffffff));
  parity('single basic', col([sSingle]), 1);
  parity('single i32max plain', col([sMax]), 1);
  parity('single i32max bounded rejects', col([sMax]), 1,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });

  // Indirect blocks for every width 1..8, palette length up to 2^bits.
  for (let bits = 1; bits <= 8; bits++) {
    const maxPal = 1 << bits;
    const palette = Array.from({ length: maxPal }, (_, i) => i * 3 + 1);
    const indices = idx(100 + bits, 97, maxPal);
    const bBits = Math.min(bits, 3);
    const bPal = Array.from({ length: 1 << bBits }, (_, i) => i % 67);
    const biomes = cIndirect(bBits, bPal, idx(200 + bits, 64, bPal.length), 64);
    parity(`indirect blocks bpe=${bits} maxpal`, col([section(cIndirect(bits, palette, indices), biomes)]), 1);
  }
  // Cross-32-bit-half widths (bpe 5/6/7 straddle hi/lo within a long).
  for (const bits of [5, 6, 7]) {
    const pal = Array.from({ length: 1 << bits }, (_, i) => i * 3 + 1);
    const indices = idx(900 + bits, 4096, pal.length);
    parity(`indirect crossing bpe=${bits}`, col([section(cIndirect(bits, pal, indices), cSingle(1))]), 1);
  }

  // Direct blocks widths 9..32, including 32-bit raw values and u16 truncation.
  for (const bits of [9, 10, 15, 16, 24, 31, 32]) {
    const max = bits === 32 ? 0xffffffff : (1 << bits) - 1;
    const vals = [0, 1, 2, 5, Math.min(35722, max), bits >= 16 ? 0x12345678 & max : max & 1023,
      bits === 32 ? 0xffff0001 : max, bits >= 16 ? 0x80000001 & max : 3].map((v) => v >>> 0).map((v) => bits === 32 ? v : v % (max + 1));
    const biomes = cDirect(5, [0, 1, 2, 3, 4]);
    parity(`direct blocks bpe=${bits} plain`, col([section(cDirect(bits, vals), biomes)]), 1);
    // bounded path with values below the 26.3 registries
    const small = [0, 1, 2, 5, 67, 35722].map((v) => v % (2 ** Math.min(bits, 31) || 1));
    parity(`direct blocks bpe=${bits} bounded`, col([section(cDirect(bits, small), cDirect(6, [0, 1, 2, 66]))]), 1,
      { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  }
  // u16 truncation mismatch case: raw 0x10000 truncates to 0 on the plain path.
  {
    const vals = [0x10000, 0x10005, 0xffff0001, 0x12345];
    const c = col([section(cDirect(32, vals), cSingle(1))]);
    const { js, was } = parity('direct bpe=32 truncation plain', c, 1);
    check('direct u16 truncation is observable', js.sections[0].blocks.indices[0] === 0 && was.sections[0].blocks.indices[0] === 0);
    parity('direct bpe=32 truncation bounded accepts hidden zero', c, 1,
      { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
    // a non-truncating out-of-range value is rejected by both
    parity('direct out of range bounded', col([section(cDirect(16, [40000]), cSingle(1))]), 1,
      { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  }
  // Direct biomes at widths 4, 5, 8, 15, 32.
  for (const bits of [4, 5, 8, 15, 32]) {
    const vals = idx(333 + bits, 64, Math.min(67, 2 ** Math.min(bits, 31))).map((v) => v % 67);
    parity(`direct biomes bpe=${bits}`, col([section(cSingle(0), cDirect(bits, vals, 64))]), 1,
      { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  }
  // Direct biomes high values plain (u16 truncation).
  parity('direct biomes bpe=32 plain high values', col([section(cSingle(0), cDirect(32, [0x10001, 0x20002, 0xffffffff, 7], 64))]), 1);

  // Multi-section (24) mixed column + palette entries above 65535 on plain path.
  {
    const secs = [];
    for (let s = 0; s < 24; s++) {
      const kind = s % 4;
      let b, bi;
      if (kind === 0) { b = cSingle(s); bi = cSingle(1); }
      else if (kind === 1) {
        const pal = s % 8 === 1 ? [0x12345, 70000 + s, 5, 6] : [1, 2, 3, 4, 5, 6, 7, 8];
        b = cIndirect(s % 8 === 1 ? 2 : 3, pal, idx(700 + s, 500, pal.length));
        bi = cIndirect(2, [0, 1, 2, 3], idx(800 + s, 64, 4), 64);
      } else if (kind === 2) { b = cDirect(10, idx(500 + s, 64, 512)); bi = cSingle(2); }
      else { b = cIndirect(4, [9, 8, 7, 6, 5, 4, 3, 2, 1], idx(600 + s, 64, 9)); bi = cDirect(5, idx(900 + s, 64, 32), 64); }
      secs.push(section(b, bi, s - 100, s));
    }
    const c = col(secs);
    parity('24 mixed sections plain', c, 24);
    // bounded version: rebuild without the >limit palette high values
    const secs2 = [];
    for (let s = 0; s < 24; s++) {
      const pal = [1, 2, 3, 4, 5, 6, 7, 8].slice(0, 1 + (s % 8));
      secs2.push(section(cIndirect(Math.max(1, Math.ceil(Math.log2(pal.length))), pal, idx(1000 + s, 128, pal.length)),
        cIndirect(2, [0, 1, 2, 3], idx(1100 + s, 64, 4), 64), s - 50, s));
    }
    parity('24 mixed sections bounded', col(secs2), 24,
      { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  }

  // Exported direct driver returns null when forced JS.
  globalThis.MC_CHUNK_WASM = false;
  const forcedBefore = chunkWasmStats().forcedJs;
  check('forced JS returns null from wasm driver', decodeChunkColumnWasm(col([sSingle]), 1, {}) === null);
  check('forced JS counter increments', chunkWasmStats().forcedJs === forcedBefore + 1);
  globalThis.MC_CHUNK_WASM = true;
}

// ---------------------------------------------------------------- 3. strict rejection parity
{
  const validSec = section(cSingle(0), cSingle(1));
  parity('trailing byte', concat([col([validSec]), [0]]), 1);
  parity('trailing sectionCount 0', Uint8Array.from([0]), 0);
  parity('truncated header', Uint8Array.from([0, 0, 0]), 1);
  parity('truncated section', col([validSec]).subarray(0, 6), 1);
  parity('missing second section', col([validSec]), 2);

  // bad bpe 33 (0x21) after counts
  parity('bpe 33', concat([i16be(0), i16be(0), u8(33), varint(0)]), 1);
  // indirect palette length 0 with bpe 2
  parity('palette length 0', concat([i16be(0), i16be(0), u8(2), varint(0)]), 1);
  // indirect palette length 5 with bpe 2 (max 4)
  parity('palette length > 2^bpe', concat([i16be(0), i16be(0), u8(2), varint(5), [1, 2, 3, 4, 5]]), 1);
  // negative single value (5-byte VarInt ff ff ff ff 0f = -1)
  parity('negative single', concat([i16be(0), i16be(0), u8(0), [0xff, 0xff, 0xff, 0xff, 0x0f]]), 1);
  // negative palette entry
  parity('negative palette entry', concat([i16be(0), i16be(0), u8(1), varint(1), [0xff, 0xff, 0xff, 0xff, 0x0f]]), 1);
  // local index out of range: bpe 2, palette len 2, all indices 3
  parity('local index out of range', col([section(cIndirect(2, [10, 20], [3]), cSingle(1))]), 1);
  // VarInt too long (6 continuation bytes)
  parity('varint too long', concat([i16be(0), i16be(0), u8(0), [0x80, 0x80, 0x80, 0x80, 0x80, 0x00]]), 1);
  // truncated VarInt (continuation then EOF) -> underflow
  parity('varint truncated', concat([i16be(0), i16be(0), u8(0), [0x80]]), 1);
  // direct container truncated longs
  parity('direct truncated longs', concat([i16be(0), i16be(0), u8(9), new Uint8Array(16)]), 1);
  // registry bounds: single / indirect palette / direct / biome direct
  parity('single state out of range', col([section(cSingle(BLOCK_STATE_COUNT), cSingle(1))]), 1,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  parity('palette state out of range', col([section(cIndirect(2, [1, 2, BLOCK_STATE_COUNT, 4], [0]), cSingle(1))]), 1,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  parity('single biome out of range', col([section(cSingle(0), cSingle(BIOME_COUNT))]), 1,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });
  parity('direct biome out of range', col([section(cSingle(0), cDirect(5, [67], 64))]), 1,
    { validated: true, registrySize: BLOCK_STATE_COUNT, biomeSize: BIOME_COUNT });

  // Specific Rust error codes for malformed input (wasm refuses, JS throws).
  const cases = [
    ['trailing code 13', concat([col([validSec]), [0]]), 13],
    ['truncated code 3', Uint8Array.from([0, 0, 0]), 3],
    ['bpe code 5', concat([i16be(0), i16be(0), u8(33), varint(0)]), 5],
    ['palette len code 11', concat([i16be(0), i16be(0), u8(2), varint(0)]), 11],
    ['negative single code 6', concat([i16be(0), i16be(0), u8(0), [0xff, 0xff, 0xff, 0xff, 0x0f]]), 6],
    ['local index code 12', col([section(cIndirect(2, [10, 20], [3]), cSingle(1))]), 12],
    ['varint too long code 4', concat([i16be(0), i16be(0), u8(0), [0x80, 0x80, 0x80, 0x80, 0x80, 0x00]]), 4],
  ];
  for (const [name, bytes, code] of cases) {
    globalThis.MC_CHUNK_WASM = true;
    let threw = false;
    try { parseChunkColumn(bytes, 1); } catch { threw = true; }
    const st = chunkWasmStats();
    check(name, threw && st.lastError === code, JSON.stringify(st));
  }
}

// ---------------------------------------------------------------- 4. speed check (fixture frames)
{
  const N = 150;
  const bufs = packets.map((p) => p.sectionBytes);
  globalThis.MC_CHUNK_WASM = false;
  for (const b of bufs) parseChunkColumn(b, SECTION_COUNT); // warmup
  const t0 = performance.now();
  for (let i = 0; i < N; i++) for (const b of bufs) parseChunkColumn(b, SECTION_COUNT);
  const jsMs = performance.now() - t0;
  globalThis.MC_CHUNK_WASM = true;
  for (const b of bufs) parseChunkColumn(b, SECTION_COUNT);
  const t1 = performance.now();
  for (let i = 0; i < N; i++) for (const b of bufs) parseChunkColumn(b, SECTION_COUNT);
  const wasmMs = performance.now() - t1;
  console.log(`chunk wasm263 speed: JS ${(jsMs / (N * bufs.length)).toFixed(3)} ms/column, ` +
    `wasm ${(wasmMs / (N * bufs.length)).toFixed(3)} ms/column (${N}x${bufs.length} columns)`);
}

console.log(`chunk wasm263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
