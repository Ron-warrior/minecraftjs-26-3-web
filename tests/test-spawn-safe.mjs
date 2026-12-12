// Safe spawn: a new player must stand on solid ground with air above, never in
// water or on a tree, and the chosen point must survive a save/reload.
// Run: node tests/test-spawn-safe.mjs
import { LocalServer } from '../app/js/local/server.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const ST = (id, m = 0) => ((id << 4) | (m & 15));

function mkServer(build) {
  const s = Object.create(LocalServer.prototype);
  const world = build();
  const k = (x, y, z) => x + ',' + y + ',' + z;
  s.blocks = [];
  s.blocks[1] = { name: 'stone' };
  s.blocks[2] = { name: 'grass' };
  s.blocks[3] = { name: 'dirt' };
  s.blocks[8] = { name: 'water' };
  s.blocks[9] = { name: 'water' };
  s.blocks[17] = { name: 'log' };
  s.blocks[18] = { name: 'leaves' };
  s.getBlock = (x, y, z) => world.get(k(x, y, z)) || 0;
  s.setBlock = (x, y, z, st) => { world.set(k(x, y, z), st | 0); };
  s.getChunk = () => ({});
  s.send = () => {};
  s.chat = () => {};
  s.pos = { x: 0.5, y: 80, z: 0.5, yaw: 0 };
  s.spawn = { x: 0.5, y: 80, z: 0.5 };
  s.spawnYaw = 0;
  s.seed = '42';
  s.gameMode = 0;
  s.difficulty = 1;
  s.rules = {};
  s.wb = {};
  s.kv = null;
  s.game = { assets: { data: {} }, heldSlot: 0, player: {} };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.dims = 1;
  s.score = null;
  s.shots = new Map();
  s.nextEid = 1;
  s.tickN = 0;
  s.mobs = null;
  return s;
}

// A flat grass plain at y 64 around the origin, water at (0,0) column.
function plains() {
  const w = new Map();
  for (let x = -20; x <= 20; x++) for (let z = -20; z <= 20; z++) w.set(x + ',64,' + z, ST(2));
  for (let y = 60; y <= 63; y++) w.set('0,' + y + ',0', ST(8)); // a pool
  w.delete('0,64,0');
  return w;
}

// ---- 1. standableAt rules --------------------------------------------------
{
  const s = mkServer(plains);
  assert(s.standableAt(4, 64, 4) === false, 'feet inside the ground block is not standable');
  assert(s.standableAt(4, 65, 4) === true, 'one air block above grass is standable');
  assert(s.standableAt(0, 64, 0) === false, 'the pool has no floor at y64: not standable');
  assert(s.standableAt(0, 65, 0) === false, 'the pool at y64 is water: no spawn on it');
  w: {
    const w = plains();
    const s2 = mkServer(() => w);
    assert(s2.standableAt(0, 60, 0) === false, 'inside the water column is not standable');
  }
}
{
  const w = plains();
  w.set('6,65,6', ST(8)); // water at head height on land
  const s = mkServer(() => w);
  assert(s.standableAt(6, 65, 6) === false, 'water at feet height is not standable');
}
{
  const w = plains();
  w.set('8,65,8', ST(17)); w.set('8,66,8', ST(17));
  const s = mkServer(() => w);
  assert(s.standableAt(8, 65, 8) === false, 'inside a tree trunk is not standable');
  assert(s.standableAt(8, 67, 8) === true, 'on top of the trunk is standable');
}
{
  const w = plains();
  w.set('2,65,2', ST(51)); // fire
  const s = mkServer(() => w);
  assert(s.standableAt(2, 65, 2) === false, 'standing in fire is rejected');
}

// ---- 2. resolveSpawn avoids water and trees --------------------------------
{
  // spawn point points at the pool: resolveSpawn must move to dry land
  const w = plains();
  w.set('0,65,0', ST(17)); w.set('0,66,0', ST(18)); // a tree over the pool
  const s = mkServer(() => w);
  s.spawn = { x: 0.5, y: 64, z: 0.5 };
  const ok = s.resolveSpawn();
  assert(ok === true, 'resolveSpawn finds a spot');
  const sx = Math.floor(s.spawn.x), sy = Math.floor(s.spawn.y), sz = Math.floor(s.spawn.z);
  assert(s.standableAt(sx, sy, sz), 'the resolved spawn is standable');
  assert(!(sx === 0 && sz === 0), 'the resolved spawn leaves the tree/water column');
  assert(sy >= 65 && sy <= 66, 'the resolved spawn is on the surface (' + sy + ')');
}

// ---- 3. the spawn is saved and reused -------------------------------------
{
  const s = mkServer(plains);
  s.spawn = { x: 5.5, y: 65, z: 5.5 };
  s.hoppers = undefined;
  s.listMobsForPack = () => [];
  s.packArrow = (id, a) => a;
  const packed = s.packDimState();
  // spawn is top-level in the world save, not inside a dimension state
  const save = { spawn: s.spawn, states: { 0: JSON.parse(JSON.stringify(packed)) } };
  const t = mkServer(plains);
  // loadSaved rebuilds queues/entities from the dimension state; this check
  // only needs the world-level spawn + generator fields, so keep that part.
  t.mobs = { savedMobs: null };
  t.unpackDimState = () => ({ carts: new Map(), arrows: [] });
  t.restoreArrow = () => {};
  t.listMobsForPack = () => [];
  t.loadSaved({ ...save, generator: 'legacy', mobs: [], drops: [], pearls: [], orbs: [] });
  assert(t.spawn.x === 5.5 && t.spawn.y === 65 && t.spawn.z === 5.5, 'a saved spawn is reused exactly');
  assert(t.generator === 'legacy', 'a save without the 263 field keeps the 1.8 generator');
}

console.log(fails ? `\n${fails} check(s) failed` : '\nsafe spawn: all checks passed');
process.exit(fails ? 1 : 0);
