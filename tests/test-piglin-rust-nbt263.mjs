// Item 13 parts 6-7: Rust piglin barter NBT (EV_SPAWN_DROP) plus the gap-1
// loot/spawn fixes (26.3 EnchantmentHelper enchant_with_levels, fractional
// set_damage, LootTable fill shuffle/split, ExplorationMap allocation and
// spawn-override pack chance/RNG order).
// Run: node tests/test-piglin-rust-nbt263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { initBlocks, blocks as regBlocks } from '../app/js/world/blocks.js';
import { eventToLive } from '../app/js/local/vanilla26/entity-rows263.js';
import { rollStructureLoot } from '../app/js/local/vanilla26/loot-structure263.js';
import DATA from '../app/js/local/vanilla26/structure-loot-data263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';
import {
  mobSpawnOverridesAt263, structureSpawnOverrideAt263,
} from '../app/js/local/vanilla26/spawn-overrides263.js';
import { createGenerator263Adapter } from '../app/js/local/gen263.js';
import { Items } from '../app/js/game/items.js';
import { mapMarkerPixels263 } from '../app/js/render/entity-renderer.js';
import { mapToNbt, mapFromNbt } from '../app/js/world/worlddata.js';
import { writeNbt, readNbt, plain } from '../app/js/world/nbt.js';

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
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const normDrop = (d) => d ? ({ id: d.id | 0, count: d.count | 0, damage: d.damage | 0, nbt: d.nbt || null }) : null;

// ---- 1. EV_SPAWN_DROP NBT ABI ----------------------------------------------
section('EV_SPAWN_DROP NBT payload');
{
  const bookEv = eventToLive([3, 403, 1, 1.5, 65, 2.5, 0, 0, 1, 83, 2, 1]);
  ok('event 3 nbtKind 1 key 1 -> StoredEnchantments id 83 lvl 2',
    bookEv.kind === 'spawnDrop' && eq(bookEv.nbt, { StoredEnchantments: [{ id: 83, lvl: 2 }] }),
    JSON.stringify(bookEv));
  const bootsEv = eventToLive([3, 309, 1, 1.5, 65, 2.5, 0, 0, 1, 83, 3, 2]);
  ok('event 3 nbtKind 1 key 2 -> ench id 83 lvl 3',
    bootsEv.kind === 'spawnDrop' && eq(bootsEv.nbt, { ench: [{ id: 83, lvl: 3 }] }),
    JSON.stringify(bootsEv));
  const plainEv = eventToLive([3, 13, 12, 1.5, 65, 2.5, 0, 0, 0, 0, 0, 0]);
  ok('event 3 nbtKind 0 -> nbt null',
    plainEv.kind === 'spawnDrop' && plainEv.itemId === 13 && plainEv.count === 12 && plainEv.nbt === null);
  const rustSrc = fs.readFileSync(root + 'rustcore/src/entity_added_ai.rs', 'utf8');
  ok('Rust source carries NBT kind/id/level/key in EV_SPAWN_DROP',
    /NBT_ENCHANT_KEY_STORED/.test(rustSrc) && /NBT_ENCHANT_KEY_ENCH/.test(rustSrc) &&
    /EV_SPAWN_DROP, item, count, m\[M_X\], m\[M_Y\] \+ 1\.0, m\[M_Z\], damage, 0\.0,\s*nbt\.0, nbt\.1, nbt\.2, nbt\.3/.test(rustSrc));
  ok('Rust piglin barter rolls soul_speed 1..maxLevel for book and boots',
    /SOUL_SPEED_ENCH_ID: f64 = 83\.0/.test(rustSrc) && /1 \+ host\.rnd_int\(SOUL_SPEED_MAX_LEVEL\)/.test(rustSrc) &&
    (rustSrc.match(/1 \+ host\.rnd_int\(SOUL_SPEED_MAX_LEVEL\)/g) || []).length >= 2);
  const mobsSrc = fs.readFileSync(root + 'app/js/local/mobs.js', 'utf8');
  ok('mobs.js spawnDrop event forwards decoded nbt', /s\.spawnDrop\(e\.x, e\.y, e\.z, \{ id: e\.itemId, count: e\.count, damage: e\.damage \|\| 0, potion: e\.potion \|\| 0, nbt: e\.nbt \|\| null \}\)/.test(mobsSrc));
  ok('wasm core is loaded for the live Rust path', api.impl === 'wasm');
}

// ---- 2. live Rust vs JS piglin barter drops (with NBT) ---------------------
section('Rust vs JS piglin barter drops');
function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  const floorY = 49;
  const wk = (x, y, z) => x + ',' + y + ',' + z;
  const edits = new Map();
  s.blocks = BLOCKS;
  s.itemsData = ITEMS;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  for (const f of ['syncInventory', 'markDirty', 'stat', 'achUnlock', 'addToPlayer', 'addEffect', 'spawnXp', 'spawnOrb', 'addFx', 'onAcquire']) s[f] = () => {};
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0,
    player: { invulnerable: false },
    assets: { data: { blocks: BLOCKS, items: ITEMS } },
    items: { maxStack: () => 64 },
  };
  s.gameMode = 0; s.difficulty = 2; s.dim = 0; s.tickN = 1; s.time = 6000;
  s.raining = false; s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5; s.seed = '42'; s.seedString = '42'; s.nextEid = 5000;
  s.pos = { x: 8.5, y: 50, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: false, doMobGriefing: true, mobGriefing: true, doEntityDrops: true, doMobLoot: true };
  // Golden chestplate keeps the piglin neutral so it barters.
  s.sinv = { main: new Array(36).fill(null), armor: [{ id: 315 }, null, null, null], craft: new Array(4).fill(null), cursor: null };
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
  s.drops = new Map(); s.shots = new Map(); s.snows = new Map(); s.pearls = new Map(); s.potions = new Map(); s.rockets = new Map();
  s.mobs = null; s.jukes = new Map();
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set(); s.crystals = null;
  s.gen = { biomeAt: () => 1 };
  s.wb = { x: 0, z: 0, size: 6e7, oldSize: 6e7, targetSize: 6e7, startTick: 0, durTicks: 0, damage: 0.2, buffer: 5, warnTime: 15, warnBlocks: 5 };
  s._smeltXp = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300; s.fallStart = null; s.hurtCd = 0; s.blockT = 0;
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0; s.score = null; s.stats = {}; s.achs = new Set(); s.glowQ = null;
  if (opts.mobsPath) s.mobsPathOverride = opts.mobsPath;
  return s;
}
async function prime(s) {
  if (typeof s.initSimCore === 'function') { try { await s.initSimCore(); } catch {} }
  if (typeof s.initEntityCore === 'function') { try { await s.initEntityCore(); } catch {} }
  if (typeof s.ensureEntityBridge === 'function') { try { s.ensureEntityBridge(); } catch {} }
}
const statsOf = (s) => s.genStats().wasm.entityStats.mobs;
async function runPiglin(seed, path) {
  const s = makeServer({ mobsPath: path });
  await prime(s);
  s.mobs = new Mobs(s);
  const m = s.mobs.spawn(144, 16.5, 50, 8.5);
  m.persisted = true; m.yaw = 0; m.vx = 0; m.vy = 0; m.vz = 0; m.wanderT = 0; m.wx = 0; m.wz = 0; m.atkCd = 0; m.panic = 0;
  m.aiState = 3; m.aiT = 59; m.aiCd = 0; m.aiVar = 0; m.aiZombT = 0;
  s.mobs.rnd = new JavaRandom(seed);
  const drops = [];
  const orig = s.spawnDrop.bind(s);
  s.spawnDrop = (x, y, z, it) => { drops.push(normDrop(it)); return orig(x, y, z, it); };
  s.tickN++;
  s.mobs.tick();
  return { s, drops, st: statsOf(s) };
}
{
  const findSeed = (pred) => {
    for (let i = 1n; i < 5000n; i++) {
      const r = rollStructureLoot('gameplay/piglin_bartering', { rnd: new JavaRandom(i), slots: 1 })[0];
      if (r && pred(r)) return i;
    }
    return null;
  };
  const cases = [];
  for (const lvl of [1, 2, 3]) {
    const sb = findSeed((r) => r.id === 403 && r.nbt?.StoredEnchantments?.[0]?.lvl === lvl);
    const ss = findSeed((r) => r.id === 309 && r.nbt?.ench?.[0]?.lvl === lvl);
    if (sb !== null) cases.push({ seed: sb, kind: 'book', lvl });
    if (ss !== null) cases.push({ seed: ss, kind: 'boots', lvl });
  }
  for (const id of [13, 6271]) {
    const sp = findSeed((r) => r.id === id && !r.nbt);
    if (sp !== null) cases.push({ seed: sp, kind: 'plain', id });
  }
  ok('found live parity seeds for book/boots levels 1..3 and plain drops', cases.length === 8, 'cases=' + cases.length);
  for (const c of cases) {
    const ref = normDrop(rollStructureLoot('gameplay/piglin_bartering', { rnd: new JavaRandom(c.seed), slots: 1 })[0]);
    const R = await runPiglin(c.seed, undefined);
    const J = await runPiglin(c.seed, 'js');
    const label = c.kind + (c.lvl ? ' level ' + c.lvl : ' id ' + c.id);
    ok(label + ': Rust path used for the tick', R.st.calls === 1 && R.st.rust === 1 && R.st.js === 0 && R.st.fallback === 0, JSON.stringify(R.st));
    ok(label + ': JS path used for the reference tick', J.st.calls === 1 && J.st.js === 1 && J.st.rust === 0, JSON.stringify(J.st));
    ok(label + ': Rust and JS drops identical incl. NBT', R.drops.length === 1 && J.drops.length === 1 && eq(R.drops[0], J.drops[0]), JSON.stringify({ R: R.drops, J: J.drops }));
    ok(label + ': drop matches the real gameplay/piglin_bartering roll', eq(R.drops[0], ref), JSON.stringify({ got: R.drops[0], ref }));
    if (c.kind === 'book') {
      ok(label + ': enchanted book has StoredEnchantments soul_speed 83 at the rolled level',
        R.drops[0]?.id === 403 && R.drops[0]?.nbt?.StoredEnchantments?.[0]?.id === 83 &&
        R.drops[0]?.nbt?.StoredEnchantments?.[0]?.lvl === c.lvl, JSON.stringify(R.drops[0]));
    } else if (c.kind === 'boots') {
      ok(label + ': iron boots have ench soul_speed 83 at the rolled level',
        R.drops[0]?.id === 309 && R.drops[0]?.nbt?.ench?.[0]?.id === 83 &&
        R.drops[0]?.nbt?.ench?.[0]?.lvl === c.lvl, JSON.stringify(R.drops[0]));
    }
  }
}

// ---- 3. gap-1 loot details -------------------------------------------------
section('enchant_with_levels real EnchantmentHelper selection');
{
  const onRandom = new Set(DATA.enchantTags.on_random_loot || []);
  const enchById = new Map(Object.entries(DATA.enchantments).map(([name, e]) => [e.id, { ...e, name }]));
  let best = null, multi = 0, total = 0, badId = 0, badLvl = 0, dup = 0, notOnRandom = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const slots = rollStructureLoot('chests/stronghold_library', { seed: BigInt(seed), slots: 27 });
    for (const it of slots) {
      if (!it || !it.nbt) continue;
      const arr = it.nbt.StoredEnchantments || it.nbt.ench;
      if (!Array.isArray(arr) || !arr.length) continue;
      total++;
      if (arr.length > 1) multi++;
      if (!best || arr.length > (best.arr?.length || 0)) best = { seed, it, arr };
      const seen = new Set();
      for (const e of arr) {
        const en = enchById.get(e.id | 0);
        if (!en) { badId++; continue; }
        if (e.lvl < 1 || e.lvl > en.maxLevel) badLvl++;
        if (seen.has(e.id)) dup++;
        seen.add(e.id);
        if (!onRandom.has(en.name)) notOnRandom++;
      }
    }
  }
  ok('stronghold_library enchant_with_levels rolls real enchanted books', total > 50 && best && best.arr.length >= 2, `total=${total} best=${best && best.arr.length}`);
  ok('enchant_with_levels can select multiple compatible enchants (old one-pick approximation gone)', multi > 0, 'multi=' + multi);
  ok('every rolled enchant id is a real 26.3 enchantment', badId === 0, 'bad=' + badId);
  ok('every rolled enchant level is inside 1..maxLevel', badLvl === 0, 'bad=' + badLvl);
  ok('one stack never repeats the same enchantment id', dup === 0, 'dups=' + dup);
  ok('enchant_with_levels uses the #on_random_loot option pool', notOnRandom === 0, 'outside=' + notOnRandom);
  ok('soul_speed (id 83) stays out of #on_random_loot', !onRandom.has('soul_speed') && enchById.get(83)?.name === 'soul_speed' && DATA.enchantments.soul_speed?.id === 83);
}

section('LootPool condition filter and single-entry RNG');
{
  const calls = [];
  const rnd = {
    nextInt(n) { calls.push(['int', n]); return 0; },
    nextFloat() { calls.push(['float']); return 0; },
    nextBoolean() { calls.push(['bool']); return false; },
  };
  const scute = rollStructureLoot('brush/armadillo', { rnd, slots: 1 });
  ok('a pool with one valid entry picks it without consuming RNG',
    scute.length === 1 && scute[0]?.id === DATA.items.armadillo_scute.id && calls.length === 0,
    JSON.stringify({ scute, calls }));
  let missBamboo = 0, missPlains = 0, bambooInBamboo = 0, bambooInPlains = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const b = rollStructureLoot('chests/abandoned_camp_common_chest', { seed: BigInt(seed), slots: 27, biome: 'bamboo_jungle', origin: { x: 0, y: 64, z: 0 } })
      .filter((x) => x && x.nbt?.display && /_camp_map/.test(x.nbt.display.Name || ''));
    const p = rollStructureLoot('chests/abandoned_camp_common_chest', { seed: BigInt(seed), slots: 27, biome: 'plains', origin: { x: 0, y: 64, z: 0 } })
      .filter((x) => x && x.nbt?.display && /_camp_map/.test(x.nbt.display.Name || ''));
    if (!b.length) missBamboo++;
    if (!p.length) missPlains++;
    if (b.some((x) => /bamboo_camp_map/.test(x.nbt.display.Name || ''))) bambooInBamboo++;
    if (p.some((x) => /bamboo_camp_map/.test(x.nbt.display.Name || ''))) bambooInPlains++;
  }
  ok('conditioned map entries are filtered before the weighted pick (a camp map always rolls)',
    missBamboo === 0 && missPlains === 0, JSON.stringify({ missBamboo, missPlains }));
  ok('bamboo_jungle excludes the bamboo camp map while plains allows it',
    bambooInBamboo === 0 && bambooInPlains > 0, JSON.stringify({ bambooInBamboo, bambooInPlains }));
  const eggFor = (variant) => rollStructureLoot('gameplay/chicken_lay', {
    seed: 1, slots: 1, entityType: 'chicken', components: { 'chicken/variant': variant },
  })[0]?.id;
  ok('alternatives picks the first matching child condition (chicken variant eggs)',
    eggFor('temperate') === 344 && eggFor('warm') === DATA.items.brown_egg.id && eggFor('cold') === 6077,
    JSON.stringify({ temperate: eggFor('temperate'), warm: eggFor('warm'), cold: eggFor('cold') }));
  ok('alternatives with no matching child yields no item',
    rollStructureLoot('gameplay/chicken_lay', { seed: 1, slots: 1, entityType: 'chicken', components: { 'chicken/variant': 'bogus' } }).every((x) => x === null));
}

section('set_damage fractional formula');
{
  const md = DATA.items.shield.maxDamage | 0;
  const vals = [];
  for (let seed = 1; seed <= 150; seed++) {
    const slots = rollStructureLoot('chests/trial_chambers/reward_rare', { seed: BigInt(seed), slots: 27 });
    for (const it of slots) if (it && it.id === 6262) vals.push(it.damage | 0);
  }
  ok('trial_chambers/reward_rare rolls shields with real damage values', vals.length >= 10, 'n=' + vals.length);
  // 26.3 entry: set_damage uniform 0.5..1 -> damage = floor((1-frac)*336) in 0..168.
  ok('set_damage keeps every shield damage in the 26.3 0.5..1 range (0..168)', vals.every((d) => d >= 0 && d <= Math.floor(0.5 * md)), `md=${md} min=${Math.min(...vals)} max=${Math.max(...vals)}`);
  ok('set_damage varies across seeds (not the legacy damage field)', new Set(vals).size >= 10, 'distinct=' + new Set(vals).size);
}

section('LootTable fill slot shuffle/split');
{
  const split = rollStructureLoot('chests/simple_dungeon', { seed: 1n, slots: 27 });
  const stacks289 = split.filter((x) => x && x.id === 289).map((x) => x.count);
  ok('simple_dungeon seed 1 splits a multi-count stack across slots (real shuffleAndSplitItems)', stacks289.length > 1 && stacks289.some((c) => c === 1), JSON.stringify(stacks289));
  const again = rollStructureLoot('chests/simple_dungeon', { seed: 1n, slots: 27 });
  ok('fill slot shuffle/split is deterministic for the seed', eq(split, again));
  let splitSeen = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const slots = rollStructureLoot('chests/simple_dungeon', { seed: BigInt(seed), slots: 27 });
    const ids = new Map();
    for (const it of slots) if (it) ids.set(it.id, (ids.get(it.id) || 0) + 1);
    if ([...ids.values()].some((n) => n > 1)) splitSeen++;
  }
  ok('split stacks appear across many container seeds', splitSeen >= 15, 'seen=' + splitSeen + '/20');
}

section('ExplorationMapFunction real map id and allocator target');
{
  const calls = [];
  const origin = { x: 100, y: 64, z: -300 };
  const res = rollStructureLoot('chests/shipwreck_map', {
    seed: 5, slots: 27, origin,
    mapAlloc: (req) => { calls.push(req); return { id: 77, x: 123, z: -456 }; },
  });
  const map = res.find((x) => x && x.id === 358);
  ok('exploration_map calls the map allocator with the 26.3 parameters',
    calls.length === 1 && calls[0].zoom === 1 && calls[0].decoration === 'red_x' &&
    calls[0].destination === '#minecraft:on_treasure_maps' && calls[0].skipExisting === false &&
    calls[0].searchRadius === 50 && calls[0].origin.x === 100 && calls[0].targetX === 100 && calls[0].targetZ === -300,
    JSON.stringify(calls));
  ok('allocated map id is stored in nbt.map_id and damage (held-map id)',
    !!map && map.nbt?.map_id === 77 && map.damage === 77, JSON.stringify(map));
  ok('map scale and target decoration use the allocator result',
    map?.nbt?.map_scale === 1 && eq(map?.nbt?.map_decorations, { '+': { type: 'red_x', x: 123, z: -456, rot: 180 } }),
    JSON.stringify(map?.nbt));
  const fallback = rollStructureLoot('chests/shipwreck_map', { seed: 5, slots: 27, origin });
  const fb = fallback.find((x) => x && x.id === 358);
  ok('standalone roll without an allocator still gets a finite deterministic map id in both fields',
    !!fb && Number.isFinite(fb.nbt?.map_id) && fb.damage === fb.nbt.map_id && eq(fallback, rollStructureLoot('chests/shipwreck_map', { seed: 5, slots: 27, origin })));
  // Server wiring: consumeStructureChunk263 passes a snapped createFresh allocator.
  const s = Object.create(LocalServer.prototype);
  s.seed = '42'; s.chestLoot = new Map(); s.disp = new Map(); s.hoppers = new Map(); s.shulkers = new Map();
  s.structureBlockEntities = new Map(); s.structureEntitiesAll = new Map(); s.structureEntitiesSpawned = new Set();
  s.markDirty = () => {};
  const allocs = [];
  s.mapAlloc = (scale, cx, cz, dim) => { allocs.push({ scale, cx, cz, dim }); return 77; };
  s.consumeStructureChunk263(0, 0, 0, {
    structureChests: [{ x: 100, y: 64, z: -300, block: 'chest', lootTable: 'minecraft:chests/shipwreck_map', seedLo: 5, seedHi: 0 }],
  });
  const slots = s.chestLoot.get('100,64,-300') || [];
  const sm = slots.find((x) => x && x.id === 358);
  ok('server consumeStructureChunk263 allocates a real map id for loot maps',
    allocs.length === 1 && sm && sm.nbt?.map_id === 77 && sm.damage === 77, JSON.stringify({ allocs, sm }));
  // MapItemSavedData.createFresh grid snap: size=256, cx=64, cz=-192.
  ok('server allocator uses the createFresh grid snap and chunk dimension',
    allocs.length === 1 && allocs[0].scale === 1 && allocs[0].cx === 64 && allocs[0].cz === -192 && allocs[0].dim === 0,
    JSON.stringify(allocs));
  ok('without a 26.3 locator the standalone fallback target is the loot origin',
    eq(sm?.nbt?.map_decorations, { '+': { type: 'red_x', x: 100, z: -300, rot: 180 } }), JSON.stringify(sm?.nbt));

  // Real mapLocate result drives the target and createFresh snap/target decoration.
  const locatedReqs = [];
  const located = rollStructureLoot('chests/shipwreck_map', {
    seed: 5, slots: 27, origin,
    mapLocate: (req) => { locatedReqs.push(req); return { x: 900, y: 0, z: -1200, structure: 'minecraft:buried_treasure' }; },
    mapAlloc: (req) => { locatedReqs.push(req); return { id: 78, x: req.targetX, z: req.targetZ }; },
  });
  const lm = located.find((x) => x && x.id === 358);
  ok('exploration_map passes the destination/search parameters to the real locator',
    locatedReqs.length === 2 && locatedReqs[0].destination === '#minecraft:on_treasure_maps' &&
    locatedReqs[0].searchRadius === 50 && locatedReqs[0].skipExisting === false && locatedReqs[0].origin.x === 100,
    JSON.stringify(locatedReqs[0]));
  ok('located structure target drives mapAlloc and map_decorations',
    locatedReqs[1].targetX === 900 && locatedReqs[1].targetZ === -1200 &&
    eq(lm?.nbt?.map_decorations, { '+': { type: 'red_x', x: 900, z: -1200, rot: 180 } }), JSON.stringify(lm?.nbt));
  const noStructure = rollStructureLoot('chests/shipwreck_map', {
    seed: 5, slots: 27, origin, mapLocate: () => null,
    mapAlloc: () => { throw new Error('mapAlloc must not run when no structure is found'); },
  });
  ok('no located structure leaves the roll without a filled_map or allocation (vanilla returns the item unchanged)',
    !noStructure.some((x) => x && x.id === 358), JSON.stringify(noStructure.filter(Boolean)));

  // Server wiring with a 26.3 locator: nearest target, snapped centre, saved
  // decoration and client map packet decorations.
  const sLoc = Object.create(LocalServer.prototype);
  sLoc.seed = '42'; sLoc.dim = 0; sLoc.pos = { x: 832.5, y: 64, z: -1216.5, yaw: 0, pitch: 0 };
  sLoc.chestLoot = new Map(); sLoc.disp = new Map(); sLoc.hoppers = new Map(); sLoc.shulkers = new Map();
  sLoc.structureBlockEntities = new Map(); sLoc.structureEntitiesAll = new Map(); sLoc.structureEntitiesSpawned = new Set();
  sLoc.markDirty = () => {}; sLoc.setBlock = () => {}; sLoc.addToPlayer = () => {};
  sLoc.sent = []; sLoc.send = (p) => sLoc.sent.push(p);
  sLoc.mapInit();
  const rawCalls = [];
  let locateResult = { x: 900, y: 0, z: -1200, structure: 'minecraft:buried_treasure' };
  sLoc.gen263 = { _raw: () => ({
    findNearestMapStructure(ids, origin, radius, opts) {
      rawCalls.push({ ids, origin, radius, skipExisting: opts.skipExisting, hasIsRef: typeof opts.isReferenced === 'function', hasAddRef: typeof opts.addReference === 'function' });
      return locateResult;
    },
  }) };
  const locAllocs = [];
  sLoc.mapAlloc = (scale, cx, cz, dim) => {
    locAllocs.push({ scale, cx, cz, dim });
    const id = 77;
    sLoc.mapData.set(id, { scale, cx, cz, dim, colors: new Uint8Array(128 * 128), h: new Int16Array(128 * 128), ver: 0, decorations: [] });
    return id;
  };
  sLoc.consumeStructureChunk263(0, 0, 0, {
    structureChests: [{ x: 100, y: 64, z: -300, block: 'chest', lootTable: 'minecraft:chests/shipwreck_map', seedLo: 5, seedHi: 0 }],
  });
  const locSlots = sLoc.chestLoot.get('100,64,-300') || [];
  const locMap = locSlots.find((x) => x && x.id === 358);
  ok('server resolves #minecraft:on_treasure_maps to the buried_treasure structure id',
    rawCalls.length === 1 && eq(rawCalls[0].ids, ['buried_treasure']) && rawCalls[0].radius === 50 && rawCalls[0].skipExisting === false &&
    rawCalls[0].hasIsRef && rawCalls[0].hasAddRef && rawCalls[0].origin.x === 100 && rawCalls[0].origin.z === -300,
    JSON.stringify(rawCalls));
  ok('server uses the located target in map_decorations and createFresh snap',
    eq(locMap?.nbt?.map_decorations, { '+': { type: 'red_x', x: 900, z: -1200, rot: 180 } }) &&
    locAllocs.length === 1 && locAllocs[0].scale === 1 && locAllocs[0].cx === 832 && locAllocs[0].cz === -1216 && locAllocs[0].dim === 0,
    JSON.stringify({ nbt: locMap?.nbt, locAllocs }));
  ok('server stores the target decoration on MapItemSavedData',
    eq(sLoc.mapData.get(77)?.decorations, [{ id: '+', type: 'red_x', x: 900, z: -1200, rot: 180 }]),
    JSON.stringify(sLoc.mapData.get(77)?.decorations));
  sLoc.mapSentVer = {};
  sLoc.mapSendFull(77);
  const mapPkt = sLoc.sent.find((p) => p.name === 'map');
  ok('map packet carries target decorations as well as the player icon',
    !!mapPkt && mapPkt.icons.some((ic) => ic.type === 0) &&
    eq(mapPkt.decorations, [{ id: '+', type: 'red_x', x: 98, z: 72, rot: 180 }]), JSON.stringify(mapPkt && { icons: mapPkt.icons, decorations: mapPkt.decorations }));
  const im = Object.create(Items.prototype); im.maps = new Map();
  Items.prototype.updateMap.call(im, { itemDamage: 77, scale: 1, icons: mapPkt.icons, decorations: mapPkt.decorations, columns: 0 });
  ok('client updateMap stores the packet target decorations',
    eq(im.maps.get(77)?.decorations, [{ id: '+', type: 'red_x', x: 98, z: 72, rot: 180 }]), JSON.stringify(im.maps.get(77)));
  const rgba = new Uint8Array(128 * 128 * 4);
  mapMarkerPixels263(rgba, 98, 72, 'red_x');
  const markerPx = (x, y) => rgba[(y * 128 + x) * 4] + ',' + rgba[(y * 128 + x) * 4 + 1] + ',' + rgba[(y * 128 + x) * 4 + 2];
  ok('red_x map marker draws its red X pixels', markerPx(98, 72) === '220,30,30' && markerPx(95, 69) === '220,30,30' && markerPx(98, 72 + 1) === '0,0,0');
  // Saved map keeps the real 26.3 target decoration type name.
  const savedTag = plain(readNbt(writeNbt('', mapToNbt({
    scale: 1, xCenter: 832, zCenter: -1216, colors: new Uint8Array(128 * 128),
    decorations: [{ id: '+', type: 'red_x', x: 900, z: -1200, rot: 180 }],
  }), {})).value);
  ok('map_<id>.dat saves the named target decoration type', savedTag.Data.Decorations[0].type === 'red_x', JSON.stringify(savedTag.Data.Decorations));
  const savedBack = mapFromNbt(savedTag);
  ok('map_<id>.dat reads the named target decoration and target position back',
    savedBack.decorations[0].type === 'red_x' && savedBack.decorations[0].x === 900 && savedBack.decorations[0].z === -1200,
    JSON.stringify(savedBack.decorations));
  // Browser-JSON save path (buildSaveData/loadSaved) keeps map decorations too.
  sLoc.mapNext = 5; sLoc.mapSentVer = {};
  { const md = sLoc.mapData.get(77); md.ver = 0; md.h = new Int16Array(128 * 128); }
  const saveObj = Object.create(LocalServer.prototype);
  saveObj.mapInit(); saveObj.mapNext = 5;
  saveObj.mapData = new Map([[77, sLoc.mapData.get(77)]]);
  saveObj.saveN = 0; saveObj.edits = new Map(); saveObj.meta = { name: 'MapSave' }; saveObj.seed = '42';
  saveObj.gameMode = 0; saveObj.difficulty = 1; saveObj.allowCheats = false; saveObj.generateStructures = true;
  saveObj.worldType = 'default'; saveObj.generatorOptions = ''; saveObj.bonusChestSetting = false;
  saveObj.experiments = []; saveObj.dataPacks = ['vanilla']; saveObj.time = 1000; saveObj.age = 0;
  saveObj.spawn = { x: 0, y: 64, z: 0 }; saveObj.generator = '263'; saveObj.dim = 0; saveObj.returnPos = null;
  saveObj.rules = {}; saveObj.wb = {}; saveObj.score = null; saveObj.hardcore = false; saveObj.deadHardcore = false;
  saveObj.raining = false; saveObj.thundering = false; saveObj.rainT = 0; saveObj.thunderT = 0;
  saveObj.dimState = {}; saveObj.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
  saveObj.health = 20; saveObj.food = 20; saveObj.sat = 5; saveObj.effects = new Map();
  saveObj.xpBar = 0; saveObj.xpLevel = 0; saveObj.xpTotal = 0; saveObj.game = { heldSlot: 0 };
  saveObj.sinv = { main: [], armor: [], craft: [], cursor: null }; saveObj.enderInv = [];
  saveObj.stats = {}; saveObj.achs = new Set(); saveObj.visited = new Set();
  saveObj.signs = new Map(); saveObj.chestLoot = new Map();
  const jsonSave = JSON.parse(JSON.stringify(saveObj.buildSaveData()));
  ok('buildSaveData keeps target map decorations for browser-JSON saves',
    eq(jsonSave.maps.list[0].decorations, [{ id: '+', type: 'red_x', x: 900, z: -1200, rot: 180 }]),
    JSON.stringify(jsonSave.maps.list[0]));
  // No located structure on the server leaves the chest without a filled map.
  locateResult = null;
  sLoc.chestLoot.clear();
  const beforeAllocs = locAllocs.length;
  sLoc.consumeStructureChunk263(0, 0, 0, {
    structureChests: [{ x: 200, y: 64, z: -400, block: 'chest', lootTable: 'minecraft:chests/shipwreck_map', seedLo: 5, seedHi: 0 }],
  });
  ok('server locator null result rolls no filled_map and allocates no map',
    locAllocs.length === beforeAllocs && !(sLoc.chestLoot.get('200,64,-400') || []).some((x) => x && x.id === 358),
    JSON.stringify(sLoc.chestLoot.get('200,64,-400')?.filter(Boolean)));
  // skip_existing_chunks=true claims a loaded start at the loot position and
  // passes the reference callback to the locator.
  sLoc.chunks = new Map(); sLoc.key = (cx, cz) => '0:' + cx + ',' + cz;
  sLoc.chunks.set('0:1,2', { structures: { starts: { 'minecraft:abandoned_camp_swamp': {
    id: 'minecraft:abandoned_camp_swamp', ChunkX: 1, ChunkZ: 2, BB: [16, 60, 32, 40, 80, 50], Children: [],
  } } } });
  rawCalls.length = 0;
  sLoc.findNearestMapStructure263('#minecraft:on_abandoned_camp_swamp', { x: 20, y: 64, z: 36 }, 20, true, 0);
  ok('skip_existing_chunks claims the start at the loot origin as referenced',
    sLoc.mapStructureRefs263?.has('abandoned_camp_swamp|1|2') === true,
    JSON.stringify([...(sLoc.mapStructureRefs263 || [])]));
  ok('locator request keeps skipExisting and receives tag-resolved ids',
    rawCalls.length === 1 && rawCalls[0].skipExisting === true && eq(rawCalls[0].ids, ['abandoned_camp_swamp']), JSON.stringify(rawCalls));
}

// ---- 3b. real 26.3 nearest-structure locator -------------------------------
section('ChunkGenerator.findNearestMapStructure on the 26.3 generator');
{
  const data = load('app/data/gen263.json');
  const blocks263 = load('app/data/mc263-blocks.json');
  const biomes263 = load('app/data/mc263-biomes.json');
  const biomes18 = load('app/data/biomes.json');
  const structure2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));
  const adapter = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18: BLOCKS, biomes18,
    structures: true, worldType: 'default', generatorOptions: '', structure2Tables,
  });
  const raw = adapter._raw();
  const bt = raw.findNearestMapStructure(['buried_treasure'], { x: 0, y: 64, z: 0 }, 50, { dim: 0 });
  ok('seed 42 origin finds the nearest buried_treasure start',
    !!bt && bt.structure === 'minecraft:buried_treasure' && bt.chunkX === -39 && bt.chunkZ === -14,
    JSON.stringify(bt));
  ok('locate position applies the real locate_offset [9,0,9] and chunk origin',
    !!bt && bt.x === bt.chunkX * 16 + 9 && bt.z === bt.chunkZ * 16 + 9 && bt.y === 0,
    JSON.stringify(bt));
  const ship = raw.findNearestMapStructure(['shipwreck', 'shipwreck_beached'], { x: 1 * 16 + 8, y: 64, z: 130 * 16 + 8 }, 2, { dim: 0 });
  ok('shipwreck map tag resolves in the shipwreck set to the real start chunk 1,130',
    !!ship && ship.structure.startsWith('minecraft:shipwreck') && ship.chunkX === 1 && ship.chunkZ === 130,
    JSON.stringify(ship));
  const newer = raw.findNearestMapStructure(['shipwreck', 'shipwreck_beached'], { x: 0, y: 64, z: 0 }, 25, { dim: 0 });
  ok('nearest search scans farther rings when the first rings are empty',
    !!newer && newer.structure.startsWith('minecraft:shipwreck'), JSON.stringify(newer));
  const ancient = raw.findNearestMapStructure(['ancient_city'], { x: 0, y: 64, z: 0 }, 2, { dim: 0 });
  ok('S2-owned ancient_city set uses the Rust structures2 bridge for the target',
    !!ancient && ancient.structure === 'minecraft:ancient_city' && ancient.chunkX === 51 && ancient.chunkZ === -47 &&
    ancient.x === 51 * 16 && ancient.z === -47 * 16, JSON.stringify(ancient));
  const refs = new Set();
  const refKey = (sid, cx, cz) => sid.replace(/^minecraft:/, '') + '|' + cx + '|' + cz;
  const first = raw.findNearestMapStructure(['buried_treasure'], { x: 0, y: 64, z: 0 }, 50, {
    dim: 0, skipExisting: true,
    isReferenced: (k) => refs.has(k), addReference: (k) => refs.add(k),
  });
  ok('skipExisting marks the found start referenced via addReference',
    !!first && refs.has(refKey(first.structure, first.chunkX, first.chunkZ)), JSON.stringify([...refs]));
  const second = raw.findNearestMapStructure(['buried_treasure'], { x: 0, y: 64, z: 0 }, 50, {
    dim: 0, skipExisting: true,
    isReferenced: (k) => refs.has(k), addReference: (k) => refs.add(k),
  });
  ok('skipExisting skips the referenced start and returns the next one',
    !!second && (second.chunkX !== first.chunkX || second.chunkZ !== first.chunkZ) && refs.size === 2,
    JSON.stringify({ first, second, refs: [...refs] }));
  const none = raw.findNearestMapStructure(['buried_treasure'], { x: 0, y: 64, z: 0 }, 0, { dim: 0 });
  ok('radius 0 with no structure in the origin placement cell returns null', none === null, JSON.stringify(none));
  const noStruct = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18: BLOCKS, biomes18,
    structures: false, worldType: 'default', generatorOptions: '',
  })._raw().findNearestMapStructure(['buried_treasure'], { x: 0, y: 64, z: 0 }, 50, { dim: 0 });
  ok('locator returns null when structure generation is disabled', noStruct === null, JSON.stringify(noStruct));
  const nether = raw.findNearestMapStructure(['fortress'], { x: 0, y: 64, z: 0 }, 5, { dim: 1 });
  ok('overworld generator locator returns null for another dimension', nether === null, JSON.stringify(nether));
}

// ---- 4. spawn override pack chance / RNG order ------------------------------
section('spawn override packs have no 1/3 chance gate');
{
  const starts = [{ id: 'pillager_outpost', bbox: [0, 0, 0, 20, 100, 20] }];
  const ovs = mobSpawnOverridesAt263(null, 5, 64, 5, { starts });
  const rng = new JavaRandom(123);
  const before = [rng.s0, rng.s1, rng.s2];
  const has = ovs.has('monster');
  const afterHas = [rng.s0, rng.s1, rng.s2];
  ok('override presence check returns the override without consuming RNG',
    !!has && has.override === true && has.type === null && eq(before, afterHas), JSON.stringify(has));
  const at = ovs.at('monster', rng);
  const afterAt = [rng.s0, rng.s1, rng.s2];
  ok('weighted override pick consumes RNG only when a pack is spawned',
    !!at && at.type === 'pillager' && at.minCount === 1 && at.maxCount === 1 && !eq(afterAt, before), JSON.stringify(at));
  const emptyOvs = mobSpawnOverridesAt263(null, 5, 64, 5, { starts: [{ id: 'ancient_city', bbox: [0, 0, 0, 20, 100, 20] }] });
  ok('empty override presence check also works without RNG', emptyOvs.has('monster')?.empty === true);
  const direct = structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: [0, 0, 0, 20, 100, 20], x: 5, y: 64, z: 5, category: 'monster' });
  ok('structureSpawnOverrideAt263 with no rng is a presence check', !!direct && direct.type === null && direct.empty === false);
  const mobsSrc = fs.readFileSync(root + 'app/js/local/mobs.js', 'utf8');
  const packCalls = mobsSrc.split('\n').filter((l) => l.includes('_spawnOverridePack263(') && !l.trim().startsWith('//'));
  ok('mobs.js override pack calls are not gated by nextInt(3)/nextInt(8) chance',
    packCalls.length >= 4 && packCalls.every((l) => !/nextInt\(/.test(l)), packCalls.join(' | ').slice(0, 400));
  ok('natural spawn path checks override presence with sov.has(category) and uses the real group placement',
    /const ovCheck = \(cat\) => \(sov && typeof sov\.has === 'function'\) \? sov\.has\(cat\)/.test(mobsSrc) &&
    /_spawnOverridePack263\(ovMonster, 'monster'/.test(mobsSrc) &&
    /naturalSpawnGroupPlacement263\(\{/.test(mobsSrc) &&
    /import \{[^\n]*naturalSpawnGroupPlacement263[^\n]*\} from '\.\/vanilla26\/spawn-overrides263\.js'/.test(mobsSrc));
}

console.log(`piglin-rust-nbt263/gap1: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 20)) console.log('  FAIL ' + f);
  process.exit(1);
}
