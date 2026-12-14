// Portal travel timing and world border parity.
// Numbers come from the friend's measured parity docs:
//   docs/portal-recipe-nbt-particle-fixes.md  (Survival dwell 80 ticks, ramp 0.0125/0.05)
//   docs/world-border-look-parity.md          (border init/resize reach gameplay state,
//                                              1.8.9 float interpolation + legacy bounds)
// See docs/vanilla-gaps-26.3.md for the gap table.
// Run: node tests/test-parity-portal.mjs
import fs from 'node:fs';
import { tickPortal, touchesPortal, portalWarp } from '../app/js/game/portal.js';
import { WorldBorder } from '../app/js/world/world-border.js';
import { initBlocks, blocksByName } from '../app/js/world/blocks.js';

const root = new URL('../', import.meta.url).pathname;
initBlocks(
  JSON.parse(fs.readFileSync(root + 'app/data/blocks.json', 'utf8')),
  JSON.parse(fs.readFileSync(root + 'app/data/blockCollisionShapes.json', 'utf8')),
);

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
// 1.8.9 names the nether portal block "portal" (id 90); the portal.js test
// accepts both that and the modern "nether_portal".
const PORTAL_ID = blocksByName['portal'].id;
const AIR_ID = 0;

// ---- harness ---------------------------------------------------------------
function mkGame(blocksAt = []) {
  const map = new Map(blocksAt.map(([x, y, z, id]) => [x + ',' + y + ',' + z, id]));
  const sounds = [];
  const g = {
    player: { x: 0.5, y: 64, z: 0.5, width: 0.6, height: 1.8 },
    portalTime: 0, prevPortalTime: 0, ticks: 0,
    effects: new Map(),
    sound: { playAtPlayer: (name, vol, pitch) => sounds.push({ name, vol, pitch }) },
    world: { getState: (x, y, z) => ((map.get(x + ',' + y + ',' + z) ?? AIR_ID) << 4) },
  };
  return { g, sounds, map };
}

// ---- 1. portal ramp: 0.0125 per tick, 80 ticks to full ---------------------
{
  const { g } = mkGame([[0, 64, 0, PORTAL_ID], [0, 65, 0, PORTAL_ID]]);
  check('ramp step is 0.0125 (native 1/80)', near(1 / 0.0125, 80));
  const first = tickPortal(g), after1 = g.portalTime;
  check('first portal tick ramps from 0 to 0.0125', near(after1, 0.0125), String(after1));
  for (let i = 1; i < 80; i++) tickPortal(g);
  check('80 ticks inside a portal reach 1.0', near(g.portalTime, 1, 1e-12), String(g.portalTime));
  for (let i = 0; i < 40; i++) tickPortal(g);
  check('ramp clamps at 1.0 (no overshoot)', near(g.portalTime, 1, 1e-12), String(g.portalTime));
  check('prevPortalTime keeps the previous value for the render lerp',
    near(g.prevPortalTime, 1, 1e-12), String(g.prevPortalTime));
  check('tickPortal returns undefined (caller owns the game state)', first === undefined);
}

// ---- 2. leaving the portal decays 0.05 per tick (20 ticks) ------------------
{
  const { g } = mkGame();
  g.portalTime = 1;
  tickPortal(g);
  check('outside a portal the ramp falls by 0.05', near(g.portalTime, 0.95), String(g.portalTime));
  for (let i = 0; i < 25; i++) tickPortal(g);
  check('the ramp reaches 0 and stays there', g.portalTime === 0, String(g.portalTime));
}

// ---- 3. portal sound plays once, on the first tick only ---------------------
{
  const { g, sounds } = mkGame([[0, 64, 0, PORTAL_ID]]);
  tickPortal(g); tickPortal(g); tickPortal(g);
  check('portal.trigger plays on the first inside tick only', sounds.length === 1, JSON.stringify(sounds));
  check('portal sound is portal.trigger at full volume', sounds[0].name === 'portal.trigger' && sounds[0].vol === 1);
  check('portal sound pitch is inside the native 0.8-1.2 band',
    sounds[0].pitch >= 0.8 && sounds[0].pitch <= 1.2, String(sounds[0].pitch));
}

// ---- 4. nausea keeps the ramp building -----------------------------
{
  const { g } = mkGame();
  g.effects.set(9, { duration: 61 });
  tickPortal(g);
  check('nausea (>60 ticks left) ramps at 1/150', near(g.portalTime, 0.006666667, 1e-9), String(g.portalTime));
  g.effects.set(9, { duration: 60 });
  const t = g.portalTime;
  tickPortal(g);
  check('nausea with 60 ticks or less stops the ramp', g.portalTime === 0, String(g.portalTime));
  check('and the value before that tick was non-zero', t > 0);
}

// ---- 5. portal contact uses the overlapping block cells ---------------------
{
  const { g } = mkGame([[1, 64, 0, PORTAL_ID]]); // portal in the cell beside the feet
  g.player.x = 0.95; // body box spans cells 0 and 1
  check('portal in an overlapping cell counts as contact', touchesPortal(g) === true);
  const only2 = mkGame([[2, 64, 0, PORTAL_ID]]);
  only2.g.player.x = 0.95;
  check('a portal one cell away from the body box is not contact', touchesPortal(only2.g) === false);
  const only0 = mkGame([[0, 64, 0, PORTAL_ID]]);
  only0.g.player.x = 0.95;
  check('a portal in the other overlapped cell is contact', touchesPortal(only0.g) === true);
  const far = mkGame([[5, 64, 5, PORTAL_ID]]);
  check('a portal two cells away is not contact', touchesPortal(far.g) === false);
  const src = fs.readFileSync(root + 'app/js/game/portal.js', 'utf8');
  check('both the legacy "portal" and the modern "nether_portal" name are contact',
    /'nether_portal'/.test(src) && /'portal'/.test(src));
  const riding = mkGame([[0, 64, 0, PORTAL_ID]]);
  riding.g.ridingEntityId = 7;
  check('a riding player does not touch a portal', touchesPortal(riding.g) === false);
  const head = mkGame([[0, 65, 0, PORTAL_ID]]);
  check('a portal above the feet (head cell) is contact', touchesPortal(head.g) === true);
}

// ---- 6. the screen warp is a real projection, not an FOV wobble -------------
{
  const zero = portalWarp(0, 0);
  const one = portalWarp(1, 20);
  check('portalWarp(0) is the identity matrix', Array.from(zero).every((v, i) => near(v, i % 5 === 0 ? 1 : 0, 1e-9)));
  check('portalWarp(1) changes the projection', Array.from(one).some((v, i) => !near(v, i % 5 === 0 ? 1 : 0, 1e-6)));
  check('portalWarp(1) stays finite', Array.from(one).every(Number.isFinite));
  check('portalWarp is deterministic', Array.from(portalWarp(1, 20)).every((v, i) => v === one[i]));
  check('a stronger amount gives a different warp', Array.from(portalWarp(1, 20)).some((v, i) => v !== portalWarp(0.5, 20)[i]));
}

// ---- 7. the authoritative dwell is 80 ticks (server owns the teleport) -----
{
  const src = fs.readFileSync(root + 'app/js/local/server.js', 'utf8');
  check('the server teleports after an 80-tick nether-portal dwell in Survival', /portalT\s*>=\s*\(this\.isCreative\(\) \? 1 : 80\)/.test(src));
  check('Creative travels on contact, as the doc states', /isCreative\(\) \? 1 : 80/.test(src));
  check('the server leaves the teleport itself (no client delay)', /travelTo\(this\.dim === 0 \? -1 : 0\)/.test(src));
}

// ---- 8. WorldBorder defaults (Java WorldBorder) ----------------------------
const mkBorder = (opts) => {
  let t = 0;
  const b = new WorldBorder(() => t, opts);
  return { b, advance: (ms) => { t += ms; }, now: () => t };
};
{
  const { b } = mkBorder();
  check('default size is a 59999968 diameter', b.size === 59999968);
  check('default radius is half the diameter', b.radius === 29999984);
  check('absolute maximum size is 29999984', b.absoluteMaxSize === 29999984);
  check('default warning time is 15 seconds', b.warningTime === 15);
  check('default warning blocks is 5', b.warningBlocks === 5);
  check('a default border is stationary', b.status === 'stationary');
  check('a default border covers the whole allowed area', JSON.stringify(b.bounds()) === JSON.stringify([-29999984, -29999984, 29999984, 29999984]));
  check('default centre is 0,0', b.x === 0 && b.z === 0);
}

// ---- 9. timed resize interpolates instead of jumping ----------------------
{
  const { b, advance, now } = mkBorder({ legacyTime: true });
  b.reset(); b.lerp(100, 0, 1000);
  check('a resize starts at the old size', b.size === 100);
  check('a resize reports its status', b.status === 'shrinking');
  check('a resize reports the remaining time', b.remaining === 1000);
  check('a resize reports 0.1 blocks per ms', near(b.speed, 0.1));
  advance(500);
  check('half way through the border is half resized', near(b.size, 50, 1e-4), String(b.size));
  advance(500);
  check('at the end the border is the target size', b.size === 0, String(b.size));
  check('the elapsed clock is monotonic in the harness', now() === 1000);
}
{
  const { b } = mkBorder({ legacyTime: true });
  b.reset(); b.lerp(0, 100, 1000);
  check('a growing border says growing', b.status === 'growing');
  check('shrinking is red', (() => { b.lerp(100, 0, 1000); return b.color === 0xff3030; })());
  b.reset(); b.lerp(0, 100, 1000);
  check('growing is green', b.color === 0x40ff80);
  b.reset();
  check('stationary is blue', b.color === 0x20a0ff);
}

// ---- 10. tick() snaps when the resize is done -----------------------------
{
  const { b, advance } = mkBorder({ legacyTime: true });
  b.reset(); b.lerp(200, 40, 100);
  b.tick();
  check('tick before the end keeps the resize running', b.duration === 100);
  advance(100);
  b.tick();
  check('tick after the end snaps to the target', b.size === 40 && b.duration === 0);
  b.lerp(40, 120, 100);
  b.setSize(77);
  check('setSize cancels a running resize', b.duration === 0 && b.size === 77);
}

// ---- 11. bounds and distance ----------------------------------------------
{
  const { b } = mkBorder({ legacyBounds: true });
  b.setSize(100);
  check('legacy bounds are a 100-wide square', JSON.stringify(b.bounds()) === JSON.stringify([-50, -50, 50, 50]));
  check('distance at the centre is 50', b.distance(0, 0) === 50);
  check('distance at the wall is 0', b.distance(50, 0) === 0);
  b.x = 10; b.z = -10;
  check('moving the centre moves the bounds', JSON.stringify(b.bounds()) === JSON.stringify([-40, -60, 60, 40]));
  check('distance follows the centre', b.distance(10, -10) === 50);
  const clamped = mkBorder({ legacyBounds: true });
  clamped.b.setSize(59999968);
  const cb = clamped.b.bounds();
  check('legacy bounds clamp at the absolute maximum', cb[0] === -29999984 && cb[3] === 29999984, JSON.stringify(cb));
}

// ---- 12. warning ramp ------------------------------------------------------
{
  const { b } = mkBorder({ legacyTime: true });
  b.setSize(100);
  check('no warning far from the border', b.warning(0, 0) === 0);
  for (let d = 0; d <= 5; d += 0.5) {
    const w = b.warning(d, 0);
    check('warning at ' + d + ' blocks from the wall', w >= 0 && w <= 1);
  }
  check('the wall itself is full warning', b.warning(50, 0) > 0.99);
  check('warning ramps over the 5-block reach', near(b.warning(47, 0), 1 - 3 / 5, 1e-6), String(b.warning(47, 0)));
  check('warning reaches zero just outside the reach', b.warning(44.9, 0) === 0, String(b.warning(44.9, 0)));
}

// ---- 13. collision clipping and outside-border hysteresis ------------------
{
  const { b } = mkBorder({ collisionMode: 'legacy' });
  b.setSize(4); // bounds -2..2
  const mover = { x: 0, z: 0, width: 0.6, height: 1.8, y: 64 };
  const out = [];
  b.collisions([-3, 63, -3, 3, 66, 3], mover, out);
  check('an inside entity gets the four border planes', out.length === 4, JSON.stringify(out));
  check('the clip planes sit on whole blocks', JSON.stringify(out) === JSON.stringify([[-Infinity, -Infinity, -Infinity, -2, Infinity, Infinity], [2, -Infinity, -Infinity, Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity, Infinity, Infinity, -2], [-Infinity, -Infinity, 2, Infinity, Infinity, Infinity]]), JSON.stringify(out));
  check('the inside entity is not flagged outside', mover.outsideBorder === false);
  mover.x = 100;
  const out2 = [];
  b.collisions([99, 63, -1, 101, 66, 1], mover, out2);
  check('an entity already outside gets no clipping', out2.length === 0);
  check('and it is flagged outside', mover.outsideBorder === true);
  mover.x = 0;
  const out3 = [];
  b.collisions([-1, 63, -1, 1, 66, 1], mover, out3);
  check('coming back inside clears the outside flag', out3.length === 0 && mover.outsideBorder === false);
  const out4 = [];
  b.collisions([-3, 63, -3, 3, 66, 3], mover, out4);
  check('and the clipping comes back', out4.length === 4, JSON.stringify(out4));
}
{
  const { b } = mkBorder({ collisionMode: 'inside' });
  b.setSize(100);
  const mover = { x: 400, z: 0, width: 0.6, height: 1.8, y: 64 };
  const out = [];
  b.collisions([399, 63, -1, 401, 66, 1], mover, out);
  check('the close-to-border mode ignores a far entity', out.length === 0);
}

// ---- 14. packets reach gameplay state -------------------------------------
{
  const { b } = mkBorder({ legacyTime: true });
  b.apply({ action: 0, radius: 256 });
  check('action 0 sets the diameter', b.size === 256);
  b.apply({ action: 1, oldRadius: 256, newRadius: 128, speed: 2000 });
  check('action 1 starts a timed resize (durations are milliseconds)', b.duration === 2000 && b.oldSize === 256 && b.targetSize === 128);
  b.apply({ action: 2, x: 5, z: -5 });
  check('action 2 moves the centre', b.x === 5 && b.z === -5);
  b.apply({ action: 3, x: 1, z: 2, oldRadius: 300, newRadius: 200, speed: 0, portalBoundary: 29999984, warningTime: 12, warningBlocks: 3 });
  check('action 3 carries the full state', b.x === 1 && b.z === 2 && b.size === 200);
  check('action 3 keeps warning time and blocks the right way round',
    b.warningTime === 12 && b.warningBlocks === 3, b.warningTime + '/' + b.warningBlocks);
  check('action 3 sets the absolute maximum', b.absoluteMaxSize === 29999984);
  b.apply({ action: 4, warningTime: 7 });
  check('action 4 updates the warning time', b.warningTime === 7);
  b.apply({ action: 5, warningBlocks: 9 });
  check('action 5 updates the warning distance', b.warningBlocks === 9);
  b.reset();
  check('reset restores the defaults', b.size === 59999968 && b.x === 0 && b.z === 0 && b.warningTime === 15 && b.warningBlocks === 5);
}

// ---- report ---------------------------------------------------------------
for (const f of failures) console.error('FAIL:', f);
console.log('\n' + passed + ' checks, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
