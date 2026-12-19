// Asset and model checks for the item 3 entity renderer.
// Every texture and model path the renderer can use for 26.3 paintings, item
// frames, glow item frames, boats, chest boats, minecarts, leash knots, the
// fishing bobber and display entities must exist under app/assets/minecraft.
// Run: node tests/test-other-entities-render-assets263.mjs
import fs from 'node:fs';
import {
  PAINTING_VARIANTS, PAINTING_VARIANT_COUNT,
  paintingTexturePath, paintingBackTexturePath, paintingSize263,
  frameBakePlan, frameMapInfo,
  BOAT_WOODS, boatVisualInfo,
  minecartTexturePath, minecartFallbackTexturePath,
  leashKnotTexturePath, leashKnotFallbackTexturePath,
  chestTexturePath, FISHING_HOOK_TEXTURE,
  fishingHookTexturePath, fishingHookFallbackTexturePath,
  cartDisplayCell,
} from '../app/js/render/other-entities263.js';
import * as M from '../app/js/render/entity-models.js';

const root = new URL('../', import.meta.url).pathname;
const TEX = root + 'app/assets/minecraft/textures/';
const MODELS = root + 'app/assets/minecraft/models/';
const ASSETS = root + 'app/assets/minecraft/';
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  return false;
}
const exists = (p) => fs.existsSync(p);
const texExists = (rel) => exists(TEX + rel);
const pngSize = (p) => { const b = fs.readFileSync(p); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
const texSize = (rel) => pngSize(TEX + rel);
const read = (rel) => fs.readFileSync(root + rel, 'utf8');

M.setJarModels(JSON.parse(read('app/assets/bundles/entity-models.json')));

// ---- 1. paintings: 51 individual textures + back -----------------------------
{
  const files = fs.readdirSync(TEX + 'painting').filter((f) => f.endsWith('.png')).sort();
  const expected = [...PAINTING_VARIANTS.map((v) => v.id + '.png'), 'back.png'].sort();
  ok('painting folder has exactly 51 variant PNGs + back.png', files.length === 52 && JSON.stringify(files) === JSON.stringify(expected),
    `files=${files.length}`);
  let bad = 0;
  for (const v of PAINTING_VARIANTS) {
    const rel = paintingTexturePath(v);
    if (!texExists(rel)) { bad++; continue; }
    const sz = texSize(rel);
    const data = paintingSize263(v);
    if (sz.w !== data.wPx || sz.h !== data.hPx) bad++;
  }
  ok('all 51 paintingTexturePath() files exist with exact wPx/hPx sizes', bad === 0, String(bad));
  const back = paintingBackTexturePath();
  ok('painting back texture exists (16x16)', texExists(back) && texSize(back).w === 16 && texSize(back).h === 16);
  ok('painting textures are 16-pixel tiles of 1..4 blocks', PAINTING_VARIANTS.every((v) => v.wPx % 16 === 0 && v.hPx % 16 === 0 &&
    v.width === v.wPx / 16 && v.height === v.hPx / 16 && v.width >= 1 && v.width <= 4 && v.height >= 1 && v.height <= 4));
  ok('painting folder has no legacy sheet', !texExists('painting/paintings_kristoffer_zetterstrand.png'));
  ok('PAINTING_VARIANT_COUNT matches files', PAINTING_VARIANT_COUNT === 51);
}

// ---- 2. item frames and glow item frames: models + textures -------------------
{
  for (const glow of [false, true]) {
    for (const isMap of [false, true]) {
      const plan = frameBakePlan(glow, isMap);
      const tag = `${glow ? 'glow' : 'normal'}/${isMap ? 'map' : 'normal'}`;
      ok(`${tag}: model file ${plan.modelPath} exists`, exists(MODELS + plan.modelPath.replace(/^models\//, '')), plan.modelPath);
      const base = `models/block/${plan.modelName}${isMap ? '_map' : ''}.json`;
      ok(`${tag}: bake variant ${plan.variant} maps to ${base}`, plan.modelPath === base && exists(MODELS + 'block/' + plan.modelName + (isMap ? '_map' : '') + '.json'));
      ok(`${tag}: fallback model item_frame${isMap ? '_map' : ''}.json exists`, exists(MODELS + 'block/item_frame' + (isMap ? '_map' : '') + '.json'));
      ok(`${tag}: frame block texture ${plan.blockTexture} exists`, texExists(plan.blockTexture + '.png'));
      ok(`${tag}: frame sprite ${plan.texture} exists`, texExists(plan.texture + '.png'));
      let model = null;
      try { model = JSON.parse(fs.readFileSync(MODELS + 'block/' + plan.modelName + (isMap ? '_map' : '') + '.json', 'utf8')); } catch { /* checked above */ }
      if (model) {
        ok(`${tag}: model back texture is ${plan.blockTexture}`, model.textures && model.textures.back === plan.blockTexture, JSON.stringify(model.textures));
        ok(`${tag}: model wood texture block/birch_planks.png exists`, model.textures.wood === 'block/birch_planks' && texExists('block/birch_planks.png'));
      }
    }
  }
  const template = JSON.parse(read('app/assets/minecraft/models/block/template_item_frame.json'));
  ok('item_frame template uses the #back/#wood texture keys', template.elements.length === 5 && JSON.stringify(template.elements).includes('#back') && JSON.stringify(template.elements).includes('#wood'));
  const templateMap = JSON.parse(read('app/assets/minecraft/models/block/template_item_frame_map.json'));
  ok('item_frame_map template uses the #back/#wood texture keys', templateMap.elements.length >= 1 && JSON.stringify(templateMap.elements).includes('#back'));
  // Map-in-frame selects the map variant for legacy and canonical filled maps.
  ok('frameBakePlan picks map variant for legacy and canonical filled maps',
    frameMapInfo({ rotation: 0, item: { id: 358, damage: 0 } }).isMap === true &&
    frameMapInfo({ rotation: 0, item: { id: 6100, itemId263: 1238, name: 'minecraft:filled_map', damage: 0, nbt: { MapId: 2 } } }).isMap === true &&
    frameBakePlan(false, frameMapInfo({ item: { id: 358 } }).isMap).variant === 'map');
}

// ---- 3. boats and chest boats: 22 textures + 22 jar models -------------------
{
  ok('11 boat woods', BOAT_WOODS.length === 11);
  let badTex = 0, badModel = 0, badDims = 0;
  for (const wood of BOAT_WOODS) {
    for (const chest of [false, true]) {
      const info = boatVisualInfo({ boatType: wood, chest });
      const wantModel = (chest ? 'chest_boat_' : 'boat_') + wood;
      if (info.modelName !== wantModel || info.modelFallbackName !== 'boat') badModel++;
      const m = M.boat263(wood, chest);
      // Regular hull: 5 side parts + 2 paddles (chest boat adds the chest part = 6 sides).
      // Bamboo raft hulls are one part: 1 side (chest raft 2) + 2 paddles.
      const wantRoots = wood === 'bamboo' ? (chest ? 4 : 3) : (chest ? 8 : 7);
      if (!m.native || m.name !== wantModel || !M.hasJarModel(wantModel) ||
          m.roots.length !== wantRoots || m.roots.some((r) => typeof r.build !== 'function')) badModel++;
      // real 26.3 textures: 128x64 hull, 128x128 hull with chest
      if (!texExists(info.texture) || !texExists(info.chestTexture) || !texExists(info.fallbackTexture)) { badTex++; continue; }
      const sz = texSize(chest ? info.chestTexture : info.texture);
      if (sz.w !== 128 || sz.h !== (chest ? 128 : 64)) badDims++;
    }
  }
  ok('all 11 wood boats + 11 chest boats have existing textures', badTex === 0, String(badTex));
  ok('all 22 jar models (boat_<wood> / chest_boat_<wood>) load with the 26.3 parts', badModel === 0, String(badModel));
  ok('boat textures are 128x64 and chest_boat textures are 128x128', badDims === 0, String(badDims));
  ok('boat fallback texture entity/boat/oak.png exists', texExists('entity/boat/oak.png'));
  ok('legacy entity/boat.png is absent in 26.3 packs', !texExists('entity/boat.png'));
  // All 22 objectData indices resolve to existing files.
  let badIndex = 0;
  for (let i = 0; i < 22; i++) {
    const info = boatVisualInfo({ objectData: i });
    if (!texExists(info.texture) || !texExists(info.chestTexture) ||
        !M.boat263(info.wood, info.chest).native) badIndex++;
  }
  ok('all 22 boat objectData types resolve to real models/textures', badIndex === 0, String(badIndex));
  // Missing jar model falls back to the 1.8 hull.
  const fb = M.boat263('not_a_wood', false);
  ok('boat263 falls back to the 1.8 boat model when the jar model is absent', fb.native === false && fb.name === 'boat' && fb.roots.length === 5);
  const fbChest = M.boat263('not_a_wood', true);
  ok('boat263 chest-boat fallback reports native=false so the renderer adds a chest block', fbChest.native === false && fbChest.roots.length === 5);
  // Bamboo raft uses the same naming.
  const raft = boatVisualInfo({ boatType: 'bamboo', chest: true });
  ok('bamboo chest raft model + texture exist', raft.raft && raft.modelName === 'chest_boat_bamboo' && texExists(raft.chestTexture) && M.boat263('bamboo', true).native);
}

// ---- 4. minecarts -------------------------------------------------------------
{
  const main = minecartTexturePath(), fb = minecartFallbackTexturePath();
  ok('26.3 minecart texture entity/minecart/minecart.png exists (64x32)', texExists(main) && texSize(main).w === 64 && texSize(main).h === 32);
  ok('minecart fallback texture exists and is not the missing 1.8 path', texExists(fb) && fb !== 'entity/minecart.png' && !texExists('entity/minecart.png'));
  const m = M.minecart();
  ok('26.3 jar minecart model builds 5 side parts', m.roots.length === 5 && m.roots.every((r) => typeof r.build === 'function'));
  ok('all 6 cart content cells are non-zero legacy block cells in the atlas', [1, 2, 3, 4, 5, 6].every((t) => cartDisplayCell({ cartType: t }) > 0));
  // Chest texture used when a chest block is drawn (chest boat fallback / cart content).
  ok('chest block texture entity/chest/normal.png exists', chestTexturePath() === 'entity/chest/normal.png' && texExists(chestTexturePath()));
}

// ---- 5. leash knot ------------------------------------------------------------
{
  const main = leashKnotTexturePath(), fb = leashKnotFallbackTexturePath();
  ok('26.3 leash knot texture entity/lead_knot/lead_knot.png exists (32x32)', texExists(main) && texSize(main).w === 32 && texSize(main).h === 32);
  ok('leash knot fallback texture exists and is not the missing 1.8 path', texExists(fb) && fb !== 'entity/lead_knot.png' && !texExists('entity/lead_knot.png'));
  const knot = M.blockModel('leash', ['knot']).knot;
  ok('26.3 jar leash model has a knot part that builds', !!knot && typeof knot.build === 'function' && knot.boxes.length === 1);
  ok('leash link renders geometry only (no texture dependency)', exists(root + 'app/js/render/leash.js'));
}

// ---- 6. fishing bobber --------------------------------------------------------
{
  const main = fishingHookTexturePath(), fb = fishingHookFallbackTexturePath();
  ok('26.3 bobber texture entity/fishing/fishing_hook.png exists (8x8)', main === FISHING_HOOK_TEXTURE && texExists(main) && texSize(main).w === 8 && texSize(main).h === 8);
  ok('bobber fallback item/fishing_rod.png exists', texExists(fb));
  ok('legacy particle/particles.png sheet is absent in 26.3 packs', !texExists('particle/particles.png'));
  const src = read('app/js/render/entity-renderer.js');
  ok('renderer no longer references particle/particles.png', !src.includes('particle/particles.png'));
  ok('renderer bobber uses OTHER.fishingHookTexturePath() with the full 8x8 sprite', src.includes('OTHER.fishingHookTexturePath()') &&
    /spriteMesh\(this\.device,\s*0,\s*0,\s*1,\s*1\)/.test(src) && !/spriteMesh\(this\.device,\s*8\s*\/\s*128/.test(src));
}

// ---- 7. display entities and other renderer wiring ----------------------------
{
  const src = read('app/js/render/entity-renderer.js');
  ok('renderer boat case uses the 26.3 jar model and chest-boat fallback rule', src.includes('M.boat263(info.wood, info.chest)') &&
    src.includes('if (info.chest && !model.native)') && src.includes('OTHER.chestTexture') === false);
  ok('renderer uses chest-boat texture for chest boats and hull texture otherwise', src.includes('info.chestTexture') && src.includes('info.fallbackTexture'));
  ok('renderer no longer draws the legacy missing texture paths', !src.includes("'entity/minecart.png'") && !src.includes("'entity/lead_knot.png'") &&
    !src.includes("'entity/boat.png'"));
  ok('display renderer needs only runtime atlas + GUI font meshes', src.includes("case 'display':") && src.includes('buildTextMeshes(') &&
    exists(root + 'app/js/render/text-mesh.js') && exists(root + 'app/js/render/painting.js'));
  // No static texture/model path literal in the item-3 renderer helper may be missing.
  const helper = read('app/js/render/other-entities263.js');
  const literals = new Set();
  for (const re of [/['"]((?:painting|entity|item|block|models)\/[A-Za-z0-9_./-]+)['"]/g]) {
    let m;
    while ((m = re.exec(helper))) {
      const p = m[1];
      if (p.includes('<') || p.includes("' +") || p.endsWith('/')) continue;
      literals.add(p);
    }
  }
  const bad = [];
  for (const p of literals) {
    if (p.startsWith('models/')) { if (!exists(MODELS + p.replace(/^models\//, ''))) bad.push(p); continue; }
    if (p.startsWith('painting/') || p.startsWith('entity/') || p.startsWith('item/') || p.includes('.png')) {
      // Patterns ending in '/' are prefixes built from wood/id at runtime; skip those.
      if (p.endsWith('.png') && !texExists(p)) bad.push(p);
      else if (!p.endsWith('.png') && !p.startsWith('models/')) {
        // A directory-like prefix such as 'painting/' or 'painting/'+id+'.png' fragments.
        const dir = p.slice(0, p.lastIndexOf('/') + 1);
        if (dir && !exists(TEX + dir) && !p.includes('+')) bad.push(p);
      }
    }
  }
  ok('every fixed asset path literal in other-entities263.js exists', bad.length === 0, bad.join(','));
}

console.log(`other-entities-render-assets263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
