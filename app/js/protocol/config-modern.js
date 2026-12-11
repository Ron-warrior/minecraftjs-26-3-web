// config-modern.js — 26.3 (protocol 777) CONFIGURATION-state codecs.
// Field layouts ported from horizon-protocol (GPL-3.0, see
// a horizon-protocol Rust tree (configuration.rs + buf.rs, not in this repo):
// Opt<T> = bool+value, OptVarInt (0=None else -1), List = varint+items,
// Ident = varint-string, BytesN/BitSet = varint-byte-array, Pos/SectionPos/
// ChunkPos/GlobalPos packing, ClientInformation defaults.
import { Reader, Writer } from "../protocol/buffer.js";
import { readNbtAnonymous, writeNbtAnonymous } from "../protocol/nbt.js";
import { CONFIG_CLIENT_IDS, CONFIG_SERVER_IDS, framePacket } from "../protocol/proto-modern.js";

// ---- low-level composites ----
export function readList(r, fn) {
  const n = r.varint();
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = fn(r);
  return out;
}
export function writeList(w, arr, fn) {
  w.varint(arr.length);
  for (const v of arr) fn(w, v);
  return w;
}
export function readByteArray(r) {
  return r.bytesN(r.varint());
}
export function writeByteArray(w, bytes) {
  w.varint(bytes.length);
  w.raw(bytes);
  return w;
}
export function readOpt(r, fn) {
  return r.bool() ? fn(r) : null;
}
export function writeOpt(w, v, fn) {
  w.bool(v !== null && v !== undefined);
  if (v !== null && v !== undefined) fn(w, v);
  return w;
}
export function readOptVarInt(r) {
  const v = r.varint();
  return v === 0 ? null : v - 1;
}
export function writeOptVarInt(w, v) {
  return w.varint(v === null || v === undefined ? 0 : v + 1);
}
// 26.3 network NBT is anonymous (no root name).
export function readNbt(r) {
  return readNbtAnonymous(r);
}

export function writeNbt(w, tag) {
  return writeNbtAnonymous(w, tag);
}

// BlockPos packing (vanilla: x:26 <<38 | z:26 <<12 | y:12).
function sext(v, bits) {
  const m = 1n << BigInt(bits - 1);
  const mask = (1n << BigInt(bits)) - 1n;
  return Number(((BigInt(v) & mask) ^ m) - m);
}
export function readBlockPos(r) {
  const v = r.i64();
  return [sext(v >> 38n, 26), sext(v, 12), sext((v >> 12n) & 0x3ffffffn, 26)];
}
export function writeBlockPos(w, [x, y, z]) {
  return w.i64(((BigInt(x) & 0x3ffffffn) << 38n) | ((BigInt(z) & 0x3ffffffn) << 12n) | (BigInt(y) & 0xfffn));
}
// SectionPos: x:22 <<42 | z:22 <<20 | y:20.
export function readSectionPos(r) {
  const v = r.i64();
  return [sext(v >> 42n, 22), sext(v, 20), sext((v >> 20n) & 0x3fffffn, 22)];
}
// ChunkPos: x low 32, z high 32.
export function readChunkPos(r) {
  const v = r.i64();
  return [Number(BigInt.asIntN(32, v)), Number(BigInt.asIntN(32, v >> 32n))];
}
export function readGlobalPos(r) {
  return { dimension: r.string(), pos: readBlockPos(r) };
}
export function writeGlobalPos(w, g) {
  w.string(g.dimension);
  return writeBlockPos(w, g.pos);
}

// ---- config decoders (server -> client) ----
export function decodeRegistryData(r) {
  const registry = r.string();
  const entries = readList(r, (rr) => ({ id: rr.string(), data: readOpt(rr, readNbt) }));
  return { name: "registry_data", registry, entries };
}
export function decodeUpdateTags(r) {
  const registries = readList(r, (rr) => ({
    registry: rr.string(),
    tags: readList(rr, (rrr) => ({ name: rrr.string(), ids: readList(rrr, (x) => x.varint()) })),
  }));
  return { name: "update_tags", registries };
}
export function decodeUpdateEnabledFeatures(r) {
  return { name: "update_enabled_features", features: readList(r, (rr) => rr.string()) };
}
export function decodeSelectKnownPacks(r) {
  const packs = readList(r, (rr) => ({ namespace: rr.string(), id: rr.string(), version: rr.string() }));
  return { name: "select_known_packs", packs };
}
export function decodeConfigKeepAlive(r) {
  return { name: "keep_alive", keepAliveId: r.i64() };
}
export function decodeConfigPing(r) {
  return { name: "ping", pingId: r.i32() };
}
export function decodeConfigDisconnect(r) {
  return { name: "disconnect", reason: readNbt(r) };
}
export function decodeConfigCustomPayload(r) {
  return { name: "custom_payload", channel: r.string(), data: r.rest() };
}
export function decodeResourcePackPush(r) {
  return {
    name: "resource_pack_push", id: r.uuid(), url: r.string(),
    hash: r.string(), required: r.bool(), prompt: readOpt(r, readNbt),
  };
}
export function decodeResourcePackPop(r) {
  const has = r.bool();
  return { name: "resource_pack_pop", id: has ? r.uuid() : null };
}
export function decodeStoreCookie(r) {
  return { name: "store_cookie", key: r.string(), payload: readByteArray(r) };
}
export function decodeTransfer(r) {
  return { name: "transfer", host: r.string(), port: r.varint() };
}

export function decodeModernConfig(packetId, bytes) {
  const r = new Reader(bytes);
  switch (packetId) {
    case CONFIG_CLIENT_IDS.REGISTRY_DATA: return decodeRegistryData(r);
    case CONFIG_CLIENT_IDS.UPDATE_TAGS: return decodeUpdateTags(r);
    case CONFIG_CLIENT_IDS.UPDATE_ENABLED_FEATURES: return decodeUpdateEnabledFeatures(r);
    case CONFIG_CLIENT_IDS.SELECT_KNOWN_PACKS: return decodeSelectKnownPacks(r);
    case CONFIG_CLIENT_IDS.FINISH_CONFIGURATION: return { name: "finish_configuration" };
    case CONFIG_CLIENT_IDS.KEEP_ALIVE: return decodeConfigKeepAlive(r);
    case CONFIG_CLIENT_IDS.PING: return decodeConfigPing(r);
    case CONFIG_CLIENT_IDS.DISCONNECT: return decodeConfigDisconnect(r);
    case CONFIG_CLIENT_IDS.CUSTOM_PAYLOAD: return decodeConfigCustomPayload(r);
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_PUSH: return decodeResourcePackPush(r);
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_POP: return decodeResourcePackPop(r);
    case CONFIG_CLIENT_IDS.STORE_COOKIE: return decodeStoreCookie(r);
    case CONFIG_CLIENT_IDS.TRANSFER: return decodeTransfer(r);
    default: return { name: "unknown_config", packetId };
  }
}

// ---- config builders (client -> server) ----
export function buildClientInformation(viewDistance = 12) {
  const w = new Writer();
  w.string("en_us").i8(viewDistance).varint(0).bool(true).u8(0x7f)
    .varint(1).bool(false).bool(true).varint(0);
  return framePacket(CONFIG_SERVER_IDS.CLIENT_INFORMATION, w.build());
}
export function buildSelectKnownPacks(packs = [{ namespace: "minecraft", id: "core", version: "26.3" }]) {
  const w = new Writer();
  writeList(w, packs, (ww, p) => { ww.string(p.namespace).string(p.id).string(p.version); });
  return framePacket(CONFIG_SERVER_IDS.SELECT_KNOWN_PACKS, w.build());
}
export function buildConfigKeepAlive(id) {
  return framePacket(CONFIG_SERVER_IDS.KEEP_ALIVE, new Writer().i64(BigInt(id)).build());
}
export function buildPong(id) {
  return framePacket(CONFIG_SERVER_IDS.PONG, new Writer().i32(id).build());
}
export function buildResourcePackResponse(uuid, action) {
  const w = new Writer().uuid(uuid).varint(action);
  return framePacket(CONFIG_SERVER_IDS.RESOURCE_PACK, w.build());
}

// ---- self-test (round-trips, no network) ----
export function runConfigModernSelfTest() {
  const checks = [];
  const t = (name, ok) => checks.push([name, !!ok]);
  const j = (v) => JSON.stringify(v);
  // registry_data with NBT entry + absent-data entry
  {
    const w = new Writer();
    w.string("minecraft:worldgen/biome").varint(2);
    w.string("minecraft:plains").bool(true);
    writeNbt(w, { t: 10, name: "", v: { has_precipitation: { t: 1, v: 1 }, temperature: { t: 5, v: 0.8 } } });
    w.string("minecraft:desert").bool(false);
    const got = decodeRegistryData(new Reader(w.build()));
    t("registry-data", got.registry === "minecraft:worldgen/biome" && got.entries.length === 2 &&
      got.entries[0].id === "minecraft:plains" && got.entries[0].data && got.entries[1].data === null);
  }
  // update_tags
  {
    const w = new Writer();
    w.varint(1).string("minecraft:block").varint(1).string("minecraft:logs").varint(3).varint(1).varint(2).varint(300);
    const got = decodeUpdateTags(new Reader(w.build()));
    t("update-tags", got.registries[0].tags[0].ids.join(",") === "1,2,300");
  }
  // select_known_packs + client_information builder shape
  {
    const w = new Writer();
    w.varint(1).string("minecraft").string("core").string("26.3");
    const got = decodeSelectKnownPacks(new Reader(w.build()));
    t("known-packs", got.packs[0].version === "26.3");
    const ci = buildClientInformation(12);
    t("client-info-frame", ci[0] > 0 && ci.length > 8);
    const skp = buildSelectKnownPacks();
    t("select-packs-frame", skp.length > 5);
    t("finish-frame", buildConfigFinish().length === 2);
  }
  // pos codecs: round-trip incl. negatives
  {
    const w = new Writer();
    writeBlockPos(w, [-30000000, -64, 29999999]);
    const p = readBlockPos(new Reader(w.build()));
    t("block-pos", j(p) === j([-30000000, -64, 29999999]));
    const w2 = new Writer();
    w2.i64(((1n & 0x3fffffn) << 42n) | ((2n & 0x3fffffn) << 20n) | (3n & 0xfffffn));
    const s = readSectionPos(new Reader(w2.build()));
    t("section-pos", j(s) === j([1, 3, 2]));
    const w3 = new Writer();
    w3.i64((BigInt(-5) & 0xffffffffn) | (BigInt(7) << 32n));
    const c = readChunkPos(new Reader(w3.build()));
    t("chunk-pos", j(c) === j([-5, 7]));
  }
  // opt_varint
  {
    const w = new Writer();
    writeOptVarInt(w, null); writeOptVarInt(w, 0); writeOptVarInt(w, 2);
    const r = new Reader(w.build());
    t("opt-varint", readOptVarInt(r) === null && readOptVarInt(r) === 0 && readOptVarInt(r) === 2);
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n]) => n);
  return { passed: checks.length - failed.length, total: checks.length, failed };
}

function buildConfigFinish() {
  return framePacket(CONFIG_SERVER_IDS.FINISH_CONFIGURATION, new Uint8Array(0));
}
export { buildConfigFinish };
