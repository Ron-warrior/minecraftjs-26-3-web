// Live integration checks for the legacy shulker (type 69) 26.3 AI:
//   * spawn defaults (30 HP, 1x1 box, closed, uncoloured, attach face)
//   * closed-shell armor (20 armor = 80% reduction), peek/open, bullet shot
//   * hurt closes shell and teleports to a valid floor
//   * dye colour metadata
//   * Rust tick path vs forced JS path parity for the same scenario
// Run: node tests/test-shulker263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';
import { SHULKER_AI263 } from '../app/js/local/vanilla26/ai-shulker263.js';
import { mobMetadata263 } from '../app/js/local/vanilla26/mob-meta263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const ITEMS = load('app/data/items.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
initBlocks(BLOCKS, SHAPES);
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import('../app/mcrs/loader.js');
const api = await loadMcrs();
if (!api || api.impl !== 'wasm') { console.error('FAIL wasm core did not load'); process.exit(1); }

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
function section(name) { console.log('-- ' + name); }
const near = (a, b, tol = 1e-9) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tol;

function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const floorY = 49;
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  const edits = new Map();
  s.blocks = BLOCKS;
  s.itemsData = ITEMS;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.syncInventory = () => {}; s.markDirty = () => {}; s.stat = () => {}; s.achUnlock = () => {};
  s.addToPlayer = () => {}; s.addEffect = () => {}; s.spawnXp = () => {}; s.spawnOrb = () => {};
  s.addFx = () => {}; s.onAcquire = () => {};
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { data: { blocks: BLOCKS, items: ITEMS } }, items: { maxStack: () => 64 },
  };
  s.gameMode = 0; s.difficulty = 2; s.dim = 0; s.tickN = opts.tickN ?? 1; s.time = 6000;
  s.raining = false; s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5; s.seed = '42'; s.seedString = '42'; s.nextEid = 5000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobGriefing: true, mobGriefing: true, doEntityDrops: true, doMobLoot: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.stackSize = new Map();
  for (const it of ITEMS) if (it && it.id !== undefined) s.stackSize.set(it.id, it.stackSize || 64);
  s._world = edits;
  s.getBlock = (x, y, z) => {
    const k = wk(Math.floor(x), Math.floor(y), Math.floor(z));
    if (edits.has(k)) return edits.get(k);
    return Math.floor(y) <= floorY ? (1 << 4) : 0;
  };
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.setBlock = (x, y, z, state) => { edits.set(wk(Math.floor(x), Math.floor(y), Math.floor(z)), state | 0); return true; };
  s.chunks = { has: () => true, get: () => null };
  s.chunkAt = () => null; s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.drops = new Map(); s.shots = new Map(); s.snows = new Map(); s.pearls = new Map();
  s.potions = new Map(); s.rockets = new Map(); s.mobs = null; s.jukes = new Map();
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set(); s.crystals = null; s.gen = { biomeAt: () => 1 };
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300;
  s.fallStart = null; s.hurtCd = 0; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set(); s.glowQ = null;
  if (opts.mobsPath) s.mobsPathOverride = opts.mobsPath;
  return s;
}
async function prime(s) {
  if (typeof s.initSimCore === 'function') { try { await s.initSimCore(); } catch {} }
  if (typeof s.initEntityCore === 'function') { try { await s.initEntityCore(); } catch {} }
  if (typeof s.ensureEntityBridge === 'function') { try { s.ensureEntityBridge(); } catch {} }
}
const statsOf = (s) => s.genStats().wasm.entityStats.mobs;

// ---- 1. module contract ----------------------------------------------------
section('shulker module contract');
{
  const h = SHULKER_AI263[69];
  ok('shulker 69 handler with ordered goals', !!h && h.name === 'shulker' && h.goals.join(',') === 'closed_armor,peek_open,shoot_bullet,hurt_teleport,idle_teleport,close', JSON.stringify(h && h.goals));
  ok('handler has defaults/tick/onHurt', typeof h.defaults === 'function' && typeof h.tick === 'function' && typeof h.onHurt === 'function');
}

// ---- 2. live JS path -------------------------------------------------------
section('shulker live JS path');
{
  const s = makeServer({ mobsPath: 'js' });
  await prime(s);
  s.mobs = new Mobs(s);
  const m = s.mobs.spawn(69, 14.5, 50, 8.5); // 6 blocks east of the player
  ok('spawned shulker 69', !!m && m.type === 69);
  ok('spawn max health 30 from real shulker stats', m.maxHealth === 30 && m.health === 30, `${m.maxHealth}/${m.health}`);
  ok('spawn box 1x1 and default closed/uncoloured', m.width === 1 && m.height === 1 && m.aiT === 0 && m.peek === 0 && m.aiState === 0 && m.color === 16 && m.aiVar === 16);
  ok('spawn attach face default 0 and idle timer 600', m.attachFace === 0 && m.aiX === 600);
  const md = mobMetadata263(m);
  ok('spawn metadata: attach face 0, peek 0, colour 16', md[16] === 0 && md[17] === 0 && md[18] === 16, JSON.stringify([md[16], md[17], md[18]]));

  // closed shell armor: 20 armor points = 80% damage reduction
  const hp0 = m.health;
  s.mobs.hurt(m.id, 10, 20, 8.5);
  ok('closed shulker takes 20% damage (10 -> 2)', Math.abs((hp0 - m.health) - 2) < 1e-9, `${hp0} -> ${m.health}`);
  ok('hurt closes shell and arms teleport wind-up 20', m.aiT === 0 && m.aiCd2 === 20);

  // reopen and fire
  for (let i = 0; i < 20; i++) { s.tickN++; s.mobs.tick(); }
  ok('opens after 20 live ticks', m.aiT === 100 && m.aiState === 2 && m.peek === 100, JSON.stringify([m.aiT, m.aiState, m.peek]));
  const shots = [...s.shots.values()].filter((a) => a.owner === m.id);
  ok('fires shulker bullet while open', shots.length === 1, String(shots.length));
  const a = shots[0] || {};
  ok('bullet stats 4 damage, speed 0.5, not from player', a.baseDamage === 4 && Math.abs(Math.hypot(a.vx, a.vz) - 0.5) < 0.01 && a.fromPlayer === false && a.y === 50.5, JSON.stringify(a));

  // open shell takes full damage
  const hp1 = m.health;
  s.mobs.hurt(m.id, 10, 20, 8.5);
  ok('open shulker takes full damage (10 -> 10)', Math.abs((hp1 - m.health) - 10) < 1e-9, `${hp1} -> ${m.health}`);
  ok('hit snaps shell shut + teleport wind-up', m.aiT === 0 && m.peek === 0 && m.aiState === 0 && m.aiCd2 === 20);

  // teleport after 20 ticks; player stays far
  s.pos.x = 60; s.pos.z = 60;
  const x0 = m.x, z0 = m.z;
  for (let i = 0; i < 19; i++) { s.tickN++; s.mobs.tick(); }
  ok('no teleport during wind-up', m.x === x0 && m.z === z0 && m.aiCd2 === 1, JSON.stringify([m.x, m.z, m.aiCd2]));
  s.tickN++; s.mobs.tick();
  ok('teleports when wind-up finishes', m.aiCd2 === 0 && (m.x !== x0 || m.z !== z0), JSON.stringify([m.x, m.z]));
  ok('teleport lands on a solid floor block centre',
    m.y === 50 && Number.isInteger(m.x - 0.5) && Number.isInteger(m.z - 0.5) && (s.getBlock(Math.floor(m.x), 49, Math.floor(m.z)) >> 4) !== 0,
    JSON.stringify([m.x, m.y, m.z]));
  ok('entity_teleport packet sent', s.sent.some((p) => p.name === 'entity_teleport' && p.entityId === m.id && p.x === m.x && p.z === m.z),
    JSON.stringify(s.sent.filter((p) => p.name === 'entity_teleport').slice(-1)));

  // dye colour metadata on a second shulker (move the player back near it)
  s.pos.x = 8.5; s.pos.z = 8.5;
  const m2 = s.mobs.spawn(69, 14.5, 50, 8.5);
  m2.aiVar = 14; m2.color = 14;
  s.tickN++; s.mobs.tick();
  const md2 = mobMetadata263(m2);
  ok('dye colour 14 survives tick and metadata', m2.color === 14 && md2[18] === 14, JSON.stringify([m2.color, md2[18]]));
  ok('peek metadata updates while opening', m2.aiT > 0 && md2[17] === m2.aiT, JSON.stringify([m2.aiT, md2[17]]));
}

// ---- 3. Rust vs JS parity --------------------------------------------------
section('shulker Rust vs JS tick parity');
async function runShulker(path, ticks, hurtAt) {
  const s = makeServer({ mobsPath: path });
  await prime(s);
  s.mobs = new Mobs(s);
  const m = s.mobs.spawn(69, 14.5, 50, 8.5);
  m.persisted = true;
  m.wanderT = 0; m.wx = 0; m.wz = 0; m.vx = 0; m.vy = 0; m.vz = 0;
  for (let i = 0; i < ticks; i++) {
    s.tickN++;
    s.mobs.tick();
    if (hurtAt !== undefined && i === hurtAt) { s.mobs.hurt(m.id, 10, 20, 8.5); s.pos.x = 60; s.pos.z = 60; }
  }
  const mm = s.mobs.list.get(m.id) || null;
  const st = statsOf(s);
  return { s, m: mm, st };
}
{
  const ticks = 24;
  const R = await runShulker(undefined, ticks);
  const J = await runShulker('js', ticks);
  ok('Rust path used every tick, no JS/fallback',
    R.st.calls === ticks && R.st.rust === ticks && R.st.js === 0 && R.st.fallback === 0, JSON.stringify(R.st));
  ok('JS path used every tick, no Rust',
    J.st.calls === ticks && J.st.rust === 0 && J.st.js === ticks && J.st.fallback === 0, JSON.stringify(J.st));
  ok('alive on both paths', !!R.m && !!J.m);
  if (R.m && J.m) {
    const diffs = [];
    for (const k of ['x', 'y', 'z', 'health', 'age', 'aiT', 'peek', 'aiState', 'aiCd', 'aiCd2', 'aiVar', 'aiX', 'color', 'attachFace']) {
      const a = R.m[k] === undefined ? 0 : R.m[k], b = J.m[k] === undefined ? 0 : J.m[k];
      if (!near(a, b)) diffs.push(`${k}: Rust=${a} JS=${b}`);
    }
    ok('peek/bullet state identical Rust vs JS', diffs.length === 0, diffs.join(' | '));
  }
  const rs = R.m ? [...R.s.shots.values()].filter((a) => a.owner === R.m.id) : [];
  const js = J.m ? [...J.s.shots.values()].filter((a) => a.owner === J.m.id) : [];
  ok('both paths fired one bullet', rs.length === 1 && js.length === 1, `${rs.length}/${js.length}`);
  if (rs.length && js.length) {
    ok('bullet parameters identical', near(rs[0].baseDamage, js[0].baseDamage) && near(rs[0].vx, js[0].vx) &&
      near(rs[0].vy, js[0].vy) && near(rs[0].vz, js[0].vz) && near(rs[0].x, js[0].x) && near(rs[0].z, js[0].z), JSON.stringify([rs[0], js[0]]));
  }
}
{
  const ticks = 24, hurtAt = 0;
  const R = await runShulker(undefined, ticks, hurtAt);
  const J = await runShulker('js', ticks, hurtAt);
  ok('hurt scenario: Rust used every tick, no JS/fallback',
    R.st.calls === ticks && R.st.rust === ticks && R.st.js === 0 && R.st.fallback === 0, JSON.stringify(R.st));
  ok('hurt scenario: alive on both paths', !!R.m && !!J.m);
  if (R.m && J.m) {
    const diffs = [];
    for (const k of ['x', 'y', 'z', 'health', 'age', 'aiT', 'peek', 'aiState', 'aiCd', 'aiCd2', 'aiVar', 'aiX', 'color']) {
      const a = R.m[k] === undefined ? 0 : R.m[k], b = J.m[k] === undefined ? 0 : J.m[k];
      if (!near(a, b)) diffs.push(`${k}: Rust=${a} JS=${b}`);
    }
    ok('hurt teleport result identical Rust vs JS', diffs.length === 0, diffs.join(' | '));
    ok('hurt teleport moved the shulker on both paths', (R.m.x !== 14.5 || R.m.z !== 8.5) && (J.m.x !== 14.5 || J.m.z !== 8.5),
      `R(${R.m.x},${R.m.z}) J(${J.m.x},${J.m.z})`);
    ok('both paths sent one teleport packet',
      R.s.sent.filter((p) => p.name === 'entity_teleport' && p.entityId === R.m.id).length === 1 &&
      J.s.sent.filter((p) => p.name === 'entity_teleport' && p.entityId === J.m.id).length === 1);
  }
}

console.log(`shulker263: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
