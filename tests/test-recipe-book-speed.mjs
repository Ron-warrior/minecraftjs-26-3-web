// 26.3 recipe book speed + functional checks.
// Uses the real 26.3 data tables and the real RecipeBookUI with a stubbed
// canvas Gui and ItemRenderer (same stubs as tests/test-recipe-book.mjs).
// Run: node tests/test-recipe-book-speed.mjs
import fs from 'node:fs';
import { initRecipes, initRecipes263 } from '../app/js/game/crafting.js';
import { ContainerWindow, Inventory } from '../app/js/game/container.js';
import {
  InventoryScreen,
  openContainerScreen,
} from '../app/js/gui/screens/containers.js';
import { buildRecipeBook } from '../app/js/game/recipe-book.js';
import { DEFAULT_KEYS } from '../app/js/game/settings.js';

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

// ---------------------------------------------------------------- limits (ms)
// The test runs with a stocked 36-slot inventory, so the old eager craftability
// pass is much slower than the limits while the optimized book stays far below.
const OPEN_LIMIT_MS = 120;             // first open + first render (cold index)
const TAB_LIMIT_MS = 60;               // one tab switch (worst of all tabs)
const TAB_TOTAL_LIMIT_MS = 150;        // all 4 first-time tab switches
const SCROLL_DRAW_AVG_LIMIT_MS = 5;    // average page draw (wheel + render)
const SCROLL_DRAW_LIMIT_MS = 20;       // worst single page draw
const SEARCH_LIMIT_MS = 100;           // one search refresh + render
const SEARCH_TYPING_LIMIT_MS = 120;    // typing "acacia boat" char by char
const SCROLL_STEPS = 30;

const EXPECTED_COUNTS = {
  crafting: 1266, cooking: 116, stonecutting: 351, smithing: 30, brewing: 279,
};
const EXPECTED_TOTAL = 2042;
const CATEGORY_ORDER = ['crafting', 'cooking', 'stonecutting', 'smithing', 'brewing'];

const itemById = new Map(itemsJson.map((row) => [row.id, row]));
const names = new Map();
for (const row of itemsJson) {
  names.set(row.id, row.displayName || row.name || ('Item ' + row.id));
  for (const v of row.variations || []) if (v.metadata === 0 && v.displayName) names.set(row.id, v.displayName);
}
const nameFor = (stack) => {
  if (stack === null || stack === undefined) return '';
  if (typeof stack === 'number') return names.get(stack) || ('Item ' + stack);
  return names.get(stack.id) || ('Item ' + stack.id);
};
const baseData = { recipes263, cooking263, stonecutting263, smithing263, brewing263, creative: { tabs: [] } };
// A fresh data object makes the module-level index cache cold, like the
// first recipe-book open on a page.
const freshData = () => structuredClone(baseData);
const data = freshData();
const fullBook = buildRecipeBook(data, { nameFor });
const allEntries = fullBook.entries;
// 36 distinct ingredient ids: a full survival inventory for the speed run.
const stockIds = [];
for (const e of allEntries) {
  for (const r of e.requirements || []) {
    for (const id of r.ids || []) {
      if (id > 0 && !stockIds.includes(id)) stockIds.push(id);
      if (stockIds.length >= 36) break;
    }
    if (stockIds.length >= 36) break;
  }
  if (stockIds.length >= 36) break;
}
const entryBy = (category, id) => allEntries.find((e) => {
  if (e.category !== category) return false;
  const raw = e.recipe || {};
  const eid = String(raw.id || e.id || '');
  return eid === id || eid.endsWith(':' + id) || e.key === `${category}:${id}`;
});
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });

let checks = 0, fails = 0;
const failed = [];
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name + (detail ? ' (' + detail + ')' : ''));
  else {
    fails++;
    failed.push(name + (detail ? ': ' + detail : ''));
    console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
  }
};
const ms = (v) => v.toFixed(2) + 'ms';
// Run a synchronous timed operation and return wall-clock milliseconds.
function measure(fn) {
  const t0 = performance.now();
  fn();
  return performance.now() - t0;
}
const fmt = (t) => ms(t);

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
  const draws = [], sent = [], sounds = [];
  const gameData = opts.data || freshData();
  const game = {
    gui,
    assets: {
      data: gameData,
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
// Put the wanted entry on the visible page and click its row.
function clickEntryRow(screen, entry) {
  const rb = rbOf(screen);
  render(screen);
  let idx = rb.filtered.findIndex((e) => e.key === entry.key);
  if (idx < 0) return { found: false, clicked: false };
  const per = Math.max(1, rb._lastPageSize);
  rb.page = Math.floor(idx / per);
  render(screen);
  const row = rb._layout.rows[idx - rb.page * per];
  if (!row) return { found: true, clicked: false };
  return { found: true, clicked: clickRect(screen, row) === true };
}

// ================================================================ A. SPEED
console.log('-- speed --');
let openMs = 0, tabMaxMs = 0, tabTotalMs = 0, drawAvgMs = 0, drawMaxMs = 0, searchMaxMs = 0;
let coldSearchFirstMs = 0, typingMs = 0;

// A1. First open (cold index for this data object): button click + first render.
{
  const game = makeGame({ data: freshData() });
  // A survival player normally carries items: stock a full 36-slot inventory
  // so craftability work is exercised while opening/searching.
  for (const [i, id] of stockIds.entries()) game.inventory.main[i] = item(id, 4);
  const screen = initScreen(game, new InventoryScreen(game));
  render(screen); // inventory closed, recipe book button drawn
  const rb = rbOf(screen);
  let clicked = false;
  const openT = measure(() => {
    clicked = clickRect(screen, rb._buttonRect());
    render(screen);
  });
  openMs = openT;
  ok('first open -> book is open and shows 1266 crafting recipes', clicked === true && rb.isOpen === true && rb.category === 'crafting' && rb.filtered.length === 1266,
    `open=${fmt(openT)}`);
  ok(`first open <= ${OPEN_LIMIT_MS}ms`, openMs <= OPEN_LIMIT_MS, fmt(openT));
  // Only the visible rows are drawn, and repeating a render reuses the row models.
  {
    const rowsVisible = Math.max(1, rb._lastPageSize);
    const models = rb._rowModels;
    game.draws.length = 0;
    rb.render(game.gui, -1000, -1000);
    const rowIconDraws = game.draws.filter((d) => d.overlay).length;
    ok('render draws only the visible recipe rows', rowIconDraws >= 1 && rowIconDraws <= rowsVisible, `${rowIconDraws} draws for ${rowsVisible} rows`);
    ok('repeated render reuses cached row models', rb._rowModels === models && models.length === rowIconDraws, `${models.length} row models`);
  }

  // A2. Tab switches: first visit to each of the other 4 tabs, then back.
  const visitMs = [];
  for (const id of ['cooking', 'stonecutting', 'smithing', 'brewing']) {
    const t = measure(() => {
      clickRect(screen, tabRect(screen, id));
      render(screen);
    });
    visitMs.push({ id, t });
    tabMaxMs = Math.max(tabMaxMs, t);
    ok(`switch to ${id} tab`, rb.category === id && rb.filtered.length === EXPECTED_COUNTS[id], `${rb.filtered.length} entries, ${fmt(t)}`);
  }
  tabTotalMs = visitMs.reduce((n, v) => n + v.t, 0);
  for (const v of visitMs) ok(`first tab switch ${v.id} <= ${TAB_LIMIT_MS}ms`, v.t <= TAB_LIMIT_MS, fmt(v.t));
  ok(`all 4 first tab switches <= ${TAB_TOTAL_LIMIT_MS}ms`, tabTotalMs <= TAB_TOTAL_LIMIT_MS, ms(tabTotalMs));
  // Warm switch back through the remaining tabs, then back to crafting.
  for (const id of ['crafting', 'cooking', 'stonecutting', 'smithing', 'brewing', 'crafting']) {
    const t = measure(() => {
      clickRect(screen, tabRect(screen, id));
      render(screen);
    });
    tabMaxMs = Math.max(tabMaxMs, t);
    ok(`warm switch back to ${id} returns ${EXPECTED_COUNTS[id]}`, rb.category === id && rb.filtered.length === EXPECTED_COUNTS[id], fmt(t));
  }
  ok(`worst tab switch <= ${TAB_LIMIT_MS}ms`, tabMaxMs <= TAB_LIMIT_MS, `max=${ms(tabMaxMs)}`);

  // A3. Scroll draw: 30 page changes on the 1266-entry crafting tab.
  clickRect(screen, tabRect(screen, 'crafting'));
  render(screen);
  rb.page = 0;
  render(screen);
  const draws = [];
  for (let i = 0; i < SCROLL_STEPS; i++) {
    const t = measure(() => {
      const before = rb.page;
      screen.wheel(1);
      if (rb.page === before) screen.wheel(-1); // wrap direction at the ends
      render(screen);
    });
    draws.push(t);
  }
  drawMaxMs = Math.max(...draws);
  drawAvgMs = draws.reduce((a, b) => a + b, 0) / draws.length;
  ok(`scroll draw average <= ${SCROLL_DRAW_AVG_LIMIT_MS}ms (${SCROLL_STEPS} page changes)`, drawAvgMs <= SCROLL_DRAW_AVG_LIMIT_MS, `avg=${ms(drawAvgMs)}`);
  ok(`scroll draw max <= ${SCROLL_DRAW_LIMIT_MS}ms`, drawMaxMs <= SCROLL_DRAW_LIMIT_MS, `max=${ms(drawMaxMs)}`);

  // A4. Search: single queries (first one is cold) then typing char by char.
  rb.searchField.setText('');
  render(screen);
  const searchQueries = ['acacia boat', 'planks', 'stone', 'bolt armor trim'];
  for (const q of searchQueries) {
    let count = 0;
    const t = measure(() => {
      rb.searchField.setText(q);
      render(screen);
      count = rb.filtered.length;
    });
    searchMaxMs = Math.max(searchMaxMs, t);
    if (!coldSearchFirstMs) coldSearchFirstMs = t;
    ok(`search "${q}" <= ${SEARCH_LIMIT_MS}ms`, t <= SEARCH_LIMIT_MS, `${count} results, ${fmt(t)}`);
  }
  // Typing the longest query one character at a time through the real search box.
  rb.searchField.setText('');
  render(screen);
  clickRect(screen, rb._layout.search);
  {
    const t = measure(() => {
      for (const ch of 'acacia boat') {
        screen.char(ch);
        render(screen);
      }
    });
    typingMs = t;
    ok(`typing "acacia boat" <= ${SEARCH_TYPING_LIMIT_MS}ms`, typingMs <= SEARCH_TYPING_LIMIT_MS, fmt(t));
  }
  const acaciaEntry = entryBy('crafting', 'acacia_boat');
  ok('typing "acacia boat" fills the search box', rb.searchField.text === 'acacia boat', rb.searchField.text);
  ok('search "acacia boat" finds the acacia boat recipe',
    rb.searchField.text === 'acacia boat' && rb.filtered.length >= 1 && rb.filtered.length < 100 &&
    rb.filtered.some((e) => e.key === acaciaEntry.key), `${rb.filtered.length} results`);
  rb.searchField.setText('planks');
  render(screen);
  ok('search "planks" finds plank recipes', rb.filtered.length > 0 && rb.filtered.length < 1266, `${rb.filtered.length} results`);
  rb.searchField.setText('stone');
  render(screen);
  ok('search "stone" finds stone recipes', rb.filtered.length > 0 && rb.filtered.length < 1266, `${rb.filtered.length} results`);
  rb.searchField.setText('zzzz no such recipe');
  render(screen);
  ok('unknown search returns nothing', rb.filtered.length === 0, `${rb.filtered.length} results`);
  rb.searchField.setText('');
  render(screen);
  ok('clearing search restores all 1266 crafting recipes', rb.filtered.length === 1266, `${rb.filtered.length} results`);
  // Smithing trim search still works (different tab).
  clickRect(screen, tabRect(screen, 'smithing'));
  render(screen);
  {
    let count = 0;
    const t = measure(() => {
      rb.searchField.setText('bolt armor trim');
      render(screen);
      count = rb.filtered.length;
    });
    searchMaxMs = Math.max(searchMaxMs, t);
    ok(`search "bolt armor trim" on smithing <= ${SEARCH_LIMIT_MS}ms`, t <= SEARCH_LIMIT_MS, `${count} results, ${fmt(t)}`);
    ok('smithing search finds the Bolt armor trim recipe', rb.filtered.some((e) => e.subtitle === 'Trim' && /Bolt/i.test(e.title || '')), `${rb.filtered.length} results`);
  }
}

// ================================================================ B. FUNCTIONAL
console.log('-- functional --');
{
  // B1. All 5 tabs keep their full recipe counts (2,042 total).
  const game = makeGame({ data: freshData() });
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  const counts = rb.index && rb.index.categoryCounts;
  ok('five recipe book tabs exist in order',
    Array.isArray(rb._layout.tabs) && rb._layout.tabs.map((t) => t.id).join(',') === CATEGORY_ORDER.join(','),
    rb._layout.tabs && rb._layout.tabs.map((t) => t.id).join(','));
  let total = 0;
  for (const id of CATEGORY_ORDER) {
    clickRect(screen, tabRect(screen, id));
    const got = rb.category === id ? rb.filtered.length : -1;
    total += Math.max(0, got);
    ok(`${id} tab has ${EXPECTED_COUNTS[id]} recipes`,
      got === EXPECTED_COUNTS[id] && counts && counts[id] === EXPECTED_COUNTS[id], `filtered=${got} count=${counts && counts[id]}`);
  }
  ok(`all 5 tabs total ${EXPECTED_TOTAL} recipes`, total === EXPECTED_TOTAL, String(total));
}

{
  // B2. Crafting table 3x3: search, click and placement.
  const game = makeGame({ data: freshData() });
  const screen = openStation(game, 'minecraft:crafting_table', 10, 'Crafting');
  const rb = openBook(screen);
  const acacia = entryBy('crafting', 'acacia_boat');
  stockFor(screen, acacia);
  rb.searchField.setText('acacia boat');
  render(screen);
  render(screen); // refresh after the inventory change
  const acaciaFound = rb.filtered.findIndex((e) => e.key === acacia.key) >= 0;
  ok('acacia boat is found by search', acaciaFound && rb.filtered[0]?.key === acacia.key, `${rb.filtered.length} results`);
  const res = clickEntryRow(screen, acacia);
  const plankId = acacia.requirements[0].ids[0];
  const grid = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((s) => screen.container.get(s));
  ok('clicking acacia boat row is handled', res.found && res.clicked === true);
  ok('acacia boat places 5 planks in the 3x3 pattern (slots 1,3,4,5,6)',
    grid[0]?.id === plankId && !grid[1] && grid[2]?.id === plankId &&
    grid[3]?.id === plankId && grid[4]?.id === plankId && grid[5]?.id === plankId &&
    !grid[6] && !grid[7] && !grid[8],
    JSON.stringify(grid.map((s) => (s ? s.id : null))));
  ok('acacia boat output slot shows the boat', screen.container.get(0)?.id === acacia.result.id && screen.container.get(0)?.count === 1,
    JSON.stringify(screen.container.get(0)));
  ok('acacia boat click reports filled grid and plays a sound', /Filled crafting grid/i.test(rb.status) && game.sounds.length > 0, rb.status);
}

{
  // B3. Inventory 2x2: stick recipe fills grid slots 1 and 3, output 4 sticks.
  const game = makeGame({ data: freshData() });
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  const stick = entryBy('crafting', 'stick');
  stockFor(screen, stick);
  rb.searchField.setText('stick');
  render(screen);
  render(screen);
  const res = clickEntryRow(screen, stick);
  const plankId = stick.requirements[0].ids[0];
  ok('clicking stick row is handled', res.found && res.clicked === true);
  ok('stick fills 2x2 grid slots 1 and 3 with planks',
    screen.container.get(1)?.id === plankId && screen.container.get(3)?.id === plankId &&
    !screen.container.get(2) && !screen.container.get(4),
    JSON.stringify({ s1: screen.container.get(1), s2: screen.container.get(2), s3: screen.container.get(3), s4: screen.container.get(4) }));
  ok('stick output slot has 4 sticks (id 280)', screen.container.get(0)?.id === 280 && screen.container.get(0)?.count === 4,
    JSON.stringify(screen.container.get(0)));
  ok('stick click reports filled grid and plays a sound', /Filled crafting grid/i.test(rb.status) && game.sounds.length > 0, rb.status);
}

{
  // B4. Ghost click: no ingredients, empty grid, Ghost status.
  const game = makeGame({ data: freshData() });
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  const boat = entryBy('crafting', 'acacia_boat');
  rb.searchField.setText('acacia boat');
  render(screen);
  const res = clickEntryRow(screen, boat);
  ok('ghost row click is handled', res.found && res.clicked === true);
  ok('ghost click leaves the 2x2 grid empty',
    !screen.container.get(1) && !screen.container.get(2) && !screen.container.get(3) && !screen.container.get(4));
  ok('ghost click shows a Ghost status', /^Ghost/i.test(rb.status), rb.status);
}

{
  // B5. Craftable-only toggle still filters and toggles off cleanly.
  const game = makeGame({ data: freshData() });
  const screen = initScreen(game, new InventoryScreen(game));
  const rb = openBook(screen);
  const stick = entryBy('crafting', 'stick');
  stockFor(screen, stick);
  render(screen); // inventory changed -> refresh
  clickRect(screen, rb._layout.craftableToggle);
  render(screen);
  const only = rb.filtered.length;
  ok('craftable-only toggle turns on and keeps the stocked stick recipe',
    rb.craftableOnly === true && only > 0 && only < 1266 && rb.filtered.some((e) => e.key === stick.key), `${only} craftable`);
  clickRect(screen, rb._layout.craftableToggle);
  render(screen);
  ok('craftable-only toggle turns off and restores 1266 recipes', rb.craftableOnly === false && rb.filtered.length === 1266, `${rb.filtered.length}`);
}

{
  // B6. Station placement: furnace receives the baked potato input.
  const game = makeGame({ data: freshData() });
  const screen = openStation(game, 'minecraft:furnace', 3, 'Furnace');
  const rb = openBook(screen);
  const smelt = entryBy('cooking', 'baked_potato');
  stockFor(screen, smelt);
  rb.searchField.setText('baked potato');
  render(screen);
  render(screen);
  const res = clickEntryRow(screen, smelt);
  ok('furnace opens the cooking tab', rb.category === 'cooking', rb.category);
  ok('clicking baked potato row is handled', res.found && res.clicked === true);
  ok('furnace input slot 0 gets the smelting ingredient (392)',
    screen.container.get(0)?.id === 392 && screen.container.get(0)?.count === 1,
    JSON.stringify(screen.container.get(0)));
  ok('furnace fill reports its station status', /furnace/i.test(rb.status), rb.status);
}

// ---------------------------------------------------------------- summary
console.log(`speed: open=${ms(openMs)} tabMax=${ms(tabMaxMs)} tabTotal=${ms(tabTotalMs)} drawAvg=${ms(drawAvgMs)} drawMax=${ms(drawMaxMs)} searchFirstCold=${ms(coldSearchFirstMs)} searchMax=${ms(searchMaxMs)} typing=${ms(typingMs)}`);
console.log(`\n${checks} checks, ${fails} failed`);
if (fails) {
  console.log('failed checks:');
  for (const f of failed) console.log('  - ' + f);
}
process.exit(fails ? 1 : 0);
