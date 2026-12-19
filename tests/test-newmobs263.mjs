// Live integration test for the 39 mobs added to MCJS 26.3 (legacy ids 121-159):
// spawn through the live mob system, run AI ticks, damage/kill with loot, check
// entity loot tables and item mappings, named + base spawn eggs, and the 26.3
// biome spawn data.
// Run: node tests/test-newmobs263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import {
  initEntitiesLive263, mobType263, mobDimensions263, legacyTypeFromMob263,
} from '../app/js/local/vanilla26/entities-live263.js';
import { rollMobLoot, lootTableForMob, lootTableNameAt } from '../app/js/local/vanilla26/loot263.js';
import LOOT_DATA from '../app/js/local/vanilla26/loot-data263.js';
import {
  legacyTypeForEggItem, spawnEggItemNameForLegacy, NAMED_SPAWN_EGG_ROWS,
} from '../app/js/lib/spawn-eggs263.js';
import {
  NATURAL_SPAWNS263, NATURAL_SPAWNS263_BY_ID, NATURAL_SPAWN_MOBS263, naturalSpawns263,
} from '../app/js/local/vanilla26/mob-spawn-data263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const ITEMS = load('app/data/items.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const biomes263 = load('app/data/mc263-biomes.json');
const rawLoot = load('app/data/mc263-loot.json');

initBlocks(BLOCKS, SHAPES);
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18: BLOCKS, items18: ITEMS });
initEntitiesLive263({ entities263 });

const MOBS = [
  [121, 'allay'], [122, 'armadillo'], [123, 'axolotl'], [124, 'bee'],
  [125, 'bogged'], [126, 'breeze'], [127, 'camel'], [128, 'camel_husk'],
  [129, 'cat'], [130, 'copper_golem'], [131, 'creaking'], [132, 'elder_guardian'],
  [133, 'fox'], [134, 'frog'], [135, 'happy_ghast'], [136, 'glow_squid'],
  [137, 'goat'], [138, 'hoglin'], [139, 'illusioner'], [140, 'mule'],
  [141, 'nautilus'], [142, 'panda'], [143, 'parched'], [144, 'piglin'],
  [145, 'piglin_brute'], [146, 'pillager'], [147, 'ravager'], [148, 'skeleton_horse'],
  [149, 'sniffer'], [150, 'strider'], [151, 'sulfur_cube'], [152, 'tadpole'],
  [153, 'trader_llama'], [154, 'wandering_trader'], [155, 'warden'],
  [156, 'wither_skeleton'], [157, 'zoglin'], [158, 'zombie_nautilus'],
  [159, 'zombie_villager'],
];
const EXPECTED_NAMES = new Map(MOBS.map(([id, name]) => [name, id]));
const RANGED = new Set([125, 139, 143, 146]); // bogged, illusioner, parched, pillager
const SPECIAL = new Set([126, 131, 147, 155]); // breeze, creaking, ravager, warden
const EIGHT_ITEMS = {
  copper_ingot: 6048, music_disc_lava_chicken: 6283, music_disc_tears: 6296,
  ochre_froglight: 3443, pearlescent_froglight: 3445, shulker_shell: 6270,
  tide_armor_trim_smithing_template: 6333, verdant_froglight: 3444,
};
const EMPTY_TABLES = new Set([
  'allay', 'armadillo', 'axolotl', 'bee', 'camel', 'creaking', 'fox', 'frog',
  'happy_ghast', 'goat', 'illusioner', 'piglin', 'piglin_brute', 'sniffer',
  'sulfur_cube', 'tadpole', 'wandering_trader',
]); // vanilla tables with no item pools

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const finite = (...v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

// ---- lightweight live-server mock -----------------------------------------
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const floorY = 49;
  const edits = new Map();
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  s.blocks = BLOCKS;
  s.itemsData = ITEMS;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.stat = () => {};
  s.achUnlock = () => {};
  s.addToPlayer = () => {};
  s.addEffect = () => {};
  s.addFx = () => {};
  s.spawnXp = () => {};
  s.spawnOrb = () => {};
  s.onAcquire = () => {};
  s.onMobKilledByPlayer = () => {};
  s.closeTrade = () => {};
  s.dismountHorse = () => {};
  s.dismountPig = () => {};
  s.playSound = () => {};
  s.sound = () => {};
  s.sendParticle = () => {};
  s.spawnParticle = () => {};
  s.knockback = () => {};
  s.explode = () => {};
  s.worldEvent = () => {};
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0,
    player: { invulnerable: false },
    assets: { data: { blocks: BLOCKS, items: ITEMS } },
    items: { maxStack: () => 64 },
  };
  s.gameMode = 0;
  s.difficulty = 2;
  s.dim = 0;
  s.tickN = 1;
  s.time = 18000; // night: hostiles hunt, no daylight burn
  s.raining = false;
  s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5; s.hurtCd = 0;
  s.seed = '42'; s.seedString = '42';
  s.nextEid = 10000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map();
  for (const it of ITEMS) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s._world = new Map();
  s.getBlock = (x, y, z) => {
    const k = wk(Math.floor(x), Math.floor(y), Math.floor(z));
    if (edits.has(k)) return edits.get(k);
    return Math.floor(y) <= floorY ? (1 << 4) : 0;
  };
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.setBlock = (x, y, z, state) => { edits.set(wk(Math.floor(x), Math.floor(y), Math.floor(z)), state | 0); return true; };
  s.getBlockState = (x, y, z) => s.getBlock(x, y, z);
  s.chunks = new Map();
  s.chunks.has = () => true;
  s.chunks.get = () => null;
  s.chunkAt = () => null;
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.drops = new Map();
  s.shots = new Map();
  s.snows = new Map();
  s.pearls = new Map();
  s.potions = new Map();
  s.rockets = new Map();
  s.mobs = null;
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set();
  s.crystals = null;
  s.gen = { biomeAt: () => 1 };
  s.mapBiome263 = () => -1;
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300;
  s.fallStart = null; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set();
  s.glowQ = null;
  s.isCreative = () => false;
  s.noHarm = () => false;
  s.dropLog = [];
  s.damageLog = [];
  s.fireArrowLog = [];
  s.spawnDrop = (x, y, z, item, motion) => {
    const id = s.nextEid++;
    const it = { ...item };
    s.drops.set(id, { x, y, z, vx: 0, vy: 0.25, vz: 0, item: it, age: 0, motion });
    s.dropLog.push(it);
    return id;
  };
  s.damage = (n, cause, atk) => { s.damageLog.push({ n, cause, atk }); return true; };
  s.fireArrow = (o) => {
    const a = { ...o, id: 70000 + s.fireArrowLog.length, age: 0, stuck: false, stuckAge: 0 };
    s.fireArrowLog.push(a);
    s.shots.set(a.id, a);
    return a;
  };
  return s;
}
const srv = makeServer();
function freshMobs() {
  srv.sent.length = 0;
  srv.dropLog.length = 0;
  srv.damageLog.length = 0;
  srv.fireArrowLog.length = 0;
  srv.drops.clear();
  srv.shots.clear();
  srv.health = 20; srv.hurtCd = 0;
  srv.tickN = 1;
  srv.time = 18000;
  srv.mobs = new Mobs(srv);
  return srv.mobs;
}
function maxHealthOf(s, m) {
  const p = [...s.sent].reverse().find((p) => p && p.name === 'update_attributes' && p.entityId === m.id &&
    Array.isArray(p.properties) && p.properties.some((x) => x.key === 'generic.maxHealth'));
  const packetMax = p ? (p.properties.find((x) => x.key === 'generic.maxHealth') || {}).value : null;
  const v = m.maxHealth ?? m.maxHp ?? packetMax;
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}
function cooldownActive(m) {
  for (const k of ['atkCd', 'shootCd', 'bowCd', 'arrowCd', 'attackCd', 'windCd', 'boomCd', 'roarCd', 'specialCd']) {
    if (typeof m[k] === 'number' && m[k] > 0) return true;
  }
  for (const [k, v] of Object.entries(m)) {
    if (typeof v === 'number' && v > 0 && /(cd|cooldown|charge|windup)$/i.test(k) && !/^hp|^health/.test(k)) return true;
  }
  return false;
}
function spawnOne(mobs, type) {
  const before = mobs.list.size;
  let m = null, err = null;
  try { m = mobs.spawnByType(type, 8.5, 50, 8.5); } catch (e) { err = e; }
  if (!m && mobs.list.size > before) {
    const added = [...mobs.list.values()].filter((o) => o.type === type);
    m = added[added.length - 1] || null;
  }
  return { m, err };
}

// ---- 1. registry / live entity mappings -----------------------------------
for (const [type, name] of MOBS) {
  const e = getEntity263ByName(name);
  const mt = mobType263(type);
  ok(`entity263 ${name} exists as mob`, !!e && e.type === 'mob', JSON.stringify(e));
  ok(`live mob mapping ${type} -> ${name}`,
    !!mt && mt.name === name && mt.id === (e && e.id) && mt.networkId === (e && e.id) &&
    mt.width === (e && e.width) && mt.height === (e && e.height),
    JSON.stringify(mt));
  ok(`live mob inverse ${name}`, legacyTypeFromMob263(name) === type, String(legacyTypeFromMob263(name)));
  const dims = mobDimensions263(type);
  ok(`live mob dimensions ${name}`, !!dims && dims.width === (e && e.width) && dims.height === (e && e.height), JSON.stringify(dims));
}

// ---- 2. spawn, AI ticks, kill + loot via live Mobs ------------------------
const killedDropNames = new Map(); // type -> Set(item names from kills)

for (const [type, name] of MOBS) {
  const mobs = freshMobs();
  srv.pos = { x: 8.5, y: 50, z: 16.5, yaw: 0, pitch: 0, onGround: true }; // 8 blocks from spawn: ranged/melee range
  const { m, err } = spawnOne(mobs, type);
  ok(`spawn ${name} (${type}) no throw`, !err, err && (err.stack || err.message));
  if (!m) { ok(`spawn ${name} (${type}) exists`, false); continue; }
  const maxHp = maxHealthOf(srv, m);
  ok(`spawn ${name} (${type}) state`,
    m.type === type && finite(m.x, m.y, m.z) && m.health > 0 && maxHp > 0,
    `type=${m.type} pos=${m.x},${m.y},${m.z} hp=${m.health} max=${maxHp}`);
  const spawnPkt = srv.sent.find((p) => p.name === 'spawn_entity_living' && p.entityId === m.id);
  ok(`spawn ${name} emits 26.3 legacy entity type on wire`, !!spawnPkt && spawnPkt.type === type, spawnPkt && String(spawnPkt.type));

  // AI ticks: ranged mobs at 8 blocks should shoot or arm an attack cooldown;
  // special mobs get more ticks so their special attacks run. Others wander/chase.
  const ticks = SPECIAL.has(type) ? 80 : RANGED.has(type) ? 40 : 30;
  if (SPECIAL.has(type)) srv.pos.z = 14.5; // 6 blocks, inside melee/roar/boom range
  let tickErr = null;
  let firstMove = null;
  try {
    for (let i = 0; i < ticks; i++) {
      srv.tickN++;
      srv.time = 18000;
      srv.mobs.tick();
      if (!srv.mobs.list.has(m.id)) break;
      if (firstMove === null && Math.hypot(m.x - 8.5, m.z - 8.5) > 0.01) firstMove = i;
    }
  } catch (e) { tickErr = e; }
  ok(`AI tick ${name} (${type}) no throw`, !tickErr, tickErr && (tickErr.stack || tickErr.message));
  ok(`AI tick ${name} (${type}) keeps finite state`,
    !srv.mobs.list.has(m.id) || (finite(m.x, m.y, m.z, m.vx, m.vy, m.vz, m.health) && m.health > 0),
    srv.mobs.list.has(m.id) ? `pos=${m.x},${m.y},${m.z} hp=${m.health}` : 'mob removed during tick');
  ok(`AI tick ${name} (${type}) ages mob`, !srv.mobs.list.has(m.id) || m.age >= 1, String(m.age));
  if (RANGED.has(type)) {
    const shot = srv.fireArrowLog.length > 0 || srv.shots.size > 0 || srv.damageLog.length > 0;
    ok(`ranged ${name} (${type}) shoots or sets attack cooldown`, shot || cooldownActive(m),
      `shots=${srv.fireArrowLog.length} shotsMap=${srv.shots.size} dmg=${srv.damageLog.length} atkCd=${m.atkCd}`);
  }
  if (SPECIAL.has(type)) {
    ok(`special ${name} (${type}) uses an attack / cooldown or stays active`,
      srv.mobs.list.has(m.id) && (srv.damageLog.length > 0 || srv.fireArrowLog.length > 0 || srv.animT !== undefined || cooldownActive(m) || firstMove !== null),
      `dmg=${srv.damageLog.length} shots=${srv.fireArrowLog.length} atkCd=${m.atkCd}`);
  }

  // Kill with player credit, looting 3, loot enabled.
  if (srv.mobs.list.has(m.id)) {
    const beforeDrops = srv.dropLog.length;
    let killErr = null;
    try {
      srv.mobs.hurt(m.id, 1e6, srv.pos.x, srv.pos.z, 0, 3, 1);
      if (srv.mobs.list.has(m.id)) srv.mobs.kill(m.id, 3, 1);
    } catch (e) { killErr = e; }
    ok(`kill ${name} (${type}) no throw`, !killErr, killErr && (killErr.stack || killErr.message));
    ok(`kill ${name} (${type}) removes mob`, !srv.mobs.list.has(m.id));
    const got = new Set();
    for (const d of srv.dropLog.slice(beforeDrops)) {
      if (!d || !Number.isFinite(d.id) || d.id === 0xffff) {
        ok(`drop ${name} has valid item id`, false, JSON.stringify(d));
        continue;
      }
      const nm = bare(itemName263(d.id, d.damage || 0));
      ok(`drop ${name} resolves 26.3 item (${nm})`, nm !== 'stone', `id=${d.id} damage=${d.damage}`);
      got.add(nm);
    }
    killedDropNames.set(type, got);
  }
}

// Aggregate kills confirm representative loot tables really drop their items.
// Non-empty, non-captain-only tables should produce drops over repeated kills.
const CONDITIONAL_CAPTAIN = new Set([146]); // pillager ominous bottle requires raid captain
const EXPECTED_DROP_NAMES = {
  125: ['arrow', 'bone'], 126: ['breeze_rod'], 128: ['rotten_flesh'],
  129: ['string'], 130: ['copper_ingot'], 136: ['glow_ink_sac'],
  138: ['porkchop', 'leather'], 140: ['leather'], 141: ['nautilus_shell'],
  142: ['bamboo'], 143: ['arrow', 'bone'], 147: ['saddle'],
  148: ['bone'], 150: ['string'], 153: ['leather'], 155: ['sculk_catalyst'],
  156: ['coal', 'bone'], 157: ['rotten_flesh'],
  158: ['rotten_flesh'], 159: ['rotten_flesh'],
};
for (const [type, name] of MOBS) {
  if (EMPTY_TABLES.has(name) || CONDITIONAL_CAPTAIN.has(type)) continue;
  const mobs = freshMobs();
  srv.pos = { x: 8.5, y: 50, z: 16.5, yaw: 0, pitch: 0, onGround: true };
  const seen = new Set();
  let killErr = null;
  try {
    for (let i = 0; i < 96; i++) {
      const { m } = spawnOne(mobs, type);
      if (!m) continue;
      const before = srv.dropLog.length;
      mobs.hurt(m.id, 1e6, srv.pos.x, srv.pos.z, 0, 3, 1);
      if (mobs.list.has(m.id)) mobs.kill(m.id, 3, 1);
      for (const d of srv.dropLog.slice(before)) seen.add(bare(itemName263(d.id, d.damage || 0)));
    }
  } catch (e) { killErr = e; }
  ok(`repeated kill ${name} (${type}) no throw`, !killErr, killErr && (killErr.stack || killErr.message));
  ok(`repeated kills ${name} (${type}) drop table items`, seen.size > 0, JSON.stringify([...seen]));
  const expect = EXPECTED_DROP_NAMES[type] || [];
  for (const n of expect) {
    ok(`kill drop ${name} includes ${n}`, seen.has(n), JSON.stringify([...seen]));
  }
}

// ---- 3. loot tables + item mapping ----------------------------------------
for (const [type, name] of MOBS) {
  const tid = lootTableForMob(type, 0);
  const tname = lootTableNameAt(tid);
  const table = LOOT_DATA.tables[tname];
  ok(`loot table ${name} -> entities/${name}`, tid >= 0 && tname === 'entities/' + name, String(tname));
  ok(`loot table ${name} exists in generated data`, !!table && Array.isArray(table.pools));
  // Every item entry in the new table maps through itemName263 to its exact 26.3 name.
  if (table) {
    for (const pool of table.pools) {
      for (const e of pool.entries || []) {
        if (e.kind !== 0 || !e.name) continue;
        // wet_sponge is a pre-existing 1.8 metadata variant (item 19:1); items.json/ids263
        // resolve its base name only, which is outside the 8 unmapped loot names.
        const mappedOk = e.itemId !== 0xffff && (bare(itemName263(e.itemId, e.damage || 0)) === e.name ||
          (e.name === 'wet_sponge' && e.itemId === 19 && e.damage === 1));
        ok(`loot item ${name}:${e.name} mapped`, mappedOk,
          `itemId=${e.itemId} got=${itemName263(e.itemId, e.damage || 0)}`);
      }
    }
  }
  // Direct roll smoke: empty vanilla tables stay empty; non-empty tables drop
  // valid mapped items over many seeds.
  const names = new Set();
  const ctx = [type, 1, 3, 1, 0, 0, 0, 0, 1, 0, 51, 51, 0, 1, 0, 1, 0];
  let rollErr = null;
  try {
    for (let seed = 1n; seed <= 400n; seed++) {
      const r = rollMobLoot(ctx.slice(), seed);
      for (const d of r.drops) {
        if (d.id === 0xffff) { ok(`roll ${name} unmapped drop id`, false, JSON.stringify(d)); continue; }
        const nm = bare(itemName263(d.id, d.damage || 0));
        ok(`roll ${name} drop ${nm} resolves`, nm !== 'stone' || d.id === 1, `id=${d.id}`);
        names.add(nm);
      }
    }
  } catch (e) { rollErr = e; }
  ok(`direct roll ${name} no throw`, !rollErr, rollErr && (rollErr.stack || rollErr.message));
  if (EMPTY_TABLES.has(name)) {
    ok(`empty vanilla table ${name} drops nothing`, names.size === 0, JSON.stringify([...names]));
  } else if (!CONDITIONAL_CAPTAIN.has(type)) {
    ok(`non-empty table ${name} drops items`, names.size > 0, JSON.stringify([...names]));
  }
}

// The 8 formerly unmapped item names now resolve, and generated data reports none.
ok('loot json lists no unmapped item names', Array.isArray(rawLoot.unmapped) && rawLoot.unmapped.length === 0, JSON.stringify(rawLoot.unmapped));
ok('loot data lists no unmapped item names', Array.isArray(LOOT_DATA.unmapped) && LOOT_DATA.unmapped.length === 0, JSON.stringify(LOOT_DATA.unmapped));
for (const [item, id] of Object.entries(EIGHT_ITEMS)) {
  ok(`formerly unmapped item ${item} resolves id ${id}`, bare(itemName263(id, 0)) === item, itemName263(id, 0));
  const row = ITEMS.find((it) => it && it.name === item);
  ok(`formerly unmapped item ${item} row id matches`, !!row && row.id === id, row && String(row.id));
}
// The extra tables the audit listed (armor_stand, mannequin, player) are generated too.
for (const n of ['armor_stand', 'mannequin', 'player']) {
  ok(`loot table entities/${n} generated`, !!LOOT_DATA.tables['entities/' + n]);
}

// ---- 4. spawn eggs ---------------------------------------------------------
const eggRows = ITEMS.filter((it) => it && typeof it.name === 'string' && it.name.endsWith('_spawn_egg'));
ok('items.json has 88 named spawn egg rows', eggRows.length === 88, String(eggRows.length));
// Vanilla 26.3 ships 88 named egg items. Giant and illusioner have no named
// egg item in the 26.3 item registry; illusioner is still spawnable through the
// base egg metadata (383:139) and the live spawn path.
for (const [type, name] of MOBS) {
  const eggName = name + '_spawn_egg';
  const row = eggRows.find((it) => it.name === eggName);
  if (name === 'illusioner') {
    ok('illusioner has no named egg row in 26.3 items (vanilla data)', !row, row && String(row.id));
    ok('illusioner base egg name fallback stays a real item', !!bare(itemName263(383, type)), itemName263(383, type));
    ok('illusioner spawnEggItemNameForLegacy is null (no named egg item)', spawnEggItemNameForLegacy(type) === null, String(spawnEggItemNameForLegacy(type)));
  } else {
    ok(`named egg row ${eggName} exists`, !!row, row && String(row.id));
    if (row) {
      ok(`named egg ${eggName} item name resolves`, bare(itemName263(row.id, 0)) === eggName, itemName263(row.id, 0));
      ok(`named egg ${eggName} -> legacy type ${type}`, legacyTypeForEggItem(row.id, 0) === type, String(legacyTypeForEggItem(row.id, 0)));
    }
    ok(`named egg map ${eggName} row matches items.json`, !!row && NAMED_SPAWN_EGG_ROWS[row.id]?.type === type);
    ok(`base egg 383:${type} item name ${eggName}`, bare(itemName263(383, type)) === eggName, itemName263(383, type));
    ok(`spawnEggItemNameForLegacy(${type})`, spawnEggItemNameForLegacy(type) === eggName, String(spawnEggItemNameForLegacy(type)));
  }
  ok(`base egg 383:${type} -> legacy type`, legacyTypeForEggItem(383, type) === type, String(legacyTypeForEggItem(383, type)));
}
// Every one of the 88 named egg rows maps to its real egg item and legacy type.
for (const [rowId, info] of Object.entries(NAMED_SPAWN_EGG_ROWS)) {
  const row = ITEMS.find((it) => it && it.id === Number(rowId));
  ok(`named egg row ${rowId} ${info.egg}`,
    !!row && row.name === info.egg && info.type > 0 && legacyTypeForEggItem(row.id, 0) === info.type &&
    bare(itemName263(row.id, 0)) === info.egg,
    JSON.stringify({ row: row && row.name, info }));
}
ok('non-egg item is not a spawn egg', legacyTypeForEggItem(1, 0) === 0);
ok('invalid base egg damage is not a spawn egg', legacyTypeForEggItem(383, 9999) === 0);
ok('every named egg row maps to a non-zero legacy type',
  Object.values(NAMED_SPAWN_EGG_ROWS).every((r) => r && r.type > 0),
  JSON.stringify(Object.values(NAMED_SPAWN_EGG_ROWS).filter((r) => !r || !(r.type > 0))));

// ---- 5. natural spawn data -------------------------------------------------
const NATURAL_SAMPLE = [
  ['desert', 'creature', 'camel'], ['desert', 'monster', 'parched'],
  ['swamp', 'monster', 'bogged'], ['swamp', 'creature', 'frog'],
  ['mangrove_swamp', 'monster', 'bogged'], ['mangrove_swamp', 'creature', 'frog'],
  ['lush_caves', 'axolotls', 'axolotl'], ['sulfur_caves', 'monster', 'sulfur_cube'],
  ['crimson_forest', 'monster', 'hoglin'], ['crimson_forest', 'monster', 'piglin'],
  ['ocean', 'water_creature', 'nautilus'], ['warm_ocean', 'water_creature', 'nautilus'],
  ['bamboo_jungle', 'creature', 'panda'], ['jungle', 'creature', 'panda'],
  ['savanna', 'creature', 'armadillo'], ['badlands', 'creature', 'armadillo'],
  ['taiga', 'creature', 'fox'], ['snowy_taiga', 'creature', 'fox'],
  ['frozen_peaks', 'creature', 'goat'], ['jagged_peaks', 'creature', 'goat'],
  ['soul_sand_valley', 'creature', 'strider'], ['nether_wastes', 'creature', 'strider'],
  ['plains', 'monster', 'zombie_villager'], ['sulfur_caves', 'monster', 'zombie_villager'],
];
const naturalHas = (biome, cat, mob) => (naturalSpawns263(biome, cat) || []).some((e) => e.mob === mob);
for (const [biome, cat, mob] of NATURAL_SAMPLE) {
  ok(`natural spawn ${biome}/${cat}/${mob}`, naturalHas(biome, cat, mob), JSON.stringify(naturalSpawns263(biome, cat)));
}
ok('natural spawns accept minecraft: prefix', naturalHas('minecraft:desert', 'creature', 'camel'));
const EXPECTED_NATURAL_MOBS = ['armadillo', 'axolotl', 'bogged', 'camel', 'fox', 'frog', 'glow_squid', 'goat',
  'hoglin', 'nautilus', 'panda', 'parched', 'piglin', 'strider', 'sulfur_cube', 'zombie_villager'];
ok('NATURAL_SPAWN_MOBS263 matches fixture-derived roster',
  JSON.stringify([...NATURAL_SPAWN_MOBS263].sort()) === JSON.stringify(EXPECTED_NATURAL_MOBS),
  JSON.stringify(NATURAL_SPAWN_MOBS263));
ok('NATURAL_SPAWN_MOBS263 contains only known 39 mobs', NATURAL_SPAWN_MOBS263.every((m) => EXPECTED_NAMES.has(m)));
{
  const arr = Array.isArray(biomes263) ? biomes263 : biomes263.biomes;
  let bad = 0, checked = 0;
  for (const [idStr, entry] of Object.entries(NATURAL_SPAWNS263_BY_ID)) {
    const biome = arr.find((b) => b && b.id === Number(idStr));
    if (!biome) { bad++; continue; }
    const name = bare(biome.name);
    if (JSON.stringify(entry) !== JSON.stringify(NATURAL_SPAWNS263[name])) bad++;
    checked++;
  }
  ok('NATURAL_SPAWNS263_BY_ID matches name table via mc263-biomes.json', bad === 0 && checked > 0, `checked=${checked} bad=${bad}`);
  let shapeBad = 0;
  for (const entry of Object.values(NATURAL_SPAWNS263)) {
    for (const list of Object.values(entry)) {
      for (const e of list) {
        if (!EXPECTED_NAMES.has(e.mob) || !(e.weight > 0) || !Number.isInteger(e.min) || !Number.isInteger(e.max) || e.min < 1 || e.max < e.min) shapeBad++;
      }
    }
  }
  ok('natural spawn entries have valid mob/weight/count shape', shapeBad === 0, String(shapeBad));
}

console.log(`newmobs263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
