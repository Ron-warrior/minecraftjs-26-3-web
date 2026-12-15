// sim-wasm263.js — bridge from the local server simulation (fluids, block
// ticks, redstone, pistons) to the Rust core (rustcore/src/{fluids,ticks,
// redstone}.rs).
//
// The Rust side is pure decision kernels. This bridge copies a 5x5x5 box of
// block states plus auxiliary bytes (analog levels, comparator levels, open
// trapped chests) into fixed scratch memory at 30 MiB, calls the kernel and
// returns its answer. The server keeps all block writes, sounds, drops and
// save-format behaviour; the JS path stays the ground truth and fallback.
import { mcrsSync } from '../../../mcrs/loader.js';

const SIM_BASE = 30 * 1024 * 1024;
const OPAQUE_PTR = SIM_BASE;
const PISTON_PTR = SIM_BASE + 4096;
const BOX_STATES = SIM_BASE + 8192;       // 125 u16 -> 256 bytes
const BOX_AUX = SIM_BASE + 8192 + 256;    // 125 * 4 -> 512 bytes
const BOX_OUT = SIM_BASE + 8192 + 768;    // 1024 bytes (door / planner / actions)
const FLUID_STATES = SIM_BASE + 8192 + 4096;
const FLUID_OUT = SIM_BASE + 8192 + 4096 + 64; // 5 actions * 24 bytes
const TICK_OUT = SIM_BASE + 8192 + 8192;  // 8192 popped entries * 20 bytes
const TICK_CAP = 8192;
const PLAN_R = 14;
const PLAN_N = PLAN_R * 2 + 1;            // 29x29x29 piston grid
const PLAN_CELLS = PLAN_N * PLAN_N * PLAN_N;
const PLAN_PTR = SIM_BASE + 8192 + 8192 + TICK_CAP * 20;
const PLAN_OUT = PLAN_PTR + ((PLAN_CELLS * 2 + 15) & ~15);
// Batched tick scratch (inside the 1 MiB window above SIM_BASE).
const FB_GRID = SIM_BASE + 256 * 1024;
const FB_GRID_CAP = 65536;
const FB_CELLS = SIM_BASE + 384 * 1024;
const FB_CELL_CAP = 1024;
const FB_OUT = SIM_BASE + 416 * 1024;
const FB_OUT_CAP = 2048;
const TICK_IN = SIM_BASE + 512 * 1024;
// Resident simulation grid: states (u16) then aux (4 bytes/cell), allocated
// once inside wasm memory and updated in place from JS (max 64x32x64 cells).
const RG_STATES = SIM_BASE + 720 * 1024;
const RG_AUX = SIM_BASE + 1024 * 1024;
const RG_CAP = 131072;
const RG_MAX_NX = 64, RG_MAX_NY = 32, RG_MAX_NZ = 64;
const STAGE_PTR = SIM_BASE + 1536 * 1024; // 8 KiB section staging for grid fills

export const SIM_SCRATCH = {
  base: SIM_BASE, opaque: OPAQUE_PTR, piston: PISTON_PTR,
  boxStates: BOX_STATES, boxAux: BOX_AUX, boxOut: BOX_OUT,
  fluidStates: FLUID_STATES, fluidOut: FLUID_OUT,
  tickOut: TICK_OUT, tickCap: TICK_CAP,
  plan: PLAN_PTR, planOut: PLAN_OUT, planN: PLAN_N, planR: PLAN_R,
};

/**
 * @param {object} opts
 * @param {Uint8Array} opts.opaque 4096-byte opaque table
 * @param {Uint8Array} opts.piston 4096-byte piston flag table
 * @param {object} opts.env { getBlock, analog, comp, trappedOpen }
 */
export function createWasmSim263(opts) {
  const { opaque, piston, env } = opts || {};
  const info = { used: false, error: null, dbg: {} };
  let ready = false;
  let api = null;
  let buf = null;
  let u16 = null, u32 = null, u8 = null;
  let vGridSt = null, vGridAu = null, vGridAu32 = null, vFbI32 = null, vFbU16 = null, vFbOut = null, vTickIn = null;
  let gridActive = false, gridAux = false, gridValid = false, gridVer = null;
  let gx0 = 0, gy0 = 0, gz0 = 0, gnx = 0, gny = 0, gnz = 0;
  let gridFns = null;

  function fail(e) {
    info.error = String((e && e.message) || e);
    ready = false;
  }
  function ensure() {
    const b = api.mcrsMemory().buffer;
    if (b !== buf) {
      buf = b;
      u16 = new Uint16Array(b, BOX_STATES, 125);
      u32 = new Uint32Array(b, BOX_OUT, 256);
      u8 = new Uint8Array(b, BOX_AUX, 125 * 4);
      vGridSt = new Uint16Array(b, RG_STATES, RG_CAP);
      vGridAu = new Uint8Array(b, RG_AUX, RG_CAP * 4);
      vGridAu32 = new Uint32Array(b, RG_AUX, RG_CAP);
      vFbI32 = new Int32Array(b, FB_CELLS, FB_CELL_CAP * 8);
      vFbU16 = new Uint16Array(b, FB_CELLS, FB_CELL_CAP * 16);
      vFbOut = new Uint32Array(b, FB_OUT, FB_OUT_CAP * 8);
      vTickIn = new Uint32Array(b, TICK_IN, TICK_CAP * 5);
    }
  }

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.fluids26 || !api.ticks26 || !api.redstone26) {
      throw new Error('core has no fluids26/ticks26/redstone26 exports');
    }
    const mem = api.mcrsMemory().buffer;
    if (SIM_BASE + 1540 * 1024 > mem.byteLength) {
      throw new Error('sim scratch does not fit in core memory');
    }
    if (opaque && opaque.length === 4096) new Uint8Array(mem, OPAQUE_PTR, 4096).set(opaque);
    if (piston && piston.length === 4096) new Uint8Array(mem, PISTON_PTR, 4096).set(piston);
    api.redstone26.setup(OPAQUE_PTR, PISTON_PTR);
    ensure();
    ready = true;
  } catch (e) {
    fail(e);
  }

  const key = (x, y, z) => x + ',' + y + ',' + z;

  function fillBox(x, y, z, withAux) {
    ensure();
    const gb = env.getBlock;
    const useAux = !!(withAux && (!env.hasAux || env.hasAux()));
    if (withAux && !useAux) { for (let i = 1; i < 125 * 4; i += 4) u8[i] = 255; }
    const an = useAux ? env.analog : null, cp = useAux ? env.comp : null, tr = useAux ? env.trappedOpen : null;
    let i = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const wy = y + dy;
      for (let dz = -2; dz <= 2; dz++) {
        const wz = z + dz;
        for (let dx = -2; dx <= 2; dx++) {
          const wx = x + dx;
          u16[i] = gb(wx, wy, wz) & 0xffff;
          if (useAux) {
            const k = key(wx, wy, wz);
            const o = i * 4;
            u8[o] = an(wx, wy, wz, k) & 0xff;
            u8[o + 1] = cp(wx, wy, wz, k) & 0xff;
            u8[o + 2] = tr(wx, wy, wz, k) ? 1 : 0;
            u8[o + 3] = 0;
          }
          i++;
        }
      }
    }
  }

  function gridContains(x, y, z) {
    return gridValid && x >= gx0 && x < gx0 + gnx &&
      y >= gy0 && y < gy0 + gny && z >= gz0 && z < gz0 + gnz;
  }
  function gridCoversBox(minx, miny, minz, maxx, maxy, maxz) {
    return gridValid && minx >= gx0 && maxx < gx0 + gnx &&
      miny >= gy0 && maxy < gy0 + gny && minz >= gz0 && maxz < gz0 + gnz;
  }
  function fillAuxCell(i, x, y, z) {
    const au = vGridAu;
    const o = i * 4;
    const k = x + ',' + y + ',' + z;
    if (env.analog) au[o] = env.analog(x, y, z, k) & 0xff; else au[o] = 0;
    if (env.comp) au[o + 1] = env.comp(x, y, z, k) & 0xff; else au[o + 1] = 255;
    if (env.trappedOpen) au[o + 2] = env.trappedOpen(x, y, z, k) ? 1 : 0; else au[o + 2] = 0;
    au[o + 3] = 0;
  }
  function zeroAuxActive() {
    ensure();
    const n = gnx * gny * gnz;
    // bytes: analog 0, comp 255 (absent), trapped 0, pad 0
    vGridAu32.fill(0x0000ff00, 0, n);
  }
  function fillAuxAll() {
    ensure();
    const au = vGridAu;
    let i = 0;
    for (let y = gy0; y < gy0 + gny; y++) for (let z = gz0; z < gz0 + gnz; z++) for (let x = gx0; x < gx0 + gnx; x++) {
      const o = i * 4, k = x + ',' + y + ',' + z;
      au[o] = env.analog ? (env.analog(x, y, z, k) & 0xff) : 0;
      au[o + 1] = env.comp ? (env.comp(x, y, z, k) & 0xff) : 255;
      au[o + 2] = env.trappedOpen && env.trappedOpen(x, y, z, k) ? 1 : 0;
      au[o + 3] = 0;
      i++;
    }
  }
  // Fill the resident grid once for a box of world cells (row copies from the
  // chunk sections when available). Replaces the grid region only when the
  // active box moves outside the allocated resident region.
  function fillGridAt(x0, y0, z0, nx, ny, nz) {
    ensure();
    gx0 = x0; gy0 = y0; gz0 = z0; gnx = nx; gny = ny; gnz = nz;
    const st = vGridSt;
    if (env.getSection && api && api.raw && typeof api.raw.sim26_fill_grid_from_section === 'function') {
      // Fill the resident grid inside wasm: copy each section into a staging
      // buffer (native typed-array copy) and let Rust scatter its cells into
      // the grid layout.
      const stage = new Uint16Array(buf, STAGE_PTR, 4096);
      const fill = api.raw.sim26_fill_grid_from_section;
      const cx0 = x0 >> 4, cx1 = (x0 + nx - 1) >> 4;
      const cz0 = z0 >> 4, cz1 = (z0 + nz - 1) >> 4;
      const sy0 = (y0 + 64) >> 4, sy1 = (y0 + ny - 1 + 64) >> 4;
      for (let sy = sy0; sy <= sy1; sy++) {
        for (let cz = cz0; cz <= cz1; cz++) {
          for (let cx = cx0; cx <= cx1; cx++) {
            const sec = env.getSection(cx, cz, sy);
            if (sec) { stage.set(sec); fill(RG_STATES, gnx, gny, gnz, gx0, gy0, gz0, cx, cz, sy, STAGE_PTR); }
            else fill(RG_STATES, gnx, gny, gnz, gx0, gy0, gz0, cx, cz, sy, 0);
          }
        }
      }
    } else if (env.getSection) {
      let dst = 0;
      for (let y = y0; y < y0 + ny; y++) {
        const sy = (y + 64) >> 4, ly = ((y + 64) & 15) << 8;
        for (let z = z0; z < z0 + nz; z++) {
          const cz = z >> 4, lz = (z & 15) << 4;
          let x = x0;
          const xe = x0 + nx;
          while (x < xe) {
            const cx = x >> 4, xa = x & 15;
            const len = Math.min(16 - xa, xe - x);
            const sec = env.getSection(cx, cz, sy);
            if (sec) {
              const sb = ly | lz | xa;
              for (let k = 0; k < len; k++) st[dst + k] = sec[sb + k];
            } else {
              st.fill(0, dst, dst + len);
            }
            dst += len; x += len;
          }
        }
      }
    } else {
      const gb = env.getBlock;
      let i = 0;
      for (let y = y0; y < y0 + ny; y++) for (let z = z0; z < z0 + nz; z++) for (let x = x0; x < x0 + nx; x++) {
        st[i++] = gb(x, y, z) & 0xffff;
      }
    }
    gridAux = !!(env.hasAux && env.hasAux());
    if (gridAux) fillAuxAll(); else zeroAuxActive();
    gridValid = true;
    gridActive = true;
    gridVer = env.getVersion ? env.getVersion() : null;
  }
  function buildResidentBox(minx, miny, minz, maxx, maxy, maxz, extra) {
    const needW = maxx - minx + 1, needH = maxy - miny + 1, needD = maxz - minz + 1;
    if (needW > RG_MAX_NX || needH > RG_MAX_NY || needD > RG_MAX_NZ) return false;
    const pad = extra === undefined ? 8 : extra;
    const nx = Math.min(RG_MAX_NX, Math.max(needW + pad, 24));
    const ny = Math.min(RG_MAX_NY, Math.max(needH + pad, pad >= 12 ? 24 : 16));
    const nz = Math.min(RG_MAX_NZ, Math.max(needD + pad, 24));
    if (nx < needW || ny < needH || nz < needD) return false;
    const cx = (minx + maxx) >> 1, cy = (miny + maxy) >> 1, cz = (minz + maxz) >> 1;
    let x0 = cx - (nx >> 1), y0 = cy - (ny >> 1), z0 = cz - (nz >> 1);
    if (x0 > minx) x0 = minx;
    if (x0 + nx - 1 < maxx) x0 = maxx - nx + 1;
    if (y0 > miny) y0 = miny;
    if (y0 + ny - 1 < maxy) y0 = maxy - ny + 1;
    if (z0 > minz) z0 = minz;
    if (z0 + nz - 1 < maxz) z0 = maxz - nz + 1;
    fillGridAt(x0, y0, z0, nx, ny, nz);
    return true;
  }
  function ensureResidentBox(minx, miny, minz, maxx, maxy, maxz, extra) {
    if (!ready) return false;
    const ver = env.getVersion ? env.getVersion() : null;
    if (gridValid && gridVer === ver && gridCoversBox(minx, miny, minz, maxx, maxy, maxz)) {
      if (!gridAux && env.hasAux && env.hasAux()) { gridAux = true; zeroAuxActive(); }
      gridActive = true;
      return true;
    }
    return buildResidentBox(minx, miny, minz, maxx, maxy, maxz, extra);
  }
  // Fill one region around the settle pass's dirty cells. The grid is resident:
  // once allocated it only receives per-cell updates from rawSet and aux hooks.
  function beginRedstoneGrid(work, bounds) {
    gridActive = false;
    if (!ready || !work || !work.size || !api.raw) return false;
    let minx, maxx, miny, maxy, minz, maxz;
    if (bounds && bounds.n) {
      minx = bounds.minx; maxx = bounds.maxx; miny = bounds.miny; maxy = bounds.maxy; minz = bounds.minz; maxz = bounds.maxz;
    } else {
      minx = 2147483647; maxx = -2147483648; miny = 2147483647; maxy = -2147483648; minz = 2147483647; maxz = -2147483648;
      for (const k of work) {
        const a = k.split(',');
        const x = a[0] | 0, y = a[1] | 0, z = a[2] | 0;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (z < minz) minz = z; if (z > maxz) maxz = z;
      }
    }
    minx -= 2; maxx += 2; miny -= 2; maxy += 2; minz -= 2; maxz += 2;
    return ensureResidentBox(minx, miny, minz, maxx, maxy, maxz, 8);
  }

  // Keep the resident grid current after a block write (states + aux cell).
  function redstoneGridSet(x, y, z, state) {
    if (!ready || !gridValid) return;
    if (x < gx0 || y < gy0 || z < gz0 || x >= gx0 + gnx || y >= gy0 + gny || z >= gz0 + gnz) return;
    if (!vGridSt) ensure();
    const i = (((y - gy0) * gnz + (z - gz0)) * gnx) + (x - gx0);
    vGridSt[i] = state & 0xffff;
    if (gridAux) fillAuxCell(i, x, y, z);
  }
  // Update one cell's auxiliary bytes (analog / comparator / trapped chest)
  // without rebuilding the grid; called from the server's aux write sites.
  function redstoneAuxSet(x, y, z) {
    if (!ready || !gridValid) return;
    if (x < gx0 || y < gy0 || z < gz0 || x >= gx0 + gnx || y >= gy0 + gny || z >= gz0 + gnz) return;
    if (!gridAux) {
      if (!(env.hasAux && env.hasAux())) return;
      gridAux = true; zeroAuxActive();
    }
    ensure();
    const i = (((y - gy0) * gnz + (z - gz0)) * gnx) + (x - gx0);
    fillAuxCell(i, x, y, z);
  }
  // A chunk was (re)streamed: copy just the cells of this chunk that fall in
  // the resident grid, keeping the rest of the grid intact.
  function gridChunkLoaded(cx, cz) {
    if (!ready || !gridValid || !env.getSection) return;
    ensure();
    const xa = Math.max(gx0, cx * 16), xb = Math.min(gx0 + gnx - 1, cx * 16 + 15);
    const za = Math.max(gz0, cz * 16), zb = Math.min(gz0 + gnz - 1, cz * 16 + 15);
    if (xa <= xb && za <= zb) {
      for (let y = gy0; y < gy0 + gny; y++) {
        const sy = (y + 64) >> 4, ly = ((y + 64) & 15) << 8;
        const sec = env.getSection(cx, cz, sy);
        for (let z = za; z <= zb; z++) {
          const lz = (z & 15) << 4;
          let i = (((y - gy0) * gnz + (z - gz0)) * gnx) + (xa - gx0);
          for (let x = xa; x <= xb; x++, i++) {
            vGridSt[i] = sec ? sec[ly | lz | (x & 15)] : 0;
            if (gridAux) fillAuxCell(i, x, y, z);
          }
        }
      }
    }
    gridVer = env.getVersion ? env.getVersion() : null;
  }
  function resetResident() { gridValid = false; gridActive = false; gridVer = null; }

  function redstoneCall(name, x, y, z, args, withAux = true) {
    if (!ready) return 0;
    if (gridActive && x - 2 >= gx0 && x + 2 < gx0 + gnx && y - 2 >= gy0 && y + 2 < gy0 + gny && z - 2 >= gz0 && z + 2 < gz0 + gnz) {
      if (withAux && !gridAux && env.hasAux && env.hasAux()) { gridAux = true; fillAuxAll(); }
      const fn = gridFns && gridFns[name];
      const ap = gridAux && withAux ? RG_AUX : 0;
      if (fn) {
        if (!args) return fn(RG_STATES, ap, gnx, gny, gnz, gx0, gy0, gz0, x | 0, y | 0, z | 0) | 0;
        if (args.length === 1) return fn(RG_STATES, ap, gnx, gny, gnz, gx0, gy0, gz0, x | 0, y | 0, z | 0, args[0]) | 0;
        return fn(RG_STATES, ap, gnx, gny, gnz, gx0, gy0, gz0, x | 0, y | 0, z | 0, args[0], args[1], args[2]) | 0;
      }
    }
    fillBox(x, y, z, withAux);
    const base = api.redstone26[name];
    if (!args) return base(BOX_STATES, BOX_AUX) | 0;
    if (args.length === 1) return base(BOX_STATES, BOX_AUX, args[0]) | 0;
    return base(BOX_STATES, BOX_AUX, args[0], args[1], args[2]) | 0;
  }
  if (api && api.raw) {
    const names = {
      strongBlock: 'strong_block', weakBlock: 'weak_block', weakPow: 'weak_pow',
      powered: 'powered', wireLevel: 'wire_level', torchWant: 'torch_want',
      repeaterFed: 'repeater_fed', comparatorFed: 'comparator_fed',
      observerPower: 'observer_power', railShape: 'rail_shape',
    };
    gridFns = {};
    for (const [k, v] of Object.entries(names)) {
      const fn = api.raw['redstone26_' + v + '_grid'];
      if (fn) gridFns[k] = fn;
    }
  }

  function fluidUpdate(x, y, z) {
    if (!ready) return [];
    ensure();
    const gb = env.getBlock;
    const fs = new Uint16Array(buf, FLUID_STATES, 10);
    fs[0] = gb(x, y, z) & 0xffff;
    fs[1] = gb(x, y - 1, z) & 0xffff;
    // sides +x, -x, +z, -z; then the cell below each side
    const dxs = [1, -1, 0, 0], dzs = [0, 0, 1, -1];
    for (let i = 0; i < 4; i++) {
      const sx = x + dxs[i], sz = z + dzs[i];
      fs[2 + i] = gb(sx, y, sz) & 0xffff;
      fs[6 + i] = gb(sx, y - 1, sz) & 0xffff;
    }
    const n = api.fluids26.update(y, FLUID_STATES, FLUID_OUT);
    const out = [];
    const view = new Uint32Array(buf, FLUID_OUT, 30);
    for (let i = 0; i < n; i++) {
      const o = i * 6;
      out.push({
        dx: view[o] | 0, dy: view[o + 1] | 0, dz: view[o + 2] | 0,
        op: view[o + 3] | 0, newState: view[o + 4] & 0xffff, oldState: view[o + 5] & 0xffff,
      });
    }
    info.used = true;
    return out;
  }

  function doorDecide(x, y, z, id) {
    if (!ready) return null;
    let code;
    if (gridContains(x, y, z) && api.raw && api.raw.redstone26_door_grid) {
      code = api.raw.redstone26_door_grid(RG_STATES, gridAux ? RG_AUX : 0, gnx, gny, gnz, gx0, gy0, gz0,
        x | 0, y | 0, z | 0, id | 0, BOX_OUT);
    } else {
      fillBox(x, y, z, true);
      code = api.redstone26.door(BOX_STATES, BOX_AUX, id | 0, BOX_OUT);
    }
    const o = new Uint32Array(buf, BOX_OUT, 4);
    return { code: code | 0, lower: o[1] & 0xffff, upper: o[2] & 0xffff, want: o[3] | 0 };
  }

  function pistonPlan(px, py, pz, facing, extending) {
    if (!ready) return null;
    ensure();
    let ok;
    // Prefer the resident grid: no 29^3 per-call packing. The box covers the
    // full vanilla push reach (12 blocks) around the piston.
    if (api.raw && typeof api.raw.redstone26_piston_plan === 'function' &&
        ensureResidentBox(px - 13, py - 13, pz - 13, px + 13, py + 13, pz + 13, 12)) {
      ok = api.raw.redstone26_piston_plan(
        RG_STATES, gnx, gny, gnz, gx0, gy0, gz0, px, py, pz,
        facing | 0, extending ? 1 : 0, PLAN_OUT,
      );
    } else {
      const ox = px - PLAN_R, oy = py - PLAN_R, oz = pz - PLAN_R;
      const grid = new Uint16Array(buf, PLAN_PTR, PLAN_CELLS);
      const gb = env.getBlock;
      let i = 0;
      for (let ly = 0; ly < PLAN_N; ly++) {
        for (let lz = 0; lz < PLAN_N; lz++) {
          for (let lx = 0; lx < PLAN_N; lx++) {
            grid[i++] = gb(ox + lx, oy + ly, oz + lz) & 0xffff;
          }
        }
      }
      ok = api.redstone26.pistonPlan(
        PLAN_PTR, PLAN_N, PLAN_N, PLAN_N, ox, oy, oz, px, py, pz,
        facing | 0, extending ? 1 : 0, PLAN_OUT,
      );
    }
    if (!ok) return null;
    ensure();
    const o = new Uint32Array(buf, PLAN_OUT, 230);
    const nMove = o[0] | 0, nDestroy = Math.min(o[1] | 0, 64);
    const toMove = [], toDestroy = [];
    for (let k = 0; k < nMove; k++) toMove.push([o[2 + k * 3] | 0, o[3 + k * 3] | 0, o[4 + k * 3] | 0]);
    for (let k = 0; k < nDestroy; k++) {
      const b = 38 + k * 3;
      toDestroy.push([o[b] | 0, o[b + 1] | 0, o[b + 2] | 0]);
    }
    info.used = true;
    return { toMove, toDestroy };
  }

  function pistonPullable(st, x, y, z, facing) {
    if (!ready) return false;
    return !!api.redstone26.pistonPullable(st >>> 0, x | 0, y | 0, z | 0, facing | 0);
  }

  function tickGet(qid, index) {
    if (!ready) return null;
    ensure();
    const ok = api.ticks26.get(qid | 0, index | 0, TICK_OUT);
    if (!ok) return null;
    const o = new Uint32Array(buf, TICK_OUT, 5);
    return { x: o[0] | 0, y: o[1] | 0, z: o[2] | 0, due: o[3] | 0, payload: o[4] >>> 0 };
  }

  function popDueWindows(qid, tick, maxScan) {
    if (!ready) return null;
    ensure();
    const cap = Math.min(TICK_CAP, maxScan > 0 ? maxScan : TICK_CAP);
    const n = api.ticks26.popDue(qid | 0, tick | 0, cap, TICK_OUT);
    const o = new Uint32Array(buf, TICK_OUT, n * 5);
    const out = [];
    for (let i = 0; i < n; i++) {
      const b = i * 5;
      out.push({
        x: o[b] | 0, y: o[b + 1] | 0, z: o[b + 2] | 0,
        due: o[b + 3] | 0, payload: o[b + 4] >>> 0,
      });
    }
    return out;
  }

  // One wasm call plans every due fluid cell of a tick. Input states are read
  // once per cell (10 getBlock calls); actions come back grouped by source.
  function fluidTickBatch(cells) {
    if (!ready || !cells || !cells.length) return [];
    if (cells.length > FB_CELL_CAP || !api.fluids26 || typeof api.fluids26.tickBatch !== 'function') return null;
    ensure();
    const gb = env.getBlock;
    const i32 = vFbI32, u16v = vFbU16;
    for (let c = 0; c < cells.length; c++) {
      const q = cells[c];
      const x = q.x | 0, y = q.y | 0, z = q.z | 0;
      i32[c * 8] = x; i32[c * 8 + 1] = y; i32[c * 8 + 2] = z; i32[c * 8 + 3] = 0;
      const sp = c * 16 + 6;
      u16v[sp] = gb(x, y, z) & 0xffff;
      u16v[sp + 1] = gb(x, y - 1, z) & 0xffff;
      const dxs = [1, -1, 0, 0], dzs = [0, 0, 1, -1];
      for (let k = 0; k < 4; k++) {
        const sx = x + dxs[k], sz = z + dzs[k];
        u16v[sp + 2 + k] = gb(sx, y, sz) & 0xffff;
        u16v[sp + 6 + k] = gb(sx, y - 1, sz) & 0xffff;
      }
    }
    const n = api.fluids26.tickBatch(FB_GRID, FB_GRID_CAP, FB_CELLS, cells.length, FB_OUT, FB_OUT_CAP);
    if (!(n >= 0)) return null;
    const o = vFbOut;
    info.used = true;
    return { n, o };
  }

  // One wasm call runs all due fluid cells directly over the resident grid.
  // cells: array of {x,y,z}. Returns { n, o } with the existing 8-u32 action
  // records, or null when the grid cannot cover the box (caller falls back).
  function fluidTickGridRaw(rec, n) {
    if (!ready || !n || !api.raw || typeof api.raw.fluids26_tick_grid !== 'function') return null;
    ensure();
    const ver = env.getVersion ? env.getVersion() : null;
    let minx = 2147483647, maxx = -2147483648, miny = 2147483647, maxy = -2147483648, minz = 2147483647, maxz = -2147483648;
    const i32 = vFbI32;
    for (let i = 0; i < n; i++) {
      const b = i * 5;
      const x = rec[b] | 0, y = rec[b + 1] | 0, z = rec[b + 2] | 0;
      i32[i * 3] = x; i32[i * 3 + 1] = y; i32[i * 3 + 2] = z;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    const needMinX = minx - 2, needMaxX = maxx + 2, needMinY = miny - 2, needMaxY = maxy + 2, needMinZ = minz - 2, needMaxZ = maxz + 2;
    if (!(gridValid && gridVer === ver && gridCoversBox(needMinX, needMinY, needMinZ, needMaxX, needMaxY, needMaxZ))) {
      if (!buildResidentBox(needMinX, needMinY, needMinZ, needMaxX, needMaxY, needMaxZ, 12)) return null;
      ensure();
    } else {
      gridActive = true;
      if (!gridAux && env.hasAux && env.hasAux()) { gridAux = true; zeroAuxActive(); }
    }
    const na = api.raw.fluids26_tick_grid(RG_STATES, gnx, gny, gnz, gx0, gy0, gz0,
      FB_CELLS, n, FB_OUT, FB_OUT_CAP);
    if (!(na >= 0)) return null;
    info.used = true;
    return { n: na, o: vFbOut };
  }

  function fluidTickGrid(cells) {
    if (!ready || !cells || !cells.length || !api.raw || typeof api.raw.fluids26_tick_grid !== 'function') return null;
    let minx = 2147483647, maxx = -2147483648, miny = 2147483647, maxy = -2147483648, minz = 2147483647, maxz = -2147483648;
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i], x = q.x | 0, y = q.y | 0, z = q.z | 0;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
      if (z < minz) minz = z; if (z > maxz) maxz = z;
    }
    // targets read one block out and one/two below
    if (!ensureResidentBox(minx - 2, miny - 2, minz - 2, maxx + 2, maxy + 2, maxz + 2, 12)) return null;
    ensure();
    const i32 = vFbI32;
    for (let i = 0; i < cells.length; i++) {
      const q = cells[i];
      i32[i * 3] = q.x | 0; i32[i * 3 + 1] = q.y | 0; i32[i * 3 + 2] = q.z | 0;
    }
    const n = api.raw.fluids26_tick_grid(RG_STATES, gnx, gny, gnz, gx0, gy0, gz0,
      FB_CELLS, cells.length, FB_OUT, FB_OUT_CAP);
    if (!(n >= 0)) return null;
    info.used = true;
    return { n, o: vFbOut };
  }

  // Resident tick queues: JS records its Map mutations as compact ops; one
  // wasm call applies them in order, then ticks26_pop_due selects (and removes)
  // the due entries in insertion order.
  function popDueResident(qid, tick, maxScan, opBuf, opN) {
    if (!ready || !api.raw || typeof api.raw.ticks26_apply !== 'function' || typeof api.raw.ticks26_pop_due !== 'function') return null;
    ensure();
    if (opBuf && opN > 0) {
      let off = 0, total = (opN / 6) | 0;
      while (off < total) {
        const chunk = Math.min(6800, total - off);
        vTickIn.set(opBuf.subarray(off * 6, (off + chunk) * 6), 0);
        api.raw.ticks26_apply(qid | 0, TICK_IN, chunk);
        off += chunk;
      }
    }
    const cap = Math.min(TICK_CAP, maxScan > 0 ? maxScan : TICK_CAP);
    const n = api.raw.ticks26_pop_due(qid | 0, tick | 0, cap, TICK_OUT);
    if (!(n >= 0)) return null;
    return { n, o: new Uint32Array(buf, TICK_OUT, n * 5) };
  }

  // One wasm call uploads a queue snapshot in JS Map order and returns the due
  // entries in that same order (queue in, results out). Reads the Map directly
  // so no per-entry JS objects are allocated.
  function tickBatch(qid, tick, maxScan, map, kind) {
    if (!ready || !api.ticks26 || typeof api.ticks26.tickBatch !== 'function') return null;
    if (!map || map.size > TICK_CAP) return null;
    if (map.size === 0) return [];
    ensure();
    const n = map.size;
    const inp = vTickIn;
    let i = 0;
    for (const [k, v] of map) {
      const b = i * 5;
      let x, y, z;
      if (v && v.x !== undefined) { x = v.x | 0; y = v.y | 0; z = v.z | 0; }
      else { const a = k.split(','); x = a[0] | 0; y = a[1] | 0; z = a[2] | 0; }
      inp[b] = x; inp[b + 1] = y; inp[b + 2] = z;
      inp[b + 3] = (v && v.until) | 0;
      inp[b + 4] = (kind === 'diode' || kind === 'obs') ? (v && v.on ? 1 : 0)
        : kind === 'torch' ? (((v && v.want) ? 1 : 0) | ((((v && v.m) || 0) & 7) << 1)) : 0;
      i++;
    }
    const cap = Math.min(TICK_CAP, maxScan > 0 ? maxScan : TICK_CAP);
    const r = api.ticks26.tickBatch(qid | 0, tick | 0, cap, TICK_IN, n, TICK_OUT, TICK_CAP);
    if (!(r >= 0)) return null;
    const o = new Uint32Array(buf, TICK_OUT, r * 5);
    const out = new Array(r);
    for (let i = 0; i < r; i++) {
      const b = i * 5;
      out[i] = {
        x: o[b] | 0, y: o[b + 1] | 0, z: o[b + 2] | 0,
        due: o[b + 3] | 0, payload: o[b + 4] >>> 0,
      };
    }
    return out;
  }

  return {
    info,
    get ready() { return ready; },
    fail,
    fillBox,
    fluidUpdate,
    fluidTickBatch,
    fluidTickGrid,
    fluidTickGridRaw,
    tickBatch,
    popDueResident,
    beginRedstoneGrid,
    redstoneGridSet,
    redstoneAuxSet,
    gridChunkLoaded,
    resetResident,
    invalidateRedstoneGrid: () => { gridActive = false; gridValid = false; },
    wireLevel: (x, y, z) => redstoneCall('wireLevel', x, y, z),
    poweredAt: (x, y, z) => redstoneCall('powered', x, y, z) !== 0,
    strongBlock: (x, y, z) => redstoneCall('strongBlock', x, y, z) !== 0,
    weakBlock: (x, y, z) => redstoneCall('weakBlock', x, y, z) !== 0,
    weakPow: (x, y, z) => redstoneCall('weakPow', x, y, z),
    torchWant: (x, y, z) => redstoneCall('torchWant', x, y, z) !== 0,
    repeaterFed: (x, y, z, m) => redstoneCall('repeaterFed', x, y, z, [m | 0]) !== 0,
    comparatorFed: (x, y, z, m, measure, cmdbOk) =>
      redstoneCall('comparatorFed', x, y, z, [m | 0, measure | 0, cmdbOk | 0]),
    observerPower: (x, y, z) => redstoneCall('observerPower', x, y, z),
    railShape: (x, y, z, curved) => redstoneCall('railShape', x, y, z, [curved ? 1 : 0], false),
    doorDecide,
    pistonPlan,
    pistonPullable,
    ticks: api ? api.ticks26 : null,
    tickGet,
    popDueWindows,
    key,
  };
}
