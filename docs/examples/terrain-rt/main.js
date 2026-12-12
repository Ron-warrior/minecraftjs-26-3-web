// Terrain RT — JavaScript glue and game side. One file, three live
// languages, one shared scene.
//
// Zip layout (manifest.json at the root):
//   manifest.json            this pack's name card
//   main.js                  this glue: api, screens, drawing, budgets
//   terrain_rt_core.wasm     Rust core: avg_top, in_band, cell_ao,
//                            the heightfield shadow march, trace_batch
//   python/terrain_plan.py   Python planner: plans BOTH the LOD cells
//                            (in view first) and the RT row bands, and
//                            owns the shared material table
//   kotlin/TerrainPlan.kt    Kotlin planner: source only, see the file
//
// THE ONE SHARED SCENE
// --------------------
// This pack is not two features glued together. It keeps ONE scene
// store, indexed by world column sector, in two resolutions:
//
//   near zone  a full 3D voxel grid around the camera (48x32x48 by
//              default). Exact blocks. Used for exact traced rays.
//   far zone   LOD heightfield cells — the rings past the chunk edge
//              (2 blocks/cell, then 4, then 8, scaled by render
//              distance) — one top height and one material per cell.
//
// Both views are rebuilt from the same source reads (chunk
// heightmaps plus block states) under ONE sector version stamp: when
// a sector changes, both resolutions rebuild, so the distance mesh
// and the traced picture can never disagree about the world.
//
// HOW THE TWO FEATURES FEED EACH OTHER
// ------------------------------------
//   1. LOD cells turn off inside the near zone: the voxel grid there
//      is exact, so the ring inner edge starts at the zone edge.
//   2. Every far cell's colour is shaded by the ray tracer's maths:
//      material albedo (from the shared Python table) times (sky
//      ambient + sun diffuse x visibility), where visibility is a
//      heightfield shadow ray marched in Rust over the very cell
//      tops the LOD builder just built, plus sky-visibility AO from
//      neighbour heights. Far mountains shadow far valleys in mesh.
//   3. The traced picture (a small window drawn over the game view)
//      traces the COMBINED scene: primary DDA in the near voxels; a
//      ray that leaves the grid continues against the far
//      heightfield columns, so distant LOD mountains appear in the
//      background and in reflections. One reflection bounce for
//      shiny materials (water, glass, ice) reflects into the same
//      combined scene. Shadow rays use the same scene.
//   4. One tick budget manager splits milliseconds between LOD cell
//      builds and RT image rows (a settings slider, 50/50 default).
//      One Python planner plans both jobs from the same camera pose.
//
// If Pyodide cannot load (offline, no CDN), the pack still works: the
// glue falls back to its own copy of the plan, the sun path and the
// material table, and says so in chat. If the Rust core fails to
// start, the glue falls back to the same maths in JavaScript — every
// Rust function has an identical JS twin (same rounding, same march
// order), so either engine produces the same picture row for row.
//
// Fog and the far plane stay the game's: the mod stretches both
// while it is on, and puts them back when it is off.
//
// Settings live in api.storage (mcjs.mod.terrain-rt.config).

// Screens and widgets come from the one shared core copy. The game
// rewrites this specifier to its own objects when the pack loads.
import { Screen, Button, Slider } from '__mc_shared__';

// ------------------------------------------------------------ config

const DEFAULTS = {
  enabled: true,
  debug: false,
  showPip: true,        // the traced picture window
  shadows: true,        // shadow rays in cells and in the picture
  bounces: 1,           // reflection bounces (0 or 1)
  budgetSplit: 50,      // percent of the tick budget for LOD builds
  buildBudgetMs: 6,     // per tick, main-thread work
  cellBudget: 40,       // LOD cells built per tick at most
  nearDist: 96,         // ring 1 starts here (scaled, see ringScale)
  midDist: 192,         // ring 2 starts here
  farDist: 384,         // ring 2 ends, ring 3 starts; ring 3 ends at farDist*2
  cellNear: 2,
  cellFar: 4,
  cellFarFar: 8,
  voxW: 48,             // near voxel zone size (blocks, X and Z)
  voxH: 32,             // near voxel zone height (blocks, Y)
  rtW: 96,              // traced picture width in pixels
  rtH: 64,              // traced picture height in pixels
  ambient: 0.35,        // sky ambient share for shards and traces
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const cellKey = (cx, cz) => (cx | 0) + ',' + (cz | 0);
const sectorKey = (sx, sz) => (sx | 0) + ',' + (sz | 0);

// Sun-facing shade per face for the LOD side walls: top, +x, -x, +z, -z.
const SHADE = [1.0, 0.72, 0.52, 0.85, 0.62];

// ------------------------------------------------------------ materials
// The shared table. Python owns the real copy (py_material); this is
// the identical fallback. Order matters: first match wins.

const MATERIAL_RULES = [
  [['lava'], [0xe8, 0x5a, 0x1e], 20, 100],
  [['water'], [0x1e, 0x6f, 0xd8], 85, 100],
  [['ice', 'packed_ice', 'blue_ice'], [0x9f, 0xc8, 0xe8], 60, 30],
  [['glass'], [0xc8, 0xe4, 0xf0], 70, 60],
  [['snow'], [0xe8, 0xe8, 0xe8], 10, 0],
  [['leaves', 'grass', 'moss', 'vine', 'fern', 'bush'], [0x6b, 0xca, 0x7f], 0, 0],
  [['sand', 'gravel'], [0xdb, 0xd7, 0xa5], 0, 0],
  [['dirt', 'mud', 'clay', 'podzol', 'mycelium'], [0x5d, 0x40, 0x28], 0, 0],
  [['log', 'wood', 'plank', 'bamboo'], [0x92, 0x5d, 0x36], 5, 0],
  [['metal', 'iron', 'gold', 'copper', 'diamond', 'emerald', 'netherite'], [0xc0, 0xc8, 0xd0], 50, 0],
  [['stone', 'cobble', 'brick', 'concrete', 'deepslate', 'nether', 'basalt',
    'granite', 'diorite', 'andesite', 'obsidian', 'ore', 'terracotta',
    'prismarine', 'quartz', 'purpur', 'end_stone'], [0x8a, 0x8d, 0x91], 5, 0],
];
const FALLBACK_MATERIAL = { rgb: [0x7c, 0xbd, 0x6b], reflect: 0, water: 0 };

function materialForName(name) {
  const n = String(name || '').toLowerCase();
  for (const [words, rgb, reflect, water] of MATERIAL_RULES) {
    for (const w of words) if (n.includes(w)) return { rgb: [...rgb], reflect, water };
  }
  return { ...FALLBACK_MATERIAL, rgb: [...FALLBACK_MATERIAL.rgb] };
}

//_async material lookup: Python when up, else the table above.
// The JS twin answers inline so a tick never waits on Pyodide;
// Python warms the cache in the background for next time.
const matCache = new Map();
const matWarm = new Set();
function warmMaterial(name) {
  const key = name || '';
  if (matWarm.has(key)) return;
  matWarm.add(key);
  const py = state.pyMod;
  if (!py || typeof py.call !== 'function') return;
  py.call('py_material', JSON.stringify({ name: key })).then((reply) => {
    try {
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.rgb) && data.rgb.length === 3) {
        matCache.set(key, { rgb: data.rgb, reflect: data.reflect | 0, water: data.water | 0 });
      }
    } catch { /* keep the JS answer */ }
  }).catch(() => {});
}
async function materialFor(name) {
  const key = name || '';
  if (!matCache.has(key)) {
    matCache.set(key, materialForName(key));
    warmMaterial(key);
  }
  return matCache.get(key);
}

// ------------------------------------------------------------ state

const state = {
  cfg: { ...DEFAULTS },
  api: null,
  enabled: true, // cfg.enabled plus the /terrainrt on|off switch
  drawFn: null,
  pipFn: null,
  offFns: [],
  rings: new Map(),
  stats: {
    cells: 0, tris: 0, chunks: 0, builds: 0, uploads: 0, ms: 0,
    rays: 0, samples: 0, shadowHits: 0, bouncesUsed: 0,
    lodMs: 0, rtMs: 0, pyLine: '', rust: null, py: null,
  },
  lastChunkKey: '',
  rustCore: null, // { exports, memory } once started
  pyMod: null, // python-host pack once started
  fogSaved: null, // {start,end} the game set before we stretched fog
  trisExact: 0,
  sun: [0.4, 0.8, 0.2],
  sunSource: 'js',
};

// The shared scene store. One sector stamp drives both resolutions.
const scene = {
  // near zone: origin (world coords of cell 0,0,0), dense arrays.
  vox: {
    ox: 0, oy: 0, oz: 0, w: 0, h: 0, d: 0,
    solid: null,  // Uint8Array w*h*d, 1 = opaque
    mat: null,    // Array of material objects (shared by reference)
    stamp: -1,
  },
  // far zone: one entry per built LOD cell, fed from the rings.
  field: new Map(), // "ring/gx,gz" -> {ring,x,z,cell,top,rgb,matName,mat}
  stamp: 0,         // bumped when any sector changes
  sectors: new Map(), // sectorKey -> stamp
};

function loadConfig(api) {
  const saved = api.storage.get('config', null);
  state.cfg = { ...DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  state.enabled = state.cfg.enabled !== false;
}

function saveConfig(api) {
  try { api.storage.set('config', state.cfg); } catch { /* storage unavailable */ }
}

// ------------------------------------------------------------ world access
// The api world helper throws when no world exists. These readers use
// the raw world object for the fast heightmap path, guarded at every
// step. The mod never changes world data; its only writes are
// renderer.fog / proj through the wrap below, restored on off.

function rawWorld(api) {
  try {
    const g = api.game();
    return (g && g.world) || null;
  } catch { return null; }
}

function chunkOf(world, cx, cz) {
  if (!world || typeof world.getChunk !== 'function') return null;
  try { return world.getChunk(cx, cz); } catch { return null; }
}

// Height of the highest opaque block in one column (chunk heightmap).
// Returns -1 when the chunk or column is missing or fully empty.
// The live legacy World chunk keeps its tops in heightMap. If a
// column ever arrives without one (26.3 Chunk263 has none), fall back
// to a short scan of the world states so the cell still gets a top.
function columnTop(world, chunk, wx, wz) {
  const lx = wx & 15, lz = wz & 15;
  if (chunk && chunk.heightMap) {
    const h = chunk.heightMap[(lz << 4) | lx];
    if (Number.isFinite(h) && h > 0) return h;
    if (Number.isFinite(h)) return h;
  }
  if (!world || typeof world.getState !== 'function') return -1;
  for (let y = 319; y >= -64; y--) {
    const st = stateAt(world, wx, y, wz);
    if ((st >> 4) !== 0) return y + 1;
  }
  return -1;
}

function stateAt(world, x, y, z) {
  if (!world || typeof world.getState !== 'function') return 0;
  try { return world.getState(x, y, z) | 0; } catch { return 0; }
}

function blockNameAt(api, world, x, y, z) {
  const id = stateAt(world, x, y, z) >> 4;
  const blocks = api && api.blocks;
  return (blocks && blocks[id] && blocks[id].name) || null;
}

function camPoint(api) {
  try {
    const p = api.player().pos;
    return { x: Math.floor(p[0]), z: Math.floor(p[2]), cx: Math.floor(p[0] / 16), cz: Math.floor(p[2] / 16) };
  } catch { return null; }
}

// Camera yaw and day fraction for the planner and the sun.
function camYawDay(api) {
  let yaw = 0, day = 0.25;
  try {
    const g = api.game();
    const pl = g && g.player;
    if (pl) yaw = pl.yaw || 0;
    const w = g && g.world;
    if (w && Number.isFinite(w.timeOfDay)) day = (((w.timeOfDay % 24000) + 24000) % 24000) / 24000;
  } catch { /* keep defaults */ }
  return { yaw, day };
}

// Sun direction (toward the sun). Python computes it (py_plan "sun");
// this is the identical JS twin. day 0.25 = sunrise, 0.5 = noon-ish.
function sunJs(day) {
  const angle = (((day - 0.25) % 1) + 1) % 1;
  const theta = angle * Math.PI * 2;
  const v = [Math.cos(theta), Math.sin(theta) * 0.85 + 0.12, 0.35];
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return v.map((c) => Math.round((c / len) * 1e6) / 1e6);
}

// ------------------------------------------------------------ pack files
// The host exposes this pack's zip entries while activate() runs:
// api.packFiles() (and the global __mcPackFiles). The glue reads the
// Rust bytes and the Python planner source out of it. When activate()
// runs again later (a test harness), the map is gone and both
// helpers fall back to plain JavaScript maths.
function apiFiles() {
  try {
    if (state.api && typeof state.api.packFiles === 'function') return state.api.packFiles();
  } catch { /* no api yet */ }
  return globalThis.__mcPackFiles || null;
}

// ------------------------------------------------------------ Rust core

function startRust() {
  const files = apiFiles();
  const wasmBytes = (files && [...files.keys()].map((k) => files.get(k)).find((b) => b && b.length >= 4 && b[0] === 0 && b[1] === 0x61 && b[2] === 0x73 && b[3] === 0x6d)) || globalThis.__mcWasmBytes;
  const imports = globalThis.__mcWasmImports;
  if (!wasmBytes) return Promise.reject(new Error('no wasm bytes in pack'));
  const usableImports = imports && imports.env ? imports : { env: { memory: new WebAssembly.Memory({ initial: 256 }) } };
  return WebAssembly.instantiate(wasmBytes, usableImports).then(({ instance }) => {
    const ex = instance.exports;
    if (!ex || typeof ex.avg_top !== 'function' || typeof ex.in_band !== 'function' ||
        typeof ex.alloc !== 'function' || typeof ex.shadow_heightfield !== 'function' ||
        typeof ex.trace_batch !== 'function') {
      throw new Error('terrain_rt_core.wasm lacks avg_top/in_band/alloc/shadow_heightfield/trace_batch exports');
    }
    return { exports: ex, memory: ex.memory || null, version: typeof ex.terrain_rt_version === 'function' ? ex.terrain_rt_version() : 0 };
  });
}

function rustAlloc(len) {
  const core = state.rustCore;
  if (!core || !core.memory) return 0;
  const ptr = core.exports.alloc(len);
  return ptr || 0;
}

function avgTopRust(tops) {
  const core = state.rustCore;
  if (!core || !core.memory) return null;
  const ptr = core.exports.alloc(tops.length);
  if (!ptr) return null;
  const mem = new Uint8Array(core.memory.buffer);
  if (ptr + tops.length * 4 > mem.length) return null;
  const intView = new Int32Array(core.memory.buffer, ptr, tops.length);
  intView.set(tops);
  return core.exports.avg_top(ptr, tops.length);
}

function avgTopJs(tops) {
  let sum = 0, n = 0;
  for (const v of tops) if (v >= 0) { sum += v; n++; }
  if (!n) return -1;
  return Math.floor((sum + Math.floor(n / 2)) / n);
}

function cellAoRust(hc, hn, hs, he, hw) {
  const core = state.rustCore;
  if (!core) return null;
  return core.exports.cell_ao(hc, hn, hs, he, hw, 24);
}

function cellAoJs(hc, hn, hs, he, hw) {
  let drop = 0;
  for (const h of [hn, hs, he, hw]) { const d = h - hc; if (d > 0) drop += d; }
  const cap = 24;
  if (drop > cap) drop = cap;
  return Math.max(0, Math.min(255, 255 - Math.floor(drop * 153 / cap)));
}

// Heightfield shadow (percent lit). Rust when up, else the JS twin —
// same fixed-step march over cell tops in the same order.
function shadowHeightfieldRust(tops, nx, nz, ox, oz, cell, x, y, z, sun, maxDist) {
  const core = state.rustCore;
  if (!core || !core.memory) return null;
  const n = nx * nz;
  const ptr = core.exports.alloc(n);
  if (!ptr) return null;
  const intView = new Int32Array(core.memory.buffer, ptr, n);
  intView.set(tops);
  return core.exports.shadow_heightfield(ptr, nx, nz, ox, oz, cell,
    Math.round(x), Math.round(y), Math.round(z),
    Math.round(sun[0] * 100), Math.round(sun[1] * 100), Math.round(sun[2] * 100), maxDist);
}

function shadowHeightfieldJs(tops, nx, nz, ox, oz, cell, x, y, z, sun, maxDist) {
  const sy = sun[1];
  if (sy <= 0.02) return 0;
  const dx = sun[0], dz = sun[2];
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-9) return 100;
  const len = Math.sqrt(len2);
  const ux = dx / len, uz = dz / len;
  const rise = sy / len;
  const maxd = maxDist > 0 ? maxDist : 512;
  const startY = y + 0.5;
  let lastCx = -Infinity, lastCz = -Infinity;
  for (let t = cell * 0.5; t <= maxd; t += cell * 0.5) {
    const px = x + ux * t, pz = z + uz * t, py = startY + rise * t;
    const cx = Math.floor((px - ox) / cell), cz = Math.floor((pz - oz) / cell);
    if (cx < 0 || cz < 0 || cx >= nx || cz >= nz) return 100;
    if (cx !== lastCx || cz !== lastCz) {
      lastCx = cx; lastCz = cz;
      const top = tops[cz * nx + cx];
      if (top >= 0 && py < top) return 0;
    }
  }
  return 100;
}

function shadowPercent(tops, nx, nz, ox, oz, cell, x, y, z, maxDist) {
  const r = shadowHeightfieldRust(tops, nx, nz, ox, oz, cell, x, y, z, state.sun, maxDist);
  if (r !== null && r !== undefined) return r;
  return shadowHeightfieldJs(tops, nx, nz, ox, oz, cell, x, y, z, state.sun, maxDist);
}

// ------------------------------------------------------------ rings
// Field cells grouped by ring. Ring distances scale with render
// distance; ring 1 now starts past the near voxel zone edge, because
// the zone is exact — LOD cells inside it would double-draw.

function ringScale(api) {
  const g = api && api.game ? api.game() : null;
  // Loaded chunks set the outer reach: renderDistance 32 would plan
  // rings out to 3072 blocks, past every loaded chunk, so all cells
  // wait forever in retry and the stats read zero. The fog wrap uses
  // the same count, so the far ring can never outrun the world map.
  let loaded = 0;
  try {
    const w = g && g.world;
    if (w) {
      if (typeof w.chunkCount === 'number' && Number.isFinite(w.chunkCount)) loaded = w.chunkCount;
      else if (w.chunks) loaded = w.chunks.size;
      else if (typeof w.getChunkCount === 'function') loaded = w.getChunkCount();
    }
  } catch { /* no world yet */ }
  if (loaded > 0 && Number.isFinite(loaded)) {
    const halfChunks = Math.max(1, Math.round(Math.sqrt(loaded) / 2));
    return clamp((halfChunks * 16) / 192, 0.5, 4);
  }
  const rd = g && g.settings && Number.isFinite(g.settings.renderDistance) ? g.settings.renderDistance : 8;
  return clamp(rd / 8, 0.5, 4);
}

function ringDefs(api) {
  const c = state.cfg;
  const s = ringScale(api);
  const d = (v) => Math.round(v * s);
  const zoneEdge = Math.max(16, Math.floor(Math.max(c.voxW, c.voxD || c.voxW) / 2));
  const nearInner = Math.max(d(c.nearDist), zoneEdge);
  return [
    { id: 'near', cell: c.cellNear, inner: nearInner, outer: Math.max(d(c.midDist), nearInner + c.cellNear) },
    { id: 'mid', cell: c.cellFar, inner: d(c.midDist), outer: Math.max(d(c.farDist), d(c.midDist) + c.cellFar) },
    { id: 'far', cell: c.cellFarFar, inner: d(c.farDist), outer: d(c.farDist * 2) },
  ];
}

function ringFor(key) {
  let r = state.rings.get(key);
  if (!r) {
    r = {
      id: key, cells: new Map(), seen: new Set(), retry: new Map(),
      queue: [], mesh: null, version: 0, builtStamp: -1, triCount: 0,
    };
    state.rings.set(key, r);
  }
  return r;
}

function clearRings(api) {
  let r = null;
  try { const g = api.game(); r = g && g.renderer; } catch { /* no game */ }
  for (const ring of state.rings.values()) {
    ring.cells.clear();
    ring.seen.clear();
    ring.retry.clear();
    ring.queue.length = 0;
    ring.version++;
    if (ring.mesh && r && r.device && typeof r.device.destroyMesh === 'function') {
      try { r.device.destroyMesh(ring.mesh); } catch { /* gone */ }
    }
    ring.mesh = null;
    ring.triCount = 0;
  }
  scene.field.clear();
  scene.stamp++;
  state.stats.cells = 0;
  state.stats.tris = 0;
  state.stats.uploads = 0;
  state.trisExact = 0;
}

function chunkCount(world) {
  if (!world || !world.chunks) return 0;
  try { return world.chunks.size; } catch { return 0; }
}

// Cells of one ring that still need building. A cell is queued only
// when every source chunk exists; otherwise it waits in retry.
function queueCells(api, world, ring, def, cells, now) {
  let queued = 0;
  for (const item of cells) {
    if (item.ring !== def.id) continue;
    const key = cellKey(item.x / item.cell, item.z / item.cell);
    if (ring.seen.has(key)) continue;
    ring.seen.add(key);
    let ok = true;
    const ccx = Math.floor(item.x / 16), ccz = Math.floor(item.z / 16);
    const ccx2 = Math.floor((item.x + item.cell - 1) / 16), ccz2 = Math.floor((item.z + item.cell - 1) / 16);
    for (let cxx = ccx; cxx <= ccx2 && ok; cxx++) {
      for (let czz = ccz; czz <= ccz2; czz++) {
        if (!chunkOf(world, cxx, czz)) { ok = false; break; }
      }
    }
    if (!ok) { ring.retry.set(key, now + 250); continue; }
    ring.queue.push({ gx: item.x, gz: item.z, cell: item.cell });
    queued++;
  }
  return queued;
}

// ------------------------------------------------------------ Python planner
// One plan call returns both jobs: ring cells ordered in-view first,
// and the RT row bands. JS fallback keeps the same ordering maths.

function inBandJs(x, z, cell, px, pz, inner, outer) {
  let dx = 0;
  if (px < x) dx = x - px;
  else if (px >= x + cell) dx = px - (x + cell) + 1;
  let dz = 0;
  if (pz < z) dz = z - pz;
  else if (pz >= z + cell) dz = pz - (z + cell) + 1;
  const d2 = dx * dx + dz * dz;
  return d2 >= inner * inner && d2 < outer * outer;
}

function yawScoreJs(x, z, cell, px, pz, yawDeg) {
  const yaw = yawDeg * Math.PI / 180;
  const fx = -Math.sin(yaw), fz = Math.cos(yaw);
  const cx = x + cell / 2 - px, cz = z + cell / 2 - pz;
  const len = Math.hypot(cx, cz);
  if (len < 1e-6) return 0;
  return (1 - (cx * fx + cz * fz) / len) / 2;
}

function planJs(defs, px, pz, yaw, rtRows, rtBand) {
  const cells = [];
  for (const def of defs) {
    const cell = def.cell;
    const gz0 = Math.floor((pz - def.outer) / cell) * cell;
    const gx0 = Math.floor((px - def.outer) / cell) * cell;
    const mine = [];
    for (let gz = gz0; gz < pz + def.outer; gz += cell) {
      for (let gx = gx0; gx < px + def.outer; gx += cell) {
        if (inBandJs(gx, gz, cell, px, pz, def.inner, def.outer)) {
          mine.push({ ring: def.id, x: gx, z: gz, cell, _score: yawScoreJs(gx, gz, cell, px, pz, yaw) });
        }
      }
    }
    mine.sort((a, b) => a._score - b._score);
    for (const c of mine) { delete c._score; cells.push(c); }
  }
  const rows = [];
  if (rtRows > 0 && rtBand > 0) {
    for (let y = 0; y < rtRows; y += rtBand) rows.push([y, Math.min(rtRows, y + rtBand)]);
  }
  return { cells, rows };
}

async function planBoth(api, defs, px, pz) {
  const { yaw, day } = camYawDay(api);
  const rtRows = state.cfg.rtH | 0;
  const rtBand = 8;
  // Inline JS plan first, so the tick never waits on a Python round
  // trip. The Python planner (same maths) refreshes the very same
  // plan in the background and its cells are used when they land.
  const jsPlan = planJs(defs, px, pz, yaw, rtRows, rtBand);
  state.stats.py = 'js fallback';
  state.sun = sunJs(day);
  state.sunSource = 'js';
  const py = state.pyMod;
  if (py && typeof py.call === 'function') {
    (async () => {
      try {
        const reply = await py.call('py_plan', JSON.stringify({
          cam: [px, pz], yaw, day, edge: 0,
          rings: defs.map((d) => ({ id: d.id, cell: d.cell, inner: d.inner, outer: d.outer })),
          rt_rows: rtRows, rt_band: rtBand,
        }));
        const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
        if (data && Array.isArray(data.cells)) {
          state.stats.py = 'python';
          if (Array.isArray(data.sun) && data.sun.length === 3) {
            state.sun = data.sun;
            state.sunSource = 'python';
          }
          // Queue only cells the JS pass has not already queued, so
          // the queue never holds duplicates from both planners.
          const queued = new Set();
          for (const ring of state.rings.values()) {
            for (const it of ring.queue) queued.add(it.gx + ',' + it.gz);
            for (const k of ring.seen) queued.add(k);
          }
          const world = rawWorld(api);
          const now = api.now();
          for (const def of defs) {
            const ring = ringFor(def.id);
            const fresh = data.cells.filter((c) => c.ring === def.id && !queued.has(c.x + ',' + c.z) && !ring.seen.has(cellKey(c.x / c.cell, c.z / c.cell)));
            queueCells(api, world, ring, def, fresh, now);
          }
          if (Array.isArray(data.rows) && data.rows.length) rt.bands = data.rows;
        }
      } catch { /* JS plan already queued */ }
    })();
  }
  return jsPlan;
}

// ------------------------------------------------------------ near zone
// The exact voxel view of the shared scene. Rebuilt when the camera
// crosses a sector (16-block sector = one chunk column square) or on
// demand, under the same tick budget as everything else.

function rebuildNearZone(api, world, cam) {
  const c = state.cfg;
  const w = clamp(c.voxW | 0 || 48, 16, 96);
  const d = w;
  const h = clamp(c.voxH | 0 || 32, 8, 64);
  const ox = cam.x - (w >> 1);
  const oz = cam.z - (d >> 1);
  let oy = cam.y !== undefined ? Math.floor(cam.y) - (h >> 1) : 64 - (h >> 1);
  if (!Number.isFinite(oy)) oy = 48;
  oy = clamp(oy, 0, 224);
  const solid = new Uint8Array(w * h * d);
  const mats = new Array(w * h * d).fill(null);
  for (let z = 0; z < d; z++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const wx = ox + x, wy = oy + y, wz = oz + z;
        const st = stateAt(world, wx, wy, wz);
        if ((st >> 4) !== 0) {
          const idx = x + w * (y + h * z);
          solid[idx] = 1;
          mats[idx] = blockNameAt(api, world, wx, wy, wz);
        }
      }
    }
  }
  scene.vox = { ox, oy, oz, w, h, d, solid, mat: mats, stamp: scene.stamp };
  return true;
}

// ------------------------------------------------------------ far cells
// Build one LOD cell from the shared reads, then shade it with the
// ray tracer's maths: albedo x (ambient + sun diffuse x shadow-vis),
// AO from neighbours. The cell writes into BOTH view stores: the
// ring mesh cells and scene.field (the tracer's far zone).

async function buildCell(api, world, gx, gz, cell, ringId) {
  const tops = [];
  const cxMid = gx + (cell >> 1), czMid = gz + (cell >> 1);
  for (let z = gz; z < gz + cell; z++) {
    for (let x = gx; x < gx + cell; x++) {
      const chunk = chunkOf(world, Math.floor(x / 16), Math.floor(z / 16));
      if (!chunk) return null;
      tops.push(columnTop(world, chunk, x, z));
    }
  }
  let top = -1;
  const fromRust = avgTopRust(tops);
  if (fromRust !== null && fromRust !== undefined) top = fromRust;
  else top = avgTopJs(tops);
  if (top < 0) return { top: -1, rgb: [0x7c, 0xbd, 0x6b], matName: null, mat: FALLBACK_MATERIAL };
  const name = blockNameAt(api, world, cxMid, Math.max(0, top - 1), czMid);
  const mat = await materialFor(name);
  return { top: Math.max(0, top), rgb: mat.rgb, matName: name, mat };
}

// Shade every built cell of one ring. Shadows march over the ring's
// own tops grid (the far heightfield), so a tall cell shades the
// cells on the sun's far side. Runs after a build pass, budgeted by
// the caller through the shared tick budget.
function shadeRingCells(api, ring, def) {
  const cells = [...ring.cells.entries()];
  if (!cells.length) return 0;
  // Build a local tops grid over this ring's bounds for the march.
  let minCx = Infinity, maxCx = -Infinity, minCz = Infinity, maxCz = -Infinity;
  for (const [key] of cells) {
    const [ccx, ccz] = key.split(',').map(Number);
    if (ccx < minCx) minCx = ccx;
    if (ccx > maxCx) maxCx = ccx;
    if (ccz < minCz) minCz = ccz;
    if (ccz > maxCz) maxCz = ccz;
  }
  const nx = maxCx - minCx + 1, nz = maxCz - minCz + 1;
  const tops = new Int32Array(nx * nz).fill(-1);
  for (const [key, cellData] of cells) {
    const [ccx, ccz] = key.split(',').map(Number);
    tops[(ccz - minCz) * nx + (ccx - minCx)] = cellData.top;
  }
  const ox = minCx * def.cell, oz = minCz * def.cell;
  const at = (ccx, ccz) => {
    if (ccx < minCx || ccz < minCz || ccx > maxCx || ccz > maxCz) return -1;
    return tops[(ccz - minCz) * nx + (ccx - minCx)];
  };
  let shaded = 0;
  for (const [key, cellData] of cells) {
    if (!cellData || cellData.top < 0) continue;
    const [ccx, ccz] = key.split(',').map(Number);
    const x0 = ccx * def.cell, z0 = ccz * def.cell;
    const cxMid = x0 + (def.cell >> 1), czMid = z0 + (def.cell >> 1);
    let vis = 1;
    if (state.cfg.shadows) {
      vis = shadowPercent(tops, nx, nz, ox, oz, def.cell, cxMid, cellData.top, czMid, 512) / 100;
      if (vis < 1) state.stats.shadowHits++;
    }
    const hn = at(ccx, ccz - 1), hs2 = at(ccx, ccz + 1), he = at(ccx + 1, ccz), hw = at(ccx - 1, ccz);
    const aoRaw = cellAoRust(cellData.top,
      hn < 0 ? cellData.top : hn, hs2 < 0 ? cellData.top : hs2,
      he < 0 ? cellData.top : he, hw < 0 ? cellData.top : hw);
    const ao = (aoRaw !== null && aoRaw !== undefined) ? aoRaw / 255 : cellAoJs(cellData.top,
      hn < 0 ? cellData.top : hn, hs2 < 0 ? cellData.top : hs2,
      he < 0 ? cellData.top : he, hw < 0 ? cellData.top : hw) / 255;
    // Sun diffuse on the top face (up normal) times visibility.
    const ndl = Math.max(0, state.sun[1]);
    const light = clamp(state.cfg.ambient + (1 - state.cfg.ambient) * ndl * vis, 0, 1.15) * ao;
    cellData.light = light;
    cellData.rgb = cellData.mat ? cellData.mat.rgb : cellData.rgb;
    // Mirror into the shared far zone the tracer reads.
    scene.field.set(ring.id + '/' + key, {
      ring: ring.id, x: x0, z: z0, cell: def.cell, top: cellData.top,
      rgb: cellData.rgb, matName: cellData.matName,
      mat: cellData.mat || materialForName(cellData.matName), light,
    });
    shaded++;
  }
  return shaded;
}

// ------------------------------------------------------------rt tracer core (JS twin)
// Identical maths to the Rust trace_batch: same DDA, same march
// order, same weights, same rounding. The glue prefers Rust and
// falls back here row for row.

function camBasis(api) {
  let eye = null, look = null, yaw = 0, pitch = 0, fov = 70;
  try {
    const g = api.game();
    if (g) {
      if (typeof g.eyePosition === 'function') eye = g.eyePosition();
      if (typeof g.lookVector === 'function') look = g.lookVector();
      const pl = g.player;
      if (pl) { yaw = pl.yaw || 0; pitch = pl.pitch || 0; }
      if (g.settings && Number.isFinite(g.settings.fov)) fov = g.settings.fov;
    }
  } catch { /* defaults below */ }
  if (!eye) {
    try {
      const p = api.player().pos;
      eye = [p[0], p[1] + 1.62, p[2]];
    } catch { eye = [0, 66, 0]; }
  }
  if (!look || !look.every(Number.isFinite)) {
    const yr = yaw * Math.PI / 180, pr = pitch * Math.PI / 180;
    look = [-Math.sin(yr) * Math.cos(pr), -Math.sin(pr), Math.cos(yr) * Math.cos(pr)];
  }
  const len = Math.hypot(look[0], look[1], look[2]) || 1;
  const fwd = [look[0] / len, look[1] / len, look[2] / len];
  let right = [fwd[2], 0, -fwd[0]];
  const rl = Math.hypot(right[0], right[1], right[2]);
  if (rl < 1e-6) right = [1, 0, 0]; else right = right.map((c) => c / rl);
  // up = right x fwd? keep right-handed gl view: up = fwd x right gives
  // a clean frame; the picture reads top-to-bottom either way.
  const up = [
    fwd[1] * right[2] - fwd[2] * right[1],
    fwd[2] * right[0] - fwd[0] * right[2],
    fwd[0] * right[1] - fwd[1] * right[0],
  ];
  return { eye, fwd, right, up, fov };
}

// Material index table for one trace batch. Index 0 is grass fallback.
function buildMaterialTable(api) {
  const table = new Map();
  const list = [];
  const intern = (mat) => {
    const key = mat.rgb.join(',') + '|' + mat.reflect + '|' + mat.water;
    if (table.has(key)) return table.get(key);
    const idx = list.length;
    table.set(key, idx);
    list.push(mat);
    return idx;
  };
  intern(FALLBACK_MATERIAL);
  // Near zone names first, then far cells.
  if (scene.vox.mat) {
    for (const name of scene.vox.mat) {
      if (name) intern(materialForName(name));
    }
  }
  for (const cellData of scene.field.values()) {
    intern(cellData.mat || materialForName(cellData.matName));
  }
  return { list, intern };
}

function matIndexOf(table, mat) {
  const key = mat.rgb.join(',') + '|' + mat.reflect + '|' + mat.water;
  return table.intern(mat);
}

// Upload the combined scene + rays to the Rust core and trace.
// Returns {rgb: Uint8Array(w*h*3), hits, shadowHits, bounces} or null.
function traceBatchRust(api, rays, w, hgt) {
  const core = state.rustCore;
  if (!core || !core.memory) return null;
  const vox = scene.vox;
  if (!vox.solid || !vox.w) return null;
  const table = buildMaterialTable(api);
  const mats = table.list;

  // Far field arrays: group cells by (cell size) into one grid per
  // size is overkill; the Rust field takes one cell size. Use the
  // MID ring cell size as the tracer field resolution and resample:
  // cells finer than that are already exact in the near zone; cells
  // coarser roll up. Simpler and honest: the tracer field is built
  // from the mid ring only, per its plan. (Documented in README.)
  const field = buildTracerField();
  const fnx = field.nx, fnz = field.nz, fcell = field.cell;
  const fox = field.ox, foz = field.oz;

  const voxCount = vox.w * vox.h * vox.d;
  const fieldCount = Math.max(0, fnx * fnz);
  const rayCount = rays.length / 6;
  const matOff = 2048 + voxCount * 2 + fieldCount * 2 + rayCount * 6;
  const outOff = matOff + mats.length * 6;
  const statsOff = outOff + rayCount * 4;
  const totalLen = statsOff + 4;
  if (totalLen > 262144) return null;

  const ptr = core.exports.alloc(Math.max(totalLen, 48));
  if (!ptr) return null;
  // alloc returns a BYTE offset into the module memory. Grow the
  // module memory first if a large batch needs more room.
  {
    const needBytes = ptr + totalLen * 4;
    const curBytes = core.memory.buffer.byteLength;
    if (needBytes > curBytes) {
      const needPages = Math.ceil(needBytes / 65536);
      try { core.memory.grow(needPages - Math.floor(curBytes / 65536)); } catch { return null; }
    }
  }
  const mem = new Int32Array(core.memory.buffer);
  if (!mem || ptr / 4 + totalLen > mem.length) return null;
  const run = mem.subarray(ptr / 4, ptr / 4 + totalLen);
  run.fill(0);

  const solidOff = 2048;
  const vmatOff = solidOff + voxCount;
  const ftopOff = vmatOff + voxCount;
  const fmatOff = ftopOff + fieldCount;
  const raysOff = fmatOff + fieldCount;

  // Voxel arrays.
  const voxMatIdx = new Int32Array(voxCount);
  for (let i = 0; i < voxCount; i++) {
    run[solidOff + i] = vox.solid[i] ? 1 : 0;
    const name = vox.mat[i];
    voxMatIdx[i] = name ? matIndexOf(table, materialForName(name)) : 0;
    run[vmatOff + i] = voxMatIdx[i];
  }
  // Field arrays. field.mats holds material objects; intern each
  // through the same table so indices agree with the material block.
  for (let i = 0; i < fieldCount; i++) {
    run[ftopOff + i] = field.tops[i];
    const fm = field.mats[i];
    run[fmatOff + i] = fm ? matIndexOf(table, fm) : 0;
  }
  // Rays (f32 bit patterns).
  const fview = new Float32Array(core.memory.buffer, ptr, totalLen);
  for (let i = 0; i < rayCount * 6; i++) fview[raysOff + i] = rays[i];
  // Materials.
  for (let m = 0; m < mats.length; m++) {
    const base = matOff + m * 6;
    const [r, g, b] = mats[m].rgb;
    run[base] = ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
    run[base + 1] = mats[m].reflect | 0;
    run[base + 2] = mats[m].water | 0;
  }
  // Header (48 i32) — must match the Rust layout comment.
  const hdr = (i, v) => { run[i] = v | 0; };
  hdr(0, vox.w); hdr(1, vox.h); hdr(2, vox.d);
  hdr(3, vox.ox); hdr(4, vox.oy); hdr(5, vox.oz);
  hdr(6, solidOff); hdr(7, vmatOff);
  hdr(8, fnx); hdr(9, fnz); hdr(10, fox); hdr(11, foz);
  hdr(12, fcell); hdr(13, ftopOff); hdr(14, fmatOff);
  hdr(15, rayCount);
  hdr(16, Math.round(768 * 100));
  hdr(17, Math.round(state.sun[0] * 100));
  hdr(18, Math.round(state.sun[1] * 100));
  hdr(19, Math.round(state.sun[2] * 100));
  hdr(20, 120); hdr(21, 170); hdr(22, 230);
  hdr(23, Math.round(state.cfg.ambient * 100));
  hdr(24, state.cfg.bounces | 0);
  hdr(25, state.cfg.shadows ? 1 : 0);
  hdr(26, outOff); hdr(27, statsOff);
  hdr(28, 2); // fog density x1000: gentle
  hdr(29, 512);

  const done = core.exports.trace_batch(ptr, totalLen);
  if (!done) return null;
  const rgb = new Uint8Array(rayCount * 3);
  const outView = new Int32Array(core.memory.buffer, ptr + outOff * 4, rayCount * 4);
  for (let i = 0; i < rayCount; i++) {
    rgb[i * 3] = clamp(outView[i * 4], 0, 255);
    rgb[i * 3 + 1] = clamp(outView[i * 4 + 1], 0, 255);
    rgb[i * 3 + 2] = clamp(outView[i * 4 + 2], 0, 255);
  }
  const st = new Int32Array(core.memory.buffer, ptr + statsOff * 4, 4);
  return { rgb, hits: st[1], shadowHits: st[2], bounces: st[3], table };
}

// The tracer's far field: mid-ring cells on one regular grid.
let tracerFieldCache = null;
function buildTracerField() {
  const mid = state.rings.get('mid');
  let cell = state.cfg.cellFar || 4;
  let ox = 0, oz = 0, nx = 0, nz = 0;
  const topsMap = new Map();
  const matMap = new Map();
  if (mid) {
    for (const [key, cellData] of mid.cells.entries()) {
      if (!cellData || cellData.top < 0) continue;
      const [ccx, ccz] = key.split(',').map(Number);
      topsMap.set(ccx + ',' + ccz, cellData.top);
      matMap.set(ccx + ',' + ccz, cellData.mat || materialForName(cellData.matName));
    }
    if (topsMap.size) {
      let minCx = Infinity, maxCx = -Infinity, minCz = Infinity, maxCz = -Infinity;
      for (const key of topsMap.keys()) {
        const [a, b] = key.split(',').map(Number);
        if (a < minCx) minCx = a;
        if (a > maxCx) maxCx = a;
        if (b < minCz) minCz = b;
        if (b > maxCz) maxCz = b;
      }
      ox = minCx * cell; oz = minCz * cell;
      nx = maxCx - minCx + 1; nz = maxCz - minCz + 1;
    }
  }
  const tops = new Int32Array(Math.max(0, nx * nz)).fill(-1);
  const mats = new Array(Math.max(0, nx * nz)).fill(0);
  for (const [key, top] of topsMap.entries()) {
    const [ccx, ccz] = key.split(',').map(Number);
    const ix = ccx - Math.round(ox / cell);
    const iz = ccz - Math.round(oz / cell);
    const i2 = iz * nx + ix;
    tops[i2] = top;
    mats[i2] = matMap.get(key);
  }
  tracerFieldCache = { nx, nz, ox, oz, cell, tops, mats };
  return tracerFieldCache;
}

// JS twin of trace_batch: same DDA, same weights, same rounding.
function traceBatchJs(api, rays) {
  const vox = scene.vox;
  const field = buildTracerField();
  const rayCount = rays.length / 6;
  const rgb = new Uint8Array(rayCount * 3);
  let hits = 0, shadowHits = 0, bouncesUsed = 0;
  const sun = state.sun;
  const sky = [120, 170, 230];
  const ambient = state.cfg.ambient;
  const bounces = state.cfg.bounces | 0;
  const shadowsOn = !!state.cfg.shadows;

  const fieldTopAt = (wx, wz) => {
    if (!field.nx) return -1;
    const cx = Math.floor((wx - field.ox) / field.cell);
    const cz = Math.floor((wz - field.oz) / field.cell);
    if (cx < 0 || cz < 0 || cx >= field.nx || cz >= field.nz) return -1;
    return field.tops[cz * field.nx + cx];
  };
  const fieldMatAt = (wx, wz) => {
    if (!field.nx) return FALLBACK_MATERIAL;
    const cx = Math.floor((wx - field.ox) / field.cell);
    const cz = Math.floor((wz - field.oz) / field.cell);
    if (cx < 0 || cz < 0 || cx >= field.nx || cz >= field.nz) return FALLBACK_MATERIAL;
    return field.mats[cz * field.nx + cx] || FALLBACK_MATERIAL;
  };

  const voxSolidAt = (x, y, z) => {
    if (!vox.solid) return false;
    if (x < 0 || y < 0 || z < 0 || x >= vox.w || y >= vox.h || z >= vox.d) return false;
    return vox.solid[x + vox.w * (y + vox.h * z)] === 1;
  };
  const voxNameAt = (x, y, z) => vox.mat[x + vox.w * (y + vox.h * z)];

  const shade = (mat, n, px, py, pz, inField) => {
    const ndl = Math.max(0, n[0] * sun[0] + n[1] * sun[1] + n[2] * sun[2]);
    let vis = 1;
    if (shadowsOn && ndl > 0) {
      if (inField) {
        vis = shadowHeightfieldJs(field.tops, field.nx, field.nz, field.ox, field.oz, field.cell, px, py, pz, sun, 512) / 100;
      } else {
        // Near voxel shadow march (half-block steps), then field.
        let blocked = false;
        const hx = px + n[0] * 0.01, hy = py + n[1] * 0.01, hz = pz + n[2] * 0.01;
        for (let t = 0.5; t <= 96; t += 0.5) {
          const sx = Math.floor(hx + sun[0] * t) - vox.ox;
          const sy = Math.floor(hy + sun[1] * t) - vox.oy;
          const sz = Math.floor(hz + sun[2] * t) - vox.oz;
          if (sx < 0 || sy < 0 || sz < 0 || sx >= vox.w || sy >= vox.h || sz >= vox.d) break;
          if (voxSolidAt(sx, sy, sz)) { blocked = true; break; }
        }
        vis = blocked ? 0 :
          shadowHeightfieldJs(field.tops, field.nx, field.nz, field.ox, field.oz, field.cell, px, py, pz, sun, 512) / 100;
      }
      if (vis < 1) shadowHits++;
    }
    const light = ambient + (1 - ambient) * ndl * vis;
    return [mat.rgb[0] * light, mat.rgb[1] * light, mat.rgb[2] * light];
  };

  for (let ri = 0; ri < rayCount; ri++) {
    let o = [rays[ri * 6], rays[ri * 6 + 1], rays[ri * 6 + 2]];
    let d = [rays[ri * 6 + 3], rays[ri * 6 + 4], rays[ri * 6 + 5]];
    let throughput = 1;
    let col = [0, 0, 0];
    let hitDist = -1;
    let bounced = 0;
    let guard = 0;
    while (guard++ < 8) {
      // Near DDA.
      let hitT = -1, hitN = null, hitMat = null;
      if (vox.solid && vox.w) {
        let cell = [
          Math.floor(o[0]) - vox.ox,
          Math.floor(o[1]) - vox.oy,
          Math.floor(o[2]) - vox.oz,
        ];
        const step = [d[0] > 0 ? 1 : d[0] < 0 ? -1 : 0, d[1] > 0 ? 1 : d[1] < 0 ? -1 : 0, d[2] > 0 ? 1 : d[2] < 0 ? -1 : 0];
        const origin = [o[0] - vox.ox, o[1] - vox.oy, o[2] - vox.oz];
        const tDelta = step.map((s, a) => s !== 0 ? Math.abs(1 / d[a]) : Infinity);
        const tMax = step.map((s, a) => {
          if (s === 0) return Infinity;
          const frac = origin[a] - Math.floor(origin[a]);
          const dist = s > 0 ? 1 - frac : frac;
          return dist * tDelta[a];
        });
        if (voxSolidAt(cell[0], cell[1], cell[2])) {
          hitT = 0; hitN = [0, 1, 0]; hitMat = materialForName(voxNameAt(cell[0], cell[1], cell[2]));
        }
        let t = 0, steps = 0;
        while (hitT < 0 && steps < 512) {
          let a = 0;
          if (tMax[1] < tMax[a]) a = 1;
          if (tMax[2] < tMax[a]) a = 2;
          if (!Number.isFinite(tMax[a])) break;
          t = tMax[a];
          tMax[a] += tDelta[a];
          cell[a] += step[a];
          steps++;
          if (t > 768) break;
          if (cell[0] < -vox.w || cell[0] > 2 * vox.w || cell[1] < -vox.h || cell[1] > 2 * vox.h || cell[2] < -vox.d || cell[2] > 2 * vox.d) break;
          if (voxSolidAt(cell[0], cell[1], cell[2])) {
            hitT = t;
            hitN = [0, 0, 0];
            hitN[a] = -step[a];
            hitMat = materialForName(voxNameAt(cell[0], cell[1], cell[2]));
          }
        }
      }
      if (hitT >= 0) {
        const px = o[0] + d[0] * hitT, py = o[1] + d[1] * hitT, pz = o[2] + d[2] * hitT;
        const s = shade(hitMat, hitN, px, py, pz, false);
        col = [col[0] + throughput * s[0], col[1] + throughput * s[1], col[2] + throughput * s[2]];
        if (bounced === 0) hitDist = Math.round(hitT * 1000);
        if (bounced < bounces && hitMat.reflect > 1) {
          const dot = d[0] * hitN[0] + d[1] * hitN[1] + d[2] * hitN[2];
          o = [px + hitN[0] * 0.02, py + hitN[1] * 0.02, pz + hitN[2] * 0.02];
          d = [d[0] - 2 * dot * hitN[0], d[1] - 2 * dot * hitN[1], d[2] - 2 * dot * hitN[2]];
          throughput *= hitMat.reflect / 100;
          bounced++; bouncesUsed++;
          continue;
        }
        break;
      }
      // Far heightfield continuation: march columns, slab-test boxes.
      let bestT = -1, bestMat = null;
      if (field.nx > 0 && field.nz > 0) {
        let cx = Math.floor((o[0] - field.ox) / field.cell);
        let cz = Math.floor((o[2] - field.oz) / field.cell);
        const stepx = d[0] > 0 ? 1 : d[0] < 0 ? -1 : 0;
        const stepz = d[2] > 0 ? 1 : d[2] < 0 ? -1 : 0;
        const tdx = stepx !== 0 ? Math.abs(field.cell / d[0]) : Infinity;
        const tdz = stepz !== 0 ? Math.abs(field.cell / d[2]) : Infinity;
        let tmx = Infinity, tmz = Infinity;
        if (stepx !== 0) {
          const edge = stepx > 0 ? field.ox + (cx + 1) * field.cell : field.ox + cx * field.cell;
          tmx = (edge - o[0]) / d[0];
        }
        if (stepz !== 0) {
          const edge = stepz > 0 ? field.oz + (cz + 1) * field.cell : field.oz + cz * field.cell;
          tmz = (edge - o[2]) / d[2];
        }
        let g2 = 0;
        const gmax = field.nx * field.nz + 4;
        while (g2++ < gmax) {
          if (cx >= 0 && cz >= 0 && cx < field.nx && cz < field.nz) {
            const top = field.tops[cz * field.nx + cx];
            if (top >= 0) {
              const x0 = field.ox + cx * field.cell, z0 = field.oz + cz * field.cell;
              const tHit = slabBox(o, d, x0, top, z0, x0 + field.cell, z0 + field.cell, 768);
              if (tHit > 0.001) {
                bestT = tHit;
                bestMat = field.mats[cz * field.nx + cx] || FALLBACK_MATERIAL;
                break;
              }
            }
          }
          if (tmx < tmz) { cx += stepx; tmx += tdx; } else { cz += stepz; tmz += tdz; }
          if (stepx === 0 && stepz === 0) break;
          if ((stepx > 0 && cx >= field.nx) || (stepx < 0 && cx < 0) ||
              (stepz > 0 && cz >= field.nz) || (stepz < 0 && cz < 0)) {
            if (tmx > 768 && tmz > 768) break;
            if (g2 > gmax - 2) break;
          }
        }
      }
      if (bestT >= 0) {
        const px = o[0] + d[0] * bestT, py = o[1] + d[1] * bestT, pz = o[2] + d[2] * bestT;
        let n;
        if (d[1] < 0 && Math.abs(d[1]) >= Math.abs(d[0]) && Math.abs(d[1]) >= Math.abs(d[2])) n = [0, 1, 0];
        else if (Math.abs(d[0]) >= Math.abs(d[2])) n = [d[0] > 0 ? -1 : 1, 0, 0];
        else n = [0, 0, d[2] > 0 ? -1 : 1];
        if (d[1] >= 0 && Math.abs(d[1]) >= Math.abs(d[0]) && Math.abs(d[1]) >= Math.abs(d[2])) n = [0, -1, 0];
        const s = shade(bestMat, n, px, py, pz, true);
        col = [col[0] + throughput * s[0], col[1] + throughput * s[1], col[2] + throughput * s[2]];
        if (bounced === 0) hitDist = Math.round(bestT * 1000);
        if (bounced < bounces && bestMat.reflect > 1) {
          const dot = d[0] * n[0] + d[1] * n[1] + d[2] * n[2];
          o = [px + n[0] * 0.02, py + n[1] * 0.02, pz + n[2] * 0.02];
          d = [d[0] - 2 * dot * n[0], d[1] - 2 * dot * n[1], d[2] - 2 * dot * n[2]];
          throughput *= bestMat.reflect / 100;
          bounced++; bouncesUsed++;
          continue;
        }
        break;
      }
      col = [col[0] + throughput * sky[0], col[1] + throughput * sky[1], col[2] + throughput * sky[2]];
      break;
    }
    // Distance fog, primary hits only (same blend as Rust).
    if (bounced === 0 && hitDist >= 0) {
      const dist = hitDist / 1000;
      const f = 1 - Math.exp(-0.002 * dist);
      col = [col[0] * (1 - f) + sky[0] * f, col[1] * (1 - f) + sky[1] * f, col[2] * (1 - f) + sky[2] * f];
    }
    rgb[ri * 3] = clamp(Math.round(col[0]), 0, 255);
    rgb[ri * 3 + 1] = clamp(Math.round(col[1]), 0, 255);
    rgb[ri * 3 + 2] = clamp(Math.round(col[2]), 0, 255);
    if (hitDist >= 0) hits++;
  }
  return { rgb, hits, shadowHits, bounces: bouncesUsed };
}

function slabBox(o, d, x0, yTop, z0, x1, z1, maxT) {
  let tmin = 0, tmax = maxT;
  const slab = (oo, dd, lo, hi) => {
    if (Math.abs(dd) < 1e-8) return oo >= lo && oo <= hi;
    let t1 = (lo - oo) / dd, t2 = (hi - oo) / dd;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    return tmax >= tmin;
  };
  if (!slab(o[0], d[0], x0, x1)) return -1;
  if (!slab(o[2], d[2], z0, z1)) return -1;
  if (!slab(o[1], d[1], -1024, yTop)) return -1;
  return tmin;
}

// ------------------------------------------------------------ PiP image
// The traced picture accumulates one row band per budget slice into
// a small texture. Rows are traced from the live camera each frame
// the budget allows; the texture is uploaded when a band completes.

const rt = {
  w: 0, h: 0, tex: null, data: null, doneRows: new Set(),
  mesh: null, meshKey: '', band: 0, bands: [],
  lastCamKey: '',
};

function rtReset() {
  rt.doneRows.clear();
  rt.band = 0;
  rt.lastCamKey = '';
  if (rt.data) rt.data.fill(0);
}

function rtEnsureTexture(device) {
  const w = state.cfg.rtW | 0 || 96;
  const h = state.cfg.rtH | 0 || 64;
  if (rt.tex && rt.w === w && rt.h === h) return true;
  if (rt.tex && typeof device.destroyTexture === 'function') {
    try { device.destroyTexture(rt.tex); } catch { /* gone */ }
  }
  rt.tex = device.createTexture({ width: w, height: h, filter: 'linear', wrap: 'clamp' });
  rt.w = w; rt.h = h;
  rt.data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rt.data[i * 4] = 120; rt.data[i * 4 + 1] = 170; rt.data[i * 4 + 2] = 230; rt.data[i * 4 + 3] = 255;
  }
  rtReset();
  return true;
}

function rtTraceBand(api, bandRows, budgetEnd) {
  const { eye, fwd, right, up, fov } = camBasis(api);
  const w = rt.w, h = rt.h;
  if (!w || !h) return 0;
  const halfTan = Math.tan((fov * Math.PI / 180) / 2);
  const aspect = w / h;
  const rays = [];
  for (let y = bandRows[0]; y < bandRows[1]; y++) {
    for (let x = 0; x < w; x++) {
      const ndcX = ((x + 0.5) / w) * 2 - 1;
      const ndcY = 1 - ((y + 0.5) / h) * 2;
      const d = [
        fwd[0] + right[0] * ndcX * halfTan * aspect + up[0] * ndcY * halfTan,
        fwd[1] + right[1] * ndcX * halfTan * aspect + up[1] * ndcY * halfTan,
        fwd[2] + right[2] * ndcX * halfTan * aspect + up[2] * ndcY * halfTan,
      ];
      const len = Math.hypot(d[0], d[1], d[2]) || 1;
      rays.push(eye[0], eye[1], eye[2], d[0] / len, d[1] / len, d[2] / len);
    }
  }
  const t0 = api.now();
  let result = traceBatchRust(api, rays, w, h);
  if (!result) result = traceBatchJs(api, rays);
  const rtMs = Math.round((api.now() - t0) * 10) / 10;
  if (!result) return 0;
  const rgb = result.rgb;
  const rowsDone = bandRows[1] - bandRows[0];
  for (let i = 0; i < rowsDone * w; i++) {
    rt.data[(bandRows[0] * w + i) * 4] = rgb[i * 3];
    rt.data[(bandRows[0] * w + i) * 4 + 1] = rgb[i * 3 + 1];
    rt.data[(bandRows[0] * w + i) * 4 + 2] = rgb[i * 3 + 2];
    rt.data[(bandRows[0] * w + i) * 4 + 3] = 255;
  }
  rt.doneRows.add(bandRows[0] + '-' + bandRows[1]);
  state.stats.rays += rays.length / 6;
  state.stats.samples += rays.length / 6;
  state.stats.shadowHits += result.shadowHits | 0;
  state.stats.bouncesUsed += result.bounces | 0;
  state.stats.rtMs = rtMs;
  return rowsDone;
}

function rtUpload(api, device) {
  if (!rt.tex || !rt.data) return;
  if (typeof device.updateTexture === 'function') {
    try { device.updateTexture(rt.tex, rt.data, 0, 0, rt.w, rt.h); } catch { /* device changed */ }
  }
}

// The PiP quad: clip-space corners, drawn after the hand with no
// depth, like a small window in the corner of the view.
function makePipFn(api) {
  const fn = (device) => {
    if (!state.enabled || !state.cfg.showPip) return;
    if (!rt.tex) return;
    try {
      const g = api.game();
      if (!g || !g.inWorld) return;
      const r = g.renderer;
      if (!r || !r.device) return;
      // Ensure the quad mesh for this device/size.
      const key = (device.width || 0) + 'x' + (device.height || 0);
      if (!rt.mesh || rt.meshKey !== key) {
        if (rt.mesh && typeof device.destroyMesh === 'function') {
          try { device.destroyMesh(rt.mesh); } catch { /* gone */ }
        }
        const flip = !!device.rtOriginBottom;
        const vOf = (ty) => (flip ? 1 - ty : ty);
        const x0 = 0.55, x1 = 0.98, y0 = 0.04, y1 = 0.04 + 0.42 * ((rt.h || 64) / (rt.w || 96));
        const verts = new Float32Array([
          x0, y0, 0, 0, vOf(0), 1, 1, 1, 1,
          x0, y1, 0, 0, vOf(1), 1, 1, 1, 1,
          x1, y1, 0, 1, vOf(1), 1, 1, 1, 1,
          x1, y0, 0, 1, vOf(0), 1, 1, 1, 1,
        ]);
        let colorFmt = { stride: 9 };
        try {
          const shared = api.shared && api.shared();
          if (shared && shared.FORMAT && shared.FORMAT.color) colorFmt = shared.FORMAT.color;
          else if (device.FORMAT && device.FORMAT.color) colorFmt = device.FORMAT.color;
        } catch { /* keep shape */ }
        rt.mesh = device.createMesh(colorFmt, verts, { quads: true });
        rt.meshKey = key;
      }
      // Identity view/proj for the clip-space quad. The renderer sets
      // globals per draw; save and restore around our quad via
      // setGlobals with identity (other draws re-set theirs).
      const ident = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      if (typeof device.setGlobals === 'function') {
        try { device.setGlobals({ view: ident, proj: ident, fogMode: 2 }); } catch { /* keep current */ }
      }
      const p = new Float32Array(16);
      p[0] = 1; p[1] = 1; p[2] = 1; p[3] = 1;
      device.draw({ mesh: rt.mesh, pipeline: 'color', textures: [rt.tex], params: p, state: { blend: 'none', depthTest: false, depthWrite: false, cull: false } });
    } catch { /* device changed mid-frame */ }
  };
  fn.active = () => !!state.enabled && !!state.cfg.showPip;
  return fn;
}

// ------------------------------------------------------------ geometry

function cellAt(ring, gx, gz, cell) {
  return ring.cells.get(cellKey(gx / cell, gz / cell)) || null;
}

function buildRingGeometry(ring, def) {
  const verts = [];
  const cell = def.cell;
  const pushQuad = (a, b, c, d, rgb, shadeV) => {
    const l = shadeV * (0.35 + 0.65 * (((b[1] - a[1]) === 0) ? 1 : 0.8));
    const r = rgb[0] / 255 * l, g = rgb[1] / 255 * l, b2 = rgb[2] / 255 * l;
    verts.push(
      a[0], a[1], a[2], 0, 0, r, g, b2, 1,
      b[0], b[1], b[2], 1, 0, r, g, b2, 1,
      c[0], c[1], c[2], 1, 1, r, g, b2, 1,
      d[0], d[1], d[2], 0, 1, r, g, b2, 1,
    );
  };
  const faceShade = (cellData, face) => {
    const base = SHADE[face];
    const light = cellData.light !== undefined ? cellData.light : 1;
    // Top face carries the full traced light; walls carry a share.
    return face === 0 ? light : base * (0.45 + 0.55 * light);
  };
  for (const [key, cellData] of ring.cells) {
    if (!cellData || cellData.top < 0) continue;
    const [ccx, ccz] = key.split(',').map(Number);
    const x0 = ccx * cell, z0 = ccz * cell;
    const x1 = x0 + cell, z1 = z0 + cell;
    const top = cellData.top;
    pushQuad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], cellData.rgb, faceShade(cellData, 0));
    const nb = (dx, dz) => {
      const n = cellAt(ring, x0 + dx * cell, z0 + dz * cell, cell);
      return n ? n.top : top;
    };
    const nTopE = nb(1, 0), nTopW = nb(-1, 0), nTopS = nb(0, 1), nTopN = nb(0, -1);
    if (nTopE < top) pushQuad([x1, nTopE, z0], [x1, top, z0], [x1, top, z1], [x1, nTopE, z1], cellData.rgb, faceShade(cellData, 1));
    if (nTopW < top) pushQuad([x0, top, z0], [x0, nTopW, z0], [x0, nTopW, z1], [x0, top, z1], cellData.rgb, faceShade(cellData, 3));
    if (nTopS < top) pushQuad([x0, nTopS, z1], [x1, nTopS, z1], [x1, top, z1], [x0, top, z1], cellData.rgb, faceShade(cellData, 4));
    if (nTopN < top) pushQuad([x1, top, z0], [x1, nTopN, z0], [x0, nTopN, z0], [x0, top, z0], cellData.rgb, faceShade(cellData, 2));
  }
  return { verts: new Float32Array(verts), tris: Math.round(verts.length / 9 / 4 * 2) };
}

function uploadRing(api, ring, def) {
  let renderer = null, device = null;
  try {
    const g = api.game();
    renderer = g && g.renderer;
    device = renderer && renderer.device;
  } catch { /* no game */ }
  if (!device || typeof device.createMesh !== 'function') return false;
  const built = buildRingGeometry(ring, def);
  if (ring.mesh && typeof device.destroyMesh === 'function') {
    try { device.destroyMesh(ring.mesh); } catch { /* gone */ }
  }
  let colorFmt = { stride: 9 };
  try {
    const shared = api.shared && api.shared();
    if (shared && shared.FORMAT && shared.FORMAT.color) colorFmt = shared.FORMAT.color;
    else if (device.FORMAT && device.FORMAT.color) colorFmt = device.FORMAT.color;
  } catch { /* keep the fallback shape */ }
  ring.mesh = device.createMesh(colorFmt, built.verts, { quads: true });
  ring.triCount = built.tris;
  ring.builtStamp = ring.version;
  state.stats.uploads++;
  state.trisExact = 0;
  for (const ob of state.rings.values()) state.trisExact += ob.triCount;
  state.stats.tris = state.trisExact;
  return true;
}

// ------------------------------------------------------------ tick work
// One budget manager: lodMs + rtMs <= buildBudgetMs (approx). The
// split slider decides how much of each tick each job gets; leftover
// budget rolls to the other job so nothing stalls.

async function tickWork(api) {
  if (!state.enabled) return;
  const world = rawWorld(api);
  const cam = camPoint(api);
  if (!world || !cam) {
    state.lastChunkKey = '';
    return;
  }
  // Camera height for the near zone origin.
  let camY = 64;
  try { camY = api.player().pos[1]; } catch { /* keep */ }
  cam.y = camY;

  const defs = ringDefs(api);
  const ck = cam.cx + ',' + cam.cz;
  if (ck !== state.lastChunkKey) {
    state.lastChunkKey = ck;
    rtReset();
    for (const ring of state.rings.values()) {
      ring.seen.clear();
      ring.retry.clear();
      ring.queue.length = 0;
    }
    const plan = await planBoth(api, defs, cam.x, cam.z);
    rt.bands = plan.rows;
    const now0 = api.now();
    for (const def of defs) queueCells(api, world, ringFor(def.id), def, plan.cells, now0);
    rebuildNearZone(api, world, cam);
    scene.stamp++;
  }

  const totalBudget = clamp(state.cfg.buildBudgetMs, 1, 20);
  const split = clamp(state.cfg.budgetSplit | 0, 0, 100) / 100;
  const lodBudget = Math.max(0.5, totalBudget * split);
  const t0 = api.now();
  const lodEnd = t0 + lodBudget;
  let builds = 0;
  const touched = new Set();

  // LOD builds (retry first, then round-robin far-first queues).
  // Each work section is fail-safe: a throw in one job must not stop the
  // other job or the stats update, and the first failure is logged once.
  const tickErr = (where, e) => {
    if (state._tickErrLogged) return;
    state._tickErrLogged = true;
    try { api.log('terrain-rt: ' + where + ' failed: ' + (e && e.message ? e.message : e)); } catch { /* no api */ }
  };
  try {
  for (const def of defs) {
    const ring = ringFor(def.id);
    let retried = 0;
    for (const [key, at] of [...ring.retry]) {
      if (retried >= 8 || builds >= state.cfg.cellBudget || api.now() >= lodEnd) break;
      if (t0 < at) continue;
      ring.retry.delete(key);
      const [ccx, ccz] = key.split(',').map(Number);
      const out = await buildCell(api, world, ccx * def.cell, ccz * def.cell, def.cell, def.id);
      if (!out) { ring.retry.set(key, t0 + 250); continue; }
      ring.cells.set(key, out);
      retried++; builds++;
      touched.add(def.id);
    }
  }
  const order = [...defs].reverse();
  let progress = true;
  while (progress && builds < state.cfg.cellBudget && api.now() < lodEnd) {
    progress = false;
    for (const def of order) {
      if (builds >= state.cfg.cellBudget || api.now() >= lodEnd) break;
      const ring = ringFor(def.id);
      if (!ring.queue.length) continue;
      const item = ring.queue.shift();
      const key = cellKey(item.gx / item.cell, item.gz / item.cell);
      const out = await buildCell(api, world, item.gx, item.gz, item.cell, def.id);
      if (!out) { ring.retry.set(key, t0 + 250); continue; }
      ring.cells.set(key, out);
      builds++;
      touched.add(def.id);
      progress = true;
    }
  }
  // Shade touched rings with the tracer maths, then upload.
  for (const def of defs) {
    if (!touched.has(def.id)) continue;
    const ring = ringFor(def.id);
    shadeRingCells(api, ring, def);
    ring.version++;
    uploadRing(api, ring, def);
  }
  } catch (e) { tickErr('LOD builds', e); }
  const lodMs = Math.round((api.now() - t0) * 10) / 10;
  state.stats.lodMs = lodMs;

  // Stats first: even if tracing fails below, the counts shown by
  // /terrainrt stats always describe a completed LOD pass.
  state.stats.builds = builds;
  state.stats.ms = Math.round((api.now() - t0) * 10) / 10;
  state.stats.cells = 0;
  for (const ring of state.rings.values()) state.stats.cells += ring.cells.size;
  state.stats.chunks = chunkCount(world);

  // RT rows get what is left of this tick (plus their split share).
  const rtEnd = t0 + totalBudget;
  let rtRowsDone = 0;
  try {
    let g = null;
    try { g = api.game(); } catch { g = null; }
    const renderer = g && g.renderer;
    const device = renderer && renderer.device;
    if (device && state.cfg.showPip !== false) {
      if (rtEnsureTexture(device)) {
        if (!rt.bands.length) {
          const plan = await planBoth(api, defs, cam.x, cam.z);
          rt.bands = plan.rows;
        }
        while (rt.band < rt.bands.length && api.now() < rtEnd) {
          const band = rt.bands[rt.band];
          rtRowsDone += rtTraceBand(api, band, rtEnd);
          rt.band++;
        }
        if (rtRowsDone > 0) rtUpload(api, device);
        if (rt.band >= rt.bands.length && rt.bands.length) rt.band = 0; // loop the picture fresh next ticks
      }
    }
  } catch (e) { tickErr('trace bands', e); }

  const queuedTotal = defs.reduce((a, d) => a + ringFor(d.id).queue.length, 0);
  // Python status line for the debug screen, fire-and-forget. The JS
  // twin line below is always available if Pyodide is slow or absent.
  state.stats.pyLine = builds + ' built, ' + queuedTotal + ' queued, ' + state.stats.rays + ' rays, ' + state.stats.shadowHits + ' shadow hits';
  if (state.pyMod && typeof state.pyMod.call === 'function') {
    (async () => {
      try {
        const reply = await state.pyMod.call('py_stats', JSON.stringify({
          lod_built: builds, lod_queued: queuedTotal,
          rays: state.stats.rays, shadow_hits: state.stats.shadowHits,
          ms: state.stats.ms,
        }));
        const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
        if (data && typeof data.line === 'string') state.stats.pyLine = data.line;
      } catch { /* keep the JS line */ }
    })();
  }
}

// ------------------------------------------------------------ drawing

function colorParamsFor() {
  const p = new Float32Array(16);
  p[0] = 1; p[1] = 1; p[2] = 1; p[3] = 1; // white tint
  p[4] = 0; p[5] = 1; // no alpha test, fog on
  return p;
}

function makeDrawFn() {
  return (device) => {
    if (!state.enabled) return;
    for (const ring of state.rings.values()) {
      if (!ring.mesh) continue;
      try {
        device.draw({ mesh: ring.mesh, pipeline: 'color', params: colorParamsFor(), state: { blend: 'none', cull: false } });
      } catch { /* device changed; next tick rebuilds */ }
    }
  };
}

// ------------------------------------------------------------ long fog
// Same wrap as the LOD Levels pack: stretch fog end and the far
// plane to the far ring edge while on, restore everything on off.

function installLongFog(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { return false; }
  if (!renderer || renderer._terrainRtWrapped) return !!renderer;
  const origUpdate = renderer.updateEnvironment;
  const origCamera = renderer.setCamera;
  if (typeof origUpdate !== 'function' || typeof origCamera !== 'function') return false;

  renderer.updateEnvironment = function (...args) {
    const out = origUpdate.apply(this, args);
    if (state.enabled) {
      const defs = ringDefs(api);
      const farEnd = defs[defs.length - 1].outer;
      const f = this.fog;
      if (f && f.mode === 0) {
        if (!state.fogSaved) state.fogSaved = { start: f.start, end: f.end };
        f.end = Math.max(f.end, farEnd);
        f.start = Math.min(f.start, farEnd * 0.75);
      }
    }
    return out;
  };
  renderer.setCamera = function (...args) {
    const out = origCamera.apply(this, args);
    if (state.enabled && this.proj) {
      const defs = ringDefs(api);
      const farEnd = defs[defs.length - 1].outer;
      const need = Math.max(256, farEnd * 1.05);
      const cur = this.proj && this.proj[14] !== undefined ? -1 / this.proj[14] : 0;
      if (cur > 0 && cur < need) {
        try {
          const shared = api.shared && api.shared();
          const mat4 = shared && shared.mat4;
          if (mat4 && typeof mat4.perspective === 'function' && this.view) {
            mat4.perspective(this.proj, (this.fov || 70) * Math.PI / 180, this.aspect || 1, 0.05, need);
            if (mat4.multiply && this.viewProj) mat4.multiply(this.viewProj, this.proj, this.view);
          }
        } catch { /* keep the built-in projection */ }
      }
    }
    return out;
  };
  renderer._terrainRtWrapped = { origUpdate, origCamera };
  return true;
}

function uninstallLongFog(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { renderer = null; }
  if (renderer && renderer._terrainRtWrapped) {
    renderer.updateEnvironment = renderer._terrainRtWrapped.origUpdate;
    renderer.setCamera = renderer._terrainRtWrapped.origCamera;
    delete renderer._terrainRtWrapped;
  }
  if (state.fogSaved && renderer && renderer.fog) {
    renderer.fog.start = state.fogSaved.start;
    renderer.fog.end = state.fogSaved.end;
  }
  state.fogSaved = null;
}

// ------------------------------------------------------------ screens

class TerrainRtSettingsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
  }

  init() {
    const api = state.api;
    const cfg = state.cfg;
    const W = this.width, H = this.height;
    const cx = W / 2, rowW = 240;
    let y = 26;
    const row = () => { const out = y; y += 22; return out; };

    this.buttons.push(new Button(0, cx - rowW / 2, row(), rowW, 18,
      () => 'Show LOD + RT: ' + (state.enabled ? 'On' : 'Off'),
      () => { setEnabled(api, !state.enabled); }));

    this.buttons.push(new Button(1, cx - rowW / 2, row(), rowW, 18,
      () => 'Traced picture (PiP): ' + (cfg.showPip ? 'On' : 'Off'),
      () => { cfg.showPip = !cfg.showPip; }));

    this.buttons.push(new Button(2, cx - rowW / 2, row(), rowW, 18,
      () => 'Shadows: ' + (cfg.shadows ? 'On' : 'Off'),
      () => { cfg.shadows = !cfg.shadows; }));

    this.buttons.push(new Button(3, cx - rowW / 2, row(), rowW, 18,
      () => 'Reflection bounces: ' + cfg.bounces,
      () => { cfg.bounces = cfg.bounces >= 1 ? 0 : 1; }));

    this.buttons.push(new Slider(4, cx - rowW / 2, row(), rowW, 18,
      (v) => 'Budget: LOD ' + Math.round(v * 100) + '% / RT ' + (100 - Math.round(v * 100)) + '%',
      clamp(cfg.budgetSplit / 100, 0, 1),
      (v) => { cfg.budgetSplit = Math.round(v * 100); }));

    this.buttons.push(new Slider(5, cx - rowW / 2, row(), rowW, 18,
      (v) => 'Tick budget: ' + Math.round(1 + v * 19) + ' ms',
      clamp((cfg.buildBudgetMs - 1) / 19, 0, 1),
      (v) => { cfg.buildBudgetMs = Math.round(1 + v * 19); }));

    this.buttons.push(new Slider(6, cx - rowW / 2, row(), rowW, 18,
      (v) => 'Near start: ' + Math.round(16 + v * 176) + ' blocks',
      clamp((cfg.nearDist - 16) / 176, 0, 1),
      (v) => { cfg.nearDist = Math.round(16 + v * 176); }));

    this.buttons.push(new Slider(7, cx - rowW / 2, row(), rowW, 18,
      (v) => 'Far distance: ' + Math.round(128 + v * 512) + ' blocks',
      clamp((cfg.farDist - 128) / 512, 0, 1),
      (v) => { cfg.farDist = Math.round(128 + v * 512); }));

    this.buttons.push(new Slider(8, cx - rowW / 2, row(), rowW, 18,
      (v) => 'Near zone: ' + Math.round(24 + v * 48) + ' blocks',
      clamp((cfg.voxW - 24) / 48, 0, 1),
      (v) => { cfg.voxW = Math.round(24 + v * 48); state.lastChunkKey = ''; }));

    this.buttons.push(new Button(9, cx - rowW / 2, row(), rowW, 18,
      () => 'Debug overlay: ' + (cfg.debug ? 'On' : 'Off'),
      () => { cfg.debug = !cfg.debug; }));

    this.buttons.push(new Button(10, cx - rowW / 2, row(), rowW, 18, 'Rebuild now', () => {
      api.chat('Terrain RT: rebuilding scene');
      clearRings(api);
      state.lastChunkKey = '';
      rtReset();
    }));

    const saveY = y + 4;
    this.buttons.push(new Button(11, cx - rowW - 4, saveY, rowW / 2, 18, 'Save & close', () => {
      state.cfg.enabled = state.enabled;
      saveConfig(api);
      api.chat('Terrain RT: settings saved');
      this.close();
    }));
    this.buttons.push(new Button(12, cx + 4, saveY, rowW / 2, 18, 'Cancel', () => this.close()));
  }

  renderContent(gui) {
    gui.textCentered('Terrain RT settings', this.width / 2, 12, 0xffffa0, true);
    gui.textCentered('One scene: exact voxels near, LOD cells far, one traced picture.', this.width / 2, this.height - 12, 0x808080, false);
  }
}

class TerrainRtDebugScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.tickCount = 0;
  }

  init() {
    const cx = this.width / 2;
    this.buttons.push(new Button(0, cx - 100, this.height - 34, 200, 18, 'Close', () => this.close()));
  }

  tick() {
    super.tick();
    this.tickCount++;
  }

  renderContent(gui) {
    const s = state.stats;
    const lodPct = clamp(state.cfg.budgetSplit | 0, 0, 100);
    const lines = [
      'Terrain RT debug',
      '',
      'Enabled: ' + (state.enabled ? 'yes' : 'no') + '   Sun: ' + state.sun.map((c) => c.toFixed(2)).join(', ') + ' (' + state.sunSource + ')',
      'Loaded chunks: ' + s.chunks + '   Built cells: ' + s.cells + '   Triangles: ' + s.tris.toLocaleString(),
      'Cells built last tick: ' + s.builds + '   Mesh uploads: ' + s.uploads,
      'Rays traced: ' + s.rays + '   Samples: ' + s.samples + '   Shadow hits: ' + s.shadowHits + '   Bounces: ' + s.bouncesUsed,
      'Budget split: LOD ' + lodPct + '% / RT ' + (100 - lodPct) + '%   (' + s.lodMs + ' ms / ' + s.rtMs + ' ms last tick)',
      'Rust core: ' + (s.rust || 'not started'),
      'Python planner: ' + (s.py || 'not started'),
      'Kotlin planner: source only (kotlin/TerrainPlan.kt)',
      state.stats.pyLine ? 'Python: ' + state.stats.pyLine : '',
      '',
      'Rings (cells / triangles):',
    ];
    for (const [id, ring] of [...state.rings.entries()].sort()) {
      lines.push('  ' + id + ': ' + ring.cells.size + ' cells, ' + ring.triCount + ' tris, queued ' + ring.queue.length + ', retry ' + ring.retry.size);
    }
    lines.push('');
    lines.push('Near zone: ' + scene.vox.w + 'x' + scene.vox.h + 'x' + scene.vox.d + ' at ' + scene.vox.ox + ',' + scene.vox.oy + ',' + scene.vox.oz);
    lines.push('Refreshes every tick. Press Close to exit.');
    let y = 26;
    for (const line of lines) {
      if (!line) continue;
      gui.text(line, 24, y, line === 'Terrain RT debug' ? 0xffffa0 : 0xffffff, line === 'Terrain RT debug');
      y += 11;
    }
  }
}

// ------------------------------------------------------------ commands

function setEnabled(api, on) {
  state.enabled = !!on;
  state.cfg.enabled = state.enabled;
  if (state.enabled) {
    installLongFog(api);
    state.lastChunkKey = '';
  } else {
    uninstallLongFog(api);
  }
}

function handleChat(api, game, text) {
  const trimmed = String(text || '').trim();
  const lower = trimmed.toLowerCase();
  let rest = null;
  if (lower.startsWith('/terrainrt')) rest = trimmed.slice('/terrainrt'.length);
  else if (lower.startsWith('/trt')) rest = trimmed.slice('/trt'.length);
  else return false;
  const parts = rest.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cmd = parts[0] || '';

  const openSettings = () => {
    try { api.openScreen('terrain-rt-settings'); }
    catch (e) { api.chat('Terrain RT settings unavailable: ' + (e && e.message ? e.message : e)); }
  };

  if (cmd === '') { openSettings(); return true; }
  if (cmd === 'on' || cmd === 'enable') {
    setEnabled(api, true);
    api.chat('Terrain RT: on (LOD ' + state.cfg.budgetSplit + '% / RT ' + (100 - state.cfg.budgetSplit) + '% budget, Rust ' + (state.stats.rust || '?') + ', Python ' + (state.stats.py || '?') + ')');
    return true;
  }
  if (cmd === 'off' || cmd === 'disable') {
    setEnabled(api, false);
    api.chat('Terrain RT: off. Fog and far plane restored, traced picture hidden.');
    return true;
  }
  if (cmd === 'clear' || cmd === 'rebuild') {
    clearRings(api);
    state.lastChunkKey = '';
    rtReset();
    api.chat('Terrain RT: scene cleared, rebuilding');
    return true;
  }
  if (cmd === 'stats') {
    const s = state.stats;
    api.chat('Terrain RT: ' + s.cells + ' cells, ' + s.tris + ' tris, ' + s.rays + ' rays, ' + s.shadowHits + ' shadow hits, Rust ' + (s.rust || '?') + ', Python ' + (s.py || '?'));
    return true;
  }
  if (cmd === 'debug') {
    try { api.openScreen('terrain-rt-debug'); }
    catch (e) { api.chat('Terrain RT debug unavailable: ' + (e && e.message ? e.message : e)); }
    return true;
  }
  if (cmd === 'help') {
    api.chat('Terrain RT: /terrainrt  /terrainrt on  /terrainrt off  /terrainrt clear  /terrainrt stats  /terrainrt debug');
    return true;
  }
  api.chat('Terrain RT: unknown command "' + cmd + '". Try /terrainrt help');
  return true;
}

function overlayTick(api) {
  if (!state.enabled || !state.cfg.debug) return;
  let g = null;
  try { g = api.game(); } catch { return; }
  if (!g || !g.inWorld) return;
  const s = state.stats;
  try { api.actionBar('TRT ' + s.cells + ' cells · ' + s.rays + ' rays · ' + s.shadowHits + ' shadows'); } catch { /* no hud */ }
}

// ------------------------------------------------------------ activate

export async function activate(api) {
  if (state.api) return 'already active';
  state.api = api;
  loadConfig(api);
  state.drawFn = makeDrawFn(api);
  state.pipFn = makePipFn(api);

  // Rust core (best effort; identical JS maths is the fallback).
  try {
    const core = await startRust();
    if (core) {
      state.rustCore = core;
      state.stats.rust = 'rust wasm v' + core.version;
      api.log('terrain-rt: Rust core ready (v' + core.version + ')');
    } else {
      state.stats.rust = 'js fallback (no wasm globals)';
    }
  } catch (e) {
    state.stats.rust = 'js fallback';
    api.log('terrain-rt: Rust core unavailable, using JavaScript maths: ' + (e && e.message ? e.message : e));
  }

  // Python planner (best effort; JS maths is the fallback). The host's
  // loadPythonModule writes pack files into Pyodide and registers
  // py_plan/py_material/py_stats.
  try {
    const loadPy = api.loadPythonModule || (typeof globalThis !== 'undefined' && globalThis.__mcLoadPythonModule) || null;
    let files = null;
    try { files = typeof api.packFiles === 'function' ? api.packFiles() : globalThis.__mcPackFiles || null; } catch { files = null; }
    if (typeof loadPy === 'function' && files && files.get('python/terrain_plan.py')) {
      const src = new TextDecoder().decode(files.get('python/terrain_plan.py'));
      const pack = await loadPy(src, files, null);
      if (pack && typeof pack.activate === 'function') { try { await pack.activate(api); } catch { /* helper without mc_activate stays usable */ } }
      state.pyMod = pack;
      state.stats.py = 'python';
      api.log('terrain-rt: Python planner ready');
    } else {
      state.stats.py = 'js fallback';
    }
  } catch (e) {
    state.stats.py = 'js fallback';
    api.log('terrain-rt: Python planner unavailable, using JavaScript: ' + (e && e.message ? e.message : e));
  }

  api.registerScreen('terrain-rt-settings', (game, parent) => new TerrainRtSettingsScreen(game, parent));
  api.registerScreen('terrain-rt-debug', (game, parent) => new TerrainRtDebugScreen(game, parent));

  const off = (fn) => { if (typeof fn === 'function') state.offFns.push(fn); };

  // tickWork is async (Python calls); the guard drops overlapping
  // runs so a slow plan never blocks the next tick.
  let tickBusy = false;
  let tickBusySince = 0;
  off(api.onTick((a) => {
    // Drop overlapping runs so a slow plan never blocks the next tick.
    // The 2 s release guards one stuck first run (for example a
    // planner promise that never settles) from silencing the mod.
    if (tickBusy && api.now() - tickBusySince < 2000) return;
    tickBusy = true;
    tickBusySince = api.now();
    tickWork(a).then(() => { tickBusy = false; }, () => { tickBusy = false; });
    overlayTick(a);
  }));
  off(api.onChat((a, g, text) => handleChat(a, g, text)));
  off(api.onWorldStart(() => {
    state.lastChunkKey = '';
    api.chat('Terrain RT loaded. Type /terrainrt for settings.');
  }));
  off(api.onWorldStop(() => {
    clearRings(api);
    uninstallLongFog(api);
    state.lastChunkKey = '';
    rtReset();
  }));
  off(api.every(1000, () => {
    if (!state.enabled) return;
    const world = rawWorld(api);
    const cam = camPoint(api);
    if (!world || !cam) return;
    if (state.lastChunkKey !== cam.cx + ',' + cam.cz) return;
    tickWork(api).catch(() => {});
  }));

  const attachDraw = () => {
    let renderer = null;
    try { const g = api.game(); renderer = g && g.renderer; } catch { return; }
    if (!renderer) return;
    if (Array.isArray(renderer.extraDraws) && !renderer.extraDraws.includes(state.drawFn)) {
      state.drawFn.order = 5; // before weather (12) and particles (11)
      renderer.extraDraws.push(state.drawFn);
    }
    if (Array.isArray(renderer.afterHand) && !renderer.afterHand.includes(state.pipFn)) {
      renderer.afterHand.push(state.pipFn);
    }
    if (state.enabled) installLongFog(api);
  };
  off(api.onWorldStart(attachDraw));
  off(api.onFrame(() => attachDraw()));

  if (state.enabled) installLongFog(api);

  api.chat('Terrain RT ready. /terrainrt opens settings, /terrainrt stats shows counts.');
  return 'ok';
}

export function dispose(api) {
  const use = api || state.api;
  for (const fn of state.offFns.splice(0)) { try { fn(); } catch { /* gone */ } }
  if (use) clearRings(use);
  uninstallLongFog(use);
  let renderer = null;
  try { renderer = use && use.renderer && use.renderer(); } catch { renderer = null; }
  if (renderer && Array.isArray(renderer.extraDraws)) {
    const i = renderer.extraDraws.indexOf(state.drawFn);
    if (i >= 0) renderer.extraDraws.splice(i, 1);
  }
  if (renderer && Array.isArray(renderer.afterHand)) {
    const i = renderer.afterHand.indexOf(state.pipFn);
    if (i >= 0) renderer.afterHand.splice(i, 1);
  }
  if (rt.mesh && renderer && renderer.device && typeof renderer.device.destroyMesh === 'function') {
    try { renderer.device.destroyMesh(rt.mesh); } catch { /* gone */ }
    rt.mesh = null;
  }
  if (use && typeof use.setRenderer === 'function') {
    try { use.setRenderer(null); } catch { /* nothing installed */ }
  }
  state.rustCore = null;
  state.pyMod = null;
  state.api = null;
}
