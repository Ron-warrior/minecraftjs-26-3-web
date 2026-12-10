import fs from 'node:fs';
import { initBlocks263, defaultState263, blockForState } from '../app/js/world/blocks263.js';
import { makeStandaloneTree263 } from '../app/js/local/vanilla26/features263.js';
import { WorldgenRandom263 } from '../app/js/local/vanilla26/random.js';
initBlocks263(JSON.parse(fs.readFileSync('app/data/mc263-blocks.json', 'utf8')));
const config = JSON.parse(fs.readFileSync('tests/fixtures/263-data/data/minecraft/worldgen/feature/fancy_oak.json', 'utf8'));
const [seed, ox, oy, oz] = process.argv.slice(2).map(Number);
const providers = new Map();
{
  const dir = 'tests/fixtures/263-data/data/minecraft/worldgen/block_state_provider';
  for (const f of fs.readdirSync(dir)) {
    providers.set('minecraft:' + f.replace(/\.json$/, ''), JSON.parse(fs.readFileSync(dir + '/' + f, 'utf8')));
  }
}
const world = (() => {
  const map = new Map();
  const K = (x, y, z) => x + ',' + y + ',' + z;
  const STONE = defaultState263('stone'), GRASS = defaultState263('grass_block'), AIR = defaultState263('air');
  return {
    map, minY: -64, height: 384,
    tags: new Map(),
    providers,
    stateAt(x, y, z) { const v = map.get(K(x, y, z)); return v ?? (y < 64 ? STONE : y === 64 ? GRASS : AIR); },
    setState(x, y, z, st) { map.set(K(x, y, z), st); },
    heightAt() { return 65; },
  };
})();
const rng = new WorldgenRandom263(seed);
rng.trackDraws = true;
const { feature } = makeStandaloneTree263(config);
const ok = feature.place({ world }, rng, { x: ox, y: oy, z: oz });
const out = [...world.map].map(([k, st]) => { const [x, y, z] = k.split(',').map(Number); return { x, y, z, st }; })
  .sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z);
console.log('ok=' + ok + ' draws=' + (rng.draws || 0) + ' n=' + out.length);
for (const o of out) console.log(`${o.x},${o.y},${o.z}=${o.st}`);
