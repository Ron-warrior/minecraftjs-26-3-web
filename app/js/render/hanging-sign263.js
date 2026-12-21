// hanging-sign263.js — real 26.3 hanging-sign block models (board + chains).
//
// The 26.3 pack ships the hanging signs as blockstate models:
//   ceiling:  <wood>_hanging_sign_rot_0..3 / <wood>_hanging_sign_attached_rot_0..3
//   wall:     <wood>_wall_hanging_sign
// with 13 wood types. The models carry the real board and chain elements
// (template_hanging_sign_rot_*, template_attached_hanging_sign_rot_* and
// template_wall_hanging_sign). This module bakes those models through the
// normal ModelStore and turns the atlas-textured quads into an entity mesh with
// the terrain per-face shade baked into the vertex colours.
//
// Sign text is drawn by the tile renderer at the 26.3 HangingSignRenderer
// transform (0.5, 0.9375, 0.5) with 0.0140625 scale; x/y/z offsets live in
// bookshelfSigns263.js HANGING_SIGN263.

import { entityMesh } from './boxmodel.js';

const SHADE = [0.5, 1, 0.8, 0.8, 0.6, 0.6];
const NORMALS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

function bareName(name) {
  return String(name || '').replace(/^minecraft:/, '').toLowerCase();
}

// True when the native 26.3 chunk mesher will emit this hanging sign's block
// model (board + chains) into the section mesh. This mirrors the native
// decision in world/slice.js buildSlice: the centre chunk must be native 26.3
// and every loaded 3x3 neighbour must also carry native 26.3 sections. In that
// case the tile renderer must draw only the sign text, or the geometry would
// be drawn twice and z-fight. Legacy or mixed slices fall back to the legacy
// mesher, which does not emit the 26.3 block model, so the tile renderer draws
// the real hanging-sign model as the fallback.
export function nativeMesherDrawsHangingSign263(world, x, y, z) {
  if (!world || typeof world.getChunk !== 'function') return false;
  let chunk = null;
  try { chunk = world.getChunk(Math.floor(x / 16), Math.floor(z / 16)); } catch { return false; }
  if (!chunk) return false;
  const nativeSectionsOf = (c) => !!(c && (Array.isArray(c.sections263) || Array.isArray(c.secs263)));
  // buildSlice's 3x3 every() includes the centre chunk, so a centre without a
  // native section array always takes the legacy slice path even if it says
  // stateFormat 'mc263'.
  if (!nativeSectionsOf(chunk)) return false;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  try {
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const n = world.getChunk(cx + dx, cz + dz);
      if (n && !nativeSectionsOf(n)) return false;
    }
  } catch { return false; }
  return true;
}

export function hangingSignVariant263(modelStore, name, props = {}) {
  if (!modelStore || typeof modelStore.bakeVariant !== 'function') return null;
  const file = bareName(name);
  if (!file) return null;
  let entry = null;
  try {
    if (typeof modelStore.findVariant === 'function' && typeof modelStore.aliasState === 'function') {
      const a = modelStore.aliasState(file, props || {}, null);
      entry = modelStore.findVariant(a.file, a.props, a.variant);
      if (Array.isArray(entry)) entry = entry[0];
    }
  } catch { entry = null; }
  let bm = null;
  try { bm = modelStore.bakeVariant(file, props || {}, null, 0); } catch { bm = null; }
  if (!bm || !bm.quads || !bm.quads.length) return null;
  return {
    bm,
    model: entry && entry.model ? bareName(entry.model) : null,
    y: entry && Number.isFinite(Number(entry.y)) ? Number(entry.y) : 0,
    file,
    props: { ...(props || {}) },
  };
}

// Bake one hanging-sign blockstate into a world-space entity mesh (block
// local 0..1 positions, atlas UVs, real per-face shade). Returns null when the
// asset store has no model for the block (unit tests without assets).
export function hangingSignMesh263(modelStore, name, props = {}) {
  const v = hangingSignVariant263(modelStore, name, props);
  if (!v) return null;
  const pos = [], uv = [], nor = [], col = [];
  for (const q of v.bm.quads) {
    const sh = q.shade === false ? 1 : (SHADE[q.dir] ?? 1);
    const n = NORMALS[q.dir] || [0, 0, 1];
    for (let i = 0; i < 4; i++) {
      pos.push(q.pos[i * 3], q.pos[i * 3 + 1], q.pos[i * 3 + 2]);
      uv.push(q.uv[i * 2], q.uv[i * 2 + 1]);
      nor.push(n[0], n[1], n[2]);
      col.push(sh, sh, sh);
    }
  }
  const mesh = entityMesh(pos, uv, nor, col, { quads: true });
  return {
    mesh,
    model: v.model,
    y: v.y,
    file: v.file,
    props: v.props,
    quads: v.bm.quads.length,
    texture: (v.bm.quads[0] && v.bm.quads[0].tex) || v.bm.particle || null,
  };
}

// Exact 26.3 HangingSignRenderer text matrix parameters. Returned in scene
// graph terms: root at pivot, -angle Y rotation; each side node carries the
// drop and TEXT_OFFSET, the back node rotates 180 degrees around Y; scale is
// (s, -s, s) because font glyphs are y-down.
export function hangingSignTextNodeParams263(angleDeg, isBack, limits = {}) {
  const pivot = limits.textPivot || [0.5, 0.9375, 0.5];
  const drop = limits.textDrop ?? -0.3125;
  const offset = limits.textOffset || [0, -0.32, 0.073];
  const scale = limits.textScale ?? 0.0140625;
  const back = !!isBack;
  return {
    root: {
      position: [pivot[0], pivot[1], pivot[2]],
      rotationY: -(Number.isFinite(Number(angleDeg)) ? Number(angleDeg) : 0) * Math.PI / 180,
    },
    side: {
      position: [offset[0], drop + offset[1], back ? -offset[2] : offset[2]],
      rotationY: back ? Math.PI : 0,
      scale: [scale, -scale, scale],
    },
  };
}
