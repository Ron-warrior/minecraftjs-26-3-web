// potDecorations263.js — pure 26.3 decorated pot data and helpers.
//
// Real 26.3 sources (client.jar / decompiled 26.3):
//   * `PotDecorations` record: back, left, right, front (each an optional
//     ItemStackTemplate; the codec writes a compound with optional `back`,
//     `left`, `right`, `front` fields, each `{ id: "minecraft:..." }`).
//   * `DecoratedPotBlockEntity`: block entity tag `sherds` (PotDecorations
//     codec); the dropped item gets the `minecraft:pot_decorations` component
//     with the same value.
//   * `DecoratedPotRecipe`: 3x3 grid, four ingredients at back (1,0), left
//     (0,1), right (2,1), front (1,2) (row-major indices 1, 3, 5, 7).
//   * `provides_pottery_pattern` item component (mc263-item-defaults.json):
//     a sherd item provides its pattern id; the pattern asset is
//     `minecraft:<pattern>_pottery_pattern` (texture
//     `textures/entity/decorated_pot/<pattern>_pottery_pattern.png`).
//
// This file is pure data + parsing (no imports) so the core client, the
// singleplayer server module and Node tests can all share it.

// PotDecorations record order.
export const POT_SIDE_NAMES = Object.freeze(['back', 'left', 'right', 'front']);
export const POT_SIDES = POT_SIDE_NAMES;
export const POT_BRICK_ITEM = 'minecraft:brick';
export const POT_BRICK_SIDE = 'brick';

// 26.3 `provides_pottery_pattern` component values (23 sherd items).
export const POTTERY_PATTERNS = Object.freeze({
  angler_pottery_sherd: 'angler',
  archer_pottery_sherd: 'archer',
  arms_up_pottery_sherd: 'arms_up',
  blade_pottery_sherd: 'blade',
  brewer_pottery_sherd: 'brewer',
  burn_pottery_sherd: 'burn',
  danger_pottery_sherd: 'danger',
  explorer_pottery_sherd: 'explorer',
  flow_pottery_sherd: 'flow',
  friend_pottery_sherd: 'friend',
  guster_pottery_sherd: 'guster',
  heart_pottery_sherd: 'heart',
  heartbreak_pottery_sherd: 'heartbreak',
  howl_pottery_sherd: 'howl',
  miner_pottery_sherd: 'miner',
  mourner_pottery_sherd: 'mourner',
  plenty_pottery_sherd: 'plenty',
  prize_pottery_sherd: 'prize',
  scrape_pottery_sherd: 'scrape',
  sheaf_pottery_sherd: 'sheaf',
  shelter_pottery_sherd: 'shelter',
  skull_pottery_sherd: 'skull',
  snort_pottery_sherd: 'snort',
});

// Real 26.3 DecoratedPotRecipe.matches/assemble positions (3x3 row-major).
export const POT_RECIPE_SIZE = 3;
export const POT_RECIPE_SLOTS = Object.freeze({ back: 1, left: 3, right: 5, front: 7 });

// Engine live item ids for the four recipe ingredients (app/data/items.json):
// brick 336 and the 23 pottery sherd rows 6344..6366. Used only when the
// caller has no item definition table at hand (for example a crafting stub).
export const POT_ITEM_NAMES263_BY_ID = Object.freeze({
  336: 'brick',
  6344: 'angler_pottery_sherd',
  6345: 'archer_pottery_sherd',
  6346: 'arms_up_pottery_sherd',
  6347: 'blade_pottery_sherd',
  6348: 'brewer_pottery_sherd',
  6349: 'burn_pottery_sherd',
  6350: 'danger_pottery_sherd',
  6351: 'explorer_pottery_sherd',
  6352: 'flow_pottery_sherd',
  6353: 'friend_pottery_sherd',
  6354: 'guster_pottery_sherd',
  6355: 'heart_pottery_sherd',
  6356: 'heartbreak_pottery_sherd',
  6357: 'howl_pottery_sherd',
  6358: 'miner_pottery_sherd',
  6359: 'mourner_pottery_sherd',
  6360: 'plenty_pottery_sherd',
  6361: 'prize_pottery_sherd',
  6362: 'scrape_pottery_sherd',
  6363: 'sheaf_pottery_sherd',
  6364: 'shelter_pottery_sherd',
  6365: 'skull_pottery_sherd',
  6366: 'snort_pottery_sherd',
});

export const POT_BASE_TEXTURE = 'entity/decorated_pot/decorated_pot_base.png';
export const POT_SIDE_TEXTURE = 'entity/decorated_pot/decorated_pot_side.png';

const bareOf = (name) => String(name == null ? '' : name).replace(/^minecraft:/, '').replace(/^#/, '');

// Full 26.3 item name for a pot side; an item that provides no pottery pattern
// (brick, or any non-sherd item) uses the plain brick side.
export function normalizePotSide263(value) {
  let n = value;
  for (let i = 0; i < 10; i++) {
    if (n == null) break;
    if (typeof n === 'string') break;
    if (Array.isArray(n)) { n = n[0]; continue; }
    if (typeof n !== 'object') { n = null; break; }
    if (typeof n.t === 'number' && 'v' in n) { n = n.v; continue; } // typed NBT
    if (n.id !== undefined) { n = n.id; continue; } // ItemStackTemplate
    if (n.item !== undefined) { n = n.item; continue; }
    if (n.name !== undefined) { n = n.name; continue; }
    n = null;
    break;
  }
  if (typeof n !== 'string') return POT_BRICK_ITEM;
  const b = bareOf(n).toLowerCase();
  if (!b) return POT_BRICK_ITEM;
  if (b === 'brick') return POT_BRICK_ITEM;
  if (POTTERY_PATTERNS[b]) return 'minecraft:' + b;
  return POT_BRICK_ITEM;
}

export function isPotterySherd263(itemName) {
  return !!POTTERY_PATTERNS[bareOf(itemName)];
}

// `provides_pottery_pattern` -> pattern id (e.g. 'flow'), or null for brick.
export function potteryPattern263(itemName) {
  return POTTERY_PATTERNS[bareOf(itemName)] || null;
}

export function potteryPatternTexture263(itemName) {
  const p = potteryPattern263(itemName);
  return p ? 'entity/decorated_pot/' + p + '_pottery_pattern.png' : POT_SIDE_TEXTURE;
}

export function potDecorationsDefault263() {
  return { back: POT_BRICK_ITEM, left: POT_BRICK_ITEM, right: POT_BRICK_ITEM, front: POT_BRICK_ITEM };
}

// Accepts an already normalized object, a PotDecorations compound (plain or
// typed NBT, ItemStackTemplate or string values), a 4-entry list in
// PotDecorations order (back, left, right, front) or an item/block-entity
// wrapper. Missing/unknown sides become brick.
export function normalizePotDecorations263(input) {
  const out = potDecorationsDefault263();
  if (input == null) return out;
  if (typeof input === 'string') {
    const one = normalizePotSide263(input);
    if (one !== POT_BRICK_ITEM) out.back = one;
    return out;
  }
  let n = input;
  for (let i = 0; i < 10; i++) {
    if (n == null || typeof n !== 'object') break;
    if (Array.isArray(n)) break;
    if (typeof n.t === 'number' && 'v' in n) { n = n.v; continue; }
    if (n.sherds !== undefined) { n = n.sherds; continue; }
    if (n.PotDecorations !== undefined) { n = n.PotDecorations; continue; }
    if (n.pot_decorations !== undefined) { n = n.pot_decorations; continue; }
    if (n.BlockEntityTag !== undefined) { n = n.BlockEntityTag; continue; }
    if (n.decorations !== undefined) { n = n.decorations; continue; }
    break;
  }
  if (Array.isArray(n)) {
    for (let i = 0; i < POT_SIDE_NAMES.length && i < n.length; i++) out[POT_SIDE_NAMES[i]] = normalizePotSide263(n[i]);
    return out;
  }
  if (n && typeof n === 'object') {
    if (Array.isArray(n.items)) {
      for (let i = 0; i < POT_SIDE_NAMES.length && i < n.items.length; i++) out[POT_SIDE_NAMES[i]] = normalizePotSide263(n.items[i]);
      return out;
    }
    for (const side of POT_SIDE_NAMES) {
      if (n[side] !== undefined && n[side] !== null) out[side] = normalizePotSide263(n[side]);
    }
  }
  return out;
}

export function potDecorationsPlain263(dec) {
  const d = normalizePotDecorations263(dec);
  return { back: bareOf(d.back), left: bareOf(d.left), right: bareOf(d.right), front: bareOf(d.front) };
}

export function potDecorationsEqual263(a, b) {
  const x = normalizePotDecorations263(a), y = normalizePotDecorations263(b);
  return POT_SIDE_NAMES.every((s) => x[s] === y[s]);
}

export function potDecorationsIsBrick263(dec) {
  const d = normalizePotDecorations263(dec);
  return POT_SIDE_NAMES.every((s) => d[s] === POT_BRICK_ITEM);
}

// Read the decorations from an item NBT tag (typed `{t:10,v:...}` tree or plain
// object, BlockEntityTag.PotDecorations / BlockEntityTag.sherds / top-level
// pot_decorations or sherds). Returns null when the tag carries none.
export function potDecorationsFromNbt263(nbt) {
  if (!nbt || typeof nbt !== 'object') return null;
  let root = nbt;
  if (typeof root.t === 'number' && root.v && typeof root.v === 'object' && !Array.isArray(root.v)) root = root.v;
  let bet = root.BlockEntityTag;
  if (bet && typeof bet === 'object' && typeof bet.t === 'number' && bet.v !== undefined) bet = bet.v;
  let node;
  if (bet && typeof bet === 'object') {
    if (bet.PotDecorations !== undefined) node = bet.PotDecorations;
    else if (bet.sherds !== undefined) node = bet.sherds;
    else if (bet.pot_decorations !== undefined) node = bet.pot_decorations;
  }
  if (node === undefined) {
    if (root.PotDecorations !== undefined) node = root.PotDecorations;
    else if (root.sherds !== undefined) node = root.sherds;
    else if (root.pot_decorations !== undefined) node = root.pot_decorations;
  }
  if (node === undefined || node === null) return null;
  return normalizePotDecorations263(node);
}

// Decorations carried by a live item stack: engine NBT (BlockEntityTag), the
// 26.3 `components` view (`minecraft:pot_decorations`) or a plain field.
// Returns the default four-brick decorations when nothing is set.
export function potDecorationsFromItem263(item) {
  if (!item || typeof item !== 'object') return potDecorationsDefault263();
  const fromNbt = potDecorationsFromNbt263(item.nbt);
  if (fromNbt) return fromNbt;
  const comps = item.components && typeof item.components === 'object' ? item.components : null;
  if (comps) {
    const c = comps['minecraft:pot_decorations'] !== undefined ? comps['minecraft:pot_decorations'] : comps.pot_decorations;
    if (c !== undefined && c !== null) return normalizePotDecorations263(c);
  }
  if (item.pot_decorations !== undefined && item.pot_decorations !== null) return normalizePotDecorations263(item.pot_decorations);
  return potDecorationsDefault263();
}

// Typed NBT compound for the PotDecorations value (real 26.3 shape: optional
// back/left/right/front ItemStackTemplate fields, each carrying `id`).
export function potDecorationsNbt263(dec) {
  const d = normalizePotDecorations263(dec);
  const side = (v) => ({ t: 10, v: { id: { t: 8, v } } });
  return {
    t: 10,
    v: { back: side(d.back), left: side(d.left), right: side(d.right), front: side(d.front) },
  };
}

// Typed NBT tree for the dropped/crafted decorated pot item:
// BlockEntityTag.PotDecorations. Matches the engine's other block-entity item
// payloads (bannerNbt / shulkerItem / copyNbtForRule263).
export function potDecoratedItemNbt263(dec) {
  return {
    t: 10,
    v: { BlockEntityTag: { t: 10, v: { PotDecorations: potDecorationsNbt263(dec) } } },
  };
}

// Typed NBT tree for the decorated pot block entity update packet: the real
// DecoratedPotBlockEntity tag name is `sherds` and its value is PotDecorations.
export function potBlockEntityNbt263(dec) {
  return { t: 10, v: { sherds: potDecorationsNbt263(dec) } };
}

// Legacy engine item id -> bare 26.3 item name for the pot recipe ingredients.
export function potLegacyItemName263(id, items = null) {
  try {
    if (items && typeof items.def === 'function') {
      const d = items.def(id | 0);
      if (d && typeof d.name === 'string' && d.name) return bareOf(d.name);
    }
  } catch { /* fall through to the static table */ }
  return POT_ITEM_NAMES263_BY_ID[id | 0] || null;
}

// Direction.toYRot() in 26.3: SOUTH 0, WEST 90, NORTH 180, EAST 270.
export function potFacingToYRot263(facing) {
  const f = String(facing || 'north').toLowerCase();
  return f === 'south' ? 0 : f === 'west' ? 90 : f === 'east' ? 270 : 180;
}

// DecoratedPotRenderer.modelTransformation: rotate around Y by
// 180 - facing.toYRot() about the block centre (0.5, *, 0.5), in radians.
export function potFacingRotation263(facing) {
  return (180 - potFacingToYRot263(facing)) * Math.PI / 180;
}

export function potFacingDegrees263(facing) {
  return 180 - potFacingToYRot263(facing);
}

export const POT_WOBBLE_AMPLITUDE = 0.125;
export const POT_WOBBLE_TICKS = Object.freeze({ POSITIVE: 7, NEGATIVE: 10 });
// Real 26.3 DecoratedPotRenderer wobble constants (decompiled 26.3):
// positive wobble = 1.5 * (cos(t) + 0.5) * sin(t/2) * 0.015625 around X and
// sin(t) * 0.015625 around Z; negative wobble = sin(-p * 3*PI) * 0.125 * (1-p)
// around Y. All rotations pivot at (0.5, 0, 0.5).
export const POT_WOBBLE_POSITIVE_AMPLITUDE = 0.015625;
export const POT_WOBBLE_NEGATIVE_AMPLITUDE = 0.125;
export const POT_WOBBLE_PIVOT = Object.freeze([0.5, 0, 0.5]);
const f32 = Math.fround;

// Wobble style as the canonical lowercase name ('positive'/'negative') or null.
export function potWobbleStyleName263(style) {
  if (style === null || style === undefined) return null;
  if (typeof style === 'number') return style === 0 ? 'positive' : style === 1 ? 'negative' : null;
  const s = String(style).toLowerCase();
  if (s === 'positive' || s === '0' || s === 'pos') return 'positive';
  if (s === 'negative' || s === '1' || s === 'neg') return 'negative';
  return null;
}

export function potWobbleDuration263(style) {
  const s = potWobbleStyleName263(style);
  return s === 'positive' ? POT_WOBBLE_TICKS.POSITIVE : s === 'negative' ? POT_WOBBLE_TICKS.NEGATIVE : 0;
}

// DecoratedPotRenderer.extractRenderState:
// wobbleProgress = ((float)(gameTime - wobbleStartedAtTick) + partialTicks)
//                   / (float) wobbleStyle.duration
export function potWobbleProgress263(style, elapsedTicks) {
  const dur = potWobbleDuration263(style);
  if (!dur) return 0;
  return f32(f32(Number(elapsedTicks) || 0) / f32(dur));
}

// DecoratedPotRenderer.submit wobble transform. Angles are radians around the
// pivot (0.5, 0, 0.5) in block-local space; `order` is the scene-graph Euler
// order that multiplies Rx then Rz (vanilla PoseStack rotateAround X then Z).
export function potWobbleAngles263(style, progress) {
  const s = potWobbleStyleName263(style);
  const p = Number(progress);
  const base = { style: s, active: false, x: 0, y: 0, z: 0, order: 'XZY', pivot: POT_WOBBLE_PIVOT };
  if (!s || !(p >= 0 && p <= 1)) return base;
  if (s === 'positive') {
    const dt = f32(p * f32(Math.PI * 2));
    const cos = f32(Math.cos(dt));
    const sinHalf = f32(Math.sin(dt / 2));
    const tiltX = f32(-1.5 * f32(cos + 0.5) * sinHalf);
    const tiltZ = f32(Math.sin(dt));
    return {
      ...base, active: true,
      x: f32(tiltX * f32(POT_WOBBLE_POSITIVE_AMPLITUDE)),
      z: f32(tiltZ * f32(POT_WOBBLE_POSITIVE_AMPLITUDE)),
    };
  }
  const raw = f32(-p * 3 * f32(Math.PI));
  const turnAngle = f32(f32(Math.sin(raw)) * f32(POT_WOBBLE_NEGATIVE_AMPLITUDE));
  const decay = f32(1 - p);
  return { ...base, active: true, y: f32(turnAngle * decay) };
}

// Combined elapsed-ticks helper (elapsedTicks includes the render partial tick).
export function potWobbleAt263(style, elapsedTicks) {
  const progress = potWobbleProgress263(style, elapsedTicks);
  return { progress, ...potWobbleAngles263(style, progress) };
}

// AbstractContainerMenu.getRedstoneSignalFromBlockEntity on a
// DecoratedPotBlockEntity (BlockContainerSingleItem: one slot, max stack 64).
// Vanilla: Mth.floor(f * 14) + (f > 0 ? 1 : 0), f = count / maxStack.
export function potContainerSignal263(count, maxStack = 64) {
  const n = Math.max(0, Number(count) | 0);
  const max = Math.max(1, Number(maxStack) | 0);
  if (!n) return 0;
  const f = Math.min(1, n / max);
  return Math.min(15, Math.floor(f * 14) + 1);
}

// ItemStack.isSameItemSameComponents for this engine's stack shapes (legacy
// damage + nbt, plus optional 26.3 components map). Count is ignored.
export function samePotStack263(a, b) {
  if (!a || !b) return false;
  if ((a.id | 0) !== (b.id | 0)) return false;
  if ((a.damage | 0) !== (b.damage | 0)) return false;
  const an = a.nbt ? JSON.stringify(a.nbt) : '';
  const bn = b.nbt ? JSON.stringify(b.nbt) : '';
  if (an !== bn) return false;
  const ac = a.components ? JSON.stringify(a.components) : '';
  const bc = b.components ? JSON.stringify(b.components) : '';
  return ac === bc;
}

// Side names explicitly present in a PotDecorations compound. Missing sides
// are PotDecorations.EMPTY optionals (the renderer still shows brick, but
// cracked drops only yield the present items). Accepts raw NBT/plain wrappers.
export function potDecorationsPresentSides263(input) {
  if (input === null || input === undefined) return [];
  if (Array.isArray(input)) {
    const out = [];
    for (let i = 0; i < POT_SIDE_NAMES.length && i < input.length; i++) if (input[i] !== null && input[i] !== undefined) out.push(POT_SIDE_NAMES[i]);
    return out;
  }
  if (typeof input !== 'object') return [];
  let n = input;
  for (let i = 0; i < 12; i++) {
    if (n === null || n === undefined || typeof n !== 'object') break;
    if (Array.isArray(n)) return potDecorationsPresentSides263(n);
    if (typeof n.t === 'number' && n.v !== undefined) { n = n.v; continue; }
    if (n.BlockEntityTag !== undefined && n.Back !== undefined) { /* not a pot */ }
    if (n.sherds !== undefined) { n = n.sherds; continue; }
    if (n.PotDecorations !== undefined) { n = n.PotDecorations; continue; }
    if (n.pot_decorations !== undefined) { n = n.pot_decorations; continue; }
    if (n.BlockEntityTag !== undefined) { n = n.BlockEntityTag; continue; }
    if (n.decorations !== undefined) { n = n.decorations; continue; }
    if (Array.isArray(n.items)) return potDecorationsPresentSides263(n.items);
    break;
  }
  if (!n || typeof n !== 'object') return [];
  const out = [];
  for (const side of POT_SIDE_NAMES) if (n[side] !== undefined && n[side] !== null) out.push(side);
  return out;
}

// Entry used by server maps/chunk extras: decorations + item + wobble state +
// optional presentSides. Accepts the old {decorations} shape and new fields.
export function potEntryNormalize263(v) {
  const src = v && typeof v === 'object' ? v : {};
  const entry = {
    decorations: normalizePotDecorations263(src.decorations || src.sherds || src.pot_decorations || src),
    item: src.item && typeof src.item === 'object' ? { ...src.item } : null,
    wobbleStartedAtTick: Number.isFinite(src.wobbleStartedAtTick) ? (src.wobbleStartedAtTick | 0) : 0,
    lastWobbleStyle: potWobbleStyleName263(src.lastWobbleStyle),
  };
  if (Array.isArray(src.presentSides)) entry.presentSides = src.presentSides.filter((s) => POT_SIDE_NAMES.includes(s));
  return entry;
}

export function potEntryPresentSides263(entry) {
  return entry && Array.isArray(entry.presentSides) ? entry.presentSides.slice() : POT_SIDE_NAMES.slice();
}

const api = {
  POT_SIDE_NAMES, POT_SIDES, POT_BRICK_ITEM, POT_BRICK_SIDE, POTTERY_PATTERNS,
  POT_RECIPE_SIZE, POT_RECIPE_SLOTS, POT_ITEM_NAMES263_BY_ID,
  POT_BASE_TEXTURE, POT_SIDE_TEXTURE,
  normalizePotSide263, isPotterySherd263, potteryPattern263, potteryPatternTexture263,
  potDecorationsDefault263, normalizePotDecorations263, potDecorationsPlain263,
  potDecorationsEqual263, potDecorationsIsBrick263, potDecorationsFromNbt263,
  potDecorationsFromItem263, potDecorationsNbt263, potDecoratedItemNbt263,
  potBlockEntityNbt263, potLegacyItemName263, potFacingToYRot263,
  potFacingRotation263, potFacingDegrees263, POT_WOBBLE_AMPLITUDE, POT_WOBBLE_TICKS,
  POT_WOBBLE_POSITIVE_AMPLITUDE, POT_WOBBLE_NEGATIVE_AMPLITUDE, POT_WOBBLE_PIVOT,
  potWobbleStyleName263, potWobbleDuration263, potWobbleProgress263, potWobbleAngles263,
  potWobbleAt263, potContainerSignal263, samePotStack263, potDecorationsPresentSides263,
  potEntryNormalize263, potEntryPresentSides263,
};
export default api;
