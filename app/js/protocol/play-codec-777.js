// play-codec-777.js — 26.3 (protocol 777) schema-driven play codec skeleton.
//
// Architecture port of the 1.20.6 schema engine (766
// `play-codec-1.20.6.js` + `item-components-1.20.6.js`: primitive/container/
// switch/array/mapper/option/bitfield/registryEntryHolder, GPL-3.0) to our
// exact-777 packet IDs (proto-modern.js). Packet FIELD layouts for 777 land
// rung by rung from the 26.3 jar + live corpus; until then this engine
// dispatches the ~14 packets we already decode exactly and carries every
// other packet as {name, packetId, raw} with strict trailing checks — so new
// decoders slot in without touching the engine.
//
// No 766 schema tables are reused: TYPES here are primitives + Slot777 +
// NBT text; per-packet field tables live in PLAY_FIELDS_777 below and grow
// from jar evidence, never from 766 memory.

import { Reader, Writer } from "../protocol/buffer.js";
import { readNbtAnonymous, writeNbtAnonymous } from "../protocol/nbt.js";
import { PLAY_CLIENT_IDS } from "../protocol/proto-modern.js";
import { readSlot777, writeSlot777 } from "./item-slot-777.js";
import { readMetadataValue777, writeMetadataValue777 } from "../game/entity-metadata-777.js";
import { entityMetaField263, metadataSerializerName263, METADATA_SERIALIZER_ID263 } from "../world/entityMetadata263.js";

export const MAX_COLLECTION = 1048576;

function coll(v, label) {
  if (!Number.isSafeInteger(v) || v < 0 || v > MAX_COLLECTION) {
    throw new Error("Invalid " + label + " length");
  }
  return v;
}

function scope(value, parent = null) { return { value, parent }; }
function lookup(current, path) {
  let cursor = current;
  for (const part of String(path).split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") { cursor = cursor?.parent; continue; }
    if (!cursor) return undefined;
    cursor = scope(cursor.value?.[part], cursor);
  }
  return cursor?.value;
}

// ---- primitives (777 wire matches 766 wire for these) ----
function primRead(r, name) {
  switch (name) {
    case "i8": return r.i8();
    case "u8": return r.u8();
    case "i16": return r.i16();
    case "u16": return r.u16();
    case "i32": return r.i32();
    case "i64": return r.i64();
    case "f32": return r.f32();
    case "f64": return r.f64();
    case "bool": return r.bool();
    case "varint": case "optvarint": return r.varint();
    case "varlong": return r.varlong();
    case "string": return r.string();
    case "UUID": return r.uuid();
    case "restBuffer": return r.rest();
    case "position": {
      const v = r.i64();
      const m = (x, b) => Number(BigInt.asIntN(b, x));
      return [m(v >> 38n, 26), m(v, 12), m((v >> 12n) & 0x3ffffffn, 26)];
    }
    case "Slot": return readSlot777(r);
    case "nbt": return readNbtAnonymous(r);
    case "vec3f": return { x: r.f32(), y: r.f32(), z: r.f32() };
    case "void": return undefined;
    default: return undefined;
  }
}

function primWrite(w, name, v) {
  switch (name) {
    case "i8": w.i8(v); return true;
    case "u8": w.u8(v); return true;
    case "i16": w.i16(v); return true;
    case "u16": w.u16(v); return true;
    case "i32": w.i32(v); return true;
    case "i64": w.i64(v); return true;
    case "f32": w.f32(v); return true;
    case "f64": w.f64(v); return true;
    case "bool": w.bool(v); return true;
    case "varint": case "optvarint": w.varint(v); return true;
    case "varlong": {
      let x = BigInt.asUintN(64, BigInt(v));
      do { let b = Number(x & 0x7fn); x >>= 7n; if (x) b |= 0x80; w.u8(b); } while (x);
      return true;
    }
    case "string": w.string(v); return true;
    case "UUID": w.uuid(v); return true;
    case "position": w.i64(((BigInt(v[0]) & 0x3ffffffn) << 38n) |
      ((BigInt(v[2]) & 0x3ffffffn) << 12n) | (BigInt(v[1]) & 0xfffn)); return true;
    case "Slot": writeSlot777(w, v); return true;
    case "nbt": writeNbtAnonymous(w, v); return true;
    case "void": return true;
    default: return false;
  }
}

// ---- schema type engine ----
export function readType777(r, spec, ctx = null, depth = 0) {
  if (depth > 64) throw new Error("Schema nesting too deep");
  if (typeof spec === "string") {
    if (spec === "metadataEntries") return readMetadataEntries777(r);
    const p = primRead(r, spec);
    if (p !== undefined || ["void"].includes(spec)) return p;
    throw new Error("Unknown 777 type " + spec);
  }
  const [kind, args] = spec;
  if (kind === "container") {
    const out = {};
    for (const f of args) {
      const v = readType777(r, f.type, out, depth + 1);
      if (v !== undefined) out[f.name] = v;
    }
    return out;
  }
  if (kind === "array") {
    const n = args.count !== undefined
      ? coll(Number(ctx?.[args.count]), "array")
      : coll(readType777(r, args.countType, ctx, depth + 1), "array");
    const out = new Array(n);
    for (let i = 0; i < n; i++) out[i] = readType777(r, args.type, ctx, depth + 1);
    return out;
  }
  if (kind === "option") return r.bool() ? readType777(r, args, ctx, depth + 1) : null;
  if (kind === "switch") {
    const key = String(ctx?.[args.compareTo]);
    const branch = Object.hasOwn(args.fields || {}, key) ? args.fields[key] : args.default;
    if (branch === undefined) throw new Error("No 777 switch branch for " + args.compareTo + "=" + key);
    return readType777(r, branch, ctx, depth + 1);
  }
  if (kind === "mapper") {
    const raw = readType777(r, args.type, ctx, depth + 1);
    const m = args.mappings[String(raw)];
    if (m === undefined) throw new Error("Unknown 777 mapped value " + raw);
    return m;
  }
  if (kind === "bitfield") {
    const total = args.reduce((a, f) => a + f.size, 0);
    if (total !== 8 && total !== 64) throw new Error("Unsupported 777 bitfield width " + total);
    const raw = total === 8 ? BigInt(r.u8()) : BigInt.asUintN(64, r.i64());
    let shift = BigInt(total);
    const out = {};
    for (const f of args) {
      shift -= BigInt(f.size);
      out[f.name] = Number((raw >> shift) & ((1n << BigInt(f.size)) - 1n));
    }
    return out;
  }
  throw new Error("Unsupported 777 constructor " + kind);
}

// 26.3 SynchedEntityData list: index u8, serializer id varint, value; ends 0xff.
function readMetadataEntries777(r) {
  const out = [];
  for (;;) {
    const index = r.u8();
    if (index === 0xff) break;
    const type = r.varint();
    const serializer = metadataSerializerName263(type);
    if (!serializer) throw new Error("Unknown metadata serializer type " + type);
    out.push({ index, type, serializer, value: readMetadataValue777(r, type) });
    if (out.length > 256) throw new Error("Metadata runaway");
  }
  return out;
}

function writeMetadataEntries777(w, entries) {
  for (const e of entries) {
    const sid = typeof e.type === "number" ? e.type
      : typeof e.typeId === "number" ? e.typeId
        : (typeof e.serializer === "string" ? METADATA_SERIALIZER_ID263[e.serializer] : e.serializer);
    if (typeof sid !== "number" || !metadataSerializerName263(sid)) {
      throw new Error("Metadata entry " + e.index + " has no valid serializer type");
    }
    w.u8(e.index & 0xff);
    w.varint(sid);
    writeMetadataValue777(w, sid, e.value);
  }
  w.u8(0xff);
}

// Encode a 26.3 set_entity_data body: entityId varint + metadata entries + 0xff.
// `metadata` is a plain {index: value} map with an entity name/class, or the
// typed entry list returned by decodePlay777.
export function encodeSetEntityData777(entityId, metadata, entityNameOrClass = null) {
  const w = new Writer();
  w.varint(entityId);
  if (Array.isArray(metadata)) {
    writeMetadataEntries777(w, metadata);
    return w.build();
  }
  const keys = Object.keys(metadata || {}).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  const entries = keys.map((index) => {
    const field = entityNameOrClass ? entityMetaField263(entityNameOrClass, index) : null;
    if (!field) throw new Error("No metadata field at index " + index + " for " + entityNameOrClass);
    return { index, type: field.serializerId, serializer: field.serializer, value: metadata[index] };
  });
  writeMetadataEntries777(w, entries);
  return w.build();
}

export function writeType777(w, spec, value, ctx = null, depth = 0) {
  if (depth > 64) throw new Error("Schema nesting too deep");
  if (typeof spec === "string") {
    if (spec === "metadataEntries") { writeMetadataEntries777(w, value || []); return; }
    if (primWrite(w, spec, value)) return;
    throw new Error("Unknown 777 type " + spec);
  }
  const [kind, args] = spec;
  if (kind === "container") {
    for (const f of args) writeType777(w, f.type, value?.[f.name], value, depth + 1);
    return;
  }
  if (kind === "array") {
    if (args.count === undefined) writeType777(w, args.countType, value.length, ctx, depth + 1);
    for (const v of value) writeType777(w, args.type, v, ctx, depth + 1);
    return;
  }
  if (kind === "option") {
    w.bool(value !== null && value !== undefined);
    if (value !== null && value !== undefined) writeType777(w, args, value, ctx, depth + 1);
    return;
  }
  if (kind === "switch") {
    const key = String(ctx?.[args.compareTo]);
    const branch = Object.hasOwn(args.fields || {}, key) ? args.fields[key] : args.default;
    if (branch === undefined) throw new Error("No 777 switch branch for " + args.compareTo + "=" + key);
    writeType777(w, branch, value, ctx, depth + 1);
    return;
  }
  if (kind === "mapper") {
    const inv = Object.fromEntries(Object.entries(args.mappings).map(([k, v]) => [v, Number(k)]));
    if (!(value in inv)) throw new Error("Unknown 777 mapped value " + value);
    writeType777(w, args.type, inv[value], ctx, depth + 1);
    return;
  }
  if (kind === "bitfield") {
    const total = args.reduce((a, f) => a + f.size, 0);
    let raw = 0n, shift = BigInt(total);
    for (const f of args) {
      shift -= BigInt(f.size);
      raw |= BigInt.asUintN(f.size, BigInt(value[f.name])) << shift;
    }
    if (total === 8) w.u8(Number(raw)); else w.i64(BigInt.asIntN(64, raw));
    return;
  }
  throw new Error("Unsupported 777 constructor " + kind);
}

// Per-packet field tables grow from jar evidence. Only packets whose 777
// layout is already proven in proto-modern.js get a table here; everything
// else decodes via the exact legacy decoders through decodeModernPlay or
// falls back to {raw}. Adding a packet = add its table + corpus sample, no
// engine changes.
export const PLAY_FIELDS_777 = {
  // keep_alive: i64 id (exact 777, proto-modern decodeKeepAlive)
  keep_alive: ["i64"],
  // ping: i32 id
  ping: ["i32"],
  // set_entity_data (0x65): entityId varint + SynchedEntityData.DataValue list + 0xff
  set_entity_data: [["container", [
    { name: "entityId", type: "varint" },
    { name: "metadata", type: "metadataEntries" },
  ]]],
};

const PLAY_NAME_BY_ID = Object.fromEntries(
  Object.entries(PLAY_CLIENT_IDS).map(([n, id]) => [id, n.toLowerCase()]));

export function playName777(packetId) {
  return PLAY_NAME_BY_ID[packetId] ?? ("unknown_" + packetId);
}

// Strict dispatch: known tables enforce full consumption; unknown packets
// return raw bytes (never throw on unknown content, never silently drop
// trailing bytes on known content).
export function decodePlay777(packetId, bytes) {
  const name = playName777(packetId);
  const table = PLAY_FIELDS_777[name];
  if (!table) return { name, packetId, raw: bytes.slice() };
  const r = new Reader(bytes);
  // A table with one container spec decodes to a named object; other tables
  // keep the positional field array.
  const fields = table.length === 1 && Array.isArray(table[0]) && table[0][0] === "container"
    ? readType777(r, table[0])
    : table.map((t) => readType777(r, t));
  if (r.remaining() !== 0) throw new Error("Trailing " + name + " data");
  return { name, packetId, fields };
}

export function runPlayCodec777SelfTest() {
  const checks = [];
  const t = (n, ok, d = "") => checks.push([n, !!ok, d]);
  // primitive round-trips through the engine
  for (const [type, val, eq] of [
    ["i32", -70000, (a, b) => a === b],
    ["bool", true, (a, b) => a === b],
    ["string", "héllo ✓", (a, b) => a === b],
    ["varint", 300, (a, b) => a === b],
  ]) {
    const w = new Writer();
    writeType777(w, type, val);
    const back = readType777(new Reader(w.build()), type);
    t("prim-" + type, eq(back, val));
  }
  // container + array + option + switch + mapper + bitfield
  {
    const spec = ["container", [
      { name: "n", type: "varint" },
      { name: "tags", type: ["array", { count: "n", type: "string" }] },
      { name: "home", type: ["option", "position"] },
    ]];
    const val = { n: 2, tags: ["a", "b"], home: [1, 64, -3] };
    const w = new Writer();
    writeType777(w, spec, val);
    const back = readType777(new Reader(w.build()), spec, { n: 2 });
    t("container", back.n === 2 && back.tags.join(",") === "a,b" && back.home[1] === 64);
  }
  {
    const spec = ["switch", { compareTo: "k", fields: { a: "i32", b: "string" } }];
    const w = new Writer();
    writeType777(w, spec, "hi", { k: "b" });
    t("switch", readType777(new Reader(w.build()), spec, { k: "b" }) === "hi");
  }
  {
    const spec = ["mapper", { type: "varint", mappings: { 0: "overworld", "-1": "nether" } }];
    const w = new Writer();
    writeType777(w, spec, "nether", null);
    t("mapper", readType777(new Reader(w.build()), spec) === "nether");
  }
  // known dispatch enforces trailing
  {
    const id = PLAY_CLIENT_IDS.KEEP_ALIVE;
    const ok = decodePlay777(id, new Writer().i64(5n).build());
    let bad = false;
    try { decodePlay777(id, new Writer().i64(5n).u8(1).build()); } catch { bad = true; }
    t("dispatch-trailing", ok.name === "keep_alive" && bad);
  }
  // unknown packet never throws, carries raw
  {
    const p = decodePlay777(0x7f, new Uint8Array([1, 2, 3]));
    t("unknown-raw", p.raw.length === 3 && p.packetId === 0x7f);
  }
  // set_entity_data: real 26.3 serializer ids round trip through the play codec
  {
    const id = PLAY_CLIENT_IDS.SET_ENTITY_DATA;
    const body = encodeSetEntityData777(42, [
      { index: 0, type: 0, value: -5 },
      { index: 1, type: 1, value: 300 },
      { index: 3, type: 8, value: true },
      { index: 4, type: 4, value: "hi" },
    ], null);
    const p = decodePlay777(id, body);
    const m = p.fields.metadata;
    t("set-entity-data", p.name === "set_entity_data" && p.fields.entityId === 42 && m.length === 4 &&
      m[0].value === -5 && m[1].value === 300 && m[2].value === true && m[3].value === "hi" &&
      m[0].serializer === "BYTE" && m[1].serializer === "INT" && m[2].serializer === "BOOLEAN");
    const w2 = new Writer();
    writeType777(w2, PLAY_FIELDS_777.set_entity_data[0], p.fields);
    const p2 = decodePlay777(id, w2.build());
    t("set-entity-data-reencode", p2.fields.entityId === 42 && p2.fields.metadata.length === 4 && p2.fields.metadata[3].value === "hi");
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n, , d]) => n + (d ? " — " + d : ""));
  return { passed: checks.length - failed.length, total: checks.length, failed };
}
