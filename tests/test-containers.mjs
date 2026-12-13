// Container checks: the crafting table, the furnace (smelting + save round
// trip) and two chests (separate contents across a save round trip).
//
// The bug this file guards first: a right-click that placed one item from a
// stack of two used to take two (the cursor hit count 0), and the local
// server's stub item table lacked maxDurability, so craftResult threw in the
// middle of the click and the stack was lost.
// Run: node tests/test-containers.mjs
import { ContainerWindow, Inventory } from '../app/js/game/container.js';
import { LocalServer } from '../app/js/local/server.js';
import { registerSmelting, clearModState } from '../app/js/modules/mod-api.js';
import { initRecipes } from '../app/js/game/crafting.js';
import fs from 'node:fs';

initRecipes(JSON.parse(fs.readFileSync(new URL('../app/data/recipes.json', import.meta.url), 'utf8')));

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (cond) console.log('ok   ' + name); else { fails++; console.log('FAIL ' + name); } };
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });

// ---- 1. the crafting table -------------------------------------------------
function craftWindow() {
  const items = { maxStack: () => 64, maxDurability: (id) => (id === 256 ? 250 : 0) };
  const game = { items, player: { creative: false }, heldSlot: 0, send: () => {}, inventory: null };
  const inv = new Inventory(game);
  game.inventory = inv;
  const win = new ContainerWindow(game, 2, 'minecraft:crafting_table', 'Crafting', 10, 0);
  return { game, inv, win };
}
{
  const { inv, win } = craftWindow();
  inv.main[0] = item(5, 2); // two oak planks
  win.slotClick(37, 0, 0); // pick the stack up
  ok('craft: a stack of two goes to the cursor', inv.cursor && inv.cursor.count === 2);
  win.slotClick(1, 1, 0); // right-click one into the grid
  ok('craft: right-click places one, not two', win.get(1) && win.get(1).count === 1);
  ok('craft: the cursor keeps the other one', inv.cursor && inv.cursor.count === 1);
  win.slotClick(4, 1, 0);
  ok('craft: the second plank lands in the grid', win.get(4) && win.get(4).count === 1);
  ok('craft: the cursor is empty after the last one', inv.cursor === null);
  ok('craft: two vertical planks make four sticks', win.get(0) && win.get(0).id === 280 && win.get(0).count === 4);
  win.slotClick(0, 0, 0); // take the result
  ok('craft: the result goes to the cursor', inv.cursor && inv.cursor.id === 280 && inv.cursor.count === 4);
  ok('craft: the grid is used up', win.get(1) === null && win.get(4) === null && win.get(0) === null);
  win.slotClick(38, 0, 0);
  ok('craft: the sticks land in the inventory', inv.main[1] && inv.main[1].id === 280 && inv.main[1].count === 4);
}

// ---- 2. the furnace --------------------------------------------------------
function srv() {
  const s = Object.create(LocalServer.prototype);
  s.tickN = 0; s.dim = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5 };
  s.furnaces = new Map(); s.chestLoot = new Map();
  s.hoppers = new Map(); s.disp = new Map(); s.brews = new Map(); s.beacons = new Map();
  s.anvils = new Map(); s.enchants = new Map(); s.signs = new Map();
  s.packArrow = (id, a) => a;
  s.listMobsForPack = () => [];
  s.send = () => {}; s.chat = () => {}; s.markDirty = () => {};
  s.setFurnaceLit = () => {}; s.syncFurnace = () => {};
  s.openWin = null;
  s.isCreative = () => false;
  s.getBlock = () => 0; s.setBlock = () => {};
  s.blocks = [];
  s.game = { items: { maxStack: () => 64 }, heldSlot: 0 };
  return s;
}
{
  const s = srv();
  const rec = s.furnaceRecipe('furnace', item(15)); // iron ore
  ok('furnace: iron ore smelts to an iron ingot', rec && rec.result === 265 && rec.cookTotal === 200);
  ok('furnace: a fuel value exists for coal', (LocalServer.FUEL[263] || 0) === 1600);
  const f = { slots: [item(15, 2), item(263, 1), null], burn: 0, burnMax: 0, cook: 0, kind: 'furnace' };
  s.furnaces.set('1,64,1', f);
  for (let i = 0; i < 200; i++) s.furnacesTick();
  ok('furnace: the ore turns into an ingot', f.slots[2] && f.slots[2].id === 265 && f.slots[2].count === 1);
  ok('furnace: the input stack counts down', f.slots[0] && f.slots[0].count === 1);
  ok('furnace: the coal was used to light the fire', f.burn > 0 && f.slots[1] === null);
  ok('furnace: the burn time is the coal fuel value', f.burnMax === 1600);
  // save round trip: the packed state carries the slots and the cook timer
  s.packDimState = LocalServer.prototype.packDimState;
  s.unpackDimState = LocalServer.prototype.unpackDimState;
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const t = srv();
  const state = t.unpackDimState(packed);
  t.furnaces = state.furnaces;
  const back = t.furnaces.get('1,64,1');
  ok('furnace: the save keeps both slots', back && back.slots[0].count === 1 && back.slots[2].count === 1);
  ok('furnace: the save keeps the burn state', back.burnMax === 1600 && back.burn > 0);
  for (let i = 0; i < 200; i++) t.furnacesTick();
  ok('furnace: the cook finishes after the reload', back.slots[2].count === 2 && back.slots[0] === null);
}
{
  // a converted Fabric smelting recipe wins over the vanilla table
  clearModState();
  registerSmelting({ id: 'furnacetest', permissions: ['content'] }, { input: { id: 15 }, result: { id: 264, count: 2 }, cookTime: 60 });
  const s = srv();
  const rec = s.furnaceRecipe('furnace', item(15));
  ok('furnace: the mod recipe is used for its input', rec && rec.result === 264 && rec.cookTime === undefined && rec.cookTotal === 60 && rec.count === 2);
  const f = { slots: [item(15, 1), item(263, 1), null], burn: 0, burnMax: 0, cook: 0, kind: 'furnace' };
  s.furnaces.set('2,64,2', f);
  for (let i = 0; i < 60; i++) s.furnacesTick();
  ok('furnace: the mod recipe cooks its own result count', f.slots[2] && f.slots[2].id === 264 && f.slots[2].count === 2);
  clearModState();
}

// ---- 3. two chests keep separate contents across a save --------------------
{
  const s = srv();
  s.chestLoot.set('3,64,3', [item(264, 3), null, null]);
  s.chestLoot.set('5,64,5', [null, item(388, 7), null]);
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const t = srv();
  const state = t.unpackDimState(packed);
  t.chestLoot = state.chestLoot;
  const a = t.chestLoot.get('3,64,3'), b = t.chestLoot.get('5,64,5');
  ok('chest: both chests survive the save', !!a && !!b);
  ok('chest: the first chest keeps its items', a[0] && a[0].id === 264 && a[0].count === 3 && a[1] === null);
  ok('chest: the second chest keeps different items', b[0] === null && b[1] && b[1].id === 388 && b[1].count === 7);
  ok('chest: the two chests do not share a stack', a[0] !== b[1]);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
