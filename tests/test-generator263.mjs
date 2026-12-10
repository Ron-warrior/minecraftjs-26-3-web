// Gate: native 26.3 generator against the real jar's seed-42 chunk (0,0).
// Checks exact block states, solid/air mask, biome ids, determinism and that
// every emitted state is a valid 26.3 block state.

import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { blockForState, isAir263 } from '../app/js/world/blocks263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
const features = new Map(), placed = new Map(), providers = new Map();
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
walk(path.join(base, 'placed_feature'), placed);
walk(path.join(base, 'block_state_provider'), providers);
const featureTags = new Map();
const tagDir = path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block');
for (const f of fs.readdirSync(tagDir)) {
  if (f.endsWith('.json')) featureTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(tagDir, f), 'utf8')).values);
}
const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));

// Biome tags for structure start validation (recursive # references).
const rawBiomeTags = new Map();
function walkBiomeTags(dir, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walkBiomeTags(q, prefix + f + '/');
    else if (f.endsWith('.json')) rawBiomeTags.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')).values);
  }
}
walkBiomeTags(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/worldgen/biome'));
const biomeTags = new Map();
function resolveBiomeTag(name) {
  if (biomeTags.has(name)) return biomeTags.get(name);
  const set = new Set();
  biomeTags.set(name, set);
  for (const v of rawBiomeTags.get(name) || []) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) for (const x of resolveBiomeTag(v.slice(1))) set.add(x);
    else set.add(v.replace('minecraft:', ''));
  }
  return set;
}
for (const k of rawBiomeTags.keys()) resolveBiomeTag(k);

const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const generatorOpts = {
  seed: 42, settings, density, noise, rules, conditions, carvers,
  // The seed-42 spawn chunk, read from the oracle capture footprint.
  spawnChunk: (process.env.SPAWN || '-2,0').split(',').map(Number),
  blocks: JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')),
  biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
  features, placed, providers, featureTags, featureOrder,
  biomeFeatures: featureOrder.biomeFeatures,
  structures: { biomeTags },
};
const makeGenerator = () => createGenerator263(generatorOpts);
const gen = makeGenerator();

// Decode the jar capture for chunk (0,0).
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

const t0 = Date.now();
const out = gen.generateDecoratedChunk(0, 0);
const ms = Date.now() - t0;
// A fresh generator: structure starts carry vanilla's one-shot "already placed"
// flags (spawner/chest), so reusing the instance is not a determinism test.
const again = makeGenerator().generateDecoratedChunk(0, 0);
let same = 0, mask = 0, biomeSame = 0, total = 0, invalid = 0;
const diffs = new Map();
const nameOf = (s) => blockForState(s)?.name || String(s);
for (let sy = 0; sy < 24; sy++) {
  for (let i = 0; i < 4096; i++) {
    const a = oracle[sy].blocks[i];
    const b = out.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) same++;
    else if (process.env.STATS) {
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
    }
    if ((!isAir263(a)) === (!isAir263(b))) mask++;
    if (b !== again.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)]) invalid++;
    if (!blockForState(b)) invalid++;
    total++;
  }
  for (let i = 0; i < 64; i++) if (oracle[sy].bio[i] === out.biomes[sy * 64 + i]) biomeSame++;
}
const exact = same / total, maskPct = mask / total, biomePct = biomeSame / (24 * 64);
const failed = [];
if (exact < 0.9990) failed.push('exact states ' + exact);
if (maskPct < 0.9995) failed.push('solid mask ' + maskPct);
// Undeground structures land at step 3: a mineshaft corridor crosses (0,0) here.
if (!out.blocks.some((s) => blockForState(s)?.name === 'oak_planks')) failed.push('no mineshaft placed');
if (biomePct !== 1) failed.push('biomes ' + biomePct);
if (invalid) failed.push('invalid/non-deterministic states ' + invalid);
console.log(JSON.stringify({
  total, exact: +exact.toFixed(4), mask: +maskPct.toFixed(4), biomes: +biomePct.toFixed(4),
  ms, failed,
}, null, 2));
if (process.env.STATS) {
  console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 24));
}
if (failed.length) process.exit(1);
