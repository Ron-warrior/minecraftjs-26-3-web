// Live Rust entity paths (mobs / items / projectiles) behind flags, with JS
// fallback and genStats reporting.
//
// Contract checked here (server.js + mobs.js + entity-wasm263.js):
//   * flags ?mobs=js, ?items=js, ?proj=js (and server override fields
//     mobsPathOverride / itemsPathOverride / projPathOverride, 'auto' | 'js');
//   * genStats().wasm.entity (bool), .entityError (string|null),
//     .entityStats = { mobs, items, proj } each
//     { calls, rust, js, fallback, entities, events };
//   * genStats().entity = { path: { mobs, items, proj }, mobs, items, proj };
//   * live dropsTick / snowsTick / shotsTick / Mobs.tick use the Rust kernel
//     by default and the JS path when forced to js;
//   * wasm.entityError is 'js path selected' only when all three kinds are js.
// Run: node tests/test-entity-live263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const ITEMS = load('app/data/items.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
initBlocks(BLOCKS, SHAPES);

// Load the real Rust wasm core before any server setup.
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
if (!api || api.impl !== 'wasm') {
  console.error('FAIL wasm core did not load (' + (api && api.impl) + ')');
  process.exit(1);
}

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; console.log('ok   ' + name); }
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

// Minimal live server object over a flat stone floor at y=49 (entities stand at
// y=50), matching the mock-server shape used by the entity rows and Mobs.tick.
function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const world = new Map();
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  for (let x = -32; x <= 48; x++) for (let z = -32; z <= 48; z++) world.set(wk(x, 49, z), (1 << 4)); // stone floor
  s.blocks = BLOCKS;
  s.itemsData = ITEMS;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.syncInventory = () => {};
  s.markDirty = () => {};
  s.stat = () => {};
  s.achUnlock = () => {};
  s.addToPlayer = () => {};
  s.addEffect = () => {};
  s.spawnXp = () => {};
  s.spawnOrb = () => {};
  s.addFx = () => {};
  s.onAcquire = () => {};
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0,
    player: { invulnerable: false },
    assets: { data: { blocks: BLOCKS, items: ITEMS } },
    items: { maxStack: () => 64 },
  };
  s.gameMode = opts.gameMode ?? 0;
  s.difficulty = 2;
  s.dim = 0;
  s.tickN = 0;
  s.time = 6000;
  s.raining = false;
  s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5;
  s.seed = '42'; s.seedString = '42';
  s.nextEid = 1000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobGriefing: true, mobGriefing: true, doEntityDrops: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map();
  for (const it of ITEMS) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s._world = world;
  s.getBlock = (x, y, z) => world.get(wk(Math.floor(x), Math.floor(y), Math.floor(z))) || 0;
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.chunks = { has: () => true, get: () => null };
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.drops = new Map();
  s.shots = new Map();
  s.snows = new Map();
  s.pearls = new Map();
  s.potions = new Map();
  s.rockets = new Map();
  s.mobs = null;
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set();
  s.crystals = null;
  s.gen = { biomeAt: () => 1 };
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300;
  s.fallStart = null; s.hurtCd = 0; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set();
  s.glowQ = null;
  if (opts.itemsPath) s.itemsPathOverride = opts.itemsPath;
  if (opts.mobsPath) s.mobsPathOverride = opts.mobsPath;
  if (opts.projPath) s.projPathOverride = opts.projPath;
  return s;
}

async function prime(s) {
  // The real server starts the sim + entity cores in initSimCore (or a
  // dedicated initEntityCore if present). Call whichever exists.
  if (typeof s.initSimCore === 'function') {
    try { await s.initSimCore(); } catch (e) { console.error('initSimCore: ' + ((e && e.message) || e)); }
  }
  if (typeof s.initEntityCore === 'function') {
    try { await s.initEntityCore(); } catch (e) { console.error('initEntityCore: ' + ((e && e.message) || e)); }
  }
}

function statsOf(s) {
  const st = s.genStats();
  let es = st && st.wasm && st.wasm.entityStats;
  if (!es && st && st.entity) es = { mobs: st.entity.mobs, items: st.entity.items, proj: st.entity.proj };
  if (es && es.mobs && es.items && es.proj) return es;
  const zero = () => ({ calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 });
  return { mobs: zero(), items: zero(), proj: zero(), __missing: true };
}

// ---- 1. items: dropsTick on the Rust path, then JS override ---------------
{
  const s = makeServer();
  await prime(s);
  const dropId = 1001;
  s.drops.set(dropId, { x: 8.5, y: 52, z: 8.5, vx: 0.2, vy: 0, vz: 0, item: { id: 1, count: 1, damage: 0, nbt: null }, age: 5 });
  const before = s.drops.get(dropId).x;
  s.tickN = 1;
  s.dropsTick();
  const es = statsOf(s);
  ok('items Rust stats exist', !!es && !es.__missing && es.items && typeof es.items.rust === 'number', JSON.stringify(es && es.items));
  ok('dropsTick uses Rust kernel by default', !!es && es.items.rust >= 1 && num(es.items.js) === 0 && num(es.items.fallback) === 0,
    JSON.stringify(es && es.items));
  const d = s.drops.get(dropId);
  ok('Rust dropsTick still moves the drop and ages it', !!d && d.age === 6 && d.x !== before, d ? `age=${d.age} x=${d.x}` : 'drop gone');

  // pickup on the Rust path: drop on the player, age > 10, empty inventory
  s.sinv.main = new Array(36).fill(null);
  let acquired = 0;
  s.onAcquire = () => { acquired++; };
  const pickId = 1002;
  s.drops.set(pickId, { x: 8.5, y: 50, z: 8.5, vx: 0, vy: 0, vz: 0, item: { id: 1, count: 1, damage: 0, nbt: null }, age: 20 });
  s.dropsTick();
  ok('Rust dropsTick picks up an item at the player', !s.drops.has(pickId) && acquired >= 1, `has=${s.drops.has(pickId)} acquired=${acquired}`);

  // JS override: JS counter rises, Rust counter does not
  const rustBefore = statsOf(s).items.rust;
  s.itemsPathOverride = 'js';
  s.drops.set(1003, { x: 8.5, y: 52, z: 8.5, vx: 0.2, vy: 0, vz: 0, item: { id: 1, count: 1, damage: 0, nbt: null }, age: 5 });
  s.dropsTick();
  const es2 = statsOf(s);
  ok('items override js runs JS path and counts js', num(es2 && es2.items.js) >= 1 && es2.items.rust === rustBefore, JSON.stringify(es2 && es2.items));
  ok('JS items path still moves the drop', s.drops.get(1003).age === 6, String(s.drops.get(1003) && s.drops.get(1003).age));
}

// ---- 2. projectiles: snowsTick on Rust path, JS override ------------------
{
  const s = makeServer();
  await prime(s);
  s.snows.set(2001, { x: 8.5, y: 56, z: 8.5, vx: 0.25, vy: 0.1, vz: 0, age: 0, kind: 'snow' });
  s.tickN = 1;
  s.snowsTick();
  const es = statsOf(s);
  ok('projectiles Rust stats exist', !!es && !es.__missing && es.proj && typeof es.proj.rust === 'number', JSON.stringify(es && es.proj));
  ok('snowsTick uses Rust kernel by default', !!es && es.proj.rust >= 1 && num(es.proj.js) === 0 && num(es.proj.fallback) === 0,
    JSON.stringify(es && es.proj));
  const snow = s.snows.get(2001);
  ok('Rust snowsTick moves/ages the snowball', !snow || snow.age === 1, snow ? `age=${snow.age}` : 'hit/removed');

  // arrow through shotsTick
  s.shots.set(2002, {
    id: 2002, x: 8.5, y: 56, z: 8.5, vx: 0.4, vy: 0.05, vz: 0, age: 0, baseDamage: 2,
    punch: 0, flame: 0, bane: 0, crit: false, fromPlayer: true, owner: null, creative: false,
    potion: null, spectral: false, slow: false, item: { id: 262, count: 1, damage: 0, nbt: null },
    stuck: false, stuckAge: 0,
  });
  const rustBefore = statsOf(s).proj.rust;
  s.tickN = 2;
  s.shotsTick();
  const es2 = statsOf(s);
  ok('shotsTick uses Rust kernel', es2.proj.rust > rustBefore, JSON.stringify(es2.proj));
  ok('Rust shotsTick flies the arrow', s.shots.has(2002) && s.shots.get(2002).age === 1, JSON.stringify(s.shots.get(2002) && { age: s.shots.get(2002).age, x: s.shots.get(2002).x }));

  // JS override
  s.projPathOverride = 'js';
  const rustNow = statsOf(s).proj.rust;
  s.snows.set(2003, { x: 8.5, y: 56, z: 8.5, vx: 0.25, vy: 0.1, vz: 0, age: 0, kind: 'snow' });
  s.snowsTick();
  const es3 = statsOf(s);
  ok('proj override js runs JS path and counts js', num(es3.proj.js) >= 1 && es3.proj.rust === rustNow, JSON.stringify(es3.proj));
  ok('JS snowsTick still moves the snowball', s.snows.get(2003).age === 1, String(s.snows.get(2003) && s.snows.get(2003).age));
}

// ---- 3. mobs: Mobs.tick on Rust path, JS override -------------------------
{
  const s = makeServer();
  await prime(s);
  s.mobs = new Mobs(s);
  const pig = s.mobs.spawn(90, 12.5, 50, 12.5);
  const sheep = s.mobs.spawn(91, 4.5, 50, 4.5);
  const y0 = pig.y;
  const rustBefore = (statsOf(s) && statsOf(s).mobs.rust) || 0;
  s.tickN = 1;
  s.mobs.tick();
  const es = statsOf(s);
  ok('mobs Rust stats exist', !!es && !es.__missing && es.mobs && typeof es.mobs.rust === 'number', JSON.stringify(es && es.mobs));
  ok('Mobs.tick uses Rust kernel by default', !!es && es.mobs.rust >= 1 && num(es.mobs.js) === 0 && num(es.mobs.fallback) === 0,
    JSON.stringify(es && es.mobs));
  ok('Rust Mobs.tick updates mob age/position', s.mobs.list.size >= 2 && pig.age === 1 && (pig.y !== y0 || pig.vy !== 0 || pig.onGround !== false),
    `size=${s.mobs.list.size} age=${pig.age} y=${pig.y} vy=${pig.vy} ground=${pig.onGround}`);

  // JS override
  const rustNow = statsOf(s).mobs.rust;
  s.mobsPathOverride = 'js';
  s.mobs.tick();
  const es2 = statsOf(s);
  ok('mobs override js runs JS path and counts js', num(es2.mobs.js) >= 1 && es2.mobs.rust === rustNow, JSON.stringify(es2.mobs));
  ok('JS Mobs.tick still ages mobs', pig.age === 2, String(pig.age));
}

// ---- 4. genStats shape, flags and entityError ------------------------------
{
  const s = makeServer();
  await prime(s);
  s.snows.set(3001, { x: 8.5, y: 56, z: 8.5, vx: 0.25, vy: 0.1, vz: 0, age: 0, kind: 'snow' });
  s.snowsTick();
  const st = s.genStats();
  ok('genStats().wasm.entity is true after Rust entity ticks', !!st.wasm && st.wasm.entity === true, JSON.stringify(st.wasm && { entity: st.wasm.entity, entityError: st.wasm.entityError }));
  ok('genStats().wasm.entityStats has all three kinds', !!(st.wasm.entityStats && st.wasm.entityStats.mobs && st.wasm.entityStats.items && st.wasm.entityStats.proj),
    JSON.stringify(st.wasm && st.wasm.entityStats));
  const kinds = ['mobs', 'items', 'proj'];
  const fieldsOk = kinds.every((k) => {
    const o = st.wasm.entityStats && st.wasm.entityStats[k];
    return o && ['calls', 'rust', 'js', 'fallback', 'entities', 'events'].every((f) => typeof o[f] === 'number');
  });
  ok('entityStats kind objects carry calls/rust/js/fallback/entities/events', fieldsOk, JSON.stringify(st.wasm && st.wasm.entityStats));
  ok('genStats().entity mirrors path and per-kind stats', !!st.entity && !!st.entity.path && !!(st.entity.mobs && st.entity.items && st.entity.proj),
    JSON.stringify(st.entity && { path: st.entity.path }));
  ok('genStats().entity.path defaults to auto', st.entity && st.entity.path && st.entity.path.mobs === 'auto' && st.entity.path.items === 'auto' && st.entity.path.proj === 'auto',
    JSON.stringify(st.entity && st.entity.path));

  // Forcing one kind to js keeps entity true (others still on Rust)
  s.projPathOverride = 'js';
  s.snows.set(3002, { x: 8.5, y: 56, z: 8.5, vx: 0.25, vy: 0.1, vz: 0, age: 0, kind: 'snow' });
  s.snowsTick();
  const stOne = s.genStats();
  ok('path reports one forced kind js', stOne.entity && stOne.entity.path && stOne.entity.path.proj === 'js' && stOne.entity.path.items === 'auto',
    JSON.stringify(stOne.entity && stOne.entity.path));
  ok('wasm.entity stays true while another kind is on Rust', stOne.wasm.entity === true && stOne.wasm.entityError == null,
    JSON.stringify({ entity: stOne.wasm.entity, entityError: stOne.wasm.entityError }));

  // All three js: wasm.entity false, entityError 'js path selected'
  s.mobsPathOverride = 'js';
  s.itemsPathOverride = 'js';
  const stAll = s.genStats();
  ok('wasm.entity is false when all three kinds are forced js', stAll.wasm.entity === false, String(stAll.wasm.entity));
  ok('entityError explains js path selection when all disabled', stAll.wasm.entityError === 'js path selected', String(stAll.wasm.entityError));
}

// ---- 5. URL flags: ?items=js / ?proj=js / ?mobs=js -------------------------
{
  const prevLoc = globalThis.location;
  try {
    globalThis.location = { href: 'https://example.test/play?items=js&proj=js' };
    const s = makeServer();
    await prime(s);
    const st = s.genStats();
    const path = st.entity && st.entity.path;
    ok('URL flag items=js selects the JS items path', !!path && path.items === 'js', JSON.stringify(path));
    ok('URL flag proj=js selects the JS proj path', !!path && path.proj === 'js', JSON.stringify(path));
    ok('URL flag leaves mobs on auto', !!path && path.mobs === 'auto', JSON.stringify(path));

    // ticking a snowball under ?proj=js counts js, not rust
    s.snows.set(4001, { x: 8.5, y: 56, z: 8.5, vx: 0.25, vy: 0.1, vz: 0, age: 0, kind: 'snow' });
    s.snowsTick();
    const es = statsOf(s);
    ok('URL flag ?proj=js makes snowsTick count js', es && num(es.proj.js) >= 1 && num(es.proj.rust) === 0, JSON.stringify(es && es.proj));
  } finally {
    if (prevLoc === undefined) delete globalThis.location;
    else globalThis.location = prevLoc;
  }
}

// ---- 6. no entity ticks: stats shape is still stable (no fake numbers) ----
{
  const s = makeServer();
  await prime(s);
  const st = s.genStats();
  const es = st.wasm && st.wasm.entityStats;
  ok('genStats has entity stats before any entity tick', !!es && kindsOk(es), JSON.stringify(es));
  const allZero = es && ['mobs', 'items', 'proj'].every((k) => es[k].rust === 0 && es[k].js === 0 && es[k].fallback === 0);
  ok('fresh server reports 0 rust/js/fallback entity ticks', !!allZero, JSON.stringify(es));
}
function kindsOk(es) {
  return ['mobs', 'items', 'proj'].every((k) => es[k] && typeof es[k].rust === 'number' && typeof es[k].js === 'number' && typeof es[k].fallback === 'number');
}

console.log(`entity-live263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
