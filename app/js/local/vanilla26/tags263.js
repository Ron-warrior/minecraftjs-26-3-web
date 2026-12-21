// vanilla26/tags263.js — pure 26.3 tag + data-component lookups.
//
// Reads the generated tables in tags263-data.js (built from the official 26.3
// client jar by tools/build-tags263.mjs). No DOM, no fetch, no shared state:
// the core client, the singleplayer server module and Node tests can all
// import it.
//
// Families: all 20 tag registries in the 26.3 client jar, including the five
// core gameplay families (item, block, entity_type, enchantment, damage_type)
// plus banner_pattern, dialog, fluid, game_event, instrument, painting_variant,
// point_of_interest_type, potion, timeline, villager_trade and the five worldgen
// registries (worldgen/biome, feature, flat_level_generator_preset, structure,
// world_preset). Tag
// keys and values are bare resource names ("planks", "oak_planks"); nested
// "#tag" references in the raw registry are expanded once and cached here (the
// same flattened "vanilla tag table" that mc263-tags.json stores).
import DATA from './tags263-data.js';

export const TAG_FAMILIES = Object.freeze([
  'banner_pattern', 'block', 'damage_type', 'dialog', 'enchantment',
  'entity_type', 'fluid', 'game_event', 'instrument', 'item',
  'painting_variant', 'point_of_interest_type', 'potion', 'timeline',
  'villager_trade', 'worldgen/biome', 'worldgen/feature',
  'worldgen/flat_level_generator_preset', 'worldgen/structure',
  'worldgen/world_preset',
]);

/** Strip a "minecraft:" namespace and a leading "#" tag marker. */
export function bare263Tag(name) {
  return String(name == null ? '' : name).replace(/^#/, '').replace(/^minecraft:/, '');
}

const RESOLVED = new Map();
function familyRaw(family) {
  return (DATA.tags && DATA.tags[family]) || {};
}
function familyResolved(family) {
  let m = RESOLVED.get(family);
  if (m) return m;
  m = new Map();
  const raw = familyRaw(family);
  const visiting = new Set();
  const resolve = (key) => {
    if (m.has(key)) return m.get(key);
    if (visiting.has(key) || !(key in raw)) return [];
    visiting.add(key);
    const out = [];
    const seen = new Set();
    for (const entry of raw[key]) {
      const id = typeof entry === 'string' ? entry : entry && entry.id;
      if (!id) continue;
      if (id.startsWith('#')) {
        for (const v of resolve(bare263Tag(id))) if (!seen.has(v)) { seen.add(v); out.push(v); }
      } else if (!seen.has(id)) { seen.add(id); out.push(id); }
    }
    visiting.delete(key);
    m.set(key, out);
    return out;
  };
  for (const key of Object.keys(raw)) resolve(key);
  RESOLVED.set(family, m);
  return m;
}

/** All tag names of a family (sorted, as extracted from the jar). */
export function listTags263(family) {
  return Object.keys(familyRaw(family)).sort();
}

/** Flattened values of one tag (nested tags expanded). Empty for unknown tags. */
export function tag263(family, name) {
  return familyResolved(family).get(bare263Tag(name)) || EMPTY;
}
const EMPTY = Object.freeze([]);

const SETS = new Map();
/** Set form of tag263(). Do not mutate the returned Set. */
export function tagSet263(family, name) {
  const key = family + ':' + bare263Tag(name);
  let s = SETS.get(key);
  if (!s) { s = new Set(tag263(family, name)); SETS.set(key, s); }
  return s;
}

/** True when `value` (bare or namespaced id) is in the resolved tag. */
export function hasTag263(family, name, value) {
  return tagSet263(family, name).has(bare263Tag(value));
}

const REVERSE = new Map();
/** Sorted tag names of `family` whose resolved values contain `value`. */
export function tagsOf263(family, value) {
  let m = REVERSE.get(family);
  if (!m) {
    m = new Map();
    for (const t of listTags263(family)) {
      for (const v of tag263(family, t)) {
        let a = m.get(v);
        if (!a) { a = []; m.set(v, a); }
        a.push(t);
      }
    }
    REVERSE.set(family, m);
  }
  return m.get(bare263Tag(value)) || EMPTY;
}

export function hasAnyTag263(family, value, tags) {
  const own = new Set(tagsOf263(family, value));
  for (const t of tags || []) if (own.has(bare263Tag(t))) return true;
  return false;
}

/** Tag counts per family (the vanilla tag registry size). */
export function tagCounts263() {
  const out = {};
  for (const f of TAG_FAMILIES) out[f] = listTags263(f).length;
  return out;
}

// ---- item data components (cooking fuel, food, enchantable, repairable, tool)

export function fuelInfo263(name) {
  return (DATA.fuel && DATA.fuel[bare263Tag(name)]) || null;
}
/** Furnace burn ticks for an item name. `fast` picks a blast furnace / smoker. */
export function fuelBurnTime263(name, fast = false) {
  const f = fuelInfo263(name);
  if (!f) return 0;
  return (fast ? f.fastBurnTime : f.burnTime) | 0;
}
export function isFuel263(name) { return !!fuelInfo263(name); }
export function fuelNames263() { return Object.keys(DATA.fuel || {}).sort(); }

export function foodInfo263(name) {
  return (DATA.foods && DATA.foods[bare263Tag(name)]) || null;
}
export function foodNames263() { return Object.keys(DATA.foods || {}).sort(); }
/** Real 26.3 villager_food component nutrition for an item name (0 = not villager food). */
export function villagerFood263(name) {
  return (DATA.villagerFood && DATA.villagerFood[bare263Tag(name)]) | 0;
}
/** Item names carrying the 26.3 villager_food component (bread, carrot, potato, beetroot). */
export function villagerFoodNames263() { return Object.keys(DATA.villagerFood || {}).sort(); }

export function itemDefaults263(name) {
  return (DATA.itemDefaults && DATA.itemDefaults[bare263Tag(name)]) || null;
}
export function itemEnchantability263(name) {
  const d = itemDefaults263(name);
  return d && typeof d.enchantable === 'number' ? d.enchantable : 0;
}

/** Item names that repair `name` through the 26.3 repairable component. */
export function repairItems263(name) {
  const d = itemDefaults263(name);
  const spec = d && d.repairable;
  if (!spec) return [];
  if (typeof spec === 'string' && spec.startsWith('#')) return tag263('item', spec.slice(1)).slice();
  const n = bare263Tag(spec);
  return n ? [n] : [];
}
export function canRepairWith263(itemName, materialName) {
  return repairItems263(itemName).includes(bare263Tag(materialName));
}

/** Raw 26.3 tool component ({ rules, damage_per_block, ... }) or null. */
export function toolComponent263(itemName) {
  const d = itemDefaults263(itemName);
  return d && d.tool ? d.tool : null;
}

function blockRuleMatches263(spec, blockName) {
  const b = bare263Tag(blockName);
  if (!b || !spec) return false;
  const s = String(spec);
  if (s.startsWith('#')) return hasTag263('block', s.slice(1), b);
  return bare263Tag(s) === b;
}

/**
 * Evaluate an item's 26.3 tool rules against a block name, first match wins.
 * Returns { speed, correctForDrops } or null when no rule matches.
 * speed defaults to 1.0 and correctForDrops to false when a matching rule
 * omits the field (vanilla Tool.Rule defaults).
 */
export function toolRuleFor263(itemName, blockName) {
  const tool = toolComponent263(itemName);
  if (!tool || !Array.isArray(tool.rules)) return null;
  for (const rule of tool.rules) {
    if (!rule) continue;
    if (!blockRuleMatches263(rule.blocks, blockName)) continue;
    return {
      speed: Number.isFinite(rule.speed) ? rule.speed : 1,
      correctForDrops: rule.correct_for_drops === true,
    };
  }
  return null;
}

/** Does `itemName`'s 26.3 tool component have any rule for a block mined with `kind`? */
export function toolHasTagRule263(itemName, kind) {
  const tool = toolComponent263(itemName);
  if (!tool || !Array.isArray(tool.rules)) return false;
  const t = 'mineable/' + bare263Tag(kind);
  return tool.rules.some((r) => r && typeof r.blocks === 'string' && r.blocks.startsWith('#') && bare263Tag(r.blocks.slice(1)) === t);
}

// ---- enchantments ----------------------------------------------------------

const ENCH_BY_NAME = new Map((DATA.enchantments || []).map((e) => [e.name, e]));
const ENCH_BY_ID = new Map((DATA.enchantments || []).map((e) => [e.id, e]));

export function enchantments263() { return DATA.enchantments || []; }
export function enchantment263(nameOrId) {
  if (typeof nameOrId === 'number') return ENCH_BY_ID.get(nameOrId) || null;
  const n = bare263Tag(nameOrId);
  return ENCH_BY_NAME.get(n) || ENCH_BY_ID.get(Number(n)) || null;
}
export function enchantmentId263(name) {
  const e = ENCH_BY_NAME.get(bare263Tag(name));
  return e ? e.id : null;
}
export function enchantmentsInTag263(tag) {
  const set = tagSet263('enchantment', tag);
  return (DATA.enchantments || []).filter((e) => set.has(e.name));
}
/** True when two enchantments are in the same exclusive_set tag. */
export function enchantsExclusive263(a, b) {
  const A = enchantment263(a), B = enchantment263(b);
  if (!A || !B) return false;
  return A.exclusiveMembers.includes(B.name) || B.exclusiveMembers.includes(A.name);
}
/** Level cost window (min or max) of an enchantment at a level. */
export function enchantmentCost263(nameOrId, level, max = false) {
  const e = enchantment263(nameOrId);
  if (!e) return 0;
  const c = max ? e.maxCost : e.minCost;
  return c.base + c.per * Math.max(0, (level | 0) - 1);
}
/** Does the enchantment's supported_items spec accept this item name? */
export function enchantmentSupports263(nameOrId, itemName) {
  const e = enchantment263(nameOrId);
  if (!e || !e.supportedItems) return false;
  const s = e.supportedItems;
  if (s.startsWith('#')) return hasTag263('item', s.slice(1), itemName);
  return bare263Tag(s) === bare263Tag(itemName);
}
/** Does the enchantment's primary_items spec accept this item name? */
export function enchantmentPrimary263(nameOrId, itemName) {
  const e = enchantment263(nameOrId);
  if (!e) return false;
  if (!e.primaryItems) return false;
  const s = e.primaryItems;
  if (s.startsWith('#')) return hasTag263('item', s.slice(1), itemName);
  return bare263Tag(s) === bare263Tag(itemName);
}

// ---- damage types ----------------------------------------------------------

export function damageOrder263() { return DATA.damageOrder || []; }
export function damageType263(name) {
  return (DATA.damageTypes && DATA.damageTypes[bare263Tag(name)]) || null;
}

// ---- summary table (for tests and docs) -----------------------------------

export function tagTableSummary263() {
  const out = {};
  for (const fam of TAG_FAMILIES) {
    const raw = familyRaw(fam);
    const tags = Object.keys(raw);
    let entries = 0, resolved = 0, nested = 0, empty = 0;
    for (const t of tags) {
      const r = raw[t];
      if (!r.length) empty++;
      entries += r.length;
      for (const e of r) { const id = typeof e === 'string' ? e : e && e.id; if (id && id.startsWith('#')) nested++; }
      resolved += tag263(fam, t).length;
    }
    out[fam] = { tags: tags.length, entries, resolved, nested, empty };
  }
  return out;
}

export default {
  TAG_FAMILIES, bare263Tag, listTags263, tag263, tagSet263, hasTag263, tagsOf263, hasAnyTag263,
  tagCounts263, tagTableSummary263,
  fuelInfo263, fuelBurnTime263, isFuel263, fuelNames263, foodInfo263, foodNames263,
  villagerFood263, villagerFoodNames263, itemDefaults263, itemEnchantability263,
  repairItems263, canRepairWith263, toolComponent263, toolRuleFor263, toolHasTagRule263,
  enchantments263, enchantment263, enchantmentId263, enchantmentsInTag263, enchantsExclusive263,
  enchantmentCost263, enchantmentSupports263, enchantmentPrimary263,
  damageOrder263, damageType263,
};
