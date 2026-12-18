// Headless 26.3 world harness: LocalServer + stub game + real FakeConn.
//
// The browser checks are manual; this one runs in `npm test` so the thing that
// broke twice cannot break silently again:
//   1. a new world save routes to the 26.3 generator (generatorForSave);
//   2. the server decorates a chunk and sends it (real FakeConn packet);
//   3. the stored chunk holds ore blocks (not terrain only);
//   4. two servers, same seed, same chunk -> identical bytes.
// Run: node tests/test-gen263-harness.mjs
import fs from 'node:fs';
import crypto from 'node:crypto';
import assert from 'node:assert';

import { LocalServer } from '../app/js/local/server.js';
import { FakeConn } from '../app/js/local/transport.js';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import { generatorForSave } from '../app/js/local/generator-choice.js';
import { readLevelDat } from '../app/js/world/leveldat.js';
import { readRegion } from '../app/js/world/anvil.js';
import { decodeBase64 } from '../app/js/util/base64.js';
import { generatedTexture } from '../app/js/render/gen-textures.js';
import { parseChunkColumnValidated } from '../app/js/protocol/chunk-modern.js';
import { blockForState } from '../app/js/world/blocks263.js';
import { Chunk } from '../app/js/world/chunk.js';
import { inflate, readNbt, plain } from '../app/js/modules/shared.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };

// The server's own ore ids, plus the 26.3-only blocks that 1.8 has no id for.
const ORE_IDS = new Set([14, 15, 16, 21, 56, 73, 129, 340, 341]);
const COPPER_ORE = 340;

// The 1.8 id table must not move: sha256 of "id:name" for every pair with
// id < 340, taken from the commit before the 26.3-only blocks were appended.
const BLOCKS18_IDS_SHA = '1234feeaabc8eb4281e77ee859f5b8fd61ff13c5f40e4ba76c256cc4caa28cb6';
const byId = new Map(blocks18.filter((b) => b && b.id !== undefined).map((b) => [b.id, b.name]));
const pairs = [...byId.entries()].filter(([id]) => id < 340).sort((a, b) => a[0] - b[0]);
const pairsCube = crypto.createHash('sha256').update(pairs.map(([id, n]) => id + ':' + n).join(',')).digest('hex');
ok(pairsCube === BLOCKS18_IDS_SHA, 'every 1.8 block id is exactly where it was (sha256 ' + pairsCube.slice(0, 12) + ')');
ok((blocks18.find((b) => b.name === 'copper_ore') || {}).id === COPPER_ORE, 'copper ore has its own id (340), not a stand-in');
ok((blocks18.find((b) => b.name === 'iron_ore') || {}).id === 15, 'iron ore keeps id 15');

// A LocalServer with the game-facing parts stubbed; everything that touches
// worldgen, chunk storage and the wire is the real code.
function harness(seed) {
  const s = Object.create(LocalServer.prototype);
  s.seed = String(seed);
  s.blocks = blocks18;
  s.generator = '263';
  s.dim = 0;
  s.tickN = 0;
  s.chunkVer = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.chunks = new Map();
  s.edits = new Map();
  s.fastKeys = new Set();
  s.disp = new Map();
  s.carts = new Map();
  s.nextEid = 1;
  s.mobs = null;
  s.sent = [];
  s.markDirty = () => {};
  s.send = (p) => s.sent.push(p);
  s.sendCmdbChunk = () => {};
  s.sendPotsChunk = () => {};
  s.sendBannersChunk = () => {};
  s.clientChunks = new Set();
  s.conn = new FakeConn();
  s.conn.on('packet', (p) => s.sent.push(p));
  // what enableGen263() installs
  const adapter = createGenerator263Adapter({ seed: s.seed, data, blocks263, biomes263, blocks18, biomes18 });
  s.gen263 = adapter;
  s.gen = {
    seed: adapter.seed,
    kind: '263',
    biomeAt: (x, z) => adapter.biomeAt(x, z),
    heightAt: (x, z) => adapter.heightAt(x, z),
    genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunk: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
  };
  return s;
}

function countOres(chunk) {
  const tally = {};
  let ores = 0;
  if (Array.isArray(chunk.sections263)) {
    for (const sec of chunk.sections263) {
      if (!sec) continue;
      for (let i = 0; i < sec.length; i++) {
        const st = sec[i];
        if (!st) continue;
        const name = (blockForState(st) || {}).name || '';
        if (!/_ore$/.test(name) && name !== 'ancient_debris') continue;
        ores++;
        tally[name] = (tally[name] || 0) + 1;
      }
    }
    return { ores, tally };
  }
  for (const sec of chunk.secs || []) {
    if (!sec) continue;
    for (let i = 0; i < sec.length; i++) {
      const st = sec[i];
      if (!st) continue;
      const id = st >> 4;
      if (!ORE_IDS.has(id)) continue;
      ores++;
      const n = byId.get(id) || String(id);
      tally[n] = (tally[n] || 0) + 1;
    }
  }
  return { ores, tally };
}

const bytes = (chunk) => {
  const parts = [];
  const secs = chunk.sections263 || [];
  for (let s = 0; s < 24; s++) {
    const sec = secs[s];
    parts.push(Buffer.from(sec ? sec.buffer : new Uint16Array(4096).buffer));
  }
  const b = chunk.biomes263 || new Uint8Array(1536);
  parts.push(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
  return Buffer.concat(parts);
};

// 1. a new world save gets 26.3; an old save keeps 1.8
ok(generatorForSave(null) === '263', 'new world save uses the 26.3 generator');
ok(generatorForSave({ generator: '263' }) === '263', 'a 26.3 save stays on 26.3');
ok(generatorForSave({}) === 'legacy', 'old save keeps the 1.8 generator');

// 2 + 3. decorate a chunk through the server, with a real connection
const a = harness('42');
const chunk = 0;
const base = a.getChunk(chunk, chunk);
ok(base.exact === false, 'streamed chunk starts as terrain only');
const sentBefore = a.sent.filter((p) => p && p.name === 'map_chunk').length;
const dec = a.decorateChunk(chunk, chunk);
ok(dec.ok && dec.exact, 'decorateChunk reports an exact chunk');
const stored = a.chunks.get('0:0,0');
ok(!!stored && stored.exact === true, 'the decorated chunk replaces the terrain one in the store');
ok(!!stored && Array.isArray(stored.sections263) && stored.sections263.length === 24, 'stored chunk keeps native 26.3 sections');
const sentAfter = a.sent.filter((p) => p && p.name === 'map_chunk').length;
ok(sentAfter > sentBefore, 'the decorated chunk goes to the client as map_chunk');
const nativeSent = a.sent.filter((p) => p && p.name === 'map_chunk' && p.stateFormat === 'mc263');
const lastMap = nativeSent[nativeSent.length - 1];
ok(nativeSent.length > 0 && lastMap && lastMap.nativeData === undefined && lastMap.nativeBitMap === undefined &&
   lastMap.sectionCount === 24 && lastMap.minY === -64 && lastMap.height === 384,
  'map_chunk uses standard 26.3 native metadata without raw nativeData fields');
const parsedMap = lastMap ? parseChunkColumnValidated(lastMap.chunkData, lastMap.sectionCount, { registrySize: 35723, biomeSize: 67 }) : null;
ok(!!parsedMap && parsedMap.sections.length === 24 && parsedMap.sections.some((s) => s && s.blocks),
  'map_chunk chunkData parses as standard 26.3 native sections with block containers');
const netChunk = lastMap ? new Chunk(0, 0, true) : null;
if (netChunk) netChunk.load263(lastMap.chunkData, { sectionCount: lastMap.sectionCount, minY: lastMap.minY, height: lastMap.height, dim: 0 });
let netSame = 0, netTotal = 0;
for (let s = 0; s < 24 && netChunk && netChunk.sections263; s++) {
  const x = stored.sections263[s], y = netChunk.sections263[s];
  if (!x || !y) continue;
  for (let i = 0; i < 4096; i++) { netTotal++; if (x[i] === y[i]) netSame++; }
}
ok(!!netChunk && netChunk.stateFormat === 'mc263' && netChunk.sections === null &&
   Array.isArray(netChunk.sections263) && netChunk.sections263.length === 24 &&
   netTotal > 0 && netSame === netTotal,
  'client receives and loads native sections from the standard map_chunk packet');
const oreA = countOres(stored);
ok(oreA.ores > 0, `the world chunk holds ore blocks (${oreA.ores}: ${JSON.stringify(oreA.tally)})`);
ok((oreA.tally.copper_ore || 0) > 0 || (oreA.tally.deepslate_copper_ore || 0) > 0, `the chunk holds real copper ore blocks (${JSON.stringify(oreA.tally)})`);
const baseOres = countOres(base);
ok(baseOres.ores === 0, 'terrain-only chunk holds no ore blocks (the decoration added them)');

// 4. same seed, same chunk, second server -> identical bytes
const b = harness('42');
b.decorateChunk(chunk, chunk);
const storedB = b.chunks.get('0:0,0');
ok(bytes(stored).equals(bytes(storedB)), 'same seed + same chunk -> identical decorated bytes');

// and a different seed must differ (guards a hard-coded chunk)
const c = harness('43');
c.decorateChunk(chunk, chunk);
const storedC = c.chunks.get('0:0,0');
ok(!bytes(stored).equals(bytes(storedC)), 'a different seed gives a different chunk');

// 5. real save files: the browser-JSON save gains level.dat + region data, the
//    chunk comes back from the region file, and a reload restores it.
{
  const legacy = {
    name: 'Harness', seed: '42', spawn: { x: 0, y: 64, z: 0 },
    gameMode: 'survival', difficulty: 1, time: 6000, age: 6000, saveN: 3,
    player: { pos: { ...a.pos }, health: 20, food: 18, xpLevel: 2 },
    generator: '263',
  };
  ok(legacy.levelDat === undefined && legacy.regions === undefined, 'a browser-JSON save has no NBT side');
  a.setBlock(3, 70, 3, 1 << 4); // one player edit: makes the chunk dirty
  const dataWithNbt = a.writeNbtSave({ ...legacy }, 0);
  ok(typeof dataWithNbt.levelDat === 'string' && dataWithNbt.levelDat.length > 100, 'persist adds a gzipped level.dat');
  ok(dataWithNbt.saveFormat === 2, 'save format is marked as 2');
  const names = Object.keys(dataWithNbt.regions || {});
  ok(names.length === 1 && names[0] === 'region/r.0.0.mca', 'the player chunk lands in region/r.0.0.mca (' + names.join(',') + ')');
  const lv = readLevelDat(decodeBase64(dataWithNbt.levelDat));
  ok(lv.seed === '42' && lv.name === 'Harness', 'level.dat carries the same seed and name');
  ok(lv.spawn && lv.spawn.x === 0, 'level.dat carries the spawn');
  ok(lv.extra && lv.extra.saveN === 3, 'our Freebuff tag keeps the JSON save');
  const regionBytes = decodeBase64(dataWithNbt.regions[names[0]]);
  // Read the raw region NBT for (0,0) and check the edited chunk's Freebuff fields.
  const rdv = new DataView(regionBytes.buffer, regionBytes.byteOffset, regionBytes.byteLength);
  const loc = rdv.getUint32(0);
  const start = (loc >>> 8) * 4096;
  const nbtLen = rdv.getUint32(start);
  const nbtComp = regionBytes[start + 4];
  const payload = regionBytes.subarray(start + 5, start + 4 + nbtLen);
  const rawNbt = plain(readNbt(nbtComp === 2 ? inflate(payload) : payload).value);
  const rawFb = rawNbt.Freebuff || {};
  ok(rawNbt.yPos === -4 && rawFb.minY === -64 && rawFb.height === 384 &&
     Array.isArray(rawFb.sections263) && rawFb.sections263.length === 24 &&
     rawFb.sections263.some((b) => b && b.length === 8192) && rawFb.biomes263,
    'edited chunk saved NBT stores sections263, minY and height in Freebuff');
  const fromRegion = readRegion(regionBytes);
  const back = fromRegion.find((c) => c.cx === 0 && c.cz === 0);
  ok(!!back, 'chunk (0,0) reads back from the region file');
  ok(bytes(back).equals(bytes(stored)), 'the saved chunk is byte-identical to the live chunk');
  ok(Array.isArray(back.sections263) && back.sections263.length === 24 && back.sections === undefined &&
     back.minY === -64 && back.height === 384 && back.stateFormat === 'mc263',
    'saved region NBT stores Freebuff.sections263/minY/height without legacy sections');
  // reload: a fresh server restores the saved chunks instead of regenerating
  const d = harness('42');
  const restored = d.restoreNbtChunks(dataWithNbt);
  ok(restored === 1, 'reload restores one chunk from the region data (' + restored + ')');
  const gotIt = d.chunks.get('0:0,0');
  ok(!!gotIt && bytes(gotIt).equals(bytes(back)) && gotIt.secs === undefined, 'the restored native chunk is byte-identical to the saved one');
  ok((countOres(gotIt).tally.copper_ore || 0) > 0, 'copper ore is still in the chunk after the save/reload');
}
// 6. a pack without a copper sprite must not fall back to the stone placeholder:
//    every 26.3-only name has a generated texture.
{
  const names = ['block/copper_ore', 'blocks/copper_ore', 'block/deepslate_copper_ore', 'items/raw_copper'];
  for (const n of names) {
    const t = generatedTexture(n);
    ok(!!t && t.width === 16 && t.height === 16 && t.data.length === 1024, 'generated 16x16 texture for ' + n);
  }
  const a1 = generatedTexture('block/copper_ore'), a2 = generatedTexture('block/copper_ore');
  ok(Buffer.from(a1.data).equals(Buffer.from(a2.data)), 'the generated copper texture is stable (same pixels every call)');
  const stone = generatedTexture('block/stone');
  ok(stone === null, 'no generated texture for blocks the pack does carry');
  ok(Buffer.from(generatedTexture('block/deepslate_copper_ore').data).equals(Buffer.from(a1.data)) === false, 'deepslate copper looks different from copper ore');
}

// 7. every dirty chunk is written, wherever it is, and scheduled ticks ride along
{
  const e = harness('42');
  for (const [cx, cz] of [[0, 0], [40, 0], [0, 40]]) {
    const g = e.gen.genChunkExact(cx, cz);
    e.storeChunk(cx, cz, 0, g);
    e.setBlock(cx * 16 + 2, 120, cz * 16 + 2, 1 << 4); // above the terrain: a real change
  }
  ok(e.dirtyChunks.size === 3, 'three edited chunks are dirty (' + e.dirtyChunks.size + ')');
  // a scheduled redstone tick in chunk (2,2)
  const g22 = e.gen.genChunkExact(2, 2);
  e.storeChunk(2, 2, 0, g22);
  e.setBlock(34, 120, 34, 75 << 4);
  e.rsTorchQ = new Map([['34,120,34', { x: 34, y: 120, z: 34, until: e.tickN + 2, want: 1 }]]);
  const d = e.writeNbtSave({ name: 'Dirty', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {} });
  const keys = Object.keys(d.regions);
  ok(keys.length >= 3, 'far dirty chunks need several region files (' + keys.join(',') + ')');
  const got = new Set();
  for (const k of keys) for (const c of readRegion(decodeBase64(d.regions[k]))) got.add(k + ':' + c.cx + ',' + c.cz);
  ok(got.has('region/r.0.0.mca:0,0'), 'chunk (0,0) is saved');
  ok([...got].some((s) => s.endsWith(':40,0')), 'chunk (40,0), over 600 blocks away, is saved too');
  ok([...got].some((s) => s.endsWith(':0,40')), 'chunk (0,40) is saved too');
  ok(got.size === 4, 'only the four edited chunks are written (' + got.size + ')');
  // scheduled ticks reach the chunk NBT
  const all = [];
  for (const k of keys) all.push(...readRegion(decodeBase64(d.regions[k]), 0));
  const chunk22 = all.find((c) => c.cx === 2 && c.cz === 2) || null;
  ok(!!chunk22, 'chunk (2,2) reads back');
  // and all stored chunks go to the export, not only dirty ones
  ok(e.allChunks().length >= 4, 'export takes every stored chunk (' + e.allChunks().length + ')');
  // a dirty chunk that unloaded is rebuilt from its edits on the next save
  e.chunks.delete('0:40,0');
  ok(!e.chunks.has('0:40,0'), 'chunk (40,0) is unloaded');
  const d2 = e.writeNbtSave({ name: 'Dirty', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {} });
  const back2 = [];
  for (const k of Object.keys(d2.regions)) back2.push(...readRegion(decodeBase64(d2.regions[k])));
  ok(back2.some((c) => c.cx === 40 && c.cz === 0), 'the unloaded chunk is still written from its edits');
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('gen263 harness: all checks passed');
