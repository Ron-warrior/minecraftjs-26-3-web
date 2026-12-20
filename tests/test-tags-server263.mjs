// Item 6 (26.3 tags): server-path integration.
// Covers the 4 mined-with block tags + tool speed/harvest/drops (real dig
// info and onDig on native chunks), item tags (fuel/food/tool tags), the
// enchanting table + anvil on real 26.3 enchantment tags, and the damage
// rules from the 26.3 damage type registry + tags. Legacy worlds keep the
// 1.8 path (checked with generator 'legacy').
// Run: node tests/test-tags-server263.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import {
  initBlocks263, stateWith263, stateWith263 as stWith263, defaultState263,
} from '../app/js/world/blocks263.js';
import * as TAGS263 from '../app/js/local/vanilla26/tags263.js';
import * as ENCH263 from '../app/js/local/vanilla26/enchant263.js';
import * as DMG263 from '../app/js/local/vanilla26/damage263.js';
import { FISHING_ENCHANTS263, rollFishingEnchants263 } from '../app/js/local/vanilla26/fishing263.js';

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
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
}
const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const itemId = (name) => {
  const r = items18.find((x) => x.name === name);
  if (!r) throw new Error('items.json has no row named ' + name);
  return r.id;
};
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- plain server harness: legacy cells (map), full 26.3 systems ----------
function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  s.generator = opts.generator || '263';
  s.seed = '42'; s.seedString = '42'; s.dim = 0; s.dims = 0; s.tickN = 1; s.time = 1000;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 2; s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.effects = new Map(); s.fx = new Map(); s.hurtCd = 0; s.blockT = 0; s.xpLevel = 30; s.xpBar = 0; s.xpTotal = 100;
  s.rules = { doTileDrops: true, keepInventory: false, showDeathMessages: true, doMobSpawning: false };
  s.furnaces = new Map(); s.enchants = new Map(); s.anvils = new Map(); s.openWin = null;
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0, onGround: true };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false, creative: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: { enchantments: [] } },
  };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null, windowId: 0 };
  s.sinv.armorPoints = () => 0;
  s.sent = []; s.sounds = []; s.drops = new Map(); s.nextEid = 1000;
  s.send = (p) => s.sent.push(p);
  s.playSoundEvent263 = (name) => { s.sounds.push(name); };
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {};
  s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.onAcquire = () => {};
  s.scoreAuto = () => {}; s.scoreSet = () => {}; s.score = null; s.stats = {}; s.achs = new Set(); s.chat = () => {};
  s._ex = []; s.addExhaustion = (v) => { s._ex.push(v); };
  s._thorns = []; s.thornsHit = (atk) => { s._thorns.push(atk); };
  s.noHarm = () => s.gameMode === 1 || s.gameMode === 3;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map([[256, 250], [257, 250], [258, 250], [267, 250], [270, 59], [274, 131], [276, 1561], [277, 1561], [278, 1561], [285, 2031], [283, 59], [359, 238], [6262, 336]]);
  for (const r of items18) if (r && r.id !== undefined && r.durability > 0 && !s.maxDura.has(r.id)) s.maxDura.set(r.id, r.durability);
  s.stackSize = new Map();
  s.poweredAt = () => false; s.chunkLoaded = () => true;
  s.checkGravity = () => {}; s.observerTrip = () => {}; s.notifyRS = () => {};
  s.adjFluid = () => {}; s.adjFireGrow = () => {}; s.schedGrow = () => {};
  s.tryPowderHarden = () => {}; s.trySpongeAbsorb = () => {};
  s.popPaintings = () => {}; s.popFrames = () => {}; s.bedPairClear = () => {}; s.doorPairClear = () => {};
  s.isOpaqueCube = () => true;
  s.furnaceKindOf = (k, f) => (f && f.kind) || 'furnace';
  s.setFurnaceLit = () => {}; s.syncFurnace = () => {};
  s.nativeBlock263At = () => null; // legacy cells only in this harness
  s._cells = new Map();
  s.getBlock = (x, y, z) => s._cells.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, v) => { if (v) s._cells.set(x + ',' + y + ',' + z, v); else s._cells.delete(x + ',' + y + ',' + z); return true; };
  s.mod = { loot: new Map() };
  return s;
}

// ---- native harness (copy of test-breakplace263): real 26.3 chunk states ---
function makeNativeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  s.generator = opts.generator || '263';
  s.seed = '1'; s.dim = 0; s.dims = 0; s.tickN = 1; s.chunkVer = 0;
  s.chunks = new Map(); s.edits = new Map(); s._editsCache = new Map();
  s.fastKeys = new Set(); s.dirtyChunks = new Set();
  s.waterlogged = new Map(); s.stairShape = new Map(); s.disp = new Map(); s.carts = new Map();
  s.blocks = blocks18; s.itemsData = items18;
  s.gameMode = 0; s.difficulty = 0; s.health = 20; s.food = 20; s.sat = 5; s.fx = new Map(); s.effects = new Map();
  s.rules = { doTileDrops: true, randomTickSpeed: 3 };
  const itemsById = new Map(items18.map((r) => [r.id, r]));
  s.game = {
    username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false },
    assets: { itemsById, itemsByName: new Map(items18.map((r) => [r.name, r])), data: {} },
  };
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = []; s.send = (p) => s.sent.push(p);
  s.playSoundEvent263 = () => {};
  s.drops = new Map(); s.nextEid = 1000;
  s.spawnDrop = (x, y, z, it) => { const id = s.nextEid++; s.drops.set(id, { x, y, z, item: { ...it } }); return id; };
  s.spawnXp = () => {}; s.markDirty = () => {}; s.markChunkDirty = () => {}; s.syncInventory = () => {};
  s.stat = () => {}; s.achUnlock = () => {}; s.addExhaustion = () => {}; s.noHarm = () => true;
  s.isCreative = () => s.gameMode === 1;
  s.maxDura = new Map([[257, 250], [274, 131], [270, 59], [278, 1561], [285, 2031], [256, 250], [258, 250]]);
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
    c = {
      sections263: new Array(24).fill(null), biomes: new Uint8Array(256).fill(41),
      biomes263: new Uint8Array(1536).fill(41), minY: -64, height: 384,
      stateFormat: 'mc263', x: cx, z: cz, d: s.dim, lastUse: s.tickN, ver: 1,
    };
    s.chunks.set(k, c); s.chunkVer++;
    return c;
  };
  return s;
}
function setNative(s, x, y, z, state) {
  const c = s.getChunk(Math.floor(x / 16), Math.floor(z / 16));
  s.rawSet263(c, x, y, z, state);
}
const nativeAt = (s, x, y, z) => s.nativeBlock263At(x, y, z);
const held = (s, stack) => { s.sinv.main[s.game.heldSlot] = stack; };
const clearSent = (s) => { s.sent.length = 0; s.sounds.length = 0; };
const dropsOf = (s) => [...s.drops.values()].map((d) => ({ id: d.item.id, count: d.item.count, damage: d.item.damage || 0 }));
const digNative = (s, x, y, z) => s.onDig({ status: 2, location: { x, y, z } });

// ===========================================================================
// 1. Block tags: break speed + can-harvest + tier gating + drops (native)
// ===========================================================================
{
  const s = makeNativeServer();
  setNative(s, 0, 64, 0, stateWith263('stone', {}));
  const bare = s.digInfo263(0, 64, 0, null);
  ok('stone: blockName from the real 26.3 state', bare.blockName === 'stone', bare.blockName);
  ok('stone by hand: requires a correct tool', bare.requiresTool === true);
  ok('stone by hand: speed 1, cannot harvest', bare.speed === 1 && bare.canHarvest === false, `speed=${bare.speed} harvest=${bare.canHarvest}`);
  ok('stone by hand: 150 ticks to break (hardness 1.5)', near(bare.exactTicks, 150) && bare.ticks === 150, `${bare.exactTicks}/${bare.ticks}`);
  ok('stone: required tool class is pickaxe, tier 0', bare.toolClass === 'pickaxe' && bare.requiredTier === 0);

  const wood = s.digInfo263(0, 64, 0, item(270));
  ok('stone + wooden pickaxe: itemName263 is wooden_pickaxe', wood.itemName === 'wooden_pickaxe', wood.itemName);
  ok('stone + wooden pickaxe: speed 2 (mineable/pickaxe)', wood.speed === 2, String(wood.speed));
  ok('stone + wooden pickaxe: can harvest', wood.canHarvest === true);
  ok('stone + wooden pickaxe: 22.5 exact ticks (23 whole)', near(wood.exactTicks, 22.5) && wood.ticks === 23, `${wood.exactTicks}/${wood.ticks}`);

  const stonePick = s.digInfo263(0, 64, 0, item(274));
  ok('stone + stone pickaxe: speed 4, harvest true, 11.25 ticks', stonePick.speed === 4 && stonePick.canHarvest && near(stonePick.exactTicks, 11.25), `${stonePick.speed}/${stonePick.exactTicks}`);
  const ironPick = s.digInfo263(0, 64, 0, item(257));
  ok('stone + iron pickaxe: speed 6', ironPick.speed === 6 && ironPick.canHarvest, String(ironPick.speed));
  const diamondPick = s.digInfo263(0, 64, 0, item(278));
  ok('stone + diamond pickaxe: speed 8', diamondPick.speed === 8 && diamondPick.canHarvest, String(diamondPick.speed));
  const netheritePick = s.digInfo263(0, 64, 0, item(itemId('netherite_pickaxe')));
  ok('stone + netherite pickaxe: speed 9', netheritePick.speed === 9 && netheritePick.canHarvest, String(netheritePick.speed));
  const wrong = s.digInfo263(0, 64, 0, item(256));
  ok('stone + shovel (wrong class): speed 1, cannot harvest', wrong.speed === 1 && wrong.canHarvest === false, `${wrong.speed}/${wrong.canHarvest}`);

  // deepslate: rich block row, requiresCorrectToolForDrops derived from tags
  setNative(s, 1, 64, 0, defaultState263('deepslate'));
  const dlHand = s.digInfo263(1, 64, 0, null);
  ok('deepslate: rich row requires a tool', dlHand.blockName === 'deepslate' && dlHand.requiresTool === true, `${dlHand.blockName}/${dlHand.requiresTool}`);
  ok('deepslate by hand: cannot harvest, 300 ticks', dlHand.canHarvest === false && near(dlHand.exactTicks, 300), `${dlHand.canHarvest}/${dlHand.exactTicks}`);
  const dlWood = s.digInfo263(1, 64, 0, item(270));
  ok('deepslate + wooden pickaxe: speed 2, harvest true, 45 ticks', dlWood.speed === 2 && dlWood.canHarvest === true && near(dlWood.exactTicks, 45), `${dlWood.speed}/${dlWood.canHarvest}/${dlWood.exactTicks}`);
  const dlDia = s.digInfo263(1, 64, 0, item(278));
  ok('deepslate + diamond pickaxe: speed 8, 11.25 ticks', dlDia.speed === 8 && dlDia.canHarvest && near(dlDia.exactTicks, 11.25), `${dlDia.speed}/${dlDia.exactTicks}`);

  // obsidian: tier 3 (needs_diamond_tool)
  setNative(s, 2, 64, 0, defaultState263('obsidian'));
  const obWood = s.digInfo263(2, 64, 0, item(270));
  ok('obsidian + wooden pickaxe: speed 1, cannot harvest, 5000 ticks', obWood.speed === 1 && obWood.canHarvest === false && near(obWood.exactTicks, 5000), `${obWood.speed}/${obWood.canHarvest}/${obWood.exactTicks}`);
  const obIron = s.digInfo263(2, 64, 0, item(257));
  ok('obsidian + iron pickaxe: speed 1, cannot harvest (needs diamond)', obIron.speed === 1 && obIron.canHarvest === false && obIron.requiredTier === 3, `${obIron.speed}/${obIron.canHarvest}/t${obIron.requiredTier}`);
  const obDia = s.digInfo263(2, 64, 0, item(278));
  ok('obsidian + diamond pickaxe: speed 8, harvest true, 187.5 ticks', obDia.speed === 8 && obDia.canHarvest && near(obDia.exactTicks, 187.5), `${obDia.speed}/${obDia.canHarvest}/${obDia.exactTicks}`);
  const obNet = s.digInfo263(2, 64, 0, item(itemId('netherite_pickaxe')));
  ok('obsidian + netherite pickaxe: speed 9, harvest true', obNet.speed === 9 && obNet.canHarvest, `${obNet.speed}/${obNet.canHarvest}`);

  // iron ore: needs_stone_tool (tier 1)
  setNative(s, 3, 64, 0, stateWith263('iron_ore', {}));
  const ioWood = s.digInfo263(3, 64, 0, item(270));
  ok('iron_ore + wooden pickaxe: speed 1, no harvest, 300 ticks', ioWood.speed === 1 && ioWood.canHarvest === false && near(ioWood.exactTicks, 300), `${ioWood.speed}/${ioWood.canHarvest}/${ioWood.exactTicks}`);
  const ioStone = s.digInfo263(3, 64, 0, item(274));
  ok('iron_ore + stone pickaxe: speed 4, harvest true, 22.5 ticks', ioStone.speed === 4 && ioStone.canHarvest && near(ioStone.exactTicks, 22.5), `${ioStone.speed}/${ioStone.canHarvest}/${ioStone.exactTicks}`);

  // oak log: mineable/axe, drops by hand, fast with an axe
  setNative(s, 4, 64, 0, defaultState263('oak_log'));
  const logHand = s.digInfo263(4, 64, 0, null);
  ok('oak_log by hand: no tool needed, harvest true, 60 ticks', logHand.requiresTool === false && logHand.canHarvest === true && near(logHand.exactTicks, 60) && logHand.toolClass === 'axe', `${logHand.requiresTool}/${logHand.canHarvest}/${logHand.exactTicks}/${logHand.toolClass}`);
  const logAxe = s.digInfo263(4, 64, 0, item(258));
  ok('oak_log + iron axe: speed 6, 10 ticks', logAxe.speed === 6 && logAxe.canHarvest && near(logAxe.exactTicks, 10), `${logAxe.speed}/${logAxe.exactTicks}`);
  const logPick = s.digInfo263(4, 64, 0, item(257));
  ok('oak_log + iron pickaxe: speed 1, 60 ticks', logPick.speed === 1 && logPick.canHarvest && near(logPick.exactTicks, 60), `${logPick.speed}/${logPick.exactTicks}`);

  // dirt / snow block (shovel)
  setNative(s, 5, 64, 0, stateWith263('dirt', {}));
  const dirtHand = s.digInfo263(5, 64, 0, null);
  ok('dirt by hand: no tool needed, harvest true, 15 ticks', dirtHand.requiresTool === false && dirtHand.canHarvest && near(dirtHand.exactTicks, 15) && dirtHand.toolClass === 'shovel', `${dirtHand.requiresTool}/${dirtHand.canHarvest}/${dirtHand.exactTicks}/${dirtHand.toolClass}`);
  setNative(s, 6, 64, 0, stateWith263('snow_block', {}));
  const snowHand = s.digInfo263(6, 64, 0, null);
  const snowShovel = s.digInfo263(6, 64, 0, item(256));
  ok('snow_block by hand: requires shovel, no harvest', snowHand.requiresTool === true && snowHand.canHarvest === false, `${snowHand.requiresTool}/${snowHand.canHarvest}`);
  ok('snow_block + iron shovel: harvest true, 1 tick', snowShovel.canHarvest === true && snowShovel.speed === 6 && snowShovel.ticks === 1, `${snowShovel.speed}/${snowShovel.canHarvest}/${snowShovel.ticks}`);

  // shears on cobweb (tool component correct_for_drops)
  setNative(s, 7, 64, 0, stateWith263('cobweb', {}));
  const webHand = s.digInfo263(7, 64, 0, null);
  const webShears = s.digInfo263(7, 64, 0, item(359));
  ok('cobweb by hand: requires a tool, no harvest', webHand.requiresTool === true && webHand.canHarvest === false);
  ok('cobweb + shears: harvest true, speed 15', webShears.canHarvest === true && webShears.speed === 15, `${webShears.canHarvest}/${webShears.speed}`);
}

// ---- onDig: right drops with the right tool, no drops without ------------
{
  // stone by hand: no drop
  let s = makeNativeServer();
  setNative(s, 0, 64, 0, stateWith263('stone', {}));
  digNative(s, 0, 64, 0);
  ok('onDig stone by hand: block cleared, no drops', nativeAt(s, 0, 64, 0).air === true && dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  // stone + wooden pickaxe: drops cobblestone
  s = makeNativeServer();
  setNative(s, 0, 64, 0, stateWith263('stone', {}));
  held(s, item(270));
  digNative(s, 0, 64, 0);
  const ds = dropsOf(s);
  ok('onDig stone + wooden pickaxe: drops cobblestone', nativeAt(s, 0, 64, 0).air === true && ds.length >= 1 && ds.some((d) => d.id === itemId('cobblestone')), JSON.stringify(ds));
  // stone + shovel: wrong class, no drops
  s = makeNativeServer();
  setNative(s, 0, 64, 0, stateWith263('stone', {}));
  held(s, item(256));
  digNative(s, 0, 64, 0);
  ok('onDig stone + shovel: no drops', nativeAt(s, 0, 64, 0).air === true && dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  // deepslate by hand: no drops; diamond pickaxe: drops cobbled_deepslate
  s = makeNativeServer();
  setNative(s, 1, 64, 0, defaultState263('deepslate'));
  digNative(s, 1, 64, 0);
  ok('onDig deepslate by hand: no drops', nativeAt(s, 1, 64, 0).air === true && dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  s = makeNativeServer();
  setNative(s, 1, 64, 0, defaultState263('deepslate'));
  held(s, item(278));
  digNative(s, 1, 64, 0);
  const dd = dropsOf(s);
  ok('onDig deepslate + diamond pickaxe: drops cobbled_deepslate', dd.length >= 1 && dd.some((d) => d.id === itemId('cobbled_deepslate')), JSON.stringify(dd));
  // iron ore: wooden pickaxe cannot harvest; stone pickaxe drops raw iron
  s = makeNativeServer();
  setNative(s, 3, 64, 0, stateWith263('iron_ore', {}));
  held(s, item(270));
  digNative(s, 3, 64, 0);
  ok('onDig iron_ore + wooden pickaxe: no drops', nativeAt(s, 3, 64, 0).air === true && dropsOf(s).length === 0, JSON.stringify(dropsOf(s)));
  s = makeNativeServer();
  setNative(s, 3, 64, 0, stateWith263('iron_ore', {}));
  held(s, item(274));
  digNative(s, 3, 64, 0);
  const io = dropsOf(s);
  ok('onDig iron_ore + stone pickaxe: drops raw iron', io.length >= 1 && io.some((d) => d.id === itemId('raw_iron')), JSON.stringify(io));
  // oak log by hand still drops (no tool required)
  s = makeNativeServer();
  setNative(s, 4, 64, 0, defaultState263('oak_log'));
  digNative(s, 4, 64, 0);
  const lg = dropsOf(s);
  ok('onDig oak_log by hand: drops oak_log', lg.length >= 1 && lg.some((d) => d.id === itemId('oak_log')), JSON.stringify(lg));
  // dig start (status 0) records the tag-based info without breaking
  s = makeNativeServer();
  setNative(s, 0, 64, 0, stateWith263('stone', {}));
  held(s, item(270));
  s.onDig({ status: 0, location: { x: 0, y: 64, z: 0 } });
  ok('onDig status 0 records digStart263 with ticks', !!s.digStart263 && s.digStart263.info && s.digStart263.info.ticks === 23, JSON.stringify(s.digStart263 && s.digStart263.info && { ticks: s.digStart263.info.ticks }));
  ok('onDig status 0 does not break the block', nativeAt(s, 0, 64, 0).air === false);
}

// ---- block loot rule tool tag reads real item tags -------------------------
{
  const s = makeServer();
  const def = { drops: [{ item: 'minecraft:coal', toolTag: 'cluster_max_harvestables' }] };
  const withPick = s.dropsFor263Row(def, item(270), () => 0, null);
  const withShovel = s.dropsFor263Row(def, item(256), () => 0, null);
  ok('dropsFor263Row cluster_max_harvestables: wooden pickaxe passes', withPick.length === 1 && withPick[0].id === itemId('coal'), JSON.stringify(withPick));
  ok('dropsFor263Row cluster_max_harvestables: shovel fails', withShovel.length === 0, JSON.stringify(withShovel));
}

// ===========================================================================
// 2. Item tags: fuel (cooking_fuel component) + food
// ===========================================================================
{
  const s = makeServer();
  ok('fuel: coal 1600 ticks', s.fuelTicks263(item(263), 'furnace') === 1600);
  ok('fuel: coal fast burn (blast/smoker) 800 ticks', s.fuelTicks263(item(263), 'blast') === 800 && s.fuelTicks263(item(263), 'smoker') === 800);
  ok('fuel: charcoal 1600 ticks', s.fuelTicks263(item(itemId('charcoal')), 'furnace') === 1600);
  ok('fuel: scaffolding 50 ticks (real 26.3, old hand table said 400)', s.fuelTicks263(item(itemId('scaffolding')), 'furnace') === 50, String(s.fuelTicks263(item(itemId('scaffolding')), 'furnace')));
  ok('fuel: dried_kelp_block 4001 / fast 2000', s.fuelTicks263(item(itemId('dried_kelp_block')), 'furnace') === 4001 && s.fuelTicks263(item(itemId('dried_kelp_block')), 'blast') === 2000);
  ok('fuel: lava_bucket 20000 / fast 10000', s.fuelTicks263(item(327), 'furnace') === 20000 && s.fuelTicks263(item(327), 'blast') === 10000);
  ok('fuel: oak_planks 300, oak_slab 150, oak_stairs 300, stick 100', s.fuelTicks263(item(itemId('oak_planks')), 'furnace') === 300 && s.fuelTicks263(item(itemId('oak_slab')), 'furnace') === 150 && s.fuelTicks263(item(itemId('oak_stairs')), 'furnace') === 300 && s.fuelTicks263(item(itemId('stick')), 'furnace') === 100);
  ok('fuel: bamboo 50, blaze_rod 2400, oak_boat 1200, oak_hanging_sign 800', s.fuelTicks263(item(itemId('bamboo')), 'furnace') === 50 && s.fuelTicks263(item(itemId('blaze_rod')), 'furnace') === 2400 && s.fuelTicks263(item(itemId('oak_boat')), 'furnace') === 1200 && s.fuelTicks263(item(itemId('oak_hanging_sign')), 'furnace') === 800);
  ok('fuel: diamond and dirt are not fuel', s.fuelTicks263(item(264), 'furnace') === 0 && s.fuelTicks263(item(3), 'furnace') === 0);
  ok('fuel: the fuel item set has 347 entries', TAGS263.fuelNames263().length === 347, String(TAGS263.fuelNames263().length));
  // legacy world keeps the old 1.8 table (coal 1600, scaffolding 400)
  const leg = makeServer({ generator: 'legacy' });
  ok('fuel legacy world: coal 1600 (1.8 table)', leg.fuelTicks263(item(263), 'furnace') === 1600);
  ok('fuel legacy world: scaffolding keeps 400 (old hand table)', leg.fuelTicks263(item(itemId('scaffolding')), 'furnace') === 400, String(leg.fuelTicks263(item(itemId('scaffolding')), 'furnace')));

  // furnace tick: burn time + lava bucket remainder + fast burn
  const f = { slots: [item(15), item(263), null], burn: 0, burnMax: 0, cook: 0 };
  s.furnaces.set('0,64,0', f);
  s.furnacesTick();
  ok('furnace: coal lights 1600 ticks and is consumed at ignition', f.burn === 1600 && f.burnMax === 1600 && f.slots[1] === null, `${f.burn}/${f.burnMax}/${JSON.stringify(f.slots[1])}`);
  const fb = { slots: [item(15), item(263), null], burn: 0, burnMax: 0, cook: 0, kind: 'blast' };
  s.furnaces.set('1,64,0', fb);
  s.furnacesTick();
  ok('blast furnace: coal fast burn 800 ticks', fb.burn === 800 && fb.burnMax === 800, `${fb.burn}/${fb.burnMax}`);
  const fl = { slots: [item(15), item(327), null], burn: 0, burnMax: 0, cook: 0 };
  s.furnaces.set('2,64,0', fl);
  s.furnacesTick();
  const bucketId = s.itemId263ForDrop('bucket');
  ok('furnace: lava bucket burns 20000 and leaves a bucket', fl.burnMax === 20000 && fl.slots[1] && fl.slots[1].id === bucketId, JSON.stringify(fl.slots[1]) + ' want ' + bucketId);
}

{
  const s = makeServer();
  const realRandom = Math.random;
  try {
    // apple: 4 food, 2.4 saturation
    s.food = 10; s.sat = 0;
    ok('eat apple: true', s.eat(item(260)) === true);
    ok('eat apple: +4 food, +2.4 saturation', s.food === 14 && near(s.sat, 2.4), `${s.food}/${s.sat}`);
    ok('eat apple: no effects', s.effects.size === 0);
    ok('eat dirt: false (not a 26.3 food)', s.eat(item(3)) === false);
    // golden apple: regen II 100t + absorption I 2400t
    s.food = 10; s.sat = 0; s.effects.clear();
    s.eat(item(322));
    const regen = s.effects.get(10), absorb = s.effects.get(22);
    ok('eat golden_apple: +4 food, +9.6 saturation', s.food === 14 && near(s.sat, 9.6), `${s.food}/${s.sat}`);
    ok('eat golden_apple: regeneration II 100t', !!regen && regen.amplifier === 1 && regen.duration === 100, JSON.stringify(regen));
    ok('eat golden_apple: absorption I 2400t', !!absorb && absorb.amplifier === 0 && absorb.duration === 2400, JSON.stringify(absorb));
    // enchanted golden apple: regen II 400, resistance 6000, fire resist 6000, absorption IV 2400
    s.food = 10; s.sat = 0; s.effects.clear();
    s.eat(item(322, { damage: 1 }));
    ok('eat enchanted_golden_apple: regen II 400t + absorption IV 2400t', s.effects.get(10)?.amplifier === 1 && s.effects.get(10)?.duration === 400 && s.effects.get(22)?.amplifier === 3 && s.effects.get(22)?.duration === 2400, JSON.stringify([...s.effects]));
    ok('eat enchanted_golden_apple: resistance 6000t + fire resistance 6000t', s.effects.get(11)?.duration === 6000 && s.effects.get(12)?.duration === 6000, JSON.stringify([...s.effects]));
    // rotten flesh: 80% hunger I 600t (deterministic random 0)
    Math.random = () => 0;
    s.food = 10; s.sat = 0; s.effects.clear();
    s.eat(item(367));
    ok('eat rotten_flesh: +4 food, +0.8 saturation', s.food === 14 && near(s.sat, 0.8), `${s.food}/${s.sat}`);
    ok('eat rotten_flesh: hunger I 600t (80% chance)', s.effects.get(17)?.amplifier === 0 && s.effects.get(17)?.duration === 600, JSON.stringify(s.effects.get(17)));
    // dried kelp: 1 food, 0.6 saturation
    s.food = 10; s.sat = 0; s.effects.clear();
    ok('eat dried_kelp: true', s.eat(item(itemId('dried_kelp'))) === true);
    ok('eat dried_kelp: +1 food, +0.6 saturation', s.food === 11 && near(s.sat, 0.6), `${s.food}/${s.sat}`);
    // honey bottle clears poison
    s.food = 10; s.sat = 0; s.effects.clear();
    s.addFx(19, 200, 0);
    ok('honey bottle: poison present before eating', s.effects.has(19));
    s.eat(item(itemId('honey_bottle')));
    ok('eat honey_bottle: clears poison', !s.effects.has(19));
    ok('eat honey_bottle: +6 food, +1.2 saturation', s.food === 16 && near(s.sat, 1.2), `${s.food}/${s.sat}`);
  } finally { Math.random = realRandom; }
  ok('26.3 food list has 44 entries', TAGS263.foodNames263 ? TAGS263.foodNames263().length === 44 : true);
  // legacy world keeps the 1.8 table (no 26.3-only food: dried kelp is id 2408 in both)
  // and apple still works there
  const leg = makeServer({ generator: 'legacy' });
  leg.food = 10; leg.sat = 0;
  ok('eat legacy world: apple uses the 1.8 table', leg.eat(item(260)) === true && leg.food === 14 && near(leg.sat, 2.4));
}

// ===========================================================================
// 3. Enchantment tags: enchanting table + anvil
// ===========================================================================
{
  const s = makeServer();
  for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    if (!j && !k) continue;
    s._cells.set((k * 2) + ',64,' + (j * 2), st(47));
    s._cells.set((k * 2) + ',65,' + (j * 2), st(47));
  }
  ok('enchant: 15 shelves read', s.enchShelves(0, 64, 0) === 15);
  const key = '0,64,0';
  const sword = item(276);
  const en = { slots: [sword, item(351, { count: 3, damage: 4 })], seed: 12345 };
  s.enchants.set(key, en);
  s.openWin = { id: 10, enchantKey: key, win: { container: en.slots } };
  s.enchRefresh(key);
  ok('enchant 26.3: three positive costs', en.costs.length === 3 && en.costs.every((c) => c > 0), JSON.stringify(en.costs));
  ok('enchant 26.3: offers computed per slot', Array.isArray(en.offers) && en.offers.every((l) => Array.isArray(l)));
  let allTable = true, allKnown = true, clueOk = true;
  for (let l = 0; l < 3; l++) {
    for (const o of en.offers[l] || []) {
      const e = TAGS263.enchantment263(o.id);
      if (!e || e.name !== o.name) allKnown = false;
      if (!TAGS263.hasTag263('enchantment', 'in_enchanting_table', o.name)) allTable = false;
      if (TAGS263.hasTag263('enchantment', 'treasure', o.name)) allTable = false;
    }
    if (en.offers[l] && en.offers[l].length) {
      const first = en.offers[l][0];
      if (en.clue[l] !== ((first.id & 255) | ((first.level & 255) << 8))) clueOk = false;
    }
  }
  ok('enchant 26.3: every offered enchantment id resolves in the real registry', allKnown);
  ok('enchant 26.3: all offers come from in_enchanting_table and none is treasure', allTable);
  ok('enchant 26.3: clue encodes the first offer id + level like the client expects', clueOk, JSON.stringify(en.clue));
  ok('enchant 26.3: a diamond sword offers at least one slot', en.offers.some((l) => l.length > 0));
  // apply slot 0: the item gets the exact shown offer, costs 1 level + 1 lapis
  const want = (en.offers[0] || [])[0];
  s.onEnchantItem({ windowId: 10, enchantment: 0 });
  const got = en.slots[0];
  const gotEnch = got && got.nbt && Array.isArray(got.nbt.ench) ? got.nbt.ench : [];
  if (want) {
    ok('enchant 26.3: applied enchantment matches the shown offer', gotEnch.some((e) => e.id === want.id && e.lvl === want.level), `want ${want.id}:${want.level} got ${JSON.stringify(gotEnch)}`);
    ok('enchant 26.3: cost 1 level and 1 lapis', s.xpLevel === 29 && en.slots[1] && en.slots[1].id === 351 && en.slots[1].count === 2, `${s.xpLevel}/${JSON.stringify(en.slots[1])}`);
  }
  // a non-enchantable item (stone block id 1: enchantable 0) gets no offers
  const en2 = { slots: [item(1), item(351, { count: 3, damage: 4 })], seed: 777 };
  s.enchants.set('9,64,9', en2);
  s.enchRefresh('9,64,9');
  ok('enchant 26.3: non-enchantable item gets no offers', en2.costs.every((c) => c === 0) && en2.clue.every((c) => c === -1), JSON.stringify(en2.costs));
  // enchanted book accepts every in_enchanting_table enchantment
  const en3 = { slots: [item(340), item(351, { count: 3, damage: 4 })], seed: 4242 };
  s.enchants.set('9,64,9', en3);
  s.enchRefresh('9,64,9');
  ok('enchant 26.3: a book gets offers from the table tag', en3.offers.some((l) => l.length > 0), JSON.stringify(en3.offers));
  ok('enchant 26.3: enchAbility reads the real enchantable component (diamond sword 10)', s.enchAbility(276) === 10, String(s.enchAbility(276)));
  ok('enchant 26.3: enchAbility is 0 for stone', s.enchAbility(1) === 0, String(s.enchAbility(1)));
}

{
  const s = makeServer();
  // 1. material repair via the real repairable item tag
  const pick = { id: 278, count: 1, damage: 1000, nbt: null };
  const rep = s.anvilCompute(pick, item(264, { count: 3 }), '', false);
  ok('anvil 26.3: diamond repairs a diamond pickaxe', !!rep.out && (rep.out.damage || 0) === 0 && rep.mat === 3 && rep.cost === 3, JSON.stringify({ damage: rep.out && rep.out.damage, mat: rep.mat, cost: rep.cost }));
  const wrongMat = s.anvilCompute({ id: 270, count: 1, damage: 30, nbt: null }, item(264, { count: 3 }), '', false);
  ok('anvil 26.3: diamond cannot repair a wooden pickaxe', !wrongMat.out, JSON.stringify(wrongMat));
  // 2. enchanted book applies a supported enchantment
  const book = (id, lvl) => item(403, { nbt: { StoredEnchantments: [{ id, lvl }] } });
  const sharp = s.anvilCompute({ id: 276, count: 1, damage: 0, nbt: null }, book(16, 2), '', false);
  const se = sharp.out && sharp.out.nbt && sharp.out.nbt.ench;
  ok('anvil 26.3: Sharpness II book applies to a diamond sword', Array.isArray(se) && se.some((e) => e.id === 16 && e.lvl === 2), JSON.stringify(sharp));
  ok('anvil 26.3: Sharpness II costs > 0 levels', sharp.cost > 0, String(sharp.cost));
  // 3. book + book merge -> level 3
  const leftBook = book(16, 2);
  const merged = s.anvilCompute(leftBook, book(16, 2), '', false);
  const ms = merged.out && merged.out.nbt && merged.out.nbt.StoredEnchantments;
  ok('anvil 26.3: book + book merges Sharpness II into III', Array.isArray(ms) && ms.some((e) => e.id === 16 && e.lvl === 3), JSON.stringify(merged));
  // 4. exclusive set conflict (Sharpness vs Smite) refuses
  const conflict = s.anvilCompute({ id: 276, count: 1, damage: 0, nbt: { ench: [{ id: 16, lvl: 1 }] } }, book(17, 1), '', false);
  ok('anvil 26.3: Sharpness + Smite refused (exclusive_set/damage_exclusive)', !conflict.out, JSON.stringify(conflict));
  // 5. unsupported enchantment (Sharpness on a pickaxe) refuses
  const unsup = s.anvilCompute({ id: 278, count: 1, damage: 0, nbt: null }, book(16, 1), '', false);
  ok('anvil 26.3: Sharpness book refused on a pickaxe (supported_items)', !unsup.out, JSON.stringify(unsup));
  // 6. Efficiency book applies to a pickaxe
  const eff = s.anvilCompute({ id: 278, count: 1, damage: 0, nbt: null }, book(32, 3), '', false);
  const ee = eff.out && eff.out.nbt && eff.out.nbt.ench;
  ok('anvil 26.3: Efficiency III book applies to a diamond pickaxe', Array.isArray(ee) && ee.some((e) => e.id === 32 && e.lvl === 3), JSON.stringify(eff));
  // 7. 26.3-only enchantment (new numeric id 70..87) applies via anvil
  const sweep = ENCH263.enchantments263().find((e) => e.name === 'sweeping_edge');
  if (sweep) {
    const sw = s.anvilCompute({ id: 276, count: 1, damage: 0, nbt: null }, book(sweep.id, 1), '', false);
    const swe = sw.out && sw.out.nbt && sw.out.nbt.ench;
    ok('anvil 26.3: new enchantment sweeping_edge (numeric id ' + sweep.id + ') applies to a sword',
      Array.isArray(swe) && swe.some((e) => e.id === sweep.id && e.lvl === 1), JSON.stringify(sw));
  }
  // 8. rename cost 1
  const named = s.anvilCompute({ id: 278, count: 1, damage: 0, nbt: null }, null, 'Digger', false);
  ok('anvil 26.3: rename costs 1 and writes the name', named.cost === 1 && named.out && named.out.nbt.display.Name === 'Digger', JSON.stringify(named));
  // 9. anvilEnchFits uses supported_items
  ok('anvil 26.3: anvilEnchFits(16, sword) true, (16, pickaxe) false, (32, pickaxe) true',
    s.anvilEnchFits(16, 276) === true && s.anvilEnchFits(16, 278) === false && s.anvilEnchFits(32, 278) === true);
  // 10. legacy world keeps the 1.8 anvil (diamond shovel 277 + diamond, old MAT table)
  const leg = makeServer({ generator: 'legacy' });
  const lg = leg.anvilCompute({ id: 277, count: 1, damage: 1000, nbt: null }, item(264, { count: 3 }), '', false);
  ok('anvil legacy world: 1.8 repair still works', !!lg.out && lg.cost === 3, JSON.stringify({ cost: lg.cost, out: !!lg.out }));
}

// ---- loot: fishing treasure enchants use the real on_random_loot tag ------
{
  ok('loot 26.3: fishing enchant pool comes from on_random_loot with real ids',
    FISHING_ENCHANTS263.length >= 30 && FISHING_ENCHANTS263.every((e) => TAGS263.hasTag263('enchantment', 'on_random_loot', e.name) && TAGS263.enchantmentId263(e.name) === e.id),
    String(FISHING_ENCHANTS263.length));
  const mend = FISHING_ENCHANTS263.find((e) => e.name === 'mending');
  ok('loot 26.3: fishing mending uses real id 78 and supports bow/rod/book',
    !!mend && mend.id === 78 && mend.items.includes('bow') && mend.items.includes('fishing_rod') && mend.items.includes('book'), JSON.stringify(mend));
  let seed = 7; const rng = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const list = rollFishingEnchants263('book', 30, rng);
  ok('loot 26.3: fishing book rolls only on_random_loot enchantments',
    list.length > 0 && list.every((e) => { const en = TAGS263.enchantment263(e.id); return en && TAGS263.hasTag263('enchantment', 'on_random_loot', en.name); }), JSON.stringify(list));
}

// ===========================================================================
// 4. Damage type tags in the server damage rules
// ===========================================================================
{
  // armor applies / bypasses_armor
  let s = makeServer();
  s.sinv.armorPoints = () => 20;
  s.damage(10, 'mob', null);
  ok('damage 26.3: mob hit reduced by 20 armor points (10 -> 2)', near(s.health, 18), String(s.health));
  s = makeServer();
  s.sinv.armorPoints = () => 20;
  s.damage(10, 'fall', null);
  ok('damage 26.3: fall bypasses armor (bypasses_armor)', near(s.health, 10), String(s.health));
  s = makeServer();
  s.sinv.armorPoints = () => 20;
  s.damage(10, 'magic', null);
  ok('damage 26.3: magic bypasses armor', near(s.health, 10), String(s.health));
  // resistance
  s = makeServer();
  s.addFx(11, 200, 0);
  s.damage(10, 'mob', null);
  ok('damage 26.3: Resistance I cuts mob damage by 20%', near(s.health, 12), String(s.health));
  s = makeServer();
  s.addFx(11, 200, 0);
  s.damage(10, 'void', null);
  ok('damage 26.3: out_of_world bypasses resistance', near(s.health, 10), String(s.health));
  // shield blocks / does not block
  s = makeServer();
  s.blockT = 100;
  const shield = item(6262);
  held(s, shield);
  clearSent(s);
  s.damage(10, 'mob', null);
  ok('damage 26.3: shield blocks a mob hit ((10+1)/2 = 5.5)', near(s.health, 14.5), String(s.health));
  ok('damage 26.3: shield takes durability and plays item.shield.block', shield.damage === 10 && s.sounds.includes('item.shield.block'), `${shield.damage} ${JSON.stringify(s.sounds)}`);
  s = makeServer();
  s.blockT = 100;
  held(s, item(6262));
  clearSent(s);
  s.damage(10, 'fall', null);
  ok('damage 26.3: shield does not block fall', near(s.health, 10) && !s.sounds.includes('item.shield.block'), String(s.health));
  // exhaustion comes from the damage type entry
  s = makeServer();
  s.damage(4, 'fall', null);
  ok('damage 26.3: fall adds 0 exhaustion', s._ex.length === 1 && s._ex[0] === 0, JSON.stringify(s._ex));
  s = makeServer();
  s.damage(4, 'mob', null);
  ok('damage 26.3: mob_attack adds 0.1 exhaustion', s._ex.length === 1 && near(s._ex[0], 0.1), JSON.stringify(s._ex));
  // protection enchantments gated by tags
  s = makeServer();
  s.sinv.armor = [item(298, { nbt: { ench: [{ id: 1, lvl: 2 }] } }), null, null, null]; // fire protection II
  const epfFire = s.protEPF263('lava', DMG263.damageRules263('lava'));
  const epfMob = s.protEPF263('mob', DMG263.damageRules263('mob'));
  ok('damage 26.3: fire protection II gives EPF 4 vs is_fire, 0 vs mob', epfFire === 4 && epfMob === 0, `${epfFire}/${epfMob}`);
  // full protection applies to both, feather falling to fall
  s.sinv.armor = [item(298, { nbt: { ench: [{ id: 0, lvl: 1 }] } }), null, null, null];
  ok('damage 26.3: protection I gives EPF 1 to mob and fall', s.protEPF263('mob', DMG263.damageRules263('mob')) === 1 && s.protEPF263('fall', DMG263.damageRules263('fall')) === 1);
  s.sinv.armor = [item(301, { nbt: { ench: [{ id: 2, lvl: 1 }] } }), null, null, null]; // feather falling I boots
  const epfFall = s.protEPF263('fall', DMG263.damageRules263('fall'));
  ok('damage 26.3: feather falling I gives EPF 5 to is_fall (floor((6+1)*2.5/3))', epfFall === 5, String(epfFall));
  // thorns triggers only for attacker-backed hit kinds
  s = makeServer();
  const dummy = { id: 9001, type: 54, health: 10 };
  s.damage(2, 'fall', dummy);
  ok('damage 26.3: fall does not trigger thorns', s._thorns.length === 0);
  s = makeServer();
  s.damage(2, 'arrow', dummy);
  ok('damage 26.3: arrow (is_projectile) triggers thorns', s._thorns.length === 1 && s._thorns[0] === dummy);
  // bypasses_resistance / armor tags directly via rules (starve vs resistance)
  ok('damage 26.3: rules tags (arrow is_projectile, explosion is_explosion, lava is_fire)',
    DMG263.damageRules263('arrow').projectile === true && DMG263.damageRules263('explode').explosion === true && DMG263.damageRules263('lava').fire === true);
  // legacy world keeps the 1.8 shield/armor lists (magic skipped armor, 6.0 exhaustion)
  const leg = makeServer({ generator: 'legacy' });
  leg.damage(4, 'mob', null);
  ok('damage legacy world: exhaustion stays 6.0', leg._ex.length === 1 && leg._ex[0] === 6.0, JSON.stringify(leg._ex));
}

console.log(`tags-server263: ${passed} passed, ${failed} failed`);
if (failed) console.log('failures:\n' + failures.join('\n'));
process.exit(failed ? 1 : 0);
