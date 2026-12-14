// Parity locks for the dragon, crystal and guardian effects, from the friend's
// docs/entity-effects-2026-10-24.md (1.8.9 column: crystal beam backported,
// dragon death backported, guardian beam backported, Riptide not in 1.8.9).
//
// Doc numbers held here:
//   - the dragon/crystal beam is an eight-sided taper with scrolling texture
//     coordinates, dark at the dragon and bright at the bobbing crystal;
//   - the nearest crystal is chosen inside the dragon's expanded 32-block
//     search bounds and the choice is refreshed periodically;
//   - dragon death runs the 200-tick sequence, with huge-explosion emitters at
//     ticks 180 through 200;
//   - normal guardians charge for 80 ticks and elders for 60.
import {
  crystalBeam, crystalBob, dragonDeathRays, tickEntityEffects, tickDragonDeath, isDragon,
} from '../app/js/render/entity-effects.js';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };
const near = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

// ---- crystalBeam: eight-sided taper, dark at the dragon -------------------
const start = [0, 64, 0], end = [0, 74, 0], age = 37;
const beam = crystalBeam(start, end, age);
ok(beam.length === 8 * 4 * 9, 'the beam is eight quads of nine floats per vertex (' + beam.length + ')');
ok(beam.every(Number.isFinite), 'every beam number is finite');

const axis = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
const len = Math.hypot(...axis);
const unit = axis.map(v => v / len);
let radii = [], along = [], colors = [], vCoords = [];
for (let i = 0; i < beam.length; i += 9) {
  const p = [beam[i] - start[0], beam[i + 1] - start[1], beam[i + 2] - start[2]];
  const t = p[0] * unit[0] + p[1] * unit[1] + p[2] * unit[2];
  const perp = [p[0] - unit[0] * t, p[1] - unit[1] * t, p[2] - unit[2] * t];
  radii.push(Math.hypot(...perp)); along.push(t);
  colors.push([beam[i + 5], beam[i + 6], beam[i + 7], beam[i + 8]]);
  vCoords.push(beam[i + 4]);
}
const thin = radii.filter(r => near(r, 0.15, 1e-3)).length;
const wide = radii.filter(r => near(r, 0.75, 1e-3)).length;
ok(thin === 16 && wide === 16, 'taper: 16 vertices at radius 0.15 (dragon) and 16 at 0.75 (crystal)');
ok(along.filter(t => near(t, 0, 1e-3)).length === 16, 'the thin ring sits at the dragon end');
ok(along.filter(t => near(t, len, 1e-3)).length === 16, 'the wide ring sits at the crystal end');

const darkAtDragon = colors.filter((c, i) => near(radii[i], 0.15, 1e-3));
ok(darkAtDragon.every(c => c[0] === 0 && c[1] === 0 && c[2] === 0 && c[3] === 1),
  'the dragon end is black (0,0,0,1) as the doc says "dark at the dragon"');
const brightAtCrystal = colors.filter((c, i) => near(radii[i], 0.75, 1e-3));
ok(brightAtCrystal.every(c => c[0] === 1 && c[1] === 1 && c[2] === 1 && c[3] === 1),
  'the crystal end is white (1,1,1,1)');

const v0 = -age * 0.01, v1 = len / 32 + v0;
ok(near(Math.min(...vCoords), v0) && near(Math.max(...vCoords), v1),
  'texture v scrolls at 0.01 per tick and covers length / 32 (v0 ' + v0 + ', v1 ' + v1 + ')');
ok(crystalBeam(start, end, age + 1)[4] < beam[4], 'a later age scrolls the texture (v grows downward)');
ok(crystalBeam(start, start, 0).length === 8 * 4 * 9, 'a zero-length beam still builds its eight quads');

// ---- crystal bob ---------------------------------------------------------
ok(near(crystalBob(0), 0.15), 'crystal bob at age 0 is 0.15 blocks');
let lo = Infinity, hi = -Infinity;
for (let a = 0; a < 200; a += 0.25) { const b = crystalBob(a); lo = Math.min(lo, b); hi = Math.max(hi, b); }
ok(near(lo, 0) && near(hi, 0.4, 1e-3), 'crystal bob stays inside 0 .. 0.4 (' + lo + ' .. ' + hi + ')');

// ---- dragon death: 200 ticks, huge explosions only at 180..200 -----------
const dragon = { kind: 'mob', type: 63, x: 0, y: 64, z: 0, deathTime: 0 };
ok(isDragon(dragon), 'entity type 63 is the dragon (1.8.9 EntityDragon)');
ok(dragonDeathRays(dragon, 0).length === 0, 'no death rays before the death sequence starts');
const mid = dragonDeathRays({ ...dragon, deathTime: 100 }, 0);
const full = dragonDeathRays({ ...dragon, deathTime: 200 }, 0);
ok(mid.length === Math.ceil((0.5 + 0.25) / 2 * 60) * 3 * 4 * 9, 'ray fans grow with death progress (50% = 23 fans)');
ok(full.length === 60 * 3 * 4 * 9, 'a full sequence reaches 60 ray fans');
ok(dragonDeathRays({ ...dragon, deathTime: 201 }, 0).length === 60 * 3 * 4 * 9,
  'the ray layer keeps its final count past tick 200; the entity removal ends it');

const particles = { large: 0, huge: 0, largeExplode() { this.large++; }, hugeExplode() { this.huge++; } };
const e = { x: 0, y: 64, z: 0, yaw: 0, deathTime: 0 };
for (let t = 1; t <= 210; t++) { e.deathTime = t; tickDragonDeath(e, { particles }); }
ok(particles.large === 210, 'every death tick emits one large explosion (' + particles.large + ')');
ok(particles.huge === 21, 'huge explosions run on ticks 180 through 200 only (' + particles.huge + ')');
ok(near(e.y, 64 + 21), 'the body rises 0.1 blocks per tick (' + e.y.toFixed(1) + ')');
ok(near(((e.yaw % 360) + 360) % 360, (20 * 210) % 360), 'the body spins 20 degrees per tick');

// ---- crystal search: 32-block expanded bounds, refreshed every 10 ticks ---
const crystals = [
  { id: 'near', kind: 'crystal', x: 20, y: 64, z: 0, dead: false },
  { id: 'far', kind: 'crystal', x: 200, y: 64, z: 0, dead: false },
  { id: 'just outside', kind: 'crystal', x: 32 + 16 / 2 + 1, y: 64, z: 0, dead: false },
];
const list = [...crystals];
const store = { all: () => list, get: id => list.find(c => c.id === id) };
const d = { kind: 'mob', type: 63, x: 0, y: 64, z: 0, ticks: 0, width: 16, height: 8, dead: false };
tickEntityEffects(d, store);
ok(d.healingCrystal === 'near', 'the nearest crystal inside 32 + half width is selected');
ok(d.crystalSearchTick === 0, 'the search records the tick it ran on');

// a nearer crystal is NOT picked up before the 10-tick refresh
list.push({ id: 'nearer', kind: 'crystal', x: 2, y: 64, z: 0, dead: false });
d.ticks = 5; tickEntityEffects(d, store);
ok(d.healingCrystal === 'near', 'the choice is not re-run inside 10 ticks');
d.ticks = 10; tickEntityEffects(d, store);
ok(d.healingCrystal === 'nearer', 'the choice refreshes at 10 ticks');

// a removed crystal drops immediately
list.find(c => c.id === 'nearer').dead = true;
d.ticks = 11; tickEntityEffects(d, store);
ok(d.healingCrystal === 'near', 'a removed crystal is dropped at once, not at the next refresh');

// a crystal past 32 + half width is never chosen
const only = [{ id: 'edge', kind: 'crystal', x: 32 + 16 / 2 + 1, y: 64, z: 0, dead: false }];
const store2 = { all: () => only, get: id => only.find(c => c.id === id) };
const d2 = { kind: 'mob', type: 63, x: 0, y: 64, z: 0, ticks: 0, width: 16, height: 8, dead: false };
tickEntityEffects(d2, store2);
ok(d2.healingCrystal === undefined, 'a crystal beyond 32 + half width is not selected');
const only2 = [{ id: 'edgeY', kind: 'crystal', x: 0, y: 64 + 8 + 32 + 1, z: 0, dead: false }];
tickEntityEffects(d2, { all: () => only2, get: () => null });
ok(d2.healingCrystal === undefined, 'the vertical bound is dragon height + 32 as well');

// ---- guardian beams: 80 ticks normal, 60 elder ---------------------------
const g80 = { type: 68, kind: 'mob', elder: false, guardianTarget: 7, guardianBeamTicks: 0 };
for (let i = 0; i < 200; i++) tickEntityEffects(g80, { all: () => [], get: () => null });
ok(g80.guardianBeamTicks === 80, 'a normal guardian charges for 80 ticks');
const g60 = { type: 68, kind: 'mob', elder: true, guardianTarget: 7, guardianBeamTicks: 0 };
for (let i = 0; i < 200; i++) tickEntityEffects(g60, { all: () => [], get: () => null });
ok(g60.guardianBeamTicks === 60, 'an elder guardian charges for 60 ticks');
const g0 = { type: 68, kind: 'mob', elder: false, guardianTarget: 0, guardianBeamTicks: 40 };
tickEntityEffects(g0, { all: () => [], get: () => null });
ok(g0.guardianBeamTicks === 40, 'a guardian with no target does not charge');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
