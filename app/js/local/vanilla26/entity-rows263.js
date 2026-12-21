// entity-rows263.js — pure row/event conversion helpers for the live Rust
// entity kernels (rustcore/src/entity.rs, app/js/local/vanilla26/entity-wasm263.js).
//
// The kernels use flat f64 rows: mobs 32 fields + 64 extras, items 12 fields,
// projectiles 16 fields + 8 extras, events 12 fields. These helpers map live JS
// mob/item/projectile objects to rows and back, and translate event rows to
// named descriptors. Row layouts match rustcore/tools/entity-diff.mjs exactly
// so live output stays bit-identical to the parity harness.
import { MOB, ITEM, PROJ } from './entity-wasm263.js';

// Every live legacy mob type (50..69 and 90..120).
export const SUPPORTED_MOB_TYPES = new Set([
  50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69,
  90, 91, 92, 93, 94, 95, 96, 97, 98, 99, 100, 101, 102, 103, 104, 105, 106, 107,
  108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119, 120,
]);

// Added 26.3 mobs (legacy ids 121..159). The Rust tick path handles an added
// mob only while its per-mob Rust kernel is ready; every other added mob keeps
// the JS tick path (the flag keeps both paths usable).
export const ADDED_MOB_TYPES = Object.freeze(Array.from({ length: 39 }, (_, i) => 121 + i));
export const ADDED_MOB_RUST_READY = Object.freeze({
  121: true, 122: true, 123: true, 124: true, 125: true, 126: true, 127: true,
  128: true, 129: true, 130: true, 131: true, 132: true, 133: true, 134: true,
  135: true, 136: true, 137: true, 138: true, 139: true, 140: true, 141: true,
  142: true, 143: true, 144: true, 145: true, 146: true, 147: true, 148: true,
  149: true, 150: true, 151: true, 152: true, 153: true, 154: true, 155: true,
  156: true, 157: true, 158: true, 159: true,
});
export function isAddedMobRustReady(type) {
  return ADDED_MOB_RUST_READY[type | 0] === true;
}

// ---- 26.3 added-mob state codec (ids 121..159) -----------------------------
// Added mobs reuse the spare extras slots per type (legacy layouts stay
// unchanged): slot 0 flags, 39 sndAmbientT, 47..55 AI core, 61 pre-tick biome
// id, 63 guardian init; handler fields live in the spare slots below.
const ADDED_SLOTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20,
  21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 40, 41, 42, 43, 44, 45, 46, 56, 57, 58, 59, 60];
const ADDED_STATE = {
  121: { idle: 0, cooldown: 1, deliver: 2, pickup: 3, follow_player: 4 },
  122: { idle: 0, rolled: 1, peek: 2, unroll: 3 },
  123: { idle: 0, bucket: 1, play_dead: 2, hunt: 3, swim: 4, flop: 5 },
  124: { idle: 0, angry: 1, sting: 2, rest: 3, return: 4, pollinate: 5 },
  127: { idle: 0, sit: 1, stand: 2, eat_cactus: 3, dash: 4 },
  129: { idle: 0, sleep: 1, sit: 2, flee: 3, beg: 4, stalk: 5, pounce: 6 },
  130: { idle: 0, rest: 1, deliver: 2, cooldown: 3, pickup: 4, press: 5 },
  133: { idle: 0, sleep: 1, wake: 2, flee: 3, pounce: 4, carry_item: 5, eat: 6, stalk: 7 },
  134: { idle: 0, tongue: 1, eat: 2, jump: 3 },
  135: { float: 0, dodge: 1 },
  136: { idle: 0, beached: 1, flee: 2, rest: 3 },
  137: { idle: 0, ram: 1, stunned: 2, jump: 3, graze: 4 },
  141: { swim: 0, land: 1, shell: 2 },
  142: { idle: 0, aggressive: 1, roll: 2, sneeze: 3, sit: 4, eat: 5 },
  149: { idle: 0, sniffing: 1, searching: 2, digging: 3, happy: 4, cooldown: 5 },
  150: { idle: 0, steered: 1, retreat: 2, walk: 3, cold: 4 },
};
// [property, kind] in slot order (ADDED_SLOTS). Kinds: num, bool, wp (x/y/z
// triple stored as one entry), biome (lastSeedBiome name code).
const ADDED_SCHEMA = {
  121: [['carriedItem', 'num'], ['homeX', 'num'], ['homeZ', 'num']],
  122: [['scuteCd', 'num'], ['rolled', 'bool']],
  123: [['playDeadT', 'num'], ['bucketed', 'bool'], ['wp', 'wp'], ['wpT', 'num']],
  124: [['hasNectar', 'bool'], ['homeX', 'num'], ['homeZ', 'num']],
  127: [['sitRequested', 'bool'], ['seat2', 'num'], ['passenger2', 'num']],
  129: [['sitRequested', 'bool'], ['catType', 'num']],
  130: [['carriedItem', 'num'], ['oxidized', 'num'], ['statue', 'bool'], ['homeX', 'num'], ['homeZ', 'num']],
  133: [['mouthItem', 'num'], ['foxSleeping', 'bool'], ['foxType', 'num']],
  134: [['frogT', 'num'], ['tongueT', 'num'], ['tongueTarget', 'num'], ['lilyCd', 'num'], ['magmaCd', 'num'],
    ['frogVariant', 'num'], ['tongueKind', 'num'], ['eatCount', 'num'], ['magmaEaten', 'num'], ['frogHurt', 'num']],
  135: [['dodgeCd', 'num'], ['dodgeT', 'num'], ['dodgeX', 'num'], ['dodgeZ', 'num'], ['dodgeCount', 'num']],
  136: [['jetCd', 'num'], ['glowT', 'num']],
  137: [['ramCd', 'num'], ['jumpCd', 'num'], ['grazeT', 'num'], ['goatT', 'num'], ['horns', 'bool'],
    ['ramDirX', 'num'], ['ramDirZ', 'num'], ['hornBreak', 'num'], ['headbutts', 'num'], ['longJumps', 'num']],
  138: [['aiZombT', 'num']],
  139: [['illusion', 'bool'], ['illusionOwner', 'num']],
  140: [['chestOpen', 'bool']],
  141: [['shellT', 'num'], ['biteCd', 'num']],
  142: [['pandaT', 'num'], ['rollCd', 'num'], ['sneezeCd', 'num'], ['provoked', 'num'], ['rolls', 'num'],
    ['sneezes', 'num'], ['hurts', 'num'], ['pandaVariant', 'num']],
  144: [['aiZombT', 'num']],
  148: [['horseType', 'num'], ['trap', 'bool'], ['rider', 'num'], ['riderOf', 'num'], ['riding', 'num']],
  149: [['sniffT', 'num'], ['digCd', 'num'], ['lastSeed', 'num'], ['lastSeedBiome', 'biome'], ['digs', 'num']],
  150: [['coldCd', 'num'], ['retreatT', 'num'], ['striderCold', 'num'], ['coldHits', 'num'], ['steered', 'bool'],
    ['rider', 'num'], ['riderOf', 'num']],
  152: [['fromBucket', 'bool'], ['ageLocked', 'bool']],
  153: [['angry', 'num'], ['traderId', 'num'], ['llamaCoat', 'num'], ['strength', 'num']],
  154: [['unhappy', 'num'], ['despawnT', 'num'], ['llamasSpawned', 'bool'], ['drinkCd', 'num'], ['tradeSeed', 'num']],
  155: [['clientAnger', 'num']],
  158: [['metaVariant', 'num']],
  159: [['villagerType', 'num'], ['cureT', 'num'], ['converting', 'bool'], ['specialType', 'num'],
    ['dataFinalized', 'bool'], ['villagerLevel', 'num']],
};
const ADDED_BIOMES = ['plains', 'desert', 'snowy_plains', 'savanna', 'jungle', 'badlands', 'taiga', 'swamp'];
function addedStateCode(type, v) {
  const tab = ADDED_STATE[type];
  if (!tab) return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return tab[v] !== undefined ? tab[v] : 0;
}
function addedStateName(type, code) {
  const tab = ADDED_STATE[type];
  if (!tab) return code;
  for (const k of Object.keys(tab)) if (tab[k] === code) return k;
  return 'idle';
}
function addedWriteFields(type, e, m) {
  const sc = ADDED_SCHEMA[type];
  if (!sc) return;
  let i = 0;
  for (const [name, kind] of sc) {
    if (kind === 'wp') {
      const wp = (m && m.wp) || null;
      e[ADDED_SLOTS[i++]] = wp ? num(wp.x) : 0;
      e[ADDED_SLOTS[i++]] = wp ? num(wp.y) : 0;
      e[ADDED_SLOTS[i++]] = wp ? num(wp.z) : 0;
    } else if (kind === 'bool') {
      e[ADDED_SLOTS[i++]] = m && m[name] ? 1 : 0;
    } else if (kind === 'biome') {
      const nm = m && typeof m[name] === 'string' ? m[name] : '';
      const ix = ADDED_BIOMES.indexOf(nm);
      e[ADDED_SLOTS[i++]] = ix >= 0 ? ix + 1 : 0;
    } else if (name === 'riding') {
      e[ADDED_SLOTS[i++]] = m && m.riding !== undefined && m.riding !== null && m.riding >= 0 ? num(m.riding) : -1;
    } else {
      e[ADDED_SLOTS[i++]] = m ? num(m[name]) : 0;
    }
  }
}
function addedReadFields(type, e, m) {
  const sc = ADDED_SCHEMA[type];
  if (!sc) return;
  let i = 0;
  for (const [name, kind] of sc) {
    if (kind === 'wp') {
      const wx = num(e[ADDED_SLOTS[i++]]), wy = num(e[ADDED_SLOTS[i++]]), wz = num(e[ADDED_SLOTS[i++]]);
      m.wp = { x: wx, y: wy, z: wz };
    } else if (kind === 'bool') {
      m[name] = !!e[ADDED_SLOTS[i++]];
    } else if (kind === 'biome') {
      const code = e[ADDED_SLOTS[i++]] | 0;
      if (code > 0 && code <= ADDED_BIOMES.length) m[name] = ADDED_BIOMES[code - 1];
    } else if (name === 'riding') {
      const v = e[ADDED_SLOTS[i++]];
      if (v >= 0) m.riding = v; else if (m.riding === undefined) m.riding = undefined;
    } else {
      m[name] = num(e[ADDED_SLOTS[i++]]);
    }
  }
}

// ---- mob extras (companion stride 64 f64) ----------------------------------
export const MOBX = {
  FLAGS: 0, CARRIED: 1, FLEECE: 2, CATTYPE: 3, PROF: 4, TRADESEED: 5,
  WILLING: 6, TARGET: 7, OWNER: 8, TELECD: 9, THROWCD: 10, DRINKCD: 11,
  BEAMCD: 12, SPELLCD: 13, BURST: 14, BURSTT: 15, GRAZET: 16, DOORT: 17,
  DOORSTAGE: 18, RIDER: 19, RIDEROF: 20, RIDING: 21, LIFE: 22, PHASE: 23,
  SWOOPCD: 24, HITCD: 25, STRENGTH: 26, COAT: 27, VARIANT: 28, ARMOR: 29,
  MOIST: 30, PUFF: 31, DIGT: 32, HOMEX: 33, HOMEZ: 34, HASEGG: 35,
  PHANTOMSIZE: 36, TEMPER: 37, MAXTEMPER: 38, RESERVED: 39, EFFECTS: 40,
  FXTIMER: 41, SPITCD: 42, SHOOTCD: 43, CHARGE: 44, FLYPHASE: 45, FLYT: 46,
  AI_STATE: 47, AI_TIMER: 48, AI_CD: 49, AI_CD2: 50, AI_VAR: 51, AI_X: 52,
  AI_Z: 53, AI_ANGER: 54, AI_HOME: 55,
  LEN: 64,
};
export const MOBX_FLAG = {
  CHARGED: 1 << 0, SITTING: 1 << 1, SHEARED: 1 << 2, SADDLED: 1 << 3,
  ELDER: 1 << 4, TAME: 1 << 5, ANGRY: 1 << 6, NOCLIP: 1 << 7,
  SHOULDERED: 1 << 8, HASCHEST: 1 << 9, RIDING: 1 << 10, PERSISTNAME: 1 << 11,
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export function mobEligible(m) {
  if (!m || typeof m !== 'object') return false;
  for (const k of ['id', 'type', 'x', 'y', 'z', 'vx', 'vy', 'vz', 'health']) {
    if (typeof m[k] !== 'number' || !Number.isFinite(m[k])) return false;
  }
  return true;
}

// Live mob -> 32-field core row. Sentinels match entity-diff.mjs mobRow:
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

// Live mob -> 64-field companion extras row.
export function mobToExtras(m) {
  const e = new Array(MOBX.LEN).fill(0);
  if (!m || typeof m !== 'object') return e;
  let flags = 0;
  if (m.charged) flags |= MOBX_FLAG.CHARGED;
  if (m.sitting) flags |= MOBX_FLAG.SITTING;
  if (m.sheared) flags |= MOBX_FLAG.SHEARED;
  if (m.saddled) flags |= MOBX_FLAG.SADDLED;
  if (m.elder) flags |= MOBX_FLAG.ELDER;
  if (m.tame) flags |= MOBX_FLAG.TAME;
  if (m.angry || (m.type === 58 && (m.anger || 0) > 0)) flags |= MOBX_FLAG.ANGRY;
  if (m.noClip) flags |= MOBX_FLAG.NOCLIP;
  if (m.shouldered) flags |= MOBX_FLAG.SHOULDERED;
  if (m.hasChest) flags |= MOBX_FLAG.HASCHEST;
  if (m.riding !== undefined && m.riding !== null && m.riding >= 0) flags |= MOBX_FLAG.RIDING;
  if ((m.customName || m.name) && !m.persisted) flags |= MOBX_FLAG.PERSISTNAME;
  e[MOBX.FLAGS] = flags;
  const mty = m.type | 0;
  if (mty >= 121 && mty <= 159) {
    addedWriteFields(mty, e, m);
    e[MOBX.AI_STATE] = addedStateCode(mty, m.aiState);
    e[MOBX.AI_TIMER] = num(m.aiT);
    e[MOBX.AI_CD] = num(m.aiCd);
    e[MOBX.AI_CD2] = num(m.aiCd2);
    e[MOBX.AI_VAR] = num(m.aiVar);
    e[MOBX.AI_X] = num(m.aiX);
    e[MOBX.AI_Z] = num(m.aiZ);
    e[MOBX.AI_ANGER] = num(m.aiAnger);
    e[MOBX.AI_HOME] = typeof m.homeY === 'number' && Number.isFinite(m.homeY) ? m.homeY : -99999;
    e[MOBX.RESERVED] = num(m.sndAmbientT);
    return e;
  }
  e[MOBX.CARRIED] = num(m.carried);
  e[MOBX.FLEECE] = m.fleece === undefined ? 0 : num(m.fleece);
  e[MOBX.CATTYPE] = num(m.catType);
  e[MOBX.PROF] = num(m.prof);
  e[MOBX.TRADESEED] = num(m.tradeSeed);
  e[MOBX.WILLING] = m.willing ? 1 : 0;
  e[MOBX.TARGET] = num(m.target);
  e[MOBX.OWNER] = num(m.owner);
  e[MOBX.TELECD] = num(m.teleCd);
  e[MOBX.THROWCD] = num(m.throwCd);
  e[MOBX.DRINKCD] = num(m.drinkCd);
  e[MOBX.BEAMCD] = num(m.beamCd);
  e[MOBX.SPELLCD] = num(m.spellCd);
  e[MOBX.BURST] = num(m.burst);
  e[MOBX.BURSTT] = num(m.burstT);
  e[MOBX.GRAZET] = num(m.grazeT);
  e[MOBX.DOORT] = num(m.doorT);
  e[MOBX.DOORSTAGE] = m.doorStage === undefined ? -1 : num(m.doorStage);
  e[MOBX.RIDER] = num(m.rider);
  e[MOBX.RIDEROF] = num(m.riderOf);
  e[MOBX.RIDING] = m.riding === undefined || m.riding === null ? -1 : num(m.riding);
  e[MOBX.LIFE] = num(m.life);
  e[MOBX.PHASE] = num(m.phase);
  e[MOBX.SWOOPCD] = num(m.swoopCd);
  e[MOBX.HITCD] = num(m.hitCd);
  e[MOBX.STRENGTH] = num(m.strength);
  e[MOBX.COAT] = num(m.coat);
  e[MOBX.VARIANT] = num(m.variant);
  e[MOBX.ARMOR] = num(m.armor);
  e[MOBX.MOIST] = num(m.moist);
  e[MOBX.PUFF] = num(m.puff);
  e[MOBX.DIGT] = num(m.digT);
  if (m.homeBeach && typeof m.homeBeach === 'object') {
    e[MOBX.HOMEX] = num(m.homeBeach.x);
    e[MOBX.HOMEZ] = num(m.homeBeach.z);
  }
  e[MOBX.HASEGG] = m.hasEgg ? 1 : 0;
  e[MOBX.PHANTOMSIZE] = num(m.phantomSize);
  e[MOBX.TEMPER] = num(m.temper);
  e[MOBX.MAXTEMPER] = num(m.maxTemper);
  let fx = 0;
  try {
    if (m.effects && typeof m.effects.has === 'function') {
      if (m.effects.has(19)) fx |= 1 << 0;
      if (m.effects.has(20)) fx |= 1 << 1;
      if (m.effects.has(10)) fx |= 1 << 2;
      if (m.effects.has(1)) fx |= 1 << 3;
      if (m.effects.has(2)) fx |= 1 << 4;
    }
  } catch { }
  e[MOBX.EFFECTS] = fx;
  e[MOBX.FXTIMER] = num(m.fxTimer);
  e[MOBX.SPITCD] = num(m.spitCd);
  e[MOBX.SHOOTCD] = num(m.shootCd);
  e[MOBX.FLYPHASE] = num(m.flyPhase);
  e[MOBX.FLYT] = num(m.flyT);
  // 26.3 added-mob AI state slots (numeric fields shared with the Rust kernel).
  // Only added mobs (121..159) and the legacy shulker (69) use these slots;
  // every other legacy mob keeps the old layout (indices 47..63 stay 0 so the
  // Rust kernel's legacy special fields such as X_OUTT/X_WPX are untouched).
  const ty = m.type | 0;
  if (ty === 69) {
    e[MOBX.AI_STATE] = typeof m.aiState === 'number' && Number.isFinite(m.aiState) ? m.aiState : 0;
    e[MOBX.AI_TIMER] = num(m.aiT);
    e[MOBX.AI_CD] = num(m.aiCd);
    e[MOBX.AI_CD2] = num(m.aiCd2);
    e[MOBX.AI_VAR] = num(m.aiVar);
    e[MOBX.AI_X] = num(m.aiX);
    e[MOBX.AI_Z] = num(m.aiZ);
    e[MOBX.AI_ANGER] = num(m.aiAnger);
    e[MOBX.AI_HOME] = typeof m.homeY === 'number' && Number.isFinite(m.homeY) ? m.homeY : -99999;
  }
  return e;
}

const MOB_NUM_FIELDS = [
  [MOB.X, 'x'], [MOB.Y, 'y'], [MOB.Z, 'z'], [MOB.YAW, 'yaw'], [MOB.VX, 'vx'], [MOB.VY, 'vy'], [MOB.VZ, 'vz'],
  [MOB.HEALTH, 'health'], [MOB.AGE, 'age'], [MOB.ATKCD, 'atkCd'], [MOB.WANDERT, 'wanderT'], [MOB.WX, 'wx'],
  [MOB.WZ, 'wz'], [MOB.PANIC, 'panic'], [MOB.ANGER, 'anger'], [MOB.LOVE, 'love'], [MOB.COOL, 'cool'],
  [MOB.BABY, 'baby'], [MOB.RABBITTYPE, 'rabbitType'], [MOB.BURNT, 'burnT'], [MOB.DROWNT, 'drownT'], [MOB.LEAPCD, 'leapCd'],
];

// Apply a Rust row (+ optional extras row) back to a live mob object.
export function rowToMob(row, m, extra) {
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
  const mty = m.type | 0;
  if (extra && extra.length >= MOBX.LEN && mty >= 121 && mty <= 159) {
    const f = extra[MOBX.FLAGS] | 0;
    m.sitting = !!(f & MOBX_FLAG.SITTING);
    m.saddled = !!(f & MOBX_FLAG.SADDLED);
    m.elder = !!(f & MOBX_FLAG.ELDER);
    m.hasChest = !!(f & MOBX_FLAG.HASCHEST);
    m.shouldered = !!(f & MOBX_FLAG.SHOULDERED);
    if (f & MOBX_FLAG.TAME) m.tame = true;
    if (f & MOBX_FLAG.NOCLIP) m.noClip = true;
    addedReadFields(mty, extra, m);
    m.aiState = addedStateName(mty, extra[MOBX.AI_STATE]);
    m.aiT = extra[MOBX.AI_TIMER];
    m.aiCd = extra[MOBX.AI_CD];
    m.aiCd2 = extra[MOBX.AI_CD2];
    m.aiVar = extra[MOBX.AI_VAR];
    m.aiX = extra[MOBX.AI_X];
    m.aiZ = extra[MOBX.AI_Z];
    m.aiAnger = extra[MOBX.AI_ANGER];
    if (mty !== 132 && extra[MOBX.AI_HOME] > -90000) m.homeY = extra[MOBX.AI_HOME];
    if (extra[MOBX.RESERVED] > 0) m.sndAmbientT = extra[MOBX.RESERVED];
    return m;
  }
  if (extra && extra.length >= MOBX.LEN) {
    const f = extra[MOBX.FLAGS] | 0;
    m.charged = !!(f & MOBX_FLAG.CHARGED);
    m.sitting = !!(f & MOBX_FLAG.SITTING);
    m.sheared = !!(f & MOBX_FLAG.SHEARED);
    m.saddled = !!(f & MOBX_FLAG.SADDLED);
    m.elder = !!(f & MOBX_FLAG.ELDER);
    m.shouldered = !!(f & MOBX_FLAG.SHOULDERED);
    m.hasChest = !!(f & MOBX_FLAG.HASCHEST);
    if (f & MOBX_FLAG.TAME) m.tame = true;
    if (f & MOBX_FLAG.NOCLIP) m.noClip = true;
    if (f & MOBX_FLAG.ANGRY) { if (m.type === 58) m.angry = true; }
    else if (m.type === 58) m.angry = false;
    m.carried = extra[MOBX.CARRIED] || 0;
    if (extra[MOBX.FLEECE] !== undefined) m.fleece = extra[MOBX.FLEECE];
    m.catType = extra[MOBX.CATTYPE];
    m.prof = extra[MOBX.PROF];
    m.tradeSeed = extra[MOBX.TRADESEED];
    m.willing = !!extra[MOBX.WILLING];
    m.target = extra[MOBX.TARGET] || 0;
    m.owner = extra[MOBX.OWNER] || null;
    m.teleCd = extra[MOBX.TELECD];
    m.throwCd = extra[MOBX.THROWCD];
    m.drinkCd = extra[MOBX.DRINKCD];
    m.beamCd = extra[MOBX.BEAMCD];
    m.spellCd = extra[MOBX.SPELLCD];
    m.burst = extra[MOBX.BURST];
    m.burstT = extra[MOBX.BURSTT];
    m.grazeT = extra[MOBX.GRAZET];
    m.doorT = extra[MOBX.DOORT];
    m.doorStage = extra[MOBX.DOORSTAGE];
    m.rider = extra[MOBX.RIDER] > 0 ? extra[MOBX.RIDER] : 0;
    m.riderOf = extra[MOBX.RIDEROF] > 0 ? extra[MOBX.RIDEROF] : 0;
    if (extra[MOBX.RIDING] >= 0) m.riding = extra[MOBX.RIDING];
    else if (m.riding === undefined) m.riding = -1;
    m.life = extra[MOBX.LIFE];
    m.phase = extra[MOBX.PHASE];
    m.swoopCd = extra[MOBX.SWOOPCD];
    m.hitCd = extra[MOBX.HITCD];
    m.strength = extra[MOBX.STRENGTH];
    m.coat = extra[MOBX.COAT];
    m.variant = extra[MOBX.VARIANT];
    m.armor = extra[MOBX.ARMOR];
    m.moist = extra[MOBX.MOIST];
    m.puff = extra[MOBX.PUFF];
    m.digT = extra[MOBX.DIGT];
    if (m.homeBeach && typeof m.homeBeach === 'object') {
      m.homeBeach.x = extra[MOBX.HOMEX];
      m.homeBeach.z = extra[MOBX.HOMEZ];
    } else if (m.type === 102) {
      m.homeBeach = { x: extra[MOBX.HOMEX], z: extra[MOBX.HOMEZ] };
    }
    m.hasEgg = !!extra[MOBX.HASEGG];
    m.phantomSize = extra[MOBX.PHANTOMSIZE];
    m.temper = extra[MOBX.TEMPER];
    m.maxTemper = extra[MOBX.MAXTEMPER];
    m.spitCd = extra[MOBX.SPITCD];
    m.shootCd = extra[MOBX.SHOOTCD];
    m.flyPhase = extra[MOBX.FLYPHASE];
    m.flyT = extra[MOBX.FLYT];
    if ((m.type >= 121 && m.type <= 159) || m.type === 69) {
      m.aiState = extra[MOBX.AI_STATE];
      m.aiT = extra[MOBX.AI_TIMER];
      m.aiCd = extra[MOBX.AI_CD];
      m.aiCd2 = extra[MOBX.AI_CD2];
      m.aiVar = extra[MOBX.AI_VAR];
      m.aiX = extra[MOBX.AI_X];
      m.aiZ = extra[MOBX.AI_Z];
      m.aiAnger = extra[MOBX.AI_ANGER];
      if (extra[MOBX.AI_HOME] > -90000) m.homeY = extra[MOBX.AI_HOME];
      if (m.type === 69) {
        // shulker metadata mirrors: DATA_PEEK_ID (aiT) and DATA_COLOR_ID (aiVar)
        m.peek = extra[MOBX.AI_TIMER];
        m.color = extra[MOBX.AI_VAR];
      }
    }
  }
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
    row[PROJ.FROMPLAYER] = a.fromPlayer === undefined ? 1 : (a.fromPlayer ? 1 : 0);
    row[PROJ.CREATIVE] = a.creative ? 1 : 0;
    row[PROJ.SLOW] = a.slow ? 1 : 0;
    row[PROJ.OWNER] = a.owner === undefined || a.owner === null ? 0 : num(a.owner);
  } else if (kind === 5) {
    row[PROJ.LIFE] = a.life === undefined ? 20 : num(a.life);
  }
  return row;
}

// Companion projectile extras row (stride 8): [itemId, itemDamage, potion,
// spectral, punch, flame, bane, crit].
export function projectileToExtra(a, kind = 0) {
  const e = new Array(8).fill(0);
  if (!a) return e;
  const it = a.item || {};
  if (kind === 0) {
    e[0] = it.id === undefined ? 262 : num(it.id);
    e[1] = num(it.damage);
    e[2] = a.potion === null || a.potion === undefined ? 0 : num(a.potion);
    e[3] = a.spectral ? 1 : 0;
    e[4] = num(a.punch);
    e[5] = num(a.flame);
    e[6] = num(a.bane);
    e[7] = a.crit ? 1 : 0;
  }
  return e;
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
    case 3: {
      // Fields 8..11 extend the original drop row with NBT without changing
      // the 12-double event ABI: field 8 kind (0 none, 1 enchant list),
      // 9 enchantment id, 10 level, 11 key (1 StoredEnchantments, 2 ench).
      let nbt = null;
      const nbtKind = ev[8] | 0;
      if (nbtKind === 1) {
        const key = (ev[11] | 0) === 2 ? 'ench' : 'StoredEnchantments';
        nbt = { [key]: [{ id: ev[9] | 0, lvl: ev[10] | 0 }] };
      }
      return {
        kind: 'spawnDrop', itemId: ev[1], count: ev[2], x: ev[3], y: ev[4], z: ev[5],
        damage: ev[6] || 0, potion: ev[7] || 0, nbt,
      };
    }
    case 4:
      return {
        kind: 'fireArrow', x: ev[1], y: ev[2], z: ev[3], dx: ev[4], dy: ev[5], dz: ev[6],
        speed: ev[7], inaccuracy: ev[8], baseDamage: ev[9], owner: ev[10], slow: !!ev[11],
      };
    case 5:
      return { kind: 'explode', x: ev[1], y: ev[2], z: ev[3], radius: ev[4], sourceId: ev[5] };
    case 6:
      return { kind: 'arrowPickup', itemId: ev[1], damage: ev[2] || 0, potion: ev[3] || 0 };
    case 7:
      return { kind: 'snowHit', kindCode: ev[1], x: ev[2], y: ev[3], z: ev[4], mobId: ev[5] || 0 };
    case 8:
      return { kind: 'pearlHit', x: ev[1], y: ev[2], z: ev[3] };
    case 9:
      return { kind: 'potionHit', x: ev[1], y: ev[2], z: ev[3] };
    case 10:
      return { kind: 'itemPickup', itemId: ev[1], damage: ev[2] };
    case 11:
      return { kind: 'death', mobId: ev[1], mobType: ev[2], x: ev[3], y: ev[4], z: ev[5], flags: ev[6] | 0, killedByPlayer: !!ev[7] };
    case 12:
      return { kind: 'fireball', x: ev[1], y: ev[2], z: ev[3], vx: ev[4], vy: ev[5], vz: ev[6], power: ev[7], ownerId: ev[8], fireKind: ev[9] | 0 };
    case 13:
      return { kind: 'teleport', mobId: ev[1], x: ev[2], y: ev[3], z: ev[4], yaw: ev[5] || 0 };
    case 14:
      return { kind: 'setBlock', x: ev[1], y: ev[2], z: ev[3], state: ev[4] | 0 };
    case 15:
      return { kind: 'potionThrow', x: ev[1], y: ev[2], z: ev[3], vx: ev[4], vy: ev[5], vz: ev[6], itemId: ev[7], damage: ev[8] | 0, ownerId: ev[9] };
    case 16:
      return { kind: 'hurtMob', targetId: ev[1] | 0, amount: ev[2], attackerId: ev[3] | 0 };
    case 17:
      return { kind: 'sound', soundCode: ev[1] | 0, x: ev[2], y: ev[3], z: ev[4], volume: ev[5] || 1, pitch: ev[6] || 1 };
    case 18:
      return { kind: 'meta', mobId: ev[1] | 0, metaKind: ev[2] | 0, value: ev[3] };
    case 19:
      return { kind: 'entitySound', mobId: ev[1] | 0, action: ev[2] | 0, pitch: ev[3], jitter: ev[4], explicit: ev[5] | 0 };
    case 20:
      return { kind: 'playerVelocity', x: ev[1], y: ev[2], z: ev[3] };
    case 21:
      return { kind: 'addPlayerItem', itemId: ev[1] | 0, count: ev[2] | 0 };
    case 22:
      return { kind: 'hurtMobAt', targetId: ev[1] | 0, amount: ev[2], x: ev[3], z: ev[4] };
    case 23:
      return { kind: 'gameState', reason: ev[1] | 0, value: ev[2] | 0 };
    case 24:
      return { kind: 'removeMob', mobId: ev[1] | 0 };
    case 26:
      return {
        kind: 'fireArrow', x: ev[1], y: ev[2], z: ev[3], dx: ev[4], dy: ev[5], dz: ev[6],
        speed: ev[7], inaccuracy: ev[8], baseDamage: ev[9], owner: ev[10],
        slow: !!(ev[11] & 1), poison: (ev[11] & 2) ? 200 : 0, suppressAuto: !!(ev[11] & 4),
      };
    case 28:
      return { kind: 'damagePlayerPlain', amount: ev[1], attackerId: ev[2] | 0, magic: !!ev[3] };
    case 29:
      return { kind: 'damagePlayerPlain', amount: ev[1], attackerId: ev[2] | 0, magic: !!ev[3], force: true };
    case 30:
      return { kind: 'entityStatus', mobId: ev[1] | 0, status: ev[2] | 0 };
    case 31:
      return { kind: 'setMobField', mobId: ev[1] | 0, code: ev[2] | 0, value: ev[3] };
    default:
      return { kind: 'unknown', raw: ev };
  }
}

export function isNightTime(time) {
  const t = ((Math.floor(time) % 24000) + 24000) % 24000;
  return t > 13000 && t < 23000;
}

export default {
  SUPPORTED_MOB_TYPES, ADDED_MOB_TYPES, ADDED_MOB_RUST_READY, isAddedMobRustReady,
  MOBX, MOBX_FLAG, mobEligible, mobToRow, mobToExtras, rowToMob,
  itemToRow, rowToItem, projectileToRow, projectileToExtra, projectileApplyRow, eventToLive, isNightTime,
};
