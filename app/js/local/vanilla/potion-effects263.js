// 26.3 potion effect actions for the new trial-chamber effects:
//   infested (31), oozing (32), weaving (33) and wind_charged (34).
//
// These effects trigger when their holder is hurt or dies. The engine keeps
// status effects in a Map (id -> { duration, amplifier }), see effects.js.
// All helpers are side-effect only and safe to call with a partial test
// server (missing mobs / blocks simply do nothing).

export const EFFECT_INFESTED = 31;
export const EFFECT_OOZING = 32;
export const EFFECT_WEAVING = 33;
export const EFFECT_WIND_CHARGED = 34;

// Legacy numeric entity types used by Mobs.spawn (see app/js/local/mobs.js).
export const SILVERFISH_TYPE = 60;
export const SLIME_TYPE = 55;

// Legacy block id 30 is cobweb in the 1.8 block table (state = id << 4 | meta).
export const COBWEB_BLOCK_STATE = 30 << 4;

function posOf(entity, fallback = {}) {
  if (!entity || typeof entity !== 'object') return fallback;
  return {
    x: Number.isFinite(entity.x) ? entity.x : 0,
    y: Number.isFinite(entity.y) ? entity.y : 0,
    z: Number.isFinite(entity.z) ? entity.z : 0,
  };
}

function ampOf(effect) {
  const a = effect && Number.isFinite(effect.amplifier) ? effect.amplifier | 0 : 0;
  return Math.max(0, a);
}

function mobsOf(server) {
  const mobs = server && server.mobs;
  if (!mobs || typeof mobs.spawn !== 'function') return null;
  return mobs;
}

function inWorld(server, x, y, z) {
  try {
    if (typeof server.yInWorld === 'function' && !server.yInWorld(y)) return false;
    if (typeof server.getBlock === 'function' && server.getBlock(Math.floor(x), Math.floor(y), Math.floor(z)) === undefined) return false;
  } catch { /* keep going: test stubs may not answer */ }
  return true;
}

// Infested: 10% chance per level (amplifier + 1) on hurt to spawn 1-2
// silverfish at the hurt entity. rng is injectable for deterministic tests.
export function applyInfestedOnHurt(server, entity, effect, rng = Math.random) {
  if (!server || !entity) return 0;
  const mobs = mobsOf(server);
  if (!mobs) return 0;
  const chance = 0.1 * (ampOf(effect) + 1);
  if (rng() >= chance) return 0;
  const p = posOf(entity);
  const count = 1 + (rng() < 0.5 ? 1 : 0); // 1 or 2 silverfish
  let spawned = 0;
  for (let i = 0; i < count; i++) {
    const ox = (i === 0 ? 0.35 : -0.35);
    const oz = (i === 0 ? 0.2 : -0.2);
    const x = p.x + ox, y = p.y, z = p.z + oz;
    if (!inWorld(server, x, y, z)) continue;
    try {
      const m = mobs.spawn(SILVERFISH_TYPE, x, y, z);
      if (m) {
        m.vx = (i === 0 ? 0.18 : -0.18);
        m.vz = (i === 0 ? 0.12 : -0.12);
        m.vy = 0.2;
        spawned++;
      }
    } catch { break; }
  }
  return spawned;
}

// Oozing: on death the holder splits into 2 small slimes.
export function applyOozingOnDeath(server, entity, effect) {
  if (!server || !entity) return 0;
  const mobs = mobsOf(server);
  if (!mobs) return 0;
  const p = posOf(entity);
  let spawned = 0;
  for (let i = 0; i < 2; i++) {
    const ox = i === 0 ? 0.35 : -0.35;
    const oz = i === 0 ? -0.25 : 0.25;
    const x = p.x + ox, y = p.y, z = p.z + oz;
    if (!inWorld(server, x, y, z)) continue;
    try {
      let m = null;
      if (typeof mobs.spawnSlime === 'function') m = mobs.spawnSlime(x, y, z, 1);
      else {
        m = mobs.spawn(SLIME_TYPE, x, y, z);
        if (m && typeof mobs.setSlimeSize === 'function') mobs.setSlimeSize(m, 1);
      }
      if (m) {
        m.vx = (i === 0 ? 0.2 : -0.2);
        m.vz = (i === 0 ? -0.15 : 0.15);
        m.vy = 0.3;
        spawned++;
      }
    } catch { break; }
  }
  return spawned;
}

// Deterministic cobweb pattern around the death position: four cardinal
// neighbours, four diagonals and two cells above/below. Only air is filled.
const WEAVE_OFFSETS = [
  [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
  [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1],
  [1, 0, 1], [-1, 0, -1],
];

// Weaving: on death spread cobwebs around the corpse.
export function applyWeavingOnDeath(server, entity, effect) {
  if (!server || !entity) return 0;
  if (typeof server.setBlock !== 'function' || typeof server.getBlock !== 'function') return 0;
  const p = posOf(entity);
  const bx = Math.floor(p.x), by = Math.floor(p.y), bz = Math.floor(p.z);
  let placed = 0;
  for (const [dx, dy, dz] of WEAVE_OFFSETS) {
    const x = bx + dx, y = by + dy, z = bz + dz;
    if (!inWorld(server, x, y, z)) continue;
    let cur;
    try { cur = server.getBlock(x, y, z); } catch { continue; }
    if (cur === undefined || cur === null) continue;
    const id = idOfState(cur);
    if (id !== 0) continue; // only air: never replace blocks or fluids
    try {
      const ok = server.setBlock(x, y, z, COBWEB_BLOCK_STATE, { noGravity: true, noRS: true });
      if (ok !== false) placed++;
    } catch { break; }
  }
  return placed;
}

function idOfState(state) {
  if (typeof state === 'number') return state >> 4;
  if (state && typeof state === 'object' && state.id !== undefined) return state.id | 0;
  return -1;
}

// Guard against recursive wind bursts (a wind_charged mob killed by a burst
// must not trigger another burst without bound).
let windDepth = 0;

// Wind Charged: on death release a wind burst that pushes living entities
// within 4 blocks away and upward (and hurts mobs for 1).
export function applyWindChargedOnDeath(server, entity, effect) {
  if (!server || !entity) return 0;
  if (windDepth > 2) return 0;
  windDepth++;
  try {
    const p = posOf(entity);
    const radius = 4;
    let affected = 0;
    const mobs = server.mobs;
    if (mobs && mobs.list && typeof mobs.list.values === 'function') {
      const targets = [];
      for (const m of mobs.list.values()) {
        if (!m || m.health <= 0) continue;
        if (entity.id !== undefined && m.id === entity.id) continue;
        const d = Math.hypot(m.x - p.x, m.z - p.z);
        if (d > radius) continue;
        targets.push([m, d]);
      }
      for (const [m, d] of targets) {
        const str = Math.max(0.25, 1 - d / radius);
        const dx = m.x - p.x, dz = m.z - p.z;
        const len = Math.hypot(dx, dz) || 1;
        if (typeof mobs.hurt === 'function' && m.health > 1) {
          try { mobs.hurt(m.id, 1, p.x, p.z, 0, 0, 0); } catch {}
        }
        if (!mobs.list.has(m.id)) continue; // died from the 1 damage
        m.vx += (dx / len) * 0.85 * str;
        m.vz += (dz / len) * 0.85 * str;
        m.vy = Math.max(m.vy || 0, 0.35 + 0.35 * str);
        affected++;
      }
    }
    // The local player is moved by the client; push it with a velocity packet
    // (the same way explosions do).
    if (server.pos && Number.isFinite(server.pos.x) && (server.health === undefined || server.health > 0)) {
      const px = server.pos.x, pz = server.pos.z;
      const d = Math.hypot(px - p.x, pz - p.z);
      if (d <= radius) {
        const str = Math.max(0.25, 1 - d / radius);
        const dx = px - p.x, dz = pz - p.z;
        const len = Math.hypot(dx, dz) || 1;
        if (typeof server.send === 'function') {
          try {
            server.send({
              name: 'entity_velocity', entityId: 1,
              velocity: {
                x: Math.round((dx / len) * 4000 * str),
                y: Math.round(3000 * str),
                z: Math.round((dz / len) * 4000 * str),
              },
            });
          } catch {}
        }
        affected++;
      }
    }
    return affected;
  } finally {
    windDepth = Math.max(0, windDepth - 1);
  }
}

// One death entry point: run every death-triggered effect the holder has.
// `effects` is the engine Map (or a plain object keyed by effect id).
export function applyDeathEffects(server, entity, effects) {
  const out = { slimes: 0, webs: 0, wind: 0 };
  if (!effects) return out;
  const get = (id) => (typeof effects.get === 'function' ? effects.get(id) : effects[id]);
  const oozing = get(EFFECT_OOZING);
  if (oozing) out.slimes = applyOozingOnDeath(server, entity, oozing);
  const weaving = get(EFFECT_WEAVING);
  if (weaving) out.webs = applyWeavingOnDeath(server, entity, weaving);
  const wind = get(EFFECT_WIND_CHARGED);
  if (wind) out.wind = applyWindChargedOnDeath(server, entity, wind);
  return out;
}

export default {
  EFFECT_INFESTED, EFFECT_OOZING, EFFECT_WEAVING, EFFECT_WIND_CHARGED,
  applyInfestedOnHurt, applyOozingOnDeath, applyWeavingOnDeath,
  applyWindChargedOnDeath, applyDeathEffects,
};
