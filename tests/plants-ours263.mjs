// List plant base positions in our generated decorated chunk (0,0).
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { blockForState, valueOfState263 } from '../app/js/world/blocks263.js';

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
const idx = (x, y, z) => x | (z << 4) | ((y + 64) << 8);
if (process.env.BIOMES) {
  const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-seed42.bin');
  let o = 12, oracleBiomes;
  for (let ci = 0; ci < bin.readUInt32LE(8); ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const secs = [];
    for (let k = 0; k < 24; k++) {
      o += 4 + 4096 * 2;
      const bs = new Uint8Array(64);
      for (let j = 0; j < 64; j++, o += 1) bs[j] = bin.readUInt8(o);
      secs.push(bs);
    }
    if (x === 0 && z === 0) oracleBiomes = secs;
  }
  const names = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
  const list = Array.isArray(names) ? names : names.biomes || names.order || [];
  let diff = 0;
  for (let s = 0; s < 24; s++) for (let i = 0; i < 64; i++) {
    const a = oracleBiomes[s][i], b = out.biomes[s * 64 + i];
    if (a !== b) { if (diff < 20) console.log('BIOMEDIFF sec', s, 'i', i, a, b); diff++; }
  }
  console.log('biome cell diffs', diff);
  const cellAt = (x, y, z) => out.biomes[(((y + 64) >> 4) * 64) + ((((y + 64) & 15) >> 2) * 16) + ((z >> 2) * 4) + (x >> 2)];
  for (const [x, y, z] of [[11, 49, 4], [11, 49, 5], [11, 49, 6], [11, 49, 7], [8, 49, 3], [13, 49, 8], [14, 50, 8], [10, 46, 11], [15, 49, 12], [9, 43, 13], [14, 49, 14], [13, 48, 15]]) {
    console.log('CELL', x, y, z, cellAt(x, y, z));
  }
  process.exit(0);
}
const rows = [];
for (let y = -64; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  const id = out.blocks[idx(x, y, z)];
  const b = blockForState(id);
  if (!b) continue;
  if (b.name === 'seagrass') rows.push([x, y, z, 'short']);
  else if (b.name === 'tall_seagrass') {
    const half = valueOfState263(id, 'half');
    rows.push([x, y, z, 'tall' + (half === 'upper' ? '-upper' : '')]);
  }
}
rows.sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);
for (const r of rows) console.log(r.join(' '));
