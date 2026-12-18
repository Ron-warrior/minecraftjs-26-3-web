// Build the live block table for the full vanilla 26.3 block set.
//
// The engine keeps legacy 1.8 numeric ids (0..342) at the bottom of
// app/data/blocks.json so old worlds, saves and the many 1.8 code paths keep
// working. Every 26.3 block whose bare name is not already a live row is
// appended once, sorted by its 26.3 block id, with legacy ids starting at 343.
//
// Data sources (official 26.3 client jar, extracted under external/):
//   app/data/mc263-blocks.json        block registry, hardness/resistance/light
//   app/data/mc263-states.json        1,286 block state families
//   app/data/mc263-shapes.json        collision/selection shapes
//   app/data/mc263-render.json        per-state render/light table
//   external/.../tags/block/*.json    mineable / needs tool / shear / sword tags
//   external/.../loot_table/blocks/   vanilla block drops
//   external/.../lang/en_us.json      official display names
//
// Run: node tools/build-live-blocks263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const jarDir = process.env.VANILLA263_JAR_DIR || path.resolve(ROOT, '../external/vanilla263/jar');
const JAR = path.resolve(jarDir);
const TAG_DIR = path.join(JAR, 'data/minecraft/tags/block');
const LOOT_DIR = path.join(JAR, 'data/minecraft/loot_table/blocks');
const LANG_FILE = path.join(JAR, 'assets/minecraft/lang/en_us.json');

const hasJar = fs.existsSync(TAG_DIR) && fs.existsSync(LOOT_DIR) && fs.existsSync(LANG_FILE);
if (!hasJar) {
  console.warn('26.3 vanilla data missing under ' + JAR + '; using the checked-in app/data/loot263.json tables for drops only');
}

const blocks263 = readJson(path.join(ROOT, 'app/data/mc263-blocks.json')).blocks;
const states263 = readJson(path.join(ROOT, 'app/data/mc263-states.json'));
const shapes263 = readJson(path.join(ROOT, 'app/data/mc263-shapes.json'));
const render263 = readJson(path.join(ROOT, 'app/data/mc263-render.json'));
const liveRowsAll = readJson(path.join(ROOT, 'app/data/blocks.json'));
// Idempotent rebuild: the legacy 1.8 rows are the rows without `name263`.
// New 26.3 rows are always regenerated fresh in the stable id order 343+.
const liveRows = liveRowsAll.filter((r) => r.name263 === undefined);
const legacyItems = readJson(path.join(ROOT, 'app/data/items.json'));
const lang = fs.existsSync(LANG_FILE) ? readJson(LANG_FILE) : {};

const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const title = (s) => String(s || '').split('_').map((w) => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');

// ---- tag resolver ---------------------------------------------------------
const tagCache = new Map();
function tagValues(name, seen = new Set()) {
  const key = bare(name);
  if (tagCache.has(key)) return tagCache.get(key);
  if (seen.has(key)) return new Set();
  seen.add(key);
  const file = path.join(TAG_DIR, key + '.json');
  const out = new Set();
  if (fs.existsSync(file)) {
    const j = readJson(file);
    for (const raw of j.values || []) {
      const v = typeof raw === 'string' ? raw : raw && raw.id;
      if (!v) continue;
      if (v.startsWith('#')) for (const n of tagValues(v.slice(1), seen)) out.add(n);
      else out.add(bare(v));
    }
  }
  seen.delete(key);
  tagCache.set(key, out);
  return out;
}

const tags = {
  pickaxe: tagValues('mineable/pickaxe'),
  axe: tagValues('mineable/axe'),
  shovel: tagValues('mineable/shovel'),
  hoe: tagValues('mineable/hoe'),
  shears: new Set([
    ...tagValues('shears_extreme_breaking_speed'),
    ...tagValues('shears_major_breaking_speed'),
    ...tagValues('shears_minor_breaking_speed'),
  ]),
  sword: new Set([...tagValues('sword_efficient'), ...tagValues('sword_instantly_mines')]),
  needsStone: tagValues('needs_stone_tool'),
  needsIron: tagValues('needs_iron_tool'),
  needsDiamond: tagValues('needs_diamond_tool'),
  leaves: tagValues('leaves'),
  planks: tagValues('planks'),
  logs: new Set([...tagValues('logs'), ...tagValues('logs_that_burn')]),
  wool: new Set([...tagValues('wool'), ...tagValues('wool_slabs'), ...tagValues('wool_stairs'), ...tagValues('wool_carpets')]),
  flowers: tagValues('flowers'),
  saplings: tagValues('saplings'),
  crops: tagValues('crops'),
  coral: tagValues('coral_blocks'),
  coralPlants: tagValues('coral_plants'),
  wooden: new Set([
    ...tagValues('planks'), ...tagValues('logs'), ...tagValues('wooden_fences'), ...tagValues('wooden_slabs'),
    ...tagValues('wooden_stairs'), ...tagValues('wooden_doors'), ...tagValues('wooden_trapdoors'),
    ...tagValues('wooden_buttons'), ...tagValues('wooden_pressure_plates'), ...tagValues('all_signs'),
    ...tagValues('hanging_signs'), ...tagValues('fence_gates'),
  ]),
  glass: new Set([...tagValues('impermeable'), ...tagValues('crystal_sound_blocks')]),
  metal: new Set([
    ...tagValues('beacon_base_blocks'), ...tagValues('anvil'),
  ]),
  sculk: new Set([...tagValues('sculk_replaceable'), ...tagValues('sculk_replaceable_world_gen')]),
};

// ---- tool metadata --------------------------------------------------------
// Tool tier order in 26.3: wood/gold 0, copper/stone 1, iron 2, diamond 3,
// netherite 4. The needs_* tags top out at diamond; netherite can mine all.
const TIER = { wooden: 0, golden: 0, copper: 1, stone: 1, iron: 2, diamond: 3, netherite: 4 };
const TOOL_KINDS = ['pickaxe', 'axe', 'shovel', 'hoe', 'sword'];
function toolDefs() {
  const map = new Map(); // bare name -> {id, tier, kind}
  for (const it of legacyItems) {
    if (!it || !it.name) continue;
    if (it.name === 'shears') { map.set('shears', { id: it.id, tier: 0, kind: 'shears' }); continue; }
    const m = /^(wooden|golden|copper|stone|iron|diamond|netherite)_(pickaxe|axe|shovel|hoe|sword)$/.exec(it.name);
    if (m) map.set(it.name, { id: it.id, tier: TIER[m[1]], kind: m[2] });
  }
  return map;
}
const TOOLS = toolDefs();

function toolInfo(name) {
  let primary = 'none';
  let harvestLevel = -1;
  if (tags.pickaxe.has(name)) primary = 'pickaxe';
  else if (tags.axe.has(name)) primary = 'axe';
  else if (tags.shovel.has(name)) primary = 'shovel';
  else if (tags.hoe.has(name)) primary = 'hoe';
  if (primary === 'none' && tags.shears.has(name)) primary = 'shears';
  if (primary === 'none' && tags.sword.has(name)) primary = 'sword';

  if (tags.needsDiamond.has(name)) harvestLevel = 3;
  else if (tags.needsIron.has(name)) harvestLevel = 2;
  else if (tags.needsStone.has(name)) harvestLevel = 1;
  else if (primary !== 'none') harvestLevel = 0;

  const harvestTools = {};
  const harvestToolNames = new Set();
  if (primary !== 'none' && primary !== 'shears' && primary !== 'sword') {
    const need = Math.max(0, harvestLevel);
    for (const [n, t] of TOOLS) {
      if (t.kind !== primary || t.tier < need) continue;
      harvestTools[String(t.id)] = true;
      harvestToolNames.add(n);
    }
    // Keep the tier-compatible names even before the matching item row is
    // loaded (26.3 adds copper and netherite tools).
    for (const tier of Object.keys(TIER)) {
      if (TIER[tier] >= need) harvestToolNames.add(tier + '_' + primary);
    }
  }
  return { tool: primary, harvestLevel, harvestTools, harvestToolNames: [...harvestToolNames].sort() };
}

// ---- material / sound -----------------------------------------------------
function materialFor(name) {
  if (tags.leaves.has(name) || /leaves$/.test(name)) return 'leaves';
  if (tags.wool.has(name) || /(_wool|_carpet)$/.test(name)) return 'wool';
  if (tags.flowers.has(name) || tags.saplings.has(name) || tags.crops.has(name) ||
      tags.coralPlants.has(name) || /(sapling|flower|tulip|orchid|allium|daisy|rose|peony|lilac|sunflower|mushroom|fern|grass|bush|shrub|vine|coral_fan|coral$|kelp|seagrass|wart|crop|wheat|carrot|potato|beetroot|berry|azalea|propagule|root|stem|bud|cluster|lichen|moss|hanging_roots|spore_blossom|torchflower|pitcher|pink_petals|wildflowers|leaf_litter|bamboo_sapling|sugar_cane|reeds|dripleaf|cactus|dead_bush)/.test(name) && !/_(log|wood|planks|stairs|slab|fence|gate|door|trapdoor|sign|button|plate)$/.test(name)) return 'plant';
  if (/^(dirt|grass_block|coarse_dirt|podzol|mycelium|rooted_dirt|mud|clay|sand|red_sand|gravel|suspicious_sand|suspicious_gravel|soul_sand|soul_soil|farmland|muddy_mangrove_roots)$/.test(name)) return 'dirt';
  if (/glass|ice|sea_lantern|beacon|glowstone|redstone_lamp/.test(name)) return 'glass';
  if (tags.wooden.has(name) || /(planks|log|wood|bamboo_block|mosaic|crafting_table|chest|barrel|bookshelf|lectern|composter|loom|cartography_table|fletching_table|smithing_table|grindstone|note_block|jukebox|sign|door|trapdoor|fence|gate|stairs|slab|button|pressure_plate)$/.test(name)) return 'wood';
  return 'rock';
}

function soundFor(name, material, tool) {
  let type = 'stone';
  let volume = 1, pitch = 1;
  if (name === 'slime_block') type = 'slime';
  else if (name === 'honey_block') type = 'honey';
  else if (/amethyst/.test(name)) type = 'amethyst';
  else if (/sculk/.test(name)) type = 'sculk';
  else if (/deepslate/.test(name)) type = 'deepslate';
  else if (/tuff/.test(name)) type = 'tuff';
  else if (/copper/.test(name)) type = 'copper';
  else if (/coral/.test(name)) type = 'coral';
  else if (/bamboo_wood|bamboo_mosaic|bamboo_block|bamboo_planks|bamboo_slab|bamboo_stairs|bamboo_fence|bamboo_gate|bamboo_door|bamboo_trapdoor|bamboo_sign|bamboo_button|bamboo_plate/.test(name)) type = 'bamboo_wood';
  else if (/^bamboo$/.test(name)) type = 'bamboo';
  else if (/crimson|warped|nether_wood/.test(name)) type = 'nether_wood';
  else if (/copper_bulb|copper_grate|copper_door|copper_trapdoor/.test(name)) type = 'copper';
  else if (/iron_bars|iron_door|iron_trapdoor|iron_block|gold_block|diamond_block|emerald_block|anvil|chain|lantern|bell|hopper|cauldron|piston|conduit|heavy_core|netherite|raw_iron_block|raw_gold_block|raw_copper_block/.test(name) && !/ore$/.test(name)) { type = 'metal'; pitch = 1.5; }
  else if (/glass|ice|sea_lantern|beacon|glowstone|redstone_lamp|froglight/.test(name)) type = 'glass';
  else if (/wool|carpet|bed$/.test(name)) type = 'cloth';
  else if (/^sand$|red_sand$|suspicious_sand|concrete_powder|soul_sand/.test(name)) type = 'sand';
  else if (/snow/.test(name)) type = 'snow';
  else if (/gravel|clay|suspicious_gravel/.test(name)) type = 'gravel';
  else if (/dirt|podzol|mycelium|farmland|rooted_dirt|mud$|mangrove_roots/.test(name)) type = 'gravel';
  else if (/grass_block|leaves|sapling|flower|tulip|orchid|allium|daisy|rose|peony|lilac|sunflower|mushroom|fern|bush|shrub|vine|coral_fan|kelp|seagrass|wart|crop|wheat|carrot|potato|beetroot|berry|azalea|propagule|root|stem|bud|cluster|lichen|moss|hanging_roots|spore_blossom|torchflower|pitcher|pink_petals|wildflowers|leaf_litter|sugar_cane|reeds|dripleaf|cactus|dead_bush|cocoa|nether_wart|tripwire|redstone_wire/.test(name)) type = 'grass';
  else if (tags.wooden.has(name) || material === 'wood') type = 'wood';
  else if (material === 'plant') type = 'grass';
  else if (material === 'leaves') type = 'grass';
  else if (material === 'dirt') type = 'gravel';
  else if (material === 'wool') type = 'cloth';
  else if (material === 'glass') type = 'glass';

  const map = {
    stone: ['block.stone.step', 'block.stone.break', 'block.stone.place', 1, 1],
    wood: ['block.wood.step', 'block.wood.break', 'block.wood.place', 1, 1],
    gravel: ['block.gravel.step', 'block.gravel.break', 'block.gravel.place', 1, 1],
    grass: ['block.grass.step', 'block.grass.break', 'block.grass.place', 1, 1],
    metal: ['block.stone.step', 'block.metal.break', 'block.metal.place', 1, 1.5],
    glass: ['block.stone.step', 'block.glass.break', 'block.glass.place', 1, 1],
    cloth: ['block.wool.step', 'block.wool.break', 'block.wool.place', 1, 1],
    sand: ['block.sand.step', 'block.sand.break', 'block.sand.place', 1, 1],
    snow: ['block.snow.step', 'block.snow.break', 'block.snow.place', 1, 1],
    slime: ['block.slime_block.step', 'block.slime_block.break', 'block.slime_block.place', 1, 1],
    honey: ['block.honey_block.step', 'block.honey_block.break', 'block.honey_block.place', 1, 1],
    copper: ['block.copper.step', 'block.copper.break', 'block.copper.place', 1, 1],
    deepslate: ['block.deepslate.step', 'block.deepslate.break', 'block.deepslate.place', 1, 1],
    tuff: ['block.tuff.step', 'block.tuff.break', 'block.tuff.place', 1, 1],
    coral: ['block.coral_block.step', 'block.coral_block.break', 'block.coral_block.place', 1, 1],
    bamboo: ['block.bamboo.step', 'block.bamboo.break', 'block.bamboo.place', 1, 1],
    bamboo_wood: ['block.bamboo_wood.step', 'block.bamboo_wood.break', 'block.bamboo_wood.place', 1, 1],
    nether_wood: ['block.nether_wood.step', 'block.nether_wood.break', 'block.nether_wood.place', 1, 1],
    sculk: ['block.sculk.step', 'block.sculk.break', 'block.sculk.place', 1, 1],
    amethyst: ['block.amethyst_block.step', 'block.amethyst_block.break', 'block.amethyst_block.place', 1, 1],
  };
  const s = map[type] || map.stone;
  return { type, step: s[0], break: s[1], place: s[2], volume: volume * s[3], pitch: pitch * s[4] };
}

// ---- loot table -> compact drop rules -------------------------------------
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
  const kind = condKind(x);
  if (kind === 'silk') out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'silk';
  else if (kind === 'shears') out.cond = out.cond === 'silk_or_shears' ? 'silk_or_shears' : 'shears';
  else if (kind === 'silk_or_shears') out.cond = 'silk_or_shears';
  else if (kind === 'inverted') {
    const inner = condKind(x.term);
    if (inner === 'silk_or_shears' || inner === 'silk' || inner === 'shears') {
      out.cond = 'normal';
      out.excludeToolDrop = true;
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
      if (condKind(t) === 'chance') {
        const tx = LOOT_ENTRY_COND(t);
        out.chance = tx.chances || null;
        out.fortune = tx.enchantment ? 'table_bonus' : out.fortune;
      } else if (condKind(t) === 'tool') {
        const tx = LOOT_ENTRY_COND(t);
        const items = tx.predicate && (tx.predicate.items || tx.predicate.item);
        if (typeof items === 'string') out.toolTag = bare(items.replace(/^#/, ''));
      }
    }
  }
  return out;
}

function modsArray(m) {
  if (m === undefined || m === null) return [];
  return Array.isArray(m) ? m : [m];
}

function modifiersOf(entry, inheritedMods = []) {
  let min = 1, max = 1, fortune = null, setCount = false, addCount = 0;
  const setCountIf = [], addCountIf = [];
  let limit = null, copyComponents = null, copySource = null, copyState = null;
  const own = entry.modifier !== undefined ? entry.modifier : entry.functions;
  const mods = [...inheritedMods, ...modsArray(own)];
  for (const m of mods) {
    if (!m || !m.type) continue;
    if (m.type === 'minecraft:set_count') {
      const st = matchBlockStateOf(m.condition);
      if (m.add) {
        const n = Number(m.count);
        if (Number.isFinite(n)) {
          if (st) addCountIf.push({ state: st, count: n });
          else addCount += n;
        }
        continue;
      }
      if (st) {
        const n = Number(m.count);
        if (Number.isFinite(n)) setCountIf.push({ state: st, count: n });
        continue;
      }
      const c = m.count;
      if (typeof c === 'number' && c >= 0) { setCount = true; min = max = c; }
      else if (c && typeof c === 'object') {
        const lo = Number.isFinite(c.min) ? c.min : (Number.isFinite(c.max) ? c.max : 1);
        const hi = Number.isFinite(c.max) ? c.max : (Number.isFinite(c.min) ? c.min : 1);
        if (lo >= 0 && hi >= 0) { setCount = true; min = lo; max = hi; }
      }
    } else if (m.type === 'minecraft:apply_bonus') {
      if (m.enchantment === 'minecraft:fortune' || m.enchantment === 'fortune') {
        const f = bare(m.formula || '');
        fortune = f === 'ore_drops' ? 'ore' : (f === 'uniform_bonus_count' ? 'bonus' : (f || 'fortune'));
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
  }
  return { min, max, fortune, setCount, setCountIf, addCountIf, addCount, limit, copyComponents, copySource, copyState };
}

function compactDrops(blockName, tableOverride) {
  let table = tableOverride;
  if (!table) {
    const file = path.join(LOOT_DIR, blockName + '.json');
    if (!fs.existsSync(file)) return { drops: [], noDrop: true, dropSelf: false, silkSelf: false };
    try { table = readJson(file); } catch { return { drops: [], noDrop: true, dropSelf: false, silkSelf: false }; }
  }
  const rules = [];
  const walk = (entry, ctx, inheritedMods = []) => {
    if (!entry || typeof entry !== 'object') return;
    if (entry.type === 'minecraft:alternatives' || entry.type === 'alternatives') {
      for (const ch of entry.children || []) {
        let c2 = ctx;
        if (ch.condition !== undefined) c2 = applyCondition(c2, ch.condition);
        // conditions on the alternative entry itself (not child) are common
        walk({ ...ch, condition: undefined }, c2, inheritedMods);
      }
      return;
    }
    if (entry.type === 'minecraft:item' || entry.type === 'item') {
      const name = bare(entry.name || entry.item || '');
      if (!name) return;
      const mods = modifiersOf(entry, inheritedMods);
      const r = { item: name, count: mods.min, min: mods.min, max: mods.max };
      if (ctx.cond) r.condition = ctx.cond;
      if (ctx.cond === 'silk') r.silk = true;
      if (ctx.cond === 'shears') r.shears = true;
      if (ctx.cond === 'silk_or_shears') { r.silk = true; r.shears = true; }
      if (ctx.chance) { r.chance = ctx.chance.slice(); r.fortune = ctx.fortune || 'table_bonus'; }
      if (ctx.randomChance !== undefined) r.randomChance = ctx.randomChance;
      if (ctx.blockState && Object.keys(ctx.blockState).length) r.blockState = { ...ctx.blockState };
      if (mods.fortune) r.fortune = mods.fortune;
      if (ctx.toolTag) r.toolTag = ctx.toolTag;
      if (ctx.excludeToolDrop) r.excludeSilkShears = true;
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
      if (ctx.blockState && Object.keys(ctx.blockState).length) d.blockState = { ...ctx.blockState };
      if (ctx.randomChance !== undefined) d.randomChance = ctx.randomChance;
      rules.push(d);
      return;
    }
    if (entry.type === 'minecraft:loot_table' || entry.type === 'loot_table') return;
    // Nested container entry
    if (entry.children) for (const ch of entry.children) walk(ch, ctx, inheritedMods);
  };
  for (const pool of table.pools || []) {
    let base = {};
    if (pool.condition !== undefined) base = applyCondition(base, pool.condition);
    const poolMods = modsArray(pool.modifier !== undefined ? pool.modifier : pool.functions);
    for (const entry of pool.entries || []) {
      let ctx = base;
      if (entry.condition !== undefined) ctx = applyCondition(ctx, entry.condition);
      walk(entry, ctx, poolMods);
    }
  }
  // Deduplicate identical rules, keep compact
  const uniq = [];
  const seen = new Set();
  for (const r of rules) {
    const k = JSON.stringify(r);
    if (!seen.has(k)) { seen.add(k); uniq.push(r); }
  }
  // Normal drop = no silk/shears condition or explicitly excludeSilkShears
  const normal = uniq.filter((r) => !r.silk && !r.shears);
  const dropSelf = normal.some((r) => r.item === blockName);
  const silkSelf = uniq.some((r) => (r.silk || r.condition === 'silk_or_shears') && r.item === blockName);
  const noDrop = normal.length === 0;
  return { drops: uniq.slice(0, 16), noDrop, dropSelf, silkSelf };
}

// ---- shape helper ----------------------------------------------------------
function shapeBoxesFor(name, minStateId, defaultState) {
  const raw = shapes263.blocks && shapes263.blocks[name];
  if (raw === undefined) return [];
  let sid = raw;
  if (Array.isArray(raw)) {
    const li = Math.max(0, Math.min(raw.length - 1, (defaultState | 0) - (minStateId | 0)));
    sid = raw[li];
  }
  if (sid === null || sid === undefined) return [];
  const boxes = shapes263.shapes[sid] || [];
  return boxes.map((b) => b.slice());
}

// ---- meta state mapping ----------------------------------------------------
function metaStatesFor(block) {
  const start = block.minStateId, count = block.maxStateId - block.minStateId + 1;
  const def = block.defaultState;
  const out = new Array(16);
  out[0] = def;
  const others = [];
  for (let i = 0; i < count && others.length < 15; i++) {
    const s = start + i;
    if (s !== def) others.push(s);
  }
  for (let m = 1; m < 16; m++) out[m] = others[m - 1] !== undefined ? others[m - 1] : def;
  return out;
}

function renderOpacity(defaultState) {
  try {
    const idx = render263.states[defaultState];
    const v = render263.values[idx];
    if (Array.isArray(v)) return v[1];
  } catch { /* ignore */ }
  return null;
}

// ---- build new rows --------------------------------------------------------
const outFile = path.join(ROOT, 'app/data/blocks.json');
if (!hasJar) {
  const loot263 = readJson(path.join(ROOT, 'app/data/loot263.json'));
  const updated = liveRowsAll.map((row) => {
    if (row.name263 === undefined) return row;
    const table = loot263.tables && loot263.tables[row.name263];
    if (!table) return row;
    const loot = compactDrops(row.name263, table);
    return { ...row, drops: loot.drops, noDrop: loot.noDrop, dropSelf: loot.dropSelf, silkSelf: loot.silkSelf };
  });
  fs.writeFileSync(outFile, JSON.stringify(updated));
  console.log(JSON.stringify({ mode: 'loot263-fallback', rows: updated.length, bytes: fs.statSync(outFile).size }, null, 1));
  process.exit(0);
}
const existingNames = new Set(liveRows.map((r) => r.name));
// Legacy 1.8 id 67 is named stone_stairs but maps to cobblestone_stairs in
// 26.3; the real 26.3 stone_stairs block is appended after the 343..1360
// range (id 1361) so the frozen 1.8 id table stays untouched.
const hasOfficialStoneStairs = liveRows.some((r) => r.name263 === 'stone_stairs');
const missing = blocks263.filter((b) => !existingNames.has(b.name)).sort((a, b) => a.id - b.id);
if (!hasOfficialStoneStairs) {
  const ss = blocks263.find((b) => b.name === 'stone_stairs');
  if (ss) missing.push(ss);
}
let nextId = 343;
const appended = [];
for (const b of missing) {
  const name = b.name;
  const rowId = nextId++;
  const info = toolInfo(name);
  const material = materialFor(name);
  const sound = soundFor(name, material, info.tool);
  const loot = compactDrops(name);
  const shapeBoxes = shapeBoxesFor(name, b.minStateId, b.defaultState);
  const opacity = renderOpacity(b.defaultState);
  const displayName = lang['block.minecraft.' + name] || b.displayName || title(name);
  const row = {
    id: rowId,
    name,
    name263: name,
    displayName,
    block263Id: b.id,
    hardness: b.hardness,
    resistance: b.resistance,
    stackSize: b.stackSize,
    diggable: b.diggable !== false && b.hardness >= 0,
    material,
    transparent: b.transparent,
    emitLight: b.emitLight,
    filterLight: b.filterLight,
    opacity: opacity === null ? b.filterLight : opacity,
    boundingBox: b.boundingBox,
    defaultState: b.defaultState,
    minStateId: b.minStateId,
    maxStateId: b.maxStateId,
    state0: b.defaultState,
    states: Array.isArray(b.states) ? b.states : [],
    metaStates: metaStatesFor(b),
    tool: info.tool,
    harvestLevel: info.harvestLevel,
    harvestTools: info.harvestTools,
    harvestToolNames: info.harvestToolNames,
    sound,
    shapeBoxes,
    drops: loot.drops,
    noDrop: loot.noDrop,
    dropSelf: loot.dropSelf,
    silkSelf: loot.silkSelf,
  };
  appended.push(row);
}

const out = liveRows.concat(appended);
fs.writeFileSync(outFile, JSON.stringify(out));

const coveredByName = new Set(out.map((r) => r.name));
const missingAfter = blocks263.filter((b) => !coveredByName.has(b.name)).map((b) => b.name);
console.log(JSON.stringify({
  legacyRows: liveRows.length,
  appended: appended.length,
  totalRows: out.length,
  firstNewId: appended[0] && appended[0].id,
  lastNewId: appended[appended.length - 1] && appended[appended.length - 1].id,
  missing26_3Names: missingAfter.length,
  missingSample: missingAfter.slice(0, 10),
  bytes: fs.statSync(outFile).size,
  sample: appended[0],
}, null, 1));
