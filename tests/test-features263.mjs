// Gate: native 26.3 decoration against the real jar's seed-42 chunk (0,0).
// Runs the full generator path (terrain, carvers, underground structures,
// all feature steps) for the 5x5 neighbourhood and compares chunk (0,0).
// Structures must be included: they run before the ore steps and their air
// and planks are part of the world the later features see.

import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263, blockForState, isAir263 } from '../app/js/world/blocks263.js';
import { loadBlockTags263, buildFeatureOrder263 } from '../app/js/local/vanilla26/features263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
const features = new Map(), placed = new Map(), rawTags = new Map(), providers = new Map();
function walk(dir, map, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walk(q, map, prefix + f + '/');
    else if (f.endsWith('.json')) map.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')));
  }
}
walk(path.join(base, 'density_function'), density);
walk(path.join(base, 'noise'), noise);
walk(path.join(base, 'material_rule'), rules);
walk(path.join(base, 'material_condition'), conditions);
walk(path.join(base, 'carver'), carvers);
walk(path.join(base, 'feature'), features);
walk(path.join(base, 'block_state_provider'), providers);
walk(path.join(base, 'placed_feature'), placed);
const tagDir = path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block');
for (const f of fs.readdirSync(tagDir)) {
  if (!f.endsWith('.json')) continue;
  rawTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(tagDir, f), 'utf8')).values);
}

const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initBlocks263(blocksJson);
const blockNames = blocksJson.blocks.map((b) => b.name);
const tags = loadBlockTags263(rawTags, blockNames);

// Biome tags for structure start validation (the live generator gets the same
// resolved set). Structures run before the ore steps, so the feature input is
// only vanilla-exact when they are placed.
const rawBiomeTags = new Map();
function walkTagDir(dir, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walkTagDir(q, prefix + f + '/');
    else if (f.endsWith('.json')) rawBiomeTags.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')).values);
  }
}
walkTagDir(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/worldgen/biome'));
const biomeTags = new Map();
function resolveBiomeTag(name) {
  if (biomeTags.has(name)) return biomeTags.get(name);
  const out = new Set();
  biomeTags.set(name, out);
  for (const v of rawBiomeTags.get(name) || []) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) for (const x of resolveBiomeTag(v.slice(1))) out.add(x);
    else out.add(v.replace('minecraft:', ''));
  }
  return out;
}
for (const k of rawBiomeTags.keys()) resolveBiomeTag(k);

const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));

const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: blocksJson, biomes, features, placed, providers,
  featureTags: tags, featureOrder, biomeFeatures: featureOrder.biomeFeatures,
  structures: { biomeTags },
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
});

const order = featureOrder.steps;
const nativeOrder = buildFeatureOrder263(featureOrder.biomes, featureOrder.biomeFeatures);
let orderMismatch = 0;
for (let s = 0; s < order.length; s++) {
  if (JSON.stringify(order[s]) !== JSON.stringify(nativeOrder[s] || [])) orderMismatch++;
}
if (process.env.ORDER) console.log('order mismatch steps:', orderMismatch, order.map((s) => s.length), nativeOrder.map((s) => s.length));

// Full decorated chunk through the live generator path: terrain + carvers +
// underground structures (step 3) + features. Vanilla's capture contains the
// mineshaft, and its air/planks are inputs to the later ore steps, so the
// feature-only path was comparing against a different world.
const t0 = Date.now();
const center = gen.generateDecoratedChunk(0, 0);
const ms = Date.now() - t0;

// Decode oracle chunk (0,0).
const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-seed42.bin');
let o = 12, oracle;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const blocks = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++, o += 2) blocks[j] = bin.readUInt16LE(o);
    const bio = new Uint8Array(64);
    bio.set(bin.subarray(o, o + 64)); o += 64;
    secs.push({ blocks, bio });
  }
  if (x === 0 && z === 0) oracle = secs;
}
let same = 0, mask = 0, total = 0;
const diffs = new Map();
const nameOf = (s) => blockForState(s)?.name || String(s);
for (let sy = 0; sy < 24; sy++) {
  for (let i = 0; i < 4096; i++) {
    const a = oracle[sy].blocks[i];
    const b = center.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) same++;
    else if (process.env.STATS) {
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
    }
    if ((!isAir263(a)) === (!isAir263(b))) mask++;
    total++;
  }
}
const exact = same / total, maskPct = mask / total;
console.log(JSON.stringify({ total, exact: +exact.toFixed(4), mask: +maskPct.toFixed(4), ms, orderMismatch }));
if (process.env.GATE) {
  const failed = [];
  if (exact < 0.9960) failed.push('exact regressed ' + exact);
  if (maskPct < 0.996) failed.push('mask regressed ' + maskPct);
  if (orderMismatch) failed.push('feature order mismatch');
  if (failed.length) { console.log(failed); process.exit(1); }
}
if (process.env.STATS) console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 30));
if (process.env.DUMP) {
  const all = [];
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    const a = oracle[sy].blocks[i];
    const b = center.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a !== b) all.push([i & 15, sy * 16 + (i >> 8) - 64, (i >> 4) & 15, nameOf(a), nameOf(b)]);
  }
  const pick = process.env.DUMP === '1' ? all : all.filter((d) => d[3] + ' -> ' + d[4] === process.env.DUMP);
  console.log('DUMP', pick.length, JSON.stringify(pick.slice(0, Number(process.env.DUMPN) || 120)));
}
if (process.env.GATE) {
  const failed = [];
  if (exact < 0.9385) failed.push('exact regressed ' + exact);
  if (maskPct < 0.9964) failed.push('mask regressed ' + maskPct);
  if (failed.length) { console.log(failed); process.exit(1); }
}
