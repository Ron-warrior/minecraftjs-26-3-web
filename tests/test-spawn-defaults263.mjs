// Spawn eggs + default mob state for the 39 added 26.3 mobs: every base egg
// damage id and named egg row resolves to the right legacy mob type, spawning
// gives the stats-table maxHealth/size and the AI handler's default state.
// Run: node tests/test-spawn-defaults263.mjs
import fs from 'node:fs';
import { Mobs, mobName263 } from '../app/js/local/mobs.js';
import { MOB_AI263 } from '../app/js/local/vanilla26/ai263.js';
import { MOB_STATS263 } from '../app/js/local/vanilla26/mob-stats263.js';
import {
  legacyTypeForEggItem, spawnEggItemNameForLegacy, namedEggRowForLegacy, NAMED_SPAWN_EGG_ROWS,
} from '../app/js/lib/spawn-eggs263.js';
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
initBlocks(BLOCKS, SHAPES);
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18: BLOCKS, items18: ITEMS });
initEntitiesLive263({ entities263 });
initBiomes263(load('app/data/mc263-biomes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

function makeServer() {
  const s = {
    blocks: BLOCKS, sent: [], difficulty: 2, dim: 0, tickN: 1, time: 6000, health: 20, seed: '42', seedString: '42', nextEid: 10000,
    pos: { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doMobSpawning: false, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null },
    drops: new Map(), shots: new Map(), effects: new Set(), stats: {}, achs: new Set(), savedMobs: new Map(),
    gen: { biomeAt: () => 1 }, mapBiome263: () => -1,
    game: { username: 'Test', heldSlot: 0, gameMode: 0, assets: { data: { blocks: BLOCKS, items: ITEMS } } },
    isCreative: () => false, noHarm: () => false,
    getBlock: (x, y, z) => (Math.floor(y) <= 49 ? 1 << 4 : 0),
    setBlock: () => true, blockDef: (id) => regBlocks[id] || regBlocks[0] || {},
    chunks: new Map(), key: (cx, cz) => '0:' + cx + ',' + cz,
    send: (p) => { s.sent.push(p); },
    syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, addToPlayer() {}, addEffect() {}, addFx() {}, spawnXp() {},
    spawnOrb() {}, onAcquire() {}, onMobKilledByPlayer() {}, closeTrade() {}, dismountHorse() {}, dismountPig() {},
    playSound() {}, sound() {}, sendParticle() {}, spawnParticle() {}, knockback() {}, explode() {}, worldEvent() {},
    spawnDrop: () => 1, damage: () => true, fireArrow: () => ({}), isStairs: () => false,
  };
  s.chunks.has = () => true; s.chunks.get = () => null; s.chunkAt = () => null;
  s.mobs = new Mobs(s);
  return s;
}

const TYPES = Object.keys(MOB_AI263).map(Number).sort((a, b) => a - b);
const NAMED = Object.entries(NAMED_SPAWN_EGG_ROWS);
ok('88 named spawn egg rows unchanged', NAMED.length === 88, String(NAMED.length));

for (const type of TYPES) {
  const name = mobName263(type);
  const st = MOB_STATS263[type];
  // Base spawn egg 383:<legacy type> and the named egg row both resolve.
  ok(`${name} base egg 383:${type} -> type`, legacyTypeForEggItem(383, type) === type, String(legacyTypeForEggItem(383, type)));
  if (type === 139) {
    ok('illusioner has no named egg row but base egg works', spawnEggItemNameForLegacy(type) === null && namedEggRowForLegacy(type) === null);
  } else {
    const egg = spawnEggItemNameForLegacy(type);
    const row = namedEggRowForLegacy(type);
    ok(`${name} named egg ${name}_spawn_egg exists`, egg === name + '_spawn_egg' && !!row && row.egg === name + '_spawn_egg' && legacyTypeForEggItem(row.rowId, 0) === type, `${egg}/${row && row.rowId}`);
  }
  // Spawn through the shared spawner (spawn eggs route here).
  const s = makeServer();
  const mobs = s.mobs;
  let m = null, err = null;
  try { m = mobs.spawnByType(type, 8.5 + 5, 50, 8.5); } catch (e) { err = e; }
  ok(`${name} egg spawn works`, !!m && !err, err && (err.stack || err.message));
  if (!m) continue;
  ok(`${name} spawned as the right mob type`, m.type === type, String(m.type));
  const spawnPkt = s.sent.find((p) => p && p.name === 'spawn_entity_living' && p.entityId === m.id);
  ok(`${name} spawn packet sends type ${type}`, !!spawnPkt && spawnPkt.type === type, JSON.stringify(spawnPkt && spawnPkt.type));
  ok(`${name} maxHealth matches stats table`, m.maxHealth === st.maxHealth && m.health === st.maxHealth, `${m.health}/${m.maxHealth}/${st.maxHealth}`);
  ok(`${name} size matches stats table`, m.width === st.width && m.height === st.height, `${m.width}x${m.height} vs ${st.width}x${st.height}`);
  const hpAttr = s.sent.find((p) => p && p.name === 'update_attributes' && p.entityId === m.id);
  ok(`${name} maxHealth attribute packet matches stats`, !!hpAttr && hpAttr.properties && hpAttr.properties[0] && hpAttr.properties[0].value === st.maxHealth);
  // Default AI state: every default key the handler sets must match the spawned mob.
  const h = MOB_AI263[type];
  if (h && typeof h.defaults === 'function') {
    const probe = { x: m.x, y: m.y, z: m.z, type: m.type, width: m.width, height: m.height, health: m.maxHealth, age: 0 };
    const RANDOM_KEYS = new Set(['frogVariant', 'striderCold', 'catType', 'pandaVariant', 'axolotlVariant', 'llamaCoat', 'foxType', 'horseType', 'rabbitType', 'fleece', 'tradeSeed', 'variant', 'prof', 'pandaT', 'sneezeCd', 'sniffT', 'digCd', 'grazeT', 'despawnT', 'wanderT', 'sndAmbientT']);
    try { h.defaults(probe, mobs); } catch (e) { ok(`${name} defaults probe runs`, false, e.message); }
    const bad = [];
    for (const [k, v] of Object.entries(probe)) {
      if (v === undefined || RANDOM_KEYS.has(k) || k.startsWith('home')) continue;
      if (v === null || typeof v === 'object') {
        if (v === null && m[k] !== null && m[k] !== undefined) bad.push(`${k}=${JSON.stringify(m[k])} want null`);
        continue;
      }
      if (m[k] !== v) bad.push(`${k}=${JSON.stringify(m[k])} want ${JSON.stringify(v)}`);
    }
    ok(`${name} spawn default state matches AI defaults`, bad.length === 0, bad.slice(0, 4).join(', '));
  }
}

// Explicit default-state checks for key mobs (right default state from eggs).
{
  const s = makeServer();
  const mobs = s.mobs;
  const checks = [
    [122, (m) => m.rolled === false && m.aiState === 'idle'],
    [126, (m) => m.aiCd === 0 && m.leapCd === 0],
    [127, (m) => m.sitting === false && m.seat2 === null],
    [131, (m) => m.aiCd === 0],
    [134, (m) => m.aiState === 'idle' && Number.isInteger(m.frogVariant) && m.frogVariant >= 0 && m.frogVariant <= 2],
    [135, (m) => m.aiState === 'float'],
    [137, (m) => m.horns === true && m.ramCd === 0],
    [141, (m) => m.aiState === 'swim'],
    [149, (m) => m.aiState === 'idle' && m.digCd > 0],
    [150, (m) => m.coldCd === 0 && (m.striderCold === 0 || m.striderCold === 1)],
    [155, (m) => m.aiAnger === 0 && m.aiCd === 0],
    [159, (m) => m.cureT === 0],
  ];
  for (const [type, pred] of checks) {
    const m = mobs.spawn(type, 12.5, 50, 8.5);
    const name = mobName263(type);
    ok(`${name} egg default state explicit`, pred(m), JSON.stringify({ aiState: m.aiState, aiCd: m.aiCd, rolled: m.rolled, sitting: m.sitting, horns: m.horns, aiAnger: m.aiAnger, coldCd: m.coldCd, frogVariant: m.frogVariant }));
    mobs.remove(m.id, true);
  }
}

console.log(`spawn-defaults263: ${passed} passed, ${failed} failed`);
if (failed) { console.error(failures.slice(0, 20).join('\n')); process.exit(1); }
