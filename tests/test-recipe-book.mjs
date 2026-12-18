// 26.3 recipe book integration checks: real data, real screens/containers,
// real RecipeBookUI with a stubbed canvas Gui and ItemRenderer.
// Run: node tests/test-recipe-book.mjs
import fs from 'node:fs';
import { initRecipes, initRecipes263 } from '../app/js/game/crafting.js';
import { ContainerWindow, Inventory, stonecutterRecipesFor } from '../app/js/game/container.js';
import {
  InventoryScreen,
  CreativeScreen,
  openContainerScreen,
} from '../app/js/gui/screens/containers.js';
import { buildRecipeBook, analyzeCraftability } from '../app/js/game/recipe-book.js';
import {
  RECIPE_BOOK_CATEGORIES,
  TOUCH_CLOSE_RECT,
  computeRecipeBookButton,
  computeRecipeBookLayout,
  pointIn,
} from '../app/js/gui/recipe-book-layout.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';
import { TouchControls } from '../app/js/game/touch.js';

const root = new URL('../', import.meta.url);
const load = (p) => JSON.parse(fs.readFileSync(new URL(p, root), 'utf8'));
const recipes263 = load('app/data/recipes263.json');
const cooking263 = load('app/data/cooking263.json');
const stonecutting263 = load('app/data/stonecutting263.json');
const smithing263 = load('app/data/smithing263.json');
const brewing263 = load('app/data/brewing263.json');
const recipes = load('app/data/recipes.json');
const itemsJson = load('app/data/items.json');
initRecipes(recipes);
initRecipes263(recipes263);

const itemById = new Map(itemsJson.map((row) => [row.id, row]));
const names = new Map();
for (const row of itemsJson) {
  names.set(row.id, row.displayName || row.name || ('Item ' + row.id));
  for (const v of row.variations || []) if (v.metadata === 0 && v.displayName) names.set(row.id, v.displayName);
}
const nameFor = (stack) => {
  if (stack === null || stack === undefined) return '';
  if (typeof stack === 'number') return names.get(stack) || ('Item ' + stack);
  return names.get(stack.id) || (itemById.get(stack.id)?.name ? `Item ${stack.id}` : `Item ${stack.id}`);
};
const data = { recipes263, cooking263, stonecutting263, smithing263, brewing263, creative: { tabs: [] } };
const book = buildRecipeBook(data, { nameFor });
const allEntries = book.entries;
const entryBy = (category, id) => allEntries.find((e) => {
  if (e.category !== category) return false;
  const raw = e.recipe || {};
  const eid = String(raw.id || e.id || '');
  return eid === id || eid.endsWith(':' + id) || e.key === `${category}:${id}`;
});
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};

// ---------------------------------------------------------------- stubs
function makeGui(width = 512, height = 346, scale = 2) {
  const texts = [];
  const draws = [];
  const gui = {
    width, height, scale, texts, draws, rects: 0,
    font: {
      width(s) { return String(s).length * 6; },
      trimToWidth(s, w) {
        const max = Math.max(0, Math.floor((w || 0) / 6));
        return String(s).slice(0, max);
      },
    },
    rect() { gui.rects++; },
    gradient() {},
    blit() {},
    worldBackground() {},
    tooltip() {},
    button() {},
    pushMatrix() {},
    popMatrix() {},
    translate() {},
    setBlend() {},
    clearScissor() {},
    scissor() {},
    text(s, x, y, color, shadow) { texts.push({ text: String(s), x, y, color, shadow }); },
    textCentered(s, x, y, color, shadow) { texts.push({ text: String(s), x, y, color, shadow, centered: true }); },
    textWidth(s) { return String(s).length * 6; },
  };
  return gui;
}

function makeGame(opts = {}) {
  const gui = makeGui(opts.width || 512, opts.height || 346, opts.scale || 2);
  const draws = [];
  const sent = [];
  const sounds = [];
  const game = {
    gui,
    assets: {
      data,
      translate: (k) => (k === 'container.crafting' ? 'Crafting' : String(k || '')),
      atlas: { entries: new Map() },
    },
    items: {
      maxStack: () => 64,
      maxDurability: () => 0,
      displayName: (stack) => nameFor(stack),
      tooltip: (stack) => [nameFor(stack)],
      def: (id) => itemById.get(id) || null,
    },
    itemRenderer: {
      drawItem(guiArg, stack, x, y, overlay) {
        if (!stack) return;
        draws.push({ id: stack.id, count: stack.count, damage: stack.damage, x, y, overlay: !!overlay });
      },
      drawSprite() {},
    },
    entityRenderer: { drawPlayerInGui() {} },
    player: { creative: false },
    effects: new Set(),
    heldSlot: 0,
    partial: 0,
    inWorld: false,
    sound: { playUi(name, vol) { sounds.push(name); } },
    send(p) { sent.push(p); },
    settings: {
      touchscreen: !!opts.touch,
      advancedItemTooltips: false,
      keys: { ...DEFAULT_KEYS },
    },
    touch: { active: !!opts.touch },
    touchMode() { return !!game.touch.active; },
    screens: {
      current: null,
      opened: [],
      open(s) { this.current = s; this.opened.push(s); },
      close() {},
    },
    draws, sent, sounds,
  };
  game.inventory = new Inventory(game);
  return game;
}

function initScreen(game, screen) {
  game.screens.current = screen;
  screen.init();
  return screen;
}

function render(screen, mx = -1000, my = -1000) {
  screen.render(screen.game.gui, mx, my, 0);
}
const rbOf = (screen) => screen._ensureRecipeBook();
const center = (r) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
function clickRect(screen, r, button = 0) {
  if (!r) return false;
  const c = center(r);
  return screen.mouseDown(c.x, c.y, button, {});
}
function layoutOf(screen) {
  return computeRecipeBookLayout({
    width: screen.width,
    height: screen.height,
    guiLeft: screen.guiLeft,
    guiTop: screen.guiTop,
    xSize: screen.xSize,
    ySize: screen.ySize,
    touch: !!screen.game.touchMode(),
    keypadOpen: !!rbOf(screen).keypadOpen,
  });
}
function openBook(screen) {
  const rb = rbOf(screen);
  rb.openBook();
  render(screen);
  return rb;
}
function stockFor(screen, entry) {
  const inv = screen.inv;
  let slot = 0;
  for (const req of entry.requirements || []) {
    if (slot >= 36) break;
    inv.main[slot++] = item(req.ids[0], 1, req.meta >= 0 ? req.meta : 0);
  }
  if (screen.container !== inv) screen.container._buildSlots?.();
}
function showEntry(screen, entry) {
  const rb = rbOf(screen);
  render(screen);
  let idx = rb.filtered.findIndex((e) => e.key === entry.key);
  if (idx < 0) {
    // Clear a query that hides the wanted entry, then render again.
    rb.searchField.setText('');
    render(screen);
    idx = rb.filtered.findIndex((e) => e.key === entry.key);
  }
  if (idx < 0) return false;
  const per = Math.max(1, rb._lastPageSize);
  rb.page = Math.floor(idx / per);
  render(screen);
  const row = rb._layout.rows[idx - rb.page * per];
  if (!row) return false;
  clickRect(screen, row);
  return true;
}
function tabRect(screen, id) {
  render(screen);
  return rbOf(screen)._layout.tabs.find((t) => t.id === id);
}
function openStation(game, type, size, title) {
  const win = new ContainerWindow(game, 7, type, title, size, 0);
  let captured = null;
  game.screens.open = (s) => { captured = s; game.screens.current = s; };
  openContainerScreen(game, win);
  return initScreen(game, captured);
}

// ---------------------------------------------------------------- defaults / button / keys
{
  ok('default key binding opens the recipe book on R', DEFAULT_KEYS.recipeBook === 'KeyR');
  const touchFake = { active: true, game: { inWorld: true, dead: false, screens: { current: { recipeBook: { isOpen: true } } } } };
  ok('global touch close X hides while the recipe book is open', TouchControls.prototype.closeVisible.call(touchFake) === false);
  touchFake.game.screens.current.recipeBook.isOpen = false;
  ok('global touch close X returns after the book closes', TouchControls.prototype.closeVisible.call(touchFake) === true);
  const game = makeGame();
  const screen = initScreen(game, new InventoryScreen(game));
  render(screen);
  const rb = rbOf(screen);
  ok('inventory creates the recipe book UI', !!rb && rb.isOpen === false);
  ok('closed inventory draws the Recipe Book button', game.gui.texts.some((t) => /Recipe Book/i.test(t.text)));
  const before = game.gui.texts.length;
  const button = rb._buttonRect();
  ok('recipe book button fits its GUI area', button.w >= 84 && button.h >= 18 && pointIn(button, center(button).x, center(button).y));
  clickRect(screen, button);
  ok('tapping the recipe book button opens the book', rb.isOpen === true);
  ok('opening plays a UI sound', game.sounds.length > 0);
  // R closes when search is not focused.
  screen.key({ code: 'KeyR', down: true });
  ok('R closes the open recipe book', rb.isOpen === false);
  // R opens when closed.
  screen.key({ code: 'KeyR', down: true });
  ok('R opens the recipe book from the inventory', rb.isOpen === true);
  // Escape closes only the book, not the container screen.
  render(screen);
  screen.key({ code: 'Escape', down: true });
  ok('Escape closes the recipe book', rb.isOpen === false);
  ok('Escape does not close the inventory screen', game.screens.current === screen && game.sent.length === 0);
  // R typed into search must not close the book.
  rb.openBook();
  render(screen);
  const search = rb._layout.search;
  clickRect(screen, search);
  ok('clicking search focuses the search box', rb.searchField.focused === true);
  screen.key({ code: 'KeyR', down: true });
  ok('typing R in search keeps the book open', rb.isOpen === true);
  screen.char('r');
  ok('char R reaches the search box', rb.searchField.text === 'r');
  render(screen);
  ok('after typing R the panel still renders', rb.isOpen && rb._layout.panel.w > 0);
  ok('button was visible before opening', before > 0);
}

// ---------------------------------------------------------------- tabs / counts
{
  const game = makeGame();
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  ok('index has the five required categories', RECIPE_BOOK_CATEGORIES.map((c) => c.id).join(',') === 'crafting,cooking,stonecutting,smithing,brewing');
  ok('category counts are 1266/116/351/30/279',
    rb.index.categoryCounts.crafting === 1266 && rb.index.categoryCounts.cooking === 116 &&
    rb.index.categoryCounts.stonecutting === 351 && rb.index.categoryCounts.smithing === 30 &&
    rb.index.categoryCounts.brewing === 279);
  ok('five visible tabs exist in layout', rb._layout.tabs.length === 5 && rb._layout.tabs.every((t) => t.w > 0 && t.h >= 18));
  ok('crafting tab starts with 1266 recipes', rb.category === 'crafting' && rb.filtered.length === 1266);
  ok('pager draws the full page count, not a clipped label',
    game.gui.texts.some((t) => t.text === 'Page 1/116') && rb._layout.pageLabel.w >= 72, String(rb._layout.pageLabel.w));
  clickRect(screen, tabRect(screen, 'cooking'));
  ok('cooking tab selects 116 recipes', rb.category === 'cooking' && rb.filtered.length === 116);
  const cookStations = new Set(rb.filtered.map((e) => e.station));
  ok('cooking tab includes smelting, blasting, smoking and campfire',
    cookStations.has('furnace') && cookStations.has('blast_furnace') && cookStations.has('smoker') && cookStations.has('campfire'));
  clickRect(screen, tabRect(screen, 'stonecutting'));
  ok('stonecutting tab selects 351 recipes', rb.category === 'stonecutting' && rb.filtered.length === 351);
  clickRect(screen, tabRect(screen, 'smithing'));
  ok('smithing tab selects 30 recipes', rb.category === 'smithing' && rb.filtered.length === 30);
  const subs = new Set(rb.filtered.map((e) => e.subtitle));
  ok('smithing tab includes transforms and trims', subs.has('Transform') && subs.has('Trim'));
  clickRect(screen, tabRect(screen, 'brewing'));
  ok('brewing tab selects 279 recipes', rb.category === 'brewing' && rb.filtered.length === 279, `${rb.category}:${rb.filtered.length}`);
  clickRect(screen, tabRect(screen, 'crafting'));
  ok('crafting tab returns to 1266 recipes', rb.category === 'crafting' && rb.filtered.length === 1266);
}

// ---------------------------------------------------------------- rows: names, icons, states
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:crafting_table', 10, 'Crafting');
  const rb = openBook(screen);
  const acacia = entryBy('crafting', 'acacia_boat');
  stockFor(screen, acacia);
  rb.searchField.setText('acacia boat');
  render(screen);
  const row = rb._layout.rows[0];
  ok('acacia boat row is on screen', !!row && rb.filtered[0]?.key === acacia.key);
  const iconDraw = game.draws.find((d) => d.id === acacia.result.id);
  ok('row draws the 26.3 result icon', !!iconDraw);
  const display = nameFor(acacia.result);
  ok('row shows the 26.3 display name', display.length > 0 && game.gui.texts.some((t) => t.text.includes(display)), display);
  ok('craftable row shows Craft state', game.gui.texts.some((t) => t.text === 'Craft'));
  ok('acacia boat is a new-style 26.3 item result', acacia.result.id >= 6000, String(acacia.result.id));
  // The same 3x2 recipe on the 2x2 inventory is a station ghost even with stock.
  const game2x2 = makeGame();
  const screen2x2 = initScreen(game2x2, new InventoryScreen(game2x2));
  const rb2x2 = openBook(screen2x2);
  stockFor(screen2x2, acacia);
  rb2x2.searchField.setText('acacia boat');
  render(screen2x2);
  ok('3x2 recipe on 2x2 inventory shows Ghost state', rb2x2._isCraftable(acacia) === false &&
    game2x2.gui.texts.some((t) => t.text === 'Ghost'));
  ok('3x2 ghost row still uses the 26.3 icon and name', game2x2.draws.some((d) => d.id === acacia.result.id) &&
    game2x2.gui.texts.some((t) => t.text.includes(display)));
  // A recipe with no stock is a ghost row.
  const game2 = makeGame();
  const screen2 = initScreen(game2, new InventoryScreen(game2));
  const rb2 = openBook(screen2);
  rb2.searchField.setText('acacia boat');
  render(screen2);
  ok('missing recipe row shows Ghost state', game2.gui.texts.some((t) => t.text === 'Ghost'));
  ok('ghost row still uses the 26.3 result icon', game2.draws.some((d) => d.id === acacia.result.id));
  ok('ghost row shows its 26.3 name', game2.gui.texts.some((t) => t.text.includes(nameFor(acacia.result))));
}

// ---------------------------------------------------------------- search / clear / craftable-only
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:crafting_table', 10, 'Crafting');
  const rb = openBook(screen);
  clickRect(screen, rb._layout.search);
  for (const ch of 'acacia boat') screen.char(ch);
  ok('typing adds text to the search box', rb.searchField.text === 'acacia boat', rb.searchField.text);
  render(screen);
  ok('search filters by 26.3 item name', rb.filtered.length >= 1 && rb.filtered.every((e) => (e.title || '').toLowerCase().includes('acacia boat') || (e.id || '').toLowerCase().includes('acacia')));
  ok('search finds the acacia boat recipe', rb.filtered.some((e) => e.key === entryBy('crafting', 'acacia_boat').key));
  clickRect(screen, rb._layout.clearSearch);
  ok('clear button clears the search text', rb.searchField.text === '');
  ok('clearing search restores the full category', rb.filtered.length === 1266);
  // Craftable-only toggle with real stock.
  const acacia = entryBy('crafting', 'acacia_boat');
  stockFor(screen, acacia);
  rb.searchField.setText('acacia boat');
  render(screen);
  clickRect(screen, rb._layout.craftableToggle);
  ok('craftable-only toggle turns on', rb.craftableOnly === true);
  ok('craftable-only keeps the stocked recipe', rb.filtered.length === 1 && rb.filtered[0].key === acacia.key);
  rb.searchField.setText('');
  render(screen);
  const craftableAll = rb.filtered.length;
  ok('craftable-only filters the full list', craftableAll > 0 && craftableAll < 1266, String(craftableAll));
  ok('every craftable-only row is actually craftable', rb.filtered.every((e) => analyzeCraftability(e, screen.inv.main).craftable));
  clickRect(screen, rb._layout.craftableToggle);
  ok('craftable-only toggle turns off', rb.craftableOnly === false && rb.filtered.length === 1266);
}

// ---------------------------------------------------------------- crafting grid: inventory 2x2
{
  const game = makeGame();
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  const stick = entryBy('crafting', 'stick');
  stockFor(screen, stick);
  ok('craftable stick recipe is found in the list', showEntry(screen, stick));
  ok('2x2 recipe fills the inventory crafting grid', screen.container.get(1) && screen.container.get(3) &&
    !screen.container.get(2) && !screen.container.get(4), JSON.stringify({ s1: screen.container.get(1), s3: screen.container.get(3) }));
  ok('2x2 grid shows the stick result', screen.container.get(0)?.id === 280 && screen.container.get(0)?.count === 4);
  ok('2x2 fill reports status', /Filled crafting grid/i.test(rb.status), rb.status);
  render(screen);
  ok('2x2 filled recipe stays Craft while its items are in the grid', rb._isCraftable(stick) === true);
  rb.craftableOnly = true;
  rb.searchField.setText('stick');
  render(screen);
  ok('craftable-only keeps the filled recipe while its grid holds the items', rb.filtered.some((e) => e.key === stick.key));
  // Existing grid items are returned, not lost.
  const game2 = makeGame();
  const screen2 = initScreen(game2, new InventoryScreen(game2));
  const rb2 = openBook(screen2);
  stockFor(screen2, stick);
  screen2.container.put(1, item(264, 3));
  ok('existing grid item recipe click succeeds', showEntry(screen2, stick));
  ok('old grid stack returned to the player', screen2.inv.main.some((s) => s && s.id === 264 && s.count === 3));
  ok('new grid recipe is correct after returning old items', screen2.container.get(1)?.id === stick.requirements[0].ids[0] && screen2.container.get(3)?.id === stick.requirements[0].ids[0]);
  // Ghost when ingredients are missing.
  const game3 = makeGame();
  const screen3 = initScreen(game3, new InventoryScreen(game3));
  const rb3 = openBook(screen3);
  const boat = entryBy('crafting', 'acacia_boat');
  // Boat exists in crafting tab; search it so the row is on page 0.
  rb3.searchField.setText('acacia boat');
  ok('ghost recipe row can be tapped', showEntry(screen3, boat));
  ok('ghost click leaves the grid empty', !screen3.container.get(1) && !screen3.container.get(2) && !screen3.container.get(3) && !screen3.container.get(4));
  ok('ghost click shows a Ghost status', /^Ghost/i.test(rb3.status), rb3.status);
  // 3x3 recipe with ingredients on 2x2 is a station ghost, not a fill.
  const game4 = makeGame();
  const screen4 = initScreen(game4, new InventoryScreen(game4));
  const rb4 = openBook(screen4);
  stockFor(screen4, boat);
  rb4.searchField.setText('acacia boat');
  ok('3x3 recipe row can be tapped on 2x2', showEntry(screen4, boat));
  ok('3x3 recipe on 2x2 does not fill the grid', !screen4.container.get(1) && !screen4.container.get(2));
  ok('3x3 recipe on 2x2 says it needs a crafting table', /3x3|crafting table/i.test(rb4.status), rb4.status);
}

// ---------------------------------------------------------------- crafting table 3x3
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:crafting_table', 10, 'Crafting');
  const rb = openBook(screen);
  const boat = entryBy('crafting', 'acacia_boat');
  stockFor(screen, boat);
  rb.searchField.setText('acacia boat');
  ok('crafting table recipe row can be tapped', showEntry(screen, boat));
  const grid = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => screen.container.get(s));
  ok('3x2 acacia boat fills the 3x3 crafting table grid',
    grid[0] && !grid[1] && grid[2] && grid[3] && grid[4] && grid[5] && !grid[6] && !grid[7] && !grid[8],
    JSON.stringify(grid.map((s) => (s ? s.id : null))));
  ok('crafting table output is the boat', screen.container.get(0)?.id === boat.result.id);
}

// ---------------------------------------------------------------- cooking stations
{
  const potatoId = 392;
  // Furnace accepts smelting.
  const game = makeGame();
  const screen = openStation(game, 'minecraft:furnace', 3, 'Furnace');
  ok('furnace screen enables the recipe book', screen.recipeBookEnabled() === true && !!rbOf(screen));
  const rb = openBook(screen);
  ok('furnace opens the book on the cooking tab', rb.category === 'cooking', rb.category);
  const smelt = entryBy('cooking', 'baked_potato');
  stockFor(screen, smelt);
  ok('smelting recipe row can be tapped on a furnace', showEntry(screen, smelt));
  ok('furnace input gets the smelting ingredient', screen.container.get(0)?.id === potatoId && screen.container.get(0)?.count === 1);
  ok('furnace fill reports status', /furnace/i.test(rb.status), rb.status);
  // Furnace rejects blasting.
  const blastEntry = entryBy('cooking', 'coal_from_blasting_coal_ore');
  stockFor(screen, blastEntry);
  ok('blasting recipe row on furnace is a ghost', showEntry(screen, blastEntry));
  ok('furnace does not take blasting input', !screen.container.get(0) || screen.container.get(0)?.id === potatoId);
  ok('furnace rejects blasting with a reason', /Ghost|Requires|missing/i.test(rb.status), rb.status);
  // Blast furnace accepts blasting.
  const game2 = makeGame();
  const bscreen = openStation(game2, 'minecraft:blast_furnace', 3, 'Blast Furnace');
  const brb = openBook(bscreen);
  stockFor(bscreen, blastEntry);
  ok('blasting recipe row can be tapped on a blast furnace', showEntry(bscreen, blastEntry));
  ok('blast furnace input gets the blasting ingredient', bscreen.container.get(0)?.id === blastEntry.requirements[0].ids[0]);
  ok('blast furnace reports its status', /blast furnace/i.test(brb.status), brb.status);
  // Smoker accepts smoking.
  const game3 = makeGame();
  const sscreen = openStation(game3, 'minecraft:smoker', 3, 'Smoker');
  const srb = openBook(sscreen);
  const smoke = entryBy('cooking', 'baked_potato_from_smoking');
  stockFor(sscreen, smoke);
  ok('smoking recipe row can be tapped on a smoker', showEntry(sscreen, smoke));
  ok('smoker input gets the smoking ingredient', sscreen.container.get(0)?.id === potatoId);
  // Campfire recipe is a ghost on a furnace.
  const camp = entryBy('cooking', 'baked_potato_from_campfire_cooking');
  ok('campfire recipe entry exists', !!camp && camp.station === 'campfire');
  const game4 = makeGame();
  const fscreen = openStation(game4, 'minecraft:furnace', 3, 'Furnace');
  const frb = openBook(fscreen);
  stockFor(fscreen, camp);
  ok('campfire recipe row on a furnace is a ghost', showEntry(fscreen, camp));
  ok('campfire recipe does not fill the furnace', !fscreen.container.get(0));
  ok('campfire ghost explains the station', /Ghost|campfire|furnace/i.test(frb.status), frb.status);
}

// ---------------------------------------------------------------- stonecutter + old UI
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:stonecutter', 2, 'Stonecutter');
  ok('stonecutter screen enables the recipe book', screen.recipeBookEnabled() === true);
  const rb = openBook(screen);
  ok('stonecutter opens the stonecutting tab', rb.category === 'stonecutting', rb.category);
  const entry = entryBy('stonecutting', 'andesite_slab_from_andesite_stonecutting');
  stockFor(screen, entry);
  ok('stonecutter recipe row can be tapped', showEntry(screen, entry));
  ok('stonecutter input receives the ingredient', screen.container.get(0)?.id === entry.requirements[0].ids[0]);
  const list = stonecutterRecipesFor(screen.container.get(0), game);
  ok('stonecutter selects the matching old-UI recipe index',
    Number.isInteger(screen.container.selectedRecipe) && list[screen.container.selectedRecipe]?.id === 'andesite_slab_from_andesite_stonecutting');
  ok('stonecutter output matches the recipe result', screen.container.get(1)?.id === entry.result.id);
  // Close the book and verify the old stonecutter grid and wheel still work.
  screen.key({ code: 'Escape', down: true });
  ok('closing the book leaves the stonecutter screen open', rb.isOpen === false && game.screens.current === screen);
  screen.container.setSlot(0, item(3416, 1)); // an ingredient with >16 stonecutting recipes
  screen.page = 0;
  // old grid tap selects index 0
  const gridX = screen.guiLeft + 52 + 8, gridY = screen.guiTop + 15 + 8;
  const selectedBefore = screen.container.selectedRecipe;
  const oldClick = screen.mouseDown(gridX, gridY, 0, {});
  ok('old stonecutter grid still accepts taps when the book is closed', oldClick !== false && screen.container.selectedRecipe === 0);
  screen.page = 0;
  screen.wheel(1);
  ok('old stonecutter wheel paging still works when the book is closed', screen.page === 1, String(screen.page));
  screen.wheel(-1);
  ok('old stonecutter wheel pages back', screen.page === 0 && selectedBefore !== undefined);
}

// ---------------------------------------------------------------- smithing
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:smithing', 4, 'Smithing Table');
  ok('smithing screen enables the recipe book', screen.recipeBookEnabled() === true);
  const rb = openBook(screen);
  ok('smithing opens the smithing tab', rb.category === 'smithing', rb.category);
  const transform = entryBy('smithing', 'netherite_axe_smithing');
  stockFor(screen, transform);
  ok('smithing transform row can be tapped', showEntry(screen, transform));
  ok('smithing fills all three input slots',
    screen.container.get(0)?.id === transform.requirements[0].ids[0] &&
    screen.container.get(1)?.id === transform.requirements[1].ids[0] &&
    screen.container.get(2)?.id === transform.requirements[2].ids[0]);
  ok('smithing shows the transform output', screen.container.get(3)?.id === transform.result.id);
  ok('smithing reports status', /smithing/i.test(rb.status), rb.status);
}

// ---------------------------------------------------------------- mobile touch layout + keypad + taps
{
  for (const [w, h] of [[390, 844], [320, 240]]) {
    const touch = true;
    const layout = computeRecipeBookLayout({ width: w, height: h, touch, keypadOpen: false });
    const label = `${w}x${h}`;
    ok(`${label} touch panel fits and avoids the top close strip`, layout.panel.x >= 0 && layout.panel.y >= 28 && layout.panel.x + layout.panel.w <= w && layout.panel.y + layout.panel.h <= h);
    ok(`${label} touch close target is large`, layout.close.w >= 44 && layout.close.h >= 30);
    ok(`${label} five touch tabs are large enough`, layout.tabs.length === 5 && layout.tabs.every((t) => t.w >= 44 && t.h >= 28));
    ok(`${label} search and clear targets are large enough`, layout.search.h >= 30 && layout.clearSearch.w >= 28 && layout.clearSearch.h >= 28);
    ok(`${label} craftable toggle and pager targets are large enough`, layout.craftableToggle.h >= 28 && layout.prev.w >= 36 && layout.prev.h >= 28 && layout.next.w >= 36 && layout.next.h >= 28);
    ok(`${label} touch rows are thumb-sized`, layout.rowHeight >= 30 && layout.rows.length >= 1 && layout.rows.every((r) => r.h >= 30));
    ok(`${label} touch controls never overlap the global close button`, ![layout.close, ...layout.tabs, layout.search, layout.clearSearch, layout.craftableToggle, layout.prev, layout.next, ...layout.rows].some((r) => intersects(r, TOUCH_CLOSE_RECT)));
    const btn = computeRecipeBookButton({ width: w, height: h, guiLeft: layout.panel.x, guiTop: 30, touch: true });
    ok(`${label} recipe book button is touch-sized and avoids the close button`, btn.w >= 72 && btn.h >= 30 && !intersects(btn, TOUCH_CLOSE_RECT));
    const keyLayout = computeRecipeBookLayout({ width: w, height: h, touch, keypadOpen: true });
    ok(`${label} keypad opens with 30 keys and large keys`, !!keyLayout.keypad && keyLayout.keypad.keys.length === 30 && keyLayout.keypad.keys.every((k) => k.w >= 24 && k.h >= 24));
    ok(`${label} keypad has all 26 letters plus Space/Back/Clear/Done`,
      keyLayout.keypad.keys.filter((k) => /^Key[A-Z]$/.test(k.code)).length === 26 &&
      ['Space', 'Backspace', 'Clear', 'Done'].every((c) => keyLayout.keypad.keys.some((k) => k.code === c)));
    ok(`${label} keypad stays clear of the global close rect`, keyLayout.keypad.keys.every((k) => !intersects(k, TOUCH_CLOSE_RECT)));
  }
  // Phone interaction: tap rows without mouseUp, keypad typing, pager.
  const game = makeGame({ width: 390, height: 844, scale: 1, touch: true });
  const screen = initScreen(game, new InventoryScreen(game));
  render(screen);
  ok('touch inventory button is visible and tappable', game.gui.texts.some((t) => /Recipe/i.test(t.text)) && rbOf(screen)._buttonRect().h >= 30);
  clickRect(screen, rbOf(screen)._buttonRect());
  const rb = rbOf(screen);
  ok('tap opens recipe book on touch', rb.isOpen === true);
  render(screen);
  ok('touch panel has the keypad toggle', !!rb._layout.keypadToggle && rb._layout.keypadToggle.w >= 40);
  // Search tap opens keypad.
  clickRect(screen, rb._layout.search);
  ok('tapping search on touch opens the on-screen keypad', rb.keypadOpen === true && rb.searchField.focused === true);
  render(screen);
  const kp = rb._layout.keypad;
  ok('keypad layout is present after tapping search', !!kp && kp.keys.length === 30);
  const key = (code) => kp.keys.find((k) => k.code === code);
  for (const ch of 'STICK') {
    clickRect(screen, key('Key' + ch));
  }
  ok('tapping keypad keys types into the search box', rb.searchField.text === 'stick', rb.searchField.text);
  render(screen);
  ok('keypad search filters the recipe list', rb.filtered.length > 0 && rb.filtered.some((e) => /stick/i.test((e.title || '') + ' ' + (e.id || ''))));
  // Back removes one character.
  clickRect(screen, key('Backspace'));
  ok('Backspace key removes the last search character', rb.searchField.text === 'stic', rb.searchField.text);
  // Clear empties search.
  clickRect(screen, key('Clear'));
  ok('Clear key empties the search', rb.searchField.text === '');
  // Done closes keypad.
  clickRect(screen, key('Done'));
  ok('Done key closes the keypad', rb.keypadOpen === false);
  render(screen);
  // Touch tap recipe row without mouseUp (stock stick recipe first).
  const stick = entryBy('crafting', 'stick');
  stockFor(screen, stick);
  rb.searchField.setText('stick');
  render(screen);
  render(screen); // re-render after inventory/re-render effects
  const idx = rb.filtered.findIndex((e) => e.key === stick.key);
  const per = Math.max(1, rb._lastPageSize);
  rb.page = Math.floor(idx / per);
  render(screen);
  const row = rb._layout.rows[idx - rb.page * per];
  ok('touch row is visible for the recipe', !!row && rb._layout.rowHeight >= 30);
  const tapHandled = screen.mouseDown(row.x + Math.floor(row.w / 2), row.y + Math.floor(row.h / 2), 0, {});
  ok('single touch tap on a recipe row applies without mouseUp or hover', tapHandled === true && screen.container.get(1)?.id === stick.requirements[0].ids[0] && screen.container.get(0)?.id === 280);
  // Pager buttons work on touch.
  rb.searchField.setText('');
  render(screen);
  const nextRect = rb._layout.next;
  const pageBefore = rb.page;
  clickRect(screen, nextRect);
  ok('touch Next button changes the page', rb.page === pageBefore + 1, `${pageBefore}->${rb.page}`);
  clickRect(screen, rb._layout.prev);
  ok('touch Prev button changes the page back', rb.page === pageBefore);
  // Close via the panel close button.
  render(screen);
  clickRect(screen, rb._layout.close);
  ok('tap panel close closes only the recipe book', rb.isOpen === false && game.screens.current === screen);
}

// ---------------------------------------------------------------- unsupported screens / wiring
{
  const game = makeGame();
  const creative = initScreen(game, new CreativeScreen(game));
  ok('creative inventory does not enable the recipe book', creative.recipeBookEnabled() === false && creative._ensureRecipeBook() === null);
  const chestGame = makeGame();
  const chest = openStation(chestGame, 'minecraft:chest', 27, 'Chest');
  ok('chest screen does not enable the recipe book', chest.recipeBookEnabled() === false && chest._ensureRecipeBook() === null);
  const anvilGame = makeGame();
  const anvil = openStation(anvilGame, 'minecraft:anvil', 3, 'Anvil');
  ok('anvil screen does not enable the recipe book', anvil.recipeBookEnabled() === false && anvil._ensureRecipeBook() === null);
  // Static wiring: containers.js routes button, panel, mouse and key methods.
  const src = fs.readFileSync(new URL('../app/js/gui/screens/containers.js', import.meta.url), 'utf8');
  ok('containers wiring uses RecipeBookUI button/panel/key/char/wheel hooks',
    /new RecipeBookUI\(this\)/.test(src) && /renderButton\(gui, mx, my\)/.test(src) &&
    /mouseDownButton\(mx, my\)/.test(src) && /rb\.key\(e\)/.test(src) &&
    /rb\.char\(c\)/.test(src) && /rb\.wheel\(d\)/.test(src) &&
    /recipeBook:\s*'KeyR'/.test(fs.readFileSync(new URL('../app/js/game/settings.js', import.meta.url), 'utf8')));
  ok('layout categories match the UI labels', RECIPE_BOOK_CATEGORIES.map((c) => c.id).join(',') === 'crafting,cooking,stonecutting,smithing,brewing');
}

function intersects(a, b) {
  if (!a || !b || a.w <= 0 || a.h <= 0 || b.w <= 0 || b.h <= 0) return false;
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
