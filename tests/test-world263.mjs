// World263 tests over both real Java 26.3 spawn captures.
// Run: node tests/test-world263.mjs
import fs from 'node:fs';
import { Chunk263, PalettedContainer263 } from '../app/js/world/chunk263.js';
import { World263 } from '../app/js/world/world263.js';

const root = new URL('../', import.meta.url).pathname;

function loadCapture(name) {
  const bin = fs.readFileSync(root + 'tests/fixtures/263-oracle-' + name + '.bin');
  if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('bad capture magic ' + name);
  const count = bin.readUInt32LE(8);
  let o = 12;
  const chunks = [];
  for (let i = 0; i < count; i++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const sections = [];
    for (let s = 0; s < 24; s++) {
      const nonEmpty = bin.readInt16LE(o); o += 2;
      const fluids = bin.readInt16LE(o); o += 2;
      const blocks = new Uint16Array(4096);
      for (let k = 0; k < 4096; k++, o += 2) blocks[k] = bin.readUInt16LE(o);
      const biomes = new Uint8Array(64);
      for (let k = 0; k < 64; k++, o++) biomes[k] = bin.readUInt8(o);
      sections.push({
        nonEmpty, fluids,
        blocks: PalettedContainer263.fromParsed({ kind: 'indirect', indices: blocks }, 4096, 8, 35723),
        biomes: PalettedContainer263.fromParsed({ kind: 'indirect', indices: biomes }, 64, 3, 67, 1),
      });
    }
    chunks.push(Chunk263.fromParsed({ sections }, { x, z }));
  }
  if (o !== bin.length) throw new Error('capture trailing bytes ' + name);
  return { chunks, count };
}

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

for (const seed of ['seed42', 'seed0']) {
  const { chunks, count } = loadCapture(seed);
  const world = new World263();
  for (const c of chunks) world.setChunk(c);
  check('chunk count ' + seed, world.chunkCount === count, String(world.chunkCount));

  let sampled = 0;
  for (const c of chunks) {
    check('chunk lookup ' + seed + ' ' + c.x + ',' + c.z, world.getChunk(c.x, c.z) === c);
    for (let lz = 0; lz < 16; lz += 5) {
      for (let lx = 0; lx < 16; lx += 5) {
        const wx = c.x * 16 + lx, wz = c.z * 16 + lz;
        for (let y = -64; y < 320; y += 17) {
          const want = c.getState(lx, y, lz);
          const got = world.getState(wx, y, wz);
          if (want !== got) { check('state ' + seed + ' ' + wx + ',' + y + ',' + wz, false, want + ' != ' + got); lx = 16; break; }
          sampled++;
        }
        for (const y of [-64, -32, 0, 64, 128, 192, 256, 319]) {
          const want = c.getBiome(lx, y, lz);
          const got = world.getBiome(wx, y, wz);
          if (want !== got) { check('biome ' + seed + ' ' + wx + ',' + y + ',' + wz, false, want + ' != ' + got); lx = 16; break; }
        }
      }
    }
  }
  check('sampled ' + seed, sampled > 10000, String(sampled));
  console.log(`${seed}: ${count} chunks, ${sampled} state samples`);

  // Unloaded reads.
  check('unloaded air ' + seed, world.getState(100000, 0, 100000) === 0);
  check('unloaded biome ' + seed, world.getBiome(100000, 0, 100000) === 1);
  check('outside y ' + seed, world.getState(0, 400, 0) === 0 && world.getState(0, -65, 0) === 0);

  // Mutation on a loaded column, then restore.
  const c0 = chunks[0];
  const wx = c0.x * 16 + 3, wz = c0.z * 16 + 7;
  const old = world.getState(wx, 100, wz);
  const newState = old === 1 ? 2 : 1;
  check('set returns old ' + seed, world.setState(wx, 100, wz, newState) === old);
  check('set visible ' + seed, world.getState(wx, 100, wz) === newState);
  check('set column ' + seed, c0.getState(3, 100, 7) === newState);
  world.setState(wx, 100, wz, old);
  check('restored ' + seed, world.getState(wx, 100, wz) === old);
  check('outside y set ' + seed, world.setState(wx, 400, wz, 1) === 0);

  // Chunk-boundary isolation: editing local x=15 must not touch the next
  // column's local x=0.
  const c1 = world.getChunk(c0.x + 1, c0.z);
  const before = c1 ? c1.getState(0, 100, 7) : null;
  world.setState(c0.x * 16 + 15, 100, c0.z * 16 + 7, 1);
  if (c1) check('boundary isolated ' + seed, c1.getState(0, 100, 7) === before);
  world.setState(c0.x * 16 + 15, 100, c0.z * 16 + 7, 0);

  // Auto-create / remove a fresh column.
  const nx = c0.x + 100, nz = c0.z + 100;
  const n = world.chunkCount;
  world.setState(nx * 16, 100, nz * 16, 1);
  check('auto create ' + seed, world.chunkCount === n + 1 && world.getChunk(nx, nz) !== null);
  check('auto created state ' + seed, world.getState(nx * 16, 100, nz * 16) === 1);
  check('remove chunk ' + seed, world.removeChunk(nx, nz) === true && world.chunkCount === n);
  check('removed unloaded ' + seed, world.getState(nx * 16, 100, nz * 16) === 0);
}

console.log(`world263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
