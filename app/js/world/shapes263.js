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

let shapesData = null;
let blocksByName = new Map();

export function initShapes263(data) {
  const src = data && data.blocks ? data : null;
  if (!src) throw new Error('mc263 shapes: missing table');
  if (Object.keys(src.blocks).length !== 1286) throw new Error('mc263 shapes: expected 1,286 block shape entries');
  if (!src.selection || !Array.isArray(src.selection.states) || src.selection.states.length !== 35723) {
    throw new Error('mc263 shapes: selection table must cover 35,723 states');
  }
  shapesData = src;
  blocksByName = new Map(Object.entries(src.blocks));
  return api;
}

export async function loadShapes263(url = 'data/mc263-shapes.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 shapes fetch failed: ' + res.status);
  return initShapes263(await res.json());
}

export function hasShapes263(name) { return blocksByName.has(name); }

// Collision box array for a block at a local state index (0..stateCount-1).
export function collisionBoxes263(name, localStateIndex = 0) {
  if (!shapesData) throw new Error('shapes263 not initialized');
  const raw = blocksByName.get(name);
  if (raw === undefined) return null;
  const sid = Array.isArray(raw) ? raw[localStateIndex] : raw;
  if (sid === null || sid === undefined) return [];
  return shapesData.shapes[sid] || [];
}

// Selection box array for a global state id. Undefined means no entry (use
// collision/selection fallback); null/[] means nothing selectable.
export function selectionBoxes263(state) {
  if (!shapesData) throw new Error('shapes263 not initialized');
  const idx = shapesData.selection.states[state];
  if (idx === undefined) return undefined;
  if (idx === null) return null;
  return shapesData.selection.boxes[idx] || null;
}

export function modelOffset263(name) {
  return shapesData?.modelOffsets?.blocks?.[name] || null;
}

export function shapeCount263() { return shapesData ? Object.keys(shapesData.shapes).length : 0; }

const api = { initShapes263, loadShapes263, hasShapes263, collisionBoxes263, selectionBoxes263, modelOffset263, shapeCount263 };
export default api;
