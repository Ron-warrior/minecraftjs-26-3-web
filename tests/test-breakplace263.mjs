// Live break/place path for native 26.3 chunks: real state ids, real loot
// rules (slabs, doors, tool gates) and legacy-world compatibility.
// Run: node tests/test-breakplace263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import {
  initBlocks263, stateWith263, defaultState263,
} from '../app/js/world/blocks263.js';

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
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const st = (id, meta = 0) => (id << 4) | meta;
const rowIdOf = (pred) => {
  const r = blocks18.find(pred);
  if (!r) throw new Error('row not found');
  return r.id;
};
const OAK_SLAB_ROW = rowIdOf((r) => r.name263 === 'oak_slab');
const OAK_DOOR_ROW = rowIdOf((r) => r.name263 === 'oak_door');
const OAK_SLAB_ITEM = items18.find((r) => r.name === 'oak_slab' && r.legacyBlockId !== undefined).id;
const OAK_DOOR_ITEM = items18.find((r) => r.name === 'oak_door' && r.legacyBlockId !== undefined).id;
const IRON_PICK = 257, IRON_AXE = 258;
const WOODEN_DOOR_ITEM = 324;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });

function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  s.generator = opts.generator || '263';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.drops = new Map(); s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {}; s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map([[IRON_PICK, 250], [IRON_AXE, 250]]);
  // keep setBlock's world-simulation side effects out of this unit harness
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.trySpongeAbsorb = () => {}; s.tryPowderHarden = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {}; s.bedPairClear = () => {};
  s.isOpaqueCube = () => true;
  s.mod = { loot: new Map() };
  s._gcv = -1;
  s.getChunk = (cx, cz) => {
    const k = s.dim + ':' + cx + ',' + cz;
    let c = s.chunks.get(k);
    if (c) return c;
    if (s.generator === 'legacy') {
      c = {
        secs: new Array(24).fill(null), biomes: new Uint8Array(256).fill(1),
        x: cx, z: cz, d: s.dim, lastUse: s.tickN, ver: 1,
      };
    } else {
      c = {
        sections263: new Array(24).fill(null), biomes: new Uint8Array(256).fill(41),
        biomes263: new Uint8Array(1536).fill(41), minY: -64, height: 384,
        stateFormat: 'mc263', x: cx, z: cz, d: s.dim, lastUse: s.tickN, ver: 1,
      };
    }
    s.chunks.set(k, c); s.chunkVer++;
    return c;
  };
  return s;
}

function setNative(s, x, y, z, state) {
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  const c = s.getChunk(cx, cz);
  s.rawSet263(c, x, y, z, state);
  return c;
}
function setLegacy(s, x, y, z, cell) {
  const c = s.getChunk(Math.floor(x / 16), Math.floor(z / 16));
  const sy = (y + 64) >> 4;
  const sec = c.secs[sy] || (c.secs[sy] = new Uint16Array(4096));
  sec[((((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15))] = cell;
  return c;
}
function nativeAt(s, x, y, z) { return s.nativeBlock263At(x, y, z); }
function dropsOf(s) {
  return [...s.drops.values()].map((d) => ({ id: d.item.id, count: d.item.count, damage: d.item.damage || 0 }));
}
function setHeld(s, stack) { s.sinv.main[s.game.heldSlot] = stack; }
function dig(s, x, y, z) { s.onDig({ status: 2, location: { x, y, z } }); }
function place(s, x, y, z, face = 1, cy = 8) {
  s.onPlace({ location: { x, y, z }, face, cy, item: null });
}

// ---- native oak_slab: empty hand / axe / pickaxe drop 1, double drops 2 ----
{
  const bottom = stateWith263('oak_slab', { type: 'bottom', waterlogged: false });
  const double = stateWith263('oak_slab', { type: 'double', waterlogged: false });
  for (const [label, stack, want] of [
    ['empty hand', null, 1],
    ['iron axe', item(IRON_AXE), 1],
    ['iron pickaxe', item(IRON_PICK), 1],
  ]) {
    const s = makeServer();
    setNative(s, 0, 64, 0, bottom);
    setHeld(s, stack);
    dig(s, 0, 64, 0);
    const left = nativeAt(s, 0, 64, 0);
    const d = dropsOf(s);
    ok(`oak_slab single broken with ${label} is removed from the native section`,
      left && left.air === true, JSON.stringify(left));
    ok(`oak_slab single broken with ${label} drops 1 oak_slab`,
      d.length === 1 && d[0].id === OAK_SLAB_ITEM && d[0].count === want, JSON.stringify(d));
    const bc = s.sent.filter((p) => p.name === 'block_change' && p.location && p.location.x === 0 && p.location.y === 64 && p.location.z === 0);
    ok(`oak_slab break with ${label} sends a native state263 block_change`,
      bc.length === 1 && bc[0].state263 === 0, JSON.stringify(bc));
  }
  {
    const s = makeServer();
    setNative(s, 0, 64, 0, double);
    setHeld(s, null);
    dig(s, 0, 64, 0);
    const d = dropsOf(s);
    ok('double oak_slab broken by hand drops 2 oak_slab',
      d.length === 1 && d[0].id === OAK_SLAB_ITEM && d[0].count === 2, JSON.stringify(d));
    ok('double oak_slab is cleared from the native section', nativeAt(s, 0, 64, 0).air === true);
    const edit = s.edits.get('0:0,0') && s.edits.get('0:0,0').get('0,64,0');
    ok('native break records a flagged native edit', (edit & 0x10000) === 0x10000 && (edit & 0xffff) === 0, String(edit));
  }
}

// ---- native stone_slab: requires pickaxe; double drops 2 ----
{
  const bottom = stateWith263('stone_slab', { type: 'bottom', waterlogged: false });
  const double = stateWith263('stone_slab', { type: 'double', waterlogged: false });
  for (const [label, stack, want] of [
    ['empty hand', null, 0],
    ['iron axe', item(IRON_AXE), 0],
    ['iron pickaxe', item(IRON_PICK), 1],
  ]) {
    const s = makeServer();
    setNative(s, 0, 64, 0, bottom);
    setHeld(s, stack);
    dig(s, 0, 64, 0);
    const d = dropsOf(s);
    ok(`stone_slab with ${label}: ${want} drops`,
      d.length === (want ? 1 : 0) && (!want || (d[0].id === 44 && d[0].count === 1)), JSON.stringify(d));
    ok(`stone_slab with ${label} is still removed from the native section`,
      nativeAt(s, 0, 64, 0).air === true);
  }
  {
    const s = makeServer();
    setNative(s, 0, 64, 0, double);
    setHeld(s, item(IRON_PICK));
    dig(s, 0, 64, 0);
    const d = dropsOf(s);
    ok('double stone_slab broken with a pickaxe drops 2 stone_slab',
      d.length === 1 && d[0].id === 44 && d[0].count === 2, JSON.stringify(d));
  }
}

// ---- native oak_slab placement: bottom, top, and double merge ----
{
  const s = makeServer();
  const floor = defaultState263('stone');
  setNative(s, 0, 63, 0, floor);
  setHeld(s, item(OAK_SLAB_ITEM, { count: 2 }));
  place(s, 0, 63, 0, 1, 8);
  const bottom = nativeAt(s, 0, 64, 0);
  ok('placing oak_slab on a floor writes the native bottom state',
    bottom && bottom.name === 'oak_slab' && bottom.props.type === 'bottom' &&
    bottom.state === stateWith263('oak_slab', { type: 'bottom', waterlogged: false }),
    JSON.stringify(bottom));
  ok('placing one oak_slab consumes one item', s.sinv.main[0] && s.sinv.main[0].count === 1,
    JSON.stringify(s.sinv.main[0]));
  const bc = s.sent.filter((p) => p.name === 'block_change' && p.location && p.location.y === 64);
  ok('slab placement sends the real bottom cell/state',
    bc.length >= 1 && bc[bc.length - 1].state === ((OAK_SLAB_ROW << 4) | 0), JSON.stringify(bc));
  // click the top face of the bottom slab: merges into double at y=64
  place(s, 0, 64, 0, 1, 8);
  const dbl = nativeAt(s, 0, 64, 0);
  const above = nativeAt(s, 0, 65, 0);
  ok('placing a second oak_slab on a bottom slab makes the native double state',
    dbl && dbl.name === 'oak_slab' && dbl.props.type === 'double' &&
    dbl.state === stateWith263('oak_slab', { type: 'double', waterlogged: false }),
    JSON.stringify(dbl));
  ok('double merge leaves the cell above air', above && above.air === true, JSON.stringify(above));
  ok('double merge consumes the second slab item', !s.sinv.main[0], JSON.stringify(s.sinv.main[0]));
  // break the double slab: 2 drops
  s.drops.clear();
  setHeld(s, null);
  dig(s, 0, 64, 0);
  const d = dropsOf(s);
  ok('broken merged oak_slab drops 2 oak_slab',
    d.length === 1 && d[0].id === OAK_SLAB_ITEM && d[0].count === 2, JSON.stringify(d));
  ok('merged oak_slab placement returned to air', nativeAt(s, 0, 64, 0).air === true);
  {
    const s2 = makeServer();
    setNative(s2, 0, 63, 0, defaultState263('stone'));
    setHeld(s2, item(OAK_SLAB_ITEM, { count: 1 }));
    place(s2, 0, 63, 0, 5, 12); // side face + upper cursor: top slab in the side cell
    const top = nativeAt(s2, 1, 63, 0);
    ok('placing oak_slab from the side with a high cursor writes the top state',
      top && top.name === 'oak_slab' && top.props.type === 'top' &&
      top.state === stateWith263('oak_slab', { type: 'top', waterlogged: false }),
      JSON.stringify(top));
  }
}

// ---- native oak_door placement and break (both halves, lower-only drop) ----
{
  const s = makeServer();
  setNative(s, 0, 63, 0, defaultState263('stone'));
  setHeld(s, item(OAK_DOOR_ITEM, { count: 1 }));
  place(s, 0, 63, 0, 1, 8);
  const lower = nativeAt(s, 0, 64, 0);
  const upper = nativeAt(s, 0, 65, 0);
  const wantLower = stateWith263('oak_door', { facing: 'south', half: 'lower', hinge: 'left', open: false, powered: false });
  const wantUpper = stateWith263('oak_door', { facing: 'south', half: 'upper', hinge: 'left', open: false, powered: false });
  ok('door placement writes the native lower state (facing south, lower, left hinge)',
    lower && lower.name === 'oak_door' && lower.state === wantLower && lower.props.half === 'lower',
    JSON.stringify(lower));
  ok('door placement writes the native upper state (same facing/hinge, half upper)',
    upper && upper.name === 'oak_door' && upper.state === wantUpper && upper.props.half === 'upper' &&
    upper.props.facing === lower.props.facing && upper.props.hinge === lower.props.hinge,
    JSON.stringify(upper));
  ok('door placement consumes one door item', !s.sinv.main[0], JSON.stringify(s.sinv.main[0]));
  const bcs = s.sent.filter((p) => p.name === 'block_change' && p.location && p.location.x === 0 && p.location.z === 0 && p.state263 !== undefined);
  ok('door placement sends state263 for both halves',
    bcs.length >= 2 && bcs.some((p) => p.location.y === 64 && p.state263 === wantLower) &&
    bcs.some((p) => p.location.y === 65 && p.state263 === wantUpper), JSON.stringify(bcs));
  // break the lower half with an iron axe: both halves clear, 1 door drops
  s.drops.clear();
  setHeld(s, item(IRON_AXE));
  dig(s, 0, 64, 0);
  const dl = dropsOf(s);
  ok('breaking the lower half clears both native door halves',
    nativeAt(s, 0, 64, 0).air === true && nativeAt(s, 0, 65, 0).air === true);
  ok('breaking the lower door half with an iron axe drops 1 oak_door',
    dl.length === 1 && dl[0].id === OAK_DOOR_ITEM && dl[0].count === 1, JSON.stringify(dl));
  // break the upper half: both clear, nothing drops (loot half=lower)
  const s2 = makeServer();
  setNative(s2, 0, 63, 0, defaultState263('stone'));
  setHeld(s2, item(OAK_DOOR_ITEM, { count: 1 }));
  place(s2, 0, 63, 0, 1, 8);
  s2.drops.clear();
  setHeld(s2, item(IRON_AXE));
  dig(s2, 0, 65, 0);
  const du = dropsOf(s2);
  ok('breaking the upper half clears both native door halves',
    nativeAt(s2, 0, 64, 0).air === true && nativeAt(s2, 0, 65, 0).air === true);
  ok('breaking the upper half drops nothing', du.length === 0, JSON.stringify(du));
}

// ---- legacy world: legacy cells drop canonical 26.3 items ----
{
  const s = makeServer({ generator: 'legacy' });
  const c = setLegacy(s, 0, 64, 0, st(1, 0)); // stone
  ok('legacy chunk has no native sections', !c.sections263 && nativeAt(s, 0, 64, 0) === null);

  setHeld(s, null);
  dig(s, 0, 64, 0);
  ok('legacy stone by hand drops nothing (pickaxe required)', dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  ok('legacy stone by hand is cleared from the legacy section', s.getBlock(0, 64, 0) === 0);

  setLegacy(s, 0, 64, 0, st(1, 0));
  s.drops.clear();
  setHeld(s, item(IRON_PICK));
  dig(s, 0, 64, 0);
  const ds = dropsOf(s);
  ok('legacy stone with an iron pickaxe drops cobblestone',
    ds.length === 1 && ds[0].id === 4 && ds[0].count === 1, JSON.stringify(ds));

  // legacy stone slab cell: empty hand 0, pickaxe 1
  setLegacy(s, 0, 64, 0, st(44, 0));
  s.drops.clear(); setHeld(s, null); dig(s, 0, 64, 0);
  ok('legacy stone_slab by hand drops nothing', dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  setLegacy(s, 0, 64, 0, st(44, 0));
  s.drops.clear(); setHeld(s, item(IRON_PICK)); dig(s, 0, 64, 0);
  const dsl = dropsOf(s);
  ok('legacy stone_slab with a pickaxe drops 1 stone_slab',
    dsl.length === 1 && dsl[0].id === 44 && dsl[0].count === 1, JSON.stringify(dsl));

  // legacy wooden door placement and break, using the legacy cells exactly
  setLegacy(s, 0, 63, 0, st(1, 0));
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  setHeld(s, item(WOODEN_DOOR_ITEM, { count: 1 }));
  place(s, 0, 63, 0, 1, 8);
  ok('legacy door places legacy lower cell (meta 1, facing south)',
    s.getBlock(0, 64, 0) === st(64, 1), String(s.getBlock(0, 64, 0)));
  ok('legacy door places legacy upper cell with bit 8',
    (s.getBlock(0, 65, 0) >> 4) === 64 && (s.getBlock(0, 65, 0) & 8) === 8, String(s.getBlock(0, 65, 0)));
  ok('legacy door placement did not create native sections',
    !s.chunks.get('0:0,0').sections263);
  s.drops.clear(); setHeld(s, null);
  dig(s, 0, 64, 0);
  const dd = dropsOf(s);
  const ddName = dd.length === 1 ? String(itemName263(dd[0].id, dd[0].damage || 0)).replace(/^minecraft:/, '') : '';
  ok('legacy wooden door lower half drops 1 oak_door',
    dd.length === 1 && dd[0].id === OAK_DOOR_ITEM && dd[0].count === 1 && ddName === 'oak_door',
    JSON.stringify(dd) + ' name=' + ddName);
  ok('legacy wooden door upper half clears with the lower half',
    s.getBlock(0, 65, 0) === 0);
}

if (failed) {
  console.error(failed + ' failed, ' + passed + ' passed');
  for (const f of failures) console.error('FAIL ' + f);
  process.exit(1);
}
console.log('ok   ' + passed + ' checks passed');
