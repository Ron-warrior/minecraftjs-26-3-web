// Client entity manager support for the 26.3 "other entity" groups.
// Checks that the real server packets (built by the server-side item 3 modules)
// are understood by app/js/game/entities.js: boats/chest boats (22), minecarts
// (7), item/glow frames (2), display entities (3) with interpolation and
// billboard modes, area effect cloud, fishing bobber, leash knots/links,
// paintings (51 variants) and map-in-frame stacks.
// Run: node tests/test-other-entities-client263.mjs
import fs from 'node:fs';
import { EntityManager, hangingBox } from '../app/js/game/entities.js';
import {
  BOATS263, BOAT_WOODS263, CART_TYPES263, FRAME_KINDS263, DISPLAY_KINDS263,
  DISPLAY_BILLBOARDS263, OTHER_ENTITY_INFO263, frameDropInfo263,
  boatFromPacket263, cartFromPacket263, frameFromPacket263, frameBox263,
  cloudFromPacket263, displayFromPacket263, sampleDisplayEntity263,
  displayInterpolationProgress263, displayTransformationMatrix263,
  billboardRotation263, normalizeBillboard263, displayPlainText263,
  paintingVariantInfo263, legacyPaintingVariantId263, isFilledMapStack263,
  frameMapInfo263, legacyPaintingVariantId263 as legacyId,
} from '../app/js/game/other-entities263.js';
import { PAINTING_VARIANTS263 } from '../app/js/local/vanilla26/painting-variants263-data.js';
import { BOATS263 as SERVER_BOATS263, boatSpawnPacket as serverBoatSpawnPacket } from '../app/js/local/vanilla26/boats263.js';
import { CART_TYPES263 as SERVER_CART_TYPES263, cartSpawnPacket as serverCartSpawnPacket } from '../app/js/local/vanilla26/minecarts263.js';
import {
  frameSpawnPacket263 as serverFrameSpawnPacket, frameMeta263 as serverFrameMeta,
  paintingSpawnPacket263 as serverPaintingSpawnPacket, PAINTING_VARIANTS263 as SERVER_PAINTINGS,
  frameHitbox263 as serverFrameHitbox,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import { createCloud263, cloudSpawnPacket263 as serverCloudSpawnPacket } from '../app/js/local/vanilla26/area-cloud263.js';
import { createDisplay263, updateDisplay263 as serverUpdateDisplay, teleportDisplay263 as serverTeleportDisplay } from '../app/js/local/vanilla26/display263.js';
import { leashKnotSpawnPacket263 as serverLeashKnotSpawnPacket } from '../app/js/local/vanilla26/leash263.js';
import { fishingBobberPacket263 as serverBobberPacket } from '../app/js/local/vanilla26/fishing263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { initIds263 } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initEntities263(entities263);
initIds263({ blocks263, items263, entities263, blocks18, items18 });

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const nearArr = (a, b, eps = 1e-4) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => near(v, b[i], eps));
const bare = (s) => String(s || '').replace(/^minecraft:/, '');
const REG = new Map(entities263.entities.map((e) => [e.name, e]));

function makeGame() {
  return {
    entityId: 7, username: 'Test', playerUuid: 'uuid',
    entityRenderer: { remove() {} },
    settings: {}, particles: {}, sound: {},
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, width: 0.6, height: 1.8, onGround: true },
    inventory: { held: () => null, armor: [null, null, null, null] },
    effects: new Map(), interaction: {}, selfMetadata: {}, hurtTime: 0, ticks: 0,
    hud: { lines: [], addChat() {} },
  };
}
function makeManager() {
  const g = makeGame();
  const mgr = new EntityManager(g);
  g.entities = mgr;
  return { g, mgr };
}
function tickNoSelf(mgr, n = 1) {
  mgr.updateSelf = () => {};
  mgr._minecartSounds = () => {};
  mgr._collidePlayerWithLiving = () => {};
  for (let i = 0; i < n; i++) mgr.tick();
}

// ---- 1. registry counts and real 26.3 entity data ---------------------------
{
  ok('registry has 161 entity types', entities263.entities.length === 161, String(entities263.entities.length));
  ok('22 boats and 11 wood types', BOATS263.length === 22 && BOAT_WOODS263.length === 11 && SERVER_BOATS263.length === 22);
  ok('7 cart types', CART_TYPES263.length === 7 && SERVER_CART_TYPES263.length === 7);
  ok('2 frame kinds', FRAME_KINDS263.length === 2);
  ok('3 display kinds', DISPLAY_KINDS263.length === 3);
  ok('4 billboard modes', DISPLAY_BILLBOARDS263.length === 4 &&
    ['fixed', 'vertical', 'horizontal', 'center'].every((m) => DISPLAY_BILLBOARDS263.includes(m)));
  ok('51 painting variants', PAINTING_VARIANTS263.length === 51 && SERVER_PAINTINGS.length === 51);
  for (const b of BOATS263) {
    const reg = REG.get(b.entityName);
    const info = SERVER_BOATS263[b.index];
    ok(`boat ${b.index} ${b.entityName} real 26.3 id`, !!reg && b.entityId === reg.id && info && info.entityId === reg.id && b.entityId === info.entityId, `${b.entityId}/${reg && reg.id}/${info && info.entityId}`);
    ok(`boat ${b.index} dims 1.375x0.5625`, reg && reg.width === 1.375 && reg.height === 0.5625 && b.width === 1.375 && b.height === 0.5625);
  }
  for (const c of CART_TYPES263) {
    const reg = REG.get(c.kind);
    const srv = SERVER_CART_TYPES263[c.type];
    ok(`cart ${c.type} ${c.kind} real 26.3 id`, !!reg && c.entityId === reg.id && srv && srv.entityId === reg.id && srv.kind === c.kind, `${c.entityId}/${reg && reg.id}`);
    ok(`cart ${c.type} dims 0.98x0.7`, reg && reg.width === 0.98 && reg.height === 0.7);
  }
  for (const f of FRAME_KINDS263) {
    const reg = REG.get(f.entityName);
    ok(`frame ${f.kind} real 26.3 id/dims`, !!reg && f.entityId === reg.id && reg.width === 0.5 && reg.height === 0.5);
  }
  for (const d of DISPLAY_KINDS263) {
    const reg = REG.get(d.entityName);
    ok(`display ${d.entityName} real 26.3 id/dims`, !!reg && d.entityId === reg.id && reg.width === 0 && reg.height === 0);
  }
  for (const [name, info] of Object.entries(OTHER_ENTITY_INFO263)) {
    const reg = REG.get(name);
    ok(`other entity info ${name} matches registry`, !!reg && info.id === reg.id && info.width === reg.width && info.height === reg.height, `${JSON.stringify(info)} vs ${JSON.stringify(reg)}`);
  }
  ok('leash knot 77 0.375x0.5', OTHER_ENTITY_INFO263.leash_knot.id === 77 && OTHER_ENTITY_INFO263.leash_knot.width === 0.375);
  ok('cloud 3 and bobber 160', OTHER_ENTITY_INFO263.area_effect_cloud.id === 3 && OTHER_ENTITY_INFO263.fishing_bobber.id === 160);
}

// ---- 2. boats (22 spawn packets) --------------------------------------------
{
  const { g, mgr } = makeManager();
  g.entityId = 7;
  for (let i = 0; i < 22; i++) {
    const p = serverBoatSpawnPacket(null, 100 + i, { typeIndex: i, x: 1 + i, y: 64, z: -2, yaw: 30 });
    const e = mgr.spawnObject(p);
    const b = BOATS263[i];
    const reg = REG.get(b.entityName);
    ok(`boat ${i} spawns kind boat`, e.kind === 'boat' && e.typeName === (b.chest ? 'Chest Boat' : 'Boat'));
    ok(`boat ${i} 26.3 entity and dims`, e.entity263.id === reg.id && e.entityName263 === b.entityName && e.width === reg.width && e.height === reg.height, JSON.stringify(e.entity263));
    ok(`boat ${i} type fields`, e.boatType === b.wood && e.boatIndex === i && e.chest === b.chest && e.isChestBoat === b.chest);
    ok(`boat ${i} position`, e.x === 1 + i && e.y === 64 && e.z === -2 && e.yaw === 30);
  }
  ok('all 22 boats indexed in the manager', [...mgr.map.values()].filter((e) => e.kind === 'boat').length === 22);
  const legacy = mgr.spawnObject({ name: 'spawn_entity', entityId: 500, type: 1, x: 0, y: 64, z: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
  ok('legacy boat 1:0 is oak_boat with 26.3 dims', legacy.boatType === 'oak' && legacy.chest === false && legacy.width === 1.375 && legacy.height === 0.5625);
  const chest = mgr.spawnObject({ name: 'spawn_entity', entityId: 501, type: 1, x: 0, y: 64, z: 0, yaw: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 } });
  ok('legacy chest boat index 1 is oak chest boat', chest.boatType === 'oak' && chest.chest === true && chest.entity263.id === REG.get('oak_chest_boat').id);
  const viaName = boatFromPacket263({ name263: 'minecraft:bamboo_chest_raft', entity263: { id: 8, name: 'bamboo_chest_raft', width: 1.375, height: 0.5625 } });
  ok('boat packet resolves bamboo chest raft by name', viaName.wood === 'bamboo' && viaName.chest === true && viaName.raft === true && viaName.index === 21);
  const byBoatType = boatFromPacket263({ boatType: 'spruce', chest: true, objectData: 0 });
  ok('boat packet boatType+chest wins over objectData', byBoatType.wood === 'spruce' && byBoatType.chest === true && byBoatType.entityName === 'spruce_chest_boat');
}

// ---- 3. minecarts (7 spawn packets) -----------------------------------------
{
  const { mgr } = makeManager();
  for (let t = 0; t < 7; t++) {
    const p = serverCartSpawnPacket(200 + t, { type: t, x: 3, y: 65, z: 4, yaw: 10 });
    const e = mgr.spawnObject(p);
    const c = CART_TYPES263[t];
    const reg = REG.get(c.kind);
    ok(`cart ${t} kind minecart`, e.kind === 'minecart' && e.cartType === t && e.cartKind === c.kind);
    ok(`cart ${t} ${c.kind} real 26.3 entity`, e.entity263.id === reg.id && e.entityName263 === c.kind && e.width === 0.98 && e.height === 0.7, JSON.stringify(e.entity263));
    ok(`cart ${t} label`, typeof e.typeName === 'string' && e.typeName.startsWith('Minecart'));
  }
  const spawner = mgr.spawnObject({ name: 'spawn_entity', entityId: 300, type: 10, x: 0, y: 64, z: 0, pitch: 0, yaw: 0, objectData: 4, velocity: { x: 0, y: 0, z: 0 } });
  ok('cart objectData 4 is spawner minecart', spawner.cartKind === 'spawner_minecart' && spawner.entity263.id === 125 && spawner.cartType === 4);
  const byKind = cartFromPacket263({ cartKind: 'hopper_minecart', objectData: 1 });
  ok('cartKind wins over objectData', byKind.type === 5 && byKind.kind === 'hopper_minecart' && byKind.entity263.id === 66);
  const legacyCart = cartFromPacket263({ objectData: 3 });
  ok('cart legacy objectData 3 is TNT cart', legacyCart.type === 3 && legacyCart.kind === 'tnt_minecart' && legacyCart.entity263.id === 137);
}

// ---- 4. item frames and glow item frames ------------------------------------
{
  const { mgr } = makeManager();
  for (let i = 0; i < 2; i++) {
    const kind = FRAME_KINDS263[i];
    const fr = { x: 2, y: 3, z: 4, facing: 0, glow: i === 1, kind: kind.kind };
    const p = serverFrameSpawnPacket(fr, 400 + i);
    const e = mgr.spawnObject(p);
    ok(`frame ${kind.kind} spawns`, e.kind === 'itemframe' && e.glow === (i === 1) && e.frameKind === kind.kind);
    ok(`frame ${kind.kind} 26.3 dims/entity`, e.entity263.id === kind.entityId && e.entity263.name === kind.kind && e.width === 0.5 && e.height === 0.5);
    const box = e.box;
    ok(`frame ${kind.kind} hitbox 0.75 x 0.75 x 0.0625`, near(box[3] - box[0], 0.75) && near(box[4] - box[1], 0.75) && near(box[5] - box[2], 0.0625), JSON.stringify(box));
    ok(`frame ${kind.kind} box matches server hitbox`, near(box[0], 2.5 - 0.375) && near(box[3], 2.5 + 0.375) && near(box[5], 4.5 - 0.46875 + 0.03125) && near(box[4], 3.5 + 0.375), JSON.stringify(box));
    const srvBox = serverFrameHitbox({ x: 2, y: 3, z: 4, facing: 0, kind: kind.kind, glow: i === 1 });
    ok(`frame ${kind.kind} client box matches frameHitbox263`, near(box[0], srvBox.minX) && near(box[4], srvBox.maxY) && near(box[5], srvBox.maxZ), `${JSON.stringify(box)} vs ${JSON.stringify(srvBox)}`);
    // facing north (2) pushes the other way
    const north = frameBox263(2.5, 3.5, 4.5, 2, 0.5, 0.5);
    ok(`frame facing north box pushed +z`, near(north[2], 4.5 + 0.46875 - 0.03125) && near(north[5], 4.5 + 0.46875 + 0.03125));
    const drop = frameDropInfo263(e);
    ok(`frame ${kind.kind} drop kind`, drop.itemName === kind.kind && drop.itemId263 === (i === 1 ? 1376 : 1375) && drop.rowId === (i === 1 ? 6249 : 389), JSON.stringify(drop));
  }
  // real 26.3 metadata 8 direction, 9 item, 10 rotation from the server frameMeta263 packet
  const s = { sent: [], send(p) { this.sent.push(p); } };
  const eFrame = mgr.map.get(401);
  serverFrameMeta(s, { eid: 401, facing: 0, item: { id: 358, count: 1, damage: 0, nbt: null }, rotation: 3 });
  ok('frameMeta263 sends metadata 8 direction, 9 item and 10 rotation', s.sent.length === 1 && s.sent[0].name === 'entity_metadata' && s.sent[0].metadata[8] === 3 && s.sent[0].metadata[9] && s.sent[0].metadata[9].id === 358 && s.sent[0].metadata[10] === 3, JSON.stringify(s.sent[0] && s.sent[0].metadata));
  mgr.setMetadata(401, s.sent[0].metadata);
  ok('glow frame metadata sets item and rotation', eFrame.item && eFrame.item.id === 358 && eFrame.rotation === 3);
  // map-in-frame: legacy filled map (358) and canonical 26.3 filled_map
  const legacyMap = { id: 358, count: 1, damage: 5, nbt: null };
  const canonMap = { id: 358, name: 'minecraft:filled_map', itemId263: 1238, count: 1, damage: 0, nbt: { map_id: 7 } };
  const canonNbt = { name: 'filled_map', count: 1, nbt: { MapId: 9 } };
  ok('isFilledMapStack263 legacy 358', isFilledMapStack263(legacyMap) === true);
  ok('isFilledMapStack263 canonical 26.3 filled_map', isFilledMapStack263(canonMap) === true && isFilledMapStack263(canonNbt) === true);
  ok('isFilledMapStack263 rejects other items', isFilledMapStack263({ id: 1 }) === false && isFilledMapStack263({ name: 'paper', itemId263: 700 }) === false);
  const mi = frameMapInfo263({ item: legacyMap, rotation: 5 });
  ok('map in frame legacy map id + 90-degree steps', mi.isMap === true && mi.mapId === 5 && mi.rotationStep === 1 && mi.itemRotationStep === 5, JSON.stringify(mi));
  ok('map in frame canonical nbt map_id', frameMapInfo263({ item: canonMap, rotation: 2 }).mapId === 7 && frameMapInfo263({ item: canonMap, rotation: 2 }).rotationStep === 2);
  ok('map in frame canonical nbt MapId', frameMapInfo263(canonNbt).mapId === 9);
  ok('non-map frame item has 45-degree steps', frameMapInfo263({ item: { id: 1 }, rotation: 3 }).isMap === false && frameMapInfo263({ item: { id: 1 }, rotation: 3 }).rotationStep === 3);
  mgr.setMetadata(401, { 9: legacyMap, 10: 7 });
  const miEntity = frameMapInfo263(mgr.map.get(401));
  ok('frameMapInfo reads the entity stack/rotation', miEntity.isMap === true && miEntity.mapId === 5 && miEntity.rotationStep === 3 && miEntity.itemRotationStep === 7, JSON.stringify(miEntity));
  // legacy hangingBox export still works
  const hb = hangingBox(0, 0, 0, 0, 16, 16);
  ok('hangingBox export preserved for old paintings', Array.isArray(hb) && hb.length === 6 && near(hb[3] - hb[0], 1));
  ok('frameFromPacket263 fallback is item_frame', frameFromPacket263({ objectData: 0 }).glow === false && frameFromPacket263({ glow: true }).kind === 'glow_item_frame');
}

// ---- 5. display entities, interpolation and billboard -----------------------
{
  const g = makeGame();
  const mgr = new EntityManager(g);
  g.entities = mgr;
  const s = {
    sent: [], nextEid: 500, tickN: 0, displays: new Map(),
    send(p) { this.sent.push(p); },
    itemId263ForDrop(name) { const r = items18.find((x) => x && x.name === name); return r ? r.id : null; },
  };
  const rec = createDisplay263(s, 'item_display', 10, 64, 10, {
    transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    interpolation_duration: 10, start_interpolation: 0, billboard: 'vertical',
    item: { id: 'minecraft:diamond', count: 1 }, item_display: 'ground', teleport_duration: 3,
  });
  const spawn = s.sent[0];
  ok('item display spawn packet', spawn && spawn.name === 'spawn_entity_display' && spawn.displayType === 'item');
  ok('item display packet real 26.3 entity', spawn.entity263.id === 73 && spawn.entity263.name === 'item_display' && spawn.entity263.width === 0 && spawn.entity263.height === 0);
  const e = mgr.spawnDisplay(spawn);
  ok('client item display kind and data', e.kind === 'display' && e.displayType === 'item' && e.displayKind === 'item' && e.data.billboard === 'vertical');
  ok('client item display stores item and context', e.data.item && e.data.item.name === 'minecraft:diamond' && e.data.item_display === 'ground');
  ok('client item display stores transformation', nearArr(e.data.transformation.scale, [1, 1, 1]) && near(e.data.teleport_duration, 3));
  ok('display 0x0 entity dims with data width/height 0', e.width === 0 && e.height === 0 && e.entity263.id === 73);
  // spawn with /summon SNBT string
  const s2 = { sent: [], nextEid: 600, tickN: 5, displays: new Map(), send(p) { this.sent.push(p); } };
  const recText = createDisplay263(s2, 'text_display', 2, 65, 3, '{text:\'{"text":"Hello","extra":[{"text":" world"}]}\', billboard:center, background:287454020, text_opacity:128b, shadow:false, see_through:true, alignment:left, line_width:150}');
  const eText = mgr.spawnDisplay(s2.sent[0]);
  ok('text display SNBT spawn parsed', eText.kind === 'display' && eText.displayType === 'text' && eText.data.billboard === 'center');
  ok('text display plain text', displayPlainText263(eText) === 'Hello world', displayPlainText263(eText));
  ok('text display flags/alignment/background', eText.data.see_through === true && eText.data.shadow === false && eText.data.alignment === 'left' && eText.data.background === 287454020 && eText.data.text_opacity === 128 && eText.data.line_width === 150);
  ok('text display 26.3 entity id 135', eText.entity263.id === 135 && eText.entity263.name === 'text_display');
  // block display with real 26.3 block state
  const s3 = { sent: [], nextEid: 700, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); } };
  createDisplay263(s3, 'block_display', 0, 64, 0, '{block_state:"minecraft:oak_stairs[facing=east,half=top]", billboard:horizontal}');
  const eBlock = mgr.spawnDisplay(s3.sent[0]);
  ok('block display spawn kind and billboard', eBlock.displayType === 'block' && eBlock.data.billboard === 'horizontal' && eBlock.entity263.id === 15);
  ok('block display carries resolved 26.3 block state', eBlock.data.block_state && eBlock.data.block_state.name === 'minecraft:oak_stairs' && Number.isInteger(eBlock.data.block_state.state) && eBlock.data.block_state.state > 0, JSON.stringify(eBlock.data.block_state));
  ok('block display state id differs from air', eBlock.data.block_state.state !== recText.data.block_state);

  // display update + interpolation (translation, scale, quaternion, shadow)
  e.ticks = 20;
  s.tickN = 20;
  const recObject = s.displays.get(rec.eid);
  const upd = serverUpdateDisplay(s, rec.eid, {
    transformation: {
      translation: [2, 0, 0], scale: [2, 2, 2],
      left_rotation: [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)],
      right_rotation: [0, 0, 0, 1],
    },
    interpolation_duration: 10, start_interpolation: 0, shadow_radius: 1.0,
  });
  const pkt = s.sent.find((p) => p.name === 'display_update');
  ok('server display_update packet exists', !!pkt && pkt.entityId === rec.eid && pkt.data.transformation.translation[0] === 2 && recObject.data.interpolation_duration === 10);
  const before = sampleDisplayEntity263(e, 0, 20);
  ok('sample before update uses the old data', near(before.transformation.translation[0], 0) && near(before.transformation.scale[0], 1));
  e.ticks = 0; // client receives the update at its own tick 0
  mgr.updateDisplay(pkt);
  ok('update stores prevData and interpolation window', !!e.prevData && e.interpolationStartTick === 0 && e.data.interpolation_duration === 10 && e.displayUpdateCount === 1, JSON.stringify({ p: displayInterpolationProgress263(e, 0, 0), d: e.data.interpolation_duration, s: e.interpolationStartTick }));
  const mid = sampleDisplayEntity263(e, 0, 5);
  ok('translation interpolation midpoint', near(mid.transformation.translation[0], 1, 1e-4), String(mid.transformation.translation[0]));
  ok('scale interpolation midpoint', near(mid.transformation.scale[0], 1.5, 1e-4) && near(mid.transformation.scale[2], 1.5, 1e-4));
  ok('shadow radius interpolation midpoint', near(mid.shadow_radius, 0.5, 1e-4));
  const expectedQuat = [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)];
  ok('quaternion slerp midpoint (45 deg about Y)', nearArr(mid.transformation.left_rotation, expectedQuat, 1e-4), JSON.stringify(mid.transformation.left_rotation));
  ok('progress: start 0, mid 0.5, end 1', near(displayInterpolationProgress263(e, 0, 0), 0) && near(displayInterpolationProgress263(e, 5, 0), 0.5) && near(displayInterpolationProgress263(e, 10, 0), 1));
  ok('progress with partial tick', near(displayInterpolationProgress263(e, 4, 0.5), 0.45, 1e-9));
  const end = sampleDisplayEntity263(e, 0, 10);
  ok('sample at end returns target data', near(end.transformation.translation[0], 2) && near(end.transformation.scale[0], 2));
  // mock server update for a tick-driven client test
  const s4 = { sent: [], nextEid: 800, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); } };
  const rec4 = createDisplay263(s4, 'item_display', 0, 64, 0, '{interpolation_duration:4, teleport_duration:4}');
  const e4 = mgr.spawnDisplay(s4.sent[0]);
  s4.tickN = 0;
  serverUpdateDisplay(s4, rec4.eid, '{transformation:{translation:[4,0,0]}, interpolation_duration:4}');
  mgr.updateDisplay(s4.sent.find((p) => p.name === 'display_update'));
  ok('interpolation starts at client tick 0', e4.interpolationStartTick === 0 && e4.data.interpolation_duration === 4);
  tickNoSelf(mgr, 2);
  const after2 = sampleDisplayEntity263(e4, 0, e4.ticks);
  ok('two client ticks reach translation 2', near(after2.transformation.translation[0], 2, 1e-4), `${e4.ticks} ${after2.transformation.translation[0]}`);
  tickNoSelf(mgr, 2);
  ok('four client ticks finish interpolation and clear prevData', e4.prevData === null && near(e4.data.transformation.translation[0], 4));
  // display teleport_duration interpolation
  const s5 = { sent: [], nextEid: 900, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); } };
  const rec5 = createDisplay263(s5, 'item_display', 0, 64, 0, '{teleport_duration:4}');
  const e5 = mgr.spawnDisplay(s5.sent[0]);
  serverTeleportDisplay(s5, rec5.eid, 4, 64, 0, 0, 0);
  const tp = s5.sent.find((p) => p.name === 'entity_teleport');
  ok('display teleport packet has teleport_duration', tp && tp.teleport_duration === 4);
  e5.ticks = 0;
  mgr.teleport(tp);
  tickNoSelf(mgr, 2);
  ok('display teleport moves halfway after 2 of 4 ticks', near(e5.x, 2, 1e-4), `x=${e5.x} ticks=${e5.ticks}`);
  tickNoSelf(mgr, 2);
  ok('display teleport reaches the target and clears', near(e5.x, 4, 1e-4) && e5.displayTeleport263 === null, `x=${e5.x}`);

  // text interpolation (opacity/background) + interpolate helper
  const prevT = { ...eText.data, interpolation_duration: 10, text_opacity: 0, background: 0x00000000, shadow_radius: 0 };
  const nextT = { ...eText.data, interpolation_duration: 10, text_opacity: 200, background: 0xFFFFFFFF, shadow_radius: 2 };
  const midT = sampleDisplayEntity263({ data: nextT, prevData: prevT, interpolationStartTick: 0, ticks: 5 }, 0, 5);
  ok('text opacity/background interpolate over duration 10', midT.text_opacity === 100 && midT.background === 0x7F7F7F7F && near(midT.shadow_radius, 1), JSON.stringify({ o: midT.text_opacity, b: midT.background.toString(16), s: midT.shadow_radius }));
  const prevD = displayFromPacket263({ displayType: 'item', data: { interpolation_duration: 10 } }).data;
  const nextD = { ...prevD, transformation: { translation: [0, 0, 0], scale: [3, 3, 3], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] } };
  const halfD = sampleDisplayEntity263({ data: { ...nextD, interpolation_duration: 10 }, prevData: prevD, interpolationStartTick: 0, ticks: 5 }, 0, 5);
  ok('scale interpolates identity to 3 at half', nearArr(halfD.transformation.scale, [2, 2, 2]));

  // billboard modes
  const yaw90 = billboardRotation263('vertical', 90, 0);
  const pitch30 = billboardRotation263('horizontal', 0, 30);
  const center = billboardRotation263('center', 90, 30);
  ok('billboard fixed is identity', nearArr(billboardRotation263('fixed', 90, 45), [0, 0, 0, 1]));
  ok('billboard vertical is yaw only', nearArr(yaw90, [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)], 1e-5));
  ok('billboard horizontal is pitch only', nearArr(pitch30, [Math.sin(Math.PI / 12), 0, 0, Math.cos(Math.PI / 12)], 1e-5));
  const mul = (a, b) => {
    const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
    return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
  };
  ok('billboard center is yaw * pitch', nearArr(center, mul(yaw90, pitch30), 1e-5));
  ok('billboard numeric ids match 26.3 order', normalizeBillboard263(0) === 'fixed' && normalizeBillboard263(1) === 'vertical' && normalizeBillboard263(2) === 'horizontal' && normalizeBillboard263(3) === 'center' && normalizeBillboard263('bogus') === 'fixed');

  // transformation matrix T * Rl * S * Rr
  const m = displayTransformationMatrix263({ translation: [1, 2, 3], scale: [2, 2, 2], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] });
  ok('transformation matrix column-major translation and scale', m.length === 16 && nearArr([m[0], m[5], m[10], m[12], m[13], m[14], m[15]], [2, 2, 2, 1, 2, 3, 1]));
  const mRot = displayTransformationMatrix263({ translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)], right_rotation: [0, 0, 0, 1] });
  ok('transformation matrix 90 deg Y rotation maps X to -Z', near(mRot[0], 0) && near(mRot[2], -1, 1e-5) && near(mRot[8], 1, 1e-5), JSON.stringify([mRot[0], mRot[2], mRot[8]]));
  // display update on unknown entity is ignored
  ok('display update for unknown id returns null', mgr.updateDisplay({ entityId: 999999, data: {} }) === null);
  mgr.destroy([eText.id, eBlock.id, e.id]);
  ok('destroy removes display entities', !mgr.map.has(eText.id) && !mgr.map.has(eBlock.id) && !mgr.map.has(e.id));
}

// ---- 6. area effect cloud ---------------------------------------------------
{
  const { mgr } = makeManager();
  const c = createCloud263({ x: 4.5, y: 64.5, z: -1.5, radius: 3, color: 0x2e9b4a, duration: 600, waitTime: 10, reapplicationDelay: 20, radiusOnUse: -0.5, radiusPerTick: -3 / 600, potionDurationScale: 0.25, waiting: false });
  c.id = 1000;
  const p = serverCloudSpawnPacket(c);
  ok('cloud server packet has 26.3 entity 3', p.name === 'spawn_entity_cloud' && p.entity263.id === 3 && p.entity263.name === 'area_effect_cloud' && p.entity263.width === 6 && p.entity263.height === 0.5);
  const e = mgr.spawnCloud(p);
  ok('cloud spawns with kind cloud and real fields', e.kind === 'cloud' && e.typeName === 'Area Effect Cloud' && e.entity263.id === 3);
  ok('cloud radius/duration/wait/reapply from packet', e.r === 3 && e.radius === 3 && e.duration === 600 && e.waitTime === 10 && e.reapplicationDelay === 20 && e.radiusOnUse === -0.5 && near(e.radiusPerTick, -3 / 600, 1e-9) && e.potionDurationScale === 0.25);
  ok('cloud colour and position', e.color === 0x2e9b4a && e.x === 4.5 && e.y === 64.5 && e.z === -1.5);
  ok('cloud is not pickable and keeps 6x0.5 dims', e.pickable === false && e.width === 6 && e.height === 0.5);
  ok('cloud spawn registers in manager map', mgr.get(1000) === e);
  mgr.setMetadata(1000, { 8: 2.25 });
  ok('metadata 8 (radius) updates cloud radius', e.r === 2.25 && e.radius === 2.25);
  ok('cloud radius clamps to 0..32', cloudFromPacket263({ radius: 50 }).r === 32 && cloudFromPacket263({ radius: -3 }).r === 0);
  const defaults = cloudFromPacket263({ x: 0, y: 64, z: 0 });
  ok('missing cloud packet values use 26.3 defaults', defaults.entity263.id === 3 && defaults._unused === undefined && cloudFromPacket263({}).r === 3);
  mgr.destroy([1000]);
  ok('cloud destroy removes the entity', !mgr.map.has(1000));
}

// ---- 7. fishing bobber ------------------------------------------------------
{
  const { mgr } = makeManager();
  const p = serverBobberPacket(1100, 2.5, 62, 3.5, 7);
  ok('bobber server packet entity 160', p.entity263.id === 160 && p.entity263.name === 'fishing_bobber' && p.entity263.width === 0.25 && p.entity263.height === 0.25);
  const e = mgr.spawnObject(p);
  ok('bobber spawns as fishhook kind', e.kind === 'fishhook' && e.typeName === 'Fishing Float' && e.owner === 7 && e.ownerId === 7);
  ok('bobber 26.3 entity and dims', e.entity263.id === 160 && e.entityName263 === 'fishing_bobber' && e.width === 0.25 && e.height === 0.25);
  ok('bobber is not pickable', e.pickable === false);
  mgr.fishingCast = true;
  mgr.destroy([1100]);
  ok('bobber destroy clears fishingCast', mgr.fishingCast === false && !mgr.map.has(1100));
}

// ---- 8. leash knots and leash links -----------------------------------------
{
  const { g, mgr } = makeManager();
  g.entityId = 7;
  const kp = serverLeashKnotSpawnPacket({ eid: 1200, x: 4, y: 64, z: -2 });
  ok('leash knot packet entity 77 0.375x0.5', kp.type === 77 && kp.entity263.id === 77 && kp.entity263.width === 0.375 && kp.entity263.height === 0.5);
  const knot = mgr.spawnObject(kp);
  ok('leash knot spawns at block centre with 26.3 Y offset 0.375', knot.kind === 'leash' && knot.x === 4.5 && knot.y === 64.375 && knot.z === -1.5 && knot.width === 0.375 && knot.height === 0.5);
  ok('leash knot box and entity fields', nearArr(knot.box, [4.3125, 64.125, -1.6875, 4.6875, 64.625, -1.3125]) && knot.entity263.id === 77 && knot.entityName263 === 'leash_knot');
  const mob = mgr.spawnMob({ entityId: 1300, type: 54, x: 2.5, y: 64, z: 1.5, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} });
  mgr.setLeash(1300, 1);
  ok('wire holder 1 is the player entity id', mob.leashHolder === 7 && mob.leashHolderWire263 === 1);
  mgr.setLeash(1300, 1200);
  ok('wire holder knot id stored as the knot entity id', mob.leashHolder === 1200 && mob.leashHolderWire263 === 1200);
  mgr.setLeash(1300, { type: 'player' });
  ok('object player holder maps to the player id', mob.leashHolder === 7);
  mgr.setLeash(1300, { type: 'fence', x: 4, y: 64, z: -2 });
  ok('object fence holder resolves the knot entity', mob.leashHolder === 1200 && mob.leashHolderFence263 && mob.leashHolderFence263.x === 4);
  mgr.setLeash(1300, 0);
  ok('holder 0 clears the leash', mob.leashHolder === null && mob.leashHolderWire263 === null);
  mgr.setLeash(1300, { type: 'fence', x: 9, y: 64, z: 9 });
  ok('fence holder without a knot keeps fence pos and no holder id', mob.leashHolder === null && mob.leashHolderFence263.x === 9);
  mgr.setLeash(1300, 1200);
  mgr.destroy([1200]);
  ok('destroying the knot clears the mob leash holder', mob.leashHolder === null && !mgr.map.has(1200));
}

// ---- 9. paintings (51 variants + legacy packets) ----------------------------
{
  const { mgr } = makeManager();
  let good = 0;
  for (const v of PAINTING_VARIANTS263) {
    const p = serverPaintingSpawnPacket({ eid: 1400 + good, x: 5, y: 64, z: 7, facing: 0, variant: v.id, title: v.title, w: v.width, h: v.height });
    const e = mgr.spawnPainting(p);
    const reg = REG.get('painting');
    const cond = e.kind === 'painting' && e.variant === v.id && e.paintingWidth === v.width && e.paintingHeight === v.height &&
      e.width === 0.5 && e.height === 0.5 && e.entity263.id === reg.id && e.entity263.width === reg.width &&
      e.title === v.title && e.texture === v.texture && e.facing === 0 &&
      e.blockPos.x === p.location.x && e.blockPos.y === p.location.y && e.blockPos.z === p.location.z;
    if (cond) good++;
    else ok(`painting variant ${v.id} spawns`, false, JSON.stringify({ variant: e.variant, w: e.paintingWidth, h: e.paintingHeight, entity263: e.entity263 }));
  }
  ok('all 51 painting variants spawn with real 26.3 data', good === 51, String(good));
  ok('painting entity 94 0.5x0.5', OTHER_ENTITY_INFO263.painting.id === 94 && OTHER_ENTITY_INFO263.painting.width === 0.5);
  // legacy 1.8 painting packet (title only, no variant)
  const leg = mgr.spawnPainting({ entityId: 1500, title: 'Aztec2', location: { x: 0, y: 64, z: 0 }, direction: 2 });
  ok('legacy painting title resolves the 26.3 variant', leg.variant === 'aztec2' && leg.title === 'Aztec2' && leg.facing === 2);
  const leg2 = mgr.spawnPainting({ entityId: 1501, title: 'SkullAndRoses', location: { x: 0, y: 64, z: 0 }, direction: 0 });
  ok('legacy SkullAndRoses resolves skull_and_roses', leg2.variant === 'skull_and_roses' && leg2.paintingWidth === 2 && leg2.paintingHeight === 2);
  for (const title of ['Kebab', 'Aztec', 'Alban', 'Aztec2', 'Bomb', 'Plant', 'Wasteland', 'Pool', 'Courbet', 'Sea', 'Sunset', 'Creebet', 'Wanderer', 'Graham', 'Match', 'Bust', 'Stage', 'Void', 'SkullAndRoses', 'Wither', 'Fighters', 'Skeleton', 'DonkeyKong', 'Pointer', 'Pigscene', 'BurningSkull']) {
    const id = legacyPaintingVariantId263(title);
    ok(`legacy painting title ${title} -> ${id}`, !!paintingVariantInfo263(title) && paintingVariantInfo263(title).id === id && PAINTING_VARIANTS263.some((v) => v.id === id));
  }
  ok('painting title lookup works case-insensitively', paintingVariantInfo263('backyard').id === 'backyard' && paintingVariantInfo263('Kebab med tre pepperoni').id === 'kebab');
  ok('unknown painting falls back to kebab', paintingVariantInfo263('not_a_painting') === null && mgr.spawnPainting({ entityId: 1502, title: 'Nope', location: { x: 0, y: 64, z: 0 }, direction: 0 }).variant === 'kebab');
  ok('legacy painting id helper', legacyId('BurningSkull') === 'burning_skull' && legacyId('DonkeyKong') === 'donkey_kong' && legacyId('Aztec2') === 'aztec2');
}

// ---- 10. old packets still work alongside the new ones ----------------------
{
  const { mgr } = makeManager();
  const item = mgr.spawnObject({ name: 'spawn_entity', entityId: 1600, type: 2, x: 1, y: 64, z: 2, yaw: 0, pitch: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 } });
  ok('item entity still spawns', item.kind === 'item' && item.pickable === false && item.width === 0.25);
  const stand = mgr.spawnObject({ name: 'spawn_entity', entityId: 1601, type: 78, x: 1, y: 64, z: 2, yaw: 0, pitch: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
  ok('armor stand still spawns', stand.kind === 'armorstand' && stand.width === 0.5);
  const arrow = mgr.spawnObject({ name: 'spawn_entity', entityId: 1602, type: 60, x: 1, y: 65, z: 2, yaw: 0, pitch: 0, objectData: 0, velocity: { x: 8000, y: 0, z: 0 } });
  ok('arrow still spawns with velocity', arrow.kind === 'arrow' && arrow.motionX === 1);
  mgr.spawnXpOrb({ entityId: 1603, x: 0, y: 64, z: 0, count: 5 });
  const xp = mgr.get(1603);
  ok('xp orb still spawns', !!xp && xp.kind === 'xp' && xp.count === 5);
  ok('EntityManager still exposes detached helpers', typeof mgr.interp === 'function' && typeof mgr.riderPos === 'function' && typeof mgr.setLeash === 'function');
}

// ---- 11. Game.handlePacket dispatch for the new packet names ----------------
{
  const g = makeGame();
  const mgr = new EntityManager(g);
  g.entities = mgr;
  ok('EntityManager installs cloud/display packet handlers on the game',
    typeof g.on_spawn_entity_cloud === 'function' && typeof g.on_spawn_entity_display === 'function' && typeof g.on_display_update === 'function');
  const dispatch = (p) => { const h = g['on_' + p.name]; if (!h) throw new Error('no handler ' + p.name); h.call(g, p); };
  const c = createCloud263({ x: 1, y: 64, z: 1, radius: 3, duration: 600, waitTime: 10, reapplicationDelay: 20 });
  c.id = 1700;
  dispatch(serverCloudSpawnPacket(c));
  ok('spawn_entity_cloud dispatches to the entity manager', mgr.get(1700) && mgr.get(1700).kind === 'cloud');
  const s = { sent: [], nextEid: 1800, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); } };
  const rec = createDisplay263(s, 'item_display', 0, 64, 0, '{interpolation_duration:5}');
  dispatch(s.sent[0]);
  ok('spawn_entity_display dispatches to the entity manager', mgr.get(rec.eid) && mgr.get(rec.eid).kind === 'display');
  serverUpdateDisplay(s, rec.eid, '{transformation:{translation:[5,0,0]}, interpolation_duration:5}');
  const upd = s.sent.find((p) => p.name === 'display_update');
  mgr.get(rec.eid).ticks = 0;
  dispatch(upd);
  ok('display_update dispatches to the entity manager', mgr.get(rec.eid).displayUpdateCount === 1 && !!mgr.get(rec.eid).prevData);
  const mid = sampleDisplayEntity263(mgr.get(rec.eid), 0.5, 2);
  ok('dispatched display_update interpolates to half translation', near(mid.transformation.translation[0], 2.5, 1e-4), String(mid.transformation.translation[0]));
  g.on_entity_destroy = (p) => mgr.destroy(p.entityIds);
  dispatch({ name: 'entity_destroy', entityIds: [1700, rec.eid] });
  ok('entity_destroy dispatches for cloud and display', !mgr.map.has(1700) && !mgr.map.has(rec.eid));
}

console.log(`other-entities-client263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
