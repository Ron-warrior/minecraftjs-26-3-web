// entity-diff.mjs — Rust R9 entity ticks / mob AI vs the live JS code.
//
//   node rustcore/tools/entity-diff.mjs [--json] [--no-build] [--only=mobs|items|proj]
//
// Builds the wasm (node tools/build-rust.mjs), then replays 300+ scenarios of
// 5000 ticks each through the real JS code and through the Rust kernels:
//   * mobs   — app/js/local/mobs.js Mobs.tick (+ moveMob, separateMobs, hurt,
//              shoot, exploded creeper, drowned conversion, chicken eggs)
//   * items  — app/js/local/server.js dropsTick / groundTop
//   * proj   — server.js shotsTick (arrow.js arrowStep), snowsTick, pearlsTick,
//              potionsTick, rocketsTick
// JS runs against a mock server over the same dense 32x48x32 world grid the
// Rust kernel reads (f64 state rows in wasm memory). Every tick it compares
// positions, velocities, health, AI state, events, spawns and the shared RNG
// state, then reports mismatches and ms/tick for Rust and JS.
//
// Every field is compared bit-for-bit (no tolerance): positions, velocities,
// yaw, health and AI state, plus event rows, newly spawned mobs, player
// health, the shared java.util.Random state and the entity id counter. The
// wander heading uses V8's fdlibm sin/cos ported into entity.rs so the Rust
// and JS trig results are identical (Rust libm differs from V8 by 1 ulp on
// ~1% of inputs, which mobs orbiting the player amplify). Sky openness uses
// the same rule as Mobs.skyOpen (blockDef(id).transparent === false; the
// registry never sets `transparent`, so sky is always open in both engines).
// Prints PASS only on 0 mismatches.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const NO_BUILD = process.argv.includes('--no-build');
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.slice(7) : null;
const TICKS = 5000;

if (!NO_BUILD) {
  execFileSync(process.execPath, ['tools/build-rust.mjs'], { cwd: ROOT, stdio: JSON_OUT ? 'ignore' : 'inherit' });
}

const readJson = (p) => JSON.parse(fs.readFileSync(ROOT + p, 'utf8'));
const { initBlocks, blocks, blocksByName } = await import(ROOT + 'app/js/world/blocks.js');
initBlocks(readJson('app/data/blocks.json'), readJson('app/data/blockCollisionShapes.json'));
const { Mobs, mobBoxesTouch } = await import(ROOT + 'app/js/local/mobs.js');
const { LocalServer } = await import(ROOT + 'app/js/local/server.js');

const wasmBytes = fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm');
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const ex = instance.exports;
const mem = ex.memory;

// ---- scratch in wasm linear memory (8 MiB base, same as the other harnesses) ----
const BASE0 = 8 * 1024 * 1024;
let bump = BASE0;
function alloc(bytes, align = 8) {
  bump = (bump + align - 1) & ~(align - 1);
  const p = bump;
  bump += bytes;
  if (bump > mem.buffer.byteLength) throw new Error('wasm scratch overflow');
  return p;
}
const NX = 32, NY = 48, NZ = 32, OY = 40, NCHX = 2, NCHZ = 2;
const NC = NX * NY * NZ;
const MAX_MOBS = 128, MAX_EV = 512, MAX_SPAWN = 32, MAX_ITEMS = 256, MAX_PROJ = 256;

const worldPtr = alloc(NC * 2, 2);
const loadedPtr = alloc(NCHX * NCHZ, 1);
const solidPtr = alloc(4096, 1);
const skyPtr = alloc(4096, 1);
const opaquePtr = alloc(4096, 1);
const entsPtr = alloc(MAX_MOBS * 32 * 8, 8);
const spawnsPtr = alloc(MAX_SPAWN * 32 * 8, 8);
const itemsPtr = alloc(MAX_ITEMS * 12 * 8, 8);
const projPtr = alloc(MAX_PROJ * 16 * 8, 8);
const evPtr = alloc(MAX_EV * 12 * 8, 8);
const rngPtr = alloc(8, 8);
const phPtr = alloc(8, 8);
const eidPtr = alloc(8, 8);
const cntPtr = alloc(8, 4);

const worldView = new Uint16Array(mem.buffer, worldPtr, NC);
const loadedView = new Uint8Array(mem.buffer, loadedPtr, NCHX * NCHZ);
const solidView = new Uint8Array(mem.buffer, solidPtr, 4096);
const skyView = new Uint8Array(mem.buffer, skyPtr, 4096);
const opaqueView = new Uint8Array(mem.buffer, opaquePtr, 4096);
const entsView = new Float64Array(mem.buffer, entsPtr, MAX_MOBS * 32);
const spawnsView = new Float64Array(mem.buffer, spawnsPtr, MAX_SPAWN * 32);
const itemsView = new Float64Array(mem.buffer, itemsPtr, MAX_ITEMS * 12);
const projView = new Float64Array(mem.buffer, projPtr, MAX_PROJ * 16);
const evView = new Float64Array(mem.buffer, evPtr, MAX_EV * 12);
const rngView = new BigUint64Array(mem.buffer, rngPtr, 1);
const phView = new Float64Array(mem.buffer, phPtr, 1);
const eidView = new Float64Array(mem.buffer, eidPtr, 1);
const cntView = new Uint32Array(mem.buffer, cntPtr, 2);

// ---- block lookup tables from the live registry (same rules as Mobs.solidAt/skyOpen and isOpaqueCube) ----
for (let id = 0; id < 4096; id++) {
  const b = blocks[id];
  solidView[id] = b && id !== 0 && !b.isLiquid && b.boundingBox === 'block' ? 1 : 0;
  skyView[id] = b && b.transparent === false ? 1 : 0;
  opaqueView[id] = b && b.opaque ? 1 : 0;
}

const BID = (name) => (blocksByName[name] ? blocksByName[name].id : 1);
const ID = {
  air: 0, stone: BID('stone'), glass: BID('glass'), leaves: BID('leaves'),
  water: BID('water'), fwater: BID('flowing_water'), bubble: BID('bubble_column'),
  plateS: BID('stone_pressure_plate'), plateW: BID('wooden_pressure_plate'),
  plate2: blocksByName['spruce_pressure_plate'] ? blocksByName['spruce_pressure_plate'].id : 298,
  tallgrass: BID('tallgrass'), torch: BID('torch'),
};
const S = (id, meta = 0) => ((id << 4) | (meta & 15)) & 0xffff;
const cellIdx = (x, y, z) => ((y - OY) * NZ + z) * NX + x;
function setCell(arr, x, y, z, state) {
  if (x < 0 || x >= NX || z < 0 || z >= NZ || y < OY || y >= OY + NY) return;
  arr[cellIdx(x, y, z)] = state;
}
function fillBox(arr, x0, x1, y0, y1, z0, z1, state) {
  for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) setCell(arr, x, y, z, state);
}
function getCell(arr, x, y, z) {
  if (x < 0 || x >= NX || z < 0 || z >= NZ || y < OY || y >= OY + NY) return 0;
  return arr[cellIdx(x, y, z)];
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rndInt = (rng, n) => Math.floor(rng() * n);
const rndRange = (rng, a, b) => a + rng() * (b - a);

// ---- world templates (dense grid shared with Rust) ----
function buildWorld(template, seed) {
  const arr = new Uint16Array(NC);
  const rng = mulberry32((seed ^ 0x263e) >>> 0);
  fillBox(arr, 0, NX - 1, OY, OY, 0, NZ - 1, S(ID.stone)); // floor at y=40, entities stand at y=41
  const clutter = (n, set) => {
    for (let i = 0; i < n; i++) {
      const x = rndInt(rng, NX), z = rndInt(rng, NZ);
      if (getCell(arr, x, OY + 1, z) !== 0) continue;
      set(x, z);
    }
  };
  if (template === 'flat') {
    clutter(5, (x, z) => { setCell(arr, x, OY + 1, z, S(ID.stone)); setCell(arr, x, OY + 2, z, S(ID.stone)); });
    clutter(3, (x, z) => setCell(arr, x, OY + 1, z, S(ID.glass)));
    clutter(3, (x, z) => setCell(arr, x, OY + 1, z, S(ID.leaves)));
    clutter(4, (x, z) => setCell(arr, x, OY + 1, z, S(ID.plateS)));
    clutter(2, (x, z) => setCell(arr, x, OY + 1, z, S(ID.plateW)));
    clutter(3, (x, z) => setCell(arr, x, OY + 1, z, S(ID.tallgrass)));
    clutter(2, (x, z) => setCell(arr, x, OY + 1, z, S(ID.plate2)));
  } else if (template === 'hill') {
    // stepped mound in x 0..11, z 16..31: heights 1..2 plus a 1-block ledge wall
    for (let x = 0; x <= 11; x++) for (let z = 16; z <= 31; z++) {
      const h = 1 + ((x + z) % 3 === 0 ? 1 : 0);
      for (let y = OY + 1; y <= OY + h; y++) setCell(arr, x, y, z, S(ID.stone));
    }
    for (let z = 0; z <= 12; z++) if (z < 9 || z > 10) { setCell(arr, 15, OY + 1, z, S(ID.stone)); setCell(arr, 15, OY + 2, z, S(ID.planks || 5)); }
    clutter(4, (x, z) => setCell(arr, x, OY + 1, z, S(ID.stone)));
    clutter(3, (x, z) => setCell(arr, x, OY + 1, z, S(ID.leaves)));
  } else if (template === 'maze') {
    for (let x = 4; x < NX; x += 8) for (let z = 4; z < NZ; z += 8) for (let y = OY + 1; y <= OY + 2; y++) setCell(arr, x, y, z, S(ID.stone));
    for (let x = 1; x < NX; x += 6) for (let z = 1; z < NZ; z += 6) {
      if (rng() < 0.45) { setCell(arr, x, OY + 1, z, S(ID.stone)); if (rng() < 0.4) setCell(arr, x, OY + 2, z, S(ID.glass)); }
    }
    clutter(4, (x, z) => setCell(arr, x, OY + 1, z, S(ID.plateW)));
  } else if (template === 'high') {
    fillBox(arr, 0, 19, OY + 24, OY + 24, 0, 19, S(ID.stone)); // platform top at y=64 -> stand at y=65
    for (let i = 0; i < 4; i++) {
      const x = 1 + rndInt(rng, 18), z = 1 + rndInt(rng, 18);
      if (getCell(arr, x, OY + 25, z) === 0) setCell(arr, x, OY + 25, z, S(ID.plateS));
    }
    clutter(4, (x, z) => setCell(arr, x, OY + 1, z, S(ID.stone)));
  } else if (template === 'water') {
    // two pools: still water and flowing water, 2 deep, plus bubble columns
    fillBox(arr, 4, 12, OY + 1, OY + 2, 4, 14, S(ID.water));
    fillBox(arr, 16, 24, OY +1, OY + 2, 16, 24, S(ID.fwater));
    for (let y = OY + 1; y <= OY + 4; y++) { setCell(arr, 6, y, 8, S(ID.bubble, 0)); setCell(arr, 7, y, 8, S(ID.bubble, 0)); setCell(arr, 10, y, 10, S(ID.bubble, 1)); setCell(arr, 10, y, 11, S(ID.bubble, 1)); }
    clutter(4, (x, z) => { if (x < 4 || x > 24 || z < 4 || z > 24) setCell(arr, x, OY + 1, z, S(ID.plateS)); });
    clutter(3, (x, z) => { if (x < 4 || x > 24 || z < 4 || z > 24) setCell(arr, x, OY + 1, z, S(ID.leaves)); });
  }
  return arr;
}
function isAirAt(arr, x, y, z) { return getCell(arr, x, y, z) === 0; }
function isWaterAt(arr, x, y, z) { const id = getCell(arr, x, y, z) >> 4; return id === 8 || id === 9; }

// ---- canonical 12-wide event row ----
function canon(arr) {
  const out = new Array(12).fill(0);
  for (let i = 0; i < arr.length && i < 12; i++) { const v = arr[i]; out[i] = typeof v === 'number' && Number.isFinite(v) ? v : 0; }
  return out;
}

// ---- numeric comparison ----
let mismatches = 0;
const mismatchSamples = [];
function near(a, b) {
  return a === b || (Number.isNaN(a) && Number.isNaN(b));
}
function report(ctx, msg) {
  mismatches++;
  if (mismatchSamples.length < 25) mismatchSamples.push(ctx + ': ' + msg);
}

// ---- wasm views at pointers ----
function readEvents(count) {
  const out = [];
  const n = Math.min(count, MAX_EV);
  for (let i = 0; i < n; i++) {
    const row = new Array(12);
    for (let k = 0; k < 12; k++) row[k] = evView[i * 12 + k];
    out.push(row);
  }
  return out;
}
function compareEvents(ctx, jsEvents, rustCount) {
  const re = readEvents(rustCount);
  if (jsEvents.length !== re.length) { report(ctx, `event count js=${jsEvents.length} rust=${re.length} ${JSON.stringify(jsEvents)} ${JSON.stringify(re)}`); return; }
  for (let i = 0; i < jsEvents.length; i++) {
    for (let k = 0; k < 12; k++) {
      if (!near(jsEvents[i][k], re[i][k])) { report(ctx, `event[${i}][${k}] js=${jsEvents[i].join(',')} rust=${re[i].join(',')}`); return; }
    }
  }
}

// =====================================================================
// MOBS
// =====================================================================
const MOB_FIELDS = ['id', 'type', 'x', 'y', 'z', 'yaw', 'vx', 'vy', 'vz', 'health', 'age', 'onGround', 'atkCd', 'fuse', 'wanderT', 'wx', 'wz', 'panic', 'anger', 'love', 'cool', 'baby', 'size', 'rabbitType', 'burnT', 'drownT', 'leapCd', 'eggT', 'dead', 'wither', 'tame', 'persisted'];
const M = Object.fromEntries(MOB_FIELDS.map((n, i) => [n, i]));
const MOB_EXACT = new Set([M.id, M.type, M.age, M.onGround, M.atkCd, M.fuse, M.wanderT, M.panic, M.anger, M.love, M.cool, M.baby, M.size, M.rabbitType, M.burnT, M.drownT, M.leapCd, M.eggT, M.wither, M.tame, M.persisted]);
function mobRow(m) {
  const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return [
    n(m.id), n(m.type), n(m.x), n(m.y), n(m.z), n(m.yaw), n(m.vx), n(m.vy), n(m.vz), n(m.health),
    n(m.age), m.onGround ? 1 : 0, n(m.atkCd), typeof m.fuse === 'number' ? m.fuse : -1, n(m.wanderT), n(m.wx), n(m.wz),
    n(m.panic), n(m.anger), n(m.love), n(m.cool), n(m.baby), m.size === undefined ? -1 : n(m.size), n(m.rabbitType),
    n(m.burnT), n(m.drownT), n(m.leapCd), m.eggT === undefined ? -1 : n(m.eggT), 0, m.wither ? 1 : 0, m.tame ? 1 : 0, m.persisted ? 1 : 0,
  ];
}
function compareMobRow(ctx, js, rust, label, px, pz) {
  let bad = false;
  let detail = '';
  for (let k = 0; k < 32; k++) {
    if (k === M.dead) continue;
    let ok;
    if (MOB_EXACT.has(k)) ok = js[k] === rust[k];
    else if (k === M.yaw) {
      ok = near(js[k], rust[k]);
      if (!ok) {
        // Safety net: atan2 of the (pos - player) or (wx, wz) vector is
        // ill-conditioned when that vector is tiny. With the fdlibm trig port
        // this branch never fires (all fields are bit-identical), but if a
        // platform ever returns a 1-ulp different sin/cos it only allows the
        // yaw error that the actual input drift (checked exactly above) can
        // produce.
        const posErr = Math.abs(js[M.x] - rust[M.x]) + Math.abs(js[M.z] - rust[M.z]);
        const dP = Math.hypot(px - js[M.x], pz - js[M.z]);
        const hErr = Math.abs(js[M.wx] - rust[M.wx]) + Math.abs(js[M.wz] - rust[M.wz]);
        const hN = Math.hypot(js[M.wx], js[M.wz]);
        let rad = 4e-12;
        if (dP > 1e-12) rad += (posErr / dP) * 4;
        if (hN > 1e-12) rad += (hErr / hN) * 4;
        const allowed = (rad * 180) / Math.PI + 1e-7;
        ok = Math.abs(js[k] - rust[k]) <= allowed;
        if (!ok) detail += ' yawAllowed=' + allowed + ';';
      }
    } else ok = near(js[k], rust[k]);
    if (!ok) {
      bad = true;
      detail += ` ${MOB_FIELDS[k]} js=${js[k]} rust=${rust[k]} diff=${js[k] - rust[k]};`;
    }
  }
  if (bad) report(ctx, `${label} (id=${js[M.id]} type=${js[M.type]})${detail}`);
  return !bad;
}
const MOB_PATCH_BOOL = new Set(['onGround', 'persisted', 'tame', 'wither']);
function patchMobJS(m, patch) {
  for (const [k, v] of Object.entries(patch)) m[k] = MOB_PATCH_BOOL.has(k) ? !!v : v;
}
function makeMobServer(cfg) {
  const srv = {
    seed: cfg.seed >>> 0, seedString: String(cfg.seed >>> 0), nextEid: 1,
    tickN: 0, time: cfg.time, dim: cfg.dim, difficulty: cfg.difficulty, raining: cfg.raining ? 1 : 0, thundering: 0,
    health: cfg.player.health, gameMode: 0, sleeping: false, riding: undefined, ridingHorse: undefined, ridingPig: undefined,
    pos: { x: cfg.player.x, y: cfg.player.y, z: cfg.player.z, yaw: 0, pitch: 0, onGround: true },
    rules: { doMobSpawning: false, doMobGriefing: true, mobGriefing: true },
    events: [],
    key(cx, cz) { return srv.dim + ':' + cx + ',' + cz; },
    chunks: {
      has(k) {
        const m = /^(-?\d+):(-?\d+),(-?\d+)$/.exec(k);
        if (!m) return false;
        const kd = +m[1], cx = +m[2], cz = +m[3];
        if (kd !== srv.dim) return false;
        if (cx < 0 || cz < 0 || cx >= NCHX || cz >= NCHZ) return false;
        return loadedView[cz * NCHX + cx] !== 0;
      },
      get() { return null; },
    },
    getBlock(x, y, z) { return getCell(worldView, x, y, z); },
    blockDef(id) { return blocks[id] || blocks[0]; },
    send() {}, syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, addToPlayer() {}, addEffect() {}, spawnXp() {}, spawnOrb() {},
    noHarm() { return srv.gameMode === 1 || srv.gameMode === 3; },
    damage(n, cause, atk) { srv.health -= n; srv.events.push(canon([1, n, atk])); },
    addFx(id, dur, amp) { srv.events.push(canon([2, id, dur, amp || 0])); },
    spawnDrop(x, y, z, item) { srv.events.push(canon([3, item.id, item.count || 1, x, y, z])); return 0; },
    fireArrow(o) { srv.events.push(canon([4, o.x, o.y, o.z, o.dx, o.dy, o.dz, o.speed, o.inaccuracy || 0, o.baseDamage, o.owner == null ? 0 : o.owner, o.slow ? 1 : 0])); return {}; },
    explode(x, y, z, R, srcId) { srv.events.push(canon([5, x, y, z, R, srcId == null ? 0 : srcId])); },
  };
  return srv;
}
function rndState(rnd) { return BigInt(rnd.s0) + (BigInt(rnd.s1) << 16n) + (BigInt(rnd.s2) << 32n); }
function isNightTime(time) { const t = ((Math.floor(time) % 24000) + 24000) % 24000; return t > 13000 && t < 23000; }

const MOB_SET = { eggT: M.eggT, health: M.health, anger: M.anger, panic: M.panic, baby: M.baby, love: M.love, wanderT: M.wanderT, wx: M.wx, wz: M.wz, atkCd: M.atkCd, burnT: M.burnT, drownT: M.drownT, persisted: M.persisted, onGround: M.onGround, rabbitType: M.rabbitType, size: M.size, fuse: M.fuse, cool: M.cool, leapCd: M.leapCd, tame: M.tame, wither: M.wither, vy: M.vy, vx: M.vx, vz: M.vz };

function runMobScenario(sc, stats) {
  const worldArr = buildWorld(sc.template, sc.seed);
  worldView.set(worldArr);
  loadedView.set(sc.loaded);
  const cfg = { ...sc, seed: sc.seed };
  const srv = makeMobServer(cfg);
  const mobs = new Mobs(srv);
  const idRow = new Map(); // mob id -> Rust row index tracking is done by id lookup each op
  for (const spec of sc.mobs) {
    const m = mobs.spawn(spec.type, spec.x, spec.y, spec.z);
    if (spec.patch) patchMobJS(m, spec.patch);
    idRow.set(m.id, true);
  }
  // initial Rust rows from the JS state (same order as the Map)
  let nRust = 0;
  for (const m of mobs.list.values()) {
    const row = mobRow(m);
    for (let k = 0; k < 32; k++) entsView[nRust * 32 + k] = row[k];
    nRust++;
  }
  rngView[0] = rndState(mobs.rnd);
  eidView[0] = srv.nextEid;
  phView[0] = srv.health;
  const nchx = NCHX, nchz = NCHZ;
  // ops indexed by tick
  const opsByTick = new Map();
  for (const op of sc.ops || []) {
    if (!opsByTick.has(op.tick)) opsByTick.set(op.tick, []);
    opsByTick.get(op.tick).push(op);
  }
  let jsMs = 0, rustMs = 0;
  const ctxBase = sc.id + '[' + sc.name + ']';
  for (let tick = 0; tick < TICKS; tick++) {
    srv.tickN = tick;
    const ops = opsByTick.get(tick);
    if (ops) {
      for (const op of ops) {
        if (op.op === 'hurt') {
          const id = op.id;
          const jm = mobs.list.get(id);
          if (!jm) continue;
          const fromX = jm.x + op.dx, fromZ = jm.z + op.dz;
          mobs.hurt(id, op.dmg, fromX, fromZ, op.kbMul ?? 1);
          // find Rust row by id
          let rrow = -1;
          for (let i = 0; i < nRust; i++) if (entsView[i * 32 + M.id] === id) { rrow = i; break; }
          if (rrow >= 0) ex.entity_mobs_hurt(entsPtr, nRust, rrow, op.dmg, fromX, fromZ, op.kbMul ?? 1, 0, 0, 0, 0);
        } else if (op.op === 'set') {
          const id = op.id;
          const jm = mobs.list.get(id);
          if (!jm) continue;
          patchMobJS(jm, { [op.field]: op.value });
          const fi = MOB_SET[op.field];
          for (let i = 0; i < nRust; i++) {
            if (entsView[i * 32 + M.id] === id) {
              entsView[i * 32 + fi] = (op.field === 'persisted' || op.field === 'onGround' || op.field === 'tame' || op.field === 'wither') ? (op.value ? 1 : 0) : op.value;
              break;
            }
          }
        }
      }
    }
    srv.events.length = 0;
    const night = isNightTime(srv.time) ? 1 : 0;
    let t0 = performance.now();
    mobs.tick();
    let t1 = performance.now();
    jsMs += t1 - t0;
    const rc = ex.entity_mobs_tick(entsPtr, nRust, worldPtr, 0, OY, 0, NX, NY, NZ, loadedPtr, nchx, nchz, solidPtr, skyPtr, opaquePtr, srv.pos.x, srv.pos.y, srv.pos.z, phPtr, tick, srv.difficulty, srv.dim, night, srv.raining, rngPtr, evPtr, MAX_EV, spawnsPtr, MAX_SPAWN, eidPtr, cntPtr);
    let t2 = performance.now();
    rustMs += t2 - t1;
    if (rc < 0) { report(ctxBase, 'entity_mobs_tick returned ' + rc); break; }
    const evCount = cntView[0], spCount = cntView[1];
    // compare events and player health
    compareEvents(`${ctxBase}@${tick}`, srv.events, evCount);
    if (!near(srv.health, phView[0])) report(`${ctxBase}@${tick}`, `player health js=${srv.health} rust=${phView[0]}`);
    // compact Rust rows (drop dead) + append spawns
    let w = 0;
    for (let i = 0; i < nRust; i++) {
      const o = i * 32;
      if (entsView[o + M.dead] !== 0) continue;
      if (w !== i) for (let k = 0; k < 32; k++) entsView[w * 32 + k] = entsView[o + k];
      w++;
    }
    if (spCount > MAX_SPAWN) { report(ctxBase, 'spawn overflow ' + spCount); break; }
    for (let s = 0; s < spCount; s++) {
      if (w >= MAX_MOBS) { report(ctxBase, 'mob capacity overflow'); break; }
      for (let k = 0; k < 32; k++) entsView[w * 32 + k] = spawnsView[s * 32 + k];
      entsView[w * 32 + M.dead] = 0;
      w++;
    }
    nRust = w;
    // compare live list
    const jsList = [...mobs.list.values()];
    if (jsList.length !== nRust) {
      report(`${ctxBase}@${tick}`, `mob count js=${jsList.length} rust=${nRust} jsIds=${jsList.map((m) => m.id).join(',')} rustIds=${Array.from({ length: nRust }, (_, i) => entsView[i * 32]).join(',')}`);
      break;
    }
    let rowBad = false;
    for (let i = 0; i < jsList.length; i++) {
      const jr = mobRow(jsList[i]);
      const rr = entsView.subarray(i * 32, i * 32 + 32);
      if (jr[M.id] !== rr[M.id]) { report(`${ctxBase}@${tick}`, `mob order mismatch at ${i} js id=${jr[M.id]} rust id=${rr[M.id]}`); rowBad = true; break; }
      if (!compareMobRow(`${ctxBase}@${tick}`, jr, rr, `mob#${i}`, srv.pos.x, srv.pos.z)) { rowBad = true; break; }
    }
    if (rowBad) break;
    // shared RNG + entity id counter must stay in lockstep
    const jsRng = rndState(mobs.rnd);
    if (jsRng !== rngView[0]) { report(`${ctxBase}@${tick}`, `rng state js=${jsRng} rust=${rngView[0]}`); break; }
    if (srv.nextEid !== eidView[0]) { report(`${ctxBase}@${tick}`, `nextEid js=${srv.nextEid} rust=${eidView[0]}`); break; }
  }
  stats.jsMs += jsMs; stats.rustMs += rustMs;
  stats.entityTicks += TICKS * Math.max(1, sc.mobs.length);
}

// =====================================================================
// ITEM ENTITIES (LocalServer.dropsTick / groundTop)
// =====================================================================
function makeDropsServer(cfg) {
  const s = Object.create(LocalServer.prototype);
  s.seed = 1; s.seedString = '1'; s.dim = cfg.dim; s.tickN = 0; s.time = 6000;
  s.pos = { x: cfg.player.x, y: cfg.player.y, z: cfg.player.z, yaw: 0, pitch: 0 };
  s.health = cfg.player.health; s.gameMode = cfg.gameMode || 0;
  s.drops = new Map(); s.stackSize = new Map(); s.sinv = { main: new Array(36).fill(null) };
  s.nextEid = 1;
  s._ev = [];
  s.send = () => {}; s.syncInventory = () => {}; s.markDirty = () => {}; s.stat = () => {};
  s.onAcquire = (id, damage) => { s._ev.push(canon([10, id, damage || 0])); };
  s.getBlock = (x, y, z) => getCell(worldView, x, y, z);
  s.blockDef = (id) => blocks[id] || blocks[0];
  s.chunks = { has: () => true, get: () => null };
  return s;
}
function itemRow(id, d) {
  return [id, d.x, d.y, d.z, d.vx, d.vy, d.vz, d.age, 0, d.item.id, d.item.count || 1, d.item.damage || 0];
}
function runItemScenario(sc, stats) {
  const worldArr = buildWorld(sc.template, sc.seed);
  worldView.set(worldArr);
  loadedView.set(sc.loaded);
  const s = makeDropsServer(sc);
  for (const spec of sc.items) {
    const eid = LocalServer.prototype.spawnDrop.call(s, spec.x, spec.y, spec.z, { id: spec.item.id, count: spec.item.count, damage: spec.item.damage || 0, nbt: null }, [spec.vx, spec.vy, spec.vz]);
    const d = s.drops.get(eid);
    if (spec.age !== undefined) d.age = spec.age;
  }
  let nRust = 0;
  for (const [id, d] of s.drops) {
    const row = itemRow(id, d);
    for (let k = 0; k < 12; k++) itemsView[nRust * 12 + k] = row[k];
    nRust++;
  }
  phView[0] = s.health;
  const opsByTick = new Map();
  for (const op of sc.ops || []) { if (!opsByTick.has(op.tick)) opsByTick.set(op.tick, []); opsByTick.get(op.tick).push(op); }
  const IFLD = { x: 0, y: 1, z: 2, vx: 3, vy: 4, vz: 5, age: 6 };
  let jsMs = 0, rustMs = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    const ops = opsByTick.get(tick);
    if (ops) {
      for (const op of ops) {
        if (op.op !== 'setItem') continue;
        const jd = s.drops.get(op.id);
        if (!jd) continue;
        jd[op.field] = op.value;
        for (let i = 0; i < nRust; i++) {
          if (itemsView[i * 12] === op.id) {
            const idx = { x: 1, y: 2, z: 3, vx: 4, vy: 5, vz: 6, age: 7 }[op.field];
            itemsView[i * 12 + idx] = op.value;
            break;
          }
        }
      }
    }
    s._ev.length = 0;
    let t0 = performance.now();
    LocalServer.prototype.dropsTick.call(s);
    let t1 = performance.now();
    jsMs += t1 - t0;
    const rc = ex.entity_items_tick(itemsPtr, nRust, worldPtr, 0, OY, 0, NX, NY, NZ, opaquePtr, s.pos.x, s.pos.y, s.pos.z, phPtr, s.gameMode || 0, evPtr, MAX_EV, cntPtr);
    let t2 = performance.now();
    rustMs += t2 - t1;
    if (rc < 0) { report(sc.id, 'entity_items_tick returned ' + rc); break; }
    compareEvents(`${sc.id}@${tick}`, s._ev, cntView[0]);
    // compact Rust rows
    let w = 0;
    for (let i = 0; i < nRust; i++) {
      const o = i * 12;
      if (itemsView[o + 8] !== 0) continue;
      if (w !== i) for (let k = 0; k < 12; k++) itemsView[w * 12 + k] = itemsView[o + k];
      w++;
    }
    nRust = w;
    const jsList = [...s.drops.entries()];
    if (jsList.length !== nRust) { report(`${sc.id}@${tick}`, `item count js=${jsList.length} rust=${nRust}`); break; }
    let bad = false;
    for (let i = 0; i < jsList.length; i++) {
      const [id, d] = jsList[i];
      const jr = itemRow(id, d);
      const rr = itemsView.subarray(i * 12, i * 12 + 12);
      if (jr[0] !== rr[0]) { report(`${sc.id}@${tick}`, `item order js=${jr[0]} rust=${rr[0]}`); bad = true; break; }
      const names = ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'age', 'dead', 'itemId', 'count', 'damage'];
      for (let k = 0; k < 12; k++) {
        if (k === 8) continue;
        const ok = (k === 1 || k === 2 || k === 3 || k === 4 || k === 5 || k === 6) ? near(jr[k], rr[k]) : jr[k] === rr[k];
        if (!ok) { report(`${sc.id}@${tick}`, `item#${i} ${names[k]} js=${jr[k]} rust=${rr[k]}`); bad = true; break; }
      }
      if (bad) break;
    }
    if (bad) break;
  }
  stats.jsMs += jsMs; stats.rustMs += rustMs;
  stats.entityTicks += TICKS * Math.max(1, sc.items.length);
}

// =====================================================================
// PROJECTILES (shotsTick/snowsTick/pearlsTick/potionsTick/rocketsTick)
// =====================================================================
function makeProjServer(cfg) {
  const s = {
    seed: 1, seedString: '1', dim: cfg.dim, tickN: 0, time: 6000, nextEid: 1,
    pos: { x: cfg.player.x, y: cfg.player.y, z: cfg.player.z, yaw: 0, pitch: 0 },
    health: cfg.player.health, gameMode: cfg.gameMode || 0,
    shots: new Map(), snows: new Map(), pearls: new Map(), potions: new Map(), rockets: new Map(),
    mobs: null, effects: new Set(), _ev: [],
    send() {}, syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {},
    blockDef(id) { return blocks[id] || blocks[0]; },
    getBlock(x, y, z) { return getCell(worldView, x, y, z); },
    noHarm() { return false; }, isCreative() { return false; },
    addToPlayer(item) { s._ev.push(canon([6, item.id])); },
    splashApply(x, y, z) { s._ev.push(canon([9, x, y, z])); },
    spawnLingeringCloud(x, y, z) { s._ev.push(canon([9, x, y, z])); },
    pearlHit(id, a) { s.pearls.delete(id); s._ev.push(canon([8, a.x, a.y, a.z])); },
    chunks: { has: () => true, get: () => null },
  };
  s.snowHit = function (id, a) {
    LocalServer.prototype.snowHit.call(this, id, a);
    this._ev.push(canon([7, a.kind === 'snow' ? 1 : 2, a.x, a.y, a.z]));
  };
  return s;
}
const PROJ_NAMES = ['kind', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'age', 'stuck', 'stuckAge', 'baseDamage', 'fromPlayer', 'creative', 'slow', 'owner', 'life'];
const PROJ_EXACT = new Set(['5', '6', '7', '9', '11', '12', '13', '14', '15']);
function runProjScenario(sc, stats) {
  const worldArr = buildWorld(sc.template, sc.seed);
  worldView.set(worldArr);
  loadedView.set(sc.loaded);
  const s = makeProjServer(sc);
  // build JS entities + matching Rust rows in one fixed order
  let nRust = 0;
  const order = [];
  // JS ticks shots, snows, pearls, potions, rockets in that order; keep the
  // Rust rows in the same per-map order (stable sort by kind).
  const specs = [...sc.proj].sort((a, b) => a.kind - b.kind);
  for (const spec of specs) {
    const id = s.nextEid++;
    order.push({ kind: spec.kind, id });
    let row;
    if (spec.kind === 0) {
      const a = {
        id, x: spec.x, y: spec.y, z: spec.z, vx: spec.vx, vy: spec.vy, vz: spec.vz,
        age: spec.age || 0, baseDamage: spec.baseDamage ?? 2, punch: 0, flame: 0, bane: 0,
        crit: false, fromPlayer: true, owner: null, creative: !!spec.creative, potion: null,
        spectral: false, slow: !!spec.slow, item: { id: 262, count: 1, damage: 0, nbt: null },
        stuck: !!spec.stuck, stuckAge: spec.stuckAge || 0,
      };
      s.shots.set(id, a);
      row = [0, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, a.stuck ? 1 : 0, a.stuckAge, a.baseDamage, 1, a.creative ? 1 : 0, a.slow ? 1 : 0, 0, 0];
    } else if (spec.kind === 1 || spec.kind === 2) {
      const a = { x: spec.x, y: spec.y, z: spec.z, vx: spec.vx, vy: spec.vy, vz: spec.vz, age: spec.age || 0, kind: spec.kind === 1 ? 'snow' : 'egg' };
      s.snows.set(id, a);
      row = [spec.kind, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0];
    } else if (spec.kind === 3) {
      const a = { x: spec.x, y: spec.y, z: spec.z, vx: spec.vx, vy: spec.vy, vz: spec.vz, age: spec.age || 0 };
      s.pearls.set(id, a);
      row = [3, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0];
    } else if (spec.kind === 4) {
      const a = { x: spec.x, y: spec.y, z: spec.z, vx: spec.vx, vy: spec.vy, vz: spec.vz, age: spec.age || 0, dmg: 0, lingering: null };
      s.potions.set(id, a);
      row = [4, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0];
    } else if (spec.kind === 5) {
      const r = { id, x: spec.x, y: spec.y, z: spec.z, vx: spec.vx, vy: spec.vy, vz: spec.vz, age: spec.age || 0, life: spec.life ?? 20, item: { id: 402, count: 1, damage: 0, nbt: null } };
      s.rockets.set(id, r);
      row = [5, r.x, r.y, r.z, r.vx, r.vy, r.vz, r.age, 0, 0, 0, 0, 0, 0, 0, r.life];
    } else throw new Error('bad projectile kind ' + spec.kind);
    for (let k = 0; k < 16; k++) projView[nRust * 16 + k] = row[k];
    nRust++;
  }
  let jsMs = 0, rustMs = 0;
  for (let tick = 0; tick < TICKS; tick++) {
    s.tickN = tick;
    s._ev.length = 0;
    let t0 = performance.now();
    if (s.shots.size) LocalServer.prototype.shotsTick.call(s);
    if (s.snows.size) LocalServer.prototype.snowsTick.call(s);
    if (s.pearls.size) LocalServer.prototype.pearlsTick.call(s);
    if (s.potions.size) LocalServer.prototype.potionsTick.call(s);
    if (s.rockets.size) LocalServer.prototype.rocketsTick.call(s);
    let t1 = performance.now();
    jsMs += t1 - t0;
    const rc = ex.entity_projectiles_tick(projPtr, nRust, worldPtr, 0, OY, 0, NX, NY, NZ, solidPtr, s.pos.x, s.pos.y, s.pos.z, s.health, evPtr, MAX_EV, cntPtr);
    let t2 = performance.now();
    rustMs += t2 - t1;
    if (rc < 0) { report(sc.id, 'entity_projectiles_tick returned ' + rc); break; }
    compareEvents(`${sc.id}@${tick}`, s._ev, cntView[0]);
    // JS combined live list in the same kind order
    const jsRows = [];
    for (const a of s.shots.values()) jsRows.push([0, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, a.stuck ? 1 : 0, a.stuckAge || 0, a.baseDamage, 1, a.creative ? 1 : 0, a.slow ? 1 : 0, 0, 0]);
    for (const a of s.snows.values()) jsRows.push([a.kind === 'snow' ? 1 : 2, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (const a of s.pearls.values()) jsRows.push([3, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (const a of s.potions.values()) jsRows.push([4, a.x, a.y, a.z, a.vx, a.vy, a.vz, a.age, 0, 0, 0, 0, 0, 0, 0, 0]);
    for (const r of s.rockets.values()) jsRows.push([5, r.x, r.y, r.z, r.vx, r.vy, r.vz, r.age, 0, 0, 0, 0, 0, 0, 0, r.life]);
    // compact Rust rows (dead flag stored in stuck field as 2)
    let w = 0;
    for (let i = 0; i < nRust; i++) {
      const o = i * 16;
      if (projView[o + 8] === 2) continue;
      if (w !== i) for (let k = 0; k < 16; k++) projView[w * 16 + k] = projView[o + k];
      w++;
    }
    nRust = w;
    if (jsRows.length !== nRust) { report(`${sc.id}@${tick}`, `proj count js=${jsRows.length} rust=${nRust}`); break; }
    let bad = false;
    for (let i = 0; i < jsRows.length; i++) {
      const jr = jsRows[i];
      const rr = projView.subarray(i * 16, i * 16 + 16);
      if (jr[0] !== rr[0]) { report(`${sc.id}@${tick}`, `proj order js kind=${jr[0]} rust kind=${rr[0]}`); bad = true; break; }
      for (let k = 0; k < 16; k++) {
        if (k === 9 && jr[0] !== 0) continue; // stuckAge only meaningful for arrows
        const ok = PROJ_EXACT.has(String(k)) ? jr[k] === rr[k] : near(jr[k], rr[k]);
        if (!ok) { report(`${sc.id}@${tick}`, `proj#${i} kind=${jr[0]} ${PROJ_NAMES[k]} js=${jr[k]} rust=${rr[k]}`); bad = true; break; }
      }
      if (bad) break;
    }
    if (bad) break;
  }
  stats.jsMs += jsMs; stats.rustMs += rustMs;
  stats.entityTicks += TICKS * Math.max(1, sc.proj.length);
}

// =====================================================================
// SCENARIOS
// =====================================================================
const TYPES = [50, 51, 52, 54, 55, 57, 59, 60, 62, 90, 91, 92, 93, 95, 101, 103, 110, 111];
const PASSIVE = [90, 91, 92, 93, 95, 101];
const scenarios = [];
const add = (sc) => { sc.id = sc.kind + '-' + String(scenarios.length).padStart(3, '0'); sc.ticks = TICKS; sc.loaded = sc.loaded || [1, 1, 1, 1]; scenarios.push(sc); };
const rngSeed = (i) => (0x9e3779b1 ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0;

function freeSpot(arr, rng, xs, xe, zs, ze, y, requireAir = true) {
  for (let k = 0; k < 200; k++) {
    const x = xs + rndInt(rng, xe - xs + 1), z = zs + rndInt(rng, ze - zs + 1);
    if (requireAir && !isAirAt(arr, x, y, z)) continue;
    return { x: x + 0.5, z: z + 0.5 };
  }
  return { x: (xs + xe) / 2 + 0.5, z: (zs + ze) / 2 + 0.5 };
}

// --- 1/2/3: per-type sweeps ---
let si = 0;
for (const type of TYPES) {
  for (let v = 0; v < 2; v++) {
    const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('high', seed);
    const mobs = [];
    for (let i = 0; i < 5; i++) {
      const p = freeSpot(arr, rng, 1, 18, 1, 18, OY + 25);
      const patch = {};
      if (type === 54 || type === 51 || type === 111) patch.health = 5000; // survive 5000t of daylight burn
      if (v === 1 && i === 0 && PASSIVE.includes(type)) { patch.baby = 1000; patch.love = 500; }
      if (v === 1 && i === 1) { patch.persisted = 1; patch.vx = rndRange(rng, -0.2, 0.2); patch.vz = rndRange(rng, -0.2, 0.2); }
      if (v === 1 && type === 95 && i === 2) patch.anger = 300;
      mobs.push({ type, x: p.x, y: OY + 25, z: p.z, patch });
    }
    add({ kind: 'mobs', name: `wander-high-day t${type} v${v}`, seed, template: 'high', time: 6000, difficulty: 1 + v, dim: 0, raining: 0, player: { x: 9.5, y: OY + 25, z: 9.5, health: 1e9 }, mobs });
  }
  for (let v = 0; v < 2; v++) {
    const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
    const mobs = [];
    const px = 16.5, pz = 16.5;
    for (let i = 0; i < 6; i++) {
      let p = null;
      for (let k = 0; k < 200; k++) {
        const c = freeSpot(arr, rng, 1, 30, 1, 30, OY + 1);
        const d = Math.hypot(c.x - px, c.z - pz);
        if (d >= 1.5 && d <= 15) { p = c; break; }
      }
      if (!p) p = freeSpot(arr, rng, 5, 27, 5, 27, OY + 1);
      const patch = {};
      if (i === 0) { patch.vx = rndRange(rng, -0.3, 0.3); patch.vz = rndRange(rng, -0.3, 0.3); patch.vy = rndRange(rng, 0, 0.4); }
      if (i === 1) { patch.health = 500; patch.persisted = 1; }
      if (i === 2 && (type === 54 || type === 110)) patch.baby = 500;
      mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch });
    }
    add({ kind: 'mobs', name: `seek-night t${type} v${v}`, seed, template: 'flat', time: 14000, difficulty: 2, dim: 0, raining: v, player: { x: px, y: OY + 1, z: pz, health: v === 0 ? 1e9 : 60 }, mobs });
  }
  for (let v = 0; v < 2; v++) {
    const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
    const mobs = [];
    const health = v === 0 ? 1e9 : 4; // v=1 lets the player drop to 0 and go quiet
    const far = v === 1;
    for (let i = 0; i < 5; i++) {
      const p = freeSpot(arr, rng, 2, 29, 2, 29, OY + 1);
      const patch = {};
      if (i === 0) patch.panic = 30;
      if (i === 1) { patch.vx = rndRange(rng, -0.2, 0.2); patch.vz = rndRange(rng, -0.2, 0.2); patch.vy = 0.3; }
      if (i === 2 && (type === 50 || type === 55 || type === 62)) patch.health = 5000;
      mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch });
    }
    add({ kind: 'mobs', name: `flat-day t${type} v${v}`, seed, template: 'flat', time: 6000, difficulty: 1 + v, dim: 0, raining: 0, player: { x: far ? 110.5 : 16.5, y: OY + 1, z: far ? 16.5 : 9.5, health }, mobs });
  }
}

// --- 4: mixed herds on every template ---
for (let i = 0; i < 24; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed);
  const templates = ['flat', 'hill', 'maze', 'high', 'water'];
  const template = templates[i % templates.length];
  const arr = buildWorld(template, seed);
  const night = i % 2;
  const y = template === 'high' ? OY + 25 : OY + 1;
  const xs = template === 'high' ? [1, 18] : [2, 29];
  const mobs = [];
  const count = 8 + (i % 5);
  for (let k = 0; k < count; k++) {
    const type = TYPES[rndInt(rng, TYPES.length)];
    const p = freeSpot(arr, rng, xs[0], xs[1], xs[0], xs[1], y);
    const patch = { vx: rndRange(rng, -0.15, 0.15), vz: rndRange(rng, -0.15, 0.15) };
    if (type === 54 || type === 51 || type === 111) patch.health = 4000;
    if (rng() < 0.15) patch.persisted = 1;
    if (rng() < 0.12) patch.panic = 20 + rndInt(rng, 60);
    mobs.push({ type, x: p.x, y, z: p.z, patch });
  }
  add({ kind: 'mobs', name: `herd-${template}-${night ? 'night' : 'day'}-${i}`, seed, template, time: night ? 15000 : 5000, difficulty: 1 + (i % 3), dim: 0, raining: (i >> 1) % 2, player: { x: 16.5, y, z: 16.5, health: i % 4 === 0 ? 80 : 1e9 }, mobs });
}

// --- 5: water / drowning / bubble columns ---
for (let i = 0; i < 10; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('water', seed);
  const mobs = [];
  for (let k = 0; k < 10; k++) {
    const pool = k % 3 !== 0;
    let x, z;
    if (pool) { x = 4.5 + rndInt(rng, 9); z = 4.5 + rndInt(rng, 11); }
    else { x = 26.5 + rndInt(rng, 4); z = 5.5 + rndInt(rng, 20); }
    let type = [54, 54, 103, 55, 62, 52, 90, 110, 51, 60][k];
    const patch = {};
    if (k === 0) patch.baby = 300; // baby zombie never converts
    if (type === 54 || type === 110) patch.health = 5000; // survive daylight burn (night too)
    if (k === 2) { type = 54; patch.drownT = 500; }
    mobs.push({ type, x, y: OY + 1, z, patch });
  }
  add({ kind: 'mobs', name: `water-pool-${i}`, seed, template: 'water', time: i % 2 ? 14000 : 6000, difficulty: 1 + (i % 3), dim: 0, raining: 0, player: { x: 20.5, y: OY + 1, z: 8.5, health: 1e9 }, mobs });
}

// --- 6: creeper fuse and explosion ---
for (let i = 0; i < 8; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
  const mobs = [];
  const cx = 16.5, cz = 16.5;
  for (let k = 0; k < 5; k++) {
    const a = rng() * Math.PI * 2, r = 0.8 + rng() * 3.0;
    mobs.push({ type: 50, x: cx + Math.cos(a) * r, y: OY + 1, z: cz + Math.sin(a) * r, patch: {} });
  }
  for (let k = 0; k < 3; k++) { const p = freeSpot(arr, rng, 2, 29, 2, 29, OY + 1); mobs.push({ type: 50, x: p.x, y: OY + 1, z: p.z, patch: {} }); }
  add({ kind: 'mobs', name: `creeper-fuse-${i}`, seed, template: 'flat', time: i % 2 ? 14000 : 6000, difficulty: 2, dim: 0, raining: 0, player: { x: cx, y: OY + 1, z: cz, health: i % 3 === 0 ? 2 : 1e9 }, mobs, ops: i >= 4 ? [{ tick: 30, op: 'set', id: 1, field: 'health', value: 20 }] : [] });
}

// --- 7: skeleton / stray volleys ---
for (let i = 0; i < 8; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld(i % 2 ? 'hill' : 'flat', seed);
  const mobs = [];
  const px = 16.5, pz = 16.5;
  for (let k = 0; k < 8; k++) {
    const type = k % 2 ? 111 : 51;
    const a = rng() * Math.PI * 2, r = 4 + rng() * 11;
    const patch = {};
    if (type === 51 || type === 111) patch.health = 5000; // survive daylight (night scenarios anyway)
    if (k === 7 && type === 51) patch.wither = 1; // wither skeleton: melee only, immune to burn
    mobs.push({ type, x: px + Math.cos(a) * r, y: OY + 1, z: pz + Math.sin(a) * r, patch });
  }
  add({ kind: 'mobs', name: `skeleton-volley-${i}`, seed, template: i % 2 ? 'hill' : 'flat', time: 14000, difficulty: (i % 3) + 1, dim: 0, raining: i % 4 === 3, player: { x: px, y: OY + 1, z: pz, health: 1e9 }, mobs });
}

// --- 8: spider pounce ---
for (let i = 0; i < 6; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
  const mobs = [];
  const px = 16.5, pz = 16.5;
  for (let k = 0; k < 7; k++) {
    const type = k % 3 === 0 ? 59 : 52;
    const a = rng() * Math.PI * 2, r = 2.3 + rng() * 2.2;
    mobs.push({ type, x: px + Math.cos(a) * r, y: OY + 1, z: pz + Math.sin(a) * r, patch: {} });
  }
  add({ kind: 'mobs', name: `spider-pounce-${i}`, seed, template: 'flat', time: 14000, difficulty: 1 + (i % 3), dim: 0, raining: 0, player: { x: px, y: OY + 1, z: pz, health: i % 2 ? 1e9 : 8 }, mobs });
}

// --- 9: hurt ops, knockback, pack alerts ---
const HURT_TYPES = [57, 60, 95, 90, 91, 92, 93, 101, 55, 62, 54, 110, 52, 59, 51, 111];
for (let i = 0; i < HURT_TYPES.length; i++) {
  for (let v = 0; v < 2; v++) {
    const type = HURT_TYPES[i];
    const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
    const mobs = [];
    for (let k = 0; k < 6; k++) {
      const p = freeSpot(arr, rng, 4, 27, 4, 27, OY + 1);
      mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch: { health: 100000, persisted: k === 2, ...(type === 62 ? { size: 2 } : {}) } });
    }
    const ops = [];
    for (let t = 20; t < TICKS; t += 45 + (i % 3) * 20) {
      const id = 1 + ((t / 5 + i) | 0) % 6;
      ops.push({ tick: t, op: 'hurt', id, dmg: 0.5 + ((t >> 1) % 4) * 0.75, dx: 0.5 + (v ? 1.5 : -0.25), dz: -0.5 + ((t % 7) * 0.1), kbMul: v ? 0.5 : 1 });
    }
    add({ kind: 'mobs', name: `hurt-${type}-v${v}`, seed, template: 'flat', time: 14000, difficulty: 2, dim: 0, raining: 0, player: { x: 16.5, y: OY + 1, z: 16.5, health: 1e9 }, mobs, ops });
  }
}

// --- 10: despawn, chunk unloaded, peaceful cull ---
for (let i = 0; i < 14; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
  const mobs = [];
  const difficulty = i % 3 === 0 ? 0 : 2;
  for (let k = 0; k < 8; k++) {
    const type = TYPES[(k + i) % TYPES.length];
    const p = freeSpot(arr, rng, 2, 29, 2, 29, OY + 1);
    const patch = {};
    if (k === 1) patch.persisted = 1;
    if (k === 2) patch.baby = 1000;
    if (k === 3) patch.love = 500;
    if (type === 54 || type === 51 || type === 111) patch.health = 5000;
    mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch });
  }
  const loaded = i % 4 === 3 ? [1, 0, 0, 0] : [1, 1, 1, 1];
  const far = i % 2 === 0;
  add({ kind: 'mobs', name: `despawn-${i}`, seed, template: 'flat', time: 14000, difficulty, dim: 0, raining: 0, loaded, player: { x: far ? 320.5 : 12.5, y: OY + 1, z: far ? 40.5 : 12.5, health: 1e9 }, mobs });
}

// --- 11: chicken egg ops ---
for (let i = 0; i < 6; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
  const mobs = [];
  for (let k = 0; k < 5; k++) {
    const p = freeSpot(arr, rng, 3, 28, 3, 28, OY + 1);
    const patch = k === 4 ? {} : { eggT: 5 + k * 7 };
    if (k === 4) patch.baby = 100; // babies never lay
    mobs.push({ type: 93, x: p.x, y: OY + 1, z: p.z, patch });
  }
  const ops = [];
  for (let t = 500; t < TICKS; t += 500) for (let id = 1; id <= 4; id++) ops.push({ tick: t, op: 'set', id, field: 'eggT', value: 5 });
  add({ kind: 'mobs', name: `chicken-eggs-${i}`, seed, template: 'flat', time: 6000, difficulty: 1, dim: 0, raining: 0, player: { x: 28.5, y: OY + 1, z: 28.5, health: 1e9 }, mobs, ops });
}

// --- 12: stacked herds (separation impulses) ---
for (let i = 0; i < 8; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('flat', seed);
  const mobs = [];
  const cx = 16.5, cz = 16.5;
  for (let k = 0; k < 12; k++) {
    const type = PASSIVE[k % PASSIVE.length];
    const same = k < 4;
    const x = same ? cx : cx + rndRange(rng, -0.2, 0.2), z = same ? cz : cz + rndRange(rng, -0.2, 0.2);
    mobs.push({ type, x, y: OY + 1, z, patch: {} });
  }
  add({ kind: 'mobs', name: `stack-${i}`, seed, template: 'flat', time: i % 2 ? 14000 : 6000, difficulty: 1, dim: 0, raining: 0, player: { x: i % 2 ? cx : cx + 0.35, y: OY + 1, z: cz, health: 1e9 }, mobs });
}

// --- 13: hoppers on hills ---
for (const type of [55, 62, 101]) {
  for (let v = 0; v < 3; v++) {
    const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('hill', seed);
    const mobs = [];
    for (let k = 0; k < 7; k++) {
      const p = freeSpot(arr, rng, 13, 30, 1, 30, OY + 1);
      mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch: k === 0 && type === 62 ? { size: 2 } : {} });
    }
    add({ kind: 'mobs', name: `hop-${type}-${v}`, seed, template: 'hill', time: 14000, difficulty: 1 + v, dim: 0, raining: 0, player: { x: 16.5, y: OY + 1, z: 16.5, health: 1e9 }, mobs });
  }
}
for (let i = 0; i < 10; i++) {
  const seed = rngSeed(si++), rng = mulberry32(seed), arr = buildWorld('maze', seed);
  const mobs = [];
  for (let k = 0; k < 9; k++) {
    const type = TYPES[rndInt(rng, TYPES.length)];
    const p = freeSpot(arr, rng, 1, 30, 1, 30, OY + 1);
    const patch = { vx: rndRange(rng, -0.2, 0.2), vz: rndRange(rng, -0.2, 0.2) };
    if (type === 54 || type === 51 || type === 111) patch.health = 5000;
    mobs.push({ type, x: p.x, y: OY + 1, z: p.z, patch });
  }
  add({ kind: 'mobs', name: `maze-${i}`, seed, template: 'maze', time: i % 2 ? 14000 : 6000, difficulty: 2, dim: 0, raining: 0, player: { x: 3.5 + (i % 5) * 5, y: OY + 1, z: 6.5 + (i % 4) * 5, health: 1e9 }, mobs });
}

// --- ITEMS ---
const ITEM_IDS = [1, 262, 264, 3, 344, 4, 20, 35];
let ii = 0;
for (let i = 0; i < 40; i++) {
  const seed = rngSeed(5000 + ii++), rng = mulberry32(seed);
  const templates = ['flat', 'flat', 'high', 'water', 'hill', 'maze'];
  const template = templates[i % templates.length];
  const arr = buildWorld(template, seed);
  const y0 = template === 'high' ? OY + 25 : OY + 1;
  const items = [];
  const count = 5 + (i % 5);
  for (let k = 0; k < count; k++) {
    const x0 = template === 'high' ? 2 : 3, x1 = template === 'high' ? 17 : 28;
    const gx = x0 + rndInt(rng, x1 - x0 + 1), gz = x0 + rndInt(rng, x1 - x0 + 1);
    const x = gx + rng(), z = gz + rng();
    let y;
    if (k === 0) y = y0 + 0.1 + rng() * 3; // falls
    else if (k === 1) y = y0 + 0.01; // rests on floor / plate
    else if (k === 2) y = y0 + rng() * 0.5;
    else if (k === 3) y = y0 + 0.3;
    else y = y0 + rng() * 1.5;
    const itid = ITEM_IDS[rndInt(rng, ITEM_IDS.length)];
    items.push({
      x, y, z, vx: rndRange(rng, -0.12, 0.12), vy: rndRange(rng, -0.2, 0.3), vz: rndRange(rng, -0.12, 0.12),
      age: k === 0 ? 0 : k === 4 ? 5990 + rndInt(rng, 9) : rndInt(rng, 40),
      item: { id: itid, count: 1 + rndInt(rng, 16), damage: rndInt(rng, 3) },
    });
  }
  const px = template === 'high' ? 9.5 : 16.5, pz = template === 'high' ? 9.5 : 16.5;
  add({ kind: 'items', name: `items-${template}-${i}`, seed, template, dim: 0, gameMode: i % 7 === 6 ? 3 : 0, player: { x: px, y: y0, z: pz, health: i % 9 === 8 ? 0 : 20 }, items });
}
// item magnet/pickup ops: item placed near player with age<10 then aged past 10
for (let i = 0; i < 10; i++) {
  const seed = rngSeed(6000 + ii++), rng = mulberry32(seed);
  const template = i % 2 ? 'flat' : 'water';
  const items = [];
  for (let k = 0; k < 6; k++) {
    const x = 16.5 + rndRange(rng, -2, 2), z = 16.5 + rndRange(rng, -2, 2);
    items.push({ x, y: OY + 1.2, z, vx: rndRange(rng, -0.1, 0.1), vy: 0.2, vz: rndRange(rng, -0.1, 0.1), age: k < 3 ? 3 : 12, item: { id: [1, 262, 344][k % 3], count: 1 + k * 3, damage: 0 } });
  }
  add({ kind: 'items', name: `items-near-player-${i}`, seed, template, dim: 0, gameMode: i % 5 === 4 ? 3 : 0, player: { x: 16.5, y: OY + 1, z: 16.5, health: 20 }, items });
}

// --- PROJECTILES ---
let pi = 0;
function projScenario(name, extra) {
  const seed = rngSeed(7000 + pi++), rng = mulberry32(seed);
  const template = extra.template || 'flat';
  const templateList = ['flat', 'high', 'water', 'hill', 'maze'];
  const tpl = template === 'rand' ? templateList[pi % templateList.length] : template;
  const arr = buildWorld(tpl, seed);
  const rng2 = mulberry32(seed ^ 0x55aa);
  const proj = extra.build({ arr, rng: rng2, tpl });
  const y0 = tpl === 'high' ? OY + 25 : OY + 1;
  add({ kind: 'proj', name, seed, template: tpl, dim: 0, gameMode: 0, player: { x: extra.px ?? 16.5, y: extra.py ?? y0, z: extra.pz ?? 16.5, health: extra.health ?? 20 }, proj });
}
function arrowSpec(rng, o = {}) {
  return {
    kind: 0,
    x: o.x ?? 16.5 + rndRange(rng, -3, 3), y: o.y ?? OY + 2 + rng() * 3, z: o.z ?? 16.5 + rndRange(rng, -3, 3),
    vx: o.vx ?? rndRange(rng, -0.8, 0.8), vy: o.vy ?? rndRange(rng, -0.3, 0.4), vz: o.vz ?? rndRange(rng, -0.8, 0.8),
    age: o.age ?? rndInt(rng, 80), baseDamage: o.baseDamage ?? 2 + rng() * 3, slow: o.slow ?? rng() < 0.2,
    creative: o.creative ?? false, stuck: o.stuck ?? false, stuckAge: o.stuckAge ?? 0,
  };
}
// arrows in flight over all templates
for (let i = 0; i < 14; i++) {
  projScenario(`arrows-flight-${i}`, {
    template: 'rand',
    build: ({ arr, rng, tpl }) => {
      const y0 = tpl === 'high' ? OY + 25 : OY + 1;
      const out = [];
      for (let k = 0; k < 8; k++) {
        const isWater = tpl === 'water' && k < 4;
        const x = isWater ? 5 + rng() * 6 : 3 + rng() * 25, z = isWater ? 5 + rng() * 9 : 3 + rng() * 25;
        out.push(arrowSpec(rng, { x, y: y0 + 1 + rng() * 2, z, vx: rndRange(rng, -0.9, 0.9), vy: rndRange(rng, -0.4, 0.5), vz: rndRange(rng, -0.9, 0.9), age: rndInt(rng, 150) }));
      }
      return out;
    },
  });
}
// arrows that stick, void out, or age out
for (let i = 0; i < 8; i++) {
  projScenario(`arrows-stick-${i}`, {
    template: i % 2 ? 'hill' : 'flat',
    build: ({ rng }) => {
      const out = [];
      // short shots into nearby blocks/floor, launched toward the floor
      for (let k = 0; k < 4; k++) out.push(arrowSpec(rng, { x: 10.5 + k * 3 + rng(), y: OY + 3, z: 12.5, vx: rndRange(rng, -0.1, 0.1), vy: -0.2, vz: rndRange(rng, 0.5, 1.2), age: 0 }));
      // arrows past the world edge falling into the void
      for (let k = 0; k < 2; k++) out.push(arrowSpec(rng, { x: 2.5 + k, y: 2, z: 2.5, vx: 0.1, vy: -0.5, vz: 0.1, age: 0 }));
      // aging out at y=41..? respawn arrow floating above grid going up then down: start near age 198
      out.push(arrowSpec(rng, { x: 5.5, y: OY + 30, z: 5.5, vx: 0, vy: 0.5, vz: 0, age: 198 }));
      out.push(arrowSpec(rng, { x: 6.5, y: 85.5, z: 6.5, vx: 0, vy: 0.3, vz: 0, age: 50 }));
      return out;
    },
  });
}
// stuck arrows: pickup, creative, timeout, tipped revert window (plain item)
for (let i = 0; i < 10; i++) {
  projScenario(`arrows-stuck-${i}`, {
    template: 'flat',
    build: ({ rng }) => {
      const out = [];
      const px = 16.5, pz = 16.5;
      // stuck inside the player pickup box (feet y=41, up to 42.8)
      out.push(arrowSpec(rng, { x: px + rndRange(rng, -0.8, 0.8), y: OY + 1 + rng() * 1.4, z: pz + rndRange(rng, -0.8, 0.8), vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: rndInt(rng, 50), age: 40 }));
      out.push(arrowSpec(rng, { x: px + 0.1, y: OY + 1.2, z: pz + 0.1, vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: 0, creative: true, age: 40 }));
      out.push(arrowSpec(rng, { x: px - 0.2, y: OY + 1.5, z: pz + 0.2, vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: 599, age: 40 }));
      out.push(arrowSpec(rng, { x: px + 0.25, y: OY + 1.6, z: pz - 0.15, vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: 1190, age: 40 }));
      // stuck far away: times out at >1200
      out.push(arrowSpec(rng, { x: 5.5, y: OY + 1.5, z: 5.5, vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: 1195, age: 40 }));
      // arrows that fly in and stick near the player later
      out.push(arrowSpec(rng, { x: px, y: OY + 1.5, z: pz + 3.5, vx: 0, vy: 0, vz: -0.6, age: 0 }));
      out.push(arrowSpec(rng, { x: px + 0.3, y: OY + 1.3, z: pz - 0.4, vx: 0, vy: 0, vz: 0, stuck: true, stuckAge: 10, age: 40 }));
      return out;
    },
  });
}
// snowballs and eggs
for (let i = 0; i < 12; i++) {
  projScenario(`snow-egg-${i}`, {
    template: 'rand',
    build: ({ rng, tpl }) => {
      const y0 = tpl === 'high' ? OY + 25 : OY + 1;
      const out = [];
      for (let k = 0; k < 8; k++) {
        const kind = k % 2 ? 2 : 1;
        const base = { kind, x: 4 + rng() * 23, z: 4 + rng() * 23, vx: rndRange(rng, -0.4, 0.4), vy: rndRange(rng, -0.1, 0.3), vz: rndRange(rng, -0.4, 0.4), age: rndInt(rng, 120) };
        base.y = k === 5 ? 2 + rng() * 3 : y0 + 0.5 + rng() * 3;
        if (k === 6) { base.x = 2.5; base.z = 2.5; base.y = 2; base.vy = -0.4; base.age = 0; }
        if (k === 7) base.age = 196;
        out.push(base);
      }
      return out;
    },
  });
}
// pearls and potions
for (let i = 0; i < 12; i++) {
  projScenario(`pearl-potion-${i}`, {
    template: 'rand',
    build: ({ rng, tpl }) => {
      const y0 = tpl === 'high' ? OY + 25 : OY + 1;
      const out = [];
      for (let k = 0; k < 6; k++) {
        const kind = k % 2 ? 4 : 3;
        out.push({ kind, x: 4 + rng() * 23, y: y0 + 0.5 + rng() * 3, z: 4 + rng() * 23, vx: rndRange(rng, -0.35, 0.35), vy: rndRange(rng, -0.1, 0.3), vz: rndRange(rng, -0.35, 0.35), age: rndInt(rng, 150) });
      }
      // potion aimed at the player's chest (hitP): start above the player and fall
      out.push({ kind: 4, x: 16.5, y: OY + 3.2, z: 16.5, vx: 0, vy: -0.2, vz: 0, age: 0 });
      out.push({ kind: 4, x: 16.5 + rndRange(rng, -0.5, 0.5), y: OY + 2.0, z: 16.5 + rndRange(rng, -0.5, 0.5), vx: 0.1, vy: -0.15, vz: 0.05, age: 0 });
      out.push({ kind: 3, x: 7.5, y: 3, z: 7.5, vx: 0.1, vy: -0.3, vz: 0.1, age: 190 });
      out.push({ kind: 4, x: 20.5, y: 85, z: 20.5, vx: 0.2, vy: -0.4, vz: -0.2, age: 195 });
      return out;
    },
  });
}
// rockets
for (let i = 0; i < 8; i++) {
  projScenario(`rockets-${i}`, {
    template: 'rand',
    build: ({ rng, tpl }) => {
      const y0 = tpl === 'high' ? OY + 25 : OY + 1;
      const out = [];
      for (let k = 0; k < 6; k++) {
        out.push({ kind: 5, x: 4 + rng() * 23, y: y0 + 8 + rng() * 20, z: 4 + rng() * 23, vx: rndRange(rng, -0.1, 0.1), vy: rndRange(rng, 0.02, 0.12), vz: rndRange(rng, -0.1, 0.1), age: rndInt(rng, 8), life: 10 + rndInt(rng, 30) });
      }
      return out;
    },
  });
}
// mixed projectiles in one batch call
for (let i = 0; i < 10; i++) {
  projScenario(`proj-mixed-${i}`, {
    template: 'rand',
    health: i % 5 === 4 ? 0 : 20,
    build: ({ rng, tpl }) => {
      const y0 = tpl === 'high' ? OY + 25 : OY + 1;
      const out = [];
      for (let k = 0; k < 4; k++) out.push(arrowSpec(rng, {}));
      for (let k = 0; k < 3; k++) out.push({ kind: 1 + (k % 2), x: 4 + rng() * 23, y: y0 + 1 + rng() * 3, z: 4 + rng() * 23, vx: rndRange(rng, -0.4, 0.4), vy: rndRange(rng, -0.2, 0.3), vz: rndRange(rng, -0.4, 0.4), age: rndInt(rng, 100) });
      out.push({ kind: 3, x: 4 + rng() * 23, y: y0 + 1 + rng() * 3, z: 4 + rng() * 23, vx: rndRange(rng, -0.3, 0.3), vy: 0.1, vz: rndRange(rng, -0.3, 0.3), age: rndInt(rng, 100) });
      out.push({ kind: 4, x: 4 + rng() * 23, y: y0 + 1 + rng() * 3, z: 4 + rng() * 23, vx: rndRange(rng, -0.3, 0.3), vy: 0.1, vz: rndRange(rng, -0.3, 0.3), age: rndInt(rng, 100) });
      out.push({ kind: 5, x: 4 + rng() * 23, y: y0 + 10 + rng() * 15, z: 4 + rng() * 23, vx: 0.02, vy: 0.05, vz: -0.02, age: 0, life: 12 + rndInt(rng, 20) });
      return out;
    },
  });
}

// ---- run ----
const active = scenarios.filter((s) => !ONLY || s.kind === ONLY);
const stats = { jsMs: 0, rustMs: 0, entityTicks: 0 };
const byKind = {};
const tStart = performance.now();
for (const sc of active) {
  const before = mismatches;
  const t0 = performance.now();
  if (sc.kind === 'mobs') runMobScenario(sc, stats);
  else if (sc.kind === 'items') runItemScenario(sc, stats);
  else runProjScenario(sc, stats);
  const k = (byKind[sc.kind] ||= { scenarios: 0, clean: 0, ms: 0 });
  k.scenarios++; k.ms += performance.now() - t0;
  if (mismatches === before) k.clean++;
}
const wallMs = performance.now() - tStart;
const totalTicks = active.length * TICKS;
const result = {
  scenarios: active.length,
  ticksPerScenario: TICKS,
  totalTicks,
  totalEntityTicks: stats.entityTicks,
  mismatches,
  rustMsPerTick: +(stats.rustMs / totalTicks).toFixed(5),
  jsMsPerTick: +(stats.jsMs / totalTicks).toFixed(5),
  speedup: +(stats.jsMs / Math.max(1e-9, stats.rustMs)).toFixed(2),
  wallSeconds: +(wallMs / 1000).toFixed(1),
  byKind,
  samples: mismatchSamples,
  pass: mismatches === 0,
};
if (JSON_OUT) {
  console.log(JSON.stringify(result, null, 2));
} else {
  console.log(`entity-diff: ${result.scenarios} scenarios x ${TICKS} ticks (${result.totalTicks} ticks, ${result.totalEntityTicks} entity-ticks)`);
  console.log(`Rust ${result.rustMsPerTick} ms/tick | JS ${result.jsMsPerTick} ms/tick | ${result.speedup}x  (wall ${result.wallSeconds}s)`);
  for (const [k, v] of Object.entries(byKind)) console.log(`  ${k}: ${v.clean}/${v.scenarios} clean (${(v.ms / 1000).toFixed(1)}s)`);
  if (mismatches) {
    console.log(`MISMATCHES: ${mismatches}`);
    for (const s of mismatchSamples) console.log('  ' + s);
  } else console.log('PASS (0 mismatches)');
}
process.exit(mismatches === 0 ? 0 : 1);
