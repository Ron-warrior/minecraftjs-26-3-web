// Entity models. Their boxes come from the Minecraft client jar at build time (lib/modelextract.js runs the
// game's model constructors and records every part: bundles/entity-models.json); this file names the parts and holds
// the animation (ports of setRotationAngles / setLivingAnimations).
import { Part } from './boxmodel.js';
import { animateOcelot } from './ocelot-pose.js';
import { SWIM_POSE } from '../game/swim-pose.js';

const PI = Math.PI;
const cos = Math.cos, sin = Math.sin, abs = Math.abs, sqrt = Math.sqrt;

let JAR = null;
// Models extracted from the jar ({ name: { fields, parts, nums } }), set once the assets are loaded
export function setJarModels(models) { JAR = models; }
export function hasJarModel(name) { return !!(JAR && JAR[name]); }

// Fresh Parts for a jar model. names[i] names its i-th ModelRenderer field (declaration order, superclass first; a
// field holding an array gives an array); null skips a field. Children come along as in the game.
export function J(name, names) {
  const m = JAR && JAR[name];
  if (!m) throw new Error(`Entity model "${name}" is missing from the assets: the asset download is incomplete`);
  const made = new Map();
  const mk = (i) => {
    if (i === null || i === undefined) return null;
    if (made.has(i)) return made.get(i);
    const q = m.parts[i];
    const p = new Part(q.tw, q.th);
    p.mirror = q.mirror;
    p.visible = q.show;
    // Native 26.3 packs store precomputed per-face vertices in b[10] (x,y,z,u,v,nx,ny,nz per vertex); older
    // fixture/data boxes omit it and use the pixel box + texture size path in boxesMesh.
    for (const b of q.boxes) p.boxes.push({ u: b[0], v: b[1], x: b[2], y: b[3], z: b[4], dx: b[5], dy: b[6], dz: b[7], inflate: b[8], mirror: b[9], pre: Array.isArray(b[10]) ? b[10] : undefined });
    p.px = q.p[0]; p.py = q.p[1]; p.pz = q.p[2];
    p.rx = q.r[0]; p.ry = q.r[1]; p.rz = q.r[2];
    made.set(i, p);
    for (const c of q.children) { const cp = mk(c); if (cp) p.add(cp); }
    return p;
  };
  const out = {};
  names.forEach((n, k) => { if (!n) return; const f = m.fields[k]; out[n] = Array.isArray(f) ? f.map(mk) : mk(f); });
  Object.defineProperty(out, 'nums', { value: m.nums || [], enumerable: false });
  return out;
}

const BIPED = ['head', 'headwear', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg'];
const QUADRUPED = ['head', 'body', 'leg1', 'leg2', 'leg3', 'leg4'];

// ---------------------------------------------------------------- Biped family

// ModelBiped from the jar: 'biped' (64x32), 'armorInner' / 'armorOuter' (inflated 0.5 / 1), or a subclass
export function biped(name = 'biped') {
  const p = J(name, BIPED);
  return { parts: p, roots: BIPED.map((k) => p[k]), animate: animateBiped };
}

export function animateBiped(m, a) {
  const p = m.parts;
  const { ls, lsa, age, yaw, pitch, swing } = a;
  p.head.ry = yaw * PI / 180; p.head.rx = pitch * PI / 180;
  p.rightArm.rx = cos(ls * 0.6662 + PI) * 2 * lsa * 0.5;
  p.leftArm.rx = cos(ls * 0.6662) * 2 * lsa * 0.5;
  p.rightArm.rz = 0; p.leftArm.rz = 0;
  p.rightLeg.rx = cos(ls * 0.6662) * 1.4 * lsa;
  p.leftLeg.rx = cos(ls * 0.6662 + PI) * 1.4 * lsa;
  p.rightLeg.ry = 0; p.leftLeg.ry = 0;
  if (a.riding) {
    p.rightArm.rx += -PI / 5; p.leftArm.rx += -PI / 5;
    p.rightLeg.rx = -PI * 2 / 5; p.leftLeg.rx = -PI * 2 / 5;
    p.rightLeg.ry = PI / 10; p.leftLeg.ry = -PI / 10;
  }
  if (a.heldLeft) p.leftArm.rx = p.leftArm.rx * 0.5 - PI / 10 * a.heldLeft;
  p.rightArm.ry = 0; p.leftArm.ry = 0;
  const hr = a.heldRight || 0;
  if (hr === 1) p.rightArm.rx = p.rightArm.rx * 0.5 - PI / 10 * hr;
  else if (hr === 3) { p.rightArm.rx = p.rightArm.rx * 0.5 - PI / 10 * hr; p.rightArm.ry = -0.5235988; }
  p.body.ry = 0;
  p.rightArm.pz = 0; p.rightArm.px = -5; p.leftArm.pz = 0; p.leftArm.px = 5;
  if (swing > -9990) {
    let f = swing;
    p.body.ry = sin(sqrt(f) * PI * 2) * 0.2;
    p.rightArm.pz = sin(p.body.ry) * 5; p.rightArm.px = -cos(p.body.ry) * 5;
    p.leftArm.pz = -sin(p.body.ry) * 5; p.leftArm.px = cos(p.body.ry) * 5;
    p.rightArm.ry += p.body.ry; p.leftArm.ry += p.body.ry; p.leftArm.rx += p.body.ry;
    f = 1 - swing; f *= f; f *= f; f = 1 - f;
    const f1 = sin(f * PI);
    const f2 = sin(swing * PI) * -(p.head.rx - 0.7) * 0.75;
    p.rightArm.rx = p.rightArm.rx - (f1 * 1.2 + f2);
    p.rightArm.ry += p.body.ry * 2;
    p.rightArm.rz += sin(swing * PI) * -0.4;
  }
  const yOff = m.yOff || 0;
  if (a.swimming) {
    // 1.13 Pose.SWIMMING: the body stays straight (the whole model is laid flat
    // by the renderer), arms sweep back along it, legs kick with the limb swing.
    p.body.rx = 0;
    p.rightArm.rx = SWIM_POSE.armPitch; p.leftArm.rx = SWIM_POSE.armPitch;
    p.rightArm.rz = SWIM_POSE.armRoll; p.leftArm.rz = -SWIM_POSE.armRoll;
    p.rightLeg.rx = cos(ls * 0.6662) * SWIM_POSE.legKick + SWIM_POSE.legPitch;
    p.leftLeg.rx = cos(ls * 0.6662 + PI) * SWIM_POSE.legKick + SWIM_POSE.legPitch;
    p.rightLeg.ry = 0; p.leftLeg.ry = 0;
    p.rightLeg.pz = SWIM_POSE.legGap; p.leftLeg.pz = SWIM_POSE.legGap;
    p.rightLeg.py = 12 + yOff; p.leftLeg.py = 12 + yOff;
    p.head.py = yOff;
  } else if (a.sneak) {
    p.body.rx = 0.5;
    p.rightArm.rx += 0.4; p.leftArm.rx += 0.4;
    p.rightLeg.pz = 4; p.leftLeg.pz = 4;
    p.rightLeg.py = 9 + yOff; p.leftLeg.py = 9 + yOff;
    p.head.py = 1 + yOff;
  } else {
    p.body.rx = 0;
    p.rightLeg.pz = 0.1; p.leftLeg.pz = 0.1;
    p.rightLeg.py = 12 + yOff; p.leftLeg.py = 12 + yOff;
    p.head.py = yOff;
  }
  p.rightArm.rz += cos(age * 0.09) * 0.05 + 0.05;
  p.leftArm.rz -= cos(age * 0.09) * 0.05 + 0.05;
  p.rightArm.rx += sin(age * 0.067) * 0.05;
  p.leftArm.rx -= sin(age * 0.067) * 0.05;
  if (a.aimedBow) {
    p.rightArm.rz = 0; p.leftArm.rz = 0;
    p.rightArm.ry = -0.1 + p.head.ry; p.leftArm.ry = 0.1 + p.head.ry + 0.4;
    p.rightArm.rx = -PI / 2 + p.head.rx; p.leftArm.rx = -PI / 2 + p.head.rx;
    p.rightArm.rz += cos(age * 0.09) * 0.05 + 0.05; p.leftArm.rz -= cos(age * 0.09) * 0.05 + 0.05;
    p.rightArm.rx += sin(age * 0.067) * 0.05; p.leftArm.rx -= sin(age * 0.067) * 0.05;
  }
  p.headwear.copyAngles(p.head);
}

export function playerModel(slim, tw = 64, th = 64) {
  void tw;
  // 64x32 (legacy) skins: plain ModelBiped; 64x64: ModelPlayer with the separate left limbs and the overlay layers
  if (th !== 64) {
    const m = biped('biped');
    m.slim = false;
    return m;
  }
  const p = J(slim ? 'playerSlim' : 'player', [...BIPED, 'leftArmwear', 'rightArmwear', 'leftLegwear', 'rightLegwear', 'bodywear', 'cape', 'ears']);
  const m = {
    parts: p, slim,
    roots: [p.head, p.headwear, p.body, p.rightArm, p.leftArm, p.rightLeg, p.leftLeg, p.leftLegwear, p.rightLegwear, p.leftArmwear, p.rightArmwear, p.bodywear],
  };
  m.animate = (mm, a) => {
    animateBiped(mm, a);
    const q = mm.parts;
    q.leftLegwear.copyAngles(q.leftLeg); q.rightLegwear.copyAngles(q.rightLeg);
    q.leftArmwear.copyAngles(q.leftArm); q.rightArmwear.copyAngles(q.rightArm);
    q.bodywear.copyAngles(q.body);
    if (slim) { q.rightArm.py = 2.5; q.leftArm.py = 2.5; q.rightArmwear.py = 2.5; q.leftArmwear.py = 2.5; }
  };
  return m;
}

export function zombie(tw = 64, th = 64, villager = false) {
  void tw; void th;
  const m = biped(villager ? 'zombieVillager' : 'zombie');
  m.animate = (mm, a) => {
    animateBiped(mm, a);
    const p = mm.parts;
    const sw = a.swing > 0 ? a.swing : 0; // swingProgress (0 when not swinging)
    const f = sin(sw * PI);
    const f1 = sin((1 - (1 - sw) * (1 - sw)) * PI);
    p.rightArm.rz = 0; p.leftArm.rz = 0;
    p.rightArm.ry = -(0.1 - f * 0.6); p.leftArm.ry = 0.1 - f * 0.6;
    p.rightArm.rx = -PI / 2; p.leftArm.rx = -PI / 2;
    p.rightArm.rx -= f * 1.2 - f1 * 0.4; p.leftArm.rx -= f * 1.2 - f1 * 0.4;
    p.rightArm.rz += cos(a.age * 0.09) * 0.05 + 0.05; p.leftArm.rz -= cos(a.age * 0.09) * 0.05 + 0.05;
    p.rightArm.rx += sin(a.age * 0.067) * 0.05; p.leftArm.rx -= sin(a.age * 0.067) * 0.05;
  };
  return m;
}

export function skeleton() {
  return biped('skeleton');
}

export function enderman() {
  const m = biped('enderman');
  m.yOff = -14;
  m.animate = (mm, a) => {
    animateBiped(mm, { ...a, sneak: false });
    const q = mm.parts;
    q.head.visible = true;
    q.body.rx = 0; q.body.py = -14; q.body.pz = 0;
    q.rightLeg.rx -= 0; q.leftLeg.rx -= 0;
    q.rightArm.rx *= 0.5; q.leftArm.rx *= 0.5; q.rightLeg.rx *= 0.5; q.leftLeg.rx *= 0.5;
    const cl = (v) => Math.max(-0.4, Math.min(0.4, v));
    q.rightArm.rx = cl(q.rightArm.rx); q.leftArm.rx = cl(q.leftArm.rx); q.rightLeg.rx = cl(q.rightLeg.rx); q.leftLeg.rx = cl(q.leftLeg.rx);
    if (a.carrying) { q.rightArm.rx = -0.5; q.leftArm.rx = -0.5; q.rightArm.rz = 0.05; q.leftArm.rz = -0.05; }
    q.rightArm.pz = 0; q.leftArm.pz = 0; q.rightLeg.pz = 0; q.leftLeg.pz = 0;
    q.rightLeg.py = -5; q.leftLeg.py = -5;
    q.head.pz = 0; q.head.py = -13;
    q.headwear.px = q.head.px; q.headwear.py = q.head.py; q.headwear.pz = q.head.pz; q.headwear.rx = q.head.rx; q.headwear.ry = q.head.ry; q.headwear.rz = q.head.rz;
    if (a.screaming) { q.head.py -= 5; }
  };
  return m;
}

export function villager(tw = 64, th = 64, witch = false) {
  void tw; void th;
  const p = J(witch ? 'witch' : 'villager', ['head', 'body', 'arms', 'rightLeg', 'leftLeg', 'nose', ...(witch ? ['mole', 'hat'] : [])]);
  return {
    parts: p, roots: [p.head, p.body, p.arms, p.rightLeg, p.leftLeg],
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      q.arms.py = 3; q.arms.pz = -1; q.arms.rx = -0.75;
      q.rightLeg.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa * 0.5;
      q.leftLeg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa * 0.5;
      q.rightLeg.ry = 0; q.leftLeg.ry = 0;
      if (witch) {
        q.nose.px = 0; q.nose.py = -2; q.nose.pz = 0;
        if (a.witchDrinking) { q.nose.py = -2 + sin(a.age * 0.8) * 1.5; }
      }
    },
  };
}

// ---------------------------------------------------------------- Quadrupeds

// ModelQuadruped subclasses; nums = [childYOffset, childZOffset]
function quadruped(name) {
  const p = J(name, QUADRUPED);
  return {
    parts: p, roots: QUADRUPED.map((k) => p[k]), childY: p.nums[0], childZ: p.nums[1], quadruped: true,
    animate: animateQuadruped,
  };
}

function animateQuadruped(m, a) {
  const p = m.parts;
  p.head.rx = a.pitch * PI / 180; p.head.ry = a.yaw * PI / 180;
  p.body.rx = PI / 2;
  p.leg1.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
  p.leg2.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
  p.leg3.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
  p.leg4.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
}

export function pig() { return quadruped('pig'); }

export function cow() { return quadruped('cow'); }

export function sheep(wool) {
  const m = quadruped(wool ? 'sheepWool' : 'sheep');
  const base = m.animate;
  m.animate = (mm, a) => {
    base(mm, a);
    if (a.eatingGrass > 0) {
      const t = a.eatingGrass;
      const headY = t <= 0 ? 0 : t >= 4 && t <= 36 ? 1 : t < 4 ? (t - a.partial) / 4 : -(t - 40 - a.partial) / 4;
      mm.parts.head.py = 6 + headY * 9;
      mm.parts.head.rx = t > 4 && t <= 36 ? PI / 5 + PI * 7 / 100 * sin((t - 4 - a.partial) / 32 * 28.7) : (t > 0 ? PI / 5 : a.pitch * PI / 180);
    } else mm.parts.head.py = 6;
  };
  return m;
}

export function chicken() {
  const p = J('chicken', ['head', 'body', 'rightLeg', 'leftLeg', 'rightWing', 'leftWing', 'bill', 'chin']);
  return {
    parts: p, roots: [p.head, p.bill, p.chin, p.body, p.rightLeg, p.leftLeg, p.rightWing, p.leftWing], childY: 5, childZ: 2, chickenChild: true,
    animate: (m, a) => {
      const q = m.parts;
      for (const k of ['head', 'bill', 'chin']) { q[k].rx = a.pitch * PI / 180; q[k].ry = a.yaw * PI / 180; }
      q.body.rx = PI / 2;
      q.rightLeg.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
      q.leftLeg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
      const w = a.onGround ? 0 : (sin(a.age * 1.5) + 1) * 0.8;
      q.rightWing.rz = w; q.leftWing.rz = -w;
    },
  };
}

export function wolf() {
  const p = J('wolf', ['head', 'body', 'leg1', 'leg2', 'leg3', 'leg4', 'tail', 'mane']);
  return {
    parts: p, roots: [p.head, p.body, p.mane, p.leg1, p.leg2, p.leg3, p.leg4, p.tail], childY: 5, childZ: 2, quadruped: true,
    animate: (m, a) => {
      const q = m.parts;
      if (a.sitting) {
        q.mane.py = 16; q.mane.px = -1; q.mane.pz = -3; q.mane.rx = PI * 2 / 5; q.mane.ry = 0;
        q.body.py = 18; q.body.pz = 0; q.body.rx = PI / 4;
        q.tail.py = 21; q.tail.pz = 6;
        q.leg1.px = -2.5; q.leg1.py = 22; q.leg1.pz = 2; q.leg1.rx = PI * 3 / 2;
        q.leg2.px = 0.5; q.leg2.py = 22; q.leg2.pz = 2; q.leg2.rx = PI * 3 / 2;
        q.leg3.rx = 5.811947; q.leg3.px = -2.49; q.leg3.py = 17; q.leg3.pz = -4;
        q.leg4.rx = 5.811947; q.leg4.px = 0.51; q.leg4.py = 17; q.leg4.pz = -4;
      } else {
        q.body.py = 14; q.body.pz = 2; q.body.rx = PI / 2;
        q.mane.py = 14; q.mane.pz = -3; q.mane.px = -1; q.mane.rx = PI / 2; // ModelWolf: mane sits in front of the body
        q.tail.py = 12; q.tail.pz = 8;
        q.leg1.py = 16; q.leg1.pz = 7; q.leg2.py = 16; q.leg2.pz = 7; q.leg3.py = 16; q.leg3.pz = -4; q.leg4.py = 16; q.leg4.pz = -4;
        q.leg1.px = -2.5; q.leg2.px = 0.5; q.leg3.px = -2.5; q.leg4.px = 0.5;
        q.leg1.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa; q.leg2.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
        q.leg3.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa; q.leg4.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
      }
      q.head.rx = a.pitch * PI / 180; q.head.ry = a.yaw * PI / 180;
      q.head.rz = 0;
      q.tail.rx = a.tailRotation !== undefined ? a.tailRotation : PI / 5;
      q.tail.ry = a.angry ? 0 : cos(a.ls * 0.6662) * 1.4 * a.lsa;
    },
  };
}

export function ocelot() {
  const p = J('ocelot', ['backLeft', 'backRight', 'frontLeft', 'frontRight', 'tail', 'tail2', 'head', 'body']);
  return {parts:p, roots:Object.values(p), childY:10, childZ:4, animate:animateOcelot};
}

export function rabbit() {
  const p = J('rabbit', ['leftFoot', 'rightFoot', 'leftThigh', 'rightThigh', 'body', 'leftArm', 'rightArm', 'head', 'rightEar', 'leftEar', 'tail', 'nose']);
  return {
    parts: p, roots: Object.values(p), modelScale: 0.6, modelTranslateY: 16 * 0.0625 * (1 / 0.6 - 1) * 0.6,
    animate: (m, a) => {
      const q = m.parts;
      const yaw = a.yaw * PI / 180, pitch = a.pitch * PI / 180;
      for (const k of ['head', 'nose', 'rightEar', 'leftEar']) { q[k].rx = pitch; q[k].ry = yaw; }
      q.rightEar.ry = yaw - 0.2617994; q.leftEar.ry = yaw + 0.2617994;
      const jump = a.onGround ? 0 : sin(a.age * 0.5) * 0.5 + 0.5;
      q.leftThigh.rx = (jump * 50 - 21) * PI / 180; q.rightThigh.rx = q.leftThigh.rx;
      q.leftFoot.rx = jump * 50 * PI / 180; q.rightFoot.rx = q.leftFoot.rx;
      q.leftArm.rx = (jump * -40 - 11) * PI / 180; q.rightArm.rx = q.leftArm.rx;
    },
  };
}

export function horse() {
  const p = J('horse', ['head', 'upperJaw', 'lowerJaw', 'leftEar', 'rightEar', 'muleLeftEar', 'muleRightEar', 'neck', 'faceRopes', 'mane', 'body',
    'tailBase', 'tailMiddle', 'tailTip', 'backLeftLeg', 'backLeftShin', 'backLeftHoof', 'backRightLeg', 'backRightShin', 'backRightHoof',
    'frontLeftLeg', 'frontLeftShin', 'frontLeftHoof', 'frontRightLeg', 'frontRightShin', 'frontRightHoof', 'muleLeftChest', 'muleRightChest',
    'saddle', 'saddleFront', 'saddleBack', 'leftSaddleRope', 'leftSaddleMetal', 'rightSaddleRope', 'rightSaddleMetal', 'leftFaceMetal',
    'rightFaceMetal', 'leftRein', 'rightRein']);
  // the jaws are children of the head; ModelHorse.setLivingAnimations keeps them closed at these points
  p.upperJaw.pivot(0, 0.02, 0.02).rot(0, 0, 0);
  p.lowerJaw.pivot(0, 0, 0).rot(0, 0, 0);
  const legs = ['backLeftLeg', 'backLeftShin', 'backLeftHoof', 'backRightLeg', 'backRightShin', 'backRightHoof',
    'frontLeftLeg', 'frontLeftShin', 'frontLeftHoof', 'frontRightLeg', 'frontRightShin', 'frontRightHoof'];
  return {
    parts: p,
    roots: [p.head, p.leftEar, p.rightEar, p.muleLeftEar, p.muleRightEar, p.neck, p.mane, p.body, p.tailBase, p.tailMiddle, p.tailTip, ...legs.map((k) => p[k]), p.saddle],
    animate: (m, a) => {
      const q = m.parts;
      const mule = a.horseType === 1 || a.horseType === 2;
      q.leftEar.visible = q.rightEar.visible = !mule;
      q.muleLeftEar.visible = q.muleRightEar.visible = mule;
      q.mane.visible = !mule;
      q.saddle.visible = !!a.saddled;
      const headX = 0.5235988 + a.pitch * PI / 180;
      const headY = a.yaw * PI / 180;
      for (const k of ['head', 'leftEar', 'rightEar', 'muleLeftEar', 'muleRightEar', 'neck', 'mane']) { q[k].rx = headX; q[k].ry = headY; }
      q.muleLeftEar.rz = 0.2617994; q.muleRightEar.rz = -0.2617994;
      const f = cos(a.ls * 0.6662 + PI) * 0.8 * a.lsa;
      const g = cos(a.ls * 0.6662) * 0.8 * a.lsa;
      q.backLeftLeg.rx = g; q.backLeftShin.rx = g; q.backLeftHoof.rx = g;
      q.backRightLeg.rx = f; q.backRightShin.rx = f; q.backRightHoof.rx = f;
      q.frontLeftLeg.rx = f; q.frontLeftShin.rx = f; q.frontLeftHoof.rx = f;
      q.frontRightLeg.rx = g; q.frontRightShin.rx = g; q.frontRightHoof.rx = g;
      // keep shins attached below the upper legs
      for (const [up, shin, hoof] of [['backLeftLeg', 'backLeftShin', 'backLeftHoof'], ['backRightLeg', 'backRightShin', 'backRightHoof'], ['frontLeftLeg', 'frontLeftShin', 'frontLeftHoof'], ['frontRightLeg', 'frontRightShin', 'frontRightHoof']]) {
        const L = q[up]; const len = up.startsWith('back') ? 7 : 7;
        q[shin].py = L.py + cos(L.rx) * len; q[shin].pz = L.pz + sin(L.rx) * len;
        q[hoof].py = q[shin].py; q[hoof].pz = q[shin].pz;
      }
      const tailSwing = cos(a.ls * 0.6662) * 0.3 * a.lsa;
      q.tailBase.ry = q.tailMiddle.ry = q.tailTip.ry = tailSwing;
    },
  };
}

// ---------------------------------------------------------------- Monsters

export function creeper() {
  const p = J('creeper', ['head', null, 'body', 'leg1', 'leg2', 'leg3', 'leg4']);
  return { parts: p, roots: [p.head, p.body, p.leg1, p.leg2, p.leg3, p.leg4], animate: animateQuadrupedNoBody };
}

function animateQuadrupedNoBody(m, a) {
  const p = m.parts;
  p.head.ry = a.yaw * PI / 180; p.head.rx = a.pitch * PI / 180;
  p.leg1.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
  p.leg2.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
  p.leg3.rx = cos(a.ls * 0.6662 + PI) * 1.4 * a.lsa;
  p.leg4.rx = cos(a.ls * 0.6662) * 1.4 * a.lsa;
}

export function spider() {
  const p = J('spider', ['head', 'neck', 'body', 'leg1', 'leg2', 'leg3', 'leg4', 'leg5', 'leg6', 'leg7', 'leg8']);
  return {
    parts: p, roots: [p.head, p.neck, p.body, p.leg1, p.leg2, p.leg3, p.leg4, p.leg5, p.leg6, p.leg7, p.leg8],
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const f = PI / 4;
      q.leg1.rz = -f; q.leg2.rz = f; q.leg3.rz = -f * 0.74; q.leg4.rz = f * 0.74;
      q.leg5.rz = -f * 0.74; q.leg6.rz = f * 0.74; q.leg7.rz = -f; q.leg8.rz = f;
      const f2 = 0.3926991;
      q.leg1.ry = f2 * 2; q.leg2.ry = -f2 * 2; q.leg3.ry = f2; q.leg4.ry = -f2;
      q.leg5.ry = -f2; q.leg6.ry = f2; q.leg7.ry = -f2 * 2; q.leg8.ry = f2 * 2;
      const ls = a.ls, lsa = a.lsa;
      const f3 = -(cos(ls * 0.6662 * 2) * 0.4) * lsa;
      const f4 = -(cos(ls * 0.6662 * 2 + PI) * 0.4) * lsa;
      const f5 = -(cos(ls * 0.6662 * 2 + PI / 2) * 0.4) * lsa;
      const f6 = -(cos(ls * 0.6662 * 2 + PI * 3 / 2) * 0.4) * lsa;
      const f7 = abs(sin(ls * 0.6662) * 0.4) * lsa;
      const f8 = abs(sin(ls * 0.6662 + PI) * 0.4) * lsa;
      const f9 = abs(sin(ls * 0.6662 + PI / 2) * 0.4) * lsa;
      const f10 = abs(sin(ls * 0.6662 + PI * 3 / 2) * 0.4) * lsa;
      q.leg1.ry += f3; q.leg2.ry += -f3; q.leg3.ry += f4; q.leg4.ry += -f4;
      q.leg5.ry += f5; q.leg6.ry += -f5; q.leg7.ry += f6; q.leg8.ry += -f6;
      q.leg1.rz += f7; q.leg2.rz += -f7; q.leg3.rz += f8; q.leg4.rz += -f8;
      q.leg5.rz += f9; q.leg6.rz += -f9; q.leg7.rz += f10; q.leg8.rz += -f10;
    },
  };
}

export function slime(outer) {
  if (outer) {
    const p = J('slimeOuter', ['cube']);
    return { parts: p, roots: [p.cube], animate() {} };
  }
  const p = J('slime', ['cube', 'rightEye', 'leftEye', 'mouth']);
  return { parts: p, roots: [p.cube, p.rightEye, p.leftEye, p.mouth], animate() {} };
}

export function magmaCube() {
  const p = J('magmaCube', ['segs', 'core']);
  return {
    parts: p, roots: [p.core, ...p.segs],
    animate: (m, a) => {
      const f = a.squish || 0;
      for (let i = 0; i < 8; i++) m.parts.segs[i].py = -(4 - i) * f * 1.7;
    },
  };
}

export function silverfish() {
  const p = J('silverfish', ['parts', 'wings']);
  return {
    parts: p, roots: [...p.parts, ...p.wings],
    animate: (m, a) => {
      for (let i = 0; i < 7; i++) {
        m.parts.parts[i].ry = cos(a.age * 0.9 + i * 0.15 * PI) * PI * 0.05 * (1 + abs(i - 2));
        m.parts.parts[i].px = sin(a.age * 0.9 + i * 0.15 * PI) * PI * 0.2 * abs(i - 2);
      }
      m.parts.wings[0].ry = m.parts.parts[2].ry; m.parts.wings[1].ry = m.parts.parts[4].ry; m.parts.wings[1].px = m.parts.parts[4].px;
      m.parts.wings[2].ry = m.parts.parts[1].ry; m.parts.wings[2].px = m.parts.parts[1].px;
    },
  };
}

export function endermite() {
  const p = J('endermite', ['parts']);
  return {
    parts: p, roots: p.parts,
    animate: (m, a) => {
      for (let i = 0; i < 4; i++) {
        m.parts.parts[i].ry = cos(a.age * 0.9 + i * 0.15 * PI) * PI * 0.01 * (1 + abs(i - 2));
        m.parts.parts[i].px = sin(a.age * 0.9 + i * 0.15 * PI) * PI * 0.1 * abs(i - 2);
      }
    },
  };
}

export function blaze() {
  const p = J('blaze', ['rods', 'head']);
  return {
    parts: p, roots: [p.head, ...p.rods],
    animate: (m, a) => {
      const q = m.parts;
      let f = a.age * PI * -0.1;
      for (let i = 0; i < 4; i++) {
        q.rods[i].py = -2 + cos((i * 2 + a.age) * 0.25);
        q.rods[i].px = cos(f) * 9; q.rods[i].pz = sin(f) * 9;
        f++;
      }
      f = PI / 4 + a.age * PI * 0.03;
      for (let i = 4; i < 8; i++) {
        q.rods[i].py = 2 + cos((i * 2 + a.age) * 0.25);
        q.rods[i].px = cos(f) * 7; q.rods[i].pz = sin(f) * 7;
        f++;
      }
      f = 0.47123894 + a.age * PI * -0.05;
      for (let i = 8; i < 12; i++) {
        q.rods[i].py = 11 + cos((i * 1.5 + a.age) * 0.5);
        q.rods[i].px = cos(f) * 5; q.rods[i].pz = sin(f) * 5;
        f++;
      }
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
    },
  };
}

export function ghast() {
  const p = J('ghast', ['body', 'tentacles']);
  return {
    parts: p, roots: [p.body, ...p.tentacles], modelScale: 4.5, ghast: true,
    animate: (m, a) => { for (let i = 0; i < 9; i++) m.parts.tentacles[i].rx = 0.2 * sin(a.age * 0.3 + i) + 0.4; },
  };
}

// ModelGuardian: spines and tail hang off the body; the spines' directions (ModelGuardian's static tables) are set
// once here, their distance from the body each frame
export function guardian() {
  const p = J('guardian', ['body', 'eye', 'spikes', 'tail']);
  const sx = [1.75, 0.25, 0, 0, 0.5, 0.5, 0.5, 0.5, 1.25, 0.75, 0, 0];
  const sy = [0, 0, 0, 0, 0.25, 1.75, 1.25, 0.75, 0, 0, 0, 0];
  const sz = [0, 0, 0.25, 1.75, 0, 0, 0, 0, 0, 0, 0.75, 1.25];
  const ox = [0, 0, 8, -8, -8, 8, 8, -8, 0, 0, 8, -8];
  const oy = [-8, -8, -8, -8, 0, 0, 0, 0, 8, 8, 8, 8];
  const oz = [8, -8, 0, 0, -8, -8, 8, 8, 8, -8, 0, 0];
  p.spikes.forEach((s, i) => { s.rx = PI * sx[i]; s.ry = PI * sy[i]; s.rz = PI * sz[i]; s._base = [ox[i], oy[i], oz[i]]; });
  p.eye.pivot(0, 0, -8.25);
  p.tail[1].pivot(-1.5, 0.5, 14); p.tail[2].pivot(0.5, 0.5, 6);
  return {
    parts: p, roots: [p.body],
    animate: (m, a) => {
      const q = m.parts;
      q.body.ry = a.yaw * PI / 180; q.body.rx = a.pitch * PI / 180;
      const ext = 1 - (1 + cos(a.age * 0.1)) * 0.0;
      for (let i = 0; i < 12; i++) {
        const s = q.spikes[i];
        s.px = s._base[0] * (1 + cos(a.age * 1.5 + i) * 0.01 - ext * 0); s.py = 16 + s._base[1] * (1 + cos(a.age * 1.5 + i) * 0.01); s.pz = s._base[2] * (1 + cos(a.age * 1.5 + i) * 0.01);
      }
      const tailSwing = sin(a.age * 0.25) * PI * 0.05;
      q.tail[0].ry = tailSwing; q.tail[1].ry = tailSwing * 1.5; q.tail[2].ry = tailSwing * 2;
    },
  };
}

export function bat() {
  const p = J('bat', ['head', 'body', 'rightWing', 'leftWing', 'rightWingTip', 'leftWingTip']);
  return {
    parts: p, roots: [p.head, p.body], modelScale: 0.35,
    animate: (m, a) => {
      const q = m.parts;
      if (a.hanging) {
        q.head.rx = a.pitch * PI / 180; q.head.ry = PI - a.yaw * PI / 180; q.head.rz = PI;
        q.head.px = 0; q.head.py = -2; q.head.pz = 0;
        q.rightWing.px = -3; q.rightWing.py = 0; q.rightWing.pz = 3; q.leftWing.px = 3; q.leftWing.py = 0; q.leftWing.pz = 3;
        q.body.rx = PI; q.rightWing.rx = -0.15707964; q.rightWing.ry = -PI * 2 / 5; q.rightWingTip.ry = -1.7278761;
        q.leftWing.rx = q.rightWing.rx; q.leftWing.ry = -q.rightWing.ry; q.leftWingTip.ry = -q.rightWingTip.ry;
      } else {
        q.head.rx = a.pitch * PI / 180; q.head.ry = a.yaw * PI / 180; q.head.rz = 0;
        q.head.px = 0; q.head.py = 0; q.head.pz = 0;
        q.rightWing.px = 0; q.rightWing.py = 0; q.rightWing.pz = 0; q.leftWing.px = 0; q.leftWing.py = 0; q.leftWing.pz = 0;
        q.body.rx = PI / 4 + cos(a.age * 0.1) * 0.15; q.body.ry = 0;
        q.rightWing.ry = cos(a.age * 1.3) * PI * 0.25; q.leftWing.ry = -q.rightWing.ry;
        q.rightWingTip.ry = q.rightWing.ry * 0.5; q.leftWingTip.ry = -q.rightWing.ry * 0.5;
      }
    },
  };
}

export function squid() {
  const p = J('squid', ['body', 'tentacles']);
  return {
    parts: p, roots: [p.body, ...p.tentacles],
    animate: (m, a) => { for (const t of m.parts.tentacles) t.rx = a.tentacleAngle !== undefined ? a.tentacleAngle : (sin(a.age * 0.2) + 1) * 0.3; },
  };
}

// ---------------------------------------------------------------- Turtle (1.13)
// Bedrock->Java conversion (phantom/fish/dolphin, no jar models exist in
// 1.8): bedrock origin O size D pivot P (Y up, feet at 0) becomes Java
// box (Ox-Px, Py-Oy-Dy, Oz-Pz) pivot (Px, 24-Py, Pz) (Y down, feet at 24).
// Bedrock per-cube UVs transfer verbatim (even negative: only the large
// faces of zero-thickness boxes rasterize, and those land on positive
// islands — verified against decoded 26.3 textures). All parts are flat
// roots (turtle precedent, no hierarchy) so pivots stay absolute.
const D2R = PI / 180;
export function phantom() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(64, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    body: P(0, 8, -3, -2, -8, 5, 3, 9, 0, 0, 0),
    wingL: P(23, 12, 0, 0, 0, 6, 2, 9, 2, -2, -8),
    wingTipL: P(16, 24, 0, 0, 0, 13, 1, 9, 8, -2, -8),
    wingR: P(23, 12, -6, 0, 0, 6, 2, 9, -3, -2, -8),
    wingTipR: P(16, 24, -13, -2, 0, 13, 1, 9, -9, 0, -8),
    head: P(0, 0, -4, -2, -5, 7, 3, 5, 0, 1, -7),
    tail: P(3, 20, -2, 0, 0, 3, 2, 6, 0, -2, 1),
    tailTip: P(4, 29, -1, 0, 0, 1, 1, 6, 0, -1.5, 7),
  };
  parts.wingL.mirror = false; parts.wingR.mirror = true;
  parts.wingTipL.mirror = false; parts.wingTipR.mirror = true;
  parts.wingL.rz = 5.7 * D2R; parts.wingTipL.rz = 5.7 * D2R;
  parts.wingR.rz = -5.7 * D2R; parts.wingTipR.rz = -5.7 * D2R;
  parts.head.rx = -11.5 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      const flap = Math.sin(a.age * PI * 2 / 25) * 0.6;
      q.wingL.rz = 5.7 * D2R + flap; q.wingTipL.rz = 5.7 * D2R + flap * 0.6;
      q.wingR.rz = -5.7 * D2R - flap; q.wingTipR.rz = -5.7 * D2R - flap * 0.6;
      q.tail.ry = Math.sin(a.age * 0.3) * 0.2;
      q.tailTip.ry = Math.sin(a.age * 0.3 + 0.5) * 0.3;
      q.head.rx = -11.5 * D2R + (a.pitch || 0) * D2R * 0.5;
    },
  };
}
export function cod() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    body: P(0, 0, -1, -4, 1, 2, 4, 7, 0, 24, 0),
    dorsal: P(20, -6, 0, -5, 0, 0, 1, 6, 0, 24, 0),
    belly: P(22, -1, 0, 0, 3, 0, 1, 2, 0, 24, 0),
    head: P(0, 0, -1, -2, -3, 2, 3, 1, 0, 22, 0),
    snout: P(11, 0, -1, -2, -2, 2, 4, 3, 0, 22, 0),
    finL: P(24, 4, 0, 0, 0, 2, 1, 2, 1, 23, 0),
    finR: P(24, 1, -2, 0, 0, 2, 1, 2, -1, 23, 0),
    tail: P(20, 1, 0, -4, 8, 0, 4, 6, 0, 24, 0),
  };
  parts.finL.rz = -35 * D2R; parts.finR.rz = 35 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      const wag = Math.sin(a.age * 0.6) * 0.4 * Math.max(0.2, a.lsa || 0.2);
      q.tail.ry = wag; q.body.ry = wag * 0.2;
      q.finL.rz = -35 * D2R + Math.sin(a.age * 0.8) * 0.15;
      q.finR.rz = 35 * D2R - Math.sin(a.age * 0.8) * 0.15;
    },
  };
}
export function salmon() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    front: P(0, 0, -1.5, -8.5, 0, 3, 5, 8, 0, 24, -4),
    back: P(0, 13, -1.5, -8.5, 0, 3, 5, 8, 0, 24, 4),
    dorsalF: P(4, 2, 0, -5.5, 0, 0, 2, 2, 0, 19, 2),
    dorsalB: P(2, 3, 0, -5.5, 0, 0, 2, 3, 0, 19, 4),
    tail: P(20, 10, 0, -8.5, 0, 0, 5, 6, 0, 24, 12),
    head: P(22, 0, -1, -5.5, -3, 2, 4, 3, 0, 21, -4),
    finL: P(2, 0, -2.01, -2.87, 0, 2, 0, 2, 1.5, 23, -4),
    finR: P(-2, 0, 0.01, -2.87, 0, 2, 0, 2, -1.5, 23, -4),
  };
  parts.finL.rz = -35 * D2R; parts.finR.rz = 35 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      const wag = Math.sin(a.age * 0.6) * 0.35 * Math.max(0.2, a.lsa || 0.2);
      q.tail.ry = wag; q.back.ry = wag * 0.15;
    },
  };
}
export function pufferfish(puff = 0) {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  let parts;
  if (puff <= 0) {
    parts = {
      body: P(0, 27, -1.5, -2, -1.5, 3, 2, 3, 0, 24, 0),
      eyeL: P(24, 6, 0.5, 0, -1.5, 1, 1, 1, 0, 24, 0),
      eyeR: P(28, 6, -1.5, 0, -1.5, 1, 1, 1, 0, 24, 0),
      tail: P(-3, 0, -1.5, -3, 1.5, 3, 0, 3, 0, 24, 0),
      finL: P(25, 0, 1.5, 0, -1.5, 1, 1, 2, 6.5, 19, 0.5),
      finR: P(25, 0, -2.5, 0, -1.5, 1, 1, 2, -6.5, 19, 0.5),
    };
    parts.finR.mirror = false;
  } else if (puff === 1) {
    parts = {
      body: P(12, 22, -2.5, -6, -2.5, 5, 5, 5, 0, 24, 0),
      finL: P(24, 3, 0, -1, -2, 2, 1, 2, 2.5, 19, 0.5),
      finR: P(24, 0, -2, -1, -2, 2, 1, 2, -2.5, 19, 0.5),
      spineTF: P(19, 17, -2.5, 0, -2.5, 5, 1, 0, 0, 18, -2.5),
      spineTB: P(11, 17, -2.5, 0, 2.5, 5, 1, 0, 0, 18, 2.5),
      spineBF: P(18, 20, -2.5, -6, -2.5, 5, 1, 0, 0, 23, -2.5),
      spineBB: P(18, 20, -2.5, -6, 2.5, 5, 1, 0, 0, 23, 2.5),
      spineLF: P(1, 17, 2.5, -5, -2.5, 1, 5, 0, 2.5, 24, -2.5),
      spineLB: P(1, 17, 2.5, -5, 2.5, 1, 5, 0, 2.5, 24, 2.5),
      spineRF: P(5, 17, -3.5, -5, -2.5, 1, 5, 0, -2.5, 24, -2.5),
      spineRB: P(9, 17, -3.5, -5, 2.5, 1, 5, 0, -2.5, 24, 2.5),
    };
    parts.spineTF.rx = 45 * D2R; parts.spineTB.rx = -45 * D2R;
    parts.spineBF.rx = -45 * D2R; parts.spineBB.rx = 45 * D2R;
    parts.spineLF.ry = 45 * D2R; parts.spineLB.ry = -45 * D2R;
    parts.spineRF.ry = -45 * D2R; parts.spineRB.ry = 45 * D2R;
  } else {
    parts = {
      body: P(0, 0, -4, -8, -4, 8, 8, 8, 0, 24, 0),
      finL: P(24, 3, 0, 0, -4, 2, 1, 2, 4, 17, 1),
      finR: P(24, 0, -2, 0, -4, 2, 1, 2, -4, 17, 1),
      spineTF: P(14, 16, -4, -1, -4, 8, 1, 1, -4, 16, -4),
      spineTM: P(14, 16, -4, -1, 0, 8, 1, 1, 0, 16, 0),
      spineTB: P(14, 16, -4, -1, 4, 8, 1, 1, 0, 16, 4),
      spineBF: P(14, 19, -4, -1, -4, 8, 1, 1, 0, 24, -4),
      spineBM: P(14, 19, -4, -1, 0, 8, 1, 1, 0, 25, 0),
      spineBB: P(14, 19, -4, -1, 4, 8, 1, 1, 0, 24, 4),
      spineLF: P(0, 16, 4, -8, -4, 1, 8, 1, 4, 24, -4),
      spineLM: P(4, 16, 4, -8, 0, 1, 8, 1, 4, 24, 0),
      spineLB: P(8, 16, 4, -8, 4, 1, 8, 1, 4, 24, 4),
      spineRF: P(4, 16, -5, -8, -4, 1, 8, 1, -4, 24, -4),
      spineRM: P(8, 16, -5, -8, 0, 1, 8, 1, -4, 24, 0),
      spineRB: P(8, 16, -5, -8, 4, 1, 8, 1, -4, 24, 4),
    };
    parts.spineTF.rx = 45 * D2R; parts.spineTB.rx = -45 * D2R;
    parts.spineBF.rx = -45 * D2R; parts.spineBB.rx = 45 * D2R;
    parts.spineLF.ry = 45 * D2R; parts.spineLB.ry = -45 * D2R;
    parts.spineRF.ry = -45 * D2R; parts.spineRB.ry = 45 * D2R;
    parts.spineLM.mirror = true; parts.spineLB.mirror = true;
  }
  return { parts, roots: Object.values(parts), animate: () => {} };
}
export function dolphin() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(64, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    body: P(0, 13, -4, -7, 0, 8, 7, 13, 0, 24, -3),
    head: P(0, 0, -4, -7, -6, 8, 7, 6, 0, 24, -3),
    nose: P(0, 13, -1, -2, 0, 2, 2, 4, 0, 24, -13),
    tail: P(0, 33, -2, -2.5, -1, 4, 5, 11, 0, 21.5, 11),
    flukes: P(0, 49, -5, -0.5, -1, 10, 1, 6, 0, 21.5, 20),
    dorsal: P(29, 0, -0.5, -4.25, -1, 1, 5, 4, 0, 17, 2),
    finL: P(40, 0, 0, -1, -1.5, 8, 1, 4, 3, 23, -1),
    finR: P(40, 6, -8, -1, -1.5, 8, 1, 4, -3, 23, -1),
  };
  parts.dorsal.rx = -30 * D2R;
  parts.finL.ry = -25 * D2R; parts.finL.rz = 20 * D2R;
  parts.finR.ry = 25 * D2R; parts.finR.rz = -20 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      const wag = Math.sin(a.age * 0.5) * 0.25 * Math.max(0.3, a.lsa || 0.3);
      q.tail.rx = wag; q.flukes.rx = wag * 1.5;
      q.head.rx = (a.pitch || 0) * D2R * 0.5;
    },
  };
}
export function tropicalA() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    body: P(0, 0, -0.5, -3, -3, 2, 3, 6, -0.5, 24, 0),
    top: P(10, -6, 0.5, -7, -3, 0, 4, 6, -0.5, 24, 0),
    tail: P(24, -4, 0, -3, 0, 0, 3, 4, 0, 24, 3),
    finL: P(2, 12, -0.16, -2, -1.11, 2, 2, 0, 0.5, 24, 1),
    finR: P(2, 16, -1.84, -2, -1.11, 2, 2, 0, -0.5, 24, 1),
  };
  parts.finL.ry = -35 * D2R; parts.finR.ry = 35 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const wag = Math.sin(a.age * 0.7) * 0.4 * Math.max(0.2, a.lsa || 0.2);
      m.parts.tail.ry = wag;
    },
  };
}
export function tropicalB() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    body: P(0, 20, -0.5, -6, 0, 2, 6, 6, -0.5, 24, 0),
    top: P(20, 21, 0.5, 0, 0, 0, 5, 6, -0.5, 24, 0),
    bottom: P(20, 10, 0.5, -11, 0, 0, 5, 6, -0.5, 24, 0),
    tail: P(21, 16, 0, -6, 0, 0, 6, 5, 0, 24, 6),
    finL: P(2, 12, 1.56, -2, 1.35, 2, 2, 0, 0.5, 24, 1),
    finR: P(2, 16, -4.56, -2, 1.35, 2, 2, 0, -0.5, 24, 1),
  };
  parts.finL.ry = -35 * D2R; parts.finR.ry = 35 * D2R;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const wag = Math.sin(a.age * 0.7) * 0.4 * Math.max(0.2, a.lsa || 0.2);
      m.parts.tail.ry = wag;
    },
  };
}
// ModelTurtle boxes reconstructed from the 26.3 turtle.png UV islands:
// head 6x5x6 at (2,0); shell 19x20x6 at (6,37); raised scute plate 11x18x3
// at (30,1); belly liner 9x18x1 at (69,33); front flippers 4x1x10 at
// (0,12)/(0,23); hind flippers 13x1x5 at (26,30)/(26,24). Shell and plates
// are built tall and laid flat with rx=PI/2 (ModelQuadruped convention).
export function turtle() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(128, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  // shell + plastron lie flat with rx=+PI/2 (vanilla ModelTurtle.rotateAngleX;
  // same sign as every jar ModelQuadruped body, which render correctly).
  // UV check on 128x64 turtle.png: after +PI/2 the box +Z face points UP and
  // carries region (37..56, 43..63) = green scutes; -PI/2 shows the -Z face
  // (12..31, 43..63) = pale plastron (verified by photo: tan top = wrong).
  const parts = {
    body: P(6, 37, -9.5, -10, -3, 19, 20, 6, 0, 18, 0),
    plate: P(30, 1, -5.5, -9, 0, 11, 18, 3, 0, 23.9, 0),
    head: P(2, 0, -3, -1, -3, 6, 5, 6, 0, 16, -13),
    leg1: P(0, 23, -2, 0, -5, 4, 1, 10, -5, 23, -4),
    leg2: P(0, 12, -2, 0, -5, 4, 1, 10, 5, 23, -4),
    leg3: P(26, 30, -13, 0, -2, 13, 1, 5, -5, 23, 4),
    leg4: P(26, 24, 0, 0, -2, 13, 1, 5, 5, 23, 4),
  };
  return {
    parts, roots: [parts.body, parts.plate, parts.head, parts.leg1, parts.leg2, parts.leg3, parts.leg4],
    animate: (m, a) => {
      const p = m.parts;
      p.body.rx = PI / 2; p.plate.rx = PI / 2;
      p.head.ry = a.yaw * PI / 180; p.head.rx = a.pitch * PI / 180;
      p.leg1.rx = cos(a.ls * 0.6662) * 0.9 * a.lsa;
      p.leg3.rx = cos(a.ls * 0.6662 + PI) * 0.9 * a.lsa;
      p.leg2.rx = cos(a.ls * 0.6662 + PI) * 0.9 * a.lsa;
      p.leg4.rx = cos(a.ls * 0.6662) * 0.9 * a.lsa;
    },
  };
}

// ---------------------------------------------------------------- Polar bear (1.10)
// Bedrock->Java conversion (same formula as phantom/fish/dolphin/turtle):
// box (Ox-Px, Py-Oy-Dy, Oz-Pz), pivot (Px, 24-Py, Pz), bedrock UVs verbatim.
// Converted directly from bedrock-samples polar_bear.geo.json (128x64,
// verified against the 26.3 entity/bear/polarbear.png islands). Head pieces
// share the head pivot so copying its angles keeps them glued (flat roots).
export function polarbear() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(128, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    head: P(0, 0, -3.5, -3, -3, 7, 7, 7, 0, 10, -16),
    snout: P(0, 44, -2.5, 1, -6, 5, 3, 3, 0, 10, -16),
    earL: P(26, 0, -4.5, -4, -1, 2, 2, 1, 0, 10, -16),
    earR: P(26, 0, 2.5, -4, -1, 2, 2, 1, 0, 10, -16),
    body: P(0, 19, -5, -13, -7, 14, 14, 11, -2, 9, 12),
    hump: P(39, 0, -4, -25, -7, 12, 12, 10, -2, 9, 12),
    leg0: P(50, 22, -2, 0, -2, 4, 10, 8, -4.5, 14, 6),
    leg1: P(50, 22, -2, 0, -2, 4, 10, 8, 4.5, 14, 6),
    leg2: P(50, 40, -2, 0, -2, 4, 10, 6, -3.5, 14, -8),
    leg3: P(50, 40, -2, 0, -2, 4, 10, 6, 3.5, 14, -8),
  };
  parts.head.mirror = true; parts.earL.mirror = false;
  // Bedrock quadruped bodies are authored TALL and laid flat with rx=+PI/2
  // (turtle precedent; same sign as every jar ModelQuadruped).
  parts.body.rx = PI / 2; parts.hump.rx = PI / 2;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      // bodies stay laid flat (rx=+PI/2 is the quadruped base pose)
      q.body.rx = PI / 2; q.hump.rx = PI / 2;
      if (a.standing) {
        // rear up (vanilla warning pose): torso pitches up from flat,
        // front legs dangle, head looks down at the threat
        q.body.rx = PI / 2 - 1.1; q.hump.rx = PI / 2 - 1.1;
        q.leg2.rx = 0; q.leg3.rx = 0;
        q.leg0.rx = 0; q.leg1.rx = 0;
        q.head.rx = 0.5 + a.pitch * PI / 180;
      } else {
        q.leg0.rx = cos(a.ls * 0.6662) * 1.0 * w;
        q.leg3.rx = cos(a.ls * 0.6662) * 1.0 * w;
        q.leg1.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
        q.leg2.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      }
      // snout + ears ride the head (identical pivots, so angle copy is exact)
      q.snout.ry = q.head.ry; q.snout.rx = q.head.rx;
      q.earL.ry = q.head.ry; q.earL.rx = q.head.rx;
      q.earR.ry = q.head.ry; q.earR.rx = q.head.rx;
    },
  };
}

// ---------------------------------------------------------------- Illagers (1.11)
// Converted directly from bedrock-samples vindicator.geo.json (64x64,
// evoker shares the exact layout; verified against the 26.3
// entity/illager/{vindicator,evoker}.png islands). Vindicator fights with
// the limb arms (vanilla aggressive pose); evoker keeps the folded `arms`
// bone (vanilla crossed-arms rest pose, approximated with an inward tilt).
export function illager(folded) {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz, inf) => {
    const p = new Part(64, 64).tex(u, v);
    p.box(x, y, z, dx, dy, dz, inf || 0);
    return p.pivot(px, py, pz);
  };
  const parts = {
    head: P(0, 0, -4, -10, -4, 8, 10, 8, 0, 0, 0),
    nose: P(24, 0, -1, -1, -6, 2, 4, 2, 0, -2, 0),
    body: P(16, 20, -4, 0, -3, 8, 12, 6, 0, 0, 0),
    robe: P(0, 38, -4, 0, -3, 8, 18, 6, 0, 0, 0, 0.5),
    arms: (() => {
      const p = new Part(64, 64);
      p.tex(44, 22).box(-8, -2, -2, 4, 8, 4).tex(44, 22).box(4, -2, -2, 4, 8, 4).tex(40, 38).box(-4, -2, -2, 8, 4, 4);
      return p.pivot(0, 2, 0);
    })(),
    leg0: P(0, 22, -2, 0, -2, 4, 12, 4, -2, 12, 0),
    leg1: P(0, 22, -2, 0, -2, 4, 12, 4, 2, 12, 0),
    rightArm: P(40, 46, -3, -2, -2, 4, 12, 4, -5, 2, 0),
    leftArm: P(40, 46, -1, -2, -2, 4, 12, 4, 5, 2, 0),
  };
  parts.leg1.mirror = true; parts.leftArm.mirror = true;
  parts.arms.visible = !!folded;
  parts.rightArm.visible = !folded; parts.leftArm.visible = !folded;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      q.nose.ry = q.head.ry; q.nose.rx = q.head.rx;
      const w = a.lsa || 0;
      q.leg0.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.leg1.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      if (folded) {
        q.rightArm.rz = -0.55; q.leftArm.rz = 0.55;
        q.rightArm.rx = -0.35; q.leftArm.rx = -0.35;
      } else {
        q.rightArm.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
        q.leftArm.rx = cos(a.ls * 0.6662) * 1.0 * w;
        q.rightArm.rz = 0; q.leftArm.rz = 0;
        if (a.swing > -9990) q.rightArm.rx = -PI + a.swing * PI * 0.5;
      }
    },
  };
}

// ---------------------------------------------------------------- Vex (1.11)
// Converted directly from bedrock-samples vex.geo.json (32x32, verified
// against the 26.3 entity/illager/vex.png islands). The charging variant is
// a texture swap on the same geo (renderer picks vex_charging.png).
export function vex() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz, inf) => {
    const p = new Part(32, 32).tex(u, v);
    p.box(x, y, z, dx, dy, dz, inf || 0);
    return p.pivot(px, py, pz);
  };
  const parts = {
    body: (() => {
      const p = new Part(32, 32);
      p.tex(0, 10).box(-1.5, -4, -1, 3, 4, 2).tex(0, 16).box(-1.5, -3, -1, 3, 5, 2, -0.2);
      return p.pivot(0, 22, 0);
    })(),
    head: P(0, 0, -2.5, -5, -2.5, 5, 5, 5, 0, 18, 0),
    rightArm: P(23, 0, -1.25, -0.5, -1, 2, 4, 2, -1.75, 18.25, 0, -0.1),
    leftArm: P(23, 6, -0.75, -0.5, -1, 2, 4, 2, 1.75, 18.25, 0, -0.1),
    leftWing: P(16, 22, 0, 0, 0, 8, 5, 0, 0.5, 19, 1),
    rightWing: P(16, 22, -8, 0, 0, 8, 5, 0, -0.5, 19, 1),
  };
  parts.leftWing.mirror = true;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const flap = Math.sin(a.age * 0.9) * 0.7;
      q.leftWing.rz = 0.35 + flap; q.rightWing.rz = -0.35 - flap;
      q.leftWing.ry = 0.3; q.rightWing.ry = -0.3;
      q.rightArm.rx = Math.sin(a.age * 0.5) * 0.2;
      q.leftArm.rx = -Math.sin(a.age * 0.5) * 0.2;
    },
  };
}

// ---------------------------------------------------------------- Llama (1.11)
// Converted directly from bedrock-samples llama.geo.json (128x64, verified
// against the 26.3 entity/llama/llama_{brown,creamy,gray,white}.png
// islands). Chest/carpet bones are skipped (no chest feature this rung).
// The tall body lays flat with rx=+PI/2 (turtle/bear precedent).
export function llama() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(128, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const head = new Part(128, 64);
  head.tex(0, 0).box(-2, -14, -10, 4, 4, 9).tex(0, 14).box(-4, -16, -6, 8, 18, 6)
    .tex(17, 0).box(-4, -19, -4, 3, 3, 2).tex(17, 0).box(1, -19, -4, 3, 3, 2);
  head.pivot(0, 7, -6);
  const parts = {
    head,
    body: P(29, 0, -6, -10, -7, 12, 18, 10, 0, 5, 2),
    leg0: P(29, 29, -2, 0, -2, 4, 14, 4, -3.5, 10, 6),
    leg1: P(29, 29, -2, 0, -2, 4, 14, 4, 3.5, 10, 6),
    leg2: P(29, 29, -2, 0, -2, 4, 14, 4, -3.5, 10, -5),
    leg3: P(29, 29, -2, 0, -2, 4, 14, 4, 3.5, 10, -5),
  };
  parts.body.rx = PI / 2;
  return {
    parts, roots: Object.values(parts),
    animate: (m, a) => {
      const q = m.parts;
      q.body.rx = PI / 2;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.leg0.rx = cos(a.ls * 0.6662) * 1.0 * w;
      q.leg3.rx = cos(a.ls * 0.6662) * 1.0 * w;
      q.leg1.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      q.leg2.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
    },
  };
}

// ---------------------------------------------------------------- Parrot (1.12)
// Converted directly from the 26.3 jar's ParrotModel.class (decoded with a
// minimal class-file parser in-session: exact texOffs/box pivots/rots below).
// Hierarchy: beaks + head2 ride the head (vanilla children); the flat
// undertail-covert plane (dx=0 at tex 2,18) rides the tail. Variants share
// one geometry; the renderer picks 1 of 5 jar skins (red_blue/blue/green/
// yellow_blue/grey). Dance/sit poses approximate setupAnim magnitudes
// (+/-0.3491 head/body sway, wings out +/-1.35) — photo-verified.
export function parrot() {
  const P = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(32, 32).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const body = P(2, 8, -1.5, 0, -1.5, 3, 6, 3, 0, 16.5, -3);
  body.rx = 0.4937;
  const tail = P(22, 1, -1.5, -1, 0, 3, 4, 1, 0, 21.07, 1.16);
  tail.rx = 1.015;
  const feather = P(2, 18, 0, -4, -2, 0, 5, 4, 0, -2.15, 0.15);
  feather.rx = -0.2214;
  tail.add(feather);
  const wingL = P(19, 8, -0.5, 0, -1.5, 1, 5, 3, 1.5, 16.94, -2.76);
  wingL.rx = -0.6981; wingL.ry = -PI;
  const wingR = P(19, 8, -0.5, 0, -1.5, 1, 5, 3, -1.5, 16.94, -2.76);
  wingR.rx = -0.6981; wingR.ry = -PI;
  const head = P(2, 2, -1, -1.5, -1, 2, 3, 2, 0, 15.69, -2.76);
  const head2 = P(10, 0, -1, -0.5, -2, 2, 1, 4, 0, -2, -1);
  const beak1 = P(11, 7, -0.5, -1, -0.5, 1, 2, 1, 0, -0.5, -1.5);
  const beak2 = P(16, 7, -0.5, 0, -0.5, 1, 2, 1, 0, -1.75, -2.45);
  head.add(head2); head.add(beak1); head.add(beak2);
  const legL = P(14, 18, -0.5, 0, -0.5, 1, 2, 1, 1, 22, -1.05);
  legL.rx = -0.0299;
  const legR = P(14, 18, -0.5, 0, -0.5, 1, 2, 1, -1, 22, -1.05);
  legR.rx = -0.0299;
  const parts = { body, tail, feather, wingL, wingR, head, head2, beak1, beak2, legL, legR };
  return {
    parts, roots: [body, tail, wingL, wingR, head, legL, legR],
    animate: (m, a) => {
      const q = m.parts;
      q.body.rx = 0.4937; q.body.ry = 0;
      q.tail.rx = 1.015; q.tail.ry = 0;
      const flying = !a.onGround && !a.sitting;
      if (a.dancing) {
        const w = Math.sin(a.age * 0.9);
        q.wingL.rz = 1.35 + 0.349 * w; q.wingR.rz = -1.35 - 0.349 * w;
        q.wingL.rx = -0.6981; q.wingR.rx = -0.6981;
        q.body.ry = 0.349 * Math.sin(a.age * 0.45);
        q.head.rx = -0.35 + 0.2 * w; q.head.ry = (a.yaw * PI / 180) + 0.3 * Math.sin(a.age * 0.6);
        q.tail.ry = 0.3 * Math.sin(a.age * 0.7);
      } else if (a.sitting) {
        q.wingL.rz = -1.2; q.wingR.rz = 1.2;
        q.wingL.rx = -0.2; q.wingR.rx = -0.2;
        q.body.rx = 0.15;
        q.head.rx = a.pitch * PI / 180 * 0.5; q.head.ry = a.yaw * PI / 180;
        q.tail.ry = 0;
      } else if (flying) {
        const flap = Math.sin(a.age * 1.4) * 0.7;
        q.wingL.rz = flap; q.wingR.rz = -flap;
        q.wingL.rx = -0.6981; q.wingR.rx = -0.6981;
        q.head.rx = a.pitch * PI / 180 * 0.5; q.head.ry = a.yaw * PI / 180;
        q.tail.ry = Math.sin(a.age * 0.3) * 0.15;
      } else {
        q.wingL.rz = 0; q.wingR.rz = 0;
        q.wingL.rx = -0.6981; q.wingR.rx = -0.6981;
        q.head.rx = a.pitch * PI / 180 * 0.5; q.head.ry = a.yaw * PI / 180;
        q.tail.ry = Math.sin(a.age * 0.3) * 0.15;
      }
    },
  };
}

export function ironGolem() {
  const p = J('ironGolem', ['head', 'body', 'rightArm', 'leftArm', 'leftLeg', 'rightLeg']);
  const tri = (x, y) => (abs(x % y - y * 0.5) - y * 0.25) / (y * 0.25);
  return {
    parts: p, roots: [p.head, p.body, p.rightArm, p.leftArm, p.leftLeg, p.rightLeg],
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      q.leftLeg.rx = -1.5 * tri(a.ls, 13) * a.lsa;
      q.rightLeg.rx = 1.5 * tri(a.ls, 13) * a.lsa;
      q.leftLeg.ry = 0; q.rightLeg.ry = 0;
      if (a.attackTimer > 0) {
        q.rightArm.rx = -2 + 1.5 * tri(a.attackTimer - a.partial, 10);
        q.leftArm.rx = -2 + 1.5 * tri(a.attackTimer - a.partial, 10);
      } else {
        q.rightArm.rx = (-0.2 + 1.5 * tri(a.ls, 13)) * a.lsa;
        q.leftArm.rx = (-0.2 - 1.5 * tri(a.ls, 13)) * a.lsa;
      }
    },
  };
}

export function snowman() {
  const p = J('snowman', ['body', 'bottomBody', 'head', 'rightHand', 'leftHand']);
  return {
    parts: p, roots: [p.body, p.bottomBody, p.head, p.rightHand, p.leftHand],
    animate: (m, a) => {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      q.body.ry = a.yaw * PI / 180 * 0.25;
      const f = sin(q.body.ry), f1 = cos(q.body.ry);
      q.rightHand.rz = 1; q.leftHand.rz = -1;
      q.rightHand.ry = 0 + q.body.ry; q.leftHand.ry = PI + q.body.ry;
      q.rightHand.px = f1 * 5; q.rightHand.pz = -f * 5;
      q.leftHand.px = -f1 * 5; q.leftHand.pz = f * 5;
    },
  };
}

export function wither() {
  const p = J('wither', ['upper', 'heads']);
  const [shoulders, spine, tail] = p.upper;
  const [head1, head2, head3] = p.heads;
  Object.assign(p, { shoulders, spine, tail, head1, head2, head3 });
  return {
    parts: p, roots: [shoulders, spine, tail, head1, head2, head3], modelScale: 2,
    animate: (m, a) => {
      const q = m.parts;
      const f = cos(a.age * 0.1);
      q.spine.rx = (0.065 + 0.05 * f) * PI;
      q.tail.px = -2; q.tail.py = 6.9 + cos(q.spine.rx) * 10; q.tail.pz = -0.5 + sin(q.spine.rx) * 10;
      q.tail.rx = (0.265 + 0.1 * f) * PI;
      q.head1.ry = a.yaw * PI / 180; q.head1.rx = a.pitch * PI / 180;
    },
  };
}

export function armorStand() {
  const p = J('armorStand', ['head', null, 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg', 'rightSide', 'leftSide', 'waist', 'base']);
  return {
    parts: p, roots: Object.values(p),
    animate: (m, a) => {
      const q = m.parts;
      const r = a.poses || {};
      const D = PI / 180;
      const set = (part, v, d) => { const x = v || d; part.rx = x[0] * D; part.ry = x[1] * D; part.rz = x[2] * D; };
      set(q.head, r.head, [0, 0, 0]); set(q.body, r.body, [0, 0, 0]);
      set(q.leftArm, r.leftArm, [-10, 0, -10]); set(q.rightArm, r.rightArm, [-15, 0, 10]);
      set(q.leftLeg, r.leftLeg, [-1, 0, -1]); set(q.rightLeg, r.rightLeg, [1, 0, 1]);
      q.rightSide.rx = q.leftSide.rx = q.waist.rx = q.body.rx; q.rightSide.ry = q.leftSide.ry = q.waist.ry = q.body.ry; q.rightSide.rz = q.leftSide.rz = q.waist.rz = q.body.rz;
      q.base.rx = 0; q.base.ry = 0; q.base.rz = 0;
      q.leftArm.visible = q.rightArm.visible = !!a.showArms;
      q.base.visible = !a.noBasePlate;
    },
  };
}

// ---------------------------------------------------------------- Vehicles

// ModelBoat (1.8): five sides
export function boat() {
  const p = J('boat', ['sides']);
  return { parts: {}, roots: p.sides.filter(Boolean), animate() {} };
}

// 26.3 ModelBoat with chest: jar models boat_<wood> and chest_boat_<wood>.
// Fields: sides (hull + chest parts), paddles, waterPatch (not drawn, as in boat()).
// Returns native=false and the 1.8 model when the jar model is absent.
export function boat263(wood = 'oak', chest = false) {
  const name = (chest ? 'chest_boat_' : 'boat_') + wood;
  try {
    const p = J(name, ['sides', 'paddles', 'waterPatch']);
    const roots = [...(p.sides || []), ...(p.paddles || [])].filter(Boolean);
    if (!roots.length) throw new Error('empty ' + name);
    return { parts: p, roots, native: true, name, animate() {} };
  } catch {
    return { ...boat(), native: false, name: 'boat' };
  }
}

export function minecart() {
  const p = J('minecart', ['sides']);
  // RenderMinecart renders with ageInTicks -0.1 and ModelMinecart.render sets sideModels[5].rotationPointY = 4 - that:
  // the floor sits 0.1 above the bottom plate instead of z-fighting with it.
  // The 26.3 extracted model has only five sides (left/bottom/back/front/right), so guard the old 6th part.
  if (Array.isArray(p.sides) && p.sides[5]) p.sides[5].py = 4.1;
  return { parts: {}, roots: p.sides.filter(Boolean), animate() {} };
}

// Armor model: ModelBiped inflated by 0.5 (leggings) or 1 (the other pieces)
export function armorModel(inflate) {
  return biped(inflate < 0.75 ? 'armorInner' : 'armorOuter');
}

// ModelDragon (256x256 texture). The neck and tail reuse one spine segment many times, so this returns factories;
// RenderDragon posing lives in the entity renderer.
export function dragonParts() {
  const names = ['head', 'spine', 'jaw', 'body', 'rearLeg', 'frontLeg', 'rearLegTip', 'frontLegTip', 'rearFoot', 'frontFoot', 'wing', 'wingTip'];
  const p = J('dragon', names);
  const spine = () => J('dragon', names).spine;
  const limbs = () => {
    const q = J('dragon', names);
    return { wing: q.wing, wingTip: q.wingTip, frontLeg: q.frontLeg, frontLegTip: q.frontLegTip, frontFoot: q.frontFoot, rearLeg: q.rearLeg, rearLegTip: q.rearLegTip, rearFoot: q.rearFoot };
  };
  return { head: p.head, jaw: p.jaw, body: p.body, spine, limbs };
}

// Block entity and small entity models, by jar model name and field names
export function blockModel(name, names) { return J(name, names); }
