// NBT, level.dat, Anvil region files and the world zip: write, read, compare.
// Run: node tests/test-nbt-save.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';

import {
  Byte, Short, Int, Long, Float, Double, ByteArray, IntArray, LongArray, ListTag, TAG,
  writeNbt, readNbt, plain,
} from '../app/js/world/nbt.js';
import { buildLevelDat, writeLevelDat, readLevelDat, DATA_VERSION } from '../app/js/world/leveldat.js';
import { writeRegions, readRegion, packLongs, unpackLongs } from '../app/js/world/anvil.js';
import { buildWorldArchive, readWorldArchive, crc32 } from '../app/js/world/worldzip.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + a + ', want ' + b + ')');

const blocks18 = JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
const nameForId = (id) => (blocks18[id] && blocks18[id].name) || 'stone';
const hex = (u8) => Buffer.from(u8).toString('hex');

// ---- 1. known bytes -------------------------------------------------------
{
  const bytes = writeNbt('', { a: new Byte(1), b: 'hi' });
  const want = '0a0000' + '0100016101' + '0800016200026869' + '00';
  ok(hex(bytes) === want, 'known bytes for {"a": Byte(1), "b": "hi"} (' + hex(bytes) + ')');
  const back = readNbt(bytes);
  eq(plain(back.value).a, 1, 'byte reads back');
  eq(plain(back.value).b, 'hi', 'string reads back');
}

// ---- 2. every tag type, nested -------------------------------------------
{
  const tree = {
    byte: new Byte(-7),
    short: new Short(-30000),
    int: new Int(-2000000000),
    long: new Long(-9223372036854775807n),
    float: new Float(1.5),
    double: new Double(-0.1),
    bytes: new ByteArray(new Uint8Array([0, 1, 255])),
    ints: new IntArray(new Int32Array([-1, 0, 2147483647])),
    longs: new LongArray(new BigInt64Array([-5n, 0n, 9007199254740993n])),
    text: 'héllo ☃',
    list: [new Int(1), new Int(2), new Int(3)],
    emptyTyped: new ListTag(TAG.STRING, []),
    nested: { deep: { deeper: [new Byte(9)] } },
  };
  const round = plain(readNbt(writeNbt('root', tree)).value);
  eq(round.byte, -7, 'byte');
  eq(round.short, -30000, 'short');
  eq(round.int, -2000000000, 'int');
  eq(round.long, -9223372036854775807n, 'long keeps 64 bits');
  eq(round.float, 1.5, 'float');
  eq(round.double, -0.1, 'double');
  eq(Array.from(round.bytes).join(','), '0,1,255', 'byte array');
  eq(Array.from(round.ints).join(','), '-1,0,2147483647', 'int array');
  eq(Array.from(round.longs).join(','), '-5,0,9007199254740993', 'long array keeps precision');
  eq(round.text, 'héllo ☃', 'utf-8 string');
  eq(round.list.join(','), '1,2,3', 'list of ints');
  eq(round.emptyTyped.length, 0, 'empty typed list');
  eq(plain(readNbt(writeNbt('root', tree)).value).nested.deep.deeper[0], 9, 'nested compound reads at depth');
}

// ---- 3. gzip --------------------------------------------------------------
{
  const gz = writeNbt('', { x: new Int(42) }, { gzip: true });
  ok(gz[0] === 0x1f && gz[1] === 0x8b, 'gzip magic is 1f 8b');
  eq(plain(readNbt(gz).value).x, 42, 'gzip round trip');
  const raw = writeNbt('', { x: new Int(42) });
  ok(!(raw[0] === 0x1f), 'uncompressed write has no gzip magic');
}

// ---- 4. level.dat ---------------------------------------------------------
const save = {
  name: 'Test World', seed: '12345', spawn: { x: 8, y: 65, z: -3 },
  gameMode: 'creative', difficulty: 2, hardcore: false, allowCheats: true,
  time: 4321, age: 987654, generator: '263', generateStructures: true,
  player: { pos: { x: 1.5, y: 66, z: 2.5, yaw: 90, pitch: 10 }, health: 20, food: 18, xpLevel: 3, xpTotal: 44 },
  edits: { '0:0,0': [[1, 2, 3, 16]] }, saveN: 7,
};
{
  const bytes = writeLevelDat(save);
  const back = readLevelDat(bytes);
  eq(back.name, 'Test World', 'level.dat LevelName');
  eq(back.seed, '12345', 'level.dat RandomSeed as text');
  eq(back.spawn.x, 8, 'level.dat SpawnX');
  eq(back.spawn.z, -3, 'level.dat SpawnZ');
  eq(back.gameMode, 'creative', 'level.dat GameType -> creative');
  eq(back.time, 4321, 'level.dat DayTime');
  eq(back.age, 987654, 'level.dat Time');
  eq(back.dataVersion, DATA_VERSION, 'level.dat DataVersion');
  eq(back.version.name, '26.3', 'level.dat Version.Name');
  eq(back.player.pos.yaw, 90, 'player rotation survives');
  eq(back.extra.saveN, 7, 'our own Freebuff tag keeps the whole save');
  ok(JSON.stringify(back.extra.edits) === JSON.stringify(save.edits), 'edits survive in the Freebuff tag');
  const tag = buildLevelDat(save).Data;
  ok(tag.LastPlayed instanceof Long, 'LastPlayed is a Long');
  ok(tag.generatorName !== undefined, 'generatorName is written');
  ok(tag.WorldGenSettings && tag.WorldGenSettings.seed instanceof Long, 'WorldGenSettings.seed is a Long');
}

// ---- 5. Anvil region ------------------------------------------------------
function makeChunk(cx, cz) {
  const sections = new Array(16).fill(null);
  for (let sy = 0; sy < 16; sy++) {
    const sec = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      const y = (sy << 4) | (i >> 8);
      const id = y < 60 ? 1 : 0; // stone below y=60, air above
      sec[i] = id << 4;
    }
    sections[sy] = sec;
  }
  // ore cells, including a 26.3-only id with no 1.8 shape
  sections[2][5 * 256 + 3] = (340 << 4) | 0; // copper ore
  sections[2][6 * 256 + 4] = (341 << 4) | 0; // deepslate copper ore
  sections[1][1 * 256 + 1] = (15 << 4) | 0;  // iron ore
  sections[0][0] = (7 << 4) | 0;             // bedrock
  const biomes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) biomes[i] = i % 5 === 0 ? 12 : 1;
  return { cx, cz, sections, biomes };
}
const chunkHash = (c) => {
  const h = crypto.createHash('sha256');
  for (const sec of c.sections) h.update(sec ? Buffer.from(sec.buffer) : Buffer.alloc(8192));
  h.update(Buffer.from(c.biomes));
  return h.digest('hex');
};

{
  const a = makeChunk(0, 0), b = makeChunk(1, 0);
  const regions = writeRegions([a, b], { nameForId, now: 1700000000000 });
  eq(regions.size, 1, 'two chunks in one region file');
  const bytes = regions.get('r.0.0.mca');
  ok(bytes.length % 4096 === 0, 'region file is a whole number of 4 KiB sectors');
  const dv = new DataView(bytes.buffer);
  const loc0 = dv.getUint32(0);
  eq(loc0 >>> 8, 2, 'first chunk starts at sector 2');
  ok((loc0 & 0xff) >= 1, 'first chunk declares at least one sector');
  ok(dv.getUint32(4096) > 0, 'timestamp table is filled');
  const loc1 = dv.getUint32(4);
  ok((loc1 >>> 8) > (loc0 >>> 8), 'second chunk follows the first');
  const back = readRegion(bytes);
  eq(back.length, 2, 'two chunks read back');
  const byKey = new Map(back.map((c) => [c.cx + ',' + c.cz, c]));
  ok(chunkHash(byKey.get('0,0')) === chunkHash(a), 'chunk (0,0) is byte-identical after the region round trip');
  ok(chunkHash(byKey.get('1,0')) === chunkHash(b), 'chunk (1,0) is byte-identical after the region round trip');
  eq(byKey.get('0,0').sections[2][5 * 256 + 3] >> 4, 340, 'copper ore keeps its own id through the palette');
  eq(byKey.get('0,0').sections[2][6 * 256 + 4] >> 4, 341, 'deepslate copper keeps its own id');
  eq(byKey.get('0,0').biomes[0], 12, 'column biomes come back');
}

// bit packing
{
  for (const bits of [4, 5, 6, 8, 11, 12]) {
    const vals = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) vals[i] = (i * 7 + 3) % (1 << bits);
    const longs = packLongs(vals, bits, 4096);
    const back = unpackLongs(longs, bits, 4096);
    let same = true;
    for (let i = 0; i < 4096; i++) if (back[i] !== vals[i]) { same = false; break; }
    ok(same, 'packed/unpacked 4096 values at ' + bits + ' bits');
  }
}

// ---- 6. world zip ---------------------------------------------------------
{
  const chunks = [makeChunk(0, 0), makeChunk(1, 0), makeChunk(-1, 2)];
  const { bytes, manifest } = buildWorldArchive(save, chunks, { nameForId, now: 1700000000000 });
  ok(bytes.length > 1000, 'world archive has bytes (' + bytes.length + ')');
  eq(crc32(new Uint8Array([1, 2, 3])), 1438416925, 'crc32 matches the reference value');
  eq(manifest.chunks, 3, 'manifest counts the chunks');
  const read = readWorldArchive(bytes);
  eq(read.save.name, save.name, 'name survives export/import');
  eq(read.save.seed, save.seed, 'seed survives export/import');
  eq(read.save.spawn.y, save.spawn.y, 'spawn survives export/import');
  eq(read.save.player.pos.x, save.player.pos.x, 'player position survives export/import');
  eq(read.save.player.food, save.player.food, 'player food survives export/import');
  eq(read.save.saveN, save.saveN, 'save number survives');
  eq(read.chunks.length, 3, 'all chunks come back from the zip');
  const byKey = new Map(read.chunks.map((c) => [c.cx + ',' + c.cz, c]));
  ok(chunkHash(byKey.get('0,0')) === chunkHash(chunks[0]), 'chunk (0,0) hash is the same before and after export/import');
  ok(chunkHash(byKey.get('-1,2')) === chunkHash(chunks[2]), 'chunk (-1,2) hash is the same before and after export/import');
  ok(read.regions.size === 2, 'three chunks spread over two region files');
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('nbt/save: all checks passed');
