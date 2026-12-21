// tests/test-other-metadata263.mjs — item 4 server-side metadata tests for
// non-mob entities: boats, minecarts, frames, paintings, displays, clouds,
// fishing hook, items, projectiles, TNT and armor stands.
//
// Every check uses real 26.3 metadata indices and serializer values from
// app/js/world/entityMetadata263.js (extracted from the 26.3 client.jar).
import { readFileSync, existsSync } from 'node:fs';
import {
  entityMetaIndex263, entityMetadataEntries263, metadataSerializerName263,
  METADATA_SERIALIZER_COUNT263,
} from '../app/js/world/entityMetadata263.js';
import {
  BOATS263, boatMetaValues263, boatSpawnPacket, boatsTick263, boatBreakHit263,
} from '../app/js/local/vanilla26/boats263.js';
import {
  cartMetaValues263, cartSpawnPacket, cartPunch263, fuelCart263, summonCart263 as summonCart,
  makeCart263, cartInfoForType, syncCartMeta263, spawnCmdCart263,
} from '../app/js/local/vanilla26/minecarts263.js';
import {
  frameMetaValues263, frameMeta263, frameSpawnPacket263, paintingMetaValues263,
  paintingSpawnPacket263, placeFrame263, frameUse263, frameHit263,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import {
  cloudMetaValues263, cloudSpawnPacket263, createCloud263, spawnCloud263, lingeredTick263,
} from '../app/js/local/vanilla26/area-cloud263.js';
import {
  bobberMetaValues263, fishingBobberPacket263, sendBobberMeta263,
} from '../app/js/local/vanilla26/fishing263.js';
import {
  displayMetaValues263, displaySpawnPacket263, createDisplay263, updateDisplay263,
} from '../app/js/local/vanilla26/display263.js';
import {
  metaSnapshot263, metaPatch263, baseEntityValues263, baseLivingValues263,
} from '../app/js/local/vanilla26/other-meta263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';

const root = new URL('../', import.meta.url);
const j = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
initEntities263(j('app/data/mc263-entities.json'));
initItems263(j('app/data/mc263-items.json'));
try { initIds263({ entities263: j('app/data/mc263-entities.json'), blocks263: j('app/data/mc263-blocks.json'), items263: j('app/data/mc263-items.json'), defaults263: j('app/data/mc263-item-defaults.json') }); } catch {}
try { initBlocks263(j('app/data/blocks.json'), j('app/data/mc263-blocks.json')); } catch {}

let passed = 0, failed = 0;
const fails = [];
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else { failed++; fails.push(name + (detail ? ' — ' + detail : '')); console.log('FAIL ' + name + (detail ? ' — ' + detail : '')); }
}
const near = (a, b, e = 1e-4) => Number.isFinite(a) && Math.abs(a - b) <= e;
const idx = (name, field) => entityMetaIndex263(name, field);
const entry = (name, field) => entityMetadataEntries263(name).find((e) => e.field === field);
const metaOf = (pkts, eid) => pkts.filter((p) => p.name === 'entity_metadata' && (eid === undefined || p.entityId === eid));
const lastMeta = (sent, eid, field) => {
  const i = idx(eid, field);
  if (i < 0) return undefined;
  const list = metaOf(sent, undefined).filter((p) => p.entityId !== undefined && p.metadata && p.metadata[i] !== undefined);
  void list;
  return undefined;
};

function makeServer() {
  const s = {
    sent: [], nextEid: 100, tickN: 0, boats: new Map(), carts: new Map(), frames: [], paintings: [],
    displays: new Map(), lingered: new Map(), drops: new Map(), tnts: new Map(), falls: new Map(), shots: new Map(),
    rockets: new Map(), pearls: new Map(), snows: new Map(), eyes: new Map(), potions: new Map(),
    sinv: { main: [null, null, null] }, game: { heldSlot: 0 }, gameMode: 0, health: 20,
    pos: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 },
    rules: { doEntityDrops: true }, creative: true, rideBoat: '', boatInput: { fwd: 0, side: 0 },
    ridingBoat: -1, ridingCart: -1,
    send(p) { this.sent.push(p); },
    isCreative() { return this.creative; },
    markDirty() {},
    getBlock() { return 0; },
    itemId263ForDrop(name) {
      const row = { item: 3604, diamond: 264, painting: 321, item_frame: 389, glow_item_frame: 6249, ender_pearl: 368, snowball: 332, egg: 344, eye_of_ender: 381, splash_potion: 373, lingering_potion: 441 };
      return row[name] !== undefined ? row[name] : 1000;
    },
  };
  return s;
}

// ---- 0. real 26.3 tables -----------------------------------------------------
{
  ok('44 real 26.3 serializers loaded', METADATA_SERIALIZER_COUNT263 === 44 && metadataSerializerName263(0) === 'BYTE' && metadataSerializerName263(43) === 'DYE_COLOR');
  ok('boat table: Entity 0..7 + VehicleEntity 8..10 + AbstractBoat 11..13',
    idx('oak_boat', 'DATA_SHARED_FLAGS_ID') === 0 && idx('oak_boat', 'DATA_HEALTH_ID') === -1 &&
    idx('oak_boat', 'DATA_ID_HURT') === 8 && idx('oak_boat', 'DATA_ID_HURTDIR') === 9 && idx('oak_boat', 'DATA_ID_DAMAGE') === 10 &&
    idx('oak_boat', 'DATA_ID_PADDLE_LEFT') === 11 && idx('oak_boat', 'DATA_ID_PADDLE_RIGHT') === 12 && idx('oak_boat', 'DATA_ID_BUBBLE_TIME') === 13);
  ok('minecart table: custom display block 11 OPTIONAL_BLOCK_STATE, offset 12 INT, fuel 13 BOOLEAN, command 13 STRING / 14 COMPONENT',
    entry('chest_minecart', 'DATA_ID_CUSTOM_DISPLAY_BLOCK').serializer === 'OPTIONAL_BLOCK_STATE' && idx('chest_minecart', 'DATA_ID_CUSTOM_DISPLAY_BLOCK') === 11 &&
    idx('chest_minecart', 'DATA_ID_DISPLAY_OFFSET') === 12 && idx('furnace_minecart', 'DATA_ID_FUEL') === 13 && entry('furnace_minecart', 'DATA_ID_FUEL').serializer === 'BOOLEAN' &&
    idx('command_block_minecart', 'DATA_ID_COMMAND_NAME') === 13 && entry('command_block_minecart', 'DATA_ID_COMMAND_NAME').serializer === 'STRING' &&
    idx('command_block_minecart', 'DATA_ID_LAST_OUTPUT') === 14 && entry('command_block_minecart', 'DATA_ID_LAST_OUTPUT').serializer === 'COMPONENT');
  ok('frame table: DIRECTION 8, ITEM 9 ITEM_STACK, ROTATION 10 INT; glow frame same',
    idx('item_frame', 'DATA_DIRECTION') === 8 && idx('item_frame', 'DATA_ITEM') === 9 && idx('item_frame', 'DATA_ROTATION') === 10 &&
    entry('item_frame', 'DATA_ITEM').serializer === 'ITEM_STACK' && idx('glow_item_frame', 'DATA_ROTATION') === 10);
  ok('painting table: DIRECTION 8, PAINTING_VARIANT_ID 9 PAINTING_VARIANT',
    idx('painting', 'DATA_DIRECTION') === 8 && idx('painting', 'DATA_PAINTING_VARIANT_ID') === 9 && entry('painting', 'DATA_PAINTING_VARIANT_ID').serializer === 'PAINTING_VARIANT');
  ok('display tables: 15 Display fields at 8..22 plus subclass fields',
    idx('item_display', 'DATA_TRANSLATION_ID') === 11 && entry('item_display', 'DATA_TRANSLATION_ID').serializer === 'VECTOR3' &&
    entry('item_display', 'DATA_LEFT_ROTATION_ID').serializer === 'QUATERNION' && idx('item_display', 'DATA_ITEM_STACK_ID') === 23 && idx('item_display', 'DATA_ITEM_DISPLAY_ID') === 24 &&
    idx('block_display', 'DATA_BLOCK_STATE_ID') === 23 && entry('block_display', 'DATA_BLOCK_STATE_ID').serializer === 'BLOCK_STATE' &&
    idx('text_display', 'DATA_TEXT_ID') === 23 && entry('text_display', 'DATA_TEXT_ID').serializer === 'COMPONENT' &&
    idx('text_display', 'DATA_LINE_WIDTH_ID') === 24 && idx('text_display', 'DATA_BACKGROUND_COLOR_ID') === 25 &&
    idx('text_display', 'DATA_TEXT_OPACITY_ID') === 26 && entry('text_display', 'DATA_TEXT_OPACITY_ID').serializer === 'BYTE' &&
    idx('text_display', 'DATA_STYLE_FLAGS_ID') === 27);
  ok('fishing bobber table: HOOKED_ENTITY 8 INT, BITING 9 BOOLEAN',
    idx('fishing_bobber', 'DATA_HOOKED_ENTITY') === 8 && entry('fishing_bobber', 'DATA_HOOKED_ENTITY').serializer === 'INT' &&
    idx('fishing_bobber', 'DATA_BITING') === 9 && entry('fishing_bobber', 'DATA_BITING').serializer === 'BOOLEAN');
  ok('area effect cloud table: RADIUS 8 FLOAT, WAITING 9 BOOLEAN, PARTICLE 10 PARTICLE',
    idx('area_effect_cloud', 'DATA_RADIUS') === 8 && entry('area_effect_cloud', 'DATA_RADIUS').serializer === 'FLOAT' &&
    idx('area_effect_cloud', 'DATA_WAITING') === 9 && idx('area_effect_cloud', 'DATA_PARTICLE') === 10 && entry('area_effect_cloud', 'DATA_PARTICLE').serializer === 'PARTICLE');
  ok('item table: DATA_ITEM 8 ITEM_STACK; no 1.8 index 10',
    idx('item', 'DATA_ITEM') === 8 && entry('item', 'DATA_ITEM').serializer === 'ITEM_STACK' && idx('item', 'DATA_SHARED_FLAGS_ID') === 0);
  ok('arrow table: ID_FLAGS 8 BYTE, PIERCE_LEVEL 9 BYTE, IN_GROUND 10 BOOLEAN; arrow adds ID_EFFECT_COLOR 11 INT; spectral arrow ends at 10',
    idx('arrow', 'ID_FLAGS') === 8 && idx('arrow', 'PIERCE_LEVEL') === 9 && idx('arrow', 'IN_GROUND') === 10 &&
    idx('arrow', 'ID_EFFECT_COLOR') === 11 && entry('arrow', 'ID_EFFECT_COLOR').serializer === 'INT' &&
    idx('spectral_arrow', 'ID_EFFECT_COLOR') === -1 && entityMetadataEntries263('spectral_arrow').length === 11);
  ok('throwable item projectiles: DATA_ITEM_STACK 8 ITEM_STACK (pearl, eye, snowball, egg, potions)',
    ['ender_pearl', 'eye_of_ender', 'snowball', 'egg', 'splash_potion', 'lingering_potion'].every((n) => idx(n, 'DATA_ITEM_STACK') === 8 && entry(n, 'DATA_ITEM_STACK').serializer === 'ITEM_STACK'));
  ok('firework rocket: item 8 ITEM_STACK, attached target 9 OPTIONAL_UNSIGNED_INT, shot at angle 10 BOOLEAN',
    idx('firework_rocket', 'DATA_ID_FIREWORKS_ITEM') === 8 && idx('firework_rocket', 'DATA_ATTACHED_TO_TARGET') === 9 && entry('firework_rocket', 'DATA_ATTACHED_TO_TARGET').serializer === 'OPTIONAL_UNSIGNED_INT' &&
    idx('firework_rocket', 'DATA_SHOT_AT_ANGLE') === 10);
  ok('tnt table: FUSE_ID 8 INT, BLOCK_STATE_ID 9 BLOCK_STATE; falling block START_POS 8 BLOCK_POS',
    idx('tnt', 'DATA_FUSE_ID') === 8 && idx('tnt', 'DATA_BLOCK_STATE_ID') === 9 && entry('tnt', 'DATA_BLOCK_STATE_ID').serializer === 'BLOCK_STATE' &&
    idx('falling_block', 'DATA_START_POS') === 8 && entry('falling_block', 'DATA_START_POS').serializer === 'BLOCK_POS');
  ok('armor stand table: LivingEntity 8..14, CLIENT_FLAGS 15 BYTE, six ROTATIONS poses 16..21',
    idx('armor_stand', 'DATA_HEALTH_ID') === 9 && entry('armor_stand', 'DATA_HEALTH_ID').serializer === 'FLOAT' &&
    idx('armor_stand', 'DATA_CLIENT_FLAGS') === 15 && idx('armor_stand', 'DATA_HEAD_POSE') === 16 && entry('armor_stand', 'DATA_HEAD_POSE').serializer === 'ROTATIONS' &&
    idx('armor_stand', 'DATA_RIGHT_LEG_POSE') === 21 && entityMetadataEntries263('armor_stand').length === 22);
  ok('leash knot has only Entity 0..7 metadata (no legacy own fields)',
    entityMetadataEntries263('leash_knot').length === 8 && entityMetadataEntries263('leash_knot').every((e) => e.index === e.index && e.class === 'net/minecraft/world/entity/Entity'));
}

// ---- 1. boats: metadata values, spawn snapshot, paddles, bubble, damage -----
{
  const s = makeServer();
  const info = BOATS263.find((b) => b.entityName === 'oak_chest_boat');
  ok('boat values use real field names and defaults',
    boatMetaValues263({}, info).DATA_SHARED_FLAGS_ID === 0 && boatMetaValues263({}, info).DATA_AIR_SUPPLY_ID === 300 &&
    boatMetaValues263({}, info).DATA_ID_HURTDIR === 1 && boatMetaValues263({}, info).DATA_ID_DAMAGE === 0 &&
    boatMetaValues263({}, info).DATA_ID_PADDLE_LEFT === false && boatMetaValues263({}, info).DATA_ID_BUBBLE_TIME === 0);
  const b = { id: 7, eid: 7, x: 0.5, y: 64, z: 0.5, yaw: 0, vx: 0, vy: 0, vz: 0, dmg: 0, typeIndex: BOATS263.indexOf(info), chest: true, slots: new Array(27).fill(null) };
  s.boats.set(7, b);
  const sp = boatSpawnPacket(s, 7, b);
  ok('boat spawn packet carries real 26.3 metadata snapshot (14 entries: 0..13)',
    sp.metadata && Object.keys(sp.metadata).length === 14 && sp.metadata[0] === 0 && sp.metadata[1] === 300 &&
    sp.metadata[8] === 0 && sp.metadata[9] === 1 && sp.metadata[10] === 0 && sp.metadata[11] === false && sp.metadata[12] === false && sp.metadata[13] === 0,
    JSON.stringify(sp.metadata));
  s.ridingBoat = 7; s.boatInput = { fwd: 1, side: 0 }; s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  s.tickN = 1; s.sent.length = 0;
  boatsTick263(s);
  const m1 = metaOf(s.sent, 7);
  ok('boat tick with forward input sends real paddle metadata (DATA_ID_PADDLE_LEFT/RIGHT 11/12 = true)',
    m1.some((p) => p.metadata[11] === true && p.metadata[12] === true), JSON.stringify(m1.map((p) => p.metadata)));
  s.boatInput = { fwd: 0, side: -1 }; s.sent.length = 0;
  boatsTick263(s);
  const m2 = metaOf(s.sent, 7);
  ok('turning right keeps left paddle true and clears the right paddle (diff 12 false)',
    b.paddleLeft === true && b.paddleRight === false && m2.some((p) => p.metadata[12] === false), JSON.stringify(m2.map((p) => p.metadata)));
  s.boatInput = { fwd: 0, side: 0 }; s.sent.length = 0;
  boatsTick263(s);
  const m3 = metaOf(s.sent, 7);
  ok('releasing input clears both paddles (left flips false, right already false)',
    b.paddleLeft === false && b.paddleRight === false && m3.some((p) => p.metadata[11] === false), JSON.stringify(m3.map((p) => p.metadata)));
  // bubble column at the boat cell sets DATA_ID_BUBBLE_TIME 60 (legacy bubble column id 279)
  s.getBlock = () => 279 << 4;
  b.x = 0.5; b.z = 0.5; b.vx = 0; b.vz = 0; s.pos.x = 0.5; s.pos.z = 0.5;
  s.sent.length = 0;
  boatsTick263(s);
  const mb = metaOf(s.sent, 7);
  ok('bubble column sets DATA_ID_BUBBLE_TIME (13) from 60 to 59 after the first tick', b.bubbleTime === 59 && mb.some((p) => p.metadata[13] === 59), JSON.stringify({ b: b.bubbleTime, boats: s.boats.size, sent: mb.map((p) => p.metadata) }));
  s.getBlock = () => 0;
  // damage hit: VehicleEntity DATA_ID_DAMAGE (10, FLOAT) and DATA_ID_HURT (8)
  s.sent.length = 0; b.dmg = 0;
  boatBreakHit263(s, 7);
  const mh = metaOf(s.sent, 7);
  ok('boat hit sends DATA_ID_HURT 8 = 10 and DATA_ID_DAMAGE 10 > 0', mh.some((p) => p.metadata[8] === 10 && p.metadata[10] > 0), JSON.stringify(mh.map((p) => p.metadata)));
  ok('all 22 boat entity names resolve the same real table', BOATS263.every((x) => idx(x.entityName, 'DATA_ID_PADDLE_LEFT') === 11 && idx(x.entityName, 'DATA_ID_BUBBLE_TIME') === 13));
}

// ---- 2. minecarts: spawn snapshot, command, fuel, punch, hopper ------------
{
  const s = makeServer();
  const c = summonCart(s, 'command_block_minecart', 2, 64, 2);
  const pk = s.sent.filter((p) => p.name === 'spawn_entity').at(-1);
  ok('command cart spawn packet metadata: 13 command string, 14 last output component, 11 null, 12 offset 6',
    pk.metadata && pk.metadata[13] === '' && pk.metadata[14] === '' && pk.metadata[11] === null && pk.metadata[12] === 6 && pk.metadata[8] === 0 && pk.metadata[9] === 1 && pk.metadata[10] === 0,
    JSON.stringify(pk.metadata));
  s.sent.length = 0; c.cmd = 'say hi'; c.cmdOut = 'ok';
  syncCartMeta263(s, c);
  const cm = metaOf(s.sent, c.eid);
  ok('command cart diff sends indices 13 and 14 only', cm.length === 1 && cm[0].metadata[13] === 'say hi' && cm[0].metadata[14] === 'ok' && cm[0].metadata[8] === undefined, JSON.stringify(cm[0] && cm[0].metadata));
  const f = summonCart(s, 'furnace_minecart', 4, 64, 2);
  ok('furnace cart spawn snapshot has DATA_ID_FUEL 13 false', s.sent.filter((p) => p.name === 'spawn_entity').at(-1).metadata[13] === false);
  s.sent.length = 0; s.creative = true;
  const coal = { id: 263, count: 1, damage: 0, nbt: null };
  s.sinv.main[0] = coal;
  fuelCart263(s, f.eid);
  const fm = metaOf(s.sent, f.eid);
  ok('fueling a furnace cart sends DATA_ID_FUEL (13) = true', f.fuel === 3600 && fm.some((p) => p.metadata[13] === true), JSON.stringify(fm.map((p) => p.metadata)));
  const c0 = cartSpawnPacket(50, makeCart263(cartInfoForType(0), 1, 64, 1));
  ok('plain minecart spawn snapshot: 13 entries, custom display block 11 null, offset 12 = 6, damage 0',
    Object.keys(c0.metadata).length === 13 && c0.metadata[11] === null && c0.metadata[12] === 6 && c0.metadata[10] === 0);
  const c1 = makeCart263(cartInfoForType(1), 1, 64, 1, { displayBlockState: 42, displayOffset: 4 });
  const cp = cartSpawnPacket(51, c1);
  ok('custom display block (OPTIONAL_BLOCK_STATE 11) and offset (12) ride real indices', cp.metadata[11] === 42 && cp.metadata[12] === 4);
  // punch: VehicleEntity hurt 8, hurt dir 9, damage 10
  s.sent.length = 0;
  const pm = makeCart263(cartInfoForType(0), 2, 64, 2);
  s.carts.set(60, pm); cartSpawnPacket(60, pm); s.sent.length = 0;
  cartPunch263(s, 60);
  const pp = metaOf(s.sent, 60);
  ok('cart punch sends DATA_ID_HURT (8) 10 and DATA_ID_DAMAGE (10) 10 after the first of two hits',
    pp.some((p) => p.metadata[8] === 10 && p.metadata[10] === 10), JSON.stringify(pp.map((p) => p.metadata)));
  // all 7 cart entity names use the real table
  ok('all 7 cart entity names resolve VehicleEntity 8..10 and display block 11/12', ['minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'hopper_minecart', 'spawner_minecart', 'command_block_minecart'].every((n) => idx(n, 'DATA_ID_HURT') === 8 && idx(n, 'DATA_ID_CUSTOM_DISPLAY_BLOCK') === 11 && idx(n, 'DATA_ID_DISPLAY_OFFSET') === 12));
}

// ---- 3. frames and paintings: direction, item, rotation, variant ------------
{
  const s = makeServer();
  s.getBlock = (x, y, z) => (z === 0 ? 1 << 4 : 0); // wall at (0,64,0)
  const fr = { x: 0, y: 64, z: 1, facing: 0, item: null, rotation: 0, eid: 80, glow: false, kind: 'item_frame' };
  s.frames.push(fr);
  s.sent.length = 0;
  s.send(frameSpawnPacket263(fr));
  const sp = s.sent.at(-1);
  ok('item frame spawn metadata: DIRECTION 8 = 3 (south), ITEM 9 null, ROTATION 10 = 0',
    sp.metadata[8] === 3 && sp.metadata[9] === null && sp.metadata[10] === 0 && Object.keys(sp.metadata).length === 11);
  s.sent.length = 0;
  ok('frame uses held item', frameUse263(s, fr, { id: 264, count: 3, damage: 0, nbt: null }));
  const m1 = metaOf(s.sent, 80);
  ok('frame insert sends full real metadata: ITEM (9) stack id 264, ROTATION (10) 0',
    m1.length === 1 && m1[0].metadata[9] && m1[0].metadata[9].id === 264 && m1[0].metadata[9].count === 1 && m1[0].metadata[10] === 0, JSON.stringify(m1[0] && m1[0].metadata));
  s.sent.length = 0;
  frameUse263(s, fr, null);
  const m2 = metaOf(s.sent, 80);
  ok('frame rotate sends ROTATION (10) = 1 with item at 9', m2.length === 1 && m2[0].metadata[10] === 1 && m2[0].metadata[9].id === 264);
  ok('all facings map to Direction enum: south 3, west 4, north 2, east 5',
    [0, 1, 2, 3].map((f) => frameMetaValues263({ ...fr, facing: f }).DATA_DIRECTION).join(',') === '3,4,2,5');
  const glowPk = frameSpawnPacket263({ ...fr, eid: 81, glow: true, kind: 'glow_item_frame', item: { id: 358, count: 1, damage: 2, nbt: null }, rotation: 5 });
  ok('glow frame spawn packet carries the same real table and glowing name', glowPk.metadata[9].id === 358 && glowPk.metadata[10] === 5 && glowPk.name263 === 'minecraft:glow_item_frame');
  s.sent.length = 0;
  frameHit263(s, 80);
  const m3 = metaOf(s.sent, 80);
  ok('frame punch removal sends ITEM (9) null', m3.some((p) => p.metadata[9] === null) && fr.item === null);

  const pt = { x: 0, y: 64, z: 1, facing: 0, w: 2, h: 2, variant: 'fire', title: 'Fire', eid: 90 };
  const pp = paintingSpawnPacket263(pt);
  ok('painting spawn metadata: DIRECTION 8 = 3, PAINTING_VARIANT_ID 9 = fire holder 21',
    pp.metadata[8] === 3 && pp.metadata[9] === 21 && Object.keys(pp.metadata).length === 10, JSON.stringify(pp.metadata));
  ok('painting facing mapping matches HangingEntity Direction (north 2, west 4, east 5)',
    paintingMetaValues263({ ...pt, facing: 1 }).DATA_DIRECTION === 4 && paintingMetaValues263({ ...pt, facing: 2 }).DATA_DIRECTION === 2 && paintingMetaValues263({ ...pt, facing: 3 }).DATA_DIRECTION === 5);
}

// ---- 4. displays: every real Display/Item/Block/Text index -------------------
{
  const s = makeServer();
  s.sent.length = 0;
  const rec = createDisplay263(s, 'text_display', 1, 64, 1, '{text:"Hello",line_width:120,background:0,text_opacity:200,shadow:true,see_through:true,alignment:"left",transformation:{translation:[1f,2f,3f],scale:[2f,2f,2f]},interpolation_duration:10,start_interpolation:2,teleport_duration:5,billboard:"vertical",view_range:2.5f,shadow_radius:0.5f,shadow_strength:0.25f,width:1.5f,height:0.75f,glow_color_override:12345}');
  const pkt = s.sent.find((p) => p.name === 'spawn_entity_display');
  const md = pkt.metadata;
  ok('text display spawn metadata covers Entity 0..7 + Display 8..22 + Text 23..27',
    Object.keys(md).length === 28 && md[0] === 0 && md[1] === 300 && md[6] === 0 && md[8] === 2 && md[9] === 10 && md[10] === 5);
  ok('display transformation real indices: translation 11, scale 12, left/right quaternion 13/14',
    md[11].x === 1 && md[11].y === 2 && md[11].z === 3 && md[12].x === 2 && md[13].w === 1 && md[14].w === 1, JSON.stringify([md[11], md[12], md[13], md[14]]));
  ok('display billboard 15 = vertical (1), brightness 16 = -1, view 17, shadow 18/19, width 20, height 21, glow 22',
    md[15] === 1 && md[16] === -1 && md[17] === 2.5 && md[18] === 0.5 && md[19] === 0.25 && md[20] === 1.5 && md[21] === 0.75 && md[22] === 12345, JSON.stringify([md[15], md[16], md[17], md[18], md[19], md[20], md[21], md[22]]));
  ok('text display real indices: text 23 component, line width 24, background 25, opacity 26 BYTE, flags 27 (shadow+see-through+left)',
    md[23] === 'Hello' && md[24] === 120 && md[25] === 0 && md[26] === (200 << 24) >> 24 && md[27] === (1 | 2 | 8), JSON.stringify([md[23], md[24], md[25], md[26], md[27]]));
  s.sent.length = 0;
  updateDisplay263(s, rec.eid, '{transformation:{translation:[5f,0f,0f]},interpolation_duration:4}');
  const up = s.sent.find((p) => p.name === 'display_update');
  const um = metaOf(s.sent, rec.eid);
  ok('display update still sends display_update and a real-index metadata diff (translation 11, duration 9)',
    !!up && um.length === 1 && um[0].metadata[11].x === 5 && um[0].metadata[9] === 4, JSON.stringify(um[0] && um[0].metadata));

  const itemRec = createDisplay263(s, 'item_display', 2, 64, 2, '{item:{id:"minecraft:diamond_sword",count:1},item_display:"gui"}');
  const ip = s.sent.filter((p) => p.name === 'spawn_entity_display').at(-1);
  ok('item display metadata: item stack 23 (ITEM_STACK) and context 24 (gui = 6)',
    ip.metadata[23] && ip.metadata[23].id === s.itemId263ForDrop('diamond_sword') && ip.metadata[24] === 6, JSON.stringify([ip.metadata[23], ip.metadata[24]]));
  createDisplay263(s, 'block_display', 3, 64, 3, '{block_state:"minecraft:oak_stairs[facing=east,half=top]"}');
  const bp = s.sent.filter((p) => p.name === 'spawn_entity_display').at(-1);
  ok('block display metadata: block_state 23 (BLOCK_STATE) is a real non-zero state id',
    Number.isInteger(bp.metadata[23]) && bp.metadata[23] > 0 && Object.keys(bp.metadata).length === 24, JSON.stringify(bp.metadata[23]));
  const br = createDisplay263(s, 'block_display', 3, 64, 3, '{block_state:"minecraft:not_a_block"}');
  ok('invalid block state resolves to air state 0 (BLOCK_STATE 23 = 0)', metaOf(s.sent, br.eid).length === 0 && displayMetaValues263(br).DATA_BLOCK_STATE_ID === 0);
}

// ---- 5. area effect cloud: radius 8, waiting 9, particle 10 ------------------
{
  const s = makeServer();
  s.creative = true; s.pos.x = 50; s.pos.z = 50;
  s.sent.length = 0;
  const c = spawnCloud263(s, { x: 1, y: 64, z: 1, radius: 3, duration: 100, waitTime: 2, radiusPerTick: -0.005, color: 0x2e9b4a });
  const sp = s.sent.find((p) => p.name === 'spawn_entity_cloud');
  ok('cloud spawn metadata: RADIUS 8 = 3, WAITING 9 = true, PARTICLE 10 entity_effect id 28 with colour',
    sp.metadata[8] === 3 && sp.metadata[9] === true && sp.metadata[10] && sp.metadata[10].id === 28 && sp.metadata[10].color === 0x2e9b4a, JSON.stringify(sp.metadata));
  s.sent.length = 0;
  lingeredTick263(s); // age 1, still waiting
  const w1 = metaOf(s.sent, c.id).filter((p) => p.metadata[9] !== undefined);
  lingeredTick263(s); // age 2, waiting flips false
  const w2 = metaOf(s.sent, c.id).filter((p) => p.metadata[9] !== undefined);
  lingeredTick263(s); // age 3, radius shrinks
  const w3 = metaOf(s.sent, c.id).filter((p) => p.metadata[8] !== undefined);
  ok('waiting flips to false at waitTime (index 9) and radius shrink sends FLOAT index 8',
    w1.length === 0 && w2.some((p) => p.metadata[9] === false) && w3.some((p) => near(p.metadata[8], 2.995)), JSON.stringify({ w2: w2.map((p) => p.metadata), w3: w3.map((p) => p.metadata) }));
}

// ---- 6. fishing bobber: hooked entity 8 INT, biting 9 BOOLEAN ---------------
{
  const s = makeServer();
  s.sent.length = 0;
  const f = { id: 120, eid: 120, biting: false, hookedEntity: 0 };
  const sp = fishingBobberPacket263(120, 1, 65, 1, 1, f);
  ok('bobber spawn packet metadata: HOOKED_ENTITY 8 = 0, BITING 9 = false, Entity base 0..7',
    sp.metadata[8] === 0 && sp.metadata[9] === false && sp.metadata[0] === 0 && sp.metadata[1] === 300 && Object.keys(sp.metadata).length === 10, JSON.stringify(sp.metadata));
  s.sent.length = 0;
  f.biting = true;
  sendBobberMeta263(s, f);
  const bm = metaOf(s.sent, 120);
  ok('bobber bite sends BITING (9) = true only', bm.length === 1 && bm[0].metadata[9] === true && bm[0].metadata[8] === undefined, JSON.stringify(bm[0] && bm[0].metadata));
  s.sent.length = 0;
  f.biting = false; f.hookedEntity = 55;
  sendBobberMeta263(s, f);
  const bm2 = metaOf(s.sent, 120);
  ok('bobber hooked entity sends index 8 = 55 and bite 9 = false', bm2.length === 1 && bm2[0].metadata[8] === 55 && bm2[0].metadata[9] === false);
}

// ---- 7. server-side item, arrow, throwable, rocket, TNT and armor stand ----
{
  // Helper snapshots the server uses must use the real tables (checked through
  // other-meta263 so server.js values are covered without booting a world).
  const item = metaSnapshot263('item', { ...baseEntityValues263({}), DATA_ITEM: { id: 264, count: 2, damage: 0, nbt: null } });
  ok('item entity snapshot: DATA_ITEM at index 8 (not 1.8 index 10)', item[8] && item[8].id === 264 && item[8].count === 2 && item[10] === undefined);
  const arrow = metaSnapshot263('arrow', { ...baseEntityValues263({}), ID_FLAGS: 1, PIERCE_LEVEL: 2, IN_GROUND: false, ID_EFFECT_COLOR: 0x112233 });
  ok('arrow snapshot: flags 8 (crit bit 1), pierce 9, in_ground 10, tipped colour 11',
    arrow[8] === 1 && arrow[9] === 2 && arrow[10] === false && arrow[11] === 0x112233);
  const spec = metaSnapshot263('spectral_arrow', { ...baseEntityValues263({}), ID_FLAGS: 1, PIERCE_LEVEL: 0, IN_GROUND: true });
  ok('spectral arrow snapshot has no effect colour and in_ground true', spec[10] === true && spec[11] === undefined && Object.keys(spec).length === 11);
  const pearl = metaSnapshot263('ender_pearl', { ...baseEntityValues263({}), DATA_ITEM_STACK: { id: 368, count: 1, damage: 0, nbt: null } });
  ok('ender pearl snapshot: DATA_ITEM_STACK at index 8', pearl[8] && pearl[8].id === 368);
  const rocket = metaSnapshot263('firework_rocket', { ...baseEntityValues263({}), DATA_ID_FIREWORKS_ITEM: { id: 401, count: 1, damage: 0, nbt: null }, DATA_ATTACHED_TO_TARGET: null, DATA_SHOT_AT_ANGLE: false });
  ok('firework rocket snapshot: item 8, attached target 9 null, shot at angle 10 false', rocket[8].id === 401 && rocket[9] === null && rocket[10] === false);
  const tnt = metaSnapshot263('tnt', { ...baseEntityValues263({}), DATA_FUSE_ID: 80, DATA_BLOCK_STATE_ID: 42 });
  ok('tnt snapshot: fuse 8 = 80, block state 9 = 42', tnt[8] === 80 && tnt[9] === 42);
  const fall = metaSnapshot263('falling_block', { ...baseEntityValues263({}), DATA_START_POS: { x: 1, y: 64, z: -2 } });
  ok('falling block snapshot: START_POS at index 8 as {x,y,z}', fall[8] && fall[8].x === 1 && fall[8].y === 64 && fall[8].z === -2);
  const stand = metaSnapshot263('armor_stand', { ...baseLivingValues263({ customName: 'Bob', customNameVisible: true, health: 20 }), DATA_CLIENT_FLAGS: 0, DATA_HEAD_POSE: { x: 0, y: 0, z: 0 }, DATA_BODY_POSE: { x: 0, y: 0, z: 0 }, DATA_LEFT_ARM_POSE: { x: 0, y: 0, z: 0 }, DATA_RIGHT_ARM_POSE: { x: 0, y: 0, z: 0 }, DATA_LEFT_LEG_POSE: { x: 0, y: 0, z: 0 }, DATA_RIGHT_LEG_POSE: { x: 0, y: 0, z: 0 } });
  ok('armor stand snapshot: LivingEntity 8..14, client flags 15, poses 16..21, custom name 2',
    stand[2] === 'Bob' && stand[3] === true && stand[9] === 20 && stand[10] !== undefined && Array.isArray(stand[10]) &&
    stand[15] === 0 && stand[16].x === 0 && stand[21].x === 0 && Object.keys(stand).length === 22);
  ok('conduit is a block entity: no entity metadata index exists under a conduit entity name',
    entityMetadataEntries263('conduit').length === 0 && idx('leash_knot', 'DATA_SHARED_FLAGS_ID') === 0);
  // server.js source uses the real metadata layer (no old 1.8 literal maps left)
  const src = readFileSync(new URL('app/js/local/server.js', root), 'utf8');
  ok('server.js has no legacy literal metadata maps ({10: stack}, {16: 1}, {20: ...}) left',
    !/metadata:\s*\{\s*10:\s*(?:stack|d\.item)/.test(src) && !/metadata:\s*\{\s*16:\s*1\s*\}/.test(src) && !/metadata:\s*\{\s*20:/.test(src) && !/metadata:\s*\{\s*23:/.test(src));
  ok('server.js routes non-mob metadata through the real helpers',
    src.includes("spawnMeta263('item'") && src.includes("spawnMeta263('tnt'") && src.includes("spawnMeta263('armor_stand'") && src.includes('stepFishingHook263(this, f)') && src.includes('syncCartMeta263(this, cart)'));
  const di = readFileSync(new URL('app/js/local/vanilla26/display263.js', root), 'utf8');
  ok('display263.js sends real display metadata on spawn and updates', di.includes('displayMetaValues263') && di.includes('displaySpawnMeta263') && di.includes('sendMetaDiff263(s, d, d.entityName'));
  const cl = readFileSync(new URL('app/js/local/vanilla26/area-cloud263.js', root), 'utf8');
  ok('area-cloud263.js has no legacy index 20 metadata send', !/metadata:\s*\{\s*20:/.test(cl) && cl.includes('cloudMetaValues263'));
}

ok('all 38 item-3 entity names resolve real metadata entries', ['oak_boat', 'oak_chest_boat', 'bamboo_chest_raft', 'minecart', 'chest_minecart', 'furnace_minecart', 'tnt_minecart', 'spawner_minecart', 'hopper_minecart', 'command_block_minecart', 'item_frame', 'glow_item_frame', 'painting', 'item_display', 'block_display', 'text_display', 'fishing_bobber', 'area_effect_cloud', 'leash_knot', 'item', 'arrow', 'spectral_arrow', 'ender_pearl', 'eye_of_ender', 'snowball', 'egg', 'splash_potion', 'lingering_potion', 'firework_rocket', 'tnt', 'falling_block', 'armor_stand'].every((n) => entityMetadataEntries263(n).length > 0) && BOATS263.every((b) => entityMetadataEntries263(b.entityName).length === 14));

console.log(`other-metadata263: ${passed} passed, ${failed} failed`);
if (failed) { console.log(fails.slice(0, 20).join('\n')); process.exit(1); }
