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
import { inflate } from '../app/js/lib/pako.esm.mjs';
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

// ---- 4b. full level.dat shape --------------------------------------------
{
  const rich = {
    ...save,
    player: {
      ...save.player,
      held: 2,
      inv: { main: [{ id: 1, count: 3 }, { id: 276, count: 1, damage: 5 }], armor: [], craft: [] },
      ender: [{ id: 264, count: 2 }],
      effects: { 1: { duration: 200, amplifier: 1 } },
      stats: { walkOneCm: 42 },
    },
  };
  const names = { 1: 'minecraft:stone', 264: 'minecraft:coal', 276: 'minecraft:diamond_sword' };
  const { Data } = buildLevelDat(rich, { itemName: (id) => names[id] || null });
  ok(Data.DataPacks && Data.DataPacks.Enabled.value.includes('vanilla'), 'DataPacks.Enabled lists vanilla');
  ok(Array.isArray(Data.DataPacks.Disabled.value) && Data.DataPacks.Disabled.value.length === 0, 'DataPacks.Disabled is an empty list');
  const dims = Data.WorldGenSettings.dimensions;
  ok(dims['minecraft:overworld'] && dims['minecraft:the_nether'] && dims['minecraft:the_end'], 'WorldGenSettings has the three dimensions');
  eq(dims['minecraft:overworld'].generator.type, 'minecraft:noise', 'overworld generator type');
  eq(dims['minecraft:overworld'].type, 'minecraft:overworld', 'overworld dimension type');
  ok(dims['minecraft:overworld'].generator.seed instanceof Long, 'dimension seed is a Long');
  ok(Data.enabled_features.value.length >= 3, 'enabled_features is filled');
  const inv = Data.Player.Inventory.value;
  eq(inv.length, 2, 'player inventory has two stacks');
  eq(inv[0].id, 'minecraft:stone', 'inventory item name');
  eq(inv[0].Count.value, 3, 'inventory item count');
  eq(inv[0].Slot.value, 0, 'inventory slot');
  eq(inv[1].id, 'minecraft:diamond_sword', 'second inventory item name');
  eq(inv[1].tag.Damage.value, 5, 'item damage is written');
  eq(Data.Player.EnderItems.value.length, 1, 'ender chest items are written');
  eq(Data.Player.EnderItems.value[0].id, 'minecraft:coal', 'ender item name');
  const fx = Data.Player.ActiveEffects.value;
  eq(fx.length, 1, 'active effects are written');
  eq(fx[0].Id.value, 1, 'effect id');
  eq(fx[0].Duration.value, 200, 'effect duration');
  eq(Data.Player.abilities.mayfly.value, 1, 'creative player may fly');
  eq(Data.Player.SelectedItemSlot.value, 2, 'selected hotbar slot');
  eq(Data.Player.Dimension, 'minecraft:overworld', 'player dimension');
  eq(Data.Player.SpawnX.value, save.spawn.x, 'player spawn X');
  ok(Data.world_border && Number(Data.world_border.Size.value) > 0, 'world_border has a size');
  ok(Data.Player.stats && Data.Player.stats.walkOneCm.value === 42, 'stats ride along in the player');
  // and reading it back keeps our extra data
  const back = readLevelDat(writeLevelDat(rich, { itemName: () => null }));
  eq(back.dataPacks.enabled[0], 'vanilla', 'data packs survive a read back');
  ok(back.worldBorder.size > 0, 'world border survives a read back');
}

// ---- 4c. a big save still fits (NBT strings stop at 65535 bytes) ---------
{
  const big = { ...save, edits: { '0:0,0': Array.from({ length: 4000 }, (_, i) => [i & 15, 20 + (i % 40), (i >> 4) & 15, 16]) } };
  const bytes = writeLevelDat(big);
  ok(bytes.length > 0, 'a big save writes level.dat (' + bytes.length + ' bytes)');
  const back = readLevelDat(bytes);
  eq(back.name, big.name, 'big save keeps the level name');
  eq(Object.keys(back.extra.edits).length, 1, 'big save comes back through the gzipped Freebuff tag');
  eq(back.extra.edits['0:0,0'].length, 4000, 'every edit survives the gzip tag');
}

// ---- 5. Anvil region ------------------------------------------------------
function makeChunk(cx, cz) {
  const sections = new Array(24).fill(null);
  for (let sy = 0; sy < 24; sy++) {
    const sec = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      const y = (sy << 4) + (i >> 8) - 64;
      const id = y < 60 ? 1 : 0; // stone below y=60, air above
      sec[i] = id << 4;
    }
    sections[sy] = sec;
  }
  // ore cells, including a 26.3-only id with no 1.8 shape
  sections[6][5 * 256 + 3] = (340 << 4) | 0; // copper ore
  sections[6][6 * 256 + 4] = (341 << 4) | 0; // deepslate copper ore
  sections[5][1 * 256 + 1] = (15 << 4) | 0;  // iron ore
  sections[4][0] = (7 << 4) | 0;             // bedrock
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
  ok(regions.has('region/r.0.0.mca'), 'overworld region sits in region/ (got ' + [...regions.keys()].join(',') + ')');
  const bytes = regions.get('region/r.0.0.mca');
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
  eq(byKey.get('0,0').sections[6][5 * 256 + 3] >> 4, 340, 'copper ore keeps its own id through the palette');
  eq(byKey.get('0,0').sections[6][6 * 256 + 4] >> 4, 341, 'deepslate copper keeps its own id');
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

// ---- 6b. full vanilla chunk shape ----------------------------------------
function chunkWith(edits) {
  const c = makeChunk(0, 0);
  for (const [x, y, z, id, meta] of edits) c.sections[(y + 64) >> 4][(((y + 64) & 15) << 8) | (z << 4) | x] = (id << 4) | (meta & 15);
  return c;
}
{
  // a repeater, powered repeater, stairs, upper door, chest and furnace
  const chunk = chunkWith([
    [1, 70, 1, 94, 11],  // powered repeater, facing east, delay 3
    [2, 70, 1, 93, 2],   // repeater, facing north, delay 1
    [3, 70, 1, 53, 5],   // oak stairs, facing west, top
    [4, 70, 1, 64, 9],   // oak door, upper, south
    [5, 70, 1, 54, 5],   // chest, west
    [6, 70, 1, 62, 2],   // lit furnace, south
  ]);
  const regions = writeRegions([chunk], { nameForId });
  const raw = regions.get('region/r.0.0.mca');
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const start = (dv.getUint32(0) >>> 8) * 4096;
  const len = dv.getUint32(start);
  const nbtBytes = inflate(raw.subarray(start + 5, start + 4 + len));
  const { value } = readNbt(nbtBytes);
  const v = plain(value);
  const req = ['DataVersion', 'xPos', 'zPos', 'yPos', 'Status', 'LastUpdate', 'InhabitedTime',
    'sections', 'Heightmaps', 'block_entities', 'entities', 'scheduled_ticks', 'fluid_ticks',
    'PostProcessing', 'structures'];
  for (const k of req) ok(k in v, 'chunk NBT has ' + k);
  eq(v.Status, 'minecraft:full', 'chunk Status is full');
  ok(Array.isArray(v.Heightmaps.MOTION_BLOCKING) && v.Heightmaps.MOTION_BLOCKING.length > 0, 'MOTION_BLOCKING is a packed long array');
  ok(Array.isArray(v.Heightmaps.WORLD_SURFACE), 'WORLD_SURFACE is written');
  ok(Array.isArray(v.block_entities) && Array.isArray(v.entities) && Array.isArray(v.scheduled_ticks), 'empty vanilla lists are present, not missing');
  ok(v.structures && v.structures.starts && v.structures.References, 'structures has starts and References');
  const worldSurface = unpackLongs(v.Heightmaps.WORLD_SURFACE.map((x) => BigInt(x)), 9, 256);
  eq(worldSurface[1 * 16 + 1], 71, 'heightmap column (1,1) is the block above y=70');
  eq(worldSurface[0], 60, 'heightmap keeps the untouched column (0,0) at y=60');
  // properties in the section palette
  const pal = v.sections[8].block_states.palette;
  const rep = instead(byName2(pal, 'repeater', 'false'));
  eq(rep.facing, 'north', 'repeater facing');
  eq(rep.delay, '1', 'repeater delay');
  eq(rep.powered, 'false', 'repeater not powered');
  const prep = instead(byName2(pal, 'repeater', 'true'));
  eq(prep.delay, '3', 'powered repeater delay');
  eq(prep.powered, 'true', 'powered repeater is powered');
  const stair = instead(pal.find((p) => p.Name === 'minecraft:oak_stairs'));
  eq(stair.facing, 'west', 'stairs facing');
  eq(stair.half, 'top', 'stairs half');
  eq(stair.shape, 'straight', 'stairs shape');
  const door = instead(pal.find((p) => p.Name === 'minecraft:oak_door'));
  eq(door.facing, 'south', 'door facing');
  eq(door.half, 'upper', 'door half');
  eq(door.open, 'false', 'door open');
  const chest = instead(pal.find((p) => p.Name === 'minecraft:chest'));
  console.log('NAMES', pal.map(p=>p.Name).filter((n,i,a)=>a.indexOf(n)===i).join(','));
  eq(chest.facing, 'west', 'chest facing');
  eq(chest.type, 'single', 'chest type');
  const furnace = instead(pal.find((p) => p.Name === 'minecraft:furnace'));
  eq(furnace.lit, 'true', 'furnace lit');
  eq(furnace.facing, 'south', 'furnace facing');
  // our own palette still sits beside the vanilla one
  ok(Array.isArray(v.Freebuff.palettes[8].entries) && v.Freebuff.palettes[8].entries.length === pal.length, 'our palette entry follows every vanilla entry');
  // and the properties survive a read back into engine states
  const back = readRegion(raw)[0];
  eq(back.sections[8][(((70 + 64) & 15) << 8) | (1 << 4) | 3] >> 4, 53, 'stairs read back by engine id');
  eq(back.sections[8][(((70 + 64) & 15) << 8) | (1 << 4) | 3] & 15, 5, 'stairs meta read back');
}

// helper: a palette entry's Properties, and a specific duplicate
function instead(p) { return (p && p.Properties) || {}; }
function byName2(pal, name, powered) {
  return pal.find((p) => p.Name === 'minecraft:' + name && p.Properties && p.Properties.powered === powered);
}

{
  // many chunks spread over a wide area need more than one region file
  const far = [makeChunk(0, 0), makeChunk(40, 0), makeChunk(0, 40), makeChunk(-40, -40)];
  const regions = writeRegions(far, { nameForId });
  ok(regions.size === 4, 'four far chunks make four region files (' + regions.size + ')');
  ok([...regions.keys()].every((n) => n.startsWith('region/')), 'every region file is under region/');
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('nbt/save: all checks passed');
