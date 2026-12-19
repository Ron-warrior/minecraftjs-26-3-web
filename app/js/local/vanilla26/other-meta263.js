// other-meta263.js — server helpers for real 26.3 entity metadata on the
// non-mob entities (boats, minecarts, frames, paintings, displays, clouds,
// fishing hook, projectiles, items, armor stands).
//
// Indices and serializer types come from app/js/world/entityMetadata263.js
// (extracted from the official 26.3 client.jar). Packets keep the local
// `entity_metadata` shape { entityId, metadata: { <26.3 index>: value } } with
// the real 26.3 index and plain 26.3 serializer value.
import * as META from '../../world/entityMetadata263.js';

const SHARED = META.SHARED_FLAGS263 || { ON_FIRE: 1, SHIFT_KEY_DOWN: 2, SPRINTING: 8, SWIMMING: 16, INVISIBLE: 32, GLOWING: 64, FALL_FLYING: 128 };

export function metaIndex263(entityName, field) {
  try { return META.entityMetaIndex263(entityName, field); } catch { return -1; }
}

export function metaEntry263(entityName, field) {
  try { return META.entityMetaEntry263(entityName, field); } catch { return null; }
}

function coerceValue(entry, value) {
  if (value === undefined) return undefined;
  // BYTE is a signed 8-bit serializer; accept unsigned 0..255 values too
  // (for example text_opacity 200 becomes -56 on the wire).
  if (entry.serializer === 'BYTE' && Number.isInteger(value) && value >= 128 && value <= 255) value = (value << 24) >> 24;
  try {
    if (META.metadataValidate263(entry.serializer, value)) return META.metadataCoerce263(entry.serializer, value);
  } catch { /* keep the plain value */ }
  return value;
}

/** Partial metadata map { <index>: value } from { <fieldOrAlias>: value }. */
export function metaPatch263(entityName, values) {
  const out = {};
  if (!values) return out;
  for (const key of Object.keys(values)) {
    const value = values[key];
    if (value === undefined) continue;
    const e = metaEntry263(entityName, key);
    if (!e) continue;
    const v = coerceValue(e, value);
    if (v !== undefined) out[e.index] = v;
  }
  return out;
}

/** Full metadata snapshot: serializer defaults for every entry, then values. */
export function metaSnapshot263(entityName, values = {}) {
  const out = {};
  let entries = [];
  try { entries = META.entityMetadataEntries263(entityName) || []; } catch { entries = []; }
  for (const e of entries) {
    let d;
    try { d = META.metadataDefault263(e.serializer); } catch { d = null; }
    out[e.index] = d;
  }
  Object.assign(out, metaPatch263(entityName, values));
  return out;
}

/** Common Entity metadata values (shared flags, air, name, pose, frozen). */
export function baseEntityValues263(opts = {}) {
  return {
    DATA_SHARED_FLAGS_ID: (opts.flags !== undefined ? opts.flags : (opts.sharedFlags | 0)) & 0xff,
    DATA_AIR_SUPPLY_ID: opts.airSupply !== undefined ? (opts.airSupply | 0) : 300,
    DATA_CUSTOM_NAME: opts.customName !== undefined ? opts.customName : null,
    DATA_CUSTOM_NAME_VISIBLE: !!opts.customNameVisible,
    DATA_SILENT: !!opts.silent,
    DATA_NO_GRAVITY: !!opts.noGravity,
    DATA_POSE: opts.pose !== undefined ? (opts.pose | 0) : 0,
    DATA_TICKS_FROZEN: opts.ticksFrozen !== undefined ? (opts.ticksFrozen | 0) : 0,
  };
}

/** Common LivingEntity metadata values (health float, effect particles, flags...). */
export function baseLivingValues263(opts = {}) {
  return {
    ...baseEntityValues263(opts),
    DATA_LIVING_ENTITY_FLAGS: (opts.livingFlags | 0) & 0xff,
    DATA_HEALTH_ID: opts.health !== undefined ? opts.health : 20.0,
    DATA_EFFECT_PARTICLES: Array.isArray(opts.effectParticles) ? opts.effectParticles : [],
    DATA_EFFECT_AMBIENCE_ID: !!opts.effectAmbience,
    DATA_ARROW_COUNT_ID: opts.arrowCount | 0,
    DATA_STINGER_COUNT_ID: opts.stingerCount | 0,
    SLEEPING_POS_ID: opts.sleepingPos !== undefined ? opts.sleepingPos : null,
  };
}

/** Store the snapshot sent in a spawn packet so later diffs are minimal. */
export function recordMetaSnapshot263(rec, snapshot) {
  if (rec && typeof rec === 'object') rec._meta263Sent = Object.assign({}, snapshot || {});
  return snapshot;
}

/** Snapshot for a spawn packet; also records it on `rec` when given. */
export function spawnMeta263(entityName, values, rec) {
  const snap = metaSnapshot263(entityName, values);
  if (rec && typeof rec === 'object') recordMetaSnapshot263(rec, snap);
  return snap;
}

/**
 * Build a full snapshot from { fieldOrAlias: value }, diff it against the last
 * snapshot stored on `rec._meta263Sent`, send the changed entries as one
 * entity_metadata packet, and store the new snapshot. Returns the diff.
 */
export function sendMetaDiff263(s, rec, entityName, values) {
  const snap = metaSnapshot263(entityName, values);
  const prev = (rec && rec._meta263Sent) || {};
  const diff = {};
  for (const k of Object.keys(snap)) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(snap[k])) diff[k] = snap[k];
  }
  if (rec && typeof rec === 'object') rec._meta263Sent = snap;
  if (Object.keys(diff).length && s && typeof s.send === 'function') {
    const eid = rec && (rec.eid !== undefined && rec.eid !== null ? rec.eid : rec.id);
    s.send({ name: 'entity_metadata', entityId: eid, metadata: diff });
  }
  return diff;
}

/** Send a specific partial map (already indexed) as entity_metadata. */
export function sendMetaPatch263(s, eid, patch) {
  if (!patch || !Object.keys(patch).length) return false;
  if (!s || typeof s.send !== 'function') return false;
  s.send({ name: 'entity_metadata', entityId: eid, metadata: patch });
  return true;
}

/** Local item stack helper (ITEM_STACK accepts local {id,count,damage,nbt}). */
export function simpleStack263(id, name, count = 1, damage = 0, nbt = null) {
  const out = { id: id | 0, count, damage: damage | 0, nbt: nbt || null };
  if (name) out.name = String(name).replace(/^minecraft:/, '');
  return out;
}

/** HangingEntity.DATA_DIRECTION: our facing 0 south,1 west,2 north,3 east. */
export function hangingDirection263(facing) {
  const f = facing | 0;
  if (f === 0) return 3; // SOUTH
  if (f === 1) return 4; // WEST
  if (f === 2) return 2; // NORTH
  return 5; // EAST
}

export function sharedFlags263(opts = {}) {
  let f = opts.metaFlags !== undefined ? (opts.metaFlags | 0) : 0;
  if (opts.onFire) f |= SHARED.ON_FIRE; else f &= ~SHARED.ON_FIRE;
  if (opts.sneaking) f |= SHARED.SHIFT_KEY_DOWN; else f &= ~SHARED.SHIFT_KEY_DOWN;
  if (opts.sprinting) f |= SHARED.SPRINTING; else f &= ~SHARED.SPRINTING;
  if (opts.swimming) f |= SHARED.SWIMMING; else f &= ~SHARED.SWIMMING;
  if (opts.invisible) f |= SHARED.INVISIBLE; else f &= ~SHARED.INVISIBLE;
  if (opts.glowing) f |= SHARED.GLOWING; else f &= ~SHARED.GLOWING;
  if (opts.fallFlying) f |= SHARED.FALL_FLYING; else f &= ~SHARED.FALL_FLYING;
  return f & 0xff;
}

export default {
  metaIndex263, metaEntry263, metaPatch263, metaSnapshot263, baseEntityValues263,
  baseLivingValues263, recordMetaSnapshot263, spawnMeta263, sendMetaDiff263,
  sendMetaPatch263, simpleStack263, hangingDirection263, sharedFlags263,
};
