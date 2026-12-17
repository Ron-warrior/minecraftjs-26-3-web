// entity-wasm263.js — live bridge to the Rust entity kernels
// (rustcore/src/entity.rs: entity_mobs_tick / entity_mobs_hurt /
// entity_items_tick / entity_projectiles_tick).
//
// The kernels work on a dense u16 block-state grid plus 4096-entry lookup
// tables (solid / sky / opaque) and flat f64 entity rows. This bridge owns a
// fixed scratch window in the main wasm instance, filled from the live world
// through env.getBlock, and gives the server/mobs code batched calls:
//   * mobsTick(rows, ctx)        — Mobs.tick generic land mob path
//   * mobsHurt(rows, row, ...)   — Mobs.hurt core
//   * itemsTick(rows, ctx)       — LocalServer.dropsTick motion + pickup
//   * projectilesTick(rows, ctx) — shots/snows/pearls/potions/rockets motion
//
// Memory layout: the live core uses fixed arenas below 31 MiB (d263 6.25 MiB,
// physics/engine 8..31 MiB, terrain 10 MiB, features 16 MiB, structures 24 MiB,
// convert 28 MiB) and the sim bridge uses 30 MiB .. 30 MiB + 1544 KiB
// (31,457,280 .. 33,038,336). The window from 30 MiB + 1544 KiB up to the
// initial 32 MiB limit (33,554,432) is free: this bridge uses
// 33,038,336 .. ~33,296,xxx (~258 KiB), so normal worlds never grow memory.
// If a smaller memory is ever seen the bridge grows it once (never during a
// live world, where the initial 32 MiB already covers it).
//
// Grid geometry matches rustcore/tools/entity-diff.mjs: NX=32, NY=48, NZ=32
// (2x2 chunks around the player, 48 blocks tall), rows of 32 (mob), 12 (item)
// and 16 (projectile) f64 fields, events of 12 f64 fields.
import { mcrsSync } from '../../../mcrs/loader.js';

export const ENTITY_NX = 32;
export const ENTITY_NY = 48;
export const ENTITY_NZ = 32;
export const ENTITY_NCHX = 2;
export const ENTITY_NCHZ = 2;
export const ENTITY_MAX_MOBS = 128;
export const ENTITY_MAX_SPAWN = 32;
export const ENTITY_MAX_ITEMS = 256;
export const ENTITY_MAX_PROJ = 256;
export const ENTITY_MAX_EV = 512;
export const ENTITY_MOB_STRIDE = 32;
export const ENTITY_ITEM_STRIDE = 12;
export const ENTITY_PROJ_STRIDE = 16;
export const ENTITY_EV_STRIDE = 12;

// Field indexes shared with callers that pack/unpack rows.
export const MOB = {
  ID: 0, TYPE: 1, X: 2, Y: 3, Z: 4, YAW: 5, VX: 6, VY: 7, VZ: 8,
  HEALTH: 9, AGE: 10, ONGROUND: 11, ATKCD: 12, FUSE: 13, WANDERT: 14,
  WX: 15, WZ: 16, PANIC: 17, ANGER: 18, LOVE: 19, COOL: 20, BABY: 21,
  SIZE: 22, RABBITTYPE: 23, BURNT: 24, DROWNT: 25, LEAPCD: 26, EGGT: 27,
  DEAD: 28, WITHER: 29, TAME: 30, PERSISTED: 31,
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

// Scratch window: starts where the sim bridge ends (SIM_BASE + 1544 KiB).
const SIM_END = 30 * 1024 * 1024 + 1544 * 1024; // 33,038,336
export const ENTITY_BASE = SIM_END;

const align8 = (n) => (n + 7) & ~7;
const align16 = (n) => (n + 15) & ~15;

const WORLD_BYTES = ENTITY_NX * ENTITY_NY * ENTITY_NZ * 2;
const PTRS = (() => {
  let p = ENTITY_BASE;
  const out = {};
  const take = (key, bytes, align = 8) => {
    p = align === 16 ? align16(p) : align8(p);
    out[key] = p;
    p += bytes;
  };
  take('world', WORLD_BYTES, 16);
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
  out.end = p;
  out.bytes = p - ENTITY_BASE;
  return out;
})();

export const ENTITY_SCRATCH = {
  base: ENTITY_BASE, end: PTRS.end, bytes: PTRS.bytes, ptrs: { ...PTRS },
};

function pickFn(api, names) {
  const ent = api && api.entity;
  const raw = api && api.raw;
  for (const n of names) {
    if (ent && typeof ent[n] === 'function') return (...a) => ent[n](...a);
    if (raw && typeof raw[n] === 'function') return (...a) => raw[n](...a);
  }
  return null;
}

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
    // Same rule as entity-diff.mjs / Mobs.skyOpen: registry never sets
    // `transparent`, so sky stays open unless a def explicitly says false.
    sky[id] = b.transparent === false ? 1 : 0;
    opaque[id] = b.opaque ? 1 : 0;
  }
  return { solid, sky, opaque };
}

/**
 * @param {object} opts
 * @param {Function} opts.getBlock  (x,y,z) -> legacy 16-bit cell
 * @param {Function} [opts.isLoaded] (cx,cz) -> bool (default true)
 * @param {object|Function} [opts.blocks] or opts.blockDef: legacy block defs
 * @param {{solid?:Uint8Array,sky?:Uint8Array,opaque?:Uint8Array}} [opts.tables]
 * @param {object} [opts.api] override mcrs api (tests)
 */
export function createEntityWasm263(opts = {}) {
  const env = opts || {};
  const info = { used: false, error: null, base: ENTITY_BASE, end: PTRS.end, bytes: PTRS.bytes };
  const stats = {
    mobs: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
    items: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
    proj: { calls: 0, rust: 0, js: 0, fallback: 0, entities: 0, events: 0 },
  };
  let ready = false;
  let api = null;
  let fnMobsTick = null, fnMobsHurt = null, fnItemsTick = null, fnProjTick = null;
  let buf = null;
  let worldView = null, loadedView = null, solidView = null, skyView = null, opaqueView = null;
  let entsView = null, spawnsView = null, itemsView = null, projView = null, evView = null;
  let rngView = null, phView = null, eidView = null, cntView = null;
  let grid = null; // { x0, y0, z0, x1, y1, z1, cx0, cz0 }
  let tables = deriveTables(env.tables ? null : (env.blocks || env.blockDef || null));
  if (env.tables) {
    for (const k of ['solid', 'sky', 'opaque']) {
      if (env.tables[k] && env.tables[k].length === 4096) tables[k].set(env.tables[k]);
    }
  }

  function fail(e) {
    info.error = String((e && e.message) || e);
    info.used = false;
    ready = false;
  }

  function ensure() {
    const mem = api.mcrsMemory();
    let b = mem.buffer;
    if (b.byteLength < PTRS.end) {
      // Never hit in the live 32 MiB core; kept for standalone/small cores.
      mem.grow(Math.ceil((PTRS.end - b.byteLength) / 65536));
      b = mem.buffer;
    }
    if (b !== buf) {
      buf = b;
      worldView = new Uint16Array(b, PTRS.world, ENTITY_NX * ENTITY_NY * ENTITY_NZ);
      loadedView = new Uint8Array(b, PTRS.loaded, ENTITY_NCHX * ENTITY_NCHZ);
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
      solidView.set(tables.solid);
      skyView.set(tables.sky);
      opaqueView.set(tables.opaque);
    }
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
    fnMobsTick = pickFn(api, ['mobsTick', 'entity_mobs_tick', 'mobs_tick']);
    fnMobsHurt = pickFn(api, ['mobsHurt', 'entity_mobs_hurt', 'mobs_hurt']);
    fnItemsTick = pickFn(api, ['itemsTick', 'entity_items_tick', 'items_tick']);
    fnProjTick = pickFn(api, ['projectilesTick', 'entity_projectiles_tick', 'projectiles_tick', 'projTick']);
    if (!fnMobsTick || !fnMobsHurt || !fnItemsTick || !fnProjTick) {
      throw new Error('core has no entity_* exports');
    }
    ensure();
    info.used = true;
    ready = true;
  } catch (e) {
    fail(e);
  }

  const cellIdx = (lx, ly, lz) => ((ly * ENTITY_NZ + lz) * ENTITY_NX + lx);

  function beginWorld(px, py, pz) {
    if (!ready) return null;
    ensure();
    const cx0 = Math.floor((px ?? 0) / 16);
    const cz0 = Math.floor((pz ?? 0) / 16);
    const x0 = cx0 * 16 - 16;
    const z0 = cz0 * 16 - 16;
    const y0 = Math.floor((py ?? 0) - 16);
    const gb = env.getBlock;
    if (typeof gb !== 'function') throw new Error('entity bridge: env.getBlock missing');
    let i = 0;
    for (let ly = 0; ly < ENTITY_NY; ly++) {
      const wy = y0 + ly;
      for (let lz = 0; lz < ENTITY_NZ; lz++) {
        const wz = z0 + lz;
        for (let lx = 0; lx < ENTITY_NX; lx++) {
          worldView[i++] = (gb(x0 + lx, wy, wz) || 0) & 0xffff;
        }
      }
    }
    const loadedFn = typeof env.isLoaded === 'function' ? env.isLoaded : null;
    for (let dz = 0; dz < ENTITY_NCHZ; dz++) {
      for (let dx = 0; dx < ENTITY_NCHX; dx++) {
        const cx = cx0 - 1 + dx, cz = cz0 - 1 + dz;
        loadedView[dz * ENTITY_NCHX + dx] = (loadedFn ? !!loadedFn(cx, cz) : true) ? 1 : 0;
      }
    }
    grid = {
      x0, y0, z0,
      x1: x0 + ENTITY_NX - 1, y1: y0 + ENTITY_NY - 1, z1: z0 + ENTITY_NZ - 1,
      cx0: cx0 - 1, cz0: cz0 - 1,
    };
    info.used = true;
    return { ...grid };
  }

  function covers(x, y, z) {
    if (!grid) return false;
    return x >= grid.x0 && x <= grid.x1 && y >= grid.y0 && y <= grid.y1 && z >= grid.z0 && z <= grid.z1;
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

  function mobsTick(rows, ctx = {}) {
    const st = stats.mobs;
    st.calls++;
    if (!ready) {
      st.fallback++;
      return { rc: -1, rows: rows || [], spawns: [], events: [], playerHealth: ctx.playerHealth, rngState: ctx.rngState, nextEid: ctx.nextEid };
    }
    try {
      ensure();
      const list = rows || [];
      const n = writeRows(entsView, list, ENTITY_MOB_STRIDE, ENTITY_MAX_MOBS);
      rngView[0] = BigInt(ctx.rngState ?? 0n);
      phView[0] = Number(ctx.playerHealth ?? 20);
      eidView[0] = Number(ctx.nextEid ?? 1);
      const px = Number(ctx.playerX ?? 0), py = Number(ctx.playerY ?? 0), pz = Number(ctx.playerZ ?? 0);
      const gx = grid ? grid.x0 : 0, gy = grid ? grid.y0 : 0, gz = grid ? grid.z0 : 0;
      const rc = fnMobsTick(
        PTRS.ents, n, PTRS.world, gx, gy, gz, ENTITY_NX, ENTITY_NY, ENTITY_NZ,
        PTRS.loaded, ENTITY_NCHX, ENTITY_NCHZ, PTRS.solid, PTRS.sky, PTRS.opaque,
        px, py, pz, PTRS.ph, Number(ctx.tickN ?? 0) | 0, Number(ctx.difficulty ?? 1) | 0,
        Number(ctx.dim ?? 0) | 0, ctx.night ? 1 : 0, ctx.raining ? 1 : 0,
        PTRS.rng, PTRS.events, ENTITY_MAX_EV, PTRS.spawns, ENTITY_MAX_SPAWN, PTRS.eid, PTRS.counts,
      ) | 0;
      if (rc < 0) throw new Error('entity_mobs_tick rc ' + rc);
      const evCount = cntView[0], spCount = cntView[1];
      const outRows = [];
      for (let i = 0; i < n; i++) {
        if (entsView[i * ENTITY_MOB_STRIDE + MOB.DEAD] !== 0) continue;
        outRows.push(normRow(entsView.subarray(i * ENTITY_MOB_STRIDE, (i + 1) * ENTITY_MOB_STRIDE), ENTITY_MOB_STRIDE));
      }
      const spawns = [];
      for (let s = 0; s < spCount && s < ENTITY_MAX_SPAWN; s++) {
        const row = normRow(spawnsView.subarray(s * ENTITY_MOB_STRIDE, (s + 1) * ENTITY_MOB_STRIDE), ENTITY_MOB_STRIDE);
        row[MOB.DEAD] = 0;
        spawns.push(row);
        outRows.push(row);
      }
      const events = readEvents(evCount);
      st.rust++;
      st.entities += n;
      st.events += events.length;
      return {
        rc, rows: outRows, spawns, events,
        playerHealth: phView[0],
        rngState: rngView[0],
        nextEid: eidView[0],
      };
    } catch (e) {
      st.fallback++;
      return { rc: -1, error: String((e && e.message) || e), rows: rows || [], spawns: [], events: [], playerHealth: ctx.playerHealth, rngState: ctx.rngState, nextEid: ctx.nextEid };
    }
  }

  // rows: mob rows array; row: index in that array; returns new health plus
  // the updated rows (pack alerts / knockback change neighbouring rows).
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
      phView[0] = Number(ctx.playerHealth ?? 20);
      const gx = grid ? grid.x0 : 0, gy = grid ? grid.y0 : 0, gz = grid ? grid.z0 : 0;
      const rc = fnItemsTick(
        PTRS.items, n, PTRS.world, gx, gy, gz, ENTITY_NX, ENTITY_NY, ENTITY_NZ,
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
      return { rc, rows: outRows, events };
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
      const gx = grid ? grid.x0 : 0, gy = grid ? grid.y0 : 0, gz = grid ? grid.z0 : 0;
      const rc = fnProjTick(
        PTRS.proj, n, PTRS.world, gx, gy, gz, ENTITY_NX, ENTITY_NY, ENTITY_NZ,
        PTRS.solid, Number(ctx.playerX ?? 0), Number(ctx.playerY ?? 0), Number(ctx.playerZ ?? 0),
        Number(ctx.playerHealth ?? 20), PTRS.events, ENTITY_MAX_EV, PTRS.counts,
      ) | 0;
      if (rc < 0) throw new Error('entity_projectiles_tick rc ' + rc);
      const events = readEvents(cntView[0]);
      const outRows = [];
      for (let i = 0; i < n; i++) {
        // Projectile kernel marks removed rows with STUCK field == 2.
        if (projView[i * ENTITY_PROJ_STRIDE + PROJ.STUCK] === 2) continue;
        outRows.push(normRow(projView.subarray(i * ENTITY_PROJ_STRIDE, (i + 1) * ENTITY_PROJ_STRIDE), ENTITY_PROJ_STRIDE));
      }
      st.rust++;
      st.entities += n;
      st.events += events.length;
      return { rc, rows: outRows, events };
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
