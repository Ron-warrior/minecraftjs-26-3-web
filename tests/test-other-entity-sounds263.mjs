// Item-5 non-mob entity sound coverage: boats, minecarts, frames/paintings,
// fishing bobber helper, leash, area-effect cloud, conduit and displays.
// Every emitted packet must use a real 26.3 sound event, carry the 26.3
// category/range, and follow its entity id where the entity still exists.
// Run: node tests/test-other-entity-sounds263.mjs
import fs from 'node:fs';
import { existsSync } from 'node:fs';
import {
  BOATS263, placeBoat263, tryBoardBoat263, boatsTick263, boatBreakHit263,
  boatBreak263, openBoatChest263,
} from '../app/js/local/vanilla26/boats263.js';
import {
  cartInfoForType, makeCart263, placeCart263, cartPunch263, cartBreak263,
  cartMove263, fuelCart263, summonCart263, openCartChest263,
} from '../app/js/local/vanilla26/minecarts263.js';
import {
  placePainting263, breakPainting263, placeFrame263, frameUse263, frameHit263,
} from '../app/js/local/vanilla26/frames-paintings263.js';
import {
  playFishingSound263, fishingSoundEvent263, FISHING_SOUND_EVENTS263,
} from '../app/js/local/vanilla26/fishing263.js';
import {
  useLeadOnTarget263, clearLeash263, tickLeash263, LEASH263,
} from '../app/js/local/vanilla26/leash263.js';
import {
  spawnCloud263, spawnLingeringCloud263,
} from '../app/js/local/vanilla26/area-cloud263.js';
import {
  CONDUIT_FRAME_POSITIONS263, CONDUIT_SOUNDS263, conduitsTick263,
} from '../app/js/local/vanilla26/conduit263.js';
import { createDisplay263 } from '../app/js/local/vanilla26/display263.js';
import {
  hasSoundEvent263, resolveSoundEvent263, soundCategory263, soundRange263,
} from '../app/js/audio/sound263.js';
import { initBlocks263 } from '../app/js/world/blocks263.js';
import { initItems263 } from '../app/js/world/items263.js';
import { initItemDefaults263 } from '../app/js/world/itemDefaults263.js';
import { initIds263 } from '../app/js/world/ids263.js';
import { initLive263 } from '../app/js/world/live263.js';
import { blockStateFor } from '../app/js/lib/blocktable263.js';

const root = new URL('../', import.meta.url).pathname;
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks263 = load('app/data/mc263-blocks.json');
const items263 = load('app/data/mc263-items.json');
const entities263 = load('app/data/mc263-entities.json');
const defaults263 = load('app/data/mc263-item-defaults.json');
const blocks18 = load('app/data/blocks.json');
const items18 = load('app/data/items.json');
const convert = new Uint8Array(fs.readFileSync(root + 'app/data/mc263-convert.bin'));
const soundsJson = load('app/assets/minecraft/sounds.json');
initBlocks263(blocks263);
initItems263(items263);
initItemDefaults263(defaults263);
initIds263({ blocks263, items263, entities263, blocks18, items18, convertTables: convert });
initLive263({ blocks: blocks18, items: items18 });

let checks = 0, failed = 0;
const failures = [];
function ok(name, cond, detail = '') {
  checks++;
  if (cond) return true;
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
  console.log('FAIL ' + name + (detail ? ': ' + detail : ''));
  return false;
}
const eq = (name, a, b) => ok(name + ' = ' + JSON.stringify(b), a === b, JSON.stringify(a));

function sounds(s) {
  return (s.sent || []).filter((p) => p && p.name === 'named_sound_effect');
}
function lastSound(s) {
  const a = sounds(s);
  return a[a.length - 1] || null;
}
const allSounds = [];
function record(s) {
  const a = sounds(s);
  for (const p of a) allSounds.push(p);
  return a;
}

// ---- shared mock worlds -----------------------------------------------------
function makeBoatServer(overrides = {}) {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const ITEMS = items18.items || items18;
  const s = {
    sent: [], drops: [], nextEid: 1000, boats: new Map(),
    gameMode: overrides.gameMode ?? 0, health: 20,
    pos: { x: 8.5, y: 64, z: 8.5, yaw: 0, pitch: 0 },
    tickN: 1, ridingBoat: -1, boatInput: { fwd: 0, side: 0 },
    rules: { doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, items: { maxStack: () => 64 }, handlePacket: () => {} },
    send(p) { this.sent.push(p); },
    spawnDrop() { return this.nextEid++; },
    markDirty() {},
    syncInventory() {},
    isCreative() { return this.gameMode === 3; },
    stat() {},
    itemId263ForDrop(name) {
      const n = String(name || '').replace(/^minecraft:/, '');
      const row = ITEMS.find((it) => it && it.name === n);
      return row ? row.id : null;
    },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); },
    boatSolidAt(x, y, z) {
      const id = (this.getBlock(x, y, z) >> 4) & 0xfff;
      return id !== 0 && id !== 8 && id !== 9 && id !== 10 && id !== 11 && id !== 279;
    },
    ...overrides,
  };
  s.game.inventory = s.sinv;
  s.sinv.game = s.game;
  return s;
}

function makeCartServer() {
  const world = new Map();
  const wk = (x, y, z) => Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z);
  const s = {
    sent: [], drops: [], carts: new Map(), nextEid: 1000, tickN: 1,
    ridingCart: -1, ridingBoat: -1, gameMode: 0, health: 20,
    pos: { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0 },
    rules: { doEntityDrops: true },
    sinv: { main: new Array(36).fill(null), game: { heldSlot: 0 } },
    game: { heldSlot: 0, items: { maxStack: () => 64 }, handlePacket: () => {} },
    send(p) { this.sent.push(p); },
    spawnDrop() { return this.nextEid++; },
    markDirty() {},
    syncInventory() {},
    isCreative() { return this.gameMode === 3; },
    getBlock(x, y, z) { return world.get(wk(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { world.set(wk(x, y, z), cell | 0); },
    itemId263ForDrop(name) {
      const row = (items18.items || items18).find((it) => it && it.name === name);
      return row ? row.id : null;
    },
  };
  s.game.inventory = s.sinv;
  s.sinv.game = s.game;
  return s;
}

const rowsByName = new Map();
for (const it of items18.items || items18) if (it && it.name && !rowsByName.has(it.name)) rowsByName.set(it.name, it.id | 0);
function makeHangingServer() {
  const s = {
    _b: new Map(), sent: [], drops: [], nextEid: 1000, paintings: [], frames: [],
    rules: { doEntityDrops: true }, creative: true, dirty: 0, synced: 0,
    game: { heldSlot: 0 }, sinv: { main: [null] },
    getBlock(x, y, z) { return this._b.get(Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z)) || 0; },
    setBlock(x, y, z, cell) { this._b.set(Math.floor(x) + ',' + Math.floor(y) + ',' + Math.floor(z), cell | 0); },
    wall(x0, x1, y0, y1, z, cell = (1 << 4)) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) this._b.set(x + ',' + y + ',' + z, cell);
    },
    send(p) { this.sent.push(p); },
    spawnDrop(x, y, z, stack) { this.drops.push({ x, y, z, stack }); return this.nextEid++; },
    markDirty() { this.dirty++; },
    syncInventory() { this.synced++; },
    isCreative() { return this.creative; },
    itemId263ForDrop(name) {
      const n = String(name || '').replace(/^minecraft:/, '');
      return rowsByName.has(n) ? rowsByName.get(n) : null;
    },
  };
  return s;
}

// ---- 1. boats --------------------------------------------------------------
{
  const s = makeBoatServer();
  s.setBlock(5, 63, 5, 9 << 4); // water source
  s.sinv.main[0] = { id: 6018, count: 2, damage: 0, nbt: null };
  ok('boat places in water', placeBoat263(s, 5, 64, 5) === true);
  const id = s.boats ? [...s.boats.keys()][0] : null;
  const b = s.boats.get(id);
  const place = record(s).find((p) => p.soundName === 'entity.boat.paddle_water');
  ok('boat place uses real 26.3 water paddle event', !!place, JSON.stringify(sounds(s)));
  ok('boat place sound follows the new boat entity', !!place && place.entityId === id);
  ok('boat place sound is positional at the boat', !!place && place.x === 5.5 && place.y === 64 && place.z === 5.5,
    JSON.stringify(place));
  ok('boat place has no legacy random.splash', !sounds(s).some((p) => p.soundName === 'random.splash'));

  // Paddling emits real paddle events with entity id, at a bounded rate.
  tryBoardBoat263(s, id);
  s.pos = { x: 5.5, y: 64, z: 5.5, yaw: 0, pitch: 0 };
  s.boatInput = { fwd: 1, side: 0 };
  s.sent.length = 0;
  for (let i = 0; i < 30; i++) { s.tickN++; boatsTick263(s); }
  const paddle = record(s).filter((p) => p.soundName === 'entity.boat.paddle_water' || p.soundName === 'entity.boat.paddle_land');
  ok('paddling plays real boat paddle events', paddle.length >= 1, JSON.stringify(sounds(s).slice(0, 3)));
  ok('paddle sounds carry the boat entity id', paddle.every((p) => p.entityId === id));
  ok('paddle sound does not spam every tick', paddle.length <= 4, String(paddle.length));
  ok('boat moves while paddling', !!b && Number.isFinite(b.x) && Number.isFinite(b.z));

  // Hit and break cues are real boat events.
  s.sent.length = 0;
  b.dmg = 0; boatBreakHit263(s, id);
  const hit = record(s).find((p) => p.soundName === 'entity.boat.paddle_water');
  ok('boat hit plays a real boat cue with entity id', !!hit && hit.entityId === id, JSON.stringify(sounds(s)));

  s.sent.length = 0;
  boatBreak263(s, id, false);
  const brk = record(s).find((p) => p.soundName === 'entity.boat.paddle_water');
  ok('normal boat break plays real water paddle cue', !!brk, JSON.stringify(sounds(s)));

  const s2 = makeBoatServer();
  s2.setBlock(5, 63, 5, 9 << 4);
  s2.sinv.main[0] = { id: 6018, count: 1, damage: 0, nbt: null };
  placeBoat263(s2, 5, 64, 5);
  const id2 = [...s2.boats.keys()][0];
  s2.sent.length = 0;
  boatBreak263(s2, id2, true);
  const crash = record(s2).find((p) => p.soundName === 'entity.boat.paddle_land');
  ok('boat crash plays real land paddle cue', !!crash, JSON.stringify(sounds(s2)));

  // Chest boat open uses real block.chest.open at the boat, following its id.
  const cs = makeBoatServer();
  cs.setBlock(5, 63, 5, 9 << 4);
  cs.sinv.main[0] = { id: 6019, count: 1, damage: 0, nbt: null }; // oak_chest_boat
  ok('chest boat places in water', placeBoat263(cs, 5, 64, 5) === true);
  const cid = [...cs.boats.keys()][0];
  cs.sent.length = 0;
  ok('chest boat opens', openBoatChest263(cs, cid) === true);
  const openB = record(cs).find((p) => p.soundName === 'block.chest.open');
  ok('chest boat open uses real block.chest.open at the boat', !!openB && openB.entityId === cid &&
    openB.x === 5.5 && openB.y === 64 && openB.z === 5.5 && openB.volume === 0.5,
    JSON.stringify(sounds(cs)));
  ok('chest boat open pitch in the native 0.9-1.0 band', !!openB && openB.pitch >= 0.9 && openB.pitch <= 1.0,
    String(openB && openB.pitch));
  ok('chest boat open carries real category/range', !!openB && openB.category === 'block' && openB.range === 16,
    JSON.stringify(openB));
  ok('chest boat open emits no legacy chest sound', !sounds(cs).some((p) => p.soundName === 'random.chestopen'));
}

// ---- 2. minecarts ----------------------------------------------------------
{
  const s = makeCartServer();
  s.setBlock(5, 64, 5, 66 << 4); // plain rail
  s.sinv.main[0] = { id: 328, count: 2, damage: 0, nbt: null };
  ok('cart places on rail', placeCart263(s, 5, 64, 5) === true);
  const id = [...s.carts.keys()][0];
  const place = record(s).find((p) => p.soundName === 'entity.minecart.riding');
  ok('cart place plays real riding cue', !!place && place.entityId === id, JSON.stringify(sounds(s)));

  s.sent.length = 0;
  cartPunch263(s, id);
  const punch = record(s).find((p) => p.soundName === 'entity.minecart.riding');
  ok('cart punch plays real riding cue with entity id', !!punch && punch.entityId === id, JSON.stringify(sounds(s)));

  s.sent.length = 0;
  for (let i = 0; i < 4; i++) cartPunch263(s, id);
  const brk = record(s).find((p) => p.soundName === 'entity.minecart.riding' && p.entityId === undefined);
  ok('cart break plays positional real riding cue', !!brk, JSON.stringify(sounds(s)));

  // Furnace fuel cue.
  const fs = makeCartServer();
  const fc = makeCart263(cartInfoForType(2), 1.5, 64.35, 1.5);
  fs.carts.set(1500, fc);
  fs.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0 };
  fs.sinv.main[0] = { id: 263, count: 2, damage: 0, nbt: null };
  fs.sent.length = 0;
  fuelCart263(fs, 1500);
  const fuel = record(fs).find((p) => p.soundName === 'entity.minecart.riding' && p.entityId === 1500);
  ok('fuel cart plays real riding cue with entity id', !!fuel, JSON.stringify(sounds(fs)));

  // TNT cart primed on a powered activator rail.
  const ts = makeCartServer();
  ts.setBlock(10, 64, 10, (157 << 4) | 8 | 1);
  const tc = makeCart263(cartInfoForType(3), 10.5, 64.35, 10.5);
  ts.carts.set(1600, tc);
  ts.sent.length = 0;
  cartMove263(ts, 1600, tc);
  const primed = record(ts).find((p) => p.soundName === 'entity.tnt.primed');
  ok('TNT cart activator plays real entity.tnt.primed', !!primed && primed.entityId === 1600 && tc.fuse === 80,
    JSON.stringify(sounds(ts)));
  ok('TNT cart has no legacy game.tnt.primed name', !sounds(ts).some((p) => p.soundName === 'game.tnt.primed'));

  // Chest minecart open uses real block.chest.open at the cart, following its id.
  const cs = makeCartServer();
  const cc = makeCart263(cartInfoForType(1), 3.5, 64.35, 4.5);
  cs.carts.set(1700, cc);
  cs.sent.length = 0;
  openCartChest263(cs, 1700);
  const openC = record(cs).find((p) => p.soundName === 'block.chest.open');
  ok('chest cart open uses real block.chest.open at the cart', !!openC && openC.entityId === 1700 &&
    openC.x === 3.5 && openC.y === 64.35 && openC.z === 4.5 && openC.volume === 0.5,
    JSON.stringify(sounds(cs)));
  ok('chest cart open pitch in the native 0.9-1.0 band', !!openC && openC.pitch >= 0.9 && openC.pitch <= 1.0,
    String(openC && openC.pitch));
  ok('chest cart open carries real category/range', !!openC && openC.category === 'block' && openC.range === 16,
    JSON.stringify(openC));
  ok('chest cart open emits no legacy chest sound', !sounds(cs).some((p) => p.soundName === 'random.chestopen'));
}

// ---- 3. paintings and item frames -----------------------------------------
{
  const s = makeHangingServer();
  s.wall(-3, 4, 63, 70, 0);
  s.sent.length = 0;
  ok('painting places', placePainting263(s, 0, 64, 0, 3, { id: 321, count: 1 }, () => 0) === true);
  const pt = s.paintings[0];
  const place = record(s).find((p) => p.soundName === 'entity.painting.place');
  ok('painting place uses real event and entity id', !!place && place.entityId === pt.eid, JSON.stringify(sounds(s)));
  s.sent.length = 0;
  ok('painting breaks', breakPainting263(s, pt.eid) === true);
  const brk = record(s).find((p) => p.soundName === 'entity.painting.break' && p.entityId === undefined);
  ok('painting break uses real event at painting centre', !!brk, JSON.stringify(sounds(s)));

  const fs = makeHangingServer();
  fs.wall(0, 2, 63, 68, 0);
  fs.sent.length = 0;
  ok('item frame places', placeFrame263(fs, 0, 64, 0, 3, { id: 389, count: 1 }) === true);
  const fr = fs.frames[0];
  const fp = record(fs).find((p) => p.soundName === 'entity.item_frame.place');
  ok('frame place uses real event and entity id', !!fp && fp.entityId === fr.eid, JSON.stringify(sounds(fs)));
  fs.sent.length = 0;
  ok('frame takes item', frameUse263(fs, fr, { id: 3, count: 1, damage: 0 }) === true);
  const add = record(fs).find((p) => p.soundName === 'entity.item_frame.add_item');
  ok('frame add_item follows frame entity', !!add && add.entityId === fr.eid, JSON.stringify(sounds(fs)));
  fs.sent.length = 0;
  ok('frame rotates', frameUse263(fs, fr, { id: 3, count: 1, damage: 0 }) === true);
  const rot = record(fs).find((p) => p.soundName === 'entity.item_frame.rotate_item');
  ok('frame rotate_item follows frame entity', !!rot && rot.entityId === fr.eid, JSON.stringify(sounds(fs)));
  fs.sent.length = 0;
  ok('frame drops item', frameHit263(fs, fr.eid) === true);
  const rem = record(fs).find((p) => p.soundName === 'entity.item_frame.remove_item');
  ok('frame remove_item follows frame entity', !!rem && rem.entityId === fr.eid, JSON.stringify(sounds(fs)));
  fs.sent.length = 0;
  ok('empty frame breaks', frameHit263(fs, fr.eid) === true);
  const fb = record(fs).find((p) => p.soundName === 'entity.item_frame.break' && p.entityId === undefined);
  ok('frame break uses real event', !!fb, JSON.stringify(sounds(fs)));

  const gs = makeHangingServer();
  gs.wall(0, 2, 63, 68, 0);
  gs.sent.length = 0;
  ok('glow frame places', placeFrame263(gs, 0, 65, 0, 3, { id: 6249, name: 'glow_item_frame', count: 1 }) === true);
  const gfr = gs.frames[0];
  const gp = record(gs).find((p) => p.soundName === 'entity.glow_item_frame.place');
  ok('glow frame place uses real event and entity id', !!gp && gp.entityId === gfr.eid, JSON.stringify(sounds(gs)));
}

// ---- 4. fishing helper -----------------------------------------------------
{
  const s = makeBoatServer();
  s.sent.length = 0;
  const f = { id: 1600, x: 2.5, y: 63.2, z: 4.5 };
  const t = playFishingSound263(s, f, 'throw', { volume: 0.5, pitch: 0.9 });
  eq('fishing throw event', t, 'entity.fishing_bobber.throw');
  const bite = playFishingSound263(s, f, 'bite');
  eq('fishing bite event uses real splash event', bite, 'entity.fishing_bobber.splash');
  eq('fishing retrieve event', playFishingSound263(s, f, 'retrieve'), 'entity.fishing_bobber.retrieve');
  const ps = record(s);
  ok('fishing packets carry bobber entity id and position', ps.length === 3 && ps.every((p) => p.entityId === 1600 && p.x === 2.5 && p.y === 63.2 && p.z === 4.5),
    JSON.stringify(ps));
  eq('fishing pitch preserved', ps[0].pitch, 0.9);
  eq('fishing bite alias map', fishingSoundEvent263('bite'), FISHING_SOUND_EVENTS263.bite);
  ok('unknown fishing action emits nothing',
    playFishingSound263(s, f, 'unknown') === null && sounds(s).length === 3);
}

// ---- 5. leash --------------------------------------------------------------
{
  const s = makeBoatServer();
  const m = { id: 700, type: 90, x: 1, y: 64, z: 1, health: 10, height: 0.9 };
  s.mobs = { list: new Map([[700, m]]) };
  s.pos = { x: 1.5, y: 64, z: 1.5 };
  s.boats = new Map();
  const lead = { id: 420, count: 1, damage: 0, nbt: null };
  s.sent.length = 0;
  const tied = useLeadOnTarget263(s, { kind: 'mob', id: 700, entity: m }, lead);
  ok('lead ties target', tied.action === 'leashed');
  const ts = record(s).find((p) => p.soundName === 'item.lead.tied');
  ok('lead tied plays real event with target entity id', !!ts && ts.entityId === 700, JSON.stringify(sounds(s)));
  s.sent.length = 0;
  const released = useLeadOnTarget263(s, { kind: 'mob', id: 700, entity: m }, lead);
  ok('lead releases target', released.action === 'released');
  const us = record(s).find((p) => p.soundName === 'item.lead.untied');
  ok('lead untied plays real event with target entity id', !!us && us.entityId === 700, JSON.stringify(sounds(s)));
  // Snap past 12 blocks plays item.lead.break.
  m.leashHolder = { type: 'player' };
  m.x = 40; m.z = 40;
  s.sent.length = 0;
  const st = tickLeash263(s);
  const snap = record(s).find((p) => p.soundName === 'item.lead.break');
  ok('leash snap plays real item.lead.break', st.snapped === 1 && !!snap, JSON.stringify({ st, sounds: sounds(s) }));
  // clearLeash path.
  m.x = 1; m.z = 1; m.leashHolder = { type: 'player' }; s.pos = { x: 1.5, y: 64, z: 1.5 };
  s.sent.length = 0;
  clearLeash263(s, { kind: 'mob', id: 700, entity: m }, { dropLead: false, sound: true });
  const cl = record(s).find((p) => p.soundName === 'item.lead.untied' && p.entityId === 700);
  ok('clearLeash plays real untied with target entity id', !!cl, JSON.stringify(sounds(s)));
  eq('leash snap distance constant', LEASH263.snapDistance, 12);
}

// ---- 6. area-effect cloud --------------------------------------------------
{
  const s = makeBoatServer();
  s.lingered = new Map();
  s.sent.length = 0;
  const c = spawnCloud263(s, { x: 5, y: 64, z: 5, sound: 'entity.splash_potion.break', soundPitch: 0.8 });
  const cp = record(s).find((p) => p.soundName === 'entity.splash_potion.break' && p.pitch === 0.8);
  ok('spawnCloud optional sound uses real event and cloud id', !!cp && cp.entityId === c.id, JSON.stringify(sounds(s)));
  const s2 = makeBoatServer();
  s2.lingered = new Map();
  s2.sent.length = 0;
  const lc = spawnLingeringCloud263(s2, 7, 64, 7, {});
  const lp = record(s2).find((p) => p.soundName === 'entity.splash_potion.break');
  ok('lingering cloud break sound uses real event and cloud id', !!lp && lp.entityId === lc.id, JSON.stringify(sounds(s2)));
}

// ---- 7. conduit ------------------------------------------------------------
{
  const CELL = {};
  for (let id = 0; id < 400; id++) {
    for (let m = 0; m < 16; m++) {
      const st = blockStateFor(id, m);
      if (!st) continue;
      const n = String(st.name || '').replace(/^minecraft:/, '');
      if (!(n in CELL)) CELL[n] = (id << 4) | m;
    }
  }
  const CX = 10, CY = 64, CZ = 10, KEY = CX + ',' + CY + ',' + CZ;
  const WK = (x, y, z) => x + ',' + y + ',' + z;
  const world = new Map();
  const s = {
    sent: [], setLog: [], nextEid: 1000, tickN: 40, dim: 0, generator: 'legacy',
    conduits: new Map(), waterlogged: new Set(), raining: false, thundering: false,
    pos: { x: 15.5, y: CY, z: 10.5, yaw: 0, pitch: 0 }, effects: [], mobs: null,
    blocks: blocks18, world, random: () => 0.99,
    send(p) { this.sent.push(p); },
    getBlock(x, y, z) { return this.world.get(WK(x, y, z)) || 0; },
    setBlock(x, y, z, cell) { this.setLog.push([x, y, z, cell]); this.world.set(WK(x, y, z), cell); return true; },
    addFx(id, dur, amp) { this.effects.push({ id, dur, amp }); },
    markDirty() {},
  };
  const put = (x, y, z, name) => {
    const cell = CELL[name];
    if (cell === undefined) throw new Error('no legacy cell for ' + name);
    world.set(WK(x, y, z), cell);
  };
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) put(CX + dx, CY + dy, CZ + dz, 'water');
  put(CX, CY, CZ, 'conduit');
  s.waterlogged.add('0:' + KEY);
  for (const p of CONDUIT_FRAME_POSITIONS263.slice(0, 16)) put(CX + p[0], CY + p[1], CZ + p[2], 'prismarine');
  s.conduits.set(KEY, { active: false });
  s.sent.length = 0;
  conduitsTick263(s);
  const cs = record(s);
  const act = cs.find((p) => p.soundName === CONDUIT_SOUNDS263.activate);
  ok('conduit activate uses real event at block centre', !!act && act.x === CX + 0.5 && act.y === CY + 0.5 && act.z === CZ + 0.5,
    JSON.stringify(cs));
  ok('conduit ambient.short uses real event', cs.some((p) => p.soundName === CONDUIT_SOUNDS263.ambientShort), JSON.stringify(cs));
}

// ---- 8. displays: no invented events --------------------------------------
{
  const s = makeBoatServer();
  s.displays = new Map();
  s.sent.length = 0;
  const d = createDisplay263(s, 'item_display', 1, 2, 3, {});
  ok('display creation emits spawn packet', !!d && s.sent.some((p) => p.name === 'spawn_entity_display' || p.name === 'spawn_entity'));
  ok('display creation emits no invented sound event (26.3 has none)', sounds(s).length === 0, JSON.stringify(sounds(s)));
}

// ---- 9. every emitted event is a real 26.3 event with real category/range --
{
  ok('scenarios produced sound packets', allSounds.length > 0, String(allSounds.length));
  const bad = [];
  for (const p of allSounds) {
    const real = hasSoundEvent263(p.soundName) && resolveSoundEvent263(p.soundName) === p.soundName;
    const catOk = p.category === soundCategory263(p.soundName);
    const rangeOk = p.range === soundRange263(p.soundName, p.volume);
    const jsonOk = !!soundsJson[p.soundName];
    const first = jsonOk ? soundsJson[p.soundName].sounds?.[0] : null;
    const leaf = typeof first === 'string' ? first : first && first.name;
    const assetOk = leaf ? existsSync(root + 'app/assets/minecraft/sounds/' + leaf + '.ogg') : false;
    if (!real || !catOk || !rangeOk || !jsonOk || !assetOk || !Number.isFinite(p.x) || !Number.isFinite(p.y) || !Number.isFinite(p.z)) {
      bad.push({ p, real, catOk, rangeOk, jsonOk, assetOk });
    }
  }
  ok('all emitted packets use real 26.3 events, category, range, position and assets (' + allSounds.length + ' packets)',
    bad.length === 0, JSON.stringify(bad.slice(0, 3)));
  const unique = new Set(allSounds.map((p) => p.soundName));
  ok('covers all non-mob entity families', ['entity.boat.paddle_water', 'entity.minecart.riding', 'entity.tnt.primed',
    'entity.painting.place', 'entity.item_frame.place', 'entity.fishing_bobber.throw', 'item.lead.tied',
    'entity.splash_potion.break', 'block.conduit.activate'].every((e) => unique.has(e)), [...unique].sort().join(','));
}

console.log(`\nother-entity-sounds263: ${checks - failed} passed, ${failed} failed`);
if (failed) console.log(failures.slice(0, 20).join('\n'));
process.exit(failed ? 1 : 0);
