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

import { decode, encode } from '../protocol/mc-states.js';

const WALL_SIDES = ['north', 'east', 'south', 'west'];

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

// Plain multipart match: every part whose `when` matches `props` (no fallback).
export function plainMatchingParts263(bs, props) {
  if (!bs || !Array.isArray(bs.multipart)) return [];
  return bs.multipart.filter((part) => matchWhen263(part.when, props));
}

// True for the degenerate wall state up=false with all four sides none.
// Vanilla WallBlock.shouldHavePost keeps up=true whenever all sides are NONE,
// so real worlds never keep this state; the 26.3 wall blockstates have no
// part that matches it.
export function isWallPostFallbackProps(props) {
  if (!props || String(props.up) !== 'false') return false;
  return WALL_SIDES.every((k) => props[k] === undefined || props[k] === 'none' || props[k] === 'false');
}

function isWallPostModel(model) {
  return /(^|\/)[a-z0-9_]+_wall_post$/.test(String(model || '').replace(/^minecraft:/, ''));
}

// Fallback for the 64 wall states with up=false and all sides none: use the
// same blockstate's own real post part (when up=true, model <wall>_wall_post).
// This uses only real 26.3 data from the blockstate JSON, never a made-up model.
export function wallPostFallbackParts263(bs, props) {
  if (!bs || !Array.isArray(bs.multipart) || !isWallPostFallbackProps(props)) return [];
  const postProps = { ...props, up: 'true' };
  const parts = bs.multipart.filter((part) => matchWhen263(part.when, postProps));
  return parts.filter((part) => {
    const apps = Array.isArray(part.apply) ? part.apply : [part.apply];
    return apps.length > 0 && apps.every((a) => a && isWallPostModel(a.model));
  });
}

// All multipart parts for a state. When no part matches (only the degenerate
// wall states), fall back to the block's own real post part.
export function matchingParts263(bs, props) {
  const parts = plainMatchingParts263(bs, props);
  if (parts.length) return parts;
  return wallPostFallbackParts263(bs, props);
}

// Canonical state for a degenerate wall state: same block and properties with
// up=true (e.g. cobblestone_wall 11732 -> 11726). Other states return unchanged.
// `statesData` is mc263-states.json.
export function wallPostState263(statesData, state) {
  if (!statesData) return state;
  let dec;
  try { dec = decode(statesData, state); } catch { return state; }
  const { block, combo } = dec;
  if (!String(block).endsWith('_wall') || !isWallPostFallbackProps(combo)) return state;
  try { return encode(statesData, block, { ...combo, up: 'true' }); } catch { return state; }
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
  matchVariantKey263, matchWhen263, plainMatchingParts263, matchingParts263,
  wallPostFallbackParts263, wallPostState263, isWallPostFallbackProps, resolveState263, hasBlockstate263,
};
export default api;
