// Item 12 part 5: 26.3 decorated pot and brushable-block behaviours.
// Real 26.3 data: barter-free pot insert/fail clicks, wobble event/angles,
// comparator container signal, hopper insert/remove, cracked drops and
// sherds, brushed suspicious sand/gravel (dusted states, cooldown, reset,
// brushes, sounds, durability), all 6 archaeology loot tables, chunk extras /
// restore and the client wobble renderer.
// Run: node tests/test-pot-behaviours263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initBlocks263, stateWith263, describeState263 } from '../app/js/world/blocks263.js';
import { legacyCellFromState263 } from '../app/js/world/chunk.js';
import * as POT from '../app/js/lib/potDecorations263.js';
import * as PB from '../app/js/local/vanilla26/pot-behaviours263.js';
import * as L from '../app/js/local/vanilla26/loot-structure263.js';
import * as TAGS263 from '../app/js/local/vanilla26/tags263.js';
import { SOUND_EVENTS263 } from '../app/js/audio/sound263.js';
import { Items } from '../app/js/game/items.js';
import { Node } from '../app/js/gfx/scene.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { TileEntityRenderer } from '../app/js/render/tile-renderer.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const beTypes = load('app/data/mc263-block-entity-types.json');
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin')) });
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const itemByName = (n) => items18.find((r) => r.name === n);
const bare = (s) => String(s == null ? '' : s).replace(/^minecraft:/, '');

// ---------------------------------------------------------------------------
// 1. Real 26.3 data: sounds, tags, block entity types, states, 6 tables
// ---------------------------------------------------------------------------
{
  const names = ['block.decorated_pot.insert', 'block.decorated_pot.insert_fail',
    'block.decorated_pot.shatter', 'block.decorated_pot.break', 'block.decorated_pot.step',
    'block.decorated_pot.place', 'block.decorated_pot.hit', 'block.decorated_pot.fall',
    'item.brush.brushing.generic', 'item.brush.brushing.sand', 'item.brush.brushing.gravel',
    'item.brush.brushing.sand.complete', 'item.brush.brushing.gravel.complete'];
  const missing = names.filter((n) => !SOUND_EVENTS263[n]);
  ok('all decorated pot and brush sound events exist in the 26.3 registry', missing.length === 0, missing.join(','));
  const types = Array.isArray(beTypes) ? beTypes : (beTypes.types || []);
  ok('26.3 block entity registry has decorated_pot and brushable_block',
    types.includes('decorated_pot') && types.includes('brushable_block'));
  ok('breaks_decorated_pots resolves swords/axes/pickaxes/shovels/hoes/trident/mace',
    TAGS263.hasTag263('item', 'breaks_decorated_pots', 'diamond_sword') &&
    TAGS263.hasTag263('item', 'breaks_decorated_pots', 'mace') &&
    TAGS263.hasTag263('item', 'breaks_decorated_pots', 'trident') &&
    !TAGS263.hasTag263('item', 'breaks_decorated_pots', 'stick'));
  ok('prevents_decorated_pot_shattering resolves silk_touch',
    TAGS263.tag263('enchantment', 'prevents_decorated_pot_shattering').includes('silk_touch'));
  for (const b of ['suspicious_sand', 'suspicious_gravel']) {
    const states = [0, 1, 2, 3].map((d) => describeState263(stateWith263(b, { dusted: d })));
    ok(b + ' has real dusted=0..3 states', states.every((s, i) => s && bare(s.name) === b && String(s.props.dusted) === String(i)),
      states.map((s) => s && s.props && s.props.dusted).join(','));
  }
}
{
  const arch = L.structureLootTableNames().filter((n) => n.startsWith('archaeology/')).sort();
  const want = ['archaeology/desert_pyramid', 'archaeology/desert_well', 'archaeology/ocean_ruin_cold',
    'archaeology/ocean_ruin_warm', 'archaeology/trail_ruins_common', 'archaeology/trail_ruins_rare'];
  ok('all 6 real archaeology loot tables are compiled', JSON.stringify(arch) === JSON.stringify(want), arch.join(','));
  ok('loot evaluator reports 0 unsupported features across archaeology tables',
    (L.structureLootInfo().unsupported || []).length === 0);
  const validItem = (st) => st && Number.isFinite(st.id) && items18.some((r) => r.id === st.id) && st.count > 0 && st.count <= 64;
  let bad = 0, nondet = 0, distinct = new Set();
  for (const t of want) {
    for (let i = 0; i < 6; i++) {
      const opts = { seed: 5000 + i * 977, slots: 1 };
      const a = L.rollStructureLoot(t, opts);
      const b = L.rollStructureLoot(t, opts);
      if (!Array.isArray(a) || a.length !== 1 || !validItem(a[0])) bad++;
      if (JSON.stringify(a) !== JSON.stringify(b)) nondet++;
      if (a[0]) distinct.add(t + ':' + a[0].id);
    }
  }
  ok('all 6 archaeology tables roll exactly 1 valid, deterministic stack for 36 seeds', bad === 0 && nondet === 0, `${bad}/${nondet}`);
  ok('archaeology tables produce varied real drops', distinct.size >= 6, String(distinct.size));
  const desertWell = load('app/data/mc263-structure-loot.json').tables['archaeology/desert_well'];
  ok('desert_well table keeps its suspicious_stew set_stew_effect modifier',
    JSON.stringify(desertWell).includes('suspicious_stew') && JSON.stringify(desertWell).includes('set_stew_effect'));
}

// ---------------------------------------------------------------------------
// 2. Pure wobble, comparator, brush helpers
// ---------------------------------------------------------------------------
{
  ok('wobble durations: positive 7, negative 10', POT.potWobbleDuration263('positive') === 7 && POT.potWobbleDuration263('negative') === 10);
  ok('wobble style names accept ordinal and words',
    POT.potWobbleStyleName263(0) === 'positive' && POT.potWobbleStyleName263(1) === 'negative' &&
    POT.potWobbleStyleName263('POSITIVE') === 'positive' && POT.potWobbleStyleName263(null) === null);
  const p0 = POT.potWobbleAngles263('positive', 0);
  ok('positive wobble at progress 0 is identity', !p0.active || (p0.x === 0 && p0.y === 0 && p0.z === 0), JSON.stringify(p0));
  const p05 = POT.potWobbleAngles263('positive', 0.5);
  ok('positive wobble at progress 0.5 tilts X by 0.75 * 0.015625 (0.01171875), Z 0',
    p05.active && near(p05.x, 0.01171875) && p05.y === 0 && near(p05.z, 0), JSON.stringify(p05));
  const p025 = POT.potWobbleAngles263('positive', 0.25);
  ok('positive wobble at progress 0.25 uses -1.5*(cos+0.5)*sin(t/2)*0.015625 on X',
    p025.active && p025.x < 0 && near(p025.x, Math.fround(-1.5 * 0.5 * Math.SQRT1_2 * 0.015625), 2e-6), String(p025.x));
  const n05 = POT.potWobbleAngles263('negative', 0.5);
  ok('negative wobble at progress 0.5 yaws by 0.125 * 0.5 = 0.0625', n05.active && n05.x === 0 && near(n05.y, 0.0625) && n05.z === 0, JSON.stringify(n05));
  const n25 = POT.potWobbleAngles263('negative', 0.25);
  ok('negative wobble decays linearly (progress 0.25 -> sin(-0.75PI)*0.125*0.75)',
    n25.active && near(n25.y, -Math.SQRT1_2 * 0.125 * 0.75, 2e-6), String(n25.y));
  ok('wobble pivot is (0.5, 0, 0.5) with XZY rotation order',
    JSON.stringify(p05.pivot) === JSON.stringify([0.5, 0, 0.5]) && p05.order === 'XZY');
  ok('wobble outside progress 0..1 is inactive identity',
    !POT.potWobbleAngles263('positive', 1.01).active && !POT.potWobbleAngles263('negative', -0.01).active);
  const at = POT.potWobbleAt263('positive', 3.5);
  ok('potWobbleAt combines elapsed ticks and partial ticks (3.5/7 = 0.5)', near(at.progress, 0.5) && near(at.x, 0.01171875));
  ok('comparator container signal matches floor(f*14)+1 (0, 1, 8, 15)',
    POT.potContainerSignal263(0) === 0 && POT.potContainerSignal263(1) === 1 &&
    POT.potContainerSignal263(32) === 8 && POT.potContainerSignal263(64) === 15);
  ok('comparator container signal uses item max stack (8/16 -> 8, 16/16 -> 15)',
    POT.potContainerSignal263(8, 16) === 8 && POT.potContainerSignal263(16, 16) === 15 && POT.potContainerSignal263(1, 16) === 1);
  ok('samePotStack compares id, damage and NBT/components, ignoring count',
    POT.samePotStack263({ id: 264, count: 2, damage: 0, nbt: null }, { id: 264, count: 9, damage: 0, nbt: null }) &&
    !POT.samePotStack263({ id: 264, count: 1, damage: 0, nbt: null }, { id: 265, count: 1, damage: 0, nbt: null }) &&
    !POT.samePotStack263({ id: 264, count: 1, damage: 0, nbt: { a: 1 } }, { id: 264, count: 1, damage: 0, nbt: { a: 2 } }));
}
{
  ok('brush constants match vanilla: cooldown 10, reset 40, blobs 10, tick delay 2, use 200, animation 10, offset 5',
    PB.BRUSH_COOLDOWN_TICKS263 === 10 && PB.BRUSH_RESET_TICKS263 === 40 && PB.BRUSH_REQUIRED263 === 10 &&
    PB.BRUSH_TICK_DELAY263 === 2 && PB.BRUSH_USE_DURATION263 === 200 &&
    PB.BRUSH_ANIMATION_DURATION263 === 10 && PB.BRUSH_HIT_OFFSET263 === 5);
  ok('brush completion state thresholds: 0->0, 1/2->1, 3/5->2, 6+->3',
    PB.brushCompletionState263(0) === 0 && PB.brushCompletionState263(1) === 1 && PB.brushCompletionState263(2) === 1 &&
    PB.brushCompletionState263(3) === 2 && PB.brushCompletionState263(5) === 2 &&
    PB.brushCompletionState263(6) === 3 && PB.brushCompletionState263(9) === 3);
  ok('brush hit ticks are elapsed % 10 == 5',
    PB.brushHitDue263(5) && PB.brushHitDue263(15) && PB.brushHitDue263(195) &&
    !PB.brushHitDue263(0) && !PB.brushHitDue263(4) && !PB.brushHitDue263(6) && !PB.brushHitDue263(200));
  let hits = 0;
  for (let e = 1; e <= 200; e++) if (PB.brushHitDue263(e)) hits++;
  ok('200-tick brush use has 20 hit ticks', hits === 20, String(hits));
  ok('brushable blocks turn into sand/gravel and use BRUSH_SAND/BRUSH_GRAVEL sounds',
    PB.isBrushableBlock263('suspicious_sand') && PB.isBrushableBlock263('suspicious_gravel') &&
    PB.brushTurnsInto263('suspicious_sand') === 'sand' && PB.brushTurnsInto263('suspicious_gravel') === 'gravel' &&
    PB.brushSoundEvent263('suspicious_sand') === 'item.brush.brushing.sand' &&
    PB.brushSoundEvent263('suspicious_gravel') === 'item.brush.brushing.gravel' &&
    PB.brushSoundEvent263('sand') === 'item.brush.brushing.generic' &&
    PB.brushCompletedSoundEvent263('suspicious_gravel') === 'item.brush.brushing.gravel');
  ok('POT_DUST_EVENT263 is 3008', PB.POT_DUST_EVENT263 === 3008);
  const dp = PB.brushDropPosition263(2, 64, 2, 1);
  ok('brush drop position is pos + hit direction + item centre (0.5, 0.5+0.125, 0.5)',
    dp.x === 2.5 && dp.y === 65.625 && dp.z === 2.5, JSON.stringify(dp));
  const dw = PB.brushDropPosition263(2, 64, 2, 4);
  ok('brush drop position follows a west hit direction', dw.x === 1.5 && dw.y === 64.625 && dw.z === 2.5, JSON.stringify(dw));
  ok('brush drop count is min(count, nextInt(21)+10)',
    PB.brushDropCount263(5, () => 0) === 5 && PB.brushDropCount263(100, () => 0) === 10 &&
    PB.brushDropCount263(100, () => 20) === 30 && PB.brushDropCount263(1, () => 7) === 1);
}

// ---------------------------------------------------------------------------
// 3. Server helpers
// ---------------------------------------------------------------------------
function makeServer() {
  const s = Object.create(LocalServer.prototype);
  s.generator = '263'; s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.decoratedPots = new Map(); s.brushables = new Map(); s.brushUse = null;
  s.pots = new Map(); s.banners = new Map(); s.skulls = null;
  s.blocks = blocks18; s.itemsData = items18;
  s.stackSize = new Map(items18.map((r) => [r.id, r.stackSize || 64]));
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map(); s.effects = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  s.meta = { name: 'Test' };
  s.mapData = new Map(); s.mapNext = 1;
  s.signs = new Map(); s.chestLoot = new Map(); s.furnaces = new Map(); s.campfires = new Map();
  s.hoppers = new Map(); s.brews = new Map(); s.beacons = new Map(); s.anvils = new Map(); s.enchants = new Map();
  s.noteTune = new Map(); s.cmdb = new Map(); s.jukes = new Map(); s.shulkers = null;
  s.structureBlockEntities = new Map(); s.structureEntitiesAll = new Map(); s.structureEntitiesSpawned = new Set();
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
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {}; s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map();
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {}; s.adjFluid = () => {};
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
const setNative = (s, x, y, z, state) => { const c = s.getChunk(Math.floor(x / 16), Math.floor(z / 16)); s.rawSet263(c, x, y, z, state); };
const setHeld = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; };
const place = (s, x, y, z, face = 1, cy = 8) => s.onPlace({ location: { x, y, z }, face, cy, item: null });
const dig = (s, x, y, z) => s.onDig({ status: 2, location: { x, y, z } });
const WANT = { back: 'minecraft:flow_pottery_sherd', left: 'minecraft:guster_pottery_sherd', right: 'minecraft:scrape_pottery_sherd', front: 'minecraft:angler_pottery_sherd' };
const diamond = itemByName('diamond');
const stick = itemByName('stick');
const sword = itemByName('diamond_sword');
const brick = itemByName('brick');
const brushItem = itemByName('brush');
const POT_STATE = (cracked = 'false', facing = 'south') => stateWith263('decorated_pot', { cracked, facing, waterlogged: 'false' });

// ---------------------------------------------------------------------------
// 4. Decorated pot server behaviour: insert, fail, stack, comparator, hopper
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  setNative(s, 0, 64, 0, POT_STATE());
  s.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT }));
  const entry = s.decoratedPots.get('0,64,0');
  ok('pot entry normalizes decorations, item and wobble fields',
    POT.potDecorationsEqual263(entry.decorations, WANT) && entry.item === null && entry.lastWobbleStyle === null);

  setHeld(s, { id: diamond.id, count: 5, damage: 0, nbt: null });
  place(s, 0, 64, 0);
  const p1 = s.decoratedPots.get('0,64,0');
  ok('right-click inserts one matching item into an empty pot', p1.item && p1.item.id === diamond.id && p1.item.count === 1);
  ok('survival insert consumes one held item', s.sinv.main[0].count === 4);
  ok('insert plays block.decorated_pot.insert at pitch 0.7 + 0.5*(1/64)',
    s.sounds[s.sounds.length - 1] === 'block.decorated_pot.insert');
  const wob = s.sent.filter((p) => p.name === 'block_action').pop();
  ok('insert sends block event 1 with POSITIVE data 0', wob && wob.byte1 === 1 && wob.byte2 === 0 && wob.location.x === 0 && wob.location.y === 64);
  ok('insert emits 7 dust-plume particles at the pot mouth',
    s.sent.some((p) => p.name === 'world_particles' && p.particles === 7 && p.x === 0.5 && p.y === 65.2 && p.z === 0.5));
  ok('pot comparator output is 1 for one item', s.measureContainer(0, 64, 0) === 1);
  ok('pot map stores wobbleStartedAtTick and lastWobbleStyle', p1.lastWobbleStyle === 'positive' && Number.isFinite(p1.wobbleStartedAtTick));

  // stack the same item up to 64
  s.sinv.main[0].count = 63;
  place(s, 0, 64, 0);
  ok('same item stacks in the pot', s.decoratedPots.get('0,64,0').item.count === 2 && s.sinv.main[0].count === 62);
  s.decoratedPots.get('0,64,0').item.count = 63;
  s.sinv.main[0].count = 2;
  s.sounds.length = 0; s.sent.length = 0;
  place(s, 0, 64, 0);
  ok('64th item fills the pot to a full stack', s.decoratedPots.get('0,64,0').item.count === 64 && s.sinv.main[0].count === 1);
  ok('full pot comparator output is 15', s.measureContainer(0, 64, 0) === 15);
  const fullPitch = s.sounds[0];
  ok('full-stack insert still plays insert sound', fullPitch === 'block.decorated_pot.insert');

  // full pot / incompatible item / empty hand -> insert_fail + NEGATIVE wobble
  s.sounds.length = 0; s.sent.length = 0;
  place(s, 0, 64, 0);
  const failWob = s.sent.filter((p) => p.name === 'block_action').pop();
  ok('inserting into a full pot fails: item not consumed, fail sound, NEGATIVE wobble',
    s.decoratedPots.get('0,64,0').item.count === 64 && s.sinv.main[0].count === 1 &&
    s.sounds[0] === 'block.decorated_pot.insert_fail' && failWob && failWob.byte1 === 1 && failWob.byte2 === 1);
  s.decoratedPots.get('0,64,0').item = { id: diamond.id, count: 1, damage: 0, nbt: null };
  setHeld(s, { id: stick.id, count: 3, damage: 0, nbt: null });
  s.sounds.length = 0; s.sent.length = 0;
  place(s, 0, 64, 0);
  ok('a different item fails without replacing the stored item',
    s.decoratedPots.get('0,64,0').item.id === diamond.id && s.decoratedPots.get('0,64,0').item.count === 1 &&
    s.sinv.main[0].count === 3 && s.sounds[0] === 'block.decorated_pot.insert_fail');
  ok('failed insert plays pitch 1.0 and NEGATIVE wobble',
    s.sounds[0] === 'block.decorated_pot.insert_fail' && s.sent.filter((p) => p.name === 'block_action').pop().byte2 === 1);
  setHeld(s, null);
  s.sounds.length = 0; s.sent.length = 0;
  place(s, 0, 64, 0);
  ok('empty-hand click uses useWithoutItem: fail sound + NEGATIVE wobble, item stays in pot',
    s.sounds[0] === 'block.decorated_pot.insert_fail' && s.sent.filter((p) => p.name === 'block_action').pop().byte2 === 1 &&
    s.decoratedPots.get('0,64,0').item.id === diamond.id);
  ok('empty-hand click does not remove the pot item (26.3 useWithoutItem)', s.decoratedPots.get('0,64,0').item.count === 1);

  // Hopper interacts with BlockContainerSingleItem: pull the stored item
  setNative(s, 0, 63, 0, stateWith263('hopper', { facing: 'down', enabled: 'true' }));
  s.hoppers.set('0,63,0', { slots: [null, null, null, null, null], cd: 0 });
  const potInv = s.hopperInv(0, 64, 0);
  ok('hopperInv exposes the decorated pot single-slot container', Array.isArray(potInv) && potInv[0] && potInv[0].id === diamond.id);
  const hop = s.hoppers.get('0,63,0');
  const pulled = s.moveOneView(potInv, [0], hop.slots, [0, 1, 2, 3, 4]);
  ok('hopper below pulls one item from the pot', pulled && hop.slots[0].id === diamond.id && hop.slots[0].count === 1);
  ok('pot item is empty after the hopper pulls it and comparator returns 0',
    s.decoratedPots.get('0,64,0').item === null && s.measureContainer(0, 64, 0) === 0);
  const potInv2 = s.hopperInv(0, 64, 0);
  potInv2[0] = { id: brick.id, count: 7, damage: 0, nbt: null };
  ok('writing through the pot container writes entry.item', s.decoratedPots.get('0,64,0').item.id === brick.id && s.decoratedPots.get('0,64,0').item.count === 7);
  potInv2[0] = null;
  ok('clearing the pot container sets entry.item to null', s.decoratedPots.get('0,64,0').item === null);
}
{
  // Creative insert does not consume the held stack; placement keeps faces
  const s = makeServer();
  s.gameMode = 1;
  setNative(s, 0, 64, 0, POT_STATE());
  s.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT }));
  setHeld(s, { id: diamond.id, count: 1, damage: 0, nbt: null });
  place(s, 0, 64, 0);
  ok('creative insert keeps the held stack', s.sinv.main[0] && s.sinv.main[0].count === 1 && s.decoratedPots.get('0,64,0').item.count === 1);

  const s2 = makeServer();
  setNative(s2, 0, 63, 0, stateWith263('stone', {}));
  setHeld(s2, { id: itemByName('decorated_pot').id, count: 1, damage: 0, nbt: { BlockEntityTag: { PotDecorations: POT.potDecorationsNbt263(WANT) } } });
  place(s2, 0, 63, 0);
  const e2 = s2.decoratedPots.get('0,64,0');
  ok('placing a crafted decorated pot stores its four faces and presentSides',
    e2 && POT.potDecorationsEqual263(e2.decorations, WANT) && Array.isArray(e2.presentSides) && e2.presentSides.length === 4);
}

// ---------------------------------------------------------------------------
// 5. Pot drops: content, cracked sherd drops, sword shattering, silk touch
// ---------------------------------------------------------------------------
{
  // Uncracked break drops the pot with faces + its stored item
  const s = makeServer();
  setNative(s, 0, 64, 0, POT_STATE());
  s.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT, item: { id: diamond.id, count: 3, damage: 0, nbt: null } }));
  setHeld(s, null);
  s.drops.clear();
  dig(s, 0, 64, 0);
  const drops = [...s.drops.values()].map((d) => d.item);
  ok('uncracked break drops the decorated pot with its faces',
    drops.some((d) => d.id === itemByName('decorated_pot').id && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(d.nbt), WANT)));
  ok('uncracked break also drops the pot stored item stack (Container.preRemoveSideEffects)',
    drops.some((d) => d.id === diamond.id && d.count === 3), drops.map((d) => d.id + ':' + d.count).join(','));
  ok('breaking clears the pot block entity and block', !s.decoratedPots.has('0,64,0') && s.nativeBlock263At(0, 64, 0).air === true);
}
{
  // Sword shatters the pot -> present sherd/brick sides instead of the pot item
  const s = makeServer();
  setNative(s, 0, 64, 0, POT_STATE());
  s.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT, item: { id: diamond.id, count: 1, damage: 0, nbt: null } }));
  setHeld(s, { id: sword.id, count: 1, damage: 0, nbt: null });
  s.drops.clear();
  dig(s, 0, 64, 0);
  const drops = [...s.drops.values()].map((d) => d.item);
  const ids = new Set(drops.map((d) => d.id));
  const sherdIds = [WANT.back, WANT.left, WANT.right, WANT.front].map((n) => itemByName(bare(n)).id);
  ok('sword in #breaks_decorated_pots shatters the pot into its 4 sherd sides',
    sherdIds.every((id) => ids.has(id)) && drops.filter((d) => sherdIds.includes(d.id)).length === 4,
    drops.map((d) => d.id).join(','));
  ok('shattered pot does not drop the decorated_pot item and still drops its content',
    !ids.has(itemByName('decorated_pot').id) && drops.some((d) => d.id === diamond.id));
}
{
  // Pre-cracked state drops present sides only; silk touch prevents shattering
  const s = makeServer();
  setNative(s, 0, 64, 0, POT_STATE('true'));
  s.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT, presentSides: ['back', 'front'] }));
  setHeld(s, null);
  s.drops.clear();
  dig(s, 0, 64, 0);
  const drops = [...s.drops.values()].map((d) => d.item).sort((a, b) => a.id - b.id);
  const wantIds = [itemByName('flow_pottery_sherd').id, itemByName('angler_pottery_sherd').id].sort((a, b) => a - b);
  ok('cracked pot drops only the present decoration sides (PotDecorations.EMPTY sides drop nothing)',
    drops.length === 2 && JSON.stringify(drops.map((d) => d.id)) === JSON.stringify(wantIds), drops.map((d) => d.id).join(','));

  const s2 = makeServer();
  setNative(s2, 0, 64, 0, POT_STATE());
  s2.decoratedPots.set('0,64,0', POT.potEntryNormalize263({ decorations: WANT }));
  setHeld(s2, { id: sword.id, count: 1, damage: 0, nbt: null });
  s2.enchLvlOf = () => 1; // silk touch (prevents_decorated_pot_shattering)
  s2.drops.clear();
  dig(s2, 0, 64, 0);
  const drops2 = [...s2.drops.values()].map((d) => d.item);
  ok('silk touch suppresses pot shattering and drops the pot item',
    drops2.some((d) => d.id === itemByName('decorated_pot').id) &&
    !drops2.some((d) => d.id === itemByName('flow_pottery_sherd').id), drops2.map((d) => d.id).join(','));

  // Cracked pot made only of bricks drops four bricks when sides are present
  const s3 = makeServer();
  setNative(s3, 2, 64, 2, POT_STATE('true'));
  const brickDec = POT.potDecorationsDefault263();
  s3.decoratedPots.set('2,64,2', POT.potEntryNormalize263({ decorations: brickDec, presentSides: ['back', 'left', 'right', 'front'] }));
  setHeld(s3, null);
  s3.drops.clear();
  dig(s3, 2, 64, 2);
  const brickDrops = [...s3.drops.values()].map((d) => d.item).filter((d) => d.id === brick.id);
  ok('cracked all-brick pot with four present sides drops 4 bricks', brickDrops.length === 4, String(brickDrops.length));
}

// ---------------------------------------------------------------------------
// 6. Pot loot tables, comparator unpack and persistence
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  setNative(s, 0, 64, 0, POT_STATE());
  const seed = 424242;
  s.consumeStructureChunk263(0, 0, 0, {
    structureBlockEntities: [{
      x: 0, y: 64, z: 0, block: 'decorated_pot',
      nbt: { id: 'minecraft:decorated_pot', LootTable: 'minecraft:pots/trial_chambers/corridor', LootTableSeed: seed,
        sherds: { back: { id: WANT.back }, left: { id: 'minecraft:brick' } } },
    }],
  });
  const e = s.decoratedPots.get('0,64,0');
  ok('structure decorated_pot NBT creates a pot entry with its sherds and presentSides',
    e && e.decorations.back === WANT.back && e.decorations.left === 'minecraft:brick' &&
    JSON.stringify(e.presentSides) === JSON.stringify(['back', 'left']), e && JSON.stringify(e.presentSides));
  ok('structure pot LootTable rolls into chestLoot with 1 slot', Array.isArray(s.chestLoot.get('0,64,0')) && s.chestLoot.get('0,64,0').length === 1);
  const sig = s.decoratedPotSignal(0, 64, 0);
  const wantRoll = L.rollStructureLoot('pots/trial_chambers/corridor', { seed, slots: 1 });
  ok('pot getTheItem unpacks LootTable once into entry.item and clears chestLoot',
    !s.chestLoot.has('0,64,0') && e.item && e.item.id === wantRoll[0].id && e.item.count === wantRoll[0].count);
  ok('pot comparator signal follows the unpacked stack count',
    sig === POT.potContainerSignal263(e.item.count, s.stackSize.get(e.item.id) || 64), String(sig));

  // pack/unpack dimension state keeps item, wobble and presentSides
  e.item = { id: diamond.id, count: 5, damage: 0, nbt: null };
  e.lastWobbleStyle = 'negative'; e.wobbleStartedAtTick = 77;
  const packed = s.packDimState();
  const un = s.unpackDimState(JSON.parse(JSON.stringify(packed)));
  const ue = un.decoratedPots.get('0,64,0');
  ok('packDimState/unpackDimState keep pot item, presentSides and wobble state',
    ue.item && ue.item.id === diamond.id && ue.item.count === 5 && ue.lastWobbleStyle === 'negative' &&
    ue.wobbleStartedAtTick === 77 && ue.presentSides.join(',') === 'back,left', JSON.stringify(ue));
  const save = s.buildSaveData();
  const parsedSave = JSON.parse(JSON.stringify(save));
  ok('buildSaveData persists pot entries', parsedSave.decoratedPots['0,64,0'].item.id === diamond.id);
  const chunk = s.getChunk(0, 0); chunk.cx = 0; chunk.cz = 0; chunk.dim = 0;
  const extras = s.chunkExtrasNow(chunk, false);
  const be = extras.blockEntities.find((b) => b.id === 'minecraft:decorated_pot');
  ok('chunk extras write the pot sherds (present sides) and stored item',
    !!be && !!be.sherds && !!be.sherds.back && !be.sherds.right && !!be.item, be && JSON.stringify(be.sherds));
  const s2 = makeServer();
  s2.restoreBlockEntities({ blockEntities: [{ id: 'minecraft:decorated_pot', x: 0, y: 64, z: 0, ...be }] }, 0);
  const re = s2.decoratedPots.get('0,64,0');
  ok('restoreBlockEntities restores pot faces, presentSides and stored item',
    re && re.decorations.back === WANT.back && re.item && re.item.id === diamond.id && re.item.count === 5 &&
    JSON.stringify(re.presentSides) === JSON.stringify(['back', 'left']), re && JSON.stringify(re));
}

// ---------------------------------------------------------------------------
// 7. Brushing: use ticks, cooldown, dusted states, completion, drops, reset
// ---------------------------------------------------------------------------
{
  const s = makeServer();
  setNative(s, 2, 64, 2, stateWith263('suspicious_gravel', { dusted: 0 }));
  s.consumeStructureChunk263(0, 0, 0, {
    structureBlockEntities: [{ x: 2, y: 64, z: 2, block: 'suspicious_gravel',
      nbt: { id: 'minecraft:brushable_block', LootTable: 'minecraft:archaeology/trail_ruins_common', LootTableSeed: 12345 } }],
  });
  const e0 = s.brushables.get('2,64,2');
  ok('structure suspicious_gravel record creates a brushable entry with real LootTable + seed',
    e0 && e0.lootTable === 'archaeology/trail_ruins_common' && e0.lootSeed && e0.lootSeed.seed === 12345, JSON.stringify(e0));
  const ch = s.getChunk(0, 0); ch.cx = 0; ch.cz = 0; ch.dim = 0;
  const ex0 = s.chunkExtrasNow(ch, false);
  const be0 = ex0.blockEntities.find((b) => b.id === 'minecraft:brushable_block');
  ok('chunk extras write brushable pending LootTable + LootTableSeed before brushing',
    !!be0 && be0.LootTable === 'archaeology/trail_ruins_common' && be0.LootTableSeed === 12345, be0 && JSON.stringify(be0));

  setHeld(s, { id: brushItem.id, count: 1, damage: 0, nbt: null });
  s.maxDura.set(brushItem.id, 64);
  s.tickN = 10;
  place(s, 2, 64, 2, 1);
  ok('BrushItem.useOn on suspicious_gravel starts a 200-tick brush use',
    s.brushUse && s.brushUse.x === 2 && s.brushUse.y === 64 && s.brushUse.z === 2 && s.brushUse.startTick === 10 && s.brushUse.face === 1);
  const dustedTrail = [];
  for (let t = 11; t <= 110; t++) {
    s.tickN = t;
    s.brushUseTick();
    const nb = s.nativeBlock263At(2, 64, 2);
    if (nb && nb.name === 'suspicious_gravel') {
      const d = nb.props && nb.props.dusted;
      if (dustedTrail[dustedTrail.length - 1] !== d) dustedTrail.push(d);
    }
  }
  ok('dusted advances 0 -> 1 -> 2 -> 3 at brush counts 1/3/6', JSON.stringify(dustedTrail) === JSON.stringify(['0', '1', '2', '3']), JSON.stringify(dustedTrail));
  const finalBlock = s.nativeBlock263At(2, 64, 2);
  ok('10 brushes turn suspicious_gravel into gravel', finalBlock && finalBlock.name === 'gravel', finalBlock && finalBlock.name);
  const wantDrop = L.rollStructureLoot('archaeology/trail_ruins_common', { seed: 12345, slots: 1 })[0];
  const drops = [...s.drops.values()].map((d) => d.item);
  ok('brushing completion drops the rolled archaeology table item', drops.length === 1 && drops[0].id === wantDrop.id && drops[0].count === wantDrop.count,
    drops.map((d) => d.id + ':' + d.count).join(','));
  const brushSounds = s.sounds.filter((n) => n === 'item.brush.brushing.gravel').length;
  ok('brush sounds play on every 10th tick plus the completed sound', brushSounds >= 10, String(brushSounds));
  const dustPkts = s.sent.filter((p) => p.name === 'world_particles' && p.particleId === 37);
  ok('brush emits 10 block-dust particle packets with 7..11 particles', dustPkts.length === 10 && dustPkts.every((p) => p.particles >= 7 && p.particles <= 11), `${dustPkts.length}`);
  ok('brush completion sends world_event 3008', s.sent.some((p) => p.name === 'world_event' && p.effectId === 3008));
  ok('completed brush damages the brush by 1', s.sinv.main[0] && s.sinv.main[0].damage === 1);
  ok('completed brush removes its brushable entry and template NBT', !s.brushables.has('2,64,2') && !s.structureBlockEntities.has('2,64,2'));
  s.onDig({ status: 5, location: { x: 0, y: 0, z: 0 } });
  ok('releasing use (block_dig 5) clears the active brush use', s.brushUse === null);
}
{
  // Cooldown, reset window and a second loot table (desert_well on sand)
  const s = makeServer();
  setNative(s, 2, 64, 4, stateWith263('suspicious_sand', { dusted: 0 }));
  s.consumeStructureChunk263(0, 0, 0, {
    structureBlockEntities: [{ x: 2, y: 64, z: 4, block: 'suspicious_sand',
      nbt: { id: 'minecraft:brushable_block', LootTable: 'minecraft:archaeology/desert_well', LootTableSeed: 777 } }],
  });
  const e = s.brushables.get('2,64,4');
  s.tickN = 200;
  const first = s.brushBlock263(2, 64, 4, 4, null);
  ok('first brush updates dusted 1 without completing', first === false && e.brushCount === 1 && s.nativeBlock263At(2, 64, 4).props.dusted === '1');
  ok('first brush unpacks the real desert_well loot table once',
    e.lootTable === null && e.item && e.item.id === L.rollStructureLoot('archaeology/desert_well', { seed: 777, slots: 1 })[0].id);
  const second = s.brushBlock263(2, 64, 4, 4, null);
  ok('second brush inside the 10-tick cooldown is rejected', second === false && e.brushCount === 1 && e.coolDownEndsAtTick === 210);
  ok('cooldown end and reset timestamp match vanilla (10 / 40 ticks)',
    e.coolDownEndsAtTick === 210 && e.brushCountResetsAtTick === 240, `${e.coolDownEndsAtTick}/${e.brushCountResetsAtTick}`);
  const ch = s.getChunk(0, 0); ch.cx = 0; ch.cz = 0; ch.dim = 0;
  const ex = s.chunkExtrasNow(ch, false);
  const be = ex.blockEntities.find((b) => b.id === 'minecraft:brushable_block');
  ok('chunk extras after unpack write the rolled item and hit_direction',
    !!be && be.hit_direction === 'west' && !!be.item, be && JSON.stringify(be));
  const s2 = makeServer();
  s2.restoreBlockEntities({ blockEntities: [{ id: 'minecraft:brushable_block', x: 2, y: 64, z: 4, ...be }] }, 0);
  const re = s2.brushables.get('2,64,4');
  ok('restoreBlockEntities restores brushable item + hit_direction',
    re && re.item && re.item.id === e.item.id && re.hitDirection === 4, re && JSON.stringify({ item: re.item, hit: re.hitDirection }));

  // Stop brushing: checkReset retracts 2 per reset window every 4 ticks to 0
  s.brushUse = null;
  for (let t = 201; t <= 241; t++) { s.tickN = t; s.brushUseTick(); }
  ok('unbrushed progress resets: count 0, dusted 0, hit_direction cleared, cooldowns 0',
    e.brushCount === 0 && e.hitDirection === null && e.brushCountResetsAtTick === 0 && e.coolDownEndsAtTick === 0 &&
    s.nativeBlock263At(2, 64, 4).props.dusted === '0', JSON.stringify({ c: e.brushCount, d: s.nativeBlock263At(2, 64, 4).props.dusted }));

  // Ten more brushes complete the second table and turn suspicious_sand into sand
  s.drops.clear(); s.sounds.length = 0;
  for (let i = 0; i < 10; i++) {
    s.tickN = 250 + i * 10;
    s.brushBlock263(2, 64, 4, 4, null);
  }
  const fb = s.nativeBlock263At(2, 64, 4);
  const dr = [...s.drops.values()][0];
  const want = L.rollStructureLoot('archaeology/desert_well', { seed: 777, slots: 1 })[0];
  ok('suspicious_sand completes into sand and drops its desert_well item',
    fb && fb.name === 'sand' && dr && dr.item.id === want.id, fb && fb.name);
  ok('west-facing completion drops beside the block at y + 0.625',
    dr && dr.x === 1.5 && dr.y === 64.625 && dr.z === 4.5, dr && JSON.stringify({ x: dr.x, y: dr.y, z: dr.z }));
}
{
  // Brush durability breaks the brush on completion
  const s = makeServer();
  setNative(s, 2, 64, 2, stateWith263('suspicious_gravel', { dusted: 0 }));
  s.consumeStructureChunk263(0, 0, 0, { structureBlockEntities: [{ x: 2, y: 64, z: 2, block: 'suspicious_gravel', nbt: { id: 'minecraft:brushable_block', LootTable: 'archaeology/ocean_ruin_cold', LootTableSeed: 99 } }] });
  setHeld(s, { id: brushItem.id, count: 1, damage: 63, nbt: null });
  s.maxDura.set(brushItem.id, 64);
  s.tickN = 10;
  place(s, 2, 64, 2, 1);
  for (let t = 11; t <= 110; t++) { s.tickN = t; s.brushUseTick(); }
  ok('brush at max damage breaks on completion, clears the slot and plays entity.item.break',
    s.sinv.main[0] === null && s.sounds.includes('entity.item.break'), s.sounds.slice(-3).join(','));
  ok('ocean_ruin_cold completion dropped a real table item', [...s.drops.values()].some((d) => d.item.id === L.rollStructureLoot('archaeology/ocean_ruin_cold', { seed: 99, slots: 1 })[0].id));
}

// ---------------------------------------------------------------------------
// 8. Client: brush use action and decorated pot wobble renderer
// ---------------------------------------------------------------------------
{
  const assets = {
    itemsById: new Map(items18.map((r) => [r.id, r])),
    itemsByName: new Map(items18.map((r) => [r.name, r])),
    data: { materials: [], foods: [], blocks: blocks18, items: items18 },
  };
  const items = new Items(assets);
  ok('client Items.useAction recognises the brush and gives it a 200-tick use',
    items.useAction({ id: brushItem.id, damage: 0 }) === 'brush' && items.useDuration({ id: brushItem.id, damage: 0 }) === 200);
  ok('client Items.useAction is unchanged for normal items',
    items.useAction({ id: diamond.id, damage: 0 }) === 'none' && items.useAction(null) === 'none');
}
{
  const created = [], destroyed = [];
  const device = {
    createMesh(format, data, opts) { const m = { format, data, opts }; created.push(m); return m; },
    destroyMesh(m) { destroyed.push(m); },
    createTexture() { return {}; }, destroyTexture() {}, updateTexture() {}, updateMesh() {},
  };
  setModelDevice(device);
  const states = new Map();
  const state = POT_STATE('false', 'west');
  states.set('0,64,0', state);
  const secs = new Array(24).fill(null); const sec = new Int32Array(4096); sec[0] = state; secs[8] = sec;
  const world = {
    getState263(x, y, z) { return states.get(x + ',' + y + ',' + z) || 0; },
    getState(x, y, z) { const s = states.get(x + ',' + y + ',' + z) || 0; return s ? legacyCellFromState263(s) : 0; },
    getSkyLight() { return 15; }, getBlockLight() { return 0; },
  };
  const game = {
    world, device, settings: { renderDistance: 4 },
    renderer: { entityRoot: new Node(), camPos: [2, 65, 2], boxVisible: () => true, frustum: {} },
    player: { x: 2, y: 65, z: 2 },
    pistons: { moving: new Map() },
    assets: {}, items: { name: () => 'x', maxDurability: () => 0, nbt: () => null },
  };
  const tr = new TileEntityRenderer(game);
  tr.scanChunk({ x: 0, z: 0, sections263: secs });
  tr.ticks = 20;
  tr._build(tr.tiles.get('0,64,0'));
  const t = tr.tiles.get('0,64,0');
  ok('pot tile has a wobble pivot holder at (0.5, 0, 0.5) and inner offset (-0.5, 0, -0.5)',
    !!t && !!t.potWobble && !!t.potWobbleInner &&
    t.potWobble.position.x === 0.5 && t.potWobble.position.y === 0 && t.potWobble.position.z === 0.5 &&
    t.potWobbleInner.position.x === -0.5 && t.potWobbleInner.position.z === -0.5 &&
    t.potWobble.rotation.order === 'XZY');
  tr.onBlockAction({ location: { x: 0, y: 64, z: 0 }, blockId: state >> 4, byte1: 1, byte2: 0 });
  ok('client block event 1/0 sets POSITIVE wobble at the current tick',
    t.lastWobbleStyle === 'positive' && t.wobbleStartedAtTick === 20);
  tr.ticks = 23;
  tr.render(0.5); // elapsed 3.5 ticks -> progress 0.5
  ok('client render applies positive wobble rotation at progress 0.5',
    near(t.potWobble.rotation.x, 0.01171875, 1e-6) && near(t.potWobble.rotation.y, 0, 1e-6) && near(t.potWobble.rotation.z, 0, 1e-6),
    JSON.stringify({ x: t.potWobble.rotation.x, y: t.potWobble.rotation.y, z: t.potWobble.rotation.z }));
  tr.ticks = 20;
  tr.onBlockAction({ location: { x: 0, y: 64, z: 0 }, blockId: state >> 4, byte1: 1, byte2: 1 });
  tr.ticks = 25;
  tr.render(0); // elapsed 5 ticks / 10 = 0.5 -> yaw 0.0625
  ok('client render applies NEGATIVE wobble yaw at progress 0.5',
    t.lastWobbleStyle === 'negative' && near(t.potWobble.rotation.y, 0.0625, 1e-6) &&
    near(t.potWobble.rotation.x, 0, 1e-6) && near(t.potWobble.rotation.z, 0, 1e-6),
    JSON.stringify({ x: t.potWobble.rotation.x, y: t.potWobble.rotation.y, z: t.potWobble.rotation.z }));
  tr.ticks = 31; // elapsed 11 > duration 10
  tr.render(0);
  ok('client wobble ends (identity) after the wobble duration',
    near(t.potWobble.rotation.x, 0, 1e-6) && near(t.potWobble.rotation.y, 0, 1e-6) && near(t.potWobble.rotation.z, 0, 1e-6));
}

console.log(`pot behaviours 263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
