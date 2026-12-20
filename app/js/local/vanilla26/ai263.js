// ai263.js — aggregate the per-mob AI goal handlers for the 39 added 26.3
// mobs (legacy ids 121..159). Each ai-*.js module exports MOB_AI263 keyed by
// legacy type: { name, goals, handlesRanged?, defaults(m, sim),
// tick(sim, m, ctx) -> boolean, onHurt?(sim, m, amount, fromX, fromZ) }.
import { MOB_AI263 as PASSIVE } from './ai-passive263.js';
import { MOB_AI263 as NATURE } from './ai-nature263.js';
import { MOB_AI263 as HOSTILE } from './ai-hostile263.js';
import { MOB_AI263 as SPECIAL } from './ai-special263.js';
import { LEGACY_AI263 as LEGACY } from './ai-shulker263.js';

export const MOB_AI263 = Object.freeze({
  ...PASSIVE, ...NATURE, ...HOSTILE, ...SPECIAL,
});

// Legacy-id mobs that gained real 26.3 AI in item 9 (shulker 69). Kept out of
// MOB_AI263 so the 39-added-mob tables/tests keep their exact 121..159 shape.
export const LEGACY_AI263 = LEGACY;

export function mobAI263(type) {
  return MOB_AI263[type] || LEGACY_AI263[type] || null;
}

export default MOB_AI263;
