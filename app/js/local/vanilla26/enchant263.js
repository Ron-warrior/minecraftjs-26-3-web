// vanilla26/enchant263.js — 26.3 data-driven enchantment rules.
//
// Pure module over app/js/local/vanilla26/tags263.js (and its generated
// enchantment table): enchanting-table pools and offers, anvil combine cost
// and compatibility, item repair partners, random loot enchantments and the
// enchantment tag helpers (tradeable / treasure / curse / double_trade_price /
// smelts_loot / looting chance). No server state, no DOM.
//
// Internal ids: classic 25 enchantments keep their 1.8 numeric ids; post-1.8
// enchantments use stable ids 70..87 (see tools/build-tags263.mjs). Window
// clues stay `id | level << 8`, so the client decodes them as before.
import {
  bare263Tag, enchantment263, enchantmentsInTag263, enchantments263,
  hasTag263, enchantsExclusive263, enchantmentCost263, enchantmentSupports263,
  itemEnchantability263, canRepairWith263,
} from './tags263.js';

export const TABLE_TAG263 = 'in_enchanting_table';
export const LOOT_TAG263 = 'on_random_loot';
export const MOB_EQUIP_TAG263 = 'on_mob_spawn_equipment';
export const TRADED_EQUIP_TAG263 = 'on_traded_equipment';
export const TRADEABLE_TAG263 = 'tradeable';
export const TREASURE_TAG263 = 'treasure';
export const CURSE_TAG263 = 'curse';
export const DOUBLE_TRADE_PRICE_TAG263 = 'double_trade_price';
export const SMELTS_LOOT_TAG263 = 'smelts_loot';

/** java.util.Random (48-bit LCG) with nextInt(bound) / nextFloat(). */
export function javaRand263(seed) {
  const MULT = 0x5DEECE66Dn, MASK = (1n << 48n) - 1n;
  let s = (BigInt(seed | 0) ^ MULT) & MASK;
  const next = (bits) => { s = (s * MULT + 11n) & MASK; return Number(s >> BigInt(48 - bits)); };
  const nextInt = (bound) => {
    if (bound === undefined) return next(32) | 0;
    bound |= 0;
    if (bound <= 0) return 0;
    if ((bound & -bound) === bound) return Number((BigInt(bound) * BigInt(next(31))) >> 31n);
    let bits = 0, val = 0;
    do { bits = next(31); val = bits % bound; } while (bits - val + (bound - 1) < 0);
    return val;
  };
  return { nextInt, nextFloat: () => next(24) / 16777216 };
}

// ---- options normalisation -------------------------------------------------

function existingRows(existing) {
  const out = [];
  for (const x of existing || []) {
    const e = enchantment263(x);
    if (e) out.push(e);
  }
  return out;
}
function conflictsWithExisting263(e, rows) {
  for (const o of rows) {
    if (o.name === e.name) return true;
    if (e.exclusiveMembers.includes(o.name) || o.exclusiveMembers.includes(e.name)) return true;
  }
  return false;
}
function normEnchants(list) {
  const out = [];
  for (const raw of list || []) {
    const name = typeof raw === 'string' ? raw : raw && (raw.name || raw.id);
    const e = enchantment263(name);
    if (!e) continue;
    const level = Math.max(1, Math.min(e.maxLevel, (raw && raw.level !== undefined ? raw.level : raw && raw.lvl !== undefined ? raw.lvl : 1) | 0));
    out.push({ name: e.name, id: e.id, level });
  }
  return out;
}

// ---- enchanting table ------------------------------------------------------

/**
 * Enchantments the 26.3 enchanting table may offer for an item: the
 * in_enchanting_table tag (36 non-treasure enchantments), filtered by the
 * enchantment's supported_items item tag. A book accepts all 36.
 */
export function tableCandidates263(itemName, opts = {}) {
  const pool = enchantmentsInTag263(TABLE_TAG263);
  if (opts.book) return pool;
  const name = bare263Tag(itemName);
  if (!name) return [];
  return pool.filter((e) => enchantmentSupports263(e.name, name));
}

/**
 * 26.3 table roll: cost-windowed weighted picks over the candidate pool.
 * `level` is the modified enchantment level for this slot. Returns
 * [{ e, l, wt }] (same shape as the 1.8 LocalServer.enchRollList).
 */
export function rollEnchantList263(rand, itemName, level, opts = {}) {
  const isBook = !!opts.book;
  const existing = existingRows(opts.existing);
  const existingNames = new Set(existing.map((e) => e.name));
  const cands = tableCandidates263(itemName, { book: isBook });
  const pool = [];
  for (const e of cands) {
    if (existingNames.has(e.name)) continue;
    if (conflictsWithExisting263(e, existing)) continue;
    for (let l = e.maxLevel; l >= 1; l--) {
      const min = enchantmentCost263(e.name, l, false);
      const max = enchantmentCost263(e.name, l, true);
      if (level >= min && level <= max) { pool.push({ e, l, wt: e.weight || 1 }); break; }
    }
  }
  if (!pool.length) return [];
  const pick = () => {
    let tot = 0;
    for (const c of pool) tot += c.wt;
    let r = rand.nextFloat() * tot;
    for (const c of pool) { r -= c.wt; if (r < 0) return c; }
    return pool[pool.length - 1];
  };
  const out = [pick()];
  let lvl = level | 0, guard = 8;
  while (rand.nextInt(50) <= lvl && guard-- > 0) {
    const last = out[out.length - 1];
    for (let i = pool.length - 1; i >= 0; i--) {
      const c = pool[i];
      if (c.e.name === last.e.name || enchantsExclusive263(c.e.name, last.e.name)) pool.splice(i, 1);
    }
    if (!pool.length) break;
    out.push(pick());
    lvl = Math.floor(lvl / 2);
  }
  return out;
}

/** Vanilla EnchantmentHelper.getEnchantmentCost modifier for one slot. */
export function modLevel263(rand, base, ability) {
  const j = Math.floor(ability / 4) + 1, h = Math.floor(j / 2) + 1;
  const k = base + rand.nextInt(h) + rand.nextInt(h);
  const f = (rand.nextFloat() + rand.nextFloat() - 1) * 0.15;
  return Math.max(1, Math.round(k * (1 + f)));
}

/**
 * The three enchanting-table offers for a table position:
 *   { costs:[c0,c1,c2], clues:[id | level<<8 | -1], offers:[[{name,id,level}]] }
 * with the vanilla 1.8 cost formula (base = nextInt(8)+1 + shelves/2 +
 * nextInt(shelves+1); costs = [base/3, 2*base/3+1, max(base, 2*shelves)]) and
 * 26.3 pools, weights, cost windows and exclusive sets.
 */
export function tableOffers263({ seed = 0, shelves = 0, itemName = '', book = false, randFactory = javaRand263, existing = [] } = {}) {
  const isBook = !!book;
  const name = bare263Tag(itemName);
  const ability = (!name && !isBook) ? 0 : isBook ? 1 : itemEnchantability263(name);
  const costs = [0, 0, 0], clues = [-1, -1, -1], offers = [[], [], []];
  if (ability <= 0) return { costs, clues, offers, ability };
  const sh = Math.min(15, shelves | 0);
  const r0 = randFactory((seed ^ 0x9e3779b9) | 0);
  const base = r0.nextInt(8) + 1 + (sh >> 1) + r0.nextInt(sh + 1);
  costs[0] = Math.max(Math.floor(base / 3), 1);
  costs[1] = Math.floor(base * 2 / 3) + 1;
  costs[2] = Math.max(base, sh * 2);
  for (let l = 0; l < 3; l++) {
    const r = randFactory((seed + l) | 0);
    const level = modLevel263(r, costs[l], ability);
    const list = rollEnchantList263(r, name, level, { book: isBook, existing });
    if (!list.length) continue;
    clues[l] = (list[0].e.id & 255) | ((list[0].l & 255) << 8);
    offers[l] = list.map((c) => ({ name: c.e.name, id: c.e.id, level: c.l }));
  }
  return { costs, clues, offers, ability };
}

// ---- anvil -----------------------------------------------------------------

/** Can `enchName` be applied to `itemName`? Books accept every enchantment. */
export function anvilCanApplyEnchant263(enchName, itemName, isBook = false) {
  const e = enchantment263(enchName);
  if (!e) return false;
  if (isBook) return true;
  return enchantmentSupports263(e.name, itemName);
}

/** 26.3 repairable component: can `materialName` repair `itemName`? */
export function anvilRepairWith263(itemName, materialName) {
  return canRepairWith263(itemName, materialName);
}

/**
 * 26.3 anvil enchantment combine.
 * Inputs: left item name + its enchantments [{name,level}], right item name +
 * its enchantments; rightIsBook / leftIsBook flag enchanted books.
 * Rules: right enchantments must be supported by the left item (or book);
 * equal levels merge to level + 1 capped at maxLevel, else the higher level;
 * any enchantment in the same exclusive_set tag refuses that enchantment;
 * cost += anvilCost (book: max(1, floor(anvilCost / 2))) * new level.
 * Returns { ok, refused, enchants:[{name,id,level}], cost, reason }.
 */
export function anvilCombineEnch263({ leftName = '', rightName = '', leftEnchants = [], rightEnchants = [], rightIsBook = false, leftIsBook = false } = {}) {
  const cur = new Map();
  const order = [];
  for (const en of normEnchants(leftEnchants)) {
    if (!cur.has(en.name)) order.push(en.name);
    cur.set(en.name, en.level);
  }
  const leftOut = () => order.filter((n) => cur.has(n)).map((n) => {
    const e = enchantment263(n);
    return { name: n, id: e.id, level: cur.get(n) };
  });
  const right = normEnchants(rightEnchants);
  if (!right.length) return { ok: false, refused: false, enchants: leftOut(), cost: 0, reason: 'no-enchantments' };
  let applied = false, refused = false, cost = 0;
  const reasons = [];
  for (const en of right) {
    const e = enchantment263(en.name);
    if (!e) continue;
    if (!(leftIsBook || enchantmentSupports263(e.name, leftName))) {
      refused = true; reasons.push('unsupported:' + e.name); continue;
    }
    const has = cur.get(e.name) || 0;
    let nl = has === en.level ? en.level + 1 : Math.max(has, en.level);
    if (nl > e.maxLevel) nl = e.maxLevel;
    if (nl <= has) continue; // already at max level / weaker than left
    let conflict = false;
    for (const other of cur.keys()) {
      if (other !== e.name && enchantsExclusive263(other, e.name)) { conflict = true; break; }
    }
    if (conflict) { refused = true; reasons.push('exclusive:' + e.name); continue; }
    if (!cur.has(e.name)) order.push(e.name);
    cur.set(e.name, nl);
    applied = true;
    let unit = e.anvilCost;
    if (rightIsBook) unit = Math.max(1, Math.floor(unit / 2));
    cost += unit * nl;
  }
  if (!applied) {
    return { ok: false, refused, enchants: leftOut(), cost: 0, reason: refused ? reasons.join(',') : 'unchanged' };
  }
  return { ok: true, refused, enchants: leftOut(), cost, reason: refused ? reasons.join(',') : 'ok' };
}

// ---- loot / trading / tag helpers -----------------------------------------

/**
 * One random enchantment for loot or equipment from `tag` (default
 * on_random_loot), weighted by the enchantment weight, level uniform
 * 1..maxLevel. Supported items and exclusive sets are respected.
 * Returns { name, id, level } or null.
 */
export function randomLootEnchant263(itemName, rand, opts = {}) {
  const tag = opts.tag || LOOT_TAG263;
  const name = bare263Tag(itemName);
  if (!name) return null;
  const existing = existingRows(opts.existing);
  const pool = [];
  for (const e of enchantmentsInTag263(tag)) {
    if (!enchantmentSupports263(e.name, name)) continue;
    if (conflictsWithExisting263(e, existing)) continue;
    pool.push(e);
  }
  if (!pool.length) return null;
  let total = 0;
  for (const e of pool) total += e.weight || 1;
  let r = rand.nextFloat() * total;
  let hit = pool[pool.length - 1];
  for (const e of pool) { r -= e.weight || 1; if (r < 0) { hit = e; break; } }
  const level = 1 + rand.nextInt(hit.maxLevel);
  return { name: hit.name, id: hit.id, level };
}

/** Roll up to `count` random loot enchantments for an item (exclusive-safe). */
export function rollEquipmentEnchants263(itemName, rand, opts = {}) {
  const count = Math.max(0, opts.count === undefined ? 1 : opts.count | 0);
  const out = [];
  const existing = (opts.existing || []).slice();
  for (let i = 0; i < count; i++) {
    const en = randomLootEnchant263(itemName, rand, { ...opts, existing });
    if (!en) break;
    out.push(en);
    existing.push(en.name);
  }
  return out;
}

export function tradePriceDoubled263(enchName) { return hasTag263('enchantment', DOUBLE_TRADE_PRICE_TAG263, enchName); }
export function isTradeableEnchant263(enchName) { return hasTag263('enchantment', TRADEABLE_TAG263, enchName); }
export function isTreasureEnchant263(enchName) { return hasTag263('enchantment', TREASURE_TAG263, enchName); }
export function isCurseEnchant263(enchName) { return hasTag263('enchantment', CURSE_TAG263, enchName); }
export function smeltsLootEnchant263(enchName) { return hasTag263('enchantment', SMELTS_LOOT_TAG263, enchName); }

/** Extra drop chance from Looting at `level` (0.01 per level, from its data). */
export function lootingChance263(level) {
  const lv = level | 0;
  if (lv <= 0) return 0;
  const e = enchantment263('looting');
  const add = e && e.effects && e.effects['minecraft:equipment_drops'] && e.effects['minecraft:equipment_drops'][0];
  const v = add && add.effect && add.effect.value;
  if (!v) return 0.01 * lv;
  if (v.type === 'minecraft:linear') return (v.base || 0) + (v.per_level_above_first || 0) * (lv - 1);
  return v.value !== undefined ? v.value : 0;
}

export { enchantments263 };

export default {
  TABLE_TAG263, LOOT_TAG263, MOB_EQUIP_TAG263, TRADED_EQUIP_TAG263,
  javaRand263, tableCandidates263, rollEnchantList263, modLevel263, tableOffers263,
  anvilCanApplyEnchant263, anvilRepairWith263, anvilCombineEnch263,
  randomLootEnchant263, rollEquipmentEnchants263,
  tradePriceDoubled263, isTradeableEnchant263, isTreasureEnchant263, isCurseEnchant263,
  smeltsLootEnchant263, lootingChance263,
};
