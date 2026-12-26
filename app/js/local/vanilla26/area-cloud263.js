// area-cloud263.js — real 26.3 AreaEffectCloud server logic.
//
// Source: Minecraft 26.3 decompiled source
//   net/minecraft/world/entity/AreaEffectCloud.java
//   net/minecraft/world/entity/projectile/throwableitemprojectile/ThrownLingeringPotion.java
//   net/minecraft/world/item/alchemy/PotionContents.java
//   net/minecraft/world/entity/monster/Creeper.java (its cloud uses the same API)
//
// Lingering potion cloud (ThrownLingeringPotion.onHitAsPotion):
//   radius 3.0, radiusOnUse -0.5, duration 600, waitTime 10,
//   radiusPerTick = -radius / duration = -0.005, reapplicationDelay 20,
//   durationOnUse 0, potionDurationScale 0.25 (potion effect durations scale
//   to one quarter: poison 900 -> 225 ticks, oozing 3600 -> 900 ticks).
//
// AreaEffectCloud.serverTick (26.3):
//   * discard when duration != -1 and age - waitTime >= duration
//   * waiting while age < waitTime (no radius change and no effect scan)
//   * after waiting: radius += radiusPerTick each tick; discard when radius < 0.5
//   * every 5 ticks: drop expired victims, then scan living entities whose
//     bounding box overlaps the cloud box (width 2*radius, height 0.5) and
//     whose horizontal distance to the cloud centre is <= radius
//   * a new victim gets every effect scaled by potionDurationScale; instant
//     effects apply at scale 0.5; then radiusOnUse and durationOnUse apply
//     once per affected entity (discard when radius < 0.5 or duration <= 0)
//   * each victim is immune to a new application for reapplicationDelay ticks
//
// Coloured potion swirls use the real 26.3 entity_effect particle option
// (ParticleTypes.ENTITY_EFFECT id 28, ColorParticleOption colour int) in both
// DATA_PARTICLE metadata and the local world_particles packet. The packet also
// keeps offsetX/Y/Z (RGB 0..1) for the local particle renderer.
import { getEntity263ByName } from '../../world/entities263.js';
import { playSound263 } from './sounds263.js';
import { addEffect as addEffectToMap } from '../vanilla/effects.js';
import { baseEntityValues263, spawnMeta263, sendMetaDiff263 } from './other-meta263.js';
import { entityEffectParticle263 } from '../../world/particles263.js';
import { JavaRandom } from '../../util/jrandom.js';

export const AREA_CLOUD263_ID = 3;
export const AREA_CLOUD263_NAME = 'area_effect_cloud';

// Exact 26.3 AreaEffectCloud constants.
export const AREA_CLOUD_DEFAULTS263 = Object.freeze({
  radius: 3.0,
  maxRadius: 32.0,
  minimalRadius: 0.5,
  width: 6.0,
  height: 0.5,
  duration: -1,
  waitTime: 20,
  reapplicationDelay: 20,
  durationOnUse: 0,
  radiusOnUse: 0.0,
  radiusPerTick: 0.0,
  potionDurationScale: 1.0,
  timeBetweenApplications: 5,
});

// Exact 26.3 ThrownLingeringPotion cloud setup.
export const LINGERING_CLOUD263 = Object.freeze({
  radius: 3.0,
  duration: 600,
  waitTime: 10,
  reapplicationDelay: 20,
  durationOnUse: 0,
  radiusOnUse: -0.5,
  radiusPerTick: -3.0 / 600.0,
  potionDurationScale: 0.25,
});

export const DEFAULT_POTION_COLOR263 = 3694022;
export const CLOUD_BREAK_SOUND263 = 'entity.splash_potion.break';
export const CLOUD_THROW_SOUND263 = 'entity.lingering_potion.throw';

// 1.8 numeric mob type ids that are undead in 26.3: immune to poison and
// regeneration, and healed by instant damage / hurt by instant health.
export const UNDEAD_TYPES263 = Object.freeze(new Set([
  51, 54, 64, 103, 104, 110, 111, 118, 125, 143, 148, 156, 157, 158, 159,
]));

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Real 26.3 entity registry entry (falls back to the known values). */
export function cloudEntity263() {
  let e = null;
  try { e = getEntity263ByName(AREA_CLOUD263_NAME); } catch { e = null; }
  if (e) return { id: e.id, name: e.name, width: e.width, height: e.height, type: e.type };
  return { id: AREA_CLOUD263_ID, name: AREA_CLOUD263_NAME, width: 6, height: 0.5, type: 'other' };
}

export function isUndeadMob263(m) {
  if (!m) return false;
  if (typeof m.undead === 'boolean') return m.undead;
  return UNDEAD_TYPES263.has(m.type | 0);
}

// MobEffectInstance.withScaledDuration: Math.max(Mth.floor(duration * scale), 1),
// while -1 (infinite) and 0 keep their value (26.3 mapDuration).
export function withScaledDuration263(effect, scale) {
  const s = num(scale, 1);
  const raw = (effect.duration !== undefined ? effect.duration : effect.Duration) | 0;
  const dur = raw === -1 ? -1 : raw === 0 ? 0 : Math.max(1, Math.floor(raw * s));
  return { ...effect, duration: dur };
}

// Mob.canBeAffected: undead mobs ignore poison (19) and regeneration (10).
export function canBeAffected263(m, effectId, undead = isUndeadMob263(m)) {
  const id = effectId | 0;
  if (undead && (id === 19 || id === 10)) return false;
  return true;
}

function normalizeEffects(effects) {
  const out = [];
  for (const e of effects || []) {
    if (!e) continue;
    const id = (e.id !== undefined ? e.id : e.Id) | 0;
    if (!(id > 0)) continue;
    out.push({
      id,
      duration: Math.max(1, (e.duration !== undefined ? e.duration : e.Duration) | 0),
      amplifier: Math.max(0, (e.amplifier !== undefined ? e.amplifier : e.Amplifier) | 0),
      particles: e.particles !== false,
    });
  }
  return out;
}

/** Generic AreaEffectCloud record with the 26.3 entity defaults. */
export function createCloud263(opts = {}) {
  const r = clamp(num(opts.radius, num(opts.r, AREA_CLOUD_DEFAULTS263.radius)), 0, AREA_CLOUD_DEFAULTS263.maxRadius);
  const duration = opts.duration === undefined ? AREA_CLOUD_DEFAULTS263.duration : (opts.duration | 0);
  const waitTime = Math.max(0, opts.waitTime === undefined ? AREA_CLOUD_DEFAULTS263.waitTime : (opts.waitTime | 0));
  const age = Math.max(0, opts.age === undefined ? 0 : (opts.age | 0));
  const c = {
    id: null,
    eid: null,
    x: num(opts.x, 0),
    y: num(opts.y, 0),
    z: num(opts.z, 0),
    r,
    radius: r,
    age,
    duration,
    waitTime,
    reapplicationDelay: Math.max(0, opts.reapplicationDelay === undefined ? AREA_CLOUD_DEFAULTS263.reapplicationDelay : (opts.reapplicationDelay | 0)),
    durationOnUse: opts.durationOnUse === undefined ? AREA_CLOUD_DEFAULTS263.durationOnUse : (opts.durationOnUse | 0),
    radiusOnUse: num(opts.radiusOnUse, AREA_CLOUD_DEFAULTS263.radiusOnUse),
    radiusPerTick: num(opts.radiusPerTick, AREA_CLOUD_DEFAULTS263.radiusPerTick),
    potionDurationScale: num(opts.potionDurationScale, AREA_CLOUD_DEFAULTS263.potionDurationScale),
    waiting: age < waitTime,
    color: opts.color !== undefined && opts.color !== null ? (opts.color | 0) : DEFAULT_POTION_COLOR263,
    // AreaEffectCloud.setOwner: the thrower entity id, saved as Owner in 26.3.
    owner: opts.owner === undefined ? null : opts.owner,
    effects: normalizeEffects(opts.effects),
    victims: new Map(),
  };
  if (typeof opts.seed === 'number' && Number.isFinite(opts.seed)) c.randomSeed = opts.seed | 0;
  else if (typeof opts.randomSeed === 'number' && Number.isFinite(opts.randomSeed)) c.randomSeed = opts.randomSeed | 0;
  if (opts.random && typeof opts.random.nextFloat === 'function') c.rng = opts.random;
  else if (opts.rng && typeof opts.rng.nextFloat === 'function') c.rng = opts.rng;
  return c;
}

/** Exact 26.3 lingering potion cloud record (before an entity id is assigned). */
export function lingeringCloud263(x, y, z, payload = {}) {
  const effects = normalizeEffects(payload.effects);
  const c = createCloud263({
    x, y, z,
    radius: LINGERING_CLOUD263.radius,
    duration: LINGERING_CLOUD263.duration,
    waitTime: LINGERING_CLOUD263.waitTime,
    reapplicationDelay: LINGERING_CLOUD263.reapplicationDelay,
    durationOnUse: LINGERING_CLOUD263.durationOnUse,
    radiusOnUse: LINGERING_CLOUD263.radiusOnUse,
    radiusPerTick: LINGERING_CLOUD263.radiusPerTick,
    potionDurationScale: LINGERING_CLOUD263.potionDurationScale,
    color: payload.color !== undefined && payload.color !== null ? payload.color | 0 : DEFAULT_POTION_COLOR263,
    owner: payload.owner !== undefined ? payload.owner : (payload.ownerId !== undefined ? payload.ownerId : null),
    effects,
  });
  return c;
}

/** Legacy helper name: the cloud itself lasts 600 ticks in 26.3. */
export function lingeringDuration263(payload) {
  void payload;
  return LINGERING_CLOUD263.duration;
}
export const lingeringDuration = lingeringDuration263;

// Real 26.3 AreaEffectCloud metadata: Entity shared fields, DATA_RADIUS
// (FLOAT), DATA_WAITING (BOOLEAN) and DATA_PARTICLE (PARTICLE, real
// entity_effect id 28 with ColorParticleOption colour).
export function cloudMetaValues263(c) {
  return {
    ...baseEntityValues263({}),
    DATA_RADIUS: c.r,
    DATA_WAITING: !!c.waiting,
    DATA_PARTICLE: entityEffectParticle263(c.color),
  };
}

export function cloudSpawnPacket263(c) {
  const e = cloudEntity263();
  const metadata = spawnMeta263('area_effect_cloud', cloudMetaValues263(c), c);
  return {
    name: 'spawn_entity_cloud',
    entityId: c.id,
    x: c.x,
    y: c.y,
    z: c.z,
    radius: c.r,
    color: c.color | 0,
    duration: c.duration | 0,
    waitTime: c.waitTime | 0,
    reapplicationDelay: c.reapplicationDelay | 0,
    durationOnUse: c.durationOnUse | 0,
    radiusPerTick: c.radiusPerTick,
    radiusOnUse: c.radiusOnUse,
    potionDurationScale: c.potionDurationScale,
    waiting: !!c.waiting,
    name263: 'minecraft:' + e.name,
    entity263: { id: e.id, name: e.name, width: e.width, height: e.height },
    metadata,
  };
}
export const lingeringCloudPacket263 = cloudSpawnPacket263;

function send(s, pkt) {
  if (s && typeof s.send === 'function') s.send(pkt);
}

// Per-cloud RandomSource (Entity.random in 26.3). A supplied random/seed makes
// local tests deterministic; otherwise the stream is derived from the cloud id
// and position so repeated local runs are stable.
function cloudSeed263(c) {
  if (typeof c.randomSeed === 'number' && Number.isFinite(c.randomSeed)) return c.randomSeed | 0;
  const id = Number.isFinite(c.id) ? (c.id | 0) : 0;
  const x = Math.round((Number(c.x) || 0) * 8) | 0;
  const z = Math.round((Number(c.z) || 0) * 8) | 0;
  return (Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(x + 1, 0x85ebca6b) ^ Math.imul(z + 1, 0xc2b2ae35)) | 0;
}

export function cloudRandom263(c) {
  if (c.rng && typeof c.rng.nextFloat === 'function' && typeof c.rng.nextBoolean === 'function') return c.rng;
  if (c.random && typeof c.random.nextFloat === 'function' && typeof c.random.nextBoolean === 'function') return c.random;
  if (!c.rng) c.rng = new JavaRandom(cloudSeed263(c));
  return c.rng;
}

/**
 * AreaEffectCloud.clientTick particle positions (26.3): one point per particle
 * on a uniform random disc: angle = random.nextFloat() * 2pi, distance =
 * Mth.sqrt(random.nextFloat()) * radius. Waiting clouds use radius 0.2 and may
 * pick DEFAULT_PARTICLE (colour -1) after the angle/distance draws.
 */
export function cloudParticlePoints263(c, count) {
  const n = Math.max(0, count | 0);
  const rng = cloudRandom263(c);
  const waiting = !!c.waiting;
  const particleRadius = waiting ? 0.2 : num(c.r, num(c.radius, AREA_CLOUD_DEFAULTS263.radius));
  const baseParticle = entityEffectParticle263(c.color | 0);
  const defaultParticle = entityEffectParticle263(-1);
  const twoPi = Math.fround(Math.PI * 2);
  const out = [];
  for (let i = 0; i < n; i++) {
    const angle = Math.fround(rng.nextFloat() * twoPi);
    const distance = Math.fround(Math.sqrt(rng.nextFloat()) * particleRadius);
    const x = (Number(c.x) || 0) + Math.cos(angle) * distance;
    const y = Number(c.y) || 0;
    const z = (Number(c.z) || 0) + Math.sin(angle) * distance;
    let particle = baseParticle;
    if (waiting && rng.nextBoolean()) particle = defaultParticle;
    out.push({ x, y, z, particle, distance, angle });
  }
  return out;
}

// Coloured potion swirls at the cloud (real 26.3 entity_effect particle id 28).
// Each point is one local world_particles packet (the vanilla client adds one
// particle per addAlwaysVisibleParticle call; no 6-point ring clustering).
export function lingeredPuff263(s, c, count) {
  const points = cloudParticlePoints263(c, count);
  for (const pt of points) {
    const particle = pt.particle;
    send(s, {
      name: 'world_particles', particleId: particle.id, particleId263: particle.id,
      particle263: particle, particles: 1,
      x: pt.x, y: pt.y, z: pt.z,
      offsetX: 0, offsetY: 0, offsetZ: 0, particleData: 0,
      data: [], color: particle.color,
    });
  }
}

/** Create and emit a generic 26.3 AreaEffectCloud (all vanilla defaults). */
export function spawnCloud263(s, opts = {}) {
  if (!s.lingered) s.lingered = new Map();
  const c = createCloud263(opts);
  c.id = s.nextEid++;
  c.eid = c.id;
  s.lingered.set(c.id, c);
  send(s, cloudSpawnPacket263(c));
  if (opts.puff !== false) lingeredPuff263(s, c, 24);
  if (opts.sound) {
    playSound263(s, opts.sound, c.x, c.y, c.z, opts.soundVolume ?? 1, opts.soundPitch ?? 1, { entityId: c.id });
  }
  return c;
}

/** Create and emit the cloud left by a thrown lingering potion. */
export function spawnLingeringCloud263(s, x, y, z, payload = {}) {
  if (!s.lingered) s.lingered = new Map();
  const c = lingeringCloud263(x, y, z, payload);
  if (c.owner === null || c.owner === undefined) {
    if (s && s.playerEid !== undefined && s.playerEid !== null) c.owner = s.playerEid;
    else if (s && s.ownerId !== undefined && s.ownerId !== null) c.owner = s.ownerId;
    else if (s && s.player && s.player.id !== undefined && s.player.id !== null) c.owner = s.player.id;
  }
  c.id = s.nextEid++;
  c.eid = c.id;
  s.lingered.set(c.id, c);
  send(s, cloudSpawnPacket263(c));
  lingeredPuff263(s, c, 24);
  playSound263(s, CLOUD_BREAK_SOUND263, x, y, z, 1, 1, { entityId: c.id });
  return c;
}

function setCloudRadius263(s, c, radius) {
  const old = c.r;
  const next = clamp(radius, 0, AREA_CLOUD_DEFAULTS263.maxRadius);
  c.r = next;
  c.radius = next;
  // 26.3 AreaEffectCloud.setRadius writes synched DATA_RADIUS on every change.
  if (Math.abs(next - old) > 1e-9 && c.id !== null && c.id !== undefined) {
    sendMetaDiff263(s, c, 'area_effect_cloud', cloudMetaValues263(c));
  }
}

function removeCloud263(s, c) {
  if (!s.lingered) return;
  if (c.id !== null && c.id !== undefined) s.lingered.delete(c.id);
  else for (const [k, v] of [...s.lingered]) if (v === c) s.lingered.delete(k);
  c.dead = true;
  send(s, { name: 'entity_destroy', entityIds: [c.id] });
}

// 26.3 AreaEffectCloud.discard(): remove the entity, no extra particle burst.
function discardCloud263(s, c) {
  removeCloud263(s, c);
}

function boxesOverlap(ax0, ay0, az0, ax1, ay1, az1, bx0, by0, bz0, bx1, by1, bz1) {
  return ax0 < bx1 && ax1 > bx0 && ay0 < by1 && ay1 > by0 && az0 < bz1 && az1 > bz0;
}

function cloudBox(c, radius) {
  return [c.x - radius, c.y, c.z - radius, c.x + radius, c.y + AREA_CLOUD_DEFAULTS263.height, c.z + radius];
}

function mobInCloud263(m, c, radius) {
  const w = num(m.width, 0.6), h = num(m.height, 1.8);
  const hw = w / 2;
  const [bx0, by0, bz0, bx1, by1, bz1] = cloudBox(c, radius);
  if (!boxesOverlap(m.x - hw, m.y, m.z - hw, m.x + hw, m.y + h, m.z + hw, bx0, by0, bz0, bx1, by1, bz1)) return false;
  const dx = m.x - c.x, dz = m.z - c.z;
  return dx * dx + dz * dz <= radius * radius;
}

function playerInCloud263(s, c, radius) {
  if (!s.pos || !(s.health > 0)) return false;
  const px = s.pos.x, py = s.pos.y, pz = s.pos.z;
  const [bx0, by0, bz0, bx1, by1, bz1] = cloudBox(c, radius);
  if (!boxesOverlap(px - 0.3, py, pz - 0.3, px + 0.3, py + 1.8, pz + 0.3, bx0, by0, bz0, bx1, by1, bz1)) return false;
  const dx = px - c.x, dz = pz - c.z;
  return dx * dx + dz * dz <= radius * radius;
}

// InstantenousMobEffect.applyInstantenousEffect with scale 0.5 from the cloud:
// (int)(scale * amount + 0.5) where amount is 4 << amp (health) or 6 << amp
// (damage). At amplifier 0 that is 2 health or 3 damage.
function instantAmount263(effectId, amplifier) {
  const amp = Math.max(0, amplifier | 0);
  if ((effectId | 0) === 6) return Math.floor(0.5 * (4 << amp) + 0.5);
  if ((effectId | 0) === 7) return Math.floor(0.5 * (6 << amp) + 0.5);
  return 0;
}

function applyInstantToMob263(s, c, m, effectId, amplifier, undead) {
  const amount = instantAmount263(effectId, amplifier);
  if (!amount) return;
  const damages = ((effectId | 0) === 7) !== undead;
  if (damages) {
    if (s.mobs && typeof s.mobs.hurt === 'function') s.mobs.hurt(m.id, amount, c.x, c.z);
    else m.health = (m.health || 0) - amount;
  } else {
    const max = m.maxHp || m.maxHealth || 20;
    m.health = Math.min(max, (m.health || 0) + amount);
  }
}

function applyInstantToPlayer263(s, effectId, amplifier) {
  const amount = instantAmount263(effectId, amplifier);
  if (!amount) return;
  if ((effectId | 0) === 7) {
    if (typeof s.damage === 'function') s.damage(amount, 'magic');
    else s.health = (s.health || 0) - amount;
  } else if (typeof s.heal === 'function') {
    s.heal(amount);
  } else {
    s.health = Math.min(20, (s.health || 0) + amount);
  }
}

function applyEffectsToMob263(s, c, m, effects, undead) {
  for (const e of effects) {
    const id = e.id | 0;
    const amp = e.amplifier | 0;
    if (id === 6 || id === 7) { applyInstantToMob263(s, c, m, id, amp, undead); continue; }
    if (s.mobs && typeof s.mobs.addEffect === 'function') s.mobs.addEffect(m, id, e.duration, amp);
    else {
      if (!m.effects) m.effects = new Map();
      addEffectToMap(m.effects, id, e.duration, amp);
    }
  }
}

function applyEffectsToPlayer263(s, c, effects) {
  for (const e of effects) {
    const id = e.id | 0;
    const amp = e.amplifier | 0;
    if (id === 6 || id === 7) { applyInstantToPlayer263(s, id, amp); continue; }
    if (typeof s.addEffect === 'function') s.addEffect(id, e.duration, amp);
    else {
      if (!s.effects) s.effects = new Map();
      addEffectToMap(s.effects, id, e.duration, amp);
    }
  }
}

export function cloudEffects263(c) {
  const scale = c.potionDurationScale;
  return (c.effects || []).map((e) => withScaledDuration263(e, scale));
}

function tickOneCloud263(s, id, c) {
  c.age = (c.age | 0) + 1;
  if (c.duration !== -1 && c.age - c.waitTime >= c.duration) { discardCloud263(s, c); return; }
  const shouldWait = c.age < c.waitTime;
  c.waiting = shouldWait;
  sendMetaDiff263(s, c, 'area_effect_cloud', cloudMetaValues263(c));
  if (shouldWait) {
    // clientTick: `if (!isWaiting || random.nextBoolean())` then 2 particles
    // at radius 0.2; draw from the same cloud RandomSource.
    if (cloudRandom263(c).nextBoolean()) lingeredPuff263(s, c, 2);
    return;
  }
  let radius = c.r;
  if (c.radiusPerTick) {
    radius += c.radiusPerTick;
    if (radius < AREA_CLOUD_DEFAULTS263.minimalRadius) { discardCloud263(s, c); return; }
    setCloudRadius263(s, c, radius);
  }
  if (c.age % AREA_CLOUD_DEFAULTS263.timeBetweenApplications === 0) {
    if (!c.victims) c.victims = new Map();
    for (const [k, until] of [...c.victims]) if (c.age >= until) c.victims.delete(k);
    if (!c.effects || !c.effects.length) {
      c.victims.clear();
    } else {
      const all = cloudEffects263(c);
      const targets = [];
      if (s.mobs && s.mobs.list) {
        for (const m of s.mobs.list.values()) {
          if (m && m.health > 0 && !m.dead) targets.push({ kind: 'mob', m });
        }
      }
      if (s.health > 0 && s.pos) targets.push({ kind: 'player' });
      for (const t of targets) {
        const key = t.kind === 'player' ? 'player' : t.m;
        if (c.victims.has(key)) continue;
        if (t.kind === 'player') { if (!playerInCloud263(s, c, radius)) continue; }
        else if (!mobInCloud263(t.m, c, radius)) continue;
        const undead = t.kind === 'mob' && isUndeadMob263(t.m);
        const applicable = t.kind === 'player' ? all : all.filter((e) => canBeAffected263(t.m, e.id, undead));
        if (!applicable.length) continue;
        c.victims.set(key, c.age + c.reapplicationDelay);
        if (t.kind === 'player') applyEffectsToPlayer263(s, c, applicable);
        else applyEffectsToMob263(s, c, t.m, applicable, undead);
        if (c.radiusOnUse) {
          radius += c.radiusOnUse;
          if (radius < AREA_CLOUD_DEFAULTS263.minimalRadius) { discardCloud263(s, c); return; }
          setCloudRadius263(s, c, radius);
        }
        if (c.durationOnUse && c.duration !== -1) {
          c.duration += c.durationOnUse;
          if (c.duration <= 0) { discardCloud263(s, c); return; }
        }
      }
    }
  }
  // clientTick non-waiting: Mth.ceil(pi * radius^2) particles over the disc,
  // with no local cap (26.3 has none; radius <= 32 bounds it naturally).
  const count = Math.max(0, Math.ceil(Math.PI * c.r * c.r));
  if (count > 0) lingeredPuff263(s, c, count);
  if (c.age % 20 === 0) {
    send(s, { name: 'entity_teleport', entityId: c.id, x: c.x, y: c.y, z: c.z, yaw: 0, pitch: 0, onGround: false });
  }
  void id;
}

/** Tick every cloud in s.lingered (26.3 AreaEffectCloud.serverTick). */
export function lingeredTick263(s) {
  if (!s || !s.lingered || !s.lingered.size) return;
  for (const [id, c] of [...s.lingered]) {
    if (!s.lingered.has(id)) continue;
    tickOneCloud263(s, id, c);
  }
}

// ---- save persistence (AreaEffectCloud.addAdditionalSaveData) -------------
export function packClouds263(s) {
  const out = [];
  for (const c of (s.lingered ? s.lingered.values() : [])) {
    out.push({
      x: c.x, y: c.y, z: c.z,
      r: c.r, age: c.age | 0, duration: c.duration | 0, waitTime: c.waitTime | 0,
      reapplicationDelay: c.reapplicationDelay | 0, durationOnUse: c.durationOnUse | 0,
      radiusOnUse: c.radiusOnUse, radiusPerTick: c.radiusPerTick,
      potionDurationScale: c.potionDurationScale,
      waiting: !!c.waiting, color: c.color | 0,
      owner: c.owner === undefined ? null : c.owner,
      effects: (c.effects || []).map((e) => ({ ...e })),
    });
  }
  return out;
}

export function loadClouds263(s, arr) {
  if (!s.lingered) s.lingered = new Map();
  else s.lingered.clear();
  if (!Array.isArray(arr)) return s.lingered;
  let key = -1;
  for (const rec of arr) {
    if (!rec) continue;
    const c = createCloud263({
      x: rec.x, y: rec.y, z: rec.z, radius: rec.r !== undefined ? rec.r : rec.radius,
      age: rec.age, duration: rec.duration, waitTime: rec.waitTime,
      reapplicationDelay: rec.reapplicationDelay, durationOnUse: rec.durationOnUse,
      radiusOnUse: rec.radiusOnUse, radiusPerTick: rec.radiusPerTick,
      potionDurationScale: rec.potionDurationScale, color: rec.color, effects: rec.effects,
      owner: rec.owner,
    });
    c.waiting = !!rec.waiting;
    c.id = null; c.victims = new Map();
    s.lingered.set(key--, c);
  }
  return s.lingered;
}

/** Re-emit saved clouds (boot / dimension travel). Assigns ids to saved rows. */
export function spawnClouds263(s) {
  if (!s.lingered) s.lingered = new Map();
  if (!s.lingered.size) return;
  const entries = [...s.lingered.entries()];
  const out = new Map();
  for (const [key, c] of entries) {
    if (c.id === null || c.id === undefined) c.id = s.nextEid++;
    else if (c.id >= s.nextEid) s.nextEid = c.id + 1;
    c.eid = c.id;
    c.victims = c.victims || new Map();
    out.set(c.id, c);
    send(s, cloudSpawnPacket263(c));
    void key;
  }
  s.lingered = out;
}

// 26.3 AreaEffectCloud.addAdditionalSaveData field names, as plain JSON NBT.
export function cloudNbt263(c) {
  return {
    id: 'minecraft:' + AREA_CLOUD263_NAME,
    Pos: [c.x, c.y, c.z],
    Age: c.age | 0,
    Duration: c.duration | 0,
    WaitTime: c.waitTime | 0,
    ReapplicationDelay: c.reapplicationDelay | 0,
    DurationOnUse: c.durationOnUse | 0,
    RadiusOnUse: c.radiusOnUse,
    RadiusPerTick: c.radiusPerTick,
    Radius: c.r,
    ...(c.owner !== null && c.owner !== undefined ? { Owner: c.owner } : {}),
    potion_duration_scale: c.potionDurationScale,
    potion_contents: {
      custom_color: c.color | 0,
      custom_effects: (c.effects || []).map((e) => ({
        id: e.id | 0, duration: e.duration | 0, amplifier: e.amplifier | 0,
      })),
    },
  };
}

const api = {
  AREA_CLOUD263_ID, AREA_CLOUD263_NAME, AREA_CLOUD_DEFAULTS263, LINGERING_CLOUD263,
  DEFAULT_POTION_COLOR263, CLOUD_BREAK_SOUND263, CLOUD_THROW_SOUND263, UNDEAD_TYPES263,
  cloudEntity263, isUndeadMob263, withScaledDuration263, canBeAffected263,
  cloudRandom263, cloudParticlePoints263,
  createCloud263, lingeringCloud263, lingeringDuration263, lingeringDuration,
  cloudSpawnPacket263, cloudMetaValues263, lingeringCloudPacket263, lingeredPuff263,
  spawnCloud263, spawnLingeringCloud263, lingeredTick263, cloudEffects263,
  packClouds263, loadClouds263, spawnClouds263, cloudNbt263,
};
export default api;
