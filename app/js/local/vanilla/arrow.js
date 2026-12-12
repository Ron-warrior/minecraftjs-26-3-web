// Vanilla bow and arrow numbers. Java Edition 1.8.9 and 24.x/1.21 agree on
// every value below except the skeleton arrow damage roll (see
// skeletonArrowDamage). Sources: ItemBow.onPlayerStoppedUsing /
// BowItem.getPowerForTime, EntityArrow.onUpdate+onHit / AbstractArrow,
// EntitySkeleton.attackEntityWithRangedAttack / AbstractSkeleton, and the
// wiki pages Bow, Arrow, Power, Punch, Flame.

// Bow.useDuration and the charge curve. charge = (t^2 + 2t)/3, t = ticks/20.
export const FULL_DRAW_TICKS = 20;
export const MIN_CHARGE = 0.1;
export const MAX_USE_TICKS = 72000;
// Charge below this never fires and consumes nothing. 2 ticks = 0.07 (abort),
// 3 ticks = 0.1075 (fires).
export function bowCharge(ticksHeld) {
  const t = Math.max(0, ticksHeld | 0) / 20;
  let f = (t * t + t * 2) / 3;
  if (f > 1) f = 1;
  return f;
}
export function chargeCanFire(charge) { return charge >= MIN_CHARGE; }
// Player bow launch speed: charge * 3.0 blocks/tick (1.8 builds this as
// velocity * 2.0 then shoot(*1.5); the product is the same).
export function bowArrowSpeed(charge) { return charge * 3.0; }

// Arrow base damage is 2.0. Power adds 0.5 per level and another flat 0.5
// when at least one level is present: 3.0 / 3.5 / 4.0 / 4.5 / 5.0.
export const ARROW_BASE_DAMAGE = 2.0;
export function powerBaseDamage(powerLevel) {
  const lv = Math.max(0, powerLevel | 0);
  return ARROW_BASE_DAMAGE + (lv > 0 ? lv * 0.5 + 0.5 : 0);
}

// Impact damage = ceil(speed_at_impact * baseDamage). Full draw with no Power
// is 6, not 5: charge 0.9 already reaches 6.
export function arrowDamage(speed, baseDamage = ARROW_BASE_DAMAGE) {
  return Math.ceil(speed * baseDamage);
}

// Critical arrows: only a shot with charge == 1.0 crits. The bonus is a
// uniform integer 0..floor(damage/2)+1 (rand.nextInt(damage/2 + 2)), not a
// 1.5x multiplier. Damage 6 -> 6..10 (11 with lucky inaccuracy).
export function critBonus(damage, nextInt) {
  const n = Math.floor(damage / 2) + 2;
  return nextInt(n);
}
export function isCritical(charge) { return charge === 1; }

// Punch: horizontal push 0.6 * level along the arrow's horizontal direction,
// plus a constant 0.1 upward. No Punch = no push.
export function punchPush(knockback, vx, vz) {
  const kb = Math.max(0, knockback | 0);
  if (kb === 0) return { x: 0, y: 0, z: 0 };
  const h = Math.hypot(vx, vz);
  if (h === 0) return { x: 0, y: 0, z: 0 };
  return { x: (vx / h) * 0.6 * kb, y: 0.1, z: (vz / h) * 0.6 * kb };
}

// Flame: 5 s = 100 ticks. Endermen are skipped by the flaming-arrow branch.
export const FLAME_TICKS = 100;
export function flameIgnores(type) { return type === 58; }

// Arrow flight: move, then inertia, then gravity. Terminal fall speed 5 b/t.
export const ARROW_GRAVITY = 0.05;
export const ARROW_DRAG = 0.99;
export const ARROW_WATER_DRAG = 0.6;
export const ARROW_STUCK_TICKS = 1200;
// A stuck tipped arrow turns back into a plain arrow after 30 s (vanilla).
export const TIPPED_REVERT_TICKS = 600;

export function arrowStep(a, inWater) {
  a.x += a.vx; a.y += a.vy; a.z += a.vz;
  const drag = inWater ? ARROW_WATER_DRAG : ARROW_DRAG;
  a.vx *= drag; a.vz *= drag;
  // Vanilla drags vy too, then subtracts gravity (not "gravity then drag").
  // No clamp: the terminal fall speed is gravity/(1-drag) = 5 blocks/tick.
  a.vy = a.vy * drag - ARROW_GRAVITY;
}
// Arrow.setThrowableHeading: normalise, add gaussian * 0.0075 * inaccuracy
// per axis, then scale by speed (no re-normalise).
export function aimVelocity(dx, dy, dz, speed, inaccuracy, rand = Math.random) {
  const len = Math.hypot(dx, dy, dz) || 1;
  const spread = 0.0075 * inaccuracy;
  const g = () => gaussian(rand);
  const ux = dx / len + g() * spread;
  const uy = dy / len + g() * spread;
  const uz = dz / len + g() * spread;
  return { x: ux * speed, y: uy * speed, z: uz * speed };
}
export function gaussian(rand = Math.random) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

// Skeleton: speed 1.6, uncertainty 14 - 4 * difficultyId (Easy 10, Normal 6,
// Hard 2), aimed 0.2 blocks up per block of range. No crit.
export function skeletonUncertainty(difficulty) { return 14 - 4 * (difficulty | 0); }
export const SKELETON_SPEED = 1.6;
// Base damage from a mob (modern AbstractArrow.setBaseDamageFromMob):
// 2 * power + triangle(difficultyId * 0.11, 0.57425), power = 1 for a
// skeleton. 1.8.9 used distanceFactor * 2 + gaussian * 0.25 +
// difficultyId * 0.11 instead; same 2.x..3.x range, different roll.
export function skeletonArrowDamage(difficulty, rand = Math.random) {
  const d = difficulty | 0;
  const tri = (rand() - rand()) * 0.57425 * 0.5;
  return 2.0 + d * 0.11 + tri;
}

// Dispenser: launch speed 1.1, inaccuracy 6, no crit.
export const DISPENSER_SPEED = 1.1;
export const DISPENSER_INACCURACY = 6.0;

// Tipped arrow: the potion's duration divided by 8, same amplifier.
export function tippedDuration(potionTicks) { return Math.max(1, Math.floor(potionTicks / 8)); }

// Spectral arrow: Glowing for 10 s on the entity that is hit.
export const SPECTRAL_GLOWING_TICKS = 200;
export const EFFECT_GLOWING = 24;
