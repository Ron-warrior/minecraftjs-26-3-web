// Furnace minecart fuel reads the real 26.3 item tag furnace_minecart_fuel.
// Run: node tests/test-minecart-tags263.mjs
import {
  placeCart263, fuelCart263, furnaceMinecartFuels263,
} from '../app/js/local/vanilla26/minecarts263.js';
import { initEntities263 } from '../app/js/world/entities263.js';
import { tag263, hasTag263 } from '../app/js/local/vanilla26/tags263.js';
import fs from 'node:fs';

const root = new URL('../', import.meta.url).pathname;
initEntities263(JSON.parse(fs.readFileSync(root + 'app/data/mc263-entities.json', 'utf8')));

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const item = (id, count = 1, damage = 0, extra = {}) => ({ id, count, damage, nbt: null, ...extra });

function makeServer() {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], drops: new Map(), carts: new Map(), nextEid: 1000, tickN: 1,
    pos: { x: 1.5, y: 64.35, z: 1.5, yaw: 0, pitch: 0, onGround: true },
    rules: {}, gameMode: 0, health: 20, creative: false,
    ridingCart: -1, ridingBoat: -1, ridingHorse: -1, ridingPig: -1,
    sinv: { main: new Array(36).fill(null) }, stackSize: new Map(),
    game: { heldSlot: 0, handlePacket() {}, items: { maxStack: () => 64 } },
    world,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); return true; },
    blockDef() { return { boundingBox: 'empty' }; },
    isRailAt(x, y, z) { const id = (this.getBlock(x, y, z) >> 4) & 0xfff; return id === 66 || id === 27 || id === 28 || id === 157; },
    isCreative() { return !!this.creative; },
    syncInventory() { this.synced = (this.synced || 0) + 1; },
    markDirty() { this.dirty = (this.dirty || 0) + 1; },
    stat() { return 0; }, achUnlock() {}, notifyRS() {}, chunkLoaded() { return true; },
    spawnDrop() { return this.nextEid++; },
    itemId263ForDrop() { return null; },
  };
  s.sinv.game = s.game;
  s.game.inventory = s.sinv;
  return s;
}

// ---- the real 26.3 tag ------------------------------------------------------
const fuels = furnaceMinecartFuels263();
ok('furnace_minecart_fuel resolves to coal + charcoal',
  JSON.stringify(fuels.slice().sort()) === JSON.stringify(['charcoal', 'coal']), JSON.stringify(fuels));
ok('furnace_minecart_fuel matches tag263()', JSON.stringify(fuels) === JSON.stringify(tag263('item', 'furnace_minecart_fuel')));
ok('coal is furnace minecart fuel', hasTag263('item', 'furnace_minecart_fuel', 'coal'));
ok('charcoal is furnace minecart fuel', hasTag263('item', 'furnace_minecart_fuel', 'charcoal'));
ok('stick is not furnace minecart fuel', !hasTag263('item', 'furnace_minecart_fuel', 'stick'));
ok('stone is not furnace minecart fuel', !hasTag263('item', 'furnace_minecart_fuel', 'stone'));

function cart(s) {
  s.setBlock(5, 64, 5, 66 << 4);
  s.sinv.main[0] = item(343);
  placeCart263(s, 5, 64, 5, 343);
  return [...s.carts][0];
}

// ---- legacy coal id 263 -----------------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  s.sinv.main[0] = item(263, 3);
  fuelCart263(s, fid);
  ok('coal (id 263) adds 3,600 fuel', fc.fuel === 3600, String(fc.fuel));
  ok('coal is consumed once', s.sinv.main[0] && s.sinv.main[0].count === 2);
  ok('furnace cart stores push away from the player for the next tick',
    !!fc.push && fc.push.x > 0 && fc.push.z > 0 && fc.push.y === 0);
}

// ---- 26.3 charcoal row 6044 -------------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  s.sinv.main[0] = item(6044, 2);
  fuelCart263(s, fid);
  ok('charcoal (id 6044) adds 3,600 fuel', fc.fuel === 3600, String(fc.fuel));
  ok('charcoal is consumed once', s.sinv.main[0] && s.sinv.main[0].count === 1);
}

// ---- 1.8 coal:1 is charcoal -------------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  s.sinv.main[0] = item(263, 1, 1);
  fuelCart263(s, fid);
  ok('legacy coal:1 (charcoal) adds 3,600 fuel', fc.fuel === 3600 && s.sinv.main[0] === null, String(fc.fuel));
}

// ---- stacks carrying a 26.3 name -------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  s.sinv.main[0] = item(9999, 4, 0, { name: 'minecraft:coal' });
  fuelCart263(s, fid);
  ok('held stack named minecraft:coal adds fuel', fc.fuel === 3600 && s.sinv.main[0].count === 3, String(fc.fuel));
  s.sinv.main[0] = item(9998, 2, 0, { name263: 'charcoal' });
  fuelCart263(s, fid);
  ok('held stack named263 charcoal adds fuel', fc.fuel === 7200 && s.sinv.main[0].count === 1, String(fc.fuel));
}

// ---- non-fuel stacks are ignored -------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  s.sinv.main[0] = item(280, 5, 0, { name: 'stick' });
  fuelCart263(s, fid);
  ok('stick (named, not in tag) is ignored', fc.fuel === 0 && s.sinv.main[0].count === 5, String(fc.fuel));
  s.sinv.main[0] = item(1, 1);
  fuelCart263(s, fid);
  ok('stone (legacy id) is ignored', fc.fuel === 0 && s.sinv.main[0].count === 1 && s.sinv.main[0] !== null);
  s.sinv.main[0] = item(280, 1);
  fuelCart263(s, fid);
  ok('stick (legacy id) is ignored', fc.fuel === 0 && s.sinv.main[0] !== null);
}

// ---- cap at 32,000 ----------------------------------------------------------
{
  const s = makeServer();
  const [fid, fc] = cart(s);
  fc.fuel = 32000;
  s.sinv.main[0] = item(263, 1);
  fuelCart263(s, fid);
  ok('furnace cart fuel caps at 32,000', fc.fuel === 32000 && s.sinv.main[0].count === 1, String(fc.fuel));
  fc.fuel = 30000;
  fuelCart263(s, fid);
  ok('fuel above the cap after adding is refused', fc.fuel === 30000 && s.sinv.main[0].count === 1, String(fc.fuel));
  fc.fuel = 28400;
  fuelCart263(s, fid);
  ok('fuel that fits under the cap is added', fc.fuel === 32000 && s.sinv.main[0] === null, String(fc.fuel));
}

console.log(`minecart tags 263: ${passed} passed, ${failed} failed`);
if (failed) { console.log('FAILURES:\n' + failures.join('\n')); process.exit(1); }
