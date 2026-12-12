// Survival parity fixes (docs/parity.md): food table + saturation cap,
// golden apple effects, 64-bit seeds, fall damage surfaces, cactus/magma
// contact damage, death drops of armor/cursor + XP reset, smelting XP.
// Run: node tests/test-survival-parity.mjs
import { LocalServer } from '../app/js/local/server.js';
import { seedFromText, seedString, seedBigInt } from '../app/js/local/random.js';
import { createGenerator } from '../app/js/local/worldgen.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };

// ---- harness: bare LocalServer with stubs ---------------------------------
function mkServer() {
  const s = Object.create(LocalServer.prototype);
  s.game = { username: 'Test', heldSlot: 0, gameMode: 0, player: { invulnerable: false } };
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.gameMode = 0; s.difficulty = 2;
  s.health = 20; s.food = 10; s.sat = 0;
  s.fx = new Map();
  s.hurtCd = 0; s.blockT = 0;
  s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.rules = { keepInventory: false, showDeathMessages: true };
  s.xpLevel = 5; s.xpBar = 0.5; s.xpTotal = 100;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.fallStart = null;
  s.tickN = 0; s.portalT = 0; s.portalCd = 0; s.burnT = 0; s.air = 300; s.regenT = 0; s.starveT = 0;
  s.raining = false; s.thundering = false;
  s.sneaking = false;
  s.drops = new Map(); s.nextEid = 1000;
  s.score = null; s.mobs = null; s.stats = {}; s.achs = new Set();
  s._smeltXp = 0;
  s.wb = { damage: 0, buffer: 5 };
  s.blockT = 0;
  s.dim = 0;
  s._blocks = new Map();
  s.getBlock = (x, y, z) => s._blocks.get(x + ',' + y + ',' + z) || 0;
  s.isOpaqueCube = () => false;
  s.stat = () => {};
  s.scoreAuto = () => {}; s.scoreSet = () => {};
  s.achUnlock = () => {};
  s.onAcquire = () => {};
  return s;
}
const st = (id, meta = 0) => (id << 4) | meta;
const item = (id, damage = 0) => ({ id, count: 1, damage, nbt: null });

// ---- food -------------------------------------------------------------------
{
  const s = mkServer();
  assert(s.eat(item(322)) === true, 'golden apple is edible (was missing)');
  assert(s.food === 14, 'golden apple +4 food');
  assert(Math.abs(s.sat - 9.6) < 1e-9, 'golden apple sat 9.6 capped by food 14');
  assert(s.effects.has(10) && s.effects.get(10).amplifier === 1, 'golden apple gives Regeneration II');
  assert(s.effects.has(22) && s.effects.get(22).amplifier === 0, 'golden apple gives Absorption I');
}
{
  const s = mkServer(); s.food = 19; s.sat = 19;
  assert(s.eat(item(320)) === true, 'cooked porkchop edible');
  assert(s.food === 20 && s.sat === 20, 'saturation capped at food level (20), not beyond');
}
{
  const s = mkServer(); s.food = 5; s.sat = 5;
  assert(s.eat(item(364)) === true, 'steak edible (was missing)');
  assert(s.food === 13, 'steak +8 food');
}
{
  const s = mkServer();
  assert(s.eat(item(394)) === true, 'poisonous potato edible (was missing)');
  const s2 = mkServer();
  assert(s2.eat(item(396)) === true, 'golden carrot edible (was missing)');
  assert(s2.food === 16, 'golden carrot +6 food');
}
{
  const s = mkServer(); s.food = 2; s.sat = 2;
  assert(s.eat(item(282)) === true, 'mushroom stew edible');
  assert(s.food === 8, 'mushroom stew is +6 (was +10)');
}
{
  const s = mkServer();
  assert(s.eat(item(9999)) === false, 'non-food returns false');
}

// ---- seeds ------------------------------------------------------------------
assert(seedFromText('123') === '123', 'seedFromText small number');
assert(seedFromText('5000000001') === '5000000001', 'seedFromText keeps value beyond 32 bits');
assert(seedFromText('-9223372036854775807') === '-9223372036854775807', 'seedFromText int64 min-ish');
assert(seedFromText('abc') === String(-1425372063) || /^[-\d]+$/.test(seedFromText('abc')), 'seedFromText text hash');
assert(seedString(42) === '42', 'seedString widens old numeric save');
assert(seedString('5000000001') === '5000000001', 'seedString keeps string as-is');
assert(seedBigInt('5000000001') === 5000000001n, 'seedBigInt exact');
{
  // two seeds that collide at 32 bits must make different worlds now
  const a = seedFromText('42'), b = seedFromText('4294967338'); // 2^32 + 42
  assert(a !== b, 'seed 42 and 2^32+42 differ as strings');
  const g1 = createGenerator(a, {}), g2 = createGenerator(b, {});
  const h1 = g1.heightAt(100, 100), h2 = g2.heightAt(100, 100);
  const b1 = g1.biomeAt(100, 100), b2 = g2.biomeAt(100, 100);
  assert(h1 !== h2 || b1 !== b2, `worlds differ beyond 32-bit truncation (h ${h1}/${h2}, biome ${b1}/${b2})`);
  // and the same string seed is deterministic
  const g3 = createGenerator(a, {});
  assert(g3.heightAt(100, 100) === h1 && g3.biomeAt(100, 100) === b1, 'same string seed same world');
  // numeric seed 42 still makes the old world (back compat for old saves)
  const g4 = createGenerator(42, {});
  assert(g4.heightAt(100, 100) === h1, 'numeric 42 == string "42" world (old saves safe)');
}

// ---- fall damage -------------------------------------------------------------
function fallServer(landingId, dist, sneak = false, jbAmp = -1) {
  const s = mkServer();
  s.pos.y = 64; s.pos.onGround = true;
  s.fallStart = 64 + dist;
  s.sneaking = sneak;
  if (jbAmp >= 0) s.effects.set(8, { duration: 100, amplifier: jbAmp });
  s._blocks.set('0,63,0', st(landingId));
  let dmg = null;
  const origDamage = s.damage.bind(s);
  s.damage = (n, cause) => { if (cause === 'fall') dmg = n; else origDamage(n, cause); };
  s.playerTick();
  return { s, dmg };
}
{
  const { dmg } = fallServer(1, 10); // stone, 10 blocks
  assert(dmg === 7, `stone fall 10 -> 7 damage (got ${dmg})`);
}
{
  const { dmg } = fallServer(165, 10); // slime block
  assert(dmg === null, 'slime block: no fall damage');
}
{
  const { dmg } = fallServer(165, 10, true); // sneaking on slime
  assert(dmg === 7, `slime while sneaking: full damage (got ${dmg})`);
}
{
  const { dmg } = fallServer(170, 13); // hay bale (0.2 x 10)
  assert(dmg === 2, `hay bale 13 -> 2 damage (got ${dmg})`);
}
{
  const { dmg } = fallServer(1, 10, false, 1); // Jump Boost II
  assert(dmg === 5, `jump boost II 10 -> 5 damage (got ${dmg})`);
}
{
  const { dmg } = fallServer(1, 3); // exactly 3 blocks: safe
  assert(dmg === null || dmg === 0, '3-block fall is safe');
}

// ---- contact damage ----------------------------------------------------------
{
  const s = mkServer();
  s._blocks.set('0,64,0', st(81)); // cactus at feet
  let seen = null;
  const od = s.damage.bind(s);
  s.damage = (n, cause) => { seen = [n, cause]; od(n, cause); };
  s.playerTick();
  assert(seen && seen[0] === 1 && seen[1] === 'cactus', 'cactus contact: 1 damage, cause cactus');
  assert(s.health === 19, 'cactus hurt the player');
}
{
  const s = mkServer();
  s._blocks.set('0,64,0', st(213)); // magma block
  const before = s.health;
  s.playerTick();
  assert(s.health === before - 1, 'magma contact: 1 damage');
}

// ---- death drops -------------------------------------------------------------
{
  const s = mkServer();
  s.sinv.main[0] = item(276);
  s.sinv.armor[3] = item(315); // chestplate-ish slot
  s.sinv.cursor = item(264);
  s.onDeath('mob');
  assert(s.sinv.main[0] === null, 'death drops main slots');
  assert(s.sinv.armor[3] === null, 'death drops armor (was kept)');
  assert(s.sinv.cursor === null, 'death drops cursor (was kept)');
  assert(s.xpLevel === 0 && s.xpBar === 0 && s.xpTotal === 0, 'death resets XP (was kept)');
  assert(s.drops.size === 3, 'drops were spawned to the world');
}
{
  const s = mkServer();
  s.rules.keepInventory = true;
  s.sinv.armor[0] = item(310);
  s.onDeath('mob');
  assert(s.sinv.armor[0] !== null, 'keepInventory keeps armor');
  assert(s.xpLevel === 5, 'keepInventory keeps XP');
}

// ---- smelting XP -------------------------------------------------------------
{
  const s = mkServer();
  s.addXp = (n) => { s.xpTotal += n; };
  s.onTakeSmelt(265, 1); // iron ingot 0.7 -> bank only
  assert(s.xpTotal === 100, '1 iron: 0.7 XP banked, no whole XP yet');
  s.onTakeSmelt(265, 1);
  assert(s.xpTotal === 101, '2 iron: 1.4 XP -> 1 granted');
  s.onTakeSmelt(266, 1); // gold 1.0
  assert(s.xpTotal === 102, 'gold: +1 XP');
  s.onTakeSmelt(320, 3); // cooked porkchop 0.35 x3 = 1.05
  assert(s.xpTotal >= 103, 'cooked porkchop x3 grants XP from bank');
}

console.log(fails ? `${fails} CHECK(S) FAILED` : 'ALL CHECKS PASSED');
process.exit(fails ? 1 : 0);
