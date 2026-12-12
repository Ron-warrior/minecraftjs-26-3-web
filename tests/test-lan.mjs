// LAN in node: protocol round trips plus two peers over a fake channel.
// Run: node tests/test-lan.mjs
import fs from 'node:fs';
import { T, encode, decode, PROTO_VERSION } from '../app/js/net/lan-proto.js';
import { LanHost, LanGuest } from '../app/js/net/lan-session.js';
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

if (fails) { console.error(fails + ' failure(s)'); process.exit(1); }
console.log('lan: all checks passed');
