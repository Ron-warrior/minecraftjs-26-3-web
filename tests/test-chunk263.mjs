// Native 26.3 chunk store tests.
// Run: node tests/test-chunk263.mjs
import fs from 'node:fs';
import { Reader } from '../app/js/net/buffer.js';
import { decodeLevelChunkWithLight, parseLevelChunkSections } from '../app/js/net/proto-modern.js';
import {
  Chunk263, Section263, PalettedContainer263, MIN_Y, WORLD_HEIGHT, SECTION_COUNT,
  BLOCKS_PER_SECTION, BLOCK_STATE_COUNT, BIOME_COUNT,
} from '../app/js/world/chunk263.js';

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
function eq(a, b, name) {
  check(name, a === b, `${a} !== ${b}`);
}

const root = new URL('../', import.meta.url).pathname;
const fixture = JSON.parse(fs.readFileSync(root + 'external/remote/MINECRAFT/tools/port-26.3/fixtures/chunk-26.3.json', 'utf8'));
// 26.3 nonEmptyBlockCount excludes every air state (air, cave_air, void_air).
const statesData = JSON.parse(fs.readFileSync(root + 'app/data/mc263-states.json', 'utf8'));
const air = new Set();
for (const b of statesData.blocks) {
  if (b[0] === 'air' || b[0] === 'cave_air' || b[0] === 'void_air') {
    for (let id = b[3]; id < b[3] + b[4]; id++) air.add(id);
  }
}

function decodeFrame(frame) {
  const bytes = Uint8Array.from(Buffer.from(frame.hex, 'hex'));
  const r = new Reader(bytes);
  const id = r.varint();
  if (id !== frame.id) throw new Error(`packet id ${id} != ${frame.id}`);
  const pkt = decodeLevelChunkWithLight(r);
  const parsed = parseLevelChunkSections(pkt, SECTION_COUNT);
  return { pkt, parsed };
}

function sameChunk(a, b, label) {
  eq(a.x, b.x, label + ' x');
  eq(a.z, b.z, label + ' z');
  eq(a.sections.length, b.sections.length, label + ' section count');
  for (let s = 0; s < SECTION_COUNT; s++) {
    const sa = a.sections[s], sb = b.sections[s];
    if (!sa || !sb) {
      check(`${label} s${s} section presence`, !sa === !sb, `a=${!!sa} b=${!!sb}`);
      continue;
    }
    eq(sa.nonEmpty, sb.nonEmpty, `${label} s${s} nonEmpty`);
    eq(sa.fluids, sb.fluids, `${label} s${s} fluids`);
    let blockMismatch = -1, biomeMismatch = -1;
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) {
      if (sa.blocks.get(i) !== sb.blocks.get(i)) { blockMismatch = i; break; }
    }
    for (let i = 0; i < 64; i++) {
      if (sa.biomes.get(i) !== sb.biomes.get(i)) { biomeMismatch = i; break; }
    }
    check(`${label} s${s} blocks`, blockMismatch < 0, `first mismatch @${blockMismatch}`);
    check(`${label} s${s} biomes`, biomeMismatch < 0, `first mismatch @${biomeMismatch}`);
    if (blockMismatch >= 0) break;
  }
}

// ---- 1. captured native chunks: decode -> native -> encode -> decode ----
check('fixture has frames', Array.isArray(fixture.frames) && fixture.frames.length >= 2);
for (let f = 0; f < fixture.frames.length; f++) {
  const frame = fixture.frames[f];
  const { pkt, parsed } = decodeFrame(frame);
  const native = Chunk263.fromParsed(parsed, {
    x: pkt.x, z: pkt.z, blockEntities: pkt.blockEntities, heightmaps: pkt.heightmaps, light: pkt.light,
  });
  eq(native.x, pkt.x, `f${f} native x`);
  eq(native.z, pkt.z, `f${f} native z`);
  eq(native.sections.length, SECTION_COUNT, `f${f} sections`);
  // Every decoded id is inside the 26.3 registries.
  let maxState = -1, maxBiome = -1;
  for (const s of native.sections) {
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) {
      const v = s.blocks.get(i);
      if (v > maxState) maxState = v;
      if (v < 0 || v >= BLOCK_STATE_COUNT) break;
    }
    for (let i = 0; i < 64; i++) {
      const v = s.biomes.get(i);
      if (v > maxBiome) maxBiome = v;
    }
  }
  check(`f${f} state range`, maxState < BLOCK_STATE_COUNT, `max ${maxState}`);
  check(`f${f} biome range`, maxBiome < BIOME_COUNT, `max ${maxBiome}`);

  const encoded = native.encodeColumn();
  const round = Chunk263.decodeColumn(encoded, { x: pkt.x, z: pkt.z });
  sameChunk(native, round, `f${f} roundtrip`);

  // Non-air counts from the wire must equal a recount under the real 26.3
  // air-state set (air, cave_air, void_air).
  for (let s = 0; s < SECTION_COUNT; s++) {
    let n = 0;
    for (let i = 0; i < BLOCKS_PER_SECTION; i++) if (!air.has(native.sections[s].blocks.get(i))) n++;
    eq(native.sections[s].nonEmpty, n, `f${f} s${s} nonEmpty recount`);
  }
}

// ---- 2. empty column ----
{
  const c = new Chunk263(7, -3);
  eq(c.getState(0, MIN_Y, 0), 0, 'empty below');
  eq(c.getState(0, MIN_Y + WORLD_HEIGHT - 1, 0), 0, 'empty top');
  eq(c.getState(0, MIN_Y + WORLD_HEIGHT, 0), 0, 'empty above');
  const round = Chunk263.decodeColumn(c.encodeColumn(), { x: 7, z: -3 });
  sameChunk(c, round, 'empty');
  eq(round.sections[0].blocks.getUniform(), 0, 'empty uniform air');
}

// ---- 3. mutation across the whole height ----
{
  const c = new Chunk263(0, 0);
  const stone = 1, dirt = 10, grass = 9;
  c.setState(0, -64, 0, stone);
  c.setState(0, -49, 0, dirt);   // section 0, local y 15
  c.setState(0, -48, 0, grass);  // section 1, local y 0
  c.setState(0, 319, 0, stone);  // top section, local y 15
  eq(c.getState(0, -64, 0), stone, 'set minY');
  eq(c.getState(0, -49, 0), dirt, 'set section boundary below');
  eq(c.getState(0, -48, 0), grass, 'set section boundary above');
  eq(c.getState(0, 319, 0), stone, 'set maxY');
  eq(c.setState(0, 319, 0, 0), stone, 'set returns old');
  eq(c.getState(0, 319, 0), 0, 'unset maxY');
  const round = Chunk263.decodeColumn(c.encodeColumn(), { x: 0, z: 0 });
  sameChunk(c, round, 'mutation');
}

// ---- 4. palette widths: 2, 20, 200 unique -> indirect; 300 -> direct ----
for (const unique of [2, 20, 200, 300]) {
  const c = new Chunk263(1, 1);
  for (let i = 0; i < BLOCKS_PER_SECTION; i++) c.setState(i & 15, i >> 8, (i >> 4) & 15, (i % unique) + 1);
  const round = Chunk263.decodeColumn(c.encodeColumn(), { x: 1, z: 1 });
  let bad = -1;
  for (let i = 0; i < BLOCKS_PER_SECTION; i++) {
    const y = i >> 8, z = (i >> 4) & 15, x = i & 15;
    if (c.getState(x, y, z) !== round.getState(x, y, z)) { bad = i; break; }
  }
  check(`palette-${unique}`, bad < 0, `first mismatch @${bad}`);
  // Ensure it actually used the intended representation. Native y=0 lives in
  // section 4 (section 0 is y -64..-49).
  const s = c.sections[4];
  check(`palette-${unique} uniform=false`, s && s.blocks.getUniform() === null);
}

// ---- 5. direct container survives a palette > 256 after mutation ----
{
  const s = new Section263();
  for (let i = 0; i < 300; i++) s.set(i & 15, i >> 8, (i >> 4) & 15, i + 1);
  const c = new Chunk263(0, 1);
  c.sections[0] = s;
  const round = Chunk263.decodeColumn(c.encodeColumn(), { x: 0, z: 1 });
  let bad = -1;
  for (let i = 0; i < 300; i++) {
    if (round.sections[0].get(i & 15, i >> 8, (i >> 4) & 15) !== i + 1) { bad = i; break; }
  }
  check('direct-after-mutation', bad < 0, `first mismatch @${bad}`);
}

// ---- 6. legacy bridge maps all 16 renderer sections ----
{
  const c = new Chunk263(2, 3);
  c.setState(1, 0, 2, 1);
  c.setState(1, 255, 2, 1);
  c.setBiome(1, 0, 2, 4);
  const legacy = c.toLegacyChunk((g) => (g === 0 ? 0 : (1 << 4) | 0));
  eq(legacy.getState(1, 0, 2), 1 << 4, 'legacy y0');
  eq(legacy.getState(1, 255, 2), 1 << 4, 'legacy y255');
  eq(legacy.getState(1, 256, 2), 0, 'legacy above');
  eq(legacy.biomes[2 * 16 + 1], 4, 'legacy biome');
}

// ---- 7. wire-format guards ----
{
  let threw = false;
  try { Chunk263.decodeColumn(new Uint8Array([0, 0, 0, 0, 0, 0]), {}); } catch { threw = true; }
  check('short column rejected', threw);
}

console.log(`chunk263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
