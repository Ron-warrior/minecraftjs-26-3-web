// 26.3 block loot: copy_components and copy_state on new block rows.
// Run: node tests/test-loot-copy263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const rowOf = (name) => blocks18.find((r) => r.name263 === name);
const itemForRow = (row) => items18.find((it) => it.legacyBlockId === row.id);
const rulesOf = (name) => {
  const row = rowOf(name);
  return row && Array.isArray(row.drops) ? row.drops : [];
};
const compsOf = (rule) => {
  const c = rule && (rule.copyComponents || rule.copy_components);
  return Array.isArray(c) ? c.map(bare) : [];
};
const stateOf = (rule) => {
  const s = rule && (rule.copyState || rule.copy_state);
  if (!s) return null;
  const props = Array.isArray(s.properties) ? s.properties : (s.properties ? [s.properties] : []);
  return { block: bare(s.block), properties: props.map(bare) };
};
const hasComp = (name, comp) => rulesOf(name).some((r) => compsOf(r).includes(bare(comp)));
const hasState = (name, prop) => rulesOf(name).some((r) => {
  const s = stateOf(r);
  return !!(s && s.properties.includes(bare(prop)));
});

// ---- generated data shape --------------------------------------------------
{
  const newRows = blocks18.filter((r) => r.name263 !== undefined);
  const withComps = newRows.filter((r) => Array.isArray(r.drops) && r.drops.some((d) => compsOf(d).length > 0));
  const withState = newRows.filter((r) => Array.isArray(r.drops) && r.drops.some((d) => stateOf(d)));
  ok('at least 59 new rows carry copy_components', withComps.length >= 59, String(withComps.length));
  ok('at least 10 new rows carry copy_state', withState.length >= 10, String(withState.length));

  ok('white_banner keeps banner_patterns', hasComp('white_banner', 'banner_patterns'));
  ok('black_banner keeps banner_patterns', hasComp('black_banner', 'banner_patterns'));
  ok('white_shulker_box keeps container', hasComp('white_shulker_box', 'container'));
  ok('black_shulker_box keeps container', hasComp('black_shulker_box', 'container'));

  ok('skeleton_skull keeps custom_name', hasComp('skeleton_skull', 'custom_name'));
  ok('player_head keeps profile', hasComp('player_head', 'profile'));
  ok('player_head keeps note_block_sound', hasComp('player_head', 'note_block_sound'));
  ok('player_head keeps custom_name', hasComp('player_head', 'custom_name'));

  ok('beehive keeps bees', hasComp('beehive', 'bees'));
  ok('bee_nest keeps bees', hasComp('bee_nest', 'bees'));
  ok('beehive copies honey_level state', hasState('beehive', 'honey_level'));
  ok('bee_nest copies honey_level state', hasState('bee_nest', 'honey_level'));
  ok('copper_golem_statue copies copper_golem_pose state', hasState('copper_golem_statue', 'copper_golem_pose'));
}

// ---- NBT helpers (accept wrapped NBT or plain objects) ---------------------
function unwrapNbt(v) {
  if (v && typeof v === 'object' && !Array.isArray(v) && 't' in v && 'v' in v) return unwrapNbt(v.v);
  return v;
}
function findNbt(node, key) {
  if (!node || typeof node !== 'object') return undefined;
  if (Array.isArray(node)) {
    for (const x of node) { const r = findNbt(x, key); if (r !== undefined) return r; }
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(node, key)) return node[key];
  for (const v of Object.values(node)) {
    const r = findNbt(v, key);
    if (r !== undefined) return r;
  }
  return undefined;
}
function nbtScalar(v) {
  v = unwrapNbt(v);
  if (v && typeof v === 'object' && 'v' in v) return nbtScalar(v.v);
  return v;
}
function nbtList(v) {
  v = unwrapNbt(v);
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object' && Array.isArray(v.items)) return v.items;
  return [];
}

// ---- LocalServer harness ---------------------------------------------------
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
  s._blockState = 0;
  s.getBlock = () => s._blockState;
  s.setBlock = () => true;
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
  return s;
}
const server = makeServer();
const silk = { id: 278, count: 1, damage: 0, ench: { 33: 1 } };

function metaForProp(row, prop, value) {
  for (let m = 0; m < 16; m++) {
    const st = blockStateFor(row.id, m);
    if (st && st.properties && String(st.properties[prop]) === String(value)) return m;
  }
  return -1;
}
function dropOne(row, meta, x, y, z, tool) {
  server.drops.clear();
  server._blockState = (row.id << 4) | (meta & 15);
  server.dropForBlock(row.id, meta & 15, x, y, z, tool);
  return [...server.drops.values()].map((d) => d.item);
}

// ---- banner copy_components ------------------------------------------------
{
  const row = rowOf('white_banner');
  const item = itemForRow(row);
  server.banners.set('0,64,0', {
    base: 14,
    patterns: [{ Color: 1, Pattern: 'minecraft:stripe' }],
  });
  const drops = dropOne(row, 0, 0, 64, 0, null);
  ok('white_banner drops its new item', drops.length === 1 && drops[0].id === item.id,
    drops.map((d) => d.id).join(','));
  const nbt = drops[0] && drops[0].nbt;
  const base = nbtScalar(findNbt(nbt, 'Base'));
  const pats = nbtList(findNbt(nbt, 'Patterns'));
  ok('banner drop keeps Base', Number(base) === 14, String(base));
  ok('banner drop keeps Patterns',
    pats.length === 1 && Number(nbtScalar(pats[0].Color)) === 1 &&
    String(nbtScalar(pats[0].Pattern)).includes('stripe'),
    JSON.stringify(pats));
}

// ---- shulker box copy_components ------------------------------------------
{
  const row = rowOf('white_shulker_box');
  const item = itemForRow(row);
  const slots = new Array(27).fill(null);
  slots[0] = { id: 264, count: 2, damage: 0, nbt: null };
  server.shulkers.set('0,64,0', { slots });
  const drops = dropOne(row, 0, 0, 64, 0, null);
  ok('white_shulker_box drops its new item', drops.length === 1 && drops[0].id === item.id,
    drops.map((d) => d.id).join(','));
  const nbt = drops[0] && drops[0].nbt;
  const items = nbtList(findNbt(nbt, 'Items'));
  const first = items[0];
  const id = first && nbtScalar(first.id);
  const count = first && nbtScalar(first.Count);
  ok('shulker drop keeps container items',
    items.length === 1 && (Number(id) === 264 || String(id).includes('diamond')) && Number(count) === 2,
    JSON.stringify(items));
}

// ---- beehive / bee_nest copy_components + copy_state -----------------------
{
  const hive = rowOf('beehive');
  const hiveItem = itemForRow(hive);
  const hiveMeta = metaForProp(hive, 'honey_level', '3');
  ok('beehive has a honey_level=3 state', hiveMeta >= 0, String(hiveMeta));
  const bees = [{ id: 'minecraft:bee', ticks_in_hive: 100 }];
  server.beehives.set('0,64,0', { bees, Bees: bees });
  const silkDrops = dropOne(hive, hiveMeta, 0, 64, 0, silk);
  ok('beehive with silk drops its new item', silkDrops.length === 1 && silkDrops[0].id === hiveItem.id,
    silkDrops.map((d) => d.id).join(','));
  const hiveNbt = silkDrops[0] && silkDrops[0].nbt;
  const beesNbt = findNbt(hiveNbt, 'Bees') ?? findNbt(hiveNbt, 'bees');
  const honey = findNbt(hiveNbt, 'honey_level') ?? findNbt(hiveNbt, 'HoneyLevel') ?? findNbt(hiveNbt, 'honeyLevel');
  ok('beehive silk drop keeps Bees block-entity data', nbtList(beesNbt).length > 0, JSON.stringify(beesNbt));
  ok('beehive silk drop copies honey_level state', String(nbtScalar(honey)) === '3', String(nbtScalar(honey)));

  server.beehives.set('0,64,0', { bees, Bees: bees });
  const plainDrops = dropOne(hive, hiveMeta, 0, 64, 0, null);
  const plainNbt = plainDrops[0] && plainDrops[0].nbt;
  ok('beehive without silk drops plain item without bees',
    plainDrops.length === 1 && plainDrops[0].id === hiveItem.id &&
    findNbt(plainNbt, 'Bees') === undefined && findNbt(plainNbt, 'bees') === undefined,
    JSON.stringify(plainDrops));

  const nest = rowOf('bee_nest');
  const nestItem = itemForRow(nest);
  const nestMeta = metaForProp(nest, 'honey_level', '3');
  ok('bee_nest has a honey_level=3 state', nestMeta >= 0, String(nestMeta));
  server.beehives.set('0,64,0', { bees, Bees: bees });
  const nestDrops = dropOne(nest, nestMeta, 0, 64, 0, silk);
  ok('bee_nest with silk drops its new item', nestDrops.length === 1 && nestDrops[0].id === nestItem.id,
    nestDrops.map((d) => d.id).join(','));
  const nestNbt = nestDrops[0] && nestDrops[0].nbt;
  const nestBees = findNbt(nestNbt, 'Bees') ?? findNbt(nestNbt, 'bees');
  const nestHoney = findNbt(nestNbt, 'honey_level') ?? findNbt(nestNbt, 'HoneyLevel') ?? findNbt(nestNbt, 'honeyLevel');
  ok('bee_nest silk drop keeps Bees block-entity data', nbtList(nestBees).length > 0, JSON.stringify(nestBees));
  ok('bee_nest silk drop copies honey_level state', String(nbtScalar(nestHoney)) === '3', String(nbtScalar(nestHoney)));
}

// ---- skull copy_components -------------------------------------------------
{
  const row = rowOf('skeleton_skull');
  const item = itemForRow(row);
  server.skulls.set('0,64,0', 0);
  const drops = dropOne(row, 0, 0, 64, 0, null);
  const nbt = drops[0] && drops[0].nbt;
  const skullData = findNbt(nbt, 'SkullType') ?? findNbt(nbt, 'profile') ?? findNbt(nbt, 'Profile') ??
    findNbt(nbt, 'note_block_sound') ?? findNbt(nbt, 'custom_name') ?? findNbt(nbt, 'CustomName');
  const ruleHasCopy = rulesOf('skeleton_skull').some((r) => compsOf(r).length > 0);
  ok('skeleton_skull drops its new item with copy_components data or metadata',
    drops.length === 1 && drops[0].id === item.id && (skullData !== undefined || ruleHasCopy),
    JSON.stringify(drops));
}

// ---- copper_golem_statue copy_state ---------------------------------------
{
  const row = rowOf('copper_golem_statue');
  const meta = metaForProp(row, 'copper_golem_pose', 'sitting');
  ok('copper_golem_statue has a sitting state', meta >= 0, String(meta));
  const drops = dropOne(row, meta, 0, 64, 0, null);
  const nbt = drops[0] && drops[0].nbt;
  const pose = findNbt(nbt, 'copper_golem_pose') ?? findNbt(nbt, 'CopperGolemPose') ?? findNbt(nbt, 'copperGolemPose');
  ok('copper_golem_statue drop copies copper_golem_pose state',
    drops.length === 1 && String(nbtScalar(pose)) === 'sitting',
    JSON.stringify(drops));
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`loot-copy263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`loot-copy263: ${passed} passed, 0 failed`);
