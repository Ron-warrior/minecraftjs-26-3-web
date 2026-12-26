// Gate: real 26.3 sign-edit packets (sign_update 0x3E / open_sign_editor 0x3D)
// plus the legacy 1.8 update_sign (0x12) path for old clients.
//
// 26.3 wire layouts (protocol 777):
//   ServerboundSignUpdatePacket 0x3E:
//     Position pos (i64: x:26 << 38 | z:26 << 12 | y:12)
//     four UTF-8 strings (plain text, fixedSizeList(4), max 384 chars)
//     SignTextSlot VarInt (BY_ID: 0 = BACK, 1 = FRONT)
//   ClientboundOpenSignEditorPacket 0x3D:
//     Position pos, SignTextSlot VarInt
// Old 1.8 clients keep C.updateSign 0x12: legacy Pos + four chat-JSON strings,
// front only and no trailing side byte.
// Run: node tests/test-sign-edit263.mjs
import fs from 'node:fs';
import { Reader, Writer } from '../app/js/protocol/buffer.js';
import { C } from '../app/js/protocol/packets.js';
import {
  PLAY_CLIENT_IDS, PLAY_SERVER_IDS, SIGN_TEXT_SLOT263,
  unframedSignUpdate, unframedOpenSignEditor, decodeSignUpdate263, decodeOpenSignEditor263,
  signTextSlot263, signTextSide263, decodeOpenSignEditor, decodeModernPlay,
} from '../app/js/protocol/proto-modern.js';
import { PLAY_FIELDS_777, decodePlay777, readType777 } from '../app/js/protocol/play-codec-777.js';
import { decodeServerbound, FakeConn } from '../app/js/local/transport.js';
import { SignEditScreen } from '../app/js/gui/screens/sign.js';

const root = process.cwd() + '/';
let checks = 0, fails = 0;
const ok = (cond, msg) => {
  checks++;
  if (!cond) { console.error('FAIL ' + msg); fails++; }
  else console.log('PASS ' + msg);
};
const ser = (v) => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() + 'n' : x);
const eq = (a, b, msg) => ok(a === b, msg + ' (got ' + ser(a) + ', want ' + ser(b) + ')');

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const modernPos = (x, y, z) => BigInt.asIntN(64,
  ((BigInt(x) & 0x3ffffffn) << 38n) | ((BigInt(z) & 0x3ffffffn) << 12n) | (BigInt(y) & 0xfffn));

// ---- 1. Exact 26.3 packet IDs and enum ids --------------------------------
{
  eq(PLAY_SERVER_IDS.SIGN_UPDATE, 0x3e, 'serverbound sign_update id is 62 (0x3E)');
  eq(PLAY_CLIENT_IDS.OPEN_SIGN_EDITOR, 0x3d, 'clientbound open_sign_editor id is 61 (0x3D)');
  eq(SIGN_TEXT_SLOT263.BACK, 0, 'SignTextSlot.BACK id is 0');
  eq(SIGN_TEXT_SLOT263.FRONT, 1, 'SignTextSlot.FRONT id is 1');
  eq(signTextSlot263('back'), 0, 'back side maps to slot 0');
  eq(signTextSlot263('front'), 1, 'front side maps to slot 1');
  eq(signTextSide263(0), 'back', 'slot 0 decodes to back');
  eq(signTextSide263(1), 'front', 'slot 1 decodes to front');
}

// ---- 2. sign_update 0x3E exact field order and varint sizes ---------------
{
  const back = unframedSignUpdate(1, 64, -2, ['A', 'B', 'C', 'D'], 'back');
  // id (1) + Position i64 (8) + 4 x (len varint 1 + 1 char) + slot varint (1)
  eq(back.length, 18, 'sign_update length for four 1-char lines is 1+8+8+1 = 18');
  const r = new Reader(back);
  eq(r.varint(), 0x3e, 'first VarInt is packet id 0x3E (1 byte)');
  eq(r.offset, 1, 'packet id VarInt uses 1 byte');
  eq(r.i64(), modernPos(1, 64, -2), 'Position is the modern x:26/z:26/y:12 packed i64');
  eq(r.offset, 9, 'Position uses exactly 8 bytes after the id');
  eq(r.string(), 'A', 'line 1 is a plain UTF-8 string (not chat JSON)');
  eq(r.string(), 'B', 'line 2 follows line 1');
  eq(r.string(), 'C', 'line 3 follows line 2');
  eq(r.string(), 'D', 'line 4 follows line 3');
  eq(r.varint(), 0, 'trailing SignTextSlot VarInt is BACK (0)');
  eq(r.offset, back.length, 'all bytes consumed: slot is the last field');
  ok(!back.some((b, i) => i > 9 && i < back.length && b === 0x7b), 'no JSON brace bytes in 26.3 lines');

  const front = unframedSignUpdate(1, 64, -2, ['A', 'B', 'C', 'D'], 'front');
  eq(front.length, 18, 'front sign_update length matches back');
  eq(front[17], 1, 'front sign_update ends with SignTextSlot FRONT (1)');
  eq(hex(front.subarray(0, 17)), hex(back.subarray(0, 17)), 'only the slot byte differs between front and back');
}

// ---- 3. UTF-8 strings, large coordinates, 384-char limit -----------------
{
  // VarInt string lengths: 1 byte < 128, 2 bytes >= 128, 3 bytes >= 16384.
  const s127 = 'a'.repeat(127);
  const s128 = 'b'.repeat(128);
  const p = unframedSignUpdate(100000, -64, -100000, [s127, s128, 'héllo ✓', ''], 'back');
  const r = new Reader(p);
  eq(r.varint(), 0x3e, 'utf8 packet id');
  eq(r.i64(), modernPos(100000, -64, -100000), 'negative and large coordinates pack as signed Position');
  const off0 = r.offset;
  eq(r.string(), s127, '127-byte line round-trips');
  eq(r.offset - off0, 1 + 127, '127-byte line uses 1 length byte + 127 data bytes');
  const off1 = r.offset;
  eq(r.string(), s128, '128-byte line round-trips');
  eq(r.offset - off1, 2 + 128, '128-byte line uses 2 length bytes + 128 data bytes');
  eq(r.string(), 'héllo ✓', 'multi-byte UTF-8 line round-trips');
  eq(r.string(), '', 'empty fourth line is a zero-length string');
  eq(r.varint(), 0, 'slot after lines');
  eq(r.remaining(), 0, 'no trailing bytes');

  const cap = 'x'.repeat(400);
  const capped = unframedSignUpdate(0, 0, 0, [cap, cap, cap, cap], 'front');
  const cp = decodeSignUpdate263(capped);
  ok(cp.lines.every((l) => l.length === 384), 'each encoded line is capped at the 384-character packet maximum');

  // Decoder rejects a hand-built 385-character line (stringUtf8(384)).
  const w = new Writer().varint(0x3e).i64(0n);
  w.string('x'.repeat(385)).string('').string('').string('').varint(1);
  let threw = false;
  try { decodeSignUpdate263(w.build()); } catch { threw = true; }
  ok(threw, 'decoder rejects a line longer than 384 characters');

  // Required field count/order/trailing checks.
  const slot2 = new Writer().varint(0x3e).i64(0n).string('').string('').string('').string('').varint(2).build();
  threw = false;
  try { decodeSignUpdate263(slot2); } catch { threw = true; }
  ok(threw, 'decoder rejects a SignTextSlot outside {0,1}');
  const trailing = new Writer().varint(0x3e).i64(0n).string('').string('').string('').string('').varint(1).u8(0).build();
  threw = false;
  try { decodeSignUpdate263(trailing); } catch { threw = true; }
  ok(threw, 'decoder rejects trailing bytes after the slot');
  threw = false;
  try { decodeSignUpdate263(new Writer().varint(0x3e).i64(0n).string('a').build()); } catch { threw = true; }
  ok(threw, 'decoder rejects a truncated four-line list');
}

// ---- 4. Clientbound open_sign_editor 0x3D and play codec ------------------
{
  const body = unframedOpenSignEditor(12, 70, -4, 'back');
  const p = decodeOpenSignEditor263(body);
  eq(p.name, 'open_sign_entity', 'open_sign_editor decodes to the sign editor event');
  eq(p.location.x, 12, 'open editor x');
  eq(p.location.y, 70, 'open editor y');
  eq(p.location.z, -4, 'open editor z');
  eq(p.slot, 0, 'open editor slot BACK');
  eq(p.side, 'back', 'open editor side back');
  eq(p.protocol263, true, 'open editor marked protocol263');
  const r = new Reader(body);
  eq(r.varint(), 0x3d, 'open_sign_editor id 0x3D');
  eq(r.i64(), modernPos(12, 70, -4), 'open_sign_editor Position packed i64');
  eq(r.varint(), 0, 'open_sign_editor trailing slot VarInt');
  eq(r.remaining(), 0, 'open_sign_editor exact length');

  const r2 = new Reader(body.subarray(1));
  const direct = decodeOpenSignEditor(r2);
  eq(direct.side, 'back', 'decodeOpenSignEditor body reader');
  const dp = decodeModernPlay(PLAY_CLIENT_IDS.OPEN_SIGN_EDITOR, body.subarray(1));
  eq(dp.name, 'open_sign_entity', 'decodeModernPlay routes open_sign_editor');
  eq(dp.location.x + ',' + dp.location.y + ',' + dp.location.z, '12,70,-4', 'decodeModernPlay open editor location');

  ok(Array.isArray(PLAY_FIELDS_777.open_sign_editor), 'play codec 777 has an open_sign_editor field table');
  const codec = decodePlay777(PLAY_CLIENT_IDS.OPEN_SIGN_EDITOR, body.subarray(1));
  eq(codec.name, 'open_sign_editor', 'decodePlay777 open_sign_editor name');
  eq(codec.fields.slot, 0, 'decodePlay777 open_sign_editor slot');
  eq(codec.fields.pos.join(','), '12,70,-4', 'decodePlay777 open_sign_editor position');
  // Schema field order must be Position then slot VarInt.
  const spec = PLAY_FIELDS_777.open_sign_editor[0];
  eq(spec[1][0].type + ',' + spec[1][1].type, 'position,varint', 'play codec field order is position then sign slot VarInt');
  eq(readType777(new Reader(body.subarray(1)), spec).slot, 0, 'schema reader consumes both fields');
}

// ---- 5. Legacy 1.8 update_sign (old clients) still works ------------------
{
  const legacy = C.updateSign(1, 64, -2, ['A', 'B', 'C', 'D'], 'back');
  const r = new Reader(legacy);
  eq(r.varint(), 0x12, 'legacy update_sign id is 0x12');
  const loc = r.position();
  eq(loc.x + ',' + loc.y + ',' + loc.z, '1,64,-2', 'legacy packet uses legacy block position');
  for (const line of ['A', 'B', 'C', 'D']) {
    eq(r.string(), JSON.stringify({ text: line }), 'legacy line is chat JSON: ' + line);
  }
  eq(r.remaining(), 0, 'legacy update_sign has no trailing side byte');
  const p = decodeServerbound(legacy);
  eq(p.name, 'update_sign', 'legacy decoder name');
  eq(p.lines.join('/'), 'A/B/C/D', 'legacy decoder parses chat JSON text');
  eq(p.legacy, true, 'legacy decoder marks legacy packet');
  ok(!('side' in p), 'legacy packet has no side field');
  const explicitFront = C.updateSign(1, 64, -2, ['A', 'B', 'C', 'D'], 'front');
  ok(Buffer.from(explicitFront).equals(Buffer.from(legacy)), 'legacy packet bytes ignore side argument (old wire unchanged)');
}

// ---- 6. Local transport accepts real 26.3 packet and legacy packet --------
{
  const bytes = unframedSignUpdate(7, 80, 9, ['Back line', '', '', ''], 'back');
  const p = decodeServerbound(bytes);
  eq(p.name, 'update_sign', 'decodeServerbound modern name');
  eq(p.protocol263, true, 'decodeServerbound marks 26.3 packet');
  eq(p.side, 'back', 'decodeServerbound modern back side');
  eq(p.slot, 0, 'decodeServerbound modern slot BACK');
  eq(p.lines.join('/'), 'Back line///', 'decodeServerbound modern plain lines');
  eq(p.location.x + ',' + p.location.y + ',' + p.location.z, '7,80,9', 'decodeServerbound modern location');
  const front = decodeServerbound(unframedSignUpdate(7, 80, 9, ['Front'], 'front'));
  eq(front.side, 'front', 'decodeServerbound modern front side');
  eq(front.slot, 1, 'decodeServerbound modern slot FRONT');

  const conn = new FakeConn();
  eq(conn.supportsSignUpdate263, true, 'FakeConn advertises 26.3 sign_update support');
  const got = [];
  conn.on('serverbound', (pkt) => got.push(pkt));
  conn.send(bytes);
  eq(got.length, 1, 'FakeConn emits one serverbound packet');
  eq(got[0].name, 'update_sign', 'FakeConn packet name update_sign');
  eq(got[0].side, 'back', 'FakeConn carries side back via SignTextSlot');
  eq(got[0].lines[0], 'Back line', 'FakeConn lines are plain text');

  // A legacy old-client packet through the same FakeConn stays front-only.
  got.length = 0;
  conn.send(C.updateSign(7, 80, 9, ['Old'], null));
  eq(got.length, 1, 'FakeConn emits legacy packet');
  ok(got[0].legacy === true && !('side' in got[0]) && got[0].lines[0] === 'Old', 'FakeConn legacy packet remains old-client front-only');
}

// ---- 7. SignEditScreen and game wiring ------------------------------------
{
  // Minimal screen surface: front/back lines and local tile stub.
  const key = '3,64,3';
  const tiles = new Map([[key, { type: 'hanging_sign', name: 'oak_hanging_sign',
    hangingData: { front: { lines: ['F1', '', '', ''], color: 'black', glowing: false }, back: { lines: ['B1', '', '', ''], color: 'black', glowing: false }, waxed: false } }]]);
  const tileRenderer = { signs: new Map([[key, ['F1', '', '', '']]]), tiles, setSign() {} };
  const sent = [];
  const gui = { width: 400, height: 300, textWidth: (t) => String(t).length * 6 };
  const game = {
    gui, tileRenderer,
    send(bytes) { sent.push(bytes); },
    sendUpdateSign(x, y, z, lines, side) { sent.push(unframedSignUpdate(x, y, z, lines, side)); },
    screens: { open() {}, close() {} },
  };
  const back = new SignEditScreen(game, { x: 3, y: 64, z: 3 }, 'back');
  eq(back.side, 'back', 'SignEditScreen opens the back side');
  back.lines = ['Hello', 'Back', '', ''];
  back.onClose();
  const decoded = decodeServerbound(sent[0]);
  ok(decoded.protocol263 === true && decoded.side === 'back' && decoded.slot === 0 &&
    decoded.lines.join('/') === 'Hello/Back//', 'back editor sends real 26.3 sign_update with slot BACK');
  const backLegacy = decodeServerbound(sent[0]);
  eq(backLegacy.name, 'update_sign', 'back editor packet decodes as update_sign');

  // Old-client fallback: no sendUpdateSign -> legacy C.updateSign packet.
  const sentLegacy = [];
  const oldGame = { gui, tileRenderer, send(b) { sentLegacy.push(b); }, screens: { open() {}, close() {} } };
  const front = new SignEditScreen(oldGame, { x: 0, y: 64, z: 0 });
  front.lines = ['Old', 'Client', '', ''];
  front.onClose();
  const lp = decodeServerbound(sentLegacy[0]);
  ok(lp.legacy === true && !('side' in lp) && lp.lines.join('/') === 'Old/Client//',
    'SignEditScreen fallback keeps the legacy 1.8 packet for old clients');
  const lr = new Reader(sentLegacy[0]);
  eq(lr.varint(), 0x12, 'old-client fallback starts with legacy id 0x12');

  const gsrc = fs.readFileSync(root + 'app/js/game/game.js', 'utf8');
  ok(/sendUpdateSign\(x, y, z, lines, side = 'front'\)/.test(gsrc) && /unframedSignUpdate\(x, y, z, lines, side\)/.test(gsrc),
    'game.sendUpdateSign routes 26.3 to unframedSignUpdate');
  ok(/this\.modernServer \|\| \(this\.conn && this\.conn\.supportsSignUpdate263\)/.test(gsrc) &&
    /this\.send\(C\.updateSign\(x, y, z, lines\)\)/.test(gsrc),
    'game.sendUpdateSign keeps legacy C.updateSign for old servers/clients');
  const ssrc = fs.readFileSync(root + 'app/js/gui/screens/sign.js', 'utf8');
  ok(/this\.game\.sendUpdateSign\(this\.pos\.x, this\.pos\.y, this\.pos\.z, this\.lines, this\.side\)/.test(ssrc),
    'SignEditScreen onClose calls game.sendUpdateSign with the side');
  ok(/C\.updateSign\(this\.pos\.x, this\.pos\.y, this\.pos\.z, this\.lines\)/.test(ssrc),
    'SignEditScreen fallback keeps legacy C.updateSign');
  const msrc = fs.readFileSync(root + 'app/js/protocol/modern-play.js', 'utf8');
  ok(/case PLAY_CLIENT_IDS\.OPEN_SIGN_EDITOR:/.test(msrc) && /decodeOpenSignEditor\(r\)/.test(msrc),
    'modern-play decodes clientbound open_sign_editor');
  const psrc = fs.readFileSync(root + 'app/js/protocol/packets.js', 'utf8');
  ok(!/if \(String\(side \|\| ''\)\.toLowerCase\(\) === 'back'\) w\.u8\(1\)/.test(psrc),
    'packets.js legacy updateSign has no local trailing side byte');
}

console.log('\nsign-edit263: ' + checks + ' checks, ' + fails + ' failed');
if (fails) process.exit(1);
