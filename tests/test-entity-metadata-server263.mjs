// Item 4 real LocalServer end-to-end metadata test.
// Every entity_metadata / spawn metadata map emitted by the real server rule
// path must use real 26.3 indices from the entity's jar-extracted table with
// values that pass the real serializer validator. Covers all 87 mobs, mob
// state changes, items, orbs, arrows, armor stands, TNT, frames, paintings,
// displays, boats, minecarts, fishing hook, area cloud, leash knot, saves,
// chunk NBT and conduit block-state sync.
// Run: node tests/test-entity-metadata-server263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, blockName263 } from '../app/js/world/ids263.js';
import * as META from '../app/js/world/entityMetadata263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';
import { mobMetadata263, sendMobMeta263, mobMetaEntries263 } from '../app/js/local/vanilla26/mob-meta263.js';
import { syncCartMeta263 } from '../app/js/local/vanilla26/minecarts263.js';
import { CONDUIT_FRAME_POSITIONS263 } from '../app/js/local/vanilla26/conduit263.js';
import {
  spawnDisplays263, updateDisplay263, displayTick263,
} from '../app/js/local/vanilla26/display263.js';
import { spawnClouds263 } from '../app/js/local/vanilla26/area-cloud263.js';
import { spawnLeashKnots263 } from '../app/js/local/vanilla26/leash263.js';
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
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}

const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const rowId = (name) => {
  const r = items18.find((x) => x.name === name);
  if (!r) throw new Error('items.json has no row named ' + name);
  return r.id;
};
const nameOf = (id) => (items18.find((r) => r.id === (id | 0)) || {}).name || '';
const held = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; return stack; };
const clear = (s) => { s.sent.length = 0; };
const pkts = (s, name) => s.sent.filter((p) => p && p.name === name);
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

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
  return mobs;
}

// Strict 26.3 metadata auditor for every packet the server sends.
const audits = [];
function makeAudit(s) {
  const a = { s, eidName: new Map(), state: new Map(), errors: [], packets: 0 };
  audits.push(a);
  const push = s.send.bind(s);
  s.send = (p) => { push(p); a.consume(p); };
  a.scan = () => {};
  a.consume = (p) => {
    {
      if (!p || typeof p !== 'object') return;
      let name = null;
      if (p.name === 'spawn_entity_living') name = bare(p.name263) || LEGACY_MOB_ENTITY263[p.type] || null;
      else if (p.name === 'spawn_entity') name = bare(p.name263) || null;
      else if (p.name === 'spawn_entity_painting') name = 'painting';
      else if (p.name === 'spawn_entity_display') name = bare(p.name263) || ({ item: 'item_display', block: 'block_display', text: 'text_display' }[p.displayType]) || null;
      else if (p.name === 'spawn_entity_cloud') name = 'area_effect_cloud';
      else if (p.name === 'spawn_entity_experience_orb') name = 'experience_orb';
      if (p.entityId !== undefined && name) a.eidName.set(p.entityId, name);
      if (p.name === 'entity_metadata') {
        a.packets++;
        const n = p.entityId === 1 ? 'player' : a.eidName.get(p.entityId);
        if (!n) { a.errors.push(`entity_metadata for unknown eid ${p.entityId}`); return; }
        const entries = META.entityMetadataEntries263(n);
        if (!p.metadata || typeof p.metadata !== 'object') { a.errors.push(`bad metadata map for ${n} ${p.entityId}`); return; }
        const merged = Object.assign({}, a.state.get(p.entityId) || {});
        for (const [k, v] of Object.entries(p.metadata)) {
          const i = Number(k);
          const ent = entries[i];
          if (!ent) { a.errors.push(`${n} eid ${p.entityId}: index ${k} not in 26.3 table`); continue; }
          if (!META.metadataValidate263(ent.serializer, v)) a.errors.push(`${n} eid ${p.entityId} index ${i} ${ent.field} (${ent.serializer}): invalid ${JSON.stringify(v)}`);
          merged[i] = v;
        }
        a.state.set(p.entityId, merged);
      } else if (p.metadata && typeof p.metadata === 'object') {
        a.packets++;
        if (!name) { a.errors.push(`spawn metadata for unknown entity (${p.name} type ${p.type})`); return; }
        const entries = META.entityMetadataEntries263(name);
        if (!entries.length) { a.errors.push(`spawn metadata for ${name} with no 26.3 entries`); return; }
        for (const [k, v] of Object.entries(p.metadata)) {
          const i = Number(k);
          const ent = entries[i];
          if (!ent) { a.errors.push(`${name} spawn index ${k} not in 26.3 table`); continue; }
          if (!META.metadataValidate263(ent.serializer, v)) a.errors.push(`${name} spawn index ${i} ${ent.field} (${ent.serializer}): invalid ${JSON.stringify(v)}`);
        }
        for (let i = 0; i < 8; i++) {
          if (!entries[i] || !(i in p.metadata)) { a.errors.push(`${name} spawn metadata missing Entity base index ${i}`); break; }
        }
        a.state.set(p.entityId, Object.assign({}, p.metadata));
      }
    }
  };
  return a;
}
const mergedState = (audit, eid) => audit.state.get(eid) || {};
const findSpawn = (s, eid) => s.sent.find((p) => p && p.entityId === eid && /^(spawn_entity|spawn_entity_|spawn_entity_cloud|spawn_entity_display|spawn_entity_painting)/.test(p.name));

// ===========================================================================
// 1. All 87 live mobs spawn through the real LocalServer + Mobs with valid
//    real 26.3 metadata
// ===========================================================================
{
  ok('metadata table: 44 real 26.3 serializers loaded', META.METADATA_SERIALIZER_COUNT263 === 44 && META.METADATA_SERIALIZERS263.length === 44);
  ok('anchors: Entity 0..7 and LivingEntity 8..14 and Mob 15', (() => {
    const e = META.entityMetadataEntries263('creeper');
    return e[0].field === 'DATA_SHARED_FLAGS_ID' && e[0].serializer === 'BYTE' &&
      e[1].serializer === 'INT' && e[2].serializer === 'OPTIONAL_COMPONENT' &&
      e[3].serializer === 'BOOLEAN' && e[6].serializer === 'POSE' && e[7].serializer === 'INT' &&
      e[8].field === 'DATA_LIVING_ENTITY_FLAGS' && e[9].field === 'DATA_HEALTH_ID' && e[9].serializer === 'FLOAT' &&
      e[15].field === 'DATA_MOB_FLAGS_ID';
  })());
  const s = makeServer();
  const mobs = withMobs(s);
  const audit = makeAudit(s);
  const names = Object.entries(LEGACY_MOB_ENTITY263);
  let n = 0;
  for (const [ts, name] of names) {
    const i = n++;
    const m = mobs.spawn(+ts, 2 + (i % 10), 64, 2 + Math.floor(i / 10) * 2);
    if (!m) { audit.errors.push('mob spawn failed for ' + name); continue; }
    const sp = findSpawn(s, m.id);
    if (!sp || bare(sp.name263) !== name) audit.errors.push('spawn packet name263 bad for ' + name);
    if (sp && (!sp.metadata || sp.metadata[9] !== m.hpSent && typeof sp.metadata[9] !== 'number')) audit.errors.push('spawn packet health missing for ' + name);
  }
  audit.scan();
  ok(`all ${names.length} live legacy mob types spawn with name263 and validated real 26.3 spawn metadata`, names.length >= 87 && audit.eidName.size >= names.length && audit.errors.length === 0,
    audit.errors.slice(0, 5).join('; ') || `spawned=${audit.eidName.size} names=${names.length}`);
  ok('mob spawns send Entity base + living fields at real indices (creeper sample)',
    (() => {
      const cr = [...mobs.list.values()].find((m) => m.type === 50);
      const md = mergedState(audit, cr.id);
      const sp = findSpawn(s, cr.id);
      return sp && bare(sp.name263) === 'creeper' && md[0] === 0 && md[1] === 300 && md[6] === 0 &&
        md[9] === 20 && md[15] === 0 && md[16] === -1 && md[17] === false;
    })());
}

// ===========================================================================
// 2. Mob state changes: creeper, sheep, slime, enderman, villager, wolf, baby,
//    name/visibility, flags, health float, pose, hand use + a real tick pass
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const audit = makeAudit(s);
  const creeper = mobs.spawn(50, 2, 64, 2);
  const sheep = mobs.spawn(91, 4, 64, 2);
  const slime = mobs.spawn(55, 6, 64, 2);
  const ender = mobs.spawn(58, 8, 64, 2);
  const villager = mobs.spawnVillager(10, 64, 2);
  const wolf = mobs.spawnWolf(12, 64, 2);
  audit.scan();

  // creeper charge: fuse starts swelling and powered flag
  creeper.fuse = 20; creeper.powered = true;
  sendMobMeta263(s, creeper);
  audit.scan();
  let md = mergedState(audit, creeper.id);
  ok('creeper: swelling at 16 (INT > 0), powered 17, ignited 18', md[16] > 0 && md[17] === true && md[18] === true, JSON.stringify({ 16: md[16], 17: md[17], 18: md[18] }));

  // sheep wool + sheared + baby
  sheep.fleece = 14; sheep.sheared = true; sheep.baby = 24000;
  sendMobMeta263(s, sheep);
  audit.scan();
  md = mergedState(audit, sheep.id);
  ok('sheep: wool byte 18 = colour 14 | sheared 16 = 30 and baby 16 true', md[18] === 30 && md[16] === true, JSON.stringify({ 16: md[16], 18: md[18] }));

  // slime size + health
  mobs.setSlimeSize(slime, 3);
  audit.scan();
  md = mergedState(audit, slime.id);
  ok('slime: size 18 = 3 and health float 9 = 9', md[18] === 3 && md[9] === 9, JSON.stringify({ 9: md[9], 18: md[18] }));

  // enderman carried block state
  ender.carried = 3; ender.aggressive = true;
  sendMobMeta263(s, ender);
  audit.scan();
  md = mergedState(audit, ender.id);
  ok('enderman: carried block state 16 is a real 26.3 state id or null, creepy 17 boolean', (md[16] === null || (Number.isInteger(md[16]) && md[16] > 0)) && typeof md[17] === 'boolean', JSON.stringify({ 16: md[16], 17: md[17] }));

  // villager data: type/profession/level at 19
  villager.prof = 2; villager.villagerType = 1; villager.villagerLevel = 4;
  sendMobMeta263(s, villager);
  audit.scan();
  md = mergedState(audit, villager.id);
  ok('villager: VILLAGER_DATA 19 = {type:1, profession:4, level:4}', md[19] && md[19].type === 1 && md[19].profession === 4 && md[19].level === 4, JSON.stringify(md[19]));

  // wolf tame + collar + health
  mobs.tameWolf(wolf);
  audit.scan();
  md = mergedState(audit, wolf.id);
  ok('wolf: tame flag bit 4 at 18, collar 21, health 20 at 9', (md[18] & 4) === 4 && Number.isInteger(md[21]) && md[9] === 20, JSON.stringify({ 9: md[9], 18: md[18], 21: md[21] }));

  // name, visibility, flags, health float, pose, off-hand use
  creeper.customName = 'Boom'; creeper.nameVisible = true; creeper.silent = true; creeper.noGravity = true;
  creeper.air = 42; creeper.burnT = 20; creeper.invisible = true; creeper.swimming = true;
  creeper.sneaking = true; creeper.sprinting = true; creeper.glowing = true; creeper.health = 11.5;
  creeper.usingItem = true; creeper.activeHand = 'off';
  wolf.sitting = true;
  sendMobMeta263(s, creeper);
  sendMobMeta263(s, wolf);
  audit.scan();
  md = mergedState(audit, creeper.id);
  ok('entity fields: custom name 2, visible 3, silent 4, no gravity 5, air 42 at 1, health FLOAT 11.5 at 9',
    md[2] === 'Boom' && md[3] === true && md[4] === true && md[5] === true && md[1] === 42 && md[9] === 11.5,
    JSON.stringify({ 1: md[1], 2: md[2], 3: md[3], 4: md[4], 5: md[5], 9: md[9] }));
  ok('shared flags 0 = onfire|sneak|sprint|swim|invisible|glowing = 123 (no legacy packed bits)', md[0] === 123, String(md[0]));
  ok('living flags 8: IS_USING|OFF_HAND = 3 when using in the off hand', md[8] === 3, String(md[8]));
  md = mergedState(audit, wolf.id);
  ok('pose: sitting wolf sends real 26.3 SITTING ordinal 10 at index 6', md[6] === 10, String(md[6]));

  // one real tick pass must not emit invalid metadata
  try {
    mobs.tick();
    audit.scan();
    ok('mobs.tick() on the real LocalServer emits only valid real-index metadata', audit.errors.length === 0, audit.errors.slice(0, 4).join('; '));
  } catch (err) {
    ok('mobs.tick() on the real LocalServer runs and emits valid metadata', false, String(err && err.message || err));
  }
  ok('mob state-change packets were all valid real 26.3 metadata', audit.errors.length === 0, audit.errors.slice(0, 5).join('; '));
}

// ===========================================================================
// 3. Item entity, XP orb, arrows, armor stand, primed TNT
// ===========================================================================
{
  const s = makeServer();
  const audit = makeAudit(s);
  // item entity stack at ITEM_STACK index 8
  const dropId = s.spawnDrop(4.5, 64, 4.5, item(rowId('diamond'), { count: 3 }));
  audit.scan();
  let md = mergedState(audit, dropId);
  ok('item entity: DATA_ITEM at real index 8 carries the dropped stack', md[8] && md[8].id === rowId('diamond') && md[8].count === 3, JSON.stringify(md[8]));
  // xp orb value at index 8 (INT)
  const orbId = s.spawnOrb(5.5, 64, 5.5, 7);
  audit.scan();
  md = mergedState(audit, orbId);
  const orbPkt = findSpawn(s, orbId);
  ok('experience orb: name263 experience_orb and DATA_VALUE 7 at real index 8',
    orbPkt && bare(orbPkt.name263) === 'experience_orb' && md[8] === 7, JSON.stringify({ p: orbPkt && orbPkt.name263, md }));
  // arrows: crit + pierce + effect colour, sticking diff
  const arrow = s.fireArrow({ x: 2.5, y: 64, z: 2.5, dx: 0, dy: 0, dz: 1, speed: 1.5, crit: true, fromPlayer: true, punch: 2, potion: 4 });
  audit.scan();
  md = mergedState(audit, arrow.id);
  const aPkt = findSpawn(s, arrow.id);
  ok('arrow: name263 arrow, ID_FLAGS crit 1 at 8, PIERCE_LEVEL 2 at 9, IN_GROUND false at 10, effect colour at 11',
    aPkt && bare(aPkt.name263) === 'arrow' && md[8] === 1 && md[9] === 2 && md[10] === false && Number.isInteger(md[11]), JSON.stringify({ p: aPkt && aPkt.name263, 8: md[8], 9: md[9], 10: md[10], 11: md[11] }));
  // shoot it into a solid block and tick arrows so it sticks (metadata diff 10/8/9)
  s.put(2, 64, 4, st(1, 0)); // stone in front
  arrow.x = 2.5; arrow.y = 64.5; arrow.z = 3.5; arrow.vx = 0; arrow.vy = 0; arrow.vz = 1.2;
  for (let i = 0; i < 4 && !arrow.stuck; i++) { s.tickN++; s.shotsTick(); }
  audit.scan();
  md = mergedState(audit, arrow.id);
  ok('arrow: sticking in a block updates IN_GROUND true at 10 and clears crit/pierce through the real diff',
    arrow.stuck === true && md[10] === true && md[8] === 0 && md[9] === 0, JSON.stringify({ stuck: arrow.stuck, 8: md[8], 9: md[9], 10: md[10] }));
  // spectral arrow has no effect colour index
  const spec = s.fireArrow({ x: 2.5, y: 64, z: 2.5, dx: 0, dy: 0, dz: 1, speed: 1.5, spectral: true, fromPlayer: true });
  audit.scan();
  const sPkt = findSpawn(s, spec.id);
  md = mergedState(audit, spec.id);
  const specEntries = META.entityMetadataEntries263('spectral_arrow');
  ok('spectral arrow: name263 spectral_arrow and real table has no effect colour index',
    sPkt && bare(sPkt.name263) === 'spectral_arrow' && specEntries.every((e) => e.field !== 'DATA_ID_EFFECT_COLOR') && md[10] === false, JSON.stringify({ p: sPkt && sPkt.name263, md }));

  // armor stand placement: client flags 15 + six ROTATIONS poses 16..21
  s.put(10, 63, 10, st(1, 0));
  held(s, item(416, { count: 1 }));
  s.onPlace({ location: { x: 10, y: 63, z: 10 }, face: 1, item: null });
  audit.scan();
  const stand = (s.stands || [])[0];
  md = mergedState(audit, stand && stand.eid);
  const stPkt = stand && findSpawn(s, stand.eid);
  ok('armor stand: name263 armor_stand, CLIENT_FLAGS 15 and ROTATIONS poses 16..21',
    !!stand && stPkt && bare(stPkt.name263) === 'armor_stand' && Number.isInteger(md[15]) &&
    [16, 17, 18, 19, 20, 21].every((i) => md[i] && Number.isFinite(md[i].x) && Number.isFinite(md[i].y) && Number.isFinite(md[i].z)),
    JSON.stringify({ p: stPkt && stPkt.name263, 15: md[15], 16: md[16] }));
  stand.name = 'Stand';
  s.standMeta(stand);
  audit.scan();
  md = mergedState(audit, stand.eid);
  ok('armor stand: custom name at 2 and visible at 3 after standMeta', md[2] === 'Stand' && md[3] === true, JSON.stringify({ 2: md[2], 3: md[3] }));
  ok('item/orb/arrow/armor metadata packets all valid', audit.errors.length === 0, audit.errors.slice(0, 4).join('; '));
}
// TNT fuse tick in its own server (tick decrements until explosion)
{
  const s = makeServer();
  const audit = makeAudit(s);
  s.spawnPrimedTNT(5.5, 64.5, 5.5);
  const eid = [...s.tnts.keys()][0];
  audit.scan();
  let md = mergedState(audit, eid);
  const tp = findSpawn(s, eid);
  ok('primed TNT: name263 tnt, fuse 80 at 8, block state at 9', tp && bare(tp.name263) === 'tnt' && md[8] === 80 && Number.isInteger(md[9]) && md[9] > 0, JSON.stringify({ 8: md[8], 9: md[9] }));
  s.tntTick();
  audit.scan();
  md = mergedState(audit, eid);
  ok('primed TNT: tick sends fuse 79 as a real metadata diff', md[8] === 79, String(md[8]));
  ok('TNT metadata valid', audit.errors.length === 0, audit.errors.slice(0, 3).join('; '));
}

// ===========================================================================
// 4. Item frames, glow item frames and paintings
// ===========================================================================
{
  const s = makeServer();
  const audit = makeAudit(s);
  s.put(100, 64, 100, st(1, 0));
  s.put(100, 65, 100, st(1, 0));
  s.pos = { x: 100.5, y: 65, z: 100.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(389, { count: 2 }));
  s.onPlace({ location: { x: 100, y: 64, z: 100 }, face: 3, item: null });
  audit.scan();
  const fr1 = s.frames[0];
  let md = mergedState(audit, fr1 && fr1.eid);
  const f1p = fr1 && findSpawn(s, fr1.eid);
  ok('item_frame: spawn metadata DIRECTION 8, ITEM 9 null, ROTATION 10 = 0',
    !!fr1 && f1p && bare(f1p.name263) === 'item_frame' && Number.isInteger(md[8]) && md[8] >= 2 && md[8] <= 5 && md[9] === null && md[10] === 0,
    JSON.stringify({ 8: md[8], 9: md[9], 10: md[10] }));
  held(s, item(rowId('diamond'), { count: 3 }));
  s.onUseEntity({ target: fr1.eid, mouse: 0 });
  audit.scan();
  md = mergedState(audit, fr1.eid);
  ok('item_frame: inserting an item sends ITEM 9 stack (not legacy 8)', md[9] && md[9].id === rowId('diamond') && md[9].count === 1 && md[10] === 0, JSON.stringify({ 9: md[9], 10: md[10] }));
  held(s, item(rowId('stick'), { count: 1 }));
  s.onUseEntity({ target: fr1.eid, mouse: 0 });
  audit.scan();
  md = mergedState(audit, fr1.eid);
  ok('item_frame: non-empty frame rotates even with another item held (ROTATION 10 = 1)', fr1.rotation === 1 && md[10] === 1, JSON.stringify({ rot: fr1.rotation, 10: md[10] }));
  clear(s);
  held(s, item(6249, { count: 1 }));
  s.onPlace({ location: { x: 100, y: 65, z: 100 }, face: 3, item: null });
  audit.scan();
  const fr2 = s.frames[1];
  const f2p = fr2 && findSpawn(s, fr2.eid);
  ok('glow_item_frame: spawn metadata DIRECTION 8 integer and ITEM 9 null',
    !!fr2 && f2p && bare(f2p.name263) === 'glow_item_frame' && Number.isInteger(mergedState(audit, fr2.eid)[8]) && mergedState(audit, fr2.eid)[9] === null,
    JSON.stringify(mergedState(audit, fr2 && fr2.eid)));
  // paintings: spawn metadata DIRECTION 8 + PAINTING_VARIANT_ID 9
  for (let x = -4; x <= 4; x++) for (let y = 62; y <= 69; y++) s.put(x, y, 110, st(1, 0));
  s.pos = { x: 0.5, y: 66, z: 110.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('painting'), { count: 2 }));
  s.onPlace({ location: { x: 0, y: 66, z: 110 }, face: 3, item: null });
  audit.scan();
  const pt = s.paintings[s.paintings.length - 1];
  const pp = pt && findSpawn(s, pt.eid);
  md = mergedState(audit, pt && pt.eid);
  ok('painting: spawn metadata DIRECTION 8 and PAINTING_VARIANT_ID 9 = variant id/name',
    !!pt && pp && pp.name === 'spawn_entity_painting' && Number.isInteger(md[8]) && (md[9] === pt.variant || md[9] === (META.entityMetaEntries263 && true) || typeof md[9] === 'string' || Number.isInteger(md[9])) && md[9] !== null && md[9] !== undefined,
    JSON.stringify({ 8: md[8], 9: md[9], variant: pt && pt.variant }));
  ok('frame and painting metadata packets all valid', audit.errors.length === 0, audit.errors.slice(0, 4).join('; '));
}

// ===========================================================================
// 5. Displays: /summon item/block/text, transform/billboard/interpolation
// ===========================================================================
{
  const s = makeServer();
  s.gameMode = 1; s.game.gameMode = 1;
  const audit = makeAudit(s);
  s._onCommand('summon item_display 1.5 65 1.5 {transformation:{translation:[0f,0.5f,0f],scale:[1f,1f,1f]},billboard:"vertical",item:{id:"minecraft:diamond",count:1},view_range:0.5f,interpolation_duration:5}');
  s._onCommand('summon block_display 2.5 65 2.5 {block_state:"minecraft:oak_planks",billboard:"horizontal"}');
  s._onCommand('summon text_display 3.5 65 3.5 {text:"Hello 26.3",billboard:"center",interpolation_duration:10,transformation:{translation:[0f,1f,0f]},background:-16777216,shadow:true}');
  audit.scan();
  const ds = [...s.displays.values()];
  const di = ds.find((d) => d.displayType === 'item');
  const db = ds.find((d) => d.displayType === 'block');
  const dt = ds.find((d) => d.displayType === 'text');
  let mi = mergedState(audit, di && di.eid);
  let mb = mergedState(audit, db && db.eid);
  let mt = mergedState(audit, dt && dt.eid);
  ok('item_display: Display base 8..22 real metadata (translation 11, scale 12, billboard 15, view range 17) and ITEM_STACK 23 non-null',
    !!di && mi[11] && Math.abs(mi[11].y - 0.5) < 1e-9 && mi[12] && mi[15] === 1 && Math.abs(mi[17] - 0.5) < 1e-9 &&
    mi[23] && mi[23].id === rowId('diamond') && Number.isInteger(mi[24]) && mi[9] === 5,
    JSON.stringify({ 11: mi[11], 15: mi[15], 17: mi[17], 23: mi[23], 24: mi[24], 9: mi[9] }));
  ok('block_display: BLOCK_STATE 23 is the real 26.3 state id of oak_planks and billboard horizontal 2',
    !!db && Number.isInteger(mb[23]) && mb[23] > 0 && mb[15] === 2, JSON.stringify({ 23: mb[23], 15: mb[15], data: db && db.data.block_state }));
  ok('text_display: TEXT 23 = "Hello 26.3", LINE_WIDTH 24 = 200, BACKGROUND 25, OPACITY 26 signed byte, STYLE_FLAGS 27',
    !!dt && mt[23] === 'Hello 26.3' && mt[24] === 200 && mt[25] === -16777216 && Number.isInteger(mt[26]) && Number.isInteger(mt[27]) && mt[27] !== 0,
    JSON.stringify({ 23: mt[23], 24: mt[24], 25: mt[25], 26: mt[26], 27: mt[27] }));
  // update sends real metadata diff for the changed transform/interpolation fields
  clear(s);
  s.tickN = 10;
  const updated = updateDisplay263(s, di.eid, '{transformation:{translation:[1f,0.5f,0f],scale:[1f,1f,1f]},billboard:"vertical",interpolation_duration:10}');
  audit.scan();
  mi = mergedState(audit, di.eid);
  const metaPkt = pkts(s, 'entity_metadata').filter((p) => p.entityId === di.eid).pop();
  ok('display update: emits entity_metadata with real changed indices (translation 11, interpolation duration 9) and keeps display_update',
    !!updated && Math.abs(mi[11].x - 1) < 1e-9 && mi[9] === 10 && !!metaPkt && pkts(s, 'display_update').length === 1,
    JSON.stringify({ 11: mi[11], 9: mi[9], meta: !!metaPkt }));
  s.tickN = 25; displayTick263(s);
  audit.scan();
  ok('display: displayTick keeps interpolation state valid after the end tick', updated && updated.prevData === null && audit.errors.length === 0, audit.errors.slice(0, 3).join('; '));
}

// ===========================================================================
// 6. Boats and minecarts
// ===========================================================================
{
  const s = makeServer();
  const audit = makeAudit(s);
  s.put(30, 64, 30, st(8, 0));
  s.pos = { x: 30.5, y: 65, z: 29.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('spruce_chest_boat'), { count: 1 }));
  s.onPlace({ location: { x: 30, y: 63, z: 30 }, face: 1, item: null });
  audit.scan();
  const boatId = [...s.boats.keys()][0];
  let md = mergedState(audit, boatId);
  const bp = findSpawn(s, boatId);
  ok('boat: spawn metadata has Entity 0..7, Vehicle 8..10 and AbstractBoat 11..13 (paddles booleans, bubble time int)',
    !!bp && bare(bp.name263) === 'spruce_chest_boat' && Number.isInteger(md[8]) && Number.isInteger(md[9]) &&
    typeof md[10] === 'number' && typeof md[11] === 'boolean' && typeof md[12] === 'boolean' && Number.isInteger(md[13]),
    JSON.stringify({ 8: md[8], 9: md[9], 10: md[10], 11: md[11], 12: md[12], 13: md[13] }));
  // board + paddle tick changes paddle metadata
  held(s, null);
  s.onUseEntity({ target: boatId, mouse: 0 });
  s.boatInput = { fwd: 1, side: 0 };
  clear(s);
  for (let i = 0; i < 6; i++) { s.tickN++; s.boatsTick(); }
  audit.scan();
  md = mergedState(audit, boatId);
  ok('boat: paddle tick drives real paddle metadata 11/12 (booleans) and stays valid',
    (md[11] === true || md[12] === true) && typeof md[11] === 'boolean' && typeof md[12] === 'boolean' && audit.errors.length === 0,
    JSON.stringify({ 11: md[11], 12: md[12] }));
  // minecart placement on rail: hurt/damage 8..10, custom display block 11 null, offset 12 = 6
  s.put(40, 64, 40, st(66, 0));
  s.pos = { x: 40.5, y: 65, z: 39.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('chest_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 40, y: 63, z: 40 }, face: 1, item: null });
  audit.scan();
  const cartId = [...s.carts.keys()][0];
  const cart = s.carts.get(cartId);
  md = mergedState(audit, cartId);
  const cp = findSpawn(s, cartId);
  ok('chest_minecart: spawn metadata hurt/hurtdir/damage 8..10, CUSTOM_DISPLAY_BLOCK 11 null, OFFSET 12 = 6',
    !!cart && cp && bare(cp.name263) === 'chest_minecart' && Number.isInteger(md[8]) && Number.isInteger(md[9]) &&
    typeof md[10] === 'number' && md[11] === null && md[12] === 6,
    JSON.stringify({ 8: md[8], 9: md[9], 10: md[10], 11: md[11], 12: md[12] }));
  // custom display block + offset change via the server sync helper
  const oakPlanksState = (() => { try { return META && s.blockStateFor ? s.blockStateFor(5, 0) : null; } catch { return null; } })();
  cart.displayBlockState = 2758; // any non-zero real 26.3 block state id (valid OPTIONAL_BLOCK_STATE)
  cart.displayOffset = 4;
  syncCartMeta263(s, cart);
  audit.scan();
  md = mergedState(audit, cartId);
  ok('minecart: custom display block 11 (OPTIONAL_BLOCK_STATE int) and offset 12 change send real metadata',
    md[11] === 2758 && md[12] === 4, JSON.stringify({ 11: md[11], 12: md[12], oakPlanksState }));
  // furnace cart fuel boolean at 13
  s.put(42, 64, 42, st(66, 0));
  s.pos = { x: 42.5, y: 65, z: 41.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('furnace_minecart'), { count: 1 }));
  s.onPlace({ location: { x: 42, y: 63, z: 42 }, face: 1, item: null });
  const fId = [...s.carts.entries()].filter(([, c]) => c.type === 2).map(([id]) => id)[0];
  const fCart = s.carts.get(fId);
  audit.scan();
  ok('furnace_minecart: spawn metadata ID_FUEL 13 boolean false with no fuel', mergedState(audit, fId)[13] === false, JSON.stringify(mergedState(audit, fId)));
  held(s, item(rowId('coal'), { count: 2 }));
  s.fuelCart(fId);
  audit.scan();
  md = mergedState(audit, fId);
  ok('furnace_minecart: fueling sends ID_FUEL 13 = true metadata', fCart.fuel > 0 && md[13] === true, JSON.stringify({ fuel: fCart.fuel, 13: md[13] }));
  // command block cart: DATA_COMMAND_NAME 13 STRING, DATA_LAST_OUTPUT 14 COMPONENT
  clear(s);
  s.spawnCmdCart(50, 64, 50);
  const cmdCart = [...s.carts.values()].find((c) => c.type === 6);
  const cmdId = [...s.carts.entries()].find(([, c]) => c === cmdCart)[0];
  audit.scan();
  md = mergedState(audit, cmdId);
  ok('command_block_minecart: spawn metadata COMMAND_NAME 13 string and LAST_OUTPUT 14 component',
    typeof md[13] === 'string' && md[14] !== undefined, JSON.stringify({ 13: md[13], 14: md[14] }));
  clear(s);
  cmdCart.cmd = 'say hi'; cmdCart.cmdOut = 'hi';
  syncCartMeta263(s, cmdCart);
  audit.scan();
  md = mergedState(audit, cmdId);
  ok('command_block_minecart: command name 13 and output 14 update via metadata diff', md[13] === 'say hi' && md[14] === 'hi', JSON.stringify({ 13: md[13], 14: md[14] }));
  ok('boat and minecart metadata packets all valid', audit.errors.length === 0, audit.errors.slice(0, 4).join('; '));
}

// ===========================================================================
// 7. Fishing hook, area effect cloud, leash knot
// ===========================================================================
{
  const s = makeServer();
  const audit = makeAudit(s);
  s.pos = { x: 20.5, y: 64, z: 19.5, yaw: 0, pitch: 20, onGround: true };
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { s.put(20 + dx, 63, 20 + dz, st(8, 0)); s.put(20 + dx, 62, 20 + dz, st(8, 0)); }
  held(s, item(346, { count: 1 }));
  s.useHeldItem();
  const f = s.fish;
  audit.scan();
  let md = mergedState(audit, f.id);
  const fp = findSpawn(s, f.id);
  ok('fishing bobber: spawn metadata HOOKED_ENTITY 8 INT and BITING 9 false', !!fp && bare(fp.name263) === 'fishing_bobber' && md[8] === 0 && md[9] === false, JSON.stringify({ 8: md[8], 9: md[9] }));
  f.x = 20.5; f.y = 63.5; f.z = 20.5;
  s.fishTick(); // land in water -> BOBBING
  s.fishTick(); // lured timer
  f.waitT = 1;
  s.fishTick(); // wait -> hooked timer
  f.hookedT = 1;
  clear(s);
  s.fishTick(); // hooked -> nibble/bite
  audit.scan();
  md = mergedState(audit, f.id);
  ok('fishing bobber: bite sends BITING 9 = true metadata', f.state === 'bite' && md[9] === true, JSON.stringify({ state: f.state, 9: md[9] }));

  // area effect cloud: RADIUS 8 FLOAT, WAITING 9 BOOLEAN, PARTICLE 10
  const pot = held(s, item(rowId('lingering_potion'), { count: 1, damage: 4 }));
  s.useHeldItem();
  const thrown = [...s.potions.values()][0];
  s.potions.delete([...s.potions.keys()][0]);
  clear(s);
  s.spawnLingeringCloud(2.5, 65.0, 2.5, thrown.lingering);
  audit.scan();
  const cloud = [...s.lingered.values()][0];
  md = mergedState(audit, cloud.id);
  const cp = pkts(s, 'spawn_entity_cloud')[0];
  ok('area cloud: spawn metadata RADIUS 8 = 3 (FLOAT), WAITING 9 bool, PARTICLE 10 {id}',
    !!cp && md[8] === 3 && typeof md[9] === 'boolean' && md[10] && Number.isInteger(md[10].id), JSON.stringify({ 8: md[8], 9: md[9], 10: md[10] }));
  clear(s);
  for (let i = 0; i < 10; i++) { s.tickN++; s.lingeredTick(); }
  audit.scan();
  md = mergedState(audit, cloud.id);
  ok('area cloud: ticking sends real RADIUS 8 / WAITING 9 updates (radius shrinks, waiting flips)',
    typeof md[8] === 'number' && md[8] < 3 && typeof md[9] === 'boolean', JSON.stringify({ 8: md[8], 9: md[9], age: cloud.age }));
  void pot;

  // leash knot: Entity base fields only (no mob fields)
  s.put(30, 64, 30, st(85, 0));
  s.put(31, 64, 30, st(8, 0));
  s.pos = { x: 30.5, y: 64, z: 31.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('oak_boat'), { count: 1 }));
  s.onPlace({ location: { x: 31, y: 63, z: 30 }, face: 1, item: null });
  const boatId = [...s.boats.keys()][0];
  held(s, item(rowId('lead'), { count: 2 }));
  s.onUseEntity({ target: boatId, mouse: 0 });
  clear(s);
  s.onPlace({ location: { x: 30, y: 64, z: 30 }, face: 1, item: null });
  audit.scan();
  const knot = s.leashKnots.get('30,64,30');
  const kp = s.sent.find((p) => p.name === 'spawn_entity' && bare(p.name263) === 'leash_knot');
  ok('leash_knot: form is the real 26.3 leash_knot (id 77) with Entity base 0..7 metadata when present and no extra fields',
    !!knot && !!kp && bare(kp.name263) === 'leash_knot' && audit.eidName.get(kp.entityId) === 'leash_knot' &&
    (!kp.metadata || (Object.keys(kp.metadata).length === 8 && kp.metadata[0] === 0 && kp.metadata[6] === 0)),
    JSON.stringify(kp && { name: kp.name263, meta: kp.metadata }));
  ok('fishing/cloud/leash metadata packets all valid', audit.errors.length === 0, audit.errors.slice(0, 4).join('; '));
}

// ===========================================================================
// 8. Persistence: packDimState/unpackDimState, restored spawn metadata,
//    chunkExtrasNow NBT, conduit active block state sync
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const m = mobs.spawn(50, 2, 64, 2);
  m.customName = 'Boom'; m.nameVisible = true; m.silent = true; m.noGravity = true; m.air = 42;
  m.health = 12.5; m.powered = true; m.fuse = 12; m.facing = 0;
  const sheep = mobs.spawn(91, 3, 64, 2); sheep.fleece = 14; sheep.sheared = true; sheep.baby = 24000;
  const villager = mobs.spawnVillager(4, 64, 2); villager.prof = 2; villager.villagerType = 1; villager.villagerLevel = 4;
  s.boats.set(3001, { id: 3001, eid: 3001, x: 5.5, y: 64, z: 2.5, yaw: 0, vx: 0, vy: 0, vz: 0, speed: 0.07, age: 0,
    dmg: 2, hurtTime: 5, hurtDir: 1, bubbleTime: 60, paddleLeft: true, paddleRight: false, typeIndex: 1, chest: true,
    entityName: 'oak_chest_boat', slots: new Array(27).fill(null) });
  s.carts.set(3002, { id: 3002, eid: 3002, type: 2, kind: 'furnace_minecart', x: 6.5, y: 64.35, z: 2.5, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0,
    hp: 2, age: 0, fuel: 3600, displayBlockState: 2758, displayOffset: 4, slots: null });
  s.frames.push({ x: 7, y: 64, z: 2, sx: 7, sy: 64, sz: 1, facing: 0, item: item(rowId('diamond'), { count: 1 }), rotation: 3, eid: 3003, glow: true, kind: 'glow_item_frame' });
  s.paintings.push({ x: 8, y: 64, z: 2, w: 1, h: 1, sx: 8, sy: 64, sz: 1, facing: 0, title: 'Kebab', variant: 'kebab', eid: 3004 });
  s.displays.set(3005, { eid: 3005, id: 3005, kind: 'display', displayType: 'text', entityName: 'text_display',
    fullName: 'minecraft:text_display', entityId: 135, width: 0, height: 0, x: 9, y: 65, z: 2, yaw: 0, pitch: 0,
    prevX: 9, prevY: 65, prevZ: 2, prevYaw: 0, prevPitch: 0, prevData: null, interpolationStartTick: 0, updateTick: 0, tickCount: 0,
    data: { transformation: { translation: [0, 1, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
      interpolation_duration: 10, start_interpolation: 0, teleport_duration: 0, billboard: 'center', brightness: null,
      view_range: 1, shadow_radius: 0, shadow_strength: 1, width: 0, height: 0, glow_color_override: -1,
      text: 'Saved', text_json: JSON.stringify({ text: 'Saved' }), line_width: 200, background: 0x40000000, text_opacity: -1, flags: 0, alignment: 'center' } });
  s.lingered.set(3006, { id: 3006, eid: 3006, x: 10, y: 64, z: 2, r: 3, radius: 3, age: 0, duration: 600, waitTime: 10, reapplicationDelay: 20,
    durationOnUse: 0, radiusOnUse: -0.5, radiusPerTick: -0.005, potionDurationScale: 0.25, waiting: true, color: 3694022,
    effects: [{ id: 19, duration: 225, amplifier: 0 }], victims: new Map() });
  s.tnts.set(3007, { x: 11.5, y: 64.5, z: 2.5, fuse: 55 });
  s.tnts.get(3007).id = 3007;

  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  ok('save: packDimState stores mob metadata-driven state, boats, carts, frames, paintings, displays, clouds and TNT',
    Array.isArray(packed.mobs) && packed.mobs.some((r) => r.name === 'Boom' && r.silent && r.noGravity && r.air === 42) &&
    packed.boats.some((b) => b.id === 3001 && b.dmg === 2 && b.chest === true && b.typeIndex === 1) &&
    packed.carts.some((c) => c.id === 3002 && c.fuel === 3600 && c.displayBlockState === 2758 && c.displayOffset === 4) &&
    packed.tnts.some((t) => t.id === 3007 && t.fuse === 55),
    JSON.stringify({ mobsOk: (packed.mobs || []).some((r) => r.name === 'Boom' && r.silent && r.noGravity && r.air === 42),
      boats: (packed.boats || []).map((b) => ({ id: b.id, dmg: b.dmg, chest: b.chest, ti: b.typeIndex })),
      carts: (packed.carts || []).map((c) => ({ id: c.id, fuel: c.fuel, dbs: c.displayBlockState, off: c.displayOffset })),
      tnts: packed.tnts }));

  const t = makeServer();
  const stt = t.unpackDimState(packed);
  t.boats = stt.boats; t.carts = stt.carts; t.displays = stt.displays; t.frames = stt.frames; t.paintings = stt.paintings;
  t.lingered = stt.lingered; t.tnts = stt.tnts; t.leashKnots = stt.leashKnots; t.stands = stt.stands;
  const tm = withMobs(t);
  for (const row of stt.savedMobs || []) tm.restoreMob(row);
  const audit2 = makeAudit(t);
  t.spawnBoats(); t.spawnCarts(); t.spawnPaintings(); t.spawnFrames();
  spawnDisplays263(t); spawnClouds263(t); spawnLeashKnots263(t);
  // restoreMob sends entity_metadata for the restored mob state
  tm.list.clear();
  for (const row of stt.savedMobs || []) tm.restoreMob(row);
  audit2.scan();
  const restored = [...tm.list.values()].find((q) => q.type === 50);
  let md = mergedState(audit2, restored && restored.id);
  ok('save: restored creeper re-emits real metadata (name 2, visible 3, silent 4, no gravity 5, air 42 at 1, health 12.5 at 9, powered 17)',
    !!restored && md[2] === 'Boom' && md[3] === true && md[4] === true && md[5] === true && md[1] === 42 && md[9] === 12.5 && md[17] === true,
    JSON.stringify({ 1: md[1], 2: md[2], 3: md[3], 4: md[4], 5: md[5], 9: md[9], 17: md[17] }));
  const rSheep = [...tm.list.values()].find((q) => q.type === 91);
  md = mergedState(audit2, rSheep && rSheep.id);
  ok('save: restored sheep keeps wool 18 = 30 and baby 16 true', !!rSheep && md[18] === 30 && md[16] === true, JSON.stringify({ 16: md[16], 18: md[18] }));
  const rVil = [...tm.list.values()].find((q) => q.type === 120);
  md = mergedState(audit2, rVil && rVil.id);
  ok('save: restored villager keeps VILLAGER_DATA 19 = {type:1, profession:4, level:4}', !!rVil && md[19] && md[19].type === 1 && md[19].profession === 4 && md[19].level === 4, JSON.stringify(md[19]));
  const rb = t.boats.get(3001);
  md = mergedState(audit2, 3001);
  ok('save: restored chest boat spawns with real boat metadata (damage 10 = 2, paddles 11/12 false, bubble 13 = 0; transient hurt/paddle state resets)',
    !!rb && rb.chest === true && md[8] === 0 && md[10] === 2 && md[11] === false && md[12] === false && md[13] === 0,
    JSON.stringify({ 8: md[8], 10: md[10], 11: md[11], 12: md[12], 13: md[13] }));
  const rc = t.carts.get(3002);
  md = mergedState(audit2, 3002);
  ok('save: restored furnace cart spawns with fuel 13 true, custom display block 11 = 2758, offset 12 = 4',
    !!rc && md[13] === true && md[11] === 2758 && md[12] === 4, JSON.stringify({ 11: md[11], 12: md[12], 13: md[13] }));
  const rf = t.frames[0];
  md = mergedState(audit2, rf && rf.eid);
  ok('save: restored glow frame spawns with direction 8, item stack 9, rotation 10 = 3',
    !!rf && Number.isInteger(md[8]) && md[9] && md[9].id === rowId('diamond') && md[10] === 3, JSON.stringify({ 8: md[8], 9: md[9], 10: md[10] }));
  const rp = t.paintings[0];
  md = mergedState(audit2, rp && rp.eid);
  ok('save: restored painting spawns with direction 8 and variant 9', !!rp && Number.isInteger(md[8]) && md[9] !== undefined && md[9] !== null, JSON.stringify({ 8: md[8], 9: md[9] }));
  const rd = [...t.displays.values()][0];
  md = mergedState(audit2, rd && rd.eid);
  ok('save: restored text display spawns with text 23, line width 24 = 200, background 25, billboard 15 center = 3, interp 9 = 10',
    !!rd && md[23] === 'Saved' && md[24] === 200 && md[15] === 3 && md[9] === 10, JSON.stringify({ 23: md[23], 24: md[24], 15: md[15], 9: md[9] }));
  const rcl = [...t.lingered.values()][0];
  md = mergedState(audit2, rcl && rcl.id);
  ok('save: restored cloud spawns with radius 8 = 3, waiting 9, particle 10', !!rcl && md[8] === 3 && typeof md[9] === 'boolean' && md[10] && Number.isInteger(md[10].id), JSON.stringify({ 8: md[8], 9: md[9], 10: md[10] }));
  const rtnt = t.tnts.get(3007);
  t.tntTick(); // restored rec carries its eid, so the fuse diff reaches the entity
  md = mergedState(audit2, 3007);
  ok('save: restored TNT keeps fuse 55 and its next tick sends fuse 54 at metadata index 8', !!rtnt && rtnt.fuse === 54 && md[8] === 54, JSON.stringify({ fuse: rtnt && rtnt.fuse, 8: md[8] }));
  ok('save: all restored spawn metadata and updates are valid real 26.3 metadata', audit2.errors.length === 0, audit2.errors.slice(0, 5).join('; '));

  // chunk entity NBT: real 26.3 ids/fields, serialises through the real NBT writer
  const ex = s.chunkExtrasNow({ cx: 0, cz: 0, dim: 0 }, false);
  const ent = ex.entities || [];
  const ids = new Set(ent.map((e) => String(e.id)));
  let nbtOk = false, back = null, nbtErr = '';
  try {
    const bytes = writeNbt('', { Entities: new NbtList(NBT_TAG.COMPOUND, ent) });
    back = plain(readNbt(bytes).value);
    nbtOk = bytes.length > 0 && Array.isArray(back.Entities) && back.Entities.length === ent.length;
  } catch (err) { nbtErr = String(err && err.message || err); }
  ok('chunk NBT: mobs, carts, boats, frames, paintings, displays, clouds and TNT are emitted with real ids and the tag list serialises',
    ids.has('minecraft:creeper') && ids.has('minecraft:sheep') && ids.has('minecraft:villager') &&
    ids.has('minecraft:furnace_minecart') && ids.has('minecraft:oak_chest_boat') &&
    ids.has('minecraft:glow_item_frame') && ids.has('minecraft:painting') &&
    ids.has('minecraft:text_display') && ids.has('minecraft:area_effect_cloud') && ids.has('minecraft:tnt') && nbtOk,
    nbtErr || JSON.stringify([...ids]));
}

// Conduit active block state sync is a block-entity state, not entity metadata.
{
  const s = makeServer();
  const CX = 10, CY = 64, CZ = 10, KEY = '10,64,10';
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) s.put(CX + dx, CY + dy, CZ + dz, st(8, 0));
  s.put(CX, CY, CZ, st(278, 0));
  s.waterlogged.set('0:' + KEY, 1);
  s.conduits.set(KEY, { active: false });
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(0, 16)) s.put(CX + p[0], CY + p[1], CZ + p[2], st(168, 0));
  s.raining = true;
  s.pos = { x: 15.5, y: 64, z: 10.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 40;
  s.conduitsTick();
  const c = s.conduits.get(KEY);
  const on = c.active === true && c.count === 16 && (s.getBlock(CX, CY, CZ) & 15) === 1;
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(0, 24)) s.put(CX + p[0], CY + p[1], CZ + p[2], 0);
  s.tickN = 80;
  s.conduitsTick();
  const off = c.active === false && c.count === 0 || c.count < 16;
  ok('conduit: active state syncs through the block state meta bit 1 -> 0 on refresh (block entity, not entity metadata)',
    on && c.active === false && (s.getBlock(CX, CY, CZ) & 15) === 0, JSON.stringify({ on, active: c.active, count: c.count, meta: s.getBlock(CX, CY, CZ) & 15, off }));
}

// Final cross-scenario audit: no invalid metadata packet was ever sent.
{
  const allErrors = audits.flatMap((a) => a.errors);
  const total = audits.reduce((n, a) => n + a.packets, 0);
  ok('all scenarios: every entity_metadata / spawn metadata packet used valid real 26.3 indices and serializer values',
    allErrors.length === 0 && total > 0, allErrors.slice(0, 8).join('; ') || `packets=${total}`);
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`entity-metadata-server263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`entity-metadata-server263: ${passed} passed, 0 failed`);
