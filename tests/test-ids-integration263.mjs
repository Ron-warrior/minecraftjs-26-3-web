// Focused integration test: live gameplay, inventory, mobs, items and
// projectiles resolve to real 26.3 ids/data (ids263, inventory263, gameplay263,
// entities-live263, LocalServer live accessors).
// Run: node tests/test-ids-integration263.mjs
import fs from 'node:fs';
import {
  initIds263, blockName263, blockState263FromCell, cellFromState263,
  itemName263, item263Data, entityName263, entityId263,
  validateRegistry263, ABSENT_BLOCKS_263, isKnownBlock263,
} from '../app/js/world/ids263.js';
import {
  initInventory263, normalizeItemStack263, toStack263, inventoryTo263,
  itemStack263Valid,
} from '../app/js/world/inventory263.js';
import {
  getBlock263ByName, defaultState263, blockForState,
} from '../app/js/world/blocks263.js';
import { getItem263ByName } from '../app/js/world/items263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import {
  initItemDefaults263, getItemDefaults263,
} from '../app/js/world/itemDefaults263.js';
import {
  state263At, block263At, blockName263At, blockDef263At, hardness263At,
  isAirState263At, setState263At, blockExists263, GAME_MIN_Y, GAME_MAX_Y,
} from '../app/js/local/vanilla26/gameplay263.js';
import {
  initEntitiesLive263, mobType263, legacyTypeFromMob263, mobDimensions263,
  projectileKind263, itemDrop263, ITEM_ENTITY263,
  validateLiveEntities263,
} from '../app/js/local/vanilla26/entities-live263.js';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import {
  NAMED_SPAWN_EGG_ROWS, legacyTypeForEggItem, namedEggLegacyType,
  namedEggRowForLegacy, spawnEggItemNameForLegacy,
} from '../app/js/lib/spawn-eggs263.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const convertBytes = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convertBytes });
initInventory263({ legacyItems: items18 });
initEntitiesLive263({ entities263 });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
const bare = (n) => String(n || '').replace(/^minecraft:/, '');

// ---- 1. mapping anchors -----------------------------------------------------
{
  const grassCell = (2 << 4) | 0;
  ok('ids263 grass cell -> grass_block', blockName263(2, 0) === 'grass_block', String(blockName263(2, 0)));
  ok('ids263 grass state is default', blockState263FromCell(grassCell) === defaultState263('grass_block'),
    `${blockState263FromCell(grassCell)} != ${defaultState263('grass_block')}`);
  const deepState = blockState263FromCell((1 << 4) | 0);
  ok('stone cell -> state 1', deepState === 1, String(deepState));
  ok('cellFromState263(stone) round-trips', blockState263FromCell(cellFromState263(1)) === 1);
  for (const name of ['deepslate', 'cobbled_deepslate', 'deepslate_bricks', 'deepslate_tiles',
    'cracked_deepslate_bricks', 'copper_ore', 'deepslate_copper_ore', 'copper_block', 'sculk', 'calcite', 'tuff']) {
    ok('26.3 registry has ' + name, !!getBlock263ByName(name));
  }
  ok('mossy_deepslate_bricks is absent from 26.3 registry', !getBlock263ByName('mossy_deepslate_bricks'));
  ok('isKnownBlock263 mossy_deepslate_bricks false', !isKnownBlock263('mossy_deepslate_bricks'));
  ok('ABSENT_BLOCKS_263 lists mossy_deepslate_bricks', ABSENT_BLOCKS_263.includes('mossy_deepslate_bricks'));
  let emitsAbsent = false;
  for (const b of blocks18) for (let m = 0; m < 16; m++) {
    if (ABSENT_BLOCKS_263.includes(blockName263(b.id, m))) emitsAbsent = true;
  }
  for (const it of items18) for (let m = 0; m < 16; m++) {
    if (ABSENT_BLOCKS_263.includes(bare(itemName263(it.id, m)))) emitsAbsent = true;
  }
  ok('no mapping emits mossy_deepslate_bricks', !emitsAbsent);
  ok('itemName263 grass -> grass_block', itemName263(2, 0) === 'minecraft:grass_block', itemName263(2, 0));
  ok('itemName263 diamond_sword valid', !!getItem263ByName(bare(itemName263(276, 0))), itemName263(276, 0));
  const v = validateRegistry263();
  ok('validateRegistry263 ok', v.ok, v.errors.slice(0, 8).join(' | '));
  let badItems = 0;
  for (const it of items18) {
    const n = itemName263(it.id, 0);
    if (!n || !getItem263ByName(bare(n))) badItems++;
  }
  ok('every legacy item id maps to a real 26.3 item', badItems === 0, badItems + ' missing');
}

// ---- 2. live LocalServer item naming / inventory / entity names -------------
function makeLiveServer() {
  const s = Object.create(LocalServer.prototype);
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  for (let x = -32; x <= 48; x++) for (let z = -32; z <= 48; z++) world.set(wk(x, 49, z), 1 << 4);
  s.blocks = blocks18;
  s.itemsData = items18;
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0,
    player: { invulnerable: false },
    assets: { data: { blocks: blocks18, items: items18 } },
    items: { maxStack: () => 64 },
  };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.syncInventory = () => {}; s.markDirty = () => {}; s.stat = () => {}; s.achUnlock = () => {};
  s.addToPlayer = () => {}; s.addEffect = () => {}; s.spawnXp = () => {}; s.spawnOrb = () => {};
  s.addFx = () => {}; s.onAcquire = () => {};
  s.gameMode = 0; s.difficulty = 2; s.dim = 0; s.generator = '263';
  s.tickN = 0; s.time = 6000; s.raining = false; s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5;
  s.seed = '42'; s.seedString = '42'; s.nextEid = 1000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobGriefing: true, mobGriefing: true, doEntityDrops: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map();
  for (const it of items18) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s._world = world;
  s.getBlock = (x, y, z) => world.get(wk(x, y, z)) || 0;
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.chunks = new Map();
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.drops = new Map(); s.shots = new Map(); s.snows = new Map(); s.pearls = new Map();
  s.potions = new Map(); s.rockets = new Map(); s.mobs = null;
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set(); s.crystals = null;
  s.gen = { biomeAt: () => 1 };
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300;
  s.fallStart = null; s.hurtCd = 0; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set();
  return s;
}

const s = makeLiveServer();

// Live item naming must return real 26.3 item names (registry consistency).
{
  let missing = [];
  for (const it of items18) {
    const n = s.itemNameOf(it.id);
    if (!n || !getItem263ByName(bare(n))) missing.push(it.id + ':' + it.name + '->' + n);
  }
  ok('live itemNameOf returns real 26.3 names for every legacy item', missing.length === 0,
    missing.slice(0, 12).join(', '));
  ok('itemNameOf(2) grass_block', s.itemNameOf(2) === 'minecraft:grass_block', String(s.itemNameOf(2)));
  ok('itemNameOf(5) oak_planks', s.itemNameOf(5) === 'minecraft:oak_planks', String(s.itemNameOf(5)));
  ok('itemNameOf(17) oak_log', s.itemNameOf(17) === 'minecraft:oak_log', String(s.itemNameOf(17)));
  ok('itemNameOf(276) diamond_sword', s.itemNameOf(276) === 'minecraft:diamond_sword', String(s.itemNameOf(276)));
  ok('itemIdOf(itemNameOf(276)) round-trips', s.itemIdOf(s.itemNameOf(276)) === 276,
    String(s.itemIdOf(s.itemNameOf(276))));
  ok('itemIdOf(itemNameOf(5)) round-trips', s.itemIdOf(s.itemNameOf(5)) === 5,
    String(s.itemIdOf(s.itemNameOf(5))));
  ok('itemNameOf unknown id is null', s.itemNameOf(999999) === null, String(s.itemNameOf(999999)));
  // itemTag -> itemFromTag round-trip keeps the stack through the 26.3 name.
  const tag = s.itemTag({ id: 276, count: 1, damage: 0, nbt: null }, 0);
  const back = s.itemFromTag(tag);
  ok('itemTag/itemFromTag round-trips diamond_sword', back && back.id === 276 && back.count === 1,
    JSON.stringify(back));
  ok('entityName creeper via mapping', s.entityName(50) === 'minecraft:creeper', String(s.entityName(50)));
  ok('entityName pig via mapping', s.entityName(90) === 'minecraft:pig', String(s.entityName(90)));
  ok('entityName unknown is null', s.entityName(9999) === null, String(s.entityName(9999)));
}

// Inventory stack normalization adds real 26.3 identity.
{
  const item = { id: 276, count: 1, damage: 0, nbt: null };
  normalizeItemStack263(item);
  const sw = getItem263ByName('diamond_sword');
  ok('normalizeItemStack263 adds 26.3 name', item.name263 === 'minecraft:diamond_sword', String(item.name263));
  ok('normalizeItemStack263 adds 26.3 item id', item.id263 === sw.id, `${item.id263} != ${sw.id}`);
  ok('normalize keeps legacy fields', item.id === 276 && item.count === 1 && item.damage === 0);
  const wool = { id: 35, count: 12, damage: 14, nbt: null };
  normalizeItemStack263(wool);
  ok('wool meta 14 normalizes to red_wool', wool.name263 === 'minecraft:red_wool', String(wool.name263));
  ok('wool normalizes to a real 26.3 item', !!getItem263ByName(bare(wool.name263)) && itemStack263Valid(wool));
  const stack = toStack263({ id: 260, count: 3, damage: 0, nbt: null });
  ok('toStack263 apple has 26.3 defaults', stack.bareName === 'apple' &&
    stack.components.food && stack.components.food.nutrition === 4, JSON.stringify(stack.components && stack.components.food));
  const inv263 = inventoryTo263([item, wool, null], [], [], null);
  ok('inventoryTo263 converts live slots', inv263.main.length === 3 && inv263.main[0].bareName === 'diamond_sword' &&
    inv263.main[1].bareName === 'red_wool' && inv263.main[2] === null);
  const live = { id: 260, count: 5, damage: 0, nbt: null };
  s.sinv.main[0] = live;
  normalizeItemStack263(s.sinv.main[0]);
  ok('live server inventory slot carries name263', s.sinv.main[0].name263 === 'minecraft:apple',
    String(s.sinv.main[0].name263));
  // Damage-aware live naming and item NBT round-trip for metadata variants.
  ok('itemNameOf(35, 14) is red_wool', s.itemNameOf(35, 14) === 'minecraft:red_wool', String(s.itemNameOf(35, 14)));
  const redTag = s.itemTag({ id: 35, count: 4, damage: 14, nbt: null }, 0);
  const redBack = s.itemFromTag(redTag);
  ok('itemTag/itemFromTag round-trips red_wool metadata', redBack && redBack.id === 35 && redBack.damage === 14 &&
    redBack.count === 4 && redBack.name263 === 'minecraft:red_wool', JSON.stringify(redBack));
  // Live entry points normalize stacks (addToPlayer, spawnDrop).
  LocalServer.prototype.addToPlayer.call(s, { id: 35, count: 2, damage: 14, nbt: null });
  const redSlot = s.sinv.main.find((it) => it && it.id === 35 && it.damage === 14);
  ok('addToPlayer normalizes red_wool stack', !!redSlot && redSlot.name263 === 'minecraft:red_wool',
    JSON.stringify(redSlot));
  LocalServer.prototype.spawnDrop.call(s, 8.5, 50, 8.5, { id: 35, count: 1, damage: 11, nbt: null });
  const lastDrop = [...s.drops.values()].pop();
  ok('spawnDrop normalizes blue_wool stack', !!lastDrop && lastDrop.item.name263 === 'minecraft:blue_wool',
    JSON.stringify(lastDrop && lastDrop.item));
}

// ---- 3. live server 26.3 block gameplay accessors ---------------------------
{
  ok('server exposes state263At', typeof s.state263At === 'function');
  ok('server exposes block263At', typeof s.block263At === 'function');
  ok('server exposes blockName263At', typeof s.blockName263At === 'function');
  // Build a 26.3 chunk with native sections263 holding real deepslate_bricks.
  const secs = new Array(24).fill(null);
  const s263 = new Array(24).fill(null);
  const sy = (0 + 64) >> 4; // y=0 -> section 4
  secs[sy] = new Uint16Array(4096);
  s263[sy] = new Uint16Array(4096);
  const ci = (x, y, z) => (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  const brickState = defaultState263('deepslate_bricks');
  s263[sy][ci(2, 0, 2)] = brickState;
  secs[sy][ci(2, 0, 2)] = cellFromState263(brickState);
  const chunk = { secs, sections263: s263, biomes: new Uint8Array(256), exact: true, x: 0, z: 0 };
  s.chunks.set('0:0,0', chunk);
  s.chunkAt = (cx, cz) => s.chunks.get('0:' + cx + ',' + cz) || null;
  const native = state263At(s, 2, 0, 2);
  ok('gameplay263 state263At reads native 26.3 state', native === brickState, `${native} != ${brickState}`);
  const blk = block263At(s, 2, 0, 2);
  ok('gameplay263 block263At name deepslate_bricks', blk.name === 'deepslate_bricks' && blk.block, String(blk.name));
  ok('gameplay263 blockName263At deepslate_bricks', blockName263At(s, 2, 0, 2) === 'deepslate_bricks');
  ok('gameplay263 hardness matches 26.3 registry', hardness263At(s, 2, 0, 2) === getBlock263ByName('deepslate_bricks').hardness);
  ok('gameplay263 air at untouched cell', isAirState263At(s, 5, 0, 5));

  // Legacy fallback when a chunk has no native sections263.
  const legacyChunk = { secs: new Array(24).fill(null), biomes: new Uint8Array(256), x: 16, z: 0 };
  legacyChunk.secs[sy] = new Uint16Array(4096);
  legacyChunk.secs[sy][ci(18, 0, 2)] = (1 << 4); // stone
  s.chunks.set('0:1,0', legacyChunk);
  s._world.set('18,0,2', 1 << 4); // server.getBlock legacy fallback cell
  ok('gameplay263 falls back to legacy cell mapping', blockName263At(s, 18, 0, 2) === 'stone',
    String(blockName263At(s, 18, 0, 2)));

  // Live edit writes both native and legacy stores and keeps sections263.
  s.setBlock = function (x, y, z, cell) {
    const c = this.chunkAt(Math.floor(x / 16), Math.floor(z / 16));
    if (!c) return false;
    const si = (y + 64) >> 4, i = ci(x & 15, y, z & 15);
    if (!c.secs) c.secs = new Array(24).fill(null);
    if (!c.secs[si]) c.secs[si] = new Uint16Array(4096);
    c.secs[si][i] = cell & 0xffff;
    c.sections263 = null; // server rawSet currently drops the native copy
    return true;
  };
  s.rawSet = function (c, x, y, z, cell) {
    const si = (y + 64) >> 4, i = ci(x & 15, y & 15, z & 15);
    if (!c.secs[si]) c.secs[si] = new Uint16Array(4096);
    c.secs[si][i] = cell & 0xffff;
    c.sections263 = null;
  };
  const copper = defaultState263('copper_ore');
  const wrote = setState263At(s, 3, 0, 3, copper, { native: true });
  ok('setState263At writes native state', wrote.wroteNative === true && wrote.state263 === copper, JSON.stringify(wrote));
  ok('setState263At keeps legacy cell consistent', chunk.secs[sy][ci(3, 0, 3)] === cellFromState263(copper));
  ok('setState263At preserves chunk.sections263', Array.isArray(chunk.sections263));
  ok('state263At returns edited copper_ore', state263At(s, 3, 0, 3) === copper);
  ok('blockName263At returns edited copper_ore', blockName263At(s, 3, 0, 3) === 'copper_ore',
    String(blockName263At(s, 3, 0, 3)));
  ok('blockDef263At returns 26.3 copper_ore def', blockDef263At(s, 3, 0, 3) === getBlock263ByName('copper_ore'));
  const bad = setState263At(s, 4, 0, 4, -1, { native: true });
  ok('setState263At rejects invalid state', bad.wroteNative === false && !!bad.error, JSON.stringify(bad));

  // mossy_deepslate_bricks can never be produced by the mapping or gameplay.
  ok('gameplay263 blockExists263 mossy_deepslate_bricks false', !blockExists263('mossy_deepslate_bricks'));
  ok('gameplay263 blockExists263 deepslate_bricks true', blockExists263('deepslate_bricks'));

  // World bounds: -64..319 for overworld 26.3, 0..255 for Nether/End.
  ok('gameplay263 GAME_MIN_Y/MAX_Y', GAME_MIN_Y === -64 && GAME_MAX_Y === 319);
  ok('gameplay263 out-of-bounds below returns air', state263At(s, 2, -65, 2) === 0);
  ok('gameplay263 out-of-bounds above returns air', state263At(s, 2, 320, 2) === 0);
  s.dim = -1;
  ok('gameplay263 nether y 256 is out of bounds', state263At(s, 2, 256, 2) === 0);
  s.dim = 0;
}

// ---- 4. live entities: mobs, projectiles, item drops ------------------------
{
  const s2 = makeLiveServer();
  s2.mobs = new Mobs(s2);
  const creeper = s2.mobs.spawn(50, 8.5, 50, 8.5);
  ok('live mob spawn type 50 maps to 26.3 creeper', mobType263(creeper.type).name === 'creeper',
    JSON.stringify(mobType263(creeper.type)));
  const creep = mobType263(50);
  const creepReg = getEntity263ByName('creeper');
  ok('mobType263 creeper registry id', creep.id === creepReg.id && creep.fullName === 'minecraft:creeper',
    JSON.stringify(creep));
  ok('mobType263 creeper size from 26.3', creep.width === creepReg.width && creep.height === creepReg.height);
  ok('mobType263 pig', mobType263(90).name === 'pig' && mobType263(90).fullName === 'minecraft:pig');
  ok('mobType263 zombie', mobType263(54).name === 'zombie' && mobType263(54).fullName === 'minecraft:zombie');
  ok('mobType263 villager', mobType263(120).name === 'villager');
  ok('mobType263 ender dragon', mobType263(63).name === 'ender_dragon');
  ok('mobDimensions263 creeper', JSON.stringify(mobDimensions263(50)) ===
    JSON.stringify({ width: creepReg.width, height: creepReg.height }));
  ok('legacyTypeFromMob263 creeper', legacyTypeFromMob263('creeper') === 50);
  ok('legacyTypeFromMob263 minecraft:pig', legacyTypeFromMob263('minecraft:pig') === 90);
  ok('unknown mob type263 is null', mobType263(9999) === null);

  // Parity-audit 26.3 mobs: legacy id -> 26.3 entity id/name and spawn eggs.
  const NEW_MOBS = {
    121: ['allay', 2], 122: ['armadillo', 4], 123: ['axolotl', 7], 124: ['bee', 11],
    125: ['bogged', 16], 126: ['breeze', 17], 127: ['camel', 19], 128: ['camel_husk', 20],
    129: ['cat', 21], 130: ['copper_golem', 28], 131: ['creaking', 31], 132: ['elder_guardian', 41],
    133: ['fox', 55], 134: ['frog', 56], 135: ['happy_ghast', 59], 136: ['glow_squid', 62],
    137: ['goat', 63], 138: ['hoglin', 65], 139: ['illusioner', 69], 140: ['mule', 88],
    141: ['nautilus', 89], 142: ['panda', 97], 143: ['parched', 98], 144: ['piglin', 102],
    145: ['piglin_brute', 103], 146: ['pillager', 104], 147: ['ravager', 112],
    148: ['skeleton_horse', 119], 149: ['sniffer', 122], 150: ['strider', 132],
    151: ['sulfur_cube', 133], 152: ['tadpole', 134], 153: ['trader_llama', 138],
    154: ['wandering_trader', 145], 155: ['warden', 146], 156: ['wither_skeleton', 150],
    157: ['zoglin', 153], 158: ['zombie_nautilus', 156], 159: ['zombie_villager', 157],
  };
  for (const [typeStr, [name, id]] of Object.entries(NEW_MOBS)) {
    const type = Number(typeStr);
    ok(`mobType263 ${type} ${name} id ${id}`,
      mobType263(type)?.name === name && mobType263(type)?.id === id && entityId263(type) === id &&
      entityName263(type) === 'minecraft:' + name && legacyTypeFromMob263(name) === type,
      JSON.stringify(mobType263(type)));
    if (name === 'illusioner') {
      // 26.3 has no illusioner_spawn_egg item (vanilla has no egg for it), so
      // the base egg 383:139 is the spawn-egg path; it still spawns type 139.
      ok('illusioner has no named egg row; base egg 383:139 resolves',
        namedEggRowForLegacy(type) === null && legacyTypeForEggItem(383, type) === type &&
        !NAMED_SPAWN_EGG_ROWS[6158 + 38]?.name?.includes('illusioner'));
      continue;
    }
    ok(`base egg 383:${type} names ${name}_spawn_egg`,
      itemName263(383, type) === `minecraft:${name}_spawn_egg`, itemName263(383, type));
    {
      const row = namedEggRowForLegacy(type);
      ok(`named egg row for ${name} resolves`,
        legacyTypeForEggItem(row.rowId, 0) === type &&
        namedEggLegacyType(row.rowId) === type &&
        spawnEggItemNameForLegacy(type) === name + '_spawn_egg',
        JSON.stringify(row));
      ok(`named egg ${row.rowId} names ${name}_spawn_egg`,
        itemName263(row.rowId, 0) === `minecraft:${name}_spawn_egg`, itemName263(row.rowId, 0));
      ok(`named egg ${row.rowId} entity263Id ${id}`, row.entity263Id === id, String(row.entity263Id));
    }
  }
  ok('chooseItem(383) empty egg is not spawnable', legacyTypeForEggItem(383, 0) === 0);
  ok('non-egg item is not spawn egg', legacyTypeForEggItem(264, 0) === 0 && legacyTypeForEggItem(1, 0) === 0);
  ok('all 88 named egg rows resolve', Object.values(NAMED_SPAWN_EGG_ROWS).every((row) =>
    row.type > 0 && legacyTypeForEggItem(row.rowId, 0) === row.type && row.entity263Id > 0));

  ok('ITEM_ENTITY263 is item', ITEM_ENTITY263.name === 'item' && ITEM_ENTITY263.fullName === 'minecraft:item' &&
    ITEM_ENTITY263.id === getEntity263ByName('item').id);
  const arrow = projectileKind263(0);
  ok('projectileKind263(0) arrow', arrow && arrow.name === 'arrow' && arrow.fullName === 'minecraft:arrow' &&
    arrow.id === getEntity263ByName('arrow').id, JSON.stringify(arrow));
  ok('projectileKind263(1) snowball', projectileKind263(1).name === 'snowball');
  ok('projectileKind263(2) egg', projectileKind263(2).name === 'egg');
  ok('projectileKind263(3) ender_pearl', projectileKind263(3).name === 'ender_pearl');
  ok('projectileKind263(4) splash_potion', projectileKind263(4).name === 'splash_potion');
  ok('projectileKind263(5) firework_rocket', projectileKind263(5).name === 'firework_rocket');
  ok('projectileKind263 spectral_arrow', projectileKind263('spectral_arrow').name === 'spectral_arrow');

  const drop = itemDrop263({ id: 276, damage: 0 });
  const sword263 = getItem263ByName('diamond_sword');
  ok('itemDrop263 diamond_sword', drop && drop.name === 'diamond_sword' && drop.fullName === 'minecraft:diamond_sword' &&
    drop.itemId === sword263.id, JSON.stringify(drop));
  ok('itemDrop263 carries cacheable item entity data', drop.entity && drop.entity.name === 'item');
  const apple = itemDrop263({ id: 260, damage: 0 });
  ok('itemDrop263 apple', apple && apple.name === 'apple' && apple.stackSize === 64, JSON.stringify(apple));
  const ve = validateLiveEntities263();
  ok('validateLiveEntities263 ok', ve.ok, ve.errors.slice(0, 8).join(' | '));
}

console.log(`ids263 integration: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
