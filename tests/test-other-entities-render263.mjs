// Renderer helpers for the item 3 entities (26.3 paintings, glow frames,
// map-in-frame, chest boats, minecarts, display entities, clouds).
// Run: node tests/test-other-entities-render263.mjs
import fs from 'node:fs';
import {
  PAINTING_VARIANTS, PAINTING_VARIANT_COUNT, LEGACY_PAINTING_TITLES,
  paintingVariantFor, paintingTexturePath, paintingBackTexturePath, paintingSize263,
  quatNormalize, quatMultiply, quatFromAxisAngle, quatSlerp,
  transformMatrix, mat4Multiply, normalizeTransformation,
  DISPLAY_BILLBOARDS, normalizeBillboard, billboardQuat, displayRenderMatrix,
  displayKindOf, displayDataOf, displayPrevDataOf, sampleDisplayData, displayInterpProgress,
  interpolateDisplayData, displayItemStack, displayBlockState, displayBlockLegacyCell,
  displayTextString, wrapDisplayText, displayTextStyle,
  isFilledMapStack, frameMapInfo, frameGlow, frameBakePlan,
  BOAT_WOODS, boatVisualInfo, MINECART_KINDS, cartTypeOf, cartDisplayCell,
  minecartTexturePath, minecartFallbackTexturePath, leashKnotTexturePath, leashKnotFallbackTexturePath,
  cloudKindOf,
} from '../app/js/render/other-entities263.js';
import * as DISPLAY from '../app/js/local/vanilla26/display263.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const arrNear = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));
const pngSize = (p) => { const b = fs.readFileSync(root + p); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

// ---- 1. 26.3 paintings: all 51 variants, real PNG sizes and textures ---------
ok('51 painting variants', PAINTING_VARIANT_COUNT === 51 && PAINTING_VARIANTS.length === 51, String(PAINTING_VARIANT_COUNT));
ok('painting variant ids are unique', new Set(PAINTING_VARIANTS.map((v) => v.id)).size === 51);
{
  let badSize = 0, missingTex = 0, badBlocks = 0;
  for (const v of PAINTING_VARIANTS) {
    const p = 'app/assets/minecraft/textures/' + v.texture;
    if (!fs.existsSync(root + p)) { missingTex++; continue; }
    const sz = pngSize(p);
    if (sz.w !== v.wPx || sz.h !== v.hPx) badSize++;
    if (v.width !== sz.w / 16 || v.height !== sz.h / 16 || v.width < 1 || v.width > 4 || v.height < 1 || v.height > 4) badBlocks++;
    if (paintingTexturePath(v) !== 'painting/' + v.id + '.png') badBlocks++;
  }
  ok('every painting variant texture exists', missingTex === 0, String(missingTex));
  ok('every painting PNG size matches wPx/hPx', badSize === 0, String(badSize));
  ok('every painting block size is PNG/16 in 1..4 blocks', badBlocks === 0, String(badBlocks));
}
ok('painting back texture exists', fs.existsSync(root + 'app/assets/minecraft/textures/' + paintingBackTexturePath()));
ok('new 26.3 painting backyard 3x4', (() => { const s = paintingSize263('backyard'); return s.wPx === 48 && s.hPx === 64 && s.width === 3 && s.height === 4; })());
ok('new 26.3 painting prairie_ride', paintingVariantFor('prairie_ride').id === 'prairie_ride' && paintingVariantFor('minecraft:prairie_ride').id === 'prairie_ride');
ok('legacy title SkullAndRoses maps to skull_and_roses', paintingVariantFor({ title: 'SkullAndRoses' }).id === 'skull_and_roses');
ok('legacy EnumArt keys (26) all resolve to real variants', Object.keys(LEGACY_PAINTING_TITLES).length === 26 &&
  Object.entries(LEGACY_PAINTING_TITLES).every(([t, id]) => paintingVariantFor(t).id === id));
ok('painting title resolves', paintingVariantFor({ title: 'Kebab med tre pepperoni' }).id === 'kebab');
ok('painting entity variant field resolves', paintingVariantFor({ variant: 'changing' }).id === 'changing');
ok('unknown painting falls back to kebab', paintingVariantFor({ title: 'NoSuchPainting' }).id === 'kebab');
ok('painting texture path uses individual 26.3 PNG', paintingTexturePath('kebab') === 'painting/kebab.png');

// ---- 2. transform / quaternion math matches the 26.3 display module --------
ok('identity quaternion', arrNear(quatNormalize([0, 0, 0, 2]), [0, 0, 0, 1]));
ok('quaternion multiplication identity', arrNear(quatMultiply([0, 0, 0, 1], [0.5, 0.5, 0.5, 0.5]), [0.5, 0.5, 0.5, 0.5]));
{
  const a = quatFromAxisAngle(0, 1, 0, Math.PI / 2);
  const h = quatSlerp([0, 0, 0, 1], a, 0.5);
  ok('slerp halfway is 45 degrees', near(Math.abs(h[1]), Math.sin(Math.PI / 8), 1e-6));
  ok('slerp endpoints', arrNear(quatSlerp([0, 0, 0, 1], a, 0), [0, 0, 0, 1]) && arrNear(quatSlerp([0, 0, 0, 1], a, 1), a));
}
ok('identity transform matrix', arrNear(transformMatrix({}), [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
{
  const m = transformMatrix({ translation: [1, 2, 3], scale: [2, 3, 4] });
  ok('translation in column-major m[12..14]', m[12] === 1 && m[13] === 2 && m[14] === 3 && m[15] === 1);
  ok('scale on the diagonal', m[0] === 2 && m[5] === 3 && m[10] === 4);
}
{
  // 90 degrees about Y maps local +X to (0, 0, -1) in JOML column-major form
  const q = quatFromAxisAngle(0, 1, 0, Math.PI / 2);
  const m = transformMatrix({ left_rotation: q });
  ok('Y rotation matrix matches quaternion convention', near(m[0], 0) && near(m[2], -1) && near(m[8], 1) && near(m[10], 0), JSON.stringify(m));
  const t = { translation: [1, 2, 3], left_rotation: q, scale: [2, 2, 2], right_rotation: quatFromAxisAngle(1, 0, 0, 0.3) };
  const a = transformMatrix(t), b = DISPLAY.transformMatrix263(t);
  ok('transformMatrix matches display263.transformMatrix263', arrNear(a, b, 1e-9));
  const a2 = mat4Multiply(a, transformMatrix({ translation: [1, 0, 0] }));
  ok('mat4Multiply composes translation', near(a2[12], a[12] + a[0]) && near(a2[13], a[13] + a[1]) && near(a2[14], a[14] + a[2]));
}
for (const mode of DISPLAY_BILLBOARDS) {
  for (const [yaw, pitch] of [[0, 0], [37, -12], [180, 45], [-90, 80]]) {
    const a = billboardQuat(mode, yaw, pitch);
    const b = DISPLAY.billboardRotation263(mode, yaw, pitch);
    ok(`billboard ${mode} matches display263 at ${yaw}/${pitch}`, arrNear(a, b, 1e-9), JSON.stringify([a, b]));
  }
}
ok('billboard mode list is fixed/vertical/horizontal/center', JSON.stringify(DISPLAY_BILLBOARDS) === JSON.stringify(['fixed', 'vertical', 'horizontal', 'center']));
ok('billboard numeric and string normalize', normalizeBillboard(2) === 'horizontal' && normalizeBillboard('CENTER') === 'center' && normalizeBillboard('bogus') === 'fixed');
ok('fixed display matrix is the transform', arrNear(displayRenderMatrix({ transformation: { translation: [1, 2, 3] } }), transformMatrix({ translation: [1, 2, 3] })));
ok('center billboard matrix rotates', !arrNear(displayRenderMatrix({ billboard: 'center', transformation: {} }, 45, 0), transformMatrix({})));

// ---- 3. display entity data, sampling and interpolation ---------------------
ok('display kind from displayType', displayKindOf({ displayType: 'item' }) === 'item' && displayKindOf({ displayType: 'block' }) === 'block' && displayKindOf({ displayType: 'text' }) === 'text');
ok('display kind from kind aliases', displayKindOf({ kind: 'item_display' }) === 'item' && displayKindOf({ kind: 'block_display' }) === 'block' && displayKindOf({ kind: 'text_display' }) === 'text');
ok('display kind from kind display + data', displayKindOf({ kind: 'display', data: { block_state: { name: 'minecraft:stone', state: 1 } } }) === 'block' &&
  displayKindOf({ kind: 'display', data: { item_stack: { id: 1 } } }) === 'item' && displayKindOf({ kind: 'display', data: { text_json: '{"text":"hi"}' } }) === 'text');
ok('displayDataOf accepts data/displayData', displayDataOf({ data: { a: 1 } }).a === 1 && displayDataOf({ displayData: { b: 2 } }).b === 2);
{
  const next = { transformation: { translation: [10, 0, 0], scale: [3, 3, 3], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] }, interpolation_duration: 20, start_interpolation: 0, shadow_radius: 2, shadow_strength: 0.5, text_opacity: 200, background: 0x80ff0000 };
  const prev = { transformation: { translation: [0, 0, 0], scale: [1, 1, 1], left_rotation: [0, 0, 0, 1], right_rotation: [0, 0, 0, 1] }, interpolation_duration: 20, start_interpolation: 0, shadow_radius: 0, shadow_strength: 1, text_opacity: 0, background: 0x80000000 };
  const e = { kind: 'display', displayType: 'item', data: next, prevData: prev, interpStart: 100 };
  ok('interp progress 0 before start', displayInterpProgress(e, 100, 0) === 0);
  ok('interp progress 0.5 at half duration', near(displayInterpProgress(e, 110, 0), 0.5));
  ok('interp progress includes partial tick', near(displayInterpProgress(e, 110, 0.5), 0.525));
  ok('interp progress clamps at 1', displayInterpProgress(e, 130, 0) === 1);
  const mid = sampleDisplayData(e, 110, 0);
  ok('sampled translation is halfway', arrNear(mid.transformation.translation, [5, 0, 0], 1e-6), JSON.stringify(mid.transformation.translation));
  ok('sampled scale is halfway', arrNear(mid.transformation.scale, [2, 2, 2], 1e-6));
  ok('sampled shadow radius/strength lerp', near(mid.shadow_radius, 1) && near(mid.shadow_strength, 0.75));
  ok('sampled text opacity and background lerp', mid.text_opacity === 100 && mid.background === DISPLAY.argbLerp263(prev.background | 0, next.background | 0, 0.5), String(mid.background >>> 0));
  ok('sample returns target when progress is 1', sampleDisplayData(e, 130, 0).transformation.translation[0] === 10);
  const delayed = { ...e, data: { ...next, start_interpolation: 5 } };
  ok('start_interpolation delays progress', displayInterpProgress(delayed, 102, 0) === 0 && near(displayInterpProgress(delayed, 107, 0), 0.1));
  ok('no prevData means no interpolation', displayInterpProgress({ data: next }, 105, 0) === 1 && sampleDisplayData({ data: next }, 105, 0) === next);
  const rotNext = { ...next, transformation: { ...next.transformation, left_rotation: quatFromAxisAngle(0, 1, 0, Math.PI / 2) } };
  const rmid = interpolateDisplayData(prev, rotNext, 0.5);
  ok('rotation slerp halfway', near(Math.abs(rmid.transformation.left_rotation[1]), Math.sin(Math.PI / 8), 1e-6));
  ok('interpolate clone does not alias next', rmid !== rotNext && rmid.transformation !== rotNext.transformation);
  ok('deep clone of nested data', (() => { const c = interpolateDisplayData(prev, next, 1); c.transformation.translation[0] = 99; return next.transformation.translation[0] === 10; })());
}
ok('displayItemStack reads item_stack id', (() => { const s = displayItemStack({ item_stack: { id: 6018, count: 2, damage: 0 } }); return s && s.id === 6018 && s.count === 2; })());
ok('displayItemStack rejects name-only stack', displayItemStack({ item: { name: 'minecraft:stone' } }) === null);
ok('displayBlockState resolves name/state/properties', (() => { const b = displayBlockState({ block_state: { name: 'minecraft:oak_stairs', state: 123, properties: { facing: 'east' } } }); return b && b.name === 'minecraft:oak_stairs' && b.state === 123 && b.properties.facing === 'east'; })());
ok('displayBlockLegacyCell uses mapper', displayBlockLegacyCell({ block_state: { state: 35722 } }, (st) => st === 35722 ? 0x1234 : 0) === 0x1234);
ok('displayBlockLegacyCell falls back to cell', displayBlockLegacyCell({ block_state: { cell: 0x0054 } }, () => { throw new Error('x'); }) === 0x54);
ok('displayBlockLegacyCell null without data', displayBlockLegacyCell({}) === null);

// ---- 4. text display parsing, wrapping and style ----------------------------
ok('text_json component parses', displayTextString({ text_json: '{"text":"Hello","extra":[{"text":" "},{"translate":"block.minecraft.stone"}]}' }) === 'Hello block.minecraft.stone');
ok('text component translate with args', displayTextString({ text: { translate: '%1$s of %2$s', with: [{ text: 'A' }, { text: 'B' }] } }) === 'A of B');
ok('text array joins', displayTextString({ text: [{ text: 'a' }, 'b', { text: 'c' }] }) === 'abc');
ok('text string escapes preserved', displayTextString({ text_json: '{"text":"line1\\nline2"}' }) === 'line1\nline2');
{
  const lines = wrapDisplayText({ text_json: '{"text":"one two three four five"}', line_width: 9 }, (s) => s.length * 3);
  ok('word wrap at line_width', lines.length > 1 && lines.every((l) => l.length * 3 <= 9), JSON.stringify(lines));
  const explicit = wrapDisplayText({ text_json: '{"text":"a\\nb"}', line_width: 200 }, (s) => s.length * 6);
  ok('explicit newline kept', explicit.length === 2 && explicit[0] === 'a' && explicit[1] === 'b');
  const long = wrapDisplayText({ text: 'abcdefghij', line_width: 12 }, (s) => s.length * 6);
  ok('long word splits by characters', long.length >= 2 && long.every((l) => l.length * 6 <= 12), JSON.stringify(long));
}
{
  const st = displayTextStyle({});
  ok('default text style', st.opacity === 255 && st.alignment === 'center' && st.background === 0x40000000 && !st.shadow && !st.seeThrough);
  const st2 = displayTextStyle({ text_opacity: 128, shadow: true, see_through: true, alignment: 'right', background: 0x80ff0000 });
  ok('explicit text style', st2.opacity === 128 && st2.shadow && st2.seeThrough && st2.alignment === 'right' && st2.background === 0x80ff0000);
  const st3 = displayTextStyle({ flags: 1 | 2 | 8 });
  ok('flags decode shadow/see_through/left', st3.shadow && st3.seeThrough && st3.alignment === 'left');
}

// ---- 5. frames: glow, bake plan, map-in-frame --------------------------------
ok('legacy filled map 358 is a map', isFilledMapStack({ id: 358, damage: 2 }));
ok('26.3 filled_map name is a map', isFilledMapStack({ name: 'minecraft:filled_map', damage: 0 }));
ok('26.3 filled_map item id 1238 is a map', isFilledMapStack({ itemId263: 1238 }));
ok('plain item is not a map', !isFilledMapStack({ id: 1 }));
{
  const legacy = frameMapInfo({ item: { id: 358, damage: 3, count: 1 }, rotation: 5 });
  ok('legacy map id from damage and rotation % 4', legacy.isMap && legacy.mapId === 3 && legacy.rotationStep === 1, JSON.stringify(legacy));
  const canonical = frameMapInfo({ item: { id: 6100, name: 'minecraft:filled_map', damage: 1, nbt: { MapId: 7 } }, rotation: 2 });
  ok('canonical map id from NBT MapId', canonical.isMap && canonical.mapId === 7 && canonical.rotationStep === 2, JSON.stringify(canonical));
  const plain = frameMapInfo({ item: { id: 1, damage: 0 }, rotation: 3 });
  ok('non-map frame uses 45 degree rotation steps', !plain.isMap && plain.mapId === undefined && plain.rotationStep === 3);
  ok('frameMapInfo accepts a stack directly', frameMapInfo({ id: 358, damage: 1 }).mapId === 1);
}
ok('glow frame detection', frameGlow({ glow: true }) && frameGlow({ name263: 'minecraft:glow_item_frame' }) &&
  frameGlow({ entity263: { name: 'glow_item_frame' } }) && frameGlow({ kind: 'glow_itemframe' }) && !frameGlow({ glow: false, name263: 'minecraft:item_frame' }));
ok('frame bake plan normal item_frame', (() => { const p = frameBakePlan(false, false); return p.modelName === 'item_frame' && p.variant === 'normal' && p.fallbackModelName === 'item_frame'; })());
ok('frame bake plan glow map', (() => { const p = frameBakePlan(true, true); return p.modelName === 'glow_item_frame' && p.variant === 'map'; })());

// ---- 6. boats: 22 real types and wood textures -------------------------------
ok('11 boat woods', BOAT_WOODS.length === 11 && BOAT_WOODS.includes('bamboo') && BOAT_WOODS.includes('pale_oak') && BOAT_WOODS.includes('poplar'));
{
  const seen = new Set();
  let bad = 0;
  for (let i = 0; i < 22; i++) {
    const info = boatVisualInfo({ objectData: i });
    seen.add(info.index);
    if (info.index !== i) bad++;
    if (!fs.existsSync(root + 'app/assets/minecraft/textures/' + info.texture)) bad++;
    if (!fs.existsSync(root + 'app/assets/minecraft/textures/' + info.chestTexture)) bad++;
    if (info.chest !== (i % 2 === 1)) bad++;
  }
  ok('all 22 boat/chest-boat types resolve', seen.size === 22 && bad === 0, String(bad));
  const oak = boatVisualInfo({ objectData: 0 });
  ok('oak boat texture', oak.wood === 'oak' && !oak.chest && oak.texture === 'entity/boat/oak.png');
  const oakChest = boatVisualInfo({ objectData: 1 });
  ok('oak chest boat texture', oakChest.wood === 'oak' && oakChest.chest && oakChest.chestTexture === 'entity/chest_boat/oak.png');
  const bamboo = boatVisualInfo({ boatType: 'bamboo', chest: true });
  ok('bamboo chest raft', bamboo.raft && bamboo.index === 21 && bamboo.chest && bamboo.texture === 'entity/boat/bamboo.png');
  const spruce = boatVisualInfo({ boatType: 'spruce', chest: false });
  ok('named boatType resolves wood', spruce.wood === 'spruce' && !spruce.chest && spruce.index === 2);
  ok('dark boat index maps to poplar and bamboo', boatVisualInfo({ objectData: 18 }).wood === 'poplar' && boatVisualInfo({ objectData: 20 }).wood === 'bamboo' && !boatVisualInfo({ objectData: 20 }).chest);
  ok('chest flag overrides odd objectData', boatVisualInfo({ objectData: 1, chest: false }).chest === false);
}

// ---- 7. minecarts and 26.3 asset paths --------------------------------------
ok('7 minecart kinds', MINECART_KINDS.length === 7 && MINECART_KINDS[4] === 'spawner_minecart' && MINECART_KINDS[6] === 'command_block_minecart');
ok('cart type by cartKind', cartTypeOf({ cartKind: 'hopper_minecart' }) === 5 && cartTypeOf({ name263: 'minecraft:furnace_minecart' }) === 2 && cartTypeOf({ cartType: 3 }) === 3);
ok('cart content cells for all container carts', [1, 2, 3, 4, 5, 6].every((t) => cartDisplayCell({ cartType: t }) !== null) && cartDisplayCell({ cartType: 0 }) === null);
ok('custom cart display cell', cartDisplayCell({ customDisplay: true, displayBlock: (4 << 12) | 10, cartType: 0 }) === ((10 << 4) | 4));
ok('26.3 minecart texture exists', fs.existsSync(root + 'app/assets/minecraft/textures/' + minecartTexturePath()));
ok('legacy minecart fallback path is optional', typeof minecartFallbackTexturePath() === 'string');
ok('26.3 leash knot texture exists', fs.existsSync(root + 'app/assets/minecraft/textures/' + leashKnotTexturePath()));
ok('leash knot fallback path is optional', typeof leashKnotFallbackTexturePath() === 'string');
ok('cloud kinds are safe', cloudKindOf({ kind: 'area_cloud' }) === 'cloud' && cloudKindOf({ kind: 'cloud' }) === 'cloud' && cloudKindOf({ kind: 'area_effect_cloud' }) === 'cloud' && cloudKindOf({ kind: 'boat' }) === null);

// ---- 8. renderer wiring (static checks) -------------------------------------
{
  const src = fs.readFileSync(root + 'app/js/render/entity-renderer.js', 'utf8');
  ok('renderer imports other-entities263', /import \* as OTHER from '\.\/other-entities263\.js'/.test(src));
  ok('renderer uses individual 26.3 painting textures', src.includes('OTHER.paintingTexturePath(variant)') && src.includes('OTHER.paintingBackTexturePath()'));
  ok('renderer no longer samples the old 1.8 painting sheet', !src.includes('paintings_kristoffer_zetterstrand'));
  ok('renderer uses 26.3 frame plan and map detection', src.includes('OTHER.frameBakePlan(') && src.includes('OTHER.frameMapInfo(') && src.includes('OTHER.frameGlow('));
  ok('renderer uses 26.3 boat visual info', src.includes('OTHER.boatVisualInfo(') && src.includes('OTHER.cartDisplayCell('));
  ok('renderer uses 26.3 minecart texture path', src.includes('OTHER.minecartTexturePath(') && src.includes('OTHER.leashKnotTexturePath('));
  ok('renderer handles display entities', src.includes('case \'display\':') && src.includes('_renderDisplay(') && src.includes('OTHER.sampleDisplayData(') && src.includes('OTHER.displayRenderMatrix('));
  ok('renderer handles cloud kinds safely', src.includes("case 'area_cloud':") && src.includes('_renderCloud(') && src.includes('OTHER.cloudVisualInfo263('));
  ok('renderer builds text display meshes', src.includes('OTHER.wrapDisplayText(') && src.includes('OTHER.displayTextStyle(') && src.includes('buildTextMeshes(this.device, font, items, rects, 0)'));
  ok('renderer converts 26.3 block state for block displays', src.includes('cellFromState263(st)') && src.includes('OTHER.displayBlockLegacyCell('));
}

console.log(`other-entities-render263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
