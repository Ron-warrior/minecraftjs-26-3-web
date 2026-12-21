// chiseled-bookshelf263.js — per-item chiseled-bookshelf spine textures and models.
//
// The 26.3 chiseled bookshelf blockstate gives the six real slot rectangles
// (2 rows x 3 columns, front face at z=0; the body and the empty/occupied
// slot backing textures stay on the normal block-model path). The block
// entity `Items` list holds the actual books, so the stored item decides both
// the 3D spine model and its spine texture:
//   book, enchanted_book, written_book, writable_book, knowledge_book
//
// Vanilla 26.3 ships only one generic `chiseled_bookshelf_occupied` sprite, so
// the per-item spine sprites are generated in the atlas from the real 26.3
// item palettes (see gen-textures.js). Geometry uses the real slot rectangles
// from `template_chiseled_bookshelf_slot_*`; boxes protrude north from the
// shelf front and the caller rotates them by the state facing.
//
// Run: node tests/test-chiseled-bookshelf263.mjs

import { Node } from '../gfx/scene.js';
import { entityMaterial, entityMesh } from './boxmodel.js';
import { bookshelfOccupiedMask263, isBookshelfBookName263 } from '../world/bookshelfSigns263.js';

const PX = 1 / 16;

// Real 26.3 template_chiseled_bookshelf_slot_* elements (model pixels).
export const BOOKSHELF_SLOTS263 = Object.freeze([
  Object.freeze({ slot: 0, name: 'top_left', from: [10, 8, 0], to: [16, 16, 0], uv: [0, 0, 6, 8] }),
  Object.freeze({ slot: 1, name: 'top_mid', from: [5, 8, 0], to: [10, 16, 0], uv: [6, 0, 11, 8] }),
  Object.freeze({ slot: 2, name: 'top_right', from: [0, 8, 0], to: [5, 16, 0], uv: [11, 0, 16, 8] }),
  Object.freeze({ slot: 3, name: 'bottom_left', from: [10, 0, 0], to: [16, 8, 0], uv: [0, 8, 6, 16] }),
  Object.freeze({ slot: 4, name: 'bottom_mid', from: [5, 0, 0], to: [10, 8, 0], uv: [6, 8, 11, 16] }),
  Object.freeze({ slot: 5, name: 'bottom_right', from: [0, 0, 0], to: [5, 8, 0], uv: [11, 8, 16, 16] }),
]);

// Per-item spine texture/model definitions. The spine texture paths exist as
// generated atlas sprites (gen-textures.js) for the five real
// bookshelf_books items; unknown names fall back to the plain book model.
export const BOOKSHELF_SPINE_VARIANTS263 = Object.freeze({
  book: Object.freeze({
    item: 'book',
    texture: 'block/chiseled_bookshelf_spine_book',
    model: 'chiseled_bookshelf_spine_book',
    depth: 1.0,
    extras: Object.freeze([]),
  }),
  enchanted_book: Object.freeze({
    item: 'enchanted_book',
    texture: 'block/chiseled_bookshelf_spine_enchanted_book',
    model: 'chiseled_bookshelf_spine_enchanted_book',
    depth: 1.5,
    extras: Object.freeze([
      Object.freeze({ part: 'gem', x: 0.5, y: 0.55, w: 0.3, h: 0.2, d: 0.35 }),
    ]),
  }),
  written_book: Object.freeze({
    item: 'written_book',
    texture: 'block/chiseled_bookshelf_spine_written_book',
    model: 'chiseled_bookshelf_spine_written_book',
    depth: 1.25,
    extras: Object.freeze([
      Object.freeze({ part: 'ribbon', x: 0.42, y: 0.02, w: 0.16, h: 0.12, d: 0.25 }),
    ]),
  }),
  writable_book: Object.freeze({
    item: 'writable_book',
    texture: 'block/chiseled_bookshelf_spine_writable_book',
    model: 'chiseled_bookshelf_spine_writable_book',
    depth: 1.35,
    extras: Object.freeze([
      Object.freeze({ part: 'quill', x: 0.72, y: 0.56, w: 0.16, h: 0.34, d: 0.35 }),
    ]),
  }),
  knowledge_book: Object.freeze({
    item: 'knowledge_book',
    texture: 'block/chiseled_bookshelf_spine_knowledge_book',
    model: 'chiseled_bookshelf_spine_knowledge_book',
    depth: 1.45,
    extras: Object.freeze([
      Object.freeze({ part: 'emblem', x: 0.25, y: 0.42, w: 0.5, h: 0.17, d: 0.35 }),
      Object.freeze({ part: 'band', x: 0.5, y: 0.72, w: 0.5, h: 0.06, d: 0.18 }),
    ]),
  }),
});

export const BOOKSHELF_SPINE_VARIANT_NAMES263 = Object.freeze(Object.keys(BOOKSHELF_SPINE_VARIANTS263));

function bareItemName(name) {
  return String(name ?? '').replace(/^minecraft:/, '').trim().toLowerCase();
}

function itemNameFromValue(v, nameFn) {
  if (typeof nameFn === 'function') {
    try { const n = nameFn(v); if (n) return n; } catch { /* fall through */ }
  }
  if (typeof v === 'string') return v;
  if (!v || typeof v !== 'object') return '';
  for (const k of ['name', 'itemName', 'itemName263', 'name263', 'id']) {
    const raw = v[k];
    if (typeof raw === 'string' && raw) return raw;
  }
  return '';
}

// Item name (or bare variant name) -> one of the five real bookshelf book
// spine variants. Unknown/non-book names fall back to `book`.
export function bookshelfSpineVariant263(itemOrVariant) {
  let raw = bareItemName(itemNameFromValue(itemOrVariant, null));
  if (raw.startsWith('chiseled_bookshelf_spine_')) raw = raw.slice('chiseled_bookshelf_spine_'.length);
  return BOOKSHELF_SPINE_VARIANTS263[raw] ? raw : 'book';
}

export function bookshelfSpineTexture263(itemOrVariant) {
  return BOOKSHELF_SPINE_VARIANTS263[bookshelfSpineVariant263(itemOrVariant)].texture;
}

export function bookshelfSpineModelName263(itemOrVariant) {
  return BOOKSHELF_SPINE_VARIANTS263[bookshelfSpineVariant263(itemOrVariant)].model;
}

function slotDescriptor(slot) {
  const i = Number.isInteger(slot) ? ((slot % 6) + 6) % 6 : 0;
  return BOOKSHELF_SLOTS263[i];
}

// Concrete per-slot model in block units (0..1, y 0..1, z negative = out of
// the north face). `boxes` are 3D cuboids; the first is the spine cover and
// the extras are the variant-specific relief (gem, ribbon, quill, emblem).
export function bookshelfSpineModel263(itemOrVariant, slot = 0) {
  const variant = bookshelfSpineVariant263(itemOrVariant);
  const def = BOOKSHELF_SPINE_VARIANTS263[variant];
  const s = slotDescriptor(slot);
  const x0 = s.from[0], x1 = s.to[0], y0 = s.from[1], y1 = s.to[1];
  const w = x1 - x0, h = y1 - y0;
  const boxes = [];
  const addBox = (part, px, py, pz, pw, ph, pd) => {
    const bx0 = (x0 + px) * PX, bx1 = (x0 + px + pw) * PX;
    const by0 = (y0 + py) * PX, by1 = (y0 + py + ph) * PX;
    const bz0 = pz * PX, bz1 = (pz + pd) * PX;
    boxes.push({
      part,
      from: [bx0, by0, bz0],
      to: [bx1, by1, bz1],
      pixels: { x: px, y: py, z: pz, w: pw, h: ph, d: pd },
    });
  };
  // Spine cover: fills the slot with a 0.5 px inset on the left/right and
  // 0.3 px on top/bottom, protruding `depth` pixels toward the viewer.
  addBox('spine', 0.5, 0.3, -def.depth, Math.max(1, w - 1.0), h - 0.6, def.depth);
  for (const e of def.extras) {
    addBox(e.part, w * e.x, h * e.y, -(def.depth + e.d), Math.max(0.25, w * e.w), Math.max(0.25, h * e.h), e.d);
  }
  return {
    variant,
    item: def.item,
    texture: def.texture,
    model: def.model,
    slot: s.slot,
    slotName: s.name,
    slotRect: { from: [x0 * PX, y0 * PX, 0], to: [x1 * PX, y1 * PX, 0], pixels: { from: s.from, to: s.to, uv: s.uv } },
    boxes,
  };
}

// Turn the block entity `Items` list (or an array of stacks/names) into six
// spine variants. Occupied blockstate bits fill empty/unknown slots with the
// plain book model. `opts.mask` is the state occupied mask; `opts.nameFn`
// resolves numeric/stack values when the caller has a name table.
export function bookshelfSpineItems263(input, opts = {}) {
  const mask = (Number(opts.mask) | 0) & 0x3f;
  const nameFn = typeof opts.nameFn === 'function' ? opts.nameFn : null;
  const out = new Array(6).fill(null);
  let list = null;
  if (Array.isArray(input)) list = input;
  else if (input && Array.isArray(input.Items)) list = input.Items;
  else if (input && Array.isArray(input.items)) list = input.items;
  if (list) {
    for (let idx = 0; idx < list.length; idx++) {
      const entry = list[idx];
      if (!entry) continue;
      let slot = idx;
      if (typeof entry === 'object') {
        const rawSlot = entry.Slot ?? entry.slot;
        if (rawSlot !== undefined && rawSlot !== null) {
          const n = Number(typeof rawSlot === 'object' && rawSlot.value !== undefined ? rawSlot.value : rawSlot);
          if (Number.isFinite(n)) slot = Math.trunc(n);
        }
      }
      if (slot < 0 || slot > 5) continue;
      let name = itemNameFromValue(entry, nameFn);
      if (!name && entry && typeof entry === 'object' && typeof entry.id === 'number' && nameFn) name = nameFn(entry);
      if (name && isBookshelfBookName263(name)) out[slot] = bookshelfSpineVariant263(name);
    }
  }
  for (let i = 0; i < 6; i++) {
    if (!out[i] && (mask & (1 << i))) out[i] = 'book';
  }
  return out;
}

// Six-face cuboid in north-facing block space, UVs mapped into the atlas
// rectangle `uvRect` ([u0,v0,u1,v1]). Face order matches the terrain/mesher:
// 0 down, 1 up, 2 north, 3 south, 4 west, 5 east.
const FACE_NORMALS = Object.freeze([
  [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0],
]);
const FACE_NAMES = Object.freeze(['down', 'up', 'north', 'south', 'west', 'east']);
const FACE_SHADE = Object.freeze([0.5, 1, 0.8, 0.8, 0.6, 0.6]);
const FACE_CORNERS = Object.freeze([
  [[0, 0, 1], [0, 0, 0], [1, 0, 0], [1, 0, 1]],
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  [[1, 1, 0], [1, 0, 0], [0, 0, 0], [0, 1, 0]],
  [[0, 1, 1], [0, 0, 1], [1, 0, 1], [1, 1, 1]],
  [[0, 1, 0], [0, 0, 0], [0, 0, 1], [0, 1, 1]],
  [[1, 1, 1], [1, 0, 1], [1, 0, 0], [1, 1, 0]],
]);

function boxQuads(box, uvRect, slot, variant, part) {
  const [x0, y0, z0] = box.from, [x1, y1, z1] = box.to;
  const w = x1 - x0, h = y1 - y0, d = z1 - z0;
  const [u0, v0, u1, v1] = uvRect;
  const du = u1 - u0, dv = v1 - v0;
  const quads = [];
  for (let dir = 0; dir < 6; dir++) {
    const corners = FACE_CORNERS[dir];
    const pos = [];
    const uv = [];
    for (const c of corners) {
      const x = c[0] ? x1 : x0, y = c[1] ? y1 : y0, z = c[2] ? z1 : z0;
      pos.push(x, y, z);
      // Texture space: v=0 is the top of the sprite; north face puts +X on
      // the viewer's left, matching the real slot north quads.
      let lu, lv;
      if (dir === 2 || dir === 3) {
        lu = dir === 2 ? (x1 - x) / w : (x - x0) / w;
        lv = (y1 - y) / h;
      } else if (dir === 4 || dir === 5) {
        lu = (z - z0) / d;
        lv = (y1 - y) / h;
      } else {
        lu = (x - x0) / w;
        lv = (z - z0) / d;
      }
      uv.push(u0 + du * lu, v0 + dv * lv);
    }
    quads.push({
      face: FACE_NAMES[dir],
      dir,
      shade: FACE_SHADE[dir],
      nor: FACE_NORMALS[dir].slice(),
      pos,
      uv,
      slot,
      variant,
      part,
    });
  }
  return quads;
}

// Pure geometry for the occupied slots. When `atlas` is given its UV lookup
// maps each generated spine texture into the atlas; without it UVs stay 0..1.
export function bookshelfSpinesGeometry263({
  items = null, mask = 0, facing = 'north', atlas = null, nameFn = null,
} = {}) {
  const variants = bookshelfSpineItems263(items, { mask, nameFn });
  const groups = new Map();
  const slots = [];
  const allQuads = [];
  for (let i = 0; i < 6; i++) {
    const variant = variants[i];
    if (!variant) continue;
    const model = bookshelfSpineModel263(variant, i);
    let uvRect = [0, 0, 1, 1];
    if (atlas && typeof atlas.uv === 'function') {
      let hit = null;
      try { hit = atlas.uv(model.texture); } catch { hit = null; }
      if (Array.isArray(hit) && hit.length === 4) uvRect = hit;
    }
    let group = groups.get(variant);
    if (!group) {
      group = { variant, texture: model.texture, model: model.model, quads: [] };
      groups.set(variant, group);
    }
    for (const box of model.boxes) {
      const qs = boxQuads(box, uvRect, i, variant, box.part);
      for (const q of qs) { group.quads.push(q); allQuads.push(q); }
    }
    slots.push({
      slot: i,
      variant,
      texture: model.texture,
      model: model.model,
      boxes: model.boxes.length,
      depth: model.boxes[0].pixels.d,
    });
  }
  return {
    facing: ['north', 'south', 'east', 'west'].includes(facing) ? facing : 'north',
    variants,
    slots,
    groups: [...groups.values()],
    quads: allQuads,
  };
}

const SIGN_FACING_Y_ROT = Object.freeze({ north: 0, south: Math.PI, east: -Math.PI / 2, west: Math.PI / 2 });

// Build a scene Node for the stored books. Geometry is built north-facing and
// wrapped in a block-centre pivot rotated by the state facing. Each variant
// gets its own atlas-textured entity mesh/material, so different items use
// different textures/models instead of one coloured quad palette.
export function bookshelfSpinesNode263(opts = {}) {
  const geometry = bookshelfSpinesGeometry263(opts);
  if (!geometry.quads.length) return null;
  const face = geometry.facing;
  const holder = new Node();
  holder.position.set(0.5, 0.5, 0.5);
  const inner = new Node();
  inner.position.set(-0.5, -0.5, -0.5);
  inner.rotation.y = SIGN_FACING_Y_ROT[face] || 0;
  const meshes = [], materials = [], textures = [], models = [];
  const atlasTexture = typeof opts.atlasTexture === 'function' || opts.atlasTexture
    ? opts.atlasTexture : (() => null);
  for (const group of geometry.groups) {
    const pos = [], uv = [], nor = [], col = [];
    for (const q of group.quads) {
      for (let i = 0; i < 4; i++) {
        pos.push(q.pos[i * 3], q.pos[i * 3 + 1], q.pos[i * 3 + 2]);
        uv.push(q.uv[i * 2], q.uv[i * 2 + 1]);
        nor.push(q.nor[0], q.nor[1], q.nor[2]);
        col.push(q.shade, q.shade, q.shade);
      }
    }
    const mesh = entityMesh(pos, uv, nor, col, { quads: true });
    const mat = entityMaterial(atlasTexture, { alphaTest: 0.1, noLighting: true });
    inner.addDrawable(mesh, mat);
    meshes.push(mesh);
    materials.push(mat);
    textures.push(group.texture);
    models.push(group.model);
  }
  holder.add(inner);
  return {
    node: holder, inner, meshes, materials, textures, models,
    geometry, variants: geometry.variants, slots: geometry.slots, groups: geometry.groups,
  };
}

export default {
  BOOKSHELF_SLOTS263, BOOKSHELF_SPINE_VARIANTS263, BOOKSHELF_SPINE_VARIANT_NAMES263,
  bookshelfSpineVariant263, bookshelfSpineTexture263, bookshelfSpineModelName263,
  bookshelfSpineModel263, bookshelfSpineItems263,
  bookshelfSpinesGeometry263, bookshelfSpinesNode263,
};
