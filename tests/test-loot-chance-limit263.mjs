// 26.3 block loot: random_chance and limit_count on new block rows.
// Run: node tests/test-loot-chance-limit263.mjs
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
const rowOf = (name) => blocks18.find((r) => r.name263 === name);
const newRows = blocks18.filter((r) => r.name263 !== undefined);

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
  return s;
}
const server = makeServer();

function withMathRandom(value, fn) {
  const orig = Math.random;
  Math.random = () => value;
  try { return fn(); } finally { Math.random = orig; }
}

function cellForHalf(row, half) {
  for (let m = 0; m < 16; m++) {
    const s = blockStateFor(row.id, m);
    if (s && s.properties && s.properties.half === half) return ((row.id << 4) | m) & 0xffff;
  }
  return null;
}

function dropForBlockWithRandom(row, value) {
  server.drops.clear();
  server._world = new Map();
  const cell = ((row.id << 4) | 0) & 0xffff;
  server._world.set('0,64,0', cell);
  // Double plants (tall_grass, large_fern) use location_check pools: each
  // half only drops when the paired half sits directly above/below it.
  const st = blockStateFor(row.id, 0);
  const half = st && st.properties && st.properties.half;
  if (half === 'lower') {
    const up = cellForHalf(row, 'upper');
    if (up !== null) server._world.set('0,65,0', up);
  } else if (half === 'upper') {
    const down = cellForHalf(row, 'lower');
    if (down !== null) server._world.set('0,63,0', down);
  }
  withMathRandom(value, () => server.dropForBlock(row.id, 0, 0, 64, 0, null));
  return [...server.drops.values()].map((d) => d.item);
}

// ---- generated data carries the conditions --------------------------------
{
  const chanceRows = newRows.filter((r) => (r.drops || []).some((d) => typeof d.randomChance === 'number'));
  const chanceNames = chanceRows.map((r) => r.name263).sort();
  ok('exactly 4 new rows carry randomChance', chanceRows.length === 4, chanceNames.join(','));
  ok('randomChance rows are fern, large_fern, short_grass, tall_grass',
    chanceNames.join(',') === 'fern,large_fern,short_grass,tall_grass', chanceNames.join(','));
  for (const r of chanceRows) {
    const rules = (r.drops || []).filter((d) => typeof d.randomChance === 'number');
    ok(r.name263 + ' randomChance is 0.125',
      rules.length > 0 && rules.every((d) => Math.abs(d.randomChance - 0.125) < 1e-9),
      rules.map((d) => d.randomChance).join(','));
  }

  const limitRows = newRows.filter((r) => (r.drops || []).some((d) => d.limit && d.limit.max === 9));
  const limitNames = limitRows.map((r) => r.name263).sort();
  ok('exactly 2 new rows carry limit.max 9', limitRows.length === 2, limitNames.join(','));
  ok('limit.max 9 rows are creaking_heart and melon',
    limitNames.join(',') === 'creaking_heart,melon', limitNames.join(','));
  for (const name of ['melon', 'creaking_heart']) {
    const r = rowOf(name);
    const rule = r && (r.drops || []).find((d) => d.limit && d.limit.max === 9);
    ok(name + ' has a limit.max 9 rule', !!rule, JSON.stringify(r && r.drops));
  }
}

// ---- random_chance: seeds only drop on a successful roll ------------------
{
  const seedRows = ['fern', 'large_fern', 'short_grass', 'tall_grass'];
  for (const name of seedRows) {
    const row = rowOf(name);
    ok(name + ' row exists', !!row);
    if (!row) continue;

    const fail = withMathRandom(0.999999, () => server.dropsFor263Row(row, null, (n) => n - 1));
    ok(name + ' random_chance fails: no wheat_seeds',
      !fail.some((d) => nameOf(d) === 'wheat_seeds'),
      fail.map((d) => nameOf(d) + 'x' + d.count).join(','));

    const pass = withMathRandom(0, () => server.dropsFor263Row(row, null, (n) => 0));
    ok(name + ' random_chance succeeds: drops wheat_seeds',
      pass.some((d) => nameOf(d) === 'wheat_seeds'),
      pass.map((d) => nameOf(d) + 'x' + d.count).join(','));

    const failDrop = dropForBlockWithRandom(row, 0.999999);
    ok(name + ' dropForBlock random_chance fails: no wheat_seeds',
      !failDrop.some((d) => nameOf(d) === 'wheat_seeds'),
      failDrop.map((d) => nameOf(d) + 'x' + d.count).join(','));

    const passDrop = dropForBlockWithRandom(row, 0);
    ok(name + ' dropForBlock random_chance succeeds: drops wheat_seeds',
      passDrop.some((d) => nameOf(d) === 'wheat_seeds'),
      passDrop.map((d) => nameOf(d) + 'x' + d.count).join(','));
  }
}

// ---- limit_count: fortune bonus is clamped to the table cap ---------------
{
  const melon = rowOf('melon');
  ok('melon row exists', !!melon);
  if (melon) {
    const fortune3 = { id: 278, count: 1, damage: 0, ench: { 35: 3 } };
    const capped = server.dropsFor263Row(melon, fortune3, (n) => n - 1);
    const slice = capped.find((d) => nameOf(d) === 'melon_slice');
    ok('melon fortune 3 with max rolls is capped at 9',
      !!slice && slice.count === 9, slice ? String(slice.count) : JSON.stringify(capped));

    const noFortuneMax = server.dropsFor263Row(melon, null, (n) => n - 1);
    const sliceMax = noFortuneMax.find((d) => nameOf(d) === 'melon_slice');
    ok('melon without fortune drops 3..7 slices (max roll)',
      !!sliceMax && sliceMax.count >= 3 && sliceMax.count <= 7,
      sliceMax ? String(sliceMax.count) : JSON.stringify(noFortuneMax));

    const noFortuneMin = server.dropsFor263Row(melon, null, (n) => 0);
    const sliceMin = noFortuneMin.find((d) => nameOf(d) === 'melon_slice');
    ok('melon without fortune drops 3..7 slices (min roll)',
      !!sliceMin && sliceMin.count >= 3 && sliceMin.count <= 7,
      sliceMin ? String(sliceMin.count) : JSON.stringify(noFortuneMin));
  }

  const heart = rowOf('creaking_heart');
  ok('creaking_heart row exists', !!heart);
  if (heart) {
    const fortune10 = { id: 278, count: 1, damage: 0, ench: { 35: 10 } };
    const capped = server.dropsFor263Row(heart, fortune10, (n) => n - 1);
    const clump = capped.find((d) => nameOf(d) === 'resin_clump');
    ok('creaking_heart high fortune with max rolls is capped at 9',
      !!clump && clump.count === 9, clump ? String(clump.count) : JSON.stringify(capped));

    const noFortuneMax = server.dropsFor263Row(heart, null, (n) => n - 1);
    const clumpMax = noFortuneMax.find((d) => nameOf(d) === 'resin_clump');
    ok('creaking_heart without fortune drops 1..3 resin_clump (max roll)',
      !!clumpMax && clumpMax.count >= 1 && clumpMax.count <= 3,
      clumpMax ? String(clumpMax.count) : JSON.stringify(noFortuneMax));
  }
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`loot chance/limit263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`loot chance/limit263: ${passed} passed, 0 failed`);
