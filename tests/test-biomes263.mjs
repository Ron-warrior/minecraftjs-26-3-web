// Native 26.3 biome registry tests + oracle biome-id coverage.
// Run: node tests/test-biomes263.mjs
import fs from 'node:fs';
import { initBiomes263, getBiome263, getBiome263ByName, biomeCount263, biomeColor263, biomeEffects263, biomes263 } from '../app/js/world/biomes263.js';

const root = new URL('../', import.meta.url).pathname;
initBiomes263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8')));

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

check('biome count', biomeCount263() === 67, String(biomeCount263()));
check('ids contiguous', biomes263.every((b, i) => b.id === i));
check('names unique', new Set(biomes263.map((b) => b.name)).size === 67);
const dims = {};
for (const b of biomes263) {
  dims[b.dimension] = (dims[b.dimension] || 0) + 1;
  check('id lookup ' + b.id, getBiome263(b.id) === b);
  check('name lookup ' + b.id, getBiome263ByName(b.name) === b);
  check('colour range ' + b.id, Number.isInteger(b.color) && b.color >= 0 && b.color <= 0xffffff, String(b.color));
  check('temperature ' + b.id, typeof b.temperature === 'number');
  check('precipitation ' + b.id, typeof b.has_precipitation === 'boolean');
  check('effects ' + b.id, !!b.effects && Number.isInteger(b.effects.sky_color) && Number.isInteger(b.effects.fog_color) &&
    Number.isInteger(b.effects.water_color) && Number.isInteger(b.effects.water_fog_color));
}
check('overworld biomes', dims.overworld === 57, String(dims.overworld));
check('nether biomes', dims.nether === 5, String(dims.nether));
check('end biomes', dims.end === 5, String(dims.end));

// Known native anchors.
const plains = getBiome263ByName('plains');
check('plains id', plains.id === 41);
check('plains colour', plains.color === 9286496, String(plains.color));
check('plains temp', Math.abs(plains.temperature - 0.8) < 1e-6);
check('plains effects', plains.effects.water_color === 4159204 && plains.effects.sky_color === 7907327);
check('the void', getBiome263ByName('the_void').id === 59 && getBiome263ByName('the_void').color === 0);
check('nether wastes', getBiome263ByName('nether_wastes').id === 35);
check('the end', getBiome263ByName('the_end').id === 58);
check('lush caves', getBiome263ByName('lush_caves').id === 31);
check('colour helper', biomeColor263(41) === 9286496);
check('effects helper', biomeEffects263(41).fog_color === 12638463);
check('missing biome', getBiome263(67) === null && getBiome263ByName('not_a_biome_263') === null);

// Oracle chunks: native biome ids must all be inside the registry.
for (const name of ['seed42', 'seed0']) {
  const file = root + 'tests/fixtures/263-oracle-' + name + '.bin';
  if (!fs.existsSync(file)) { check('capture exists ' + name, false); continue; }
  const bin = fs.readFileSync(file);
  check('capture magic ' + name, bin.toString('ascii', 0, 8) === 'MC263OR1');
  let o = 12;
  const chunks = bin.readUInt32LE(8);
  const seen = new Set();
  let count = 0;
  for (let i = 0; i < chunks; i++) {
    o += 4 + 4; // x, z
    for (let s = 0; s < 24; s++) {
      o += 2 + 2; // nonEmpty, fluids
      o += 4096 * 2; // states
      for (let k = 0; k < 64; k++, o++) { seen.add(bin.readUInt8(o)); count++; }
    }
  }
  check('capture consumed ' + name, o === bin.length, `${o}/${bin.length}`);
  check('oracle biomes present ' + name, seen.size > 0);
  const bad = [...seen].filter((id) => !getBiome263(id));
  check('oracle biome ids valid ' + name, bad.length === 0, bad.join(','));
  const names = [...seen].sort((a, b) => a - b).map((id) => getBiome263(id).name);
  console.log(`${name}: ${chunks} chunks, ${count} biome cells, ${seen.size} biomes: ${names.join(', ')}`);
}

console.log(`biomes263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
