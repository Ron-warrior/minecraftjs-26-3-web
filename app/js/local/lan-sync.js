// World sync between two players in one world.
//
// The host owns the world: it ticks mobs, decides damage, owns item drops and
// keeps the guest's saved profile. The guest owns its own inventory, health and
// its own arrows (they fly on its terrain and are mirrored to the host, which
// is where they can hit a mob or the host player). Every call is guarded: a
// sync failure must never break single-player.
import { emitModEvent } from '../modules/shared.js';
import { T, SOUND_CATEGORIES, WORLD_SOUND_EFFECTS, BLOCK_ACTION_BLOCK_IDS } from '../net/lan-proto.js';

const SOUND_CATEGORY_SET = new Set(SOUND_CATEGORIES);
const SOUND_NAME_RE = /^(?:minecraft:)?[a-z0-9_.-]+$/;
const WORLD_EVENT_SET = new Set(WORLD_SOUND_EFFECTS);
const BLOCK_ACTION_SET = new Set(BLOCK_ACTION_BLOCK_IDS);
const inWorldBounds = (x, y, z) =>
  Math.abs(x) <= 30000000 && Math.abs(y) <= 100000 && Math.abs(z) <= 30000000;
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);
const validLoc = (loc) => {
  if (!loc || typeof loc !== 'object') return null;
  const x = Number(loc.x), y = Number(loc.y), z = Number(loc.z);
  if (![x, y, z].every(Number.isFinite) || !inWorldBounds(x, y, z)) return null;
  return { x, y, z };
};
const validExplosionRecords = (records, max = 4096) => {
  if (!Array.isArray(records)) return [];
  const out = [];
  for (const rec of records.slice(0, max)) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) continue;
    const x = Number(rec.x), y = Number(rec.y), z = Number(rec.z);
    if (![x, y, z].every(Number.isInteger) || !inWorldBounds(x, y, z)) continue;
    if (Math.abs(x) > 512 || Math.abs(y) > 512 || Math.abs(z) > 512) continue;
    out.push({ x: x | 0, y: y | 0, z: z | 0 });
  }
  return out;
};

const GUEST_MOB_BASE = -30000;
const NIL_UUID = '00000000-0000-0000-0000-000000000000';
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function dist2(ax, ay, az, bx, by, bz) {
  const dx = ax - bx, dy = ay - by, dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}
const r = (n) => Math.round((Number(n) || 0) * 100) / 100;
const plainItem = (it) => (it ? { id: it.id | 0, count: it.count | 0, damage: it.damage | 0, nbt: it.nbt || null } : null);

// ---- melee damage ---------------------------------------------------------
// Vanilla 1.8 attack damage by sword material, then the enchantment bonus is
// added and the total floored once (Sharpness 0.5*L+0.5, Smite and Bane of
// Arthropods 2.5*L against their own kind of mob).
const UNDEAD = new Set([50, 51, 54, 55, 57, 58, 61, 62, 63, 67, 68, 69, 78, 80]);
const ARTHROPOD = new Set([52, 59, 60, 65, 68, 90]);

export function meleeDamage(itemId, ench, mobType) {
  let base = 1;
  switch (itemId | 0) {
    case 268: base = 4; break; // wood
    case 272: base = 5; break; // stone
    case 267: base = 6; break; // iron
    case 283: base = 4; break; // gold
    case 276: base = 7; break; // diamond
    default: base = 1;
  }
  let bonus = 0;
  if (ench) {
    const get = (id) => Number(ench.get ? ench.get(id) : ench[id]) || 0;
    const sharp = get(16), smite = get(17), bane = get(18);
    if (sharp) bonus += 0.5 * sharp + 0.5;
    if (smite && mobType !== undefined && mobType !== null && UNDEAD.has(mobType | 0)) bonus += 2.5 * smite;
    if (bane && mobType !== undefined && mobType !== null && ARTHROPOD.has(mobType | 0)) bonus += 2.5 * bane;
  }
  return Math.max(0, Math.floor(base + bonus));
}

// ---- host ----------------------------------------------------------------

// ---- sounds ---------------------------------------------------------------
// Sound packets stay on the server rule path; the host forwards every
// named_sound_effect it sends to the LAN guest so remote players hear the
// same event at the same place and time.
export function soundPacketFromServer(p) {
  if (!p || p.name !== 'named_sound_effect' || typeof p.soundName !== 'string') return null;
  const soundName = p.soundName.trim();
  if (!soundName || soundName.length > 128 || !SOUND_NAME_RE.test(soundName)) return null;
  const x = Number(p.x), y = Number(p.y), z = Number(p.z);
  if (![x, y, z].every(Number.isFinite)) return null;
  if (Math.abs(x) > 30000000 || Math.abs(y) > 100000 || Math.abs(z) > 30000000) return null;
  let volume = Number(p.volume);
  if (!Number.isFinite(volume)) volume = 1;
  volume = Math.max(0, Math.min(100000, volume));
  let pitch = Number(p.pitch);
  if (!Number.isFinite(pitch)) pitch = 1;
  pitch = Math.max(0.01, Math.min(8, pitch));
  const msg = { t: T.SOUND, soundName, x, y, z, volume, pitch };
  if (typeof p.category === 'string' && SOUND_CATEGORY_SET.has(p.category)) msg.category = p.category;
  else if (p.category === undefined) {
    // no category supplied: the guest SoundManager resolves it from the event
  }
  if (Number.isFinite(p.range) && p.range > 0 && p.range <= 1000000) msg.range = p.range;
  if (Number.isFinite(p.entityId) && Number.isInteger(p.entityId)) msg.entityId = p.entityId | 0;
  return msg;
}

// Explosion packet: the guest hears the blast (client on_explosion calls
// playExplosion) and sees the same crater. Coordinates, power, motion and the
// block-offset record list are validated and capped before they cross the wire.
export function explosionPacketFromServer(p) {
  if (!p || p.name !== 'explosion') return null;
  const x = Number(p.x), y = Number(p.y), z = Number(p.z);
  if (![x, y, z].every(Number.isFinite) || !inWorldBounds(x, y, z)) return null;
  const radius = Number(p.radius);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100) return null;
  const mx = Number.isFinite(Number(p.motionX)) ? Number(p.motionX) : 0;
  const my = Number.isFinite(Number(p.motionY)) ? Number(p.motionY) : 0;
  const mz = Number.isFinite(Number(p.motionZ)) ? Number(p.motionZ) : 0;
  if (Math.abs(mx) > 1000 || Math.abs(my) > 1000 || Math.abs(mz) > 1000) return null;
  const records = validExplosionRecords(p.records);
  if (Array.isArray(p.records) && p.records.length > 4096) records.length = 4096;
  return { t: T.EXPLOSION, x, y, z, radius, motionX: mx, motionY: my, motionZ: mz, records };
}

// Sound-carrying world_event packet (jukebox 1005, zombie doors 1010/1012,
// piston/anvil/etc. events handled by SoundManager.onWorldEvent).
export function worldEventPacketFromServer(p) {
  if (!p || p.name !== 'world_event') return null;
  if (!isInt(p.effectId) || !WORLD_EVENT_SET.has(p.effectId)) return null;
  const location = validLoc(p.location);
  if (!location) return null;
  const data = p.data === undefined ? 0 : Number(p.data);
  if (!isInt(data) || Math.abs(data) > 0x7fffffff) return null;
  return { t: T.WORLD_EVENT, effectId: p.effectId, location, data: data | 0, global: !!p.global };
}

// block_action sound packet (piston extend/contract, note block play).
export function blockActionPacketFromServer(p) {
  if (!p || p.name !== 'block_action') return null;
  const location = validLoc(p.location);
  if (!location) return null;
  if (!isInt(p.blockId) || !BLOCK_ACTION_SET.has(p.blockId)) return null;
  if (!isInt(p.byte1) || p.byte1 < 0 || p.byte1 > 255) return null;
  if (!isInt(p.byte2) || p.byte2 < 0 || p.byte2 > 255) return null;
  return { t: T.BLOCK_ACTION, location, byte1: p.byte1, byte2: p.byte2, blockId: p.blockId };
}

export function soundCarrierFromServer(p) {
  if (!p || typeof p !== 'object') return null;
  if (p.name === 'named_sound_effect') return soundPacketFromServer(p);
  if (p.name === 'explosion') return explosionPacketFromServer(p);
  if (p.name === 'world_event') return worldEventPacketFromServer(p);
  if (p.name === 'block_action') return blockActionPacketFromServer(p);
  return null;
}

function forwardHostSound(session, msg) {
  if (!session || session.closed || !msg) return false;
  try {
    if (typeof session.broadcastLanEvent === 'function') return session.broadcastLanEvent(msg);
    if (msg.t === T.SOUND && typeof session.broadcastSound === 'function') return session.broadcastSound(msg);
    if (msg.t === T.EXPLOSION && typeof session.broadcastExplosion === 'function') return session.broadcastExplosion(msg);
    if (msg.t === T.WORLD_EVENT && typeof session.broadcastWorldEvent === 'function') return session.broadcastWorldEvent(msg);
    if (msg.t === T.BLOCK_ACTION && typeof session.broadcastBlockAction === 'function') return session.broadcastBlockAction(msg);
  } catch {}
  return false;
}

export function installHostSoundForwarding(bridge) {
  const S = bridge && bridge.server;
  if (!S || typeof S.send !== 'function') return false;
  if (!S._lanOrigSend) {
    const orig = S.send;
    S._lanOrigSend = orig;
    S.send = function (p) {
      const result = orig.call(this, p);
      if (p && (p.name === 'named_sound_effect' || p.name === 'explosion' ||
          p.name === 'world_event' || p.name === 'block_action')) {
        const b = this._lanSoundBridge;
        const session = b && b.session;
        if (session && !session.closed) {
          const msg = soundCarrierFromServer(p);
          if (msg) forwardHostSound(session, msg);
        }
      }
      return result;
    };
  }
  S._lanSoundBridge = bridge;
  return true;
}

export function uninstallHostSoundForwarding(server, bridge) {
  const S = server;
  if (!S || !S._lanOrigSend) return false;
  if (bridge && S._lanSoundBridge && S._lanSoundBridge !== bridge) return false;
  S.send = S._lanOrigSend;
  delete S._lanOrigSend;
  delete S._lanSoundBridge;
  return true;
}

// Guest packet for one host sound. Host mob ids are remapped to the guest's
// client entity ids; an unknown host id is dropped so the voice stays at the
// sent position instead of following an unrelated local entity.
export function guestSoundPacket(m) {
  if (!m || typeof m.soundName !== 'string') return null;
  const pkt = {
    name: 'named_sound_effect', soundName: m.soundName,
    x: Number(m.x) || 0, y: Number(m.y) || 0, z: Number(m.z) || 0,
    volume: Number.isFinite(Number(m.volume)) ? Number(m.volume) : 1,
    pitch: Number.isFinite(Number(m.pitch)) ? Number(m.pitch) : 1,
  };
  if (typeof m.category === 'string' && m.category) pkt.category = m.category;
  if (Number.isFinite(Number(m.range)) && Number(m.range) > 0) pkt.range = Number(m.range);
  if (Number.isFinite(Number(m.entityId)) && Number.isInteger(Number(m.entityId))) {
    const mapped = MOB_EIDS.get(Number(m.entityId));
    if (mapped !== undefined) pkt.entityId = mapped;
  }
  return pkt;
}

export function guestExplosionPacket(m) {
  if (!m) return null;
  const x = Number(m.x), y = Number(m.y), z = Number(m.z);
  if (![x, y, z].every(Number.isFinite) || !inWorldBounds(x, y, z)) return null;
  const radius = Number(m.radius);
  if (!Number.isFinite(radius) || radius <= 0 || radius > 100) return null;
  const mx = Number.isFinite(Number(m.motionX)) ? Number(m.motionX) : 0;
  const my = Number.isFinite(Number(m.motionY)) ? Number(m.motionY) : 0;
  const mz = Number.isFinite(Number(m.motionZ)) ? Number(m.motionZ) : 0;
  if (Math.abs(mx) > 1000 || Math.abs(my) > 1000 || Math.abs(mz) > 1000) return null;
  const records = validExplosionRecords(m.records);
  if (Array.isArray(m.records) && m.records.length > 4096) records.length = 4096;
  return { name: 'explosion', x, y, z, radius, records, motionX: mx, motionY: my, motionZ: mz };
}

export function guestWorldEventPacket(m) {
  if (!m || !isInt(m.effectId) || !WORLD_EVENT_SET.has(m.effectId)) return null;
  const location = validLoc(m.location);
  if (!location) return null;
  const data = m.data === undefined ? 0 : Number(m.data);
  if (!isInt(data) || Math.abs(data) > 0x7fffffff) return null;
  return { name: 'world_event', effectId: m.effectId, location, data: data | 0, global: !!m.global };
}

export function guestBlockActionPacket(m) {
  if (!m) return null;
  const location = validLoc(m.location);
  if (!location) return null;
  if (!isInt(m.blockId) || !BLOCK_ACTION_SET.has(m.blockId)) return null;
  if (!isInt(m.byte1) || m.byte1 < 0 || m.byte1 > 255) return null;
  if (!isInt(m.byte2) || m.byte2 < 0 || m.byte2 > 255) return null;
  return { name: 'block_action', location, byte1: m.byte1, byte2: m.byte2, blockId: m.blockId };
}

function deliverGuestPacket(game, pkt, handlerName, soundFallback) {
  if (!game || !pkt) return false;
  try {
    if (typeof game.handlePacket === 'function') { game.handlePacket(pkt); return true; }
    if (typeof game[handlerName] === 'function') { game[handlerName](pkt); return true; }
    if (soundFallback) return !!soundFallback(game, pkt);
  } catch {}
  return false;
}

export function playGuestExplosion(bridge, m) {
  const game = bridge && bridge.game;
  const pkt = guestExplosionPacket(m);
  if (!game || !pkt) return false;
  return deliverGuestPacket(game, pkt, 'on_explosion', (g, p) => {
    if (g.sound && typeof g.sound.playExplosion === 'function') {
      g.sound.playExplosion(p.x, p.y, p.z);
      try { g.particles && g.particles.explosion && g.particles.explosion(p.x, p.y, p.z, p.radius); } catch {}
      return true;
    }
    return false;
  });
}

export function playGuestWorldEvent(bridge, m) {
  const game = bridge && bridge.game;
  const pkt = guestWorldEventPacket(m);
  if (!game || !pkt) return false;
  return deliverGuestPacket(game, pkt, 'on_world_event', (g, p) => {
    if (g.sound && typeof g.sound.onWorldEvent === 'function') {
      g.sound.onWorldEvent(p);
      return true;
    }
    return false;
  });
}

export function playGuestBlockAction(bridge, m) {
  const game = bridge && bridge.game;
  const pkt = guestBlockActionPacket(m);
  if (!game || !pkt) return false;
  return deliverGuestPacket(game, pkt, 'on_block_action', (g, p) => {
    if (g.sound && typeof g.sound.onBlockAction === 'function') {
      g.sound.onBlockAction(p);
      return true;
    }
    return false;
  });
}

export function playGuestSound(bridge, m) {
  const game = bridge && bridge.game;
  if (!game || !m) return false;
  const pkt = guestSoundPacket(m);
  if (!pkt) return false;
  try {
    if (typeof game.handlePacket === 'function') { game.handlePacket(pkt); return true; }
    if (typeof game.on_named_sound_effect === 'function') { game.on_named_sound_effect(pkt); return true; }
    const snd = game.sound;
    if (snd && typeof snd.playSound263 === 'function') {
      snd.playSound263(pkt.soundName, pkt.x, pkt.y, pkt.z, pkt.volume, pkt.pitch, {
        category: pkt.category, range: pkt.range, entityId: pkt.entityId,
      });
      return true;
    }
    if (snd && typeof snd.play === 'function') {
      snd.play(pkt.soundName, pkt.x, pkt.y, pkt.z, pkt.volume, pkt.pitch);
      return true;
    }
  } catch {}
  return false;
}

export function installHostSync(bridge) {
  const game = bridge.game;
  const S = bridge.server;
  if (!S || !bridge.session) return;
  installHostSoundForwarding(bridge);
  // the host re-arms a new session when a guest goes, so every send must look
  // at the current session, not the one that existed at install time
  const session = {
    get closed() { return !bridge.session || bridge.session.closed; },
    close: (why) => { try { bridge.session.close(why); } catch {} },
    broadcastDamage: (...a) => bridge.session && bridge.session.broadcastDamage(...a),
    broadcastMobStatus: (...a) => bridge.session && bridge.session.broadcastMobStatus(...a),
    broadcastPick: (...a) => bridge.session && bridge.session.broadcastPick(...a),
    broadcastMobs: (...a) => bridge.session && bridge.session.broadcastMobs(...a),
    broadcastShots: (...a) => bridge.session && bridge.session.broadcastShots(...a),
    broadcastItems: (...a) => bridge.session && bridge.session.broadcastItems(...a),
  };
  const w = bridge.session.world;
  bridge.guestPos = bridge.guestPos || null;
  bridge.guestProfile = bridge.guestProfile || null; // kept across a rejoin

  // a remote player id is not a UUID: the skin code hashes it as hex and a
  // throw there kills the frame loop, so guard the renderer as well
  try {
    const R = game.entityRenderer;
    if (R && typeof R.skinFor === 'function' && !R._lanGuard) {
      const orig = R.skinFor.bind(R);
      R.skinFor = (e) => { if (e && e.uuid && !isUuid(e.uuid)) e.uuid = NIL_UUID; return orig(e); };
      R._lanGuard = true;
    }
  } catch {}

  const guestNear = (x, y, z, rad) => {
    const p = bridge.guestPos;
    if (!p) return false;
    return dist2(x, y, z, p.x, p.y, p.z) <= rad * rad;
  };

  w.onGuestInv = (m) => {
    bridge.guestSeenAt = Date.now();
    bridge.guestProfile = m;
    // a guest joins the host's world once per join, not once per packet
    if (!bridge.guestJoined) {
      bridge.guestJoined = true;
      try { emitModEvent('player:join', { name: (m && (m.name || m.username)) || 'guest', entityId: -9000, lan: true }); } catch {}
    }
  };
  {
    // every guest move says the channel is alive
    const origMove = w.onGuestMove;
    w.onGuestMove = (m) => { bridge.guestSeenAt = Date.now(); return origMove ? origMove(m) : undefined; };
  }
  w.onGuestMobHit = (m) => {
    try {
      const p = bridge.guestPos || S.pos;
      S.mobs.hurt(m.id, m.dmg, p.x, p.z);
    } catch {}
  };
  w.onGuestHit = (m) => {
    try { S.damage(Math.max(0, m.damage || 0), 'player'); } catch {}
  };
  w.onGuestBoom = (m) => {
    try { S.explode(m.x, m.y, m.z, m.power); } catch {}
    try { game.particles && game.particles.explosion && game.particles.explosion(m.x, m.y, m.z); } catch {}
  };
  w.onGuestPick = (m) => { try { S.drops.delete(m.id); } catch {} };
  w.onGuestArrow = (m) => {
    // the guest's arrow flies here, where it can hit a mob or the host player
    try {
      const id = -Math.abs(m.id | 0);
      if (!id || (S.shots && S.shots.has(id))) return;
      S.shots.set(id, {
        id, x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, age: 0,
        baseDamage: m.dmg || 2, punch: 0, flame: 0, bane: 0, crit: !!m.crit,
        fromPlayer: true, owner: null, creative: false, potion: null, spectral: false,
        slow: false, item: { id: 262, count: 1, damage: 0 }, stuck: false, stuckAge: 0,
      });
    } catch {}
  };

  // a guest that stops talking is gone: a closed tab or a dropped channel
  // leaves the transport holding a dead peer, so the next guest is refused.
  // MOVE arrives about ten times a second; silence for twelve means gone.
  bridge.guestSeenAt = 0;
  bridge.guestWatch = setInterval(() => {
    try {
      if (session.closed) { clearInterval(bridge.guestWatch); bridge.guestWatch = 0; return; }
      if (!guestSilent(Date.now(), bridge.guestSeenAt)) return;
      bridge.guestSeenAt = 0;
      if (bridge.guestJoined) {
        bridge.guestJoined = false;
        try { emitModEvent('player:leave', { name: (bridge.guestProfile && (bridge.guestProfile.name || bridge.guestProfile.username)) || 'guest', entityId: -9000, lan: true }); } catch {}
      }
      // drop the peer, keep the session and the room open for the next guest
      if (bridge.session && typeof bridge.session.dropPeer === 'function') bridge.session.dropPeer('guest silent');
      else session.close('guest silent');
    } catch {}
  }, 2000);
  bridge.guestWatch.unref && bridge.guestWatch.unref();

  // the host punches the guest's player: damage goes to the guest's own server
  // so its armour, effects and death handling run where it lives
  const GUEST_EID = -9000;
  // The host's arrow can hit the guest player. The server only tests mobs and
  // arrows coming from mobs, so the guest's AABB is tested here, after the
  // arrow has moved. A spectral hit glows the guest for the host's client.
  S.lanGuestShot = (id, a) => {
    const p = bridge.guestPos;
    if (!p) return false;
    const fy0 = p.y, fy1 = p.y + 1.8;
    const ox = Math.max(0, Math.abs(a.x - p.x) - 0.3);
    const oy = a.y < fy0 ? fy0 - a.y : a.y > fy1 ? a.y - fy1 : 0;
    const oz = Math.max(0, Math.abs(a.z - p.z) - 0.3);
    if (Math.hypot(ox, oy, oz) >= 1.0) return false;
    try { S.shots.delete(id); } catch {}
    try { S.send({ name: 'entity_destroy', entityIds: [id] }); } catch {}
    try { session.broadcastDamage(Math.max(0, a.baseDamage || 2), 'player'); } catch {}
    try { bridge.guestSeenAt = Date.now(); } catch {}
    if (a.spectral) {
      try { S.send({ name: 'entity_effect', entityId: GUEST_EID, effectId: 24, amplifier: 0, duration: 200, hideParticles: false }); } catch {}
    }
    return true;
  };
  if (typeof S.onUseEntity === 'function') {
    const origUse = S.onUseEntity.bind(S);
    S.onUseEntity = (p) => {
      try {
        if (p && p.mouse === 1 && p.target === GUEST_EID) {
          session.broadcastDamage(bridge.meleeDamage ? bridge.meleeDamage() : 1, 'player');
          return;
        }
      } catch {}
      return origUse(p);
    };
  }

  // ---- mob hurt / death on the guest: wrap the one damage entry point ------
  if (S.mobs && typeof S.mobs.hurt === 'function') {
    const origHurt = S.mobs.hurt.bind(S.mobs);
    S.mobs.hurt = (id, n, fx, fz) => {
      // a killing blow takes the mob out of the list inside hurt(), so the
      // health before the call is what says hurt (2) or death (3)
      let before = 0;
      try { const m = S.mobs.list.get(id); before = m ? Number(m.health) || 0 : 0; } catch {}
      const res = origHurt(id, n, fx, fz);
      try {
        const m = S.mobs.list.get(id);
        const gone = !m || m.health <= 0;
        session.broadcastMobStatus(id, gone || before - (Number(n) || 0) <= 0 ? 3 : 2);
      } catch {}
      return res;
    };
  }

  // ---- item drops: the guest sees them, the nearest player takes them ------
  // runs before the host's own pickup so a nearer guest wins the item
  if (S.drops && typeof S.dropsTick === 'function') {
    const origDropsTick = S.dropsTick.bind(S);
    S.dropsTick = () => {
      try {
        if (bridge.guestPos) {
          for (const [id, d] of S.drops) {
            const dh = dist2(d.x, d.y, d.z, S.pos.x, S.pos.y + 0.9, S.pos.z);
            const dg = dist2(d.x, d.y, d.z, bridge.guestPos.x, bridge.guestPos.y + 0.9, bridge.guestPos.z);
            if (dg > 2.25 || dg >= dh || d.age < 10) continue;
            S.drops.delete(id);
            session.broadcastPick(id, d.item);
          }
        }
      } catch {}
      return origDropsTick();
    };
  }

  const send = () => {
    if (session.closed || !S.mobs) return;
    try {
      const p = bridge.guestPos || S.pos;
      const list = [];
      for (const m of S.mobs.list.values()) {
        if (!m || m.health <= 0) continue;
        if (dist2(m.x, m.y, m.z, p.x, p.y, p.z) > 48 * 48) continue;
        list.push([m.id | 0, m.type | 0, r(m.x), r(m.y), r(m.z), r(m.yaw || 0), r(m.health)]);
      }
      session.broadcastMobs(list);
      // arrows in flight or stuck near the guest
      const shots = [];
      for (const [id, a] of S.shots || []) {
        if (!a) continue;
        if (dist2(a.x, a.y, a.z, p.x, p.y, p.z) > 48 * 48 && !a.stuck) continue;
        shots.push([id | 0, r(a.x), r(a.y), r(a.z), a.stuck ? 1 : 0]);
      }
      session.broadcastShots(shots);
      // item drops on the ground
      const items = [];
      for (const [id, d] of S.drops || []) {
        if (!d || !d.item) continue;
        if (dist2(d.x, d.y, d.z, p.x, p.y, p.z) > 48 * 48) continue;
        items.push([id | 0, d.item.id | 0, d.item.count | 0, d.item.damage | 0, r(d.x), r(d.y), r(d.z), d.item.nbt || null]);
      }
      session.broadcastItems(items);
    } catch {}
  };
  bridge.sendSnapshot = send;
  bridge.mobTimer = setInterval(send, 120);
  bridge.mobTimer.unref && bridge.mobTimer.unref();
  const raf = typeof requestAnimationFrame === 'function' ? () => { send(); bridge.mobRaf = requestAnimationFrame(raf); } : null;
  if (raf) bridge.mobRaf = requestAnimationFrame(raf);

  startHostTicker(bridge);
}

// A guest that has said nothing for longer than the limit is gone. A closed
// tab can leave a channel that never reports a close, and the host would then
// hold that dead slot and refuse the next player.
export function guestSilent(nowMs, seenAt, limit = 12000) {
  const seen = Number(seenAt) || 0;
  if (!seen) return false;
  return (Number(nowMs) || 0) - seen > (Number(limit) || 12000);
}

// Ticks the world still owes: 20 per real second, minus the ticks any source
// has already run in that time, and never more than 200 in one burst (10 s).
export function ticksOwed(elapsedMs, ranTicks) {
  const want = Math.max(0, Math.floor((Number(elapsedMs) || 0) / 50));
  return Math.max(0, Math.min(200, want - Math.max(0, Number(ranTicks) || 0)));
}

// The host tab is the server. A hidden tab stops running frames, so the world
// would freeze and both players would starve. A Worker timer keeps calling the
// game tick while the tab is hidden (workers are throttled far less than page
// timers), and whatever it still misses is replayed on the first frame back.
function startHostTicker(bridge) {
  const game = bridge.game;
  const clock = () => ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now());
  // the server's own tick counter: whatever the page's throttled frames ran is
  // already in here, so the Worker only adds the ticks that are missing
  const age = () => { const S = game.localServer; return S ? (S.age | 0) : 0; };
  const mark = () => { bridge.hiddenStart = clock(); bridge.hiddenAgeStart = age(); bridge.hiddenTicks = 0; };
  const runOwed = () => {
    if (bridge.hiddenStart === undefined || bridge.hiddenStart === null) mark();
    const owed = ticksOwed(clock() - bridge.hiddenStart, age() - bridge.hiddenAgeStart);
    for (let i = 0; i < owed; i++) {
      try { game.tick(); bridge.hiddenTicks = (bridge.hiddenTicks || 0) + 1; } catch { break; }
    }
    return owed;
  };
  bridge.hiddenRunOwed = runOwed;

  if (typeof Worker === 'function' && typeof Blob === 'function' && typeof URL !== 'undefined' && URL.createObjectURL) {
    try {
      const src = 'setInterval(function(){postMessage(performance.now());},50);';
      const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
      const worker = new Worker(url);
      worker.onmessage = () => {
        if (typeof document === 'undefined' || !document.hidden) return;
        const ran = runOwed();
        // a hidden page throttles its own timers to about 1 Hz, so the
        // snapshot goes out from here while the tab is in the background
        if (ran > 0) { try { bridge.sendSnapshot && bridge.sendSnapshot(); } catch {} }
      };
      bridge.ticker = worker;
    } catch {}
  }
  if (typeof document === 'undefined' || !document.addEventListener) return;
  const onVis = () => {
    if (document.hidden) { mark(); return; }
    runOwed();
    bridge.hiddenStart = null;
    bridge.hiddenTicks = 0;
    try { bridge.sendSnapshot && bridge.sendSnapshot(); } catch {}
  };
  document.addEventListener('visibilitychange', onVis);
  bridge.onVis = onVis;
}

// ---- guest ---------------------------------------------------------------

const MOB_EIDS = new Map(); // host mob id -> client entity id
const SHOT_EIDS = new Map(); // host arrow id -> client entity id
let nextMobEid = GUEST_MOB_BASE;
let nextShotEid = -60000;

export function isRemoteTarget(game, eid) {
  if (!game || !game.entities) return false;
  for (const v of MOB_EIDS.values()) if (v === eid) return true;
  return false;
}

export function hostMobIdFor(eid) {
  for (const [id, v] of MOB_EIDS) if (v === eid) return id;
  return null;
}

export function wrapGuestAttack(bridge) {
  const S = bridge.server;
  const session = bridge.session;
  if (!S || !session) return;
  const orig = S.onUseEntity.bind(S);
  S.onUseEntity = (p) => {
    try {
      if (p && p.mouse === 1) {
        const mob = hostMobIdFor(p.target);
        if (mob !== null) {
          const m = S.mobs && S.mobs.list.get(mob);
          session.sendMobHit(mob, bridge.meleeDamage ? bridge.meleeDamage(m && m.type) : 1);
          return;
        }
        if (p.target === -9000) {
          session.sendHit('host', bridge.meleeDamage ? bridge.meleeDamage() : 1);
          return;
        }
      }
    } catch {}
    return orig(p);
  };
}

export function installGuestSync(bridge) {
  const game = bridge.game;
  const session = bridge.session;
  if (!session) return;
  const w = bridge.session.world;

  w.onMobs = (list) => { try { applyMobList(game, list); } catch {} };
  w.onSound = (m) => { try { playGuestSound(bridge, m); } catch {} };
  w.onExplosion = (m) => { try { playGuestExplosion(bridge, m); } catch {} };
  w.onWorldEvent = (m) => { try { playGuestWorldEvent(bridge, m); } catch {} };
  w.onBlockAction = (m) => { try { playGuestBlockAction(bridge, m); } catch {} };
  w.onShots = (list) => { try { applyShotList(game, list); } catch {} };
  w.onItems = (list) => { try { applyItemList(game, list); } catch {} };
  w.onMobStatus = (m) => {
    try {
      const eid = MOB_EIDS.get(m.id);
      if (eid === undefined) return;
      game.entities.onStatus({ entityId: eid, entityStatus: m.s | 0 });
    } catch {}
  };
  w.onDamage = (amount, cause) => {
    try { if (bridge.server) bridge.server.damage(amount, cause); } catch {}
  };
  w.onProfile = (p) => {
    if (!bridge.server) { bridge.pendingProfile = p; return; }
    try { applyProfile(bridge.server, game, p); } catch {}
  };
  w.onBoom = (m) => {
    // the host already decided the blast: do the same crater, knockback and
    // falloff here so both screens agree
    try { bridge.server && bridge.server.explode(m.x, m.y, m.z, m.power); } catch {}
    try { game.particles && game.particles.explosion && game.particles.explosion(m.x, m.y, m.z); } catch {}
  };
  w.onPick = (id, item) => {
    try { removeClientItem(game, id); } catch {}
    try {
      const S = bridge.server;
      if (!S || !item || !item.id) return;
      S.addToPlayer({ id: item.id | 0, count: Math.max(1, item.count | 0), damage: item.damage | 0, nbt: item.nbt || null });
      S.syncInventory();
    } catch {}
  };

  const sendInv = () => {
    try {
      const S = bridge.server;
      if (!S || !S.sinv) return;
      session.sendInv({
        main: S.sinv.main.map(plainItem), armor: S.sinv.armor.map(plainItem),
        hp: S.health, food: S.food, level: S.xpLevel | 0, xp: S.xp | 0,
      });
    } catch {}
  };
  bridge.sendInv = sendInv;
  bridge.invTimer = setInterval(sendInv, 2000);
  bridge.invTimer.unref && bridge.invTimer.unref();
  const t0 = setTimeout(sendInv, 500);
  t0.unref && t0.unref();

  // the guest's own held stack decides its melee damage: the client
  // inventory is empty until the guest's world syncs it, so read the server
  // inventory and the same meleeDamage() the host uses
  const heldStack = () => {
    const S = bridge.server;
    if (!S || !S.sinv || !Array.isArray(S.sinv.main)) return null;
    const slot = (bridge.game && (bridge.game.heldSlot | 0)) || 0;
    return S.sinv.main[slot] || null;
  };
  bridge.meleeDamage = (mobType) => {
    const st = heldStack();
    let ench = null;
    try {
      const S = bridge.server;
      if (st && S && typeof S.anvilEnchPairs === 'function') {
        const m = new Map();
        for (const [id, lv] of S.anvilEnchPairs(st)) m.set(id | 0, lv | 0);
        if (m.size) ench = m;
      }
    } catch {}
    return meleeDamage(st ? (st.id | 0) : 0, ench, mobType);
  };

  bridge.sentShots = new Set();
  const scan = () => {
    try {
      const S = bridge.server;
      if (!S || !S.shots || session.closed) return;
      for (const [id, a] of S.shots) {
        if (!a || a.stuck || bridge.sentShots.has(id)) continue;
        bridge.sentShots.add(id);
        session.sendArrow({ id, x: a.x, y: a.y, z: a.z, vx: a.vx, vy: a.vy, vz: a.vz, dmg: a.baseDamage, crit: a.crit });
      }
      if (bridge.sentShots.size > 200) bridge.sentShots.clear();
    } catch {}
  };
  bridge.shotTimer = setInterval(scan, 100);
  bridge.shotTimer.unref && bridge.shotTimer.unref();
}

function applyItemList(game, list) {
  if (!game || !game.entities) return;
  if (!game._lanItems) game._lanItems = new Map(); // drop id -> client eid
  const map = game._lanItems;
  const seen = new Set();
  for (const row of list) {
    const [id, itemId, count, damage, x, y, z, nbt] = row;
    if (!itemId) continue;
    seen.add(id);
    let eid = map.get(id);
    if (eid === undefined) {
      eid = 400000 + (map.size % 100000);
      map.set(id, eid);
      game.entities.spawnObject({ entityId: eid, type: 2, x, y, z, yaw: 0, pitch: 0, objectData: 0, velocity: { x: 0, y: 0, z: 0 } });
      try { game.entities.metadata({ entityId: eid, metadata: { 10: { id: itemId, count: count || 1, damage: damage | 0, nbt: nbt || null } } }); } catch {}
    } else {
      game.entities.teleport({ entityId: eid, x, y, z, yaw: 0, pitch: 0, onGround: false });
    }
  }
  for (const [id, eid] of [...map]) {
    if (seen.has(id)) continue;
    const e = game.entities.map.get(eid);
    if (e) { try { game.entityRenderer.remove(e); } catch {} game.entities.map.delete(eid); }
    map.delete(id);
  }
}

function removeClientItem(game, id) {
  try {
    const map = game._lanItems;
    const eid = map && map.get(id);
    if (eid === undefined) return;
    const e = game.entities.map.get(eid);
    if (e) { game.entityRenderer.remove(e); game.entities.map.delete(eid); }
    map.delete(id);
  } catch {}
}

function applyShotList(game, list) {
  if (!game || !game.entities) return;
  const seen = new Set();
  for (const row of list) {
    const [id, x, y, z, stuck] = row;
    seen.add(id);
    // an arrow the guest fired has a negative host id and already exists here
    let eid = SHOT_EIDS.get(id);
    if (eid === undefined) {
      if (id < 0 && game.entities.map.has(-id)) { SHOT_EIDS.set(id, -id); eid = -id; }
      else {
        eid = nextShotEid--;
        SHOT_EIDS.set(id, eid);
        game.entities.spawnObject({ entityId: eid, type: 60, x, y, z, yaw: 0, pitch: 0, objectData: 1, velocity: { x: 0, y: 0, z: 0 } });
      }
    }
    game.entities.teleport({ entityId: eid, x, y, z, yaw: 0, pitch: 0, onGround: !!stuck });
  }
  for (const [id, eid] of [...SHOT_EIDS]) {
    if (seen.has(id)) continue;
    const e = game.entities.map.get(eid);
    if (e) { try { game.entityRenderer.remove(e); } catch {} game.entities.map.delete(eid); }
    SHOT_EIDS.delete(id);
  }
}

function applyMobList(game, list) {
  if (!game || !game.entities) return;
  const seen = new Set();
  for (const row of list) {
    const [id, type, x, y, z, yaw, hp] = row;
    if (hp <= 0) continue;
    seen.add(id);
    let eid = MOB_EIDS.get(id);
    if (eid === undefined) {
      eid = nextMobEid--;
      MOB_EIDS.set(id, eid);
      game.entities.spawnMob({ entityId: eid, type, x, y, z, yaw, pitch: 0, headPitch: yaw, velocity: { x: 0, y: 0, z: 0 }, metadata: { 6: Math.max(0, Math.round(hp)) } });
    } else {
      game.entities.teleport({ entityId: eid, x, y, z, yaw, pitch: 0, onGround: true });
      const e = game.entities.map.get(eid);
      if (e) { e.health = hp; e.remote = true; }
    }
  }
  for (const [id, eid] of [...MOB_EIDS]) {
    if (seen.has(id)) continue;
    const e = game.entities.map.get(eid);
    // let a dying mob play its hurt flash and fall over first
    if (e && e.dead) {
      const at = e._lanDeadAt || (e._lanDeadAt = Date.now());
      if (Date.now() - at < 900) continue;
    }
    if (e) { try { game.entityRenderer.remove(e); } catch {} game.entities.map.delete(eid); }
    MOB_EIDS.delete(id);
  }
}

export function applyProfile(S, game, p) {
  if (!S || !S.sinv) return;
  const it = (o) => (o && o.id ? { id: o.id | 0, count: o.count | 0, damage: o.damage | 0 } : null);
  S.sinv.main = p.main.map(it);
  while (S.sinv.main.length < 36) S.sinv.main.push(null);
  S.sinv.armor = p.armor.map(it);
  while (S.sinv.armor.length < 4) S.sinv.armor.push(null);
  if (typeof p.hp === 'number') S.health = p.hp;
  if (typeof p.food === 'number') S.food = p.food;
  S.xpLevel = p.level | 0;
  S.xp = p.xp || 0;
  try { S.syncInventory(); } catch {}
  try { S.send({ name: 'update_health', health: S.health, food: S.food, foodSaturation: S.sat || 5 }); } catch {}
  try { S.send({ name: 'set_experience', experienceBar: 0, level: S.xpLevel, totalExperience: S.xp }); } catch {}
}
