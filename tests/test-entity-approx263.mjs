// Item 12 part 1: real 26.3 piglin bartering, per-entity eye heights and the
// natural-spawn placement audit for the 39 added mobs.
// Run: node tests/test-entity-approx263.mjs
import fs from 'node:fs';
import {
  ADDED_MOB_TYPES, ADDED_MOB_RUST_READY, isAddedMobRustReady,
} from '../app/js/local/vanilla26/entity-rows263.js';
import {
  MOB_STATS263, MOB_STATS263_BY_NAME,
} from '../app/js/local/vanilla26/mob-stats263.js';
import {
  SPAWN_RULES263, SPAWN_RULES263_BY_ID,
} from '../app/js/local/vanilla26/mob-spawn-data263.js';
import { MOB_AI263 } from '../app/js/local/vanilla26/ai-hostile263.js';
import {
  rollStructureLoot, structureLootInfo, hasStructureLootTable,
} from '../app/js/local/vanilla26/loot-structure263.js';
import DATA from '../app/js/local/vanilla26/structure-loot-data263.js';
import { JavaRandom } from '../app/js/util/jrandom.js';
import {
  initBlocks, blocks as regBlocks,
} from '../app/js/world/blocks.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { EntityManager } from '../app/js/game/entities.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const BLOCKS = load('app/data/blocks.json');
const SHAPES = load('app/data/blockCollisionShapes.json');
initBlocks(BLOCKS, SHAPES);
const ENTITIES = load('app/data/mc263-entities.json');
initEntities263(ENTITIES);
const EYE_FIXTURE = load('tests/fixtures/263-data/entity-eye-heights.json');
const PLACE_FIXTURE = load('tests/fixtures/263-data/spawn-placements263.json');
const STATS_JSON = load('app/data/mc263-mob-stats.json');
const RULES_JSON = load('app/data/mc263-mob-spawn-rules.json');
const BARTER = load('tests/fixtures/263-data/data/minecraft/loot_table/gameplay/piglin_bartering.json');

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else { failed++; failures.push(name + (detail ? ': ' + detail : '')); console.error('FAIL ' + name + (detail ? ': ' + detail : '')); }
}
function section(name) { console.log('-- ' + name); }
const bare = (s) => String(s || '').replace(/^minecraft:/, '');

// ---- 1. real per-entity eye heights ----------------------------------------
section('real 26.3 eye heights');
{
  const regByName = new Map(ENTITIES.entities.map((e) => [e.name, e]));
  ok('mc263-entities has 161 entities and real eyeHeight on every row',
    ENTITIES.entities.length === 161 && ENTITIES.entities.every((e) => typeof e.eyeHeight === 'number'));
  ok('eye-height fixture matches mc263-entities exactly', (() => {
    for (const [name, f] of Object.entries(EYE_FIXTURE.entities)) {
      const e = regByName.get(name);
      if (!e || e.width !== f.width || e.height !== f.height || e.eyeHeight !== f.eyeHeight) return false;
    }
    return Object.keys(EYE_FIXTURE.entities).length === 161;
  })());
  ok('stats source documents real eye heights (no 0.85 x height)',
    /real per-entity eye heights/.test(STATS_JSON.source) && !/0\.85/.test(STATS_JSON.source), STATS_JSON.source);
  let bad = 0;
  for (const [type, s] of Object.entries(MOB_STATS263)) {
    const f = EYE_FIXTURE.entities[s.name];
    const e = regByName.get(s.name);
    const stats = STATS_JSON.mobs[type];
    if (!f || !e || s.eyeHeight !== f.eyeHeight || s.width !== f.width || s.height !== f.height ||
      stats.eyeHeight !== f.eyeHeight || stats.width !== f.width || stats.eyeHeight !== e.eyeHeight) bad++;
  }
  ok('all 39 mob stats rows use the real eyeHeight fixture', bad === 0 && Object.keys(MOB_STATS263).length === 39, 'bad=' + bad);
  const altered = Object.values(MOB_STATS263).filter((s) => Math.abs(s.eyeHeight - s.height * 0.85) > 1e-6);
  ok('old 0.85 x height approximation differs for most mobs and is gone from stats',
    altered.length >= 25 && altered.every((s) => s.eyeHeight === EYE_FIXTURE.entities[s.name].eyeHeight), 'altered=' + altered.length);

  function makeManager() {
    const g = {
      entityRenderer: { remove() {} }, settings: {}, particles: {}, sound: {},
      player: { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, width: 0.6, height: 1.8, onGround: true },
      inventory: { held: () => null, armor: [null, null, null, null] },
      effects: new Map(), interaction: {}, selfMetadata: {}, hurtTime: 0, ticks: 0,
    };
    const mgr = new EntityManager(g);
    g.entities = mgr;
    return mgr;
  }
  const mgr = makeManager();
  let eid = 2000, mobBad = 0;
  for (const type of Object.keys(MOB_STATS263).map(Number)) {
    const s = MOB_STATS263[type];
    const e = mgr.spawnMob({ entityId: ++eid, type, x: 1, y: 64, z: 1, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} });
    if (e.eyeHeight !== s.eyeHeight || e.width !== s.width || e.height !== s.height) mobBad++;
  }
  for (const [type, name] of [[50, 'creeper'], [51, 'skeleton'], [54, 'zombie'], [57, 'zombified_piglin'], [90, 'pig'], [91, 'sheep'], [92, 'cow'], [97, 'snow_golem'], [99, 'iron_golem'], [104, 'phantom'], [113, 'vindicator'], [120, 'villager']]) {
    const reg = regByName.get(name);
    const e = mgr.spawnMob({ entityId: ++eid, type, x: 1, y: 64, z: 1, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} });
    if (e.eyeHeight !== reg.eyeHeight || e.height !== reg.height) mobBad++;
  }
  ok('client spawnMob uses real eye height for all 39 added + legacy mobs', mobBad === 0 && getEntity263ByName('breeze').eyeHeight === 1.3452, 'bad=' + mobBad);
  ok('armor stand eye height is real 1.7775 (not 1.975 x 0.85)',
    mgr.spawnMob({ entityId: ++eid, type: 30, x: 1, y: 64, z: 1, yaw: 0, pitch: 0, headPitch: 0, velocity: { x: 0, y: 0, z: 0 }, metadata: {} }).eyeHeight === 1.7775);
  const objChecks = [
    [1, 0, 'oak_boat'], [10, 0, 'minecart'], [50, 0, 'tnt'], [60, 0, 'arrow'], [71, 0, 'item_frame'], [78, 0, 'armor_stand'],
  ];
  let objBad = 0;
  for (const [type, objectData, name] of objChecks) {
    const e = mgr.spawnObject({ name: 'spawn_entity', entityId: ++eid, type, x: 0, y: 64, z: 0, yaw: 0, objectData, velocity: { x: 0, y: 0, z: 0 } });
    const reg = regByName.get(name);
    if (e.eyeHeight !== reg.eyeHeight || e.width !== reg.width || e.height !== reg.height) objBad++;
  }
  ok('client spawnObject uses real eye height (boat 0.5625, tnt 0.15, item frame 0, armor stand 1.7775)', objBad === 0, 'bad=' + objBad);
  const knot = mgr.spawnObject({ name: 'spawn_entity', entityId: ++eid, type: 77, x: 0, y: 64, z: 0, yaw: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
  ok('leash knot keeps its native 1.8/guide eye offset -0.0625', knot.eyeHeight === -0.0625 && regByName.get('leash_knot').eyeHeight === 0.0625);
  const cloud = mgr.spawnCloud ? mgr.spawnCloud({ entityId: ++eid, x: 0, y: 64, z: 0, data: { radius: 3, width: 6, height: 0.5, waitTime: 10 } }) : null;
  // cloud metadata height stays 0.5; the shared area-effect-cloud eye height is 0.425
  ok('area_effect_cloud real eye height is 0.425', regByName.get('area_effect_cloud').eyeHeight === 0.425 && (!cloud || cloud.eyeHeight === 0.425));
}

// ---- 2. real 26.3 piglin barter table --------------------------------------
section('piglin barter table');
{
  ok('gameplay/piglin_bartering is a real 26.3 structure loot table',
    hasStructureLootTable('gameplay/piglin_bartering') && structureLootInfo().tables.includes('gameplay/piglin_bartering'));
  const dataTable = DATA.tables['gameplay/piglin_bartering'];
  ok('barter table has one pool with the 19 real entries', BARTER.pools.length === 1 && dataTable.pools.length === 1 && BARTER.pools[0].entries.length === 19);
  const name = (e) => bare(e.name || e.value?.item || e.value);
  let entryBad = 0;
  for (let i = 0; i < 19; i++) {
    const f = BARTER.pools[0].entries[i], d = dataTable.pools[0].entries[i];
    const fw = f.weight ?? 1, dw = d.weight ?? 1;
    if (name(f) !== name(d) || fw !== dw) entryBad++;
    const fm = f.modifier || f.functions?.[0], dm = d.modifier || d.functions?.[0];
    if ((fm?.function || fm?.type || '') !== (dm?.function || dm?.type || '')) entryBad++;
  }
  ok('compiled table keeps every entry name, weight and modifier from the 26.3 fixture', entryBad === 0, 'bad=' + entryBad);
  const weights = BARTER.pools[0].entries.map((e) => e.weight ?? 1);
  ok('weights sum to 469 with the four 8s and the 5 book roll', weights.join(',') === '5,8,8,8,10,10,10,10,20,20,40,40,40,40,40,40,40,40,40' && weights.reduce((a, b) => a + b, 0) === 469, weights.join(','));

  const rnd = new JavaRandom(99n);
  const seen = new Map();
  let rangeBad = 0;
  const rng = new JavaRandom(12345n);
  for (let i = 0; i < 4000; i++) {
    const r = rollStructureLoot('gameplay/piglin_bartering', { rnd: rng, slots: 1 })[0];
    if (!r) { rangeBad++; continue; }
    const key = r.id + ':' + r.damage + ':' + JSON.stringify(r.nbt || null);
    if (!seen.has(key)) seen.set(key, { ...r, n: 0 });
    seen.get(key).n++;
  }
  // every rolled id must be one of the 19 real entry items (book upgrades to enchanted_book)
  const allowedIds = new Set();
  for (const e of BARTER.pools[0].entries) {
    const nm = name(e);
    const info = nm === 'book' ? DATA.items.enchanted_book : DATA.items[nm];
    if (!info) rangeBad++;
    else allowedIds.add(info.id);
  }
  for (const v of seen.values()) if (!allowedIds.has(v.id)) rangeBad++;
  ok('4000 rolls only produce the 19 real barter items (incl. enchanted book upgrade)', rangeBad === 0, 'bad=' + rangeBad + ' unique=' + seen.size);
  // 19 real entries (incl. 3 potion damage payloads); soul_speed levels add 4 variants
  const baseIds = new Set([...seen.values()].map((v) => v.id + ':' + v.damage));
  ok('all 19 real entries appear over 4000 rolls (23 variants with real soul_speed levels)', baseIds.size === 19 && seen.size === 23, 'base=' + baseIds.size + ' variants=' + seen.size);
  // count ranges from the fixture
  const bounds = { iron_boots: [1, 1], iron_nugget: [10, 36], ender_pearl: [2, 4], dried_ghast: [1, 1], string: [3, 9], quartz: [5, 12], crying_obsidian: [1, 3], leather: [2, 4], soul_sand: [2, 8], nether_brick: [2, 8], spectral_arrow: [6, 12], gravel: [8, 16], blackstone: [8, 16], obsidian: [1, 1], fire_charge: [1, 1] };
  let countBad = 0;
  for (const v of seen.values()) {
    if (v.id === DATA.items.potion.id) continue;
    if (v.id === DATA.items.enchanted_book.id) { if (v.count !== 1) countBad++; continue; }
    const nm = Object.keys(DATA.items).find((n) => DATA.items[n].id === v.id);
    const b = bounds[nm];
    if (!b || v.count < b[0] || v.count > b[1]) { countBad++; if (countBad <= 3) console.error('  count bound', nm, v.id, v.count); }
  }
  ok('weighted ranges set_count produce counts inside every real min..max', countBad === 0, 'bad=' + countBad);
  const potionDmg = seen.get('373:8195:null'), splashDmg = seen.get('373:24579:null'), waterDmg = seen.get('373:0:null');
  ok('potion entries keep real fire_resistance (8195), splash fire_resistance (24579) and water (0) damage',
    !!potionDmg && !!splashDmg && !!waterDmg && !seen.has('373:16384:null'));
  const bookDrop = [...seen.values()].find((v) => v.id === DATA.items.enchanted_book.id);
  ok('soul_speed book roll becomes an enchanted book with a real 1..3 StoredEnchantments level',
    !!bookDrop && Array.isArray(bookDrop.nbt?.StoredEnchantments) && bookDrop.nbt.StoredEnchantments.length === 1 && [1, 2, 3].includes(bookDrop.nbt.StoredEnchantments[0].lvl));
  const bootsDrop = seen.get('309:0:' + JSON.stringify({ ench: [{ id: 83, lvl: 1 }] }));
  ok('iron boots roll gets enchanted with soul_speed (ench id 83, lvl 1)', !!bootsDrop);
  const heavy = [...seen.values()].filter((v) => v.id === DATA.items.obsidian.id).reduce((a, v) => a + v.n, 0);
  const light = [...seen.values()].filter((v) => v.id === DATA.items.enchanted_book.id).reduce((a, v) => a + v.n, 0);
  ok('real weights drive the roll distribution (weight 40 obsidian far above weight 5 book)', heavy > light * 4, `heavy=${heavy} light=${light}`);

  // piglin AI tick actually rolls the real table on sim.rnd
  const drops = [];
  const s = { dim: 1, health: 20, noHarm: () => false, spawnDrop: (x, y, z, it) => drops.push(it) };
  const sim = { s, rnd: new JavaRandom(77n), _mobSnd263() {}, remove() {}, spawn() { return null; } };
  const refRnd = new JavaRandom(77n);
  const ref = rollStructureLoot('gameplay/piglin_bartering', { rnd: refRnd, slots: 1 })[0];
  const m = { id: 1, type: 144, x: 0, y: 64, z: 0, health: 16, aiState: 3, aiT: 59, aiCd: 0, aiVar: 0, aiZombT: 0 };
  MOB_AI263[144].tick(sim, m, { dist: 20 });
  ok('piglin state 3 rolls gameplay/piglin_bartering on sim.rnd and spawns the real drop',
    drops.length === 1 && drops[0].id === ref.id && drops[0].count === ref.count && drops[0].damage === ref.damage &&
    JSON.stringify(drops[0].nbt || null) === JSON.stringify(ref.nbt || null) && m.aiCd === 200 && m.aiState === 0,
    JSON.stringify({ drops, ref, state: m.aiState, cd: m.aiCd }));
  const src = fs.readFileSync(root + 'app/js/local/vanilla26/ai-hostile263.js', 'utf8');
  ok('no hand-written BARTER_ITEMS pool remains in piglin AI', !src.includes('BARTER_ITEMS'));
}

// ---- 3. natural-spawn placement audit --------------------------------------
section('natural spawn placement audit');
{
  const fx = PLACE_FIXTURE.entities;
  ok('spawn placement fixture covers all 39 added mobs', Object.keys(fx).length === 39 && Object.keys(fx).every((n) => RULES_JSON.rules[n]));
  let ruleBad = 0;
  for (const [type, name] of ADDED_MOB_TYPES.map((t) => [t, RULES_JSON.rules[MOB_STATS263[t].name].name])) {
    const r = SPAWN_RULES263[name] || SPAWN_RULES263_BY_ID[type];
    const f = fx[name];
    if (!r || !f || r.placement !== f.placement || r.registered !== f.registered ||
      r.heightmap !== f.heightmap || r.spawnPredicate !== f.predicate) {
      ruleBad++;
      if (ruleBad <= 3) console.error('  mismatch', name, r && [r.placement, r.registered, r.heightmap, r.spawnPredicate], f);
    }
  }
  ok('every spawn rule carries real placement, registered, heightmap and spawnPredicate', ruleBad === 0, 'bad=' + ruleBad);
  ok('old wrong placements corrected (breeze ON_GROUND, fox/panda NO_RESTRICTIONS, happy_ghast ON_GROUND)',
    fx.breeze.placement === 'ON_GROUND' && SPAWN_RULES263.breeze.placement === 'ON_GROUND' &&
    fx.fox.placement === 'NO_RESTRICTIONS' && SPAWN_RULES263.fox.placement === 'NO_RESTRICTIONS' &&
    fx.panda.placement === 'NO_RESTRICTIONS' && SPAWN_RULES263.panda.placement === 'NO_RESTRICTIONS' &&
    fx.happy_ghast.placement === 'ON_GROUND' && SPAWN_RULES263.happy_ghast.placement === 'ON_GROUND');
  ok('unregistered mobs get registered:false (allay, bee, copper_golem, piglin_brute, sniffer, tadpole, zombie_nautilus)',
    ['allay', 'bee', 'copper_golem', 'piglin_brute', 'sniffer', 'tadpole', 'zombie_nautilus'].every((n) => SPAWN_RULES263[n].registered === false) &&
    SPAWN_RULES263.warden.registered === true &&
    SPAWN_RULES263.copper_golem.placement === 'NO_RESTRICTIONS' && SPAWN_RULES263.tadpole.placement === 'NO_RESTRICTIONS' &&
    SPAWN_RULES263.warden.placement === 'NO_RESTRICTIONS' && SPAWN_RULES263.zombie_nautilus.placement === 'NO_RESTRICTIONS');
  // real biome fixture: no spawns_by_category entry for any natural:false mob
  const biomeDir = root + 'tests/fixtures/263-data/data/minecraft/worldgen/biome';
  const naturalInBiomes = new Set();
  const biomeFiles = fs.readdirSync(biomeDir).filter((f) => f.endsWith('.json'));
  let biomeCount = 0;
  for (const file of biomeFiles) {
    const j = JSON.parse(fs.readFileSync(biomeDir + '/' + file, 'utf8'));
    const arg = j.attributes?.['minecraft:gameplay/natural_mob_spawns']?.argument || {};
    for (const list of Object.values(arg.spawns_by_category || {})) {
      for (const e of list || []) naturalInBiomes.add(bare(e.type));
    }
    biomeCount++;
  }
  const notNatural = Object.values(RULES_JSON.rules).filter((r) => r.natural === false);
  ok('23 natural:false mobs audited against 67 real biome spawn lists', notNatural.length === 23 && biomeFiles.length === 67 && biomeCount === 67, `${notNatural.length}/${biomeFiles.length}`);
  ok('all 23 natural:false mobs have zero entries in real biome spawns_by_category',
    notNatural.every((r) => !naturalInBiomes.has(r.name)), notNatural.filter((r) => naturalInBiomes.has(r.name)).map((r) => r.name).join(','));
  ok('16 natural mobs all appear in real biome spawn lists',
    Object.values(RULES_JSON.rules).filter((r) => r.natural).length === 16 &&
    Object.values(RULES_JSON.rules).filter((r) => r.natural).every((r) => naturalInBiomes.has(r.name)));
  ok('every non-natural rule still records its real source', notNatural.every((r) => r.source && r.source !== 'biome' && Array.isArray(r.sources) && (r.sources.length > 0 || r.source === 'special')));
  ok('ADDED_MOB_RUST_READY still exposes a boolean flag for every added mob', ADDED_MOB_TYPES.length === 39 && ADDED_MOB_TYPES.every((t) => typeof ADDED_MOB_RUST_READY[t] === 'boolean' && isAddedMobRustReady(t) === ADDED_MOB_RUST_READY[t]));
}

console.log(`entity-approx263: ${passed} passed, ${failed} failed`);
if (failed) { console.error(failures.join('\n')); process.exit(1); }
