// Terrain+carver gate: native seed-42 chunk (0,0) vs vanilla with features
// and structures disabled by datapack (tests/fixtures/263-oracle-nofeat.bin).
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
const gen = createGenerator263({
  seed: 42, settings, density, noise, rules, conditions, carvers,
  blocks: blocksJson, biomes,
  biomeParameters: JSON.parse(fs.readFileSync(root + 'tests/fixtures/263-data/biome-parameters.json', 'utf8'))['minecraft:overworld'],
});
const center = gen.generateChunk(0, 0);
const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-nofeat.bin');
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
const nameOf = (s) => blockForState(s)?.name || String(s);
const idx = (x, y, z) => x | (z << 4) | ((y + 64) << 8);
const oracleState = (x, y, z) => oracle[(y + 64) >> 4][x | (z << 4) | (((y + 64) & 15) << 8)];
let same = 0, mask = 0, total = 0;
const diffs = new Map();
for (let sy = 0; sy < 24; sy++) {
  for (let i = 0; i < 4096; i++) {
    const a = oracle[sy][i];
    const b = center.blocks[(i & 0xff) | (((sy << 4) + (i >> 8)) << 8)];
    if (a === b) same++;
    else {
      const k = nameOf(a) + ' -> ' + nameOf(b);
      diffs.set(k, (diffs.get(k) || 0) + 1);
    }
    if ((!isAir263(a)) === (!isAir263(b))) mask++;
    total++;
  }
}
console.log(JSON.stringify({ total, exact: +(same / total).toFixed(4), mask: +(mask / total).toFixed(4) }));
console.log([...diffs].sort((a, b) => b[1] - a[1]).slice(0, 20));
if (process.env.DUMP) {
  for (let y = -64; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
    const a = oracleState(x, y, z), b = center.blocks[idx(x, y, z)];
    if (a === b) continue;
    const an = blockForState(a)?.name || String(a), bn = blockForState(b)?.name || String(b);
    if (process.env.DUMP !== '1' && an !== process.env.DUMP && bn !== process.env.DUMP) continue;
    console.log('DIFF', x, y, z, an, '->', bn);
  }
}
