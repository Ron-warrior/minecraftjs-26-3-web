// Parity rules for block breaking, from the reference docs
// (docs/sword-mining-fixes-2026-10-25.md, docs/fluid-breaking-parity.md,
// docs/placement-tooltip-sprint-parity.md).
//
// 1. Swords: vanilla 13w25b (1.6.1+) makes all swords unable to break blocks in
//    Creative mode; Survival swords still mine (fast cobweb, normal stone).
//    Applied in LocalServer.onDig, which is the one place a break lands.
// 2. Fluid: the 1.13+ "replace the broken block with the existing fluid" rule
//    does not exist in this 1.8 engine. The 1.8 rule is kept: the cell becomes
//    air (kelp is the one water-state exception) and the fluid pass flows in.
// Run: node tests/test-parity-worldrules.mjs
import { LocalServer, isSwordStack } from '../app/js/local/server.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };

const STONE = 1, COBWEB = 30, FIRE = 51, KELP = 252, WATER = 8, WATER_S = 9; // ids per server.js B table (8 flowing, 9 still)
const IRON_SWORD = 267, WOOD_SWORD = 268, STONE_SWORD = 272, DIAMOND_SWORD = 276, GOLD_SWORD = 283;
const DIAMOND_PICK = 278;
const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, extra = {}) => ({ id, count: 1, damage: 0, nbt: null, ...extra });

// ---- harness: a LocalServer with a flat block map and the world writes stubbed
function mkServer(gameMode) {
  const s = Object.create(LocalServer.prototype);
  s.gameMode = gameMode;
  s.game = { username: 'Test', heldSlot: 0, gameMode };
  s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5;
  s.fx = new Map();
  s.rules = { keepInventory: false, randomTickSpeed: 3 };
  s.pos = { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0, onGround: true };
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.drops = [];
  s.stats = {}; s.achs = new Set(); s.nextEid = 1000;
  s.maxDura = new Map();
  s._blocks = new Map();
  s._fluidWakes = 0;
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, state) => { s._blocks.set(x + ',' + y + ',' + z, state); s._fluidWakes++; };
  s.blockDef = () => ({ hardness: 1.5, harvestTools: null, material: 'rock' });
  s.itemToBlock = () => -1;
  s.digSound = () => 'stone';
  s.dropForBlock = (id) => s.drops.push(id);
  s.popPaintings = () => {}; s.popFrames = () => {}; s.popPaintings2 = () => {};
  s.doorPairClear = () => {}; s.bedPairClear = () => {};
  s.syncInventory = () => {};
  s.stat = () => {};
  s.achUnlock = () => {};
  s.addExhaustion = () => {};
  s.teleportEgg = () => {};
  s.eggHatch = new Set();
  return s;
}
const dig = (s, status, x = 5, y = 64, z = 5) => s.onDig({ status, location: { x, y, z } });

// ---- 1. the sword identity list: all five vanilla materials ------------------
for (const [id, label] of [[WOOD_SWORD, 'wood'], [STONE_SWORD, 'stone'], [IRON_SWORD, 'iron'], [GOLD_SWORD, 'gold'], [DIAMOND_SWORD, 'diamond']]) {
  assert(isSwordStack(item(id)) === true, `${label} sword is a sword stack`);
}
assert(isSwordStack(null) === false, 'an empty hand is not a sword stack');
assert(isSwordStack(item(DIAMOND_PICK)) === false, 'a pickaxe is not a sword stack');
assert(isSwordStack({ id: 900, name: 'examplemod_ruby_sword' }) === true, 'a named mod sword is a sword stack');

// ---- 2. Creative: every sword refuses the break, the block is echoed back ---
for (const [id, label] of [[WOOD_SWORD, 'wood'], [STONE_SWORD, 'stone'], [IRON_SWORD, 'iron'], [GOLD_SWORD, 'gold'], [DIAMOND_SWORD, 'diamond']]) {
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = item(id);
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === st(STONE), `Creative + ${label} sword: block survives the break (13w25b)`);
  const echo = s.sent.filter((p) => p.name === 'block_change' && p.location.x === 5 && p.location.y === 64 && p.location.z === 5);
  assert(echo.length === 1 && echo[0].state === st(STONE), `Creative + ${label} sword: the real block is sent back (no silent hole)`);
  assert(s.drops.length === 0, `Creative + ${label} sword: nothing drops`);
}
{
  // status 2 (the survival "finish" packet) is also refused in Creative
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = item(IRON_SWORD);
  dig(s, 2);
  assert(s.getBlock(5, 64, 5) === st(STONE), 'Creative + sword, status 2: still no break');
}
{
  // a named mod sword is refused too
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = { id: 900, name: 'examplemod_ruby_sword', count: 1, damage: 0 };
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === st(STONE), 'Creative + named mod sword: no break');
}

// ---- 3. Creative without a sword still breaks instantly --------------------
{
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === 0, 'Creative + empty hand: block breaks instantly');
}
{
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = item(DIAMOND_PICK);
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === 0, 'Creative + pickaxe: block breaks instantly');
  assert(s.drops.length === 1, 'Creative + pickaxe: the break still runs its drop path');
}

// ---- 4. Survival swords still mine ----------------------------------------
{
  const s = mkServer(0);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = item(IRON_SWORD);
  dig(s, 2);
  assert(s.getBlock(5, 64, 5) === 0, 'Survival + iron sword: the sword still mines stone');
  assert(s.drops.length === 1, 'Survival + iron sword: the drop path runs');
}
{
  const s = mkServer(0);
  s._blocks.set('5,64,5', st(COBWEB));
  s.sinv.main[0] = item(IRON_SWORD);
  dig(s, 2);
  assert(s.getBlock(5, 64, 5) === 0, 'Survival + iron sword: cobweb is cut');
}
{
  // a survival break with a sword never echoes the block back (that is the
  // Creative-only refusal)
  const s = mkServer(0);
  s._blocks.set('5,64,5', st(STONE));
  s.sinv.main[0] = item(IRON_SWORD);
  dig(s, 2);
  assert(!s.sent.some((p) => p.name === 'block_change'), 'Survival + sword: no refusal echo');
}

// ---- 4b. fire is the one block a Creative sword may still remove ------------
{
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(FIRE));
  s.sinv.main[0] = item(IRON_SWORD);
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === 0, 'Creative + sword on fire: the fire is removed (extinguish stays in step)');
  assert(!s.sent.some((p) => p.name === 'block_change'), 'Creative + sword on fire: no refusal echo');
}

// ---- 5. 1.8 fluid-on-break rule (stands in for the 1.13 fluid replacement) --
{
  const s = mkServer(1);
  s._blocks.set('5,64,5', st(STONE));
  s._blocks.set('5,65,5', st(WATER));
  dig(s, 0);
  assert(s.getBlock(5, 64, 5) === 0, '1.8 rule: a broken block under water becomes air, not water');
  assert(s._fluidWakes === 1, '1.8 rule: the break writes the cell once, so the fluid pass can flow in');
}
{
  const s = mkServer(0);
  s._blocks.set('5,64,5', st(KELP));
  dig(s, 2);
  assert(s.getBlock(5, 64, 5) === st(WATER_S, 0), 'kelp dug out of water leaves water in its cell (the 1.8 water-state exception)');
}

const total = 5 + 4 + 3 * 5 + 1 + 2 + 1 + 2 + 3 + 2;
if (fails) { console.error(`\n${fails} FAILED`); process.exit(1); }
console.log(`\n${total} checks, 0 failed`);
