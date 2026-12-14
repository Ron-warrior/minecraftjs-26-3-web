// Parity locks for entity targeting and the item-collection flight.
// docs/entity-pick-radius-parity.md: Entity default 0, ItemFrame 0,
//   AbstractHurtingProjectile 1 on the modern row (1.12.2 and later).
// docs/item-pickup-flight.md: squared progress, three-tick lifetime, and
//   1.19.4+ interpolates toward half eye height (feet + eyeHeight / 2).
import { entityPickRadius } from '../app/js/game/entity-pick-radius.js';
import { pickupVisual, pickupPosition, tickPickupVisuals } from '../app/js/game/item-pickup.js';

let checks = 0, failed = 0;
const ok = (cond, msg) => { checks++; if (cond) console.log('ok   ' + msg); else { failed++; console.log('FAIL ' + msg); } };

// ---- pick radius ----------------------------------------------------------
ok(entityPickRadius({ kind: 'mob' }) === 0, 'a plain mob has pick radius 0');
ok(entityPickRadius({ entityName: 'item_frame' }) === 0, 'item frame is 0');
ok(entityPickRadius({ entityName: 'glow_item_frame' }) === 0, 'glow item frame is 0');
ok(entityPickRadius({ entityName: 'fireball' }) === 1, 'large fireball is pickable with radius 1');
ok(entityPickRadius({ entityName: 'small_fireball' }) === 1, 'small fireball follows the projectile rule');
ok(entityPickRadius({ entityName: 'wither_skull' }) === 1, 'wither skull is 1');
ok(entityPickRadius({ entityName: 'arrow' }) === 0, 'an arrow keeps the default 0');
ok(entityPickRadius({ pickRadius: 0.5 }) === 0.5, 'a per-entity override wins');

// ---- item collection flight ----------------------------------------------
const player = { x: 10, y: 64, z: -4, prevX: 10, prevY: 64, prevZ: -4, eyeHeight: () => 1.62 };
const dropped = { id: 7, x: 10.5, y: 63, z: -4.5, item: { id: 1, count: 3 } };
const fx = pickupVisual(dropped, player, 99);
ok(fx.pickable === false, 'the render copy is not pickable');
ok(fx.id === 99, 'the render copy has its own id');
ok(fx.item !== dropped.item && fx.item.count === 3, 'the item data is copied, not shared');

// age 0: start, age 1: 1/9 of the way, age 2: 4/9, finished at 3.
const at = (age) => { fx.pickupVisual.age = age; return pickupPosition(fx, player, 0); };
const p0 = at(0), p1 = at(1), p2 = at(2);
ok(Math.abs(p0.y - 63) < 1e-6 && Math.abs(p0.x - 10.5) < 1e-6, 'age 0 sits at the dropped item');
// the target is the player, interpolated by the partial tick (0 here), so ty is the
// player's y; at a full tick the eye offset is in play.
const targetY = 64 + 1.62 / 2;
ok(Math.abs(p1.y - (63 + (64 - 63) / 9)) < 1e-5, 'age 1 uses squared progress 1/9');
ok(Math.abs(p2.y - (63 + (64 - 63) * 4 / 9)) < 1e-5, 'age 2 uses squared progress 4/9');
ok(Math.abs(p1.x - (10.5 + (10 - 10.5) / 9)) < 1e-5, 'the target is the player position, not the item');
fx.pickupVisual.age = 0;
const full = pickupPosition(fx, player, 1);
ok(Math.abs(full.y - (63 + (targetY - 63) / 9)) < 1e-5, 'a full tick targets half eye height (1.19.4 rule)');
ok(Math.abs(full.y - (63 + (64.5 - 63) / 9)) > 1e-4, 'the 1.18 rule (feet + 0.5) is no longer used');
fx.pickupVisual.age = 0;

// partial ticks interpolate the player, too.
const moving = { x: 12, y: 64, z: -4, prevX: 10, prevY: 64, prevZ: -4, eyeHeight: () => 1.62 };
fx.pickupVisual.age = 1;
const pm = pickupPosition(fx, moving, 0.5);
ok(pm.x > 10 && pm.x < 12, 'a moving player is interpolated by the partial tick');

// ---- three-tick lifetime -------------------------------------------------
const mk = (id, age = 0) => { const e = pickupVisual({ x: 0, y: 0, z: 0, item: null }, null, id); e.pickupVisual.age = age; return e; };
const removed = [];
const manager = { pickups: [mk(1, 2), mk(2, 0)], game: { entityRenderer: { remove: (e) => removed.push(e.id) } } };
tickPickupVisuals(manager);
ok(removed.length === 1 && removed[0] === 1, 'a copy expires on its third tick');
ok(manager.pickups.length === 1 && manager.pickups[0].id === 2, 'younger copies survive');
for (let i = 0; i < 3; i++) tickPickupVisuals(manager);
ok(removed.length === 2 && manager.pickups.length === 0, 'every copy expires within three ticks');

console.log(`\n${checks} checks, ${failed} failed`);
process.exit(failed ? 1 : 0);
