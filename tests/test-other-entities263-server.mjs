// Item 3 server rule path: real LocalServer end-to-end for boats, minecarts,
// item/glow frames, paintings, displays, fishing, leash, area effect cloud and
// conduit. Exercises onPlace / onUseEntity / /summon / ticks / drops / saves
// and the full 26.3 chunk entity NBT.
// Run: node tests/test-other-entities263-server.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, blockName263 } from '../app/js/world/ids263.js';
import { BOATS263 } from '../app/js/local/vanilla26/boats263.js';
import { CART_TYPES263 } from '../app/js/local/vanilla26/minecarts263.js';
import { PAINTING_VARIANTS263, frameMapInfo263, frameHitbox263 } from '../app/js/local/vanilla26/frames-paintings263.js';
import { CONDUIT_FRAME_POSITIONS263, conduitRange263 } from '../app/js/local/vanilla26/conduit263.js';
import {
  updateDisplay263, sampleDisplay263, billboardRotation263, displayTick263, spawnDisplays263,
} from '../app/js/local/vanilla26/display263.js';
import { spawnClouds263 } from '../app/js/local/vanilla26/area-cloud263.js';
import { spawnLeashKnots263, tickLeash263 } from '../app/js/local/vanilla26/leash263.js';
import { NbtList, NBT_TAG, writeNbt, readNbt, plain } from '../app/js/modules/shared.js';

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
initBlocks263(blocks263);
initItems263(items263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const rowId = (name) => {
  const r = items18.find((x) => x.name === name);
  if (!r) throw new Error('items.json has no row named ' + name);
  return r.id;
};
const nameOf = (id) => (items18.find((r) => r.id === (id | 0)) || {}).name || '';
const drops = (s) => [...s.drops.values()].map((d) => ({ id: d.item.id, count: d.item.count, name: nameOf(d.item.id) }));
const held = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; return stack; };
const clear = (s) => { s.sent.length = 0; };
const pkts = (s, name) => s.sent.filter((p) => p && p.name === name);

function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const world = new Map();
  s.world = world;
  s.generator = 'legacy'; s.seed = '42'; s.seedString = '42';
  s.dim = 0; s.dims = 0; s.tickN = 1; s.time = 1000; s.age = 0; s.dimState = {};
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map();
  s.disp = new Map(); s.hoppers = new Map(); s.furnaces = new Map(); s.campfires = new Map();
  s.brews = new Map(); s.beacons = new Map(); s.anvils = new Map(); s.enchants = new Map();
  s.signs = new Map(); s.chestLoot = new Map(); s.conduits = new Map(); s.shulkers = new Map();
  s.pots = new Map(); s.banners = new Map(); s.jukes = new Map(); s.skulls = new Map();
  s.noteTune = new Map(); s.cmdb = null; s.rsDetect = null; s.rsWeighted = null; s.rsSens = null;
  s.rsRails = null; s.rsHooks = null; s.rsNote = null; s.rsAnalog = new Map(); s.rsPow = new Map();
  s.rsCompLvl = new Map(); s.rsTorchOut = null; s.rsFluid = null; s.rsFire = null; s.rsGrow = null;
  s.rsQueue = null; s.rsObsQ = null; s.rsTorchQ = null; s.rsLampQ = null; s.rsButtons = null; s.rsTorchTog = null;
  s.eggHatch = null;
  s.carts = new Map(); s.boats = new Map(); s.displays = new Map(); s.leashKnots = new Map();
  s.lingered = new Map(); s.paintings = []; s.frames = []; s.stands = []; s.arrows = [];
  s.potions = new Map(); s.pearls = new Map(); s.shots = new Map(); s.drops = new Map(); s.orbs = new Map();
  s.tnts = new Map(); s.crystals = null; s.dragonKilled = false;
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = opts.gameMode === undefined ? 0 : opts.gameMode;
  s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = new Map(); s.hurtCd = 0; s.blockT = 0; s.fallStart = null;
  s.rules = { doTileDrops: true, doEntityDrops: true, doMobSpawning: false, keepInventory: true, randomTickSpeed: 0 };
  s.allowCheats = true; s.sneaking = false; s.raining = false; s.thundering = false;
  s.ridingBoat = -1; s.ridingCart = -1; s.ridingHorse = -1; s.ridingPig = -1;
  s.openWin = null; s._leashSent = null;
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: s.gameMode, player: { invulnerable: false, creative: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
    handlePacket: (p) => { s.sent.push(p); },
  };
  s.sinv = { main: new Array(36).fill(null), armor: [null, null, null, null], craft: [null, null, null, null], cursor: null };
  s.sinv.game = s.game; s.game.inventory = s.sinv; s.game.items = { maxStack: () => 64 };
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it, motion) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it }, motion }); return id; };
  s.spawnXp = () => {};
  s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {}; s.addExhaustion = () => {};
  s.noHarm = () => s.gameMode === 1 || s.gameMode === 3;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map([[346, 64], [359, 238]]);
  s.stackSize = new Map();
  s.poweredAt = () => false;
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.trySpongeAbsorb = () => {}; s.tryPowderHarden = () => {};
  s.isOpaqueCube = () => true;
  s.mod = { loot: new Map() };
  s.getBlock = (x, y, z) => world.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, cell) => { if (!cell) world.delete(x + ',' + y + ',' + z); else world.set(x + ',' + y + ',' + z, cell); return true; };
  s.put = (x, y, z, cell) => s.setBlock(x, y, z, cell);
  s.chat = () => {};
  return s;
}

function withMobs(s) {
  const mobs = new Mobs(s);
  s.mobs = mobs;
  if (typeof mobs !== 'object') throw new Error('Mobs did not construct');
  return mobs;
}

// ===========================================================================
// 1. Boats and chest boats: all 22 real 26.3 types place through onPlace
// ===========================================================================
{
  const s = makeServer();
  ok('boats: 22 real 26.3 boat/chest-boat types', BOATS263.length === 22);
  let placed = 0, badPacket = null, badConsume = null;
  for (const info of BOATS263) {
    const x = 1 + (info.index % 11) * 3, z = 1 + Math.floor(info.index / 11) * 3;
    s.put(x, 64, z, st(8, 0)); // water cell at target
    clear(s);
    const stack = item(rowId(info.itemName), { count: 2 });
    held(s, stack);
    s.onPlace({ location: { x, y: 63, z }, face: 1, item: null });
    const spawn = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:' + info.entityName);
    const rec = s.boats.has(info.index + 1000) ? s.boats.get(info.index + 1000) : null;
    if (!rec) {
      // eid allocation may shift with other packets; find the boat by entityName
      for (const b of s.boats.values()) if (b.entityName === info.entityName) { /* found */ }
    }
    const boat = rec || [...s.boats.values()].find((b) => b.entityName === info.entityName);
    if (!boat || !spawn || spawn.objectData !== info.index || spawn.chest !== info.chest ||
        !spawn.entity263 || spawn.entity263.id !== info.entityId || spawn.entity263.width !== 1.375 ||
        spawn.entity263.height !== 0.5625 || spawn.boatType !== info.wood) {
      badPacket = info.itemName + ' ' + JSON.stringify(spawn && { od: spawn.objectData, e: spawn.entity263, bt: spawn.boatType });
      break;
    }
    if (stack.count !== 1) { badConsume = info.itemName + ' count ' + stack.count; break; }
    placed++;
  }
  ok('boats: all 22 place through onPlace with real 26.3 spawn packet fields', placed === 22 && !badPacket, badPacket || String(placed));
  ok('boats: onPlace consumes one item per boat in survival', !badConsume, badConsume || '');
  ok('boats: legacy item 333 resolves to oak_boat', BOATS263[0].entityName === 'oak_boat' && BOATS263[0].index === 0);
}

// Boat ride / paddle / break / chest contents / chest window
{
  const s = makeServer();
  s.put(30, 64, 30, st(8, 0));
  s.pos = { x: 30.5, y: 65, z: 29.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('spruce_chest_boat'), { count: 1 }));
  s.onPlace({ location: { x: 30, y: 63, z: 30 }, face: 1, item: null });
  const boatId = [...s.boats.keys()][0];
  const b = s.boats.get(boatId);
  ok('chest boat placed as spruce_chest_boat with 27 slots',
    b && b.chest && b.entityName === 'spruce_chest_boat' && b.slots.length === 27 && b.x === 30.5 && b.y === 65 && b.z === 30.5);
  // chest window via sneak-use
  clear(s);
  s.sneaking = true; held(s, null);
  s.onUseEntity({ target: boatId, mouse: 0 });
  const ow = pkts(s, 'open_window')[0];
  ok('chest boat: sneak-use opens a 27-slot chest window',
    ow && ow.slotCount === 27 && s.openWin && s.openWin.boatKey === boatId && s.openWin.id === 19, JSON.stringify(ow));
  s.openWin = null; s.sneaking = false;
  // normal use boards
  clear(s);
  s.onUseEntity({ target: boatId, mouse: 0 });
  ok('chest boat: normal use boards the boat', s.ridingBoat === boatId &&
    pkts(s, 'attach_entity').some((p) => p.vehicleId === boatId && p.entityId === 1 && !p.leash));
  // use while riding opens the chest
  clear(s);
  s.onUseEntity({ target: boatId, mouse: 0 });
  ok('chest boat: use while riding opens the chest (26.3)',
    pkts(s, 'open_window').length === 1 && s.openWin && s.openWin.boatKey === boatId);
  s.openWin = null;
  // paddle tick
  s.boatInput = { fwd: 1, side: 0 };
  const z0 = b.z;
  const px0 = s.pos.x;
  for (let i = 0; i < 5; i++) { s.tickN++; s.boatsTick(); }
  ok('boat: paddle input moves the ridden 26.3 boat and rider', b.z !== z0 && s.pos.z !== z0 + 0.5 - 0.5 && (s.pos.x !== px0 || b.z !== z0),
    `b.z ${z0}->${b.z} pos ${s.pos.x},${s.pos.z}`);
  clear(s);
  s.onAction({ action: 0 });
  ok('boat: dismount leaves the boat and sends attach_entity -1', s.ridingBoat === -1 &&
    pkts(s, 'attach_entity').some((p) => p.vehicleId === -1));
  // chest contents drop on break
  b.slots[0] = item(rowId('diamond'), { count: 3 });
  s.drops.clear();
  clear(s);
  s.boatBreak(boatId, false);
  const dr = drops(s);
  ok('chest boat: break drops the spruce_chest_boat item row', dr.some((d) => d.name === 'spruce_chest_boat' && d.count === 1), JSON.stringify(dr));
  ok('chest boat: break drops its chest contents', dr.some((d) => d.name === 'diamond' && d.count === 3), JSON.stringify(dr));
  ok('chest boat: break destroys the entity', !s.boats.has(boatId) && pkts(s, 'entity_destroy').some((p) => p.entityIds.includes(boatId)));
}
// Boat attack break drops its own item; crash drops planks + sticks
{
  const s = makeServer();
  s.put(40, 64, 40, st(8, 0));
  held(s, item(rowId('bamboo_raft'), { count: 1 }));
  s.onPlace({ location: { x: 40, y: 63, z: 40 }, face: 1, item: null });
  const id = [...s.boats.keys()][0];
  held(s, null);
  for (let i = 0; i < 5; i++) s.onUseEntity({ target: id, mouse: 1 });
  ok('boat: attacking a bamboo_raft breaks it and drops bamboo_raft',
    !s.boats.has(id) && drops(s).some((d) => d.name === 'bamboo_raft'), JSON.stringify(drops(s)));
  s.drops.clear();
  held(s, item(rowId('oak_boat'), { count: 1 }));
  s.onPlace({ location: { x: 40, y: 63, z: 40 }, face: 1, item: null });
  const id2 = [...s.boats.keys()][0];
  s.boatBreak(id2, true);
  const crash = drops(s);
  ok('boat: destroyed boat drops its own item (26.3 has no crash planks/sticks)',
    crash.some((d) => d.name === 'oak_boat' && d.count === 1) && !crash.some((d) => d.name === 'oak_planks' || d.name === 'stick'),
    JSON.stringify(crash));
}

// ===========================================================================
// 2. Minecarts: 7 types, placement, ride, rail physics, drops, contents
// ===========================================================================
{
  const s = makeServer();
  ok('carts: 7 real 26.3 minecart types', CART_TYPES263.length === 7 &&
    CART_TYPES263.map((c) => c.entityId).join(',') === '86,25,57,137,125,66,29',
    CART_TYPES263.map((c) => c.entityId).join(','));
  let placed = 0, bad = null, consumeBad = null;
  for (const info of CART_TYPES263.filter((c) => c.obtainable)) {
    const x = 1 + info.type * 3, z = 5;
    s.put(x, 64, z, st(66, 0));
    clear(s);
    const stack = item(rowId(info.itemName), { count: 2 });
    held(s, stack);
    s.onPlace({ location: { x, y: 63, z }, face: 1, item: null });
    const spawn = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:' + info.entityName);
    if (!spawn || spawn.cartKind !== info.kind || spawn.objectData !== info.type || !spawn.entity263 ||
        spawn.entity263.id !== info.entityId || spawn.entity263.width !== 0.98 || spawn.entity263.height !== 0.7) {
      bad = info.itemName + ' ' + JSON.stringify(spawn);
      break;
    }
    if (stack.count !== 1) { consumeBad = info.itemName; break; }
    placed++;
  }
  ok('carts: all 6 obtainable items place on rails with 26.3 entity/cartKind fields', placed === 6 && !bad, bad || String(placed));
  ok('carts: placement consumes one cart item', !consumeBad, consumeBad || '');
  // spawner + command carts via /summon (7th type has no item)
  s.gameMode = 1; s.game.gameMode = 1;
  clear(s);
  s._onCommand('summon spawner_minecart 20 64 20');
  const sp = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:spawner_minecart');
  ok('carts: /summon spawner_minecart creates real 26.3 spawner cart (id 125)',
    !!sp && sp.cartKind === 'spawner_minecart' && sp.entity263.id === 125 && sp.objectData === 4, JSON.stringify(sp));
  clear(s);
  s._onCommand('summon command_block_minecart 22 64 22');
  ok('carts: /summon command_block_minecart creates real 26.3 cart (id 29)',
    pkts(s, 'spawn_entity').some((p) => p.name263 === 'minecraft:command_block_minecart' && p.entity263.id === 29));
  s.gameMode = 0; s.game.gameMode = 0;
}
// cart ride / rail physics / chest minecart window
{
  const s = makeServer();
  s.put(30, 64, 30, st(66, 0));
  held(s, item(rowId('chest_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 30, y: 63, z: 30 }, face: 1, item: null });
  const id = [...s.carts.keys()][0];
  const c = s.carts.get(id);
  c.slots[0] = item(rowId('emerald'), { count: 2 });
  clear(s);
  s.onUseEntity({ target: id, mouse: 0 });
  const ow = pkts(s, 'open_window')[0];
  ok('chest minecart: use opens a 27-slot container window', ow && ow.slotCount === 27 && s.openWin && s.openWin.cartKey === id);
  s.openWin = null;
  // rideable minecart boards and rolls on the rail
  s.put(31, 64, 30, st(66, 0));
  s.sinv.main[0] = null;
  held(s, item(rowId('minecart'), { count: 1 }));
  s.onPlace({ location: { x: 31, y: 63, z: 30 }, face: 1, item: null });
  const rid = [...s.carts.keys()].find((k) => k !== id);
  const rc = s.carts.get(rid);
  s.pos = { x: 31.5, y: 64, z: 29.5, yaw: 0, pitch: 0, onGround: true };
  held(s, null);
  clear(s);
  s.onUseEntity({ target: rid, mouse: 0 });
  ok('minecart: normal use boards the rideable cart', s.ridingCart === rid &&
    pkts(s, 'attach_entity').some((p) => p.vehicleId === rid && p.entityId === 1));
  rc.vz = 0.12;
  const z0 = rc.z;
  for (let i = 0; i < 3; i++) { s.tickN++; s.cartsTick(); }
  ok('minecart: rail physics move the cart along the rail and carry the rider', rc.z > z0 && s.ridingCart === rid && s.pos.z > 29.9,
    `z ${z0}->${rc.z} pos.z ${s.pos.z}`);
}
// cart drops + contents + fuel + TNT + spawner drops + hopper suction
{
  const s = makeServer();
  // chest minecart breaks and drops cart + contents
  s.put(30, 64, 30, st(66, 0));
  held(s, item(rowId('chest_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 30, y: 63, z: 30 }, face: 1, item: null });
  const chestId = [...s.carts.keys()][0];
  s.carts.get(chestId).slots[0] = item(rowId('diamond'), { count: 2 });
  s.drops.clear(); held(s, null);
  for (let i = 0; i < 5; i++) s.onUseEntity({ target: chestId, mouse: 1 });
  ok('chest minecart: breaking drops the chest_minecart item + contents',
    !s.carts.has(chestId) && drops(s).some((d) => d.name === 'chest_minecart') && drops(s).some((d) => d.name === 'diamond' && d.count === 2),
    JSON.stringify(drops(s)));
  // hopper minecart break drops hopper_minecart + contents
  s.put(33, 64, 30, st(66, 0));
  held(s, item(rowId('hopper_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 33, y: 63, z: 30 }, face: 1, item: null });
  const hopId = [...s.carts.keys()][0];
  s.carts.get(hopId).slots[0] = item(rowId('iron_ingot'), { count: 4 });
  s.drops.clear(); held(s, null);
  s.cartsTick(); // hopper suction tick (nothing above)
  for (let i = 0; i < 5; i++) s.onUseEntity({ target: hopId, mouse: 1 });
  ok('hopper minecart: breaking drops hopper_minecart + contents',
    drops(s).some((d) => d.name === 'hopper_minecart') && drops(s).some((d) => d.name === 'iron_ingot' && d.count === 4),
    JSON.stringify(drops(s)));
  // furnace cart break + fuel via coal
  s.put(36, 64, 30, st(66, 0));
  held(s, item(rowId('furnace_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 36, y: 63, z: 30 }, face: 1, item: null });
  const furId = [...s.carts.keys()][0];
  held(s, item(rowId('coal'), { count: 2 }));
  s.pos = { x: 36.5, y: 64.35, z: 29.5, yaw: 0, pitch: 0, onGround: true };
  s.onUseEntity({ target: furId, mouse: 0 });
  ok('furnace minecart: coal adds 3600 fuel and consumes one coal',
    s.carts.get(furId).fuel === 3600 && s.sinv.main[0].count === 1, `fuel=${s.carts.get(furId).fuel}`);
  s.drops.clear(); held(s, null);
  for (let i = 0; i < 5; i++) s.onUseEntity({ target: furId, mouse: 1 });
  ok('furnace minecart: breaking drops furnace_minecart', drops(s).some((d) => d.name === 'furnace_minecart'), JSON.stringify(drops(s)));
  // TNT cart fuses 80 ticks then explodes with power 4 and drops nothing
  s.put(39, 64, 30, st(66, 0));
  held(s, item(rowId('tnt_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 39, y: 63, z: 30 }, face: 1, item: null });
  const tntId = [...s.carts.keys()][0];
  const tc = s.carts.get(tntId);
  let boom = null;
  s.explode = (x, y, z, power) => { boom = { x, y, z, power }; };
  tc.fuse = 2; tc.vx = 0.05; s.drops.clear();
  for (let i = 0; i < 3; i++) s.cartsTick();
  ok('tnt minecart: fuse counts down, explodes with power 4 and drops nothing',
    !s.carts.has(tntId) && boom && boom.power === 4 && drops(s).length === 0, JSON.stringify({ boom, d: drops(s) }));
  // spawner + command block carts drop plain minecart
  for (const nm of ['spawner_minecart', 'command_block_minecart']) {
    s.carts.clear(); s.drops.clear(); held(s, null);
    s._onCommand('summon ' + nm + ' 42 64 30');
    const id = [...s.carts.keys()][0];
    for (let i = 0; i < 5; i++) s.onUseEntity({ target: id, mouse: 1 });
    ok(nm + ': breaking drops a plain minecart item', drops(s).length === 1 && drops(s)[0].name === 'minecart', JSON.stringify(drops(s)));
  }
  // hopper minecart sucks from a hopper above
  s.carts.clear(); s.drops.clear(); s.hoppers.clear();
  s.gameMode = 1; held(s, item(rowId('hopper_minecart'), { count: 1 }));
  s.put(50, 64, 30, st(66, 0));
  s.onPlace({ location: { x: 50, y: 63, z: 30 }, face: 1, item: null });
  s.gameMode = 0;
  const hid = [...s.carts.keys()][0];
  s.put(50, 65, 30, st(154, 0));
  s.hoppers.set('50,65,30', { slots: [item(rowId('diamond'), { count: 3 }), null, null, null, null], cd: 99 });
  s.cartsTick();
  s.cartsTick();
  s.cartsTick();
  s.cartsTick();
  ok('hopper minecart: pulls items from a container above',
    s.carts.get(hid).slots[0] && s.carts.get(hid).slots[0].id === rowId('diamond') && s.carts.get(hid).slots[0].count === 3,
    JSON.stringify(s.carts.get(hid).slots));
}

// ===========================================================================
// 3. Hoppers <-> chest boats and minecart chests, hopper minecart <-> boats
// ===========================================================================
{
  const s = makeServer();
  // chest boat overlapping cell (60,65,60) with a hopper below at (60,64,60)
  s.boats.set(900, { id: 900, eid: 900, x: 60.5, y: 65, z: 60.5, yaw: 0, typeIndex: 1, chest: true,
    entityName: 'oak_chest_boat', slots: new Array(27).fill(null) });
  s.boats.get(900).slots[0] = item(rowId('diamond'), { count: 2 });
  s.put(60, 64, 60, st(154, 0));
  s.hoppers.set('60,64,60', { slots: [null, null, null, null, null], cd: 0 });
  s.hoppersTick();
  ok('hopper: pulls one item per transfer out of a chest boat above',
    s.hoppers.get('60,64,60').slots[0] && s.hoppers.get('60,64,60').slots[0].id === rowId('diamond') &&
    s.hoppers.get('60,64,60').slots[0].count === 1 && s.boats.get(900).slots[0] && s.boats.get(900).slots[0].count === 1,
    JSON.stringify({ h: s.hoppers.get('60,64,60').slots, b: s.boats.get(900).slots[0] }));
  // hopper above pushes into a chest boat below: boat cell (62,64,62)
  s.boats.set(901, { id: 901, eid: 901, x: 62.5, y: 64, z: 62.5, yaw: 0, typeIndex: 3, chest: true,
    entityName: 'oak_chest_boat', slots: new Array(27).fill(null) });
  s.put(62, 65, 62, st(154, 0));
  s.hoppers.set('62,65,62', { slots: [item(rowId('emerald'), { count: 5 }), null, null, null, null], cd: 0 });
  s.hoppersTick();
  ok('hopper: pushes one item per transfer into a chest boat below',
    s.boats.get(901).slots[0] && s.boats.get(901).slots[0].id === rowId('emerald') &&
    s.boats.get(901).slots[0].count === 1 && s.hoppers.get('62,65,62').slots[0].count === 4, JSON.stringify(s.boats.get(901).slots[0]));
  // hopper pushes into a chest minecart and pulls from a chest minecart
  s.carts.set(910, { id: 910, type: 1, kind: 'chest_minecart', x: 64.5, y: 63.35, z: 64.5, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    hp: 2, age: 0, fuel: 0, slots: new Array(27).fill(null) });
  s.put(64, 64, 64, st(154, 0));
  s.hoppers.set('64,64,64', { slots: [item(rowId('gold_ingot'), { count: 3 }), null, null, null, null], cd: 0 });
  s.hoppersTick();
  ok('hopper: pushes one item into a chest minecart below',
    s.carts.get(910).slots[0] && s.carts.get(910).slots[0].id === rowId('gold_ingot') && s.carts.get(910).slots[0].count === 1,
    JSON.stringify(s.carts.get(910).slots[0]));
  s.carts.get(910).slots[0] = null;
  s.carts.get(910).slots[1] = item(rowId('iron_ingot'), { count: 2 });
  s.carts.get(910).y = 65.35; // cart sits in the cell above (66,64,66) hopper
  s.put(66, 64, 66, st(154, 0));
  s.hoppers.set('66,64,66', { slots: [null, null, null, null, null], cd: 0 });
  s.carts.get(910).x = 66.5; s.carts.get(910).z = 66.5;
  s.hoppersTick();
  ok('hopper: pulls one item from a chest minecart above',
    s.hoppers.get('66,64,66').slots.some((it) => it && it.id === rowId('iron_ingot') && it.count === 1), JSON.stringify(s.hoppers.get('66,64,66').slots));
  // (slot 0 held the gold ingot pushed above; the hopper pulls the first stack)
  // hopper minecart pulls from chest boat above and pushes into a chest boat/hopper below
  s.carts.set(920, { id: 920, type: 5, kind: 'hopper_minecart', x: 70.5, y: 64.35, z: 70.5, vx: 0, vz: 0, vy: 0, yaw: 0, pitch: 0,
    hp: 2, age: 0, fuel: 0, slots: [null, null, null, null, null], railDet: null });
  s.boats.set(902, { id: 902, eid: 902, x: 70.5, y: 65, z: 70.5, yaw: 0, typeIndex: 1, chest: true,
    entityName: 'oak_chest_boat', slots: new Array(27).fill(null) });
  s.boats.get(902).slots[0] = item(rowId('diamond'), { count: 4 });
  // rail so cart tick does not derail/fall
  s.put(70, 64, 70, st(66, 0));
  s.put(70, 63, 70, st(154, 0)); // hopper below for pushing
  s.hoppers.set('70,63,70', { slots: [null, null, null, null, null], cd: 99 });
  s.tickN = 5; // not a push tick: only the pull from the boat above happens
  s.cartsTick();
  ok('hopper minecart: pulls items from a chest boat above',
    s.carts.get(920).slots.some((it) => it && it.id === rowId('diamond') && it.count === 1) &&
    s.boats.get(902).slots[0].count === 3, JSON.stringify({ c: s.carts.get(920).slots, b: s.boats.get(902).slots[0] }));
  s.carts.get(920).x = 70.5; s.carts.get(920).y = 64.35; s.carts.get(920).z = 70.5;
  for (let i = 0; i < 4; i++) { s.tickN = 8 + i * 4; s.carts.get(920).x = 70.5; s.carts.get(920).z = 70.5; s.cartsTick(); }
  ok('hopper minecart: pushes items into a hopper below on the 4-tick cadence',
    s.hoppers.get('70,63,70').slots.some((it) => it && it.id === rowId('diamond') && it.count >= 1),
    JSON.stringify(s.hoppers.get('70,63,70').slots));
}

// ===========================================================================
// 4. Item frames and glow item frames
// ===========================================================================
{
  const s = makeServer();
  s.put(100, 64, 100, st(1, 0));
  s.put(100, 65, 100, st(1, 0));
  s.put(100, 64, 102, st(1, 0));
  s.pos = { x: 100.5, y: 65, z: 100.5, yaw: 0, pitch: 0, onGround: true };
  clear(s);
  held(s, item(389, { count: 2 }));
  s.onPlace({ location: { x: 100, y: 64, z: 100 }, face: 3, item: null });
  const f1 = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:item_frame');
  ok('item_frame: placed on wall with 26.3 entity (id 74, 0.5x0.5)',
    !!f1 && f1.glow === false && f1.entity263.id === 74 && f1.entity263.width === 0.5 && f1.entity263.height === 0.5 &&
    s.frames.length === 1 && s.frames[0].x === 100 && s.frames[0].y === 64 && s.frames[0].z === 101, JSON.stringify(f1));
  ok('item_frame: placement consumes one frame item', s.sinv.main[0].count === 1);
  clear(s);
  held(s, item(6249, { count: 1 }));
  s.onPlace({ location: { x: 100, y: 65, z: 100 }, face: 3, item: null });
  const f2 = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:glow_item_frame');
  ok('glow_item_frame: placed with glow flag and real entity id 61',
    !!f2 && f2.glow === true && f2.entity263.id === 61 && f2.entity263.width === 0.5 && s.frames.length === 2, JSON.stringify(f2));
  const fr1 = s.frames[0], fr2 = s.frames[1];
  // insert item and rotate
  clear(s);
  held(s, item(rowId('diamond'), { count: 5 }));
  s.onUseEntity({ target: fr1.eid, mouse: 0 });
  const meta = pkts(s, 'entity_metadata').find((p) => p.entityId === fr1.eid);
  ok('item_frame: use inserts one held item and syncs metadata 9/10 (item, rotation)',
    fr1.item && fr1.item.id === rowId('diamond') && fr1.item.count === 1 && s.sinv.main[0].count === 4 &&
    meta && meta.metadata[9] && meta.metadata[9].id === rowId('diamond') && meta.metadata[10] === 0,
    JSON.stringify({ item: fr1.item, meta: meta && meta.metadata }));
  held(s, null);
  clear(s);
  s.onUseEntity({ target: fr1.eid, mouse: 0 });
  s.onUseEntity({ target: fr1.eid, mouse: 0 });
  const rot = pkts(s, 'entity_metadata').filter((p) => p.entityId === fr1.eid && p.metadata[10] !== undefined);
  ok('item_frame: empty-hand use rotates the item (rotation 1 -> 2)',
    fr1.rotation === 2 && rot.length === 2 && rot[1].metadata[10] === 2, `rotation=${fr1.rotation}`);
  // map in frame (legacy id 358 with damage map id)
  held(s, item(358, { damage: 7, count: 1 }));
  s.onUseEntity({ target: fr2.eid, mouse: 0 });
  const mi = frameMapInfo263(fr2);
  ok('glow_item_frame: map-in-frame shows map id and rotation % 4',
    mi.isMap && mi.mapId === 7 && mi.rotationStep === 0, JSON.stringify(mi));
  // canonical 26.3 filled_map stack with MapId NBT
  const mapStack = item(358, { count: 1, damage: 0, itemId263: 1238, name: 'filled_map', nbt: { MapId: 9 } });
  const mi2 = frameMapInfo263({ item: mapStack, rotation: 5 });
  ok('map-in-frame: canonical 26.3 filled_map MapId 9 and rotation 5 % 4 = 1',
    mi2.isMap && mi2.mapId === 9 && mi2.rotationStep === 1, JSON.stringify(mi2));
  // hitbox from 26.3 dims
  const hb = frameHitbox263(fr1);
  ok('item_frame: hitbox is 0.75 x 0.75 x 0.0625 centred in front of the wall',
    Math.abs((hb.maxX - hb.minX) - 0.75) < 1e-9 && Math.abs((hb.maxY - hb.minY) - 0.75) < 1e-9 &&
    Math.abs((hb.maxZ - hb.minZ) - 0.0625) < 1e-9, JSON.stringify(hb));
  // left-click removes item first, then breaks the frame with right drop
  s.drops.clear(); clear(s);
  s.onUseEntity({ target: fr1.eid, mouse: 1 });
  ok('item_frame: first left-click drops the item and keeps the frame',
    s.frames.includes(fr1) && fr1.item === null && drops(s).some((d) => d.name === 'diamond'), JSON.stringify(drops(s)));
  s.drops.clear();
  s.onUseEntity({ target: fr1.eid, mouse: 1 });
  ok('item_frame: second left-click breaks the frame and drops item_frame (389)',
    !s.frames.includes(fr1) && drops(s).some((d) => d.id === rowId('item_frame')) &&
    pkts(s, 'entity_destroy').some((p) => p.entityIds.includes(fr1.eid)), JSON.stringify(drops(s)));
  // glow frame drops map then glow_item_frame row 6249
  s.drops.clear();
  s.onUseEntity({ target: fr2.eid, mouse: 1 });
  ok('glow_item_frame: first hit drops the map', drops(s).some((d) => d.name === 'filled_map'), JSON.stringify(drops(s)));
  s.drops.clear();
  s.onUseEntity({ target: fr2.eid, mouse: 1 });
  ok('glow_item_frame: break drops glow_item_frame (real 26.3 row 6249)',
    drops(s).some((d) => d.id === rowId('glow_item_frame') && d.id === 6249), JSON.stringify(drops(s)));
}

// ===========================================================================
// 5. Paintings: all 51 variants, wall place, break drop
// ===========================================================================
{
  ok('paintings: 51 real 26.3 variants', PAINTING_VARIANTS263.length === 51 &&
    PAINTING_VARIANTS263.every((v) => v.width >= 1 && v.width <= 4 && v.height >= 1 && v.height <= 4));
  const s = makeServer();
  // 5x5 wall at z=110 for x=-3..3, y=63..68
  for (let x = -4; x <= 4; x++) for (let y = 62; y <= 69; y++) s.put(x, y, 110, st(1, 0));
  s.pos = { x: 0.5, y: 66, z: 110.5, yaw: 0, pitch: 0, onGround: true };
  const seen = new Set();
  const savedRand = Math.random;
  let placeBad = null;
  for (let k = 0; k < 12; k++) {
    // deterministic rand so several different variants get picked
    Math.random = () => ((k * 0.137 + 0.01) % 1);
    clear(s);
    held(s, item(rowId('painting'), { count: 2 }));
    s.onPlace({ location: { x: 0, y: 66, z: 110 }, face: 3, item: null });
    const pt = s.paintings[s.paintings.length - 1];
    const pkt = pkts(s, 'spawn_entity_painting').pop();
    if (!pt || !pkt || !pkt.entity263 || pkt.entity263.id !== 94 || pkt.variant !== pt.variant ||
        pkt.width !== pt.w || pkt.height !== pt.h || !PAINTING_VARIANTS263.some((v) => v.id === pkt.variant && v.width === pkt.width && v.height === pkt.height)) {
      placeBad = JSON.stringify({ pt, pkt });
      break;
    }
    seen.add(pt.variant);
    if (s.sinv.main[0].count !== 1) { placeBad = 'held count ' + s.sinv.main[0].count; break; }
    // break the painting with a left click
    const eid = pt.eid;
    s.drops.clear();
    held(s, null);
    s.onUseEntity({ target: eid, mouse: 1 });
    if (s.paintings.includes(pt) || !drops(s).some((d) => d.id === rowId('painting'))) {
      placeBad = 'break drop ' + JSON.stringify(drops(s));
      break;
    }
  }
  Math.random = savedRand;
  ok('paintings: place on wall with real full-size variant, packet fields and break drops painting item',
    !placeBad && seen.size >= 4, placeBad || ('variants seen ' + seen.size));
}

// ===========================================================================
// 6. Display entities: /summon item/block/text, defaults, interpolation, billboard
// ===========================================================================
{
  const s = makeServer();
  s.gameMode = 1; s.game.gameMode = 1;
  clear(s);
  s._onCommand('summon item_display 1.5 65 1.5 {transformation:{translation:[0f,0.5f,0f],scale:[1f,1f,1f]},billboard:"vertical",item:{id:"minecraft:diamond",count:1},view_range:0.5f}');
  let d = [...s.displays.values()][0];
  let pkt = pkts(s, 'spawn_entity_display').pop();
  ok('item_display: /summon makes real 26.3 entity 73 with SNBT transform/item/billboard',
    !!d && d.displayType === 'item' && d.entityId === 73 && d.data.item && d.data.item.name === 'minecraft:diamond' &&
    d.data.billboard === 'vertical' && d.data.view_range === 0.5 &&
    Math.abs(d.data.transformation.translation[1] - 0.5) < 1e-9 && d.data.item_stack && d.data.item_stack.id === rowId('diamond'),
    JSON.stringify(d && { id: d.entityId, item: d.data.item, bb: d.data.billboard, tr: d.data.transformation }));
  ok('item_display: spawn packet has 26.3 name/entity/dims 0x0 and data',
    !!pkt && pkt.name263 === 'minecraft:item_display' && pkt.entity263.id === 73 && pkt.entity263.width === 0 && pkt.entity263.height === 0 &&
    pkt.data && pkt.displayType === 'item' && pkt.data.billboard === 'vertical', JSON.stringify(pkt && { n: pkt.name263, e: pkt.entity263 }));
  clear(s);
  s._onCommand('summon block_display 2.5 65 2.5 {block_state:"minecraft:oak_planks",billboard:"horizontal"}');
  const db = [...s.displays.values()].find((x) => x.displayType === 'block');
  ok('block_display: /summon resolves the 26.3 block state and entity 15',
    !!db && db.entityId === 15 && db.data.block_state && db.data.block_state.name === 'minecraft:oak_planks' &&
    typeof db.data.block_state.state === 'number' && db.data.billboard === 'horizontal',
    JSON.stringify(db && { id: db.entityId, bs: db.data.block_state }));
  clear(s);
  s._onCommand('summon text_display 3.5 65 3.5 {text:"Hello 26.3",billboard:"center",interpolation_duration:10,transformation:{translation:[0f,1f,0f]},background:-16777216,shadow:true}');
  const dt = [...s.displays.values()].find((x) => x.displayType === 'text');
  const tpk = pkts(s, 'spawn_entity_display').pop();
  ok('text_display: /summon keeps text, line_width/background defaults, shadow flag and entity 135',
    !!dt && dt.entityId === 135 && dt.data.text === 'Hello 26.3' && dt.data.line_width === 200 &&
    dt.data.background === -16777216 && dt.data.shadow === true && dt.data.billboard === 'center' &&
    dt.data.interpolation_duration === 10 && tpk && tpk.entity263.id === 135,
    JSON.stringify(dt && { id: dt.entityId, text: dt.data.text, lw: dt.data.line_width, bg: dt.data.background, sh: dt.data.shadow }));
  // transform interpolation: update translation then sample at halfway
  clear(s);
  s.tickN = 10;
  const updated = updateDisplay263(s, d.eid, '{transformation:{translation:[1f,0.5f,0f],scale:[1f,1f,1f]},billboard:"vertical",interpolation_duration:10}');
  const upPkt = pkts(s, 'display_update').pop();
  ok('display: update sends display_update with interpolationStart and keeps prevData',
    !!updated && upPkt && upPkt.interpolationStart === 10 && !!updated.prevData && upPkt.data.transformation.translation[0] === 1,
    JSON.stringify(upPkt && { eid: upPkt.entityId, start: upPkt.interpolationStart }));
  const mid = sampleDisplay263(updated, 15, 0);
  ok('display: transform interpolation is at the midpoint at tick 15 (t=0.5)',
    Math.abs(mid.transformation.translation[0] - 0.5) < 1e-9 && Math.abs(mid.transformation.translation[1] - 0.5) < 1e-9,
    JSON.stringify(mid.transformation.translation));
  const end = sampleDisplay263(updated, 25, 0);
  ok('display: transform interpolation reaches the final transform at tick 25', Math.abs(end.transformation.translation[0] - 1) < 1e-9);
  s.tickN = 25; displayTick263(s);
  ok('display: displayTick clears prevData once interpolation_duration elapsed', updated.prevData === null);
  // billboard modes
  const modes = ['fixed', 'vertical', 'horizontal', 'center'];
  const rots = modes.map((m) => billboardRotation263(m, 30, 15));
  ok('display: four billboard modes (fixed/vertical/horizontal/center) give distinct rotations',
    JSON.stringify(rots[0]) === '[0,0,0,1]' && rots[1][1] !== 0 && rots[2][0] !== 0 && rots[3][0] !== 0 && rots[3][1] !== 0,
    JSON.stringify(rots));
  // display save round trip
  const pk = JSON.parse(JSON.stringify(s.packDimState()));
  const t = makeServer();
  const stt = t.unpackDimState(pk);
  t.displays = stt.displays;
  ok('display: packDimState/unpackDimState keeps all 3 displays and their data',
    t.displays.size === 3 && [...t.displays.values()].some((x) => x.displayType === 'text' && x.data.text === 'Hello 26.3') &&
    [...t.displays.values()].some((x) => x.displayType === 'block' && x.data.block_state.name === 'minecraft:oak_planks'));
  clear(t); spawnDisplays263(t);
  ok('display: spawnDisplays263 re-emits spawn_entity_display with fresh entity ids',
    pkts(t, 'spawn_entity_display').length === 3 && [...t.displays.values()].every((x) => x.eid > 0));
}

// ===========================================================================
// 7. Fishing bobber: cast, bite, reel, real 26.3 tables
// ===========================================================================
{
  const s = makeServer();
  s.pos = { x: 20.5, y: 64, z: 19.5, yaw: 0, pitch: 20, onGround: true };
  // 3x3x2 water pool with open sky at (20, 63, 20)
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { s.put(20 + dx, 63, 20 + dz, st(8, 0)); s.put(20 + dx, 62, 20 + dz, st(8, 0)); }
  const rod = held(s, item(346, { count: 1 }));
  clear(s);
  s.useHeldItem();
  const f = s.fish;
  const bp = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:fishing_bobber');
  ok('fishing: cast spawns real 26.3 fishing_bobber (id 160, 0.25x0.25) and throw sound',
    !!f && !!bp && bp.type === 90 && bp.entity263.id === 160 && bp.entity263.width === 0.25 && bp.entity263.height === 0.25 &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'entity.fishing_bobber.throw'), JSON.stringify(bp));
  // drop the bobber into the water -> waiting (26.3 FLYING -> BOBBING, then lured timer)
  f.x = 20.5; f.y = 63.5; f.z = 20.5;
  clear(s);
  s.fishTick();
  const landedState = f.state;
  s.fishTick();
  ok('fishing: bobber landing in water enters wait state and sets the lured timer',
    landedState === 'wait' && f.state === 'wait' && f.waitT >= 20 && f.waitT <= 600,
    `landed=${landedState} state=${f.state} waitT=${f.waitT}`);
  // bite: wait -> hooked timer -> nibble window with 26.3 splash and particles
  f.waitT = 1;
  clear(s);
  s.fishTick();
  const hookedT = f.hookedT;
  f.hookedT = 1;
  clear(s);
  s.fishTick();
  ok('fishing: wait expires into a 20..40 tick nibble window with splash sound and particles',
    hookedT >= 20 && hookedT <= 80 && f.state === 'bite' && f.biteT >= 20 && f.biteT <= 40 && f.biting === true &&
    pkts(s, 'world_particles').length === 2 &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'entity.fishing_bobber.splash'),
    `hooked=${hookedT} state=${f.state} biteT=${f.biteT} particles=${pkts(s, 'world_particles').length}`);
  // reel on bite -> real loot + rod damage
  clear(s);
  s.useHeldItem();
  s.sinv.main[0] = item(346, { count: 1, damage: 0 }); // fresh rod for the loop below
  const caughtName = s.sinv.main[1] ? nameOf(s.sinv.main[1].id) : '';
  ok('fishing: reel on bite destroys bobber, adds real 26.3 loot and plays retrieve sound',
    s.fish === null && pkts(s, 'entity_destroy').length === 1 && caughtName &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'entity.fishing_bobber.retrieve'),
    `caught=${caughtName} slot=${JSON.stringify(s.sinv.main[1])}`);
  // 30 deterministic catches: every catch is a real live row from the 26.3 tables
  const allowed = new Set(['cod', 'salmon', 'tropical_fish', 'pufferfish', 'lily_pad', 'leather_boots', 'leather', 'bone',
    'potion', 'string', 'fishing_rod', 'bowl', 'stick', 'ink_sac', 'tripwire_hook', 'rotten_flesh', 'bamboo',
    'name_tag', 'saddle', 'bow', 'book', 'enchanted_book', 'nautilus_shell']);
  let bad = null, got = 0, fishCatch = 0;
  const rnd = (() => { let x = 123456789; return () => { x = (x * 1103515245 + 12345) & 0x7fffffff; return x / 0x7fffffff; }; })();
  const savedRand = Math.random; Math.random = rnd;
  try {
    for (let i = 0; i < 30; i++) {
      for (let k = 1; k < 36; k++) s.sinv.main[k] = null;
      const r = item(346, { count: 1, damage: 0 });
      held(s, r);
      s.useRod(r);
      if (!s.fish) { bad = 'no cast'; break; }
      s.fish.x = 20.5; s.fish.y = 63.5; s.fish.z = 20.5;
      s.fish.state = 'bite';
      s.useRod(r);
      const stack = s.sinv.main.find((it, k) => k > 0 && it);
      if (!stack) { bad = 'no loot'; break; }
      const nm = nameOf(stack.id);
      if (!allowed.has(nm)) { bad = 'not a 26.3 fishing item: ' + nm + ' id ' + stack.id; break; }
      if (['cod', 'salmon', 'tropical_fish', 'pufferfish'].includes(nm)) fishCatch++;
      if (r.damage !== 1) { bad = 'rod damage ' + r.damage; break; }
      got++;
    }
  } finally { Math.random = savedRand; }
  ok('fishing: 30 casts all catch real 26.3 fishing table items and cost 1 rod durability',
    bad === null && got === 30 && fishCatch > 0, bad || `got=${got} fish=${fishCatch}`);
  // fishLoot direct method over 60 rolls
  let badLoot = null;
  for (let i = 0; i < 60; i++) {
    const stk = s.fishLoot(item(346, { count: 1 }));
    if (!stk || !allowed.has(nameOf(stk.id))) { badLoot = JSON.stringify(stk) + ' ' + nameOf(stk && stk.id); break; }
  }
  ok('fishing: fishLoot rolls only real 26.3 live-row fish/junk/treasure items', badLoot === null, badLoot || '');
}

// ===========================================================================
// 8. Leash: lead boat -> player, bind to fence knot, cut with shears, snap
// ===========================================================================
{
  const s = makeServer();
  s.put(30, 64, 30, st(85, 0)); // oak_fence
  s.put(31, 64, 30, st(8, 0));  // water for the boat
  s.pos = { x: 30.5, y: 64, z: 31.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('oak_chest_boat'), { count: 1 }));
  s.onPlace({ location: { x: 31, y: 63, z: 30 }, face: 1, item: null });
  const boatId = [...s.boats.keys()][0];
  const lead = held(s, item(rowId('lead'), { count: 1 }));
  clear(s);
  s.onUseEntity({ target: boatId, mouse: 0 });
  ok('leash: lead on a boat attaches it to the player (attach_entity leash, holder 1)',
    s.boats.get(boatId).leashHolder && s.boats.get(boatId).leashHolder.type === 'player' &&
    pkts(s, 'attach_entity').some((p) => p.entityId === boatId && p.vehicleId === 1 && p.leash === true),
    JSON.stringify(s.boats.get(boatId).leashHolder));
  // lead on fence binds player-leashed boat to a fence knot
  clear(s);
  s.onPlace({ location: { x: 30, y: 64, z: 30 }, face: 1, item: null });
  const knot = s.leashKnots.get('30,64,30');
  const ksp = pkts(s, 'spawn_entity').find((p) => p.name263 === 'minecraft:leash_knot');
  ok('leash: lead on a fence creates a real leash_knot (id 77, 0.375x0.5) at the fence block',
    !!knot && !!ksp && ksp.type === 77 && ksp.x === 30.5 && ksp.y === 64.375 && ksp.z === 30.5 &&
    ksp.entity263.id === 77 && ksp.entity263.width === 0.375 && ksp.entity263.height === 0.5, JSON.stringify(ksp));
  ok('leash: player-leashed boat ties to the fence knot and gets a leash link',
    s.boats.get(boatId).leashHolder && s.boats.get(boatId).leashHolder.type === 'fence' &&
    s.boats.get(boatId).leashHolder.x === 30 && s.boats.get(boatId).leashHolder.y === 64 && s.boats.get(boatId).leashHolder.z === 30 &&
    pkts(s, 'attach_entity').some((p) => p.entityId === boatId && p.vehicleId === knot.eid && p.leash === true),
    JSON.stringify(s.boats.get(boatId).leashHolder));
  ok('leash: lead sound item.lead.tied played', pkts(s, 'named_sound_effect').some((p) => p.soundName === 'item.lead.tied'));
  // shears on knot cut the leash and drop the lead
  const shears = held(s, item(rowId('shears'), { count: 1 }));
  s.drops.clear(); clear(s);
  s.onUseEntity({ target: knot.eid, mouse: 0 });
  ok('leash: shears on the knot cuts the leash, removes the knot and drops a lead',
    !s.leashKnots.has('30,64,30') && s.boats.get(boatId).leashHolder === null &&
    drops(s).some((d) => d.id === rowId('lead')) &&
    pkts(s, 'attach_entity').some((p) => p.entityId === boatId && p.vehicleId === 0 && p.leash === true),
    JSON.stringify({ d: drops(s), h: s.boats.get(boatId).leashHolder }));
  // snap past 12 blocks from the player
  held(s, lead);
  s.onUseEntity({ target: boatId, mouse: 0 });
  ok('leash: boat is attached to the player again before the snap test', s.boats.get(boatId).leashHolder && s.boats.get(boatId).leashHolder.type === 'player');
  s.boats.get(boatId).x = 80.5; s.boats.get(boatId).z = 80.5;
  s.drops.clear(); clear(s);
  tickLeash263(s);
  ok('leash: >12 blocks snaps the leash, drops a lead and plays item.lead.break',
    s.boats.get(boatId).leashHolder === null && drops(s).some((d) => d.id === rowId('lead')) &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'item.lead.break'), JSON.stringify(drops(s)));
  void shears;
}
// Leash links persistence: saved mob/boat holders, knot save, syncLeashLinks re-link
{
  const s = makeServer();
  s.put(10, 64, 10, st(85, 0));
  const mobs = withMobs(s);
  const wolf = mobs.spawn(95, 11.5, 64, 10.5);
  ok('leash: real Mobs spawns a wolf near the fence', !!wolf && wolf.type === 95);
  wolf.leashHolder = { type: 'fence', x: 10, y: 64, z: 10 };
  s.leashKnots.set('10,64,10', { x: 10, y: 64, z: 10, eid: null });
  s.boats.set(950, { id: 950, eid: 950, x: 10.5, y: 64, z: 11.5, yaw: 0, typeIndex: 0, chest: false,
    entityName: 'oak_boat', slots: null, leashHolder: { type: 'fence', x: 10, y: 64, z: 10 } });
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const boatRow = (packed.boats || []).find((b) => b.id === 950);
  ok('leash: packDimState keeps the boat leashHolder', boatRow && boatRow.leashHolder && boatRow.leashHolder.type === 'fence' && boatRow.leashHolder.x === 10,
    JSON.stringify(boatRow));
  const linkRow = (packed.leashLinks || []).find((l) => l.kind === 'boat' && l.id === 950);
  ok('leash: packDimState keeps the leash links list (knot + boat)', !!linkRow &&
    (packed.leashLinks || []).some((l) => l.kind === 'knot' || (l.kind === 'boat' && l.id === 950)));
  const mobRow = (packed.mobs || []).find((m) => m.type === 95);
  ok('leash: packDimState keeps the mob leashHolder on the saved mob row', mobRow && mobRow.leashHolder && mobRow.leashHolder.type === 'fence');
  // load into a fresh server and verify boat holder + knots + link seeding
  const t = makeServer();
  const stt = t.unpackDimState(packed);
  t.boats = stt.boats; t.leashKnots = stt.leashKnots; t.leashLinks = stt.leashLinks;
  t.savedMobs = stt.savedMobs; t.savedMobsRows = stt.savedMobs;
  ok('leash: unpackDimState restores boat leashHolder and fence knot',
    t.boats.get(950).leashHolder && t.boats.get(950).leashHolder.type === 'fence' && t.leashKnots.has('10,64,10'),
    JSON.stringify({ h: t.boats.get(950).leashHolder, k: [...t.leashKnots.keys()] }));
  const tm = withMobs(t);
  const w2 = tm.restoreMob(stt.savedMobs.find((m) => m.type === 95));
  ok('leash: restored saved mob keeps its fence leashHolder', w2.leashHolder && w2.leashHolder.type === 'fence' && w2.leashHolder.x === 10,
    JSON.stringify(w2.leashHolder));
  clear(t);
  t.leashLinks = stt.leashLinks;
  // boot link sync: new leashed targets get attach_entity links (and the knot spawns)
  t._leashSent = null;
  t.syncLeashLinks();
  const links = pkts(t, 'attach_entity').filter((p) => p.leash === true);
  ok('leash: syncLeashLinks re-sends attach_entity links for restored mobs/boats and emits the knot',
    links.some((p) => p.entityId === w2.id) && links.some((p) => p.entityId === 950) &&
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:leash_knot'),
    JSON.stringify(links));
  clear(t); spawnLeashKnots263(t);
  ok('leash: spawnLeashKnots263 emits the saved knot and links on boot',
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:leash_knot') &&
    pkts(t, 'attach_entity').filter((p) => p.leash === true).length >= 2);
}

// ===========================================================================
// 9. Area effect cloud from a lingering potion
// ===========================================================================
{
  const s = makeServer();
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const pot = held(s, item(rowId('lingering_potion'), { count: 2, damage: 4 })); // poison
  clear(s);
  s.useHeldItem();
  const thrown = [...s.potions.values()][0];
  ok('cloud: using a lingering potion throws it with a real payload and consumes one item',
    !!thrown && thrown.lingering && thrown.lingering.effects.some((e) => e.id === 19 && e.duration === 900) &&
    pot.count === 1, JSON.stringify(thrown && thrown.lingering));
  // impact (same branch as potionsTickJS on solid hit)
  s.potions.delete([...s.potions.keys()][0]);
  clear(s);
  s.spawnLingeringCloud(2.5, 65.0, 2.5, thrown.lingering);
  const cloud = [...s.lingered.values()][0];
  const cp = pkts(s, 'spawn_entity_cloud')[0];
  ok('cloud: lingering impact spawns a real 26.3 area effect cloud (r 3, duration 600, wait 10, reapply 20)',
    !!cloud && cloud.r === 3 && cloud.duration === 600 && cloud.waitTime === 10 && cloud.reapplicationDelay === 20 &&
    Math.abs(cloud.radiusPerTick + 0.005) < 1e-9 && cloud.radiusOnUse === -0.5 && cloud.potionDurationScale === 0.25,
    JSON.stringify(cloud && { r: cloud.r, d: cloud.duration, w: cloud.waitTime, rr: cloud.reapplicationDelay, rt: cloud.radiusPerTick, ru: cloud.radiusOnUse, ps: cloud.potionDurationScale }));
  ok('cloud: spawn_entity_cloud carries area_effect_cloud (id 3, 6x0.5) and colour',
    !!cp && cp.name263 === 'minecraft:area_effect_cloud' && cp.entity263.id === 3 && cp.entity263.width === 6 && cp.entity263.height === 0.5 &&
    cp.radius === 3 && cp.duration === 600 && cp.color === cloud.color, JSON.stringify(cp && { n: cp.name263, e: cp.entity263, c: cp.color }));
  ok('cloud: coloured particle puff emitted (world_particles 26.3 id 28)', pkts(s, 'world_particles').some((p) => p.particleId === 28));
  // waitTime: no effects while the cloud waits (ages 1..9); first scan at age 10 (age % 5 == 0)
  clear(s);
  for (let i = 0; i < 9; i++) { s.tickN++; s.lingeredTick(); }
  ok('cloud: no effect applied during waitTime (ages 1..9)', s.effects.size === 0 && pkts(s, 'entity_effect').length === 0 && cloud.age === 9,
    JSON.stringify({ eff: [...s.effects.entries()], age: cloud.age, size: s.lingered.size }));
  s.tickN++; s.lingeredTick(); // age 10: first 5-tick scan after waitTime
  const fx = s.effects.get(19);
  ok('cloud: at age 10 the player inside gets poison with 1/4 duration (900 -> 225 ticks)',
    !!fx && fx.duration === 225 && fx.amplifier === 0 &&
    pkts(s, 'entity_effect').some((p) => p.effectId === 19 && p.duration === 225 && p.amplifier === 0),
    JSON.stringify(fx));
  ok('cloud: affected victim shrinks radius by 0.5 (3 - 0.005 tick shrink - 0.5 use = 2.495)',
    Math.abs(cloud.r - 2.495) < 1e-6, String(cloud.r));
  // re-application delay: 20 ticks later (age 30) the same player is affected again;
  // the intervening 5-tick scans (15, 20, 25) skip the still-immune victim
  clear(s);
  for (let i = 0; i < 15; i++) { s.tickN++; s.lingeredTick(); }
  ok('cloud: no reapplication before reapplicationDelay (ages 11..25)', pkts(s, 'entity_effect').length === 0 && cloud.age === 25);
  for (let i = 0; i < 5; i++) { s.tickN++; s.lingeredTick(); }
  ok('cloud: reapplicationDelay 20 applies the effect again at age 30',
    pkts(s, 'entity_effect').some((p) => p.effectId === 19), JSON.stringify(pkts(s, 'entity_effect')));
  // expiry: cloud lasts 600 ticks after waitTime
  for (let i = 0; i < 620 && s.lingered.size; i++) { s.tickN++; s.lingeredTick(); }
  ok('cloud: cloud expires after waitTime + duration (610 ticks) and sends entity_destroy',
    s.lingered.size === 0 && pkts(s, 'entity_destroy').length >= 1, String(s.lingered.size));
  // save round trip of a fresh cloud
  const s2 = makeServer();
  s2.spawnLingeringCloud(5.5, 65, 5.5, thrown.lingering);
  const pk = JSON.parse(JSON.stringify(s2.packDimState()));
  const t2 = makeServer();
  const st2 = t2.unpackDimState(pk);
  t2.lingered = st2.lingered;
  const c2 = [...t2.lingered.values()][0];
  ok('cloud: packDimState/unpackDimState keeps radius, duration, colour, scale and base effects',
    !!c2 && c2.r === 3 && c2.duration === 600 && c2.waitTime === 10 && c2.potionDurationScale === 0.25 &&
    c2.effects.length === 1 && c2.effects[0].id === 19 && c2.effects[0].duration === 900,
    JSON.stringify(c2 && { r: c2.r, d: c2.duration, ps: c2.potionDurationScale, ef: c2.effects }));
}

// ===========================================================================
// 10. Conduit: complete frame, range, Conduit Power 29, attack at 42, save
// ===========================================================================
{
  const s = makeServer();
  const CX = 10, CY = 64, CZ = 10, KEY = '10,64,10';
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) s.put(CX + dx, CY + dy, CZ + dz, st(8, 0));
  s.put(CX, CY, CZ, st(278, 0)); // conduit
  s.waterlogged.set('0:' + KEY, 1); // conduit is waterlogged like a 26.3 conduit in water
  s.conduits.set(KEY, { active: false });
  const frames16 = CONDUIT_FRAME_POSITIONS263.slice(0, 16);
  for (const p of frames16) s.put(CX + p[0], CY + p[1], CZ + p[2], st(168, 0)); // prismarine
  const mobs = withMobs(s);
  s.pos = { x: 15.5, y: 64, z: 10.5, yaw: 0, pitch: 0, onGround: true };
  s.raining = true; // open sky in the empty harness world -> player in rain
  s.tickN = 40;
  clear(s);
  s.conduitsTick();
  const c = s.conduits.get(KEY);
  const effPkt = pkts(s, 'entity_effect').find((p) => p.effectId === 29);
  ok('conduit: 16-frame ring in water activates (active true, count 16, frame list 16)',
    !!c && c.active === true && c.count === 16 && Array.isArray(c.frames) && c.frames.length === 16 && c.hunting === false,
    JSON.stringify(c && { a: c.active, n: c.count, f: c.frames && c.frames.length }));
  ok('conduit: activation plays block.conduit.activate and syncs the active block state meta bit',
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.activate') &&
    ((s.getBlock(CX, CY, CZ) & 15) === 1), String(s.getBlock(CX, CY, CZ) & 15));
  ok('conduit: player in rain inside range gets Conduit Power (effect 29) for 260 ticks',
    !!effPkt && effPkt.duration === 260 && effPkt.amplifier === 0 && s.effects.get(29) && s.effects.get(29).duration === 260,
    JSON.stringify(effPkt));
  ok('conduit: range formula is 16*floor(count/7) capped 96 (16 -> 32, 42 -> 96)', conduitRange263(16) === 32 && conduitRange263(42) === 96 && conduitRange263(20) === 32 && conduitRange263(21) === 48);
  // out of range at tick 80: no new effect packet
  s.pos.x = 50.5; s.effects.clear(); clear(s);
  s.tickN = 80;
  s.conduitsTick();
  ok('conduit: a player 40 blocks away (range 32) gets no Conduit Power', pkts(s, 'entity_effect').length === 0 &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.ambient'), JSON.stringify(pkts(s, 'named_sound_effect')));
  // 42 frames: hunting true, attacks one hostile in water/rain within 8 blocks
  for (const p of CONDUIT_FRAME_POSITIONS263) s.put(CX + p[0], CY + p[1], CZ + p[2], st(168, 0));
  s.pos.x = 15.5;
  const zombie = mobs.spawn(54, 10.5, 64, 10.5);
  zombie.health = 20; zombie.maxHp = 20;
  const zid = zombie.id;
  s.effects.clear(); clear(s);
  s.tickN = 120;
  s.conduitsTick();
  const z2 = mobs.list.get(zid);
  ok('conduit: 42-frame full ring is hunting and attacks a wet hostile within 8 blocks for 4 damage',
    c.hunting === true && c.count === 42 && c.target === zid && (z2 ? z2.health <= 16 : true) &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.attack.target'),
    JSON.stringify({ hunting: c.hunting, count: c.count, target: c.target, hp: z2 && z2.health }));
  ok('conduit: full ring keeps the effect 29/260 for the in-range wet player', pkts(s, 'entity_effect').some((p) => p.effectId === 29 && p.duration === 260));
  // save keeps conduit state (active, hunting, target, ambient timer)
  const pk = JSON.parse(JSON.stringify(s.packDimState()));
  const saved = pk.conduits && pk.conduits[KEY];
  ok('conduit: packDimState stores active/hunting/target/tickCount',
    !!saved && saved.active === true && saved.hunting === true && saved.target === zid && saved.tickCount > 0, JSON.stringify(saved));
  const t = makeServer();
  const stt = t.unpackDimState(pk);
  const tc = stt.conduits && stt.conduits.get(KEY);
  ok('conduit: unpackDimState restores active/hunting/target', !!tc && tc.active === true && tc.hunting === true && tc.target === zid,
    JSON.stringify(tc));
  // 41 frames: still active (>=16) but no longer hunting (attack only at 42)
  const p0 = CONDUIT_FRAME_POSITIONS263[0];
  s.put(CX + p0[0], CY + p0[1], CZ + p0[2], 0);
  clear(s);
  s.tickN = 160; // multiple of 40 and 80
  s.conduitsTick();
  ok('conduit: 41 frames stays active (range 80) but stops hunting/attacking until 42 frames return',
    c.active === true && c.count === 41 && c.hunting === false && c.target === null &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.ambient') &&
    !pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.attack.target') &&
    pkts(s, 'entity_effect').some((p) => p.effectId === 29 && p.duration === 260),
    JSON.stringify({ a: c.active, n: c.count, h: c.hunting, t: c.target }));
  // drop below 16 frames -> deactivates on the next refresh; breaking a frame syncs meta 0
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(1, 27)) s.put(CX + p[0], CY + p[1], CZ + p[2], 0);
  clear(s);
  s.tickN = 240;
  s.conduitsTick();
  ok('conduit: 15 frames deactivates (active false, deactivate sound, meta 0, no effect packet)',
    c.active === false && c.count === 15 && c.hunting === false &&
    pkts(s, 'named_sound_effect').some((p) => p.soundName === 'block.conduit.deactivate') &&
    ((s.getBlock(CX, CY, CZ) & 15) === 0) && pkts(s, 'entity_effect').length === 0,
    JSON.stringify({ a: c.active, n: c.count, meta: s.getBlock(CX, CY, CZ) & 15 }));
}

// ===========================================================================
// 11. Save round trip, chunk entity NBT and dimension swap for every group
// ===========================================================================
{
  const s = makeServer();
  // boats (one leashed chest boat), cart (chest with contents), frames, painting
  s.boats.set(3001, { id: 3001, eid: 3001, x: 1.5, y: 65, z: 1.5, yaw: 10, vx: 0.1, vy: 0, vz: 0, speed: 0.07,
    age: 3, dmg: 0, typeIndex: BOATS263.find((b) => b.entityName === 'acacia_chest_boat').index, chest: true,
    entityName: 'acacia_chest_boat', slots: new Array(27).fill(null), leashHolder: { type: 'fence', x: 1, y: 64, z: 1 } });
  s.boats.get(3001).slots[3] = item(rowId('diamond'), { count: 2 });
  s.carts.set(3002, { id: 3002, type: 1, kind: 'chest_minecart', x: 3.5, y: 64.35, z: 3.5, vx: 0, vy: 0, vz: 0,
    yaw: 0, pitch: 0, hp: 2, age: 0, fuel: 0, slots: new Array(27).fill(null) });
  s.carts.get(3002).slots[1] = item(rowId('emerald'), { count: 5 });
  s.leashKnots.set('1,64,1', { x: 1, y: 64, z: 1, eid: null });
  s.frames.push({ x: 2, y: 64, z: 5, sx: 2, sy: 64, sz: 4, facing: 0, item: item(rowId('diamond'), { count: 1 }), rotation: 3, eid: 3003, glow: true, kind: 'glow_item_frame' });
  s.paintings.push({ x: 5, y: 64, z: 2, w: 1, h: 1, sx: 5, sy: 64, sz: 1, facing: 0, title: 'Kebab', variant: 'kebab', eid: 3004 });
  // displays + cloud in chunk 0,0
  s.gameMode = 1; s.game.gameMode = 1;
  s._onCommand('summon item_display 1.5 66 1.5 {item:{id:"minecraft:diamond",count:1},billboard:"vertical",transformation:{translation:[0f,0.25f,0f],scale:[2f,2f,2f]},interpolation_duration:5}');
  s._onCommand('summon block_display 2.5 66 1.5 {block_state:"minecraft:oak_planks"}');
  s._onCommand('summon text_display 3.5 66 1.5 {text:"Saved Text",shadow:true}');
  s.gameMode = 0; s.game.gameMode = 0;
  s.spawnLingeringCloud(4.5, 66, 1.5, s.potionPayload(item(441, { damage: 4 })));
  const pk = JSON.parse(JSON.stringify(s.packDimState()));
  // chunk entity NBT (full 26.3 display/cloud tags) + real NBT serialisation
  const ex = s.chunkExtrasNow({ cx: 0, cz: 0, dim: 0 }, false);
  const ent = ex.entities || [];
  const dispNbt = ent.filter((e) => /_display$/.test(String(e.id)));
  const cloudNbt = ent.find((e) => e.id === 'minecraft:area_effect_cloud');
  const itemDisp = dispNbt.find((e) => e.id === 'minecraft:item_display');
  const textDisp = dispNbt.find((e) => e.id === 'minecraft:text_display');
  ok('chunk entities: all 3 displays emitted with real 26.3 ids/fields',
    dispNbt.length === 3 && !!itemDisp && itemDisp.billboard === 'vertical' &&
    itemDisp.interpolation_duration.value === 5 && itemDisp.transformation &&
    itemDisp.transformation.scale instanceof NbtList && itemDisp.transformation.scale.value[0].value === 2 &&
    itemDisp.item && itemDisp.item.id === 'minecraft:diamond' && itemDisp.item.count.value === 1,
    JSON.stringify(itemDisp && Object.keys(itemDisp)));
  ok('chunk entities: text display NBT has text component, shadow byte, default line width/background',
    !!textDisp && textDisp.line_width.value === 200 && textDisp.background.value === 0x40000000 &&
    textDisp.shadow.value === 1 && !!textDisp.text && textDisp.alignment === 'center',
    JSON.stringify(textDisp && { lw: textDisp.line_width && textDisp.line_width.value, bg: textDisp.background && textDisp.background.value, txt: textDisp.text }));
  ok('chunk entities: cloud NBT has full 26.3 fields (Radius, RadiusPerTick, WaitTime, potion_contents with named effects)',
    !!cloudNbt && cloudNbt.Radius.value === 3 && Math.abs(cloudNbt.RadiusPerTick.value + 0.005) < 1e-9 &&
    cloudNbt.WaitTime.value === 10 && cloudNbt.Duration.value === 600 && cloudNbt.ReapplicationDelay.value === 20 &&
    cloudNbt.potion_contents && cloudNbt.potion_contents.custom_effects instanceof NbtList &&
    cloudNbt.potion_contents.custom_effects.value[0].id === 'minecraft:poison' &&
    cloudNbt.potion_contents.custom_effects.value[0].duration.value === 900 &&
    cloudNbt.potionDuration_scale === undefined && cloudNbt.potion_duration_scale.value === 0.25,
    JSON.stringify(cloudNbt && { r: cloudNbt.Radius && cloudNbt.Radius.value, ef: cloudNbt.potion_contents && cloudNbt.potion_contents.custom_effects && cloudNbt.potion_contents.custom_effects.value[0] }));
  let writeOk = false, back = null;
  try {
    const bytes = writeNbt('', { Entities: new NbtList(NBT_TAG.COMPOUND, ent) });
    back = plain(readNbt(bytes).value);
    writeOk = bytes.length > 0 && Array.isArray(back.Entities) && back.Entities.length === ent.length;
  } catch (err) { back = String(err && err.message); }
  ok('chunk entities: display/cloud tags serialise through the real NBT writer and read back', writeOk,
    writeOk ? '' : String(back));
  // unpack into a fresh server
  const t = makeServer();
  const stt = t.unpackDimState(pk);
  Object.assign(t, stt);
  ok('save: unpackDimState restores boats with type/slots/leashHolder, carts with contents, frames (glow) and paintings (variant)',
    t.boats.get(3001) && t.boats.get(3001).chest && t.boats.get(3001).entityName === 'acacia_chest_boat' &&
    t.boats.get(3001).slots[3].id === rowId('diamond') && t.boats.get(3001).leashHolder.type === 'fence' &&
    t.carts.get(3002) && t.carts.get(3002).slots[1].id === rowId('emerald') &&
    t.frames.length === 1 && t.frames[0].glow === true && t.frames[0].kind === 'glow_item_frame' && t.frames[0].rotation === 3 &&
    t.paintings.length === 1 && t.paintings[0].variant === 'kebab' && t.paintings[0].w === 1 && t.paintings[0].h === 1,
    JSON.stringify({ boats: t.boats.size, carts: t.carts.size, frames: t.frames.length, paintings: t.paintings.length }));
  ok('save: unpackDimState restores 3 displays, cloud, knot and leash links',
    t.displays.size === 3 && t.lingered.size === 1 && t.leashKnots.has('1,64,1') &&
    Array.isArray(t.leashLinks) && t.leashLinks.length === 1 && t.leashLinks[0].kind === 'boat' && t.leashLinks[0].id === 3001);
  clear(t);
  t.spawnBoats(); t.spawnCarts(); t.spawnPaintings(); t.spawnFrames();
  spawnDisplays263(t); spawnClouds263(t); spawnLeashKnots263(t);
  const reSpawn = t.sent.filter((p) => p.name === 'spawn_entity' || p.name === 'spawn_entity_painting' || p.name === 'spawn_entity_display' || p.name === 'spawn_entity_cloud');
  ok('save: spawn helpers re-emit all entity groups with 26.3 fields after a load',
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:acacia_chest_boat' && p.entity263 && p.entity263.width === 1.375) &&
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:chest_minecart' && p.cartKind === 'chest_minecart') &&
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:glow_item_frame' && p.glow === true) &&
    pkts(t, 'spawn_entity_painting').some((p) => p.variant === 'kebab' && p.entity263 && p.entity263.id === 94) &&
    pkts(t, 'spawn_entity_display').length === 3 && pkts(t, 'spawn_entity_cloud').length === 1 &&
    pkts(t, 'spawn_entity').some((p) => p.name263 === 'minecraft:leash_knot'),
    JSON.stringify(reSpawn.map((p) => p.name + ':' + (p.name263 || p.variant || ''))));
  ok('save: chunkExtrasNow after reload still lists the displays and cloud', (() => {
    const ex2 = t.chunkExtrasNow({ cx: 0, cz: 0, dim: 0 }, false);
    return ex2.entities.filter((e) => /_display$/.test(String(e.id))).length === 3 && ex2.entities.some((e) => e.id === 'minecraft:area_effect_cloud');
  })());
  // dimension swap: state moves with the dimension and comes back intact
  let swapOk = false, swapErr = null;
  try {
    const p = makeServer();
    p.boats.set(4001, { id: 4001, eid: 4001, x: 8.5, y: 65, z: 8.5, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07,
      age: 0, dmg: 0, typeIndex: BOATS263.find((b) => b.entityName === 'birch_boat').index, chest: false,
      entityName: 'birch_boat', slots: null, leashHolder: { type: 'player' } });
    p.carts.set(4002, { id: 4002, type: 5, kind: 'hopper_minecart', x: 9.5, y: 64.35, z: 9.5, vx: 0, vy: 0, vz: 0,
      yaw: 0, pitch: 0, hp: 2, age: 0, fuel: 0, slots: [item(rowId('diamond'), { count: 1 }), null, null, null, null] });
    p.frames.push({ x: 6, y: 64, z: 6, sx: 6, sy: 64, sz: 5, facing: 0, item: null, rotation: 2, eid: 4003, glow: false, kind: 'item_frame' });
    p.paintings.push({ x: 7, y: 64, z: 6, w: 1, h: 1, sx: 7, sy: 64, sz: 5, facing: 0, title: 'Kebab', variant: 'kebab', eid: 4004 });
    p.displays.set(4005, { eid: 4005, id: 4005, kind: 'display', displayType: 'text', entityName: 'text_display',
      fullName: 'minecraft:text_display', entityId: 135, width: 0, height: 0, x: 4, y: 65, z: 4, yaw: 0, pitch: 0,
      prevX: 4, prevY: 65, prevZ: 4, prevYaw: 0, prevPitch: 0, prevData: null, interpolationStartTick: 0, updateTick: 0, tickCount: 0,
      data: { transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
        interpolation_duration: 0, start_interpolation: 0, teleport_duration: 0, billboard: 'fixed', brightness: null,
        view_range: 1, shadow_radius: 0, shadow_strength: 1, width: 0, height: 0, glow_color_override: -1,
        text: 'Swap', text_json: JSON.stringify({ text: 'Swap' }), line_width: 200, background: 0x40000000, text_opacity: -1, flags: 0, alignment: 'center' } });
    p.lingered.set(4006, { id: 4006, eid: 4006, x: 5, y: 64, z: 5, r: 3, radius: 3, age: 0, duration: 600, waitTime: 10, reapplicationDelay: 20,
      durationOnUse: 0, radiusOnUse: -0.5, radiusPerTick: -0.005, potionDurationScale: 0.25, waiting: true, color: 3694022,
      effects: [{ id: 19, duration: 225, amplifier: 0 }], victims: new Map() });
    p.leashKnots.set('8,64,8', { x: 8, y: 64, z: 8, eid: null });
    p.conduits.set('12,64,12', { active: true, hunting: false, target: null, count: 16, frames: [], tickCount: 40, nextAmbientSound: 200 });
    p.swapDimState(1);
    const leftEmpty = p.dim === 1 && p.boats.size === 0 && p.carts.size === 0 && p.frames.length === 0 &&
      p.paintings.length === 0 && p.displays.size === 0 && p.lingered.size === 0 && p.leashKnots.size === 0 && (!p.conduits || p.conduits.size === 0);
    p.swapDimState(0);
    const backOk = p.dim === 0 && p.boats.get(4001) && p.boats.get(4001).entityName === 'birch_boat' &&
      p.boats.get(4001).leashHolder && p.boats.get(4001).leashHolder.type === 'player' &&
      p.carts.get(4002) && p.carts.get(4002).slots[0].id === rowId('diamond') &&
      p.frames.length === 1 && p.frames[0].rotation === 2 && p.paintings.length === 1 && p.paintings[0].variant === 'kebab' &&
      p.displays.size === 1 && [...p.displays.values()][0].data.text === 'Swap' &&
      p.lingered.size === 1 && [...p.lingered.values()][0].r === 3 &&
      p.leashKnots.has('8,64,8') && p.conduits && p.conduits.get('12,64,12') && p.conduits.get('12,64,12').active === true;
    swapOk = leftEmpty && backOk;
    if (!swapOk) swapErr = JSON.stringify({ leftEmpty, backOk, dim: p.dim,
      c: [!!(p.boats.get(4001) && p.boats.get(4001).entityName === 'birch_boat'), !!(p.boats.get(4001) && p.boats.get(4001).leashHolder && p.boats.get(4001).leashHolder.type === 'player'),
        !!(p.carts.get(4002) && p.carts.get(4002).slots[0] && p.carts.get(4002).slots[0].id === rowId('diamond')),
        p.frames.length === 1 && p.frames[0].rotation === 2, p.paintings.length === 1 && p.paintings[0].variant === 'kebab',
        p.displays.size === 1 && [...p.displays.values()][0].data.text === 'Swap', p.lingered.size === 1 && [...p.lingered.values()][0].r === 3,
        p.leashKnots.has('8,64,8'), !!(p.conduits && p.conduits.get('12,64,12') && p.conduits.get('12,64,12').active === true)],
      conduits: p.conduits && Object.fromEntries(p.conduits), knots: [...p.leashKnots.keys()], lingered: [...p.lingered.values()].map((c) => ({ r: c.r })) });
  } catch (err) { swapErr = String(err && err.stack || err); }
  ok('save: dimension swap parks every item-3 entity group in dim 0 and restores it on return', swapOk, swapErr || '');
}

// ===========================================================================
// 12. Real 26.3 registry checks: every "other" entity type used has real dims
// ===========================================================================
{
  const reg = new Map(entities263.entities.map((e) => [e.name, e]));
  const names = [...BOATS263.map((b) => b.entityName), ...CART_TYPES263.map((c) => c.entityName),
    'item_frame', 'glow_item_frame', 'item_display', 'block_display', 'text_display', 'fishing_bobber',
    'area_effect_cloud', 'painting', 'leash_knot'];
  const bad = [];
  for (const n of names) {
    const e = reg.get(n);
    if (!e) { bad.push(n + ' missing'); continue; }
    const want = (n.endsWith('_boat') || n.endsWith('_raft')) ? [1.375, 0.5625]
      : CART_TYPES263.some((c) => c.entityName === n) ? [0.98, 0.7]
      : ['item_frame', 'glow_item_frame', 'painting'].includes(n) ? [0.5, 0.5]
      : n === 'fishing_bobber' ? [0.25, 0.25]
      : n === 'leash_knot' ? [0.375, 0.5]
      : n === 'area_effect_cloud' ? [6, 0.5]
      : [0, 0];
    if (e.width !== want[0] || e.height !== want[1]) bad.push(`${n} ${e.width}x${e.height} != ${want[0]}x${want[1]}`);
  }
  ok('registry: all 38 real 26.3 other-entity types have the expected ids and dimensions',
    bad.length === 0 && names.length === 38, bad.join('; ') || String(names.length));
  ok('registry: block ids for conduit/fence/rail/prismarine map through ids263',
    blockName263(278, 0) === 'conduit' && blockName263(85, 0) === 'oak_fence' && blockName263(66, 0) === 'rail' &&
    blockName263(168, 0) === 'prismarine' && blockName263(169, 0) === 'sea_lantern');
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`other-entities-server263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`other-entities-server263: ${passed} passed, 0 failed`);
