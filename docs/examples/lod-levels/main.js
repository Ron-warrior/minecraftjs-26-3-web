// LOD Levels — JavaScript glue and game side. One file of three languages.
//
// Zip layout (manifest.json at the root):
//   manifest.json    this pack's name card
//   main.js          this glue: activates the pack, draws the rings
//   lod_core.wasm    Rust core: in_band() and avg_top() (rust/lod_core.rs)
//   python/lod_plan.py  Python planner: py_plan, py_color, py_stats
//   kotlin/LodPlan.kt   Kotlin planner: source only, see the file header
//
// How the parts talk:
//   - JavaScript gets the real module api in activate(api). It owns the
//     screens, the chat commands, the tick budget and all drawing.
//   - The Rust core is plain numbers in and numbers out. The glue
//     gives it height runs through memory (alloc/avg_top) and asks it
//     whether a cell is in a ring (in_band). No host calls from Rust.
//   - Python runs through the bridge: the glue calls py_plan and
//     py_color with JSON text, and reads JSON text back. Python can
//     call the game with mc.call_host(name, json); errors come back
//     as {"__error": ...} data, never as exceptions across the bridge.
//   - Kotlin is not loaded. Its file is the same planner written in
//     Kotlin, kept so readers can compare the three languages side by
//     side. The header of LodPlan.kt says how to compile it for real.
//
// If Pyodide cannot load (offline, no CDN), the pack still works: the
// glue falls back to its own copy of the plan and colour maths, and
// says so in chat. If the Rust core fails to start, the glue falls
// back to the same plain JavaScript maths.
//
// Rings (blocks from the camera, past the loaded chunk edge):
//   ring 1: 2 blocks per cell, near -> mid
//   ring 2: 4 blocks per cell, mid  -> far
//   ring 3: 8 blocks per cell, far  -> far * 2
// Distances scale with the render distance so the rings always start
// where real chunks end. Fog and the far plane stay the game's: the
// mod stretches both while it is on, and puts them back when it is off
// (updateEnvironment and setCamera below).
//
// Note: the game reduces future fog back to the chunk edge once a
// second (updateEnvironment). The custom renderer methods below fight
// that each frame, so fog stays long while the mod is on. Turn the
// mod off with /lod off to restore the plain game view.
//
// Settings live in api.storage (mcjs.mod.lod-levels.config).

// Screens and widgets come from the one shared core copy. The game
// rewrites this specifier to its own objects when the pack loads.
import { Screen, Button, Slider } from '__mc_shared__';

// ------------------------------------------------------------ config

const DEFAULTS = {
  enabled: true,
  debug: false,
  nearDist: 96, // ring 1 starts here (scaled, see ringScale)
  midDist: 192, // ring 2 starts here
  farDist: 384, // ring 2 ends, ring 3 starts; ring 3 ends at farDist * 2
  cellNear: 2,
  cellFar: 4,
  cellFarFar: 8,
  buildBudgetMs: 6, // per tick, main-thread height reads
  cellBudget: 40, // cells rebuilt per tick at most
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const cellKey = (cx, cz) => (cx | 0) + ',' + (cz | 0);

// Sun-facing shade per face: top, +x, -x, +z, -z.
const SHADE = [1.0, 0.72, 0.52, 0.85, 0.62];

const FALLBACK_COLORS = [
  [0x7c, 0xbd, 0x6b], // grass (default)
  [0x8a, 0x8d, 0x91], // stone
  [0xdb, 0xd7, 0xa5], // sand
  [0x5d, 0x40, 0x28], // dirt
  [0x6b, 0xca, 0x7f], // leaves
  [0x92, 0x5d, 0x36], // wood
  [0x1e, 0x6f, 0xd8], // water
  [0xe8, 0xe8, 0xe8], // snow
];

function fallbackColorForName(name) {
  if (!name) return FALLBACK_COLORS[0];
  const n = String(name).toLowerCase();
  if (n.includes('water') || n.includes('lava')) return FALLBACK_COLORS[6];
  if (n.includes('snow') || n.includes('ice')) return FALLBACK_COLORS[7];
  if (n.includes('leaves') || n.includes('grass') || n.includes('moss') || n.includes('vine')) return FALLBACK_COLORS[4];
  if (n.includes('sand') || n.includes('gravel')) return FALLBACK_COLORS[2];
  if (n.includes('dirt') || n.includes('mud') || n.includes('clay')) return FALLBACK_COLORS[3];
  if (n.includes('log') || n.includes('wood') || n.includes('plank')) return FALLBACK_COLORS[5];
  if (n.includes('stone') || n.includes('cobble') || n.includes('brick') || n.includes('concrete') || n.includes('deepslate') || n.includes('nether')) return FALLBACK_COLORS[1];
  return FALLBACK_COLORS[0];
}

// ------------------------------------------------------------ state

const state = {
  cfg: { ...DEFAULTS },
  api: null,
  enabled: true, // cfg.enabled plus the /lod on|off switch
  drawFn: null,
  offFns: [],
  rings: new Map(),
  stats: { cells: 0, tris: 0, chunks: 0, builds: 0, uploads: 0, ms: 0, pyLine: '', rust: null, py: null },
  lastChunkKey: '',
  rustCore: null, // { exports, memory } once started
  pyMod: null, // python-host pack once started
  fogSaved: null, // {start,end} the game set before we stretched fog
  trisExact: 0,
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
// step. The mod never changes world data or game settings object
// fields; the only writes are renderer.fog / proj through the custom
// renderer methods, and they are restored when the mod turns off.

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
function columnTop(chunk, lx, lz) {
  if (!chunk || !chunk.heightMap) return -1;
  const h = chunk.heightMap[(lz << 4) | lx];
  return Number.isFinite(h) ? h : -1;
}

function stateAt(world, x, y, z) {
  if (!world || typeof world.getState !== 'function') return 0;
  try { return world.getState(x, y, z) | 0; } catch { return 0; }
}

// ------------------------------------------------------------ pack files
// runtime.js exposes this pack's zip entries while activate() runs:
// api.packFiles() (and the global __mcPackFiles). The glue reads the
// Rust bytes and the Python planner source out of it. When activate()
// runs again later (a test harness), the map is gone and both helpers
// fall back to plain JavaScript maths.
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
    if (!ex || typeof ex.in_band !== 'function' || typeof ex.avg_top !== 'function' || typeof ex.alloc !== 'function') {
      throw new Error('lod_core.wasm lacks in_band/avg_top/alloc exports');
    }
    return { exports: ex, memory: ex.memory || null, version: typeof ex.lod_version === 'function' ? ex.lod_version() : 0 };
  });
}

// Rounded average of one cell's column tops, via the Rust core when it
// is up, else the same plain maths in JavaScript (kept identical on
// purpose: halves round up, empty cells give -1).
function avgTopRust(tops) {
  const core = state.rustCore;
  if (!core || !core.memory) return null;
  const ptr = core.exports.alloc(tops.length);
  if (!ptr) return null;
  // The view is rebuilt each call: memory may have grown since the
  // last call, which detaches the old buffer.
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

// ------------------------------------------------------------ Python planner
// The glue reads the planner source out of the pack files the host
// exposes... it cannot: a zip pack hands the JS glue only its own
// text. So the glue asks for the planner through the pack bridge:
// python-host wrote every pack file into the Pyodide file system, and
// lod_plan.py registers py_plan/py_color/py_stats there. The host
// reaches them by dispatch name; we set that up in activate() below
// via loadPythonModule when the host provides it on the api.
//
// Fallback: when Pyodide is unavailable the glue plans in JavaScript
// (planCellsJs) with the same maths. The /lod stats line says which
// planner ran.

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

function planCellsJs(defs, px, pz) {
  const out = [];
  for (const def of defs) {
    const cell = def.cell;
    const gz0 = Math.floor((pz - def.outer) / cell) * cell;
    const gx0 = Math.floor((px - def.outer) / cell) * cell;
    for (let gz = gz0; gz < pz + def.outer; gz += cell) {
      for (let gx = gx0; gx < px + def.outer; gx += cell) {
        if (inBandJs(gx, gz, cell, px, pz, def.inner, def.outer)) {
          out.push({ ring: def.id, x: gx, z: gz, cell });
        }
      }
    }
  }
  return out;
}

// ------------------------------------------------------------ rings

// Distances scale with the render distance (chunks). At render
// distance 32 the far edge is 4x the base numbers; at 8 it is base.
// This keeps the rings glued to the chunk edge at every setting.
function ringScale(api) {
  const g = api && api.game ? api.game() : null;
  const rd = g && g.settings && Number.isFinite(g.settings.renderDistance) ? g.settings.renderDistance : 8;
  return clamp(rd / 8, 0.5, 4);
}

function ringDefs(api) {
  const c = state.cfg;
  const s = ringScale(api);
  const d = (v) => Math.round(v * s);
  return [
    { id: 'near', cell: c.cellNear, inner: d(c.nearDist), outer: d(c.midDist) },
    { id: 'mid', cell: c.cellFar, inner: d(c.midDist), outer: d(c.farDist) },
    { id: 'far', cell: c.cellFarFar, inner: d(c.farDist), outer: d(c.farDist * 2) },
  ];
}

function ringFor(key) {
  let r = state.rings.get(key);
  if (!r) {
    r = {
      id: key,
      cells: new Map(),
      seen: new Set(),
      retry: new Map(),
      queue: [],
      mesh: null,
      version: 0,
      builtStamp: -1,
      triCount: 0,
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
  state.stats = { cells: 0, tris: 0, chunks: 0, builds: 0, uploads: 0, ms: 0, pyLine: state.stats.pyLine, rust: state.stats.rust, py: state.stats.py };
  state.trisExact = 0;
}

function camPoint(api) {
  try {
    const p = api.player().pos;
    return { x: Math.floor(p[0]), z: Math.floor(p[2]), cx: Math.floor(p[0] / 16), cz: Math.floor(p[2] / 16) };
  } catch { return null; }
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

// Plan the cells for all rings. Python plans when it is up; the glue
// falls back to planCellsJs. The Rust in_band is used to double check
// the Python band edge in tests (see README), not on the hot path.
async function planCells(api, defs, px, pz) {
  const py = state.pyMod;
  if (py && typeof py.call === 'function') {
    try {
      const reply = await py.call('py_plan', JSON.stringify({
        cam: [px, pz],
        rings: defs.map((d) => ({ id: d.id, cell: d.cell, inner: d.inner, outer: d.outer })),
      }));
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.cells)) {
        state.stats.py = 'python';
        return data.cells;
      }
    } catch (e) {
      state.api && state.api.log('lod-levels: Python plan failed, using JavaScript: ' + (e && e.message ? e.message : e));
    }
  }
  state.stats.py = 'js fallback';
  return planCellsJs(defs, px, pz);
}

async function colorFor(api, world, x, top, z) {
  const st = stateAt(world, x, top - 1, z);
  const id = st >> 4;
  let name = null;
  const blocks = api.blocks;
  if (blocks && blocks[id]) name = blocks[id].name || null;
  const py = state.pyMod;
  if (py && typeof py.call === 'function') {
    try {
      const reply = await py.call('py_color', JSON.stringify({ name }));
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && Array.isArray(data.rgb) && data.rgb.length === 3) return data.rgb;
    } catch { /* fall through to the glue table */ }
  }
  return fallbackColorForName(name);
}

// Build one cell: average the column tops (Rust when up), colour from
// the centre column. Returns null when a needed chunk vanished.
async function buildCell(api, world, gx, gz, cell) {
  const tops = [];
  const cxMid = gx + (cell >> 1), czMid = gz + (cell >> 1);
  for (let z = gz; z < gz + cell; z++) {
    for (let x = gx; x < gx + cell; x++) {
      const chunk = chunkOf(world, Math.floor(x / 16), Math.floor(z / 16));
      if (!chunk) return null;
      tops.push(columnTop(chunk, x & 15, z & 15));
    }
  }
  let top = -1;
  const fromRust = avgTopRust(tops);
  if (fromRust !== null && fromRust !== undefined) top = fromRust;
  else top = avgTopJs(tops);
  if (top < 0) return { top: -1, rgb: FALLBACK_COLORS[0] };
  const rgb = await colorFor(api, world, cxMid, Math.max(1, top), czMid);
  return { top: Math.max(0, top), rgb };
}

// ------------------------------------------------------------ geometry

function cellAt(ring, gx, gz, cell) {
  return ring.cells.get(cellKey(gx / cell, gz / cell)) || null;
}

function buildRingGeometry(ring, def) {
  const verts = [];
  const cell = def.cell;
  const pushQuad = (a, b, c, d, rgb, shade) => {
    const r = rgb[0] / 255 * shade, g = rgb[1] / 255 * shade, b2 = rgb[2] / 255 * shade;
    verts.push(
      a[0], a[1], a[2], 0, 0, r, g, b2, 1,
      b[0], b[1], b[2], 1, 0, r, g, b2, 1,
      c[0], c[1], c[2], 1, 1, r, g, b2, 1,
      d[0], d[1], d[2], 0, 1, r, g, b2, 1,
    );
  };
  for (const [key, cellData] of ring.cells) {
    if (!cellData || cellData.top < 0) continue;
    const [ccx, ccz] = key.split(',').map(Number);
    const x0 = ccx * cell, z0 = ccz * cell;
    const x1 = x0 + cell, z1 = z0 + cell;
    const top = cellData.top;
    pushQuad([x0, top, z0], [x0, top, z1], [x1, top, z1], [x1, top, z0], cellData.rgb, SHADE[0]);
    const nb = (dx, dz) => {
      const n = cellAt(ring, x0 + dx * cell, z0 + dz * cell, cell);
      return n ? n.top : top;
    };
    const nTopE = nb(1, 0), nTopW = nb(-1, 0), nTopS = nb(0, 1), nTopN = nb(0, -1);
    if (nTopE < top) pushQuad([x1, nTopE, z0], [x1, top, z0], [x1, top, z1], [x1, nTopE, z1], cellData.rgb, SHADE[1]);
    if (nTopW < top) pushQuad([x0, top, z0], [x0, nTopW, z0], [x0, nTopW, z1], [x0, top, z1], cellData.rgb, SHADE[3]);
    if (nTopS < top) pushQuad([x0, nTopS, z1], [x1, nTopS, z1], [x1, top, z1], [x0, top, z1], cellData.rgb, SHADE[4]);
    if (nTopN < top) pushQuad([x1, top, z0], [x1, nTopN, z0], [x0, nTopN, z0], [x0, top, z0], cellData.rgb, SHADE[2]);
  }
  // Each quad is 4 vertices = 6 indices = 2 triangles.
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
  // FORMAT.color is a plain {stride: 9} shape; the device reads it via
  // vertexLayout. Use the shared table when present, else the shape.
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

async function tickWork(api) {
  if (!state.enabled) return;
  const world = rawWorld(api);
  const cam = camPoint(api);
  if (!world || !cam) {
    state.lastChunkKey = '';
    return;
  }

  const defs = ringDefs(api);
  const ck = cam.cx + ',' + cam.cz;
  if (ck !== state.lastChunkKey) {
    state.lastChunkKey = ck;
    for (const ring of state.rings.values()) {
      ring.seen.clear();
      ring.retry.clear();
      ring.queue.length = 0;
    }
    const now0 = api.now();
    const planned = await planCells(api, defs, cam.x, cam.z);
    for (const def of defs) queueCells(api, world, ringFor(def.id), def, planned, now0);
  }

  const t0 = api.now();
  const budgetEnd = t0 + clamp(state.cfg.buildBudgetMs, 1, 20);
  let builds = 0;
  const touched = new Set();

  // Retry missing cells first (bounded), then the main queue.
  for (const def of defs) {
    const ring = ringFor(def.id);
    let retried = 0;
    for (const [key, at] of [...ring.retry]) {
      if (retried >= 8 || builds >= state.cfg.cellBudget) break;
      if (t0 < at) continue;
      ring.retry.delete(key);
      const [ccx, ccz] = key.split(',').map(Number);
      const out = await buildCell(api, world, ccx * def.cell, ccz * def.cell, def.cell);
      if (!out) { ring.retry.set(key, t0 + 250); continue; }
      ring.cells.set(key, out);
      retried++; builds++;
      touched.add(def.id);
    }
  }

  // Round-robin across rings (far first) so every ring gets cells on
  // the first ticks instead of waiting for the near ring to finish.
  const order = [...defs].reverse();
  let progress = true;
  while (progress && builds < state.cfg.cellBudget && api.now() < budgetEnd) {
    progress = false;
    for (const def of order) {
      if (builds >= state.cfg.cellBudget || api.now() >= budgetEnd) break;
      const ring = ringFor(def.id);
      if (!ring.queue.length) continue;
      const item = ring.queue.shift();
      const key = cellKey(item.gx / item.cell, item.gz / item.cell);
      const out = await buildCell(api, world, item.gx, item.gz, item.cell);
      if (!out) { ring.retry.set(key, t0 + 250); continue; }
      ring.cells.set(key, out);
      builds++;
      touched.add(def.id);
      progress = true;
    }
  }

  for (const def of defs) {
    if (!touched.has(def.id)) continue;
    const ring = ringFor(def.id);
    ring.version++;
    uploadRing(api, ring, def);
  }

  const queuedTotal = defs.reduce((a, d) => a + ringFor(d.id).queue.length, 0);
  state.stats.builds = builds;
  state.stats.ms = Math.round((api.now() - t0) * 10) / 10;
  state.stats.cells = 0;
  for (const ring of state.rings.values()) state.stats.cells += ring.cells.size;
  state.stats.chunks = chunkCount(world);
  if (state.pyMod && typeof state.pyMod.call === 'function') {
    try {
      const reply = await state.pyMod.call('py_stats', JSON.stringify({ built: builds, queued: queuedTotal, ms: state.stats.ms }));
      const data = typeof reply === 'string' ? JSON.parse(reply) : reply;
      if (data && typeof data.line === 'string') state.stats.pyLine = data.line;
    } catch { /* keep the last line */ }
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
// The game sets fogEnd = renderDistanceBlocks each frame and a far
// plane of max(256, renderDistanceBlocks * 2). At render distance 32
// that far plane is 1024 blocks, so ring 3 (to 768) fits. At render
// distance 8 the far plane is 256: rings past it would clip. The
// custom renderer below stretches fog and far plane while the mod is
// on, then restores them. setCamera runs before updateEnvironment in
// the game loop, so the far plane set here is what draws use.

let farSaved = null;

const lodRenderer = {
  updateEnvironment(stateArg) {
    // buildIn-style: this is LOD Levels' own hook. The host calls it
    // with the game state; we cannot call the built-in from here, so
    // the glue wraps the live renderer methods instead (see
    // installRenderer in activate). This object documents the seam.
    void stateArg;
  },
};

// Wrap the live renderer's two fog methods. Wrapping (not replacing)
// keeps every other part of the built-in renderer exactly as the
// game made it. The wrappers are removed on /lod off and on dispose.
function installLongFog(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { return false; }
  if (!renderer || renderer._lodLevelsWrapped) return !!renderer;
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
      // Rebuild the projection with a longer far plane when needed.
      // mat4.perspective is at gfx/math.js; the shared table may not
      // carry it, so do the smallest safe thing: leave proj alone
      // when the far plane already covers the rings, else rebuild
      // with the same near/fov/aspect the built-in used.
      const need = Math.max(256, farEnd * 1.05);
      const cur = this.proj && this.proj[14] !== undefined ? -1 / this.proj[14] : 0;
      if (cur > 0 && cur < need) {
        try {
          const shared = api.shared && api.shared();
          const mat4 = shared && shared.mat4;
          if (mat4 && typeof mat4.perspective === 'function' && this.view) {
            const D2R = Math.PI / 180;
            mat4.perspective(this.proj, (this.fov || 70) * D2R, this.aspect || 1, 0.05, need);
            if (mat4.multiply && this.viewProj) mat4.multiply(this.viewProj, this.proj, this.view);
          }
        } catch { /* keep the built-in projection */ }
      }
    }
    return out;
  };
  renderer._lodLevelsWrapped = { origUpdate, origCamera };
  return true;
}

function uninstallLongFog(api) {
  let renderer = null;
  try { const g = api.game(); renderer = g && g.renderer; } catch { renderer = null; }
  if (renderer && renderer._lodLevelsWrapped) {
    renderer.updateEnvironment = renderer._lodLevelsWrapped.origUpdate;
    renderer.setCamera = renderer._lodLevelsWrapped.origCamera;
    delete renderer._lodLevelsWrapped;
  }
  if (state.fogSaved && renderer && renderer.fog) {
    renderer.fog.start = state.fogSaved.start;
    renderer.fog.end = state.fogSaved.end;
  }
  state.fogSaved = null;
  farSaved = null;
}

// ------------------------------------------------------------ screens

class LodSettingsScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
  }

  init() {
    const api = state.api;
    const cfg = state.cfg;
    const W = this.width, H = this.height;
    const cx = W / 2, rowW = 220;
    let y = 28;
    const row = () => { const out = y; y += 24; return out; };

    this.buttons.push(new Button(0, cx - rowW / 2, row(), rowW, 20,
      'Far distance: ' + cfg.farDist + ' blocks',
      () => { cfg.farDist = clamp(cfg.farDist + 32 > 1024 ? 128 : cfg.farDist + 32, 128, 1024); refresh(this); api.chat('LOD far distance: ' + cfg.farDist + ' blocks'); }));

    this.buttons.push(new Slider(1, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Near start: ' + Math.round(16 + v * 176) + ' blocks',
      clamp((cfg.nearDist - 16) / 176, 0, 1),
      (v) => { cfg.nearDist = Math.round(16 + v * 176); }));

    this.buttons.push(new Slider(2, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Mid start: ' + Math.round(32 + v * 352) + ' blocks',
      clamp((cfg.midDist - 32) / 352, 0, 1),
      (v) => { cfg.midDist = Math.round(32 + v * 352); }));

    this.buttons.push(new Slider(3, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Build budget: ' + cfg.buildBudgetMs + ' ms/tick',
      clamp((cfg.buildBudgetMs - 1) / 19, 0, 1),
      (v) => { cfg.buildBudgetMs = Math.round(1 + v * 19); }));

    this.buttons.push(new Slider(4, cx - rowW / 2, row(), rowW, 20,
      (v) => 'Cells per tick: ' + cfg.cellBudget,
      clamp((cfg.cellBudget - 4) / 116, 0, 1),
      (v) => { cfg.cellBudget = Math.round(4 + v * 116); }));

    this.buttons.push(new Button(5, cx - rowW / 2, row(), rowW, 20,
      () => 'Show LOD: ' + (state.enabled ? 'On' : 'Off'),
      () => { setEnabled(api, !state.enabled); }));

    this.buttons.push(new Button(6, cx - rowW / 2, row(), rowW, 20,
      () => 'Debug overlay: ' + (cfg.debug ? 'On' : 'Off'),
      () => { cfg.debug = !cfg.debug; }));

    this.buttons.push(new Button(7, cx - rowW / 2, row(), rowW, 20, 'Rebuild now', () => {
      api.chat('LOD Levels: rebuilding rings');
      clearRings(api);
      state.lastChunkKey = '';
    }));

    const saveY = y + 6;
    this.buttons.push(new Button(8, cx - rowW - 4, saveY, rowW / 2, 20, 'Save & close', () => {
      state.cfg.enabled = state.enabled;
      saveConfig(api);
      api.chat('LOD Levels: settings saved');
      this.close();
    }));
    this.buttons.push(new Button(9, cx + 4, saveY, rowW / 2, 20, 'Cancel', () => this.close()));

    function refresh(screen) {
      screen.buttons = [];
      screen.init();
    }
  }

  renderContent(gui) {
    gui.textCentered('LOD Levels settings', this.width / 2, 14, 0xffffa0, true);
    gui.textCentered('Near detail ends at the chunk edge. Rings start after it.', this.width / 2, this.height - 12, 0x808080, false);
  }
}

class LodDebugScreen extends Screen {
  constructor(game, parent) {
    super(game);
    this.parent = parent || null;
    this.background = 'dirt';
    this.tickCount = 0;
  }

  init() {
    const cx = this.width / 2;
    this.buttons.push(new Button(0, cx - 100, this.height - 36, 200, 20, 'Close', () => this.close()));
  }

  tick() {
    super.tick();
    this.tickCount++;
  }

  renderContent(gui) {
    const s = state.stats;
    const lines = [
      'LOD Levels debug',
      '',
      'Enabled: ' + (state.enabled ? 'yes' : 'no'),
      'Loaded chunks: ' + s.chunks,
      'Built cells: ' + s.cells,
      'Triangles: ' + s.tris.toLocaleString(),
      'Cells built last tick: ' + s.builds,
      'Mesh uploads: ' + s.uploads,
      'Rust core: ' + (s.rust || 'not started'),
      'Python planner: ' + (s.py || 'not started'),
      'Kotlin planner: source only (kotlin/LodPlan.kt)',
      state.stats.pyLine ? 'Python: ' + state.stats.pyLine : '',
      '',
      'Rings (cells / triangles):',
    ];
    for (const [id, ring] of [...state.rings.entries()].sort()) {
      lines.push('  ' + id + ': ' + ring.cells.size + ' cells, ' + ring.triCount + ' tris, queued ' + ring.queue.length + ', retry ' + ring.retry.size);
    }
    lines.push('');
    lines.push('Near start: ' + state.cfg.nearDist + ' blocks, mid: ' + state.cfg.midDist + ', far: ' + state.cfg.farDist);
    lines.push('Refreshes every tick. Press Close to exit.');
    let y = 28;
    for (const line of lines) {
      if (!line) continue;
      gui.text(line, 24, y, line === 'LOD Levels debug' ? 0xffffa0 : 0xffffff, line === 'LOD Levels debug');
      y += 11;
    }
  }
}

// ------------------------------------------------------------ commands

function setEnabled(api, on) {
  state.enabled = !!on;
  state.cfg.enabled = state.enabled;
  if (state.enabled) installLongFog(api);
  else uninstallLongFog(api);
}

function handleChat(api, game, text) {
  const trimmed = String(text || '').trim();
  if (!trimmed.toLowerCase().startsWith('/lod')) return false;
  const parts = trimmed.slice(4).trim().toLowerCase().split(/\s+/).filter(Boolean);
  const cmd = parts[0] || '';

  const openSettings = () => {
    try { api.openScreen('lod-levels-settings'); }
    catch (e) { api.chat('LOD settings unavailable: ' + (e && e.message ? e.message : e)); }
  };

  if (cmd === '') { openSettings(); return true; }
  if (cmd === 'on' || cmd === 'enable') {
    setEnabled(api, true);
    state.lastChunkKey = '';
    api.chat('LOD Levels: on (far ' + state.cfg.farDist + ' blocks, Rust ' + (state.stats.rust || '?') + ', Python ' + (state.stats.py || '?') + ')');
    return true;
  }
  if (cmd === 'off' || cmd === 'disable') {
    setEnabled(api, false);
    api.chat('LOD Levels: off. Fog and far plane restored. Chunk LOD still applies.');
    return true;
  }
  if (cmd === 'clear' || cmd === 'rebuild') {
    clearRings(api);
    state.lastChunkKey = '';
    api.chat('LOD Levels: rings cleared, rebuilding');
    return true;
  }
  if (cmd === 'stats') {
    const s = state.stats;
    api.chat('LOD: ' + s.cells + ' cells, ' + s.tris + ' tris, ' + s.uploads + ' uploads, ' + s.chunks + ' chunks loaded, Rust ' + (s.rust || '?') + ', Python ' + (s.py || '?'));
    return true;
  }
  if (cmd === 'debug') {
    try { api.openScreen('lod-levels-debug'); }
    catch (e) { api.chat('LOD debug unavailable: ' + (e && e.message ? e.message : e)); }
    return true;
  }
  if (cmd === 'help') {
    api.chat('LOD commands: /lod  /lod on  /lod off  /lod clear  /lod stats  /lod debug');
    return true;
  }
  api.chat('LOD: unknown command "' + cmd + '". Try /lod help');
  return true;
}

function overlayTick(api) {
  if (!state.enabled || !state.cfg.debug) return;
  let g = null;
  try { g = api.game(); } catch { return; }
  if (!g || !g.inWorld) return;
  const s = state.stats;
  try { api.actionBar('LOD ' + s.cells + ' cells · ' + s.tris + ' tris'); } catch { /* no hud */ }
}

// ------------------------------------------------------------ activate

export async function activate(api) {
  if (state.api) return 'already active';
  state.api = api;
  loadConfig(api);
  state.drawFn = makeDrawFn(api);

  // Rust core (best effort; JS maths is the fallback).
  try {
    const core = await startRust();
    if (core) {
      state.rustCore = core;
      state.stats.rust = 'rust wasm v' + core.version;
      api.log('lod-levels: Rust core ready (v' + core.version + ')');
    } else {
      state.stats.rust = 'js fallback (no wasm globals)';
    }
  } catch (e) {
    state.stats.rust = 'js fallback';
    api.log('lod-levels: Rust core unavailable, using JavaScript maths: ' + (e && e.message ? e.message : e));
  }

  // Python planner (best effort; JS maths is the fallback). The host's
  // loadPythonModule writes pack files into Pyodide and registers
  // py_plan/py_color/py_stats. When the host page does not expose it
  // on the api, the planner stays in JavaScript and the stats say so.
  try {
    const loadPy = api.loadPythonModule || (typeof globalThis !== 'undefined' && globalThis.__mcLoadPythonModule) || null;
    let files = null;
    try { files = typeof api.packFiles === 'function' ? api.packFiles() : globalThis.__mcPackFiles || null; } catch { files = null; }
    if (typeof loadPy === 'function' && files && files.get('python/lod_plan.py')) {
      const src = new TextDecoder().decode(files.get('python/lod_plan.py'));
      const pack = await loadPy(src, files, null);
      if (pack && typeof pack.activate === 'function') { try { await pack.activate(api); } catch { /* helper without mc_activate stays usable */ } }
      state.pyMod = pack;
      state.stats.py = 'python';
      api.log('lod-levels: Python planner ready');
    } else {
      state.stats.py = 'js fallback';
    }
  } catch (e) {
    state.stats.py = 'js fallback';
    api.log('lod-levels: Python planner unavailable, using JavaScript: ' + (e && e.message ? e.message : e));
  }

  api.registerScreen('lod-levels-settings', (game, parent) => new LodSettingsScreen(game, parent));
  api.registerScreen('lod-levels-debug', (game, parent) => new LodDebugScreen(game, parent));

  const off = (fn) => { if (typeof fn === 'function') state.offFns.push(fn); };

  // tickWork is async (Python calls); the hook contract allows a
  // promise: a slow plan never blocks the next tick because the
  // guard below drops overlapping runs.
  let tickBusy = false;
  off(api.onTick((a) => {
    if (tickBusy) return;
    tickBusy = true;
    tickWork(a).then(() => { tickBusy = false; }, () => { tickBusy = false; });
    overlayTick(a);
  }));
  off(api.onChat((a, g, text) => handleChat(a, g, text)));
  off(api.onWorldStart(() => {
    state.lastChunkKey = '';
    api.chat('LOD Levels loaded. Type /lod for settings.');
  }));
  off(api.onWorldStop(() => {
    clearRings(api);
    state.lastChunkKey = '';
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
    if (!renderer || !Array.isArray(renderer.extraDraws)) return;
    if (!renderer.extraDraws.includes(state.drawFn)) {
      state.drawFn.order = 5; // before weather (12) and particles (11)
      renderer.extraDraws.push(state.drawFn);
    }
    if (state.enabled) installLongFog(api);
  };
  off(api.onWorldStart(attachDraw));
  off(api.onFrame(() => attachDraw()));

  if (state.enabled) installLongFog(api);

  api.chat('LOD Levels ready. /lod opens settings, /lod stats shows counts.');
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
  if (use && typeof use.setRenderer === 'function') {
    try { use.setRenderer(null); } catch { /* nothing installed */ }
  }
  state.rustCore = null;
  state.pyMod = null;
  state.api = null;
}
