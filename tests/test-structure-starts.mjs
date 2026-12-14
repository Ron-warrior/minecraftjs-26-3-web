// Structure starts: the generator records them, the region writer saves them in
// the vanilla `structures.starts` shape, and they survive save + reload.
// Run: node tests/test-structure-starts.mjs
import fs from 'node:fs';

import { LocalServer } from '../app/js/local/server.js';
import { createGenerator } from '../app/js/local/worldgen.js';
import { createNetherGenerator } from '../app/js/local/nethergen.js';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import { readRegion, chunkToNbt } from '../app/js/world/anvil.js';
import { decodeBase64 } from '../app/js/util/base64.js';
import { writeNbt, readNbt, plain, Int, IntArray, ListTag } from '../app/js/world/nbt.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));

let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (c) console.log('PASS ' + m); else { console.error('FAIL ' + m); fails++; } };

const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const data263 = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');

// ---- a minimal server, built the way the page builds one -------------------
function makeServer(seed, gen) {
  const s = Object.create(LocalServer.prototype);
  s.seed = String(seed);
  s.blocks = blocks18;
  s.gen = gen;
  s.dim = 0; s.tickN = 0; s.chunkVer = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.chunks = new Map();
  s.dimChunks = new Map();
  s.edits = new Map();
  s.fastKeys = new Set();
  s.disp = new Map();
  s.carts = new Map();
  s.nextEid = 1;
  s.sent = [];
  s.markDirty = () => {};
  s.markChunkDirty = (k) => { if (!s.dirtyChunks) s.dirtyChunks = new Set(); s.dirtyChunks.add(k); };
  s.dirtyChunks = new Set();
  s.send = (p) => s.sent.push(p);
  s.sendCmdbChunk = () => {};
  s.sendPotsChunk = () => {};
  s.sendBannersChunk = () => {};
  s.clientChunks = new Set();
  // A save context that only needs the block names: this test checks the
  // structure part of the chunk, not containers.
  s.saveCtx = () => ({
    nameForId: (id) => (blocks18[id] && blocks18[id].name) || 'stone',
    extras: () => ({ blockEntities: [] }),
    blockFlags: () => ({ motion: true, fluid: false }),
  });
  return s;
}

const names18 = Array.isArray(blocks18) ? blocks18 : [];
const idByName = new Map();
for (const b of names18) {
  if (b && b.name !== undefined && !idByName.has(b.name)) idByName.set(b.name, b.id);
}
const wanted = ['planks', 'fence', 'rail'].map((n) => idByName.get(n));
// An IntArray is an array on the live chunk and a plain tag object after a
// file read; compare the six numbers either way.
const boxOf = (v) => (Array.isArray(v) ? v.map(Number)
  : Object.keys(v || {}).filter((k) => /^\d+$/.test(k)).sort((a, b) => a - b).map((k) => Number(v[k])));
const sameBox = (a, b) => JSON.stringify(boxOf(a)) === JSON.stringify(boxOf(b));

// ---- 1. the 1.8 generator records a real start ----------------------------
const gen18 = createGenerator('42', { structures: true, worldType: 'default', generatorOptions: '' });
const mine = gen18.genChunk(2, 20);
const starts18 = (mine.structures && mine.structures.starts) || {};
const mineStart = starts18['minecraft:mineshaft'];
ok(!!mineStart, '1.8: chunk 2,20 records a minecraft:mineshaft start');
ok(!!mineStart && mineStart.id === 'minecraft:mineshaft', '1.8: the start carries its id');
ok(!!mineStart && mineStart.ChunkX === 2 && mineStart.ChunkZ === 20, '1.8: the start carries chunk x/z 2,20');
ok(!!mineStart && Array.isArray(mineStart.BB) && mineStart.BB.length === 6, '1.8: the start carries a 6-number bounding box');
ok(!!mineStart && mineStart.BB[3] > mineStart.BB[0] && mineStart.BB[4] > mineStart.BB[1],
  '1.8: the bounding box is a real volume ' + JSON.stringify(mineStart && mineStart.BB));

// The box is not decoration: the blocks it names are in the chunk.
{
  const ids = new Set();
  for (const sec of mine.sections) if (sec) for (const v of sec) if (v) ids.add(v >> 4);
  const have = wanted.filter((id) => ids.has(id));
  ok(have.length === 3, '1.8: the mineshaft box holds planks, fence and rail blocks (' + have.length + '/3)');
}

// A chunk with no structure says so, and does not invent one.
const empty18 = gen18.genChunk(0, 0);
ok(Object.keys((empty18.structures && empty18.structures.starts) || {}).length === 0,
  '1.8: chunk 0,0 records no start');

// ---- 2. save and reload the 1.8 start ------------------------------------
{
  const s = makeServer('42', gen18);
  s.storeChunk(2, 20, 0, mine);
  s.markChunkDirty('0:2,20');
  const live = s.chunks.get('0:2,20');
  ok(!!live && !!live.structures.starts['minecraft:mineshaft'], '1.8: the live chunk store keeps the start');
  const liveBox = live.structures.starts['minecraft:mineshaft'].BB.slice();
  const saved = s.writeNbtSave({ name: 'Starts', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {} });
  const regionName = Object.keys(saved.regions || {}).find((n) => n === 'region/r.0.0.mca');
  ok(!!regionName, '1.8: the chunk is written to region/r.0.0.mca');
  const back = readRegion(decodeBase64(saved.regions[regionName]), 0)
    .find((c) => c.cx === 2 && c.cz === 20);
  ok(!!back, '1.8: the chunk reads back from the region file');
  const backStart = back && back.structures && back.structures.starts['minecraft:mineshaft'];
  ok(!!backStart, '1.8: the saved chunk still lists the mineshaft start');
  ok(!!backStart && sameBox(backStart.BB, liveBox),
    '1.8: the bounding box is identical after save and read ' + JSON.stringify(boxOf(backStart && backStart.BB)));

  const again = makeServer('42', gen18);
  const n = again.restoreNbtChunks(saved);
  ok(n > 0, '1.8: a new server restores the saved chunks (' + n + ')');
  const listed = again.structuresAt(2, 20);
  const got = listed && listed['minecraft:mineshaft'];
  ok(!!got, '1.8: structuresAt(2,20) lists the mineshaft after the reload');
  ok(!!got && sameBox(got.BB, liveBox), '1.8: the reloaded start keeps the same bounding box');
}

// ---- 3. the region NBT shape is the vanilla one ---------------------------
{
  const nbt = chunkToNbt({ cx: 2, cz: 20, dim: 0, sections: mine.sections, biomes: mine.biomes, structures: mine.structures },
    { nameForId: (id) => (blocks18[id] && blocks18[id].name) || 'stone' });
  const st = nbt.structures;
  ok(!!st && !!st.References, 'NBT: structures carries References');
  const s1 = st.starts['minecraft:mineshaft'];
  ok(!!s1, 'NBT: structures.starts is keyed by the structure type name');
  ok(!!s1 && s1.id === 'minecraft:mineshaft', 'NBT: start.id is the type name');
  ok(!!s1 && s1.ChunkX instanceof Int && s1.ChunkX.value === 2, 'NBT: start.ChunkX is an Int');
  ok(!!s1 && s1.ChunkZ instanceof Int && s1.ChunkZ.value === 20, 'NBT: start.ChunkZ is an Int');
  ok(!!s1 && s1.BB instanceof IntArray && s1.BB.value.length === 6, 'NBT: start.BB is an IntArray of 6');
  ok(!!s1 && s1.Children instanceof ListTag, 'NBT: start.Children is a list');
  const round = plain(readNbt(writeNbt('', nbt, {})).value);
  const r1 = round.structures.starts['minecraft:mineshaft'];
  ok(!!r1 && r1.id === 'minecraft:mineshaft' && r1.ChunkX === 2 && r1.ChunkZ === 20,
    'NBT: the file bytes keep the start id and its chunk');
  ok(!!r1 && sameBox(r1.BB, mineStart.BB),
    'NBT: the file bytes keep the bounding box');
}

// ---- 4. the 26.3 generator saves and reloads its starts ------------------
function server263(seed) {
  const s = makeServer(seed, null);
  const adapter = createGenerator263Adapter({ seed: String(seed), data: data263, blocks263, biomes263, blocks18, biomes18 });
  s.generator = '263';
  s.gen263 = adapter;
  s.gen = {
    seed: adapter.seed, kind: '263',
    biomeAt: (x, z) => adapter.biomeAt(x, z),
    heightAt: (x, z) => adapter.heightAt(x, z),
    genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunk: (cx, cz) => adapter.genChunk(cx, cz),
    genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
  };
  return s;
}
{
  const s = server263('42');
  const g = s.gen.genChunk(1, 130); // a shipwreck, the case test-structures263 uses
  s.storeChunk(1, 130, 0, g);
  const live = s.chunks.get('0:1,130');
  const liveStart = live && live.structures && live.structures.starts['minecraft:shipwreck'];
  ok(!!liveStart, '26.3: the live chunk keeps a shipwreck start');
  ok(!!liveStart && liveStart.id === 'minecraft:shipwreck' && liveStart.ChunkX === 1 && liveStart.ChunkZ === 130,
    '26.3: the start id and chunk are in the record');
  ok(!!liveStart && Array.isArray(liveStart.BB) && liveStart.BB.length === 6 && liveStart.BB[3] > liveStart.BB[0],
    '26.3: the start has a real bounding box ' + JSON.stringify(liveStart && liveStart.BB));
  const nstarts = Object.keys(live.structures.starts).length;
  ok(nstarts >= 1, '26.3: the chunk lists ' + nstarts + ' start(s)');

  s.markChunkDirty('0:1,130');
  const saved = s.writeNbtSave({ name: 'Starts263', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {} });
  let back = null;
  for (const name of Object.keys(saved.regions || {})) {
    const c = readRegion(decodeBase64(saved.regions[name]), 0).find((ch) => ch.cx === 1 && ch.cz === 130);
    if (c) { back = c; break; }
  }
  ok(!!back, '26.3: the chunk reads back from the region file');
  const bstart = back && back.structures && back.structures.starts['minecraft:shipwreck'];
  ok(!!bstart && sameBox(bstart.BB, liveStart.BB),
    '26.3: the saved start keeps the same bounding box ' + JSON.stringify(boxOf(bstart && bstart.BB)));

  const again = server263('42');
  const n = again.restoreNbtChunks(saved);
  const listed = again.structuresAt(1, 130);
  ok(n > 0 && !!listed && !!listed['minecraft:shipwreck'],
    '26.3: structuresAt(1,130) lists the shipwreck after the reload');
  ok(!!listed && sameBox(listed['minecraft:shipwreck'].BB, liveStart.BB),
    '26.3: the reloaded start keeps the bounding box');
}

// ---- 5. the Nether records its fortress ---------------------------------
{
  const ng = createNetherGenerator('42', { structures: true });
  let found = null;
  for (let fx = 0; fx < 12 && !found; fx++) {
    for (let fz = 0; fz < 12 && !found; fz++) {
      const o = ng.fortressOriginFor(fx, fz);
      if (!o) continue;
      const cx = Math.floor(o.ox / 16), cz = Math.floor(o.oz / 16);
      const c = ng.genChunk(cx, cz);
      const st = c.structures && c.structures.starts['minecraft:fortress'];
      if (st) found = { cx, cz, st };
    }
  }
  ok(!!found, 'nether: a fortress chunk records a minecraft:fortress start' + (found ? ' at ' + found.cx + ',' + found.cz : ''));
  ok(!!found && found.st.id === 'minecraft:fortress' && found.st.ChunkX === found.cx && found.st.BB.length === 6,
    'nether: the fortress start has the type, its chunk and a box');
}

console.log('');
console.log(fails ? ('structure starts: ' + fails + ' FAILED, ' + checks + ' checks')
  : ('structure starts: all ' + checks + ' checks passed'));
if (fails) process.exit(1);
