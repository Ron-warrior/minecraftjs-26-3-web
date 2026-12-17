// Build the live 26.3 recipe, processing and loot data tables.
//
// Source: external/vanilla263/derived (extracted from the official 26.3
// client jar) plus the live block/item id tables in app/data. Every 26.3
// name resolves to its direct live row id (new rows carry the full 26.3 item
// set), so recipes use the same numeric ids as the game.
//
// Outputs:
//   app/data/recipes263.json       shaped/shapeless/special crafting
//   app/data/cooking263.json       smelting/blasting/smoking/campfire
//   app/data/stonecutting263.json  stonecutting
//   app/data/smithing263.json      smithing transform + trim
//   app/data/loot263.json          raw block loot tables
//
// Run: node tools/build-data263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DERIVED = path.resolve(ROOT, '../external/vanilla263/derived');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const bare = (s) => String(s == null ? '' : s).replace(/^#/, '').replace(/^minecraft:/, '');

if (!fs.existsSync(path.join(DERIVED, 'recipes.json'))) {
  throw new Error('missing external/vanilla263/derived/recipes.json; run tools/extract-vanilla263.mjs first');
}

const items = readJson(path.join(ROOT, 'app/data/items.json'));
const blocks = readJson(path.join(ROOT, 'app/data/blocks.json'));
const recipesRaw = readJson(path.join(DERIVED, 'recipes.json')).recipes || [];
const itemTagsRaw = readJson(path.join(DERIVED, 'item_tags.json')).tags || {};
const blockTagsRaw = readJson(path.join(DERIVED, 'block_tags.json')).tags || {};
const lootRaw = readJson(path.join(DERIVED, 'loot_tables.json')).tables || {};

// ---- live name -> id map ---------------------------------------------------
// Prefer existing rows (which keep legacy ids for the 1.8 item names) and
// direct appended rows for every other 26.3 item name.
const itemIdByName = new Map();
for (const row of items) {
  if (!row || row.id === undefined || !row.name) continue;
  const n = bare(row.name);
  if (!itemIdByName.has(n)) itemIdByName.set(n, row.id | 0);
}
// Bare/full name aliases from block items (some legacy block rows have the
// same name and are expected to resolve as items too).
for (const row of blocks) {
  if (!row || row.id === undefined) continue;
  const n = bare(row.name263 || row.name);
  if (!n || itemIdByName.has(n)) continue;
  if (row.id < 256) itemIdByName.set(n, row.id | 0);
  else if (row.id <= 342) itemIdByName.set(n, row.id | 0);
  else itemIdByName.set(n, row.id + 2100);
}
// Item rows built for block items are authoritative where present.
const itemRowByName = new Map();
for (const row of items) if (row && row.name) itemRowByName.set(bare(row.name), row);
for (const [n, row] of itemRowByName) itemIdByName.set(n, row.id | 0);

function itemId(name) {
  const n = bare(name);
  const id = itemIdByName.get(n);
  return id === undefined ? null : id | 0;
}

// ---- tag expansion ---------------------------------------------------------
// Item recipes use item tags. Block loot tables use block tags; a tag may
// list the other kind of name, so resolve both and keep whichever names have
// a live item id.
const rawTags = new Map();
for (const [k, v] of Object.entries(itemTagsRaw)) rawTags.set(bare(k), { kind: 'item', values: v.values || [] });
for (const [k, v] of Object.entries(blockTagsRaw)) if (!rawTags.has(bare(k))) rawTags.set(bare(k), { kind: 'block', values: v.values || [] });

const tagCache = new Map();
function tagNames(name, seen = new Set()) {
  const k = bare(name);
  if (tagCache.has(k)) return tagCache.get(k);
  if (seen.has(k)) return new Set();
  seen.add(k);
  const out = new Set();
  const t = rawTags.get(k);
  if (t) {
    for (const raw of t.values) {
      const v = typeof raw === 'string' ? raw : (raw && raw.id) || '';
      if (!v) continue;
      if (v.startsWith('#')) for (const n of tagNames(v, seen)) out.add(n);
      else out.add(bare(v));
    }
  }
  seen.delete(k);
  tagCache.set(k, out);
  return out;
}

// Live ids for an ingredient reference. Tags become {ids, damage:-1}; single
// items become {id, damage:0}. Arrays are alternatives.
function idsForRef(ref, out = new Set()) {
  if (ref === null || ref === undefined) return out;
  if (Array.isArray(ref)) {
    for (const r of ref) idsForRef(r, out);
    return out;
  }
  if (typeof ref === 'string') {
    if (ref.startsWith('#')) {
      for (const n of tagNames(ref)) { const id = itemId(n); if (id !== null) out.add(id); }
    } else {
      const id = itemId(ref);
      if (id !== null) out.add(id);
    }
    return out;
  }
  if (typeof ref === 'object') {
    if (Array.isArray(ref.ids)) { for (const x of ref.ids) out.add(x | 0); return out; }
    if (typeof ref.item === 'string' || typeof ref.item === 'number') return idsForRef(ref.item, out);
    if (typeof ref.id === 'string' || typeof ref.id === 'number') return idsForRef(ref.id, out);
    if (ref.tag) return idsForRef('#minecraft:' + bare(ref.tag), out);
  }
  return out;
}

function craftIng(ref) {
  const ids = [...idsForRef(ref)];
  if (!ids.length) return null;
  if (ids.length === 1) return { id: ids[0], meta: -1 };
  return { ids, meta: -1 };
}

function serverRef(ref) {
  const ids = [...idsForRef(ref)];
  if (!ids.length) return null;
  if (ids.length === 1) return { id: ids[0], damage: 0 };
  return { ids, damage: -1 };
}

function resultObj(rawRes) {
  if (!rawRes) return null;
  const id = itemId(rawRes.id !== undefined ? rawRes.id : rawRes.item);
  if (id === null) return null;
  const count = rawRes.count !== undefined ? (rawRes.count | 0) : 1;
  return { id, count: Math.max(1, count), damage: (rawRes.damage | 0) || 0 };
}

// ---- recipes263 ------------------------------------------------------------
const crafting = [];
const cooking = { smelting: [], blasting: [], smoking: [], campfire: [] };
const stonecutting = [];
const smithing = { transform: [], trim: [] };
const unresolved = [];
let skipped = 0;

for (const rec of recipesRaw) {
  const type = bare(rec.type || '');
  const raw = rec.raw || {};
  if (type === 'crafting_shaped') {
    const key = {};
    let ok = true;
    for (const [ch, ref] of Object.entries(raw.key || {})) {
      const ing = craftIng(ref);
      if (!ing) { ok = false; break; }
      key[ch] = ing;
    }
    const result = resultObj(raw.result);
    if (!ok || !result) { unresolved.push(`shaped ${rec.id}`); continue; }
    crafting.push({
      id: rec.id, type: 'minecraft:crafting_shaped',
      group: raw.group || undefined, category: raw.category || undefined,
      pattern: raw.pattern, key, result,
    });
  } else if (type === 'crafting_shapeless') {
    const ingredients = [];
    let ok = true;
    for (const ref of raw.ingredients || []) {
      const ing = craftIng(ref);
      if (!ing) { ok = false; break; }
      ingredients.push(ing);
    }
    const result = resultObj(raw.result);
    if (!ok || !result) { unresolved.push(`shapeless ${rec.id}`); continue; }
    crafting.push({
      id: rec.id, type: 'minecraft:crafting_shapeless',
      group: raw.group || undefined, category: raw.category || undefined,
      ingredients, result,
    });
  } else if (type.startsWith('crafting')) {
    const e = { id: rec.id, type: 'minecraft:' + type };
    for (const k of ['group', 'category']) if (raw[k] !== undefined) e[k] = raw[k];
    if (raw.add_material_count_to_result) e.add_material_count_to_result = true;
    if (raw.material_count && typeof raw.material_count === 'object') e.material_count = raw.material_count;
    if (raw.result !== undefined) {
      const r = resultObj(raw.result);
      if (r) e.result = r;
      else e.result = raw.result || {};
    }
    for (const k of ['banner', 'target', 'shell', 'fuel', 'star', 'dye', 'trail', 'twinkle', 'map', 'source', 'input', 'back', 'front', 'left', 'right']) {
      if (raw[k] !== undefined) {
        const ing = craftIng(raw[k]);
        if (ing) e[k] = ing;
      }
    }
    // 'material' is used both as an ingredient name (transmute/dye/imbue/map/book) and as
    // the target material slot. All values are item/label names or tags.
    if (raw.material !== undefined) {
      const ing = craftIng(raw.material);
      if (ing) e.material = ing;
    }
    if (raw.shapes && typeof raw.shapes === 'object') {
      e.shapes = {};
      for (const [k, v] of Object.entries(raw.shapes)) {
        const ing = craftIng(v);
        if (ing) e.shapes[k] = ing;
      }
    }
    crafting.push(e);
  } else if (type === 'stonecutting') {
    const ingredient = serverRef(raw.ingredient);
    const result = resultObj(raw.result);
    if (!ingredient || !result) { unresolved.push(`stonecutting ${rec.id}`); continue; }
    stonecutting.push({ id: rec.id, type: 'minecraft:stonecutting', ingredient, result });
  } else if (['smelting', 'blasting', 'smoking', 'campfire_cooking'].includes(type)) {
    const ingredient = serverRef(raw.ingredient);
    const result = resultObj(raw.result);
    if (!ingredient || !result) { unresolved.push(`${type} ${rec.id}`); continue; }
    const kind = type === 'campfire_cooking' ? 'campfire' : type;
    cooking[kind].push({
      id: rec.id, type: 'minecraft:' + type, ingredient, result,
      cookingtime: raw.cookingtime !== undefined ? raw.cookingtime | 0 : (kind === 'smelting' ? 200 : 100),
      experience: Number.isFinite(raw.experience) ? raw.experience : 0,
      ...(raw.category ? { category: raw.category } : {}),
    });
  } else if (type === 'smithing_transform') {
    const template = serverRef(raw.template);
    const base = serverRef(raw.base);
    const addition = serverRef(raw.addition);
    const result = resultObj(raw.result);
    if (!template || !base || !addition || !result) { unresolved.push(`smithing_transform ${rec.id}`); continue; }
    smithing.transform.push({ id: rec.id, type: 'minecraft:smithing_transform', template, base, addition, result });
  } else if (type === 'smithing_trim') {
    const template = serverRef(raw.template);
    const base = serverRef(raw.base);
    const addition = serverRef(raw.addition);
    if (!template || !base || !addition) { unresolved.push(`smithing_trim ${rec.id}`); continue; }
    smithing.trim.push({
      id: rec.id, type: 'minecraft:smithing_trim', template, base, addition,
      pattern: raw.pattern || null,
    });
  } else {
    skipped++;
  }
}

const write = (name, value) => {
  fs.writeFileSync(path.join(ROOT, 'app/data', name), JSON.stringify(value));
};

const counts = {};
for (const r of crafting) counts[r.type] = (counts[r.type] || 0) + 1;

write('recipes263.json', {
  version: '26.3',
  source: 'official 26.3 client jar data/minecraft/recipe',
  count: crafting.length,
  counts,
  recipes: crafting,
});

write('cooking263.json', {
  version: '26.3',
  source: 'official 26.3 client jar data/minecraft/recipe',
  counts: Object.fromEntries(Object.entries(cooking).map(([k, v]) => [k, v.length])),
  smelting: cooking.smelting,
  blasting: cooking.blasting,
  smoking: cooking.smoking,
  campfire: cooking.campfire,
});

write('stonecutting263.json', {
  version: '26.3',
  source: 'official 26.3 client jar data/minecraft/recipe',
  count: stonecutting.length,
  recipes: stonecutting,
});

write('smithing263.json', {
  version: '26.3',
  source: 'official 26.3 client jar data/minecraft/recipe',
  transform: smithing.transform,
  trim: smithing.trim,
  counts: { transform: smithing.transform.length, trim: smithing.trim.length },
});

// Block loot tables, keyed by bare block name.
const blockLoot = {};
let blockLootCount = 0;
for (const [key, table] of Object.entries(lootRaw)) {
  if (!key.startsWith('blocks/')) continue;
  blockLoot[key.slice('blocks/'.length)] = table;
  blockLootCount++;
}
write('loot263.json', {
  version: '26.3',
  source: 'official 26.3 client jar data/minecraft/loot_table',
  blockCount: blockLootCount,
  tables: blockLoot,
});

const summary = {
  crafting: crafting.length,
  counts,
  cooking: Object.fromEntries(Object.entries(cooking).map(([k, v]) => [k, v.length])),
  stonecutting: stonecutting.length,
  smithing: { transform: smithing.transform.length, trim: smithing.trim.length },
  blockLootTables: blockLootCount,
  skippedRawRecipes: skipped,
  unresolved: unresolved.length,
  unresolvedSample: unresolved.slice(0, 10),
};
console.log(JSON.stringify(summary, null, 1));
if (unresolved.length) {
  console.error('Unresolved recipe ingredients: ' + unresolved.length);
  process.exit(1);
}
