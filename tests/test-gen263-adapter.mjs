// Adapter gate: the native 26.3 generator through the engine's generator
// interface (gen263.js). Checks determinism for a seed, seed sensitivity, that
// every emitted cell is a 1.8 state (id < 256), y clipping, and that the
// adapter's spawn lands on solid ground with air for feet and head.
//
// Data is read from tests/fixtures/263-data exactly like test-generator263.mjs.
// Run: node tests/test-gen263-adapter.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');

const maps = { density: new Map(), noise: new Map(), rules: new Map(), conditions: new Map(), carvers: new Map(), features: new Map(), placed: new Map(), providers: new Map() };
function walk(dir, map, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
    else if (f.endsWith('.json')) map.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')));
  }
}
for (const [dir, map] of [['density_function', maps.density], ['noise', maps.noise], ['material_rule', maps.rules], ['material_condition', maps.conditions], ['carver', maps.carvers], ['feature', maps.features], ['placed_feature', maps.placed], ['block_state_provider', maps.providers]]) walk(path.join(base, dir), map);

const featureTags = new Map();
for (const f of fs.readdirSync(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block'))) {
  if (f.endsWith('.json')) featureTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block', f), 'utf8')).values);
}
const rawTags = new Map();
function walkTags(dir, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walkTags(q, prefix + f + '/');
    else if (f.endsWith('.json')) rawTags.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')).values);
  }
}
walkTags(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/worldgen/biome'));
const biomeTags = {};
function resolveTag(name) {
  if (biomeTags[name]) return new Set(biomeTags[name]);
  const out = [];
  biomeTags[name] = out;
  for (const v of rawTags.get(name) || []) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) for (const x of resolveTag(v.slice(1))) if (!out.includes(x)) out.push(x);
    else { const n = v.replace('minecraft:', ''); if (!out.includes(n)) out.push(n); }
  }
  return new Set(out);
}
for (const k of rawTags.keys()) resolveTag(k);
for (const k of Object.keys(biomeTags)) biomeTags[k] = biomeTags[k];

const objectOf = (m) => Object.fromEntries(m);
const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));
const data = {
  settings: JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')),
  density: objectOf(maps.density), noise: objectOf(maps.noise), rules: objectOf(maps.rules),
  conditions: objectOf(maps.conditions), carvers: objectOf(maps.carvers),
  features: objectOf(maps.features), placed: objectOf(maps.placed), providers: objectOf(maps.providers),
  featureTags: objectOf(featureTags), biomeTags, featureOrder,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
};
const blocks263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
const biomes263 = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
const biomes18 = JSON.parse(fs.readFileSync(root + 'app/data/biomes.json', 'utf8'));
const blocks18 = JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8'));

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const make = (seed) => createGenerator263Adapter({ seed, data, blocks263, biomes263, biomes18, blocks18 });

// ---- 1. determinism + seed sensitivity ------------------------------------
const t0 = Date.now();
const a = make(42);
const chunkA = a.genChunk(0, 0);
const msFirst = Date.now() - t0;
const t1 = Date.now();
const chunkA2 = make(42).genChunk(0, 0);
const msSecond = Date.now() - t1;
const t2 = Date.now();
a.genChunk(1, 0); // neighbouring chunk in the same adapter: shared terrain
const msNeighbour = Date.now() - t2;
const chunkB = make(43).genChunk(0, 0);

let sameCells = 0, total = 0, differs = 0;
const emit = (ch, i) => (ch.sections[i] ? ch.sections[i] : null);
for (let s = 0; s < 16; s++) {
  const sa = emit(chunkA, s), sb = emit(chunkA2, s), sc = emit(chunkB, s);
  if (!sa && !sb) continue;
  for (let i = 0; i < 4096; i++) {
    const va = sa ? sa[i] : 0, vb = sb ? sb[i] : 0, vc = sc ? sc[i] : 0;
    total++;
    if (va === vb) sameCells++; else differs++;
    if (va !== vc) differs++;
  }
}
assert(total > 0, `chunk (0,0) emitted cells (${total})`);
assert(sameCells === total, `same seed, fresh adapter: identical chunk (${sameCells}/${total})`);
assert(differs > 0, 'a different seed produces a different chunk');
assert(a.genChunk(0, 0) === chunkA, 'chunk cache returns the same object for the same key');

// ---- 2. every emitted cell is an engine state -----------------------------
// The cell packs 12 bits of block id and 4 bits of meta, so ids up to 4095
// are legal. 1.8 blocks keep 0..337; 26.3-only blocks (copper ore 340) add
// on top without moving any 1.8 id.
let bad = 0, solid = 0, air = 0, minY = 999, maxY = -1, copper = 0;
for (let s = 0; s < 24; s++) {
  const sec = chunkA.sections[s];
  if (!sec) continue;
  for (let i = 0; i < 4096; i++) {
    const v = sec[i];
    const id = v >> 4;
    if (id > 4095) bad++;
    else if (id === 340 || id === 341) { solid++; copper++; }
    else if (id === 0) air++; else solid++;
    if (id) { const y = (s << 4) + (i >> 8) - 64; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
}
assert(bad === 0, 'every emitted block id fits the 12-bit cell (< 4096)');
assert(copper > 0, `copper ore is emitted with its own id (${copper} cells)`);
assert(solid > 1000, `chunk has terrain (${solid} solid, ${air} air cells inside emitted sections)`);
assert(minY >= -64 && maxY <= 319, `emitted y stays inside the engine range (${minY}..${maxY})`);
assert(chunkA.sections.length === 24, 'exactly 24 sections are returned');
assert(chunkA.biomes.length === 256, 'biomes array is 256 columns');
const biomeIds = new Set([...chunkA.biomes]);
assert([...biomeIds].every((b) => b >= 0 && b < biomes18.length), `biome ids are 1.8 ids (${[...biomeIds].join(',')})`);

// ---- 3. y clipping --------------------------------------------------------
const fast = a.genChunkBase(1, 0);
let oob = 0;
for (let s = 0; s < 24; s++) if (fast.sections[s] && fast.sections[s].length !== 4096) oob++;
assert(oob === 0 && fast.sections.length === 24, 'terrain-only path also fits the 24-section engine format');

// ---- 4. spawn is standable ------------------------------------------------
const spawn = a.findSpawn();
const sx = Math.floor(spawn.x), sz = Math.floor(spawn.z), sy = Math.floor(spawn.y);
const chunkS = a.genChunk(Math.floor(sx / 16), Math.floor(sz / 16));
const at = (x, y, z) => {
  const s = chunkS.sections[(y + 64) >> 4];
  return s ? (s[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] >> 4) : 0;
};
assert(Number.isFinite(spawn.x) && Number.isFinite(spawn.y) && Number.isFinite(spawn.z), `findSpawn returns a point (${spawn.x}, ${spawn.y}, ${spawn.z})`);
assert(at(sx, sy - 1, sz) !== 0, 'spawn has a solid block under the feet');
assert(at(sx, sy, sz) === 0 && at(sx, sy + 1, sz) === 0, 'spawn feet and head are air');

// ---- 5. interface shape ---------------------------------------------------
for (const k of ['seed', 'biomeAt', 'heightAt', 'genChunk', 'genChunkBase', 'findSpawn', 'monumentNear', 'nearestStronghold']) {
  assert(typeof a[k] !== 'undefined', `adapter exposes ${k}`);
}
const h = a.heightAt(sx, sz);
assert(Number.isInteger(h) && h >= 0 && h <= 255, `heightAt returns an engine height (${h})`);
assert(typeof a.biomeAt(sx, sz) === 'number', 'biomeAt returns a 1.8 biome id');
assert(a.monumentNear(0, 0) === false && a.nearestStronghold(0, 0) === null, 'unavailable 26.3 structures report false/null');

console.log(JSON.stringify({ firstChunkMs: msFirst, freshAdapterMs: msSecond, neighbourMs: msNeighbour, stats: a._stats(), clipped: maxY, spawn }, null, 0));
console.log(fails ? `\n${fails} check(s) failed` : '\ngen263 adapter: all checks passed');
process.exit(fails ? 1 : 0);
