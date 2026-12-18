// Focused gate for the JS fallback paths and genStats around the native End
// generator (full height 256, exact outer islands/biomes) and the Nether.
// Run: node tests/test-end-fallback263.mjs
import fs from 'node:fs';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
let fails = 0, checks = 0;
const ok = (cond, msg) => {
  checks++;
  if (cond) console.log('ok   ' + msg);
  else { console.error('FAIL ' + msg); fails++; }
};

globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
ok(!!api && api.impl === 'wasm', 'wasm core loaded');

const data = load('app/data/gen263.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const blocks18 = load('app/data/blocks.json');
const biomes18 = load('app/data/biomes.json');
const tables2 = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

const shared = await import('../app/js/modules/shared.js');
shared.initBlocks263(blocks263);
shared.initBiomes263(biomes263);
const { buildStateTable, createGenerator263Adapter } = await import('../app/js/local/gen263.js');
const { createEnd263Generator, createNether263Generator } =
  await import('../app/js/local/vanilla26/nether-end-wasm263.js');
const { createEndGenerator } = await import('../app/js/local/endergen.js');
const { LocalServer } = await import('../app/js/local/server.js');
const { FakeConn } = await import('../app/js/local/transport.js');

const stateTable = buildStateTable(blocks263, blocks18).table;

// ---- 1. native failure stays safe and reports the reason -----------------
{
  const bad = createEnd263Generator({ seed: '42', data: { density: data.density }, stateTable, structures: false });
  ok(!bad.ready && /end settings missing/i.test(String(bad.info.error)),
    'End bridge without settingsEnd stays not ready and reports the error (' + bad.info.error + ')');
  let threw = false;
  try { bad.genChunk(0, 0); } catch { threw = true; }
  ok(threw, 'calling a not-ready native End bridge throws a clear error instead of corrupting a chunk');
  bad.fail(new Error('simulated native failure'));
  ok(!bad.ready && /simulated native failure/.test(bad.info.error),
    'fail() marks the native End stage not ready with the recorded error');

  const legacy = createEndGenerator('42', { structures: false });
  const c = legacy.genChunk(0, 0);
  ok(Array.isArray(c.sections) && !c.sections263 && c.sections.length > 0,
    'legacy JS End generator still produces legacy chunks as the safe fallback');
}

function nonEmptySections(secs) {
  const out = [];
  if (!secs) return out;
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (!s) continue;
    for (let j = 0; j < 4096; j++) if (s[j]) { out.push(i); break; }
  }
  return out;
}

// ---- 2. server flags: ?end=js, ?nether=js, ?structures2=js ----------------
function serverHarness(seed, href) {
  globalThis.location = { href };
  const s = Object.create(LocalServer.prototype);
  s.seed = String(seed);
  s.blocks = blocks18;
  s.generator = '263';
  s.dim = 0;
  s.tickN = 0;
  s.chunkVer = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.chunks = new Map();
  s.dimChunks = new Map();
  s.edits = new Map();
  s.fastKeys = new Set();
  s.disp = new Map();
  s.carts = new Map();
  s.nextEid = 1;
  s.mobs = null;
  s.genWorkers = [];
  s.sent = [];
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
  s.biomes263 = biomes263;
  s.blocks263 = blocks263;
  s.gen263Data = data;
  s.gen263Structure2Tables = tables2;
  s.gen263DimErrors = {};
  s.netherGen = null;
  s.endGen = null;
  s.gen = {
    seed: adapter.seed, kind: '263',
    biomeAt: (x, z) => adapter.biomeAt(x, z),
    heightAt: (x, z) => adapter.heightAt(x, z),
    genChunkBase: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunk: (cx, cz) => adapter.genChunkBase(cx, cz),
    genChunkExact: (cx, cz) => adapter.genChunk(cx, cz),
  };
  return s;
}
function enterDim(s, dim) {
  if (s.dim === dim) return;
  s.dimChunks.set(s.dim, s.chunks);
  if (!s.dimChunks.get(dim)) s.dimChunks.set(dim, new Map());
  s.chunks = s.dimChunks.get(dim);
  s.dim = dim;
}

// Default native End still wins over the JS fallback and reports its fields.
{
  const s = serverHarness('42', 'http://localhost/');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(s.genFor(1).dimPath === 'rust' && Array.isArray(c.sections263) &&
     nonEmptySections(c.sections263).length > 0,
    'default server uses the native End generator');
  ok(st.end.rust === 1 && st.end.js === 0 && st.end.path === 'auto' && st.end.error === null,
    'default genStats reports 1 native End chunk: ' + JSON.stringify(st.end));
  ok(st.end.terrainHeight === 256 && st.end.fillHeight === 256 && st.end.version === 2 &&
     st.end.vanillaBiomes === true && st.end.vanillaOuterIslands === true,
    'genStats().end reports full 256 fill and vanilla outer islands/biomes');
  s.getChunk(0, 0);
  ok(s.genStats().end.chunks === 1 && s.genStats().end.rust === 1,
    'repeat End getChunk does not double-count the native chunk');
}

// ?end=js selects the legacy generator and truthfully reports JS.
{
  const s = serverHarness('42', 'http://localhost/?end=js');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(s.genFor(1).dimPath === 'js' && Array.isArray(c.sections263) && nonEmptySections(c.sections263).length > 0 &&
     c.secs === undefined,
    '?end=js keeps the legacy End generator path and stores native-only chunks');
  ok(st.end.rust === 0 && st.end.js === 1 && st.end.path === 'js' &&
     st.end.error === 'js path selected',
    '?end=js genStats truthfully counts JS only: ' + JSON.stringify(st.end));
  ok(st.end.vanillaBiomes === false && st.end.vanillaOuterIslands === false &&
     st.end.fillHeight === 128,
    '?end=js genStats does not claim native full-height vanilla End');
}

// ?end=js leaves the native Nether (and its own stats) untouched.
{
  const s = serverHarness('42', 'http://localhost/?end=js');
  enterDim(s, -1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(s.genFor(-1).dimPath === 'rust' && Array.isArray(c.sections263) &&
     nonEmptySections(c.sections263).every((i) => i >= 4 && i <= 11),
    '?end=js leaves the Nether on the native rust stage in y 0..127');
  ok(st.nether.rust === 1 && st.nether.js === 0 && st.end.chunks === 0 &&
     st.nether.fillHeight === 128 && st.nether.logicalHeight === 128,
    'genStats keeps Nether native counts and 128 fill height separate');
}

// ?nether=js selects the legacy Nether and leaves the native End.
{
  const s = serverHarness('42', 'http://localhost/?nether=js');
  enterDim(s, -1);
  const n = s.getChunk(0, 0);
  const stN = s.genStats();
  ok(s.genFor(-1).dimPath === 'js' && Array.isArray(n.sections263) &&
     nonEmptySections(n.sections263).length > 0 && n.secs === undefined,
    '?nether=js keeps the legacy Nether generator path and stores native-only chunks');
  ok(stN.nether.js === 1 && stN.nether.rust === 0 && stN.nether.path === 'js',
    '?nether=js genStats truthfully counts JS only');
  enterDim(s, 1);
  const e = s.getChunk(0, 0);
  const stE = s.genStats();
  ok(s.genFor(1).dimPath === 'rust' && Array.isArray(e.sections263) &&
     stE.end.rust === 1 && stE.end.js === 0,
    '?nether=js leaves the End on the native rust stage');
}

// ?structures2=js keeps native End terrain and the overlays without native s2.
{
  const s = serverHarness('42', 'http://localhost/?structures2=js');
  enterDim(s, 1);
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(s.genFor(1).dimPath === 'rust' && Array.isArray(c.sections263) &&
     nonEmptySections(c.sections263).length > 0,
    '?structures2=js keeps native End terrain');
  ok(st.end.rust === 1 && st.end.js === 0 &&
     st.structures2 && st.structures2.end.chunks === 0,
    '?structures2=js reports native End terrain and no native structures2 End chunks');
  ok(st.end.vanillaBiomes === true && st.end.fillHeight === 256,
    '?structures2=js still reports full-height vanilla End terrain info');
}

// A worker/sync native error is reported in genStats.end.error and the chunk
// still generates through the legacy JS fallback.
{
  const s = serverHarness('42', 'http://localhost/');
  enterDim(s, 1);
  const g = s.genFor(1);
  ok(g && g.dimPath === 'rust', 'server built the native End generator for the error test');
  g.fail(new Error('simulated end26 error'));
  const c = s.getChunk(0, 0);
  const st = s.genStats();
  ok(c && Array.isArray(c.sections263) && nonEmptySections(c.sections263).length > 0 && c.secs === undefined,
    'a failed native End chunk falls back to the legacy JS generator and stores native-only');
  ok(st.end.error && /simulated end26 error/.test(String(st.end.error)),
    'genStats().end surfaces the recorded native End error (' + st.end.error + ')');
  ok(st.end.js === 1 && st.end.rust === 0 && st.end.path === 'auto',
    'genStats().end counts the fallback chunk as JS: ' + JSON.stringify(st.end));
}

console.log(`End fallback/stats 26.3: ${checks - fails}/${checks} checks passed`);
if (fails) process.exit(1);
