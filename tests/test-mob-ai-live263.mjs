// Live AI integration checks for all 39 added 26.3 mobs (legacy ids 121..159):
// spawns each mob through the real Mobs class, ticks the live tick() loop and
// checks finite state, per-mob goal handlers and representative state changes.
// Run: node tests/test-mob-ai-live263.mjs
import fs from 'node:fs';
import { Mobs, mobName263 } from '../app/js/local/mobs.js';
import { MOB_AI263 } from '../app/js/local/vanilla26/ai263.js';
import { MOB_STATS263 } from '../app/js/local/vanilla26/mob-stats263.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initEntitiesLive263 } from '../app/js/local/vanilla26/entities-live263.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
const ITEMS = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const BIOMES = load('app/data/mc263-biomes.json');
initBlocks(BLOCKS, SHAPES);
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18: BLOCKS, items18: ITEMS });
initEntitiesLive263({ entities263 });
initBiomes263(BIOMES);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

function makeServer() {
  const floorY = 49;
  const s = {
    blocks: BLOCKS, sent: [], dropLog: [], damageLog: [], fireArrowLog: [],
    getBlock: (x, y, z) => (Math.floor(y) <= floorY ? 1 << 4 : 0),
    setBlock: () => true,
    blockDef: (id) => regBlocks[id] || regBlocks[0] || {},
    chunks: new Map(), key: (cx, cz) => '0:' + cx + ',' + cz,
    difficulty: 2, dim: 0, tickN: 1, time: 18000, raining: false, thundering: false,
    health: 20, food: 20, sat: 5, hurtCd: 0, seed: '42', seedString: '42', nextEid: 10000,
    pos: { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doMobSpawning: false, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null },
    drops: new Map(), shots: new Map(), snows: new Map(), pearls: new Map(), potions: new Map(), rockets: new Map(),
    effects: new Set(), gameMode: 0, stats: {}, achs: new Set(),
    gen: { biomeAt: () => 1 }, mapBiome263: () => -1,
    savedMobs: new Map(), spawners: new Map(),
    game: { username: 'Test', heldSlot: 0, gameMode: 0, assets: { data: { blocks: BLOCKS, items: ITEMS } } },
    isCreative: () => false, noHarm: () => false,
    send: (p) => { s.sent.push(p); },
    syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, addToPlayer() {}, addEffect() {},
    addFx() {}, spawnXp() {}, spawnOrb() {}, onAcquire() {}, onMobKilledByPlayer() {}, closeTrade() {},
    dismountHorse() {}, dismountPig() {}, playSound() {}, sound() {}, sendParticle() {}, spawnParticle() {},
    knockback() {}, explode() {}, worldEvent() {}, syncWeather() {}, timeSet() {},
    spawnDrop(x, y, z, item) { s.dropLog.push(item); return 1; },
    damage(n, cause, atk) { s.damageLog.push({ n, cause, atk }); s.health = Math.max(0, s.health - n); return true; },
    fireArrow(o) { const a = { ...o, id: 70000 + s.fireArrowLog.length }; s.fireArrowLog.push(a); s.shots.set(a.id, a); return a; },
  };
  s.chunks.has = () => true;
  s.chunks.get = () => null;
  s.chunkAt = () => null;
  s.mobs = new Mobs(s);
  return s;
}

const TYPES = Object.keys(MOB_AI263).map(Number).sort((a, b) => a - b);
ok('AI handlers cover all 39 added mobs 121..159', TYPES.length === 39 && TYPES[0] === 121 && TYPES[38] === 159, String(TYPES.length));
ok('MOB_STATS263 covers all 39 added mobs', Object.keys(MOB_STATS263).length === 39);

for (const type of TYPES) {
  const name = mobName263(type);
  const entry = MOB_AI263[type];
  ok(`${name} (${type}) has AI handler with goals`, entry && entry.name === name && Array.isArray(entry.goals) && entry.goals.length >= 2, JSON.stringify(entry && entry.goals));
  ok(`${name} (${type}) has tick handler`, entry && typeof entry.tick === 'function');
  const s = makeServer();
  const mobs = s.mobs;
  const dist = type === 131 ? 2 : 4;
  let m = null, err = null;
  try { m = mobs.spawn(type, 8.5 + dist, 50, 8.5); } catch (e) { err = e; }
  ok(`${name} live spawn`, !!m && !err, err && (err.stack || err.message));
  if (!m) continue;
  const st = MOB_STATS263[type];
  ok(`${name} spawned maxHealth from stats table`, m.maxHealth === st.maxHealth, `${m.maxHealth}/${st.maxHealth}`);
  let tickErr = null;
  try { for (let i = 0; i < 10; i++) { s.tickN++; mobs.tick(); } } catch (e) { tickErr = e; }
  ok(`${name} live tick no throw`, !tickErr, tickErr && (tickErr.stack || tickErr.message));
  ok(`${name} keeps finite state`, Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.z) &&
    Number.isFinite(m.vx) && Number.isFinite(m.vy) && Number.isFinite(m.vz) && Number.isFinite(m.health),
    JSON.stringify([m.x, m.y, m.z, m.vx, m.vy, m.vz, m.health]));
  ok(`${name} ages in live tick`, m.age >= 10 || !mobs.list.has(m.id), String(m.age));
}

// Representative live state transitions through the real tick loop.
{
  const s = makeServer();
  const mobs = s.mobs;
  const breeze = mobs.spawn(126, 12.5, 50, 8.5);
  for (let i = 0; i < 3; i++) { s.tickN++; mobs.tick(); }
  ok('breeze live tick fires a wind charge', s.fireArrowLog.length >= 1 && (breeze.aiCd || 0) > 0, JSON.stringify({ arrows: s.fireArrowLog.length, aiCd: breeze.aiCd }));
}
{
  const s = makeServer();
  const mobs = s.mobs;
  const creak = mobs.spawn(131, 10.5, 50, 8.5);
  s.tickN++; mobs.tick();
  ok('creaking live tick crushes nearby player', (creak.aiCd || 0) > 0 && s.damageLog.some((d) => d.atk === creak.id && d.n === 3), JSON.stringify({ aiCd: creak.aiCd, dmg: s.damageLog }));
}
{
  const s = makeServer();
  const mobs = s.mobs;
  const cube = mobs.spawn(151, 12.5, 50, 8.5);
  cube.onGround = true; cube.vy = 0;
  s.tickN++; mobs.tick();
  ok('sulfur_cube live tick hops', (cube.vy || 0) > 0, String(cube.vy));
}
{
  const s = makeServer();
  const mobs = s.mobs;
  const arm = mobs.spawn(122, 12.5, 50, 8.5);
  const before = arm.health;
  mobs.hurt(arm.id, 2, 8.5, 8.5);
  ok('armadillo hurt hook rolls it up', arm.aiState === 'rolled' || arm.rolled === true || arm.aiState === 'rolling' || (arm.aiCd || 0) > 0,
    JSON.stringify({ aiState: arm.aiState, rolled: arm.rolled, aiCd: arm.aiCd }));
  ok('armadillo took the hit', arm.health < before, `${before}->${arm.health}`);
}

console.log(`mob-ai-live263: ${passed} passed, ${failed} failed`);
if (failed) { console.error(failures.slice(0, 20).join('\n')); process.exit(1); }
