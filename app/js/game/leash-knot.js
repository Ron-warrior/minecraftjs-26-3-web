// EntityLeashKnot / LeashFenceKnotEntity: spawn packets carry the fence BlockPos,
// while rendering, rope endpoints, bounds and light sampling use its centre.
// Real 26.3 entity: leash_knot id 77, 0.375 x 0.5, eye height -0.0625.
import { leashKnotFromPacket263 } from './other-entities263.js';

export function placeLeashKnot(e, x = e.x, y = e.y, z = e.z) {
  const k = leashKnotFromPacket263(e);
  const w = Number.isFinite(e.width263) ? e.width263 : k.width;
  const h = Number.isFinite(e.height263) ? e.height263 : k.height;
  e.x = e.prevX = e.newX = Math.floor(x) + 0.5;
  e.y = e.prevY = e.newY = Math.floor(y) + 0.375;
  e.z = e.prevZ = e.newZ = Math.floor(z) + 0.5;
  e.inc = 0;
  e.width = w; e.height = h; e.eyeHeight = -0.0625;
  e.box = [e.x - w / 2, e.y - h / 2, e.z - w / 2, e.x + w / 2, e.y + h / 2, e.z + w / 2];
  e.entityName263 = 'leash_knot';
  e.entity263 = e.entity263 || k.entity263;
  e.kind263 = 'leash_knot';
  return e;
}
