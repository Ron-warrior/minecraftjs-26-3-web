// Live natural-spawn checks for the 39 added 26.3 mobs: exercises Mobs.trySpawn
// and trySpawnNether against mock 26.3 chunk biome grids (surface, cave and
// Nether) and checks the new mobs appear from natural spawning.
// Run: node tests/test-natural-live263.mjs
import fs from 'node:fs';
import { Mobs } from '../app/js/local/mobs.js';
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
const BIOMES = load('app/data/mc263-biomes.json').biomes;
initBlocks(BLOCKS, SHAPES);
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18: BLOCKS, items18: ITEMS });
initEntitiesLive263({ entities263 });
initBiomes263({ biomes: BIOMES });

const biomeId = (name) => {
  const b = BIOMES.find((x) => x && String(x.name).replace(/^minecraft:/, '') === name);
  if (!b) throw new Error('missing biome ' + name);
  return b.id;
};

let passed = 0, failed = 0;
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

function makeServer(opts = {}) {
  const s = Object.create(Object.getPrototypeOf({}));
  const dim = opts.dim ?? 0;
  s.blocks = BLOCKS;
  s.sent = [];
  s.send = () => {};
  s.syncInventory = () => {}; s.markDirty = () => {}; s.stat = () => {}; s.achUnlock = () => {};
  s.addToPlayer = () => {}; s.addEffect = () => {}; s.addFx = () => {}; s.spawnXp = () => {};
  s.spawnOrb = () => {}; s.onAcquire = () => {}; s.onMobKilledByPlayer = () => {};
  s.closeTrade = () => {}; s.dismountHorse = () => {}; s.dismountPig = () => {};
  s.playSound = () => {}; s.sound = () => {}; s.sendParticle = () => {}; s.spawnParticle = () => {};
  s.knockback = () => {}; s.explode = () => {}; s.worldEvent = () => {};
  s.isStairs = () => false; s.isCreative = () => false; s.noHarm = () => false;
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { data: { blocks: BLOCKS, items: ITEMS } }, items: { maxStack: () => 64 } };
  s.gameMode = 0; s.difficulty = 2; s.dim = dim; s.tickN = 1;
  s.time = opts.time ?? 6000;
  s.raining = false; s.thundering = false;
  s.health = 20; s.food = 20; s.sat = 5; s.health = 20; s.hurtCd = 0;
  s.seed = '42'; s.seedString = '42'; s.nextEid = 10000;
  s.pos = { x: 8.5, y: opts.posY ?? 64.2, z: 8.5, yaw: 0, pitch: 0, onGround: true };
  s.rules = { doMobSpawning: true, doMobLoot: true, doMobGriefing: true, mobGriefing: true, doEntityDrops: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.savedMobs = [];
  s.drops = new Map(); s.shots = new Map(); s.snows = new Map(); s.pearls = new Map(); s.potions = new Map(); s.rockets = new Map();
  s.ridingHorse = -1; s.ridingPig = -1; s.ridingBoat = -1; s.ridingCart = -1;
  s.effects = new Set(); s.crystals = null; s.wb = {}; s._smeltXp = 0; s.portalT = 0; s.portalCd = 0;
  s.air = 300; s.fallStart = null; s.blockT = 0; s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.score = null; s.stats = {}; s.achs = new Set(); s.glowQ = null;
  s.spawnDrop = () => 0; s.damage = () => true; s.fireArrow = () => ({});
  s.worldType = 'default';
  s.gen = { biomeAt: () => opts.legacyBiome ?? 1 };
  s.mapBiome263 = () => -1;
  s.key = (cx, cz) => dim + ':' + cx + ',' + cz;
  const floorY = opts.floorY ?? 63;
  const surfaceId = opts.surfaceId ?? 2;
  const wet = !!opts.water;
  const ceiling = opts.ceiling;
  s.getBlock = (x, y, z) => {
    y = Math.floor(y);
    if (wet && y >= floorY && y < floorY + (opts.waterDepth || 1)) return 8 << 4;
    if (y === floorY) return (wet ? 8 : surfaceId) << 4;
    if (opts.lavaY !== undefined && y === opts.lavaY) return 10 << 4;
    if (opts.lavaY !== undefined && y === opts.lavaY + 1) return 0;
    if (y < floorY) return (opts.bottomId ?? 1) << 4;
    if (ceiling !== undefined && y === ceiling) return 1 << 4;
    return 0;
  };
  s.blockDef = (id) => regBlocks[id] || regBlocks[0] || {};
  s.chunks = new Map();
  s.chunks.has = () => true;
  const bio = biomeId(opts.biome);
  const makeChunk = () => {
    const cell = new Uint8Array(1536).fill(bio);
    const surface = new Uint8Array(256).fill(bio);
    return { biomes263: cell, biomes: surface, stateFormat: 'mc263', minY: -64, height: 384, sections263: new Array(24).fill(null), x: 0, z: 0, d: dim };
  };
  s.chunks.get = () => makeChunk();
  s.chunkAt = () => makeChunk();
  s.mobs = null;
  return s;
}

function collectSpawns(opts, ticks = 400, nether = false) {
  const s = makeServer(opts);
  s.mobs = new Mobs(s);
  if (opts.nearWater) s.mobs.waterNear = () => true;
  const seen = new Set();
  const saveSpawn = s.mobs.spawn.bind(s.mobs);
  s.mobs.spawn = (type, x, y, z) => { seen.add(type); return saveSpawn(type, x, y, z); };
  for (let i = 0; i < ticks; i++) {
    s.mobs.list.clear();
    s.time = opts.time ?? 6000;
    if (nether) s.mobs.trySpawnNether(); else s.mobs.trySpawn();
  }
  return seen;
}

// Surface day creatures (desert camel, savanna armadillo, taiga fox,
// bamboo jungle panda, frozen peaks goat, swamp frog).
const DAY = [
  ['desert', 127, 'camel', { surfaceId: 12, legacyBiome: 2 }],
  ['savanna', 122, 'armadillo', { surfaceId: 2, legacyBiome: 35 }],
  ['taiga', 133, 'fox', { surfaceId: 2, legacyBiome: 5 }],
  ['bamboo_jungle', 142, 'panda', { surfaceId: 2, legacyBiome: 21 }],
  ['frozen_peaks', 137, 'goat', { surfaceId: 1, legacyBiome: 12 }],
  ['swamp', 134, 'frog', { surfaceId: 2, legacyBiome: 6, nearWater: true }],
];
for (const [biome, type, name, extra] of DAY) {
  const seen = collectSpawns({ biome, time: 6000, ...extra }, 500);
  ok(`natural day spawn ${biome}: ${name} (${type})`, seen.has(type), JSON.stringify([...seen]));
}

// Ocean nautilus in water.
{
  const seen = collectSpawns({ biome: 'ocean', time: 6000, water: true, waterDepth: 4, floorY: 55, posY: 60.2, legacyBiome: 0 }, 500);
  ok('natural water spawn ocean: nautilus (141)', seen.has(141), JSON.stringify([...seen]));
}

// Night monsters under a dark roof: desert parched, swamp bogged, crimson
// hoglin/piglin in the Nether.
for (const [biome, types, extra] of [
  ['desert', [143], { surfaceId: 12, legacyBiome: 2 }],
  ['swamp', [125], { surfaceId: 2, legacyBiome: 6 }],
]) {
  const seen = collectSpawns({ biome, time: 18000, ...extra }, 900);
  for (const t of types) ok(`natural night spawn ${biome}: type ${t}`, seen.has(t), JSON.stringify([...seen]));
}

// Nether: crimson_forest hoglin/piglin and strider (creature).
{
  const seen = collectSpawns({ biome: 'crimson_forest', dim: -1, floorY: 32, posY: 33.2, time: 6000, surfaceId: 87, lavaY: 30, legacyBiome: 1 }, 900, true);
  ok('natural nether spawn crimson_forest: hoglin (138)', seen.has(138), JSON.stringify([...seen]));
  ok('natural nether spawn crimson_forest: piglin (144)', seen.has(144), JSON.stringify([...seen]));
  ok('natural nether spawn crimson_forest: strider (150)', seen.has(150), JSON.stringify([...seen]));
}

// Underground biomes: sulfur_caves sulfur cube, lush_caves axolotl, and glow
// squid in underground water.
{
  const seen = collectSpawns({ biome: 'sulfur_caves', floorY: 20, posY: 21.2, ceiling: 100, time: 6000, surfaceId: 1, legacyBiome: 1 }, 700);
  ok('natural cave spawn sulfur_caves: sulfur_cube (151)', seen.has(151), JSON.stringify([...seen]));
}
{
  const seen = collectSpawns({ biome: 'lush_caves', floorY: -20, posY: -18.8, water: true, bottomId: 82, ceiling: 100, time: 6000, legacyBiome: 1 }, 900);
  ok('natural cave spawn lush_caves: axolotl (123)', seen.has(123), JSON.stringify([...seen]));
}
{
  const seen = collectSpawns({ biome: 'plains', floorY: 20, posY: 21.2, water: true, ceiling: 100, time: 6000, legacyBiome: 1 }, 900);
  ok('natural underground water spawn: glow_squid (136)', seen.has(136), JSON.stringify([...seen]));
}

// biome263At helper reads native 1536-cell grids including the y section.
{
  const s = makeServer({ biome: 'desert' });
  s.mobs = new Mobs(s);
  s.chunks.get = () => {
    const cell = new Uint8Array(1536).fill(biomeId('plains'));
    cell[8 * 64 + 0] = biomeId('desert');
    return { biomes263: cell, minY: -64, height: 384, stateFormat: 'mc263' };
  };
  ok('biome263At samples y section (y=64)', s.mobs.biome263At(0, 64, 0) === biomeId('desert'), String(s.mobs.biome263At(0, 64, 0)));
  ok('biome263At samples other y section (y=0)', s.mobs.biome263At(0, 0, 0) === biomeId('plains'), String(s.mobs.biome263At(0, 0, 0)));
}

console.log(`natural-live263: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
