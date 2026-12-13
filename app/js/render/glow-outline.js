// Glowing (potion id 24) outline, drawn as a post pass without a stencil buffer.
//
// Vanilla renders every glowing entity into a separate outline framebuffer, then
// runs a full-screen edge detect over it and draws the result over the scene with
// no depth test. That gives a closed outline of constant pixel width, visible
// through blocks. This file holds the shared pieces: the colour, the pixel width,
// the visibility rule and the copy of the posed model that fills the mask.
import { Node } from '../gfx/scene.js';

// Glowing (effect 24) is white in vanilla. A team colour replaces it when the
// entity carries one (see glowColor).
export const GLOW_COLOR = [1.0, 1.0, 1.0, 1.0];
// Width of the ring in pixels, measured from the silhouette outwards. It does
// not depend on the model size or the distance, so a shot at 6 blocks and a shot
// at 20 blocks have the same width.
export const GLOW_WIDTH_PX = 2;
// The mask is the posed model at its real size: no scaling, so the edge detect,
// not a bigger hull, decides how wide the ring is.
export const GLOW_SCALE = 1;

// The outline shows exactly while the entity has the Glowing effect (id 24) and
// is not invisible. Called by the entity renderer every frame.
export function glowVisible(e) {
  return !!(e && e.effects && typeof e.effects.has === 'function' && e.effects.has(24) && !e.invisible);
}

// Team colour when the entity has a team, else the vanilla glow white.
export function glowColor(e, out = [1, 1, 1, 1]) {
  const c = e && (e.teamColor || (e.team && e.team.color));
  if (c && c.length >= 3) {
    out[0] = c[0]; out[1] = c[1]; out[2] = c[2];
    out[3] = c.length > 3 ? c[3] : 1;
    // team colours may be 0..255
    if (out[0] > 1 || out[1] > 1 || out[2] > 1) { out[0] /= 255; out[1] /= 255; out[2] /= 255; }
    return out;
  }
  out[0] = GLOW_COLOR[0]; out[1] = GLOW_COLOR[1]; out[2] = GLOW_COLOR[2]; out[3] = GLOW_COLOR[3];
  return out;
}

// A copy of `source` (the posed model) with the mask material. The mask pass
// draws this into the outline target: flat tint in the target's rgb (the entity's
// team colour, white without a team), alpha 1, depth on inside the target, so the
// entity hides its own far side and the model's holes stay holes. The edge pass
// then takes its colour from those pixels, so each entity keeps its own colour.
export function makeGlowShell(source, mat, scale = GLOW_SCALE) {
  if (!source) return null;
  const mirror = source.clone();
  mirror.setMaterial(mat);
  const holder = new Node();
  holder.scale.set(scale, scale, scale);
  holder.add(mirror);
  holder.visible = false;
  return { holder, mirror };
}

// Copy every local transform from the posed tree to the mirror, so the mask
// follows walking, animation and crouch. Both trees have the same shape.
export function syncTransforms(from, to) {
  if (!from || !to) return;
  to.position.copy(from.position);
  to.rotation.copy(from.rotation);
  to.scale.copy(from.scale);
  to.matrix = from.matrix ? new Float32Array(from.matrix) : null;
  to.billboard = from.billboard;
  to.visible = from.visible;
  const n = Math.min(from.children.length, to.children.length);
  for (let i = 0; i < n; i++) syncTransforms(from.children[i], to.children[i]);
}

// A full-screen triangle pair in clip space with uv (0, 0) at the top left, the
// layout the "post" pipeline expects (FORMAT.color: pos 3, uv 2, col 4).
export function glowQuadVertices() {
  const v = [];
  const add = (x, y, u, w) => v.push(x, y, 0, u, w, 1, 1, 1, 1);
  add(-1, -1, 0, 1); add(1, -1, 1, 1); add(1, 1, 1, 0);
  add(-1, -1, 0, 1); add(1, 1, 1, 0); add(-1, 1, 0, 0);
  return new Float32Array(v);
}
