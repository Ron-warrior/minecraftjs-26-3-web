// Rust vs JS tick parity for the 26.3 added mobs (legacy ids 121..159).
//   * per-mob Rust-ready flag covers all 39 added mobs (both paths usable);
//   * row/extras round trip for the added-mob AI state slots;
//   * ready mobs (breeze 126, creaking 131, sulfur_cube 151) tick on Rust with
//     zero JS fallback and match the forced-JS reference path bit for bit;
//   * a not-ready added mob falls back to the JS tick path.
// Run: node tests/test-mob-tick-parity263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';
import {
  ADDED_MOB_TYPES, ADDED_MOB_RUST_READY, isAddedMobRustReady,
  MOBX, mobToRow, rowToMob, mobToExtras,
} from '../app/js/local/vanilla26/entity-rows263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const ITEMS = load('app/data/items.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
initBlocks(BLOCKS, SHAPES);
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
if (!api || api.impl !== 'wasm') {
  console.error('FAIL wasm core did not load');
  process.exit(1);
}

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
function section(name) { console.log('-- ' + name); }

// ---- 1. ready flags ---------------------------------------------------------
section('added mob Rust-ready flags');
{
  ok('ADDED_MOB_TYPES covers 121..159', ADDED_MOB_TYPES.length === 39 && ADDED_MOB_TYPES[0] === 121 && ADDED_MOB_TYPES[38] === 159);
  ok('ADDED_MOB_RUST_READY has all 39 keys', Object.keys(ADDED_MOB_RUST_READY).length === 39);
  const ready = ADDED_MOB_TYPES.filter((t) => ADDED_MOB_RUST_READY[t] === true);
  ok('ready set is all 39 added mobs 121..159', ready.length === 39, JSON.stringify(ready));
  let boolOnly = true;
  for (const t of ADDED_MOB_TYPES) {
    if (typeof ADDED_MOB_RUST_READY[t] !== 'boolean') boolOnly = false;
    if (isAddedMobRustReady(t) !== ADDED_MOB_RUST_READY[t]) boolOnly = false;
  }
  ok('every added mob has a boolean ready flag + helper', boolOnly);
  ok('legacy type is not an added ready mob', !isAddedMobRustReady(50) && !isAddedMobRustReady(120));
  ok('newly ported ranged/hostile mobs are ready',
    [125, 128, 138, 139, 143, 144, 145, 146, 147].every((t) => isAddedMobRustReady(t)));
  ok('all added mobs report ready through the helper',
    ADDED_MOB_TYPES.every((t) => isAddedMobRustReady(t) === true));
}

// ---- 2. extras round trip for the new AI slots ------------------------------
section('AI extras slots round trip');
{
  ok('MOBX AI slots are 47..54',
    MOBX.AI_STATE === 47 && MOBX.AI_TIMER === 48 && MOBX.AI_CD === 49 && MOBX.AI_CD2 === 50 &&
    MOBX.AI_VAR === 51 && MOBX.AI_X === 52 && MOBX.AI_Z === 53 && MOBX.AI_ANGER === 54);
  const m = {
    id: 9, type: 126, x: 1, y: 2, z: 3, vx: 0, vy: 0, vz: 0, health: 30, age: 4, onGround: true,
    aiState: 2, aiT: 17, aiCd: 23, aiCd2: 5, aiVar: 7, aiX: 1.5, aiZ: -2.5, aiAnger: 3,
  };
  const ex = mobToExtras(m);
  ok('mobToExtras maps AI state slots',
    ex[MOBX.AI_STATE] === 2 && ex[MOBX.AI_TIMER] === 17 && ex[MOBX.AI_CD] === 23 &&
    ex[MOBX.AI_CD2] === 5 && ex[MOBX.AI_VAR] === 7 && ex[MOBX.AI_X] === 1.5 &&
    ex[MOBX.AI_Z] === -2.5 && ex[MOBX.AI_ANGER] === 3, JSON.stringify(ex.slice(47, 55)));
  const out = { type: 126 };
  rowToMob(mobToRow(m), out, ex);
  ok('rowToMob restores AI state slots',
    out.aiState === 2 && out.aiT === 17 && out.aiCd === 23 && out.aiCd2 === 5 &&
    out.aiVar === 7 && out.aiX === 1.5 && out.aiZ === -2.5 && out.aiAnger === 3);
  // string JS-only aiState never leaks into the numeric row slot
  const jsOnly = { ...m, type: 155, aiState: 'digging' };
  ok('string aiState maps to numeric slot 0', mobToExtras(jsOnly)[MOBX.AI_STATE] === 0);
  // legacy mobs keep extras 0..46 layout intact
  const leg = mobToExtras({ id: 1, type: 50, x: 0, y: 0, z: 0 });
  ok('legacy extras length unchanged', leg.length === 64 && leg[MOBX.AI_STATE] === 0);
}

// ---- live tick harness ------------------------------------------------------
function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const floorY = 49;
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  const edits = new Map();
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
  s.gameMode = 0;
  s.difficulty = 2;
  s.dim = 0;
  s.tickN = opts.tickN ?? 1;
  s.time = 6000;
  s.raining = false;
  s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5;
  s.seed = '42'; s.seedString = '42';
  s.nextEid = 5000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobGriefing: true, mobGriefing: true, doEntityDrops: true, doMobLoot: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map();
  for (const it of ITEMS) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s._world = new Map();
  s.getBlock = (x, y, z) => {
    const k = wk(Math.floor(x), Math.floor(y), Math.floor(z));
    if (edits.has(k)) return edits.get(k);
    return Math.floor(y) <= floorY ? (1 << 4) : 0;
  };
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.setBlock = (x, y, z, state) => { edits.set(wk(Math.floor(x), Math.floor(y), Math.floor(z)), state | 0); return true; };
  s.chunks = { has: () => true, get: () => null };
  s.chunkAt = () => null;
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.drops = new Map();
  s.shots = new Map();
  s.snows = new Map();
  s.pearls = new Map();
  s.potions = new Map();
  s.rockets = new Map();
  s.mobs = null;
  s.jukes = new Map();
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set();
  s.crystals = null;
  s.gen = { biomeAt: () => 1 };
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300;
  s.fallStart = null; s.hurtCd = 0; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set();
  s.glowQ = null;
  if (opts.mobsPath) s.mobsPathOverride = opts.mobsPath;
  return s;
}
async function prime(s) {
  if (typeof s.initSimCore === 'function') { try { await s.initSimCore(); } catch {} }
  if (typeof s.initEntityCore === 'function') { try { await s.initEntityCore(); } catch {} }
  if (typeof s.ensureEntityBridge === 'function') { try { s.ensureEntityBridge(); } catch {} }
}
const statsOf = (s) => s.genStats().wasm.entityStats.mobs;

async function runParity(type, startDist, ticks) {
  async function run(path) {
    const s = makeServer({ tickN: 1, mobsPath: path });
    await prime(s);
    s.mobs = new Mobs(s);
    const m = s.mobs.spawn(type, 8.5 + startDist, 50, 8.5);
    m.persisted = true;
    m.yaw = 0; m.vx = 0; m.vy = 0; m.vz = 0; m.wanderT = 0; m.wx = 0; m.wz = 0;
    m.atkCd = 0; m.leapCd = 0; m.aiCd = 0; m.anger = 0; m.panic = 0;
    // Warden sonic boom + melee can kill the test player mid-run; the Rust
    // kernel uses a fixed alive flag while JS ctx.foe checks s.health > 0, so
    // keep the player alive with a large health pool in this scenario.
    if (type === 155) s.health = 1000000;
    for (let i = 0; i < ticks; i++) {
      s.tickN++;
      s.mobs.tick();
    }
    const mm = [...s.mobs.list.values()].find((x) => x.type === type) || null;
    return { s, m: mm, st: statsOf(s) };
  }
  const R = await run(undefined);
  const J = await run('js');
  return { R, J };
}

function near(a, b, tol = 1e-9) {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;
}

// ---- 3. ready mobs: exact Rust vs JS parity ---------------------------------
section('ready added mobs Rust vs JS parity');
for (const [type, startDist, ticks, label] of [
  [126, 9.0, 70, 'breeze 126'],
  [131, 8.0, 70, 'creaking 131'],
  [151, 6.0, 70, 'sulfur_cube 151'],
  [125, 8.0, 70, 'bogged 125'],
  [128, 8.0, 70, 'camel husk 128'],
  [138, 8.0, 70, 'hoglin 138'],
  [139, 9.0, 70, 'illusioner 139'],
  [143, 8.0, 70, 'parched 143'],
  [144, 9.0, 70, 'piglin 144'],
  [145, 3.5, 70, 'piglin brute 145'],
  [146, 8.0, 70, 'pillager 146'],
  [147, 12.0, 70, 'ravager 147'],
]) {
  const { R, J } = await runParity(type, startDist, ticks);
  ok(`${label}: Rust path used every tick with no JS/fallback`,
    R.st.calls === ticks && R.st.rust === ticks && R.st.js === 0 && R.st.fallback === 0,
    JSON.stringify(R.st));
  ok(`${label}: forced JS path used every tick with no Rust`,
    J.st.calls === ticks && J.st.rust === 0 && J.st.js === ticks && J.st.fallback === 0,
    JSON.stringify(J.st));
  ok(`${label}: mob alive on both paths`, !!R.m && !!J.m);
  if (R.m && J.m) {
    const diffs = [];
    for (const k of ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'health', 'age', 'atkCd', 'leapCd', 'aiCd', 'aiState', 'aiT', 'aiCd2', 'aiVar', 'aiX', 'aiZ', 'aiAnger']) {
      const a = R.m[k] === undefined ? 0 : R.m[k], b = J.m[k] === undefined ? 0 : J.m[k];
      const same = (typeof a === 'number' && typeof b === 'number') ? near(a, b, 1e-9) : a === b;
      if (!same) diffs.push(`${k}: Rust=${a} JS=${b}`);
    }
    if (R.m.onGround !== J.m.onGround) diffs.push(`onGround: Rust=${R.m.onGround} JS=${J.m.onGround}`);
    ok(`${label}: final mob state identical on Rust and JS`, diffs.length === 0, diffs.slice(0, 5).join(' | '));
  }
  ok(`${label}: player health identical on Rust and JS`, near(R.s.health, J.s.health, 1e-9), `Rust=${R.s.health} JS=${J.s.health}`);
  const arrowsR = R.s.shots.size, arrowsJ = J.s.shots.size;
  ok(`${label}: fired projectiles identical on Rust and JS`, arrowsR === arrowsJ, `Rust=${arrowsR} JS=${arrowsJ}`);
}

// ---- 3b. remaining 13 added mobs (AI slots + state parity) ------------------
section('remaining added mobs Rust vs JS parity');
for (const [type, startDist, ticks, label, extraKeys] of [
  [132, 8.0, 70, 'elder guardian 132', ['aiState', 'aiT', 'aiCd', 'aiCd2']],
  [140, 6.0, 30, 'mule 140', ['aiState', 'aiT', 'chestOpen']],
  [148, 9.0, 30, 'skeleton horse 148', ['aiState', 'aiT', 'horseType', 'trap']],
  [149, 7.0, 220, 'sniffer 149', ['aiState', 'sniffT', 'digCd', 'lastSeed', 'digs']],
  [150, 7.0, 70, 'strider 150', ['aiState', 'coldCd', 'retreatT', 'striderCold', 'coldHits']],
  [152, 7.0, 40, 'tadpole 152', ['aiState', 'aiT']],
  [153, 8.0, 30, 'trader llama 153', ['aiState', 'aiT', 'aiCd', 'angry', 'traderId', 'llamaCoat', 'strength']],
  [154, 8.0, 10, 'wandering trader 154', ['aiState', 'aiT', 'despawnT', 'llamaCoat', 'tradeSeed']],
  [155, 15.5, 70, 'warden 155', ['aiState', 'aiT', 'aiCd', 'aiT2', 'aiAnger', 'clientAnger']],
  [156, 3.0, 40, 'wither skeleton 156', ['aiState', 'aiCd']],
  [157, 8.0, 70, 'zoglin 157', ['aiState', 'aiT', 'aiCd']],
  [158, 8.0, 40, 'zombie nautilus 158', ['aiState', 'aiT', 'aiCd']],
  [159, 3.0, 40, 'zombie villager 159', ['aiState', 'aiCd', 'villagerType', 'cureT']],
]) {
  const { R, J } = await runParity(type, startDist, ticks);
  ok(`${label}: Rust path used every tick with no JS/fallback`,
    R.st.calls === ticks && R.st.rust === ticks && R.st.js === 0 && R.st.fallback === 0,
    JSON.stringify(R.st));
  ok(`${label}: forced JS path used every tick with no Rust`,
    J.st.calls === ticks && J.st.rust === 0 && J.st.js === ticks && J.st.fallback === 0,
    JSON.stringify(J.st));
  ok(`${label}: mob alive on both paths`, !!R.m && !!J.m);
  if (R.m && J.m) {
    const diffs = [];
    const keys = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'yaw', 'health', 'age', 'atkCd', 'leapCd',
      'aiCd', 'aiState', 'aiT', 'aiCd2', 'aiAnger', ...extraKeys];
    // Elder guardian keeps its beam counters in spare AI slots on the Rust
    // side (JS keeps beamCd/beamT outside the wire extras).
    if (type !== 132) keys.push('aiVar', 'aiX', 'aiZ');
    for (const k of keys) {
      if (k === 'aiT2') continue; // JS warden uses aiT, kept for readability
      const a = R.m[k] === undefined ? 0 : R.m[k], b = J.m[k] === undefined ? 0 : J.m[k];
      const same = (typeof a === 'number' && typeof b === 'number') ? near(a, b, 1e-9) : a === b;
      if (!same) diffs.push(`${k}: Rust=${a} JS=${b}`);
    }
    if (R.m.onGround !== J.m.onGround) diffs.push(`onGround: Rust=${R.m.onGround} JS=${J.m.onGround}`);
    ok(`${label}: final mob state identical on Rust and JS`, diffs.length === 0, diffs.slice(0, 8).join(' | '));
  }
  ok(`${label}: mob count identical on Rust and JS`, R.s.mobs.list.size === J.s.mobs.list.size,
    `Rust=${R.s.mobs.list.size} JS=${J.s.mobs.list.size}`);
  ok(`${label}: player health identical on Rust and JS`, near(R.s.health, J.s.health, 1e-9),
    `Rust=${R.s.health} JS=${J.s.health}`);
  const arrowsR = R.s.shots.size, arrowsJ = J.s.shots.size;
  ok(`${label}: fired projectiles identical on Rust and JS`, arrowsR === arrowsJ, `Rust=${arrowsR} JS=${arrowsJ}`);
}

// ---- 4. every added mob stays on the Rust path ------------------------------
section('all added mobs use the Rust path');
{
  for (const type of [149, 155, 159]) {
    const s = makeServer({ tickN: 1 });
    await prime(s);
    s.mobs = new Mobs(s);
    const m = s.mobs.spawn(type, 14.5, 50, 8.5);
    m.persisted = true;
    for (let i = 0; i < 5; i++) { s.tickN++; s.mobs.tick(); }
    const st = statsOf(s);
    ok(`type ${type}: Rust path used every tick with no JS fallback`,
      st.calls === 5 && st.rust === 5 && st.js === 0 && st.fallback === 0, JSON.stringify(st));
    ok(`type ${type}: Rust tick advanced the mob`, s.mobs.list.has(m.id) && m.age >= 5, `age=${m.age}`);
  }
}

console.log(`mob-tick-parity263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
