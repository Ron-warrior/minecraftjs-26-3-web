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
    channel.onMessage((text) => this._message(text));
    channel.onOpen(() => { this.open = true; this._opened(); });
    channel.onClose(() => this._close('channel closed'));
  }

  _opened() {}
  _close(reason) {
    if (this.closed) return;
    this.closed = true;
    try { this.world.onClose && this.world.onClose(reason); } catch {}
  }

  send(msg) {
    if (this.closed) return false;
    try { this.channel.send(encode(msg)); return true; } catch { return false; }
  }

  close(reason = '') {
    if (this.closed) return;
    try { this.send({ t: T.BYE, reason }); } catch {}
    try { this.channel.close(); } catch {}
    this._close(reason || 'closed');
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
  }

  _opened() { this.sendWelcome(); }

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
      you: String(s.guestName || 'Guest'),
      host: String(s.hostName || 'Host'),
      hostId: 'host',
    });
    // the entire edit set, in batches the channel can carry
    const rows = Array.isArray(s.edits) ? s.edits : [];
    for (let i = 0; i < rows.length; i += 4000) {
      this.send({ t: T.EDITS, rows: rows.slice(i, i + 4000) });
    }
    if (Array.isArray(s.players)) this.send({ t: T.PLAYERS, list: s.players });
  }

  _handle(m) {
    switch (m.t) {
      case T.HELLO:
        // every new guest asks for the world: a same-browser channel has no
        // buffer, so a welcome sent at open time may reach nobody
        this.sendWelcome();
        break;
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
      default:
        break;
    }
  }

  // host -> guest
  broadcastBlock(x, y, z, state) { this.send({ t: T.BLOCK, x, y, z, state }); }
  broadcastChat(name, text) { this.send({ t: T.CHAT, name, text }); }
  broadcastMove(p) { this.send({ t: T.MOVE, id: 'host', name: p.name || 'Host', x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0, held: p.held | 0, onGround: !!p.onGround }); }
  broadcastTime(time, age, raining) { this.send({ t: T.TIME, time, age, raining }); }
  broadcastPlayers(list) { this.send({ t: T.PLAYERS, list }); }
}

export class LanGuest extends LanSession {
  constructor(channel, world) {
    super(channel, world);
    this.welcome = null;
    this.players = [];
  }

  _opened() { this.send({ t: T.HELLO }); }

  _handle(m) {
    switch (m.t) {
      case T.WELCOME:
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
}
