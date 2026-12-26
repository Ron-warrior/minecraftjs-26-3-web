// tests/test-fluid-tick-queue263.mjs — item 13 part 5 closure gate.
// Run: node tests/test-fluid-tick-queue263.mjs
//
// Verifies that 26.3 waterlogging neighbour fill runs on the scheduled fluid
// tick queue (5-tick water delay, one spread hop per scheduled tick, JS path
// for waterlogged sources/dry waterloggable targets, including when the Rust
// fluid fast path is active), replacing the old bounded per-call flood.
import fs from 'node:fs';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm'));
const { loadMcrs } = await import(root + 'app/mcrs/loader.js');
await loadMcrs();

const { LocalServer } = await import(root + 'app/js/local/server.js');
const { initBlocks } = await import(root + 'app/js/world/blocks.js');
const { initItemDefaults263 } = await import(root + 'app/js/world/itemDefaults263.js');
const { initIds263 } = await import(root + 'app/js/world/ids263.js');
const { initBlocks263, stateWith263, describeState263, blockForState } = await import(root + 'app/js/world/blocks263.js');
const { initBiomes263 } = await import(root + 'app/js/world/biomes263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');

const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initBiomes263(biomes263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const fails = [];
function ok(cond, name, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  fails.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const S = (name, props) => stateWith263(name, props);
const stairs = (w) => S('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: w });
const water = S('water', { level: '0', waterlogged: false });
const lava = S('lava', { level: '0', waterlogged: false });
const stone = S('stone', {});
const wlOf = (s, x, y, z) => {
  const nb = s.nativeBlock263At(x, y, z);
  return nb && nb.props ? nb.props.waterlogged : undefined;
};

function makeServer() {
  const s = Object.create(LocalServer.prototype);
  s.generator = '263';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.decoratedPots = new Map(); s.pots = new Map(); s.banners = new Map(); s.skulls = null;
  s.bookshelves = new Map(); s.hangingSigns = new Map();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map(); s.effects = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  s.meta = { name: 'Test' };
  s.mapData = new Map(); s.mapNext = 1;
  s.signs = new Map(); s.chestLoot = new Map(); s.furnaces = new Map(); s.campfires = new Map();
  s.hoppers = new Map(); s.brews = new Map(); s.beacons = new Map(); s.anvils = new Map(); s.enchants = new Map();
  s.noteTune = new Map(); s.cmdb = new Map(); s.jukes = new Map(); s.shulkers = null;
  s.enderInv = new Array(27).fill(null); s.stats = {}; s.achs = new Set(); s.visited = new Set();
  s.raining = false; s.thundering = false; s.rainT = 0; s.thunderT = 0; s.spawn = { x: 0, y: 64, z: 0 };
  s.xpBar = 0; s.xpLevel = 0; s.xpTotal = 0; s.returnPos = null; s.age = 0; s.time = 1000;
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sneaking = false;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = []; s.sounds = []; s.send = (p) => s.sent.push(p);
  s.playSoundEvent263 = (n) => s.sounds.push(n);
  s.drops = new Map(); s.nextEid = 1000;
  s.spawnDrop = () => 0; s.spawnXp = () => {};
  s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map();
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFireGrow = () => {}; s.schedGrow = () => {}; s.trySpongeAbsorb = () => {}; s.tryPowderHarden = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {}; s.bedPairClear = () => {}; s.doorPairClear = () => {};
  s.isOpaqueCube = () => true; s.mod = { loot: new Map() }; s._gcv = -1;
  s.getChunk = (cx, cz) => {
    const k = s.dim + ':' + cx + ',' + cz;
    let c = s.chunks.get(k);
    if (c) return c;
    c = {
      sections263: new Array(24).fill(null), biomes: new Uint8Array(256).fill(41),
      biomes263: new Uint8Array(1536).fill(41), minY: -64, height: 384,
      stateFormat: 'mc263', x: cx, z: cz, d: s.dim, lastUse: s.tickN, ver: 1, cx, cz, dim: s.dim,
    };
    s.chunks.set(k, c); s.chunkVer++;
    return c;
  };
  return s;
}
const setNative = (s, x, y, z, st) => { const c = s.getChunk(Math.floor(x / 16), Math.floor(z / 16)); s.rawSet263(c, x, y, z, st); };
const runTo = (s, to) => { while (s.tickN < to) { s.tickN++; s.fluidTick(); } };
const floor = (s, x0, x1, z0, z1) => { for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) setNative(s, x, 63, z, stone); };

// ---------------------------------------------------------------------------
// 1. Vanilla queue timing: 5-tick delay, one waterlog hop per tick, no flood
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  floor(s, -2, 8, -2, 2);
  setNative(s, 0, 64, 0, water);
  setNative(s, 1, 64, 0, stairs(false));
  setNative(s, 2, 64, 0, stairs(false));
  setNative(s, 3, 64, 0, stairs(false));
  setNative(s, 4, 64, 0, stone);
  setNative(s, 5, 64, 0, stairs(false));
  s.adjFluid(0, 64, 0);
  const q0 = s.rsFluid && s.rsFluid.get('0,64,0');
  ok(!!q0 && q0.until === 6 && q0.wl === 1, 'adjFluid schedules water touching dry stairs for tickN+5 on the JS path', JSON.stringify(q0));
  ok(s.rsFluid.size === 1, 'only the water source is queued at first (dry stairs get no tick)', 'size=' + (s.rsFluid && s.rsFluid.size));
  ok(wlOf(s, 1, 64, 0) === 'false', 'setBlock/adjFluid no longer floods the chain synchronously');
  s.tickN = 5; s.fluidTick();
  ok(wlOf(s, 1, 64, 0) === 'false' && s.rsFluid && s.rsFluid.has('0,64,0'), 'water tick before its due tick does nothing');
  s.tickN = 6; s.fluidTick();
  ok(wlOf(s, 1, 64, 0) === 'true', 'tick 6 waterlogs the first adjacent stairs (placeLiquid)');
  ok(wlOf(s, 2, 64, 0) === 'false', 'the second stairs waits for the new waterlogged source tick');
  const q1 = s.rsFluid && s.rsFluid.get('1,64,0');
  ok(!!q1 && q1.until === 11 && q1.wl === 1, 'waterlogCell schedules the waterlogged source tick 5 ticks ahead', JSON.stringify(q1));
  ok(s.waterlogged.has('0:1,64,0'), 'waterlogCell records the per-dimension waterlogged key');
  s.tickN = 11; s.fluidTick();
  ok(wlOf(s, 2, 64, 0) === 'true' && wlOf(s, 3, 64, 0) === 'false', 'tick 11 spreads one more hop to the second stairs');
  s.tickN = 16; s.fluidTick();
  ok(wlOf(s, 3, 64, 0) === 'true', 'tick 16 spreads to the third stairs');
  ok(wlOf(s, 5, 64, 0) === 'false', 'the chain stops at the non-waterloggable stone block');
  ok(s.sent.some((p) => p.name === 'block_change' && p.location.x === 1), 'the queued waterlog sends block_change for the cell');
}

// ---------------------------------------------------------------------------
// 2. Neighbour wake paths: updateShape on a waterlogged block, placing a dry
//    block beside water, placing water beside a dry block, lava delay
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  floor(s, 8, 15, -2, 2);
  // A waterlogged block wakes through adjFluid (updateShape) and spreads to a
  // newly placed dry neighbour one tick later.
  setNative(s, 10, 64, 0, stairs(true));
  setNative(s, 11, 64, 0, stairs(false));
  s.adjFluid(10, 64, 0);
  const qa = s.rsFluid && s.rsFluid.get('10,64,0');
  ok(!!qa && qa.until === 6 && qa.wl === 1, 'a waterlogged block schedules its water source tick on neighbour update', JSON.stringify(qa));
  s.tickN = 6; s.fluidTick();
  ok(wlOf(s, 11, 64, 0) === 'true', 'the waterlogged source tick waterlogs the dry neighbour');
  // Existing water entry upgrades to the JS path when dry stairs are placed.
  s.rsFluid = null; s.tickN = 100;
  setNative(s, 12, 64, 0, water);
  s.schedFluid(12, 64, 0);
  ok(s.rsFluid.get('12,64,0').wl === 0, 'water with no waterloggable neighbour queues on the Rust fast path');
  s.setBlockState263(13, 64, 0, stairs(false));
  ok(s.rsFluid.get('12,64,0').wl === 1, 'placing dry stairs beside queued water upgrades the entry to the JS path');
  ok(s.rsFluid.get('12,64,0').until === 105, 'upgrading the entry keeps its original due tick');
  s.tickN = 105; s.fluidTick();
  ok(wlOf(s, 13, 64, 0) === 'true', 'the upgraded source tick waterlogs the placed stairs');
  // Lava uses a 30-tick delay and cannot fill a waterloggable block.
  s.rsFluid = null; s.tickN = 200;
  setNative(s, 20, 64, 0, lava);
  setNative(s, 21, 64, 0, stairs(false));
  for (let x = 19; x <= 23; x++) for (let z = -1; z <= 1; z++) setNative(s, x, 63, z, stone);
  s.adjFluid(20, 64, 0);
  const ql = s.rsFluid && s.rsFluid.get('20,64,0');
  ok(!!ql && ql.until === 230 && ql.wl === 0, 'lava queues at 30 ticks on the non-waterlog path', JSON.stringify(ql));
  s.tickN = 230; s.fluidTick();
  ok(wlOf(s, 21, 64, 0) === 'false', 'lava does not waterlog an adjacent waterloggable block');
  // rebaseQueue (dimension travel / save restore) keeps the waterlog flag.
  const rebased = s.rebaseQueue({ '1,64,0': { x: 1, y: 64, z: 0, until: 999, wl: 1 } }, 5);
  ok(rebased && rebased.get('1,64,0').wl === 1 && rebased.get('1,64,0').until === 5,
    'rebaseQueue preserves the waterlog flag and resets the due tick');
}

// ---------------------------------------------------------------------------
// 3. Entry classification + trySetFluid LiquidBlockContainer path
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  floor(s, -2, 6, -2, 2);
  setNative(s, 0, 64, 0, water);
  setNative(s, 1, 64, 0, stairs(false));
  setNative(s, 2, 64, 0, stairs(true));
  setNative(s, 3, 64, 0, stone);
  ok(s.fluidCellNeedsJs263(0, 64, 0) === true, 'water touching dry stairs needs the JS path');
  ok(s.fluidCellNeedsJs263(2, 64, 0) === true, 'a waterlogged source needs the JS path');
  ok(s.fluidCellNeedsJs263(4, 64, 0) === false, 'plain air needs no JS path');
  ok(s.fluidEntryNeedsJs263({ x: 0, y: 64, z: 0, wl: 1 }) === true, 'wl=1 entry selects JS');
  ok(s.fluidEntryNeedsJs263({ x: 0, y: 64, z: 0, wl: 0 }) === false, 'wl=0 entry selects Rust');
  ok(s.fluidEntryNeedsJs263({ x: 2, y: 64, z: 0 }) === true, 'entry without a wl flag is classified from the world');
  s.tickN = 50;
  setNative(s, 5, 64, 0, stairs(false));
  const filled = s.trySetFluid(5, 64, 0, true, 1, false);
  ok(filled === true && wlOf(s, 5, 64, 0) === 'true', 'trySetFluid waterlogs a dry waterloggable block immediately (placeLiquid)');
  ok(s.nativeBlock263At(5, 64, 0).name === 'oak_stairs', 'placeLiquid keeps the stairs block itself');
  ok(s.nativeBlock263At(5, 64, 0).props.facing === 'north', 'placeLiquid keeps the existing state properties');
  const qf = s.rsFluid && s.rsFluid.get('5,64,0');
  ok(!!qf && qf.until === 55 && qf.wl === 1, 'placeLiquid queues the new waterlogged source at +5 ticks', JSON.stringify(qf));
  // Replacing a waterlogged cell with a dry state clears the extra-state map.
  s.waterlogged.set('0:2,64,0', 1);
  s.setBlockState263(2, 64, 0, stairs(false));
  ok(wlOf(s, 2, 64, 0) === 'false' && !s.waterlogged.has('0:2,64,0'),
    'replacing waterlogged stairs with dry stairs clears the waterlogged key');
}

// ---------------------------------------------------------------------------
// 4. Real Rust fluid fast path falls back to JS for waterlogging and still
//    runs ordinary water on the Rust batch path
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  await s.initSimCore();
  ok(!!(s.sim && s.sim.ready && s.simFluidOn), 'Rust fluid simulation initialised for the queue test');
  floor(s, -2, 40, -2, 2);
  setNative(s, 0, 64, 0, water);
  setNative(s, 1, 64, 0, stairs(false));
  setNative(s, 2, 64, 0, stairs(false));
  s.adjFluid(0, 64, 0);
  runTo(s, 6);
  ok(wlOf(s, 1, 64, 0) === 'true', 'with Rust fluids active, the due waterlog batch runs JS and waterlogs the stairs');
  runTo(s, 11);
  ok(wlOf(s, 2, 64, 0) === 'true', 'the Rust-active queue continues the waterlog chain one 5-tick hop later');
  // Ordinary water far from waterloggable blocks stays on the Rust planner.
  s.rsFluid = null; s.tickN = 100; s.chunkVer++;
  setNative(s, 30, 64, 0, water);
  s.adjFluid(30, 64, 0);
  const qOrd = s.rsFluid && s.rsFluid.get('30,64,0');
  ok(!!qOrd && qOrd.wl === 0, 'ordinary water is queued with wl=0');
  runTo(s, 105);
  const flowId = s.getBlock(31, 64, 0) >> 4;
  ok(flowId === 8 || flowId === 9, 'ordinary water still spreads through the Rust batch path', 'id=' + flowId);
}

// ---------------------------------------------------------------------------
// 5. StructureTemplate APPLY_WATERLOGGING uses the own replaced fluid state
//    (source or flowing water), preserves rotated properties, rejects double
//    slabs/lava and never fills from a neighbour synchronously
// ---------------------------------------------------------------------------
{
  const tpl = (state, name) => ({ id: 'test/wl-' + name, size: [1, 1, 1], blocks: [{ x: 0, y: 0, z: 0, state, name }] });
  const mk = (initial) => {
    const map = new Map(initial ? [['5,64,5', initial]] : []);
    return {
      map,
      stateAt: (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0,
      setState: (x, y, z, st) => map.set(x + ',' + y + ',' + z, st),
    };
  };
  const prop = (st, p) => { try { return describeState263(st).props[p]; } catch { return undefined; } };
  const stairTpl = tpl(stairs(false), 'oak_stairs');
  const own = mk(water);
  T.placeTemplate(stairTpl, { origin: { x: 5, y: 64, z: 5 }, world: own });
  ok(prop(own.stateAt(5, 64, 5), 'waterlogged') === 'true', 'template APPLY_WATERLOGGING waterlogs from the own source-water cell');
  ok(prop(own.stateAt(5, 64, 5), 'facing') === 'north', 'template waterlogging keeps the placed facing property');
  const flow = mk(S('water', { level: '4', waterlogged: false }));
  T.placeTemplate(stairTpl, { origin: { x: 5, y: 64, z: 5 }, world: flow });
  ok(prop(flow.stateAt(5, 64, 5), 'waterlogged') === 'true', 'template APPLY_WATERLOGGING accepts flowing water in the own cell');
  const lavaW = mk(lava);
  T.placeTemplate(stairTpl, { origin: { x: 5, y: 64, z: 5 }, world: lavaW });
  ok(prop(lavaW.stateAt(5, 64, 5), 'waterlogged') === 'false', 'template APPLY_WATERLOGGING rejects lava in the own cell');
  const near = mk(null); near.map.set('6,64,5', water);
  T.placeTemplate(stairTpl, { origin: { x: 5, y: 64, z: 5 }, world: near });
  ok(prop(near.stateAt(5, 64, 5), 'waterlogged') === 'false', 'template APPLY_WATERLOGGING does not synchronously fill from a neighbour');
  const ignore = mk(water);
  T.placeTemplate(stairTpl, { origin: { x: 5, y: 64, z: 5 }, world: ignore, liquidSettings: 'IGNORE_WATERLOGGING' });
  ok(prop(ignore.stateAt(5, 64, 5), 'waterlogged') === 'false', 'template IGNORE_WATERLOGGING skips the own water cell');
  const dbl = mk(water);
  const dblTpl = tpl(S('oak_slab', { type: 'double', waterlogged: false }), 'oak_slab');
  T.placeTemplate(dblTpl, { origin: { x: 5, y: 64, z: 5 }, world: dbl });
  ok(prop(dbl.stateAt(5, 64, 5), 'waterlogged') === 'false', 'template APPLY_WATERLOGGING leaves a double slab dry');
}

// ---------------------------------------------------------------------------
// 6. No artificial 150-entry / 8 ms cap: the scheduled queue drains fully in
//    one server tick on both the JS Map path and the Rust resident queue.
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  s.simFluidOn = false;
  s.rsFluid = new Map();
  const calls = [];
  s.updateFluid = (x, y, z) => { calls.push([x, y, z]); };
  const dueAt = 60;
  for (let i = 0; i < 220; i++) s.rsFluid.set((100 + i) + ',64,0', { x: 100 + i, y: 64, z: 0, until: dueAt });
  s.tickN = dueAt;
  s.fluidTick();
  ok(calls.length === 220, 'JS fluid queue drains all 220 due entries in one tick (no 150-entry cap)', 'processed=' + calls.length);
  ok(!s.rsFluid || s.rsFluid.size === 0, 'JS fluid queue is empty after the one-tick drain', 'size=' + (s.rsFluid && s.rsFluid.size));
}
{
  const s = makeServer();
  await s.initSimCore();
  ok(!!(s.sim && s.sim.ready && s.simFluidOn), 'Rust fluid simulation ready for the full-drain test');
  const N = 220;
  floor(s, 0, N + 2, 0, 2);
  for (let x = 1; x <= N; x++) setNative(s, x, 64, 0, water);
  for (let x = 1; x <= N; x++) s.schedFluid(x, 64, 0);
  ok(s.rsFluid && s.rsFluid.size === N, 'Rust fluid queue holds 220 scheduled water cells', 'size=' + (s.rsFluid && s.rsFluid.size));
  const dueAt = 6;
  s.tickN = dueAt;
  s.fluidTick();
  let leftDue = 0;
  let origStillDue = 0;
  if (s.rsFluid) for (const [k, q] of s.rsFluid) {
    if (q.until <= dueAt) leftDue++;
    if (/^(?:[1-9]\d*),64,0$/.test(k) && Number(k.split(',')[0]) <= N && q.until <= dueAt) origStillDue++;
  }
  ok(origStillDue === 0, 'Rust resident queue pops all 220 original due entries in one tick (no 150 cap)', 'left=' + origStillDue);
  ok(leftDue === 0, 'no due entries are deferred to the next tick by default', 'leftDue=' + leftDue);
  ok(s.rsFluid && [...s.rsFluid].every(([k, q]) => q.until > dueAt), 'all follow-up entries created by the drain wait for their real 5-tick delay', 'until>6 required');
}

// ---------------------------------------------------------------------------
// 7. Deferred path remains only as an opt-in overload safety net tests can use.
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  s.simFluidOn = false;
  s.rsFluid = new Map();
  const calls = [];
  s.updateFluid = (x, y, z) => { calls.push([x, y, z]); };
  for (let i = 0; i < 5; i++) s.rsFluid.set(i + ',64,0', { x: i, y: 64, z: 0, until: 70 });
  s.tickN = 70;
  s.fluidTickOverload263 = { maxEntries: 2 };
  s.fluidTick();
  ok(calls.length === 2 && s.rsFluid && s.rsFluid.size === 3, 'overload guard {maxEntries:2} defers 3 due cells to the next tick', `calls=${calls.length}`);
  s.fluidTick();
  ok(calls.length === 4 && s.rsFluid && s.rsFluid.size === 1, 'second guarded tick drains 2 more and defers 1', `calls=${calls.length}`);
  s.fluidTick();
  ok(calls.length === 5 && (!s.rsFluid || s.rsFluid.size === 0), 'third guarded tick drains the last deferred cell', `calls=${calls.length}`);
  // Guard is opt-in only: clearing it restores full drain.
  const s2 = makeServer();
  s2.simFluidOn = false;
  s2.rsFluid = new Map();
  let n2 = 0;
  s2.updateFluid = () => { n2++; };
  for (let i = 0; i < 7; i++) s2.rsFluid.set(i + ',64,0', { x: i, y: 64, z: 0, until: 70 });
  s2.tickN = 70;
  s2.fluidTickOverload263 = null;
  s2.fluidTick();
  ok(n2 === 7, 'clearing fluidTickOverload263 restores the default full one-tick drain', 'processed=' + n2);
}

console.log(`fluid tick queue 263: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
