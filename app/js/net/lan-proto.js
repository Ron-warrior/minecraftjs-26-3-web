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
  HELLO: 'hello',       // guest -> host: "I am here, send the world"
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
  BYE: 'bye',           // either side leaves
};

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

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
    case T.HELLO:
      return { t: m.t };
    case T.BYE:
      return { t: m.t, reason: String(m.reason || '') };
    default:
      return null;
  }
}
