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
  for (const sec of chunk.secs) parts.push(Buffer.from(sec ? sec.buffer : new Uint16Array(4096).buffer));
  parts.push(Buffer.from(chunk.biomes.buffer));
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
const sentAfter = a.sent.filter((p) => p && p.name === 'map_chunk').length;
ok(sentAfter > sentBefore, 'the decorated chunk goes to the client as map_chunk');
const oreA = countOres(stored);
ok(oreA.ores > 0, `the world chunk holds ore blocks (${oreA.ores}: ${JSON.stringify(oreA.tally)})`);
ok((oreA.tally.copper_ore || 0) > 0, `the chunk holds real copper ore blocks (${oreA.tally.copper_ore || 0})`);
const baseOres = countOres({ secs: base.secs, biomes: base.biomes });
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

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('gen263 harness: all checks passed');
