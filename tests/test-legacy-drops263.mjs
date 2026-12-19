// Parity test: every one of the 341 legacy block rows must drop what the real
// 26.3 block loot table drops for the mapped 26.3 state.
//
// For each legacy row (blocks.json row with name263 === undefined) and each
// meta 0..15 this test:
//   1. maps the legacy cell to its real 26.3 block state with blockStateFor();
//   2. evaluates the raw 26.3 block loot table from app/data/loot263.json with
//      an independent reference evaluator (below - it never calls the server's
//      dropsFor263Row or reads the compiled row.drops / row.drops263 rules);
//   3. calls LocalServer.prototype.dropForBlock on a legacy world stub
//      (getBlock returns (id << 4) | meta, no native chunk) and compares the
//      dropped item names and counts. Item ids are resolved to canonical 26.3
//      names with itemName263(), so legacy and canonical item ids compare by
//      name.
//
// Tool matrix per row/meta: none (no tool item / empty hand), shears, Silk
// Touch, Fortune I, Fortune III, a representative correct tool and a wrong
// tool. In real block loot the tool parameter is always present (vanilla
// passes ItemStack.EMPTY for an empty hand, explosion and command paths), so
// level-0 ApplyBonus formulas still run when there is no tool item; this test
// passes tool=null for "no tool item" and treats it as level 0 for bonuses
// while tool predicates (silk/shears/tags) remain false.
//
// Formulas follow the vanilla Java loot code (1.21.1 deobfuscated source,
// same semantics the 26.3 tables use):
//   * LootPool.addGeneratedLoot: pool condition gate; rolls = 1; each roll
//     picks one weighted entry after entry conditions (block tables use one
//     entry per pool, usually a minecraft:alternatives wrapper).
//   * AlternativesEntry: the first child whose conditions pass is expanded
//     (later children are ignored, even when the chosen child yields nothing).
//   * Item entries start at count 1; modifier functions run in order, and a
//     conditional function is skipped when its own condition fails.
//   * SetItemCountFunction: count = (add ? old : 0) + countRange.nextInt().
//     Uniform: min >= max ? min : min + nextInt(max - min + 1).
//     Binomial: n trials, each adding 1 when nextFloat() < p.
//   * ApplyBonusCount (block loot always has a TOOL parameter, EMPTY at
//     worst, so the function runs at fortune level 0..n; only non-block
//     contexts can lack TOOL and skip it):
//       ore_drops: level > 0 ? count * (max(0, nextInt(level + 2) - 1) + 1)
//                            : count
//       uniform_bonus_count: count + nextInt(bonusMultiplier * level + 1)
//       binomial_with_bonus_count: count += successes of
//                            (level + extra) trials with nextFloat() < p (at
//                            level 0 too: mature wheat is 1 wheat + 1..4
//                            seeds by hand, 1..7 at Fortune III)
//   * LimitCountLootFunction clamps to limit.min / limit.max.
//   * TableBonus: level = tool ? enchant level : 0 (still rolled without a
//     tool); p = chances[min(level, chances.length - 1)]; nextFloat() < p.
//   * random_chance: nextFloat() < chance.
//   * survives_explosion / explosion_decay are no-ops for a normal block dig
//     (no explosion radius in the loot context).
//   * entity_properties with an empty predicate is true (the only shape used
//     by the legacy-mapped tables; player mining has a THIS_ENTITY).
//   * location_check evaluates predicate.block at origin + offset. 26.3
//     tall_grass / large_fern have two pools: half=lower needs the block above
//     to be half=upper; half=upper needs the block below to be half=lower, so
//     either half of a paired double plant drops and an unpaired half does not.
//   * copy_components / copy_state / dynamic do not change item identity or
//     count, so they are ignored here (NBT is covered by test-loot-copy263).
//
// Shared wall/floor loot tables: the 26.3 jar only ships the standing table
// for blocks that share one (the wiki: "some blocks share loot tables (namely
// wall and floor variants of blocks)"). Wall signs, wall banners, wall heads
// and coral wall fans resolve to their standing table (oak_wall_sign ->
// oak_sign, tube_coral_wall_fan -> tube_coral_fan, ...).
//
// Project special case: dropForBlock runs the existing 1-in-5 ancient_debris
// "bloom" explosion before the loot table when a non-silk tool breaks id 329.
// That behaviour is covered by tests/test-hunger-xp-furnace.mjs; this test
// picks random probes above that roll for id 329 with a non-silk tool so the
// loot-table parity itself is checked.
//
// Run: node tests/test-legacy-drops263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const loot = load('app/data/loot263.json');
const tables = loot.tables || {};
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

const bare = (n) => String(n || '').replace(/^minecraft:/, '');

let passed = 0;
let failed = 0;
const failures = [];
const FAIL_LIMIT = Number(process.env.LEGACY_DROPS_FAIL_LIMIT) || 40;
const fail = (msg) => {
  failed++;
  if (failures.length < FAIL_LIMIT) failures.push(msg);
};

// ---------------------------------------------------------------------------
// Raw 26.3 loot table reference evaluator
// ---------------------------------------------------------------------------

// Real 26.3 blocks whose loot table is shared with the standing/floor variant.
function tableNameForBlock(name) {
  const n = bare(name);
  if (tables[n]) return n;
  let m;
  if ((m = /^(.+)_wall_(sign|hanging_sign|banner)$/.exec(n))) {
    const alt = m[1] + '_' + m[2];
    if (tables[alt]) return alt;
  }
  if ((m = /^(.+)_wall_(head|skull)$/.exec(n))) {
    const alt = m[1] + '_' + m[2];
    if (tables[alt]) return alt;
  }
  if ((m = /^(.+)_coral_wall_fan$/.exec(n))) {
    const alt = m[1] + '_coral_fan';
    if (tables[alt]) return alt;
  }
  return null;
}

// Item tags used by match_tool predicates. The repo has no item-tag table for
// the one tag in the block tables (cluster_max_harvestables), so resolve it
// from the official tag meaning (all pickaxes); load checked-in item tags too.
const ITEM_TAGS = new Map();
const BLOCK_TAGS = new Map();
function itemTag(name) {
  const t = bare(name);
  if (ITEM_TAGS.has(t)) return ITEM_TAGS.get(t);
  let set = null;
  try {
    const file = root + 'tests/fixtures/263-data/data/minecraft/tags/item/' + t + '.json';
    if (fs.existsSync(file)) {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      set = new Set();
      for (const v of j.values || []) {
        const id = typeof v === 'string' ? v : (v && v.id);
        if (id && !String(id).startsWith('#')) set.add(bare(id));
      }
    }
  } catch { /* fall through */ }
  if (!set && t === 'cluster_max_harvestables') {
    set = new Set(items18.filter((it) => it && /_pickaxe$/.test(it.name || '')).map((it) => bare(it.name)));
  }
  if (!set) throw new Error('unknown item tag ' + t);
  ITEM_TAGS.set(t, set);
  return set;
}

const REF_RNG = {
  nextFloat() { return Math.floor(Math.random() * 16777216) / 16777216; },
  nextInt(n) {
    if (!(n > 0)) throw new Error('nextInt bound must be positive, got ' + n);
    return Math.floor(Math.random() * n);
  },
};

function enchIdOf(name) {
  const n = bare(name);
  if (n === 'fortune') return 35;
  if (n === 'silk_touch') return 33;
  throw new Error('unsupported loot enchantment ' + n);
}
function enchLevel(tool, id) {
  return tool && tool.ench ? (tool.ench[id] | 0) : 0;
}
function isShearsTool(tool) {
  return !!tool && (tool.kind === 'shears' || tool.name === 'shears' || tool.id === 359);
}
function propMatches(required, props) {
  if (!required || typeof required !== 'object') return true;
  for (const [k, v] of Object.entries(required)) {
    if (!props || !Object.prototype.hasOwnProperty.call(props, k)) return false;
    if (String(props[k]) !== String(v)) return false;
  }
  return true;
}
function blockNameMatches(blocks, name) {
  const list = Array.isArray(blocks) ? blocks : [blocks];
  for (const b of list) {
    if (b === undefined || b === null) continue;
    const s = String(b);
    if (s.startsWith('#')) {
      // Block tags in match_block / location_check (none in the legacy-mapped
      // 26.3 block tables): load the checked-in block tag files when present.
      if (!BLOCK_TAGS.has(s)) {
        const tag = s.slice(1).replace(/^minecraft:/, '');
        const file = root + 'app/assets/minecraft/tags/block/' + tag + '.json';
        if (!fs.existsSync(file)) throw new Error('block tag not found: ' + s);
        const j = JSON.parse(fs.readFileSync(file, 'utf8'));
        BLOCK_TAGS.set(s, new Set((j.values || []).map((v) => bare(typeof v === 'string' ? v : (v && v.id)))));
      }
      if (BLOCK_TAGS.get(s).has(name)) return true;
    }
    if (bare(s) === name) return true;
  }
  return false;
}
function matchToolPredicate(predicate, tool) {
  if (!predicate) return true;
  if (!tool) return false;
  const items = predicate.items !== undefined ? predicate.items : predicate.item;
  if (items === undefined) throw new Error('match_tool predicate without items: ' + JSON.stringify(predicate));
  const list = Array.isArray(items) ? items : [items];
  for (const raw of list) {
    const s = String(raw);
    if (s.startsWith('#')) {
      if (itemTag(s).has(bare(tool.name))) return true;
    } else if (bare(s) === bare(tool.name)) {
      return true;
    }
  }
  return false;
}

function conditionListPass(cond, ctx) {
  if (cond === undefined || cond === null) return true;
  if (Array.isArray(cond)) return cond.every((c) => conditionPass(c, ctx));
  return conditionPass(cond, ctx);
}

function conditionPass(cond, ctx) {
  if (typeof cond === 'string') cond = { type: cond };
  if (!cond || typeof cond !== 'object') throw new Error('bad loot condition ' + JSON.stringify(cond));
  const type = bare(cond.type);
  switch (type) {
    case 'survives_explosion':
      // Normal dig has no explosion radius: the condition passes.
      return true;
    case 'tool/can_silk_touch':
      return !!ctx.tool && enchLevel(ctx.tool, 33) > 0;
    case 'tool/can_shear':
      return isShearsTool(ctx.tool);
    case 'match_tool':
      return matchToolPredicate(cond.predicate, ctx.tool);
    case 'table_bonus': {
      const id = enchIdOf(cond.enchantment);
      const level = ctx.tool ? enchLevel(ctx.tool, id) : 0;
      const chances = cond.chances || [];
      if (!chances.length) throw new Error('table_bonus without chances');
      const p = Number(chances[Math.min(level, chances.length - 1)]);
      return REF_RNG.nextFloat() < p;
    }
    case 'random_chance':
      return REF_RNG.nextFloat() < Number(cond.chance);
    case 'match_block':
      return blockNameMatches(cond.blocks, ctx.name) && propMatches(cond.state, ctx.props);
    case 'location_check': {
      const pred = cond.predicate || {};
      if (Object.keys(pred).length === 0) return true;
      if (Object.keys(pred).some((k) => k !== 'block')) {
        throw new Error('unsupported location_check predicate ' + JSON.stringify(pred));
      }
      const b = pred.block || {};
      const st = ctx.neighbor({ x: cond.offsetX | 0, y: cond.offsetY | 0, z: cond.offsetZ | 0 });
      if (!st) return false;
      if (b.blocks !== undefined && !blockNameMatches(b.blocks, st.name)) return false;
      if (b.state !== undefined && !propMatches(b.state, st.props)) return false;
      return true;
    }
    case 'inverted':
      return !conditionPass(cond.term, ctx);
    case 'any_of':
      return (cond.terms || []).some((t) => conditionPass(t, ctx));
    case 'all_of':
      return (cond.terms || []).every((t) => conditionPass(t, ctx));
    case 'entity_properties':
      if (cond.predicate && Object.keys(cond.predicate).length === 0) return true;
      throw new Error('unsupported entity_properties predicate ' + JSON.stringify(cond.predicate));
    default:
      throw new Error('unsupported loot condition ' + type);
  }
}

function entryConditionsPass(entry, ctx) {
  return conditionListPass(entry.condition, ctx) && conditionListPass(entry.conditions, ctx);
}

function evalFloat(np) {
  if (typeof np === 'number') return np;
  if (np && typeof np === 'object') {
    const t = bare(np.type);
    if (t === 'constant') return Number(np.value);
    if (t === 'uniform') {
      const min = evalFloat(np.min), max = evalFloat(np.max);
      return min >= max ? min : min + REF_RNG.nextFloat() * (max - min);
    }
    if (t === 'binomial') return evalNumber(np, null);
  }
  throw new Error('unsupported number provider ' + JSON.stringify(np));
}

function evalNumber(np, ctx) {
  if (typeof np === 'number') return Math.trunc(np);
  if (!np || typeof np !== 'object') throw new Error('bad number provider ' + JSON.stringify(np));
  const t = bare(np.type);
  if (t === 'constant') return Math.trunc(Number(np.value));
  if (t === 'uniform') {
    const min = evalNumber(np.min, ctx), max = evalNumber(np.max, ctx);
    return min >= max ? min : min + REF_RNG.nextInt(max - min + 1);
  }
  if (t === 'binomial') {
    const n = evalNumber(np.n, ctx);
    const p = evalFloat(np.p);
    let c = 0;
    for (let i = 0; i < n; i++) if (REF_RNG.nextFloat() < p) c++;
    return c;
  }
  if (t === 'int') return evalNumber(np.value, ctx);
  throw new Error('unsupported number provider ' + t);
}

function applyModifiers(stack, mods, ctx) {
  if (mods === undefined || mods === null) return;
  const list = Array.isArray(mods) ? mods : [mods];
  for (const m of list) applyModifier(stack, m, ctx);
}

function applyModifier(stack, mod, ctx) {
  const m = typeof mod === 'string' ? { type: mod } : mod;
  if (!m || typeof m !== 'object') throw new Error('bad loot modifier ' + JSON.stringify(mod));
  if (!entryConditionsPass(m, ctx)) return;
  const type = bare(m.type);
  switch (type) {
    case 'set_count': {
      const value = evalNumber(m.count, ctx);
      const base = m.add ? stack.count : 0;
      stack.count = base + value;
      break;
    }
    case 'apply_bonus': {
      // Block loot always carries TOOL (ItemStack.EMPTY when the hand is empty
      // or the drop comes from an explosion/command), so the formula runs at
      // level 0 too. Only a missing non-block TOOL context would skip it.
      const level = ctx.tool ? enchLevel(ctx.tool, enchIdOf(m.enchantment)) : 0;
      const formula = bare(m.formula);
      const p = m.parameters || {};
      if (formula === 'ore_drops') {
        if (level > 0) {
          let i = REF_RNG.nextInt(level + 2) - 1;
          if (i < 0) i = 0;
          stack.count *= (i + 1);
        }
      } else if (formula === 'uniform_bonus_count') {
        const mult = p.bonusMultiplier !== undefined ? Math.trunc(Number(p.bonusMultiplier)) : 1;
        stack.count += REF_RNG.nextInt(mult * level + 1);
      } else if (formula === 'binomial_with_bonus_count') {
        const extra = Math.trunc(Number(p.extra) || 0);
        const probability = Number(p.probability);
        for (let i = 0; i < level + extra; i++) {
          if (REF_RNG.nextFloat() < probability) stack.count++;
        }
      } else {
        throw new Error('unsupported apply_bonus formula ' + formula);
      }
      break;
    }
    case 'limit_count': {
      const lim = m.limit;
      if (typeof lim === 'number') {
        stack.count = Math.min(stack.count, lim);
      } else if (lim && typeof lim === 'object') {
        if (lim.min !== undefined) stack.count = Math.max(stack.count, evalNumber(lim.min, ctx));
        if (lim.max !== undefined) stack.count = Math.min(stack.count, evalNumber(lim.max, ctx));
      } else {
        throw new Error('bad limit_count ' + JSON.stringify(m));
      }
      break;
    }
    case 'explosion_decay':
      // Only applies when an explosion radius is in the loot context.
      break;
    case 'copy_components':
    case 'copy_state':
      // Identity-only test: components/state NBT do not change item or count.
      break;
    default:
      throw new Error('unsupported loot modifier ' + type);
  }
}

// Expand one entry whose own conditions have already passed (LootPoolEntry.
// expand). Alternatives stop at their first passing child.
function expandEntry(entry, ctx) {
  const type = bare(entry.type);
  if (type === 'alternatives') {
    for (const child of entry.children || []) {
      if (entryConditionsPass(child, ctx)) return expandEntry(child, ctx);
    }
    return [];
  }
  if (type === 'item') {
    const stack = { item: bare(entry.name), count: 1 };
    applyModifiers(stack, entry.modifier !== undefined ? entry.modifier : entry.functions, ctx);
    return stack.count > 0 ? [stack] : [];
  }
  if (type === 'dynamic') return [];
  throw new Error('unsupported loot entry ' + type);
}

function evalLootTable(table, ctx) {
  const out = [];
  for (const pool of table.pools || []) {
    if (!conditionListPass(pool.condition, ctx)) continue;
    if (!conditionListPass(pool.conditions, ctx)) continue;
    const rolls = pool.rolls === undefined ? 1 : evalNumber(pool.rolls, ctx);
    for (let r = 0; r < rolls; r++) {
      const choices = [];
      let total = 0;
      for (const e of pool.entries || []) {
        if (!entryConditionsPass(e, ctx)) continue;
        const w = Number.isFinite(e.weight) ? e.weight : 1;
        if (w > 0) { choices.push({ e, w }); total += w; }
      }
      if (!choices.length) continue;
      let chosen = choices[0].e;
      if (choices.length > 1) {
        let j = REF_RNG.nextInt(total);
        for (const c of choices) {
          j -= c.w;
          if (j < 0) { chosen = c.e; break; }
        }
      }
      const stacks = expandEntry(chosen, ctx);
      for (const st of stacks) {
        applyModifiers(st, pool.modifier !== undefined ? pool.modifier : pool.functions, ctx);
        if (st.count > 0) out.push(st);
      }
    }
  }
  // Table-level modifier (26.3 renamed functions -> modifier): only
  // explosion_decay appears in block tables, a no-op for a normal dig.
  for (const st of out) applyModifiers(st, table.modifier !== undefined ? table.modifier : table.functions, ctx);
  return out.filter((st) => st.count > 0);
}

// ---- reference outcome cache -------------------------------------------------
const refCache = new Map();

function neighbourKey(neighbour) {
  if (!neighbour) return '';
  const enc = (s) => s ? s.name + '|' + JSON.stringify(s.props || {}) : '';
  return enc(neighbour.up) + '/' + enc(neighbour.down);
}

function referenceOutcome(name, props, tool, neighbour, randValue) {
  const toolKey = tool ? [tool.id, bare(tool.name), tool.ench ? JSON.stringify(tool.ench) : ''] : 'none';
  const key = JSON.stringify([name, props || {}, toolKey, neighbourKey(neighbour), randValue]);
  if (refCache.has(key)) return refCache.get(key);
  const tname = tableNameForBlock(name);
  const table = tname ? tables[tname] : null;
  let norm = [];
  if (table) {
    const ctx = {
      name,
      props: props || {},
      tool,
      tableName: tname,
      neighbor: (off) => {
        if (off.x !== 0 || off.z !== 0) return null;
        if (off.y === 0) return { name, props: props || {} };
        if (off.y === 1) return (neighbour && neighbour.up) || null;
        if (off.y === -1) return (neighbour && neighbour.down) || null;
        return null;
      },
    };
    const orig = Math.random;
    Math.random = () => randValue;
    let stacks;
    try {
      stacks = evalLootTable(table, ctx);
    } finally {
      Math.random = orig;
    }
    norm = stacks.map((s) => s.item + '*' + s.count).sort();
  }
  refCache.set(key, norm);
  return norm;
}

// Random probes: always both extremes (all rolls minimum / maximum), plus
// midpoints between the chance values of the table when the outcome depends on
// the roll. Constant Math.random makes the result independent of how many
// random values the server consumes, so the two evaluators compare exactly.
function chanceValuesOf(table) {
  const probs = new Set();
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const v of x) walk(v); return; }
    if (x.type === 'minecraft:random_chance') probs.add(Number(x.chance));
    else if (x.type === 'minecraft:table_bonus') for (const c of x.chances || []) probs.add(Number(c));
    else if (x.type === 'minecraft:binomial') probs.add(Number(x.p));
    else if (x.type === 'minecraft:apply_bonus' && x.parameters && x.parameters.probability !== undefined) {
      probs.add(Number(x.parameters.probability));
    }
    for (const v of Object.values(x)) walk(v);
  };
  walk(table);
  return [...probs].filter((p) => Number.isFinite(p) && p > 0 && p < 1).sort((a, b) => a - b);
}

function probeValuesForTable(table) {
  const ps = chanceValuesOf(table);
  const bounds = [0, ...ps, 1];
  const out = [0];
  for (let i = 0; i + 1 < bounds.length; i++) {
    const mid = (bounds[i] + bounds[i + 1]) / 2;
    if (mid > 0 && mid < 1) out.push(Number(mid.toPrecision(6)));
  }
  out.push(0.999999);
  return [...new Set(out)];
}

// The project's dropForBlock has a 1-in-5 ancient_debris bloom explosion that
// runs before the loot table for non-silk tools (see test-hunger-xp-furnace).
// Keep table probes above that roll so the table itself is checked here.
function avoidAncientDebrisBloom(row, tname, tool, randValue) {
  if (row.id !== 329 || tname !== 'ancient_debris' || !tool || enchLevel(tool, 33) > 0) return randValue;
  let v = randValue;
  while (Math.floor(v * 5) === 0) v = Math.min(0.999999, v + 0.2);
  return v;
}

// ---------------------------------------------------------------------------
// Server harness (same pattern as tests/test-loot-match-block263.mjs)
// ---------------------------------------------------------------------------
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.blocks = blocks18;
  s.itemsData = items18;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null) };
  s.rules = { doTileDrops: true };
  s.dims = 0; s.dim = 0;
  s.nextEid = 1000;
  s.drops = new Map();
  s.spawnDrop = (x, y, z, item) => {
    const id = s.nextEid++;
    s.drops.set(id, { x, y, z, item: { ...item } });
    return id;
  };
  s.spawnXp = () => {};
  s.markDirty = () => {};
  s.isOpaqueCube = () => true;
  s.supportFaceOk = () => true;
  s.enchLvlOf = (tool, id) => (tool && tool.ench && tool.ench[id]) ? tool.ench[id] : 0;
  s.mod = { loot: new Map() };
  s.banners = new Map();
  s.shulkers = new Map();
  s.skulls = new Map();
  s.beehives = new Map();
  s.chestLoot = new Map();
  s.beacons = new Map();
  s.pots = new Map();
  s.jukes = new Map();
  s.decoratedPots = new Map();
  s.skullProfiles = new Map();
  s.noteBlockSounds = new Map();
  s.customNames = new Map();
  s.blockEntityExtra = new Map();
  s.explode = () => { s._explosions = (s._explosions || 0) + 1; };
  s._explosions = 0;
  return s;
}
const server = makeServer();

let curCell = 0, upCell = 0, downCell = 0;
server.getBlock = (x, y, z) => {
  if (x !== 0 || z !== 0) return 0;
  if (y === 64) return curCell;
  if (y === 65) return upCell;
  if (y === 63) return downCell;
  return 0;
};

function nameOfDrop(it) {
  return bare(itemName263(it.id, it.damage || 0));
}

function serverOutcome(row, meta, tool, randValue, neighbour) {
  curCell = ((row.id << 4) | (meta & 15)) & 0xffff;
  upCell = 0; downCell = 0;
  if (neighbour && neighbour.up) upCell = ((row.id << 4) | ((meta | 8) & 15)) & 0xffff;
  if (neighbour && neighbour.down) downCell = ((row.id << 4) | (meta & 7)) & 0xffff;
  server.drops.clear();
  server.nextEid = 1000;
  const orig = Math.random;
  Math.random = () => randValue;
  try {
    server.dropForBlock(row.id, meta & 15, 0, 64, 0, tool);
  } finally {
    Math.random = orig;
  }
  return [...server.drops.values()]
    .map((d) => ({ name: nameOfDrop(d.item), count: d.item.count | 0 }))
    .filter((d) => d.count > 0)
    .map((d) => d.name + '*' + d.count)
    .sort();
}

// ---------------------------------------------------------------------------
// Matrix setup
// ---------------------------------------------------------------------------
const legacyRows = blocks18.filter((r) => r.name263 === undefined);
const legacyById = new Map(legacyRows.map((r) => [r.id, r]));
const legacyByName = new Map(legacyRows.map((r) => [r.name, r]));
if (legacyRows.length !== 341) fail(`legacy row count: got ${legacyRows.length}, want 341`);

const itemByName = new Map();
const itemById = new Map();
for (const it of items18) {
  if (!it) continue;
  if (it.name && !itemByName.has(it.name)) itemByName.set(it.name, it);
  itemById.set(it.id | 0, it);
}

function asTool(it, ench) {
  if (!it) return null;
  return { id: it.id | 0, name: bare(it.name), count: 1, damage: 0, ench: ench || null };
}
const TOOL_TIERS = ['wooden', 'golden', 'copper', 'stone', 'iron', 'diamond', 'netherite'];

function correctToolFor(row) {
  const kind = ['pickaxe', 'axe', 'shovel', 'hoe'].includes(row.tool)
    ? row.tool : (row.tool === 'shears' ? 'shears' : 'pickaxe');
  if (kind === 'shears') return asTool(itemByName.get('shears'), null);
  if (row.harvestTools) {
    const ids = Object.keys(row.harvestTools).map(Number).sort((a, b) => a - b);
    for (const id of ids) {
      const it = itemById.get(id);
      if (it && (it.name === 'wooden_' + kind || it.name === 'copper_' + kind)) return asTool(it, null);
    }
    for (const id of ids) {
      const it = itemById.get(id);
      if (it && String(it.name || '').endsWith('_' + kind)) return asTool(it, null);
    }
  }
  for (const tier of TOOL_TIERS) {
    const it = itemByName.get(tier + '_' + kind);
    if (it) return asTool(it, null);
  }
  return asTool(itemByName.get('wooden_pickaxe'), null);
}

function wrongToolFor(row) {
  const kind = row.tool === 'pickaxe' ? 'axe' : 'pickaxe';
  for (const tier of TOOL_TIERS) {
    const it = itemByName.get(tier + '_' + kind);
    if (it) return asTool(it, null);
  }
  return asTool(itemByName.get('wooden_axe'), null);
}

const SHEARS_TOOL = asTool(itemByName.get('shears'), null);
const SILK_TOOL = asTool(itemByName.get('diamond_pickaxe'), { 33: 1 });
const FORTUNE1_TOOL = asTool(itemByName.get('diamond_pickaxe'), { 35: 1 });
const FORTUNE3_TOOL = asTool(itemByName.get('diamond_pickaxe'), { 35: 3 });

const missingTools = [];
for (const [n, t] of [['shears', SHEARS_TOOL], ['diamond_pickaxe', SILK_TOOL && FORTUNE1_TOOL]]) {
  if (!t) missingTools.push(n);
}
if (missingTools.length) fail('missing tool item rows: ' + missingTools.join(','));

function isDoublePlantRow(row) {
  return row.id === 175 || row.name === 'double_plant';
}

function neighbourFor(row, meta) {
  if (!isDoublePlantRow(row)) return null;
  const upMeta = (meta & 8) === 0 ? (meta | 8) : -1;
  const downMeta = (meta & 8) !== 0 ? (meta & 7) : -1;
  const stateOf = (m) => {
    if (m < 0) return null;
    const st = blockStateFor(row.id, m);
    return st ? { name: bare(st.name), props: st.properties || {} } : null;
  };
  const up = stateOf(upMeta), down = stateOf(downMeta);
  if (!up && !down) return null;
  return { up, down };
}

// Compare one legacy cell at a fixed Math.random value.
function compareCell(label, row, meta, tool, randValue, neighbour, expected) {
  const st = blockStateFor(row.id, meta);
  if (!st) {
    fail(`${label}: no 26.3 state for legacy ${row.id}:${row.name} meta ${meta}`);
    return false;
  }
  const name = bare(st.name);
  const props = st.properties || {};
  const tname = tableNameForBlock(name);
  const safeRand = avoidAncientDebrisBloom(row, tname, tool, randValue);
  let got;
  try {
    got = serverOutcome(row, meta, tool, safeRand, neighbour);
  } catch (e) {
    fail(`${label}: server threw for ${row.id}:${row.name} meta ${meta} (${tname || 'no table'}): ${e && e.message}`);
    return false;
  }
  const refNorm = referenceOutcome(name, props, tool, neighbour, safeRand);
  const gotStr = JSON.stringify(got);
  const wantStr = JSON.stringify(refNorm);
  if (gotStr !== wantStr) {
    fail(`${label}: ${row.id}:${row.name} meta ${meta} -> ${name} | tool ${tool ? bare(tool.name) + (tool.ench ? JSON.stringify(tool.ench) : '') : 'none'} | rnd ${safeRand}: got ${gotStr}, 26.3 table gives ${wantStr}`);
    return false;
  }
  if (expected) {
    const exp = expected.slice().sort();
    if (JSON.stringify(got) !== JSON.stringify(exp)) {
      fail(`${label}: ${row.id}:${row.name} meta ${meta} -> ${name} | tool ${tool ? bare(tool.name) + (tool.ench ? JSON.stringify(tool.ench) : '') : 'none'} | rnd ${safeRand}: got ${gotStr}, want ${JSON.stringify(exp)}`);
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Data contract: every legacy row keeps its old 1.8 `drops` field, carries
// drops263 for every one of its mapped 26.3 block names, has no stray keys,
// and the 13 truly no-table names carry an empty noDrop entry. Shared
// wall/floor tables (oak_wall_sign, *_coral_wall_fan) are compiled under the
// mapped wall name.
// ---------------------------------------------------------------------------
{
  const NO_TABLE = ['air', 'barrier', 'bedrock', 'bubble_column', 'command_block',
    'end_gateway', 'end_portal', 'end_portal_frame', 'lava', 'moving_piston',
    'piston_head', 'structure_block', 'water'];
  const SHARED = ['oak_wall_sign', 'tube_coral_wall_fan', 'brain_coral_wall_fan',
    'bubble_coral_wall_fan', 'fire_coral_wall_fan', 'horn_coral_wall_fan',
    'dead_tube_coral_wall_fan', 'dead_brain_coral_wall_fan',
    'dead_bubble_coral_wall_fan', 'dead_fire_coral_wall_fan',
    'dead_horn_coral_wall_fan'];
  let missingRows = 0;
  let oldDropsBad = null;
  let strayKey = null;
  const allNames = new Set();
  let rowNameEntries = 0;
  for (const row of legacyRows) {
    // The old 1.8 drops field must stay untouched for legacy code/saves.
    if (row.drops !== undefined) {
      if (!Array.isArray(row.drops) || row.drops.some((d) =>
        !d || typeof d !== 'object' || !Object.prototype.hasOwnProperty.call(d, 'drop') || 'item' in d)) {
        oldDropsBad = oldDropsBad || `${row.id}:${row.name}`;
      }
    }
    const data = row.drops263;
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      missingRows++;
      fail(`legacy row ${row.id}:${row.name} has no drops263 data`);
      continue;
    }
    const mapped = new Set();
    for (let m = 0; m < 16; m++) {
      const st = blockStateFor(row.id, m);
      if (st) mapped.add(bare(st.name));
    }
    rowNameEntries += mapped.size;
    for (const n of mapped) allNames.add(n);
    for (const k of Object.keys(data)) {
      if (!mapped.has(k)) strayKey = strayKey || `${row.id}:${row.name} -> ${k}`;
    }
    const missing = [];
    for (const n of mapped) {
      const entry = data[n];
      const tname = tableNameForBlock(n);
      if (!entry || typeof entry !== 'object' || !Array.isArray(entry.drops)) { missing.push(n); continue; }
      if (!tname && entry.drops.length !== 0) missing.push(n + ' (no table but has rules)');
      if (!tname && entry.noDrop !== true) missing.push(n + ' (no table but noDrop != true)');
    }
    if (missing.length) {
      fail(`legacy row ${row.id}:${row.name} drops263 missing table rules for ${missing.slice(0, 4).join(',')}${missing.length > 4 ? '...' : ''}`);
    } else {
      passed++;
    }
  }
  if (!missingRows) passed++;
  if (oldDropsBad) fail(`legacy 1.8 drops field changed shape at ${oldDropsBad}`); else passed++;
  if (strayKey) fail(`drops263 has key outside the row's mapped names: ${strayKey}`); else passed++;

  const tableBacked = [...allNames].filter((n) => tableNameForBlock(n));
  const noTable = [...allNames].filter((n) => !tableNameForBlock(n)).sort();
  if (allNames.size !== 541) fail(`mapped 26.3 names: got ${allNames.size}, want 541`); else passed++;
  if (rowNameEntries !== 574) fail(`row/name entries: got ${rowNameEntries}, want 574`); else passed++;
  if (tableBacked.length !== 528) fail(`table-backed names: got ${tableBacked.length}, want 528 (517 own + 11 shared)`); else passed++;
  if (noTable.length !== 13 || JSON.stringify(noTable) !== JSON.stringify(NO_TABLE)) {
    fail(`truly no-table names: got ${JSON.stringify(noTable)}`);
  } else passed++;
  for (const n of SHARED) {
    if (!allNames.has(n)) { fail(`shared-table alias name missing from legacy mapping: ${n}`); continue; }
    let rules = null;
    for (const row of legacyRows) {
      const e = row.drops263 && row.drops263[n];
      if (e && Array.isArray(e.drops) && e.drops.length) { rules = e; break; }
    }
    if (!rules) fail(`shared-table alias has no compiled rules: ${n}`); else passed++;
  }
}

// ---------------------------------------------------------------------------
// Full parity matrix: 341 rows x 16 metas x 7 tools
// ---------------------------------------------------------------------------
const matrixStart = Date.now();
let cells = 0;
let checks = 0;
const tableNamesSeen = new Set();
for (const row of legacyRows) {
  const tools = [
    { key: 'none', tool: null },
    { key: 'shears', tool: SHEARS_TOOL },
    { key: 'silk', tool: SILK_TOOL },
    { key: 'fortune1', tool: FORTUNE1_TOOL },
    { key: 'fortune3', tool: FORTUNE3_TOOL },
    { key: 'correct', tool: correctToolFor(row) },
    { key: 'wrong', tool: wrongToolFor(row) },
  ];
  for (let meta = 0; meta < 16; meta++) {
    cells++;
    const st = blockStateFor(row.id, meta);
    if (!st) {
      fail(`no 26.3 state for legacy ${row.id}:${row.name} meta ${meta}`);
      continue;
    }
    const name = bare(st.name);
    const props = st.properties || {};
    const tname = tableNameForBlock(name);
    const table = tname ? tables[tname] : null;
    if (tname) tableNamesSeen.add(tname);
    const neighbour = neighbourFor(row, meta);
    for (const { key, tool } of tools) {
      checks++;
      if (!tool && key !== 'none') {
        fail(`tool ${key} missing for legacy row ${row.id}:${row.name}`);
        continue;
      }
      const safe = (v) => avoidAncientDebrisBloom(row, tname, tool, v);
      const r0 = referenceOutcome(name, props, tool, neighbour, safe(0));
      const rMax = referenceOutcome(name, props, tool, neighbour, safe(0.999999));
      const probes = table && JSON.stringify(r0) !== JSON.stringify(rMax)
        ? probeValuesForTable(table).map(safe)
        : [0, 0.999999].map(safe);
      let ok = true;
      for (const rand of [...new Set(probes)]) {
        if (!compareCell('matrix', row, meta, tool, rand, neighbour, null)) { ok = false; break; }
      }
      if (ok) passed++;
    }
  }
}
const matrixMs = Date.now() - matrixStart;

// ---------------------------------------------------------------------------
// State-guard / tool spot checks (explicit expectations)
// ---------------------------------------------------------------------------
let spotChecks = 0;
function spotOk(label, cond, detail = '') {
  spotChecks++;
  if (cond) passed++;
  else fail('spot ' + label + (detail ? ': ' + detail : ''));
}
function metaWhere(row, pred) {
  for (let m = 0; m < 16; m++) {
    const st = blockStateFor(row.id, m);
    if (st && pred(st.properties || {}, bare(st.name), m)) return m;
  }
  return -1;
}
function spotDrop(label, row, meta, tool, randValue, expected, withNeighbour = true) {
  spotChecks++;
  if (!row) { fail('spot ' + label + ': row missing'); return; }
  if (meta < 0) { fail('spot ' + label + ': meta missing'); return; }
  const neighbour = withNeighbour ? neighbourFor(row, meta) : null;
  if (compareCell('spot ' + label, row, meta, tool, randValue, neighbour, expected)) passed++;
}

{
  // State mapping guards used by the raw loot tables.
  const slab = legacyById.get(44), dblSlab = legacyById.get(43);
  const woodSlab = legacyById.get(126), dblWood = legacyById.get(125);
  const dblSand = legacyById.get(181), dblPurpur = legacyByName.get('double_purpur_slab');
  const door = legacyById.get(64), bed = legacyById.get(26);
  const wheat = legacyById.get(59), carrots = legacyById.get(141), potatoes = legacyById.get(142);
  const beet = legacyByName.get('beetroots'), wart = legacyById.get(115), cocoa = legacyById.get(127);
  const stem = legacyById.get(104), mstem = legacyById.get(105);
  const dp = legacyById.get(175), snow = legacyById.get(78), tnt = legacyById.get(46);
  const sapling = legacyById.get(6);

  spotOk('stone_slab meta0 type=bottom', slab && blockStateFor(44, 0).properties.type === 'bottom');
  spotOk('double_stone_slab meta0 type=double', dblSlab && blockStateFor(43, 0).properties.type === 'double');
  spotOk('double_stone_slab meta12 is brick_slab double',
    dblSlab && bare(blockStateFor(43, 12).name) === 'brick_slab' && blockStateFor(43, 12).properties.type === 'double');
  spotOk('double_wooden_slab meta1 is spruce_slab double',
    dblWood && bare(blockStateFor(125, 1).name) === 'spruce_slab' && blockStateFor(125, 1).properties.type === 'double');
  spotOk('double_stone_slab2 meta0 double red_sandstone_slab', dblSand && blockStateFor(181, 0).properties.type === 'double');
  spotOk('double_purpur_slab meta0 double', dblPurpur && blockStateFor(dblPurpur.id, 0).properties.type === 'double');
  spotOk('wooden_slab meta8 top oak_slab',
    woodSlab && bare(blockStateFor(126, 8).name) === 'oak_slab' && blockStateFor(126, 8).properties.type === 'top');
  spotOk('wooden_door lower/upper halves',
    door && blockStateFor(64, 0).properties.half === 'lower' && blockStateFor(64, 8).properties.half === 'upper');
  const bedHead = metaWhere(bed, (p) => p.part === 'head');
  const bedFoot = metaWhere(bed, (p) => p.part === 'foot');
  spotOk('bed has head/foot states', bedHead >= 0 && bedFoot >= 0, `${bedHead}/${bedFoot}`);
  spotOk('wheat meta7 age=7', wheat && blockStateFor(59, 7).properties.age === '7', JSON.stringify(blockStateFor(59, 7)));
  spotOk('carrots meta7 age=7', carrots && blockStateFor(141, 7).properties.age === '7');
  spotOk('potatoes meta7 age=7', potatoes && blockStateFor(142, 7).properties.age === '7');
  spotOk('beetroots meta3 age=3', beet && blockStateFor(beet.id, 3).properties.age === '3');
  spotOk('nether_wart meta3 age=3', wart && blockStateFor(115, 3).properties.age === '3');
  spotOk('cocoa has age=0 and age=2 states',
    cocoa && metaWhere(cocoa, (p) => p.age === '0') >= 0 && metaWhere(cocoa, (p) => p.age === '2') >= 0);
  spotOk('pumpkin_stem meta7 age=7', stem && blockStateFor(104, 7).properties.age === '7');
  spotOk('melon_stem meta7 age=7', mstem && blockStateFor(105, 7).properties.age === '7');
  spotOk('double_plant lower/upper halves',
    dp && blockStateFor(175, 0).properties.half === 'lower' && blockStateFor(175, 8).properties.half === 'upper');
  spotOk('tall_grass meta7 lower, meta15 upper',
    dp && bare(blockStateFor(175, 7).name) === 'tall_grass' && blockStateFor(175, 7).properties.half === 'lower' &&
    bare(blockStateFor(175, 15).name) === 'tall_grass' && blockStateFor(175, 15).properties.half === 'upper');
  spotOk('snow meta0 layers=1', snow && blockStateFor(78, 0).properties.layers === '1');
  spotOk('snow meta7 layers=8', snow && blockStateFor(78, 7).properties.layers === '8', JSON.stringify(blockStateFor(78, 7)));
  spotOk('tnt meta0 unstable=false', tnt && blockStateFor(46, 0).properties.unstable === 'false', JSON.stringify(blockStateFor(46, 0)));
  spotOk('sapling meta8 keeps oak species (growth bit)', sapling && bare(blockStateFor(6, 8).name) === 'oak_sapling', String(blockStateFor(6, 8) && blockStateFor(6, 8).name));

  // Slabs: single drops 1, double slab rows drop 2.
  if (slab) {
    const m = metaWhere(slab, (p, n, mm) => p.type === 'bottom' && mm === 0);
    spotDrop('stone_slab single drops 1 stone_slab', slab, m, correctToolFor(slab), 0, ['stone_slab*1']);
  }
  if (dblSlab) spotDrop('double_stone_slab drops 2 stone_slab', dblSlab, 0, correctToolFor(dblSlab), 0, ['stone_slab*2']);
  if (slab) {
    const top = metaWhere(slab, (p) => p.type === 'top');
    if (top >= 0) spotDrop('stone_slab top drops 1 stone_slab', slab, top, correctToolFor(slab), 0, ['stone_slab*1']);
  }
  if (dblWood) {
    const m = metaWhere(dblWood, (p) => p.type === 'double');
    const n = bare(blockStateFor(125, m).name);
    spotDrop('double_wooden_slab drops 2 of mapped slab', dblWood, m, correctToolFor(dblWood), 0, [n + '*2']);
  }
  if (dblSand) spotDrop('double_stone_slab2 drops 2 red_sandstone_slab', dblSand, 0, correctToolFor(dblSand), 0, ['red_sandstone_slab*2']);
  if (dblPurpur) spotDrop('double_purpur_slab drops 2 purpur_slab', dblPurpur, 0, correctToolFor(dblPurpur), 0, ['purpur_slab*2']);
  const dblPrism = legacyByName.get('double_prismarine_slab');
  if (dblPrism) spotDrop('double_prismarine_slab drops 2 prismarine_slab', dblPrism, 0, correctToolFor(dblPrism), 0, ['prismarine_slab*2']);

  // Doors: lower half drops 1, upper half drops nothing (every legacy door
  // colour, not only oak).
  if (door) {
    const lower = metaWhere(door, (p) => p.half === 'lower');
    const upper = metaWhere(door, (p) => p.half === 'upper');
    spotDrop('door lower drops oak_door', door, lower, SHEARS_TOOL, 0, ['oak_door*1']);
    spotDrop('door upper drops nothing', door, upper, SHEARS_TOOL, 0, []);
    spotDrop('door lower with silk drops oak_door', door, lower, SILK_TOOL, 0, ['oak_door*1']);
  }
  for (const dr of legacyRows) {
    const st0 = blockStateFor(dr.id, 0);
    const n0 = st0 ? bare(st0.name) : '';
    if (!/_door$/.test(n0)) continue;
    const lo = metaWhere(dr, (p) => p.half === 'lower');
    const hi = metaWhere(dr, (p) => p.half === 'upper');
    if (lo >= 0) spotDrop(`${n0} lower drops ${n0}`, dr, lo, SHEARS_TOOL, 0, [n0 + '*1']);
    if (hi >= 0) spotDrop(`${n0} upper drops nothing`, dr, hi, SHEARS_TOOL, 0, []);
  }

  // Beds: the 26.3 table drops only the head half (all mapped bed colours).
  if (bed) {
    const hn = bare(blockStateFor(26, bedHead).name);
    spotDrop('bed head drops bed item', bed, bedHead, null, 0, [hn + '*1']);
    spotDrop('bed foot drops nothing', bed, bedFoot, null, 0, []);
    for (let m = 0; m < 16; m++) {
      const st = blockStateFor(26, m);
      if (!st || !/_bed$/.test(bare(st.name))) continue;
      const n = bare(st.name);
      if (st.properties.part === 'head') spotDrop(`bed ${n} meta${m} head drops ${n}`, bed, m, null, 0, [n + '*1']);
      else if (st.properties.part === 'foot') spotDrop(`bed ${n} meta${m} foot drops nothing`, bed, m, null, 0, []);
    }
  }

  // Crops: age guards.
  if (wheat) {
    const m7 = metaWhere(wheat, (p) => p.age === '7');
    const m0 = metaWhere(wheat, (p) => p.age === '0');
    spotDrop('wheat age7 by hand (level 0) drops wheat + 4 seeds at rnd0', wheat, m7, null, 0, ['wheat*1', 'wheat_seeds*4']);
    spotDrop('wheat age7 by hand rnd max drops wheat + 1 seed', wheat, m7, null, 0.999999, ['wheat*1', 'wheat_seeds*1']);
    spotDrop('wheat age7 with a plain tool (level 0) also adds binomial seeds', wheat, m7, correctToolFor(wheat), 0, ['wheat*1', 'wheat_seeds*4']);
    spotDrop('wheat age0 drops wheat_seeds only', wheat, m0, null, 0, ['wheat_seeds*1']);
  }
  if (carrots) {
    const m7 = metaWhere(carrots, (p) => p.age === '7');
    const m0 = metaWhere(carrots, (p) => p.age === '0');
    spotDrop('carrots age0 hand drops 1 carrot', carrots, m0, null, 0, ['carrot*1']);
    spotDrop('carrots age7 by hand (level 0) drops 1 carrot + a 4-carrot bonus stack', carrots, m7, null, 0, ['carrot*1', 'carrot*4']);
    spotDrop('carrots age7 by hand rnd max drops 1 carrot + a 1-carrot bonus stack', carrots, m7, null, 0.999999, ['carrot*1', 'carrot*1']);
    spotDrop('carrots age7 fortune3 max rolls adds binomial carrots', carrots, m7, FORTUNE3_TOOL, 0, ['carrot*1', 'carrot*7']);
  }
  if (potatoes) {
    const m7 = metaWhere(potatoes, (p) => p.age === '7');
    spotDrop('potatoes age7 by hand rnd0 drops 1 potato + 4-potato bonus + poisonous_potato', potatoes, m7, null, 0, ['poisonous_potato*1', 'potato*1', 'potato*4']);
    spotDrop('potatoes age7 by hand rnd max drops two 1-potato stacks only', potatoes, m7, null, 0.999999, ['potato*1', 'potato*1']);
  }
  if (beet) {
    const m3 = metaWhere(beet, (p) => p.age === '3');
    const m0 = metaWhere(beet, (p) => p.age === '0');
    spotDrop('beetroots age3 by hand (level 0) drops beetroot + 4 seeds at rnd0', beet, m3, null, 0, ['beetroot*1', 'beetroot_seeds*4']);
    spotDrop('beetroots age3 by hand rnd max drops beetroot + 1 seed', beet, m3, null, 0.999999, ['beetroot*1', 'beetroot_seeds*1']);
    spotDrop('beetroots age0 drops 1 seed only', beet, m0, null, 0, ['beetroot_seeds*1']);
  }
  if (wart) {
    const m3 = metaWhere(wart, (p) => p.age === '3');
    const m0 = metaWhere(wart, (p) => p.age === '0');
    spotDrop('nether_wart age0 drops 1', wart, m0, null, 0, ['nether_wart*1']);
    spotDrop('nether_wart age3 min roll drops 2', wart, m3, null, 0, ['nether_wart*2']);
    spotDrop('nether_wart age3 fortune3 max roll drops 7', wart, m3, FORTUNE3_TOOL, 0.999999, ['nether_wart*7']);
  }
  if (cocoa) {
    const m2 = metaWhere(cocoa, (p) => p.age === '2');
    const m0 = metaWhere(cocoa, (p) => p.age === '0');
    spotDrop('cocoa age2 drops 3 cocoa_beans', cocoa, m2, null, 0, ['cocoa_beans*3']);
    spotDrop('cocoa age0 drops 1 cocoa_bean', cocoa, m0, null, 0, ['cocoa_beans*1']);
  }
  if (stem) {
    const m0 = metaWhere(stem, (p) => p.age === '0');
    spotDrop('pumpkin_stem age0 all binomial trials at rnd0 drops 3 seeds', stem, m0, null, 0, ['pumpkin_seeds*3']);
    spotDrop('pumpkin_stem age0 no trials at rnd max drops nothing', stem, m0, null, 0.999999, []);
  }

  // Double plants: half guard plus location_check on the partner half.
  if (dp) {
    const lower = metaWhere(dp, (p, n) => p.half === 'lower' && n === 'tall_grass');
    const upper = metaWhere(dp, (p, n) => p.half === 'upper' && n === 'tall_grass');
    spotOk('tall_grass double_plant lower/upper metas exist', lower >= 0 && upper >= 0, `${lower}/${upper}`);
    spotDrop('tall_grass lower + upper neighbour shears drops 2 short_grass', dp, lower, SHEARS_TOOL, 0, ['short_grass*2']);
    spotDrop('tall_grass upper + lower neighbour shears drops 2 short_grass', dp, upper, SHEARS_TOOL, 0, ['short_grass*2']);
    spotDrop('tall_grass lower without upper neighbour drops nothing', dp, lower, SHEARS_TOOL, 0, [], false);
    spotDrop('tall_grass upper without lower neighbour drops nothing', dp, upper, SHEARS_TOOL, 0, [], false);
    spotDrop('tall_grass lower hand rnd0 drops wheat_seeds', dp, lower, null, 0, ['wheat_seeds*1']);
    spotDrop('tall_grass lower hand rnd max drops nothing', dp, lower, null, 0.999999, []);
    for (const mn of ['sunflower', 'lilac', 'rose_bush', 'peony']) {
      const lo = metaWhere(dp, (p, n) => p.half === 'lower' && n === mn);
      const hi = metaWhere(dp, (p, n) => p.half === 'upper' && n === mn);
      if (lo >= 0) spotDrop(`${mn} lower drops ${mn}`, dp, lo, null, 0, [mn + '*1']);
      if (hi >= 0) spotDrop(`${mn} upper drops nothing (table is half=lower only)`, dp, hi, null, 0, []);
    }
    const lfLo = metaWhere(dp, (p, n) => p.half === 'lower' && n === 'large_fern');
    const lfHi = metaWhere(dp, (p, n) => p.half === 'upper' && n === 'large_fern');
    if (lfLo >= 0) spotDrop('large_fern lower + upper neighbour shears drops 2 fern', dp, lfLo, SHEARS_TOOL, 0, ['fern*2']);
    if (lfHi >= 0) spotDrop('large_fern upper + lower neighbour shears drops 2 fern', dp, lfHi, SHEARS_TOOL, 0, ['fern*2']);
  }

  // TNT unstable=false guard.
  if (tnt) {
    const m = metaWhere(tnt, (p) => p.unstable === 'false');
    if (m >= 0) spotDrop('tnt unstable=false drops tnt', tnt, m, null, 0, ['tnt*1']);
  }

  // Snow layers: snowballs by layer count, silk drops snow / snow_block.
  if (snow) {
    const m0 = metaWhere(snow, (p) => p.layers === '1');
    const m7 = metaWhere(snow, (p) => p.layers === '8');
    spotDrop('snow layers1 drops 1 snowball', snow, m0, null, 0, ['snowball*1']);
    spotDrop('snow layers8 drops 8 snowballs', snow, m7, null, 0, ['snowball*8']);
    const m1 = metaWhere(snow, (p) => p.layers === '2');
    spotDrop('snow layers2 with shears still drops 2 snowballs (inverted silk is silk-only)', snow, m1, SHEARS_TOOL, 0, ['snowball*2']);
    spotDrop('snow layers1 silk drops 1 snow', snow, m0, SILK_TOOL, 0, ['snow*1']);
    spotDrop('snow layers8 silk drops snow_block', snow, m7, SILK_TOOL, 0, ['snow_block*1']);
  }

  // Silk Touch, Fortune and shears spot checks.
  const stone = legacyById.get(1), grass = legacyById.get(2), glass = legacyById.get(20), ice = legacyById.get(79);
  const coal = legacyById.get(16), lapis = legacyById.get(21), gravel = legacyById.get(13);
  const web = legacyById.get(30), vine = legacyById.get(106), leaves = legacyById.get(18);
  const tallgrass = legacyById.get(31), infested = legacyById.get(97), spawner = legacyById.get(52);
  const wallSign = legacyById.get(68), coralWall = legacyById.get(309), bedrock = legacyById.get(7);
  const ancient = legacyById.get(329), chest = legacyById.get(54), pot = legacyById.get(140);
  const skull = legacyById.get(144), banner = legacyById.get(176), shulker = legacyById.get(219);

  if (stone) {
    spotDrop('stone hand drops cobblestone', stone, 0, null, 0, ['cobblestone*1']);
    spotDrop('stone silk drops stone', stone, 0, SILK_TOOL, 0, ['stone*1']);
    spotDrop('stone fortune3 still drops cobblestone', stone, 0, FORTUNE3_TOOL, 0, ['cobblestone*1']);
  }
  if (grass) {
    spotDrop('grass_block hand drops dirt', grass, 0, null, 0, ['dirt*1']);
    spotDrop('grass_block silk drops grass_block', grass, 0, SILK_TOOL, 0, ['grass_block*1']);
  }
  if (glass) {
    spotDrop('glass hand drops nothing', glass, 0, null, 0, []);
    spotDrop('glass silk drops glass', glass, 0, SILK_TOOL, 0, ['glass*1']);
  }
  if (ice) {
    spotDrop('ice hand drops nothing', ice, 0, null, 0, []);
    spotDrop('ice silk drops ice', ice, 0, SILK_TOOL, 0, ['ice*1']);
  }
  if (coal) {
    spotDrop('coal_ore hand drops coal', coal, 0, null, 0, ['coal*1']);
    spotDrop('coal_ore silk drops coal_ore', coal, 0, SILK_TOOL, 0, ['coal_ore*1']);
    spotDrop('coal_ore fortune3 max roll multiplies by 4', coal, 0, FORTUNE3_TOOL, 0.999999, ['coal*4']);
  }
  if (lapis) {
    spotDrop('lapis_ore hand min roll drops 4 lapis_lazuli', lapis, 0, null, 0, ['lapis_lazuli*4']);
    spotDrop('lapis_ore fortune3 max roll drops 36 lapis_lazuli', lapis, 0, FORTUNE3_TOOL, 0.999999, ['lapis_lazuli*36']);
  }
  if (gravel) {
    spotDrop('gravel rnd0 drops flint only', gravel, 0, null, 0, ['flint*1']);
    spotDrop('gravel rnd max drops gravel only', gravel, 0, null, 0.999999, ['gravel*1']);
    spotDrop('gravel silk drops gravel', gravel, 0, SILK_TOOL, 0, ['gravel*1']);
    spotDrop('gravel fortune3 max roll drops flint only', gravel, 0, FORTUNE3_TOOL, 0.999999, ['flint*1']);
  }
  if (web) {
    spotDrop('cobweb shears drops cobweb', web, 0, SHEARS_TOOL, 0, ['cobweb*1']);
    spotDrop('cobweb silk drops cobweb', web, 0, SILK_TOOL, 0, ['cobweb*1']);
    spotDrop('cobweb hand drops string', web, 0, null, 0, ['string*1']);
  }
  if (vine) {
    spotDrop('vine shears drops vine', vine, 0, SHEARS_TOOL, 0, ['vine*1']);
    spotDrop('vine hand drops nothing', vine, 0, null, 0, []);
    spotDrop('vine silk without shears drops nothing (raw table is shears only)', vine, 0, SILK_TOOL, 0, []);
  }
  if (leaves) {
    const m = metaWhere(leaves, (p, n) => n === 'oak_leaves');
    spotDrop('oak_leaves shears drops oak_leaves', leaves, m, SHEARS_TOOL, 0, ['oak_leaves*1']);
    spotDrop('oak_leaves silk drops oak_leaves', leaves, m, SILK_TOOL, 0, ['oak_leaves*1']);
    spotDrop('oak_leaves hand rnd0 drops sapling, stick and apple', leaves, m, null, 0, ['apple*1', 'oak_sapling*1', 'stick*1']);
    spotDrop('oak_leaves hand rnd max drops nothing', leaves, m, null, 0.999999, []);
    spotDrop('oak_leaves fortune3 rnd0 still gets every bonus drop', leaves, m, FORTUNE3_TOOL, 0, ['apple*1', 'oak_sapling*1', 'stick*1']);
    spotDrop('oak_leaves fortune3 rnd max drops nothing', leaves, m, FORTUNE3_TOOL, 0.999999, []);
  }
  const clay = legacyById.get(82), bookshelf = legacyById.get(47);
  const glowstone = legacyById.get(89), redstone = legacyById.get(73), melon = legacyById.get(103);
  if (clay) {
    spotDrop('clay hand drops 4 clay_ball', clay, 0, null, 0, ['clay_ball*4']);
    spotDrop('clay silk drops clay', clay, 0, SILK_TOOL, 0, ['clay*1']);
  }
  if (bookshelf) {
    spotDrop('bookshelf hand drops 3 book', bookshelf, 0, null, 0, ['book*3']);
    spotDrop('bookshelf silk drops bookshelf', bookshelf, 0, SILK_TOOL, 0, ['bookshelf*1']);
  }
  if (glowstone) {
    spotDrop('glowstone hand min roll drops 2 glowstone_dust', glowstone, 0, null, 0, ['glowstone_dust*2']);
    spotDrop('glowstone fortune3 max roll clamps at 4 glowstone_dust', glowstone, 0, FORTUNE3_TOOL, 0.999999, ['glowstone_dust*4']);
    spotDrop('glowstone silk drops glowstone', glowstone, 0, SILK_TOOL, 0, ['glowstone*1']);
  }
  if (redstone) {
    spotDrop('redstone_ore hand min roll drops 4 redstone', redstone, 0, null, 0, ['redstone*4']);
    spotDrop('redstone_ore fortune3 max roll drops 8 redstone', redstone, 0, FORTUNE3_TOOL, 0.999999, ['redstone*8']);
    spotDrop('redstone_ore silk drops redstone_ore', redstone, 0, SILK_TOOL, 0, ['redstone_ore*1']);
  }
  if (melon) {
    spotDrop('melon hand min roll drops 3 melon_slice', melon, 0, null, 0, ['melon_slice*3']);
    spotDrop('melon fortune3 max roll clamps at 9 melon_slice', melon, 0, FORTUNE3_TOOL, 0.999999, ['melon_slice*9']);
    spotDrop('melon silk drops melon', melon, 0, SILK_TOOL, 0, ['melon*1']);
  }
  if (tallgrass) {
    const dead = metaWhere(tallgrass, (p, n) => n === 'dead_bush');
    const short = metaWhere(tallgrass, (p, n) => n === 'short_grass');
    const fern = metaWhere(tallgrass, (p, n) => n === 'fern');
    spotDrop('dead_bush shears drops dead_bush', tallgrass, dead, SHEARS_TOOL, 0, ['dead_bush*1']);
    spotDrop('short_grass shears drops short_grass', tallgrass, short, SHEARS_TOOL, 0, ['short_grass*1']);
    spotDrop('short_grass hand rnd0 drops wheat_seeds', tallgrass, short, null, 0, ['wheat_seeds*1']);
    spotDrop('short_grass hand rnd max drops nothing', tallgrass, short, null, 0.999999, []);
    spotDrop('fern shears drops fern', tallgrass, fern, SHEARS_TOOL, 0, ['fern*1']);
  }
  if (infested) {
    spotDrop('infested_stone hand drops nothing', infested, 0, null, 0, []);
    spotDrop('infested_stone silk drops stone', infested, 0, SILK_TOOL, 0, ['stone*1']);
  }
  if (spawner) spotDrop('spawner drops nothing even with silk', spawner, 0, SILK_TOOL, 0, []);
  if (bedrock) spotDrop('bedrock drops nothing', bedrock, 0, SILK_TOOL, 0, []);
  if (wallSign) spotDrop('wall_sign shares oak_sign table and drops oak_sign', wallSign, 0, null, 0, ['oak_sign*1']);
  if (coralWall) {
    spotDrop('coral wall fan hand drops nothing', coralWall, 0, null, 0, []);
    spotDrop('coral wall fan silk drops standing coral fan', coralWall, 0, SILK_TOOL, 0, ['tube_coral_fan*1']);
  }
  if (ancient) {
    spotDrop('ancient_debris hand drops itself (26.3 table)', ancient, 0, null, 0, ['ancient_debris*1']);
    spotDrop('ancient_debris silk drops itself', ancient, 0, SILK_TOOL, 0, ['ancient_debris*1']);
    spotDrop('ancient_debris tool probe above bloom drops itself', ancient, 0, correctToolFor(ancient), 0.2, ['ancient_debris*1']);
  }
  if (chest) spotDrop('chest drops chest', chest, 0, null, 0, ['chest*1']);
  if (pot) {
    spotDrop('flower_pot empty drops flower_pot', pot, 0, null, 0, ['flower_pot*1']);
    const m1 = metaWhere(pot, (p, n) => n === 'potted_poppy');
    if (m1 >= 0) spotDrop('potted_poppy drops flower_pot + poppy', pot, m1, null, 0, ['poppy*1', 'flower_pot*1']);
  }
  if (skull) {
    const ws = metaWhere(skull, (p, n) => n === 'wither_skeleton_skull');
    if (ws >= 0) spotDrop('skull meta wither variant drops wither_skeleton_skull', skull, ws, null, 0, ['wither_skeleton_skull*1']);
  }
  if (banner) spotDrop('standing_banner drops white_banner (canonical item)', banner, 0, null, 0, ['white_banner*1']);
  if (shulker) {
    const m = metaWhere(shulker, (p, n) => n === 'white_shulker_box');
    if (m >= 0) spotDrop('shulker_box meta0 drops white_shulker_box', shulker, m, null, 0, ['white_shulker_box*1']);
  }
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
const totalPassed = passed;
if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  if (failed > failures.length) console.error(`... ${failed - failures.length} more failures`);
  console.error(`legacy-drops263: ${totalPassed} passed, ${failed} failed | ${legacyRows.length} rows x 16 metas = ${cells} cells, ${checks} matrix checks, ${spotChecks} spot checks, ${tableNamesSeen.size} tables, ${matrixMs} ms matrix`);
  process.exit(1);
}
console.log(`legacy-drops263: ${totalPassed} passed, 0 failed | ${legacyRows.length} rows x 16 metas = ${cells} cells, ${checks} matrix checks, ${spotChecks} spot checks, ${tableNamesSeen.size} tables, ${matrixMs} ms matrix`);
