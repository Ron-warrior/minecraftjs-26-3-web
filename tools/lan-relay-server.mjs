#!/usr/bin/env node
// Standalone LAN relay lobby: room list, Ask to Join handshakes and opaque
// message forwarding between a host and one guest per room.
//
// Run: node tools/lan-relay-server.mjs [port]
// WebSocket endpoint: ws://host:port/lan
// Health: GET /health
//
// No dependencies. It implements the small RFC 6455 subset needed for JSON
// text frames, ping/pong and close.
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const LAN_RELAY_PROTOCOL = 'mcjs-lan-relay-v1';
export const LAN_RELAY_MAX_MESSAGE = 2 * 1024 * 1024;
const RELAY_DATA_MAX = Math.floor(1.8 * 1024 * 1024);
const ROOM_ID_RE = /^[a-zA-Z0-9_-]{4,24}$/;
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const text = (v, max = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const bool = (v) => v === true || v === 1 || v === '1' || v === 'true';
const modeOk = (v) => (['survival', 'creative', 'adventure', 'spectator'].includes(v) ? v : 'survival');

function randomRoomId() {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (const b of crypto.randomBytes(8)) s += alphabet[b % alphabet.length];
  return s;
}

function clampRoom(raw, prev = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    name: text(r.name !== undefined ? r.name : prev.name, 48) || 'LAN World',
    hostName: text(r.hostName !== undefined ? r.hostName : prev.hostName, 32) || 'Host',
    mode: r.mode !== undefined ? modeOk(r.mode) : (prev.mode || 'survival'),
    worldType: text(r.worldType !== undefined ? r.worldType : prev.worldType, 24) || 'default',
    maxPlayers: 2,
    locked: r.locked !== undefined ? bool(r.locked) : !!prev.locked,
    askToJoin: r.askToJoin !== undefined ? bool(r.askToJoin) : !!prev.askToJoin,
    whitelistOnly: r.whitelistOnly !== undefined ? bool(r.whitelistOnly) : !!prev.whitelistOnly,
  };
}

function roomSummary(room) {
  return {
    id: room.id,
    name: room.name,
    hostName: room.hostName,
    mode: room.mode,
    worldType: room.worldType,
    players: room.guest ? 2 : 1,
    maxPlayers: 2,
    locked: room.locked,
    askToJoin: room.askToJoin,
    whitelistOnly: room.whitelistOnly,
  };
}

class WSConn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frag = [];
    this.fragOpcode = 0;
    this.fragSize = 0;
    this.closed = false;
    this.alive = true;
    this.onText = null;
    this.onClose = null;

    socket.on('data', (chunk) => this._data(chunk));
    socket.on('error', () => this._end());
    socket.on('close', () => this._end());
    socket.setNoDelay(true);
  }

  _end() {
    if (this.closed) return;
    this.closed = true;
    if (this.onClose) { try { this.onClose(); } catch {} }
  }

  _data(chunk) {
    if (this.closed) return;
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    if (this.buf.length > LAN_RELAY_MAX_MESSAGE + 64 * 1024) { this.close(1009, 'message too big'); return; }
    for (;;) {
      if (this.buf.length < 2) return;
      const b0 = this.buf[0], b1 = this.buf[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.buf.length < 4) return;
        len = this.buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (this.buf.length < 10) return;
        const hi = this.buf.readUInt32BE(2), lo = this.buf.readUInt32BE(6);
        if (hi !== 0 || lo > LAN_RELAY_MAX_MESSAGE) { this.close(1009, 'message too big'); return; }
        len = lo; off = 10;
      }
      if (len > LAN_RELAY_MAX_MESSAGE) { this.close(1009, 'message too big'); return; }
      if (!masked) { this.close(1002, 'client frames must be masked'); return; }
      const maskOff = off;
      if (masked) { off += 4; if (this.buf.length < off + len) return; }
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) {
        const mask = this.buf.subarray(maskOff, maskOff + 4);
        const out = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      } else {
        payload = Buffer.from(payload);
      }
      this.buf = this.buf.subarray(off + len);
      this._frame(fin, opcode, payload);
      if (this.closed) return;
    }
  }

  _frame(fin, opcode, payload) {
    this.alive = true;
    if (opcode === 0x8) { // close
      if (!this.closed) this._sendFrame(0x8, payload.subarray(0, 2));
      try { this.socket.end(); } catch {}
      this._end();
      return;
    }
    if (opcode === 0x9) { this._sendFrame(0xA, payload); return; }
    if (opcode === 0xA) return;
    if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
      if (opcode !== 0x0) { this.frag = []; this.fragOpcode = opcode; this.fragSize = 0; }
      this.frag.push(payload);
      this.fragSize += payload.length;
      if (this.fragSize > LAN_RELAY_MAX_MESSAGE) { this.close(1009, 'message too big'); return; }
      if (!fin) return;
      const body = Buffer.concat(this.frag);
      const kind = this.fragOpcode;
      this.frag = []; this.fragSize = 0;
      if (kind === 0x1 && this.onText) { try { this.onText(body.toString('utf8')); } catch {} }
      return;
    }
    this.close(1002, 'bad opcode');
  }

  _sendFrame(opcode, payload = Buffer.alloc(0)) {
    if (this.closed || this.socket.destroyed) return false;
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.from([0x80 | opcode, len]);
    } else if (len < 65536) {
      head = Buffer.allocUnsafe(4); head[0] = 0x80 | opcode; head[1] = 126; head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.allocUnsafe(10); head[0] = 0x80 | opcode; head[1] = 127; head.writeUInt32BE(0, 2); head.writeUInt32BE(len, 6);
    }
    try { this.socket.write(Buffer.concat([head, payload])); return true; } catch { return false; }
  }

  send(obj) {
    try { return this._sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); } catch { return false; }
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    const r = Buffer.from(String(reason).slice(0, 100), 'utf8');
    const p = Buffer.allocUnsafe(2 + r.length); p.writeUInt16BE(code, 0); r.copy(p, 2);
    this._sendFrame(0x8, p);
    this.closed = true;
    try { this.socket.end(); } catch {}
    if (this.onClose) { try { this.onClose(); } catch {} }
  }
}

export function createLanRelayServer(opts = {}) {
  const rooms = new Map();
  const clients = new Set();
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const pendingTimeoutMs = opts.pendingTimeoutMs || 60000;

  const roomList = () => [...rooms.values()].map(roomSummary);

  const broadcastRooms = () => {
    const list = roomList();
    for (const c of clients) {
      if (c.role === 'guest' && !c.conn.closed) c.conn.send({ type: 'rooms', rooms: list });
    }
  };

  // Call sites pass either a WSConn or a client record; accept both.
  const sendConn = (target, obj) => {
    const conn = target && target.conn ? target.conn : target;
    if (conn && !conn.closed) conn.send(obj);
  };

  const unpairGuest = (room, reason = 'peer left') => {
    const guest = room.guest;
    const guestId = room.guestId;
    room.guest = null; room.guestId = null; room.guestName = '';
    if (guest) { guest.pairedRoomId = null; sendConn(guest.conn, { type: 'peer_left', roomId: room.id, reason }); }
    return guestId;
  };

  const clearPending = (room, notifyGuest, reason) => {
    if (room.pendingGuest) {
      const g = room.pendingGuest;
      g.pendingRoomId = null;
      if (notifyGuest) sendConn(g.conn, { type: 'join_denied', roomId: room.id, reason: reason || 'The join was cancelled.' });
    }
    room.pendingGuest = null; room.pendingGuestId = null; room.pendingAt = 0;
  };

  const leaveRoom = (conn, reason = 'left') => {
    if (conn.role === 'host' && conn.roomId) {
      const room = rooms.get(conn.roomId);
      if (room) {
        if (room.pendingGuest) clearPending(room, true, 'The host closed the world.');
        if (room.guest) unpairGuest(room, reason);
        rooms.delete(room.id);
        conn.roomId = null;
        broadcastRooms();
      }
      return;
    }
    if (conn.role === 'guest') {
      if (conn.pendingRoomId) {
        const room = rooms.get(conn.pendingRoomId);
        if (room && room.pendingGuest === conn) {
          clearPending(room, false);
          sendConn(room.host && room.host.conn, { type: 'join_cancelled', roomId: room.id, guestId: conn.clientId });
        }
        conn.pendingRoomId = null;
      }
      if (conn.pairedRoomId) {
        const room = rooms.get(conn.pairedRoomId);
        if (room && room.guest === conn) {
          const guestId = unpairGuest(room, reason);
          sendConn(room.host && room.host.conn, { type: 'peer_left', roomId: room.id, peerId: guestId, reason });
        }
        conn.pairedRoomId = null;
      }
    }
  };

  const handleMsg = (conn, m) => {
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.type === 'hello') {
      if (conn.role) return;
      const role = m.role === 'host' ? 'host' : m.role === 'guest' ? 'guest' : null;
      if (!role) { sendConn(conn, { type: 'error', code: 'bad_role', message: 'Pick host or guest.' }); return; }
      if (Number(m.version) !== 1) { sendConn(conn, { type: 'error', code: 'bad_version', message: 'This relay needs LAN relay version 1.' }); return; }
      conn.role = role;
      conn.clientId = text(m.clientId, 64) || ('c-' + crypto.randomBytes(6).toString('hex'));
      conn.name = text(m.name, 32) || (role === 'host' ? 'Host' : 'Guest');
      conn.alive = true;
      sendConn(conn, { type: 'welcome', version: 1, clientId: conn.clientId, protocol: LAN_RELAY_PROTOCOL, rooms: role === 'guest' ? roomList() : [] });
      return;
    }
    if (!conn.role) { sendConn(conn, { type: 'error', code: 'no_hello', message: 'Say hello first.' }); return; }
    if (m.type === 'pong') { conn.alive = true; return; }
    if (m.type === 'list') {
      sendConn(conn, { type: 'rooms', rooms: roomList() });
      return;
    }
    if (m.type === 'publish') {
      if (conn.role !== 'host') { sendConn(conn, { type: 'error', code: 'not_host', message: 'Only a host can publish a world.' }); return; }
      if (conn.roomId) { sendConn(conn, { type: 'error', code: 'already_published', message: 'This host already has a world listed.' }); return; }
      const raw = m.room && typeof m.room === 'object' ? m.room : {};
      let id = text(raw.id, 24);
      if (!ROOM_ID_RE.test(id) || rooms.has(id)) id = randomRoomId();
      while (rooms.has(id)) id = randomRoomId();
      const room = {
        id, ...clampRoom(raw),
        host: conn, hostId: conn.clientId,
        guest: null, guestId: null, guestName: '',
        pendingGuest: null, pendingGuestId: null, pendingAt: 0,
        created: Date.now(),
      };
      rooms.set(id, room);
      conn.roomId = id;
      sendConn(conn, { type: 'published', roomId: id, room: roomSummary(room) });
      broadcastRooms();
      log('room published', id, room.name);
      return;
    }
    if (m.type === 'update') {
      if (conn.role !== 'host' || !conn.roomId) return;
      const room = rooms.get(conn.roomId);
      if (!room) return;
      Object.assign(room, clampRoom(m.room, room), { id: room.id });
      broadcastRooms();
      return;
    }
    if (m.type === 'unpublish') {
      if (conn.role === 'host') leaveRoom(conn, 'host closed the world');
      return;
    }
    if (m.type === 'join') {
      if (conn.role !== 'guest') return;
      if (conn.pairedRoomId) { sendConn(conn, { type: 'join_denied', roomId: text(m.roomId, 24), reason: 'You are already in a LAN world.' }); return; }
      if (conn.pendingRoomId) { sendConn(conn, { type: 'join_denied', roomId: conn.pendingRoomId, reason: 'Wait for the host to answer your first request.' }); return; }
      const room = rooms.get(text(m.roomId, 24));
      if (!room) {
        sendConn(conn, { type: 'join_denied', roomId: text(m.roomId, 24), reason: 'That LAN world is no longer listed.' });
        broadcastRooms();
        return;
      }
      if (room.locked) { sendConn(conn, { type: 'join_denied', roomId: room.id, reason: 'This world is locked.' }); return; }
      if (room.guest) { sendConn(conn, { type: 'join_denied', roomId: room.id, reason: 'This world already has its guest.' }); return; }
      if (room.pendingGuest) { sendConn(conn, { type: 'join_denied', roomId: room.id, reason: 'The host is answering another request. Try again shortly.' }); return; }
      conn.name = text(m.name, 32) || conn.name || 'Guest';
      room.pendingGuest = conn; room.pendingGuestId = conn.clientId; room.pendingAt = Date.now();
      conn.pendingRoomId = room.id;
      sendConn(conn, { type: 'join_pending', roomId: room.id });
      sendConn(room.host.conn, { type: 'join_request', roomId: room.id, guestId: conn.clientId, name: conn.name });
      return;
    }
    if (m.type === 'join_decide') {
      if (conn.role !== 'host' || !conn.roomId) return;
      const room = rooms.get(conn.roomId);
      if (!room) return;
      const guestId = text(m.guestId, 64);
      const guest = room.pendingGuest;
      if (!guest || guest.clientId !== guestId) return;
      if (m.accept === true) {
        if (room.guest) { sendConn(conn, { type: 'error', code: 'room_full', message: 'This world already has its guest.' }); return; }
        room.pendingGuest = null; room.pendingGuestId = null; room.pendingAt = 0;
        guest.pendingRoomId = null; guest.pairedRoomId = room.id; guest.name = text(m.name, 32) || guest.name || 'Guest';
        room.guest = guest; room.guestId = guest.clientId; room.guestName = guest.name;
        sendConn(guest.conn, { type: 'join_ok', roomId: room.id, hostId: room.hostId, hostName: room.hostName, room: roomSummary(room) });
        sendConn(conn, { type: 'peer_joined', roomId: room.id, guestId: guest.clientId, guestName: guest.name });
        broadcastRooms();
      } else {
        const reason = text(m.reason, 160) || 'The host refused the join.';
        room.pendingGuest = null; room.pendingGuestId = null; room.pendingAt = 0;
        guest.pendingRoomId = null;
        sendConn(guest.conn, { type: 'join_denied', roomId: room.id, reason });
      }
      return;
    }
    if (m.type === 'peer_leave') {
      if (conn.role === 'host' && conn.roomId) {
        const room = rooms.get(conn.roomId);
        if (room && room.guest) { unpairGuest(room, 'host left'); broadcastRooms(); }
      } else if (conn.role === 'guest' && conn.pairedRoomId) {
        const room = rooms.get(conn.pairedRoomId);
        if (room && room.guest === conn) {
          const guestId = unpairGuest(room, 'guest left');
          sendConn(room.host.conn, { type: 'peer_left', roomId: room.id, peerId: guestId, reason: 'guest left' });
          broadcastRooms();
        }
      }
      return;
    }
    if (m.type === 'relay') {
      if (typeof m.data !== 'string' || m.data.length > RELAY_DATA_MAX) {
        sendConn(conn, { type: 'error', code: 'bad_data', message: 'The LAN message is too big.' });
        return;
      }
      if (conn.role === 'host' && conn.roomId) {
        const room = rooms.get(conn.roomId);
        if (!room || !room.guest || text(m.to, 64) !== room.guestId) return;
        sendConn(room.guest.conn, { type: 'relay', from: room.hostId, data: m.data });
      } else if (conn.role === 'guest' && conn.pairedRoomId) {
        const room = rooms.get(conn.pairedRoomId);
        if (!room || room.guest !== conn) return;
        sendConn(room.host.conn, { type: 'relay', from: conn.clientId, data: m.data });
      }
      return;
    }
    sendConn(conn, { type: 'error', code: 'unknown_type', message: 'Unknown relay message.' });
  };

  const server = http.createServer((req, res) => {
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch { res.writeHead(400).end('bad request'); return; }
    if (u.pathname === '/health' || u.pathname === '/lan/health') {
      const body = JSON.stringify({ ok: true, protocol: LAN_RELAY_PROTOCOL, rooms: rooms.size, clients: clients.size });
      res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*', 'cache-control': 'no-store' });
      res.end(body);
      return;
    }
    if (u.pathname === '/lan' || u.pathname === '/relay/lan') {
      res.writeHead(426, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'WebSocket upgrade required', protocol: LAN_RELAY_PROTOCOL }));
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  });

  server.on('upgrade', (req, socket) => {
    let u;
    try { u = new URL(req.url, 'http://localhost'); } catch { socket.destroy(); return; }
    if (!(u.pathname === '/lan' || u.pathname === '/relay/lan') || String(req.headers.upgrade || '').toLowerCase() !== 'websocket') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n'); socket.destroy(); return;
    }
    const key = req.headers['sec-websocket-key'];
    if (!key) { socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(String(key) + GUID).digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    const conn = new WSConn(socket);
    const client = { conn, role: null, clientId: '', name: '', roomId: null, pendingRoomId: null, pairedRoomId: null };
    clients.add(client);
    conn.onText = (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { conn.send({ type: 'error', code: 'bad_json', message: 'Messages must be JSON.' }); return; }
      try { handleMsg(client, m); } catch (e) { log('relay error', e && e.message); conn.send({ type: 'error', code: 'server_error', message: 'The relay hit an error.' }); }
    };
    conn.onClose = () => {
      if (!clients.has(client)) return;
      try { leaveRoom(client, 'connection lost'); } catch {}
      clients.delete(client);
    };
  });

  const timer = setInterval(() => {
    const now = Date.now();
    for (const room of rooms.values()) {
      if (room.pendingGuest && room.pendingAt && now - room.pendingAt > pendingTimeoutMs) {
        const g = room.pendingGuest;
        g.pendingRoomId = null;
        sendConn(g.conn, { type: 'join_denied', roomId: room.id, reason: 'The host did not answer. Try again.' });
        sendConn(room.host.conn, { type: 'join_cancelled', roomId: room.id, guestId: g.clientId });
        room.pendingGuest = null; room.pendingGuestId = null; room.pendingAt = 0;
      }
    }
    for (const c of clients) {
      if (c.conn.closed) continue;
      if (!c.conn.alive) {
        // heartbeat timeout: drop the silent socket and let close cleanup run
        try { c.conn.socket.destroy(); } catch {}
        continue;
      }
      c.conn.alive = false;
      c.conn.send({ type: 'ping', at: now });
    }
  }, opts.heartbeatMs || 25000);
  timer.unref && timer.unref();

  return {
    server,
    rooms,
    clients,
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          const addr = server.address();
          resolve({ port: addr.port, host: addr.address, url: 'ws://127.0.0.1:' + addr.port + '/lan' });
        });
      });
    },
    close() {
      clearInterval(timer);
      for (const c of clients) { try { c.conn.close(1001, 'server stopping'); } catch {} }
      clients.clear();
      rooms.clear();
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.argv[2] || process.env.PORT || 8787);
  const relay = createLanRelayServer({ log: (...a) => console.log('[lan-relay]', ...a) });
  relay.listen(port, process.env.HOST || '0.0.0.0').then((info) => {
    console.log('LAN relay lobby listening on ws://' + (info.host === '0.0.0.0' ? 'localhost' : info.host) + ':' + info.port + '/lan');
    console.log('Health: http://' + (info.host === '0.0.0.0' ? 'localhost' : info.host) + ':' + info.port + '/health');
  }).catch((e) => { console.error(e); process.exit(1); });
}
