// Resume path: the console block writer and the loading-screen dismissal.
//
// Two defects this guards:
//   1. `mcjsserver.block(x,y,z)` was a read-only snapshot, so
//      `mcjsserver.block(-189,65,189).name = 'stone'` silently did nothing and
//      the "saved" block was air after a reload.
//   2. DownloadingTerrainScreen only closed when `terrainReady` had been set
//      while it was current, so a resumed world could stay hidden behind
//      Select World / "Downloading terrain" forever.
// Run: node tests/test-resume-path.mjs
import assert from 'node:assert';

import { LocalServer } from '../app/js/local/server.js';
import { DownloadingTerrainScreen } from '../app/js/gui/screens/menus.js';
import { setDataHost, attachContentApi, clearModState } from '../app/js/modules/mod-api.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };

// ---- 1. mcjsserver.block() reads and writes -------------------------------------
// A tiny stand-in for the server: one 16x16x16 state array, block ids by index.
{
  const BLOCKS = [
    { name: 'air' }, { name: 'stone' }, { name: 'dirt' }, { name: 'tnt' },
  ];
  const world = new Map();
  const key = (x, y, z) => x + ',' + y + ',' + z;
  const fake = Object.create(LocalServer.prototype);
  fake.blocks = BLOCKS;
  fake.getBlock = (x, y, z) => (world.get(key(x, y, z)) || 0);
  const writes = [];
  fake.setBlock = (x, y, z, state) => { writes.push([x, y, z, state]); world.set(key(x, y, z), state); };
  const api = LocalServer.prototype.buildTestApi.call(fake);

  const b = api.block(3, 70, 4);
  ok(b.name === 'air' && b.id === 0, 'block() reads air on an empty spot');
  // the natural console style: assign a name
  api.block(3, 70, 4).name = 'stone';
  ok(api.block(3, 70, 4).name === 'stone', 'assigning .name places the block (was a silent no-op before)');
  ok(writes.length === 1 && writes[0][3] === (1 << 4), 'the write goes through setBlock with the right state');
  api.block(3, 70, 4).name = 'dirt';
  ok(api.block(3, 70, 4).name === 'dirt', 'a second assignment replaces the block');
  api.block(3, 70, 4).id = 3;
  ok(api.block(3, 70, 4).name === 'tnt', 'assigning .id places the block too');
  api.block(3, 70, 4).meta = 2;
  ok(api.block(3, 70, 4).meta === 2, 'assigning .meta keeps the id and sets the meta');
  let threw = null;
  try { api.block(3, 70, 4).name = 'nope_block'; } catch (e) { threw = e; }
  ok(!!threw && /unknown block/.test(threw.message), 'an unknown block name throws instead of doing nothing');
  ok(api.block(3, 70, 4).name === 'tnt', 'a failed write leaves the block alone');
  const snap = JSON.parse(JSON.stringify(api.block(3, 70, 4)));
  ok(snap.name === 'tnt' && snap.meta === 2, 'block() still serializes like a plain snapshot');
}

// ---- 2. the loading screen always goes away ------------------------------------
function screenHarness({ inWorld = true, done = true, loaded = true, terrainReady = false } = {}) {
  const opened = [];
  const closed = [];
  const game = {
    inWorld,
    doneLoadingTerrain: done,
    player: { x: 0.5, y: 64, z: 0.5 },
    world: { isLoaded: () => loaded },
    screens: {
      current: null,
      open(s) { opened.push(s); this.current = s; },
      close() { closed.push(1); this.current = null; },
    },
  };
  const s = new DownloadingTerrainScreen(game);
  game.screens.current = s;
  if (terrainReady) s.terrainReady = true;
  return { game, s, opened, closed };
}
{
  const h = screenHarness({ done: true, loaded: true, terrainReady: false });
  h.s.tick();
  ok(h.closed.length === 1, 'resume (doneLoadingTerrain true, terrainReady never set) closes at once');
}
{
  const h = screenHarness({ done: true, loaded: false, terrainReady: false });
  for (let i = 0; i < 201; i++) h.s.tick();
  ok(h.closed.length === 1, 'closes even when the player chunk never reports loaded (tick cap)');
  ok(h.game.screens.current === null, 'the manager no longer holds the screen');
}
{
  const h = screenHarness({ done: false, loaded: false });
  h.s.tick();
  ok(h.closed.length === 0, 'stays while the terrain really is still loading');
  for (let i = 0; i < 1201; i++) h.s.tick();
  ok(h.closed.length === 1, 'a dead boot cannot keep the screen forever');
}
{
  const h = screenHarness({ inWorld: false, done: false });
  h.s.tick();
  ok(h.closed.length === 0, 'does nothing before the client is in a world');
}
{
  const h = screenHarness({ done: true, loaded: true });
  ok(h.s.loadingScreen === true, 'the screen marks itself as a loading screen (dismissLoadingScreens contract)');
}

// ---- 3. per-mod save data survives a reload ------------------------------------
// The v1 data API is synchronous. A host that returned a Promise (the old
// runtime load) made every get() miss and every flush() save {}, so the mod
// counter restarted and a stored probe value was lost on reload.
{
  clearModState();
  setDataHost({ load: () => Promise.resolve({ ticks: 500, probe: 'kept' }), save: () => true });
  const api = attachContentApi({}, { id: 'promise-host', permissions: ['storage'] });
  ok(api.data.get('ticks', 0) === 0, 'an async host load is not read as data (no Promise leaks into the store)');
  api.data.set('ticks', 7);
  ok(api.data.get('ticks') === 7, 'writes still work when the host is broken');
  ok(api.data.keys().join(',') === 'ticks', 'keys() lists what was written, not a Promise');

  // the real host shape: a plain object from the preloaded cache
  clearModState();
  const disk = { ticks: 500, probe: 'kept' };
  const copies = [];
  setDataHost({
    load: () => ({ ...disk }),
    save: (id, obj) => { copies.push(JSON.parse(JSON.stringify(obj))); return true; },
  });
  const a1 = attachContentApi({}, { id: 'resumed', permissions: ['storage'] });
  ok(a1.data.get('ticks') === 500, 'a reloaded mod starts from its saved counter, not 0');
  ok(a1.data.get('probe') === 'kept', 'the saved probe value comes back');
  a1.data.set('ticks', 501);
  a1.data.flush();
  const last = copies[copies.length - 1] || {};
  ok(copies.length >= 1 && last.ticks === 501 && last.probe === 'kept', 'every save writes the whole object, not {}');
  clearModState();
}

console.log(fails ? `\n${fails} FAIL` : '\nall resume-path checks passed');
process.exit(fails ? 1 : 0);
