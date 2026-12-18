// Campfire container + screen checks: 4 cooking slots, 26.3 campfire recipe
// validation, shift-click transfer and the survival screen recipe-book wiring.
// Run: node tests/test-campfire-screen.mjs
import fs from 'node:fs';
import { ContainerWindow, Inventory, campfireRecipes, campfireRecipeFor } from '../app/js/game/container.js';
import { openContainerScreen } from '../app/js/gui/screens/containers.js';

const load = (p) => JSON.parse(fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8'));
const cooking263 = load('app/data/cooking263.json');
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};

function makeGame() {
  const game = {
    gui: { width: 512, height: 346, scale: 2 },
    assets: { data: { cooking263 }, translate: (k) => String(k || ''), atlas: { entries: new Map() } },
    items: { maxStack: () => 64, maxDurability: () => 0, displayName: () => 'Item' },
    player: { creative: false },
    effects: new Set(),
    heldSlot: 0,
    send: () => {},
    screens: {
      current: null,
      opened: [],
      open(s) { this.current = s; this.opened.push(s); },
      close() {},
    },
  };
  game.inventory = new Inventory(game);
  return game;
}

{
  const game = makeGame();
  const recs = campfireRecipes(game);
  ok('campfire recipe table loads 9 entries', recs.length === 9, String(recs.length));
  ok('raw potato matches a campfire recipe', !!campfireRecipeFor(item(392), game));
  ok('stone does not match a campfire recipe', campfireRecipeFor(item(1), game) === null);
}

{
  const game = makeGame();
  const win = new ContainerWindow(game, 16, 'minecraft:campfire', 'Campfire', 4, 0);
  ok('campfire window has 4 container slots', win.size === 4 && win.slots.length === 40, String(win.slots.length));
  ok('campfire slot 0 accepts a cookable item', win.isValid(0, item(392)) === true);
  ok('campfire slot 3 accepts a cookable item', win.isValid(3, item(363)) === true);
  ok('campfire slot 0 rejects a non-cookable item', win.isValid(0, item(1)) === false);
  win.put(0, item(319, 2));
  const inv = game.inventory;
  inv.main[9] = item(392, 1);
  win.slotClick(4, 0, 1);
  ok('shift-click moves a cookable item into the first free campfire slot', win.get(1) && win.get(1).id === 392,
    JSON.stringify(win.container));
  inv.main[10] = item(1, 1);
  win.slotClick(5, 0, 1); // stone: not cookable, reorders to hotbar instead
  ok('shift-click leaves a non-cookable item out of the campfire', win.container.every((s) => !s || s.id !== 1));
}

{
  const game = makeGame();
  const win = new ContainerWindow(game, 16, 'minecraft:campfire', 'Campfire', 4, 0);
  openContainerScreen(game, win);
  const screen = game.screens.current;
  ok('openContainerScreen opens a campfire screen', !!screen && screen.container === win);
  ok('campfire screen enables the recipe book', screen.recipeBookEnabled() === true);
  const ctx = screen.recipeBookContext();
  ok('campfire recipe context has four input slots', ctx && ctx.kind === 'campfire' &&
    Array.isArray(ctx.inputSlots) && ctx.inputSlots.join(',') === '0,1,2,3', JSON.stringify(ctx));
  ok('campfire player slots start at 4 and cover 36 slots',
    ctx && ctx.playerSlots.length === 36 && ctx.playerSlots[0] === 4 && ctx.playerSlots[35] === 39);
  ok('campfire screen has four slot positions', screen.slotPos.slice(0, 4).every((p) => p[0] >= 0 && p[0] < 4));
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
