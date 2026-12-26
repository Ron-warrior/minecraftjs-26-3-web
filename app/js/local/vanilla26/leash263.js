// leash263.js — real 26.3 lead / leash-knot behaviour for mobs and boats.
//
// Source: 26.3 LeadItem.java (useOn: FENCES tag, 32x32x32 area scan for
// entities leashed to the player, existing knot or new LeashFenceKnotEntity),
// Leashable.java (LEASH_TOO_FAR_DIST 12, LEASH_ELASTIC_DIST 6, snap distance
// 12; snap drops a lead), and the 25w16a+ leash changes (boats can be leashed;
// a fence knot re-leashes every player-leashed entity in range).
//
// Leash knot entity: 26.3 registry `leash_knot` id 77, width 0.375, height
// 0.5. Holder descriptors stored on mobs/boats are plain JSON in mobs.packMob
// and cover every 26.3 holder type: player, fence knot (`{ type: 'fence', x,
// y, z }`), mob, boat, happy_ghast and generic entity holders (id/UUID).
// Leash links use the existing wire packet
//   { name: 'attach_entity', entityId: targetId, vehicleId: holderEid, leash:
//   true }  (vehicleId 0 clears it; the player holder id on the wire is 1,
//   fence knots use their entity id).

import { getEntity263ByName } from '../../world/entities263.js';
import { blockName263 } from '../../world/ids263.js';
import { baseEntityValues263, spawnMeta263 } from './other-meta263.js';
import { sendMobMeta263 } from './mob-meta263.js';
import { playSound263 as emitSound263 } from './sounds263.js';
import { mobName263 } from '../mobs.js';

export const LEASH263 = Object.freeze({
  snapDistance: 12.0,
  elasticDistance: 6.0,
  maxDistance: 16.0,
  bindRange: 32.0,
  playerHolderId: 1,
  // Real 26.3 Leashable constants (Leashable.java).
  axisSpecificElasticity: Object.freeze([0.8, 0.2, 0.8]),
  springDampening: 0.7,
  torsionalElasticity: 10.0,
  stiffness: 0.11,
  sameDirectionScale: 0.3,
});

export const LEASH_KNOT_ENTITY263 = Object.freeze({
  name: 'leash_knot', fullName: 'minecraft:leash_knot', id: 77, width: 0.375, height: 0.5,
});

// Legacy allow list kept only as a fallback when an entity has no resolvable
// 26.3 name/type. Each live mob is checked by the real 26.3 rules below.
export const LEASHABLE_LEGACY_TYPES = new Set([
  90, 91, 92, 93, 94, 95, 96, 98, 100, 101, 102, 116, 117, 118, 119,
  121, 122, 123, 124, 127, 128, 129, 130, 133, 134, 135, 137, 138, 140,
  141, 142, 148, 149, 150, 151, 153, 154, 158,
]);

// Real 26.3 Mob.canBeLeashed() = !(this instanceof Enemy). The hostile mobs
// below implement Enemy and do not override canBeLeashed(); the four explicit
// Animal/AbstractHorse/TamableAnimal overrides are handled before this set.
export const ENEMY_MOBS263 = new Set([
  'blaze', 'bogged', 'breeze', 'cave_spider', 'creaking', 'creeper', 'drowned',
  'elder_guardian', 'enderman', 'endermite', 'ender_dragon', 'evoker', 'ghast',
  'giant', 'guardian', 'husk', 'illusioner', 'magma_cube', 'parched', 'phantom',
  'piglin', 'piglin_brute', 'pillager', 'ravager', 'shulker', 'silverfish',
  'skeleton', 'slime', 'spider', 'stray', 'sulfur_cube', 'vex', 'vindicator',
  'warden', 'witch', 'wither', 'wither_skeleton', 'zoglin', 'zombie',
  'zombie_villager', 'zombified_piglin',
]);

// WaterAnimal.canBeLeashed() returns false (fish and tadpoles). Dolphin, Squid,
// GlowSquid and Axolotl override it to true; Nautilus inherits the TamableAnimal
// override; ZombieNautilus has its own override handled below.
export const WATER_ANIMAL_NO_LEASH263 = new Set(['cod', 'salmon', 'pufferfish', 'tropical_fish', 'tadpole']);
export const QUAD_LEASH_MOBS263 = new Set(['horse', 'skeleton_horse', 'zombie_horse', 'donkey', 'mule', 'camel', 'camel_husk']);
export const QUAD_LEASH_OFFSET_PARAMS263 = Object.freeze({
  default: Object.freeze([0.04, 0.52, 0.23, 0.87]),
  camel: Object.freeze([0.02, 0.48, 0.25, 0.82]),
  zombie_horse: Object.freeze([0.04, 0.41, 0.18, 0.73]),
  happy_ghast_holder: Object.freeze([-0.03125, 0.4375, 0.46875, 0.03125]),
});
export const SHARED_QUAD_ATTACHMENT_POINTS263 = Object.freeze([
  Object.freeze([-0.5, 0.5, 0.5]), Object.freeze([-0.5, 0.5, -0.5]),
  Object.freeze([0.5, 0.5, -0.5]), Object.freeze([0.5, 0.5, 0.5]),
]);

export function leashKnotEntity263() {
  const e = getEntity263ByName('leash_knot');
  if (!e) return { ...LEASH_KNOT_ENTITY263 };
  return { name: e.name, fullName: 'minecraft:' + e.name, id: e.id, width: e.width, height: e.height };
}

function bare(v) { return String(v || '').replace(/^minecraft:/, ''); }

/** Resolve a live mob's 26.3 entity name from its fields or legacy type id. */
export function mobNameOf263(m) {
  if (!m) return null;
  const direct = bare(m.name263 || m.entityName263 || m.entityName || m.mobName263 || '');
  if (direct) return direct;
  const t = m.type;
  if (typeof t === 'number' || (typeof t === 'string' && /^\d+$/.test(t))) {
    const n = mobName263(t | 0);
    if (n) return n;
  }
  return null;
}

function isTamed263(m) {
  if (!m) return false;
  if (m.tame === true || m.tamed === true || m.isTame === true) return true;
  if (typeof m.isTame === 'function') { try { return !!m.isTame(); } catch {} }
  try { return !!m.getFlag?.(2); } catch {}
  return false;
}

function isMobLike263(p, s = null) {
  if (!p || typeof p === 'object') {
    if (!p) return false;
    if (p.mob === true) return true;
    if (p.kind === 'player' || p.kind === 'boat' || p.type === 'player' || p.entityName === 'player' || p.name === 'player') return false;
    if (Number.isFinite(p.id) && s) {
      if (s.mobs?.list?.has(p.id | 0)) return true;
      if (s.boats instanceof Map && s.boats.has(p.id | 0)) return false;
    }
    if (typeof p.type === 'number' && mobName263(p.type | 0)) return true;
    if (typeof p.type === 'string' && p.type) {
      const bt = bare(p.type);
      if (bt && bt !== 'player' && bt !== 'boat' && bt !== 'leash_knot') {
        try { if (getEntity263ByName(bt)?.type === 'mob') return true; } catch {}
      }
    }
    for (const raw of [p.entityName263, p.name263, p.entityName, p.name]) {
      if (!raw) continue;
      const b = bare(raw);
      if (!b) continue;
      if (b === 'player' || b === 'boat' || b.endsWith('_boat') || b.endsWith('_raft') || b === 'leash_knot') return false;
      if (mobNameOf263(p) === b) return true;
      try { if (getEntity263ByName(b)?.type === 'mob') return true; } catch {}
      if (b === 'happy_ghast' || /^(zombie|camel|pig|sheep|cow|chicken|horse|donkey|mule|wolf|cat|llama|zombie_horse|camel_husk)$/.test(b)) return true;
    }
    if (typeof p.isMob === 'function') { try { return !!p.isMob(); } catch {} }
    if (typeof p.isMob === 'boolean') return p.isMob;
  }
  return false;
}

/**
 * Real 26.3 ZombieHorse/CamelHusk/AbstractNautilus isMobControlled():
 * getFirstPassenger() instanceof Mob. Uses the live first-passenger/rider
 * state when present, then the legacy helper fields.
 */
export function isMobControlled263(m, s = null) {
  if (!m) return false;
  if (typeof m.isMobControlled === 'function') { try { return !!m.isMobControlled(); } catch {} }
  const has = (k) => Object.prototype.hasOwnProperty.call(m, k);
  if (has('firstPassenger')) return isMobLike263(m.firstPassenger, s);
  // The live server records a mob jockey as m.rider (id) and m.riderOf on it.
  if (has('rider') && m.rider !== null && m.rider !== undefined && m.rider !== 0 && m.rider !== false) {
    if (typeof m.rider === 'number') {
      if (s && s.mobs?.list) return s.mobs.list.has(m.rider | 0);
      return m.rider > 0;
    }
    return isMobLike263(m.rider, s);
  }
  if (s && s.mobs?.list && Number.isFinite(m.id)) {
    for (const p of s.mobs.list.values()) {
      if (p && p.riderOf === m.id && isMobLike263(p, s)) return true;
    }
  }
  const ps = [];
  for (const k of ['passenger', 'controllingPassenger', 'controller']) {
    if (m[k]) ps.push(m[k]);
  }
  if (Array.isArray(m.passengers)) ps.push(...m.passengers);
  if (Array.isArray(m.riders)) ps.push(...m.riders);
  if (ps.some((p) => isMobLike263(p, s))) return true;
  if (typeof m.mobControlled === 'boolean') return m.mobControlled;
  return false;
}

function isAngry263(m) {
  if (!m) return false;
  if (m.angry === true || m.isAngry === true) return true;
  try { if (typeof m.isAngry === 'function' && m.isAngry()) return true; } catch {}
  return (m.anger | 0) > 0 || (m.angerTime | 0) > 0;
}

// Real 26.3 brain memory lookup: ANGRY_AT (UUID with expiry) or ATTACK_TARGET.
function brainHasMemory263(m, name) {
  if (!m) return false;
  const keys = name === 'ANGRY_AT' ? ['ANGRY_AT', 'angry_at', 'angryAt'] : ['ATTACK_TARGET', 'attack_target', 'attackTarget'];
  const present = (v) => v !== undefined && v !== null && v !== false;
  if (m.brain) {
    const b = m.brain;
    if (typeof b.hasMemoryValue === 'function') {
      for (const k of keys) { try { if (b.hasMemoryValue(k)) return true; } catch {} }
    }
    const mem = b.memories || b.memory || b;
    if (mem instanceof Map) {
      for (const k of keys) {
        if (!mem.has(k)) continue;
        const v = mem.get(k);
        if (present(v)) return true;
      }
    } else if (mem && typeof mem === 'object') {
      for (const k of keys) {
        if (!Object.prototype.hasOwnProperty.call(mem, k)) continue;
        const v = mem[k];
        if (v && typeof v === 'object' && !Array.isArray(v) && (v.expiresAt !== undefined || v.expiry !== undefined || v.expiresIn !== undefined)) {
          const exp = v.expiresAt ?? v.expiry ?? v.expiresIn;
          if (exp !== null && exp !== undefined && Number.isFinite(exp) && Number.isFinite(m.tickCount) && exp <= m.tickCount) continue;
          if (v.value === null || v.value === undefined) continue;
        }
        if (present(v)) return true;
      }
    }
  }
  if (m.memories instanceof Map || (m.memories && typeof m.memories === 'object')) {
    const mem = m.memories;
    if (mem instanceof Map) {
      for (const k of keys) if (present(mem.get(k))) return true;
    } else {
      for (const k of keys) if (present(mem[k])) return true;
    }
  }
  return false;
}

function hasBrainData263(m) {
  return !!(m && (m.brain || (m.memories && typeof m.memories === 'object')));
}

/**
 * Real 26.3 AbstractNautilus.isAggravated(): brain has ANGRY_AT or
 * ATTACK_TARGET memory. When no brain memory store exists on the live mob,
 * fall back to the server's target/anger fields that drive that memory.
 */
export function isAggravated263(m) {
  if (!m) return false;
  if (hasBrainData263(m)) return brainHasMemory263(m, 'ANGRY_AT') || brainHasMemory263(m, 'ATTACK_TARGET');
  if (m.aggravated === true || m.angry === true) return true;
  if ((m.anger | 0) > 0 || (m.angerTime | 0) > 0) return true;
  if (m.angryAt !== undefined && m.angryAt !== null && m.angryAt !== 0 && m.angryAt !== false) return true;
  if (m.ANGER_AT !== undefined && m.ANGER_AT !== null) return true;
  if (m.attackTarget !== undefined && m.attackTarget !== null && m.attackTarget !== 0 && m.attackTarget !== false) return true;
  if (m.target && m.target !== 0) return true;
  return false;
}

/** Real 26.3 Leashable.canBeLeashed() for a live mob object. */
export function mobCanBeLeashed263(m, s = null) {
  if (!m) return false;
  if (typeof m.canBeLeashed === 'function') { try { return !!m.canBeLeashed(); } catch {} }
  if (typeof m.canBeLeashed === 'boolean') return m.canBeLeashed;
  const name = mobNameOf263(m);
  if (!name) return LEASHABLE_LEGACY_TYPES.has(m.type | 0);
  // Explicit 26.3 overrides.
  if (name === 'wolf') return !isAngry263(m);
  if (name === 'zombie_horse') return isTamed263(m) || !isMobControlled263(m, s);
  if (name === 'camel_husk') return !isMobControlled263(m, s);
  if (name === 'zombie_nautilus') return !isAggravated263(m) && !isMobControlled263(m, s);
  if (name === 'hoglin') return true;
  if (name === 'squid' || name === 'glow_squid' || name === 'axolotl' || name === 'dolphin') return true;
  if (WATER_ANIMAL_NO_LEASH263.has(name)) return false;
  return !ENEMY_MOBS263.has(name);
}

/** True when a target descriptor/entity can be leashed under 26.3 rules. */
export function canBeLeashed263(s, target) {
  if (!target) return false;
  if (target.entity && (target.kind === 'mob' || target.kind === 'boat')) {
    return target.kind === 'boat' ? true : mobCanBeLeashed263(target.entity, s);
  }
  const t = typeof target === 'object' ? (s.mobs?.list?.get(target.id | 0) || target) : null;
  if (t) {
    if (s.boats instanceof Map && s.boats.has(t.id | 0)) return true;
    return mobCanBeLeashed263(t, s);
  }
  const id = target | 0;
  if (s.mobs && s.mobs.list && s.mobs.list.has(id)) return mobCanBeLeashed263(s.mobs.list.get(id), s);
  if (s.boats instanceof Map && s.boats.has(id)) return true;
  return false;
}

/** True when the stack is a 26.3 lead (legacy id 420 or a row named lead). */
export function isLead263(stack) {
  if (!stack) return false;
  if ((stack.id | 0) === 420) return true;
  const n = bare(stack.name || stack.itemName || '');
  return n === 'lead';
}

export function leadInfo263(stack) {
  return isLead263(stack) ? { itemName: 'lead', legacyId: 420 } : null;
}

/** True when the stack is shears (legacy id 359 or a row named shears). */
export function isShears263(stack) {
  if (!stack) return false;
  if ((stack.id | 0) === 359) return true;
  return bare(stack.name || stack.itemName || '') === 'shears';
}

export function ensureLeashState263(s) {
  if (!(s.leashKnots instanceof Map)) s.leashKnots = new Map();
  return s.leashKnots;
}

export function knotKey263(x, y, z) { return `${x},${y},${z}`; }

export function fenceKnotAt263(s, x, y, z) {
  const m = ensureLeashState263(s);
  return m.get(knotKey263(x | 0, y | 0, z | 0)) || null;
}

/** Fence block check via the 26.3 block name (all 26.3 *_fence blocks). */
export function isFenceAt263(s, x, y, z) {
  let cell = 0;
  try { cell = s.getBlock(x | 0, y | 0, z | 0) | 0; } catch { return false; }
  const id = (cell >> 4) & 0xfff;
  if (!id) return false;
  const meta = cell & 15;
  let name = null;
  try { name = blockName263(id, meta); } catch {}
  if (!name) {
    try {
      const b = (s.blocks && s.blocks[id]) || (typeof s.blockRow === 'function' ? s.blockRow(id) : null);
      if (b && b.name) name = b.name;
    } catch {}
  }
  if (!name) return false;
  name = bare(name);
  return /_fence$/.test(name) && !/_fence_gate$/.test(name);
}

function leadRowId263(s) {
  try {
    if (typeof s.itemId263ForDrop === 'function') {
      const id = s.itemId263ForDrop('lead');
      if (id !== null && id !== undefined) return id | 0;
    }
  } catch {}
  return 420;
}

function leadStack263(s) {
  return { id: leadRowId263(s), count: 1, damage: 0, nbt: null };
}

function spawnLeadDrop263(s, x, y, z) {
  if (!s || typeof s.spawnDrop !== 'function') return false;
  if (s.rules && s.rules.doEntityDrops === false) return false;
  try { s.spawnDrop(x, y, z, leadStack263(s)); return true; } catch { return false; }
}

function playSound263(s, name, x, y, z, volume = 1, pitch = 1, entityId) {
  if (typeof s.send !== 'function') return null;
  return emitSound263(s, name, x, y, z, volume, pitch,
    entityId !== undefined && entityId !== null && Number.isFinite(entityId) ? { entityId } : {});
}

function mobCenter263(m) {
  return { x: m.x || 0, y: (m.y || 0) + ((m.height || 1.8) / 2), z: m.z || 0 };
}

function boatCenter263(b) {
  return { x: b.x || 0, y: (b.y || 0) + 0.28125, z: b.z || 0 };
}

function centerOfTarget263(t) {
  return t.kind === 'boat' ? boatCenter263(t.entity) : mobCenter263(t.entity);
}

function dist263(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

/** Every live mob + boat the server tracks, regardless of current leash rules. */
function allTrackedLeashTargets263(s) {
  const out = [];
  try {
    if (s.mobs && s.mobs.list) {
      for (const [id, m] of s.mobs.list) {
        if (!m || (m.health | 0) <= 0) continue;
        out.push({ kind: 'mob', id: id | 0, entity: m });
      }
    }
  } catch {}
  try {
    if (s.boats instanceof Map) {
      for (const [id, b] of s.boats) {
        if (!b) continue;
        out.push({ kind: 'boat', id: id | 0, entity: b });
      }
    }
  } catch {}
  return out;
}

function uuidEq263(a, b) {
  if (a === null || a === undefined || b === null || b === undefined) return false;
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

function isHappyGhast263(name, ent) {
  if (bare(name) === 'happy_ghast') return true;
  if (!ent) return false;
  return bare(ent.name263 || ent.entityName || ent.name || '') === 'happy_ghast' || mobNameOf263(ent) === 'happy_ghast';
}

// Resolve a holder descriptor/raw holder to the live entity on this server.
// The real 26.3 LeashData stores a block pos for a fence knot and a UUID for
// every other entity holder (mob, boat, happy ghast, player). Local saves also
// keep stable entity ids so a same-dimension restore can resolve immediately.
function resolveLiveHolderEntity263(s, holder) {
  if (!holder || !s) return null;
  if (typeof holder === 'number') {
    if ((holder | 0) === 1) return { kind: 'player', id: 1, entity: null, name: 'player' };
    const id = holder | 0;
    if (s.mobs?.list?.has(id)) return { kind: 'mob', id, entity: s.mobs.list.get(id), name: mobNameOf263(s.mobs.list.get(id)) };
    if (s.boats instanceof Map && s.boats.has(id)) return { kind: 'boat', id, entity: s.boats.get(id), name: bare(s.boats.get(id).entityName || 'boat') };
    return null;
  }
  if (typeof holder === 'string') return bare(holder) === 'player' ? { kind: 'player', id: 1, entity: null, name: 'player' } : null;
  if (typeof holder !== 'object') return null;
  if (holder.type === 'player') return { kind: 'player', id: 1, entity: null, name: 'player' };
  if (holder.type === 'fence') return null;
  if (holder.entity && typeof holder.entity === 'object') {
    const e = holder.entity;
    const kind = holder.kind === 'boat' || holder.entityKind === 'boat' ? 'boat' : 'mob';
    return { kind, id: Number.isFinite(e.id) ? e.id | 0 : (Number.isFinite(holder.id) ? holder.id | 0 : 0), entity: e, name: mobNameOf263(e) || bare(e.entityName || e.name || holder.name || '') || null };
  }
  const kindHint = holder.kind || holder.entityKind || (holder.type === 'boat' ? 'boat' : null);
  const id = Number.isFinite(holder.id) ? holder.id | 0 : (Number.isFinite(holder.entityId) ? holder.entityId | 0 : null);
  const findId = (idv) => {
    if (idv === null) return null;
    if (kindHint === 'boat') {
      if (s.boats instanceof Map && s.boats.has(idv)) return { kind: 'boat', id: idv, entity: s.boats.get(idv), name: bare(s.boats.get(idv).entityName || 'boat') };
      if (holder.type !== 'boat' && s.mobs?.list?.has(idv)) return { kind: 'mob', id: idv, entity: s.mobs.list.get(idv), name: mobNameOf263(s.mobs.list.get(idv)) };
    } else {
      if (s.mobs?.list?.has(idv)) return { kind: 'mob', id: idv, entity: s.mobs.list.get(idv), name: mobNameOf263(s.mobs.list.get(idv)) };
      if (s.boats instanceof Map && s.boats.has(idv)) return { kind: 'boat', id: idv, entity: s.boats.get(idv), name: bare(s.boats.get(idv).entityName || 'boat') };
    }
    return null;
  };
  let found = findId(id);
  if (found) return found;
  if (holder.uuid && s.mobs?.list) {
    for (const [mid, m] of s.mobs.list) {
      if (m && uuidEq263(m.uuid, holder.uuid)) return { kind: 'mob', id: mid | 0, entity: m, name: mobNameOf263(m) };
    }
  }
  if (holder.uuid && s.boats instanceof Map) {
    for (const [bid, b] of s.boats) {
      if (b && uuidEq263(b.uuid, holder.uuid)) return { kind: 'boat', id: bid | 0, entity: b, name: bare(b.entityName || 'boat') };
    }
  }
  return null;
}

/**
 * Canonical persisted holder descriptor for every 26.3 holder kind:
 *   player (UUID on the wire), fence knot {x,y,z}, or an entity holder
 *   (mob, boat, happy ghast) carrying type/kind, live id, UUID and geometry.
 * Legacy {type:'player'|'fence'} forms stay byte-identical on round trip.
 */
export function normalizeLeashHolder263(holder, s = null) {
  if (holder === null || holder === undefined) return null;
  if (typeof holder === 'number' || (typeof holder === 'string' && /^\d+$/.test(holder))) {
    const id = holder | 0;
    if (id === 1) return { type: 'player' };
    const live = resolveLiveHolderEntity263(s, id);
    if (!live) return { type: 'entity', id };
    return normalizeLeashHolder263({ type: live.kind === 'boat' ? 'boat' : (live.name === 'happy_ghast' ? 'happy_ghast' : 'mob'), kind: live.kind, id, entity: live.entity, name: live.name }, s);
  }
  if (typeof holder === 'string') {
    const b = bare(holder);
    if (!b) return null;
    if (b === 'player') return { type: 'player' };
    return { type: b === 'happy_ghast' ? 'happy_ghast' : 'mob', kind: 'mob', name: b };
  }
  if (typeof holder !== 'object') return null;
  const type = holder.type;
  if (type === 'player') {
    const out = { type: 'player' };
    if (holder.uuid !== undefined) out.uuid = holder.uuid;
    else if (s && s.playerUuid !== undefined) out.uuid = s.playerUuid;
    return out;
  }
  if (type === 'fence') {
    if (!Number.isFinite(holder.x) || !Number.isFinite(holder.y) || !Number.isFinite(holder.z)) return null;
    return { type: 'fence', x: holder.x | 0, y: holder.y | 0, z: holder.z | 0 };
  }
  const live = resolveLiveHolderEntity263(s, holder);
  const ent = live && live.entity ? live.entity : (holder.entity && typeof holder.entity === 'object' ? holder.entity : null);
  const src = ent || holder;
  let kind = live ? live.kind : (holder.kind || holder.entityKind || (type === 'boat' ? 'boat' : ((type === 'mob' || type === 'happy_ghast') ? 'mob' : 'entity')));
  const name = bare(holder.name || holder.entityName || '') || (ent ? (mobNameOf263(ent) || bare(ent.entityName || ent.name || '') || null) : null) || (type === 'happy_ghast' ? 'happy_ghast' : null);
  let outType;
  if (type === 'happy_ghast' || isHappyGhast263(name, ent)) outType = 'happy_ghast';
  else if (kind === 'boat' || type === 'boat' || type === 'entity_boat') outType = 'boat';
  else if (live || ent || type === 'mob') { if (kind !== 'boat' && kind !== 'entity') outType = 'mob'; else if (type === 'mob') outType = 'mob'; else outType = 'entity'; }
  else if (type === 'entity') outType = (holder.id !== undefined || holder.uuid !== undefined) ? 'entity' : null;
  else if (type === undefined) outType = null;
  else outType = type;
  if (!outType) return null;
  const out = { type: outType };
  if (kind) out.kind = kind;
  const id = live && Number.isFinite(live.id) && live.id ? live.id | 0
    : (Number.isFinite(holder.id) ? holder.id | 0 : (Number.isFinite(holder.entityId) ? holder.entityId | 0 : (Number.isFinite(holder.eid) ? holder.eid | 0 : null)));
  if (id !== null && id > 0) out.id = id;
  if (holder.uuid !== undefined) out.uuid = Array.isArray(holder.uuid) ? holder.uuid.slice() : holder.uuid;
  else if (ent && ent.uuid !== undefined) out.uuid = Array.isArray(ent.uuid) ? ent.uuid.slice() : ent.uuid;
  if (name) out.name = name;
  for (const k of ['x', 'y', 'z', 'width', 'height', 'yaw']) {
    const v = ent && Number.isFinite(ent[k]) ? ent[k] : holder[k];
    if (Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** Restore helper for saved holder rows (used by boat/mob load paths). */
export function restoreLeashHolder263(holder, s = null) {
  return normalizeLeashHolder263(holder, s);
}

/** Stable key for syncing leash link packets across saves/restores. */
export function leashHolderKey263(holder) {
  if (!holder) return '';
  if (typeof holder !== 'object') return String(holder);
  if (holder.type === 'player') return 'p';
  if (holder.type === 'fence') return `f${holder.x | 0},${holder.y | 0},${holder.z | 0}`;
  const id = Number.isFinite(holder.id) ? holder.id | 0 : (Number.isFinite(holder.eid) ? holder.eid | 0 : '');
  const uuid = holder.uuid !== undefined ? JSON.stringify(holder.uuid) : '';
  return `${holder.type || holder.kind || 'e'}:${holder.kind || ''}:${id}:${uuid}`;
}

/** Every leashable entity the server tracks (mobs + boats), as descriptors. */
export function leashableTargets263(s) {
  return allTrackedLeashTargets263(s).filter((t) =>
    t.kind === 'boat' || mobCanBeLeashed263(t.entity, s) || !!t.entity.leashHolder);
}

/** Find a target descriptor for a mob/boat object or id. */
export function asLeashTarget263(s, target) {
  if (!target) return null;
  if (target.entity && target.kind === 'mob') {
    return mobCanBeLeashed263(target.entity, s) && (target.entity.health | 0) > 0 ? target : null;
  }
  if (target.entity && target.kind === 'boat') return target;
  const id = typeof target === 'object' ? (target.id | 0) : (target | 0);
  if (s.mobs && s.mobs.list && s.mobs.list.has(id)) {
    const m = s.mobs.list.get(id);
    if (m && mobCanBeLeashed263(m, s) && (m.health | 0) > 0) return { kind: 'mob', id, entity: m };
  }
  if (s.boats instanceof Map && s.boats.has(id)) return { kind: 'boat', id, entity: s.boats.get(id) };
  return null;
}

/** Targets currently attached to the player. */
export function playerLeashedTargets263(s) {
  return allTrackedLeashTargets263(s).filter((t) => t.entity.leashHolder && normalizeLeashHolder263(t.entity.leashHolder, s)?.type === 'player');
}

/** Targets attached to a fence knot at x,y,z. */
export function fenceLeashedTargets263(s, x, y, z) {
  return allTrackedLeashTargets263(s).filter((t) => {
    const h = t.entity.leashHolder;
    return h && h.type === 'fence' && (h.x | 0) === (x | 0) && (h.y | 0) === (y | 0) && (h.z | 0) === (z | 0);
  });
}

function holderCenter263(s, holder) {
  if (!holder) return null;
  const h = holderDims263(s, holder);
  if (!h) return null;
  return { x: h.x, y: h.y + h.height / 2, z: h.z };
}

// Vec3.yRot(radians) from 26.3: x' = x*cos + z*sin, z' = z*cos - x*sin.
function yRot263(v, radians) {
  const c = Math.cos(radians), s = Math.sin(radians);
  return [v[0] * c + v[2] * s, v[1], v[2] * c - v[0] * s];
}

function entityDims263(t) {
  const e = t.entity;
  if (t.kind === 'boat') {
    return {
      x: e.x || 0, y: e.y || 0, z: e.z || 0,
      width: Number.isFinite(e.width) ? e.width : 1.375,
      height: Number.isFinite(e.height) ? e.height : 0.5625,
      yaw: e.yaw || 0,
    };
  }
  return {
    x: e.x || 0, y: e.y || 0, z: e.z || 0,
    width: Number.isFinite(e.width) ? e.width : 0.6,
    height: Number.isFinite(e.height) ? e.height : 1.8,
    yaw: e.yaw || 0,
  };
}

function holderDims263(s, holder) {
  if (!holder) return null;
  const n = (typeof holder === 'object' ? holder : normalizeLeashHolder263(holder, s)) || holder;
  if (n.type === 'fence') {
    return {
      // LeashFenceKnotEntity.recalculateBoundingBox: block centre X/Z, +0.375 Y.
      x: (n.x | 0) + 0.5, y: (n.y | 0) + 0.375, z: (n.z | 0) + 0.5,
      width: 0.375, height: 0.5, yaw: 0,
    };
  }
  if (n.type === 'player') {
    const p = s.pos || { x: 0, y: 0, z: 0 };
    return {
      x: p.x || 0, y: p.y || 0, z: p.z || 0,
      width: Number.isFinite(p.width) ? p.width : 0.6,
      height: Number.isFinite(p.height) ? p.height : 1.8,
      yaw: p.yaw || 0,
    };
  }
  const live = resolveLiveHolderEntity263(s, n);
  const ent = live && live.entity ? live.entity : (n.entity && typeof n.entity === 'object' ? n.entity : n);
  const isGhast = isHappyGhast263(n.name, ent) || n.type === 'happy_ghast';
  const isBoat = n.type === 'boat' || n.kind === 'boat' || (live && live.kind === 'boat');
  const dw = isGhast ? 4.0 : (isBoat ? 1.375 : 0.6);
  const dh = isGhast ? 4.0 : (isBoat ? 0.5625 : 1.8);
  if (ent || n.type === 'happy_ghast' || n.type === 'mob' || n.type === 'boat' || n.type === 'entity') {
    return {
      x: ent.x || 0, y: ent.y || 0, z: ent.z || 0,
      width: Number.isFinite(ent.width) ? ent.width : dw,
      height: Number.isFinite(ent.height) ? ent.height : dh,
      yaw: ent.yaw || 0,
    };
  }
  const p = s.pos || { x: 0, y: 0, z: 0 };
  return {
    x: p.x || 0, y: p.y || 0, z: p.z || 0,
    width: Number.isFinite(p.width) ? p.width : 0.6,
    height: Number.isFinite(p.height) ? p.height : 1.8,
    yaw: p.yaw || 0,
  };
}

/** AbstractHorse (and Camel/CamelHusk/ZombieHorse) override supportQuadLeash true. */
export function supportQuadLeash263(t) {
  if (!t) return false;
  const kind = t.kind || (t.entity ? 'mob' : 'mob');
  if (kind !== 'mob') return false;
  const m = t.entity || t;
  const name = mobNameOf263(m);
  return !!name && QUAD_LEASH_MOBS263.has(name);
}

function createQuadLeashOffsets263(width, height, params) {
  const [frontOffset, frontBack, leftRight, h] = params;
  const fo = frontOffset * width, fb = frontBack * width, lr = leftRight * width, hh = h * height;
  return [
    [-lr, hh, fb + fo], [-lr, hh, -fb + fo],
    [lr, hh, -fb + fo], [lr, hh, fb + fo],
  ];
}

export function getQuadLeashOffsets263(t) {
  const e = entityDims263(t);
  const name = mobNameOf263(t && t.entity);
  let params = QUAD_LEASH_OFFSET_PARAMS263.default;
  if (name === 'camel' || name === 'camel_husk') params = QUAD_LEASH_OFFSET_PARAMS263.camel;
  else if (name === 'zombie_horse') params = QUAD_LEASH_OFFSET_PARAMS263.zombie_horse;
  return createQuadLeashOffsets263(e.width, e.height, params);
}

/** HappyGhast overrides supportQuadLeashAsHolder true with its own offsets. */
export function supportQuadLeashAsHolder263(holder) {
  if (!holder) return false;
  if (typeof holder === 'string') return bare(holder) === 'happy_ghast';
  if (holder.type === 'happy_ghast') return true;
  if (holder.name263 && bare(holder.name263) === 'happy_ghast') return true;
  if (holder.name && bare(holder.name) === 'happy_ghast') return true;
  const ent = holder.entity || holder;
  if (ent && (holder.type === 'mob' || holder.entity)) return mobNameOf263(ent) === 'happy_ghast';
  return false;
}

function happyGhastHolderDims263(holder) {
  if (holder && holder.entity) {
    const e = holder.entity;
    return { width: Number.isFinite(e.width) ? e.width : 4.0, height: Number.isFinite(e.height) ? e.height : 4.0 };
  }
  if (holder && (Number.isFinite(holder.width) || Number.isFinite(holder.height))) {
    return { width: Number.isFinite(holder.width) ? holder.width : 4.0, height: Number.isFinite(holder.height) ? holder.height : 4.0 };
  }
  return { width: 4.0, height: 4.0 };
}

export function getQuadLeashHolderOffsets263(holder) {
  const d = happyGhastHolderDims263(holder);
  return createQuadLeashOffsets263(d.width, d.height, QUAD_LEASH_OFFSET_PARAMS263.happy_ghast_holder);
}

/** HappyGhast overrides leashSnapDistance 16 / leashElasticDistance 10. */
export function leashSnapDistance263(t) {
  const name = mobNameOf263(t && t.entity);
  return name === 'happy_ghast' ? 16.0 : LEASH263.snapDistance;
}

export function leashElasticDistance263(t) {
  const name = mobNameOf263(t && t.entity);
  return name === 'happy_ghast' ? 10.0 : LEASH263.elasticDistance;
}

function attachmentPoints263(t, holder) {
  const quad = supportQuadLeashAsHolder263(holder) && supportQuadLeash263(t);
  return {
    quad,
    scale: quad ? 0.25 : 1,
    entity: quad ? SHARED_QUAD_ATTACHMENT_POINTS263 : [[0, 0.5, 0.5]],
    leasher: quad ? SHARED_QUAD_ATTACHMENT_POINTS263 : [[0, 0.5, 0]],
  };
}

/** First real attachment pair (single point, or the first of four quad points). */
export function leashAttachmentInfo263(t, s, holder) {
  const e = entityDims263(t);
  const h = holderDims263(s, holder);
  if (!h) return null;
  const sets = attachmentPoints263(t, holder);
  const ep = sets.entity[0], hp = sets.leasher[0];
  const eVec = yRot263([ep[0] * e.width, ep[1] * e.height, ep[2] * e.width], -(e.yaw * Math.PI / 180));
  const hVec = yRot263([hp[0] * h.width, hp[1] * h.height, hp[2] * h.width], -(h.yaw * Math.PI / 180));
  return {
    entity: e,
    holder: h,
    entityVector: eVec,
    holderVector: hVec,
    entityPosition: [e.x + eVec[0], e.y + eVec[1], e.z + eVec[2]],
    holderPosition: [h.x + hVec[0], h.y + hVec[1], h.z + hVec[2]],
    quad: sets.quad,
    quadScale: sets.scale,
  };
}

/**
 * Real 26.3 Leashable.checkElasticInteractions (Leashable.java). Each
 * attachment pair beyond leashElasticDistance applies a dampened spring
 * wrench; a quad connection (supportQuadLeash && supportQuadLeashAsHolder)
 * uses the four shared quad points and scales the accumulated force and
 * torque by 0.25. Torque is computed from the unscaled displacement, force
 * same-direction scaling 0.3, axis elasticity (0.8, 0.2, 0.8), relative
 * velocity gain 0.11 and torsion 10. `holderMovement` is holder delta vector.
 */
export function applyLeashSpring263(s, target, holder, holderMovement = [0, 0, 0]) {
  const e = entityDims263(target);
  const h = holderDims263(s, holder);
  if (!h) return { applied: false, distance: 0, force: [0, 0, 0], torque: 0, delta: [0, 0, 0] };
  const sets = attachmentPoints263(target, holder);
  const slack = leashElasticDistance263(target);
  const ent = target.entity;
  const motion = [Number.isFinite(ent.vx) ? ent.vx : 0, Number.isFinite(ent.vy) ? ent.vy : 0, Number.isFinite(ent.vz) ? ent.vz : 0];
  let forceSum = [0, 0, 0], torqueSum = 0, appliedPoints = 0, firstDistance = 0;
  let firstInfo = null;
  const eYaw = -(e.yaw * Math.PI / 180), hYaw = -(h.yaw * Math.PI / 180);
  for (let i = 0; i < sets.entity.length; i++) {
    const ep = sets.entity[i], hp = sets.leasher[i];
    const eVec = yRot263([ep[0] * e.width, ep[1] * e.height, ep[2] * e.width], eYaw);
    const hVec = yRot263([hp[0] * h.width, hp[1] * h.height, hp[2] * h.width], hYaw);
    const epos = [e.x + eVec[0], e.y + eVec[1], e.z + eVec[2]];
    const hpos = [h.x + hVec[0], h.y + hVec[1], h.z + hVec[2]];
    const dx = hpos[0] - epos[0], dy = hpos[1] - epos[1], dz = hpos[2] - epos[2];
    const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (i === 0) {
      firstDistance = distance;
      firstInfo = {
        entity: e, holder: h, entityVector: eVec, holderVector: hVec,
        entityPosition: epos, holderPosition: hpos, quad: sets.quad, quadScale: sets.scale,
      };
    }
    if (distance < slack) continue;
    const inv = 1 / distance, mag = distance - slack;
    const disp = [dx * inv * mag, dy * inv * mag, dz * inv * mag];
    // Wrench.torqueFromForce uses the unscaled displacement (26.3).
    const torque = eVec[2] * disp[0] - eVec[0] * disp[2];
    if (motion[0] * disp[0] + motion[1] * disp[1] + motion[2] * disp[2] >= 0) {
      disp[0] *= LEASH263.sameDirectionScale;
      disp[1] *= LEASH263.sameDirectionScale;
      disp[2] *= LEASH263.sameDirectionScale;
    }
    forceSum[0] += disp[0]; forceSum[1] += disp[1]; forceSum[2] += disp[2];
    torqueSum += torque;
    appliedPoints++;
  }
  if (!appliedPoints) {
    return { applied: false, distance: firstDistance, force: [0, 0, 0], torque: 0, delta: [0, 0, 0], info: firstInfo, quad: sets.quad, appliedPoints: 0 };
  }
  const scale = sets.scale;
  const force = [forceSum[0] * scale, forceSum[1] * scale, forceSum[2] * scale];
  const torque = torqueSum * scale;
  const momentum = (Number.isFinite(ent.leashAngularMomentum) ? ent.leashAngularMomentum : 0)
    + LEASH263.torsionalElasticity * torque;
  ent.leashAngularMomentum = momentum;
  const rel = [holderMovement[0] - motion[0], holderMovement[1] - motion[1], holderMovement[2] - motion[2]];
  const axis = LEASH263.axisSpecificElasticity;
  const delta = [
    force[0] * axis[0] + rel[0] * LEASH263.stiffness,
    force[1] * axis[1] + rel[1] * LEASH263.stiffness,
    force[2] * axis[2] + rel[2] * LEASH263.stiffness,
  ];
  ent.vx = motion[0] + delta[0];
  ent.vy = motion[1] + delta[1];
  ent.vz = motion[2] + delta[2];
  return { applied: true, distance: firstDistance, force, torque, delta, momentum, info: firstInfo, quad: sets.quad, appliedPoints };
}

function angularFriction263(s, t) {
  const e = t.entity;
  if (t.kind === 'boat') {
    let id = 0;
    try { id = cellIdOfBlock(s, Math.floor(e.x), Math.floor(e.y), Math.floor(e.z)); } catch {}
    return (id === 8 || id === 9 || id === 279) ? 0.8 : 0.91;
  }
  if (e.onGround) return 0.6 * 0.91;
  let id = 0;
  try { id = cellIdOfBlock(s, Math.floor(e.x), Math.floor(e.y), Math.floor(e.z)); } catch {}
  if (id === 8 || id === 9 || id === 279) return 0.8;
  return 0.91;
}

function cellIdOfBlock(s, x, y, z) {
  if (!s || typeof s.getBlock !== 'function') return 0;
  return ((s.getBlock(x, y, z) | 0) >> 4) & 0xfff;
}

/** Spawn packet for a leash knot (26.3 id 77, 0.375 x 0.5). */
export function leashKnotSpawnPacket263(knot) {
  const ent = leashKnotEntity263();
  return {
    name: 'spawn_entity', entityId: knot.eid, type: 77,
    // 26.3 LeashFenceKnotEntity position: block centre X/Z, OFFSET_Y 0.375.
    x: (knot.x | 0) + 0.5, y: (knot.y | 0) + 0.375, z: (knot.z | 0) + 0.5, pitch: 0, yaw: 0, objectData: 0,
    velocity: { x: 0, y: 0, z: 0 },
    name263: 'minecraft:leash_knot',
    entity263: { id: ent.id, name: ent.name, width: ent.width, height: ent.height },
    metadata: spawnMeta263('leash_knot', baseEntityValues263({}), knot),
  };
}

export function emitLeashKnot263(s, knot, { resend = false } = {}) {
  if (!knot) return null;
  const fresh = knot.eid === null || knot.eid === undefined;
  if (fresh) knot.eid = s.nextEid++;
  if ((fresh || resend) && typeof s.send === 'function') s.send(leashKnotSpawnPacket263(knot));
  return knot.eid;
}

function sendLink263(s, targetId, holderEid) {
  if (typeof s.send !== 'function') return;
  s.send({ name: 'attach_entity', entityId: targetId, vehicleId: holderEid, leash: true });
}

function holderEntityId263(s, holder) {
  if (!holder) return 0;
  if (holder.type === 'player') return LEASH263.playerHolderId;
  if (holder.type === 'fence') {
    let knot = fenceKnotAt263(s, holder.x, holder.y, holder.z);
    if (!knot) {
      knot = { x: holder.x | 0, y: holder.y | 0, z: holder.z | 0, eid: null };
      ensureLeashState263(s).set(knotKey263(knot.x, knot.y, knot.z), knot);
    }
    return emitLeashKnot263(s, knot);
  }
  const live = resolveLiveHolderEntity263(s, holder);
  if (live && live.kind !== 'player' && live.id) return live.id | 0;
  if (Number.isFinite(holder.id) && (holder.id | 0) > 0) return holder.id | 0;
  return 0;
}

/**
 * Real 26.3 Entity.notifyLeashHolder hook. HappyGhast sets leashHolderTime
 * to 5 when holding a quad-leash entity and exposes IS_LEASH_HOLDER metadata.
 */
export function notifyLeashHolder263(s, holder, target) {
  const live = resolveLiveHolderEntity263(s, holder);
  if (!live || live.kind !== 'mob' || !live.entity) return false;
  const ent = live.entity;
  const name = mobNameOf263(ent) || bare(live.name || holder && holder.name || '');
  if (name !== 'happy_ghast' || !supportQuadLeash263(target)) return false;
  ent.leashHolderTime = 5;
  if (ent.isLeashHolder263 !== true) {
    ent.isLeashHolder263 = true;
    try { sendMobMeta263(s, ent, { fields: ['is_leash_holder'] }); } catch {}
  }
  return true;
}

/** HappyGhast.tick: decrement leashHolderTime and sync IS_LEASH_HOLDER. */
export function tickHappyGhastLeashHolder263(s) {
  if (!s || !s.mobs || !s.mobs.list) return 0;
  let n = 0;
  for (const m of s.mobs.list.values()) {
    if (!m || (m.type | 0) !== 135) continue;
    if ((m.leashHolderTime | 0) > 0) m.leashHolderTime = (m.leashHolderTime | 0) - 1;
    const flag = (m.leashHolderTime | 0) > 0;
    const prev = m.isLeashHolder263 === undefined ? false : !!m.isLeashHolder263;
    if (prev !== flag) {
      m.isLeashHolder263 = flag;
      try { sendMobMeta263(s, m, { fields: ['is_leash_holder'] }); } catch {}
      n++;
    }
  }
  return n;
}

/** Attach (or keep) a target on the given holder. Does not check distance. */
export function setLeashHolder263(s, target, holder, { emit = true } = {}) {
  const t = asLeashTarget263(s, target);
  if (!t || !holder) return false;
  const h = normalizeLeashHolder263(holder, s);
  if (!h) return false;
  if (h.id !== undefined && h.type !== 'player' && h.type !== 'fence' && h.id === t.id) return false;
  t.entity.leashHolder = h;
  t.entity.leashUnresolvedTicks = 0;
  const holderId = holderEntityId263(s, h);
  if (emit && holderId > 0) sendLink263(s, t.id, holderId);
  try { s.markDirty && s.markDirty(); } catch {}
  return true;
}

/** True when a target can attach to holder: real Leashable.canHaveALeashAttachedTo. */
export function canHaveALeashAttachedTo263(s, target, holder) {
  if (!s || !target || !holder) return false;
  const t = asLeashTarget263(s, target);
  if (!t) return false;
  const h = normalizeLeashHolder263(holder, s);
  if (!h) return false;
  if (h.type !== 'player' && h.type !== 'fence' && h.id !== undefined && h.id === t.id) return false;
  const tc = centerOfTarget263(t);
  const hc = holderCenter263(s, h);
  if (!hc) return false;
  return dist263(tc, hc) <= leashSnapDistance263(t);
}

/** Remove a leash and optionally drop one lead at the entity. */
export function clearLeash263(s, target, { dropLead = true, sound = true } = {}) {
  const t = asLeashTarget263(s, target);
  if (!t || !t.entity.leashHolder) return false;
  t.entity.leashHolder = null;
  t.entity.leashUnresolvedTicks = 0;
  sendLink263(s, t.id, 0);
  const c = centerOfTarget263(t);
  if (sound) playSound263(s, 'item.lead.untied', c.x, c.y, c.z, 1, 1, t.id);
  if (dropLead) spawnLeadDrop263(s, c.x, c.y, c.z);
  try { s.markDirty && s.markDirty(); } catch {}
  return true;
}

/**
 * Use a lead on a mob or boat. Returns { handled, action }:
 *   action 'leashed' when it is now tied to the player, 'released' when it
 *   was tied to the player, 'leashed_to_entity' when sneak-use tied the
 *   player's other leashed entities to the target entity.
 */
export function useLeadOnTarget263(s, target, stack) {
  if (!isLead263(stack)) return { handled: false, action: 'none' };
  const t = asLeashTarget263(s, target);
  if (!t) return { handled: false, action: 'none' };
  // Entity.interact: sneak-use on a leashable mob/boat binds the player's
  // currently leashed entities in the 32-block cube to that entity (26.3
  // entity-to-entity leashing). Ghastlings cannot hold leashes.
  if (s.sneaking) {
    const canHold = t.kind === 'boat' || (mobCanBeLeashed263(t.entity, s) && (t.entity.health | 0) > 0 && !(t.entity.baby | 0));
    if (canHold) {
      const tc = centerOfTarget263(t);
      const holder = normalizeLeashHolder263(t, s);
      const half = LEASH263.bindRange / 2;
      const held = playerLeashedTargets263(s).filter((x) => {
        if (x.id === t.id && x.kind === t.kind) return false;
        const c = centerOfTarget263(x);
        return Math.abs(c.x - tc.x) <= half && Math.abs(c.y - tc.y) <= half && Math.abs(c.z - tc.z) <= half;
      });
      let tied = 0;
      for (const x of held) {
        if (!canHaveALeashAttachedTo263(s, x, holder)) continue;
        if (setLeashHolder263(s, x, holder)) tied++;
      }
      if (tied > 0) {
        playSound263(s, 'item.lead.tied', tc.x, tc.y, tc.z, 1, 1, t.kind === 'mob' ? t.id : undefined);
        return { handled: true, action: 'leashed_to_entity', count: tied };
      }
    }
  }
  const holder = normalizeLeashHolder263(t.entity.leashHolder, s);
  if (holder && holder.type === 'player') {
    clearLeash263(s, t, { dropLead: true, sound: false });
    playSound263(s, 'item.lead.untied', centerOfTarget263(t).x, centerOfTarget263(t).y, centerOfTarget263(t).z, 1, 1, t.id);
    return { handled: true, action: 'released' };
  }
  // canHaveALeashAttachedTo: distance to the player must be <= snap distance
  const c = centerOfTarget263(t);
  const p = s.pos || { x: 0, y: 0, z: 0 };
  const pc = { x: p.x || 0, y: (p.y || 0) + 0.9, z: p.z || 0 };
  if (dist263(c, pc) > leashSnapDistance263(t)) return { handled: false, action: 'too_far' };
  setLeashHolder263(s, t, { type: 'player' });
  playSound263(s, 'item.lead.tied', c.x, c.y, c.z, 1, 1, t.id);
  return { handled: true, action: 'leashed' };
}

/** True when the knot has no attached entities and can be removed. */
function knotHasLeashes263(s, knot) {
  return fenceLeashedTargets263(s, knot.x, knot.y, knot.z).length > 0;
}

export function removeLeashKnot263(s, x, y, z, { dropLeads = false, sound = false } = {}) {
  const knot = fenceKnotAt263(s, x, y, z);
  if (!knot) return 0;
  const targets = fenceLeashedTargets263(s, x, y, z);
  let n = 0;
  for (const t of targets) {
    clearLeash263(s, t, { dropLead: dropLeads, sound: false });
    n++;
  }
  ensureLeashState263(s).delete(knotKey263(x | 0, y | 0, z | 0));
  if (knot.eid !== null && knot.eid !== undefined && typeof s.send === 'function') {
    s.send({ name: 'entity_destroy', entityIds: [knot.eid] });
  }
  if (sound) playSound263(s, 'item.lead.untied', x + 0.5, y + 0.5, z + 0.5, 1, 1);
  try { s.markDirty && s.markDirty(); } catch {}
  return n;
}

/**
 * 26.3 LeadItem.useOn / bindPlayerMobs: on a fence block, tie every mob or
 * boat leashed to the player within the 32-block cube to a knot at x,y,z.
 * Returns true when at least one entity was tied.
 */
export function bindPlayerMobs263(s, x, y, z) {
  const bx = x | 0, by = y | 0, bz = z | 0;
  const center = { x: bx + 0.5, y: by + 0.5, z: bz + 0.5 };
  const half = LEASH263.bindRange / 2;
  const victims = playerLeashedTargets263(s).filter((t) => {
    if (t.kind === 'mob' && !mobCanBeLeashed263(t.entity, s)) return false;
    const c = centerOfTarget263(t);
    return Math.abs(c.x - center.x) <= half && Math.abs(c.y - center.y) <= half && Math.abs(c.z - center.z) <= half;
  });
  if (!victims.length) return false;
  const existing = fenceKnotAt263(s, bx, by, bz);
  let knot = existing;
  if (!knot) {
    knot = { x: bx, y: by, z: bz, eid: null };
    ensureLeashState263(s).set(knotKey263(bx, by, bz), knot);
  }
  const eid = emitLeashKnot263(s, knot);
  let tied = 0;
  for (const t of victims) {
    const c = centerOfTarget263(t);
    if (dist263(c, center) > leashSnapDistance263(t)) continue; // canHaveALeashAttachedTo
    t.entity.leashHolder = { type: 'fence', x: bx, y: by, z: bz };
    sendLink263(s, t.id, eid);
    tied++;
  }
  if (!tied) {
    if (!existing) {
      ensureLeashState263(s).delete(knotKey263(bx, by, bz));
      if (knot.eid !== null && knot.eid !== undefined && typeof s.send === 'function') {
        s.send({ name: 'entity_destroy', entityIds: [knot.eid] });
      }
    }
    return false;
  }
  playSound263(s, 'item.lead.tied', center.x, center.y, center.z, 1, 1, eid);
  try { s.markDirty && s.markDirty(); } catch {}
  return true;
}

/** Lead item used on a block: fences bind player-leashed mobs. */
export function useLeadOnFence263(s, x, y, z, stack) {
  if (!isLead263(stack)) return false;
  if (!isFenceAt263(s, x, y, z)) return false;
  return bindPlayerMobs263(s, x, y, z);
}

/**
 * Shears on a leashed target or a fence knot. Returns the number of leashes
 * cut (0 when the stack is not shears or nothing was leashed).
 */
export function cutLeash263(s, target, stack) {
  if (!isShears263(stack)) return 0;
  let cut = 0;
  // Fence knot descriptor { kind: 'knot', x, y, z }
  if (target && typeof target === 'object' && target.kind === 'knot') {
    cut = removeLeashKnot263(s, target.x | 0, target.y | 0, target.z | 0, { dropLeads: true, sound: true });
    return cut;
  }
  const t = asLeashTarget263(s, target);
  if (t) {
    if (t.entity.leashHolder) {
      clearLeash263(s, t, { dropLead: true, sound: true });
      cut++;
    }
    // Entity.shearOffAllLeashConnections: shears on a holder also cut every
    // leash pointing at that entity.
    for (const x of allTrackedLeashTargets263(s)) {
      if (x === t || !x.entity.leashHolder) continue;
      const h = normalizeLeashHolder263(x.entity.leashHolder, s);
      if (!h) continue;
      const live = resolveLiveHolderEntity263(s, h);
      const same = live && live.entity && live.entity === t.entity
        || (h.id !== undefined && h.id === t.id && (h.type === 'mob' || h.type === 'happy_ghast' || h.type === 'entity') === (t.kind === 'mob'));
      if (!same) continue;
      clearLeash263(s, x, { dropLead: true, sound: false });
      cut++;
    }
  }
  return cut;
}

function entityHolderMove263(s, holder, live, prevMap, nextPrev) {
  if (!live || !live.entity) return [0, 0, 0];
  const key = leashHolderKey263(holder);
  const c = holderCenter263(s, holder);
  if (!c) return [0, 0, 0];
  const prev = prevMap.get(key);
  nextPrev.set(key, { x: c.x, y: c.y, z: c.z });
  return prev ? [c.x - prev.x, c.y - prev.y, c.z - prev.z] : [0, 0, 0];
}

/**
 * Tick every leash: snap past the holder's snap distance (12, HappyGhast 16;
 * drop the lead, sound item.lead.break), drop leashes whose holder is gone,
 * apply real spring physics for player, entity and fence holders, and remove
 * empty knots. Returns { checked, snapped, released, knotsRemoved, pulled }.
 */
export function tickLeash263(s) {
  const stats = { checked: 0, snapped: 0, released: 0, knotsRemoved: 0, pulled: 0 };
  if (!s) return stats;
  tickHappyGhastLeashHolder263(s);
  // Player getKnownMovement(): track the player's per-tick position delta.
  let playerMove = [0, 0, 0];
  if (s.pos && s._leashPrevPos) {
    playerMove = [(s.pos.x || 0) - s._leashPrevPos.x, (s.pos.y || 0) - s._leashPrevPos.y, (s.pos.z || 0) - s._leashPrevPos.z];
  }
  const prevMap = s._leashHolderPrev instanceof Map ? s._leashHolderPrev : new Map();
  const nextPrev = new Map();
  const targets = allTrackedLeashTargets263(s);
  for (const t of targets) {
    let holder = normalizeLeashHolder263(t.entity.leashHolder, s);
    if (!holder) continue;
    if (holder !== t.entity.leashHolder) t.entity.leashHolder = holder;
    stats.checked++;
    const c = centerOfTarget263(t);
    let holderAt = null;
    let snapped = false;
    let holderMove = [0, 0, 0];
    let holderEntityId;
    if (holder.type === 'fence') {
      const knot = fenceKnotAt263(s, holder.x, holder.y, holder.z);
      if (!knot || !isFenceAt263(s, holder.x, holder.y, holder.z)) {
        // Leashable.tickLeash: a missing holder clears the leash silently.
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.released++;
        continue;
      }
      holderAt = holderCenter263(s, holder);
      if (dist263(c, holderAt) > leashSnapDistance263(t)) {
        playSound263(s, 'item.lead.break', holderAt.x, holderAt.y, holderAt.z, 1, 1, knot && knot.eid);
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.snapped++;
        snapped = true;
      }
    } else if (holder.type === 'player') {
      holderAt = holderCenter263(s, holder);
      holderMove = playerMove;
      if (dist263(c, holderAt) > leashSnapDistance263(t)) {
        playSound263(s, 'item.lead.break', holderAt.x, holderAt.y, holderAt.z, 1, 1);
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.snapped++;
        snapped = true;
      }
    } else {
      // Entity holder (mob, boat, happy ghast). The real saved form is a UUID;
      // a holder that has not loaded yet retries until tickCount passes 100,
      // then drops its lead (Leashable.restoreLeashFromSave).
      const live = resolveLiveHolderEntity263(s, holder);
      if (!live || !live.entity) {
        const wait = ((t.entity.leashUnresolvedTicks | 0) + 1);
        t.entity.leashUnresolvedTicks = wait;
        if (wait > 100) {
          const drop = !(s.rules && s.rules.doEntityDrops === false);
          clearLeash263(s, t, { dropLead: drop, sound: false });
          stats.released++;
        }
        continue;
      }
      t.entity.leashUnresolvedTicks = 0;
      const he = live.entity;
      if ((Number.isFinite(he.health) && (he.health | 0) <= 0) || he.removed || he.dead) {
        const drop = !(s.rules && s.rules.doEntityDrops === false);
        clearLeash263(s, t, { dropLead: drop, sound: false });
        stats.released++;
        continue;
      }
      holderEntityId = live.id || undefined;
      // Keep the persisted snapshot in step with the live holder.
      for (const k of ['x', 'y', 'z', 'width', 'height', 'yaw']) if (Number.isFinite(he[k])) holder[k] = he[k];
      holderAt = holderCenter263(s, holder);
      holderMove = entityHolderMove263(s, holder, live, prevMap, nextPrev);
      notifyLeashHolder263(s, holder, t);
      if (dist263(c, holderAt) > leashSnapDistance263(t)) {
        playSound263(s, 'item.lead.break', holderAt.x, holderAt.y, holderAt.z, 1, 1, holderEntityId);
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.snapped++;
        snapped = true;
      }
    }
    if (snapped) continue;
    if (holderAt) {
      // Leashable.tickLeash: between snap (12) and elastic (6 - widths) run
      // the real spring interaction; always apply angular momentum/friction.
      const info = leashAttachmentInfo263(t, s, holder);
      const widthSum = info ? info.entity.width + info.holder.width : 0;
      const elasticTrigger = leashElasticDistance263(t) - widthSum;
      const centerDistance = dist263(c, holderAt);
      if (centerDistance > elasticTrigger) {
        const spring = applyLeashSpring263(s, t, holder, holderMove);
        if (spring.applied) stats.pulled++;
      }
      const e = t.entity;
      const momentum = Number.isFinite(e.leashAngularMomentum) ? e.leashAngularMomentum : 0;
      if (momentum !== 0) {
        let yaw = (Number.isFinite(e.yaw) ? e.yaw : 0) - momentum;
        yaw = ((yaw + 180) % 360 + 360) % 360 - 180;
        e.yaw = yaw;
      }
      e.leashAngularMomentum = momentum * angularFriction263(s, t);
    }
  }
  s._leashHolderPrev = nextPrev;
  if (s.pos) s._leashPrevPos = { x: s.pos.x || 0, y: s.pos.y || 0, z: s.pos.z || 0 };
  // A knot with no leashed entities is removed (LeashFenceKnotEntity discards
  // when its last leashee detaches).
  for (const [key, knot] of [...ensureLeashState263(s)]) {
    if (!knotHasLeashes263(s, knot)) {
      ensureLeashState263(s).delete(key);
      if (knot.eid !== null && knot.eid !== undefined && typeof s.send === 'function') {
        s.send({ name: 'entity_destroy', entityIds: [knot.eid] });
      }
      stats.knotsRemoved++;
    }
  }
  return stats;
}

/** Re-emit every knot and leash link after a boot or dimension swap. */
export function spawnLeashKnots263(s) {
  let n = 0;
  for (const knot of ensureLeashState263(s).values()) { emitLeashKnot263(s, knot, { resend: true }); n++; }
  for (const t of allTrackedLeashTargets263(s)) {
    const holder = normalizeLeashHolder263(t.entity.leashHolder, s);
    if (!holder) continue;
    const eid = holderEntityId263(s, holder);
    if (eid > 0) sendLink263(s, t.id, eid);
  }
  return n;
}

/** Re-send only the link packets (knots already spawned). */
export function spawnLeashLinks263(s) {
  let n = 0;
  for (const t of allTrackedLeashTargets263(s)) {
    const holder = normalizeLeashHolder263(t.entity.leashHolder, s);
    if (!holder) continue;
    const eid = holderEntityId263(s, holder);
    if (eid <= 0) continue;
    sendLink263(s, t.id, eid);
    n++;
  }
  return n;
}

/** Pack knots for the dimension save: [{ x, y, z }]. */
export function packLeashKnots263(s) {
  if (!s || !(s.leashKnots instanceof Map)) return [];
  return [...s.leashKnots.values()].map((k) => ({ x: k.x | 0, y: k.y | 0, z: k.z | 0 }));
}

/** Unpack knots into a fresh Map (entity ids are assigned on spawn). */
export function loadLeashKnots263(s, rows) {
  const m = new Map();
  for (const k of Array.isArray(rows) ? rows : []) {
    if (!k || !Number.isFinite(k.x) || !Number.isFinite(k.y) || !Number.isFinite(k.z)) continue;
    const x = k.x | 0, y = k.y | 0, z = k.z | 0;
    m.set(knotKey263(x, y, z), { x, y, z, eid: null });
  }
  s.leashKnots = m;
  return m;
}

/**
 * Pack the leash holder on every mob and boat: [{ kind, id, holder }].
 * Mobs also keep leashHolder inside mobs.packMob; this list restores boats
 * and any mob that was saved outside the mob list. Every holder kind is
 * stored: player, fence knot, and entity holders (mob/boat/happy ghast) with
 * id, UUID and geometry so a restore can resolve the live holder.
 */
export function packLeashLinks263(s) {
  const out = [];
  for (const t of allTrackedLeashTargets263(s)) {
    if (!t.entity.leashHolder) continue;
    const holder = normalizeLeashHolder263(t.entity.leashHolder, s);
    if (!holder) continue;
    out.push({ kind: t.kind, id: t.id, holder });
  }
  return out;
}

/** Restore packed holders onto loaded mobs/boats. Returns applied count. */
export function loadLeashLinks263(s, rows) {
  let n = 0;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !r.holder) continue;
    const id = r.id | 0;
    let e = null;
    if (r.kind === 'boat' && s.boats instanceof Map) e = s.boats.get(id);
    else if (s.mobs && s.mobs.list) e = s.mobs.list.get(id);
    if (!e) continue;
    const holder = normalizeLeashHolder263(r.holder, s);
    if (!holder) continue;
    e.leashHolder = holder;
    e.leashUnresolvedTicks = 0;
    n++;
  }
  return n;
}

/** NBT-ready descriptor for a leash knot chunk entity. */
export function leashKnotNbt263(knot) {
  return {
    id: 'minecraft:leash_knot',
    Pos: [(knot.x | 0) + 0.5, (knot.y | 0) + 0.375, (knot.z | 0) + 0.5],
    blockPos: [knot.x | 0, knot.y | 0, knot.z | 0],
  };
}

const api = {
  LEASH263, LEASH_KNOT_ENTITY263, LEASHABLE_LEGACY_TYPES, ENEMY_MOBS263,
  WATER_ANIMAL_NO_LEASH263, QUAD_LEASH_MOBS263, QUAD_LEASH_OFFSET_PARAMS263,
  SHARED_QUAD_ATTACHMENT_POINTS263, mobNameOf263, mobCanBeLeashed263,
  canBeLeashed263, supportQuadLeash263, getQuadLeashOffsets263,
  supportQuadLeashAsHolder263, getQuadLeashHolderOffsets263,
  isMobControlled263, isAggravated263, isAngry263,
  normalizeLeashHolder263, restoreLeashHolder263, leashHolderKey263,
  notifyLeashHolder263, tickHappyGhastLeashHolder263, canHaveALeashAttachedTo263,
  leashSnapDistance263, leashElasticDistance263,
  leashKnotEntity263, isLead263, leadInfo263, isShears263,
  ensureLeashState263, knotKey263, fenceKnotAt263, isFenceAt263,
  leashableTargets263, asLeashTarget263, playerLeashedTargets263,
  fenceLeashedTargets263, leashKnotSpawnPacket263, emitLeashKnot263,
  setLeashHolder263, clearLeash263, useLeadOnTarget263, removeLeashKnot263,
  bindPlayerMobs263, useLeadOnFence263, cutLeash263, tickLeash263,
  applyLeashSpring263, leashAttachmentInfo263,
  spawnLeashKnots263, spawnLeashLinks263, packLeashKnots263,
  loadLeashKnots263, packLeashLinks263, loadLeashLinks263, leashKnotNbt263,
};
export default api;
