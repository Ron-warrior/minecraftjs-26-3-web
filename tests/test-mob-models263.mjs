// 26.3 render models for the 39 added mobs (legacy ids 121-159) plus renderer
// texture/model dispatch checks.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const TEX_ROOT = path.join(ROOT, 'app/assets/minecraft/textures');

const MOBS = [
  [121, 'allay', 'allay'], [122, 'armadillo', 'armadillo'], [123, 'axolotl', 'axolotl'],
  [124, 'bee', 'bee'], [125, 'bogged', 'bogged'], [126, 'breeze', 'breeze'],
  [127, 'camel', 'camel'], [128, 'camel_husk', 'camelHusk'], [129, 'cat', 'cat'],
  [130, 'copper_golem', 'copperGolem'], [131, 'creaking', 'creaking'],
  [132, 'elder_guardian', 'elderGuardian'], [133, 'fox', 'fox'], [134, 'frog', 'frog'],
  [135, 'happy_ghast', 'happyGhast'], [136, 'glow_squid', 'glowSquid'], [137, 'goat', 'goat'],
  [138, 'hoglin', 'hoglin'], [139, 'illusioner', 'illusioner'], [140, 'mule', 'mule'],
  [141, 'nautilus', 'nautilus'], [142, 'panda', 'panda'], [143, 'parched', 'parched'],
  [144, 'piglin', 'piglin'], [145, 'piglin_brute', 'piglinBrute'], [146, 'pillager', 'pillager'],
  [147, 'ravager', 'ravager'], [148, 'skeleton_horse', 'skeletonHorse'], [149, 'sniffer', 'sniffer'],
  [150, 'strider', 'strider'], [151, 'sulfur_cube', 'sulfurCube'], [152, 'tadpole', 'tadpole'],
  [153, 'trader_llama', 'traderLlama'], [154, 'wandering_trader', 'wanderingTrader'],
  [155, 'warden', 'warden'], [156, 'wither_skeleton', 'witherSkeleton'], [157, 'zoglin', 'zoglin'],
  [158, 'zombie_nautilus', 'zombieNautilus'], [159, 'zombie_villager', 'zombieVillager'],
];

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}

// ---- models ----------------------------------------------------------------
const jar = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/assets/bundles/entity-models.json'), 'utf8'));
const { setJarModels } = await import('../app/js/render/entity-models.js');
setJarModels(jar);
const M263 = await import('../app/js/render/entity-models263.js');
check(typeof M263 === 'object', 'entity-models263.js imports');

for (const [id, mob, fn] of MOBS) {
  check(typeof M263[fn] === 'function', `${mob}: export ${fn}() exists`);
  const model = M263[fn]();
  check(model && typeof model === 'object', `${mob}: ${fn}() returns a model`);
  check(model.parts && typeof model.parts === 'object', `${mob}: parts object`);
  check(Array.isArray(model.roots) && model.roots.length > 0, `${mob}: non-empty roots array`);
  check(model.roots.every((r) => r && typeof r.build === 'function'), `${mob}: every root is a Part-like object`);
  check(typeof model.animate === 'function', `${mob}: animate is a function`);
  assert.doesNotThrow(() => model.animate(model, {
    limbSwing: 0.5, limbSwingAmount: 0.4, age: 12, yaw: 15, pitch: 5, swing: 0,
    riding: false, swimming: false, sneak: false, heldRight: 0, aimedBow: false,
  }), `${mob}: animate() first pose`);
  assert.doesNotThrow(() => model.animate(model, {
    limbSwing: 2.1, limbSwingAmount: 0.9, age: 47, yaw: -35, pitch: -10, swing: 0.6,
    riding: false, swimming: false, sneak: false, heldRight: 1, aimedBow: true,
  }), `${mob}: animate() second pose`);
  passed += 3;
  // Every model must be constructible independently (fresh Parts, not shared state).
  const again = M263[fn]();
  check(again.parts && Array.isArray(again.roots) && again.roots.length === model.roots.length,
    `${mob}: ${fn}() builds a fresh model with the same root count`);
  check(again.roots.some((r, i) => r !== model.roots[i]), `${mob}: ${fn}() does not share root Part objects`);
}

// ---- renderer dispatch ------------------------------------------------------
const rendererPath = path.join(ROOT, 'app/js/render/entity-renderer.js');
const src = fs.readFileSync(rendererPath, 'utf8');
check(src.includes("from './entity-models263.js'"), 'renderer imports entity-models263.js');

const texStart = src.indexOf('_texFor(e)');
const modelStart = src.indexOf('_modelFor(e)');
check(texStart >= 0 && modelStart > texStart, 'renderer has _texFor before _modelFor');
const texSrc = src.slice(texStart, modelStart);
const modelSrc = src.slice(modelStart, src.indexOf('\n  _makeModelObject', modelStart) >= 0
  ? src.indexOf('\n  _makeModelObject', modelStart) : src.length);

function caseBlock(code, id) {
  const re = new RegExp(`case ${id}:([\\s\\S]*?)(?=\\n\\s*case \\d+:|\\n\\s*default:)`);
  const m = code.match(re);
  return m ? m[1] : null;
}
function checkTexturePath(rel, label) {
  let clean = rel.replace(/^\/+/, '');
  if (clean.endsWith('/')) {
    const dir = path.join(TEX_ROOT, clean);
    check(fs.existsSync(dir) && fs.statSync(dir).isDirectory(), `${label}: texture dir ${clean} exists`);
    const pngs = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    check(pngs.length > 0, `${label}: texture dir ${clean} has PNG files`);
    return pngs.length;
  }
  if (!clean.endsWith('.png')) clean += '.png';
  const file = path.join(TEX_ROOT, clean);
  check(fs.existsSync(file) && fs.statSync(file).isFile(), `${label}: texture ${clean} exists`);
  return 1;
}

for (const [id, mob, fn] of MOBS) {
  const texBlock = caseBlock(texSrc, id);
  check(texBlock !== null, `_texFor has case ${id} (${mob})`);
  check(/return\b/.test(texBlock), `_texFor case ${id} returns a texture`);
  check(texBlock.includes('entity/'), `_texFor case ${id} references entity/ texture`);
  const quoted = [...texBlock.matchAll(/'((?:entity\/)[^']*)'/g)].map((m) => m[1]);
  const base = [...texBlock.matchAll(/(?:return\s+|:\s*)'((?:entity\/)[^']*)'/g)].map((m) => m[1]);
  check(quoted.length > 0 && base.length > 0, `_texFor case ${id} has a static entity texture path`);
  for (const q of quoted) {
    if (q.endsWith('.png') || q.endsWith('/')) checkTexturePath(q, `_texFor case ${id}`);
  }
  for (const q of base) checkTexturePath(q, `_texFor case ${id}`);

  const modelBlock = caseBlock(modelSrc, id);
  check(modelBlock !== null, `_modelFor has case ${id} (${mob})`);
  check(new RegExp(`M263\\.${fn}\\s*\\(`).test(modelBlock), `_modelFor case ${id} calls M263.${fn}()`);
}

// Dynamic variant tables: every listed skin must exist as a real 26.3 texture.
function quotedArray(name) {
  const m = src.match(new RegExp(`const ${name} = \\[([\\s\\S]*?)\\];`));
  if (m) return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const m2 = src.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`));
  return m2 ? [...m2[1].matchAll(/'([^']+)'/g)].map((x) => x[1]) : null;
}
const variantDirs = {
  AXOLOTL263_TEX: 'entity/axolotl/', FROG263_TEX: 'entity/frog/', PANDA263_TEX: 'entity/panda/',
  CAT263_TEX: 'entity/cat/', CAT263_SKINS: 'entity/cat/',
};
for (const [name, dir] of Object.entries(variantDirs)) {
  const arr = quotedArray(name);
  if (arr) {
    check(arr.length > 0, `${name} lists variant skins`);
    for (const skin of arr) checkTexturePath(dir + skin + '.png', name);
  }
}
// CAT_SKIN (shared with legacy ocelot) skins used by case 129 must also exist.
const catSkinM = src.match(/const CAT_SKIN = \{([\s\S]*?)\};/);
if (catSkinM) {
  for (const m of catSkinM[1].matchAll(/'([^']+)'/g)) {
    const skin = m[1];
    if (/^(cat_|ocelot)/.test(skin)) checkTexturePath('entity/cat/' + skin + '.png', 'CAT_SKIN');
  }
}

// The real 26.3 entity model bundle still holds every geometry key used.
check(Object.keys(jar).length >= 140, 'entity model bundle loaded with real geometry');

console.log(`test-mob-models263: ${passed} checks passed, 39 models and textures verified`);
