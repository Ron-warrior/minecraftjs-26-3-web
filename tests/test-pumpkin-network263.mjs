// test-pumpkin-network263.mjs — live protocol check against the real Pumpkin
// 26.3 WASM server (app/pumpkin/parts/server-*.bin).
//
// Drives the real client code (tcp.js VanillaSocket + session-modern config
// router + modern-play.js decoders/replies) through:
//   connect     handshake -> login hello -> login ack -> config packs ->
//               client_information + finish_configuration -> play
//   join        play LOGIN decoded, player_loaded sent, position received
//   teleport    accept_teleportation (0x00 + id + echoed x/y/z/yaw/pitch)
//   chunk batch chunk_batch_start/finished received, chunk_batch_received sent
//   tick end    client_tick_end (0x0d) sent with movement, server keeps up
//   keep-alive  play keep_alive (0x2d i64) answered with 0x1c + same i64
//
// The wasm server is the oracle: it must stay in play state and keep answering
// movement/chunk packets after every client reply.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..');

const checks = [];
const ok = (name, pass, detail) => {
  checks.push([name, !!pass, detail === undefined ? '' : String(detail)]);
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(pred, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true;
    await sleep(50);
  }
  return false;
}

// ---- boot the real server in-tab -------------------------------------------
const parts = [0, 1, 2].map((i) => readFileSync(join(REPO, 'app/pumpkin/parts', `server-${i}.bin`)));
const wasmBytes = new Uint8Array(Buffer.concat(parts));
globalThis.__PUMPKIN_WASM_BYTES__ = wasmBytes;

const { openPumpkinLocalInline } = await import('../app/js/net/pumpkin-local.js');
const { VanillaSocket } = await import('../app/js/net/tcp.js');
const modern = await import('../app/js/protocol/modern-play.js');
const pm = await import('../app/js/protocol/proto-modern.js');
const cm = await import('../app/js/protocol/config-modern.js');
const { Reader, Writer } = await import('../app/js/protocol/buffer.js');

const stripFrame = (framed) => {
  const r = new Reader(framed);
  r.varint();
  return framed.slice(r.offset);
};

const t0 = Date.now();
const stream = await openPumpkinLocalInline({
  world: {
    id: 'net-verify-263', name: 'Net Verify', seed: '12345', gameMode: 1,
    type: 'normal', difficulty: 2, viewDistance: 2, simulationDistance: 5, gameRules: {},
  },
});
ok('server stream opened with protocol 777', stream && stream.protocol === 777, stream && stream.protocol);
ok('server boot under 30s', Date.now() - t0 < 30000, (Date.now() - t0) + 'ms');

// ---- capture every framed client packet as unframed (id + body) -----------
const clientPackets = []; // { id, body, unframed }
let rawClientPending = new Uint8Array(0);
const realWrite = stream.write.bind(stream);
stream.write = (bytes) => {
  const merged = new Uint8Array(rawClientPending.length + bytes.length);
  merged.set(rawClientPending); merged.set(bytes, rawClientPending.length);
  rawClientPending = merged;
  for (;;) {
    const r = new Reader(rawClientPending);
    let len;
    try { len = r.varint(); } catch { break; }
    if (rawClientPending.length < r.offset + len) break;
    const unframed = rawClientPending.slice(r.offset, r.offset + len);
    rawClientPending = rawClientPending.slice(r.offset + len);
    const rr = new Reader(unframed);
    const id = rr.varint();
    clientPackets.push({ id, body: unframed.slice(rr.offset), unframed });
  }
  realWrite(bytes);
};

// ---- drive the real VanillaSocket + modern-play reply logic ----------------
let sock;
let closedReason = null;
const serverErrors = [];
const events = [];
const serverPacketIds = [];
const mapChunks = [];
let loginEvent = null;
let positionEvent = null;
let firstPositionPacket = null;
let batchStarts = 0;
let batchFinishes = 0;
let batchReply = null;
let keepAliveExpect = null;
let keepAlivePackets = 0;

const ctx = {
  statesData: null,
  // Minimal block name table is enough for the packets decoded here: the
  // server's spawn chunk maps states to "stone"/"grass"/"dirt"/"bedrock"/"air".
  baseByName: new Map([['air', 0], ['stone', 1], ['grass', 2], ['dirt', 3], ['bedrock', 7]]),
  cache: new Map(),
};

sock = new VanillaSocket({ type: 'local', stream });
sock.on('modern_packet', (p) => {
  const r = new Reader(p);
  const id = r.varint();
  const body = p.slice(r.offset);
  serverPacketIds.push(id);
  if (id === 0x2d) {
    keepAlivePackets++;
    keepAliveExpect = body.slice(); // raw 8-byte i64 id
    return; // tcp.js answered it before emitting
  }
  if (id === 0x0c) batchStarts++;
  if (id === 0x0b) batchFinishes++;
  let out = null;
  try {
    out = modern.decodeModernGamePacket(id, body, ctx);
  } catch (e) {
    serverErrors.push(`decode ${id}: ${e.message}`);
  }
  if (id === 0x49) {
    try {
      const pos = pm.decodePlayPosition(new Reader(body));
      if (!firstPositionPacket) firstPositionPacket = pos;
    } catch (e) { serverErrors.push('position raw: ' + e.message); }
  }
  if (out) {
    for (const packet of out.send) {
      const rid = new Reader(packet).varint();
      if (rid === 0x0b && !batchReply) batchReply = packet;
      sock.sendBinary(packet);
    }
    for (const ev of out.events) {
      events.push(ev.name);
      if (ev.name === 'login') loginEvent = ev;
      if (ev.name === 'position') positionEvent = ev;
      if (ev.name === 'map_chunk') mapChunks.push([ev.x, ev.z]);
    }
  }
});
sock.on('text', (text) => {
  try {
    const m = JSON.parse(text);
    if (m.type === 'error' || m.type === 'kicked') serverErrors.push(JSON.stringify(m));
  } catch {}
});
sock.on('close', () => { closedReason = closedReason || 'socket closed'; });

// ============================================================================
// 1. connect: handshake -> login -> config -> play
// ============================================================================
sock.sendText(JSON.stringify({ type: 'connect', host: 'localhost', port: 25565, username: 'WebPlayer', protocol: 777 }));

const reachedPlay = await waitFor(() => sock.state === 'play', 15000, 'play state');
ok('connect reaches play state', reachedPlay, sock.state + ' ' + serverErrors.join('; '));

// Handshake, login hello, login acknowledged, config select_known_packs /
// client_information / finish_configuration must all be on the client wire.
const unframedOf = (p) => p.unframed;
const handshakeExpected = stripFrame(pm.buildHandshake('localhost', 25565, 2, 777));
const handshakePkt = clientPackets.find((p) => p.unframed.length === handshakeExpected.length
  && p.unframed.every((b, i) => b === handshakeExpected[i]));
ok('connect: handshake (protocol 777, next_state 2) sent', !!handshakePkt);

const loginHello = clientPackets.find((p) => p.id === 0x00
  && p.unframed !== handshakePkt?.unframed
  && p.body.length > 20 && p.body[1] >= 3);
let loginHelloName = null;
try {
  if (loginHello) {
    const rr = new Reader(loginHello.body);
    loginHelloName = rr.string();
  }
} catch {}
ok('connect: login hello (0x00 username + UUID) sent', loginHelloName === 'WebPlayer', loginHelloName);

const loginAckExpected = stripFrame(pm.buildLoginAcknowledged());
ok('connect: login_acknowledged (0x03) sent',
  clientPackets.some((p) => p.unframed.length === 1 && p.unframed[0] === loginAckExpected[0]));

const knownPacksExpected = stripFrame(cm.buildSelectKnownPacks());
ok('connect: config select_known_packs (0x07) sent',
  clientPackets.some((p) => p.unframed.length === knownPacksExpected.length
    && p.unframed.every((b, i) => b === knownPacksExpected[i])));

const clientInfoExpected = stripFrame(cm.buildClientInformation(12));
ok('connect: config client_information (0x00) sent',
  clientPackets.some((p) => p.unframed.length === clientInfoExpected.length
    && p.unframed.every((b, i) => b === clientInfoExpected[i])));

const finishExpected = stripFrame(cm.buildConfigFinish());
ok('connect: config finish_configuration (0x03) sent',
  clientPackets.filter((p) => p.unframed.length === 1 && p.unframed[0] === finishExpected[0]).length >= 2);

// ============================================================================
// 2. join + teleport confirm + chunk batch
// ============================================================================
const gotJoin = await waitFor(() => !!loginEvent && !!positionEvent && mapChunks.length > 0, 20000, 'join');
ok('join: play login decoded', !!loginEvent && loginEvent.modernJoin === true,
  loginEvent ? JSON.stringify({ entityId: loginEvent.entityId, gameMode: loginEvent.gameMode, dimension: loginEvent.dimension }) : 'missing');
ok('join: player_loaded (0x2c) sent after login', (() => {
  const exp = pm.unframedPlayerLoaded();
  return clientPackets.some((p) => p.unframed.length === exp.length && p.unframed.every((b, i) => b === exp[i]));
})());
ok('join: player position received', !!positionEvent && Number.isFinite(positionEvent.x) && Number.isFinite(positionEvent.y) && Number.isFinite(positionEvent.z),
  positionEvent ? `${positionEvent.x},${positionEvent.y},${positionEvent.z}` : 'missing');
ok('join: chunks decoded through modern-play bridge', mapChunks.length > 0, mapChunks.length + ' chunks');

// accept_teleportation: 0x00 + VarInt teleport id + f64 x,y,z + f32 yaw,pitch
const tpExpected = pm.unframedTeleportConfirm(
  firstPositionPacket.teleportId, firstPositionPacket.x, firstPositionPacket.y,
  firstPositionPacket.z, firstPositionPacket.yaw, firstPositionPacket.pitch);
const tpPkt = clientPackets.find((p) => p.unframed.length === tpExpected.length
  && p.unframed.every((b, i) => b === tpExpected[i]));
ok('teleport: accept_teleportation (0x00) echoes id + position + rotation', !!tpPkt,
  tpPkt ? tpExpected.length + ' bytes, teleportId ' + firstPositionPacket.teleportId : 'missing');
ok('teleport: layout is id + 6 numeric fields', (() => {
  if (!tpPkt) return false;
  try {
    const r = new Reader(tpPkt.body);
    const tid = r.varint();
    return tid === firstPositionPacket.teleportId && r.remaining() === 32;
  } catch { return false; }
})());

ok('chunk batch: start/finished received', batchStarts > 0 && batchFinishes > 0, `start ${batchStarts}, finished ${batchFinishes}`);
ok('chunk batch: chunk_batch_received (0x0b) f32 reply sent', (() => {
  if (!batchReply) return false;
  const expId = new Reader(batchReply).varint();
  if (expId !== 0x0b) return false;
  const r = new Reader(batchReply); r.varint();
  const rate = r.f32();
  return Number.isFinite(rate) && rate > 0;
})(), batchReply ? Buffer.from(batchReply).toString('hex') : 'missing');

// ============================================================================
// 3. teleport confirm accepted: server stays in play and keeps streaming
// ============================================================================
const chunksAfterTp = mapChunks.length;
const movedX = (firstPositionPacket ? firstPositionPacket.x : 103.5) + 40;
const movedY = firstPositionPacket ? firstPositionPacket.y : 142;
const movedZ = firstPositionPacket ? firstPositionPacket.z : -27.5;
for (let i = 0; i < 12; i++) {
  sock.sendBinary(modern.unframedMovePos(movedX + i * 0.1, movedY, movedZ + i * 0.02, true));
  sock.sendBinary(pm.unframedClientTickEnd());
  await sleep(60);
}
await sleep(300);

// client_tick_end is sent every tick together with movement and carries no body.
ok('client tick end: unframedClientTickEnd is exactly id 0x0d', (() => {
  const b = pm.unframedClientTickEnd();
  return b.length === 1 && b[0] === 0x0d;
})());
ok('client tick end: sent with movement after join',
  clientPackets.filter((p) => p.unframed.length === 1 && p.unframed[0] === 0x0d).length >= 12,
  clientPackets.filter((p) => p.unframed.length === 1 && p.unframed[0] === 0x0d).length + ' packets');

const serverKeptUp = await waitFor(() => mapChunks.length > chunksAfterTp || events.filter((e) => e === 'position').length > 1, 8000, 'server follows movement');
ok('teleport + tick end accepted: server streams new chunks/position', serverKeptUp,
  `chunks ${chunksAfterTp} -> ${mapChunks.length}, positions ${events.filter((e) => e === 'position').length}`);
ok('connection stays in play after teleport/movement', sock.state === 'play' && !closedReason, `${sock.state} ${closedReason || ''}`);

// 26.3 again: player_command (0x2a) is used for sprint/sneak instead of the
// 1.8 entity_action (0x0b) that collides with chunk_batch_received.
const pc = modern.unframedPlayerCommand(7, 3);
{
  const r = new Reader(pc);
  ok('player command: id 0x2a + entityId/action/jumpBoost',
    r.varint() === 0x2a && r.varint() === 7 && r.varint() === 3 && r.varint() === 0);
}
const gameSrc = readFileSync(join(REPO, 'app/js/game/game.js'), 'utf8');
ok('game.js modern movement sends client_tick_end', /if \(this\.modernServer\)[\s\S]*?unframedClientTickEnd\(\)/.test(gameSrc));
ok('game.js modern sprint/sneak uses player_command', /unframedPlayerCommand\(this\.entityId/.test(gameSrc)
  && /unframedPlayerCommand/.test(gameSrc.slice(gameSrc.indexOf("import { decodeModernGamePacket"))));

// ============================================================================
// 4. keep-alive: real server sends 0x2d i64; tcp.js answers 0x1c + same i64
// ============================================================================
// The server's play keep-alive interval is about 12 s; pump tick_end while waiting.
const kaStart = Date.now();
while (!keepAlivePackets && Date.now() - kaStart < 25000) {
  sock.sendBinary(pm.unframedClientTickEnd());
  await sleep(250);
}
ok('keep-alive: server sent play keep_alive (0x2d) within 25s', keepAlivePackets > 0,
  keepAlivePackets ? `${Date.now() - kaStart}ms` : 'timeout');
if (keepAlivePackets > 0 && keepAliveExpect) {
  const exp = new Uint8Array(9);
  exp[0] = 0x1c;
  exp.set(keepAliveExpect, 1);
  const reply = clientPackets.find((p) => p.unframed.length === 9 && p.unframed[0] === 0x1c
    && p.unframed.slice(1).every((b, i) => b === keepAliveExpect[i]));
  ok('keep-alive: answered with 0x1c + echoed i64 id', !!reply, Buffer.from(keepAliveExpect).toString('hex'));
}
await sleep(800);
ok('keep-alive: connection stays in play after answer', sock.state === 'play' && !closedReason,
  `${sock.state} ${closedReason || ''}`);

ok('no server/client errors on the wire', serverErrors.length === 0, serverErrors.join('; '));

// ---- report ----------------------------------------------------------------
sock.close();
stream.close();
await sleep(150);

let bad = 0;
for (const [name, pass, detail] of checks) {
  if (!pass) bad++;
  console.log((pass ? 'ok   ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
}
console.log(`\n${checks.length - bad}/${checks.length} checks passed (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
process.exit(bad ? 1 : 0);
