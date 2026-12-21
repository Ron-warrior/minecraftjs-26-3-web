// Structure / container loot and server consumption checks for item 10 (26.3).
//
// Covers:
//   * real 26.3 loot tables compiled from the client jar (no hand-coded pools)
//   * deterministic rolls for every compiled table, slot/size rules
//   * table membership (rolled items come from the table's own entries)
//   * potions, enchantments, set_damage, set_count, set_instrument, stew,
//     exploration maps (location_check + filtered/discard)
//   * server storeChunk side-channel consumption (structureChests,
//     structureBlockEntities, structureSpawners, structureEntities)
//   * genChestLoot fallback now rolls a real table
//
// Run: node tests/test-structure-loot-server263.mjs
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import * as L from '../app/js/local/vanilla26/loot-structure263.js';
import * as T from '../app/js/local/vanilla26/template263.js';
import { LocalServer } from '../app/js/local/server.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const DATA = load('app/data/mc263-structure-loot.json');
const ITEMS18 = load('app/data/items.json');
const BREW = load('app/data/brewing263.json').potions;
const ENCH = load('app/data/mc263-enchantments.json');
const ENCH_IDS = new Set(Object.values(ENCH.ids || {}).map((v) => v | 0));
const ENCH_MAX = new Map((ENCH.enchantments || []).map((e) => [e.name, e.maxLevel || 1]));
const ITEM_BY_ID = new Map(ITEMS18.map((r) => [r.id | 0, r]));
const POTION_DAMAGES = new Set(Object.values(BREW).map((p) => (p.damage | 0) & 0x3fff));
const OLD_GEN_POOL = new Set([264, 265, 266, 331, 287, 296, 297, 318, 345, 329, 280, 322]);

let passed = 0, failed = 0;
const fails = [];
function ok(cond, name, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

function tableKey(name) {
  const n = bare(name);
  if (DATA.tables[n]) return n;
  for (const pre of ['chests/', 'barrels/', 'pots/', 'dispensers/', 'archaeology/', 'spawners/', 'gameplay/', 'equipment/']) {
    if (DATA.tables[pre + n]) return pre + n;
  }
  return null;
}

// All item ids a table can legally produce (recursive through nested tables,
// alternatives, and id-changing modifiers like exploration_map / enchanted book).
function allowedIds(tableName) {
  const set = new Set();
  const seen = new Set();
  const collect = (o) => {
    if (Array.isArray(o)) { o.forEach(collect); return; }
    if (!o || typeof o !== 'object') return;
    if (o.type === 'minecraft:item' && typeof o.name === 'string') {
      const n = bare(o.name);
      if (n === 'potion' || n === 'splash_potion') set.add(373);
      else if (n === 'lingering_potion') set.add(441);
      else if (n === 'tipped_arrow') set.add(440);
      else if (DATA.items[n]) set.add(DATA.items[n].id | 0);
      const mods = JSON.stringify(o.modifier || '');
      if (n === 'book' && /enchant_(randomly|with_levels)/.test(mods)) set.add(DATA.items.enchanted_book ? DATA.items.enchanted_book.id : 403);
      if (/exploration_map/.test(mods)) set.add((DATA.items.filled_map ? DATA.items.filled_map.id : 358) | 0);
    }
    if (o.type === 'minecraft:loot_table' && typeof o.value === 'string') {
      const k = tableKey(o.value);
      if (k && !seen.has(k)) { seen.add(k); collect(DATA.tables[k]); }
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === 'value' && typeof v === 'string') continue;
      collect(v);
    }
  };
  const k = tableKey(tableName);
  if (k) { seen.add(k); collect(DATA.tables[k]); }
  return set;
}

function scan(table, seeds, pred, opts = {}) {
  for (let s = 1; s <= seeds; s++) {
    const slots = L.rollStructureLoot(table, { seed: BigInt(s * 7919 + 31), ...opts });
    for (const x of slots) if (x && pred(x, s)) return { s, x };
  }
  return null;
}
function rollMany(table, seeds, opts = {}) {
  const out = [];
  for (let s = 1; s <= seeds; s++) out.push(...L.rollStructureLoot(table, { seed: BigInt(s * 104729 + 17), ...opts }).filter(Boolean));
  return out;
}

// ---- 1. data file and table coverage --------------------------------------
const info = L.structureLootInfo();
ok(info.count === 137, 'compiled table count is 137', String(info.count));
ok(DATA.count === 137 && Object.keys(DATA.tables).length === 137, 'data file holds 137 tables');
ok(DATA.version === '26.3' && /official 26\.3 client jar/.test(DATA.source), 'data file records real 26.3 jar source');
ok(!Object.keys(DATA.tables).some((n) => n.startsWith('blocks/') || n.startsWith('entities/')), 'block and entity tables are not duplicated here');
ok(Object.values(DATA.tables).every((t) => t && Array.isArray(t.pools) && t.pools.length > 0), 'every compiled table has at least one pool');
ok(Object.keys(DATA.items).length === 365, 'all referenced item names plus modifier outputs map to live item ids');
ok(Object.values(DATA.items).every((it) => Number.isFinite(it.id) && it.id > 0 && it.stackSize > 0), 'item mapping entries are valid');
ok(Object.keys(DATA.potions).length === 45, '45 real potion payloads carried');
ok(Object.keys(DATA.enchantments).length === 43, '43 real enchantments carried');
ok(Object.keys(info.items || {}).length === 0 && Array.isArray(info.unsupported), 'loot info reports unsupported list');

const KEY_TABLES = [
  'chests/simple_dungeon', 'chests/abandoned_mineshaft', 'chests/abandoned_camp_common_chest',
  'chests/abandoned_camp_secret_chest', 'chests/ancient_city', 'chests/ancient_city_ice_box',
  'chests/bastion_bridge', 'chests/bastion_hoglin_stable', 'chests/bastion_other', 'chests/bastion_treasure',
  'chests/buried_treasure', 'chests/desert_pyramid', 'chests/end_city_treasure', 'chests/igloo_chest',
  'chests/jungle_temple', 'chests/jungle_temple_dispenser', 'chests/nether_bridge', 'chests/pillager_outpost',
  'chests/ruined_portal', 'chests/shipwreck_map', 'chests/shipwreck_supply', 'chests/shipwreck_treasure',
  'chests/stronghold_corridor', 'chests/stronghold_crossing', 'chests/stronghold_library', 'chests/woodland_mansion',
  'chests/trial_chambers/corridor', 'chests/trial_chambers/entrance', 'chests/trial_chambers/intersection',
  'chests/trial_chambers/reward', 'chests/trial_chambers/supply', 'chests/village/village_weaponsmith',
  'chests/village/village_plains_house', 'barrels/abandoned_camp_barrel', 'pots/trial_chambers/corridor',
  'dispensers/trial_chambers/corridor', 'archaeology/trail_ruins_common', 'archaeology/trail_ruins_rare',
  'spawners/trial_chamber/key', 'dispensers/trial_chambers/chamber',
];
for (const t of KEY_TABLES) ok(!!DATA.tables[t], 'compiled table present: ' + t);
ok(L.hasStructureLootTable('minecraft:chests/simple_dungeon'), 'hasStructureLootTable accepts namespaced name');
ok(L.hasStructureLootTable('chests/end_city_treasure'), 'hasStructureLootTable accepts chests/ path');
ok(L.hasStructureLootTable('simple_dungeon'), 'hasStructureLootTable accepts bare chest name');
ok(!L.hasStructureLootTable('chests/not_a_real_table'), 'hasStructureLootTable rejects unknown name');
ok(!L.hasStructureLootTable('blocks/stone'), 'hasStructureLootTable does not claim block tables');
ok(DATA.items.trial_key && DATA.items.trial_key.id === 6367, 'trial_key maps to its 26.3 item row');
ok(DATA.items.abandoned_camp_map && DATA.items.abandoned_camp_map.id === 6154, 'abandoned_camp_map maps to its 26.3 item row');
ok(DATA.items.diamond && DATA.items.diamond.id === 264, 'diamond keeps legacy id 264');

// Every LootTable referenced by the 1,511 real templates and the 40 real
// processor lists has a compiled table.
T.tryLoadDefaultPackNode();
const refTables = new Set();
for (const id of T.listTemplateIds()) {
  const t = T.getTemplateRaw(id);
  for (const b of t.blocks) {
    const n = b.nbt;
    if (!n) continue;
    if (typeof n.LootTable === 'string') refTables.add(n.LootTable);
    if (typeof n.loot_table === 'string') refTables.add(n.loot_table);
  }
}
const pdir = root + 'tests/fixtures/263-data/data/minecraft/worldgen/processor_list';
for (const f of fs.readdirSync(pdir)) {
  const j = JSON.parse(fs.readFileSync(pdir + '/' + f, 'utf8'));
  const walk = (o) => {
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (!o || typeof o !== 'object') return;
    for (const [k, v] of Object.entries(o)) {
      if ((k === 'loot_table' || k === 'LootTable') && typeof v === 'string') refTables.add(v);
      walk(v);
    }
  };
  walk(j);
}
ok(refTables.size >= 35, 'templates + processor lists reference many loot tables', String(refTables.size));
const unresolvedRef = [...refTables].filter((n) => !L.hasStructureLootTable(n));
ok(unresolvedRef.length === 0, 'every template/processor LootTable resolves to a compiled table', unresolvedRef.join(','));

// ---- 2. every compiled table rolls valid slots ----------------------------
const itemIdsOk = (s) => {
  const row = ITEM_BY_ID.get(s.id | 0);
  if (!row) return false;
  if (!Number.isFinite(s.count) || s.count <= 0) return false;
  const max = row.stackSize || 64;
  if (s.count > max) return false;
  if (!Number.isFinite(s.damage) || s.damage < 0) return false;
  if (s.nbt !== null && (typeof s.nbt !== 'object' || Array.isArray(s.nbt))) return false;
  return true;
};
for (const name of info.tables) {
  let good = true, why = '';
  for (let seed = 1; seed <= 4 && good; seed++) {
    const slots = L.rollStructureLoot(name, { seed: BigInt(seed * 2654435761), slots: 27 });
    if (!Array.isArray(slots) || slots.length !== 27) { good = false; why = 'bad slots array'; break; }
    for (const s of slots) {
      if (s === null) continue;
      if (!itemIdsOk(s)) { good = false; why = JSON.stringify(s); break; }
    }
  }
  ok(good, 'valid roll for ' + name, why);
}

const CONTAINER_PREFIXES = ['chests/', 'barrels/', 'pots/', 'dispensers/', 'archaeology/'];
const containerTables = info.tables.filter((n) => CONTAINER_PREFIXES.some((p) => n.startsWith(p)));
ok(containerTables.length === 69, '69 container/archaeology tables compiled', String(containerTables.length));
for (const name of containerTables) {
  const stacks = rollMany(name, 8);
  ok(stacks.length > 0, 'container table produces items: ' + name);
}

// ---- 3. determinism, seeds, slot sizes ------------------------------------
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sd42a = L.rollStructureLoot('chests/simple_dungeon', { seed: 42n });
const sd42b = L.rollStructureLoot('chests/simple_dungeon', { seed: 42n });
const sd43 = L.rollStructureLoot('chests/simple_dungeon', { seed: 43n });
ok(sd42a.length === 27, 'default slot count is 27');
ok(eq(sd42a, sd42b), 'same seed gives the same roll');
ok(!eq(sd42a, sd43), 'a different seed gives a different roll');
ok(sd42a.filter(Boolean).length >= 3, 'simple_dungeon rolls multiple stacks');
ok(eq(L.rollStructureLoot('chests/end_city_treasure', { seed: 7n }), L.rollStructureLoot('chests/end_city_treasure', { seed: 7n })), 'end_city_treasure roll is deterministic');
ok(!eq(L.rollStructureLoot('chests/end_city_treasure', { seed: 7n }), L.rollStructureLoot('chests/end_city_treasure', { seed: 8n })), 'end_city_treasure changes with the seed');
const bigSeed = 0x123456789abcdefn;
ok(eq(L.rollStructureLoot('chests/ancient_city', { seed: bigSeed }), L.rollStructureLoot('chests/ancient_city', { seedLo: Number(bigSeed & 0xffffffffn) | 0, seedHi: Number(bigSeed >> 32n) | 0 })), 'seedLo/seedHi equals the 64-bit seed');
ok(eq(L.rollStructureLoot('barrels/abandoned_camp_barrel', { seed: 5n }), L.rollStructureLoot('barrels/abandoned_camp_barrel', { seedLo: 5, seedHi: 0 })), 'low/high seed parts rebuild small seeds');
ok(L.rollStructureLoot('chests/simple_dungeon', { seed: 1n, slots: 9 }).length === 9, 'slots option gives 9 slots');
ok(L.rollStructureLoot('pots/trial_chambers/corridor', { seed: 1n, slots: 1 }).length === 1, 'slots option gives 1 slot');
ok(L.rollStructureLoot('chests/simple_dungeon', { seed: 1n, slots: 54 }).length === 54, 'slots option gives 54 slots');
const wsA = L.rollStructureLoot('chests/simple_dungeon', { worldSeed: '42', x: 3, y: 64, z: 7 });
const wsB = L.rollStructureLoot('chests/simple_dungeon', { worldSeed: '42', x: 3, y: 64, z: 7 });
const wsC = L.rollStructureLoot('chests/simple_dungeon', { worldSeed: '42', x: 4, y: 64, z: 7 });
ok(eq(wsA, wsB), 'worldSeed + position fallback is deterministic');
ok(!eq(wsA, wsC), 'worldSeed + position fallback changes with position');
ok(L.rollStructureLoot('chests/does_not_exist', { seed: 3n }).every((s) => s === null), 'unknown table returns empty slots, no throw');
const zeroSeed = L.rollStructureLoot('chests/simple_dungeon', { seed: 0n, worldSeed: '9', x: 1, y: 2, z: 3 });
ok(zeroSeed.filter(Boolean).length > 0, 'zero seed falls back to a deterministic position seed');
ok(info.tables.length === 137 && info.tables.every((n) => typeof n === 'string'), 'structureLootTableNames lists every table');

// ---- 4. rolled items come from the table itself ----------------------------
const MEMBERSHIP = [
  'chests/simple_dungeon', 'chests/abandoned_mineshaft', 'chests/end_city_treasure',
  'chests/village/village_weaponsmith', 'chests/trial_chambers/entrance', 'chests/trial_chambers/reward',
  'chests/trial_chambers/reward_common', 'chests/trial_chambers/reward_rare', 'barrels/abandoned_camp_barrel',
  'pots/trial_chambers/corridor', 'archaeology/trail_ruins_rare', 'chests/abandoned_camp_common_chest',
  'dispensers/trial_chambers/corridor', 'chests/woodland_mansion',
];
for (const name of MEMBERSHIP) {
  const allowed = allowedIds(name);
  ok(allowed.size > 0, 'table has item entries: ' + name);
  const stacks = rollMany(name, 30);
  ok(stacks.length > 0, 'table rolls items: ' + name);
  const bad = stacks.filter((s) => !allowed.has(s.id | 0));
  ok(bad.length === 0, 'rolled items belong to ' + name, [...new Set(bad.map((s) => s.id))].join(','));
}
const dungeonUnion = new Set(rollMany('chests/simple_dungeon', 90).map((s) => s.id | 0));
ok(dungeonUnion.has(334), 'simple_dungeon can roll leather (real entry)');
ok(dungeonUnion.size >= 8, 'simple_dungeon rolls a varied real item set');
const mineUnion = new Set(rollMany('chests/abandoned_mineshaft', 160).map((s) => s.id | 0));
ok(mineUnion.has(257), 'abandoned_mineshaft can roll the iron pickaxe');
ok(mineUnion.has(322), 'abandoned_mineshaft can roll golden apples');
const cityUnion = new Set(rollMany('chests/end_city_treasure', 60).map((s) => s.id | 0));
ok(cityUnion.has(264), 'end_city_treasure can roll diamonds');
ok(cityUnion.has(329), 'end_city_treasure can roll saddles');
const rewardUnion = new Set(rollMany('chests/trial_chambers/reward', 80).map((s) => s.id | 0));
const rewardAllowed = allowedIds('chests/trial_chambers/reward');
ok([...rewardUnion].every((id) => rewardAllowed.has(id)), 'trial reward comes from its nested rare/common/unique tables');
ok(allowedIds('chests/trial_chambers/reward').size > allowedIds('chests/trial_chambers/reward_rare').size, 'trial reward allowed set includes nested tables');
ok(rewardUnion.size >= 4, 'trial reward rolls a varied set');

// ---- 5. modifiers, enchantments, potions, maps -----------------------------
const potArrow = scan('chests/trial_chambers/reward_common', 60, (x) => x.id === 440 && x.damage !== 0);
ok(!!potArrow, 'tipped_arrow gets a real potion damage payload');
if (potArrow) ok(POTION_DAMAGES.has((potArrow.x.damage | 0) & 0x3fff), 'tipped_arrow payload is a real brewing potion damage');
const potionBottle = scan('chests/buried_treasure', 40, (x) => (x.id === 373 || x.id === 441) && x.damage !== 0);
ok(!!potionBottle, 'buried_treasure rolls a potion with real damage');
if (potionBottle) ok(POTION_DAMAGES.has((potionBottle.x.damage | 0) & 0x3fff), 'potion payload is a real brewing potion damage');
const splashTable = 'dispensers/trial_chambers/chamber';
ok(JSON.stringify(DATA.tables[splashTable]).includes('minecraft:splash_potion'), 'dispenser chamber table really contains a splash potion entry');
{
  const sp = scan(splashTable, 120, (x) => x.id === 373 && (x.damage & 0x4000) !== 0);
  ok(!!sp, 'splash potion keeps the splash flag bit');
  if (sp) ok(POTION_DAMAGES.has((sp.x.damage | 0) & 0x3fff), 'splash potion payload is a real brewing potion damage');
}
const stew = scan('chests/shipwreck_supply', 40, (x) => x.id === 6307 && x.nbt && Array.isArray(x.nbt.stew_effects));
ok(!!stew, 'shipwreck_supply rolls suspicious stew with effects');
if (stew) ok(stew.x.nbt.stew_effects.length >= 1 && stew.x.nbt.stew_effects.every((e) => typeof e.type === 'string' && Number.isFinite(e.duration) && Number.isFinite(e.amplifier)), 'stew effects carry type/duration/amplifier');
const book = scan('chests/stronghold_library', 40, (x) => x.id === 403 && x.nbt && Array.isArray(x.nbt.StoredEnchantments));
ok(!!book, 'stronghold_library enchants books into enchanted_book');
if (book) {
  const en = book.x.nbt.StoredEnchantments[0];
  ok(ENCH_IDS.has(en.id | 0), 'enchanted book uses a real repo enchant id');
  ok(en.lvl >= 1, 'enchanted book level is at least 1');
}
const enchItem = scan('chests/end_city_treasure', 40, (x) => x.nbt && Array.isArray(x.nbt.ench) && x.nbt.ench.length);
ok(!!enchItem, 'end_city_treasure rolls enchanted gear');
if (enchItem) ok(enchItem.x.nbt.ench.every((e) => ENCH_IDS.has(e.id | 0) && e.lvl >= 1), 'gear enchant ids and levels are valid');
const wind = scan('chests/trial_chambers/reward_ominous_rare', 80, (x) => x.id === 403 && x.nbt && Array.isArray(x.nbt.StoredEnchantments) && x.nbt.StoredEnchantments.some((e) => e.id === 87));
ok(!!wind && wind.x.nbt.StoredEnchantments.find((e) => e.id === 87).lvl === 1, 'set_enchantments applies wind_burst (id 87) to an enchanted book at level 1');
const shield = scan('chests/trial_chambers/reward_rare', 40, (x) => x.id === 6262 && x.damage > 0);
ok(!!shield, 'set_damage damages shields');
if (shield) ok(shield.x.damage > 0 && shield.x.damage < 336 && shield.x.nbt === null, 'shield damage stays inside its real max damage');
const horn = scan('chests/pillager_outpost', 40, (x) => x.id === 6318 && x.nbt && typeof x.nbt.instrument === 'string');
ok(!!horn, 'pillager_outpost rolls a goat horn with an instrument');
if (horn) ok(DATA.instrumentTags.regular_goat_horns.some((n) => 'minecraft:' + n === horn.x.nbt.instrument), 'goat horn instrument is from regular_goat_horns');
const multi = rollMany('chests/simple_dungeon', 40).find((s) => s.id === 263 && s.count >= 2);
ok(!!multi, 'set_count rolls more than one of an item');
const mapPlains = scan('chests/abandoned_camp_common_chest', 50, (x) => x.nbt && x.nbt.display && /bamboo_camp_map/.test(x.nbt.display.Name), { biome: 'plains' });
ok(!!mapPlains, 'camp chest rolls a biome map in plains');
if (mapPlains) {
  ok(mapPlains.x.id === 358, 'exploration_map turns the camp map into filled_map');
  ok(Number.isFinite(mapPlains.x.nbt.map_id), 'exploration_map sets map_id (passes filtered map_id check)');
  ok(JSON.parse(mapPlains.x.nbt.display.Name).translate === 'filled_map.bamboo_camp_map', 'set_name stores a real translate component');
}
const mapsPlains = rollMany('chests/abandoned_camp_common_chest', 50, { biome: 'plains' }).filter((x) => x.nbt && x.nbt.display && /_camp_map/.test(x.nbt.display.Name));
const mapsBamboo = rollMany('chests/abandoned_camp_common_chest', 50, { biome: 'bamboo_jungle' }).filter((x) => x.nbt && x.nbt.display && /_camp_map/.test(x.nbt.display.Name));
ok(mapsPlains.some((x) => /bamboo_camp_map/.test(x.nbt.display.Name)), 'bamboo map allowed outside bamboo_jungle');
ok(mapsBamboo.length > 0, 'other camp maps still roll in bamboo_jungle');
ok(!mapsBamboo.some((x) => /bamboo_camp_map/.test(x.nbt.display.Name)), 'bamboo map is excluded by location_check in bamboo_jungle');
const realUnsupported = L.structureLootInfo().unsupported.filter((u) => !/does_not_exist/.test(u.key));
ok(realUnsupported.length === 0, 'no unsupported table features after all rolls', JSON.stringify(realUnsupported));

// ---- 6. server consumption of template chunk records ----------------------
function mkServer(seed = '42') {
  const s = Object.create(LocalServer.prototype);
  s.seed = seed;
  s.chestLoot = new Map(); s.disp = new Map(); s.hoppers = new Map(); s.shulkers = new Map();
  s.structureBlockEntities = new Map(); s.structureEntitiesAll = new Map(); s.structureEntitiesSpawned = new Set();
  s.dirty = 0;
  s.markDirty = () => { s.dirty++; };
  s.spawned = [];
  s.mobs = {
    list: new Map(), spawners: new Map(),
    spawn(type, x, y, z) { const m = { id: s.spawned.length + 1, type, x, y, z }; s.spawned.push({ type, x, y, z }); this.list.set(m.id, m); return m; },
    spawnVillager(x, y, z) { return this.spawn(120, x, y, z); },
    spawnElder(x, y, z) { return this.spawn(132, x, y, z); },
  };
  return s;
}
const g = {
  structureChests: [
    { x: 1, y: 64, z: 2, block: 'minecraft:chest', lootTable: 'minecraft:chests/abandoned_camp_common_chest', seedLo: 11, seedHi: 0 },
    { x: 2, y: 64, z: 2, block: 'chest', lootTable: 'minecraft:chests/simple_dungeon', seedLo: 0, seedHi: 0 },
    { x: 3, y: 64, z: 2, block: 'barrel', lootTable: 'minecraft:barrels/abandoned_camp_barrel', seedLo: 5, seedHi: 0 },
    { x: 4, y: 64, z: 2, block: 'oxidized_copper_chest', lootTable: 'minecraft:chests/abandoned_camp_secret_chest', seedLo: 9, seedHi: 0 },
    { x: 5, y: 64, z: 2, block: 'dispenser', lootTable: 'minecraft:dispensers/trial_chambers/corridor', seedLo: 7, seedHi: 0 },
    { x: 6, y: 64, z: 2, block: 'hopper', lootTable: 'minecraft:chests/trial_chambers/supply', seed: 3, seedLo: 3, seedHi: 0 },
    { x: 7, y: 64, z: 2, block: 'shulker_box', lootTable: 'minecraft:chests/shipwreck_treasure', seedLo: 13, seedHi: 0 },
  ],
  structureBlockEntities: [
    { x: 10, y: 64, z: 10, block: 'chest', nbt: { id: 'minecraft:chest', LootTable: 'minecraft:chests/igloo_chest' } },
    { x: 11, y: 64, z: 10, block: 'trial_spawner', nbt: { id: 'minecraft:trial_spawner', spawn_potentials: [{ data: { entity: { id: 'minecraft:breeze' } }, weight: 1 }] } },
    { x: 12, y: 64, z: 10, block: 'vault', nbt: { id: 'minecraft:vault', loot_table: 'minecraft:chests/trial_chambers/reward' } },
    { x: 13, y: 64, z: 10, block: 'spawner', nbt: { id: 'minecraft:mob_spawner', SpawnData: { entity: { id: 'minecraft:zombie' } } } },
    { x: 14, y: 64, z: 10, block: 'spawner', nbt: { id: 'minecraft:mob_spawner', SpawnPotentials: [{ data: { entity: { id: 'minecraft:cave_spider' } }, weight: 1 }] } },
  ],
  structureSpawners: [
    { x: 20, y: 64, z: 20, block: 'spawner', entity: 'skeleton', nbt: { id: 'minecraft:mob_spawner' } },
    { x: 21, y: 64, z: 20, block: 'spawner', entity: 'breeze', nbt: { id: 'minecraft:mob_spawner' } },
    { x: 22, y: 64, z: 20, block: 'trial_spawner', entity: 'breeze', nbt: { id: 'minecraft:trial_spawner' } },
    { x: 23, y: 64, z: 20, block: 'vault', entity: '', nbt: { id: 'minecraft:vault' } },
  ],
  structureEntities: [
    { x: 2.5, y: 65, z: 2.5, nbt: { id: 'minecraft:vindicator' } },
    { x: 3.5, y: 65, z: 2.5, nbt: { id: 'minecraft:item_frame', Facing: 0 } },
    { x: 4.5, y: 65, z: 2.5, nbt: { id: 'minecraft:allay' } },
    { x: 5.5, y: 65, z: 2.5, nbt: { id: 'minecraft:villager' } },
  ],
};
const s = mkServer();
s.consumeStructureChunk263(3, -4, 0, g);
ok(s.chestLoot.has('1,64,2'), 'chest record populates chestLoot');
ok(s.chestLoot.get('1,64,2').length === 27, 'chest loot has 27 slots');
ok(s.chestLoot.get('1,64,2').filter(Boolean).length > 0, 'chest loot has rolled items');
ok(s.chestLoot.get('1,64,2').filter(Boolean).every(itemIdsOk), 'chest loot slots have valid stack shape');
ok(eq(s.chestLoot.get('1,64,2'), L.rollStructureLoot('chests/abandoned_camp_common_chest', { seedLo: 11, seedHi: 0, slots: 27, origin: { x: 1, y: 64, z: 2 } })), 'chest loot matches the real table roll for its seed with the container origin');
ok(s.chestLoot.has('2,64,2') && s.chestLoot.get('2,64,2').filter(Boolean).length > 0, 'zero seed chest falls back to a deterministic roll');
ok(s.chestLoot.has('3,64,2'), 'barrel record populates chestLoot');
ok(s.chestLoot.has('4,64,2'), 'copper chest record populates chestLoot');
ok(s.chestLoot.has('5,64,2') === false, 'dispenser record does not go into chestLoot');
ok(s.disp.has('5,64,2') && s.disp.get('5,64,2').slots.length === 9, 'dispenser record populates the 9-slot dispenser map');
ok(s.disp.get('5,64,2').slots.filter(Boolean).length > 0, 'dispenser loot is rolled from its real table');
ok(s.hoppers.has('6,64,2') && s.hoppers.get('6,64,2').slots.length === 5, 'hopper record populates the 5-slot hopper map');
ok(s.shulkers.has('7,64,2') && s.shulkers.get('7,64,2').slots.length === 27, 'shulker record populates the shulker map');
ok(s.chestLoot.has('10,64,10') && s.chestLoot.get('10,64,10').filter(Boolean).length > 0, 'legacy chest block-entity NBT with LootTable still rolls real loot');
ok(s.structureBlockEntities.has('10,64,10') && s.structureBlockEntities.get('10,64,10').block === 'chest', 'chest block entity NBT is stored');
ok(s.structureBlockEntities.get('10,64,10').lootTable === 'minecraft:chests/igloo_chest', 'stored block entity keeps its loot table name');
ok(s.structureBlockEntities.has('11,64,10') && s.structureBlockEntities.get('11,64,10').block === 'trial_spawner', 'trial_spawner NBT is stored');
ok(s.structureBlockEntities.has('12,64,10') && s.structureBlockEntities.get('12,64,10').block === 'vault', 'vault NBT is stored');
ok(s.structureBlockEntities.has('13,64,10') && s.structureBlockEntities.has('14,64,10'), 'spawner block entities are stored');
ok(s.mobs.spawners.get('0:13,64,10') && s.mobs.spawners.get('0:13,64,10').type === 54, 'spawner block entity registers a zombie (54) spawner');
ok(s.mobs.spawners.get('0:14,64,10') && s.mobs.spawners.get('0:14,64,10').type === 59, 'spawner SpawnPotentials registers a cave_spider (59) spawner');
ok(s.mobs.spawners.get('0:13,64,10').cd === 100 && s.mobs.spawners.get('0:13,64,10').x === 13, 'registered spawner carries the vanilla cooldown and position');
ok(!s.mobs.spawners.has('0:11,64,10'), 'trial_spawner is not registered as a mob spawner block');
ok(!s.mobs.spawners.has('0:12,64,10'), 'vault is not registered as a mob spawner block');
ok(!s.mobs.spawners.has('0:22,64,20'), 'trial_spawner record from structureSpawners is not a mob spawner');
ok(!s.mobs.spawners.has('0:23,64,20'), 'vault record from structureSpawners is not a mob spawner');
const SPAWNER_TYPES = { skeleton: 51, breeze: 126, zombie: 54, spider: 52, cave_spider: 59, silverfish: 60, blaze: 61, magma_cube: 62, husk: 110, stray: 111, bogged: 125, pillager: 146, vindicator: 113, evoker: 114, allay: 121, shulker: 69 };
{
  const s2 = mkServer();
  const recs = Object.entries(SPAWNER_TYPES).map(([ename], i) => ({ x: 100 + i, y: 70, z: 50, block: 'spawner', entity: ename, nbt: { id: 'minecraft:mob_spawner' } }));
  s2.consumeStructureChunk263(0, 0, -1, { structureSpawners: recs });
  for (const [ename, type] of Object.entries(SPAWNER_TYPES)) {
    const i = Object.keys(SPAWNER_TYPES).indexOf(ename);
    const rec = s2.mobs.spawners.get('-1:' + (100 + i) + ',70,50');
    ok(!!rec && rec.type === type, 'spawner entity ' + ename + ' maps to mob type ' + type, rec ? String(rec.type) : 'missing');
  }
}
ok(s.structureBlockEntities.has('20,64,20') && s.structureBlockEntities.get('20,64,20').kind === 'spawner', 'structureSpawners record is stored in structureBlockEntities');
ok(s.mobs.spawners.get('0:20,64,20') && s.mobs.spawners.get('0:20,64,20').type === 51, 'structureSpawners skeleton registers type 51');
ok(s.mobs.spawners.get('0:21,64,20') && s.mobs.spawners.get('0:21,64,20').type === 126, 'structureSpawners breeze registers type 126');
ok(s.structureEntitiesAll.has('2.5,65,2.5') && s.structureEntitiesAll.get('2.5,65,2.5').type === 113, 'template entity record maps vindicator to type 113');
ok(s.structureEntitiesAll.get('3.5,65,2.5').type === -1 && s.structureEntitiesAll.get('3.5,65,2.5').entity === 'item_frame', 'non-mob template entity (item_frame) is recorded but not spawned');
ok(s.spawned.some((m) => m.type === 113 && m.x === 2.5 && m.y === 65 && m.z === 2.5), 'vindicator template entity is spawned at its position');
ok(s.spawned.some((m) => m.type === 121), 'allay template entity is spawned');
ok(s.spawned.some((m) => m.type === 120), 'villager template entity uses spawnVillager');
ok(!s.spawned.some((m) => m.type === -1), 'non-mob template entity is not spawned into the mob list');
ok(s.structureEntitiesSpawned.has('2.5,65,2.5') && !s.structureEntitiesSpawned.has('3.5,65,2.5'), 'spawned mob keys are tracked; non-mob records are not marked spawned');
const spawnedBefore = s.spawned.length;
s.consumeStructureChunk263(3, -4, 0, g);
ok(s.spawned.length === spawnedBefore, 're-consuming the same chunk records does not duplicate mobs');
ok(s.dirty > 0, 'consuming a template entity marks the world dirty');
{
  // first-open wins: existing loot and spawner entries are never overwritten
  const s3 = mkServer();
  const keep = [{ id: 9999, count: 1, damage: 0, nbt: null }];
  s3.chestLoot.set('1,64,2', keep);
  s3.mobs.spawners.set('0:20,64,20', { type: 60, cd: 5 });
  s3.consumeStructureChunk263(0, 0, 0, g);
  ok(s3.chestLoot.get('1,64,2') === keep, 'existing chest contents are not overwritten');
  ok(s3.mobs.spawners.get('0:20,64,20').cd === 5, 'existing spawner registration is not overwritten');
  // proximity dedup for an already live mob of the same type
  const s4 = mkServer();
  s4.mobs.list.set(77, { id: 77, type: 113, x: 2.6, y: 65, z: 2.7 });
  s4.consumeStructureChunk263(0, 0, 0, { structureEntities: [{ x: 2.5, y: 65, z: 2.5, nbt: { id: 'minecraft:vindicator' } }] });
  ok(s4.spawned.length === 0, 'a nearby mob of the same type prevents a duplicate template spawn');
  ok(s4.structureEntitiesSpawned.has('2.5,65,2.5'), 'deduplicated template entity is still marked seen');
}
{
  // elder guardian records use spawnElder (type 132) and keep the dimension key
  const s5 = mkServer();
  s5.consumeStructureChunk263(0, 0, 1, { structureEntities: [{ x: 8.5, y: 70, z: 8.5, nbt: { id: 'minecraft:elder_guardian' } }] });
  ok(s5.spawned.length === 1 && s5.spawned[0].type === 132, 'elder_guardian template entity spawns type 132');
  s5.consumeStructureChunk263(0, 0, 1, { structureSpawners: [{ x: 9, y: 70, z: 9, block: 'spawner', entity: 'guardian', nbt: null }] });
  ok(s5.mobs.spawners.has('1:9,70,9'), 'spawners in the End use the dim-prefixed key');
}
{
  // malformed records must never break chunk streaming
  const s6 = mkServer();
  let threw = false;
  try {
    s6.consumeStructureChunk263(0, 0, 0, {
      structureChests: [null, { x: 1, y: 2, z: 3, block: 'chest', lootTable: 'chests/nope' }, { x: NaN, y: 1, z: 1, lootTable: 'x' }],
      structureBlockEntities: [null, { x: 1, y: 2, z: 3, block: 'chest', nbt: { LootTable: 'chests/nope2' } }],
      structureSpawners: [null, { x: 1, y: 2, z: 3, block: 'spawner', entity: 'not_a_mob' }],
      structureEntities: [null, { x: 1, y: 2, z: 3, nbt: null }, { x: 1, y: 2, z: 3, nbt: { id: 'minecraft:not_a_mob' } }],
    });
  } catch { threw = true; }
  ok(!threw, 'malformed structure records do not throw');
  ok(s6.chestLoot.has('1,2,3'), 'unknown table chest still gets an empty 27-slot entry');
  ok(s6.chestLoot.get('1,2,3').every((v) => v === null), 'unknown table yields empty slots');
  ok(s6.structureBlockEntities.has('1,2,3'), 'malformed records still store their block entity entry');
  ok(s6.structureEntitiesAll.has('1,2,3'), 'unknown template entity is recorded');
  // legacy block-entity chest without a structureChests record and with an explicit seed
  const s7 = mkServer();
  s7.consumeStructureChunk263(0, 0, 0, { structureBlockEntities: [{ x: 4, y: 5, z: 6, block: 'barrel', nbt: { id: 'minecraft:barrel', LootTable: 'minecraft:barrels/abandoned_camp_barrel', LootTableSeed: 77 } }] });
  ok(s7.chestLoot.has('4,5,6') && s7.chestLoot.get('4,5,6').filter(Boolean).length > 0, 'legacy barrel NBT with LootTableSeed rolls loot');
}

// ---- 7. genChestLoot uses real tables (no hand-coded pool) ------------------
{
  const s8 = mkServer();
  const a = s8.genChestLoot(5, 7);
  const b = s8.genChestLoot(5, 7);
  const c = s8.genChestLoot(6, 7);
  ok(a.length === 27, 'genChestLoot returns 27 slots');
  ok(eq(a, b), 'genChestLoot is deterministic for the same position');
  ok(!eq(a, c), 'genChestLoot differs across positions');
  ok(a.filter(Boolean).every(itemIdsOk), 'genChestLoot slots are valid stacks');
  const allowed = allowedIds('chests/simple_dungeon');
  const union = new Set();
  let bad = 0, total = 0;
  for (let x = 0; x < 60; x++) {
    for (const st of s8.genChestLoot(x * 13 + 1, x * 7 - 3)) {
      if (!st) continue;
      total++;
      union.add(st.id | 0);
      if (!allowed.has(st.id | 0)) bad++;
    }
  }
  ok(total > 100, 'genChestLoot rolls many items across positions');
  ok(bad === 0, 'genChestLoot items all come from the real simple_dungeon table');
  ok([...union].some((id) => !OLD_GEN_POOL.has(id)), 'genChestLoot uses items outside the old hand-coded pool');
  ok(union.has(334) || union.has(421) || union.has(322), 'genChestLoot rolls real simple_dungeon staples');
  const key = '9,64,9';
  const via27 = s8.chestLoot27(key, 9, 9);
  ok(via27.length === 27 && s8.chestLoot.has(key), 'chestLoot27 falls back to genChestLoot and caches it');
  ok(eq(via27, s8.genChestLoot(9, 9)), 'chestLoot27 fallback equals genChestLoot');
}

// ---- 8. build tool --check --------------------------------------------------
// Without external/vanilla263/client.jar the tool cannot rebuild, so it verifies the
// wrapper and the table count instead and exits 0 with a "jar absent" note. Accept that
// on a source-only checkout; with the jar present it must report "in sync".
const chk = spawnSync(process.execPath, ['tools/build-structure-loot263.mjs', '--check'], { cwd: root, encoding: 'utf8' });
const chkOut = chk.stdout + chk.stderr;
ok(chk.status === 0 && (/in sync/.test(chkOut) || /jar absent, existing files have \d+ tables/.test(chkOut)),
  'build-structure-loot263 --check is in sync', chkOut.trim().slice(0, 160));

console.log('structure loot/server 263: ' + passed + ' checks, ' + failed + ' failed');
if (failed) { console.error('FAILURES:\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
