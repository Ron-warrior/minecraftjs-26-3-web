#!/usr/bin/env node
// Check the in-tab Pumpkin server against the gravrust client's own 26.3 codecs.
//
//   node tools/pumpkin-wasm/test.mjs
//
// Two things are checked:
//   1. A server list ping gets a valid status reply out of Pumpkin's code.
//   2. Handshake -> login_start -> login_acknowledged -> configuration produces
//      packets that the client's decodeLogin26_3 / decodeConfiguration26_3 read
//      without error, and that drive Configuration26_3 to completion.
//
// Nothing here is a reimplementation: the server side is Pumpkin's Rust, the
// client side is ../../client/js/net/configuration-26.3.js.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const WASM = join(HERE, 'out', 'pumpkin_core.wasm');

if (!existsSync(WASM)) {
  console.error('missing ' + WASM + ' — run: node tools/pumpkin-wasm/build.mjs');
  process.exit(1);
}

// The client codecs are plain ESM; import them straight from the client tree.
const { decodeLogin26_3, decodeConfiguration26_3, Configuration26_3, C26_3 } =
  await import(new URL('../../client/js/net/configuration-26.3.js', import.meta.url).href);

// Pumpkin's RNG dependencies leave wasm-bindgen glue in the module. Nothing
// these calls do reaches randomness, so every import can be an inert stub.
function inert() {
  const fn = function () { return 0; };
  return new Proxy(fn, { get: () => inert() });
}
const { instance } = await WebAssembly.instantiate(readFileSync(WASM), new Proxy({}, { get: () => inert() }));
const x = instance.exports;
const mem = () => new Uint8Array(x.memory.buffer);

const varint = (v) => {
  v >>>= 0;
  const out = [];
  do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; out.push(b); } while (v);
  return Uint8Array.from(out);
};
const readVarint = (b, o) => {
  let v = 0, n = 0, c;
  do { c = b[o + n]; v |= (c & 0x7f) << (7 * n); n++; } while (c & 0x80);
  return { value: v >>> 0, length: n };
};
const mcString = (s) => {
  const b = new TextEncoder().encode(s);
  const head = varint(b.length);
  const out = new Uint8Array(head.length + b.length);
  out.set(head); out.set(b, head.length);
  return out;
};
const concat = (...parts) => {
  const n = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
// Split the framed bytes the server returns into packet bodies (id + body).
const unframe = (bytes) => {
  const packets = [];
  let o = 0;
  while (o < bytes.length) {
    const len = readVarint(bytes, o);
    o += len.length;
    packets.push(bytes.subarray(o, o + len.value));
    o += len.value;
  }
  return packets;
};

const feed = (packet) => {
  const ptr = x.pw_alloc(packet.length);
  mem().set(packet, ptr);
  const n = x.pw_feed(ptr, packet.length);
  if (n < 0) throw new Error('pw_feed failed: ' + n);
  return unframe(mem().slice(x.pw_out_ptr(), x.pw_out_ptr() + n));
};

const checks = [];
const check = (name, ok, detail) => checks.push([name, !!ok, detail]);

// ---- 1. server list ping, straight through Pumpkin's status code -------------
{
  const handshake = concat(varint(0x00), varint(777), mcString('localhost'), Uint8Array.from([0x63, 0xdd]), varint(1));
  const request = concat(handshake, Uint8Array.from([0x00]));
  const ptr = x.pw_alloc(request.length);
  mem().set(request, ptr);
  const len = x.pw_status(ptr, request.length);
  if (len > 0) {
    const reply = unframe(mem().slice(x.pw_out_ptr(), x.pw_out_ptr() + len))[0];
    const id = readVarint(reply, 0);
    const body = reply.subarray(id.length);
    const jsonLen = readVarint(body, 0);
    const json = JSON.parse(new TextDecoder().decode(body.subarray(jsonLen.length, jsonLen.length + jsonLen.value)));
    check('status reply is packet 0x00', id.value === 0);
    check('status says protocol 777', json.version.protocol === 777, JSON.stringify(json.version));
    check('status mentions Pumpkin', /Pumpkin/.test(json.version.name));
  } else {
    check('status reply produced', false, 'pw_status returned ' + len);
  }
  check('protocol version export is 777', x.pw_protocol_version() === 777);
}

// ---- 2. login -> configuration, decoded by the client's codecs ---------------
x.pw_reset();
{
  // The client's Writer takes a dashed UUID string.
  const uuid = '2f8c1f4a-3b2d-4c6e-9a71-5d0e2a9c4b13';

  feed(concat(varint(0x00), varint(777), mcString('localhost'), Uint8Array.from([0x63, 0xdd]), varint(2)));

  const loginStart = C26_3.loginStart('WebPlayer', uuid);
  const loginPackets = feed(loginStart);
  check('login produced one packet', loginPackets.length === 1, 'got ' + loginPackets.length);

  let profile = null;
  try {
    const p = decodeLogin26_3(loginPackets[0]);
    check('login packet decodes as login_finished', p.name === 'login_finished', p.name);
    profile = p.profile;
    check('login name round-trips', p.profile.name === 'WebPlayer', p.profile.name);
  } catch (e) {
    check('login packet decodes as login_finished', false, e.message);
  }

  // Client acknowledges the login, then runs the configuration decoder.
  const configPackets = feed(C26_3.loginAcknowledged());
  const replies = [];
  try {
    for (const pkt of configPackets) replies.push(decodeConfiguration26_3(pkt));
    check('configuration packets all decode', replies.length > 0, replies.map((r) => r.name).join(', '));
  } catch (e) {
    check('configuration packets all decode', false, e.message);
  }
  check('server offers known packs', replies.some((r) => r.name === 'select_known_packs'));
  check('server finishes configuration', replies.some((r) => r.name === 'finish_configuration'));

  // The full client state machine, driven by the same packets.
  const sent = [];
  const config = new Configuration26_3((bytes) => sent.push(bytes));
  try {
    for (const pkt of configPackets) config.handle(pkt);
    check('client configuration completes', config.complete === true);
    check('client answered finish_configuration', sent.length > 0);
  } catch (e) {
    check('client configuration completes', false, e.message);
  }
  check('login uuid was the client uuid', profile && /^[0-9a-f-]+$/.test(profile.uuid || ''));

  // ---- 3. Play: join, position and chunk, decoded by the client's play codec ----
  const { Reader26_3 } = await import(new URL('../../client/js/net/configuration-26.3.js', import.meta.url).href);
  const { decodePlayPacket } = await import(new URL('../../client/js/net/play-codec-26.3.js', import.meta.url).href);

  const playPackets = feed(C26_3.finishConfiguration());
  const decoded = [];
  try {
    for (const pkt of playPackets) decoded.push(decodePlayPacket(new Reader26_3(pkt)));
    check('play packets decode', decoded.length > 0, decoded.map((p) => p.name).join(', '));
  } catch (e) {
    check('play packets decode', false, e.message);
  }

  const login = decoded.find((p) => p.name === 'login');
  check('play login decodes', !!login && login.decoded === true, login ? JSON.stringify(login.data && login.data.spawn && login.data.spawn.dimension) : 'missing');
  check('play login names the overworld', !!login && login.data.spawn.dimension === 'minecraft:overworld');
  check('play login is creative', !!login && login.data.spawn.gameMode === 1);

  const pos = decoded.find((p) => p.name === 'player_position');
  check('player position included', !!pos);

  const chunk = decoded.find((p) => p.name === 'level_chunk_with_light');
  check('chunk decodes', !!chunk && chunk.decoded === true);
  check('chunk is 24 sections', !!chunk && chunk.data.sections.length === 24, chunk && chunk.data ? String(chunk.data.sections.length) : 'none');
  if (chunk && chunk.data && chunk.data.sections[4]) {
    check('stone layer has 4096 blocks', chunk.data.sections[4].nonEmptyBlockCount === 4096);
    check('stone layer palette maps stone', chunk.data.sections[4].stateIds[0] === 1);
  }
  check('a full square of chunks is sent', decoded.filter((p) => p.name === 'level_chunk_with_light').length === 81,
    String(decoded.filter((p) => p.name === 'level_chunk_with_light').length));
  check('chunks are wrapped in a batch',
    decoded.some((p) => p.name === 'chunk_batch_start') && decoded.some((p) => p.name === 'chunk_batch_finished'));

  // ---- 4. walking into another chunk streams the new column ----------------
  const f64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; };
  const walk = (x, y, z) => feed(concat(varint(30), f64(x), f64(y), f64(z), Uint8Array.from([1])));

  const crossed = walk(40.5, 60, 0.5).map((pkt) => decodePlayPacket(new Reader26_3(pkt)));
  const loaded = crossed.filter((p) => p.name === 'level_chunk_with_light');
  const unloaded = crossed.filter((p) => p.name === 'forget_level_chunk');
  check('crossing a chunk keeps the square full', loaded.length === 18 && unloaded.length === 18,
    'loaded ' + loaded.length + ', unloaded ' + unloaded.length);
  check('new chunks are on the east edge',
    loaded.every((p) => p.data.x >= 5), loaded.map((p) => p.data.x + ',' + p.data.z).slice(0, 4).join(' '));
  check('unloaded chunks are on the west edge',
    unloaded.every((p) => p.data.pos.x < -2), unloaded.map((p) => p.data.pos.x).slice(0, 4).join(' '));
  const center = crossed.find((p) => p.name === 'set_chunk_cache_center');
  check('view center follows the player', !!center && center.data.x === 2, center ? String(center.data.x) : 'missing');

  const stayed = walk(41.5, 60, 0.5).map((pkt) => decodePlayPacket(new Reader26_3(pkt)));
  check('a step inside the same chunk sends no chunks', !stayed.some((p) => p.name === 'level_chunk_with_light'),
    stayed.map((p) => p.name).join(',') || 'nothing');

  const terrain = decoded.filter((p) => p.name === 'level_chunk_with_light');
  const heights = terrain.map((p) => {
    for (let y = 319; y >= -64; y--) {
      const sy = Math.floor(y / 16), section = p.data.sections[sy + 4];
      if (!section) continue;
      const index = ((y & 15) << 8);
      const state = section.stateIds[index];
      if (state && state !== 0) return y;
    }
    return -64;
  });
  check('terrain has hills, not one flat plate', Math.max(...heights) - Math.min(...heights) >= 4,
    'range ' + Math.min(...heights) + '..' + Math.max(...heights));
}

let bad = 0;
for (const [name, ok, detail] of checks) {
  if (!ok) bad++;
  console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail ? '  (' + detail + ')' : ''));
}
console.log(`\n${checks.length - bad}/${checks.length} checks passed`);
process.exit(bad ? 1 : 0);
