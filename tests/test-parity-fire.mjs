// First-person fire overlay parity lock.
//
// Source (friend's parity notes, docs/parity bundle):
//   docs/gui-sleep-fire-2026-10-28.md + docs/explosion-fire-fixes.md
//   "Fire overlays can use local fire/lava contact without waiting for a server
//    burning flag, including Creative. Spectators remain excluded. Legacy
//    clients now use blocks/fire_layer_1 rather than the modern block/fire_1
//    sprite; 1.8.9 also needed the mesh-format/color imports."
//
// Owner: app/js/gui/hud.js (_isBurning, renderFire) and
//        app/js/render/fire-overlay.js (ScreenEffectRenderer.renderFire geometry).
// The rule already matched this engine, so this file locks it instead of
// changing engine code.
import { readFileSync } from 'node:fs';
import { fireOverlayVertices, fireOverlayProjection } from '../app/js/render/fire-overlay.js';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };
const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const hud = read('app/js/gui/hud.js');

// ---- the draw condition: local contact, no server flag needed --------------
ok(/if\(g\.gameMode===3\|\|p\?\.spectator\)return false;/.test(hud),
  'spectators never get the fire overlay (game mode 3 or the spectator flag)');
ok(/if\(g\.selfMetadata\?\.\[0\]&1\)return true;/.test(hud),
  'a server burning flag still shows the overlay');
ok(/if\(p\?\.inLava\)return true;/.test(hud), 'lava contact shows the overlay without a server flag');
ok(/if\(block\?\.name==='fire'\)return true;/.test(hud),
  'standing in a fire block shows the overlay on local contact alone');
ok(/for\(let y=Math\.floor\(bb\[1\]\+epsilon\);y<Math\.ceil\(bb\[4\]-epsilon\);y\+\+\)/.test(hud),
  'the local check walks the player body box, not one point');
ok(/const bb=p\.bb\(\),epsilon=\.001;/.test(hud), 'the body box carries the native 0.001 epsilon');
ok(/if \(g\.thirdPerson === 0 && g\.gameMode !== 3\) \{/.test(hud),
  'first person only, and never for spectators');
ok(/if \(this\._isBurning\(\)\) this\.renderFire\(gui\);/.test(hud), 'the HUD draws it from that one condition');
ok(!/gameMode===1[^\n]*return false/.test(hud), 'Creative is not excluded (the note says it is included)');

// ---- the sprite: modern name first, legacy name kept as fallback ----------
ok(/A\.atlas\.entries\.get\('block\/fire_1'\) \|\| A\.atlas\.entries\.get\('blocks\/fire_layer_1'\)/.test(hud),
  'fire_1 is tried first and blocks/fire_layer_1 is the legacy fallback for this engine\'s 26.3 atlas');
ok(/if\(!e\)return;/.test(hud), 'a missing sprite draws nothing instead of throwing');

// ---- ScreenEffectRenderer.renderFire geometry -----------------------------
const uv = [0.25, 0.5, 0.75, 1];
const v = fireOverlayVertices(uv);
// 2 planes x 4 vertices x 9 floats (x,y,z,u,v,r,g,b,a)
const STRIDE = 9;
ok(v.length === 72, 'two planes of four vertices with nine floats each (72 floats)');
const at = (k, i) => v[k * STRIDE + i];
const plane = (p) => Array.from({ length: 4 }, (_, i) => i + p * 4);
const xs = (p) => plane(p).map((k) => at(k, 0));
const zs = (p) => plane(p).map((k) => at(k, 2));
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;
ok(near(Math.max(...xs(0)), 0.8187, 1e-3), 'plane 0 leans right by the 10-degree yaw and the -0.24 shift');
ok(near(Math.min(...xs(1)), -0.8187, 1e-3), 'plane 1 mirrors it to the left by the +0.24 shift');
ok(xs(0).some((x) => x < 0) && xs(1).some((x) => x > 0), 'the two planes cross, so the overlay reads as two sheets');
ok(zs(0).every((z) => z < -0.4 && z > -0.6) && zs(1).every((z) => z < -0.4 && z > -0.6),
  'both planes sit in front of the eye at about -0.5 z');
const ys = Array.from({ length: 8 }, (_, k) => at(k, 1));
ok(ys.filter((y) => near(y, -0.8)).length === 4 && ys.filter((y) => near(y, 0.2)).length === 4,
  'the planes span -0.5..+0.5 and are shifted 0.3 below the eye');
ok(Array.from({ length: 8 }, (_, k) => at(k, 8)).every((a) => near(a, 0.9, 1e-6)),
  'the overlay alpha is 0.9 (stored as a float32)');
ok(Array.from({ length: 8 }, (_, k) => at(k, 7)).every((g) => g === 1), 'vertex colour is white');
const u = Array.from({ length: 8 }, (_, k) => at(k, 3));
const vv = Array.from({ length: 8 }, (_, k) => at(k, 4));
ok(u.every((x) => x === 0.25 || x === 0.75) && vv.every((y) => y === 0.5 || y === 1),
  'UVs come from the fire sprite, not a fixed sheet');
ok(near(u[0], 0.75) && near(vv[0], 1), 'the sprite is not flipped: the first corner uses the far UV corner');

const proj = fireOverlayProjection(800, 600);
ok(proj.length === 16 && proj.every((n) => Number.isFinite(n)),
  'the overlay projection is a finite 4x4 matrix');
const projTall = fireOverlayProjection(400, 900);
ok(projTall[0] > proj[0], 'the projection follows the aspect ratio (70-degree perspective)');
ok(near(proj[0], (1 / Math.tan(35 * Math.PI / 180)) * 300, 1e-2),
  'it is the 70-degree perspective scaled by half the GUI height (the ortho is cancelled)');
ok(near(proj[5], -proj[0], 1e-3), 'the y axis stays GUI-down, and x/y share one scale');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
