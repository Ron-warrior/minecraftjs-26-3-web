// Visual asset coverage: every resolved blockstate model must exist, its parent
// chain must terminate, and every inherited texture file must exist.
// Reads tests/fixtures/assets263 only; that test data does not ship in the game.
// Run: node tests/test-visual263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { decode } from '../app/js/protocol/mc-states.js';
import { resolveState263, matchingParts263 } from '../app/js/world/blockstates263.js';

const root = new URL('../', import.meta.url).pathname;
const assets = root + 'tests/fixtures/assets263/';
const states = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));

const blockstates = {};
for (const f of fs.readdirSync(assets + 'blockstates')) {
  if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = JSON.parse(fs.readFileSync(assets + 'blockstates/' + f, 'utf8'));
}
const models = {};
for (const sub of ['block', 'item']) {
  for (const f of fs.readdirSync(assets + 'models/' + sub)) {
    if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = JSON.parse(fs.readFileSync(assets + 'models/' + sub + '/' + f, 'utf8'));
  }
}

const norm = (ref) => String(ref || '').replace(/^minecraft:/, '');
const textureExists = (ref) => fs.existsSync(assets + 'textures/' + norm(ref) + '.png');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const missingModels = new Map();
const missingTextures = new Map();
const badParents = new Map();
const textureRefs = new Set();
const modelRefs = new Set();
let emptyStates = 0, builtinModels = 0;

function addMissing(map, key, detail) {
  if (!map.has(key)) map.set(key, detail);
}

function checkModel(ref, state, block) {
  const key = norm(ref);
  modelRefs.add(key);
  const m = models[key];
  if (!m) { addMissing(missingModels, key, block + '@' + state); return; }
  // Merge textures child-first; child overrides parent.
  const tex = {};
  const seen = new Set();
  let cur = key;
  for (let depth = 0; depth < 32; depth++) {
    if (!cur || seen.has(cur)) break;
    seen.add(cur);
    const cm = models[cur];
    if (!cm) { addMissing(badParents, cur, key); break; }
    if (cm.textures) for (const [k, v] of Object.entries(cm.textures)) if (!(k in tex)) tex[k] = v;
    const parent = norm(cm.parent);
    if (!parent) break;
    if (parent.startsWith('builtin/') || parent === 'builtin/generated' || parent === 'builtin/entity') { builtinModels++; break; }
    cur = parent;
  }
  for (const [slot, refv] of Object.entries(tex)) {
    // Resolve template slots (#all, #bottom, …) after the whole chain is merged.
    // 26.3 texture values may be objects: { sprite, force_translucent }.
    let r = refv;
    let depth = 0;
    const seenSlots = new Set();
    while (depth++ < 16) {
      if (r && typeof r === 'object') { r = r.sprite || r.texture || r.path; continue; }
      if (!String(r).startsWith('#')) break;
      const slotName = String(r).slice(1);
      if (seenSlots.has(slotName) || tex[slotName] === undefined) { r = null; break; }
      seenSlots.add(slotName);
      r = tex[slotName];
    }
    if (r === null || String(r).startsWith('#')) { addMissing(missingTextures, slot + '=' + refv, key + ' unresolved variable'); continue; }
    const t = norm(r);
    if (t === 'missingno') continue; // vanilla's built-in fallback, intentionally absent
    textureRefs.add(t);
    if (!textureExists(r)) addMissing(missingTextures, t, key + ' ' + slot);
  }
}

for (let s = 0; s < 35723; s++) {
  const { block, combo } = decode(states, s);
  const res = resolveState263(states, blockstates, s);
  const bs = blockstates[block];
  if (!res || !bs) { check('resolution ' + s, false, block); continue; }
  const entries = [];
  if (bs.variants) {
    const v = bs.variants[res.variant];
    if (Array.isArray(v)) entries.push(...v); else if (v) entries.push(v);
  } else if (bs.multipart) {
    // matchingParts263 includes the real wall post fallback for the 64 wall
    // states with up=false and all sides none, so every state has a model.
    const parts = matchingParts263(bs, combo);
    if (!parts.length) { emptyStates++; continue; }
    for (const part of parts) {
      if (Array.isArray(part.apply)) entries.push(...part.apply); else if (part.apply) entries.push(part.apply);
    }
  }
  if (!entries.length) { check('entries ' + s, false, block); continue; }
  for (const e of entries) if (e && e.model) checkModel(e.model, s, block);
}

// Known anchors.
check('models loaded', Object.keys(models).length === 4192, String(Object.keys(models).length));
check('blockstates loaded', Object.keys(blockstates).length === 1286, String(Object.keys(blockstates).length));
check('empty multipart states', emptyStates === 0, String(emptyStates));
check('stone model exists', !!models['block/stone']);
check('stone texture exists', textureExists('block/stone'));
check('water texture exists', textureExists('block/water_still'));
check('missing model detected', !models['block/not_a_model_263']);

console.log(`visual263: ${passed} passed, ${failed} failed`);
console.log(`states: 35723, empty multipart: ${emptyStates}, unique models: ${modelRefs.size}, unique textures: ${textureRefs.size}, builtin parents: ${builtinModels}`);
console.log(`missing models: ${missingModels.size}, missing textures: ${missingTextures.size}, bad parents: ${badParents.size}`);
if (missingModels.size) console.log('  model samples:', [...missingModels].slice(0, 10));
if (missingTextures.size) console.log('  texture samples:', [...missingTextures].slice(0, 10));
if (badParents.size) console.log('  parent samples:', [...badParents].slice(0, 10));
if (failed || missingModels.size || missingTextures.size || badParents.size) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
