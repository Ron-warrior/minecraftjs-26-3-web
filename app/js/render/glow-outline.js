// Glowing (potion id 24) outline, drawn without a stencil buffer.
//
// Vanilla draws the glow through an outline post pass. This renderer has no
// stencil pass, so it uses the classic inverted hull: a copy of the entity
// model, scaled up a little, drawn with back faces only (state.cull 'front'),
// alpha blended and with the depth test off. The body is drawn afterwards and
// covers the middle, so the visible result is a rim around the whole model,
// and the depth test off keeps that rim visible through walls. A per-part
// box would not follow the model, so the copy follows the posed nodes.
import { Node } from '../gfx/scene.js';

// Vanilla spectral Glowing colour (pale blue-cyan), bright enough to read as
// an outline rather than a tint.
export const GLOW_COLOR = [0.35, 0.85, 1.0, 1.0];
// A rim about 7% of the model size, roughly two pixels at six blocks. The
// fragment discard below is what makes it hollow, not this scale.
export const GLOW_SCALE = 1.07;
// Screen-space edge: a hull fragment is part of the rim only while its normal is
// nearly perpendicular to the view direction. 0.5 keeps the grazing band and
// drops the interior, so a wall shows a ring, not a body.
export const GLOW_EDGE = 0.5;
// The shell draws before the body (order -1) so the real model hides the fill.
export const GLOW_ORDER = -1;

// The outline shows exactly while the entity has the Glowing effect (id 24) and
// is not invisible. Called by the entity renderer every frame.
export function glowVisible(e) {
  return !!(e && e.effects && typeof e.effects.has === 'function' && e.effects.has(24) && !e.invisible);
}

// A copy of `source` with one shared outline material, wrapped in a node that
// scales it up about the entity origin. Copied meshes are shared, not re-made.
export function makeGlowShell(source, mat, scale = GLOW_SCALE) {
  if (!source) return null;
  const mirror = source.clone();
  mirror.setMaterial(mat);
  mirror.traverse((n) => { for (const d of n.drawables) d.order = GLOW_ORDER; });
  const holder = new Node();
  holder.scale.set(scale, scale, scale);
  holder.add(mirror);
  holder.visible = false;
  return { holder, mirror };
}

// Copy every local transform from the posed tree to the mirror, so the rim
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
