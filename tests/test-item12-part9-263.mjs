// tests/test-item12-part9-263.mjs — item 12 part 9 closure gate.
// Run: node tests/test-item12-part9-263.mjs
//
// Covers the three item 11 carryovers:
//   1. waterlogging neighbour fill via the scheduled fluid tick queue
//      (template263 APPLY_WATERLOGGING own cell + server queue/flow fill);
//   2. server structure block-entity maps saved with the world and restored
//      (structureBlockEntities, structureEntitiesAll, structureEntitiesSpawned,
//      blockEntityExtra);
//   3. procedural ocean_monument fidelity: real 58x23x58 y39..61 footprint at
//      the start chunk centre, prismarine-brick shell, dark prismarine frame,
//      sea-lantern windows, four water entrances, flooded interior, four
//      sponge wings, pillars and the gold-core treasure room.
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
const { initBlocks263, stateWith263, blockForState, describeState263 } = await import(root + 'app/js/world/blocks263.js');
const { initBiomes263 } = await import(root + 'app/js/world/biomes263.js');
const T = await import(root + 'app/js/local/vanilla26/template263.js');
const { createGenerator263Adapter } = await import(root + 'app/js/local/gen263.js');

const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const biomes263 = load('app/data/mc263-biomes.json');
const biomes18 = load('app/data/biomes.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const data = load('app/data/gen263.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const s2Tables = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-structures2.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initBiomes263(biomes263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));
T.tryLoadDefaultPackNode();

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
const nameOf = (st) => { const b = blockForState(st); return b ? b.name : ''; };
const propOf = (st, p) => { try { return describeState263(st).props[p]; } catch { return undefined; } };

// ---------------------------------------------------------------------------
// 1. template263 placeTemplate: vanilla StructureTemplate APPLY_WATERLOGGING
//    uses the block's own replaced fluid state (neighbour fill is queued)
// ---------------------------------------------------------------------------
{
  const stairs = S('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: false });
  ok(propOf(stairs, 'waterlogged') === 'false', 'fixture dry oak stairs start un-waterlogged');
  const mkWorld = (waterAt) => {
    const map = new Map();
    for (const k of waterAt) map.set(k, S('water', { level: '0', waterlogged: false }));
    return {
      map,
      stateAt(x, y, z) { return map.get(x + ',' + y + ',' + z) ?? 0; },
      setState(x, y, z, st) { map.set(x + ',' + y + ',' + z, st); },
    };
  };
  const tpl = { id: 'test/waterlog-neighbour', size: [1, 1, 1], blocks: [{ x: 0, y: 0, z: 0, state: stairs, name: 'oak_stairs' }] };

  // own cell holds water (vanilla StructureTemplate APPLY_WATERLOGGING)
  {
    const w = mkWorld(['10,64,10']);
    T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'true', 'template waterlogs the placed cell when it replaces source water');
  }
  // Flowing water in the own cell is still a WaterFluid state: placeLiquid
  // accepts it. Lava is refused. The rotated/mirrored properties survive.
  {
    const map = new Map([['10,64,10', S('water', { level: '3', waterlogged: false })]]);
    const w = { stateAt: (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0, setState: (x, y, z, st) => map.set(x + ',' + y + ',' + z, st) };
    T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'true', 'template waterlogs when the own cell held flowing water');
    ok(propOf(w.stateAt(10, 64, 10), 'facing') === 'north', 'waterlogging keeps the placed state facing');
  }
  {
    const map = new Map([['10,64,10', S('lava', { level: '0', waterlogged: false })]]);
    const w = { stateAt: (x, y, z) => map.get(x + ',' + y + ',' + z) ?? 0, setState: (x, y, z, st) => map.set(x + ',' + y + ',' + z, st) };
    T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'false', 'template does not waterlog from lava');
  }
  // Neighbour fluids are not read by StructureTemplate placement: six
  // neighbours each leave the placed cell dry until the fluid tick queue runs.
  {
    let hit = 0;
    for (const [dx, dy, dz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const w = mkWorld([`${10 + dx},${64 + dy},${10 + dz}`]);
      T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
      if (propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'true') hit++;
    }
    ok(hit === 0, 'template APPLY_WATERLOGGING leaves neighbour fill to the fluid tick queue', `hit ${hit}/6`);
  }
  // no neighbour, no water
  {
    const w = mkWorld([]);
    T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'false', 'template leaves a dry stairs block dry without water');
  }
  // IGNORE_WATERLOGGING keeps it dry even in its own water cell
  {
    const w = mkWorld(['10,64,10']);
    T.placeTemplate(tpl, { origin: { x: 10, y: 64, z: 10 }, world: w, liquidSettings: 'IGNORE_WATERLOGGING' });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'false', 'IGNORE_WATERLOGGING disables APPLY_WATERLOGGING');
  }
  // SlabBlock.placeLiquid refuses double slabs.
  {
    const dbl = S('oak_slab', { type: 'double', waterlogged: false });
    const dtpl = { id: 'test/waterlog-double-slab', size: [1, 1, 1], blocks: [{ x: 0, y: 0, z: 0, state: dbl, name: 'oak_slab' }] };
    const w = mkWorld(['10,64,10']);
    T.placeTemplate(dtpl, { origin: { x: 10, y: 64, z: 10 }, world: w });
    ok(propOf(w.stateAt(10, 64, 10), 'waterlogged') === 'false', 'double slabs refuse placeLiquid and stay dry');
  }
}

// ---------------------------------------------------------------------------
// 2. server: waterlogging via the scheduled fluid tick queue + flowing water
//    fill + save (item 13 replaced the bounded per-call flood loop)
// ---------------------------------------------------------------------------
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  s.generator = '263';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.decoratedPots = new Map(); s.pots = new Map(); s.banners = new Map(); s.skulls = null;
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

{
  const s = makeServer();
  const stairs = (w) => S('oak_stairs', { facing: 'north', half: 'bottom', shape: 'straight', waterlogged: w });
  const runTo = (to) => { while (s.tickN < to) { s.tickN++; s.fluidTick(); } };
  // stone floor so the test water does not fall away
  for (let x = -3; x <= 12; x++) for (let z = -2; z <= 2; z++) setNative(s, x, 63, z, S('stone', {}));
  setNative(s, 0, 64, 0, S('water', { level: '0', waterlogged: false }));
  setNative(s, 1, 64, 0, stairs(false));
  setNative(s, 2, 64, 0, stairs(false));
  setNative(s, 3, 64, 0, stairs(false));
  setNative(s, 4, 64, 0, S('stone', {}));
  setNative(s, 5, 64, 0, stairs(false));
  s.adjFluid(0, 64, 0);
  ok(s.rsFluid && s.rsFluid.has('0,64,0') && s.rsFluid.get('0,64,0').until === 6 && s.rsFluid.get('0,64,0').wl === 1,
    'water next to a dry waterloggable block schedules a 5-tick fluid update (JS waterlog path)');
  ok(s.nativeBlock263At(1, 64, 0).props.waterlogged === 'false',
    'no synchronous per-call flood: the neighbour stays dry until its fluid tick is due');
  runTo(6);
  ok(s.nativeBlock263At(1, 64, 0).props.waterlogged === 'true', 'tick 6 waterlogs the first stairs next to the source');
  ok(s.nativeBlock263At(2, 64, 0).props.waterlogged === 'false', 'the second stairs waits for its own scheduled tick');
  ok(s.rsFluid && s.rsFluid.has('1,64,0') && s.rsFluid.get('1,64,0').until === 11 && s.rsFluid.get('1,64,0').wl === 1,
    'placeLiquid schedules the new waterlogged source 5 ticks later');
  runTo(11);
  ok(s.nativeBlock263At(2, 64, 0).props.waterlogged === 'true', 'tick 11 spreads waterlogging from the first stairs to the second');
  ok(s.nativeBlock263At(3, 64, 0).props.waterlogged === 'false', 'the third stairs still waits for its tick');
  runTo(16);
  ok(s.nativeBlock263At(3, 64, 0).props.waterlogged === 'true', 'tick 16 reaches the end of the touching chain');
  ok(s.waterlogged.has('0:1,64,0') && s.waterlogged.has('0:2,64,0') && s.waterlogged.has('0:3,64,0'),
    'server records waterlogged keys in the per-dimension map');
  ok(s.nativeBlock263At(5, 64, 0).props.waterlogged === 'false',
    'the queue does not cross the non-waterloggable stone block');
  ok(s.sent.some((p) => p.name === 'block_change' && p.location.x === 1), 'server sends block_change for a waterlogged cell');

  // placing a waterloggable block next to a source wakes the source through setBlock
  s.rsFluid = null; // let the first chain settle so this checks only the placed block
  setNative(s, 6, 64, 0, S('water', { level: '0', waterlogged: false }));
  setNative(s, 8, 64, 0, S('stone', {}));
  s.setBlockState263(7, 64, 0, stairs(false));
  ok(s.nativeBlock263At(7, 64, 0).props.waterlogged === 'false', 'placed dry stairs are not filled synchronously');
  runTo(s.tickN + 5);
  ok(s.nativeBlock263At(7, 64, 0).props.waterlogged === 'true', 'the queued source tick waterlogs a block placed beside it');

  // trySetFluid: LiquidBlockContainer.placeLiquid sets the block immediately and
  // schedules its own water tick
  setNative(s, 9, 64, 0, stairs(false));
  s.tickN = 100;
  const filled = s.trySetFluid(9, 64, 0, true, 1, false);
  ok(filled === true && s.nativeBlock263At(9, 64, 0).props.waterlogged === 'true',
    'flowing water fills a waterloggable block (LiquidBlockContainer) instead of stopping');
  ok(nameOf(s.nativeBlock263At(9, 64, 0).state) === 'oak_stairs', 'flowing-water fill keeps the stairs block itself');
  ok(s.rsFluid && s.rsFluid.has('9,64,0') && s.rsFluid.get('9,64,0').until === 105 && s.rsFluid.get('9,64,0').wl === 1,
    'placeLiquid schedules the waterlogged block tick 5 ticks ahead');

  // persistence: server structure block-entity maps save + reload
  s.structureBlockEntities = new Map([
    ['1,64,1', { x: 1, y: 64, z: 1, block: 'chest', kind: 'loot', nbt: { id: 'minecraft:chest', LootTable: 'minecraft:chests/simple_dungeon' }, lootTable: 'chests/simple_dungeon' }],
    ['2,64,2', { x: 2, y: 64, z: 2, block: 'trial_spawner', kind: 'block_entity', nbt: { id: 'minecraft:trial_spawner', ominous: 0 } }],
  ]);
  s.structureEntitiesAll = new Map([
    ['3,64,3', { x: 3, y: 64, z: 3, entity: 'minecraft:pig', type: 90, nbt: { id: 'minecraft:pig', Pos: [3.5, 64, 3.5] } }],
  ]);
  s.structureEntitiesSpawned = new Set(['3,64,3']);
  s.blockEntityExtra = new Map([['1,64,1', { CustomName: '{"text":"Loot"}' }]]);
  const save = s.buildSaveData();
  ok(!!save.structureBlockEntities && save.structureBlockEntities['1,64,1'].block === 'chest' &&
    save.structureBlockEntities['2,64,2'].block === 'trial_spawner',
    'buildSaveData writes structureBlockEntities with the world');
  ok(!!save.structureEntitiesAll && save.structureEntitiesAll['3,64,3'].entity === 'minecraft:pig',
    'buildSaveData writes structureEntitiesAll template entity records');
  ok(Array.isArray(save.structureEntitiesSpawned) && save.structureEntitiesSpawned.includes('3,64,3'),
    'buildSaveData writes structureEntitiesSpawned markers');
  ok(!!save.blockEntityExtra && save.blockEntityExtra['1,64,1'].CustomName.includes('Loot'),
    'buildSaveData writes blockEntityExtra');
  const plain = JSON.parse(JSON.stringify(save));
  const s2 = Object.create(LocalServer.prototype);
  s2.loadStructureMaps263(plain);
  ok(s2.structureBlockEntities instanceof Map && s2.structureBlockEntities.get('1,64,1').lootTable === 'chests/simple_dungeon',
    'loadStructureMaps263 restores structureBlockEntities (including nested NBT/loot table)');
  ok(s2.structureEntitiesAll instanceof Map && s2.structureEntitiesAll.get('3,64,3').type === 90,
    'loadStructureMaps263 restores structureEntitiesAll');
  ok(s2.structureEntitiesSpawned instanceof Set && s2.structureEntitiesSpawned.has('3,64,3'),
    'loadStructureMaps263 restores structureEntitiesSpawned as a Set');
  ok(s2.blockEntityExtra instanceof Map && s2.blockEntityExtra.get('1,64,1').CustomName.includes('Loot'),
    'loadStructureMaps263 restores blockEntityExtra');
  // old saves without the keys stay empty, no throw
  const s3 = Object.create(LocalServer.prototype);
  s3.loadStructureMaps263({});
  ok(s3.structureBlockEntities === undefined && s3.structureEntitiesSpawned === undefined,
    'loadStructureMaps263 tolerates old saves with no structure maps');
}

// ---------------------------------------------------------------------------
// 3. real ocean_monument generator (seed 42, monument at cx -51 / cz -364)
// ---------------------------------------------------------------------------
{
  const adapter = createGenerator263Adapter({
    seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables,
  });
  const MCX = -51, MCZ = -364;
  const x0 = MCX * 16 - 29, z0 = MCZ * 16 - 29; // real OceanMonumentStructure west/north: -845, -5853
  const counts = new Map();
  let nBlocks = 0;
  let xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  const poly = new Set(['prismarine', 'prismarine_bricks', 'dark_prismarine', 'sea_lantern', 'gold_block', 'wet_sponge', 'sponge']);
  const entities = [];
  const chunkAt = (x, y, z) => {
    const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
    const ch = adapter.genChunkNative(cx, cz);
    const sec = (ch.sections263 || [])[(y + 64) >> 4];
    return sec ? (sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)] | 0) : 0;
  };
  for (let cx = -53; cx <= -49; cx++) for (let cz = -366; cz <= -362; cz++) {
    const ch = adapter.genChunkNative(cx, cz);
    for (const e of ch.structureEntities || []) entities.push(e);
    for (let y = 20; y <= 66; y++) {
      const sec = (ch.sections263 || [])[(y + 64) >> 4];
      if (!sec) continue;
      for (let lz = 0; lz < 16; lz++) for (let lx = 0; lx < 16; lx++) {
        const st = sec[(((y + 64) & 15) << 8) | (lz << 4) | lx] | 0;
        const b = blockForState(st);
        if (!b || !poly.has(b.name)) continue;
        const x = cx * 16 + lx, z = cz * 16 + lz;
        counts.set(b.name, (counts.get(b.name) || 0) + 1);
        nBlocks++;
        if (x < xmin) xmin = x;
        if (x > xmax) xmax = x;
        if (z < zmin) zmin = z;
        if (z > zmax) zmax = z;
        if (y < ymin) ymin = y;
        if (y > ymax) ymax = y;
      }
    }
  }
  ok(nBlocks > 12000, 'ocean monument paints the real OceanMonumentPieces structure (' + nBlocks + ' palette blocks)');
  ok(xmin === x0 && xmax === x0 + 57, 'monument x footprint uses the vanilla west = chunkMin - 29 box (x ' + xmin + '..' + xmax + ')');
  ok(zmin === z0 && zmax === z0 + 57, 'monument z footprint uses the vanilla north = chunkMin - 29 box (z ' + zmin + '..' + zmax + ')');
  ok(ymin <= 38 && ymax === 60, 'monument box sits at y39..61 with fillColumnDown pillars below 39 (y ' + ymin + '..' + ymax + ')');
  ok((counts.get('prismarine_bricks') || 0) >= 6000, 'monument has prismarine bricks (' + (counts.get('prismarine_bricks') || 0) + ')');
  ok((counts.get('prismarine') || 0) >= 6000, 'monument has rough prismarine floors/walls (' + (counts.get('prismarine') || 0) + ')');
  ok((counts.get('dark_prismarine') || 0) >= 250, 'monument has dark prismarine trim (' + (counts.get('dark_prismarine') || 0) + ')');
  ok((counts.get('sea_lantern') || 0) >= 100, 'monument has sea lanterns (' + (counts.get('sea_lantern') || 0) + ')');
  ok((counts.get('wet_sponge') || 0) >= 60, 'monument has real wet sponge clusters (' + (counts.get('wet_sponge') || 0) + ')');
  ok((counts.get('sponge') || 0) === 0, 'monument no longer uses the old dry-sponge shell blocks');
  ok((counts.get('gold_block') || 0) === 8, 'monument has the 2x2x2 gold-block core (' + (counts.get('gold_block') || 0) + ')');
  let goldOk = 0;
  for (let gx = -821; gx <= -820; gx++) for (let gy = 43; gy <= 44; gy++) for (let gz = -5842; gz <= -5841; gz++) {
    if (nameOf(chunkAt(gx, gy, gz)) === 'gold_block') goldOk++;
  }
  ok(goldOk === 8, 'gold core is the real core-room 7..8 x 4..5 x 7..8 box (' + goldOk + '/8)');
  ok(nameOf(chunkAt(-828, 39, -5849)) === 'prismarine', 'core room floor sits on the base slab at the core room position');
  const start = adapter.genChunkNative(MCX, MCZ).structures?.starts?.['minecraft:monument'];
  const piece = start && start.Children && start.Children[0];
  ok(!!piece && piece.id === 'minecraft:omb' && piece.O === 'NORTH' && JSON.stringify(piece.BB) === JSON.stringify([-845, 39, -5853, -788, 61, -5796]),
    'seed-42 monument start is the vanilla OMB piece orientation NORTH in the real box');
  ok(entities.length === 3 && entities.every((e) => e.nbt && e.nbt.id === 'minecraft:elder_guardian'),
    'monument spawns three elder guardian structure entities (' + entities.length + ')');
  // determinism: a fresh adapter generates the same central chunk signature
  {
    const sig = (ad) => {
      const ch = ad.genChunkNative(MCX, MCZ);
      let h = 0;
      for (const sec of ch.sections263 || []) {
        if (!sec) continue;
        for (let i = 0; i < sec.length; i += 97) h = (Math.imul(h, 31) + (sec[i] | 0)) | 0;
      }
      return h;
    };
    const a1 = createGenerator263Adapter({ seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables });
    const a2 = createGenerator263Adapter({ seed: '42', data, blocks263, biomes263, blocks18, biomes18, structure2Tables: s2Tables });
    ok(sig(a1) === sig(a2), 'ocean monument generation is deterministic across fresh adapters');
  }
}

console.log(`item12 part9 263: ${passed} passed, ${failed} failed` + (fails.length ? '\n' + fails.join('\n') : ''));
if (failed) process.exit(1);
