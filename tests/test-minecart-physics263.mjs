// Item 14 parts 4: real Entity.move AABB cart collisions and real
// MinecartFurnace.applyNaturalSlowdown / getMaxSpeed / addFuel push.
// Run: node tests/test-minecart-physics263.mjs
import {
  CART_TYPES263, makeCart263, cartMove263, cartDerailed263, cartMoveAabb263,
  cartMaxSpeed263, applyNaturalSlowdown263, fuelCart263, cartNbt263,
  packCarts263, loadCarts263, cartMetaValues263,
} from '../app/js/local/vanilla26/minecarts263.js';

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const R = (id, meta = 0) => (id << 4) | meta;

function makeServer() {
  const world = new Map();
  const shapeOverride = new Map();
  const key = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], drops: new Map(), carts: new Map(), nextEid: 1000, tickN: 1,
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doEntityDrops: true }, gameMode: 0, health: 20, ridingCart: -1,
    sinv: { main: new Array(36).fill(null) }, stackSize: new Map(),
    game: { heldSlot: 0, handlePacket() {}, items: { maxStack: () => 64 } },
    shapeOverride,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(key(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { if (cell) world.set(key(x, y, z), cell | 0); else world.delete(key(x, y, z)); return true; },
    blockDef(id) {
      if (id === 0 || id === 27 || id === 28 || id === 66 || id === 157) return { boundingBox: 'empty' };
      if (shapeOverride.has(id)) return { boundingBox: 'block', shapeBoxes: shapeOverride.get(id) };
      return { boundingBox: 'block' };
    },
    isRailAt(x, y, z) {
      const id = (this.getBlock(x, y, z) >> 4) & 0xfff;
      return id === 66 || id === 27 || id === 28 || id === 157;
    },
    isCreative() { return false; },
    syncInventory() {}, markDirty() {}, stat() {}, achUnlock() {}, notifyRS() {}, chunkLoaded() { return true; },
    spawnDrop() {}, itemId263ForDrop() { return null; }, explode() {}, cmdbExec() {},
    hopperInv() { return null; }, moveOneView() { return false; }, hopperPullIdx() { return 0; },
  };
  return s;
}
const item = (id, count = 1) => ({ id, count, damage: 0, nbt: null });

// ---- 1. Entity.move AABB against exact block shapes -------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 1)); // east_west rail
  s.setBlock(6, 64, 5, R(1));     // full stone wall (cell x=6..7)
  const c = makeCart263(CART_TYPES263[0], 5.4, 64.35, 5.5, { vx: 0.4, vz: 0 });
  cartMove263(s, 1, c);
  ok('AABB stops at the 0.49 cart half-width, not the old solid-cell edge', near(c.x, 5.51, 1e-9) && c.vx === 0,
    JSON.stringify({ x: c.x, vx: c.vx }));
  ok('blocked cart keeps the perpendicular z on the rail', near(c.z, 5.5, 1e-9), String(c.z));
}
{
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 0)); // north_south rail
  s.setBlock(5, 64, 6, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.5, 64.35, 5.4, { vx: 0, vz: 0.4 });
  cartMove263(s, 1, c);
  ok('AABB wall collision also applies on the Z axis', near(c.z, 5.51, 1e-9) && c.vz === 0,
    JSON.stringify({ z: c.z, vz: c.vz }));
}
{
  // A shape that starts at y=0.8 sits above the 0.7-tall cart: no collision.
  const s = makeServer();
  s.shapeOverride.set(1, [[0, 0.8, 0, 1, 1, 1]]);
  s.setBlock(5, 64, 5, R(66, 1));
  s.setBlock(6, 64, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.4, 64.35, 5.5, { vx: 0.4, vz: 0 });
  cartMove263(s, 1, c);
  ok('partial block shape above y=0.7 does not stop the cart', near(c.x, 5.8, 1e-9) && near(c.vx, 0.384, 1e-9),
    JSON.stringify({ x: c.x, vx: c.vx }));
}
{
  // A lower half-slab shape (y=0..0.5) overlaps the cart box: blocks it.
  const s = makeServer();
  s.shapeOverride.set(1, [[0, 0, 0, 1, 0.5, 1]]);
  s.setBlock(5, 64, 5, R(66, 1));
  s.setBlock(6, 64, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.4, 64.35, 5.5, { vx: 0.4, vz: 0 });
  cartMove263(s, 1, c);
  ok('lower collision shape overlapping the cart AABB stops at the shape edge', near(c.x, 5.51, 1e-9) && c.vx === 0,
    JSON.stringify({ x: c.x, vx: c.vx }));
}
{
  // A far-side partial box in cell x=6 (0.75..1) is not hit by a 0.4 move.
  const s = makeServer();
  s.shapeOverride.set(1, [[0.75, 0, 0, 1, 1, 1]]);
  s.setBlock(5, 64, 5, R(66, 1));
  s.setBlock(6, 64, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.4, 64.35, 5.5, { vx: 0.4, vz: 0 });
  cartMove263(s, 1, c);
  ok('narrow collision shape uses exact box bounds (cart passes before 6.75)', near(c.x, 5.8, 1e-9),
    String(c.x));
}
{
  // A block in the cell above (y=65) does not intersect the y=64..64.7 AABB.
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 1));
  s.setBlock(6, 65, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.4, 64.35, 5.5, { vx: 0.4, vz: 0 });
  cartMove263(s, 1, c);
  ok('block at y+1 above the 0.7 cart height does not block horizontal movement', near(c.x, 5.8, 1e-9) && near(c.vx, 0.384, 1e-9),
    JSON.stringify({ x: c.x, vx: c.vx }));
}
{
  // Direct Entity.collideBoundingBox axis order: Y first, then X/Z by |dx| < |dz|.
  const wallX = makeServer();
  wallX.setBlock(1, 64, 0, R(1));
  const a = cartMoveAabb263(wallX, 0.5, 64, 0.5, 0.4, 0, 0.2);
  ok('Entity.move order YXZ: X hits the wall, Z slides 0.2', near(a.x, 0.51, 1e-9) && near(a.z, 0.7, 1e-9) &&
    a.collisionX === true && a.collisionZ === false, JSON.stringify(a));
  const wallZ = makeServer();
  wallZ.setBlock(0, 64, 1, R(1));
  const b = cartMoveAabb263(wallZ, 0.5, 64, 0.5, 0.2, 0, 0.4);
  ok('Entity.move order YZX: Z hits the wall, X slides 0.2', near(b.z, 0.51, 1e-9) && near(b.x, 0.7, 1e-9) &&
    b.collisionZ === true && b.collisionX === false, JSON.stringify(b));
  const noBoxes = cartMoveAabb263(makeServer(), 0.5, 64, 0.5, 0.2, 0.1, 0.3);
  ok('unobstructed cart moves the full delta and reports no collision',
    near(noBoxes.x, 0.7, 1e-9) && near(noBoxes.y, 64.1, 1e-9) && near(noBoxes.z, 0.8, 1e-9) &&
    !noBoxes.collisionX && !noBoxes.collisionY && !noBoxes.collisionZ && !noBoxes.onGround, JSON.stringify(noBoxes));
}

// ---- 2. Off-rail full 3D Entity.move (gravity, floor, walls, air drag) ------
{
  const s = makeServer();
  s.setBlock(5, 69, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.5, 70.01, 5.5, { vx: 0, vy: 0, vz: 0, onGround: false });
  cartMove263(s, 1, c);
  ok('off-rail cart applies real gravity (-0.04) and lands on the block top y=70 with vy=0',
    near(c.y, 70, 1e-9) && c.vy === 0 && c.onGround === true, JSON.stringify({ y: c.y, vy: c.vy, onGround: c.onGround }));
  ok('landing does not zero horizontal velocity when no horizontal collision', c.vx === 0 && c.vz === 0);
}
{
  const s = makeServer();
  const c = makeCart263(CART_TYPES263[0], 5.5, 70.5, 5.5, { vx: 0, vy: -0.1, vz: 0, onGround: false });
  cartDerailed263(s, 1, c);
  ok('airborne cart scales velocity by 0.95 air drag (no floor hit)',
    near(c.y, 70.4, 1e-9) && near(c.vy, -0.095, 1e-9) && c.onGround === false,
    JSON.stringify({ y: c.y, vy: c.vy, onGround: c.onGround }));
}
{
  const s = makeServer();
  s.setBlock(1, 64, 0, R(1)); // wall at x=1..2, z=0..1
  const c = makeCart263(CART_TYPES263[0], 0.4, 64.35, 0.4, { vx: 0.4, vy: 0, vz: 0.4, onGround: false });
  cartDerailed263(s, 1, c);
  ok('off-rail wall blocks X at the AABB edge, zeroes vx, and keeps Z sliding with 0.95 drag',
    near(c.x, 0.51, 1e-9) && c.vx === 0 && near(c.z, 0.8, 1e-9) && near(c.vz, 0.38, 1e-9),
    JSON.stringify({ x: c.x, z: c.z, vx: c.vx, vz: c.vz }));
}
{
  const s = makeServer();
  s.setBlock(5, 69, 5, R(1));
  const c = makeCart263(CART_TYPES263[0], 5.5, 70.01, 5.5, { vx: 0.4, vy: -0.04, vz: 0, onGround: true });
  cartDerailed263(s, 1, c);
  ok('on-ground comeOffTrack halves movement first, keeps onGround after floor collision, no air drag',
    near(c.x, 5.7, 1e-9) && near(c.y, 70, 1e-9) && near(c.vx, 0.2, 1e-9) && near(c.vy, 0, 1e-9) &&
    c.onGround === true, JSON.stringify({ x: c.x, y: c.y, vx: c.vx, vy: c.vy, onGround: c.onGround }));
}

// ---- 3. Real MinecartFurnace.applyNaturalSlowdown / max speed --------------
{
  const s = makeServer();
  s.ridingCart = 10;
  const empty = applyNaturalSlowdown263(s, 9, { type: 0 }, { x: 0.2, y: 0.5, z: 0.1 }, false);
  ok('base slowdown empty = 0.96 and zeroes Y', near(empty.x, 0.192, 1e-12) && near(empty.z, 0.096, 1e-12) && empty.y === 0,
    JSON.stringify(empty));
  const ridden = applyNaturalSlowdown263(s, 10, { type: 0 }, { x: 0.2, y: 0, z: 0.1 }, false);
  ok('base slowdown ridden = 0.997', near(ridden.x, 0.1994, 1e-12) && near(ridden.z, 0.0997, 1e-12),
    JSON.stringify(ridden));
  const water = applyNaturalSlowdown263(s, 9, { type: 0 }, { x: 0.2, y: 0, z: 0.1 }, true);
  ok('base slowdown in water multiplies by 0.95', near(water.x, 0.2 * 0.96 * 0.95, 1e-12) &&
    near(water.z, 0.1 * 0.96 * 0.95, 1e-12), JSON.stringify(water));
}
{
  const s = makeServer();
  const cart = { type: 2, push: { x: 0, y: 0, z: 0 } };
  const noPush = applyNaturalSlowdown263(s, 9, cart, { x: 0.2, y: 0, z: 0.1 }, false);
  ok('furnace with no push uses 0.98 then super 0.96', near(noPush.x, 0.2 * 0.98 * 0.96, 1e-12) &&
    near(noPush.z, 0.1 * 0.98 * 0.96, 1e-12), JSON.stringify(noPush));
  const tiny = { type: 2, push: { x: 0.0002, y: 0, z: 0 } };
  const rTiny = applyNaturalSlowdown263(s, 9, tiny, { x: 0.2, y: 0, z: 0 }, false);
  ok('furnace push below 1e-7 uses the 0.98 branch and does not project push',
    near(rTiny.x, 0.2 * 0.98 * 0.96, 1e-12) && near(tiny.push.x, 0.0002, 1e-12), JSON.stringify(rTiny));
}
{
  // Push (0.5, 0.5) projected onto delta (0.2, 0): normalized direction
  // (1, 0) scaled to push length sqrt(0.5) = 0.70710678.
  const s = makeServer();
  const cart = { type: 2, push: { x: 0.5, y: 0, z: 0.5 } };
  const r = applyNaturalSlowdown263(s, 9, cart, { x: 0.2, y: 0, z: 0 }, false);
  const plen = Math.SQRT1_2;
  ok('furnace push projects onto movement direction and keeps push length',
    near(cart.push.x, plen, 1e-12) && near(cart.push.z, 0, 1e-12), JSON.stringify(cart.push));
  ok('furnace new delta = (delta*0.8 + projectedPush) then super 0.96',
    near(r.x, (0.2 * 0.8 + plen) * 0.96, 1e-12) && near(r.z, 0, 1e-12), JSON.stringify(r));
}
{
  const s = makeServer();
  const cart = { type: 2, push: { x: 0.005, y: 0, z: 0 } };
  const r = applyNaturalSlowdown263(s, 9, cart, { x: 0.2, y: 0, z: 0 }, false);
  ok('furnace push with lengthSqr <= 1e-4 is not projected',
    near(cart.push.x, 0.005, 1e-12) && near(r.x, (0.16 + 0.005) * 0.96, 1e-12), JSON.stringify(r));
  const cart2 = { type: 2, push: { x: 0.5, y: 0, z: 0 } };
  const r2 = applyNaturalSlowdown263(s, 9, cart2, { x: 0.01, y: 0, z: 0 }, false);
  ok('furnace push with movement lengthSqr <= 0.001 is not projected',
    near(cart2.push.x, 0.5, 1e-12) && near(r2.x, (0.008 + 0.5) * 0.96, 1e-12), JSON.stringify(r2));
}
{
  const s = makeServer();
  const cart = { type: 2, push: { x: 0.5, y: 0, z: 0 } };
  const r = applyNaturalSlowdown263(s, 9, cart, { x: 0.2, y: 0, z: 0 }, true);
  ok('furnace push in water scales new delta by 0.1, then super factor 0.96*0.95',
    near(r.x, (0.2 * 0.8 + 0.5) * 0.1 * 0.96 * 0.95, 1e-12), JSON.stringify(r));
  ok('furnace max speed = 0.2 land / 0.15 water; base = 0.4 land / 0.2 water',
    cartMaxSpeed263({ type: 2 }, false) === 0.2 && near(cartMaxSpeed263({ type: 2 }, true), 0.15, 1e-12) &&
    cartMaxSpeed263({ type: 0 }, false) === 0.4 && cartMaxSpeed263({ type: 0 }, true) === 0.2);
}

// ---- 4. Furnace addFuel, tick, max speed, persistence ----------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 1)); // plain east_west rail
  const c = makeCart263(CART_TYPES263[2], 5.5, 64.35, 5.5);
  s.carts.set(50, c);
  s.sinv.main[0] = item(263, 3);
  s.pos = { x: 1.5, y: 64.35, z: 1.5 };
  fuelCart263(s, 50);
  ok('addFuel sets fuel +3600 and raw horizontal push (cart - player), not normalized',
    c.fuel === 3600 && near(c.push.x, 4, 1e-12) && near(c.push.z, 4, 1e-12) && c.push.y === 0, JSON.stringify(c.push));
  ok('addFuel does not change velocity immediately', c.vx === 0 && c.vz === 0);
  ok('addFuel consumes one fuel item', s.sinv.main[0].count === 2);
  c.vx = 0.2; c.vz = 0; c.x = 5.5; c.z = 5.5; c.y = 64.35;
  // Furnace land max speed is 0.2, and movement is clamped to it per tick.
  const x0 = c.x;
  cartMove263(s, 50, c);
  ok('furnace cart moves at most 0.2 on land and burns one fuel tick',
    near(c.x - x0, 0.2, 1e-9) && c.fuel === 3599, JSON.stringify({ dx: c.x - x0, fuel: c.fuel }));
  ok('furnace applyNaturalSlowdown stores real push propulsion (0.96 super factor)',
    near(c.vx, (0.2 * 0.8 + Math.hypot(4, 4)) * 0.96, 1e-9) && near(c.vz, 0, 1e-9),
    JSON.stringify({ vx: c.vx, vz: c.vz }));
}
{
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 1));
  const c = makeCart263(CART_TYPES263[2], 5.5, 64.35, 5.5, { fuel: 1, push: { x: 1, y: 0, z: 0 }, vx: 0, id: 51, eid: 51 });
  cartMove263(s, 51, c);
  ok('furnace fuel reaching 0 clears push after the tick and sends fuel=false metadata',
    c.fuel === 0 && c.push.x === 0 && c.push.z === 0 && cartMetaValues263(c).DATA_ID_FUEL === false &&
    s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === 51), JSON.stringify(c.push));
  s.sent.length = 0;
  s.setBlock(5, 64, 5, 0); // remove rail (off rail)
  const off = makeCart263(CART_TYPES263[2], 5.5, 65.35, 5.5, { fuel: 2, push: { x: 1, y: 0, z: 0 } });
  cartMove263(s, 52, off);
  ok('furnace fuel ticks down off-rail too (2 -> 1), keeping push while fuel > 0',
    off.fuel === 1 && near(off.push.x, 1, 1e-12), JSON.stringify({ fuel: off.fuel, push: off.push }));
}
{
  const s = makeServer();
  s.setBlock(5, 64, 5, R(66, 1));
  const c = makeCart263(CART_TYPES263[2], 5.5, 64.35, 5.5, { vx: 1, vz: 0, fuel: 10, push: { x: 0, y: 0, z: 0 } });
  s.carts.set(53, c);
  cartMove263(s, 53, c);
  ok('furnace cart without push still moves at most 0.2 per tick on land',
    near(c.x, 5.7, 1e-9), String(c.x));
  s.setBlock(5, 64, 5, R(8)); // water in the cart cell, rail stays at y=64? put below
  s.setBlock(5, 63, 5, R(66, 1));
  s.setBlock(5, 64, 5, R(8));
  const w = makeCart263(CART_TYPES263[2], 5.5, 64.35, 5.5, { vx: 1, vz: 0, fuel: 10 });
  const x0 = w.x;
  cartMove263(s, 54, w);
  ok('furnace cart in water moves at most 0.15 per tick (0.2 * 0.75)',
    near(w.x - x0, 0.15, 1e-9), String(w.x - x0));
}
{
  const s = makeServer();
  const c = makeCart263(CART_TYPES263[2], 5.5, 64.35, 5.5, { fuel: 10, push: { x: 0.5, y: 0, z: -0.25 }, onGround: true });
  s.carts.set(60, c);
  const n = cartNbt263(c);
  ok('cart NBT stores real MinecartFurnace PushX/PushZ and Fuel',
    n.PushX === 0.5 && n.PushZ === -0.25 && n.Fuel === 10, JSON.stringify({ PushX: n.PushX, PushZ: n.PushZ, Fuel: n.Fuel }));
  c.onRails = true;
  const packed = JSON.parse(JSON.stringify(packCarts263(s)));
  const s2 = makeServer();
  loadCarts263(s2, packed);
  const c2 = [...s2.carts.values()][0];
  ok('pack/load round-trips furnace push and onGround/onRails state',
    near(c2.push.x, 0.5, 1e-12) && near(c2.push.z, -0.25, 1e-12) && c2.fuel === 10 &&
    c2.onGround === true && c2.onRails === true, JSON.stringify({ push: c2.push, fuel: c2.fuel, onGround: c2.onGround }));
}

console.log(`minecart-physics263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
