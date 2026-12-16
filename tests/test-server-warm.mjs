// Focused test for the title-screen singleplayer warmup coordinator.
// The heavy LocalServer phases are replaced with deterministic stubs so this
// checks orchestration, matching, fast-path skipping, cancellation and the
// low-memory fallback without starting real workers.
// Run: node tests/test-server-warm.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import * as warm from '../app/js/local/server-warm.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const load = (p) => JSON.parse(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const blocks = load('app/data/blocks.json');
const items = load('app/data/items.json');

const makeGame = () => ({
  assets: { data: { blocks, items, biomes: [], foods: [], materials: [] } },
  items: { def() { return null; }, maxStack() { return 64; } },
  settings: {}, inWorld: false, username: 'Tester',
});

const orig = {};
const METHODS = ['initSimCore', 'enableGen263', 'startGen263Worker', 'startGenWorker', 'stopGenWorker', 'installTestApi', 'loadSaved'];
for (const k of METHODS) orig[k] = LocalServer.prototype[k];

function installStubs() {
  LocalServer.prototype.initSimCore = async function () { this._nSim = (this._nSim || 0) + 1; };
  LocalServer.prototype.enableGen263 = async function () {
    this._nGen = (this._nGen || 0) + 1;
    this.gen263 = { _stub: true };
    this.gen = { seed: this.seed, kind: '263', findSpawn: () => ({ x: 8.5, y: 80, z: 8.5 }) };
    return true;
  };
  LocalServer.prototype.startGen263Worker = async function () {
    this._nWk = (this._nWk || 0) + 1;
    const w = { postMessage() {}, terminate() { w.dead = true; } };
    this.genWorkers = [w];
    return true;
  };
  LocalServer.prototype.startGenWorker = async function () {
    this._nLegacyWk = (this._nLegacyWk || 0) + 1;
    const w = { postMessage() {}, terminate() { w.dead = true; } };
    this.genWorkers = [w];
    return true;
  };
  LocalServer.prototype.stopGenWorker = function () {
    for (const w of this.genWorkers || []) { try { w.terminate(); } catch {} }
    this.genWorkers = [];
  };
  LocalServer.prototype.installTestApi = function () { this.testApi = { stub: true }; };
  LocalServer.prototype.loadSaved = function (saved) {
    this._nLoad = (this._nLoad || 0) + 1;
    this.saveN = (saved && saved.saveN) || 0;
    this.spawn = { x: 8.5, y: 80, z: 8.5 };
    this.generator = saved ? (saved.generator === '263' ? '263' : 'legacy') : '263';
  };
}

const fullEntry = (patch = {}) => ({
  key: 'w1', folder: 'World', name: 'World', seed: 12345,
  gameMode: 'survival', difficulty: 2, hardcore: false, allowCheats: false,
  generateStructures: true, worldType: 'default', generatorOptions: '',
  bonusChest: false, rules: {}, experiments: [], dataPacks: ['vanilla'],
  updated: 10, ...patch,
});

try {
  installStubs();
  warm.__test.reset();

  ok(warm.warmMemoryOK({ navigator: { deviceMemory: 0.5 } }) === false, 'low deviceMemory skips warmup');
  ok(warm.warmMemoryOK({ navigator: { deviceMemory: 2 } }) === false, '2 GiB deviceMemory skips warmup (same gate as cache and pregen)');
  ok(warm.warmMemoryOK({ performance: { memory: { jsHeapSizeLimit: 400 * 1024 * 1024 } } }) === false, 'small JS heap skips warmup (same 512 MB gate)');
  ok(warm.warmMemoryOK({ navigator: { deviceMemory: 4 } }) === true, 'normal deviceMemory allows warmup');
  ok(warm.warmMemoryOK({}) === true, 'unknown memory signals keep the normal path');

  // Candidate selection: newest world wins, else fixed default seed.
  const store = {
    __index: [fullEntry({ key: 'old', updated: 1 }), fullEntry({ key: 'new', updated: 20, seed: 42 })],
    new: { saveN: 3, generator: '263', levelDat: 'abc', regions: { 'r.0.0.mca': 'xx' } },
  };
  const kv = { async get(k) { return store[k]; } };
  const picked = await warm.selectWarmCandidate({ kv: { spWorlds: kv } });
  ok(picked.kind === 'last-world' && picked.entry.key === 'new' && !!picked.saved, 'newest world + save is the candidate');
  const emptyKv = { async get() { return null; } };
  const def = await warm.selectWarmCandidate({ kv: { spWorlds: emptyKv } });
  ok(def.kind === 'default' && def.entry.seed === 0 && def.saved === null, 'empty store falls back to the fixed default seed');

  // Warm the default candidate, then adopt a matching new world.
  const game = makeGame();
  const root = { kv: { spWorlds: emptyKv } };
  const st = await warm.startTitleWarmup(game, { root, ignoreMemoryGuard: true });
  ok(st.phase === 'ready' && st.ready && st.generator === '263' && st.workers === 1, 'warmup reaches ready with generator + worker pool');
  ok(st.timings.totalMs >= 0 && st.timings.constructMs >= 0 && st.timings.simCoreMs >= 0 && st.timings.workersMs >= 0, 'warmup exposes phase timings');
  const srv0 = warm.__test.stateServer();
  ok(!!srv0 && srv0._nSim === 1 && srv0._nGen === 1 && srv0._nWk === 1, 'sim core, generator and pool initialized once during warmup');

  const match = fullEntry({ key: 'w9', seed: 0, updated: 99 });
  const got = await warm.claimWarmServer(game, root, match, null);
  ok(!!got && warm.warmStatus().phase === 'adopted', 'matching world adopts the warm server');
  if (got) {
    const before = { sim: got._nSim, gen: got._nGen, wk: got._nWk, load: got._nLoad };
    await got.initSimCore();
    await got.enableGen263();
    await got.startGen263Worker();
    got.loadSaved(null);
    ok(got._nSim === before.sim && got._nGen === before.gen && got._nWk === before.wk && got._nLoad === before.load,
      'start() fast path does not repeat warm phases');
    got.running = true;
    warm.cancelTitleWarmup('after-adopt');
    ok(!(got.genWorkers[0] && got.genWorkers[0].dead), 'cancel after adopt never stops the live server');
  }

  // Mismatch cancels and terminates the warm worker.
  warm.__test.reset();
  const st2 = await warm.startTitleWarmup(game, { root, ignoreMemoryGuard: true });
  ok(st2.phase === 'ready', 'second warmup is ready');
  const wrong = await warm.claimWarmServer(game, root, fullEntry({ key: 'other', seed: 1 }), null);
  ok(wrong === null && warm.warmStatus().phase === 'cancelled', 'different world cancels warmup');
  ok(warm.__test.stateServer() === null, 'cancelled warm server is released');

  // Low-memory device keeps today's path (no server, no error).
  warm.__test.reset();
  const oldMem = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { value: { deviceMemory: 0.5 }, configurable: true });
    const st3 = await warm.startTitleWarmup(game, { root });
    ok(st3.phase === 'skipped-low-memory' && st3.memoryOk === false && warm.__test.stateServer() === null, 'low memory degrades without warming');
  } finally {
    if (oldMem) Object.defineProperty(globalThis, 'navigator', oldMem);
    else delete globalThis.navigator;
  }

  // Error path never throws.
  warm.__test.reset();
  const origEnable = LocalServer.prototype.enableGen263;
  LocalServer.prototype.enableGen263 = async function () { throw new Error('boom'); };
  LocalServer.prototype.startGen263Worker = async function () { return false; };
  const st4 = await warm.startTitleWarmup(game, { root, ignoreMemoryGuard: true });
  ok(st4.phase === 'error' && /boom/.test(st4.error || ''), 'warmup errors are contained and reported');
  LocalServer.prototype.enableGen263 = origEnable;
} finally {
  for (const k of METHODS) LocalServer.prototype[k] = orig[k];
  warm.__test.reset();
}

if (fails) { console.error('test-server-warm: FAIL ' + fails); process.exitCode = 1; }
else console.log('test-server-warm: ALL PASS');
