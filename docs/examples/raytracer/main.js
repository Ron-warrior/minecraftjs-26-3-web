// Raytracer — JavaScript glue and game side. One file, four languages.
//
// This pack is a real software ray tracer for the voxel world. It
// copies the blocks around the player into a small grid, traces one
// jittered ray per pixel through that grid, and shows the result in
// a small picture-in-picture view in the corner of the screen.
//
// Zip layout (manifest.json at the root):
//   manifest.json    this pack's name card
//   main.js          this glue: grid building, screens, drawing
//   rt_core.wasm     Rust core: voxel ray walking (rust/rt_core.rs)
//   python/rt_plan.py  Python planner: sun, row bands, materials
//   kotlin/RtPlan.kt   Kotlin planner: source only, see the header
//
// How the parts talk:
//   - JavaScript gets the real module api in activate(api). It owns
//     the screens, the chat commands, the grid copy, the frame
//     budget and all drawing.
//   - The Rust core is plain numbers in and colours out. The glue
//     writes the grid, ray origins and directions into the core
//     memory and reads colour triples back. No host calls from Rust.
//   - Python runs through the bridge: the glue calls py_sun,
//     py_plan, py_material and py_stats with JSON text, and reads
//     JSON text back. Python can call the game with
//     mc.call_host(name, json); errors come back as {"__error": ...}
//     data, never as exceptions across the bridge.
//   - Kotlin is not loaded. Its file is the same planner written in
//     Kotlin, kept so readers can compare the languages side by side.
//
// If the Rust core cannot start, the glue traces the same rays with
// the same maths in plain JavaScript. If Pyodide cannot load, the
// glue plans the sun, bands and materials itself. Both fallbacks
// are full copies, not stubs; the debug screen says which ran.
//
// Settings live in api.storage (the raytracer config key).
//
// Texture rows: traced pixels are uploaded top row first. The
// WebGL 2 backend samples the first uploaded row at v=0 (the
// bottom), so the glue flips the v coordinates on that backend
// only. The other backends sample v=0 at the first row. The draw
// code picks the v order from the device at draw time, so one
// uploaded texture works everywhere.
//
// Note: this is the pack's own grid copy, rebuilt in slices as you
// move. Blocks change in the copy only when the grid rebuilds. Type
// /rt rebuild to force a fresh copy. Glass, water and leaves trace
// as solid cubes, a deliberate simplification to keep rays fast.

// Screens and widgets come from the one shared core copy. The game
// rewrites this specifier to its own objects when the pack loads.
import { Screen, Button, Slider } from '__mc_shared__';

// ------------------------------------------------------------ config

const DEFAULTS = {
  enabled: true,
  pip: true,
  shadows: true,
  reflections: true,
  gridPreset: 'med', // 'small' | 'med'
  imageW: 176,
  budgetMs: 4, // per frame, grid copy + ray tracing together
};

const GRID_PRESETS = {
  small: { w: 40, h: 28, d: 40 },
  med: { w: 56, h: 36, d: 56 },
};

// Material ids (must match the Rust core and the Python planner).
const MAT_AIR = 0;
const MAT_WATER = 7;
const MAT_REFLECT = [0, 0, 0, 0.02, 0, 0, 0, 0.65, 0.75, 0.05, 0, 0.02];
const MAT_RGB = [
  [0, 0, 0], [0.49, 0.74, 0.42], [0.53, 0.33, 0.22], [0.54, 0.55, 0.57],
  [0.86, 0.84, 0.65], [0.55, 0.38, 0.24], [0.42, 0.79, 0.50], [0.12, 0.35, 0.85],
  [0.75, 0.90, 0.95], [0.91, 0.91, 0.91], [1.0, 0.42, 0.08], [0.62, 0.55, 0.48],
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const D2R = Math.PI / 180;

// Same material table as the Python planner (py_material) and the
// Kotlin planner. The glue fills its grid with these ids; Python
// answers are only used to warm the same cache when it is up.
function materialForNameJs(name) {
  const n = String(name || '').toLowerCase();
  if (!n || n === 'air') return 0;
  if (n.includes('lava') || n.includes('fire') || n.includes('glowstone') || n.includes('lantern') || n.includes('torch')) return 10;
  if (n.includes('water')) return 7;
  if (n.includes('glass') || n.includes('ice')) return 8;
  if (n.includes('snow')) return 9;
  if (n.includes('leaves') || n.includes('vine')) return 6;
  if (n.includes('grass') || n.includes('moss')) return 1;
  if (n.includes('sand') || n.includes('gravel')) return 4;
  if (n.includes('log') || n.includes('wood') || n.includes('plank') || n.includes('stem')) return 5;
  if (n.includes('dirt') || n.includes('mud') || n.includes('clay')) return 2;
  if (n.includes('stone') || n.includes('cobble') || n.includes('brick') || n.includes('concrete') || n.includes('deepslate') || n.includes('nether') || n.includes('ore')) return 3;
  return 11;
}

// Same sun maths as the Python planner (py_sun) and the Kotlin
// planner, following the game clock: 6000 ticks is morning with
// the sun low in the east, 12000 is noon, 18000 is sunset.
function sunForTimeJs(worldTime) {
  const t = Number(worldTime) || 6000;
  // Follow the game's own celestial angle: wrap the clock into one
  // day first, then the same easing the game uses. Angle 0 is
  // sunrise (6000 ticks), 0.25 is noon (12000), 0.5 is sunset
  // (18000). Without the wrap a tick count past 24000 or below 0
  // lands on the wrong part of the cycle and the picture goes night
  // dark at midday.
  let f = (((t % 24000) + 24000) % 24000) / 24000 - 0.25;
  if (f < 0) f += 1;
  const g = 1 - (Math.cos(f * Math.PI) + 1) / 2;
  const angle = f + (g - f) / 3;
  const theta = angle * 2 * Math.PI;
  let x = Math.cos(theta), y = Math.sin(theta), z = 0.35;
  const len = Math.hypot(x, y, z) || 1;
  x /= len; y /= len; z /= len;
  // Brightness follows the game (sunBrightness in render/sky.js):
  // 0.2 at the bottom of the night up to 1.0 at noon. The old mod
  // ladder clamped the whole night half to 0.22, so the picture
  // stayed night dark for half the day while the game view was
  // already well lit (live test at t=3937: game sunBrightness 0.62,
  // mod exposure 0.22).
  let f1 = 1 - (Math.cos(angle * Math.PI * 2) * 2 + 0.2);
  f1 = Math.min(1, Math.max(0, f1));
  f1 = 1 - f1;
  const exposure = Math.min(1, Math.max(0.2, f1 * 0.8 + 0.2));
  const name = y > 0.15 ? 'day' : (y > -0.25 ? 'dawn/dusk' : 'night');
  return { dir: [x, y, z], exposure, name, angle };
}

// Same band ordering as the Python planner (py_plan).
function planBandsJs(imageH, budgetMs) {
  const rows = clamp(Math.floor(budgetMs * 14) || 1, 1, imageH);
  const bands = [];
  for (let y = 0; y < imageH; y += rows) bands.push([y, Math.min(imageH, y + rows)]);
  return bands;
}

// ------------------------------------------------------------ state

const state = {
  cfg: { ...DEFAULTS },
  api: null,
  enabled: true, // cfg.enabled plus the /rt on|off switch
  offFns: [],
  drawFn: null,
  inWorld: false,
  rustCore: null, // { exports, memory, version, cursor } once started
  pyMod: null,
  sun: sunForTimeJs(6000),
  sunSource: 'js fallback',
  planBands: null,
  matCache: new Map(),
  pyWarmNames: new Set(),
  // Grid copy around the player.
  grid: null, // { w, h, d, ox, oy, oz, occ, mats, queue, ready }
  // Progressive accumulation.
  imgW: 0,
  imgH: 0,
  sums: null, // Float32Array w*h*3
  samples: 0,
  cursorRow: 0,
  bandCursor: 0,
  lastCam: null, // { x, y, z, yaw, pitch }
  // Draw resources, recreated when the device changes.
  tex: null,
  texDevice: null,
  quadMesh: null,
  borderMesh: null,
  stats: { rays: 0, hits: 0, shadowed: 0, refl: 0, misses: 0, ms: 0, gridCells: 0, pyLine: '' },
  lastSunCheck: 0,
  lastPlan: 0,
};

function loadConfig(api) {
  const saved = api.storage.get('config', null);
  state.cfg = { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  state.enabled = state.cfg.enabled !== false;
}

function saveConfig(api) {
  try { api.storage.set('config', state.cfg); } catch { /* storage unavailable */ }
}

function imageH() {
  return Math.max(9, Math.round(state.cfg.imageW * 9 / 16));
}

function ensureAccum() {
  const w = Math.max(16, state.cfg.imageW | 0);
  const h = imageH();
  if (!state.sums || state.imgW !== w || state.imgH !== h) {
    state.imgW = w;
    state.imgH = h;
    state.sums = new Float32Array(w * h * 3);
    state.samples = 0;
    state.cursorRow = 0;
    state.bandCursor = 0;
    if (state.tex && state.texDevice) {
      try { state.texDevice.destroyTexture(state.tex); } catch { /* gone */ }
      state.tex = null;
    }
    state.texDevice = null;
  }
}

function resetAccum() {
  if (state.sums) state.sums.fill(0);
  state.samples = 0;
  state.cursorRow = 0;
  state.bandCursor = 0;
}

// ------------------------------------------------------------ world access

function rawWorld(api) {
  try {
    if (api.world) {
      const helper = api.world();
      if (helper && helper.raw) return helper.raw;
    }
  } catch { /* fall through */ }
  try {
    const g = api.game();
    return (g && g.world) || null;
  } catch { return null; }
}

function stateAt(world, x, y, z) {
  if (!world || typeof world.getState !== 'function') return 0;
  try { return world.getState(x, y, z) | 0; } catch { return 0; }
}

function nameAt(api, world, x, y, z, id) {
  try {
    if (world && typeof world.getBlockDef === 'function') {
      const def = world.getBlockDef(x, y, z);
      if (def && def.name) return def.name;
    }
  } catch { /* try the table next */ }
  try {
    const blocks = api.blocks;
    if (blocks && blocks[id]) return blocks[id].name || null;
  } catch { /* no table */ }
  return null;
}

function worldTimeOf(api) {
  try {
    const g = api.game();
    if (g && g.world && Number.isFinite(g.world.timeOfDay)) return g.world.timeOfDay;
  } catch { /* default morning */ }
  return 6000;
}

// Camera eye and view from the api. The forward formula matches the
// game's own look vector: yaw and pitch in degrees.
function cameraOf(api) {
  let eye = null, yaw = 0, pitch = 0, fov = 70;
  try {
    const cam = api.camera && api.camera();
    if (cam) {
      eye = cam.eye || null;
      yaw = Number(cam.yaw) || 0;
      pitch = Number(cam.pitch) || 0;
      fov = Number(cam.fov) || 70;
    }
  } catch { /* use the player next */ }
  if (!eye) {
    try {
      const p = api.player().pos;
      eye = [p[0], p[1] + 1.62, p[2]];
    } catch { return null; }
  }
  try {
    const pl = api.player();
    if (pl && pl.available && pl.available()) {
      yaw = Number(pl.yaw) || yaw;
      pitch = Number(pl.pitch) || pitch;
    }
  } catch { /* keep camera() values */ }
  const yr = -yaw * D2R - Math.PI;
  const pr = -pitch * D2R;
  const fwd = [Math.sin(yr) * -Math.cos(pr), Math.sin(pr), Math.cos(yr) * -Math.cos(pr)];
  // Basis from the world up vector: right = normalize(fwd x worldUp),
  // up = right x fwd. At pitch -90 (looking straight up) fwd is
  // parallel to worldUp, so fall back to a fixed right vector; the
  // picture is then all sky anyway. Handedness checked against the
  // game's view matrix (rotateX(pitch) then rotateY(yaw+180)): right
  // points to the player's right, up tilts with the pitch.
  let right = [-fwd[2], 0, fwd[0]];
  const rl = Math.hypot(right[0], right[1], right[2]);
  if (rl < 1e-6) right = [1, 0, 0];
  else right = [right[0] / rl, right[1] / rl, right[2] / rl];
  const up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  return { eye, yaw, pitch, fov, fwd, right, up };
}

function playerPos(api) {
  try {
    const p = api.player().pos;
    return { x: p[0], y: p[1], z: p[2] };
  } catch { return null; }
}

// ------------------------------------------------------------ pack files

function apiFiles() {
  try {
    if (state.api && typeof state.api.packFiles === 'function') return state.api.packFiles();
  } catch { /* no api yet */ }
  return globalThis.__mcPackFiles || null;
}

// ------------------------------------------------------------ Rust core

function startRust() {
  const files = apiFiles();
  let wasmBytes = null;
  if (files && typeof files.get === 'function') {
    for (const b of files.values()) {
      if (b && b.length >= 4 && b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d) {
        wasmBytes = b;
        break;
      }
    }
  }
  if (!wasmBytes) wasmBytes = globalThis.__mcWasmBytes;
  const imports = globalThis.__mcWasmImports;
  if (!wasmBytes) return Promise.reject(new Error('no wasm bytes in pack'));
  const usable = imports && imports.env ? imports : { env: { memory: new WebAssembly.Memory({ initial: 256 }) } };
  return WebAssembly.instantiate(wasmBytes, usable).then(({ instance }) => {
    const ex = instance.exports;
    if (!ex || typeof ex.trace_batch !== 'function' || typeof ex.memory === 'undefined') {
      throw new Error('rt_core.wasm lacks trace_batch/memory exports');
    }
    return {
      exports: ex,
      memory: ex.memory,
      version: typeof ex.rt_version === 'function' ? ex.rt_version() : 0,
      cursor: 4096,
      ptrs: {},
    };
  });
}

function rustReserve(core, key, bytes) {
  const mem = core.memory;
  let ptr = core.ptrs[key];
  const need = ptr ? 0 : bytes;
  if (!ptr) {
    core.cursor = (core.cursor + 7) & ~7;
    ptr = core.cursor;
    core.cursor += bytes;
    core.ptrs[key] = ptr;
  }
  while (mem.buffer.byteLength < core.cursor) mem.grow(1);
  return ptr;
}

// Trace one batch of rays with the Rust core. rays is a Float32Array
// of 6 per ray (origin xyz, direction xyz, world coordinates). out
// receives 3 floats per ray. Returns the core stats object.
function traceRust(core, grid, rays, count, sun, exposure, flags, out) {
  const cells = grid.w * grid.h * grid.d;
  const gPtr = rustReserve(core, 'grid', cells + 64);
  const mPtr = rustReserve(core, 'mats', cells + 64);
  const rPtr = rustReserve(core, 'rays', Math.max(6 * 4, rays.length * 4));
  const oPtr = rustReserve(core, 'out', Math.max(12, count * 3 * 4));
  const sPtr = rustReserve(core, 'stats', 64);
  const mem = core.memory;
  new Uint8Array(mem.buffer, gPtr, cells).set(grid.occ);
  new Uint8Array(mem.buffer, mPtr, cells).set(grid.mats);
  new Float32Array(mem.buffer, rPtr, count * 6).set(rays.subarray(0, count * 6));
  const n = core.exports.trace_batch(
    gPtr, mPtr, grid.w, grid.h, grid.d,
    grid.ox, grid.oy, grid.oz,
    rPtr, count,
    sun[0], sun[1], sun[2], exposure, flags,
    oPtr, sPtr,
  );
  out.set(new Float32Array(mem.buffer, oPtr, count * 3));
  const s = new Int32Array(mem.buffer, sPtr, 4);
  return { n, hits: s[0], shadowed: s[1], refl: s[2], misses: s[3] };
}

// ------------------------------------------------------------ JavaScript tracer
// The same ray walking and shading as the Rust core, so the pack
// works when the wasm core cannot start. Keep the maths identical.

function traceJs(grid, ox, oy, oz, dx, dy, dz, maxT, shadow) {
  const gw = grid.w, gh = grid.h, gd = grid.d;
  let ix = Math.floor(ox), iy = Math.floor(oy), iz = Math.floor(oz);
  const sx = dx > 0 ? 1 : dx < 0 ? -1 : 0;
  const sy = dy > 0 ? 1 : dy < 0 ? -1 : 0;
  const sz = dz > 0 ? 1 : dz < 0 ? -1 : 0;
  const tdx = sx ? Math.abs(1 / dx) : Infinity;
  const tdy = sy ? Math.abs(1 / dy) : Infinity;
  const tdz = sz ? Math.abs(1 / dz) : Infinity;
  let tmx = sx > 0 ? ((ix + 1) - ox) * tdx : sx < 0 ? (ox - ix) * tdx : Infinity;
  let tmy = sy > 0 ? ((iy + 1) - oy) * tdy : sy < 0 ? (oy - iy) * tdy : Infinity;
  let tmz = sz > 0 ? ((iz + 1) - oz) * tdz : sz < 0 ? (oz - iz) * tdz : Infinity;
  let t = 0;
  const cellIdx = (x, y, z) => ((y * gd) + z) * gw + x;
  for (;;) {
    if (ix >= 0 && iy >= 0 && iz >= 0 && ix < gw && iy < gh && iz < gd) {
      const i = cellIdx(ix, iy, iz);
      const occ = grid.occ[i];
      const mat = grid.mats[i];
      if (occ > 0 && !(shadow && mat === MAT_WATER) && t <= maxT && (t > 0 || !shadow)) {
        let n;
        if (t === 0) n = [-dx, -dy, -dz];
        else if (tmx <= tmy && tmx <= tmz) n = [-sx, 0, 0];
        else if (tmy <= tmz) n = [0, -sy, 0];
        else n = [0, 0, -sz];
        return { t, n, mat, hit: true };
      }
    }
    if (tmx <= tmy && tmx <= tmz) { ix += sx; t = tmx; tmx += tdx; }
    else if (tmy <= tmz) { iy += sy; t = tmy; tmy += tdy; }
    else { iz += sz; t = tmz; tmz += tdz; }
    if (t > maxT) break;
    if (ix < 0 || iy < 0 || iz < 0 || ix >= gw || iy >= gh || iz >= gd) break;
  }
  return { t: maxT, n: [0, 0, 0], mat: 0, hit: false };
}

function skyRgbJs(dx, dy, dz, sun, exposure) {
  const h = Math.pow(clamp(dy, -1, 1) * 0.5 + 0.5, 0.8);
  const r0 = 0.55 + (0.30 - 0.55) * h;
  const g0 = 0.68 + (0.50 - 0.68) * h;
  const b0 = 0.95 + (0.80 - 0.95) * h;
  const dot = Math.max(0, dx * sun[0] + dy * sun[1] + dz * sun[2]);
  const glow = Math.pow(dot, 20) * 0.5 + Math.pow(dot, 300) * 1.1;
  return [
    clamp((r0 + glow) * exposure, 0, 1),
    clamp((g0 + glow * 0.85) * exposure, 0, 1),
    clamp((b0 + glow * 0.55) * exposure, 0, 1),
  ];
}

// Shade one ray in local grid coordinates. Returns [r, g, b] plus
// hit flags through the shared accumulators object.
function shadeRayJs(grid, lox, loy, loz, dx, dy, dz, sun, exposure, flags, acc) {
  const diag = (grid.w + grid.h + grid.d) * 1.5;
  const hit = traceJs(grid, lox, loy, loz, dx, dy, dz, diag, false);
  if (!hit.hit) {
    acc.misses++;
    return skyRgbJs(dx, dy, dz, sun, exposure);
  }
  acc.hits++;
  const mat = clamp(hit.mat | 0, 0, 11);
  const base = MAT_RGB[mat];
  const ndl = Math.max(0, hit.n[0] * sun[0] + hit.n[1] * sun[1] + hit.n[2] * sun[2]);
  let light = mat === 10 ? 1.6 : 0.32 + 0.85 * ndl;
  if ((flags & 1) && mat !== 10 && ndl > 0.001) {
    const hx = lox + dx * hit.t + hit.n[0] * 0.002;
    const hy = loy + dy * hit.t + hit.n[1] * 0.002;
    const hz = loz + dz * hit.t + hit.n[2] * 0.002;
    const sh = traceJs(grid, hx, hy, hz, sun[0], sun[1], sun[2], diag, true);
    if (sh.hit) {
      acc.shadowed++;
      light = 0.32 + 0.85 * ndl * 0.12;
    }
  }
  const fade = Math.max(0.55, 1 - Math.min(0.45, hit.t / (diag * 1.2)));
  let cr = clamp(base[0] * light * exposure * fade, 0, 1);
  let cg = clamp(base[1] * light * exposure * fade, 0, 1);
  let cb = clamp(base[2] * light * exposure * fade, 0, 1);
  const refl = (flags & 2) ? MAT_REFLECT[mat] : 0;
  if (refl > 0.01) {
    const dnr = dx * hit.n[0] + dy * hit.n[1] + dz * hit.n[2];
    const rx = dx - 2 * dnr * hit.n[0];
    const ry = dy - 2 * dnr * hit.n[1];
    const rz = dz - 2 * dnr * hit.n[2];
    const hx = lox + dx * hit.t + hit.n[0] * 0.002;
    const hy = loy + dy * hit.t + hit.n[1] * 0.002;
    const hz = loz + dz * hit.t + hit.n[2] * 0.002;
    const rh = traceJs(grid, hx, hy, hz, rx, ry, rz, diag, false);
    acc.refl++;
    let rc;
    if (rh.hit) {
      const rm = MAT_RGB[clamp(rh.mat | 0, 0, 11)];
      const rl = 0.4 + 0.7 * Math.max(0, rh.n[0] * sun[0] + rh.n[1] * sun[1] + rh.n[2] * sun[2]);
      rc = [rm[0] * rl, rm[1] * rl, rm[2] * rl];
    } else {
      rc = skyRgbJs(rx, ry, rz, sun, exposure);
    }
    cr = cr * (1 - refl) + rc[0] * refl;
    cg = cg * (1 - refl) + rc[1] * refl;
    cb = cb * (1 - refl) + rc[2] * refl;
  }
  return [clamp(cr, 0, 1), clamp(cg, 0, 1), clamp(cb, 0, 1)];
}

// ------------------------------------------------------------ grid copy

function gridDims() {
  return GRID_PRESETS[state.cfg.gridPreset] || GRID_PRESETS.med;
}

function needsRebuild(api) {
  const g = state.grid;
  const p = playerPos(api);
  if (!p) return false;
  if (!g) return true;
  const cx = g.ox + g.w / 2;
  const cz = g.oz + g.d / 2;
  const cy = g.oy + g.h / 2;
  const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
  return Math.hypot(dx, dz) > 8 || Math.abs(dy) > 10;
}

function startGrid(api) {
  const p = playerPos(api);
  const cam = cameraOf(api);
  const c = cam ? cam.eye : (p ? [p.x, p.y + 1.62, p.z] : null);
  if (!c) return false;
  const d = gridDims();
  const ox = Math.floor(c[0] - d.w / 2);
  const oz = Math.floor(c[2] - d.d / 2);
  const oy = Math.floor(c[1] - d.h / 2);
  state.grid = {
    w: d.w, h: d.h, d: d.d, ox, oy, oz,
    occ: new Uint8Array(d.w * d.h * d.d),
    mats: new Uint8Array(d.w * d.h * d.d),
    queue: [],
    ready: false,
  };
  // Queue cell indices in a middle-out order so the copy is useful
  // long before it is complete. Simple stride order is fine here:
  // rows near the player height first.
  const total = d.w * d.h * d.d;
  const midY = Math.floor(d.h / 2);
  for (let ring = 0; ring <= midY; ring++) {
    for (const yy of ring === 0 ? [midY] : [midY - ring, midY + ring]) {
      if (yy < 0 || yy >= d.h) continue;
      for (let z = 0; z < d.d; z++) {
        for (let x = 0; x < d.w; x++) {
          state.grid.queue.push(((yy * d.d) + z) * d.w + x);
        }
      }
    }
  }
  if (!state.grid.queue.length && total > 0) state.grid.queue.push(0);
  resetAccum();
  return true;
}

function materialId(api, world, x, y, z, st) {
  const id = (st >> 4) | 0;
  if (id === 0) return 0;
  const name = nameAt(api, world, x, y, z, id);
  if (!name) {
    // No name available: treat any non-air block as stone-like.
    return 3;
  }
  let mat = state.matCache.get(name);
  if (mat === undefined) {
    mat = materialForNameJs(name);
    state.matCache.set(name, mat);
    warmMaterial(name);
  }
  return mat;
}

// Ask the Python planner about one new block name, once. Fire and
// forget: the JavaScript table already gave an answer.
function warmMaterial(name) {
  const py = state.pyMod;
  if (!py || typeof py.call !== 'function') return;
  if (state.pyWarmNames.has(name)) return;
  state.pyWarmNames.add(name);
  py.call('py_material', JSON.stringify({ name })).then((reply) => {
    const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
    if (data && Number.isInteger(data.id)) state.matCache.set(name, data.id);
  }).catch(() => {});
}

// Copy one slice of the queued cells. Returns true when complete.
function buildGridSlice(api, deadline) {
  const grid = state.grid;
  if (!grid) return true;
  const world = rawWorld(api);
  const gw = grid.w, gd = grid.d;
  let copied = 0;
  while (grid.queue.length && api.now() < deadline) {
    const i = grid.queue.pop();
    const ix = i % gw;
    const rest = (i / gw) | 0;
    const iz = rest % gd;
    const iy = (rest / gd) | 0;
    const wx = grid.ox + ix, wy = grid.oy + iy, wz = grid.oz + iz;
    const st = stateAt(world, wx, wy, wz);
    if ((st >> 4) !== 0) {
      grid.occ[i] = 1;
      grid.mats[i] = materialId(api, world, wx, wy, wz, st);
    } else {
      grid.occ[i] = 0;
      grid.mats[i] = 0;
    }
    copied++;
  }
  state.stats.gridCells = grid.occ.length - grid.queue.length;
  if (!grid.queue.length) {
    if (!grid.ready) {
      grid.ready = true;
      resetAccum();
    }
    return true;
  }
  return false;
}

// ------------------------------------------------------------ Python planner

async function refreshSun(api, force) {
  const now = api.now();
  if (!force && now - state.lastSunCheck < 400) return;
  state.lastSunCheck = now;
  const t = worldTimeOf(api);
  const py = state.pyMod;
  if (py && typeof py.call === 'function') {
    try {
      const reply = await py.call('py_sun', JSON.stringify({ worldTime: t }));
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.dir) && data.dir.length === 3) {
        const prev = state.sun.dir;
        const dot = prev[0] * data.dir[0] + prev[1] * data.dir[1] + prev[2] * data.dir[2];
        state.sun = { dir: data.dir, exposure: Number(data.exposure) || 1, name: data.name || '', angle: data.angle || 0 };
        state.sunSource = 'python';
        if (force || dot < 0.999) resetAccum();
        return;
      }
    } catch (e) {
      api.log('raytracer: Python sun failed, using JavaScript: ' + (e && e.message ? e.message : e));
    }
  }
  const prev = state.sun.dir;
  const next = sunForTimeJs(t);
  const dot = prev[0] * next.dir[0] + prev[1] * next.dir[1] + prev[2] * next.dir[2];
  state.sun = next;
  state.sunSource = 'js fallback';
  if (force || dot < 0.999) resetAccum();
}

async function refreshPlan(api) {
  const now = api.now();
  if (now - state.lastPlan < 1000) return;
  state.lastPlan = now;
  const py = state.pyMod;
  if (py && typeof py.call === 'function') {
    try {
      const p = playerPos(api);
      const reply = await py.call('py_plan', JSON.stringify({
        cam: p ? [p.x, p.y, p.z] : [0, 0, 0],
        grid: [gridDims().w, gridDims().h, gridDims().d],
        budgetMs: state.cfg.budgetMs,
        image: [state.imgW || state.cfg.imageW, imageH()],
      }));
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.bands) && data.bands.length) {
        state.planBands = data.bands;
        return;
      }
    } catch { /* keep the JavaScript bands */ }
  }
  state.planBands = planBandsJs(imageH(), state.cfg.budgetMs);
}

// ------------------------------------------------------------ tracing

function traceFlags() {
  let f = 0;
  if (state.cfg.shadows) f |= 1;
  if (state.cfg.reflections) f |= 2;
  return f;
}

// Trace rows until the deadline. Returns rays traced this call.
function traceRows(api, cam, deadline) {
  const grid = state.grid;
  if (!grid || !cam) return 0;
  ensureAccum();
  const W = state.imgW, H = state.imgH;
  const sun = state.sun.dir;
  const exposure = state.sun.exposure;
  const flags = traceFlags();
  const tanHalf = Math.tan((cam.fov * D2R) / 2);
  const aspect = W / H;
  let rays = 0;

  // Band order from the planner (Python or the JavaScript mirror):
  // walk one band at a time, top to bottom, then loop for the next
  // accumulation sample.
  const bands = state.planBands && state.planBands.length ? state.planBands : planBandsJs(H, state.cfg.budgetMs);

  while (api.now() < deadline) {
    const row = state.cursorRow;
    if (row >= H) {
      state.samples++;
      state.cursorRow = 0;
      state.bandCursor = 0;
      if (state.samples >= 24) break; // plenty accumulated; wait for a reset
      continue;
    }
    // Collect this row's rays.
    const raysArr = new Float32Array(W * 6);
    for (let x = 0; x < W; x++) {
      const jx = Math.random() - 0.5;
      const jy = Math.random() - 0.5;
      const nx = (((x + 0.5 + jx) / W) * 2 - 1) * tanHalf * aspect;
      const ny = (1 - (((row + 0.5 + jy) / H) * 2)) * tanHalf;
      let dx = cam.fwd[0] + cam.right[0] * nx + cam.up[0] * ny;
      let dy = cam.fwd[1] + cam.right[1] * nx + cam.up[1] * ny;
      let dz = cam.fwd[2] + cam.right[2] * nx + cam.up[2] * ny;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len; dy /= len; dz /= len;
      const o = x * 6;
      raysArr[o] = cam.eye[0];
      raysArr[o + 1] = cam.eye[1];
      raysArr[o + 2] = cam.eye[2];
      raysArr[o + 3] = dx;
      raysArr[o + 4] = dy;
      raysArr[o + 5] = dz;
    }
    const out = new Float32Array(W * 3);
    let rowStats = null;
    if (state.rustCore) {
      try {
        rowStats = traceRust(state.rustCore, grid, raysArr, W, sun, exposure, flags, out);
      } catch (e) {
        api.log('raytracer: Rust core failed, tracing in JavaScript: ' + (e && e.message ? e.message : e));
        state.rustCore = null;
        rowStats = null;
      }
    }
    if (!rowStats) {
      const acc = { hits: 0, shadowed: 0, refl: 0, misses: 0 };
      for (let x = 0; x < W; x++) {
        const o = x * 6;
        const lox = raysArr[o] - grid.ox;
        const loy = raysArr[o + 1] - grid.oy;
        const loz = raysArr[o + 2] - grid.oz;
        const c = shadeRayJs(grid, lox, loy, loz, raysArr[o + 3], raysArr[o + 4], raysArr[o + 5], sun, exposure, flags, acc);
        out[x * 3] = c[0];
        out[x * 3 + 1] = c[1];
        out[x * 3 + 2] = c[2];
      }
      rowStats = { hits: acc.hits, shadowed: acc.shadowed, refl: acc.refl, misses: acc.misses };
    }
    const base = row * W * 3;
    for (let i = 0; i < W * 3; i++) state.sums[base + i] += out[i];
    state.stats.hits += rowStats.hits;
    state.stats.shadowed += rowStats.shadowed;
    state.stats.refl += rowStats.refl;
    state.stats.misses += rowStats.misses;
    rays += W;
    state.cursorRow++;
    if (api.now() >= deadline) break;
  }
  state.stats.rays += rays;
  return rays;
}

function cameraMoved(cam) {
  if (!cam) return true;
  const last = state.lastCam;
  if (!last) return true;
  const d = Math.hypot(cam.eye[0] - last.x, cam.eye[1] - last.y, cam.eye[2] - last.z);
  const da = Math.abs(cam.yaw - last.yaw) + Math.abs(cam.pitch - last.pitch);
  return d > 0.35 || da > 0.75;
}

function rememberCam(cam) {
  if (!cam) return;
  state.lastCam = { x: cam.eye[0], y: cam.eye[1], z: cam.eye[2], yaw: cam.yaw, pitch: cam.pitch };
}

// ------------------------------------------------------------ picture

function colorParamsFor(r, g, b, a) {
  const p = new Float32Array(16);
  p[0] = r; p[1] = g; p[2] = b; p[3] = a;
  p[4] = 0; p[5] = 0; // no alpha test, no fog
  return p;
}

function uploadImage(device) {
  const W = state.imgW, H = state.imgH;
  if (!W || !state.sums) return;
  if (state.texDevice !== device || !state.tex) {
    if (state.tex && state.texDevice) {
      try { state.texDevice.destroyTexture(state.tex); } catch { /* gone */ }
    }
    if (state.quadMesh && state.texDevice) {
      try { state.texDevice.destroyMesh(state.quadMesh); } catch { /* gone */ }
    }
    if (state.borderMesh && state.texDevice) {
      try { state.texDevice.destroyMesh(state.borderMesh); } catch { /* gone */ }
    }
    state.tex = device.createTexture({ width: W, height: H, filter: 'linear', wrap: 'clamp' });
    state.texDevice = device;
    state.quadMesh = null;
    state.borderMesh = null;
  }
  const n = Math.max(1, state.samples + (state.cursorRow > 0 ? 1 : 0));
  const data = new Uint8Array(W * H * 4);
  // Top row first. The draw quad flips v on backends that sample
  // the first uploaded row at the bottom (see the header note).
  for (let i = 0; i < W * H; i++) {
    const o = i * 4;
    const s = i * 3;
    data[o] = clamp(state.sums[s] / n, 0, 1) * 255;
    data[o + 1] = clamp(state.sums[s + 1] / n, 0, 1) * 255;
    data[o + 2] = clamp(state.sums[s + 2] / n, 0, 1) * 255;
    data[o + 3] = 255;
  }
  device.updateTexture(state.tex, data);
}

// Clip-space quad points for a pixel rectangle, origin top-left.
// flipV swaps the texture rows (WebGL 2 backend only).
function pipQuad(x0, y0, x1, y1, devW, devH, flipV) {
  const nx0 = (x0 / devW) * 2 - 1;
  const nx1 = (x1 / devW) * 2 - 1;
  const nyTop = 1 - (y0 / devH) * 2;
  const nyBot = 1 - (y1 / devH) * 2;
  const vTop = flipV ? 1 : 0;
  const vBot = flipV ? 0 : 1;
  return new Float32Array([
    nx0, nyTop, 0, 0, vTop, 1, 1, 1, 1,
    nx0, nyBot, 0, 0, vBot, 1, 1, 1, 1,
    nx1, nyBot, 0, 1, vBot, 1, 1, 1, 1,
    nx1, nyTop, 0, 1, vTop, 1, 1, 1, 1,
  ]);
}

function borderQuad(x0, y0, x1, y1, devW, devH, r, g, b) {
  const nx0 = (x0 / devW) * 2 - 1;
  const nx1 = (x1 / devW) * 2 - 1;
  const nyTop = 1 - (y0 / devH) * 2;
  const nyBot = 1 - (y1 / devH) * 2;
  return new Float32Array([
    nx0, nyTop, 0, 0, 0, r, g, b, 1,
    nx0, nyBot, 0, 0, 1, r, g, b, 1,
    nx1, nyBot, 0, 1, 1, r, g, b, 1,
    nx1, nyTop, 0, 1, 0, r, g, b, 1,
  ]);
}

const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const PIP_STATE = { blend: 'none', depthTest: false, depthWrite: false, cull: false };

function makeDrawFn() {
  const draw = (device) => {
    if (!state.enabled || !state.cfg.pip || !state.inWorld || !state.sums) return;
    try {
      uploadImage(device);
    } catch { return; }
    if (!state.tex) return;
    const devW = device.width || 800;
    const devH = device.height || 600;
    const scale = clamp(devW / 1280, 0.6, 1.4);
    const pipW = Math.round(state.imgW * 1.6 * scale);
    const pipH = Math.round(pipW * state.imgH / Math.max(1, state.imgW));
    const margin = 10;
    const x1 = devW - margin, y1 = devH - margin;
    const x0 = x1 - pipW, y0 = y1 - pipH;
    const colorFmt = colorFormatOf(device);
    if (!state.quadMesh) {
      state.quadMesh = device.createMesh(colorFmt, new Float32Array(36), { quads: true, dynamic: true });
    }
    if (!state.borderMesh) {
      state.borderMesh = device.createMesh(colorFmt, new Float32Array(36), { quads: true, dynamic: true });
    }
    const flipV = !!device.rtOriginBottom;
    try { device.setGlobals({ view: IDENTITY, proj: IDENTITY, fogMode: 2 }); } catch { /* keep globals */ }
    // Dark border behind the picture.
    device.updateMesh(state.borderMesh, borderQuad(x0 - 3, y0 - 3, x1 + 3, y1 + 3, devW, devH, 0.05, 0.05, 0.06));
    device.draw({ mesh: state.borderMesh, pipeline: 'color', params: colorParamsFor(1, 1, 1, 1), state: PIP_STATE });
    // The traced picture itself.
    device.updateMesh(state.quadMesh, pipQuad(x0, y0, x1, y1, devW, devH, flipV));
    device.draw({ mesh: state.quadMesh, pipeline: 'color', textures: [state.tex], params: colorParamsFor(1, 1, 1, 1), state: PIP_STATE });
  };
  draw.active = () => !!(state.enabled && state.cfg.pip && state.inWorld);
  return draw;
}

function colorFormatOf(device) {
  try {
    const shared = state.api && state.api.shared && state.api.shared();
    if (shared && shared.FORMAT && shared.FORMAT.color) return shared.FORMAT.color;
    if (device && device.FORMAT && device.FORMAT.color) return device.FORMAT.color;
  } catch { /* shape below */ }
  return { name: 'color', stride: 9, attrs: [['pos', 3, 0], ['uv', 2, 3], ['col', 4, 5]] };
}

// ------------------------------------------------------------ work loop

// State for the background planner refreshes. The synchronous JS twin
// maths below run inline every tick, so a slow Python call can never
// stop the picture. Python results are applied when they land.
let sunBusy = false;
let planBusy = false;
let statsBusy = false;

function statsLineJs() {
  const s = state.stats;
  return s.rays + ' rays, ' + s.hits + ' hits, ' + s.ms.toFixed(1) + ' ms';
}

function refreshSunBg(api, force) {
  if (sunBusy) return;
  const now = api.now();
  if (!force && now - state.lastSunCheck < 400) return;
  // Apply the JS twin now; Python (when up) refreshes the very same
  // maths in the background and overwrites it when the reply lands.
  const t = worldTimeOf(api);
  const next = sunForTimeJs(t);
  const dot = state.sun.dir[0] * next.dir[0] + state.sun.dir[1] * next.dir[1] + state.sun.dir[2] * next.dir[2];
  state.sun = next;
  state.sunSource = 'js fallback';
  if (force || dot < 0.999) resetAccum();
  state.lastSunCheck = now;
  const py = state.pyMod;
  if (!py || typeof py.call !== 'function') return;
  sunBusy = true;
  py.call('py_sun', JSON.stringify({ worldTime: t })).then((reply) => {
    try {
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.dir) && data.dir.length === 3 && data.dir.every(Number.isFinite)) {
        state.sun = { dir: data.dir, exposure: Number(data.exposure) || 1, name: data.name || '', angle: data.angle || 0 };
        state.sunSource = 'python';
      }
    } catch { /* keep the JS answer */ }
  }).catch(() => {}).finally(() => { sunBusy = false; });
}

function refreshPlanBg(api) {
  if (planBusy) return;
  const now = api.now();
  if (now - state.lastPlan < 1000) return;
  state.lastPlan = now;
  state.planBands = planBandsJs(imageH(), state.cfg.budgetMs);
  const py = state.pyMod;
  if (!py || typeof py.call !== 'function') return;
  planBusy = true;
  const p = playerPos(api);
  py.call('py_plan', JSON.stringify({
    cam: p ? [p.x, p.y, p.z] : [0, 0, 0],
    grid: [gridDims().w, gridDims().h, gridDims().d],
    budgetMs: state.cfg.budgetMs,
    image: [state.imgW || state.cfg.imageW, imageH()],
  })).then((reply) => {
    try {
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.bands) && data.bands.length) state.planBands = data.bands;
    } catch { /* JS bands already set */ }
  }).catch(() => {}).finally(() => { planBusy = false; });
}

async function work(api) {
  if (!state.enabled || !state.inWorld) return;
  const t0 = api.now();
  const budget = clamp(Number(state.cfg.budgetMs) || 4, 1, 20);
  const deadline = t0 + budget;

  // Planner refreshes run in the background. The JS twins above keep
  // the picture moving even if Pyodide replies slowly.
  refreshSunBg(api, false);
  refreshPlanBg(api);

  if (needsRebuild(api)) startGrid(api);
  if (state.grid && !state.grid.ready) {
    const done = buildGridSlice(api, Math.min(deadline, api.now() + budget * 0.6));
    if (!done) {
      state.stats.ms = Math.round((api.now() - t0) * 10) / 10;
      return;
    }
  }

  const cam = cameraOf(api);
  if (!cam || !state.grid || !state.grid.ready) return;
  if (cameraMoved(cam)) {
    resetAccum();
    rememberCam(cam);
  }
  traceRows(api, cam, deadline);
  state.stats.ms = Math.round((api.now() - t0) * 10) / 10;

  // One Python status line for the debug screen, throttled, off the
  // critical path. The JS twin line is always available.
  state.stats.pyLine = statsLineJs();
  if (state.pyMod && typeof state.pyMod.call === 'function' && !statsBusy && api.now() - (state.lastPlan || 0) > 900) {
    statsBusy = true;
    state.pyMod.call('py_stats', JSON.stringify({
      rays: state.stats.rays, hits: state.stats.hits, ms: state.stats.ms,
    })).then((reply) => {
      try {
        const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
        if (data && typeof data.line === 'string') state.stats.pyLine = data.line;
      } catch { /* keep the JS line */ }
    }).catch(() => {}).finally(() => { statsBusy = false; });
  }
}

// ------------------------------------------------------------ screens

function refreshScreen(screen) {
  screen.buttons = [];
  screen.init();
}

class RtSettingsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
  }

  init() {
    const api = state.api;
    const cfg = state.cfg;
    const cx = this.width / 2, rowW = 240;
    let y = 28;
    const row = () => { const out = y; y += 24; return out; };

    this.buttons.push(new Slider(0, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Image width: ' + Math.round(88 + v * 264),
      clamp((cfg.imageW - 88) / 264, 0, 1),
      (v) => { cfg.imageW = Math.round(88 + v * 264); ensureAccum(); }));

    this.buttons.push(new Slider(1, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Frame budget: ' + Math.round(1 + v * 11) + ' ms',
      clamp((cfg.budgetMs - 1) / 11, 0, 1),
      (v) => { cfg.budgetMs = Math.round(1 + v * 11); }));

    this.buttons.push(new Button(2, cx - rowW / 2, row(), rowW, 20,
      () => 'Grid size: ' + cfg.gridPreset + ' (' + gridDims().w + 'x' + gridDims().h + 'x' + gridDims().d + ')',
      () => {
        cfg.gridPreset = cfg.gridPreset === 'small' ? 'med' : 'small';
        state.grid = null;
        api.chat('Raytracer grid: ' + cfg.gridPreset);
        refreshScreen(this);
      }));

    this.buttons.push(new Button(3, cx - rowW / 2, row(), rowW, 20,
      () => 'Shadows: ' + (cfg.shadows ? 'On' : 'Off'),
      () => { cfg.shadows = !cfg.shadows; resetAccum(); }));

    this.buttons.push(new Button(4, cx - rowW / 2, row(), rowW, 20,
      () => 'Reflections: ' + (cfg.reflections ? 'On' : 'Off'),
      () => { cfg.reflections = !cfg.reflections; resetAccum(); }));

    this.buttons.push(new Button(5, cx - rowW / 2, row(), rowW, 20,
      () => 'Picture view: ' + (cfg.pip ? 'On' : 'Off'),
      () => { cfg.pip = !cfg.pip; }));

    this.buttons.push(new Button(6, cx - rowW / 2, row(), rowW, 20,
      () => 'Raytracer: ' + (state.enabled ? 'On' : 'Off'),
      () => { setEnabled(api, !state.enabled); }));

    this.buttons.push(new Button(7, cx - rowW / 2, row(), rowW, 20, 'Rebuild grid now', () => {
      state.grid = null;
      api.chat('Raytracer: rebuilding grid');
    }));

    const saveY = y + 6;
    this.buttons.push(new Button(8, cx - rowW - 4, saveY, rowW / 2, 20, 'Save & close', () => {
      state.cfg.enabled = state.enabled;
      saveConfig(api);
      api.chat('Raytracer: settings saved');
      this.close();
    }));
    this.buttons.push(new Button(9, cx + 4, saveY, rowW / 2, 20, 'Cancel', () => this.close()));
  }

  renderContent(gui) {
    gui.textCentered('Raytracer settings', this.width / 2, 14, 0xffffa0, true);
    gui.textCentered('Software traced view, bottom right. /rt rebuild copies a fresh grid.', this.width / 2, this.height - 12, 0x808080, false);
  }
}

class RtDebugScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
  }

  init() {
    const cx = this.width / 2;
    this.buttons.push(new Button(0, cx - 100, this.height - 36, 200, 20, 'Close', () => this.close()));
  }

  renderContent(gui) {
    const s = state.stats;
    const grid = state.grid;
    const lines = [
      'Raytracer debug',
      '',
      'Enabled: ' + (state.enabled ? 'yes' : 'no') + ', picture: ' + (state.cfg.pip ? 'on' : 'off'),
      'Image: ' + state.imgW + 'x' + state.imgH + ', samples per pixel: ' + Math.max(1, state.samples),
      'Rays traced: ' + s.rays.toLocaleString(),
      'Hits: ' + s.hits.toLocaleString() + ', in shadow: ' + s.shadowed.toLocaleString(),
      'Reflections: ' + s.refl.toLocaleString() + ', sky misses: ' + s.misses.toLocaleString(),
      'Last frame work: ' + s.ms + ' ms (budget ' + state.cfg.budgetMs + ' ms)',
      'Grid: ' + (grid ? (grid.ready ? 'ready' : 'copying') + ' ' + s.gridCells + '/' + (grid.w * grid.h * grid.d) + ' cells at ' + grid.ox + ',' + grid.oy + ',' + grid.oz : 'none yet'),
      'Sun: ' + state.sun.name + ' exposure ' + Math.round(state.sun.exposure * 100) / 100 + ' (' + state.sunSource + ')',
      'Rust core: ' + (state.rustCore ? 'rust wasm v' + state.rustCore.version : 'js fallback'),
      'Python planner: ' + (state.pyMod ? 'python' : 'js fallback'),
      'Kotlin planner: source only (kotlin/RtPlan.kt)',
      state.stats.pyLine ? 'Python: ' + state.stats.pyLine : '',
      '',
      'Shadows: ' + (state.cfg.shadows ? 'on' : 'off') + ', reflections: ' + (state.cfg.reflections ? 'on' : 'off'),
      'Refreshes every frame. Press Close to exit.',
    ];
    let y = 28;
    for (const line of lines) {
      if (!line) continue;
      gui.text(line, 24, y, line === 'Raytracer debug' ? 0xffffa0 : 0xffffff, line === 'Raytracer debug');
      y += 11;
    }
  }
}

// ------------------------------------------------------------ commands

function setEnabled(api, on) {
  state.enabled = !!on;
  state.cfg.enabled = state.enabled;
  if (!state.enabled && state.inWorld) {
    // The draw function checks state.enabled and hides itself.
  }
  void api;
}

function handleChat(api, game, text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.toLowerCase().startsWith('/rt')) return false;
  const parts = trimmed.slice(3).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cmd = parts[0] || '';

  const openSettings = () => {
    try { api.openScreen('raytracer-settings'); }
    catch (e) { api.chat('Raytracer settings unavailable: ' + (e && e.message ? e.message : e)); }
  };

  if (cmd === '') { openSettings(); return true; }
  if (cmd === 'on' || cmd === 'enable') {
    setEnabled(api, true);
    api.chat('Raytracer: on. Rust ' + (state.rustCore ? 'rust wasm v' + state.rustCore.version : 'js fallback') + ', Python ' + (state.pyMod ? 'python' : 'js fallback') + '.');
    return true;
  }
  if (cmd === 'off' || cmd === 'disable') {
    setEnabled(api, false);
    api.chat('Raytracer: off. Picture hidden.');
    return true;
  }
  if (cmd === 'view') {
    const mode = parts[1] || '';
    if (mode === 'pip' || mode === 'on') { state.cfg.pip = true; api.chat('Raytracer picture: on'); }
    else if (mode === 'off') { state.cfg.pip = false; api.chat('Raytracer picture: off'); }
    else api.chat('Raytracer picture: ' + (state.cfg.pip ? 'on' : 'off') + '. Use /rt view pip or /rt view off.');
    return true;
  }
  if (cmd === 'rebuild' || cmd === 'clear') {
    state.grid = null;
    resetAccum();
    api.chat('Raytracer: grid will rebuild');
    return true;
  }
  if (cmd === 'stats') {
    const s = state.stats;
    api.chat('RT: ' + s.rays + ' rays, ' + s.hits + ' hits, ' + s.shadowed + ' shadowed, ' + s.ms + ' ms, Rust ' + (state.rustCore ? 'rust wasm v' + state.rustCore.version : 'js fallback') + ', Python ' + (state.pyMod ? 'python' : 'js fallback'));
    return true;
  }
  if (cmd === 'debug') {
    try { api.openScreen('raytracer-debug'); }
    catch (e) { api.chat('Raytracer debug unavailable: ' + (e && e.message ? e.message : e)); }
    return true;
  }
  if (cmd === 'help') {
    api.chat('RT commands: /rt  /rt on  /rt off  /rt view pip|off  /rt rebuild  /rt stats  /rt debug');
    return true;
  }
  api.chat('RT: unknown command "' + cmd + '". Try /rt help');
  return true;
}

// ------------------------------------------------------------ activate

function attachDraw(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { return; }
  if (!renderer || !Array.isArray(renderer.afterHand)) return;
  if (!renderer.afterHand.includes(state.drawFn)) renderer.afterHand.push(state.drawFn);
}

function detachDraw(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { return; }
  if (!renderer || !Array.isArray(renderer.afterHand)) return;
  const i = renderer.afterHand.indexOf(state.drawFn);
  if (i >= 0) renderer.afterHand.splice(i, 1);
}

function destroyDrawResources() {
  const device = state.texDevice;
  if (device) {
    if (state.tex) { try { device.destroyTexture(state.tex); } catch { /* gone */ } }
    if (state.quadMesh) { try { device.destroyMesh(state.quadMesh); } catch { /* gone */ } }
    if (state.borderMesh) { try { device.destroyMesh(state.borderMesh); } catch { /* gone */ } }
  }
  state.tex = null;
  state.texDevice = null;
  state.quadMesh = null;
  state.borderMesh = null;
}

export async function activate(api) {
  if (state.api) return 'already active';
  state.api = api;
  loadConfig(api);
  ensureAccum();
  state.drawFn = makeDrawFn();

  // Rust core (best effort; the JavaScript tracer is the fallback).
  try {
    const core = await startRust();
    if (core) {
      state.rustCore = core;
      api.log('raytracer: Rust core ready (v' + core.version + ')');
    } else {
      api.log('raytracer: Rust core unavailable, tracing in JavaScript');
    }
  } catch (e) {
    state.rustCore = null;
    api.log('raytracer: Rust core unavailable, tracing in JavaScript: ' + (e && e.message ? e.message : e));
  }

  // Python planner (best effort; JavaScript maths is the fallback).
  try {
    const loadPy = api.loadPythonModule || (typeof globalThis !== 'undefined' && globalThis.__mcLoadPythonModule) || null;
    let files = null;
    try { files = typeof api.packFiles === 'function' ? api.packFiles() : globalThis.__mcPackFiles || null; } catch { files = null; }
    if (typeof loadPy === 'function' && files && files.get('python/rt_plan.py')) {
      const src = new TextDecoder().decode(files.get('python/rt_plan.py'));
      const pack = await loadPy(src, files, null);
      if (pack && typeof pack.activate === 'function') { try { await pack.activate(api); } catch { /* helper without mc_activate stays usable */ } }
      state.pyMod = pack;
      api.log('raytracer: Python planner ready');
    }
  } catch (e) {
    state.pyMod = null;
    api.log('raytracer: Python planner unavailable, using JavaScript: ' + (e && e.message ? e.message : e));
  }

  api.registerScreen('raytracer-settings', (game, parent) => new RtSettingsScreen(game, parent));
  api.registerScreen('raytracer-debug', (game, parent) => new RtDebugScreen(game, parent));

  const off = (fn) => { if (typeof fn === 'function') state.offFns.push(fn); };

  let workBusy = false;
  const runWork = (a) => {
    if (workBusy) return;
    workBusy = true;
    work(a).then(() => { workBusy = false; }, () => { workBusy = false; });
  };
  off(api.onTick((a) => runWork(a)));
  off(api.onFrame(() => attachDraw(api)));
  off(api.onChat((a, g, text) => handleChat(a, g, text)));
  off(api.onWorldStart(() => {
    state.inWorld = true;
    state.grid = null;
    state.lastCam = null;
    resetAccum();
    attachDraw(api);
    api.chat('Raytracer loaded. Type /rt for settings.');
  }));
  off(api.onWorldStop(() => {
    state.inWorld = false;
    state.grid = null;
    state.lastCam = null;
    detachDraw(api);
    destroyDrawResources();
  }));

  api.chat('Raytracer ready. /rt opens settings, /rt stats shows counts.');
  return 'ok';
}

export function dispose(api) {
  const use = api || state.api;
  for (const fn of state.offFns.splice(0)) { try { fn(); } catch { /* gone */ } }
  if (use) detachDraw(use);
  destroyDrawResources();
  state.grid = null;
  state.rustCore = null;
  state.pyMod = null;
  state.inWorld = false;
  state.api = null;
}
