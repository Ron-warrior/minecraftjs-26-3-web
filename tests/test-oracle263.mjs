// Validate the native 26.3 chunk store against real Java-server chunks.
// Run: node tests/test-oracle263.mjs
import fs from 'node:fs';
import { Chunk263, Section263, MIN_Y, SECTION_COUNT, BLOCKS_PER_SECTION, BLOCK_STATE_COUNT, BIOME_COUNT } from '../app/js/world/chunk263.js';
import { PalettedContainer263 } from '../app/js/world/chunk263.js';

const root = new URL('../', import.meta.url).pathname;
const NAME = process.env.ORACLE_NAME || 'seed42';
const manifest = JSON.parse(fs.readFileSync(root + `tests/fixtures/263-oracle-${NAME}.json`, 'utf8'));
const bin = fs.readFileSync(root + `tests/fixtures/263-oracle-${NAME}.bin`);
if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('bad oracle magic');
const count = bin.readUInt32LE(8);
if (count !== manifest.totalChunks) throw new Error('chunk count mismatch');

const statesData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));
const air = new Set();
for (const b of statesData.blocks) {
  if (b[0] === 'air' || b[0] === 'cave_air' || b[0] === 'void_air') {
    for (let id = b[3]; id < b[3] + b[4]; id++) air.add(id);
  }
}

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

function hashChunk(c) {
  let h = 2166136261 >>> 0;
  const mix8 = (v) => { h ^= v & 255; h = Math.imul(h, 16777619) >>> 0; };
  const mix16 = (v) => { mix8(v & 255); mix8((v >>> 8) & 255); };
  const mix32 = (v) => { mix16(v & 65535); mix16((v >>> 16) & 65535); };
  mix32(c.x | 0); mix32(c.z | 0);
  for (let s = 0; s < SECTION_COUNT; s++) {
    const sec = c.sections[s];
    mix16(sec.nonEmpty | 0);
    mix16(sec.fluids | 0);
    const blocks = sec.blocks;
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) mix16(blocks.get(i));
    const biomes = sec.biomes;
    for (let i = 0; i < 64; i++) mix8(biomes.get(i));
  }
  return h >>> 0;
}

let o = 12;
let global = 2166136261 >>> 0;
const mixGlobal = (v) => { global ^= v & 255; global = Math.imul(global, 16777619) >>> 0; };
let solid = 0;

for (let ci = 0; ci < count; ci++) {
  const x = bin.readInt32LE(o); o += 4;
  const z = bin.readInt32LE(o); o += 4;
  const m = manifest.chunks[ci];
  check(`chunk ${ci} coord`, m.x === x && m.z === z, `${m.x},${m.z} != ${x},${z}`);
  const c = new Chunk263(x, z);
  for (let s = 0; s < SECTION_COUNT; s++) {
    const sec = new Section263();
    sec.nonEmpty = bin.readInt16LE(o); o += 2;
    sec.fluids = bin.readInt16LE(o); o += 2;
    const states = new Uint16Array(BLOCKS_PER_SECTION);
    for (let i = 0; i < BLOCKS_PER_SECTION; i++, o += 2) states[i] = bin.readUInt16LE(o);
    const biomes = new Uint16Array(64);
    for (let i = 0; i < 64; i++, o += 1) biomes[i] = bin.readUInt8(o);
    sec.blocks = PalettedContainer263.fromParsed({ kind: 'indirect', indices: states }, BLOCKS_PER_SECTION, 8, BLOCK_STATE_COUNT);
    sec.biomes = PalettedContainer263.fromParsed({ kind: 'indirect', indices: biomes }, 64, 3, BIOME_COUNT, 1);
    c.sections[s] = sec;
  }
  const hash = hashChunk(c);
  check(`chunk ${ci} hash`, hash === m.hash, `${hash} != ${m.hash}`);
  mixGlobal(x & 255); mixGlobal((x >> 8) & 255);
  mixGlobal(z & 255); mixGlobal((z >> 8) & 255);
  mixGlobal(hash & 255); mixGlobal((hash >>> 8) & 255); mixGlobal((hash >>> 16) & 255); mixGlobal((hash >>> 24) & 255);

  let n = 0, maxState = -1, maxBiome = -1;
  for (let s = 0; s < SECTION_COUNT; s++) {
    const sec = c.sections[s];
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) {
      const v = sec.blocks.get(i);
      if (v > maxState) maxState = v;
      if (!air.has(v)) n++;
    }
    for (let i = 0; i < 64; i++) if (sec.biomes.get(i) > maxBiome) maxBiome = sec.biomes.get(i);
  }
  check(`chunk ${ci} solid`, n === m.solidBlocks, `${n} != ${m.solidBlocks}`);
  check(`chunk ${ci} nonEmpty`, n === m.nonEmptySum, `${n} != ${m.nonEmptySum}`);
  check(`chunk ${ci} state range`, maxState < BLOCK_STATE_COUNT, String(maxState));
  check(`chunk ${ci} biome range`, maxBiome < BIOME_COUNT, String(maxBiome));
  solid += n;

  // Round-trip through the wire encoder and back.
  const round = Chunk263.decodeColumn(c.encodeColumn(), { x, z });
  const rh = hashChunk(round);
  check(`chunk ${ci} encode hash`, rh === hash, `${rh} != ${hash}`);
}
check('buffer consumed', o === bin.length, `${o} != ${bin.length}`);
check('global hash', (global >>> 0) === manifest.globalHash, `${global >>> 0} != ${manifest.globalHash}`);
check('solid total', solid === manifest.chunks.reduce((a, c) => a + c.solidBlocks, 0));

console.log(`oracle263 ${NAME}: ${passed} passed, ${failed} failed (${count} chunks, ${solid} solid blocks)`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
