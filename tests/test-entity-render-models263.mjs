// Regression gate for the 26.3 living-entity model pipeline:
// - every live mob type (50..69, 90..120, 121..159) builds through EntityRenderer
// - every layer/variant model builds and animates
// - horse and rabbit use the real 26.3 field layout
// - _makeModelObject/_buildLiving skip bad roots without throwing and warn
// Run: node tests/test-entity-render-models263.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { EntityRenderer } from '../app/js/render/entity-renderer.js';
import * as M from '../app/js/render/entity-models.js';
import { Part, setModelDevice } from '../app/js/render/boxmodel.js';
import { Node } from '../app/js/gfx/scene.js';
import { SUPPORTED_MOB_TYPES, ADDED_MOB_TYPES } from '../app/js/local/vanilla26/entity-rows263.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (p) => JSON.parse(fs.readFileSync(path.join(ROOT, p), 'utf8'));
M.setJarModels(load('app/assets/bundles/entity-models.json'));

const device = {
  width: 800, height: 600, white: { stub: true },
  createMesh() { return { stub: true }; }, destroyMesh() {}, updateMesh() {},
  createTexture() { return { stub: true }; }, updateTexture() {},
  createRenderTarget() { return { stub: true }; }, destroyTexture() {},
};
setModelDevice(device);

function makeRenderer() {
  const entityRoot = new Node();
  const g = {
    entityId: 7, ticks: 0, settings: {},
    player: { prevYaw: 0, yaw: 0 },
    renderer: { entityRoot, camPos: [0, 70, 0] },
    device,
    assets: {
      texture(name) { return { name, stub: true }; },
      modelStore: { bakeVariant() { return { fake: 1 }; } },
      atlas: { entries: new Map() },
      atlasTexture: { stub: true },
    },
    itemRenderer: { blockMesh() { return { stub: true }; } },
  };
  const r = Object.create(EntityRenderer.prototype);
  Object.assign(r, {
    game: g, r: g.renderer, device, group: entityRoot, visuals: new Map(),
    meshCache: new Map(), atlasTex: () => g.assets.atlasTexture, noBatch: true,
    glints: [], effects: { update() {}, reset() {}, remove() {} },
    resolve: (t) => (typeof t === 'function' ? t() : g.assets.texture(t)),
  });
  g.entityRenderer = r;
  return { g, r };
}

function argsFor(extra = {}) {
  return {
    ls: 1.2, lsa: 0.6, age: 37, yaw: 20, pitch: -5, swing: 0.4, partial: 0.5,
    sneak: false, swimming: false, fallFlying: false, sprinting: false, riding: false,
    onGround: true, eatingGrass: 0, sitting: false, angry: false, hanging: false,
    carrying: null, screaming: false, horseType: 0, saddled: false,
    tailRotation: 0.2, witchDrinking: false, standing: false, charging: false,
    dancing: false, squish: 0, aimedBow: false, heldRight: 0, heldLeft: 0,
    mainLeft: false, ...extra,
  };
}

function mob(type, extra = {}) {
  return {
    id: 1000 + type, kind: 'mob', type, uuid: '00000000-0000-0000-0000-00000000000' + (type % 10),
    x: 0, y: 64, z: 0, prevBodyYaw: 0, bodyYaw: 0, prevHeadYaw: 0, headYaw: 0,
    prevPitch: 0, pitch: 0, ticks: 10, equipment: [], horseFlags: 0,
    ...extra,
  };
}

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++; failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
function isPartRoot(r) {
  return !!r && typeof r.build === 'function' && typeof r.setMaterial === 'function';
}
function checkModel(label, model, extraArgs = {}) {
  ok(`${label}: model has roots`, model && Array.isArray(model.roots) && model.roots.length > 0);
  if (!model || !Array.isArray(model.roots)) return;
  const bad = model.roots.filter((r) => !isPartRoot(r));
  ok(`${label}: every root is Part-like`, bad.length === 0, bad.map((r) => Array.isArray(r) ? 'array' : String(r)).join(','));
  ok(`${label}: animate is a function`, typeof model.animate === 'function');
  if (typeof model.animate === 'function') {
    let firstErr = null;
    try { model.animate(model, argsFor(extraArgs)); } catch (err) { firstErr = err; }
    ok(`${label}: animate ground pose`, !firstErr, firstErr && firstErr.message);
    let secondErr = null;
    try {
      model.animate(model, argsFor({
        onGround: false, ls: 2.4, lsa: 1, age: 73, yaw: -35, pitch: 12, horseType: 2,
        saddled: true, sitting: true, eatingGrass: 12, angry: true, ...extraArgs,
      }));
    } catch (err) { secondErr = err; }
    ok(`${label}: animate second pose`, !secondErr, secondErr && secondErr.message);
  }
}
function checkLayerList(label, v, extraArgs = {}) {
  for (let i = 0; i < (v.layers || []).length; i++) {
    checkModel(`${label} layer ${i}`, v.layers[i].model, extraArgs);
  }
  for (let slot = 1; slot <= 4; slot++) {
    const A = v.armor && v.armor[slot];
    if (!A) continue;
    checkModel(`${label} armor ${slot}`, A.model, extraArgs);
    checkModel(`${label} armor ${slot} overlay`, A.overlay.model, extraArgs);
  }
}

// ---- 1. every supported mob type builds through _buildLiving ----------------
{
  const { r } = makeRenderer();
  const allTypes = [...SUPPORTED_MOB_TYPES, ...ADDED_MOB_TYPES].sort((a, b) => a - b);
  const seen = new Set();
  for (const type of allTypes) {
    if (seen.has(type)) continue;
    seen.add(type);
    if (type === 63) {
      // Dragon is built by _buildDragon, not _buildLiving.
      let err = null, v = null;
      try { v = r._build(mob(type)); } catch (e) { err = e; }
      ok(`mob ${type} dragon: _build does not throw`, !err, err && err.message);
      ok(`mob ${type} dragon: built visual`, !!v && v.kind === 'dragon' && !!v.root);
      continue;
    }
    let err = null, v = null;
    try { v = r._buildLiving(mob(type)); } catch (e) { err = e; }
    ok(`mob ${type}: _buildLiving does not throw`, !err, err && err.message);
    if (!v) continue;
    ok(`mob ${type}: living visual built`, v.kind === 'living' && v.root instanceof Node);
    ok(`mob ${type}: has drawables`, v.bodyDrawables.length > 0);
    checkModel(`mob ${type} body`, v.model);
    checkLayerList(`mob ${type}`, v);
  }
  ok('all live mob types covered', seen.size === allTypes.length, `${seen.size}/${allTypes.length}`);
}

// ---- 2. all variant / layer branches ----------------------------------------
{
  const { r } = makeRenderer();
  const cases = [];
  // wolf, sheep, spider, enderman, phantom, slime, pig, creeper layers
  cases.push(['wolf', mob(95), 0], ['sheep', mob(91), 0], ['spider', mob(52), 0],
    ['cave spider', mob(59), 0], ['enderman', mob(58), 0], ['phantom', mob(104), 0],
    ['slime', mob(55), 0], ['pig', mob(90), 0], ['creeper', mob(50), 0]);
  // horse variant/layers
  cases.push(['horse base', mob(100, { horseType: 0, horseVariant: 0 }), 3]);
  cases.push(['horse markings', mob(100, { horseType: 0, horseVariant: 0x100 }), 4]);
  cases.push(['horse markings2', mob(100, { horseType: 0, horseVariant: 0x200 }), 4]);
  for (const ht of [1, 2, 3, 4]) cases.push([`horseType ${ht}`, mob(100, { horseType: ht }), 3]);
  // tropical fish A/B, pufferfish states
  cases.push(['tropical A', mob(108, { tropShape: 0 }), 1]);
  cases.push(['tropical B', mob(108, { tropShape: 1 }), 1]);
  for (const puff of [0, 1, 2]) cases.push([`pufferfish ${puff}`, mob(107, { puff }), 0]);
  // zombie villager model and armor layers
  for (const vz of [false, true]) cases.push([`zombie villager ${vz}`, mob(54, { villagerZombie: vz }), 0]);
  cases.push(['skeleton armor', mob(51), 0]);
  cases.push(['zombie armor', mob(57), 0]);
  cases.push(['witch', mob(66), 0]);
  cases.push(['villager', mob(120), 1]);
  cases.push(['vindicator', mob(113), 0]);
  cases.push(['evoker', mob(114), 0]);
  for (const [label, e, layerMin] of cases) {
    let err = null, v = null;
    try { v = r._buildLiving(e); } catch (ex) { err = ex; }
    ok(`${label}: builds without throw`, !err, err && err.message);
    if (!v) continue;
    checkModel(`${label} body`, v.model);
    checkLayerList(label, v);
    ok(`${label}: layer count (${layerMin})`, v.layers.length >= layerMin, `got ${v.layers.length}`);
  }
  // Armor models live in v.armor (4 slots, main + overlay), not v.layers.
  for (const e of [mob(51), mob(53), mob(54), mob(57)]) {
    const v = r._buildLiving(e);
    ok(`type ${e.type}: armor slots built`, Array.isArray(v.armor) && v.armor.length === 5 && [1, 2, 3, 4].every((s) => v.armor[s] && v.armor[s].model && v.armor[s].overlay.model));
  }
  // Horse: every one of the five saddle parts and two rein lines follow saddled.
  const horse = M.horse();
  const hs = horse.parts.saddleParts, hr = horse.parts.reinLines;
  ok('horse exposes 5 saddle parts and 2 rein lines', hs.length === 5 && hr.length === 2);
  ok('horse roots are the six 26.3 top-level parts', horse.roots.length === 6 && horse.roots.every(isPartRoot));
  horse.animate(horse, argsFor({ saddled: false }));
  ok('horse hides saddle parts when unsaddled', hs.every((p) => p && p.visible === false) && hr.every((p) => p && p.visible === false));
  horse.animate(horse, argsFor({ saddled: true }));
  ok('horse shows saddle parts when saddled', hs.every((p) => p && p.visible === true) && hr.every((p) => p && p.visible === true));
  // Rabbit: 11-field 26.3 rig, two roots (body + backlegs group), no missing nose.
  const rabbit = M.rabbit();
  ok('rabbit uses two valid roots (body + backlegs)', rabbit.roots.length === 2 && rabbit.roots.every(isPartRoot));
  ok('rabbit has no absent nose part', !('nose' in rabbit.parts));
  checkModel('rabbit', rabbit);
}

// ---- 3. bad roots are skipped, warned, and never throw ----------------------
{
  const { r } = makeRenderer();
  const mat = { stubMat: true };
  let goodBuilds = 0, goodMat = null;
  const good = {
    build() { goodBuilds++; return new Node(); },
    setMaterial(m) { goodMat = m; },
  };
  const badRoots = [
    null, undefined, {}, { build: 'not a function' },
    { build() { throw new Error('boom'); } },
    { build() { return null; }, setMaterial() {} },
    { build() { return 42; }, setMaterial() {} },
  ];
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (...a) => warnings.push(a.map(String).join(' '));
  let obj = null, thrown = null;
  try { obj = r._makeModelObject({ roots: [good, ...badRoots] }, mat); } catch (e) { thrown = e; }
  console.warn = realWarn;
  ok('_makeModelObject skips bad roots without throwing', !thrown, thrown && thrown.message);
  ok('_makeModelObject still builds the valid root', goodBuilds === 1 && obj instanceof Node && obj.children.length === 1);
  ok('_makeModelObject sets material on the valid root', goodMat === mat);
  ok('_makeModelObject logs a warning for bad roots', warnings.length >= badRoots.length, `warnings=${warnings.length}`);

  const warnings2 = [];
  console.warn = (...a) => warnings2.push(a.map(String).join(' '));
  let empty = null, thrown2 = null;
  try { empty = r._makeModelObject({ roots: [null, undefined, {}, { build() { throw new Error('bad'); } }] }, mat); } catch (e) { thrown2 = e; }
  console.warn = realWarn;
  ok('_makeModelObject all-bad model does not throw', !thrown2, thrown2 && thrown2.message);
  ok('_makeModelObject all-bad model returns an empty Node', empty instanceof Node && empty.children.length === 0);
  ok('_makeModelObject all-bad model logs a warning', warnings2.some((w) => /no usable roots|skipping/.test(w)));

  // _buildLiving with a model that mixes valid and bad roots: skip bad, keep the good one.
  const safePart = new Part(64, 64).box(0, 0, 0, 1, 1, 1).pivot(0, 1, 0);
  const realModelFor = r._modelFor;
  r._modelFor = () => ({ parts: {}, roots: [null, safePart, {}, { build: 'x' }], animate() {} });
  const warnings3 = [];
  console.warn = (...a) => warnings3.push(a.map(String).join(' '));
  let lv = null, thrown3 = null;
  try { lv = r._buildLiving(mob(999)); } catch (e) { thrown3 = e; }
  console.warn = realWarn;
  r._modelFor = realModelFor;
  ok('_buildLiving with bad roots does not throw', !thrown3, thrown3 && thrown3.message);
  ok('_buildLiving keeps the valid root drawable', !!lv && lv.bodyDrawables.length > 0);
  ok('_buildLiving logs bad root warnings', warnings3.length >= 3, `warnings=${warnings3.length}`);
}

console.log(`entity-render-models263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 50)) console.error('  ' + f);
  process.exit(1);
}
