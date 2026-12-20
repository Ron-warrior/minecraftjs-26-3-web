// decorated-pot263.js — native 26.3 decorated pot model (body + four faces).
//
// Geometry is the real 26.3 `DecoratedPotRenderer` model (decompiled 26.3
// source, verified against client.jar DecoratedPotRenderer/MeshDefinition
// model layers):
//   base layer (decorated_pot_base.png, 32x32):
//     neck   pose (0, 37, 16) rot X PI:
//            texOffs(0,0) box (4,17,4, 8,3,8) deflate 0.1
//            texOffs(0,5) box (5,20,5, 6,1,6) inflate 0.2
//     top    pose (1, 16, 1): texOffs(-14,13) plane (0,0,0, 14,0,14)
//     bottom pose (1, 0, 1):  same plane
//   sides layer (16x16): one 14x16 NORTH quad, texOffs(1,0), posed as
//     back  (15,16,1)  rot (0, 0, PI)
//     left  (1,16,1)   rot (0, -PI/2, PI)
//     right (15,16,15) rot (0, PI/2, PI)
//     front (1,16,15)  rot (PI, 0, 0)
// The model is drawn unrotated for block facing=north (front side at +Z, the
// south face) and rotated around Y by 180 - facing.toYRot() for the others.
// Pot vertex positions are in block units (16 model pixels = 1 block); the
// neck reaches y=1.24375, exactly as in vanilla.
//
// The pure geometry helpers are exported for tests; `decoratedPotNode263`
// builds the scene node (meshes + materials) for the tile renderer and the
// item icon.

import { entityMaterial, entityMesh } from './boxmodel.js';
import { Node } from '../gfx/scene.js';
import {
  POT_BASE_TEXTURE, POT_SIDE_TEXTURE, POT_SIDE_NAMES,
  normalizePotDecorations263, potDecorationsDefault263, potDecorationsFromItem263,
  potDecorationsFromNbt263, potteryPatternTexture263, potFacingDegrees263,
} from '../lib/potDecorations263.js';

const PI = Math.PI;
const PX = 1 / 16;

// Real 26.3 DecoratedPotRenderer layer definitions (pixels).
export const POT_MODEL_263 = Object.freeze({
  base: {
    texW: 32,
    texH: 32,
    neck: {
      pose: { pos: [0, 37, 16], rot: [PI, 0, 0] },
      cubes: [
        { texOffs: [0, 0], box: [4, 17, 4, 8, 3, 8], grow: -0.1 },
        { texOffs: [0, 5], box: [5, 20, 5, 6, 1, 6], grow: 0.2 },
      ],
    },
    planes: [
      { name: 'top', pose: { pos: [1, 16, 1], rot: [0, 0, 0] }, cube: { texOffs: [-14, 13], box: [0, 0, 0, 14, 0, 14], grow: 0, faces: ['UP', 'DOWN'] } },
      { name: 'bottom', pose: { pos: [1, 0, 1], rot: [0, 0, 0] }, cube: { texOffs: [-14, 13], box: [0, 0, 0, 14, 0, 14], grow: 0, faces: ['UP', 'DOWN'] } },
    ],
  },
  sides: {
    texW: 16,
    texH: 16,
    cube: { texOffs: [1, 0], box: [0, 0, 0, 14, 16, 0], grow: 0, faces: ['NORTH'] },
    poses: {
      back: { pos: [15, 16, 1], rot: [0, 0, PI] },
      left: { pos: [1, 16, 1], rot: [0, -PI / 2, PI] },
      right: { pos: [15, 16, 15], rot: [0, PI / 2, PI] },
      front: { pos: [1, 16, 15], rot: [PI, 0, 0] },
    },
  },
});

const rotX = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c]; };
const rotY = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c]; };
const rotZ = (v, a) => { const c = Math.cos(a), s = Math.sin(a); return [v[0] * c - v[1] * s, v[0] * s + v[1] * c, v[2]]; };

// ModelPart.translateAndRotate: translate(x,y,z)/16 then rotationZYX
// (Rx then Ry then Rz for the composed quaternion).
function applyPose(v, pose) {
  let w = [v[0], v[1], v[2]];
  const [rx, ry, rz] = pose.rot || [0, 0, 0];
  if (rx) w = rotX(w, rx);
  if (ry) w = rotY(w, ry);
  if (rz) w = rotZ(w, rz);
  const [tx, ty, tz] = pose.pos || [0, 0, 0];
  return [w[0] + tx, w[1] + ty, w[2] + tz];
}

function applyPoseNormal(v, pose) {
  let w = [v[0], v[1], v[2]];
  const [rx, ry, rz] = pose.rot || [0, 0, 0];
  if (rx) w = rotX(w, rx);
  if (ry) w = rotY(w, ry);
  if (rz) w = rotZ(w, rz);
  return w;
}

// One ModelPart.Cube -> polygons with the vanilla UV layout (ModelPart.Cube +
// ModelPart.Polygon). UVs are normalized to 0..1; positions stay in model
// pixels (the caller scales by 1/16). Zero-area faces (the degenerate sides
// of a 0-thickness plane) are skipped.
function cubeFaces(cube, texW, texH) {
  const [x, y, z, width, height, depth] = cube.box;
  const grow = cube.grow || 0;
  const minX = x - grow, minY = y - grow, minZ = z - grow;
  const maxX = x + width + grow, maxY = y + height + grow, maxZ = z + depth + grow;
  const [xTexOffs, yTexOffs] = cube.texOffs;
  const u0 = xTexOffs, u1 = xTexOffs + depth, u2 = xTexOffs + depth + width;
  const u22 = xTexOffs + depth + width + width, u3 = xTexOffs + depth + width + depth, u4 = u3 + width;
  const v0 = yTexOffs, v1 = yTexOffs + depth, v2 = yTexOffs + depth + height;
  const V = {
    t0: [minX, minY, minZ], t1: [maxX, minY, minZ], t2: [maxX, maxY, minZ], t3: [minX, maxY, minZ],
    l0: [minX, minY, maxZ], l1: [maxX, minY, maxZ], l2: [maxX, maxY, maxZ], l3: [minX, maxY, maxZ],
  };
  const U = (u) => u / texW, Vv = (v) => v / texH;
  const faces = [];
  const add = (name, verts, uv, normal) => {
    if (cube.faces && !cube.faces.includes(name)) return;
    const pos = [];
    for (let i = 0; i < 4; i++) {
      const p = verts[i];
      if (i > 0) {
        const q = verts[i - 1];
        if (Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9 && Math.abs(p[2] - q[2]) < 1e-9) return;
      }
    }
    for (let i = 0; i < 4; i++) pos.push(verts[i][0], verts[i][1], verts[i][2]);
    faces.push({ name, pos, uv, nor: normal });
  };
  // Orientation: ModelPart.Polygon remaps vertex[0] to (u1,v0), [1] to (u0,v0),
  // [2] to (u0,v1), [3] to (u1,v1) for params (u0,v0,u1,v1).
  const polyUV = (pu0, pv0, pu1, pv1) => [U(pu1), Vv(pv0), U(pu0), Vv(pv0), U(pu0), Vv(pv1), U(pu1), Vv(pv1)];
  add('DOWN', [V.l1, V.l0, V.t0, V.t1], polyUV(u1, v0, u2, v1), [0, -1, 0]);
  add('UP', [V.t2, V.t3, V.l3, V.l2], polyUV(u2, v1, u22, v0), [0, 1, 0]);
  add('WEST', [V.t0, V.l0, V.l3, V.t3], polyUV(u0, v1, u1, v2), [-1, 0, 0]);
  add('NORTH', [V.t1, V.t0, V.t3, V.t2], polyUV(u1, v1, u2, v2), [0, 0, -1]);
  add('EAST', [V.l1, V.t1, V.t2, V.l2], polyUV(u2, v1, u3, v2), [1, 0, 0]);
  add('SOUTH', [V.l0, V.l1, V.l2, V.l3], polyUV(u3, v1, u4, v2), [0, 0, 1]);
  return faces;
}

function posedQuads(faces, pose) {
  const out = [];
  for (const f of faces) {
    const pos = new Array(12), nor = applyPoseNormal(f.nor, pose);
    for (let i = 0; i < 4; i++) {
      const p = applyPose([f.pos[i * 3], f.pos[i * 3 + 1], f.pos[i * 3 + 2]], pose);
      pos[i * 3] = p[0] * PX; pos[i * 3 + 1] = p[1] * PX; pos[i * 3 + 2] = p[2] * PX;
    }
    out.push({ name: f.name, pos, uv: f.uv.slice(), nor });
  }
  return out;
}

// Unrotated (facing north) model quads in block units: { base: [...], sides: { back, left, right, front } }.
export function potModelQuads263() {
  const base = [];
  const M = POT_MODEL_263;
  for (const cube of M.base.neck.cubes) base.push(...posedQuads(cubeFaces(cube, M.base.texW, M.base.texH), M.base.neck.pose));
  for (const plane of M.base.planes) base.push(...posedQuads(cubeFaces(plane.cube, M.base.texW, M.base.texH), plane.pose));
  const sides = {};
  for (const side of POT_SIDE_NAMES) {
    sides[side] = posedQuads(cubeFaces(M.sides.cube, M.sides.texW, M.sides.texH), M.sides.poses[side]);
  }
  return { base, sides };
}

// Rotate quads around Y about the block centre (0.5, *, 0.5), matching
// DecoratedPotRenderer.modelTransformation (JOML +Y rotation, degrees).
export function potRotateQuads263(quads, degrees) {
  const a = (degrees || 0) * PI / 180;
  if (!a) return quads.map((q) => ({ ...q, pos: q.pos.slice(), uv: q.uv.slice(), nor: q.nor.slice() }));
  const c = Math.cos(a), s = Math.sin(a);
  const cx = 0.5, cz = 0.5;
  return quads.map((q) => {
    const pos = new Array(12);
    for (let i = 0; i < 4; i++) {
      const x = q.pos[i * 3] - cx, z = q.pos[i * 3 + 2] - cz;
      pos[i * 3] = cx + x * c + z * s;
      pos[i * 3 + 1] = q.pos[i * 3 + 1];
      pos[i * 3 + 2] = cz - x * s + z * c;
    }
    const n = rotY(q.nor, a);
    return { ...q, pos, uv: q.uv.slice(), nor: n };
  });
}

// Geometry for one decorated pot state: facing rotation baked in, per-side
// texture paths from the real `provides_pottery_pattern` mapping.
export function potInstanceGeometry263({ facing = 'north', decorations = null } = {}) {
  const dec = normalizePotDecorations263(decorations || potDecorationsDefault263());
  const deg = potFacingDegrees263(facing);
  const quads = potModelQuads263();
  const base = potRotateQuads263(quads.base, deg);
  const sides = POT_SIDE_NAMES.map((side) => ({
    side,
    item: dec[side],
    texture: potteryPatternTexture263(dec[side]),
    quads: potRotateQuads263(quads.sides[side], deg),
  }));
  return { facing, decorations: dec, baseQuads: base, baseTexture: POT_BASE_TEXTURE, sides };
}

function flattenQuads(quads) {
  const n = quads.length * 4;
  const pos = new Array(n * 3), uv = new Array(n * 2), nor = new Array(n * 3);
  let p = 0, u = 0, v = 0;
  for (const q of quads) {
    for (let i = 0; i < 4; i++) {
      pos[p++] = q.pos[i * 3]; pos[p++] = q.pos[i * 3 + 1]; pos[p++] = q.pos[i * 3 + 2];
      uv[u++] = q.uv[i * 2]; uv[u++] = q.uv[i * 2 + 1];
      nor[v++] = q.nor[0]; nor[v++] = q.nor[1]; nor[v++] = q.nor[2];
    }
  }
  return { pos, uv, nor };
}

// Build a scene Node for a decorated pot. Returns the node, the created meshes
// (for disposal) and every material (so the tile renderer can update light on
// all of them). Geometry sits in block-local coordinates (0..1, y 0..1.24375).
export function potNodeFromGeometry263(geometry, opts = {}) {
  const gui = !!opts.gui;
  const node = new Node();
  const meshes = [];
  const materials = [];
  const textures = [];
  const addGroup = (quads, texture) => {
    if (!quads.length) return;
    const f = flattenQuads(quads);
    const mesh = entityMesh(f.pos, f.uv, f.nor, null, { quads: true });
    const mat = entityMaterial(texture, { alphaTest: 0.1, fullBright: gui, guiLighting: gui });
    meshes.push(mesh);
    materials.push(mat);
    textures.push(texture);
    node.addDrawable(mesh, mat);
  };
  addGroup(geometry.baseQuads, geometry.baseTexture || POT_BASE_TEXTURE);
  for (const s of geometry.sides) addGroup(s.quads, s.texture || POT_SIDE_TEXTURE);
  return { node, meshes, materials, textures, geometry };
}

export function decoratedPotNode263({ facing = 'north', decorations = null, gui = false } = {}) {
  return potNodeFromGeometry263(potInstanceGeometry263({ facing, decorations }), { gui });
}

// Decorations for a placed pot tile: block entity data wins, then the item,
// then four bricks.
export function potTileDecorations263(data, item = null) {
  const fromData = data ? potDecorationsFromNbt263(data) : null;
  if (fromData) return fromData;
  if (item) return potDecorationsFromItem263(item);
  return potDecorationsDefault263();
}

// Stable key: rebuild the tile mesh only when decorations or facing change.
export function potTileKey263({ decorations, facing = 'north' } = {}) {
  const d = normalizePotDecorations263(decorations);
  return String(facing || 'north') + '|' + POT_SIDE_NAMES.map((s) => d[s]).join(',');
}

// Inventory/hand icon node for a decorated pot item (same real model and
// textures, centred in 0..1 block space). The item renderer adds the display
// transform for the slot/hand.
export function decoratedPotItemNode263(item, { gui = true, facing = 'north' } = {}) {
  const decorations = potDecorationsFromItem263(item);
  const built = decoratedPotNode263({ decorations, facing, gui });
  return built;
}

export const api = {
  POT_MODEL_263, potModelQuads263, potRotateQuads263, potInstanceGeometry263,
  potNodeFromGeometry263, decoratedPotNode263, potTileDecorations263, potTileKey263,
  decoratedPotItemNode263,
};
export default api;
