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
  cartsTick263, packCarts263, loadCarts263, cartNbt263,
} from '../app/js/local/vanilla26/minecarts263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';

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
  ok('spawnCmdCart metadata 23/24', s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === [...s.carts.keys()][0] && p.metadata && p.metadata[23] === '' && p.metadata[24] === ''));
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
  ok('spawnCarts command metadata', s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === 2002 && p.metadata[23] === 'say hi' && p.metadata[24] === 'ok'));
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
  const c = makeCart263(cartInfoForType(0), 5.5, 64.35, 5.5);
  s.carts.set(1500, c);
  s.nextEid = 2000;
  const x0 = c.x;
  cartMove263(s, 1500, c);
  ok('powered rail starts the cart', c.x > x0 && c.vx > 0 && Math.abs(c.y - 64.35) < 1e-9, `x=${c.x} vx=${c.vx}`);
  ok('rail turn snaps y and yaw', Math.abs(c.vy) < 1e-9 && Math.abs(c.yaw) === 90);
  let maxSpeed = 0;
  for (let i = 0; i < 30; i++) {
    s.tickN++;
    s.setBlock(Math.floor(c.x), 64, 5, (27 << 4) | 8 | 1);
    cartMove263(s, 1500, c);
    maxSpeed = Math.max(maxSpeed, Math.hypot(c.vx, c.vz));
  }
  ok('cart speed stays under 0.4 cap', maxSpeed <= 0.4 + 1e-9 && maxSpeed > 0.1, String(maxSpeed));
  ok('cart turn progress teleport packets', s.sent.some((p) => p.name === 'entity_teleport' && p.entityId === 1500));
  // off the rails: derails and rests on solid floor
  const d = makeCart263(cartInfoForType(0), 30.5, 70.35, 30.5, { vx: 0.1 });
  s.setBlock(30, 69, 30, 1 << 4); // stone floor below
  cartDerailed263(s, 1501, d);
  ok('derailed cart falls and keeps state finite', Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.z) && d.vy <= 0);
  s.setBlock(30, 69, 30, 1 << 4);
  d.y = 69.9; d.vy = -0.1;
  cartDerailed263(s, 1501, d);
  ok('derailed cart rests on the floor', Math.abs(d.y - 70) < 1e-6 && d.vy === 0, JSON.stringify({ y: d.y, vy: d.vy }));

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
  // cartPunch takes two hits (hp 2) and drops the cart item
  s.carts.clear(); s.dropLog.length = 0; s.sent.length = 0;
  summonCart263(s, 'minecart', 3, 64, 3);
  const pid = [...s.carts.keys()][0];
  cartPunch263(s, pid);
  ok('first punch only wobbles', s.carts.has(pid) && s.sent.some((p) => p.name === 'entity_metadata' && p.entityId === pid && p.metadata[17] === 10));
  cartPunch263(s, pid);
  ok('second punch breaks and drops minecart', !s.carts.has(pid) && JSON.stringify(dropNames(s)) === JSON.stringify(['minecart']));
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
  ok('furnace cart is pushed away from the player', fc.vx > 0 && fc.vz > 0 && Math.hypot(fc.vx, fc.vz) <= 0.4001);
  s.sinv.main[0] = item(263, 1);
  fc.fuel = 32000;
  fuelCart263(s, fid);
  ok('furnace cart fuel caps at 32,000', fc.fuel === 32000 && s.sinv.main[0].count === 1);
  s.sinv.main[0] = item(1, 1);
  fuelCart263(s, fid);
  ok('furnace cart ignores non-fuel', fc.fuel === 32000 && s.sinv.main[0].count === 1);
  // furnace cart burns one fuel per rail tick and self-propels
  s.setBlock(5, 64, 5, (27 << 4) | 8 | 1);
  fc.vx = 0; fc.vz = 0; fc.x = 5.5; fc.z = 5.5; fc.y = 64.35; fc.fuel = 10;
  cartMove263(s, fid, fc);
  ok('furnace cart burns fuel and propels itself', fc.fuel === 9 && fc.vx > 0);

  // spawner cart: default pig, 4 spawned in range 4, delay resets 200..800
  s.carts.clear();
  const sc = summonCart263(s, 'spawner_minecart', 12, 64, 12);
  const sid = [...s.carts.keys()][0];
  ok('spawner cart defaults', sc.spawnType === 90 && sc.spawnCount === 4 && sc.spawnRange === 4 && sc.requiredPlayerRange === 16 && sc.maxNearbyEntities === 6 && sc.minSpawnDelay === 200 && sc.maxSpawnDelay === 800);
  s.pos = { x: 12.5, y: 64, z: 12.5 };
  const spawned = [];
  s.mobs = {
    list: new Map(),
    spawn(type, x, y, z) { const m = { id: spawned.length + 1, type, x, y, z }; spawned.push(m); this.list.set(m.id, m); return m; },
  };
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

console.log(`minecarts263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 40)) console.log('  FAIL ' + f);
  process.exit(1);
}
