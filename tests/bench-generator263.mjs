// Native 26.3 generator throughput: one warm-up chunk, then N measured chunks.
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';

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
const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
const settings = normalizeNoiseSettings(JSON.parse(fs.readFileSync(path.join(base, 'noise_settings/overworld.json'), 'utf8')));
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: JSON.parse(fs.readFileSync(root + 'app/data/mc263-blocks.json', 'utf8')),
  biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
});

const N = Number(process.argv[2] || 8);
gen.generateChunk(0, 0); // warm-up (JIT + parsed density graph)
const times = [];
for (let i = 1; i <= N; i++) {
  const cx = i % 5, cz = Math.floor(i / 5);
  const t0 = performance.now();
  gen.generateChunk(cx, cz);
  times.push(performance.now() - t0);
}
times.sort((a, b) => a - b);
console.log(JSON.stringify({
  chunks: N,
  p50ms: +times[Math.floor(N / 2)].toFixed(2),
  minMs: +times[0].toFixed(2),
  maxMs: +times[N - 1].toFixed(2),
  meanMs: +(times.reduce((a, b) => a + b, 0) / N).toFixed(2),
  chunksPerSec: +(1000 / (times.reduce((a, b) => a + b, 0) / N)).toFixed(1),
}));
