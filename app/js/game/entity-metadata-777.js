// entity-metadata-777.js — 26.3 (protocol 777) entity metadata reader.
//
// Wire shape ported from the 1.20.6 metadata engine (766
// `entity-metadata-1.20.6.js`, GPL-3.0): index-u8 entries terminated by
// 0xff, each with a varint TYPE id and a typed value. TYPE ids and the
// per-entity INDEX tables are registry/jar data for 777 and are NOT copied
// from 766 here — this file implements the wire engine with the 777 type
// switch, and per-entity index assignments land from the 26.3 jar as rung 2.
//
// Types below follow the post-1.20 family (byte, varint, float, string,
// component, optional component, slot, bool, rotation, position, optional
// position, direction, optional uuid, blockstate, optional blockstate, nbt,
// particle, ...). Hispano: exact numeric ids per type need jar
// confirmation; the switch below is marked PROVISIONAL where the 777 order
// may differ, and throws a named error (not garbage) on unknown types.

import { Reader, Writer } from "../protocol/buffer.js";
import { readNbtRoot } from "../protocol/nbt.js";
import { readSlot777 } from "../protocol/item-slot-777.js";

export const META_END = 0xff;

// Type ids: PROVISIONAL order pending 26.3 jar confirmation (mirrors the
// 1.20.x family; unknown ids throw with the index attached).
export const META_TYPE = Object.freeze({
  BYTE: 0, VARINT: 1, FLOAT: 2, STRING: 3, COMPONENT: 4, OPT_COMPONENT: 5,
  SLOT: 6, BOOL: 7, ROTATION: 8, POSITION: 9, OPT_POSITION: 10,
  DIRECTION: 11, OPT_UUID: 12, BLOCKSTATE: 13, OPT_BLOCKSTATE: 14,
  NBT: 15, PARTICLE: 16, VILLAGER_DATA: 17, OPT_VARINT: 18, POSE: 19,
});

function readPosition(r) {
  const v = r.i64();
  const m = (x, b) => Number(BigInt.asIntN(b, x));
  return [m(v >> 38n, 26), m(v, 12), m((v >> 12n) & 0x3ffffffn, 26)];
}

export function readMetadataValue777(r, type) {
  switch (type) {
    case META_TYPE.BYTE: return r.i8();
    case META_TYPE.VARINT: return r.varint();
    case META_TYPE.FLOAT: return r.f32();
    case META_TYPE.STRING: return r.string();
    case META_TYPE.COMPONENT: case META_TYPE.NBT: return readNbtRoot(r);
    case META_TYPE.OPT_COMPONENT: return r.bool() ? readNbtRoot(r) : null;
    case META_TYPE.SLOT: return readSlot777(r);
    case META_TYPE.BOOL: return r.bool();
    case META_TYPE.ROTATION: return { x: r.f32(), y: r.f32(), z: r.f32() };
    case META_TYPE.POSITION: return readPosition(r);
    case META_TYPE.OPT_POSITION: return r.bool() ? readPosition(r) : null;
    case META_TYPE.DIRECTION: return r.varint();
    case META_TYPE.OPT_UUID: return r.bool() ? r.uuid() : null;
    case META_TYPE.BLOCKSTATE: return r.varint();
    case META_TYPE.OPT_BLOCKSTATE: return r.varint(); // 0 = absent (no bool)
    case META_TYPE.PARTICLE: return { id: r.varint(), data: r.rest().length ? null : null };
    case META_TYPE.VILLAGER_DATA: return { kind: r.varint(), profession: r.varint(), level: r.varint() };
    case META_TYPE.OPT_VARINT: { const v = r.varint(); return v === 0 ? null : v - 1; }
    case META_TYPE.POSE: return r.varint();
    default: throw new Error("Unknown 777 metadata type " + type);
  }
}

// index -> {type, value}. Throws with the entry index on unknown types so a
// corpus capture can pinpoint the gap instead of mis-decoding the stream.
export function readEntityMetadata777(r) {
  const out = {};
  for (;;) {
    const index = r.u8();
    if (index === META_END) break;
    const type = r.varint();
    try {
      out[index] = { type, value: readMetadataValue777(r, type) };
    } catch (e) {
      throw new Error("metadata entry " + index + " type " + type + ": " + (e.message || e));
    }
    if (Object.keys(out).length > 256) throw new Error("Metadata runaway");
  }
  return out;
}

export function runMetadata777SelfTest() {
  const checks = [];
  const t = (n, ok, d = "") => checks.push([n, !!ok, d]);
  // byte + string + bool + varint entries then terminator
  const w = new Writer();
  w.u8(0).varint(META_TYPE.BYTE).i8(-5);
  w.u8(2).varint(META_TYPE.STRING).string("hi");
  w.u8(3).varint(META_TYPE.BOOL).bool(true);
  w.u8(0xff);
  const back = readEntityMetadata777(new Reader(w.build()));
  t("basic", back[0].value === -5 && back[2].value === "hi" && back[3].value === true);
  // unknown type names the entry
  let named = false;
  try {
    const w2 = new Writer();
    w2.u8(4).varint(99).u8(0xff);
    readEntityMetadata777(new Reader(w2.build()));
  } catch (e) { named = /entry 4 type 99/.test(e.message); }
  t("unknown-names-entry", named);
  // missing terminator underflows (never returns partial silently)
  let under = false;
  try {
    const w3 = new Writer();
    w3.u8(0).varint(META_TYPE.BYTE).i8(1);
    readEntityMetadata777(new Reader(w3.build()));
  } catch { under = true; }
  t("terminator-required", under);
  const failed = checks.filter(([, ok]) => !ok).map(([n, , d]) => n + (d ? " — " + d : ""));
  return { passed: checks.length - failed.length, total: checks.length, failed };
}