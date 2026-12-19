// Item 4 spawn-packet audit: every spawn packet the real LocalServer emits
// must carry a real 26.3 entity name and a full real 26.3 metadata map with
// valid indices and serializer values (no legacy indices), with the real
// anchors for each entity family: mobs 0..15/16/17+, items at 8, frames
// 8/9/10, paintings 8/9, boats 8..13, minecarts 8..12 + subclass, cloud
// 8/9/10, bobber 8/9, displays 8..22 + subclass, armor stand 0..21.
// Run: node tests/test-entity-metadata-spawn263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import * as META from '../app/js/world/entityMetadata263.js';
import { LEGACY_MOB_ENTITY263 } from '../app/js/local/vanilla26/entities-live263.js';
import { placeBoat263 } from '../app/js/local/vanilla26/boats263.js';
import { summonCart263 } from '../app/js/local/vanilla26/minecarts263.js';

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
const held = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; return stack; };
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

function makeServer() {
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
  s.eyes = new Map(); s.snows = new Map(); s.rockets = new Map(); s.falls = new Map();
  s.tnts = new Map(); s.crystals = null; s.dragonKilled = false;
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = new Map(); s.hurtCd = 0; s.blockT = 0; s.fallStart = null;
  s.rules = { doTileDrops: true, doEntityDrops: true, doMobSpawning: false, keepInventory: true, randomTickSpeed: 0 };
  s.allowCheats = true; s.sneaking = false; s.raining = false; s.thundering = false;
  s.ridingBoat = -1; s.ridingCart = -1; s.ridingHorse = -1; s.ridingPig = -1;
  s.openWin = null; s._leashSent = null;
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false, creative: false },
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
  s.noHarm = () => false; s.isCreative = () => s.gameMode === 1;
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
function withMobs(s) { const mobs = new Mobs(s); s.mobs = mobs; return mobs; }

const allAudits = [];
function makeAudit(s) {
  const a = { s, eidName: new Map(), spawns: [], errors: [], packets: 0, label: '' };
  allAudits.push(a);
  const push = s.send.bind(s);
  a.consume = (p) => {
    if (!p || typeof p !== 'object') return;
    if (p.name === 'entity_metadata') {
      a.packets++;
      const ent = p.entityId === 1 ? 'player' : a.eidName.get(p.entityId);
      if (!ent) { a.errors.push(`entity_metadata for unknown eid ${p.entityId}`); return; }
      const entries = META.entityMetadataEntries263(ent);
      if (!p.metadata || typeof p.metadata !== 'object') { a.errors.push(`bad update metadata for ${ent} eid ${p.entityId}`); return; }
      for (const [k, v] of Object.entries(p.metadata)) {
        const i = Number(k);
        const e = entries[i];
        if (!/^\d+$/.test(k) || !e) { a.errors.push(`${ent} eid ${p.entityId}: update index ${k} not in 26.3 table`); continue; }
        if (!META.metadataValidate263(e.serializer, v)) a.errors.push(`${ent} eid ${p.entityId} index ${i} ${e.field} (${e.serializer}): invalid ${JSON.stringify(v)}`);
      }
      return;
    }
    let ent = null;
    if (p.name === 'spawn_entity_living') ent = bare(p.name263) || LEGACY_MOB_ENTITY263[p.type] || null;
    else if (p.name === 'spawn_entity') ent = bare(p.name263) || bare(p.entity263 && p.entity263.name) || null;
    else if (p.name === 'spawn_entity_painting') ent = bare(p.entity263 && p.entity263.name) || null;
    else if (p.name === 'spawn_entity_display') ent = bare(p.name263) || ({ item: 'item_display', block: 'block_display', text: 'text_display' }[p.displayType]) || null;
    else if (p.name === 'spawn_entity_cloud') ent = bare(p.name263) || null;
    else if (p.name === 'spawn_entity_experience_orb') ent = bare(p.name263) || null;
    else return;
    const rec = { packet: p, packetName: p.name, entity: ent, eid: p.entityId, missing: null };
    a.spawns.push(rec);
    if (p.entityId !== undefined && ent) a.eidName.set(p.entityId, ent);
    if (!(p.name263 || (p.entity263 && p.entity263.name))) {
      a.errors.push(`${p.name} eid ${p.entityId}: spawn packet has no name263 or entity263.name`);
    }
    if (!ent) { a.errors.push(`${p.name} eid ${p.entityId}: cannot resolve 26.3 entity name`); return; }
    const entries = META.entityMetadataEntries263(ent);
    if (!entries.length) { a.errors.push(`${ent}: no 26.3 metadata entries`); return; }
    if (!p.metadata || typeof p.metadata !== 'object') {
      a.errors.push(`${p.name} ${ent} eid ${p.entityId}: spawn packet has no metadata map`);
      return;
    }
    for (const [k, v] of Object.entries(p.metadata)) {
      if (!/^\d+$/.test(k)) { a.errors.push(`${ent}: non-numeric spawn metadata key ${k}`); continue; }
      const i = Number(k);
      const e = entries[i];
      if (!e) { a.errors.push(`${ent}: spawn index ${i} not in 26.3 table (len ${entries.length})`); continue; }
      if (!META.metadataValidate263(e.serializer, v)) a.errors.push(`${ent}: spawn index ${i} ${e.field} (${e.serializer}) invalid ${JSON.stringify(v)}`);
    }
    const missing = [];
    for (const e of entries) if (!(String(e.index) in p.metadata)) missing.push(e.index);
    rec.missing = missing;
    if (missing.length) a.errors.push(`${ent}: spawn metadata is not a full snapshot, missing [${missing.join(',')}]`);
    for (let i = 0; i < 8; i++) {
      if (!(String(i) in p.metadata)) a.errors.push(`${ent}: spawn metadata missing Entity base index ${i}`);
    }
  };
  s.send = (p) => { push(p); a.consume(p); };
  return a;
}

function findSpawn(a, entity) {
  for (let i = a.spawns.length - 1; i >= 0; i--) if (a.spawns[i].entity === entity) return a.spawns[i];
  return null;
}
function fieldIndex(entity, field) { return META.entityMetaIndex263(entity, field); }
function metaVal(rec, entity, field) {
  if (!rec) return undefined;
  const i = fieldIndex(entity, field);
  if (i < 0) return undefined;
  return rec.packet.metadata ? rec.packet.metadata[i] : undefined;
}
function keysPresent(rec, entity, indexes) {
  if (!rec || !rec.packet.metadata) return false;
  return indexes.every((i) => String(i) in rec.packet.metadata);
}
function checkType(a, entity, label) {
  const rec = findSpawn(a, entity);
  ok(`${label}: spawn packet for ${entity} exists with a resolvable 26.3 name`, !!rec && rec.entity === entity,
    `spawns=[${a.spawns.map((x) => x.entity).join(', ')}]`);
  if (!rec) return null;
  const p = rec.packet;
  const hasName = !!(p.name263 || (p.entity263 && p.entity263.name));
  const full = rec.missing && rec.missing.length === 0;
  ok(`${label}: ${entity} spawn carries 26.3 name and a full validated metadata map`, hasName && full,
    hasName ? `missing indices [${rec.missing}]` : `no name263/entity263.name (packet ${p.name})`);
  return rec;
}

// ===========================================================================
// 1. All 87 live mobs: spawn_entity_living with name263 + real metadata
// ===========================================================================
{
  const s = makeServer();
  const mobs = withMobs(s);
  const a = makeAudit(s);
  a.label = 'mobs';
  const names = Object.entries(LEGACY_MOB_ENTITY263);
  let n = 0;
  for (const [ts, name] of names) {
    const i = n++;
    const m = mobs.spawn(+ts, 2 + (i % 10), 64, 2 + Math.floor(i / 10) * 2);
    if (!m) { a.errors.push('mob spawn failed for ' + name); continue; }
    const rec = a.spawns.find((x) => x.eid === m.id);
    if (!rec) { a.errors.push(`no spawn_entity_living packet for ${name} eid ${m.id}`); continue; }
    if (rec.packetName !== 'spawn_entity_living' || bare(rec.packet.name263) !== name) {
      a.errors.push(`${name}: spawn packet name/name263 bad (${rec.packetName} ${rec.packet.name263})`);
    }
    const entries = META.entityMetadataEntries263(name);
    const md = rec.packet.metadata || {};
    for (let k = 0; k < 15; k++) if (!(String(k) in md)) a.errors.push(`${name}: mob spawn missing base index ${k}`);
    for (const k of [16, 17]) if (entries.length > k && !(String(k) in md)) a.errors.push(`${name}: mob spawn missing index ${k}`);
  }
  ok(`all ${names.length} live mobs spawn with name263 and full real 26.3 metadata`, names.length >= 87 && a.errors.length === 0,
    a.errors.slice(0, 6).join('; ') || `spawns=${a.spawns.length}`);
  const cr = checkType(a, 'creeper', 'mob sample');
  ok('creeper spawn: real indices 15 mob flags, 16 swell -1, 17 powered false, 18 ignited false',
    !!cr && metaVal(cr, 'creeper', 'mob_flags') === 0 && metaVal(cr, 'creeper', 'swell_dir') === -1 &&
    metaVal(cr, 'creeper', 'is_powered') === false && metaVal(cr, 'creeper', 'is_ignited') === false,
    JSON.stringify(cr && cr.packet.metadata && { 15: cr.packet.metadata[15], 16: cr.packet.metadata[16], 17: cr.packet.metadata[17], 18: cr.packet.metadata[18] }));
  const sh = checkType(a, 'sheep', 'mob sample');
  ok('sheep spawn: baby 16 boolean, age_locked 17 boolean, wool 18 BYTE',
    !!sh && typeof metaVal(sh, 'sheep', 'baby') === 'boolean' && typeof metaVal(sh, 'sheep', 'age_locked') === 'boolean' &&
    Number.isInteger(metaVal(sh, 'sheep', 'wool')) && keysPresent(sh, 'sheep', [16, 17, 18]));
  const sl = checkType(a, 'slime', 'mob sample');
  ok('slime spawn: size at real ID_SIZE index 18 INT', !!sl && Number.isInteger(metaVal(sl, 'slime', 'id_size')));
  const vi = checkType(a, 'villager', 'mob sample');
  ok('villager spawn: VILLAGER_DATA at real index 19', !!vi && metaVal(vi, 'villager', 'villager_data') &&
    typeof metaVal(vi, 'villager', 'villager_data').profession === 'number' && keysPresent(vi, 'villager', [16, 17, 19]));
  const wo = checkType(a, 'wolf', 'mob sample');
  ok('wolf spawn: flags 18, owner 19, collar 21, variant 23, sound variant 24',
    !!wo && keysPresent(wo, 'wolf', [18, 19, 20, 21, 22, 23, 24]) && metaVal(wo, 'wolf', 'collar_color') !== undefined);
  const em = checkType(a, 'enderman', 'mob sample');
  ok('enderman spawn: carry_state 16 OPTIONAL_BLOCK_STATE, creepy 17, stared_at 18',
    !!em && keysPresent(em, 'enderman', [16, 17, 18]) && (metaVal(em, 'enderman', 'carry_state') === null || Number.isInteger(metaVal(em, 'enderman', 'carry_state'))));
  const nm = a.spawns[0].packet;
  ok('mob spawn packets carry no legacy index > entries or non-integer keys',
    a.spawns.every((r) => Object.keys(r.packet.metadata || {}).every((k) => /^\d+$/.test(k))));
  void nm;
}

// ===========================================================================
// 2. Item, XP orb, arrows, throwables, firework, falling block, TNT, armor stand
// ===========================================================================
{
  const s = makeServer();
  const a = makeAudit(s);
  a.label = 'simple entities';
  const dropId = s.spawnDrop(4.5, 64, 4.5, item(rowId('diamond'), { count: 3 }));
  s.spawnOrb(5.5, 64, 5.5, 7);
  s.fireArrow({ x: 2.5, y: 64, z: 2.5, dx: 0, dy: 0, dz: 1, speed: 1.5, crit: true, fromPlayer: true, punch: 2, potion: 4 });
  s.fireArrow({ x: 2.5, y: 64, z: 2.5, dx: 1, dy: 0, dz: 0, speed: 1.5, spectral: true, fromPlayer: true });
  s.spawnThrowable('snow', 2.5, 65, 2.5, 0, 0, 1, [2.5, 64, 2.5]);
  s.spawnThrowable('egg', 2.5, 65, 2.5, 0, 0, 1, [2.5, 64, 2.5]);
  s.throwPearl();
  s.throwEye();
  s.throwSplash(5, null);
  held(s, item(rowId('lingering_potion'), { count: 1, damage: 4 }));
  s.useHeldItem();
  s.launchRocket(2.5, 66, 2.5, { id: 401, count: 1, damage: 0, nbt: null }, [0, 0.05, 0]);
  s.put(12, 70, 12, st(1, 0));
  s.startFall(12, 70, 12, st(1, 0));
  s.spawnPrimedTNT(5.5, 64.5, 5.5);
  s.put(10, 63, 10, st(1, 0));
  held(s, item(416, { count: 1 }));
  s.onPlace({ location: { x: 10, y: 63, z: 10 }, face: 1, item: null });

  const itemRec = checkType(a, 'item', 'simple');
  ok('item spawn: DATA_ITEM at real index 8 = diamond x3, Entity base 0..7 present',
    !!itemRec && metaVal(itemRec, 'item', 'item') && metaVal(itemRec, 'item', 'item').id === rowId('diamond') &&
    metaVal(itemRec, 'item', 'item').count === 3 && keysPresent(itemRec, 'item', [0, 1, 2, 3, 4, 5, 6, 7]),
    JSON.stringify(itemRec && itemRec.packet.metadata && itemRec.packet.metadata[8]));
  const orbRec = checkType(a, 'experience_orb', 'simple');
  ok('experience orb spawn: name263 experience_orb, DATA_VALUE 7 at real index 8', !!orbRec && metaVal(orbRec, 'experience_orb', 'value') === 7);
  const arRec = checkType(a, 'arrow', 'simple');
  ok('arrow spawn: ID_FLAGS crit at 8, PIERCE_LEVEL 2 at 9, IN_GROUND false at 10, effect colour at 11',
    !!arRec && metaVal(arRec, 'arrow', 'id_flags') === 1 && metaVal(arRec, 'arrow', 'pierce_level') === 2 &&
    metaVal(arRec, 'arrow', 'in_ground') === false && Number.isInteger(metaVal(arRec, 'arrow', 'id_effect_color')) &&
    keysPresent(arRec, 'arrow', [8, 9, 10, 11]),
    JSON.stringify(arRec && arRec.packet.metadata));
  const saRec = checkType(a, 'spectral_arrow', 'simple');
  ok('spectral arrow spawn: entries 0..10, no effect colour index, IN_GROUND false at 10',
    !!saRec && META.entityMetadataEntries263('spectral_arrow').length === 11 &&
    fieldIndex('spectral_arrow', 'id_effect_color') < 0 && metaVal(saRec, 'spectral_arrow', 'in_ground') === false);
  for (const [name, field] of [
    ['snowball', 'item_stack'], ['egg', 'item_stack'], ['ender_pearl', 'item_stack'], ['eye_of_ender', 'item_stack'],
    ['splash_potion', 'item_stack'], ['lingering_potion', 'item_stack'],
  ]) {
    const rec = checkType(a, name, 'throwable');
    const v = rec && metaVal(rec, name, field);
    ok(`${name} spawn: full 0..8 metadata, DATA_ITEM_STACK at real index 8 present with id/count`,
      !!rec && Number.isInteger(v && v.id) && Number.isInteger(v && v.count) && keysPresent(rec, name, [0, 7, 8]),
      JSON.stringify(v));
  }
  const fwRec = checkType(a, 'firework_rocket', 'simple');
  ok('firework_rocket spawn: full 0..10 metadata, DATA_ID_FIREWORKS_ITEM at 8 non-null, attached 9, shot_angle 10',
    !!fwRec && metaVal(fwRec, 'firework_rocket', 'id_fireworks_item') !== null &&
    metaVal(fwRec, 'firework_rocket', 'attached_to_target') === null && metaVal(fwRec, 'firework_rocket', 'shot_at_angle') === false &&
    keysPresent(fwRec, 'firework_rocket', [8, 9, 10]));
  const tntRec = checkType(a, 'tnt', 'simple');
  ok('tnt spawn: DATA_FUSE_ID at 8 and DATA_BLOCK_STATE_ID at 9 int > 0',
    !!tntRec && metaVal(tntRec, 'tnt', 'fuse_id') === 80 && Number.isInteger(metaVal(tntRec, 'tnt', 'block_state_id')) &&
    metaVal(tntRec, 'tnt', 'block_state_id') > 0, JSON.stringify(tntRec && tntRec.packet.metadata));
  const fbRec = checkType(a, 'falling_block', 'simple');
  ok('falling_block spawn: DATA_START_POS at real index 8 BLOCK_POS {12,70,12}',
    !!fbRec && JSON.stringify(metaVal(fbRec, 'falling_block', 'start_pos')) === JSON.stringify({ x: 12, y: 70, z: 12 }),
    JSON.stringify(metaVal(fbRec && 'falling_block', 'start_pos')));
  const asRec = checkType(a, 'armor_stand', 'simple');
  ok('armor_stand spawn: full 0..21, CLIENT_FLAGS at 15, six ROTATIONS poses 16..21',
    !!asRec && Number.isInteger(metaVal(asRec, 'armor_stand', 'client_flags')) && keysPresent(asRec, 'armor_stand', [15, 16, 17, 18, 19, 20, 21]) &&
    [16, 17, 18, 19, 20, 21].every((i) => {
      const v = asRec.packet.metadata[i];
      return v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
    }));
  ok('item/orb/arrow/throwable/firework/falling/TNT/armor stand spawn packets all valid', a.errors.length === 0, a.errors.slice(0, 6).join('; '));
  void dropId;
}

// ===========================================================================
// 3. Item frames, glow frames and paintings
// ===========================================================================
{
  const s = makeServer();
  const a = makeAudit(s);
  a.label = 'frames/paintings';
  s.put(100, 64, 100, st(1, 0));
  s.put(100, 65, 100, st(1, 0));
  s.pos = { x: 100.5, y: 65, z: 100.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('item_frame'), { count: 2 }));
  s.onPlace({ location: { x: 100, y: 64, z: 100 }, face: 3, item: null });
  held(s, item(rowId('glow_item_frame'), { count: 1 }));
  s.onPlace({ location: { x: 100, y: 65, z: 100 }, face: 3, item: null });
  for (let x = -4; x <= 4; x++) for (let y = 62; y <= 69; y++) s.put(x, y, 110, st(1, 0));
  s.pos = { x: 0.5, y: 66, z: 110.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('painting'), { count: 2 }));
  s.onPlace({ location: { x: 0, y: 66, z: 110 }, face: 3, item: null });

  const f1 = checkType(a, 'item_frame', 'hanging');
  ok('item_frame spawn: DIRECTION 8 int 2..5, ITEM 9 null, ROTATION 10 = 0, full 0..10',
    !!f1 && Number.isInteger(metaVal(f1, 'item_frame', 'direction')) && metaVal(f1, 'item_frame', 'direction') >= 2 &&
    metaVal(f1, 'item_frame', 'direction') <= 5 && metaVal(f1, 'item_frame', 'item') === null && metaVal(f1, 'item_frame', 'rotation') === 0 &&
    keysPresent(f1, 'item_frame', [8, 9, 10]), JSON.stringify(f1 && f1.packet.metadata));
  const f2 = checkType(a, 'glow_item_frame', 'hanging');
  ok('glow_item_frame spawn: DIRECTION 8 int, ITEM 9 null, ROTATION 10 = 0, full 0..10',
    !!f2 && Number.isInteger(metaVal(f2, 'glow_item_frame', 'direction')) && metaVal(f2, 'glow_item_frame', 'item') === null &&
    metaVal(f2, 'glow_item_frame', 'rotation') === 0 && keysPresent(f2, 'glow_item_frame', [8, 9, 10]));
  const pt = checkType(a, 'painting', 'hanging');
  ok('painting spawn: spawn_entity_painting + entity263.name painting, DIRECTION 8 int, PAINTING_VARIANT_ID 9 non-null, full 0..9',
    !!pt && pt.packetName === 'spawn_entity_painting' && Number.isInteger(metaVal(pt, 'painting', 'direction')) &&
    metaVal(pt, 'painting', 'painting_variant_id') !== null && metaVal(pt, 'painting', 'painting_variant_id') !== undefined &&
    keysPresent(pt, 'painting', [8, 9]),
    JSON.stringify(pt && { meta: pt.packet.metadata, entity263: pt.packet.entity263 }));
  ok('frame and painting spawn packets all valid', a.errors.length === 0, a.errors.slice(0, 6).join('; '));
}

// ===========================================================================
// 4. Displays: item_display, block_display, text_display
// ===========================================================================
{
  const s = makeServer();
  s.gameMode = 1; s.game.gameMode = 1;
  const a = makeAudit(s);
  a.label = 'displays';
  s._onCommand('summon item_display 1.5 65 1.5 {transformation:{translation:[0f,0.5f,0f],scale:[1f,1f,1f]},billboard:"vertical",item:{id:"minecraft:diamond",count:1},view_range:0.5f,interpolation_duration:5}');
  s._onCommand('summon block_display 2.5 65 2.5 {block_state:"minecraft:oak_planks",billboard:"horizontal"}');
  s._onCommand('summon text_display 3.5 65 3.5 {text:"Hello 26.3",billboard:"center",interpolation_duration:10,transformation:{translation:[0f,1f,0f]},background:-16777216,shadow:true}');

  for (const [name, count, subclass] of [['item_display', 25, 23], ['block_display', 24, 23], ['text_display', 28, 23]]) {
    const rec = checkType(a, name, 'display');
    const m = rec && rec.packet.metadata;
    let baseOk = true;
    for (let i = 8; i <= 22; i++) if (!(String(i) in m)) baseOk = false;
    ok(`${name} spawn: spawn_entity_display, full 0..${count - 1} metadata, Display base 8..22 present, subclass from 23`,
      !!rec && rec.packetName === 'spawn_entity_display' && baseOk && keysPresent(rec, name, Array.from({ length: count }, (_, i) => i)),
      JSON.stringify(rec && { p: rec.packetName, keys: Object.keys(rec.packet.metadata || {}).length, missing: rec.missing }));
    if (!rec) continue;
    const t = metaVal(rec, name, 'translation');
    const sc = metaVal(rec, name, 'scale');
    const lq = metaVal(rec, name, 'left_rotation');
    const rq = metaVal(rec, name, 'right_rotation');
    ok(`${name} spawn: TRANSFORM fields (translation/scale 3-vectors, quaternions 4 floats, billboard int, view/shadow/width/height/glow real values)`,
      t && Number.isFinite(t.x) && sc && Number.isFinite(sc.x) && lq && Number.isFinite(lq.w) && rq && Number.isFinite(rq.w) &&
      Number.isInteger(metaVal(rec, name, 'billboard')) && Number.isFinite(metaVal(rec, name, 'view_range')) &&
      typeof metaVal(rec, name, 'width') === 'number' && typeof metaVal(rec, name, 'height') === 'number' &&
      Number.isInteger(metaVal(rec, name, 'glow_color_override')),
      JSON.stringify({ t, sc, billboard: metaVal(rec, name, 'billboard'), view: metaVal(rec, name, 'view_range') }));
    if (name === 'item_display') {
      const st8 = metaVal(rec, name, 'item_stack');
      ok('item_display spawn: ITEM_STACK 23 non-null diamond, CONTEXT 24 int',
        !!st8 && st8.id === rowId('diamond') && Number.isInteger(metaVal(rec, name, 'item_display_context')) || Number.isInteger(metaVal(rec, name, 'context')),
        JSON.stringify({ 23: st8, 24: rec.packet.metadata[24] }));
    } else if (name === 'block_display') {
      const bs = metaVal(rec, name, 'block_state');
      ok('block_display spawn: BLOCK_STATE 23 real 26.3 state id > 0 for oak_planks', Number.isInteger(bs) && bs > 0, String(bs));
    } else {
      ok('text_display spawn: TEXT 23 "Hello 26.3", LINE_WIDTH 24 200, BACKGROUND 25, OPACITY 26 signed byte, STYLE_FLAGS 27',
        metaVal(rec, name, 'text') === 'Hello 26.3' && metaVal(rec, name, 'line_width') === 200 &&
        metaVal(rec, name, 'background') === -16777216 && Number.isInteger(metaVal(rec, name, 'text_opacity')) &&
        metaVal(rec, name, 'style_flags') !== 0 && keysPresent(rec, name, [23, 24, 25, 26, 27]),
        JSON.stringify({ 23: rec.packet.metadata[23], 24: rec.packet.metadata[24], 25: rec.packet.metadata[25], 26: rec.packet.metadata[26], 27: rec.packet.metadata[27] }));
    }
  }
  ok('display spawn packets all valid', a.errors.length === 0, a.errors.slice(0, 6).join('; '));
}

// ===========================================================================
// 5. Boats (4 forms) and all 7 minecarts
// ===========================================================================
{
  const s = makeServer();
  const a = makeAudit(s);
  a.label = 'boats/minecarts';
  const boats = [['oak_boat', 'oak_boat'], ['spruce_chest_boat', 'spruce_chest_boat'], ['bamboo_raft', 'bamboo_raft'], ['bamboo_chest_raft', 'bamboo_chest_raft']];
  let bx = 30;
  for (const [itemName, entityName] of boats) {
    s.put(bx, 64, 30, st(8, 0));
    const placed = placeBoat263(s, bx, 64, 30, item(rowId(itemName), { count: 1 }));
    if (!placed) a.errors.push('placeBoat263 failed for ' + itemName);
    const rec = checkType(a, entityName, 'boat');
    ok(`${entityName} spawn: full 0..13 metadata, hurt 8 / hurtDir 9 int, damage 10 float, paddles 11/12 bool, bubble 13 int`,
      !!rec && rec.packetName === 'spawn_entity' && Number.isInteger(metaVal(rec, entityName, 'id_hurt')) &&
      Number.isInteger(metaVal(rec, entityName, 'id_hurtdir')) && typeof metaVal(rec, entityName, 'id_damage') === 'number' &&
      typeof metaVal(rec, entityName, 'id_paddle_left') === 'boolean' && typeof metaVal(rec, entityName, 'id_paddle_right') === 'boolean' &&
      Number.isInteger(metaVal(rec, entityName, 'id_bubble_time')) && keysPresent(rec, entityName, [8, 9, 10, 11, 12, 13]),
      JSON.stringify(rec && rec.packet.metadata));
    bx += 2;
  }
  const carts = [
    ['minecart', 'minecart', 13], ['chest_minecart', 'chest_minecart', 13], ['furnace_minecart', 'furnace_minecart', 14],
    ['tnt_minecart', 'tnt_minecart', 13], ['spawner_minecart', 'spawner_minecart', 13], ['hopper_minecart', 'hopper_minecart', 13],
    ['command_block_minecart', 'command_block_minecart', 15],
  ];
  let cx = 50;
  for (const [summonName, entityName, len] of carts) {
    const c = summonCart263(s, summonName, cx, 64, 50);
    if (!c) { a.errors.push('summonCart263 failed for ' + summonName); continue; }
    const rec = checkType(a, entityName, 'minecart');
    const entries = META.entityMetadataEntries263(entityName);
    ok(`${entityName} spawn: entries ${len} (0..${len - 1}), full metadata, hurt 8..10 and custom display block 11 null / offset 12 = 6`,
      !!rec && rec.packetName === 'spawn_entity' && entries.length === len && keysPresent(rec, entityName, Array.from({ length: len }, (_, i) => i)) &&
      Number.isInteger(metaVal(rec, entityName, 'id_hurt')) && typeof metaVal(rec, entityName, 'id_damage') === 'number' &&
      metaVal(rec, entityName, 'id_custom_display_block') === null && metaVal(rec, entityName, 'id_display_offset') === 6,
      JSON.stringify(rec && { keys: Object.keys(rec.packet.metadata || {}).length, m: rec.packet.metadata }));
    if (entityName === 'furnace_minecart' && rec) {
      ok('furnace_minecart spawn: ID_FUEL 13 boolean false with no fuel', metaVal(rec, entityName, 'id_fuel') === false);
    }
    if (entityName === 'command_block_minecart' && rec) {
      ok('command_block_minecart spawn: COMMAND_NAME 13 string and LAST_OUTPUT 14 component',
        typeof metaVal(rec, entityName, 'id_command_name') === 'string' && metaVal(rec, entityName, 'id_last_output') !== undefined &&
        keysPresent(rec, entityName, [13, 14]),
        JSON.stringify({ 13: rec.packet.metadata[13], 14: rec.packet.metadata[14] }));
    }
    cx += 2;
  }
  ok('boat and minecart spawn packets all valid', a.errors.length === 0, a.errors.slice(0, 6).join('; '));
}

// ===========================================================================
// 6. Fishing bobber, area effect cloud, leash knot
// ===========================================================================
{
  const s = makeServer();
  const a = makeAudit(s);
  a.label = 'fishing/cloud/leash';
  // fishing bobber: cast a rod into water
  s.pos = { x: 20.5, y: 64, z: 19.5, yaw: 0, pitch: 20, onGround: true };
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) { s.put(20 + dx, 63, 20 + dz, st(8, 0)); s.put(20 + dx, 62, 20 + dz, st(8, 0)); }
  held(s, item(346, { count: 1 }));
  s.useHeldItem();
  const bob = checkType(a, 'fishing_bobber', 'fishing');
  ok('fishing_bobber spawn: full 0..9 metadata, HOOKED_ENTITY 8 int 0, BITING 9 false',
    !!bob && bob.packetName === 'spawn_entity' && metaVal(bob, 'fishing_bobber', 'hooked_entity') === 0 &&
    metaVal(bob, 'fishing_bobber', 'biting') === false && keysPresent(bob, 'fishing_bobber', [8, 9]),
    JSON.stringify(bob && bob.packet.metadata));
  // lingering potion -> area effect cloud spawn
  held(s, item(rowId('lingering_potion'), { count: 1, damage: 4 }));
  s.useHeldItem();
  const thrown = [...s.potions.values()][0];
  if (thrown) s.potions.delete([...s.potions.keys()][0]);
  if (thrown) s.spawnLingeringCloud(2.5, 65.0, 2.5, thrown.lingering);
  const cloud = checkType(a, 'area_effect_cloud', 'cloud');
  ok('area_effect_cloud spawn: full 0..10 metadata, RADIUS 8 = 3 FLOAT, WAITING 9 boolean, PARTICLE 10 {id}',
    !!cloud && cloud.packetName === 'spawn_entity_cloud' && metaVal(cloud, 'area_effect_cloud', 'radius') === 3 &&
    typeof metaVal(cloud, 'area_effect_cloud', 'waiting') === 'boolean' && metaVal(cloud, 'area_effect_cloud', 'particle') &&
    Number.isInteger(metaVal(cloud, 'area_effect_cloud', 'particle').id) && keysPresent(cloud, 'area_effect_cloud', [8, 9, 10]),
    JSON.stringify(cloud && { m: cloud.packet.metadata, packet: cloud.packetName }));
  // leash knot: leash a boat to a fence with a lead
  s.put(30, 64, 30, st(85, 0));
  s.put(31, 64, 30, st(8, 0));
  s.pos = { x: 30.5, y: 64, z: 31.5, yaw: 0, pitch: 0, onGround: true };
  held(s, item(rowId('oak_boat'), { count: 1 }));
  s.onPlace({ location: { x: 31, y: 63, z: 30 }, face: 1, item: null });
  const boatId = [...s.boats.keys()][0];
  held(s, item(rowId('lead'), { count: 2 }));
  if (boatId !== undefined) s.onUseEntity({ target: boatId, mouse: 0 });
  s.onPlace({ location: { x: 30, y: 64, z: 30 }, face: 1, item: null });
  const knot = checkType(a, 'leash_knot', 'leash');
  ok('leash_knot spawn: spawn_entity with name263 leash_knot, full 0..7 Entity metadata',
    !!knot && knot.packetName === 'spawn_entity' && keysPresent(knot, 'leash_knot', [0, 1, 2, 3, 4, 5, 6, 7]) &&
    metaVal(knot, 'leash_knot', 'shared_flags') === 0 && metaVal(knot, 'leash_knot', 'pose') === 0,
    JSON.stringify(knot && { p: knot.packet, meta: knot.packet.metadata }));
  ok('fishing/cloud/leash spawn packets all valid', a.errors.length === 0, a.errors.slice(0, 6).join('; '));
}

// ===========================================================================
// 7. Player join: the local player is implicit entityId 1 (no spawn packet).
//    The player metadata table must resolve and any entityId 1 update is
//    validated as player metadata by the auditor.
// ===========================================================================
{
  const s = makeServer();
  const a = makeAudit(s);
  a.label = 'player';
  const pe = META.entityMetadataEntries263('player');
  ok('player join: player table resolves 21 real entries (0..20), main hand 15 HUMANOID_ARM, customisation 16 BYTE, absorption 17 FLOAT',
    pe.length === 21 && pe[15].field === 'DATA_PLAYER_MAIN_HAND' && pe[15].serializer === 'HUMANOID_ARM' &&
    pe[16].field === 'DATA_PLAYER_MODE_CUSTOMISATION' && pe[16].serializer === 'BYTE' &&
    pe[17].field === 'DATA_PLAYER_ABSORPTION_ID' && pe[17].serializer === 'FLOAT');
  ok('player join: no spawn packet is sent for the local player (implicit entityId 1 on the local path)', a.spawns.length === 0,
    `spawns=${a.spawns.map((x) => x.entity).join(', ')}`);
  void s;
}

// ===========================================================================
// Final cross-scenario audit
// ===========================================================================
{
  const errors = allAudits.flatMap((a) => a.errors);
  const spawns = allAudits.flatMap((a) => a.spawns);
  const unique = [...new Set(spawns.map((r) => r.entity))].sort();
  const noName = spawns.filter((r) => !(r.packet.name263 || (r.packet.entity263 && r.packet.entity263.name)));
  const noMeta = spawns.filter((r) => !r.packet.metadata || typeof r.packet.metadata !== 'object');
  const notFull = spawns.filter((r) => r.missing && r.missing.length);
  ok(`all scenarios: ${spawns.length} spawn packets across ${unique.length} 26.3 entity types have a resolvable name and a full validated real 26.3 metadata map`,
    spawns.length >= 100 && errors.length === 0 && noName.length === 0 && noMeta.length === 0 && notFull.length === 0,
    errors.slice(0, 8).join('; ') ||
    `spawns=${spawns.length} unique=${unique.length} noName=${noName.length} noMeta=${noMeta.length} notFull=${notFull.length}`);
  const expected = ['item', 'experience_orb', 'arrow', 'spectral_arrow', 'snowball', 'egg', 'ender_pearl', 'eye_of_ender',
    'splash_potion', 'lingering_potion', 'firework_rocket', 'tnt', 'falling_block', 'armor_stand', 'item_frame',
    'glow_item_frame', 'painting', 'item_display', 'block_display', 'text_display', 'oak_boat', 'spruce_chest_boat',
    'bamboo_raft', 'bamboo_chest_raft', 'minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart',
    'spawner_minecart', 'hopper_minecart', 'command_block_minecart', 'fishing_bobber', 'area_effect_cloud', 'leash_knot',
    'creeper', 'sheep', 'slime', 'villager', 'wolf', 'enderman'];
  const missingExpected = expected.filter((n) => !unique.includes(n));
  ok('all expected spawn families are covered (mobs incl. all 87, items, projectiles, frames, paintings, displays, boats, carts, bobber, cloud, leash)',
    missingExpected.length === 0, 'missing=' + missingExpected.join(','));
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`entity-metadata-spawn263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`entity-metadata-spawn263: ${passed} passed, 0 failed`);
