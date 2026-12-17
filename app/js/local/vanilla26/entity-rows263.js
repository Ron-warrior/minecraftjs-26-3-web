// entity-rows263.js — pure row/event conversion helpers for the live Rust
// entity kernels (rustcore/src/entity.rs, app/js/local/vanilla26/entity-wasm263.js).
//
// The kernels use flat f64 rows: mobs 32 fields, items 12 fields, projectiles
// 16 fields, events 12 fields. These helpers map live JS mob/item/projectile
// objects to rows and back, and translate event rows to named descriptors.
// Row layouts match rustcore/tools/entity-diff.mjs exactly so live output stays
// bit-identical to the parity harness.
import { MOB, ITEM, PROJ } from './entity-wasm263.js';

// The 18 generic land-mob types the Rust kernel covers.
export const SUPPORTED_MOB_TYPES = new Set([50, 51, 52, 54, 55, 57, 59, 60, 62, 90, 91, 92, 93, 95, 101, 103, 110, 111]);

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function mobEligible(m) {
  if (!m || typeof m !== 'object') return false;
  if (!SUPPORTED_MOB_TYPES.has(m.type)) return false;
  for (const k of ['id', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'health']) {
    if (typeof m[k] !== 'number' || !Number.isFinite(m[k])) return false;
  }
  if (m.rider || m.riderOf || m.passenger || m.jockey) return false;
  if (m.riding !== undefined && m.riding !== null && !(m.riding < 0)) return false;
  if (m.noClip) return false;
  return true;
}

// Live mob -> 32-field row. Sentinels match entity-diff.mjs mobRow:
// fuse/size/eggT undefined -> -1, booleans -> 0/1, non-finite numbers -> 0.
export function mobToRow(m) {
  return [
    num(m.id), num(m.type), num(m.x), num(m.y), num(m.z), num(m.yaw), num(m.vx), num(m.vy), num(m.vz), num(m.health),
    num(m.age), m.onGround ? 1 : 0, num(m.atkCd), typeof m.fuse === 'number' ? m.fuse : -1, num(m.wanderT), num(m.wx), num(m.wz),
    num(m.panic), num(m.anger), num(m.love), num(m.cool), num(m.baby), m.size === undefined ? -1 : num(m.size), num(m.rabbitType),
    num(m.burnT), num(m.drownT), num(m.leapCd), m.eggT === undefined ? -1 : num(m.eggT), 0,
    m.wither ? 1 : 0, m.tame ? 1 : 0, m.persisted ? 1 : 0,
  ];
}

const MOB_NUM_FIELDS = [
  [MOB.X, 'x'], [MOB.Y, 'y'], [MOB.Z, 'z'], [MOB.YAW, 'yaw'], [MOB.VX, 'vx'], [MOB.VY, 'vy'], [MOB.VZ, 'vz'],
  [MOB.HEALTH, 'health'], [MOB.AGE, 'age'], [MOB.ATKCD, 'atkCd'], [MOB.WANDERT, 'wanderT'], [MOB.WX, 'wx'],
  [MOB.WZ, 'wz'], [MOB.PANIC, 'panic'], [MOB.ANGER, 'anger'], [MOB.LOVE, 'love'], [MOB.COOL, 'cool'],
  [MOB.BABY, 'baby'], [MOB.RABBITTYPE, 'rabbitType'], [MOB.BURNT, 'burnT'], [MOB.DROWNT, 'drownT'], [MOB.LEAPCD, 'leapCd'],
];

// Apply a Rust row back to a live mob object.
export function rowToMob(row, m) {
  if (!row || !m) return m;
  for (const [idx, key] of MOB_NUM_FIELDS) m[key] = row[idx];
  m.onGround = !!row[MOB.ONGROUND];
  if (row[MOB.FUSE] >= 0) m.fuse = row[MOB.FUSE];
  else if (m.fuse === -1) m.fuse = undefined;
  if (row[MOB.SIZE] >= 0) m.size = row[MOB.SIZE];
  else if (m.size === -1) m.size = undefined;
  if (row[MOB.EGGT] >= 0) m.eggT = row[MOB.EGGT];
  else if (m.eggT === -1) m.eggT = undefined;
  m.wither = !!row[MOB.WITHER];
  m.tame = !!row[MOB.TAME];
  m.persisted = !!row[MOB.PERSISTED];
  return m;
}

// Live drop entity -> 12-field item row.
export function itemToRow(id, d) {
  const item = d && d.item ? d.item : {};
  return [
    num(id), num(d.x), num(d.y), num(d.z), num(d.vx), num(d.vy), num(d.vz), num(d.age), 0,
    num(item.id), item.count || 1, num(item.damage),
  ];
}

// Apply a Rust item row back to a live drop object.
export function rowToItem(row, d) {
  if (!row || !d) return d;
  d.x = row[ITEM.X];
  d.y = row[ITEM.Y];
  d.z = row[ITEM.Z];
  d.vx = row[ITEM.VX];
  d.vy = row[ITEM.VY];
  d.vz = row[ITEM.VZ];
  d.age = row[ITEM.AGE];
  return d;
}

// Live projectile -> 16-field row. kind 0 arrow, 1 snow, 2 egg, 3 pearl,
// 4 potion, 5 rocket (same order as entity_diff runProjScenario).
export function projectileToRow(id, kind, a) {
  const row = new Array(16).fill(0);
  row[PROJ.KIND] = kind;
  row[PROJ.X] = num(a.x);
  row[PROJ.Y] = num(a.y);
  row[PROJ.Z] = num(a.z);
  row[PROJ.VX] = num(a.vx);
  row[PROJ.VY] = num(a.vy);
  row[PROJ.VZ] = num(a.vz);
  row[PROJ.AGE] = num(a.age);
  if (kind === 0) {
    row[PROJ.STUCK] = a.stuck ? 1 : 0;
    row[PROJ.STUCKAGE] = num(a.stuckAge);
    row[PROJ.BASEDMG] = a.baseDamage === undefined ? 2 : num(a.baseDamage);
    // Harness arrows are always player arrows; live arrows carry fromPlayer
    // and owner explicitly, so honour them and default to the harness value.
    row[PROJ.FROMPLAYER] = a.fromPlayer === undefined ? 1 : (a.fromPlayer ? 1 : 0);
    row[PROJ.CREATIVE] = a.creative ? 1 : 0;
    row[PROJ.SLOW] = a.slow ? 1 : 0;
    row[PROJ.OWNER] = a.owner === undefined || a.owner === null ? 0 : num(a.owner);
  } else if (kind === 5) {
    row[PROJ.LIFE] = a.life === undefined ? 20 : num(a.life);
  }
  return row;
}

// Apply shared fields of a Rust projectile row back to the live object.
// Returns true when the row marks the projectile dead (stuck == 2), else false.
export function projectileApplyRow(row, kind, a) {
  if (!row || !a) return false;
  a.x = row[PROJ.X];
  a.y = row[PROJ.Y];
  a.z = row[PROJ.Z];
  a.vx = row[PROJ.VX];
  a.vy = row[PROJ.VY];
  a.vz = row[PROJ.VZ];
  a.age = row[PROJ.AGE];
  let dead = false;
  if (kind === 0) {
    if (row[PROJ.STUCK] === 2) dead = true;
    else if (row[PROJ.STUCK] === 1) { a.stuck = true; a.stuckAge = row[PROJ.STUCKAGE]; }
  } else if (kind === 5) {
    a.life = row[PROJ.LIFE];
  }
  return dead;
}

// Translate one Rust event row [kind, ...] into a named descriptor.
export function eventToLive(ev) {
  if (!Array.isArray(ev) && !(ev && ev.length)) return { kind: 'unknown', raw: ev };
  const k = ev[0] | 0;
  switch (k) {
    case 1:
      return { kind: 'damagePlayer', amount: ev[1], attackerId: ev[2] };
    case 2:
      return { kind: 'addFx', effectId: ev[1], duration: ev[2], amplifier: ev[3] };
    case 3:
      return { kind: 'spawnDrop', itemId: ev[1], count: ev[2], x: ev[3], y: ev[4], z: ev[5] };
    case 4:
      return {
        kind: 'fireArrow', x: ev[1], y: ev[2], z: ev[3], dx: ev[4], dy: ev[5], dz: ev[6],
        speed: ev[7], inaccuracy: ev[8], baseDamage: ev[9], owner: ev[10], slow: !!ev[11],
      };
    case 5:
      return { kind: 'explode', x: ev[1], y: ev[2], z: ev[3], radius: ev[4], sourceId: ev[5] };
    case 6:
      return { kind: 'arrowPickup', itemId: ev[1] };
    case 7:
      return { kind: 'snowHit', kindCode: ev[1], x: ev[2], y: ev[3], z: ev[4] };
    case 8:
      return { kind: 'pearlHit', x: ev[1], y: ev[2], z: ev[3] };
    case 9:
      return { kind: 'potionHit', x: ev[1], y: ev[2], z: ev[3] };
    case 10:
      return { kind: 'itemPickup', itemId: ev[1], damage: ev[2] };
    default:
      return { kind: 'unknown', raw: ev };
  }
}

export function isNightTime(time) {
  const t = ((Math.floor(time) % 24000) + 24000) % 24000;
  return t > 13000 && t < 23000;
}

export default {
  SUPPORTED_MOB_TYPES, mobEligible, mobToRow, rowToMob,
  itemToRow, rowToItem, projectileToRow, projectileApplyRow, eventToLive, isNightTime,
};
