// LAN worlds across the internet through a small relay lobby.
//
// The relay is a WebSocket server with a /lan endpoint (tools/lan-relay-server.mjs
// is the reference server). Hosts publish a world, guests browse the room list,
// and the host's LAN policy (lock, whitelist, Ask to Join) decides who enters.
// Once paired, opaque LAN protocol messages travel through the relay, so the
// same LanHost/LanGuest code runs without WebRTC or port forwarding.
import { LanAccess, cleanLanName } from './lan-access.js';

export const LAN_RELAY_PROTOCOL = 'mcjs-lan-relay-v1';
export const LAN_RELAY_MAX_ROOM_NAME = 48;

// Accept ws(s)://, http(s)://, or a bare host. One pathname normaliser runs
// for both forms: a root gets /lan, /relay becomes /lan, another path gets
// /lan appended, and query/hash are kept unchanged.
export function resolveLanRelayUrl(value) {
  let text = String(value == null ? '' : value).trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const loopback = /^(localhost|127\.|\[::1\])(?=[:/?#]|$)/i.test(text);
    text = (loopback ? 'ws://' : 'wss://') + text;
  }
  let u;
  try { u = new URL(text); } catch { return null; }
  if (u.protocol === 'http:') u.protocol = 'ws:';
  else if (u.protocol === 'https:') u.protocol = 'wss:';
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null;
  let path = u.pathname.replace(/\/+$/, '');
  if (!path) path = '/lan';
  else if (/\/lan$/i.test(path)) { /* keep /lan and /relay/lan */ }
  else if (/\/relay$/i.test(path)) path = path.replace(/\/relay$/i, '/lan');
  else path += '/lan';
  u.pathname = path;
  return u.href.replace(/\/$/, '');
}

function randomId(prefix) {
  const bytes = new Uint8Array(6);
  try { globalThis.crypto.getRandomValues(bytes); } catch { for (let i = 0; i < 6; i++) bytes[i] = Math.floor(Math.random() * 256); }
  let s = '';
  for (const b of bytes) s += (b % 36).toString(36);
  return prefix + '-' + s;
}

function clampRoom(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    id: String(r.id || '').slice(0, 32),
    name: cleanLanName(r.name, 'LAN World').slice(0, LAN_RELAY_MAX_ROOM_NAME),
    hostName: cleanLanName(r.hostName, 'Host'),
    mode: ['survival', 'creative', 'adventure', 'spectator'].includes(r.mode) ? r.mode : 'survival',
    worldType: cleanLanName(r.worldType || 'default', 'default').slice(0, 24),
    players: Math.max(1, Math.min(32, Number(r.players) | 0 || 1)),
    maxPlayers: Math.max(2, Math.min(32, Number(r.maxPlayers) | 0 || 2)),
    locked: !!r.locked,
    askToJoin: !!r.askToJoin,
    whitelistOnly: !!r.whitelistOnly,
  };
}

class RelaySocket {
  constructor(url, opts = {}) {
    this.url = url;
    this.opts = opts;
    this.ws = null;
    this.closed = false;
    this.opened = false;
    this.buf = [];
    this._handlers = {};
    this._connectPromise = null;
    this._connectDone = null;
  }

  on(ev, fn) { (this._handlers[ev] ||= []).push(fn); }
  _emit(ev, a) { for (const fn of this._handlers[ev] || []) { try { fn(a); } catch {} } }

  connect() {
    // One socket per guest/host: repeated ready(), listRooms() or join() calls
    // must share this promise instead of opening more WebSockets.
    if (this._connectPromise) return this._connectPromise;
    if (this.closed) return Promise.reject(new Error('The relay connection is closed.'));
    const WS = this.opts.WebSocketImpl || globalThis.WebSocket;
    if (typeof WS !== 'function') return Promise.reject(new Error('This browser has no WebSocket support.'));
    this._connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let ws;
      try { ws = new WS(this.url); } catch (e) { reject(new Error('Bad relay address: ' + (e && e.message || e))); return; }
      this.ws = ws;
      const timer = this.opts.timeout ? setTimeout(() => {
        if (settled) return;
        settled = true;
        try { ws.close(); } catch {}
        reject(new Error('The relay did not answer in time.'));
      }, this.opts.timeout) : null;
      const done = (ok, value) => {
        if (settled) return;
        settled = true;
        this._connectDone = null;
        if (timer) clearTimeout(timer);
        ok ? resolve(value) : reject(value);
      };
      this._connectDone = done;
      ws.onopen = () => {
        if (this.ws !== ws || this.closed) { try { ws.close(); } catch {} done(false, new Error('The relay connection closed.')); return; }
        this.opened = true;
        if (this.opts.hello) this.send(this.opts.hello);
        done(true);
        this._emit('open');
      };
      ws.onerror = () => {
        if (this.ws !== ws) return;
        if (!settled) done(false, new Error('Could not reach the LAN relay.'));
        this._emit('error', new Error('Could not reach the LAN relay.'));
      };
      ws.onclose = () => {
        if (this.ws !== ws) return;
        if (this.closed) return;
        this.closed = true;
        this._emit('close', 'relay closed');
        if (!settled) done(false, new Error('The relay closed the connection.'));
      };
      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        const text = typeof ev.data === 'string' ? ev.data : '';
        if (!text || text.length > 2 * 1024 * 1024) return;
        let m;
        try { m = JSON.parse(text); } catch { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'ping') { this.send({ type: 'pong' }); return; }
        this._emit('message', m);
      };
    });
    return this._connectPromise;
  }

  send(obj) {
    if (this.closed || !this.ws || this.ws.readyState !== 1) return false;
    try { this.ws.send(JSON.stringify(obj)); return true; } catch { return false; }
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try { this._connectDone && this._connectDone(false, new Error('The relay connection closed.')); } catch {}
    try { if (this.ws) this.ws.close(); } catch {}
    this._emit('close', 'closed');
  }
}

// A LanSession channel backed by a paired relay room. It has the same shape as
// the WebRTC and BroadcastChannel transports.
export class LanRelayChannel {
  constructor(link, peerId, hooks = {}) {
    this.link = link;
    this.peerId = String(peerId);
    this.hooks = hooks;
    this.opened = true;
    this.closed = false;
    this.buf = [];
    this._msg = null;
    this._open = null;
    this._close = null;
  }

  onMessage(fn) { this._msg = fn; for (const m of this.buf) fn(m); this.buf = []; }
  onOpen(fn) { this._open = fn; if (this.opened) fn(); }
  onClose(fn) { this._close = fn; if (this.closed) fn('closed'); }

  send(text) {
    if (this.closed) return false;
    return this.link.send({ type: 'relay', to: this.peerId, data: String(text) });
  }

  _message(data) {
    if (this.closed || typeof data !== 'string') return;
    if (this._msg) this._msg(data); else this.buf.push(data);
  }

  _closeEv(reason) {
    if (this.closed) return;
    this.closed = true;
    try { this._close && this._close(reason || 'closed'); } catch {}
  }

  close(reason = 'closed') {
    if (this.closed) return;
    try { this.hooks.onRelease && this.hooks.onRelease(this); } catch {}
    this._closeEv(reason);
  }
}

class RelayLobbyBase {
  constructor(opts = {}) {
    this.opts = opts;
    this.url = resolveLanRelayUrl(opts.url);
    if (!this.url) throw new Error('Enter a WebSocket relay address.');
    this.clientId = String(opts.clientId || randomId(opts.role || 'client')).slice(0, 64);
    this.closed = false;
    this.welcome = null;
    this._closeHandlers = [];
    this.socket = new RelaySocket(this.url, {
      WebSocketImpl: opts.WebSocketImpl,
      timeout: opts.timeout || 9000,
      hello: { type: 'hello', role: opts.role, version: 1, clientId: this.clientId, name: cleanLanName(opts.name, opts.role === 'host' ? 'Host' : 'Guest') },
    });
    this.socket.on('message', (m) => this._handle(m));
    this.socket.on('close', (reason) => this._closed(reason));
    this.socket.on('error', (e) => { if (this.opts.onError) { try { this.opts.onError(e); } catch {} } });
  }

  send(obj) { return this.socket.send(obj); }
  onClose(fn) { this._closeHandlers.push(fn); }
  _closed(reason) {
    if (this.closed) return;
    this.closed = true;
    for (const fn of this._closeHandlers) { try { fn(reason); } catch {} }
  }

  close() {
    if (this.closed) return;
    this.socket.close();
  }

  _handle(m) {
    if (m.type === 'welcome') {
      this.welcome = m;
      this.clientId = String(m.clientId || this.clientId);
      this._welcome(m);
      return;
    }
    if (m.type === 'rooms') {
      const rooms = (Array.isArray(m.rooms) ? m.rooms : []).map(clampRoom).filter((r) => r.id);
      if (this.opts.onRooms) { try { this.opts.onRooms(rooms); } catch {} }
      this._rooms(rooms);
      return;
    }
    if (m.type === 'error') {
      const err = new Error(String(m.message || 'The relay refused the request.'));
      if (this.opts.onError) { try { this.opts.onError(err); } catch {} }
      this._relayError(err, m);
      return;
    }
    this._message(m);
  }

  _welcome() {}
  _rooms() {}
  _relayError() {}
  _message() {}
}

export class LanRelayHost extends RelayLobbyBase {
  constructor(opts = {}) {
    super({ ...opts, role: 'host' });
    this.access = opts.access instanceof LanAccess ? opts.access : LanAccess.fromJSON(opts.access || {});
    this.room = clampRoom({ ...(opts.room || {}), locked: this.access.locked, askToJoin: this.access.askToJoin, whitelistOnly: this.access.whitelist.length > 0, players: 1, maxPlayers: 2 });
    this.roomId = '';
    this.pending = new Map();
    this.pendingTimers = new Map();
    this.pendingTimeoutMs = Number(opts.pendingTimeoutMs || opts.askTimeoutMs) > 0
      ? (Number(opts.pendingTimeoutMs || opts.askTimeoutMs) | 0) : 60000;
    this.activeGuest = null;
    this.channel = null;
    this._published = null;
    this._roomsWaiters = [];
  }

  _notifyAskCancelled(guest, reason) {
    if (!guest) return;
    if (this.opts.onAskCancelled) { try { this.opts.onAskCancelled(guest, reason || ''); } catch {} }
  }

  _clearPending(id, reason = '', notify = false) {
    const key = String(id || '');
    const guest = this.pending.get(key) || null;
    const timer = this.pendingTimers.get(key);
    if (timer) clearTimeout(timer);
    this.pendingTimers.delete(key);
    this.pending.delete(key);
    if (notify) this._notifyAskCancelled(guest, reason);
    return guest;
  }

  _clearAllPending(reason = '', notify = false) {
    for (const [id] of [...this.pending]) this._clearPending(id, reason, notify);
    for (const t of this.pendingTimers.values()) clearTimeout(t);
    this.pendingTimers.clear();
    this.pending.clear();
  }

  _recheckPending() {
    for (const [id, guest] of [...this.pending]) {
      const d = this.access.decide(guest.name);
      if (d.action === 'accept') {
        this._clearPending(id, '', false);
        this.send({ type: 'join_decide', guestId: guest.id, accept: true });
      } else if (d.action === 'deny') {
        const reason = d.reason || 'The host refused the join.';
        this._clearPending(id, reason, true);
        this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason });
      }
    }
  }

  _expirePending(id) {
    const guest = this.pending.get(String(id));
    if (!guest) return;
    const reason = 'The host did not answer.';
    this._clearPending(id, reason, true);
    this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason });
  }

  async start() {
    await this.socket.connect();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (this._published) this._published = null; reject(new Error('The relay did not publish the LAN world.')); }, this.opts.timeout || 9000);
      this._published = {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      this.send({ type: 'publish', room: this.roomSummary() });
    });
  }

  roomSummary() {
    return clampRoom({
      ...this.room,
      locked: this.access.locked,
      askToJoin: this.access.askToJoin,
      whitelistOnly: this.access.whitelist.length > 0,
      players: this.channel && !this.channel.closed ? 2 : 1,
      maxPlayers: 2,
    });
  }

  _welcome() {}
  _relayError(err) {
    if (this._published) { const p = this._published; this._published = null; p.reject(err); }
  }

  _message(m) {
    if (m.type === 'published') {
      this.roomId = String(m.roomId || m.room && m.room.id || '');
      const room = clampRoom({ ...this.roomSummary(), ...(m.room || {}), id: this.roomId });
      this.room = room;
      if (this.opts.onPublished) { try { this.opts.onPublished(room); } catch {} }
      if (this._published) { const p = this._published; this._published = null; p.resolve(room); }
      this._publishRoom();
      return;
    }
    if (m.type === 'join_request') {
      const guest = { id: String(m.guestId || ''), name: cleanLanName(m.name, 'Guest') };
      if (!guest.id) return;
      if (this.channel && !this.channel.closed) {
        this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason: 'This world already has its guest.' });
        return;
      }
      const d = this.access.decide(guest.name);
      if (d.action === 'accept') {
        this.send({ type: 'join_decide', guestId: guest.id, accept: true });
        return;
      }
      if (d.action === 'deny') {
        this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason: d.reason || 'The host refused the join.' });
        return;
      }
      if (this.pending.size >= 1) {
        this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason: 'The host is answering another request. Try again shortly.' });
        return;
      }
      this.pending.set(guest.id, guest);
      const timer = setTimeout(() => this._expirePending(guest.id), this.pendingTimeoutMs);
      if (timer && timer.unref) timer.unref();
      this.pendingTimers.set(guest.id, timer);
      if (this.opts.onAskToJoin) { try { this.opts.onAskToJoin(guest); } catch {} }
      return;
    }
    if (m.type === 'peer_joined') {
      const guest = { id: String(m.guestId || ''), name: cleanLanName(m.guestName, 'Guest') };
      this._clearPending(guest.id, '', false);
      if (this.channel && !this.channel.closed) return;
      this.activeGuest = guest;
      this.channel = new LanRelayChannel(this.socket, guest.id, {
        onRelease: (ch) => {
          if (this.activeGuest && this.activeGuest.id === guest.id) this.send({ type: 'peer_leave' });
          if (this.channel === ch) this.channel = null;
          this.activeGuest = null;
          this._publishRoom();
        },
      });
      if (this.opts.onPeerChannel) { try { this.opts.onPeerChannel(this.channel, guest); } catch {} }
      this._publishRoom();
      return;
    }
    if (m.type === 'peer_left') {
      const guest = this.activeGuest;
      if (this.channel) { const ch = this.channel; this.channel = null; this.activeGuest = null; ch._closeEv(m.reason || 'peer left'); }
      if (guest && this.opts.onPeerLeft) { try { this.opts.onPeerLeft(guest, m.reason || 'peer left'); } catch {} }
      this._publishRoom();
      return;
    }
    if (m.type === 'relay') {
      if (this.channel && String(m.from) === this.channel.peerId) this.channel._message(m.data);
      return;
    }
    if (m.type === 'join_cancelled') {
      this._clearPending(String(m.guestId || ''), 'The guest cancelled the join.', true);
    }
  }

  _rooms(rooms) { for (const fn of this._roomsWaiters.splice(0)) { try { fn(rooms); } catch {} } }

  updateAccess(patch = {}) {
    if (Object.prototype.hasOwnProperty.call(patch, 'locked')) this.access.setLocked(patch.locked);
    if (Object.prototype.hasOwnProperty.call(patch, 'askToJoin')) this.access.setAskToJoin(patch.askToJoin);
    if (Object.prototype.hasOwnProperty.call(patch, 'whitelist')) this.access.setWhitelist(patch.whitelist);
    this._recheckPending();
    if (this.roomId) this.send({ type: 'update', room: this.roomSummary() });
    return this.access.summary();
  }

  _publishRoom() {
    if (!this.roomId || this.closed) return;
    this.send({ type: 'update', room: this.roomSummary() });
  }

  acceptGuest(id) {
    const key = id === undefined || id === null ? [...this.pending.keys()][0] : String(id);
    const guest = key !== undefined ? this.pending.get(key) : null;
    if (!guest) return false;
    this._clearPending(guest.id, '', false);
    return this.send({ type: 'join_decide', guestId: guest.id, accept: true });
  }

  denyGuest(id, reason = 'The host refused the join.') {
    const key = id === undefined || id === null ? [...this.pending.keys()][0] : String(id);
    const guest = key !== undefined ? this.pending.get(key) : null;
    if (!guest) return false;
    this._clearPending(guest.id, '', false);
    return this.send({ type: 'join_decide', guestId: guest.id, accept: false, reason });
  }

  close() {
    if (this.closed) return;
    this._clearAllPending('', false);
    try { if (this.channel) { const ch = this.channel; this.channel = null; ch._closeEv('host stopped'); } } catch {}
    try { this.send({ type: 'unpublish' }); } catch {}
    super.close();
  }

  _welcomeUnused() {}
  _closed(reason) {
    this._clearAllPending('', false);
    if (this.channel) { const ch = this.channel; this.channel = null; this.activeGuest = null; ch._closeEv(reason || 'relay closed'); }
    if (this._published) { const p = this._published; this._published = null; p.reject(new Error('The relay closed before publishing.')); }
    super._closed(reason);
  }
}

export class LanRelayGuest extends RelayLobbyBase {
  constructor(opts = {}) {
    super({ ...opts, role: 'guest' });
    this.rooms = [];
    this.channel = null;
    this.info = null;
    this._readyResolve = null;
    this._readyReject = null;
    this._ready = new Promise((resolve, reject) => { this._readyResolve = resolve; this._readyReject = reject; });
    this._readyPromise = null;
    this._roomWaiters = [];
    this._joinWaiters = [];
    this._roomId = String(opts.roomId || '');
  }

  ready() {
    if (this._readyPromise) return this._readyPromise;
    if (this.closed) return Promise.reject(new Error('The relay connection is closed.'));
    this._readyPromise = (async () => {
      await this.socket.connect();
      return this._ready;
    })();
    return this._readyPromise;
  }

  async listRooms() {
    await this.ready();
    return new Promise((resolve, reject) => {
      let waiter = null;
      const timer = setTimeout(() => {
        if (waiter) { const i = this._roomWaiters.indexOf(waiter); if (i >= 0) this._roomWaiters.splice(i, 1); }
        reject(new Error('The relay did not send the room list.'));
      }, this.opts.timeout || 7000);
      waiter = { resolve: (rooms) => { clearTimeout(timer); resolve(rooms); }, reject: (e) => { clearTimeout(timer); reject(e); } };
      this._roomWaiters.push(waiter);
      if (!this.send({ type: 'list' })) {
        clearTimeout(timer);
        const i = this._roomWaiters.indexOf(waiter);
        if (i >= 0) this._roomWaiters.splice(i, 1);
        reject(new Error('The relay connection is closed.'));
      }
    });
  }

  async join(roomId = this._roomId, name = this.opts.name) {
    await this.ready();
    if (!roomId) throw new Error('Pick a LAN world first.');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The host did not answer the join request.')), this.opts.joinTimeout || 120000);
      const waiter = {
        resolve: (r) => { clearTimeout(timer); resolve(r); },
        reject: (e) => { clearTimeout(timer); reject(e); },
      };
      this._joinWaiters.push(waiter);
      if (!this.send({ type: 'join', roomId: String(roomId), name: cleanLanName(name, 'Guest') })) {
        clearTimeout(timer);
        const i = this._joinWaiters.indexOf(waiter);
        if (i >= 0) this._joinWaiters.splice(i, 1);
        reject(new Error('The relay connection is closed.'));
      }
    });
  }

  _welcome(m) {
    this.rooms = Array.isArray(m.rooms) ? m.rooms.map(clampRoom).filter((r) => r.id) : [];
    if (this._readyResolve) { const r = this._readyResolve; this._readyResolve = null; this._readyReject = null; r(m); }
    for (const w of this._roomWaiters.splice(0)) { try { w.resolve(this.rooms); } catch {} }
  }

  _rooms(rooms) {
    this.rooms = rooms;
    for (const w of this._roomWaiters.splice(0)) { try { w.resolve(rooms); } catch {} }
  }

  _relayError(err) {
    if (this._readyReject) { const r = this._readyReject; this._readyReject = null; r(err); }
    for (const w of this._roomWaiters.splice(0)) { try { w.reject(err); } catch {} }
    for (const w of this._joinWaiters.splice(0)) { try { w.reject(err); } catch {} }
  }

  _message(m) {
    if (m.type === 'join_pending') {
      if (this.opts.onWait) { try { this.opts.onWait(m); } catch {} }
      return;
    }
    if (m.type === 'join_wait') {
      if (this.opts.onWait) { try { this.opts.onWait(m); } catch {} }
      return;
    }
    if (m.type === 'join_denied') {
      const reason = String(m.reason || 'The host refused the join.');
      if (this.opts.onDenied) { try { this.opts.onDenied(reason); } catch {} }
      for (const w of this._joinWaiters.splice(0)) { try { w.reject(new Error(reason)); } catch {} }
      return;
    }
    if (m.type === 'join_ok') {
      const room = clampRoom({ ...(m.room || {}), id: m.roomId || this._roomId, players: 2, maxPlayers: 2 });
      const hostId = String(m.hostId || m.hostClientId || '');
      const info = { roomId: room.id, hostId, hostName: cleanLanName(m.hostName || room.hostName, 'Host'), room };
      this.info = info;
      this.channel = new LanRelayChannel(this.socket, hostId, {
        onRelease: () => {
          try { this.send({ type: 'peer_leave' }); } catch {}
          this.channel = null;
          // The guest connection belongs to this one join; close it so the tab
          // does not keep a second WebSocket open after leaving the world.
          this.close();
        },
      });
      if (this.opts.onChannel) { try { this.opts.onChannel(this.channel, info); } catch {} }
      for (const w of this._joinWaiters.splice(0)) { try { w.resolve(info); } catch {} }
      return;
    }
    if (m.type === 'peer_left') {
      const ch = this.channel;
      if (ch) { this.channel = null; ch._closeEv(m.reason || 'peer left'); }
      if (this.opts.onPeerLeft) { try { this.opts.onPeerLeft(m.reason || 'peer left'); } catch {} }
      // The relay socket belonged to this one join; close it on host leave.
      this.close();
      return;
    }
    if (m.type === 'relay') {
      if (this.channel && this.info && String(m.from) === this.info.hostId) this.channel._message(m.data);
      return;
    }
  }

  close() {
    if (this.closed) return;
    try { if (this.channel) { const ch = this.channel; this.channel = null; ch._closeEv('closed'); } } catch {}
    super.close();
  }

  _closed(reason) {
    if (this.channel) { const ch = this.channel; this.channel = null; ch._closeEv(reason || 'relay closed'); }
    const err = new Error('The relay connection closed.');
    if (this._readyReject) { const r = this._readyReject; this._readyReject = null; r(err); }
    for (const w of this._roomWaiters.splice(0)) { try { w.reject(err); } catch {} }
    for (const w of this._joinWaiters.splice(0)) { try { w.reject(err); } catch {} }
    super._closed(reason);
  }
}

// One-shot room list for the Join screen.
export async function listLanRooms(url, opts = {}) {
  const guest = new LanRelayGuest({ ...opts, url });
  try {
    await guest.ready();
    const rooms = guest.rooms.length ? guest.rooms : await guest.listRooms();
    return rooms;
  } finally {
    guest.close();
  }
}
