// Item 10 criterion 6: 26.3 structure spawn overrides (StructureSpawnOverride,
// ChunkGenerator.getMobsAt) and the natural-spawn hook in mobs.js.
// Run: node tests/test-spawn-overrides263.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JavaRandom } from '../app/js/local/random.js';
import {
  structureSpawnOverrides263, structureSpawnOverrideList263, pointInBox263,
  structureSpawnOverrideAt263, spawnListWithOverride263, collectStartsNear263,
  mobSpawnOverrideFor263, mobSpawnOverridesAt263, repoMobTypeForName263,
  naturalSpawnGroupPlacement263, MOB_NAME263_SPAWN,
} from '../app/js/local/vanilla26/spawn-overrides263.js';
import { mobName263, Mobs } from '../app/js/local/mobs.js';
import { newEffects } from '../app/js/local/vanilla/effects.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIX_DIR = path.join(ROOT, 'tests/fixtures/263-data/data/minecraft/worldgen/structure');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---- 1. real 26.3 definitions (compare with the fixture JSON) --------------
const fixtures = {};
for (const f of fs.readdirSync(FIX_DIR)) {
  if (!f.endsWith('.json')) continue;
  const j = JSON.parse(fs.readFileSync(path.join(FIX_DIR, f), 'utf8'));
  if (j.spawn_overrides && Object.keys(j.spawn_overrides).length) fixtures[f.slice(0, -5)] = j.spawn_overrides;
}
const list = structureSpawnOverrideList263();
ok('six real structures have non-empty spawn_overrides', list.length === Object.keys(fixtures).length && list.length === 6,
  `${list.length} vs ${Object.keys(fixtures).length}`);
const byStructure = new Map(list.map((s) => [s.structure, s.categories]));
for (const [id, raw] of Object.entries(fixtures)) {
  ok(`${id}: summary present`, byStructure.has(id));
  const cats = byStructure.get(id) || {};
  ok(`${id}: category keys match fixture`, eq(Object.keys(cats).sort(), Object.keys(raw).sort()),
    `${Object.keys(cats)} vs ${Object.keys(raw)}`);
  for (const [cat, ov] of Object.entries(raw)) {
    const got = cats[cat];
    ok(`${id}/${cat}: bounding box matches ${ov.bounding_box}`, !!got && got.boundingBox === ov.bounding_box);
    ok(`${id}/${cat}: spawn count matches`, !!got && got.spawns.length === (ov.spawns || []).length);
    for (let i = 0; i < (ov.spawns || []).length; i++) {
      const rawS = ov.spawns[i], gotS = got && got.spawns[i];
      const rmin = typeof rawS.count === 'number' ? rawS.count : rawS.count.min_inclusive;
      const rmax = typeof rawS.count === 'number' ? rawS.count : rawS.count.max_inclusive;
      ok(`${id}/${cat}/${rawS.type.replace(/^minecraft:/, '')}: spawn entry matches`,
        !!gotS && gotS.type === rawS.type.replace(/^minecraft:/, '') && gotS.weight === rawS.weight
        && gotS.minCount === rmin && gotS.maxCount === rmax,
        JSON.stringify(gotS));
    }
  }
  // Direct accessor agrees with the summary.
  const direct = structureSpawnOverrides263(id);
  ok(`${id}: direct accessor returns categories`, !!direct && eq(Object.keys(direct).sort(), Object.keys(raw).sort()));
  ok(`${id}: prefixed id accepted`, eq(structureSpawnOverrides263('minecraft:' + id), direct));
}
ok('empty spawn_overrides (bastion_remnant) -> null', structureSpawnOverrides263('bastion_remnant') === null);
ok('empty spawn_overrides (mansion) -> null', structureSpawnOverrides263('mansion') === null);
ok('empty spawn_overrides (abandoned_camp_forest) -> null', structureSpawnOverrides263('abandoned_camp_forest') === null);
ok('unknown structure -> null', structureSpawnOverrides263('no_such_structure') === null);

// Exact expected values from the 26.3 JSONs.
const outpost = structureSpawnOverrides263('pillager_outpost');
ok('outpost monster is pillager weight 1 count 1',
  outpost.monster.boundingBox === 'full' && outpost.monster.spawns.length === 1
  && outpost.monster.spawns[0].type === 'pillager' && outpost.monster.spawns[0].weight === 1
  && outpost.monster.spawns[0].minCount === 1 && outpost.monster.spawns[0].maxCount === 1);
const fort = structureSpawnOverrides263('fortress').monster;
ok('fortress monster box is piece', fort.boundingBox === 'piece');
ok('fortress has five weighted spawns', fort.spawns.length === 5);
const fmap = Object.fromEntries(fort.spawns.map((s) => [s.type, s]));
ok('fortress blaze 10 (2..3)', fmap.blaze.weight === 10 && fmap.blaze.minCount === 2 && fmap.blaze.maxCount === 3);
ok('fortress zombified_piglin 5 (4)', fmap.zombified_piglin.weight === 5 && fmap.zombified_piglin.maxCount === 4);
ok('fortress wither_skeleton 8 (5)', fmap.wither_skeleton.weight === 8 && fmap.wither_skeleton.minCount === 5);
ok('fortress skeleton 2 (5)', fmap.skeleton.weight === 2 && fmap.skeleton.maxCount === 5);
ok('fortress magma_cube 3 (4)', fmap.magma_cube.weight === 3 && fmap.magma_cube.minCount === 4);
const mon = structureSpawnOverrides263('monument');
ok('monument guardian 1 (2..4) full box',
  mon.monster.boundingBox === 'full' && mon.monster.spawns[0].type === 'guardian' && mon.monster.spawns[0].weight === 1
  && mon.monster.spawns[0].minCount === 2 && mon.monster.spawns[0].maxCount === 4);
ok('monument axolotls blocked (empty)', mon.axolotls.boundingBox === 'full' && mon.axolotls.spawns.length === 0);
ok('monument underground_water_creature blocked (empty)', mon.underground_water_creature.spawns.length === 0);
const hut = structureSpawnOverrides263('swamp_hut');
ok('swamp_hut cat creature piece', hut.creature.boundingBox === 'piece' && hut.creature.spawns[0].type === 'cat');
ok('swamp_hut witch monster piece', hut.monster.boundingBox === 'piece' && hut.monster.spawns[0].type === 'witch');
const ac = structureSpawnOverrides263('ancient_city');
ok('ancient_city full box blocks all eight categories', Object.keys(ac).length === 8
  && Object.values(ac).every((c) => c.boundingBox === 'full' && c.spawns.length === 0));
const tc = structureSpawnOverrides263('trial_chambers');
ok('trial_chambers piece box blocks all eight categories', Object.keys(tc).length === 8
  && Object.values(tc).every((c) => c.boundingBox === 'piece' && c.spawns.length === 0));

// ---- 2. repo mob id mapping ------------------------------------------------
const expectIds = {
  pillar: -1, pillager: 146, cat: 129, witch: 66, blaze: 61, zombified_piglin: 57,
  wither_skeleton: 156, skeleton: 51, magma_cube: 62, guardian: 68, zombie: 54, zombie_villager: 159,
  bogged: 125, breeze: 126, husk: 110, stray: 111, drowned: 103, allay: 121, evoker: 114, vindicator: 113,
};
for (const [name, id] of Object.entries(expectIds)) {
  ok(`repoMobTypeForName263(${name}) = ${id}`, repoMobTypeForName263(name) === id, String(repoMobTypeForName263(name)));
}
ok('repoMobTypeForName263 strips minecraft:', repoMobTypeForName263('minecraft:pillager') === 146);
ok('repoMobTypeForName263 strips entity.:', repoMobTypeForName263('entity.zombie') === 54);
ok('repoMobTypeForName263 empty -> -1', repoMobTypeForName263('') === -1 && repoMobTypeForName263(null) === -1);
let tableMatches = 0;
for (let t = 50; t <= 159; t++) {
  const name = mobName263(t);
  if (name && MOB_NAME263_SPAWN[t] === name && repoMobTypeForName263(name) === t) tableMatches++;
}
ok('spawn override name table matches mobs.js for all 90 named legacy ids', tableMatches === 90, String(tableMatches));

// ---- 3. bounding box semantics (full vs piece) -----------------------------
ok('pointInBox263 inclusive edges',
  pointInBox263([0, 60, 0, 10, 70, 10], 0, 60, 0) && pointInBox263([0, 60, 0, 10, 70, 10], 10, 70, 10)
  && !pointInBox263([0, 60, 0, 10, 70, 10], 11, 70, 10) && !pointInBox263([0, 60, 0, 10, 70, 10], 5, 59, 5));
ok('pointInBox263 accepts {minX..} objects',
  pointInBox263({ minX: 1, minY: 2, minZ: 3, maxX: 4, maxY: 5, maxZ: 6 }, 4.9, 5.9, 6.9));
ok('pointInBox263 accepts {BB:[...]} records', pointInBox263({ BB: [0, 0, 0, 5, 5, 5] }, 2.5, 2.5, 2.5));
ok('pointInBox263 null box is false', !pointInBox263(null, 0, 0, 0));

const outBBox = [100, 60, 100, 140, 90, 140];
const rIn = new JavaRandom(7);
const inOutpost = structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: outBBox, x: 120, y: 70, z: 120, category: 'monster', rng: rIn });
ok('outpost full-box inside applies', !!inOutpost && inOutpost.override === true && inOutpost.type === 'pillager' && inOutpost.empty === false);
ok('outpost full-box outside -> null', structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: outBBox, x: 99, y: 70, z: 120, category: 'monster', rng: rIn }) === null);
ok('outpost above box -> null', structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: outBBox, x: 120, y: 91, z: 120, category: 'monster', rng: rIn }) === null);
ok('outpost category mismatch -> null', structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: outBBox, x: 120, y: 70, z: 120, category: 'creature', rng: rIn }) === null);
ok('outpost override pick carries min/max/weight', inOutpost.minCount === 1 && inOutpost.maxCount === 1 && inOutpost.weight === 1);

const hutStart = { id: 'swamp_hut', bbox: [-40, 60, -40, 40, 90, 40], pieceBoxes: [[-8, 60, -8, 8, 80, 8], [20, 60, 20, 30, 70, 30]] };
const hutIn = structureSpawnOverrideAt263({ structureId: 'swamp_hut', bbox: hutStart.bbox, pieceBoxes: hutStart.pieceBoxes, x: 2, y: 62, z: 2, category: 'monster', rng: new JavaRandom(1) });
ok('swamp_hut piece box inside -> witch', !!hutIn && hutIn.type === 'witch' && hutIn.boundingBox === 'piece');
ok('swamp_hut inside start but outside every piece -> null',
  structureSpawnOverrideAt263({ structureId: 'swamp_hut', bbox: hutStart.bbox, pieceBoxes: hutStart.pieceBoxes, x: -30, y: 62, z: -30, category: 'monster', rng: new JavaRandom(1) }) === null);
ok('swamp_hut piece box coordinates are honoured (second piece)',
  structureSpawnOverrideAt263({ structureId: 'swamp_hut', bbox: hutStart.bbox, pieceBoxes: hutStart.pieceBoxes, x: 25, y: 65, z: 25, category: 'creature', rng: new JavaRandom(1) })?.type === 'cat');
ok('swamp_hut accepts Children-shaped pieces',
  structureSpawnOverrideAt263({ structureId: 'swamp_hut', bbox: hutStart.bbox, Children: [{ BB: [20, 60, 20, 30, 70, 30] }], x: 25, y: 65, z: 25, category: 'monster', rng: new JavaRandom(1) })?.type === 'witch');
ok('swamp_hut accepts piece objects with boundingBox',
  structureSpawnOverrideAt263({ structureId: 'swamp_hut', bbox: hutStart.bbox, pieces: [{ boundingBox: [-8, 60, -8, 8, 80, 8] }], x: 0, y: 61, z: 0, category: 'creature', rng: new JavaRandom(1) })?.type === 'cat');

const acRes = structureSpawnOverrideAt263({ structureId: 'ancient_city', bbox: [-50, -60, -50, 50, -10, 50], x: 0, y: -40, z: 0, category: 'monster', rng: new JavaRandom(1) });
ok('ancient_city empty override applies and is flagged empty', !!acRes && acRes.override === true && acRes.empty === true && acRes.type === null && acRes.spawns.length === 0);
ok('ancient_city different category also empty', structureSpawnOverrideAt263({ structureId: 'ancient_city', bbox: [-50, -60, -50, 50, -10, 50], x: 0, y: -40, z: 0, category: 'creature', rng: new JavaRandom(1) })?.empty === true);
ok('ancient_city outside box -> null', structureSpawnOverrideAt263({ structureId: 'ancient_city', bbox: [-50, -60, -50, 50, -10, 50], x: 0, y: 70, z: 0, category: 'monster', rng: new JavaRandom(1) }) === null);
const tcRes = structureSpawnOverrideAt263({ structureId: 'trial_chambers', bbox: [-60, -40, -60, 60, 20, 60], pieceBoxes: [[-10, -30, -10, 10, -5, 10]], x: 0, y: -20, z: 0, category: 'monster', rng: new JavaRandom(1) });
ok('trial_chambers piece override applies inside piece', !!tcRes && tcRes.empty === true && tcRes.boundingBox === 'piece');
ok('trial_chambers inside start but outside piece -> null',
  structureSpawnOverrideAt263({ structureId: 'trial_chambers', bbox: [-60, -40, -60, 60, 20, 60], pieceBoxes: [[-10, -30, -10, 10, -5, 10]], x: 40, y: -20, z: 40, category: 'monster', rng: new JavaRandom(1) }) === null);

// ---- 4. weighted pick determinism + weights --------------------------------
const seq = (seed) => {
  const rng = new JavaRandom(seed);
  const out = [];
  for (let i = 0; i < 12; i++) {
    const r = structureSpawnOverrideAt263({ structureId: 'fortress', bbox: [-50, 0, -50, 50, 100, 50], pieceBoxes: [[-50, 0, -50, 50, 100, 50]], x: 0, y: 64, z: 0, category: 'monster', rng });
    out.push(r && r.type);
  }
  return out;
};
ok('fortress weighted pick deterministic for a seed', eq(seq(263), seq(263)));
ok('fortress weighted pick differs across seeds', !eq(seq(263), seq(999)));
ok('fortress weighted pick only uses declared types', seq(42).every((t) => Object.hasOwn(fmap, t)));
const counts = {};
const rng = new JavaRandom(12345);
for (let i = 0; i < 12000; i++) {
  const r = structureSpawnOverrideAt263({ structureId: 'fortress', bbox: [0, 0, 0, 10, 100, 10], pieceBoxes: [[0, 0, 0, 10, 100, 10]], x: 5, y: 64, z: 5, category: 'monster', rng });
  counts[r.type] = (counts[r.type] || 0) + 1;
}
const totalW = 10 + 5 + 8 + 2 + 3;
ok('fortress blaze share near 10/28', Math.abs(counts.blaze / 12000 - 10 / totalW) < 0.015, String(counts.blaze));
ok('fortress wither_skeleton share near 8/28', Math.abs(counts.wither_skeleton / 12000 - 8 / totalW) < 0.015, String(counts.wither_skeleton));
ok('fortress skeleton share near 2/28', Math.abs(counts.skeleton / 12000 - 2 / totalW) < 0.012, String(counts.skeleton));
ok('fortress magma_cube share near 3/28', Math.abs(counts.magma_cube / 12000 - 3 / totalW) < 0.012, String(counts.magma_cube));
ok('fortress every weight class observed', Object.keys(counts).length === 5, Object.keys(counts).join(','));
ok('fortress picks never null', Object.values(counts).reduce((a, b) => a + b, 0) === 12000);
// A single-entry weighted list consumes one nextInt(1) draw (= no state change in Java LCG since bound 1).
const rngA = new JavaRandom(5), rngB = new JavaRandom(5);
structureSpawnOverrideAt263({ structureId: 'pillager_outpost', bbox: [0, 0, 0, 10, 100, 10], x: 5, y: 64, z: 5, category: 'monster', rng: rngA });
rngB.nextInt(1); // vanilla WeightedList.getRandom draws nextInt(totalWeight) even when totalWeight is 1
ok('single spawn entry pick consumes one WeightedList draw', rngA.nextInt(1000) === rngB.nextInt(1000));

// ---- 5. multi-start helper + list replacement ------------------------------
const starts = [
  { id: 'ancient_city', bbox: [-50, 60, -50, 50, 90, 50], pieceBoxes: [] },
  { id: 'pillager_outpost', bbox: [60, 60, 60, 90, 90, 90], pieceBoxes: [] },
];
const rMulti = structureSpawnOverrideAt263({ starts, x: 5, y: 64, z: 5, category: 'monster', rng: new JavaRandom(3) });
ok('multi-start returns the first applicable override (ancient_city empty)', !!rMulti && rMulti.structure === 'ancient_city' && rMulti.empty === true);
const rMulti2 = structureSpawnOverrideAt263({ starts, x: 75, y: 64, z: 75, category: 'monster', rng: new JavaRandom(3) });
ok('multi-start second structure applies outside first box', !!rMulti2 && rMulti2.structure === 'pillager_outpost' && rMulti2.type === 'pillager');
ok('multi-start no structure -> null', structureSpawnOverrideAt263({ starts, x: 500, y: 64, z: 500, category: 'monster', rng: new JavaRandom(3) }) === null);

const biomeList = [{ mob: 'zombie', weight: 100, min: 1, max: 4 }];
const replaced = spawnListWithOverride263(biomeList, inOutpost);
ok('override replaces biome list shape', replaced.length === 1 && replaced[0].mob === 'pillager' && replaced[0].min === 1 && replaced[0].max === 1 && replaced[0].override === true);
ok('override list marks structure/category', replaced[0].structure === 'pillager_outpost' && replaced[0].category === 'monster');
ok('empty override yields empty list', eq(spawnListWithOverride263(biomeList, acRes), []));
ok('no override returns input unchanged', spawnListWithOverride263(biomeList, null) === biomeList);

// ---- 6. server chunk start collection --------------------------------------
function mkChunkStarts(startsObj) { return { structures: { starts: startsObj, References: {} } }; }
function fakeServerWithChunks(chunksDict, dim = 0) {
  const m = new Map(Object.entries(chunksDict));
  return {
    dim,
    chunks: m,
    key(cx, cz) { return dim + ':' + cx + ',' + cz; },
  };
}
const rec = { id: 'pillager_outpost', ChunkX: 0, ChunkZ: 0, BB: [8, 60, 8, 30, 90, 30], Children: [] };
const srv = fakeServerWithChunks({ '0:0,0': mkChunkStarts({ pillager_outpost: rec }) });
const near = collectStartsNear263(srv, 20, 64, 20);
ok('collectStartsNear263 finds loaded chunk start', near.length === 1 && near[0].id === 'pillager_outpost');
ok('collected start keeps BB and pieces', eq(near[0].bbox, rec.BB) && Array.isArray(near[0].pieceBoxes));
ok('dedupe: same start reported once', collectStartsNear263(srv, 20, 64, 20).length === 1);
ok('mobSpawnOverrideFor263 applies inside loaded start', mobSpawnOverrideFor263(srv, 'monster', 20, 64, 20, new JavaRandom(1))?.type === 'pillager');
ok('mobSpawnOverrideFor263 null outside box', mobSpawnOverrideFor263(srv, 'monster', 200, 64, 200, new JavaRandom(1)) === null);
const at = mobSpawnOverridesAt263(srv, 20, 64, 20);
ok('mobSpawnOverridesAt263 exposes starts and at()', at.starts.length === 1 && at.at('monster', new JavaRandom(1))?.type === 'pillager');
ok('at() category mismatch -> null', at.at('creature', new JavaRandom(1)) === null);
const srvFar = fakeServerWithChunks({ '0:30,0': mkChunkStarts({ pillager_outpost: { ...rec, ChunkX: 30, BB: [480, 60, 0, 500, 90, 30] } }) });
ok('starts beyond default radius are not scanned', collectStartsNear263(srvFar, 0, 64, 0).length === 0);
ok('larger radius option reaches them', collectStartsNear263(srvFar, 0, 64, 0, { radiusChunks: 40 }).length === 1);
ok('chunk without starts is ignored', collectStartsNear263(fakeServerWithChunks({ '0:0,0': { structures: { starts: {} } } }), 0, 64, 0).length === 0);
ok('server without chunks map is safe', collectStartsNear263({}, 0, 64, 0).length === 0);
ok('explicit starts option is merged', collectStartsNear263(srv, 200, 64, 200, { starts: [{ id: 'pillager_outpost', bbox: [190, 60, 190, 210, 90, 210] }] }).length === 1);
ok('null structures.starts is safe', collectStartsNear263(fakeServerWithChunks({ '0:0,0': null }), 0, 64, 0).length === 0);
// Dimension is part of the server key: a Nether chunk key does not match overworld.
const srvNether = fakeServerWithChunks({ '0:0,0': mkChunkStarts({ pillager_outpost: rec }) }, -1);
ok('dimension key mismatch finds no overworld start', collectStartsNear263(srvNether, 20, 64, 20).length === 0);
// Uses server.chunks.has when present and never calls get for missing keys.
{
  let gets = 0;
  const s2 = { dim: 0, key: (cx, cz) => `0:${cx},${cz}`, chunks: { has: () => false, get: () => { gets++; return null; } } };
  collectStartsNear263(s2, 0, 64, 0);
  ok('missing chunk keys are skipped without get()', gets === 0);
}

// ---- 7. mobs.js natural-spawn hook (end-to-end trySpawn) --------------------
function mkServer(opts = {}) {
  const s = Object.create(null);
  s.difficulty = 2;
  s.time = opts.time ?? 1000; // day by default
  s.pos = { x: 0.5, y: 64, z: 0.5 };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.seed = '42';
  s.dim = 0;
  s.nextEid = 1000;
  s.tickN = 100;
  s.worldType = 'default';
  s.rules = { doMobSpawning: true };
  s.drops = new Map();
  s.gen = { biomeAt: () => 1 }; // plains: legacy spawn tables are non-empty
  s.time = s.time;
  s.rnd = new JavaRandom(123);
  s.getBlock = (x, y, z) => (y <= 63 ? (2 << 4) : 0);
  s.blockDef = (id) => (id === 2 ? { boundingBox: 'block', opaque: true } : {});
  s.isOpaqueCube = () => false;
  s.isStairs = () => false;
  s.solidAt = (x, y, z) => y <= 63;
  s.stats = {};
  s.chunks = new Map();
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.savedMobs = new Map();
  s.structureStarts263 = opts.starts || null;
  const chunkStarts = opts.chunkStarts || {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    const k = s.key(cx, cz);
    s.chunks.set(k, { cx, cz, structures: { starts: chunkStarts[k] || {}, References: {} } });
  }
  s.mobs = new Mobs(s);
  s.mobs.savedCountFor = () => ({ h: 0, p: 0 });
  return s;
}

// Pillager outpost: full-box monster override spawns pillagers during the day.
{
  const chunkStarts = {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    chunkStarts[`0:${cx},${cz}`] = {
      pillager_outpost: { id: 'pillager_outpost', ChunkX: 0, ChunkZ: 0, BB: [-120, 50, -120, 120, 100, 120], Children: [] },
    };
  }
  const s = mkServer({ chunkStarts });
  for (let i = 0; i < 400; i++) s.mobs.trySpawn();
  const list = [...s.mobs.list.values()];
  const pillagers = list.filter((m) => m.type === 146);
  ok('outpost override spawns pillagers in daytime', pillagers.length > 0, String(pillagers.length));
  const HOSTILES = new Set([50, 51, 52, 54, 56, 57, 58, 59, 60, 61, 62, 65, 66, 103, 110, 111, 125, 143, 159]);
  ok('outpost override replaces the hostile list (no other hostiles by day)', list.every((m) => m.type === 146 || !HOSTILES.has(m.type)), [...new Set(list.map((m) => m.type))].join(','));
  ok('outpost creature list is unaffected by the monster override', list.some((m) => m.type !== 146), list.map((m) => m.type).join(','));
  ok('outpost pillagers spawn around the player (24..48 blocks)', pillagers.every((m) => {
    const d = Math.hypot(m.x - s.pos.x, m.z - s.pos.z);
    return d > 20 && d < 52;
  }));
  ok('outpost pillagers spawn on the surface (y=64)', pillagers.every((m) => m.y === 64));
  // Night: creature lists are off, so every spawn in the box is a pillager.
  const sN = mkServer({ chunkStarts, time: 18000 });
  for (let i = 0; i < 300; i++) sN.mobs.trySpawn();
  const listN = [...sN.mobs.list.values()];
  ok('outpost override spawns pillagers at night', listN.some((m) => m.type === 146), String(listN.length));
  ok('outpost override is the only night spawn list', listN.length > 0 && listN.every((m) => m.type === 146), [...new Set(listN.map((m) => m.type))].join(','));
}

// Trial chambers / ancient city: empty override blocks natural monster spawns.
{
  const chunkStarts = {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    chunkStarts[`0:${cx},${cz}`] = {
      trial_chambers: {
        id: 'trial_chambers', ChunkX: 0, ChunkZ: 0, BB: [-120, 40, -120, 120, 100, 120],
        Children: [{ BB: [-120, 40, -120, 120, 100, 120] }],
      },
    };
  }
  const s = mkServer({ chunkStarts, time: 18000 });
  for (let i = 0; i < 300; i++) s.mobs.trySpawn();
  ok('trial_chambers empty monster override blocks night spawns', s.mobs.list.size === 0, String(s.mobs.list.size));
  // Same setup without the structure still spawns hostiles at night (guards
  // against a hook that simply disables spawning).
  const s2 = mkServer({ time: 18000 });
  // A roof over the spawn ring blocks the sky (light level 0), so the normal
  // night hostile branch runs.
  s2.getBlock = (x, y, z) => ((y <= 63 || y === 100) ? (2 << 4) : 0);
  for (let i = 0; i < 300; i++) s2.mobs.trySpawn();
  ok('without a structure, night hostile spawns still happen', s2.mobs.list.size > 0, String(s2.mobs.list.size));
  ok('without a structure, night spawns are normal hostiles', [...s2.mobs.list.values()].every((m) => m.type !== 146), [...new Set([...s2.mobs.list.values()].map((m) => m.type))].join(','));
}

// Swamp hut: piece-box creature override spawns cats, and its monster
// override spawns witches; outside the piece box the overrides do not apply.
{
  const chunkStarts = {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    chunkStarts[`0:${cx},${cz}`] = {
      swamp_hut: {
        id: 'swamp_hut', ChunkX: 0, ChunkZ: 0, BB: [-120, 50, -120, 120, 100, 120],
        Children: [{ BB: [-120, 50, -120, 120, 100, 120] }],
      },
    };
  }
  const s = mkServer({ chunkStarts, time: 6000 });
  for (let i = 0; i < 300; i++) s.mobs.trySpawn();
  const list = [...s.mobs.list.values()];
  ok('swamp_hut creature override spawns cats', list.some((m) => m.type === 129), list.map((m) => m.type).join(','));
  ok('swamp_hut creature override gates normal day creatures', list.every((m) => m.type === 129 || m.type === 66), list.map((m) => m.type).join(','));
  // Outside every piece (start box only): creature override must not apply.
  const chunkStarts2 = {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    chunkStarts2[`0:${cx},${cz}`] = {
      swamp_hut: {
        id: 'swamp_hut', ChunkX: 0, ChunkZ: 0, BB: [-120, 50, -120, 120, 100, 120],
        Children: [{ BB: [500, 50, 500, 510, 70, 510] }],
      },
    };
  }
  const s2 = mkServer({ chunkStarts: chunkStarts2, time: 6000 });
  for (let i = 0; i < 200; i++) s2.mobs.trySpawn();
  const list2 = [...s2.mobs.list.values()];
  ok('piece-box override does not apply outside the pieces', !list2.some((m) => m.type === 129 || m.type === 66), [...new Set(list2.map((m) => m.type))].join(','));
  ok('normal creature spawning still happens outside the pieces', list2.length > 0 && list2.some((m) => m.type !== 129 && m.type !== 66), String(list2.length));
}

// Fortress in the Nether: piece-box monster override spawns the fortress crew.
{
  const chunkStarts = {};
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    chunkStarts[`-1:${cx},${cz}`] = {
      fortress: {
        id: 'fortress', ChunkX: 0, ChunkZ: 0, BB: [-120, 40, -120, 120, 120, 120],
        Children: [{ BB: [-120, 40, -120, 120, 120, 120] }],
      },
    };
  }
  const s = mkServer({ chunkStarts });
  s.dim = -1;
  s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.chunks = new Map();
  for (const [k, v] of Object.entries(chunkStarts)) s.chunks.set(k, { structures: { starts: v, References: {} } });
  s.getBlock = (x, y, z) => (y <= 63 ? (112 << 4) : 0); // netherrack floor
  s.blockDef = (id) => (id === 112 ? { boundingBox: 'block', opaque: true } : {});
  s.solidAt = (x, y, z) => y <= 63;
  for (let i = 0; i < 500; i++) s.mobs.trySpawnNether();
  const list = [...s.mobs.list.values()];
  const allowed = new Set([61, 57, 156, 51, 62]);
  ok('fortress override spawns nether fortress mobs', list.length > 0, String(list.length));
  ok('fortress override spawns only its declared types', list.every((m) => allowed.has(m.type)), [...new Set(list.map((m) => m.type))].join(','));
  const s2 = mkServer();
  s2.dim = -1;
  s2.chunks = new Map();
  for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
    s2.chunks.set(s2.key(cx, cz), { cx, cz, structures: { starts: {}, References: {} } });
  }
  s2.getBlock = (x, y, z) => (y <= 63 ? (112 << 4) : 0);
  s2.blockDef = (id) => (id === 112 ? { boundingBox: 'block', opaque: true } : {});
  for (let i = 0; i < 200; i++) s2.mobs.trySpawnNether();
  ok('without a fortress, normal Nether spawns still happen', s2.mobs.list.size > 0, String(s2.mobs.list.size));
}

// NaturalSpawner.spawnCategoryForPosition group placement for override packs.
{
  const spawns = [{ type: 'pillager', weight: 1, minCount: 1, maxCount: 1 }];
  const ops = [];
  const rng = {
    nextFloat() { ops.push('f'); return 0.9; },
    nextInt(n) { ops.push('i' + n); return 0; },
  };
  const spawned = [];
  const n = naturalSpawnGroupPlacement263({
    startX: 100, startY: 64, startZ: -20, spawns, rng,
    validSpawn: () => true,
    onSpawn: (type, x, y, z) => { spawned.push({ type, x, y, z }); return true; },
  });
  ok('group placement runs three NaturalSpawner groups', n === 3 && spawned.length === 3 && spawned.every((s) => s.type === 'pillager' && s.y === 64), JSON.stringify(spawned));
  ok('group placement draws nextFloat, x/z nextInt(6) walk and weighted pick in vanilla order',
    eq(ops, ['f', 'i6', 'i6', 'i6', 'i6', 'i1', 'f', 'i6', 'i6', 'i6', 'i6', 'i1', 'f', 'i6', 'i6', 'i6', 'i6', 'i1']), JSON.stringify(ops));
  ok('group placement starts each group at the original x/z and applies the walk offset',
    spawned.every((s) => s.x === 100 && s.z === -20), JSON.stringify(spawned));
  let rejectedSpawns = 0, rejectedDraws = 0;
  const nReject = naturalSpawnGroupPlacement263({
    startX: 0, startY: 64, startZ: 0, spawns,
    rng: { nextFloat() { rejectedDraws++; return 0.9; }, nextInt() { rejectedDraws++; return 0; } },
    validSpawn: () => false,
    onSpawn: () => { rejectedSpawns++; return true; },
  });
  ok('validSpawn rejection keeps RNG draws and spawns nothing', nReject === 0 && rejectedSpawns === 0 && rejectedDraws > 0, String(rejectedDraws));
  // Sampled group count (2..3) runs up to 3 groups, bounded by cluster cap.
  const countSpawns = [{ type: 'pillager', weight: 1, minCount: 2, maxCount: 3 }];
  let countCalls = 0;
  const nCount = naturalSpawnGroupPlacement263({
    startX: 0, startY: 64, startZ: 0, spawns: countSpawns,
    rng: { nextFloat() { return 0.9; }, nextInt(n) { return n === 6 ? 0 : 0; } },
    validSpawn: () => true, maxClusterSize: 10,
    onSpawn: () => { countCalls++; return true; },
  });
  ok('sampled count min..max sizes each group (2 x 3 groups = 6)', nCount === 6 && countCalls === 6, String(nCount));
  let capCalls = 0;
  const nCap = naturalSpawnGroupPlacement263({
    startX: 0, startY: 64, startZ: 0, spawns: countSpawns,
    rng: { nextFloat() { return 0.9; }, nextInt() { return 0; } },
    validSpawn: () => true, cap: 3, maxClusterSize: 10,
    onSpawn: () => { capCalls++; return true; },
  });
  ok('cap bounds group placement spawns', nCap === 3 && capCalls === 3, String(nCap));
  // Weighted list pick is per group, not once per attempt.
  const multi = [
    { type: 'a', weight: 1, minCount: 1, maxCount: 1 },
    { type: 'b', weight: 1, minCount: 1, maxCount: 1 },
  ];
  const picks = [];
  let pickDraws = 0;
  naturalSpawnGroupPlacement263({
    startX: 0, startY: 64, startZ: 0, spawns: multi,
    rng: { nextFloat() { return 0.9; }, nextInt(n) { if (n === 2) return pickDraws++ % 2; return 0; } },
    validSpawn: () => true, maxClusterSize: 10,
    onSpawn: (type) => { picks.push(type); return true; },
  });
  ok('weighted override pick runs once per group and uses nextInt(totalWeight)',
    picks.join('') === 'aba' && pickDraws === 3, picks.join('') + ':' + pickDraws);
}

// ---- summary ---------------------------------------------------------------
console.log(`spawn-overrides263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures) console.log('  FAIL ' + f);
  process.exit(1);
}
