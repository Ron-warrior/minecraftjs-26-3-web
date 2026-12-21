// Client render consumption for real 26.3 entity metadata.
// Feeds real 26.3 indices/serializer values through the client EntityManager
// and checks that the entity renderer changes its visible state or geometry:
// flags (on-fire, sneak, sprint, invisible, glow, fall-flying), pose, baby,
// custom name, sheep wool, wolf collar/health, slime size, creeper swell and
// charge, enderman carried block/scream, villager profession overlay, weapon
// use and main hand, armor stand poses/flags, item frames, paintings, displays
// (transform/interpolation/billboard/brightness/item/block/text), boats
// (hurt wobble/paddles), minecart display block/offset, fishing bobber bite,
// area cloud radius/colour/waiting, leash knot.
// Run: node tests/test-entity-metadata-render263.mjs
import fs from 'node:fs';
import { EntityManager } from '../app/js/game/entities.js';
import { metadataEntityName263 } from '../app/js/game/other-entities263.js';
import { entityMetaIndex263, POSE263 } from '../app/js/world/entityMetadata263.js';
import * as OTHER from '../app/js/render/other-entities263.js';
import { EntityRenderer } from '../app/js/render/entity-renderer.js';
import * as M from '../app/js/render/entity-models.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { Node } from '../app/js/gfx/scene.js';
import { EntityFire } from '../app/js/render/entity-fire.js';
import { SWIM_POSE } from '../app/js/game/swim-pose.js';
import { wolfTailAngle, wolfCollarColor } from '../app/js/render/wolf-collar.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initBlocks263, getBlock263ByName } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { initIds263, cellFromState263 } from '../app/js/world/ids263.js';
import { boatSpawnPacket } from '../app/js/local/vanilla26/boats263.js';
import { cartSpawnPacket } from '../app/js/local/vanilla26/minecarts263.js';
import { fishingBobberPacket263 } from '../app/js/local/vanilla26/fishing263.js';
import { createCloud263, cloudSpawnPacket263 } from '../app/js/local/vanilla26/area-cloud263.js';
import { createDisplay263 } from '../app/js/local/vanilla26/display263.js';
import { frameSpawnPacket263, paintingSpawnPacket263 } from '../app/js/local/vanilla26/frames-paintings263.js';
import { leashKnotSpawnPacket263 } from '../app/js/local/vanilla26/leash263.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++; failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const items18 = load('app/data/items.json');

// Real 26.3 and 1.8 registries for block state ids, item stacks, displays.
initBlocks(load('app/data/blocks.json'));
initBlocks263(load('app/data/mc263-blocks.json'));
initItems263(load('app/data/mc263-items.json'));
initItemDefaults263(load('app/data/mc263-item-defaults.json'));
initEntities263(load('app/data/mc263-entities.json'));
initIds263({
  blocks263: load('app/data/mc263-blocks.json'), items263: load('app/data/mc263-items.json'),
  entities263: load('app/data/mc263-entities.json'), blocks18: load('app/data/blocks.json'), items18,
});
M.setJarModels(load('app/assets/bundles/entity-models.json'));

const device = {
  width: 800, height: 600, white: { stub: true },
  createMesh() { return { stub: true }; }, destroyMesh() {},
  updateMesh() {}, createTexture() { return { stub: true }; }, updateTexture() {},
};
setModelDevice(device);

function makeGame(ticks = 100) {
  const entityRoot = new Node();
  return {
    entityId: 7, username: 'Test', playerUuid: 'uuid', ticks,
    eaglerTextures: { request() { return { path: 'entity/steve.png', slim: false, texture: null }; } },
    entityRenderer: { remove() {} },
    renderer: { entityRoot, camPos: [0, 70, 0], extraDraws: [] },
    device,
    assets: {
      texture(name) { return { name, stub: true }; },
      modelStore: { bakeVariant() { return { fake: 1 }; } },
      atlas: { entries: new Map() },
      atlasTexture: { stub: true },
    },
    itemRenderer: {
      blockMesh() { return { stub: true }; },
      objectFor() { return { model: { display: { thirdperson: {} } }, obj: new Node(), gui3d: false }; },
      modelFor() { return { layers: [] }; },
    },
    items: { maps: new Map(), potionColor() { return 0; }, isEnchanted() { return false; } },
    settings: {}, particles: {}, sound: {},
    player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, width: 0.6, height: 1.8, onGround: true },
    inventory: { held() { return null; }, armor: [null, null, null, null] },
    effects: new Map(), interaction: {}, selfMetadata: {}, hurtTime: 0,
    world: { getState() { return 0; }, getSkyLight() { return 15; }, getBlockLight() { return 15; } },
    scoreboard: { players: new Map() },
    gui: {
      font: {
        width(s) { return String(s).length * 6; },
        layout(text, x, y, color, shadow, alpha) {
          return { quads: [{ tex: null, x0: x, y0: y, x1: x + String(text).length * 6, y1: y + 8, u0: 0, v0: 0, u1: 1, v1: 1, color: [1, 1, 1, alpha === undefined ? 1 : alpha] }] };
        },
      },
      white: { stub: true },
    },
    hud: { lines: [], addChat() {} },
    eyePosition() { return [0, 65.62, 0]; },
    lookVector() { return [0, 0, -1]; },
  };
}
function makeManager(ticks = 100) {
  const g = makeGame(ticks);
  const mgr = new EntityManager(g);
  g.entities = mgr;
  const r = Object.create(EntityRenderer.prototype);
  r.game = g; r.r = g.renderer; r.device = g.device; r.group = g.renderer.entityRoot;
  r.visuals = new Map(); r.skins = new Map(); r.meshCache = new Map();
  r.atlasTex = () => g.assets.texture('atlas'); r.noBatch = true; r.glints = [];
  r.effects = { update() {}, reset() {}, remove() {} };
  r.resolve = (t) => (typeof t === 'function' ? t() : g.assets.texture(t));
  g.entityRenderer = r;
  return { g, mgr, r };
}
function spawnMob(mgr, type, name263, metadata = {}, extra = {}) {
  return mgr.spawnMob({
    entityId: extra.entityId || 100 + type, type, name263, x: 1, y: 64, z: 2, yaw: 0, pitch: 0, headPitch: 0,
    velocity: { x: 0, y: 0, z: 0 }, metadata, ...extra,
  });
}
// Apply metadata using the real 26.3 field alias for that entity class.
function setField(mgr, e, field, value) {
  const idx = entityMetaIndex263(metadataEntityName263(e), field);
  if (idx < 0) { ok(`field ${field} exists on ${metadataEntityName263(e)}`, false); return -1; }
  mgr.setMetadata(e.id, { [idx]: value });
  return idx;
}
function renderLiving(r, e, v, partial = 0) {
  r._renderLiving(e, v, { x: e.x, y: e.y, z: e.z }, partial);
  return v;
}

// ---- 1. shared flags: sneak, sprint, invisible, glowing, fall-flying, on-fire
{
  const { g, mgr, r } = makeManager();
  const e = spawnMob(mgr, 54, 'zombie', { 0: 0 });
  const v = r._build(e);
  renderLiving(r, e, v);
  ok('zombie builds and renders with real metadata', v.kind === 'living' && v.kind === 'living');
  ok('default body is visible and upright', v.bodyDrawables.every((d) => d.visible) && near(v.modelGroup.rotation.x, 0));

  setField(mgr, e, 'shared_flags', 2);
  ok('DATA_SHARED_FLAGS bit 1 sets sneaking', e.sneaking === true && e.sprinting === false);
  renderLiving(r, e, v);
  ok('sneaking crouches the body (ModelBiped body.rx = 0.5)', near(v.model.parts.body.rx, 0.5, 1e-6));

  setField(mgr, e, 'shared_flags', 8);
  ok('DATA_SHARED_FLAGS bit 3 sets sprinting', e.sprinting === true && e.sneaking === false);
  renderLiving(r, e, v);
  ok('standing pose returns when sneaking clears', near(v.model.parts.body.rx, 0, 1e-6));
  const particlesSrc = fs.readFileSync(root + 'app/js/render/particles.js', 'utf8');
  ok('sprinting drives Render.spawnSprintParticle particles', /if \(!e \|\| !e\.sprinting/.test(particlesSrc));

  setField(mgr, e, 'shared_flags', 32);
  ok('DATA_SHARED_FLAGS bit 5 sets invisible', e.invisible === true);
  renderLiving(r, e, v);
  ok('invisible hides every body drawable', v.bodyDrawables.length > 0 && v.bodyDrawables.every((d) => !d.visible));

  setField(mgr, e, 'shared_flags', 64);
  ok('DATA_SHARED_FLAGS bit 6 sets glowing', e.glowing === true && e.invisible === false);
  renderLiving(r, e, v);
  ok('glowing turns on the outline mask (v.glow.on)', v.glow && v.glow.on === true && v.bodyDrawables.every((d) => d.visible));

  setField(mgr, e, 'shared_flags', 32 | 64);
  renderLiving(r, e, v);
  ok('invisible + glowing draws no outline mask', v.glow && v.glow.on === false);

  setField(mgr, e, 'shared_flags', 128);
  ok('DATA_SHARED_FLAGS bit 7 sets fall-flying', e.fallFlying === true && e.invisible === false);
  renderLiving(r, e, v);
  ok('fall-flying lays the model forward', near(v.modelGroup.rotation.x, -Math.PI / 2 * 0.85, 1e-6) && v.modelGroup.position.y > -1.5078125);

  setField(mgr, e, 'shared_flags', 0);
  renderLiving(r, e, v);
  ok('clearing flags restores upright, visible body', near(v.modelGroup.rotation.x, 0) && near(v.modelGroup.position.y, -1.5078125, 1e-6) && v.bodyDrawables.every((d) => d.visible));

  setField(mgr, e, 'shared_flags', 1);
  ok('DATA_SHARED_FLAGS bit 0 sets on-fire', e.onFire === true);
  // EntityFire draws the flame overlay for onFire entities.
  const fireGame = {
    device: { createMesh() { return { stub: true }; }, updateMesh() { fireUpdates++; }, destroyMesh() {} },
    renderer: { extraDraws: [] }, settings: {}, assets: { atlasTexture: {}, atlas: { entries: new Map() } },
  };
  let fireUpdates = 0;
  const atlas = fireGame.assets.atlas.entries;
  const uv = { uv: [0, 0, 1, 1] };
  atlas.set('block/fire_0', uv); atlas.set('block/fire_1', uv);
  const fire = new EntityFire(fireGame);
  const burn = { kind: 'mob', type: 54, onFire: true, width: 0.6, height: 1.8 };
  fire.update([{ e: burn, p: { x: 0, y: 64, z: 0 } }], 0);
  const burningQuads = fire.count;
  fire.update([{ e: { ...burn, onFire: false }, p: { x: 0, y: 64, z: 0 } }], 0);
  ok('on-fire metadata draws flame quads, not on-fire draws none', burningQuads > 0 && fire.count === 0 && fireUpdates >= 2);
}

// ---- 2. custom name and visibility -----------------------------------------
{
  const { g, mgr, r } = makeManager();
  const e = spawnMob(mgr, 92, 'cow', { 2: 'Maggie', 3: true });
  ok('custom name OPTIONAL_COMPONENT decodes to plain text', e.customName === 'Maggie' && e.nameVisible === true);
  const v = r._build(e);
  renderLiving(r, e, v);
  ok('visible custom name builds and shows the name tag', v.tag && v.tag.visible === true && v.tagText === 'Maggie');
  setField(mgr, e, 'custom_name_visible', false);
  renderLiving(r, e, v);
  ok('custom name visible false hides the tag', v.tag.visible === false);
  setField(mgr, e, 'custom_name_visible', true);
  setField(mgr, e, 'custom_name', null);
  ok('clearing custom name clears the decoded text', e.customName === null);
  renderLiving(r, e, v);
  ok('cleared custom name hides the tag', v.tag.visible === false);
}

// ---- 3. pose (swimming, sleeping) and baby scale ---------------------------
{
  const { g, mgr, r } = makeManager();
  const e = spawnMob(mgr, 54, 'zombie', { 0: 0 });
  const v = r._build(e);
  setField(mgr, e, 'pose', POSE263.SWIMMING);
  ok('DATA_POSE swimming ordinal decodes', e.pose === 'swimming' && e.pose263 === POSE263.SWIMMING && e.swimming === true);
  renderLiving(r, e, v);
  ok('mob swimming pose lays the model flat', near(v.modelGroup.rotation.x, SWIM_POSE.modelPitch, 1e-6) && near(v.modelGroup.position.y, -1.5078125 + SWIM_POSE.modelY, 1e-6));
  setField(mgr, e, 'pose', POSE263.STANDING);
  renderLiving(r, e, v);
  ok('standing pose resets model rotation and height', near(v.modelGroup.rotation.x, 0, 1e-6) && near(v.modelGroup.position.y, -1.5078125, 1e-6));

  mgr.setMetadata(e.id, { [entityMetaIndex263('zombie', 'pose')]: POSE263.SLEEPING, [entityMetaIndex263('zombie', 'sleeping_pos')]: { x: 1, y: 64, z: 2 } });
  ok('sleeping pose + sleeping_pos decode', e.sleeping === true && e.bedPos && e.bedPos.x === 1);
  renderLiving(r, e, v);
  ok('sleeping renderer builds the bed rotation matrix', !!v.yawGroup.matrix);
  setField(mgr, e, 'pose', POSE263.STANDING);
  ok('standing pose clears sleeping', e.sleeping === false);

  // baby flag
  const baby = spawnMob(mgr, 91, 'sheep', { 16: true });
  const vb = r._build(baby);
  renderLiving(r, baby, vb);
  const adult = spawnMob(mgr, 91, 'sheep', { 16: false });
  const va = r._build(adult);
  renderLiving(r, adult, va);
  ok('DATA_BABY true halves the model scale', baby.child === true && near(Math.abs(vb.scaleGroup.scale.x), 0.5, 1e-6) && near(Math.abs(va.scaleGroup.scale.x), 1, 1e-6));
}

// ---- 4. sheep wool colour and sheared state ---------------------------------
{
  const { mgr, r } = makeManager();
  const e = spawnMob(mgr, 91, 'sheep', { 18: 0 });
  const v = r._build(e);
  renderLiving(r, e, v);
  ok('sheep default wool is visible and white', v.wool && v.wool.obj.visible === true && near(v.wool.mat.params.p[0], 1) && near(v.wool.mat.params.p[1], 1));
  mgr.setMetadata(e.id, { 18: 14 });
  ok('DATA_WOOL_ID colour 14 decodes to fleece 14, not sheared', e.fleece === 14 && e.sheared === false);
  renderLiving(r, e, v);
  ok('red wool tints the sheep wool layer', near(v.wool.mat.params.p[0], 0.6, 1e-6) && near(v.wool.mat.params.p[1], 0.2, 1e-6) && near(v.wool.mat.params.p[2], 0.2, 1e-6));
  mgr.setMetadata(e.id, { 18: 14 | 16 });
  ok('DATA_WOOL_ID sheared bit decodes', e.fleece === 14 && e.sheared === true);
  renderLiving(r, e, v);
  ok('sheared hides the wool layer', v.wool.obj.visible === false);
}

// ---- 5. wolf collar colour, tamed flag and health tail ---------------------
{
  const { mgr, r } = makeManager(100);
  const e = spawnMob(mgr, 95, 'wolf', { 18: 4, 21: 14, 9: 20 });
  ok('wolf flags bit 2 tames and collar 14 decodes', e.tamed === true && e.collar === 14);
  const v = r._build(e);
  renderLiving(r, e, v);
  const expected = wolfCollarColor(e);
  ok('tamed wolf shows the collar layer with the dye colour', v.wolfCollar.obj.visible === true &&
    near(v.wolfCollar.mat.params.p[0], expected[0], 1e-6) && near(v.wolfCollar.mat.params.p[1], expected[1], 1e-6) && near(v.wolfCollar.mat.params.p[2], expected[2], 1e-6));
  setField(mgr, e, 'health', 4);
  ok('DATA_HEALTH FLOAT updates wolf health', near(e.wolfHealth, 4, 1e-6) && near(e.health, 4, 1e-6));
  ok('low wolf health changes the tail angle', !near(wolfTailAngle(e), wolfTailAngle({ ...e, wolfHealth: 20 }), 1e-6));
  setField(mgr, e, 'DATA_FLAGS_ID', 0);
  ok('wolf untamed clears tamed', e.tamed === false);
  renderLiving(r, e, v);
  ok('untamed wolf hides the collar layer', v.wolfCollar.obj.visible === false);
}

// ---- 6. slime size and creeper swell / charge ------------------------------
{
  const { mgr, r } = makeManager();
  const slime = spawnMob(mgr, 55, 'slime', { 18: 3 });
  ok('slime ID_SIZE 3 decodes to size 3', slime.size === 3 && near(slime.width, 0.51000005 * 3, 1e-6));
  const vs = r._build(slime);
  renderLiving(r, slime, vs);
  ok('slime size scales the model x3', near(vs.scaleGroup.scale.x, -3, 1e-5) && near(vs.scaleGroup.scale.y, -3, 1e-5));
  mgr.setMetadata(slime.id, { 18: 1 });
  renderLiving(r, slime, vs);
  ok('slime size 1 scales the model x1', near(vs.scaleGroup.scale.x, -1, 1e-5));

  const creeper = spawnMob(mgr, 50, 'creeper', { 16: 20, 17: true });
  ok('creeper swell 20 and powered decode', creeper.creeperState === 20 && creeper.powered === true);
  const vc = r._build(creeper);
  for (let i = 0; i < 40; i++) renderLiving(r, creeper, vc);
  const swellScale = Math.abs(vc.scaleGroup.scale.x);
  ok('creeper swell expands the model and flashes', swellScale > 1.05 && creeper.swell > 19 && vc.flash > 0);
  ok('powered creeper shows the charge layer', vc.charge && vc.charge.obj.visible === true);
  mgr.setMetadata(creeper.id, { 16: -1, 17: false });
  ok('clearing powered/swell decodes', creeper.powered === false && creeper.creeperState === -1);
  for (let i = 0; i < 20; i++) renderLiving(r, creeper, vc);
  ok('creeper swell shrinks and charge hides', creeper.swell < 12 && vc.charge.obj.visible === false);
}

// ---- 7. enderman carried block and screaming --------------------------------
{
  const { g, mgr, r } = makeManager();
  const e = spawnMob(mgr, 58, 'enderman', { 16: null, 17: false });
  const v = r._build(e);
  renderLiving(r, e, v);
  ok('enderman without carry state has no carried block', e.carried === 0 && v.carriedHolder.visible === false && v.carriedHolder.children.length === 0);
  const headStill = v.model.parts.head.py;
  mgr.setMetadata(e.id, { 16: 1, 17: true });
  ok('DATA_CARRY_STATE block state id decodes and sets creepy', e.carried === 1 && e.screaming === true);
  renderLiving(r, e, v);
  ok('carried state adds a visible block model in front of the enderman', v.carriedHolder.visible === true && v.carriedHolder.children.length === 1 &&
    v.carriedHolder.children[0].drawables.length === 1 && near(v.carriedHolder.children[0].scale.x, 0.5));
  ok('screaming lowers the enderman head pose', v.model.parts.head.py < headStill - 1);
  setField(mgr, e, 'creepy', false);
  mgr.setMetadata(e.id, { 16: null });
  renderLiving(r, e, v);
  ok('clearing carry state removes the block', e.carried === 0 && v.carriedHolder.visible === false && v.carriedHolder.children.length === 0);
  ok('carriedBlockCell263 maps real state id 1 to stone cell', OTHER.carriedBlockCell263(1) === cellFromState263(1) && OTHER.carriedBlockCell263(0) === null && OTHER.carriedBlockCell263(null) === null);
}

// ---- 8. villager profession overlay -----------------------------------------
{
  const { mgr, r } = makeManager();
  const e = spawnMob(mgr, 120, 'villager', { 19: { type: 1, profession: 5, level: 2 } });
  ok('villager DATA_VILLAGER_DATA decodes registry profession, level, type', e.villagerProfessionName === 'farmer' && e.villagerLevel === 2 && e.villagerType === 1);
  const v = r._build(e);
  renderLiving(r, e, v);
  ok('villager profession overlay layer shows farmer texture', v.villagerProfLayer && v.villagerProfLayer.obj.visible === true && v.villagerProfLayer.mat.tex === 'entity/villager/profession/farmer.png');
  mgr.setMetadata(e.id, { 19: { type: 2, profession: 9, level: 3 } });
  ok('villager data update sets librarian level 3', e.villagerProfessionName === 'librarian' && e.villagerLevel === 3 && e.villagerType === 2);
  renderLiving(r, e, v);
  ok('profession overlay swaps to librarian texture', v.villagerProfLayer.mat.tex === 'entity/villager/profession/librarian.png');
}

// ---- 9. player hand state, held item use and main hand ----------------------
{
  const { mgr, r } = makeManager();
  mgr.spawnPlayer({ entityId: 301, playerUUID: '00000000-0000-0000-0000-000000000001', x: 0, y: 64, z: 0, yaw: 0, pitch: 0, currentItem: 0, metadata: { 0: 0, 15: 1 } });
  const e = mgr.get(301);
  const v = r._build(e);
  mgr.setEquipment(301, 0, { id: 261, count: 1, damage: 0, nbt: null }); // bow
  renderLiving(r, e, v);
  const idleRightArmRx = v.model.parts.rightArm.rx;
  const idleRightArmRy = v.model.parts.rightArm.ry;
  ok('player main hand RIGHT default decodes and holds the item on the right arm', e.mainHand === 1 && v.itemHolderR.children.length === 1 && v.itemHolderL.children.length === 0 && near(v.heldT1.position.x, -0.0625));

  setField(mgr, e, 'living_entity_flags', 1);
  ok('DATA_LIVING_ENTITY_FLAGS IS_USING sets usingItem', e.usingItem === true && e.offHand === false);
  renderLiving(r, e, v);
  ok('using a bow changes both arm poses (aimedBow)', !near(v.model.parts.rightArm.rx, idleRightArmRx, 1e-6) && !near(v.model.parts.rightArm.ry, idleRightArmRy, 1e-6));
  setField(mgr, e, 'living_entity_flags', 2 | 4);
  ok('living flag bits 1/2 decode off-hand use and spin attack', e.offHand === true && e.spinAttack === true && e.usingItem === false);
  renderLiving(r, e, v);
  ok('clearing the use flag returns the idle arm pose', near(v.model.parts.rightArm.rx, idleRightArmRx, 1e-6) && near(v.model.parts.rightArm.ry, idleRightArmRy, 1e-6));

  setField(mgr, e, 'living_entity_flags', 0);
  renderLiving(r, e, v);
  const idleLeftArmRx = v.model.parts.leftArm.rx;
  setField(mgr, e, 'player_main_hand', 0);
  ok('DATA_PLAYER_MAIN_HAND 0 = LEFT decodes', e.mainHand === 0);
  renderLiving(r, e, v);
  ok('left main hand moves the held item to the left arm', v.itemHolderL.children.length === 1 && v.itemHolderR.children.length === 0 && near(v.heldT1.position.x, 0.0625));
  ok('left main hand changes the left arm pose', !near(v.model.parts.leftArm.rx, idleLeftArmRx, 1e-6));
  setField(mgr, e, 'player_main_hand', 1);
  renderLiving(r, e, v);
  ok('right main hand moves the item back to the right arm', v.itemHolderR.children.length === 1 && v.itemHolderL.children.length === 0);
}

// ---- 10. armor stand flags and poses ----------------------------------------
{
  const { mgr, r } = makeManager();
  const e = mgr.spawnObject({ entityId: 303, type: 78, x: 0, y: 64, z: 0, yaw: 0, pitch: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} });
  mgr.setMetadata(e.id, { 15: 4 | 8, 16: { x: 0.5, y: 0, z: 0.25 }, 17: { x: -0.25, y: 0, z: 0 } });
  ok('armor stand client flags + ROTATIONS poses decode', e.armorFlags === 12 && e.armorPose.head[0] === 0.5 && e.armorPose.head[2] === 0.25 && e.armorPose.body[0] === -0.25);
  const v = r._build(e);
  renderLiving(r, e, v);
  const D = Math.PI / 180;
  ok('ShowArms shows both arms, NoBasePlate hides the base', v.model.parts.leftArm.visible === true && v.model.parts.rightArm.visible === true && v.model.parts.base.visible === false);
  ok('head and body ROTATIONS poses reach the armor stand model', near(v.model.parts.head.rx, 0.5 * D, 1e-6) && near(v.model.parts.head.rz, 0.25 * D, 1e-6) && near(v.model.parts.body.rx, -0.25 * D, 1e-6));
  mgr.setMetadata(e.id, { 15: 0 });
  ok('armor stand flags cleared decode', e.armorFlags === 0);
  renderLiving(r, e, v);
  ok('cleared flags hide arms and show the base plate', v.model.parts.leftArm.visible === false && v.model.parts.rightArm.visible === false && v.model.parts.base.visible === true);
}

// ---- 11. item frame direction, item, rotation and glow frame ----------------
{
  const { mgr, r } = makeManager();
  const fr = { eid: 304, x: 3, y: 64, z: 5, facing: 0, kind: 'item_frame', item: null, rotation: 0 };
  const spawn = frameSpawnPacket263(fr, 304);
  const e = mgr.spawnObject(spawn);
  const v = r._build(e);
  r._renderFrame(e, v);
  ok('empty item frame renders no item', v.itemGroup.children.length === 0 && e.kind === 'itemframe');
  mgr.setMetadata(e.id, { 9: { id: 264, count: 1, damage: 0, nbt: null }, 10: 5 });
  ok('DATA_ITEM 9 and DATA_ROTATION 10 decode on the frame', e.item && e.item.id === 264 && e.rotation === 5);
  r._renderFrame(e, v);
  const h1 = v.itemGroup.children[0];
  ok('frame item rotation 5 = 225 degrees from ROTATION metadata', h1 && near(h1.rotation.z, 5 * Math.PI / 4, 1e-6) && h1.position.z === 0.4375);
  const boxSouth = e.box.slice();
  setField(mgr, e, 'rotation', 2);
  r._renderFrame(e, v);
  ok('ROTATION 2 = 90 degrees rotates the frame item', near(v.itemGroup.children[0].rotation.z, 2 * Math.PI / 4, 1e-6));
  setField(mgr, e, 'direction', 2); // north
  ok('DATA_DIRECTION 2 = north updates facing 2', e.itemFrameDirection263 === 2 && e.facing === 2);
  ok('direction change rebuilds the frame picking box', e.box.some((x, i) => Math.abs(x - boxSouth[i]) > 1e-6));
  r._renderFrame(e, v);
  ok('north frame rotates 180 degrees', near(v.root.rotation.y, 0, 1e-6));
  setField(mgr, e, 'item', null);
  r._renderFrame(e, v);
  ok('clearing DATA_ITEM 9 removes the frame item', v.itemGroup.children.length === 0 && e.item === null);
  // glow frame uses the same indices and the glow material
  const gs = frameSpawnPacket263({ ...fr, eid: 305, kind: 'glow_item_frame', glow: true, facing: 3 }, 305);
  const ge = mgr.spawnObject(gs);
  const gv = r._build(ge);
  r._renderFrame(ge, gv);
  ok('glow item frame metadata 8 direction 5/east maps to facing 3', ge.glow === true && ge.paintingDirection263 === undefined && ge.itemFrameDirection263 === 5 && ge.facing === 3 && gv.frameMat !== gv.atlasMat);
}

// ---- 12. painting variant and direction -------------------------------------
{
  const { mgr, r } = makeManager();
  const p = paintingSpawnPacket263({ eid: 306, x: 0, y: 64, z: 0, facing: 0, variant: 'kebab', title: 'Kebab' });
  const e = mgr.spawnPainting(p);
  ok('painting spawns with real variant kebab', e.kind === 'painting' && e.variant === 'kebab');
  const v1 = r._build(e);
  r._renderPainting(e, v1);
  setField(mgr, e, 'painting_variant', 'skull_and_roses');
  ok('DATA_PAINTING_VARIANT_ID string decodes to the real variant', e.variant === 'skull_and_roses' && e.paintingVariant263 === 'skull_and_roses');
  const v2 = r._build(e);
  r._renderPainting(e, v2);
  ok('painting variant changes texture and tile size', v2.variant.id !== v1.variant.id && OTHER.paintingTexturePath(v2.variant) === 'painting/skull_and_roses.png' && v2.wPx !== v1.wPx);
  const rotSouth = v2.root.rotation.y;
  setField(mgr, e, 'direction', 5); // east
  ok('DATA_DIRECTION 5 = east maps to facing 3', e.paintingDirection263 === 5 && e.facing === 3);
  r._renderPainting(e, v2);
  ok('painting direction rotates the rendered painting', !near(v2.root.rotation.y, rotSouth, 1e-6));
  const src = fs.readFileSync(root + 'app/js/render/entity-renderer.js', 'utf8');
  ok('render loop rebuilds a painting when its variant changes', src.includes('OTHER.paintingVariantFor(e).id !== v.variant.id'));
}

// ---- 13. display entities: transform, interpolation, billboard, brightness, item/block/text
{
  const { g, mgr, r } = makeManager(100);
  const makeServer = (extra = {}) => ({
    sent: [], nextEid: 1000, tickN: 0, displays: new Map(), send(p) { this.sent.push(p); },
    itemId263ForDrop(name) { const row = items18.find((x) => x && x.name === String(name).replace(/^minecraft:/, '')); return row ? row.id : null; },
    ...extra,
  });
  // text display
  const s = makeServer();
  createDisplay263(s, 'text_display', 0, 64, 0, { text: 'Hello', billboard: 'fixed', interpolation_duration: 0 });
  const e = mgr.spawnDisplay(s.sent[0]);
  const v = r._build(e);
  r._renderDisplay(e, v, { x: 0, y: 64, z: 0 }, 0);
  const key0 = v.contentKey;
  ok('text display spawn builds text content', e.displayType === 'text' && typeof key0 === 'string' && key0.includes('Hello'));
  // real metadata 11 translation, 12 scale, 16 brightness, 23 text, 25 background
  mgr.setMetadata(e.id, {
    [entityMetaIndex263('text_display', 'translation')]: { x: 1, y: 2, z: 3 },
    [entityMetaIndex263('text_display', 'scale')]: { x: 2, y: 2, z: 2 },
    [entityMetaIndex263('text_display', 'brightness')]: (2 << 4) | (5 << 20),
    [entityMetaIndex263('text_display', 'text')]: 'Changed text',
    [entityMetaIndex263('text_display', 'background')]: 0x20304050,
  });
  ok('display VECTOR3 translation/scale metadata decode', near(e.data.transformation.translation[0], 1) && near(e.data.transformation.translation[1], 2) && near(e.data.transformation.translation[2], 3) && near(e.data.transformation.scale[0], 2));
  ok('display brightness/text/background metadata decode', e.data.brightness && e.data.brightness.sky === 5 && e.data.brightness.block === 2 && OTHER.displayTextString(e.data) === 'Changed text' && e.data.background === 0x20304050);
  r._renderDisplay(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('display transform matrix uses metadata translation', near(v.transform.matrix[12], 1) && near(v.transform.matrix[13], 2) && near(v.transform.matrix[14], 3));
  ok('display text metadata rebuilds content text', v.contentKey !== key0 && v.contentKey.includes('Changed text') && v.textHolder && v.textMats.length > 0);
  ok('display brightness override dims the text material tint', near(v.textMats[0].params[0], 5 / 15, 1e-6) && near(v.textMats[0].params[1], 5 / 15, 1e-6));
  const fixedMatrix = Array.from(v.transform.matrix);
  setField(mgr, e, 'billboard', 1); // vertical
  ok('display billboard metadata decodes to vertical', e.data.billboard === 'vertical');
  g.player.yaw = 30;
  r._renderDisplay(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('billboard vertical rotates the rendered display with the camera yaw', Array.from(v.transform.matrix).some((x, i) => Math.abs(x - fixedMatrix[i]) > 1e-6));
  const fixedData = { ...e.data, billboard: 'fixed' };
  const vertData = e.data;
  ok('billboards produce different render matrices', OTHER.displayRenderMatrix(fixedData, 35, 10, 0, 0)[0] !== OTHER.displayRenderMatrix(vertData, 35, 10, 0, 0)[0] ||
    OTHER.displayRenderMatrix(fixedData, 35, 10, 0, 0)[8] !== OTHER.displayRenderMatrix(vertData, 35, 10, 0, 0)[8]);

  // item display: item stack metadata 23 + interpolation
  const si = makeServer({ nextEid: 1100 });
  createDisplay263(si, 'item_display', 0, 64, 0, { item: { name: 'minecraft:diamond', count: 1 }, interpolation_duration: 0 });
  const ie = mgr.spawnDisplay(si.sent[0]);
  const iv = r._build(ie);
  r._renderDisplay(ie, iv, { x: 0, y: 64, z: 0 }, 0);
  const itemKey0 = iv.contentKey;
  ok('item display starts with its diamond stack', ie.displayType === 'item' && iv.content.children.length === 1 && typeof itemKey0 === 'string');
  mgr.setMetadata(ie.id, { [entityMetaIndex263('item_display', 'item_stack')]: { id: 264, count: 2, damage: 0, nbt: null, name: 'minecraft:diamond' } });
  ok('item display DATA_ITEM_STACK metadata updates the stack', ie.data.item && ie.data.item.id === 264 && ie.data.item.count === 2);
  r._renderDisplay(ie, iv, { x: 0, y: 64, z: 0 }, 0);
  ok('item display content rebuilds for the new stack', iv.contentKey !== itemKey0 && iv.contentKey.includes('264:'));
  // interpolation: new translation over 10 ticks
  g.ticks = 100; ie.ticks = 20;
  mgr.setMetadata(ie.id, { [entityMetaIndex263('item_display', 'transformation_interpolation_duration')]: 10 });
  mgr.setMetadata(ie.id, { [entityMetaIndex263('item_display', 'translation')]: { x: 4, y: 0, z: 0 } });
  ok('display metadata update starts interpolation (prevData set, duration 10)', !!ie.prevData && ie.data.interpolation_duration === 10);
  const start = OTHER.displayInterpStartOf(ie) + (ie.data.start_interpolation | 0);
  const mid = OTHER.sampleDisplayData(ie, start + 5, 0);
  const end = OTHER.sampleDisplayData(ie, start + 10, 0);
  ok('metadata-driven display interpolation samples halfway at mid-duration', near(mid.transformation.translation[0], 2, 1e-3) && near(end.transformation.translation[0], 4, 1e-3) && near(ie.prevData.transformation.translation[0], 0, 1e-3));
  g.ticks = start + 5;
  r._renderDisplay(ie, iv, { x: 0, y: 64, z: 0 }, 0);
  ok('renderer uses the interpolated translation mid-way', near(iv.transform.matrix[12], 2, 1e-3));

  // block display: DATA_BLOCK_STATE 23 global state id
  const sb = makeServer({ nextEid: 1200 });
  createDisplay263(sb, 'block_display', 0, 64, 0, {});
  const be = mgr.spawnDisplay(sb.sent[0]);
  const bv = r._build(be);
  r._renderDisplay(be, bv, { x: 0, y: 64, z: 0 }, 0);
  const blockKey0 = bv.contentKey;
  const stoneState = getBlock263ByName('stone').defaultState;
  const planksState = getBlock263ByName('oak_planks').defaultState;
  mgr.setMetadata(be.id, { [entityMetaIndex263('block_display', 'block_state')]: stoneState });
  ok('block display DATA_BLOCK_STATE state id decodes', be.data.block_state && be.data.block_state.state === stoneState);
  r._renderDisplay(be, bv, { x: 0, y: 64, z: 0 }, 0);
  const stoneKey = bv.contentKey;
  ok('block display renders a block cell for the metadata state', stoneKey !== blockKey0 && stoneKey === 'b:' + cellFromState263(stoneState) && bv.content.children.length === 1);
  mgr.setMetadata(be.id, { [entityMetaIndex263('block_display', 'block_state')]: planksState });
  r._renderDisplay(be, bv, { x: 0, y: 64, z: 0 }, 0);
  ok('changing block display state rebuilds a different cell', bv.contentKey === 'b:' + cellFromState263(planksState) && bv.contentKey !== stoneKey);
}

// ---- 14. boats: hurt wobble, paddles, bubble time ---------------------------
{
  const { mgr, r } = makeManager();
  const s = { itemId263ForDrop() { return null; } };
  const bp = boatSpawnPacket(s, 401, { x: 0, y: 64, z: 0, yaw: 0, typeIndex: 0 });
  const e = mgr.spawnObject({ ...bp, metadata: { 8: 2, 9: 1, 10: 5, 11: true, 12: false, 13: 60 } });
  ok('boat metadata 8..13 decodes', e.timeSinceHit === 2 && e.forwardDirection === 1 && near(e.damageTaken, 5) && e.leftPaddle === true && e.rightPaddle === false && e.waterLevel263 === 60 && e.bubbleTime263 === 60);
  const v = r._build(e);
  e.ticks = 2;
  r._renderVehicle(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('boat builds two paddles from the 26.3 boat model', Array.isArray(v.boatPaddles) && v.boatPaddles.length === 2);
  const leftAng = OTHER.boatPaddleAngles263(e, 2, 0);
  const leftPart = v.boatPaddles[0], rightPart = v.boatPaddles[1];
  ok('left paddle metadata drives the left paddle rotation', near(leftPart.part.rx - leftPart.rx, leftAng.left, 1e-6) && leftAng.left !== 0 && near(rightPart.part.rx - rightPart.rx, 0, 1e-6));
  ok('boat hurt + damage produce the RenderBoat wobble', Math.abs(v.inner.rotation.x) > 1e-4);
  mgr.setMetadata(e.id, { 8: 0, 9: 0, 10: 0, 11: false, 12: true });
  ok('boat metadata clears hurt and flips to the right paddle', e.timeSinceHit === 0 && near(e.damageTaken, 0) && e.leftPaddle === false && e.rightPaddle === true);
  r._renderVehicle(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('no hurt metadata gives no wobble; right paddle rows', near(v.inner.rotation.x, 0, 1e-9) && near(leftPart.part.rx - leftPart.rx, 0, 1e-6) && Math.abs(rightPart.part.rx - rightPart.rx) > 1e-6);
}

// ---- 15. minecart custom display block and offset ---------------------------
{
  const { mgr, r } = makeManager();
  const cp = cartSpawnPacket(402, { type: 0, x: 0, y: 64, z: 0, yaw: 0 });
  const s = { itemId263ForDrop() { return null; } };
  void s;
  const stoneState = getBlock263ByName('stone').defaultState;
  const planksState = getBlock263ByName('oak_planks').defaultState;
  const e = mgr.spawnObject({ ...cp, metadata: { 11: stoneState, 12: 10, 8: 2, 9: 1, 10: 4 } });
  ok('minecart metadata 8..12 decodes', e.rollingAmplitude === 2 && e.rollingDirection === 1 && near(e.cartDamage, 4) && e.customDisplay === true && e.displayBlock === stoneState && e.displayOffset === 10);
  const v = r._build(e);
  r._renderVehicle(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('minecart builds the custom display block inside the cart', !!v.cartDisp && near(v.cartDisp.scale.x, 0.75));
  const y10 = v.cartDisp.position.y;
  mgr.setMetadata(e.id, { 11: planksState, 12: 12 });
  ok('minecart display block/offset update decodes', e.displayBlock === planksState && e.displayOffset === 12);
  r._renderVehicle(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('minecart display offset moves the block and new state rebuilds it', v.cartDisp && near(v.cartDisp.position.y, y10 + 2 / 16, 1e-6) && v.cartDispKey === (cellFromState263(planksState) & 0xffff));
  mgr.setMetadata(e.id, { 11: null });
  r._renderVehicle(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('clearing minecart display block removes the block', e.customDisplay === false && v.cartDispKey === 'none');
}

// ---- 16. fishing bobber hooked entity and biting ----------------------------
{
  const { g, mgr, r } = makeManager();
  const fp = fishingBobberPacket263({ owner: 7, x: 0, y: 64, z: 0 });
  const e = mgr.spawnObject({ ...fp, type: 90, objectData: 7, metadata: { 8: 99, 9: true } });
  ok('bobber metadata 8 hooked entity and 9 biting decode', e.hookedEntity263 === 99 && e.biting === true);
  const v = r._build(e);
  r._renderFishhook(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('biting metadata dips the bobber sprite', near(v.hookSprite.position.y, -0.1));
  mgr.setMetadata(e.id, { 9: false });
  ok('biting false decodes', e.biting === false);
  r._renderFishhook(e, v, { x: 0, y: 64, z: 0 }, 0);
  ok('not biting restores the bobber sprite height', near(v.hookSprite.position.y, 0));
  void g;
}

// ---- 17. area effect cloud radius, waiting and particle colour --------------
{
  const { mgr, r } = makeManager();
  const c = createCloud263({ x: 0, y: 64, z: 0, radius: 2.5, color: 0xff0000, age: 30, waitTime: 10, duration: 600 });
  const cp = cloudSpawnPacket263(c);
  const e = mgr.spawnCloud(cp);
  mgr.setMetadata(e.id, { 9: false });
  ok('cloud metadata radius/waiting/particle decode', near(e.radius, 2.5) && e.waiting === false && e.particle && e.particle.id === 28 && e.particle.color === 0xff0000);
  const v = r._build(e);
  r._renderCloud(e, v);
  let info = OTHER.cloudVisualInfo263(e);
  ok('cloud render node scales with DATA_RADIUS', near(v.cloudNode.scale.x, 2.5) && near(v.cloudNode.scale.z, 2.5) && v.cloudNode.visible === true);
  ok('cloud particle colour tints the cloud material', near(v.cloudMat.params[0], 1) && near(v.cloudMat.params[1], 0) && near(v.cloudMat.params[2], 0) && near(v.cloudMat.params[3], info.alpha));
  mgr.setMetadata(e.id, { 8: 5, 10: { id: 28, color: 0x00ff00 } });
  ok('cloud radius + particle colour update decode', near(e.radius, 5) && e.particle.color === 0x00ff00);
  r._renderCloud(e, v);
  ok('cloud radius 5 scales the node and green particle recolours it', near(v.cloudNode.scale.x, 5) && near(v.cloudMat.params[0], 0) && near(v.cloudMat.params[1], 1));
  mgr.setMetadata(e.id, { 9: true });
  r._renderCloud(e, v);
  ok('waiting cloud gets the dimmer alpha', e.waiting === true && near(v.cloudMat.params[3], 0.05, 1e-6));
  mgr.setMetadata(e.id, { 8: 0.2 });
  r._renderCloud(e, v);
  ok('cloud below 0.5 radius hides its node', v.cloudNode.visible === false && OTHER.cloudVisualInfo263(e).radius === 0.2);
  ok('cloud disc geometry is a unit triangle fan in FORMAT.color', (() => { const q = OTHER.cloudDiscVertices263(24); return q.length === 24 * 3 * 9 && q.some((v, i) => i % 9 === 5 && v === 1); })());
}

// ---- 18. leash knot base metadata -------------------------------------------
{
  const { mgr, r } = makeManager();
  const kp = leashKnotSpawnPacket263({ eid: 403, x: 2, y: 64, z: 3 });
  const e = mgr.spawnObject(kp);
  ok('leash knot spawns with real Entity metadata 0..7', e.kind === 'leash' && e.metadata && e.metadata[0] === 0 && e.metadata[1] === 300 && e.metadata[4] === false);
  mgr.setMetadata(e.id, { 4: true, 5: true });
  ok('leash knot base metadata silent/no-gravity decode', e.silent === true && e.noGravity === true);
  const v = r._build(e);
  ok('leash knot renderer builds the knot model', v.kind === 'leash' && v.root.children.length > 0);
}

console.log(`entity-metadata-render263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.error('  ' + f);
  process.exit(1);
}
