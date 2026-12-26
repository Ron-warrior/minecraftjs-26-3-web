// other-entities263.js — pure helpers for the item 3 entity visuals.
//
// The renderer (entity-renderer.js) uses these helpers for:
//   * 26.3 paintings: variant lookup from the generated 51-variant table,
//     texture path (painting/<id>.png) and block/pixel sizes;
//   * item frames / glow item frames: glow flag, model plan, map-in-frame
//     detection for legacy 358 and real 26.3 filled_map stacks;
//   * boats / chest boats: wood type and texture from the 22 real types;
//   * minecarts: contents block (chest/furnace/tnt/spawner/hopper/command);
//   * display entities: transform matrix (T * Rl * S * Rr), quaternion slerp,
//     billboard modes (fixed/vertical/horizontal/center), data interpolation,
//     text component parsing and line wrapping;
//   * area effect clouds: kind helper (the server sends the particles).
//
// No DOM, WebGPU or GL calls live here so Node tests can import this module.
import { PAINTING_VARIANTS263 } from '../local/vanilla26/painting-variants263-data.js';
import { cellFromState263 } from '../world/ids263.js';

export const PAINTING_VARIANTS = PAINTING_VARIANTS263;
export const PAINTING_VARIANT_COUNT = PAINTING_VARIANTS263.length;

const BY_ID = new Map(PAINTING_VARIANTS263.map((v) => [v.id, v]));
const BY_TITLE = new Map(PAINTING_VARIANTS263.map((v) => [String(v.title || '').toLowerCase(), v]));

// 1.8 EnumArt titles (the old renderer keys) -> 26.3 painting variant id.
export const LEGACY_PAINTING_TITLES = Object.freeze({
  Kebab: 'kebab', Aztec: 'aztec', Alban: 'alban', Aztec2: 'aztec2', Bomb: 'bomb',
  Plant: 'plant', Wasteland: 'wasteland', Pool: 'pool', Courbet: 'courbet',
  Sea: 'sea', Sunset: 'sunset', Creebet: 'creebet', Wanderer: 'wanderer',
  Graham: 'graham', Match: 'match', Bust: 'bust', Stage: 'stage', Void: 'void',
  SkullAndRoses: 'skull_and_roses', Wither: 'wither', Fighters: 'fighters',
  Skeleton: 'skeleton', DonkeyKong: 'donkey_kong', Pointer: 'pointer',
  Pigscene: 'pigscene', BurningSkull: 'burning_skull',
});
const LEGACY_BY_LOWER = new Map(Object.entries(LEGACY_PAINTING_TITLES).map(([t, id]) => [t.toLowerCase(), id]));

function bare(name) { return String(name == null ? '' : name).replace(/^minecraft:/, ''); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function num(v, d = 0) { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : d; }

// ---- paintings --------------------------------------------------------------

/**
 * Resolve the 26.3 painting variant for an entity record or a name/title.
 * Accepts variant ids ('backyard'), namespaced ids, 26.3 titles and legacy
 * 1.8 EnumArt titles ('SkullAndRoses'). Falls back to kebab.
 */
export function paintingVariantFor(eOrName) {
  if (typeof eOrName === 'string') {
    const raw = eOrName;
    const id = bare(raw).toLowerCase();
    if (BY_ID.has(id)) return BY_ID.get(id);
    if (LEGACY_PAINTING_TITLES[raw]) return BY_ID.get(LEGACY_PAINTING_TITLES[raw]);
    const legacy = LEGACY_BY_LOWER.get(raw.toLowerCase());
    if (legacy) return BY_ID.get(legacy);
    if (BY_TITLE.has(raw.toLowerCase())) return BY_TITLE.get(raw.toLowerCase());
    return BY_ID.get('kebab');
  }
  const e = eOrName && typeof eOrName === 'object' ? eOrName : {};
  const cands = [e.variant, e.variantId, e.paintingVariant, e.paintingName, e.name, e.title, e.legacyTitle, e.paintingTitle];
  for (const c of cands) {
    if (c === undefined || c === null || c === '') continue;
    const raw = String(c);
    const id = bare(raw).toLowerCase();
    if (BY_ID.has(id)) return BY_ID.get(id);
    if (LEGACY_PAINTING_TITLES[raw]) return BY_ID.get(LEGACY_PAINTING_TITLES[raw]);
    const legacy = LEGACY_BY_LOWER.get(raw.toLowerCase());
    if (legacy) return BY_ID.get(legacy);
    if (BY_TITLE.has(raw.toLowerCase())) return BY_TITLE.get(raw.toLowerCase());
  }
  return BY_ID.get('kebab');
}

export function paintingTexturePath(variant) {
  const v = variant && typeof variant === 'object' ? variant : paintingVariantFor(variant);
  return 'painting/' + v.id + '.png';
}

export function paintingBackTexturePath() { return 'painting/back.png'; }

/** Pixel and block size of a painting variant (16 pixels per block). */
export function paintingSize263(variant) {
  const v = variant && typeof variant === 'object' ? variant : paintingVariantFor(variant);
  return { wPx: v.wPx, hPx: v.hPx, width: v.width, height: v.height };
}

// ---- quaternions and transform matrices (JOML column-major) ----------------

export function quatNormalize(q) {
  const a = Array.isArray(q) && q.length >= 4 ? [num(q[0]), num(q[1]), num(q[2]), num(q[3])] : [0, 0, 0, 1];
  const len = Math.hypot(a[0], a[1], a[2], a[3]);
  if (!(len > 1e-12)) return [0, 0, 0, 1];
  return [a[0] / len, a[1] / len, a[2] / len, a[3] / len];
}

export function quatMultiply(a, b) {
  const [ax, ay, az, aw] = quatNormalize(a);
  const [bx, by, bz, bw] = quatNormalize(b);
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

export function quatFromAxisAngle(ax, ay, az, angleRad) {
  const len = Math.hypot(ax, ay, az) || 1;
  const s = Math.sin(angleRad / 2) / len;
  return [ax * s, ay * s, az * s, Math.cos(angleRad / 2)];
}

export function quatSlerp(a, b, t) {
  const p = clamp(t, 0, 1);
  let qa = quatNormalize(a);
  let qb = quatNormalize(b);
  let dot = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3];
  if (dot < 0) { qb = qb.map((v) => -v); dot = -dot; }
  if (dot > 0.9995) return quatNormalize(qa.map((v, i) => v + (qb[i] - v) * p));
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

export function quatToMat3(q) {
  const [x, y, z, w] = quatNormalize(q);
  return [
    1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w),
    2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w),
    2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y),
  ]; // column-major 3x3: m[col * 3 + row]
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

const IDENTITY_TRANSFORMATION = Object.freeze({
  translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1],
});

export function normalizeTransformation(t) {
  const src = t && typeof t === 'object' ? t : {};
  const v3 = (v, d) => (Array.isArray(v) && v.length >= 3 ? [num(v[0], d[0]), num(v[1], d[1]), num(v[2], d[2])] : d.slice());
  return {
    translation: v3(src.translation, IDENTITY_TRANSFORMATION.translation),
    left_rotation: src.left_rotation !== undefined ? quatNormalize(src.left_rotation) : [0, 0, 0, 1],
    scale: v3(src.scale, IDENTITY_TRANSFORMATION.scale),
    right_rotation: src.right_rotation !== undefined ? quatNormalize(src.right_rotation) : [0, 0, 0, 1],
  };
}

// JOML Transformation.compose(translation, leftRotation, scale, rightRotation):
// M = T * Rl * S * Rr. Column-major 4x4 (translation in m[12..14]).
export function transformMatrix(t) {
  const n = normalizeTransformation(t);
  const rl = quatToMat3(n.left_rotation);
  const rr = quatToMat3(n.right_rotation);
  const sm = [n.scale[0], 0, 0, 0, n.scale[1], 0, 0, 0, n.scale[2]];
  const m3 = mat3Mul(mat3Mul(rl, sm), rr);
  return [
    m3[0], m3[1], m3[2], 0,
    m3[3], m3[4], m3[5], 0,
    m3[6], m3[7], m3[8], 0,
    n.translation[0], n.translation[1], n.translation[2], 1,
  ];
}

// Column-major 4x4 multiply: a * b.
export function mat4Multiply(a, b) {
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}

export const DISPLAY_BILLBOARDS = Object.freeze(['fixed', 'vertical', 'horizontal', 'center']);

export function normalizeBillboard(mode) {
  if (typeof mode === 'number' && Number.isInteger(mode)) return DISPLAY_BILLBOARDS[clamp(mode, 0, 3)];
  const s = String(mode === undefined || mode === null ? 'fixed' : mode).toLowerCase();
  return DISPLAY_BILLBOARDS.includes(s) ? s : 'fixed';
}

// DisplayRenderer billboard rotation: fixed = none, vertical = camera yaw,
// horizontal = camera pitch, center = yaw * pitch. Angles in degrees.
export function billboardQuat(mode, camYawDeg = 0, camPitchDeg = 0) {
  const m = normalizeBillboard(mode);
  if (m === 'fixed') return [0, 0, 0, 1];
  const yaw = quatFromAxisAngle(0, 1, 0, num(camYawDeg) * Math.PI / 180);
  const pitch = quatFromAxisAngle(1, 0, 0, num(camPitchDeg) * Math.PI / 180);
  if (m === 'vertical') return yaw;
  if (m === 'horizontal') return pitch;
  return quatMultiply(yaw, pitch);
}

export function billboardMatrix(mode, camYawDeg = 0, camPitchDeg = 0) {
  return transformMatrix({ translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: billboardQuat(mode, camYawDeg, camPitchDeg), right_rotation: [0, 0, 0, 1] });
}

/**
 * Final display matrix: view/entity rotation then the display transformation.
 * fixed uses the entity yaw/pitch; vertical/horizontal/center use the camera
 * orientation (billboard modes).
 */
export function displayRenderMatrix(data, camYawDeg = 0, camPitchDeg = 0, entityYawDeg = 0, entityPitchDeg = 0) {
  const d = data && typeof data === 'object' ? data : {};
  const tr = transformMatrix(d.transformation);
  const mode = normalizeBillboard(d.billboard);
  let rot;
  if (mode === 'fixed') {
    const yaw = quatFromAxisAngle(0, 1, 0, num(entityYawDeg) * Math.PI / 180);
    const pitch = quatFromAxisAngle(1, 0, 0, num(entityPitchDeg) * Math.PI / 180);
    rot = quatMultiply(yaw, pitch);
  } else {
    rot = billboardQuat(mode, camYawDeg, camPitchDeg);
  }
  const len = Math.hypot(rot[0], rot[1], rot[2], rot[3]);
  if (!(len > 1e-12) || (Math.abs(rot[0]) + Math.abs(rot[1]) + Math.abs(rot[2]) < 1e-9 && Math.abs(Math.abs(rot[3]) - 1) < 1e-9)) return tr;
  const rm = transformMatrix({ translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: rot, right_rotation: [0, 0, 0, 1] });
  return mat4Multiply(rm, tr);
}

// ---- display entity data ----------------------------------------------------

export function displayKindOf(e) {
  if (!e || typeof e !== 'object') return null;
  const dt = e.displayType || e.display_type;
  if (dt !== undefined && dt !== null) {
    const s = bare(String(dt)).toLowerCase();
    if (s === 'item' || s === 'item_display') return 'item';
    if (s === 'block' || s === 'block_display') return 'block';
    if (s === 'text' || s === 'text_display') return 'text';
  }
  const k = String(e.kind || '').toLowerCase();
  if (k === 'item_display' || k === 'block_display' || k === 'text_display') return k.replace(/_display$/, '');
  if (k === 'itemdisplay' || k === 'blockdisplay' || k === 'textdisplay') return k.replace(/display$/, '');
  if (k === 'display') {
    const d = displayDataOf(e);
    if (d && (d.block_state !== undefined && d.block_state !== null) && d.item === undefined) return 'block';
    if (d && (d.text_json !== undefined || (typeof d.text === 'string' && d.item === undefined && d.block_state === undefined))) return 'text';
    if (d && (d.item_stack !== undefined || d.item !== undefined)) return 'item';
    if (e.displayKind) return String(e.displayKind).toLowerCase();
  }
  return null;
}

export function displayDataOf(e) {
  if (!e || typeof e !== 'object') return {};
  if (e.data && typeof e.data === 'object') return e.data;
  if (e.displayData && typeof e.displayData === 'object') return e.displayData;
  if (e.display && typeof e.display === 'object') return e.display;
  return {};
}

export function displayPrevDataOf(e) {
  if (!e || typeof e !== 'object') return null;
  if (e.prevData && typeof e.prevData === 'object') return e.prevData;
  if (e.displayPrev && typeof e.displayPrev === 'object') return e.displayPrev;
  if (e.prevDisplayData && typeof e.prevDisplayData === 'object') return e.prevDisplayData;
  return null;
}

// Base tick of a display interpolation on the renderer's game.ticks clock.
// The client handler sets e.interpStart (game.ticks at packet receipt, without
// start_interpolation); displayInterpProgress adds data.start_interpolation.
// e.interpolationStartTick is the per-entity clock for tick-loop cleanup, so
// interpStart must be read first.
export function displayInterpStartOf(e) {
  if (!e || typeof e !== 'object') return 0;
  for (const k of ['interpStart', 'displayInterpStart', 'interpStartTick', 'interpolationStart', 'interpolationStartTick']) {
    if (typeof e[k] === 'number' && Number.isFinite(e[k])) return e[k];
  }
  return 0;
}

function deepClone(v) {
  if (v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(deepClone);
  const o = {};
  for (const [k, val] of Object.entries(v)) o[k] = deepClone(val);
  return o;
}

export function argbLerp(a, b, t) {
  const p = clamp(t, 0, 1);
  const ch = (v, sh) => (v >>> sh) & 255;
  const mix = (sh) => Math.trunc(ch(a, sh) + (ch(b, sh) - ch(a, sh)) * p) & 255;
  return ((mix(24) << 24) | (mix(16) << 16) | (mix(8) << 8) | mix(0)) >>> 0;
}

// Display.TransformationInterpolator: slerp rotations, lerp translation/scale.
export function interpolateDisplayData(prev, next, t) {
  const p = clamp(t, 0, 1);
  const out = deepClone(next || {});
  if (!prev) return out;
  const a = normalizeTransformation(prev.transformation);
  const b = normalizeTransformation((next || {}).transformation);
  out.transformation = {
    translation: [0, 1, 2].map((i) => a.translation[i] + (b.translation[i] - a.translation[i]) * p),
    scale: [0, 1, 2].map((i) => a.scale[i] + (b.scale[i] - a.scale[i]) * p),
    left_rotation: quatSlerp(a.left_rotation, b.left_rotation, p),
    right_rotation: quatSlerp(a.right_rotation, b.right_rotation, p),
  };
  out.shadow_radius = num(prev.shadow_radius, 0) + (num(next.shadow_radius, 0) - num(prev.shadow_radius, 0)) * p;
  out.shadow_strength = num(prev.shadow_strength, 1) + (num(next.shadow_strength, 1) - num(prev.shadow_strength, 1)) * p;
  if (next.text_opacity !== undefined && prev.text_opacity !== undefined) {
    out.text_opacity = Math.trunc(num(prev.text_opacity, -1) + (num(next.text_opacity, -1) - num(prev.text_opacity, -1)) * p);
  }
  if (next.background !== undefined && prev.background !== undefined) {
    out.background = argbLerp(prev.background | 0, next.background | 0, p);
  }
  return out;
}

// Progress of a display data interpolation: start_interpolation delays the
// start, then interpolation_duration ticks slerp/lerp to the new data.
export function displayInterpProgress(e, tick, partial = 0) {
  const data = displayDataOf(e);
  const dur = data.interpolation_duration | 0;
  if (dur <= 0) return 1;
  if (!displayPrevDataOf(e)) return 1;
  const start = displayInterpStartOf(e) + (data.start_interpolation | 0);
  const since = ((tick | 0) - start) + num(partial, 0);
  return clamp(since / dur, 0, 1);
}

/** Sample the display data for the current tick (interpolated when active). */
export function sampleDisplayData(e, tick, partial = 0) {
  const data = displayDataOf(e);
  const prev = displayPrevDataOf(e);
  if (!prev || (data.interpolation_duration | 0) <= 0) return data;
  const p = displayInterpProgress(e, tick, partial);
  if (p >= 1) return data;
  return interpolateDisplayData(prev, data, p);
}

/** Live item stack for an item_display (the item renderer needs a row id). */
export function displayItemStack(data) {
  const s = data && (data.item_stack || data.item);
  if (!s || typeof s !== 'object') return null;
  let id = null;
  if (Number.isFinite(s.id)) id = s.id | 0;
  else if (Number.isFinite(s.rowId)) id = s.rowId | 0;
  if (id === null || id <= 0) return null;
  return { id, count: Math.max(1, s.count | 0), damage: s.damage | 0, nbt: s.nbt || null };
}

/** 26.3 block state record of a block_display. */
export function displayBlockState(data) {
  const bs = data && data.block_state;
  if (!bs) return null;
  return {
    name: typeof bs.name === 'string' ? bs.name : (bs.Name || 'minecraft:air'),
    state: Number.isFinite(bs.state) ? bs.state | 0 : null,
    properties: bs.properties && typeof bs.properties === 'object' ? bs.properties : {},
  };
}

/**
 * Legacy cell for _blockObject. `mapCell` converts a 26.3 global state id to
 * the engine's legacy cell (cellFromState263); when absent, block_state.cell
 * is used. Returns null when no block can be shown.
 */
export function displayBlockLegacyCell(data, mapCell = null) {
  const bs = data && data.block_state;
  if (!bs) return null;
  if (typeof mapCell === 'function' && Number.isFinite(bs.state)) {
    try {
      const cell = mapCell(bs.state | 0);
      if (Number.isInteger(cell)) return cell & 0xffff;
    } catch { /* fall through */ }
  }
  if (Number.isFinite(bs.cell)) return bs.cell & 0xffff;
  return null;
}

// ---- text display -----------------------------------------------------------

export const ITEM_DISPLAY_CONTEXTS263 = Object.freeze([
  'none', 'thirdperson_lefthand', 'thirdperson_righthand',
  'firstperson_lefthand', 'firstperson_righthand', 'head', 'gui', 'ground',
  'fixed', 'on_shelf',
]);
export const TEXT_DEFAULT_BACKGROUND_OPACITY263 = 0x3f000000; // options.getBackgroundOpacity(0.25F) << 24

const MC_COLOR_CODES = Object.freeze({
  black: '0', dark_blue: '1', dark_green: '2', dark_aqua: '3', dark_red: '4', dark_purple: '5',
  gold: '6', gray: '7', dark_gray: '8', blue: '9', green: 'a', aqua: 'b', red: 'c',
  light_purple: 'd', yellow: 'e', white: 'f',
});
const MC_CODE_RGB = Object.freeze([
  0x000000, 0x0000aa, 0x00aa00, 0x00aaaa, 0xaa0000, 0xaa00aa, 0xffaa00, 0xaaaaaa,
  0x555555, 0x5555ff, 0x55ff55, 0x55ffff, 0xff5555, 0xff55ff, 0xffff55, 0xffffff,
]);

// Display item context -> the matching ItemTransforms entry. Left-hand contexts
// fall back to the right-hand transform like ItemTransforms.Deserializer.
export function displayItemContextTransform263(data, modelDisplay) {
  const raw = data && data.item_display !== undefined ? data.item_display : (data && data.item_display_context);
  let ctx;
  if (typeof raw === 'number' && Number.isInteger(raw)) ctx = ITEM_DISPLAY_CONTEXTS263[clamp(raw, 0, 9)];
  else ctx = String(raw === undefined || raw === null ? 'none' : raw).toLowerCase();
  if (!ITEM_DISPLAY_CONTEXTS263.includes(ctx) || ctx === 'none') return null;
  if (!modelDisplay || typeof modelDisplay !== 'object') return null;
  let t = modelDisplay[ctx];
  if (!t && ctx === 'thirdperson_lefthand') t = modelDisplay.thirdperson_righthand;
  if (!t && ctx === 'firstperson_lefthand') t = modelDisplay.firstperson_righthand;
  return t || null;
}

function nearestLegacyColorCode(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  let best = 0, bestDist = Infinity;
  for (let i = 0; i < MC_CODE_RGB.length; i++) {
    const c = MC_CODE_RGB[i];
    const dr = r - ((c >> 16) & 255), dg = g - ((c >> 8) & 255), db = b - (c & 255);
    const d = dr * dr + dg * dg + db * db;
    if (d < bestDist) { bestDist = d; best = i; }
  }
  return '0123456789abcdef'[best];
}

function displayColorCode(color) {
  if (typeof color !== 'string') return null;
  const c = color.trim().toLowerCase();
  if (MC_COLOR_CODES[c]) return MC_COLOR_CODES[c];
  if (c.startsWith('#')) return nearestLegacyColorCode(c);
  return null;
}

function displayStyleCodes(style) {
  // Same reset behaviour as the chat renderer: false flags clear inherited styles.
  let s = ['obfuscated', 'bold', 'strikethrough', 'underlined', 'italic'].some((k) => style && style[k] === false) ? '§r' : '';
  const code = displayColorCode(style && style.color);
  if (code) s += '§' + code;
  if (style && style.obfuscated) s += '§k';
  if (style && style.bold) s += '§l';
  if (style && style.strikethrough) s += '§m';
  if (style && style.underlined) s += '§n';
  if (style && style.italic) s += '§o';
  return s;
}

function displayInheritStyle(parent, c) {
  const st = { ...(parent || {}) };
  for (const k of ['color', 'bold', 'italic', 'underlined', 'strikethrough', 'obfuscated']) {
    if (c[k] !== undefined && c[k] !== null) {
      st[k] = k === 'color' ? c[k] : (c[k] === true || c[k] === 'true');
    }
  }
  return st;
}

function displayRootStyle(c, parent) {
  if (Array.isArray(c)) return c.length ? displayRootStyle(c[0], parent) : parent;
  return c && typeof c === 'object' ? displayInheritStyle(parent, c) : parent;
}

function displayTranslate263(pattern, args) {
  let auto = 0;
  return String(pattern).replace(/%(?:(\d+)\$)?s/g, (m, idx) => {
    const i = idx ? parseInt(idx, 10) - 1 : auto++;
    return args[i] !== undefined ? args[i] : '';
  });
}

function componentToFormattedText(c, parentStyle, depth = 0) {
  if (depth > 24 || c === null || c === undefined) return '';
  if (typeof c === 'string' || typeof c === 'number' || typeof c === 'boolean') {
    return c === '' ? '' : displayStyleCodes(parentStyle) + String(c);
  }
  if (Array.isArray(c)) {
    if (!c.length) return '';
    const base = displayRootStyle(c[0], parentStyle);
    return c.map((x, i) => componentToFormattedText(x, i === 0 ? parentStyle : base, depth + 1)).filter(Boolean).join('§r');
  }
  if (typeof c !== 'object') return '';
  const style = displayInheritStyle(parentStyle, c);
  const codes = displayStyleCodes(style);
  let text = '';
  if (c.text !== undefined) text = String(c.text);
  else if (c.translate !== undefined) {
    const args = (Array.isArray(c.with) ? c.with : []).map((w) => componentToFormattedText(w, style, depth + 1));
    text = displayTranslate263(c.translate, args);
  } else if (c.score && c.score.value !== undefined) text = String(c.score.value);
  else if (c.selector !== undefined) text = String(c.selector);
  let out = text ? codes + text : '';
  if (Array.isArray(c.extra)) {
    for (const e of c.extra) {
      const part = componentToFormattedText(e, style, depth + 1);
      if (part) out += (out ? '§r' : '') + part;
    }
  }
  return out;
}

// Rich component string with legacy section-sign colour/style codes (the font
// mesh renderer consumes these and keeps bold/italic/underline/strike/obfuscated).
export function displayTextFormattedString(data) {
  const d = data || {};
  const raw = d.text_json !== undefined && d.text_json !== null ? d.text_json : d.text;
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') {
    const t = raw.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try {
        const parsed = JSON.parse(t);
        return componentToFormattedText(parsed, {}, 0);
      } catch { /* literal string */ }
    }
    return raw;
  }
  if (Array.isArray(raw) || typeof raw === 'object') return componentToFormattedText(raw, {}, 0);
  return String(raw);
}

function textFromComponent(input, depth = 0) {
  if (depth > 16 || input === null || input === undefined) return '';
  if (typeof input === 'string') {
    const t = input.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { return textFromComponent(JSON.parse(t), depth + 1); } catch { /* literal */ }
    }
    return input;
  }
  if (typeof input === 'number' || typeof input === 'boolean') return String(input);
  if (Array.isArray(input)) return input.map((x) => textFromComponent(x, depth + 1)).join('');
  if (typeof input === 'object') {
    let out = '';
    if (input.text !== undefined) out += textFromComponent(input.text, depth + 1);
    if (input.translate !== undefined) {
      const args = Array.isArray(input.with) ? input.with.map((x) => textFromComponent(x, depth + 1)) : [];
      let s = String(input.translate);
      args.forEach((a, i) => { s = s.replace('%' + (i + 1) + '$s', a); });
      if (!args.length) s = s.replace(/%s/g, '');
      out += s;
    }
    if (input[''] !== undefined) out += textFromComponent(input[''], depth + 1);
    for (const key of ['extra', 'children']) {
      if (Array.isArray(input[key])) out += input[key].map((x) => textFromComponent(x, depth + 1)).join('');
    }
    return out;
  }
  return '';
}

/** Plain text of a text_display (parses text_json or text components). */
export function displayTextString(data) {
  const d = data || {};
  if (d.text_json !== undefined && d.text_json !== null) return textFromComponent(d.text_json);
  if (d.text !== undefined && d.text !== null) return textFromComponent(d.text);
  return '';
}

/** Greedy word wrap using a width function (font.width). Keeps explicit \n and
 * carries active section-sign styles to following wrapped lines. */
export function wrapDisplayText(data, measureFn = (s) => String(s).replace(/§./g, '').length * 6) {
  const maxWidth = Math.max(1, (data && (data.line_width | 0)) || 200);
  const text = displayTextFormattedString(data);
  const lines = [];
  const measure = (s) => {
    try { return Math.max(0, Number(measureFn(s)) || 0); }
    catch { return String(s).replace(/§./g, '').length * 6; }
  };
  const activeCodes = (value) => {
    let active = '';
    for (const match of String(value).matchAll(/§[0-9a-fk-or]/gi)) {
      const code = match[0].toLowerCase();
      active = /§[0-9a-fr]/.test(code) ? code : active + code;
    }
    return active;
  };
  let carry = '';
  for (const paragraph of String(text).split('\n')) {
    if (paragraph === '') { lines.push(''); continue; }
    let cur = '';
    const pushLine = (line) => {
      let out = line;
      if (carry && out && !out.startsWith(carry)) out = carry + out;
      lines.push(out);
      carry = activeCodes(out) || carry;
    };
    for (const word of paragraph.split(' ')) {
      if (cur !== '' && measure(cur + ' ' + word) <= maxWidth) { cur += ' ' + word; continue; }
      if (cur !== '') { pushLine(cur); cur = ''; }
      if (measure(word) <= maxWidth) {
        cur = (carry && word && !word.startsWith(carry) ? carry : '') + word;
        continue;
      }
      // a single word is wider than the line: split it by code-safe units
      const units = [];
      for (let i = 0; i < word.length;) {
        if (word[i] === '§' && i + 1 < word.length) { units.push(word.slice(i, i + 2)); i += 2; continue; }
        const cp = word.codePointAt(i); const ch = String.fromCodePoint(cp); units.push(ch); i += ch.length;
      }
      let chunk = carry;
      for (const u of units) {
        if (u.startsWith('§')) { chunk += u; continue; }
        if (chunk !== carry && measure(chunk + u) > maxWidth) {
          pushLine(chunk);
          chunk = carry;
        }
        chunk += u;
      }
      cur = chunk;
    }
    if (cur !== '' || lines.length === 0) pushLine(cur);
  }
  return lines.length ? lines : [''];
}

export function displayTextStyle(data) {
  const d = data || {};
  const flags = d.flags | 0;
  const opacity = d.text_opacity === undefined || d.text_opacity === null || (d.text_opacity | 0) < 0 ? 255 : clamp(d.text_opacity | 0, 0, 255);
  const alignment = d.alignment || ((flags & 8) ? 'left' : (flags & 16) ? 'right' : 'center');
  const defaultBackground = d.default_background !== undefined ? !!d.default_background : !!(flags & 4);
  return {
    opacity,
    shadow: d.shadow !== undefined ? !!d.shadow : !!(flags & 1),
    seeThrough: d.see_through !== undefined ? !!d.see_through : !!(flags & 2),
    defaultBackground,
    alignment,
    background: (defaultBackground ? TEXT_DEFAULT_BACKGROUND_OPACITY263
      : (d.background === undefined || d.background === null ? 0x40000000 : d.background)) >>> 0,
  };
}

// ---- item frames ------------------------------------------------------------

export function isFilledMapStack(stack) {
  if (!stack || typeof stack !== 'object') return false;
  for (const raw of [stack.name, stack.itemName, stack.name263, stack.itemName263]) {
    if (raw && bare(raw) === 'filled_map') return true;
  }
  if (stack.itemId263 !== undefined && Number(stack.itemId263) === 1238) return true;
  if ((stack.id | 0) === 358) return true;
  return false;
}

// NBT values may be plain numbers or snbt/simplified {t,v} nodes.
function nbtNumber(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'v')) return Number(v.v);
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Map-in-frame info: isMap, mapId (NBT MapId / map_id component, then damage),
 * rotation step (map: rotation % 4, plain item: rotation % 8). Mirrors the
 * client helper frameMapInfo263 so picking and rendering agree.
 */
export function frameMapInfo(frameOrStack) {
  if (!frameOrStack) return { isMap: false, rotation: 0, rotationStep: 0 };
  const isEntity = frameOrStack.item !== undefined || frameOrStack.kind === 'itemframe' ||
    frameOrStack.frameKind !== undefined;
  const stack = isEntity ? frameOrStack.item : frameOrStack;
  const rotation = frameOrStack.rotation !== undefined ? (frameOrStack.rotation | 0) : 0;
  if (!isFilledMapStack(stack)) return { isMap: false, rotation, rotationStep: rotation % 8 };
  let mapId = null;
  const nbt = stack.nbt;
  if (nbt && typeof nbt === 'object') {
    for (const k of ['MapId', 'map_id', 'Map', 'map']) {
      if (nbt[k] !== undefined && nbt[k] !== null) { mapId = nbtNumber(nbt[k]); if (mapId !== null) break; }
    }
    if (mapId === null && nbt.components && typeof nbt.components === 'object') {
      const c = nbt.components['minecraft:map_id'];
      if (c && typeof c === 'object' && c.map_id !== undefined) mapId = nbtNumber(c.map_id);
      else if (c !== undefined && c !== null) mapId = nbtNumber(c);
    }
  }
  if (mapId === null || !Number.isFinite(mapId)) mapId = stack.damage | 0;
  if (!Number.isFinite(mapId) || mapId < 0) mapId = 0;
  return { isMap: true, mapId, rotation, rotationStep: rotation % 4 };
}

export function frameGlow(e) {
  if (!e || typeof e !== 'object') return false;
  if (e.glow || e.glowFrame || e.isGlow) return true;
  if (e.kind === 'glow_itemframe' || e.kind === 'glow_item_frame') return true;
  if (e.frameKind === 'glow_item_frame' || e.kind263 === 'glow_item_frame') return true;
  if (e.name263 && bare(e.name263) === 'glow_item_frame') return true;
  if (e.entity263 && e.entity263.name === 'glow_item_frame') return true;
  return false;
}

/** Which blockstate model to bake for an item frame (normal or map back). */
export function frameBakePlan(glow, isMap) {
  const modelName = glow ? 'glow_item_frame' : 'item_frame';
  return {
    modelName,
    fallbackModelName: 'item_frame',
    variant: isMap ? 'map' : 'normal',
    texture: glow ? 'item/glow_item_frame' : 'item/item_frame',
    // Real asset files behind the baked model (item_frame.json / glow_item_frame.json).
    blockTexture: glow ? 'block/glow_item_frame' : 'block/item_frame',
    modelPath: 'models/block/' + modelName + (isMap ? '_map' : '') + '.json',
  };
}

// ---- boats and minecarts ----------------------------------------------------

export const BOAT_WOODS = Object.freeze(['oak', 'spruce', 'birch', 'jungle', 'acacia', 'cherry', 'dark_oak', 'pale_oak', 'mangrove', 'poplar', 'bamboo']);

/**
 * 26.3 boat/chest-boat visual info. Entity type index 0..21 is
 * woodIndex * 2 + chest. Accepts e.boatType/e.wood and e.chest from the wire.
 */
export function boatVisualInfo(e) {
  const src = e && typeof e === 'object' ? e : {};
  let wood = null;
  for (const c of [src.boatType, src.wood, src.boatWood]) {
    if (typeof c === 'string' && BOAT_WOODS.includes(bare(c))) { wood = bare(c); break; }
  }
  const index = Number.isFinite(src.typeIndex) ? src.typeIndex | 0 : (Number.isFinite(src.boatIndex) ? src.boatIndex | 0 : (Number.isFinite(src.objectData) ? src.objectData | 0 : 0));
  if (!wood) {
    const safe = ((index % 22) + 22) % 22;
    wood = BOAT_WOODS[Math.floor(safe / 2)];
    if (typeof src.chest !== 'boolean') src.chest = (safe & 1) === 1;
  }
  let chest = false;
  if (typeof src.chest === 'boolean') chest = src.chest;
  else if (src.chest === 1 || src.chest === 'true') chest = true;
  else if (src.chest === 0 || src.chest === 'false') chest = false;
  else chest = typeof wood === 'string' && !Object.prototype.hasOwnProperty.call(src, 'chest') && Number.isFinite(src.objectData) ? ((src.objectData | 0) & 1) === 1 : false;
  const wi = Math.max(0, BOAT_WOODS.indexOf(wood));
  return {
    index: wi * 2 + (chest ? 1 : 0),
    wood,
    chest,
    raft: wood === 'bamboo',
    texture: 'entity/boat/' + wood + '.png',
    chestTexture: 'entity/chest_boat/' + wood + '.png',
    fallbackTexture: 'entity/boat/oak.png',
    // 26.3 jar models: boat_<wood> (128x64 texture) and chest_boat_<wood> (128x128).
    modelName: (chest ? 'chest_boat_' : 'boat_') + wood,
    modelFallbackName: 'boat',
    planks: wood + '_planks',
  };
}

export const MINECART_KINDS = Object.freeze(['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'spawner_minecart', 'hopper_minecart', 'command_block_minecart']);

/** Legacy cart type 0..6 from a wire cart type or cartKind name. */
export function cartTypeOf(e) {
  const src = e && typeof e === 'object' ? e : {};
  if (typeof src.cartKind === 'string') {
    const i = MINECART_KINDS.indexOf(bare(src.cartKind));
    if (i >= 0) return i;
  }
  if (typeof src.name263 === 'string') {
    const i = MINECART_KINDS.indexOf(bare(src.name263));
    if (i >= 0) return i;
  }
  const t = Number.isFinite(src.cartType) ? src.cartType : (Number.isFinite(src.objectData) ? src.objectData : 0);
  return clamp(t | 0, 0, 6);
}

// Legacy block cell drawn inside a minecart (RenderMinecart contents).
export const CART_CONTENT_CELLS = Object.freeze({
  1: 54 << 4, // chest
  2: 61 << 4, // furnace
  3: 46 << 4, // tnt
  4: 52 << 4, // mob_spawner
  5: 154 << 4, // hopper
  6: 137 << 4, // command_block
});

export function cartDisplayCell(e, mapState = null) {
  const src = e && typeof e === 'object' ? e : {};
  if (src.customDisplay && src.displayBlock !== null && src.displayBlock !== undefined) {
    // 26.3 metadata sends a global block state id: map it to a legacy cell.
    if (typeof mapState === 'function' && Number.isFinite(src.displayBlock)) {
      try {
        const cell = mapState(src.displayBlock | 0);
        if (Number.isInteger(cell)) return cell & 0xffff;
      } catch { /* fall through */ }
      return null;
    }
    return ((src.displayBlock & 0xfff) << 4) | ((src.displayBlock >> 12) & 15);
  }
  return CART_CONTENT_CELLS[cartTypeOf(src)] || null;
}

export function minecartTexturePath() { return 'entity/minecart/minecart.png'; }
// 26.3 packs have no entity/minecart.png or entity/lead_knot.png; the fallbacks
// use the item sprites, which always exist.
export function minecartFallbackTexturePath() { return 'item/minecart.png'; }
export function leashKnotTexturePath() { return 'entity/lead_knot/lead_knot.png'; }
export function leashKnotFallbackTexturePath() { return 'item/lead.png'; }
export function chestTexturePath() { return 'entity/chest/normal.png'; }

// 26.3 fishing bobber sprite (entity/fishing/fishing_hook.png, 8x8). The old
// 1.8 sheet particle/particles.png is not in 26.3 packs.
export const FISHING_HOOK_TEXTURE = 'entity/fishing/fishing_hook.png';
export function fishingHookTexturePath() { return FISHING_HOOK_TEXTURE; }
export function fishingHookFallbackTexturePath() { return 'item/fishing_rod.png'; }

// ---- area effect cloud -------------------------------------------------------

export function cloudKindOf(e) {
  const k = String((e && e.kind) || '').toLowerCase();
  if (k === 'cloud' || k === 'area_cloud' || k === 'area_effect_cloud' || k === 'areaeffectcloud') return 'cloud';
  return null;
}

// 26.3 AreaEffectCloud metadata (DATA_RADIUS 8 FLOAT, DATA_WAITING 9 BOOLEAN,
// DATA_PARTICLE 10 PARTICLE) -> renderer-facing radius/tint/alpha. The server
// still sends the vanilla particle bursts; the renderer draws a faint tint disc
// from the same metadata so radius/colour changes show at once on the client.
export function cloudVisualInfo263(e) {
  const src = e && typeof e === 'object' ? e : {};
  const radius = clamp(num(src.radius !== undefined ? src.radius : src.r, 3), 0, 32);
  const p = src.particle;
  let color = 3694022;
  if (p && p.color !== undefined) color = p.color | 0;
  else if (src.color !== undefined) color = src.color | 0;
  const waiting = !!src.waiting;
  const particleId = p ? (p.id !== undefined ? p.id | 0 : (p.particleId !== undefined ? p.particleId | 0 : 0)) : 0;
  return {
    radius, color: color >>> 0,
    rgb: [((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255],
    waiting, particleId,
    alpha: waiting ? 0.05 : 0.11,
  };
}

// Unit disc in the FORMAT.color vertex layout [x,y,z,u,v,r,g,b,a]. The renderer
// scales the node by the cloud radius and tints the material.
export function cloudDiscVertices263(segments = 24) {
  const n = Math.max(8, segments | 0);
  const out = new Float32Array(n * 3 * 9);
  const put = (o, x, z) => {
    out[o] = x; out[o + 1] = 0; out[o + 2] = z;
    out[o + 3] = 0.5; out[o + 4] = 0.5;
    out[o + 5] = 1; out[o + 6] = 1; out[o + 7] = 1; out[o + 8] = 1;
  };
  let o = 0;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
    put(o, 0, 0); o += 9;
    put(o, Math.cos(a0), Math.sin(a0)); o += 9;
    put(o, Math.cos(a1), Math.sin(a1)); o += 9;
  }
  return out;
}

// 26.3 AbstractBoat metadata paddle state (DATA_PADDLE_LEFT 11, DATA_PADDLE_RIGHT
// 12 BOOLEAN) -> paddle rotation offsets in radians around the paddle pivot.
export function boatPaddleAngles263(e, ticks = 0, partial = 0) {
  const src = e && typeof e === 'object' ? e : {};
  const st = Number.isFinite(src.paddleState263) ? src.paddleState263 | 0 : 0;
  const left = !!(src.leftPaddle || (st & 1));
  const right = !!(src.rightPaddle || (st & 2));
  const t = (Number(ticks) || 0) + (Number(partial) || 0);
  const stroke = Math.sin(t * 0.8) * 0.55;
  return {
    left: left ? stroke : 0,
    right: right ? stroke : 0,
    leftPaddling: left, rightPaddling: right, stroke,
  };
}

// 26.3 Enderman DATA_CARRY_STATE (OPTIONAL_BLOCK_STATE 16): global block state
// id (or {state}) -> legacy block cell the block renderer can draw, else null.
export function carriedBlockCell263(value) {
  if (value === null || value === undefined) return null;
  let raw = value;
  if (typeof raw === 'object') raw = raw.state !== undefined ? raw.state : (raw.id !== undefined ? raw.id : null);
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string') {
    const n = Number(raw);
    if (!Number.isFinite(n)) return null;
    raw = n;
  }
  const st = raw | 0;
  if (st <= 0) return null;
  try {
    const cell = cellFromState263(st);
    if (Number.isInteger(cell) && (cell & 0xffff) !== 0) return cell & 0xffff;
  } catch { /* registries not ready: no carried block */ }
  return null;
}

const api = {
  PAINTING_VARIANTS, PAINTING_VARIANT_COUNT, LEGACY_PAINTING_TITLES,
  paintingVariantFor, paintingTexturePath, paintingBackTexturePath, paintingSize263,
  quatNormalize, quatMultiply, quatFromAxisAngle, quatSlerp, quatToMat3,
  normalizeTransformation, transformMatrix, mat4Multiply,
  DISPLAY_BILLBOARDS, normalizeBillboard, billboardQuat, billboardMatrix, displayRenderMatrix,
  displayKindOf, displayDataOf, displayPrevDataOf, displayInterpStartOf,
  interpolateDisplayData, displayInterpProgress, sampleDisplayData, argbLerp,
  displayItemStack, displayBlockState, displayBlockLegacyCell,
  ITEM_DISPLAY_CONTEXTS263, TEXT_DEFAULT_BACKGROUND_OPACITY263,
  displayItemContextTransform263, displayTextString, displayTextFormattedString, wrapDisplayText, displayTextStyle,
  isFilledMapStack, frameMapInfo, frameGlow, frameBakePlan,
  BOAT_WOODS, boatVisualInfo, MINECART_KINDS, cartTypeOf, CART_CONTENT_CELLS, cartDisplayCell,
  minecartTexturePath, minecartFallbackTexturePath, leashKnotTexturePath, leashKnotFallbackTexturePath,
  chestTexturePath, FISHING_HOOK_TEXTURE, fishingHookTexturePath, fishingHookFallbackTexturePath,
  cloudKindOf, cloudVisualInfo263, cloudDiscVertices263, boatPaddleAngles263, carriedBlockCell263,
};
export default api;
