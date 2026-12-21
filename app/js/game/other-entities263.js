// other-entities263.js — client helpers for the 26.3 "other entity" groups.
//
// The server sends the legacy spawn_entity/entity_metadata packets with extra
// 26.3 fields (name263, entity263, boatType/chest, cartKind, glow, variant,
// width/height) and a few new packet names (spawn_entity_cloud,
// spawn_entity_display, display_update). This module keeps the real 26.3
// entity ids, names and dimensions, converts the packets into client entity
// data, and provides the pure display interpolation maths and map-in-frame
// checks. It is dependency-free apart from the generated painting table so it
// runs in the browser and in Node tests.
import { PAINTING_VARIANTS263 } from '../local/vanilla26/painting-variants263-data.js';
import { variantInfo263 } from '../world/entityVariants263.js';

function bare(name) { return String(name || '').replace(/^minecraft:/, ''); }
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
function num(v, fallback) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : fallback; }
function intVal(v, fallback) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}
function clone(v) {
  if (v === null || v === undefined || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(clone);
  const out = {};
  for (const k of Object.keys(v)) out[k] = clone(v[k]);
  return out;
}

// ---- real 26.3 entity table (ids and dimensions) ---------------------------

export const OTHER_ENTITY_INFO263 = Object.freeze({
  fishing_bobber: Object.freeze({ id: 160, width: 0.25, height: 0.25 }),
  area_effect_cloud: Object.freeze({ id: 3, width: 6, height: 0.5 }),
  painting: Object.freeze({ id: 94, width: 0.5, height: 0.5 }),
  leash_knot: Object.freeze({ id: 77, width: 0.375, height: 0.5 }),
  item_frame: Object.freeze({ id: 74, width: 0.5, height: 0.5 }),
  glow_item_frame: Object.freeze({ id: 61, width: 0.5, height: 0.5 }),
  item_display: Object.freeze({ id: 73, width: 0, height: 0 }),
  block_display: Object.freeze({ id: 15, width: 0, height: 0 }),
  text_display: Object.freeze({ id: 135, width: 0, height: 0 }),
});

export function entityInfo263(name) {
  const b = bare(name);
  const fallback = OTHER_ENTITY_INFO263[b];
  return fallback ? { id: fallback.id, name: b, width: fallback.width, height: fallback.height } : null;
}

function packetEntity263(p, fallbackName) {
  const name = bare(p && (p.name263 || (p.entity263 && p.entity263.name))) || fallbackName;
  const info = entityInfo263(name) || { id: null, name, width: null, height: null };
  const src = p && p.entity263 && typeof p.entity263 === 'object' ? p.entity263 : {};
  return {
    id: Number.isFinite(src.id) ? (src.id | 0) : info.id,
    name,
    width: Number.isFinite(src.width) ? src.width : info.width,
    height: Number.isFinite(src.height) ? src.height : info.height,
  };
}

// Generic 26.3 fields carried by any spawn packet.
export function entity263FieldsFromPacket(p) {
  if (!p) return null;
  const src = p.entity263 && typeof p.entity263 === 'object' ? p.entity263 : null;
  const name = bare(p.name263 || (src && src.name));
  if (!src && !name) return null;
  return {
    name263: name ? 'minecraft:' + name : null,
    entityName263: name || null,
    entity263: {
      id: src && Number.isFinite(src.id) ? (src.id | 0) : null,
      name: name || null,
      width: src && Number.isFinite(src.width) ? src.width : null,
      height: src && Number.isFinite(src.height) ? src.height : null,
    },
  };
}

// ---- boats and chest boats (22 entity types, 11 wood types) ----------------

export const BOAT_WOODS263 = Object.freeze([
  'oak', 'spruce', 'birch', 'jungle', 'acacia', 'cherry', 'dark_oak',
  'pale_oak', 'mangrove', 'poplar', 'bamboo',
]);
const BOAT_ENTITY_IDS = Object.freeze({
  oak_boat: 90, oak_chest_boat: 91, spruce_boat: 128, spruce_chest_boat: 129,
  birch_boat: 12, birch_chest_boat: 13, jungle_boat: 75, jungle_chest_boat: 76,
  acacia_boat: 0, acacia_chest_boat: 1, cherry_boat: 23, cherry_chest_boat: 24,
  dark_oak_boat: 34, dark_oak_chest_boat: 35, pale_oak_boat: 95,
  pale_oak_chest_boat: 96, mangrove_boat: 82, mangrove_chest_boat: 83,
  poplar_boat: 106, poplar_chest_boat: 107, bamboo_raft: 9, bamboo_chest_raft: 8,
});
const BOAT_DIMS = Object.freeze({ width: 1.375, height: 0.5625 });

function buildBoats263() {
  const out = [];
  for (const wood of BOAT_WOODS263) {
    for (const chest of [false, true]) {
      const raft = wood === 'bamboo';
      const entityName = raft
        ? (chest ? 'bamboo_chest_raft' : 'bamboo_raft')
        : (chest ? wood + '_chest_boat' : wood + '_boat');
      out.push(Object.freeze({
        index: out.length, wood, chest, raft, entityName,
        entityId: BOAT_ENTITY_IDS[entityName],
        width: BOAT_DIMS.width, height: BOAT_DIMS.height,
      }));
    }
  }
  return Object.freeze(out);
}
export const BOATS263 = buildBoats263();
const BOAT_BY_ENTITY = new Map(BOATS263.map((b) => [b.entityName, b]));
const BOAT_BY_WOOD_CHEST = new Map(BOATS263.map((b) => [b.wood + ':' + (b.chest ? 1 : 0), b]));

export function boatInfo263ByIndex(index) { return BOATS263[index | 0] || null; }
export function boatInfo263ByName(name) { return BOAT_BY_ENTITY.get(bare(name)) || null; }

// Spawn packet -> client boat info. Honours objectData 0..21, boatType/chest,
// name263/entity263, and falls back to the legacy oak boat for old packets.
export function boatFromPacket263(p) {
  let info = null;
  const name = bare(p && (p.name263 || (p.entity263 && p.entity263.name) ||
    (p.boatType ? (p.boatType === 'bamboo' ? (p.chest ? 'bamboo_chest_raft' : 'bamboo_raft') : (p.chest ? p.boatType + '_chest_boat' : p.boatType + '_boat')) : '')));
  if (name) info = BOAT_BY_ENTITY.get(name) || null;
  if (!info && p && typeof p.boatType === 'string') {
    const chest = p.chest !== undefined ? !!p.chest : !!(info && info.chest);
    info = BOAT_BY_WOOD_CHEST.get(p.boatType + ':' + (chest ? 1 : 0)) || null;
  }
  if (!info && p && Number.isInteger(p.objectData) && BOATS263[p.objectData | 0]) info = BOATS263[p.objectData | 0];
  if (!info) info = BOATS263[0];
  const ent = packetEntity263(p, info.entityName);
  const entity263 = {
    id: ent.id !== null ? ent.id : info.entityId,
    name: entityNameForBoat(info) || info.entityName,
    width: ent.width !== null ? ent.width : info.width,
    height: ent.height !== null ? ent.height : info.height,
  };
  return {
    index: info.index, wood: info.wood, chest: info.chest, raft: info.raft,
    entityName: entity263.name, entityId: entity263.id,
    width: entity263.width, height: entity263.height,
    boatType: info.wood, name263: 'minecraft:' + entity263.name, entity263,
  };
}
function entityNameForBoat(info) {
  const src = info && info.entityName;
  return src && OTHER_ENTITY_INFO263[src] ? src : src;
}

// ---- minecarts (7 entity types) --------------------------------------------

const CART_DEFS = [
  [0, 'minecart', 86], [1, 'chest_minecart', 25], [2, 'furnace_minecart', 57],
  [3, 'tnt_minecart', 137], [4, 'spawner_minecart', 125],
  [5, 'hopper_minecart', 66], [6, 'command_block_minecart', 29],
];
export const CART_TYPES263 = Object.freeze(CART_DEFS.map(([type, kind, id]) => Object.freeze({
  type, kind, entityName: kind, entityId: id, width: 0.98, height: 0.7,
})));
const CART_BY_KIND = new Map(CART_TYPES263.map((c) => [c.kind, c]));
const CART_LABELS = Object.freeze({
  0: 'Minecart', 1: 'Minecart with Chest', 2: 'Minecart with Furnace',
  3: 'Minecart with TNT', 4: 'Minecart with Spawner', 5: 'Minecart with Hopper',
  6: 'Minecart with Command Block',
});

export function cartInfo263ByType(type) { return CART_TYPES263[type | 0] || null; }
export function cartLabel263(type) { return CART_LABELS[type | 0] || 'Minecart'; }

// Spawn packet -> client cart info. objectData keeps the legacy cart type
// (0..6); cartKind/name263/entity263 win when present.
export function cartFromPacket263(p) {
  let info = null;
  const kind = bare(p && (p.cartKind || p.name263 || (p.entity263 && p.entity263.name)));
  if (kind) info = CART_BY_KIND.get(kind) || null;
  if (!info && p && Number.isInteger(p.objectData) && CART_TYPES263[p.objectData | 0]) info = CART_TYPES263[p.objectData | 0];
  if (!info) info = CART_TYPES263[0];
  const ent = packetEntity263(p, info.kind);
  const entity263 = {
    id: ent.id !== null ? ent.id : info.entityId,
    name: ent.name || info.kind,
    width: ent.width !== null ? ent.width : info.width,
    height: ent.height !== null ? ent.height : info.height,
  };
  return {
    type: info.type, kind: info.kind, entityName: info.kind,
    entityId: entity263.id, width: entity263.width, height: entity263.height,
    cartType: info.type, cartKind: info.kind, label: CART_LABELS[info.type] || 'Minecart',
    name263: 'minecraft:' + entity263.name, entity263,
  };
}

// ---- item frames and glow item frames --------------------------------------

export const FRAME_KINDS263 = Object.freeze([
  Object.freeze({ kind: 'item_frame', entityName: 'item_frame', entityId: 74, width: 0.5, height: 0.5 }),
  Object.freeze({ kind: 'glow_item_frame', entityName: 'glow_item_frame', entityId: 61, width: 0.5, height: 0.5 }),
]);
const FRAME_BY_KIND = new Map(FRAME_KINDS263.map((f) => [f.kind, f]));

export function frameKind263(kindOrName) {
  const n = bare(kindOrName);
  return FRAME_BY_KIND.get(n) || (n === 'glow' ? FRAME_KINDS263[1] : null);
}

export function frameFromPacket263(p) {
  const name = bare(p && (p.name263 || (p.entity263 && p.entity263.name)));
  const glow = !!((p && p.glow) || name === 'glow_item_frame' || (p && p.entity263 && p.entity263.name === 'glow_item_frame'));
  const base = glow ? FRAME_KINDS263[1] : FRAME_KINDS263[0];
  const ent = packetEntity263(p, base.entityName);
  const entity263 = {
    id: ent.id !== null ? ent.id : base.entityId,
    name: ent.name || base.entityName,
    width: ent.width !== null ? ent.width : base.width,
    height: ent.height !== null ? ent.height : base.height,
  };
  return {
    glow, kind: glow ? 'glow_item_frame' : 'item_frame',
    entityName: entity263.name, entityId: entity263.id,
    width: entity263.width, height: entity263.height,
    name263: 'minecraft:' + entity263.name, entity263,
    typeName: glow ? 'Glow Item Frame' : 'Item Frame',
  };
}

// Real 26.3 ItemFrame.createBoundingBox: 0.75 x 0.75 x 0.0625 centred
// 0.46875 toward the wall from the entity centre; 1.0 x 1.0 x 0.0625 when the
// frame holds a filled map. facing: 0 south, 1 west, 2 north, 3 east.
// width/height are the 0.5 registry entity dims and are kept for signature
// compatibility; the item/map argument (optional) selects the 1.0 map box.
export function frameBox263(px, py, pz, facing, width = 0.5, height = 0.5, itemOrMap = false) {
  const front = [[0, 1], [-1, 0], [0, -1], [1, 0]][facing | 0] || [0, 1];
  let isMap = itemOrMap === true;
  if (itemOrMap && typeof itemOrMap === 'object') {
    const stack = itemOrMap.item !== undefined ? itemOrMap.item : itemOrMap;
    if (stack && typeof stack === 'object') {
      for (const raw of [stack.name, stack.itemName, stack.name263]) {
        if (raw && bare(raw) === 'filled_map') isMap = true;
      }
      if ((stack.itemId263 | 0) === 1238 || (stack.id | 0) === 358) isMap = true;
    }
  }
  const w = isMap ? 1.0 : 0.75;
  const h = isMap ? 1.0 : 0.75;
  const depth = 0.0625;
  const alongX = (facing | 0) === 1 || (facing | 0) === 3;
  const cx = px - front[0] * 0.46875;
  const cy = py;
  const cz = pz - front[1] * 0.46875;
  const hx = (alongX ? depth : w) / 2, hy = h / 2, hz = (alongX ? w : depth) / 2;
  return [cx - hx, cy - hy, cz - hz, cx + hx, cy + hy, cz + hz];
}

// Which frame item a broken/popped frame drops (26.3 rows and ids).
export function frameDropInfo263(frameOrKind) {
  const glow = typeof frameOrKind === 'string'
    ? bare(frameOrKind) === 'glow_item_frame'
    : !!(frameOrKind && (frameOrKind.glow || frameOrKind.kind === 'glow_item_frame' ||
      frameOrKind.frameKind === 'glow_item_frame' || frameOrKind.entityName263 === 'glow_item_frame'));
  return glow
    ? { kind: 'glow_item_frame', itemName: 'glow_item_frame', itemId263: 1376, rowId: 6249 }
    : { kind: 'item_frame', itemName: 'item_frame', itemId263: 1375, rowId: 389 };
}

// ---- fishing bobber, leash knot, painting ----------------------------------

export function bobberFromPacket263(p) {
  const entity263 = packetEntity263(p, 'fishing_bobber');
  return {
    entityName: entity263.name || 'fishing_bobber', entityId: entity263.id ?? 160,
    width: entity263.width ?? 0.25, height: entity263.height ?? 0.25,
    owner: p && p.objectData !== undefined ? (p.objectData | 0) : 0,
    ownerId: p && p.objectData !== undefined ? (p.objectData | 0) : 0,
    name263: 'minecraft:' + (entity263.name || 'fishing_bobber'), entity263,
  };
}

export function leashKnotFromPacket263(p) {
  const entity263 = packetEntity263(p, 'leash_knot');
  const width = entity263.width ?? 0.375, height = entity263.height ?? 0.5;
  return {
    entityName: 'leash_knot', entityId: entity263.id ?? 77,
    width, height, eyeHeight: -0.0625,
    box: [-width / 2, -0.125, -width / 2, width / 2, 0.375, width / 2],
    name263: 'minecraft:leash_knot',
    entity263: { id: entity263.id ?? 77, name: 'leash_knot', width, height },
  };
}

const PAINTING_VARIANTS = Array.isArray(PAINTING_VARIANTS263) ? PAINTING_VARIANTS263 : [];
const PAINTING_BY_ID = new Map(PAINTING_VARIANTS.map((v) => [v.id, v]));
const PAINTING_BY_TITLE = new Map(PAINTING_VARIANTS.map((v) => [String(v.title).toLowerCase(), v]));
const PAINTING_BY_HOLDER = new Map();
for (const v of PAINTING_VARIANTS) {
  const info = variantInfo263('painting_variant', v.id);
  if (info) PAINTING_BY_HOLDER.set(info.registryId, v);
}

// 1.8 EnumArt camel-case title -> 26.3 variant id (Kebab -> kebab, ...).
export function legacyPaintingVariantId263(title) {
  return String(title || '').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
}

export function paintingVariantInfo263(idOrTitle) {
  if (idOrTitle === null || idOrTitle === undefined || idOrTitle === '') return null;
  if (typeof idOrTitle === 'number' && Number.isInteger(idOrTitle)) return PAINTING_BY_HOLDER.get(idOrTitle) || null;
  if (typeof idOrTitle === 'object') {
    if (Number.isInteger(idOrTitle.registryId)) return PAINTING_BY_HOLDER.get(idOrTitle.registryId) || null;
    const v = idOrTitle.id ? PAINTING_BY_ID.get(bare(idOrTitle.id)) : null;
    return v || (idOrTitle.variant ? paintingVariantInfo263(idOrTitle.variant) : null) || null;
  }
  const raw = String(idOrTitle);
  if (/^-?\d+$/.test(raw.trim())) return PAINTING_BY_HOLDER.get(Number(raw.trim())) || null;
  const id = bare(raw).toLowerCase();
  if (PAINTING_BY_ID.has(id)) return PAINTING_BY_ID.get(id);
  if (PAINTING_BY_TITLE.has(raw.toLowerCase())) return PAINTING_BY_TITLE.get(raw.toLowerCase());
  const mapped = legacyPaintingVariantId263(raw);
  if (PAINTING_BY_ID.has(mapped)) return PAINTING_BY_ID.get(mapped);
  return null;
}

export function paintingFromPacket263(p) {
  const v = paintingVariantInfo263(p && p.variant) || paintingVariantInfo263(p && p.title) ||
    paintingVariantInfo263('kebab');
  const ent = packetEntity263(p, 'painting');
  const entity263 = {
    id: ent.id ?? 94, name: 'painting',
    width: ent.width ?? 0.5, height: ent.height ?? 0.5,
  };
  return {
    variant: v.id, variantTitle: v.title, title: (p && p.title) || v.title,
    legacyTitle: (p && p.title) || v.title,
    width: Number.isFinite(p && p.width) && p.width > 0 ? p.width : v.width,
    height: Number.isFinite(p && p.height) && p.height > 0 ? p.height : v.height,
    wPx: v.wPx, hPx: v.hPx, texture: v.texture,
    facing: p && p.direction !== undefined ? (p.direction | 0) : 0,
    location: p && p.location ? p.location : { x: 0, y: 0, z: 0 },
    entity263, name263: 'minecraft:painting',
  };
}

// ---- area effect cloud ------------------------------------------------------

export const CLOUD_DEFAULTS263 = Object.freeze({
  radius: 3.0, maxRadius: 32.0, minimalRadius: 0.5, width: 6.0, height: 0.5,
  duration: -1, waitTime: 20, reapplicationDelay: 20, durationOnUse: 0,
  radiusOnUse: 0.0, radiusPerTick: 0.0, potionDurationScale: 1.0,
  timeBetweenApplications: 5, color: 3694022,
});

export function cloudFromPacket263(p) {
  const ent = packetEntity263(p, 'area_effect_cloud');
  const radius = clamp(num(p && (p.radius !== undefined ? p.radius : p.r), CLOUD_DEFAULTS263.radius), 0, CLOUD_DEFAULTS263.maxRadius);
  return {
    id: p ? p.entityId : null, entityId: p ? p.entityId : null,
    kind: 'cloud', typeName: 'Area Effect Cloud', pickable: false,
    x: num(p && p.x, 0), y: num(p && p.y, 0), z: num(p && p.z, 0),
    r: radius, radius,
    color: intVal(p && p.color, CLOUD_DEFAULTS263.color),
    duration: intVal(p && p.duration, CLOUD_DEFAULTS263.duration),
    waitTime: intVal(p && p.waitTime, CLOUD_DEFAULTS263.waitTime),
    reapplicationDelay: intVal(p && p.reapplicationDelay, CLOUD_DEFAULTS263.reapplicationDelay),
    durationOnUse: intVal(p && p.durationOnUse, CLOUD_DEFAULTS263.durationOnUse),
    radiusOnUse: num(p && p.radiusOnUse, CLOUD_DEFAULTS263.radiusOnUse),
    radiusPerTick: num(p && p.radiusPerTick, CLOUD_DEFAULTS263.radiusPerTick),
    potionDurationScale: num(p && p.potionDurationScale, CLOUD_DEFAULTS263.potionDurationScale),
    waiting: !!(p && p.waiting),
    width: ent.width ?? CLOUD_DEFAULTS263.width,
    height: ent.height ?? CLOUD_DEFAULTS263.height,
    eyeHeight: 0.425,
    entityName: 'area_effect_cloud', entityId263: ent.id ?? 3,
    name263: 'minecraft:area_effect_cloud',
    entity263: { id: ent.id ?? 3, name: 'area_effect_cloud', width: ent.width ?? 6, height: ent.height ?? 0.5 },
  };
}

export function cloudRadiusUpdate263(e, radius) {
  if (!e) return 0;
  const r = clamp(num(radius, e.r || 0), 0, CLOUD_DEFAULTS263.maxRadius);
  e.r = r; e.radius = r;
  return r;
}

// ---- display entities (item_display, block_display, text_display) ----------

export const DISPLAY_BILLBOARDS263 = Object.freeze(['fixed', 'vertical', 'horizontal', 'center']);
export const DISPLAY_FLAGS263 = Object.freeze({
  SHADOW: 1, SEE_THROUGH: 2, DEFAULT_BACKGROUND: 4, ALIGN_LEFT: 8, ALIGN_RIGHT: 16,
});
export const TEXT_DEFAULT_BACKGROUND263 = 1073741824; // 0x40000000
export const TEXT_DEFAULT_LINE_WIDTH263 = 200;
export const TEXT_DEFAULT_OPACITY263 = -1;
export const ITEM_DISPLAY_CONTEXTS263 = Object.freeze([
  'none', 'thirdperson_lefthand', 'thirdperson_righthand',
  'firstperson_lefthand', 'firstperson_righthand', 'head', 'gui', 'ground',
  'fixed', 'on_shelf',
]);

export const DISPLAY_KINDS263 = Object.freeze([
  Object.freeze({ kind: 'item', displayType: 'item', entityName: 'item_display', entityId: 73, width: 0, height: 0, label: 'Item Display' }),
  Object.freeze({ kind: 'block', displayType: 'block', entityName: 'block_display', entityId: 15, width: 0, height: 0, label: 'Block Display' }),
  Object.freeze({ kind: 'text', displayType: 'text', entityName: 'text_display', entityId: 135, width: 0, height: 0, label: 'Text Display' }),
]);
const DISPLAY_BY_KIND = new Map(DISPLAY_KINDS263.map((d) => [d.kind, d]));

export function displayKind263(nameOrKind) {
  const n = bare(nameOrKind).toLowerCase();
  const kind = n.replace(/_display$/, '');
  return DISPLAY_BY_KIND.get(kind) || null;
}

export function normalizeBillboard263(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return DISPLAY_BILLBOARDS263[clamp(v, 0, 3)];
  const s = String(v === undefined || v === null ? 'fixed' : v).toLowerCase();
  return DISPLAY_BILLBOARDS263.includes(s) ? s : 'fixed';
}

function vec3(v, d) {
  return Array.isArray(v) && v.length >= 3
    ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])]
    : d.slice();
}
export function quatNormalize263(q) {
  const a = Array.isArray(q) && q.length === 4 ? q.map((v) => num(v, 0)) : [0, 0, 0, 1];
  const len = Math.hypot(a[0], a[1], a[2], a[3]);
  if (!(len > 1e-12)) return [0, 0, 0, 1];
  return [a[0] / len, a[1] / len, a[2] / len, a[3] / len];
}
export function quatMultiply263(a, b) {
  const [ax, ay, az, aw] = quatNormalize263(a);
  const [bx, by, bz, bw] = quatNormalize263(b);
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
export function quatFromAxisAngle263(ax, ay, az, angleRad) {
  const len = Math.hypot(ax, ay, az) || 1;
  const s = Math.sin(angleRad / 2) / len;
  return [ax * s, ay * s, az * s, Math.cos(angleRad / 2)];
}
export function slerpQuat263(a, b, t) {
  const p = clamp(t, 0, 1);
  let qa = quatNormalize263(a);
  let qb = quatNormalize263(b);
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  if (dot < 0) { qb = qb.map((v) => -v); dot = -dot; }
  if (dot > 0.9995) return quatNormalize263(qa.map((v, i) => v + (qb[i] - v) * p));
  const theta0 = Math.acos(clamp(dot, -1, 1));
  const sin0 = Math.sin(theta0);
  const theta = theta0 * p;
  const s0 = Math.sin(theta0 - theta) / sin0;
  const s1 = Math.sin(theta) / sin0;
  return [
    qa[0] * s0 + qb[0] * s1, qa[1] * s0 + qb[1] * s1,
    qa[2] * s0 + qb[2] * s1, qa[3] * s0 + qb[3] * s1,
  ];
}

export function normalizeTransformation263(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    translation: vec3(src.translation, [0, 0, 0]),
    left_rotation: src.left_rotation !== undefined ? quatNormalize263(src.left_rotation) : [0, 0, 0, 1],
    scale: vec3(src.scale, [1, 1, 1]),
    right_rotation: src.right_rotation !== undefined ? quatNormalize263(src.right_rotation) : [0, 0, 0, 1],
  };
}

export function defaultDisplayData263(kind) {
  const common = {
    transformation: normalizeTransformation263({}),
    interpolation_duration: 0, start_interpolation: 0, teleport_duration: 0,
    billboard: 'fixed', brightness: null, view_range: 1.0,
    shadow_radius: 0.0, shadow_strength: 1.0, width: 0.0, height: 0.0,
    glow_color_override: -1,
  };
  if (kind === 'block') return { ...common, block_state: { name: 'minecraft:air', properties: {}, state: 0 } };
  if (kind === 'item') return { ...common, item: null, item_stack: null, item_display: 'none' };
  if (kind === 'text') {
    return {
      ...common, text: '', text_json: JSON.stringify({ text: '' }),
      line_width: TEXT_DEFAULT_LINE_WIDTH263, background: TEXT_DEFAULT_BACKGROUND263,
      text_opacity: TEXT_DEFAULT_OPACITY263, flags: 0, alignment: 'center',
      shadow: false, see_through: false, default_background: false,
    };
  }
  return common;
}

export function alignFromFlags263(flags) {
  const f = flags | 0;
  if (f & DISPLAY_FLAGS263.ALIGN_LEFT) return 'left';
  if (f & DISPLAY_FLAGS263.ALIGN_RIGHT) return 'right';
  return 'center';
}

export function normalizeBrightness263(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    block: clamp(intVal(raw.block !== undefined ? raw.block : raw.Block, 0), 0, 15),
    sky: clamp(intVal(raw.sky !== undefined ? raw.sky : raw.Sky, 0), 0, 15),
  };
}

// Merge a display_update / spawn data object onto a base record.
export function normalizeDisplayData263(kind, raw, base = null) {
  const out = base ? clone(base) : defaultDisplayData263(kind);
  const src = raw && typeof raw === 'object' ? raw : {};
  const has = (k) => Object.prototype.hasOwnProperty.call(src, k);
  if (has('transformation')) out.transformation = normalizeTransformation263(src.transformation);
  if (has('interpolation_duration')) out.interpolation_duration = Math.max(0, intVal(src.interpolation_duration, 0));
  if (has('start_interpolation')) out.start_interpolation = Math.max(0, intVal(src.start_interpolation, 0));
  if (has('teleport_duration')) out.teleport_duration = clamp(intVal(src.teleport_duration, 0), 0, 59);
  if (has('billboard')) out.billboard = normalizeBillboard263(src.billboard);
  if (has('brightness')) out.brightness = normalizeBrightness263(src.brightness);
  if (has('view_range')) out.view_range = num(src.view_range, 1);
  if (has('shadow_radius')) out.shadow_radius = num(src.shadow_radius, 0);
  if (has('shadow_strength')) out.shadow_strength = num(src.shadow_strength, 1);
  if (has('width')) out.width = num(src.width, 0);
  if (has('height')) out.height = num(src.height, 0);
  if (has('glow_color_override')) out.glow_color_override = intVal(src.glow_color_override, -1);
  if (kind === 'block') {
    if (has('block_state') && src.block_state && typeof src.block_state === 'object') {
      out.block_state = clone(src.block_state);
    } else if (!out.block_state) out.block_state = { name: 'minecraft:air', properties: {}, state: 0 };
  } else if (kind === 'item') {
    if (has('item')) { out.item = src.item ? clone(src.item) : null; out.item_stack = src.item_stack ? clone(src.item_stack) : null; }
    if (has('item_display')) out.item_display = String(src.item_display || 'none');
  } else if (kind === 'text') {
    if (has('text')) out.text = typeof src.text === 'string' ? src.text : clone(src.text);
    if (has('text_json')) out.text_json = typeof src.text_json === 'string' ? src.text_json : JSON.stringify(src.text_json);
    else if (has('text')) out.text_json = textJson263(out.text);
    if (has('line_width')) out.line_width = intVal(src.line_width, TEXT_DEFAULT_LINE_WIDTH263);
    if (has('background')) out.background = intVal(src.background, TEXT_DEFAULT_BACKGROUND263);
    if (has('text_opacity')) out.text_opacity = intVal(src.text_opacity, TEXT_DEFAULT_OPACITY263);
    if (has('flags')) {
      out.flags = intVal(src.flags, 0) & 31;
      out.alignment = alignFromFlags263(out.flags);
      out.shadow = !!(out.flags & DISPLAY_FLAGS263.SHADOW);
      out.see_through = !!(out.flags & DISPLAY_FLAGS263.SEE_THROUGH);
      out.default_background = !!(out.flags & DISPLAY_FLAGS263.DEFAULT_BACKGROUND);
    } else {
      let flags = intVal(out.flags, 0) & 31;
      for (const [key, bit] of [['shadow', 1], ['see_through', 2], ['default_background', 4]]) {
        if (has(key)) { if (src[key]) flags |= bit; else flags &= ~bit; }
      }
      if (has('alignment')) {
        const al = String(src.alignment).toLowerCase();
        flags &= ~(DISPLAY_FLAGS263.ALIGN_LEFT | DISPLAY_FLAGS263.ALIGN_RIGHT);
        if (al === 'left') flags |= DISPLAY_FLAGS263.ALIGN_LEFT;
        else if (al === 'right') flags |= DISPLAY_FLAGS263.ALIGN_RIGHT;
      }
      out.flags = flags;
      out.alignment = alignFromFlags263(flags);
      out.shadow = !!(flags & DISPLAY_FLAGS263.SHADOW);
      out.see_through = !!(flags & DISPLAY_FLAGS263.SEE_THROUGH);
      out.default_background = !!(flags & DISPLAY_FLAGS263.DEFAULT_BACKGROUND);
    }
  }
  return out;
}

export function textJson263(text) {
  if (text === null || text === undefined) return JSON.stringify({ text: '' });
  if (typeof text === 'string') {
    const t = text.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return JSON.stringify(JSON.parse(t)); } catch { /* literal string */ }
    }
    return JSON.stringify({ text });
  }
  return JSON.stringify(text);
}

// Convert a display packet's start tick to the client tick clocks. The server
// sends `interpolationStart` as its own tickN; the client has no server clock,
// so that tick is mapped to the client tick at which the packet arrives (the
// renderer's game.ticks clock). start_interpolation is a delay on top of that.
// Two clocks are kept because the client has two counters:
//   renderStart            -> e.interpStart (game.ticks clock; the renderer adds
//                             data.start_interpolation itself)
//   interpolationStartTick -> per-entity e.ticks clock, absolute (delay included),
//                             used by the tick loop to clear prevData
// so one interpolation runs at the same speed on both paths.
export function convertDisplayStartTick263(p, clientTick = 0, entityTick = 0) {
  const src = p && typeof p === 'object' ? p : {};
  const d = src.data && typeof src.data === 'object' ? src.data : src;
  const si = Math.max(0, intVal(d.start_interpolation, 0));
  const serverStart = Number.isFinite(src.interpolationStart) ? (src.interpolationStart | 0) : null;
  const c = intVal(clientTick, 0);
  const t = intVal(entityTick, 0);
  return {
    serverStart,
    startInterpolation: si,
    renderStart: c,
    interpolationStartTick: t + si,
  };
}

// Display spawn packet -> client display info. `tick` is the per-entity tick at
// spawn (0); `renderTick` is game.ticks at spawn (defaults to tick for helpers).
export function displayFromPacket263(p, tick = 0, renderTick) {
  const src = p && typeof p === 'object' ? p : {};
  const info = displayKind263(src.displayType) || displayKind263(src.name263) ||
    displayKind263(src.entity263 && src.entity263.name) || DISPLAY_KINDS263[0];
  const ent = packetEntity263(src, info.entityName);
  const data = normalizeDisplayData263(info.kind, src.data || {});
  const entity263 = {
    id: ent.id !== null ? ent.id : info.entityId,
    name: ent.name || info.entityName,
    width: ent.width !== null ? ent.width : 0,
    height: ent.height !== null ? ent.height : 0,
  };
  const start = convertDisplayStartTick263(src, renderTick === undefined ? tick : renderTick, tick);
  return {
    displayType: info.kind, displayKind: info.kind,
    entityName: info.entityName, entityId: entity263.id,
    typeName: info.label, name263: 'minecraft:' + info.entityName,
    entity263, data, prevData: null,
    interpStart: start.renderStart,
    interpolationStartTick: start.interpolationStartTick,
    displayServerInterpolationStart: start.serverStart,
    interpolationDuration: data.interpolation_duration | 0,
  };
}

// Apply a display_update packet to a client display entity record.
// `clientTick` is game.ticks at receipt; without it the per-entity clock is used
// (pure helper calls and old tests).
export function applyDisplayUpdate263(e, p, clientTick) {
  if (!e || !e.data) return e;
  const entityTick = (e.ticks | 0);
  const renderTick = clientTick !== undefined && Number.isFinite(Number(clientTick))
    ? (clientTick | 0) : entityTick;
  const prev = sampleDisplayEntity263(e, 0, entityTick);
  const next = normalizeDisplayData263(e.displayType, (p && p.data) || {}, e.data);
  const start = convertDisplayStartTick263(p, renderTick, entityTick);
  e.prevData = prev;
  e.data = next;
  e.interpolationDuration = next.interpolation_duration | 0;
  e.interpStart = start.renderStart;
  e.interpolationStartTick = start.interpolationStartTick;
  e.displayUpdateTick = entityTick;
  e.displayUpdateCount = (e.displayUpdateCount | 0) + 1;
  if (start.serverStart !== null) e.displayServerInterpolationStart = start.serverStart;
  return e;
}

// Per-entity (e.ticks) interpolation progress used by sampleDisplayEntity263.
export function displayInterpolationProgress263(e, tick, partial = 0) {
  const dur = e && e.data ? (e.data.interpolation_duration | 0) : 0;
  if (dur <= 0) return 1;
  let start;
  if (e && e.interpolationStartTick !== undefined) start = e.interpolationStartTick | 0;
  else start = ((e && e.interpStart !== undefined ? e.interpStart | 0 : 0) + (e && e.data ? (e.data.start_interpolation | 0) : 0));
  return clamp(((tick | 0) - start + num(partial, 0)) / dur, 0, 1);
}

export function argbLerp263(a, b, t) {
  const p = clamp(t, 0, 1);
  const ch = (v, sh) => (v >>> sh) & 255;
  const mix = (sh) => Math.trunc(ch(a, sh) + (ch(b, sh) - ch(a, sh)) * p) & 255;
  return ((mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
}

export function interpolateDisplayData263(prev, next, t) {
  const p = clamp(t, 0, 1);
  const out = clone(next);
  if (!prev) return out;
  const a = normalizeTransformation263(prev.transformation);
  const b = normalizeTransformation263(next.transformation);
  out.transformation = {
    translation: [0, 1, 2].map((i) => a.translation[i] + (b.translation[i] - a.translation[i]) * p),
    scale: [0, 1, 2].map((i) => a.scale[i] + (b.scale[i] - a.scale[i]) * p),
    left_rotation: slerpQuat263(a.left_rotation, b.left_rotation, p),
    right_rotation: slerpQuat263(a.right_rotation, b.right_rotation, p),
  };
  out.shadow_radius = num(prev.shadow_radius, 0) + (num(next.shadow_radius, 0) - num(prev.shadow_radius, 0)) * p;
  out.shadow_strength = num(prev.shadow_strength, 1) + (num(next.shadow_strength, 1) - num(prev.shadow_strength, 1)) * p;
  if (typeof prev.text_opacity === 'number' && typeof next.text_opacity === 'number') {
    out.text_opacity = Math.trunc(prev.text_opacity + (next.text_opacity - prev.text_opacity) * p);
  }
  if (typeof prev.background === 'number' && typeof next.background === 'number') {
    out.background = argbLerp263(prev.background, next.background, p);
  }
  return out;
}

// Interpolated display data at (tick + partial). Uses the previous data while
// an interpolation is running, then returns the target data.
export function sampleDisplayEntity263(e, partial = 0, tick) {
  if (!e || !e.data) return null;
  const t = tick === undefined ? (e.ticks | 0) : (tick | 0);
  const dur = e.data.interpolation_duration | 0;
  if (!e.prevData || dur <= 0) return clone(e.data);
  const p = displayInterpolationProgress263(e, t, partial);
  if (p >= 1) return clone(e.data);
  return interpolateDisplayData263(e.prevData, e.data, p);
}

function quatToMat3(q) {
  const [x, y, z, w] = quatNormalize263(q);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ];
}
function mat3Mul(a, b) {
  const o = new Array(9).fill(0);
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) {
    let s = 0;
    for (let k = 0; k < 3; k++) s += a[k * 3 + r] * b[c * 3 + k];
    o[c * 3 + r] = s;
  }
  return o;
}

// M = T * Rl * S * Rr (JOML Transformation.compose), column-major 4x4.
export function displayTransformationMatrix263(t) {
  const tr = t && Array.isArray(t.translation) ? t.translation : [0, 0, 0];
  const sc = t && Array.isArray(t.scale) ? t.scale : [1, 1, 1];
  const lr = t && Array.isArray(t.left_rotation) ? t.left_rotation : [0, 0, 0, 1];
  const rr = t && Array.isArray(t.right_rotation) ? t.right_rotation : [0, 0, 0, 1];
  const rl = quatToMat3(lr), rrm = quatToMat3(rr);
  const sm = [num(sc[0], 1), 0, 0, 0, num(sc[1], 1), 0, 0, 0, num(sc[2], 1)];
  const m3 = mat3Mul(mat3Mul(rl, sm), rrm);
  return [
    m3[0], m3[1], m3[2], 0,
    m3[3], m3[4], m3[5], 0,
    m3[6], m3[7], m3[8], 0,
    num(tr[0], 0), num(tr[1], 0), num(tr[2], 0), 1,
  ];
}

// Billboard render rotation as a quaternion [x, y, z, w] from camera degrees.
// fixed: none; vertical: yaw only; horizontal: pitch only; center: yaw * pitch.
export function billboardRotation263(mode, camYawDeg = 0, camPitchDeg = 0) {
  const m = normalizeBillboard263(mode);
  if (m === 'fixed') return [0, 0, 0, 1];
  const yaw = quatFromAxisAngle263(0, 1, 0, num(camYawDeg, 0) * Math.PI / 180);
  const pitch = quatFromAxisAngle263(1, 0, 0, num(camPitchDeg, 0) * Math.PI / 180);
  if (m === 'vertical') return yaw;
  if (m === 'horizontal') return pitch;
  return quatMultiply263(yaw, pitch);
}

// Plain text from a text_display JSON component (test/UI helper).
export function componentPlainText263(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') {
    const t = value.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return componentPlainText263(JSON.parse(t)); } catch { return value; }
    }
    return value;
  }
  if (Array.isArray(value)) return value.map(componentPlainText263).join('');
  if (typeof value === 'object') {
    let out = '';
    if (value.text !== undefined) out += String(value.text);
    else if (value.translate !== undefined) out += String(value.translate);
    if (Array.isArray(value.extra)) out += value.extra.map(componentPlainText263).join('');
    if (value.with && value.translate) out += ' ' + value.with.map(componentPlainText263).join(' ');
    return out;
  }
  return String(value);
}

export function displayPlainText263(eOrData) {
  const data = eOrData && eOrData.data ? eOrData.data : eOrData;
  if (!data) return '';
  if (typeof data.text_json === 'string') return componentPlainText263(data.text_json);
  return componentPlainText263(data.text);
}

// ---- map in item frame ------------------------------------------------------

export const FILLED_MAP_ITEM263_ID = 1238;

// True for the legacy filled map (id 358) and the 26.3 filled_map stack.
export function isFilledMapStack263(stack) {
  if (!stack) return false;
  for (const raw of [stack.name, stack.itemName, stack.name263, stack.itemName263]) {
    if (raw && bare(raw) === 'filled_map') return true;
  }
  if (stack.itemId263 !== undefined && Number(stack.itemId263) === FILLED_MAP_ITEM263_ID) return true;
  return (stack.id | 0) === 358;
}

// NBT values may be plain numbers or snbt/simplified {t,v} nodes.
function nbtNumber263(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'v')) return Number(v.v);
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// Map-in-frame data: map id and the 90-degree rotation step (rotation % 4).
export function frameMapInfo263(eOrStack, rotationOverride) {
  if (!eOrStack) return { isMap: false, mapId: null, rotation: 0, rotationStep: 0, nbt: null };
  const isEntity = eOrStack.item !== undefined || eOrStack.rotation !== undefined || eOrStack.kind === 'itemframe';
  const stack = isEntity ? eOrStack.item : eOrStack;
  const rotation = rotationOverride !== undefined ? (rotationOverride | 0)
    : (eOrStack.rotation !== undefined ? (eOrStack.rotation | 0) : 0);
  if (!stack || !isFilledMapStack263(stack)) {
    return { isMap: false, mapId: null, rotation, rotationStep: rotation % 8, itemRotationStep: rotation % 8, nbt: null };
  }
  let mapId = null;
  const nbt = stack.nbt;
  if (nbt && typeof nbt === 'object') {
    for (const k of ['MapId', 'map_id', 'Map', 'map']) {
      if (nbt[k] !== undefined && nbt[k] !== null) { mapId = nbtNumber263(nbt[k]); if (mapId !== null) break; }
    }
    if (mapId === null && nbt.components && typeof nbt.components === 'object') {
      const c = nbt.components['minecraft:map_id'];
      if (c && typeof c === 'object' && c.map_id !== undefined) mapId = nbtNumber263(c.map_id);
      else if (c !== undefined && c !== null) mapId = nbtNumber263(c);
    }
  }
  if (mapId === null || !Number.isFinite(mapId)) mapId = (stack.damage | 0);
  if (!Number.isFinite(mapId) || mapId < 0) mapId = 0;
  return { isMap: true, mapId, rotation, rotationStep: rotation % 4, itemRotationStep: rotation % 8, nbt: nbt || null };
}

// ---- 26.3 metadata entity names and metadata helpers ----------------------

// Legacy 1.8 mob type id -> real 26.3 entity name (same table as
// app/js/local/vanilla26/entities-live263.js). Client-side fallback when a
// spawn_entity_living packet has no name263 field.
export const LEGACY_MOB_NAME263 = Object.freeze({
  50: 'creeper', 51: 'skeleton', 52: 'spider', 53: 'giant', 54: 'zombie',
  55: 'slime', 56: 'ghast', 57: 'zombified_piglin', 58: 'enderman',
  59: 'cave_spider', 60: 'silverfish', 61: 'blaze', 62: 'magma_cube',
  63: 'ender_dragon', 64: 'wither', 65: 'bat', 66: 'witch', 67: 'endermite',
  68: 'guardian', 69: 'shulker', 90: 'pig', 91: 'sheep', 92: 'cow',
  93: 'chicken', 94: 'squid', 95: 'wolf', 96: 'mooshroom', 97: 'snow_golem',
  98: 'ocelot', 99: 'iron_golem', 100: 'horse', 101: 'rabbit', 102: 'turtle',
  103: 'drowned', 104: 'phantom', 105: 'cod', 106: 'salmon', 107: 'pufferfish',
  108: 'tropical_fish', 109: 'dolphin', 110: 'husk', 111: 'stray',
  112: 'polar_bear', 113: 'vindicator', 114: 'evoker', 115: 'vex',
  116: 'llama', 117: 'parrot', 118: 'zombie_horse', 119: 'donkey',
  120: 'villager', 121: 'allay', 122: 'armadillo', 123: 'axolotl', 124: 'bee',
  125: 'bogged', 126: 'breeze', 127: 'camel', 128: 'camel_husk', 129: 'cat',
  130: 'copper_golem', 131: 'creaking', 132: 'elder_guardian', 133: 'fox',
  134: 'frog', 135: 'happy_ghast', 136: 'glow_squid', 137: 'goat', 138: 'hoglin',
  139: 'illusioner', 140: 'mule', 141: 'nautilus', 142: 'panda', 143: 'parched',
  144: 'piglin', 145: 'piglin_brute', 146: 'pillager', 147: 'ravager',
  148: 'skeleton_horse', 149: 'sniffer', 150: 'strider', 151: 'sulfur_cube',
  152: 'tadpole', 153: 'trader_llama', 154: 'wandering_trader', 155: 'warden',
  156: 'wither_skeleton', 157: 'zoglin', 158: 'zombie_nautilus', 159: 'zombie_villager',
});

export function mobEntityName263(type) {
  return LEGACY_MOB_NAME263[type | 0] || null;
}

// Legacy 1.8 spawn_entity (object) type -> 26.3 entity name for the types
// that carry no name263 on the wire.
export const OBJECT_ENTITY_NAME263 = Object.freeze({
  1: 'oak_boat', 2: 'item', 10: 'minecart', 50: 'tnt', 51: 'end_crystal',
  60: 'arrow', 61: 'snowball', 62: 'egg', 63: 'fireball', 64: 'small_fireball',
  65: 'ender_pearl', 66: 'eye_of_ender', 70: 'falling_block', 71: 'item_frame',
  72: 'splash_potion', 73: 'experience_bottle', 75: 'splash_potion',
  76: 'firework_rocket', 77: 'leash_knot', 78: 'armor_stand', 90: 'fishing_bobber',
});

export function objectEntityName263(type) {
  return OBJECT_ENTITY_NAME263[type | 0] || null;
}

// 26.3 entity name for metadata lookup on any client entity record.
export function metadataEntityName263(e) {
  if (!e || typeof e !== 'object') return null;
  for (const c of [e.entityName263, e.name263, e.entity263 && e.entity263.name]) {
    if (c) {
      const n = bare(c);
      if (n) return n;
    }
  }
  if (e.kind === 'player') return 'player';
  if (e.kind === 'mob') return mobEntityName263(e.type);
  if (e.kind === 'armorstand') return 'armor_stand';
  const byKind = {
    item: 'item', arrow: 'arrow', tnt: 'tnt', falling: 'falling_block',
    itemframe: 'item_frame', painting: 'painting', fishhook: 'fishing_bobber',
    leash: 'leash_knot', cloud: 'area_effect_cloud', xp: 'experience_orb',
    display: e.displayType ? e.displayType + '_display' : null,
  };
  if (byKind[e.kind]) return byKind[e.kind];
  if (e.kind === 'boat') {
    const wood = bare(e.boatType || 'oak');
    if (wood === 'bamboo') return e.chest ? 'bamboo_chest_raft' : 'bamboo_raft';
    return wood + (e.chest ? '_chest_boat' : '_boat');
  }
  if (e.kind === 'minecart') return e.cartKind || 'minecart';
  if (e.kind === 'projectile') return objectEntityName263(e.type);
  if (e.kind === 'object') return objectEntityName263(e.type);
  return null;
}

// Unpack a 26.3 Display brightness override (block << 4 | sky << 20, -1 or
// null = none) into the client display data {block, sky} shape.
export function unpackDisplayBrightness263(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'object') return normalizeBrightness263(raw);
  const v = raw | 0;
  if (v < 0) return null;
  return { block: (v >> 4) & 0xffff, sky: (v >> 20) & 0xffff };
}

// Normalise a 26.3 block_state metadata value (global state id, or an object)
// into the block_state record display data uses.
export function blockStateValue263(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') return { name: null, properties: {}, state: raw | 0 };
  if (typeof raw === 'string') {
    const id = bare(raw);
    return { name: id || 'minecraft:air', properties: {}, state: 0 };
  }
  if (typeof raw === 'object') {
    const out = clone(raw);
    if (out.Name && !out.name) out.name = out.Name;
    if (out.state === undefined && Number.isFinite(out.id)) out.state = out.id | 0;
    if (!out.properties) out.properties = {};
    return out;
  }
  return null;
}

// Item display context: 26.3 byte/int id or name -> context name.
export function itemDisplayContext263(raw) {
  if (typeof raw === 'number') return ITEM_DISPLAY_CONTEXTS263[clamp(raw | 0, 0, ITEM_DISPLAY_CONTEXTS263.length - 1)];
  const s = String(raw === undefined || raw === null ? 'none' : raw).toLowerCase();
  return ITEM_DISPLAY_CONTEXTS263.includes(s) ? s : 'none';
}

// Apply a 26.3 metadata patch to a display entity record. Starts a display
// interpolation from the currently sampled data to the new target data, just
// like a display_update (data bytes in metadata are real 26.3 syncs).
export function applyDisplayMetaPatch263(e, patch, clientTick, entityTick) {
  if (!e || !e.data || !patch) return e;
  const eTick = Number.isFinite(entityTick) ? (entityTick | 0) : (e.ticks | 0);
  const rTick = Number.isFinite(clientTick) ? (clientTick | 0) : eTick;
  const prev = sampleDisplayEntity263(e, 0, eTick);
  const next = normalizeDisplayData263(e.displayType, patch, e.data);
  const dur = next.interpolation_duration | 0;
  const si = Math.max(0, next.start_interpolation | 0);
  e.prevData = dur > 0 ? prev : null;
  e.data = next;
  e.interpolationDuration = dur;
  e.interpStart = rTick;
  e.interpolationStartTick = eTick + si;
  e.displayUpdateCount = (e.displayUpdateCount | 0) + 1;
  return e;
}

// Leash holder normalisation helper (wire id 1 is the player).
export function normalizeLeashHolder263(holder, gameEntityId = 1) {
  if (holder === null || holder === undefined) return { holder: null, fence: null };
  if (typeof holder === 'object') {
    if (holder.type === 'player') return { holder: Number.isFinite(gameEntityId) ? gameEntityId : 1, fence: null };
    if (holder.type === 'fence') return { holder: null, fence: { x: holder.x | 0, y: holder.y | 0, z: holder.z | 0 } };
    if (Number.isFinite(holder.id)) return normalizeLeashHolder263(holder.id, gameEntityId);
    return { holder: null, fence: null };
  }
  const id = holder | 0;
  if (id === 0 || id === -1) return { holder: null, fence: null };
  if (id === 1) return { holder: Number.isFinite(gameEntityId) ? gameEntityId : 1, fence: null };
  return { holder: id, fence: null };
}

export default {
  OTHER_ENTITY_INFO263, entityInfo263, entity263FieldsFromPacket,
  BOAT_WOODS263, BOATS263, boatInfo263ByIndex, boatInfo263ByName, boatFromPacket263,
  CART_TYPES263, cartInfo263ByType, cartLabel263, cartFromPacket263,
  FRAME_KINDS263, frameKind263, frameFromPacket263, frameBox263, frameDropInfo263,
  bobberFromPacket263, leashKnotFromPacket263,
  legacyPaintingVariantId263, paintingVariantInfo263, paintingFromPacket263,
  CLOUD_DEFAULTS263, cloudFromPacket263, cloudRadiusUpdate263,
  DISPLAY_BILLBOARDS263, DISPLAY_FLAGS263, DISPLAY_KINDS263, displayKind263,
  normalizeBillboard263, quatNormalize263, quatMultiply263, quatFromAxisAngle263,
  slerpQuat263, normalizeTransformation263, defaultDisplayData263,
  alignFromFlags263, normalizeBrightness263, normalizeDisplayData263, textJson263,
  convertDisplayStartTick263, displayFromPacket263, applyDisplayUpdate263, displayInterpolationProgress263,
  argbLerp263, interpolateDisplayData263, sampleDisplayEntity263,
  displayTransformationMatrix263, billboardRotation263,
  componentPlainText263, displayPlainText263,
  FILLED_MAP_ITEM263_ID, isFilledMapStack263, frameMapInfo263, normalizeLeashHolder263,
  LEGACY_MOB_NAME263, mobEntityName263, OBJECT_ENTITY_NAME263, objectEntityName263,
  metadataEntityName263, unpackDisplayBrightness263, blockStateValue263,
  itemDisplayContext263, applyDisplayMetaPatch263,
};
