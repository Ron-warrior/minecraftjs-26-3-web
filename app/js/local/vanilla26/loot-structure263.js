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
const ITEM_TAGS = DATA.itemTags || {};
const INST_TAGS = DATA.instrumentTags || {};
const ENCHANT_NAMES = Object.keys(ENCHANTS);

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
    const min = Math.fround(Number(provider.min) || 0), max = Math.fround(Number(provider.max) || 0);
    return Math.fround(min + Math.fround(rnd.nextFloat() * Math.fround(max - min)));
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
  if (n === 'potion') return { id: 373, count: 1, damage: 0, nbt: null, _name: n, _potionKind: 'potion', _stack: 1 };
  if (n === 'splash_potion') return { id: 373, count: 1, damage: 0x4000, nbt: null, _name: n, _potionKind: 'splash', _stack: 1 };
  if (n === 'lingering_potion') return { id: 441, count: 1, damage: 0, nbt: null, _name: n, _potionKind: 'lingering', _stack: 1 };
  if (n === 'tipped_arrow') return { id: 440, count: 1, damage: 0, nbt: null, _name: n, _potionKind: 'tipped', _stack: 64 };
  const info = ITEM_INFO[n];
  if (!info) { noteUnsupported('item', n); return null; }
  return {
    id: info.id | 0, count: 1, damage: info.damage | 0, nbt: null, _name: n,
    _stack: info.stackSize || 64, _maxDamage: info.maxDamage || 0, _enchantable: info.enchantable || 0,
  };
}

function ensureNbt(stack) {
  if (!stack.nbt || typeof stack.nbt !== 'object') stack.nbt = {};
  return stack.nbt;
}

function isPlainBook(stack) {
  const bookInfo = ITEM_INFO.book || { id: 340, damage: 0 };
  return (stack.id | 0) === (bookInfo.id | 0) && (stack.damage | 0) === (bookInfo.damage | 0);
}

function transmuteBook(stack) {
  const enchBook = ITEM_INFO.enchanted_book || { id: 403, damage: 0, stackSize: 1 };
  stack.id = enchBook.id | 0; stack.damage = enchBook.damage | 0;
  stack._stack = enchBook.stackSize || 1;
  stack._name = 'enchanted_book';
  stack._maxDamage = enchBook.maxDamage || 0;
  stack._enchantable = enchBook.enchantable || 0;
  if (stack.nbt && stack.nbt.ench) { stack.nbt.StoredEnchantments = stack.nbt.ench; delete stack.nbt.ench; }
}

function addEnchant(stack, name, lvl) {
  // Vanilla EnchantmentHelper.enchantItem turns a plain book into an
  // enchanted book (StoredEnchantments) before adding the enchantment.
  if (isPlainBook(stack)) transmuteBook(stack);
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
  if (options === undefined || options === null) return ENCHANT_NAMES.slice();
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

// HolderSet<Item> lookup for 26.3 enchantment supported_items/primary_items.
function holderSetItems(spec, depth = 0) {
  if (spec == null || depth > 4) return [];
  if (typeof spec === 'string') {
    if (spec.startsWith('#')) return (ITEM_TAGS[bare(spec.slice(1))] || []).slice();
    return [bare(spec)];
  }
  if (Array.isArray(spec)) {
    const out = [];
    for (const v of spec) for (const n of holderSetItems(v, depth + 1)) out.push(n);
    return out;
  }
  if (typeof spec === 'object') {
    for (const k of ['values', 'value', 'id']) {
      if (spec[k] !== undefined) return holderSetItems(spec[k], depth + 1);
    }
  }
  return [];
}

function enchantmentSupportsItem(en, itemName) {
  if (!en || !itemName) return false;
  return holderSetItems(en.supportedItems).includes(itemName);
}

function enchantmentIsPrimaryItem(en, itemName) {
  if (!enchantmentSupportsItem(en, itemName)) return false;
  if (en.primaryItems == null) return true;
  return holderSetItems(en.primaryItems).includes(itemName);
}

function enchantmentCompatible(a, b) {
  if (!a || !b || a.name === b.name) return false;
  const exA = Array.isArray(a.en.exclusiveMembers) ? a.en.exclusiveMembers : [];
  const exB = Array.isArray(b.en.exclusiveMembers) ? b.en.exclusiveMembers : [];
  return !exA.includes(b.name) && !exB.includes(a.name);
}

function mthNextInt(rnd, min, max) {
  return min >= max ? min : min + rnd.nextInt(max - min + 1);
}

function weightedPickEnchant(list, rnd) {
  let total = 0;
  for (const e of list) total += e.en.weight | 0;
  if (total <= 0) return null;
  let pick = rnd.nextInt(total);
  for (const e of list) {
    pick -= e.en.weight | 0;
    if (pick < 0) return e;
  }
  return null;
}

function availableEnchantmentResults(value, stack, source) {
  const results = [];
  const book = isPlainBook(stack);
  const itemName = stack._name || stackNameOf(stack);
  for (const name of source) {
    const en = ENCHANTS[bare(name)];
    if (!en || !(book || enchantmentIsPrimaryItem(en, itemName))) continue;
    const minCost = en.minCost || { base: 1, per: 0 };
    const maxCost = en.maxCost || { base: 1, per: 0 };
    for (let level = en.maxLevel || 1; level >= 1; level--) {
      const lo = (minCost.base || 0) + (minCost.per || 0) * (level - 1);
      const hi = (maxCost.base || 0) + (maxCost.per || 0) * (level - 1);
      if (value >= lo && value <= hi) {
        results.push({ name: bare(name), en, level });
        break;
      }
    }
  }
  return results;
}

// EnchantmentHelper.selectEnchantment + enchantItem for EnchantWithLevelsFunction.
function enchantWithLevels(stack, mod, ctx, rnd) {
  const baseCost = resolveInt(mod.levels, rnd);
  let cost = baseCost;
  const source = enchantOptions(mod.options);
  const enchValue = stack._enchantable | 0;
  if (!(enchValue > 0)) { if (isPlainBook(stack)) transmuteBook(stack); return; }
  const bound = Math.trunc(enchValue / 4) + 1;
  cost += 1 + rnd.nextInt(bound) + rnd.nextInt(bound);
  // Java float arithmetic for (nextFloat()+nextFloat()-1.0F)*0.15F and the
  // following Mth.clamp(Math.round(cost + cost*span), 1, MAX_VALUE).
  const fsum = Math.fround(Math.fround(rnd.nextFloat()) + Math.fround(rnd.nextFloat()));
  const span = Math.fround(Math.fround(fsum - 1) * Math.fround(0.15));
  const fc = Math.fround(cost);
  const adj = Math.fround(fc + Math.fround(fc * span));
  cost = Math.round(adj);
  if (cost < 1) cost = 1;
  if (cost > 2147483647) cost = 2147483647;
  let avail = availableEnchantmentResults(cost, stack, source);
  const results = [];
  if (avail.length) {
    const first = weightedPickEnchant(avail, rnd);
    if (first) results.push(first);
    while (rnd.nextInt(50) <= cost) {
      if (results.length) {
        const target = results[results.length - 1];
        avail = avail.filter((e) => enchantmentCompatible(target, e));
      }
      if (!avail.length) break;
      const next = weightedPickEnchant(avail, rnd);
      if (next) results.push(next);
      cost = Math.trunc(cost / 2);
    }
  }
  // EnchantmentHelper.enchantItem changes a BOOK even when selection is empty.
  if (isPlainBook(stack)) transmuteBook(stack);
  for (const r of results) addEnchant(stack, r.name, r.level);
  if (mod.include_additional_cost_component && ctx.additionalCostAllowed && !stack._discard && baseCost > 0) {
    ensureNbt(stack).additional_trade_cost = baseCost;
  }
}

// EnchantRandomlyFunction: filter options by canEnchant (books skip it), pick
// one with Util.getRandomSafe, then roll Mth.nextInt(1, maxLevel).
function enchantRandomly(stack, mod, ctx, rnd) {
  const source = enchantOptions(mod.options);
  const book = isPlainBook(stack);
  const itemName = stack._name || stackNameOf(stack);
  const onlyCompatible = mod.only_compatible !== false;
  const list = source.filter((n) => {
    const en = ENCHANTS[bare(n)];
    return !!en && (book || !onlyCompatible || enchantmentSupportsItem(en, itemName));
  });
  if (!list.length) return;
  const name = bare(list[rnd.nextInt(list.length)]);
  const en = ENCHANTS[name];
  const maxLevel = en.maxLevel || 1;
  const level = mthNextInt(rnd, 1, maxLevel);
  if (isPlainBook(stack)) transmuteBook(stack);
  addEnchant(stack, name, level);
  if (mod.include_additional_cost_component && ctx.additionalCostAllowed) {
    ensureNbt(stack).additional_trade_cost = 2 + rnd.nextInt(5 + level * 10) + 3 * level;
  }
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
      // SetItemDamageFunction: non-damageable items are left untouched.
      const md = stack._maxDamage | 0;
      if (!(md > 0)) break;
      const frac = Math.max(0, Math.min(1, resolveFloat(mod.damage, rnd)));
      const add = !!mod.add;
      const base = add ? Math.fround(1 - Math.fround((stack.damage | 0) / md)) : 0;
      const clamped = Math.max(0, Math.min(1, Math.fround(Math.fround(frac) + base)));
      const pct = Math.fround(1 - Math.fround(clamped));
      stack.damage = Math.floor(Math.fround(pct * Math.fround(md))) | 0;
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
      enchantRandomly(stack, mod, ctx, rnd);
      break;
    }
    case 'enchant_with_levels': {
      enchantWithLevels(stack, mod, ctx, rnd);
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
      const zoom = mod.zoom !== undefined ? (Number(mod.zoom) | 0) : 2;
      const decoration = bare(mod.decoration || 'woodland_mansion');
      const skipExisting = mod.skip_existing_chunks !== false;
      const searchRadius = mod.search_radius !== undefined ? (Number(mod.search_radius) | 0) : 50;
      const origin = ctx.origin || null;
      let target = ctx.mapTarget || origin;
      // Server / real-world locator: ExplorationMapFunction finds the nearest
      // structure from the destination tag. A null result means no structure
      // was found, and vanilla returns the original item unchanged (no filled
      // map conversion, no map allocation). Undefined keeps the standalone
      // evaluator fallback (loot origin) for callers without a world.
      if (typeof ctx.mapLocate === 'function') {
        let located;
        try {
          located = ctx.mapLocate({
            zoom, decoration, destination: mod.destination || null,
            skipExisting, origin, searchRadius,
          });
        } catch { located = undefined; }
        if (located === null) break;
        if (located && Number.isFinite(Number(located.x)) && Number.isFinite(Number(located.z))) {
          target = { x: Number(located.x) | 0, y: Number(located.y) || (origin ? origin.y | 0 : 0), z: Number(located.z) | 0 };
        }
      }
      const fm = ITEM_INFO.filled_map;
      if (fm) {
        stack.id = fm.id | 0; stack.damage = fm.damage | 0; stack._stack = fm.stackSize || 64;
        stack._maxDamage = fm.maxDamage || 0; stack._name = 'filled_map';
      }
      const nbt = ensureNbt(stack);
      let allocated = null;
      if (typeof ctx.mapAlloc === 'function') {
        try {
          allocated = ctx.mapAlloc({
            zoom, decoration, destination: mod.destination || null,
            skipExisting, origin, targetX: target ? target.x : null, targetZ: target ? target.z : null,
            searchRadius,
          });
        } catch { allocated = null; }
      }
      let mapId;
      if (allocated && typeof allocated === 'object' && allocated.id !== undefined) mapId = allocated.id | 0;
      else if (allocated !== null && allocated !== undefined) mapId = allocated | 0;
      else {
        // Standalone evaluator fallback (no level map storage): deterministic
        // id; callers with a level map allocator receive the real free id.
        const seed = ctx.seedBase | 0;
        ctx.mapSeq = (ctx.mapSeq || 0) + 1;
        mapId = ((seed ^ Math.imul(ctx.mapSeq, 0x9E3779B1)) & 0x7fffffff) | 0;
      }
      nbt.map_id = mapId;
      // Legacy map items use the damage/metadata field as the map id; the
      // held-map path reads it there while frames also see nbt.map_id.
      stack.damage = mapId | 0;
      nbt.map_scale = zoom;
      nbt.map_tracking = true;
      nbt.map_unlimited_tracking = true;
      nbt.map_decoration = decoration;
      nbt.map_skip_existing_chunks = skipExisting;
      if (mod.destination) nbt.map_destination = String(mod.destination);
      const tx = allocated && typeof allocated === 'object' && Number.isFinite(allocated.x) ? allocated.x : (target ? target.x | 0 : null);
      const tz = allocated && typeof allocated === 'object' && Number.isFinite(allocated.z) ? allocated.z : (target ? target.z | 0 : null);
      if (tx !== null && tz !== null) {
        nbt.map_decorations = { '+': { type: decoration, x: tx, z: tz, rot: 180 } };
      }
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
// LootPool.addRandomItem expands entries first, filters conditions/weights, then
// picks by weight; a single valid entry consumes no RNG draw (26.3 LootPool).
function collectEntryCandidates(entry, ctx, rnd, out, skipCondition = false) {
  if (!entry || typeof entry !== 'object') return;
  if (!skipCondition && entry.condition && !checkConditions(entry.condition, ctx, rnd)) return;
  const t = bare(entry.type || '');
  if (t === 'alternatives') {
    for (const k of entry.children || []) {
      if (!k || typeof k !== 'object') continue;
      if (k.condition && !checkConditions(k.condition, ctx, rnd)) continue;
      collectEntryCandidates(k, ctx, rnd, out, true);
      return; // first passing alternative is expanded
    }
    return;
  }
  const raw = entry.weight === undefined ? 1 : Number(entry.weight) || 0;
  const weight = Math.max(0, raw | 0);
  if (weight > 0) out.push({ entry, weight });
}

function expandEntry(entry, ctx, rnd, out, depth, skipCondition = false) {
  if (!entry || typeof entry !== 'object') return;
  if (!skipCondition && entry.condition && !checkConditions(entry.condition, ctx, rnd)) return;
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
    for (let r = 0; r < rolls; r++) {
      // Vanilla LootPool.addRandomItem: expand entries and keep only those
      // whose conditions pass and weight > 0; a single valid entry is used
      // without a random draw.
      const candidates = [];
      for (const e of entries) collectEntryCandidates(e, ctx, rnd, candidates);
      let totalWeight = 0;
      for (const c of candidates) totalWeight += c.weight;
      if (totalWeight <= 0) continue;
      let chosen = candidates[candidates.length - 1];
      if (candidates.length > 1) {
        let pick = rnd.nextInt(totalWeight);
        for (const c of candidates) {
          if (pick < c.weight) { chosen = c; break; }
          pick -= c.weight;
        }
      }
      const tmp = [];
      expandEntry(chosen.entry, ctx, rnd, tmp, depth + 1, true);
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
    origin: opts.origin || null,
    mapTarget: opts.mapTarget || null,
    mapLocate: typeof opts.mapLocate === 'function' ? opts.mapLocate : null,
    mapAlloc: typeof opts.mapAlloc === 'function' ? opts.mapAlloc : null,
    additionalCostAllowed: !!opts.additionalCostAllowed,
  };
  const stacks = [];
  rollTableInto(tableName, ctx, rnd, stacks, 0);
  return fillSlots(stacks, rnd, slotCount);
}

function cloneStack(s, count) {
  return {
    id: s.id | 0, count: count === undefined ? s.count | 0 : count | 0, damage: s.damage | 0,
    nbt: s.nbt && typeof s.nbt === 'object' ? JSON.parse(JSON.stringify(s.nbt)) : null,
  };
}

function fillSlots(stacks, rnd, slotCount) {
  const slots = new Array(slotCount).fill(null);
  const rolled = [];
  // LootTable.createStackSplitter: split rolled stacks into max-stack chunks.
  for (const s of stacks) {
    if (!s || s._discard) continue;
    let count = s.count | 0;
    if (count <= 0) continue;
    const maxStack = Math.max(1, s._stack || 64);
    while (count > 0) {
      const take = Math.min(count, maxStack);
      rolled.push(cloneStack(s, take));
      count -= take;
    }
  }
  if (!rolled.length) return slots;
  // LootTable.fill: getAvailableSlots first (Util.shuffle), then
  // shuffleAndSplitItems (splittable >1 stacks, random split, final shuffle).
  const free = [];
  for (let i = 0; i < slotCount; i++) free.push(i);
  shuffle(free, rnd);
  const result = [];
  const splittable = [];
  for (const s of rolled) {
    if (s.count > 1) splittable.push(s);
    else result.push(s);
  }
  while (slotCount - result.length - splittable.length > 0 && splittable.length) {
    const idx = mthNextInt(rnd, 0, splittable.length - 1);
    const stack = splittable.splice(idx, 1)[0];
    const remove = mthNextInt(rnd, 1, Math.trunc(stack.count / 2));
    const copy = cloneStack(stack, remove);
    stack.count -= remove;
    if (stack.count > 1 && rnd.nextBoolean()) splittable.push(stack);
    else result.push(stack);
    if (copy.count > 1 && rnd.nextBoolean()) splittable.push(copy);
    else result.push(copy);
  }
  for (const s of splittable) result.push(s);
  shuffle(result, rnd);
  for (const stack of result) {
    if (!free.length) break; // vanilla warns and stops when the container is full
    slots[free.pop()] = stack;
  }
  return slots;
}
