// shapes263.js — native 26.3 block collision/selection shapes.
//
// `blocks[name]` is either one shape id or an array indexed by the block's
// local state index (state - minStateId). `shapes[id]` is an array of boxes
// [x0,y0,z0,x1,y1,z1]. `selection.states[globalStateId]` indexes
// `selection.boxes`; 0/null means no selectable volume.
//
// This is the shape layer the native physics/renderer will consume. It is
// intentionally separate from blocks263 (ids/properties) and from the 1.8
// bounds resolver in blocks.js.

import { wallPostState263 } from './blockstates263.js';

let shapesData = null;
let blocksByName = new Map();
// mc263-states.json (optional) enables the wall post shape fallback.
let statesData = null;
let blockStartByName = new Map();

// The state table is optional on init; call initShapesStates263 or pass it as
// the second argument. Without it the jar-derived tables are returned as-is.
export function initShapesStates263(states) {
  statesData = states || null;
  blockStartByName = new Map();
  if (statesData && Array.isArray(statesData.blocks)) {
    for (const b of statesData.blocks) blockStartByName.set(b[0], b[3]);
  }
  return api;
}

export function initShapes263(data, states = null) {
  const src = data && data.blocks ? data : null;
  if (!src) throw new Error('mc263 shapes: missing table');
  if (Object.keys(src.blocks).length !== 1286) throw new Error('mc263 shapes: expected 1,286 block shape entries');
  if (!src.selection || !Array.isArray(src.selection.states) || src.selection.states.length !== 35723) {
    throw new Error('mc263 shapes: selection table must cover 35,723 states');
  }
  shapesData = src;
  blocksByName = new Map(Object.entries(src.blocks));
  if (states) initShapesStates263(states);
  return api;
}

export async function loadShapes263(url = 'data/mc263-shapes.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 shapes fetch failed: ' + res.status);
  return initShapes263(await res.json());
}

export function hasShapes263(name) { return blocksByName.has(name); }

// Collision box array for a block at a local state index (0..stateCount-1).
// The 64 wall states with up=false and all sides none fall back to the real
// post collision shape of the same wall's canonical up=true state (see
// blockstates263.js wallPostState263; vanilla WallBlock.shouldHavePost keeps
// up=true when all sides are none, and the jar shapes for those states are
// empty).
export function collisionBoxes263(name, localStateIndex = 0) {
  if (!shapesData) throw new Error('shapes263 not initialized');
  const raw = blocksByName.get(name);
  if (raw === undefined) return null;
  let local = localStateIndex;
  const start = blockStartByName.get(name);
  if (start !== undefined) {
    const post = wallPostState263(statesData, start + localStateIndex);
    if (post !== start + localStateIndex) local = post - start;
  }
  const sid = Array.isArray(raw) ? raw[local] : raw;
  if (sid === null || sid === undefined) return [];
  return shapesData.shapes[sid] || [];
}

// Selection box array for a global state id. Undefined means no entry (use
// collision/selection fallback); null/[] means nothing selectable. Uses the
// same real wall post state fallback as collisionBoxes263.
export function selectionBoxes263(state) {
  if (!shapesData) throw new Error('shapes263 not initialized');
  const st = wallPostState263(statesData, state);
  const idx = shapesData.selection.states[st];
  if (idx === undefined) return undefined;
  if (idx === null) return null;
  return shapesData.selection.boxes[idx] || null;
}

export function modelOffset263(name) {
  return shapesData?.modelOffsets?.blocks?.[name] || null;
}

export function shapeCount263() { return shapesData ? Object.keys(shapesData.shapes).length : 0; }

const api = { initShapes263, initShapesStates263, loadShapes263, hasShapes263, collisionBoxes263, selectionBoxes263, modelOffset263, shapeCount263, wallPostState263: (state) => wallPostState263(statesData, state) };
export default api;
