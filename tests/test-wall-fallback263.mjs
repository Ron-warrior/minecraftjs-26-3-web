// Wall multipart fallback + stale blockstate cleanup checks (item 7, tasks 3-4).
// Run: node tests/test-wall-fallback263.mjs
//
// The real 26.3 blockstate JSON has no part for a wall state with up=false and
// all four sides none (32 walls x waterlogged true/false = 64 states): the
// post part is gated on up=true, and vanilla WallBlock.shouldHavePost keeps
// up=true whenever all sides are NONE. Those 64 states use the same
// blockstate's own real post part (<wall>_wall_post) and the real post shape
// of the canonical up=true state (same block, same waterlogged).
//
// Also checks the 2 stale blockstate files that do not match the 26.3 block
// registry (item_frame, glow_item_frame are entities in 26.3) are removed from
// the app assets, test fixtures and the models bundle: 1,286 files remain.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { decode } from '../app/js/protocol/mc-states.js';
import {
  resolveState263, plainMatchingParts263, matchingParts263, wallPostState263,
} from '../app/js/world/blockstates263.js';
import {
  initShapes263, collisionBoxes263, selectionBoxes263,
} from '../app/js/world/shapes263.js';
import { ModelStore } from '../app/js/render/models.js';

const root = new URL('../', import.meta.url).pathname;
const readJson = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const states = readJson('app/data/mc263-states.json');
const fixtures = root + 'tests/fixtures/assets263/';
const appAssets = root + 'app/assets/';
const blockstates = {};
for (const f of fs.readdirSync(fixtures + 'blockstates')) {
  if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixtures + 'blockstates/' + f, 'utf8'));
}
const models = {};
for (const sub of ['block', 'item']) {
  for (const f of fs.readdirSync(fixtures + 'models/' + sub)) {
    if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = JSON.parse(fs.readFileSync(fixtures + 'models/' + sub + '/' + f, 'utf8'));
  }
}
const norm = (s) => String(s || '').replace(/^minecraft:/, '');

// ---- task 3: the 64 wall states fall back to their own real post model ----
const postStateIds = new Set();
const fallbackStates = [];
let plainEmpty = 0, noModel = 0, nonWallChanges = 0, extraChanges = 0;
for (let s = 0; s < 35723; s++) {
  const { block, combo } = decode(states, s);
  const bs = blockstates[block];
  const res = resolveState263(states, blockstates, s);
  check('resolution ' + s, !!res && res.file === block);
  if (!bs || !bs.multipart) continue;
  const plain = plainMatchingParts263(bs, combo);
  const parts = matchingParts263(bs, combo);
  if (plain.length === 0 && parts.length === 0) noModel++;
  if (plain.length === 0 && parts.length > 0) {
    plainEmpty++;
    fallbackStates.push({ s, block, combo, parts });
    if (!block.endsWith('_wall')) nonWallChanges++;
  } else if (plain.length && JSON.stringify(plain) !== JSON.stringify(parts)) extraChanges++;
}
check('64 wall states fall back to a model part', plainEmpty === 64, String(plainEmpty));
check('no multipart state resolves to no model', noModel === 0, String(noModel));
check('fallback only changes wall states', nonWallChanges === 0, String(nonWallChanges));
check('no other multipart state changes', extraChanges === 0, String(extraChanges));

const wallBlocks = new Set();
function textureExists(ref) {
  const m = norm(ref);
  return fs.existsSync(fixtures + 'textures/' + m + '.png');
}
function checkModelAssets(modelRef, label) {
  let cur = norm(modelRef);
  const seen = new Set();
  const textures = {};
  for (let depth = 0; depth < 32; depth++) {
    if (!cur || seen.has(cur)) break;
    seen.add(cur);
    const m = models[cur];
    if (!m) { check('model exists ' + label, false, cur); return; }
    if (m.textures) for (const [k, v] of Object.entries(m.textures)) if (!(k in textures)) textures[k] = v;
    const parent = norm(m.parent);
    if (!parent || parent.startsWith('builtin/')) break;
    cur = parent;
  }
  for (const [slot, ref] of Object.entries(textures)) {
    let r = ref;
    let d = 0;
    const slots = new Set();
    while (d++ < 16) {
      if (r && typeof r === 'object') { r = r.sprite || r.texture || r.path; continue; }
      if (!String(r).startsWith('#')) break;
      const key = String(r).slice(1);
      if (slots.has(key) || textures[key] === undefined) { r = null; break; }
      slots.add(key);
      r = textures[key];
    }
    if (r === null || String(r).startsWith('#')) { check('texture slot ' + label + ' ' + slot, false, String(ref)); continue; }
    if (norm(r) === 'missingno') continue;
    check('texture exists ' + label + ' ' + slot, textureExists(r), norm(r));
  }
}

for (const { s, block, combo, parts } of fallbackStates) {
  wallBlocks.add(block);
  const bs = blockstates[block];
  const postParts = bs.multipart.filter((p) => p.when && p.when.up === 'true');
  check('post part for ' + s, parts.length === 1 && postParts.length === 1 &&
    parts[0].apply.model === postParts[0].apply.model,
    `${parts.length} / ${postParts.length}`);
  check('post model name ' + s, /_wall_post$/.test(norm(parts[0].apply.model)) &&
    norm(parts[0].apply.model) === 'block/' + block + '_post', norm(parts[0].apply.model));
  checkModelAssets(parts[0].apply.model, block + '@' + s);
  const post = wallPostState263(states, s);
  postStateIds.add(post);
  check('post state differs ' + s, post !== s);
  const pd = decode(states, post);
  check('post state props ' + s, pd.block === block && pd.combo.up === 'true' &&
    pd.combo.waterlogged === combo.waterlogged &&
    ['north', 'east', 'south', 'west'].every((k) => pd.combo[k] === 'none'),
    JSON.stringify(pd.combo));
  check('post state matches post part ' + s,
    JSON.stringify(matchingParts263(bs, pd.combo)) === JSON.stringify(parts));
}
check('64 distinct fallback states', fallbackStates.length === 64 && new Set(fallbackStates.map((f) => f.s)).size === 64);
check('32 wall blocks in fallback', wallBlocks.size === 32, String(wallBlocks.size));
check('64 distinct post states', postStateIds.size === 64, String(postStateIds.size));

// ---- shapes: real post shape of the canonical up=true state ----
const shapesData = readJson('app/data/mc263-shapes.json');
initShapes263(shapesData, states);
const blockStart = new Map(states.blocks.map((b) => [b[0], b[3]]));
for (const { s, block } of fallbackStates) {
  const post = wallPostState263(states, s);
  const start = blockStart.get(block);
  const col = collisionBoxes263(block, s - start);
  const postCol = collisionBoxes263(block, post - start);
  check('collision non-empty ' + s, Array.isArray(col) && col.length > 0 && JSON.stringify(col) === JSON.stringify(postCol),
    JSON.stringify(col));
  const sel = selectionBoxes263(s);
  const postSel = selectionBoxes263(post);
  check('selection non-empty ' + s, Array.isArray(sel) && sel.length > 0 && JSON.stringify(sel) === JSON.stringify(postSel),
    JSON.stringify(sel));
  // The canonical post state keeps its own jar-derived shape.
  check('post state shape unchanged ' + s, JSON.stringify(collisionBoxes263(block, post - start)) ===
    JSON.stringify(shapesData.shapes[shapesData.blocks[block][post - start]]));
}
check('cobblestone_wall 11732 collision is post box',
  JSON.stringify(collisionBoxes263('cobblestone_wall', 11732 - 11723)) === JSON.stringify([[0.25, 0, 0.25, 0.75, 1.5, 0.75]]),
  JSON.stringify(collisionBoxes263('cobblestone_wall', 11732 - 11723)));
check('cobblestone_wall 11732 selection is post box',
  JSON.stringify(selectionBoxes263(11732)) === JSON.stringify([0.25, 0, 0.25, 0.75, 1, 0.75]),
  JSON.stringify(selectionBoxes263(11732)));

// ---- render path: ModelStore bakes the real post model for all 64 states ----
const stubAtlas = {
  uv: () => [0, 0, 1, 1],
  hasAlpha: () => false,
  layer: () => 0,
};
const store = new ModelStore(models, blockstates, stubAtlas);
let baked = 0;
for (const { s, block, combo } of fallbackStates) {
  const post = decode(states, wallPostState263(states, s)).combo;
  const m = store.bakeMultipartMerged(block, combo, 0);
  const pm = store.bakeMultipartMerged(block, post, 0);
  check('baked fallback quads ' + s, !!m && m.quads.length > 0, m ? String(m.quads.length) : 'null');
  check('baked fallback equals post ' + s, !!m && !!pm && m.quads.length === pm.quads.length &&
    JSON.stringify(m.quads.map((q) => Array.from(q.uv))) === JSON.stringify(pm.quads.map((q) => Array.from(q.uv))),
    `${m ? m.quads.length : 'null'} vs ${pm ? pm.quads.length : 'null'}`);
  if (m && m.quads.length) baked++;
}
check('all 64 fallback states bake geometry', baked === 64, String(baked));
// Neighbouring wall states still bake their normal sides (no over-fallback).
{
  const postOnly = store.bakeMultipartMerged('cobblestone_wall', { up: 'false', north: 'low', east: 'none', south: 'none', west: 'none', waterlogged: 'false' }, 0);
  const postNormal = store.bakeMultipartMerged('cobblestone_wall', { up: 'false', north: 'low', east: 'none', south: 'none', west: 'none', waterlogged: 'false' }, 0);
  check('non-empty wall state keeps plain part', !!postOnly && !!postNormal && postOnly.quads.length === postNormal.quads.length);
}

// ---- task 4: stale blockstates removed (1,288 -> 1,286) ----
const STALE = ['item_frame', 'glow_item_frame'];
const appBsDir = appAssets + 'minecraft/blockstates/';
const fixBsDir = fixtures + 'blockstates/';
const appFiles = fs.readdirSync(appBsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
const fixFiles = fs.readdirSync(fixBsDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort();
check('app blockstates 1286', appFiles.length === 1286, String(appFiles.length));
check('fixture blockstates 1286', fixFiles.length === 1286, String(fixFiles.length));
for (const name of STALE) {
  check('app stale blockstate removed ' + name, !fs.existsSync(appBsDir + name + '.json'));
  check('fixture stale blockstate removed ' + name, !fs.existsSync(fixBsDir + name + '.json'));
  check('stale name not a 26.3 block ' + name, !states.blocks.some((b) => b[0] === name));
}
const regBlocks = states.blocks.map((b) => b[0]).sort();
check('blockstates match the 26.3 block registry exactly', JSON.stringify(appFiles) === JSON.stringify(regBlocks));
check('app and fixture blockstates agree', JSON.stringify(appFiles) === JSON.stringify(fixFiles));
// item_frame / glow_item_frame stay real 26.3 items (entities, not blocks).
const itemNames = new Set(readJson('app/data/mc263-items.json').items.map((i) => i.name));
check('item_frame stays a 26.3 item', itemNames.has('item_frame') && itemNames.has('glow_item_frame'));

const bundlePath = appAssets + 'bundles/models.json';
const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
const bundleBs = Object.keys(bundle.blockstates).sort();
check('bundle blockstates 1286', bundleBs.length === 1286, String(bundleBs.length));
check('bundle blockstates match files', JSON.stringify(bundleBs) === JSON.stringify(appFiles));
for (const name of STALE) check('bundle stale blockstate removed ' + name, !(name in bundle.blockstates));
const manifest = JSON.parse(fs.readFileSync(appAssets + 'asset-manifest.json', 'utf8'));
check('manifest counts 1286 blockstates', manifest.counts && manifest.counts.blockstates === 1286, manifest.counts && String(manifest.counts.blockstates));
check('manifest models bundle hash matches file',
  crypto.createHash('sha256').update(fs.readFileSync(bundlePath)).digest('hex') === manifest.hashes['bundles/models.json']);

console.log(`wall-fallback263: ${passed} passed, ${failed} failed (${fallbackStates.length} fallback states, ${wallBlocks.size} walls, ${baked} baked, 1286 blockstates)`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
