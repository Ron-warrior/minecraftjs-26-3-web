// Shared 26.3 block loot table -> compact drop rules compiler.
//
// Used by:
//   tools/build-live-blocks263.mjs   new 1,019 rows (row.drops)
//   tools/enrich-legacy-drops263.mjs 341 legacy rows (row.drops263[name])
//
// Input: one real 26.3 block loot table (app/data/loot263.json tables or the
// jar's data/minecraft/loot_table/blocks/<name>.json). Output:
//   { drops: [rule...], noDrop, dropSelf, silkSelf }
//
// Rule fields (existing runtime fields first, then additive extensions):
//   item, count, min, max       item name and base count range. count/min/max
//                               are always finite and >= 0 (existing shape
//                               test). Exact distributions use uniform /
//                               binomial below.
//   condition, silk, shears     tool gating: 'silk', 'shears', 'silk_or_shears',
//                               'tool' or 'normal' (not silk and not shears).
//   chance, fortune             table_bonus condition: chance[fortuneLevel]
//                               (clamped to last array entry), 'table_bonus'.
//   fortune                     apply_bonus formula:
//                                 'ore'      ore_drops: count * (max(0,
//                                            nextInt(level+2)-1)+1) when level>0
//                                 'bonus'    uniform_bonus_count:
//                                            count + nextInt(multiplier*level+1)
//                                 'binomial' binomial_with_bonus_count: count +
//                                            Binomial(level + extra, p) extra
//                                            successes (extra trials also run at
//                                            level 0; apply_bonus is skipped
//                                            only when there is no tool context)
//                                 'fortune'  fallback/default bonus
//   fortuneMultiplier           uniform_bonus_count bonusMultiplier (default 1;
//                               emitted when not 1).
//   fortuneExtra, fortuneProbability  binomial_with_bonus_count parameters.
//   fortuneState                match_block state guard on the apply_bonus
//                               modifier (e.g. nether_wart age=3): apply only
//                               when the block state matches.
//   uniform                     {min,max} set_count uniform provider. Values
//                               can be negative; the real count is
//                               max(limit.min, uniform(min,max)) after limit.
//                               Runtime uses this before min/max when present.
//   binomial                    {n,p} set_count binomial provider: count
//                               becomes Binomial(n,p) successes (0..n).
//                               Runtime uses this when present.
//   blockState                  match_block state guard for the rule.
//   randomChance                random_chance condition (0..1).
//   toolTag                     match_tool #tag (bare tag name).
//   excludeSilk                 inverted tool/can_silk_touch condition: skip
//                               when the tool can silk touch (shears still
//                               pass, e.g. non-silk snowball drops).
//   excludeShears               inverted tool/can_shear condition: skip when
//                               the tool can shear (silk still passes).
//   excludeSilkShears           inverted any_of(can_shear, can_silk_touch):
//                               skip when the tool can silk touch or shear.
//                               Also set when excludeSilk and excludeShears are
//                               both true, for older runtime consumers.
//   setCountIf                  ordered conditional set_count modifiers:
//                               [{state, count, min?, max?, uniform?, binomial?}]
//                               A matching entry replaces the count. Without
//                               uniform/binomial it sets count. With uniform or
//                               binomial it uses that provider.
//   addCountIf, addCount        conditional / unconditional additive count
//                               modifiers (glow_lichen, resin_clump, sculk_vein).
//   limit                       {min?, max?} limit_count clamp applied last.
//   copyComponents, copySource, copyState  item NBT copy metadata.
//   locationCheck               {offsetY, block, state?} (or an array) from
//                               location_check: the block at
//                               (x, y+offsetY, z) must be `block` with `state`.
//   entityPredicate             only when entity_properties has a non-empty
//                               predicate (none in 26.3 block tables; empty
//                               predicates are always true for a block break).
//   alt                         alternatives group id (integer). Rules that
//                               share an alt id are in one ordered alternatives
//                               list: evaluate them in array order and take the
//                               FIRST rule whose conditions all pass. Rules
//                               without alt are independent drops (each pool
//                               entry / pool adds its own drops).
//   dynamic                     decorated_pot dynamic entry marker.
//
// Approximations kept from the previous compiler (explosion-only loot
// context): survives_explosion is treated as true and explosion_decay as a
// no-op, because the live server evaluates block drops for player/explosion
// paths with this single rule model. Empty entity_properties predicates are
// treated as true. Nested minecraft:loot_table entries are skipped (none in
// the 1,201 26.3 block tables).
//
// Formula references (vanilla 1.21.1 ApplyBonusLootFunction):
//   ore_drops:                 initialCount * (max(0, nextInt(level + 2) - 1) + 1)
//                              when level > 0, else initialCount.
//   uniform_bonus_count:       initialCount + nextInt(bonusMultiplier * level + 1).
//   binomial_with_bonus_count: initialCount, then (level + extra) Bernoulli(p)
//                              trials each add 1 on success. The trials run at
//                              level 0 too (extra rounds), so the default item
//                              count (1) is included: mature wheat seeds are
//                              1 + Binomial(3 + fortune, 4/7) = 1..4.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jarDir = process.env.VANILLA263_JAR_DIR || path.resolve(ROOT, '../external/vanilla263/jar');
export const LOOT_DIR = path.join(path.resolve(jarDir), 'data/minecraft/loot_table/blocks');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

// No table has more than 17 rules today (snow: 16 after dedup); keep room and
// never silently drop rules like the old slice(0, 16) did.
export const MAX_DROPS_PER_TABLE = 64;

const EMPTY_LOOT = () => ({ drops: [], noDrop: true, dropSelf: false, silkSelf: false });

const LOOT_ENTRY_COND = (c) => {
  if (!c) return null;
  if (typeof c === 'string') return { type: c };
  return c;
};

function condKind(c) {
  const x = LOOT_ENTRY_COND(c);
  if (!x) return null;
  if (x.type === 'minecraft:tool/can_silk_touch') return 'silk';
  if (x.type === 'minecraft:tool/can_shear') return 'shears';
  if (x.type === 'minecraft:survives_explosion') return 'survives';
  if (x.type === 'minecraft:table_bonus') return 'chance';
  if (x.type === 'minecraft:match_tool') return 'tool';
  if (x.type === 'minecraft:inverted') return 'inverted';
  if (x.type === 'minecraft:any_of') {
    const ks = (x.terms || []).map(condKind);
    if (ks.includes('silk') && ks.includes('shears')) return 'silk_or_shears';
    if (ks.length === 1 && ks[0]) return ks[0];
    return 'any';
  }
  if (x.type === 'minecraft:all_of') return 'all';
  if (x.type === 'minecraft:location_check') return 'location';
  if (x.type === 'minecraft:entity_properties') return 'entity';
  return x.type || 'other';
}

function matchBlockStateOf(c) {
  const x = LOOT_ENTRY_COND(c);
  if (!x) return null;
  if (x.type === 'minecraft:match_block') {
    return x.state && typeof x.state === 'object' ? { ...x.state } : null;
  }
  if (x.type === 'minecraft:all_of') {
    let out = null;
    for (const t of x.terms || []) {
      const s = matchBlockStateOf(t);
      if (s) out = { ...(out || {}), ...s };
    }
    return out;
  }
  return null;
}

function locationCheckOf(x) {
  const c = LOOT_ENTRY_COND(x);
  if (!c || c.type !== 'minecraft:location_check') return null;
  const pred = c.predicate || {};
  const blk = pred.block;
  if (!blk || !blk.blocks) return null;
  const rawBlocks = Array.isArray(blk.blocks) ? blk.blocks : [blk.blocks];
  const out = {
    offsetY: Number.isFinite(Number(c.offsetY)) ? Number(c.offsetY) : 0,
    block: bare(rawBlocks[0] || ''),
  };
  if (blk.state && typeof blk.state === 'object') out.state = { ...blk.state };
  return out;
}

function addLocationCheck(ctx, lc) {
  if (!lc) return;
  if (!ctx.locationCheck) ctx.locationCheck = { ...lc };
  else if (Array.isArray(ctx.locationCheck)) ctx.locationCheck.push({ ...lc });
  else ctx.locationCheck = [ctx.locationCheck, { ...lc }];
}

function applyCondition(ctx, c) {
  const x = LOOT_ENTRY_COND(c);
  if (!x) return ctx;
  if (x.type === 'minecraft:all_of') {
    let out = { ...ctx };
    for (const t of x.terms || []) out = applyCondition(out, t);
    return out;
  }
  const out = { ...ctx };
  if (x.type === 'minecraft:match_block') {
    if (x.state && typeof x.state === 'object') {
      out.blockState = { ...(out.blockState || {}), ...x.state };
    }
    return out;
  }
  if (x.type === 'minecraft:random_chance') {
    const p = Number(x.chance);
    if (Number.isFinite(p)) out.randomChance = p;
    return out;
  }
  if (x.type === 'minecraft:location_check') {
    addLocationCheck(out, locationCheckOf(x));
    return out;
  }
  if (x.type === 'minecraft:entity_properties') {
    // Empty predicate {} is always true for a block break (snow,
    // chorus_flower). Keep a non-empty predicate for the runtime instead of
    // silently agreeing with it.
    if (x.predicate && typeof x.predicate === 'object' && Object.keys(x.predicate).length) {
      out.entityPredicate = x.predicate;
    }
    return out;
  }
  const kind = condKind(x);
  if (kind === 'silk') out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'silk';
  else if (kind === 'shears') out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'shears';
  else if (kind === 'silk_or_shears') out.cond = 'silk_or_shears';
  else if (kind === 'inverted') {
    const inner = condKind(x.term);
    if (inner === 'silk_or_shears' || inner === 'silk' || inner === 'shears') {
      out.cond = 'normal';
      if (inner === 'silk' || inner === 'silk_or_shears') out.excludeSilk = true;
      if (inner === 'shears' || inner === 'silk_or_shears') out.excludeShears = true;
    }
  } else if (kind === 'chance') {
    out.chance = x.chances || null;
    out.fortune = x.enchantment ? 'table_bonus' : out.fortune;
  } else if (kind === 'tool') {
    const items = x.predicate && (x.predicate.items || x.predicate.item);
    if (typeof items === 'string') out.toolTag = bare(items.replace(/^#/, ''));
    else if (Array.isArray(items)) out.toolTag = bare(items[0] || '').replace(/^#/, '');
    out.cond = out.cond || 'tool';
  } else if (kind === 'all' || kind === 'any') {
    for (const t of x.terms || []) {
      const k = condKind(t);
      if (k === 'chance') {
        const tx = LOOT_ENTRY_COND(t);
        out.chance = tx.chances || null;
        out.fortune = tx.enchantment ? 'table_bonus' : out.fortune;
      } else if (k === 'tool') {
        const tx = LOOT_ENTRY_COND(t);
        const items = tx.predicate && (tx.predicate.items || tx.predicate.item);
        if (typeof items === 'string') out.toolTag = bare(items.replace(/^#/, ''));
        else if (Array.isArray(items)) out.toolTag = bare(items[0] || '').replace(/^#/, '');
      } else if (k === 'silk') {
        out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'silk';
      } else if (k === 'shears') {
        out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'shears';
      } else if (k === 'location') {
        addLocationCheck(out, locationCheckOf(t));
      } else if (k === 'all' || k === 'any') {
        out = applyCondition(out, t);
      }
    }
  }
  return out;
}

function modsArray(m) {
  if (m === undefined || m === null) return [];
  return Array.isArray(m) ? m : [m];
}

// Count provider: constant number or {type:uniform|binomial|constant}.
function countSpec(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return { kind: 'constant', value: raw };
  if (raw && typeof raw === 'object') {
    const ty = bare(raw.type || '');
    if (ty === 'uniform') {
      const lo = Number(raw.min), hi = Number(raw.max);
      if (Number.isFinite(lo) && Number.isFinite(hi)) {
        return { kind: 'uniform', min: Math.min(lo, hi), max: Math.max(lo, hi) };
      }
    } else if (ty === 'binomial') {
      const n = Number(raw.n), p = Number(raw.p);
      if (Number.isFinite(n)) return { kind: 'binomial', n: Math.max(0, Math.trunc(n)), p: Number.isFinite(p) ? p : 0 };
    } else if (ty === 'constant') {
      const v = Number(raw.value !== undefined ? raw.value : raw.count);
      if (Number.isFinite(v)) return { kind: 'constant', value: v };
    }
  }
  return null;
}

// Non-negative count/min/max view plus the exact provider fields. The old
// shape test requires count/min/max finite and >= 0; negative uniform bounds
// stay exact in `uniform` for the runtime and are clamped here.
function countFields(spec) {
  if (!spec || spec.kind === 'constant') {
    const v = spec && Number.isFinite(spec.value) ? Math.trunc(spec.value) : 1;
    const c = Math.max(0, v);
    return { count: c, min: c, max: c, extra: {} };
  }
  if (spec.kind === 'uniform') {
    const lo = Math.max(0, spec.min), hi = Math.max(0, spec.max);
    return { count: lo, min: lo, max: Math.max(lo, hi), extra: { uniform: { min: spec.min, max: spec.max } } };
  }
  if (spec.kind === 'binomial') {
    return { count: 0, min: 0, max: spec.n, extra: { binomial: { n: spec.n, p: spec.p } } };
  }
  return { count: 1, min: 1, max: 1, extra: {} };
}

function condCountEntry(state, spec) {
  const f = countFields(spec);
  const entry = { state: { ...state }, count: f.count };
  if (f.extra.uniform || f.extra.binomial) {
    entry.min = f.min;
    entry.max = f.max;
    Object.assign(entry, f.extra);
  }
  return entry;
}

function applyBonusInfo(m) {
  const out = { fortune: null, multiplier: undefined, extra: undefined, probability: undefined, state: null };
  if (!(m.enchantment === 'minecraft:fortune' || m.enchantment === 'fortune')) return out;
  const f = bare(m.formula || '');
  const params = m.parameters || {};
  if (f === 'ore_drops') out.fortune = 'ore';
  else if (f === 'uniform_bonus_count') {
    out.fortune = 'bonus';
    const mult = Number(params.bonusMultiplier);
    out.multiplier = Number.isFinite(mult) ? mult : 1;
  } else if (f === 'binomial_with_bonus_count') {
    out.fortune = 'binomial';
    const ex = Number(params.extra), pr = Number(params.probability);
    out.extra = Number.isFinite(ex) ? Math.trunc(ex) : 0;
    out.probability = Number.isFinite(pr) ? pr : 0;
  } else {
    out.fortune = f || 'fortune';
  }
  const st = matchBlockStateOf(m.condition);
  if (st) out.state = st;
  return out;
}

function modifiersOf(entry, inheritedMods = []) {
  const setCountIf = [], addCountIf = [];
  let limit = null, copyComponents = null, copySource = null, copyState = null;
  let baseSpec = { kind: 'constant', value: 1 };
  let addCount = 0;
  let fortune = null, fortuneMultiplier, fortuneExtra, fortuneProbability, fortuneState = null;
  const own = entry.modifier !== undefined ? entry.modifier : entry.functions;
  // Vanilla applies the entry's functions first, then the pool functions.
  const mods = [...modsArray(own), ...inheritedMods];
  for (const m of mods) {
    if (!m || !m.type) continue;
    if (m.type === 'minecraft:set_count') {
      const st = matchBlockStateOf(m.condition);
      const spec = countSpec(m.count);
      if (!spec) continue;
      if (m.add) {
        if (spec.kind === 'constant') {
          if (st) addCountIf.push({ state: st, count: spec.value });
          else addCount += spec.value;
        } else if (st) {
          addCountIf.push(condCountEntry(st, spec));
        } else if (spec.kind === 'uniform') {
          // No unconditional uniform add_count in 26.3 tables; keep exact in
          // a reserved field by folding the minimum into addCount is lossy,
          // so emit a state-less addCountIf is invalid. Skip with comment.
          addCount += spec.min;
        }
        continue;
      }
      if (st) setCountIf.push(condCountEntry(st, spec));
      else baseSpec = spec;
    } else if (m.type === 'minecraft:apply_bonus') {
      const info = applyBonusInfo(m);
      if (info.fortune) {
        fortune = info.fortune;
        if (info.multiplier !== undefined) fortuneMultiplier = info.multiplier;
        if (info.extra !== undefined) fortuneExtra = info.extra;
        if (info.probability !== undefined) fortuneProbability = info.probability;
        if (info.state) fortuneState = info.state;
      }
    } else if (m.type === 'minecraft:limit_count') {
      const l = m.limit || {};
      const o = {};
      if (l.min !== undefined && Number.isFinite(Number(l.min))) o.min = Number(l.min);
      if (l.max !== undefined && Number.isFinite(Number(l.max))) o.max = Number(l.max);
      if (Object.keys(o).length) limit = o;
    } else if (m.type === 'minecraft:copy_components') {
      if (Array.isArray(m.include)) copyComponents = m.include.map((s) => bare(s));
      copySource = bare(m.source || 'block_entity');
    } else if (m.type === 'minecraft:copy_state') {
      copyState = { block: bare(m.block), properties: (m.properties || []).map((s) => bare(s)) };
    }
    // explosion_decay is an explosion-only distribution modifier and has no
    // effect on normal block breaks; ignored like survives_explosion.
  }
  const base = countFields(baseSpec);
  return {
    min: base.min, max: base.max, count: base.count,
    uniform: base.extra.uniform, binomial: base.extra.binomial,
    fortune, fortuneMultiplier, fortuneExtra, fortuneProbability, fortuneState,
    setCountIf, addCountIf, addCount, limit, copyComponents, copySource, copyState,
  };
}

/**
 * Compile one real 26.3 block loot table into compact drop rules.
 * @param {string} blockName bare 26.3 block name (also used for dropSelf)
 * @param {object|null|undefined} tableOverride table JSON; undefined reads the
 *   jar table under LOOT_DIR, null means "no loot table" -> empty drops.
 * @returns {{drops: object[], noDrop: boolean, dropSelf: boolean, silkSelf: boolean}}
 */
export function compactDrops(blockName, tableOverride) {
  const name = bare(blockName);
  if (tableOverride === null) return EMPTY_LOOT();
  let table = tableOverride;
  if (!table) {
    const file = path.join(LOOT_DIR, name + '.json');
    if (!fs.existsSync(file)) return EMPTY_LOOT();
    try { table = readJson(file); } catch { return EMPTY_LOOT(); }
  }
  if (!table || typeof table !== 'object') return EMPTY_LOOT();
  const rules = [];
  let nextAlt = 0;

  // ctx has all conditions applied for this entry. altId is the alternatives
  // group this rule belongs to (flattened depth-first, array order = priority).
  const walk = (entry, ctx, inheritedMods = [], altId = null) => {
    if (!entry || typeof entry !== 'object') return;
    if (entry.type === 'minecraft:alternatives' || entry.type === 'alternatives') {
      const gid = altId === null ? ++nextAlt : altId;
      for (const ch of entry.children || []) {
        let c2 = ctx;
        if (ch.condition !== undefined) c2 = applyCondition(c2, ch.condition);
        walk({ ...ch, condition: undefined }, c2, inheritedMods, gid);
      }
      return;
    }
    if (entry.type === 'minecraft:item' || entry.type === 'item') {
      const itemName = bare(entry.name || entry.item || '');
      if (!itemName) return;
      const mods = modifiersOf(entry, inheritedMods);
      const r = { item: itemName, count: mods.count, min: mods.min, max: mods.max };
      if (altId !== null) r.alt = altId;
      if (mods.uniform) r.uniform = { ...mods.uniform };
      if (mods.binomial) r.binomial = { ...mods.binomial };
      if (ctx.cond) r.condition = ctx.cond;
      if (ctx.cond === 'silk') r.silk = true;
      if (ctx.cond === 'shears') r.shears = true;
      if (ctx.cond === 'silk_or_shears') { r.silk = true; r.shears = true; }
      if (ctx.chance) { r.chance = ctx.chance.slice(); r.fortune = ctx.fortune || 'table_bonus'; }
      if (ctx.randomChance !== undefined) r.randomChance = ctx.randomChance;
      if (ctx.blockState && Object.keys(ctx.blockState).length) r.blockState = { ...ctx.blockState };
      if (mods.fortune) r.fortune = mods.fortune;
      if (mods.fortuneMultiplier !== undefined && mods.fortuneMultiplier !== 1) r.fortuneMultiplier = mods.fortuneMultiplier;
      if (mods.fortuneExtra !== undefined) r.fortuneExtra = mods.fortuneExtra;
      if (mods.fortuneProbability !== undefined) r.fortuneProbability = mods.fortuneProbability;
      if (mods.fortuneState) r.fortuneState = { ...mods.fortuneState };
      if (ctx.toolTag) r.toolTag = ctx.toolTag;
      if (ctx.excludeSilk) r.excludeSilk = true;
      if (ctx.excludeShears) r.excludeShears = true;
      if (ctx.excludeSilk && ctx.excludeShears) r.excludeSilkShears = true;
      if (ctx.locationCheck) r.locationCheck = Array.isArray(ctx.locationCheck) ? ctx.locationCheck.map((c) => ({ ...c })) : { ...ctx.locationCheck };
      if (ctx.entityPredicate) r.entityPredicate = ctx.entityPredicate;
      if (mods.setCountIf.length) r.setCountIf = mods.setCountIf;
      if (mods.addCountIf.length) r.addCountIf = mods.addCountIf;
      if (mods.addCount) r.addCount = mods.addCount;
      if (mods.limit) r.limit = mods.limit;
      if (mods.copyComponents && mods.copyComponents.length) {
        r.copyComponents = mods.copyComponents;
        if (mods.copySource) r.copySource = mods.copySource;
      }
      if (mods.copyState) r.copyState = mods.copyState;
      rules.push(r);
      return;
    }
    if (entry.type === 'minecraft:dynamic' || entry.type === 'dynamic') {
      const d = { item: 'dynamic', count: 1, min: 1, max: 1, condition: ctx.cond || 'normal', dynamic: bare(entry.name || '') };
      if (altId !== null) d.alt = altId;
      if (ctx.blockState && Object.keys(ctx.blockState).length) d.blockState = { ...ctx.blockState };
      if (ctx.randomChance !== undefined) d.randomChance = ctx.randomChance;
      if (ctx.excludeSilk) d.excludeSilk = true;
      if (ctx.excludeShears) d.excludeShears = true;
      if (ctx.excludeSilk && ctx.excludeShears) d.excludeSilkShears = true;
      if (ctx.toolTag) d.toolTag = ctx.toolTag;
      if (ctx.locationCheck) d.locationCheck = Array.isArray(ctx.locationCheck) ? ctx.locationCheck.map((c) => ({ ...c })) : { ...ctx.locationCheck };
      if (ctx.entityPredicate) d.entityPredicate = ctx.entityPredicate;
      rules.push(d);
      return;
    }
    // No nested minecraft:loot_table entries exist in the 26.3 block tables.
    if (entry.type === 'minecraft:loot_table' || entry.type === 'loot_table') return;
    // Nested container entry (non-alternatives): keep its priority group.
    if (entry.children) {
      for (const ch of entry.children) {
        let c2 = ctx;
        if (ch.condition !== undefined) c2 = applyCondition(c2, ch.condition);
        walk({ ...ch, condition: undefined }, c2, inheritedMods, altId);
      }
    }
  };

  for (const pool of table.pools || []) {
    let base = {};
    if (pool.condition !== undefined) base = applyCondition(base, pool.condition);
    const poolMods = modsArray(pool.modifier !== undefined ? pool.modifier : pool.functions);
    for (const entry of pool.entries || []) {
      let ctx = base;
      if (entry.condition !== undefined) ctx = applyCondition(ctx, entry.condition);
      walk({ ...entry, condition: undefined }, ctx, poolMods, null);
    }
  }

  // Deduplicate identical rules, keep compact. Array order is priority order
  // inside each alternatives group, so keep first occurrence.
  const uniq = [];
  const seen = new Set();
  for (const r of rules) {
    const k = JSON.stringify(r);
    if (!seen.has(k)) { seen.add(k); uniq.push(r); }
  }
  // Normal drop = no silk/shears condition or explicitly excludeSilkShears
  const normal = uniq.filter((r) => !r.silk && !r.shears);
  const dropSelf = normal.some((r) => r.item === name);
  const silkSelf = uniq.some((r) => (r.silk || r.condition === 'silk_or_shears') && r.item === name);
  const noDrop = normal.length === 0;
  return { drops: uniq.slice(0, MAX_DROPS_PER_TABLE), noDrop, dropSelf, silkSelf };
}
