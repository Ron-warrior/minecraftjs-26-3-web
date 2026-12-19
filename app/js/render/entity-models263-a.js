// entity-models263-a.js — 26.3 render models (group A), built from the
// extracted jar geometry in assets/bundles/entity-models.json. Every export
// returns { parts, roots, animate(m, a) } using the same animation arguments
// as entity-models.js (ls, lsa, age, yaw, pitch, swing, ...).
import { J, hasJarModel, guardian } from './entity-models.js';
import { Part } from './boxmodel.js';

const PI = Math.PI;
const D2R = PI / 180;
const cos = Math.cos, sin = Math.sin, abs = Math.abs;

function args(a) {
  return {
    ls: a && a.ls || 0, lsa: a && a.lsa || 0, age: a && a.age || 0,
    yaw: a && a.yaw || 0, pitch: a && a.pitch || 0,
  };
}

// Build from the jar when its geometry is present; otherwise return a simple
// box model so the mob still renders with its real 26.3 texture.
function safe(name, build, fallback) {
  if (hasJarModel(name)) {
    try { return build(); } catch (e) { /* fall through to the box model */ }
  }
  return fallback();
}

// ---- simple box fallbacks (only used if the jar geometry is absent) --------
function part(u, v, x, y, z, dx, dy, dz, px, py, pz) {
  return new Part(64, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
}

function fallbackBiped() {
  const parts = {
    head: part(0, 0, -4, -8, -4, 8, 8, 8, 0, 0, 0),
    body: part(16, 16, -4, 0, -2, 8, 12, 4, 0, 0, 0),
    rightArm: part(40, 16, -4, -2, -2, 4, 12, 4, -5, 2, 0),
    leftArm: part(40, 16, 0, -2, -2, 4, 12, 4, 5, 2, 0),
    rightLeg: part(0, 16, -2, 0, -2, 4, 12, 4, -2, 12, 0),
    leftLeg: part(0, 16, -2, 0, -2, 4, 12, 4, 2, 12, 0),
  };
  return {
    parts, roots: Object.values(parts),
    animate(m, a) {
      const q = m.parts, A = args(a);
      q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
      q.rightLeg.rx = cos(A.ls * 0.6662) * 1.4 * A.lsa;
      q.leftLeg.rx = cos(A.ls * 0.6662 + PI) * 1.4 * A.lsa;
      q.rightArm.rx = cos(A.ls * 0.6662 + PI) * 0.8 * A.lsa;
      q.leftArm.rx = cos(A.ls * 0.6662) * 0.8 * A.lsa;
    },
  };
}

function fallbackQuadruped() {
  const parts = {
    head: part(0, 0, -4, -4, -6, 8, 8, 8, 0, 12, -8),
    body: part(28, 8, -5, 0, -8, 10, 8, 16, 0, 12, 0),
    rightFrontLeg: part(0, 24, -2, 0, -2, 4, 10, 4, -3, 16, -5),
    leftFrontLeg: part(0, 24, -2, 0, -2, 4, 10, 4, 3, 16, -5),
    rightHindLeg: part(0, 24, -2, 0, -2, 4, 10, 4, -3, 16, 5),
    leftHindLeg: part(0, 24, -2, 0, -2, 4, 10, 4, 3, 16, 5),
    tail: part(20, 0, -1, -1, 0, 2, 2, 8, 0, 10, 8),
  };
  parts.rightFrontLeg.visible = parts.leftFrontLeg.visible = true;
  return {
    parts, roots: Object.values(parts),
    animate(m, a) {
      const q = m.parts, A = args(a);
      q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
      q.rightFrontLeg.rx = cos(A.ls * 0.6662) * 1.4 * A.lsa;
      q.leftFrontLeg.rx = cos(A.ls * 0.6662 + PI) * 1.4 * A.lsa;
      q.rightHindLeg.rx = cos(A.ls * 0.6662 + PI) * 1.4 * A.lsa;
      q.leftHindLeg.rx = cos(A.ls * 0.6662) * 1.4 * A.lsa;
      q.tail.ry = sin(A.age * 0.2) * 0.25;
    },
  };
}

function fallbackSmall() {
  const parts = {
    body: part(0, 0, -3, -3, -4, 6, 6, 8, 0, 10, 0),
    head: part(0, 14, -3, -3, -6, 6, 5, 5, 0, 9, -4),
    leftWing: part(24, 0, 0, -1, 0, 8, 1, 6, 2, 8, 1),
    rightWing: part(24, 0, -8, -1, 0, 8, 1, 6, -2, 8, 1),
  };
  return {
    parts, roots: Object.values(parts),
    animate(m, a) {
      const q = m.parts, A = args(a);
      q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
      q.leftWing.rz = sin(A.age * 0.7) * 0.4;
      q.rightWing.rz = -sin(A.age * 0.7) * 0.4;
    },
  };
}

function walkLegs(q, A, legs) {
  const m = A.lsa || 0;
  for (const [part, phase] of legs) {
    if (part) part.rx = cos(A.ls * 0.6662 + phase) * 1.4 * m;
  }
}

// ---------------------------------------------------------------- Allay
export function allay() {
  return safe('allay', () => {
    // fields: [dummy root, actual root, head, body, right/left arm, right/left wing]
    const p = J('allay', [null, 'root', 'head', 'body', 'rightArm', 'leftArm', 'rightWing', 'leftWing']);
    const baseY = p.root.py;
    return {
      parts: p, roots: [p.root],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.root.py = baseY + sin(A.age * 0.09) * 0.55;
        const flap = sin(A.age * 0.65);
        q.rightWing.rz = 0.25 + flap * 0.45;
        q.leftWing.rz = -0.25 - flap * 0.45;
        q.rightArm.rx = sin(A.age * 0.12) * 0.12;
        q.leftArm.rx = -sin(A.age * 0.12) * 0.12;
        q.body.rx = A.pitch * D2R * 0.25;
      },
    };
  }, fallbackSmall);
}

// ---------------------------------------------------------------- Armadillo
export function armadillo() {
  return safe('armadillo', () => {
    // fields: [root, body, head, tail, right hind, left hind, right front, left front, cube, ...]
    const p = J('armadillo', [null, 'body', 'head', 'tail', 'rightHindLeg', 'leftHindLeg',
      'rightFrontLeg', 'leftFrontLeg', 'cube', null, null, null, null, null]);
    return {
      parts: p,
      roots: [p.body, p.rightFrontLeg, p.rightHindLeg, p.leftHindLeg, p.leftFrontLeg, p.cube],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        walkLegs(q, A, [[q.rightFrontLeg, PI], [q.leftFrontLeg, 0], [q.rightHindLeg, 0], [q.leftHindLeg, PI]]);
        q.tail.ry = sin(A.age * 0.16) * 0.25;
        q.body.py = 21 + abs(sin(A.ls * 0.6662)) * 0.35 * A.lsa;
        q.cube.visible = true;
      },
    };
  }, fallbackQuadruped);
}

// ---------------------------------------------------------------- Axolotl
export function axolotl() {
  return safe('axolotl', () => {
    // fields: [body, head, tail, right front, left front, right hind, left hind, top/left/right gills]
    const p = J('axolotl', ['body', 'head', 'tail', 'rightFrontLeg', 'leftFrontLeg',
      'rightHindLeg', 'leftHindLeg', 'topGills', 'leftGills', 'rightGills']);
    return {
      parts: p, roots: [p.body],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.body.py = 19.5 + sin(A.age * 0.12) * 0.25;
        q.tail.ry = sin(A.age * 0.18) * 0.35;
        const wig = sin(A.age * 0.25) * 0.15;
        q.topGills.rx = wig; q.leftGills.rz = wig; q.rightGills.rz = -wig;
        walkLegs(q, A, [[q.rightFrontLeg, PI], [q.leftFrontLeg, 0], [q.rightHindLeg, 0], [q.leftHindLeg, PI]]);
      },
    };
  }, fallbackQuadruped);
}

// ---------------------------------------------------------------- Bee
export function bee() {
  return safe('bee', () => {
    // fields: [root, body, right wing, left wing, front/middle/back legs, stinger, left/right antenna]
    const p = J('bee', ['root', 'body', 'rightWing', 'leftWing', 'frontLegs',
      'middleLegs', 'backLegs', 'stinger', 'leftAntenna', 'rightAntenna']);
    const baseY = p.root.py;
    return {
      parts: p, roots: [p.root],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.root.py = baseY + sin(A.age * 0.12) * 0.5;
        const flap = sin(A.age * 1.0);
        q.rightWing.ry = 0.26 + flap * 0.45;
        q.leftWing.ry = -0.26 - flap * 0.45;
        q.rightWing.rz = flap * 0.18;
        q.leftWing.rz = -flap * 0.18;
        const kick = sin(A.age * 0.35) * 0.1;
        q.frontLegs.rx = kick; q.middleLegs.rx = -kick; q.backLegs.rx = kick;
        q.leftAntenna.rx = sin(A.age * 0.27) * 0.1;
        q.rightAntenna.rx = -sin(A.age * 0.27) * 0.1;
        q.body.rx = A.pitch * D2R * 0.35;
      },
    };
  }, fallbackSmall);
}

// ---------------------------------------------------------------- Bogged
export function bogged() {
  return safe('bogged', () => {
    // fields: [head, hat, body, right arm, left arm, right leg, left leg]
    const p = J('bogged', ['head', 'hat', 'body', 'rightArm', 'leftArm', 'rightLeg', 'leftLeg']);
    return {
      parts: p, roots: [p.head, p.body, p.rightArm, p.leftArm, p.rightLeg, p.leftLeg],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.hat.ry = q.head.ry; q.hat.rx = q.head.rx;
        walkLegs(q, A, [[q.rightLeg, PI], [q.leftLeg, 0]]);
        const swing = a && a.swing > -9990 ? a.swing : 0;
        if (a && a.aimedBow) {
          q.rightArm.rx = -PI / 2 + q.head.rx;
          q.leftArm.rx = -PI / 2 + q.head.rx;
          q.rightArm.ry = -0.1 + q.head.ry;
          q.leftArm.ry = 0.1 + q.head.ry;
        } else {
          q.rightArm.rx = cos(A.ls * 0.6662 + PI) * 1.0 * A.lsa - swing * PI * 0.5;
          q.leftArm.rx = cos(A.ls * 0.6662) * 1.0 * A.lsa;
          q.rightArm.ry = 0; q.leftArm.ry = 0;
        }
        q.rightArm.rz = cos(A.age * 0.09) * 0.05 + 0.05;
        q.leftArm.rz = -cos(A.age * 0.09) * 0.05 - 0.05;
      },
    };
  }, fallbackBiped);
}

// ---------------------------------------------------------------- Breeze
export function breeze() {
  return safe('breeze', () => {
    // fields: [body (with head/eyes/rods), windBody (wind_bottom -> mid -> top)]
    const p = J('breeze', ['body', 'windBody']);
    p.head = p.body.children[0];
    p.rods = p.body.children[1];
    p.eyes = p.head.children[0];
    p.rod2 = p.rods.children[0];
    p.rod3 = p.rods.children[1];
    p.rod1 = p.rods.children[2];
    p.windBottom = p.windBody.children[0];
    p.windMid = p.windBottom.children[0];
    p.windTop = p.windMid.children[0];
    return {
      parts: p, roots: [p.body, p.windBody],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.body.ry = sin(A.age * 0.035) * 0.08;
        q.body.py = sin(A.age * 0.1) * 0.35;
        q.rods.ry = A.age * 0.12;
        q.rod1.ry = sin(A.age * 0.15) * 0.2;
        q.rod2.ry = sin(A.age * 0.15 + 2.1) * 0.2;
        q.rod3.ry = sin(A.age * 0.15 + 4.2) * 0.2;
        q.windBody.py = sin(A.age * 0.09 + 1) * 0.5;
        q.windMid.ry = sin(A.age * 0.08) * 0.25;
        q.windTop.ry = sin(A.age * 0.08 + 1.3) * 0.35;
        q.windTop.rx = sin(A.age * 0.07) * 0.18;
      },
    };
  }, fallbackBiped);
}

// ---------------------------------------------------------------- Camel / Camel Husk
function buildCamel() {
  // fields: [root, right front, right hind, left hind, body, left front, head,
  //          hump, saddle, tail, bridle, right ear, reins, left ear]
  const p = J('camel', [null, 'rightFrontLeg', 'rightHindLeg', 'leftHindLeg', 'body',
    'leftFrontLeg', 'head', 'hump', 'saddle', 'tail', 'bridle', 'rightEar', 'reins', 'leftEar']);
  const baseBodyY = p.body.py;
  return {
    parts: p,
    roots: [p.rightFrontLeg, p.rightHindLeg, p.leftHindLeg, p.body, p.leftFrontLeg],
    animate(m, a) {
      const q = m.parts, A = args(a);
      q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
      q.rightEar.ry = q.head.ry; q.leftEar.ry = q.head.ry;
      q.bridle.ry = q.head.ry; q.bridle.rx = q.head.rx;
      q.reins.ry = q.head.ry; q.reins.rx = q.head.rx;
      walkLegs(q, A, [[q.rightFrontLeg, PI], [q.leftFrontLeg, 0], [q.rightHindLeg, 0], [q.leftHindLeg, PI]]);
      q.body.py = baseBodyY + abs(sin(A.ls * 0.6662)) * 0.4 * A.lsa;
      q.tail.ry = sin(A.age * 0.16) * 0.3;
      const saddled = !!(a && a.saddled);
      q.saddle.visible = saddled; q.bridle.visible = saddled; q.reins.visible = saddled;
    },
  };
}

export function camel() { return safe('camel', buildCamel, fallbackQuadruped); }
export function camelHusk() { return safe('camel', buildCamel, fallbackQuadruped); }

// ---------------------------------------------------------------- Cat
export function cat() {
  return safe('cat', () => {
    // fields: [left hind, right hind, left front, right front, tail1, tail2, head, body]
    const p = J('cat', ['leftHindLeg', 'rightHindLeg', 'leftFrontLeg', 'rightFrontLeg',
      'tail1', 'tail2', 'head', 'body']);
    return {
      parts: p, roots: Object.values(p),
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.body.rx = PI / 2 + A.pitch * D2R * 0.12;
        walkLegs(q, A, [[q.rightFrontLeg, PI], [q.leftFrontLeg, 0], [q.rightHindLeg, 0], [q.leftHindLeg, PI]]);
        const sit = !!(a && a.sitting);
        q.tail1.rx = (sit ? 0.4 : 0.9) + sin(A.age * 0.14) * 0.14;
        q.tail2.ry = sin(A.age * 0.21) * 0.35;
        q.tail2.rx = sin(A.age * 0.17) * 0.12;
        if (sit) {
          q.rightHindLeg.rx = -0.9; q.leftHindLeg.rx = -0.9;
          q.body.py = 13.5;
        } else {
          q.body.py = 12;
        }
      },
    };
  }, fallbackQuadruped);
}

// ---------------------------------------------------------------- Copper Golem
export function copperGolem() {
  return safe('copper_golem', () => {
    // fields: [left leg, right leg, body (head/right arm/left arm are children)]
    const p = J('copper_golem', ['leftLeg', 'rightLeg', 'body']);
    p.head = p.body.children[0];
    p.rightArm = p.body.children[1];
    p.leftArm = p.body.children[2];
    return {
      parts: p, roots: [p.leftLeg, p.rightLeg, p.body],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        walkLegs(q, A, [[q.leftLeg, PI], [q.rightLeg, 0]]);
        q.body.ry = sin(A.ls * 0.6662) * 0.08 * A.lsa;
        q.body.py = -5 + abs(sin(A.ls * 0.6662)) * 0.4 * A.lsa;
        const swing = a && a.swing > -9990 ? a.swing : 0;
        q.rightArm.rx = cos(A.ls * 0.6662 + PI) * 1.0 * A.lsa - swing * PI * 0.5;
        q.leftArm.rx = cos(A.ls * 0.6662) * 1.0 * A.lsa;
        q.rightArm.rz = cos(A.age * 0.09) * 0.05;
        q.leftArm.rz = -cos(A.age * 0.09) * 0.05;
      },
    };
  }, fallbackBiped);
}

// ---------------------------------------------------------------- Creaking
export function creaking() {
  return safe('creaking', () => {
    // fields: [root]; root -> upperBody (head, right arm, left arm, body), leftLeg, rightLeg
    const j = J('creaking', ['root']);
    const root = j.root;
    const upperBody = root.children[0];
    const parts = {
      root, upperBody,
      head: upperBody.children[0],
      rightArm: upperBody.children[1],
      leftArm: upperBody.children[2],
      body: upperBody.children[3],
      leftLeg: root.children[1],
      rightLeg: root.children[2],
    };
    return {
      parts, roots: [root],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.upperBody.ry = sin(A.age * 0.045) * 0.045;
        q.upperBody.rx = sin(A.age * 0.05 + 1) * 0.025;
        q.rightArm.rz = -0.05 + sin(A.age * 0.07) * 0.08;
        q.leftArm.rz = 0.05 - sin(A.age * 0.07) * 0.08;
        q.rightArm.rx = cos(A.ls * 0.6662 + PI) * 0.8 * A.lsa;
        q.leftArm.rx = cos(A.ls * 0.6662) * 0.8 * A.lsa;
        walkLegs(q, A, [[q.leftLeg, PI], [q.rightLeg, 0]]);
      },
    };
  }, fallbackBiped);
}

// ---------------------------------------------------------------- Elder Guardian
export function elderGuardian() {
  if (hasJarModel('guardian')) {
    try { return guardian(); } catch (e) { /* fall through */ }
  }
  return fallbackQuadruped();
}

// ---------------------------------------------------------------- Fox
export function fox() {
  return safe('fox', () => {
    // fields: [head, left ear, right ear, nose, body, right hind, left hind,
    //          right front, left front, tail]
    const p = J('fox', ['head', 'leftEar', 'rightEar', 'nose', 'body',
      'rightHindLeg', 'leftHindLeg', 'rightFrontLeg', 'leftFrontLeg', 'tail']);
    return {
      parts: p,
      roots: [p.head, p.body, p.rightFrontLeg, p.rightHindLeg, p.leftHindLeg, p.leftFrontLeg],
      animate(m, a) {
        const q = m.parts, A = args(a);
        q.head.ry = A.yaw * D2R; q.head.rx = A.pitch * D2R;
        q.nose.ry = q.head.ry; q.nose.rx = q.head.rx;
        q.leftEar.ry = q.head.ry; q.rightEar.ry = q.head.ry;
        walkLegs(q, A, [[q.rightFrontLeg, PI], [q.leftFrontLeg, 0], [q.rightHindLeg, 0], [q.leftHindLeg, PI]]);
        q.tail.rx = -0.052 + sin(A.age * 0.14) * 0.12;
        q.tail.ry = sin(A.age * 0.11) * 0.3;
        q.body.py = 16 + abs(sin(A.ls * 0.6662)) * 0.3 * A.lsa;
      },
    };
  }, fallbackQuadruped);
}
