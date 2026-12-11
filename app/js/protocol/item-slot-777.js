// item-slot-777.js — 26.3 (protocol 777) item stack (Slot) codec scaffold.
//
// Shape ported from the 1.20.5+ component Slot (Reb0rnEnder/MinecraftJS 1.20.6
// `client/js/net/item-components-1.20.6.js` architecture, GPL-3.0) to our
// exact-777 wire: component IDs/names come from the live CONFIG registries
// at runtime, component VALUES ride as raw NBT roots until the jar-extracted
// 777 component schema lands (rung 2). Nothing here hardcodes 766 tables.
//
// Wire (1.20.5+ family, 777 keeps it):
//   VarInt count; if count == 0 -> empty slot, nothing follows.
//   else VarInt itemId, VarInt addedCount, VarInt removedCount,
//   then addedCount x (VarInt componentId, NBT value),
//   then removedCount x (VarInt componentId, no value).
// Empty-vs-absent: count 0 IS the empty slot (no separate bool).
//
// Validation mirrors the 766 original: collection bounds, component id
// bounds against the negotiated registry size, no trailing bytes (callers
// enforce per-packet via complete()).

import { Reader, Writer } from "../protocol/buffer.js";
import { readNbtAnonymous, writeNbtAnonymous } from "../protocol/nbt.js";

export const MAX_COMPONENTS = 1048576;

// Runtime component registry: id <-> name. Filled from CONFIG
// `minecraft:data_component_type` (or the 26.x equivalent id) once the
// session negotiates registries; until then ids are carried numerically.
let idToName = new Map();
let nameToId = new Map();
let registrySize = 0;

export function setSlotComponentRegistry(names) {
  idToName = new Map(names.map((n, i) => [i, n]));
  nameToId = new Map(names.map((n, i) => [n, i]));
  registrySize = names.length;
}

export function slotComponentName(id) {
  return idToName.get(id) ?? ("component_" + id);
}

function coll(n, what) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 1024) throw new Error("Invalid " + what + " count " + n);
  return n;
}

// {count, id, added:[{id,name,value}], removed:[{id,name}]} or {count:0} empty.
export function readSlot777(r) {
  const count = r.varint();
  if (!Number.isSafeInteger(count) || count < 0 || count > 99) throw new Error("Invalid slot count " + count);
  if (count === 0) return { count: 0, empty: true };
  const id = r.varint();
  if (!Number.isSafeInteger(id) || id < 0) throw new Error("Invalid slot item id " + id);
  const nAdd = coll(r.varint(), "component-add");
  const nRem = coll(r.varint(), "component-remove");
  const added = [];
  for (let i = 0; i < nAdd; i++) {
    const cid = r.varint();
    if (registrySize && (cid < 0 || cid >= registrySize)) throw new Error("Component id out of range " + cid);
    added.push({ id: cid, name: slotComponentName(cid), value: readNbtAnonymous(r) });
  }
  const removed = [];
  for (let i = 0; i < nRem; i++) {
    const cid = r.varint();
    if (registrySize && (cid < 0 || cid >= registrySize)) throw new Error("Component id out of range " + cid);
    removed.push({ id: cid, name: slotComponentName(cid) });
  }
  return { count, id, added, removed, empty: false };
}

export function writeSlot777(w, slot) {
  if (!slot || slot.empty || slot.count === 0) return w.varint(0);
  w.varint(slot.count).varint(slot.id);
  const added = slot.added || [], removed = slot.removed || [];
  w.varint(added.length).varint(removed.length);
  for (const c of added) {
    const cid = c.id ?? nameToId.get(c.name);
    if (cid === undefined) throw new Error("Unknown component " + (c.name ?? c.id));
    w.varint(cid);
    writeNbtAnonymous(w, c.value);
  }
  for (const c of removed) {
    const cid = c.id ?? nameToId.get(c.name);
    if (cid === undefined) throw new Error("Unknown component " + (c.name ?? c.id));
    w.varint(cid);
  }
  return w;
}

export function readSlotList777(r, max = 1048576) {
  const n = r.varint();
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new Error("Invalid slot list length");
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = readSlot777(r);
  return out;
}

export function writeSlotList777(w, slots) {
  w.varint(slots.length);
  for (const s of slots) writeSlot777(w, s);
  return w;
}

// ---- self-test (synthetic round-trips, no network) ----
export function runSlot777SelfTest() {
  const checks = [];
  const t = (n, ok, d = "") => checks.push([n, !!ok, d]);
  // empty
  t("empty", readSlot777(new Reader(writeSlot777(new Writer(), { count: 0 }).build())).empty === true);
  // plain item, no components
  {
    const back = readSlot777(new Reader(writeSlot777(new Writer(),
      { count: 1, id: 5, added: [], removed: [] }).build()));
    t("plain", back.count === 1 && back.id === 5 && back.added.length === 0);
  }
  // components ride as NBT
  {
    const tag = { t: 8, name: "", v: "diamond" };
    const back = readSlot777(new Reader(writeSlot777(new Writer(),
      { count: 3, id: 9, added: [{ id: 0, value: tag }], removed: [{ id: 1 }] }).build()));
    t("components", back.added.length === 1 && back.added[0].value.v === "diamond" &&
      back.removed.length === 1 && back.removed[0].id === 1);
  }
  // registry bounds enforced once negotiated
  {
    setSlotComponentRegistry(["a", "b"]);
    let bad = false;
    try { readSlot777(new Reader(new Writer().varint(1).varint(0).varint(1).varint(0).varint(7).u8(0).build())); }
    catch { bad = true; }
    t("registry-bound", bad);
    setSlotComponentRegistry([]);
    registrySize = 0; idToName = new Map(); nameToId = new Map();
  }
  // count bounds
  {
    let bad = false;
    try { readSlot777(new Reader(new Writer().varint(100).build())); } catch { bad = true; }
    t("count-bound", bad);
  }
  // list round-trip
  {
    const slots = [{ count: 0 }, { count: 2, id: 4, added: [], removed: [] }];
    const back = readSlotList777(new Reader(writeSlotList777(new Writer(), slots).build()));
    t("list", back.length === 2 && back[0].empty && back[1].id === 4);
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n, , d]) => n + (d ? " — " + d : ""));
  return { passed: checks.length - failed.length, total: checks.length, failed };
}
