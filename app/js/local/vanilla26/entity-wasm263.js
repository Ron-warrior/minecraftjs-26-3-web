// entity-wasm263.js — live bridge to the Rust entity kernels (26.3).
//
// The kernels work on a paged 16x16x16 section cache in wasm memory, filled
// from the live world through env.getSection / env.getBlock, so mobs, items
// and projectiles are simulated anywhere in the loaded world with no fixed
// window. The 32x48x32 dense helpers remain in the Rust kernel for the old
// entity-diff harness; this bridge always uses the paged path.
//
// Memory layout: fixed arenas below 30 MiB + sim bridge (ends 33,038,336),
// then this bridge scratch (~22.6 MiB, raised caps + villager stock) up to
// ~53.6 MiB inside the 56 MiB initial wasm memory so the buffer never grows
// and detaches views held by the other bridges.
import { mcrsSync } from '../../../mcrs/loader.js';

export const ENTITY_NX = 32;
export const ENTITY_NY = 48;
export const ENTITY_NZ = 32;
export const ENTITY_NCHX = 2;
export const ENTITY_NCHZ = 2;
export const ENTITY_MAX_MOBS = 4096;
export const ENTITY_MAX_SPAWN = 64;
export const ENTITY_MAX_ITEMS = 4096;
export const ENTITY_MAX_PROJ = 4096;
export const ENTITY_MAX_EV = 1024;
export const ENTITY_VILLAGER_SLOTS = 8;
export const ENTITY_MOB_STRIDE = 32;
export const ENTITY_ITEM_STRIDE = 12;
export const ENTITY_PROJ_STRIDE = 16;
export const ENTITY_EV_STRIDE = 12;
export const ENTITY_MOBX_STRIDE = 64;
export const ENTITY_PROJX_STRIDE = 8;

export const PAGES = 2048;
export const PAGE_DIR_SLOTS = 4096;
export const SKY_CHUNKS = 256;
export const SKY_DIR_SLOTS = 512;
export const WORLD_MIN_Y = -64;
export const WORLD_MAX_Y = 319;

export const MOB = {
  ID: 0, TYPE: 1, X: 2, Y: 3, Z: 4, YAW: 5, VX: 6, VY: 7, VZ: 8,
  HEALTH: 9, AGE: 10, ONGROUND: 11, ATKCD: 12, FUSE: 13, WANDERT: 14,
  WX: 15, WZ: 16, PANIC: 17, ANGER: 18, LOVE: 19, COOL: 20, BABY: 21,
  SIZE: 22, RABBITTYPE: 23, BURNT: 24, DROWNT: 25, LEAPCD: 26, EGGT: 27,
  DEAD: 28, WITHER: 29, TAME: 30, PERSISTED: 31,
};
export const MOBX = {
  FLAGS: 0, CARRIED: 1, FLEECE: 2, CATTYPE: 3, PROF: 4, TRADESEED: 5,
  WILLING: 6, TARGET: 7, OWNER: 8, TELECD: 9, THROWCD: 10, DRINKCD: 11,
  BEAMCD: 12, SPELLCD: 13, BURST: 14, BURSTT: 15, GRAZET: 16, DOORT: 17,
  DOORSTAGE: 18, RIDER: 19, RIDEROF: 20, RIDING: 21, LIFE: 22, PHASE: 23,
  SWOOPCD: 24, HITCD: 25, STRENGTH: 26, COAT: 27, VARIANT: 28, ARMOR: 29,
  MOIST: 30, PUFF: 31, DIGT: 32, HOMEX: 33, HOMEZ: 34, HASEGG: 35,
  PHANTOMSIZE: 36, TEMPER: 37, MAXTEMPER: 38, EFFECTS: 40, FX_TIMER: 41,
  SPITCD: 42, SHOOTCD: 43, CHARGE: 44, FLYPHASE: 45, FLYT: 46,
};
export const ITEM = {
  ID: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, AGE: 7, DEAD: 8,
  ITEMID: 9, COUNT: 10, DAMAGE: 11,
};
export const PROJ = {
  KIND: 0, X: 1, Y: 2, Z: 3, VX: 4, VY: 5, VZ: 6, AGE: 7, STUCK: 8,
  STUCKAGE: 9, BASEDMG: 10, FROMPLAYER: 11, CREATIVE: 12, SLOW: 13,
  OWNER: 14, LIFE: 15,
};

const SIM_END = 30 * 1024 * 1024 + 1544 * 1024; // 33,038,336
export const ENTITY_BASE = SIM_END;

const align8 = (n) => (n + 7) & ~7;
const align16 = (n) => (n + 15) & ~15;

const PTRS = (() => {
  let p = ENTITY_BASE;
  const out = {};
  const take = (key, bytes, align = 8) => {
    p = align === 16 ? align16(p) : align8(p);
    out[key] = p;
    p += bytes;
  };
  // Kept for compatibility with old tests / scratch introspection.
  take('world', ENTITY_NX * ENTITY_NY * ENTITY_NZ * 2, 16);
  take('loaded', ENTITY_NCHX * ENTITY_NCHZ, 8);
  take('solid', 4096, 16);
  take('sky', 4096, 16);
  take('opaque', 4096, 16);
  take('ents', ENTITY_MAX_MOBS * ENTITY_MOB_STRIDE * 8, 8);
  take('spawns', ENTITY_MAX_SPAWN * ENTITY_MOB_STRIDE * 8, 8);
  take('items', ENTITY_MAX_ITEMS * ENTITY_ITEM_STRIDE * 8, 8);
  take('proj', ENTITY_MAX_PROJ * ENTITY_PROJ_STRIDE * 8, 8);
  take('events', ENTITY_MAX_EV * ENTITY_EV_STRIDE * 8, 8);
  take('rng', 8, 8);
  take('ph', 8, 8);
  take('eid', 8, 8);
  take('counts', 8, 4);
  // New paged-world / extras scratch.
  take('mobExtra', ENTITY_MAX_MOBS * ENTITY_MOBX_STRIDE * 8, 8);
  take('spawnExtra', ENTITY_MAX_SPAWN * ENTITY_MOBX_STRIDE * 8, 8);
  take('projExtra', ENTITY_MAX_PROJ * ENTITY_PROJX_STRIDE * 8, 8);
  take('projMobs', ENTITY_MAX_MOBS * ENTITY_MOB_STRIDE * 8, 8);
  take('rowLoaded', ENTITY_MAX_MOBS, 8);
  take('vstock', ENTITY_MAX_MOBS * ENTITY_VILLAGER_SLOTS * 2 * 8, 8);
  take('shots', 256 * 2 * 8, 8);
  take('pages', PAGES * 4096 * 2, 16);
  take('pageDir', PAGE_DIR_SLOTS * 4 * 4, 8);
  take('skyTop', SKY_CHUNKS * 256 * 2, 8);
  take('skyDir', SKY_DIR_SLOTS * 4 * 4, 8);
  out.end = p;
  out.bytes = p - ENTITY_BASE;
  return out;
})();

export const ENTITY_SCRATCH = {
  base: ENTITY_BASE, end: PTRS.end, bytes: PTRS.bytes, ptrs: { ...PTRS },
  paged: {
    pages: PAGES, pageDirSlots: PAGE_DIR_SLOTS, skyChunks: SKY_CHUNKS,
    skyDirSlots: SKY_DIR_SLOTS, minY: WORLD_MIN_Y, maxY: WORLD_MAX_Y,
  },
};

function deriveTables(source) {
  const solid = new Uint8Array(4096);
  const sky = new Uint8Array(4096);
  const opaque = new Uint8Array(4096);
  if (!source) return { solid, sky, opaque };
  const get = typeof source === 'function' ? source : (id) => source[id];
  for (let id = 0; id < 4096; id++) {
    const b = get(id);
    if (!b) continue;
    solid[id] = id !== 0 && !b.isLiquid && b.boundingBox === 'block' ? 1 : 0;
    sky[id] = b.transparent === false ? 1 : 0;
    opaque[id] = b.opaque ? 1 : 0;
  }
  return { solid, sky, opaque };
}

function hashPage(cx, sy, cz) {
  return (((cx | 0) * 73856093) ^ ((sy | 0) * 83492791) ^ ((cz | 0) * 19349663)) >>> 0;
}

export function createEntityWasm263(opts = {}) {
  const env = opts || {};
  const minY = Number.isFinite(env.minY) ? env.minY | 0 : WORLD_MIN_Y;
  const maxY = Number.isFinite(env.maxY) ? env.maxY | 0 : WORLD_MAX_Y;
  const info = { used: false, error: null, base: ENTITY_BASE, end: PTRS.end, bytes: PTRS.bytes, paged: true };
  const stats = {
    mobs: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
    items: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
    proj: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
    world: { fills: 0, pages: 0, chunks: 0 },
  };
  stats.world.timing = { calls: 0, mobs: 0, fillMs: 0, rustMs: 0, totalMs: 0, pages: 0, chunks: 0, fillCalls: 0, getMs: 0, copyMs: 0, skyMs: 0, dirMs: 0 };
  let ready = false;
  let api = null;
  let raw = null;
  let fnMobsTick = null, fnMobsHurt = null, fnItemsTick = null, fnProjTick = null;
  let buf = null;
  let solidView = null, skyView = null, opaqueView = null;
  let entsView = null, spawnsView = null, itemsView = null, projView = null, evView = null;
  let mobExtraView = null, spawnExtraView = null, projExtraView = null, projMobsView = null;
  let rowLoadedView = null, vstockView = null, pagesView = null, pageDirView = null, skyTopView = null, skyDirView = null;
  let rngView = null, phView = null, eidView = null, cntView = null, shotsView = null;
  let tables = deriveTables(env.tables ? null : (env.blocks || env.blockDef || null));
  if (env.tables) {
    for (const k of ['solid', 'sky', 'opaque']) {
      if (env.tables[k] && env.tables[k].length === 4096) tables[k].set(env.tables[k]);
    }
  }
  let grid = null;
  const skyCache = new Map();
  // Persistent paged-world cache: pages/sky slots stay mapped between ticks.
  // fillWorld only copies sections that are new or whose chunk version changed.
  // Previously every tick of every entity tick cleared the directory and
  // recopied every section around every mob (60+ ms/tick around ocean spawns).
  let pageCount = 0;
  let skyCount = 0;
  const pageMap = new Map(); // 'cx,sy,cz' -> { pi, ver }
  const skyMap = new Map();  // 'cx,cz' -> { si, ver }

  function fail(e) {
    info.error = String((e && e.message) || e);
    info.used = false;
    ready = false;
  }

  function ensure() {
    const mem = api.mcrsMemory();
    let b = mem.buffer;
    if (b.byteLength < PTRS.end) {
      mem.grow(Math.ceil((PTRS.end - b.byteLength) / 65536));
      b = mem.buffer;
    }
    if (b !== buf) {
      buf = b;
      solidView = new Uint8Array(b, PTRS.solid, 4096);
      skyView = new Uint8Array(b, PTRS.sky, 4096);
      opaqueView = new Uint8Array(b, PTRS.opaque, 4096);
      entsView = new Float64Array(b, PTRS.ents, ENTITY_MAX_MOBS * ENTITY_MOB_STRIDE);
      spawnsView = new Float64Array(b, PTRS.spawns, ENTITY_MAX_SPAWN * ENTITY_MOB_STRIDE);
      itemsView = new Float64Array(b, PTRS.items, ENTITY_MAX_ITEMS * ENTITY_ITEM_STRIDE);
      projView = new Float64Array(b, PTRS.proj, ENTITY_MAX_PROJ * ENTITY_PROJ_STRIDE);
      evView = new Float64Array(b, PTRS.events, ENTITY_MAX_EV * ENTITY_EV_STRIDE);
      rngView = new BigUint64Array(b, PTRS.rng, 1);
      phView = new Float64Array(b, PTRS.ph, 1);
      eidView = new Float64Array(b, PTRS.eid, 1);
      cntView = new Uint32Array(b, PTRS.counts, 2);
      mobExtraView = new Float64Array(b, PTRS.mobExtra, ENTITY_MAX_MOBS * ENTITY_MOBX_STRIDE);
      spawnExtraView = new Float64Array(b, PTRS.spawnExtra, ENTITY_MAX_SPAWN * ENTITY_MOBX_STRIDE);
      projExtraView = new Float64Array(b, PTRS.projExtra, ENTITY_MAX_PROJ * ENTITY_PROJX_STRIDE);
      projMobsView = new Float64Array(b, PTRS.projMobs, ENTITY_MAX_MOBS * ENTITY_MOB_STRIDE);
      rowLoadedView = new Uint8Array(b, PTRS.rowLoaded, ENTITY_MAX_MOBS);
      vstockView = new Float64Array(b, PTRS.vstock, ENTITY_MAX_MOBS * ENTITY_VILLAGER_SLOTS * 2);
      shotsView = new Float64Array(b, PTRS.shots, 256 * 2);
      pagesView = new Uint16Array(b, PTRS.pages, PAGES * 4096);
      pageDirView = new Int32Array(b, PTRS.pageDir, PAGE_DIR_SLOTS * 4);
      skyTopView = new Int16Array(b, PTRS.skyTop, SKY_CHUNKS * 256);
      skyDirView = new Int32Array(b, PTRS.skyDir, SKY_DIR_SLOTS * 4);
      solidView.set(tables.solid);
      skyView.set(tables.sky);
      opaqueView.set(tables.opaque);
    }
  }

  function setupKernels() {
    if (typeof raw.entity_world_paged_setup === 'function') {
      const rc = raw.entity_world_paged_setup(
        PTRS.pages, PAGES, PTRS.pageDir, PAGE_DIR_SLOTS,
        PTRS.skyTop, SKY_CHUNKS, PTRS.skyDir, SKY_DIR_SLOTS, minY, maxY,
      );
      if (rc !== 0) throw new Error('entity_world_paged_setup rc ' + rc);
    }
    if (typeof raw.entity_mobs_extra_setup === 'function') {
      raw.entity_mobs_extra_setup(PTRS.mobExtra, ENTITY_MAX_MOBS, ENTITY_MOBX_STRIDE);
    }
    if (typeof raw.entity_mobs_spawn_extra_setup === 'function') {
      raw.entity_mobs_spawn_extra_setup(PTRS.spawnExtra, ENTITY_MAX_SPAWN, ENTITY_MOBX_STRIDE);
    }
    if (typeof raw.entity_proj_extra_setup === 'function') {
      raw.entity_proj_extra_setup(PTRS.projExtra, ENTITY_MAX_PROJ, ENTITY_PROJX_STRIDE);
    }
    if (typeof raw.entity_mobs_villager_setup === 'function') {
      raw.entity_mobs_villager_setup(PTRS.vstock, ENTITY_MAX_MOBS, ENTITY_VILLAGER_SLOTS);
    }
    if (typeof raw.entity_mobs_shots_setup === 'function') {
      raw.entity_mobs_shots_setup(PTRS.shots, 256);
    }
  }

  // Host look direction + mob-griefing rule for the Rust special-mob kernels.
  function writeHostOpts(ctx = {}) {
    if (typeof raw.entity_mobs_host_setup !== 'function') return;
    const yaw = Number.isFinite(Number(ctx.playerYaw)) ? Number(ctx.playerYaw) : 0;
    const pitch = Number.isFinite(Number(ctx.playerPitch)) ? Number(ctx.playerPitch) : 0;
    const grief = ctx.mobGriefing === undefined ? 1 : (ctx.mobGriefing ? 1 : 0);
    raw.entity_mobs_host_setup(yaw, pitch, grief);
    if (typeof raw.entity_mobs_host_setup2 === 'function') {
      let flags = 0;
      if (ctx.sneaking) flags |= 1;
      if (ctx.sprinting) flags |= 2;
      if (ctx.goldArmor) flags |= 4;
      if (ctx.fishHeld) flags |= 8;
      if (ctx.steered) flags |= 16;
      if (ctx.noHarm) flags |= 32;
      const rh = Number.isFinite(Number(ctx.ridingHorse)) ? Number(ctx.ridingHorse) : -1;
      const rs = Number.isFinite(Number(ctx.ridingStrider)) ? Number(ctx.ridingStrider) : -1;
      raw.entity_mobs_host_setup2(rh, rs, flags);
    }
  }

  function writeShots(shots) {
    if (!shotsView) return;
    shotsView.fill(0, 0, 256 * 2);
    if (!Array.isArray(shots)) return;
    const n = Math.min(shots.length, 256);
    for (let i = 0; i < n; i++) {
      const p = shots[i];
      if (!p) continue;
      shotsView[i * 2] = Number.isFinite(p[0]) ? p[0] : 0;
      shotsView[i * 2 + 1] = Number.isFinite(p[1]) ? p[1] : 0;
    }
  }

  // Per-mob villager inventory <-> Rust buffer (8 slots x [id, count]).
  function writeVillagers(villagers, n) {
    if (!vstockView) return;
    vstockView.fill(0, 0, n * ENTITY_VILLAGER_SLOTS * 2);
    if (!Array.isArray(villagers)) return;
    const rowsN = Math.min(n, villagers.length);
    for (let i = 0; i < rowsN; i++) {
      const inv = villagers[i];
      if (!Array.isArray(inv) || !inv.length) continue;
      let slot = 0;
      const put = (id, count) => {
        if (!(id > 0) || !(count > 0) || slot >= ENTITY_VILLAGER_SLOTS) return;
        const o = (i * ENTITY_VILLAGER_SLOTS + slot) * 2;
        vstockView[o] = id;
        vstockView[o + 1] = count;
        slot++;
      };
      if (typeof inv[0] === 'object') {
        for (const sl of inv) {
          if (!sl) continue;
          put(Array.isArray(sl) ? sl[0] : sl.id, Array.isArray(sl) ? sl[1] : sl.count);
        }
      } else if (inv.length >= 2) {
        for (let k = 0; k + 1 < inv.length; k += 2) put(inv[k], inv[k + 1]);
      }
    }
  }

  function readVillagers(n) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const slots = [];
      if (vstockView) {
        for (let s = 0; s < ENTITY_VILLAGER_SLOTS; s++) {
          const o = (i * ENTITY_VILLAGER_SLOTS + s) * 2;
          const id = vstockView[o], count = vstockView[o + 1];
          if (id > 0 && count > 0) slots.push([id, count]);
        }
      }
      out[i] = slots;
    }
    return out;
  }

  function setTables(t) {
    if (!t) return;
    for (const k of ['solid', 'sky', 'opaque']) {
      if (t[k] && t[k].length === 4096) tables[k] = Uint8Array.from(t[k]);
    }
    if (ready) {
      ensure();
      solidView.set(tables.solid);
      skyView.set(tables.sky);
      opaqueView.set(tables.opaque);
    }
  }

  try {
    api = env.api || mcrsSync();
    if (!api || api.impl !== 'wasm') throw new Error('wasm core unavailable');
    if (typeof api.mcrsMemory !== 'function') throw new Error('core has no mcrsMemory');
    raw = api.raw || api;
    fnMobsTick = typeof raw.entity_mobs_tick === 'function' ? raw.entity_mobs_tick.bind(raw) : null;
    fnMobsHurt = typeof raw.entity_mobs_hurt === 'function' ? raw.entity_mobs_hurt.bind(raw) : null;
    fnItemsTick = typeof raw.entity_items_tick === 'function' ? raw.entity_items_tick.bind(raw) : null;
    if (typeof raw.entity_projectiles_tick_ext === 'function') {
      fnProjTick = raw.entity_projectiles_tick_ext.bind(raw);
    } else if (typeof raw.entity_projectiles_tick === 'function') {
      fnProjTick = raw.entity_projectiles_tick.bind(raw);
    }
    if (!fnMobsTick || !fnMobsHurt || !fnItemsTick || !fnProjTick) {
      throw new Error('core has no entity_* exports');
    }
    ensure();
    setupKernels();
    info.used = true;
    ready = true;
  } catch (e) {
    fail(e);
  }

  function readEvents(count) {
    const out = [];
    const n = Math.min(Math.max(0, count | 0), ENTITY_MAX_EV);
    for (let i = 0; i < n; i++) {
      const row = new Array(ENTITY_EV_STRIDE);
      for (let k = 0; k < ENTITY_EV_STRIDE; k++) row[k] = evView[i * ENTITY_EV_STRIDE + k];
      out.push(row);
    }
    return out;
  }

  function normRow(row, stride) {
    const out = new Array(stride);
    for (let k = 0; k < stride; k++) out[k] = Number(row && row[k] !== undefined ? row[k] : 0);
    return out;
  }

  function writeRows(view, rows, stride, cap) {
    const n = Math.min(rows.length, cap);
    for (let i = 0; i < n; i++) {
      const r = rows[i];
      const o = i * stride;
      for (let k = 0; k < stride; k++) view[o + k] = Number.isFinite(r?.[k]) ? r[k] : 0;
    }
    return n;
  }

  function readRows(view, n, stride) {
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const row = new Array(stride);
      const o = i * stride;
      for (let k = 0; k < stride; k++) row[k] = view[o + k];
      out[i] = row;
    }
    return out;
  }

  function writeExtras(view, extras, n, stride) {
    if (!extras) {
      view.fill(0);
      return;
    }
    const flat = extras.length >= n * stride && !Array.isArray(extras[0]);
    for (let i = 0; i < n; i++) {
      const src = flat ? null : extras[i];
      const o = i * stride;
      for (let k = 0; k < stride; k++) {
        const v = flat ? extras[i * stride + k] : src?.[k];
        view[o + k] = Number.isFinite(v) ? v : 0;
      }
    }
  }

  function readExtras(view, idxs, stride) {
    const out = [];
    for (const i of idxs) {
      const row = new Array(stride);
      const o = i * stride;
      for (let k = 0; k < stride; k++) row[k] = view[o + k];
      out.push(row);
    }
    return out;
  }

  function getSection(cx, cz, sy) {
    if (typeof env.getSection === 'function') {
      const s = env.getSection(cx, cz, sy);
      if (s && s.length === 4096) return s;
      if (s) return null;
    }
    const gb = env.getBlock;
    if (typeof gb !== 'function') return null;
    if (typeof env.isLoaded === 'function' && !env.isLoaded(cx, cz)) return null;
    const out = new Uint16Array(4096);
    const bx = cx * 16, by = sy * 16 - 64, bz = cz * 16;
    let i = 0;
    for (let ly = 0; ly < 16; ly++) {
      const wy = by + ly;
      for (let lz = 0; lz < 16; lz++) {
        const wz = bz + lz;
        for (let lx = 0; lx < 16; lx++) out[i++] = (gb(bx + lx, wy, wz) || 0) & 0xffff;
      }
    }
    return out;
  }

  // Fill paged sections + sky tops around all given points (rows and player).
  // The directory is persistent: unchanged sections are reused in place and
  // only new/changed sections are copied from env.getSection.
  function fillWorld(points) {
    if (!ready) return;
    const __now = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : 0);
    const __ft0 = __now();
    ensure();
    stats.world.fills++;
    if (stats.world.timing) stats.world.timing.fillCalls++;
    const chunkInfo = new Map(); // key -> {cx,cz,minSy,maxSy}
    const addPoint = (x, y, z) => {
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
      const cy = Number.isFinite(y) ? Math.floor(y) : 64;
      const sy = Math.max(0, Math.min(23, Math.floor((cy + 64) / 16)));
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const key = (cx + dx) + ',' + (cz + dz);
          let c = chunkInfo.get(key);
          if (!c) {
            c = { cx: cx + dx, cz: cz + dz, minSy: sy, maxSy: sy, primary: dx === 0 && dz === 0 };
            chunkInfo.set(key, c);
          } else if (dx === 0 && dz === 0) {
            c.primary = true;
          }
          if (dx === 0 && dz === 0) {
            if (sy < c.minSy) c.minSy = sy;
            if (sy > c.maxSy) c.maxSy = sy;
          }
        }
      }
    };
    for (const p of points) addPoint(p[0], p[1], p[2]);
    if (!chunkInfo.size) addPoint(0, 64, 0);

    let chunks = [...chunkInfo.values()].sort((a, b) => (Number(b.primary) - Number(a.primary)) || (a.cz - b.cz) || (a.cx - b.cx));
    if (chunks.length > SKY_CHUNKS) chunks = chunks.slice(0, SKY_CHUNKS);

    // Resolve chunk versions once per call.
    const verOf = new Map();
    const chunkVer = (cx, cz) => {
      const k = cx + ',' + cz;
      if (verOf.has(k)) return verOf.get(k);
      const v = typeof env.chunkVersion === 'function' ? env.chunkVersion(cx, cz) : null;
      verOf.set(k, v === undefined ? null : v);
      return v === undefined ? null : v;
    };
    const loadedOf = new Map();
    const chunkLoaded = (cx, cz) => {
      const k = cx + ',' + cz;
      if (loadedOf.has(k)) return loadedOf.get(k);
      const v = typeof env.isLoaded === 'function' ? !!env.isLoaded(cx, cz) : true;
      loadedOf.set(k, v);
      return v;
    };

    // Collect the sections needed by this call, de-duplicated.
    const needed = [];
    const sectionSeen = new Set();
    for (const c of chunks) {
      if (!chunkLoaded(c.cx, c.cz)) continue;
      const lo = Math.max(0, Math.min(23, c.minSy - 3));
      const hi = Math.max(0, Math.min(23, c.maxSy + 3));
      const ver = chunkVer(c.cx, c.cz);
      for (let sy = lo; sy <= hi; sy++) {
        const key = c.cx + ',' + sy + ',' + c.cz;
        if (sectionSeen.has(key)) continue;
        sectionSeen.add(key);
        needed.push({ cx: c.cx, cz: c.cz, sy, key, ver });
      }
    }

    // If new pages would exceed the 2048-page scratch cap, start a fresh
    // directory for the current view. (Old offscreen pages are dropped.)
    let newPages = 0;
    for (const n of needed) if (!pageMap.has(n.key)) newPages++;
    if (pageCount + newPages > PAGES) {
      pageDirView.fill(-1); pageMap.clear(); pageCount = 0;
    }

    let copied = 0;
    for (const n of needed) {
      let ent = pageMap.get(n.key);
      if (ent && ent.ver === n.ver) continue; // unchanged: reuse page
      const __g0 = __now();
      const sec = getSection(n.cx, n.cz, n.sy);
      if (stats.world.timing) stats.world.timing.getMs += __now() - __g0;
      if (!ent) {
        if (!sec || pageCount >= PAGES) continue;
        const pi = pageCount++;
        let slot = hashPage(n.cx, n.sy, n.cz) & (PAGE_DIR_SLOTS - 1);
        for (let probe = 0; probe < PAGE_DIR_SLOTS; probe++) {
          if (pageDirView[slot * 4 + 3] < 0) break;
          slot = (slot + 1) & (PAGE_DIR_SLOTS - 1);
        }
        pageDirView[slot * 4] = n.cx;
        pageDirView[slot * 4 + 1] = n.sy;
        pageDirView[slot * 4 + 2] = n.cz;
        pageDirView[slot * 4 + 3] = pi;
        ent = { pi, ver: n.ver };
        pageMap.set(n.key, ent);
        const __c0 = __now();
        pagesView.set(sec, pi * 4096);
        if (stats.world.timing) stats.world.timing.copyMs += __now() - __c0;
        copied++;
      } else {
        const __c0 = __now();
        if (sec) pagesView.set(sec, ent.pi * 4096);
        else pagesView.fill(0, ent.pi * 4096, (ent.pi + 1) * 4096);
        if (stats.world.timing) stats.world.timing.copyMs += __now() - __c0;
        ent.ver = n.ver;
        copied++;
      }
    }

    // Sky tops: persistent slots, recomputed only when a chunk version changes.
    let skyNew = 0;
    for (const c of chunks) {
      const ck = c.cx + ',' + c.cz;
      if (!skyMap.has(ck)) skyNew++;
    }
    if (skyCount + skyNew > SKY_CHUNKS) {
      skyDirView.fill(-1); skyMap.clear(); skyCount = 0;
    }
    let skyInserted = 0;
    for (const c of chunks) {
      if (!chunkLoaded(c.cx, c.cz)) continue;
      const __s0 = __now();
      const ck = c.cx + ',' + c.cz;
      const ver = chunkVer(c.cx, c.cz);
      let ent = skyMap.get(ck);
      let tops;
      if (ent) {
        const cached = skyCache.get(ck);
        if (cached && cached.ver === ver) {
          tops = cached.tops;
        } else {
          tops = new Int16Array(256);
          tops.fill(-32768);
          const secs = new Map();
          for (let sy = 0; sy <= 23; sy++) {
            const s = getSection(c.cx, c.cz, sy);
            if (s) secs.set(sy, s);
          }
          for (let sy = 23; sy >= 0; sy--) {
            const s = secs.get(sy);
            if (!s) continue;
            const baseY = sy * 16 - 64;
            for (let lz = 0; lz < 16; lz++) {
              for (let lx = 0; lx < 16; lx++) {
                const ci = (lx << 4) | lz;
                if (tops[ci] !== -32768) continue;
                for (let ly = 15; ly >= 0; ly--) {
                  const st = s[(ly << 8) | (lz << 4) | lx] & 0xffff;
                  if (st && tables.sky[st >> 4]) {
                    tops[ci] = baseY + ly;
                    break;
                  }
                }
              }
            }
          }
          skyCache.set(ck, { ver, tops });
        }
        skyTopView.set(tops, ent.si * 256);
        ent.ver = ver;
      } else {
        if (skyCount >= SKY_CHUNKS) continue;
        const cached = skyCache.get(ck);
        if (cached && (cached.ver === ver || (ver === null && cached.ver === null && env.cacheVersioned === false))) {
          tops = cached.tops;
        } else {
          tops = new Int16Array(256);
          tops.fill(-32768);
          const secs = new Map();
          for (let sy = 0; sy <= 23; sy++) {
            const s = getSection(c.cx, c.cz, sy);
            if (s) secs.set(sy, s);
          }
          for (let sy = 23; sy >= 0; sy--) {
            const s = secs.get(sy);
            if (!s) continue;
            const baseY = sy * 16 - 64;
            for (let lz = 0; lz < 16; lz++) {
              for (let lx = 0; lx < 16; lx++) {
                const ci = (lx << 4) | lz;
                if (tops[ci] !== -32768) continue;
                for (let ly = 15; ly >= 0; ly--) {
                  const st = s[(ly << 8) | (lz << 4) | lx] & 0xffff;
                  if (st && tables.sky[st >> 4]) {
                    tops[ci] = baseY + ly;
                    break;
                  }
                }
              }
            }
          }
          skyCache.set(ck, { ver, tops });
        }
        const si = skyCount++;
        let slot = hashPage(c.cx, 0, c.cz) & (SKY_DIR_SLOTS - 1);
        for (let probe = 0; probe < SKY_DIR_SLOTS; probe++) {
          if (skyDirView[slot * 4 + 3] < 0) break;
          slot = (slot + 1) & (SKY_DIR_SLOTS - 1);
        }
        skyDirView[slot * 4] = c.cx;
        skyDirView[slot * 4 + 1] = 0;
        skyDirView[slot * 4 + 2] = c.cz;
        skyDirView[slot * 4 + 3] = si;
        skyMap.set(ck, { si, ver });
        skyTopView.set(tops, si * 256);
        skyInserted++;
      }
      if (stats.world.timing) stats.world.timing.skyMs += __now() - __s0;
    }
    stats.world.pages += copied;
    stats.world.chunks += skyInserted;
    if (stats.world.timing) { stats.world.timing.pages += copied; stats.world.timing.chunks += skyInserted; stats.world.timing.dirMs += __now() - __ft0; }
    grid = { world: 'paged', x0: -30000000, x1: 30000000, y0: minY, y1: maxY, z0: -30000000, z1: 30000000 };
  }

  function beginWorld(px, py, pz, opts = {}) {
    if (!ready) return null;
    ensure();
    // mobsTick/itemsTick fill the paged world with all entity points, so an
    // eligibility check can skip the redundant one-point fill.
    if (!opts.skipFill) fillWorld([[Number(px ?? 0), Number(py ?? 64), Number(pz ?? 0)]]);
    info.used = true;
    return { ...grid };
  }

  function covers(x, y, z) {
    if (!ready) return false;
    return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z);
  }

  function rowsPoints(rows, xk, yk, zk) {
    const out = [];
    for (const r of rows) {
      if (!r) continue;
      const x = Number(r[xk]), y = Number(r[yk]), z = Number(r[zk]);
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) out.push([x, y, z]);
    }
    return out;
  }

  function mobsTick(rows, ctx = {}) {
    const st = stats.mobs;
    const __tm0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
    st.calls++;
    if (!ready) {
      st.fallback++;
      return { rc: -1, rows: rows || [], spawns: [], extras: [], spawnExtras: [], events: [], playerHealth: ctx.playerHealth, rngState: ctx.rngState, nextEid: ctx.nextEid };
    }
    try {
      ensure();
      const list = rows || [];
      const n = writeRows(entsView, list, ENTITY_MOB_STRIDE, ENTITY_MAX_MOBS);
      const truncated = Math.max(0, list.length - n);
      if (truncated) (st.truncated = (st.truncated || 0) + truncated);
      writeExtras(mobExtraView, ctx.extras, n, ENTITY_MOBX_STRIDE);
      writeHostOpts(ctx);
      writeShots(ctx.shots);
      writeVillagers(ctx.villagers, n);
      const points = rowsPoints(list, MOB.X, MOB.Y, MOB.Z);
      points.push([Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 64), Number(ctx.playerZ ?? 0)]);
      const __tf0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
      fillWorld(points);
      const __tf1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
      stats.world.timing.fillMs += __tf1 - __tf0;
      const isLoadedFn = typeof env.isLoaded === 'function' ? env.isLoaded : null;
      for (let i = 0; i < n; i++) {
        const r = list[i];
        const cx = Math.floor(Number(r?.[MOB.X] ?? 0) / 16);
        const cz = Math.floor(Number(r?.[MOB.Z] ?? 0) / 16);
        rowLoadedView[i] = (!isLoadedFn || isLoadedFn(cx, cz)) ? 1 : 0;
      }
      rngView[0] = BigInt(ctx.rngState ?? 0n);
      phView[0] = Number(ctx.playerHealth ?? 20);
      eidView[0] = Number(ctx.nextEid ?? 1);
      const px = Number(ctx.playerX ?? 0), py = Number(ctx.playerY ?? 0), pz = Number(ctx.playerZ ?? 0);
      const __tr0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
      const rc = fnMobsTick(
        PTRS.ents, n, 0, 0, 0, 0, 0, 0, 0,
        PTRS.rowLoaded, 0, 0, PTRS.solid, PTRS.sky, PTRS.opaque,
        px, py, pz, PTRS.ph, Number(ctx.tickN ?? 0) | 0, Number(ctx.difficulty ?? 1) | 0,
        Number(ctx.dim ?? 0) | 0, ctx.night ? 1 : 0, ctx.raining ? 1 : 0,
        PTRS.rng, PTRS.events, ENTITY_MAX_EV, PTRS.spawns, ENTITY_MAX_SPAWN, PTRS.eid, PTRS.counts,
      ) | 0;
      const __tr1 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
      if (stats.world.timing) stats.world.timing.rustMs += __tr1 - __tr0;
      if (rc < 0) throw new Error('entity_mobs_tick rc ' + rc);
      const evCount = cntView[0], spCount = Math.min(cntView[1], ENTITY_MAX_SPAWN);
      const liveIdx = [];
      const outRows = [];
      for (let i = 0; i < n; i++) {
        if (entsView[i * ENTITY_MOB_STRIDE + MOB.DEAD] !== 0) continue;
        liveIdx.push(i);
        outRows.push(normRow(entsView.subarray(i * ENTITY_MOB_STRIDE, (i + 1) * ENTITY_MOB_STRIDE), ENTITY_MOB_STRIDE));
      }
      const outExtras = readExtras(mobExtraView, liveIdx, ENTITY_MOBX_STRIDE);
      const spawns = [];
      const spawnExtras = [];
      for (let s = 0; s < spCount; s++) {
        const row = normRow(spawnsView.subarray(s * ENTITY_MOB_STRIDE, (s + 1) * ENTITY_MOB_STRIDE), ENTITY_MOB_STRIDE);
        row[MOB.DEAD] = 0;
        spawns.push(row);
        outRows.push(row);
        const ex = new Array(ENTITY_MOBX_STRIDE);
        for (let k = 0; k < ENTITY_MOBX_STRIDE; k++) ex[k] = spawnExtraView[s * ENTITY_MOBX_STRIDE + k];
        spawnExtras.push(ex);
        outExtras.push(ex);
      }
      const events = readEvents(evCount);
      st.rust++;
      st.entities += n;
      st.events += events.length;
      if (stats.world.timing) {
        const __te = (typeof performance !== 'undefined' && performance.now) ? performance.now() : 0;
        stats.world.timing.totalMs += __te - __tm0;
        stats.world.timing.calls++;
        stats.world.timing.mobs += n;
      }
      return {
        rc, rows: outRows, spawns, spawnExtras, extras: outExtras, events,
        playerHealth: phView[0],
        rngState: rngView[0],
        nextEid: eidView[0],
        villagers: readVillagers(n),
        truncated,
      };
    } catch (e) {
      st.fallback++;
      st.lastError = String((e && e.stack) || (e && e.message) || e);
      return { rc: -1, error: String((e && e.message) || e), rows: rows || [], spawns: [], extras: [], spawnExtras: [], events: [], playerHealth: ctx.playerHealth, rngState: ctx.rngState, nextEid: ctx.nextEid };
    }
  }

  function mobsHurt(rows, row, dmg, fromX, fromZ, kbMul = 1, hasKv = 0, kvX = 0, kvY = 0, kvZ = 0) {
    const st = stats.mobs;
    if (!ready) { st.fallback++; return { rc: -1, health: NaN, rows: rows || [] }; }
    try {
      ensure();
      const list = rows || [];
      const n = writeRows(entsView, list, ENTITY_MOB_STRIDE, ENTITY_MAX_MOBS);
      if (row < 0 || row >= n) return { rc: 0, health: NaN, rows: readRows(entsView, n, ENTITY_MOB_STRIDE) };
      const h = fnMobsHurt(
        PTRS.ents, n, row | 0, Number(dmg), Number(fromX), Number(fromZ), Number(kbMul),
        hasKv ? 1 : 0, Number(kvX), Number(kvY), Number(kvZ),
      );
      st.entities++;
      return { rc: 0, health: Number(h), rows: readRows(entsView, n, ENTITY_MOB_STRIDE) };
    } catch (e) {
      st.fallback++;
      return { rc: -1, error: String((e && e.message) || e), health: NaN, rows: rows || [] };
    }
  }

  function itemsTick(rows, ctx = {}) {
    const st = stats.items;
    st.calls++;
    if (!ready) {
      st.fallback++;
      return { rc: -1, rows: rows || [], events: [] };
    }
    try {
      ensure();
      const list = rows || [];
      const n = writeRows(itemsView, list, ENTITY_ITEM_STRIDE, ENTITY_MAX_ITEMS);
      const truncated = Math.max(0, list.length - n);
      if (truncated) (st.truncated = (st.truncated || 0) + truncated);
      const points = rowsPoints(list, ITEM.X, ITEM.Y, ITEM.Z);
      points.push([Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 64), Number(ctx.playerZ ?? 0)]);
      fillWorld(points);
      phView[0] = Number(ctx.playerHealth ?? 20);
      const rc = fnItemsTick(
        PTRS.items, n, 0, 0, 0, 0, 0, 0, 0,
        PTRS.opaque, Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 0), Number(ctx.playerZ ?? 0),
        PTRS.ph, Number(ctx.gameMode ?? 0) | 0, PTRS.events, ENTITY_MAX_EV, PTRS.counts,
      ) | 0;
      if (rc < 0) throw new Error('entity_items_tick rc ' + rc);
      const events = readEvents(cntView[0]);
      const outRows = [];
      for (let i = 0; i < n; i++) {
        if (itemsView[i * ENTITY_ITEM_STRIDE + ITEM.DEAD] !== 0) continue;
        outRows.push(normRow(itemsView.subarray(i * ENTITY_ITEM_STRIDE, (i + 1) * ENTITY_ITEM_STRIDE), ENTITY_ITEM_STRIDE));
      }
      st.rust++;
      st.entities += n;
      st.events += events.length;
      return { rc, rows: outRows, events, truncated };
    } catch (e) {
      st.fallback++;
      return { rc: -1, error: String((e && e.message) || e), rows: rows || [], events: [] };
    }
  }

  function projectilesTick(rows, ctx = {}) {
    const st = stats.proj;
    st.calls++;
    if (!ready) {
      st.fallback++;
      return { rc: -1, rows: rows || [], events: [] };
    }
    try {
      ensure();
      const list = rows || [];
      const n = writeRows(projView, list, ENTITY_PROJ_STRIDE, ENTITY_MAX_PROJ);
      const truncated = Math.max(0, list.length - n);
      if (truncated) (st.truncated = (st.truncated || 0) + truncated);
      const pe = ctx.projExtras || ctx.extras || null;
      if (pe) {
        writeExtras(projExtraView, pe, n, ENTITY_PROJX_STRIDE);
      } else if (ctx.projExtra || ctx.extra) {
        const one = ctx.projExtra || ctx.extra;
        for (let i = 0; i < n; i++) {
          for (let k = 0; k < ENTITY_PROJX_STRIDE; k++) {
            projExtraView[i * ENTITY_PROJX_STRIDE + k] = Number.isFinite(one[k]) ? one[k] : 0;
          }
        }
      } else {
        projExtraView.fill(0);
      }
      const mobs = Array.isArray(ctx.mobs) ? ctx.mobs : [];
      const nmobs = writeRows(projMobsView, mobs, ENTITY_MOB_STRIDE, ENTITY_MAX_MOBS);
      const points = rowsPoints(list, PROJ.X, PROJ.Y, PROJ.Z);
      points.push([Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 64), Number(ctx.playerZ ?? 0)]);
      fillWorld(points);
      const creative = Number(ctx.creative ?? ctx.playerCreative ?? 0) | 0;
      let rc;
      if (typeof raw.entity_projectiles_tick_ext === 'function') {
        rc = raw.entity_projectiles_tick_ext(
          PTRS.proj, n, 0, 0, 0, 0, 0, 0, 0,
          PTRS.solid, Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 0), Number(ctx.playerZ ?? 0),
          Number(ctx.playerHealth ?? 20), PTRS.events, ENTITY_MAX_EV, PTRS.counts,
          PTRS.projExtra, ENTITY_PROJX_STRIDE, PTRS.projMobs, nmobs, creative,
        ) | 0;
      } else {
        rc = fnProjTick(
          PTRS.proj, n, 0, 0, 0, 0, 0, 0, 0,
          PTRS.solid, Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 0), Number(ctx.playerZ ?? 0),
          Number(ctx.playerHealth ?? 20), PTRS.events, ENTITY_MAX_EV, PTRS.counts,
        ) | 0;
      }
      if (rc < 0) throw new Error('entity_projectiles_tick rc ' + rc);
      const events = readEvents(cntView[0]);
      const liveIdx = [];
      const outRows = [];
      const outExtras = [];
      for (let i = 0; i < n; i++) {
        if (projView[i * ENTITY_PROJ_STRIDE + PROJ.STUCK] === 2) continue;
        liveIdx.push(i);
        outRows.push(normRow(projView.subarray(i * ENTITY_PROJ_STRIDE, (i + 1) * ENTITY_PROJ_STRIDE), ENTITY_PROJ_STRIDE));
        const ex = new Array(ENTITY_PROJX_STRIDE);
        for (let k = 0; k < ENTITY_PROJX_STRIDE; k++) ex[k] = projExtraView[i * ENTITY_PROJX_STRIDE + k];
        outExtras.push(ex);
      }
      st.rust++;
      st.entities += n;
      st.events += events.length;
      return { rc, rows: outRows, extras: outExtras, events, truncated };
    } catch (e) {
      st.fallback++;
      return { rc: -1, error: String((e && e.message) || e), rows: rows || [], events: [] };
    }
  }

  function markJs(kind) {
    const st = stats[kind];
    if (st) st.js++;
  }

  return {
    get ready() { return ready; },
    get error() { return info.error; },
    info,
    stats,
    caps: Object.freeze({
      mobs: ENTITY_MAX_MOBS, spawn: ENTITY_MAX_SPAWN, items: ENTITY_MAX_ITEMS,
      proj: ENTITY_MAX_PROJ, ev: ENTITY_MAX_EV, villagerSlots: ENTITY_VILLAGER_SLOTS,
    }),
    gridBounds: () => (grid ? { ...grid } : null),
    beginWorld,
    covers,
    setTables,
    mobsTick,
    mobsHurt,
    itemsTick,
    projectilesTick,
    markJs,
  };
}

export default createEntityWasm263;
