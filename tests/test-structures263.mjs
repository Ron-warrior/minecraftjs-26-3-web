// Structure checks for the 26.3 generator: set palettes and save/reload.
// Run: node tests/test-structures263.mjs
import fs from 'node:fs';

import { LocalServer } from '../app/js/local/server.js';
import { FakeConn } from '../app/js/local/transport.js';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import { readRegion } from '../app/js/world/anvil.js';
import { decodeBase64 } from '../app/js/util/base64.js';
import { buildStateTable } from '../app/js/local/gen263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');

let fails = 0;
const ok = (c, m) => {
  if (c) console.log('PASS ' + m);
  else { console.error('FAIL ' + m); fails++; }
};

const idByName = new Map();
for (const b of blocks18) {
  if (!b || b.id === undefined) continue;
  if (!idByName.has(b.name)) idByName.set(b.name, b.id);
}
const id = (name) => idByName.get(name);
const { table: stateTable263 } = buildStateTable(blocks263, blocks18);

// The five sets named in the task. Each palette lists the blocks the set must
// paint. Water and the biome shell are included only where they are inside the
// piece box and part of that set's setting. Stone (id 1) is never allowed.
const CASES = [
  // Shipwreck uses StructurePlaceSettings.getRandom(position): seed 42 places
  // shipwreck/rightsideup_fronthalf_degraded at (20,55,2076), whose positional
  // draw picks palette 7 (birch). That vanilla palette has birch_stairs and no
  // spruce_stairs; all other palettes have spruce_stairs.
  { setId: 'minecraft:shipwreck', cx: 1, cz: 130, palette: ['birch_stairs', 'planks', 'water'] },
  { setId: 'minecraft:buried_treasure', cx: 7, cz: 61, palette: ['sandstone', 'sand', 'chest'] },
  { setId: 'minecraft:swamp_hut', cx: 197, cz: 333, palette: ['log', 'planks', 'vine'] },
  // Real 26.3 picks underwater_ruin/brick_4 here (stone bricks + chest; no
  // plain cobblestone).
  { setId: 'minecraft:ocean_ruin_cold', cx: 3, cz: 10, palette: ['stonebrick', 'water', 'chest'] },
  { setId: 'minecraft:ruined_portal', cx: 8, cz: 61, palette: ['obsidian', 'netherrack', 'stonebrick'] },
];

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
  s.dirtyChunks = new Set();
  s.markDirty = () => {};
  s.send = (p) => s.sent.push(p);
  s.sendCmdbChunk = () => {};
  s.sendPotsChunk = () => {};
  s.sendBannersChunk = () => {};
  s.clientChunks = new Set();
  s.conn = new FakeConn();
  s.conn.on('packet', (p) => s.sent.push(p));
  const adapter = createGenerator263Adapter({ seed: s.seed, data, blocks263, biomes263, blocks18, biomes18 });
  s.gen263 = adapter;
  s.gen = {
    seed: adapter.seed,
    kind: '263',
    biomeAt: (x, z) => adapter.biomeAt(x, z),
    heightAt: (x, z) => adapter.heightAt(x, z),
    genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunk: (cx, cz) => adapter.genChunk(cx, cz),
    genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
  };
  return s;
}

function cellId(chunk, x, y, z) {
  const native = Array.isArray(chunk.sections263);
  const sections = native ? chunk.sections263 : (chunk.sections || chunk.secs);
  const sec = sections && sections[(y + 64) >> 4];
  if (!sec) return 0;
  const v = sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)];
  if (!v) return 0;
  return native ? ((stateTable263[v] >> 4) & 0xfff) : (v >> 4);
}

function collectIds(chunk, box) {
  const found = new Set();
  for (let y = box[1]; y <= box[4]; y++) {
    for (let z = box[2]; z <= box[5]; z++) {
      for (let x = box[0]; x <= box[3]; x++) {
        const v = cellId(chunk, x, y, z);
        if (v !== 0) found.add(v);
      }
    }
  }
  return found;
}

// ---- 1. every named set paints its own palette ---------------------------
const server = harness('42');
for (const c of CASES) {
  const chunk = server.gen263.genChunk(c.cx, c.cz);
  const start = chunk.structures && chunk.structures.starts && chunk.structures.starts[c.setId];
  const piece = start && start.Children && start.Children[0];
  ok(!!start && start.id !== 'INVALID' && !!piece, c.setId + ' has a start at ' + c.cx + ',' + c.cz);
  if (!start || !piece) continue;
  const box = piece.BB;
  const ids = collectIds(chunk, box);
  const wanted = c.palette.map((n) => id(n));
  const missing = c.palette.filter((n, i) => !ids.has(wanted[i]));
  ok(missing.length === 0 && wanted.length >= 3,
    c.setId + ' paints its own palette in ' + JSON.stringify(box) +
    ' (want ' + c.palette.join(',') + '; missing ' + (missing.join(',') || 'none') + ')');
}

// ---- 2. save and reload through the anvil reader -------------------------
{
  const ship = CASES[0];
  const s = harness('42');
  const dec = s.decorateChunk(ship.cx, ship.cz);
  ok(dec.ok, 'chunk with a shipwreck decorates');
  const key = '0:' + ship.cx + ',' + ship.cz;
  const live = s.chunks.get(key);
  ok(!!live, 'decorated chunk is in the server store');
  const start = live && live.structures && live.structures.starts[ship.setId];
  const piece = start && start.Children && start.Children[0];
  ok(!!piece, 'live chunk still carries the shipwreck start');
  if (!piece) {
    if (fails) process.exit(1);
  } else {
    const box = piece.BB;
    const before = [];
    const ids = new Set();
    for (let y = box[1]; y <= box[4]; y++) {
      for (let z = box[2]; z <= box[5]; z++) {
        for (let x = box[0]; x <= box[3]; x++) {
          const v = cellId(live, x, y, z);
          if (v === 0 || v === id('stone')) continue;
          before.push([x, y, z, v]);
          ids.add(v);
        }
      }
    }
    ok(before.length >= 3 && ids.size >= 3, 'shipwreck has at least 3 non-stone block ids before save (' + ids.size + ')');
    s.markChunkDirty(key);
    const saved = s.writeNbtSave({ name: 'Structures', seed: '42', spawn: { x: 0, y: 64, z: 0 }, player: {} });
    const regionNames = Object.keys(saved.regions || {});
    let regionName = null, restored = null;
    for (const name of regionNames) {
      const found = readRegion(decodeBase64(saved.regions[name])).find((ch) => ch.cx === ship.cx && ch.cz === ship.cz);
      if (found) { regionName = name; restored = found; break; }
    }
    ok(!!regionName, 'the structure chunk is written to an anvil region (' + (regionName || 'none') + ')');
    ok(!!restored, 'the structure chunk reads back from the anvil region');
    let same = !!restored;
    if (restored) {
      for (const [x, y, z, v] of before) {
        if (cellId(restored, x, y, z) !== v) { same = false; break; }
      }
    }
    ok(same, 'every structure block id is in the same position after save and reload (' + before.length + ' blocks)');
    if (restored) {
      const again = harness('42');
      const n = again.restoreNbtChunks(saved);
      const got = again.chunks.get(key);
      let sameLive = !!got && n > 0;
      if (got) for (const [x, y, z, v] of before) {
        if (cellId(got, x, y, z) !== v) { sameLive = false; break; }
      }
      ok(sameLive, 'a new server restores the same structure blocks from the save');
    }
  }
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('structures263: all checks passed');
