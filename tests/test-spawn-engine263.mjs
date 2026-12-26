// Spawn engine rules for the 39 added 26.3 mobs: exercises Mobs.trySpawn and
// trySpawnNether with the SPAWN_RULES263 predicates (biome, weight, group
// size, light range, height range, block/placement predicates).
// Run: node tests/test-spawn-engine263.mjs
import fs from 'node:fs';
import { Mobs } from '../app/js/local/mobs.js';
import { SPAWN_RULES263, spawnRule263 } from '../app/js/local/vanilla26/mob-spawn-data263.js';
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
const biomeId = (name) => {
  const b = BIOMES.biomes.find((x) => x && String(x.name).replace(/^minecraft:/, '') === name);
  if (!b) throw new Error('missing biome ' + name);
  return b.id;
};

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

function makeServer(opts = {}) {
  const dim = opts.dim ?? 0;
  const floorY = opts.floorY ?? 63;
  const surfaceId = opts.surfaceId ?? 2;
  const wet = !!opts.water;
  const s = {
    blocks: BLOCKS, sent: [], mobs: null, difficulty: 2, dim, tickN: 1, time: 6000,
    raining: false, thundering: false, health: 20, food: 20, sat: 5, hurtCd: 0,
    seed: '42', seedString: '42', nextEid: 10000,
    pos: { x: 8.5, y: opts.posY ?? (floorY + 1.2), z: 8.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doMobSpawning: true, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null },
    drops: new Map(), shots: new Map(), snows: new Map(), pearls: new Map(), potions: new Map(), rockets: new Map(),
    effects: new Set(), stats: {}, achs: new Set(), savedMobs: new Map(),
    gen: { biomeAt: () => opts.legacyBiome ?? 1 }, mapBiome263: () => -1,
    game: { username: 'Test', heldSlot: 0, gameMode: 0, assets: { data: { blocks: BLOCKS, items: ITEMS } } },
    isCreative: () => false, noHarm: () => false,
    send: () => {}, syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, addToPlayer() {}, addEffect() {},
    addFx() {}, spawnXp() {}, spawnOrb() {}, onAcquire() {}, onMobKilledByPlayer() {}, closeTrade() {},
    dismountHorse() {}, dismountPig() {}, playSound() {}, sound() {}, sendParticle() {}, spawnParticle() {},
    knockback() {}, explode() {}, worldEvent() {},
    spawnDrop: () => 1, damage: () => true, fireArrow: () => ({}),
    isStairs: () => false,
  };
  s.getBlock = (x, y, z) => {
    y = Math.floor(y);
    if (wet && y >= floorY && y < floorY + (opts.waterDepth || 1)) return 8 << 4;
    if (y === floorY) return (wet ? 8 : surfaceId) << 4;
    if (opts.lavaY !== undefined && y === opts.lavaY) return 10 << 4;
    if (opts.lavaY !== undefined && y === opts.lavaY + 1) return 0;
    if (y < floorY) return (opts.bottomId ?? 1) << 4;
    if (opts.ceiling !== undefined && y === opts.ceiling) return 1 << 4;
    if (opts.torch && Math.floor(x) === Math.floor(opts.torch.x) && y === Math.floor(opts.torch.y) && Math.floor(z) === Math.floor(opts.torch.z)) return 50 << 4;
    return 0;
  };
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.chunks = new Map(); s.chunks.has = () => true;
  const bio = biomeId(opts.biome);
  const chunk = () => ({ biomes263: new Uint8Array(1536).fill(bio), biomes: new Uint8Array(256).fill(bio), stateFormat: 'mc263', minY: -64, height: 384, sections263: new Array(24).fill(null), x: 0, z: 0, d: dim });
  s.chunks.get = () => chunk();
  s.chunkAt = () => chunk();
  s.key = (cx, cz) => dim + ':' + cx + ',' + cz;
  s.mobs = new Mobs(s);
  if (opts.nearWater) s.mobs.waterNear = () => true;
  return s;
}

// Runs trySpawn/trySpawnNether many times; returns per-trial groups and the
// list of spawned mob objects (to inspect natural variant defaults).
function collect(opts, trials = 600, nether = false) {
  const s = makeServer(opts);
  const groups = [];
  const mobs = [];
  const orig = s.mobs.spawn.bind(s.mobs);
  s.mobs.spawn = (type, x, y, z) => { const m = orig(type, x, y, z); mobs.push(m); return m; };
  let rayUsed = false;
  s.chunks.has = () => { if (rayUsed) return false; rayUsed = true; return true; };
  for (let i = 0; i < trials; i++) {
    s.mobs.list.clear();
    s.health = 20; s.time = opts.time ?? 6000;
    rayUsed = false;
    const before = mobs.length;
    if (nether) s.mobs.trySpawnNether(); else s.mobs.trySpawn();
    groups.push(mobs.slice(before).map((m) => m.type));
  }
  return { s, groups, mobs, seen: new Set(mobs.map((m) => m.type)) };
}

// ---- 1. rules table is the engine source --------------------------------
ok('spawn rules cover 39 mobs', Object.keys(SPAWN_RULES263).length === 39);
ok('rule lookup by name and type', spawnRule263('frog') === SPAWN_RULES263.frog && spawnRule263(134) === SPAWN_RULES263.frog);
ok('sniffer rule is egg-only (never natural)', spawnRule263('sniffer').natural === false && spawnRule263('sniffer').source === 'egg');

// ---- 2. biome predicates ------------------------------------------------
{
  const desert = collect({ biome: 'desert', surfaceId: 12, legacyBiome: 2 }, 1600);
  ok('desert day spawns camel naturally', desert.seen.has(127), JSON.stringify([...desert.seen]));
  ok('desert camel groups are 1 (min=max=1)', desert.groups.filter((g) => g.includes(127)).every((g) => g.filter((t) => t === 127).length === 1));
  const plains = collect({ biome: 'plains', surfaceId: 2, legacyBiome: 1 }, 1500);
  ok('plains never spawns camel/goat/axolotl/hoglin/strider (rule biome list)', ![127, 137, 123, 138, 150].some((t) => plains.seen.has(t)), JSON.stringify([...plains.seen]));
  const swamp = collect({ biome: 'swamp', surfaceId: 2, legacyBiome: 6, nearWater: true }, 1400);
  ok('swamp day spawns frog', swamp.seen.has(134), JSON.stringify([...swamp.seen]));
  const frogs = swamp.mobs.filter((m) => m.type === 134);
  ok('swamp frog default variant is temperate (0)', frogs.length > 0 && frogs.every((m) => m.frogVariant === 0), JSON.stringify(frogs.map((m) => m.frogVariant)));
  const mg = collect({ biome: 'mangrove_swamp', surfaceId: 2, legacyBiome: 6, nearWater: true }, 1400);
  ok('mangrove_swamp spawns frog', mg.seen.has(134), JSON.stringify([...mg.seen]));
  const mgFrogs = mg.mobs.filter((m) => m.type === 134);
  ok('mangrove_swamp frog variant is warm (1)', mgFrogs.length > 0 && mgFrogs.every((m) => m.frogVariant === 1), JSON.stringify(mgFrogs.map((m) => m.frogVariant)));
  const mgNoWater = collect({ biome: 'mangrove_swamp', surfaceId: 2, legacyBiome: 6, nearWater: false }, 1600);
  ok('frog needs water nearby (block predicate)', !mgNoWater.seen.has(134), JSON.stringify([...mgNoWater.seen]));
  const cold = collect({ biome: 'snowy_plains', surfaceId: 80, legacyBiome: 12 }, 400);
  ok('frog never spawns in snowy_plains', !cold.seen.has(134), JSON.stringify([...cold.seen]));
}

// ---- 3. height + block predicates ---------------------------------------
{
  const high = collect({ biome: 'frozen_peaks', surfaceId: 1, legacyBiome: 12, floorY: 63 }, 1400);
  ok('frozen_peaks high ground spawns goat', high.seen.has(137), JSON.stringify([...high.seen]));
  const low = collect({ biome: 'frozen_peaks', surfaceId: 1, legacyBiome: 12, floorY: 20, posY: 21.2 }, 1400);
  ok('goat height range min 60 blocks low peaks spawn (y=21)', !low.seen.has(137), JSON.stringify([...low.seen]));
  const grass = collect({ biome: 'desert', surfaceId: 2, legacyBiome: 2 }, 800);
  ok('camel needs sand/sandstone/terracotta floor (no camel on grass desert)', !grass.seen.has(127), JSON.stringify([...grass.seen]));
}

// ---- 4. axolotl: lush caves water below y=0 -----------------------------
{
  const under = collect({ biome: 'lush_caves', floorY: -20, posY: -18.8, water: true, bottomId: 82, ceiling: 100, legacyBiome: 1 }, 1600);
  ok('lush_caves below y=0 water spawns axolotl', under.seen.has(123), JSON.stringify([...under.seen]));
  const ax = under.mobs.filter((m) => m.type === 123);
  ok('axolotl spawn y is below 0', ax.length > 0 && ax.every((m) => m.y <= 0), JSON.stringify(ax.map((m) => m.y)));
  const above = collect({ biome: 'lush_caves', floorY: 20, posY: 21.2, water: true, ceiling: 100, legacyBiome: 1 }, 1600);
  ok('lush_caves above y=0 water never spawns axolotl', !above.seen.has(123), JSON.stringify([...above.seen]));
  const dry = collect({ biome: 'lush_caves', floorY: -20, posY: -18.8, water: false, ceiling: 100, surfaceId: 1, legacyBiome: 1 }, 900);
  ok('lush_caves dry floor never spawns axolotl', !dry.seen.has(123), JSON.stringify([...dry.seen]));
}

// ---- 5. glow squid: dark underground water only -------------------------
{
  const dark = collect({ biome: 'plains', floorY: 20, posY: 21.2, water: true, ceiling: 100, legacyBiome: 1 }, 1600);
  ok('dark underground water spawns glow squid', dark.seen.has(136), JSON.stringify([...dark.seen]));
  // Direct rule check: same cell dark passes, a neighboring torch (id 50 emits 14) fails.
  const darkSrv = makeServer({ biome: 'plains', floorY: 20, water: true, ceiling: 100 });
  const litSrv = makeServer({ biome: 'plains', floorY: 20, water: true, ceiling: 100, torch: { x: 10, y: 22, z: 10 } });
  ok('glow squid light 0 predicate passes dark water cell', darkSrv.mobs._ruleOk263(spawnRule263('glow_squid'), 10, 21, 10) === true);
  ok('glow squid light 0 predicate rejects lit water cell', litSrv.mobs._ruleOk263(spawnRule263('glow_squid'), 10, 21, 10) === false);
  const shallowFloor = collect({ biome: 'plains', floorY: 40, posY: 41.2, water: true, ceiling: 100, legacyBiome: 1 }, 1600);
  ok('glow squid height max 30 rejects y>30 water', !shallowFloor.seen.has(136), JSON.stringify([...shallowFloor.seen]));
}

// ---- 6. hoglin / piglin / strider in the Nether -------------------------
{
  const crab = collect({ biome: 'crimson_forest', dim: -1, floorY: 32, posY: 33.2, surfaceId: 87, lavaY: 30, legacyBiome: 1 }, 5000, true);
  ok('crimson_forest spawns hoglin', crab.seen.has(138), JSON.stringify([...crab.seen]));
  ok('crimson_forest spawns piglin', crab.seen.has(144), JSON.stringify([...crab.seen]));
  ok('crimson_forest lava spawns strider', crab.seen.has(150), JSON.stringify([...crab.seen]));
  const hoglinSizes = crab.groups.filter((g) => g.includes(138)).map((g) => g.filter((t) => t === 138).length);
  const piglinSizes = crab.groups.filter((g) => g.includes(144)).map((g) => g.filter((t) => t === 144).length);
  const striderSizes = crab.groups.filter((g) => g.includes(150)).map((g) => g.filter((t) => t === 150).length);
  ok('hoglin groups stay within 1..4 and include 3..4', hoglinSizes.every((n) => n >= 1 && n <= 4) && hoglinSizes.some((n) => n >= 3), JSON.stringify(hoglinSizes.slice(0, 20)));
  ok('piglin groups stay within 1..4 and include 3..4', piglinSizes.every((n) => n >= 1 && n <= 4) && piglinSizes.some((n) => n >= 3), JSON.stringify(piglinSizes.slice(0, 20)));
  ok('strider groups are 1..2', striderSizes.length > 0 && striderSizes.every((n) => n >= 1 && n <= 2), JSON.stringify(striderSizes.slice(0, 20)));
  const noLava = collect({ biome: 'crimson_forest', dim: -1, floorY: 32, posY: 33.2, surfaceId: 87, legacyBiome: 1 }, 3000, true);
  ok('strider needs lava (IN_LAVA predicate)', !noLava.seen.has(150), JSON.stringify([...noLava.seen]));
  const basaltWrong = collect({ biome: 'crimson_forest', dim: -1, floorY: 32, posY: 33.2, surfaceId: 2, lavaY: 30, legacyBiome: 1 }, 3000, true);
  ok('hoglin/piglin need crimson floor (block predicate)', !basaltWrong.seen.has(138) && !basaltWrong.seen.has(144), JSON.stringify([...basaltWrong.seen]));
}

// ---- 7. light 0 monster rules (parched / bogged) ------------------------
{
  const desert = collect({ biome: 'desert', surfaceId: 12, legacyBiome: 2, time: 18000 }, 2000);
  ok('dark desert night spawns parched', desert.seen.has(143), JSON.stringify([...desert.seen]));
  const parchedSizes = desert.groups.filter((g) => g.includes(143)).map((g) => g.filter((t) => t === 143).length);
  ok('parched groups stay within 1..4 and include a full group', parchedSizes.every((n) => n >= 1 && n <= 4) && parchedSizes.some((n) => n === 4), JSON.stringify(parchedSizes.slice(0, 20)));
  const parchedDark = makeServer({ biome: 'desert', surfaceId: 12, floorY: 63 });
  const parchedLit = makeServer({ biome: 'desert', surfaceId: 12, floorY: 63, torch: { x: 10, y: 65, z: 10 } });
  ok('parched light 0 predicate passes dark cell', parchedDark.mobs._ruleLightOk263(spawnRule263('parched'), 10, 64, 10) === true);
  ok('parched light 0 predicate rejects torch-lit cell', parchedLit.mobs._ruleLightOk263(spawnRule263('parched'), 10, 64, 10) === false);
  const swamp = collect({ biome: 'swamp', surfaceId: 2, legacyBiome: 6, time: 18000 }, 2000);
  ok('dark swamp night spawns bogged', swamp.seen.has(125), JSON.stringify([...swamp.seen]));
}

// ---- 8. sulfur cube: sulfur caves dark floor below y=30 ------------------
{
  const cave = collect({ biome: 'sulfur_caves', floorY: 20, posY: 21.2, ceiling: 100, surfaceId: 1, legacyBiome: 1 }, 1400);
  ok('sulfur_caves dark floor spawns sulfur_cube', cave.seen.has(151), JSON.stringify([...cave.seen]));
  const sulfurSizes = cave.groups.filter((g) => g.includes(151)).map((g) => g.filter((t) => t === 151).length);
  ok('sulfur_cube groups stay within 1..4 and include 2..4', sulfurSizes.every((n) => n >= 1 && n <= 4) && sulfurSizes.some((n) => n >= 2), JSON.stringify(sulfurSizes.slice(0, 20)));
  const tooHigh = collect({ biome: 'sulfur_caves', floorY: 40, posY: 41.2, ceiling: 100, surfaceId: 1, legacyBiome: 1 }, 900);
  ok('sulfur_cube height max 30 rejects y>30', !tooHigh.seen.has(151), JSON.stringify([...tooHigh.seen]));
}

// ---- 9. nautilus water rule / group size 1 ------------------------------
{
  const ocean = collect({ biome: 'ocean', water: true, waterDepth: 4, floorY: 55, posY: 60.2, legacyBiome: 0 }, 1400);
  ok('ocean water spawns nautilus', ocean.seen.has(141), JSON.stringify([...ocean.seen]));
  ok('nautilus spawns alone (1..1)', ocean.groups.filter((g) => g.includes(141)).every((g) => g.filter((t) => t === 141).length === 1));
  const oceanDry = collect({ biome: 'ocean', water: false, floorY: 55, posY: 60.2, surfaceId: 12, legacyBiome: 0 }, 600);
  ok('nautilus never spawns out of water', !oceanDry.seen.has(141), JSON.stringify([...oceanDry.seen]));
}

// ---- 10. non-natural mobs never spawn naturally -------------------------
{
  const NON_NATURAL = Object.values(SPAWN_RULES263).filter((r) => !r.natural).map((r) => r.type);
  ok('23 non-natural added mobs flagged', NON_NATURAL.length === 23, String(NON_NATURAL.length));
  const biomes = ['plains', 'desert', 'swamp', 'forest', 'pale_garden', 'soul_sand_valley', 'lush_caves', 'ocean'];
  let leaked = [];
  for (const biome of biomes) {
    const water = biome === 'ocean' || biome === 'lush_caves';
    const r = collect({ biome, water, surfaceId: 2, legacyBiome: 1, nearWater: true, ceiling: biome === 'lush_caves' ? 100 : undefined, floorY: biome === 'lush_caves' ? -20 : 63, posY: biome === 'lush_caves' ? -18.8 : 64.2 }, 400);
    for (const t of NON_NATURAL) if (r.seen.has(t)) leaked.push(`${biome}:${t}`);
  }
  ok('non-natural mobs (incl. sniffer) never spawn naturally', leaked.length === 0, leaked.join(','));
  const nether = collect({ biome: 'soul_sand_valley', dim: -1, floorY: 32, posY: 33.2, surfaceId: 87, legacyBiome: 1 }, 600, true);
  for (const t of NON_NATURAL) if (nether.seen.has(t)) leaked.push(`soul_sand_valley:${t}`);
  ok('non-natural mobs never spawn in the Nether', !leaked.some((x) => x.startsWith('soul_sand_valley')), leaked.join(','));
}

// ---- 11. weight selection respects weights ------------------------------
{
  const r = collect({ biome: 'savanna', surfaceId: 2, legacyBiome: 35 }, 4000);
  const armadillos = r.mobs.filter((m) => m.type === 122).length;
  const armGroups = r.groups.filter((g) => g.includes(122));
  const armSizes = armGroups.map((g) => g.filter((t) => t === 122).length);
  ok('savanna spawns armadillo packs up to 2..3 (fixture group size)', armadillos > 0 && armSizes.every((n) => n >= 1 && n <= 3) && armSizes.some((n) => n >= 2), `groups=${armGroups.length} sizes=${JSON.stringify(armSizes.slice(0, 20))}`);
}

console.log(`spawn-engine263: ${passed} passed, ${failed} failed`);
if (failed) { console.error(failures.slice(0, 20).join('\n')); process.exit(1); }
