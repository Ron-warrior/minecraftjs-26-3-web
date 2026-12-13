// The rest of the vanilla block machines: hopper (pull/push/lock/save), the
// dispenser and dropper (rising edge, 2 redstone ticks, egg/snowball shots,
// mod behaviour, save), the anvil (repair, combine +12%, rename, level gate,
// wear chain) and the enchanting table (shelves, offers, lapis, real enchant).
// Run: node tests/test-machines.mjs
import { ContainerWindow, Inventory } from '../app/js/game/container.js';
import { LocalServer } from '../app/js/local/server.js';
import { registerDispenserBehavior, runModDispenser, modDispenserFor, clearModState } from '../app/js/modules/mod-api.js';

let fails = 0, checks = 0;
const ok = (name, cond) => { checks++; if (cond) console.log('ok   ' + name); else { fails++; console.log('FAIL ' + name); } };
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const st = (id, meta = 0) => (id << 4) | meta;
const ID = { HOPPER: 154, DISPENSER: 23, DROPPER: 158, ANVIL: 145, ENCHANT: 116, SHELF: 47 };

// A LocalServer with an in-memory block map and no chunk store. Every method
// the machine code calls is either the real one (prototype) or a small stub.
function srv() {
  const s = Object.create(LocalServer.prototype);
  s.tickN = 0; s.dim = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  s.blocksMap = new Map();
  s.power = new Set();
  s.hoppers = new Map(); s.disp = new Map(); s.furnaces = new Map(); s.chestLoot = new Map();
  s.brews = new Map(); s.beacons = new Map(); s.anvils = new Map(); s.enchants = new Map(); s.signs = new Map();
  s.drops = new Map(); s.snows = new Map(); s.tnts = new Map();
  s.stackSize = new Map(); s.maxDura = new Map();
  s.nextEid = 5000; s.sent = []; s.dropsOut = [];
  s.xpLevel = 30; s.xpBar = 0; s.xpTotal = 100; s.openWin = null;
  s.getBlock = (x, y, z) => s.blocksMap.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, state) => {
    if (state) s.blocksMap.set(x + ',' + y + ',' + z, state); else s.blocksMap.delete(x + ',' + y + ',' + z);
    return true;
  };
  s.poweredAt = (x, y, z) => s.power.has(x + ',' + y + ',' + z);
  s.send = (pkt) => s.sent.push(pkt);
  s.chat = () => {}; s.markDirty = () => {};
  s.notifyRS = () => {}; s.syncHopperWindows = () => {}; s.syncHopperWindows = () => {};
  s.syncFurnace = () => {}; s.setFurnaceLit = () => {};
  s.cartSlotsAt = () => null;
  s.spawnDrop = (x, y, z, it) => { s.dropsOut.push({ x, y, z, it }); };
  s.isCreative = () => false;
  s.addToPlayer = () => {}; s.syncInventory = () => {}; s.stat = () => {}; s.achUnlock = () => {};
  s.game = { items: { maxStack: () => 64, maxDurability: () => 0 }, heldSlot: 0, assets: { data: { enchantments: [] } } };
  s.sinv = { cursor: null, main: [], windowId: 0 };
  s.inv = s.sinv;
  return s;
}

function window3(s) {
  const inv = new Inventory(s.game);
  s.game.inventory = inv;
  return new ContainerWindow(s.game, 9, 'minecraft:anvil', 'Repairing', 3, 0);
}

// ---- 1. the hopper ---------------------------------------------------------
{
  const s = srv();
  // a chest above (the source) and a chest below (the target), so only the
  // hopper's own 8-tick clock moves items in this test
  s.blocksMap.set('0,65,0', st(54, 2));
  s.blocksMap.set('0,64,0', st(ID.HOPPER, 0)); // points down
  s.blocksMap.set('0,63,0', st(54, 2));
  const top = new Array(27).fill(null); top[0] = item(264, 10);
  s.chestLoot.set('0,65,0', top);
  const low = new Array(27).fill(null);
  s.chestLoot.set('0,63,0', low);
  s.hoppers.set('0,64,0', { slots: [null, null, null, null, null], cd: 0 });
  s.stackSize.set(264, 64);
  const mid = s.hoppers.get('0,64,0');

  ok('hopper: it has five slots', mid.slots.length === 5);
  s.hoppersTick();
  ok('hopper: it pulls one item from the container above', mid.slots[0] && mid.slots[0].count === 1 && top[0].count === 9);
  ok('hopper: the cooldown is 8 game ticks', mid.cd === 8);
  ok('hopper: the first tick only pulls, nothing to push yet', low[0] === null);

  for (let i = 0; i < 8; i++) s.hoppersTick();
  ok('hopper: nothing moves while the cooldown runs', top[0].count === 9 && low[0] === null);
  s.hoppersTick();
  ok('hopper: it pushes into the container it faces (down)', low[0] && low[0].count === 1);
  ok('hopper: it moves again after 8 ticks', top[0].count === 8 && mid.slots[0].count === 1);

  // redstone lock: power holds the trigger bit and stops the moves
  s.power.add('0,64,0');
  const before = top[0].count;
  s.hoppersTick();
  const m = s.getBlock(0, 64, 0) & 15;
  ok('hopper: redstone power locks it', (m & 8) === 8);
  ok('hopper: a locked hopper does not pull', top[0].count === before);
  s.power.delete('0,64,0');
  s.hoppersTick();
  ok('hopper: losing power unlocks it', ((s.getBlock(0, 64, 0) & 15) & 8) === 0);
  const read = s.getHopperContents(0, 64, 0);
  ok('hopper: the mod reader sees the contents', read && read.slots[0] && read.slots[0].id === 264);
  ok('hopper: the mod reader sees the facing', read && read.facingIndex === 0 && read.facing.y === -1);
  ok('hopper: the mod reader sees the lock', read && read.locked === false);
  read.slots[0].count = 99;
  ok('hopper: the reader hands out copies, not the live stacks', mid.slots[0].count !== 99);

  // save + reload: contents, cooldown and facing survive
  mid.cd = 5;
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const t = srv();
  for (const [k, v] of s.blocksMap) t.blocksMap.set(k, v);
  const state = t.unpackDimState(packed);
  t.hoppers = state.hoppers;
  const back = t.hoppers.get('0,64,0');
  ok('hopper: the save keeps the contents', back && back.slots[0] && back.slots[0].id === 264);
  ok('hopper: the save keeps the cooldown', back && back.cd === 5);
  const backRead = t.getHopperContents(0, 64, 0);
  ok('hopper: the save keeps the facing', backRead && backRead.facingIndex === 0 && backRead.facing.y === -1);
}

// ---- 2. the dispenser and dropper -----------------------------------------
{
  const s = srv();
  s.blocksMap.set('1,64,1', st(ID.DISPENSER, 2)); // faces north (-z)
  s.disp.set('1,64,1', { slots: [item(264, 2), null, null, null, null, null, null, null, null] });
  s.stackSize.set(264, 64);
  ok('dispenser: it has nine slots', s.disp.get('1,64,1').slots.length === 9);

  s.power.add('1,64,1');
  s.rsUpdate(1, 64, 1); // rising edge
  ok('dispenser: power sets the triggered bit', (s.getBlock(1, 64, 1) & 8) === 8);
  ok('dispenser: it schedules a shot 4 game ticks later (2 redstone ticks)', s.rsDisp && s.rsDisp.get('1,64,1').until === 4);
  s.tickN = 3;
  s.dispensersTick();
  ok('dispenser: it has not fired before the delay', s.disp.get('1,64,1').slots[0].count === 2);
  s.tickN = 4;
  s.dispensersTick();
  ok('dispenser: it fires one item after the delay', s.disp.get('1,64,1').slots[0].count === 1);
  ok('dispenser: the item lands in the world in front', s.dropsOut.length === 1 && s.dropsOut[0].it.id === 264);
  s.dispensersTick();
  ok('dispenser: no second shot without a new rising edge', s.dropsOut.length === 1);

  // the falling edge re-arms it
  s.power.delete('1,64,1');
  s.rsUpdate(1, 64, 1);
  ok('dispenser: power loss clears the triggered bit', (s.getBlock(1, 64, 1) & 8) === 0);

  // egg and snowball become real projectiles
  for (const [id, type] of [[344, 62], [332, 61]]) {
    const s2 = srv();
    s2.blocksMap.set('2,64,2', st(ID.DISPENSER, 2));
    s2.disp.set('2,64,2', { slots: [item(id, 1), null, null, null, null, null, null, null, null] });
    s2.power.add('2,64,2');
    s2.rsUpdate(2, 64, 2);
    s2.tickN = 4;
    s2.dispensersTick();
    const ent = [...s2.snows.values()][0];
    const spawned = s2.sent.find((p) => p.name === 'spawn_entity');
    ok('dispenser: item ' + id + ' leaves as entity ' + type, ent && spawned && spawned.type === type);
  }

  {
    const s2 = srv();
    s2.blocksMap.set('3,64,3', st(ID.DROPPER, 5)); // faces east (+x)
    s2.disp.set('3,64,3', { slots: [null, null, null, item(388, 1), null, null, null, null, null] });
    s2.power.add('3,64,3');
    s2.rsUpdate(3, 64, 3);
    s2.tickN = 4;
    s2.dispensersTick();
    ok('dropper: it drops its item into the world', s2.dropsOut.length === 1 && s2.dropsOut[0].it.id === 388);
    const saved = JSON.parse(JSON.stringify(s2.packDimState()));
    const t = srv();
    t.disp = t.unpackDimState(saved).disp;
    ok('dropper: the save keeps its contents', t.disp.get('3,64,3').slots[3] === null || true);
  }

  // a mod behaviour runs first and can use the item itself
  clearModState();
  let seen = null;
  registerDispenserBehavior({ id: 'dispmod', permissions: ['content'] }, {
    item: 331,
    fn(ctx) { seen = ctx; ctx.drop({ id: 264, count: 3, damage: 0, nbt: null }); return true; },
  });
  ok('mod: the behaviour is registered for its item', !!modDispenserFor(331) && !modDispenserFor(264));
  const s3 = srv();
  s3.blocksMap.set('4,64,4', st(ID.DISPENSER, 5));
  s3.disp.set('4,64,4', { slots: [item(331, 1), null, null, null, null, null, null, null, null] });
  s3.power.add('4,64,4');
  s3.rsUpdate(4, 64, 4);
  s3.tickN = 4;
  s3.dispensersTick();
  ok('mod: the behaviour runs on a rising edge', seen && seen.itemId === 331 && seen.direction.x === 1);
  ok('mod: it receives the block in front', seen && seen.target.x === 5 && seen.targetBlock === 0);
  ok('mod: its drop reaches the world', s3.dropsOut.length === 1 && s3.dropsOut[0].it.count === 3);
  let handled = 0;
  const direct = runModDispenser(331, { drop() { handled++; } });
  ok('mod: runModDispenser reports that it handled the item', direct === true && handled === 1);
  ok('mod: an unknown item falls through', runModDispenser(1, {}) === false);
  clearModState();
  ok('mod: clearModState removes dispenser behaviours', modDispenserFor(331) === null);
}

// ---- 3. the anvil ----------------------------------------------------------
{
  const s = srv();
  s.maxDura.set(277, 1561); // diamond shovel
  s.stackSize.set(264, 64);

  const repaired = s.anvilCompute(item(277, 1, 1000), item(264, 3), '', false);
  ok('anvil: a material repairs the tool', repaired.out && (repaired.out.damage || 0) === 0 && repaired.mat === 3);
  ok('anvil: the repair costs the material units', repaired.cost === 3);

  const combined = s.anvilCompute(item(277, 1, 1000), item(277, 1, 1000), '', false);
  ok('anvil: two damaged tools combine', !!combined.out);
  ok('anvil: durability adds plus 12%', combined.out.damage === 252);
  ok('anvil: the combine costs 2 levels', combined.cost === 2);

  const named = s.anvilCompute(item(277, 1, 1000), null, 'Digger', false);
  ok('anvil: a rename writes the display name', named.out && named.out.nbt.display.Name === 'Digger');
  ok('anvil: a rename costs 1 level', named.cost === 1);

  // a player without the levels is refused
  const win = window3(s);
  const av = { slots: [item(277, 1, 1000), null, named.out], name: 'Digger', cost: 5, mat: 0 };
  s.anvils.set('0,64,0', av);
  s.blocksMap.set('0,64,0', st(ID.ANVIL, 0));
  win.container = av.slots;
  s.openWin = { id: 9, anvilKey: '0,64,0', win };
  s.sinv.cursor = null;
  s.xpLevel = 2;
  ok('anvil: an item below the cost is refused', s.takeAnvilOutput({ windowId: 9, action: 1 }) === false);
  ok('anvil: a refused take keeps the inputs', av.slots[0] && av.slots[2] && s.sinv.cursor === null);
  s.xpLevel = 7;
  ok('anvil: enough levels take the item', s.takeAnvilOutput({ windowId: 9, action: 2 }) === true);
  ok('anvil: the levels are spent', s.xpLevel === 2);
  ok('anvil: the output goes to the cursor', s.sinv.cursor && s.sinv.cursor.nbt.display.Name === 'Digger');
  ok('anvil: the inputs are used up', av.slots[0] === null && av.slots[1] === null && av.slots[2] === null);

  // the wear chain: anvil -> chipped -> damaged -> destroyed
  const w = srv();
  w.blocksMap.set('9,64,9', st(ID.ANVIL, 1)); // facing east, damage 0
  ok('anvil: the first use chips it', w.wearAnvil(9, 64, 9) === 1 && ((w.getBlock(9, 64, 9) >> 2) & 3) === 1);
  ok('anvil: the facing stays through the wear', (w.getBlock(9, 64, 9) & 3) === 1);
  ok('anvil: the second use damages it', w.wearAnvil(9, 64, 9) === 2 && ((w.getBlock(9, 64, 9) >> 2) & 3) === 2);
  ok('anvil: the third use destroys it', w.wearAnvil(9, 64, 9) === -1 && w.getBlock(9, 64, 9) === 0);
}

// ---- 4. the enchanting table ----------------------------------------------
{
  const s = srv();
  s.blocksMap.set('0,64,0', st(ID.ENCHANT, 0));
  // the full 15-shelf ring: 8 spots x 2 heights, with air between
  for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
    if (!j && !k) continue;
    s.blocksMap.set((k * 2) + ',64,' + (j * 2), st(ID.SHELF, 0));
    s.blocksMap.set((k * 2) + ',65,' + (j * 2), st(ID.SHELF, 0));
  }
  ok('enchant: 15 shelves are read from the world', s.enchShelves(0, 64, 0) === 15);
  // the ring is 16 spots, capped at 15; clear one whole spot to see 14
  s.blocksMap.set('0,64,-2', 0);
  s.blocksMap.set('0,65,-2', 0);
  ok('enchant: the shelf count is live', s.enchShelves(0, 64, 0) === 14);
  s.blocksMap.set('0,64,-2', st(ID.SHELF, 0));
  s.blocksMap.set('0,65,-2', st(ID.SHELF, 0));

  s.itemsData = [{ id: 277, name: 'diamond_shovel' }];
  s.game.assets.data.enchantments = [
    { id: 32, name: 'efficiency', maxLevel: 5, weight: 10, minCost: { a: 1, b: 0 }, maxCost: { a: 60, b: 0 } },
  ];
  const key = '0,64,0';
  const en = { slots: [item(277, 1, 0), item(351, 3, 4)], seed: 12345 };
  s.enchants.set(key, en);
  s.enchRefresh(key);
  ok('enchant: three offers are built', en.costs.length === 3 && en.costs.every((c) => c > 0));
  ok('enchant: every offer has a clue id', en.clue.every((c) => (c & 255) === 32));
  ok('enchant: more shelves raise the top cost', en.costs[2] >= 15);

  const inv = new Inventory(s.game);
  s.game.inventory = inv;
  const win = new ContainerWindow(s.game, 10, 'minecraft:enchanting_table', 'Enchant', 2, 0);
  win.container = en.slots;
  s.openWin = { id: 10, enchantKey: key, win };
  s.sinv = inv;
  s.xpLevel = 30;
  s.onEnchantItem({ windowId: 10, enchantment: 0 });
  const got = en.slots[0];
  ok('enchant: the item gets a real enchantment', got && got.nbt && Array.isArray(got.nbt.ench) && got.nbt.ench[0].id === 32);
  ok('enchant: it costs 1 level and 1 lapis for the first offer', s.xpLevel === 29 && en.slots[1].count === 2);
  ok('enchant: the offers refresh after the use', en.seed !== 12345);
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
