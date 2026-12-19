// entity-models263-c.js — 26.3 geometry models (batch C) for the missing mobs:
// ravager, skeleton horse, sniffer, strider, sulfur cube, tadpole, trader llama,
// wandering trader, warden, wither skeleton, zoglin, zombie nautilus, zombie villager.
// Geometry comes from app/assets/bundles/entity-models.json through J(); field
// indices are taken from each model's extracted `fields` array so parent/child
// parts (horns, beaks, hats, tails) stay attached to the real jar hierarchy.
import { J, hasJarModel } from './entity-models.js';
import { Part } from './boxmodel.js';

const PI = Math.PI;
const DEG = PI / 180;
const cos = Math.cos, sin = Math.sin;

// Small clearly-built fallback used only if an asset geometry key is absent.
// The renderer still applies the mob's real 26.3 texture to these boxes.
function fallbackModel(height = 1.8, width = 0.6) {
  const m = new Part(64, 64);
  const head = new Part(64, 64).tex(0, 0).box(-4, -8, -4, 8, 8, 8).pivot(0, 24, 0);
  const body = new Part(64, 64).tex(16, 16).box(-4, 0, -2, 8, 12, 4).pivot(0, 12, 0);
  const legL = new Part(64, 64).tex(0, 16).box(-2, 0, -2, 4, 12, 4).pivot(-2, 12, 0);
  const legR = new Part(64, 64).tex(0, 16).box(-2, 0, -2, 4, 12, 4).pivot(2, 12, 0);
  const armL = new Part(64, 64).tex(40, 16).box(-2, -2, -2, 4, 12, 4).pivot(-6, 22, 0);
  const armR = new Part(64, 64).tex(40, 16).box(-2, -2, -2, 4, 12, 4).pivot(6, 22, 0);
  const roots = [head, body, legL, legR, armL, armR];
  const scale = Math.max(0.35, height / 2.0);
  if (width > 1) for (const r of roots) r.px *= width;
  for (const r of roots) { r._restRx = r.rx; r._restRy = r.ry; }
  return {
    parts: { head, body, rightArm: armR, leftArm: armL, rightLeg: legR, leftLeg: legL },
    roots, modelScale: scale,
    animate(m, a = {}) {
      const ls = a.ls || 0, lsa = a.lsa || 0, age = a.age || 0;
      head.ry = (a.yaw || 0) * DEG; head.rx = (a.pitch || 0) * DEG;
      legL.rx = legL._restRx + cos(ls * 0.6662 + PI) * 1.4 * lsa;
      legR.rx = legR._restRx + cos(ls * 0.6662) * 1.4 * lsa;
      armL.rx = armL._restRx + cos(ls * 0.6662 + PI) * 2 * lsa * 0.5;
      armR.rx = armR._restRx + cos(ls * 0.6662) * 2 * lsa * 0.5;
      body.ry = sin(age * 0.05) * 0.02;
    },
  };
}

function rest(part) {
  if (part && part._restRx === undefined) {
    part._restRx = part.rx; part._restRy = part.ry; part._restRz = part.rz;
    part._restPx = part.px; part._restPy = part.py; part._restPz = part.pz;
  }
  return part;
}

function argsOf(a) {
  a = a || {};
  return {
    ls: a.ls || 0, lsa: a.lsa || 0, age: a.age || 0,
    yaw: (a.yaw || 0) * DEG, pitch: (a.pitch || 0) * DEG,
    swing: a.swing > 0 ? a.swing : 0,
  };
}

// ------------------------------------------------------------------ Ravager
export function ravager() {
  if (!hasJarModel('ravager')) return fallbackModel(2.2, 1.95);
  // fields: [5,7,9,2,3,1,10,4]
  const p = J('ravager', ['head', 'mouth', 'body', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg', 'neck']);
  for (const k of ['head', 'mouth', 'body', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg', 'neck']) rest(p[k]);
  return {
    parts: p, roots: [p.neck, p.body, p.rightHindLeg, p.leftHindLeg, p.rightFrontLeg, p.leftFrontLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch, swing } = argsOf(a);
      q.neck.rx = q.neck._restRx + pitch;
      q.neck.ry = q.neck._restRy + yaw;
      q.head.ry = q.head._restRy + yaw * 0.35;
      q.head.rx = q.head._restRx + sin(age * 0.08) * 0.04;
      q.body.rx = q.body._restRx + sin(age * 0.07) * 0.025;
      const stride = cos(ls * 0.6662) * 1.35 * lsa;
      q.rightFrontLeg.rx = q.rightFrontLeg._restRx + stride;
      q.leftHindLeg.rx = q.leftHindLeg._restRx + stride;
      q.leftFrontLeg.rx = q.leftFrontLeg._restRx - stride;
      q.rightHindLeg.rx = q.rightHindLeg._restRx - stride;
      q.mouth.rx = q.mouth._restRx + (swing > 0 ? sin(swing * PI) * 0.35 : 0) + sin(age * 0.11) * 0.03;
    },
  };
}

// ------------------------------------------------------------- Skeleton horse
export function skeletonHorse() {
  if (!hasJarModel('horse')) return fallbackModel(1.6, 1.4);
  // fields: [10,3,2,9,1,12,11,[...],[...]]
  const p = J('horse', ['body', 'head', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg', 'tail', null, null]);
  for (const k of ['body', 'head', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg', 'tail']) rest(p[k]);
  const legs = [
    [p.rightHindLeg, 0], [p.leftHindLeg, PI],
    [p.rightFrontLeg, PI], [p.leftFrontLeg, 0],
  ];
  return {
    parts: p, roots: [p.body, p.head, p.rightHindLeg, p.leftHindLeg, p.rightFrontLeg, p.leftFrontLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch } = argsOf(a);
      q.head.rx = q.head._restRx + pitch;
      q.head.ry = q.head._restRy + yaw;
      const stride = cos(ls * 0.6662) * 1.3 * lsa;
      for (const [leg, phase] of legs) leg.rx = leg._restRx + cos(ls * 0.6662 + phase) * 1.3 * lsa;
      q.tail.rx = q.tail._restRx + sin(age * 0.12) * 0.08;
      q.tail.ry = q.tail._restRy + cos(ls * 0.6662) * 0.25 * lsa;
      q.body.rx = q.body._restRx + sin(age * 0.06) * 0.015;
      void stride;
    },
  };
}

// ------------------------------------------------------------------ Sniffer
export function sniffer() {
  if (!hasJarModel('sniffer')) return fallbackModel(1.75, 1.9);
  // fields: [0,1,2,3,4,5,6,12,13,7,8,9,10,11]
  const p = J('sniffer', ['bone', null, 'rightFrontLeg', 'rightHindLeg', 'rightMidLeg', 'leftHindLeg',
    'body', 'leftMidLeg', 'leftFrontLeg', 'head', 'nose', 'lowerBeak', 'rightEar', 'leftEar']);
  for (const k of ['bone', 'body', 'head', 'nose', 'lowerBeak', 'rightEar', 'leftEar',
    'rightFrontLeg', 'rightHindLeg', 'rightMidLeg', 'leftHindLeg', 'leftMidLeg', 'leftFrontLeg']) rest(p[k]);
  const legs = [
    [p.rightFrontLeg, 0], [p.leftFrontLeg, PI],
    [p.rightMidLeg, PI], [p.leftMidLeg, 0],
    [p.rightHindLeg, 0], [p.leftHindLeg, PI],
  ];
  return {
    parts: p, roots: [p.bone],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch } = argsOf(a);
      q.body.rx = q.body._restRx + sin(ls * 0.6662 * 2) * 0.025 * lsa;
      q.head.rx = q.head._restRx + pitch;
      q.head.ry = q.head._restRy + yaw;
      q.nose.rx = q.nose._restRx + sin(age * 0.07) * 0.04;
      q.lowerBeak.rx = q.lowerBeak._restRx + sin(age * 0.09) * 0.05;
      for (const [leg, phase] of legs) leg.rx = leg._restRx + cos(ls * 0.6662 + phase) * 1.15 * lsa;
      q.rightEar.rz = q.rightEar._restRz - 0.08 - sin(age * 0.1) * 0.05;
      q.leftEar.rz = q.leftEar._restRz + 0.08 + sin(age * 0.1) * 0.05;
      q.bone.py = q.bone._restPy + sin(age * 0.05) * 0.15;
    },
  };
}

// ------------------------------------------------------------------- Strider
export function strider() {
  if (!hasJarModel('strider')) return fallbackModel(1.7, 0.9);
  // fields: [2,1,3,5,8,4,6,9,7]
  const p = J('strider', ['rightLeg', 'leftLeg', 'body', 'rightBottomBristle', 'rightMiddleBristle',
    'rightTopBristle', 'leftTopBristle', 'leftMiddleBristle', 'leftBottomBristle']);
  const keys = ['rightLeg', 'leftLeg', 'body', 'rightBottomBristle', 'rightMiddleBristle',
    'rightTopBristle', 'leftTopBristle', 'leftMiddleBristle', 'leftBottomBristle'];
  for (const k of keys) rest(p[k]);
  const bristles = ['rightTopBristle', 'rightMiddleBristle', 'rightBottomBristle',
    'leftTopBristle', 'leftMiddleBristle', 'leftBottomBristle'];
  return {
    parts: p, roots: [p.rightLeg, p.leftLeg, p.body],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age } = argsOf(a);
      q.rightLeg.rx = q.rightLeg._restRx + cos(ls * 0.6662) * 1.3 * lsa;
      q.leftLeg.rx = q.leftLeg._restRx + cos(ls * 0.6662 + PI) * 1.3 * lsa;
      q.body.py = q.body._restPy + sin(age * 0.1) * 0.35;
      q.body.rz = q.body._restRz + cos(ls * 0.6662) * 0.03 * lsa;
      for (let i = 0; i < bristles.length; i++) {
        const b = q[bristles[i]];
        b.rz = b._restRz + sin(age * 0.14 + i * 0.7) * 0.12;
        b.rx = b._restRx + cos(age * 0.11 + i) * 0.06;
      }
    },
  };
}

// ---------------------------------------------------------------- Sulfur cube
export function sulfurCube() {
  if (!hasJarModel('sulfur_cube')) return fallbackModel(0.5, 0.5);
  // fields: [1] — the outer cube; the renderer's real texture gives its look.
  const p = J('sulfur_cube', ['cube']);
  rest(p.cube);
  return {
    parts: p, roots: [p.cube],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age } = argsOf(a);
      q.cube.py = q.cube._restPy + sin(age * 0.08) * 1.2;
      q.cube.ry = q.cube._restRy + sin(age * 0.05) * 0.12;
      q.cube.rz = q.cube._restRz + cos(ls * 0.6662) * 0.12 * lsa;
      q.cube.px = q.cube._restPx + cos(ls * 0.6662) * 1.5 * lsa;
    },
  };
}

// ------------------------------------------------------------------- Tadpole
export function tadpole() {
  if (!hasJarModel('tadpole')) return fallbackModel(0.3, 0.4);
  // fields: [0,1,2]
  const p = J('tadpole', ['root', 'tail', 'body']);
  for (const k of ['root', 'tail', 'body']) rest(p[k]);
  return {
    parts: p, roots: [p.root],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw } = argsOf(a);
      q.tail.ry = q.tail._restRy + sin(age * 0.55 + ls * 0.5) * (0.35 + 0.25 * lsa);
      q.tail.rz = q.tail._restRz + sin(age * 0.3) * 0.08;
      q.body.rx = q.body._restRx + sin(age * 0.45) * 0.05;
      q.root.py = q.root._restPy + sin(age * 0.3) * 0.25;
      q.root.ry = yaw * 0.15;
    },
  };
}

// ------------------------------------------------------------- Trader llama
export function traderLlama() {
  if (!hasJarModel('llama')) return fallbackModel(1.87, 0.9);
  // fields: [1,6,3,5,2,7,4,8]
  const p = J('llama', ['head', 'body', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg',
    'rightChest', 'leftChest']);
  for (const k of ['head', 'body', 'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg',
    'rightChest', 'leftChest']) rest(p[k]);
  // Trader llamas wear a carpet, not a chest; hide the cargo boxes.
  p.rightChest.visible = false; p.leftChest.visible = false;
  const legs = [
    [p.rightHindLeg, 0], [p.leftHindLeg, PI],
    [p.rightFrontLeg, PI], [p.leftFrontLeg, 0],
  ];
  return {
    parts: p, roots: [p.head, p.body, p.rightHindLeg, p.leftHindLeg, p.rightFrontLeg, p.leftFrontLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch } = argsOf(a);
      q.head.rx = q.head._restRx + pitch;
      q.head.ry = q.head._restRy + yaw;
      q.body.rx = q.body._restRx + sin(age * 0.05) * 0.012;
      for (const [leg, phase] of legs) leg.rx = leg._restRx + cos(ls * 0.6662 + phase) * 1.15 * lsa;
    },
  };
}

// ---------------------------------------------------------- Wandering trader
export function wanderingTrader() {
  if (!hasJarModel('villager')) return fallbackModel(1.95, 0.6);
  // fields: [1,3,4,7,8,5,9,6,2]
  const p = J('villager', ['head', 'hat', 'hatRim', 'body', 'jacket', 'arms', 'rightLeg', 'leftLeg', 'nose']);
  for (const k of ['head', 'hat', 'hatRim', 'body', 'jacket', 'arms', 'rightLeg', 'leftLeg', 'nose']) rest(p[k]);
  return {
    parts: p, roots: [p.head, p.body, p.arms, p.rightLeg, p.leftLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch } = argsOf(a);
      q.head.ry = q.head._restRy + yaw;
      q.head.rx = q.head._restRx + pitch;
      q.nose.rx = q.nose._restRx + sin(age * 0.05) * 0.03;
      q.arms.rx = q.arms._restRx + sin(age * 0.06) * 0.04;
      q.arms.py = q.arms._restPy + sin(age * 0.06) * 0.25;
      q.rightLeg.rx = q.rightLeg._restRx + cos(ls * 0.6662) * 1.4 * lsa;
      q.leftLeg.rx = q.leftLeg._restRx + cos(ls * 0.6662 + PI) * 1.4 * lsa;
      q.body.ry = q.body._restRy + sin(age * 0.045) * 0.02;
    },
  };
}

// -------------------------------------------------------------------- Warden
export function warden() {
  if (!hasJarModel('warden')) return fallbackModel(2.9, 0.9);
  // fields: [0,1,2,3,4,5,8,9,10,11,6,7]
  const p = J('warden', ['bone', 'bodyRoot', 'leftLeg', 'rightLeg', 'body', 'head',
    'rightArm', 'leftArm', 'leftRibcage', 'rightRibcage', 'rightTendril', 'leftTendril']);
  const keys = ['bone', 'bodyRoot', 'leftLeg', 'rightLeg', 'body', 'head', 'rightArm', 'leftArm',
    'leftRibcage', 'rightRibcage', 'rightTendril', 'leftTendril'];
  for (const k of keys) rest(p[k]);
  return {
    parts: p, roots: [p.bone],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch, swing } = argsOf(a);
      q.bodyRoot.py = q.bodyRoot._restPy + sin(age * 0.06) * 0.5;
      q.body.rx = q.body._restRx + sin(age * 0.06) * 0.035;
      q.head.rx = q.head._restRx + pitch * 0.75;
      q.head.ry = q.head._restRy + yaw * 0.75;
      const stride = cos(ls * 0.6662) * 1.0 * lsa;
      q.rightLeg.rx = q.rightLeg._restRx + stride;
      q.leftLeg.rx = q.leftLeg._restRx - stride;
      const armSwing = sin(age * 0.07) * 0.06 + (swing > 0 ? -sin(swing * PI) * 0.7 : 0);
      q.rightArm.rx = q.rightArm._restRx + stride * 0.5 + armSwing;
      q.leftArm.rx = q.leftArm._restRx - stride * 0.5 + armSwing * 0.8;
      q.rightTendril.rz = q.rightTendril._restRz - sin(age * 0.12) * 0.1;
      q.leftTendril.rz = q.leftTendril._restRz + sin(age * 0.12 + 1) * 0.1;
      q.rightRibcage.rx = q.rightRibcage._restRx + sin(age * 0.07) * 0.03;
      q.leftRibcage.rx = q.leftRibcage._restRx + sin(age * 0.07 + PI) * 0.03;
    },
  };
}

// ------------------------------------------------------------ Wither skeleton
export function witherSkeleton() {
  if (!hasJarModel('skeleton')) return fallbackModel(2.4, 0.7);
  // fields: [1,2,7,3,5,6,4]
  const p = J('skeleton', ['head', 'hat', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg']);
  const keys = ['head', 'hat', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'];
  for (const k of keys) rest(p[k]);
  return {
    parts: p, roots: [p.head, p.body, p.rightArm, p.leftArm, p.rightLeg, p.leftLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch, swing } = argsOf(a);
      q.head.ry = q.head._restRy + yaw;
      q.head.rx = q.head._restRx + pitch;
      q.rightLeg.rx = q.rightLeg._restRx + cos(ls * 0.6662) * 1.4 * lsa;
      q.leftLeg.rx = q.leftLeg._restRx + cos(ls * 0.6662 + PI) * 1.4 * lsa;
      q.rightArm.rx = q.rightArm._restRx + cos(ls * 0.6662 + PI) * lsa;
      q.leftArm.rx = q.leftArm._restRx + cos(ls * 0.6662) * lsa;
      q.rightArm.rz = q.rightArm._restRz + cos(age * 0.09) * 0.05 + 0.05;
      q.leftArm.rz = q.leftArm._restRz - cos(age * 0.09) * 0.05 - 0.05;
      q.body.rx = q.body._restRx + sin(age * 0.05) * 0.02;
      if (swing > 0) {
        const s = sin(swing * PI);
        q.rightArm.rx = q.rightArm._restRx - PI / 2 * 0.6 + s * 1.1;
        q.leftArm.rx = q.leftArm._restRx - s * 0.45;
      }
    },
  };
}

// --------------------------------------------------------------------- Zoglin
export function zoglin() {
  if (!hasJarModel('hoglin')) return fallbackModel(1.4, 1.4);
  // fields: [1,4,5,9,6,11,7,8,10]
  const p = J('hoglin', ['head', 'rightEar', 'leftEar', 'body', 'rightFrontLeg', 'leftFrontLeg',
    'rightHindLeg', 'leftHindLeg', 'mane']);
  const keys = ['head', 'rightEar', 'leftEar', 'body', 'rightFrontLeg', 'leftFrontLeg',
    'rightHindLeg', 'leftHindLeg', 'mane'];
  for (const k of keys) rest(p[k]);
  const legs = [
    [p.rightFrontLeg, PI], [p.leftFrontLeg, 0],
    [p.rightHindLeg, 0], [p.leftHindLeg, PI],
  ];
  return {
    parts: p, roots: [p.head, p.body, p.rightFrontLeg, p.leftFrontLeg, p.rightHindLeg, p.leftHindLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch, swing } = argsOf(a);
      q.head.rx = q.head._restRx + pitch * 0.8 + sin(age * 0.08) * 0.03;
      q.head.ry = q.head._restRy + yaw;
      q.body.rx = q.body._restRx + sin(age * 0.06) * 0.02;
      for (const [leg, phase] of legs) leg.rx = leg._restRx + cos(ls * 0.6662 + phase) * 1.3 * lsa;
      const flap = sin(age * 0.13) * 0.1;
      q.rightEar.rz = q.rightEar._restRz - flap;
      q.leftEar.rz = q.leftEar._restRz + flap;
      q.mane.rx = q.mane._restRx + sin(age * 0.09) * 0.05;
      if (swing > 0) q.head.rx -= sin(swing * PI) * 0.25;
    },
  };
}

// ------------------------------------------------------------ Zombie nautilus
export function zombieNautilus() {
  if (!hasJarModel('zombie_nautilus')) return fallbackModel(0.95, 0.875);
  // fields: [1] — root carries the shell and body children
  const p = J('zombie_nautilus', ['root']);
  const root = p.root;
  const shell = root.children[0];
  const body = root.children[1];
  for (const part of [root, shell, body, ...body.children]) rest(part);
  p.shell = shell; p.body = body;
  p.lowerMouth = body.children[0];
  p.upperMouth = body.children[1];
  p.innerMouth = body.children[2];
  return {
    parts: p, roots: [root],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch } = argsOf(a);
      q.root.ry = q.root._restRy + sin(age * 0.05) * 0.14;
      q.root.rz = q.root._restRz + sin(age * 0.08) * 0.05 + cos(ls * 0.6662) * 0.06 * lsa;
      q.root.py = q.root._restPy + sin(age * 0.06) * 0.4;
      q.body.rx = q.body._restRx + pitch * 0.35;
      q.body.ry = q.body._restRy + yaw * 0.25;
      const bite = sin(age * 0.16) * 0.12;
      q.lowerMouth.rx = q.lowerMouth._restRx - bite;
      q.upperMouth.rx = q.upperMouth._restRx + bite * 0.8;
      q.innerMouth.rx = q.innerMouth._restRx + sin(age * 0.2) * 0.06;
      q.shell.rx = q.shell._restRx + sin(age * 0.1) * 0.015;
    },
  };
}

// ------------------------------------------------------------ Zombie villager
export function zombieVillager() {
  if (!hasJarModel('zombieVillager')) return fallbackModel(1.95, 0.6);
  // fields: [1,2,8,4,6,7,5,3]
  const p = J('zombieVillager', ['head', 'hat', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'hatRim']);
  const keys = ['head', 'hat', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'hatRim'];
  for (const k of keys) rest(p[k]);
  return {
    parts: p, roots: [p.head, p.body, p.rightArm, p.leftArm, p.rightLeg, p.leftLeg],
    animate(m, a) {
      const q = m.parts, { ls, lsa, age, yaw, pitch, swing } = argsOf(a);
      q.head.ry = q.head._restRy + yaw;
      q.head.rx = q.head._restRx + pitch;
      q.rightLeg.rx = q.rightLeg._restRx + cos(ls * 0.6662) * 1.4 * lsa;
      q.leftLeg.rx = q.leftLeg._restRx + cos(ls * 0.6662 + PI) * 1.4 * lsa;
      // zombie arms are held straight out; swing adds the vanilla smash
      const s = swing > 0 ? sin(swing * PI) : 0;
      const armX = -PI / 2 - s * 0.9 + sin(age * 0.067) * 0.05;
      q.rightArm.rx = q.rightArm._restRx + armX;
      q.leftArm.rx = q.leftArm._restRx + armX;
      q.rightArm.ry = q.rightArm._restRy - (0.1 - s * 0.5);
      q.leftArm.ry = q.leftArm._restRy + (0.1 - s * 0.5);
      q.rightArm.rz = q.rightArm._restRz + cos(age * 0.09) * 0.05 + 0.05;
      q.leftArm.rz = q.leftArm._restRz - cos(age * 0.09) * 0.05 - 0.05;
      q.body.ry = q.body._restRy + sin(age * 0.045) * 0.02;
    },
  };
}
