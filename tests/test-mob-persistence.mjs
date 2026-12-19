// Mob persistence + Fortune/Silk Touch drops (docs/parity.md priority 1-2).
// Run: node tests/test-mob-persistence.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';

const blocks18 = JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
const items18 = JSON.parse(fs.readFileSync(new URL('../app/data/items.json', import.meta.url), 'utf8'));
const SPRUCE_LEAVES_ITEM = items18.find((r) => r.name === 'spruce_leaves' && r.legacyBlockId !== undefined).id;
const DIAMOND_ITEM = items18.find((r) => r.name === 'diamond').id;

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);

// ---- harness ---------------------------------------------------------------
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.blocks = blocks18;
  s.itemsData = items18;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 10; s.sat = 0;
  s.fx = new Map();
  s.hurtCd = 0; s.blockT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.rules = { keepInventory: false, showDeathMessages: true, doMobSpawning: true };
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.fallStart = null; s.tickN = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300; s.regenT = 0; s.starveT = 0;
  s.raining = false; s.thundering = false; s.sneaking = false;
  s.drops = new Map(); s.pearls = new Map(); s.nextEid = 1000;
  s.score = null; s.stats = {}; s.achs = new Set();
  s._smeltXp = 0; s.wb = { damage: 0, buffer: 5 };
  s.dim = 0; s.seed = '42'; s.seedString = '42';
  s.chunks = new Map(); s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.ridingHorse = -1; s.ridingPig = -1; s.time = 1000;
  s.isCreative = () => false;
  s.markDirty = () => {};
  s.syncInventory = () => {};
  s.stat = () => {}; s.onAcquire = () => {}; s.achUnlock = () => {};
  s.spawnDrop = (x, y, z, item, motion) => {
    const id = s.nextEid++;
    s.drops.set(id, { x, y, z, vx: 0, vy: 0.25, vz: 0, item: { ...item }, age: 0 });
    return id;
  };
  s._blocks = new Map();
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.isOpaqueCube = () => false;
  s.anvilEnchPairs = (it) => {
    if (!it || !it.nbt || !it.nbt.ench) return [];
    return it.nbt.ench.map((e) => [e.id, e.lvl]);
  };
  s.mobs = null;
  return s;
}
const st = (id, meta = 0) => (id << 4) | meta;
const tool = (id, ench) => ({ id, count: 1, damage: 0, nbt: ench ? { ench } : null });

// ---- 1. tamed named hurt wolf + equipped horse round trip ----------------—
{
  const s = mkServer();
  const mobs = new Mobs(s);
  s.mobs = mobs;
  const w = mobs.spawnWolf(10.5, 64, 20.5);
  mobs.tameWolf(w);
  w.customName = 'Buddy'; w.name = 'Buddy'; w.nameVisible = false;
  w.health = 7.5; w.sitting = true; w.collar = 11;
  w.effects = new Map([[1, { duration: 600, amplifier: 1 }]]);
  w.leashHolder = 1;
  const packed = mobs.packMob(w);
  // JSON round trip (the save is JSON in IndexedDB)
  const round = JSON.parse(JSON.stringify(packed));
  const back = mobs.restoreMob(round);
  eq(back.uuid, w.uuid, 'wolf UUID survives round trip');
  eq(back.type, 95, 'wolf type');
  assert(back.health === 7.5, 'wolf health identical (7.5)');
  assert(back.tame === true && back.x === 10.5 && back.z === 20.5, 'wolf tame + pos');
  assert(back.sitting === true, 'wolf sitting state');
  assert(back.customName === 'Buddy' && back.nameVisible === false, 'wolf custom name + visibility');
  assert(back.owner === 'Test', 'wolf owner stamped at tame');
  assert(back.collar === 11, 'wolf collar colour');
  assert(back.effects && back.effects.get(1).duration === 600 && back.effects.get(1).amplifier === 1, 'wolf potion effect + duration');
  assert(back.leashHolder === 1, 'wolf leash holder');
  assert(back.persisted === true, 'wolf persisted flag');
  // metadata packets went out with name/visibility
  const meta2 = s.sent.filter((p) => p.name === 'entity_metadata' && p.metadata && 2 in p.metadata);
  assert(meta2.length >= 1 && meta2[meta2.length - 1].metadata[2] === 'Buddy', 'wolf name metadata sent');
}
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  const h = mobs.spawnHorse(1.5, 64, 2.5, 0);
  h.tame = true; h.persisted = true; h.saddled = true; h.armor = 3;
  h.slots = [{ id: 328, count: 1, damage: 0, nbt: null }, { id: 313, count: 1, damage: 2, nbt: null }];
  h.health = 13; const packed = JSON.parse(JSON.stringify(mobs.packMob(h)));
  const back = mobs.restoreMob(packed);
  assert(back.tame && back.saddled && back.armor === 3, 'horse tame/saddle/armor');
  eq(back.slots, h.slots, 'horse equipment slots identical');
  assert(back.maxHp === h.maxHp, 'horse maxHp identical');
}
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  const sl = mobs.spawnSlime(0.5, 64, 0.5, 4);
  const back = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob(sl))));
  assert(back.size === 4 && back.health === 16, 'slime size + squared health');
  const sh = mobs.spawn(91, 3.5, 64, 3.5); sh.fleece = 12; sh.sheared = true;
  const back2 = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob(sh))));
  assert(back2.fleece === 12 && back2.sheared === true, 'sheep fleece colour + sheared');
  const v = mobs.spawnVillager(5.5, 64, 5.5); v.prof = 3; v.tradeSeed = -123456;
  const back3 = mobs.restoreMob(JSON.parse(JSON.stringify(mobs.packMob(v))));
  assert(back3.prof === 3 && back3.tradeSeed === -123456, 'villager profession + trade seed');
}
// chunk-stream restore: no duplicates
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  mobs.savedMobs = new Map([[0, [
    { uuid: ['1', '2'], type: 95, x: 8.5, y: 64, z: 8.5, health: 20, tame: true, sitting: true, persisting: true, persisted: true },
    { uuid: ['3', '4'], type: 90, x: 400.5, y: 64, z: 400.5, health: 10 },
  ]]]);
  const first = mobs.pendingMobsInChunk(0, 0, 0);
  assert(first.length === 1, 'one pending mob in chunk 0,0 (pig stays queued)');
  const again = mobs.pendingMobsInChunk(0, 0, 0);
  assert(again.length === 0, 'second stream of same chunk restores nothing (no dupes)');
  const pig = mobs.pendingMobsInChunk(25, 25, 0);
  assert(pig.length === 1, 'far mob still queued for its own chunk');
}
// despawn guards: chunk residency + persistent flags
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  s.chunks.set('0:0,0', {});
  s.gen = { biomeAt: () => 1 };
  const far = mobs.spawn(90, 500.5, 64, 500.5); // pig, chunk not loaded
  const strayFar = mobs.spawn(95, 500.5, 64, 501.5); strayFar.tame = true; strayFar.sitting = true;
  // one tick: ages, culls etc. The far pig must survive (asleep chunk).
  s.rules.doMobSpawning = false;
  mobs.tick();
  assert(mobs.list.has(far.id), 'far pig in unloaded chunk is not despawned');
  assert(mobs.list.has(strayFar.id), 'far tamed wolf is not despawned');
}

// ---- 2. server pack/unpack: mobs + drops + pearls -------------------------
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  const w = mobs.spawnWolf(10.5, 64, 20.5); mobs.tameWolf(w);
  w.customName = 'Buddy'; w.health = 9;
  s.drops.set(5000, { x: 1.5, y: 65, z: 2.5, vx: 0, vy: 0, vz: 0, age: 42, item: { id: 264, count: 3, damage: 0, nbt: null } });
  s.pearls.set(5001, { x: 3, y: 70, z: 3, vx: 0.5, vy: 0.2, vz: 0, age: 7 });
  const packed = s.packDimState(s);
  assert(Array.isArray(packed.mobs) && packed.mobs.length === 1, 'packDimState carries live mobs');
  assert(packed.mobs[0].name === 'Buddy' && packed.mobs[0].health === 9, 'packed mob name + health');
  assert(packed.drops.length === 1 && packed.drops[0].item.id === 264 && packed.drops[0].id === 5000, 'packed ground drop keeps id + item');
  assert(packed.pearls.length === 1 && packed.pearls[0].age === 7, 'packed pearl in flight');
  const un = s.unpackDimState(packed);
  assert(un.savedMobs[0].type === 95 && un.savedDrops[0].id === 5000 && un.savedPearls[0].vy === 0.2, 'unpackDimState restores saved lists');
}

// ---- 3. Fortune / Silk Touch / shears ------------------------------------
const R = (vals) => { let i = 0; return (n) => (vals[i++] ?? 0) % n; };
function dropsOf(id, meta, t, rand) {
  const s = mkServer();
  return s.dropsForBlock(id, meta, t, rand || ((n) => 0));
}
const F1 = tool(257, [{ id: 35, lvl: 1 }]), F2 = tool(257, [{ id: 35, lvl: 2 }]), F3 = tool(257, [{ id: 35, lvl: 3 }]);
const SILK = tool(257, [{ id: 33, lvl: 1 }]);
const PLAIN = tool(257, null);
const SHEARS = tool(359, null);

// base drops (no enchants): each ore drops its vanilla base
for (const [bid, item, lo, hi] of [
  [16, 263, 1, 1], [56, 264, 1, 1], [129, 388, 1, 1], [153, 406, 1, 1],
  [21, 351, 4, 8], [73, 331, 4, 5], [82, 337, 4, 4], [89, 348, 2, 4],
  [103, 360, 3, 7], [47, 340, 3, 3],
]) {
  const d = dropsOf(bid, 0, PLAIN, (n) => 0);
  assert(d.length === 1 && d[0].id === item && d[0].count >= lo && d[0].count <= hi, `block ${bid} base drop item ${item} in [${lo},${hi}] (got ${JSON.stringify(d)})`);
}
// lapis damage 4, redstone counts
{
  const d = dropsOf(21, 0, PLAIN, (n) => 0);
  assert(d[0].damage === 4, 'lapis dye meta 4');
}
// Fortune multiplier range: every level of every ore stays in [base, base*(f+1)]
for (const [bid, baseLo, baseHi] of [[16, 1, 1], [56, 1, 1], [129, 1, 1], [153, 1, 1], [21, 4, 8], [73, 4, 5]]) {
  for (const [t, f] of [[F1, 1], [F2, 2], [F3, 3]]) {
    for (let trial = 0; trial < 40; trial++) {
      let seed = trial * 7919 + f;
      const d = dropsOf(bid, 0, t, (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; });
      const ok = d.length === 1 && d[0].count >= baseLo && d[0].count <= baseHi * (f + 1);
      if (!ok) { assert(false, `fortune ${f} block ${bid} out of range: ${JSON.stringify(d)}`); break; }
      if (trial === 39) assert(true, `fortune ${f} block ${bid} counts within [${baseLo}, ${baseHi * (f + 1)}] over 40 rolls`);
    }
  }
}
// Fortune never reduces a base; F3 can exceed base (multiplier > 1 exists)
{
  let sawMore = false;
  for (let k = 0; k < 200 && !sawMore; k++) {
    let seed = 97 + k * 131;
    const d = dropsOf(56, 0, F3, (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; });
    if (d[0] && d[0].count > 1) sawMore = true;
  }
  assert(sawMore, 'Fortune III diamond sometimes drops more than 1');
}
// Silk Touch: block itself
for (const [bid, want] of [[20, 20], [79, 79], [47, 47], [103, 103], [130, 130], [1, 1], [2, 2], [74, 73], [16, 16], [56, 56]]) {
  const d = dropsOf(bid, 0, SILK, (n) => 0);
  assert(d.length === 1 && d[0].id === want && d[0].count === 1, `silk touch block ${bid} -> ${want} (got ${JSON.stringify(d)})`);
}
// no-silk glass/ice drop nothing; ender chest drops 8 obsidian
assert(dropsOf(20, 0, PLAIN).length === 0, 'glass without silk drops nothing');
assert(dropsOf(79, 0, PLAIN).length === 0, 'ice without silk drops nothing');
{ const d = dropsOf(130, 0, PLAIN); assert(d[0].id === 49 && d[0].count === 8, 'ender chest without silk -> 8 obsidian'); }
// shears: leaves + vine; plain hand on vine drops nothing
assert(dropsOf(18, 2, SHEARS)[0].id === 18, 'shears on leaves drop leaves');
assert(dropsOf(106, 0, SHEARS)[0].id === 106, 'shears on vine drop vine');
assert(dropsOf(106, 0, PLAIN).length === 0, 'vine by hand drops nothing');
// gravel flint odds rise with fortune (statistical, seeded)
{
  const flintRate = (t) => {
    let seed = 12345, hits = 0;
    for (let i = 0; i < 2000; i++) {
      const d = dropsOf(13, 0, t, (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return n === 100000 ? seed % 100000 : seed % n; });
      if (d[0] && d[0].id === 318) hits++;
    }
    return hits / 2000;
  };
  assert(flintRate(PLAIN) < 0.2, 'gravel flint ~10% without fortune');
  assert(flintRate(F3) > 0.25, 'gravel flint rises with Fortune III');
}
// glass by explosion path (null tool): nothing, not the held pick's silk
{
  const d = dropsOf(20, 0, null);
  assert(d.length === 0, 'null tool (blast) glass drops nothing');
}
// dropForBlock end-to-end spawns exactly the table rows (leaves species)
{
  const s = mkServer();
  s.game = { username: 'T', heldSlot: 0, assets: s.game.assets };
  s.sinv.main[0] = SILK;
  let got = [];
  s.spawnDrop = (x, y, z, item) => { got.push({ ...item }); return 1; };
  s.rules = { doTileDrops: true };
  s.addXp = () => {};
  s.dropForBlock(18, 1, 0, 0, 0);
  assert(got.length === 1 && got[0].id === SPRUCE_LEAVES_ITEM, 'silk leaves drop spruce_leaves end-to-end');
  got = [];
  s.sinv.main[0] = PLAIN;
  s.dropForBlock(56, 0, 0, 0, 0, F3);
  assert(got.length === 1 && got[0].id === DIAMOND_ITEM && got[0].count >= 1, 'explicit F3 tool diamond drop end-to-end');
}

console.log(fails ? `\n${fails} FAILURES` : '\nALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
