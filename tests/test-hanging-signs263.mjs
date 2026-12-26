// Item-13 part 3: real 26.3 hanging-sign block models (wall/ceiling/chains)
// and front+back sign editing.
// Run: node tests/test-hanging-signs263.mjs
import fs from 'node:fs';
import {
  HANGING_SIGN263, SIGN_TEXT_COLORS263, hangingSignTextAngle263,
  hangingSignPlayerSide263, hangingSignTextColor263, hangingSignWood263,
  createHangingSignData263, hangingSignPlainNbt263,
} from '../app/js/world/bookshelfSigns263.js';
import { LocalServer } from '../app/js/local/server.js';
import { initIds263 } from '../app/js/world/ids263.js';
import {
  initBlocks263, stateWith263, describeState263, blockForState,
} from '../app/js/world/blocks263.js';
import { initRender263, renderShape263 } from '../app/js/world/render263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { TileEntityRenderer } from '../app/js/render/tile-renderer.js';
import {
  hangingSignMesh263, hangingSignVariant263, hangingSignTextNodeParams263,
  nativeMesherDrawsHangingSign263,
} from '../app/js/render/hanging-sign263.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { ModelStore } from '../app/js/render/models.js';
import { Atlas } from '../app/js/render/atlas.js';
import { decodePng } from '../app/js/util/png.js';
import { SignEditScreen } from '../app/js/gui/screens/sign.js';
import { C } from '../app/js/protocol/packets.js';
import { unframedSignUpdate, SIGN_TEXT_SLOT263 } from '../app/js/protocol/proto-modern.js';
import { decodeServerbound } from '../app/js/local/transport.js';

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
initRender263(load('app/data/mc263-render.json'));
initItems263(items263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++; failures.push(name + (detail ? ': ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, String(a));
const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const nearArr = (a, b, t = 1e-9) => Array.isArray(a) && a.length === b.length && a.every((v, i) => near(v, b[i], t));

// ---- real 26.3 assets for the ModelStore ----
const fixtures = root + 'tests/fixtures/assets263/';
const blockstates = {};
for (const f of fs.readdirSync(fixtures + 'blockstates')) {
  if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixtures + 'blockstates/' + f, 'utf8'));
}
const models = {};
for (const f of fs.readdirSync(fixtures + 'models/block')) {
  if (f.endsWith('.json')) models['block/' + f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixtures + 'models/block/' + f, 'utf8'));
}
const textures = [];
for (const wood of HANGING_SIGN263.woods) {
  const p = fixtures + 'textures/block/' + wood + '_hanging_sign.png';
  textures.push({ name: 'block/' + wood + '_hanging_sign', image: decodePng(fs.readFileSync(p)) });
}
const atlas = new Atlas();
atlas.build(textures, {});
const store = new ModelStore(models, blockstates, atlas);

const fakeFont = {
  wrap(t) { return [t]; },
  width(t) { return String(t).length * 6; },
  layout(t) {
    return { quads: [{ x0: 0, y0: 0, x1: 6, y1: 8, u0: 0, v0: 0, u1: 1, v1: 1, tex: null, color: [1, 1, 1, 1] }] };
  },
};
const builtMeshes = [];
const fakeDevice = {
  createMesh(format, data) {
    const m = { format, data: data ? Array.from(data) : [], destroyed: false };
    builtMeshes.push(m);
    return m;
  },
  destroyMesh(m) { m.destroyed = true; },
  createTexture() { return { id: 'tex' }; },
};
setModelDevice(fakeDevice);

// ---- helpers to build a minimal LocalServer (same shape as item 12 gate) ----
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  const native = new Map();
  const sent = [], sounds = [], drops = [];
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sneaking = false; s.gameMode = 0;
  s.rules = { doTileDrops: true };
  s.hangingSigns = new Map(); s.signs = new Map();
  s.bookshelves = new Map(); s.sent = sent; s.drops = drops; s.sounds = sounds;
  s.game = { heldSlot: 0 };
  s.sinv = { main: new Array(9).fill(null) };
  s.blocks = blocks18; s.itemsData = items18;
  const blocksById = new Map(blocks18.map((b) => [b.id, b]));
  s.blockDef = (id) => blocksById.get(id) || null;
  s.itemToBlock = () => -1;
  s.nativeBlock263At = (x, y, z) => {
    const stt = native.get(x + ',' + y + ',' + z) | 0;
    if (!stt) return { air: true, name: 'air', props: {}, state: 0 };
    const b = blockForState(stt), d = describeState263(stt);
    return { air: false, name: b ? b.name : '', props: d ? d.props : {}, state: stt };
  };
  s.getBlock = (x, y, z) => {
    const stt = native.get(x + ',' + y + ',' + z) | 0;
    if (!stt) return 0;
    const b = blockForState(stt);
    const row = b ? blocks18.find((r) => r.name === b.name || r.name263 === b.name) : null;
    return row ? ((row.id << 4) | 0) : 0;
  };
  s.setBlockState263 = (x, y, z, stt) => {
    const k = x + ',' + y + ',' + z;
    if (!stt) native.delete(k); else native.set(k, stt);
    return true;
  };
  s.setBlock = (x, y, z, cell, opts = {}) => {
    const k = x + ',' + y + ',' + z;
    const stt = opts.state263 !== undefined ? (opts.state263 | 0) : 0;
    if (!stt) native.delete(k); else native.set(k, stt);
    return true;
  };
  s.isOpaqueCube = (x, y, z) => {
    const stt = native.get(x + ',' + y + ',' + z) | 0;
    if (!stt) return false;
    const b = blockForState(stt);
    return !!b && !/air|water|lava/.test(b.name);
  };
  s.isCreative = () => false;
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.notifyRS = () => {};
  s.spawnDrop = (x, y, z, it) => { drops.push({ x, y, z, it }); return 1000 + drops.length; };
  s.send = (p) => sent.push(p);
  s.playSoundEvent263 = (ev, x, y, z, vol, pitch) => { sounds.push({ ev, x, y, z, vol, pitch }); sent.push({ name: 'named_sound_effect', soundName: ev, x, y, z, volume: vol, pitch }); };
  s.itemBareName263 = (st) => { const it = items18.find((x) => x.id === (st && st.id)); return it ? it.name : (st && st.name) || ''; };
  s.putState = (x, y, z, stt) => { native.set(x + ',' + y + ',' + z, stt); };
  s.native = native;
  return s;
}

// ===========================================================================
// 1. pure hanging-sign constants, side rules, text colors
// ===========================================================================
{
  eq('hanging sign max line width is 60', HANGING_SIGN263.maxLineWidth, 60);
  eq('hanging sign line height is 9', HANGING_SIGN263.lineHeight, 9);
  eq('hanging sign text scale 0.0140625', HANGING_SIGN263.textScale, 0.0140625);
  ok('text pivot is (0.5, 0.9375, 0.5)', nearArr(HANGING_SIGN263.textPivot, [0.5, 0.9375, 0.5]));
  eq('text drop is -0.3125', HANGING_SIGN263.textDrop, -0.3125);
  ok('text offset is (0, -0.32, 0.073)', nearArr(HANGING_SIGN263.textOffset, [0, -0.32, 0.073]));

  // HangingSignRenderer: ceiling uses RotationSegment.convertToDegrees, wall Direction.toYRot.
  eq('ceiling rotation 0 -> 0 deg', hangingSignTextAngle263('oak_hanging_sign', { rotation: '0' }), 0);
  eq('ceiling rotation 8 -> 180 deg', hangingSignTextAngle263('oak_hanging_sign', { rotation: '8' }), 180);
  eq('ceiling rotation 15 -> 337.5 deg', hangingSignTextAngle263('oak_hanging_sign', { rotation: '15' }), 337.5);
  eq('ceiling missing rotation uses default 8 -> 180', hangingSignTextAngle263('oak_hanging_sign', {}), 180);
  eq('wall facing south -> 0 deg', hangingSignTextAngle263('oak_wall_hanging_sign', { facing: 'south' }), 0);
  eq('wall facing west -> 90 deg', hangingSignTextAngle263('oak_wall_hanging_sign', { facing: 'west' }), 90);
  eq('wall facing north -> 180 deg', hangingSignTextAngle263('oak_wall_hanging_sign', { facing: 'north' }), 180);
  eq('wall facing east -> 270 deg', hangingSignTextAngle263('oak_wall_hanging_sign', { facing: 'east' }), 270);

  const ceil0 = { attached: 'false', rotation: '0', waterlogged: 'false' };
  const ceil8 = { attached: 'false', rotation: '8', waterlogged: 'false' };
  eq('ceiling rot 0: player south sees front', hangingSignPlayerSide263('oak_hanging_sign', ceil0, 0, 0, 0.5, 3.5), 'front');
  eq('ceiling rot 0: player north sees back', hangingSignPlayerSide263('oak_hanging_sign', ceil0, 0, 0, 0.5, -2.5), 'back');
  eq('ceiling rot 8 (180): player north sees front', hangingSignPlayerSide263('oak_hanging_sign', ceil8, 0, 0, 0.5, -2.5), 'front');
  eq('ceiling rot 8 (180): player south sees back', hangingSignPlayerSide263('oak_hanging_sign', ceil8, 0, 0, 0.5, 3.5), 'back');
  eq('wall north: player north sees front', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'north' }, 0, 0, 0.5, -2.5), 'front');
  eq('wall north: player south sees back', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'north' }, 0, 0, 0.5, 3.5), 'back');
  eq('wall south: player south sees front', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'south' }, 0, 0, 0.5, 3.5), 'front');
  eq('wall south: player north sees back', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'south' }, 0, 0, 0.5, -2.5), 'back');
  eq('wall east: player east sees front', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'east' }, 0, 0, 3.5, 0.5), 'front');
  eq('wall east: player west sees back', hangingSignPlayerSide263('oak_wall_hanging_sign', { facing: 'east' }, 0, 0, -2.5, 0.5), 'back');
  eq('invalid block defaults to front', hangingSignPlayerSide263('stone', {}, 0, 0, 0.5, 3.5), 'front');
  eq('NaN player position defaults to front', hangingSignPlayerSide263('oak_hanging_sign', ceil0, 0, 0, NaN, 1), 'front');

  eq('black dye text color', SIGN_TEXT_COLORS263.black, 0x1d1d21);
  eq('glowing white text uses dye color', hangingSignTextColor263({ color: 'white', glowing: true }), 0xf9fffe);
  eq('normal white text is dark-scaled', hangingSignTextColor263({ color: 'white', glowing: false }), 0x636665);
  eq('glowing red text uses dye color', hangingSignTextColor263({ color: 'minecraft:red', glowing: true }), 0xb02e26);
  eq('normal black text dark-scaled', hangingSignTextColor263({ color: 'black' }), 0x0b0b0d);
  eq('unknown color falls back to black', hangingSignTextColor263({ color: 'bogus' }), hangingSignTextColor263({ color: 'black' }));
}

// ===========================================================================
// 2. real blockstate model bakes (all 13 woods: ceiling, attached, wall)
// ===========================================================================
{
  eq('13 hanging sign wood types', HANGING_SIGN263.woods.length, 13);
  for (const wood of HANGING_SIGN263.woods) {
    const ceil = hangingSignMesh263(store, wood + '_hanging_sign', { attached: 'false', rotation: '0', waterlogged: 'false' });
    ok(`${wood} ceiling model is rot_0`, ceil && ceil.model === `block/${wood}_hanging_sign_rot_0`, ceil && ceil.model);
    eq(`${wood} ceiling has board + 4 chain links = 14 quads`, ceil && ceil.quads, 14);
    eq(`${wood} ceiling texture is real hanging sign texture`, ceil && ceil.texture, `block/${wood}_hanging_sign`);
    eq(`${wood} ceiling entity mesh says 14 quads`, ceil && ceil.mesh.data.length, 14 * 4 * 11);

    const attached = hangingSignMesh263(store, wood + '_hanging_sign', { attached: 'true', rotation: '1', waterlogged: 'false' });
    ok(`${wood} attached ceiling model is attached_rot_1`, attached && attached.model === `block/${wood}_hanging_sign_attached_rot_1`, attached && attached.model);
    eq(`${wood} attached ceiling has board + attachment = 8 quads`, attached && attached.quads, 8);
    eq(`${wood} attached ceiling mesh length`, attached && attached.mesh.data.length, 8 * 4 * 11);

    const wall = hangingSignMesh263(store, wood + '_wall_hanging_sign', { facing: 'south', waterlogged: 'false' });
    ok(`${wood} wall model is wall_hanging_sign`, wall && wall.model === `block/${wood}_wall_hanging_sign`, wall && wall.model);
    eq(`${wood} wall has board + bracket + 4 chain links = 20 quads`, wall && wall.quads, 20);
    eq(`${wood} wall y rotation south is 0`, wall && wall.y, 0);
    eq(`${wood} wall entity mesh says 20 quads`, wall && wall.mesh.data.length, 20 * 4 * 11);
    eq(`${wood} wall texture is real hanging sign texture`, wall && wall.texture, `block/${wood}_hanging_sign`);
  }

  const oakRot8 = hangingSignMesh263(store, 'oak_hanging_sign', { attached: 'false', rotation: '8', waterlogged: 'false' });
  ok('oak rotation 8 uses rot_0 with blockstate y=180', oakRot8.model === 'block/oak_hanging_sign_rot_0' && oakRot8.y === 180, JSON.stringify({ m: oakRot8.model, y: oakRot8.y }));
  const oakRot10 = hangingSignMesh263(store, 'oak_hanging_sign', { attached: 'false', rotation: '10', waterlogged: 'false' });
  ok('oak rotation 10 uses rot_2 with blockstate y=180', oakRot10.model === 'block/oak_hanging_sign_rot_2' && oakRot10.y === 180, JSON.stringify({ m: oakRot10.model, y: oakRot10.y }));
  const oakRot12 = hangingSignMesh263(store, 'oak_hanging_sign', { attached: 'false', rotation: '12', waterlogged: 'false' });
  ok('oak rotation 12 uses rot_0 with blockstate y=270', oakRot12.model === 'block/oak_hanging_sign_rot_0' && oakRot12.y === 270, JSON.stringify({ m: oakRot12.model, y: oakRot12.y }));
  const wallNorth = hangingSignMesh263(store, 'oak_wall_hanging_sign', { facing: 'north', waterlogged: 'false' });
  eq('wall north blockstate y=180', wallNorth.y, 180);
  const wallEast = hangingSignMesh263(store, 'oak_wall_hanging_sign', { facing: 'east', waterlogged: 'false' });
  eq('wall east blockstate y=270', wallEast.y, 270);
  // Board itself is 6 quads (from 1..15 x, 0..10 y, 7..9 z); chains add the rest.
  ok('unattached ceiling geometry reaches y=1 (chain top)', oakRot8.mesh.data.length > 6 * 4 * 11 && oakRot8.quads === 14);
  eq('unknown sign block bakes to null', hangingSignMesh263(store, 'not_a_hanging_sign', {}), null);
  eq('no modelStore bakes to null', hangingSignMesh263(null, 'oak_hanging_sign', {}), null);
  eq('hangingSignWood263 still validates wood', hangingSignWood263('cherry_wall_hanging_sign'), 'cherry');
}

// HangingSignRenderer transform helper (pure).
{
  const front = hangingSignTextNodeParams263(180, false, HANGING_SIGN263);
  ok('text root pivot (0.5,0.9375,0.5)', nearArr(front.root.position, [0.5, 0.9375, 0.5]));
  ok('text root rotates -angle', near(front.root.rotationY, -Math.PI));
  ok('front side position (0,-0.6325,+0.073)', nearArr(front.side.position, [0, -0.6325, 0.073]));
  eq('front side no 180 rotation', front.side.rotationY, 0);
  ok('text scale is (s,-s,s)', nearArr(front.side.scale, [0.0140625, -0.0140625, 0.0140625]));
  const back = hangingSignTextNodeParams263(180, true, HANGING_SIGN263);
  ok('back side position (0,-0.6325,-0.073)', nearArr(back.side.position, [0, -0.6325, -0.073]));
  ok('back side rotates 180 degrees', near(back.side.rotationY, Math.PI));
}

// ===========================================================================
// 3. TileEntityRenderer builds real hanging-sign models + front/back text
// ===========================================================================
function makeRenderer(world) {
  const r = Object.create(TileEntityRenderer.prototype);
  r.game = {
    world, device: fakeDevice,
    assets: { modelStore: store, atlasTexture: { id: 'atlas' }, texture: () => ({ id: 'tex' }) },
    gui: { white: { id: 'white' }, font: fakeFont },
    settings: {}, renderer: {},
  };
  r.tiles = new Map(); r.signs = new Map(); r.group = { add() {}, remove() {} }; r.ticks = 0; r.device = fakeDevice;
  return r;
}

{
  const wallState = stateWith263('oak_wall_hanging_sign', { facing: 'north', waterlogged: 'false' });
  const cherryState = stateWith263('cherry_hanging_sign', { attached: 'false', rotation: '3', waterlogged: 'false' });
  const oakAttachedState = stateWith263('oak_hanging_sign', { attached: 'true', rotation: '0', waterlogged: 'false' });
  const states = new Map([
    ['1,64,0', wallState], ['2,64,0', cherryState], ['3,64,0', oakAttachedState],
  ]);
  const world = {
    getState263(x, y, z) { return states.get(x + ',' + y + ',' + z) | 0; },
    getState() { return 0; },
  };
  const r = makeRenderer(world);

  const tWall = r._ensure(1, 64, 0, 0);
  ok('wall hanging sign tile created from 26.3 state', tWall && tWall.type === 'hanging_sign' && tWall.name === 'oak_wall_hanging_sign');
  r._build(tWall);
  ok('wall build uses real wall model', tWall.hangModel && tWall.hangModel.model === 'block/oak_wall_hanging_sign', JSON.stringify(tWall.hangModel));
  eq('wall build model quads recorded', tWall.hangModel?.quads, 20);
  eq('wall build texture', tWall.hangModel?.texture, 'block/oak_hanging_sign');
  const wallMeshNode = tWall.obj?.children?.find((n) => n.drawables && n.drawables.length);
  ok('wall mesh node has 20 quads of entity vertices', !!wallMeshNode && wallMeshNode.drawables[0].mesh.data.length === 20 * 4 * 11, wallMeshNode?.drawables?.[0]?.mesh?.data?.length);
  const wallParams = wallMeshNode && wallMeshNode.drawables[0].mat.params && wallMeshNode.drawables[0].mat.params.p;
  ok('wall material samples atlas, alphaTest 0.1, no extra lighting', wallMeshNode && wallMeshNode.drawables[0].mat.pipeline === 'entity' && wallParams && near(wallParams[12], 0.1, 1e-6) && wallParams[11] === 1, JSON.stringify(wallParams ? [wallParams[11], wallParams[12]] : null));
  eq('wall text root angle 180 (facing north)', tWall.hangTextNodes?.angle, 180);
  ok('wall text root pivot', tWall.hangTextNodes && nearArr([tWall.hangTextNodes.root.position.x, tWall.hangTextNodes.root.position.y, tWall.hangTextNodes.root.position.z], [0.5, 0.9375, 0.5]));
  ok('wall text root -180 rotation', tWall.hangTextNodes && near(tWall.hangTextNodes.root.rotation.y, -Math.PI));
  eq('wall text width/height recorded as 60/9', tWall.hangTextNodes?.width + '/' + tWall.hangTextNodes?.height, '60/9');

  // Front + back block entity text; text transforms are the real 26.3 ones.
  r.setTileEntity({ x: 1, y: 64, z: 0 }, 8, {
    front_text: { messages: ['{"text":"Front"}', '{"text":""}', '{"text":""}', '{"text":""}'], color: 'red', has_glowing_text: false },
    back_text: { messages: ['{"text":"Back"}', '{"text":""}', '{"text":""}', '{"text":""}'], color: 'blue', has_glowing_text: true },
    is_waxed: false,
  });
  r._build(tWall);
  eq('front+back text builds 2 text meshes', tWall.textMeshes?.length, 2);
  ok('front text node built', !!tWall.hangTextNodes?.front);
  ok('back text node built', !!tWall.hangTextNodes?.back);
  const fn = tWall.hangTextNodes?.front, bn = tWall.hangTextNodes?.back;
  ok('front text node real offset (0,-0.6325,+0.073)', fn && nearArr([fn.position.x, fn.position.y, fn.position.z], [0, -0.6325, 0.073]));
  ok('front text node scale (s,-s,s)', fn && nearArr([fn.scale.x, fn.scale.y, fn.scale.z], [0.0140625, -0.0140625, 0.0140625]));
  ok('back text node real offset (0,-0.6325,-0.073)', bn && nearArr([bn.position.x, bn.position.y, bn.position.z], [0, -0.6325, -0.073]));
  ok('back text node rotated 180 degrees', bn && near(bn.rotation.y, Math.PI));
  ok('back text node scale (s,-s,s)', bn && nearArr([bn.scale.x, bn.scale.y, bn.scale.z], [0.0140625, -0.0140625, 0.0140625]));
  ok('hanging block entity keeps both sides', tWall.hangingData?.front.lines[0] === 'Front' && tWall.hangingData?.back.lines[0] === 'Back' && tWall.hangingData?.front.color === 'red' && tWall.hangingData?.back.color === 'blue');

  // Ceiling unattached (rot 3, cherry) uses real rot_3 model + chains.
  const tCherry = r._ensure(2, 64, 0, 0);
  r._build(tCherry);
  ok('cherry ceiling model is rot_3', tCherry.hangModel?.model === 'block/cherry_hanging_sign_rot_3', JSON.stringify(tCherry.hangModel));
  eq('cherry ceiling quads = 14', tCherry.hangModel?.quads, 14);
  eq('cherry ceiling texture', tCherry.hangModel?.texture, 'block/cherry_hanging_sign');
  eq('cherry ceiling text angle 3*22.5 = 67.5', tCherry.hangTextNodes?.angle, 67.5);

  // Attached ceiling uses the attached model (one attachment link, no fake boxes).
  const tAttached = r._ensure(3, 64, 0, 0);
  r._build(tAttached);
  ok('attached ceiling model is attached_rot_0', tAttached.hangModel?.model === 'block/oak_hanging_sign_attached_rot_0', JSON.stringify(tAttached.hangModel));
  eq('attached ceiling quads = 8', tAttached.hangModel?.quads, 8);
  ok('attached ceiling mesh node has 8 quads', tAttached.obj?.children?.[0]?.drawables?.[0]?.mesh?.data?.length === 8 * 4 * 11);

  // setSign(pos, lines, side) edits the requested side only and rebuilds.
  r.setTileEntity({ x: 2, y: 64, z: 0 }, 8, {
    front_text: { messages: ['{"text":"F1"}'], color: 'black', has_glowing_text: false },
    back_text: { messages: ['{"text":"B1"}'], color: 'black', has_glowing_text: false },
    is_waxed: false,
  });
  r.setSign({ x: 2, y: 64, z: 0 }, ['Back 1', 'Back 2', 'Back 3', 'Back 4'], 'back');
  eq('setSign back updates back lines', tCherry.hangingData?.back.lines.join('/'), 'Back 1/Back 2/Back 3/Back 4');
  eq('setSign back leaves front lines untouched', tCherry.hangingData?.front.lines.join('/'), 'F1///');
  eq('setSign back does not overwrite front map', r.signs.get('2,64,0').join('/'), 'F1///');
  r._build(tCherry);
  eq('setSign back rebuilds front+back text', tCherry.hangTextNodes?.back && tCherry.hangTextNodes?.front ? 'both' : 'missing', 'both');
  r.setSign({ x: 2, y: 64, z: 0 }, ['Front 1', '', '', ''], 'front');
  eq('setSign front updates front lines', tCherry.hangingData?.front.lines.join('/'), 'Front 1///');
  eq('setSign front leaves back lines', tCherry.hangingData?.back.lines[0], 'Back 1');
  eq('setSign front updates map', r.signs.get('2,64,0')[0], 'Front 1');

  // Static guard: the hanging sign case no longer reuses the 1.8 sign board.
  const rsrc = fs.readFileSync(root + 'app/js/render/tile-renderer.js', 'utf8');
  const start = rsrc.indexOf("case 'hanging_sign':");
  const end = rsrc.indexOf('default:', start);
  const hangCase = rsrc.slice(start, end);
  ok('hanging sign renderer uses real baked model helper', /_hangingSignMesh\(/.test(hangCase) && /hangingSignTextNodeParams263/.test(hangCase));
  ok('hanging sign renderer no longer calls blockModel(sign)', !/blockModel\('sign'/.test(hangCase) && !/chain\.position/.test(hangCase));
  ok('hanging sign renderer uses 60px width and 9px line height', /HANGING_SIGN263\.maxLineWidth/.test(hangCase) && /HANGING_SIGN263\.lineHeight/.test(hangCase));
}

// ===========================================================================
// 3b. no double draw: native 26.3 chunks mesh the block model; tile renderer
//     draws only text there and keeps the model as the legacy/fallback path.
// ===========================================================================
{
  const wallState = stateWith263('oak_wall_hanging_sign', { facing: 'north', waterlogged: 'false' });
  const nativeChunk = () => ({ sections263: new Array(24).fill(null), stateFormat: 'mc263' });
  const legacyChunk = () => ({ sections: new Array(24).fill(null), stateFormat: 'legacy' });
  const makeWorld = (chunkAt) => ({
    getState263(x, y, z) { return x === 1 && y === 64 && z === 0 ? wallState : 0; },
    getState() { return 0; },
    getChunk(cx, cz) { return chunkAt(cx, cz); },
  });

  const nativeWorld = makeWorld(() => nativeChunk());
  ok('native 26.3 centre + native neighbours -> native mesher draws hanging sign',
    nativeMesherDrawsHangingSign263(nativeWorld, 1, 64, 0) === true);
  ok('legacy centre -> native mesher does not draw hanging sign',
    nativeMesherDrawsHangingSign263(makeWorld(() => legacyChunk()), 1, 64, 0) === false);
  ok('mixed native/legacy neighbour -> slice falls back, tile draws model',
    nativeMesherDrawsHangingSign263(makeWorld((cx, cz) => (cx === 0 && cz === 0 ? nativeChunk() : legacyChunk())), 1, 64, 0) === false);
  ok('unloaded neighbour keeps native slice decision',
    nativeMesherDrawsHangingSign263(makeWorld((cx, cz) => (cx === 0 && cz === 0 ? nativeChunk() : null)), 1, 64, 0) === true);
  ok('world without chunk lookup -> fallback draws model',
    nativeMesherDrawsHangingSign263({ getState263() { return wallState; }, getState() { return 0; } }, 1, 64, 0) === false);
  ok('stateFormat mc263 without native section arrays -> fallback draws model',
    nativeMesherDrawsHangingSign263(makeWorld(() => ({ sections: new Array(24).fill(null), stateFormat: 'mc263' })), 1, 64, 0) === false);
  ok('secs263 native section alias is recognised',
    nativeMesherDrawsHangingSign263(makeWorld(() => ({ secs263: new Array(24).fill(null) })), 1, 64, 0) === true);
  ok('negative block coordinates look up the right negative chunk', (() => {
    let asked = [];
    const w = makeWorld((cx, cz) => { asked.push([cx, cz]); return nativeChunk(); });
    const okNeg = nativeMesherDrawsHangingSign263(w, -1, 64, -1) === true;
    return okNeg && asked[0][0] === -1 && asked[0][1] === -1 &&
      asked.every(([cx, cz]) => cx >= -2 && cx <= 0 && cz >= -2 && cz <= 0);
  })());

  // Every real 26.3 hanging-sign block state has render shape MODEL (2), so
  // the native mesher emits its blockstate model. That is exactly why the tile
  // renderer must skip the duplicate model in native chunks.
  let hangStates = 0, hangNonModel = 0;
  for (let st = 0; st < 35723; st++) {
    const def = blockForState(st);
    if (def && /hanging_sign$/.test(def.name)) {
      hangStates++;
      if (renderShape263(st) !== 2) hangNonModel++;
    }
  }
  eq('all 936 hanging-sign states use MODEL render shape', hangStates + '/' + hangNonModel, '936/0');
  eq('oak ceiling state 7503 render shape is MODEL', renderShape263(7503), 2);
  eq('oak wall state 8335 render shape is MODEL', renderShape263(8335), 2);

  // Native path: skip the duplicated block mesh, still build front/back text.
  const rNative = makeRenderer(nativeWorld);
  const tNative = rNative._ensure(1, 64, 0, 0);
  rNative._build(tNative);
  eq('native chunk tile records native mesh owns block geometry', tNative.hangNativeMesh, true);
  eq('native chunk tile does not add duplicate hanging model', tNative.hangModel, null);
  ok('native chunk tile has no duplicated model drawable',
    !tNative.obj?.children?.some((n) => n.drawables && n.drawables.length) && builtMeshes.length >= 0);
  rNative.setTileEntity({ x: 1, y: 64, z: 0 }, 8, {
    front_text: { messages: ['{\"text\":\"Front\"}'], color: 'black', has_glowing_text: false },
    back_text: { messages: ['{\"text\":\"Back\"}'], color: 'black', has_glowing_text: false },
    is_waxed: false,
  });
  rNative._build(tNative);
  ok('native chunk tile still builds front+back text', tNative.textMeshes?.length === 2 && !!tNative.hangTextNodes?.front && !!tNative.hangTextNodes?.back);
  eq('native chunk tile still has no duplicate block model', tNative.hangModel, null);

  // Mixed/legacy fallback: tile renderer emits the real wall model once.
  const rMixed = makeRenderer(makeWorld((cx, cz) => (cx === 0 && cz === 0 ? nativeChunk() : legacyChunk())));
  const tMixed = rMixed._ensure(1, 64, 0, 0);
  rMixed._build(tMixed);
  eq('mixed slice tile records fallback model', tMixed.hangNativeMesh, false);
  ok('mixed slice tile draws real wall hanging-sign model', tMixed.hangModel?.model === 'block/oak_wall_hanging_sign' && tMixed.hangModel?.quads === 20, JSON.stringify(tMixed.hangModel));
  const mixedGeometry = tMixed.obj?.children?.find((n) => n.drawables && n.drawables.length);
  ok('mixed slice fallback geometry has 20 quads', mixedGeometry?.drawables?.[0]?.mesh?.data?.length === 20 * 4 * 11);

  // Static guard: the tile build gates the model add behind the native check.
  const rsrc2 = fs.readFileSync(root + 'app/js/render/tile-renderer.js', 'utf8');
  const hs = rsrc2.indexOf("case 'hanging_sign':");
  const he = rsrc2.indexOf('default:', hs);
  const hangCase2 = rsrc2.slice(hs, he);
  ok('hanging sign case consults native mesher ownership before adding model',
    /nativeMesherDrawsHangingSign263\(/.test(hangCase2) && /if \(!nativeDrawsModel\)/.test(hangCase2));
}

// ===========================================================================
// 4. update_sign side wire + SignEditScreen front/back editing
// ===========================================================================
{
  // Old 1.8 clients keep the legacy four-JSON-string update_sign packet
  // (0x12), with no trailing local side byte. Real 26.3 sign edits use
  // sign_update 0x3E with Position, four plain strings and SignTextSlot.
  const frontBytes = C.updateSign(1, 64, 2, ['A', 'B', '', 'D']);
  const frontP = decodeServerbound(frontBytes);
  ok('front update_sign keeps legacy packet shape', frontP.name === 'update_sign' && frontP.lines.join('/') === 'A/B//D' && !('side' in frontP) && frontP.legacy === true);
  const backLegacy = C.updateSign(1, 64, 2, ['A', 'B', '', 'D'], 'back');
  eq('legacy update_sign has no trailing side byte', backLegacy.length, frontBytes.length);
  const legacyP = decodeServerbound(backLegacy);
  ok('legacy packet stays front-only (old clients)', legacyP.name === 'update_sign' && !('side' in legacyP) && legacyP.lines.join('/') === 'A/B//D');
  const backBytes = unframedSignUpdate(1, 64, 2, ['A', 'B', '', 'D'], 'back');
  const backP = decodeServerbound(backBytes);
  ok('26.3 sign_update carries side=back in SignTextSlot', backP.name === 'update_sign' && backP.protocol263 === true && backP.side === 'back' && backP.slot === SIGN_TEXT_SLOT263.BACK && backP.lines.join('/') === 'A/B//D');
  const front263 = unframedSignUpdate(1, 64, 2, ['A', 'B', '', 'D'], 'front');
  const front263P = decodeServerbound(front263);
  ok('26.3 sign_update carries side=front in SignTextSlot', front263P.protocol263 === true && front263P.side === 'front' && front263P.slot === SIGN_TEXT_SLOT263.FRONT);

  const key = '1,64,0';
  const hangingData = createHangingSignData263({
    front: { lines: ['F1', 'F2', 'F3', 'F4'], color: 'red', glowing: true },
    back: { lines: ['B1', 'B2', 'B3', 'B4'], color: 'blue', glowing: false },
    waxed: false,
  });
  const tileRenderer = {
    signs: new Map([['0,64,0', ['Old 1', 'Old 2', 'Old 3', 'Old 4']], [key, ['F1', 'F2', 'F3', 'F4']]]),
    tiles: new Map([[key, { type: 'hanging_sign', name: 'oak_hanging_sign', hangingData }]]),
    setSignCalls: [],
    setSign(pos, lines, side) {
      this.setSignCalls.push({ x: pos.x, y: pos.y, z: pos.z, lines: lines.slice(), side });
      const t = this.tiles.get(pos.x + ',' + pos.y + ',' + pos.z);
      if (t && t.type === 'hanging_sign' && t.hangingData) {
        const s = side === 'back' ? 'back' : 'front';
        t.hangingData[s].lines = lines.slice();
      }
    },
  };
  const sentBytes = [];
  const texCalls = [], imageDraws = [], centered = [];
  const gui = {
    width: 400, height: 300,
    textWidth(t) { return [...String(t)].length * 6; },
    tex(p) { texCalls.push(p); return { id: 'tex:' + p, width: 16, height: 16 }; },
    drawImage(tex, sx, sy, sw, sh, x, y, w, h) { imageDraws.push({ tex, sx, sy, sw, sh, x, y, w, h }); },
    rect() {},
    textCentered(s, x, y, color) { centered.push({ s, x, y, color }); },
  };
  const game = {
    gui, tileRenderer,
    send(bytes) { sentBytes.push(bytes); },
    sendUpdateSign(x, y, z, lines, side) { sentBytes.push(unframedSignUpdate(x, y, z, lines, side)); },
    screens: { open() {}, close() {} },
  };

  // Normal sign: front only, 90 px width, legacy preview.
  const normal = new SignEditScreen(game, { x: 0, y: 64, z: 0 });
  eq('normal sign is not hanging', normal.isHanging, false);
  eq('normal sign side is front', normal.side, 'front');
  eq('normal sign seeds four existing lines', normal.lines.join('/'), 'Old 1/Old 2/Old 3/Old 4');
  eq('normal sign line limit is 90 px', normal.lineLimit, 90);
  eq('normal sign line height is 10', normal.lineHeight, 10);
  const blankNormal = new SignEditScreen(game, { x: 0, y: 64, z: 1 });
  eq('new normal sign starts with 4 empty lines', blankNormal.lines.join('/'), '///');
  for (let i = 0; i < 15; i++) blankNormal.char('a');
  eq('normal sign accepts 15 glyphs (90 px)', blankNormal.lines[0].length, 15);
  blankNormal.char('b');
  eq('normal sign rejects 16th glyph (96 px > 90)', blankNormal.lines[0].length, 15);
  // Preview uses the legacy entity/sign.png board.
  texCalls.length = 0; imageDraws.length = 0; centered.length = 0;
  normal.renderContent(gui);
  ok('normal sign preview uses entity/sign.png', texCalls.includes('entity/sign.png'), texCalls.join(','));
  ok('normal sign title is sign.edit', centered.some((c) => c.s === 'sign.edit:'), JSON.stringify(centered.map((c) => c.s)));

  // Hanging front.
  const hf = new SignEditScreen(game, { x: 1, y: 64, z: 0 }, 'front');
  eq('hanging front is hanging', hf.isHanging, true);
  eq('hanging front side', hf.side, 'front');
  eq('hanging front wood', hf.wood, 'oak');
  eq('hanging front seeds front lines', hf.lines.join('/'), 'F1/F2/F3/F4');
  eq('hanging front line limit is 60 px', hf.lineLimit, 60);
  eq('hanging front line height is 9', hf.lineHeight, 9);
  eq('hanging front keeps side color/glow', hf.textSide?.color + '/' + hf.textSide?.glowing, 'red/true');
  for (let i = 0; i < 10; i++) hf.char('a');
  eq('hanging sign accepts 10 glyphs (60 px)', hf.lines[0].length, 10);
  hf.char('b');
  eq('hanging sign rejects 11th glyph (66 px > 60)', hf.lines[0].length, 10);
  texCalls.length = 0; imageDraws.length = 0; centered.length = 0;
  hf.renderContent(gui);
  ok('hanging preview uses gui/hanging_signs/oak.png', texCalls.includes('gui/hanging_signs/oak.png'), texCalls.join(','));
  ok('hanging preview draws 16x16 texture at 4.5x = 72x72', imageDraws.some((d) => d.sw === 16 && d.sh === 16 && d.w === 72 && d.h === 72), JSON.stringify(imageDraws));
  ok('hanging title is hanging_sign.edit', centered.some((c) => c.s === 'hanging_sign.edit:'), JSON.stringify(centered.map((c) => c.s)));

  // Hanging back: seeded from the back side, saves to the back side.
  const hb = new SignEditScreen(game, { x: 1, y: 64, z: 0 }, 'back');
  eq('hanging back side', hb.side, 'back');
  eq('hanging back seeds back lines', hb.lines.join('/'), 'B1/B2/B3/B4');
  eq('hanging back keeps its own color/glow', hb.textSide?.color + '/' + hb.textSide?.glowing, 'blue/false');
  hb.lines = ['Back One', 'Back Two', 'Back Three', 'Back Four'];
  texCalls.length = 0; imageDraws.length = 0; centered.length = 0;
  hb.renderContent(gui);
  ok('back editor preview still uses hanging sign texture', texCalls.includes('gui/hanging_signs/oak.png'));
  ok('back editor draws four lines', centered.length >= 4, String(centered.length));
  sentBytes.length = 0; tileRenderer.setSignCalls.length = 0;
  hb.onClose();
  eq('back editor sends one update_sign', sentBytes.length, 1);
  const decoded = decodeServerbound(sentBytes[0]);
  ok('back editor packet carries side=back and four lines', decoded.side === 'back' && decoded.lines.join('/') === 'Back One/Back Two/Back Three/Back Four', JSON.stringify(decoded));
  eq('back editor updates local tile on the back side', tileRenderer.setSignCalls[0]?.side, 'back');
  eq('back editor setSign lines', tileRenderer.setSignCalls[0]?.lines.join('/'), 'Back One/Back Two/Back Three/Back Four');
  eq('local tile back lines updated', tileRenderer.tiles.get(key).hangingData.back.lines[0], 'Back One');
  eq('local tile front lines untouched', tileRenderer.tiles.get(key).hangingData.front.lines[0], 'F1');

  // Front editor sends the 26.3 packet with SignTextSlot FRONT and updates front only.
  const hf2 = new SignEditScreen(game, { x: 1, y: 64, z: 0 });
  hf2.lines = ['Front New', '', '', ''];
  sentBytes.length = 0; tileRenderer.setSignCalls.length = 0;
  hf2.onClose();
  const decodedFront = decodeServerbound(sentBytes[0]);
  ok('front editor packet carries SignTextSlot FRONT', decodedFront.name === 'update_sign' && decodedFront.protocol263 === true && decodedFront.side === 'front' && decodedFront.lines[0] === 'Front New');
  eq('front editor updates local tile front side', tileRenderer.setSignCalls[0]?.side, 'front');
  eq('local tile front updated, back kept', tileRenderer.tiles.get(key).hangingData.front.lines[0] + '/' + tileRenderer.tiles.get(key).hangingData.back.lines[0], 'Front New/Back One');

  // setSide switches between front/back on hanging signs and is refused on normal signs.
  tileRenderer.tiles.get(key).hangingData.front.lines = ['F1', 'F2', 'F3', 'F4'];
  eq('setSide back returns true for hanging sign', hb.setSide('front'), true);
  eq('setSide loads front lines', hb.lines[0], 'F1');
  eq('normal sign setSide back is refused', normal.setSide('back'), false);
  eq('normal sign stays on front', normal.side, 'front');

  // Game source wiring: open/update handlers pass side through.
  const gsrc = fs.readFileSync(root + 'app/js/game/game.js', 'utf8');
  ok('game on_open_sign_entity passes side to editor', /on_open_sign_entity\(p\)\s*\{\s*this\.screens\.open\(new SignEditScreen\(this, p\.location, p\.side \|\| 'front'\)\)/.test(gsrc));
  ok('game on_update_sign passes side to setSign', /on_update_sign\(p\)\s*\{\s*this\.tileRenderer\.setSign\(p\.location, p\.lines\.map\(\(l\) => chatToLegacy\(l\)\), p\.side\)/.test(gsrc));
}

// ===========================================================================
// 5. LocalServer: side-aware editor open, back edits, player-facing side
// ===========================================================================
{
  const s = makeServer();
  const x = 3, y = 64, z = 3;
  const state = stateWith263('oak_hanging_sign', { attached: 'false', rotation: '0', waterlogged: 'false' });
  s.putState(x, y, z, state);
  const key = x + ',' + y + ',' + z;
  s.hangingSigns.set(key, createHangingSignData263({
    front: { lines: ['F1', 'F2', 'F3', 'F4'], color: 'red' },
    back: { lines: ['B1', 'B2', 'B3', 'B4'], color: 'aqua', glowing: true },
  }));

  s.sent.length = 0;
  ok('openHangingSignEditor(back) returns true', s.openHangingSignEditor(x, y, z, 'back') === true);
  const upd = s.sent.find((p) => p.name === 'update_sign');
  const open = s.sent.find((p) => p.name === 'open_sign_entity');
  ok('back open sends update_sign side=back with back lines', upd && upd.side === 'back' && upd.lines[0] === JSON.stringify({ text: 'B1' }), JSON.stringify(upd));
  ok('back open sends open_sign_entity side=back', open && open.side === 'back', JSON.stringify(open));
  ok('update_sign arrives before open_sign_entity', s.sent.findIndex((p) => p.name === 'update_sign') < s.sent.findIndex((p) => p.name === 'open_sign_entity'));
  const te = s.sent.find((p) => p.name === 'tile_entity_data');
  ok('back open also sends full front/back block entity data', te && te.action === 8 && te.nbtData.front_text.messages[0].includes('F1') && te.nbtData.back_text.messages[0].includes('B1'));

  // Back edit packet through LocalServer.onSign.
  s.sent.length = 0;
  s.onSign({ location: { x, y, z }, side: 'back', lines: ['Back A', 'Back B', 'Back C', 'Back D'] });
  let hs = s.hangingSigns.get(key);
  eq('server stores back edit in back side', hs.back.lines.join('/'), 'Back A/Back B/Back C/Back D');
  eq('server leaves front side after back edit', hs.front.lines.join('/'), 'F1/F2/F3/F4');
  ok('server echoes back update_sign with side=back', s.sent.some((p) => p.name === 'update_sign' && p.side === 'back' && JSON.stringify(p.lines).includes('Back A')));
  ok('server sends block entity NBT with both sides', s.sent.some((p) => p.name === 'tile_entity_data' && p.nbtData.back_text.messages[0].includes('Back A') && p.nbtData.front_text.messages[0].includes('F1')));

  // Front edit (legacy no-side packet) still edits front.
  s.sent.length = 0;
  s.onSign({ location: { x, y, z }, lines: ['Front A', 'Front B', 'Front C', 'Front D'] });
  hs = s.hangingSigns.get(key);
  eq('server stores un-sided edit in front', hs.front.lines.join('/'), 'Front A/Front B/Front C/Front D');
  eq('server leaves back after front edit', hs.back.lines.join('/'), 'Back A/Back B/Back C/Back D');
  ok('server echoes front update_sign side=front', s.sent.some((p) => p.name === 'update_sign' && p.side === 'front' && JSON.stringify(p.lines).includes('Front A')));

  // Right-click interaction: side follows the player's side of the sign.
  const iKey = '5,64,5';
  const iState = stateWith263('oak_hanging_sign', { attached: 'false', rotation: '0', waterlogged: 'false' });
  s.putState(5, 64, 5, iState);
  s.hangingSigns.set(iKey, createHangingSignData263({ front: { lines: ['IF1'] }, back: { lines: ['IB1'] } }));
  const click = () => s.onPlace({ location: { x: 5, y: 64, z: 5 }, face: 1, item: null, cx: 8, cy: 8, cz: 8 });
  s.pos = { x: 5.5, y: 64, z: 8.5, yaw: 180, pitch: 0 };
  s.sent.length = 0; s.sneaking = false;
  click();
  ok('right-click from south opens front editor on rot 0', s.sent.some((p) => p.name === 'open_sign_entity' && p.side === 'front'), JSON.stringify(s.sent.filter((p) => p.name === 'open_sign_entity')));
  s.pos = { x: 5.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sent.length = 0;
  click();
  ok('right-click from north opens back editor on rot 0', s.sent.some((p) => p.name === 'open_sign_entity' && p.side === 'back'), JSON.stringify(s.sent.filter((p) => p.name === 'open_sign_entity')));
  ok('back editor open seeds back lines', s.sent.some((p) => p.name === 'update_sign' && p.side === 'back' && p.lines[0] === JSON.stringify({ text: 'IB1' })));

  // Wall hanging sign facing north: front on north (-Z) side.
  s.putState(6, 64, 6, stateWith263('oak_wall_hanging_sign', { facing: 'north', waterlogged: 'false' }));
  s.hangingSigns.set('6,64,6', createHangingSignData263({ front: { lines: ['WF'] }, back: { lines: ['WB'] } }));
  const wallClick = () => s.onPlace({ location: { x: 6, y: 64, z: 6 }, face: 3, item: null, cx: 8, cy: 8, cz: 8 });
  s.pos = { x: 6.5, y: 64, z: 3.5, yaw: 0, pitch: 0 };
  s.sent.length = 0;
  wallClick();
  ok('wall north right-click from north opens front', s.sent.some((p) => p.name === 'open_sign_entity' && p.side === 'front'));
  s.pos = { x: 6.5, y: 64, z: 9.5, yaw: 0, pitch: 0 };
  s.sent.length = 0;
  wallClick();
  ok('wall north right-click from south opens back', s.sent.some((p) => p.name === 'open_sign_entity' && p.side === 'back'));

  // Source guards for side-carrying packets.
  const ssrc = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
  ok('server sends side on hanging update_sign', /name: 'update_sign'[^\n]*side: editSide/.test(ssrc));
  ok('server sends side on open_sign_entity', /name: 'open_sign_entity', location: \{ x, y, z \}, side: editSide/.test(ssrc));
  ok('server right-click computes facing side', /hangingSignPlayerSide263\(clickedName263, hangProps/.test(ssrc));
  const transport = fs.readFileSync(root + 'app/js/local/transport.js', 'utf8');
  ok('transport decodes real 26.3 sign_update (0x3E) with SignTextSlot', /decodeSignUpdate263/.test(transport) && /id === 0x3e/.test(transport));
  ok('transport legacy update_sign no longer has a trailing side byte', !/r\.remaining\(\) > 0\).*p\.side = r\.u8\(\) === 1/.test(transport));
}

console.log(`\nhanging-signs263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures.slice(0, 40)) console.log('FAILED: ' + f); process.exit(1); }
