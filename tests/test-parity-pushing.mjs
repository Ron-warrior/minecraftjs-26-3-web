// Parity lock for docs/pushing-leads-and-shader-settings.md (offset 642740 of the bundle).
// The note calls it the native nearby living-entity collision impulse, lists the exclusions
// (spectators, sleeping, riding, coincident centres) and says 1.8.9 keeps its older rule.
// This engine is the 1.8.9 rule, so these are Entity.applyEntityCollision's own numbers:
// hit box expanded 0.2 in x/z, 0.05 push scale, float sqrt of the max axis difference,
// 1/d distance cap at 1.0, nothing when the bodies sit on the same centre.
import { canBePushed, entityCollisionImpulse, applyEntityCollision, pushSearchBox, bodyBox, PUSH_MIN } from '../app/js/game/entities.js';

let checks = 0, failed = 0;
function ok(name, cond, detail = '') {
  checks++;
  if (cond) { console.log(`ok   ${name}`); return; }
  failed++;
  console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`);
}
const EPS = 1e-6;
const near = (a, b, eps = EPS) => Math.abs(a - b) <= eps;
// 0.05F widened to a double, exactly as the JVM uses it in the multiply.
const PUSH = 0.05000000074505806;

const alive = (o = {}) => ({ kind: 'mob', x: 0, y: 64, z: 0, width: 0.6, height: 1.8, motionX: 0, motionZ: 0, riding: -1, ...o });

// ---- EntityLivingBase.canBePushed: !isDead, and the local spectator has noClip ----
ok('a living mob can be pushed', canBePushed(alive()));
ok('a dead mob cannot', !canBePushed(alive({ dead: true })));
ok('an item cannot', !canBePushed({ kind: 'item', x: 0, z: 0 }));
ok('an arrow cannot', !canBePushed({ kind: 'arrow', x: 0, z: 0 }));
ok('a boat cannot', !canBePushed({ kind: 'boat', x: 0, z: 0 }));
ok('an exp orb cannot', !canBePushed({ kind: 'xp', x: 0, z: 0 }));
ok('a spectator (noClip) cannot', !canBePushed(alive({ kind: 'player', noClip: true })));
ok('a remote player can', canBePushed(alive({ kind: 'player' })));
ok('a null body cannot', !canBePushed(null));

// ---- coincident centres: no impulse at all ----
ok('same centre pushes nothing', entityCollisionImpulse(1, 2, 1, 2) === null);
ok('distance under the 0.01 threshold pushes nothing',
  entityCollisionImpulse(0, 0, 0.005, 0.005) === null);
ok('the threshold constant is 0.01', near(PUSH_MIN, 0.01));

// ---- 0.05 scale: one block apart, float sqrt of the max axis difference ----
const one = entityCollisionImpulse(0, 0, 1, 0);
ok('one block apart returns a pair', !!one);
ok('one block apart pushes 0.05 on the axis', near(one.bx, PUSH), `got ${one && one.bx}`);
ok('the other body takes the opposite push', near(one.ax, -PUSH));
ok('no vertical push', near(one.az, 0) && near(one.bz, 0));
ok('a diagonal keeps both axes', (() => { const d = entityCollisionImpulse(0, 0, 1, 1); return d && near(d.bx, PUSH) && near(d.bz, PUSH); })());
ok('the push magnitude never passes 0.05', (() => {
  for (let d = 0.01; d < 20; d += 0.013) {
    const p = entityCollisionImpulse(0, 0, d, 0);
    if (!p) continue;
    // The native float sqrt at a long distance can land one float ULP above 0.05F.
    if (Math.abs(p.bx) > PUSH + 1e-7) return false;
  }
  return true;
})());

// ---- 1/d cap at 1.0: a small gap gives the full 0.05 back, not a huge shove ----
// d2 = sqrt(0.04) = 0.2, so the axis is 0.04/0.2 = 0.2 and 1/d2 = 5 is capped to 1: 0.2 * 0.05 = 0.01.
const close = entityCollisionImpulse(0, 0, 0.04, 0);
ok('a 0.04 gap gives 0.01, the 1/d2 cap at work', near(close.bx, 0.01), `got ${close && close.bx}`);
const far = entityCollisionImpulse(0, 0, 0.0016, 0);
ok('a touching pair is capped, not amplified', far === null || Math.abs(far.bx) <= 0.05 + 1e-12);
ok('the float sqrt rule: 4 apart still pushes 0.05', (() => {
  const p = entityCollisionImpulse(0, 0, 4, 0);
  // d2 = sqrt(max(4,0)) = 2, axis = 4/2 = 2, 1/d2 = 0.5 -> 2 * 0.5 = 1, push 1 * 0.05
  return p && near(p.bx, PUSH);
})());

// ---- reduction factor ----
const red = entityCollisionImpulse(0, 0, 1, 0, 1);
ok('a full collision reduction kills the impulse', red === null || near(red.bx, 0));

// ---- applyEntityCollision writes to both bodies ----
const a = alive({ x: 0, z: 0 }), b = alive({ x: 1, z: 0, id: 7 });
const imp = applyEntityCollision(a, b);
ok('apply returns the pair', !!imp);
ok('A motion moves away', near(a.motionX, -PUSH), `got ${a.motionX}`);
ok('B motion moves away', near(b.motionX, PUSH));
const ridingA = alive({ riding: 3 }), ridingB = alive({ x: 1, id: 9 });
ok('a rider pushes nothing', applyEntityCollision(ridingA, ridingB) === null);
ok('nothing moved on a refused push', ridingA.motionX === 0 && ridingB.motionX === 0);
ok('a passenger of the other body pushes nothing', applyEntityCollision(alive({ id: 4 }), alive({ x: 1, id: 9, riding: 4 })) === null);
const deadA = alive({ dead: true }), liveB = alive({ x: 1 });
ok('a dead body pushes nothing', applyEntityCollision(deadA, liveB) === null && liveB.motionX === 0);

// ---- the search box is the body box expanded 0.2 in x and z only ----
const bb = [0, 64, 0, 0.6, 65.8, 0.6];
const q = pushSearchBox(bb);
ok('search box grows 0.2 west', near(q[0], -0.2));
ok('search box grows 0.2 east', near(q[3], 0.8));
ok('search box grows 0.2 north', near(q[2], -0.2));
ok('search box grows 0.2 south', near(q[5], 0.8));
ok('the expand constant is the native 0.2 float', near(q[3] - bb[3], 0.20000000298023224));
ok('search box does not grow in y', q[1] === bb[1] && q[4] === bb[4]);
const pbox = bodyBox({ x: 10, y: 70, z: -3, width: 0.6, height: 1.8 });
ok('body box is centred on x/z', near(pbox[0], 9.7) && near(pbox[3], 10.3) && near(pbox[2], -3.3) && near(pbox[5], -2.7));
ok('body box spans the height', near(pbox[1], 70) && near(pbox[4], 71.8));

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
