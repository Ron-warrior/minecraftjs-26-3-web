// Full 26.3 Rust-vs-JS entity coverage:
//   * every live mob type (50..69, 90..120) runs on Rust at far loaded-world
//     coordinates with zero JS fallback and keeps the JS tick contract;
//   * stuck arrows and snowball->mob hits on Rust match the JS path;
//   * Rust death events emit real 26.3 loot (cooked pig on burning death).
// Run: node tests/test-entity-full263.mjs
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
  if (cond) { passed++; }
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
function section(name) { console.log('-- ' + name); }

const TYPES = [...Array.from({ length: 20 }, (_, i) => 50 + i), ...Array.from({ length: 31 }, (_, i) => 90 + i)];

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
  s.gameMode = opts.gameMode ?? 0;
  s.difficulty = 2;
  s.dim = 0;
  s.tickN = opts.tickN ?? 1;
  s.time = opts.time ?? 18000;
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
    return Math.floor(y) <= floorY ? (1 << 4) : 0; // stone floor at any x/z (unbounded loaded world)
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
  if (opts.projPath) s.projPathOverride = opts.projPath;
  return s;
}
async function prime(s) {
  if (typeof s.initSimCore === 'function') { try { await s.initSimCore(); } catch {} }
  if (typeof s.initEntityCore === 'function') { try { await s.initEntityCore(); } catch {} }
  if (typeof s.ensureEntityBridge === 'function') { try { s.ensureEntityBridge(); } catch {} }
}
const statsOf = (s) => s.genStats().wasm.entityStats;

// ---- 1. every mob type on Rust at far loaded-world coords, compared to JS ---
section('all mob types Rust vs JS');
{
  const sR = makeServer({ tickN: 1 });
  await prime(sR);
  sR.mobs = new Mobs(sR);
  let badSpawn = [];
  for (const t of TYPES) {
    const x = 60000 + t * 37, z = -45000 + t * 29;
    let m;
    try { m = sR.mobs.spawn(t, x, 50, z); } catch (e) { badSpawn.push(t + ':' + e.message); continue; }
    m.persisted = true;
    m.age = 0;
    m.health = m.health || 20;
  }
  ok('spawned all 51 mob types', sR.mobs.list.size === TYPES.length, `${sR.mobs.list.size} ${badSpawn.join(';')}`);
  const before = new Map([...sR.mobs.list.values()].map((m) => [m.id, { x: m.x, y: m.y, z: m.z, type: m.type }]));
  sR.tickN = 1;
  sR.mobs.tick();
  const stR = statsOf(sR);
  ok('far-world all-type tick used Rust with no JS fallback',
    stR.mobs.calls === 1 && stR.mobs.rust === 1 && stR.mobs.js === 0 && stR.mobs.fallback === 0,
    JSON.stringify(stR.mobs));
  let aliveR = 0, movedFar = 0, stillFar = 0;
  for (const m of sR.mobs.list.values()) {
    const b = before.get(m.id);
    if (!b) continue;
    if (Number.isFinite(m.x) && Number.isFinite(m.y) && Number.isFinite(m.z) && Number.isFinite(m.health)) aliveR++;
    if (Math.abs(m.x - b.x) > 500 || Math.abs(m.z - b.z) > 500) movedFar++;
    if (Math.hypot(m.x - sR.pos.x, m.z - sR.pos.z) > 1000) stillFar++;
  }
  ok('Rust simulated every far loaded mob (no fixed 32x48x32 window)', aliveR === TYPES.length && movedFar <= 2 && stillFar === TYPES.length,
    `alive=${aliveR} movedFar=${movedFar} stillFar=${stillFar}`);
  ok('Rust rows kept original ids/types for all 51 types',
    [...sR.mobs.list.values()].every((m) => before.has(m.id) && before.get(m.id).type === m.type));

  // JS reference path with the same roster shape.
  const sJ = makeServer({ tickN: 1, mobsPath: 'js' });
  await prime(sJ);
  sJ.mobs = new Mobs(sJ);
  for (const t of TYPES) {
    const x = 60000 + t * 37, z = -45000 + t * 29;
    const m = sJ.mobs.spawn(t, x, 50, z);
    m.persisted = true;
    m.age = 0;
    m.health = m.health || 20;
  }
  sJ.tickN = 1;
  sJ.mobs.tick();
  const stJ = statsOf(sJ);
  ok('forced JS reference path counted js and no rust',
    stJ.mobs.rust === 0 && stJ.mobs.js === 1 && stJ.mobs.fallback === 0, JSON.stringify(stJ.mobs));
  let contractOk = true;
  for (const t of TYPES) {
    const rM = [...sR.mobs.list.values()].find((m) => m.type === t);
    const jM = [...sJ.mobs.list.values()].find((m) => m.type === t);
    if (!rM || !jM) { contractOk = false; failures.push(`mob type ${t} missing on one path`); continue; }
    const same = rM.id > 0 && rM.age === jM.age && Number.isFinite(rM.health) && Number.isFinite(jM.health)
      && Math.abs(rM.x - jM.x) < 6 && Math.abs(rM.y - jM.y) < 6 && Math.abs(rM.z - jM.z) < 6;
    if (!same) {
      contractOk = false;
      failures.push(`mob type ${t} Rust(${rM.age},${rM.x.toFixed(2)},${rM.y.toFixed(2)},${rM.health}) vs JS(${jM.age},${jM.x.toFixed(2)},${jM.y.toFixed(2)},${jM.health})`);
    }
  }
  ok('Rust vs JS contract agrees for every mob type (age, finite pose/health, near spawn)', contractOk, failures.slice(-3).join(' | '));
}

// ---- 2. stuck arrows on Rust vs JS -----------------------------------------
section('stuck arrows Rust vs JS');
{
  async function runStuck(path, pickup, far = false) {
    const s = makeServer({ tickN: 5, projPath: path });
    await prime(s);
    const arrow = {
      id: 7001, x: pickup ? 8.5 : (far ? 60000.5 : 30.5), y: pickup ? 50.2 : 50.5, z: pickup ? 8.5 : (far ? -45000.5 : 30.5),
      vx: 0, vy: 0, vz: 0, age: 42, baseDamage: 4, punch: 0, flame: 0, bane: 0, crit: false,
      fromPlayer: true, owner: null, creative: false, potion: null, spectral: false, slow: false,
      item: { id: 262, count: 1, damage: 0, nbt: null }, stuck: true, stuckAge: 10,
    };
    s.shots.set(arrow.id, arrow);
    s.ai = new Set();
    s.tickN = 5;
    for (let i = 0; i < 3; i++) { s.tickN++; s.shotsTick(); }
    const after = s.shots.get(arrow.id) || null;
    return { s, after, stats: statsOf(s) };
  }
  const r = await runStuck('auto', false);
  const j = await runStuck('js', false);
  ok('stuck arrow ticks on Rust path', r.stats.proj.rust >= 3 && r.stats.proj.js === 0 && r.stats.proj.fallback === 0, JSON.stringify(r.stats.proj));
  ok('stuck arrow JS reference ticks on JS path', j.stats.proj.js >= 3 && j.stats.proj.rust === 0, JSON.stringify(j.stats.proj));
  ok('stuck arrow lifetime matches Rust vs JS',
    !!r.after && !!j.after && r.after.stuckAge === j.after.stuckAge && r.after.x === j.after.x && r.after.y === j.after.y && r.after.z === j.after.z,
    `Rust ${JSON.stringify(r.after && { a: r.after.stuckAge, x: r.after.x })} JS ${JSON.stringify(j.after && { a: j.after.stuckAge, x: j.after.x })}`);
  // Pickup near the player.
  const rp = await runStuck('auto', true);
  const jp = await runStuck('js', true);
  ok('stuck arrow pickup ticks on Rust path', rp.stats.proj.rust >= 1 && rp.stats.proj.fallback === 0, JSON.stringify(rp.stats.proj));
  ok('stuck arrow pickup removes arrow on both paths',
    !rp.s.shots.has(7001) && !jp.s.shots.has(7001),
    `Rust has=${rp.s.shots.has(7001)} JS has=${jp.s.shots.has(7001)}`);
  const rf = await runStuck('auto', false, true);
  const jf = await runStuck('js', false, true);
  ok('far stuck arrow uses paged Rust world with no fallback', rf.stats.proj.rust >= 3 && rf.stats.proj.fallback === 0 && !!rf.after && rf.after.stuckAge === 13, JSON.stringify({ st: rf.stats.proj, after: rf.after && rf.after.stuckAge }));
  ok('far stuck arrow lifetime matches Rust vs JS', !!rf.after && !!jf.after && rf.after.stuckAge === jf.after.stuckAge && rf.after.x === jf.after.x && rf.after.z === jf.after.z,
    `Rust ${JSON.stringify(rf.after && { a: rf.after.stuckAge, x: rf.after.x })} JS ${JSON.stringify(jf.after && { a: jf.after.stuckAge, x: jf.after.x })}`);
}

// ---- 3. snowballs hitting mobs on Rust vs JS --------------------------------
section('snowball mob hit Rust vs JS');
{
  async function runSnow(path) {
    const s = makeServer({ tickN: 10, projPath: path });
    await prime(s);
    s.mobs = new Mobs(s);
    const pig = s.mobs.spawn(61, 12.5, 50, 8.5); // blaze: snowball deals 3 damage
    pig.persisted = true;
    pig.health = 20;
    const before = pig.health;
    s.snows.set(8001, { x: 13.2, y: 50.5, z: 8.5, vx: -0.25, vy: -0.05, vz: 0, age: 0, kind: 'snow', owner: 1 });
    s.tickN = 10;
    let hit = false;
    for (let i = 0; i < 20 && s.snows.has(8001); i++) { s.tickN++; s.snowsTick(); }
    const dt = s.mobs.list.get(pig.id);
    return { s, hit: !s.snows.has(8001), health: dt ? dt.health : null, x: dt ? dt.x : null, before, stats: statsOf(s) };
  }
  const r = await runSnow('auto');
  const j = await runSnow('js');
  ok('snowball hit ran on Rust path', r.stats.proj.rust > 0 && r.stats.proj.js === 0 && r.stats.proj.fallback === 0, JSON.stringify(r.stats.proj));
  ok('snowball hit JS reference ran on JS path', j.stats.proj.js > 0 && j.stats.proj.rust === 0, JSON.stringify(j.stats.proj));
  ok('snowball removed and blaze damaged on both paths', r.hit && j.hit && r.health < r.before && j.health < j.before,
    `Rust hit=${r.hit} hp=${r.health} JS hit=${j.hit} hp=${j.health}`);
  ok('snowball mob damage amount matches Rust vs JS', r.health === j.health, `Rust ${r.health} JS ${j.health}`);
  // Far/paged snowball hit is also on Rust with no fallback.
  const sf = makeServer({ tickN: 10 });
  await prime(sf);
  sf.mobs = new Mobs(sf);
  const bf = sf.mobs.spawn(61, 60012.5, 50, -45008.5); bf.persisted = true; bf.health = 20;
  sf.snows.set(8002, { x: 60013.2, y: 50.5, z: -45008.5, vx: -0.25, vy: -0.05, vz: 0, age: 0, kind: 'snow', owner: 1 });
  sf.tickN = 10;
  for (let i = 0; i < 20 && sf.snows.has(8002); i++) { sf.tickN++; sf.snowsTick(); }
  const stf = statsOf(sf).proj;
  ok('far/paged snowball hit uses Rust with no fallback and damages blaze', stf.rust > 0 && stf.js === 0 && stf.fallback === 0 && sf.mobs.list.get(bf.id).health === 17, JSON.stringify({ st: stf, hp: sf.mobs.list.get(bf.id).health }));
}

// ---- 4. Rust death loot event on burning pig (26.3 furnace_smelt) -----------
section('Rust death loot');
{
  const s = makeServer({ tickN: 20 });
  await prime(s);
  s.mobs = new Mobs(s);
  const pig = s.mobs.spawn(90, 12.5, 50, 8.5);
  pig.persisted = true;
  pig.health = 0.5;
  pig.burnT = 0;
  const drops = [];
  const origSpawnDrop = s.spawnDrop ? s.spawnDrop.bind(s) : null;
  s.spawnDrop = (x, y, z, item) => { drops.push({ x, y, z, item }); if (origSpawnDrop) origSpawnDrop(x, y, z, item); };
  // Put pig on fire and let the Rust burn tick kill it; tickN multiple of 20.
  pig.burnT = 1;
  pig.health = 0.5;
  s.tickN = 20;
  s.mobs.tick();
  const st = statsOf(s);
  ok('burning pig tick used Rust mob path', st.mobs.rust === 1 && st.mobs.fallback === 0, JSON.stringify(st.mobs));
  const cooked = drops.some((d) => d.item && d.item.id === 320 && d.item.count > 0);
  const raw = drops.some((d) => d.item && d.item.id === 319);
  ok('Rust death loot emits cooked porkchop (raw never) for burning pig', cooked && !raw,
    JSON.stringify(drops.map((d) => d.item && { id: d.item.id, n: d.item.count, dmg: d.item.damage })));
}

// ---- 5. special mob behaviours actually run on the Rust path ----------------
section('special mob behaviours on Rust');
{
  const s = makeServer({ tickN: 1 });
  await prime(s);
  s.mobs = new Mobs(s);
  async function scenario(type, x, y, z, ticks, setup) {
    s.mobs.list.clear(); s.shots.clear(); s.mobs.fireballs.clear(); s.sent = [];
    const kinds = new Set();
    const orig = s.mobs._applyRustMobEvent.bind(s.mobs);
    s.mobs._applyRustMobEvent = (ev) => { if (ev && ev.length) kinds.add(ev[0] | 0); try { orig(ev); } catch {} };
    const m = s.mobs.spawn(type, x, y, z);
    m.persisted = true;
    if (setup) setup(m);
    s.tickN = 1;
    let err = null;
    try { for (let t = 0; t < ticks; t++) { s.tickN++; s.mobs.tick(); } } catch (e) { err = e.message; }
    s.mobs._applyRustMobEvent = orig;
    return { kinds, listSize: s.mobs.list.size, shots: s.shots.size, fireballs: s.mobs.fireballs.size, potions: s.potions.size, snows: s.snows.size, sent: s.sent, err };
  }
  const cr = await scenario(50, 10.5, 50, 8.5, 60);
  ok('creeper fuse/explosion runs in Rust (event 5, mob gone)', cr.kinds.has(5) && cr.listSize === 0 && !cr.err, JSON.stringify(cr));
  const sk = await scenario(51, 16.5, 50, 8.5, 80);
  ok('skeleton bow shot runs in Rust (event 4 -> arrow spawned)', sk.kinds.has(4) && sk.shots > 0 && !sk.err, JSON.stringify(sk));
  const gh = await scenario(56, 28.5, 55, 8.5, 120);
  ok('ghast fireball runs in Rust (event 12)', gh.kinds.has(12) && !gh.err, JSON.stringify(gh));
  const bl = await scenario(61, 16.5, 50, 8.5, 80);
  ok('blaze burst fireball runs in Rust (post-tick event 12)', bl.kinds.has(12) && !bl.err, JSON.stringify(bl));
  const wi = await scenario(66, 16.5, 50, 8.5, 6);
  ok('witch potion throw spawns a splash potion entity', wi.kinds.has(15) && wi.potions > 0 && wi.sent.some((p) => p.name === 'spawn_entity' && p.type === 73) && !wi.err, JSON.stringify({ kinds: [...wi.kinds], potions: wi.potions, err: wi.err }));
  const en = await scenario(58, 20.5, 50, 12.5, 120, (m) => { m.anger = 100; });
  ok('enderman teleport runs in Rust (event 13)', en.kinds.has(13) && !en.err, JSON.stringify(en));
  const sl = await scenario(55, 12.5, 50, 12.5, 3, (m) => { m.size = 2; m.health = 0; });
  ok('slime size split runs in Rust (children spawned with 26.3 size metadata at index 18)', sl.listSize >= 2 && sl.sent.some((p) => (p.name === 'spawn_entity_living' || p.name === 'entity_metadata') && p.metadata && p.metadata[18] === 1) && sl.sent.some((p) => p.name === 'update_attributes' && p.properties && p.properties.some((q) => q.key === 'generic.maxHealth' && q.value === 1)) && !sl.err, JSON.stringify({ listSize: sl.listSize, err: sl.err }));
  // Snow golem fires a snowball (event 12 kind 3) into s.snows.
  s.mobs.list.clear(); s.snows.clear(); s.sent = [];
  const sg = s.mobs.spawn(97, 12.5, 50, 8.5); sg.persisted = true;
  const zo = s.mobs.spawn(54, 17.5, 50, 8.5); zo.persisted = true;
  s.tickN = 1;
  let sgErr = null;
  try { for (let t = 0; t < 5; t++) { s.tickN++; s.mobs.tick(); } } catch (e) { sgErr = e.message; }
  ok('snow golem snowball uses snow entity type 61', s.snows.size > 0 && s.sent.some((p) => p.name === 'spawn_entity' && p.type === 61) && !sgErr, JSON.stringify({ snows: s.snows.size, err: sgErr }));
  // Despawned far cows are removed without death drops/XP.
  s.mobs.list.clear(); s.drops.clear(); s.sent = [];
  const far = s.mobs.spawn(92, 500.5, 50, 8.5); far.persisted = false;
  s.tickN = 100;
  s.mobs.tick();
  ok('far despawn removes the mob without loot drops', !s.mobs.list.has(far.id) && s.drops.size === 0, `alive=${s.mobs.list.has(far.id)} drops=${s.drops.size}`);

  // Nearby pickup with a non-empty inventory stays on Rust (no JS distance fallback).
  const sd = makeServer({ tickN: 10 });
  await prime(sd);
  sd.sinv.main[0] = { id: 3, count: 1, damage: 0, nbt: null };
  sd.drops.set(9001, { x: 8.5, y: 50, z: 8.5, vx: 0, vy: 0, vz: 0, item: { id: 3, count: 2, damage: 0, nbt: null }, age: 11 });
  sd.tickN = 10;
  sd.dropsTick();
  const std = statsOf(sd).items;
  ok('near drop pickup with non-empty inventory uses Rust and merges stack', std.rust >= 1 && std.js === 0 && std.fallback === 0 && !sd.drops.has(9001) && sd.sinv.main[0].count === 3, JSON.stringify({ st: std, count: sd.sinv.main[0].count, has: sd.drops.has(9001) }));
}

console.log(`entity-full263: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
