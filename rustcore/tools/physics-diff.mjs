// physics-diff.mjs — Rust R5 physics/collision vs the JS implementation.
//
//   node rustcore/tools/physics-diff.mjs [--json] [--no-build] [--seed N]
//
// Builds the wasm (node tools/build-rust.mjs), builds the collision table from
// the live blocks.js/blockCollisionShapes data, then drives randomised
// scenarios over real chunk fixtures (tests/fixtures/263-oracle-seed42.bin),
// synthetic block layouts and named edge cases: positions, velocities,
// jump/sneak/swim/fall/knockback, slabs, walls, corner clipping, step up,
// water/lava/bubble columns, doors/stairs/fences/walls/panes/eggs, boats,
// placement intersection and entity detach. It compares full state snapshots
// every step, reports scenarios/steps/mismatches and ms/step Rust vs JS.
// Prints PASS only on 0 mismatches.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const NO_BUILD = process.argv.includes('--no-build');
const seedArg = process.argv.indexOf('--seed');
const BASE_SEED = seedArg >= 0 ? (Number(process.argv[seedArg + 1]) >>> 0) : 0x263522;

if (!NO_BUILD) {
  execFileSync(process.execPath, ['tools/build-rust.mjs'], { cwd: ROOT, stdio: 'inherit' });
}

const { World } = await import(ROOT + 'app/js/world/world.js');
const { initBlocks, blocks, blocksByName, staticCollisionBoxes } = await import(ROOT + 'app/js/world/blocks.js');
const { LocalPlayer } = await import(ROOT + 'app/js/game/physics.js');
const { BoatController } = await import(ROOT + 'app/js/game/vehicle.js');
const { detachRemovedEntities } = await import(ROOT + 'app/js/game/riding-lifecycle.js');
const { placementIntersects } = await import(ROOT + 'app/js/game/placement-collision.js');

const readJson = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
initBlocks(readJson('app/data/blocks.json'), readJson('app/data/blockCollisionShapes.json'));

const wasmBytes = fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm');
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const ex = instance.exports;
const mem = ex.memory;

// ---- scratch allocation in wasm linear memory ----
const BASE0 = 8 * 1024 * 1024;
let bump = BASE0;
function alloc(bytes, align = 8) {
  bump = (bump + align - 1) & ~(align - 1);
  const p = bump;
  bump += bytes;
  if (bump > mem.buffer.byteLength) throw new Error('wasm scratch overflow: ' + bump);
  return p;
}

// ---- block table built from the JS block definitions / shapes ----
const FL = {
  OPAQUE: 1 << 0, LIQUID: 1 << 1, WATER: 1 << 2, LAVA: 1 << 3,
  FENCE: 1 << 4, FENCE_GATE: 1 << 5, PANE: 1 << 6, WALL: 1 << 7,
  DOOR: 1 << 8, STAIRS: 1 << 9, NETHER_FENCE: 1 << 10, TURTLE_EGG: 1 << 11,
  PISTON_EXT: 1 << 12, WEB: 1 << 13, SOUL_SAND: 1 << 14, SLIME: 1 << 15,
  HAY: 1 << 16, LADDER: 1 << 17, VINE: 1 << 18, BUBBLE: 1 << 19,
  GLASS: 1 << 20, PUMPKIN: 1 << 21, AIR: 1 << 22, BBOX: 1 << 23, EXISTS: 1 << 24,
};
function buildBlockTable() {
  const nBlocks = 4096;
  const flags = new Uint32Array(nBlocks);
  const slip = new Float64Array(nBlocks);
  const stateOff = new Uint32Array(nBlocks * 16);
  const stateCnt = new Uint32Array(nBlocks * 16);
  const shapeMap = new Map();
  const boxes = [];
  const getShape = (arr) => {
    const key = arr.length === 0 ? '[]' : JSON.stringify(arr);
    let e = shapeMap.get(key);
    if (e === undefined) {
      e = { off: boxes.length / 6, cnt: arr.length };
      for (const b of arr) for (let i = 0; i < 6; i++) boxes.push(b[i]);
      shapeMap.set(key, e);
    }
    return e;
  };
  for (let id = 0; id < nBlocks; id++) {
    const b = blocks[id];
    let f = 0;
    if (!b) {
      f = FL.AIR;
      slip[id] = 0.6;
    } else {
      f = FL.EXISTS;
      const name = b.name;
      if (b.opaque) f |= FL.OPAQUE;
      if (b.isLiquid) f |= FL.LIQUID;
      if (b.isWater) f |= FL.WATER;
      if (b.isLava) f |= FL.LAVA;
      if (b.isFence) f |= FL.FENCE;
      if (b.isFenceGate) f |= FL.FENCE_GATE;
      if (b.isPane) f |= FL.PANE;
      if (b.isWall) f |= FL.WALL;
      if (b.isDoor) f |= FL.DOOR;
      if (b.isStairs) f |= FL.STAIRS;
      if (name === 'nether_brick_fence') f |= FL.NETHER_FENCE;
      if (name === 'turtle_egg') f |= FL.TURTLE_EGG;
      if (name === 'piston_extension') f |= FL.PISTON_EXT;
      if (name === 'web') f |= FL.WEB;
      if (name === 'soul_sand') f |= FL.SOUL_SAND;
      if (name === 'slime') f |= FL.SLIME;
      if (name === 'hay_block') f |= FL.HAY;
      if (name === 'ladder') f |= FL.LADDER;
      if (name === 'vine') f |= FL.VINE;
      if (name === 'bubble_column') f |= FL.BUBBLE;
      if (name === 'glass' || name === 'stained_glass') f |= FL.GLASS;
      if (name === 'pumpkin' || name === 'lit_pumpkin' || name === 'melon_block') f |= FL.PUMPKIN;
      if (b.id === 0 || name === 'air') f |= FL.AIR;
      if (b.boundingBox === 'block') f |= FL.BBOX;
      slip[id] = b.slipperiness;
    }
    flags[id] = f;
    for (let m = 0; m < 16; m++) {
      const st = id * 16 + m;
      const arr = b ? staticCollisionBoxes(id, m) : [];
      const e = getShape(arr);
      stateOff[st] = e.off;
      stateCnt[st] = e.cnt;
    }
  }
  const nBoxes = boxes.length / 6;
  const len = 16 + nBlocks * 4 + nBlocks * 8 + nBlocks * 16 * 4 * 2 + nBoxes * 6 * 8;
  const buf = new ArrayBuffer(len);
  const dv = new DataView(buf);
  const u8 = new Uint8Array(buf);
  u8.set([0x50, 0x32, 0x36, 0x33], 0); // "P263"
  dv.setUint32(4, 1, true);
  dv.setUint32(8, nBlocks, true);
  dv.setUint32(12, nBoxes, true);
  let o = 16;
  for (let i = 0; i < nBlocks; i++, o += 4) dv.setUint32(o, flags[i], true);
  for (let i = 0; i < nBlocks; i++, o += 8) dv.setFloat64(o, slip[i], true);
  for (let i = 0; i < nBlocks * 16; i++, o += 4) dv.setUint32(o, stateOff[i], true);
  for (let i = 0; i < nBlocks * 16; i++, o += 4) dv.setUint32(o, stateCnt[i], true);
  for (let i = 0; i < boxes.length; i++, o += 8) dv.setFloat64(o, boxes[i], true);
  return { buf, len, nBoxes };
}
const table = buildBlockTable();
const tablePtr = alloc(table.len, 8);
new Uint8Array(mem.buffer, tablePtr, table.len).set(new Uint8Array(table.buf));

// Vanilla MathHelper sin table exactly as app/js/game/physics.js builds it.
const sinTable = new Float32Array(65536);
for (let i = 0; i < 65536; i++) sinTable[i] = Math.sin(i * Math.PI * 2 / 65536);
const sinPtr = alloc(65536 * 4, 4);
new Float32Array(mem.buffer, sinPtr, 65536).set(sinTable);
const setupRc = ex.physics_setup(tablePtr, table.len, sinPtr);
if (setupRc !== 0) throw new Error('physics_setup failed: ' + setupRc);

// ---- dense world grid shared between Rust and the JS world mock ----
const NX = 32, NY = 48, NZ = 32, OY = 40;
const NCELLS = NX * NY * NZ;
const worldPtr = alloc(NCELLS * 2, 2);
const loadedPtr = alloc(NX * NZ, 1);
const worldView = new Uint16Array(mem.buffer, worldPtr, NCELLS);
const loadedView = new Uint8Array(mem.buffer, loadedPtr, NX * NZ);
loadedView.fill(1);
const worldRc = ex.physics_world_setup(worldPtr, 0, OY, 0, NX, NY, NZ, loadedPtr);
if (worldRc !== 0) throw new Error('physics_world_setup failed: ' + worldRc);

const wIdx = (x, y, z) => ((y - OY) * NZ + z) * NX + x;
function makeJsWorld() {
  const w = Object.create(World.prototype);
  w.getState = (x, y, z) => {
    if (x < 0 || z < 0 || x >= NX || z >= NZ) return 0;
    if (y < OY || y >= OY + NY) return 0;
    return worldView[wIdx(x, y, z)];
  };
  w.isLoaded = (x, z) => {
    if (x < 0 || z < 0 || x >= NX || z >= NZ) return false;
    return loadedView[z * NX + x] !== 0;
  };
  w.worldBorder = null;
  w.movingCollider = null;
  w.entityCollider = null;
  return w;
}
const world = makeJsWorld();

// ---- state layout (mirrors rustcore/src/physics.rs) ----
const P = {
  X: 0, Y: 1, Z: 2, PREV_X: 3, PREV_Y: 4, PREV_Z: 5,
  MOTION_X: 6, MOTION_Y: 7, MOTION_Z: 8, YAW: 9, PITCH: 10, PREV_YAW: 11, PREV_PITCH: 12,
  WIDTH: 13, HEIGHT: 14, STEP_HEIGHT: 15, LAND_FACTOR: 16, JUMP_FACTOR: 17,
  ON_GROUND: 18, COLLIDED_H: 19, COLLIDED_V: 20, IN_WATER: 21, IN_LAVA: 22, IN_WEB: 23,
  FALL_DISTANCE: 24, JUMP_TICKS: 25, SNEAKING: 26, SPRINTING: 27, SWIMMING: 28,
  SWIM_EYE_Y: 29, SWIM_SURFACE_Y: 30, HAS_SWIM_SURFACE: 31,
  FLYING: 32, ALLOW_FLYING: 33, CREATIVE: 34, INVULNERABLE: 35, SPECTATOR: 36, NO_CLIP: 37,
  FLY_SPEED: 38, WALK_SPEED: 39, FOOD: 40, SPRINT_TOGGLE: 41, FLY_TOGGLE: 42,
  PREV_JUMP: 43, PREV_FORWARD: 44, PREV_SNEAK: 45, USING_ITEM: 46, BLIND: 47,
  JUMP_BOOST: 48, DEPTH_STRIDER: 49, DOLPHINS: 50,
  DISTANCE_WALKED: 51, PREV_DISTANCE_WALKED: 52, NEXT_STEP_DISTANCE: 53, STEP_DISTANCE: 54,
  CAMERA_YAW: 55, PREV_CAMERA_YAW: 56, CAMERA_PITCH: 57, PREV_CAMERA_PITCH: 58,
  TICKS_EXISTED: 59, HEALTH: 60, RIDING: 61, SLEEPING: 62, SPEED_BASE: 63,
  MOD_BASE: 64, HAS_FALL_CB: 76, HAS_STEP_CB: 77, HAS_SWIM_CB: 78, HAS_WATER_CB: 79,
  ABILITY_CHANGED: 80, WATER_ENTER_COUNT: 81, FALL_COUNT: 82, LAST_FALL_DAMAGE: 83,
  LAST_FALL_STATE: 84, STEP_COUNT: 85, LAST_STEP_X: 86, LAST_STEP_Y: 87, LAST_STEP_Z: 88,
  LAST_STEP_STATE: 89, SWIM_SOUND_COUNT: 90, LAST_SWIM_VOLUME: 91,
  LAST_X: 92, LAST_Y: 93, LAST_Z: 94, BOAT_YAW: 95, BOAT_SPEED_MULT: 96,
  HAS_BB: 100, BB_BASE: 101, STATE_COUNT: 107,
};
const STATE_COUNT = 107;
const statePtr = alloc(STATE_COUNT * 8, 8);
const stateView = new Float64Array(mem.buffer, statePtr, STATE_COUNT);
const outPtr = alloc(1024 * 6 * 8, 8);
const outView = new Float64Array(mem.buffer, outPtr, 1024 * 6);
const bbPtr = alloc(6 * 8, 8);
const bbView = new Float64Array(mem.buffer, bbPtr, 6);
const ebPtr = alloc(6 * 8, 8);
const ebView = new Float64Array(mem.buffer, ebPtr, 6);
const boxesInPtr = alloc(64 * 6 * 8, 8);
const boxesInView = new Float64Array(mem.buffer, boxesInPtr, 64 * 6);

// ---- fixture layouts from the real Java-server chunk capture ----
const statesData263 = readJson('app/data/mc263-states.json');
const state263Map = new Uint16Array(35723);
const mapBlockName = (name) => {
  if (blocksByName[name]) return name;
  if (name === 'grass_block') return 'grass';
  if (name === 'coarse_dirt' || name === 'podzol' || name === 'rooted_dirt') return 'dirt';
  if (name === 'red_sand' || name.startsWith('suspicious_sand')) return 'sand';
  if (name.startsWith('suspicious_gravel')) return 'gravel';
  if (name === 'granite' || name === 'diorite' || name === 'andesite' || name === 'polished_granite' ||
      name === 'polished_diorite' || name === 'polished_andesite' || name === 'deepslate') return 'stone';
  if (name.startsWith('deepslate_')) {
    const t = name.slice('deepslate_'.length);
    if (blocksByName[t]) return t;
  }
  if (name.endsWith('_planks')) return 'planks';
  if (name.endsWith('_log') || name.endsWith('_wood')) return 'log';
  if (name.endsWith('_leaves')) return 'leaves';
  if (name.endsWith('_sapling')) return 'sapling';
  if (name === 'short_grass' || name === 'tall_grass') return 'tallgrass';
  if (name === 'snow') return 'snow_layer';
  if (name === 'snow_block') return 'snow';
  return null;
};
for (const b of statesData263.blocks) {
  const name = b[0], start = b[3], count = b[4];
  const mapped = mapBlockName(name);
  const id18 = mapped ? blocksByName[mapped].id : 0;
  for (let i = 0; i < count; i++) state263Map[start + i] = (id18 << 4);
}
const manifest = readJson('tests/fixtures/263-oracle-seed42.json');
const bin = fs.readFileSync(ROOT + 'tests/fixtures/263-oracle-seed42.bin');
const CHUNK_REC = 8 + 24 * (4 + 4096 * 2 + 64);
const chunkIndex = new Map();
manifest.chunks.forEach((c, i) => chunkIndex.set(c.x + ',' + c.z, i));
function read263State(ci, x, y, z) {
  const lx = x & 15, lz = z & 15;
  const ly = y + 64;
  const sy = ly >> 4, lyy = ly & 15;
  const base = 12 + ci * CHUNK_REC + 8 + sy * 8260 + 4;
  const idx = (lyy << 8) | (lz << 4) | lx;
  const st = bin.readUInt16LE(base + idx * 2);
  return state263Map[st] || 0;
}
function buildFixtureLayout(centerX, centerZ) {
  const layout = new Uint16Array(NCELLS);
  const gx0 = (centerX - 1) * 16 + 8;
  const gz0 = (centerZ - 1) * 16 + 8;
  for (let iy = 0; iy < NY; iy++) {
    const y = OY + iy;
    for (let iz = 0; iz < NZ; iz++) {
      const z = gz0 + iz;
      const cz = Math.floor(z / 16);
      for (let ix = 0; ix < NX; ix++) {
        const x = gx0 + ix;
        const cx = Math.floor(x / 16);
        const ci = chunkIndex.get(cx + ',' + cz);
        layout[wIdx(ix, y, iz)] = ci === undefined ? 0 : read263State(ci, x, y, z);
      }
    }
  }
  return layout;
}
const groupCenters = [];
for (const c of manifest.chunks) {
  let ok = true, fluid = 0;
  for (let dx = -1; dx <= 1 && ok; dx++) for (let dz = -1; dz <= 1; dz++) {
    const cc = manifest.chunks[chunkIndex.get((c.x + dx) + ',' + (c.z + dz))];
    if (!cc) { ok = false; break; }
    fluid += cc.fluidSum || 0;
  }
  if (ok) groupCenters.push({ x: c.x, z: c.z, fluid });
}
groupCenters.sort((a, b) => b.fluid - a.fluid);
const fixtureLayouts = [];
if (groupCenters.length) {
  const picked = [];
  const add = (c) => { if (c && !picked.some((p) => p.x === c.x && p.z === c.z)) picked.push(c); };
  add(groupCenters[0]);
  add(groupCenters.find((c) => Math.abs(c.x) <= 1 && Math.abs(c.z) <= 1) || groupCenters[Math.floor(groupCenters.length / 2)]);
  add(groupCenters[Math.floor(groupCenters.length / 3)]);
  for (const c of picked) fixtureLayouts.push({ center: c, layout: buildFixtureLayout(c.x, c.z) });
}

// ---- block palette for special-shape overlays ----
const palette = [];
const addPal = (name, metas = [0]) => {
  const b = blocksByName[name];
  if (!b) return;
  for (const m of metas) palette.push((b.id << 4) | (m & 15));
};
addPal('stone', [0, 1, 2, 3, 4, 5, 6]);
addPal('stone_slab', [...Array(16).keys()]);
addPal('wooden_slab', [...Array(16).keys()]);
addPal('oak_stairs', [...Array(16).keys()]);
addPal('spruce_stairs', [...Array(16).keys()]);
addPal('fence', [0]);
addPal('nether_brick_fence', [0]);
addPal('fence_gate', [...Array(16).keys()]);
addPal('glass_pane', [0]);
addPal('iron_bars', [0]);
addPal('cobblestone_wall', [0, 1]);
addPal('wooden_door', [...Array(16).keys()]);
addPal('iron_door', [...Array(16).keys()]);
addPal('turtle_egg', [0, 1, 2, 3]);
addPal('ladder', [2, 3, 4, 5]);
addPal('vine', [...Array(16).keys()]);
addPal('hopper', [0]);
addPal('cauldron', [0]);
addPal('trapdoor', [...Array(16).keys()]);
addPal('snow_layer', [0, 1, 2]);
addPal('carpet', [0]);
addPal('water', [...Array(16).keys()]);
addPal('flowing_water', [...Array(16).keys()]);
addPal('lava', [...Array(16).keys()]);
addPal('flowing_lava', [...Array(16).keys()]);
addPal('bubble_column', [0, 1]);
addPal('web', [0]);
addPal('soul_sand', [0]);
addPal('slime', [0]);
addPal('hay_block', [0]);
addPal('glass', [0]);
addPal('stained_glass', [0]);
addPal('chest', [...Array(8).keys()]);
addPal('farmland', [0]);
addPal('piston_extension', [0]);
addPal('bed', [0, 1, 2, 3, 8, 9, 10, 11]);
const validIds = [];
for (let id = 1; id < 4096; id++) if (blocks[id]) validIds.push(id);

const remBufPtr = alloc(64 * 4, 4);
const remView = new Int32Array(mem.buffer, remBufPtr, 64);
const gameBufPtr = alloc(16 * 4, 4);
const gameView = new Int32Array(mem.buffer, gameBufPtr, 16);
const entBufPtr = alloc(64 * 20 * 4, 4);
const entView = new Int32Array(mem.buffer, entBufPtr, 64 * 20);

// ---- deterministic RNG ----
function mulberry32(a) {
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
class Rng {
  constructor(seed) { this.r = mulberry32(seed >>> 0); }
  next() { return this.r(); }
  range(a, b) { return a + (b - a) * this.r(); }
  int(a, b) { return Math.floor(this.range(a, b + 1)); }
  chance(p) { return this.r() < p; }
  pick(arr) { return arr[Math.floor(this.r() * arr.length)]; }
}

const SPRINT_UUID = '662a6b8d-da3e-4c1c-8813-96ea6097278d';
const FIELD_NAMES = new Array(STATE_COUNT).fill('');
for (const [k, v] of Object.entries(P)) {
  if (typeof v === 'number' && k !== 'STATE_COUNT' && k !== 'BB_BASE' && k !== 'MOD_BASE') FIELD_NAMES[v] = k;
}
for (let i = 0; i < 4; i++) {
  FIELD_NAMES[P.MOD_BASE + i * 3] = 'mod' + i + '.op';
  FIELD_NAMES[P.MOD_BASE + i * 3 + 1] = 'mod' + i + '.amount';
  FIELD_NAMES[P.MOD_BASE + i * 3 + 2] = 'mod' + i + '.excluded';
}
for (let i = 0; i < 6; i++) FIELD_NAMES[P.BB_BASE + i] = 'bb' + i;

const state163 = (() => { const b = blocksByName.turtle_egg; return b ? (b.id << 4) : 0; })();
const bubbleState = (() => { const b = blocksByName.bubble_column; return b ? (b.id << 4) : (279 << 4); })();

function newEvents() {
  return { water: 0, fallCount: 0, fallDmg: 0, fallState: 0, stepCount: 0, stepX: 0, stepY: 0, stepZ: 0, stepState: 0, swimCount: 0, swimVol: 0, ability: 0 };
}
function attachCallbacks(p, ev) {
  p.onWaterEnter = () => { ev.water++; };
  p.onFall = (dmg, st) => { ev.fallCount++; ev.fallDmg = dmg; ev.fallState = st; };
  p.onStep = (x, y, z, st) => { ev.stepCount++; ev.stepX = x; ev.stepY = y; ev.stepZ = z; ev.stepState = st; };
  p.onSwim = (vol) => { ev.swimCount++; ev.swimVol = vol; };
}

function snapPlayer(p, ev, abilityCh) {
  const a = new Float64Array(STATE_COUNT);
  const n = (v) => (v === undefined || v === null ? 0 : v);
  a[P.X] = p.x; a[P.Y] = p.y; a[P.Z] = p.z;
  a[P.PREV_X] = n(p.prevX); a[P.PREV_Y] = n(p.prevY); a[P.PREV_Z] = n(p.prevZ);
  a[P.MOTION_X] = p.motionX; a[P.MOTION_Y] = p.motionY; a[P.MOTION_Z] = p.motionZ;
  a[P.YAW] = p.yaw; a[P.PITCH] = p.pitch; a[P.PREV_YAW] = n(p.prevYaw); a[P.PREV_PITCH] = n(p.prevPitch);
  a[P.WIDTH] = p.width; a[P.HEIGHT] = p.height; a[P.STEP_HEIGHT] = p.stepHeight;
  a[P.LAND_FACTOR] = p.landMovementFactor; a[P.JUMP_FACTOR] = p.jumpMovementFactor;
  a[P.ON_GROUND] = p.onGround ? 1 : 0;
  a[P.COLLIDED_H] = p.collidedH ? 1 : 0;
  a[P.COLLIDED_V] = p.collidedV ? 1 : 0;
  a[P.IN_WATER] = p.inWater ? 1 : 0;
  a[P.IN_LAVA] = p.inLava ? 1 : 0;
  a[P.IN_WEB] = p.inWeb ? 1 : 0;
  a[P.FALL_DISTANCE] = p.fallDistance;
  a[P.JUMP_TICKS] = p.jumpTicks;
  a[P.SNEAKING] = p.sneaking ? 1 : 0;
  a[P.SPRINTING] = p.sprinting ? 1 : 0;
  a[P.SWIMMING] = p.swimming ? 1 : 0;
  a[P.SWIM_EYE_Y] = n(p.swimEyeY);
  const hasSurf = p.swimSurfaceY !== null && p.swimSurfaceY !== undefined;
  a[P.SWIM_SURFACE_Y] = hasSurf ? p.swimSurfaceY : 0;
  a[P.HAS_SWIM_SURFACE] = hasSurf ? 1 : 0;
  a[P.FLYING] = p.flying ? 1 : 0;
  a[P.ALLOW_FLYING] = p.allowFlying ? 1 : 0;
  a[P.CREATIVE] = p.creative ? 1 : 0;
  a[P.INVULNERABLE] = p.invulnerable ? 1 : 0;
  a[P.SPECTATOR] = p.spectator ? 1 : 0;
  a[P.NO_CLIP] = p.noClip ? 1 : 0;
  a[P.FLY_SPEED] = p.flySpeed;
  a[P.WALK_SPEED] = p.walkSpeed;
  a[P.FOOD] = p.food;
  a[P.SPRINT_TOGGLE] = p.sprintToggleTimer;
  a[P.FLY_TOGGLE] = p.flyToggleTimer;
  a[P.PREV_JUMP] = p.prevJump ? 1 : 0;
  a[P.PREV_FORWARD] = p.prevForwardHeld ? 1 : 0;
  a[P.PREV_SNEAK] = p.prevSneak ? 1 : 0;
  a[P.USING_ITEM] = p.usingItem ? 1 : 0;
  a[P.BLIND] = p.blind ? 1 : 0;
  a[P.JUMP_BOOST] = p.jumpBoost;
  a[P.DEPTH_STRIDER] = p.depthStrider;
  a[P.DOLPHINS] = p.dolphinsGrace ? 1 : 0;
  a[P.DISTANCE_WALKED] = p.distanceWalked;
  a[P.PREV_DISTANCE_WALKED] = n(p.prevDistanceWalked);
  a[P.NEXT_STEP_DISTANCE] = p.nextStepDistance;
  a[P.STEP_DISTANCE] = n(p.stepDistance);
  a[P.CAMERA_YAW] = p.cameraYaw;
  a[P.PREV_CAMERA_YAW] = n(p.prevCameraYaw);
  a[P.CAMERA_PITCH] = p.cameraPitch;
  a[P.PREV_CAMERA_PITCH] = n(p.prevCameraPitch);
  a[P.TICKS_EXISTED] = p.ticksExisted;
  a[P.HEALTH] = p.health === undefined ? 20 : p.health;
  a[P.RIDING] = p.ridingEntity ? 1 : 0;
  a[P.SLEEPING] = p.sleeping ? 1 : 0;
  a[P.SPEED_BASE] = p.speedAttr.base;
  const mods = p.speedAttr.modifiers || [];
  for (let i = 0; i < 4; i++) {
    const m = mods[i];
    if (m) {
      a[P.MOD_BASE + i * 3] = m.operation;
      a[P.MOD_BASE + i * 3 + 1] = m.amount;
      a[P.MOD_BASE + i * 3 + 2] = m.uuid === SPRINT_UUID ? 1 : 0;
    } else {
      a[P.MOD_BASE + i * 3] = -1;
      a[P.MOD_BASE + i * 3 + 1] = 0;
      a[P.MOD_BASE + i * 3 + 2] = 0;
    }
  }
  a[P.HAS_FALL_CB] = p.onFall ? 1 : 0;
  a[P.HAS_STEP_CB] = p.onStep ? 1 : 0;
  a[P.HAS_SWIM_CB] = p.onSwim ? 1 : 0;
  a[P.HAS_WATER_CB] = p.onWaterEnter ? 1 : 0;
  a[P.ABILITY_CHANGED] = abilityCh ? 1 : 0;
  a[P.WATER_ENTER_COUNT] = ev.water;
  a[P.FALL_COUNT] = ev.fallCount;
  a[P.LAST_FALL_DAMAGE] = ev.fallDmg;
  a[P.LAST_FALL_STATE] = ev.fallState;
  a[P.STEP_COUNT] = ev.stepCount;
  a[P.LAST_STEP_X] = ev.stepX;
  a[P.LAST_STEP_Y] = ev.stepY;
  a[P.LAST_STEP_Z] = ev.stepZ;
  a[P.LAST_STEP_STATE] = ev.stepState;
  a[P.SWIM_SOUND_COUNT] = ev.swimCount;
  a[P.LAST_SWIM_VOLUME] = ev.swimVol;
  a[P.LAST_X] = n(p._lastX); a[P.LAST_Y] = n(p._lastY); a[P.LAST_Z] = n(p._lastZ);
  a[P.BOAT_YAW] = n(p.boatYaw);
  a[P.BOAT_SPEED_MULT] = n(p.boatSpeedMult);
  a[P.HAS_BB] = p._bb ? 1 : 0;
  if (p._bb) for (let i = 0; i < 6; i++) a[P.BB_BASE + i] = p._bb[i];
  return a;
}

function snapBoat(boat) {
  const zero = newEvents();
  const a = snapPlayer(boat.body, zero, false);
  a[P.BOAT_YAW] = boat.yaw;
  a[P.BOAT_SPEED_MULT] = boat.speedMultiplier;
  return a;
}

function makePlayer(cfg) {
  const p = new LocalPlayer();
  if (cfg.width !== undefined) p.width = cfg.width;
  if (cfg.height !== undefined) p.height = cfg.height;
  if (cfg.stepHeight !== undefined) p.stepHeight = cfg.stepHeight;
  p.setPosition(cfg.x, cfg.y, cfg.z);
  const keys = [
    'motionX', 'motionY', 'motionZ', 'yaw', 'pitch', 'prevYaw', 'prevPitch', 'prevX', 'prevY', 'prevZ',
    'landMovementFactor', 'jumpMovementFactor', 'onGround', 'collidedH', 'collidedV', 'inWater', 'inLava', 'inWeb',
    'fallDistance', 'jumpTicks', 'sneaking', 'sprinting', 'swimming', 'swimEyeY', 'swimSurfaceY',
    'flying', 'allowFlying', 'creative', 'invulnerable', 'spectator', 'noClip', 'flySpeed', 'walkSpeed', 'food',
    'sprintToggleTimer', 'flyToggleTimer', 'prevJump', 'prevForwardHeld', 'prevSneak', 'usingItem', 'blind',
    'jumpBoost', 'depthStrider', 'dolphinsGrace', 'distanceWalked', 'prevDistanceWalked', 'nextStepDistance',
    'stepDistance', 'cameraYaw', 'prevCameraYaw', 'cameraPitch', 'prevCameraPitch', 'ticksExisted', 'sleeping',
  ];
  for (const k of keys) if (cfg[k] !== undefined) p[k] = cfg[k];
  p.health = cfg.health === undefined ? 20 : cfg.health;
  if (cfg.riding !== undefined) p.ridingEntity = cfg.riding ? {} : null;
  if (cfg.speedBase !== undefined || cfg.mods !== undefined) {
    p.speedAttr = { base: cfg.speedBase === undefined ? 0.1 : cfg.speedBase, modifiers: (cfg.mods || []).map((m) => ({ uuid: m.uuid || '', operation: m.operation, amount: m.amount })) };
  }
  return p;
}

let scenariosCompared = 0;
let stepsCompared = 0;
let mismatches = 0;
let directChecks = 0;
const firstBad = [];
function recordBad(kind, id, detail) {
  mismatches++;
  if (firstBad.length < 24) firstBad.push(kind + ' #' + id + ': ' + detail);
}
function compareArrays(kind, id, stepNo, js, rust) {
  directChecks++;
  const diffs = [];
  for (let i = 0; i < STATE_COUNT; i++) {
    const a = js[i], b = rust[i];
    if (a !== b && !(Number.isNaN(a) && Number.isNaN(b))) {
      diffs.push((FIELD_NAMES[i] || i) + ' js=' + a + ' rust=' + b);
      if (diffs.length >= 4) break;
    }
  }
  if (diffs.length) {
    recordBad(kind, id, 'step ' + stepNo + ' ' + diffs.join('; '));
    return false;
  }
  return true;
}
function sameNumber(a, b) { return a === b || (Number.isNaN(a) && Number.isNaN(b)); }
function compareBoxes(kind, id, label, jsBoxes, rustFlat, rustCount) {
  directChecks++;
  if (jsBoxes.length !== rustCount) {
    recordBad(kind, id, label + ' box count js=' + jsBoxes.length + ' rust=' + rustCount);
    return false;
  }
  for (let i = 0; i < rustCount; i++) {
    for (let j = 0; j < 6; j++) {
      const a = jsBoxes[i][j], b = rustFlat[i * 6 + j];
      if (!sameNumber(a, b)) {
        recordBad(kind, id, label + ' box ' + i + '[' + j + '] js=' + a + ' rust=' + b + ' box=' + JSON.stringify(jsBoxes[i]));
        return false;
      }
    }
  }
  return true;
}

function pickState(rng) {
  if (rng.chance(0.72)) return rng.pick(palette);
  const id = rng.pick(validIds);
  return (id << 4) | rng.int(0, 15);
}
const STONE = blocksByName.stone ? (blocksByName.stone.id << 4) : (1 << 4);
const AIR = 0;

function randomInput(rng) {
  let m = 0;
  if (rng.chance(0.45)) m |= 1;
  if (rng.chance(0.12)) m |= 2;
  if (rng.chance(0.18)) m |= 4;
  if (rng.chance(0.18)) m |= 8;
  if (rng.chance(0.25)) m |= 16;
  if (rng.chance(0.22)) m |= 32;
  if (rng.chance(0.25)) m |= 64;
  return m;
}
function inputObj(mask) {
  return {
    forward: !!(mask & 1), back: !!(mask & 2), left: !!(mask & 4), right: !!(mask & 8),
    jump: !!(mask & 16), sneak: !!(mask & 32), sprint: !!(mask & 64),
  };
}

function writePlayerToRust(slot, p, ev, ability) {
  const s = snapPlayer(p, ev, ability);
  stateView.set(s);
  const rc = ex.physics_player_set_state(slot, statePtr);
  if (rc !== 0) throw new Error('physics_player_set_state rc=' + rc);
}

function compareTickResult(kind, id, stepNo, p, ev, ability) {
  const jsSnap = snapPlayer(p, ev, ability);
  const rc = ex.physics_player_get_state(0, statePtr);
  if (rc !== 0) throw new Error('physics_player_get_state rc=' + rc);
  return compareArrays(kind, id, stepNo, jsSnap, stateView);
}

function setCell(x, y, z, state) {
  if (x < 0 || x >= NX || z < 0 || z >= NZ || y < OY || y >= OY + NY) return;
  worldView[wIdx(x, y, z)] = state;
}
function fillLayer(y, state) {
  for (let z = 0; z < NZ; z++) {
    const base = ((y - OY) * NZ + z) * NX;
    worldView.fill(state, base, base + NX);
  }
}
function fillBox(x0, y0, z0, x1, y1, z1, state) {
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) setCell(x, y, z, state);
}
function clearWorld() {
  worldView.fill(0);
  loadedView.fill(1);
}
function clearBodyAt(sx, sy, sz) {
  setCell(sx, sy, sz, AIR);
  setCell(sx, sy + 1, sz, AIR);
  setCell(sx, sy + 2, sz, AIR);
}
function overlayWorld(rng, cx, fy, cz, count) {
  for (let i = 0; i < count; i++) {
    const x = cx + rng.int(-6, 6), z = cz + rng.int(-6, 6), y = fy + rng.int(0, 5);
    setCell(x, y, z, pickState(rng));
  }
}
function findFixtureSpawn(rng) {
  for (let t = 0; t < 200; t++) {
    const x = rng.int(2, NX - 3), z = rng.int(2, NZ - 3);
    let top = -1;
    for (let y = OY + NY - 2; y >= OY + 2; y--) {
      if (worldView[wIdx(x, y, z)] !== 0) { top = y; break; }
    }
    if (top >= OY + 2 && top <= OY + NY - 6) {
      return { x: x + 0.5, y: top + 1.0, z: z + 0.5, sx: x, sy: top + 1, sz: z, floorY: top };
    }
  }
  return { x: 16.5, y: 66.0, z: 16.5, sx: 16, sy: 66, sz: 16, floorY: 65 };
}

function prepareMovementWorld(rng) {
  if (fixtureLayouts.length && rng.chance(0.55)) {
    const fx = rng.pick(fixtureLayouts);
    worldView.set(fx.layout);
    loadedView.fill(1);
    const sp = findFixtureSpawn(rng);
    if (rng.chance(0.35)) overlayWorld(rng, sp.sx, sp.floorY, sp.sz, rng.int(2, 18));
    clearBodyAt(sp.sx, sp.sy, sp.sz);
    return sp;
  }
  clearWorld();
  const floorY = 60 + rng.int(0, 4);
  const floorState = rng.chance(0.92) ? STONE : pickState(rng);
  for (let y = OY; y <= floorY; y++) fillLayer(y, floorState);
  const cx = 16, cz = 16;
  const n = rng.int(4, 70);
  for (let i = 0; i < n; i++) {
    const x = cx + rng.int(-7, 7), z = cz + rng.int(-7, 7), y = floorY + 1 + rng.int(0, 5);
    setCell(x, y, z, pickState(rng));
  }
  const sy = floorY + 1;
  clearBodyAt(cx, sy, cz);
  return { x: cx + 0.5 + rng.range(-0.2, 0.2), y: sy + rng.range(0, 0.25), z: cz + 0.5 + rng.range(-0.2, 0.2), sx: cx, sy, sz: cz, floorY };
}

function randomMods(rng) {
  const n = rng.int(0, 2);
  const mods = [];
  for (let i = 0; i < n; i++) {
    const uuid = rng.chance(0.25) ? SPRINT_UUID : 'mod-' + i;
    mods.push({ uuid, operation: rng.int(0, 2), amount: rng.range(-0.2, 0.5) });
  }
  return mods;
}

function randomPlayerCfg(rng, sp) {
  const cfg = {
    x: sp.x + rng.range(-0.35, 0.35),
    y: sp.y + rng.range(0, 1.8),
    z: sp.z + rng.range(-0.35, 0.35),
    motionX: rng.chance(0.6) ? rng.range(-0.6, 0.6) : 0,
    motionY: rng.chance(0.6) ? rng.range(-0.8, 0.4) : 0,
    motionZ: rng.chance(0.6) ? rng.range(-0.6, 0.6) : 0,
    yaw: rng.range(-180, 180),
    pitch: rng.range(-90, 90),
    stepHeight: rng.chance(0.15) ? 1.0 : (rng.chance(0.15) ? 0.5 : Math.fround(0.6)),
    landMovementFactor: Math.fround(rng.chance(0.8) ? 0.1 : rng.range(0.05, 0.25)),
    jumpMovementFactor: Math.fround(0.02),
    fallDistance: rng.chance(0.25) ? rng.range(0, 8) : 0,
    jumpTicks: rng.chance(0.25) ? rng.int(0, 8) : 0,
    sneaking: rng.chance(0.2),
    sprinting: rng.chance(0.2),
    swimming: rng.chance(0.3),
    flying: false,
    allowFlying: rng.chance(0.1),
    spectator: rng.chance(0.03),
    creative: rng.chance(0.1),
    invulnerable: rng.chance(0.05),
    flySpeed: 0.05,
    food: rng.pick([20, 20, 20, 6, 4, 0]),
    depthStrider: rng.pick([0, 0, 1, 2, 3]),
    dolphinsGrace: rng.chance(0.05),
    jumpBoost: rng.pick([-1, -1, -1, 0, 1, 2]),
    usingItem: rng.chance(0.06),
    blind: rng.chance(0.05),
    ticksExisted: rng.int(0, 5),
    health: rng.chance(0.05) ? 0 : 20,
    nextStepDistance: rng.range(0.5, 4),
    distanceWalked: rng.range(0, 20),
    cameraYaw: rng.range(-0.2, 0.2),
    cameraPitch: rng.range(-1, 1),
    prevJump: rng.chance(0.2),
    prevForwardHeld: rng.chance(0.2),
    prevSneak: rng.chance(0.2),
    sprintToggleTimer: rng.int(0, 7),
    flyToggleTimer: rng.int(0, 7),
    speedBase: 0.1,
    mods: randomMods(rng),
    callbacks: true,
  };
  if (cfg.allowFlying && rng.chance(0.4)) cfg.flying = true;
  return cfg;
}

function runTickScenario(id, cfg, inputs, kind = 'tick') {
  scenariosCompared++;
  const p = makePlayer(cfg);
  const ev = newEvents();
  if (cfg.callbacks !== false) attachCallbacks(p, ev);
  writePlayerToRust(0, p, ev, 0);
  for (let i = 0; i < inputs.length; i++) {
    const mask = inputs[i];
    const res = p.tick(world, inputObj(mask));
    ev.ability = res.abilitiesChanged ? 1 : 0;
    const rc = ex.physics_player_tick(0, mask);
    stepsCompared++;
    if ((rc ? 1 : 0) !== (res.abilitiesChanged ? 1 : 0)) {
      recordBad(kind, id, 'step ' + i + ' abilitiesChanged js=' + (res.abilitiesChanged ? 1 : 0) + ' rust=' + rc);
      return false;
    }
    if (!compareTickResult(kind, id, i, p, ev, res.abilitiesChanged)) return false;
  }
  return true;
}

function runActionScenario(id, cfg, action, args, kind = 'action') {
  scenariosCompared++;
  const p = makePlayer(cfg);
  const ev = newEvents();
  if (cfg.callbacks !== false) attachCallbacks(p, ev);
  writePlayerToRust(0, p, ev, 0);
  let jsRet = null, rustRet = 0;
  switch (action) {
    case 'move':
      p.moveEntity(world, args[0], args[1], args[2]);
      rustRet = ex.physics_player_move(0, args[0], args[1], args[2]);
      break;
    case 'moveFlying':
      p.moveFlying(args[0], args[1], args[2]);
      rustRet = ex.physics_player_move_flying(0, args[0], args[1], args[2]);
      break;
    case 'moveHeading':
      p._moveWithHeading(world, args[0], args[1], args[2]);
      rustRet = ex.physics_player_move_heading(0, args[0], args[1], args[2]);
      break;
    case 'moveWithHeading':
      p.moveEntityWithHeading(world, args[0], args[1]);
      rustRet = ex.physics_player_move_with_heading(0, args[0], args[1]);
      break;
    case 'jump':
      p.jump();
      rustRet = ex.physics_player_jump(0);
      break;
    case 'handleWater':
      jsRet = p.handleWaterMovement(world) ? 1 : 0;
      rustRet = ex.physics_player_handle_water(0);
      break;
    case 'isInLava':
      jsRet = p.isInLava(world) ? 1 : 0;
      rustRet = ex.physics_player_is_in_lava(0);
      break;
    case 'isOnLadder':
      jsRet = p.isOnLadder(world) ? 1 : 0;
      rustRet = ex.physics_player_is_on_ladder(0);
      break;
    case 'offsetLiquid':
      jsRet = p.isOffsetPositionInLiquid(world, args[0], args[1], args[2]) ? 1 : 0;
      rustRet = ex.physics_player_is_offset_in_liquid(0, args[0], args[1], args[2]);
      break;
    case 'updateSwimming':
      jsRet = p.updateSwimming(world) ? 1 : 0;
      rustRet = ex.physics_player_update_swimming(0);
      break;
    case 'bubble': {
      const d1 = p.bubbleDrag(world), a1 = p.bubbleAirAbove(world) ? 1 : 0;
      const d2 = ex.physics_player_bubble_drag(0), a2 = ex.physics_player_bubble_air_above(0);
      stepsCompared++;
      if (d1 !== d2 || a1 !== a2) {
        recordBad(kind, id, 'bubble drag/air js=' + d1 + ',' + a1 + ' rust=' + d2 + ',' + a2);
        return false;
      }
      break;
    }
    case 'pushOut':
      p.pushOutOfBlocks(world, args[0], args[1], args[2]);
      rustRet = ex.physics_player_push_out_of_blocks(0, args[0], args[1], args[2]);
      break;
    default:
      throw new Error('unknown action ' + action);
  }
  stepsCompared++;
  if (jsRet !== null && jsRet !== rustRet) {
    recordBad(kind, id, action + ' return js=' + jsRet + ' rust=' + rustRet);
    return false;
  }
  return compareTickResult(kind, id, 0, p, ev, 0);
}

function runCollisionScenario(id, rng) {
  scenariosCompared++;
  const pts = [];
  for (let k = 0; k < 10; k++) {
    const x = rng.int(0, NX - 1), y = rng.int(OY, OY + NY - 1), z = rng.int(0, NZ - 1);
    const jsBoxes = [];
    world.collisionBoxes(x, y, z, jsBoxes);
    const n = ex.physics_collision_boxes(x, y, z, outPtr, 1024);
    stepsCompared++;
    if (n < 0 || !compareBoxes('collision', id, `boxes@${x},${y},${z}`, jsBoxes, outView, n)) return false;
  }
  for (let k = 0; k < 8; k++) {
    const bx = rng.range(0.5, NX - 2);
    const by = rng.range(OY + 1, OY + NY - 12);
    const bz = rng.range(0.5, NZ - 2);
    const bb = [bx, by, bz, bx + rng.range(0.05, 2.0), by + rng.range(0.05, 2.5), bz + rng.range(0.05, 2.0)];
    bbView.set(bb);
    const jsBoxes = world.getCollisions(bb);
    const n = ex.physics_get_collisions(bbPtr, outPtr, 1024);
    stepsCompared++;
    if (n < 0 || !compareBoxes('getCollisions', id, 'bb=' + JSON.stringify(bb.map((v) => +v.toFixed(3))), jsBoxes, outView, n)) return false;
  }
  for (let k = 0; k < 4; k++) {
    const nb = rng.int(1, 5);
    const boxes = [];
    boxesInView.fill(0);
    for (let i = 0; i < nb; i++) {
      const b = [
        rng.range(0, 0.5), rng.range(0, 0.5), rng.range(0, 0.5),
        rng.range(0.5, 1), rng.range(0.5, 1), rng.range(0.5, 1),
      ];
      if (rng.chance(0.5)) { b[3] = rng.range(0.1, 1); b[4] = rng.range(0.1, 1); b[5] = rng.range(0.1, 1); }
      boxes.push(b);
      for (let j = 0; j < 6; j++) boxesInView[i * 6 + j] = b[j];
    }
    const px = rng.range(-0.5, 1.5), py = rng.range(-0.5, 1.5), pz = rng.range(-0.5, 1.5);
    const eb = [rng.range(-1, 0.5), rng.range(-1, 0.5), rng.range(-1, 0.5), rng.range(0.5, 2), rng.range(0.5, 2), rng.range(0.5, 2)];
    ebView.set(eb);
    const js = placementIntersects(boxes, { x: px, y: py, z: pz }, eb) ? 1 : 0;
    const rust = ex.physics_placement_intersects(boxesInPtr, nb, px, py, pz, ebPtr) ? 1 : 0;
    stepsCompared++;
    if (js !== rust) {
      recordBad('placement', id, 'js=' + js + ' rust=' + rust + ' boxes=' + JSON.stringify(boxes) + ' eb=' + JSON.stringify(eb));
      return false;
    }
  }
  return true;
}

function runBoatScenario(id, cfg, ticks) {
  scenariosCompared++;
  const e = { x: cfg.x, y: cfg.y, z: cfg.z, motionX: cfg.mx, motionY: cfg.my, motionZ: cfg.mz, yaw: cfg.yaw };
  const boat = new BoatController(world, e);
  ex.physics_boat_init(1, cfg.x, cfg.y, cfg.z, cfg.mx, cfg.my, cfg.mz, cfg.yaw);
  for (let i = 0; i < ticks.length; i++) {
    const t = ticks[i];
    if (t.server) {
      boat.setFromServer(t.x, t.y, t.z, t.yaw);
      ex.physics_boat_set_server(1, t.x, t.y, t.z, t.yaw);
    } else {
      boat.tick(t.strafe, t.forward, t.riderYaw);
      ex.physics_boat_tick(1, t.strafe, t.forward, t.riderYaw);
    }
    ex.physics_player_get_state(1, statePtr);
    stepsCompared++;
    if (!compareArrays('boat', id, i, snapBoat(boat), stateView)) return false;
  }
  return true;
}

function runDetachScenario(id, rng) {
  scenariosCompared++;
  const nrem = rng.int(0, 6);
  const removed = [];
  const pool = [];
  for (let i = 1; i <= 10; i++) pool.push(i * 10 + rng.int(0, 9));
  for (let i = 0; i < nrem; i++) removed.push(rng.pick(pool));
  const nEnt = rng.int(0, 10);
  const entityIds = [];
  for (let i = 0; i < nEnt; i++) entityIds.push(pool[i]);
  const hasPlayer = rng.chance(0.85);
  const gRiding = rng.chance(0.85) ? rng.pick(pool) : -1;
  const prId = rng.chance(0.7) ? rng.pick(pool) : null;
  const prBoat = rng.chance(0.5);
  const selfRiding = rng.pick(pool);
  let dropped = false;
  const player = hasPlayer ? { ridingEntity: prId === null ? null : { id: prId }, ridingBoat: prBoat } : null;
  const game = { ridingEntityId: gRiding, player, _dropVehicle: () => { dropped = true; } };
  const self = { riding: selfRiding };
  const entities = [];
  for (let i = 0; i < nEnt; i++) {
    const ent = {
      id: entityIds[i],
      riding: rng.chance(0.5) ? rng.pick(pool) : -1,
      passenger: rng.chance(0.5) ? rng.pick(pool) : -1,
    };
    if (rng.chance(0.55)) {
      const len = rng.int(0, 5);
      ent.passengerList = [];
      for (let j = 0; j < len; j++) ent.passengerList.push(rng.pick(pool));
    }
    entities.push(ent);
  }
  const initialEntities = entities.map((en) => ({
    id: en.id, riding: en.riding, passenger: en.passenger,
    ...(en.passengerList ? { passengerList: en.passengerList.slice() } : {}),
  }));
  const manager = { game, self, map: new Map(entities.map((en) => [en.id, en])) };
  detachRemovedEntities(manager, removed);

  remView.fill(0);
  for (let i = 0; i < removed.length; i++) remView[i] = removed[i];
  gameView.fill(0);
  gameView[0] = gRiding;
  gameView[1] = hasPlayer && prId !== null ? prId : -1;
  gameView[2] = hasPlayer && prBoat ? 1 : 0;
  gameView[3] = selfRiding;
  gameView[4] = 0;
  gameView[5] = hasPlayer ? 1 : 0;
  entView.fill(0);
  initialEntities.forEach((en, i) => {
    const b = i * 20;
    entView[b] = en.id;
    entView[b + 1] = en.riding;
    entView[b + 2] = en.passenger;
    if (en.passengerList) {
      entView[b + 3] = en.passengerList.length;
      en.passengerList.forEach((p, j) => { entView[b + 4 + j] = p; });
    } else {
      entView[b + 3] = -1;
    }
  });
  const rr = ex.physics_detach_removed(remBufPtr, nrem, gameBufPtr, entBufPtr, nEnt);
  stepsCompared++;
  if (rr !== 0) { recordBad('detach', id, 'rust rc=' + rr); return false; }
  const jsGame = [
    game.ridingEntityId,
    game.player && game.player.ridingEntity ? game.player.ridingEntity.id : -1,
    game.player && game.player.ridingBoat ? 1 : 0,
    self.riding,
    dropped ? 1 : 0,
    hasPlayer ? 1 : 0,
  ];
  for (let i = 0; i < 6; i++) {
    if (jsGame[i] !== gameView[i]) {
      recordBad('detach', id, 'game[' + i + '] js=' + jsGame[i] + ' rust=' + gameView[i]);
      return false;
    }
  }
  for (let i = 0; i < nEnt; i++) {
    const en = entities[i];
    const b = i * 20;
    if (en.riding !== entView[b + 1]) { recordBad('detach', id, 'ent ' + i + ' riding js=' + en.riding + ' rust=' + entView[b + 1]); return false; }
    if (en.passenger !== entView[b + 2]) { recordBad('detach', id, 'ent ' + i + ' passenger js=' + en.passenger + ' rust=' + entView[b + 2]); return false; }
    const jsList = en.passengerList || null;
    const rustLen = entView[b + 3];
    if (jsList === null) {
      if (rustLen !== -1) { recordBad('detach', id, 'ent ' + i + ' listLen js=-1 rust=' + rustLen); return false; }
    } else {
      if (jsList.length !== rustLen) { recordBad('detach', id, 'ent ' + i + ' listLen js=' + jsList.length + ' rust=' + rustLen); return false; }
      for (let j = 0; j < jsList.length; j++) {
        if (jsList[j] !== entView[b + 4 + j]) { recordBad('detach', id, 'ent ' + i + ' passengerList[' + j + ']'); return false; }
      }
    }
  }
  return true;
}

// ---- named edge cases ----
let namedCount = 0;
function edgeCfg(x, y, z, extra = {}) {
  return { x, y, z, speedBase: 0.1, mods: [], callbacks: true, health: 20, ...extra };
}
function namedTick(name, setup, cfg, inputs) {
  setup();
  namedCount++;
  return runTickScenario(name, cfg, inputs, 'edge:' + name);
}
function st(name, meta = 0) {
  const b = blocksByName[name];
  return b ? (b.id << 4) | (meta & 15) : 0;
}
function runNamedEdges() {
  const slab = st('stone_slab', 0), slabTop = st('stone_slab', 8);
  namedTick('slab_bottom', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, slab); }, edgeCfg(16.5, 66, 16.5), Array(12).fill(0));
  namedTick('slab_top', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, slabTop); }, edgeCfg(16.5, 66, 16.5), Array(12).fill(0));
  namedTick('turtle_egg', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('turtle_egg', 0)); }, edgeCfg(16.5, 66, 16.5), Array(12).fill(0));
  namedTick('turtle_egg_many', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('turtle_egg', 2)); }, edgeCfg(16.5, 66, 16.5), Array(12).fill(0));
  namedTick('hitting_wall', () => { clearWorld(); fillLayer(62, STONE); fillBox(18, 63, 14, 18, 65, 18, STONE); }, edgeCfg(16.5, 63, 16.5, { motionX: 0.5 }), Array(8).fill(0));
  namedTick('corner_clipping', () => { clearWorld(); fillLayer(62, STONE); fillBox(18, 63, 15, 18, 65, 17, STONE); fillBox(15, 63, 18, 17, 65, 18, STONE); setCell(17, 63, 17, slab); }, edgeCfg(16.5, 63, 16.5, { motionX: 0.4, motionZ: 0.4 }), Array(10).fill(0));
  namedTick('step_up_slab', () => { clearWorld(); fillLayer(62, STONE); setCell(17, 63, 16, slab); }, edgeCfg(16.5, 63, 16.5, { onGround: true, yaw: -90, stepHeight: Math.fround(0.6) }), Array(14).fill(1));
  namedTick('step_up_one_block', () => { clearWorld(); fillLayer(62, STONE); setCell(17, 63, 16, STONE); }, edgeCfg(16.5, 63, 16.5, { onGround: true, yaw: -90, stepHeight: 1.0 }), Array(14).fill(1));
  namedTick('no_step_full_block', () => { clearWorld(); fillLayer(62, STONE); setCell(17, 63, 16, STONE); }, edgeCfg(16.5, 63, 16.5, { onGround: true, yaw: -90, stepHeight: Math.fround(0.6) }), Array(14).fill(1));
  namedTick('sneak_edge', () => {
    clearWorld(); fillLayer(62, STONE);
    for (let x = 17; x < NX; x++) for (let z = 0; z < NZ; z++) setCell(x, 62, z, AIR);
  }, edgeCfg(16.5, 63, 16.5, { onGround: true, yaw: -90, sneaking: true }), Array(20).fill(33));
  namedTick('jump', () => { clearWorld(); fillLayer(62, STONE); }, edgeCfg(16.5, 63, 16.5, { onGround: true }), Array(10).fill(17));
  namedTick('sprint_jump', () => { clearWorld(); fillLayer(62, STONE); }, edgeCfg(16.5, 63, 16.5, { onGround: true, yaw: 35, sprinting: true }), [65, 65, 65, 65, 65, 65, 65, 65]);
  namedTick('fall_damage', () => { clearWorld(); fillLayer(62, STONE); }, edgeCfg(16.5, 82, 16.5), Array(30).fill(0));
  namedTick('fall_hay', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('hay_block')); }, edgeCfg(16.5, 82, 16.5), Array(30).fill(0));
  namedTick('fall_slime', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('slime')); }, edgeCfg(16.5, 82, 16.5), Array(30).fill(0));
  namedTick('fall_slime_sneak', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('slime')); }, edgeCfg(16.5, 82, 16.5), Array(30).fill(32));
  namedTick('knockback', () => { clearWorld(); fillLayer(62, STONE); }, edgeCfg(16.5, 63, 16.5, { motionX: 1.7, motionZ: -1.3, yaw: 80 }), Array(12).fill(0));
  namedTick('water_swim', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE);
    fillBox(0, 60, 0, NX - 1, 70, NZ - 1, st('water'));
  }, edgeCfg(16.5, 64, 16.5, { yaw: 20 }), [1, 1, 17, 1, 17, 1, 1, 1, 1, 1, 1, 1]);
  namedTick('water_depth_strider', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE);
    fillBox(0, 60, 0, NX - 1, 70, NZ - 1, st('water'));
  }, edgeCfg(16.5, 64, 16.5, { yaw: 20, onGround: true, depthStrider: 3, motionX: 1 }), [1, 1, 1, 1]);
  namedTick('lava_swim', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE);
    fillBox(0, 60, 0, NX - 1, 68, NZ - 1, st('lava'));
  }, edgeCfg(16.5, 64, 16.5, { yaw: 20 }), [1, 17, 1, 1, 17, 1]);
  namedTick('ladder_climb', () => {
    clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('ladder', 3)); setCell(16, 64, 16, st('ladder', 3)); setCell(16, 65, 16, st('ladder', 3));
  }, edgeCfg(16.5, 63, 16.5, { yaw: -90 }), Array(12).fill(17));
  namedTick('vine_crouch', () => {
    clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('vine', 0)); setCell(16, 64, 16, st('vine', 0));
  }, edgeCfg(16.5, 63, 16.5, { yaw: -90 }), Array(12).fill(32));
  namedTick('web_slow', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('web')); }, edgeCfg(16.5, 65, 16.5, { motionX: 0.5, yaw: -90 }), Array(12).fill(1));
  namedTick('soul_sand', () => { clearWorld(); fillLayer(62, STONE); setCell(16, 63, 16, st('soul_sand')); }, edgeCfg(16.5, 63, 16.5, { yaw: -90 }), Array(10).fill(1));
  namedTick('bubble_up', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE);
    fillBox(0, 60, 0, NX - 1, 70, NZ - 1, st('water')); setCell(16, 63, 16, st('bubble_column', 0)); setCell(16, 64, 16, st('bubble_column', 0));
  }, edgeCfg(16.5, 63, 16.5), Array(10).fill(0));
  namedTick('bubble_down', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE);
    fillBox(0, 60, 0, NX - 1, 70, NZ - 1, st('water')); setCell(16, 63, 16, st('bubble_column', 1)); setCell(16, 64, 16, st('bubble_column', 1)); setCell(16, 65, 16, STONE);
  }, edgeCfg(16.5, 63, 16.5), Array(10).fill(0));
  namedTick('swim_pose_surface', () => {
    clearWorld(); fillBox(0, OY, 0, NX - 1, 59, NZ - 1, STONE); setCell(16, 62, 16, st('water')); setCell(16, 63, 16, st('water'));
  }, edgeCfg(16.5, 62.5, 16.5), Array(6).fill(0));
  namedTick('door_fence_house', () => {
    clearWorld(); fillLayer(62, STONE);
    setCell(18, 63, 16, st('wooden_door', 0)); setCell(18, 64, 16, st('wooden_door', 8));
    setCell(16, 63, 18, st('fence')); setCell(17, 63, 18, st('fence'));
    setCell(18, 63, 18, st('cobblestone_wall')); setCell(18, 63, 17, st('glass_pane'));
    setCell(17, 63, 17, st('oak_stairs', 0)); setCell(17, 64, 17, st('fence_gate', 0));
  }, edgeCfg(16.5, 63, 16.5, { yaw: -90 }), Array(14).fill(1));
  namedTick('unloaded_boundary', () => {
    clearWorld(); fillLayer(62, STONE);
    for (let z = 0; z < NZ; z++) for (let x = 19; x < NX; x++) loadedView[z * NX + x] = 0;
  }, edgeCfg(16.5, 63, 16.5, { yaw: -90 }), Array(14).fill(1));
  clearWorld(); fillBox(0, OY, 0, NX - 1, 60, NZ - 1, STONE); fillBox(0, 61, 0, NX - 1, 64, NZ - 1, st('water'));
  namedCount++;
  runBoatScenario('boat_water', { x: 16.5, y: 63.5, z: 16.5, mx: 0, my: 0, mz: 0, yaw: 10 },
    Array.from({ length: 14 }, (_, i) => ({ strafe: Math.sin(i) * 0.5, forward: 1, riderYaw: i * 5 })));
  clearWorld(); fillLayer(62, STONE);
  namedCount++;
  runBoatScenario('boat_land', { x: 16.5, y: 63.2, z: 16.5, mx: 0, my: 0, mz: 0, yaw: 0 },
    Array.from({ length: 10 }, (_, i) => ({ strafe: 0, forward: 1, riderYaw: i * 3 })));
  namedCount++;
  runBoatScenario('boat_teleport', { x: 16.5, y: 63.5, z: 16.5, mx: 0.1, my: 0, mz: 0.1, yaw: 0 }, [
    { strafe: 0, forward: 1, riderYaw: 0 }, { server: true, x: 20.5, y: 63.5, z: 20.5, yaw: 90 }, { strafe: 0.3, forward: 1, riderYaw: 45 },
  ]);
}

// ---- randomised scenarios ----
function randomDirectAction(rng) {
  const actions = ['move', 'moveFlying', 'moveHeading', 'moveWithHeading', 'jump', 'handleWater', 'isInLava', 'isOnLadder', 'offsetLiquid', 'updateSwimming', 'bubble', 'pushOut'];
  const action = rng.pick(actions);
  let args = [];
  if (action === 'move') args = [rng.range(-1.5, 1.5), rng.range(-2.0, 0.5), rng.range(-1.5, 1.5)];
  else if (action === 'moveFlying') args = [rng.range(-1, 1), rng.range(-1, 1), rng.range(0.005, 0.2)];
  else if (action === 'moveHeading' || action === 'moveWithHeading') args = [rng.range(-1, 1), rng.range(-1, 1), rng.range(0.005, 0.2)];
  else if (action === 'offsetLiquid') args = [rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)];
  else if (action === 'pushOut') args = [rng.range(0.5, NX - 0.5), rng.range(OY + 1, OY + NY - 2), rng.range(0.5, NZ - 0.5)];
  return { action, args };
}

function runRandomised() {
  const rng = new Rng(BASE_SEED);
  const N = 4000;
  for (let i = 0; i < N; i++) {
    const cat = i % 10;
    if (cat <= 4) {
      const sp = prepareMovementWorld(rng);
      const cfg = randomPlayerCfg(rng, sp);
      const nTicks = rng.int(1, 28);
      let mask = randomInput(rng);
      const inputs = [];
      for (let t = 0; t < nTicks; t++) {
        if (rng.chance(0.25)) mask = randomInput(rng);
        inputs.push(mask);
      }
      runTickScenario(i, cfg, inputs, 'tick');
    } else if (cat <= 6) {
      const sp = prepareMovementWorld(rng);
      const cfg = randomPlayerCfg(rng, sp);
      const da = randomDirectAction(rng);
      runActionScenario(i, cfg, da.action, da.args, 'action');
    } else if (cat === 7) {
      prepareMovementWorld(rng);
      if (rng.chance(0.6)) overlayWorld(rng, 16, 62, 16, rng.int(6, 40));
      runCollisionScenario(i, rng);
    } else if (cat === 8) {
      if (rng.chance(0.65)) {
        clearWorld(); fillLayer(60, STONE);
        fillBox(0, 61, 0, NX - 1, 62 + rng.int(0, 2), NZ - 1, st(rng.chance(0.8) ? 'water' : 'flowing_water', rng.int(0, 15)));
      } else {
        clearWorld(); fillLayer(62, STONE);
      }
      const cfg = {
        x: 16.5 + rng.range(-3, 3), y: rng.range(63, 66), z: 16.5 + rng.range(-3, 3),
        mx: rng.range(-0.3, 0.3), my: rng.range(-0.2, 0.2), mz: rng.range(-0.3, 0.3), yaw: rng.range(-180, 180),
      };
      const ticks = [];
      const nt = rng.int(2, 16);
      for (let t = 0; t < nt; t++) {
        if (rng.chance(0.08)) ticks.push({ server: true, x: rng.range(4, NX - 4), y: rng.range(62, 68), z: rng.range(4, NZ - 4), yaw: rng.range(-180, 180) });
        else ticks.push({ strafe: rng.range(-1, 1), forward: rng.range(-1, 1), riderYaw: rng.range(-180, 180) });
      }
      runBoatScenario(i, cfg, ticks);
    } else {
      if (rng.chance(0.5)) {
        clearWorld();
        const fy = 60 + rng.int(0, 2);
        fillBox(0, OY, 0, NX - 1, fy, NZ - 1, STONE);
        const kind = rng.pick(['water', 'flowing_water', 'lava', 'flowing_lava', 'bubble_column']);
        const top = fy + 1 + rng.int(1, 5);
        fillBox(0, fy + 1, 0, NX - 1, top, NZ - 1, st('water', rng.int(0, 7)));
        if (kind === 'bubble_column') {
          for (let y = fy + 1; y <= top; y++) fillBox(14, y, 14, 18, y, 18, st('bubble_column', rng.int(0, 1)));
        } else if (kind === 'lava') {
          fillBox(0, fy + 1, 0, NX - 1, top, NZ - 1, st('lava', rng.int(0, 15)));
        } else if (kind === 'flowing_lava') {
          fillBox(0, fy + 1, 0, NX - 1, top, NZ - 1, st('flowing_lava', rng.int(0, 15)));
        } else if (kind === 'flowing_water') {
          fillBox(0, fy + 1, 0, NX - 1, top, NZ - 1, st('flowing_water', rng.int(0, 15)));
        }
        const sp = { x: 16.5 + rng.range(-1, 1), y: fy + 1.2, z: 16.5 + rng.range(-1, 1) };
        const cfg = randomPlayerCfg(rng, sp);
        const inputs = Array.from({ length: rng.int(1, 18) }, () => randomInput(rng));
        runTickScenario(i, cfg, inputs, 'fluid');
      } else {
        runDetachScenario(i, rng);
      }
    }
  }
}

// ---- benchmark: ticks only, no state extraction inside the timed loop ----
function benchmark() {
  const rng = new Rng(BASE_SEED ^ 0x9e3779b9);
  const nScen = 600;
  const nTicks = 20;
  let rustMs = 0, jsMs = 0, steps = 0;
  for (let s = 0; s < nScen; s++) {
    const sp = prepareMovementWorld(rng);
    const cfg = randomPlayerCfg(rng, sp);
    const masks = [];
    let mask = randomInput(rng);
    for (let t = 0; t < nTicks; t++) {
      if (rng.chance(0.25)) mask = randomInput(rng);
      masks.push(mask);
    }
    const inObjs = masks.map(inputObj);
    const p = makePlayer(cfg);
    const ev = newEvents();
    attachCallbacks(p, ev);
    writePlayerToRust(0, p, ev, 0);
    const t0 = performance.now();
    for (let t = 0; t < nTicks; t++) ex.physics_player_tick(0, masks[t]);
    const t1 = performance.now();
    rustMs += t1 - t0;
    const t2 = performance.now();
    for (let t = 0; t < nTicks; t++) p.tick(world, inObjs[t]);
    const t3 = performance.now();
    jsMs += t3 - t2;
    steps += nTicks;
  }
  return { steps, rustMs, jsMs, rustMsPerStep: rustMs / steps, jsMsPerStep: jsMs / steps };
}

// ---- run ----
const tStart = performance.now();
runNamedEdges();
runRandomised();
const bench = benchmark();
const elapsedMs = performance.now() - tStart;

const wasmInfo = {
  bytes: wasmBytes.length,
  exports: Object.keys(ex).length,
  tableBytes: table.len,
  tableBoxes: table.nBoxes,
};
const ok = mismatches === 0;
const out = {
  scenariosCompared,
  stepsCompared,
  directChecks,
  mismatches,
  namedCases: namedCount,
  fixtureLayouts: fixtureLayouts.length,
  fixtureChunks: fixtureLayouts.map((f) => f.center.x + ',' + f.center.z),
  wasm: wasmInfo,
  benchSteps: bench.steps,
  rustMsPerStep: +bench.rustMsPerStep.toFixed(6),
  jsMsPerStep: +bench.jsMsPerStep.toFixed(6),
  speedup: +(bench.jsMsPerStep / (bench.rustMsPerStep || 1e-9)).toFixed(3),
  elapsedMs: +elapsedMs.toFixed(1),
  ok,
  failures: firstBad,
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`physics-diff: ${scenariosCompared} scenarios compared (${namedCount} named edge cases, ${fixtureLayouts.length} real-chunk fixture layouts), ${stepsCompared} steps, ${mismatches} mismatches`);
  console.log(`physics-diff: benchmark ${bench.steps} steps: Rust ${out.rustMsPerStep} ms/step vs JS ${out.jsMsPerStep} ms/step (${out.speedup}x)`);
  console.log(`physics-diff: wasm ${wasmInfo.bytes} bytes, ${wasmInfo.exports} exports; table ${wasmInfo.tableBytes} bytes / ${wasmInfo.tableBoxes} shape boxes; ${elapsedMs.toFixed(1)} ms wall`);
  if (firstBad.length) console.log(firstBad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
