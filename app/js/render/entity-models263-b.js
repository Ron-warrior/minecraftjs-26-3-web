// 26.3 entity models, group B: frog, happy ghast, glow squid, goat, hoglin,
// illusioner, mule, nautilus, panda, parched, piglin, piglin brute, pillager.
// Geometry comes from the extracted 26.3 jar models (entity-models.json);
// the animations are compact walk/idle poses matching the vanilla models.
import { J, hasJarModel } from './entity-models.js';
import { Part } from './boxmodel.js';

const PI = Math.PI;
const cos = Math.cos, sin = Math.sin;

// ---------------------------------------------------------------- fallbacks
// Used only when the asset bundle has no extracted geometry for a model.
// Boxes use the standard biped/quadruped UV islands of the 26.3 textures.
function fallbackBiped() {
  const part = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(64, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    head: part(0, 0, -4, -8, -4, 8, 8, 8, 0, 0, 0),
    body: part(16, 16, -4, 0, -2, 8, 12, 4, 0, 0, 0),
    right_arm: part(40, 16, -3, -2, -2, 4, 12, 4, -5, 2, 0),
    left_arm: part(40, 16, -1, -2, -2, 4, 12, 4, 5, 2, 0),
    right_leg: part(0, 16, -2, 0, -2, 4, 12, 4, -2, 12, 0),
    left_leg: part(0, 16, -2, 0, -2, 4, 12, 4, 2, 12, 0),
  };
  return {
    parts, roots: Object.values(parts),
    animate(m, a) {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.right_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
      q.left_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
      q.right_arm.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      q.left_arm.rx = cos(a.ls * 0.6662) * 1.0 * w;
    },
  };
}

function fallbackQuadruped() {
  const part = (u, v, x, y, z, dx, dy, dz, px, py, pz) =>
    new Part(64, 64).tex(u, v).box(x, y, z, dx, dy, dz).pivot(px, py, pz);
  const parts = {
    head: part(0, 0, -4, -8, -6, 8, 8, 8, 0, 12, -8),
    body: part(16, 16, -5, -5, -8, 10, 10, 16, 0, 16, 0),
    right_front_leg: part(0, 16, -2, 0, -2, 4, 12, 4, -3, 16, -6),
    left_front_leg: part(0, 16, -2, 0, -2, 4, 12, 4, 3, 16, -6),
    right_hind_leg: part(0, 16, -2, 0, -2, 4, 12, 4, -3, 16, 6),
    left_hind_leg: part(0, 16, -2, 0, -2, 4, 12, 4, 3, 16, 6),
  };
  parts.body.rx = PI / 2;
  return {
    parts, roots: Object.values(parts),
    animate(m, a) {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180; q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.right_front_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
      q.left_front_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
      q.right_hind_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
      q.left_hind_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
    },
  };
}

function fallbackBox(w, h, d, tentacles = 0) {
  const mw = w * 16, mh = h * 16, md = d * 16;
  const body = new Part(64, 64).tex(0, 0).box(-mw / 2, 0, -md / 2, mw, mh, md);
  const parts = { body, head: body };
  if (tentacles) {
    parts.tentacles = [];
    for (let i = 0; i < tentacles; i++) {
      const t = new Part(64, 64).tex(0, 0).box(-1, -8, -1, 2, 8, 2);
      t.px = cos(i / tentacles * PI * 2) * mw * 0.3;
      t.py = 1; t.pz = sin(i / tentacles * PI * 2) * md * 0.3;
      body.add(t); parts.tentacles.push(t);
    }
  }
  return {
    parts, roots: tentacles ? [body, ...parts.tentacles] : [body],
    animate(m, a) {
      if (m.parts.tentacles) for (let i = 0; i < m.parts.tentacles.length; i++)
        m.parts.tentacles[i].rx = sin(a.age * 0.2 + i) * 0.3;
    },
  };
}

// ---------------------------------------------------------------- frog
export function frog() {
  if (!hasJarModel('frog')) return fallbackQuadruped();
  const p = J('frog', ['root', 'base', 'left_leg', 'right_leg', 'body', 'left_foot', 'right_foot',
    'head', 'right_arm', 'tongue', 'left_arm', 'croaking_body', 'eyes', 'right_eye', 'left_eye',
    'right_hand', 'left_hand']);
  p.tongue.visible = false;
  return {
    parts: p, roots: [p.root],
    animate(m, a) {
      const q = m.parts;
      const w = a.lsa || 0;
      q.left_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.right_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.left_foot.rx = 0; q.right_foot.rx = 0;
      q.body.py = -2 + sin(a.age * 0.1) * 0.15;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180;
      q.left_arm.rz = sin(a.age * 0.1) * 0.04;
      q.right_arm.rz = -sin(a.age * 0.1) * 0.04;
    },
  };
}

// ---------------------------------------------------------------- happy ghast
export function happyGhast() {
  if (!hasJarModel('happy_ghast')) return fallbackBox(4, 4, 4, 9);
  const p = J('happy_ghast', ['body']);
  const tentacles = p.body.children;
  p.tentacles = tentacles;
  return {
    parts: p, roots: [p.body], modelScale: 4.5, happyGhast: true,
    animate(m, a) {
      const q = m.parts;
      q.body.py = 16 + sin(a.age * 0.08) * 0.6;
      q.body.ry = sin(a.age * 0.05) * 0.04;
      for (let i = 0; i < q.tentacles.length; i++)
        q.tentacles[i].rx = 0.2 * sin(a.age * 0.3 + i) + 0.4;
    },
  };
}

// ---------------------------------------------------------------- glow squid
export function glowSquid() {
  if (!hasJarModel('glowSquid')) return fallbackBox(0.8, 0.8, 0.8, 8);
  const p = J('glowSquid', ['body', 'tentacles']);
  return {
    parts: p, roots: [p.body, ...p.tentacles],
    animate(m, a) {
      const q = m.parts;
      const angle = a.tentacleAngle !== undefined ? a.tentacleAngle : (sin(a.age * 0.2) + 1) * 0.3;
      for (const t of q.tentacles) t.rx = angle;
      q.body.py = 8 + sin(a.age * 0.08) * 0.4;
      q.body.ry = sin(a.age * 0.05) * 0.08;
    },
  };
}

// ---------------------------------------------------------------- goat
export function goat() {
  if (!hasJarModel('goat')) return fallbackQuadruped();
  const p = J('goat', ['head', 'body', 'right_hind_leg', 'left_hind_leg', 'right_front_leg',
    'left_front_leg', 'left_horn', 'right_horn', 'nose']);
  return {
    parts: p,
    roots: [p.head, p.body, p.right_front_leg, p.left_front_leg, p.right_hind_leg, p.left_hind_leg],
    animate(m, a) {
      const q = m.parts;
      const w = a.lsa || 0;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180 + (a.ramming ? 0.4 : 0);
      q.right_front_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.left_front_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.right_hind_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.left_hind_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.body.rx = sin(a.age * 0.08) * 0.015;
      const ear = sin(a.age * 0.12) * 0.04;
      q.left_horn.rz = ear; q.right_horn.rz = -ear;
    },
  };
}

// ---------------------------------------------------------------- hoglin
export function hoglin() {
  if (!hasJarModel('hoglin')) return fallbackQuadruped();
  const p = J('hoglin', ['head', 'right_ear', 'left_ear', 'body', 'right_front_leg', 'left_front_leg',
    'right_hind_leg', 'left_hind_leg', 'mane']);
  return {
    parts: p,
    roots: [p.head, p.body, p.right_front_leg, p.left_front_leg, p.right_hind_leg, p.left_hind_leg],
    animate(m, a) {
      const q = m.parts;
      const w = a.lsa || 0;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = 0.87266463 + a.pitch * PI / 180;
      q.right_front_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.left_front_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.right_hind_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.left_hind_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.body.rx = sin(a.age * 0.07) * 0.015;
      q.right_ear.rz = -0.6981317 + sin(a.age * 0.1) * 0.05;
      q.left_ear.rz = 0.6981317 - sin(a.age * 0.1) * 0.05;
    },
  };
}

// ---------------------------------------------------------------- illager family (illusioner, pillager)
function buildIllager() {
  if (!hasJarModel('illager')) return fallbackBiped();
  const p = J('illager', ['head', 'hat', 'body', 'arms', 'left_leg', 'right_leg', 'head_extra',
    'right_arm', 'left_arm']);
  // The crossed-arms mesh is hidden for illusioners/pillagers; they use the
  // normal pair of arms (the same rest pose as the existing illager model).
  p.arms.visible = false;
  return {
    parts: p,
    roots: [p.head, p.body, p.right_arm, p.left_arm, p.left_leg, p.right_leg],
    animate(m, a) {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.left_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.right_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.left_arm.rx = cos(a.ls * 0.6662) * 1.0 * w;
      q.right_arm.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      q.left_arm.rz = 0; q.right_arm.rz = 0;
      if (a.aimedBow) {
        q.right_arm.rx = -PI / 2 + a.pitch * PI / 180;
        q.left_arm.rx = -PI / 2 + 0.15 + a.pitch * PI / 180;
        q.right_arm.ry = -0.1; q.left_arm.ry = 0.15;
      } else {
        q.right_arm.ry = 0; q.left_arm.ry = 0;
        if (a.swing > -9990) q.right_arm.rx = -PI + a.swing * PI * 0.5;
      }
    },
  };
}

export function illusioner() { return buildIllager(); }
export function pillager() { return buildIllager(); }

// ---------------------------------------------------------------- mule
// 26.3 has no separate mule geometry key: mules use the donkey (long ear)
// model with their own mule.png skin.
export function mule() {
  if (!hasJarModel('donkey')) return fallbackQuadruped();
  const p = J('donkey', ['body', 'head_parts', 'right_hind_leg', 'left_hind_leg', 'right_front_leg',
    'left_front_leg', 'tail', 'saddleParts', 'reinLines', 'left_chest', 'right_chest']);
  p.head = p.head_parts;
  for (const key of ['left_chest', 'right_chest']) if (p[key]) p[key].visible = false;
  return {
    parts: p,
    roots: [p.body, p.head_parts, p.right_hind_leg, p.left_hind_leg, p.right_front_leg, p.left_front_leg],
    animate(m, a) {
      const q = m.parts;
      const w = a.lsa || 0;
      q.head_parts.ry = a.yaw * PI / 180;
      q.head_parts.rx = 0.5235988 + a.pitch * PI / 180;
      q.right_front_leg.rx = cos(a.ls * 0.6662) * 0.8 * w;
      q.left_front_leg.rx = cos(a.ls * 0.6662 + PI) * 0.8 * w;
      q.right_hind_leg.rx = cos(a.ls * 0.6662 + PI) * 0.8 * w;
      q.left_hind_leg.rx = cos(a.ls * 0.6662) * 0.8 * w;
      q.tail.rx = 0.5235988 + sin(a.age * 0.18) * 0.12;
      q.tail.ry = sin(a.age * 0.12) * 0.15;
      const saddled = !!a.saddled;
      for (const s of q.saddleParts) if (s) s.visible = saddled;
      for (const s of q.reinLines) if (s) s.visible = saddled;
    },
  };
}

// ---------------------------------------------------------------- nautilus
export function nautilus() {
  if (!hasJarModel('nautilus')) return fallbackBox(0.875, 0.95, 0.875, 4);
  const p = J('nautilus', ['root']);
  // root(part 1) -> shell, body -> lower/upper/inner mouth
  const shell = p.root.children[0];
  const body = p.root.children[1];
  p.shell = shell; p.body = body;
  p.head = body;
  const mouths = body ? body.children : [];
  return {
    parts: p, roots: [p.root],
    animate(m, a) {
      const q = m.parts;
      if (!q.root) return;
      q.root.py = 29 + sin(a.age * 0.09) * 0.7;
      q.root.rz = sin(a.age * 0.08) * 0.05;
      if (q.body) {
        q.body.ry = a.yaw * PI / 180;
        q.body.rx = a.pitch * PI / 180;
      }
      for (let i = 0; i < mouths.length; i++)
        mouths[i].rx = sin(a.age * 0.15 + i) * 0.06;
    },
  };
}

// ---------------------------------------------------------------- panda
export function panda() {
  if (!hasJarModel('panda')) return fallbackQuadruped();
  const p = J('panda', ['head', 'body', 'right_hind_leg', 'left_hind_leg', 'right_front_leg',
    'left_front_leg']);
  return {
    parts: p,
    roots: [p.head, p.body, p.right_hind_leg, p.left_hind_leg, p.right_front_leg, p.left_front_leg],
    animate(m, a) {
      const q = m.parts;
      const w = a.lsa || 0;
      q.body.rx = PI / 2;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180;
      if (a.sitting) {
        q.right_front_leg.rx = -0.5; q.left_front_leg.rx = -0.5;
        q.right_hind_leg.rx = 1.1; q.left_hind_leg.rx = 1.1;
        q.body.rx = PI / 2 - 0.55;
      } else {
        q.right_front_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
        q.left_front_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
        q.right_hind_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
        q.left_hind_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
      }
    },
  };
}

// ---------------------------------------------------------------- parched
export function parched() {
  if (!hasJarModel('parched')) return fallbackBiped();
  const p = J('parched', ['head', 'hat', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg']);
  return {
    parts: p, roots: [p.head, p.body, p.right_arm, p.left_arm, p.right_leg, p.left_leg],
    animate(m, a) {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.right_leg.rx = cos(a.ls * 0.6662) * 1.2 * w;
      q.left_leg.rx = cos(a.ls * 0.6662 + PI) * 1.2 * w;
      q.right_arm.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      q.left_arm.rx = cos(a.ls * 0.6662) * 1.0 * w;
      if (a.aimedBow) {
        q.right_arm.rx = -PI / 2 + a.pitch * PI / 180;
        q.left_arm.rx = -PI / 2 + 0.15 + a.pitch * PI / 180;
        q.right_arm.ry = -0.1; q.left_arm.ry = 0.15;
      } else {
        q.right_arm.ry = 0; q.left_arm.ry = 0;
        if (a.swing > -9990) q.right_arm.rx = -PI + a.swing * PI * 0.5;
      }
    },
  };
}

// ---------------------------------------------------------------- piglin family
function buildPiglin() {
  if (!hasJarModel('piglin')) return fallbackBiped();
  const p = J('piglin', ['head', 'hat', 'body', 'right_arm', 'left_arm', 'right_leg', 'left_leg',
    'left_sleeve', 'right_sleeve', 'left_pants', 'right_pants', 'jacket', 'right_ear', 'left_ear']);
  return {
    parts: p, roots: [p.head, p.body, p.right_arm, p.left_arm, p.right_leg, p.left_leg],
    animate(m, a) {
      const q = m.parts;
      q.head.ry = a.yaw * PI / 180;
      q.head.rx = a.pitch * PI / 180;
      const w = a.lsa || 0;
      q.right_leg.rx = cos(a.ls * 0.6662) * 1.4 * w;
      q.left_leg.rx = cos(a.ls * 0.6662 + PI) * 1.4 * w;
      q.right_arm.rx = cos(a.ls * 0.6662 + PI) * 1.0 * w;
      q.left_arm.rx = cos(a.ls * 0.6662) * 1.0 * w;
      q.right_arm.rz = 0; q.left_arm.rz = 0;
      const ear = sin(a.age * 0.1) * 0.05;
      q.right_ear.rz = 0.5235988 + ear;
      q.left_ear.rz = -0.5235988 - ear;
      if (a.aimedBow) {
        q.right_arm.rx = -PI / 2 + a.pitch * PI / 180;
        q.left_arm.rx = -PI / 2 + 0.15 + a.pitch * PI / 180;
        q.right_arm.ry = -0.1; q.left_arm.ry = 0.15;
      } else {
        q.right_arm.ry = 0; q.left_arm.ry = 0;
        if (a.swing > -9990) q.right_arm.rx = -PI + a.swing * PI * 0.5;
      }
    },
  };
}

export function piglin() { return buildPiglin(); }
export function piglinBrute() { return buildPiglin(); }
