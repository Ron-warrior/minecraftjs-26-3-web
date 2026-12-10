import fs from 'node:fs';
import { initBlocks263, defaultState263, blockForState, isAir263 } from '../app/js/world/blocks263.js';
import { makeFallenTreeFeature } from '../app/js/local/vanilla26/features263.js';
import { WorldgenRandom263 } from '../app/js/local/vanilla26/random.js';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const W = 48, H = 32;
const grid = new Map();
const stateAt = (x, y, z) => {
  const k = x + ',' + y + ',' + z;
  if (grid.has(k)) return grid.get(k);
  if (y < 20) return defaultState263('stone');
  if (y === 20) return defaultState263('grass_block');
  return defaultState263('air');
};
let sets = 0;
const world = {
  tags: { 'minecraft:replaceable_by_trees': new Set(['short_grass', 'fern', 'tall_grass']) },
  stateAt, setState(x, y, z, st) { grid.set(x + ',' + y + ',' + z, st); sets++; },
  heightAt: () => 21,
};
const config = JSON.parse(fs.readFileSync('tests/fixtures/263-data/data/minecraft/worldgen/feature/fallen_oak_tree.json', 'utf8'));
const rng = new WorldgenRandom263(123456789);
const f = makeFallenTreeFeature(config, () => 0);
const out = f.place({ world }, rng, { x: 8, y: 21, z: 8 });
const rows = [...grid].filter(([, st]) => (blockForState(st) || {}).name === 'oak_log').map(([k, st]) => k + ':' + JSON.stringify(blockForState(st).properties || {}));
console.log('returned', out, 'sets', sets, 'logs', rows.length);
console.log(rows.slice(0, 12).join('\n'));
