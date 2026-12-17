// Native 26.3 biome column transport: chunk -> world -> mesh slice.
// Run: node tests/test-biome-plumbing263.mjs
import fs from 'node:fs';
import { Chunk } from '../app/js/world/chunk.js';
import { World } from '../app/js/world/world.js';
import { buildSlice, SliceWorld } from '../app/js/world/slice.js';

const root = new URL('../', import.meta.url).pathname;
let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

// Chunk stores the 256 native biome columns separately from the legacy map.
{
  const c = new Chunk(0, 0, true);
  check('chunk starts without native biomes', c.biomes263 === null);
  const arr = new Uint8Array(256).fill(41); // plains
  arr[3] = 0; // badlands
  check('loadBiomes263 accepts 256 bytes', c.loadBiomes263(arr) === true);
  check('biomes263 copied', c.biomes263 !== arr && c.biomes263 instanceof Uint8Array && c.biomes263.length === 256);
  check('biomes263 value', c.biomes263[3] === 0 && c.biomes263[4] === 41);
  check('loadBiomes263 rejects short', c.loadBiomes263([1, 2, 3]) === false && c.biomes263[3] === 0);
  check('legacy biomes untouched', c.biomes.every((v) => v === 0));
}

// World.getBiome263 returns native ids, or null when absent (legacy fallback).
{
  const w = new World();
  const c = new Chunk(0, 0, true);
  c.biomes[(5 << 4) | 2] = 1;
  c.biomes263 = new Uint8Array(256).fill(41);
  c.biomes263[(5 << 4) | 2] = 56; // swamp at x=2,z=5
  w.chunks.set('0,0', c);
  check('getBiome263 native', w.getBiome263(2, 5) === 56);
  check('getBiome legacy unchanged', w.getBiome(2, 5) === 1);
  check('getBiome263 unloaded is null', w.getBiome263(1000, 1000) === null);
  c.biomes263 = null;
  check('getBiome263 legacy chunk is null', w.getBiome263(2, 5) === null);
}

// Mesh slice copies the 20x20 native biome neighbourhood when all chunks have it.
{
  const world = { getChunk(cx, cz) { return this.map && this.map.get(cx + ',' + cz) || null; }, map: new Map() };
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    const c = new Chunk(dx, dz, true);
    c.sections[0] = { blocks: new Uint16Array(4096), skyLight: new Uint8Array(2048).fill(0xff), blockLight: new Uint8Array(2048) };
    c.biomes263 = new Uint8Array(256).fill(dx === 0 && dz === 0 ? 41 : 29); // plains center, jungle ring
    c.biomes263[(3 << 4) | 4] = 15; // desert at local x=4,z=3
    world.map.set(dx + ',' + dz, c);
  }
  const sl = buildSlice(world, 0, 0, 0);
  check('slice carries biomes263', !!sl.biomes263 && sl.biomes263.length === 20 * 20);
  const sw = new SliceWorld(sl);
  check('SliceWorld.hasBiomes263', sw.hasBiomes263 === true);
  check('slice center biome263', sw.getBiome263(4, 3) === 15, String(sw.getBiome263(4, 3)));
  check('slice neighbour biome263', sw.getBiome263(-1, -1) === 29, String(sw.getBiome263(-1, -1)));
  check('slice clamps far coords', sw.getBiome263(4 + 100, 3) === 29);
  // One chunk without native biomes -> whole slice falls back to legacy.
  world.map.get('1,1').biomes263 = null;
  const sl2 = buildSlice(world, 0, 0, 0);
  check('partial native biomes falls back', !sl2.biomes263);
  const sw2 = new SliceWorld(sl2);
  check('SliceWorld without biomes263 returns -1', sw2.hasBiomes263 === false && sw2.getBiome263(4, 3) === -1);
}

// Wiring checks: generator output, worker message, server packet, client handler.
const src = (p) => fs.readFileSync(root + p, 'utf8');
const gen = src('app/js/local/gen263.js');
check('gen263 produces nativeBiomes', /nativeBiomes\[lz \* 16 \+ lx\] = raw\.biomes/.test(gen) && /out\.nativeBiomes = n\.nativeBiomes/.test(gen));
const worker = src('app/js/local/gen263-worker.js');
check('gen263 worker forwards biomes263', /biomes263: out\.nativeBiomes \|\| out\.biomes263 \|\| null/.test(worker));
const server = src('app/js/local/server.js');
check('server stores biomes263 on chunk', /biomes263: nativeBios/.test(server));
check('server sends biomes263 in map_chunk', /pkt\.biomes263 = c\.biomes263\.slice\(\)/.test(server));
check('server forwards worker biomes263', /biomes263: m\.biomes263 \|\| m\.nativeBiomes \|\| null/.test(server));
const game = src('app/js/game/game.js');
check('client passes biomes263 to world', /p\.nativeBitMap \|\| 0, p\.biomes263 \|\| null\)/.test(game));

console.log(`biome plumbing 263: ${passed} passed, ${failed} failed`);
if (failed) { for (const f of failures) console.log('FAIL ' + f); process.exit(1); }
