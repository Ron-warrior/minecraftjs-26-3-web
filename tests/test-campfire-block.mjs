// Campfire block cooking checks: 4 slots, 600-tick recipes, lit/unlit state,
// pop-out drops, window sharing and save round trip.
// Run: node tests/test-campfire-block.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Inventory } from '../app/js/game/container.js';

let checks = 0, fails = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const st = (id, meta = 0) => (id << 4) | meta;

function srv(blockState = st(1029, 0)) {
  const s = Object.create(LocalServer.prototype);
  s.tickN = 0; s.dim = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5 };
  s.furnaces = new Map(); s.campfires = new Map(); s.chestLoot = new Map();
  s.hoppers = new Map(); s.disp = new Map(); s.brews = new Map(); s.beacons = new Map();
  s.anvils = new Map(); s.enchants = new Map(); s.signs = new Map();
  s.blocks = []; s.itemsData = [];
  s.packArrow = (id, a) => a;
  s.syncFurnace = () => {};
  s.openWin = null;
  s.isCreative = () => false;
  s._blocks = new Map([['0,64,0', blockState]]);
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, state) => { s._blocks.set(x + ',' + y + ',' + z, state); return true; };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.chat = () => {};
  s.markDirty = () => {};
  s.drops = [];
  s.spawnDrop = (x, y, z, stack) => { s.drops.push({ x, y, z, stack: { ...stack } }); return s.drops.length; };
  s.spawnXp = () => {};
  const game = { items: { maxStack: () => 64, maxDurability: () => 0 }, player: { creative: false }, heldSlot: 0, send: () => {}, inventory: null };
  game.inventory = new Inventory(game);
  s.game = game;
  s.sinv = game.inventory;
  return s;
}

// ---- recipe lookup ----------------------------------------------------------
{
  const s = srv();
  const rec = s.campfireRecipe(item(392));
  ok('campfire: raw potato cooks to baked potato in 600 ticks',
    rec && rec.result === 393 && rec.cookTotal === 600 && rec.count === 1, JSON.stringify(rec));
  const beef = s.campfireRecipe(item(363));
  ok('campfire: raw beef cooks to steak', beef && beef.result === 364 && beef.cookTotal === 600, JSON.stringify(beef));
  ok('campfire: non-food has no campfire recipe', s.campfireRecipe(item(1)) === null);
  ok('campfire: null input has no recipe', s.campfireRecipe(null) === null);
  ok('campfire: ids are 1029 campfire and 1030 soul campfire', s.campfireLit(st(1029, 0)) && s.campfireLit(st(1030, 0)));
}

// ---- 4 slots, timer, pop-out drops -----------------------------------------
{
  const s = srv();
  const c = s.ensureCampfire('0,64,0');
  ok('campfire: block entity has 4 slots and 4 timers', c.slots.length === 4 && c.cook.length === 4);
  c.slots[0] = item(392, 1);
  c.slots[1] = item(363, 1);
  c.slots[2] = item(1, 1); // not cookable
  for (let i = 0; i < 599; i++) s.campfiresTick();
  ok('campfire: 599 ticks does not finish cooking', c.slots[0]?.id === 392 && c.slots[1]?.id === 363 && s.drops.length === 0);
  ok('campfire: both slots progress together', c.cook[0] === 599 && c.cook[1] === 599, JSON.stringify(c.cook));
  s.campfiresTick();
  ok('campfire: 600th tick pops cooked items as drops', s.drops.length === 2 &&
    s.drops.some((d) => d.stack.id === 393 && d.stack.count === 1) &&
    s.drops.some((d) => d.stack.id === 364 && d.stack.count === 1), JSON.stringify(s.drops));
  ok('campfire: drops appear above the block', s.drops.every((d) => d.x === 0.5 && d.z === 0.5 && d.y === 65));
  ok('campfire: cooked slots clear and reset', c.slots[0] === null && c.slots[1] === null && c.cook[0] === 0 && c.cook[1] === 0);
  ok('campfire: non-cookable item stays in its slot', c.slots[2]?.id === 1 && c.cook[2] === 0);
}

// ---- unlit campfire does not cook ------------------------------------------
{
  const s = srv(st(1029, 4)); // meta bit 4 set = lit=false
  const c = s.ensureCampfire('0,64,0');
  c.slots[0] = item(392, 1);
  for (let i = 0; i < 700; i++) s.campfiresTick();
  ok('campfire: unlit campfire keeps raw item and zero progress', c.slots[0]?.id === 392 && c.cook[0] === 0 && s.drops.length === 0);
  // relight: meta 8-11 is facing south, lit true
  s._blocks.set('0,64,0', st(1030, 8));
  for (let i = 0; i < 600; i++) s.campfiresTick();
  ok('campfire: lit soul campfire cooks after relight', c.slots[0] === null && s.drops.length === 1 && s.drops[0].stack.id === 393);
}

// ---- progress resets when the item changes ---------------------------------
{
  const s = srv();
  const c = s.ensureCampfire('0,64,0');
  c.slots[0] = item(392, 1);
  for (let i = 0; i < 100; i++) s.campfiresTick();
  c.slots[0] = item(363, 1);
  s.campfiresTick();
  ok('campfire: swapping the food resets its timer', c.cook[0] === 1, String(c.cook[0]));
}

// ---- open window shares the 4 slots ----------------------------------------
{
  const s = srv();
  ok('campfire: interactBlock opens the campfire window', s.interactBlock(0, 64, 0) === true);
  ok('campfire: open_window uses minecraft:campfire with 4 slots',
    s.openWin && s.openWin.campfireKey === '0,64,0' && s.openWin.id === 16 &&
    s.openWin.win.type === 'minecraft:campfire' && s.openWin.win.size === 4);
  const opened = s.sent.find((p) => p.name === 'open_window');
  ok('campfire: open packet has 4 slots and campfire type', opened && opened.inventoryType === 'minecraft:campfire' && opened.slotCount === 4);
  const c = s.campfires.get('0,64,0');
  s.openWin.win.put(0, item(392, 1));
  ok('campfire: window slot is the block entity slot', c.slots[0]?.id === 392);
  for (let i = 0; i < 600; i++) s.campfiresTick();
  ok('campfire: open window syncs after cooking', s.sent.some((p) => p.name === 'window_items' && p.windowId === 16 && p.items[0] === null));
}

// ---- native 26.3 campfire (legacy state table maps it to stone) --------------
{
  const s = srv(st(1, 0)); // legacy getBlock fallback is stone
  s.nativeBlock263At = () => ({ state: 24237, name: 'campfire', props: { facing: 'north', lit: 'true', signal_fire: 'false', waterlogged: 'false' }, air: false });
  ok('campfire: native 26.3 block opens even when getBlock maps to stone', s.interactBlock(0, 64, 0) === true && s.openWin && s.openWin.win.type === 'minecraft:campfire');
  s.openWin = null;
  const c = s.ensureCampfire('0,64,0'); c.slots[0] = item(392, 1);
  for (let i = 0; i < 600; i++) s.campfiresTick();
  ok('campfire: native 26.3 campfire still cooks', c.slots[0] === null && s.drops.length === 1 && s.drops[0].stack.id === 393, JSON.stringify({ slots: c.slots, drops: s.drops }));
}

// ---- save round trip --------------------------------------------------------
{
  const s = srv();
  const c = s.ensureCampfire('0,64,0');
  c.slots[0] = item(392, 1);
  for (let i = 0; i < 250; i++) s.campfiresTick();
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  ok('campfire: save holds campfire slots and progress', packed.campfires && packed.campfires['0,64,0'] &&
    packed.campfires['0,64,0'].slots[0].id === 392 && packed.campfires['0,64,0'].cook[0] === 250);
  const t = srv();
  const state = t.unpackDimState(packed);
  t.campfires = state.campfires;
  for (let i = 0; i < 349; i++) t.campfiresTick();
  ok('campfire: reloaded campfire does not finish early', t.campfires.get('0,64,0').slots[0]?.id === 392);
  t.campfiresTick();
  ok('campfire: reloaded campfire finishes on the 600th tick', t.drops.length === 1 && t.drops[0].stack.id === 393);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
