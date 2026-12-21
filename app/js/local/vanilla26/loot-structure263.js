// Real 26.3 structure / container loot evaluator.
//
// Rolls the official 26.3 loot tables compiled by tools/build-structure-loot263.mjs
// (all non-block, non-entity tables from the client jar: chests/*, village
// chests, trial chambers, barrels, pots, dispensers, archaeology, spawners,
// gameplay, equipment, ...). Nothing here is a hand-coded pool.
//
// The 26.3 table format differs from 1.8: entries carry a single `condition`
// (not `conditions`), a `modifier` chain (object or array), `rolls` may be a
// number or a provider, and nested tables use entry type `minecraft:loot_table`
// with a string `value` or an inline table object.
import DATA from './structure-loot-data263.js';
import { JavaRandom } from '../../util/jrandom.js';

const TABLES = DATA.tables || {};
const ITEM_INFO = DATA.items || {};
const POTIONS = DATA.potions || {};
const ENCHANTS = DATA.enchantments || {};
const ENCH_TAGS = DATA.enchantTags || {};
const INST_TAGS = DATA.instrumentTags || {};

const TABLE_NAMES = Object.keys(TABLES).sort();
const _tableSet = new Set(TABLE_NAMES);
const unsupported = new Map();

function noteUnsupported(kind, name) {
  const k = kind + ':' + name;
  unsupported.set(k, (unsupported.get(k) || 0) + 1);
}

const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

function tableKey(name) {
  let n = bare(name);
  if (TABLES[n]) return n;
  if (_tableSet.has('chests/' + n)) return 'chests/' + n;
  // bare 'trial_chambers/entrance' -> chests/trial_chambers/entrance
  for (const pre of ['chests/', 'barrels/', 'pots/', 'dispensers/', 'archaeology/', 'spawners/', 'gameplay/', 'equipment/']) {
    if (TABLES[pre + n]) return pre + n;
  }
  return null;
}

export function structureLootTableNames() { return TABLE_NAMES.slice(); }
export function hasStructureLootTable(name) { return tableKey(name) !== null; }
export function structureLootInfo() {
  return {
    count: TABLE_NAMES.length,
    tables: TABLE_NAMES.slice(),
    items: Object.keys(ITEM_INFO).length,
    unsupported: [...unsupported.entries()].map(([k, n]) => ({ key: k, count: n })),
  };
}
// ---- Java-style random helpers -------------------------------------------
function shuffle(list, rnd) {
  for (let i = list.length; i > 1; i--) {
    const j = rnd.nextInt(i);
    const t = list[i - 1]; list[i - 1] = list[j]; list[j] = t;
  }
  return list;
}

function mthSeed(x, y, z) {
  let n = (Math.imul(x | 0, 3129871) ^ Math.imul(z | 0, 116129781) ^ (y | 0));
  n = Math.imul(n, n);
  n = Math.imul(n, 42317861) + Math.imul(n, 11);
  return BigInt(n >> 16);
}

function resolveSeed(opts) {
  if (opts.seedLo !== undefined || opts.seedHi !== undefined) {
    const lo = BigInt((opts.seedLo | 0) >>> 0);
    const hi = BigInt((opts.seedHi | 0));
    const v = (hi << 32n) | lo;
    if (v !== 0n) return BigInt.asIntN(64, v);
  }
  if (opts.seed !== undefined && opts.seed !== null) {
    let v;
    try { v = BigInt(opts.seed); } catch { v = 0n; }
    if (v !== 0n) return BigInt.asIntN(64, v);
  }
  // Deterministic fallback for containers without a stored LootTableSeed.
  const ws = (() => { try { return BigInt(opts.worldSeed ?? 0); } catch { return 0n; } })();
  let s = mthSeed(opts.x | 0, opts.y | 0, opts.z | 0) ^ ws;
  if (s === 0n) s = 0x9E3779B97F4A7C15n;
  return BigInt.asIntN(64, s);
}

// ---- number providers ------------------------------------------------------
function resolveInt(provider, rnd) {
  if (typeof provider === 'number') return provider | 0;
  if (provider === undefined || provider === null) return 1;
  if (typeof provider !== 'object') return Number(provider) | 0;
  const t = bare(provider.type || 'constant');
  if (t === 'constant') return (provider.value | 0);
  if (t === 'uniform') {
    const min = provider.min | 0, max = provider.max | 0;
    if (max <= min) return min;
    return min + rnd.nextInt(max - min + 1);
  }
  if (t === 'binomial') {
    const n = provider.n | 0;
    const p = Number(provider.p) || 0;
    let c = 0;
    for (let i = 0; i < n; i++) if (rnd.nextFloat() < p) c++;
    return c;
  }
  noteUnsupported('provider', t);
  return 0;
}

function resolveFloat(provider, rnd) {
  if (typeof provider === 'number') return provider;
  if (!provider || typeof provider !== 'object') return Number(provider) || 0;
  const t = bare(provider.type || 'constant');
  if (t === 'constant') return Number(provider.value) || 0;
  if (t === 'uniform') {
    const min = Number(provider.min) || 0, max = Number(provider.max) || 0;
    return min + rnd.nextFloat() * (max - min);
  }
  noteUnsupported('provider', t);
  return 0;
}

// ---- conditions ------------------------------------------------------------
function checkConditions(cond, ctx, rnd) {
  if (!cond) return true;
  if (Array.isArray(cond)) return cond.every((c) => checkConditions(c, ctx, rnd));
  if (typeof cond !== 'object') return true;
  const t = bare(cond.type || '');
  switch (t) {
    case 'random_chance': return rnd.nextFloat() < (Number(cond.chance) || 0);
    case 'inverted': return !checkConditions(cond.term, ctx, rnd);
    case 'location_check': {
      const pr = cond.predicate || {};
      if (pr.biomes !== undefined) {
        if (!ctx.biome) return false;
        const list = Array.isArray(pr.biomes) ? pr.biomes : [pr.biomes];
        return list.some((b) => bare(b) === bare(ctx.biome));
      }
      return false;
    }
    case 'entity_properties': {
      const pr = cond.predicate || {};
      if (!ctx.entityType) return false;
      if (pr['minecraft:entity_type'] !== undefined) {
        const et = bare(pr['minecraft:entity_type']);
        if (et.startsWith('#')) return false;
        if (et !== bare(ctx.entityType)) return false;
      }
      if (pr['minecraft:components'] && ctx.components) {
        for (const [k, v] of Object.entries(pr['minecraft:components'])) {
          if (ctx.components[bare(k)] !== bare(v)) return false;
        }
      }
      return true;
    }
    case 'match_block': {
      if (!ctx.block) return false;
      const want = Array.isArray(cond.blocks) ? cond.blocks : [cond.blocks];
      if (!want.some((b) => bare(b) === bare(ctx.block))) return false;
      if (cond.state && ctx.blockState) {
        for (const [k, v] of Object.entries(cond.state)) {
          if (String(ctx.blockState[k]) !== String(v)) return false;
        }
      }
      return true;
    }
    default:
      noteUnsupported('condition', t);
      return false;
  }
}

// ---- item stacks -----------------------------------------------------------
function makeBaseStack(name, entry) {
  const n = bare(name);
  const kind = entry && entry._potionKind;
  if (n === 'potion') return { id: 373, count: 1, damage: 0, nbt: null, _potionKind: 'potion', _stack: 1 };
  if (n === 'splash_potion') return { id: 373, count: 1, damage: 0x4000, nbt: null, _potionKind: 'splash', _stack: 1 };
  if (n === 'lingering_potion') return { id: 441, count: 1, damage: 0, nbt: null, _potionKind: 'lingering', _stack: 1 };
  if (n === 'tipped_arrow') return { id: 440, count: 1, damage: 0, nbt: null, _potionKind: 'tipped', _stack: 64 };
  const info = ITEM_INFO[n];
  if (!info) { noteUnsupported('item', n); return null; }
  return { id: info.id | 0, count: 1, damage: info.damage | 0, nbt: null, _stack: info.stackSize || 64, _maxDamage: info.maxDamage || 0 };
}

function ensureNbt(stack) {
  if (!stack.nbt || typeof stack.nbt !== 'object') stack.nbt = {};
  return stack.nbt;
}

function addEnchant(stack, name, lvl) {
  // Vanilla enchant_randomly / enchant_with_levels turn a plain book into an
  // enchanted book (StoredEnchantments) before adding the enchantment.
  const bookInfo = ITEM_INFO.book || { id: 340, damage: 0 };
  const enchBook = ITEM_INFO.enchanted_book || { id: 403, damage: 0, stackSize: 1 };
  if ((stack.id | 0) === (bookInfo.id | 0) && (stack.damage | 0) === (bookInfo.damage | 0)) {
    stack.id = enchBook.id | 0; stack.damage = enchBook.damage | 0; stack._stack = enchBook.stackSize || 1;
    if (stack.nbt && stack.nbt.ench) { stack.nbt.StoredEnchantments = stack.nbt.ench; delete stack.nbt.ench; }
  }
  const en = ENCHANTS[bare(name)];
  if (!en) { noteUnsupported('enchant', bare(name)); return; }
  const level = Math.max(1, Math.min(en.maxLevel || 1, lvl | 0));
  const nbt = ensureNbt(stack);
  const key = stack.id === 403 ? 'StoredEnchantments' : 'ench';
  let arr = Array.isArray(nbt[key]) ? nbt[key] : null;
  if (!arr) {
    // Books and non-books use one array in this engine's NBT.
    arr = [];
    nbt[key] = arr;
  }
  const hit = arr.find((e) => e && (e.id | 0) === en.id);
  if (hit) hit.lvl = Math.max(hit.lvl | 0, level);
  else arr.push({ id: en.id, lvl: level });
}

function enchantOptions(options) {
  if (Array.isArray(options)) return options.map(bare);
  if (typeof options !== 'string') return [];
  const o = bare(options);
  if (o.startsWith('#')) {
    const tag = bare(o.slice(1));
    const list = ENCH_TAGS[tag];
    if (Array.isArray(list)) return list.slice();
    noteUnsupported('enchant_tag', tag);
    return [];
  }
  return [o];
}

function pickWeighted(list, weightOf, rnd) {
  let total = 0;
  for (const it of list) total += weightOf(it);
  if (total <= 0) return null;
  let pick = rnd.nextInt(total);
  for (const it of list) {
    const w = weightOf(it);
    if (pick < w) return it;
    pick -= w;
  }
  return list[list.length - 1] || null;
}

function applyModifier(stack, mod, ctx, rnd) {
  if (!stack || !mod || typeof mod !== 'object') return;
  const t = bare(mod.type || '');
  switch (t) {
    case 'set_count': {
      stack.count = resolveInt(mod.count, rnd);
      if (stack.count <= 0) stack._discard = true;
      break;
    }
    case 'set_damage': {
      const frac = Math.max(0, Math.min(1, resolveFloat(mod.damage, rnd)));
      const md = stack._maxDamage || 0;
      if (md > 0) stack.damage = Math.floor((1 - frac) * md) | 0;
      else ensureNbt(stack).damage_fraction = frac;
      break;
    }
    case 'set_potion': {
      const pn = bare(mod.id);
      const p = POTIONS[pn];
      if (!p) { noteUnsupported('potion', pn); break; }
      const base = stack._potionKind === 'splash' ? 0x4000 : 0;
      stack.damage = (p.damage | 0) | base;
      break;
    }
    case 'enchant_randomly': {
      const list = enchantOptions(mod.options || []);
      if (!list.length) break;
      const name = list[rnd.nextInt(list.length)];
      addEnchant(stack, name, 1);
      break;
    }
    case 'enchant_with_levels': {
      const lvl = resolveInt(mod.levels, rnd);
      const list = enchantOptions(mod.options || []);
      if (!list.length) break;
      const name = pickWeighted(list, (n) => (ENCHANTS[n] && ENCHANTS[n].weight) || 1, rnd);
      if (!name) break;
      const en = ENCHANTS[name];
      const cap = Math.max(1, Math.min(en ? en.maxLevel || 1 : 1, Math.floor(lvl / 2) + 1));
      addEnchant(stack, name, Math.min(cap, 1 + (lvl > 0 ? rnd.nextInt(cap) : 0)));
      break;
    }
    case 'set_enchantments': {
      for (const [name, lvl] of Object.entries(mod.enchantments || {})) {
        addEnchant(stack, name, resolveInt(lvl, rnd));
      }
      break;
    }
    case 'set_stew_effect': {
      const fx = [];
      for (const e of mod.effects || []) {
        fx.push({ type: bare(e.type), duration: resolveInt(e.duration, rnd), amplifier: resolveInt(e.amplifier ?? 0, rnd) });
      }
      ensureNbt(stack).stew_effects = fx;
      break;
    }
    case 'set_instrument': {
      let opts = [];
      if (typeof mod.options === 'string' && bare(mod.options).startsWith('#')) {
        const tag = bare(bare(mod.options).slice(1));
        opts = (INST_TAGS[tag] || []).slice();
        if (!opts.length) noteUnsupported('instrument_tag', tag);
      } else if (Array.isArray(mod.options)) opts = mod.options.map(bare);
      else if (typeof mod.options === 'string') opts = [bare(mod.options)];
      if (opts.length) ensureNbt(stack).instrument = 'minecraft:' + opts[rnd.nextInt(opts.length)];
      break;
    }
    case 'set_name': {
      const nm = mod.name;
      const nbt = ensureNbt(stack);
      if (!nbt.display) nbt.display = {};
      nbt.display.Name = typeof nm === 'string' ? nm : JSON.stringify(nm ?? '');
      break;
    }
    case 'exploration_map': {
      const fm = ITEM_INFO.filled_map;
      if (fm) { stack.id = fm.id | 0; stack.damage = fm.damage | 0; stack._stack = fm.stackSize || 64; stack._maxDamage = fm.maxDamage || 0; }
      const nbt = ensureNbt(stack);
      const seed = ctx.seedBase | 0;
      ctx.mapSeq = (ctx.mapSeq || 0) + 1;
      nbt.map_id = ((seed ^ Math.imul(ctx.mapSeq, 0x9E3779B1)) & 0x7fffffff) | 0;
      nbt.map_decoration = bare(mod.decoration || '');
      if (mod.destination) nbt.map_destination = String(mod.destination);
      break;
    }
    case 'filtered': {
      const pass = checkItemFilter(mod.item_filter, stack);
      if (!pass) {
        const onFail = mod.on_fail;
        if (onFail) {
          const chain = Array.isArray(onFail) ? onFail : [onFail];
          for (const m of chain) applyModifier(stack, m, ctx, rnd);
        }
      }
      break;
    }
    case 'discard': {
      stack._discard = true;
      break;
    }
    case 'set_ominous_bottle_amplifier': {
      ensureNbt(stack).ominous_bottle_amplifier = resolveInt(mod.amplifier, rnd);
      break;
    }
    case 'set_components': {
      const nbt = ensureNbt(stack);
      if (!nbt.components || typeof nbt.components !== 'object') nbt.components = {};
      Object.assign(nbt.components, mod.components || {});
      break;
    }
    default:
      noteUnsupported('modifier', t);
      break;
  }
}

function checkItemFilter(filter, stack) {
  if (!filter || typeof filter !== 'object') return true;
  const preds = filter.predicates || filter.components || filter;
  if (Array.isArray(filter.items)) {
    const name = stackNameOf(stack);
    if (!filter.items.some((n) => bare(n) === name)) return false;
  }
  if (preds && typeof preds === 'object') {
    const nbt = stack.nbt || {};
    for (const [k, v] of Object.entries(preds)) {
      const key = bare(k);
      if (key === 'map_id') { if (nbt.map_id === undefined || nbt.map_id === null) return false; }
      else if (key === 'trim') { if (!nbt.components || !nbt.components['minecraft:trim']) return false; }
      else if (nbt.components && nbt.components[k] !== undefined) { /* present */ }
      else if (v && typeof v === 'object' && v.predicates) { if (!checkItemFilter(v, stack)) return false; }
      else return false;
    }
  }
  return true;
}

function stackNameOf(stack) {
  // Reverse lookup is not needed for slot output; only used by item_filter.
  for (const [n, info] of Object.entries(ITEM_INFO)) if ((info.id | 0) === (stack.id | 0)) return n;
  return '';
}

function applyModifiers(stack, mod, ctx, rnd) {
  if (!stack || !mod) return;
  const chain = Array.isArray(mod) ? mod : [mod];
  for (const m of chain) {
    if (!stack || stack._discard) break;
    applyModifier(stack, m, ctx, rnd);
  }
}

// ---- table evaluation ------------------------------------------------------
function expandEntry(entry, ctx, rnd, out, depth) {
  if (!entry || typeof entry !== 'object') return;
  if (entry.condition && !checkConditions(entry.condition, ctx, rnd)) return;
  const t = bare(entry.type || '');
  if (t === 'item') {
    const base = makeBaseStack(entry.name, entry);
    if (!base) return;
    if (entry.modifier) applyModifiers(base, entry.modifier, ctx, rnd);
    if (!base._discard) out.push(base);
    return;
  }
  if (t === 'empty') return;
  if (t === 'alternatives') {
    const kids = entry.children || [];
    for (const k of kids) {
      if (k && k.condition && !checkConditions(k.condition, ctx, rnd)) continue;
      const tmp = [];
      expandEntry(k, ctx, rnd, tmp, depth + 1);
      if (!entry.modifier) { for (const s of tmp) out.push(s); }
      else for (const s of tmp) { applyModifiers(s, entry.modifier, ctx, rnd); if (!s._discard) out.push(s); }
      return;
    }
    return;
  }
  if (t === 'loot_table') {
    const tmp = [];
    if (typeof entry.value === 'string') {
      rollTableInto(entry.value, ctx, rnd, tmp, depth + 1);
    } else if (entry.value && typeof entry.value === 'object') {
      rollTableObjectInto(entry.value, ctx, rnd, tmp, depth + 1);
    }
    if (entry.modifier) {
      for (const s of tmp) { applyModifiers(s, entry.modifier, ctx, rnd); if (!s._discard) out.push(s); }
    } else for (const s of tmp) out.push(s);
    return;
  }
  noteUnsupported('entry', t);
}

function rollTableObjectInto(table, ctx, rnd, out, depth) {
  if (!table || depth > 16) return;
  for (const pool of table.pools || []) {
    if (!pool || typeof pool !== 'object') continue;
    if (pool.condition && !checkConditions(pool.condition, ctx, rnd)) continue;
    const rolls = resolveInt(pool.rolls ?? 1, rnd);
    if (!(rolls > 0)) continue;
    const entries = Array.isArray(pool.entries) ? pool.entries : [];
    if (!entries.length) continue;
    const totalWeight = entries.reduce((a, e) => a + Math.max(0, e && e.weight !== undefined ? Number(e.weight) || 0 : 1), 0);
    if (totalWeight <= 0) continue;
    for (let r = 0; r < rolls; r++) {
      // Vanilla picks one entry by weight, then expands it (conditions are
      // evaluated during expansion).
      let pick = rnd.nextInt(totalWeight);
      let chosen = entries[entries.length - 1];
      for (const e of entries) {
        const w = Math.max(0, e && e.weight !== undefined ? Number(e.weight) || 0 : 1);
        if (pick < w) { chosen = e; break; }
        pick -= w;
      }
      const tmp = [];
      expandEntry(chosen, ctx, rnd, tmp, depth + 1);
      for (const s of tmp) {
        if (pool.modifier) {
          applyModifiers(s, pool.modifier, ctx, rnd);
          if (!s._discard) out.push(s);
        } else if (!s._discard) out.push(s);
      }
    }
  }
}

function rollTableInto(name, ctx, rnd, out, depth) {
  const key = tableKey(name);
  if (!key) { noteUnsupported('table', bare(name)); return; }
  rollTableObjectInto(TABLES[key], ctx, rnd, out, depth);
}

/**
 * Roll a real 26.3 structure/container loot table.
 * opts: { seedLo, seedHi } | { seed } | { worldSeed, x, y, z }; slots=27,
 *       biome?, entityType?, components?, block?, blockState?.
 * Returns an array of `slots` slots, each null or { id, count, damage, nbt }.
 */
export function rollStructureLoot(tableName, opts = {}) {
  const slotCount = Math.max(1, (opts.slots | 0) || 27);
  const seed = resolveSeed(opts);
  const rnd = opts.rnd || new JavaRandom(seed);
  const ctx = {
    biome: opts.biome || null,
    entityType: opts.entityType || null,
    components: opts.components || null,
    block: opts.block || null,
    blockState: opts.blockState || null,
    seedBase: Number(seed & 0x7fffffffn) | 0,
  };
  const stacks = [];
  rollTableInto(tableName, ctx, rnd, stacks, 0);
  return fillSlots(stacks, rnd, slotCount);
}

function fillSlots(stacks, rnd, slotCount) {
  const slots = new Array(slotCount).fill(null);
  const live = [];
  for (const s of stacks) {
    if (!s || s._discard) continue;
    let count = s.count | 0;
    if (count <= 0) continue;
    const maxStack = Math.max(1, s._stack || 64);
    while (count > 0) {
      const take = Math.min(count, maxStack);
      live.push({ id: s.id | 0, count: take, damage: s.damage | 0, nbt: s.nbt && typeof s.nbt === 'object' ? JSON.parse(JSON.stringify(s.nbt)) : null });
      count -= take;
    }
  }
  if (!live.length) return slots;
  // Vanilla 1.21+ fills a container by shuffling the empty slot list and the
  // rolled item list, then splitting stacks across the available slots.
  const free = [];
  for (let i = 0; i < slotCount; i++) free.push(i);
  shuffle(free, rnd);
  shuffle(live, rnd);
  for (const stack of live) {
    if (!free.length) break; // overflow drops: no slot left
    slots[free.pop()] = stack;
  }
  return slots;
}
