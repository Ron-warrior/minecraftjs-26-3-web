// 26.3 recipe book brewing tab: 279 brewing entries, search, craftability,
// layout tab geometry, and the brewing stand screen opens the book on Brewing.
// Run: node tests/test-recipe-book-brewing263.mjs
import fs from 'node:fs';
import { ContainerWindow, Inventory } from '../app/js/game/container.js';
import {
  InventoryScreen,
  openContainerScreen,
} from '../app/js/gui/screens/containers.js';
import {
  buildRecipeBook, analyzeCraftability, filterEntries, compatibleStation,
} from '../app/js/game/recipe-book.js';
import {
  RECIPE_BOOK_CATEGORIES,
  computeRecipeBookLayout,
} from '../app/js/gui/recipe-book-layout.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const root = new URL('../', import.meta.url);
const load = (p) => JSON.parse(fs.readFileSync(new URL(p, root), 'utf8'));
const recipes263 = load('app/data/recipes263.json');
const cooking263 = load('app/data/cooking263.json');
const stonecutting263 = load('app/data/stonecutting263.json');
const smithing263 = load('app/data/smithing263.json');
const brewing263 = load('app/data/brewing263.json');
const itemsJson = load('app/data/items.json');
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
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const data = { recipes263, cooking263, stonecutting263, smithing263, brewing263, creative: { tabs: [] } };
const book = buildRecipeBook(data, { nameFor });
const brewingEntries = book.byCategory.brewing || [];

// ---- 1. index and entries ---------------------------------------------------
{
  ok('index has a brewing category', Array.isArray(book.byCategory.brewing));
  ok('brewing category has 279 entries', book.categoryCounts.brewing === 279 && brewingEntries.length === 279,
    String(book.categoryCounts.brewing));
  ok('all brewing entries are category brewing and station brewing_stand',
    brewingEntries.every((e) => e.category === 'brewing' && e.station === 'brewing_stand' && e.type === 'minecraft:brewing'));
  ok('brewing entry keys are unique', new Set(brewingEntries.map((e) => e.key)).size === 279);
  const waterWart = brewingEntries.find((e) => e.recipe.input.potion === 'water' && e.recipe.reagent.name === 'nether_wart' && e.recipe.input.item === 'potion');
  ok('water + nether wart entry exists', !!waterWart);
  ok('entry result is the output stack (awkward -> id 373, damage 16)', waterWart && waterWart.result.id === 373 && waterWart.result.damage === 16,
    JSON.stringify(waterWart && waterWart.result));
  ok('entry has two requirements (input potion and reagent)', waterWart && waterWart.requirements.length === 2);
  ok('entry input requirement matches the potion stack', waterWart && waterWart.requirements[0].ids.includes(373) && waterWart.requirements[0].meta === 0,
    JSON.stringify(waterWart && waterWart.requirements[0]));
  ok('entry reagent requirement matches nether wart (372)', waterWart && waterWart.requirements[1].ids.includes(372));
  const oozing = brewingEntries.find((e) => e.recipe.output.potion === 'oozing' && e.recipe.output.item === 'potion');
  ok('oozing entry has result damage 8704', oozing && oozing.result.id === 373 && oozing.result.damage === 8704, JSON.stringify(oozing && oozing.result));
  const lingering = brewingEntries.find((e) => e.recipe.output.item === 'lingering_potion');
  ok('lingering output entries use item 441', lingering && lingering.result.id === 441, JSON.stringify(lingering && lingering.result));
  const splash = brewingEntries.find((e) => e.recipe.output.item === 'splash_potion');
  ok('splash output entries use item 373 with the 0x4000 bit', splash && splash.result.id === 373 && (splash.result.damage & 0x4000) !== 0,
    JSON.stringify(splash && splash.result));
}

// ---- 2. filter, search, craftability, station compatibility ----------------
{
  const all = filterEntries(book, { category: 'brewing', nameFor });
  ok('filterEntries brewing returns 279 entries', all.length === 279, String(all.length));
  const ooz = filterEntries(book, { category: 'brewing', query: 'oozing', nameFor });
  ok('searching brewing for oozing finds recipes', ooz.length > 0 && ooz.every((e) => JSON.stringify(e.recipe).includes('oozing') || e.id.includes('oozing')),
    String(ooz.length));
  const gp = filterEntries(book, { category: 'brewing', query: 'gunpowder', nameFor });
  ok('searching brewing for gunpowder finds recipes', gp.length >= 45, String(gp.length));
  const wart = filterEntries(book, { category: 'brewing', query: 'nether wart', nameFor });
  ok('searching brewing for nether wart finds recipes', wart.length >= 1, String(wart.length));
  const waterWart = brewingEntries.find((e) => e.recipe.input.potion === 'water' && e.recipe.reagent.name === 'nether_wart' && e.recipe.input.item === 'potion');
  const withStock = analyzeCraftability(waterWart, [item(373, 1, 0), item(372, 1, 0)]);
  const noStock = analyzeCraftability(waterWart, []);
  ok('water + nether wart is craftable with the two items', withStock.craftable === true, JSON.stringify(withStock));
  ok('water + nether wart is not craftable with an empty inventory', noStock.craftable === false && noStock.missing.length > 0, JSON.stringify(noStock));
  const onlyBottle = analyzeCraftability(waterWart, [item(373, 1, 0)]);
  ok('water bottle without nether wart is not craftable', onlyBottle.craftable === false);
  const craftable = filterEntries(book, { category: 'brewing', craftableOnly: true, inventory: [item(373, 1, 0), item(372, 1, 0)], nameFor });
  ok('craftable-only brewing filter keeps only craftable recipes', craftable.length >= 1 && craftable.every((e) => analyzeCraftability(e, [item(373, 1, 0), item(372, 1, 0)]).craftable),
    String(craftable.length));
  ok('brewing entry is compatible with the brewing stand station',
    compatibleStation(waterWart, 'brewing_stand') === true && compatibleStation(waterWart, 'brewing') === true);
  ok('brewing entry is not compatible with crafting', compatibleStation(waterWart, 'inventory') === false && compatibleStation(waterWart, 'crafting_table') === false);
}

// ---- 3. categories and layout ----------------------------------------------
{
  ok('recipe book categories include brewing (5 total)',
    RECIPE_BOOK_CATEGORIES.map((c) => c.id).join(',') === 'crafting,cooking,stonecutting,smithing,brewing',
    RECIPE_BOOK_CATEGORIES.map((c) => c.id).join(','));
  const layout = computeRecipeBookLayout({ width: 512, height: 346, guiLeft: 80, guiTop: 50, xSize: 176, ySize: 166, touch: false });
  ok('layout has 5 tabs including a brewing tab', layout.tabs.length === 5 && layout.tabs.some((t) => t.id === 'brewing'));
  const bt = layout.tabs.find((t) => t.id === 'brewing');
  ok('brewing tab has a visible rect', bt && bt.w > 0 && bt.h >= 18 && bt.label === 'Brewing', JSON.stringify(bt));
  ok('tabs do not overlap each other',
    layout.tabs.every((a, i) => layout.tabs.every((b, j) => i === j || !(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y))));
  ok('all 5 tabs stay inside the panel', layout.tabs.every((t) => t.x >= layout.panel.x && t.x + t.w <= layout.panel.x + layout.panel.w));
  const touch = computeRecipeBookLayout({ width: 390, height: 844, touch: true });
  ok('touch layout has 5 tabs, each touch-sized', touch.tabs.length === 5 && touch.tabs.every((t) => t.w >= 40 && t.h >= 28),
    JSON.stringify(touch.tabs.map((t) => [t.id, t.w, t.h])));
}

// ---- 4. UI: inventory brewing tab and brewing screen ------------------------
function makeGui(width = 512, height = 346, scale = 2) {
  const texts = [];
  const draws = [];
  const gui = {
    width, height, scale, texts, draws, rects: 0,
    font: {
      width(s) { return String(s).length * 6; },
      trimToWidth(s, w) { return String(s).slice(0, Math.max(0, Math.floor((w || 0) / 6))); },
    },
    rect() { gui.rects++; },
    gradient() {}, blit() {}, worldBackground() {}, tooltip() {}, button() {},
    pushMatrix() {}, popMatrix() {}, translate() {}, setBlend() {}, clearScissor() {}, scissor() {},
    text(s, x, y, color, shadow) { texts.push({ text: String(s), x, y, color, shadow }); },
    textCentered(s, x, y, color, shadow) { texts.push({ text: String(s), x, y, color, shadow, centered: true }); },
    textWidth(s) { return String(s).length * 6; },
  };
  return gui;
}
function makeGame(opts = {}) {
  const gui = makeGui(opts.width || 512, opts.height || 346, opts.scale || 2);
  const draws = [], sent = [], sounds = [];
  const game = {
    gui,
    assets: { data, translate: (k) => (k === 'container.crafting' ? 'Crafting' : String(k || '')), atlas: { entries: new Map() } },
    items: {
      maxStack: () => 64,
      maxDurability: () => 0,
      displayName: (stack) => nameFor(stack),
      tooltip: (stack) => [nameFor(stack)],
      def: (id) => itemById.get(id) || null,
    },
    itemRenderer: { drawItem(guiArg, stack, x, y, overlay) { if (stack) draws.push({ id: stack.id, count: stack.count, damage: stack.damage, x, y, overlay: !!overlay }); }, drawSprite() {} },
    entityRenderer: { drawPlayerInGui() {} },
    player: { creative: false },
    effects: new Set(),
    heldSlot: 0, partial: 0, inWorld: false,
    sound: { playUi(name, vol) { sounds.push(name); } },
    send(p) { sent.push(p); },
    settings: { touchscreen: !!opts.touch, advancedItemTooltips: false, keys: { ...DEFAULT_KEYS } },
    touch: { active: !!opts.touch },
    touchMode() { return !!game.touch.active; },
    screens: { current: null, opened: [], open(s) { this.current = s; this.opened.push(s); }, close() {} },
    draws, sent, sounds,
  };
  game.inventory = new Inventory(game);
  return game;
}
function initScreen(game, screen) { game.screens.current = screen; screen.init(); return screen; }
function render(screen, mx = -1000, my = -1000) { screen.render(screen.game.gui, mx, my, 0); }
const rbOf = (screen) => screen._ensureRecipeBook();
const center = (r) => ({ x: r.x + Math.floor(r.w / 2), y: r.y + Math.floor(r.h / 2) });
function clickRect(screen, r, button = 0) {
  if (!r) return false;
  const c = center(r);
  return screen.mouseDown(c.x, c.y, button, {});
}
function openStation(game, type, size, title) {
  const win = new ContainerWindow(game, 7, type, title, size, 0);
  let captured = null;
  game.screens.open = (s) => { captured = s; game.screens.current = s; };
  openContainerScreen(game, win);
  return initScreen(game, captured);
}
{
  const game = makeGame();
  const screen = initScreen(game, new InventoryScreen(game));
  render(screen);
  const rb = rbOf(screen);
  ok('inventory screen enables the recipe book', !!rb && screen.recipeBookEnabled() === true);
  clickRect(screen, rb._buttonRect());
  ok('inventory recipe book opens', rb.isOpen === true);
  render(screen);
  const tab = rb._layout.tabs.find((t) => t.id === 'brewing');
  ok('inventory book renders a brewing tab', !!tab && tab.w > 0, JSON.stringify(rb._layout.tabs));
  clickRect(screen, tab);
  ok('clicking the brewing tab selects 279 brewing recipes', rb.category === 'brewing' && rb.filtered.length === 279,
    `${rb.category}:${rb.filtered.length}`);
  ok('brewing tab renders recipe text', game.gui.texts.some((t) => /Potion|Brewing|Awkward|awkward/i.test(t.text)),
    game.gui.texts.slice(0, 8).map((t) => t.text).join('|'));

  // Search within brewing tab.
  rb.searchField.setText('oozing');
  render(screen);
  ok('brewing tab search for oozing shows oozing recipes', rb.filtered.length > 0 && rb.filtered.every((e) => JSON.stringify(e.recipe || {}).includes('oozing') || String(e.id).includes('oozing')),
    String(rb.filtered.length));
  rb.searchField.setText('');
}
{
  const game = makeGame();
  const screen = openStation(game, 'minecraft:brewing_stand', 5, 'Brewing Stand');
  ok('brewing stand screen enables the recipe book', screen.recipeBookEnabled() === true, String(screen.recipeBookEnabled()));
  const ctx = screen.recipeBookContext();
  ok('brewing stand context is a brewing station', ctx && (ctx.kind === 'brewing' || ctx.kind === 'brewing_stand'), JSON.stringify(ctx));
  ok('brewing stand screen has 5 container slots plus 36 player slots', Array.isArray(screen.slotPos) && screen.slotPos.length === 41,
    String(screen.slotPos && screen.slotPos.length));
  const firstSlots = screen.slotPos.slice(0, 5);
  ok('brewing stand 5 container slots have distinct positions', new Set(firstSlots.map((p) => p.join(','))).size === 5, JSON.stringify(firstSlots));
  render(screen);
  const rb = rbOf(screen);
  clickRect(screen, rb._buttonRect());
  ok('brewing stand recipe book opens on the brewing tab', rb.isOpen === true && rb.category === 'brewing',
    `${rb.isOpen}:${rb.category}`);
  render(screen);
  ok('brewing stand book lists 279 brewing recipes', rb.filtered.length === 279, String(rb.filtered.length));
  const tab = rb._layout.tabs.find((t) => t.id === 'brewing');
  clickRect(screen, tab);
  ok('brewing tab is selectable on the brewing stand screen', rb.category === 'brewing' && rb.filtered.length === 279);
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
