// 26.3 block loot match_block conditions: slabs, doors, crops/vines and the
// generated rule metadata for every affected new block row.
// Run: node tests/test-loot-match-block263.mjs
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
  s.getBlock = () => 0;
  s.setBlock = () => true;
  s.isOpaqueCube = () => true;
  s.supportFaceOk = () => true;
  s.enchLvlOf = (tool, id) => (tool && tool.ench && tool.ench[id]) ? tool.ench[id] : 0;
  s.mod = { loot: new Map() };
  return s;
}
const server = makeServer();

function propsAt(row, meta) {
  const st = blockStateFor(row.id, meta);
  return st ? st.properties : null;
}

function metaFor(row, pred) {
  for (let m = 0; m < 16; m++) {
    const p = propsAt(row, m);
    if (p && pred(p)) return m;
  }
  return -1;
}

function dropsOf(row, meta) {
  return server.dropsFor263Row(row, null, () => 0, { meta });
}

function dropForBlock(row, meta) {
  server.drops.clear();
  server.getBlock = () => ((row.id << 4) | meta);
  server.dropForBlock(row.id, meta, 0, 64, 0, null);
  return [...server.drops.values()].map((d) => d.item);
}

// ---- slabs: one slab drops 1, a double slab drops 2 ------------------------
{
  const slab = rowOf('oak_slab');
  ok('oak_slab row exists', !!slab);
  if (slab) {
    const bottom = metaFor(slab, (p) => p.type === 'bottom');
    const double = metaFor(slab, (p) => p.type === 'double');
    ok('oak_slab has bottom and double states', bottom >= 0 && double >= 0, `${bottom}/${double}`);

    const one = dropsOf(slab, bottom);
    ok('single oak_slab drops 1 oak_slab',
      one.length === 1 && nameOf(one[0]) === 'oak_slab' && one[0].count === 1,
      JSON.stringify(one.map((d) => [nameOf(d), d.count])));

    const two = dropsOf(slab, double);
    ok('double oak_slab drops 2 oak_slab',
      two.length === 1 && nameOf(two[0]) === 'oak_slab' && two[0].count === 2,
      JSON.stringify(two.map((d) => [nameOf(d), d.count])));

    const oneDrop = dropForBlock(slab, bottom);
    ok('dropForBlock single oak_slab drops 1',
      oneDrop.length === 1 && nameOf(oneDrop[0]) === 'oak_slab' && oneDrop[0].count === 1,
      JSON.stringify(oneDrop.map((d) => [nameOf(d), d.count])));

    const twoDrop = dropForBlock(slab, double);
    ok('dropForBlock double oak_slab drops 2',
      twoDrop.length === 1 && nameOf(twoDrop[0]) === 'oak_slab' && twoDrop[0].count === 2,
      JSON.stringify(twoDrop.map((d) => [nameOf(d), d.count])));

    const slabRule = (slab.drops || []).find((r) => r.item === 'oak_slab');
    ok('oak_slab rule keeps conditional set_count metadata',
      !!slabRule && Array.isArray(slabRule.setCountIf) &&
      slabRule.setCountIf.some((c) => c.state && c.state.type === 'double' && c.count === 2),
      JSON.stringify(slabRule));
  }
}

// ---- doors: lower half drops 1, upper half drops nothing -------------------
{
  const door = rowOf('oak_door');
  ok('oak_door row exists', !!door);
  if (door) {
    const lower = metaFor(door, (p) => p.half === 'lower');
    const upper = metaFor(door, (p) => p.half === 'upper');
    ok('oak_door has lower and upper states', lower >= 0 && upper >= 0, `${lower}/${upper}`);

    const lo = dropsOf(door, lower);
    ok('lower oak_door drops 1 oak_door',
      lo.length === 1 && nameOf(lo[0]) === 'oak_door' && lo[0].count === 1,
      JSON.stringify(lo.map((d) => [nameOf(d), d.count])));

    const hi = dropsOf(door, upper);
    ok('upper oak_door drops nothing', hi.length === 0, JSON.stringify(hi.map((d) => nameOf(d))));

    const loDrop = dropForBlock(door, lower);
    ok('dropForBlock lower oak_door drops 1',
      loDrop.length === 1 && nameOf(loDrop[0]) === 'oak_door' && loDrop[0].count === 1,
      JSON.stringify(loDrop.map((d) => [nameOf(d), d.count])));

    const hiDrop = dropForBlock(door, upper);
    ok('dropForBlock upper oak_door drops nothing', hiDrop.length === 0,
      JSON.stringify(hiDrop.map((d) => nameOf(d))));

    const doorRule = (door.drops || []).find((r) => r.item === 'oak_door');
    ok('oak_door rule keeps half=lower match_block metadata',
      !!doorRule && doorRule.blockState && doorRule.blockState.half === 'lower',
      JSON.stringify(doorRule));
  }
}

// ---- crops and vines: match_block state selects the drop -------------------
{
  const vines = rowOf('cave_vines_plant');
  ok('cave_vines_plant row exists', !!vines);
  if (vines) {
    const noBerries = metaFor(vines, (p) => p.berries === 'false');
    const berries = metaFor(vines, (p) => p.berries === 'true');
    ok('cave_vines_plant has berries false/true states', noBerries >= 0 && berries >= 0,
      `${noBerries}/${berries}`);
    const none = dropsOf(vines, noBerries);
    ok('cave_vines_plant without berries drops nothing', none.length === 0,
      JSON.stringify(none.map((d) => nameOf(d))));
    const some = dropsOf(vines, berries);
    ok('cave_vines_plant with berries drops glow_berries',
      some.length === 1 && nameOf(some[0]) === 'glow_berries',
      JSON.stringify(some.map((d) => [nameOf(d), d.count])));
  }

  const bush = rowOf('sweet_berry_bush');
  ok('sweet_berry_bush row exists', !!bush);
  if (bush) {
    const age0 = metaFor(bush, (p) => p.age === '0');
    const age2 = metaFor(bush, (p) => p.age === '2');
    const age3 = metaFor(bush, (p) => p.age === '3');
    ok('sweet_berry_bush has age 0/2/3 states', age0 >= 0 && age2 >= 0 && age3 >= 0,
      `${age0}/${age2}/${age3}`);
    const none = dropsOf(bush, age0);
    ok('sweet_berry_bush age 0 drops nothing', none.length === 0,
      JSON.stringify(none.map((d) => nameOf(d))));
    const two = dropsOf(bush, age2);
    ok('sweet_berry_bush age 2 drops sweet_berries',
      two.length === 1 && nameOf(two[0]) === 'sweet_berries' && two[0].count >= 1 && two[0].count <= 2,
      JSON.stringify(two.map((d) => [nameOf(d), d.count])));
    const three = dropsOf(bush, age3);
    ok('sweet_berry_bush age 3 drops sweet_berries',
      three.length === 1 && nameOf(three[0]) === 'sweet_berries' && three[0].count >= 2 && three[0].count <= 3,
      JSON.stringify(three.map((d) => [nameOf(d), d.count])));
  }
}

// ---- generated data coverage ------------------------------------------------
{
  const newRows = blocks18.filter((r) => r.name263 !== undefined);
  const withMatch = newRows.filter((r) => (r.drops || []).some((d) =>
    d && (d.blockState || d.setCountIf || d.addCountIf)));
  ok('at least 154 new rows carry match_block metadata', withMatch.length >= 154,
    String(withMatch.length));

  const granite = rowOf('granite');
  const g = granite ? dropsOf(granite, 0) : [];
  ok('granite still drops itself',
    g.length === 1 && nameOf(g[0]) === 'granite' && g[0].count === 1,
    JSON.stringify(g.map((d) => [nameOf(d), d.count])));
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`loot-match-block263: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`loot-match-block263: ${passed} passed, 0 failed`);
