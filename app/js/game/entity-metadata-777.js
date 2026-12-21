// entity-metadata-777.js — 26.3 (protocol 777) entity metadata wire codec.
//
// Wire shape (SynchedEntityData.DataValue / PacketEntityMetadata):
//   repeat: index u8, serializer id varint, value (serializer codec); end 0xff.
// Serializer ids are the 44 real 26.3 EntityDataSerializers ids in
// app/data/mc263-entity-data-serializers.json (BYTE 0 ... DYE_COLOR 43).
// Per-entity index tables come from app/js/world/entityMetadata263.js, which
// reads the data generated from the 26.3 client.jar.

import { Reader, Writer } from '../protocol/buffer.js';
import { readNbtAnonymous, writeNbtAnonymous, simplify, TAG } from '../protocol/nbt.js';
import { readSlot777, writeSlot777 } from '../protocol/item-slot-777.js';
import {
  METADATA_SERIALIZER_ID263, METADATA_SERIALIZER_BY_ID263, SERIALIZER_NAMES263,
  metadataSerializerName263, metadataCoerce263,
  entityMetaEntry263, entityMetaField263, entityMetaIndex263, entityMetadataEntries263,
} from '../world/entityMetadata263.js';
import { normalizeParticle263, particleInfo263, particleId263 } from '../world/particles263.js';
import { variantId263, variantName263, VARIANT_SERIALIZER_REGISTRY263 } from '../world/entityVariants263.js';

export const META_END = 0xff;
export const META_MAX_INDEX = 254;
export const META_SERIALIZER_COUNT = 44;

// Real 26.3 serializer ids by name, plus the old alias spellings kept for
// callers of the previous provisional codec.
export const META_TYPE = (() => {
  const out = {};
  for (let id = 0; id < 44; id++) {
    const name = SERIALIZER_NAMES263[id];
    out[name] = id;
  }
  // Legacy / alternate names.
  Object.assign(out, {
    VARINT: 1, BOOL: 8, ROTATION: 9, POSITION: 10, OPT_POSITION: 11,
    OPT_UUID: 13, OPTIONAL_UUID: 13, BLOCKSTATE: 14, OPT_BLOCKSTATE: 15,
    NBT: 5, SLOT: 7, OPT_VARINT: 19, OPT_COMPONENT: 6,
  });
  return Object.freeze(out);
})();

function serializerInfo(serializer) {
  if (typeof serializer === 'number') {
    if (!Number.isInteger(serializer) || serializer < 0 || serializer >= META_SERIALIZER_COUNT) {
      throw new Error('Unknown 26.3 metadata serializer id ' + serializer);
    }
    return {
      id: serializer,
      name: METADATA_SERIALIZER_BY_ID263[serializer] || SERIALIZER_NAMES263[serializer],
    };
  }
  if (typeof serializer === 'string') {
    const up = serializer.trim().toUpperCase();
    if (up in META_TYPE) {
      const id = META_TYPE[up];
      return { id, name: METADATA_SERIALIZER_BY_ID263[id] || SERIALIZER_NAMES263[id] };
    }
    const n = metadataSerializerName263(up);
    if (n) return { id: METADATA_SERIALIZER_ID263[n] ?? META_TYPE[n], name: n };
  }
  throw new Error('Unknown 26.3 metadata serializer ' + serializer);
}

function serializerNameFor(serializer) {
  return serializerInfo(serializer).name;
}

// ---- helper codecs ----------------------------------------------------------

function writeVarLong(w, value) {
  let v;
  if (typeof value === 'bigint') v = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) v = BigInt(value);
  else throw new TypeError('LONG wire value must be an integer: ' + String(value));
  let u = BigInt.asUintN(64, v);
  while (u >= 0x80n) {
    w.u8(Number(u & 0x7fn) | 0x80);
    u >>= 7n;
  }
  w.u8(Number(u));
  return w;
}

function readVarLong(r) {
  // Reader.varlong() returns signed 64-bit BigInt.
  const v = r.varlong();
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : v;
}

function isNbtTag(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v) &&
    typeof v.t === 'number' && 'v' in v;
}

function plainToNbtTag(v, depth = 0) {
  if (depth > 64) throw new Error('Component too deep');
  if (v === null || v === undefined) return { t: TAG.STRING, v: '' };
  if (typeof v === 'string') return { t: TAG.STRING, v };
  if (typeof v === 'boolean') return { t: TAG.BYTE, v: v ? 1 : 0 };
  if (typeof v === 'number') return Number.isInteger(v) ? { t: TAG.INT, v } : { t: TAG.DOUBLE, v };
  if (Array.isArray(v)) {
    const items = v.map((x) => plainToNbtTag(x, depth + 1));
    const et = items.length ? items[0].t : TAG.STRING;
    return { t: TAG.LIST, v: { et, items: items.map((x) => x.v) } };
  }
  if (isNbtTag(v)) return v;
  const obj = {};
  for (const [k, x] of Object.entries(v)) obj[k] = plainToNbtTag(x, depth + 1);
  return { t: TAG.COMPOUND, v: obj };
}

function componentToTag(v) {
  if (isNbtTag(v)) return v;
  if (typeof v === 'string') return { t: TAG.COMPOUND, v: { text: { t: TAG.STRING, v } } };
  return plainToNbtTag(v);
}

const COMPONENT_BOOL_KEYS = ['bold', 'italic', 'underlined', 'strikethrough', 'obfuscated'];

function normalizeComponent777(v) {
  if (Array.isArray(v)) return v.map(normalizeComponent777);
  if (!v || typeof v !== 'object') return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (COMPONENT_BOOL_KEYS.includes(k)) out[k] = !!x;
    else out[k] = normalizeComponent777(x);
  }
  return out;
}

function componentFromTag(tag) {
  if (!tag) return null;
  const plain = simplify(tag);
  if (typeof plain === 'string') return plain;
  if (plain && typeof plain === 'object' && !Array.isArray(plain)) {
    const keys = Object.keys(plain);
    if (keys.length === 1 && typeof plain.text === 'string') return plain.text;
    return normalizeComponent777(plain);
  }
  return plain;
}

function toSlotValue(v) {
  if (v === null || v === undefined) return { count: 0 };
  if (typeof v !== 'object' || Array.isArray(v)) throw new TypeError('ITEM_STACK wire value');
  if (v.empty === true || v.count === 0) return { count: 0 };
  const count = v.count | 0;
  if (count < 1 || count > 99) throw new RangeError('ITEM_STACK count ' + v.count);
  if (Array.isArray(v.added) || Array.isArray(v.removed)) {
    const id = v.id ?? v.item263Id ?? v.itemId263;
    if (!Number.isInteger(id) || id < 0) throw new TypeError('ITEM_STACK id');
    return { count, id, added: v.added || [], removed: v.removed || [] };
  }
  const id = v.item263Id ?? v.itemId263 ?? v.id;
  if (!Number.isInteger(id) || id < 0) throw new TypeError('ITEM_STACK local stack has no numeric item id: ' + JSON.stringify(v));
  return { count, id, added: v.added || [], removed: v.removed || [] };
}

const PARTICLE_DATA_FIELDS263 = Object.freeze({
  block: ['blockState'], color: ['color'], spell: ['color', 'power'],
  power: ['power'], dust: ['color', 'scale'],
  dust_color_transition: ['from', 'to', 'scale'], item: ['item'],
  sculk_charge: ['roll'], shriek: ['delay'], trail: ['target', 'color', 'duration'],
  vibration: ['destination', 'arrivalInTicks'], geyser: ['waterBlocks'],
  geyser_base: ['waterBlocks', 'burstImpulseBase'],
});

function particleHasExtra(value) {
  if (!value || typeof value !== 'object') return false;
  const p = particleInfo263(value);
  if (!p) return false;
  const allowed = new Set(['id', 'name', 'kind', 'particleId', 'type']);
  for (const f of PARTICLE_DATA_FIELDS263[p.kind] || []) allowed.add(f);
  // Accept common alternate spellings as data fields too.
  for (const k of ['colour', 'scale', 'block_state', 'state', 'stack', 'fromColor', 'toColor', 'life', 'target', 'destination', 'positionSource']) {
    if (k in value) allowed.add(k);
  }
  return Object.keys(value).some((k) => !allowed.has(k));
}

function writeParticleItemTemplate(w, value) {
  const slot = toSlotValue(value);
  if (!slot || !slot.count) throw new TypeError('ITEM particle needs a non-empty item stack');
  w.varint(slot.id).varint(slot.count);
  const added = Array.isArray(slot.added) ? slot.added : [];
  const removed = Array.isArray(slot.removed) ? slot.removed : [];
  w.varint(added.length).varint(removed.length);
  for (const c of added) {
    const cid = Number.isInteger(c.id) ? c.id : 0;
    w.varint(cid);
    writeNbtAnonymous(w, c.value ?? c.nbt ?? { t: 10, v: {} });
  }
  for (const c of removed) w.varint(Number.isInteger(c.id) ? c.id : 0);
}

function readParticleItemTemplate(r) {
  const id = r.varint();
  const count = r.varint();
  if (!id || !count) return null;
  const nAdd = r.varint(), nRem = r.varint();
  if (nAdd < 0 || nAdd > 1024 || nRem < 0 || nRem > 1024) throw new Error('Invalid particle item components');
  const added = [], removed = [];
  for (let i = 0; i < nAdd; i++) added.push({ id: r.varint(), value: readNbtAnonymous(r) });
  for (let i = 0; i < nRem; i++) removed.push({ id: r.varint() });
  return { count, id, added, removed };
}

function writePositionSource263(w, destination) {
  const d = destination || { type: 'block', pos: { x: 0, y: 0, z: 0 } };
  if (d.type === 'entity') {
    w.varint(1).varint(d.entityId | 0).f32(Number.isFinite(d.yOffset) ? d.yOffset : 0);
  } else {
    const p0 = d.pos || d;
    w.varint(0);
    w.i64(((BigInt(p0.x | 0) & 0x3ffffffn) << 38n) | ((BigInt(p0.z | 0) & 0x3ffffffn) << 12n) | (BigInt(p0.y | 0) & 0xfffn));
  }
}

function readPositionSource263(r) {
  const type = r.varint();
  if (type === 1) return { type: 'entity', entityId: r.varint(), yOffset: r.f32() };
  if (type === 0) {
    const v = r.i64();
    const x = Number(BigInt.asIntN(26, v >> 38n));
    const y = Number(BigInt.asIntN(12, v));
    const z = Number(BigInt.asIntN(26, (v >> 12n) & 0x3ffffffn));
    return { type: 'block', pos: { x, y, z } };
  }
  throw new Error('Unknown 26.3 position source type ' + type);
}

function writeParticleData263(w, p) {
  switch (p.kind) {
    case 'simple': break;
    case 'block': w.varint(p.blockState | 0); break;
    case 'color': w.varint(p.color | 0); break;
    case 'spell': w.varint(p.color | 0).f32(p.power); break;
    case 'power': w.f32(p.power); break;
    case 'dust': w.varint(p.color | 0).f32(p.scale); break;
    case 'dust_color_transition': w.varint(p.from | 0).varint(p.to | 0).f32(p.scale); break;
    case 'item': writeParticleItemTemplate(w, p.item); break;
    case 'vibration': writePositionSource263(w, p.destination); w.varint(p.arrivalInTicks | 0); break;
    case 'trail': w.f64(p.target.x).f64(p.target.y).f64(p.target.z).varint(p.color | 0).varint(p.duration | 0); break;
    case 'sculk_charge': w.f32(p.roll); break;
    case 'shriek': w.varint(p.delay | 0); break;
    case 'geyser': w.varint(p.waterBlocks | 0); break;
    case 'geyser_base': w.varint(p.waterBlocks | 0).f32(p.burstImpulseBase); break;
    default: throw new Error('No 26.3 particle codec for ' + p.kind);
  }
}

function readParticleData263(r, id) {
  const info = particleInfo263(id);
  if (!info) return {};
  switch (info.kind) {
    case 'simple': return {};
    case 'block': return { blockState: r.varint() };
    case 'color': return { color: r.varint() };
    case 'spell': return { color: r.varint(), power: r.f32() };
    case 'power': return { power: r.f32() };
    case 'dust': return { color: r.varint(), scale: r.f32() };
    case 'dust_color_transition': return { from: r.varint(), to: r.varint(), scale: r.f32() };
    case 'item': return { item: readParticleItemTemplate(r) };
    case 'vibration': return { destination: readPositionSource263(r), arrivalInTicks: r.varint() };
    case 'trail': return { target: { x: r.f64(), y: r.f64(), z: r.f64() }, color: r.varint(), duration: r.varint() };
    case 'sculk_charge': return { roll: r.f32() };
    case 'shriek': return { delay: r.varint() };
    case 'geyser': return { waterBlocks: r.varint() };
    case 'geyser_base': return { waterBlocks: r.varint(), burstImpulseBase: r.f32() };
    default: throw new Error('No 26.3 particle codec for ' + info.kind);
  }
}

function writeParticle(w, value, opts) {
  const id = particleId263(value);
  if (id < 0) throw new TypeError('Unknown 26.3 particle ' + JSON.stringify(value));
  w.varint(id);
  if (typeof opts.writeParticleData === 'function') {
    opts.writeParticleData(w, value, opts);
    return;
  }
  const p = normalizeParticle263(value);
  if (p.kind === 'simple' && particleHasExtra(value)) {
    const bad = Object.keys(value).filter((k) => !['id', 'name', 'kind', 'particleId', 'type'].includes(k));
    throw new Error('PARTICLE data field ' + bad[0] + ' is not valid for simple particle ' + p.name);
  }
  writeParticleData263(w, p);
}

function readParticle(r, opts) {
  const id = r.varint();
  if (id < 0 || id > 127) throw new Error('Invalid 26.3 particle id ' + id);
  const info = particleInfo263(id);
  const out = { id };
  if (typeof opts.readParticleData === 'function') {
    const extra = opts.readParticleData(r, id, opts);
    if (extra && typeof extra === 'object') Object.assign(out, extra);
    return out;
  }
  if (info && info.kind !== 'simple') Object.assign(out, readParticleData263(r, id));
  return out;
}

function writeOptionalGlobalPos(w, value, opts) {
  if (value === null || value === undefined) return w.bool(false);
  const g = metadataCoerce263('OPTIONAL_GLOBAL_POS', value);
  w.bool(true);
  if (typeof opts.writeDimension === 'function') opts.writeDimension(w, g.dimension, opts);
  else w.string(String(g.dimension));
  w.position(g.x, g.y, g.z);
  return w;
}

function readOptionalGlobalPos(r, opts) {
  if (!r.bool()) return null;
  const dimension = typeof opts.readDimension === 'function' ? opts.readDimension(r, opts) : r.string();
  const p = r.position();
  return { dimension, x: p.x, y: p.y, z: p.z };
}

function resolveVariantId(name, opts, serializerName) {
  if (typeof opts.variantId === 'function') {
    const id = opts.variantId(name);
    if (Number.isInteger(id) && id >= 0) return id;
  }
  if (opts.variants && Number.isInteger(opts.variants[name])) return opts.variants[name];
  const reg = VARIANT_SERIALIZER_REGISTRY263[serializerName] || null;
  const id = reg ? variantId263(reg, name) : -1;
  if (id >= 0) return id;
  throw new Error('Variant name ' + name + ' needs a registry id (opts.variantId or opts.variants)');
}

function writeProfile(w, value) {
  const p = metadataCoerce263('RESOLVABLE_PROFILE', value);
  w.uuid(p.uuid);
  w.string(p.name || '');
  const props = Array.isArray(p.properties) ? p.properties : [];
  w.varint(props.length);
  for (const prop of props) {
    w.string(String(prop.name ?? ''));
    w.string(String(prop.value ?? ''));
    if (prop.signature !== undefined && prop.signature !== null && prop.signature !== '') {
      w.bool(true);
      w.string(String(prop.signature));
    } else {
      w.bool(false);
    }
  }
  return w;
}

function readProfile(r) {
  const uuid = r.uuid();
  const name = r.string();
  const n = r.varint();
  if (n < 0 || n > 1024) throw new Error('Invalid profile property count ' + n);
  const properties = [];
  for (let i = 0; i < n; i++) {
    const pname = r.string();
    const pvalue = r.string();
    const hasSig = r.bool();
    const prop = { name: pname, value: pvalue };
    if (hasSig) prop.signature = r.string();
    properties.push(prop);
  }
  return { uuid, name, properties };
}

// ---- per-serializer value codecs --------------------------------------------

export function writeMetadataValue777(w, serializerIdOrName, value, opts = {}) {
  const info = serializerInfo(serializerIdOrName);
  const name = info.name;
  // Coerce first so wrong types fail here with a clear error. Variant names
  // stay strings after coercion and are resolved to a holder id below.
  const v = metadataCoerce263(name, value);
  switch (name) {
    case 'BYTE': w.i8(v); break;
    case 'INT': w.varint(v); break;
    case 'LONG': writeVarLong(w, v); break;
    case 'FLOAT': w.f32(v); break;
    case 'STRING': w.string(v); break;
    case 'COMPONENT': writeNbtAnonymous(w, componentToTag(v)); break;
    case 'OPTIONAL_COMPONENT':
      if (v === null) w.u8(0);
      else writeNbtAnonymous(w, componentToTag(v));
      break;
    case 'ITEM_STACK': writeSlot777(w, toSlotValue(v)); break;
    case 'BOOLEAN': w.bool(v); break;
    case 'ROTATIONS': w.f32(v.x).f32(v.y).f32(v.z); break;
    case 'BLOCK_POS': w.position(v.x, v.y, v.z); break;
    case 'OPTIONAL_BLOCK_POS':
      if (v === null) w.bool(false);
      else { w.bool(true); w.position(v.x, v.y, v.z); }
      break;
    case 'DIRECTION': w.varint(v); break;
    case 'OPTIONAL_LIVING_ENTITY_REFERENCE':
      if (v === null) w.bool(false);
      else {
        let uuid = v;
        if (typeof v === 'number') {
          if (typeof opts.entityUuid === 'function') uuid = opts.entityUuid(v);
          if (typeof uuid !== 'string' || !/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(uuid)) {
            throw new TypeError('OPTIONAL_LIVING_ENTITY_REFERENCE wire value must be a UUID string, got entity id ' + v);
          }
        }
        w.bool(true);
        w.uuid(uuid);
      }
      break;
    case 'BLOCK_STATE': w.varint(v); break;
    case 'OPTIONAL_BLOCK_STATE': w.varint(v === null ? 0 : v); break;
    case 'PARTICLE': writeParticle(w, v, opts); break;
    case 'PARTICLES':
      w.varint(v.length);
      for (const p of v) writeParticle(w, p, opts);
      break;
    case 'VILLAGER_DATA': w.varint(v.type).varint(v.profession).varint(v.level); break;
    case 'OPTIONAL_UNSIGNED_INT':
      if (v === null) w.varint(0);
      else w.varint((v + 1) >>> 0);
      break;
    case 'POSE': w.varint(v); break;
    case 'OPTIONAL_GLOBAL_POS': writeOptionalGlobalPos(w, v, opts); break;
    case 'VECTOR3': w.f32(v.x).f32(v.y).f32(v.z); break;
    case 'QUATERNION': w.f32(v.x).f32(v.y).f32(v.z).f32(v.w); break;
    case 'RESOLVABLE_PROFILE': writeProfile(w, v); break;
    case 'HUMANOID_ARM': w.varint(v); break;
    case 'DYE_COLOR': w.varint(v); break;
    default:
      if (typeof v === 'string') {
        w.varint(resolveVariantId(v, opts, name));
      } else {
        w.varint(v);
      }
      break;
  }
  return w;
}

// Read one value for a wire serializer id (or name). Used by the frame
// readers below and by protocol tests.
export function readMetadataValue777(r, serializerIdOrName, opts = {}) {
  const info = serializerInfo(serializerIdOrName);
  const name = info.name;
  switch (name) {
    case 'BYTE': return r.i8();
    case 'INT': return r.varint();
    case 'LONG': return readVarLong(r);
    case 'FLOAT': return r.f32();
    case 'STRING': return r.string();
    case 'COMPONENT': return componentFromTag(readNbtAnonymous(r));
    case 'OPTIONAL_COMPONENT': {
      const tag = readNbtAnonymous(r);
      return tag ? componentFromTag(tag) : null;
    }
    case 'ITEM_STACK': {
      const s = readSlot777(r);
      if (!s || s.empty || s.count === 0) return null;
      return { count: s.count, id: s.id, added: s.added, removed: s.removed };
    }
    case 'BOOLEAN': return r.bool();
    case 'ROTATIONS': return { x: r.f32(), y: r.f32(), z: r.f32() };
    case 'BLOCK_POS': return r.position();
    case 'OPTIONAL_BLOCK_POS': return r.bool() ? r.position() : null;
    case 'DIRECTION': return r.varint();
    case 'OPTIONAL_LIVING_ENTITY_REFERENCE': return r.bool() ? r.uuid() : null;
    case 'BLOCK_STATE': return r.varint();
    case 'OPTIONAL_BLOCK_STATE': { const id = r.varint(); return id === 0 ? null : id; }
    case 'PARTICLE': return readParticle(r, opts);
    case 'PARTICLES': {
      const n = r.varint();
      if (n < 0 || n > 65536) throw new Error('Invalid PARTICLES length ' + n);
      const out = new Array(n);
      for (let i = 0; i < n; i++) out[i] = readParticle(r, opts);
      return out;
    }
    case 'VILLAGER_DATA': return { type: r.varint(), profession: r.varint(), level: r.varint() };
    case 'OPTIONAL_UNSIGNED_INT': {
      const u = r.varint() >>> 0;
      return u === 0 ? null : u - 1;
    }
    case 'POSE': return r.varint();
    case 'OPTIONAL_GLOBAL_POS': return readOptionalGlobalPos(r, opts);
    case 'VECTOR3': return { x: r.f32(), y: r.f32(), z: r.f32() };
    case 'QUATERNION': return { x: r.f32(), y: r.f32(), z: r.f32(), w: r.f32() };
    case 'RESOLVABLE_PROFILE': return readProfile(r);
    case 'HUMANOID_ARM': return r.varint();
    case 'DYE_COLOR': return r.varint();
    default: {
      const id = r.varint();
      if (typeof opts.variantName === 'function') {
        const n = opts.variantName(info.name, id);
        if (n !== undefined) return n;
      }
      return id;
    }
  }
}

// ---- entity metadata frame ---------------------------------------------------

function resolveWriteIndex(entityNameOrClass, key, metaObj) {
  if (typeof key === 'number') return key;
  const k = String(key);
  if (/^\d+$/.test(k)) return Number(k);
  // Field name or alias: needs the entity class table.
  const idx = entityNameOrClass ? entityMetaIndex263(entityNameOrClass, k) : -1;
  if (idx < 0) {
    throw new Error('Unknown metadata field ' + k + (entityNameOrClass ? ' for ' + entityNameOrClass : ''));
  }
  void metaObj;
  return idx;
}

function normalizeMetadataMap(metadata) {
  if (metadata instanceof Map) {
    const o = {};
    for (const [k, v] of metadata) o[k] = v;
    return o;
  }
  return metadata || {};
}

// Write {index|alias: value} using the entity's real 26.3 serializer per index.
export function writeEntityMetadata777(w, metadata, entityNameOrClass, opts = {}) {
  const meta = normalizeMetadataMap(metadata);
  const rows = [];
  const seen = new Set();
  for (const [key, value] of Object.entries(meta)) {
    if (value === undefined) continue;
    const index = resolveWriteIndex(entityNameOrClass, key, meta);
    if (!Number.isInteger(index) || index < 0 || index > META_MAX_INDEX) {
      throw new RangeError('Metadata index out of range: ' + key);
    }
    if (seen.has(index)) throw new Error('Duplicate metadata index ' + index);
    seen.add(index);
    let serializer;
    if (entityNameOrClass) {
      const entry = entityMetaField263(entityNameOrClass, index);
      if (entry) serializer = entry.serializerId ?? entry.serializer;
      else if (opts.lenient) serializer = value && typeof value === 'object' && value.serializer !== undefined ? value.serializer : undefined;
      else throw new Error('Unknown metadata index ' + index + ' for ' + entityNameOrClass);
    } else {
      throw new Error('writeEntityMetadata777 needs an entity name or class');
    }
    if (serializer === undefined) throw new Error('No serializer for metadata index ' + index);
    rows.push({ index, serializer, value });
  }
  rows.sort((a, b) => a.index - b.index);
  for (const row of rows) {
    w.u8(row.index);
    const info = serializerInfo(row.serializer);
    w.varint(info.id);
    writeMetadataValue777(w, info.id, row.value, opts);
  }
  w.u8(META_END);
  return w;
}

function readFrame(r, entityNameOrClass, opts, typed) {
  const out = {};
  let guard = 0;
  for (;;) {
    const index = r.u8();
    if (index === META_END) break;
    const type = r.varint();
    const serializer = (type >= 0 && type < META_SERIALIZER_COUNT)
      ? (METADATA_SERIALIZER_BY_ID263[type] || SERIALIZER_NAMES263[type])
      : null;
    if (!serializer) {
      throw new Error('Unknown metadata serializer type ' + type + ' at index ' + index);
    }
    if (entityNameOrClass) {
      const entry = entityMetaField263(entityNameOrClass, index);
      if (entry && entry.serializerId !== type) {
        throw new Error('Invalid metadata serializer at index ' + index + ' for ' + entityNameOrClass +
          ': expected ' + entry.serializer + '(' + entry.serializerId + '), got ' + serializer + '(' + type + ')');
      }
      if (!entry && !opts.lenient && entityMetadataEntries263(entityNameOrClass).length > 0) {
        throw new Error('Metadata index ' + index + ' is not defined for ' + entityNameOrClass);
      }
    }
    const value = readMetadataValue777(r, type, opts);
    if (typed) out[index] = { type, serializer, value };
    else out[index] = value;
    if (++guard > 256) throw new Error('Metadata runaway');
  }
  return out;
}

export function readEntityMetadata777(r, entityNameOrClass, opts = {}) {
  return readFrame(r, entityNameOrClass, opts, false);
}

export function readEntityMetadataTyped777(r, entityNameOrClass, opts = {}) {
  return readFrame(r, entityNameOrClass, opts, true);
}

// Encode an entity metadata frame to bytes (convenience for tests/packets).
export function encodeEntityMetadata777(metadata, entityNameOrClass, opts = {}) {
  return writeEntityMetadata777(new Writer(), metadata, entityNameOrClass, opts).build();
}

export function decodeEntityMetadata777(bytes, entityNameOrClass, opts = {}) {
  return readEntityMetadata777(new Reader(bytes), entityNameOrClass, opts);
}

// ---- self test ---------------------------------------------------------------

const SELF_TEST_SAMPLES = {
  BYTE: -5,
  INT: 123456,
  LONG: 1234567890123,
  FLOAT: 1.5,
  STRING: 'hello',
  COMPONENT: 'Hello',
  OPTIONAL_COMPONENT: 'Named',
  ITEM_STACK: { count: 2, id: 5, added: [], removed: [] },
  BOOLEAN: true,
  ROTATIONS: { x: 10, y: 20, z: 30 },
  BLOCK_POS: { x: 10, y: 64, z: -5 },
  OPTIONAL_BLOCK_POS: { x: 1, y: 2, z: 3 },
  DIRECTION: 3,
  OPTIONAL_LIVING_ENTITY_REFERENCE: '12345678-1234-5678-1234-567812345678',
  BLOCK_STATE: 1234,
  OPTIONAL_BLOCK_STATE: 77,
  PARTICLE: { id: 28, color: 0x336699 },
  PARTICLES: [{ id: 1, blockState: 5 }, { id: 21, color: 0x336699, scale: 1.5 }],
  VILLAGER_DATA: { type: 1, profession: 2, level: 3 },
  OPTIONAL_UNSIGNED_INT: 42,
  POSE: 5,
  CAT_VARIANT: 2,
  CAT_SOUND_VARIANT: 1,
  COW_VARIANT: 1,
  COW_SOUND_VARIANT: 1,
  WOLF_VARIANT: 3,
  WOLF_SOUND_VARIANT: 1,
  FROG_VARIANT: 1,
  PIG_VARIANT: 1,
  PIG_SOUND_VARIANT: 1,
  CHICKEN_VARIANT: 1,
  CHICKEN_SOUND_VARIANT: 1,
  ZOMBIE_NAUTILUS_VARIANT: 0,
  OPTIONAL_GLOBAL_POS: { dimension: 'minecraft:overworld', x: 1, y: 64, z: -2 },
  PAINTING_VARIANT: 2,
  SNIFFER_STATE: 1,
  ARMADILLO_STATE: 2,
  COPPER_GOLEM_STATE: 0,
  WEATHERING_COPPER_STATE: 1,
  VECTOR3: { x: 1, y: 2, z: 3 },
  QUATERNION: { x: 0, y: Math.fround(Math.SQRT1_2), z: 0, w: Math.fround(Math.SQRT1_2) },
  RESOLVABLE_PROFILE: {
    uuid: '12345678-1234-5678-1234-567812345678', name: 'Steve',
    properties: [{ name: 'textures', value: 'abc' }, { name: 'signed', value: 'def', signature: 'sig' }],
  },
  HUMANOID_ARM: 0,
  DYE_COLOR: 4,
};

const SELF_TEST_NULLS = [
  'OPTIONAL_COMPONENT', 'ITEM_STACK', 'OPTIONAL_BLOCK_POS',
  'OPTIONAL_LIVING_ENTITY_REFERENCE', 'OPTIONAL_BLOCK_STATE',
  'OPTIONAL_UNSIGNED_INT', 'OPTIONAL_GLOBAL_POS',
];

function deepEqual777(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Math.fround(a) === Math.fround(b);
  if (a === null || b === null || a === undefined || b === undefined) return a === b;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((x, i) => deepEqual777(x, b[i]));
  }
  if (typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a), kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => deepEqual777(a[k], b[k]));
  }
  return false;
}

export function runMetadata777SelfTest() {
  const checks = [];
  const t = (n, ok, d = '') => checks.push([n, !!ok, d]);

  t('44 serializers mapped', META_SERIALIZER_COUNT === 44 &&
    Object.keys(META_TYPE).length >= 44);
  t('real id anchors', META_TYPE.BYTE === 0 && META_TYPE.INT === 1 && META_TYPE.LONG === 2 &&
    META_TYPE.FLOAT === 3 && META_TYPE.STRING === 4 && META_TYPE.COMPONENT === 5 &&
    META_TYPE.OPTIONAL_COMPONENT === 6 && META_TYPE.ITEM_STACK === 7 &&
    META_TYPE.BOOLEAN === 8 && META_TYPE.POSE === 20 && META_TYPE.DYE_COLOR === 43);
  t('legacy aliases', META_TYPE.VARINT === 1 && META_TYPE.BOOL === 8 &&
    META_TYPE.SLOT === 7 && META_TYPE.NBT === 5 && META_TYPE.OPT_VARINT === 19);

  // Round-trip every serializer's sample (and every optional's null).
  for (const name of SERIALIZER_NAMES263) {
    const sample = SELF_TEST_SAMPLES[name];
    let ok = false, detail = '';
    try {
      const bytes = writeMetadataValue777(new Writer(), name, sample).build();
      const r = new Reader(bytes);
      const back = readMetadataValue777(r, name);
      ok = r.remaining() === 0 && deepEqual777(back, sample);
      if (!ok) detail = JSON.stringify({ back, sample });
    } catch (e) { detail = String(e && e.message || e); }
    t('roundtrip ' + name, ok, detail);
  }
  for (const name of SELF_TEST_NULLS) {
    let ok = false, detail = '';
    try {
      const bytes = writeMetadataValue777(new Writer(), name, null).build();
      const r = new Reader(bytes);
      const back = readMetadataValue777(r, name);
      ok = back === null && r.remaining() === 0;
      if (!ok) detail = 'got ' + JSON.stringify(back);
    } catch (e) { detail = String(e && e.message || e); }
    t('null ' + name, ok, detail);
  }

  // Entity frame round trip with real indices from the data table.
  let frameOk = false, frameDetail = '';
  try {
    const entries = entityMetadataEntries263('creeper');
    if (entries.length >= 19) {
      const meta = {
        shared_flags: 8, air_supply: 200, custom_name: 'Boom', custom_name_visible: true,
        silent: false, no_gravity: false, pose: 5, ticks_frozen: 0,
        living_flags: 1, health: 15.5, effect_particles: [], effect_ambience: false,
        arrow_count: 0, stinger_count: 0, sleeping_pos: null,
        mob_flags: 0, swell_dir: 12, is_powered: true, is_ignited: false,
      };
      const w = new Writer();
      writeEntityMetadata777(w, meta, 'creeper');
      const back = readEntityMetadata777(new Reader(w.build()), 'creeper');
      const idx = (f) => entityMetaEntry263('creeper', f).index;
      frameOk = back[idx('shared_flags')] === 8 && back[idx('air_supply')] === 200 &&
        back[idx('custom_name')] === 'Boom' && back[idx('custom_name_visible')] === true &&
        back[idx('pose')] === 5 && back[idx('health')] === 15.5 &&
        back[idx('sleeping_pos')] === null && back[idx('swell_dir')] === 12 &&
        back[idx('is_powered')] === true && back[idx('is_ignited')] === false;
      if (!frameOk) frameDetail = JSON.stringify(back);
    } else frameDetail = 'no creeper data';
  } catch (e) { frameDetail = String(e && e.message || e); }
  t('entity frame roundtrip (creeper)', frameOk, frameDetail);

  // Serializer type mismatch for a known index must throw.
  let mismatch = false;
  try {
    if (entityMetadataEntries263('creeper').length) {
      const i0 = entityMetaEntry263('creeper', 'shared_flags').index;
      const w = new Writer();
      w.u8(i0).varint(1).varint(5).u8(META_END);
      readEntityMetadata777(new Reader(w.build()), 'creeper');
    }
  } catch { mismatch = true; }
  t('serializer mismatch throws', mismatch);
  t('unknown serializer throws', (() => {
    try { readMetadataValue777(new Reader(new Uint8Array([0])), 99); return false; } catch { return true; }
  })());

  const failed = checks.filter(([, ok]) => !ok).map(([n, , d]) => n + (d ? ' — ' + d : ''));
  return { passed: checks.length - failed.length, total: checks.length, failed };
}

export default {
  META_END, META_TYPE, writeMetadataValue777, readMetadataValue777,
  writeEntityMetadata777, readEntityMetadata777, readEntityMetadataTyped777,
  runMetadata777SelfTest,
};
