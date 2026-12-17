// Map biome colour helper + server tint-init latch checks.
// Run: node tests/test-map-colours263.mjs
import fs from 'node:fs';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initTint263, grassColor263, waterColor263 } from '../app/js/render/tint263.js';
import { biomeTintRgb263, mapPixelRgb263, mapTintKind263, MAP_BASE_COLORS } from '../app/js/world/map-colours263.js';

const root = new URL('../', import.meta.url).pathname;
const biomes = JSON.parse(fs.readFileSync(root + 'app/data/mc263-biomes.json', 'utf8'));
initBiomes263(biomes);
initTint263(null, null);

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const id = (n) => biomes.biomes.find((b) => b.name === n).id;
const rgb = (c) => [(c >> 16) & 255, (c >> 8) & 255, c & 255];

check('grass id', mapTintKind263(2) === 'grass');
check('tall grass id', mapTintKind263(31) === 'grass');
check('double plant tall grass', mapTintKind263(175, 2) === 'grass' && mapTintKind263(175, 0) === null);
check('leaves foliage', mapTintKind263(18, 0) === 'foliage');
check('spruce leaves', mapTintKind263(18, 1) === 'spruce');
check('birch leaves', mapTintKind263(18, 2) === 'birch');
check('water', mapTintKind263(8) === 'water');
check('lily pad', mapTintKind263(111) === 'lily');
check('stone untinted', mapTintKind263(1) === null);

check('badlands grass rgb', JSON.stringify(biomeTintRgb263(2, 0, id('badlands'))) === JSON.stringify([144, 129, 77]));
check('swamp water rgb', JSON.stringify(biomeTintRgb263(8, 0, id('swamp'))) === JSON.stringify([97, 123, 100]));
check('desert water rgb', JSON.stringify(biomeTintRgb263(8, 0, id('desert'))) === JSON.stringify(rgb(waterColor263(id('desert')))));
check('cherry grove grass rgb', JSON.stringify(biomeTintRgb263(2, 0, id('cherry_grove'))) === JSON.stringify(rgb(grassColor263(id('cherry_grove')))));
check('lily rgb', JSON.stringify(biomeTintRgb263(111, 0, 0)) === JSON.stringify([32, 128, 48]));
check('legacy no biome null', biomeTintRgb263(2, 0, -1) === null);
check('legacy water flat', JSON.stringify(mapPixelRgb263(12, 8, 0, -1)) === JSON.stringify([64, 64, 255]));
check('legacy stone flat', JSON.stringify(mapPixelRgb263(11, 1, 0, -1)) === JSON.stringify(MAP_BASE_COLORS[11]));

// The map tint init must wait for the grass/foliage colormaps before latching.
const server = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
const fn = server.slice(server.indexOf('mapEnsureTint263()'), server.indexOf('mapBiome263('));
check('latch requires colormaps', /if \(grass && foliage\)[\s\S]*?_mapTint263Init = true/.test(fn));
check('registry init guarded', /biomeCount263\(\) === 67/.test(fn) && /initBiomes263\(this\.biomes263\)/.test(fn));

console.log(failures.length ? failures.join('\n') : '');
console.log('map colours 263: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
