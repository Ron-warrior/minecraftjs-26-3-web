// 26.3 decorated pot: pottery sherd items, four pot faces, 3x3 cross recipe,
// placement / block entity sync / drop / persistence and the client renderer.
// Run: node tests/test-decorated-pot263.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initBlocks263, stateWith263, blockForState, describeState263 } from '../app/js/world/blocks263.js';
import { legacyCellFromState263 } from '../app/js/world/chunk.js';
import { initRecipes, initRecipes263, craftResult } from '../app/js/game/crafting.js';
import { buildRecipeBook, getEntryGrid } from '../app/js/game/recipe-book.js';
import { canApplyRecipe } from '../app/js/game/recipe-book-actions.js';
import * as POT from '../app/js/lib/potDecorations263.js';
import {
  POT_MODEL_263, potModelQuads263, potInstanceGeometry263, decoratedPotNode263,
  decoratedPotItemNode263, potTileKey263, potTileDecorations263,
} from '../app/js/render/decorated-pot263.js';
import { setModelDevice } from '../app/js/render/boxmodel.js';
import { TileEntityRenderer } from '../app/js/render/tile-renderer.js';
import { ItemRenderer } from '../app/js/render/item-renderer.js';
import { Node } from '../app/js/gfx/scene.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const states263 = load('app/data/mc263-states.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const recipes263 = load('app/data/recipes263.json');
const cooking263 = load('app/data/cooking263.json');
const stonecutting263 = load('app/data/stonecutting263.json');
const smithing263 = load('app/data/smithing263.json');
const brewing263 = load('app/data/brewing263.json');
const loot263 = load('app/data/loot263.json');
const creative = load('app/data/creative.json');
const lang = JSON.parse(zlib.gunzipSync(fs.readFileSync(root + 'app/assets/minecraft/lang/en_us.json.gz')).toString('utf8'));
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks263(blocks263);
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));
initRecipes(load('app/data/recipes.json'));
initRecipes263(recipes263);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });
const itemsStub = { maxDurability: () => 0 };
const gridOf = (cells) => {
  const g = new Array(9).fill(null);
  for (const [i, it] of Object.entries(cells)) g[Number(i)] = { ...it, count: it.count || 1, damage: it.damage || 0 };
  return g;
};

// ---------------------------------------------------------------------------
// 1. Real 26.3 data: 23 sherd items, patterns, pot defaults, recipe, loot
// ---------------------------------------------------------------------------
const SHERD_NAMES = Object.keys(POT.POTTERY_PATTERNS);
ok('26.3 registry has 23 pottery sherd items', SHERD_NAMES.length === 23 && items263.items.filter((r) => /_pottery_sherd$/.test(r.name)).length === 23,
  String(items263.items.filter((r) => /_pottery_sherd$/.test(r.name)).length));
ok('no wayfinder_pottery_sherd in 26.3 (jar registry, lang and assets agree)',
  !items263.items.some((r) => r.name === 'wayfinder_pottery_sherd') && !Object.keys(lang).some((k) => /wayfinder_pottery_sherd/.test(k)) &&
  !fs.existsSync(root + 'app/assets/minecraft/textures/item/wayfinder_pottery_sherd.png'));
{
  const liveById = new Map(items18.map((r) => [r.id, r]));
  const liveByName = new Map(items18.map((r) => [r.name, r]));
  const regByName = new Map(items263.items.map((r) => [r.name, r]));
  const defsByName = new Map(defaults263.items.map((r) => [r.name, r]));
  const creativeIds = new Set();
  for (const tab of creative.tabs || []) for (const e of tab.items || []) creativeIds.add(Array.isArray(e) ? e[0] : (e && e.id));
  let missingRow = 0, missingCreative = 0, badId = 0, badDefaults = 0, missingAssets = 0, badLang = 0, badPattern = 0;
  for (const bare of SHERD_NAMES) {
    const reg = regByName.get(bare);
    const row = liveByName.get(bare);
    if (!reg || !row) { missingRow++; continue; }
    if (row.itemId263 !== reg.id) badId++;
    if (!creativeIds.has(row.id)) missingCreative++;
    const d = defsByName.get(bare);
    if (!d || d.defaults.provides_pottery_pattern !== 'minecraft:' + POT.POTTERY_PATTERNS[bare]) badDefaults++;
    else if (POT.potteryPattern263(bare) !== POT.POTTERY_PATTERNS[bare]) badPattern++;
    for (const rel of ['app/assets/minecraft/items/' + bare + '.json', 'app/assets/minecraft/models/item/' + bare + '.json',
      'app/assets/minecraft/textures/item/' + bare + '.png', 'app/assets/minecraft/textures/entity/decorated_pot/' + POT.POTTERY_PATTERNS[bare] + '_pottery_pattern.png']) {
      if (!fs.existsSync(root + rel)) missingAssets++;
    }
    const key = 'item.minecraft.' + bare;
    if (!lang[key] || row.displayName !== lang[key]) badLang++;
  }
  ok('all 23 sherd live rows carry real 26.3 ids/names', missingRow === 0 && badId === 0, `${missingRow}/${badId}`);
  ok('all 23 sherds are in the creative tabs', missingCreative === 0, String(missingCreative));
  ok('all 23 sherds carry the real provides_pottery_pattern component', badDefaults === 0 && badPattern === 0, `${badDefaults}/${badPattern}`);
  ok('all 23 sherd item models, item icons and pattern textures exist', missingAssets === 0, String(missingAssets));
  ok('all 23 sherd display names match the 26.3 lang', badLang === 0, String(badLang));
  let mapBad = 0;
  for (const [id, name] of Object.entries(POT.POT_ITEM_NAMES263_BY_ID)) {
    const row = liveById.get(Number(id));
    if (!row || row.name !== name) mapBad++;
  }
  ok('POT_ITEM_NAMES263_BY_ID matches items.json rows', mapBad === 0 && Object.keys(POT.POT_ITEM_NAMES263_BY_ID).length === 24, String(mapBad));
}
{
  const potDef = defaults263.items.find((r) => r.name === 'decorated_pot');
  const pd = potDef && potDef.defaults.pot_decorations;
  ok('decorated_pot default component is four bricks',
    !!pd && ['back', 'left', 'right', 'front'].every((s) => pd[s] && pd[s].id === 'minecraft:brick'),
    JSON.stringify(pd));
  const rec = recipes263.recipes.find((r) => r.id === 'decorated_pot');
  const brick = items18.find((r) => r.name === 'brick' && r.itemId263 === undefined);
  const wantIds = new Set([brick.id, ...items18.filter((r) => /_pottery_sherd$/.test(r.name)).map((r) => r.id)]);
  ok('decorated_pot recipe is crafting_decorated_pot with brick + 23 sherds on all four sides',
    !!rec && rec.type === 'minecraft:crafting_decorated_pot' &&
    ['back', 'left', 'right', 'front'].every((s) => Array.isArray(rec[s].ids) && rec[s].ids.length === 24 && rec[s].ids.every((id) => wantIds.has(id))),
    rec && JSON.stringify(rec.back && rec.back.ids && rec.back.ids.length));
  ok('decorated_pot_simple is the real 26.3 3x3 brick cross shaped recipe -> decorated_pot',
    recipes263.recipes.some((r) => r.id === 'decorated_pot_simple' && r.type === 'minecraft:crafting_shaped' &&
      JSON.stringify(r.pattern) === JSON.stringify([' # ', '# #', ' # ']) && r.result.id === items18.find((x) => x.name === 'decorated_pot').id));
  ok('the 2x2 brick square recipe still makes the bricks block',
    recipes263.recipes.some((r) => r.id === 'bricks' && Array.isArray(r.pattern) && r.pattern.length === 2 && r.result.id === items18.find((x) => x.name === 'bricks').id));
  ok('real 26.3 DecoratedPotRecipe slots (3x3 cross) match the constants',
    POT.POT_RECIPE_SIZE === 3 && POT.POT_RECIPE_SLOTS.back === 1 && POT.POT_RECIPE_SLOTS.left === 3 &&
    POT.POT_RECIPE_SLOTS.right === 5 && POT.POT_RECIPE_SLOTS.front === 7);
  const table = loot263.tables.decorated_pot;
  ok('loot table drops decorated_pot with copy_components pot_decorations or dynamic sherds when cracked',
    JSON.stringify(table).includes('pot_decorations') && JSON.stringify(table).includes('minecraft:sherds'));
  const potRow = blocks18.find((r) => r.name263 === 'decorated_pot');
  ok('live decorated_pot row drops decorated_pot with pot_decorations copy',
    !!potRow && potRow.drops.some((d) => d.item === 'decorated_pot' && (d.copyComponents || []).includes('pot_decorations')));
}
{
  const names = ['decorated_pot_base.png', 'decorated_pot_side.png'];
  const size = (p) => { const b = fs.readFileSync(root + p); return [b.readUInt32BE(16), b.readUInt32BE(20)].join('x'); };
  ok('pot body textures have the real 26.3 sizes (base 32x32, side 16x16)',
    size('app/assets/minecraft/textures/entity/decorated_pot/' + names[0]) === '32x32' &&
    size('app/assets/minecraft/textures/entity/decorated_pot/' + names[1]) === '16x16');
  const index = JSON.stringify(load('app/assets/bundles/texture-index.json'));
  ok('client texture index has base, blank side and all 23 pattern textures',
    index.includes('entity/decorated_pot/decorated_pot_base.png') && index.includes('entity/decorated_pot/decorated_pot_side.png') &&
    SHERD_NAMES.every((n) => index.includes('entity/decorated_pot/' + POT.POTTERY_PATTERNS[n] + '_pottery_pattern.png')));
}

// ---------------------------------------------------------------------------
// 2. Decoration parsing / encoding helpers
// ---------------------------------------------------------------------------
{
  const mixed = { back: 'minecraft:flow_pottery_sherd', left: 'guster_pottery_sherd', right: 'minecraft:brick', front: 'minecraft:not_an_item' };
  const n = POT.normalizePotDecorations263(mixed);
  ok('normalize: bare names become full names, brick stays brick, unknown falls back to brick',
    n.back === 'minecraft:flow_pottery_sherd' && n.left === 'minecraft:guster_pottery_sherd' &&
    n.right === 'minecraft:brick' && n.front === 'minecraft:brick', JSON.stringify(n));
  ok('default decorations are four bricks', POT.potDecorationsIsBrick263(POT.potDecorationsDefault263()));
  const arr = POT.normalizePotDecorations263(['minecraft:angler_pottery_sherd', 'minecraft:archer_pottery_sherd', 'minecraft:arms_up_pottery_sherd', 'minecraft:blade_pottery_sherd']);
  ok('list form uses PotDecorations order back, left, right, front',
    arr.back === 'minecraft:angler_pottery_sherd' && arr.left === 'minecraft:archer_pottery_sherd' &&
    arr.right === 'minecraft:arms_up_pottery_sherd' && arr.front === 'minecraft:blade_pottery_sherd', JSON.stringify(arr));
  const tmpl = POT.normalizePotDecorations263({ back: { id: 'minecraft:prize_pottery_sherd' }, left: { item: 'minecraft:skull_pottery_sherd' } });
  ok('ItemStackTemplate-style faces ({id}) parse', tmpl.back === 'minecraft:prize_pottery_sherd' && tmpl.left === 'minecraft:skull_pottery_sherd');
  const tree = POT.potDecorationsNbt263(mixed);
  ok('PotDecorations NBT is the real 26.3 shape: back/left/right/front ItemStackTemplate ids',
    tree.t === 10 && tree.v.back.t === 10 && tree.v.back.v.id.t === 8 && tree.v.back.v.id.v === 'minecraft:flow_pottery_sherd' &&
    tree.v.left.v.id.v === 'minecraft:guster_pottery_sherd' && tree.v.right.v.id.v === 'minecraft:brick' && tree.v.front.v.id.v === 'minecraft:brick',
    JSON.stringify(tree).slice(0, 200));
  const itemNbt = POT.potDecoratedItemNbt263(mixed);
  ok('item NBT is BlockEntityTag.PotDecorations', itemNbt.t === 10 && itemNbt.v.BlockEntityTag.t === 10 && itemNbt.v.BlockEntityTag.v.PotDecorations.t === 10);
  ok('potDecorationsFromNbt reads BlockEntityTag.PotDecorations (typed tree)',
    POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(itemNbt), mixed));
  const plain = { BlockEntityTag: { PotDecorations: { back: 'minecraft:flow_pottery_sherd', left: 'minecraft:brick', right: 'minecraft:brick', front: 'minecraft:brick' } } };
  ok('potDecorationsFromNbt reads plain NBT', POT.potDecorationsFromNbt263(plain).back === 'minecraft:flow_pottery_sherd');
  const beNbt = POT.potBlockEntityNbt263(mixed);
  ok('block entity update tag is `sherds` (real 26.3 DecoratedPotBlockEntity tag name)',
    beNbt.t === 10 && !!beNbt.v.sherds && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(beNbt), mixed));
  const fromItem = POT.potDecorationsFromItem263({ id: 3448, count: 1, damage: 0, nbt: itemNbt });
  ok('potDecorationsFromItem reads the crafted item NBT', POT.potDecorationsEqual263(fromItem, mixed));
  const fromComp = POT.potDecorationsFromItem263({ id: 3448, count: 1, damage: 0, components: { 'minecraft:pot_decorations': { back: { id: 'minecraft:flow_pottery_sherd' } } } });
  ok('potDecorationsFromItem reads a 26.3 components map', fromComp.back === 'minecraft:flow_pottery_sherd' && fromComp.left === 'minecraft:brick');
  ok('potDecorationsFromItem defaults to four bricks', POT.potDecorationsIsBrick263(POT.potDecorationsFromItem263({ id: 3448, count: 1, damage: 0, nbt: null })));
  ok('facing rotation matches DecoratedPotRenderer (180 - toYRot): north 0, east -90, south 180, west 90',
    POT.potFacingDegrees263('north') === 0 && POT.potFacingDegrees263('east') === -90 &&
    POT.potFacingDegrees263('south') === 180 && POT.potFacingDegrees263('west') === 90);
  ok('pattern texture lookup: sherd -> pattern png, brick -> blank side',
    POT.potteryPatternTexture263('minecraft:flow_pottery_sherd') === 'entity/decorated_pot/flow_pottery_pattern.png' &&
    POT.potteryPatternTexture263('minecraft:brick') === 'entity/decorated_pot/decorated_pot_side.png');
  ok('potLegacyItemName263 maps brick and sherd live ids', POT.potLegacyItemName263(336) === 'brick' && POT.potLegacyItemName263(6352) === 'flow_pottery_sherd');
}

// ---------------------------------------------------------------------------
// 3. Crafting and recipe book (shared client preview + server take)
// ---------------------------------------------------------------------------
const flow = items18.find((r) => r.name === 'flow_pottery_sherd').id;
const guster = items18.find((r) => r.name === 'guster_pottery_sherd').id;
const scrape = items18.find((r) => r.name === 'scrape_pottery_sherd').id;
const angler = items18.find((r) => r.name === 'angler_pottery_sherd').id;
const BRICK_ITEM = items18.find((r) => r.name === 'brick' && r.itemId263 === undefined).id;
const POT_ITEM = items18.find((r) => r.name === 'decorated_pot').id;
{
  const out = craftResult(gridOf({ 1: { id: flow }, 3: { id: guster }, 5: { id: scrape }, 7: { id: angler } }), 3, itemsStub);
  const dec = out && POT.potDecorationsFromNbt263(out.nbt);
  ok('3x3 cross of four sherds crafts the decorated pot', !!out && out.id === POT_ITEM && out.count === 1, out && String(out.id));
  ok('cross slot order: back=top, left=middle-left, right=middle-right, front=bottom (real DecoratedPotRecipe)',
    !!dec && dec.back === 'minecraft:flow_pottery_sherd' && dec.left === 'minecraft:guster_pottery_sherd' &&
    dec.right === 'minecraft:scrape_pottery_sherd' && dec.front === 'minecraft:angler_pottery_sherd', JSON.stringify(dec));
  ok('all 23 sherd items craft as pot faces (winner uses the ingredient list)',
    items18.filter((r) => /_pottery_sherd$/.test(r.name)).every((r) => {
      const o = craftResult(gridOf({ 1: { id: r.id }, 3: { id: r.id }, 5: { id: r.id }, 7: { id: r.id } }), 3, itemsStub);
      const d = o && POT.potDecorationsFromNbt263(o.nbt);
      return o && o.id === POT_ITEM && d && POT.POT_SIDE_NAMES.every((s) => d[s] === 'minecraft:' + r.name);
    }));
}
{
  const out = craftResult(gridOf({ 1: { id: flow }, 3: { id: BRICK_ITEM }, 5: { id: scrape }, 7: { id: BRICK_ITEM } }), 3, itemsStub);
  const dec = out && POT.potDecorationsFromNbt263(out.nbt);
  ok('mixed bricks and sherds keep brick faces on the brick sides',
    !!dec && dec.back === 'minecraft:flow_pottery_sherd' && dec.left === 'minecraft:brick' &&
    dec.right === 'minecraft:scrape_pottery_sherd' && dec.front === 'minecraft:brick', JSON.stringify(dec));
  const allBricks = craftResult(gridOf({ 1: { id: BRICK_ITEM }, 3: { id: BRICK_ITEM }, 5: { id: BRICK_ITEM }, 7: { id: BRICK_ITEM } }), 3, itemsStub);
  ok('3x3 cross of four bricks crafts a plain all-brick decorated pot',
    !!allBricks && allBricks.id === POT_ITEM && POT.potDecorationsIsBrick263(POT.potDecorationsFromNbt263(allBricks.nbt)));
}
{
  const two = craftResult([{ id: flow, count: 1, damage: 0 }, { id: flow, count: 1, damage: 0 }, { id: flow, count: 1, damage: 0 }, { id: flow, count: 1, damage: 0 }], 2, itemsStub);
  ok('2x2 inventory grid cannot craft a decorated pot (26.3 requires a 3x3 grid)', two === null);
  const rowMajor = craftResult(gridOf({ 0: { id: flow }, 1: { id: flow }, 2: { id: flow }, 3: { id: flow } }), 3, itemsStub);
  ok('four items outside the 3x3 cross do not craft a pot', rowMajor === null);
  const bricksSquare = craftResult(gridOf({ 0: { id: BRICK_ITEM }, 1: { id: BRICK_ITEM }, 3: { id: BRICK_ITEM }, 4: { id: BRICK_ITEM } }), 3, itemsStub);
  const bricksLive = items18.find((r) => r.name === 'bricks').id;
  ok('2x2 bricks in a 3x3 grid still craft the bricks block', !!bricksSquare && bricksSquare.id === bricksLive, bricksSquare && String(bricksSquare.id));
}
{
  const book = buildRecipeBook({ recipes263, cooking263, stonecutting263, smithing263, brewing263 }, { nameFor: () => 'x' });
  const entry = book.byCategory.crafting.find((e) => e.id === 'decorated_pot');
  const g3 = entry ? getEntryGrid(entry, 3) : null;
  const g2 = entry ? getEntryGrid(entry, 2) : null;
  ok('recipe book shows the decorated pot as a 3x3 cross', !!entry && Array.isArray(g3) && g3.filter(Boolean).length === 4 &&
    [1, 3, 5, 7].every((i) => !!g3[i]) && [0, 2, 4, 6, 8].every((i) => !g3[i]), g3 && JSON.stringify(g3.map((x) => !!x)));
  ok('recipe book refuses the 2x2 grid for the decorated pot', g2 === null);
  const inv = entry ? canApplyRecipe(entry, { kind: 'inventory', gridSize: 2 }) : null;
  const table = entry ? canApplyRecipe(entry, { kind: 'crafting_table', gridSize: 3 }) : null;
  ok('decorated pot recipe requires a crafting table in the recipe book',
    !!inv && inv.ok === false && /3x3/.test(inv.reason || '') && !!table && table.ok === true, JSON.stringify({ inv, table }));
}

// ---------------------------------------------------------------------------
// 4. Server: placement, block entity faces, sync, break drop, persistence
// ---------------------------------------------------------------------------
function makeServer(opts = {}) {
  const s = Object.create(LocalServer.prototype);
  s.generator = opts.generator || '263';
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

{
  const s = makeServer();
  const crafted = craftResult(gridOf({ 1: { id: flow }, 3: { id: guster }, 5: { id: scrape }, 7: { id: angler } }), 3, itemsStub);
  const roundBack = s.itemFromTag(s.itemTag(crafted));
  ok('crafted pot item tag round-trips the four faces through itemTag/itemFromTag',
    !!roundBack && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(roundBack.nbt), WANT), roundBack && JSON.stringify(roundBack.nbt).slice(0, 140));
  const invSave = JSON.parse(JSON.stringify({ main: [{ ...crafted }] }));
  ok('crafted pot faces survive the JSON inventory save',
    POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(invSave.main[0].nbt), WANT));
  setNative(s, 0, 63, 0, stateWith263('stone', {}));
  setHeld(s, { ...crafted });
  place(s, 0, 63, 0, 1, 8);
  const nb = s.nativeBlock263At(0, 64, 0);
  ok('placing the crafted pot writes a real decorated_pot 26.3 state', !!nb && nb.name === 'decorated_pot', nb && nb.name);
  ok('placement facing = player look direction (yaw 0 south), cracked false, not waterlogged',
    nb && nb.props.facing === 'south' && nb.props.cracked === 'false' && nb.props.waterlogged === 'false', nb && JSON.stringify(nb.props));
  const entry = s.decoratedPots.get('0,64,0');
  ok('placement stores the four item faces in the server block entity', !!entry && POT.potDecorationsEqual263(entry.decorations, WANT),
    entry && JSON.stringify(entry.decorations));
  const pkt = s.sent.find((p) => p.name === 'tile_entity_data' && p.location && p.location.x === 0 && p.location.y === 64 && p.location.z === 0);
  ok('placement sends tile_entity_data with the four faces', !!pkt && pkt.action === 4 && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(pkt.nbtData), WANT),
    pkt && JSON.stringify(pkt.nbtData).slice(0, 160));
  ok('survival placement consumes the pot item', s.sinv.main[0] === null);

  // breaking returns the pot with its four faces
  s.drops.clear(); s.sent.length = 0;
  dig(s, 0, 64, 0);
  const drops = [...s.drops.values()].map((d) => d.item);
  ok('breaking a decorated pot drops one decorated_pot item', drops.length === 1 && drops[0].id === POT_ITEM, drops.map((d) => d.id).join(','));
  ok('the dropped pot keeps its four faces (copy_components pot_decorations)',
    drops.length === 1 && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(drops[0].nbt), WANT),
    drops[0] && JSON.stringify(drops[0].nbt).slice(0, 200));
  ok('breaking clears the decorated pot block entity and the block', !s.decoratedPots.has('0,64,0') && s.nativeBlock263At(0, 64, 0).air === true);
}
{
  // facing: yaw 180 (look north) -> facing north; yaw 90 (look west) -> west
  for (const [yaw, facing] of [[180, 'north'], [90, 'west'], [270, 'east']]) {
    const s = makeServer();
    s.pos.yaw = yaw;
    setNative(s, 0, 63, 0, stateWith263('stone', {}));
    setHeld(s, item(POT_ITEM));
    place(s, 0, 63, 0, 1, 8);
    const nb = s.nativeBlock263At(0, 64, 0);
    ok('yaw ' + yaw + ' places the pot with facing ' + facing, nb && nb.name === 'decorated_pot' && nb.props.facing === facing, nb && JSON.stringify(nb.props));
    ok('an uncrafted/decorated pot item defaults to four brick faces', POT.potDecorationsIsBrick263(s.decoratedPots.get('0,64,0').decorations));
  }
  // waterlogged placement
  const s = makeServer();
  setNative(s, 0, 63, 0, stateWith263('stone', {}));
  setNative(s, 0, 64, 0, stateWith263('water', { level: '0', waterlogged: 'false' }));
  setHeld(s, item(POT_ITEM));
  place(s, 0, 63, 0, 1, 8);
  const nb = s.nativeBlock263At(0, 64, 0);
  ok('placing a pot into water makes it waterlogged', nb && nb.name === 'decorated_pot' && nb.props.waterlogged === 'true', nb && JSON.stringify(nb.props));
}
{
  // persistence: dimension pack/unpack, chunk extras and block entity restore
  const s = makeServer();
  s.decoratedPots.set('0,64,0', { decorations: POT.normalizePotDecorations263(WANT) });
  const packed = s.packDimState();
  ok('packDimState includes decoratedPots', !!packed.decoratedPots && !!packed.decoratedPots['0,64,0']);
  const round = JSON.parse(JSON.stringify(packed));
  const un = s.unpackDimState(round);
  ok('unpackDimState restores the decorated pot faces',
    un.decoratedPots instanceof Map && POT.potDecorationsEqual263(un.decoratedPots.get('0,64,0').decorations, WANT));
  const save = s.buildSaveData();
  ok('buildSaveData includes decoratedPots', !!save.decoratedPots && !!save.decoratedPots['0,64,0']);
  const chunk = s.getChunk(0, 0);
  chunk.cx = 0; chunk.cz = 0; chunk.dim = 0;
  const extras = s.chunkExtrasNow(chunk, false);
  const be = (extras.blockEntities || []).find((e) => e.id === 'minecraft:decorated_pot');
  ok('chunk extras write a minecraft:decorated_pot block entity with `sherds`',
    !!be && !!be.sherds && be.sherds.back && be.sherds.back.id === WANT.back && be.sherds.front.id === WANT.front,
    be && JSON.stringify(be.sherds).slice(0, 160));
  const s2 = makeServer();
  s2.restoreBlockEntities({ blockEntities: [{ id: 'minecraft:decorated_pot', x: 0, y: 64, z: 0, sherds: be.sherds }] }, 0);
  ok('restoreBlockEntities restores the pot faces from the region block entity',
    POT.potDecorationsEqual263(s2.decoratedPots.get('0,64,0').decorations, WANT));
  // replay on chunk stream and reconnect
  const s3 = makeServer();
  s3.decoratedPots.set('0,64,0', { decorations: POT.normalizePotDecorations263(WANT) });
  setNative(s3, 0, 64, 0, stateWith263('decorated_pot', { cracked: 'false', facing: 'north', waterlogged: 'false' }));
  s3.sendDecoratedPotsChunk(0, 0);
  const rep = s3.sent.find((p) => p.name === 'tile_entity_data');
  ok('sendDecoratedPotsChunk replays the faces when the chunk streams',
    !!rep && POT.potDecorationsEqual263(POT.potDecorationsFromNbt263(rep.nbtData), WANT));
  s3.sent.length = 0;
  s3.sendDecoratedPots();
  ok('sendDecoratedPots replays on join / dimension travel', s3.sent.some((p) => p.name === 'tile_entity_data' && p.action === 4));
}

// ---------------------------------------------------------------------------
// 5. Client renderer: real geometry, textures, facing, tile + item nodes
// ---------------------------------------------------------------------------
{
  const q = potModelQuads263();
  const bounds = (qs) => {
    const mn = [9, 9, 9], mx = [-9, -9, -9];
    for (const qd of qs) for (let i = 0; i < 4; i++) for (let k = 0; k < 3; k++) {
      const v = qd.pos[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v;
    }
    return { mn, mx };
  };
  const base = bounds(q.base);
  ok('base layer: 16 quads, 14/16 wide, 0..1 body with the 1.24375 neck (real 26.3 model)',
    q.base.length === 16 && near(base.mn[0], 0.0625) && near(base.mx[0], 0.9375) && near(base.mn[1], 0) && near(base.mx[1], 1.24375) &&
    near(base.mn[2], 0.0625) && near(base.mx[2], 0.9375), JSON.stringify(base));
  ok('neck boxes: deflate 0.1 and inflate 0.2 around the real texOffs(0,0)/(0,5) boxes',
    POT_MODEL_263.base.neck.cubes[0].grow === -0.1 && POT_MODEL_263.base.neck.cubes[1].grow === 0.2 &&
    JSON.stringify(POT_MODEL_263.base.neck.cubes[0].texOffs) === '[0,0]' && JSON.stringify(POT_MODEL_263.base.neck.cubes[1].texOffs) === '[0,5]');
  const sideBounds = {};
  for (const side of POT.POT_SIDE_NAMES) sideBounds[side] = bounds(q.sides[side]);
  ok('four side quads are 14x16 at the four 1/16-inset faces',
    POT.POT_SIDE_NAMES.every((s) => q.sides[s].length === 1 && near(sideBounds[s].mn[1], 0) && near(sideBounds[s].mx[1], 1)) &&
    near(sideBounds.front.mx[2], 0.9375) && near(sideBounds.back.mn[2], 0.0625) &&
    near(sideBounds.left.mn[0], 0.0625) && near(sideBounds.right.mx[0], 0.9375));
  ok('side normals: front +Z, back -Z, left -X, right +X, and UVs sample 1..15 of the 16x16 side texture',
    q.sides.front[0].nor[2] === 1 && q.sides.back[0].nor[2] === -1 &&
    near(q.sides.left[0].nor[0], -1) && near(q.sides.right[0].nor[0], 1) &&
    near(q.sides.front[0].uv[0], 0.9375) && near(q.sides.front[0].uv[2], 0.0625) && near(q.sides.front[0].uv[7], 1));
  const south = potInstanceGeometry263({ facing: 'south', decorations: WANT });
  const fs = south.sides.find((s) => s.side === 'front');
  ok('facing south rotates the front face to the north side (z=1/16) facing -Z',
    near(fs.quads[0].pos[2], 0.0625) && near(fs.quads[0].nor[2], -1), JSON.stringify(fs.quads[0].pos.slice(0, 3)));
  const east = potInstanceGeometry263({ facing: 'east', decorations: WANT });
  const fe = east.sides.find((s) => s.side === 'front');
  ok('facing east rotates the front face to the west side (x=1/16) facing -X',
    near(fe.quads[0].pos[0], 0.0625) && near(fe.quads[0].nor[0], -1), JSON.stringify(fe.quads[0].pos.slice(0, 3)));
  ok('instance textures follow the real provides_pottery_pattern faces',
    south.sides.find((s) => s.side === 'back').texture === 'entity/decorated_pot/flow_pottery_pattern.png' &&
    south.sides.find((s) => s.side === 'left').texture === 'entity/decorated_pot/guster_pottery_pattern.png' &&
    south.sides.find((s) => s.side === 'right').texture === 'entity/decorated_pot/scrape_pottery_pattern.png' &&
    south.sides.find((s) => s.side === 'front').texture === 'entity/decorated_pot/angler_pottery_pattern.png');
  const brick = potInstanceGeometry263({ decorations: null });
  ok('brick faces use decorated_pot_side.png', brick.sides.every((s) => s.texture === 'entity/decorated_pot/decorated_pot_side.png'));
  ok('tile key changes with facing and faces', potTileKey263({ decorations: WANT, facing: 'north' }) !== potTileKey263({ decorations: WANT, facing: 'south' }) &&
    potTileKey263({ decorations: WANT, facing: 'north' }) !== potTileKey263({ decorations: null, facing: 'north' }));
  ok('potTileDecorations prefers block entity data, then the item, then bricks',
    potTileDecorations263({ sherds: { back: { id: WANT.back } } }).back === WANT.back &&
    POT.potDecorationsIsBrick263(potTileDecorations263(null, null)));
}
{
  // scene nodes + TileEntityRenderer integration on a stub device
  const created = [], destroyed = [];
  const device = {
    createMesh(format, data, opts) { const m = { format, data, opts }; created.push(m); return m; },
    destroyMesh(m) { destroyed.push(m); },
    createTexture() { return {}; }, destroyTexture() {}, updateTexture() {}, updateMesh() {},
  };
  setModelDevice(device);
  const built = decoratedPotNode263({ decorations: WANT, facing: 'south' });
  ok('pot node has 5 drawables: base + 4 side faces', built.node.drawables.length === 5 && built.meshes.length === 5 && built.materials.length === 5,
    `${built.node.drawables.length}/${built.meshes.length}`);
  ok('pot node materials use the real base/side/pattern textures in PotDecorations order',
    built.textures[0] === 'entity/decorated_pot/decorated_pot_base.png' &&
    built.textures[1] === 'entity/decorated_pot/flow_pottery_pattern.png' &&
    built.textures[2] === 'entity/decorated_pot/guster_pottery_pattern.png' &&
    built.textures[3] === 'entity/decorated_pot/scrape_pottery_pattern.png' &&
    built.textures[4] === 'entity/decorated_pot/angler_pottery_pattern.png', built.textures.join(','));
  const itemNode = decoratedPotItemNode263({ id: POT_ITEM, count: 1, damage: 0, nbt: POT.potDecoratedItemNbt263({ back: 'minecraft:flow_pottery_sherd' }) });
  ok('item icon node uses the item faces', itemNode.textures[1] === 'entity/decorated_pot/flow_pottery_pattern.png');

  // TileEntityRenderer on a native decorated_pot state
  const states = new Map();
  const world = {
    getState263(x, y, z) { return states.get(x + ',' + y + ',' + z) || 0; },
    getState(x, y, z) { const s = states.get(x + ',' + y + ',' + z) || 0; return s ? legacyCellFromState263(s) : 0; },
    getSkyLight() { return 15; }, getBlockLight() { return 0; },
  };
  const game = { world, device, renderer: { entityRoot: new Node() }, settings: {}, assets: {} };
  const tr = new TileEntityRenderer(game);
  const state = stateWith263('decorated_pot', { cracked: 'false', facing: 'west', waterlogged: 'false' });
  states.set('0,64,0', state);
  const secs = new Array(24).fill(null); const sec = new Int32Array(4096); sec[0] = state; secs[8] = sec;
  tr.scanChunk({ x: 0, z: 0, sections263: secs });
  let t = tr.tiles.get('0,64,0');
  ok('chunk scan creates a decorated_pot tile for the native 26.3 state', !!t && t.type === 'decorated_pot' && t.props && t.props.facing === 'west',
    t && JSON.stringify(t.props));
  if (t) {
    tr._build(t);
    ok('tile build creates the pot body + face meshes and stores every material for lighting',
      t.ownMeshes.length === 5 && Array.isArray(t.mats) && t.mats.length === 5 && !!t.obj && t.potKey.startsWith('west|'),
      `${t.ownMeshes.length}/${t.mats && t.mats.length}`);
    ok('an un-synced pot renders brick sides', t.mats.every((m, i) => i === 0 || m.tex === 'entity/decorated_pot/decorated_pot_side.png'));
    tr.setTileEntity({ x: 0, y: 64, z: 0 }, 4, { sherds: { back: { id: WANT.back }, left: { id: 'minecraft:brick' }, right: { id: WANT.right }, front: { id: WANT.front } } });
    ok('tile_entity_data rebuilds the pot faces', t.built === false && t.data && t.data.sherds.back.id === WANT.back);
    tr._build(t);
    ok('rebuilt pot uses the synced face textures',
      t.mats[1].tex === 'entity/decorated_pot/flow_pottery_pattern.png' && t.mats[2].tex === 'entity/decorated_pot/decorated_pot_side.png' &&
      t.mats[3].tex === 'entity/decorated_pot/scrape_pottery_pattern.png' && t.mats[4].tex === 'entity/decorated_pot/angler_pottery_pattern.png',
      t.mats.map((m) => m.tex).join(','));
    states.set('0,64,0', stateWith263('decorated_pot', { cracked: 'false', facing: 'north', waterlogged: 'false' }));
    tr.onBlockChanged(0, 64, 0, legacyCellFromState263(state), legacyCellFromState263(states.get('0,64,0')));
    ok('a facing change rebuilds the pot tile', !!tr.tiles.get('0,64,0') && tr.tiles.get('0,64,0') !== t && tr.tiles.get('0,64,0').props.facing === 'north');
    // remove the block: the tile must be disposed and deleted
    const t2 = tr.tiles.get('0,64,0');
    states.set('0,64,0', 0);
    tr.onBlockChanged(0, 64, 0, legacyCellFromState263(stateWith263('decorated_pot', { facing: 'north' })), 0);
    ok('removing the pot clears its tile and destroys its meshes', !tr.tiles.has('0,64,0') && !t2.obj);
  }
}

{
  // item icon: item/decorated_pot.json is a 26.3 special model (no elements);
  // the item renderer must use the pot node, not the stone fallback.
  const device2 = { createMesh(f, d, o) { return { f, d, o }; }, destroyMesh() {}, createTexture() { return {}; }, destroyTexture() {}, updateTexture() {}, updateMesh() {} };
  setModelDevice(device2);
  const assets = {
    itemsById: new Map(items18.map((r) => [r.id, r])),
    data: {},
    modelStore: { resolveModel: (p) => (p === 'item/decorated_pot' ? { display: { gui: { rotation: [30, 45, 0], scale: [0.6, 0.6, 0.6] } } } : null) },
  };
  const game = {
    assets, device: device2,
    items: { name: (id) => (items18.find((r) => r.id === id) || {}).name || '', maxDurability: () => 0, nbt: (it) => (it && it.nbt) || null },
  };
  const ir = new ItemRenderer(game);
  const potItem = { id: POT_ITEM, count: 1, damage: 0, nbt: POT.potDecoratedItemNbt263({ back: 'minecraft:flow_pottery_sherd' }) };
  const model = ir.modelFor(potItem);
  ok('decorated pot item resolves to the builtin pot icon (not a stone fallback)',
    model.kind === 'builtin' && model.name === 'decorated_pot' && !!model.display && !!model.display.gui,
    JSON.stringify({ kind: model.kind, name: model.name }));
  const icon = ir._builtinObject(potItem, model, true);
  ok('builtin pot icon draws the body + four faces with the item pattern',
    !!icon && icon.drawables.length === 5 && icon.drawables[1].mat.tex === 'entity/decorated_pot/flow_pottery_pattern.png',
    icon && icon.drawables.map((d) => d.mat && d.mat.tex).join(','));
  const k1 = ir.iconKey(potItem);
  ir.models.clear();
  const k2 = ir.iconKey({ id: POT_ITEM, count: 1, damage: 0, nbt: POT.potDecoratedItemNbt263(WANT) });
  ir.models.clear();
  const k3 = ir.iconKey({ id: POT_ITEM, count: 1, damage: 0, nbt: POT.potDecoratedItemNbt263(WANT) });
  ok('pot icon cache key follows the four faces', k1 !== k2 && k2 === k3);
}

console.log(`decorated-pot263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
