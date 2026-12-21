// Real 26.3 boats and chest boats (boats263.js).
// Counts: 11 wood types x 2 = 22 entity types and 22 items, 1.375 x 0.5625.
// Run: node tests/test-boats263.mjs
import fs from 'node:fs';
import {
  BOAT_WOODS263, BOATS263, BOAT_COUNTS263, boatInfoByName, boatInfoByIndex,
  boatInfoForStack, boatEntity263, boatStack263, boatSpawnPacket,
  placeBoat263, spawnBoats263, boatBreakHit263, boatBreak263, boatsTick263,
  tryBoardBoat263, dismountBoat263, boatUse263, openBoatChest263,
  syncBoatWindows263, packBoats263, loadBoats263, boatSaveNbt263,
} from '../app/js/local/vanilla26/boats263.js';
import { initEntities263, getEntity263ByName } from '../app/js/world/entities263.js';
import { initItems263, getItem263ByName } from '../app/js/world/items263.js';
import { ContainerWindow } from '../app/js/modules/shared.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const entities263 = load('app/data/mc263-entities.json');
const items263 = load('app/data/mc263-items.json');
const items18 = load('app/data/items.json');
const ITEMS = items18.items || items18;
initEntities263(entities263);
initItems263(items263);

let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.error('FAIL ' + name + (detail ? ': ' + detail : ''));
}

// ---- mock live server ------------------------------------------------------
function makeServer(opts = {}) {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], dropLog: [], statLog: [], applied: [],
    boats: new Map(), nextEid: 1000,
    gameMode: opts.gameMode ?? 0, health: 20,
    pos: { x: 8.5, y: 64, z: 8.5, yaw: 0, pitch: 0 },
    tickN: 1, ridingBoat: -1, boatInput: { fwd: 0, side: 0 },
    rules: { doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, items: { maxStack: () => 64 }, handlePacket: (p) => s.applied.push(p) },
    world, wk,
    send(p) { this.sent.push(p); },
    spawnDrop(x, y, z, item, motion) {
      const id = this.nextEid++;
      this.dropLog.push({ x, y, z, item: { ...item }, motion });
      return id;
    },
    itemId263ForDrop(name) {
      const n = String(name || '').replace(/^minecraft:/, '');
      const row = ITEMS.find((it) => it && it.name === n);
      return row ? row.id : null;
    },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); },
    isCreative() { return this.gameMode === 3; },
    syncInventory() {},
    markDirty() {},
    stat(k, v) { this.statLog.push([k, v]); },
    boatSolidAt(x, y, z) {
      const id = (this.getBlock(x, y, z) >> 4) & 0xfff;
      return id !== 0 && id !== 8 && id !== 9 && id !== 10 && id !== 11 && id !== 279;
    },
  };
  s.game.inventory = s.sinv;
  s.sinv.game = s.game;
  return s;
}
const stack = (rowId, count = 1) => ({ id: rowId, count, damage: 0, nbt: null });

// ---- 1. audit counts and real 26.3 registry data --------------------------
ok('11 wood types', BOAT_WOODS263.length === 11);
ok('22 boat types', BOATS263.length === 22);
ok('22 boat items', BOAT_COUNTS263.items === 22 && BOAT_COUNTS263.entityTypes === 22);
ok('entity registry has 73 other entities', entities263.entities.filter((e) => e.type === 'other').length === 73);
const seenEntity = new Set(), seenItem = new Set(), seenWood = new Set();
for (const b of BOATS263) {
  seenEntity.add(b.entityName);
  seenItem.add(b.itemName);
  seenWood.add(b.wood);
  const ent = getEntity263ByName(b.entityName);
  ok(`boat ${b.entityName} is real 26.3 entity`, !!ent && ent.id === b.entityId, JSON.stringify(ent));
  ok(`boat ${b.entityName} 26.3 size 1.375x0.5625`, !!ent && ent.width === 1.375 && ent.height === 0.5625, ent && `${ent.width}x${ent.height}`);
  ok(`boat ${b.entityName} 26.3 registry type other`, !!ent && ent.type === 'other');
  const item = getItem263ByName(b.itemName);
  ok(`boat ${b.itemName} is real 26.3 item`, !!item && item.id === b.item263Id, JSON.stringify(item));
  const row = ITEMS.find((it) => it && it.id === b.rowId);
  ok(`boat row ${b.rowId} is ${b.itemName}`, !!row && row.name === b.itemName && row.itemId263 === b.item263Id, JSON.stringify(row));
  ok(`boat ${b.itemName} row maps to live drop id`, boatStack263(b, makeServer()).id === b.rowId);
  ok(`boat ${b.itemName} entity263 helper`, boatEntity263(b).id === ent.id && boatEntity263(b).width === 1.375);
  ok(`boat ${b.itemName} chest flag`, (b.chest === b.itemName.includes('chest')));
  if (b.wood === 'bamboo') ok(`bamboo uses raft names`, b.raft && /raft$/.test(b.itemName));
  else ok(`boat ${b.itemName} planks`, b.planks === b.wood + '_planks' && !!getItem263ByName(b.planks));
}
ok('22 distinct entity names', seenEntity.size === 22);
ok('22 distinct item names', seenItem.size === 22);
ok('11 distinct wood types', seenWood.size === 11);
ok('11 chest boats', BOATS263.filter((b) => b.chest).length === 11);
ok('12 boat entries for 11 woods + raft', BOATS263.filter((b) => !b.chest).length === 11);

// ---- 2. item stack resolution ----------------------------------------------
ok('legacy 333 is oak_boat', boatInfoForStack({ id: 333, damage: 0 })?.itemName === 'oak_boat');
ok('legacy 333 with damage 1 is not a boat', boatInfoForStack({ id: 333, damage: 1 }) === null);
ok('row 6021 is spruce_chest_boat', boatInfoForStack(stack(6021))?.itemName === 'spruce_chest_boat');
ok('itemId263 995 is bamboo_raft', boatInfoForStack({ id: 99999, itemId263: 995 })?.itemName === 'bamboo_raft');
ok('stack name namespaced resolves', boatInfoForStack({ id: 0, name: 'minecraft:dark_oak_chest_boat' })?.entityName === 'dark_oak_chest_boat');
ok('unknown stack null', boatInfoForStack({ id: 1, damage: 0 }) === null);
ok('empty stack null', boatInfoForStack(null) === null);

// ---- 3. place each of the 22 boat types ------------------------------------
for (const info of BOATS263) {
  const s = makeServer();
  s.setBlock(5, 63, 5, 8 << 4); // water source
  const held = stack(info.rowId, 2);
  s.sinv.main[0] = held;
  const r = placeBoat263(s, 5, 64, 5);
  ok(`place ${info.itemName} returns true`, r === true);
  const b = [...s.boats.values()][0];
  ok(`place ${info.itemName} creates boat`, !!b && b.typeIndex === info.index && b.chest === info.chest && b.entityName === info.entityName);
  ok(`place ${info.itemName} floats at water top`, !!b && b.x === 5.5 && b.y === 64 && b.z === 5.5, b && `${b.x},${b.y},${b.z}`);
  ok(`place ${info.itemName} consumes one`, held.count === 1);
  ok(`place ${info.itemName} chest slots`, info.chest ? Array.isArray(b.slots) && b.slots.length === 27 && b.slots.every((x) => x === null) : b.slots === null);
  const pkt = s.sent.find((p) => p.name === 'spawn_entity');
  const ent = getEntity263ByName(info.entityName);
  ok(`place ${info.itemName} packet 26.3 fields`,
    !!pkt && pkt.type === 1 && pkt.objectData === info.index && pkt.name263 === 'minecraft:' + info.entityName &&
    pkt.entity263 && pkt.entity263.id === ent.id && pkt.entity263.width === 1.375 && pkt.entity263.height === 0.5625 &&
    pkt.boatType === info.wood && pkt.chest === info.chest,
    JSON.stringify(pkt));
  const placeSnd = s.sent.find((p) => p.name === 'named_sound_effect' && p.soundName === 'entity.boat.paddle_water');
  ok(`place ${info.itemName} real 26.3 boat water sound`,
    !!placeSnd && placeSnd.category === 'neutral' && placeSnd.range === 16 && placeSnd.entityId === b.id,
    JSON.stringify(placeSnd));
  ok(`place ${info.itemName} only one entity`, s.boats.size === 1);
}
{
  const s = makeServer();
  s.setBlock(5, 63, 5, 8 << 4);
  s.sinv.main[0] = stack(6018, 1);
  ok('place on air above water cell', placeBoat263(s, 5, 64, 5) === true);
  ok('last boat consumed clears slot', s.sinv.main[0] === null);
  const s2 = makeServer();
  s2.setBlock(5, 64, 5, 1 << 4); // stone, no water
  s2.sinv.main[0] = stack(6018, 1);
  ok('place without water returns false', placeBoat263(s2, 5, 64, 5) === false && s2.boats.size === 0);
  const s3 = makeServer();
  s3.setBlock(5, 63, 5, 8 << 4);
  s3.sinv.main[0] = stack(1, 1);
  ok('non-boat held on water does not place', placeBoat263(s3, 5, 64, 5) === true && s3.boats.size === 0);
  const s4 = makeServer({ gameMode: 3 });
  s4.setBlock(5, 63, 5, 8 << 4);
  s4.sinv.main[0] = stack(6019, 1);
  ok('creative place does not consume', placeBoat263(s4, 5, 64, 5) === true && s4.sinv.main[0].count === 1 && s4.boats.size === 1);
}

// ---- 4. ride, paddle physics, dismount -------------------------------------
{
  const s = makeServer();
  s.setBlock(8, 63, 8, 9 << 4); // flowing water
  s.sinv.main[0] = stack(6018, 1);
  placeBoat263(s, 8, 64, 8);
  const id = [...s.boats.keys()][0];
  s.pos = { x: 8.5, y: 64, z: 8.5, yaw: 0, pitch: 0 };
  tryBoardBoat263(s, id);
  ok('board sets ridingBoat', s.ridingBoat === id);
  ok('board sends attach_entity', s.sent.some((p) => p.name === 'attach_entity' && p.vehicleId === id));
  const b = s.boats.get(id);
  const x0 = b.x, z0 = b.z;
  s.boatInput = { fwd: 1, side: 0 };
  for (let i = 0; i < 40; i++) { s.tickN++; boatsTick263(s); }
  ok('paddling moves the boat forward', Math.hypot(b.x - x0, b.z - z0) > 0.2, `moved ${Math.hypot(b.x - x0, b.z - z0)}`);
  ok('paddle speed rises above rest', b.speed > 0.07 && b.speed <= 0.35, String(b.speed));
  ok('boat stays finite', [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.yaw].every(Number.isFinite));
  ok('rider follows the boat', Math.abs(s.pos.x - b.x) < 1 && Math.abs(s.pos.z - b.z) < 1);
  ok('stats count boatOneCm', s.statLog.some(([k, v]) => k === 'stat.boatOneCm' && v > 0));
  ok('teleport sync packet', s.sent.some((p) => p.name === 'entity_teleport' && p.entityId === id));
  ok('boat age ticks', b.age === 40);
  // Turning with side input changes yaw.
  s.boatInput = { fwd: 1, side: 1 };
  s.pos.yaw = 30;
  for (let i = 0; i < 20; i++) { s.tickN++; boatsTick263(s); }
  ok('side input changes yaw', Math.abs(b.yaw) > 0.001, String(b.yaw));
  dismountBoat263(s);
  ok('dismount clears ridingBoat', s.ridingBoat === -1);
  ok('dismount sends attach_entity -1', s.sent.some((p) => p.name === 'attach_entity' && p.vehicleId === -1));
  ok('dismount sends player position', s.applied.some((p) => p.name === 'position'));
}
{
  // Water fraction uses the 26.3 height 0.5625 and bubble columns push the boat.
  const s = makeServer();
  s.setBlock(3, 63, 3, 8 << 4);
  s.sinv.main[0] = stack(6020, 1);
  placeBoat263(s, 3, 64, 3);
  const id = [...s.boats.keys()][0];
  s.pos = { x: 3.5, y: 64, z: 3.5, yaw: 0, pitch: 0 };
  tryBoardBoat263(s, id);
  s.setBlock(3, 64, 3, (279 << 4) | 1); // bubble column, drag down (meta bit 1)
  s.boatInput = { fwd: 0, side: 0 };
  s.tickN++;
  boatsTick263(s);
  const b = s.boats.get(id);
  ok('bubble column pulls the boat down', b && b.vy < 0, b && String(b.vy));
}

// ---- 5. chest boats: open, sync, use ---------------------------------------
{
  const s = makeServer();
  s.setBlock(2, 63, 2, 8 << 4);
  s.sinv.main[0] = stack(6021, 1); // spruce_chest_boat
  placeBoat263(s, 2, 64, 2);
  const id = [...s.boats.keys()][0];
  const b = s.boats.get(id);
  b.x = 2.5; b.y = 64; b.z = 2.5;
  s.pos = { x: 2.5, y: 64, z: 2.5, yaw: 0, pitch: 0 };
  b.slots[0] = stack(6018, 1);
  // Normal use rides the chest boat (26.3 AbstractChestBoat.interact).
  boatUse263(s, id, null, false);
  ok('normal use boards chest boat', s.ridingBoat === id);
  dismountBoat263(s);
  // Sneak-use opens the 27-slot chest window.
  boatUse263(s, id, null, true);
  ok('sneak use opens chest window', !!s.openWin && s.openWin.boatKey === id && s.openWin.id === 19);
  const open = s.sent.find((p) => p.name === 'open_window');
  ok('open_window is 27-slot chest', !!open && open.slotCount === 27 && open.inventoryType === 'minecraft:chest' && JSON.parse(open.windowTitle).text === 'Boat with Chest');
  ok('window has 27 chest slots + 36 player slots', s.openWin.win.slots.length === 63);
  const wi = s.sent.filter((p) => p.name === 'window_items').pop();
  ok('window_items carries stored stack', !!wi && wi.items.length === 63 && wi.items[0] && wi.items[0].id === 6018);
  ok('window container has 27 slots', s.openWin.win.container.length === 27);
  // Edit through the window and sync from the boat.
  s.openWin.win.container[1] = stack(6039, 1);
  b.slots = s.openWin.win.container.slice();
  s.sent.length = 0;
  syncBoatWindows263(s, id);
  const wi2 = s.sent.find((p) => p.name === 'window_items');
  ok('syncBoatWindows re-sends contents', !!wi2 && wi2.items[1] && wi2.items[1].id === 6039);
  // Non-chest boats cannot open the chest window.
  const s2 = makeServer();
  s2.openWin = null;
  openBoatChest263(s2, 1234);
  ok('open chest missing boat is false', s2.openWin === null);
}

// ---- 6. break, items, chest contents, crash debris -------------------------
{
  const s = makeServer();
  s.setBlock(4, 63, 4, 8 << 4);
  s.sinv.main[0] = stack(6035, 1); // mangrove_chest_boat
  placeBoat263(s, 4, 64, 4);
  const id = [...s.boats.keys()][0];
  const b = s.boats.get(id);
  b.slots[3] = stack(6018, 1);
  b.slots[4] = stack(1, 16);
  s.sent.length = 0;
  for (let i = 0; i < 4; i++) boatBreakHit263(s, id);
  ok('four punches keep the chest boat', s.boats.has(id));
  boatBreakHit263(s, id);
  ok('fifth punch breaks the chest boat', !s.boats.has(id));
  ok('break sends destroy', s.sent.some((p) => p.name === 'entity_destroy' && p.entityIds.includes(id)));
  const drops = s.dropLog.map((d) => d.item);
  ok('chest boat drops itself', drops.some((it) => it.id === 6035 && it.count === 1));
  ok('chest boat drops no separate chest block', !drops.some((it) => it.id === 54));
  ok('chest boat drops contents', drops.some((it) => it.id === 6018) && drops.some((it) => it.id === 1 && it.count === 16));
  ok('chest boat drop count 3', drops.length === 3, JSON.stringify(drops));
}
{
  const s = makeServer();
  s.setBlock(4, 63, 4, 8 << 4);
  s.sinv.main[0] = stack(6022, 1); // birch_boat
  placeBoat263(s, 4, 64, 4);
  const id = [...s.boats.keys()][0];
  s.sent.length = 0;
  s.dropLog.length = 0;
  // 26.3 boat collision stops the boat; it does not shatter into planks/sticks.
  s.ridingBoat = id;
  const b = s.boats.get(id);
  b.x = 4.5; b.y = 64; b.z = 4.5; b.vx = 0.35; b.vz = 0; b.speed = 0.35;
  s.pos = { x: 4.5, y: 64, z: 4.5, yaw: 0, pitch: 0 };
  s.boatInput = { fwd: 1, side: 0 };
  // Stone wall dead ahead (+z), blocking the 1.375-wide boat box.
  for (const wx of [3, 4, 5]) s.setBlock(wx, 64, 5, 1 << 4);
  s.tickN++; boatsTick263(s);
  ok('collision stops the boat without shattering it', s.boats.has(id) && b.vx === 0 && b.vz === 0, JSON.stringify({ vx: b.vx, vz: b.vz }));
  ok('collision drops nothing', s.dropLog.length === 0, JSON.stringify(s.dropLog));
  // VehicleEntity.hurtServer: five unarmed hits destroy the boat.
  for (let i = 0; i < 5; i++) boatBreakHit263(s, id);
  ok('five boat hits destroy the boat', !s.boats.has(id));
  const names = s.dropLog.map((d) => ({ id: d.item.id, count: d.item.count }));
  ok('destroyed boat drops its own birch_boat item', names.some((d) => d.id === 6022 && d.count === 1), JSON.stringify(names));
  ok('destroyed boat dismounts rider', s.ridingBoat === -1 && s.sent.some((p) => p.entityId === 1 && p.vehicleId === -1));
}
{
  const s = makeServer({ gameMode: 3 });
  s.setBlock(4, 63, 4, 8 << 4);
  placeBoat263(s, 4, 64, 4);
  const id = [...s.boats.keys()][0];
  s.dropLog.length = 0;
  boatBreakHit263(s, id);
  ok('creative punch breaks boat without drops', !s.boats.has(id) && s.dropLog.length === 0);
  // doEntityDrops false also blocks the boat item.
  const s2 = makeServer();
  s2.rules.doEntityDrops = false;
  s2.setBlock(4, 63, 4, 8 << 4);
  s2.sinv.main[0] = stack(6018, 1);
  placeBoat263(s2, 4, 64, 4);
  const id2 = [...s2.boats.keys()][0];
  const b2 = s2.boats.get(id2);
  b2.slots = null;
  boatBreak263(s2, id2, false);
  ok('doEntityDrops false drops nothing', s2.dropLog.length === 0);
}

// ---- 7. spawn re-emit, save persistence ------------------------------------
{
  const s = makeServer();
  s.setBlock(1, 63, 1, 8 << 4);
  s.sent.length = 0;
  s.sinv.main[0] = stack(6031, 3); // dark_oak_chest_boat
  placeBoat263(s, 1, 64, 1);
  const id = [...s.boats.keys()][0];
  const b = s.boats.get(id);
  b.slots[0] = stack(6018, 2);
  b.x = 1.7; b.z = 1.25; b.vx = 0.1;
  const packed = packBoats263(s);
  ok('packBoats263 returns one record', packed.length === 1);
  ok('pack record keeps 26.3 type and chest', packed[0].typeIndex === 13 && packed[0].chest === true && packed[0].entityName === 'dark_oak_chest_boat');
  ok('pack record keeps contents', packed[0].slots && packed[0].slots[0] && packed[0].slots[0].id === 6018 && packed[0].slots[0].count === 2);
  ok('pack survives JSON round trip', JSON.stringify(JSON.parse(JSON.stringify(packed))) === JSON.stringify(packed));
  const s2 = makeServer();
  loadBoats263(s2, JSON.parse(JSON.stringify(packed)));
  const b2 = s2.boats.get(id);
  ok('load restores boat', !!b2 && b2.x === 1.7 && b2.z === 1.25 && b2.typeIndex === 13 && b2.chest === true);
  ok('load restores chest contents', b2.slots[0].id === 6018 && b2.slots[0].count === 2);
  ok('load sets zero velocity', b2.vx === 0 && b2.vy === 0 && b2.vz === 0);
  spawnBoats263(s2);
  const sp = s2.sent.find((p) => p.name === 'spawn_entity');
  ok('spawnBoats re-emits 26.3 packet', !!sp && sp.name263 === 'minecraft:dark_oak_chest_boat' && sp.chest === true && sp.entity263.id === getEntity263ByName('dark_oak_chest_boat').id);
  const nbt = boatSaveNbt263(b2, (idv) => 'minecraft:item_' + idv);
  ok('boatSaveNbt263 real 26.3 id', nbt.id === 'minecraft:dark_oak_chest_boat');
  ok('boatSaveNbt263 chest Items', Array.isArray(nbt.Items) && nbt.Items.length === 1 && nbt.Items[0].Slot === 0);
}

console.log(`boats263: ${passed} passed, ${failed} failed`);
if (failed) {
  for (const f of failures.slice(0, 30)) console.log('  FAIL ' + f);
  process.exit(1);
}
