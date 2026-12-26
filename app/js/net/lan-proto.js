// LAN protocol: small JSON messages over a data channel.
//
// The host is authoritative. The guest sends inputs and the host sends world
// state. Every message carries a version and a type, so a mismatched build
// fails loudly instead of misreading fields.
export const PROTO_VERSION = 1;

export const T = {
  WELCOME: 'welcome',   // host -> guest: seed, name, settings, time, weather, players
  EDITS: 'edits',       // host -> guest: the whole edit set, as [x,y,z,state] rows
  BLOCK: 'block',       // both ways: one block change
  MOVE: 'move',         // both ways: a player's position, look and held item
  PLAYERS: 'players',   // host -> guest: the player list (names, ids)
  CHAT: 'chat',         // both ways: a chat line with a name
  TIME: 'time',         // host -> guest: world time, weather
  HIT: 'hit',           // both ways: one player hits another
  HELLO: 'hello',       // guest -> host: "I am here, send the world" (id, name)
  JOIN_WAIT: 'join_wait', // host -> guest: Ask to Join, waiting for the host
  JOIN_DENY: 'join_deny', // host -> guest: the host refused the join
  MOBS: 'mobs',         // host -> guest: [id, type, x, y, z, yaw, health] rows
  MOBHIT: 'mobhit',     // guest -> host: damage one mob
  DMG: 'dmg',           // host -> guest: damage the guest's own player
  INV: 'inv',           // guest -> host: the guest's inventory, health and xp
  BOOM: 'boom',         // either way: an explosion happened here
  ITEMS: 'items',       // host -> guest: dropped items on the ground
  PICK: 'pick',         // host -> guest: you took this item
  SHOTS: 'shots',       // host -> guest: arrows in flight or stuck: [id,x,y,z,stuck]
  ARROW: 'arrow',       // guest -> host: an arrow the guest fired
  MSTAT: 'mstat',       // host -> guest: a mob was hurt (2) or died (3)
  SOUND: 'sound',       // host -> guest: one positional/entity sound event
  EXPLOSION: 'explosion', // host -> guest: an explosion happened (sound + client effects)
  WORLD_EVENT: 'world_event', // host -> guest: sound-carrying world event (jukebox, doors, ...)
  BLOCK_ACTION: 'block_action', // host -> guest: piston/note-block action sound
  BYE: 'bye',           // either side leaves
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export const SOUND_CATEGORIES = Object.freeze([
  'master', 'music', 'record', 'weather', 'block', 'hostile', 'neutral', 'player', 'ambient', 'voice',
]);
const SOUND_CATEGORY_SET = new Set(SOUND_CATEGORIES);
const SOUND_NAME_RE = /^(?:minecraft:)?[a-z0-9_.-]+$/;
// World events whose client handler plays a sound (SoundManager.onWorldEvent).
export const WORLD_SOUND_EFFECTS = Object.freeze([
  1000, 1001, 1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011,
  1012, 1013, 1014, 1015, 1016, 1017, 1018, 1020, 1021, 1022, 2001, 2002,
]);
const WORLD_SOUND_EFFECT_SET = new Set(WORLD_SOUND_EFFECTS);
// Legacy/26.3 block ids whose block_action makes a sound (pistons, note block).
export const BLOCK_ACTION_BLOCK_IDS = Object.freeze([25, 29, 33, 436]);
const BLOCK_ACTION_BLOCK_SET = new Set(BLOCK_ACTION_BLOCK_IDS);
const inWorldBounds = (x, y, z) =>
  Math.abs(x) <= 30000000 && Math.abs(y) <= 100000 && Math.abs(z) <= 30000000;
const isInt = (v) => typeof v === 'number' && Number.isInteger(v);

function validLocation(loc) {
  if (!loc || typeof loc !== 'object') return null;
  const x = loc.x, y = loc.y, z = loc.z;
  if (![x, y, z].every(isNum) || !inWorldBounds(x, y, z)) return null;
  return { x, y, z };
}

function validExplosionRecords(records, max = 4096) {
  if (!Array.isArray(records) || records.length > max) return null;
  const out = [];
  for (const rec of records) {
    if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
    const x = rec.x, y = rec.y, z = rec.z;
    if (![x, y, z].every(isInt)) return null;
    if (Math.abs(x) > 512 || Math.abs(y) > 512 || Math.abs(z) > 512) return null;
    out.push({ x, y, z });
  }
  return out;
}

export function encode(msg) {
  const m = { v: PROTO_VERSION, ...msg };
  return JSON.stringify(m);
}

export function decode(text) {
  if (typeof text !== 'string' || text.length < 2 || text.length > 8 * 1024 * 1024) return null;
  let m;
  try { m = JSON.parse(text); } catch { return null; }
  if (!m || m.v !== PROTO_VERSION || typeof m.t !== 'string') return null;
  switch (m.t) {
    case T.WELCOME:
      if (typeof m.seed !== 'string' || !isNum(m.x) || !isNum(m.y) || !isNum(m.z)) return null;
      return { t: m.t, seed: m.seed, name: String(m.name || 'World'), time: Number(m.time) || 0, age: Number(m.age) || 0, raining: !!m.raining, worldType: String(m.worldType || 'default'), generateStructures: m.generateStructures !== false, gameMode: String(m.gameMode || 'survival'), x: m.x, y: m.y, z: m.z, yaw: Number(m.yaw) || 0, pitch: Number(m.pitch) || 0, you: String(m.you || 'guest'), host: String(m.host || 'Host'), hostId: String(m.hostId || 'host') };
    case T.EDITS:
      if (!Array.isArray(m.rows)) return null;
      return { t: m.t, rows: m.rows.filter((r) => Array.isArray(r) && r.length === 4 && r.every(isNum)) };
    case T.BLOCK:
      if (![m.x, m.y, m.z, m.state].every(isNum)) return null;
      return { t: m.t, x: m.x | 0, y: m.y | 0, z: m.z | 0, state: m.state | 0 };
    case T.MOVE:
      if (![m.x, m.y, m.z].every(isNum)) return null;
      return { t: m.t, id: String(m.id || 'guest'), name: String(m.name || 'Player'), x: m.x, y: m.y, z: m.z, yaw: Number(m.yaw) || 0, pitch: Number(m.pitch) || 0, held: Number(m.held) || 0, onGround: !!m.onGround };
    case T.PLAYERS:
      if (!Array.isArray(m.list)) return null;
      return { t: m.t, list: m.list.map((p) => ({ id: String(p.id || ''), name: String(p.name || '') })).filter((p) => p.id) };
    case T.CHAT:
      if (typeof m.text !== 'string') return null;
      return { t: m.t, name: String(m.name || ''), text: m.text.slice(0, 256) };
    case T.TIME:
      if (!isNum(m.time)) return null;
      return { t: m.t, time: m.time, age: Number(m.age) || 0, raining: !!m.raining };
    case T.HIT:
      if (!isNum(m.damage)) return null;
      return { t: m.t, id: String(m.id || ''), damage: m.damage };
    case T.MOBS:
      if (!Array.isArray(m.list)) return null;
      return { t: m.t, list: m.list.filter((r) => Array.isArray(r) && r.length >= 7 && r.every(isNum)) };
    case T.MOBHIT:
      if (!isNum(m.id) || !isNum(m.dmg)) return null;
      return { t: m.t, id: m.id | 0, dmg: m.dmg };
    case T.DMG:
      if (!isNum(m.amount)) return null;
      return { t: m.t, amount: m.amount, cause: String(m.cause || 'player') };
    case T.INV:
      if (!Array.isArray(m.main) || !Array.isArray(m.armor)) return null;
      return { t: m.t, main: m.main, armor: m.armor, hp: Number(m.hp) || 20, food: Number(m.food) || 20, level: Number(m.level) | 0, xp: Number(m.xp) || 0 };
    case T.BOOM:
      if (![m.x, m.y, m.z].every(isNum)) return null;
      return { t: m.t, x: m.x, y: m.y, z: m.z, power: Number(m.power) || 4 };
    case T.ITEMS:
      if (!Array.isArray(m.list)) return null;
      return { t: m.t, list: m.list.filter((x) => Array.isArray(x) && x.length >= 7 && x.every(isNum)) };
    case T.PICK:
      if (!isNum(m.id)) return null;
      return { t: m.t, id: m.id | 0, item: m.item && isNum(m.item.id) ? { id: m.item.id | 0, count: Math.max(1, m.item.count | 0), damage: m.item.damage | 0, nbt: m.item.nbt || null } : null };
    case T.SHOTS:
      if (!Array.isArray(m.list)) return null;
      return { t: m.t, list: m.list.filter((x) => Array.isArray(x) && x.length >= 5 && x.every(isNum)) };
    case T.ARROW:
      if (![m.x, m.y, m.z, m.vx, m.vy, m.vz].every(isNum)) return null;
      return { t: m.t, id: Number(m.id) | 0, x: m.x, y: m.y, z: m.z, vx: m.vx, vy: m.vy, vz: m.vz, dmg: Number(m.dmg) || 2, crit: !!m.crit };
    case T.MSTAT:
      if (!isNum(m.id) || !isNum(m.s)) return null;
      return { t: m.t, id: m.id | 0, s: m.s | 0 };
    case T.SOUND: {
      if (typeof m.soundName !== 'string') return null;
      const soundName = m.soundName.trim();
      if (!soundName || soundName.length > 128 || !SOUND_NAME_RE.test(soundName)) return null;
      if (![m.x, m.y, m.z, m.volume, m.pitch].every(isNum)) return null;
      if (Math.abs(m.x) > 30000000 || Math.abs(m.y) > 100000 || Math.abs(m.z) > 30000000) return null;
      if (m.volume < 0 || m.volume > 100000 || m.pitch <= 0 || m.pitch > 8) return null;
      const out = { t: m.t, soundName, x: m.x, y: m.y, z: m.z, volume: m.volume, pitch: m.pitch };
      if (m.category !== undefined && m.category !== null && m.category !== '') {
        if (typeof m.category !== 'string' || !SOUND_CATEGORY_SET.has(m.category)) return null;
        out.category = m.category;
      }
      if (m.range !== undefined && m.range !== null) {
        if (!isNum(m.range) || m.range <= 0 || m.range > 1000000) return null;
        out.range = m.range;
      }
      if (m.entityId !== undefined && m.entityId !== null) {
        if (!isNum(m.entityId) || !Number.isInteger(m.entityId)) return null;
        out.entityId = m.entityId | 0;
      }
      return out;
    }
    case T.EXPLOSION: {
      if (![m.x, m.y, m.z].every(isNum) || !inWorldBounds(m.x, m.y, m.z)) return null;
      if (!isNum(m.radius) || m.radius <= 0 || m.radius > 100) return null;
      const mx = m.motionX === undefined ? 0 : m.motionX;
      const my = m.motionY === undefined ? 0 : m.motionY;
      const mz = m.motionZ === undefined ? 0 : m.motionZ;
      if (![mx, my, mz].every(isNum)) return null;
      if (Math.abs(mx) > 1000 || Math.abs(my) > 1000 || Math.abs(mz) > 1000) return null;
      const records = validExplosionRecords(m.records === undefined ? [] : m.records);
      if (!records) return null;
      return { t: m.t, x: m.x, y: m.y, z: m.z, radius: m.radius, motionX: mx, motionY: my, motionZ: mz, records };
    }
    case T.WORLD_EVENT: {
      if (!isInt(m.effectId) || !WORLD_SOUND_EFFECT_SET.has(m.effectId)) return null;
      const location = validLocation(m.location);
      if (!location) return null;
      const data = m.data === undefined ? 0 : m.data;
      if (!isInt(data) || Math.abs(data) > 0x7fffffff) return null;
      if (m.global !== undefined && typeof m.global !== 'boolean') return null;
      return { t: m.t, effectId: m.effectId, location, data: data | 0, global: !!m.global };
    }
    case T.BLOCK_ACTION: {
      const location = validLocation(m.location);
      if (!location) return null;
      if (!isInt(m.blockId) || !BLOCK_ACTION_BLOCK_SET.has(m.blockId)) return null;
      if (!isInt(m.byte1) || m.byte1 < 0 || m.byte1 > 255) return null;
      if (!isInt(m.byte2) || m.byte2 < 0 || m.byte2 > 255) return null;
      return { t: m.t, location, byte1: m.byte1, byte2: m.byte2, blockId: m.blockId };
    }
    case T.HELLO: {
      const out = { t: m.t };
      if (typeof m.id === 'string' && m.id.trim()) out.id = m.id.trim().slice(0, 64);
      if (typeof m.name === 'string' && m.name.trim()) out.name = m.name.replace(/§./g, '').trim().slice(0, 32);
      return out;
    }
    case T.JOIN_WAIT:
      return { t: m.t };
    case T.JOIN_DENY:
      return { t: m.t, reason: String(m.reason || 'The host refused the join.').slice(0, 160) };
    case T.BYE:
      return { t: m.t, reason: String(m.reason || '') };
    default:
      return null;
  }
}
