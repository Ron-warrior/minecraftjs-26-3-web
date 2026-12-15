// fluids-diff.mjs — Rust fluid rules (fluids26_update) and Rust block-tick
// queue (ticks26_*) vs the JavaScript fluid simulation in
// app/js/local/server.js, scenario by scenario.
//
//   node rustcore/tools/fluids-diff.mjs [--json]
//
// Scenarios live above real converted oracle chunks from
// tests/fixtures/263-oracle-seed42.bin and seed0.bin. They cover water on
// slopes, falling water, lava meeting water (cobblestone/obsidian), source
// removal, lava flow and fluid flow over the real fixture terrain. Both paths
// get the same setup and the same tick count; checkpoints and the final world
// (section states, queues, drops, sound effects) are compared. Prints PASS
// only on 0 mismatches.
import fs from 'node:fs';

const ROOT = new URL('../../', import.meta.url).pathname;
const JSON_OUT = process.argv.includes('--json');
const HR = process.hrtime.bigint;
const realNow = performance.now.bind(performance);
// Disable the JS-path wall-clock fluid cap (a nondeterministic pacing hint)
// so both paths get exactly the same per-tick budget: 150 queue entries.
globalThis.performance.now = () => 0;
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm'));

const H = await import('./sim-harness.mjs');
const { loadFixtures, makeServer, initServer, resetServer, rawPut, sectionSnapshot, sectionHash, fullSnapshot, firstStateDiff, st, idOf, metaOf } = H;

const fixtures = await loadFixtures();
const js = makeServer({ rustFluids: false, rustRedstone: false });
const rust = await initServer(makeServer({ rustFluids: true, rustRedstone: false }));
if (!rust.sim || !rust.sim.ready || !rust.simFluidOn) {
  console.error('fluids-diff: Rust fluids not active: ' + JSON.stringify(rust.sim && rust.sim.info));
  process.exit(1);
}
if (rust.simRedstoneOn) console.error('fluids-diff: warning: redstone path unexpectedly on');

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ri = (rnd, n) => Math.floor(rnd() * n);
const pick = (rnd, arr) => arr[ri(rnd, arr.length)];

const STONE = 1, COBBLE = 4, WATER = 8, WATER_S = 9, LAVA_F = 10, LAVA_S = 11, OBSIDIAN = 49;
const FRAGILE_SAMPLE = [50, 55, 69, 75, 76, 77, 66, 31, 38, 83, 132, 140];

function buildArena(ax, ay, az, rnd) {
  // floor y=ay (stone), walls on the 14x14 rim, interior 12x12
  for (let dx = -3; dx <= 10; dx++) {
    for (let dz = -3; dz <= 10; dz++) {
      const edge = dx === -3 || dx === 10 || dz === -3 || dz === 10;
      return null;
    }
  }
  return null;
}

function fillBase(server, ax, az) {
  // direct section writes (same as building blocks before the sim starts)
  for (let dx = -3; dx <= 10; dx++) {
    for (let dz = -3; dz <= 10; dz++) {
      rawPut(server, ax + dx, 200, az + dz, st(STONE, 0));
      if (dx === -3 || dx === 10 || dz === -3 || dz === 10) {
        for (let y = 201; y <= 205; y++) rawPut(server, ax + dx, y, az + dz, st(STONE, 0));
      }
    }
  }
}

function makeDescriptor(i) {
  const seed = (0x9e3779b1 ^ Math.imul(i + 1, 2654435761)) >>> 0;
  const rnd = mulberry32(seed);
  const fixture = i % fixtures.length;
  const type = i % 7; // 0/1 slope, 2 falling, 3 contact, 4 source removal, 5 lava flow, 6 real terrain
  return {
    i, seed, fixture, type,
    variant: ri(rnd, 1000),
  };
}

function runScenario(server, d, deep) {
  const rnd = mulberry32((d.seed ^ 0x51ed270b) >>> 0);
  const fixture = fixtures[d.fixture];
  resetServer(server, fixture, deep);
  const ax = fixture.cx * 16 + 3, az = fixture.cz * 16 + 3;
  const ay = 200;
  const fluidCells = [];
  let removeAt = -1, removeCell = null, physicsTicks = 60;

  const putFluid = (x, y, z, state) => {
    rawPut(server, x, y, z, state);
    fluidCells.push([x, y, z]);
  };

  if (d.type === 0 || d.type === 1) {
    // water on a raised platform / slope
    fillBase(server, ax, az);
    const w = 2 + ri(rnd, 5), l = 2 + ri(rnd, 5);
    const px0 = ax + 1 + ri(rnd, 12 - w), pz0 = az + 1 + ri(rnd, 12 - l);
    for (let x = px0; x < px0 + w; x++) for (let z = pz0; z < pz0 + l; z++) rawPut(server, x, ay + 1, z, st(STONE, 0));
    let sx, sy, sz;
    if (d.type === 1) {
      // staircase: second tier
      const w2 = Math.max(1, w - 2), l2 = Math.max(1, l - 2);
      const qx = px0 + ri(rnd, Math.max(1, w - w2 + 1)), qz = pz0 + ri(rnd, Math.max(1, l - l2 + 1));
      for (let x = qx; x < Math.min(px0 + w, qx + w2); x++) for (let z = qz; z < Math.min(pz0 + l, qz + l2); z++) rawPut(server, x, ay + 2, z, st(STONE, 0));
      sx = qx; sy = ay + 3; sz = qz;
      if (w2 <= 0 || l2 <= 0) { sx = px0; sy = ay + 2; sz = pz0; }
    } else {
      sx = px0 + ri(rnd, w); sy = ay + 2; sz = pz0 + ri(rnd, l);
    }
    putFluid(sx, sy, sz, st(WATER_S, 0));
    if (ri(rnd, 2)) putFluid(sx + 1, sy, sz, st(WATER_S, 0));
    if (ri(rnd, 4) === 0) rawPut(server, ax + 1 + ri(rnd, 10), ay + 2, az + 1 + ri(rnd, 10), st(FRAGILE_SAMPLE[ri(rnd, FRAGILE_SAMPLE.length)], 0));
    physicsTicks = 70 + ri(rnd, 30);
  } else if (d.type === 2) {
    // falling water column into a basin / floor
    fillBase(server, ax, az);
    const cx = ax + 3 + ri(rnd, 6), cz = az + 3 + ri(rnd, 6);
    const top = ay + 2 + ri(rnd, 5);
    if (ri(rnd, 3) === 0) {
      // basin floor lower than the main floor
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) rawPut(server, cx + dx, ay - 3, cz + dz, st(STONE, 0));
      if (ri(rnd, 2)) { rawPut(server, cx + 1, ay, cz, st(0, 0)); rawPut(server, cx - 1, ay, cz, st(0, 0)); }
    }
    putFluid(cx, top, cz, st(WATER_S, 0));
    if (ri(rnd, 3) === 0) rawPut(server, cx, ay + 1 + ri(rnd, 3), cz + 1, st(STONE, 0));
    if (ri(rnd, 3) === 0) rawPut(server, cx + 1, ay + 1, cz, st(FRAGILE_SAMPLE[ri(rnd, FRAGILE_SAMPLE.length)], 0));
    physicsTicks = 70 + ri(rnd, 30);
  } else if (d.type === 3) {
    // water and lava meeting (cobblestone / obsidian)
    fillBase(server, ax, az);
    const horiz = ri(rnd, 3) !== 0;
    const waterStill = ri(rnd, 2) === 0;
    const lavaStill = ri(rnd, 2) === 0;
    const gap = ri(rnd, 3);
    let wx, wy, wz, lx, ly, lz;
    if (horiz) {
      const row = az + 3 + ri(rnd, 6);
      if (ri(rnd, 2) === 0) {
        wx = ax + 1; wy = ay + 1; wz = row;
        lx = ax + 5 + gap; ly = ay + 1; lz = row;
      } else {
        lx = ax + 1; ly = ay + 1; lz = row;
        wx = ax + 5 + gap; wy = ay + 1; wz = row;
      }
      if (ri(rnd, 3) === 0) rawPut(server, (wx + lx) >> 1, ay + 1, row, st(STONE, 0));
    } else {
      // vertical drop: one fluid above the other
      const cx = ax + 3 + ri(rnd, 6), cz = az + 3 + ri(rnd, 6);
      if (ri(rnd, 2) === 0) {
        wx = cx; wy = ay + 3; wz = cz;
        lx = cx; ly = ay + 1; lz = cz;
      } else {
        lx = cx; ly = ay + 3; lz = cz;
        wx = cx; wy = ay + 1; wz = cz;
      }
      if (ri(rnd, 2) === 0) rawPut(server, cx, ay + 2, cz, st(0, 0));
    }
    if (waterStill) putFluid(wx, wy, wz, st(WATER_S, 0));
    else putFluid(wx, wy, wz, st(WATER, 1 + ri(rnd, 6)));
    if (lavaStill) putFluid(lx, ly, lz, st(LAVA_S, 0));
    else putFluid(lx, ly, lz, st(LAVA_F, 1 + ri(rnd, 3)));
    if (ri(rnd, 3) === 0) putFluid(wx + (horiz ? 0 : 1), wy, wz + (horiz ? 1 : 0), st(WATER_S, 0));
    physicsTicks = 95 + ri(rnd, 25);
  } else if (d.type === 4) {
    // source removal while water is spreading
    fillBase(server, ax, az);
    const cx = ax + 3 + ri(rnd, 5), cz = az + 3 + ri(rnd, 5);
    const lava = ri(rnd, 4) === 0;
    putFluid(cx, ay + 1, cz, st(lava ? LAVA_S : WATER_S, 0));
    const sx2 = cx + (ri(rnd, 2) ? 1 : 0), sz2 = cz + (ri(rnd, 2) ? 1 : 0);
    putFluid(sx2, ay + 1, sz2, st(lava ? LAVA_S : WATER_S, 0));
    if (ri(rnd, 2)) rawPut(server, cx, ay + 1, cz + 1, st(STONE, 0));
    removeCell = [sx2, ay + 1, sz2];
    removeAt = 7 + ri(rnd, 18);
    physicsTicks = removeAt + 45 + ri(rnd, 25);
  } else if (d.type === 5) {
    // lava flow on a slope / falling lava
    fillBase(server, ax, az);
    const fall = ri(rnd, 2) === 0;
    const cx = ax + 3 + ri(rnd, 6), cz = az + 3 + ri(rnd, 6);
    if (fall) {
      putFluid(cx, ay + 3 + ri(rnd, 3), cz, st(LAVA_S, 0));
    } else {
      for (let x = cx - 1; x <= cx + 1; x++) for (let z = cz - 1; z <= cz + 1; z++) rawPut(server, x, ay + 1, z, st(STONE, 0));
      putFluid(cx, ay + 2, cz, st(LAVA_S, 0));
    }
    if (ri(rnd, 3) === 0) rawPut(server, cx + 1, ay + 1, cz, st(FRAGILE_SAMPLE[ri(rnd, FRAGILE_SAMPLE.length)], 0));
    physicsTicks = 130 + ri(rnd, 25);
  } else {
    // fluid over the real fixture terrain (deep-cloned sections)
    const lx = 4 + ri(rnd, 8), lz = 4 + ri(rnd, 8);
    let top = 250;
    for (let y = 160; y >= -10; y--) {
      if (idOf(server.getBlock(fixture.cx * 16 + lx, y, fixture.cz * 16 + lz)) !== 0) { top = y; break; }
    }
    if (top > 180 || top < -10) {
      // fall back to the arena floor if this column has no usable terrain
      fillBase(server, ax, az);
      putFluid(ax + 5, ay + 2, az + 5, st(WATER_S, 0));
      physicsTicks = 60 + ri(rnd, 20);
    } else {
      const wx = fixture.cx * 16 + lx, wz = fixture.cz * 16 + lz;
      rawPut(server, wx, top + 1, wz, st(ri(rnd, 4) === 0 ? LAVA_S : WATER_S, 0));
      fluidCells.push([wx, top + 1, wz]);
      physicsTicks = 50 + ri(rnd, 20);
    }
  }

  // wake fluid queue like a real setBlock placement / chunk stream
  for (const [x, y, z] of fluidCells) server.adjFluid(x, y, z);
  if (d.type === 4 && removeAt > 0) server.schedFluid(removeCell[0], removeCell[1], removeCell[2]);

  const checkpoints = new Set([10, 30, physicsTicks]);
  const hashes = [];
  let simMs = 0;
  for (let t = 1; t <= physicsTicks; t++) {
    server.tickN = t;
    if (t === removeAt && removeCell) {
      server.setBlock(removeCell[0], removeCell[1], removeCell[2], 0, { noGen: true });
    }
    const t0 = realNow();
    server.fluidTick();
    simMs += realNow() - t0;
    if (checkpoints.has(t)) hashes.push(sectionHash(sectionSnapshot(server)));
  }
  const snap = fullSnapshot(server);
  return { snap, hashes, simMs, ticks: physicsTicks };
}

const descs = [];
const SCENARIOS = 2200;
for (let i = 0; i < SCENARIOS; i++) descs.push(makeDescriptor(i));

let mismatches = 0;
const bad = [];
let rustMs = 0, jsMs = 0, rustTicks = 0, jsTicks = 0;
const typeCounts = new Array(7).fill(0);
const tAll0 = performance.now();
for (let di = 0; di < descs.length; di++) {
  const d = descs[di];
  typeCounts[d.type]++;
  const deep = d.type === 6;
  let jr, rr;
  if (di & 1) {
    rr = runScenario(rust, d, deep);
    jr = runScenario(js, d, deep);
  } else {
    jr = runScenario(js, d, deep);
    rr = runScenario(rust, d, deep);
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
    why = 'queues differ field=' + fld + ' js=' + String(jr.snap.queues[fld]).slice(0, 160) + ' rust=' + String(rr.snap.queues[fld]).slice(0, 160);
  } else if (jr.snap.fx.join(',') !== rr.snap.fx.join(',')) {
    why = 'effects differ js=' + jr.snap.fx.slice(0, 8).join(',') + ' rust=' + rr.snap.fx.slice(0, 8).join(',');
  } else if (jr.snap.drops !== rr.snap.drops) {
    why = 'drops differ js=' + jr.snap.drops.slice(0, 120) + ' rust=' + rr.snap.drops.slice(0, 120);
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
  wallMs: +(performance.now() - tAll0).toFixed(1),
  fixtures: fixtures.length,
  types: { slope: typeCounts[0] + typeCounts[1], falling: typeCounts[2], contact: typeCounts[3], sourceRemoval: typeCounts[4], lavaFlow: typeCounts[5], realTerrain: typeCounts[6] },
  wasm: { fluids: !!rust.simFluidOn, ticks: !!(rust.sim && rust.sim.ticks) },
  ok,
  failures: bad,
};
if (JSON_OUT) console.log(JSON.stringify(out, null, 2));
else {
  console.log(`fluids-diff: ${out.scenarios} scenarios compared, ${out.mismatches} mismatches ` +
    `(${out.fixtures} real oracle chunks; ${out.totalTicks} fluid ticks per path)`);
  console.log(`fluids-diff: ${out.rustMsPerTick} ms/tick Rust vs ${out.jsMsPerTick} ms/tick JS`);
  console.log(`fluids-diff: types slope=${out.types.slope} falling=${out.types.falling} contact=${out.types.contact} ` +
    `sourceRemoval=${out.types.sourceRemoval} lavaFlow=${out.types.lavaFlow} realTerrain=${out.types.realTerrain}`);
  if (bad.length) console.log(bad.join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
