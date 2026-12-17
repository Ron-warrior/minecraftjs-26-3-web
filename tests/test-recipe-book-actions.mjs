// Recipe book station/grid action checks. Uses real 26.3 data and the real
// ContainerWindow/Inventory slot model with a send() stub, so every fill goes
// through container.click (no direct slot writes).
// Run: node tests/test-recipe-book-actions.mjs
import fs from 'node:fs';
import { initRecipes, initRecipes263 } from '../app/js/game/crafting.js';
import { ContainerWindow, Inventory, stonecutterRecipesFor } from '../app/js/game/container.js';
import { buildRecipeBook } from '../app/js/game/recipe-book.js';
import {
  applyRecipe,
  canApplyRecipe,
  getRecipeBookContext,
  getInventoryStacks,
  ghostDetails,
} from '../app/js/game/recipe-book-actions.js';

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
for (const row of itemsJson) {
  names.set(row.id, row.displayName || row.name || ('Item ' + row.id));
  for (const v of row.variations || []) if (v.metadata === 0 && v.displayName) names.set(row.id, v.displayName);
}
const nameFor = (stack) => {
  const stackObj = typeof stack === 'number' ? { id: stack, damage: 0, count: 1 } : stack;
  return names.get(stackObj.id) || ('Item ' + stackObj.id);
};

const book = buildRecipeBook(
  { recipes263, cooking263, stonecutting263, smithing263 },
  { nameFor },
);
const allEntries = book.entries || Object.values(book.byCategory || {}).flat();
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
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);
const sumId = (stacks, id) => stacks.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);

const data = { recipes263, cooking263, stonecutting263, smithing263 };
function makeGame() {
  const game = {
    items: { maxStack: () => 64, maxDurability: () => 0, displayName: nameFor },
    player: { creative: false },
    heldSlot: 0,
    send: () => {},
    effects: new Set(),
    assets: { data },
  };
  game.inventory = new Inventory(game);
  return game;
}

function makeScreen(kind, opts = {}) {
  const game = opts.game || makeGame();
  const inv = new Inventory(game);
  game.inventory = inv;
  let container = inv;
  let type = null;
  if (kind === 'crafting_table') {
    type = 'minecraft:crafting_table';
    container = new ContainerWindow(game, 7, type, 'Crafting', 10, 0);
  } else if (kind === 'furnace' || kind === 'blast_furnace' || kind === 'smoker') {
    type = 'minecraft:' + kind;
    container = new ContainerWindow(game, 7, type, 'Furnace', 3, 0);
  } else if (kind === 'stonecutter') {
    type = 'minecraft:stonecutter';
    container = new ContainerWindow(game, 7, type, 'Stonecutter', 2, 0);
  } else if (kind === 'smithing') {
    type = 'minecraft:smithing';
    container = new ContainerWindow(game, 7, type, 'Smithing Table', 4, 0);
  }
  const selected = [];
  const screen = { game, container, inv, selected };
  screen.selectRecipe = (index) => {
    selected.push(index);
    if (typeof container.selectStonecutterRecipe === 'function') return container.selectStonecutterRecipe(index);
    return true;
  };
  if (opts.noContextMethod) {
    // fallback mapping in getRecipeBookContext is tested by leaving the method off
  } else if (kind === 'inventory') {
    screen.recipeBookContext = () => ({ kind: 'inventory', gridSize: 2, gridSlots: [1, 2, 3, 4], playerSlots: range(9, 45), outputSlot: 0 });
  } else if (kind === 'crafting_table') {
    screen.recipeBookContext = () => ({ kind: 'crafting_table', gridSize: 3, gridSlots: range(1, 10), playerSlots: range(10, 46), outputSlot: 0 });
  } else if (kind === 'furnace' || kind === 'blast_furnace' || kind === 'smoker') {
    screen.recipeBookContext = () => ({ kind, inputSlots: [0], outputSlot: 2, playerSlots: range(3, 39) });
  } else if (kind === 'stonecutter') {
    screen.recipeBookContext = () => ({
      kind: 'stonecutter', inputSlots: [0], outputSlot: 1, playerSlots: range(2, 38),
      selectRecipe: (index) => screen.selectRecipe(index),
    });
  } else if (kind === 'smithing') {
    screen.recipeBookContext = () => ({ kind: 'smithing', inputSlots: [0, 1, 2], outputSlot: 3, playerSlots: range(4, 40) });
  }
  return screen;
}

// ---- 2x2 inventory: shaped recipe with a tag ingredient ---------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'stick');
  ok('stick recipe entry found', !!entry);
  screen.inv.main[0] = item(2452, 2); // planks tag (oak planks)
  const ctx = getRecipeBookContext(screen);
  ok('inventory context is 2x2', ctx.kind === 'inventory' && ctx.gridSize === 2 && ctx.gridSlots.length === 4);
  ok('stick is applicable on 2x2 inventory', canApplyRecipe(entry, ctx).ok);
  ok('inventory stacks reads the 36 player slots', getInventoryStacks(screen).length === 1);
  ok('inventory stacks fallback accepts the game object', getInventoryStacks(screen.game).length === 1);
  const res = applyRecipe(screen, entry);
  ok('stick fills the 2x2 grid', res.applied && !res.ghost, JSON.stringify(res));
  ok('stick grid cells are row-major top-left', screen.container.get(1)?.id === 2452 && screen.container.get(3)?.id === 2452 &&
    !screen.container.get(2) && !screen.container.get(4));
  ok('stick output is four sticks', screen.container.get(0)?.id === 280 && screen.container.get(0)?.count === 4);
  ok('stick ingredients left the player inventory', !screen.inv.main[0]);
  ok('stick action leaves no cursor stack', screen.inv.cursor === null);
}

// ---- 2x2 inventory: shapeless recipe with a tag ingredient ------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'oak_planks');
  ok('oak_planks recipe entry found', !!entry);
  screen.inv.main[0] = item(2481, 1); // log tag member
  const res = applyRecipe(screen, entry);
  ok('shapeless tag recipe fills the grid', res.applied && !res.ghost, JSON.stringify(res));
  ok('shapeless ingredient sits in the first grid slot', screen.container.get(1)?.id === 2481);
  ok('shapeless output is oak planks', screen.container.get(0)?.id === 2452 && screen.container.get(0)?.count === 4);
}

// ---- 3x3 recipe blocked on the 2x2 screen, filled on a crafting table -------
{
  const entry = entryById('crafting', 'acacia_boat');
  ok('acacia_boat recipe entry found', !!entry);
  const invScreen = makeScreen('inventory');
  invScreen.inv.main[0] = item(2456, 5);
  const blocked = canApplyRecipe(entry, getRecipeBookContext(invScreen));
  ok('3x2 recipe is blocked on the inventory grid', !blocked.ok && /3x3/.test(blocked.reason), JSON.stringify(blocked));
  const ghost = applyRecipe(invScreen, entry);
  ok('blocked 3x3 recipe is a ghost on inventory', !ghost.applied && ghost.ghost, JSON.stringify(ghost));
  ok('ghost leaves the inventory untouched', invScreen.inv.main[0]?.count === 5 && !invScreen.container.get(1));

  const table = makeScreen('crafting_table');
  table.inv.main[0] = item(2456, 5);
  const ctx = getRecipeBookContext(table);
  ok('crafting table context is 3x3', ctx.kind === 'crafting_table' && ctx.gridSlots.length === 9);
  ok('acacia_boat is applicable on crafting table', canApplyRecipe(entry, ctx).ok);
  const res = applyRecipe(table, entry);
  ok('acacia_boat fills the 3x3 grid', res.applied && !res.ghost, JSON.stringify(res));
  ok('acacia_boat grid matches the pattern', table.container.get(1)?.id === 2456 && table.container.get(3)?.id === 2456 &&
    table.container.get(4)?.id === 2456 && table.container.get(5)?.id === 2456 && table.container.get(6)?.id === 2456 &&
    !table.container.get(2) && !table.container.get(7) && !table.container.get(8) && !table.container.get(9));
  ok('acacia_boat output appears', table.container.get(0)?.id === 6026 && table.container.get(0)?.count === 1);
  ok('acacia_boat used all five planks', !table.inv.main[0]);
}

// ---- ghost when ingredients are missing -------------------------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'stick');
  screen.inv.main[0] = item(2452, 1);
  const detail = ghostDetails(entry, getInventoryStacks(screen), screen.game);
  ok('ghostDetails marks missing ingredients', detail.ghost && !detail.craftable && /Missing/.test(detail.message), JSON.stringify(detail));
  ok('ghostDetails names the missing item', /Planks/i.test(detail.message), detail.message);
  const res = applyRecipe(screen, entry);
  ok('applyRecipe returns a ghost without mutating', !res.applied && res.ghost && /Missing/.test(res.message || res.reason), JSON.stringify(res));
  ok('ghost keeps the one plank and empty grid', screen.inv.main[0]?.count === 1 && !screen.container.get(1) && !screen.container.get(3));
  const ready = ghostDetails(entry, [item(2452, 2)], screen.game);
  ok('ghostDetails is ready when ingredients exist', !ready.ghost && ready.craftable && ready.message === '');
}

// ---- existing grid items are returned, not overwritten ---------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'stick');
  screen.inv.main[0] = item(2452, 2);
  screen.container.put(1, item(264, 3)); // unrelated stack sitting in the grid
  const res = applyRecipe(screen, entry);
  ok('recipe still fills when the grid was occupied', res.applied && !res.ghost, JSON.stringify(res));
  ok('old grid stack returns to the player inventory', sumId(screen.inv.main, 264) === 3);
  ok('new recipe grid is correct', screen.container.get(1)?.id === 2452 && screen.container.get(3)?.id === 2452 && !screen.container.get(2));
  ok('old grid stack is not in the crafting grid', sumId(screen.container.container || screen.container.craft || [], 264) === 0);
}

// ---- an item on the cursor blocks the fill ---------------------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'stick');
  screen.inv.main[0] = item(2452, 2);
  screen.inv.cursor = item(1, 1);
  const res = applyRecipe(screen, entry);
  ok('cursor stack blocks the recipe action', !res.applied && res.ghost && /Put down/.test(res.reason || res.message), JSON.stringify(res));
  ok('blocked action leaves grid empty and plank untouched', !screen.container.get(1) && screen.inv.main[0]?.count === 2 && screen.inv.cursor?.id === 1);
}

// ---- fallback context when recipeBookContext is absent ---------------------
{
  const table = makeScreen('crafting_table', { noContextMethod: true });
  const ctx = getRecipeBookContext(table);
  ok('fallback maps crafting_table to a 3x3 context', ctx.kind === 'crafting_table' && ctx.gridSize === 3 && ctx.gridSlots.length === 9);
  const inv = makeScreen('inventory', { noContextMethod: true });
  const ictx = getRecipeBookContext(inv);
  ok('fallback maps window 0 to the 2x2 inventory', ictx.kind === 'inventory' && ictx.gridSize === 2);
}

// ---- cooking stations -------------------------------------------------------
{
  const smelt = entryById('cooking', 'baked_potato');
  ok('smelting recipe entry found', !!smelt);
  const furnace = makeScreen('furnace');
  furnace.inv.main[0] = item(392, 2);
  const blast = makeScreen('blast_furnace');
  blast.inv.main[0] = item(392, 2);
  const table = makeScreen('crafting_table');
  ok('smelting requires a furnace', !canApplyRecipe(smelt, getRecipeBookContext(table)).ok &&
    /Furnace/.test(canApplyRecipe(smelt, getRecipeBookContext(table)).reason));
  ok('smelting is rejected on a blast furnace', !canApplyRecipe(smelt, getRecipeBookContext(blast)).ok);
  const res = applyRecipe(furnace, smelt);
  ok('smelting fills the furnace input', res.applied && furnace.container.get(0)?.id === 392 && furnace.container.get(0)?.count === 1);
  ok('smelting leaves one potato in the inventory', furnace.inv.main[0]?.count === 1);
  ok('smelting ghost on a blast furnace changes no slot', applyRecipe(blast, smelt).ghost && !blast.container.get(0));
  const smoke = entryById('cooking', 'baked_potato_from_smoking');
  const smoker = makeScreen('smoker');
  smoker.inv.main[0] = item(392, 1);
  ok('smoking recipe applies only on a smoker', canApplyRecipe(smoke, getRecipeBookContext(smoker)).ok &&
    !canApplyRecipe(smoke, getRecipeBookContext(makeScreen('furnace'))).ok);
  const smokeRes = applyRecipe(smoker, smoke);
  ok('smoking fills the smoker input', smokeRes.applied && smoker.container.get(0)?.id === 392);
  const blastEntry = entryById('cooking', 'coal_from_blasting_coal_ore');
  const bscreen = makeScreen('blast_furnace');
  bscreen.inv.main[0] = item(16, 1);
  const bres = applyRecipe(bscreen, blastEntry);
  ok('blasting fills the blast furnace input', bres.applied && bscreen.container.get(0)?.id === 16);
  const camp = entryById('cooking', cooking263.campfire[0].id);
  const f2 = makeScreen('furnace');
  const campCompat = canApplyRecipe(camp, getRecipeBookContext(f2));
  ok('campfire recipe is a ghost without a campfire station', !campCompat.ok && /campfire/i.test(campCompat.reason), JSON.stringify(campCompat));
}

// ---- stonecutter ------------------------------------------------------------
{
  const entry = entryById('stonecutting', 'andesite_slab_from_andesite_stonecutting');
  ok('stonecutting recipe entry found', !!entry);
  const table = makeScreen('crafting_table');
  ok('stonecutting requires a stonecutter', !canApplyRecipe(entry, getRecipeBookContext(table)).ok &&
    /Stonecutter/.test(canApplyRecipe(entry, getRecipeBookContext(table)).reason));
  const screen = makeScreen('stonecutter');
  screen.inv.main[0] = item(2447, 3);
  const res = applyRecipe(screen, entry);
  ok('stonecutting fills its input slot', res.applied && screen.container.get(0)?.id === 2447 && screen.container.get(0)?.count === 1);
  ok('stonecutting selects the matching recipe index', screen.selected.length === 1 && Number.isInteger(screen.selected[0]) && screen.selected[0] >= 0);
  const list = stonecutterRecipesFor(screen.container.get(0), screen.game);
  ok('selected stonecutter index points at the recipe', list[screen.selected[0]]?.id === 'andesite_slab_from_andesite_stonecutting');
  ok('stonecutter output is the recipe result', screen.container.get(1)?.id === 3092 && screen.container.get(1)?.count === 2);
  ok('stonecutter leaves two andesite in the inventory', screen.inv.main[0]?.count === 2);
  const missing = makeScreen('stonecutter');
  missing.inv.main[0] = item(2447, 0);
  const ghost = applyRecipe(missing, entry);
  ok('stonecutter ghost leaves input empty', ghost.ghost && !missing.container.get(0) && missing.selected.length === 0);
}

// ---- smithing transform and trim -------------------------------------------
{
  const transform = entryById('smithing', 'netherite_axe_smithing');
  ok('smithing transform entry found', !!transform);
  const furnace = makeScreen('furnace');
  ok('smithing requires a smithing table', !canApplyRecipe(transform, getRecipeBookContext(furnace)).ok &&
    /Smithing Table/.test(canApplyRecipe(transform, getRecipeBookContext(furnace)).reason));
  const screen = makeScreen('smithing');
  screen.inv.main[0] = item(6325, 1); // template
  screen.inv.main[1] = item(279, 1); // diamond axe
  screen.inv.main[2] = item(713, 1); // netherite ingot
  const res = applyRecipe(screen, transform);
  ok('smithing transform fills template/base/addition', res.applied &&
    screen.container.get(0)?.id === 6325 && screen.container.get(1)?.id === 279 && screen.container.get(2)?.id === 713);
  ok('smithing transform output appears', screen.container.get(3)?.id === 6058 && screen.container.get(3)?.count === 1);
  ok('smithing transform consumes all three inputs', !screen.inv.main[0] && !screen.inv.main[1] && !screen.inv.main[2]);

  const trim = entryById('smithing', 'bolt_armor_trim_smithing_template_smithing_trim');
  ok('smithing trim entry found', !!trim);
  const t = makeScreen('smithing');
  t.inv.main[0] = item(6343, 1); // bolt template
  t.inv.main[1] = item(301, 1); // a valid base armor (tag)
  t.inv.main[2] = item(264, 1); // a valid addition (tag)
  const tres = applyRecipe(t, trim);
  ok('smithing trim fills all three slots', tres.applied &&
    t.container.get(0)?.id === 6343 && t.container.get(1)?.id === 301 && t.container.get(2)?.id === 264);
  ok('smithing trim preview keeps the base item', t.container.get(3)?.id === 301 && t.container.get(3)?.count === 1);
}

// ---- missing station / bad input safety ------------------------------------
{
  const screen = makeScreen('inventory');
  const entry = entryById('crafting', 'acacia_boat');
  const res = applyRecipe(screen, null);
  ok('null entry is a safe ghost', !res.applied && res.ghost);
  ok('no-data screen yields an unsupported context', getRecipeBookContext({ container: { type: 'minecraft:chest', windowId: 3, get() { return null; } } }).kind === 'unsupported');
  ok('crafting recipe on a chest is rejected', !canApplyRecipe(entry, { kind: 'chest' }).ok);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
