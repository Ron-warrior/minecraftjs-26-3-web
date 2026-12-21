// Item 4 save persistence: metadata-driven entity state across packMob /
// restoreMob, LocalServer packDimState / unpackDimState, and the real
// chunkExtrasNow entity NBT round trip (writeNbt / readNbt).
// Run: node tests/test-entity-metadata-persist263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { NbtList, NBT_TAG, writeNbt, readNbt, plain } from '../app/js/modules/shared.js';
import { mobMetadata263 } from '../app/js/local/vanilla26/mob-meta263.js';
import { metaSnapshot263, baseEntityValues263 } from '../app/js/local/vanilla26/other-meta263.js';
import { BOATS263, packBoats263, loadBoats263, boatMetaValues263 } from '../app/js/local/vanilla26/boats263.js';
import {
  CART_TYPES263, cartInfoForType, cartMetaValues263, packCarts263, loadCarts263, makeCart263,
} from '../app/js/local/vanilla26/minecarts263.js';
import {
  paintingMetaValues263, frameMetaValues263, packPaintings263, loadPaintings263,
  packFrames263, loadFrames263,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import {
  createCloud263, cloudMetaValues263, packClouds263, loadClouds263,
} from '../app/js/local/vanilla26/area-cloud263.js';
import {
  displayMetaValues263, packDisplays263, loadDisplays263, createDisplay263,
} from '../app/js/local/vanilla26/display263.js';
import { packLeashKnots263, loadLeashKnots263, spawnLeashKnots263 } from '../app/js/local/vanilla26/leash263.js';
import { entityMetaField263, metadataValidate263 } from '../app/js/world/entityMetadata263.js';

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
initEntities263(entities263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ' — ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ' — ' + detail : ''));
}
const J = (v) => JSON.stringify(v);
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const rowId = (name) => {
  const r = items18.find((x) => x.name === name);
  if (!r) throw new Error('items.json has no row named ' + name);
  return r.id;
};
const metaOf = (entityName, values) => metaSnapshot263(entityName, values);
function diffKeys(a, b) {
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  return [...keys].filter((k) => J(a && a[k]) !== J(b && b[k]));
}

// ---- server harness (same shape as test-other-entities263-server.mjs) ------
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
  s.spawnDrop = () => 0;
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
  if (!(mobs.list instanceof Map)) throw new Error('Mobs did not construct');
  return mobs;
}

// ===========================================================================
// 1. Mob packMob / restoreMob: metadata-driven state survives a save
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const cases = [
    { name: 'creeper', type: 50, setup: (m) => { m.customName = 'Boom'; m.name = 'Boom'; m.nameVisible = true; m.silent = true; m.noGravity = true; m.glowing = true; m.air = 42; m.powered = true; m.health = 13.5; } },
    { name: 'sheep', type: 91, setup: (m) => { m.fleece = 14; m.sheared = true; m.baby = 24000; m.customName = 'Sheep'; m.name = 'Sheep'; m.nameVisible = true; m.health = 8; } },
    { name: 'slime', type: 55, setup: (m) => { m.size = 3; m.health = 9; m.air = 100; m.glowing = true; } },
    { name: 'villager', type: 120, setup: (m) => { m.prof = 3; m.villagerType = 2; m.villagerLevel = 4; m.customName = 'Vill'; m.name = 'Vill'; m.health = 20; } },
    { name: 'wolf', type: 95, setup: (m) => { m.tame = true; m.sitting = true; m.anger = 400; m.collar = 1; m.owner = 'owner-uuid-1'; m.health = 14; m.silent = true; } },
    { name: 'horse', type: 100, setup: (m) => { m.tame = true; m.saddled = true; m.hasChest = false; m.horseType = 0; m.variant = 0x0103; m.health = 25; } },
    { name: 'cat', type: 129, setup: (m) => { m.catType = 7; m.tame = true; m.sitting = true; m.collar = 4; m.health = 10; } },
  ];
  const savedMeta = new Map();
  for (const c of cases) {
    const m = mobs.spawn(c.type, 2, 64, 2);
    c.setup(m);
    const before = mobMetadata263(m);
    savedMeta.set(c.name, before);
    const packed = JSON.parse(JSON.stringify(mobs.packMob(m)));
    const m2 = mobs.restoreMob(packed);
    const after = mobMetadata263(m2);
    const dk = diffKeys(before, after);
    ok(`mob packMob/restoreMob: ${c.name} metadata snapshot matches after save`, dk.length === 0,
      dk.map((k) => `${k}:${J(before[k])}->${J(after[k])}`).join(', '));
  }
  // Enderman carried block is real 26.3 DATA_CARRY_STATE (optional block state) and is saved by vanilla.
  {
    const m = mobs.spawn(58, 2, 64, 3);
    m.carried = 3; m.carriedMeta = 0; m.health = 40;
    const before = mobMetadata263(m);
    const packed = JSON.parse(JSON.stringify(mobs.packMob(m)));
    const m2 = mobs.restoreMob(packed);
    const after = mobMetadata263(m2);
    ok('mob packMob/restoreMob: enderman carried block state (index 16) kept',
      m2.carried === 3 && m2.carriedMeta === 0 && J(before[16]) === J(after[16]),
      `carried ${m.carried}->${m2.carried}/${m2.carriedMeta}, meta16 ${J(before[16])}->${J(after[16])}`);
  }
  // explicit per-state fields on the restored creeper/sheep/villager/wolf
  const crPacked = JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 50))));
  const cr = mobs.restoreMob(crPacked);
  const cm = mobMetadata263(cr);
  ok('mob restore: custom name (optional component) 2, visible 3, silent 4, no gravity 5, air 1, glow flag 0 kept',
    cm[2] === 'Boom' && cm[3] === true && cm[4] === true && cm[5] === true && cm[1] === 42 &&
    (cm[0] & 64) !== 0, J(cm));
  ok('mob restore: creeper powered 17 and fractional health FLOAT 9 kept',
    cm[17] === true && cm[9] === 13.5, J({ p: cm[17], h: cm[9] }));
  ok('mob packMob/restoreMob: creeper on-fire (Fire/burnT) kept', (() => {
    const m = mobs.spawn(50, 2, 64, 4); m.burnT = 20;
    const packed = JSON.parse(JSON.stringify(mobs.packMob(m)));
    const m2 = mobs.restoreMob(packed);
    return (mobMetadata263(m2)[0] & 1) !== 0;
  })(), 'restored shared flags have no fire bit');
  const sh = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 91)))));
  const sm = mobMetadata263(sh);
  ok('mob restore: sheep wool byte 18 (colour|sheared) and baby 16 kept', sm[18] === 30 && sm[16] === true, J({ w: sm[18], b: sm[16] }));
  const vl = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 120)))));
  const vm = mobMetadata263(vl);
  ok('mob restore: villager data 19 {type, profession, level} kept', J(vm[19]) === J({ type: 2, profession: 14, level: 4 }), J(vm[19]));
  const wf = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 95)))));
  const wm = mobMetadata263(wf);
  ok('mob restore: wolf flags 18, collar 21 kept and owner UUID metadata 19 present from m.owner',
    wm[18] === 7 && wm[21] === 1 && wm[19] !== null && wm[19] !== undefined, J({ f: wm[18], o: wm[19], c: wm[21] }));
  const sl = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 55)))));
  ok('mob restore: slime size 18 kept', mobMetadata263(sl)[18] === 3, J(mobMetadata263(sl)[18]));
  const hr = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob([...mobs.list.values()].find((m) => m.type === 100)))));
  ok('mob restore: horse flags 18 and type/variant 19 kept', mobMetadata263(hr)[18] === 6 && mobMetadata263(hr)[19] === ((0x0103 << 8) | 0), J({ f: mobMetadata263(hr)[18], t: mobMetadata263(hr)[19] }));
}

// ===========================================================================
// 2. LocalServer packDimState / unpackDimState: mobs list + restore
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const cs = mobs.spawn(50, 1.5, 64, 1.5);
  cs.customName = 'DimBoom'; cs.name = 'DimBoom'; cs.nameVisible = true; cs.silent = true; cs.glowing = true;
  cs.air = 77; cs.powered = true; cs.health = 17.5;
  const shp = mobs.spawn(91, 1.5, 64, 2.5);
  shp.fleece = 11; shp.sheared = true; shp.baby = 24000; shp.health = 7;
  const before = [mobMetadata263(cs), mobMetadata263(shp)];
  const pk = JSON.parse(JSON.stringify(s.packDimState()));
  ok('packDimState: mobs rows carry packMob metadata fields (name, silent, glowing, air, powered, fleece, sheared, baby)',
    Array.isArray(pk.mobs) && pk.mobs.length === 2 &&
    pk.mobs[0].name === 'DimBoom' && pk.mobs[0].nameVisible === true && pk.mobs[0].silent === true &&
    pk.mobs[0].glowing === true && pk.mobs[0].air === 77 && pk.mobs[0].powered === true &&
    pk.mobs[1].fleece === 11 && pk.mobs[1].sheared === true && pk.mobs[1].baby === 24000,
    J(pk.mobs && pk.mobs.map((r) => Object.keys(r).length && { n: r.name, s: r.silent, g: r.glowing, a: r.air, p: r.powered, f: r.fleece, b: r.baby })));
  const t = makeServer();
  const tm = withMobs(t);
  const st = t.unpackDimState(pk);
  ok('unpackDimState: returns savedMobs rows from the save', Array.isArray(st.savedMobs) && st.savedMobs.length === 2, J(st.savedMobs && st.savedMobs.length));
  const restored = st.savedMobs.map((row) => tm.restoreMob(row));
  const after = restored.map((m) => mobMetadata263(m));
  ok('unpackDimState + restoreMob: creeper/sheep metadata snapshots match pre-save',
    diffKeys(before[0], after[0]).length === 0 && diffKeys(before[1], after[1]).length === 0,
    `creeper ${diffKeys(before[0], after[0]).join(',')} sheep ${diffKeys(before[1], after[1]).join(',')}`);
}

// ===========================================================================
// 3. Item-3 entities: packDimState / unpackDimState metadata round trip
// ===========================================================================
const s3 = makeServer();
const save3 = { expected: {}, before: {} };
{
  // ---- displays: item, block, text ----------------------------------------
  const nearP = (a, b, e = 1e-5) => typeof a === 'number' && Math.abs(a - b) <= e;
  const di = createDisplay263(s3, 'item_display', 4.5, 65, 4.5, {
    transformation: { translation: [0.1, 0.2, 0.3], scale: [2, 2, 2], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0.3827, 0, 0.9239] },
    interpolation_duration: 5, start_interpolation: 2, teleport_duration: 3, billboard: 'vertical',
    view_range: 1.5, shadow_radius: 0.25, shadow_strength: 0.75, width: 1.25, height: 0.6,
    glow_color_override: 0x00ff00, brightness: { sky: 7, block: 11 },
    item: { id: 'minecraft:diamond', count: 2 }, item_display: 'gui',
  });
  const db = createDisplay263(s3, 'block_display', 5.5, 66, 4.5, {
    transformation: { translation: [0, 0.25, 0], scale: [0.5, 0.5, 0.5], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    billboard: 'horizontal', block_state: 'minecraft:oak_planks',
  });
  const dt = createDisplay263(s3, 'text_display', 6.5, 67, 4.5, {
    transformation: { translation: [0, 1, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    interpolation_duration: 10, billboard: 'center', text: 'Persist me', line_width: 180,
    background: -16777216, text_opacity: 200, shadow: true, see_through: true,
  });
  save3.displays = [di, db, dt].map((d) => ({ entityName: d.entityName, meta: metaOf(d.entityName, displayMetaValues263(d)) }));
  save3.expected.displayItemMeta = save3.displays[0].meta;
  save3.expected.displayBlockMeta = save3.displays[1].meta;
  save3.expected.displayTextMeta = save3.displays[2].meta;
  const dim = save3.displays[0].meta;
  const dbm = save3.displays[1].meta;
  const dtm = save3.displays[2].meta;
  ok('display metadata before save: item stack at 23, context at 24, transform 11/12/13/14, billboard 15, brightness 16',
    dim[23] && typeof dim[23] === 'object' && dim[23].id === rowId('diamond') && dim[23].count === 2 &&
    dim[11] && nearP(dim[11].x, 0.1) && nearP(dim[11].y, 0.2) && nearP(dim[11].z, 0.3) && dim[12] && dim[12].x === 2 && dim[13] && dim[14] &&
    dim[15] === 1 && dim[16] === ((11 << 4) | (7 << 20)), J({ it: dim[23], tr: dim[11], bb: dim[15], br: dim[16] }));
  ok('display metadata before save: block state id at 23 is a real non-air 26.3 state',
    Number.isInteger(dbm[23]) && dbm[23] > 0 && db && db.data.block_state && db.data.block_state.state === dbm[23], J({ st: dbm[23], data: db && db.data.block_state }));
  ok('display metadata before save: text 23, line width 24, background 25, opacity 26, style flags 27',
    dtm[23] === 'Persist me' && dtm[24] === 180 && dtm[25] === -16777216 && dtm[26] === -56 && (dtm[27] & 1) === 1 && (dtm[27] & 2) === 2 && (dtm[27] & 4) === 0, J({ t: dtm[23], lw: dtm[24], bg: dtm[25], op: dtm[26], fl: dtm[27] }));

  // ---- painting -----------------------------------------------------------
  s3.paintings.push({ x: 7, y: 64, z: 6, w: 3, h: 4, sx: 7, sy: 64, sz: 5, facing: 1, title: 'Backyard', variant: 'backyard', eid: null });
  save3.expected.painting = metaOf('painting', paintingMetaValues263(s3.paintings[0]));
  ok('painting metadata before save: direction 8 = WEST(4), variant id 9',
    save3.expected.painting[8] === 4 && save3.expected.painting[9] !== undefined && save3.expected.painting[9] !== null, J(save3.expected.painting));

  // ---- frames: item_frame + glow_item_frame --------------------------------
  s3.frames.push({ x: 6, y: 64, z: 6, sx: 6, sy: 64, sz: 5, facing: 2, item: item(rowId('diamond'), { count: 2 }), rotation: 3, eid: null, glow: false, kind: 'item_frame' });
  s3.frames.push({ x: 5, y: 64, z: 6, sx: 5, sy: 64, sz: 5, facing: 1, item: item(rowId('filled_map'), { nbt: { MapId: 5 } }), rotation: 5, eid: null, glow: true, kind: 'glow_item_frame' });
  save3.expected.frames = s3.frames.map((fr) => metaOf(fr.kind, frameMetaValues263(fr)));
  ok('frame metadata before save: direction 8, item 9, rotation 10 for both frame kinds',
    save3.expected.frames[0][8] === 2 && save3.expected.frames[0][9] && save3.expected.frames[0][9].id === rowId('diamond') && save3.expected.frames[0][10] === 3 &&
    save3.expected.frames[1][8] === 4 && save3.expected.frames[1][9] && save3.expected.frames[1][10] === 5, J(save3.expected.frames));

  // ---- area effect cloud --------------------------------------------------
  const cloud = createCloud263({
    x: 5, y: 64, z: 5, radius: 2.25, duration: 600, waitTime: 10, reapplicationDelay: 20,
    radiusOnUse: -0.5, radiusPerTick: -0.005, potionDurationScale: 0.25, color: 0x336699,
    effects: [{ id: 19, duration: 900, amplifier: 0 }], owner: 1,
  });
  cloud.id = 3005; cloud.eid = 3005; cloud.waiting = true;
  s3.lingered.set(3005, cloud);
  save3.expected.cloud = metaOf('area_effect_cloud', cloudMetaValues263(cloud));
  ok('cloud metadata before save: radius 8 = 2.25, waiting 9 = true, particle 10 carries colour',
    save3.expected.cloud[8] === 2.25 && save3.expected.cloud[9] === true && save3.expected.cloud[10] && save3.expected.cloud[10].id === 28 && save3.expected.cloud[10].color === (0x336699 >>> 0),
    J(save3.expected.cloud));

  // ---- boats --------------------------------------------------------------
  const boatIdx = (n) => BOATS263.find((b) => b.entityName === n).index;
  s3.boats.set(3001, {
    id: 3001, eid: 3001, x: 3.5, y: 64, z: 3.5, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07, age: 12,
    dmg: 2, hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
    typeIndex: boatIdx('oak_chest_boat'), chest: true, entityName: 'oak_chest_boat',
    slots: new Array(27).fill(null),
  });
  s3.boats.get(3001).slots[3] = item(rowId('diamond'), { count: 2 });
  s3.boats.set(3008, {
    id: 3008, eid: 3008, x: 4.5, y: 64, z: 3.5, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07, age: 0,
    dmg: 0.5, hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
    typeIndex: boatIdx('spruce_boat'), chest: false, entityName: 'spruce_boat', slots: null,
  });
  save3.expected.boats = [s3.boats.get(3001), s3.boats.get(3008)].map((b) => metaOf(b.entityName, boatMetaValues263(b)));
  ok('boat metadata before save: VehicleEntity hurt/damage 8/9/10 and AbstractBoat paddles/bubble 11/12/13',
    save3.expected.boats[0][8] === 0 && save3.expected.boats[0][9] === 1 && save3.expected.boats[0][10] === 2 &&
    save3.expected.boats[0][11] === false && save3.expected.boats[0][12] === false && save3.expected.boats[0][13] === 0, J(save3.expected.boats[0]));

  // ---- minecarts ----------------------------------------------------------
  const mk = (type, extra) => {
    const c = makeCart263(cartInfoForType(type), 4.5, 64.35, 4.5, extra);
    c.id = 3002 + type; c.eid = c.id;
    s3.carts.set(c.id, c);
    return c;
  };
  const cChest = mk(1, {
    slots: new Array(27).fill(null), hurtTime: 2, hurtDir: 0, damageFloat: 1.5,
    displayBlockState: 42, displayOffset: 3,
  });
  cChest.slots[1] = item(rowId('emerald'), { count: 4 });
  const cFurnace = mk(2, { fuel: 1200, slots: null });
  const cHopper = mk(5, { enabled: true, slots: new Array(5).fill(null) });
  const cCmd = mk(6, { cmd: 'say hi', cmdOut: 'hi', slots: null });
  save3.expected.carts = [cChest, cFurnace, cHopper, cCmd].map((c) => metaOf(c.entityName, cartMetaValues263(c)));
  ok('minecart metadata before save: custom display block 11, offset 12, fuel 13, command 13/14, hurt/damage 8/9/10',
    save3.expected.carts[0][11] === 42 && save3.expected.carts[0][12] === 3 && save3.expected.carts[0][9] === 0 && save3.expected.carts[0][10] === 1.5 &&
    save3.expected.carts[1][13] === true && save3.expected.carts[3][13] === 'say hi' && save3.expected.carts[3][14] === 'hi', J({ c0: save3.expected.carts[0], f: save3.expected.carts[1], cm: save3.expected.carts[3] }));

  // ---- leash knot ---------------------------------------------------------
  s3.leashKnots.set('8,64,8', { x: 8, y: 64, z: 8, eid: null });
  save3.expected.knot = metaOf('leash_knot', baseEntityValues263({}));

  // ---- save and restore ---------------------------------------------------
  const pk = JSON.parse(JSON.stringify(s3.packDimState()));
  const t = makeServer();
  const st = t.unpackDimState(pk);
  Object.assign(t, st);
  const afterDisplays = [...t.displays.values()].map((d) => ({ entityName: d.entityName, meta: metaOf(d.entityName, displayMetaValues263(d)) }));
  const afterPainting = t.paintings[0] && metaOf('painting', paintingMetaValues263(t.paintings[0]));
  const afterFrames = t.frames.map((fr) => metaOf(fr.kind, frameMetaValues263(fr)));
  const afterCloud = [...t.lingered.values()][0] && metaOf('area_effect_cloud', cloudMetaValues263([...t.lingered.values()][0]));
  const afterBoats = [t.boats.get(3001), t.boats.get(3008)].map((b) => b && metaOf(b.entityName, boatMetaValues263(b)));
  const afterCarts = [t.carts.get(3003), t.carts.get(3004), t.carts.get(3007), t.carts.get(3008)].map((c) => c && metaOf(c.entityName, cartMetaValues263(c)));

  const checkGroup = (label, before, after) => {
    const dk = diffKeys(before, after);
    ok(`save round trip: ${label} metadata snapshot matches after unpack`, dk.length === 0,
      dk.map((k) => `${k}:${J(before[k])}->${J(after && after[k])}`).join(', '));
  };
  ok('save round trip: 3 displays restored', t.displays.size === 3 && afterDisplays.length === 3, String(t.displays.size));
  const dispSorted = [...save3.displays].sort((a, b) => a.entityName.localeCompare(b.entityName));
  const afterSorted = [...afterDisplays].sort((a, b) => a.entityName.localeCompare(b.entityName));
  for (let i = 0; i < dispSorted.length; i++) checkGroup(`display ${dispSorted[i].entityName}`, dispSorted[i].meta, afterSorted[i] && afterSorted[i].meta);
  checkGroup('display item stack is a real stack after restore (index 23)', { v: save3.expected.displayItemMeta[23] }, { v: afterSorted.find((x) => x.entityName === 'item_display')?.meta[23] });
  checkGroup('display block state is a real state after restore (index 23)', { v: save3.expected.displayBlockMeta[23] }, { v: afterSorted.find((x) => x.entityName === 'block_display')?.meta[23] });
  checkGroup('display text/line width/background/opacity/style flags after restore', save3.expected.displayTextMeta, afterSorted.find((x) => x.entityName === 'text_display')?.meta);
  checkGroup('painting direction + variant', save3.expected.painting, afterPainting);
  ok('save round trip: 2 frames restored (item_frame + glow_item_frame)', t.frames.length === 2 && afterFrames.length === 2 && t.frames[0].kind === 'item_frame' && t.frames[1].kind === 'glow_item_frame' && t.frames[1].glow === true, J(t.frames.map((f) => f.kind)));
  for (let i = 0; i < 2; i++) checkGroup(`frame ${t.frames[i] && t.frames[i].kind}`, save3.expected.frames[i], afterFrames[i]);
  checkGroup('cloud radius + waiting + particle colour', save3.expected.cloud, afterCloud);
  for (let i = 0; i < 2; i++) checkGroup(`boat ${i}`, save3.expected.boats[i], afterBoats[i]);
  ok('save round trip: chest boat keeps Damage 2 and its chest slots', t.boats.get(3001) && t.boats.get(3001).dmg === 2 && t.boats.get(3001).slots[3] && t.boats.get(3001).slots[3].id === rowId('diamond'), J(t.boats.get(3001) && { d: t.boats.get(3001).dmg, s: t.boats.get(3001).slots && t.boats.get(3001).slots[3] }));
  ok('boat transient hurt/paddle/bubble state resets to neutral 26.3 defaults on load (not saved by vanilla)',
    afterBoats[0] && afterBoats[0][8] === 0 && afterBoats[0][11] === false && afterBoats[0][12] === false && afterBoats[0][13] === 0, J(afterBoats[0]));
  for (let i = 0; i < 4; i++) checkGroup(`minecart ${CART_TYPES263[[1, 2, 5, 6][i]].kind}`, save3.expected.carts[i], afterCarts[i]);
  ok('save round trip: carts keep fuel 1200, command output, custom display block/offset and slots',
    t.carts.get(3004).fuel === 1200 && t.carts.get(3008).cmd === 'say hi' && t.carts.get(3008).cmdOut === 'hi' &&
    t.carts.get(3003).displayBlockState === 42 && t.carts.get(3003).displayOffset === 3 && t.carts.get(3003).slots[1].id === rowId('emerald'),
    J({ f: t.carts.get(3004).fuel, cmd: t.carts.get(3008).cmd, db: t.carts.get(3003).displayBlockState, off: t.carts.get(3003).displayOffset }));
  ok('save round trip: leash knot 8,64,8 restored and spawns with real metadata',
    t.leashKnots.has('8,64,8') && (() => {
      t.sent.length = 0; spawnLeashKnots263(t);
      const p = t.sent.find((x) => x.name === 'spawn_entity' && x.name263 === 'minecraft:leash_knot');
      if (!p || !p.metadata) return false;
      const dk = diffKeys(save3.expected.knot, p.metadata);
      return dk.length === 0;
    })(), J(t.leashKnots.get('8,64,8')));
}

// ===========================================================================
// 4. chunkExtrasNow entity NBT round trip: metadata-relevant fields
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const cr = mobs.spawn(50, 1.5, 64, 1.5);
  cr.customName = 'Boom'; cr.name = 'Boom'; cr.nameVisible = true; cr.silent = true; cr.noGravity = true;
  cr.glowing = true; cr.air = 42; cr.powered = true; cr.fuse = 25; cr.health = 13.5;
  const shp = mobs.spawn(91, 1.5, 64, 2.5);
  shp.fleece = 14; shp.sheared = true; shp.baby = 24000; shp.customName = 'Sheep'; shp.nameVisible = false; shp.health = 8;
  // displays
  createDisplay263(s, 'item_display', 2.5, 65, 2.5, {
    transformation: { translation: [0, 0.5, 0], scale: [2, 2, 2], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    interpolation_duration: 5, start_interpolation: 2, teleport_duration: 3, billboard: 'vertical',
    view_range: 1.5, shadow_radius: 0.25, shadow_strength: 0.75, width: 1.25, height: 0.6, glow_color_override: 0x00ff00,
    brightness: { sky: 7, block: 11 }, item: { id: 'minecraft:diamond', count: 2 }, item_display: 'gui',
  });
  createDisplay263(s, 'text_display', 3.5, 65, 2.5, { text: 'NbtText', line_width: 180, background: -16777216, text_opacity: 200, shadow: true, see_through: true });
  // cloud
  const cloud = createCloud263({
    x: 4.5, y: 64, z: 4.5, radius: 2.25, duration: 600, waitTime: 10, reapplicationDelay: 20,
    radiusOnUse: -0.5, radiusPerTick: -0.005, potionDurationScale: 0.25, color: 0x336699,
    effects: [{ id: 19, duration: 900, amplifier: 0 }], owner: 1,
  });
  cloud.id = 3100; s.lingered.set(3100, cloud);
  // frames + painting
  s.frames.push({ x: 5, y: 64, z: 6, sx: 5, sy: 64, sz: 5, facing: 2, item: item(rowId('diamond'), { count: 2 }), rotation: 3, eid: null, glow: false, kind: 'item_frame' });
  s.frames.push({ x: 4, y: 64, z: 6, sx: 4, sy: 64, sz: 5, facing: 1, item: item(rowId('emerald'), { count: 1 }), rotation: 1, eid: null, glow: true, kind: 'glow_item_frame' });
  s.paintings.push({ x: 3, y: 64, z: 6, w: 3, h: 4, sx: 3, sy: 64, sz: 5, facing: 0, title: 'Backyard', variant: 'backyard', eid: null });
  // minecart with custom display + boat with damage
  const cart = makeCart263(cartInfoForType(1), 6.5, 64.35, 6.5, { displayBlockState: 42, displayOffset: 3 });
  cart.id = 3200; s.carts.set(3200, cart);
  const boat = { id: 3201, eid: 3201, x: 7.5, y: 64, z: 6.5, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07, age: 0, dmg: 2,
    hurtTime: 0, hurtDir: 1, paddleLeft: false, paddleRight: false, bubbleTime: 0,
    typeIndex: BOATS263.find((b) => b.entityName === 'oak_chest_boat').index, chest: true, entityName: 'oak_chest_boat', slots: new Array(27).fill(null) };
  boat.slots[2] = item(rowId('diamond'), { count: 1 });
  s.boats.set(3201, boat);
  s.leashKnots.set('2,64,6', { x: 2, y: 64, z: 6, eid: null });

  const ex = s.chunkExtrasNow({ cx: 0, cz: 0, dim: 0 }, false);
  const ents = ex.entities || [];
  let back = null, nbtErr = '';
  try {
    const bytes = writeNbt('', { Entities: new NbtList(NBT_TAG.COMPOUND, ents) });
    back = plain(readNbt(bytes).value);
  } catch (e) { nbtErr = String(e && e.message || e); }
  ok('chunkExtrasNow: entity NBT serialises through writeNbt/readNbt', !!back && Array.isArray(back.Entities) && back.Entities.length === ents.length, nbtErr || `count ${ents.length}`);
  const list = (back && back.Entities) || [];
  const byId = (id) => list.find((e) => e.id === id);
  const at = (x, z) => list.find((e) => Array.isArray(e.Pos) && Math.abs(e.Pos[0] - x) < 0.01 && Math.abs(e.Pos[2] - z) < 0.01);

  // displays
  const idNbt = byId('minecraft:item_display');
  const nearF = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-5;
  ok('chunk NBT: item_display keeps billboard, transformation, interpolation, brightness, view/shadow/width/height/glow, item',
    !!idNbt && idNbt.billboard === 'vertical' && idNbt.transformation && Array.isArray(idNbt.transformation.scale) &&
    idNbt.transformation.scale[0] === 2 && idNbt.interpolation_duration === 5 && idNbt.start_interpolation === 2 &&
    idNbt.teleport_duration === 3 && idNbt.brightness && idNbt.brightness.sky === 7 && idNbt.brightness.block === 11 &&
    nearF(idNbt.view_range, 1.5) && nearF(idNbt.shadow_radius, 0.25) && nearF(idNbt.shadow_strength, 0.75) &&
    nearF(idNbt.width, 1.25) && nearF(idNbt.height, 0.6) && idNbt.glow_color_override === 0x00ff00 &&
    idNbt.item && String(idNbt.item.id).includes('diamond') && idNbt.item_display === 'gui',
    J(idNbt && { ...idNbt, Pos: undefined, Rotation: undefined, transformation: idNbt.transformation && { scale: idNbt.transformation.scale } }));
  const txNbt = byId('minecraft:text_display');
  ok('chunk NBT: text_display keeps text, line_width, background, opacity, shadow/see_through flags',
    !!txNbt && txNbt.text && txNbt.line_width === 180 && txNbt.background === -16777216 && txNbt.text_opacity === 200 &&
    txNbt.shadow === 1 && txNbt.see_through === 1, J(txNbt && { t: txNbt.text, lw: txNbt.line_width, bg: txNbt.background, op: txNbt.text_opacity, sh: txNbt.shadow }));

  // cloud
  const clNbt = byId('minecraft:area_effect_cloud');
  ok('chunk NBT: area_effect_cloud keeps Radius, WaitTime, Duration, ReapplicationDelay, RadiusOnUse/PerTick, scale, potion colour/effects',
    !!clNbt && clNbt.Radius === 2.25 && clNbt.WaitTime === 10 && clNbt.Duration === 600 && clNbt.ReapplicationDelay === 20 &&
    clNbt.RadiusOnUse === -0.5 && Math.abs(clNbt.RadiusPerTick + 0.005) < 1e-9 && clNbt.potion_duration_scale === 0.25 &&
    clNbt.potion_contents && clNbt.potion_contents.custom_color === 0x336699 &&
    Array.isArray(clNbt.potion_contents.custom_effects) && clNbt.potion_contents.custom_effects[0].duration === 900,
    J(clNbt && { r: clNbt.Radius, w: clNbt.WaitTime, d: clNbt.Duration, pc: clNbt.potion_contents }));

  // frames
  const frNbt = list.filter((e) => e.id === 'minecraft:item_frame' || e.id === 'minecraft:glow_item_frame');
  const itemFr = frNbt.find((e) => e.id === 'minecraft:item_frame');
  const glowFr = frNbt.find((e) => e.id === 'minecraft:glow_item_frame');
  const frDir = (e) => (e && (e.facing !== undefined ? e.facing : e.Facing));
  ok('chunk NBT: item_frame/glow_item_frame keep 26.3 ids, direction, ItemRotation and Item',
    frNbt.length === 2 && !!itemFr && frDir(itemFr) === 2 && itemFr.ItemRotation === 3 && !!itemFr.Item &&
    !!glowFr && frDir(glowFr) === 1 && glowFr.ItemRotation === 1 && !!glowFr.Item, J(frNbt.map((e) => ({ id: e.id, d: frDir(e), r: e.ItemRotation, it: !!e.Item }))));

  // painting
  const ptNbt = byId('minecraft:painting');
  ok('chunk NBT: painting keeps lowercase facing, variant and tile position',
    !!ptNbt && (ptNbt.facing === 0 || ptNbt.Facing === 0) && String(ptNbt.variant || '').includes('backyard') &&
    ptNbt.TileX === 3 && ptNbt.TileY === 64 && ptNbt.TileZ === 6, J(ptNbt));

  // mobs
  const crNbt = at(1.5, 1.5);
  ok('chunk NBT: creeper keeps base Entity/Living metadata fields (CustomName, CustomNameVisible, Silent, NoGravity, Glowing, Air, Health)',
    !!crNbt && String(crNbt.id).endsWith('creeper') && !!crNbt.CustomName && crNbt.CustomNameVisible === 1 &&
    crNbt.Silent === 1 && crNbt.NoGravity === 1 && crNbt.Glowing === 1 && crNbt.Air === 42 && crNbt.Health === 13.5,
    J(crNbt && { id: crNbt.id, n: crNbt.CustomName, v: crNbt.CustomNameVisible, s: crNbt.Silent, g: crNbt.NoGravity, gl: crNbt.Glowing, a: crNbt.Air, h: crNbt.Health }));
  ok('chunk NBT: creeper keeps per-mob metadata fields (powered, Fuse/ignited)',
    !!crNbt && crNbt.powered === 1 && crNbt.Fuse === 25,
    J(crNbt && { p: crNbt.powered, f: crNbt.Fuse, ig: crNbt.ignited }));
  const shNbt = at(1.5, 2.5);
  ok('chunk NBT: sheep keeps per-mob metadata fields (Color 14, Sheared 1, Age/baby) and base CustomName/Health',
    !!shNbt && String(shNbt.id).endsWith('sheep') && shNbt.Color === 14 && shNbt.Sheared === 1 &&
    (shNbt.Age !== undefined ? shNbt.Age < 0 : shNbt.Baby === 1) && shNbt.CustomName === 'Sheep' && shNbt.Health === 8,
    J(shNbt && { id: shNbt.id, c: shNbt.Color, s: shNbt.Sheared, age: shNbt.Age, b: shNbt.Baby, n: shNbt.CustomName, h: shNbt.Health }));

  // cart + boat metadata-relevant chunk NBT
  const cartNbt = list.find((e) => e.id === 'minecraft:chest_minecart');
  ok('chunk NBT: chest minecart keeps DisplayState and DisplayOffset (custom display block metadata 11/12)',
    !!cartNbt && cartNbt.DisplayState === 42 && cartNbt.DisplayOffset === 3, J(cartNbt && { d: cartNbt.DisplayState, o: cartNbt.DisplayOffset }));
  const boatNbt = list.find((e) => e.id === 'minecraft:oak_chest_boat');
  ok('chunk NBT: chest boat keeps Damage and chest Items',
    !!boatNbt && boatNbt.Damage === 2 && Array.isArray(boatNbt.Items), J(boatNbt && { d: boatNbt.Damage, items: boatNbt.Items }));
  ok('chunk NBT: leash_knot emitted', !!list.find((e) => e.id === 'minecraft:leash_knot'));
  // an empty item frame must also serialise (Item tag must be omitted/empty, never null)
  const sEmpty = makeServer();
  sEmpty.frames.push({ x: 2, y: 64, z: 2, sx: 2, sy: 64, sz: 1, facing: 0, item: null, rotation: 0, eid: null, glow: false, kind: 'item_frame' });
  let emptyOk = false, emptyErr = '';
  try {
    const exE = sEmpty.chunkExtrasNow({ cx: 0, cz: 0, dim: 0 }, false);
    const bytes = writeNbt('', { Entities: new NbtList(NBT_TAG.COMPOUND, exE.entities) });
    emptyOk = bytes.length > 0;
  } catch (e) { emptyErr = String(e && e.message || e); }
  ok('chunk NBT: empty item frame serialises without a null Item tag', emptyOk, emptyErr);
}

console.log(`entity-metadata-persist263: ${passed} passed, ${failed} failed`);
if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  process.exit(1);
}
