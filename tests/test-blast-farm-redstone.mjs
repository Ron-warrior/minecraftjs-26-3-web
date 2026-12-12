// Explosions, farmland trampling, snowfall and redstone queue persistence.
// Numbers: Java 1.8.9 Explosion / BlockFarmland / BlockSnow.
// Run: node tests/test-blast-farm-redstone.mjs
import { readFileSync } from 'node:fs';
import { LocalServer } from '../app/js/local/server.js';
import { blastRay, blastBlocks, blockExposure, blastDamage, blastKnockback, entityBox } from '../app/js/local/vanilla/explosion.js';

let fails = 0;
const assert = (c, m) => { if (!c) { console.error('FAIL:', m); fails++; } else console.log('ok  ', m); };
const near = (a, b, eps, m) => assert(Math.abs(a - b) <= eps, `${m} (got ${a}, want ${b})`);

const BLOCKS = JSON.parse(readFileSync(new URL('../app/data/blocks.json', import.meta.url), 'utf8'));
const ST = (id, m = 0) => ((id << 4) | (m & 15));

function mkServer() {
  const s = Object.create(LocalServer.prototype);
  const world = new Map();
  const k = (x, y, z) => x + ',' + y + ',' + z;
  s.blocks = BLOCKS;
  s.sent = [];
  s.send = (p) => s.sent.push(p);
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.tickN = 0;
  s.difficulty = 2;
  s.rules = { randomTickSpeed: 3 };
  s.dim = 0;
  s.health = 20; s.food = 20; s.sat = 5;
  s.game = { player: { invulnerable: false } };
  s.mobs = null;
  s.drops = new Map();
  s.getBlock = (x, y, z) => world.get(k(x, y, z)) || 0;
  s.setBlock = (x, y, z, state) => { world.set(k(x, y, z), state | 0); };
  s._world = world;
  s.dropForBlock = () => {};
  s.popPaintings = () => {};
  s.popFrames = () => {};
  s.adjGrow = () => {};
  s.noHarm = () => false;
  s.damage = (n) => { s.dmgTaken = (s.dmgTaken || 0) + n; };
  s.stat = () => {}; s.achUnlock = () => {};
  s.glowQ = null;
  s.gen = { biomeAt: () => 1 };
  return s;
}

// ---- 1. blast damage falls off with distance -------------------------------
near(blastDamage(4, 0, 1), 33, 1e-9, 'TNT centre, full exposure: 33 damage');
near(blastDamage(4, 4, 1), ((0.25 + 0.5) / 2) * 32 + 1, 1e-9, 'TNT at half radius: (d^2+d)/2*8*4+1');
near(blastDamage(4, 8, 1), 1, 1e-9, 'TNT at exactly 2*power: only the +1 base');
near(blastDamage(4, 9, 1), 0, 1e-9, 'TNT past 2*power: no damage');
assert(blastDamage(4, 1, 1) > blastDamage(4, 2, 1), 'damage decreases with distance');
assert(blastDamage(4, 1, 0.5) < blastDamage(4, 1, 1), 'exposure scales the damage down');
near(blastDamage(3, 0, 1), 25, 1e-9, 'creeper power 3 at the centre: 25');
near(blastDamage(6, 0, 1), 49, 1e-9, 'charged creeper power 6 at the centre: 49');

// ---- 2. knockback ----------------------------------------------------------
near(blastKnockback(4, 0, 1), 1, 1e-9, 'knockback at the centre is the full exposure term');
assert(blastKnockback(4, 4, 1) > 0 && blastKnockback(4, 4, 1) < blastKnockback(4, 1, 1), 'knockback falls off');
assert(blastKnockback(4, 8, 1) === 0, 'no knockback past 2*power');

// ---- 3. blast resistance absorbs the ray -----------------------------------
const OB = 49, STONE = 1;
const resOf = (rx, ry, rz) => (ry === 64 && rx === 1 ? BLOCKS[OB].resistance : null);
const throughObsidian = blastRay(0, 64, 0, 1, 0, 0, 4, () => 0.5, resOf);
assert(throughObsidian.length === 0 || !throughObsidian.some((p) => +p.split(',')[0] > 1), 'obsidian stops the ray outright');
const freeAir = blastRay(0, 64, 0, 1, 0, 0, 4, () => 0.5, () => null);
assert(freeAir.length > 5, 'an unobstructed ray travels until its energy runs out');
// one stone block costs (6 + 0.3) * 0.3 = 1.89 energy: the ray gets shorter
const throughStone = blastRay(0, 64, 0, 1, 0, 0, 4, () => 0.5, (rx, ry, rz) => (ry === 64 && rx === 1 ? BLOCKS[STONE].resistance : null));
assert(throughStone.length < freeAir.length, 'stone absorbs part of the ray');
// three stone blocks in a row cost more than a power-4 ray carries
const stoneWall = blastRay(0, 64, 0, 1, 0, 0, 4, () => 0.5, (rx, ry, rz) => (ry === 64 && rx >= 1 && rx <= 3 ? BLOCKS[STONE].resistance : null));
assert(!stoneWall.some((p) => +p.split(',')[0] > 3), 'a 3-deep stone wall stops a power-4 blast');
const stoneBlocksOnly = throughStone.filter((p) => +p.split(',')[0] === 1).length;
assert(stoneBlocksOnly === 1, 'one stone block is recorded once, not once per step');
assert(new Set(freeAir).size === freeAir.length, 'ray records each block once');

const solidObsidian = () => BLOCKS[OB].resistance;
const solidAir = () => null;
assert(blastBlocks(0, 64, 0, 4, solidObsidian).size === 0, 'a solid obsidian volume loses no blocks');
assert(blastBlocks(0, 64, 0, 4, solidAir).size > 0, 'air cells are recorded by the rays (the server skips id 0 when breaking)');
let stoneHit = 0;
for (const b of blastBlocks(0, 64, 0, 4, (x, y, z) => (Math.hypot(x, y - 64, z) <= 2 ? BLOCKS[STONE].resistance : null)).values()) stoneHit++;
assert(stoneHit > 0, 'stone within the radius is broken');

// ---- 4. exposure -----------------------------------------------------------
const box = entityBox(0.5, 64, 0.5, 0.6, 1.8);
near(blockExposure(0.5, 64.9, 0.5, box, () => false), 1, 1e-9, 'open air: full exposure');
near(blockExposure(0.5, 64.9, 0.5, box, () => true), 0, 1e-9, 'a wall at the centre: no exposure');
const halfWall = (x, y) => y > 64.9;
assert(blockExposure(0.5, 64.9, 0.5, box, halfWall) < 1, 'a partial wall reduces exposure');

// ---- 5. blast resistance lookup on the server ------------------------------
{
  const s = mkServer();
  assert(s.blastResistance(0, 64, 0) === null, 'air has no blast resistance');
  s.setBlock(0, 64, 0, ST(STONE));
  assert(s.blastResistance(0, 64, 0) === 6, 'stone reports resistance 6 from blocks.json');
  s.setBlock(1, 64, 0, ST(OB));
  assert(s.blastResistance(1, 64, 0) === 1200, 'obsidian reports resistance 1200');
  s.setBlock(2, 64, 0, ST(7));
  assert(s.blastResistance(2, 64, 0) > 1000, 'bedrock is effectively indestructible');
}

// ---- 6. water stops the damage, not the knockback -------------------------
{
  const s = mkServer();
  s.dmgTaken = 0;
  s.dmgKinds = [];
  s.damage = (n, kind) => { s.dmgTaken += n; s.dmgKinds.push(kind); };
  // player in water at the blast centre: no damage, still pushed
  for (let dy = 0; dy <= 1; dy++) s.setBlock(0, 64 + dy, 0, ST(9));
  s.explode(0.5, 64, 0.5, 4);
  assert(s.dmgTaken === 0, 'water blocks explosion damage');
  assert(s.sent.some((p) => p.name === 'entity_velocity'), 'water still gives explosion knockback');
  // dry player at the same distance takes damage
  const s2 = mkServer();
  s2.dmgTaken = 0;
  s2.damage = (n) => { s2.dmgTaken += n; };
  s2.explode(0.5, 64, 0.5, 4);
  assert(s2.dmgTaken > 0, 'a dry player takes explosion damage');
}

// ---- 7. primed TNT is saved with the world --------------------------------
{
  const s = mkServer();
  s.tnts = new Map([[1000, { x: 4.5, y: 65, z: 4.5, fuse: 37 }]]);
  s.hoppers = undefined; s.shots = new Map(); s.nextEid = 1;
  s.listMobsForPack = () => [];
  s.packArrow = (id, a) => a;
  const packed = s.packDimState();
  assert(packed.tnts.length === 1 && packed.tnts[0].fuse === 37, 'packed primed TNT keeps its fuse');
  const t = mkServer();
  const st = t.unpackDimState(JSON.parse(JSON.stringify(packed)));
  assert(st.tnts.size === 1 && st.tnts.get(1000).fuse === 37, 'reloaded primed TNT keeps its fuse');
  t.tnts = st.tnts; t.nextEid = 5; t.sent = [];
  t.spawnTNTs();
  const sp = t.sent.find((p) => p.name === 'spawn_entity');
  assert(sp && sp.type === 50 && sp.entityId === 1000, 'reloaded primed TNT is re-sent to the client');
  assert(t.nextEid >= 1001, 'entity id allocator moves past restored TNT');
}

// ---- 8. redstone tick queues survive a reload -----------------------------
{
  const s = mkServer();
  s.tickN = 500;
  s.rsQueue = new Map([['1,64,1', { x: 1, y: 64, z: 1, until: 504, on: true }]]);
  s.rsObsQ = new Map([['2,64,2', { x: 2, y: 64, z: 2, until: 502, on: false }]]);
  s.rsTorchQ = new Map([['3,64,3', { x: 3, y: 64, z: 3, until: 502, want: true, m: 1 }]]);
  s.rsLampQ = new Map([['4,64,4', { x: 4, y: 64, z: 4, until: 504 }]]);
  s.rsButtons = new Map([['5,64,5', { id: 143, meta: 3, until: 520 }]]);
  s.shots = new Map(); s.nextEid = 1;
  s.listMobsForPack = () => [];
  s.packArrow = (id, a) => a;
  const packed = s.packDimState();
  assert(packed.rsQueue['1,64,1'].d === 4, 'repeater delay packed as 4 ticks left');
  assert(packed.rsObsQ['2,64,2'].d === 2 && packed.rsObsQ['2,64,2'].on === false, 'observer edge keeps polarity + delay');
  assert(packed.rsTorchQ['3,64,3'].want === true && packed.rsTorchQ['3,64,3'].m === 1, 'torch want/meta survive the pack');
  assert(packed.rsButtons['5,64,5'].id === 143 && packed.rsButtons['5,64,5'].d === 20, 'held button keeps its block + delay');

  const t = mkServer();
  t.tickN = 0;
  const st = t.unpackDimState(JSON.parse(JSON.stringify(packed)));
  assert(st.rsQueue.get('1,64,1').until === 4, 'repeater resumes 4 ticks after reload');
  assert(st.rsObsQ.get('2,64,2').until === 2 && st.rsObsQ.get('2,64,2').on === false, 'observer resumes its edge');
  assert(st.rsTorchQ.get('3,64,3').want === true, 'torch resumes its pending flip');
  assert(st.rsLampQ.get('4,64,4').until === 4, 'lamp resumes its ON delay');
  assert(st.rsButtons.get('5,64,5').until === 20 && st.rsButtons.get('5,64,5').id === 143, 'button keeps counting down');
  // a mid-cycle repeater really fires after the reload
  t.rsQueue = st.rsQueue; t.tickN = 3;
  let fired = 0;
  t.fireDiode = () => { fired++; };
  t.redstoneTick();
  assert(fired === 0 && t.rsQueue && t.rsQueue.size === 1, 'the reloaded repeater waits for its tick');
  t.tickN = 4; t.redstoneTick();
  assert(fired === 1 && !t.rsQueue, 'reloaded repeater fires its queued edge and empties');
}

// ---- 9. farmland trampling -------------------------------------------------
{
  const s = mkServer();
  const FARMLAND = 60, DIRT = 3, WHEAT = 59;
  s.setBlock(5, 64, 5, ST(FARMLAND));
  s.setBlock(5, 65, 5, ST(WHEAT, 7));
  const ok = s.trampleFarmland(5, 64, 5);
  assert(ok === true, 'trampleFarmland reports a trample');
  assert((s.getBlock(5, 64, 5) >> 4) === DIRT, 'farmland turns into dirt');
  assert((s.getBlock(5, 65, 5) >> 4) === 0, 'the crop above pops');
  assert(s.sent.some((p) => p.soundName === 'block.gravel.break'), 'trampling plays the gravel sound');
  assert(s.trampleFarmland(5, 64, 5) === false, 'dirt cannot be trampled again');
}

// ---- 10. snowfall in cold biomes ------------------------------------------
{
  const s = mkServer();
  const SNOW = 78;
  s.gen.biomeAt = () => 12; // ice plains
  s.setBlock(8, 63, 8, ST(1)); // stone floor, air above
  assert(s.trySnowAt(8, 8) === true, 'snow forms on a cold-biome surface');
  assert((s.getBlock(8, 64, 8) >> 4) === SNOW, 'a snow layer appears above the floor');
  const m0 = s.getBlock(8, 64, 8) & 15;
  assert(s.trySnowAt(8, 8) === true && (s.getBlock(8, 64, 8) & 15) === m0 + 1, 'snow deepens on the next attempt');
  s.gen.biomeAt = () => 1; // plains
  s.setBlock(9, 63, 9, ST(1));
  assert(s.trySnowAt(9, 9) === false, 'no snow in a warm biome');
}

// ---- 11. brewing to tipped arrows -----------------------------------------
{
  const s = mkServer();
  const lingering = { id: 441, count: 1, damage: 8196, nbt: null }; // Poison, no splash bit
  assert(s.brewConvertible({ id: 262, count: 1, damage: 0 }, lingering) === true, 'arrow + lingering potion is brewable');
  const out = s.brewApply({ id: 262, count: 1, damage: 0 }, lingering);
  assert(out && out.id === 440 && out.count === 8 && out.damage === 8196, '8 tipped arrows carrying the potion');
  assert(s.brewConvertible({ id: 262, count: 1 }, { id: 373, damage: 0 }) === false, 'an arrow + a water bottle is not a recipe');
  // splash potion + dragon's breath makes a lingering potion
  const splash = { id: 373, count: 1, damage: 8196 | 16384 };
  const ling = s.brewApply(splash, { id: 437 });
  assert(ling && ling.id === 441 && ling.damage === 8196, "splash potion + dragon's breath -> lingering potion");
  assert(s.brewApply({ id: 373, damage: 8196 }, { id: 437 }) === null, 'a non-splash potion refuses dragon breath');
}

console.log(fails ? `\n${fails} check(s) failed` : '\nblast/farm/snow/redstone: all checks passed');
process.exit(fails ? 1 : 0);
