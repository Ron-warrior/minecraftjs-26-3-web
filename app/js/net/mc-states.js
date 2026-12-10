// 26.3 global state table (1:1 vanilla parity, verified).
// Provenance (see tests/CURRENT_TASK.md P1): block ORDER from 26.3-client.jar
// Blocks.<clinit> execution order (878 directs + 18 ColorCollection x16 in DyeColor
// order + 15 WeatheringCopperCollection x8 unwaxed-then-waxed); schemas for old
// blocks from minecraft-data 26.1 (canonical value orders, bool [true,false]);
// new blocks reuse same-kind analog schemas (potent_sulfur_state DRY..CONTINUOUS
// and sulfur_spike=SpeleothemBlock from jar bytecode). Verified: 35,723 states,
// all 29,873 UP-mapped 26.1.2 states identical, 28 gap ranges all new content.
// Data: ../data/mc263-states.json {version, protocol, states, blocks, families}.
// blocks[i] = [name, familyIdx, defaultLocalIdx, startId, count].
let cache = null;
const byNameCache = new WeakMap();

export function initStates(data) {
  cache = { data, byName: indexByName(data) };
  return cache;
}

export async function loadStates() {
  if (cache) return cache;
  const res = await fetch('data/mc263-states.json');
  if (!res.ok) throw new Error('mc-states fetch failed: ' + res.status);
  return initStates(await res.json());
}

function indexByName(data) {
  let byName = byNameCache.get(data);
  if (!byName) {
    byName = new Map();
    for (const b of data.blocks) byName.set(b[0], b);
    byNameCache.set(data, byName);
  }
  return byName;
}

function blockEntry(data, name) {
  const b = indexByName(data).get(name);
  if (!b) throw new Error('unknown 26.3 block: ' + name);
  return b;
}

// global id -> { block, combo } ; combo values are strings ("true"/"false" for bool)
export function decode(data, id) {
  // binary search block by startId
  const bs = data.blocks;
  let lo = 0, hi = bs.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (bs[mid][3] <= id) lo = mid; else hi = mid - 1;
  }
  const [name, fam, , start] = bs[lo];
  const props = data.families[fam];
  let x = id - start;
  const combo = {};
  for (let k = props.length - 1; k >= 0; k--) {
    const vals = props[k][1];
    combo[props[k][0]] = vals[x % vals.length];
    x = Math.floor(x / vals.length);
  }
  return { block: name, combo };
}

// { block, combo } -> global id. The inverse of decode(); every one of the
// 35,723 states must round-trip exactly (tests/test-states263.mjs).
export function encode(data, name, combo = {}) {
  const b = blockEntry(data, name);
  const props = data.families[b[1]];
  let x = 0, mul = 1;
  for (let k = props.length - 1; k >= 0; k--) {
    const [prop, vals] = props[k];
    const value = combo[prop] === undefined ? vals[0] : String(combo[prop]);
    const i = vals.indexOf(value);
    if (i < 0) throw new Error('bad value for ' + name + '.' + prop + ': ' + value);
    x += i * mul;
    mul *= vals.length;
  }
  if (x >= b[4]) throw new Error('state outside block range for ' + name);
  return b[3] + x;
}

export function blockRange(data, name) {
  const b = indexByName(data).get(name);
  if (!b) return null;
  return { start: b[3], count: b[4], def: b[3] + b[2] };
}

// Default property combo for a block, from the table's defaultLocalIdx.
export function defaultCombo(data, name) {
  const b = blockEntry(data, name);
  return decode(data, b[3] + b[2]).combo;
}

export function defaultState(data, name) {
  const b = blockEntry(data, name);
  return b[3] + b[2];
}

export function isAirState(data, id) {
  const { block } = decode(data, id);
  return block === 'air' || block === 'cave_air' || block === 'void_air';
}

// All global ids whose block name is `name`, in state order.
export function statesForBlock(data, name) {
  const r = blockRange(data, name);
  if (!r) return [];
  const out = new Array(r.count);
  for (let i = 0; i < r.count; i++) out[i] = r.start + i;
  return out;
}
