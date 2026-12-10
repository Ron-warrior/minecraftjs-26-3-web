// Compare native terrain (with and without carvers) to the vanilla oracles
// captured with features+structures disabled (mask = carvers on, maskbase = off).
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263, blockForState, isAir263 } from '../app/js/world/blocks263.js';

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
function gen(carverMap) {
  return createGenerator263({
    seed: 42, settings, density, noise, rules, conditions, carvers: carverMap,
    blocks: blocksJson, biomes,
    biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
  });
}
const withCarvers = gen(carvers).generateChunk(0, 0);
const noCarvers = gen(new Map()).generateChunk(0, 0);

function decode(file) {
  const bin = fs.readFileSync(root + 'tests/fixtures/' + file);
  let o = 12;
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
    if (x === 0 && z === 0) return secs;
  }
}
const maskOracle = decode('263-oracle-mask.bin');
const baseOracle = decode('263-oracle-maskbase.bin');
const nameOf = (s) => blockForState(s)?.name || String(s);
function compare(oracle, chunk, label) {
  let same = 0, total = 0, mask = 0;
  const diffs = new Map();
  for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
    const a = oracle[sy][i];
    const b = chunk.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) same++;
    else {
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
    }
    if ((!isAir263(a)) === (!isAir263(b))) mask++;
    total++;
  }
  console.log(label, JSON.stringify({ exact: +(same / total).toFixed(4), mask: +(mask / total).toFixed(4) }));
  console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 12));
}
compare(maskOracle, withCarvers, 'with-carvers');
compare(baseOracle, noCarvers, 'no-carvers');

// Vanilla mask fill: positions that differ between maskbase and mask oracles.
let changed = 0, water = 0, air = 0, lava = 0, other = 0;
for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
  const a = baseOracle[sy][i], b = maskOracle[sy][i];
  if (a === b) continue;
  changed++;
  const n = nameOf(b);
  if (n === 'water') water++;
  else if (n === 'air' || n === 'cave_air') air++;
  else if (n === 'lava') lava++;
  else other++;
}
console.log('vanilla carved', { changed, water, air, lava, other });

// Which carver produced the extra water positions (vanilla stone, native water)?
const { carveChunk263 } = await import('../app/js/local/vanilla26/carver263.js');
const byCarver = new Map();
for (const id of ['minecraft:cave', 'minecraft:cave_extra_underground', 'minecraft:canyon']) {
  const m = carveChunk263({ seed: 42, minY: -64, height: 384, carvers: new Map([[id, carvers.get(id)]]), cx: 0, cz: 0 });
  byCarver.set(id, m);
}
const coverage = new Map();
let extraWater = 0;
for (let sy = 0; sy < 24; sy++) for (let i = 0; i < 4096; i++) {
  const a = nameOf(maskOracle[sy][i]);
  const b = nameOf(withCarvers.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)]);
  if (a !== 'stone' || b !== 'water') continue;
  extraWater++;
  const x = i & 15, z = (i >> 4) & 15, y = -64 + sy * 16 + (i >> 8);
  const key = x + z * 16 + (y + 64) * 256;
  let hit = [];
  for (const [id, m] of byCarver) if (m.set.has(key)) hit.push(id.replace('minecraft:', ''));
  const k = hit.join('+') || 'none';
  coverage.set(k, (coverage.get(k) || 0) + 1);
}
console.log('extra water', extraWater, [...coverage]);
