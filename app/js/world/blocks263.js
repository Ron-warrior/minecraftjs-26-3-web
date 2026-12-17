// blocks263.js — native 26.3 block registry.
//
// The 1.8 registry (`blocks.js`) is indexed by block id and uses
// `state = blockId << 4 | meta`. 26.3 has 1,286 blocks and 35,723 global states,
// so this registry is indexed by the global state id and carries the native
// properties needed by the new simulation/renderer:
//   hardness, resistance, light emission/filtering, material, bounding box,
//   default state and state range.
//
// Data: `data/mc263-blocks.json` (compact jar-derived report). The state ranges
// and defaults are checked against `data/mc263-states.json` by
// tests/test-blocks263.mjs; the two tables agree on all 1,286 blocks.
//
// Call initBlocks263(data) once (browser: fetch the JSON; tests: read it).

let blockList = [];
let byName = new Map();
let stateToBlock = null;
let airStates = null;
let stateCount = 0;

export function initBlocks263(data) {
  const src = Array.isArray(data) ? data : data?.blocks;
  if (!Array.isArray(src) || src.length !== 1286) {
    throw new Error('mc263 blocks: expected 1,286 entries, got ' + (src ? src.length : 'none'));
  }
  blockList = new Array(1286);
  byName = new Map();
  stateCount = 0;
  let maxState = -1;
  for (const b of src) {
    if (!Number.isInteger(b.id) || b.id < 0 || b.id >= 1286) throw new Error('bad block id ' + b.id);
    if (blockList[b.id]) throw new Error('duplicate block id ' + b.id);
    blockList[b.id] = b;
    byName.set(b.name, b);
    if (!Number.isInteger(b.minStateId) || !Number.isInteger(b.maxStateId) || b.maxStateId < b.minStateId) {
      throw new Error('bad state range for ' + b.name);
    }
    stateCount = Math.max(stateCount, b.maxStateId + 1);
    maxState = Math.max(maxState, b.maxStateId);
  }
  for (let i = 0; i < blockList.length; i++) if (!blockList[i]) throw new Error('missing block id ' + i);

  stateToBlock = new Uint16Array(stateCount);
  const seen = new Uint8Array(stateCount);
  for (const b of blockList) {
    for (let s = b.minStateId; s <= b.maxStateId; s++) {
      if (seen[s]) throw new Error('overlapping state ' + s);
      seen[s] = 1;
      stateToBlock[s] = b.id;
    }
  }
  for (let s = 0; s < stateCount; s++) if (!seen[s]) throw new Error('unowned state ' + s);

  airStates = new Set();
  for (const name of ['air', 'cave_air', 'void_air']) {
    const b = byName.get(name);
    if (!b) throw new Error('missing air block ' + name);
    for (let s = b.minStateId; s <= b.maxStateId; s++) airStates.add(s);
  }
  return api;
}

export function getBlock263(id) { return blockList[id] || null; }
export function getBlock263ByName(name) { return byName.get(name) || null; }
export function blockForState(state) { return stateToBlock ? blockList[stateToBlock[state] ?? 0] : null; }
export function blockIdForState(state) { return stateToBlock ? stateToBlock[state] : 0; }
export function isAir263(state) { return !!airStates && airStates.has(state); }
export function airStateSet263() { return airStates; }
export function stateCount263() { return stateCount; }

export function stateRange263(name) {
  const b = byName.get(name);
  return b ? { start: b.minStateId, count: b.maxStateId - b.minStateId + 1, def: b.defaultState } : null;
}

export function defaultState263(name) {
  const b = byName.get(name);
  if (!b) throw new Error('unknown 26.3 block: ' + name);
  return b.defaultState;
}

// Property schema in native order (name, type, values), for UI/debugging.
// BlockStateBase.isSolidRender(): the occlusion shape is a full block (NOT
// the collision bounding box — leaves and glass are full boxes but do not
// occlude). Bit i is state id i, LSB first; dumped from the 26.3 jar
// (2862 of 35723 states).
const SOLID_RENDER_B64 = '/v//PwAAAAAAAAABAAAA/v//////+f//////////////BwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAANj//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////z8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8AMA+AEAAP7/AQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAYhmEYhmEYhmEYhgEAAMD//////////////////////////////////////////w8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADg/38AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACABwD4BwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAcAAAAAUAAAAQAGAAAA+A9A/gEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP////////////////////////////////8PAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACwAQAAAAAAAAAAAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAAAAAAAAAAAAAAAAAAAAAAAaAAAAAAAAAAAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADA/wMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAHwAAAAAAAAAAAAAAACA////BwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAwAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGAYfgCAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAQAAAAAAAAAAAGAYhmEYhmEYhmEYhmEYhmEYhsMHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgPABAAAAAAAAAAAAAgDA//8//P4fAAAAAAAAAAAAAAAA+P///////////wcAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAYRiGYRiGYRiGYRj+/wcAAEAAAAAAAMD/AAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAhmEYhmEYhmEYBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACA/////wEAACAAAAAAAAAAAAAAAAAAAAAAAMD/l/8vAAAAAAAAYBgGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACA//8H4P/////////ffxgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOCHAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAHAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAQAAAAAAwgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAYAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgGEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAPjDAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAMAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQBgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAMIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAABvj//x8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAIZhGIZhGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAOD///8fAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAAAAAAAAAAAAAABAAAAAAAA+AEAAAAAAAAAAABgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAGAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAADwP/8FAPj//////wcAAAAAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
let solidRenderBits = null;
export function isSolidRender263(state) {
  if (solidRenderBits === null) {
    const raw = atob(SOLID_RENDER_B64);
    solidRenderBits = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) solidRenderBits[i] = raw.charCodeAt(i);
  }
  return ((solidRenderBits[state >> 3] >> (state & 7)) & 1) === 1;
}

export function properties263(name) {
  const b = byName.get(name);
  return b ? (b.states || []) : null;
}

// Build a state id from a block name and a property map, e.g.
// stateWith263('glow_lichen', { north: true, waterlogged: false }).
// Vanilla assigns ids as a cartesian product in property order (the first
// property is the most significant digit); bool values are ordered
// [true, false] and int/enum values follow the registry dump's `values`.
// This is verified against every block's defaultState in
// tests/test-blocks263.mjs.
export function stateWith263(name, props = {}) {
  const b = byName.get(name);
  if (!b) throw new Error('unknown 26.3 block: ' + name);
  const schema = b.states || [];
  if (!schema.length) return b.defaultState;
  let index = 0;
  for (let i = 0; i < schema.length; i++) {
    const p = schema[i];
    let stride = 1;
    for (let j = i + 1; j < schema.length; j++) stride *= schema[j].num_values;
    let pos = 0;
    if (p.type === 'bool') {
      let v = props[p.name];
      if (v === undefined) v = valueOfState263(b.defaultState, p.name);
      pos = (v === true || v === 'true') ? 0 : 1;
    } else {
      const values = p.values || [];
      let v = props[p.name];
      if (v === undefined) {
        // fall back to the default state's own value for this property
        v = valueOfState263(b.defaultState, p.name);
      }
      pos = values.indexOf(String(v));
      if (pos < 0) throw new Error('bad ' + name + '.' + p.name + ' = ' + v);
    }
    index += pos * stride;
  }
  const state = b.minStateId + index;
  if (state > b.maxStateId) throw new Error('state out of range for ' + name);
  return state;
}

// Read one property value out of a concrete state id by re-deriving the
// cartesian index (used for defaults inside stateWith263).
export function valueOfState263(state, propName) {
  const b = blockForState(state);
  if (!b) return undefined;
  let index = state - b.minStateId;
  const schema = b.states || [];
  for (let i = 0; i < schema.length; i++) {
    const p = schema[i];
    let stride = 1;
    for (let j = i + 1; j < schema.length; j++) stride *= schema[j].num_values;
    const pos = Math.floor(index / stride) % p.num_values;
    if (p.name === propName) {
      if (p.type === 'bool') return pos === 0 ? 'true' : 'false';
      return p.values ? p.values[pos] : String(pos);
    }
  }
  return undefined;
}

// Inverse of stateWith263: a native state id back to its block name and
// string-valued properties (the shape vanilla NBT palettes use).
export function describeState263(state) {
  if (!Number.isInteger(state) || state < 0 || state >= stateCount) return null;
  const b = blockForState(state);
  if (!b) return null;
  const props = {};
  let index = state - b.minStateId;
  const schema = b.states || [];
  for (let i = 0; i < schema.length; i++) {
    const p = schema[i];
    let stride = 1;
    for (let j = i + 1; j < schema.length; j++) stride *= schema[j].num_values;
    const pos = Math.floor(index / stride) % p.num_values;
    if (p.type === 'bool') props[p.name] = pos === 0 ? 'true' : 'false';
    else props[p.name] = p.values ? String(p.values[pos]) : String(pos);
  }
  return { name: 'minecraft:' + b.name, props };
}

const api = {
  initBlocks263, getBlock263, getBlock263ByName, blockForState, blockIdForState,
  isAir263, airStateSet263, stateCount263, stateRange263, defaultState263, properties263,
  stateWith263, valueOfState263, describeState263,
};

export default api;
