// Item 5 server world / container / player / item sound rule tests.
// Exercises the real LocalServer methods with a fake connection and checks
// every named_sound_effect packet against the real 26.3 event table:
// canonical event name, real SoundSource channel, real SoundEvent range,
// positions and entity-follow ids where expected.
// Run: node tests/test-world-sounds263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { ContainerWindow } from '../app/js/game/container.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import {
  hasSoundEvent263, soundCategory263, soundRange263, resolveSoundEvent263,
  toggleSoundEvent263, redstoneClickEvent263,
} from '../app/js/audio/sound263.js';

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
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}

const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const rowId = (name) => {
  const r = items18.find((x) => x.name === name);
  if (!r) throw new Error('items.json has no row named ' + name);
  return r.id;
};
const blockId = (name) => {
  const r = blocks18.find((x) => x.name === name);
  if (!r) throw new Error('blocks.json has no row named ' + name);
  return r.id;
};
const held = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; return stack; };
const clear = (s) => { s.sent.length = 0; };
const namedOf = (s) => s.sent.filter((p) => p && p.name === 'named_sound_effect');
const eventsOf = (s) => namedOf(s).map((p) => p.soundName);
const findEvent = (s, ev) => namedOf(s).find((p) => p.soundName === ev);
const hasEvent = (s, ev) => !!findEvent(s, ev);
const near = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;

const globalAudits = [];

// Every named_sound_effect must carry a real 26.3 event, real category and
// real range for its volume (playSound263 always writes all fields).
function auditPacket(s, p) {
  if (!p || p.name !== 'named_sound_effect') return;
  const a = s.audit;
  a.named++;
  if (!hasSoundEvent263(p.soundName)) a.errors.push('unknown event ' + p.soundName);
  if (!p.category) a.errors.push('missing category ' + p.soundName);
  else if (p.category !== soundCategory263(p.soundName)) {
    a.errors.push('category ' + p.category + ' != ' + soundCategory263(p.soundName) + ' for ' + p.soundName);
  }
  if (!Number.isFinite(p.range)) a.errors.push('missing range ' + p.soundName);
  else {
    const want = soundRange263(p.soundName, p.volume);
    if (Math.abs(p.range - want) > 1e-4) a.errors.push('range ' + p.range + ' != ' + want + ' for ' + p.soundName);
  }
  for (const c of ['x', 'y', 'z', 'volume', 'pitch']) {
    if (!Number.isFinite(p[c])) a.errors.push('bad ' + c + ' for ' + p.soundName + ': ' + p[c]);
  }
  if (p.entityId !== undefined && !Number.isFinite(p.entityId)) a.errors.push('bad entityId for ' + p.soundName);
}

function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const world = new Map();
  s.world = world;
  s.generator = 'legacy'; s.seed = '42'; s.seedString = '42';
  s.dim = 0; s.dims = 0; s.tickN = 1; s.time = 1000; s.age = 0; s.dimState = {};
  s.runId = 1; s.tripId = 0;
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
  s.rsPlatesOn = null; s.rsDirty = null; s.rsDirtyBounds = null;
  s.eggHatch = null; s.falls = new Map();
  s.carts = new Map(); s.boats = new Map(); s.displays = new Map(); s.leashKnots = new Map();
  s.lingered = new Map(); s.paintings = []; s.frames = []; s.stands = []; s.arrows = [];
  s.potions = new Map(); s.pearls = new Map(); s.shots = new Map(); s.drops = new Map(); s.orbs = new Map();
  s.dropsOut = [];
  s.tnts = new Map(); s.crystals = null; s.dragonKilled = false;
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = opts.gameMode === undefined ? 0 : opts.gameMode;
  s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0; s._smeltXp = 0;
  s.effects = new Map(); s.hurtCd = 0; s.blockT = 0; s.fallStart = null;
  s.air = 300; s.regenT = 0; s.starveT = 0; s.burnT = 0; s.portalT = 0; s.portalCd = 0;
  s._wasInWater = null; s.wb = { damage: 0, buffer: 5 };
  s.rules = { doTileDrops: true, doEntityDrops: true, doMobSpawning: false, keepInventory: true,
    randomTickSpeed: 0, doDaylightCycle: false, showDeathMessages: false };
  s.allowCheats = true; s.sneaking = false; s.raining = false; s.thundering = false;
  s.ridingBoat = -1; s.ridingCart = -1; s.ridingHorse = -1; s.ridingPig = -1;
  s.openWin = null; s._leashSent = null; s.hardcore = false;
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: s.gameMode, player: { invulnerable: false, creative: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: { enchantments: [] } },
    handlePacket: (p) => { s.sent.push(p); },
  };
  s.sinv = { main: new Array(36).fill(null), armor: [null, null, null, null], craft: [null, null, null, null], cursor: null, windowId: 0 };
  s.sinv.game = s.game; s.game.inventory = s.sinv; s.game.items = { maxStack: () => 64 };
  s.sent = []; s.audit = { errors: [], named: 0 };
  s.conn = { toClient: (p) => { s.sent.push(p); auditPacket(s, p); } };
  s._bcBatch = null;
  globalAudits.push(s.audit);
  s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it, motion) => { s.dropsOut.push({ x, y, z, it, motion }); return s.nextEid++; };
  s.spawnXp = () => {};
  s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.statInit = () => {}; s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.addExhaustion = () => {}; s.addFx = () => {}; s.addEffect = () => {};
  s.score = null; s.scoreAuto = () => {}; s.scoreSet = () => {};
  s.stats = {}; s.achs = new Set(); s.chat = () => {};
  s.noHarm = () => s.gameMode === 1 || s.gameMode === 3;
  s.isCreative = () => s.gameMode === 1;
  s.isBlocking = () => false;
  s.wearArmor = () => {}; s.protEPF = () => 0; s.thornsHit = () => {};
  s.spendLevels = (n) => { s.xpLevel = Math.max(0, (s.xpLevel || 0) - n); };
  s.maxDura = new Map([[346, 64], [359, 238], [261, 384], [259, 64], [293, 59]]);
  s.stackSize = new Map();
  s.poweredAt = () => false;
  s.chunkLoaded = () => true;
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.tryPowderHarden = () => {};
  s.isOpaqueCube = () => true;
  s.nativeBlock263At = () => null;
  s.nativeCampfireInfo = () => null;
  s.dropForBlock = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {};
  s.mod = { loot: new Map() };
  s.getBlock = (x, y, z) => world.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, cell) => {
    if (!cell) world.delete(x + ',' + y + ',' + z);
    else world.set(x + ',' + y + ',' + z, cell);
    return true;
  };
  s.put = (x, y, z, cell) => s.setBlock(x, y, z, cell);
  s.craftWin = () => new ContainerWindow(s.game, 10, 'minecraft:crafting_table', 'Crafting', 10, 0);
  return s;
}

function expectEvent(s, ev, label, opts = {}) {
  const p = findEvent(s, ev);
  ok(label + ': ' + ev, !!p, 'events=' + JSON.stringify([...new Set(eventsOf(s))]));
  if (!p) return null;
  ok(label + ': real 26.3 event', hasSoundEvent263(p.soundName), p.soundName);
  ok(label + ': category ' + soundCategory263(ev), p.category === soundCategory263(ev), String(p.category));
  ok(label + ': range ' + soundRange263(ev, p.volume), Math.abs(p.range - soundRange263(ev, p.volume)) < 1e-4, String(p.range));
  if (opts.pos) {
    ok(label + ': position', near(p.x, opts.pos[0]) && near(p.y, opts.pos[1]) && near(p.z, opts.pos[2]),
      `${p.x},${p.y},${p.z} want ${opts.pos.join(',')}`);
  }
  if (opts.atPlayer) {
    ok(label + ': at player', near(p.x, s.pos.x) && near(p.y, s.pos.y) && near(p.z, s.pos.z), `${p.x},${p.y},${p.z}`);
  }
  if ('entityId' in opts) ok(label + ': entityId ' + opts.entityId, p.entityId === opts.entityId, String(p.entityId));
  return p;
}

// ===========================================================================
// 1. Block break / place / step per material (real block events)
// ===========================================================================
{
  const s = makeServer();
  const breaks = [
    ['stone', 1, 'block.stone.break'],
    ['oak planks', 5, 'block.wood.break'],
    ['glass', 20, 'block.glass.break'],
    ['sand', 12, 'block.sand.break'],
    ['gravel', 13, 'block.gravel.break'],
    ['anvil', 145, 'block.anvil.break'],
  ];
  for (const [name, id, ev] of breaks) {
    s.put(3, 64, 3, st(id, 0));
    clear(s);
    s.onDig({ status: 2, location: { x: 3, y: 64, z: 3 } });
    expectEvent(s, ev, 'block break ' + name, { pos: [3.5, 64.5, 3.5] });
  }
  // placing block items uses each material's real place event
  const places = [
    ['stone', 'stone', 'block.stone.place'],
    ['oak planks', 'planks', 'block.wood.place'],
    ['glass', 'glass', 'block.glass.place'],
    ['sand', 'sand', 'block.sand.place'],
    ['gravel', 'gravel', 'block.gravel.place'],
    ['anvil', 'anvil', 'block.anvil.place'],
  ];
  let bx = 5;
  for (const [name, itemName, ev] of places) {
    const y = 70;
    s.put(bx, y - 1, 5, st(1, 0));
    s.pos = { x: bx + 0.5, y: y - 1, z: 8.5, yaw: 0, pitch: 0, onGround: true };
    held(s, item(rowId(itemName), { count: 2 }));
    clear(s);
    s.onPlace({ location: { x: bx, y: y - 1, z: 5 }, face: 1, item: null });
    expectEvent(s, ev, 'block place ' + name, { pos: [bx + 0.5, y + 0.5, 5.5] });
    bx += 2;
  }
  // block step/hit material events through the server helper
  for (const [kind, name, ev] of [
    ['step', 'stone', 'block.stone.step'], ['step', 'glass', 'block.glass.step'],
    ['hit', 'stone', 'block.stone.hit'], ['hit', 'anvil', 'block.anvil.hit'],
  ]) {
    clear(s);
    s.blockSoundAt263(kind, 8, 64, 8, blockId(name), 0);
    expectEvent(s, ev, `block ${kind} ${name}`);
  }
}

// ===========================================================================
// 2. Doors / trapdoors / fence gates: hand + redstone + material-specific
// ===========================================================================
{
  const s = makeServer();
  // oak door hand toggle open then close
  s.put(2, 65, 2, st(1, 0)); // floor
  s.put(2, 65, 4, st(blockId('wooden_door'), 0));
  s.put(2, 66, 4, st(blockId('wooden_door'), 8));
  s.poweredAt = () => false;
  clear(s); s.doorToggle(2, 65, 4);
  expectEvent(s, 'block.wooden_door.open', 'hand oak door open');
  clear(s); s.doorToggle(2, 65, 4);
  expectEvent(s, 'block.wooden_door.close', 'hand oak door close');
  // iron door is not hand-toggled (redstone only)
  s.put(3, 65, 4, st(blockId('iron_door'), 0));
  s.put(3, 66, 4, st(blockId('iron_door'), 8));
  clear(s); s.doorToggle(3, 65, 4);
  ok('hand iron door stays silent (redstone only)', namedOf(s).length === 0, JSON.stringify(eventsOf(s)));
  // trapdoor open/close
  s.put(4, 65, 4, st(blockId('trapdoor'), 0));
  clear(s); s.trapToggle(4, 65, 4);
  expectEvent(s, 'block.wooden_trapdoor.open', 'hand oak trapdoor open');
  clear(s); s.trapToggle(4, 65, 4);
  expectEvent(s, 'block.wooden_trapdoor.close', 'hand oak trapdoor close');
  // fence gate open/close
  s.put(5, 65, 4, st(blockId('fence_gate'), 0));
  clear(s); s.gateToggle(5, 65, 4);
  expectEvent(s, 'block.fence_gate.open', 'hand fence gate open');
  clear(s); s.gateToggle(5, 65, 4);
  expectEvent(s, 'block.fence_gate.close', 'hand fence gate close');

  // redstone door/trapdoor/gate use named material events, not generic world_event
  let power = true;
  s.poweredAt = () => power;
  s.put(6, 65, 6, st(blockId('wooden_door'), 0));
  s.put(6, 66, 6, st(blockId('wooden_door'), 8));
  clear(s); s.rsUpdate(6, 65, 6);
  expectEvent(s, 'block.wooden_door.open', 'redstone oak door open');
  ok('redstone door sends no legacy world_event 1003', !s.sent.some((p) => p && p.name === 'world_event' && p.effectId === 1003));
  power = false;
  clear(s); s.rsUpdate(6, 65, 6);
  expectEvent(s, 'block.wooden_door.close', 'redstone oak door close');
  power = true;
  s.put(7, 65, 6, st(blockId('iron_door'), 0));
  s.put(7, 66, 6, st(blockId('iron_door'), 8));
  clear(s); s.rsUpdate(7, 65, 6);
  expectEvent(s, 'block.iron_door.open', 'redstone iron door open');
  power = false;
  clear(s); s.rsUpdate(7, 65, 6);
  expectEvent(s, 'block.iron_door.close', 'redstone iron door close');
  power = true;
  s.put(8, 65, 6, st(blockId('trapdoor'), 0));
  clear(s); s.rsUpdate(8, 65, 6);
  expectEvent(s, 'block.wooden_trapdoor.open', 'redstone oak trapdoor open');
  power = false;
  clear(s); s.rsUpdate(8, 65, 6);
  expectEvent(s, 'block.wooden_trapdoor.close', 'redstone oak trapdoor close');
  power = true;
  s.put(9, 65, 6, st(blockId('fence_gate'), 0));
  clear(s); s.rsUpdate(9, 65, 6);
  expectEvent(s, 'block.fence_gate.open', 'redstone fence gate open');
  power = false;
  clear(s); s.rsUpdate(9, 65, 6);
  expectEvent(s, 'block.fence_gate.close', 'redstone fence gate close');

  // all 26.3 material families through the server toggle helper
  const families = [
    ['iron_door', 'block.iron_door'], ['copper_door', 'block.copper_door'],
    ['bamboo_door', 'block.bamboo_wood_door'], ['cherry_door', 'block.cherry_wood_door'],
    ['crimson_door', 'block.nether_wood_door'],
    ['iron_trapdoor', 'block.iron_trapdoor'], ['copper_trapdoor', 'block.copper_trapdoor'],
    ['bamboo_trapdoor', 'block.bamboo_wood_trapdoor'], ['cherry_trapdoor', 'block.cherry_wood_trapdoor'],
    ['warped_trapdoor', 'block.nether_wood_trapdoor'],
    ['bamboo_fence_gate', 'block.bamboo_wood_fence_gate'],
    ['cherry_fence_gate', 'block.cherry_wood_fence_gate'],
    ['crimson_fence_gate', 'block.nether_wood_fence_gate'],
  ];
  const nt = new Map();
  s.nativeBlock263At = (x, y, z) => {
    const n = nt.get(x + ',' + y + ',' + z);
    return n ? { air: false, name: n, row: {} } : null;
  };
  let fx = 20;
  for (const [name, base] of families) {
    nt.set(fx + ',65,20', name);
    clear(s); s.toggleSoundAt263(fx, 65, 20, true, 0, 0);
    expectEvent(s, base + '.open', 'material toggle ' + name + ' open', { pos: [fx + 0.5, 65.5, 20.5] });
    clear(s); s.toggleSoundAt263(fx, 65, 20, false, 0, 0);
    expectEvent(s, base + '.close', 'material toggle ' + name + ' close', { pos: [fx + 0.5, 65.5, 20.5] });
    fx++;
  }
  ok('toggle helper maps every door/trapdoor/gate family',
    families.every(([name, base]) => toggleSoundEvent263(name, true) === base + '.open' && toggleSoundEvent263(name, false) === base + '.close'));
}

// ===========================================================================
// 3. Redstone: plates, weighted plates, buttons, lever, tripwire, comparator,
//    dispenser, note block
// ===========================================================================
{
  const s = makeServer();
  // stone pressure plate press + release through platesTick
  s.put(2, 64, 2, st(blockId('stone_pressure_plate'), 0));
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 1;
  clear(s); s.platesTick();
  expectEvent(s, 'block.stone_pressure_plate.click_on', 'stone pressure plate press', { pos: [2.5, 64.3, 2.5] });
  s.pos.x = 10.5; s.tickN = 30;
  clear(s); s.platesTick();
  expectEvent(s, 'block.stone_pressure_plate.click_off', 'stone pressure plate release', { pos: [2.5, 64.3, 2.5] });
  // wooden pressure plate
  s.put(4, 64, 4, st(blockId('wooden_pressure_plate'), 0));
  s.pos = { x: 4.5, y: 64, z: 4.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 1; s.rsPlatesOn = null;
  clear(s); s.platesTick();
  expectEvent(s, 'block.wooden_pressure_plate.click_on', 'wood pressure plate press');
  s.pos.x = 10.5; s.tickN = 30;
  clear(s); s.platesTick();
  expectEvent(s, 'block.wooden_pressure_plate.click_off', 'wood pressure plate release');
  // weighted plates always use the metal event
  for (const [name, id] of [['light weighted plate', blockId('light_weighted_pressure_plate')], ['heavy weighted plate', blockId('heavy_weighted_pressure_plate')]]) {
    s.put(6, 64, 6, st(id, 0));
    s.rsWeighted = new Set(['6,64,6']);
    s.rsAnalog = new Map();
    s.pos = { x: 6.5, y: 64, z: 6.5, yaw: 0, pitch: 0, onGround: true };
    clear(s); s.weightedTick();
    expectEvent(s, 'block.metal_pressure_plate.click_on', name + ' press');
    s.pos.x = 20.5;
    clear(s); s.weightedTick();
    expectEvent(s, 'block.metal_pressure_plate.click_off', name + ' release');
  }
  // buttons: stone press/release via interactBlock + redstoneTick
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  s.put(12, 64, 12, st(blockId('stone_button'), 0));
  clear(s); s.interactBlock(12, 64, 12);
  expectEvent(s, 'block.stone_button.click_on', 'stone button press');
  const sb = s.rsButtons && s.rsButtons.get('12,64,12');
  ok('stone button schedules release', !!sb);
  if (sb) { s.tickN = sb.until; clear(s); s.redstoneTick(); }
  expectEvent(s, 'block.stone_button.click_off', 'stone button release');
  // wooden button
  s.put(13, 64, 12, st(blockId('wooden_button'), 0));
  clear(s); s.interactBlock(13, 64, 12);
  expectEvent(s, 'block.wooden_button.click_on', 'wood button press');
  const wb = s.rsButtons && s.rsButtons.get('13,64,12');
  if (wb) { s.tickN = wb.until; clear(s); s.redstoneTick(); }
  expectEvent(s, 'block.wooden_button.click_off', 'wood button release');
  // lever + comparator clicks
  s.put(14, 64, 12, st(blockId('lever'), 0));
  clear(s); s.interactBlock(14, 64, 12);
  expectEvent(s, 'block.lever.click', 'lever toggle');
  s.put(15, 64, 12, st(149, 0)); // legacy unpowered comparator id (B.COMPARATOR)
  clear(s); s.interactBlock(15, 64, 12);
  expectEvent(s, 'block.comparator.click', 'comparator toggle');
  // tripwire hook attach/detach, tripwire click_on/off
  clear(s); s.redstoneSoundAt263(16, 64, 12, blockId('tripwire_hook'), 0, true);
  expectEvent(s, 'block.tripwire.attach', 'tripwire hook attach');
  clear(s); s.redstoneSoundAt263(16, 64, 12, blockId('tripwire_hook'), 0, false);
  expectEvent(s, 'block.tripwire.detach', 'tripwire hook detach');
  clear(s); s.redstoneSoundAt263(17, 64, 12, blockId('tripwire'), 0, true);
  expectEvent(s, 'block.tripwire.click_on', 'tripwire click on');
  clear(s); s.redstoneSoundAt263(17, 64, 12, blockId('tripwire'), 0, false);
  expectEvent(s, 'block.tripwire.click_off', 'tripwire click off');
  // 26.3 wood-family plate/button variants through the redstone helper
  const nt = new Map();
  s.nativeBlock263At = (x, y, z) => {
    const n = nt.get(x + ',' + y + ',' + z);
    return n ? { air: false, name: n, row: {} } : null;
  };
  const variants = [
    ['bamboo_pressure_plate', 'block.bamboo_wood_pressure_plate'],
    ['cherry_pressure_plate', 'block.cherry_wood_pressure_plate'],
    ['crimson_pressure_plate', 'block.nether_wood_pressure_plate'],
    ['bamboo_button', 'block.bamboo_wood_button'],
    ['cherry_button', 'block.cherry_wood_button'],
    ['warped_button', 'block.nether_wood_button'],
  ];
  let rx = 30;
  for (const [name, base] of variants) {
    nt.set(rx + ',64,30', name);
    clear(s); s.redstoneSoundAt263(rx, 64, 30, 0, 0, true);
    expectEvent(s, base + '.click_on', 'variant ' + name + ' on');
    clear(s); s.redstoneSoundAt263(rx, 64, 30, 0, 0, false);
    expectEvent(s, base + '.click_off', 'variant ' + name + ' off');
    rx++;
  }
  // dispenser empty fail + arrow dispense
  s.put(20, 64, 20, st(blockId('dispenser'), 0));
  s.disp.set('20,64,20', { slots: new Array(9).fill(null) });
  clear(s); s.dispense(20, 64, 20, blockId('dispenser'), 0);
  expectEvent(s, 'block.dispenser.fail', 'dispenser empty fail');
  s.disp.set('20,64,20', { slots: [item(262, { count: 1 }), ...new Array(8).fill(null)] });
  clear(s); s.dispense(20, 64, 20, blockId('dispenser'), 0);
  expectEvent(s, 'block.dispenser.dispense', 'dispenser arrow dispense');
  expectEvent(s, 'entity.arrow.shoot', 'dispenser arrow shoot');
  const arrowPkt = findEvent(s, 'entity.arrow.shoot');
  ok('dispenser arrow shoot follows the arrow entity', arrowPkt && Number.isFinite(arrowPkt.entityId), JSON.stringify(arrowPkt));
  // note blocks: basedrum, bell, bass, snare, hat
  s.put(22, 63, 22, st(blockId('stone'), 0));
  s.put(22, 64, 22, st(blockId('noteblock'), 0));
  clear(s); s.playNote(22, 64, 22);
  expectEvent(s, 'block.note_block.basedrum', 'note block basedrum', { pos: [22.5, 64.5, 22.5] });
  const noteInsts = [
    ['gold_block', 'block.note_block.bell'], ['planks', 'block.note_block.bass'],
    ['sand', 'block.note_block.snare'], ['glass', 'block.note_block.hat'],
    ['iron_block', 'block.note_block.iron_xylophone'], ['clay', 'block.note_block.flute'],
    ['wool', 'block.note_block.guitar'], ['bone_block', 'block.note_block.xylophone'],
    ['soul_sand', 'block.note_block.cow_bell'], ['pumpkin', 'block.note_block.didgeridoo'],
    ['hay_block', 'block.note_block.banjo'], ['glowstone', 'block.note_block.pling'],
  ];
  for (const [below, ev] of noteInsts) {
    s.put(23, 63, 22, st(blockId(below), 0));
    s.put(23, 64, 22, st(blockId('noteblock'), 0));
    clear(s); s.playNote(23, 64, 22);
    expectEvent(s, ev, 'note block below ' + below);
  }
  // 26.3 copper/trumpet oxidation instruments and mob-head imitate events
  const note263 = [
    ['copper_block', 'block.note_block.trumpet'],
    ['exposed_copper', 'block.note_block.trumpet_exposed'],
    ['waxed_exposed_cut_copper', 'block.note_block.trumpet_exposed'],
    ['weathered_copper', 'block.note_block.trumpet_weathered'],
    ['oxidized_copper_bulb', 'block.note_block.trumpet_oxidized'],
    ['waxed_oxidized_copper_grate', 'block.note_block.trumpet_oxidized'],
    ['zombie_head', 'block.note_block.imitate.zombie'],
    ['skeleton_skull', 'block.note_block.imitate.skeleton'],
    ['wither_skeleton_skull', 'block.note_block.imitate.wither_skeleton'],
    ['creeper_head', 'block.note_block.imitate.creeper'],
    ['dragon_head', 'block.note_block.imitate.ender_dragon'],
    ['piglin_head', 'block.note_block.imitate.piglin'],
  ];
  let nbx = 50;
  for (const [below, ev] of note263) {
    s.put(nbx, 63, 30, st(blockId(below), 0));
    s.put(nbx, 64, 30, st(blockId('noteblock'), 0));
    clear(s); s.playNote(nbx, 64, 30);
    expectEvent(s, ev, 'note block 26.3 below ' + below);
    nbx++;
  }
  // note block hand tune plays the same real event
  clear(s); s.interactBlock(23, 64, 22);
  ok('note block hand tune emits a real note_block event',
    namedOf(s).some((p) => /^block\.note_block\./.test(p.soundName)), JSON.stringify(eventsOf(s)));
}

// ===========================================================================
// 4. Containers, crafting, anvil, enchanting, furnace/campfire, jukebox
// ===========================================================================
{
  const s = makeServer();
  // chest open + close
  s.put(3, 64, 3, st(blockId('chest'), 0));
  s.chestLoot.set('3,64,3', new Array(27).fill(null));
  clear(s); s.interactBlock(3, 64, 3);
  expectEvent(s, 'block.chest.open', 'chest open', { pos: [3.5, 64.5, 3.5] });
  ok('chest open sends open_window', s.sent.some((p) => p && p.name === 'open_window'));
  clear(s); s.onCloseWindow({ windowId: s.openWin.id });
  expectEvent(s, 'block.chest.close', 'chest close', { pos: [3.5, 64.5, 3.5] });
  // ender chest open + close
  s.put(4, 64, 3, st(blockId('ender_chest'), 0));
  clear(s); s.interactBlock(4, 64, 3);
  expectEvent(s, 'block.ender_chest.open', 'ender chest open', { pos: [4.5, 64.5, 3.5] });
  clear(s); s.onCloseWindow({ windowId: s.openWin.id });
  expectEvent(s, 'block.ender_chest.close', 'ender chest close', { pos: [4.5, 64.5, 3.5] });
  // 26.3 barrel / shulker box / copper chest containers: real open + close
  const specials = [
    ['barrel', 'barrel', 'block.barrel.open', 'block.barrel.close'],
    ['white_shulker_box', 'white_shulker_box', 'block.shulker_box.open', 'block.shulker_box.close'],
    ['copper_chest', 'copper_chest', 'block.copper_chest.open', 'block.copper_chest.close'],
    ['exposed_copper_chest', 'exposed_copper_chest', 'block.copper_chest.open', 'block.copper_chest.close'],
    ['weathered_copper_chest', 'weathered_copper_chest', 'block.copper_chest_weathered.open', 'block.copper_chest_weathered.close'],
    ['oxidized_copper_chest', 'oxidized_copper_chest', 'block.copper_chest_oxidized.open', 'block.copper_chest_oxidized.close'],
  ];
  let spx = 20;
  for (const [label, bname, openEv, closeEv] of specials) {
    s.put(spx, 64, 3, st(blockId(bname), 0));
    clear(s);
    ok(label + ' opens', s.interactBlock(spx, 64, 3) === true);
    expectEvent(s, openEv, label + ' open', { pos: [spx + 0.5, 64.5, 3.5] });
    ok(label + ' open has no soft click double', !hasEvent(s, 'ui.button.click'), JSON.stringify(eventsOf(s)));
    ok(label + ' open sends open_window', s.sent.some((p) => p && p.name === 'open_window'));
    clear(s); s.onCloseWindow({ windowId: s.openWin.id });
    expectEvent(s, closeEv, label + ' close', { pos: [spx + 0.5, 64.5, 3.5] });
    ok(label + ' close has no soft click double', !hasEvent(s, 'ui.button.click'), JSON.stringify(eventsOf(s)));
    spx += 2;
  }
  // stonecutter and smithing table have their own real open event and must
  // not also play the generic soft container click.
  s.put(30, 64, 3, st(blockId('stonecutter'), 0));
  clear(s); ok('stonecutter opens', s.interactBlock(30, 64, 3) === true);
  expectEvent(s, 'ui.stonecutter.select_recipe', 'stonecutter open sound', { pos: [30.5, 64.5, 3.5] });
  ok('stonecutter open plays exactly one named sound', namedOf(s).length === 1, JSON.stringify(eventsOf(s)));
  clear(s); s.onCloseWindow({ windowId: s.openWin.id });
  s.put(32, 64, 3, st(blockId('smithing_table'), 0));
  clear(s); ok('smithing table opens', s.interactBlock(32, 64, 3) === true);
  expectEvent(s, 'block.smithing_table.use', 'smithing table open sound', { pos: [32.5, 64.5, 3.5] });
  ok('smithing table open plays exactly one named sound', namedOf(s).length === 1, JSON.stringify(eventsOf(s)));
  clear(s); s.onCloseWindow({ windowId: s.openWin.id });
  // chest boat and chest minecart close sounds follow the vehicle entity
  for (const kind of ['boat', 'cart']) {
    const vs = makeServer();
    const key = kind === 'boat' ? 9301 : 9302;
    const veh = { id: key, x: 10.5, y: 64, z: 10.5, slots: new Array(27).fill(null) };
    const map = kind === 'boat' ? vs.boats : vs.carts;
    map.set(key, veh);
    const vw = new ContainerWindow(vs.game, 1, 'minecraft:chest', 'Vehicle Chest', 27, 0);
    vw.container = new Array(27).fill(null);
    vs.openWin = kind === 'boat' ? { win: vw, id: 1, boatKey: key } : { win: vw, id: 1, cartKey: key };
    clear(vs); vs.onCloseWindow({ windowId: 1 });
    expectEvent(vs, 'block.chest.close', 'chest ' + kind + ' close', { pos: [10.5, 64.5, 10.5], entityId: key });
    ok('chest ' + kind + ' close has no soft click double', !hasEvent(vs, 'ui.button.click'), JSON.stringify(eventsOf(vs)));
  }
  // vanilla 26.3: crafting/furnace/hopper/anvil/enchanting/beacon/brewing
  // windows open and close silently; crafting output take is silent too.
  s.put(5, 64, 3, st(blockId('crafting_table'), 0));
  clear(s); s.interactBlock(5, 64, 3);
  ok('crafting table open sends open_window', s.openWin && s.openWin.win.type === 'minecraft:crafting_table');
  ok('crafting table open has no fake ui.button.click', !hasEvent(s, 'ui.button.click'), JSON.stringify(eventsOf(s)));
  clear(s); s.onCloseWindow({ windowId: s.openWin.id });
  ok('generic container close has no fake ui.button.click', !hasEvent(s, 'ui.button.click'), JSON.stringify(eventsOf(s)));
  clear(s); s.onCraftTake(1, 1, 0);
  ok('crafting output take has no fake item pickup', !hasEvent(s, 'entity.item.pickup'), JSON.stringify(eventsOf(s)));
  // anvil use / break / destroy / fall land
  const av = { slots: [item(277, { damage: 1000 }), null, item(277, { damage: 0 })], name: 'Digger', cost: 1, mat: 0 };
  s.anvils.set('7,64,7', av);
  s.put(7, 64, 7, st(blockId('anvil'), 0));
  const win = new ContainerWindow(s.game, 9, 'minecraft:anvil', 'Repairing', 3, 0);
  win.container = av.slots;
  s.openWin = { id: 9, anvilKey: '7,64,7', win };
  s.xpLevel = 10; s.sinv.cursor = null;
  clear(s); s.takeAnvilOutput({ windowId: 9, action: 1 });
  expectEvent(s, 'block.anvil.use', 'anvil output take', { pos: [7.5, 64.5, 7.5] });
  s.put(8, 64, 8, st(blockId('anvil'), 0));
  clear(s); s.wearAnvil(8, 64, 8);
  expectEvent(s, 'block.anvil.break', 'anvil wear chips', { pos: [8.5, 64.5, 8.5] });
  s.put(8, 66, 8, st(blockId('anvil'), 8)); // damage stage 2 (meta bits 2-3 = 2)
  clear(s); s.wearAnvil(8, 66, 8);
  expectEvent(s, 'block.anvil.destroy', 'anvil wear destroys', { pos: [8.5, 66.5, 8.5] });
  s.put(9, 64, 9, st(blockId('stone'), 0));
  s.falls.set(555, { x: 9.5, y: 66.5, z: 9.5, vy: -1, age: 0, fell: 2, state: st(blockId('anvil'), 0) });
  s.pos = { x: 40.5, y: 64, z: 40.5, yaw: 0, pitch: 0, onGround: true };
  clear(s);
  for (let i = 0; i < 8 && s.falls.size; i++) s.fallsTick();
  expectEvent(s, 'block.anvil.land', 'falling anvil land', { pos: [9.5, 64.5, 9.5] });

  // enchanting table use at the table block centre, not the player position
  const es = makeServer();
  es.pos = { x: 30.5, y: 64, z: 30.5, yaw: 0, pitch: 0, onGround: true };
  const key = '0,64,0';
  es.put(0, 64, 0, st(blockId('enchanting_table'), 0));
  for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    if (!j && !k) continue;
    es.put(k * 2, 64, j * 2, st(47, 0)); // bookshelf
    es.put(k * 2, 65, j * 2, st(47, 0));
  }
  es.itemsData = [{ id: 277, name: 'diamond_shovel' }];
  es.game.assets.data.enchantments = [
    { id: 32, name: 'efficiency', maxLevel: 5, weight: 10, minCost: { a: 1, b: 0 }, maxCost: { a: 60, b: 0 } },
  ];
  const en = { slots: [item(277, { damage: 0 }), item(351, { damage: 4, count: 3 })], seed: 12345 };
  es.enchants.set(key, en);
  es.enchRefresh(key);
  const ew = new ContainerWindow(es.game, 10, 'minecraft:enchanting_table', 'Enchant', 2, 0);
  ew.container = en.slots;
  es.openWin = { id: 10, enchantKey: key, win: ew };
  es.xpLevel = 30;
  clear(es); es.onEnchantItem({ windowId: 10, enchantment: 0 });
  expectEvent(es, 'block.enchantment_table.use', 'enchanting table use at table centre', { pos: [0.5, 64.5, 0.5] });

  // furnace / blast furnace / smoker periodic fire/smoke loop
  const fs2 = makeServer();
  fs2.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  for (const [kind, id, ev] of [
    ['furnace', blockId('furnace'), 'block.furnace.fire_crackle'],
    ['blast', blockId('blast_furnace'), 'block.blastfurnace.fire_crackle'],
    ['smoker', blockId('smoker'), 'block.smoker.smoke'],
  ]) {
    fs2.put(2, 64, 2, st(id, 0));
    fs2.furnaces.clear();
    fs2.furnaces.set('2,64,2', { slots: [null, null, null], burn: 50, burnMax: 200, cook: 0, kind });
    fs2.tickN = 20; // (tickN + fx + fz) % 24 === 0
    clear(fs2); fs2.furnacesTick();
    expectEvent(fs2, ev, 'furnace loop ' + kind, { pos: [2.5, 64.5, 2.5] });
  }
  // campfire crackle
  fs2.put(3, 64, 2, st(blockId('campfire'), 0));
  fs2.campfires.set('3,64,2', { slots: [null, null, null, null], cook: [0, 0, 0, 0] });
  fs2.tickN = 25; // (tickN + 3 + 2) % 30 === 0
  clear(fs2); fs2.campfiresTick();
  expectEvent(fs2, 'block.campfire.crackle', 'campfire crackle', { pos: [3.5, 64.5, 2.5] });

  // real 26.3 jukebox LevelEvent 1010 play (jukebox song id) / 1011 stop
  const js = makeServer();
  js.put(2, 64, 2, st(blockId('jukebox'), 0));
  const rec = item(2256, { count: 1 });
  clear(js); js.jukeboxUse(2, 64, 2, rec);
  const playEv = js.sent.find((p) => p && p.name === 'world_event' && p.effectId === 1010 && p.data === 1);
  ok('jukebox insert sends world_event 1010 with the jukebox song id', !!playEv && playEv.location.x === 2 && playEv.location.z === 2);
  ok('jukebox disc id 2256 resolves a real 26.3 music_disc event', resolveSoundEvent263('music_disc.13') === 'music_disc.13' &&
    soundCategory263('music_disc.13') === 'record' && soundRange263('music_disc.13', 4) === 64);
  clear(js); js.jukeboxUse(2, 64, 2, null);
  ok('jukebox eject sends world_event 1011 (stop)',
    js.sent.some((p) => p && p.name === 'world_event' && p.effectId === 1011));
}

// ===========================================================================
// 5. Player damage/death/fall/eat/drink, shield, pickup, XP, portal, weather
// ===========================================================================
{
  const s = makeServer();
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const cases = [
    [2, 'mob', 'entity.player.hurt'],
    [2, 'fall', 'entity.player.small_fall'],
    [5, 'fall', 'entity.player.big_fall'],
    [2, 'drown', 'entity.player.hurt_drown'],
    [2, 'freeze', 'entity.player.hurt_freeze'],
    [2, 'cactus', 'entity.player.hurt_sweet_berry_bush'],
    [2, 'inFire', 'entity.player.hurt_on_fire'],
  ];
  for (const [n, cause, ev] of cases) {
    s.health = 20; s.hurtCd = 0; clear(s);
    s.damage(n, cause, null);
    expectEvent(s, ev, 'player damage ' + cause, { atPlayer: true });
  }
  // shield block (sword/shield blocking model) uses the real shield event
  s.health = 20; s.hurtCd = 0; s.isBlocking = () => true;
  clear(s); s.damage(4, 'mob', null);
  expectEvent(s, 'item.shield.block', 'player blocks with shield', { pos: [s.pos.x, s.pos.y + 1, s.pos.z] });
  s.isBlocking = () => false;
  // real shield item (6262): use raises the block, damage reduces durability,
  // a fatal shield durability hit plays item.shield.break and clears the hand
  const shs = makeServer();
  shs.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const shieldStack = held(shs, item(rowId('shield'), { count: 1, damage: 0 }));
  delete shs.isBlocking; // use the real LocalServer.prototype.isBlocking
  clear(shs); shs.useHeldItem();
  ok('shield use sets blocking timer', shs.blockT === 100 && shs.isBlocking() === true, String(shs.blockT));
  shs.health = 20; shs.hurtCd = 0; clear(shs); shs.damage(4, 'mob', null);
  expectEvent(shs, 'item.shield.block', 'real shield blocks hit', { pos: [shs.pos.x, shs.pos.y + 1, shs.pos.z] });
  ok('real shield loses durability on blocked hit', shieldStack.damage >= 4, String(shieldStack.damage));
  shieldStack.damage = 334; shs.health = 20; shs.hurtCd = 0; shs.blockT = 100; clear(shs);
  shs.damage(4, 'mob', null);
  expectEvent(shs, 'item.shield.block', 'breaking shield still blocks', { pos: [shs.pos.x, shs.pos.y + 1, shs.pos.z] });
  expectEvent(shs, 'item.shield.break', 'breaking shield plays shield break', { pos: [shs.pos.x, shs.pos.y + 1, shs.pos.z] });
  ok('broken shield leaves the hand', shs.sinv.main[shs.game.heldSlot] === null);
  ok('broken shield clears block timer', shs.blockT === 0);
  // death
  s.health = 1; s.hurtCd = 0; clear(s);
  s.damage(5, 'mob', null);
  expectEvent(s, 'entity.player.death', 'player death', { atPlayer: true });
  // thorns hit event
  s.health = 20; s.hurtCd = 0; clear(s);
  const dummy = { id: 9001, type: 54, health: 10, x: 2, y: 64, z: 3 };
  s.mobs = { list: new Map([[9001, dummy]]), hurt: () => {}, rnd: { nextInt: () => 0 } };
  s.thornsHit = undefined; // use the real method if available
  try { s.thornsHit(dummy); } catch {}
  if (s.mobs) s.mobs = null;

  // eat / drink / burp
  s.food = 10; s.sat = 5; clear(s);
  ok('eat returns true', s.eat(item(260, { count: 1 })) === true);
  expectEvent(s, 'entity.generic.eat', 'eat sound', { atPlayer: true });
  expectEvent(s, 'entity.player.burp', 'eat burp', { atPlayer: true });
  clear(s);
  ok('drink returns true', s.drink(item(373, { damage: 0, count: 1 })) === true);
  expectEvent(s, 'entity.generic.drink', 'drink sound', { atPlayer: true });
  expectEvent(s, 'entity.player.burp', 'drink burp', { atPlayer: true });

  // item pickup
  s.drops.set(700, { item: { id: 264, count: 1, damage: 0, nbt: null }, x: 2.5, y: 64, z: 2.5 });
  clear(s);
  ok('pickupDropJS collects the drop', s.pickupDropJS(700, s.drops.get(700)) === true);
  expectEvent(s, 'entity.item.pickup', 'item pickup', { atPlayer: true });

  // XP orb pickup + level up
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0; clear(s);
  s.orbs.set(800, { x: s.pos.x, y: s.pos.y, z: s.pos.z, value: 10, age: 5, vx: 0, vy: 0, vz: 0 });
  s.orbsTick();
  expectEvent(s, 'entity.experience_orb.pickup', 'xp orb pickup', { atPlayer: true });
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0; clear(s);
  s.addXp(50);
  expectEvent(s, 'entity.player.levelup', 'player level up', { atPlayer: true });
}

// ===========================================================================
// 6. Bow / arrow / crossbow, buckets, bottles, cauldron, bone meal, hoe,
//    seeds, flint & steel, fire charge, TNT, portal, lightning, sponge, rain
// ===========================================================================
{
  const s = makeServer();
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  // bow shot
  held(s, item(rowId('bow'), { count: 1, damage: 0 }));
  s.sinv.main[1] = item(rowId('arrow'), { count: 5 });
  s.bowDrawStart = 0; s.bowDrawSlot = 0; s.bowDrawCrossbow = false; s.tickN = 40;
  clear(s); s.shootBow();
  const bowPkt = expectEvent(s, 'entity.arrow.shoot', 'bow shoot', { pos: [2.5, 65.5, 2.5] });
  ok('bow shoot follows the arrow entity', bowPkt && Number.isFinite(bowPkt.entityId), JSON.stringify(bowPkt));
  // arrow hit block and player
  clear(s); s.shots.set(990, { id: 990, x: 5, y: 65, z: 5, vx: 1, vy: 0, vz: 0, mobId: undefined, baseDamage: 2 });
  s.shotHit(990, s.shots.get(990));
  expectEvent(s, 'entity.arrow.hit', 'arrow hit block/mob', { pos: [5, 65, 5] });
  s.health = 20; s.hurtCd = 0; clear(s);
  s.shots.set(991, { id: 991, x: 4, y: 65, z: 4, vx: 0, vy: 0, vz: 0, baseDamage: 2, owner: null });
  s.arrowHitPlayer(991, s.shots.get(991));
  expectEvent(s, 'entity.arrow.hit_player', 'arrow hit player', { pos: [4, 65, 4] });
  // crossbow real 26.3 charge timeline: start at 20 % (tick 5 of 25), middle
  // at 50 % (tick 13), end at 100 % (tick 25); release shoots.
  held(s, item(rowId('crossbow'), { count: 1, damage: 0 }));
  s.sinv.main[1] = item(rowId('arrow'), { count: 5 });
  s.bowDrawStart = 0; s.bowDrawCrossbow = false; s.tickN = 40; clear(s);
  s.useHeldItem();
  ok('crossbow use starts charging silently', !hasEvent(s, 'item.crossbow.loading_start'), JSON.stringify(eventsOf(s)));
  s.tickN = 44; clear(s); s.crossbowTick();
  ok('crossbow charge tick 4 makes no sound', eventsOf(s).length === 0, JSON.stringify(eventsOf(s)));
  s.tickN = 45; clear(s); s.crossbowTick();
  expectEvent(s, 'item.crossbow.loading_start', 'crossbow loading start at 20 %', { atPlayer: true });
  s.tickN = 53; clear(s); s.crossbowTick();
  expectEvent(s, 'item.crossbow.loading_middle', 'crossbow loading middle at 50 %', { atPlayer: true });
  s.tickN = 65; clear(s); s.crossbowTick();
  expectEvent(s, 'item.crossbow.loading_end', 'crossbow loading end at 100 %', { atPlayer: true });
  clear(s); s.shootBow();
  expectEvent(s, 'item.crossbow.shoot', 'crossbow shoot', { pos: [2.5, 65.5, 2.5] });

  // buckets fill/empty water and lava
  s.rayTarget = () => ({ x: 3, y: 64, z: 3, id: 9 });
  s.put(3, 64, 3, st(9, 0));
  const b325 = item(325, { count: 1 });
  clear(s); ok('water bucket fills', s.useBucket(b325, null) === true);
  expectEvent(s, 'item.bucket.fill', 'bucket fill water', { pos: [3.5, 64.5, 3.5] });
  s.put(3, 64, 3, st(10, 0));
  s.rayTarget = () => ({ x: 3, y: 64, z: 3, id: 10 });
  const b325b = item(325, { count: 1 });
  clear(s); ok('lava bucket fills', s.useBucket(b325b, null) === true);
  expectEvent(s, 'item.bucket.fill_lava', 'bucket fill lava', { pos: [3.5, 64.5, 3.5] });
  const b326 = item(326, { count: 1 });
  s.put(4, 64, 4, 0);
  clear(s); ok('water bucket empties', s.useBucket(b326, { location: { x: 4, y: 63, z: 4 }, face: 1 }) === true);
  expectEvent(s, 'item.bucket.empty', 'bucket empty water', { pos: [4.5, 64.5, 4.5] });
  const b327 = item(327, { count: 1 });
  s.put(5, 64, 5, 0);
  clear(s); ok('lava bucket empties', s.useBucket(b327, { location: { x: 5, y: 63, z: 5 }, face: 1 }) === true);
  expectEvent(s, 'item.bucket.empty_lava', 'bucket empty lava', { pos: [5.5, 64.5, 5.5] });

  // cauldron bucket/bottle interactions
  const cs = makeServer();
  cs.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  cs.put(2, 64, 2, st(blockId('cauldron'), 3));
  held(cs, item(325, { count: 1 }));
  clear(cs); cs.onPlace({ location: { x: 2, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(cs, 'item.bucket.fill', 'cauldron bucket fill', { pos: [2.5, 64.5, 2.5] });
  cs.put(2, 64, 2, st(blockId('cauldron'), 0));
  held(cs, item(326, { count: 1 }));
  clear(cs); cs.onPlace({ location: { x: 2, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(cs, 'item.bucket.empty', 'cauldron bucket empty', { pos: [2.5, 64.5, 2.5] });
  cs.put(2, 64, 2, st(blockId('cauldron'), 1));
  held(cs, item(374, { count: 1 }));
  clear(cs); cs.onPlace({ location: { x: 2, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(cs, 'item.bottle.fill', 'cauldron bottle fill', { pos: [2.5, 64.5, 2.5] });
  cs.put(2, 64, 2, st(blockId('cauldron'), 0));
  held(cs, item(373, { count: 1, damage: 0 }));
  clear(cs); cs.onPlace({ location: { x: 2, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(cs, 'item.bottle.empty', 'cauldron bottle empty', { pos: [2.5, 64.5, 2.5] });
  // glass bottle from still water
  cs.put(3, 64, 3, st(9, 0));
  held(cs, item(374, { count: 1 }));
  clear(cs); cs.onPlace({ location: { x: 3, y: 64, z: 3 }, face: 1, item: null });
  expectEvent(cs, 'item.bottle.fill', 'glass bottle fills from water', { pos: [3.5, 64.5, 3.5] });

  // bone meal, hoe, seeds, flint & steel, fire charge
  const us = makeServer();
  us.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  us.put(2, 64, 2, st(59, 0)); // wheat crop
  held(us, item(351, { damage: 15, count: 2 }));
  clear(us); us.onPlace({ location: { x: 2, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(us, 'item.bone_meal.use', 'bone meal on crop', { pos: [2.5, 64.5, 2.5] });
  us.put(3, 64, 2, st(2, 0)); // grass for hoe
  held(us, item(293, { count: 1, damage: 0 }));
  clear(us); us.onPlace({ location: { x: 3, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(us, 'item.hoe.till', 'hoe tills grass', { pos: [3.5, 64.5, 2.5] });
  us.put(4, 64, 2, st(60, 0)); // farmland
  held(us, item(295, { count: 2 }));
  clear(us); us.onPlace({ location: { x: 4, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(us, 'item.crop.plant', 'wheat seeds planted', { pos: [4.5, 65.5, 2.5] });
  us.put(5, 64, 2, st(1, 0)); // stone clicked; fire goes above
  held(us, item(259, { count: 1, damage: 0 }));
  clear(us); us.onPlace({ location: { x: 5, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(us, 'item.flintandsteel.use', 'flint and steel use', { pos: [5.5, 64.5, 2.5] });
  expectEvent(us, 'block.fire.ambient', 'fire placement ambient', { pos: [5.5, 65.5, 2.5] });
  us.put(6, 64, 2, st(1, 0)); // stone clicked; fire charge goes above
  held(us, item(385, { count: 1, damage: 0 }));
  clear(us); us.onPlace({ location: { x: 6, y: 64, z: 2 }, face: 1, item: null });
  expectEvent(us, 'item.firecharge.use', 'fire charge use', { pos: [6.5, 64.5, 2.5] });

  // TNT primed
  const ts = makeServer();
  ts.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  ts.put(2, 64, 2, st(blockId('tnt'), 0));
  clear(ts); ts.igniteTNT(2, 64, 2);
  expectEvent(ts, 'entity.tnt.primed', 'TNT primed', { pos: [2.5, 64.5, 2.5] });

  // portal trigger (playerTick) + portal travel
  const ps = makeServer();
  ps.put(2, 64, 2, st(blockId('portal'), 0));
  ps.put(2, 65, 2, st(blockId('portal'), 0));
  ps.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  ps.portalT = 0; ps.portalCd = 0;
  clear(ps);
  try { ps.playerTick(); } catch (e) { ok('playerTick in portal runs', false, e.message); }
  expectEvent(ps, 'block.portal.trigger', 'portal trigger', { atPlayer: true });
  ps.dim = 0; ps.dims = 2; ps.streamAround = async () => {};
  ps.swapDimState = () => {};
  clear(ps);
  try { await ps.travelTo(1); } catch {}
  expectEvent(ps, 'block.portal.travel', 'portal travel', { atPlayer: true });

  // lightning thunder + impact
  const ls = makeServer();
  ls.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  ls.put(-62, 64, -62, st(1, 0)); // bolt lands at x=-62+0.5, z=-62+0.5, y=65
  const rnd = Math.random;
  Math.random = () => 0;
  clear(ls);
  try { ls.strikeTick(); } finally { Math.random = rnd; }
  expectEvent(ls, 'entity.lightning_bolt.thunder', 'lightning thunder', { pos: [-61.5, 65, -61.5] });
  expectEvent(ls, 'entity.lightning_bolt.impact', 'lightning impact', { pos: [-61.5, 65, -61.5] });

  // sponge absorb
  const ss = makeServer();
  ss.put(2, 64, 2, st(blockId('sponge'), 0));
  ss.put(3, 64, 2, st(9, 0));
  clear(ss); ss.trySpongeAbsorb(2, 64, 2);
  expectEvent(ss, 'block.sponge.absorb', 'sponge absorbs water', { pos: [2.5, 64.5, 2.5] });

  // weather rain start
  const ws = makeServer();
  ws.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  clear(ws); ws.setWeather(true, false);
  expectEvent(ws, 'weather.rain', 'rain starts', { atPlayer: true });
}

// ===========================================================================
// Global audit: every named sound sent during the test is a valid 26.3 event
// with real category and range.
// ===========================================================================
{
  let named = 0;
  const errors = [];
  for (const a of globalAudits) { named += a.named; errors.push(...a.errors); }
  ok('all tests emitted named_sound_effect packets', named > 100, String(named));
  ok('every emitted packet uses a real 26.3 event, category and range', errors.length === 0, errors.slice(0, 5).join(' | '));
  ok('all packets use canonical real event names (no legacy aliases)',
    globalAudits.every((a) => a.errors.length === 0));
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
if (failures.length) {
  console.log('Failures:');
  for (const f of failures) console.log('  - ' + f);
}
process.exit(failed ? 1 : 0);
