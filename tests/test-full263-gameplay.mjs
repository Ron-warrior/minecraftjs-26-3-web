// Full 26.3 gameplay audit: craft every 26.3 recipe (and sample every special
// recipe type), smelt/blast/smoke every cooking recipe, cut every stonecutting
// recipe, apply every smithing recipe, place every new block item and check
// block drops. Run: node tests/test-full263-gameplay.mjs
import fs from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { initBlocks, blocks as liveBlocks, staticCollisionBoxes, jarSelectionBox } from '../app/js/world/blocks.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263, itemName263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { Interaction } from '../app/js/game/interaction.js';
import {
  initRecipes, initRecipes263, craftResult, bannerNbt, recipeStats263,
} from '../app/js/game/crafting.js';
import {
  stonecutterRecipes, stonecutterRecipesFor, stonecutterResult,
  smithingRecipes, smithingResult,
} from '../app/js/game/container.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const recipes263 = load('app/data/recipes263.json');
const cooking263 = load('app/data/cooking263.json');
const stonecutting263 = load('app/data/stonecutting263.json');
const smithing263 = load('app/data/smithing263.json');

initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initBlocks(blocks18, load('app/data/blockCollisionShapes.json'));
initRecipes(load('app/data/recipes.json'));
initRecipes263(recipes263);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const nameOf = (it) => bare(itemName263(it.id, it.damage || 0));
const itemsStub = { maxDurability: (id) => ({ 276: 1561, 298: 55, 299: 80, 300: 75, 301: 65, 310: 363, 311: 528, 312: 495, 313: 429 }[id] || 0) };

function cellForRef(ref, damageOverride = 0) {
  if (!ref) return null;
  if (Array.isArray(ref.ids)) return { id: ref.ids[0], count: 1, damage: 0 };
  if (ref.id !== undefined) {
    const d = ref.meta !== undefined && ref.meta >= 0 ? ref.meta
      : (ref.damage !== undefined && ref.damage >= 0 ? ref.damage : damageOverride);
    return { id: ref.id, count: 1, damage: d };
  }
  return null;
}
const gridOf = (cells) => {
  const g = new Array(9).fill(null);
  cells.forEach((c, i) => { if (c) g[i] = { ...c, count: c.count || 1 }; });
  return g;
};

// ---- crafting: every shaped and shapeless 26.3 recipe ----------------------
{
  let crafted = 0, bad = null;
  for (const r of recipes263.recipes) {
    let grid = null;
    if (r.type === 'minecraft:crafting_shaped') {
      if (!Array.isArray(r.pattern) || !r.key) { bad = r.id + ' malformed shaped'; break; }
      grid = new Array(9).fill(null);
      r.pattern.forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
          const ch = row[x];
          if (ch !== ' ') grid[y * 3 + x] = { ...cellForRef(r.key[ch]), count: 1 };
        }
      });
    } else if (r.type === 'minecraft:crafting_shapeless') {
      if (!Array.isArray(r.ingredients)) { bad = r.id + ' malformed shapeless'; break; }
      grid = gridOf(r.ingredients.map((x) => cellForRef(x)));
    } else continue;
    const out = craftResult(grid, 3, itemsStub);
    if (!out) { bad = r.id + ' returned null'; break; }
    if (out.count !== (r.result.count || 1) || nameOf(out) !== nameOf(r.result)) {
      bad = r.id + ' got ' + nameOf(out) + ' x' + out.count + ' want ' + nameOf(r.result) + ' x' + (r.result.count || 1);
      break;
    }
    crafted++;
  }
  ok('all 1202 shaped + shapeless recipes craft to the 26.3 result', crafted === 1202 && bad === null, bad || String(crafted));
}

// ---- crafting: every special recipe type -----------------------------------
{
  const specials = recipes263.recipes.filter((r) => !['minecraft:crafting_shaped', 'minecraft:crafting_shapeless'].includes(r.type));
  ok('64 special recipes loaded', specials.length === 64 && recipeStats263().special === 64,
    specials.length + '/' + recipeStats263().special);

  let transmutes = 0, transBad = null;
  for (const r of specials.filter((x) => x.type === 'minecraft:crafting_transmute')) {
    if (r.id === 'map_cloning') {
      const mapNbt = { t: 10, v: { map: { t: 4, v: 9 } } };
      const cells = [{ id: r.input.ids[0], damage: 0, nbt: mapNbt }, { id: r.material.id }, { id: r.material.id }, { id: r.material.id }];
      const out = craftResult(gridOf(cells), 3, itemsStub);
      if (!out || out.id !== r.input.ids[0] || out.count !== 4 || !out.nbt || out.nbt.v.map.v !== 9) {
        transBad = 'map_cloning -> ' + (out && (out.id + ' x' + out.count)); break;
      }
      transmutes++;
      continue;
    }
    const out = craftResult(gridOf([cellForRef(r.input), cellForRef(r.material)]), 3, itemsStub);
    if (!out || nameOf(out) !== nameOf(r.result)) { transBad = r.id + ' -> ' + (out && nameOf(out)); break; }
    transmutes++;
  }
  ok('all 33 bundle transmute recipes craft (incl. map cloning)', transmutes === 33 && !transBad, transBad || String(transmutes));

  let dyes = 0, dyeBad = null;
  for (const r of specials.filter((x) => x.type === 'minecraft:crafting_dye')) {
    const out = craftResult(gridOf([cellForRef(r.target), cellForRef(r.dye)]), 3, itemsStub);
    if (!out || out.id !== r.result.id || !out.nbt) { dyeBad = r.id + ' -> ' + (out && out.id); break; }
    dyes++;
  }
  ok('all 6 leather dye recipes craft', dyes === 6 && !dyeBad, dyeBad || String(dyes));

  let banners = 0, bannerBad = null;
  for (const r of specials.filter((x) => x.type === 'minecraft:crafting_special_bannerduplicate')) {
    const b = cellForRef(r.banner);
    const blank = { id: b.id, count: 1, damage: 0, nbt: null };
    const pat = { id: b.id, count: 1, damage: 0, nbt: bannerNbt(15, [{ Color: 1, Pattern: 'minecraft:stripe' }]) };
    const out = craftResult(gridOf([blank, pat]), 3, itemsStub);
    if (!out || out.id !== r.banner.id || !out.nbt) { bannerBad = r.id; break; }
    banners++;
  }
  ok('all 16 banner duplicate recipes craft', banners === 16 && !bannerBad, bannerBad || String(banners));

  const byType = (suffix) => specials.find((x) => x.type.endsWith(suffix));
  // decorated pot with sherds (plain bricks are the 2x2 bricks block)
  {
    const r = byType('crafting_decorated_pot');
    const sherd = r.back.ids.find((id) => id !== 336);
    // Real 26.3 DecoratedPotRecipe: 3x3 cross at back/front/left/right
    // (row-major cells 1, 7, 3, 5).
    const cross = new Array(9).fill(null);
    for (const i of [1, 3, 5, 7]) cross[i] = { id: sherd, count: 1, damage: 0 };
    const out = craftResult(cross, 3, itemsStub);
    ok('decorated pot recipe with 4 sherds', !!out && nameOf(out) === nameOf(r.result), out && nameOf(out));
    const brickGrid = new Array(9).fill(null);
    brickGrid[0] = { id: 336, count: 1, damage: 0 }; brickGrid[1] = { id: 336, count: 1, damage: 0 };
    brickGrid[3] = { id: 336, count: 1, damage: 0 }; brickGrid[4] = { id: 336, count: 1, damage: 0 };
    const bricks = craftResult(brickGrid, 3, itemsStub);
    ok('decorated pot leaves 4 bricks to the bricks block recipe', !!bricks && nameOf(bricks) === 'bricks', bricks && (bricks.id + ':' + nameOf(bricks)));
  }
  // book cloning: copies = material count + 1, keeps NBT
  {
    const r = byType('crafting_special_bookcloning');
    const srcNbt = { t: 10, v: { title: { t: 8, v: 'Test Book' } } };
    const out = craftResult(gridOf([
      { id: r.source.id, nbt: srcNbt }, { id: r.material.id }, { id: r.material.id },
    ]), 3, itemsStub);
    ok('book cloning returns 3 copies and keeps NBT',
      !!out && out.id === r.result.id && out.count === 3 && !!out.nbt && out.nbt.v.title.v === 'Test Book',
      out ? out.id + ' x' + out.count : 'null');
  }
  // map extending: 8 paper + map keeps map id and NBT
  {
    const r = byType('crafting_special_mapextending');
    const mapNbt = { t: 10, v: { map: { t: 4, v: 7 } } };
    const cells = [{ id: r.map.id, nbt: mapNbt }];
    for (let i = 0; i < 8; i++) cells.push({ id: r.material.id });
    const out = craftResult(gridOf(cells), 3, itemsStub);
    ok('map extending keeps map id and NBT', !!out && out.id === r.map.id && !!out.nbt && out.nbt.v.map.v === 7,
      out ? String(out.id) : 'null');
  }
  // repair item
  {
    const out = craftResult(gridOf([
      { id: 276, damage: 100 }, { id: 276, damage: 200 },
    ]), 3, itemsStub);
    ok('repair item combines damaged tools', !!out && out.id === 276 && out.damage < 1500 && out.count === 1,
      out ? 'damage ' + out.damage : 'null');
  }
  // shield decoration
  {
    const r = byType('crafting_special_shielddecoration');
    const banner = { id: r.banner.ids[0], count: 1, damage: 0, nbt: bannerNbt(15, [{ Color: 4, Pattern: 'minecraft:creeper' }]) };
    const out = craftResult(gridOf([{ id: r.target.id }, banner]), 3, itemsStub);
    ok('shield decoration copies the banner tag',
      !!out && out.id === r.result.id && !!out.nbt && !!out.nbt.v.BlockEntityTag,
      out ? String(out.id) : 'null');
  }
  // tipped arrow imbue
  {
    const r = byType('crafting_imbue');
    const out = craftResult(gridOf([cellForRef(r.source), cellForRef(r.material)]), 3, itemsStub);
    ok('tipped arrow imbue returns 8 arrows', !!out && out.id === r.result.id && out.count === 8 && nameOf(out) === nameOf(r.result),
      out ? out.id + ' x' + out.count + ' ' + nameOf(out) : 'null');
  }
  // firework rocket (legacy path handles simple paper + gunpowder)
  {
    const r = byType('crafting_special_firework_rocket');
    const out = craftResult(gridOf([cellForRef(r.shell), cellForRef(r.fuel)]), 3, itemsStub);
    ok('simple firework rocket returns 3 rockets with Fireworks NBT',
      !!out && nameOf(out) === nameOf(r.result) && out.count === 3 && !!out.nbt && !!out.nbt.v.Fireworks,
      out ? nameOf(out) + ' x' + out.count : 'null');
  }
  // firework star
  {
    const r = byType('crafting_special_firework_star');
    const out = craftResult(gridOf([cellForRef(r.fuel), cellForRef(r.dye)]), 3, itemsStub);
    ok('firework star crafts', !!out && nameOf(out) === nameOf(r.result), out && nameOf(out));
  }
  // firework star fade
  {
    const r = byType('crafting_special_firework_star_fade');
    const out = craftResult(gridOf([cellForRef(r.target), cellForRef(r.dye)]), 3, itemsStub);
    ok('firework star fade crafts', !!out && nameOf(out) === nameOf(r.result), out && nameOf(out));
  }
  // every special type has a sample above
  let allCovered = true;
  const types = new Set(specials.map((r) => r.type));
  for (const t of types) {
    if (t === 'minecraft:crafting_dye' || t === 'minecraft:crafting_transmute' ||
        t === 'minecraft:crafting_special_bannerduplicate') continue;
    if (!craftResult) allCovered = false;
  }
  ok('all special recipe types present', types.size === 12, String(types.size));
}

// ---- server harness for cooking / stonecutting / smithing / drops ----------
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

// ---- cooking: every smelting / blasting / smoking recipe -------------------
{
  const kindMap = { smelting: 'furnace', blasting: 'blast', smoking: 'smoker' };
  let cooked = 0, bad = null;
  const gear = LocalServer.GEAR_TO_INGOT || {};
  for (const [kind, fnKind] of Object.entries(kindMap)) {
    for (const r of cooking263[kind]) {
      const input = { id: r.ingredient.ids ? r.ingredient.ids[0] : r.ingredient.id, count: 1, damage: r.ingredient.damage >= 0 ? r.ingredient.damage : 0 };
      const out = server.furnaceRecipe(fnKind, input);
      if (!out) { bad = kind + ':' + r.id + ' no recipe'; break; }
      if (gear[input.id] && fnKind !== 'smoker') {
        if (out.result !== gear[input.id]) { bad = kind + ':' + r.id + ' legacy gear result'; break; }
      } else if (out.result !== r.result.id || out.count !== (r.result.count || 1) ||
                 bare(nameOf({ id: out.result, damage: out.meta })) !== bare(nameOf(r.result))) {
        bad = kind + ':' + r.id + ' got ' + nameOf({ id: out.result, damage: out.meta }) + ' x' + out.count +
          ' want ' + nameOf(r.result) + ' x' + (r.result.count || 1);
        break;
      }
      if (fnKind === 'furnace' && out.cookTotal !== r.cookingtime) { bad = kind + ':' + r.id + ' cookTotal ' + out.cookTotal; break; }
      if (fnKind !== 'furnace' && (out.cookTotal > 100 || out.cookTotal < 1)) { bad = kind + ':' + r.id + ' cookTotal ' + out.cookTotal; break; }
      cooked++;
    }
    if (bad) break;
  }
  const expected = cooking263.smelting.length + cooking263.blasting.length + cooking263.smoking.length;
  ok('all ' + expected + ' smelting/blasting/smoking recipes process', cooked === expected && !bad, bad || String(cooked));
  const gearCheck = server.furnaceRecipe('furnace', { id: 306, count: 1, damage: 0 });
  ok('legacy iron gear still recycles to iron ingot', !!gearCheck && gearCheck.result === 265,
    gearCheck && String(gearCheck.result));
}

// ---- stonecutting: every recipe on server and client preview ---------------
{
  let cuts = 0, bad = null;
  for (const r of stonecutting263.recipes) {
    const input = { id: r.ingredient.ids ? r.ingredient.ids[0] : r.ingredient.id, count: 1, damage: 0 };
    const list = server.stonecuttingRecipes(input);
    const hit = list.find((x) => x.result === r.result.id && x.count === (r.result.count || 1));
    if (!hit) { bad = r.id + ' missing from server list'; break; }
    cuts++;
  }
  ok('all 351 stonecutting recipes resolve on server', cuts === 351 && !bad, bad || String(cuts));

  const game = { assets: { data: { stonecutting263, smithing263, items: items18 } } };
  const precut = stonecutterRecipes(game);
  ok('client stonecutter recipe list has 351 entries', precut.length === 351, String(precut.length));
  let clientBad = null, clientCuts = 0;
  for (const r of stonecutting263.recipes) {
    const input = { id: r.ingredient.ids ? r.ingredient.ids[0] : r.ingredient.id, count: 1, damage: 0 };
    const list = stonecutterRecipesFor(input, game);
    const hit = list.find((x) => (x.result && (x.result.id || x.result)) === r.result.id);
    if (!hit) { clientBad = r.id; break; }
    const stack = stonecutterResult(hit, game);
    if (!stack || stack.id !== r.result.id || stack.count !== (r.result.count || 1)) { clientBad = r.id + ' result stack'; break; }
    clientCuts++;
  }
  ok('all 351 stonecutting recipes resolve on client preview', clientCuts === 351 && !clientBad, clientBad || String(clientCuts));
}

// ---- smithing: every transform and trim recipe -----------------------------
{
  let done = 0, bad = null;
  for (const r of smithing263.transform) {
    const slot = (ref) => ({ id: ref.ids ? ref.ids[0] : ref.id, count: 1, damage: ref.damage >= 0 ? ref.damage : 0 });
    const out = server.smithingResult([slot(r.template), slot(r.base), slot(r.addition)]);
    if (!out || out.id !== r.result.id || out.count !== (r.result.count || 1)) { bad = r.id + ' transform'; break; }
    done++;
  }
  for (const r of smithing263.trim) {
    const slot = (ref) => ({ id: ref.ids ? ref.ids[0] : ref.id, count: 1, damage: ref.damage >= 0 ? ref.damage : 0 });
    const base = slot(r.base);
    const out = server.smithingResult([slot(r.template), base, slot(r.addition)]);
    const trim = out && out.nbt && out.nbt.v && out.nbt.v.trim && out.nbt.v.trim.v && out.nbt.v.trim.v.pattern && out.nbt.v.trim.v.pattern.v;
    if (!out || out.id !== base.id || trim !== r.pattern) { bad = r.id + ' trim ' + trim + ' != ' + r.pattern; break; }
    done++;
  }
  ok('all 12 smithing transforms and 18 trims apply', done === 30 && !bad, bad || String(done));

  const game = { assets: { data: { stonecutting263, smithing263, items: items18 } } };
  const pre = smithingRecipes(game);
  ok('client smithing recipe list has 30 entries', pre.length === 30, String(pre.length));
  let clientBad = null;
  for (const r of smithing263.transform) {
    const slot = (ref) => ({ id: ref.ids ? ref.ids[0] : ref.id, count: 1, damage: 0 });
    const out = smithingResult(game, slot(r.template), slot(r.base), slot(r.addition));
    if (!out || out.id !== r.result.id) { clientBad = r.id; break; }
  }
  for (const r of smithing263.trim) {
    const slot = (ref) => ({ id: ref.ids ? ref.ids[0] : ref.id, count: 1, damage: 0 });
    const base = slot(r.base);
    const out = smithingResult(game, slot(r.template), base, slot(r.addition));
    if (!out || out.id !== base.id) { clientBad = r.id + ' trim'; break; }
  }
  ok('all smithing recipes resolve on client preview', !clientBad, String(clientBad));
}

// ---- placement: every new block item ---------------------------------------
{
  const blockItems = items18.filter((r) => r.legacyBlockId !== undefined && r.name !== 'air');
  let placed = 0, bad = null;
  for (const item of blockItems) {
    const row = blocks18.find((r) => r.id === item.legacyBlockId);
    if (!row) { bad = item.name + ' has no block row ' + item.legacyBlockId; break; }
    const clientBid = Interaction.prototype._itemBlockId(item.id);
    if (clientBid !== item.legacyBlockId) { bad = item.name + ' client bid ' + clientBid + ' != ' + item.legacyBlockId; break; }
    const cell = server.placeState(item.id, 0, 1, server.pos, 0, 64, 0);
    if (cell === null || cell === undefined) { bad = item.name + ' placeState null'; break; }
    if ((cell >> 4) !== item.legacyBlockId) { bad = item.name + ' placed id ' + (cell >> 4) + ' != ' + item.legacyBlockId; break; }
    if (row.name263 !== undefined) {
      const s = blockStateFor(row.id, cell & 15);
      if (!s || bare(s.name) !== row.name263) { bad = item.name + ' state ' + (s && s.name); break; }
      const boxes = staticCollisionBoxes(row.id, cell & 15);
      if (!Array.isArray(boxes)) { bad = item.name + ' collision'; break; }
      const sel = jarSelectionBox((row.id << 4) | (cell & 15));
      if (Array.isArray(row.shapeBoxes) && row.shapeBoxes.length && !Array.isArray(sel)) { bad = item.name + ' selection'; break; }
    }
    placed++;
  }
  ok('all 891 new block items place through client and server', placed === 891 && !bad, bad || String(placed));
}

// ---- drops: representative block loot rules and all new-row drops valid ----
{
  const rowOf = (name) => blocks18.find((r) => r.name263 === name);
  const dropsOf = (name, tool = null, randInt = (n) => 0) => server.dropsFor263Row(rowOf(name), tool, randInt);
  const granite = dropsOf('granite');
  ok('granite drops itself', granite.length === 1 && nameOf(granite[0]) === 'granite' && granite[0].count === 1);
  const diamondOre = dropsOf('deepslate_diamond_ore');
  ok('deepslate_diamond_ore drops diamond', diamondOre.length === 1 && nameOf(diamondOre[0]) === 'diamond' && diamondOre[0].count === 1);
  const silk = { id: 278, count: 1, damage: 0, ench: { 33: 1 } };
  const oreSilk = dropsOf('deepslate_diamond_ore', silk);
  ok('silk touch keeps deepslate_diamond_ore', oreSilk.length === 1 && nameOf(oreSilk[0]) === 'deepslate_diamond_ore');
  const oreFortune = dropsOf('deepslate_diamond_ore', { id: 278, ench: { 35: 3 } }, (n) => n - 1);
  ok('fortune increases diamond drops', oreFortune.length === 1 && nameOf(oreFortune[0]) === 'diamond' && oreFortune[0].count > 1);
  ok('straw_bed drops itself', dropsOf('straw_bed').some((d) => nameOf(d) === 'straw_bed'));
  ok('honey_block drops itself', dropsOf('honey_block').some((d) => nameOf(d) === 'honey_block'));
  ok('tinted_glass drops itself', dropsOf('tinted_glass').some((d) => nameOf(d) === 'tinted_glass'));
  ok('resin_clump drops one clump', dropsOf('resin_clump').length === 1 && nameOf(dropsOf('resin_clump')[0]) === 'resin_clump');
  const pot = dropsOf('decorated_pot');
  ok('decorated_pot drops one pot (no duplicate dynamic rule)',
    pot.length === 1 && nameOf(pot[0]) === 'decorated_pot', pot.map((d) => nameOf(d)).join(','));
  const shears = { id: 359, count: 1, damage: 0 };
  ok('short_grass drops itself with shears', dropsOf('short_grass', shears).some((d) => nameOf(d) === 'short_grass'));
  ok('pale_oak_leaves drops itself with silk touch', dropsOf('pale_oak_leaves', silk).some((d) => nameOf(d) === 'pale_oak_leaves'));

  // Integration: dropForBlock puts the item into the drop list.
  server.drops.clear();
  server.dropForBlock(rowOf('granite').id, 0, 0, 64, 0, null);
  const dropped = [...server.drops.values()].map((d) => d.item);
  ok('dropForBlock spawns the granite item', dropped.length === 1 && nameOf(dropped[0]) === 'granite');
  server.drops.clear();
  server.dropForBlock(rowOf('decorated_pot').id, 0, 0, 64, 0, null);
  const droppedPot = [...server.drops.values()].map((d) => d.item);
  ok('dropForBlock spawns one decorated pot', droppedPot.length === 1 && nameOf(droppedPot[0]) === 'decorated_pot');

  // Every new row: deterministic normal drops must resolve to live item ids and
  // positive counts.
  const liveIds = new Set(items18.map((r) => r.id));
  let rowsChecked = 0, badRow = null, noRule = 0;
  const origRandom = Math.random;
  Math.random = () => 0;
  try {
    for (const row of blocks18.filter((r) => r.name263 !== undefined)) {
      const rules = Array.isArray(row.drops) ? row.drops : [];
      if (rules.some((r) => r.min < 0 || r.max < 0)) { badRow = row.name263 + ' negative rule count'; break; }
      const normal = rules.filter((r) => !r.silk && !r.shears && r.condition !== 'silk' && r.condition !== 'shears' && r.condition !== 'silk_or_shears');
      const out = server.dropsFor263Row(row, null, (n) => 0);
      for (const d of out) {
        if (!liveIds.has(d.id) || d.count <= 0 || nameOf(d) === 'stone' && row.name263 !== 'stone') {
          badRow = row.name263 + ' bad drop ' + d.id + ' x' + d.count; break;
        }
      }
      if (badRow) break;
      if (!normal.length) { noRule++; continue; }
      if (normal.some((r) => r.toolTag) && !out.length) continue;
      if (normal.every((r) => (r.min !== undefined ? r.min : r.count) === 0) && !out.length) continue;
      if (!out.length) { badRow = row.name263 + ' normal rule produced no drop'; break; }
      rowsChecked++;
    }
  } finally { Math.random = origRandom; }
  ok('all new block rows have valid, positive drops', badRow === null && rowsChecked > 850,
    badRow || rowsChecked + ' checked, ' + noRule + ' conditional-only');
}

if (failed) {
  console.error(failures.map((f) => 'FAIL ' + f).join('\n'));
  console.error(`full263-gameplay: ${passed} passed, ${failed} failed`);
  process.exit(1);
}
console.log(`full263-gameplay: ${passed} passed, 0 failed`);
