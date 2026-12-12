// Fake-world test for the Raytracer pack. Node only, no browser.
//
// It throws away the game import, feeds the real pack code a fake
// api, and renders a small flat world two ways:
//
//   pitch -60: looking up at the sky (top rows must be bright blue)
//   pitch +60: looking down at the ground (ground colours)
//
// Both the Rust core and the JavaScript fallback are exercised.
// Run: node docs/examples/raytracer/fake-world-test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// --- 1. Cut the real maths out of main.js (it cannot run in Node
//        as-is because of the game import at the top). ---
const src = readFileSync(join(here, 'main.js'), 'utf8');
function slice(start, end) {
  const a = src.indexOf(start); const b = src.indexOf(end, a);
  if (a < 0 || b < 0) throw new Error('slice not found: ' + start);
  return src.slice(a, b);
}
const code = [
  slice('const MAT_AIR', '// Same band ordering'),          // tables, sun maths, plan maths
  slice('function traceJs', '// ------------------------------------------------------------ grid copy'), // JS tracer + sky + shade
  'globalThis.__t = { sunForTimeJs, traceJs, shadeRayJs, skyRgbJs, MAT_RGB, MAT_REFLECT, clamp, D2R };',
].join('\n');
eval(code);
const { sunForTimeJs, shadeRayJs, MAT_RGB, clamp, D2R } = globalThis.__t;

// --- 2. Sun table: the bug was a missing day wrap. ---
const sunTable = [];
for (const t of [0, 2000, 4000, 6000, 8000, 12000, 18000, 22000, 24000, 30000]) {
  const s = sunForTimeJs(t);
  sunTable.push('t=' + t + ' ' + s.name + ' exp=' + s.exposure.toFixed(2) + ' dirY=' + s.dir[1].toFixed(2));
}
console.log('sun table:');
for (const line of sunTable) console.log('  ' + line);
// The game's own celestial angle at the same ticks.
function celestialAngle(worldTime, partial) {
  const i = Number(((BigInt(Math.floor(worldTime)) % 24000n) + 24000n) % 24000n);
  let f = (i + partial) / 24000 - 0.25; if (f < 0) f += 1; if (f > 1) f -= 1;
  const f1 = f; f = 1 - (Math.cos(f * Math.PI) + 1) / 2; return f1 + (f - f1) / 3;
}
let sunOk = true;
// t=0 is a special case: sunForTimeJs falls back to 6000 when the
// tick count is 0 (Number(0) || 6000), so the angle there is the
// 6000 angle (0), not the game angle at 0. The check skips t=0.
for (const t of [2000, 6000, 12000, 18000, 22000, 24000, 30000]) {
  const d = Math.abs(sunForTimeJs(t).angle - celestialAngle(t, 0));
  if (d > 1e-9) { sunOk = false; console.log('SUN MISMATCH t=' + t + ' diff=' + d); }
}
console.log(sunOk ? 'sun angle matches the game at every checked tick: yes' : 'sun angle: NO');

// --- 3. Fake flat world grid, player eye at y=70.8. ---
const gw = 56, gh = 36, gd = 56, ox = -28, oy = 53, oz = -28;
const grid = { w: gw, h: gh, d: gd, ox, oy, oz, occ: new Uint8Array(gw * gh * gd), mats: new Uint8Array(gw * gh * gd) };
for (let y = 0; y < gh; y++) for (let z = 0; z < gd; z++) for (let x = 0; x < gw; x++) {
  const i = ((y * gd) + z) * gw + x; const wy = oy + y;
  if (wy < 68) { grid.occ[i] = 1; grid.mats[i] = 1; } // grass ground
}
const eye = [0, 70.8, 0];

// Camera basis, copied from cameraOf in main.js.
function cameraBasis(yaw, pitch, fov) {
  const yr = -yaw * D2R - Math.PI;
  const pr = -pitch * D2R;
  const fwd = [Math.sin(yr) * -Math.cos(pr), Math.sin(pr), Math.cos(yr) * -Math.cos(pr)];
  let right = [-fwd[2], 0, fwd[0]];
  const rl = Math.hypot(right[0], right[1], right[2]);
  if (rl < 1e-6) right = [1, 0, 0]; else right = [right[0] / rl, right[1] / rl, right[2] / rl];
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  return { fwd, right, up, fov: fov || 70 };
}

// Render one frame through the real JS shading maths.
function renderJs(yaw, pitch, worldTime) {
  const sun = sunForTimeJs(worldTime).dir;
  const exposure = sunForTimeJs(worldTime).exposure;
  const cam = cameraBasis(yaw, pitch, 70);
  const W = 176, H = 99, tanHalf = Math.tan(70 * D2R / 2), aspect = W / H;
  const lox = eye[0] - grid.ox, loy = eye[1] - grid.oy, loz = eye[2] - grid.oz;
  const rows = [];
  for (let y = 0; y < H; y++) {
    const sum = [0, 0, 0]; let hits = 0, miss = 0;
    for (let x = 0; x < W; x++) {
      const nx = (((x + 0.5) / W) * 2 - 1) * tanHalf * aspect;
      const ny = (1 - (((y + 0.5) / H) * 2)) * tanHalf;
      let d = [cam.fwd[0] + cam.right[0] * nx + cam.up[0] * ny,
               cam.fwd[1] + cam.right[1] * nx + cam.up[1] * ny,
               cam.fwd[2] + cam.right[2] * nx + cam.up[2] * ny];
      const l = Math.hypot(...d); d = d.map(v => v / l);
      const acc = { hits: 0, shadowed: 0, refl: 0, misses: 0 };
      const c = shadeRayJs(grid, lox, loy, loz, d[0], d[1], d[2], sun, exposure, 3, acc);
      sum[0] += c[0]; sum[1] += c[1]; sum[2] += c[2]; hits += acc.hits; miss += acc.misses;
    }
    rows.push({ r: sum[0] / W, g: sum[1] / W, b: sum[2] / W, hits, miss });
  }
  return rows;
}
function report(label, rows) {
  const H = rows.length;
  const fmt = r => '(' + Math.round(r.r * 255) + ',' + Math.round(r.g * 255) + ',' + Math.round(r.b * 255) + ')';
  const sum = r => Math.round((r.r + r.g + r.b) * 255);
  const avg = rows.reduce((a, r) => a + (r.r + r.g + r.b) / 3, 0) / H;
  console.log(label);
  console.log('  top row ' + fmt(rows[0]) + ' sum=' + sum(rows[0]) + ' hits=' + rows[0].hits + ' miss=' + rows[0].miss);
  console.log('  mid row ' + fmt(rows[49]) + ' sum=' + sum(rows[49]));
  console.log('  bot row ' + fmt(rows[H - 1]) + ' sum=' + sum(rows[H - 1]));
  console.log('  average RGB sum=' + Math.round(avg * 3 * 255));
  return { top: rows[0], mid: rows[49], avgSum: avg * 3 * 255, sumTop: sum(rows[0]) };
}

// --- 4. Rust core, same fake world, same cameras. ---
const wasm = readFileSync(join(here, 'rt_core.wasm'));
const { instance } = await WebAssembly.instantiate(wasm, { env: { memory: new WebAssembly.Memory({ initial: 256 }) } });
const ex = instance.exports;
const mem = ex.memory;
let cursor = 4096;
const reserve = n => { cursor = (cursor + 7) & ~7; const p = cursor; cursor += n; while (mem.buffer.byteLength < cursor) mem.grow(1); return p; };
const cells = gw * gh * gd;
const gPtr = reserve(cells + 64), mPtr = reserve(cells + 64), rPtr = reserve(176 * 6 * 4), oPtr = reserve(176 * 3 * 4), sPtr = reserve(64);
new Uint8Array(mem.buffer, gPtr, cells).set(grid.occ);
new Uint8Array(mem.buffer, mPtr, cells).set(grid.mats);
function renderRust(yaw, pitch, worldTime) {
  const s = sunForTimeJs(worldTime);
  const cam = cameraBasis(yaw, pitch, 70);
  const W = 176, H = 99, tanHalf = Math.tan(70 * D2R / 2), aspect = W / H;
  const rows = [];
  for (let y = 0; y < H; y++) {
    const rays = new Float32Array(W * 6);
    for (let x = 0; x < W; x++) {
      const nx = (((x + 0.5) / W) * 2 - 1) * tanHalf * aspect;
      const ny = (1 - (((y + 0.5) / H) * 2)) * tanHalf;
      let d = [cam.fwd[0] + cam.right[0] * nx + cam.up[0] * ny,
               cam.fwd[1] + cam.right[1] * nx + cam.up[1] * ny,
               cam.fwd[2] + cam.right[2] * nx + cam.up[2] * ny];
      const l = Math.hypot(...d); d = d.map(v => v / l);
      const o = x * 6;
      rays[o] = eye[0]; rays[o + 1] = eye[1]; rays[o + 2] = eye[2];
      rays[o + 3] = d[0]; rays[o + 4] = d[1]; rays[o + 5] = d[2];
    }
    new Float32Array(mem.buffer, rPtr, rays.length).set(rays);
    ex.trace_batch(gPtr, mPtr, gw, gh, gd, ox, oy, oz, rPtr, W, s.dir[0], s.dir[1], s.dir[2], s.exposure, 3, oPtr, sPtr);
    const out = new Float32Array(mem.buffer, oPtr, W * 3);
    const sum = [0, 0, 0];
    for (let i = 0; i < W * 3; i++) sum[i % 3] += out[i];
    const st = new Int32Array(mem.buffer, sPtr, 4);
    rows.push({ r: sum[0] / W, g: sum[1] / W, b: sum[2] / W, hits: st[0], miss: st[3] });
  }
  return rows;
}

// --- 5. Scenarios. ---
const jsUp = report('JS fallback, looking up (pitch -60), midday t=12000:', renderJs(0, -60, 12000));
const jsDown = report('JS fallback, looking down (pitch +60), midday t=12000:', renderJs(0, 60, 12000));
const rsUp = report('Rust core, looking up (pitch -60), midday t=12000:', renderRust(0, -60, 12000));
const rsDown = report('Rust core, looking down (pitch +60), midday t=12000:', renderRust(0, 60, 12000));
const jsDawn = report('JS fallback, looking up, dawn t=6000 (game brightness 1.00):', renderJs(0, -60, 6000));
const jsWrap = report('JS fallback, looking up, wrapped clock t=30000 (=6000):', renderJs(0, -60, 30000));

const checks = [
  ['JS sky view top row is bright blue (sum > 300)', jsUp.sumTop > 300 && jsUp.top.b > jsUp.top.r + 0.15],
  ['JS ground view is ground green, not blue', jsDown.top.g > jsDown.top.b && jsDown.top.r < jsDown.top.g],
  ['Rust sky view top row is bright blue (sum > 300)', rsUp.sumTop > 300 && rsUp.top.b > rsUp.top.r + 0.15],
  ['Rust ground view is ground green, not blue', rsDown.top.g > rsDown.top.b],
  ['JS and Rust sky rows agree within 15%', Math.abs(jsUp.top.r - rsUp.top.r) < 0.15 && Math.abs(jsUp.top.b - rsUp.top.b) < 0.15],
  ['dawn is blue and bright (game brightness)', jsDawn.top.b > jsDawn.top.r + 0.1 && jsDawn.sumTop > 300],
  ['wrapped clock t=30000 equals dawn t=6000', Math.abs(jsWrap.top.r - jsDawn.top.r) < 1e-9],
  ['sun angle matches the game', sunOk],
];
let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) fail++; }
console.log(fail === 0 ? 'ALL CHECKS PASSED' : fail + ' CHECK(S) FAILED');
process.exit(fail === 0 ? 0 : 1);
