// redstone-diff.mjs — Rust redstone/tick kernels (redstone26_* / ticks26_*)
// vs the JavaScript redstone logic in app/js/local/server.js and
// app/js/local/pistons.js, scenario by scenario.
//
//   node rustcore/tools/redstone-diff.mjs [--json]
//
// Scenarios are built above real converted oracle chunks from
// tests/fixtures/263-oracle-seed42.bin and seed0.bin: wire power from levers
// and torches, repeaters, comparators (chest / command block / compare /
// subtract), pistons pushing and pulling blocks (slime, obsidian, tile
// entities, fragile blocks), lamps, doors (including support loss) and rails
// (shapes and powered-rail conduction). Both paths get the same setup, ticks
// and toggles; checkpoints and the final world (states, queues, drops,
// block actions, sounds) are compared. Prints PASS only on 0 mismatches.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const realNow = performance.now.bind(performance);
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const H = await import('./sim-harness.mjs');
const { loadFixtures, makeServer, initServer, resetServer, rawPut, put, sectionSnapshot, sectionHash, fullSnapshot, firstStateDiff, st, idOf, metaOf } = H;

const fixtures = await loadFixtures();
const js = makeServer({ rustFluids: false, rustRedstone: false });
const rust = await initServer(makeServer({ rustFluids: false, rustRedstone: true }));
if (!rust.sim || !rust.sim.ready || !rust.simRedstoneOn) {
  console.error('redstone-diff: Rust redstone not active: ' + JSON.stringify(rust.sim && rust.sim.info));
  process.exit(1);
}
if (rust.simFluidOn) console.error('redstone-diff: warning: fluid path unexpectedly on');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rnd, n) => Math.floor(rnd() * n);
const pick = (rnd, a) => a[ri(rnd, a.length)];

const STONE = 1, COBBLE = 4, PLANKS = 5, LOG = 17, GLASS = 20, PISTON = 33,
  PISTON_STICKY = 29, HEAD = 34, CHEST = 54, WIRE = 55, DOOR = 64, LEVER = 69,
  IRON_DOOR = 71, TORCH_RS = 76, TORCH_RS_OFF = 75, REPEATER = 93, REPEATER_ON = 94,
  LAMP = 123, LAMP_LIT = 124, CMDB = 137, COMPARATOR = 149, COMPARATOR_ON = 150,
  RS_BLOCK = 152, SLIME = 165, OBSIDIAN = 49, TORCH = 50, GRASS = 31,
  RAIL = 66, RAIL_POWER = 27, RAIL_ACTIV = 157, RAIL_DETECT = 28,
  TRAPPED = 146;

// diodeOut: facing 0=+z 1=-x 2=-z 3=+x
const FDIRS = [[0, 1], [-1, 0], [0, -1], [1, 0]];
// piston facing 0=down 1=up 2=-z 3=+z 4=-x 5=+x
const PDIRS = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];

function makeDescriptor(i) {
  const seed = (0x85ebca6b ^ Math.imul(i + 1, 2246822519)) >>> 0;
  const rnd = mulberry32(seed);
  return { i, seed, fixture: i % fixtures.length, type: i % 7, variant: ri(rnd, 100000) };
}

function fillBase(server, ax, az) {
  for (let dx = -1; dx <= 12; dx++)
    for (let dz = -1; dz <= 12; dz++) rawPut(server, ax + dx, 200, az + dz, st(STONE, 0));
}

function inside(ax, az, x, z, m = 1) {
  return x >= ax + m && x <= ax + 10 && z >= az + m && z <= az + 10;
}

function runScenario(server, d) {
  const rnd = mulberry32((d.seed ^ 0x2545f491) >>> 0);
  const fixture = fixtures[d.fixture];
  resetServer(server, fixture, false);
  const ax = fixture.cx * 16 + 2, az = fixture.cz * 16 + 2;
  const y = 201;
  fillBase(server, ax, az);
  const cells = [];
  const add = (x, yy, z, id, meta = 0) => { put(server, x, yy, z, st(id, meta)); cells.push([x, yy, z]); };
  const toggles = []; // { tick, x, y, z, state }
  let totalTicks = 12;
  const checkpointsSet = new Set();

  if (d.type === 0) {
    // wire power from a lever, redstone block or redstone torch
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const di = ri(rnd, 4), dx = dirs[di][0], dz = dirs[di][1];
    let sx = ax + 4 + ri(rnd, 3), sz = az + 4 + ri(rnd, 3);
    let maxLen = 0;
    while (maxLen < 5 && inside(ax, az, sx + dx * (maxLen + 1), sz + dz * (maxLen + 1), 0)) maxLen++;
    const len = 1 + ri(rnd, Math.max(1, maxLen));
    // keep the line inside the arena
    if (!inside(ax, az, sx + dx * (len - 1), sz + dz * (len - 1), 0)) { sx = ax + 4; sz = az + 4; }
    // re-fit from the corrected start
    let len2 = 0;
    while (len2 < len && inside(ax, az, sx + dx * len2, sz + dz * len2, 0)) len2++;
    const L = Math.max(1, len2);
    for (let k = 0; k < L; k++) add(sx + dx * k, y, sz + dz * k, WIRE, 0);
    if (ri(rnd, 3) === 0 && L >= 2) {
      const bx = sx + dx * (L - 1), bz = sz + dz * (L - 1);
      const pdx = -dz, pdz = dx;
      if (inside(ax, az, bx + pdx, bz + pdz, 0)) add(bx + pdx, y, bz + pdz, WIRE, 0);
    }
    // feed cell behind the first wire (or next to it if the wall is close)
    const fx = sx - dx, fz = sz - dz;
    let feed = [fx, y, fz];
    if (!inside(ax, az, fx, fz, 0)) feed = [sx + dx * -1, y, sz + dz * -1];
    const ftype = ri(rnd, 3);
    const on0 = ri(rnd, 4) !== 0;
    let feedState;
    if (ftype === 0) { feedState = st(RS_BLOCK, 0); add(feed[0], feed[1], feed[2], RS_BLOCK, 0); }
    else if (ftype === 1) { feedState = st(LEVER, 5 | (on0 ? 8 : 0)); add(feed[0], feed[1], feed[2], LEVER, 5 | (on0 ? 8 : 0)); }
    else { feedState = st(on0 ? TORCH_RS : TORCH_RS_OFF, 5); add(feed[0], feed[1], feed[2], on0 ? TORCH_RS : TORCH_RS_OFF, 5); }
    // sometimes toggle the source
    if (ri(rnd, 2) === 0) {
      const tick = 2 + ri(rnd, 3);
      let next;
      if (ftype === 0) next = feedState === 0 ? st(RS_BLOCK, 0) : st(0, 0);
      else if (ftype === 1) next = st(LEVER, 5 | ((feedState & 8) ? 0 : 8));
      else next = st(idOf(feedState) === TORCH_RS ? TORCH_RS_OFF : TORCH_RS, 5);
      toggles.push({ tick, x: feed[0], y: feed[1], z: feed[2], state: next });
    }
    // an extra dead-end wire cell at the far end is sometimes added to test propagation
    totalTicks = 10;
    for (const t of [1, 4, 10]) checkpointsSet.add(t);
  } else if (d.type === 1) {
    // repeaters: wire -> repeater -> wire/lamp
    const facing = ri(rnd, 4);
    const [qx, qz] = FDIRS[facing];
    const cx = ax + 5 + ri(rnd, 3) - 1, cz = az + 5 + ri(rnd, 3) - 1;
    // choose a centre where back-2 .. out+2 fit in the interior
    const cX = ax + 5 + (ri(rnd, 3) - 1), cZ = az + 5 + (ri(rnd, 3) - 1);
    const okAt = (x, z) => inside(ax, az, x - qx * 2, z - qz * 2, 0) && inside(ax, az, x + qx * 2, z + qz * 2, 0);
    const rx = okAt(cX, cZ) ? cX : ax + 5, rz = okAt(cX, cZ) ? cZ : az + 5;
    const delay = ri(rnd, 4);
    add(rx, y, rz, REPEATER, facing | (delay << 2));
    add(rx - qx, y, rz - qz, WIRE, 0);
    // feed behind the wire
    const fX = rx - qx * 2, fZ = rz - qz * 2;
    const ftype = ri(rnd, 3);
    const on0 = ri(rnd, 2) === 0;
    if (ftype === 0) add(fX, y, fZ, RS_BLOCK, 0);
    else if (ftype === 1) add(fX, y, fZ, LEVER, 5 | (on0 ? 8 : 0));
    else add(fX, y, fZ, on0 ? TORCH_RS : TORCH_RS_OFF, 5);
    // output wire + lamp
    add(rx + qx, y, rz + qz, WIRE, 0);
    const lamp = ri(rnd, 2) === 0;
    if (lamp) add(rx + qx * 2, y, rz + qz * 2, LAMP, 0);
    if (ri(rnd, 3) === 0) {
      const tick = 3 + ri(rnd, 4);
      const cur = server.getBlock(fX, y, fZ), cid = idOf(cur);
      let next;
      if (cid === RS_BLOCK) next = 0;
      else if (cid === LEVER) next = st(LEVER, 5 | ((metaOf(cur) & 8) ? 0 : 8));
      else next = st(cid === TORCH_RS ? TORCH_RS_OFF : TORCH_RS, 5);
      toggles.push({ tick, x: fX, y, z: fZ, state: next });
    }
    totalTicks = 18;
    for (const t of [2, 6, 10, 18]) checkpointsSet.add(t);
  } else if (d.type === 2) {
    // comparators: chest / command block / wire back, side input, compare/subtract
    const facing = ri(rnd, 4);
    const [qx, qz] = FDIRS[facing];
    const cx = ax + 5, cz = az + 5;
    const subtract = ri(rnd, 2) === 0;
    add(cx, y, cz, COMPARATOR, facing | (subtract ? 4 : 0));
    const bx = cx - qx, bz = cz - qz;
    const mode = ri(rnd, 3);
    if (mode === 0) {
      // chest with random contents
      add(bx, y, bz, CHEST, 0);
      const slots = new Array(27).fill(null);
      const nItems = ri(rnd, 7);
      for (let k = 0; k < nItems; k++) {
        const s = ri(rnd, 27);
        slots[s] = { id: pick(rnd, [1, 4, 5, 12, 17, 264]), count: 1 + ri(rnd, 64) };
      }
      server.chestLoot.set(bx + ',' + y + ',' + bz, slots);
    } else if (mode === 1) {
      add(bx, y, bz, CMDB, 0);
      server.cmdb.set(bx + ',' + y + ',' + bz, { cmd: '', track: true, out: '', ok: ri(rnd, 16), pow: false, cd: 0 });
    } else {
      // wire + lever/rs block behind
      add(bx, y, bz, WIRE, 0);
      const px = bx - qx, pz = bz - qz;
      if (inside(ax, az, px, pz, 0)) {
        if (ri(rnd, 2) === 0) add(px, y, pz, RS_BLOCK, 0);
        else add(px, y, pz, LEVER, 5 | (ri(rnd, 2) ? 8 : 0));
      }
    }
    // side inputs (one or two sides, sometimes powered)
    const pxv = qz, pzv = -qx;
    const sides = [[cx + pxv, cz + pzv], [cx - pxv, cz - pzv]];
    for (const [sx, sz] of sides) {
      if (!inside(ax, az, sx, sz, 0)) continue;
      if (ri(rnd, 2) === 0) {
        const stype = ri(rnd, 3);
        if (stype === 0) add(sx, y, sz, RS_BLOCK, 0);
        else if (stype === 1) add(sx, y, sz, LEVER, 5 | (ri(rnd, 2) ? 8 : 0));
        else add(sx, y, sz, WIRE, 0);
      }
    }
    // output wire and lamp
    const ox = cx + qx, oz = cz + qz;
    add(ox, y, oz, WIRE, 0);
    if (inside(ax, az, ox + qx, oz + qz, 0) && ri(rnd, 2) === 0) add(ox + qx, y, oz + qz, LAMP, 0);
    // optional side/back power toggle
    if (ri(rnd, 2) === 0) {
      const toggleSide = ri(rnd, 2) === 0;
      let tx, tz;
      if (toggleSide) {
        const s = sides[ri(rnd, 2)];
        tx = s[0]; tz = s[1];
      } else { tx = bx; tz = bz; }
      if (inside(ax, az, tx, tz, 0)) {
        const cur = server.getBlock(tx, y, tz), cid = idOf(cur);
        let next = null;
        if (cid === RS_BLOCK) next = 0;
        else if (cid === LEVER) next = st(LEVER, 5 | ((metaOf(cur) & 8) ? 0 : 8));
        else if (cid === WIRE) { const p2 = [tx - qx, tz - qz]; if (inside(ax, az, p2[0], p2[1], 0)) next = null; }
        if (next !== null) toggles.push({ tick: 4 + ri(rnd, 3), x: tx, y, z: tz, state: next });
        else {
          // place a lever next to the side wire to flip it
          const lx = tx + 0, lz2 = tz + 0;
          if (cid === WIRE) {
            // replace the wire with a lit/off lever
            toggles.push({ tick: 4 + ri(rnd, 3), x: tx, y, z: tz, state: st(LEVER, 5 | (ri(rnd, 2) ? 8 : 0)) });
          }
        }
      }
    }
    if (mode === 1 && ri(rnd, 3) === 0) {
      // change the command block SuccessCount
      const key = bx + ',' + y + ',' + bz;
      toggles.push({ tick: 5 + ri(rnd, 3), x: bx, y, z: bz, state: st(CMDB, 0), cmdb: ri(rnd, 16) });
    }
    totalTicks = 16;
    for (const t of [2, 5, 9, 16]) checkpointsSet.add(t);
  } else if (d.type === 3) {
    // pistons pushing and pulling blocks
    const facing = pick(rnd, [2, 3, 4, 5, 1, 0]);
    const [fx, fy, fz] = PDIRS[facing];
    const sticky = ri(rnd, 2) === 0;
    let px = ax + 5, py = y, pz = az + 5;
    const maxChain = facing === 0 ? 1 : 3;
    const chainLen = ri(rnd, maxChain + 1);
    // ensure chain fits
    let fits = true;
    for (let k = 1; k <= chainLen; k++) {
      const tx = px + fx * k, ty = py + fy * k, tz = pz + fz * k;
      if (!inside(ax, az, tx, tz, 1) || ty < 201 || ty > 205) { fits = false; break; }
    }
    if (!fits) { px = ax + 5; pz = az + 5; }
    // retry with a shorter chain when the facing points out of the arena
    let cl = chainLen;
    while (cl > 0) {
      const tx = px + fx * cl, ty = py + fy * cl, tz = pz + fz * cl;
      if (inside(ax, az, tx, tz, 1) && ty >= 201 && ty <= 205) break;
      cl--;
    }
    add(px, py, pz, sticky ? PISTON_STICKY : PISTON, facing);
    const used = new Set([px + ',' + py + ',' + pz]);
    const putIfFree = (x, yy, z, id, meta = 0) => {
      const k = x + ',' + yy + ',' + z;
      if (used.has(k) || !inside(ax, az, x, z, 1) || yy < 201 || yy > 206) return false;
      used.add(k);
      add(x, yy, z, id, meta);
      return true;
    };
    const PUSH_IDS = [STONE, COBBLE, PLANKS, LOG, GLASS, SLIME, SLIME, OBSIDIAN, CHEST, PISTON, HEAD, TORCH, GRASS];
    let slimeAt = null;
    for (let k = 1; k <= cl; k++) {
      const tx = px + fx * k, ty = py + fy * k, tz = pz + fz * k;
      const id = pick(rnd, PUSH_IDS);
      const meta = id === PISTON ? ri(rnd, 6) : 0;
      putIfFree(tx, ty, tz, id, meta);
      if (id === SLIME) slimeAt = [tx, ty, tz];
    }
    if (slimeAt && ri(rnd, 2) === 0) {
      // slime branch: a block stuck to one side
      const side = pick(rnd, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
      const br = [slimeAt[0] + side[0], slimeAt[1], slimeAt[2] + side[1]];
      putIfFree(br[0], br[1], br[2], pick(rnd, [STONE, COBBLE, PLANKS, GLASS, TORCH]), 0);
    }
    // power block/lever on a side of the piston
    const perp = facing === 4 || facing === 5 ? [[0, 0, 1], [0, 0, -1], [0, 1, 0], [0, -1, 0]]
      : [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
    let pcell = null;
    for (const o of perp) {
      const sx = px + o[0], sy = py + o[1], sz = pz + o[2];
      if (inside(ax, az, sx, sz, 1) && sy >= 201 && sy <= 204 && !used.has(sx + ',' + sy + ',' + sz)) { pcell = [sx, sy, sz]; break; }
    }
    if (!pcell) { pcell = [px + 1, py, pz]; if (!inside(ax, az, pcell[0], pcell[2], 1)) pcell = [px - 1, py, pz]; }
    const useRs = ri(rnd, 2) === 0;
    let offToggle = null;
    if (useRs) {
      add(pcell[0], pcell[1], pcell[2], RS_BLOCK, 0);
      offToggle = { x: pcell[0], y: pcell[1], z: pcell[2], state: 0 };
    } else {
      // stone mount + lever on top of it
      if (pcell[1] + 1 <= 205) {
        add(pcell[0], pcell[1], pcell[2], STONE, 0);
        add(pcell[0], pcell[1] + 1, pcell[2], LEVER, 5 | 8);
        offToggle = { x: pcell[0], y: pcell[1] + 1, z: pcell[2], state: st(LEVER, 5) };
      } else {
        add(pcell[0], pcell[1], pcell[2], RS_BLOCK, 0);
        offToggle = { x: pcell[0], y: pcell[1], z: pcell[2], state: 0 };
      }
    }
    const startOff = ri(rnd, 5) === 0;
    if (startOff) {
      // start unpowered then turn on, then off
      toggles.push({ tick: 1, x: offToggle.x, y: offToggle.y, z: offToggle.z, state: stateOnOf(offToggle.state, useRs) });
      toggles.push({ tick: 4 + ri(rnd, 2), x: offToggle.x, y: offToggle.y, z: offToggle.z, state: offToggle.state });
    } else {
      toggles.push({ tick: 3 + ri(rnd, 3), x: offToggle.x, y: offToggle.y, z: offToggle.z, state: offToggle.state });
    }
    totalTicks = 14;
    for (const t of [1, 3, 6, 14]) checkpointsSet.add(t);
  } else if (d.type === 4) {
    // lamps: on delay 4 ticks, off instant, short pulse
    const lx = ax + 5 + ri(rnd, 1), lz = az + 5 + ri(rnd, 1);
    add(lx, y, lz, LAMP, 0);
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const ddir = pick(rnd, dirs);
    const wireLen = ri(rnd, 4);
    let allFit = true;
    for (let k = 1; k <= wireLen + 1; k++) if (!inside(ax, az, lx + ddir[0] * k, lz + ddir[1] * k, 0)) allFit = false;
    const wl = allFit ? wireLen : 0;
    for (let k = 1; k <= wl; k++) add(lx + ddir[0] * k, y, lz + ddir[1] * k, WIRE, 0);
    const sx = lx + ddir[0] * (wl + 1), sz = lz + ddir[1] * (wl + 1);
    const leverSrc = ri(rnd, 2) === 0;
    const startOn = ri(rnd, 4) !== 0;
    if (leverSrc) add(sx, y, sz, LEVER, 5 | (startOn ? 8 : 0));
    else if (startOn) add(sx, y, sz, RS_BLOCK, 0);
    // if the rs block is initially off the cell stays empty
    const onState = leverSrc ? st(LEVER, 5 | 8) : st(RS_BLOCK, 0);
    const offState = leverSrc ? st(LEVER, 5) : 0;
    const shortPulse = ri(rnd, 5) === 0;
    if (shortPulse) {
      // ensure off then a short 1-tick pulse
      if (startOn) toggles.push({ tick: 1, x: sx, y, z: sz, state: offState });
      toggles.push({ tick: 2, x: sx, y, z: sz, state: onState });
      toggles.push({ tick: 3, x: sx, y, z: sz, state: offState });
    } else if (startOn) {
      toggles.push({ tick: 3 + ri(rnd, 3), x: sx, y, z: sz, state: offState });
      if (ri(rnd, 2) === 0) toggles.push({ tick: 10 + ri(rnd, 2), x: sx, y, z: sz, state: onState });
    } else {
      toggles.push({ tick: 2 + ri(rnd, 3), x: sx, y, z: sz, state: onState });
      if (ri(rnd, 2) === 0) toggles.push({ tick: 11 + ri(rnd, 2), x: sx, y, z: sz, state: offState });
    }
    totalTicks = 18;
    for (const t of [2, 5, 8, 12, 18]) checkpointsSet.add(t);
  } else if (d.type === 5) {
    // doors: power edge memory, iron vs wood, support loss / missing upper
    const did = pick(rnd, [DOOR, IRON_DOOR, 193, 194, 195, 196, 197]);
    const dx0 = ax + 5 + (ri(rnd, 3) - 1), dz0 = az + 5 + (ri(rnd, 3) - 1);
    const open0 = ri(rnd, 2) === 0;
    const hinge = ri(rnd, 2);
    const upPowered0 = ri(rnd, 2) === 0;
    add(dx0, y, dz0, did, 0 | (open0 ? 4 : 0));
    add(dx0, y + 1, dz0, did, 8 | hinge | (upPowered0 ? 2 : 0));
    // power source next to the lower half
    const side = pick(rnd, [[1, 0], [-1, 0], [0, 1], [0, -1]]);
    let sx = dx0 + side[0], sz = dz0 + side[1];
    if (!inside(ax, az, sx, sz, 0)) { sx = dx0 - side[0]; sz = dz0 - side[1]; }
    const useRs = ri(rnd, 2) === 0;
    const startOn = ri(rnd, 2) === 0;
    let onState, offState, tcell;
    if (useRs) {
      if (startOn) add(sx, y, sz, RS_BLOCK, 0);
      onState = st(RS_BLOCK, 0); offState = 0; tcell = [sx, y, sz];
    } else {
      if (y + 1 <= 205) {
        add(sx, y, sz, STONE, 0);
        add(sx, y + 1, sz, LEVER, 5 | (startOn ? 8 : 0));
        onState = st(LEVER, 5 | 8); offState = st(LEVER, 5); tcell = [sx, y + 1, sz];
      } else {
        if (startOn) add(sx, y, sz, RS_BLOCK, 0);
        onState = st(RS_BLOCK, 0); offState = 0; tcell = [sx, y, sz];
      }
    }
    const supportLoss = ri(rnd, 5) === 0;
    const upperGone = !supportLoss && ri(rnd, 7) === 0;
    if (supportLoss) {
      toggles.push({ tick: 3 + ri(rnd, 2), x: dx0, y: 200, z: dz0, state: 0 });
    } else if (upperGone) {
      toggles.push({ tick: 3 + ri(rnd, 2), x: dx0, y: y + 1, z: dz0, state: 0 });
    } else {
      toggles.push({ tick: 3 + ri(rnd, 2), x: tcell[0], y: tcell[1], z: tcell[2], state: startOn ? offState : onState });
      if (ri(rnd, 2) === 0) toggles.push({ tick: 8 + ri(rnd, 2), x: tcell[0], y: tcell[1], z: tcell[2], state: startOn ? onState : offState });
    }
    totalTicks = 14;
    for (const t of [1, 4, 7, 14]) checkpointsSet.add(t);
  } else {
    // rails: shapes, automatic curves, powered-rail conduction
    const alongX = ri(rnd, 2) === 0;
    const diag = alongX ? [1, 0] : [0, 1];
    const len = 2 + ri(rnd, 5);
    let x0 = alongX ? ax + 2 : ax + 5, z0 = alongX ? az + 5 : az + 2;
    if (!alongX) { x0 = ax + 5; z0 = az + 2; }
    if (alongX) { x0 = ax + 2; z0 = az + 5; }
    if (!inside(ax, az, x0 + diag[0] * (len - 1), z0 + diag[1] * (len - 1), 0)) {
      // keep inside by shortening
    }
    let rlen = len;
    while (rlen > 1 && !inside(ax, az, x0 + diag[0] * (rlen - 1), z0 + diag[1] * (rlen - 1), 0)) rlen--;
    const RAIL_IDS = [RAIL, RAIL_POWER, RAIL_POWER, RAIL_ACTIV, RAIL_DETECT];
    for (let k = 0; k < rlen; k++) {
      const rid = pick(rnd, RAIL_IDS);
      let meta;
      if (rid === RAIL) meta = pick(rnd, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
      else meta = (rid === RAIL_DETECT ? 0 : (ri(rnd, 2) ? 8 : 0)) | pick(rnd, [0, 1]);
      add(x0 + diag[0] * k, y, z0 + diag[1] * k, rid, meta);
    }
    // curve extension at the end for plain rails
    if (ri(rnd, 2) === 0) {
      const ex = x0 + diag[0] * rlen, ez = z0 + diag[1] * rlen;
      if (inside(ax, az, ex, ez, 0)) {
        const perp = alongX ? [0, -1] : [-1, 0];
        if (inside(ax, az, ex + perp[0], ez + perp[1], 0)) add(ex + perp[0], y, ez + perp[1], RAIL, pick(rnd, [0, 1, 2, 3, 6, 7, 8, 9]));
      }
    }
    // power source next to one rail
    const si = ri(rnd, rlen);
    const rx = x0 + diag[0] * si, rz = z0 + diag[1] * si;
    const pside = alongX ? [0, 1] : [1, 0];
    let sx = rx + pside[0], sz = rz + pside[1];
    if (!inside(ax, az, sx, sz, 0)) { sx = rx - pside[0]; sz = rz - pside[1]; }
    const useRs = ri(rnd, 2) === 0;
    const startOn = ri(rnd, 4) !== 0;
    let onState, offState, tcell;
    if (useRs) {
      if (startOn) add(sx, y, sz, RS_BLOCK, 0);
      onState = st(RS_BLOCK, 0); offState = 0; tcell = [sx, y, sz];
    } else {
      if (y + 1 <= 205) {
        add(sx, y, sz, STONE, 0);
        add(sx, y + 1, sz, LEVER, 5 | (startOn ? 8 : 0));
        onState = st(LEVER, 5 | 8); offState = st(LEVER, 5); tcell = [sx, y + 1, sz];
      } else {
        if (startOn) add(sx, y, sz, RS_BLOCK, 0);
        onState = st(RS_BLOCK, 0); offState = 0; tcell = [sx, y, sz];
      }
    }
    if (ri(rnd, 2) === 0) {
      toggles.push({ tick: 3 + ri(rnd, 2), x: tcell[0], y: tcell[1], z: tcell[2], state: startOn ? offState : onState });
    }
    const supportLoss = ri(rnd, 6) === 0;
    if (supportLoss) toggles.push({ tick: 4 + ri(rnd, 2), x: rx, y: 200, z: rz, state: 0 });
    totalTicks = 10;
    for (const t of [1, 3, 6, 10]) checkpointsSet.add(t);
  }

  // wake all placed cells: exactly what setBlock / notifyRS does on placement
  for (const [x, yy, z] of cells) server.notifyRS(x, yy, z);
  // cmdb entries may be created on placement: apply requested cmdb values after puts
  for (const tg of toggles) if (tg.cmdb !== undefined) { /* applied when fired */ }

  const tset = [...checkpointsSet].sort((a, b) => a - b);
  const hashes = [];
  let simMs = 0;
  for (let t = 1; t <= totalTicks; t++) {
    server.tickN = t;
    for (const tg of toggles) {
      if (tg.tick === t) {
        if (tg.cmdb !== undefined) {
          const old = server.cmdb.get(tg.x + ',' + tg.y + ',' + tg.z) || { cmd: '', track: true, out: '', pow: false, cd: 0 };
          server.cmdb.set(tg.x + ',' + tg.y + ',' + tg.z, { ...old, ok: tg.cmdb });
        } else {
          server.setBlock(tg.x, tg.y, tg.z, tg.state, { noGen: true });
        }
      }
    }
    const t0 = realNow();
    server.redstoneTick();
    simMs += realNow() - t0;
    if (tset.includes(t)) hashes.push(sectionHash(sectionSnapshot(server)));
  }
  const snap = fullSnapshot(server);
  return { snap, hashes, simMs, ticks: totalTicks };
}

function stateOnOf(offState, useRs) {
  if (useRs) return st(RS_BLOCK, 0);
  return st(LEVER, 5 | 8);
}

const SCENARIOS = 2100;
const descs = [];
for (let i = 0; i < SCENARIOS; i++) descs.push(makeDescriptor(i));

let mismatches = 0;
const bad = [];
let rustMs = 0, jsMs = 0, rustTicks = 0, jsTicks = 0;
const typeCounts = new Array(7).fill(0);
const tAll0 = realNow();
for (let di = 0; di < descs.length; di++) {
  const d = descs[di];
  typeCounts[d.type]++;
  let jr, rr;
  if (di & 1) {
    rr = runScenario(rust, d);
    jr = runScenario(js, d);
  } else {
    jr = runScenario(js, d);
    rr = runScenario(rust, d);
  }
  rustMs += rr.simMs; jsMs += jr.simMs;
  rustTicks += rr.ticks; jsTicks += jr.ticks;
  let why = null;
  if (jr.snap.stateHash !== rr.snap.stateHash) {
    const diff = firstStateDiff(jr.snap.state, rr.snap.state);
    why = `state ${diff.count} cells differ, first ${JSON.stringify(diff.first)}`;
  } else if (JSON.stringify(jr.snap.queues) !== JSON.stringify(rr.snap.queues)) {
    let fld = '';
    for (const k of Object.keys(jr.snap.queues)) if (jr.snap.queues[k] !== rr.snap.queues[k]) { fld = k; break; }
    why = 'queues differ field=' + fld + ' js=' + String(jr.snap.queues[fld]).slice(0, 180) + ' rust=' + String(rr.snap.queues[fld]).slice(0, 180);
  } else if (jr.snap.fx.join(',') !== rr.snap.fx.join(',')) {
    why = 'effects differ js=' + jr.snap.fx.slice(0, 10).join(',') + ' rust=' + rr.snap.fx.slice(0, 10).join(',');
  } else if (jr.snap.drops !== rr.snap.drops) {
    why = 'drops differ js=' + jr.snap.drops.slice(0, 140) + ' rust=' + rr.snap.drops.slice(0, 140);
  } else if (jr.hashes.join(',') !== rr.hashes.join(',')) {
    why = 'checkpoint state hash differs js=' + jr.hashes.join(',') + ' rust=' + rr.hashes.join(',');
  }
  if (why) {
    mismatches++;
    if (bad.length < 40) bad.push(`#${di} type=${d.type} fixture=${d.fixture} seed=${d.seed}: ${why}`);
  }
}

const ok = mismatches === 0;
const out = {
  scenarios: descs.length,
  mismatches,
  rustMsPerTick: +(rustMs / Math.max(1, rustTicks)).toFixed(4),
  jsMsPerTick: +(jsMs / Math.max(1, jsTicks)).toFixed(4),
  totalTicks: rustTicks,
  wallMs: +(realNow() - tAll0).toFixed(1),
  fixtures: fixtures.length,
  types: {
    wire: typeCounts[0], repeater: typeCounts[1], comparator: typeCounts[2], piston: typeCounts[3],
    lamp: typeCounts[4], door: typeCounts[5], rail: typeCounts[6],
  },
  wasm: { redstone: !!rust.simRedstoneOn, ticks: !!(rust.sim && rust.sim.ticks) },
  ok,
  failures: bad,
};
if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`redstone-diff: ${out.scenarios} scenarios compared, ${out.mismatches} mismatches ` +
    `(${out.fixtures} real oracle chunks; ${out.totalTicks} redstone ticks per path)`);
  console.log(`redstone-diff: ${out.rustMsPerTick} ms/tick Rust vs ${out.jsMsPerTick} ms/tick JS`);
  console.log(`redstone-diff: types wire=${out.types.wire} repeater=${out.types.repeater} comparator=${out.types.comparator} ` +
    `piston=${out.types.piston} lamp=${out.types.lamp} door=${out.types.door} rail=${out.types.rail}`);
  if (bad.length) console.log(bad.join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
