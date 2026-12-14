// swim-pose.js — the 1.13 swim pose for the player model.
//
// His rule (water-chat-world-fixes): 1.13 sets a swim pose once the eye is
// under the water surface. This module decides that state and holds the pose
// numbers. It changes no movement number: the water branch in physics.js keeps
// the 1.8 body-box test and its drags.
import { blocks } from '../world/blocks.js';

// BlockLiquid.getLiquidHeightPercent, in float steps (the same rule the mining
// speed check uses). Returns null when the cell is not water.
export function waterSurfaceY(state, y) {
  const b = blocks[state >> 4];
  if (!b || !b.isWater) return null;
  const lvl = state & 15;
  const pct = Math.fround(((lvl >= 8 ? 0 : lvl) + 1) / 9);
  return Math.fround(Math.fround(y + 1) - pct);
}

// The state for one eye position: the eye cell's water surface, and whether the
// eye is under it (strict, like Entity.isEyeInFluid).
export function swimState(world, x, eyeY, z) {
  const bx = Math.floor(x), by = Math.floor(eyeY), bz = Math.floor(z);
  const surfaceY = waterSurfaceY(world.getState(bx, by, bz), by);
  return { swimming: surfaceY !== null && eyeY < surfaceY, eyeY, surfaceY, cell: [bx, by, bz] };
}

// ModelPlayer swim pose numbers: the body lies flat along the look direction
// (a quarter turn of the whole model), the arms sweep back along the body, the
// legs kick with the limb swing.
export const SWIM_POSE = {
  modelPitch: -Math.PI / 2,
  modelY: 0.40625,
  armPitch: Math.PI,
  armRoll: 0.1,
  legKick: 0.6,
  legPitch: -0.2,
  legGap: 0.5,
};
