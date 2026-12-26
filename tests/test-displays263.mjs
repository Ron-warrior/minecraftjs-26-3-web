// Real 26.3 display entities (item_display, block_display, text_display).
//
// Sources checked here against Minecraft 26.3 Display.java:
//   * 3 entity types: item_display 73, block_display 15, text_display 135,
//     0 x 0 dimensions (161-entry entity registry);
//   * defaults (transformation identity, billboard fixed, view_range 1,
//     shadow_strength 1, glow -1, brightness null; text line_width 200,
//     background 0x40000000, text_opacity -1, flags 0);
//   * teleport_duration clamps to 0..59, brightness packs block << 4 | sky << 20;
//   * SNBT placement (/summon style), real 26.3 block state ids, item stack and
//     item_display context, text flags/alignment;
//   * transformation interpolation progress and slerp/lerp midpoint;
//   * billboard modes fixed, vertical, horizontal, center;
//   * state sync packets, spawn re-emit and save persistence (pack/load + NBT).
// Run: node tests/test-displays263.mjs
import fs from 'node:fs';
import {
  DISPLAY_ENTITY_NAMES263, DISPLAY_BILLBOARDS263, ITEM_DISPLAY_CONTEXTS263, TEXT_FLAGS263,
  TEXT_DEFAULT_BACKGROUND263, TEXT_DEFAULT_LINE_WIDTH263, TEXT_DEFAULT_OPACITY263,
  displayType263, displayEntityNameForKind263, parseDisplayInput263, parseDisplayData263,
  defaultDisplayData263, displayPacketData263, displaySpawnPacket263, createDisplay263,
  displayInterpolationProgress263, interpolateDisplay263, argbLerp263, sampleDisplay263,
  updateDisplay263, teleportDisplay263, displayTick263, spawnDisplays263, packDisplays263,
  loadDisplays263, displayNbt263, displayFromNbt263, resolveBlockState263,
  parseTransformation263, parseBrightness263, packBrightness263, unpackBrightness263,
  transformMatrix263, billboardRotation263, billboardId263, itemDisplayContext263,
  textJson263, alignFromFlags263, quatNormalize263, slerpQuat263,
} from '../app/js/local/vanilla26/display263.js';
import { initBlocks263, getBlock263ByName } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initLive263 } from '../app/js/world/live263.js';
import { getEntity263ByName } from '../app/js/world/entities263.js';
import {
  displayItemContextTransform263, displayTextFormattedString, wrapDisplayText,
  displayTextStyle, TEXT_DEFAULT_BACKGROUND_OPACITY263,
} from '../app/js/render/other-entities263.js';
import { applyTransform } from '../app/js/render/item-renderer.js';
import { Node } from '../app/js/gfx/scene.js';
import { FontRenderer, hexColorAt, stripFontCodes } from '../app/js/gui/font.js';
import { buildTextMeshes } from '../app/js/render/text-mesh.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initLive263({ blocks: blocks18, items: items18 });

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;
const nearArr = (a, b, eps = 1e-4) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => near(v, b[i], eps));

function makeServer() {
  const s = {
    sent: [], nextEid: 1000, tickN: 0, displays: new Map(),
    send(p) { this.sent.push(p); },
    itemId263ForDrop(name) {
      const row = items18.find((r) => r && r.name === name);
      return row ? row.id : null;
    },
  };
  return s;
}

// ---- 1. real 26.3 entity registry counts and display ids -------------------
{
  const ents = entities263.entities;
  ok('entity registry has 161 types', ents.length === 161, String(ents.length));
  ok('other entity types = 73, mobs = 87, player = 1',
    ents.filter((e) => e.type === 'other').length === 73 &&
    ents.filter((e) => e.type === 'mob').length === 87 &&
    ents.filter((e) => e.type === 'player').length === 1);
  ok('3 display entity names', DISPLAY_ENTITY_NAMES263.length === 3 && DISPLAY_ENTITY_NAMES263.join(',') === 'item_display,block_display,text_display');
  for (const [name, id] of [['item_display', 73], ['block_display', 15], ['text_display', 135]]) {
    const reg = getEntity263ByName(name);
    const info = displayType263(name);
    ok(`${name} registry entry`, !!reg && reg.id === id && reg.width === 0 && reg.height === 0, JSON.stringify(reg));
    ok(`${name} displayType263`, !!info && info.entityId === id && info.entityName === name && info.fullName === 'minecraft:' + name && info.width === 0 && info.height === 0, JSON.stringify(info));
  }
  ok('short aliases item/block/text resolve', displayType263('item').entityName === 'item_display' &&
    displayType263('block').entityName === 'block_display' && displayType263('text').entityName === 'text_display');
  ok('minecraft: prefix accepted', displayType263('minecraft:item_display').entityId === 73);
  ok('unknown display type is null', displayType263('armor_stand') === null && displayType263('nope') === null);
  ok('displayEntityNameForKind263', displayEntityNameForKind263('text') === 'minecraft:text_display');
}

// ---- 2. defaults from Display.java -----------------------------------------
{
  for (const kind of ['item', 'block', 'text']) {
    const d = defaultDisplayData263(kind);
    ok(`${kind} default transformation identity`, nearArr(d.transformation.translation, [0, 0, 0]) &&
      nearArr(d.transformation.scale, [1, 1, 1]) && nearArr(d.transformation.left_rotation, [0, 0, 0, 1]) &&
      nearArr(d.transformation.right_rotation, [0, 0, 0, 1]), JSON.stringify(d.transformation));
    ok(`${kind} defaults`, d.interpolation_duration === 0 && d.start_interpolation === 0 && d.teleport_duration === 0 &&
      d.billboard === 'fixed' && d.brightness === null && d.view_range === 1 && d.shadow_radius === 0 &&
      d.shadow_strength === 1 && d.width === 0 && d.height === 0 && d.glow_color_override === -1, JSON.stringify(d));
  }
  const bi = defaultDisplayData263('block');
  ok('block_display default block_state is air', bi.block_state.name === 'minecraft:air' && bi.block_state.state === getBlock263ByName('air').defaultState);
  const ii = defaultDisplayData263('item');
  ok('item_display default item empty and context none', ii.item === null && ii.item_stack === null && ii.item_display === 'none');
  const ti = defaultDisplayData263('text');
  ok('text_display defaults (line_width 200, background 1073741824, opacity -1, flags 0)',
    ti.text === '' && ti.line_width === 200 && ti.background === 1073741824 && ti.text_opacity === -1 &&
    ti.flags === 0 && ti.alignment === 'center' && ti.shadow === false && ti.see_through === false && ti.default_background === false,
    JSON.stringify(ti));
  ok('text constants', TEXT_DEFAULT_LINE_WIDTH263 === 200 && TEXT_DEFAULT_BACKGROUND263 === 1073741824 && TEXT_DEFAULT_OPACITY263 === -1);
  ok('billboard modes = fixed, vertical, horizontal, center', DISPLAY_BILLBOARDS263.join(',') === 'fixed,vertical,horizontal,center');
  ok('billboard ids 0..3', billboardId263('fixed') === 0 && billboardId263('vertical') === 1 && billboardId263('horizontal') === 2 && billboardId263('center') === 3);
  ok('item display contexts = 10 real names', ITEM_DISPLAY_CONTEXTS263.length === 10 &&
    ITEM_DISPLAY_CONTEXTS263[0] === 'none' && ITEM_DISPLAY_CONTEXTS263[6] === 'gui' &&
    ITEM_DISPLAY_CONTEXTS263[8] === 'fixed' && ITEM_DISPLAY_CONTEXTS263[9] === 'on_shelf' &&
    itemDisplayContext263('gui') === 'gui' && itemDisplayContext263(4) === 'firstperson_righthand' && itemDisplayContext263('bogus') === 'none');
}

// ---- 3. SNBT placement: block_display --------------------------------------
{
  const s = makeServer();
  const snbt = '{transformation:{translation:[0.5f,1f,0f],scale:[2f,2f,2f],left_rotation:[0f,0.7071068f,0f,0.7071068f]},' +
    'billboard:"vertical",interpolation_duration:10,start_interpolation:2,teleport_duration:100,' +
    'brightness:{sky:15,block:4},block_state:"minecraft:oak_stairs[facing=east,half=top]",view_range:0.5,shadow_radius:1.5,shadow_strength:0.25,glow_color_override:16711680}';
  const rec = createDisplay263(s, 'block_display', 1, 64, 2, snbt);
  ok('block display eid assigned from nextEid', rec.eid === 1000 && s.nextEid === 1001);
  ok('block display stored in s.displays', s.displays.get(1000) === rec && s.displays.size === 1);
  const d = rec.data;
  ok('SNBT transformation parsed', nearArr(d.transformation.translation, [0.5, 1, 0]) && nearArr(d.transformation.scale, [2, 2, 2]) &&
    nearArr(d.transformation.left_rotation, [0, 0.7071068, 0, 0.7071068]) && nearArr(d.transformation.right_rotation, [0, 0, 0, 1]), JSON.stringify(d.transformation));
  ok('SNBT billboard vertical', d.billboard === 'vertical');
  ok('SNBT interpolation fields', d.interpolation_duration === 10 && d.start_interpolation === 2);
  ok('teleport_duration clamps to 0..59 (100 -> 59)', d.teleport_duration === 59, String(d.teleport_duration));
  ok('brightness parsed', d.brightness && d.brightness.sky === 15 && d.brightness.block === 4, JSON.stringify(d.brightness));
  ok('brightness packs block<<4 | sky<<20', packBrightness263({ block: 4, sky: 15 }) === ((4 << 4) | (15 << 20)) &&
    unpackBrightness263(packBrightness263({ block: 4, sky: 15 })).block === 4 && unpackBrightness263(-1) === null);
  ok('block_state resolved through 26.3 blocks registry', d.block_state.name === 'minecraft:oak_stairs' &&
    d.block_state.properties.facing === 'east' && d.block_state.properties.half === 'top' &&
    Number.isInteger(d.block_state.state) && d.block_state.state >= getBlock263ByName('oak_stairs').minStateId &&
    d.block_state.state <= getBlock263ByName('oak_stairs').maxStateId, JSON.stringify(d.block_state));
  ok('block_state differs from default oak_stairs (top/east applied)', d.block_state.state !== getBlock263ByName('oak_stairs').defaultState);
  ok('other Display fields parsed', d.view_range === 0.5 && d.shadow_radius === 1.5 && d.shadow_strength === 0.25 && d.glow_color_override === 16711680);
  ok('spawn packet shape', s.sent.length === 1 && s.sent[0].name === 'spawn_entity_display' && s.sent[0].entityId === 1000 &&
    s.sent[0].displayType === 'block' && s.sent[0].name263 === 'minecraft:block_display' &&
    s.sent[0].entity263.id === 15 && s.sent[0].entity263.width === 0 && s.sent[0].entity263.height === 0 &&
    s.sent[0].data.block_state.name === 'minecraft:oak_stairs', JSON.stringify(s.sent[0]));
  ok('spawn packet carries real 26.3 state id', s.sent[0].data.block_state.state === d.block_state.state);
  ok('block_display spawn metadata index 23 is the real 26.3 block state id', s.sent[0].metadata[23] === d.block_state.state && s.sent[0].metadata[15] === 1, JSON.stringify([s.sent[0].metadata[23], s.sent[0].metadata[15]]));
  // Unknown block name falls back to air (vanilla BlockState.CODEC default).
  const fb = resolveBlockState263('minecraft:not_a_block[foo=bar]');
  ok('unknown block_state falls back to air', fb.name === 'minecraft:air' && fb.state === getBlock263ByName('air').defaultState, JSON.stringify(fb));
  const comp = resolveBlockState263({ Name: 'minecraft:stone', Properties: {} });
  ok('compound block_state {Name, Properties}', comp.name === 'minecraft:stone' && comp.state === getBlock263ByName('stone').defaultState);
  const badProp = resolveBlockState263('minecraft:oak_stairs[facing=bogus]');
  ok('invalid block_state property falls back to air (BlockState.CODEC orElse AIR)', badProp.name === 'minecraft:air' && badProp.state === getBlock263ByName('air').defaultState, JSON.stringify(badProp));
}

// ---- 4. SNBT placement: item_display and text_display ----------------------
{
  const s = makeServer();
  const item = createDisplay263(s, 'item', 3, 64, 4, '{item:{id:"minecraft:diamond_sword",count:1},item_display:"gui",billboard:"center"}');
  ok('item display kind/name', item.displayType === 'item' && item.entityName === 'item_display' && item.entityId === 73);
  ok('item_display stack parsed', item.data.item && item.data.item.name === 'minecraft:diamond_sword' && item.data.item.count === 1);
  ok('item_display live stack resolved to row id 276', item.data.item_stack && item.data.item_stack.id === 276 && item.data.item_stack.count === 1, JSON.stringify(item.data.item_stack));
  ok('item_display context gui', item.data.item_display === 'gui');
  ok('item display spawn packet', s.sent.at(-1).name === 'spawn_entity_display' && s.sent.at(-1).entity263.id === 73 &&
    s.sent.at(-1).name263 === 'minecraft:item_display' && s.sent.at(-1).data.item.name === 'minecraft:diamond_sword');
  ok('item_display spawn metadata real indices 23 stack and 24 context', s.sent.at(-1).metadata[23] && s.sent.at(-1).metadata[23].id === 276 && s.sent.at(-1).metadata[23].count === 1 && s.sent.at(-1).metadata[24] === 6, JSON.stringify([s.sent.at(-1).metadata[23], s.sent.at(-1).metadata[24]]));
  // No server resolver: display metadata still resolves the live stack row from the item name.
  const bareServer = { displays: new Map(), nextEid: 2000, tickN: 0, sent: [], send(p) { this.sent.push(p); } };
  createDisplay263(bareServer, 'item_display', 0, 64, 0, { item: { name: 'minecraft:diamond', count: 2 } });
  ok('item_display metadata resolves a live stack id without a server resolver', bareServer.sent[0].metadata[23] && bareServer.sent[0].metadata[23].id === 264 && bareServer.sent[0].metadata[23].count === 2, JSON.stringify(bareServer.sent[0].metadata[23]));

  const text = createDisplay263(s, 'text_display', 5, 65, 6,
    '{text:{text:"Hello",color:"red"},alignment:"left",shadow:true,see_through:true,default_background:true,background:123,text_opacity:200,line_width:80}');
  ok('text display kind/name', text.displayType === 'text' && text.entityName === 'text_display' && text.entityId === 135);
  ok('text component parsed', text.data.text && text.data.text.text === 'Hello' && text.data.text.color === 'red', JSON.stringify(text.data.text));
  ok('text_json computed', text.data.text_json === JSON.stringify({ text: 'Hello', color: 'red' }), text.data.text_json);
  ok('text flags: shadow|see_through|default_background|align_left = 15', text.data.flags === (1 | 2 | 4 | 8) && text.data.flags === 15, String(text.data.flags));
  ok('text booleans and alignment mirrored', text.data.shadow === true && text.data.see_through === true &&
    text.data.default_background === true && text.data.alignment === 'left');
  ok('text line_width/background/text_opacity', text.data.line_width === 80 && text.data.background === 123 && text.data.text_opacity === 200);
  ok('text alignFromFlags263', alignFromFlags263(0) === 'center' && alignFromFlags263(8) === 'left' && alignFromFlags263(16) === 'right' && alignFromFlags263(1 | 2 | 4) === 'center');
  ok('text spawn packet', s.sent.at(-1).entity263.id === 135 && s.sent.at(-1).data.text_json === text.data.text_json);
  ok('text_display spawn metadata real indices 23..27 (opacity signed BYTE, flags 15)', s.sent.at(-1).metadata[23] && String(s.sent.at(-1).metadata[23]).includes('Hello') && s.sent.at(-1).metadata[24] === 80 && s.sent.at(-1).metadata[25] === 123 && s.sent.at(-1).metadata[26] === -56 && s.sent.at(-1).metadata[27] === 15, JSON.stringify([23, 24, 25, 26, 27].map((i) => s.sent.at(-1).metadata[i])));

  const rotated = createDisplay263(s, 'text_display', 7, 65, 8, '{Rotation:[90f,15.5f],text:"rot"}');
  ok('SNBT Rotation:[yaw,pitch] sets entity yaw/pitch and prev values', rotated.yaw === 90 && rotated.pitch === 15.5 && rotated.prevYaw === 90 && rotated.prevPitch === 15.5, JSON.stringify({ yaw: rotated.yaw, pitch: rotated.pitch }));
  ok('spawn packet carries Rotation yaw/pitch', s.sent.at(-1).yaw === 90 && s.sent.at(-1).pitch === 15.5);
  const lowerRot = createDisplay263(s, 'item_display', 7, 65, 8, { yaw: 30, pitch: -5 });
  ok('lowercase yaw/pitch input still works', lowerRot.yaw === 30 && lowerRot.pitch === -5);

  // Right alignment and clearing flags through booleans.
  const text2 = createDisplay263(s, 'text_display', 0, 64, 0, '{alignment:"right",shadow:false,text_opacity:-1}');
  ok('right alignment flag only', text2.data.flags === TEXT_FLAGS263.ALIGN_RIGHT && text2.data.alignment === 'right' && text2.data.shadow === false);
  const updated = parseDisplayData263(s, 'text', { alignment: 'center', shadow: true }, text2.data);
  ok('alignment center clears left/right bits', updated.flags === TEXT_FLAGS263.SHADOW && updated.alignment === 'center' && updated.shadow === true);
  ok('textJson263 literal string', textJson263('Hi') === '{"text":"Hi"}' && textJson263('') === '{"text":""}');
  // SNBT literal edits against earlier values keep old fields (merge on base).
  ok('parseDisplayData263 keeps base fields not in update', updated.line_width === 200 && updated.background === 1073741824);
}

// ---- 5. interpolation progress and slerp/lerp ------------------------------
{
  const s = makeServer();
  s.tickN = 100;
  const rec = createDisplay263(s, 'block_display', 0, 64, 0,
    '{transformation:{translation:[0f,0f,0f],scale:[1f,1f,1f]},interpolation_duration:10,start_interpolation:2}');
  ok('create interpolationStartTick = tick + start_interpolation', rec.interpolationStartTick === 102, String(rec.interpolationStartTick));
  s.tickN = 100;
  s.sent.length = 0;
  const upd = updateDisplay263(s, rec.eid, '{transformation:{translation:[10f,0f,0f],scale:[3f,3f,3f],left_rotation:[0f,0.7071068f,0f,0.7071068f]}}');
  ok('update keeps previous data snapshot', !!upd.prevData && nearArr(upd.prevData.transformation.translation, [0, 0, 0]));
  ok('update sets new data', nearArr(upd.data.transformation.translation, [10, 0, 0]) && nearArr(upd.data.transformation.scale, [3, 3, 3]));
  ok('update restarts interpolation at tick + new start_interpolation', upd.interpolationStartTick === 102, String(upd.interpolationStartTick));
  const pkt = s.sent.find((q) => q.name === 'display_update');
  ok('display_update packet shape', pkt && pkt.name === 'display_update' && pkt.entityId === rec.eid &&
    pkt.interpolationStart === 100 && pkt.data.transformation.translation[0] === 10 && pkt.data.billboard === 'fixed', JSON.stringify(pkt));
  ok('progress: before start = 0', displayInterpolationProgress263(upd, 101, 0) === 0);
  ok('progress: at start = 0', displayInterpolationProgress263(upd, 102, 0) === 0);
  ok('progress: midpoint = 0.5', near(displayInterpolationProgress263(upd, 107, 0), 0.5));
  ok('progress: partial tick', near(displayInterpolationProgress263(upd, 106, 0.5), 0.45));
  ok('progress: end = 1', displayInterpolationProgress263(upd, 112, 0) === 1 && displayInterpolationProgress263(upd, 500, 0) === 1);
  ok('progress: duration 0 -> 1', displayInterpolationProgress263({ data: { interpolation_duration: 0 }, interpolationStartTick: 0 }, 0, 0) === 1);
  const mid = interpolateDisplay263(upd.prevData, upd.data, 0.5);
  ok('interpolate midpoint translation', nearArr(mid.transformation.translation, [5, 0, 0], 1e-5), JSON.stringify(mid.transformation.translation));
  ok('interpolate midpoint scale', nearArr(mid.transformation.scale, [2, 2, 2], 1e-5), JSON.stringify(mid.transformation.scale));
  ok('interpolate midpoint left_rotation slerp 90deg Y',
    near(mid.transformation.left_rotation[1], 0.3826834, 1e-4) && near(mid.transformation.left_rotation[3], 0.9238795, 1e-4) &&
    near(mid.transformation.left_rotation[0], 0) && near(mid.transformation.left_rotation[2], 0),
    JSON.stringify(mid.transformation.left_rotation));
  ok('slerp endpoints preserve quaternion', nearArr(slerpQuat263([0, 0, 0, 1], [0, 0.7071068, 0, 0.7071068], 0), [0, 0, 0, 1]) &&
    nearArr(slerpQuat263([0, 0, 0, 1], [0, 0.7071068, 0, 0.7071068], 1), [0, 0.7071068, 0, 0.7071068], 1e-3));
  ok('quatNormalize263 identity fallback', nearArr(quatNormalize263([0, 0, 0, 0]), [0, 0, 0, 1]));
  ok('sample at start returns previous', nearArr(sampleDisplay263(upd, 102).transformation.translation, [0, 0, 0]));
  ok('sample mid returns half', nearArr(sampleDisplay263(upd, 107).transformation.translation, [5, 0, 0], 1e-5));
  ok('sample after end returns new', nearArr(sampleDisplay263(upd, 112).transformation.translation, [10, 0, 0]));
  // Shadow/text interpolation fields.
  const interp2 = interpolateDisplay263(
    { transformation: parseTransformation263({}), shadow_radius: 0, shadow_strength: 1, text_opacity: 0, background: 0x00000000 },
    { transformation: parseTransformation263({}), shadow_radius: 2, shadow_strength: 0, text_opacity: 200, background: 0xffffffff },
    0.5);
  ok('interpolate shadow radius/strength', near(interp2.shadow_radius, 1) && near(interp2.shadow_strength, 0.5));
  ok('interpolate text opacity linear', interp2.text_opacity === 100, String(interp2.text_opacity));
  ok('ARGB lerp midpoint 0x00000000 -> 0xFFFFFFFF', argbLerp263(0, 0xffffffff, 0.5) === 0x7f7f7f7f, argbLerp263(0, 0xffffffff, 0.5).toString(16));
  // displayTick clears prevData once interpolation ends.
  s.tickN = 113;
  displayTick263(s);
  ok('displayTick ends interpolation', upd.prevData === null && nearArr(sampleDisplay263(upd, 113).transformation.translation, [10, 0, 0]));
  // teleport sends entity_teleport with teleport_duration.
  teleportDisplay263(s, rec.eid, 4, 70, -2, 90, 15);
  const tp = s.sent.at(-1);
  ok('teleport packet', tp.name === 'entity_teleport' && tp.entityId === rec.eid && tp.x === 4 && tp.y === 70 && tp.z === -2 && tp.teleport_duration === 0);
}

// ---- 6. transform matrix and billboard rotation -----------------------------
{
  const ident = transformMatrix263(parseTransformation263({}));
  ok('transformMatrix identity', nearArr(ident, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  const m = transformMatrix263(parseTransformation263({ translation: [1, 2, 3], scale: [2, 2, 2] }));
  ok('transformMatrix translation at 12..14', near(m[12], 1) && near(m[13], 2) && near(m[14], 3) && m[15] === 1);
  ok('transformMatrix scale diagonal', near(m[0], 2) && near(m[5], 2) && near(m[10], 2));
  const rot = transformMatrix263(parseTransformation263({ left_rotation: [0, 0.7071068, 0, 0.7071068] }));
  ok('transformMatrix left rotation 90deg Y', near(rot[0], 0, 1e-3) && near(rot[2], -1, 1e-3) && near(rot[8], 1, 1e-3) && near(rot[10], 0, 1e-3), JSON.stringify(rot));
  const fixed = billboardRotation263('fixed', 90, 30);
  ok('billboard fixed identity', nearArr(fixed, [0, 0, 0, 1]));
  const vert = billboardRotation263('vertical', 90, 30);
  ok('billboard vertical = yaw only', near(vert[0], 0) && near(vert[2], 0) && Math.abs(vert[1]) > 0.1 && Math.abs(vert[3]) > 0.1, JSON.stringify(vert));
  const horiz = billboardRotation263('horizontal', 90, 30);
  ok('billboard horizontal = pitch only', Math.abs(horiz[0]) > 0.1 && near(horiz[1], 0) && near(horiz[2], 0), JSON.stringify(horiz));
  const center = billboardRotation263('center', 90, 30);
  ok('billboard center combines yaw and pitch', Math.abs(center[0]) > 0.1 && Math.abs(center[1]) > 0.1 && near(quatNormalize263(center.reduce((a, v) => a + v * v, 0) ? center : [0, 0, 0, 1])[3], center[3] / Math.hypot(...center)));
  ok('billboard mode aliases', nearArr(billboardRotation263(0, 90, 30), [0, 0, 0, 1]) && nearArr(billboardRotation263('CENTER', 0, 0), [0, 0, 0, 1]));
}

// ---- 7. state sync, re-emit and persistence --------------------------------
{
  const s = makeServer();
  const a = createDisplay263(s, 'item_display', 1.5, 64, 2.5, '{item:{id:"minecraft:apple",count:3},item_display:"ground",billboard:"vertical",view_range:2f}');
  const b = createDisplay263(s, 'text_display', -3, 70, 8, '{text:"Sign",alignment:"center",background:0,default_background:false,shadow:true}');
  const c = createDisplay263(s, 'block_display', 0, 64, 0, '{block_state:"minecraft:oak_stairs[facing=east,half=top]"}');
  ok('three displays created', s.displays.size === 3 && a.eid === 1000 && b.eid === 1001 && c.eid === 1002);

  // pack -> JSON -> load assigns no live eids; spawnDisplays re-emits them.
  const packed = JSON.parse(JSON.stringify(packDisplays263(s)));
  ok('packDisplays263 gives 3 plain records', packed.length === 3 && packed[0].displayType === 'item' && packed[0].data.item.name === 'minecraft:apple' &&
    packed[1].data.text === 'Sign' && packed[2].data.block_state.name === 'minecraft:oak_stairs', JSON.stringify(packed[0]).slice(0, 200));
  const s2 = makeServer();
  s2.nextEid = 5000;
  const loaded = loadDisplays263(s2, packed);
  ok('loadDisplays263 restores 3 displays without live eids', loaded.size === 3 && [...loaded.values()].every((d) => d.eid === null && d.fullName && d.entityName) &&
    [...loaded.values()][0].data.item.name === 'minecraft:apple' && [...loaded.values()][0].data.item_stack && [...loaded.values()][0].data.item_stack.id === 260);
  ok('loaded block_state keeps real 26.3 state id', [...loaded.values()][2].data.block_state.state === c.data.block_state.state);
  s2.sent.length = 0;
  spawnDisplays263(s2);
  const spawned = s2.sent.filter((p) => p.name === 'spawn_entity_display');
  ok('spawnDisplays263 re-emits all 3 with fresh eids', spawned.length === 3 && spawned[0].entityId === 5000 && spawned[1].entityId === 5001 && spawned[2].entityId === 5002 &&
    [...s2.displays.keys()].join(',') === '5000,5001,5002');
  ok('re-emitted packets carry 26.3 entity263 ids', spawned.map((p) => p.entity263.id).join(',') === '73,135,15');

  // 26.3 NBT persistence round trip.
  const nbt = JSON.parse(JSON.stringify(displayNbt263(a)));
  ok('displayNbt263 shape', nbt.id === 'minecraft:item_display' && nearArr(nbt.Pos, [1.5, 64, 2.5]) && nearArr(nbt.Rotation, [0, 0]) &&
    nbt.billboard === 'vertical' && nbt.item.id === 'minecraft:apple' && nbt.item.count === 3 && nbt.item_display === 'ground' &&
    nbt.transformation && nearArr(nbt.transformation.translation, [0, 0, 0]) && nbt.interpolation_duration === 0 && nbt.view_range === 2, JSON.stringify(nbt));
  const nb = JSON.parse(JSON.stringify(displayNbt263(b)));
  ok('text display NBT fields', nb.id === 'minecraft:text_display' && nb.text === 'Sign' && nb.line_width === 200 && nb.background === 0 &&
    nb.shadow === true && nb.see_through === false && nb.default_background === false && nb.alignment === 'center', JSON.stringify(nb));
  const s3 = makeServer();
  const fromNbt = displayFromNbt263(s3, nbt);
  ok('displayFromNbt263 restores item display', fromNbt.displayType === 'item' && fromNbt.entityId === 73 && nearArr([fromNbt.x, fromNbt.y, fromNbt.z], [1.5, 64, 2.5]) &&
    fromNbt.data.item.name === 'minecraft:apple' && fromNbt.data.item_display === 'ground' && fromNbt.data.billboard === 'vertical' && fromNbt.data.view_range === 2,
    JSON.stringify({ x: fromNbt.x, data: fromNbt.data }));
  const fromText = displayFromNbt263(makeServer(), nb);
  ok('displayFromNbt263 restores text display flags/text', fromText.displayType === 'text' && fromText.data.text === 'Sign' &&
    fromText.data.flags === 1 && fromText.data.alignment === 'center' && fromText.data.text_json === '{"text":"Sign"}');
  const fromBlock = displayFromNbt263(makeServer(), JSON.parse(JSON.stringify(displayNbt263(c))));
  ok('displayFromNbt263 restores block_display state', fromBlock.displayType === 'block' &&
    fromBlock.data.block_state.name === 'minecraft:oak_stairs' && fromBlock.data.block_state.state === c.data.block_state.state);
  ok('Rotation restored from NBT', (() => {
    const n = { ...nbt, Rotation: [90, 15] };
    const r = displayFromNbt263(makeServer(), n);
    return r.yaw === 90 && r.pitch === 15;
  })());
}

// ---- 8. item-display context transforms, shadows and formatted text --------
{
  const modelDisplay = {
    ground: { rotation: [0, 0, 0], translation: [0, 2, 0], scale: [0.5, 0.5, 0.5] },
    head: { rotation: [0, 180, 0], translation: [0, 13, 7], scale: [1, 1, 1] },
    thirdperson_righthand: { rotation: [0, 0, 0], translation: [0, 3, 1], scale: [0.55, 0.55, 0.55] },
    firstperson_righthand: { rotation: [0, -90, 25], translation: [1.13, 3.2, 1.13], scale: [0.68, 0.68, 0.68] },
    fixed: { rotation: [0, 180, 0], translation: [0, 0, 0], scale: [1, 1, 1] },
    on_shelf: { rotation: [0, 0, 0], translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] },
  };
  ok('item context ground selects the ground transform', displayItemContextTransform263({ item_display: 'ground' }, modelDisplay) === modelDisplay.ground);
  ok('item context none has no transform', displayItemContextTransform263({ item_display: 'none' }, modelDisplay) === null);
  ok('thirdperson_lefthand falls back to thirdperson_righthand like ItemTransforms',
    displayItemContextTransform263({ item_display: 'thirdperson_lefthand' }, modelDisplay) === modelDisplay.thirdperson_righthand);
  ok('firstperson_lefthand falls back to firstperson_righthand',
    displayItemContextTransform263({ item_display: 'firstperson_lefthand' }, modelDisplay) === modelDisplay.firstperson_righthand);
  ok('numeric context 7 resolves ground', displayItemContextTransform263({ item_display: 7 }, modelDisplay) === modelDisplay.ground);
  ok('on_shelf uses the on_shelf transform', displayItemContextTransform263({ item_display: 'on_shelf' }, modelDisplay) === modelDisplay.on_shelf);
  ok('missing transform returns null', displayItemContextTransform263({ item_display: 'gui' }, modelDisplay) === null);
  const node = new Node();
  applyTransform(node, modelDisplay.head);
  ok('ItemTransform translation uses 1/16 blocks and clamps to +/-5 blocks (26.3 MAX_TRANSLATION)',
    near(node.position.x, 0) && near(node.position.y, 13 / 16) && near(node.position.z, 7 / 16),
    JSON.stringify([node.position.x, node.position.y, node.position.z]));
  applyTransform(node, { translation: [999, -999, 80], rotation: [0, 0, 0], scale: [9, -9, 2] });
  ok('ItemTransform clamps translation to +/-5 blocks and scale to +/-4',
    near(node.position.x, 5) && near(node.position.y, -5) && near(node.position.z, 5) &&
    node.scale.x === 4 && node.scale.y === -4 && node.scale.z === 2,
    JSON.stringify([node.position.x, node.position.y, node.position.z, node.scale.x]));
  const fmt = displayTextFormattedString({ text: { text: 'Hi', color: 'red', bold: true,
    extra: [{ text: '!', color: '#0000ff', italic: true }] } });
  ok('text component keeps exact hex colour and style codes', fmt === '§c§lHi§r§#0000ff§l§o!', fmt);
  ok('text component translate substitutes with arguments and styles', (() => {
    const t = displayTextFormattedString({ text: { translate: '%1$s of %2$s', color: 'green', with: [{ text: 'A', bold: true }, { text: 'B' }] } });
    return t.includes('A') && t.includes(' of ') && t.includes('B') && t.includes('§a');
  })());
  const styleDefaultBg = displayTextStyle({ default_background: true });
  ok('default_background uses the 0.25 options background (0x3f000000)',
    styleDefaultBg.defaultBackground && styleDefaultBg.background === TEXT_DEFAULT_BACKGROUND_OPACITY263 &&
    TEXT_DEFAULT_BACKGROUND_OPACITY263 === 0x3f000000);
  const wrapped = wrapDisplayText({ text: { text: 'aa bb', color: 'red' }, line_width: 12 }, (s) => s.replace(/§./g, '').length * 6);
  ok('wrapped lines carry the active colour style to the next line',
    wrapped.length === 2 && wrapped.every((l) => l.includes('§c')) && wrapped.every((l) => l.replace(/§./g, '').length <= 2), JSON.stringify(wrapped));

  // Exact arbitrary hex colours in the font mesh path: §#RRGGBB is zero-width
  // style state; glyph colours (and vanilla shadow colour >> 2) stay exact.
  ok('hex colour helper parses only full 6-digit markers',
    hexColorAt('§#123456A', 0)?.rgb === 0x123456 && hexColorAt('§#123456A', 0)?.len === 8 &&
    hexColorAt('§#12345G', 0) === null && hexColorAt('§#12345', 0) === null && hexColorAt('x§#ABCDEF', 1)?.rgb === 0xabcdef);
  ok('stripFontCodes removes hex and legacy codes', stripFontCodes('§#123456Hi§c!§r') === 'Hi!');
  ok('exact hex component text emits §#RRGGBB without nearest legacy code',
    displayTextFormattedString({ text: { text: 'Hex', color: '#123456' } }) === '§#123456Hex' &&
    !displayTextFormattedString({ text: { text: 'Hex', color: '#123456' } }).includes('§1'));
  const fakeImg = { width: 128, height: 128, data: new Uint8Array(128 * 128 * 4).fill(255) };
  const fakeTex = { width: 128, height: 128 };
  const fontAssets = { version: 1, image: (p) => (p === 'font/ascii.png' ? fakeImg : null), texture: (p) => (p === 'font/ascii.png' ? fakeTex : null), glyphSizes: new Uint8Array(65536) };
  const font = new FontRenderer({ assets: fontAssets });
  ok('font width treats §#RRGGBB as zero-width', font.width('§#123456A') === font.width('A') && font.width('§#123456Hi') === font.width('Hi'));
  const hexLayout = font.layout('§#123456A', 0, 0, 0xffffff, true, 1);
  const shadowRgb = (0x123456 & 0xfcfcfc) >> 2;
  const rgbOf = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];
  const normalQuads = hexLayout.quads.filter((q) => near(q.color[0], 0x12 / 255, 1e-6) && near(q.color[1], 0x34 / 255, 1e-6) && near(q.color[2], 0x56 / 255, 1e-6));
  const shadowQuads = hexLayout.quads.filter((q) => near(q.color[0], ((shadowRgb >> 16) & 255) / 255, 1e-6) && near(q.color[1], ((shadowRgb >> 8) & 255) / 255, 1e-6) && near(q.color[2], (shadowRgb & 255) / 255, 1e-6));
  ok('font layout emits exact #123456 glyph colour (not nearest legacy colour)', normalQuads.length === 1 && hexLayout.quads.length === 2, JSON.stringify(hexLayout.quads.map((q) => q.color)));
  ok('font layout keeps vanilla shadow colour (colour & 0xFCFCFC) >> 2', shadowQuads.length === 1 && rgbOf(shadowRgb).join(',') === '4,13,21', String(shadowRgb));
  let meshData = null;
  const fakeDevice = { createMesh(_format, data) { meshData = data; return { data }; } };
  const meshList = buildTextMeshes(fakeDevice, font, [{ text: '§#123456A', x: 0, y: 0, color: 0xffffff, shadow: true, alpha: 1 }], [], 0);
  let meshNormal = 0, meshShadow = 0;
  for (let i = 0; meshData && i + 8 < meshData.length; i += 9) {
    const r = meshData[i + 5], g = meshData[i + 6], b = meshData[i + 7];
    if (near(r, 0x12 / 255, 1e-5) && near(g, 0x34 / 255, 1e-5) && near(b, 0x56 / 255, 1e-5)) meshNormal++;
    if (near(r, ((shadowRgb >> 16) & 255) / 255, 1e-5) && near(g, ((shadowRgb >> 8) & 255) / 255, 1e-5) && near(b, (shadowRgb & 255) / 255, 1e-5)) meshShadow++;
  }
  ok('buildTextMeshes carries exact hex colours and shadow vertices', meshList.length === 1 && meshNormal === 4 && meshShadow === 4, JSON.stringify({ n: meshNormal, s: meshShadow }));
  const hexWrap = wrapDisplayText({ text: { text: 'ab cd', color: '#123456' }, line_width: 20 }, (s) => font.width(s));
  ok('wrapped hex-colour lines keep the exact §#RRGGBB marker on both lines',
    hexWrap.length === 2 && hexWrap.every((l) => l.startsWith('§#123456')), JSON.stringify(hexWrap));
  const rendererSrc = fs.readFileSync(root + 'app/js/render/entity-renderer.js', 'utf8');
  const fontSrc = fs.readFileSync(root + 'app/js/gui/font.js', 'utf8');
  const otherSrc = fs.readFileSync(root + 'app/js/render/other-entities263.js', 'utf8');
  ok('display font mesh path has no nearest-legacy hex mapping',
    !otherSrc.includes('nearestLegacyColorCode') && fontSrc.includes('hexColorAt') &&
    rendererSrc.includes('const lineH = 10;') && rendererSrc.includes('holder.rotation.set(0, Math.PI, 0)') &&
    rendererSrc.includes('holder.scale.set(-0.025, -0.025, -0.025)'));
  ok('renderer uses the real context transform, Y flip and shadow radius/strength',
    rendererSrc.includes('OTHER.displayItemContextTransform263(data, io.model && io.model.display)') &&
    rendererSrc.includes('holder.rotation.set(0, Math.PI, 0)') &&
    rendererSrc.includes('_updateDisplayShadow(e, v, p, data)') &&
    rendererSrc.includes("v.kind !== 'display'") &&
    rendererSrc.includes('shadowGeometry(this.game.world, p, radius, pow)'));
  ok('text render uses exact 10px line height, -0.025 scale and width/height transform',
    rendererSrc.includes('const lineH = 10;') && rendererSrc.includes('holder.scale.set(-0.025, -0.025, -0.025)') &&
    rendererSrc.includes('shift.position.set(1 - maxW / 2, -height, 0)'));
  const itemSrc = fs.readFileSync(root + 'app/js/render/item-renderer.js', 'utf8');
  ok('display item path opts out of the builtin item flip', rendererSrc.includes('noBuiltinFlip: true') && itemSrc.includes('opts && opts.noBuiltinFlip'));
}

console.log(`displays263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
