// entityMetadata263.js — real 26.3 entity metadata access and value helpers.
//
// Data source: app/js/world/entity-metadata263-data.js, generated from the
// official 26.3 client.jar (SynchedEntityData.defineId / ClassTreeIdRegistry
// and the 44 EntityDataSerializers in registration order) by
// tools/build-entity-metadata263.mjs.
//
// Local packets (entity_metadata, spawn packets) keep a plain map
// { <26.3 index>: value }. Values use the plain shapes described below, one
// shape for each of the 44 real 26.3 serializers:
//   BYTE/INT/LONG/FLOAT -> number; STRING -> string; COMPONENT -> string or
//   component object; OPTIONAL_COMPONENT -> null | string | object;
//   ITEM_STACK -> null | stack object; BOOLEAN -> boolean;
//   ROTATIONS/BLOCK_POS/VECTOR3 -> {x,y,z}; OPTIONAL_BLOCK_POS -> null|{x,y,z};
//   DIRECTION -> 0..5; OPTIONAL_LIVING_ENTITY_REFERENCE -> null | number | uuid;
//   BLOCK_STATE -> state id int; OPTIONAL_BLOCK_STATE -> null | state id int;
//   PARTICLE -> {id,...}; PARTICLES -> array; VILLAGER_DATA ->
//   {type,profession,level}; OPTIONAL_UNSIGNED_INT -> null | number;
//   POSE -> ordinal int; variant serializers -> holder id int | name string;
//   OPTIONAL_GLOBAL_POS -> null | {dimension,x,y,z}; PAINTING_VARIANT -> id |
//   variant name; enum states -> ordinal int; QUATERNION -> {x,y,z,w};
//   RESOLVABLE_PROFILE -> {uuid,name,properties}; HUMANOID_ARM -> 0|1;
//   DYE_COLOR -> 0..15.

import DEFAULT_DATA from './entity-metadata263-data.js';
import { VARIANT_SERIALIZER_REGISTRY263, defaultVariantId263 } from './entityVariants263.js';

let DATA263 = DEFAULT_DATA;

// Replace the active data table (tests and tools use this; normal code uses
// the generated data module).
export function setEntityMetadataData263(data) {
  DATA263 = data || DEFAULT_DATA;
  _ser = buildSerializers();
  METADATA_SERIALIZERS263 = _ser.list;
  METADATA_SERIALIZER_BY_ID263 = _ser.byId;
  METADATA_SERIALIZER_ID263 = _ser.byName;
  _entriesCache.clear();
  _aliasCache.clear();
  _rebuildIndexes();
  return DATA263;
}

export function entityMetadataData263() { return DATA263; }

// ---- 44 serializers (real 26.3 registration order) -------------------------

function buildSerializers() {
  const src = (DATA263 && DATA263.serializers) || [];
  const byId = new Array(44).fill(null);
  const byName = Object.create(null);
  const list = [];
  for (const s of src) {
    const e = Object.freeze({ id: s.id, name: s.name });
    list.push(e);
    if (s.id >= 0 && s.id < 44) byId[s.id] = s.name;
    byName[s.name] = s.id;
  }
  return { list: Object.freeze(list), byId: Object.freeze(byId), byName: Object.freeze(byName) };
}

let _ser = buildSerializers();
export let METADATA_SERIALIZERS263 = _ser.list;
export let METADATA_SERIALIZER_BY_ID263 = _ser.byId;
export let METADATA_SERIALIZER_ID263 = _ser.byName;
export const METADATA_SERIALIZER_COUNT263 = 44;

// Canonical serializer names in real 26.3 id order. Used as a fallback when a
// test swaps in partial data tables.
export const SERIALIZER_NAMES263 = Object.freeze([
  'BYTE', 'INT', 'LONG', 'FLOAT', 'STRING', 'COMPONENT', 'OPTIONAL_COMPONENT',
  'ITEM_STACK', 'BOOLEAN', 'ROTATIONS', 'BLOCK_POS', 'OPTIONAL_BLOCK_POS',
  'DIRECTION', 'OPTIONAL_LIVING_ENTITY_REFERENCE', 'BLOCK_STATE',
  'OPTIONAL_BLOCK_STATE', 'PARTICLE', 'PARTICLES', 'VILLAGER_DATA',
  'OPTIONAL_UNSIGNED_INT', 'POSE', 'CAT_VARIANT', 'CAT_SOUND_VARIANT',
  'COW_VARIANT', 'COW_SOUND_VARIANT', 'WOLF_VARIANT', 'WOLF_SOUND_VARIANT',
  'FROG_VARIANT', 'PIG_VARIANT', 'PIG_SOUND_VARIANT', 'CHICKEN_VARIANT',
  'CHICKEN_SOUND_VARIANT', 'ZOMBIE_NAUTILUS_VARIANT', 'OPTIONAL_GLOBAL_POS',
  'PAINTING_VARIANT', 'SNIFFER_STATE', 'ARMADILLO_STATE', 'COPPER_GOLEM_STATE',
  'WEATHERING_COPPER_STATE', 'VECTOR3', 'QUATERNION', 'RESOLVABLE_PROFILE',
  'HUMANOID_ARM', 'DYE_COLOR',
]);

export const VARIANT_SERIALIZERS263 = Object.freeze(new Set([
  'CAT_VARIANT', 'CAT_SOUND_VARIANT', 'COW_VARIANT', 'COW_SOUND_VARIANT',
  'WOLF_VARIANT', 'WOLF_SOUND_VARIANT', 'FROG_VARIANT', 'PIG_VARIANT',
  'PIG_SOUND_VARIANT', 'CHICKEN_VARIANT', 'CHICKEN_SOUND_VARIANT',
  'ZOMBIE_NAUTILUS_VARIANT', 'PAINTING_VARIANT',
]));

export const STATE_ENUM_SERIALIZERS263 = Object.freeze(new Set([
  'SNIFFER_STATE', 'ARMADILLO_STATE', 'COPPER_GOLEM_STATE', 'WEATHERING_COPPER_STATE',
]));

// ---- flag / enum constants (26.3 source) ------------------------------------

// Entity.DATA_SHARED_FLAGS_ID bits (Entity.java 26.3).
export const SHARED_FLAGS263 = Object.freeze({
  ON_FIRE: 1, SHIFT_KEY_DOWN: 2, SPRINTING: 8, SWIMMING: 16,
  INVISIBLE: 32, GLOWING: 64, FALL_FLYING: 128,
});

// LivingEntity.DATA_LIVING_ENTITY_FLAGS bits (LivingEntity.java 26.3 lines 184-186).
export const LIVING_FLAGS263 = Object.freeze({
  IS_USING: 1, OFF_HAND: 2, SPIN_ATTACK: 4,
  HAND_STATE_MASK: 3,
});

// Mob.DATA_MOB_FLAGS_ID bits (Mob.java 26.3).
export const MOB_FLAGS263 = Object.freeze({
  NO_AI: 1, LEFT_HANDED: 2, AGGRESSIVE: 4,
});

// Pose enum ids (Pose.java 26.3: STANDING(0) .. INHALING(17)).
export const POSE_NAMES263 = Object.freeze([
  'standing', 'fall_flying', 'sleeping', 'swimming', 'spin_attack',
  'crouching', 'long_jumping', 'dying', 'croaking', 'using_tongue',
  'sitting', 'roaring', 'sniffing', 'emerging', 'digging', 'sliding',
  'shooting', 'inhaling',
]);
export const POSE263 = Object.freeze(Object.fromEntries(
  POSE_NAMES263.flatMap((n, i) => [[n.toUpperCase(), i], [n, i]])));

// Direction enum ids (Direction.java: DOWN, UP, NORTH, SOUTH, WEST, EAST).
export const DIRECTION263 = Object.freeze({
  DOWN: 0, UP: 1, NORTH: 2, SOUTH: 3, WEST: 4, EAST: 5,
  down: 0, up: 1, north: 2, south: 3, west: 4, east: 5,
});
export const DIRECTION_NAMES263 = Object.freeze(['down', 'up', 'north', 'south', 'west', 'east']);

// HumanoidArm enum ids.
export const HUMANOID_ARM263 = Object.freeze({ LEFT: 0, RIGHT: 1, left: 0, right: 1 });

// 16 DyeColor ids (DyeColor.java order).
export const DYE_COLOR_NAMES263 = Object.freeze([
  'white', 'orange', 'magenta', 'light_blue', 'yellow', 'lime', 'pink', 'gray',
  'light_gray', 'cyan', 'purple', 'blue', 'brown', 'green', 'red', 'black',
]);
export const DYE_COLOR263 = Object.freeze(Object.fromEntries(
  DYE_COLOR_NAMES263.flatMap((n, i) => [[n.toUpperCase(), i], [n, i]])));

// Villager data levels (VillagerData: 1..5).
export const VILLAGER_LEVEL263 = Object.freeze({ MIN: 1, MAX: 5 });

// ---- entity index tables -----------------------------------------------------

let _entities = (DATA263 && DATA263.entities) || {};
let _classes = (DATA263 && DATA263.classes) || {};
let _classToEntity = Object.create(null);
const _entriesCache = new Map();
const _aliasCache = new Map();

function _rebuildIndexes() {
  _entities = (DATA263 && DATA263.entities) || {};
  _classes = (DATA263 && DATA263.classes) || {};
  _classToEntity = Object.create(null);
  for (const [name, info] of Object.entries(_entities)) {
    if (info && info.class && !(info.class in _classToEntity)) _classToEntity[info.class] = name;
  }
}

_rebuildIndexes();

export const METADATA_CLASSES263 = new Proxy({}, { get: (_, k) => _classes[k] });
export const METADATA_ENTITIES263 = new Proxy({}, { get: (_, k) => _entities[k] });

function flattenClass(cls) {
  const chain = [];
  const seen = new Set();
  let cur = cls;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const info = _classes[cur];
    if (!info) break;
    chain.unshift({ cls: cur, fields: info.fields || [] });
    cur = info.super || null;
  }
  const out = [];
  for (const part of chain) {
    for (const f of part.fields) {
      const serializer = f.serializer || SERIALIZER_NAMES263[f.serializerId] || 'BYTE';
      out.push({
        index: out.length,
        field: f.name || f.field,
        serializer,
        serializerId: f.serializerId ?? METADATA_SERIALIZER_ID263[serializer] ?? 0,
        class: part.cls,
      });
    }
  }
  return out;
}

function normalizeEntityKey(key) {
  if (typeof key !== 'string') return '';
  let k = key.trim();
  if (k.startsWith('minecraft:')) k = k.slice(10);
  return k;
}

// Any entity name (bare or minecraft:), an internal class name, or a class
// name with dots/slashes. Returns the metadata entry list with final indices.
export function entityMetadataEntries263(nameOrClass) {
  if (!nameOrClass || typeof nameOrClass !== 'string') return [];
  const raw = nameOrClass.trim();
  const cached = _entriesCache.get(raw);
  if (cached) return cached;
  let out = [];
  if (raw.includes('/') || raw.includes('$')) {
    // Class name.
    if (_classes[raw]) out = flattenClass(raw);
  } else {
    const name = normalizeEntityKey(raw);
    const ent = _entities[name] || _entities[raw];
    if (ent) {
      if (Array.isArray(ent.entries) && ent.entries.length) {
        out = ent.entries.map((e, i) => ({
          index: e.index ?? i,
          field: e.field || e.name,
          serializer: e.serializer,
          serializerId: e.serializerId ?? METADATA_SERIALIZER_ID263[e.serializer] ?? 0,
          class: e.class || ent.class || null,
        }));
      } else if (ent.class && _classes[ent.class]) {
        out = flattenClass(ent.class);
      }
    } else if (_classes[raw]) {
      out = flattenClass(raw);
    } else {
      // Case-insensitive entity name / class simple-name fallback.
      const lower = name.toLowerCase();
      for (const [k, info] of Object.entries(_entities)) {
        if (k.toLowerCase() === lower) {
          out = entityMetadataEntries263(k);
          break;
        }
        if (info && info.class) {
          const simple = info.class.split('/').pop().split('.').pop().toLowerCase();
          if (simple === lower) { out = entityMetadataEntries263(k); break; }
        }
      }
      if (!out.length) {
        for (const cls of Object.keys(_classes)) {
          if (cls.toLowerCase() === raw.toLowerCase() || cls.split('/').pop().toLowerCase() === raw.toLowerCase()) {
            out = flattenClass(cls);
            break;
          }
        }
      }
    }
  }
  _entriesCache.set(raw, out);
  return out;
}

export function entityMetadataClass263(nameOrClass) {
  if (!nameOrClass) return null;
  const raw = String(nameOrClass).trim();
  if (_classes[raw]) return raw;
  const name = normalizeEntityKey(raw);
  if (_entities[name] && _entities[name].class) return _entities[name].class;
  const entries = entityMetadataEntries263(raw);
  return entries.length ? entries[0].class : null;
}

// Alias for a DATA_* field: DATA_HEALTH_ID -> health, DATA_SHARED_FLAGS_ID ->
// shared_flags, DATA_ITEM -> item.
export function metadataFieldAlias263(field) {
  if (typeof field !== 'string') return '';
  let f = field.trim();
  const cached = _aliasCache.get(f);
  if (cached !== undefined) return cached;
  const orig = f;
  if (f.startsWith('DATA_')) f = f.slice(5);
  f = f.toLowerCase();
  if (f.endsWith('_id')) f = f.slice(0, -3);
  _aliasCache.set(orig, f);
  return f;
}

function aliasKeysFor(entry) {
  const field = entry.field || '';
  const alias = metadataFieldAlias263(field);
  const keys = new Set([
    field, field.toLowerCase(), alias, alias + '_id',
    'data_' + alias, 'data_' + alias + '_id',
  ]);
  // Common spelling variations.
  if (alias === 'living_flags' || alias === 'living_entity_flags') {
    keys.add('living_flags'); keys.add('living_entity_flags');
  }
  if (alias === 'shared_flags' || alias === 'entity_flags' || alias === 'flags') {
    keys.add('flags'); keys.add('entity_flags'); keys.add('shared_flags');
  }
  if (alias === 'effect_particles' || alias === 'effect_color') {
    keys.add('effect_particles'); keys.add('effect_color'); keys.add('effect_colour');
  }
  // Short spelling aliases used by server/client code.
  const extras = {
    air_supply: ['air'],
    custom_name: ['name'],
    custom_name_visible: ['name_visible', 'customnamevisible'],
    owneruuid: ['owner', 'owner_uuid'],
    collar_color: ['collar', 'collar_colour'],
    carry_state: ['carried_block', 'carried', 'carry_block'],
    id_size: ['size'],
    swell_dir: ['swell', 'swelling', 'swell_direction'],
    is_powered: ['powered', 'charged'],
    is_ignited: ['ignited'],
    id_custom_display_block: ['custom_display_block', 'display_block'],
    id_display_offset: ['display_offset'],
    id_paddle_left: ['paddle_left'],
    id_paddle_right: ['paddle_right'],
    id_hurt: ['hurt'],
    id_hurtdir: ['hurt_dir', 'hurtdir'],
    id_damage: ['damage'],
    hooked_entity: ['hooked'],
    translation: ['translation_id'],
    scale: ['scale_id'],
    left_rotation: ['left_rotation_id'],
    right_rotation: ['right_rotation_id'],
    billboard_render_constraints: ['billboard', 'billboard_id'],
    brightness_override: ['brightness', 'brightness_id'],
    view_range: ['view_range_id'],
    shadow_radius: ['shadow_radius_id'],
    shadow_strength: ['shadow_strength_id'],
    width: ['width_id'],
    height: ['height_id'],
    glow_color_override: ['glow_color', 'glow_colour', 'glow_color_id'],
    item_stack: ['display_item'],
    item_display: ['item_display_context', 'item_transform'],
    block_state: ['block_state_id', 'display_block_state'],
    text: ['text_id', 'display_text'],
    line_width: ['line_width_id'],
    background_color: ['background', 'background_id'],
    text_opacity: ['text_opacity_id'],
    style_flags: ['flags_style', 'style_flags_id'],
    player_main_hand: ['main_hand', 'main_arm'],
    player_mode_customisation: ['skin_flags', 'player_mode_customization', 'model_parts'],
    absorption: ['player_absorption'],
    score: ['player_score'],
    wool_id: ['wool'],
  };
  if (extras[alias]) for (const k of extras[alias]) keys.add(k);
  return keys;
}

function findEntry(entries, fieldOrAlias) {
  if (typeof fieldOrAlias === 'number') {
    return entries.find((e) => e.index === fieldOrAlias) || null;
  }
  if (typeof fieldOrAlias !== 'string') return null;
  const q = fieldOrAlias.trim();
  if (/^\d+$/.test(q)) return entries.find((e) => e.index === (q | 0)) || null;
  const ql = q.toLowerCase();
  for (const e of entries) {
    if (e.field === q) return e;
  }
  for (const e of entries) {
    if (aliasKeysFor(e).has(ql)) return e;
  }
  return null;
}

export function entityMetaEntry263(nameOrClass, fieldOrAlias) {
  return findEntry(entityMetadataEntries263(nameOrClass), fieldOrAlias);
}

export function entityMetaIndex263(nameOrClass, fieldOrAlias) {
  const e = entityMetaEntry263(nameOrClass, fieldOrAlias);
  return e ? e.index : -1;
}

export function entityMetaField263(nameOrClass, index) {
  const i = typeof index === 'string' && /^\d+$/.test(index) ? Number(index) : index;
  return findEntry(entityMetadataEntries263(nameOrClass), i);
}

// ---- serializer helpers ------------------------------------------------------

export function metadataSerializerName263(idOrName) {
  if (typeof idOrName === 'number') {
    if (idOrName >= 0 && idOrName < 44) return METADATA_SERIALIZER_BY_ID263[idOrName] || SERIALIZER_NAMES263[idOrName] || null;
    return null;
  }
  if (typeof idOrName === 'string') {
    const up = idOrName.trim().toUpperCase();
    if (up in METADATA_SERIALIZER_ID263) return up;
    // Case-insensitive and legacy alias names.
    for (const n of SERIALIZER_NAMES263) if (n.toUpperCase() === up) return n;
    if (up in SERIALIZER_ALIASES263) return SERIALIZER_NAMES263[SERIALIZER_ALIASES263[up]];
    return null;
  }
  return null;
}

// Registry name for a variant serializer (PAINTING_VARIANT -> painting_variant).
export function metadataVariantRegistry263(serializer) {
  const name = serializerNameStrict(serializer);
  return VARIANT_SERIALIZER_REGISTRY263[name] || null;
}

// Legacy / alternate serializer names accepted on input.
export const SERIALIZER_ALIASES263 = Object.freeze({
  VARINT: 1, INT: 1, BOOL: 8, BOOLEAN: 8, ROTATION: 9, POSITION: 10,
  OPT_POSITION: 11, OPT_UUID: 13, OPTIONAL_UUID: 13, BLOCKSTATE: 14,
  OPT_BLOCKSTATE: 15, NBT: 5, COMPONENT: 5, SLOT: 7, ITEM: 7,
  OPT_VARINT: 19, OPT_COMPONENT: 6, OPTIONAL_COMPONENT: 6, PARTICLE: 16,
  VILLAGER_DATA: 18, POSE: 20,
});

function serializerNameStrict(serializer) {
  const name = metadataSerializerName263(serializer);
  if (!name) throw new Error('Unknown 26.3 metadata serializer ' + serializer);
  return name;
}

function isPlainObject(v) { return v !== null && typeof v === 'object' && !Array.isArray(v); }
function isVec3(v) {
  if (Array.isArray(v)) return v.length === 3 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
  return isPlainObject(v) && ['x', 'y', 'z'].every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]));
}
function isVec4(v) {
  if (Array.isArray(v)) return v.length === 4 && v.every((n) => typeof n === 'number' && Number.isFinite(n));
  return isPlainObject(v) && ['x', 'y', 'z', 'w'].every((k) => typeof v[k] === 'number' && Number.isFinite(v[k]));
}
function isComponent(v) {
  return typeof v === 'string' || (isPlainObject(v) && Object.keys(v).length > 0);
}
function isUuid(v) {
  return typeof v === 'string' && /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(v);
}
function isItemStack(v) {
  if (!isPlainObject(v)) return false;
  if (v.empty === true) return true;
  if (v.count === 0) return true;
  const count = v.count;
  if (!Number.isInteger(count) || count < 1 || count > 99) return false;
  const id = v.id ?? v.itemId263 ?? v.item263Id;
  if (!Number.isInteger(id) || id < 0 || id > 65535) return false;
  // Slot-form component arrays, when present, must be arrays.
  if (v.added !== undefined && !Array.isArray(v.added)) return false;
  if (v.removed !== undefined && !Array.isArray(v.removed)) return false;
  return true;
}
function isParticle(v) {
  if (!isPlainObject(v)) return false;
  const id = v.id ?? v.particleId;
  return Number.isInteger(id) && id >= 0 && id <= 127;
}
function isVillagerData(v) {
  return isPlainObject(v) &&
    ['type', 'profession', 'level'].every((k) => Number.isInteger(v[k]) && v[k] >= 0);
}
function isOptionalGlobalPos(v) {
  if (!isPlainObject(v)) return false;
  const dim = v.dimension ?? v.dim;
  return (typeof dim === 'string' || Number.isInteger(dim)) &&
    ['x', 'y', 'z'].every((k) => Number.isInteger(v[k]));
}
function isProfile(v) {
  if (!isPlainObject(v)) return false;
  if (v.uuid !== undefined && v.uuid !== null && !isUuid(v.uuid)) return false;
  if (v.name !== undefined && typeof v.name !== 'string') return false;
  if (v.properties !== undefined && !Array.isArray(v.properties)) return false;
  return true;
}
function copyJSON(v) {
  if (Array.isArray(v)) return v.map(copyJSON);
  if (isPlainObject(v)) {
    const o = {};
    for (const [k, x] of Object.entries(v)) o[k] = copyJSON(x);
    return o;
  }
  return v;
}

// 26.3 serializer default values (fresh copy every call).
export function metadataDefault263(serializer) {
  const name = serializerNameStrict(serializer);
  switch (name) {
    case 'BYTE': case 'INT': case 'LONG': case 'FLOAT': return 0;
    case 'STRING': case 'COMPONENT': return '';
    case 'OPTIONAL_COMPONENT': return null;
    case 'ITEM_STACK': return null;
    case 'BOOLEAN': return false;
    case 'ROTATIONS': case 'BLOCK_POS': case 'VECTOR3': return { x: 0, y: 0, z: 0 };
    case 'OPTIONAL_BLOCK_POS': return null;
    case 'DIRECTION': return DIRECTION263.DOWN;
    case 'OPTIONAL_LIVING_ENTITY_REFERENCE': return null;
    case 'BLOCK_STATE': return 0;
    case 'OPTIONAL_BLOCK_STATE': return null;
    case 'PARTICLE': return { id: 0 };
    case 'PARTICLES': return [];
    case 'VILLAGER_DATA': return { type: 0, profession: 0, level: 1 };
    case 'OPTIONAL_UNSIGNED_INT': return null;
    case 'POSE': return POSE263.STANDING;
    case 'OPTIONAL_GLOBAL_POS': return null;
    case 'RESOLVABLE_PROFILE':
      return { uuid: '00000000-0000-0000-0000-000000000000', name: '', properties: [] };
    case 'QUATERNION': return { x: 0, y: 0, z: 0, w: 1 };
    case 'HUMANOID_ARM': return HUMANOID_ARM263.RIGHT;
    case 'DYE_COLOR': return 0;
    default:
      if (VARIANT_SERIALIZERS263.has(name)) {
        const reg = VARIANT_SERIALIZER_REGISTRY263[name];
        return reg ? defaultVariantId263(reg) : 0;
      }
      if (STATE_ENUM_SERIALIZERS263.has(name)) return 0;
      return null;
  }
}

function dirFromValue(v) {
  if (typeof v === 'string') {
    const i = DIRECTION_NAMES263.indexOf(v.trim().toLowerCase());
    if (i >= 0) return i;
    if (/^\d+$/.test(v.trim())) return Number(v.trim());
    return NaN;
  }
  if (isPlainObject(v) && Number.isInteger(v.id)) return v.id;
  return v;
}

function dyeFromValue(v) {
  if (typeof v === 'string') {
    const i = DYE_COLOR_NAMES263.indexOf(v.trim().toLowerCase());
    if (i >= 0) return i;
    if (/^\d+$/.test(v.trim())) return Number(v.trim());
    return NaN;
  }
  return v;
}

function poseFromValue(v) {
  if (typeof v === 'string') {
    const up = v.trim().toUpperCase();
    if (up in POSE263) return POSE263[up];
    if (/^\d+$/.test(up)) return Number(up);
    return NaN;
  }
  if (isPlainObject(v) && Number.isInteger(v.id)) return v.id;
  return v;
}

function armFromValue(v) {
  if (typeof v === 'string') {
    const up = v.trim().toUpperCase();
    if (up === 'LEFT' || up === 'LEFT_ARM') return 0;
    if (up === 'RIGHT' || up === 'RIGHT_ARM') return 1;
    if (/^\d+$/.test(up)) return Number(up);
    return NaN;
  }
  return v;
}

function vec3Out(v, integer) {
  const x = Array.isArray(v) ? v[0] : v.x;
  const y = Array.isArray(v) ? v[1] : v.y;
  const z = Array.isArray(v) ? v[2] : v.z;
  const n = (q) => (integer ? Math.trunc(q) : q);
  return { x: n(x), y: n(y), z: n(z) };
}

function variantOut(v) {
  if (typeof v === 'number') return Math.trunc(v);
  if (typeof v === 'string') {
    const s = v.trim();
    if (/^-?\d+$/.test(s)) return Number(s);
    return s.replace(/^minecraft:/, '');
  }
  if (isPlainObject(v)) {
    if (typeof v.name === 'string') return v.name.replace(/^minecraft:/, '');
    if (Number.isInteger(v.id)) return v.id;
  }
  return v;
}

// Convert a loosely typed input to the plain value shape. Throws TypeError
// when the value cannot be a value of this serializer.
export function metadataCoerce263(serializer, value) {
  const name = serializerNameStrict(serializer);
  switch (name) {
    case 'BYTE': {
      const n = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError('BYTE value: ' + JSON.stringify(value));
      const i = Math.trunc(n);
      if (i < -128 || i > 127) throw new RangeError('BYTE out of range: ' + i);
      return i;
    }
    case 'INT': {
      const n = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError('INT value: ' + JSON.stringify(value));
      const i = Math.trunc(n);
      if (i < -2147483648 || i > 2147483647) throw new RangeError('INT out of range: ' + i);
      return i;
    }
    case 'LONG': {
      let n = value;
      if (typeof n === 'bigint') {
        if (n < -9223372036854775808n || n > 9223372036854775807n) throw new RangeError('LONG out of range');
        return Number.isSafeInteger(Number(n)) ? Number(n) : n;
      }
      if (typeof n !== 'number' || !Number.isFinite(n) || Math.trunc(n) !== n) throw new TypeError('LONG value: ' + JSON.stringify(value));
      if (n < -9223372036854775808 || n > 9223372036854775807) throw new RangeError('LONG out of range');
      return n;
    }
    case 'FLOAT': {
      const n = typeof value === 'boolean' ? (value ? 1 : 0) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError('FLOAT value: ' + JSON.stringify(value));
      return Math.fround(n);
    }
    case 'STRING': {
      if (typeof value !== 'string') throw new TypeError('STRING value: ' + JSON.stringify(value));
      return value;
    }
    case 'COMPONENT': {
      if (typeof value === 'string') return value;
      if (isComponent(value)) return copyJSON(value);
      throw new TypeError('COMPONENT value: ' + JSON.stringify(value));
    }
    case 'OPTIONAL_COMPONENT': {
      if (value === null || value === undefined) return null;
      if (typeof value === 'string') return value;
      if (isComponent(value)) return copyJSON(value);
      throw new TypeError('OPTIONAL_COMPONENT value: ' + JSON.stringify(value));
    }
    case 'ITEM_STACK': {
      if (value === null || value === undefined) return null;
      if (!isPlainObject(value)) throw new TypeError('ITEM_STACK value');
      if (value.empty === true || value.count === 0) return null;
      if (!isItemStack(value)) throw new TypeError('ITEM_STACK value: ' + JSON.stringify(value));
      const out = { count: value.count | 0 };
      if (Array.isArray(value.added) || Array.isArray(value.removed)) {
        out.id = (value.id ?? value.item263Id ?? value.itemId263) | 0;
        out.added = copyJSON(value.added || []);
        out.removed = copyJSON(value.removed || []);
      } else {
        // Local stack shape: keep the fields the client uses.
        if (value.id !== undefined) out.id = value.id | 0;
        if (value.itemId263 !== undefined) out.itemId263 = value.itemId263 | 0;
        if (value.item263Id !== undefined) out.item263Id = value.item263Id | 0;
        if (value.damage !== undefined) out.damage = value.damage | 0;
        if (value.nbt !== undefined) out.nbt = value.nbt;
        if (value.added !== undefined) out.added = copyJSON(value.added);
        if (value.removed !== undefined) out.removed = copyJSON(value.removed);
      }
      return out;
    }
    case 'BOOLEAN': {
      if (typeof value === 'boolean') return value;
      if (value === 0 || value === 1) return !!value;
      throw new TypeError('BOOLEAN value: ' + JSON.stringify(value));
    }
    case 'ROTATIONS': {
      if (!isVec3(value)) throw new TypeError('ROTATIONS value');
      const o = vec3Out(value, false);
      return { x: Math.fround(o.x), y: Math.fround(o.y), z: Math.fround(o.z) };
    }
    case 'BLOCK_POS': {
      if (!isVec3(value)) throw new TypeError('BLOCK_POS value');
      const o = vec3Out(value, true);
      if (!Number.isInteger(o.x) || !Number.isInteger(o.y) || !Number.isInteger(o.z)) throw new TypeError('BLOCK_POS not integer');
      return o;
    }
    case 'OPTIONAL_BLOCK_POS': {
      if (value === null || value === undefined) return null;
      if (!isVec3(value)) throw new TypeError('OPTIONAL_BLOCK_POS value');
      return vec3Out(value, true);
    }
    case 'DIRECTION': {
      const d = dirFromValue(value);
      if (!Number.isInteger(d) || d < 0 || d > 5) throw new TypeError('DIRECTION value: ' + JSON.stringify(value));
      return d;
    }
    case 'OPTIONAL_LIVING_ENTITY_REFERENCE': {
      if (value === null || value === undefined) return null;
      if (typeof value === 'number' && Number.isInteger(value)) return value;
      if (isUuid(value)) return value.toLowerCase();
      if (isPlainObject(value)) {
        if (isUuid(value.uuid)) return value.uuid.toLowerCase();
        if (Number.isInteger(value.entityId)) return value.entityId;
        if (Number.isInteger(value.id)) return value.id;
      }
      throw new TypeError('OPTIONAL_LIVING_ENTITY_REFERENCE value: ' + JSON.stringify(value));
    }
    case 'BLOCK_STATE': {
      const v = isPlainObject(value) ? (value.id ?? value.stateId) : value;
      if (!Number.isInteger(v) || v < 0) throw new TypeError('BLOCK_STATE value: ' + JSON.stringify(value));
      return v;
    }
    case 'OPTIONAL_BLOCK_STATE': {
      if (value === null || value === undefined) return null;
      const v = isPlainObject(value) ? (value.id ?? value.stateId) : value;
      if (v === 0) return null;
      if (!Number.isInteger(v) || v < 0) throw new TypeError('OPTIONAL_BLOCK_STATE value: ' + JSON.stringify(value));
      return v;
    }
    case 'PARTICLE': {
      if (typeof value === 'number') return { id: value };
      if (!isParticle(value)) throw new TypeError('PARTICLE value: ' + JSON.stringify(value));
      const out = copyJSON(value);
      if (out.particleId !== undefined && out.id === undefined) out.id = out.particleId;
      return out;
    }
    case 'PARTICLES': {
      if (value === null || value === undefined) return [];
      if (!Array.isArray(value)) throw new TypeError('PARTICLES value');
      return value.map((p) => metadataCoerce263('PARTICLE', p));
    }
    case 'VILLAGER_DATA': {
      if (!isVillagerData(value)) {
        if (!isPlainObject(value)) throw new TypeError('VILLAGER_DATA value');
        const out = {
          type: value.type ?? value.villagerType ?? 0,
          profession: value.profession ?? 0,
          level: value.level ?? 1,
        };
        if (!isVillagerData(out)) throw new TypeError('VILLAGER_DATA value: ' + JSON.stringify(value));
        return { type: out.type | 0, profession: out.profession | 0, level: out.level | 0 };
      }
      return { type: value.type | 0, profession: value.profession | 0, level: value.level | 0 };
    }
    case 'OPTIONAL_UNSIGNED_INT': {
      if (value === null || value === undefined) return null;
      const v = isPlainObject(value) ? value.value : value;
      if (!Number.isInteger(v) || v < 0 || v > 4294967295) throw new TypeError('OPTIONAL_UNSIGNED_INT value: ' + JSON.stringify(value));
      return v;
    }
    case 'POSE': {
      const p = poseFromValue(value);
      if (!Number.isInteger(p) || p < 0 || p >= POSE_NAMES263.length) throw new TypeError('POSE value: ' + JSON.stringify(value));
      return p;
    }
    case 'OPTIONAL_GLOBAL_POS': {
      if (value === null || value === undefined) return null;
      if (!isOptionalGlobalPos(value)) throw new TypeError('OPTIONAL_GLOBAL_POS value: ' + JSON.stringify(value));
      return { dimension: value.dimension ?? value.dim, x: value.x | 0, y: value.y | 0, z: value.z | 0 };
    }
    case 'QUATERNION': {
      if (!isVec4(value)) throw new TypeError('QUATERNION value');
      const g = (k, i) => Math.fround(Array.isArray(value) ? value[i] : value[k]);
      return { x: g('x', 0), y: g('y', 1), z: g('z', 2), w: g('w', 3) };
    }
    case 'RESOLVABLE_PROFILE': {
      const v = value === null || value === undefined
        ? { uuid: '00000000-0000-0000-0000-000000000000', name: '', properties: [] }
        : value;
      if (typeof v === 'string') return { uuid: '00000000-0000-0000-0000-000000000000', name: v, properties: [] };
      if (!isProfile(v)) throw new TypeError('RESOLVABLE_PROFILE value: ' + JSON.stringify(value));
      return {
        uuid: v.uuid ? v.uuid.toLowerCase() : '00000000-0000-0000-0000-000000000000',
        name: v.name || '',
        properties: copyJSON(v.properties || []),
      };
    }
    case 'VECTOR3': {
      if (!isVec3(value)) throw new TypeError('VECTOR3 value');
      const o = vec3Out(value, false);
      return { x: Math.fround(o.x), y: Math.fround(o.y), z: Math.fround(o.z) };
    }
    case 'HUMANOID_ARM': {
      const a = armFromValue(value);
      if (a !== 0 && a !== 1) throw new TypeError('HUMANOID_ARM value: ' + JSON.stringify(value));
      return a;
    }
    case 'DYE_COLOR': {
      const d = dyeFromValue(value);
      if (!Number.isInteger(d) || d < 0 || d > 15) throw new TypeError('DYE_COLOR value: ' + JSON.stringify(value));
      return d;
    }
    default: {
      if (VARIANT_SERIALIZERS263.has(name)) {
        const v = variantOut(value);
        if (typeof v === 'number') {
          if (!Number.isInteger(v) || v < 0) throw new TypeError(name + ' value: ' + JSON.stringify(value));
          return v;
        }
        if (typeof v === 'string' && v.length) return v;
        throw new TypeError(name + ' value: ' + JSON.stringify(value));
      }
      if (STATE_ENUM_SERIALIZERS263.has(name)) {
        if (typeof value === 'string') {
          const s = value.trim();
          if (/^\d+$/.test(s)) return Number(s);
          throw new TypeError(name + ' value: ' + JSON.stringify(value));
        }
        if (!Number.isInteger(value) || value < 0 || value > 15) throw new TypeError(name + ' value: ' + JSON.stringify(value));
        return value;
      }
      throw new Error('No coercion for serializer ' + name);
    }
  }
}

// Validate a plain value for this serializer. Does not throw.
export function metadataValidate263(serializer, value) {
  let name;
  try { name = serializerNameStrict(serializer); } catch { return false; }
  switch (name) {
    case 'BYTE': return Number.isInteger(value) && value >= -128 && value <= 127;
    case 'INT': return Number.isInteger(value) && value >= -2147483648 && value <= 2147483647;
    case 'LONG': return (typeof value === 'number' && Number.isInteger(value)) || typeof value === 'bigint';
    case 'FLOAT': return typeof value === 'number' && Number.isFinite(value);
    case 'STRING': return typeof value === 'string';
    case 'COMPONENT': return isComponent(value);
    case 'OPTIONAL_COMPONENT': return value === null || isComponent(value);
    case 'ITEM_STACK': return value === null || isItemStack(value);
    case 'BOOLEAN': return typeof value === 'boolean';
    case 'ROTATIONS': case 'VECTOR3': return isVec3(value);
    case 'BLOCK_POS': return isVec3(value) &&
      [Array.isArray(value) ? value[0] : value.x, Array.isArray(value) ? value[1] : value.y, Array.isArray(value) ? value[2] : value.z]
        .every((n) => Number.isInteger(n));
    case 'OPTIONAL_BLOCK_POS': return value === null || (isVec3(value) &&
      [Array.isArray(value) ? value[0] : value.x, Array.isArray(value) ? value[1] : value.y, Array.isArray(value) ? value[2] : value.z]
        .every((n) => Number.isInteger(n)));
    case 'DIRECTION': return Number.isInteger(value) && value >= 0 && value <= 5;
    case 'OPTIONAL_LIVING_ENTITY_REFERENCE': return value === null || (typeof value === 'number' && Number.isInteger(value)) || isUuid(value);
    case 'BLOCK_STATE': return Number.isInteger(value) && value >= 0;
    case 'OPTIONAL_BLOCK_STATE': return value === null || (Number.isInteger(value) && value > 0);
    case 'PARTICLE': return isParticle(value);
    case 'PARTICLES': return Array.isArray(value) && value.every(isParticle);
    case 'VILLAGER_DATA': return isVillagerData(value);
    case 'OPTIONAL_UNSIGNED_INT': return value === null || (Number.isInteger(value) && value >= 0 && value <= 4294967295);
    case 'POSE': return Number.isInteger(value) && value >= 0 && value < POSE_NAMES263.length;
    case 'OPTIONAL_GLOBAL_POS': return value === null || isOptionalGlobalPos(value);
    case 'QUATERNION': return isVec4(value);
    case 'RESOLVABLE_PROFILE': return isProfile(value);
    case 'HUMANOID_ARM': return value === 0 || value === 1;
    case 'DYE_COLOR': return Number.isInteger(value) && value >= 0 && value <= 15;
    default:
      if (VARIANT_SERIALIZERS263.has(name)) {
        return (Number.isInteger(value) && value >= 0) || (typeof value === 'string' && value.length > 0);
      }
      if (STATE_ENUM_SERIALIZERS263.has(name)) return Number.isInteger(value) && value >= 0 && value <= 15;
      return false;
  }
}

export default {
  METADATA_SERIALIZERS263, METADATA_SERIALIZER_BY_ID263, METADATA_SERIALIZER_ID263,
  METADATA_SERIALIZER_COUNT263, SERIALIZER_NAMES263,
};
