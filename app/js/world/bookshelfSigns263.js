// bookshelfSigns263.js — real 26.3 chiseled bookshelf and hanging sign rules.
//
// Pure helpers used by the local server, renderer and tests:
//   * ChiseledBookShelfBlock: 2x3 slot hit mapping, occupied blockstate
//     properties, insert/remove rules, sounds, comparator signal, NBT.
//   * HangingSignBlock / WallHangingSignBlock: placement/rotation/support
//     rules, wood sound types, front/back sign text NBT, wax/glow/color.
//
// Values come from the 26.3 client jar (blockstate JSON + class bytecode).

export const BOOKSHELF263 = Object.freeze({
  blockName: 'chiseled_bookshelf',
  slots: 6,
  rows: 2,
  cols: 3,
  maxStack: 1,
  sounds: Object.freeze({
    insert: 'block.chiseled_bookshelf.insert',
    insertEnchanted: 'block.chiseled_bookshelf.insert.enchanted',
    pickup: 'block.chiseled_bookshelf.pickup',
    pickupEnchanted: 'block.chiseled_bookshelf.pickup.enchanted',
    place: 'block.chiseled_bookshelf.place',
    break: 'block.chiseled_bookshelf.break',
    hit: 'block.chiseled_bookshelf.hit',
    step: 'block.chiseled_bookshelf.step',
    fall: 'block.chiseled_bookshelf.fall',
  }),
});

export const HANGING_SIGN263 = Object.freeze({
  woods: Object.freeze([
    'oak', 'spruce', 'birch', 'acacia', 'cherry', 'jungle', 'dark_oak',
    'pale_oak', 'crimson', 'warped', 'mangrove', 'poplar', 'bamboo',
  ]),
  lines: 4,
  maxLineLength: 384,
  // HangingSignBlockEntity (26.3): 60 px line width, 9 px line height.
  maxLineWidth: 60,
  lineHeight: 9,
  // HangingSignRenderer (26.3): TEXT_RENDER_SCALE and TEXT_OFFSET.
  textScale: 0.0140625,
  textPivot: Object.freeze([0.5, 0.9375, 0.5]),
  textDrop: -0.3125,
  textOffset: Object.freeze([0, -0.32, 0.073]),
  sounds: Object.freeze({
    place: 'block.hanging_sign.place',
    break: 'block.hanging_sign.break',
    step: 'block.hanging_sign.step',
    fall: 'block.hanging_sign.fall',
    hit: 'block.hanging_sign.hit',
    waxedInteractFail: 'block.hanging_sign.waxed_interact_fail',
    waxOn: 'item.honeycomb.wax_on',
    waxOff: 'item.axe.wax_off',
  }),
});

const FACING_NAMES = ['north', 'south', 'west', 'east'];
// Unit normal of the shelf front and the viewer right vector when looking at it.
const FRONT_N = Object.freeze({
  north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0],
});
const VIEW_RIGHT = Object.freeze({
  north: [-1, 0], south: [1, 0], west: [0, 1], east: [0, -1],
});

export function bookshelfFacing263(facing) {
  if (typeof facing === 'number' && Number.isInteger(facing)) {
    // legacy placement metas: 0 south, 1 west, 2 north, 3 east
    return ['south', 'west', 'north', 'east'][facing & 3] || 'north';
  }
  const f = String(facing ?? 'north').replace(/^minecraft:/, '').toLowerCase();
  return FACING_NAMES.includes(f) ? f : 'north';
}

// ChiseledBookShelfBlock.getHitSlot: 2 rows x 3 columns. Slot 0..2 are the
// top row left-to-right, slot 3..5 the bottom row left-to-right (blockstate
// JSON: slot_0_occupied = top_left ... slot_5_occupied = bottom_right).
// `relX/relY/relZ` are the hit location inside the block (0..1).
export function bookshelfSlotFromHit263(facing, relX, relY, relZ) {
  if (![relX, relY, relZ].every((v) => Number.isFinite(v))) return -1;
  if (relX < 0 || relX > 1 || relY < 0 || relY > 1 || relZ < 0 || relZ > 1) return -1;
  const f = bookshelfFacing263(facing);
  const r = VIEW_RIGHT[f];
  // Local horizontal coordinate 0..1 from the viewer's left to right.
  let u = 0.5 + (relX - 0.5) * r[0] + (relZ - 0.5) * r[1];
  u = Math.max(0, Math.min(0.999999, u));
  const col = Math.min(2, Math.floor(u * 3));
  const row = relY >= 0.5 ? 0 : 1; // top row / bottom row
  return row * 3 + col;
}

// Reader view: which slot is at column/row (top-left = 0).
export function bookshelfSlotAt263(col, row) {
  const c = Math.max(0, Math.min(2, col | 0));
  const r = Math.max(0, Math.min(1, row | 0));
  return r * 3 + c;
}

export function bookshelfProps263(facing, occupied = 0, extra = {}) {
  const mask = Number(occupied) & 0x3f;
  const props = { ...extra, facing: bookshelfFacing263(facing) };
  for (let i = 0; i < 6; i++) props['slot_' + i + '_occupied'] = (mask & (1 << i)) ? 'true' : 'false';
  return props;
}

export function bookshelfOccupiedMask263(props) {
  let mask = 0;
  for (let i = 0; i < 6; i++) {
    const v = props ? props['slot_' + i + '_occupied'] : false;
    if (v === true || v === 'true' || v === 1 || v === '1') mask |= 1 << i;
  }
  return mask;
}

export function bookshelfOccupiedCount263(props) {
  let n = 0;
  for (let i = 0; i < 6; i++) if (props && (props['slot_' + i + '_occupied'] === 'true' || props['slot_' + i + '_occupied'] === true)) n++;
  return n;
}

export function bookshelfComparatorOutput263(books, maskOrCount) {
  let n;
  if (typeof maskOrCount === 'number') {
    n = maskOrCount >= 0 && maskOrCount <= 63 ? popcount6(maskOrCount) : 0;
  } else if (Array.isArray(books)) {
    n = 0;
    for (let i = 0; i < 6; i++) if (books[i]) n++;
  } else {
    n = bookshelfOccupiedCount263(books);
  }
  return Math.max(0, Math.min(6, n));
}

function popcount6(v) {
  let n = 0;
  for (let i = 0; i < 6; i++) if (v & (1 << i)) n++;
  return n;
}

export function isBookshelfBookName263(name) {
  const n = String(name || '').replace(/^minecraft:/, '').toLowerCase();
  return n === 'book' || n === 'enchanted_book' || n === 'writable_book' ||
    n === 'written_book' || n === 'knowledge_book';
}

export function isBookshelfBookStack263(stack, itemNameFn) {
  if (!stack) return false;
  const nm = typeof itemNameFn === 'function' ? itemNameFn(stack) : (stack.name || stack.itemName || '');
  return isBookshelfBookName263(nm);
}

export function isEnchantedBookStack263(stack, itemNameFn) {
  if (!stack) return false;
  const nm = typeof itemNameFn === 'function' ? itemNameFn(stack) : (stack.name || stack.itemName || '');
  return String(nm || '').replace(/^minecraft:/, '').toLowerCase() === 'enchanted_book';
}

// ChiseledBookShelfBlock.addBook/removeBook sound selection: enchanted books
// use the `.enchanted` variant. Pitch is always 1.0 (26.3 uses playSound with
// 1.0F, 1.0F).
export function bookshelfInteractionSound263(stack, action, itemNameFn) {
  const enchanted = isEnchantedBookStack263(stack, itemNameFn);
  if (action === 'remove' || action === 'pickup') {
    return enchanted ? BOOKSHELF263.sounds.pickupEnchanted : BOOKSHELF263.sounds.pickup;
  }
  return enchanted ? BOOKSHELF263.sounds.insertEnchanted : BOOKSHELF263.sounds.insert;
}

export function normalizeBookshelfItems263(items) {
  const out = new Array(6).fill(null);
  if (Array.isArray(items)) {
    for (let i = 0; i < 6 && i < items.length; i++) out[i] = items[i] || null;
  } else if (items && typeof items === 'object') {
    for (let i = 0; i < 6; i++) if (items[i]) out[i] = items[i];
  }
  return out;
}

// Pure insert/remove updates. Returns { ok, slot, items, previous, sound, changed }.
//   * remove: clicking an occupied slot removes that book (survival/creative).
//   * insert: clicking an empty slot with a book inserts one copy (never overrides).
//   * replace is only possible by removing first (vanilla refuses swapping:
//     occupied slots always take priority).
export function bookshelfUseSlot263(items, slot, heldStack, itemNameFn) {
  const arr = normalizeBookshelfItems263(items);
  if (!Number.isInteger(slot) || slot < 0 || slot > 5) return { ok: false, slot, items: arr, changed: false };
  if (arr[slot]) {
    const prev = arr[slot];
    arr[slot] = null;
    return { ok: true, action: 'remove', slot, items: arr, previous: prev, changed: true,
      sound: bookshelfInteractionSound263(prev, 'remove', itemNameFn) };
  }
  if (!heldStack || !isBookshelfBookStack263(heldStack, itemNameFn)) {
    return { ok: false, slot, items: arr, changed: false };
  }
  // Books are stored as a single-item stack (BookSlot). Keep a copy.
  const stored = { ...heldStack, count: 1 };
  arr[slot] = stored;
  return { ok: true, action: 'insert', slot, items: arr, previous: null, changed: true,
    sound: bookshelfInteractionSound263(stored, 'insert', itemNameFn) };
}

// Block entity NBT for ChiseledBookShelfBlockEntity: `items` list, each entry
// with Slot (byte), id and count (byte). `itemNameFn(stack)` -> bare 26.3 name.
export function bookshelfItemsNbt263(items, itemNameFn) {
  const arr = normalizeBookshelfItems263(items);
  const out = [];
  for (let i = 0; i < 6; i++) {
    const it = arr[i];
    if (!it || !((it.count | 0) > 0)) continue;
    const id = String(typeof itemNameFn === 'function' ? itemNameFn(it) : (it.name || '')).replace(/^minecraft:/, '');
    out.push({ Slot: i, id: id ? 'minecraft:' + id : 'minecraft:book', Count: 1 });
  }
  return out;
}

// Parse the NBT `items` list back into six slots. `resolveStack(entry)` gets
// {slot, id, count} and returns the engine stack (or null).
export function bookshelfItemsFromNbt263(list, resolveStack) {
  const out = new Array(6).fill(null);
  const arr = Array.isArray(list) ? list : (list && Array.isArray(list.value) ? list.value : []);
  for (const raw of arr) {
    if (!raw || typeof raw !== 'object') continue;
    const num = (v, d = 0) => (v && typeof v === 'object' && v.value !== undefined) ? Number(v.value) : (Number.isFinite(Number(v)) ? Number(v) : d);
    const slot = num(raw.Slot ?? raw.slot, -1) | 0;
    if (slot < 0 || slot > 5) continue;
    const idRaw = raw.id ?? raw.Id ?? raw.item;
    const id = String((idRaw && typeof idRaw === 'object' && idRaw.value !== undefined) ? idRaw.value : (idRaw || '')).replace(/^minecraft:/, '');
    const count = Math.max(1, num(raw.Count ?? raw.count, 1) | 0);
    const stack = typeof resolveStack === 'function' ? resolveStack({ slot, id, count }) : null;
    if (stack) out[slot] = stack;
  }
  return out;
}

// ---- hanging signs ---------------------------------------------------------

export function hangingSignWood263(blockName) {
  const n = String(blockName || '').replace(/^minecraft:/, '').toLowerCase();
  const base = n.endsWith('_wall_hanging_sign') ? n.slice(0, -'_wall_hanging_sign'.length)
    : n.endsWith('_hanging_sign') ? n.slice(0, -'_hanging_sign'.length) : null;
  return base && HANGING_SIGN263.woods.includes(base) ? base : null;
}

export function isHangingSign263(blockName) {
  return hangingSignWood263(blockName) !== null;
}

export function isWallHangingSign263(blockName) {
  const n = String(blockName || '').replace(/^minecraft:/, '').toLowerCase();
  return /_wall_hanging_sign$/.test(n) && hangingSignWood263(n) !== null;
}

export function hangingSignBlockName263(wood, wall = false) {
  const w = HANGING_SIGN263.woods.includes(wood) ? wood : 'oak';
  return w + (wall ? '_wall_hanging_sign' : '_hanging_sign');
}

export function hangingSignItemName263(blockName) {
  const w = hangingSignWood263(blockName);
  return w ? w + '_hanging_sign' : null;
}

// Real 26.3 sound type by wood family.
export function hangingSignSoundEvent263(blockName, action) {
  const wood = hangingSignWood263(blockName);
  let prefix = 'block.hanging_sign';
  if (wood === 'cherry') prefix = 'block.cherry_wood_hanging_sign';
  else if (wood === 'crimson' || wood === 'warped') prefix = 'block.nether_wood_hanging_sign';
  else if (wood === 'bamboo') prefix = 'block.bamboo_wood_hanging_sign';
  if (action === 'waxed_fail') return 'block.hanging_sign.waxed_interact_fail';
  const a = ['place', 'break', 'step', 'fall', 'hit'].includes(action) ? action : 'place';
  return prefix + '.' + a;
}

// HangingSignBlock.getStateForPlacement: rotation = floor((180 + yaw)*16/360 + 0.5) & 15.
export function hangingSignRotation263(yaw) {
  const a = Number.isFinite(yaw) ? yaw : 0;
  return Math.floor(((a + 180) * 16 / 360) + 0.5) & 15;
}

export function hangingSignFacing263(facing) {
  if (typeof facing === 'number' && Number.isInteger(facing)) {
    // engine / legacy wall-sign metas: 2 north, 3 south, 4 west, 5 east
    return ({ 0: 'south', 1: 'west', 2: 'north', 3: 'south', 4: 'west', 5: 'east' })[facing] || 'north';
  }
  const f = String(facing ?? 'north').replace(/^minecraft:/, '').toLowerCase();
  return FACING_NAMES.includes(f) ? f : 'north';
}

// Placement result for a hanging sign item on a clicked block face.
// `face` uses the engine 1.8 face order: 0 down (-Y), 1 up (+Y), 2 north,
// 3 south, 4 west, 5 east. `yaw` is the player's yaw.
// Returns { ok, block, props: { attached, rotation, waterlogged } , tx,ty,tz }
// or { ok:false, reason }.
export function hangingSignPlacement263(wood, face, yaw, ctx = {}) {
  const w = HANGING_SIGN263.woods.includes(wood) ? wood : 'oak';
  const tx = ctx.x | 0, ty = ctx.y | 0, tz = ctx.z | 0;
  const waterlogged = ctx.waterlogged === true || !!ctx.inWater;
  const wall = face >= 2 && face <= 5;
  if (wall) {
    // WallHangingSignBlock: attaches to the clicked wall block; facing = the
    // clicked face (the sign points away from the wall).
    const facing = ({ 2: 'north', 3: 'south', 4: 'west', 5: 'east' })[face];
    if (ctx.hasSupport === false) return { ok: false, reason: 'no_support', wall: true };
    return { ok: true, wall: true, block: hangingSignBlockName263(w, true), tx, ty, tz,
      props: { facing, waterlogged: waterlogged ? 'true' : 'false' } };
  }
  // Ceiling hanging sign: placed below the clicked ceiling (face 0). Face 1
  // is allowed only when the block above the target is a valid ceiling.
  if (face === 0 || (face === 1 && ctx.canPlaceHanging === true)) {
    if (ctx.canPlaceHanging === false) return { ok: false, reason: 'no_ceiling', wall: false };
    const rotation = hangingSignRotation263(yaw);
    const attached = ctx.attached === true;
    return { ok: true, wall: false, block: hangingSignBlockName263(w, false), tx, ty, tz,
      props: { attached: attached ? 'true' : 'false', rotation: String(rotation), waterlogged: waterlogged ? 'true' : 'false' } };
  }
  return { ok: false, reason: 'bad_face', wall: false };
}

// Support checks for existing hanging signs.
//   wall: solid block behind the sign (opposite the facing direction).
//   ceiling: solid block above OR a hanging sign above with the same rotation
//            (HangingSignBlock.canSurvive chain rule) OR block above is a
//            hanging sign that can chain.
export function hangingSignSupportOk263(blockName, props, getBlockName, x, y, z, isSolid) {
  if (!isHangingSign263(blockName)) return false;
  if (isWallHangingSign263(blockName)) {
    const facing = hangingSignFacing263(props && props.facing);
    const d = ({ north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] })[facing] || [0, 1];
    // behind the sign is opposite the outward facing direction
    const bx = x + d[0], bz = z + d[1];
    const bn = getBlockName ? getBlockName(bx, y, bz) : '';
    return typeof isSolid === 'function' ? !!isSolid(bx, y, bz, bn) : !!bn && bn !== 'air';
  }
  const above = getBlockName ? getBlockName(x, y + 1, z) : '';
  if (typeof isSolid === 'function' ? isSolid(x, y + 1, z, above) : (above && above !== 'air' && !isHangingSign263(above))) return true;
  if (isHangingSign263(above) && !isWallHangingSign263(above)) return true;
  return false;
}

// Does a hanging sign above the target connect (chain)? Vanilla:
// HangingSignBlock.canPlace: block above is hanging sign with same rotation
// (attached=true) or solid.
export function hangingSignCanPlaceBelow263(blockName, props, getBlockName, x, y, z, isSolid) {
  const above = getBlockName ? getBlockName(x, y + 1, z) : '';
  if (typeof isSolid === 'function' ? isSolid(x, y + 1, z, above) : (above && above !== 'air' && !isHangingSign263(above))) return true;
  if (!isHangingSign263(above) || isWallHangingSign263(above)) return false;
  return true;
}

// HangingSignRenderer uses RotationSegment.convertToDegrees(rotation) for a
// ceiling sign and Direction.toYRot() for a wall sign.
const HANGING_SIGN_FACING_Y_ROT = Object.freeze({ south: 0, west: 90, north: 180, east: 270 });
export function hangingSignTextAngle263(blockName, props = {}) {
  const p = props || {};
  if (isWallHangingSign263(blockName)) {
    const facing = hangingSignFacing263(p.facing);
    return HANGING_SIGN_FACING_Y_ROT[facing] ?? 180;
  }
  const raw = Number(p.rotation);
  const segment = Number.isFinite(raw) ? (Math.trunc(raw) & 15) : 8;
  return segment * 360 / 16;
}

// SignBlockEntity.getSlotPlayerIsFacing (26.3): compare the sign's Y rotation
// with the direction from the sign centre to the player. A player within 90
// degrees of the front sees the front slot; the other side sees the back slot.
export function hangingSignPlayerSide263(blockName, props, x, z, px, pz) {
  if (!isHangingSign263(blockName)) return 'front';
  const dx = Number(px) - ((x | 0) + 0.5);
  const dz = Number(pz) - ((z | 0) + 0.5);
  if (!Number.isFinite(dx) || !Number.isFinite(dz)) return 'front';
  if (Math.abs(dx) < 1e-9 && Math.abs(dz) < 1e-9) return 'front';
  const signYRot = hangingSignTextAngle263(blockName, props);
  const playerYRot = Math.atan2(dz, dx) * 180 / Math.PI - 90;
  let diff = Math.abs(signYRot - playerYRot) % 360;
  if (diff > 180) diff = 360 - diff;
  return diff <= 90 ? 'front' : 'back';
}

// 26.3 DyeColor.getTextColor() values.
export const SIGN_TEXT_COLORS263 = Object.freeze({
  white: 0xf9fffe, orange: 0xf9801d, magenta: 0xc74ebd, light_blue: 0x3ab3da,
  yellow: 0xfed83d, lime: 0x80c71f, pink: 0xf38baa, gray: 0x474f52,
  light_gray: 0x9d9d97, cyan: 0x169c9c, purple: 0x8932b8, blue: 0x3c44aa,
  brown: 0x835432, green: 0x5e7c16, red: 0xb02e26, black: 0x1d1d21,
});

function scaleRgb263(rgb, f) {
  const r = Math.floor(((rgb >> 16) & 255) * f);
  const g = Math.floor(((rgb >> 8) & 255) * f);
  const b = Math.floor((rgb & 255) * f);
  return (r << 16) | (g << 8) | b;
}

// AbstractSignRenderer colors: glowing text keeps the dye color; normal text
// uses ARGB.scaleRGB(color, 0.4F).
export function hangingSignTextColor263(side) {
  const name = String((side && side.color) || 'black').replace(/^minecraft:/, '').toLowerCase();
  const rgb = SIGN_TEXT_COLORS263[name] ?? SIGN_TEXT_COLORS263.black;
  return side && side.glowing ? rgb : scaleRgb263(rgb, 0.4);
}

export function normalizeHangingSignSide263(side) {
  const s = side && typeof side === 'object' ? side : {};
  const lines = Array.isArray(s.lines) ? s.lines.slice(0, 4).map((l) => String(l ?? '')) : ['', '', '', ''];
  while (lines.length < 4) lines.push('');
  const color = typeof s.color === 'string' && s.color ? s.color.replace(/^minecraft:/, '') : 'black';
  return { lines, color, glowing: !!s.glowing };
}

export function createHangingSignData263(init = {}) {
  const base = normalizeHangingSignSide263(init.front || { lines: init.lines });
  const front = normalizeHangingSignSide263(init.front || { lines: init.lines, color: init.color, glowing: init.glowing });
  const back = normalizeHangingSignSide263(init.back || {});
  if (init.color && !(init.front && init.front.color)) front.color = String(init.color).replace(/^minecraft:/, '');
  if (init.glowing && !(init.front && init.front.glowing)) front.glowing = true;
  return { front, back, waxed: !!init.waxed };
}

// Validate sign edit text from the server packet (`update_sign` lines are JSON
// chat components or plain strings). Returns the four plain lines or null.
export function hangingSignEditLines263(lines, maxLen = HANGING_SIGN263.maxLineLength) {
  if (!Array.isArray(lines)) return null;
  const out = ['', '', '', ''];
  for (let i = 0; i < 4; i++) {
    let raw = lines[i] ?? '';
    let text = raw;
    if (raw && typeof raw === 'object') {
      try { text = JSON.parse(JSON.stringify(raw)); } catch { text = String(raw); }
    }
    if (typeof raw === 'string') {
      const t = raw.trim();
      if ((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('"') && t.endsWith('"'))) {
        try {
          const j = JSON.parse(t);
          text = typeof j === 'string' ? j : (j && typeof j === 'object' ? chatPlain263(j) : raw);
        } catch { text = raw; }
      }
    }
    if (text && typeof text === 'object') text = chatPlain263(text);
    text = String(text ?? '').slice(0, maxLen);
    out[i] = text;
  }
  return out;
}

function chatPlain263(c) {
  if (c === null || c === undefined) return '';
  if (typeof c === 'string' || typeof c === 'number') return String(c);
  if (Array.isArray(c)) return c.map(chatPlain263).join('');
  let s = typeof c.text === 'string' ? c.text : (typeof c.translate === 'string' ? c.translate : '');
  if (Array.isArray(c.extra)) s += c.extra.map(chatPlain263).join('');
  return s;
}

// Applying an edit to one side. Waxed signs refuse edits. Returns
// { ok, data, sound } with the updated copy.
export function applyHangingSignEdit263(data, side, lines, opts = {}) {
  const d = createHangingSignData263(data || {});
  if (d.waxed) return { ok: false, reason: 'waxed', data: d, sound: 'block.hanging_sign.waxed_interact_fail' };
  const s = String(side || 'front').toLowerCase() === 'back' ? 'back' : 'front';
  const parsed = hangingSignEditLines263(lines);
  if (!parsed) return { ok: false, reason: 'bad_lines', data: d };
  const before = d[s];
  d[s] = normalizeHangingSignSide263({
    lines: parsed, color: opts.color ?? before.color, glowing: opts.glowing ?? before.glowing,
  });
  return { ok: true, side: s, data: d, changed: before.lines.join('\n') !== parsed.join('\n') };
}

export function waxHangingSign263(data, waxed) {
  const d = createHangingSignData263(data || {});
  d.waxed = waxed === undefined ? true : !!waxed;
  return d;
}

// Real 26.3 SignBlockEntity save/load NBT (`front_text` / `back_text` with
// messages list of JSON strings, color, has_glowing_text, plus `is_waxed`).
// Returns plain JS values; NBT tags are produced by the caller.
export function hangingSignPlainNbt263(data) {
  const d = createHangingSignData263(data || {});
  const text = (s) => ({
    messages: s.lines.map((l) => JSON.stringify({ text: String(l ?? '') })),
    color: s.color || 'black',
    has_glowing_text: !!s.glowing,
  });
  return { is_waxed: !!d.waxed, front_text: text(d.front), back_text: text(d.back) };
}

export function hangingSignFromPlainNbt263(nbt) {
  if (!nbt || typeof nbt !== 'object') return createHangingSignData263({});
  const val = (v, d) => (v && typeof v === 'object' && !Array.isArray(v) && v.value !== undefined) ? v.value : (v === undefined || v === null ? d : v);
  const list = (v) => (Array.isArray(v) ? v : (v && Array.isArray(v.value) ? v.value : []));
  const side = (raw) => {
    if (!raw) return normalizeHangingSignSide263({});
    const r = raw.v && typeof raw.v === 'object' ? raw.v : raw;
    const msgs = list(r.messages);
    const lines = hangingSignEditLines263(msgs.map((m) => {
      const mm = val(m, '');
      if (typeof mm === 'string') return mm;
      if (mm && typeof mm === 'object') return mm;
      return String(mm ?? '');
    })) || ['', '', '', ''];
    return normalizeHangingSignSide263({
      lines,
      color: String(val(r.color, 'black')),
      glowing: val(r.has_glowing_text, false) === true || val(r.has_glowing_text, 0) === 1 || val(r.has_glowing_text, 0) === '1b',
    });
  };
  const f = nbt.front_text || (nbt.v && nbt.v.front_text);
  const b = nbt.back_text || (nbt.v && nbt.v.back_text);
  const wax = val(nbt.is_waxed ?? (nbt.v && nbt.v.is_waxed), false);
  return createHangingSignData263({
    front: side(f), back: side(b),
    waxed: wax === true || wax === 1 || wax === '1b',
  });
}

export default {
  BOOKSHELF263, HANGING_SIGN263,
  bookshelfFacing263, bookshelfSlotFromHit263, bookshelfSlotAt263,
  bookshelfProps263, bookshelfOccupiedMask263, bookshelfOccupiedCount263,
  bookshelfComparatorOutput263, isBookshelfBookName263, isBookshelfBookStack263,
  isEnchantedBookStack263, bookshelfInteractionSound263,
  normalizeBookshelfItems263, bookshelfUseSlot263, bookshelfItemsNbt263, bookshelfItemsFromNbt263,
  hangingSignWood263, isHangingSign263, isWallHangingSign263,
  hangingSignBlockName263, hangingSignItemName263, hangingSignSoundEvent263,
  hangingSignRotation263, hangingSignFacing263, hangingSignPlacement263,
  hangingSignSupportOk263, hangingSignCanPlaceBelow263,
  hangingSignTextAngle263, hangingSignPlayerSide263, SIGN_TEXT_COLORS263, hangingSignTextColor263,
  normalizeHangingSignSide263, createHangingSignData263, hangingSignEditLines263,
  applyHangingSignEdit263, waxHangingSign263, hangingSignPlainNbt263, hangingSignFromPlainNbt263,
};
