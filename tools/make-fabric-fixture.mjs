// Builds examples/fabric-fixture.jar: a small Fabric mod jar used as a fixture
// for the converter and its tests. It has one block, one item, a shaped and a
// shapeless recipe, one tagged recipe (to be reported), one loot table, a lang
// file, an advancement and a mixin. Nothing here is a real mod.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { zipStored } from '../app/js/modules/zip.js';
import { pixelsToPng } from '../app/js/modules/generator.js';

const here = dirname(fileURLToPath(import.meta.url));
export const FIXTURE_PATH = join(here, '..', 'examples', 'fabric-fixture.jar');

function png(rgb) {
  const px = new Uint32Array(16 * 16);
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const edge = x === 0 || y === 0 || x === 15 || y === 15;
      const shade = edge ? 0.6 : 0.85 + ((x * 7 + y * 13) % 5) * 0.03;
      const r = Math.min(255, Math.round(rgb[0] * shade));
      const g = Math.min(255, Math.round(rgb[1] * shade));
      const b = Math.min(255, Math.round(rgb[2] * shade));
      // pixelsToPng reads 0xAABBGGRR (r in the low byte)
      px[y * 16 + x] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    }
  }
  return pixelsToPng(px);
}

export function fixtureFiles() {
  const files = new Map();
  const add = (path, text) => files.set(path, text);
  add('fabric.mod.json', JSON.stringify({
    schemaVersion: 1,
    id: 'fixture-mod',
    name: 'Fixture Mod',
    version: '1.2.3',
    description: 'A small fixture jar for the mcjs Fabric converter tests.',
    environment: '*',
    entrypoints: { main: ['example.fixture.FixtureMod'] },
    mixins: ['fixturemod.mixins.json'],
    depends: { fabricloader: '>=0.15', minecraft: '~1.20.4', java: '>=17' },
  }, null, 2));

  add('fixturemod.mixins.json', JSON.stringify({ required: true, package: 'example.fixture.mixin', mixins: ['RubyMixin'] }, null, 2));
  add('example/fixture/FixtureMod.class', new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));
  add('example/fixture/mixin/RubyMixin.class', new Uint8Array([0xca, 0xfe, 0xba, 0xbe]));

  add('assets/fixturemod/blockstates/ruby_block.json', JSON.stringify({
    variants: { '': { model: 'fixturemod:block/ruby_block' } },
  }, null, 2));
  add('assets/fixturemod/models/block/ruby_block.json', JSON.stringify({
    parent: 'minecraft:block/cube_all', textures: { all: 'fixturemod:block/ruby_block' },
  }, null, 2));
  add('assets/fixturemod/models/item/ruby_block.json', JSON.stringify({
    parent: 'fixturemod:block/ruby_block',
  }, null, 2));
  add('assets/fixturemod/models/item/ruby.json', JSON.stringify({
    parent: 'minecraft:item/generated', textures: { layer0: 'fixturemod:item/ruby' },
  }, null, 2));
  files.set('assets/fixturemod/textures/block/ruby_block.png', png([185, 40, 60]));
  files.set('assets/fixturemod/textures/item/ruby.png', png([220, 60, 80]));
  add('assets/fixturemod/lang/en_us.json', JSON.stringify({
    'block.fixturemod.ruby_block': 'Ruby Block',
    'item.fixturemod.ruby': 'Ruby',
  }, null, 2));

  add('data/fixturemod/recipes/ruby_block.json', JSON.stringify({
    type: 'minecraft:crafting_shaped',
    pattern: ['RRR', 'RRR', 'RRR'],
    key: { R: { item: 'fixturemod:ruby' } },
    result: { item: 'fixturemod:ruby_block' },
  }, null, 2));
  add('data/fixturemod/recipes/ruby_from_block.json', JSON.stringify({
    type: 'minecraft:crafting_shapeless',
    ingredients: [{ item: 'fixturemod:ruby_block' }],
    result: { item: 'fixturemod:ruby', count: 9 },
  }, null, 2));
  add('data/fixturemod/recipes/ruby_with_logs.json', JSON.stringify({
    type: 'minecraft:crafting_shaped',
    pattern: ['R', 'S'],
    key: { R: { item: 'fixturemod:ruby' }, S: { tag: 'minecraft:logs' } },
    result: { item: 'fixturemod:ruby' },
  }, null, 2));
  add('data/fixturemod/recipes/ruby_smelting.json', JSON.stringify({
    type: 'minecraft:smelting',
    ingredient: { item: 'fixturemod:ruby' },
    result: 'fixturemod:ruby',
    cookingtime: 140,
    experience: 0.4,
  }, null, 2));
  add('data/fixturemod/loot_tables/blocks/ruby_block.json', JSON.stringify({
    type: 'minecraft:block',
    pools: [{ rolls: 1, entries: [{ type: 'minecraft:item', name: 'fixturemod:ruby_block' }] }],
  }, null, 2));
  add('data/fixturemod/tags/blocks/ruby.json', JSON.stringify({ values: ['fixturemod:ruby_block'] }));
  add('data/fixturemod/advancements/ruby.json', JSON.stringify({ criteria: {} }));
  return files;
}

export function buildFixtureJar() {
  return zipStored(fixtureFiles());
}

if (process.argv[1] && process.argv[1].endsWith('make-fabric-fixture.mjs')) {
  const bytes = buildFixtureJar();
  writeFileSync(FIXTURE_PATH, bytes);
  console.log('wrote', FIXTURE_PATH, bytes.length, 'bytes');
}
