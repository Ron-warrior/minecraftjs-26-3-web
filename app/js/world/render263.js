// render263.js — native 26.3 per-state render properties.
//
// 26.3 keeps the render-relevant blockstate data on the state itself: paint
// occlusion, light damping/emission, collision/view flags and the render shape
// (INVISIBLE for air and fluids, MODEL for everything baked). The jar-derived
// report in `data/mc263-render.json` has one row per state (deduplicated to
// 5,831 value sets) plus the occlusion boxes.
//
// The mesher consumes the precomputed face mask: a 16^3 section face can be
// culled only when the neighbour's occlusion shape covers the whole touching
// plane (a full cube, a slab's bottom, …), which is stricter and more accurate
// than the 1.8 `opaque` flag. `renderType` is 26.3's RenderShape ordinal
// (0 = INVISIBLE, 2 = MODEL).
//
// Call initRender263(data) once (browser: fetch the JSON; tests: read it).

import { getBlock263ByName, blockForState } from './blocks263.js';

const STATE_COUNT = 35723;

let values = null;
let states = null;
let occlusions = null;
// Expanded per-state columns (indexed by global state id).
let occludes = null;
let lightOpacity = null;
let emission = null;
let shade = null;
let renderShape = null;
let solid = null;
let suffocates = null;
let viewBlocking = null;
let collisionFull = null;
let faceMask = null;

// Blocks whose own faces between identical states are skipped (vanilla
// AbstractGlassBlock / HalfTransparentBlock skipRendering). Leaves deliberately
// stay out: fancy leaves render internal faces.
const SAME_STATE_CULL = new Set([
  'glass', 'tinted_glass', 'ice', 'frosted_ice', 'slime_block', 'honey_block',
  'white_stained_glass', 'orange_stained_glass', 'magenta_stained_glass', 'light_blue_stained_glass',
  'yellow_stained_glass', 'lime_stained_glass', 'pink_stained_glass', 'gray_stained_glass',
  'light_gray_stained_glass', 'cyan_stained_glass', 'purple_stained_glass', 'blue_stained_glass',
  'brown_stained_glass', 'green_stained_glass', 'red_stained_glass', 'black_stained_glass',
]);
let sameStateCullIds = null;

const EPS = 1e-4;

// Does one box cover the whole face plane at the block boundary?
function boxCoversFace(b, dir) {
  const [x0, y0, z0, x1, y1, z1] = b;
  const cx0 = x0 <= EPS, cx1 = x1 >= 1 - EPS;
  const cy0 = y0 <= EPS, cy1 = y1 >= 1 - EPS;
  const cz0 = z0 <= EPS, cz1 = z1 >= 1 - EPS;
  switch (dir) {
    case 0: return cy0 && cx0 && cx1 && cz0 && cz1; // down
    case 1: return cy1 && cx0 && cx1 && cz0 && cz1; // up
    case 2: return cz0 && cx0 && cx1 && cy0 && cy1; // north (-Z)
    case 3: return cz1 && cx0 && cx1 && cy0 && cy1; // south (+Z)
    case 4: return cx0 && cz0 && cz1 && cy0 && cy1; // west (-X)
    case 5: return cx1 && cz0 && cz1 && cy0 && cy1; // east (+X)
  }
  return false;
}

export function initRender263(data) {
  if (!data || !Array.isArray(data.values) || !Array.isArray(data.states) || !Array.isArray(data.occlusions)) {
    throw new Error('mc263 render: missing table');
  }
  if (data.states.length !== STATE_COUNT) {
    throw new Error('mc263 render: expected ' + STATE_COUNT + ' states, got ' + data.states.length);
  }
  values = data.values;
  states = data.states;
  occlusions = data.occlusions;

  const n = STATE_COUNT;
  occludes = new Uint8Array(n);
  lightOpacity = new Uint8Array(n);
  emission = new Uint8Array(n);
  shade = new Float32Array(n);
  renderShape = new Uint8Array(n);
  solid = new Uint8Array(n);
  suffocates = new Uint8Array(n);
  viewBlocking = new Uint8Array(n);
  collisionFull = new Uint8Array(n);
  faceMask = new Uint8Array(n);

  // Occlusion shape id -> face mask (computed once per shape).
  const shapeMask = new Uint8Array(occlusions.length);
  for (let s = 0; s < occlusions.length; s++) {
    let m = 0;
    for (const box of occlusions[s]) {
      if (!Array.isArray(box) || box.length !== 6) throw new Error('mc263 render: bad occlusion box in shape ' + s);
      for (let d = 0; d < 6; d++) if (boxCoversFace(box, d)) m |= 1 << d;
    }
    shapeMask[s] = m;
  }

  for (let s = 0; s < n; s++) {
    const v = values[states[s]];
    if (!v || v.length !== 10) throw new Error('mc263 render: bad value row for state ' + s);
    const [occ, light, emit, sh, shape, sol, suff, view, coll, occId] = v;
    occludes[s] = occ;
    lightOpacity[s] = light;
    emission[s] = emit;
    shade[s] = sh;
    renderShape[s] = shape;
    solid[s] = sol;
    suffocates[s] = suff;
    viewBlocking[s] = view;
    collisionFull[s] = coll;
    if (occId >= occlusions.length) throw new Error('mc263 render: occlusion id out of range for state ' + s);
    faceMask[s] = occ ? shapeMask[occId] : 0;
  }

  sameStateCullIds = new Uint8Array(1286);
  for (const name of SAME_STATE_CULL) {
    const b = getBlock263ByName(name);
    if (!b) throw new Error('mc263 render: missing same-state block ' + name);
    sameStateCullIds[b.id] = 1;
  }
  return api;
}

export async function loadRender263(url = 'data/mc263-render.json') {
  const res = await fetch(url);
  if (!res.ok) throw new Error('mc263 render fetch failed: ' + res.status);
  return initRender263(await res.json());
}

function requireInit() { if (!states) throw new Error('render263 not initialized'); }

export function renderStateCount263() { return states ? states.length : 0; }
export function renderValueCount263() { return values ? values.length : 0; }
export function occlusionShapeCount263() { return occlusions ? occlusions.length : 0; }

export function occlusionBoxes263(state) {
  requireInit();
  const v = values[states[state]];
  return occlusions[v[9]] || [];
}

export function occludes263(state) { requireInit(); return occludes[state] === 1; }
export function lightOpacity263(state) { requireInit(); return lightOpacity[state]; }
export function emission263(state) { requireInit(); return emission[state]; }
export function shade263(state) { requireInit(); return shade[state]; }
export function renderShape263(state) { requireInit(); return renderShape[state]; }
export function isInvisible263(state) { requireInit(); return renderShape[state] === 0; }
export function solidRender263(state) { requireInit(); return solid[state] === 1; }
export function suffocates263(state) { requireInit(); return suffocates[state] === 1; }
export function viewBlocking263(state) { requireInit(); return viewBlocking[state] === 1; }
export function collisionFull263(state) { requireInit(); return collisionFull[state] === 1; }
export function faceMask263(state) { requireInit(); return faceMask[state]; }
// Direct table for hot loops that visit every state of a section.
export function faceMaskTable263() { requireInit(); return faceMask; }
// Same-state culling flag for a global state id (glass, stained glass, ice...).
export function sameStateCull263(state) { requireInit(); const b = blockForState(state); return !!(b && sameStateCullIds[b.id]); }

// Is the full touching plane covered for `dir` (so a neighbour face can be culled)?
export function coversFace263(state, dir) { requireInit(); return (faceMask[state] & (1 << dir)) !== 0; }
export function isFullCube263(state) { requireInit(); return faceMask[state] === 63; }

// Should `state` emit its face toward `dir` next to `neighbor`?
export function shouldRenderFace263(state, neighbor, dir) {
  requireInit();
  if (neighbor === undefined || neighbor === null) return true;
  if (faceMask[neighbor] & (1 << (dir ^ 1))) return false;
  if (neighbor === state) {
    const b = blockForState(state);
    if (b && sameStateCullIds[b.id]) return false;
  }
  return true;
}

const api = {
  initRender263, loadRender263, renderStateCount263, renderValueCount263, occlusionShapeCount263,
  occlusionBoxes263, occludes263, lightOpacity263, emission263, shade263, renderShape263,
  isInvisible263, solidRender263, suffocates263, viewBlocking263, collisionFull263,
  faceMask263, coversFace263, isFullCube263, shouldRenderFace263,
};
export default api;
