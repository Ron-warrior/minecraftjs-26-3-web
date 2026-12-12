// LAN in node: protocol round trips plus two peers over a fake channel.
// Run: node tests/test-lan.mjs
import fs from 'node:fs';
import { T, encode, decode, PROTO_VERSION } from '../app/js/net/lan-proto.js';
import { LanHost, LanGuest } from '../app/js/net/lan-session.js';
import { installGuestSync, installHostSync, meleeDamage, ticksOwed, guestSilent } from '../app/js/local/lan-sync.js';
import { fakePair } from '../app/js/net/lan-fake.js';
import { LocalServer } from '../app/js/local/server.js';
import { createGenerator } from '../app/js/local/worldgen.js';

let fails = 0;
const ok = (c, m) => { if (c) console.log('ok   ' + m); else { console.error('FAIL ' + m); fails++; } };
const eq = (a, b, m) => ok(a === b, m + ' (got ' + a + ', want ' + b + ')');
const tick = () => new Promise((r) => setTimeout(r, 0));

// ---- 1. protocol ----------------------------------------------------------
{
  const msgs = [
    { t: T.WELCOME, seed: '71', name: 'World', time: 1200, age: 5000, raining: true, worldType: 'default', generateStructures: true, gameMode: 'survival', x: 1.5, y: 64, z: -2.5, yaw: 90, pitch: 5, you: 'Guest', host: 'Host', hostId: 'host' },
    { t: T.EDITS, rows: [[1, 2, 3, 16], [-1, 70, 9, 340 << 4]] },
    { t: T.BLOCK, x: 10, y: 20, z: 30, state: 1 << 4 },
    { t: T.MOVE, id: 'guest', name: 'Guest', x: 1.25, y: 65, z: 2.5, yaw: 45, pitch: -10, held: 3, onGround: true },
    { t: T.PLAYERS, list: [{ id: 'host', name: 'Host' }, { id: 'guest', name: 'Guest' }] },
    { t: T.CHAT, name: 'Guest', text: 'hello world' },
    { t: T.TIME, time: 6000, age: 9000, raining: false },
    { t: T.HIT, id: 'guest', damage: 3 },
    { t: T.BYE, reason: 'bye' },
  ];
  for (const m of msgs) {
    const back = decode(encode(m));
    ok(!!back && back.t === m.t, 'round trip ' + m.t);
  }
  ok(decode(encode(msgs[2])).state === 16, 'block state survives the round trip');
  ok(decode(JSON.stringify({ v: PROTO_VERSION + 1, t: T.CHAT, text: 'x' })) === null, 'a different protocol version is rejected');
  ok(decode('not json') === null && decode('{}') === null && decode(null) === null, 'garbage is rejected');
  ok(decode(encode({ t: T.BLOCK, x: 1, y: 'no', z: 3, state: 4 })) === null, 'a bad block message is rejected');
  ok(decode(encode({ t: T.CHAT, name: 'a', text: 'x'.repeat(400) })).text.length === 256, 'chat text is capped');
  ok(encode({ t: T.CHAT, name: 'a', text: 'hi' }).length < 120, 'a chat message stays small');
}

// ---- 2. a server per peer, built the way the page builds one --------------
const root = process.cwd() + '/';
const load = (p) => JSON.parse(fs.readFileSync(root + p, 'utf8'));
const blocks = load('app/data/blocks.json');
const biomes = load('app/data/biomes.json');

function makeServer(seed) {
  const s = Object.create(LocalServer.prototype);
  s.seed = String(seed);
  s.blocks = blocks;
  s.gen = createGenerator(String(seed), { structures: true, worldType: 'default', generatorOptions: '' });
  s.dim = 0; s.tickN = 0; s.chunkVer = 0;
  s.pos = { x: 0.5, y: 64, z: 0.5, yaw: 0, pitch: 0, onGround: true };
  s.chunks = new Map(); s.edits = new Map(); s.fastKeys = new Set();
  s.disp = new Map(); s.carts = new Map(); s.nextEid = 1; s.sent = [];
  s.markDirty = () => {}; s.send = () => {};
  s.sendCmdbChunk = () => {}; s.sendPotsChunk = () => {}; s.sendBannersChunk = () => {};
  s.clientChunks = new Set();
  s.remotePlayers = new Map();
  s.lanLog = [];
  s.rules = { randomTickSpeed: 3, doFireTick: true, doDaylightCycle: true, doMobSpawning: true, doEntityDrops: true, keepInventory: false };
  s.gameMode = 0; s.health = 20; s.food = 20; s.sat = 5;
  s.isCreative = () => false; s.syncInventory = () => {}; s.sinv = { main: new Array(36).fill(null), armor: new Array(4).fill(null), craft: new Array(4).fill(null), cursor: null };
  s.time = 1000; s.age = 2000; s.raining = false; s.difficulty = 2;
  s.getChunk(0, 0); // generate the join chunk so block writes land
  return s;
}

const hostSrv = makeServer('71');
const guestSrv = makeServer('71');

const [chA, chB] = fakePair();

// world adapters: exactly the shape the browser bridge uses
function hostWorld() {
  return {
    snapshot() {
      return {
        seed: hostSrv.seed, name: 'LAN Test', time: hostSrv.time || 1000, age: hostSrv.age || 2000,
        raining: false, worldType: 'default', generateStructures: true, gameMode: 'survival',
        x: hostSrv.pos.x, y: hostSrv.pos.y, z: hostSrv.pos.z, yaw: 30, pitch: 0, hostName: 'Host',
        edits: [[0, 0, 0, 7 << 4], [1, 64, 1, 1 << 4]],
        players: [{ id: 'host', name: 'Host' }],
      };
    },
    onGuestBlock(b) { hostSrv.setBlock(b.x, b.y, b.z, b.state, { noGen: true }); },
    onGuestMove(p) { hostSrv.remotePlayers.set(p.id, p); },
    onGuestChat(name, text) { hostSrv.lanLog.push(name + ': ' + text); },
  };
}

const guest = { welcome: null, edits: [], blocks: [], chats: [], time: null, move: null };
function guestWorld() {
  return {
    onWelcome(m) { guest.welcome = m; },
    onEdits(rows) { guest.edits.push(...rows); for (const r of rows) guestSrv.setBlock(r[0], r[1], r[2], r[3], { noGen: true, remote: true }); },
    onBlock(b) { guest.blocks.push(b); guestSrv.setBlock(b.x, b.y, b.z, b.state, { remote: true }); },
    onMove(m) { guest.move = m; },
    onChat(name, text) { guest.chats.push(name + ': ' + text); },
    onTime(m) { guest.time = m; },
  };
}

// the host's server broadcasts every real change to the guest
let host = null;
hostSrv.lanOnBlock = (x, y, z, state) => { if (host) host.broadcastBlock(x, y, z, state); };
hostSrv.lanOnChat = (text) => { if (host) host.broadcastChat('Host', text); };

host = new LanHost(chA, hostWorld());
const guestPeer = new LanGuest(chB, guestWorld());
chA.open(); chB.open();
await tick();

// welcome + edits
ok(!!guest.welcome, 'guest gets the welcome message');
eq(guest.welcome.seed, '71', 'guest sees the host seed');
eq(guest.welcome.name, 'LAN Test', 'guest sees the host world name');
eq(new Set(guest.edits.map((r2) => r2.join(','))).size, 2, 'guest gets the whole edit set');
eq(guestSrv.getBlock(0, 0, 0) >> 4, 7, 'the edit is applied to the guest world');
eq(guestSrv.getBlock(1, 64, 1) >> 4, 1, 'a second edit is applied');

// guest -> host block
guestPeer.sendBlock(2, 70, 2, 16 << 4);
await tick();
eq(hostSrv.getBlock(2, 70, 2) >> 4, 16, 'a block placed by the guest is in the host world');

// host -> guest block (the server hook broadcasts, the way setBlock does)
hostSrv.setBlock(3, 100, 3, 20 << 4, { noGen: true });
await tick();
eq(guestSrv.getBlock(3, 100, 3) >> 4, 20, 'a block placed by the host appears in the guest world');
eq(guest.blocks.some((b) => b.x === 3 && b.y === 100 && b.z === 3), true, 'guest got the host block message');

// a chunk edit away from the visible 16x16
hostSrv.getChunk(2, -3);
hostSrv.setBlock(40, 100, -33, 45 << 4, { noGen: true });
await tick();
eq(guestSrv.getBlock(40, 100, -33) >> 4, 45, 'an edit two chunks away also reaches the guest');

// player movement
guestPeer.sendMove({ name: 'Guest', x: 5.5, y: 66, z: -1.5, yaw: 90, pitch: 10, held: 1 });
await tick();
eq(hostSrv.remotePlayers.get('guest').x, 5.5, 'the host has the guest position');
host.broadcastMove({ name: 'Host', x: 1.5, y: 65, z: 2.5, yaw: 180, pitch: -5, held: 0 });
await tick();
eq(guest.move.x, 1.5, 'the guest has the host position');
eq(guest.move.yaw, 180, 'the guest has the host yaw');

// chat both ways
guestPeer.sendChat('Guest', 'hi host');
await tick();
eq(hostSrv.lanLog[0], 'Guest: hi host', 'host sees the guest chat with a name');
host.broadcastChat('Host', 'hi guest');
await tick();
eq(guest.chats[0], 'Host: hi guest', 'guest sees the host chat with a name');

// time and weather
host.broadcastTime(7000, 9000, true);
await tick();
eq(guest.time.time, 7000, 'guest has the host time');
eq(guest.time.raining, true, 'guest has the host weather');

// disconnect leaves the host running
guestPeer.close();
await tick();
ok(host.closed === true, 'the host session ends when the guest channel closes');
hostSrv.lanOnBlock = (x, y, z, state) => { if (host && !host.closed) host.broadcastBlock(x, y, z, state); };
hostSrv.setBlock(4, 101, 4, 1 << 4, { noGen: true });
ok(hostSrv.getBlock(4, 101, 4) >> 4 === 1, 'the host world keeps working alone');

// ---- 3. the guest rejoins the same world with a new channel -------------
{
  const [cA, cB] = fakePair();
  const host2 = new LanHost(cA, hostWorld());
  const guest2 = new LanGuest(cB, guestWorld());
  cA.open(); cB.open();
  await tick();
  ok(!!guest2.welcome && guest2.welcome.seed === '71', 'a second guest joins the same world');
  guest2.sendBlock(5, 101, 5, 4 << 4);
  await tick();
  eq(hostSrv.getBlock(5, 101, 5) >> 4, 4, 'the rejoined guest can still edit the world');
  guest2.close();
}

// ---- 4. mobs, damage and the guest profile -------------------------------
function fakeGame() {
  const map = new Map();
  const calls = { spawn: [], teleport: [], removed: [] };
  const entities = {
    map,
    spawnMob(p) { calls.spawn.push(p); map.set(p.entityId, { ...p, kind: 'mob', x: p.x, y: p.y, z: p.z, health: 20 }); },
    teleport(p) { calls.teleport.push(p); const e = map.get(p.entityId); if (e) { e.x = p.x; e.y = p.y; e.z = p.z; } },
  };
  return { entities, calls, entityRenderer: { remove(e) { calls.removed.push(e.entityId); } }, hud: { lines: [], addChat(t) { this.lines.push(t); } }, particles: { explosion() {} } };
}
{
  const [cA, cB] = fakePair();
  const g = fakeGame();
  const guestSrv = { sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null) }, health: 20, food: 20, xpLevel: 0, xp: 0, damage(n) { this.health -= n; }, syncInventory() {}, send() {}, chat() {} };
  const host = new LanHost(cA, { snapshot: () => ({ seed: '1', name: 'W', x: 0, y: 64, z: 0, edits: [], players: [] }) });
  const gs = new LanGuest(cB, {});
  const bridge = { game: g, server: guestSrv, session: gs };
  installGuestSync(bridge);
  installHostSync({ game: g, server: { mobs: { list: new Map(), hurt() {} }, pos: { x: 0, y: 64, z: 0 }, drops: new Map() }, session: host, guestPos: { x: 0, y: 64, z: 0 } });
  cA.open(); cB.open();
  await tick();

  host.broadcastMobs([[7, 54, 3, 65, 4, 90, 20], [8, 90, 5, 65, 5, 0, 8]]);
  await tick();
  eq(g.calls.spawn.length, 2, 'two host mobs are drawn on the guest');
  eq(g.calls.spawn[0].type, 54, 'the mob keeps its type');
  host.broadcastMobs([[7, 54, 3.5, 65, 4.5, 180, 12]]);
  await tick();
  eq(g.calls.teleport.length, 1, 'a moved mob is moved on the guest');
  eq(g.calls.teleport[0].yaw, 180, 'a moved mob keeps its yaw');
  eq(g.calls.removed.length, 1, 'a mob the host no longer lists is removed');

  // the guest held a diamond sword: 7 damage points
  eq(meleeDamage(276), 7, 'a diamond sword does 7');
  eq(meleeDamage(0), 1, 'an empty hand does 1');

  // damage to the guest's own player
  host.broadcastDamage(5, 'player');
  await tick();
  eq(guestSrv.health, 15, 'the host can damage the guest');

  // the real install order: the guest bridge exists before its server does
  {
    const [cA2, cB2] = fakePair();
    const srv = { sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null) }, health: 20, food: 20, xpLevel: 0, xp: 0, hurt: 0, damage(n) { this.hurt++; this.health -= n; }, syncInventory() {}, send() {}, chat() {} };
    const late = { game: fakeGame(), server: null, session: new LanGuest(cB2, {}) };
    installGuestSync(late);
    cA2.open(); cB2.open();
    await tick();
    late.server = srv; // the world starts after the bridge is installed
    new LanHost(cA2, { snapshot: () => ({}) }).broadcastDamage(4, 'player');
    await tick();
    eq(srv.health, 16, 'damage reaches a server that started after the bridge');
    eq(srv.hurt, 1, 'the hit goes through the server damage path, not a raw subtraction');

    // a profile that arrives before the world starts is kept, not dropped
    const late2 = { game: fakeGame(), server: null, session: new LanGuest(fakePair()[1], {}) };
    installGuestSync(late2);
    late2.session.world.onProfile({ main: [{ id: 276, count: 1, damage: 0 }], armor: [], hp: 9, food: 8, level: 5, xp: 40 });
    eq(late2.pendingProfile && late2.pendingProfile.hp, 9, 'an early profile is buffered while the world starts');
  }

  // the host punches the guest's player: no local mob, a DMG message instead
  {
    const [cA3, cB3] = fakePair();
    const guestSrv2 = { sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null) }, health: 20, food: 20, xpLevel: 0, xp: 0, damage(n) { this.health -= n; }, syncInventory() {}, send() {}, chat() {} };
    let used = 0;
    const hs = { mobs: { list: new Map(), hurt() {} }, pos: { x: 0, y: 64, z: 0 }, drops: new Map(), onUseEntity() { used++; } };
    const host2 = new LanHost(cA3, { snapshot: () => ({}) });
    installHostSync({ game: fakeGame(), server: hs, session: host2, guestPos: { x: 0, y: 64, z: 0 }, meleeDamage: () => 6 });
    const guest2 = { game: fakeGame(), server: guestSrv2, session: new LanGuest(cB3, {}) };
    installGuestSync(guest2);
    cA3.open(); cB3.open();
    await tick();
    hs.onUseEntity({ mouse: 1, target: -9000 }); // the guest's entity on the host
    await tick();
    eq(guestSrv2.health, 14, 'the host punching the guest does the held weapon damage');
    eq(used, 0, 'the hit is not also applied to a local mob');
  }

  // the guest profile comes back on rejoin
  host.sendProfile({ main: [{ id: 276, count: 1, damage: 0 }, ...new Array(35).fill(null)], armor: [{ id: 306, count: 1, damage: 0 }, null, null, null], hp: 12, food: 9, level: 7, xp: 120 });
  await tick();
  eq(guestSrv.sinv.main[0].id, 276, 'the guest gets its sword back');
  eq(guestSrv.sinv.armor[0].id, 306, 'the guest gets its helmet back');
  eq(guestSrv.health, 12, 'the guest health survives the rejoin');
  eq(guestSrv.xpLevel, 7, 'the guest xp level survives the rejoin');
  eq(guestSrv.food, 9, 'the guest hunger survives the rejoin');
}

// ---- 6. items, arrows, mob status, the hidden-tab catch-up ----------------
{
  const [cA, cB] = fakePair();
  const calls = { spawnObject: [], teleport: [], status: [], metadata: [], removed: [], given: [] };
  const ents = {
    map: new Map(), spawn: [],
    spawnObject(p) { calls.spawnObject.push(p); this.map.set(p.entityId, { ...p, kind: 'object' }); },
    spawnMob(p) { this.map.set(p.entityId, { ...p, kind: 'mob', health: 20 }); },
    teleport(p) { calls.teleport.push(p); },
    onStatus(p) { calls.status.push(p); },
    metadata(p) { calls.metadata.push(p); },
  };
  const g = { entities: ents, entityRenderer: { remove(e) { calls.removed.push(e.entityId); } }, hud: { addChat() {} }, particles: { explosion() {} } };
  const srv = { sinv: { main: new Array(36).fill(null), armor: new Array(4).fill(null) }, health: 20, food: 20, xpLevel: 0, xp: 0, shots: new Map(),
    damage() {}, syncInventory() {}, send() {}, chat() {}, addToPlayer(it) { calls.given.push(it); } };
  const host = new LanHost(cA, { snapshot: () => ({}) });
  const gs = new LanGuest(cB, {});
  installGuestSync({ game: g, server: srv, session: gs });
  cA.open(); cB.open();
  await tick();

  host.broadcastItems([[7, 264, 3, 0, 1, 64, 2]]);
  await tick();
  eq(calls.spawnObject.length, 1, 'a dropped item is drawn on the guest');
  eq(calls.spawnObject[0].type, 2, 'the drop is an item entity');
  eq(calls.metadata[0].metadata[10].id, 264, 'the item entity carries its stack');

  host.broadcastShots([[9, 5, 64, 5, 0]]);
  await tick();
  eq(calls.spawnObject.length, 2, 'an arrow is drawn on the guest');
  eq(calls.spawnObject[1].type, 60, 'the arrow is an arrow entity');
  host.broadcastShots([[9, 6, 64, 5, 0]]);
  await tick();
  eq(calls.teleport[calls.teleport.length - 1].x, 6, 'a moving arrow is moved on the guest');

  host.broadcastMobs([[3, 54, 1, 64, 1, 0, 10]]);
  await tick();
  host.broadcastMobStatus(3, 3);
  await tick();
  eq(calls.status.length, 1, 'a mob death is shown on the guest');
  eq(calls.status[0].entityStatus, 3, 'the guest runs the death animation');

  host.broadcastPick(7, { id: 264, count: 3, damage: 0 });
  await tick();
  eq(calls.given.length, 1, 'a pickup gives the guest its item');
  eq(calls.given[0].id, 264, 'the picked item is the dropped item');
  ok(calls.removed.includes(calls.spawnObject[0].entityId), 'the picked item disappears for the guest');

  host.broadcastShots([]);
  await tick();
  ok(calls.removed.includes(calls.spawnObject[1].entityId), 'a finished arrow disappears for the guest');
}

{
  const [cA, cB] = fakePair();
  const drops = new Map([[7, { x: 1, y: 64, z: 1, age: 30, item: { id: 264, count: 2, damage: 0 } }]]);
  const shots = new Map();
  const mobs = { list: new Map([[3, { id: 3, type: 54, x: 1, y: 64, z: 1, health: 10 }]]), hurt(id, n) { const m = this.list.get(id); m.health -= n; } };
  const hs = { drops, shots, mobs, pos: { x: 0, y: 64, z: 0 }, dropsTick() {}, onUseEntity() {}, health: 20 };
  const hw = {};
  const host = new LanHost(cA, hw);
  const guest = new LanGuest(cB, {});
  const bridge = { game: { entityRenderer: {}, particles: {} }, server: hs, session: host, guestPos: { x: 2, y: 64, z: 1 }, meleeDamage: () => 6 };
  installHostSync(bridge);
  cA.open(); cB.open();
  await tick();

  hs.dropsTick();
  await tick();
  eq(drops.size, 0, 'the drop is taken while the guest is the nearest player');

  hs.drops.set(9, { x: 1, y: 64, z: 1, age: 30, item: { id: 264, count: 2, damage: 0 } });
  bridge.guestPos = { x: 90, y: 64, z: 90 };
  hs.dropsTick();
  await tick();
  eq(drops.size, 1, 'a far guest does not take the drop');

  hw.onGuestArrow({ id: 4, x: 1, y: 64, z: 1, vx: 0.1, vy: 0, vz: 0, dmg: 5, crit: false });
  ok(shots.has(-4), 'a guest arrow flies on the host world');
  eq(shots.get(-4).baseDamage, 5, 'the guest arrow keeps its damage');

  eq(meleeDamage(276), 7, 'a plain diamond sword does 7');
  eq(meleeDamage(276, new Map([[16, 5]])), 10, 'Sharpness V adds 3 (0.5 + 0.5 x 5)');
  eq(meleeDamage(276, new Map([[17, 5]]), 54), 19, 'Smite V adds 12.5 against the undead');
  eq(meleeDamage(276, new Map([[17, 5]]), 52), 7, 'Smite does nothing to a spider');
  eq(meleeDamage(276, new Map([[18, 5]]), 52), 19, 'Bane V adds 12.5 against an arthropod');
  eq(meleeDamage(0, new Map([[16, 1]])), 2, 'Sharpness I on a fist: 1 + 1');
}

{
  // a killing blow takes the mob out of the host list inside hurt(): the guest
  // must still get the death status, not a hurt status for a mob that is gone
  const [cA, cB] = fakePair();
  const statuses = [];
  const list = new Map([[5, { id: 5, type: 54, x: 0, y: 64, z: 0, health: 3 }]]);
  const mobs = { list, hurt(id, n) { const m = this.list.get(id); if (!m) return; m.health -= n; if (m.health <= 0) this.list.delete(id); } };
  const hs = { mobs, drops: new Map(), shots: new Map(), pos: { x: 0, y: 64, z: 0 }, dropsTick() {}, onUseEntity() {}, health: 20 };
  const host = new LanHost(cA, {});
  installHostSync({ game: { entities: { map: new Map() }, entityRenderer: {}, particles: {} }, server: hs, session: host, guestPos: { x: 0, y: 64, z: 0 } });
  const gs = new LanGuest(cB, {});
  installGuestSync({ game: { entities: { map: new Map(), spawnMob(p) { this.map.set(p.entityId, { ...p, kind: 'mob', health: 20 }); }, teleport() {}, onStatus(p) { statuses.push(p.entityStatus); } }, entityRenderer: { remove() {} }, hud: { addChat() {} }, particles: {} }, server: null, session: gs });
  cA.open(); cB.open();
  await tick();
  host.broadcastMobs([[5, 54, 0, 64, 0, 0, 3]]);
  await tick();
  hs.mobs.hurt(5, 1);
  await tick();
  eq(statuses[0], 2, 'a non-fatal hit sends the hurt status');
  hs.mobs.hurt(5, 5);
  await tick();
  eq(statuses[1], 3, 'a killing hit sends the death status even when the mob leaves the list');
  host.close && host.close();
}

{
  // a dead guest must not hold the host slot: silence closes it, and a new
  // peer joins straight after
  eq(guestSilent(20000, 5000), true, '13 s of silence is a dead guest');
  eq(guestSilent(16000, 5000), false, '11 s of silence is still a live guest');
  eq(guestSilent(20000, 0), false, 'the watchdog does not fire before any guest move');
  eq(guestSilent(20000, 5000, 30000), false, 'the limit is configurable');
  {
    const [cA, cB] = fakePair();
    let closes = 0;
    const world = { onGuestMove() {}, onClose() { closes++; } };
    const host = new LanHost(cA, world);
    const g1 = new LanGuest(cB, {});
    cA.open(); cB.open();
    await tick();
    host._handle({ t: 'move', x: 1, y: 64, z: 1, name: 'Guest' });
    ok(host.lastMove > 0, 'a guest move marks the peer as alive');
    host.close('guest silent');
    ok(host.closed === true, 'a silent peer is closed out of its slot');
    const [cC, cD] = fakePair();
    const host2 = new LanHost(cC, { snapshot: () => ({ seed: '5', edits: [] }) });
    let welcomed = null;
    new LanGuest(cD, { onWelcome: (m) => { welcomed = m; } });
    cC.open(); cD.open();
    await tick();
    ok(!!welcomed && welcomed.seed === '5', 'a new peer joins right after the dead one');
  }
}

{
  // the guest's melee damage comes from its own server inventory, with the
  // same meleeDamage() the host uses
  const [cA, cB] = fakePair();
  const host = new LanHost(cA, {});
  const srv = { sinv: { main: new Array(36).fill(null), armor: [] }, health: 20, food: 20, xpLevel: 0, xp: 0, shots: new Map(),
    addToPlayer() {}, syncInventory() {}, send() {}, chat() {}, damage() {},
    anvilEnchPairs(st) { return (st && st.nbt && st.nbt.ench) || []; } };
  const bridge = { game: { heldSlot: 0, entities: { map: new Map() }, entityRenderer: {}, hud: { addChat() {} }, particles: {} }, server: srv, session: new LanGuest(cB, {}) };
  installGuestSync(bridge);
  cA.open(); cB.open();
  await tick();
  eq(bridge.meleeDamage(), 1, 'an empty hand does 1 from the server inventory');
  srv.sinv.main[0] = { id: 268, count: 1, damage: 0 };
  eq(bridge.meleeDamage(), 4, 'a wood sword does 4');
  srv.sinv.main[0] = { id: 267, count: 1, damage: 0 };
  eq(bridge.meleeDamage(), 6, 'an iron sword does 6');
  srv.sinv.main[0] = { id: 276, count: 1, damage: 0 };
  eq(bridge.meleeDamage(), 7, 'a diamond sword does 7');
  srv.sinv.main[0] = { id: 276, count: 1, damage: 0, nbt: { ench: [[16, 5]] } };
  eq(bridge.meleeDamage(), 10, 'a Sharpness V diamond sword does 10');
  eq(bridge.meleeDamage(52), 10, 'Sharpness does not care about the mob');
  srv.sinv.main[0] = { id: 276, count: 1, damage: 0, nbt: { ench: [[17, 5]] } };
  eq(bridge.meleeDamage(54), 19, 'Smite V on a diamond sword does 19 to a zombie');
  eq(bridge.meleeDamage(52), 7, 'Smite V does 7 to a spider');
}

{
  // one session for the life of the host: the peer is swapped, the session stays
  const sent = [];
  const chan = { _m: null, _o: null, _c: null, closed: false,
    onMessage(fn) { this._m = fn; }, onOpen(fn) { this._o = fn; }, onClose(fn) { this._c = fn; },
    send(t) { sent.push(t); }, close() { this.closed = true; } };
  const attached = [], dropped = [];
  const host = new LanHost(chan, {
    snapshot: () => ({ seed: '9', edits: [] }),
    onPeerAttached: (p, prev) => attached.push([p.id, prev && prev.id]),
    onPeerDropped: (r) => dropped.push(r),
  });
  ok(host.peer === null, 'a host starts with no peer attached');
  host.broadcastMobs([[1, 54, 0, 64, 0, 0, 20]]);
  eq(sent.length, 0, 'no snapshot goes out before a peer attaches');
  host._handle({ t: T.HELLO, id: 'g1' });
  eq(attached.length, 1, 'a HELLO attaches the first peer');
  eq(attached[0][0], 'g1', 'the attached peer carries its id');
  sent.length = 0;
  host.broadcastMobs([[1, 54, 0, 64, 0, 0, 20]]);
  eq(sent.length, 1, 'a snapshot goes out to the attached peer');
  host._handle({ t: T.HELLO, id: 'g2' });
  eq(attached.length, 2, 'a second HELLO on the same open session attaches');
  eq(attached[1][1], 'g1', 'the second attach names the peer it replaced');
  host._handle({ t: T.HELLO, id: 'g3' });
  eq(attached[2][0], 'g3', 'a third HELLO replaces the second');
  host.dropPeer('guest silent');
  eq(dropped[0], 'guest silent', 'dropping the peer names the reason');
  ok(host.closed === false, 'dropping a peer keeps the session open');
  sent.length = 0;
  host.broadcastMobs([[1, 54, 0, 64, 0, 0, 20]]);
  eq(sent.length, 0, 'no snapshot goes out after the peer was dropped');
  host._handle({ t: T.HELLO, id: 'g4' });
  eq(attached[3][0], 'g4', 'a later HELLO attaches again after a drop');
  // the explicit close ends hosting for real
  host.close('host stopped');
  ok(chan.closed === true, 'an explicit close closes the channel');
  const before = attached.length;
  host._handle({ t: T.HELLO, id: 'g5' });
  host.broadcastMobs([[1, 54, 0, 64, 0, 0, 20]]);
  eq(attached.length, before, 'a HELLO after the explicit close does not attach');
}

{
  eq(ticksOwed(1000, 0), 20, '1 s hidden owes 20 ticks');
  eq(ticksOwed(1000, 19), 1, 'one tick already run leaves one owed');
  eq(ticksOwed(1000, 20), 0, 'ticks any source ran are not repeated');
  eq(ticksOwed(100, 10), 0, 'frames that ran more than owed owe nothing');
  eq(ticksOwed(30000, 600), 0, 'a full 30 s of ticks owes nothing');
  eq(ticksOwed(30000, 0), 200, 'one burst is capped at 10 s of ticks');
  eq(ticksOwed(30000, 200), 200, 'the cap holds after a partial run');
  eq(ticksOwed(NaN, NaN), 0, 'bad input owes nothing');
  // strict clock: a 50 ms Worker over 30 s of real time adds up to 600 ticks,
  // with small jitter around the interval
  for (const step of [46, 50, 53, 57, 62, 91]) {
    let ran = 0;
    for (let t = step; t <= 30000; t += step) ran += ticksOwed(t, ran);
    eq(ran >= 598 && ran <= 600, true, `a Worker firing every ${step} ms runs 600 ticks in 30 s (got ${ran})`);
  }
  // one message after a long stall may not replay more than 200 ticks
  let burst = 0;
  burst = ticksOwed(30000, 0);
  eq(burst, 200, 'a stalled Worker bursts at most 200 ticks');
}

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('lan: all checks passed');
