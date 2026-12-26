// LAN session: the host-authoritative message loop, free of DOM and WebRTC.
//
// `channel` is anything with send/onMessage/onOpen/onClose (WebRTC data
// channel in the page, a paired fake channel in tests). The world object
// supplies the state and receives the guest's inputs, so the same session
// code runs in a browser tab and headlessly in node.
import { T, encode, decode } from './lan-proto.js';

export class LanSession {
  constructor(channel, world) {
    this.channel = channel;
    this.world = world || {};
    this.open = false;
    this.closed = false;
    let constructed = false;
    channel.onMessage((text) => this._message(text));
    channel.onOpen(() => {
      this.open = true;
      // A channel can already be open when it is handed to a session (local
      // BroadcastChannel and relay channels). Defer the callback until the
      // subclass fields (guest id and name) exist before HELLO is sent.
      if (constructed) this._opened();
      else queueMicrotask(() => { if (!this.closed) this._opened(); });
    });
    channel.onClose(() => this._close('channel closed'));
    constructed = true;
  }

  _opened() {}
  _close(reason) {
    if (this.closed) return;
    this.closed = true;
    try { this.world.onClose && this.world.onClose(reason); } catch {}
  }

  send(msg) {
    if (this.closed) return false;
    // a host with no attached peer has no one to send world state to; events
    // such as a hit or a chat line still go through the normal path
    if (this.peer !== undefined && !this.peer && msg && (msg.t === T.MOBS || msg.t === T.SHOTS || msg.t === T.ITEMS || msg.t === T.MOVE || msg.t === T.TIME || msg.t === T.SOUND || msg.t === T.EXPLOSION || msg.t === T.WORLD_EVENT || msg.t === T.BLOCK_ACTION)) return false;
    try { this.channel.send(encode(msg)); return true; } catch { return false; }
  }

  close(reason = '') {
    if (!this.closed) {
      try { this.send({ t: T.BYE, reason }); } catch {}
      this._close(reason || 'closed');
    }
    // Even if the session was already marked closed (for example after a
    // JOIN_DENY), still close the transport so no socket or channel leaks.
    try { this.channel.close(); } catch {}
  }

  _message(text) {
    const m = decode(text);
    if (!m) return;
    if (m.t === T.BYE) { this._close(m.reason || 'peer left'); return; }
    this._handle(m);
  }
}

export class LanHost extends LanSession {
  constructor(channel, world) {
    super(channel, world);
    this.guest = null;
    this.guestId = 'guest';
    this.lastMove = 0;
    // one session for the life of the host: the attached peer changes, the
    // session and the channel do not
    this.peer = null;
    this.pendingJoins = new Map();
    this.pendingTimers = new Map();
    this.pendingTimeoutMs = Number(this.world && this.world.pendingTimeoutMs) > 0
      ? (Number(this.world.pendingTimeoutMs) | 0) : 60000;
  }

  _clearPending(id, reason = '', notify = false) {
    const key = String(id || '');
    const peer = this.pendingJoins.get(key) || null;
    const timer = this.pendingTimers.get(key);
    if (timer) clearTimeout(timer);
    this.pendingTimers.delete(key);
    this.pendingJoins.delete(key);
    if (notify && peer && this.world.onJoinAnswered) {
      try { this.world.onJoinAnswered(peer, false, reason); } catch {}
    }
    return peer;
  }

  _clearAllPending() {
    for (const [id] of [...this.pendingJoins]) this._clearPending(id);
    for (const t of this.pendingTimers.values()) clearTimeout(t);
    this.pendingTimers.clear();
    this.pendingJoins.clear();
  }

  _expirePending(id) {
    const peer = this.pendingJoins.get(String(id));
    if (!peer || this.closed) return;
    const reason = 'The host did not answer.';
    this._clearPending(peer.id, reason, true);
    this.send({ t: T.JOIN_DENY, reason });
  }

  // a HELLO attaches its sender; a newer peer replaces an older one
  attachPeer(id, name) {
    const prev = this.peer;
    this.peer = { id: id || ('peer' + Date.now()), name: name ? String(name).slice(0, 32) : undefined };
    this.lastMove = Date.now();
    if (this.world.onPeerAttached) { try { this.world.onPeerAttached(this.peer, prev); } catch {} }
    return this.peer;
  }

  // The host may refuse, admit, or hold a join for the host's decision. Any
  // unknown policy result fails closed instead of admitting the guest.
  requestJoin(m) {
    const id = String((m && m.id) || ('peer' + Date.now())).slice(0, 64);
    const name = String((m && m.name) || '').replace(/§./g, '').trim().slice(0, 32);
    if (this.peer && this.peer.id === id) { this.sendWelcome(); return; }
    let decision = { action: 'accept' };
    if (typeof this.world.onJoinRequest === 'function') {
      let r;
      try { r = this.world.onJoinRequest({ id, name: name || 'Guest' }); } catch { r = { action: 'deny', reason: 'The host could not check the join.' }; }
      if (r === false) decision = { action: 'deny' };
      else if (r === true || r === undefined || r === null) decision = { action: 'accept' };
      else if (typeof r === 'string') {
        if (r === 'accept') decision = { action: 'accept' };
        else if (r === 'ask') decision = { action: 'ask' };
        else if (r === 'deny') decision = { action: 'deny' };
        else decision = { action: 'deny', reason: 'The host could not check the join.' };
      } else if (r && typeof r === 'object') {
        if (r.action === 'accept') decision = { action: 'accept' };
        else if (r.action === 'ask') decision = { action: 'ask' };
        else if (r.action === 'deny') decision = { action: 'deny', reason: r.reason };
        else decision = { action: 'deny', reason: r.reason || 'The host could not check the join.' };
      } else decision = { action: 'deny', reason: 'The host could not check the join.' };
    }
    if (decision.action === 'deny') {
      this._clearPending(id);
      this.send({ t: T.JOIN_DENY, reason: String(decision.reason || 'The host refused the join.') });
      return;
    }
    if (decision.action === 'ask') {
      const peer = { id, name: name || 'Guest' };
      if (this.pendingJoins.has(id)) {
        // Repeated HELLO from the same pending guest: keep the first request.
        this.send({ t: T.JOIN_WAIT });
        return;
      }
      if (this.pendingJoins.size >= 1) {
        this.send({ t: T.JOIN_DENY, reason: 'The host is answering another request. Try again shortly.' });
        return;
      }
      this.pendingJoins.set(id, peer);
      const timer = setTimeout(() => this._expirePending(id), this.pendingTimeoutMs);
      if (timer && timer.unref) timer.unref();
      this.pendingTimers.set(id, timer);
      this.send({ t: T.JOIN_WAIT });
      if (this.world.onJoinPending) { try { this.world.onJoinPending(peer); } catch {} }
      return;
    }
    this._clearPending(id);
    this.attachPeer(id, name);
    this.sendWelcome();
  }

  acceptJoin(id) {
    const key = id === undefined || id === null ? [...this.pendingJoins.keys()][0] : String(id);
    const peer = key !== undefined ? this.pendingJoins.get(key) : null;
    if (!peer || this.closed) return false;
    this._clearPending(peer.id);
    if (this.world.onJoinAnswered) { try { this.world.onJoinAnswered(peer, true); } catch {} }
    this.attachPeer(peer.id, peer.name);
    this.sendWelcome();
    return true;
  }

  denyJoin(id, reason = 'The host refused the join.') {
    const key = id === undefined || id === null ? [...this.pendingJoins.keys()][0] : String(id);
    const peer = key !== undefined ? this.pendingJoins.get(key) : null;
    if (!peer) return false;
    this._clearPending(peer.id);
    if (this.world.onJoinAnswered) { try { this.world.onJoinAnswered(peer, false, reason); } catch {} }
    this.send({ t: T.JOIN_DENY, reason: String(reason || 'The host refused the join.') });
    return true;
  }

  _close(reason) {
    this._clearAllPending();
    super._close(reason);
  }

  // the guest went away: the session stays open and ready for the next one
  dropPeer(reason) {
    const p = this.peer;
    this.peer = null;
    if (this.world.onPeerDropped) { try { this.world.onPeerDropped(reason || 'gone', p); } catch {} }
    return p;
  }

  // No welcome at open time: the guest must send HELLO first so the host's
  // join policy (lock, whitelist, Ask to Join) decides whether to send it.
  _opened() {}

  sendWelcome() {
    const s = this.world.snapshot ? this.world.snapshot() : {};
    this.send({
      t: T.WELCOME,
      seed: String(s.seed ?? '0'),
      name: String(s.name || 'World'),
      time: Number(s.time) || 0,
      age: Number(s.age) || 0,
      raining: !!s.raining,
      worldType: String(s.worldType || 'default'),
      generateStructures: s.generateStructures !== false,
      gameMode: String(s.gameMode || 'survival'),
      x: Number(s.x) || 0, y: Number(s.y) || 0, z: Number(s.z) || 0,
      yaw: Number(s.yaw) || 0, pitch: Number(s.pitch) || 0,
      you: String(s.guestName || (this.peer && this.peer.name) || 'Guest'),
      host: String(s.hostName || 'Host'),
      hostId: 'host',
    });
    // the entire edit set, in batches the channel can carry
    const rows = Array.isArray(s.edits) ? s.edits : [];
    for (let i = 0; i < rows.length; i += 4000) {
      this.send({ t: T.EDITS, rows: rows.slice(i, i + 4000) });
    }
    if (Array.isArray(s.players)) this.send({ t: T.PLAYERS, list: s.players });
    if (this.world.onWelcomeSent) { try { this.world.onWelcomeSent(); } catch {} }
  }

  _handle(m) {
    if (this.closed) return; // a closed host answers nothing
    if (m.t === T.HELLO) {
      // every new guest asks for the world: a same-browser channel has no
      // buffer, so a welcome sent at open time may reach nobody. The host's
      // join policy decides whether to send the world, hold the request, or
      // refuse it.
      this.requestJoin(m);
      return;
    }
    // A pending, denied, or not-yet-attached guest may not change the world.
    if (!this.peer) return;
    switch (m.t) {
      case T.MOVE:
        this.guest = m;
        this.lastMove = Date.now();
        if (this.world.onGuestMove) this.world.onGuestMove(m);
        break;
      case T.BLOCK:
        if (this.world.onGuestBlock) this.world.onGuestBlock(m);
        // the host's own world change is broadcast by the server hook, so a
        // guest edit reaches the other guest through the same path
        break;
      case T.CHAT:
        if (this.world.onGuestChat) this.world.onGuestChat(m.name || (this.guest && this.guest.name) || 'Guest', m.text);
        break;
      case T.HIT:
        if (this.world.onGuestHit) this.world.onGuestHit(m);
        break;
      case T.MOBHIT:
        if (this.world.onGuestMobHit) this.world.onGuestMobHit(m);
        break;
      case T.INV:
        if (this.world.onGuestInv) this.world.onGuestInv(m);
        break;
      case T.BOOM:
        if (this.world.onGuestBoom) this.world.onGuestBoom(m);
        break;
      case T.PICK:
        if (this.world.onGuestPick) this.world.onGuestPick(m);
        break;
      case T.ARROW:
        if (this.world.onGuestArrow) this.world.onGuestArrow(m);
        break;
      default:
        break;
    }
  }

  // host -> guest
  broadcastBlock(x, y, z, state) { this.send({ t: T.BLOCK, x, y, z, state }); }
  broadcastChat(name, text) { this.send({ t: T.CHAT, name, text }); }
  broadcastMove(p) { this.send({ t: T.MOVE, id: 'host', name: p.name || 'Host', x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0, held: p.held | 0, onGround: !!p.onGround }); }
  broadcastTime(time, age, raining) { this.send({ t: T.TIME, time, age, raining }); }
  broadcastMobs(list) { this.send({ t: T.MOBS, list }); }
  broadcastDamage(amount, cause) { this.send({ t: T.DMG, amount, cause }); }
  broadcastBoom(x, y, z, power) { this.send({ t: T.BOOM, x, y, z, power }); }
  broadcastItems(list) { this.send({ t: T.ITEMS, list }); }
  broadcastPick(id, item) { this.send({ t: T.PICK, id, item: item || null }); }
  broadcastShots(list) { this.send({ t: T.SHOTS, list }); }
  broadcastMobStatus(id, status) { this.send({ t: T.MSTAT, id, s: status }); }
  broadcastSound(sound) { return this.send({ t: T.SOUND, ...sound }); }
  broadcastLanEvent(msg) { return this.send({ ...msg }); }
  sendProfile(p) { this.send({ t: T.INV, main: p.main, armor: p.armor, hp: p.hp, food: p.food, level: p.level, xp: p.xp }); }
  broadcastPlayers(list) { this.send({ t: T.PLAYERS, list }); }
}

export class LanGuest extends LanSession {
  constructor(channel, world, opts = {}) {
    super(channel, world);
    this.welcome = null;
    this.players = [];
    this.id = String(opts.id || 'guest').slice(0, 64);
    this.name = String(opts.name || 'Guest').slice(0, 32);
    this.waiting = false;
  }

  _opened() { this.send({ t: T.HELLO, id: this.id, name: this.name }); }

  _handle(m) {
    switch (m.t) {
      case T.JOIN_WAIT:
        this.waiting = true;
        if (this.world.onJoinWait) { try { this.world.onJoinWait(m); } catch {} }
        break;
      case T.JOIN_DENY:
        this.waiting = false;
        if (this.world.onJoinDenied) { try { this.world.onJoinDenied(m.reason || 'The host refused the join.'); } catch {} }
        this._close(m.reason || 'The host refused the join.');
        // Close the transport too: a refused guest must not keep a live link.
        try { this.channel.close(); } catch {}
        break;
      case T.WELCOME:
        this.waiting = false;
        if (this.welcome) return; // one world only
        this.welcome = m;
        if (this.world.onWelcome) this.world.onWelcome(m);
        break;
      case T.EDITS:
        if (this.world.onEdits) this.world.onEdits(m.rows);
        break;
      case T.BLOCK:
        if (this.world.onBlock) this.world.onBlock(m);
        break;
      case T.MOVE:
        if (this.world.onMove) this.world.onMove(m);
        break;
      case T.PLAYERS:
        this.players = m.list;
        if (this.world.onPlayers) this.world.onPlayers(m.list);
        break;
      case T.CHAT:
        if (this.world.onChat) this.world.onChat(m.name, m.text);
        break;
      case T.TIME:
        if (this.world.onTime) this.world.onTime(m);
        break;
      case T.HIT:
        if (this.world.onHit) this.world.onHit(m);
        break;
      case T.MOBS:
        if (this.world.onMobs) this.world.onMobs(m.list);
        break;
      case T.DMG:
        if (this.world.onDamage) this.world.onDamage(m.amount, m.cause);
        break;
      case T.INV:
        if (this.world.onProfile) this.world.onProfile(m);
        break;
      case T.BOOM:
        if (this.world.onBoom) this.world.onBoom(m);
        break;
      case T.ITEMS:
        if (this.world.onItems) this.world.onItems(m.list);
        break;
      case T.SHOTS:
        if (this.world.onShots) this.world.onShots(m.list);
        break;
      case T.MSTAT:
        if (this.world.onMobStatus) this.world.onMobStatus(m);
        break;
      case T.SOUND:
        if (this.world.onSound) this.world.onSound(m);
        break;
      case T.EXPLOSION:
        if (this.world.onExplosion) this.world.onExplosion(m);
        break;
      case T.WORLD_EVENT:
        if (this.world.onWorldEvent) this.world.onWorldEvent(m);
        break;
      case T.BLOCK_ACTION:
        if (this.world.onBlockAction) this.world.onBlockAction(m);
        break;
      case T.PICK:
        if (this.world.onPick) this.world.onPick(m.id, m.item);
        break;
      default:
        break;
    }
  }

  sendMove(p) {
    return this.send({ t: T.MOVE, id: 'guest', name: p.name || 'Guest', x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0, held: p.held | 0, onGround: !!p.onGround });
  }
  sendBlock(x, y, z, state) { return this.send({ t: T.BLOCK, x, y, z, state }); }
  sendChat(name, text) { return this.send({ t: T.CHAT, name, text }); }
  sendHit(id, damage) { return this.send({ t: T.HIT, id, damage }); }
  sendMobHit(id, dmg) { return this.send({ t: T.MOBHIT, id, dmg }); }
  sendInv(p) { return this.send({ t: T.INV, main: p.main, armor: p.armor, hp: p.hp, food: p.food, level: p.level, xp: p.xp }); }
  sendBoom(x, y, z, power) { return this.send({ t: T.BOOM, x, y, z, power }); }
  sendPick(id) { return this.send({ t: T.PICK, id }); }
  sendArrow(a) { return this.send({ t: T.ARROW, ...a }); }
}
