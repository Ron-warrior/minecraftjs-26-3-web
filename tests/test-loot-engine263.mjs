// Shared 26.3 block-loot rule engine checks (legacy drops263 + new row drops).
//
// Exercises the fields emitted by tools/loot-compact263.mjs through the live
// LocalServer drop path (dropsFor263Row / dropForBlock):
//   * ordered alternatives groups (alt): first passing rule wins
//   * silk / shears / inverted-tool exclusions (silk-only vs exclude both)
//   * uniform / binomial counts, conditional setCountIf providers
//   * apply_bonus formulas: ore_drops, uniform_bonus_count (+multiplier),
//     binomial_with_bonus_count (runs at level 0 with or without a tool)
//   * fortuneState guards on apply_bonus
//   * limit_count clamps, negative uniform min
//   * match_block state guards (tnt, slabs, doors, beds, crops)
//   * location_check neighbour checks (tall_grass, large_fern)
//   * direct 3-arg dropsFor263Row calls stay state-agnostic
//
// Run: node tests/test-loot-engine263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const nameOf = (it) => bare(itemName263(it.id, it.damage || 0));

function makeServer() {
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
  s.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null) };
  s.rules = { doTileDrops: true };
  s.dims = 0; s.dim = 0;
  s.nextEid = 1000;
  s.drops = new Map();
  s.spawnDrop = (x, y, z, item) => {
    const id = s.nextEid++;
    s.drops.set(id, { x, y, z, item: { ...item } });
    return id;
  };
  s.spawnXp = () => {};
  s.markDirty = () => {};
  s._world = new Map();
  s.getBlock = (x, y, z) => s._world.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = () => true;
  s.isOpaqueCube = () => true;
  s.supportFaceOk = () => true;
  s.enchLvlOf = (tool, id) => (tool && tool.ench && tool.ench[id]) ? tool.ench[id] : 0;
  s.mod = { loot: new Map() };
  s.banners = new Map();
  s.shulkers = new Map();
  s.skulls = new Map();
  s.beehives = new Map();
  s.chestLoot = new Map();
  s.decoratedPots = new Map();
  s.beacons = new Map();
  s.pots = new Map();
  s.jukes = new Map();
  return s;
}
const server = makeServer();

const SHEARS = { id: 359, count: 1, damage: 0 };
const SILK = { id: 278, count: 1, damage: 0, ench: { 33: 1 } };
const FORTUNE1 = { id: 278, count: 1, damage: 0, ench: { 35: 1 } };
const FORTUNE3 = { id: 278, count: 1, damage: 0, ench: { 35: 3 } };
const PLAIN_PICK = { id: 278, count: 1, damage: 0 };

// Deterministic random sources.
const riZero = () => 0;                          // nextInt: minimum roll
const riMax = (n) => (n <= 1 ? 0 : n - 1);       // nextInt: maximum roll
const riMid = (n) => Math.floor(n / 2);
// Pass random_chance (ri(1000000) -> 0) and max every small count roll.
const riPassMax = (n) => (n >= 1000000 ? 0 : (n <= 1 ? 0 : n - 1));

function withRandom(value, fn) {
  const orig = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = orig; }
}

const propMatch = (props, want) =>
  Object.entries(want || {}).every(([k, v]) => String(props[k]) === String(v));

// Pick a real row + meta + props for a 26.3 block name: rich rows first, then
// legacy rows whose (id, meta) maps to that 26.3 name/state.
function pickTarget(name, wantProps = {}) {
  for (const row of blocks18) {
    if (row.name263 !== name) continue;
    for (let m = 0; m < 16; m++) {
      const s = blockStateFor(row.id, m);
      if (s && bare(s.name) === name && propMatch(s.properties, wantProps)) {
        return { row, meta: m, props: s.properties || {} };
      }
    }
  }
  for (const row of blocks18) {
    if (row.name263 !== undefined) continue;
    for (let m = 0; m < 16; m++) {
      const s = blockStateFor(row.id, m);
      if (s && bare(s.name) === name && propMatch(s.properties, wantProps)) {
        return { row, meta: m, props: s.properties || {} };
      }
    }
  }
  throw new Error('no row/meta for ' + name + ' ' + JSON.stringify(wantProps));
}

function cellFor(name, wantProps = {}) {
  for (const row of blocks18) {
    if (row.name263 !== undefined) continue;
    for (let m = 0; m < 16; m++) {
      const s = blockStateFor(row.id, m);
      if (s && bare(s.name) === name && propMatch(s.properties, wantProps)) {
        return ((row.id << 4) | m) & 0xffff;
      }
    }
  }
  return null;
}

function viewFor(target, name) {
  if (target.row.name263 !== undefined) return target.row;
  const entry = target.row.drops263 && target.row.drops263[name];
  return {
    id: target.row.id, name: target.row.name, name263: name,
    drops: entry && Array.isArray(entry.drops) ? entry.drops : [],
  };
}

const toNames = (list) => list.map((d) => ({ name: nameOf(d), count: d.count || 0 }));
const fmt = (list) => list.map((d) => d.name + 'x' + d.count).join(',');
const sorted = (list) => list.map((d) => d.name + 'x' + d.count).sort().join('|');
const sameDrops = (a, b) => sorted(a) === sorted(b);
const total = (list, name) => list.filter((d) => d.name === name).reduce((n, d) => n + d.count, 0);
const countOf = (list, name) => list.filter((d) => d.name === name).length;

function setWorld(world) {
  server._world = new Map(world || []);
  server.getBlock = (x, y, z) => server._world.get(x + ',' + y + ',' + z) || 0;
}

// Evaluate compiled rules directly with injected randInt and Math.random.
function evalRules(name, wantProps = {}, opts = {}) {
  const target = pickTarget(name, wantProps);
  const view = viewFor(target, name);
  const tool = opts.tool === undefined ? null : opts.tool;
  const ri = opts.ri || riZero;
  const rnd = opts.rnd === undefined ? 0 : opts.rnd;
  setWorld(opts.world || []);
  server._world.set('0,64,0', ((target.row.id << 4) | target.meta) & 0xffff);
  const out = withRandom(rnd, () =>
    server.dropsFor263Row(view, tool, ri, {
      x: 0, y: 64, z: 0, meta: target.meta,
      props: opts.props || target.props,
    }));
  return toNames(out);
}

// Evaluate through the real dropForBlock entry point (legacy cell / rich row).
function dropBlock(name, wantProps = {}, opts = {}) {
  const target = pickTarget(name, wantProps);
  const tool = opts.tool === undefined ? null : opts.tool;
  const rnd = opts.rnd === undefined ? 0 : opts.rnd;
  setWorld(opts.world || []);
  server._world.set('0,64,0', ((target.row.id << 4) | target.meta) & 0xffff);
  return withRandom(rnd, () => {
    server.drops.clear();
    server.dropForBlock(target.row.id, target.meta, 0, 64, 0, tool);
    return [...server.drops.values()].map((d) => ({ name: nameOf(d.item), count: d.item.count || 0 }));
  });
}

// ---------------------------------------------------------------------------
// 1. Alternatives groups (alt): first passing child wins, no double drops
// ---------------------------------------------------------------------------
{
  const silkFlint = dropBlock('gravel', {}, { rnd: 0.999999, tool: SILK });
  ok('gravel silk drops only gravel', sameDrops(silkFlint, [{ name: 'gravel', count: 1 }]), fmt(silkFlint));

  const low = dropBlock('gravel', {}, { rnd: 0 });
  ok('gravel F0 rnd0 drops flint only', sameDrops(low, [{ name: 'flint', count: 1 }]), fmt(low));

  const high = dropBlock('gravel', {}, { rnd: 0.2 });
  ok('gravel F0 rnd0.2 drops gravel only', sameDrops(high, [{ name: 'gravel', count: 1 }]), fmt(high));

  const f3 = dropBlock('gravel', {}, { rnd: 0.5, tool: FORTUNE3 });
  ok('gravel F3 rnd0.5 always drops flint only (chance 1.0)', sameDrops(f3, [{ name: 'flint', count: 1 }]), fmt(f3));

  const shears = dropBlock('gravel', {}, { rnd: 0.2, tool: SHEARS });
  ok('gravel shears uses normal chance branch (gravel at rnd0.2)',
    sameDrops(shears, [{ name: 'gravel', count: 1 }]), fmt(shears));

  for (let layer = 1; layer <= 8; layer++) {
    const p = { layers: String(layer) };
    const none = dropBlock('snow', p, { tool: null });
    ok(`snow layers=${layer} no tool drops ${layer} snowballs`,
      sameDrops(none, [{ name: 'snowball', count: layer }]), fmt(none));
    const sh = dropBlock('snow', p, { tool: SHEARS });
    ok(`snow layers=${layer} shears drops ${layer} snowballs`,
      sameDrops(sh, [{ name: 'snowball', count: layer }]), fmt(sh));
    const sk = dropBlock('snow', p, { tool: SILK });
    const want = layer <= 7 ? [{ name: 'snow', count: layer }] : [{ name: 'snow_block', count: 1 }];
    ok(`snow layers=${layer} silk drops ` + fmt(want), sameDrops(sk, want), fmt(sk));
  }

  const leafSilk = dropBlock('oak_leaves', {}, { tool: SILK });
  ok('oak_leaves silk drops only oak_leaves', sameDrops(leafSilk, [{ name: 'oak_leaves', count: 1 }]), fmt(leafSilk));
  const leafShears = dropBlock('oak_leaves', {}, { tool: SHEARS });
  ok('oak_leaves shears drops only oak_leaves', sameDrops(leafShears, [{ name: 'oak_leaves', count: 1 }]), fmt(leafShears));
  const leafNone = evalRules('oak_leaves', {}, { rnd: 0, ri: riZero });
  ok('oak_leaves no tool rnd0 drops sapling + stick(1) + apple, never leaves',
    sameDrops(leafNone, [{ name: 'oak_sapling', count: 1 }, { name: 'stick', count: 1 }, { name: 'apple', count: 1 }]),
    fmt(leafNone));
  const leafMid = dropBlock('oak_leaves', {}, { rnd: 0.04 });
  ok('oak_leaves F0 rnd0.04 drops only oak_sapling', sameDrops(leafMid, [{ name: 'oak_sapling', count: 1 }]), fmt(leafMid));
  const leafHigh = dropBlock('oak_leaves', {}, { rnd: 0.999999 });
  ok('oak_leaves F0 rnd0.999999 drops nothing', leafHigh.length === 0, fmt(leafHigh));

  const wheatRipe = dropBlock('wheat', { age: '7' }, { rnd: 0 });
  ok('wheat age7 rnd0 drops wheat x1 + wheat_seeds x4 (no fallback double drop)',
    sameDrops(wheatRipe, [{ name: 'wheat', count: 1 }, { name: 'wheat_seeds', count: 4 }]),
    fmt(wheatRipe));
  ok('wheat age7 rnd0 has one wheat_seeds stack only', countOf(wheatRipe, 'wheat_seeds') === 1, fmt(wheatRipe));
  const wheatYoung = dropBlock('wheat', { age: '3' }, { rnd: 0 });
  ok('wheat age3 drops only 1 wheat_seeds',
    sameDrops(wheatYoung, [{ name: 'wheat_seeds', count: 1 }]), fmt(wheatYoung));

  const cobNone = dropBlock('cobweb', {}, { tool: null });
  ok('cobweb no tool drops string only (not cobweb + string)',
    sameDrops(cobNone, [{ name: 'string', count: 1 }]), fmt(cobNone));
  const cobShears = dropBlock('cobweb', {}, { tool: SHEARS });
  ok('cobweb shears drops only cobweb', sameDrops(cobShears, [{ name: 'cobweb', count: 1 }]), fmt(cobShears));
  const cobSilk = dropBlock('cobweb', {}, { tool: SILK });
  ok('cobweb silk drops only cobweb', sameDrops(cobSilk, [{ name: 'cobweb', count: 1 }]), fmt(cobSilk));

  const shelfNone = dropBlock('bookshelf', {}, { tool: null });
  ok('bookshelf no tool drops 3 books', sameDrops(shelfNone, [{ name: 'book', count: 3 }]), fmt(shelfNone));
  const shelfSilk = dropBlock('bookshelf', {}, { tool: SILK });
  ok('bookshelf silk drops bookshelf', sameDrops(shelfSilk, [{ name: 'bookshelf', count: 1 }]), fmt(shelfSilk));

  const bushShears = dropBlock('dead_bush', {}, { tool: SHEARS });
  ok('dead_bush shears drops dead_bush only', sameDrops(bushShears, [{ name: 'dead_bush', count: 1 }]), fmt(bushShears));
  const bushNoneLow = evalRules('dead_bush', {}, { ri: riZero });
  ok('dead_bush no tool min roll drops nothing (stick count 0)', bushNoneLow.length === 0, fmt(bushNoneLow));
  const bushNoneHigh = evalRules('dead_bush', {}, { ri: riMax });
  ok('dead_bush no tool max roll drops 2 sticks', sameDrops(bushNoneHigh, [{ name: 'stick', count: 2 }]), fmt(bushNoneHigh));
}

// ---------------------------------------------------------------------------
// 2. Fortune formulas + crops + conditional set_count
// ---------------------------------------------------------------------------
{
  const oreF0 = evalRules('diamond_ore', {}, { tool: PLAIN_PICK, ri: riMax });
  ok('diamond_ore F0 drops 1 diamond', sameDrops(oreF0, [{ name: 'diamond', count: 1 }]), fmt(oreF0));
  const oreF1 = evalRules('diamond_ore', {}, { tool: FORTUNE1, ri: riMax });
  ok('diamond_ore F1 max roll drops 2 diamonds', sameDrops(oreF1, [{ name: 'diamond', count: 2 }]), fmt(oreF1));
  const oreF3 = evalRules('diamond_ore', {}, { tool: FORTUNE3, ri: riMax });
  ok('diamond_ore F3 max roll drops 4 diamonds', sameDrops(oreF3, [{ name: 'diamond', count: 4 }]), fmt(oreF3));
  const oreF3min = evalRules('diamond_ore', {}, { tool: FORTUNE3, ri: riZero });
  ok('diamond_ore F3 min roll drops 1 diamond', sameDrops(oreF3min, [{ name: 'diamond', count: 1 }]), fmt(oreF3min));
  const oreSilk = evalRules('diamond_ore', {}, { tool: SILK, ri: riMax });
  ok('diamond_ore silk drops diamond_ore', sameDrops(oreSilk, [{ name: 'diamond_ore', count: 1 }]), fmt(oreSilk));

  const redMax = evalRules('redstone_ore', {}, { tool: FORTUNE3, ri: riMax });
  ok('redstone_ore F3 max roll: uniform 4..5 + bonus 3 = 8 redstone',
    sameDrops(redMax, [{ name: 'redstone', count: 8 }]), fmt(redMax));
  const redMin = evalRules('redstone_ore', {}, { tool: FORTUNE3, ri: riZero });
  ok('redstone_ore F3 min roll = 4 redstone', sameDrops(redMin, [{ name: 'redstone', count: 4 }]), fmt(redMin));
  const redF0 = evalRules('redstone_ore', {}, { tool: PLAIN_PICK, ri: riMax });
  ok('redstone_ore F0 max roll = 5 redstone', sameDrops(redF0, [{ name: 'redstone', count: 5 }]), fmt(redF0));

  const melLow = evalRules('melon', {}, { tool: null, ri: riZero });
  ok('melon F0 min roll drops 3 melon_slice', sameDrops(melLow, [{ name: 'melon_slice', count: 3 }]), fmt(melLow));
  const melHigh = evalRules('melon', {}, { tool: null, ri: riMax });
  ok('melon F0 max roll drops 7 melon_slice', sameDrops(melHigh, [{ name: 'melon_slice', count: 7 }]), fmt(melHigh));
  const melF3 = evalRules('melon', {}, { tool: FORTUNE3, ri: riMax });
  ok('melon F3 max roll is capped at 9 melon_slice', sameDrops(melF3, [{ name: 'melon_slice', count: 9 }]), fmt(melF3));
  const melSilk = evalRules('melon', {}, { tool: SILK, ri: riMax });
  ok('melon silk drops melon', sameDrops(melSilk, [{ name: 'melon', count: 1 }]), fmt(melSilk));

  const glowLow = evalRules('glowstone', {}, { tool: null, ri: riZero });
  ok('glowstone F0 min roll drops 2 glowstone_dust', sameDrops(glowLow, [{ name: 'glowstone_dust', count: 2 }]), fmt(glowLow));
  const glowHigh = evalRules('glowstone', {}, { tool: null, ri: riMax });
  ok('glowstone F0 max roll drops 4 glowstone_dust', sameDrops(glowHigh, [{ name: 'glowstone_dust', count: 4 }]), fmt(glowHigh));
  const glowF3 = evalRules('glowstone', {}, { tool: FORTUNE3, ri: riMax });
  ok('glowstone F3 max roll is capped at 4 glowstone_dust', sameDrops(glowF3, [{ name: 'glowstone_dust', count: 4 }]), fmt(glowF3));
  const glowSilk = evalRules('glowstone', {}, { tool: SILK, ri: riMax });
  ok('glowstone silk drops glowstone', sameDrops(glowSilk, [{ name: 'glowstone', count: 1 }]), fmt(glowSilk));

  const seaLow = evalRules('sea_lantern', {}, { tool: null, ri: riZero });
  ok('sea_lantern F0 min roll drops 2 prismarine_crystals',
    sameDrops(seaLow, [{ name: 'prismarine_crystals', count: 2 }]), fmt(seaLow));
  const seaF3 = evalRules('sea_lantern', {}, { tool: FORTUNE3, ri: riMax });
  ok('sea_lantern F3 max roll is capped at 5 prismarine_crystals',
    sameDrops(seaF3, [{ name: 'prismarine_crystals', count: 5 }]), fmt(seaF3));
  const seaSilk = evalRules('sea_lantern', {}, { tool: SILK, ri: riMax });
  ok('sea_lantern silk drops sea_lantern', sameDrops(seaSilk, [{ name: 'sea_lantern', count: 1 }]), fmt(seaSilk));

  // uniform_bonus_count with bonusMultiplier 2 (short_grass/fern).
  const grassF0 = evalRules('short_grass', {}, { tool: null, ri: riPassMax, rnd: 0 });
  ok('short_grass F0 chance pass drops 1 wheat_seeds', sameDrops(grassF0, [{ name: 'wheat_seeds', count: 1 }]), fmt(grassF0));
  const grassF3 = evalRules('short_grass', {}, { tool: FORTUNE3, ri: riPassMax, rnd: 0 });
  ok('short_grass F3 bonusMultiplier 2 max roll drops 7 wheat_seeds',
    sameDrops(grassF3, [{ name: 'wheat_seeds', count: 7 }]), fmt(grassF3));
  const grassShears = evalRules('short_grass', {}, { tool: SHEARS, ri: riZero });
  ok('short_grass shears drops short_grass', sameDrops(grassShears, [{ name: 'short_grass', count: 1 }]), fmt(grassShears));
  const grassMiss = evalRules('short_grass', {}, { tool: null, ri: riMax, rnd: 0 });
  ok('short_grass random_chance fail drops nothing', grassMiss.length === 0, fmt(grassMiss));
  const fernF3 = evalRules('fern', {}, { tool: FORTUNE3, ri: riPassMax, rnd: 0 });
  ok('fern F3 bonusMultiplier 2 max roll drops 7 wheat_seeds',
    sameDrops(fernF3, [{ name: 'wheat_seeds', count: 7 }]), fmt(fernF3));
  const fernShears = evalRules('fern', {}, { tool: SHEARS, ri: riZero });
  ok('fern shears drops fern', sameDrops(fernShears, [{ name: 'fern', count: 1 }]), fmt(fernShears));

  const wheatF0max = evalRules('wheat', { age: '7' }, { tool: null, rnd: 0 });
  ok('wheat age7 F0 rnd0 = wheat x1 + 4 seeds',
    sameDrops(wheatF0max, [{ name: 'wheat', count: 1 }, { name: 'wheat_seeds', count: 4 }]), fmt(wheatF0max));
  const wheatF0min = evalRules('wheat', { age: '7' }, { tool: null, rnd: 0.6 });
  ok('wheat age7 F0 rnd0.6 = wheat x1 + 1 seed',
    sameDrops(wheatF0min, [{ name: 'wheat', count: 1 }, { name: 'wheat_seeds', count: 1 }]), fmt(wheatF0min));
  const wheatF3max = evalRules('wheat', { age: '7' }, { tool: FORTUNE3, rnd: 0 });
  ok('wheat age7 F3 rnd0 = wheat x1 + 7 seeds',
    sameDrops(wheatF3max, [{ name: 'wheat', count: 1 }, { name: 'wheat_seeds', count: 7 }]), fmt(wheatF3max));

  const carrotF0 = evalRules('carrots', { age: '7' }, { tool: null, rnd: 0 });
  ok('carrots age7 F0 rnd0 = carrot x1 + carrot x4 (two stacks)',
    sameDrops(carrotF0, [{ name: 'carrot', count: 1 }, { name: 'carrot', count: 4 }]), fmt(carrotF0));
  const carrotF0min = evalRules('carrots', { age: '7' }, { tool: null, rnd: 0.999999 });
  ok('carrots age7 F0 rnd0.999999 = carrot x1 + carrot x1',
    sameDrops(carrotF0min, [{ name: 'carrot', count: 1 }, { name: 'carrot', count: 1 }]), fmt(carrotF0min));
  const carrotF3 = evalRules('carrots', { age: '7' }, { tool: FORTUNE3, rnd: 0 });
  ok('carrots age7 F3 rnd0 = carrot x1 + carrot x7',
    sameDrops(carrotF3, [{ name: 'carrot', count: 1 }, { name: 'carrot', count: 7 }]), fmt(carrotF3));
  const carrotYoung = evalRules('carrots', { age: '3' }, { tool: null, rnd: 0 });
  ok('carrots age3 drops 1 carrot only', sameDrops(carrotYoung, [{ name: 'carrot', count: 1 }]), fmt(carrotYoung));

  const potatoF0 = evalRules('potatoes', { age: '7' }, { tool: null, ri: riZero, rnd: 0 });
  ok('potatoes age7 F0 rnd0 riMin = potato x1 + potato x4 + poisonous_potato',
    sameDrops(potatoF0, [{ name: 'potato', count: 1 }, { name: 'potato', count: 4 }, { name: 'poisonous_potato', count: 1 }]),
    fmt(potatoF0));
  const potatoNoPoison = evalRules('potatoes', { age: '7' }, { tool: null, ri: riMax, rnd: 0 });
  ok('potatoes age7 F0 rnd0 riMax = potato x1 + potato x4 (2% roll fails)',
    sameDrops(potatoNoPoison, [{ name: 'potato', count: 1 }, { name: 'potato', count: 4 }]), fmt(potatoNoPoison));
  const potatoF3 = evalRules('potatoes', { age: '7' }, { tool: FORTUNE3, ri: riZero, rnd: 0 });
  ok('potatoes age7 F3 rnd0 = potato x1 + potato x7 + poisonous_potato',
    sameDrops(potatoF3, [{ name: 'potato', count: 1 }, { name: 'potato', count: 7 }, { name: 'poisonous_potato', count: 1 }]),
    fmt(potatoF3));
  const potatoYoung = evalRules('potatoes', { age: '3' }, { tool: null, rnd: 0 });
  ok('potatoes age3 drops 1 potato only', sameDrops(potatoYoung, [{ name: 'potato', count: 1 }]), fmt(potatoYoung));

  const beetF0 = evalRules('beetroots', { age: '3' }, { tool: null, rnd: 0 });
  ok('beetroots age3 F0 rnd0 = beetroot x1 + 4 seeds',
    sameDrops(beetF0, [{ name: 'beetroot', count: 1 }, { name: 'beetroot_seeds', count: 4 }]), fmt(beetF0));
  const beetF3 = evalRules('beetroots', { age: '3' }, { tool: FORTUNE3, rnd: 0 });
  ok('beetroots age3 F3 rnd0 = beetroot x1 + 7 seeds',
    sameDrops(beetF3, [{ name: 'beetroot', count: 1 }, { name: 'beetroot_seeds', count: 7 }]), fmt(beetF3));
  const beetMin = evalRules('beetroots', { age: '3' }, { tool: null, rnd: 0.999999 });
  ok('beetroots age3 F0 rnd0.999999 = beetroot x1 + 1 seed',
    sameDrops(beetMin, [{ name: 'beetroot', count: 1 }, { name: 'beetroot_seeds', count: 1 }]), fmt(beetMin));
  const beetYoung = evalRules('beetroots', { age: '2' }, { tool: null, rnd: 0 });
  ok('beetroots age2 drops 1 beetroot_seeds only',
    sameDrops(beetYoung, [{ name: 'beetroot_seeds', count: 1 }]), fmt(beetYoung));

  const wartAge3F0min = evalRules('nether_wart', { age: '3' }, { tool: null, ri: riZero });
  ok('nether_wart age3 F0 min roll drops 2 nether_wart',
    sameDrops(wartAge3F0min, [{ name: 'nether_wart', count: 2 }]), fmt(wartAge3F0min));
  const wartAge3F3max = evalRules('nether_wart', { age: '3' }, { tool: FORTUNE3, ri: riMax });
  ok('nether_wart age3 F3 max roll drops 2..4 + bonus 3 = 7 nether_wart',
    sameDrops(wartAge3F3max, [{ name: 'nether_wart', count: 7 }]), fmt(wartAge3F3max));
  const wartAge3F3min = evalRules('nether_wart', { age: '3' }, { tool: FORTUNE3, ri: riZero });
  ok('nether_wart age3 F3 min roll drops 2 nether_wart',
    sameDrops(wartAge3F3min, [{ name: 'nether_wart', count: 2 }]), fmt(wartAge3F3min));
  const wartAge2F3 = evalRules('nether_wart', { age: '2' }, { tool: FORTUNE3, ri: riMax });
  ok('nether_wart age2 F3 ignores fortuneState and setCountIf: drops 1 nether_wart',
    sameDrops(wartAge2F3, [{ name: 'nether_wart', count: 1 }]), fmt(wartAge2F3));

  const cocoaRipe = dropBlock('cocoa', { age: '2' }, { tool: null });
  ok('cocoa age2 drops 3 cocoa_beans', sameDrops(cocoaRipe, [{ name: 'cocoa_beans', count: 3 }]), fmt(cocoaRipe));
  const cocoaYoung = dropBlock('cocoa', { age: '0' }, { tool: null });
  ok('cocoa age0 drops 1 cocoa_beans', sameDrops(cocoaYoung, [{ name: 'cocoa_beans', count: 1 }]), fmt(cocoaYoung));

  const stem7 = evalRules('melon_stem', { age: '7' }, { tool: null, rnd: 0.1 });
  ok('melon_stem age7 rnd0.1 drops 3 melon_seeds (p=0.5333)',
    sameDrops(stem7, [{ name: 'melon_seeds', count: 3 }]), fmt(stem7));
  const stem0mid = evalRules('melon_stem', { age: '0' }, { tool: null, rnd: 0.1 });
  ok('melon_stem age0 rnd0.1 drops nothing (p=0.0667, 0 successes)',
    stem0mid.length === 0, fmt(stem0mid));
  const stem0max = evalRules('melon_stem', { age: '0' }, { tool: null, rnd: 0 });
  ok('melon_stem age0 rnd0 drops 3 melon_seeds',
    sameDrops(stem0max, [{ name: 'melon_seeds', count: 3 }]), fmt(stem0max));
  const pstem7 = evalRules('pumpkin_stem', { age: '7' }, { tool: null, rnd: 0 });
  ok('pumpkin_stem age7 rnd0 drops 3 pumpkin_seeds',
    sameDrops(pstem7, [{ name: 'pumpkin_seeds', count: 3 }]), fmt(pstem7));
  const pstem0mid = evalRules('pumpkin_stem', { age: '0' }, { tool: null, rnd: 0.1 });
  ok('pumpkin_stem age0 rnd0.1 drops nothing', pstem0mid.length === 0, fmt(pstem0mid));
}

// ---------------------------------------------------------------------------
// 3. Negative uniform counts + limit_count
// ---------------------------------------------------------------------------
{
  const mushSilk = evalRules('brown_mushroom_block', {}, { tool: SILK });
  ok('brown_mushroom_block silk drops block',
    sameDrops(mushSilk, [{ name: 'brown_mushroom_block', count: 1 }]), fmt(mushSilk));
  const mushMin = evalRules('brown_mushroom_block', {}, { tool: null, ri: riZero });
  ok('brown_mushroom_block no tool uniform -6 min + limit min 0 drops nothing',
    mushMin.length === 0, fmt(mushMin));
  const mushMax = evalRules('brown_mushroom_block', {}, { tool: null, ri: riMax });
  ok('brown_mushroom_block no tool uniform max drops 2 brown_mushroom',
    sameDrops(mushMax, [{ name: 'brown_mushroom', count: 2 }]), fmt(mushMax));
  const mushOne = evalRules('brown_mushroom_block', {}, { tool: null, ri: () => 7 });
  ok('brown_mushroom_block no tool roll -6+7=1 drops 1 brown_mushroom',
    sameDrops(mushOne, [{ name: 'brown_mushroom', count: 1 }]), fmt(mushOne));
  const rmushMax = evalRules('red_mushroom_block', {}, { tool: null, ri: riMax });
  ok('red_mushroom_block no tool max drops 2 red_mushroom',
    sameDrops(rmushMax, [{ name: 'red_mushroom', count: 2 }]), fmt(rmushMax));
}

// ---------------------------------------------------------------------------
// 4. State guards: tnt, infested, doors, beds, slabs, double plants
// ---------------------------------------------------------------------------
{
  const tntOk = evalRules('tnt', {}, { props: { unstable: 'false' }, tool: null });
  ok('tnt unstable=false drops tnt', sameDrops(tntOk, [{ name: 'tnt', count: 1 }]), fmt(tntOk));
  const tntBad = evalRules('tnt', {}, { props: { unstable: 'true' }, tool: null });
  ok('tnt unstable=true drops nothing (match_block guard)', tntBad.length === 0, fmt(tntBad));
  const tntLegacy = dropBlock('tnt', {}, { tool: null });
  ok('tnt legacy row meta0 drops tnt', sameDrops(tntLegacy, [{ name: 'tnt', count: 1 }]), fmt(tntLegacy));

  const infSilk = dropBlock('infested_stone', {}, { tool: SILK });
  ok('infested_stone silk drops stone', sameDrops(infSilk, [{ name: 'stone', count: 1 }]), fmt(infSilk));
  const infNone = dropBlock('infested_stone', {}, { tool: null });
  ok('infested_stone no tool drops nothing', infNone.length === 0, fmt(infNone));
  const infShears = dropBlock('infested_stone', {}, { tool: SHEARS });
  ok('infested_stone shears drops nothing', infShears.length === 0, fmt(infShears));

  const oakLower = dropBlock('oak_door', { half: 'lower' }, { tool: null });
  ok('oak_door lower half drops oak_door', sameDrops(oakLower, [{ name: 'oak_door', count: 1 }]), fmt(oakLower));
  const oakUpper = dropBlock('oak_door', { half: 'upper' }, { tool: null });
  ok('oak_door upper half drops nothing', oakUpper.length === 0, fmt(oakUpper));
  const ironLower = dropBlock('iron_door', { half: 'lower' }, { tool: null });
  ok('iron_door lower half drops iron_door', sameDrops(ironLower, [{ name: 'iron_door', count: 1 }]), fmt(ironLower));
  const ironUpper = dropBlock('iron_door', { half: 'upper' }, { tool: null });
  ok('iron_door upper half drops nothing', ironUpper.length === 0, fmt(ironUpper));

  const bedHead = dropBlock('red_bed', { part: 'head' }, { tool: null });
  ok('red_bed head drops red_bed', sameDrops(bedHead, [{ name: 'red_bed', count: 1 }]), fmt(bedHead));
  const bedFoot = dropBlock('red_bed', { part: 'foot' }, { tool: null });
  ok('red_bed foot drops nothing', bedFoot.length === 0, fmt(bedFoot));

  const slabBottom = dropBlock('oak_slab', { type: 'bottom' }, { tool: null });
  ok('oak_slab bottom drops 1 oak_slab', sameDrops(slabBottom, [{ name: 'oak_slab', count: 1 }]), fmt(slabBottom));
  const slabTop = dropBlock('oak_slab', { type: 'top' }, { tool: null });
  ok('oak_slab top drops 1 oak_slab', sameDrops(slabTop, [{ name: 'oak_slab', count: 1 }]), fmt(slabTop));
  const slabDouble = dropBlock('oak_slab', { type: 'double' }, { tool: null });
  ok('oak_slab double drops 2 oak_slab', sameDrops(slabDouble, [{ name: 'oak_slab', count: 2 }]), fmt(slabDouble));
  const slabLegacySingle = dropBlock('stone_slab', { type: 'bottom' }, { tool: null });
  ok('legacy stone_slab bottom drops 1 stone_slab',
    sameDrops(slabLegacySingle, [{ name: 'stone_slab', count: 1 }]), fmt(slabLegacySingle));
  const slabLegacyDouble = dropBlock('stone_slab', { type: 'double' }, { tool: null });
  ok('legacy double_stone_slab row drops 2 stone_slab',
    sameDrops(slabLegacyDouble, [{ name: 'stone_slab', count: 2 }]), fmt(slabLegacyDouble));

  // Double plants: 26.3 has two pools; either paired half drops, unpaired
  // drops nothing (location_check on the other half).
  const tallLower = cellFor('tall_grass', { half: 'lower' });
  const tallUpper = cellFor('tall_grass', { half: 'upper' });
  ok('tall_grass neighbour cells exist', tallLower !== null && tallUpper !== null, `${tallLower}/${tallUpper}`);
  const tallPairLow = dropBlock('tall_grass', { half: 'lower' }, { tool: SHEARS, world: [['0,65,0', tallUpper]] });
  ok('tall_grass lower + upper neighbour shears drops 2 short_grass',
    sameDrops(tallPairLow, [{ name: 'short_grass', count: 2 }]), fmt(tallPairLow));
  const tallPairUp = dropBlock('tall_grass', { half: 'upper' }, { tool: SHEARS, world: [['0,63,0', tallLower]] });
  ok('tall_grass upper + lower neighbour shears drops 2 short_grass',
    sameDrops(tallPairUp, [{ name: 'short_grass', count: 2 }]), fmt(tallPairUp));
  const tallLoneLow = dropBlock('tall_grass', { half: 'lower' }, { tool: SHEARS, world: [] });
  ok('tall_grass unpaired lower shears drops nothing', tallLoneLow.length === 0, fmt(tallLoneLow));
  const tallLoneUp = dropBlock('tall_grass', { half: 'upper' }, { tool: SHEARS, world: [] });
  ok('tall_grass unpaired upper shears drops nothing', tallLoneUp.length === 0, fmt(tallLoneUp));
  const tallSeed = evalRules('tall_grass', { half: 'lower' }, {
    tool: null, ri: riZero, world: [['0,65,0', tallUpper]],
  });
  ok('tall_grass paired lower no shears rnd0 chance pass drops 1 wheat_seeds',
    sameDrops(tallSeed, [{ name: 'wheat_seeds', count: 1 }]), fmt(tallSeed));
  const tallSeedMiss = evalRules('tall_grass', { half: 'lower' }, {
    tool: null, ri: riMax, world: [['0,65,0', tallUpper]],
  });
  ok('tall_grass paired lower no shears chance fail drops nothing', tallSeedMiss.length === 0, fmt(tallSeedMiss));

  const fernLower = cellFor('large_fern', { half: 'lower' });
  const fernUpper = cellFor('large_fern', { half: 'upper' });
  ok('large_fern neighbour cells exist', fernLower !== null && fernUpper !== null, `${fernLower}/${fernUpper}`);
  const fernPairLow = dropBlock('large_fern', { half: 'lower' }, { tool: SHEARS, world: [['0,65,0', fernUpper]] });
  ok('large_fern lower + upper neighbour shears drops 2 fern',
    sameDrops(fernPairLow, [{ name: 'fern', count: 2 }]), fmt(fernPairLow));
  const fernPairUp = dropBlock('large_fern', { half: 'upper' }, { tool: SHEARS, world: [['0,63,0', fernLower]] });
  ok('large_fern upper + lower neighbour shears drops 2 fern',
    sameDrops(fernPairUp, [{ name: 'fern', count: 2 }]), fmt(fernPairUp));
  const fernLone = dropBlock('large_fern', { half: 'lower' }, { tool: SHEARS, world: [] });
  ok('large_fern unpaired shears drops nothing', fernLone.length === 0, fmt(fernLone));
}

// ---------------------------------------------------------------------------
// 5. Tool tags / shears / silk-only rows
// ---------------------------------------------------------------------------
{
  const vineShears = dropBlock('vine', {}, { tool: SHEARS });
  ok('vine shears drops vine', sameDrops(vineShears, [{ name: 'vine', count: 1 }]), fmt(vineShears));
  const vineNone = dropBlock('vine', {}, { tool: null });
  ok('vine no tool drops nothing', vineNone.length === 0, fmt(vineNone));
  const vineSilk = dropBlock('vine', {}, { tool: SILK });
  ok('vine silk pickaxe drops nothing (shears condition only)', vineSilk.length === 0, fmt(vineSilk));

  const glassSilk = dropBlock('glass', {}, { tool: SILK });
  ok('glass silk drops glass', sameDrops(glassSilk, [{ name: 'glass', count: 1 }]), fmt(glassSilk));
  const glassNone = dropBlock('glass', {}, { tool: null });
  ok('glass no tool drops nothing', glassNone.length === 0, fmt(glassNone));
  const glassShears = dropBlock('glass', {}, { tool: SHEARS });
  ok('glass shears drops nothing', glassShears.length === 0, fmt(glassShears));

  const iceSilk = dropBlock('ice', {}, { tool: SILK });
  ok('ice silk drops ice', sameDrops(iceSilk, [{ name: 'ice', count: 1 }]), fmt(iceSilk));
  const iceNone = dropBlock('ice', {}, { tool: null });
  ok('ice no tool drops nothing', iceNone.length === 0, fmt(iceNone));
}

// ---------------------------------------------------------------------------
// 6. Direct 3-arg dropsFor263Row calls stay state-agnostic
// ---------------------------------------------------------------------------
{
  const door = blocks18.find((r) => r.name263 === 'oak_door');
  const doorOut = toNames(withRandom(0, () => server.dropsFor263Row(door, null, riZero)));
  ok('3-arg oak_door drops oak_door without state context',
    sameDrops(doorOut, [{ name: 'oak_door', count: 1 }]), fmt(doorOut));

  const slab = blocks18.find((r) => r.name263 === 'oak_slab');
  const slabOut = toNames(withRandom(0, () => server.dropsFor263Row(slab, null, riZero)));
  ok('3-arg oak_slab drops oak_slab (setCountIf skipped without state context)',
    sameDrops(slabOut, [{ name: 'oak_slab', count: 1 }]), fmt(slabOut));

  const wheatTarget = pickTarget('wheat', { age: '7' });
  const wheatView = viewFor(wheatTarget, 'wheat');
  const wheatOut = toNames(withRandom(0, () => server.dropsFor263Row(wheatView, null, riZero)));
  ok('3-arg wheat drops a valid non-empty set', wheatOut.length > 0 && wheatOut.every((d) => d.count > 0), fmt(wheatOut));

  // Same "normal rule must produce a drop" loop as test-full263-gameplay's
  // direct 3-arg check, now with the shared engine.
  const origRandom = Math.random;
  Math.random = () => 0;
  let badRow = null;
  let checked = 0;
  try {
    for (const row of blocks18.filter((r) => r.name263 !== undefined)) {
      const rules = Array.isArray(row.drops) ? row.drops : [];
      const normal = rules.filter((r) => !r.silk && !r.shears &&
        r.condition !== 'silk' && r.condition !== 'shears' && r.condition !== 'silk_or_shears' &&
        !r.excludeSilkShears && !r.excludeSilk && !r.excludeShears);
      const out = server.dropsFor263Row(row, null, riZero);
      if (!normal.length) continue;
      checked++;
      if (normal.some((r) => r.toolTag) && !out.length) continue;
      const minOf = (r) => {
        if (r.uniform) return Math.max(0, r.uniform.min);
        if (r.binomial) return 0;
        return r.min !== undefined ? r.min : (r.count !== undefined ? r.count : 1);
      };
      if (normal.every((r) => minOf(r) === 0) && !out.length) continue;
      if (!out.length) { badRow = row.name263 + ' normal rule produced no drop'; break; }
    }
  } finally {
    Math.random = origRandom;
  }
  ok('3-arg direct drops stay valid for rich rows', badRow === null, badRow || (checked + ' rows checked'));
}

if (failed) {
  console.error(failed + ' failed, ' + passed + ' passed');
  for (const f of failures.slice(0, 80)) console.error('FAIL ' + f);
  if (failures.length > 80) console.error('... ' + (failures.length - 80) + ' more');
  process.exit(1);
}
console.log('ok   ' + passed + ' checks passed');
