// Client wiring for the 26.3 "other entity" groups.
// Drives the real server spawn/update packets through EntityManager and the
// renderer's build path, and checks that the fields the renderer helpers read
// match the fields the entity handler stores (display interpolation clock,
// billboard, glow frames, map-in-frame, paintings, boats, carts, cloud,
// bobber, leash knot and link endpoints).
// Run: node tests/test-other-entities-client-wiring263.mjs
import fs from 'node:fs';
import { EntityManager, hangingBox } from '../app/js/game/entities.js';
import {
  convertDisplayStartTick263, displayFromPacket263, sampleDisplayEntity263,
  displayInterpolationProgress263, frameMapInfo263, isFilledMapStack263,
  normalizeLeashHolder263, frameDropInfo263, OTHER_ENTITY_INFO263,
} from '../app/js/game/other-entities263.js';
import * as OTHER from '../app/js/render/other-entities263.js';
import { EntityRenderer } from '../app/js/render/entity-renderer.js';
import * as M from '../app/js/render/entity-models.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { Node } from '../app/js/gfx/scene.js';
import { leashEndpoints } from '../app/js/render/leash.js';
import { BOATS263, boatSpawnPacket } from '../app/js/local/vanilla26/boats263.js';
import { CART_TYPES263, cartSpawnPacket } from '../app/js/local/vanilla26/minecarts263.js';
import {
  PAINTING_VARIANTS263, paintingSpawnPacket263, frameSpawnPacket263, frameHitbox263,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import { createCloud263, cloudSpawnPacket263 } from '../app/js/local/vanilla26/area-cloud263.js';
import { createDisplay263, updateDisplay263 as serverUpdateDisplay } from '../app/js/local/vanilla26/display263.js';
import { leashKnotSpawnPacket263 } from '../app/js/local/vanilla26/leash263.js';
import { fishingBobberPacket263 } from '../app/js/local/vanilla26/fishing263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { initIds263 } from '../app/js/world/ids263.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const nearArr = (a, b, eps = 1e-6) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => near(v, b[i], eps));
const texExists = (rel) => fs.existsSync(root + 'app/assets/minecraft/textures/' + rel);
const loadJson = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
// Real 26.3 registries so display block_state resolves like the browser.
initBlocks263(loadJson('app/data/mc263-blocks.json'));
initItems263(loadJson('app/data/mc263-items.json'));
initItemDefaults263(loadJson('app/data/mc263-item-defaults.json'));
initEntities263(loadJson('app/data/mc263-entities.json'));
initIds263({ blocks263: loadJson('app/data/mc263-blocks.json'), items263: loadJson('app/data/mc263-items.json'), entities263: loadJson('app/data/mc263-entities.json'), blocks18: loadJson('app/data/blocks.json'), items18: loadJson('app/data/items.json') });

// Real 26.3 extracted models (boat, minecart, leash knot) for the renderer build path.
const modelFile = 'app/assets/bundles/entity-models.json';
ok('entity model bundle exists', fs.existsSync(root + modelFile));
if (fs.existsSync(root + modelFile)) M.setJarModels(JSON.parse(fs.readFileSync(root + modelFile, 'utf8')));

const device = {
  createMesh() { return { stub: true }; }, destroyMesh() {}, updateMesh() {},
  createTexture() { return { stub: true }; },
};
setModelDevice(device);

function makeGame(ticks = 100) {
  const entityRoot = new Node();
  return {
    entityId: 7, username: 'Test', playerUuid: 'uuid', ticks,
    entityRenderer: { remove() {} },
    renderer: { entityRoot, camPos: [0, 70, 0] },
    device,
    assets: {
      texture(name) { return { name, stub: true }; },
      modelStore: { bakeVariant() { return null; } },
      atlas: { entries: new Map() },
    },
    itemRenderer: { blockMesh() { return { stub: true }; }, objectFor() { return null; }, modelFor() { return { layers: [] }; } },
    items: { maps: new Map(), potionColor() { return 0; } },
    settings: {}, particles: {}, sound: {},
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, width: 0.6, height: 1.8, onGround: true },
    inventory: { held: () => null, armor: [null, null, null, null] },
    effects: new Map(), interaction: {}, selfMetadata: {}, hurtTime: 0,
    hud: { lines: [], addChat() {} },
    world: { getState() { return 0; } },
  };
}
function makeManager(ticks = 100) {
  const g = makeGame(ticks);
  const mgr = new EntityManager(g);
  g.entities = mgr;
  mgr.updateSelf = () => {};
  mgr._minecartSounds = () => {};
  mgr._collidePlayerWithLiving = () => {};
  return { g, mgr };
}
function makeRenderer(g) {
  const r = Object.create(EntityRenderer.prototype);
  r.game = g; r.r = g.renderer; r.device = g.device; r.group = g.renderer.entityRoot;
  r.visuals = new Map(); r.skins = new Map(); r.meshCache = new Map();
  r.atlasTex = null; r.noBatch = true;
  r.effects = { remove() {}, update() {} };
  r.resolve = (t) => (typeof t === 'function' ? t() : g.assets.texture(t));
  g.entityRenderer = r;
  return r;
}
function build(r, e, name) {
  let v = null, err = null;
  try { v = r._build(e); } catch (ex) { err = ex; }
  ok(`renderer builds ${name} without throwing`, !err, err && err.message);
  return v;
}

// ---- 1. boats and chest boats: all 22 real types ----------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  const s = { itemId263ForDrop() { return null; } };
  let good = 0;
  for (let i = 0; i < 22; i++) {
    const p = boatSpawnPacket(s, 2000 + i, { x: 1.5, y: 64, z: 2.5, yaw: 30, typeIndex: i });
    const e = mgr.spawnObject(p);
    const info = BOATS263[i];
    const vis = OTHER.boatVisualInfo(e);
    const v = build(r, e, `boat ${info.entityName}`);
    const cond = e.kind === 'boat' && e.boatIndex === i && e.boatType === info.wood &&
      e.chest === !!info.chest && e.isChestBoat === !!info.chest &&
      near(e.width, 1.375) && near(e.height, 0.5625) &&
      vis.index === i && vis.wood === info.wood && vis.chest === !!info.chest &&
      vis.index * 2 + (vis.chest ? 1 : 0) === i * 2 + (info.chest ? 1 : 0) &&
      texExists(vis.texture) && texExists(vis.chestTexture) &&
      v && v.kind === 'boat' && v.boatInfo && v.boatInfo.index === i;
    if (cond) good++;
    else ok(`boat ${i} ${info.entityName} wiring`, false, JSON.stringify({ kind: e.kind, type: e.boatType, chest: e.chest, vis }));
  }
  ok('all 22 boat/chest-boat types spawn and build with matching renderer info', good === 22, String(good));
  ok('chest boats carry the chest flag into the renderer', OTHER.boatVisualInfo(mgr.map.get(2001)).chest === true &&
    OTHER.boatVisualInfo(mgr.map.get(2000)).chest === false);
  ok('boat entity dims match the spawn packet 26.3 entity', mgr.map.get(2000).entity263.width === 1.375 && mgr.map.get(2000).entity263.height === 0.5625);
}

// ---- 2. minecarts: all 7 kinds ----------------------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  let good = 0;
  for (let t = 0; t < 7; t++) {
    const p = cartSpawnPacket(2100 + t, { type: t, x: 0.5, y: 64, z: 0.5, yaw: 0 });
    const e = mgr.spawnObject(p);
    const def = CART_TYPES263[t];
    const v = build(r, e, `cart ${def.kind}`);
    const cell = OTHER.cartDisplayCell(e);
    const cond = e.kind === 'minecart' && e.cartType === t && e.cartKind === def.kind &&
      e.cartHasChest === (t === 1) && e.cartHasHopper === (t === 5) &&
      near(e.width, 0.98) && near(e.height, 0.7) &&
      OTHER.cartTypeOf(e) === t && (t === 0 ? cell === null : cell !== null) &&
      v && v.kind === 'minecart';
    if (cond) good++;
    else ok(`cart ${t} ${def.kind} wiring`, false, JSON.stringify({ kind: e.kind, cartType: e.cartType, cartKind: e.cartKind, cell }));
  }
  ok('all 7 minecart kinds spawn and build with matching content cells', good === 7, String(good));
  ok('minecart 26.3 dims and kind names on entities', mgr.map.get(2106).cartKind === 'command_block_minecart' &&
    mgr.map.get(2106).entity263.name === 'command_block_minecart' && mgr.map.get(2106).width === 0.98);
}

// ---- 3. item frames and glow item frames ------------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  const items18 = JSON.parse(fs.readFileSync(root + 'app/data/items.json', 'utf8'));
  const legacyMapRow = 358;
  for (const [kind, facing, glow] of [['item_frame', 1, false], ['glow_item_frame', 2, true]]) {
    const fr = { eid: 2200 + (glow ? 1 : 0), x: 10, y: 64, z: -5, facing, kind };
    const spawn = frameSpawnPacket263(fr);
    const e = mgr.spawnObject(spawn);
    const hit = frameHitbox263(fr);
    const v = build(r, e, kind);
    ok(`${kind} spawns with glow=${glow} and frame kind`, e.kind === 'itemframe' && e.glow === glow && e.frameKind === kind && e.entity263.id === (glow ? 61 : 74));
    ok(`${kind} renderer glow helper`, OTHER.frameGlow(e) === glow && OTHER.frameGlow({ frameKind: kind, kind: 'itemframe' }) === glow);
    const plan = OTHER.frameBakePlan(OTHER.frameGlow(e), false);
    ok(`${kind} bake plan picks the 26.3 model`, plan.modelName === (glow ? 'glow_item_frame' : 'item_frame') && plan.fallbackModelName === 'item_frame' && v.kind === 'itemframe');
    ok(`${kind} hitbox matches server 26.3 hitbox`, nearArr(e.box, [hit.minX, hit.minY, hit.minZ, hit.maxX, hit.maxY, hit.maxZ], 1e-9),
      JSON.stringify({ box: e.box, hit }));
    ok(`${kind} drop info uses the real 26.3 item`, frameDropInfo263(e).itemName === kind &&
      frameDropInfo263(e).rowId === (glow ? 6249 : 389) && frameDropInfo263(e).itemId263 === (glow ? 1376 : 1375));
    // map in frame: legacy 1.8 filled_map (row 358) and canonical 26.3 filled_map
    mgr.setMetadata(e.id, { 9: { id: legacyMapRow, count: 1, damage: 3, name: 'filled_map' }, 10: 5 });
    const legClient = frameMapInfo263(e);
    const legRender = OTHER.frameMapInfo(e);
    ok(`${kind} legacy filled_map 358 in frame (map id from damage, rotation % 4)`,
      legClient.isMap && legClient.mapId === 3 && legClient.rotationStep === 1 &&
      legRender.isMap && legRender.mapId === 3 && legRender.rotationStep === 1,
      JSON.stringify({ legClient, legRender }));
    mgr.setMetadata(e.id, { 9: { id: 6100, count: 1, damage: 0, name: 'minecraft:filled_map', itemId263: 1238, nbt: { MapId: 7 } }, 10: 6 });
    const canClient = frameMapInfo263(e);
    const canRender = OTHER.frameMapInfo(e);
    ok(`${kind} canonical 26.3 filled_map in frame (NBT MapId, rotation % 4)`,
      canClient.isMap && canClient.mapId === 7 && canClient.rotationStep === 2 &&
      canRender.isMap && canRender.mapId === 7 && canRender.rotationStep === 2,
      JSON.stringify({ canClient, canRender }));
    ok(`${kind} plain item keeps 45-degree rotation steps`, (() => {
      mgr.setMetadata(e.id, { 9: { id: 1, damage: 0, count: 1 }, 10: 3 });
      const a = frameMapInfo263(e), b = OTHER.frameMapInfo(e);
      return !a.isMap && a.rotationStep === 3 && !b.isMap && b.rotationStep === 3 && b.mapId === undefined;
    })());
    // component-style map id and snbt-style typed value both resolve
    ok(`${kind} map id from components and typed NBT values`, (() => {
      const comp = { id: 6100, name: 'minecraft:filled_map', nbt: { components: { 'minecraft:map_id': { map_id: 11 } } } };
      const typed = { id: 6100, name: 'minecraft:filled_map', nbt: { MapId: { t: 3, v: 12 } } };
      return frameMapInfo263(comp).mapId === 11 && OTHER.frameMapInfo(comp).mapId === 11 &&
        frameMapInfo263(typed).mapId === 12 && OTHER.frameMapInfo(typed).mapId === 12;
    })());
  }
  ok('glow frame ui metadata keeps item and rotation', (() => {
    const e = mgr.map.get(2201);
    return e && e.item && e.item.count === 1 && (e.rotation | 0) === 3;
  })());
}

// ---- 4. paintings: all 51 real 26.3 variants --------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  let good = 0;
  for (let i = 0; i < PAINTING_VARIANTS263.length; i++) {
    const v = PAINTING_VARIANTS263[i];
    const facing = i % 4;
    const p = paintingSpawnPacket263({ eid: 2300 + i, x: 0, y: 64, z: 0, facing, variant: v.id, title: v.title, w: v.width, h: v.height });
    const e = mgr.spawnPainting(p);
    const box = hangingBox(p.location.x, p.location.y, p.location.z, facing, v.wPx, v.hPx);
    const vis = build(r, e, `painting ${v.id}`);
    const rv = OTHER.paintingVariantFor(e);
    const sz = OTHER.paintingSize263(rv);
    const cond = e.kind === 'painting' && e.variant === v.id && near(e.paintingWidth, v.width) &&
      near(e.paintingHeight, v.height) && e.texture === v.texture && e.facing === facing &&
      nearArr(e.box, box, 1e-9) && rv.id === v.id && sz.width === v.width && sz.height === v.height &&
      OTHER.paintingTexturePath(rv) === 'painting/' + v.id + '.png' &&
      texExists(OTHER.paintingTexturePath(rv)) && vis && vis.kind === 'painting' &&
      near(e.width, v.width) && near(e.height, v.height);
    if (cond) good++;
    else ok(`painting ${v.id} wiring`, false, JSON.stringify({ variant: e.variant, rv: rv.id, box: e.box, want: box }));
  }
  ok('all 51 painting variants spawn, box and build with matching renderer data', good === 51, String(good));
  ok('painting back texture path is painting/back.png and exists', OTHER.paintingBackTexturePath() === 'painting/back.png' && texExists('painting/back.png'));
}

// ---- 5. display entities: packet -> client -> renderer clock and billboard ---
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  // helper conversion: server interpolationStart tick maps to the client tick at receipt
  {
    const c = convertDisplayStartTick263({ interpolationStart: 777, data: { start_interpolation: 3 } }, 40, 5);
    ok('start tick conversion: renderer clock and per-entity clock', c.serverStart === 777 && c.startInterpolation === 3 && c.renderStart === 40 && c.interpolationStartTick === 8, JSON.stringify(c));
    const info = displayFromPacket263({ displayType: 'text', data: { start_interpolation: 4 }, interpolationStart: 70 }, 0, 30);
    ok('displayFromPacket263 converts spawn start ticks', info.interpStart === 30 && info.interpolationStartTick === 4 && info.displayServerInterpolationStart === 70, JSON.stringify({ a: info.interpStart, b: info.interpolationStartTick, c: info.displayServerInterpolationStart }));
  }
  const s = { sent: [], nextEid: 900, tickN: 500, displays: new Map(), send(p) { this.sent.push(p); } };
  const rec = createDisplay263(s, 'item_display', 3, 64, -2, {
    transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] },
    interpolation_duration: 10, start_interpolation: 0, billboard: 'center',
    item: { id: 'minecraft:diamond', count: 1 }, item_display: 'fixed',
  });
  const spawnPkt = s.sent[0];
  const e = mgr.spawnDisplay(spawnPkt);
  const v = build(r, e, 'item_display');
  ok('item_display spawns as kind display and builds', e.kind === 'display' && e.displayType === 'item' && v && v.kind === 'display');
  ok('item_display renderer kind and billboard read client fields', OTHER.displayKindOf(e) === 'item' && OTHER.normalizeBillboard(e.data.billboard) === 'center');
  ok('display spawn stores the renderer clock (game.ticks) and the entity clock',
    e.interpStart === 100 && e.interpolationStartTick === 0 && e.displayServerInterpolationStart === null,
    JSON.stringify({ interpStart: e.interpStart, startTick: e.interpolationStartTick, server: e.displayServerInterpolationStart }));

  // Advance both clocks like the game loop: game.ticks and e.ticks move together.
  g.ticks = 120; e.ticks = 20; s.tickN = 520;
  serverUpdateDisplay(s, rec.eid, {
    transformation: { translation: [4, 0, 0], scale: [2, 2, 2], left_rotation: [0, Math.sin(Math.PI / 4), 0, Math.cos(Math.PI / 4)], right_rotation: [0, 0, 0, 1] },
    interpolation_duration: 10, start_interpolation: 2,
  });
  const upd = s.sent.find((p) => p.name === 'display_update');
  ok('server display_update carries the server tick and start delay', upd && upd.interpolationStart === 520 && upd.data.start_interpolation === 2 && upd.data.interpolation_duration === 10);
  const before = OTHER.sampleDisplayData(e, g.ticks, 0);
  ok('renderer samples old data before update', near(before.transformation.translation[0], 0) && near(before.transformation.scale[0], 1));
  mgr.updateDisplay(upd);
  ok('client update maps the server tick to the client tick clock',
    e.interpStart === 120 && e.interpolationStartTick === 22 && e.displayServerInterpolationStart === 520 && e.displayUpdateCount === 1 && !!e.prevData,
    JSON.stringify({ interpStart: e.interpStart, startTick: e.interpolationStartTick, server: e.displayServerInterpolationStart }));
  ok('renderer interpolation starts after start_interpolation delay (no double add)',
    OTHER.displayInterpStartOf(e) === 120 && OTHER.displayInterpProgress(e, 122, 0) === 0 &&
    near(OTHER.displayInterpProgress(e, 125, 0), 0.3), String(OTHER.displayInterpProgress(e, 125, 0)));
  // Midpoint: renderer path (game.ticks 127) and client helper path (e.ticks 27) agree.
  const midRender = OTHER.sampleDisplayData(e, 127, 0);
  const midClient = sampleDisplayEntity263(e, 0, 27);
  ok('renderer midpoint translation/scale/quaternion', nearArr(midRender.transformation.translation, [2, 0, 0], 1e-6) &&
    nearArr(midRender.transformation.scale, [1.5, 1.5, 1.5], 1e-6) &&
    near(Math.abs(midRender.transformation.left_rotation[1]), Math.sin(Math.PI / 8), 1e-6), JSON.stringify(midRender.transformation));
  ok('renderer and entity-clock sample agree at the midpoint', nearArr(midClient.transformation.translation, midRender.transformation.translation, 1e-9) &&
    nearArr(midClient.transformation.scale, midRender.transformation.scale, 1e-9));
  ok('client progress matches renderer progress', near(displayInterpolationProgress263(e, 27, 0), OTHER.displayInterpProgress(e, 127, 0), 1e-9) &&
    near(displayInterpolationProgress263(e, 27, 0.5), OTHER.displayInterpProgress(e, 127, 0.5), 1e-9));
  ok('renderer at end returns target data', near(OTHER.sampleDisplayData(e, 132, 0).transformation.translation[0], 4) &&
    OTHER.displayInterpProgress(e, 132, 0) === 1);
  // Tick loop clears prevData on the per-entity clock when interpolation ends.
  // mgr.tick() increments e.ticks first, so set the clock one lower than the checked value.
  e.ticks = 30; g.ticks = 130; mgr.tick();
  ok('prevData kept one tick before the end', e.ticks === 31 && !!e.prevData);
  e.ticks = 31; g.ticks = 131; mgr.tick();
  ok('tick loop clears prevData when the interpolation ends', e.ticks === 32 && e.prevData === null && near(OTHER.sampleDisplayData(e, 999, 0).transformation.translation[0], 4));
  // update after prevData cleared: prev is the current target data, new interpolation starts on the new clock
  g.ticks = 150; e.ticks = 50; s.tickN = 550;
  serverUpdateDisplay(s, rec.eid, { transformation: { translation: [8, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] }, interpolation_duration: 4, start_interpolation: 0 });
  mgr.updateDisplay(s.sent.filter((p) => p.name === 'display_update').pop());
  ok('second update restarts interpolation on the current client tick', e.interpStart === 150 && e.interpolationStartTick === 50 &&
    near(OTHER.sampleDisplayData(e, 152, 0).transformation.translation[0], 6, 1e-6) &&
    near(sampleDisplayEntity263(e, 0, 52).transformation.translation[0], 6, 1e-6),
    JSON.stringify({ start: e.interpStart, t: OTHER.sampleDisplayData(e, 152, 0).transformation.translation[0] }));
  // billboard modes on the renderer path
  for (const mode of ['fixed', 'vertical', 'horizontal', 'center']) {
    const data = { ...OTHER.displayDataOf(e), billboard: mode };
    const m = OTHER.displayRenderMatrix(data, 45, -20, 10, 5);
    ok(`display render matrix finite for billboard ${mode}`, m.length === 16 && m.every(Number.isFinite));
  }

  // text and block displays
  const s2 = { sent: [], nextEid: 950, tickN: 10, displays: new Map(), send(p) { this.sent.push(p); } };
  createDisplay263(s2, 'text_display', 1, 65, 1, '{text:\'{"text":"Hello","extra":[{"text":" world"}]}\', billboard:vertical, background:1073741824, text_opacity:128b, shadow:true, alignment:center, line_width:150}');
  const textTick = g.ticks;
  const eText = mgr.spawnDisplay(s2.sent[0]);
  const vt = build(r, eText, 'text_display');
  ok('text_display spawns, builds and exposes text to renderer helpers',
    eText.kind === 'display' && eText.displayType === 'text' && vt.kind === 'display' &&
    OTHER.displayKindOf(eText) === 'text' && OTHER.displayTextString(eText.data) === 'Hello world' &&
    OTHER.wrapDisplayText(eText.data, (s) => s.length * 6).length >= 1 && OTHER.displayTextStyle(eText.data).opacity === 128 &&
    eText.interpStart === textTick && eText.entity263.id === 135, JSON.stringify({ start: eText.interpStart, textTick, id: eText.entity263.id }));
  ok('text display render matrix and billboard', (() => {
    const m = OTHER.displayRenderMatrix(OTHER.displayDataOf(eText), 30, 10, 0, 0);
    return m.length === 16 && m.every(Number.isFinite) && !nearArr(m, OTHER.transformMatrix({}), 1e-6);
  })());
  const s3 = { sent: [], nextEid: 960, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); } };
  createDisplay263(s3, 'block_display', 0, 64, 0, '{block_state:"minecraft:oak_stairs[facing=east,half=top]", billboard:horizontal}');
  const blockTick = g.ticks;
  const eBlock = mgr.spawnDisplay(s3.sent[0]);
  const vb = build(r, eBlock, 'block_display');
  ok('block_display spawns, builds and exposes the 26.3 block state to renderer helpers',
    eBlock.kind === 'display' && eBlock.displayType === 'block' && vb.kind === 'display' &&
    OTHER.displayKindOf(eBlock) === 'block' && OTHER.displayBlockState(eBlock.data).name === 'minecraft:oak_stairs' &&
    eBlock.entity263.id === 15 && eBlock.data.billboard === 'horizontal' && eBlock.interpStart === blockTick,
    JSON.stringify({ kind: eBlock.kind, dt: eBlock.displayType, vk: vb && vb.kind, dk: OTHER.displayKindOf(eBlock), bs: OTHER.displayBlockState(eBlock.data), id: eBlock.entity263.id, b: eBlock.data.billboard, start: eBlock.interpStart }));
  // Renderer per-frame display path (item/block/text) must not throw on client fields.
  for (const [name, ent, vis, pos] of [
    ['item_display', e, v, { x: e.x, y: e.y, z: e.z, yaw: 0, pitch: 0 }],
    ['text_display', eText, vt, { x: eText.x, y: eText.y, z: eText.z, yaw: 0, pitch: 0 }],
    ['block_display', eBlock, vb, { x: eBlock.x, y: eBlock.y, z: eBlock.z, yaw: 0, pitch: 0 }],
  ]) {
    let err = null;
    try { r._renderDisplay(ent, vis, pos, 0.5); } catch (ex) { err = ex; }
    ok(`renderer renders ${name} content without throwing`, !err, err && err.message);
  }
  ok('display render sets the transform matrix from the shared matrix helper',
    v.transform.matrix && v.transform.matrix.length === 16 && v.transform.matrix.every(Number.isFinite));
  mgr.destroy([eText.id, eBlock.id]);
  ok('destroy removes displays', !mgr.map.has(eText.id) && !mgr.map.has(eBlock.id));
}

// ---- 6. area effect cloud ---------------------------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  const c = createCloud263({ x: 4.5, y: 64.5, z: -1.5, radius: 3, color: 0x2e9b4a, duration: 600, waitTime: 10, reapplicationDelay: 20, radiusOnUse: -0.5, radiusPerTick: -0.005, potionDurationScale: 0.25, waiting: false });
  c.id = 1000;
  const e = mgr.spawnCloud(cloudSpawnPacket263(c));
  const v = build(r, e, 'area_effect_cloud');
  ok('cloud spawns with kind cloud, 26.3 fields and safe renderer build', e.kind === 'cloud' && v.kind === 'cloud' &&
    OTHER.cloudKindOf(e) === 'cloud' && e.entity263.id === 3 && e.r === 3 && e.duration === 600 && e.waitTime === 10 &&
    e.entityName263 === 'area_effect_cloud' && e.name263 === 'minecraft:area_effect_cloud');
  mgr.setMetadata(1000, { 8: 2.25 });
  ok('cloud metadata radius update (index 8) reaches the renderer state', e.r === 2.25 && e.radius === 2.25 && OTHER.cloudKindOf(e) === 'cloud');
  mgr.destroy([1000]);
  ok('cloud destroy removes the entity', !mgr.map.has(1000));
}

// ---- 7. fishing bobber ------------------------------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  const p = fishingBobberPacket263(1100, 2.5, 62, 3.5, 7);
  const e = mgr.spawnObject(p);
  const v = build(r, e, 'fishing_bobber');
  ok('bobber spawns as fishhook kind and builds', e.kind === 'fishhook' && v.kind === 'fishhook' &&
    e.owner === 7 && e.width === 0.25 && e.height === 0.25 && e.entity263.id === 160 && e.entityName263 === 'fishing_bobber');
  ok('bobber entity is not pickable', e.pickable === false);
  mgr.fishingCast = true;
  mgr.destroy([1100]);
  ok('bobber destroy clears fishingCast', mgr.fishingCast === false && !mgr.map.has(1100));
}

// ---- 8. leash knot and leash link endpoints --------------------------------
{
  const { g, mgr } = makeManager(100);
  const r = makeRenderer(g);
  const mob = mgr.spawnMob({ entityId: 1300, type: 54, x: 2.5, y: 64, z: 1.5, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} });
  // Fence holder arrives before its knot (save load order): the link resolves when the knot spawns.
  mgr.setLeash(1300, { type: 'fence', x: 4, y: 64, z: -2 });
  ok('fence holder before knot keeps the fence position', mob.leashHolder === null && mob.leashHolderFence263 && mob.leashHolderFence263.x === 4);
  const kp = leashKnotSpawnPacket263({ eid: 1200, x: 4, y: 64, z: -2 });
  const knot = mgr.spawnObject(kp);
  const v = build(r, knot, 'leash_knot');
  ok('leash knot spawns as kind leash with 26.3 id 77 and dims 0.375x0.5',
    knot.kind === 'leash' && v.kind === 'leash' && knot.width === 0.375 && knot.height === 0.5 &&
    knot.entity263.id === 77 && knot.entityName263 === 'leash_knot' && knot.x === 4.5 && knot.y === 64.375 && knot.z === -1.5 &&
    nearArr(knot.box, [4.3125, 64.125, -1.6875, 4.6875, 64.625, -1.3125]), JSON.stringify(knot.box));
  ok('leash knot texture exists for the renderer', texExists(OTHER.leashKnotTexturePath()));
  ok('mob link resolves to the knot that spawned after the holder', mob.leashHolder === 1200 && mob.leashHolderWire263 === 1200);
  const rope = leashEndpoints(mob, knot, 0);
  ok('leash link endpoints are finite for mob -> knot', rope.start.every(Number.isFinite) && rope.end.every(Number.isFinite) &&
    rope.end[0] > 3.5 && rope.end[0] < 5.5 && rope.end[1] > 63 && rope.end[1] < 65, JSON.stringify(rope));
  mgr.setLeash(1300, 1);
  ok('wire holder 1 maps to the local player id (link endpoint)', mob.leashHolder === 7 && mob.leashHolderWire263 === 1);
  const norm = normalizeLeashHolder263({ type: 'player' }, 7);
  ok('player holder normalises to the player id', norm.holder === 7 && norm.fence === null);
  const ropeP = leashEndpoints(mob, { ...g.player, kind: 'player', prevX: 0, prevY: 64, prevZ: 0 }, 0);
  ok('leash link endpoints are finite for mob -> player', ropeP.start.every(Number.isFinite) && ropeP.end.every(Number.isFinite));
  mgr.setLeash(1300, 1200);
  ok('isInteractive routes lead and shears to the knot, not other items', mgr.isInteractive(knot, { id: 420 }) &&
    mgr.isInteractive(knot, { id: 359 }) && mgr.isInteractive(knot, { name: 'lead', itemId263: 1412 }) &&
    !mgr.isInteractive(knot, { id: 1 }) && mgr.isInteractive(mob, { name: 'lead', itemId263: 1412 }));
  mgr.destroy([1200]);
  ok('destroying the knot clears the mob link', mob.leashHolder === null && mob.leashHolderWire263 === null && !mgr.map.has(1200));
  ok('OTHER leash knot dims match the client table', OTHER_ENTITY_INFO263.leash_knot.id === 77 && OTHER_ENTITY_INFO263.leash_knot.width === 0.375 && OTHER_ENTITY_INFO263.leash_knot.height === 0.5);
}

// ---- 9. renderer coverage of every item-3 client kind ----------------------
{
  const src = fs.readFileSync(root + 'app/js/render/entity-renderer.js', 'utf8');
  for (const needle of [
    "case 'boat': case 'minecart':", "case 'painting':", "case 'itemframe':",
    "case 'display': case 'item_display': case 'block_display': case 'text_display':",
    "case 'area_cloud': case 'cloud': case 'area_effect_cloud':", "case 'fishhook':", "case 'leash':",
    "case 'boat': case 'minecart': this._renderVehicle", "case 'itemframe': this._renderFrame", "case 'leash':",
  ]) ok(`renderer source handles ${needle}`, src.includes(needle));
  ok('renderer reads interpStart through the shared helper', src.includes('OTHER.sampleDisplayData(e, tick, partial)') &&
    src.includes('OTHER.displayRenderMatrix(data, camYaw, camPitch, entYaw, entPitch)'));
  ok('renderer uses the shared map-in-frame helper', src.includes('OTHER.frameMapInfo(e)') && src.includes('OTHER.frameGlow(e)'));
}

console.log(`other-entities-client-wiring263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
