// Brewing stand save/load: 5 slots (3 bottles, ingredient, blaze powder),
// brew timer, active ingredient and fuel round-trip through packDimState /
// unpackDimState (the real save path), old 4-slot saves migrate, and an
// interrupted brew finishes after reload.
// Run: node tests/test-brewing-save263.mjs
import { LocalServer } from '../app/js/local/server.js';

let fails = 0, checks = 0;
const ok = (name, cond, detail = '') => {
  checks++;
  if (cond) console.log('ok   ' + name);
  else { fails++; console.log('FAIL ' + name + (detail ? ': ' + detail : '')); }
};
const item = (id, count = 1, damage = 0) => ({ id, count, damage, nbt: null });
const BREWING_STATE = 117 << 4; // legacy brewing stand id 117, meta 0

function srv() {
  const s = Object.create(LocalServer.prototype);
  s.tickN = 0; s.dim = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  s.furnaces = new Map(); s.chestLoot = new Map();
  s.hoppers = new Map(); s.disp = new Map(); s.brews = new Map(); s.beacons = new Map();
  s.anvils = new Map(); s.enchants = new Map(); s.signs = new Map();
  s.campfires = new Map(); s.shulkers = new Map(); s.conduits = new Map();
  s.packArrow = (id, a) => a;
  s.listMobsForPack = () => [];
  s.send = () => {}; s.chat = () => {}; s.markDirty = () => {};
  s.setFurnaceLit = () => {}; s.syncFurnace = () => {};
  s.syncHopperWindows = () => {}; s.notifyRS = () => {};
  s.openWin = null;
  s.isCreative = () => false;
  s.hardcore = false;
  s.getBlock = (x, y, z) => (y === 64 ? BREWING_STATE : 0);
  s.setBlock = () => {};
  s.blocks = []; s.itemsData = [];
  s.game = { items: { maxStack: () => 64 }, heldSlot: 0 };
  return s;
}

function saveRoundTrip(s) {
  s.packDimState = LocalServer.prototype.packDimState;
  s.unpackDimState = LocalServer.prototype.unpackDimState;
  const packed = JSON.parse(JSON.stringify(s.packDimState()));
  const t = srv();
  const state = t.unpackDimState(packed);
  t.brews = state.brews;
  return { packed, t };
}

// ---- 1. mid-brew state round-trips and finishes after reload ---------------
{
  const s = srv();
  const key = '1,64,1';
  const b = s.normalizeBrew({
    slots: [item(373, 1, 0), null, null, item(372, 2), item(377, 1)],
    time: 0, ing: null, fuel: 0,
  });
  s.brews.set(key, b);
  // first tick starts the batch and consumes the blaze powder into fuel 20
  s.brewsTick();
  ok('brew starts on the first tick', b.time === 400 && b.fuel === 20,
    `time=${b.time} fuel=${b.fuel}`);
  ok('blaze powder is consumed into the fuel reserve', b.slots[4] === null,
    JSON.stringify(b.slots[4]));
  for (let i = 0; i < 100; i++) s.brewsTick();
  ok('brew is mid-way before saving', b.time === 300 && b.fuel === 20,
    `time=${b.time} fuel=${b.fuel}`);

  const { packed, t } = saveRoundTrip(s);
  const plain = packed.brews[key];
  ok('packDimState writes the brew as a plain object with fuel and time',
    plain && plain.time === 300 && plain.fuel === 20 && plain.slots.length === 5,
    JSON.stringify(plain && { time: plain.time, fuel: plain.fuel, n: plain.slots && plain.slots.length }));
  const back = t.brews.get(key);
  ok('brewing stand slots are a 5-slot array after reload',
    back && Array.isArray(back.slots) && back.slots.length === 5);
  ok('reload keeps the bottle slot', back.slots[0] && back.slots[0].id === 373 && back.slots[0].damage === 0);
  ok('reload keeps the second/third empty bottle slots', back.slots[1] === null && back.slots[2] === null);
  ok('reload keeps the ingredient stack', back.slots[3] && back.slots[3].id === 372 && back.slots[3].count === 2);
  ok('reload keeps the empty fuel slot', back.slots[4] === null);
  ok('reload keeps the brew timer and active ingredient', back.time === 300 && back.ing === 372,
    `time=${back.time} ing=${back.ing}`);
  ok('reload keeps the fuel reserve', back.fuel === 20);

  // finish the interrupted brew after reload: 300 more ticks
  for (let i = 0; i < 299; i++) t.brewsTick();
  ok('brew is still running one tick before the end', back.time === 1 && back.slots[0].damage === 0,
    `time=${back.time} dmg=${back.slots[0].damage}`);
  t.brewsTick();
  ok('reloaded brew finishes on time into an awkward potion',
    back.time === 0 && back.slots[0] && back.slots[0].id === 373 && back.slots[0].damage === 16,
    JSON.stringify(back.slots[0]));
  ok('finishing consumes one ingredient', back.slots[3] && back.slots[3].count === 1);
  ok('finishing uses one unit of fuel', back.fuel === 19, `fuel=${back.fuel}`);
}

// ---- 2. old 4-slot saves migrate safely and can brew after reload ---------
{
  const t = srv();
  t.unpackDimState = LocalServer.prototype.unpackDimState;
  const oldKey = '2,64,2';
  const state = t.unpackDimState({
    brews: {
      [oldKey]: { slots: [item(373, 1, 0), null, null, item(372, 1)], time: 0, ing: null },
    },
  });
  t.brews = state.brews;
  const b = t.brews.get(oldKey);
  ok('old 4-slot save loads as 5 slots', b && Array.isArray(b.slots) && b.slots.length === 5,
    JSON.stringify(b && b.slots && b.slots.length));
  ok('old save keeps bottles and ingredient', b.slots[0] && b.slots[0].id === 373 &&
    b.slots[3] && b.slots[3].id === 372);
  ok('old save gets a null fuel slot and fuel 0', b.slots[4] === null && b.fuel === 0,
    `slot4=${JSON.stringify(b.slots[4])} fuel=${b.fuel}`);

  // no blaze powder: the stand has a valid mix but cannot start
  for (let i = 0; i < 5; i++) t.brewsTick();
  ok('a migrated stand without blaze powder does not start', b.time === 0 && b.slots[0].damage === 0,
    `time=${b.time}`);

  // add blaze powder and it starts and completes
  b.slots[4] = item(377, 1);
  t.brewsTick();
  ok('adding blaze powder starts the migrated stand', b.time === 400 && b.fuel === 20 && b.slots[4] === null,
    `time=${b.time} fuel=${b.fuel}`);
  for (let i = 0; i < 400; i++) t.brewsTick();
  ok('migrated stand brews awkward after reload',
    b.time === 0 && b.slots[0] && b.slots[0].damage === 16 && b.slots[3] === null,
    JSON.stringify({ time: b.time, slot0: b.slots[0], ing: b.slots[3] }));
}

// ---- 3. empty brews, clamps and full-timer edge values ---------------------
{
  const s = srv();
  const { packed, t } = saveRoundTrip(s);
  ok('empty brews save as an empty object', packed.brews && Object.keys(packed.brews).length === 0);
  ok('empty brews reload as an empty Map', t.brews instanceof Map && t.brews.size === 0);

  const n = s.normalizeBrew({ slots: [], time: -5, fuel: -3 });
  ok('normalizeBrew clamps time/fuel and pads slots to 5',
    n.slots.length === 5 && n.time === 0 && n.fuel === 0 && n.ing === null);
  const hi = s.normalizeBrew({ slots: [null, null, null, null, null], time: 999, fuel: 20, ing: 372 });
  ok('normalizeBrew clamps time at 400 and keeps max fuel', hi.time === 400 && hi.fuel === 20 && hi.ing === 372);

  // full timer and full fuel survive a save/load byte for byte
  const key = '3,64,3';
  s.brews.set(key, { slots: [item(373, 1, 0), null, null, item(372, 1), item(377, 1)], time: 400, ing: 372, fuel: 20 });
  const rt = saveRoundTrip(s);
  const back = rt.t.brews.get(key);
  ok('timer 400 and fuel 20 survive the save',
    back && back.time === 400 && back.fuel === 20 && back.ing === 372 && back.slots[4] && back.slots[4].id === 377,
    JSON.stringify(back && { time: back.time, fuel: back.fuel, ing: back.ing, fuelSlot: back.slots[4] }));
}

console.log('\n' + checks + ' checks, ' + fails + ' failed');
process.exit(fails ? 1 : 0);
