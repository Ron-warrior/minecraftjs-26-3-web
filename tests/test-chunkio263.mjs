// 24-section chunk serializer + full-range light test.
// Run: node tests/test-chunkio263.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { initBlocks } from '../app/js/world/blocks.js';
import { computeLightsFlat, serializeChunk, serializeChunkWithLights } from '../app/js/local/chunkio.js';
import { Chunk, SECTION_COUNT, MIN_Y } from '../app/js/world/chunk.js';

// chunkio builds its opacity/emission tables lazily from the shared block
// registry, which the page initializes after loading assets.
initBlocks(JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8')), null);

const SECTIONS = 24;
const sections = new Array(SECTIONS).fill(null);
const secAt = (y) => {
  const si = (y - MIN_Y) >> 4;
  return sections[si] || (sections[si] = new Uint16Array(4096));
};
const idx = (x, y, z) => (((y - MIN_Y) & 15) << 8) | ((z & 15) << 4) | (x & 15);

// Bedrock at the new floor, stone at y=0 and y=319, torch high up at y=300.
const stone = 1 << 4;
const bedrock = 7 << 4;
const torch = 50 << 4;
secAt(-64)[idx(3, -64, 4)] = bedrock;
secAt(0)[idx(3, 0, 4)] = stone;
secAt(319)[idx(3, 319, 4)] = stone;
secAt(300)[idx(5, 300, 6)] = torch;

const biomes = new Uint8Array(256).fill(1);
const gen = { sections, biomes };

const flat = computeLightsFlat(sections);
assert.equal(flat.skyFlat.length >= SECTIONS * 2048, true, 'sky flat covers 24 sections');
assert.equal(flat.blkFlat.length >= SECTIONS * 2048, true, 'block flat covers 24 sections');
const sres = serializeChunk(gen);
assert.equal((sres.bitMap & 1), 1, 'bitmap has section 0 (y -64)');
assert.equal((sres.bitMap & (1 << 4)), 1 << 4, 'bitmap has section 4 (y 0)');
assert.equal((sres.bitMap & (1 << 23)), 1 << 23, 'bitmap has section 23 (y 319)');
const present = [];
for (let s = 0; s < SECTIONS; s++) if (sections[s]) present.push(s);
assert.equal(sres.data.length, present.length * (8192 + 2048 + 2048) + 256, 'serialized byte length');

const ch = new Chunk(0, 0, true);
ch.load(sres.data, 0, sres.bitMap, true, true);
assert.equal(ch.sections.length, SECTION_COUNT, 'client chunk has 24 sections');
assert.equal(ch.getState(3, -64, 4), bedrock, 'bedrock at y=-64 round-trips');
assert.equal(ch.getState(3, 0, 4), stone, 'stone at y=0 round-trips');
assert.equal(ch.getState(3, 319, 4), stone, 'stone at y=319 round-trips');
assert.equal(ch.getState(5, 300, 6), torch, 'torch at y=300 round-trips');

// Sky light is 15 in the open sky above the terrain (top section).
let topSky = 0;
for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
  if (x === 3 && z === 4) continue; // stone column below; above y=319 not stored
  topSky = Math.max(topSky, ch.getSkyLight(x, 319, z));
}
assert.equal(topSky, 15, 'sky light 15 at top y=319');
// Block light around the high torch is non-zero.
let around = 0;
for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) for (let dy = -2; dy <= 2; dy++) {
  around = Math.max(around, ch.getBlockLight(5 + dx, 300 + dy, 6 + dz));
}
assert.ok(around > 0, 'high torch emits block light');
// Direct path via computeLights+serializeChunkWithLights matches serializeChunk.
const { computeLights } = await import('../app/js/local/chunkio.js');
const split = serializeChunkWithLights(gen, computeLights(sections));
assert.equal(split.bitMap, sres.bitMap, 'both serializers agree on bitmap');
assert.deepEqual(Array.from(split.data), Array.from(sres.data), 'both serializers agree on bytes');

console.log(JSON.stringify({ bitMap: sres.bitMap, bytes: sres.data.length, topSky, around }));
console.log('chunkio263: all checks passed');
