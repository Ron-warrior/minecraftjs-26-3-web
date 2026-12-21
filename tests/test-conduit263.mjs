// Real 26.3 conduit block entity rules (ConduitBlockEntity.java).
//
// Checks: 26.3 frame tag (4 blocks from the fixture), 42 frame positions,
// 3x3x3 water requirement, activation at 16, range 16 * floor(count / 7)
// capped at 96 (32 at 16 .. 96 at 42), Conduit Power effect 29 for 260 ticks
// every 40 ticks to a wet/rain player in range, attack only at 42 frames
// (4 damage, hostile in water/rain within 8 blocks, target kept until dead or
// out of range), sounds and particles, saves.
// Run: node tests/test-conduit263.mjs
import fs from 'node:fs';
import {
  CONDUIT_FRAME_TAG263, CONDUIT_FRAME_POSITIONS263, CONDUIT_MIN_ACTIVE, CONDUIT_MIN_KILL,
  CONDUIT_KILL_RANGE, CONDUIT_EFFECT_ID, CONDUIT_EFFECT_DURATION, CONDUIT_REFRESH_TICKS,
  CONDUIT_AMBIENT_SOUND_TICKS, CONDUIT_SOUNDS263, CONDUIT_PARTICLE_NAUTILUS263,
  conduitBlockNameAt263, isWaterAt263, conduitSurroundedByWater263, conduitFramePositionsAt263,
  conduitFrameCount263, conduitUpdate263, conduitRange263, conduitActiveRange263,
  playerInWaterOrRain263, mobInWaterOrRain263, applyConduitEffects263, conduitAttackTarget263,
  conduitParticles263, conduitsTick263, packConduits263, loadConduits263, conduitNbt263,
} from '../app/js/local/vanilla26/conduit263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';
import { Particles } from '../app/js/render/particles.js';

const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const tagFile = load('tests/fixtures/263-data/data/minecraft/tags/block/conduit_effect_block.json');

initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const bare = (n) => String(n || '').replace(/^minecraft:/, '');

// Legacy cells for the block names used in the tests, taken from the shared
// legacy -> 26.3 block table.
const CELL = {};
for (let id = 0; id < 400; id++) {
  for (let m = 0; m < 16; m++) {
    const st = blockStateFor(id, m);
    if (!st) continue;
    const n = bare(st.name);
    if (!(n in CELL)) CELL[n] = (id << 4) | m;
  }
}

const CX = 10, CY = 64, CZ = 10;
const KEY = CX + ',' + CY + ',' + CZ;
const WK = (x, y, z) => x + ',' + y + ',' + z;

function makeServer() {
  const world = new Map();
  const s = {
    sent: [], setLog: [], nextEid: 1000, tickN: 0, dim: 0, generator: 'legacy',
    conduits: new Map(), waterlogged: new Set(), raining: false, thundering: false,
    pos: { x: 15.5, y: CY, z: 10.5, yaw: 0, pitch: 0 },
    effects: [], mobs: null, blocks: blocks18, world,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(WK(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { this.setLog.push([x, y, z, cell]); world.set(WK(x, y, z), cell); return true; },
    addFx(id, dur, amp) { this.effects.push({ id, dur, amp }); },
    markDirty() { this.dirty = (this.dirty || 0) + 1; },
  };
  return s;
}
function put(s, x, y, z, name) {
  const cell = CELL[name];
  if (cell === undefined) throw new Error('no legacy cell for ' + name);
  s.world.set(WK(x, y, z), cell);
}
function erase(s, x, y, z) { s.world.delete(WK(x, y, z)); }
function setConduitWorld(s, frames, opts = {}) {
  // 3x3x3 water cube centred on the conduit; the conduit itself is waterlogged.
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) put(s, CX + dx, CY + dy, CZ + dz, 'water');
  put(s, CX, CY, CZ, 'conduit');
  s.waterlogged.add('0:' + KEY);
  if (opts.noWaterAt) { erase(s, CX + opts.noWaterAt[0], CY + opts.noWaterAt[1], CZ + opts.noWaterAt[2]); s.waterlogged.delete('0:' + WK(CX + opts.noWaterAt[0], CY + opts.noWaterAt[1], CZ + opts.noWaterAt[2])); }
  const chosen = Array.isArray(frames) ? frames : CONDUIT_FRAME_POSITIONS263.slice(0, frames | 0);
  for (const p of chosen) put(s, CX + p[0], CY + p[1], CZ + p[2], opts.frameName || 'prismarine');
  s.conduits.set(KEY, { active: false });
}
function soundsOf(s, name) { return s.sent.filter((p) => p && p.name === 'named_sound_effect' && p.soundName === name); }

// ---- 1. tag, positions, counts and formulas --------------------------------
{
  const tags = tagFile.values.map(bare).sort();
  ok('26.3 conduit_effect_block tag has 4 blocks', tagFile.values.length === 4 && JSON.stringify(tags) === JSON.stringify(['dark_prismarine', 'prismarine', 'prismarine_bricks', 'sea_lantern']), JSON.stringify(tags));
  ok('module frame tag matches fixture', JSON.stringify([...CONDUIT_FRAME_TAG263].sort()) === JSON.stringify(tags));
  ok('42 frame positions', CONDUIT_FRAME_POSITIONS263.length === 42 && CONDUIT_MIN_KILL === 42, String(CONDUIT_FRAME_POSITIONS263.length));
  ok('frame positions are unique and in the 5x5x5 outer shell', (() => {
    const seen = new Set();
    for (const p of CONDUIT_FRAME_POSITIONS263) {
      const k = p.join(',');
      if (seen.has(k)) return false;
      seen.add(k);
      if (p.some((v) => Math.abs(v) > 2)) return false;
      if (p.every((v) => Math.abs(v) <= 1)) return false;
      // exactly one coordinate 0 and another at +-2
      const zeros = p.filter((v) => v === 0).length;
      const twos = p.filter((v) => Math.abs(v) === 2).length;
      if (zeros < 1 || twos < 1) return false;
    }
    return seen.size === 42 && seen.has('2,0,0') && seen.has('0,0,-2') && seen.has('0,2,2');
  })());
  ok('constants: min active 16, kill range 8, effect 29 for 260 ticks, refresh 40',
    CONDUIT_MIN_ACTIVE === 16 && CONDUIT_KILL_RANGE === 8 && CONDUIT_EFFECT_ID === 29 &&
    CONDUIT_EFFECT_DURATION === 260 && CONDUIT_REFRESH_TICKS === 40 && CONDUIT_AMBIENT_SOUND_TICKS === 80);
  // Exact 26.3 range table: 16 * floor(count / 7), capped at 96.
  const table = [[0, 0], [6, 0], [7, 16], [13, 16], [14, 32], [16, 32], [20, 32], [21, 48], [27, 48], [28, 64], [34, 64], [35, 80], [41, 80], [42, 96], [50, 96]];
  for (const [count, range] of table) ok(`range(${count}) = ${range}`, conduitRange263(count) === range, String(conduitRange263(count)));
  ok('activeRange is 0 below 16 frames', conduitActiveRange263(15) === 0 && conduitActiveRange263(16) === 32 && conduitActiveRange263(42) === 96);
  // Real 26.3 sound event names exist in the shipped sounds.json.
  const soundsJson = load('app/assets/minecraft/sounds.json');
  for (const ev of Object.values(CONDUIT_SOUNDS263)) ok(`sound event ${ev} exists`, !!soundsJson[ev]);
}

// ---- 2. block names, water and frame counting ------------------------------
{
  const s = makeServer();
  put(s, 0, 64, 0, 'prismarine');
  put(s, 1, 64, 0, 'stone');
  ok('26.3 block name lookup uses the shared mapping', conduitBlockNameAt263(s, 0, 64, 0) === 'prismarine' && conduitBlockNameAt263(s, 1, 64, 0) === 'stone');
  put(s, 2, 64, 0, 'water');
  ok('water cell is water', isWaterAt263(s, 2, 64, 0));
  put(s, 3, 64, 0, 'stone');
  s.waterlogged.add('0:3,64,0');
  ok('waterlogged stone counts as water', isWaterAt263(s, 3, 64, 0));
  ok('water block does not count as a frame', !CONDUIT_FRAME_TAG263.includes(conduitBlockNameAt263(s, 2, 64, 0)));
  // Other prismarine metas still map to the real 26.3 prismarine names.
  s.world.set(WK(4, 64, 0), (168 << 4) | 1);
  s.world.set(WK(5, 64, 0), (168 << 4) | 2);
  s.world.set(WK(6, 64, 0), (169 << 4));
  ok('legacy prismarine variants map to 26.3 tag names', conduitBlockNameAt263(s, 4, 64, 0) === 'prismarine_bricks' &&
    conduitBlockNameAt263(s, 5, 64, 0) === 'dark_prismarine' && conduitBlockNameAt263(s, 6, 64, 0) === 'sea_lantern');
  // 26.3 tag only has full blocks: prismarine stairs/slabs are NOT frame blocks.
  s.world.set(WK(7, 64, 0), CELL['prismarine_stairs']);
  s.world.set(WK(8, 64, 0), CELL['prismarine_slab']);
  ok('prismarine stairs and slabs map to their 26.3 names',
    conduitBlockNameAt263(s, 7, 64, 0) === 'prismarine_stairs' && conduitBlockNameAt263(s, 8, 64, 0) === 'prismarine_slab');
  ok('prismarine stairs/slabs are not in the conduit_effect_block tag',
    !CONDUIT_FRAME_TAG263.includes(conduitBlockNameAt263(s, 7, 64, 0)) &&
    !CONDUIT_FRAME_TAG263.includes(conduitBlockNameAt263(s, 8, 64, 0)));
  put(s, 9, 64, 0, 'conduit');
  ok('conduit block name recognized', conduitBlockNameAt263(s, 9, 64, 0) === 'conduit');
}

// ---- 3. activation: 3x3x3 water, 16 frames, 42 frames ----------------------
{
  let s = makeServer();
  setConduitWorld(s, 42);
  const u42 = conduitUpdate263(s, CX, CY, CZ);
  ok('42 frames + water: active and hunting', u42.active && u42.hunting && u42.count === 42 && u42.water && u42.frames.length === 42 && conduitFrameCount263(s, CX, CY, CZ) === 42, JSON.stringify({ ...u42, frames: u42.frames.length }));

  s = makeServer();
  setConduitWorld(s, 16);
  const u16 = conduitUpdate263(s, CX, CY, CZ);
  ok('16 frames + water: active, not hunting', u16.active && !u16.hunting && u16.count === 16 && u16.frames.length === 16);
  ok('frame count ignores non-tag blocks in frame cells', (() => {
    for (let i = 0; i < 16; i++) { const p = CONDUIT_FRAME_POSITIONS263[i]; put(s, CX + p[0], CY + p[1], CZ + p[2], 'stone'); }
    return conduitFrameCount263(s, CX, CY, CZ) === 0;
  })());

  s = makeServer();
  setConduitWorld(s, 15);
  const u15 = conduitUpdate263(s, CX, CY, CZ);
  ok('15 frames + water: inactive', !u15.active && !u15.hunting && u15.count === 15 && u15.water);

  s = makeServer();
  setConduitWorld(s, 42, { noWaterAt: [1, 1, 1] });
  const dry = conduitUpdate263(s, CX, CY, CZ);
  ok('missing water in the 3x3x3 cube: inactive with count 0, empty frames and not hunting even with 42 frame blocks (26.3 updateShape returns before counting)', !dry.active && !dry.water && dry.count === 0 && Array.isArray(dry.frames) && dry.frames.length === 0 && !dry.hunting, JSON.stringify({ water: dry.water, count: dry.count, frames: dry.frames.length, hunting: dry.hunting }));
  ok('conduitSurroundedByWater263 false when one cell is not water', conduitSurroundedByWater263(s, CX, CY, CZ) === false);
  ok('waterlogged conduit cell counts as water', (() => {
    const s2 = makeServer(); setConduitWorld(s2, 16);
    s2.waterlogged.delete('0:' + KEY);
    // conduit block itself is not a water block; without waterlogging it fails
    return conduitSurroundedByWater263(s2, CX, CY, CZ) === false;
  })());

  s = makeServer();
  setConduitWorld(s, 42, { frameName: 'sea_lantern' });
  ok('sea lantern frame works (tag block)', conduitUpdate263(s, CX, CY, CZ).active);
  s = makeServer();
  setConduitWorld(s, 42, { frameName: 'dark_prismarine' });
  ok('dark prismarine frame works (tag block)', conduitUpdate263(s, CX, CY, CZ).active);
  s = makeServer();
  setConduitWorld(s, 42, { frameName: 'prismarine_stairs' });
  ok('prismarine stairs do not count as frame blocks (26.3 tag)', conduitUpdate263(s, CX, CY, CZ).count === 0 && !conduitUpdate263(s, CX, CY, CZ).active);
  s = makeServer();
  setConduitWorld(s, 42, { frameName: 'prismarine_slab' });
  ok('prismarine slabs do not count as frame blocks (26.3 tag)', conduitUpdate263(s, CX, CY, CZ).count === 0);
  // Blocks outside the 42 frame cells do not count.
  s = makeServer();
  setConduitWorld(s, 0);
  for (let x = -2; x <= 2; x++) for (let y = -2; y <= 2; y++) for (let z = -2; z <= 2; z++) {
    const inside = CONDUIT_FRAME_POSITIONS263.some((p) => p[0] === x && p[1] === y && p[2] === z);
    if (!inside) put(s, CX + x, CY + y, CZ + z, 'prismarine');
  }
  ok('prismarine outside the 42 frame cells is ignored', conduitFrameCount263(s, CX, CY, CZ) === 0);
}

// ---- 4. effects, target attack, sounds and particles ------------------------
{
  const s = makeServer();
  s.tickN = 40;
  s.random = () => 0.99;
  setConduitWorld(s, 16);
  put(s, 15, CY, 10, 'water'); put(s, 15, CY + 1, 10, 'water'); // player is in water
  s.mobs = {
    list: new Map(), HOSTILE: new Set([54]), hurtLog: [],
    hurt(id, dmg, x, z) { this.hurtLog.push({ id, dmg, x, z }); },
  };
  const zombie = { id: 501, type: 54, x: 11.2, y: CY, z: 10.5, health: 20, width: 0.6, height: 1.95 };
  s.mobs.list.set(501, zombie);
  s.sent.length = 0;
  conduitsTick263(s);
  const c = s.conduits.get(KEY);
  ok('tick 40 refreshes: active with 16 frames', c.active === true && c.hunting === false && c.count === 16 && Array.isArray(c.frames) && c.frames.length === 16);
  ok('activation sound block.conduit.activate', soundsOf(s, 'block.conduit.activate').length === 1 && soundsOf(s, 'block.conduit.activate')[0].x === CX + 0.5);
  ok('no deactivate sound', soundsOf(s, 'block.conduit.deactivate').length === 0);
  ok('active state synced to legacy conduit meta bit', s.setLog.length === 1 && s.setLog[0][0] === CX && s.setLog[0][1] === CY && s.setLog[0][2] === CZ && s.setLog[0][3] === ((278 << 4) | 1), JSON.stringify(s.setLog));
  ok('Conduit Power applied: id 29, 260 ticks, amp 0', s.effects.length === 1 && s.effects[0].id === 29 && s.effects[0].dur === 260 && s.effects[0].amp === 0, JSON.stringify(s.effects));
  ok('16-frame conduit does not attack', s.mobs.hurtLog.length === 0 && c.target === null);
  ok('ambient.short scheduled at 40 + 60..99 while active', soundsOf(s, 'block.conduit.ambient.short').length === 1 && c.nextAmbientSound === 40 + 60 + Math.floor(0.99 * 40), String(c.nextAmbientSound));
  ok('no ambient sound at tick 40 (80-tick cadence)', soundsOf(s, 'block.conduit.ambient').length === 0);

  // Tick 80: ambient sound + effect again, still 16 frames -> no attack.
  s.tickN = 80; s.sent.length = 0;
  conduitsTick263(s);
  ok('tick 80: effect re-applied every 40 ticks', s.effects.length === 2);
  ok('tick 80: block.conduit.ambient plays', soundsOf(s, 'block.conduit.ambient').length === 1);
  ok('tick 80: no extra activate sound while already active', soundsOf(s, 'block.conduit.activate').length === 0);
  ok('tick 80: still no attack at 16 frames', s.mobs.hurtLog.length === 0);

  // Complete the frame to 42 blocks: hunting starts, target picked, 4 damage.
  for (const p of CONDUIT_FRAME_POSITIONS263) put(s, CX + p[0], CY + p[1], CZ + p[2], 'prismarine');
  const dirtyBeforePick = s.dirty || 0;
  s.tickN = 120; s.sent.length = 0;
  conduitsTick263(s);
  ok('42 frames: hunting true, target picked', c.hunting === true && c.target === 501 && c.count === 42);
  ok('picking a target calls markDirty', (s.dirty || 0) > dirtyBeforePick);
  ok('42 frames: one attack, 4 damage, magic sound', s.mobs.hurtLog.length === 1 && s.mobs.hurtLog[0].id === 501 && s.mobs.hurtLog[0].dmg === 4 &&
    soundsOf(s, 'block.conduit.attack.target').length === 1, JSON.stringify(s.mobs.hurtLog));
  // Add a second hostile in water: the existing target stays until it dies.
  const zombie2 = { id: 502, type: 54, x: 9.8, y: CY, z: 10.5, health: 20, width: 0.6, height: 1.95 };
  s.mobs.list.set(502, zombie2);
  s.tickN = 160; s.sent.length = 0;
  conduitsTick263(s);
  ok('target is kept while alive and in range', c.target === 501 && s.mobs.hurtLog.length === 2 && s.mobs.hurtLog[1].id === 501);
  // Kill the target: the dead target is cleared at this refresh and no new
  // target is picked until the next 40-tick refresh (26.3 updateDestroyTarget).
  zombie.health = 0;
  const dirtyBeforeClear = s.dirty || 0;
  s.tickN = 200; s.sent.length = 0;
  conduitsTick263(s);
  ok('dead target is cleared without attacking or picking a new target in the same refresh', c.target === null && s.mobs.hurtLog.length === 2, JSON.stringify({ target: c.target, hurt: s.mobs.hurtLog }));
  ok('clearing the target calls markDirty', (s.dirty || 0) > dirtyBeforeClear);
  s.tickN = 240; s.sent.length = 0;
  conduitsTick263(s);
  ok('next refresh picks the other hostile in water', c.target === 502 && s.mobs.hurtLog.length === 3 && s.mobs.hurtLog[2].id === 502, JSON.stringify({ target: c.target, hurt: s.mobs.hurtLog }));
  // Target outside 8 blocks: cleared at the next refresh, no replacement.
  zombie2.x = 30.5; // > 8 blocks from the conduit
  s.tickN = 280; s.sent.length = 0;
  conduitsTick263(s);
  ok('target outside 8 blocks is cleared, no attack and no replacement target', c.target === null && s.mobs.hurtLog.length === 3, JSON.stringify({ target: c.target, hurt: s.mobs.hurtLog }));
  s.tickN = 320; s.sent.length = 0;
  conduitsTick263(s);
  ok('refresh with no valid hostile stays targetless', c.target === null && s.mobs.hurtLog.length === 3);
  // A land mob is never picked.
  const sLand = makeServer();
  sLand.tickN = 40;
  setConduitWorld(sLand, 42);
  put(sLand, 18, CY, 10, 'stone'); put(sLand, 18, CY + 1, 10, 'stone'); // dry land around x=17
  sLand.random = () => 0.99;
  sLand.mobs = { list: new Map(), HOSTILE: new Set([54]), hurtLog: [], hurt(id, dmg) { this.hurtLog.push({ id, dmg }); } };
  const landMob = { id: 601, type: 54, x: 17.5, y: CY, z: 10.5, health: 20, width: 0.6, height: 1.95 };
  sLand.mobs.list.set(601, landMob);
  const waterMob = { id: 602, type: 54, x: 11.2, y: CY, z: 10.5, health: 20, width: 0.6, height: 1.95 };
  sLand.mobs.list.set(602, waterMob);
  conduitsTick263(sLand);
  ok('land hostile within 8 blocks is not a target; water hostile is', sLand.conduits.get(KEY).target === 602 && sLand.mobs.hurtLog.length === 1 && sLand.mobs.hurtLog[0].id === 602);
  // Remove the target: target cleared.
  sLand.mobs.list.clear();
  sLand.tickN = 80;
  conduitsTick263(sLand);
  ok('no hostile in water: target cleared', sLand.conduits.get(KEY).target === null && sLand.mobs.hurtLog.length === 1);

  // Deactivation: leave 15 frame blocks -> deactivate sound, meta 0, target cleared.
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(0, 27)) erase(s, CX + p[0], CY + p[1], CZ + p[2]);
  s.tickN = 360; s.sent.length = 0; s.setLog.length = 0; s.effects.length = 0;
  conduitsTick263(s);
  ok('dropping below 16 frames deactivates', c.active === false && c.count === 15 && c.hunting === false && c.target === null, JSON.stringify({ active: c.active, count: c.count, hunting: c.hunting, target: c.target }));
  ok('deactivate sound plays', soundsOf(s, 'block.conduit.deactivate').length === 1);
  ok('legacy active meta cleared', s.setLog.length === 1 && s.setLog[0][3] === (278 << 4));
  ok('inactive conduit gives no effect', s.effects.length === 0 && s.mobs.hurtLog.length === 3);
  ok('inactive conduit sends no attack sound', soundsOf(s, 'block.conduit.attack.target').length === 0);

  // Range gate: player in water but outside the 32-block range of a 16-frame conduit.
  const sFar = makeServer();
  sFar.tickN = 40;
  setConduitWorld(sFar, 16);
  put(sFar, 45, CY, 10, 'water'); put(sFar, 45, CY + 1, 10, 'water');
  sFar.pos = { x: 45.5, y: CY, z: 10.5, yaw: 0, pitch: 0 };
  conduitsTick263(sFar);
  ok('player wet but 35 blocks away: no Conduit Power at range 32', sFar.effects.length === 0);
  // Range boundary uses block positions and a strict closerThan test: block
  // x=41 is 31 blocks from x=10 (inside 32), block x=42 is exactly 32 (outside).
  for (const bx of [41, 42]) {
    const sb = makeServer();
    sb.tickN = 40;
    setConduitWorld(sb, 16);
    put(sb, bx, CY, 10, 'water'); put(sb, bx, CY + 1, 10, 'water');
    sb.pos = { x: bx + 0.5, y: CY, z: 10.5, yaw: 0, pitch: 0 };
    conduitsTick263(sb);
    if (bx === 41) ok('player block 31 blocks away gets Conduit Power at range 32', sb.effects.length === 1 && sb.effects[0].id === 29);
    else ok('player block exactly 32 blocks away does not get Conduit Power (closerThan is strict)', sb.effects.length === 0);
  }
  // Rain path: dry land player in rain with open sky inside range gets the effect.
  const sRain = makeServer();
  sRain.tickN = 40;
  setConduitWorld(sRain, 16);
  put(sRain, 18, CY, 10, 'stone'); put(sRain, 18, CY + 1, 10, 'stone');
  sRain.pos = { x: 18.5, y: CY, z: 10.5, yaw: 0, pitch: 0 };
  sRain.raining = true;
  sRain.mobs = { list: new Map(), HOSTILE: new Set(), hurt() {}, skyOpen: () => true };
  conduitsTick263(sRain);
  ok('dry player in rain inside range gets Conduit Power', sRain.effects.length === 1 && sRain.effects[0].id === 29 && sRain.effects[0].dur === 260);
  ok('playerInWaterOrRain263 false on dry land without rain', (() => {
    const s0 = makeServer(); put(s0, 15, CY, 10, 'stone'); put(s0, 15, CY + 1, 10, 'stone');
    return playerInWaterOrRain263(s0) === false;
  })());
  ok('mobInWaterOrRain263 true for a mob standing in water', mobInWaterOrRain263(s, { x: 11.2, y: CY, z: 10.5, height: 1.95 }) === true);
  ok('mobInWaterOrRain263 false for a dry land mob', mobInWaterOrRain263(s, { x: 100.5, y: CY, z: 100.5, height: 1.95 }) === false);
}

// ---- 5. particles ------------------------------------------------------------
{
  const s = makeServer();
  s.tickN = 40;
  s.random = () => 0.0; // nextInt(50) = 0 -> every frame block emits
  setConduitWorld(s, 42);
  put(s, 15, CY, 10, 'water'); put(s, 15, CY + 1, 10, 'water');
  s.mobs = { list: new Map(), HOSTILE: new Set([54]), hurt() {} };
  conduitsTick263(s); // refresh populates frames and active
  s.tickN = 41;
  s.sent.length = 0;
  conduitsTick263(s);
  const parts = s.sent.filter((p) => p.name === 'world_particles');
  ok('particles emitted for frame blocks while active with real nautilus id 85', parts.length === 42 && parts.every((p) => p.particleId263 === CONDUIT_PARTICLE_NAUTILUS263 && CONDUIT_PARTICLE_NAUTILUS263 === 85 && p.particleId === 4 && p.particles === 1), String(parts.length));
  ok('particle packet has start position and velocity fields', parts[0].x === CX + 0.5 && parts[0].z === CZ + 0.5 && parts[0].velocity && Number.isFinite(parts[0].velocity.x));
  // With random 0.99 none of the 42 per-tick frame particles fire.
  const s2 = makeServer();
  s2.tickN = 40; s2.random = () => 0.99;
  setConduitWorld(s2, 42);
  conduitsTick263(s2);
  s2.tickN = 41; s2.sent.length = 0;
  conduitsTick263(s2);
  ok('random 1/50 gate suppresses frame particles', s2.sent.filter((p) => p.name === 'world_particles').length === 0);
  // Target particle stream when a target is held.
  const s3 = makeServer();
  s3.tickN = 41; s3.random = () => 0.99;
  setConduitWorld(s3, 42);
      s3.mobs = { list: new Map([[1, { id: 1, type: 54, x: 12, y: CY, z: 10, health: 20, width: 0.6, height: 1.95, eyeHeight: 1.74 }]]), HOSTILE: new Set([54]), hurt() {} };
  const c3 = s3.conduits.get(KEY);
  c3.active = true; c3.frames = CONDUIT_FRAME_POSITIONS263.slice(); c3.target = 1;
  s3.sent.length = 0;
  conduitsTick263(s3);
  const tp = s3.sent.filter((p) => p.name === 'world_particles');
  ok('held target gets one nautilus particle at eye height with 26.3 random velocity',
    tp.length === 1 && tp[0].x === 12 && tp[0].z === 10 && Math.abs(tp[0].y - (CY + 1.74)) < 1e-9 &&
    tp[0].particleId263 === 85 && tp[0].particleId === 4 && tp[0].particles === 1 &&
    Math.abs(tp[0].velocity.x - 1.764) < 1e-9 && Math.abs(tp[0].velocity.y - 0.9305) < 1e-9 &&
    Math.abs(tp[0].velocity.z - 1.764) < 1e-9, JSON.stringify(tp));
  // Inactive conduit with 15 frame blocks still has effectBlocks on the client
  // side of 26.3, so animationTick draws its 1/50 frame particles.
  const s4 = makeServer();
  s4.tickN = 40; s4.random = () => 0.0;
  setConduitWorld(s4, 15);
  conduitsTick263(s4);
  const c4 = s4.conduits.get(KEY);
  s4.tickN = 41; s4.sent.length = 0;
  conduitsTick263(s4);
  const p4 = s4.sent.filter((p) => p.name === 'world_particles');
  ok('inactive conduit with 15 frames emits frame particles', c4.active === false && c4.count === 15 && p4.length === 15, JSON.stringify({ active: c4.active, count: c4.count, parts: p4.length }));
  ok('inactive conduit with 15 frames attacks nothing', c4.target === null && s4.mobs === null);
}

// ---- 6. saves -----------------------------------------------------------------
{
  const s = makeServer();
  s.tickN = 100;
  s.conduits.set('10,64,10', { active: true, hunting: true, target: 501, tickCount: 7, frames: [[0, 0, 0]], nextAmbientSound: 130 });
  s.conduits.set('2,70,-4', { active: false });
  const packed = JSON.parse(JSON.stringify(packConduits263(s)));
  ok('packConduits263 plain JSON', packed['10,64,10'].active === true && packed['10,64,10'].hunting === true &&
    packed['10,64,10'].target === 501 && packed['10,64,10'].nextAmbientIn === 30 && packed['2,70,-4'].active === false, JSON.stringify(packed));
  const s2 = makeServer();
  s2.tickN = 100;
  const loaded = loadConduits263(s2, packed);
  const a = loaded.get('10,64,10'), b = loaded.get('2,70,-4');
  ok('loadConduits263 restores Map entries', loaded.size === 2 && s2.conduits === loaded && a.active && a.hunting && a.target === 501 && a.tickCount === 7 && a.nextAmbientSound === 130, JSON.stringify(a));
  ok('inactive entry loads safely', b && b.active === false && b.target === null && b.hunting === false);
  ok('conduitNbt263 carries Target', conduitNbt263(a).Target.id === 501 && conduitNbt263(b).Target === undefined);
  // Empty / corrupt data keeps the Map shape.
  const s3 = makeServer();
  const empty = loadConduits263(s3, { '1,2,3': null });
  ok('loadConduits263 tolerates null entries', empty.size === 1 && empty.get('1,2,3').active === false);
}

// ---- 7. local nautilus sprite and FlyTowardsPositionParticle motion --------
{
  const compatSrc = fs.readFileSync(root + 'app/js/render/particle-compat.js', 'utf8');
  ok('particle-compat composes real particle/nautilus.png at cell 85', /put\(85,\s*P \+ 'nautilus\.png'\)/.test(compatSrc));
  const nautilusPng = fs.readFileSync(root + 'app/assets/minecraft/textures/particle/nautilus.png');
  ok('nautilus sprite is the real 8x8 texture', nautilusPng.readUInt32BE(16) === 8 && nautilusPng.readUInt32BE(20) === 8);
  const particlesSrc = fs.readFileSync(root + 'app/js/render/particles.js', 'utf8');
  ok('world_particles real id 85 routes to nautilus factory with packet velocity',
    /rid === 85/.test(particlesSrc) && /this\.nautilus\(p\.x, p\.y, p\.z, vel\.x/.test(particlesSrc));
  const fakeGame = {
    renderer: { extraDraws: [] },
    device: { createMesh: () => ({}) },
    assets: { texture: () => null, atlasTexture: null },
    settings: { particles: 0 },
    world: { getSkyLight: () => 15, getBlockLight: () => 15 },
    gui: {},
  };
  const particles = new Particles(fakeGame);
  const added = [];
  particles.add = (p) => { added.push(p); return p; };
  particles.nautilus(10, 65, 10, 1, 2, 3);
  const np = added[0];
  ok('nautilus starts at start + velocity and flies back over 30..39 ticks',
    np && np.x === 11 && np.y === 67 && np.z === 13 && np.collide === false &&
    np.maxAge >= 30 && np.maxAge <= 39 && np.scale >= 0.2 && np.scale <= 0.7, JSON.stringify(np));
  ok('nautilus colour is 0.9*br,0.9*br,br',
    Math.abs(np.r - 0.9 * np.b) < 1e-9 && Math.abs(np.g - 0.9 * np.b) < 1e-9 && np.b >= 0.4 && np.b <= 1.0);
  const age = 15;
  np.age = age;
  np.update(np);
  const p0 = 1 - age / np.maxAge;
  const dip = (1 - p0) ** 4 * 1.2;
  ok('nautilus update matches FlyTowardsPositionParticle quartic dip',
    Math.abs(np.x - (10 + 1 * p0)) < 1e-9 && Math.abs(np.y - (65 + 2 * p0 - dip)) < 1e-9 &&
    Math.abs(np.z - (10 + 3 * p0)) < 1e-9, JSON.stringify({ x: np.x, y: np.y, z: np.z, p0, dip }));
  const routed = [];
  particles.nautilus = (...args) => routed.push(args);
  particles.onPacket({ name: 'world_particles', particleId: 4, particleId263: 85, particles: 1,
    x: 10, y: 65, z: 10, offsetX: 0, offsetY: 0, offsetZ: 0, particleData: 0.1,
    velocity: { x: 1, y: 2, z: 3 }, data: [] });
  ok('world_particles id 85 uses the packet velocity for the nautilus particle',
    routed.length === 1 && routed[0].join(',') === '10,65,10,1,2,3', JSON.stringify(routed));
}

console.log(`conduit263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
