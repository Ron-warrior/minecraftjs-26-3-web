// Special crafting recipes and campfire recipe-book actions with real 26.3 data.
// Run: node tests/test-special-recipes.mjs
import fs from 'node:fs';
import { initRecipes, initRecipes263, bannerNbt } from '../app/js/game/crafting.js';
import { ContainerWindow, Inventory } from '../app/js/game/container.js';
import { buildRecipeBook } from '../app/js/game/recipe-book.js';
import { applyRecipe, canApplyRecipe, getRecipeBookContext, getInventoryStacks } from '../app/js/game/recipe-book-actions.js';

const root = new URL('../', import.meta.url);
const load = (p) => JSON.parse(fs.readFileSync(new URL(p, root), 'utf8'));
const recipes263 = load('app/data/recipes263.json');
const cooking263 = load('app/data/cooking263.json');
const stonecutting263 = load('app/data/stonecutting263.json');
const smithing263 = load('app/data/smithing263.json');
initRecipes(load('app/data/recipes.json'));
initRecipes263(recipes263);

const itemsJson = load('app/data/items.json');
const names = new Map();
for (const row of itemsJson) names.set(row.id, row.displayName || row.name || ('Item ' + row.id));
const nameFor = (stack) => names.get(stack && stack.id) || ('Item ' + (stack && stack.id));
const book = buildRecipeBook({ recipes263, cooking263, stonecutting263, smithing263 }, { nameFor });
const allEntries = book.entries;
const entryById = (category, id) => allEntries.find((e) => {
  if (e.category !== category) return false;
  const raw = e.recipe || e.raw || {};
  const eid = String(raw.id || e.id || e.key || '');
  return eid === id || eid.endsWith(':' + id) || eid === 'minecraft:' + id;
});

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const item = (id, count = 1, damage = 0, nbt = null) => ({ id, count, damage, nbt });
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const sumId = (stacks, id) => stacks.reduce((n, s) => n + (s && s.id === id ? (s.count | 0) : 0), 0);

const data = { recipes263, cooking263, stonecutting263, smithing263 };
const DURABILITY = { 276: 1561, 277: 1561, 278: 1561, 279: 1561, 298: 55, 299: 80, 300: 75, 301: 65 };
function makeGame() {
  const game = {
    items: { maxStack: () => 64, maxDurability: (id) => DURABILITY[id] || 0, displayName: nameFor },
    player: { creative: false },
    heldSlot: 0,
    send: () => {},
    effects: new Set(),
    assets: { data },
  };
  game.inventory = new Inventory(game);
  return game;
}

function makeScreen(kind) {
  const game = makeGame();
  const inv = new Inventory(game);
  game.inventory = inv;
  let container = inv;
  if (kind === 'crafting_table') {
    container = new ContainerWindow(game, 7, 'minecraft:crafting_table', 'Crafting', 10, 0);
  } else if (kind === 'furnace') {
    container = new ContainerWindow(game, 7, 'minecraft:furnace', 'Furnace', 3, 0);
  } else if (kind === 'campfire') {
    container = new ContainerWindow(game, 7, 'minecraft:campfire', 'Campfire', 4, 0);
  }
  const screen = { game, container, inv };
  if (kind === 'inventory') {
    screen.recipeBookContext = () => ({ kind: 'inventory', gridSize: 2, gridSlots: [1, 2, 3, 4], playerSlots: range(9, 45), outputSlot: 0 });
  } else if (kind === 'crafting_table') {
    screen.recipeBookContext = () => ({ kind: 'crafting_table', gridSize: 3, gridSlots: range(1, 10), playerSlots: range(10, 46), outputSlot: 0 });
  } else if (kind === 'furnace') {
    screen.recipeBookContext = () => ({ kind: 'furnace', inputSlots: [0], outputSlot: 2, playerSlots: range(3, 39) });
  } else if (kind === 'campfire') {
    screen.recipeBookContext = () => ({ kind: 'campfire', inputSlots: [0, 1, 2, 3], playerSlots: range(4, 40) });
  }
  return screen;
}

function takeOutput(screen) {
  const out = screen.container.get(0);
  if (!out) return null;
  screen.container.slotClick(0, 0, 0);
  return screen.inv.cursor;
}

// ---- suspicious stew (shapeless 4 -> 2x2) ----------------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'suspicious_stew_from_allium');
  s.inv.main[0] = item(281, 1); // bowl
  s.inv.main[1] = item(39, 2); // two brown mushrooms
  s.inv.main[2] = item(2601, 1); // allium
  const res = applyRecipe(s, e);
  ok('suspicious stew applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  ok('suspicious stew output is a real stew', s.container.get(0)?.id === 6307 && s.container.get(0)?.count === 1);
  ok('suspicious stew ate all four ingredients', !s.inv.main[0] && !s.inv.main[1] && !s.inv.main[2]);
  const taken = takeOutput(s);
  ok('taking suspicious stew gives the real item and empties the grid',
    taken && taken.id === 6307 && !s.container.get(1) && !s.container.get(2));
}

// ---- firework rocket (shell + fuel -> 2x2) ---------------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'firework_rocket');
  s.inv.main[0] = item(339, 1); // paper
  s.inv.main[1] = item(289, 1); // gunpowder
  const res = applyRecipe(s, e);
  ok('firework rocket applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  const out = s.container.get(0);
  ok('firework rocket output is 3 rockets', out && out.count === 3 && out.nbt && out.nbt.v?.Fireworks, JSON.stringify(out));
  ok('firework rocket ingredients are consumed', !s.inv.main[0] && !s.inv.main[1]);
  const taken = takeOutput(s);
  ok('taking firework rocket gives the item and empties the grid', taken && taken.id === out.id && taken.count === 3 && !s.container.get(1) && !s.container.get(2));
}

// ---- firework star and fade (2 ingredients -> 2x2) -------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'firework_star');
  s.inv.main[0] = item(289, 1);
  s.inv.main[1] = item(6123, 1);
  const res = applyRecipe(s, e);
  ok('firework star applies on 2x2 inventory', res.applied && s.container.get(0)?.id === e.result.id, JSON.stringify(res));
  const s2 = makeScreen('inventory');
  const e2 = entryById('crafting', 'firework_star_fade');
  s2.inv.main[0] = item(e.result.id, 1, 0, { t: 10, v: { Explosion: { t: 10, v: { Type: { t: 1, v: 0 }, Colors: { t: 11, v: [1] } } } } });
  s2.inv.main[1] = item(6124, 1);
  const res2 = applyRecipe(s2, e2);
  ok('firework star fade applies on 2x2 inventory', res2.applied && s2.container.get(0)?.id === e2.result.id, JSON.stringify(res2));
}

// ---- banner duplicate (two same banners one patterned -> 2x2) --------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'black_banner_duplicate');
  const bannerId = e.recipe.banner.id;
  s.inv.main[0] = item(bannerId, 1, 0, null);
  s.inv.main[1] = item(bannerId, 1, 0, bannerNbt(15, [{ Color: 1, Pattern: 'minecraft:stripe' }]));
  const res = applyRecipe(s, e);
  ok('banner duplicate applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  const out = s.container.get(0);
  ok('banner duplicate output keeps the pattern NBT', out && out.id === bannerId && out.nbt && out.nbt.v?.BlockEntityTag, JSON.stringify(out));
  ok('banner duplicate consumes both banners', !s.inv.main[0] && !s.inv.main[1]);
}

// ---- generic repair (two damaged tools -> 2x2) ------------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'repair_item');
  s.inv.main[0] = item(278, 1, 200); // diamond pickaxe
  s.inv.main[1] = item(278, 1, 300);
  const res = applyRecipe(s, e);
  ok('repair item applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  const out = s.container.get(0);
  ok('repair item output is a repaired pickaxe', out && out.id === 278 && out.damage < 1400 && out.count === 1, JSON.stringify(out));
  ok('repair item consumed both damaged pickaxes', !s.inv.main[0] && !s.inv.main[1]);
  const one = makeScreen('inventory');
  one.inv.main[0] = item(278, 1, 200);
  ok('repair item is a ghost with only one tool', applyRecipe(one, e).ghost && !one.container.get(0));
}

// ---- shield decoration (shield + banner -> 2x2) ----------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'shield_decoration');
  s.inv.main[0] = item(e.recipe.target.id, 1);
  s.inv.main[1] = item(e.recipe.banner.ids[0], 1, 0, bannerNbt(15, [{ Color: 4, Pattern: 'minecraft:creeper' }]));
  const res = applyRecipe(s, e);
  ok('shield decoration applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  const out = s.container.get(0);
  ok('shield decoration output has the banner tag', out && out.id === e.result.id && out.nbt && out.nbt.v?.BlockEntityTag, JSON.stringify(out));
}

// ---- dye / transmute / decorated pot ---------------------------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'leather_boots_dyed');
  s.inv.main[0] = item(e.recipe.target.id, 1);
  s.inv.main[1] = item(e.recipe.dye.ids ? e.recipe.dye.ids[0] : e.recipe.dye.id, 1);
  const res = applyRecipe(s, e);
  ok('leather dye applies on 2x2 inventory', res.applied && s.container.get(0)?.id === e.result.id, JSON.stringify(res));

  const t = makeScreen('inventory');
  const te = entryById('crafting', 'black_bundle');
  t.inv.main[0] = item(te.recipe.input.id !== undefined ? te.recipe.input.id : te.recipe.input.ids[0], 1);
  t.inv.main[1] = item(te.recipe.material.id, 1);
  const tres = applyRecipe(t, te);
  ok('bundle transmute applies on 2x2 inventory', tres.applied && t.container.get(0)?.id === te.result.id, JSON.stringify(tres));

  // 26.3 DecoratedPotRecipe is a 3x3 grid with 4 ingredients in a cross
  // (back (1,0), left (0,1), right (2,1), front (1,2)); a 2x2 grid is blocked.
  const p = makeScreen('inventory');
  const pe = entryById('crafting', 'decorated_pot');
  const sherd = pe.recipe.back.ids.find((id) => id !== 336);
  for (let i = 0; i < 4; i++) p.inv.main[i] = item(sherd, 1);
  const pres = applyRecipe(p, pe);
  ok('decorated pot is blocked on 2x2 with a 3x3 reason', !pres.applied && pres.ghost && /3x3|crafting table/i.test(pres.reason || ''), JSON.stringify(pres));
  ok('decorated pot 2x2 ghost leaves the four sherds', sumId(p.inv.main, sherd) === 4);

  const potTable = makeScreen('crafting_table');
  for (const i of [1, 3, 5, 7]) potTable.inv.main[i] = item(sherd, 1);
  const potRes = applyRecipe(potTable, pe);
  ok('decorated pot applies on the 3x3 table cross with sherds', potRes.applied && !potRes.ghost && potTable.container.get(0)?.id === pe.result.id, JSON.stringify(potRes));
  const potOut = potTable.container.get(0);
  ok('decorated pot table output carries the four faces', !!(potOut && potOut.nbt && potOut.nbt.v && (potOut.nbt.v.BlockEntityTag || potOut.nbt.v.components || potOut.nbt.v.custom_data)), JSON.stringify(potOut && potOut.nbt));
}

// ---- map cloning fits 2x2, map extending needs 3x3 table -------------------
{
  const s = makeScreen('inventory');
  const e = entryById('crafting', 'map_cloning');
  const mapNbt = { t: 10, v: { map: { t: 4, v: 9 } } };
  s.inv.main[0] = item(e.recipe.input.ids[0], 1, 0, mapNbt);
  s.inv.main[1] = item(e.recipe.material.id, 1);
  const res = applyRecipe(s, e);
  ok('map cloning applies on 2x2 inventory', res.applied && !res.ghost, JSON.stringify(res));
  const out = s.container.get(0);
  ok('map cloning output keeps map NBT with 2 copies', out && out.count === 2 && out.nbt && out.nbt.v?.map, JSON.stringify(out));

  const ext = entryById('crafting', 'map_extending');
  const inv = makeScreen('inventory');
  inv.inv.main[0] = item(ext.recipe.map.id, 1, 0, mapNbt);
  for (let i = 1; i < 9; i++) inv.inv.main[i] = item(ext.recipe.material.id, 1);
  const blocked = canApplyRecipe(ext, getRecipeBookContext(inv));
  ok('map extending is blocked on 2x2 with a 3x3 reason', !blocked.ok && /3x3|crafting table/i.test(blocked.reason), JSON.stringify(blocked));
  const ghost = applyRecipe(inv, ext);
  ok('map extending is a ghost on 2x2 and leaves items', ghost.ghost && sumId(inv.inv.main, ext.recipe.material.id) === 8);

  const table = makeScreen('crafting_table');
  table.inv.main[0] = item(ext.recipe.map.id, 1, 0, mapNbt);
  for (let i = 1; i < 9; i++) table.inv.main[i] = item(ext.recipe.material.id, 1);
  const tres = applyRecipe(table, ext);
  ok('map extending fills the 3x3 table grid', tres.applied && !tres.ghost, JSON.stringify(tres));
  const tout = table.container.get(0);
  ok('map extending table output keeps map NBT', tout && tout.id === ext.recipe.map.id && tout.nbt && tout.nbt.v?.map, JSON.stringify(tout));
}

// ---- campfire recipe station action ----------------------------------------
{
  const camp = entryById('cooking', 'baked_potato_from_campfire_cooking');
  const f = makeScreen('furnace');
  f.inv.main[0] = item(392, 2);
  const fctx = canApplyRecipe(camp, getRecipeBookContext(f));
  ok('campfire recipe is still a ghost on a furnace', !fctx.ok && /campfire/i.test(fctx.reason), JSON.stringify(fctx));

  const s = makeScreen('campfire');
  s.inv.main[0] = item(392, 2);
  const ctx = getRecipeBookContext(s);
  ok('campfire context has four input slots and player slots from 4',
    ctx.kind === 'campfire' && ctx.inputSlots.length === 4 && ctx.playerSlots[0] === 4 && ctx.playerSlots.length === 36);
  ok('campfire recipe is applicable on a campfire', canApplyRecipe(camp, ctx).ok);
  const res = applyRecipe(s, camp);
  ok('campfire recipe fills the campfire slot', res.applied && s.container.get(0)?.id === 392 && s.container.get(0)?.count === 1, JSON.stringify(res));
  ok('campfire fill leaves one raw potato in inventory', s.inv.main[0]?.count === 1);
  ok('campfire fill reports campfire status', /campfire/i.test(res.message || ''), res.message);

  // fallback context without recipeBookContext method
  const fallback = { container: new ContainerWindow(makeGame(), 7, 'minecraft:campfire', 'Campfire', 4, 0) };
  const fctx2 = getRecipeBookContext(fallback);
  ok('fallback maps minecraft:campfire to a campfire context', fctx2.kind === 'campfire' && fctx2.inputSlots.length === 4);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
