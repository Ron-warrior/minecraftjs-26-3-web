// inventory263.js — 26.3 item data components for the live inventory.
//
// The live engine keeps item stacks as { id, count, damage, nbt } (1.8 numeric
// ids). This helper layer converts those stacks to the native 26.3 shape
// (item id + count + data component patch + defaults) through the canonical
// 26.3 id mapping in ids263.js, and back again. It does not change the wire
// or save shapes: normalizeItemStack263() only adds canonical fields beside
// the legacy ones.
//
// Requires initIds263(), initItems263() and initItemDefaults263() (or pass the
// data tables to initInventory263() once).

import { ItemStack263 } from './itemStack263.js';
import {
  initItems263, getItem263ByName,
} from './items263.js';
import {
  initItemDefaults263, getItemDefaults263, itemDefaultMaxStack263,
} from './itemDefaults263.js';
import {
  initIds263, itemName263, item263Data, itemId263,
} from './ids263.js';

let legacyItems = [];
let legacyIds = new Set();
let legacyReverse = null; // full 26.3 name -> { id, damage }
let legacyByKey = null;   // "id:damage" -> full 26.3 name

const bareOf = (name) => {
  if (typeof name !== 'string') return null;
  return name.startsWith('minecraft:') ? name.slice(10) : name;
};
const fullOf = (name) => {
  if (typeof name !== 'string') return null;
  return name.startsWith('minecraft:') ? name : 'minecraft:' + name;
};
const clampInt = (v, d = 0) => {
  const n = Number.isFinite(Number(v)) ? Math.trunc(Number(v)) : d;
  return n;
};

// ids263 maps an unknown numeric id to a safe real fallback item (stone) and
// logs the gap. Reject ids that are not in the legacy item table first so an
// unknown live stack never turns into stone by accident.
function legacyIdKnown(id) {
  if (legacyIds.size) return legacyIds.has(id | 0);
  return (id | 0) > 0 && (id | 0) < 4096;
}

// Build a 26.3 item name for a legacy stack. ids263 is the truth; fall back to
// the legacy item's own name only when ids263 has no entry for that pair.
function nameOfLegacy(id, damage) {
  if (!legacyIdKnown(id)) return null;
  try {
    const n = itemName263(id | 0, damage | 0);
    if (n) return fullOf(n);
  } catch {}
  return null;
}

function rebuildLegacyMaps() {
  legacyReverse = new Map();
  legacyByKey = new Map();
  legacyIds = new Set();
  for (const it of legacyItems) {
    if (it && it.id !== undefined) legacyIds.add(it.id | 0);
  }
  for (const it of legacyItems) {
    if (!it || it.id === undefined) continue;
    const maxD = it.variations && it.variations.length ? 16 : 1;
    for (let d = 0; d < maxD; d++) {
      const full = nameOfLegacy(it.id, d);
      if (!full) continue;
      legacyByKey.set(it.id + ':' + d, full);
      if (!legacyReverse.has(full)) legacyReverse.set(full, { id: it.id, damage: d });
    }
  }
  // A damage value with no variation still needs its zero entry.
  for (const it of legacyItems) {
    if (!it || it.id === undefined || legacyByKey.has(it.id + ':0')) continue;
    const full = nameOfLegacy(it.id, 0);
    if (!full) continue;
    legacyByKey.set(it.id + ':0', full);
    if (!legacyReverse.has(full)) legacyReverse.set(full, { id: it.id, damage: 0 });
  }
}

/**
 * Initialise the inventory helper. All fields are optional when the matching
 * registry has already been initialised: pass the JSON tables here or call
 * initItems263()/initItemDefaults263()/initIds263() first.
 * @param {{items?:object, defaults?:object, legacyItems?:Array, ids?:object}} opts
 */
export function initInventory263(opts = {}) {
  if (opts.items) initItems263(opts.items);
  if (opts.defaults) initItemDefaults263(opts.defaults);
  if (opts.ids) {
    try { initIds263(opts.ids); } catch {}
  }
  if (Array.isArray(opts.legacyItems)) legacyItems = opts.legacyItems.slice();
  legacyIds = new Set();
  for (const it of legacyItems) if (it && it.id !== undefined) legacyIds.add(it.id | 0);
  legacyReverse = null;
  legacyByKey = null;
  return api;
}

function ensureLegacyMaps() {
  if (!legacyReverse || !legacyByKey) rebuildLegacyMaps();
}

/** 26.3 name ('minecraft:...') and registry id for a legacy id/damage. */
export function item263Identity(id, damage = 0) {
  const fullName = nameOfLegacy(id, damage);
  if (!fullName) return { name: null, bareName: null, id263: null, legacyId: id | 0, legacyDamage: damage | 0 };
  const bareName = bareOf(fullName);
  const def = getItem263ByName(bareName);
  let id263 = def ? def.id : null;
  if (id263 === null) {
    try {
      const v = itemId263(fullName);
      if (Number.isInteger(v)) id263 = v;
    } catch {}
  }
  return { name: fullName, bareName, id263, legacyId: id | 0, legacyDamage: damage | 0 };
}

/**
 * Effective 26.3 component map for an item name: the item's defaults merged
 * with a per-stack patch. Unknown item names return null.
 */
export function item263Components(name, patch = null) {
  const bare = bareOf(name);
  if (!bare) return null;
  const def = getItem263ByName(bare);
  if (!def) return null;
  const defaults = getItemDefaults263(bare)?.defaults || {};
  return { ...defaults, ...(patch || {}) };
}

/**
 * Convert one legacy stack { id, count, damage, nbt } to the native 26.3
 * stack shape. Returns null for null/empty stacks or names that do not exist
 * in the 26.3 item registry.
 */
export function toStack263(item) {
  if (!item || typeof item !== 'object') return null;
  const legacyId = clampInt(item.id, 0);
  const legacyDamage = Math.max(0, clampInt(item.damage, 0));
  const count = Math.max(0, clampInt(item.count, 1));
  if (legacyId === 0 || count === 0) return null;
  const ident = item263Identity(legacyId, legacyDamage);
  if (!ident.name || !ident.bareName) return null;
  const def = getItem263ByName(ident.bareName);
  if (!def) return null;
  const defaults = getItemDefaults263(ident.bareName)?.defaults || {};
  const maxDamage = Number.isInteger(defaults.max_damage) ? defaults.max_damage : 0;
  const patch = {};
  if (maxDamage > 0 && legacyDamage > 0) {
    patch.damage = Math.min(legacyDamage, maxDamage);
  }
  let stack;
  try {
    stack = new ItemStack263(ident.bareName, count, patch);
  } catch {
    return null;
  }
  const effective = { ...stack.defaults, ...stack.components };
  return {
    itemId: def.id,
    name: ident.name,
    bareName: ident.bareName,
    count: stack.count,
    components: effective,
    damage: Number.isInteger(effective.damage) ? effective.damage : 0,
    maxDamage,
    maxStack: itemDefaultMaxStack263(ident.bareName),
    legacyId,
    legacyDamage,
    nbt: item.nbt || null,
  };
}

/**
 * Inverse of toStack263 for the legacy engine shape. Uses stack.legacyId when
 * present, otherwise the reverse map built from the legacy item table passed
 * to initInventory263(). Returns null when the legacy id is unknown.
 */
export function fromStack263(stack) {
  if (!stack || typeof stack !== 'object') return null;
  const bare = bareOf(stack.bareName || stack.name);
  if (bare === 'air') return null;
  const count = Math.max(0, clampInt(stack.count, 1));
  if (count === 0) return null;
  const comps = stack.components || {};
  const damage = Number.isInteger(comps.damage) ? comps.damage
    : Math.max(0, clampInt(stack.damage, clampInt(stack.legacyDamage, 0)));
  let id = Number.isInteger(stack.legacyId) ? stack.legacyId : null;
  let mappedDamage = Number.isInteger(stack.legacyDamage) ? stack.legacyDamage : damage;
  if (id === null) {
    ensureLegacyMaps();
    const full = fullOf(stack.name || stack.bareName);
    const hit = legacyReverse && full ? legacyReverse.get(full) : null;
    if (!hit) return null;
    id = hit.id;
    // Prefer the mapped damage value for metadata-driven legacy variants
    // (wool colour, planks type, potion damage); actual durability only
    // applies when the mapped pair has no variation of its own.
    const mapped = legacyByKey ? legacyByKey.get(id + ':' + hit.damage) : null;
    mappedDamage = mapped ? hit.damage : damage;
  }
  return { id: id | 0, count, damage: mappedDamage | 0, nbt: stack.nbt || null };
}

/**
 * Convert a whole live inventory (main/armor/craft/cursor) to 26.3 stacks.
 */
export function inventoryTo263(main = [], armor = [], craft = [], cursor = null) {
  return {
    main: (main || []).map((it) => toStack263(it)),
    armor: (armor || []).map((it) => toStack263(it)),
    craft: (craft || []).map((it) => toStack263(it)),
    cursor: toStack263(cursor),
  };
}

/**
 * Add canonical 26.3 identity beside the legacy fields of a live item stack.
 * The legacy fields (id, count, damage, nbt) stay unchanged so wire, save and
 * existing UI code keep working. Unknown items get null name263/id263.
 */
export function normalizeItemStack263(item) {
  if (!item || typeof item !== 'object') return item;
  const ident = item263Identity(clampInt(item.id, 0), Math.max(0, clampInt(item.damage, 0)));
  item.name263 = ident.name;
  item.id263 = ident.id263;
  return item;
}

/** True when a live item stack resolves to a real 26.3 item and stack size. */
export function itemStack263Valid(item) {
  if (!item || typeof item !== 'object') return false;
  const count = clampInt(item.count, 0);
  if (count < 1) return false;
  const ident = item263Identity(clampInt(item.id, 0), Math.max(0, clampInt(item.damage, 0)));
  if (!ident.bareName || ident.id263 === null) return false;
  const def = getItem263ByName(ident.bareName);
  if (!def) return false;
  const max = itemDefaultMaxStack263(ident.bareName);
  return count <= max;
}

const api = {
  initInventory263, item263Identity, item263Components, toStack263, fromStack263,
  inventoryTo263, normalizeItemStack263, itemStack263Valid,
};
export default api;
