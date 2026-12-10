// Compare Aquifer263.computeSubstance with the Java AquiferProbe dump.
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263, isAir263 } from '../app/js/world/blocks263.js';

const root = process.cwd() + '/';
const base = path.join(root, 'tests/fixtures/263-data/data/minecraft/worldgen');
const density = new Map(), noise = new Map(), rules = new Map(), conditions = new Map(), carvers = new Map();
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
const blocksJson = JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8'));
initBlocks263(blocksJson);
const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
let aq = null;
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: blocksJson, biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
  onAquifer: (a) => { aq = a; },
});
gen.generateChunk(0, 0);
if (!aq) throw new Error('no aquifer captured');
const java = fs.readFileSync('/tmp/aquifer263.bin');
const water = blocksJson.blocks.find((b) => b.name === 'water').minStateId;
const lava = blocksJson.blocks.find((b) => b.name === 'lava').minStateId;
function code(s) {
  if (s == null) return 0;
  if (isAir263(s)) return 1;
  if (s === water) return 2;
  if (s === lava) return 3;
  return 4;
}
let diff = 0;
const samples = [];
for (let y = -64; y < 320; y++) {
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      const a = java[(y + 64) * 256 + z * 16 + x];
      const b = code(aq.computeSubstance(x, y, z, 0));
      if (a === b) continue;
      diff++;
      if (samples.length < 12) samples.push([x, y, z, a, b]);
    }
  }
}
console.log(JSON.stringify({ diff, samples }));
