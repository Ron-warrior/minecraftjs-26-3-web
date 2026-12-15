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
  const info = { used: false, error: null };
  let ready = false;
  let api = null;
  let buf = null;
  let u16 = null, u32 = null, u8 = null;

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
    }
  }

  try {
    api = mcrsSync();
    if (!api || api.impl !== 'wasm' || !api.fluids26 || !api.ticks26 || !api.redstone26) {
      throw new Error('core has no fluids26/ticks26/redstone26 exports');
    }
    const mem = api.mcrsMemory().buffer;
    if (SIM_BASE + 1024 * 1024 > mem.byteLength) {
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
    const gb = env.getBlock, an = env.analog, cp = env.comp, tr = env.trappedOpen;
    let i = 0;
    for (let dy = -2; dy <= 2; dy++) {
      const wy = y + dy;
      for (let dz = -2; dz <= 2; dz++) {
        const wz = z + dz;
        for (let dx = -2; dx <= 2; dx++) {
          const wx = x + dx;
          u16[i] = gb(wx, wy, wz) & 0xffff;
          if (withAux) {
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

  function redstoneCall(name, x, y, z, args) {
    if (!ready) return 0;
    fillBox(x, y, z, true);
    return api.redstone26[name](BOX_STATES, BOX_AUX, ...(args || []));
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
    fillBox(x, y, z, true);
    const code = api.redstone26.door(BOX_STATES, BOX_AUX, id | 0, BOX_OUT);
    const o = new Uint32Array(buf, BOX_OUT, 4);
    return { code: code | 0, lower: o[1] & 0xffff, upper: o[2] & 0xffff, want: o[3] | 0 };
  }

  function pistonPlan(px, py, pz, facing, extending) {
    if (!ready) return null;
    ensure();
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
    const ok = api.redstone26.pistonPlan(
      PLAN_PTR, PLAN_N, PLAN_N, PLAN_N, ox, oy, oz, px, py, pz,
      facing | 0, extending ? 1 : 0, PLAN_OUT,
    );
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

  return {
    info,
    get ready() { return ready; },
    fail,
    fillBox,
    fluidUpdate,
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
    railShape: (x, y, z, curved) => {
      if (!ready) return 0;
      fillBox(x, y, z, false);
      return api.redstone26.railShape(BOX_STATES, curved ? 1 : 0) | 0;
    },
    doorDecide,
    pistonPlan,
    pistonPullable,
    ticks: api ? api.ticks26 : null,
    tickGet,
    popDueWindows,
    key,
  };
}
