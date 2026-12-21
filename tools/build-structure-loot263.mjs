// Build the real 26.3 structure/container loot table data from the official
// client jar (external/vanilla263/client.jar).
//
//   node tools/build-structure-loot263.mjs [--check]
//
// Includes every non-block, non-entity loot table in the jar: all chests/*
// (overworld, village, trial chambers), barrels/*, pots/*, dispensers/*,
// archaeology/*, spawners/*, gameplay/*, equipment/*, shearing/*, etc.
// No hand-coded pools: the evaluator (loot-structure263.js) rolls these real
// tables. Block tables stay in app/data/loot263.json and entity tables in
// app/data/mc263-loot.json.
//
// Output: app/data/mc263-structure-loot.json and the module-bundle wrapper
// app/js/local/vanilla26/structure-loot-data263.js (generated from the JSON).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const JAR_PATH = path.join(ROOT, 'external', 'vanilla263', 'client.jar');
const OUT_PATH = path.join(ROOT, 'app', 'data', 'mc263-structure-loot.json');
const WRAPPER_PATH = path.join(ROOT, 'app', 'js', 'local', 'vanilla26', 'structure-loot-data263.js');
const ITEMS_PATH = path.join(ROOT, 'app', 'data', 'items.json');
const BREWING_PATH = path.join(ROOT, 'app', 'data', 'brewing263.json');
const ENCH_PATH = path.join(ROOT, 'app', 'data', 'mc263-enchantments.json');
const TAGS_PATH = path.join(ROOT, 'app', 'data', 'mc263-tags.json');
const DEFAULTS_PATH = path.join(ROOT, 'app', 'data', 'mc263-item-defaults.json');

const CHECK = process.argv.includes('--check');
const PREFIX = 'data/minecraft/loot_table/';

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

const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

function readJson(p) { return JSON.parse(fs.readFileSync(p, 'utf8')); }

function wrapperText(data) {
  return '// Generated from app/data/mc263-structure-loot.json (tools/build-structure-loot263.mjs) — do not hand-edit.\n' +
    'export default ' + JSON.stringify(data) + ';\n';
}

function build() {
  if (!fs.existsSync(JAR_PATH)) return null;
  const zip = readZipEntries(fs.readFileSync(JAR_PATH));
  const tables = {};
  let skippedBlocks = 0, skippedEntities = 0;
  for (const name of zip.names().sort()) {
    if (!name.startsWith(PREFIX) || !name.endsWith('.json')) continue;
    const rel = name.slice(PREFIX.length, -5);
    if (rel.startsWith('blocks/')) { skippedBlocks++; continue; }
    if (rel.startsWith('entities/')) { skippedEntities++; continue; }
    tables[rel] = JSON.parse(zip.read(name).toString('utf8'));
  }

  // Real item registry: map every item name referenced by these tables to the
  // live repo item id (same order as LocalServer.itemId263ForDrop).
  const rows = readJson(ITEMS_PATH);
  const rowByName = new Map();
  const varByName = new Map();
  for (const r of rows) {
    if (!r) continue;
    if (r.name && !rowByName.has(bare(r.name))) rowByName.set(bare(r.name), r);
    for (const v of r.variations || []) {
      if (v && v.name263 && !varByName.has(bare(v.name263))) varByName.set(bare(v.name263), { r, v });
    }
  }
  const itemNames = new Set();
  const walk = (o) => {
    if (Array.isArray(o)) { for (const v of o) walk(v); return; }
    if (!o || typeof o !== 'object') return;
    if (o.type === 'minecraft:item' && typeof o.name === 'string') itemNames.add(bare(o.name));
    for (const v of Object.values(o)) walk(v);
  };
  for (const t of Object.values(tables)) walk(t);
  // Modifier outputs that are not themselves written as item entries.
  itemNames.add('filled_map');
  itemNames.add('enchanted_book');

  const defaultsPath = DEFAULTS_PATH;
  const maxDamageByName = new Map();
  const enchantableByName = new Map();
  if (fs.existsSync(defaultsPath)) {
    for (const d of readJson(defaultsPath).items || []) {
      const md = d && d.defaults && d.defaults.max_damage;
      if (d && d.name && Number.isFinite(md) && md > 0) maxDamageByName.set(bare(d.name), md | 0);
      const ev = d && d.defaults && d.defaults.enchantable && d.defaults.enchantable.value;
      if (d && d.name && Number.isFinite(ev) && ev > 0) enchantableByName.set(bare(d.name), ev | 0);
    }
  }
  const items = {};
  const unresolved = [];
  for (const n of [...itemNames].sort()) {
    const md = maxDamageByName.get(n) || (maxDamageByName.get(n.replace(/^wooden_/, 'wood_')) || 0) | 0;
    const ev = enchantableByName.get(n) || (enchantableByName.get(n.replace(/^wooden_/, 'wood_')) || 0) | 0;
    const r = rowByName.get(n);
    if (r) {
      const o = { id: r.id | 0, damage: 0, stackSize: r.stackSize || 64 };
      if (md) o.maxDamage = md;
      if (ev) o.enchantable = ev;
      items[n] = o;
      continue;
    }
    const v = varByName.get(n);
    if (v) {
      const o = { id: v.r.id | 0, damage: v.v.metadata | 0, stackSize: v.r.stackSize || 64 };
      if (md) o.maxDamage = md;
      if (ev) o.enchantable = ev;
      items[n] = o;
      continue;
    }
    unresolved.push(n);
  }
  if (unresolved.length) throw new Error('unresolved item names: ' + unresolved.join(', '));

  // Potion payloads (the engine models potions with legacy ids + 1.8 damage
  // values; brewing263.json carries the official potion -> damage table).
  const brew = readJson(BREWING_PATH);
  const potions = {};
  for (const [k, v] of Object.entries(brew.potions || {})) {
    potions[k] = { damage: v.damage | 0, effects: v.effects || [] };
  }

  // Enchantments: repo numeric ids (classic 1.8 ids + stable 70+ ids) plus the
  // real 26.3 definition fields used by EnchantmentHelper.selectEnchantment
  // (min/max cost, supported/primary item holder sets, exclusive set).
  const ench = readJson(ENCH_PATH);
  const enchantments = {};
  for (const e of ench.enchantments || []) {
    const id = ench.ids && ench.ids[e.name] !== undefined ? ench.ids[e.name] : e.id;
    enchantments[e.name] = {
      id: id | 0,
      maxLevel: e.maxLevel || 1,
      weight: e.weight || 1,
      minCost: e.minCost || { base: 1, per: 0 },
      maxCost: e.maxCost || { base: 1, per: 0 },
      supportedItems: e.supportedItems || null,
      primaryItems: e.primaryItems || null,
      exclusiveMembers: Array.isArray(e.exclusiveMembers) ? e.exclusiveMembers.slice() : [],
    };
  }

  // Enchantment tags used by options (e.g. #minecraft:on_random_loot) and
  // item tags for set_instrument options (#minecraft:regular_goat_horns) and
  // enchantment supported/primary item holder sets.
  const tagSrc = readJson(TAGS_PATH).tags || {};
  const enchantTags = {};
  const onRandom = tagSrc.enchantment && tagSrc.enchantment.on_random_loot;
  if (onRandom && Array.isArray(onRandom.resolved)) enchantTags.on_random_loot = onRandom.resolved.slice();
  const itemTags = {};
  const neededItemTags = new Set();
  for (const e of Object.values(enchantments)) {
    for (const spec of [e.supportedItems, e.primaryItems]) {
      const seen = new Set();
      const collect = (v) => {
        if (typeof v === 'string') {
          if (v.startsWith('#minecraft:')) neededItemTags.add(bare(v.slice(1)));
        } else if (Array.isArray(v)) v.forEach(collect);
        else if (v && typeof v === 'object') {
          for (const k of ['id', 'values', 'value']) if (v[k] !== undefined) collect(v[k]);
        }
      };
      if (!seen.has(spec)) collect(spec);
    }
  }
  for (const t of [...neededItemTags].sort()) {
    const row = tagSrc.item && tagSrc.item[t];
    if (row && Array.isArray(row.resolved)) itemTags[t] = row.resolved.slice();
  }
  const instrumentTags = {};
  const goatTagPath = 'data/minecraft/tags/instrument/regular_goat_horns.json';
  if (zip.names().includes(goatTagPath)) {
    const vals = (JSON.parse(zip.read(goatTagPath).toString('utf8')).values || []).map(bare);
    instrumentTags.regular_goat_horns = vals;
  }
  if (!enchantTags.on_random_loot) {
    // Fallback: derive from the jar enchantment tag.
    const p = 'data/minecraft/tags/enchantment/on_random_loot.json';
    if (zip.names().includes(p)) {
      const vals = (JSON.parse(zip.read(p).toString('utf8')).values || []).map(bare);
      enchantTags.on_random_loot = vals.filter((x) => enchantments[x]);
    }
  }

  return {
    version: '26.3',
    source: 'official 26.3 client jar data/minecraft/loot_table (non-block, non-entity tables)',
    count: Object.keys(tables).length,
    skippedBlockTables: skippedBlocks,
    skippedEntityTables: skippedEntities,
    tables,
    items,
    potions,
    enchantments,
    enchantTags,
    itemTags,
    instrumentTags,
  };
}

if (CHECK) {
  if (!fs.existsSync(OUT_PATH)) { console.error('missing ' + OUT_PATH); process.exit(1); }
  let cur;
  try { cur = readJson(OUT_PATH); } catch (e) { console.error('bad json: ' + e.message); process.exit(1); }
  if (!fs.existsSync(WRAPPER_PATH)) { console.error('missing ' + WRAPPER_PATH); process.exit(1); }
  const wrapperNow = fs.readFileSync(WRAPPER_PATH, 'utf8');
  if (wrapperNow !== wrapperText(cur)) {
    console.error('structure loot 263 wrapper is stale; run node tools/build-structure-loot263.mjs');
    process.exit(1);
  }
  if (!fs.existsSync(JAR_PATH)) {
    console.log('structure loot 263 check: jar absent, existing files have ' + (cur.count || Object.keys(cur.tables || {}).length) + ' tables (not rebuilt)');
    process.exit(cur.tables && cur.count ? 0 : 1);
  }
  const next = JSON.stringify(build());
  const now = JSON.stringify(cur);
  if (next !== now) { console.error('structure loot 263 data is stale; run node tools/build-structure-loot263.mjs'); process.exit(1); }
  console.log('structure loot 263 check: in sync (' + cur.count + ' tables, JSON + wrapper)');
  process.exit(0);
}

const data = build();
if (!data) { console.error('missing ' + JAR_PATH); process.exit(1); }
fs.writeFileSync(OUT_PATH, JSON.stringify(data));
fs.writeFileSync(WRAPPER_PATH, wrapperText(data));
console.log('wrote ' + path.relative(ROOT, OUT_PATH) + ': ' + data.count + ' tables, ' + Object.keys(data.items).length + ' items, ' + Object.keys(data.potions).length + ' potions, ' + Object.keys(data.enchantments).length + ' enchantments, ' + fs.statSync(OUT_PATH).size + ' bytes');
console.log('wrote ' + path.relative(ROOT, WRAPPER_PATH) + ': ' + fs.statSync(WRAPPER_PATH).size + ' bytes');
