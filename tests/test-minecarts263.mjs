// Real 26.3 minecarts: all 7 types, placement, ride, rail physics, drops and
// contents (chest, hopper, furnace, TNT, spawner, command block), wire fields,
// persistence and chunk NBT summary.
// Run: node tests/test-minecarts263.mjs
import fs from 'node:fs';
import {
  CART_TYPES263, cartInfoForType, cartInfoForStack, cartTypeOf263, cartItemOf263,
  cartEntity263, cartKindName263, cartSpawnPacket, makeCart263,
  spawnCarts263, spawnCmdCart263, summonCart263, placeCart263,
  useCart263, openCartChest263, syncCartWindows263, cartSlotsAt263, suckCart263,
  fuelCart263, tryBoardCart263, dismountCart263, cartPunch263, cartBreak263,
  cartDropItemName263, cartMove263, cartDerailed263, spawnerCartTick263,
  cartsTick263, packCarts263, loadCarts263, cartNbt263, railInfoAt263, railPos263,
} from '../app/js/local/vanilla26/minecarts263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initIds263, stateWith263 } from '../app/js/modules/shared.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const entities263 = load('app/data/mc263-entities.json');
const items263 = load('app/data/mc263-items.json');
const rawItems = load('app/data/items.json');
const ITEMS = rawItems.items || rawItems;
initEntities263(entities263);
const E = entities263.entities;
const I263 = items263.items || items263;

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return true; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const bare = (n) => String(n || '').replace(/^minecraft:/, '');
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ---- fake server -----------------------------------------------------------
function makeServer() {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], drops: new Map(), dropLog: [], carts: new Map(), nextEid: 1000, tickN: 1,
    pos: { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true },
    rules: { doEntityDrops: true }, gameMode: 0, health: 20, creative: false,
    ridingCart: -1, ridingBoat: -1, ridingHorse: -1, ridingPig: -1,
    sinv: { main: new Array(36).fill(null) }, stackSize: new Map(),
    explosions: [], cmdbCalls: [], rsDetect: null, statLog: null, achs: [],
    game: { heldSlot: 0, handlePacket() {}, items: { maxStack: () => 64 } },
    world,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); return true; },
    blockDef(id) { return { boundingBox: (id === 0 || id === 27 || id === 28 || id === 66 || id === 157) ? 'empty' : 'block' }; },
    isRailAt(x, y, z) { const id = (this.getBlock(x, y, z) >> 4) & 0xfff; return id === 66 || id === 27 || id === 28 || id === 157; },
    isCreative() { return !!this.creative; },
    syncInventory() { this.synced = (this.synced || 0) + 1; },
    markDirty() { this.dirty = (this.dirty || 0) + 1; },
    stat(name, n) { this.statLog = { name, n }; return typeof n === 'number' ? n : 0; },
    achUnlock(a) { this.achs.push(a); },
    spawnDrop(x, y, z, item) {
      const id = this.nextEid++;
      const it = { ...item };
      this.drops.set(id, { x, y, z, item: it, vx: 0, vy: 0, vz: 0, age: 0 });
      this.dropLog.push(it);
      return id;
    },
    itemId263ForDrop(name) {
      const row = ITEMS.find((it) => it.name === bare(name));
      return row ? row.id : null;
    },
    explode(x, y, z, power) { this.explosions.push({ x, y, z, power }); },
    cmdbExec(x, y, z, id) { this.cmdbCmds = (this.cmdbCmds || 0) + 1; this.cmdbCalls.push(id); },
    notifyRS() {}, chunkLoaded() { return true; },
    hopperInv() { return null; }, moveOneView() { return false; }, hopperPullIdx() { return 0; },
  };
  s.sinv.game = s.game;
  s.game.inventory = s.sinv;
  return s;
}
const item = (id, count = 1, damage = 0, nbt = null) => ({ id, count, damage, nbt });
const dropNames = (s, from = 0) => s.dropLog.slice(from).map((it) => {
  const row = ITEMS.find((r) => r.id === it.id);
  return row ? row.name : 'row' + it.id;
});
const lastSpawn = (s) => [...s.sent].reverse().find((p) => p.name === 'spawn_entity' && p.type === 10);

// ---- 1. registry counts, ids and dimensions --------------------------------
ok('7 minecart entity types', CART_TYPES263.length === 7, String(CART_TYPES263.length));
ok('mc263 registry has 161 entity types', E.length === 161, String(E.length));
ok('7 cart entity names in 26.3 registry', E.filter((e) => /minecart/.test(e.name) && e.name !== 'minecart' ? true : e.name === 'minecart').length === 7);
const EXPECT = [
  [0, 'minecart', 86, 'minecart', 966, 328],
  [1, 'chest_minecart', 25, 'chest_minecart', 967, 342],
  [2, 'furnace_minecart', 57, 'furnace_minecart', 968, 343],
  [3, 'tnt_minecart', 137, 'tnt_minecart', 969, 407],
  [4, 'spawner_minecart', 125, null, null, null],
  [5, 'hopper_minecart', 66, 'hopper_minecart', 970, 408],
  [6, 'command_block_minecart', 29, 'command_block_minecart', 1414, 422],
];
for (const [type, name, id, itemName, item263, legacy] of EXPECT) {
  const c = cartInfoForType(type);
  const reg = getEntity263ByName(name);
  ok(`cart ${type} ${name} exists`, !!c && !!reg, JSON.stringify(c && { kind: c.kind, name: c.entityName }));
  if (!c || !reg) continue;
  ok(`cart ${type} kind/name`, c.kind === name && c.entityName === name && c.entity.fullName === 'minecraft:' + name);
  ok(`cart ${type} 26.3 id`, c.entityId === id && c.entity.id === id && reg.id === id, `${c.entityId}/${reg.id}`);
  ok(`cart ${type} 26.3 size 0.98x0.7`, c.width === reg.width && c.height === reg.height && c.width === 0.98 && c.height === 0.7);
  const e263 = cartEntity263({ type });
  ok(`cart ${type} entity263 helper`, e263.id === id && e263.name === name && e263.width === 0.98 && e263.height === 0.7 && e263.type === 'other');
  if (itemName) {
    const ri = I263.find((it) => it.name === itemName);
    const live = ITEMS.find((it) => it.id === legacy);
    ok(`cart ${type} item ${itemName} 26.3 id ${item263}`, !!ri && ri.id === item263 && c.item263Id === item263, JSON.stringify(ri));
    ok(`cart ${type} live item row ${legacy}`, !!live && bare(live.name) === itemName && c.legacyItem === legacy && c.rowId === legacy, JSON.stringify(live));
    ok(`cart ${type} obtainable`, c.obtainable === true);
  } else {
    ok(`cart ${type} ${name} has no 26.3 item`, !I263.some((it) => it.name === 'spawner_minecart') && c.itemName === null && !c.obtainable);
  }
}
ok('6 obtainable cart items', CART_TYPES263.filter((c) => c.obtainable).length === 6);
ok('cartTypeOf263 legacy ids', cartTypeOf263(328) === 0 && cartTypeOf263(342) === 1 && cartTypeOf263(343) === 2 && cartTypeOf263(407) === 3 && cartTypeOf263(408) === 5 && cartTypeOf263(422) === 6);
ok('cartItemOf263 legacy ids', cartItemOf263(0) === 328 && cartItemOf263(1) === 342 && cartItemOf263(2) === 343 && cartItemOf263(3) === 407 && cartItemOf263(5) === 408 && cartItemOf263(6) === 422);
ok('cartInfoForStack by name', cartInfoForStack({ name: 'chest_minecart' })?.type === 1 && cartInfoForStack('hopper_minecart')?.type === 5);
ok('cartInfoForStack by itemId263', cartInfoForStack({ itemId263: 968 })?.kind === 'furnace_minecart' && cartInfoForStack({ itemId263: 1414 })?.kind === 'command_block_minecart');
ok('cartInfoForStack rejects spawner cart and unknown', cartInfoForStack({ name: 'spawner_minecart' }) === null && cartInfoForStack({ name: 'not_a_cart' }) === null && cartInfoForStack(null) === null);

// ---- 2. placement consumes the right item and sends real 26.3 fields -------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 66 << 4); // plain rail at (5,64,5)
  for (const c of CART_TYPES263) {
    if (!c.obtainable) continue;
    s.sent.length = 0;
    s.sinv.main[0] = item(c.legacyItem);
    const placed = placeCart263(s, 5, 64, 5, c.legacyItem);
    const pk = lastSpawn(s);
    ok(`place ${c.kind} returns true`, placed === true);
    ok(`place ${c.kind} makes a cart`, s.carts.size === 1);
    const [id, cart] = [...s.carts][0];
    ok(`place ${c.kind} cart record`, cart.type === c.type && cart.kind === c.kind && cart.entityName === c.entityName && cart.entityId === c.entityId);
    ok(`place ${c.kind} slot count`, c.slots ? Array.isArray(cart.slots) && cart.slots.length === c.slots : cart.slots === null);
    ok(`place ${c.kind} spawn packet legacy shape`, !!pk && pk.type === 10 && pk.objectData === c.type && pk.entityId === id && pk.yaw === 0);
    ok(`place ${c.kind} spawn packet 26.3 fields`, !!pk && pk.name263 === 'minecraft:' + c.kind && pk.cartKind === c.kind && pk.entity263.id === c.entityId && pk.entity263.name === c.kind && pk.entity263.width === 0.98 && pk.entity263.height === 0.7);
    ok(`place ${c.kind} consumed item`, s.sinv.main[0] === null && s.nextEid > id);
    s.carts.clear();
  }
  // canonical 26.3 stack names / itemId263 also place
  s.sinv.main[0] = { id: 0, name: 'minecart', count: 1, damage: 0, nbt: null };
  ok('place by 26.3 name', placeCart263(s, 5, 64, 5, s.sinv.main[0]) === true && [...s.carts.values()][0]?.type === 0);
  s.carts.clear();
  s.sinv.main[0] = { id: 0, itemId263: 969, count: 1, damage: 0, nbt: null };
  ok('place by itemId263', placeCart263(s, 5, 64, 5, s.sinv.main[0]) === true && [...s.carts.values()][0]?.type === 3);
  s.carts.clear();
  ok('rail required', placeCart263(s, 9, 64, 9, 328) === false);
  ok('spawner cart cannot be placed from an item', placeCart263(s, 5, 64, 5, { name: 'spawner_minecart' }) === false);
  // creative does not consume
  s.creative = true;
  s.sinv.main[0] = item(342, 2);
  placeCart263(s, 5, 64, 5, 342);
  ok('creative placement keeps the stack', s.sinv.main[0] && s.sinv.main[0].count === 2);
  s.creative = false;
}

// ---- 3. /summon path, command cart, spawner cart ---------------------------
{
  const s = makeServer();
  const cmd = spawnCmdCart263(s, 1, 65, 1);
  const pk = lastSpawn(s);
  ok('spawnCmdCart record', cmd.type === 6 && cmd.kind === 'command_block_minecart' && cmd.x === 1.5 && cmd.z === 1.5);
  ok('spawnCmdCart packet', pk && pk.objectData === 6 && pk.name263 === 'minecraft:command_block_minecart' && pk.entity263.id === 29);
  ok('spawnCmdCart metadata 13/14 (command name, last output)', pk && pk.metadata && pk.metadata[13] === '' && pk.metadata[14] === '');
  for (const [name, type] of [['minecart', 0], ['chest_minecart', 1], ['furnace_minecart', 2], ['tnt_minecart', 3], ['spawner_minecart', 4], ['hopper_minecart', 5], ['command_block_minecart', 6]]) {
    s.carts.clear(); s.sent.length = 0;
    const c = summonCart263(s, name, 2, 65, 2);
    ok(`summon ${name}`, !!c && c.type === type && lastSpawn(s)?.objectData === type && lastSpawn(s)?.entity263.id === EXPECT[type][2]);
  }
  ok('summon unknown cart null', summonCart263(s, 'not_a_cart', 0, 64, 0) === null);

  // spawnCarts263 re-emits persisted carts with ids kept, command metadata
  s.carts.clear(); s.sent.length = 0;
  s.carts.set(2001, makeCart263(cartInfoForType(1), 1.5, 64.35, 1.5));
  s.carts.set(2002, makeCart263(cartInfoForType(6), 2.5, 64.35, 2.5, { cmd: 'say hi', cmdOut: 'ok' }));
  spawnCarts263(s);
  const sp = s.sent.filter((p) => p.name === 'spawn_entity');
  ok('spawnCarts emits every cart', sp.length === 2 && sp[0].entityId === 2001 && sp[1].entityId === 2002);
  ok('spawnCarts real 26.3 fields', sp[0].name263 === 'minecraft:chest_minecart' && sp[0].entity263.id === 25 && sp[1].entity263.id === 29);
  ok('spawnCarts bumps nextEid', s.nextEid >= 2003, String(s.nextEid));
  ok('spawnCarts command metadata on the spawn packet (indices 13/14)', sp[1].metadata && sp[1].metadata[13] === 'say hi' && sp[1].metadata[14] === 'ok', JSON.stringify(sp[1].metadata));
}

// ---- 4. ride, dismount, chest window, contents -----------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 66 << 4);
  s.sinv.main[0] = item(328);
  placeCart263(s, 5, 64, 5, 328);
  const [id, cart] = [...s.carts][0];
  s.pos = { x: cart.x, y: cart.y, z: cart.z, yaw: 0, pitch: 0 };
  s.sent.length = 0;
  useCart263(s, id, 0);
  ok('ride minecart attaches the player', s.ridingCart === id && s.sent.some((p) => p.name === 'attach_entity' && p.vehicleId === id));
  ok('ride keeps the cart when a passenger is added', s.carts.has(id));
  dismountCart263(s);
  ok('dismount detaches', s.ridingCart === -1 && s.sent.some((p) => p.name === 'attach_entity' && p.vehicleId === -1));
  ok('dismount moves the player out', typeof s.pos.x === 'number' && s.pos.y >= 64);

  // chest cart window 27 slots
  s.carts.clear();
  const cc = summonCart263(s, 'chest_minecart', 7, 64, 7);
  const cid = [...s.carts.keys()][0];
  cc.slots[0] = item(1, 5);
  s.sent.length = 0;
  useCart263(s, cid, 0);
  const ow = s.sent.find((p) => p.name === 'open_window');
  ok('chest cart opens a 27-slot window', !!ow && ow.windowId === 11 && ow.slotCount === 27 && ow.inventoryType === 'minecraft:chest');
  ok('chest window slots include contents', s.openWin && s.openWin.cartKey === cid && s.openWin.win.get(0)?.id === 1 && s.openWin.win.get(0)?.count === 5);
  cc.slots[1] = item(3, 2);
  s.sent.length = 0;
  syncCartWindows263(s, cid);
  const wi = s.sent.find((p) => p.name === 'window_items');
  ok('syncCartWindows re-sends contents', !!wi && wi.items[1]?.id === 3 && wi.items[1]?.count === 2);
  ok('cartSlotsAt finds the chest cart', cartSlotsAt263(s, 7, 64, 7) === cc.slots);
  ok('cartSlotsAt null elsewhere', cartSlotsAt263(s, 8, 64, 8) === null);
}

// ---- 5. rail physics, powered rail, activator, TNT fuse, command cart ------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, (27 << 4) | 8 | 1); // powered straight east-west rail (+x)
  s.setBlock(4, 64, 5, 1 << 4); // stone conductor west of the powered rail
  const c = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5);
  s.carts.set(1500, c);
  s.nextEid = 2000;
  const x0 = c.x;
  cartMove263(s, 1500, c);
  ok('powered rail starts from rest via west redstone conductor', near(c.x, x0, 1e-12) && near(c.vx, 0.02, 1e-12) && near(c.y, 64.35, 1e-12), `x=${c.x} vx=${c.vx}`);
  cartMove263(s, 1500, c);
  ok('powered rail moves on the next tick and snaps y/yaw', c.x > x0 && near(c.y, 64.35, 1e-12) && Math.abs(c.vy) < 1e-9 && Math.abs(c.yaw) === 90, `x=${c.x} vx=${c.vx} yaw=${c.yaw}`);
  let maxStep = 0;
  for (let i = 0; i < 30; i++) {
    s.tickN++;
    s.setBlock(Math.floor(c.x), 64, 5, (27 << 4) | 8 | 1);
    const px = c.x, pz = c.z;
    cartMove263(s, 1500, c);
    maxStep = Math.max(maxStep, Math.hypot(c.x - px, c.z - pz));
  }
  ok('cart moves at most 0.4 per tick on a powered rail', maxStep <= 0.4 + 1e-9 && maxStep > 0.1, String(maxStep));
  ok('cart turn progress teleport packets', s.sent.some((p) => p.name === 'entity_teleport' && p.entityId === 1500));
  // off the rails: derails and rests on solid floor
  const d = makeCart263(cartInfoForType(0), 30.5, 70.35, 30.5, { vx: 0.1 });
  s.setBlock(30, 69, 30, 1 << 4); // stone floor below
  cartDerailed263(s, 1501, d);
  ok('derailed cart falls and keeps state finite', Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.z) && d.vy <= 0);
  s.setBlock(30, 69, 30, 1 << 4);
  d.y = 70.1; d.vy = -0.2;
  cartDerailed263(s, 1501, d);
  ok('derailed cart rests on the floor', Math.abs(d.y - 70) < 1e-6 && d.vy === 0 && d.onGround === true, JSON.stringify({ y: d.y, vy: d.vy }));

  // TNT cart ignites on powered activator rail
  s.carts.clear(); s.sent.length = 0;
  s.setBlock(10, 64, 10, (157 << 4) | 8 | 1);
  const t = makeCart263(cartInfoForType(3), 10.5, 64.35, 10.5);
  s.carts.set(1600, t);
  cartMove263(s, 1600, t);
  ok('activator rail primes the TNT cart (fuse 80)', t.fuse === 80 && s.sent.some((p) => p.name === 'named_sound_effect'));
  // command cart runs its command on activator rail every 4 ticks
  s.carts.clear(); s.cmdbCalls.length = 0; s.cmdbCmds = 0;
  const cmd = makeCart263(cartInfoForType(6), 10.5, 64.35, 10.5, { cmd: 'say hi', age: 4 });
  s.carts.set(1601, cmd);
  s.setBlock(10, 64, 10, (157 << 4) | 8 | 1);
  cartMove263(s, 1601, cmd);
  ok('command cart runs on powered activator rail', s.cmdbCalls.length === 1 && s.cmdbCalls[0] === 1601);
  cmd.age = 5;
  cartMove263(s, 1601, cmd);
  ok('command cart waits 4 ticks between runs', s.cmdbCalls.length === 1);
  // command-block cart interact: never boards; calls an editor hook if the server has one
  s.carts.clear(); s.ridingCart = -1; s.sent.length = 0;
  const cc2 = summonCart263(s, 'command_block_minecart', 10, 64, 10);
  const ccid = [...s.carts.keys()][0];
  s.pos = { x: cc2.x, y: cc2.y, z: cc2.z, yaw: 0, pitch: 0 };
  useCart263(s, ccid, 0);
  ok('command cart does not board the player without an editor hook', s.ridingCart === -1 && !s.sent.some((p) => p.name === 'attach_entity'));
  let opened = null; s.openCmdCart = (id) => { opened = id; };
  useCart263(s, ccid, 0);
  ok('command cart calls a server command editor hook when present', opened === ccid && s.ridingCart === -1);
  delete s.openCmdCart;

  // TNT fuse counts down, explodes with power 4 and drops nothing
  s.carts.clear(); s.dropLog.length = 0; s.explosions.length = 0;
  const tx = makeCart263(cartInfoForType(3), 5.5, 64.35, 5.5);
  s.setBlock(5, 64, 5, (27 << 4) | 1);
  s.carts.set(1700, tx);
  tx.fuse = 2;
  s.pos = { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0 };
  s.tickN = 10;
  cartsTick263(s);
  ok('TNT fuse ticks down', s.carts.has(1700) && tx.fuse === 1);
  cartsTick263(s);
  ok('TNT cart explodes at fuse 0 with power 4', s.explosions.length === 1 && s.explosions[0].power === 4);
  ok('exploded TNT cart drops nothing', !s.carts.has(1700) && s.dropLog.length === 0);
  ok('exploded TNT cart sends entity_destroy', s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(1700)));
}

// ---- 5b. OldMinecartBehavior rail geometry, exits, slopes, conductors ------
{
  const shapes10 = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north',
    'ascending_south', 'south_east', 'south_west', 'north_west', 'north_east'];
  const shapes6 = ['north_south', 'east_west', 'ascending_east', 'ascending_west', 'ascending_north', 'ascending_south'];
  const mapSrv = makeServer();
  for (let m = 0; m < 10; m++) {
    mapSrv.setBlock(5, 64, 5, (66 << 4) | m);
    const info = railInfoAt263(mapSrv, 5, 64, 5);
    ok(`rail meta ${m} maps to ${shapes10[m]}`, info && info.kind === 'rail' && info.shape === shapes10[m] && info.powered === false, JSON.stringify(info));
  }
  for (const [rid, kind] of [[27, 'powered_rail'], [28, 'detector_rail'], [157, 'activator_rail']]) {
    for (let m = 0; m < 16; m++) {
      mapSrv.setBlock(5, 64, 5, (rid << 4) | m);
      const info = railInfoAt263(mapSrv, 5, 64, 5);
      const expected = shapes6[m & 7] || 'north_south';
      ok(`${kind} meta ${m} shape/powered`, info && info.kind === kind && info.shape === expected && info.powered === ((m & 8) !== 0), JSON.stringify(info));
    }
  }
  // Real getPos: flat, curve projection/overshoot, all four slopes.
  const ps = makeServer();
  ps.setBlock(5, 64, 5, (66 << 4) | 1); // east_west
  const pFlat = railPos263(ps, 5.25, 64.35, 5.75);
  ok('railPos flat east_west snaps to z=5.5 and y=64.0625', pFlat && near(pFlat.x, 5.25) && near(pFlat.y, 64.0625) && near(pFlat.z, 5.5), JSON.stringify(pFlat));
  ps.setBlock(5, 64, 5, (66 << 4) | 6); // south_east
  const pCurve = railPos263(ps, 5.75, 64.35, 5.75);
  ok('railPos curve center keeps (5.75, 5.75)', pCurve && near(pCurve.x, 5.75) && near(pCurve.y, 64.0625) && near(pCurve.z, 5.75), JSON.stringify(pCurve));
  const pOver = railPos263(ps, 5.95, 64.35, 5.0);
  ok('railPos curve projects along the exit line (6.225, 5.275)', pOver && near(pOver.x, 6.225) && near(pOver.z, 5.275), JSON.stringify(pOver));
  ps.setBlock(5, 64, 5, (66 << 4) | 2); // ascending_east
  const pAE = railPos263(ps, 5.25, 64.35, 5.5);
  ok('railPos ascending_east raises y by progress (64.3125)', pAE && near(pAE.x, 5.25) && near(pAE.y, 64.3125) && near(pAE.z, 5.5), JSON.stringify(pAE));
  ps.setBlock(5, 64, 5, (66 << 4) | 3); // ascending_west
  const pAW = railPos263(ps, 5.25, 64.35, 5.5);
  ok('railPos ascending_west raises y by 1-progress (64.8125)', pAW && near(pAW.y, 64.8125), JSON.stringify(pAW));
  ps.setBlock(5, 64, 5, (66 << 4) | 4); // ascending_north
  const pAN = railPos263(ps, 5.5, 64.35, 5.25);
  ok('railPos ascending_north raises y by 1-progress (64.8125)', pAN && near(pAN.z, 5.25) && near(pAN.y, 64.8125), JSON.stringify(pAN));
  ps.setBlock(5, 64, 5, (66 << 4) | 5); // ascending_south
  const pAS = railPos263(ps, 5.5, 64.35, 5.25);
  ok('railPos ascending_south raises y by progress (64.3125)', pAS && near(pAS.y, 64.3125), JSON.stringify(pAS));
  ok('railPos returns null off the rails', railPos263(ps, 9.5, 64.35, 9.5) === null);

  // Curve move: exit line flips against current velocity and turns the cart.
  const cs = makeServer();
  cs.setBlock(5, 64, 5, (66 << 4) | 6); // south_east
  const cc = makeCart263(cartInfoForType(0), 5.75, 64.35, 5.75, { vz: 0.2 });
  cs.carts.set(2100, cc);
  cartMove263(cs, 2100, cc);
  ok('curve keeps magnitude/√2 per axis and turns south-east travel to -x/+z',
    near(cc.vx, -0.2 * Math.SQRT1_2 * 0.96, 1e-9) && near(cc.vz, 0.2 * Math.SQRT1_2 * 0.96, 1e-9) && cc.x < 5.75 && cc.z > 5.75,
    JSON.stringify({ x: cc.x, z: cc.z, vx: cc.vx, vz: cc.vz }));
  ok('curve keeps stored engine y at rail surface + 0.2875 (64.35)', near(cc.y, 64.35, 1e-9), String(cc.y));

  // Ascending east from rest: slide speed rolls the cart west/downhill.
  const ss = makeServer();
  ss.setBlock(5, 64, 5, (66 << 4) | 2); // ascending_east
  const sStart = railPos263(ss, 5.25, 64.35, 5.5);
  const sc = makeCart263(cartInfoForType(0), 5.25, sStart.y + 0.2875, 5.5);
  ss.carts.set(2200, sc);
  cartMove263(ss, 2200, sc);
  ok('ascending_east from rest adds -slideSpeed and rolls west', sc.vx < 0 && sc.x < 5.25 && near(sc.y, 64.3046875 + 0.2875, 1e-6), JSON.stringify({ x: sc.x, y: sc.y, vx: sc.vx }));

  // Slope exit height: ascending_east top exit moves onto the upper rail.
  const us = makeServer();
  us.setBlock(5, 64, 5, (66 << 4) | 2); // ascending_east
  us.setBlock(6, 65, 5, (66 << 4) | 1); // upper flat east_west rail
  const uStart = railPos263(us, 5.95, 64.35, 5.5);
  const uc = makeCart263(cartInfoForType(0), 5.95, uStart.y + 0.2875, 5.5, { vx: 0.3 });
  us.carts.set(2300, uc);
  cartMove263(us, 2300, uc);
  ok('ascending_east top exit crosses to the upper rail at y 65.35', uc.x > 6 && near(uc.y, 65.35, 1e-6) && uc.vx > 0, JSON.stringify({ x: uc.x, y: uc.y, vx: uc.vx }));

  // Slope exit height: ascending_east west (lower) exit drops to y 64.35.
  const ds = makeServer();
  ds.setBlock(5, 64, 5, (66 << 4) | 2); // ascending_east
  ds.setBlock(4, 64, 5, (66 << 4) | 1); // lower flat west rail
  const dStart = railPos263(ds, 5.05, 64.35, 5.5);
  const dc = makeCart263(cartInfoForType(0), 5.05, dStart.y + 0.2875, 5.5, { vx: -0.2 });
  ds.carts.set(2400, dc);
  cartMove263(ds, 2400, dc);
  ok('ascending_east lower exit drops to the west rail at y 64.35', dc.x < 5 && near(dc.y, 64.35, 1e-6) && dc.vx < 0, JSON.stringify({ x: dc.x, y: dc.y, vx: dc.vx }));

  // Redstone conductor start direction on a powered rail from rest.
  const power = (shapeMeta, conductor, vx = 0, vz = 0) => {
    const p = makeServer();
    p.setBlock(5, 64, 5, (27 << 4) | 8 | shapeMeta);
    if (conductor) p.setBlock(conductor[0], conductor[1], conductor[2], 1 << 4);
    const cart = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5, { vx, vz });
    p.carts.set(2500, cart);
    cartMove263(p, 2500, cart);
    return cart;
  };
  const pwWest = power(1, [4, 64, 5]);
  ok('powered east_west + west conductor starts +0.02 x', near(pwWest.vx, 0.02, 1e-12) && near(pwWest.vz, 0, 1e-12), `${pwWest.vx},${pwWest.vz}`);
  const pwEast = power(1, [6, 64, 5]);
  ok('powered east_west + east conductor starts -0.02 x', near(pwEast.vx, -0.02, 1e-12) && near(pwEast.vz, 0, 1e-12), `${pwEast.vx},${pwEast.vz}`);
  const pwNone = power(1, null);
  ok('powered east_west with no conductor stays still', near(pwNone.vx, 0, 1e-12) && near(pwNone.vz, 0, 1e-12), `${pwNone.vx},${pwNone.vz}`);
  const pwNorth = power(0, [5, 64, 4]);
  ok('powered north_south + north conductor starts +0.02 z', near(pwNorth.vx, 0, 1e-12) && near(pwNorth.vz, 0.02, 1e-12), `${pwNorth.vx},${pwNorth.vz}`);
  const pwSouth = power(0, [5, 64, 6]);
  ok('powered north_south + south conductor starts -0.02 z', near(pwSouth.vx, 0, 1e-12) && near(pwSouth.vz, -0.02, 1e-12), `${pwSouth.vx},${pwSouth.vz}`);

  // Unpowered powered rail: halts speed below 0.03, halves faster carts.
  const hs = makeServer();
  hs.setBlock(5, 64, 5, (27 << 4) | 1); // powered=false east_west
  const hc = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5, { vx: 0.2 });
  hs.carts.set(2600, hc);
  cartMove263(hs, 2600, hc);
  ok('unpowered powered rail halves 0.2 to 0.2*0.5*0.96=0.096', near(hc.vx, 0.096, 1e-9), String(hc.vx));
  const hc0 = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5);
  hs.carts.set(2601, hc0);
  cartMove263(hs, 2601, hc0);
  ok('unpowered powered rail stops a cart below 0.03', hc0.vx === 0 && hc0.vz === 0, `${hc0.vx},${hc0.vz}`);

  // Detector occupancy marker and rail-below-only lookup (never rail above).
  const det = makeServer();
  det.setBlock(5, 64, 5, (28 << 4) | 1);
  const detC = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5);
  det.carts.set(2700, detC);
  cartMove263(det, 2700, detC);
  ok('detector rail sets cart railDet', detC.railDet === '5,64,5', String(detC.railDet));
  detC.x = 20.5; detC.z = 20.5; det.tickN = 3;
  cartMove263(det, 2700, detC);
  ok('leaving the detector rail clears railDet and derails', detC.railDet === null && detC.vy < 0, JSON.stringify({ railDet: detC.railDet, vy: detC.vy }));
  const above = makeServer();
  above.setBlock(5, 65, 5, (66 << 4) | 0); // rail only above the cart
  const ac = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5);
  above.carts.set(2800, ac);
  cartMove263(above, 2800, ac);
  ok('current rail lookup checks current cell or below, never the cell above', ac.vy < 0 && ac.y < 64.35, JSON.stringify({ y: ac.y, vy: ac.vy }));
}

// ---- 6. drops for every cart type + contents -------------------------------
{
  const s = makeServer();
  const expectDrops = {
    0: ['minecart'], 1: ['chest_minecart', 'stone'], 2: ['furnace_minecart'],
    3: ['tnt_minecart'], 4: ['minecart'], 5: ['hopper_minecart', 'stone'], 6: ['minecart'],
  };
  for (const info of CART_TYPES263) {
    s.carts.clear(); s.dropLog.length = 0;
    const c = summonCart263(s, info.kind, 3, 64, 3);
    const id = [...s.carts.keys()][0];
    if (c.slots) c.slots[0] = item(1, 3);
    cartBreak263(s, id, false);
    ok(`break ${info.kind} removes the cart`, !s.carts.has(id));
    const names = dropNames(s);
    ok(`break ${info.kind} drops ${expectDrops[info.type].join('+')}`, JSON.stringify(names) === JSON.stringify(expectDrops[info.type]), JSON.stringify(names));
    const pk = s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(id));
    ok(`break ${info.kind} destroys the entity`, pk);
  }
  // doEntityDrops=false suppresses drops
  s.carts.clear(); s.dropLog.length = 0; s.rules.doEntityDrops = false;
  const c = summonCart263(s, 'chest_minecart', 3, 64, 3);
  cartBreak263(s, [...s.carts.keys()][0], false);
  ok('doEntityDrops=false drops nothing', s.dropLog.length === 0);
  s.rules.doEntityDrops = true;
  // VehicleEntity.hurtServer: five unarmed hits (damage 10 each, >40 on hit 5)
  s.carts.clear(); s.dropLog.length = 0; s.sent.length = 0;
  summonCart263(s, 'minecart', 3, 64, 3);
  const pid = [...s.carts.keys()][0];
  for (let i = 0; i < 4; i++) cartPunch263(s, pid);
  ok('first four punches only wobble (DATA_ID_HURT 8 = 10, damage 40, hurt dir alternates)', s.carts.has(pid) && s.carts.get(pid).damageFloat === 40 && s.carts.get(pid).hurtDir === 1 && s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === pid && p.metadata[8] === 10));
  cartPunch263(s, pid);
  ok('fifth punch breaks and drops minecart', !s.carts.has(pid) && JSON.stringify(dropNames(s)) === JSON.stringify(['minecart']));
  // riding cart break ejects the player
  s.carts.clear(); s.ridingCart = -1;
  summonCart263(s, 'minecart', 3, 64, 3);
  const rid = [...s.carts.keys()][0];
  s.ridingCart = rid;
  s.pos = { x: 3.5, y: 64.35, z: 3.5, yaw: 0, pitch: 0 };
  cartBreak263(s, rid, false);
  ok('breaking the ridden cart ejects the player', s.ridingCart === -1 && s.pos.y >= 64.35);
}

// ---- 7. hopper suction, furnace fuel, spawner cart -------------------------
{
  const s = makeServer();
  s.setBlock(5, 64, 5, 66 << 4);
  s.sinv.main[0] = item(408);
  placeCart263(s, 5, 64, 5, 408);
  const [hid, hc] = [...s.carts][0];
  s.drops.set(9001, { x: hc.x + 0.2, y: hc.y + 0.5, z: hc.z, vx: 0, vy: 0, vz: 0, age: 1, item: item(1, 5) });
  s.sent.length = 0;
  suckCart263(s, hid, hc);
  ok('hopper cart sucks a nearby drop', hc.slots[0] && hc.slots[0].id === 1 && hc.slots[0].count === 5 && s.drops.size === 0);
  ok('hopper cart sends entity_destroy for the drop', s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(9001)));
  // stacks merge up to the item max
  s.drops.set(9002, { x: hc.x, y: hc.y + 0.5, z: hc.z, vx: 0, vy: 0, vz: 0, age: 1, item: item(1, 8) });
  s.stackSize.set(1, 64);
  suckCart263(s, hid, hc);
  ok('hopper cart merges stacks', hc.slots[0].count === 13 && s.drops.size === 0);
  // 26.3 MinecartHopper.activateMinecart: powered activator rail disables suction, unpowered enables it
  ok('hopper cart starts enabled', hc.enabled === true);
  s.setBlock(5, 64, 5, (157 << 4) | 8 | 1); // powered activator rail
  s.drops.set(9003, { x: hc.x, y: hc.y + 0.5, z: hc.z, vx: 0, vy: 0, vz: 0, age: 1, item: item(1, 2) });
  s.pos = { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0 };
  s.tickN = 1;
  cartsTick263(s);
  ok('powered activator rail disables hopper cart suction', hc.enabled === false && s.drops.has(9003));
  s.setBlock(5, 64, 5, (157 << 4) | 1); // unpowered activator rail
  cartsTick263(s);
  ok('unpowered activator rail re-enables hopper cart and it sucks again', hc.enabled === true && !s.drops.has(9003) && hc.slots[0].count === 15);

  // furnace cart: coal adds 3,600 fuel and pushes away, cap 32,000
  s.carts.clear();
  s.sinv.main[0] = item(343);
  placeCart263(s, 5, 64, 5, 343);
  const [fid, fc] = [...s.carts][0];
  s.sinv.main[0] = item(263, 3);
  s.pos = { x: 1.5, y: 64.35, z: 1.5 };
  fuelCart263(s, fid);
  ok('furnace cart +1 coal adds 3,600 fuel', fc.fuel === 3600, String(fc.fuel));
  ok('furnace cart consumes one coal', s.sinv.main[0] && s.sinv.main[0].count === 2);
  ok('furnace cart addFuel stores real horizontal push away from the player (no instant velocity)',
    near(fc.push.x, 4, 1e-9) && near(fc.push.z, 4, 1e-9) && fc.vx === 0 && fc.vz === 0,
    JSON.stringify({ push: fc.push, vx: fc.vx, vz: fc.vz }));
  s.sinv.main[0] = item(263, 1);
  fc.fuel = 32000;
  fuelCart263(s, fid);
  ok('furnace cart fuel caps at 32,000', fc.fuel === 32000 && s.sinv.main[0].count === 1);
  s.sinv.main[0] = item(1, 1);
  fuelCart263(s, fid);
  ok('furnace cart ignores non-fuel', fc.fuel === 32000 && s.sinv.main[0].count === 1);
  // furnace cart burns one fuel per rail tick; applyNaturalSlowdown adds real push
  s.setBlock(5, 64, 5, (27 << 4) | 8 | 1);
  fc.vx = 0.1; fc.vz = 0; fc.x = 5.5; fc.z = 5.5; fc.y = 64.35; fc.fuel = 10;
  fc.push = { x: 0.5, y: 0, z: 0 };
  cartMove263(s, fid, fc);
  ok('furnace cart burns fuel and applyNaturalSlowdown adds push', fc.fuel === 9 && fc.vx > 0.5, JSON.stringify({ fuel: fc.fuel, vx: fc.vx }));

  // spawner cart: empty SpawnData (26.3 BaseSpawner), 4 spawned once configured
  s.carts.clear();
  const sc = summonCart263(s, 'spawner_minecart', 12, 64, 12);
  const sid = [...s.carts.keys()][0];
  ok('spawner cart defaults (empty SpawnData, delay 20, 200..800, count 4)', sc.spawnType === null && sc.spawnDelay === 20 && sc.spawnCount === 4 && sc.spawnRange === 4 && sc.requiredPlayerRange === 16 && sc.maxNearbyEntities === 6 && sc.minSpawnDelay === 200 && sc.maxSpawnDelay === 800);
  s.pos = { x: 12.5, y: 64, z: 12.5 };
  const spawned = [];
  s.mobs = {
    list: new Map(),
    spawn(type, x, y, z) { const m = { id: spawned.length + 1, type, x, y, z }; spawned.push(m); this.list.set(m.id, m); return m; },
  };
  sc.spawnDelay = 1;
  spawnerCartTick263(s, sid, sc);
  ok('unconfigured spawner cart spawns nothing', spawned.length === 0, JSON.stringify(spawned));
  sc.spawnType = 90;
  sc.spawnDelay = 1;
  spawnerCartTick263(s, sid, sc);
  ok('spawner cart spawns 4 pigs', spawned.length === 4 && spawned.every((m) => m.type === 90), JSON.stringify(spawned.map((m) => m.type)));
  ok('spawner cart spawns inside its spawn range', spawned.every((m) => Math.hypot(m.x - sc.x, m.z - sc.z) <= 4 * Math.SQRT2 + 1e-9));
  ok('spawner cart resets delay 200..800', sc.spawnDelay >= 200 && sc.spawnDelay <= 800, String(sc.spawnDelay));
  // max nearby entities blocks more spawns
  const before = spawned.length;
  sc.spawnDelay = 1;
  sc.maxNearbyEntities = 2;
  spawnerCartTick263(s, sid, sc);
  ok('spawner cart respects max nearby entities', spawned.length === before);
  // player out of range: no spawn and short retry
  spawned.length = 0; sc.maxNearbyEntities = 6; sc.spawnDelay = 1;
  s.pos = { x: 100, y: 64, z: 100 };
  spawnerCartTick263(s, sid, sc);
  ok('spawner cart needs a player within 16', spawned.length === 0 && sc.spawnDelay === 20);
}

// ---- 8. persistence + NBT summary ------------------------------------------
{
  const s = makeServer();
  const chest = summonCart263(s, 'chest_minecart', 4, 64, 4);
  const chestId = [...s.carts.keys()].at(-1);
  chest.slots[2] = item(1, 7);
  chest.yaw = 45;
  const spawner = summonCart263(s, 'spawner_minecart', 6, 64, 6);
  const spawnerId = [...s.carts.keys()].at(-1);
  spawner.spawnType = 54; spawner.spawnDelay = 333;
  const furnace = summonCart263(s, 'furnace_minecart', 8, 64, 8);
  const furnaceId = [...s.carts.keys()].at(-1);
  furnace.fuel = 1234;
  const tnt = summonCart263(s, 'tnt_minecart', 10, 64, 10);
  const tntId = [...s.carts.keys()].at(-1);
  tnt.fuse = 42;
  const packed = JSON.parse(JSON.stringify(packCarts263(s)));
  const s2 = makeServer();
  loadCarts263(s2, packed);
  ok('pack/load round trips all carts', s2.carts.size === 4);
  const c2 = s2.carts.get(chestId);
  ok('loaded chest cart keeps slots and 26.3 identity', c2 && c2.type === 1 && c2.kind === 'chest_minecart' && c2.entityId === 25 && c2.slots.length === 27 && c2.slots[2].count === 7 && c2.yaw === 45);
  const sp2 = s2.carts.get(spawnerId);
  ok('loaded spawner cart keeps spawner fields', sp2 && sp2.spawnType === 54 && sp2.spawnDelay === 333 && sp2.spawnCount === 4);
  ok('loaded furnace cart keeps fuel', s2.carts.get(furnaceId)?.fuel === 1234);
  ok('loaded TNT cart keeps fuse', s2.carts.get(tntId)?.fuse === 42);
  // loaded map is usable
  s2.sent.length = 0;
  spawnCarts263(s2);
  ok('loaded carts respawn with real 26.3 fields', s2.sent.filter((p) => p.name === 'spawn_entity').length === 4 && s2.sent.some((p) => p.name263 === 'minecraft:spawner_minecart' && p.entity263.id === 125));

  // chunk NBT summary
  const n = cartNbt263(chest);
  ok('cartNbt263 chest id is real 26.3', n.id === 'minecraft:chest_minecart' && n.kind === 'chest_minecart' && n.entity263.id === 25 && n.entity263.width === 0.98 && n.entity263.height === 0.7);
  ok('cartNbt263 chest has Items with Slot', Array.isArray(n.Items) && n.Items.length === 1 && n.Items[0].Slot === 2 && n.Items[0].item.id === 1 && n.Items[0].item.count === 7);
  ok('cartNbt263 has Pos/Motion/Rotation arrays', Array.isArray(n.Pos) && n.Pos.length === 3 && Array.isArray(n.Motion) && n.Motion.length === 3 && Array.isArray(n.Rotation) && n.Rotation[0] === 45);
  const ns = cartNbt263(spawner);
  ok('cartNbt263 spawner has real id and spawner data', ns.id === 'minecraft:spawner_minecart' && ns.entity263.id === 125 && ns.SpawnType === 54 && ns.Delay === 333 && ns.SpawnCount === 4 && ns.SpawnRange === 4 && ns.RequiredPlayerRange === 16 && ns.MaxNearbyEntities === 6);
  ok('cartNbt263 furnace has Fuel', cartNbt263(furnace).Fuel === 1234 && cartNbt263(furnace).id === 'minecraft:furnace_minecart');
  ok('cartNbt263 tnt has fuse', cartNbt263(tnt).fuse === 42 && cartNbt263(tnt).id === 'minecraft:tnt_minecart');
  const sh = makeServer();
  const hop = summonCart263(sh, 'hopper_minecart', 12, 64, 12);
  const hopId = [...sh.carts.keys()].at(-1);
  ok('hopper cart NBT Enabled true by default', cartNbt263(hop).Enabled === true);
  hop.enabled = false;
  ok('hopper cart NBT saves Enabled false', cartNbt263(hop).Enabled === false);
  const packedHop = JSON.parse(JSON.stringify(packCarts263(sh)));
  const s3 = makeServer(); loadCarts263(s3, packedHop);
  ok('hopper cart Enabled round trips through pack/load', s3.carts.get(hopId)?.enabled === false);
  const cmd = makeCart263(cartInfoForType(6), 0, 0, 0, { cmd: 'say hi', cmdOut: 'ok' });
  const nc = cartNbt263(cmd);
  ok('cartNbt263 command cart', nc.id === 'minecraft:command_block_minecart' && nc.Command === 'say hi' && nc.CommandOutput === 'ok');
  ok('cartKindName263', cartKindName263({ type: 1 }) === 'chest_minecart' && cartKindName263({ type: 4 }) === 'spawner_minecart' && cartKindName263({ type: 99 }) === 'minecart');
  const pk = cartSpawnPacket(77, chest);
  ok('cartSpawnPacket helper', pk.name === 'spawn_entity' && pk.type === 10 && pk.entityId === 77 && pk.entity263.id === 25 && pk.name263 === 'minecraft:chest_minecart' && pk.cartKind === 'chest_minecart');
}

// ---- 9. native 26.3 rail state wins over lossy legacy meta ------------------
{
  initIds263({
    blocks263: load('app/data/mc263-blocks.json'),
    items263: load('app/data/mc263-items.json'),
    entities263, blocks18: load('app/data/blocks.json'), items18: rawItems,
    convertTables: fs.readFileSync(root + 'app/data/mc263-convert.bin'),
  });
  const state = stateWith263('rail', { shape: 'east_west', waterlogged: false });
  const s = { getBlock() { return 66 << 4; }, state263At() { return state; } };
  const info = railInfoAt263(s, 5, 64, 5);
  ok('native 26.3 rail state wins over legacy meta 0 north_south', info && info.shape === 'east_west' && info.legacy === true, JSON.stringify(info));
  const pstate = stateWith263('powered_rail', { shape: 'north_south', powered: true, waterlogged: false });
  const sp = { getBlock() { return 27 << 4; }, state263At() { return pstate; } };
  const pinfo = railInfoAt263(sp, 5, 64, 5);
  ok('native 26.3 powered_rail state keeps powered true', pinfo && pinfo.kind === 'powered_rail' && pinfo.powered === true, JSON.stringify(pinfo));
}

console.log(`minecarts263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
