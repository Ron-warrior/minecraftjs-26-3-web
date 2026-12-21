// frames-paintings263.js — real 26.3 paintings and item frames.
//
// Paintings: all 51 real 26.3 painting variants from
// painting-variants263-data.js (textures + lang). Placement follows the
// 26.3 Painting.create rule: only the 47 #minecraft:painting_variant/placeable
// variants, the fixed hang cell with the vanilla layout offset (even sizes
// centred by 0.5, counter-clockwise footprint), solid wall behind every cell,
// keep only the largest fitting area and pick uniformly among those.
// Frames: item_frame (entity 74) and glow_item_frame (entity 61), 0.75 x 0.75
// x 0.0625 hitboxes (1.0 x 1.0 x 0.0625 with a filled map), placement, item
// insert, 8-step rotation (a non-empty frame always rotates),
// contents-then-frame breaking and map-in-frame detection for real 26.3
// filled_map stacks.
//
// Every function takes the live server as its first argument. Buffy wires
// them into server.js; nothing here edits the server.
import { PAINTING_VARIANTS263, PAINTING_VARIANT_COUNT263 } from './painting-variants263-data.js';
import { variantId263 } from '../../world/entityVariants263.js';
import { getEntity263ByName } from '../../world/entities263.js';
import { itemName263 } from '../../world/ids263.js';
import { baseEntityValues263, metaSnapshot263, spawnMeta263, hangingDirection263 } from './other-meta263.js';
import { playSound263 } from './sounds263.js';

export { PAINTING_VARIANTS263, PAINTING_VARIANT_COUNT263 };

export const PAINTING_ITEM263_ID = 1099;
export const FRAME_ITEM263_IDS = Object.freeze({ item_frame: 1375, glow_item_frame: 1376 });
export const FILLED_MAP_ITEM263_ID = 1238;

// Real 26.3 entity registry values (fallbacks used before the registry boots).
const PAINTING_ENTITY_FALLBACK = Object.freeze({ id: 94, name: 'painting', width: 0.5, height: 0.5 });
const FRAME_ENTITY_FALLBACK = Object.freeze({
  item_frame: { id: 74, name: 'item_frame', width: 0.5, height: 0.5 },
  glow_item_frame: { id: 61, name: 'glow_item_frame', width: 0.5, height: 0.5 },
});

function bare(name) { return String(name == null ? '' : name).replace(/^minecraft:/, ''); }

function entityInfo263(name, fallback) {
  try {
    const e = getEntity263ByName(name);
    if (e) return { id: e.id, name: e.name, width: e.width, height: e.height };
  } catch { }
  return { id: fallback.id, name: fallback.name, width: fallback.width, height: fallback.height };
}

/** Real 26.3 painting entity entry from the 161-entry entity registry. */
export function paintingEntity263() { return entityInfo263('painting', PAINTING_ENTITY_FALLBACK); }

// ---- painting variants ------------------------------------------------------

const VARIANTS = Array.isArray(PAINTING_VARIANTS263) ? PAINTING_VARIANTS263 : [];
const BY_ID = new Map(VARIANTS.map((v) => [v.id, v]));
const BY_NAME = new Map(VARIANTS.map((v) => [v.name, v]));
const BY_TITLE = new Map(VARIANTS.map((v) => [String(v.title).toLowerCase(), v]));

// 1.8 EnumArt title -> 26.3 painting variant id.
export const LEGACY_PAINTING_TITLE263 = Object.freeze({
  Kebab: 'kebab', Aztec: 'aztec', Alban: 'alban', Aztec2: 'aztec2', Bomb: 'bomb',
  Plant: 'plant', Wasteland: 'wasteland', Pool: 'pool', Courbet: 'courbet',
  Sea: 'sea', Sunset: 'sunset', Creebet: 'creebet', Wanderer: 'wanderer',
  Graham: 'graham', Match: 'match', Bust: 'bust', Stage: 'stage', Void: 'void',
  SkullAndRoses: 'skull_and_roses', Wither: 'wither', Fighters: 'fighters',
  Skeleton: 'skeleton', DonkeyKong: 'donkey_kong', Pointer: 'pointer',
  Pigscene: 'pigscene', BurningSkull: 'burning_skull',
});
const LEGACY_ID_TO_TITLE = new Map(Object.entries(LEGACY_PAINTING_TITLE263).map(([t, id]) => [id, t]));

/** Resolve a 26.3 painting variant by id, namespaced id, title or legacy title. */
export function paintingVariant263(idOrTitle) {
  if (!idOrTitle) return null;
  if (typeof idOrTitle === 'object') return idOrTitle;
  const raw = String(idOrTitle);
  const id = bare(raw);
  if (BY_ID.has(id)) return BY_ID.get(id);
  if (BY_NAME.has('minecraft:' + id)) return BY_NAME.get('minecraft:' + id);
  if (Object.prototype.hasOwnProperty.call(LEGACY_PAINTING_TITLE263, raw)) {
    return BY_ID.get(LEGACY_PAINTING_TITLE263[raw]) || null;
  }
  const lower = raw.toLowerCase();
  if (BY_TITLE.has(lower)) return BY_TITLE.get(lower);
  if (BY_ID.has(lower)) return BY_ID.get(lower);
  return null;
}

// 26.3 #minecraft:painting_variant/placeable has 47 entries; the four
// elemental variants (earth, fire, water, wind) are not in the tag.
const PAINTING_NOT_PLACEABLE263 = new Set(['earth', 'fire', 'water', 'wind']);
export const PAINTING_PLACEABLE_IDS263 = Object.freeze(VARIANTS.filter((v) => !PAINTING_NOT_PLACEABLE263.has(v.id)).map((v) => v.id));
export const PAINTING_PLACEABLE_COUNT263 = PAINTING_PLACEABLE_IDS263.length;

/** True when a variant is in the 26.3 placeable painting tag. */
export function isPaintingPlaceable263(variant) {
  const v = paintingVariant263(variant);
  return !!v && !PAINTING_NOT_PLACEABLE263.has(v.id);
}

/** All 51 real 26.3 painting variants (frozen list). */
export function paintingVariants263() { return VARIANTS; }

/** Legacy 1.8 renderer title for a variant (old PAINTINGS keys) or its 26.3 title. */
export function legacyPaintingTitle263(variant) {
  const v = paintingVariant263(variant);
  if (!v) return null;
  return LEGACY_ID_TO_TITLE.get(v.id) || v.title;
}

/** True when a stack is the 26.3 painting item (row 321 or 26.3 id 1099). */
export function isPaintingStack(stack) {
  if (!stack) return false;
  const n = bare(stack.name || stack.itemName || stack.name263 || '');
  if (n === 'painting') return true;
  if (stack.itemId263 !== undefined && (stack.itemId263 | 0) === PAINTING_ITEM263_ID) return true;
  const id = stack.id | 0;
  if (id === 321 || id === PAINTING_ITEM263_ID) return true;
  try {
    if (id && bare(itemName263(id, stack.damage || 0)) === 'painting') return true;
  } catch { }
  return false;
}

// ---- shared helpers ---------------------------------------------------------

const FACE = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
const HANG_FACING = [0, 1, 2, 3]; // 0 south, 1 west, 2 north, 3 east
const BACK = [[0, -1], [1, 0], [0, 1], [-1, 0]];

function faceToDir(face) { return face === 3 ? 0 : face === 4 ? 1 : face === 2 ? 2 : 3; }
function idAt(s, x, y, z) { return (s.getBlock(x, y, z) >> 4) & 0xfff; }
function isCreative(s) { try { return typeof s.isCreative === 'function' ? !!s.isCreative() : false; } catch { return false; } }
function dropsAllowed(s) { return !s.rules || s.rules.doEntityDrops !== false; }
function markDirty(s) { if (typeof s.markDirty === 'function') s.markDirty(); }
function playSound(s, soundName, x, y, z, volume = 1, pitch = 1, entityId) {
  return playSound263(s, soundName, x, y, z, volume, pitch,
    entityId !== undefined && entityId !== null && Number.isFinite(entityId) ? { entityId } : {});
}
function consumeHeld(s, held) {
  if (!held || isCreative(s)) return;
  held.count = (held.count | 0) - 1;
  if (held.count <= 0 && s.sinv && s.game && s.game.heldSlot !== undefined) {
    s.sinv.main[s.game.heldSlot] = null;
  }
  if (typeof s.syncInventory === 'function') s.syncInventory();
}
function spawnDrop(s, x, y, z, stack) {
  if (!stack || typeof s.spawnDrop !== 'function') return null;
  return s.spawnDrop(x, y, z, stack);
}
function liveRowFor(s, name, fallback) {
  try {
    if (typeof s.itemId263ForDrop === 'function') {
      const row = s.itemId263ForDrop(name);
      if (row !== null && row !== undefined) return row | 0;
    }
  } catch { }
  return fallback | 0;
}

// ---- paintings --------------------------------------------------------------

/**
 * Real 26.3 Painting.calculateBoundingBox offset for a hang cell (tx,ty,tz)
 * and facing dir (0 south, 1 west, 2 north, 3 east). The footprint extends up
 * and along direction.getCounterClockWise() (south->east, west->south,
 * north->west, east->north); even width/height are centred with offset 0.5.
 * Returns the min corner (ax, ay, az) of the w x h footprint.
 */
export function paintingLayout263(tx, ty, tz, dir, w, h) {
  const f = dir | 0, ww = w | 0, hh = h | 0;
  const ay = ty - Math.floor((hh - 1) / 2);
  if (f === 0) return { x: tx - Math.floor((ww - 1) / 2), y: ay, z: tz }; // south, left = east (+x)
  if (f === 2) return { x: tx - Math.floor(ww / 2), y: ay, z: tz };       // north, left = west (-x)
  if (f === 1) return { x: tx, y: ay, z: tz - Math.floor((ww - 1) / 2) }; // west, left = south (+z)
  return { x: tx, y: ay, z: tz - Math.floor(ww / 2) };                    // east, left = north (-z)
}

/** Footprint cells of a w x h painting from its min corner (ax, ay, az), facing 0..3. */
export function paintingFoot263(ax, ay, az, w, h, dir) {
  const cells = [];
  const alongX = (dir === 0 || dir === 2);
  for (let u = 0; u < w; u++) for (let v = 0; v < h; v++) {
    cells.push(alongX ? [ax + u, ay + v, az] : [ax, ay + v, az + u]);
  }
  return cells;
}

/** Real 26.3 fit check: every hang cell air and unclaimed, wall solid behind. */
export function paintingFits263(s, ax, ay, az, w, h, dir) {
  const back = BACK[dir] || [0, -1];
  for (const [cx, cy, cz] of paintingFoot263(ax, ay, az, w, h, dir)) {
    if (cy < -64 || cy > 319) return false;
    if (idAt(s, cx, cy, cz) !== 0) return false;
    if (idAt(s, cx + back[0], cy, cz + back[1]) === 0) return false;
    if ((s.frames || []).some((fr) => fr.x === cx && fr.y === cy && fr.z === cz)) return false;
    for (const q of (s.paintings || [])) {
      const qw = q.w || 1, qh = q.h || 1;
      for (const [qx, qy, qz] of paintingFoot263(q.x, q.y, q.z, qw, qh, q.facing)) {
        if (qx === cx && qy === cy && qz === cz) return false;
      }
    }
  }
  return true;
}

/**
 * Fitting placeable variants for a click on hang cell (tx,ty,tz). As in
 * 26.3 Painting.create the hang cell is fixed (one anchor per variant); a
 * variant fits when its whole footprint is air, not taken by another hanging
 * entity and every wall cell behind the footprint is solid.
 */
export function paintingCandidates263(s, tx, ty, tz, dir) {
  const out = [];
  for (const variant of VARIANTS) {
    if (PAINTING_NOT_PLACEABLE263.has(variant.id)) continue;
    const w = variant.width, h = variant.height;
    const a = paintingLayout263(tx, ty, tz, dir, w, h);
    if (paintingFits263(s, a.x, a.y, a.z, w, h, dir)) out.push({ variant, anchors: [[a.x, a.y, a.z]] });
  }
  return out;
}

/** Pick uniformly among the fitting placeable variants with the largest area. */
export function pickPaintingCandidate263(s, tx, ty, tz, dir, rand = Math.random) {
  const cands = paintingCandidates263(s, tx, ty, tz, dir);
  if (!cands.length) return null;
  let area = 0;
  for (const c of cands) area = Math.max(area, c.variant.width * c.variant.height);
  const best = cands.filter((c) => c.variant.width * c.variant.height === area);
  const r = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  const chosen = best[Math.floor(r * best.length)];
  const r2 = Math.max(0, Math.min(0.999999999, Number(rand()) || 0));
  const [ax, ay, az] = chosen.anchors[Math.floor(r2 * chosen.anchors.length)];
  return { variant: chosen.variant, x: ax, y: ay, z: az };
}

/** Protocol hanging position (vanilla BlockAttachedEntity pos) for a painting. */
export function paintingLoc263(pt) {
  const w = pt.w || 1, h = pt.h || 1, f = pt.facing | 0;
  const oy = Math.floor((h - 1) / 2);
  if (f === 0) return { x: pt.x + Math.floor((w - 1) / 2), y: pt.y + oy, z: pt.z };
  if (f === 2) return { x: pt.x + Math.floor(w / 2), y: pt.y + oy, z: pt.z };
  if (f === 1) return { x: pt.x, y: pt.y + oy, z: pt.z + Math.floor((w - 1) / 2) };
  return { x: pt.x, y: pt.y + oy, z: pt.z + Math.floor(w / 2) };
}

/** Full 26.3 fields added to spawn_entity_painting. */
// Real 26.3 metadata values for a painting: Entity shared fields,
// HangingEntity DATA_DIRECTION (Direction enum) and DATA_PAINTING_VARIANT_ID.
export function paintingMetaValues263(pt) {
  const v = paintingVariant263(pt.variant) || paintingVariant263(pt.title) || BY_ID.get('kebab');
  // PAINTING_VARIANT is a registry holder: the value is the 26.3 painting
  // variant registry id (kebab = 24 in resource-location order).
  const holderId = v ? variantId263('painting_variant', v.id) : -1;
  return {
    ...baseEntityValues263({}),
    DATA_DIRECTION: hangingDirection263(pt.facing),
    DATA_PAINTING_VARIANT_ID: holderId >= 0 ? holderId : variantId263('painting_variant', 'kebab'),
  };
}

export function paintingSpawnPacket263(pt) {
  const v = paintingVariant263(pt.variant) || paintingVariant263(pt.title) || BY_ID.get('kebab');
  const w = v ? v.width : (pt.w || 1), h = v ? v.height : (pt.h || 1);
  const metadata = spawnMeta263('painting', paintingMetaValues263(pt), pt);
  return {
    name: 'spawn_entity_painting',
    entityId: pt.eid,
    title: pt.title || (v ? v.title : 'Kebab'),
    variant: v ? v.id : 'kebab',
    legacyTitle: v ? legacyPaintingTitle263(v) : 'Kebab',
    location: paintingLoc263({ x: pt.x, y: pt.y, z: pt.z, w, h, facing: pt.facing }),
    direction: pt.facing | 0,
    width: w,
    height: h,
    entity263: paintingEntity263(),
    metadata,
  };
}

export function paintingAt263(s, eid) {
  return (s.paintings || []).find((pt) => pt.eid === eid) || null;
}

export function paintingDropStack263(s) {
  const row = liveRowFor(s, 'painting', 321);
  return { id: row, count: 1, damage: 0, nbt: null };
}

/**
 * Place a painting on a side face (vanilla 26.3 Painting.create). The hang
 * cell is clicked block plus the clicked face. Returns true when placed.
 */
export function placePainting263(s, x, y, z, face, held, rand = Math.random) {
  if (face < 2 || face > 5) return false;
  if (idAt(s, x, y, z) === 0) return false;
  const o = FACE[face];
  const tx = x + o[0], ty = y + o[1], tz = z + o[2];
  const dir = faceToDir(face);
  const pick = pickPaintingCandidate263(s, tx, ty, tz, dir, rand);
  if (!pick) return false;
  const v = pick.variant;
  const eid = s.nextEid++;
  const pt = {
    x: pick.x, y: pick.y, z: pick.z, w: v.width, h: v.height,
    sx: x, sy: y, sz: z, facing: dir, title: v.title, variant: v.id, eid,
  };
  (s.paintings = s.paintings || []).push(pt);
  s.send(paintingSpawnPacket263(pt));
  playSound(s, 'entity.painting.place', tx + 0.5, ty + 0.5, tz + 0.5, 1, 1, pt.eid);
  consumeHeld(s, held);
  markDirty(s);
  return true;
}

export function spawnPaintings263(s) {
  if (!s.paintings) return 0;
  let n = 0;
  for (const pt of s.paintings) {
    const v = paintingVariant263(pt.variant) || paintingVariant263(pt.title) || BY_ID.get('kebab');
    if (v) { pt.variant = v.id; pt.w = v.width; pt.h = v.height; if (!pt.title) pt.title = v.title; }
    if (!pt.eid) pt.eid = s.nextEid++;
    if (s.nextEid <= pt.eid) s.nextEid = pt.eid + 1;
    s.send(paintingSpawnPacket263(pt));
    n++;
  }
  return n;
}

export function breakPainting263(s, eid, drop = true) {
  const pt = paintingAt263(s, eid);
  if (!pt) return false;
  s.paintings = (s.paintings || []).filter((q) => q.eid !== eid);
  s.send({ name: 'entity_destroy', entityIds: [eid] });
  const w = pt.w || 1, h = pt.h || 1;
  const alongX = (pt.facing === 0 || pt.facing === 2);
  const cx = alongX ? pt.x + w / 2 : pt.x + 0.5;
  const cz = alongX ? pt.z + 0.5 : pt.z + w / 2;
  playSound(s, 'entity.painting.break', cx, pt.y + h / 2, cz, 1, 1);
  if (drop && !isCreative(s) && dropsAllowed(s)) {
    spawnDrop(s, cx, pt.y + h / 2, cz, paintingDropStack263(s));
  }
  markDirty(s);
  return true;
}

/** Support block removed: every painting whose support cell went pops. */
export function popPaintings263(s, sx, sy, sz) {
  if (!s.paintings) return 0;
  let n = 0;
  for (const pt of [...s.paintings]) {
    const w = pt.w || 1, h = pt.h || 1;
    let hit = (pt.sx === sx && pt.sy === sy && pt.sz === sz);
    if (!hit) {
      const back = BACK[pt.facing] || [0, -1];
      for (const [cx, cy, cz] of paintingFoot263(pt.x, pt.y, pt.z, w, h, pt.facing)) {
        if (cx + back[0] === sx && cy === sy && cz + back[1] === sz) { hit = true; break; }
      }
    }
    if (hit && breakPainting263(s, pt.eid)) n++;
  }
  return n;
}

export function packPaintings263(s) {
  return (s.paintings || []).map((pt) => ({
    x: pt.x, y: pt.y, z: pt.z, w: pt.w || 1, h: pt.h || 1,
    sx: pt.sx, sy: pt.sy, sz: pt.sz, facing: pt.facing,
    title: pt.title, variant: pt.variant,
  }));
}

export function loadPaintings263(s, arr) {
  s.paintings = (arr || []).map((pt) => {
    const v = paintingVariant263(pt.variant) || paintingVariant263(pt.title) || BY_ID.get('kebab');
    return {
      x: pt.x | 0, y: pt.y | 0, z: pt.z | 0,
      w: v.width, h: v.height,
      sx: pt.sx | 0, sy: pt.sy | 0, sz: pt.sz | 0,
      facing: pt.facing | 0, title: pt.title || v.title, variant: v.id, eid: null,
    };
  });
  return s.paintings;
}

/** Vanilla entity NBT fields for world saves (real 26.3 variant id). */
export function paintingNbt263(pt) {
  const v = paintingVariant263(pt.variant) || BY_ID.get('kebab');
  return {
    id: 'minecraft:painting',
    variant: 'minecraft:' + v.id,
    TileX: pt.x | 0, TileY: pt.y | 0, TileZ: pt.z | 0,
    facing: pt.facing | 0,
  };
}

// ---- item frames ------------------------------------------------------------

export const FRAME_KINDS263 = Object.freeze([
  Object.freeze({
    kind: 'item_frame', itemName: 'item_frame', entityName: 'item_frame', glow: false,
    entityId: FRAME_ENTITY_FALLBACK.item_frame.id, width: 0.5, height: 0.5,
    item263Id: FRAME_ITEM263_IDS.item_frame, rowId: 389, legacyItemId: 389,
  }),
  Object.freeze({
    kind: 'glow_item_frame', itemName: 'glow_item_frame', entityName: 'glow_item_frame', glow: true,
    entityId: FRAME_ENTITY_FALLBACK.glow_item_frame.id, width: 0.5, height: 0.5,
    item263Id: FRAME_ITEM263_IDS.glow_item_frame, rowId: 6249, legacyItemId: null,
  }),
]);
const FRAME_KIND_BY_NAME = new Map(FRAME_KINDS263.map((k) => [k.kind, k]));

export function frameKindForName(name) {
  const n = bare(name);
  if (FRAME_KIND_BY_NAME.has(n)) return FRAME_KIND_BY_NAME.get(n);
  if (n === 'glow_frame' || n === 'glow_itemframe') return FRAME_KIND_BY_NAME.get('glow_item_frame');
  if (n === 'frame') return FRAME_KIND_BY_NAME.get('item_frame');
  return null;
}

/** Real 26.3 frame entity entry from the 161-entry entity registry. */
export function frameEntity263(kindOrName) {
  const k = frameKindForName(typeof kindOrName === 'string' ? kindOrName : (kindOrName && (kindOrName.kind || kindOrName.entityName)) || 'item_frame') || FRAME_KINDS263[0];
  return entityInfo263(k.entityName, FRAME_ENTITY_FALLBACK[k.entityName]);
}

/** Resolve an item frame stack (legacy 389 or canonical 26.3 rows/names). */
export function frameInfoForStack(stack) {
  if (!stack) return null;
  for (const raw of [stack.name, stack.itemName, stack.name263]) {
    if (!raw) continue;
    const k = frameKindForName(raw);
    if (k) return k;
  }
  if (stack.itemId263 !== undefined) {
    const k = FRAME_KINDS263.find((x) => x.item263Id === (stack.itemId263 | 0));
    if (k) return k;
  }
  const id = stack.id | 0;
  if (id === 389) return FRAME_KINDS263[0];
  if (id === 6249) return FRAME_KINDS263[1];
  if (id) {
    try {
      const k = frameKindForName(itemName263(id, stack.damage || 0));
      if (k) return k;
    } catch { }
  }
  return null;
}

/** True when a stack is a real 26.3 filled_map (row 358 or item id 1238). */
export function isFilledMapStack(stack) {
  if (!stack) return false;
  for (const raw of [stack.name, stack.itemName, stack.name263]) {
    if (raw && bare(raw) === 'filled_map') return true;
  }
  if (stack.itemId263 !== undefined && (stack.itemId263 | 0) === FILLED_MAP_ITEM263_ID) return true;
  const id = stack.id | 0;
  if (id === 358) return true;
  if (id) {
    try {
      if (bare(itemName263(id, stack.damage || 0)) === 'filled_map') return true;
    } catch { }
  }
  return false;
}

/**
 * Map-in-frame data for the renderer. A map frame shows the map texture
 * rotated in 90 degree steps (rotation % 4); other items use 45 degree steps.
 */
export function frameMapInfo263(frameOrStack) {
  if (!frameOrStack) return { isMap: false, rotation: 0, rotationStep: 0 };
  const stack = frameOrStack.item !== undefined ? frameOrStack.item : frameOrStack;
  const rotation = frameOrStack.rotation !== undefined ? (frameOrStack.rotation | 0) : 0;
  if (!stack || !isFilledMapStack(stack)) return { isMap: false, rotation, rotationStep: rotation % 8 };
  let mapId = null;
  const nbt = stack.nbt;
  if (nbt && typeof nbt === 'object') {
    for (const k of ['MapId', 'map_id', 'Map', 'map']) {
      if (nbt[k] !== undefined && nbt[k] !== null) { mapId = Number(nbt[k]); break; }
    }
  }
  if (mapId === null || !Number.isFinite(mapId)) mapId = (stack.damage | 0);
  if (!Number.isFinite(mapId) || mapId < 0) mapId = 0;
  return { isMap: true, mapId, rotation, rotationStep: rotation % 4 };
}

function frameKindOf(fr) {
  if (!fr) return FRAME_KINDS263[0];
  return frameKindForName(fr.kind) || (fr.glow ? FRAME_KINDS263[1] : FRAME_KINDS263[0]);
}

export function frameAt263(s, eid) {
  return (s.frames || []).find((fr) => fr.eid === eid) || null;
}

// Real 26.3 metadata values for an item frame or glow item frame: Entity
// shared fields, HangingEntity DATA_DIRECTION, DATA_ITEM and DATA_ROTATION.
export function frameMetaValues263(fr) {
  return {
    ...baseEntityValues263({}),
    DATA_DIRECTION: hangingDirection263(fr.facing),
    DATA_ITEM: fr.item || null,
    DATA_ROTATION: fr.rotation | 0,
  };
}

export function frameMeta263(s, fr) {
  const k = frameKindOf(fr);
  // Vanilla spawn sends the initial non-default values; frame updates send the
  // full real 26.3 map so any client path (spawn packet or metadata packet)
  // gets direction, item stack and rotation together.
  const md = metaSnapshot263(k.entityName, frameMetaValues263(fr));
  if (fr && typeof fr === 'object') fr._meta263Sent = md;
  s.send({ name: 'entity_metadata', entityId: fr.eid, metadata: md });
  return md;
}

export function frameSpawnPacket263(fr, eid = fr.eid) {
  const k = frameKindOf(fr);
  const metadata = spawnMeta263(k.entityName, frameMetaValues263(fr), fr);
  return {
    name: 'spawn_entity', entityId: eid, type: 71,
    x: fr.x + 0.5, y: fr.y + 0.5, z: fr.z + 0.5, pitch: 0, yaw: 0,
    objectData: fr.facing | 0, velocity: { x: 0, y: 0, z: 0 },
    glow: k.glow, name263: 'minecraft:' + k.entityName, entity263: frameEntity263(k),
    metadata,
  };
}

/**
 * Real 26.3 ItemFrame.createBoundingBox: 0.75 x 0.75 centred 0.46875 toward
 * the wall from the cell centre, 0.0625 thick along the facing axis; a frame
 * with a filled map is 1.0 x 1.0 x 0.0625.
 */
export function frameHitbox263(fr) {
  const k = frameKindOf(fr);
  const f = fr.facing | 0;
  const front = [[0, 1], [-1, 0], [0, -1], [1, 0]][f] || [0, 1];
  const map = isFilledMapStack(fr.item);
  const w = map ? 1.0 : 0.75;
  const h = map ? 1.0 : 0.75;
  const d = 0.0625;
  const alongX = f === 1 || f === 3;
  const sx = alongX ? d : w, sy = h, sz = alongX ? w : d;
  const cx = (fr.x + 0.5) - front[0] * 0.46875;
  const cy = fr.y + 0.5;
  const cz = (fr.z + 0.5) - front[1] * 0.46875;
  return {
    minX: cx - sx / 2, maxX: cx + sx / 2,
    minY: cy - sy / 2, maxY: cy + sy / 2,
    minZ: cz - sz / 2, maxZ: cz + sz / 2,
    width: w, height: h, depth: d, facing: f, kind: k.kind,
    center: { x: cx, y: cy, z: cz },
  };
}

export function frameDropStack263(s, kindOrFrame) {
  const k = frameKindForName(typeof kindOrFrame === 'string' ? kindOrFrame
    : (kindOrFrame && kindOrFrame.kind) || 'item_frame') || frameKindOf(kindOrFrame);
  const row = liveRowFor(s, k.itemName, k.rowId);
  return { id: row, count: 1, damage: 0, nbt: null };
}

export function spawnFrames263(s) {
  if (!s.frames) return 0;
  let n = 0;
  for (const fr of s.frames) {
    const k = frameKindOf(fr);
    fr.kind = k.kind; fr.glow = k.glow;
    if (!fr.eid) fr.eid = s.nextEid++;
    if (s.nextEid <= fr.eid) s.nextEid = fr.eid + 1;
    s.send(frameSpawnPacket263(fr));
    if (fr.item || (fr.rotation | 0) > 0) frameMeta263(s, fr);
    n++;
  }
  return n;
}

/** Place an item frame or glow item frame on a side face. */
export function placeFrame263(s, x, y, z, face, held) {
  if (face < 2 || face > 5) return false;
  if (idAt(s, x, y, z) === 0) return false;
  const info = frameInfoForStack(held);
  if (!info) return false;
  const o = FACE[face];
  const tx = x + o[0], ty = y + o[1], tz = z + o[2];
  if (idAt(s, tx, ty, tz) !== 0) return false;
  if ((s.frames || []).some((q) => q.x === tx && q.y === ty && q.z === tz)) return false;
  for (const q of (s.paintings || [])) {
    for (const [qx, qy, qz] of paintingFoot263(q.x, q.y, q.z, q.w || 1, q.h || 1, q.facing)) {
      if (qx === tx && qy === ty && qz === tz) return false;
    }
  }
  const dir = faceToDir(face);
  const eid = s.nextEid++;
  const fr = {
    x: tx, y: ty, z: tz, sx: x, sy: y, sz: z, facing: dir,
    item: null, rotation: 0, eid, glow: info.glow, kind: info.kind,
  };
  (s.frames = s.frames || []).push(fr);
  s.send(frameSpawnPacket263(fr));
  playSound(s, info.glow ? 'entity.glow_item_frame.place' : 'entity.item_frame.place', tx + 0.5, ty + 0.5, tz + 0.5, 1, 1, eid);
  consumeHeld(s, held);
  markDirty(s);
  return true;
}

function normalizeFrameItem(held) {
  const out = { id: held.id | 0, count: 1, damage: held.damage | 0, nbt: held.nbt || null };
  if (typeof held.itemId263 === 'number') out.itemId263 = held.itemId263 | 0;
  if (typeof held.name === 'string') out.name = held.name;
  return out;
}

/**
 * Right-click a frame (26.3 ItemFrame.interact): an empty frame takes a held
 * item; a frame that already has an item ALWAYS rotates (rotation + 1 mod 8),
 * even when the player holds another item.
 */
export function frameUse263(s, fr, held) {
  if (!fr) return false;
  const k = frameKindOf(fr);
  if (!fr.item) {
    if (!(held && held.id)) return false;
    fr.item = normalizeFrameItem(held);
    fr.rotation = 0;
    consumeHeld(s, held);
    frameMeta263(s, fr);
    playSound(s, k.glow ? 'entity.glow_item_frame.add_item' : 'entity.item_frame.add_item', fr.x + 0.5, fr.y + 0.5, fr.z + 0.5, 1, 1, fr.eid);
    markDirty(s);
    return true;
  }
  fr.rotation = ((fr.rotation | 0) + 1) % 8;
  playSound(s, k.glow ? 'entity.glow_item_frame.rotate_item' : 'entity.item_frame.rotate_item', fr.x + 0.5, fr.y + 0.5, fr.z + 0.5, 1, 1, fr.eid);
  frameMeta263(s, fr);
  markDirty(s);
  return true;
}

/** Left-click a frame: first drop the shown item, then break the frame. */
export function frameHit263(s, eid) {
  const fr = frameAt263(s, eid);
  if (!fr) return false;
  const k = frameKindOf(fr);
  const px = fr.x + 0.5, py = fr.y + 0.5, pz = fr.z + 0.5;
  if (fr.item) {
    if (!isCreative(s) && dropsAllowed(s)) spawnDrop(s, px, py, pz, fr.item);
    fr.item = null; fr.rotation = 0;
    frameMeta263(s, fr);
    playSound(s, k.glow ? 'entity.glow_item_frame.remove_item' : 'entity.item_frame.remove_item', px, py, pz, 1, 1, fr.eid);
    markDirty(s);
    return true;
  }
  s.frames = (s.frames || []).filter((q) => q.eid !== eid);
  s.send({ name: 'entity_destroy', entityIds: [eid] });
  playSound(s, k.glow ? 'entity.glow_item_frame.break' : 'entity.item_frame.break', px, py, pz, 1, 1);
  if (!isCreative(s) && dropsAllowed(s)) spawnDrop(s, px, py, pz, frameDropStack263(s, k));
  markDirty(s);
  return true;
}

/** Support removed: frames pop and drop their contents and the right frame item. */
export function popFrames263(s, sx, sy, sz) {
  if (!s.frames) return 0;
  let n = 0;
  for (const fr of [...s.frames]) {
    if (fr.sx !== sx || fr.sy !== sy || fr.sz !== sz) continue;
    s.frames = s.frames.filter((q) => q.eid !== fr.eid);
    s.send({ name: 'entity_destroy', entityIds: [fr.eid] });
    const px = fr.x + 0.5, py = fr.y + 0.5, pz = fr.z + 0.5;
    if (dropsAllowed(s)) {
      if (fr.item) spawnDrop(s, px, py, pz, fr.item);
      spawnDrop(s, px, py, pz, frameDropStack263(s, frameKindOf(fr)));
    }
    markDirty(s);
    n++;
  }
  return n;
}

export function packFrames263(s) {
  return (s.frames || []).map((fr) => {
    const k = frameKindOf(fr);
    return {
      x: fr.x, y: fr.y, z: fr.z, sx: fr.sx, sy: fr.sy, sz: fr.sz,
      facing: fr.facing, item: fr.item ? { ...fr.item } : null,
      rotation: fr.rotation | 0, glow: k.glow, kind: k.kind,
    };
  });
}

export function loadFrames263(s, arr) {
  s.frames = (arr || []).map((fr) => {
    const k = frameKindForName(fr.kind) || (fr.glow ? FRAME_KINDS263[1] : FRAME_KINDS263[0]);
    return {
      x: fr.x | 0, y: fr.y | 0, z: fr.z | 0,
      sx: fr.sx | 0, sy: fr.sy | 0, sz: fr.sz | 0,
      facing: fr.facing | 0, item: fr.item ? { ...fr.item } : null,
      rotation: fr.rotation | 0, eid: null, glow: k.glow, kind: k.kind,
    };
  });
  return s.frames;
}

/** Vanilla entity NBT fields for world saves (real 26.3 entity id). */
export function frameNbt263(fr) {
  const k = frameKindOf(fr);
  return {
    id: 'minecraft:' + k.entityName,
    Facing: fr.facing | 0, ItemRotation: fr.rotation | 0, Item: fr.item ? { ...fr.item } : null,
  };
}

export { HANG_FACING, FACE };

const api = {
  PAINTING_VARIANTS263, PAINTING_VARIANT_COUNT263, PAINTING_ENTITY263: paintingEntity263,
  FRAME_KINDS263, FRAME_ITEM263_IDS, FILLED_MAP_ITEM263_ID, LEGACY_PAINTING_TITLE263,
  paintingVariant263, paintingVariants263, legacyPaintingTitle263, isPaintingStack,
  PAINTING_PLACEABLE_IDS263, PAINTING_PLACEABLE_COUNT263, isPaintingPlaceable263,
  paintingEntity263, paintingLayout263, paintingFoot263, paintingFits263, paintingCandidates263,
  pickPaintingCandidate263, paintingLoc263, paintingSpawnPacket263, paintingMetaValues263, paintingAt263,
  paintingDropStack263, placePainting263, spawnPaintings263, breakPainting263,
  popPaintings263, packPaintings263, loadPaintings263, paintingNbt263,
  frameKindForName, frameEntity263, frameInfoForStack, isFilledMapStack,
  frameMapInfo263, frameAt263, frameMeta263, frameMetaValues263, frameSpawnPacket263, frameHitbox263,
  frameDropStack263, spawnFrames263, placeFrame263, frameUse263, frameHit263,
  popFrames263, packFrames263, loadFrames263, frameNbt263,
};
export default api;
