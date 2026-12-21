// build-tags263.mjs — extract the real 26.3 tag registries and the data-driven
// enchantment / damage-type / fuel / food tables from the official 26.3 client
// jar (external/vanilla263/client.jar).
//
// Source of truth:
//   data/minecraft/tags/<registry>/*.json     all 20 tag registries in the jar
//     (883 tag files): item 236, block 300, entity_type 49, enchantment 22,
//     damage_type 36, banner_pattern 11, dialog 2, fluid 10, game_event 5,
//     instrument 3, painting_variant 1, point_of_interest_type 3, potion 5,
//     timeline 4, villager_trade 73, worldgen/biome 86, worldgen/feature 1,
//     worldgen/flat_level_generator_preset 1, worldgen/structure 33,
//     worldgen/world_preset 2
//   data/minecraft/enchantment/*.json         43 data-driven enchantments
//   data/minecraft/damage_type/*.json         51 damage types
//   data/minecraft/context_int_provider/cooking/*.json
//   data/minecraft/context_float_provider/cooking/*.json
//   app/data/mc263-item-defaults.json         cooking_fuel / food / consumable /
//                                             enchantable / repairable / tool
//                                             item data components (checked in)
//
// The "vanilla tag table" is the flattened resolved value list for every tag
// (nested #tag references expanded), stored beside the raw values in
// mc263-tags.json. Tag keys are resource names; this build does not store
// Mojang's numeric tag registry ids (the client jar does not ship the data
// generator's registries.json).
//
// Outputs (deterministic, sorted):
//   app/data/mc263-tags.json
//   app/data/mc263-enchantments.json
//   app/data/mc263-damage-types.json
//   app/js/local/vanilla26/tags263-data.js
//
// Usage: node tools/build-tags263.mjs [--check]
// When the client jar is absent (CI), --check skips the jar comparison and
// only checks that the checked-in outputs exist and parse.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const JAR_PATH = path.join(ROOT, 'external', 'vanilla263', 'client.jar');
const DEFAULTS_FILE = path.join(ROOT, 'app', 'data', 'mc263-item-defaults.json');
const ITEMS_FILE = path.join(ROOT, 'app', 'data', 'mc263-items.json');
const BLOCKS_FILE = path.join(ROOT, 'app', 'data', 'mc263-blocks.json');
const ENTITIES_FILE = path.join(ROOT, 'app', 'data', 'mc263-entities.json');
const TAGS_JSON = path.join(ROOT, 'app', 'data', 'mc263-tags.json');
const ENCH_JSON = path.join(ROOT, 'app', 'data', 'mc263-enchantments.json');
const DMG_JSON = path.join(ROOT, 'app', 'data', 'mc263-damage-types.json');
const JS_OUT = path.join(ROOT, 'app', 'js', 'local', 'vanilla26', 'tags263-data.js');

const CHECK = process.argv.slice(2).includes('--check');
const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const stable = (o) => {
  if (Array.isArray(o)) return o.map(stable);
  if (o && typeof o === 'object') {
    const out = {};
    for (const k of Object.keys(o).sort()) out[k] = stable(o[k]);
    return out;
  }
  return o;
};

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

// A tag entry list is normalised to bare ids: "minecraft:oak_planks" -> "oak_planks",
// "#minecraft:planks" -> "#planks". An entry with required:false keeps its object
// form so the resolver can tell optional references apart.
function normTagEntry(raw) {
  if (typeof raw === 'string') {
    const s = raw.startsWith('#') ? '#' + bare(raw.slice(1)) : bare(raw);
    return s;
  }
  if (raw && typeof raw === 'object' && typeof raw.id === 'string') {
    const id = raw.id.startsWith('#') ? '#' + bare(raw.id.slice(1)) : bare(raw.id);
    if (raw.required === false) return { id, required: false };
    return id;
  }
  return null;
}

function parseTagFamily(zip, family) {
  const prefix = 'data/minecraft/tags/' + family + '/';
  const out = {};
  for (const name of zip.names()) {
    if (!name.startsWith(prefix) || !name.endsWith('.json')) continue;
    const key = name.slice(prefix.length, -'.json'.length);
    const j = JSON.parse(zip.read(name).toString('utf8'));
    const values = [];
    for (const raw of (j.values || [])) {
      const v = normTagEntry(raw);
      if (v !== null) values.push(v);
    }
    out[key] = values;
  }
  return out;
}

function resolveTags(raw, family, unknown, missingRefs) {
  const cache = new Map();
  const visiting = new Set();
  function resolve(key) {
    if (cache.has(key)) return cache.get(key);
    if (visiting.has(key)) { missingRefs.push(family + ':' + key + ' (cycle)'); return []; }
    if (!(key in raw)) { missingRefs.push(family + ':' + key); return []; }
    visiting.add(key);
    const out = [];
    const seen = new Set();
    for (const v of raw[key]) {
      const id = typeof v === 'string' ? v : v && v.id;
      if (!id) continue;
      if (id.startsWith('#')) {
        for (const x of resolve(id.slice(1))) if (!seen.has(x)) { seen.add(x); out.push(x); }
      } else if (!seen.has(id)) {
        seen.add(id); out.push(id);
      }
    }
    visiting.delete(key);
    cache.set(key, out);
    return out;
  }
  const table = {};
  for (const key of Object.keys(raw).sort()) table[key] = resolve(key);
  // Check every direct leaf against the checked-in registry for this family.
  const known = unknown.known;
  for (const key of Object.keys(raw)) {
    for (const v of raw[key]) {
      const id = typeof v === 'string' ? v : v && v.id;
      if (id && !id.startsWith('#') && known && !known.has(id)) unknown.entries.add(family + ':' + id);
    }
  }
  return table;
}

// ---- enchantment table -----------------------------------------------------
// Internal numeric enchantment ids used in this engine's NBT / window clues.
// The 25 classic enchantments keep their 1.8 numeric ids so old worlds, saves
// and the legacy tooltip keep working. The 18 post-1.8 enchantments get stable
// ids from 70 (sorted by name) beside SPECTRAL_ENCH_ID = 200.
const CLASSIC_ENCH_IDS = {
  protection: 0, fire_protection: 1, feather_falling: 2, blast_protection: 3,
  projectile_protection: 4, respiration: 5, aqua_affinity: 6, thorns: 7,
  depth_strider: 8, sharpness: 16, smite: 17, bane_of_arthropods: 18,
  knockback: 19, fire_aspect: 20, looting: 21, efficiency: 32, silk_touch: 33,
  unbreaking: 34, fortune: 35, power: 48, punch: 49, flame: 50, infinity: 51,
  luck_of_the_sea: 61, lure: 62,
};
function levelCost(v, fallback) {
  if (v && typeof v === 'object') return { base: v.base ?? 0, per: v.per_level_above_first ?? 0 };
  if (typeof v === 'number') return { base: v, per: 0 };
  return fallback;
}
function buildEnchantments(zip, enchTagsTable) {
  const prefix = 'data/minecraft/enchantment/';
  const list = [];
  for (const name of zip.names()) {
    if (!name.startsWith(prefix) || !name.endsWith('.json')) continue;
    const key = name.slice(prefix.length, -'.json'.length);
    if (key.includes('/')) continue;
    const j = JSON.parse(zip.read(name).toString('utf8'));
    list.push({
      name: key,
      description: j.description || null,
      maxLevel: j.max_level ?? 1,
      weight: j.weight ?? 1,
      anvilCost: j.anvil_cost ?? 1,
      minCost: levelCost(j.min_cost, { base: 1, per: 0 }),
      maxCost: levelCost(j.max_cost, { base: 1, per: 0 }),
      slots: Array.isArray(j.slots) ? j.slots.slice() : [],
      supportedItems: j.supported_items || null,
      primaryItems: j.primary_items || null,
      exclusiveSet: j.exclusive_set || null,
      effects: j.effects || {},
    });
  }
  const fresh = list.filter((e) => CLASSIC_ENCH_IDS[e.name] === undefined).map((e) => e.name).sort();
  const ids = { ...CLASSIC_ENCH_IDS };
  fresh.forEach((n, i) => { ids[n] = 70 + i; });
  const newIds = {};
  for (const e of list) newIds[e.name] = ids[e.name];
  const rows = list.map((e) => {
    const excl = e.exclusiveSet
      ? (e.exclusiveSet.startsWith('#') ? (enchTagsTable[bare(e.exclusiveSet.slice(1))] || []).slice() : [bare(e.exclusiveSet)])
      : [];
    return { ...e, id: ids[e.name], exclusiveMembers: excl };
  }).sort((a, b) => a.id - b.id);
  return { ids: newIds, rows, fresh };
}

// ---- damage types ----------------------------------------------------------
function buildDamageTypes(zip) {
  const prefix = 'data/minecraft/damage_type/';
  const types = {};
  for (const name of zip.names()) {
    if (!name.startsWith(prefix) || !name.endsWith('.json')) continue;
    const key = name.slice(prefix.length, -'.json'.length);
    if (key.includes('/')) continue;
    const j = JSON.parse(zip.read(name).toString('utf8'));
    types[key] = {
      exhaustion: typeof j.exhaustion === 'number' ? j.exhaustion : 0,
      messageId: j.message_id ?? key,
      scaling: j.scaling || 'when_caused_by_living_non_player',
      deathMessageType: j.death_message_type ?? 'default',
      effects: j.effects ?? 'hurt',
    };
  }
  return { order: Object.keys(types).sort(), types };
}

// ---- cooking fuel / food from item defaults + context providers ------------
function evalIntProvider(j, defs, fast) {
  if (typeof j === 'number') return j;
  if (typeof j === 'string') {
    const key = bare(j);
    const d = defs[key];
    if (d === undefined) throw new Error('unknown int provider ' + j);
    return evalIntProvider(d, defs, fast);
  }
  if (j && typeof j === 'object') {
    if (j.type === 'minecraft:div') {
      const l = evalIntProvider(j.left, defs, fast);
      const r = evalIntProvider(j.right, defs, fast);
      return Math.trunc(l / r);
    }
    if (j.type === 'minecraft:conditional') {
      const cond = bare(j.condition);
      const pick = /fast_cooking/.test(cond) ? (fast ? j.on_true : j.on_false) : (fast ? j.on_false : j.on_true);
      return evalIntProvider(pick, defs, fast);
    }
  }
  throw new Error('unsupported int provider ' + JSON.stringify(j));
}
function evalFloatProvider(j, defs, fast) {
  if (typeof j === 'number') return j;
  if (typeof j === 'string') {
    const key = bare(j);
    const d = defs[key];
    if (d === undefined) throw new Error('unknown float provider ' + j);
    return evalFloatProvider(d, defs, fast);
  }
  if (j && typeof j === 'object' && j.type === 'minecraft:conditional') {
    const cond = bare(j.condition);
    const pick = /fast_cooking/.test(cond) ? (fast ? j.on_true : j.on_false) : (fast ? j.on_false : j.on_true);
    return evalFloatProvider(pick, defs, fast);
  }
  throw new Error('unsupported float provider ' + JSON.stringify(j));
}
function buildFuelAndFood(zip, defaults) {
  const intDefs = {};
  const floatDefs = {};
  const iPrefix = 'data/minecraft/context_int_provider/cooking/';
  const fPrefix = 'data/minecraft/context_float_provider/cooking/';
  for (const name of zip.names()) {
    if (name.startsWith(iPrefix) && name.endsWith('.json')) intDefs['cooking/' + name.slice(iPrefix.length, -5)] = JSON.parse(zip.read(name).toString('utf8'));
    if (name.startsWith(fPrefix) && name.endsWith('.json')) floatDefs['cooking/' + name.slice(fPrefix.length, -5)] = JSON.parse(zip.read(name).toString('utf8'));
  }
  const fuel = {};
  const foods = {};
  const itemDefaults = {};
  const villagerFood = {};
  for (const row of defaults.items || []) {
    const d = row.defaults || {};
    if (d.cooking_fuel) {
      const b = bare(d.cooking_fuel.burn_time);
      const sm = bare(d.cooking_fuel.speed_multiplier || 'cooking/speed_default');
      fuel[row.name] = {
        burnTime: evalIntProvider(b, intDefs, false),
        fastBurnTime: evalIntProvider(b, intDefs, true),
        speed: evalFloatProvider(sm, floatDefs, false),
        fastSpeed: evalFloatProvider(sm, floatDefs, true),
      };
    }
    if (d.food) {
      const f = d.food;
      const c = d.consumable || {};
      const food = {
        nutrition: f.nutrition ?? 0,
        saturation: f.saturation ?? 0,
        canAlwaysEat: !!(f.canAlwaysEat ?? f.can_always_eat),
        consumeSeconds: typeof c.consume_seconds === 'number' ? c.consume_seconds : 1.6,
      };
      if (Array.isArray(c.on_consume_effects) && c.on_consume_effects.length) food.effects = c.on_consume_effects;
      foods[row.name] = food;
    }
    if (d.villager_food && typeof d.villager_food.nutrition === 'number') {
      villagerFood[row.name] = d.villager_food.nutrition | 0;
    }
    const extra = {};
    if (d.enchantable && typeof d.enchantable.value === 'number') extra.enchantable = d.enchantable.value;
    if (d.repairable && d.repairable.items) extra.repairable = d.repairable.items;
    if (d.tool && typeof d.tool === 'object') extra.tool = d.tool;
    if (d.use_effects && (d.use_effects.can_sprint !== undefined || d.use_effects.can_always_eat !== undefined)) extra.useEffects = d.use_effects;
    if (Object.keys(extra).length) itemDefaults[row.name] = extra;
  }
  return { fuel, foods, itemDefaults, villagerFood };
}

// ---- main ------------------------------------------------------------------
function fail(msg) { console.error(msg); process.exit(1); }

const hasJar = fs.existsSync(JAR_PATH);
if (CHECK) {
  const missing = [TAGS_JSON, ENCH_JSON, DMG_JSON, JS_OUT].filter((p) => !fs.existsSync(p));
  if (missing.length) fail('build-tags263 --check: missing generated files: ' + missing.map((p) => path.relative(ROOT, p)).join(', '));
  for (const p of [TAGS_JSON, ENCH_JSON, DMG_JSON]) readJson(p);
  if (!hasJar) { console.log('build-tags263 --check: checked-in outputs parse; client jar absent, tag extraction skipped'); process.exit(0); }
}

let out;
if (hasJar) {
  const zip = readZipEntries(fs.readFileSync(JAR_PATH));
  const zipNames = zip.names();
  const knownNames = {
    item: new Set((readJson(ITEMS_FILE).items || []).map((r) => bare(r.name))),
    block: new Set((readJson(BLOCKS_FILE).blocks || []).map((r) => bare(r.name))),
    entity_type: new Set((readJson(ENTITIES_FILE).entities || []).map((r) => bare(r.name))),
    enchantment: new Set(),
    damage_type: new Set(),
  };
  for (const n of zipNames) {
    if (/^data\/minecraft\/enchantment\/[^/]+\.json$/.test(n)) knownNames.enchantment.add(n.replace(/^.*\//, '').replace(/\.json$/, ''));
    if (/^data\/minecraft\/damage_type\/[^/]+\.json$/.test(n)) knownNames.damage_type.add(n.replace(/^.*\//, '').replace(/\.json$/, ''));
  }
  // Tag registries are directories under data/minecraft/tags/; worldgen holds
  // five sub-registries (biome, feature, structure, ...), each a tag family.
  const familyNames = [...new Set(zipNames
    .filter((n) => n.startsWith('data/minecraft/tags/') && n.endsWith('.json'))
    .map((n) => {
      const parts = n.slice('data/minecraft/tags/'.length).split('/');
      return parts[0] === 'worldgen' ? parts[0] + '/' + parts[1] : parts[0];
    }))].sort();
  const rawTags = {};
  for (const fam of familyNames) rawTags[fam] = parseTagFamily(zip, fam);
  const missingRefsAll = [];
  const resolved = {};
  const unknownAll = [];
  for (const fam of Object.keys(rawTags)) {
    const unknown = { known: knownNames[fam], entries: new Set() };
    resolved[fam] = resolveTags(rawTags[fam], fam, unknown, missingRefsAll);
    for (const u of unknown.entries) unknownAll.push(u);
  }
  if (missingRefsAll.length) console.warn('warning: unresolved tag references: ' + [...new Set(missingRefsAll)].join(', '));
  const counts = {};
  const registry = {};
  for (const fam of Object.keys(rawTags)) {
    counts[fam] = Object.keys(rawTags[fam]).length;
    registry[fam] = Object.keys(rawTags[fam]).sort();
  }
  const tagsJson = stable({
    version: '26.3',
    source: 'official 26.3 client jar data/minecraft/tags (all families, raw + resolved vanilla tag table)',
    counts,
    registry,
    unresolvedRefs: [...new Set(missingRefsAll)],
    unknownValues: [...new Set(unknownAll)],
    tags: Object.fromEntries(Object.keys(rawTags).map((fam) => [fam, Object.fromEntries(
      Object.keys(rawTags[fam]).sort().map((t) => [t, { values: rawTags[fam][t], resolved: resolved[fam][t] }]),
    )])),
  });
  const ench = buildEnchantments(zip, resolved.enchantment || {});
  const enchJson = stable({
    version: '26.3',
    source: 'official 26.3 client jar data/minecraft/enchantment + tags/enchantment',
    count: ench.rows.length,
    idRule: 'classic 25 keep 1.8 numeric ids; post-1.8 enchantments get stable ids from 70 sorted by name',
    newEnchantments: ench.fresh,
    ids: ench.ids,
    enchantments: ench.rows,
  });
  const dmg = buildDamageTypes(zip);
  const dmgJson = stable({
    version: '26.3',
    source: 'official 26.3 client jar data/minecraft/damage_type',
    count: dmg.order.length,
    order: dmg.order,
    types: dmg.types,
  });
  const defaults = readJson(DEFAULTS_FILE);
  const { fuel, foods, itemDefaults, villagerFood } = buildFuelAndFood(zip, defaults);
  const jsData = {
    version: '26.3',
    tags: rawTags,
    enchantments: ench.rows,
    damageTypes: dmg.types,
    damageOrder: dmg.order,
    fuel,
    foods,
    itemDefaults,
    villagerFood,
  };
  out = { tagsJson, enchJson, dmgJson, jsData };
  console.log(`tags: item ${counts.item}, block ${counts.block}, entity_type ${counts.entity_type}, enchantment ${counts.enchantment}, damage_type ${counts.damage_type}; ${familyNames.length} families, ${Object.values(counts).reduce((a, b) => a + b, 0)} tag files in total`);
  console.log(`enchantments ${ench.rows.length} (${ench.fresh.length} post-1.8), damage types ${dmg.order.length}, fuel items ${Object.keys(fuel).length}, foods ${Object.keys(foods).length}, villager foods ${Object.keys(villagerFood).length}`);
  if (unknownAll.length) console.log('unknown tag values (kept, not in checked-in registry): ' + [...new Set(unknownAll)].slice(0, 12).join(', '));
  console.log(JSON.stringify(dmg.order.reduce((a, n) => { a[dmg.types[n].effects] = (a[dmg.types[n].effects] || 0) + 1; return a; }, {})));
}

const serialize = (o) => JSON.stringify(o, null, 1) + '\n';
const jsText = '// Generated by tools/build-tags263.mjs — do not hand-edit.\n' +
  '// Real 26.3 tag registries, data-driven enchantments, damage types, fuel and\n' +
  '// food components. Runtime lookup helpers live in tags263.js.\n' +
  'export default ' + JSON.stringify(out.jsData) + ';\n';

const outputs = hasJar ? [
  [TAGS_JSON, serialize(out.tagsJson)],
  [ENCH_JSON, serialize(out.enchJson)],
  [DMG_JSON, serialize(out.dmgJson)],
  [JS_OUT, jsText],
] : [];

if (CHECK) {
  const diffs = [];
  for (const [file, text] of outputs) {
    const cur = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (cur !== text) diffs.push(path.relative(ROOT, file));
  }
  if (diffs.length) fail('build-tags263 --check: stale outputs: ' + diffs.join(', '));
  console.log('build-tags263 --check: OK');
  process.exit(0);
}
if (!hasJar) fail('build-tags263: external/vanilla263/client.jar is absent; cannot extract the 26.3 tags');
for (const [file, text] of outputs) fs.writeFileSync(file, text);
console.log('wrote ' + outputs.map(([f]) => path.relative(ROOT, f)).join(', '));
