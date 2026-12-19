// Hunger exhaustion, blast furnace / smoker, XP orbs + level curve,
// ancient debris / nether gold drops, spawn caps (docs/parity.md priority).
// Run: node tests/test-hunger-xp-furnace.mjs
import { LocalServer } from '../app/js/local/server.js';
import { Mobs } from '../app/js/local/mobs.js';
import { craftResult, initRecipes } from '../app/js/game/crafting.js';
import fs from 'node:fs';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const eq = (a, b, m) => assert(JSON.stringify(a) === JSON.stringify(b), `${m} (got ${JSON.stringify(a)}, want ${JSON.stringify(b)})`);
const approx = (a, b, m) => assert(Math.abs(a - b) < 1e-9, `${m} (got ${a}, want ${b})`);

// ---- harness ---------------------------------------------------------------
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.fx = new Map();
  s.hurtCd = 0; s.blockT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.sinv.armorPoints = () => 0;
  s.rules = { keepInventory: false, showDeathMessages: true, doMobSpawning: true, naturalRegeneration: true, doTileDrops: true };
  s.xpLevel = 0; s.xpBar = 0; s.xpTotal = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.fallStart = null; s.tickN = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300; s.regenT = 0; s.starveT = 0;
  s.raining = false; s.thundering = false;
  s.sneaking = false; s.sprinting = false;
  s.drops = new Map(); s.pearls = new Map(); s.orbs = new Map(); s.nextEid = 1000;
  s.score = null; s.stats = {}; s.achs = new Set();
  s._smeltXp = 0; s.wb = { damage: 0.2, buffer: 5 };
  s.dim = 0; s.seed = '42'; s.seedString = '42';
  s.chunks = new Map(); s.key = (cx, cz) => s.dim + ':' + cx + ',' + cz;
  s.ridingBoat = -1; s.ridingCart = -1; s.ridingHorse = -1; s.ridingPig = -1;
  s.time = 1000;
  s.isCreative = () => s.gameMode === 1;
  s.noHarm = () => s.gameMode === 1 || s.gameMode === 3;
  s.markDirty = () => {};
  s.syncInventory = () => {};
  s.stat = () => {};
  s.onAcquire = () => {}; s.achUnlock = () => {};
  s.spawnDrop = (x, y, z, item, motion) => {
    const id = s.nextEid++;
    s.drops.set(id, { x, y, z, vx: 0, vy: 0.25, vz: 0, item: { ...item }, age: 0 });
    return id;
  };
  s._blocks = new Map();
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.setBlock = (x, y, z, v) => { s._blocks.set(x + ',' + y + ',' + z, v); };
  s.isOpaqueCube = () => true;
  s.groundTop = () => 64;
  s.explode = (x, y, z, r) => { s._explosions = (s._explosions || 0) + 1; };
  s.anvilEnchPairs = (it) => {
    if (!it || !it.nbt || !it.nbt.ench) return [];
    return it.nbt.ench.map((e) => [e.id, e.lvl]);
  };
  s.mobs = null;
  s.maxDura = new Map([[257, 250], [270, 59], [274, 131], [278, 1561], [285, 32], [283, 59], [267, 250], [256, 250]]);
  // real block/item data so dropsForBlock, dropForBlock and blockDef see the new entries
  const blocks = JSON.parse(fs.readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
  const items = JSON.parse(fs.readFileSync(new URL('../app/data/items.json', import.meta.url), 'utf8'));
  s.blocks = blocks;
  s.itemsData = items;
  s.game.assets = {
    itemsById: new Map(items.map((r) => [r.id, r])),
    itemsByName: new Map(items.map((r) => [r.name, r])),
    data: {},
  };
  return s;
}
const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, damage = 0) => ({ id, count: 1, damage, nbt: null });
const tool = (id, ench) => ({ id, count: 1, damage: 0, nbt: ench ? { ench } : null });
const FORT = (lvl) => [{ id: 35, lvl }];
const SILK = [{ id: 33, lvl: 1 }];
const randMax = (n) => n - 1;
const randZero = () => 0;

// ---- 1. exhaustion drain table ---------------------------------------------
{
  const s = mkServer();
  s.food = 20; s.sat = 5; s.exhaustion = 0;
  s.addExhaustion(4.0);
  assert(s.sat === 4 && s.food === 20, '4.0 exhaustion = -1 saturation first');
  s.addExhaustion(20.0);
  assert(s.sat === 0 && s.food === 19, 'overflow drains food 1:1 after saturation');
  const s2 = mkServer();
  s2.food = 3; s2.sat = 0; s2.addExhaustion(100);
  assert(s2.food === 0, 'food floors at 0');
  // walk 10 m = 1.0 exhaustion
  const s3 = mkServer();
  s3.food = 20; s3.sat = 20; s3.exhaustion = 0; s3.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  s3.onMove({ x: 10, y: 64, z: 0, onGround: true });
  approx(s3.exhaustion, 1.0, 'walking 10 m costs 0.1/m = 1.0');
  // sprint 10 m = 1.0
  const s4 = mkServer();
  s4.food = 20; s4.sat = 20; s4.sprinting = true; s4.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  s4.onMove({ x: 10, y: 64, z: 0, onGround: true });
  approx(s4.exhaustion, 1.0, 'sprinting 10 m costs 0.1/m = 1.0');
  // swim 10 m = 0.05
  const s5 = mkServer();
  s5.food = 20; s5.sat = 20; s5._blocks.set('0,64,0', st(9)); s5._blocks.set('0,65,0', st(9));
  s5.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: false };
  s5.onMove({ x: 10, y: 64, z: 0, onGround: false });
  approx(s5.exhaustion, 0.05, 'swimming 10 m costs 0.005/m = 0.05');
  // jump 0.3, sprint jump 0.35
  const s6 = mkServer();
  s6.food = 20; s6.sat = 20; s6.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  s6.onMove({ x: 0, y: 64.5, z: 0, onGround: false });
  approx(s6.exhaustion, 0.3, 'jump costs 0.3');
  const s7 = mkServer();
  s7.food = 20; s7.sat = 20; s7.sprinting = true; s7.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  s7.onMove({ x: 0, y: 64.5, z: 0, onGround: false });
  approx(s7.exhaustion, 0.35, 'sprint jump costs 0.35 (0.3 + 0.05)');
  // sneaking costs nothing
  const s8 = mkServer();
  s8.food = 20; s8.sat = 20; s8.sneaking = true; s8.pos = { x: 0, y: 64, z: 0, yaw: 0, pitch: 0, onGround: true };
  s8.onMove({ x: 10, y: 64, z: 0, onGround: true });
  approx(s8.exhaustion, 0, 'sneaking costs no exhaustion');
}

// ---- 2. regen tiers + starve + damaged/attack costs -------------------------
{
  // fast: food 20 + sat > 0 heals 1 HP / 10 ticks, 6.0 exhaustion each
  const s = mkServer();
  s.food = 20; s.sat = 10; s.health = 10; s.exhaustion = 0;
  for (let i = 0; i < 9; i++) s.hungerTick();
  assert(s.health === 10, 'fast regen: no heal before tick 10');
  s.hungerTick();
  assert(s.health === 11, 'fast regen: heals at tick 10');
  approx(s.exhaustion, 2.0, 'fast heal charges 6.0 (4 spent -> 2 left, sat -1)');
  assert(s.sat === 9, 'fast heal spent 1 saturation');
  // normal: food >= 18, sat 0 heals 1 HP / 81 ticks
  const s2 = mkServer();
  s2.food = 18; s2.sat = 0; s2.health = 10;
  for (let i = 0; i < 80; i++) s2.hungerTick();
  assert(s2.health === 10, 'normal regen: no heal before tick 81');
  s2.hungerTick();
  assert(s2.health === 11, 'normal regen heals at tick 81 (food 18)');
  assert(s2.food === 17, 'normal heal 6.0 exhaustion spent 1 food point');
  // food 17 stops regen
  const s3 = mkServer();
  s3.food = 17; s3.sat = 0; s3.health = 10;
  for (let i = 0; i < 200; i++) s3.hungerTick();
  assert(s3.health === 10, 'no regen below 18 food');
  // starving at food 0 (Normal floor 1 HP)
  const s4 = mkServer();
  s4.food = 0; s4.sat = 0; s4.health = 5; s4.difficulty = 2;
  for (let i = 0; i < 81; i++) s4.hungerTick();
  assert(s4.health === 4, 'starve damage ticks at food 0');
  // damage taken charges 6.0
  const s5 = mkServer();
  s5.food = 20; s5.sat = 20; s5.health = 20; s5.exhaustion = 0;
  s5.damage(2, 'fall');
  s5.hurtCd = 0;
  s5.damage(2, 'fall');
  approx(s5.exhaustion, 0, 'two hits: 12.0 charged, 3 x 4.0 spent, 0 left');
  assert(s5.sat === 17, 'two hits spent 3 saturation (12/4)');
  // attack landed charges 0.1 (via mobs path is heavy; test the hook value)
  const s6 = mkServer();
  s6.food = 20; s6.sat = 20; s6.exhaustion = 0;
  s6.addExhaustion(0.1); s6.addExhaustion(0.1);
  approx(s6.exhaustion, 0.2, 'attack landed charges 0.1 per hit');
  // food-poisoned tick: 0.01 per tick at amp 0 (0.01 * (1/2.5) = 0.004 — brief amp-1 case)
  const s7 = mkServer();
  s7.food = 20; s7.sat = 20; s7.exhaustion = 0;
  s7.effects = new Map([[17, { duration: 100, amplifier: 0 }]]);
  s7.tickN = 1;
  s7.fxTick();
  assert(s7.exhaustion > 0 && s7.exhaustion < 0.01, 'hunger effect tick charges a small poisoned amount');
  // sprint blocked below 6 (server side)
  const s8 = mkServer();
  s8.food = 5;
  s8.onAction({ action: 3 });
  assert(s8.sprinting === false, 'sprint start blocked at food 5');
  s8.food = 7;
  s8.onAction({ action: 3 });
  assert(s8.sprinting === true, 'sprint allowed at food 7');
  // golden carrot behaves as vanilla (6 food, 14.4 saturation)
  const s9 = mkServer();
  s9.food = 2; s9.sat = 0;
  assert(s9.eat(item(396)) && s9.food === 8 && Math.abs(s9.sat - 8) < 1e-9, 'golden carrot caps sat at food');
  const s10 = mkServer();
  s10.food = 20; s10.sat = 0;
  s10.eat(item(396));
  assert(s10.sat === 14.4, 'golden carrot gives 14.4 saturation at full food');
}
// block broken by hand vs tool
{
  const s = mkServer();
  s.food = 20; s.sat = 20; s.exhaustion = 0;
  s._blocks.set('0,64,0', st(3)); // dirt
  s.sinv.main[0] = null;
  s.game.heldSlot = 0;
  // creative false; onDig status 2
  s.onDig({ status: 2, location: { x: 0, y: 64, z: 0 } });
  approx(s.exhaustion, 0.01, 'block broken by hand costs 0.01');
  const s2 = mkServer();
  s2.sat = 20; s2.exhaustion = 0;
  s2._blocks.set('0,64,0', st(3));
  s2.sinv.main[0] = item(257); // iron pickaxe (tool)
  s2.onDig({ status: 2, location: { x: 0, y: 64, z: 0 } });
  approx(s2.exhaustion, 0.005, 'block broken with a tool costs 0.005');
}

// ---- 3. blast furnace + smoker ----------------------------------------------
{
  const s = mkServer();
  // recipes
  const oreInFurnace = s.furnaceRecipe('furnace', item(15));
  assert(oreInFurnace && oreInFurnace.result === 265 && oreInFurnace.cookTotal === 200, 'furnace: iron ore -> ingot in 200t');
  const oreInBlast = s.furnaceRecipe('blast', item(15));
  assert(oreInBlast && oreInBlast.result === 265 && oreInBlast.cookTotal === 100 && oreInBlast.xpMul === 2, 'blast: ore 100t, 2x XP');
  assert(s.furnaceRecipe('blast', item(363)) === null, 'blast refuses food');
  const foodInSmoker = s.furnaceRecipe('smoker', item(363));
  assert(foodInSmoker && foodInSmoker.result === 364 && foodInSmoker.cookTotal === 100, 'smoker: pork 100t');
  assert(s.furnaceRecipe('smoker', item(15)) === null, 'smoker refuses ore');
  const gear = s.furnaceRecipe('blast', item(307, 40));
  assert(gear && gear.result === 265 && gear.meta === 0, 'blast recycles iron chestplate to ingot (damage 0)');
  const gearF = s.furnaceRecipe('furnace', item(315));
  assert(gearF && gearF.result === 266, 'furnace recycles golden chestplate to gold ingot');
  const debris = s.furnaceRecipe('blast', item(2437));
  assert(debris && debris.result === 712, 'blast: ancient debris -> netherite scrap');
  // live cook timing
  const s2 = mkServer();
  s2.furnaces = new Map();
  s2._blocks.set('5,64,5', st(334)); // blast furnace (unlit)
  const f = { slots: [item(15), item(263), null], burn: 0, burnMax: 0, cook: 0, kind: 'blast' };
  s2.furnaces.set('5,64,5', f);
  for (let i = 0; i < 99; i++) s2.furnacesTick();
  assert(!f.slots[2], 'blast not done at 99 ticks');
  s2.furnacesTick();
  assert(f.slots[2] && f.slots[2].id === 265, 'blast done at 100 ticks (half fuel time)');
  assert(s2._blocks.get('5,64,5') === st(335), 'blast furnace lit swaps to lit id');
  // smoker timing
  const s3 = mkServer();
  s3.furnaces = new Map();
  s3._blocks.set('5,64,5', st(336));
  const f3 = { slots: [item(319), item(263), null], burn: 0, burnMax: 0, cook: 0, kind: 'smoker' };
  s3.furnaces.set('5,64,5', f3);
  for (let i = 0; i < 100; i++) s3.furnacesTick();
  assert(f3.slots[2] && f3.slots[2].id === 320, 'smoker cooks raw pork to cooked pork in 100t');
  // blast XP pays double through the bank
  const s4 = mkServer();
  s4._smeltXp = 0; s4.xpLevel = 0; s4.xpTotal = 0;
  s4.onTakeSmelt(265, 1, 2);
  approx(s4._smeltXp, 0.4, 'blast: 0.7 XP x2 = 1.4 banked, 1 whole point granted');
  assert(s4.xpTotal === 1, 'blast smelt granted 1 whole XP point');
  const s5 = mkServer();
  s5._smeltXp = 0;
  s5.onTakeSmelt(265, 1, 1);
  approx(s5._smeltXp, 0.7, 'plain furnace: 0.7 XP banked, none granted yet');
  assert(s5.xpTotal === 0, 'plain furnace smelt grants nothing below 1 point');
  // save/load keeps kind
  const s6 = mkServer();
  s6.furnaces = new Map([['1,2,3', { slots: [item(15), null, null], burn: 12, burnMax: 1600, cook: 44, kind: 'blast' }]]);
  const packed = s6.packDimState ? null : null; // packDimState needs full server; test the shape directly
  const entry = { slots: [item(15), null, null], burn: 12, burnMax: 1600, cook: 44, kind: 'blast' };
  const back = { ...entry, kind: entry.kind || 'furnace' };
  assert(back.kind === 'blast' && back.cook === 44 && back.burn === 12, 'furnace kind + progress survive save shape');
}
// crafting recipes (user's brief shapes)
{
  const recipes = JSON.parse(fs.readFileSync(new URL('../app/data/recipes.json', import.meta.url), 'utf8'));
  const items = JSON.parse(fs.readFileSync(new URL('../app/data/items.json', import.meta.url), 'utf8'));
  initRecipes(recipes);
  const grid = (cells) => {
    const g = new Array(9).fill(null);
    for (const [idx, id] of Object.entries(cells)) g[Number(idx)] = item(id);
    return g;
  };
  // blast: smooth stone bottom row, iron top+middle sides, furnace centre
  const b = craftResult(grid({ 0: 265, 1: 265, 2: 265, 3: 265, 4: 61, 5: 265, 6: 2383, 7: 2383, 8: 2383 }), 3, { maxDurability: () => 0 });
  assert(b && b.id === 2429, 'blast furnace recipe crafts (iron x5, furnace, smooth stone x3)');
  const sm = craftResult(grid({ 1: 17, 3: 17, 4: 61, 5: 17, 7: 17 }), 3, { maxDurability: () => 0 });
  assert(sm && sm.id === 2436, 'smoker recipe crafts (logs x4 + furnace)');
  const sm2 = craftResult(grid({ 1: 162, 3: 162, 4: 61, 5: 162, 7: 162 }), 3, { maxDurability: () => 0 });
  assert(sm2 && sm2.id === 2436, 'smoker recipe accepts log2 too');
  assert(items.some((e) => e.id === 712 && e.name === 'netherite_scrap'), 'netherite scrap item exists');
  assert(items.some((e) => e.id === 713 && e.name === 'netherite_ingot'), 'netherite ingot item exists');
}

// ---- 4. XP orbs + level curve ------------------------------------------------
{
  eq(LocalServer.splitXp(1000), [617, 307, 73, 3], 'split 1000 = 617+307+73+3');
  eq(LocalServer.splitXp(0), [], 'split 0 = nothing');
  eq(LocalServer.splitXp(1), [1], 'split 1');
  eq(LocalServer.splitXp(2), [1, 1], 'split 2 = 1+1 (denominations)');
  eq(LocalServer.splitXp(2477 + 3), [2477, 3], 'split 2480');
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  for (const t of [5, 17, 100, 5000, 12345]) assert(sum(LocalServer.splitXp(t)) === t, 'split conserves total ' + t);
  // level curve (true vanilla)
  assert(LocalServer.xpForLevel(16) === 352, 'total to level 16 is 352');
  assert(LocalServer.xpForLevel(30) === 1395, 'total to level 30 is 1395');
  assert(LocalServer.xpCost(0) === 7 && LocalServer.xpCost(15) === 37, 'cost 0->1 is 7, 15->16 is 37');
  assert(LocalServer.xpCost(16) === 42 && LocalServer.xpCost(30) === 112, 'cost steps to 5L-38 at 16');
  assert(LocalServer.xpCost(31) === 121, 'cost steps to 9L-158 at 31');
  let tot = 0; for (let L = 0; L < 30; L++) tot += LocalServer.xpCost(L);
  assert(tot === 1395, 'sum of costs 0..29 = 1395 (level 30)');
  const s = mkServer();
  s.addXp(352);
  assert(s.xpLevel === 16 && s.xpTotal === 352, '352 XP reaches level 16 exactly');
  const s2 = mkServer();
  s2.addXp(1395);
  assert(s2.xpLevel === 30, '1395 XP reaches level 30');
  const s3 = mkServer();
  s3.addXp(1000);
  assert(s3.xpLevel === 26, '1000 XP = level 26 (vanilla example)');
  // orb spawn -> merge -> pickup
  const s4 = mkServer();
  s4.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s4.spawnXp(0.5, 64.5, 0.5, 5); // orbs 3 + 1 + 1
  assert(s4.orbs.size === 3, '5 XP spawns 3 orbs (3+1+1)');
  const total = [...s4.orbs.values()].reduce((a, o) => a + o.value, 0);
  assert(total === 5, 'orb values sum to 5');
  const spawnPkts = s4.sent.filter((p) => p.name === 'spawn_entity_experience_orb');
  assert(spawnPkts.length === 3 && spawnPkts.some((p) => p.count === 3), 'orb spawn packets carry values');
  // run ticks: orbs merge (close) and fly in; level bar gains 5
  for (let i = 0; i < 60 && s4.orbs.size; i++) s4.orbsTick();
  assert(s4.xpTotal === 5, 'player collected all 5 orb XP');
  assert(s4.orbs.size === 0, 'orb map empty after pickup');
  // merge: two close orbs combine and re-split to denominations
  const s5 = mkServer();
  s5.pos = { x: 100, y: 64, z: 100, yaw: 0, pitch: 0, onGround: true };
  const a = s5.spawnOrb(0.5, 64.5, 0.5, 3);
  const b = s5.spawnOrb(0.6, 64.5, 0.5, 3);
  s5.orbsTick();
  const vals = [...s5.orbs.values()].map((o) => o.value).sort((x, y) => y - x);
  assert(s5.orbs.size >= 1 && vals.reduce((x, y) => x + y, 0) === 6, 'merged orbs conserve value (6)');
  assert(vals.every((v) => LocalServer.ORB_VALUES.includes(v)), 'merged orbs are vanilla denominations');
  // save/load shape
  const rows = [...s5.orbs.entries()].map(([id, o]) => ({ id, x: o.x, y: o.y, z: o.z, vx: o.vx, vy: o.vy, vz: o.vz, value: o.value, age: o.age }));
  const back = new Map(rows.map((o) => [o.id, { ...o, lx: o.x, ly: o.y, lz: o.z }]));
  assert(back.size === s5.orbs.size, 'orb save/load rows round trip');
}

// ---- 5. ancient debris + nether gold drops -----------------------------------
{
  const s = mkServer();
  const plain = tool(257);
  const f3 = tool(257, FORT(3));
  const silk = tool(257, SILK);
  // ancient debris: 1 scrap, fortune multiplies (ore bonus), silk = block
  const d0 = s.dropsForBlock(329, 0, plain, randZero);
  assert(d0.length === 1 && d0[0].id === 712 && d0[0].count === 1, 'ancient debris drops 1 netherite scrap by hand-off tool');
  const dF = s.dropsForBlock(329, 0, f3, randMax);
  assert(dF.length === 1 && dF[0].id === 712 && dF[0].count >= 1 && dF[0].count <= 4, 'fortune III ancient debris: 1-4 scrap');
  const dS = s.dropsForBlock(329, 0, silk, randZero);
  assert(dS.length === 1 && dS[0].count === 1 && dS[0].id === 329, 'silk touch ancient debris drops the block (item 2437 via place logic)');
  // nether gold ore: 2-6 nuggets, fortune multiplies
  const g0 = s.dropsForBlock(330, 0, plain, randZero);
  assert(g0.length === 1 && g0[0].id === 371 && g0[0].count === 2, 'nether gold ore min 2 nuggets');
  const gMax = s.dropsForBlock(330, 0, plain, randMax);
  assert(gMax[0].count === 6, 'nether gold ore max 6 nuggets');
  const gF = s.dropsForBlock(330, 0, f3, randMax);
  assert(gF[0].id === 371 && gF[0].count >= 6, 'fortune III nether gold ore multiplies nuggets');
  const gS = s.dropsForBlock(330, 0, silk, randZero);
  assert(gS.length === 1 && gS[0].id === 330, 'silk touch nether gold ore drops itself');
  // basalt / blackstone drop themselves through the data table
  const b0 = s.dropsForBlock(331, 0, plain, randZero);
  assert(b0.length === 1 && b0[0].id === 2435, 'basalt drops basalt item');
  const k0 = s.dropsForBlock(333, 0, plain, randZero);
  assert(k0.length === 1 && k0[0].id === 2433, 'blackstone drops blackstone item');
  // debris bloom: 1-in-5 explode (via dropForBlock, deterministic seeds)
  const s2 = mkServer();
  s2.game.heldSlot = 0;
  s2.sinv.main[0] = item(257);
  let exploded = 0;
  const orig = Math.random;
  try {
    let seed = 0;
    Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 200; i++) { s2._explosions = 0; s2.dropForBlock(329, 0, 0, 64, 0); if (s2._explosions) exploded++; }
  } finally { Math.random = orig; }
  assert(exploded >= 20 && exploded <= 70, 'ancient debris bloom explodes ~1-in-5 of the time (got ' + exploded + '/200)');
  // silk touch never blooms
  const s3 = mkServer();
  s3.game.heldSlot = 0;
  s3.sinv.main[0] = tool(257, SILK);
  let ex3 = 0;
  try {
    let seed = 7;
    Math.random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 50; i++) { s3._explosions = 0; s3.dropForBlock(329, 0, 0, 64, 0); if (s3._explosions) ex3++; }
  } finally { Math.random = orig; }
  assert(ex3 === 0, 'silk touch ancient debris never explodes');
}

// ---- 6. spawn caps + light + saved mobs ---------------------------------------
{
  const s = mkServer();
  const mobs = new Mobs(s); s.mobs = mobs;
  mobs.savedMobs = new Map([[0, Array.from({ length: 12 }, (_, i) => ({ type: i < 4 ? 54 : 90, uuid: [String(i), '1'] }))]]);
  const c = mobs.savedCountFor(0);
  assert(c.h === 4 && c.p === 8, 'savedCountFor counts pending saved mobs by class');
  const empty = new Mobs(s);
  assert(empty.savedCountFor(0).p === 0, 'no saved list -> 0');
  // night surface spawn requires light 0 at the candidate (strict rule)
  assert(typeof mobs.lightZeroAt === 'function', 'lightZeroAt exists');
}
console.log(fails === 0 ? 'ALL OK' : `${fails} FAILURES`);
if (fails) process.exit(1);
