// display263.js — real 26.3 display entities (item_display, block_display,
// text_display).
//
// Ported from Minecraft 26.3 Display.java, Display.ItemDisplay,
// Display.BlockDisplay and Display.TextDisplay (verified against the
// decompiled 26.3 source on mc-packet-reference.netlify.app/26.x):
//   * entity registry ids 73 (item_display), 15 (block_display) and 135
//     (text_display), dimensions 0 x 0;
//   * transformation: translation [0,0,0], left_rotation [0,0,0,1],
//     scale [1,1,1], right_rotation [0,0,0,1];
//   * interpolation_duration 0, start_interpolation 0, teleport_duration
//     0..59 (clamped), billboard fixed|vertical|horizontal|center (ids 0..3),
//     brightness {sky, block} 0..15 or null (packed -1), view_range 1,
//     shadow_radius 0, shadow_strength 1, width 0, height 0,
//     glow_color_override -1;
//   * text_display: line_width 200, background 0x40000000, text_opacity -1
//     (signed byte), flags shadow=1, see_through=2, default_background=4,
//     align_left=8, align_right=16 (center when neither align bit is set);
//   * item_display: item stack + item_display context (none,
//     thirdperson_lefthand, thirdperson_righthand, firstperson_lefthand,
//     firstperson_righthand, head, gui, ground, fixed, on_shelf);
//   * block_display: block_state resolved to a real 26.3 global state id;
//   * interpolation: on a data change the previous transformation is kept and
//     slerped/lerped over interpolation_duration ticks, starting
//     start_interpolation ticks after the update
//     (calculateInterpolationProgress = clamp((ticks + partial) / duration)).
//
// Placement is /summon style: createDisplay263 takes an SNBT string (parsed
// with app/js/protocol/snbt.js) or a plain object. The server keeps records
// in `s.displays` (Map keyed by entity id) and sends `spawn_entity_display` /
// `display_update` packets (see out/ITEM3-CONTRACT.md). packDisplays263 /
// loadDisplays263 / displayNbt263 store the state in saves.
import { parseSnbt } from '../../protocol/snbt.js';
import { simplify } from '../../protocol/nbt.js';
import { getEntity263ByName } from '../../world/entities263.js';
import { baseEntityValues263, spawnMeta263, sendMetaDiff263, sharedFlags263 } from './other-meta263.js';
import {
  getBlock263ByName, stateWith263, defaultState263, describeState263,
} from '../../world/blocks263.js';
import { liveItemIdByName } from '../../world/live263.js';

export const DISPLAY_ENTITY_NAMES263 = Object.freeze(['item_display', 'block_display', 'text_display']);
export const DISPLAY_BILLBOARDS263 = Object.freeze(['fixed', 'vertical', 'horizontal', 'center']);
export const ITEM_DISPLAY_CONTEXTS263 = Object.freeze([
  'none', 'thirdperson_lefthand', 'thirdperson_righthand',
  'firstperson_lefthand', 'firstperson_righthand', 'head', 'gui', 'ground',
  'fixed', 'on_shelf',
]);
export const TEXT_FLAGS263 = Object.freeze({
  SHADOW: 1, SEE_THROUGH: 2, DEFAULT_BACKGROUND: 4, ALIGN_LEFT: 8, ALIGN_RIGHT: 16,
});
export const TEXT_DEFAULT_BACKGROUND263 = 1073741824; // 0x40000000
export const TEXT_DEFAULT_LINE_WIDTH263 = 200;
export const TEXT_DEFAULT_OPACITY263 = -1;
export const NO_BRIGHTNESS_OVERRIDE263 = -1;
export const NO_GLOW_COLOR_OVERRIDE263 = -1;

const FALLBACK_IDS = { item_display: 73, block_display: 15, text_display: 135 };
const KIND_ALIASES = { item: 'item_display', block: 'block_display', text: 'text_display' };

function bare(name) {
  return String(name || '').replace(/^minecraft:/, '');
}
function prefix(name) {
  const b = bare(name);
  return b ? 'minecraft:' + b : '';
}

// 26.3 EntityType info for a display name ('item_display', 'minecraft:item_display',
// or the short alias 'item').
export function displayType263(typeName) {
  let n = bare(typeName).toLowerCase();
  n = KIND_ALIASES[n] || n;
  const kind = n.replace(/_display$/, '');
  if (!['item', 'block', 'text'].includes(kind) || !FALLBACK_IDS[n]) return null;
  const reg = getEntity263ByName(n);
  const id = reg ? reg.id : FALLBACK_IDS[n];
  const width = reg ? reg.width : 0;
  const height = reg ? reg.height : 0;
  return {
    kind, entityName: n, fullName: 'minecraft:' + n, entityId: id, width, height,
    entity263: { id, name: n, width, height },
  };
}

export function displayEntityNameForKind263(kind) {
  const t = displayType263(kind);
  return t ? t.fullName : null;
}

function kindFromEntityName263(name) {
  const n = bare(name).toLowerCase();
  if (n === 'item_display' || n === 'block_display' || n === 'text_display') return n.replace(/_display$/, '');
  return null;
}

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function num(v, d = 0) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : d;
}
function intVal(v, d = 0) {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : d;
}
function boolVal(v) {
  if (v === true || v === 1 || v === 'true' || v === '1b' || v === '1') return true;
  return false;
}

// Entity base NBT flags carried by every Display (Display extends Entity):
// Silent, NoGravity, Glowing, Invulnerable, CustomName/Visible, Air, Tags.
function readEntityFlags263(src) {
  const o = src && typeof src === 'object' ? src : {};
  const val = (a, b) => (o[a] !== undefined ? o[a] : o[b]);
  return {
    silent: boolVal(val('Silent', 'silent')),
    noGravity: boolVal(val('NoGravity', 'noGravity')),
    glowing: boolVal(val('Glowing', 'glowing')),
    invulnerable: boolVal(val('Invulnerable', 'invulnerable')),
    customName: val('CustomName', 'customName') ?? null,
    customNameVisible: boolVal(val('CustomNameVisible', 'customNameVisible')),
    air: val('Air', 'air') !== undefined ? intVal(val('Air', 'air'), 300) : 300,
    tags: Array.isArray(o.Tags) ? o.Tags.slice() : (Array.isArray(o.tags) ? o.tags.slice() : null),
    portalCooldown: val('PortalCooldown', 'portalCooldown') !== undefined ? intVal(val('PortalCooldown', 'portalCooldown'), 0) : 0,
    fallDistance: val('FallDistance', 'fallDistance') !== undefined ? num(val('FallDistance', 'fallDistance'), 0) : 0,
    fireTicks: val('Fire', 'fireTicks') !== undefined ? intVal(val('Fire', 'fireTicks'), 0) : 0,
  };
}
function isTypedTag(v) {
  return v && typeof v === 'object' && !Array.isArray(v) &&
    typeof v.t === 'number' && Object.prototype.hasOwnProperty.call(v, 'v') &&
    Object.keys(v).every((k) => k === 't' || k === 'v');
}

function toPlain(v, depth = 0) {
  if (depth > 64) return null;
  if (v === null || v === undefined) return v;
  if (typeof v !== 'object') return v;
  if (isTypedTag(v)) return simplify(v);
  if (Array.isArray(v)) return v.map((x) => toPlain(x, depth + 1));
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = toPlain(val, depth + 1);
  return out;
}

function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone);
  const out = {};
  for (const [k, val] of Object.entries(v)) out[k] = deepClone(val);
  return out;
}

// Accepts an SNBT string (26.3 /summon NBT), a JSON string, a plain object or
// nothing. Returns a plain JS object.
export function parseDisplayInput263(input) {
  if (input === null || input === undefined) return {};
  if (typeof input === 'string') {
    const s = input.trim();
    if (!s) return {};
    try {
      const tag = parseSnbt(s);
      const plain = simplify(tag);
      if (plain && typeof plain === 'object' && !Array.isArray(plain)) return plain;
      return {};
    } catch (e) {
      try {
        const j = JSON.parse(s);
        if (j && typeof j === 'object' && !Array.isArray(j)) return j;
      } catch { /* fall through to the SNBT error */ }
      throw e;
    }
  }
  if (typeof input !== 'object') return {};
  if (isTypedTag(input)) {
    const p = simplify(input);
    return p && typeof p === 'object' ? p : {};
  }
  return toPlain(input);
}

// ---- geometry helpers ------------------------------------------------------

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
  if (dot > 0.9995) {
    return quatNormalize263(qa.map((v, i) => v + (qb[i] - v) * p));
  }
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

function quatToMat3(q) {
  const [x, y, z, w] = quatNormalize263(q);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ]; // column-major 3x3: m[col*3 + row]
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

// JOML Transformation.compose(translation, leftRotation, scale, rightRotation):
// M = T * Rl * S * Rr. Returns a column-major 4x4 (translation in m[12..14]).
export function transformMatrix263(t) {
  const tr = t && Array.isArray(t.translation) ? t.translation : [0, 0, 0];
  const sc = t && Array.isArray(t.scale) ? t.scale : [1, 1, 1];
  const lr = t && Array.isArray(t.left_rotation) ? t.left_rotation : [0, 0, 0, 1];
  const rr = t && Array.isArray(t.right_rotation) ? t.right_rotation : [0, 0, 0, 1];
  const rl = quatToMat3(lr);
  const rrm = quatToMat3(rr);
  const s = [num(sc[0], 1), num(sc[1], 1), num(sc[2], 1)];
  const sm = [s[0], 0, 0, 0, s[1], 0, 0, 0, s[2]];
  const m3 = mat3Mul(mat3Mul(rl, sm), rrm);
  return [
    m3[0], m3[1], m3[2], 0,
    m3[3], m3[4], m3[5], 0,
    m3[6], m3[7], m3[8], 0,
    num(tr[0], 0), num(tr[1], 0), num(tr[2], 0), 1,
  ];
}

function normalizeBillboard263(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return DISPLAY_BILLBOARDS263[clamp(v, 0, 3)];
  const s = String(v === undefined || v === null ? 'fixed' : v).toLowerCase();
  return DISPLAY_BILLBOARDS263.includes(s) ? s : 'fixed';
}
export function billboardId263(name) {
  const i = DISPLAY_BILLBOARDS263.indexOf(normalizeBillboard263(name));
  return i < 0 ? 0 : i;
}

function normalizeItemContext263(v) {
  if (typeof v === 'number' && Number.isInteger(v)) return ITEM_DISPLAY_CONTEXTS263[clamp(v, 0, 9)];
  const s = String(v === undefined || v === null ? 'none' : v).toLowerCase();
  return ITEM_DISPLAY_CONTEXTS263.includes(s) ? s : 'none';
}
export function itemDisplayContext263(v) { return normalizeItemContext263(v); }

export function parseTransformation263(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const vec3 = (v, d) => (Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d.slice());
  return {
    translation: vec3(src.translation, [0, 0, 0]),
    left_rotation: src.left_rotation !== undefined ? quatNormalize263(src.left_rotation) : [0, 0, 0, 1],
    scale: vec3(src.scale, [1, 1, 1]),
    right_rotation: src.right_rotation !== undefined ? quatNormalize263(src.right_rotation) : [0, 0, 0, 1],
  };
}

export function parseBrightness263(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object') return null;
  const block = clamp(intVal(raw.block !== undefined ? raw.block : raw.Block, 0), 0, 15);
  const sky = clamp(intVal(raw.sky !== undefined ? raw.sky : raw.Sky, 0), 0, 15);
  return { sky, block };
}
// LightCoordsUtil.pack(block, sky) = block << 4 | sky << 20; null packs to -1.
export function packBrightness263(b) {
  if (!b) return NO_BRIGHTNESS_OVERRIDE263;
  return (clamp(intVal(b.block, 0), 0, 15) << 4) | (clamp(intVal(b.sky, 0), 0, 15) << 20);
}
export function unpackBrightness263(packed) {
  const v = intVal(packed, -1);
  if (v === -1) return null;
  return { block: (v >> 4) & 15, sky: (v >> 20) & 15 };
}

function defaultAirState263() {
  try { return defaultState263('air'); } catch { return 0; }
}

// BlockState codec in 26.3 NBT: a string "minecraft:oak_stairs[facing=east,
// half=top]" or a compound {Name, Properties}. Unknown names fall back to air
// (Blocks.AIR.defaultBlockState() in Java). Returns { name, properties, state }.
export function resolveBlockState263(raw) {
  let name = null;
  let props = {};
  if (typeof raw === 'string') {
    const s = raw.trim();
    const m = s.match(/^(?:minecraft:)?([a-zA-Z0-9_]+)(?:\[([^\]]*)\])?$/);
    if (m) {
      name = m[1];
      if (m[2]) {
        for (const part of m[2].split(',')) {
          const [k, v] = part.split('=');
          if (k && v !== undefined) props[k.trim()] = v.trim();
        }
      }
    }
  } else if (raw && typeof raw === 'object') {
    if (Number.isInteger(raw.state) && typeof raw.name === 'string') {
      name = bare(raw.name);
      props = raw.properties && typeof raw.properties === 'object' ? { ...raw.properties } : {};
    } else {
      const nm = raw.Name !== undefined ? raw.Name : raw.name;
      if (typeof nm === 'string') {
        name = bare(nm);
        const p = raw.Properties !== undefined ? raw.Properties : raw.properties;
        if (p && typeof p === 'object') {
          for (const [k, v] of Object.entries(p)) props[k] = typeof v === 'string' ? v : String(v);
        }
      }
    }
  }
  if (!name) {
    return { name: 'minecraft:air', properties: {}, state: defaultAirState263() };
  }
  try {
    if (!getBlock263ByName(name)) {
      return { name: 'minecraft:air', properties: {}, state: defaultAirState263() };
    }
    const state = stateWith263(name, props);
    const desc = describeState263(state);
    return {
      name: 'minecraft:' + name,
      properties: desc && desc.props ? { ...desc.props } : props,
      state,
    };
  } catch {
    // BlockState.CODEC rejects an unknown property value, and Display.java uses
    // .orElse(Blocks.AIR.defaultBlockState()), so unresolvable states become air.
    return { name: 'minecraft:air', properties: {}, state: defaultAirState263() };
  }
}

function parseItemStack263(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const b = bare(raw);
    if (!b) return null;
    return { name: 'minecraft:' + b, bare: b, count: 1, components: null, nbtTag: null };
  }
  if (typeof raw !== 'object') return null;
  const idRaw = raw.id !== undefined ? raw.id : (raw.Id !== undefined ? raw.Id : raw.name);
  if (typeof idRaw !== 'string' || !bare(idRaw)) return null;
  const b = bare(idRaw);
  const countRaw = raw.count !== undefined ? raw.count : (raw.Count !== undefined ? raw.Count : 1);
  const count = Math.max(1, intVal(countRaw, 1));
  const components = raw.components !== undefined ? toPlain(raw.components)
    : (raw.Components !== undefined ? toPlain(raw.Components) : (raw.tag !== undefined ? toPlain(raw.tag) : null));
  return { name: 'minecraft:' + b, bare: b, count, components, nbtTag: raw.tag !== undefined ? toPlain(raw.tag) : null };
}

// Resolve a bare 26.3 item name to its live local row id. Uses the server
// resolver when present, then the live tables (which the browser initialises
// from the item data), so loaded displays and standalone tools still get a
// real stack id instead of null.
function lookupItemRowId263(s, bareName) {
  const b = bare(bareName);
  if (!b) return null;
  try {
    if (s && typeof s.itemId263ForDrop === 'function') {
      const r = s.itemId263ForDrop(b);
      if (r !== null && r !== undefined) return r | 0;
    }
  } catch { /* fall through */ }
  try {
    if (s && typeof s.itemIdOf === 'function') {
      const r = s.itemIdOf('minecraft:' + b);
      if (r !== null && r !== undefined) return r | 0;
    }
  } catch { /* fall through */ }
  try {
    if (s && Array.isArray(s.itemsData)) {
      for (const it of s.itemsData) if (it && bare(it.name) === b) return it.id | 0;
    }
  } catch { /* fall through */ }
  try {
    const r = liveItemIdByName(b);
    if (r !== null && r !== undefined) return r | 0;
  } catch { /* fall through */ }
  return null;
}

function resolveItemStackForDisplay(s, parsed) {
  if (!parsed) return null;
  const rowId = lookupItemRowId263(s, parsed.bare);
  const out = { name: parsed.bare, count: parsed.count, components: parsed.components };
  if (rowId !== null && rowId !== undefined) {
    out.id = rowId | 0;
    out.damage = 0;
    out.nbt = parsed.nbtTag || null;
  } else {
    out.id = null;
  }
  return out;
}

function normalizeText263(raw) {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return toPlain(raw);
  if (typeof raw === 'object') return toPlain(raw);
  return String(raw);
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
export function alignFromFlags263(flags) {
  const f = flags | 0;
  if (f & TEXT_FLAGS263.ALIGN_LEFT) return 'left';
  if (f & TEXT_FLAGS263.ALIGN_RIGHT) return 'right';
  return 'center';
}

export function defaultDisplayData263(kind) {
  const common = {
    transformation: parseTransformation263({}),
    interpolation_duration: 0,
    start_interpolation: 0,
    teleport_duration: 0,
    billboard: 'fixed',
    brightness: null,
    view_range: 1.0,
    shadow_radius: 0.0,
    shadow_strength: 1.0,
    width: 0.0,
    height: 0.0,
    glow_color_override: NO_GLOW_COLOR_OVERRIDE263,
  };
  if (kind === 'block') {
    return { ...common, block_state: { name: 'minecraft:air', properties: {}, state: defaultAirState263() } };
  }
  if (kind === 'item') {
    return { ...common, item: null, item_stack: null, item_display: 'none' };
  }
  if (kind === 'text') {
    return {
      ...common, text: '', text_json: textJson263(''), line_width: TEXT_DEFAULT_LINE_WIDTH263,
      background: TEXT_DEFAULT_BACKGROUND263, text_opacity: TEXT_DEFAULT_OPACITY263,
      flags: 0, alignment: 'center', shadow: false, see_through: false, default_background: false,
    };
  }
  return common;
}

// Parse one SNBT/object input into a display data record of `kind`, merging
// onto `base` (present on updates, absent on create).
export function parseDisplayData263(s, kind, rawInput, base = null) {
  const raw = typeof rawInput === 'string' ? parseDisplayInput263(rawInput)
    : (rawInput && typeof rawInput === 'object' ? toPlain(rawInput) : {});
  const out = base ? deepClone(base) : defaultDisplayData263(kind);
  const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);

  if (has('transformation')) out.transformation = parseTransformation263(raw.transformation);
  if (has('interpolation_duration')) out.interpolation_duration = Math.max(0, intVal(raw.interpolation_duration, 0));
  if (has('start_interpolation')) out.start_interpolation = Math.max(0, intVal(raw.start_interpolation, 0));
  if (has('teleport_duration')) out.teleport_duration = clamp(intVal(raw.teleport_duration, 0), 0, 59);
  if (has('billboard')) out.billboard = normalizeBillboard263(raw.billboard);
  if (has('brightness')) out.brightness = parseBrightness263(raw.brightness);
  if (has('view_range')) out.view_range = num(raw.view_range, 1.0);
  if (has('shadow_radius')) out.shadow_radius = num(raw.shadow_radius, 0.0);
  if (has('shadow_strength')) out.shadow_strength = num(raw.shadow_strength, 1.0);
  if (has('width')) out.width = num(raw.width, 0.0);
  if (has('height')) out.height = num(raw.height, 0.0);
  if (has('glow_color_override')) out.glow_color_override = intVal(raw.glow_color_override, -1);

  if (kind === 'block') {
    if (has('block_state')) out.block_state = resolveBlockState263(raw.block_state);
    else if (!out.block_state) out.block_state = resolveBlockState263(null);
  } else if (kind === 'item') {
    if (has('item')) {
      out.item = parseItemStack263(raw.item);
      out.item_stack = resolveItemStackForDisplay(s, out.item);
      if (out.item_stack && out.item_stack.id === null && base && base.item_stack && base.item_stack.id !== null &&
        base.item && out.item && base.item.name === out.item.name) {
        out.item_stack = base.item_stack;
      }
    } else if (!Object.prototype.hasOwnProperty.call(out, 'item')) {
      out.item = null;
      out.item_stack = null;
    }
    if (has('item_display')) out.item_display = normalizeItemContext263(raw.item_display);
    else if (!out.item_display) out.item_display = 'none';
  } else if (kind === 'text') {
    if (has('text')) out.text = normalizeText263(raw.text);
    out.text_json = textJson263(out.text);
    if (has('line_width')) out.line_width = intVal(raw.line_width, TEXT_DEFAULT_LINE_WIDTH263);
    if (has('background')) out.background = intVal(raw.background, TEXT_DEFAULT_BACKGROUND263);
    if (has('text_opacity')) out.text_opacity = intVal(raw.text_opacity, TEXT_DEFAULT_OPACITY263);
    let flags = Number.isInteger(out.flags) ? (out.flags & 31) : 0;
    for (const [key, bit] of [['shadow', TEXT_FLAGS263.SHADOW], ['see_through', TEXT_FLAGS263.SEE_THROUGH], ['default_background', TEXT_FLAGS263.DEFAULT_BACKGROUND]]) {
      if (has(key)) {
        if (boolVal(raw[key])) flags |= bit; else flags &= ~bit;
      }
    }
    if (has('alignment')) {
      const al = String(raw.alignment).toLowerCase();
      flags &= ~(TEXT_FLAGS263.ALIGN_LEFT | TEXT_FLAGS263.ALIGN_RIGHT);
      if (al === 'left') flags |= TEXT_FLAGS263.ALIGN_LEFT;
      else if (al === 'right') flags |= TEXT_FLAGS263.ALIGN_RIGHT;
    }
    if (has('flags')) flags = intVal(raw.flags, flags) & 31;
    out.flags = flags;
    out.alignment = alignFromFlags263(flags);
    out.shadow = !!(flags & TEXT_FLAGS263.SHADOW);
    out.see_through = !!(flags & TEXT_FLAGS263.SEE_THROUGH);
    out.default_background = !!(flags & TEXT_FLAGS263.DEFAULT_BACKGROUND);
  }
  return out;
}

// Snapshot sent to the client and used for interpolation.
export function displayPacketData263(d) {
  const out = deepClone(d.data);
  if (d.displayType === 'text') {
    out.text_json = textJson263(out.text);
    out.alignment = alignFromFlags263(out.flags | 0);
    out.shadow = !!(out.flags & TEXT_FLAGS263.SHADOW);
    out.see_through = !!(out.flags & TEXT_FLAGS263.SEE_THROUGH);
    out.default_background = !!(out.flags & TEXT_FLAGS263.DEFAULT_BACKGROUND);
  }
  if (d.displayType === 'block' && out.block_state) {
    out.block_state = { ...out.block_state };
  }
  return out;
}

function displayItemStackValue263(data, s) {
  let st = data && data.item_stack ? data.item_stack : null;
  if (!(st && Number.isInteger(st.id) && st.id > 0 && st.id < 65536)) {
    const src = data && data.item ? data.item : null;
    if (src) {
      const parsed = typeof src === 'string' ? parseItemStack263(src)
        : (typeof src === 'object' && (src.name || src.id || src.Id) ? parseItemStack263(src) : null);
      if (parsed) {
        const rowId = lookupItemRowId263(s, parsed.bare);
        st = {
          name: parsed.bare, count: parsed.count, id: rowId,
          damage: st && Number.isFinite(st.damage) ? (st.damage | 0) : 0,
          nbt: parsed.nbtTag || (st && st.nbt) || null,
        };
      }
    }
  }
  if (st && Number.isInteger(st.id) && st.id > 0 && st.id < 65536) {
    return { id: st.id | 0, count: Math.max(1, st.count | 0), damage: st.damage | 0, nbt: st.nbt || null };
  }
  const src = data && data.item ? data.item : null;
  if (src && Number.isInteger(src.id) && src.id > 0 && src.id < 65536) {
    return { id: src.id | 0, count: Math.max(1, src.count | 0), damage: 0, nbt: src.nbtTag || null };
  }
  return null;
}

// Real 26.3 Display metadata (Entity shared fields + the 15 Display accessors)
// plus the subclass accessors: ItemDisplay item stack/context, BlockDisplay
// block state and TextDisplay text/line width/background/opacity/flags.
export function displayMetaValues263(d, s) {
  const data = (d && d.data) || defaultDisplayData263(d && d.displayType);
  const tr = data.transformation || parseTransformation263({});
  const v3 = (a) => ({ x: num(a && a[0], 0), y: num(a && a[1], 0), z: num(a && a[2], 0) });
  const q4 = (a) => ({ x: num(a && a[0], 0), y: num(a && a[1], 0), z: num(a && a[2], 0), w: num(a && a[3], 1) });
  const values = {
    ...baseEntityValues263({
      flags: sharedFlags263({ onFire: ((d && d.fireTicks) | 0) > 0, glowing: !!(d && d.glowing) }),
      silent: !!(d && d.silent),
      noGravity: !!(d && d.noGravity),
      airSupply: d && Number.isFinite(d.air) ? d.air | 0 : 300,
      customName: d && d.customName !== undefined ? d.customName : null,
      customNameVisible: !!(d && d.customNameVisible),
    }),
    DATA_TRANSFORMATION_INTERPOLATION_START_DELTA_TICKS_ID: data.start_interpolation | 0,
    DATA_TRANSFORMATION_INTERPOLATION_DURATION_ID: data.interpolation_duration | 0,
    DATA_POS_ROT_INTERPOLATION_DURATION_ID: data.teleport_duration | 0,
    DATA_TRANSLATION_ID: v3(tr.translation),
    DATA_SCALE_ID: v3(tr.scale),
    DATA_LEFT_ROTATION_ID: q4(tr.left_rotation),
    DATA_RIGHT_ROTATION_ID: q4(tr.right_rotation),
    DATA_BILLBOARD_RENDER_CONSTRAINTS_ID: billboardId263(data.billboard),
    DATA_BRIGHTNESS_OVERRIDE_ID: packBrightness263(data.brightness),
    DATA_VIEW_RANGE_ID: data.view_range,
    DATA_SHADOW_RADIUS_ID: data.shadow_radius,
    DATA_SHADOW_STRENGTH_ID: data.shadow_strength,
    DATA_WIDTH_ID: data.width,
    DATA_HEIGHT_ID: data.height,
    DATA_GLOW_COLOR_OVERRIDE_ID: data.glow_color_override | 0,
  };
  if (d.displayType === 'item') {
    values.DATA_ITEM_STACK_ID = displayItemStackValue263(data, s);
    values.DATA_ITEM_DISPLAY_ID = Math.max(0, ITEM_DISPLAY_CONTEXTS263.indexOf(data.item_display || 'none'));
  } else if (d.displayType === 'block') {
    values.DATA_BLOCK_STATE_ID = data.block_state && Number.isInteger(data.block_state.state) ? (data.block_state.state | 0) : 0;
  } else if (d.displayType === 'text') {
    values.DATA_TEXT_ID = typeof data.text === 'string' ? data.text : textJson263(data.text);
    values.DATA_LINE_WIDTH_ID = data.line_width | 0;
    values.DATA_BACKGROUND_COLOR_ID = data.background | 0;
    values.DATA_TEXT_OPACITY_ID = data.text_opacity | 0;
    values.DATA_STYLE_FLAGS_ID = data.flags | 0;
  }
  return values;
}

/** Snapshot for spawn; records it on d._meta263Sent for later diffs. */
export function displaySpawnMeta263(d, s) {
  return spawnMeta263(d.entityName, displayMetaValues263(d, s), d);
}

export function displaySpawnPacket263(d, s) {
  return {
    name: 'spawn_entity_display', entityId: d.eid, displayType: d.displayType,
    x: d.x, y: d.y, z: d.z, yaw: d.yaw || 0, pitch: d.pitch || 0, silent: !!d.silent,
    data: displayPacketData263(d), name263: d.fullName || displayEntityNameForKind263(d.displayType),
    entity263: { id: d.entityId, name: d.entityName, width: num(d.width, 0), height: num(d.height, 0) },
    metadata: displaySpawnMeta263(d, s),
  };
}

// Create and register a display entity. input is an SNBT string or object
// (same fields as /summon <type> ~ ~ ~ {...}).
export function createDisplay263(s, typeName, x, y, z, input) {
  const info = displayType263(typeName);
  if (!info) throw new Error('unknown display entity: ' + typeName);
  const raw = parseDisplayInput263(input);
  const data = parseDisplayData263(s, info.kind, raw);
  if (typeof s.nextEid !== 'number') s.nextEid = 1000;
  const eid = s.nextEid++;
  const tick = (s.tickN | 0) || 0;
  // 26.3 /summon NBT stores Rotation:[yaw, pitch]; accept lowercase yaw/pitch too.
  const rot = Array.isArray(raw.Rotation) ? raw.Rotation : (Array.isArray(raw.rotation) ? raw.rotation : null);
  const yaw = num(rot ? rot[0] : raw.yaw, 0);
  const pitch = num(rot ? rot[1] : raw.pitch, 0);
  const rec = {
    eid, id: eid, kind: 'display', displayType: info.kind,
    entityName: info.entityName, fullName: info.fullName, entityId: info.entityId,
    width: info.width, height: info.height,
    x: num(x, 0), y: num(y, 0), z: num(z, 0),
    yaw, pitch,
    prevX: num(x, 0), prevY: num(y, 0), prevZ: num(z, 0),
    prevYaw: yaw, prevPitch: pitch,
    ...readEntityFlags263(raw),
    data, prevData: null, interpolationStartTick: tick + (data.start_interpolation | 0),
    updateTick: tick, tickCount: 0,
  };
  if (!s.displays) s.displays = new Map();
  s.displays.set(eid, rec);
  if (typeof s.send === 'function') s.send(displaySpawnPacket263(rec, s));
  return rec;
}

export function displayInterpolationProgress263(d, tick, partial = 0) {
  const dur = d && d.data ? (d.data.interpolation_duration | 0) : 0;
  if (dur <= 0) return 1;
  const start = d && d.interpolationStartTick !== undefined ? (d.interpolationStartTick | 0) : 0;
  const ticksSince = ((tick | 0) - start) + num(partial, 0);
  // Mth.inverseLerp(partialTicksSinceLastUpdate, 0, duration)
  return clamp(ticksSince / dur, 0, 1);
}

// Display.TransformationInterpolator: slerp rotations, lerp translation/scale.
export function interpolateDisplay263(prev, next, t) {
  const p = clamp(t, 0, 1);
  const out = deepClone(next);
  if (!prev) return out;
  const a = prev.transformation || parseTransformation263({});
  const b = next.transformation || parseTransformation263({});
  // translation/scale defaults differ, so read both sides through full vectors
  const at = Array.isArray(a.translation) ? a.translation : [0, 0, 0];
  const bt = Array.isArray(b.translation) ? b.translation : [0, 0, 0];
  const as = Array.isArray(a.scale) ? a.scale : [1, 1, 1];
  const bs = Array.isArray(b.scale) ? b.scale : [1, 1, 1];
  out.transformation = {
    translation: [0, 1, 2].map((i) => num(at[i], 0) + (num(bt[i], 0) - num(at[i], 0)) * p),
    scale: [0, 1, 2].map((i) => num(as[i], 1) + (num(bs[i], 1) - num(as[i], 1)) * p),
    left_rotation: slerpQuat263(a.left_rotation || [0, 0, 0, 1], b.left_rotation || [0, 0, 0, 1], p),
    right_rotation: slerpQuat263(a.right_rotation || [0, 0, 0, 1], b.right_rotation || [0, 0, 0, 1], p),
  };
  out.shadow_radius = num(prev.shadow_radius, 0) + (num(next.shadow_radius, 0) - num(prev.shadow_radius, 0)) * p;
  out.shadow_strength = num(prev.shadow_strength, 1) + (num(next.shadow_strength, 1) - num(prev.shadow_strength, 1)) * p;
  if (next.text_opacity !== undefined && prev.text_opacity !== undefined) {
    out.text_opacity = Math.trunc(num(prev.text_opacity, -1) + (num(next.text_opacity, -1) - num(prev.text_opacity, -1)) * p);
  }
  if (next.background !== undefined && prev.background !== undefined) {
    out.background = argbLerp263(intVal(prev.background, 0), intVal(next.background, 0), p);
  }
  return out;
}

// ARGB.srgbLerp: linear per-channel interpolation in sRGB space.
export function argbLerp263(a, b, t) {
  const p = clamp(t, 0, 1);
  const ch = (v, sh) => (v >>> sh) & 255;
  const mix = (sh) => Math.trunc(ch(a, sh) + (ch(b, sh) - ch(a, sh)) * p) & 255;
  return ((mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
}

export function sampleDisplay263(d, tick, partial = 0) {
  if (!d) return null;
  if (!d.prevData || (d.data.interpolation_duration | 0) <= 0) return deepClone(d.data);
  const p = displayInterpolationProgress263(d, tick, partial);
  if (p >= 1) return deepClone(d.data);
  return interpolateDisplay263(d.prevData, d.data, p);
}

// Update data of a live display. The client receives display_update with the
// full data and the server tick that starts the interpolation.
export function updateDisplay263(s, eid, changesInput) {
  const d = s && s.displays && s.displays.get(eid);
  if (!d) return null;
  const raw = parseDisplayInput263(changesInput);
  const tick = (s.tickN | 0) || 0;
  const before = sampleDisplay263(d, tick, 0);
  const next = parseDisplayData263(s, d.displayType, raw, d.data);
  d.prevData = before;
  d.data = next;
  d.interpolationStartTick = tick + (next.start_interpolation | 0);
  d.updateTick = tick;
  if (typeof s.send === 'function') {
    s.send({
      name: 'display_update', entityId: eid, data: displayPacketData263(d),
      interpolationStart: tick,
    });
  }
  sendMetaDiff263(s, d, d.entityName, displayMetaValues263(d, s));
  return d;
}

export function teleportDisplay263(s, eid, x, y, z, yaw, pitch) {
  const d = s && s.displays && s.displays.get(eid);
  if (!d) return null;
  d.prevX = d.x; d.prevY = d.y; d.prevZ = d.z;
  d.prevYaw = d.yaw; d.prevPitch = d.pitch;
  d.x = num(x, d.x); d.y = num(y, d.y); d.z = num(z, d.z);
  if (yaw !== undefined) d.yaw = num(yaw, d.yaw);
  if (pitch !== undefined) d.pitch = num(pitch, d.pitch);
  if (typeof s.send === 'function') {
    s.send({
      name: 'entity_teleport', entityId: eid, x: d.x, y: d.y, z: d.z,
      yaw: d.yaw, pitch: d.pitch, onGround: true,
      teleport_duration: d.data.teleport_duration | 0,
    });
  }
  return d;
}

export function displayTick263(s) {
  if (!s || !s.displays || typeof s.displays.values !== 'function') return;
  const tick = (s.tickN | 0) || 0;
  for (const d of s.displays.values()) {
    d.tickCount = (d.tickCount | 0) + 1;
    if (d.prevData) {
      const dur = d.data.interpolation_duration | 0;
      if (dur <= 0 || tick >= (d.interpolationStartTick | 0) + dur) d.prevData = null;
    }
  }
}

// Billboard render rotation. Modes: fixed (no rotation), vertical (yaw only),
// horizontal (pitch only), center (yaw * pitch). Angles are camera yaw/pitch
// in degrees; result is a quaternion [x, y, z, w].
export function billboardRotation263(mode, camYawDeg = 0, camPitchDeg = 0) {
  const m = normalizeBillboard263(mode);
  if (m === 'fixed') return [0, 0, 0, 1];
  const yaw = quatFromAxisAngle263(0, 1, 0, num(camYawDeg, 0) * Math.PI / 180);
  const pitch = quatFromAxisAngle263(1, 0, 0, num(camPitchDeg, 0) * Math.PI / 180);
  if (m === 'vertical') return yaw;
  if (m === 'horizontal') return pitch;
  return quatMultiply263(yaw, pitch);
}

export function spawnDisplays263(s) {
  if (!s.displays) s.displays = new Map();
  const next = new Map();
  if (typeof s.nextEid !== 'number') s.nextEid = 1000;
  for (const d of s.displays.values()) {
    if (d.eid === null || d.eid === undefined) d.eid = s.nextEid++;
    d.id = d.eid;
    if (typeof s.send === 'function') s.send(displaySpawnPacket263(d, s));
    next.set(d.eid, d);
  }
  s.displays = next;
  return next;
}

export function packDisplays263(s) {
  const out = [];
  const map = s && s.displays;
  if (!map || typeof map.values !== 'function') return out;
  for (const d of map.values()) {
    out.push({
      displayType: d.displayType, entityName: d.entityName,
      x: d.x, y: d.y, z: d.z, yaw: d.yaw || 0, pitch: d.pitch || 0,
      silent: !!d.silent, noGravity: !!d.noGravity, glowing: !!d.glowing,
      invulnerable: !!d.invulnerable, customName: d.customName ?? null,
      customNameVisible: !!d.customNameVisible, air: Number.isFinite(d.air) ? d.air | 0 : 300,
      tags: Array.isArray(d.tags) ? d.tags.slice() : null,
      portalCooldown: d.portalCooldown | 0, fallDistance: d.fallDistance || 0, fireTicks: d.fireTicks | 0,
      data: displayPacketData263(d),
    });
  }
  return out;
}

export function loadDisplays263(s, arr) {
  const map = new Map();
  let key = -1;
  for (const o of arr || []) {
    if (!o || typeof o !== 'object') continue;
    let rec;
    if (o.data && o.displayType) {
      const info = displayType263(o.displayType);
      if (!info) continue;
      rec = {
        eid: null, id: null, kind: 'display', displayType: info.kind,
        entityName: info.entityName, fullName: info.fullName, entityId: info.entityId,
        width: info.width, height: info.height,
        x: num(o.x, 0), y: num(o.y, 0), z: num(o.z, 0),
        yaw: num(o.yaw, 0), pitch: num(o.pitch, 0),
        prevX: num(o.x, 0), prevY: num(o.y, 0), prevZ: num(o.z, 0),
        prevYaw: num(o.yaw, 0), prevPitch: num(o.pitch, 0),
        ...readEntityFlags263(o),
        data: parseDisplayData263(s, info.kind, o.data, defaultDisplayData263(info.kind)),
        prevData: null, interpolationStartTick: 0, updateTick: 0, tickCount: 0,
      };
    } else {
      const kind = kindFromEntityName263(o.id || o.entity);
      const info = kind ? displayType263(kind) : null;
      if (!info) continue;
      const pos = Array.isArray(o.Pos) ? o.Pos : [0, 0, 0];
      const rot = Array.isArray(o.Rotation) ? o.Rotation : [0, 0];
      rec = {
        eid: null, id: null, kind: 'display', displayType: info.kind,
        entityName: info.entityName, fullName: info.fullName, entityId: info.entityId,
        width: info.width, height: info.height,
        x: num(pos[0], 0), y: num(pos[1], 0), z: num(pos[2], 0),
        yaw: num(rot[0], 0), pitch: num(rot[1], 0),
        prevX: num(pos[0], 0), prevY: num(pos[1], 0), prevZ: num(pos[2], 0),
        prevYaw: num(rot[0], 0), prevPitch: num(rot[1], 0),
        ...readEntityFlags263(o),
        data: parseDisplayData263(s, info.kind, o, defaultDisplayData263(info.kind)),
        prevData: null, interpolationStartTick: 0, updateTick: 0, tickCount: 0,
      };
    }
    map.set(key--, rec);
  }
  if (s) s.displays = map;
  return map;
}

// 26.3 save NBT shape (plain object) for one display entity.
export function displayNbt263(d) {
  if (!d) return null;
  const data = d.data;
  const out = {
    id: d.fullName || displayEntityNameForKind263(d.displayType),
    Pos: [d.x, d.y, d.z],
    Rotation: [d.yaw || 0, d.pitch || 0],
    transformation: deepClone(data.transformation),
    billboard: data.billboard,
    interpolation_duration: data.interpolation_duration | 0,
    start_interpolation: data.start_interpolation | 0,
    teleport_duration: data.teleport_duration | 0,
    view_range: data.view_range,
    shadow_radius: data.shadow_radius,
    shadow_strength: data.shadow_strength,
    width: data.width,
    height: data.height,
    glow_color_override: data.glow_color_override,
  };
  if (d.silent) out.Silent = true;
  if (d.noGravity) out.NoGravity = true;
  if (d.glowing) out.Glowing = true;
  if (d.invulnerable) out.Invulnerable = true;
  if (d.customName !== null && d.customName !== undefined) out.CustomName = deepClone(d.customName);
  if (d.customNameVisible) out.CustomNameVisible = true;
  if (Number.isFinite(d.air) && (d.air | 0) !== 300) out.Air = d.air | 0;
  if (Array.isArray(d.tags) && d.tags.length) out.Tags = d.tags.slice();
  if (d.portalCooldown) out.PortalCooldown = d.portalCooldown | 0;
  if (d.fallDistance) out.FallDistance = Number(d.fallDistance);
  if ((d.fireTicks | 0) > 0) out.Fire = d.fireTicks | 0;
  if (data.brightness) out.brightness = { sky: data.brightness.sky | 0, block: data.brightness.block | 0 };
  if (d.displayType === 'block') {
    const bs = data.block_state || resolveBlockState263(null);
    out.block_state = { Name: bs.name, Properties: { ...(bs.properties || {}) } };
  } else if (d.displayType === 'item') {
    if (data.item) {
      out.item = { id: data.item.name, count: data.item.count | 0 };
      if (data.item.components) out.item.components = deepClone(data.item.components);
    }
    out.item_display = data.item_display || 'none';
  } else if (d.displayType === 'text') {
    out.text = deepClone(data.text);
    out.line_width = data.line_width | 0;
    out.background = data.background | 0;
    out.text_opacity = data.text_opacity | 0;
    out.shadow = !!(data.flags & TEXT_FLAGS263.SHADOW);
    out.see_through = !!(data.flags & TEXT_FLAGS263.SEE_THROUGH);
    out.default_background = !!(data.flags & TEXT_FLAGS263.DEFAULT_BACKGROUND);
    out.alignment = alignFromFlags263(data.flags | 0);
  }
  return out;
}

// Recreate a display from a 26.3 save NBT object (Pos, Rotation, fields).
export function displayFromNbt263(s, nbt, opts = {}) {
  const src = toPlain(nbt) || {};
  const kind = kindFromEntityName263(src.id || src.entity);
  if (!kind) throw new Error('not a display NBT: ' + (src.id || src.entity));
  const info = displayType263(kind);
  const pos = Array.isArray(src.Pos) ? src.Pos : [num(opts.x, 0), num(opts.y, 0), num(opts.z, 0)];
  const rot = Array.isArray(src.Rotation) ? src.Rotation : [num(opts.yaw, 0), num(opts.pitch, 0)];
  const rec = createDisplay263(s, kind, num(pos[0], 0), num(pos[1], 0), num(pos[2], 0),
    { ...src, yaw: num(rot[0], 0), pitch: num(rot[1], 0) });
  void info;
  return rec;
}

const api = {
  DISPLAY_ENTITY_NAMES263, DISPLAY_BILLBOARDS263, ITEM_DISPLAY_CONTEXTS263, TEXT_FLAGS263,
  TEXT_DEFAULT_BACKGROUND263, TEXT_DEFAULT_LINE_WIDTH263, TEXT_DEFAULT_OPACITY263,
  displayType263, displayEntityNameForKind263, parseDisplayInput263, parseDisplayData263,
  defaultDisplayData263, displayPacketData263, displaySpawnPacket263, displayMetaValues263, displaySpawnMeta263, createDisplay263,
  displayInterpolationProgress263, interpolateDisplay263, argbLerp263, sampleDisplay263,
  updateDisplay263, teleportDisplay263, displayTick263, spawnDisplays263, packDisplays263,
  loadDisplays263, displayNbt263, displayFromNbt263, resolveBlockState263,
  parseTransformation263, parseBrightness263, packBrightness263, unpackBrightness263,
  transformMatrix263, billboardRotation263, billboardId263, itemDisplayContext263,
  textJson263, alignFromFlags263, quatNormalize263, quatMultiply263, slerpQuat263,
  quatFromAxisAngle263,
};
export default api;
