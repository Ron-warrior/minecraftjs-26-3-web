// gameplay263.js — 26.3-native gameplay block access helpers.
//
// The live server keeps the 1.8-shaped legacy cell store (`id << 4 | meta`)
// for gameplay, wire and saves, and a native 26.3 copy (`sections263`, 24
// sections of global state ids) on generated 26.3 chunks. These helpers let
// gameplay read and write the real 26.3 state and block data at world
// coordinates while keeping the legacy cell store consistent as the fallback.
//
// Section layout is the engine 24-section layout for every dimension:
//   section index = (y + 64) >> 4, local y = (y + 64) & 15.
// The Overworld uses y -64..319; 26.3 Nether/End use y 0..255, which lives in
// sections 4..19 of the same 24-section layout (see nether-end-wasm263.js).
//
// Reads:
//   * chunk has sections263 -> read the native global state id directly;
//   * no sections263 (legacy 1.8 world, old save, edited chunk) -> convert the
//     legacy cell through ids263.blockState263FromCell.
//
// Writes:
//   * server.setBlock() updates the legacy store, packets, edits and ticks;
//     the Rust server rawSet() currently nulls sections263 on every edit.
//     setState263At() saves the native array, calls setBlock, restores the
//     native array and writes the real 26.3 state there, so an edit never
//     destroys the native copy. (A server.js change that keeps sections263 in
//     rawSet would make this cheaper, but is not required for correctness.)
//
// This module is pure helper code; it does not edit server.js itself.

import {
  blockForState, getBlock263ByName, isAir263,
  blockState263FromCell, cellFromState263, blockName263,
} from '../../modules/shared.js';

export const GAME_MIN_Y = -64;
export const GAME_MAX_Y = 319;
export const GAME_SECTIONS = 24;
export const GAME_STATE_COUNT = 35723;

const cellIndex = (x, y, z) =>
  (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);

function chunkNearY(server, y) {
  if (!server) return true;
  if (typeof server.yInWorld === 'function') return !!server.yInWorld(y);
  if (y < GAME_MIN_Y || y > GAME_MAX_Y) return false;
  if (server.generator === '263' && (server.dim === -1 || server.dim === 1)) {
    return y >= 0 && y <= 255;
  }
  return true;
}

function chunkObj(server, x, z) {
  if (!server) return null;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  if (typeof server.chunkAt === 'function') {
    try { return server.chunkAt(cx, cz) || null; } catch { return null; }
  }
  const map = server.chunks;
  if (map && typeof map.get === 'function') {
    const d = Number.isFinite(server.dim) ? server.dim : 0;
    return map.get(d + ':' + cx + ',' + cz) || map.get(cx + ',' + cz) || null;
  }
  return null;
}

/** True when `state` is a real global 26.3 block-state id. */
export function isValidState263(state) {
  return Number.isInteger(state) && state >= 0 && state < GAME_STATE_COUNT &&
    blockForState(state) !== null;
}

/**
 * Native 26.3 global state id at world coordinates.
 * Uses the chunk's `sections263` copy when present; otherwise converts the
 * legacy cell through the canonical ids263 mapping. Returns 0 (air) when the
 * position is out of bounds, unloaded, or empty.
 */
export function state263At(server, x, y, z) {
  if (!chunkNearY(server, y)) return 0;
  const c = chunkObj(server, x, z);
  if (c && Array.isArray(c.sections263)) {
    const si = (y + 64) >> 4;
    if (si < 0 || si >= GAME_SECTIONS) return 0;
    const sec = c.sections263[si];
    if (!sec) return 0;
    return sec[cellIndex(x, y, z)] | 0;
  }
  if (!server || typeof server.getBlock !== 'function') return 0;
  const cell = server.getBlock(x, y, z) | 0;
  return blockState263FromCell(cell) | 0;
}

/**
 * Real 26.3 block data at world coordinates:
 *   { state, name (bare 26.3 name), block (26.3 registry def or null) }
 */
export function block263At(server, x, y, z) {
  const state = state263At(server, x, y, z);
  const block = blockForState(state) || null;
  return {
    state,
    name: block ? block.name : null,
    block,
  };
}

/** 26.3 block registry definition at world coordinates (hardness, resistance). */
export function blockDef263At(server, x, y, z) {
  const state = state263At(server, x, y, z);
  return blockForState(state) || null;
}

/** Bare 26.3 block name at world coordinates (e.g. 'deepslate_bricks'). */
export function blockName263At(server, x, y, z) {
  const block = blockForState(state263At(server, x, y, z));
  return block ? block.name : null;
}

/** True when the block at world coordinates is a 26.3 air state. */
export function isAirState263At(server, x, y, z) {
  return isAir263(state263At(server, x, y, z));
}

/** 26.3 block hardness at world coordinates, or null when unloaded/unknown. */
export function hardness263At(server, x, y, z) {
  const block = blockForState(state263At(server, x, y, z));
  if (!block) return null;
  return block.hardness === undefined ? null : block.hardness;
}

/**
 * Write a real 26.3 global state id at world coordinates.
 *
 * Calls `server.setBlock(x, y, z, legacyCell, opts)` so the authoritative
 * legacy store, packets, edits and simulation ticks stay in sync, and also
 * writes the native state into `chunk.sections263`:
 *   * if the chunk already has a sections263 copy, the whole copy is kept
 *     (rawSet() nulls it) and only the edited cell is replaced;
 *   * if the chunk has no native copy, pass `{ native: true }` (or
 *     `{ forceNative: true }`) to create one;
 *   * `{ native: false }` writes only the legacy cell.
 *
 * Returns { state263, cell, wroteNative, error? }.
 */
export function setState263At(server, x, y, z, state263, opts = {}) {
  const st = Number(state263);
  if (!isValidState263(st)) {
    return { state263: null, cell: 0, wroteNative: false, error: 'invalid 26.3 state ' + state263 };
  }
  if (!chunkNearY(server, y)) {
    return { state263: st, cell: cellFromState263(st) | 0, wroteNative: false, error: 'out of world bounds' };
  }
  const cell = cellFromState263(st) & 0xffff;
  const before = chunkObj(server, x, z);
  const savedNative = before && Array.isArray(before.sections263) ? before.sections263 : null;
  const wantNative = opts.native !== false && (!!savedNative || opts.native === true || opts.forceNative === true);

  if (server && typeof server.setBlock === 'function') {
    let wrote;
    try { wrote = server.setBlock(x, y, z, cell, opts); } catch { wrote = false; }
    if (wrote === false) {
      return { state263: st, cell, wroteNative: false, error: 'setBlock refused' };
    }
  } else if (before && typeof server.rawSet === 'function') {
    server.rawSet(before, x, y, z, cell);
  }

  if (!wantNative) return { state263: st, cell, wroteNative: false };
  const c = chunkObj(server, x, z);
  if (!c) return { state263: st, cell, wroteNative: false, error: 'chunk missing after setBlock' };

  let native = savedNative || (Array.isArray(c.sections263) ? c.sections263 : null);
  if (!native) native = new Array(GAME_SECTIONS).fill(null);
  c.sections263 = native;
  const si = (y + 64) >> 4;
  if (si < 0 || si >= GAME_SECTIONS) {
    return { state263: st, cell, wroteNative: false, error: 'section out of range' };
  }
  let sec = native[si];
  if (!sec) sec = native[si] = new Uint16Array(4096);
  sec[cellIndex(x, y, z)] = st;
  return { state263: st, cell, wroteNative: true };
}

/** Legacy block name for a cell through the shared mapping (never absent). */
export function legacyCellName263(cell) {
  return blockName263((cell >> 4) & 0xfff, cell & 15);
}

/**
 * Check that a bare 26.3 block name is in the captured 26.3 block registry.
 * Absent names such as `mossy_deepslate_bricks` return false.
 */
export function blockExists263(name) {
  const bare = String(name || '').replace(/^minecraft:/, '');
  return !!getBlock263ByName(bare);
}

const api = {
  state263At, block263At, blockDef263At, blockName263At,
  isAirState263At, hardness263At, setState263At,
  isValidState263, legacyCellName263, blockExists263,
  GAME_MIN_Y, GAME_MAX_Y, GAME_SECTIONS, GAME_STATE_COUNT,
};

export default api;
