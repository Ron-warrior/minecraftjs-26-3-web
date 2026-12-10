// Compare OCEAN_FLOOR heights derived from the oracle capture with the heights
// derived from our generated chunk, for every column.
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { blockForState } from '../app/js/world/blocks263.js';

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
for (const [d, m] of [['density_function', density], ['noise', noise], ['material_rule', rules], ['material_condition', conditions], ['carver', carvers], ['feature', features], ['placed_feature', placed], ['block_state_provider', providers]]) walk(path.join(base, d), m);
const featureTags = new Map();
const td = path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block');
for (const f of fs.readdirSync(td)) if (f.endsWith('.json')) featureTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(td, f), 'utf8')).values);
const rawTags = new Map();
function walkTags(dir, prefix = '') {
  for (const f of fs.readdirSync(dir)) {
    const q = path.join(dir, f);
    if (fs.statSync(q).isDirectory()) walkTags(q, prefix + f + '/');
    else if (f.endsWith('.json')) rawTags.set('minecraft:' + prefix + f.slice(0, -5), JSON.parse(fs.readFileSync(q, 'utf8')).values);
  }
}
walkTags(path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/worldgen/biome'));
const biomeTags = new Map();
function resolveTag(name) {
  if (biomeTags.has(name)) return biomeTags.get(name);
  const out = new Set();
  biomeTags.set(name, out);
  for (const v of rawTags.get(name) || []) {
    if (typeof v !== 'string') continue;
    if (v.startsWith('#')) for (const x of resolveTag(v.slice(1))) out.add(x);
    else out.add(v.replace('minecraft:', ''));
  }
  return out;
}
for (const k of rawTags.keys()) resolveTag(k);
const featureOrder = JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/feature-order.json', 'utf8'));
const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const blocks = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers, blocks, biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
  features, placed, providers, featureTags, featureOrder,
  biomeFeatures: featureOrder.biomeFeatures,
  structures: { biomeTags },
});
const out = gen.generateDecoratedChunk(0, 0);

// blocks_motion_in_heightmap = blocks_motion_no_leaves + leaves
function resolveTagSet(name, seen = new Set()) {
  if (seen.has(name)) return new Set();
  seen.add(name);
  const out = new Set();
  for (let v of rawTags.get(name) || featureTags.get(name) || []) {
    v = String(v);
    if (v.startsWith('#')) for (const x of resolveTagSet(v.slice(1), seen)) out.add(x);
    else out.add(v);
  }
  return out;
}
const motion = resolveTagSet('minecraft:blocks_motion_in_heightmap');
const tagHas = (state) => {
  const b = blockForState(state);
  if (!b) return false;
  return motion.has('minecraft:' + b.name) || motion.has(b.name);
};

const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-seed42.bin');
let o = 12, oracle;
for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const secs = [];
  for (let k = 0; k < 24; k++) {
    o += 4;
    const bs = new Uint16Array(4096);
    for (let j = 0; j < 4096; j++, o += 2) bs[j] = bin.readUInt16LE(o);
    o += 64;
    secs.push(bs);
  }
  if (x === 0 && z === 0) oracle = secs;
}
function heightFrom(get, x, z) {
  for (let y = 319; y >= -64; y--) if (tagHas(get(x, y, z))) return y + 1;
  return -64;
}
let diff = 0;
for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  const a = heightFrom((x2, y, z2) => oracle[(y + 64) >> 4][x2 | (z2 << 4) | (((y + 64) & 15) << 8)], x, z);
  const b = heightFrom((x2, y, z2) => out.blocks[x2 | (z2 << 4) | ((y + 64) << 8)], x, z);
  if (a !== b) { diff++; console.log('HEIGHT', x, z, a, b); }
}
console.log('height diffs', diff, 'tag size', motion.size);
