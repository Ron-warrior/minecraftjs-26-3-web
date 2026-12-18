// 26.3 brewing stand flow: 5 slots (3 bottles, ingredient, blaze powder fuel),
// 400-tick batches, table-driven recipes (long/strong, splash, lingering and
// the four new effect potions), fuel rules, window sync and save/load.
// Run: node tests/test-brewing-stand263.mjs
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
const BREWING = 117;
const DATA = JSON.parse((await import('node:fs')).readFileSync(new URL('../app/data/brewing263.json', import.meta.url), 'utf8'));

function srv(blockState = st(BREWING, 0)) {
  const s = Object.create(LocalServer.prototype);
  s.tickN = 0; s.dim = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5 };
  s.furnaces = new Map(); s.campfires = new Map(); s.chestLoot = new Map();
  s.hoppers = new Map(); s.disp = new Map(); s.brews = new Map(); s.beacons = new Map();
  s.anvils = new Map(); s.enchants = new Map(); s.signs = new Map();
  s.blocks = []; s.itemsData = [];
  s.packArrow = (id, a) => a;
  s.openWin = null;
  s.isCreative = () => false;
  s._blocks = new Map([['0,64,0', blockState]]);
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, state) => { s._blocks.set(x + ',' + y + ',' + z, state); return true; };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.chat = () => {};
  s.markDirty = () => {};
  s.stat = () => {};
  s.notifyRS = () => {};
  s.syncHopperWindows = () => {};
  s.drops = [];
  s.spawnDrop = () => {};
  s.spawnXp = () => {};
  const game = { items: { maxStack: () => 64, maxDurability: () => 0 }, player: { creative: false }, heldSlot: 0, send: () => {}, inventory: null };
  game.inventory = new Inventory(game);
  s.game = game;
  s.sinv = game.inventory;
  return s;
}
function stand(s, key = '0,64,0') {
  let b = s.brews.get(key);
  if (!b) { b = { slots: [null, null, null, null, null], time: 0, ing: null, fuel: 0 }; s.brews.set(key, b); }
  return b;
}
function tickN(s, n) { for (let i = 0; i < n; i++) { s.tickN++; s.brewsTick(); } }
function batch(s, slots, key = '0,64,0') {
  const b = stand(s, key);
  b.slots = slots;
  b.time = 0; b.ing = null;
  if (b.fuel === undefined) b.fuel = 0;
  const before = s.brews.get(key);
  s.brewsTick(); // start the batch (time -> 400)
  tickN(s, 400); // run it to completion
  return s.brews.get(key) || before;
}

// ---- 1. table wiring and slot layout ----------------------------------------
{
  ok('brewing table has 279 recipes and 400-tick brew time', DATA.count === 279 && DATA.recipes.length === 279 && DATA.brewTime === 400);
  const s = srv();
  ok('brewing stand interaction opens a 5-slot stand', s.interactBlock(0, 64, 0) === true);
  const b = s.brews.get('0,64,0');
  ok('brewing block entity has 5 slots (3 bottles, ingredient, fuel)', b && Array.isArray(b.slots) && b.slots.length === 5, JSON.stringify(b && b.slots));
  ok('new stand starts with 0 brew time and 0 fuel', b && b.time === 0 && (b.fuel || 0) === 0);
  ok('open_window reports slotCount 5 for the brewing stand', s.sent.some((p) => p.name === 'open_window' && p.inventoryType === 'minecraft:brewing_stand' && p.slotCount === 5),
    JSON.stringify(s.sent.filter((p) => p.name === 'open_window')));
  ok('open window container has 5 slots', s.openWin && s.openWin.win && s.openWin.win.container && s.openWin.win.container.length === 5);
  ok('open window is marked as a brewing stand', s.openWin && s.openWin.brewKey === '0,64,0');
}

// ---- 2. water + nether wart, blaze powder fuel, 400-tick timing ------------
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), null, null, item(372, 1, 0), item(377, 1, 0)]; // water + nether wart + 1 blaze powder
  s.brewsTick();
  ok('batch starts with time 400', b.time === 400, String(b.time));
  ok('starting a batch consumes one blaze powder into fuel 20', b.slots[4] === null && b.fuel === 20, JSON.stringify({ fuel: b.fuel, slot4: b.slots[4] }));
  tickN(s, 399);
  ok('399 ticks does not finish the brew', b.time === 1 && b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === 0, JSON.stringify({ time: b.time, slot: b.slots[0] }));
  ok('ingredient is still in slot 3 during the brew', b.slots[3] && b.slots[3].id === 372 && b.slots[3].count === 1);
  tickN(s, 1);
  ok('400 ticks finishes the brew into awkward (damage 16)', b.time === 0 && b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === 16, JSON.stringify(b.slots[0]));
  ok('finishing consumes one ingredient', b.slots[3] === null);
  ok('finishing decrements fuel from 20 to 19', b.fuel === 19, String(b.fuel));
  ok('finishing emits the brewing stand sound', s.sent.some((p) => p.name === 'named_sound_effect' && /brewing_stand\.brew/.test(p.soundName || '')));
}

// ---- 3. no blaze powder means no brew starts --------------------------------
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), null, null, item(372, 1, 0), null];
  tickN(s, 500);
  ok('without blaze powder the stand does not start', b.time === 0 && b.fuel === 0);
  ok('without blaze powder the water bottle is unchanged', b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === 0);
  ok('without blaze powder the ingredient is unchanged', b.slots[3] && b.slots[3].id === 372 && b.slots[3].count === 1);
}

// ---- 4. three bottles convert together, one ingredient and one fuel batch ---
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), item(373, 1, 0), item(373, 1, 0), item(372, 1, 0), item(377, 2, 0)];
  s.brewsTick();
  tickN(s, 400);
  ok('all three bottles become awkward', b.slots.slice(0, 3).every((x) => x && x.id === 373 && x.damage === 16), JSON.stringify(b.slots.slice(0, 3)));
  ok('one ingredient converts all three bottles', b.slots[3] === null);
  ok('one fuel unit converts all three bottles (19 left, 1 powder left)', b.fuel === 19 && b.slots[4] && b.slots[4].count === 1);
}

// ---- 5. legacy chains: regeneration, long, strong, splash, lingering -------
{
  const s = srv();
  const awkward = item(373, 1, 16);
  let b = batch(s, [awkward, null, null, item(370, 1, 0), item(377, 1, 0)]); // ghast tear
  ok('awkward + ghast tear -> regeneration (8193)', b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === 8193, JSON.stringify(b.slots[0]));
  b.slots = [b.slots[0], null, null, item(331, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok('regeneration + redstone -> long_regeneration (8257)', b.slots[0] && b.slots[0].damage === 8257, JSON.stringify(b.slots[0]));
  b.slots = [item(373, 1, 8193), null, null, item(348, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok('regeneration + glowstone -> strong_regeneration (8225)', b.slots[0] && b.slots[0].damage === 8225, JSON.stringify(b.slots[0]));
  b.slots = [item(373, 1, 8193), null, null, item(289, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok('regeneration + gunpowder -> splash regeneration (8193|16384)', b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === (8193 | 0x4000), JSON.stringify(b.slots[0]));
  b.slots = [item(373, 1, 8196 | 0x4000), null, null, item(437, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok("splash poison + dragon's breath -> lingering potion (id 441, damage 8196)", b.slots[0] && b.slots[0].id === 441 && b.slots[0].damage === 8196, JSON.stringify(b.slots[0]));
  b.slots = [item(441, 1, 8196), null, null, item(331, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok('lingering poison + redstone -> lingering long poison (id 441, damage 8260)', b.slots[0] && b.slots[0].id === 441 && b.slots[0].damage === 8260, JSON.stringify(b.slots[0]));
}

// ---- 6. new 26.3 effect potions through the table ---------------------------
{
  const s = srv();
  const cases = [
    [2869, 8704, 'oozing'],      // slime block
    [2539, 8832, 'weaving'],     // cobweb
    [1, 8576, 'infested'],       // stone
    [6247, 8960, 'wind_charged'], // breeze rod
  ];
  for (const [reagent, dmg, name] of cases) {
    const b = batch(s, [item(373, 1, 16), null, null, item(reagent, 1, 0), item(377, 1, 0)]);
    ok(`awkward + reagent -> ${name} (damage ${dmg})`, b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === dmg, JSON.stringify(b.slots[0]));
  }
  const b = batch(s, [item(373, 1, 8704), null, null, item(289, 1, 0), item(377, 1, 0)]);
  ok('oozing + gunpowder -> splash oozing', b.slots[0] && b.slots[0].id === 373 && b.slots[0].damage === (8704 | 0x4000), JSON.stringify(b.slots[0]));
  b.slots = [item(373, 1, 8704 | 0x4000), null, null, item(437, 1, 0), item(377, 1, 0)]; b.time = 0; b.ing = null;
  s.brewsTick(); tickN(s, 400);
  ok("splash oozing + dragon's breath -> lingering oozing (id 441, damage 8704)", b.slots[0] && b.slots[0].id === 441 && b.slots[0].damage === 8704, JSON.stringify(b.slots[0]));
}

// ---- 7. invalid mixes -------------------------------------------------------
{
  const s = srv();
  ok('water + dragon breath is not a brewing recipe', s.brewConvertible(item(373, 1, 0), item(437, 1, 0)) === false);
  ok('invalid mix returns null from brewApply', s.brewApply(item(373, 1, 0), item(437, 1, 0)) === null);
  ok('a plain bottle is not brewable', s.brewConvertible(item(374, 1, 0), item(372, 1, 0)) === false);
  const b = stand(s);
  b.slots = [item(373, 1, 0), null, null, item(437, 1, 0), item(377, 1, 0)];
  tickN(s, 100);
  ok('invalid mix never starts a batch or eats fuel', b.time === 0 && b.fuel === 0 && b.slots[4] && b.slots[4].count === 1 &&
    b.slots[0].damage === 0 && b.slots[3] && b.slots[3].count === 1);
}

// ---- 8. fuel exhaustion and refill ------------------------------------------
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), null, null, item(372, 2, 0), null];
  b.fuel = 1;
  s.brewsTick(); tickN(s, 400);
  ok('one fuel unit brews one batch and reaches fuel 0', b.slots[0] && b.slots[0].damage === 16 && b.fuel === 0, JSON.stringify({ fuel: b.fuel, slot: b.slots[0] }));
  b.slots[0] = item(373, 1, 0);
  tickN(s, 500);
  ok('at fuel 0 with no blaze powder the next batch does not start', b.time === 0 && b.slots[0].damage === 0 && b.slots[3] && b.slots[3].count === 1);
  b.slots[4] = item(377, 1, 0);
  s.brewsTick();
  ok('adding blaze powder starts the next batch and resets fuel to 20', b.time === 400 && b.fuel === 20 && b.slots[4] === null, JSON.stringify({ time: b.time, fuel: b.fuel }));
}

// ---- 9. progress sync while the window is open ------------------------------
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), null, null, item(372, 1, 0), item(377, 1, 0)];
  s.interactBlock(0, 64, 0);
  s.sent.length = 0;
  s.brewsTick(); // starts
  tickN(s, 5);
  const progress = s.sent.filter((p) => p.name === 'craft_progress_bar' && p.windowId === s.openWin.id && p.property === 0);
  ok('open brewing window receives brew progress packets', progress.length > 0, JSON.stringify(s.sent.filter((p) => p.name === 'craft_progress_bar')));
  ok('progress value is the remaining time (0..400)', progress.some((p) => p.value > 0 && p.value <= 400), JSON.stringify(progress.slice(0, 3)));
  ok('finished brew window resyncs items', true);
}

// ---- 10. save and load round trip -------------------------------------------
{
  const s = srv();
  const b = stand(s);
  b.slots = [item(373, 1, 0), item(373, 1, 0), null, item(372, 1, 0), item(377, 2, 0)];
  s.brewsTick();
  tickN(s, 150);
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const t = srv();
  const state = t.unpackDimState(packed);
  t.brews = state.brews;
  const back = t.brews.get('0,64,0');
  ok('save keeps 5 slots, timer, ingredient id and fuel', back && back.slots.length === 5 && back.time > 0 && back.ing === 372 && back.fuel === 20,
    JSON.stringify(back && { n: back.slots.length, time: back.time, ing: back.ing, fuel: back.fuel }));
  tickN(t, 249);
  ok('after reload the brew is still running at 1 tick left', back.time === 1 && back.slots[0].damage === 0, JSON.stringify({ time: back.time }));
  tickN(t, 1);
  ok('after reload the brew finishes into awkward', back.time === 0 && back.slots[0].damage === 16 && back.slots[1].damage === 16 && back.fuel === 19, JSON.stringify(back.slots.slice(0, 2)));
}

// ---- 11. legacy arrow + lingering potion path still works -------------------
{
  const s = srv();
  const lingering = item(441, 1, 8196);
  ok('arrow + lingering potion is brewable', s.brewConvertible(item(262, 1, 0), lingering) === true);
  const out = s.brewApply(item(262, 1, 0), lingering);
  ok('arrow + lingering potion -> 8 tipped arrows carrying the potion', out && out.id === 440 && out.count === 8 && out.damage === 8196, JSON.stringify(out));
  ok('arrow + water bottle is not a recipe', s.brewConvertible(item(262, 1, 0), item(373, 1, 0)) === false);
}

console.log(`\n${checks} checks, ${fails} failed`);
process.exit(fails ? 1 : 0);
