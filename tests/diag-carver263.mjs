// Carver/water mismatch diagnostic for seed-42 chunk (0,0).
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263, blockForState, isAir263 } from '../app/js/world/blocks263.js';
import { carveChunk263, applyCarvingMask263 } from '../app/js/local/vanilla26/carver263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
const features = new Map(), placed = new Map(), rawTags = new Map();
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
const tagDir = path.join(root, 'tests/fixtures/263-data/data/minecraft/tags/block');
for (const f of fs.readdirSync(tagDir)) {
  if (!f.endsWith('.json')) continue;
  rawTags.set('minecraft:' + f.slice(0, -5), JSON.parse(fs.readFileSync(path.join(tagDir, f), 'utf8')).values);
}

const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initBlocks263(blocksJson);
const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: blocksJson, biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
});

const center = gen.generateChunk(0, 0);
const pre = new Uint16Array(center.blocks);
const mask = carveChunk263({ seed: 42, minY: -64, height: 384, carvers, cx: 0, cz: 0 });
console.log('mask', mask.set.size);

// Oracle decode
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
    o += 64;
    secs.push(blocks);
  }
  if (x === 0 && z === 0) oracle = secs;
}
const ora = (x, y, z) => oracle[(y + 64) >> 4][x + z * 16 + (((y + 64) & 15) << 8)];
const name = (s) => blockForState(s)?.name || String(s);
const water = blocksJson.blocks.find((b) => b.name === 'water').minStateId;

const buckets = new Map();
for (let y = -64; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  const a = ora(x, y, z);
  const b = center.blocks[x + z * 16 + ((y + 64) << 8)];
  if (a === b) continue;
  const k = name(a) + ' -> ' + name(b);
  if (!buckets.has(k)) buckets.set(k, []);
  if (buckets.get(k).length < 6) buckets.get(k).push([x, y, z, name(pre[x + z * 16 + ((y + 64) << 8)]), mask.set.has(x + z * 16 + ((y + 64) << 8)) ? 'mask' : '-']);
}
for (const k of ['air -> water', 'stone -> water', 'water -> stone', 'dirt -> water', 'clay -> water', 'cave_air -> stone', 'water -> andesite', 'water -> dirt']) {
  console.log(k, JSON.stringify(buckets.get(k) || []));
}
