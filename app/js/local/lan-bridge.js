// Bridge: LAN session on one side, the real LocalServer and Game on the other.
//
// Host: the local server stays authoritative. A guest edit runs through the
// same setBlock a local player uses, and every setBlock the host makes is
// broadcast. Guest: a LocalServer with the host's seed generates the same
// chunks, and the host's edits are applied on top; the guest's own edits go
// to the host and come back to other guests through the host's broadcast.
import { LocalServer } from './server.js';
import { LanHost, LanGuest } from '../net/lan-session.js';
import { installHostSync, installGuestSync, wrapGuestAttack, meleeDamage, applyProfile, uninstallHostSoundForwarding } from './lan-sync.js';
import { LanAccess, cleanLanName } from '../net/lan-access.js';

// Another player, drawn with the client's own player model (skin, cape,
// armour, held item, name tag all come from the existing entity renderer).
const EIDS = new Map();
const BASE_EID = -9000;
// stable, valid UUIDs: the skin code hashes the UUID as hex
const UUIDS = new Map([['host', '00000000-0000-4000-8000-00000000000a'], ['guest', '00000000-0000-4000-8000-00000000000b']]);
function uuidFor(id) {
  if (UUIDS.has(id)) return UUIDS.get(id);
  const n = (UUIDS.size).toString(16).padStart(12, '0');
  UUIDS.set(id, '00000000-0000-4000-8000-' + n);
  return UUIDS.get(id);
}
function eidFor(id) {
  if (!EIDS.has(id)) EIDS.set(id, BASE_EID - EIDS.size);
  return EIDS.get(id);
}
export function remotePlayer(game, p) {
  if (!game || !game.entities || !p || !p.id) return null;
  const eid = eidFor(p.id);
  let e = game.entities.map.get(eid);
  if (!e) {
    game.entities.spawnPlayer({
      entityId: eid, playerUUID: uuidFor(p.id), x: p.x, y: p.y, z: p.z,
      yaw: p.yaw || 0, pitch: p.pitch || 0, currentItem: p.held | 0, metadata: {},
    });
    e = game.entities.map.get(eid);
  }
  if (!e) return null;
  e.name = p.name || e.name || 'Player';
  e.customName = e.name;
  e.nameVisible = true;
  e.remote = true;
  e.pickable = false;
  if (e.equipment) e.equipment[0] = p.held > 0 ? { id: p.held | 0, count: 1, damage: 0 } : null;
  return e;
}
export function moveRemotePlayer(game, p) {
  const e = remotePlayer(game, p);
  if (!e) return;
  // teleport() sets a target and the loop walks to it: the model glides
  // between updates instead of snapping once a second
  game.entities.teleport({ entityId: e.id, x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0, onGround: !!p.onGround });
  e.headYaw = p.yaw || 0;
}
export function removeRemotePlayer(game, id) {
  if (!game || !game.entities) return;
  const e = game.entities.map.get(eidFor(id));
  if (!e) return;
  game.entities.map.delete(e.id);
  try { game.entityRenderer.remove(e); } catch {}
  EIDS.delete(id);
}

const GUEST_ID = 'guest';
const MAX_REACH = 8; // survival reach plus a little slack for lag

// Close every LAN/relay object attached to a game when it leaves the world.
// This wraps leaveWorld once so all entry points (pause menu, kick, host-left,
// singleplayer stop) unpublish relay rooms and close guest sockets.
export function cleanupLanGame(game) {
  if (!game || game.__lanCleaningUp) return;
  game.__lanCleaningUp = true;
  try {
    const relayHost = game.lanRelayHost;
    const relayGuest = game.lanRelayGuest;
    const hostBridge = game.lanHost;
    const guestBridge = game.lanGuest;
    game.lanRelayHost = null;
    game.lanRelayGuest = null;
    game.lanHost = null;
    game.lanGuest = null;
    try { if (relayHost && typeof relayHost._closeUi === 'function') relayHost._closeUi(); } catch {}
    try { if (relayHost && !relayHost.closed) relayHost.close(); } catch {}
    try { if (hostBridge && typeof hostBridge.stopHosting === 'function') hostBridge.stopHosting(); } catch {}
    try { if (guestBridge && typeof guestBridge.close === 'function') guestBridge.close('left'); } catch {}
    try { if (relayGuest && !relayGuest.closed) relayGuest.close(); } catch {}
  } finally {
    game.__lanCleaningUp = false;
  }
}

export function installLanCleanup(game) {
  if (!game || typeof game.leaveWorld !== 'function' || game.__lanCleanupInstalled) return;
  const orig = game.leaveWorld;
  game.__lanCleanupInstalled = true;
  game.leaveWorld = function (...args) {
    try { cleanupLanGame(this); } catch {}
    return orig.apply(this, args);
  };
}

function flattered(s) {
  return String(s == null ? '' : s);
}

export function editsOf(server, dim = 0) {
  const rows = [];
  if (!server || !server.edits) return rows;
  const pre = dim + ':';
  for (const [key, map] of server.edits) {
    if (!key.startsWith(pre)) continue;
    for (const [pos, state] of map) {
      const [x, y, z] = pos.split(',').map(Number);
      let v = state;
      if (v & 0x10000) { // native 26.3 edit: send the guest the legacy cell stand-in
        try { v = server.legacyCellForState263 ? server.legacyCellForState263(v & ~0x10000) : 0; } catch { v = 0; }
      }
      rows.push([x, y, z, v]);
    }
  }
  return rows;
}

export class LanHostBridge {
  constructor(game, transport, opts = {}) {
    this.game = game;
    this.server = game.localServer;
    this.transport = transport;
    this.guestName = 'Guest';
    this.timers = [];
    this.access = opts.access instanceof LanAccess ? opts.access : LanAccess.fromJSON(opts.access || {});
    this.autoAccept = !!opts.autoAccept;
    this.pendingGuest = null;
    this.askHandler = null;
    // one world object for the life of the host: a re-armed session uses it too
    this.world = {
      snapshot: () => this.snapshot(),
      onGuestBlock: (b) => this.onGuestBlock(b),
      onGuestMove: (p) => this.onGuestMove(p),
      onGuestChat: (name, text) => this.onGuestChat(name, text),
      onWelcomeSent: () => { if (this.guestProfile) { try { this.session.sendProfile(this.guestProfile); } catch {} } },
      onPeerAttached: (peer, prev) => this.onPeerAttached(peer, prev),
      onPeerDropped: (reason) => this.onPeerDropped(reason),
      onClose: () => this.onPeerGone(),
      onJoinRequest: (peer) => this.onJoinRequest(peer),
      onJoinPending: (peer) => this.onJoinPending(peer),
      onJoinAnswered: (peer, accepted, reason) => this.onJoinAnswered(peer, accepted, reason),
    };
    this.stopped = false;
    installLanCleanup(game);
    this.openSession(transport);
    this.meleeDamage = (mobType) => meleeDamage(heldId(this.game), heldEnch(this.game, this.server), mobType);
  }

  snapshot() {
    const S = this.server;
    const p = (S && S.pos) || { x: 0, y: 64, z: 0, yaw: 0, pitch: 0 };
    return {
      seed: S.seed, name: (S.meta && S.meta.name) || 'LAN World',
      time: S.time | 0, age: S.age | 0, raining: !!S.raining,
      worldType: S.worldType || 'default', generateStructures: S.generateStructures !== false,
      gameMode: this.game.gameMode === 1 ? 'creative' : 'survival',
      x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0,
      hostName: flattered(this.game.username) || 'Host',
      guestName: this.guestName,
      edits: editsOf(S, 0),
      players: [{ id: 'host', name: flattered(this.game.username) || 'Host' }],
      maxPlayers: 2,
      access: this.access.summary(),
    };
  }

  // Join policy for the LAN whitelist, Ask to Join and the lock. The relay
  // lobby already applied the policy before it paired the guest, so a relay
  // channel skips the second ask.
  onJoinRequest(peer) {
    if (this.autoAccept) return { action: 'accept' };
    if (this.session && this.session.peer && this.session.peer.id !== peer.id) {
      return { action: 'deny', reason: 'This world already has its guest. Try again when it is free.' };
    }
    const d = this.access.decide(peer.name);
    if (d.action === 'deny') return d;
    if (d.action === 'accept') return d;
    this.pendingGuest = peer;
    return d;
  }

  onJoinPending(peer) {
    this.pendingGuest = peer;
    if (this.world.onAskToJoin) { try { this.world.onAskToJoin(peer); } catch {} }
    if (this.askHandler) { try { this.askHandler(peer); } catch {} }
  }

  onJoinAnswered(peer, accepted, reason) {
    if (this.pendingGuest && this.pendingGuest.id === peer.id) this.pendingGuest = null;
    if (this.world.onAskAnswered) { try { this.world.onAskAnswered(peer, accepted, reason); } catch {} }
  }

  setAccess(patch = {}) {
    if (Object.prototype.hasOwnProperty.call(patch, 'locked')) this.access.setLocked(patch.locked);
    if (Object.prototype.hasOwnProperty.call(patch, 'askToJoin')) this.access.setAskToJoin(patch.askToJoin);
    if (Object.prototype.hasOwnProperty.call(patch, 'whitelist')) this.access.setWhitelist(patch.whitelist);
    // A pending Ask to Join request must follow the current policy.
    const pending = this.pendingGuest;
    if (pending) {
      const d = this.access.decide(pending.name);
      if (d.action === 'deny') { this.pendingGuest = null; this.denyJoin(pending.id, d.reason || 'The host refused the join.'); }
      else if (d.action === 'accept') { this.pendingGuest = null; this.acceptJoin(pending.id); }
    }
    if (this.world.onAccessChanged) { try { this.world.onAccessChanged(this.access.summary()); } catch {} }
    return this.access.summary();
  }

  acceptJoin(id) { return this.session && this.session.acceptJoin ? this.session.acceptJoin(id) : false; }
  denyJoin(id, reason) { return this.session && this.session.denyJoin ? this.session.denyJoin(id, reason) : false; }

  start() {
    const S = this.server;
    if (!S) return;
    S.openLan(S.lanMode || 'survival', S.allowCheats);
    S.lanOnBlock = (x, y, z, state) => { try { this.session.broadcastBlock(x, y, z, state); } catch {} };
    installHostSync(this);
    S.lanOnChat = (text) => { try { this.session.broadcastChat(flattered(this.game.username) || 'Host', plain(text)); } catch {} };
    const loop = setInterval(() => this.tick(), 100);
    this.timers.push(loop);
    // a visible tab sends from the frame loop too: setInterval is throttled
    if (typeof requestAnimationFrame === 'function') {
      const raf = () => { this.tick(); this.raf = requestAnimationFrame(raf); };
      this.raf = requestAnimationFrame(raf);
    }
  }

  tick() {
    if (!this.session || this.session.closed) return;
    const nowMs = Date.now();
    if (nowMs - (this._lastSent || 0) < 90) return;
    this._lastSent = nowMs;
    const S = this.server;
    if (!S || !S.pos) return;
    const p = S.pos;
    const held = heldId(this.game);
    this.session.broadcastMove({ name: flattered(this.game.username) || 'Host', x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0, held, onGround: !!p.onGround });
    const now = Date.now();
    if (!this.lastTime || now - this.lastTime > 900) {
      this.lastTime = now;
      this.session.broadcastTime(S.time | 0, S.age | 0, !!S.raining);
    }
  }

  onGuestBlock(b) {
    const S = this.server;
    if (!S || !S.pos) return;
    // reach is measured from the guest's own player, like a local client
    const p = (S.remotePlayers && S.remotePlayers.get(GUEST_ID)) || S.pos;
    const dx = b.x + 0.5 - p.x, dy = b.y + 0.5 - p.y, dz = b.z + 0.5 - p.z;
    if (Math.sqrt(dx * dx + dy * dy + dz * dz) > MAX_REACH + 8) return; // far from the guest's own player
    S.setBlock(b.x, b.y, b.z, b.state);
  }

  onGuestMove(m) {
    if (m.name) this.guestName = m.name;
    this.guestPos = m;
    const S = this.server;
    if (S) {
      if (!S.remotePlayers) S.remotePlayers = new Map();
      S.remotePlayers.set(GUEST_ID, m);
    }
    moveRemotePlayer(this.game, { ...m, id: GUEST_ID });
  }

  onGuestChat(name, text) {
    const S = this.server;
    if (!S) return;
    // the guest already shows its own line; do not echo it back
    S._lanInject = true;
    try { S.chat(name + ': ' + text); } finally { S._lanInject = false; }
  }

  openSession(transport) {
    this.transport = transport;
    this.session = new LanHost(transport, this.world);
  }

  // a HELLO arrived: clear the previous guest's state and serve this one
  onPeerAttached(peer, prev) {
    if (prev && prev.id !== peer.id) this.clearGuest('replaced');
    this.guestId = peer.id;
    this.guestSeenAt = Date.now();
    if (peer && peer.name) this.guestName = peer.name;
  }

  // the guest went away: the session and the room stay open
  onPeerDropped(reason) {
    this.clearGuest(reason);
  }

  clearGuest(reason) {
    const S = this.server;
    this.guestPos = null;
    this.guestSeenAt = 0;
    this.guestJoined = false;
    removeRemotePlayer(this.game, GUEST_ID);
    if (S && S.remotePlayers) S.remotePlayers.delete(GUEST_ID);
    if (S) {
      S._lanInject = true;
      try { S.chat('§e' + this.guestName + ' left the game' + (reason ? ' (' + reason + ')' : '')); } finally { S._lanInject = false; }
    }
  }

  // the player closed LAN: close the channel for real so a later host on the
  // same code starts clean, and refuse any further HELLO
  stopHosting() {
    this.stopped = true;
    try { this.session && this.session.dropPeer('host stopped'); } catch {}
    try { this.session && this.session.close('host stopped'); } catch {}
    try { this.transport && this.transport.close(); } catch {}
    this.stop();
    if (this.game && this.game.lanHost === this) this.game.lanHost = null;
  }

  onPeerGone() {
    // the channel itself closed: nothing left to serve on, so stop the host
    this.stop();
    const S = this.server;
    if (!S) return;
    try { this.session && this.session.dropPeer('channel closed'); } catch {}
  }

  stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.mobTimer) clearInterval(this.mobTimer);
    if (this.mobRaf && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(this.mobRaf); } catch {} }
    if (this.raf && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(this.raf); } catch {} }
    const S = this.server;
    if (S) { S.lanOnBlock = null; S.lanOnChat = null; uninstallHostSoundForwarding(S, this); }
  }
}

// ---- guest ---------------------------------------------------------------

export class LanGuestBridge {
  constructor(game, root, transport) {
    this.game = game;
    this.root = root || {};
    this.transport = transport;
    this.server = null;
    this.pending = new Map(); // block changes for chunks not generated yet
    this.timers = [];
    this.welcome = null;
    this.guestName = cleanLanName(this.game && this.game.username, 'Guest');
    this._closing = false;
    installLanCleanup(this.game);
    this.session = new LanGuest(transport, {
      onWelcome: (m) => this.onWelcome(m),
      onEdits: (rows) => { for (const r of rows) this.applyBlock(r[0], r[1], r[2], r[3]); },
      onBlock: (b) => this.applyBlock(b.x, b.y, b.z, b.state),
      onMove: (m) => moveRemotePlayer(this.game, { ...m, id: 'host' }),
      onChat: (name, text) => {
        const line = name + ': ' + text;
        try { this.server && this.server.chat(line); } catch {}
        // a real chat line goes straight to the HUD, so a background tab still
        // shows it when it comes back instead of losing it
        try { this.game.hud.addChat(line, null, true); } catch {}
      },
      onTime: (m) => this.onTime(m),
      onPlayers: () => {},
      onJoinWait: () => { if (this.onJoinWait) { try { this.onJoinWait(); } catch {} } },
      onJoinDenied: (reason) => { if (this.onJoinDenied) { try { this.onJoinDenied(reason); } catch {} } },
      onClose: (reason) => this.onPeerGone(reason),
    }, { name: this.guestName });
    this.meleeDamage = (mobType) => meleeDamage(heldId(this.game), heldEnch(this.game, this.server), mobType);
    installGuestSync(this);
  }

  async onWelcome(m) {
    this.welcome = m;
    const meta = {
      name: m.name, folder: 'lan', seed: m.seed, gameMode: m.gameMode,
      difficulty: 2, hardcore: false, allowCheats: false,
      generateStructures: m.generateStructures, worldType: m.worldType,
    };
    const server = new LocalServer(this.game, { root: this.root, kv: null, worldKey: 'lan-guest', meta });
    this.server = server;
    server.lanNoMobs = true; // the host owns the mobs
    // the guest server must not run mob AI at all: the host ticks the mobs
    // and mirrors them here as client entities
    try { if (server.mobs) server.mobs.tick = () => {}; } catch {}
    // start() begins with game.disconnect(), which stops game.localServer:
    // leave it unset so the guest's own world does not stop itself
    const prevLocal = this.game.localServer;
    this.game.localServer = null;
    await server.start(null);
    if (prevLocal && prevLocal !== server) { try { prevLocal.stop(true); } catch {} }
    this.game.localServer = server;
    if (this.game.conn !== server.conn) this.game.conn = server.conn;
    // the saved profile arrived with the welcome, before the world existed
    if (this.pendingProfile) {
      try { applyProfile(server, this.game, this.pendingProfile); } catch {}
      this.pendingProfile = null;
      try { this.sendInv && this.sendInv(); } catch {}
    }
    if (this.game.screens.current) this.game.screens.open(null);
    wrapGuestAttack(this);
    if (this.sendInv) this.sendInv();
    // no save on the guest: kv is null, persist() is a no-op
    server.lanOnBlock = (x, y, z, state) => { try { this.session.sendBlock(x, y, z, state); } catch {} };
    server.lanOnClientChat = (text) => {
      if (typeof text !== 'string' || text.startsWith('/')) return; // commands stay local
      try { this.session.sendChat(flattered(this.game.username) || 'Guest', text); } catch {}
    };
    this.onTime(m);
    this.flushPending();
    const loop = setInterval(() => this.tick(), 100);
    this.timers.push(loop);
    const flush = setInterval(() => this.flushPending(), 500);
    this.timers.push(flush);
    if (this.onJoined) { try { this.onJoined(); } catch {} }
  }

  applyBlock(x, y, z, state) {
    const S = this.server;
    if (!S) { this.pending.set(x + ',' + y + ',' + z, [x, y, z, state]); return; }
    let ok = false;
    try { ok = S.setBlock(x, y, z, state, { remote: true, noGen: true }); } catch { ok = false; }
    if (!ok) this.pending.set(x + ',' + y + ',' + z, [x, y, z, state]);
  }

  flushPending() {
    if (!this.server || !this.pending.size) return;
    for (const [k, r] of this.pending) {
      let ok = false;
      try { ok = this.server.setBlock(r[0], r[1], r[2], r[3], { remote: true }); } catch {}
      if (ok) this.pending.delete(k);
    }
  }

  onTime(m) {
    const S = this.server;
    if (!S) return;
    S.time = m.time | 0;
    S.age = m.age | 0;
    S.raining = !!m.raining;
  }

  tick() {
    if (!this.session || this.session.closed) return;
    const S = this.server;
    if (!S || !S.pos) return;
    const p = S.pos;
    this.session.sendMove({
      name: flattered(this.game.username) || 'Guest',
      x: p.x, y: p.y, z: p.z, yaw: p.yaw || 0, pitch: p.pitch || 0,
      held: heldId(this.game), onGround: !!p.onGround,
    });
  }

  _teardown(reason) {
    if (this._closing) return;
    this._closing = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    for (const t of [this.invTimer, this.shotTimer]) { if (t) clearInterval(t); }
    this.invTimer = null; this.shotTimer = null;
    try { this.session && this.session.close(reason || 'left'); } catch {}
    if (this.game) {
      if (this.game.lanGuest === this) this.game.lanGuest = null;
      const relay = this.game.lanRelayGuest;
      if (relay) {
        this.game.lanRelayGuest = null;
        try { if (!relay.closed) relay.close(); } catch {}
      }
    }
  }

  onPeerGone(reason) {
    if (this._closing) return;
    // do not leave the guest in a frozen world on a dead link: close the
    // session and go back to the join screen
    this._teardown('link closed');
    const S = this.server;
    if (S) { try { S.chat('§cDisconnected from the host' + (reason ? ': ' + reason : '')); } catch {} }
    try { this.game.disconnect('Disconnected from the host' + (reason ? ': ' + reason : '')); } catch {}
  }

  close() {
    this._teardown('left');
  }
}

function plain(text) {
  return String(text || '').replace(/§./g, '');
}

function heldEnch(game, server) {
  try {
    const inv = game.inventory;
    const slot = 36 + (game.heldSlot | 0);
    const st = inv && (inv.getStack ? inv.getStack(slot) : (inv.slots && inv.slots[slot]));
    if (!st || !st.id) return null;
    const S = server || game.localServer;
    if (S && typeof S.anvilEnchPairs === 'function') {
      const m = new Map();
      for (const [id, lv] of S.anvilEnchPairs(st)) m.set(id | 0, lv | 0);
      return m.size ? m : null;
    }
    return null;
  } catch { return null; }
}

function heldId(game) {
  try {
    const inv = game.inventory;
    const slot = 36 + (game.heldSlot | 0);
    const st = inv && (inv.getStack ? inv.getStack(slot) : (inv.slots && inv.slots[slot]));
    return st && (st.id | 0) ? (st.id | 0) : 0;
  } catch { return 0; }
}
