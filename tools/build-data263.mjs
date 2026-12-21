// Build the live 26.3 recipe, processing and loot data tables.
//
// Sources:
//   external/vanilla263/client.jar            official 26.3 data/minecraft/recipe
//                                            and data/minecraft/loot_table/blocks
//   app/data/mc263-tags.json                 real 26.3 tags extracted from the
//                                            same jar (236 item tags, 300 block tags)
//   app/data/items.json, blocks.json         live engine id tables
//
// All recipe tags are resolved against the real 26.3 item tags only. There is
// no legacy tag fallback: an unknown tag fails the build.
//
// Outputs:
//   app/data/recipes263.json       shaped/shapeless/special crafting
//   app/data/cooking263.json       smelting/blasting/smoking/campfire
//   app/data/stonecutting263.json  stonecutting
//   app/data/smithing263.json      smithing transform + trim
//   app/data/loot263.json          raw block loot tables
//
// Run: node tools/build-data263.mjs [--check]
//   --check builds everything in memory and fails if any checked-in output
//   differs byte for byte (deterministic rebuild check; writes nothing).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHECK = process.argv.slice(2).includes('--check');
const JAR_PATH = path.join(ROOT, 'external/vanilla263/client.jar');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const bare = (s) => String(s == null ? '' : s).replace(/^#/, '').replace(/^minecraft:/, '');

// ---- minimal zip reader (central directory + local headers) ---------------
function readZipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip end-of-central-directory not found');
  const total = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let p = cdOffset;
  for (let n = 0; n < total; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory header at ' + p);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    entries.set(name, { method, compSize, localOff });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return {
    names: () => [...entries.keys()],
    has: (name) => entries.has(name),
    read(name) {
      const e = entries.get(name);
      if (!e) return null;
      const lo = e.localOff;
      if (buf.readUInt32LE(lo) !== 0x04034b50) throw new Error('bad local header for ' + name);
      const nl = buf.readUInt16LE(lo + 26);
      const el = buf.readUInt16LE(lo + 28);
      const start = lo + 30 + nl + el;
      const raw = buf.subarray(start, start + e.compSize);
      if (e.method === 0) return Buffer.from(raw);
      if (e.method === 8) return zlib.inflateRawSync(raw);
      throw new Error('unsupported zip method ' + e.method + ' for ' + name);
    },
  };
}

if (!fs.existsSync(JAR_PATH)) {
  throw new Error('missing external/vanilla263/client.jar; cannot read 26.3 recipes/loot tables');
}
const zip = readZipEntries(fs.readFileSync(JAR_PATH));
const items = readJson(path.join(ROOT, 'app/data/items.json'));
const blocks = readJson(path.join(ROOT, 'app/data/blocks.json'));
const TAGS = readJson(path.join(ROOT, 'app/data/mc263-tags.json')).tags || {};
if (!TAGS.item || Object.keys(TAGS.item).length !== 236) {
  throw new Error('mc263-tags.json: expected 236 real 26.3 item tags, got ' + Object.keys(TAGS.item || {}).length);
}
const recipesRaw = [];
for (const name of zip.names().sort()) {
  if (!name.startsWith('data/minecraft/recipe/') || !name.endsWith('.json')) continue;
  const id = name.slice('data/minecraft/recipe/'.length, -'.json'.length);
  const j = JSON.parse(zip.read(name).toString('utf8'));
  recipesRaw.push({ id, type: j.type, raw: j });
}
const lootRaw = {};
for (const name of zip.names().sort()) {
  if (!name.startsWith('data/minecraft/loot_table/blocks/') || !name.endsWith('.json')) continue;
  const key = 'blocks/' + name.slice('data/minecraft/loot_table/blocks/'.length, -'.json'.length);
  lootRaw[key] = JSON.parse(zip.read(name).toString('utf8'));
}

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
// Real 26.3 item tags only. values are raw entries (bare item names or nested
// #tag references); a recipe turning a #tag into live item ids uses this map.
const rawTags = new Map();
for (const [k, v] of Object.entries(TAGS.item)) rawTags.set(bare(k), v.values || []);
const unknownRecipeTags = [];

const tagCache = new Map();
function tagNames(name, seen = new Set()) {
  const k = bare(name);
  if (tagCache.has(k)) return tagCache.get(k);
  if (seen.has(k)) return new Set();
  seen.add(k);
  const out = new Set();
  const values = rawTags.get(k);
  if (!values) unknownRecipeTags.push(k);
  else {
    for (const raw of values) {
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

const outFiles = new Map();
const write = (name, value) => {
  outFiles.set(name, JSON.stringify(value));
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
  realItemTags: Object.keys(TAGS.item).length,
  recipeTagRefs: [...tagCache.keys()].filter((k) => Object.prototype.hasOwnProperty.call(TAGS.item, k)).length,
  unknownRecipeTags: [...new Set(unknownRecipeTags)],
};
if (unresolved.length || unknownRecipeTags.length) {
  console.error('Unresolved recipe ingredients: ' + unresolved.length + ', unknown recipe tags: ' + unknownRecipeTags.length);
  if (unknownRecipeTags.length) console.error('Unknown recipe tags: ' + [...new Set(unknownRecipeTags)].join(', '));
  process.exit(1);
}
if (CHECK) {
  const diffs = [];
  for (const [name, text] of outFiles) {
    const p = path.join(ROOT, 'app/data', name);
    if (!fs.existsSync(p) || fs.readFileSync(p, 'utf8') !== text) diffs.push(name);
  }
  if (diffs.length) {
    console.error('build-data263 --check: stale outputs: ' + diffs.join(', '));
    process.exit(1);
  }
  console.log(JSON.stringify({ ...summary, check: 'OK' }, null, 1));
} else {
  for (const [name, text] of outFiles) fs.writeFileSync(path.join(ROOT, 'app/data', name), text);
  console.log(JSON.stringify({ ...summary, wrote: [...outFiles.keys()] }, null, 1));
}
