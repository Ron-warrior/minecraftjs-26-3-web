// blockstates263.js — native 26.3 global state -> blockstate variant.
//
// 26.3 states carry every serialized property (fence connections, stair shape,
// wall sides, redstone wire sides, …), so unlike the 1.8 path this resolver
// needs no neighbourhood lookup: decode the global state, then match the
// blockstate's variant key or multipart `when` against those properties.
//
// The runtime blockstates map is A's loaded `assets.blockstates` (26.3 files
// from the jar). Returns null for a block with no model/blockstate.
//
// Result shape mirrors world/blockstates.js:
//   { file, props, variant }            variants
//   { file, props, variant: null, multipart: true }
// `file` is the blockstate key, not the model path; ModelStore.bakeVariant /
// bakeMultipartMerged consume it exactly like the 1.8 resolver's result.

import { decode } from '../protocol/mc-states.js';

function blockstate263(blockstates, name) {
  if (!blockstates) return null;
  if (typeof blockstates.get === 'function') return blockstates.get(name) || null;
  return blockstates[name] || blockstates['minecraft:' + name] || null;
}

// One variant key (`facing=north,half=bottom` or "") against a decoded combo.
export function matchVariantKey263(combo, key) {
  if (!key) return true;
  for (const part of key.split(',')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const prop = part.slice(0, eq);
    const value = part.slice(eq + 1);
    if (combo[prop] === undefined || String(combo[prop]) !== value) return false;
  }
  return true;
}

// Multipart `when`: implicit AND, OR/AND groups, `a|b` alternatives. Native
// properties are already strings ("true"/"false", numbers as strings).
export function matchWhen263(when, props) {
  if (!when) return true;
  if (Array.isArray(when)) return when.every((w) => matchWhen263(w, props));
  if (when.OR) return when.OR.some((w) => matchWhen263(w, props));
  if (when.AND) return when.AND.every((w) => matchWhen263(w, props));
  for (const [key, value] of Object.entries(when)) {
    const actual = props[key] === undefined ? undefined : String(props[key]);
    if (actual === undefined) return false;
    const alts = String(value).split('|');
    if (!alts.some((alt) => alt === actual || (actual === 'true' && alt === '1') || (actual === 'false' && alt === '0'))) {
      return false;
    }
  }
  return true;
}

export function matchingParts263(bs, props) {
  if (!bs || !Array.isArray(bs.multipart)) return [];
  return bs.multipart.filter((part) => matchWhen263(part.when, props));
}

// Decode a global state and resolve it. `data` is mc263-states.json.
export function resolveState263(data, blockstates, state) {
  const { block, combo } = decode(data, state);
  const bs = blockstate263(blockstates, block);
  if (!bs) return null;

  if (bs.variants) {
    let bestKey = null;
    let bestScore = -1;
    for (const key of Object.keys(bs.variants)) {
      if (!matchVariantKey263(combo, key)) continue;
      const score = key ? key.split(',').filter(Boolean).length : 0;
      if (score > bestScore) { bestKey = key; bestScore = score; }
    }
    if (bestKey === null) return null;
    return { file: block, props: combo, variant: bestKey };
  }

  if (Array.isArray(bs.multipart)) {
    // Mesher uses ModelStore.bakeMultipartMerged, which rechecks `when`.
    return { file: block, props: combo, variant: null, multipart: true };
  }
  return null;
}

export function hasBlockstate263(blockstates, name) {
  return !!blockstate263(blockstates, name);
}

const api = {
  matchVariantKey263, matchWhen263, matchingParts263, resolveState263, hasBlockstate263,
};
export default api;
