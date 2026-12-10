// Compare our Aquifer.computeSubstance against the Java AquiferProbe cases dump.
import fs from 'node:fs';
import path from 'node:path';
import { createGenerator263 } from '../app/js/local/vanilla26/generator263.js';
import { normalizeNoiseSettings } from '../app/js/local/vanilla26/noise-settings.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { blockForState } from '../app/js/world/blocks263.js';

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
gen.generateChunk(0, 1);
const cases = JSON.parse(fs.readFileSync('/tmp/aqcases.json', 'utf8'));
const out = cases.map(([x, y, z]) => {
  const s = aq.computeSubstance(x, y, z, 0);
  if (s === null) return 0;
  const n = blockForState(s)?.name;
  return n === 'air' ? 1 : n === 'water' ? 2 : n === 'lava' ? 3 : 4;
});
console.log(JSON.stringify(out));
// Debug (0,-3,30)
const x = 0, y = -3, z = 30;
console.log('surface', aq.surfaceLevel(x, z), 'skipAbove', aq.skipSamplingAboveY);
console.log('min/max grid', aq.minGridX, aq.maxGridX, aq.minGridY, aq.maxGridY, aq.minGridZ, aq.maxGridZ);
const gx = aq.gridX(x - 5), gy = aq.gridY(y + 1), gz = aq.gridZ(z - 5);
for (let i = 0; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = 0; k <= 1; k++) {
  const idx = aq.getIndex(gx + i, gy + j, gz + k);
  const loc = aq.location(idx);
  const st = aq.getAquiferStatus(idx);
  console.log('cell', gx + i, gy + j, gz + k, 'loc', loc.x, loc.y, loc.z, 'level', st.fluidLevel, 'type', st.fluidType === aq.water ? 'water' : st.fluidType === aq.lava ? 'lava' : 'air', 'atY', st.at(y) === aq.water ? 'water' : st.at(y) === aq.air ? 'air' : '?');
}
