// leash263.js — real 26.3 lead / leash-knot behaviour for mobs and boats.
//
// Source: 26.3 LeadItem.java (useOn: FENCES tag, 32x32x32 area scan for
// entities leashed to the player, existing knot or new LeashFenceKnotEntity),
// Leashable.java (LEASH_TOO_FAR_DIST 12, LEASH_ELASTIC_DIST 6, snap distance
// 12; snap drops a lead), and the 25w16a+ leash changes (boats can be leashed;
// a fence knot re-leashes every player-leashed entity in range).
//
// Leash knot entity: 26.3 registry `leash_knot` id 77, width 0.375, height
// 0.5. Holder objects stored on mobs/boats are plain JSON so mobs.packMob:
//   { type: 'player' }                       (holder is the player)
//   { type: 'fence', x, y, z }               (holder is a fence knot block pos)
// Leash links use the existing wire packet
//   { name: 'attach_entity', entityId: targetId, vehicleId: holderEid, leash:
//   true }  (vehicleId 0 clears it; the player holder id on the wire is 1,
//   fence knots use their entity id).

import { getEntity263ByName } from '../../world/entities263.js';
import { blockName263 } from '../../world/ids263.js';
import { baseEntityValues263, spawnMeta263 } from './other-meta263.js';
import { playSound263 as emitSound263 } from './sounds263.js';

export const LEASH263 = Object.freeze({
  snapDistance: 12.0,
  elasticDistance: 6.0,
  maxDistance: 16.0,
  bindRange: 32.0,
  playerHolderId: 1,
});

export const LEASH_KNOT_ENTITY263 = Object.freeze({
  name: 'leash_knot', fullName: 'minecraft:leash_knot', id: 77, width: 0.375, height: 0.5,
});

// 1.8 legacy mob types that are Mob (not Enemy) in 26.3 and can be leashed
// with a lead. Hostile monsters, villagers and fish-like mobs cannot be
// leashed without NBT. (Approximation: one fixed allow list.)
export const LEASHABLE_LEGACY_TYPES = new Set([
  90, 91, 92, 93, 94, 95, 96, 98, 100, 101, 102, 116, 117, 118, 119,
  121, 122, 123, 124, 127, 128, 129, 130, 133, 134, 135, 137, 138, 140,
  141, 142, 148, 149, 150, 151, 153, 154, 158,
]);

export function leashKnotEntity263() {
  const e = getEntity263ByName('leash_knot');
  if (!e) return { ...LEASH_KNOT_ENTITY263 };
  return { name: e.name, fullName: 'minecraft:' + e.name, id: e.id, width: e.width, height: e.height };
}

function bare(v) { return String(v || '').replace(/^minecraft:/, ''); }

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

/** Every leashable entity the server tracks (mobs + boats), as descriptors. */
export function leashableTargets263(s) {
  const out = [];
  try {
    if (s.mobs && s.mobs.list) {
      for (const [id, m] of s.mobs.list) {
        if (!m || (m.health | 0) <= 0) continue;
        if (!LEASHABLE_LEGACY_TYPES.has(m.type | 0)) continue;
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

/** Find a target descriptor for a mob/boat object or id. */
export function asLeashTarget263(s, target) {
  if (!target) return null;
  if (target.entity && (target.kind === 'mob' || target.kind === 'boat')) return target;
  const id = typeof target === 'object' ? (target.id | 0) : (target | 0);
  if (s.mobs && s.mobs.list && s.mobs.list.has(id)) {
    const m = s.mobs.list.get(id);
    if (m && LEASHABLE_LEGACY_TYPES.has(m.type | 0) && (m.health | 0) > 0) return { kind: 'mob', id, entity: m };
  }
  if (s.boats instanceof Map && s.boats.has(id)) return { kind: 'boat', id, entity: s.boats.get(id) };
  return null;
}

/** Targets currently attached to the player. */
export function playerLeashedTargets263(s) {
  return leashableTargets263(s).filter((t) => t.entity.leashHolder && t.entity.leashHolder.type === 'player');
}

/** Targets attached to a fence knot at x,y,z. */
export function fenceLeashedTargets263(s, x, y, z) {
  return leashableTargets263(s).filter((t) => {
    const h = t.entity.leashHolder;
    return h && h.type === 'fence' && (h.x | 0) === (x | 0) && (h.y | 0) === (y | 0) && (h.z | 0) === (z | 0);
  });
}

function holderCenter263(s, holder) {
  if (!holder) return null;
  if (holder.type === 'fence') return { x: (holder.x | 0) + 0.5, y: (holder.y | 0) + 0.5, z: (holder.z | 0) + 0.5 };
  const p = s.pos || { x: 0, y: 0, z: 0 };
  return { x: p.x || 0, y: (p.y || 0) + 0.9, z: p.z || 0 };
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
  return 0;
}

/** Attach (or keep) a target on the given holder. Does not check distance. */
export function setLeashHolder263(s, target, holder, { emit = true } = {}) {
  const t = asLeashTarget263(s, target);
  if (!t || !holder) return false;
  t.entity.leashHolder = holder;
  if (emit) sendLink263(s, t.id, holderEntityId263(s, holder));
  try { s.markDirty && s.markDirty(); } catch {}
  return true;
}

/** Remove a leash and optionally drop one lead at the entity. */
export function clearLeash263(s, target, { dropLead = true, sound = true } = {}) {
  const t = asLeashTarget263(s, target);
  if (!t || !t.entity.leashHolder) return false;
  t.entity.leashHolder = null;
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
 *   was tied to the player and is now free.
 */
export function useLeadOnTarget263(s, target, stack) {
  if (!isLead263(stack)) return { handled: false, action: 'none' };
  const t = asLeashTarget263(s, target);
  if (!t) return { handled: false, action: 'none' };
  const holder = t.entity.leashHolder;
  if (holder && holder.type === 'player') {
    clearLeash263(s, t, { dropLead: true, sound: false });
    playSound263(s, 'item.lead.untied', centerOfTarget263(t).x, centerOfTarget263(t).y, centerOfTarget263(t).z, 1, 1, t.id);
    return { handled: true, action: 'released' };
  }
  // canHaveALeashAttachedTo: distance to the player must be <= snap distance
  const c = centerOfTarget263(t);
  const p = s.pos || { x: 0, y: 0, z: 0 };
  const pc = { x: p.x || 0, y: (p.y || 0) + 0.9, z: p.z || 0 };
  if (dist263(c, pc) > LEASH263.snapDistance) return { handled: false, action: 'too_far' };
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
    if (dist263(c, center) > LEASH263.snapDistance) continue; // canHaveALeashAttachedTo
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
  if (t && t.entity.leashHolder) {
    clearLeash263(s, t, { dropLead: true, sound: true });
    cut = 1;
  }
  return cut;
}

/**
 * Tick every leash: snap past 12 blocks (drop the lead, sound item.lead.break),
 * drop leashes whose fence is gone, and remove empty knots.
 * Returns { checked, snapped, released, knotsRemoved }.
 */
export function tickLeash263(s) {
  const stats = { checked: 0, snapped: 0, released: 0, knotsRemoved: 0 };
  if (!s) return stats;
  const targets = leashableTargets263(s);
  for (const t of targets) {
    const holder = t.entity.leashHolder;
    if (!holder) continue;
    stats.checked++;
    const c = centerOfTarget263(t);
    if (holder.type === 'fence') {
      const knot = fenceKnotAt263(s, holder.x, holder.y, holder.z);
      if (!knot || !isFenceAt263(s, holder.x, holder.y, holder.z)) {
        // Leashable.tickLeash: a missing holder clears the leash silently.
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.released++;
        continue;
      }
      const kc = holderCenter263(s, holder);
      if (dist263(c, kc) > LEASH263.snapDistance) {
        playSound263(s, 'item.lead.break', kc.x, kc.y, kc.z, 1, 1, knot && knot.eid);
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.snapped++;
      }
    } else if (holder.type === 'player') {
      const pc = holderCenter263(s, holder);
      if (dist263(c, pc) > LEASH263.snapDistance) {
        playSound263(s, 'item.lead.break', pc.x, pc.y, pc.z, 1, 1);
        clearLeash263(s, t, { dropLead: true, sound: false });
        stats.snapped++;
      }
    }
  }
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
  for (const t of leashableTargets263(s)) {
    const holder = t.entity.leashHolder;
    if (!holder) continue;
    sendLink263(s, t.id, holderEntityId263(s, holder));
  }
  return n;
}

/** Re-send only the link packets (knots already spawned). */
export function spawnLeashLinks263(s) {
  let n = 0;
  for (const t of leashableTargets263(s)) {
    const holder = t.entity.leashHolder;
    if (!holder) continue;
    sendLink263(s, t.id, holderEntityId263(s, holder));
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
 * and any mob that was saved outside the mob list.
 */
export function packLeashLinks263(s) {
  const out = [];
  for (const t of leashableTargets263(s)) {
    if (t.entity.leashHolder) out.push({ kind: t.kind, id: t.id, holder: { ...t.entity.leashHolder } });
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
    if (r.holder.type === 'fence') e.leashHolder = { type: 'fence', x: r.holder.x | 0, y: r.holder.y | 0, z: r.holder.z | 0 };
    else if (r.holder.type === 'player') e.leashHolder = { type: 'player' };
    else continue;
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
  LEASH263, LEASH_KNOT_ENTITY263, LEASHABLE_LEGACY_TYPES,
  leashKnotEntity263, isLead263, leadInfo263, isShears263,
  ensureLeashState263, knotKey263, fenceKnotAt263, isFenceAt263,
  leashableTargets263, asLeashTarget263, playerLeashedTargets263,
  fenceLeashedTargets263, leashKnotSpawnPacket263, emitLeashKnot263,
  setLeashHolder263, clearLeash263, useLeadOnTarget263, removeLeashKnot263,
  bindPlayerMobs263, useLeadOnFence263, cutLeash263, tickLeash263,
  spawnLeashKnots263, spawnLeashLinks263, packLeashKnots263,
  loadLeashKnots263, packLeashLinks263, loadLeashLinks263, leashKnotNbt263,
};
export default api;
