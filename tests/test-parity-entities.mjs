// Entity visual parity locks, from the parity docs:
//  - docs/squid-animation-parity.md: per-entity phase, clamp at one complete
//    cycle while waiting for server status 19, squared-progress tentacle angle,
//    separate swimming/flopping rules, old/current angle interpolation.
//  - docs/bat-shield-parity.md: 1.8.9 keeps the native 0.35 bat renderer scale
//    and the hanging/flapping poses; the 1.20.6 feet/keyframe model is not part
//    of an older target.
//  - docs/leash-spawn-and-graphics-selection.md: the fence knot sits at the
//    block centre (X/Z floor+0.5; 26.3 OFFSET_Y is 0.375) and the rope is two
//    crossed 24-segment brown strips with alternating colour and native sag.
import { bat, squid, setJarModels } from '../app/js/render/entity-models.js';
import { initSquid, tickSquid, squidTentacle, squidMatrix, isSquid } from '../app/js/game/squid-animation.js';
import { mcSin } from '../app/js/game/physics.js'; // native MathHelper.sin table
import { leashEndpoints, leashGeometry } from '../app/js/render/leash.js';
import { placeLeashKnot } from '../app/js/game/leash-knot.js';

const PI = Math.PI;
let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`ok   ${name}${detail ? ' — ' + detail : ''}`); }
  else { fail++; console.log(`FAIL ${name}${detail ? ' — ' + detail : ''}`); }
}
const close = (a, b, eps = 1e-4) => Math.abs(a - b) <= eps;

// Minimal stand-in for the jar model data: one box per named part, pivots and
// rotations as the real jar entries carry them.
function fakePart(i, px = 0, py = 0, pz = 0) {
  return { tw: 64, th: 32, mirror: false, show: true, boxes: [[0, 0, 0, 0, 0, 1, 1, 1, 0, false]], p: [px, py, pz], r: [0, 0, 0], children: [] };
}
const batParts = [0, 1, 2, 3, 4, 5].map((i) => fakePart(i));
setJarModels({
  bat: { fields: [0, 1, 2, 3, 4, 5], parts: batParts, nums: [] },
  squid: { fields: [0, 1], parts: [fakePart(0), [fakePart(1), fakePart(1), fakePart(1), fakePart(1), fakePart(1), fakePart(1), fakePart(1), fakePart(1)]], nums: [] },
});

// ---------------------------------------------------------------- squid
const s = { id: 7, kind: 'mob', type: 94, entityName: 'squid', motionX: 0, motionY: 0, motionZ: 0, bodyYaw: 0, yaw: 0 };
initSquid(s);
check('squid starts at phase 0', s.squid.phase === 0, `phase=${s.squid.phase}`);
check('squid speed is (1/(rand+1))*0.2 in (0,0.2]', s.squid.speed > 0 && s.squid.speed <= 0.2, `speed=${s.squid.speed}`);
const other = { id: 8, kind: 'mob', type: 94 };
initSquid(other);
check('squid animation speed is per entity', s.squid.speed !== other.squid.speed, `${s.squid.speed} vs ${other.squid.speed}`);
const twin = { id: 7, kind: 'mob', type: 94 };
initSquid(twin);
check('same entity id gives the same phase speed', twin.squid.speed === s.squid.speed);

// Clamp at one complete cycle: 10,000 ticks must not wrap past 2*PI.
for (let i = 0; i < 10000; i++) tickSquid(s, true);
check('phase clamps at one complete cycle (2*PI)', close(s.squid.phase, Math.PI * 2, 1e-6), `phase=${s.squid.phase}`);

// Swimming branch: tentacle = sin((phase/PI)^2 * PI) * PI * 0.25 while phase < PI.
const swim = { id: 3, kind: 'mob', type: 94, motionX: 0, motionY: 0, motionZ: 0 };
initSquid(swim);
swim.squid.phase = Math.PI * 0.5;
tickSquid(swim, true);
const t = swim.squid.phase / Math.PI; // the tick advances the phase first
const wantSwim = mcSin(t * t * Math.PI) * Math.PI * 0.25;
check('swimming tentacle uses squared progress', close(swim.squid.tentacle, wantSwim, 1e-5), `tentacle=${swim.squid.tentacle} want≈${wantSwim}`);
check('rotate speed stays below 1 before 0.75 of the cycle', swim.squid.rotateSpeed < 1, `progress=${t.toFixed(3)} rotateSpeed=${swim.squid.rotateSpeed}`);

const fast = { id: 31, kind: 'mob', type: 94, motionX: 0, motionY: 0, motionZ: 0 };
initSquid(fast);
fast.squid.phase = Math.PI * 0.8;
tickSquid(fast, true);
check('rotate speed is 1 once progress passes 0.75', fast.squid.rotateSpeed === 1, `progress=${(fast.squid.phase / Math.PI).toFixed(3)} rotateSpeed=${fast.squid.rotateSpeed}`);

const late = { id: 4, kind: 'mob', type: 94, motionX: 0, motionY: 0, motionZ: 0 };
initSquid(late);
late.squid.phase = Math.PI * 1.2;
tickSquid(late, true);
check('second half of the cycle has a flat tentacle', late.squid.tentacle === 0, `tentacle=${late.squid.tentacle}`);

// Land flopping: |sin(phase)| * PI * 0.25, and rotation eases to -90 degrees.
const land = { id: 5, kind: 'mob', type: 94, motionX: 0, motionY: 0, motionZ: 0 };
initSquid(land);
land.squid.phase = 0.8;
tickSquid(land, false);
check('flopping tentacle uses |sin(phase)|', close(land.squid.tentacle, Math.abs(mcSin(land.squid.phase)) * Math.PI * 0.25, 1e-4), `phase=${land.squid.phase} tentacle=${land.squid.tentacle}`);
check('flopping body eases towards -90 degrees', land.squid.xRot < 0 && land.squid.xRot > -4, `xRot=${land.squid.xRot}`);

// Interpolation between the old and current tentacle angle.
const ip = { id: 6, kind: 'mob', type: 94, motionX: 0, motionY: 0, motionZ: 0 };
initSquid(ip);
ip.squid.oldTentacle = 0.2; ip.squid.tentacle = 0.6;
check('tentacle angle interpolates old -> current', close(squidTentacle(ip, 0.5), 0.4, 1e-6) && close(squidTentacle(ip, 0), 0.2, 1e-6) && close(squidTentacle(ip, 1), 0.6, 1e-6));

// SquidRenderer transform: +0.5 up, then 180 - body yaw, then the body rotations, then -1.2.
const m = squidMatrix({ id: 9, kind: 'mob', type: 94, squid: { xRot: 0, oldXRot: 0, zRot: 0, oldZRot: 0 } }, 180, 0);
check('squid matrix drops the body by 0.7 (0.5 - 1.2)', close(m[13], -0.7, 1e-6), `m[13]=${m[13]}`);
check('isSquid matches entity type 94', isSquid({ kind: 'mob', type: 94 }) && !isSquid({ kind: 'mob', type: 90 }));

// ---------------------------------------------------------------- bat (1.8.9)
const b = bat();
check('bat keeps the native 0.35 renderer scale', b.modelScale === 0.35, `scale=${b.modelScale}`);

b.animate(b, { hanging: true, yaw: 90, pitch: 30, age: 0 });
const p = b.parts;
check('hanging body is flipped (rx = PI)', close(p.body.rx, PI), `body.rx=${p.body.rx}`);
check('hanging head is upside down (rz = PI, py = -2)', close(p.head.rz, PI) && p.head.py === -2, `head.rz=${p.head.rz} py=${p.head.py}`);
check('hanging head yaw is PI - yaw', close(p.head.ry, PI - PI / 2), `head.ry=${p.head.ry}`);
check('hanging head pitch is the pitch angle', close(p.head.rx, 30 * PI / 180), `head.rx=${p.head.rx}`);
check('hanging wing X is -0.15707964', close(p.rightWing.rx, -0.15707964, 1e-7), `rx=${p.rightWing.rx}`);
check('hanging wing Y is -2*PI/5 and the tip is -1.7278761', close(p.rightWing.ry, -(PI * 2 / 5), 1e-6) && close(p.rightWingTip.ry, -1.7278761, 1e-6), `ry=${p.rightWing.ry} tip=${p.rightWingTip.ry}`);
check('hanging wings mirror on the left side', close(p.leftWing.ry, -p.rightWing.ry) && close(p.leftWingTip.ry, -p.rightWingTip.ry) && close(p.leftWing.rx, p.rightWing.rx));
check('hanging wings sit at z = 3', p.rightWing.pz === 3 && p.leftWing.pz === 3, `pz=${p.rightWing.pz}`);

b.animate(b, { hanging: false, yaw: 0, pitch: 0, age: 20 });
check('flapping body is PI/4 + cos(age*0.1)*0.15', close(p.body.rx, PI / 4 + Math.cos(20 * 0.1) * 0.15, 1e-6), `body.rx=${p.body.rx}`);
check('flapping wing is cos(age*1.3)*PI*0.25', close(p.rightWing.ry, Math.cos(20 * 1.3) * PI * 0.25, 1e-6), `wing.ry=${p.rightWing.ry}`);
check('flapping wing tip is half the wing angle', close(p.rightWingTip.ry, p.rightWing.ry * 0.5) && close(p.leftWingTip.ry, -p.rightWing.ry * 0.5));
check('flapping bat has upright head and centred pivots', p.head.rz === 0 && p.head.py === 0 && p.rightWing.pz === 0);

// ---------------------------------------------------------------- leash
const holder = { kind: 'mob', x: 10, y: 64, z: 10, prevX: 10, prevY: 64, prevZ: 10, yaw: 0, pitch: 0, eyeHeight: 1.62, width: 0.6 };
const mob = { kind: 'mob', x: 13, y: 64, z: 10, prevX: 13, prevY: 64, prevZ: 10, bodyYaw: 0, width: 0.6, height: 1.4 };
const ends = leashEndpoints(mob, holder, 0);
// Native start point: the mob centre moved width*0.4 along bodyYaw + 90 degrees.
check('leash starts at the mob centre offset by width*0.4', close(ends.start[0], 13) && close(ends.start[2], 10 + 0.6 * 0.4), `start=${ends.start.map((v) => v.toFixed(3))}`);
check('leash sag depth keeps the mob height', ends.height === 1.4, `height=${ends.height}`);
const geo = leashGeometry(ends);
const VERTS = 24 * 2 * 4; // 24 segments, two crossed strips, two triangles each
check('leash has 24 segments on two crossed strips', geo.length === VERTS * 9, `floats=${geo.length} want=${VERTS * 9}`);
const colourAt = (v) => [geo[v * 9 + 5], geo[v * 9 + 6], geo[v * 9 + 7], geo[v * 9 + 8]];
check('leash colour is brown 0.5/0.4/0.3 with alpha 1', close(colourAt(0)[0], 0.5 * 0.7) && close(colourAt(0)[1], 0.4 * 0.7) && close(colourAt(0)[2], 0.3 * 0.7) && colourAt(0)[3] === 1, `rgba=${colourAt(0)}`);
check('leash colour alternates every segment', close(colourAt(4)[0], 1.0 * 0.5) && close(colourAt(0)[0], 0.7 * 0.5), `seg0=${colourAt(0)[0]} seg1=${colourAt(4)[0]}`);
// Native sag: y = start.y - (1.6 - height)/2 + dy*(t*t + t)/2 + (24-i)/18 + 0.125,
// so the rope droops most near the mob and nearly reaches the holder.
const yAt = (seg) => geo[seg * 4 * 9 + 1];
const dy = ends.end[1] - ends.start[1];
const wantY = (seg) => {
  const tt = seg / 24;
  return ends.start[1] - (1.6 - ends.height) / 2 + dy * (tt * tt + tt) / 2 + (24 - seg) / 18 + 0.125;
};
check('leash sag follows the native quadratic + (24-i)/18 + 0.125 rule', close(yAt(0), wantY(0), 1e-4) && close(yAt(12), wantY(12), 1e-4) && close(yAt(23), wantY(23), 1e-4), `i0=${yAt(0).toFixed(3)}/${wantY(0).toFixed(3)} i23=${yAt(23).toFixed(3)}/${wantY(23).toFixed(3)}`);

const knot = { kind: 'leash', x: 0, y: 0, z: 0 };
placeLeashKnot(knot, 0, 4, 0);
check('fence knot sits at block centre X/Z and 26.3 Y + 0.375, never the block corner', knot.x === 0.5 && knot.y === 4.375 && knot.z === 0.5, `knot=${knot.x},${knot.y},${knot.z}`);
check('fence knot keeps its native bounds and eye height', knot.width === 0.375 && knot.height === 0.5 && knot.eyeHeight === -0.0625, `w=${knot.width} h=${knot.height} eye=${knot.eyeHeight}`);
placeLeashKnot(knot, -8, 70, -3);
check('fence knot centres negative coordinates too', knot.x === -7.5 && knot.y === 70.375 && knot.z === -2.5, `knot=${knot.x},${knot.y},${knot.z}`);
placeLeashKnot(knot, 3.5, 4.375, 3.5);
check('fence knot already at its place stays fixed', knot.x === 3.5 && knot.y === 4.375 && knot.z === 3.5, `knot=${knot.x},${knot.y},${knot.z}`);

console.log(`\n${pass + fail} checks, ${fail} failed`);
process.exit(fail ? 1 : 0);
