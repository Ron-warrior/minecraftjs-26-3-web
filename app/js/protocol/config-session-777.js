// config-session-777.js — 26.3 (protocol 777) configuration lifecycle.
//
// Port of the 1.20.6 Configuration766 state machine
// (Reb0rnEnder/MinecraftJS 1.20.6 `client/js/net/configuration-1.20.6.js`,
// GPL-3.0) to exact-777 IDs and 26.3 builders. The 766 code is NOT reused:
// packet IDs, known-pack version and registry payloads all changed between
// 766 and 777, so this file re-implements the same lifecycle against our
// exact-777 codecs (proto-modern.js, config-modern.js).
//
// What it does: known-pack negotiation with cached registry values, cookie
// store (5 KiB native limit), feature flags, tags, keep-alive/ping answers,
// resource-pack/transfer/custom-payload/disconnect plumbing, and the
// finish_configuration handshake. Stateless decode-only helpers live in
// config-modern.js; this is the session that remembers them.
//
// Wire errors throw (like the 766 original): duplicate registry keys,
// omitted registry payloads without a negotiated known-pack value, oversize
// cookies, bad ports. Callers route those to a disconnect, never ignore.

import { Reader, Writer } from "../protocol/buffer.js";
import {
  CONFIG_CLIENT_IDS, CONFIG_SERVER_IDS, framePacket,
} from "../protocol/proto-modern.js";
import {
  decodeRegistryData, decodeUpdateTags, decodeUpdateEnabledFeatures,
  decodeSelectKnownPacks, decodeConfigKeepAlive, decodeConfigPing,
  decodeConfigDisconnect, decodeConfigCustomPayload, decodeResourcePackPush,
  decodeResourcePackPop, decodeStoreCookie, decodeTransfer,
  buildClientInformation, buildSelectKnownPacks, buildConfigKeepAlive,
  buildPong, buildResourcePackResponse,
} from "./config-modern.js";
import { readNbtAnonymous, writeNbtAnonymous } from "../protocol/nbt.js";

export const KNOWN_PACK_777 = Object.freeze({
  namespace: "minecraft", id: "core", version: "26.3",
});

// 777 Reader/Writer with the composites the config phase needs. Position
// packing matches config-modern (x:26 y:12 z:26); component/slot are carried
// as raw NBT roots here — the typed 777 chat/component + item-component
// schemas land with play-codec-777.js / item-slot-777.js (rung 2).
export class Reader777 extends Reader {
  position() {
    const v = this.i64();
    const m = (x, b) => Number(BigInt.asIntN(b, x));
    return [m(v >> 38n, 26), m(v, 12), m((v >> 12n) & 0x3ffffffn, 26)];
  }
  component() { return readNbtAnonymous(this); }
  slotNbt() { return readNbtAnonymous(this); }
}

export class Writer777 extends Writer {
  position(x, y, z) {
    return this.i64(((BigInt(x) & 0x3ffffffn) << 38n) |
      ((BigInt(z) & 0x3ffffffn) << 12n) | (BigInt(y) & 0xfffn));
  }
  component(tag) { return writeNbtAnonymous(this, tag); }
}

const idName = (ids) => Object.fromEntries(Object.entries(ids).map(([n, id]) => [id, n]));
const CONFIG_NAMES = idName(CONFIG_CLIENT_IDS);

export function configPacketName(id) {
  return CONFIG_NAMES[id] ?? ("unknown_" + id);
}

function count(r, max = 1048576) {
  const n = r.varint();
  if (!Number.isSafeInteger(n) || n < 0 || n > max) throw new Error("Invalid packet count");
  return n;
}

// Brand custom payload (vanilla `minecraft:brand`, plain string).
export function buildBrand777(brand = "MinecraftJS") {
  const body = new Writer().string("minecraft:brand").raw(new Writer().string(brand).build()).build();
  return framePacket(CONFIG_SERVER_IDS.CUSTOM_PAYLOAD, body);
}

export function buildCookieResponse777(key, value) {
  const w = new Writer().string(key).bool(!!value);
  if (value) {
    if (value.length > 5120) throw new RangeError("Cookie exceeds native limit");
    w.varint(value.length).raw(value);
  }
  return framePacket(CONFIG_SERVER_IDS.COOKIE_RESPONSE, w.build());
}

// Full 777 config dispatch with trailing-byte enforcement. Returns the same
// shapes as config-modern decoders plus {name} for empty packets.
export function decodeConfig777(packetId, bytes) {
  const r = new Reader(bytes);
  let p;
  switch (packetId) {
    case CONFIG_CLIENT_IDS.REGISTRY_DATA: p = decodeRegistryData(r); break;
    case CONFIG_CLIENT_IDS.UPDATE_TAGS: p = decodeUpdateTags(r); break;
    case CONFIG_CLIENT_IDS.UPDATE_ENABLED_FEATURES: p = decodeUpdateEnabledFeatures(r); break;
    case CONFIG_CLIENT_IDS.SELECT_KNOWN_PACKS: p = decodeSelectKnownPacks(r); break;
    case CONFIG_CLIENT_IDS.FINISH_CONFIGURATION: p = { name: "finish_configuration" }; break;
    case CONFIG_CLIENT_IDS.KEEP_ALIVE: p = decodeConfigKeepAlive(r); break;
    case CONFIG_CLIENT_IDS.PING: p = decodeConfigPing(r); break;
    case CONFIG_CLIENT_IDS.DISCONNECT: p = decodeConfigDisconnect(r); break;
    case CONFIG_CLIENT_IDS.CUSTOM_PAYLOAD: p = decodeConfigCustomPayload(r); break;
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_PUSH: p = decodeResourcePackPush(r); break;
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_POP: p = decodeResourcePackPop(r); break;
    case CONFIG_CLIENT_IDS.STORE_COOKIE: p = decodeStoreCookie(r); break;
    case CONFIG_CLIENT_IDS.TRANSFER: p = decodeTransfer(r); break;
    case CONFIG_CLIENT_IDS.COOKIE_REQUEST: p = { name: "cookie_request", key: r.string() }; break;
    case CONFIG_CLIENT_IDS.RESET_CHAT: p = { name: "reset_chat" }; break;
    default: return { name: "unknown_config", packetId };
  }
  if (r.remaining() !== 0) throw new Error("Trailing " + p.name + " data");
  return p;
}

export class Configuration777 {
  constructor(send, emit = () => {}, cookies = new Map(), knownPack = KNOWN_PACK_777) {
    this.send = send;
    this.emit = emit;
    this.cookies = cookies;
    this.knownPack = knownPack;
    this.selectedKnownPacks = [];
    this.cachedRegistryValues = 0;
    this.registries = new Map(); // registry id -> [{id, data, index}]
    this.features = [];
    this.tags = new Map();
    this.resourcePacks = new Map();
    this.customPayloads = [];
    this.transfer = null;
    this.disconnectReason = null;
    this.complete = false;
  }

  start(opts = {}) {
    const { brand = "MinecraftJS", viewDistance = 12 } = opts;
    this.send(buildBrand777(brand));
    this.send(buildClientInformation(viewDistance));
  }

  handle(packetId, bytes) {
    if (this.complete) throw new Error("Configuration already finished");
    const p = decodeConfig777(packetId, bytes);
    switch (p.name) {
      case "keep_alive":
        this.send(buildConfigKeepAlive(p.keepAliveId));
        break;
      case "ping":
        this.send(buildPong(p.pingId));
        break;
      case "select_known_packs": {
        const cached = this.knownPack;
        this.selectedKnownPacks = (cached && p.packs.some((x) =>
          x.namespace === cached.namespace && x.id === cached.id && x.version === cached.version))
          ? [{ ...cached }] : [];
        this.send(buildSelectKnownPacks(this.selectedKnownPacks));
        break;
      }
      case "cookie_request":
        this.send(buildCookieResponse777(p.key, this.cookies.get(p.key) ?? null));
        break;
      case "store_cookie":
        if (p.payload.length > 5120) throw new Error("Cookie exceeds native limit");
        this.cookies.set(p.key, p.payload.slice());
        break;
      case "registry_data": {
        const seen = new Set();
        const cached = this.selectedKnownPacks.length
          ? this.knownPack?.registries?.[p.registry] : null;
        const cachedByKey = cached ? new Map(cached.map((e) => [e.key ?? e.id, e.value ?? e.data])) : null;
        this.registries.set(p.registry, p.entries.map((e, index) => {
          if (seen.has(e.id)) throw new Error("Duplicate registry key " + e.id);
          seen.add(e.id);
          let value = e.data;
          if (value === null || value === undefined) {
            if (!cachedByKey?.has(e.id)) {
              throw new Error("Omitted registry payload without a negotiated known-pack value: " +
                p.registry + " / " + e.id);
            }
            value = cachedByKey.get(e.id);
            this.cachedRegistryValues++;
          }
          return { ...e, value, index };
        }));
        break;
      }
      case "update_tags":
        for (const reg of p.registries) this.tags.set(reg.registry, reg.tags);
        break;
      case "update_enabled_features":
        this.features = p.features;
        break;
      case "resource_pack_push":
        this.resourcePacks.set(p.id, p);
        // Accept onboard: real pack download/apply is a later rung; the
        // session must still answer or the server stalls in configuration.
        this.send(buildResourcePackResponse(p.id, 3)); // 3 = successfully downloaded
        this.send(buildResourcePackResponse(p.id, 4)); // 4 = valid (applied)
        break;
      case "resource_pack_pop":
        if (p.id) this.resourcePacks.delete(p.id);
        break;
      case "transfer":
        if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) {
          throw new Error("Invalid transfer port");
        }
        this.transfer = p;
        break;
      case "custom_payload":
        this.customPayloads.push(p);
        break;
      case "disconnect":
        this.disconnectReason = p.reason;
        break;
      case "finish_configuration":
        this.send(framePacket(CONFIG_SERVER_IDS.FINISH_CONFIGURATION, new Uint8Array(0)));
        this.complete = true;
        break;
      case "reset_chat":
      case "cookie_request":
      case "code_of_conduct":
      case "server_links":
      case "clear_dialog":
      case "show_dialog":
      case "post_effects":
      case "custom_report_details":
        break;
      default:
        break;
    }
    this.emit(p);
    return p;
  }

  // framed variant: first varint is the packet id (tcp.js Splitter output).
  handleFramed(framed) {
    const r = new Reader(framed);
    const id = r.varint();
    return this.handle(id, framed.subarray(r.offset));
  }
}

// ---- self-test (synthetic bytes, no network) ----
function encFrame(id, body) {
  return framePacket(id, body);
}

export function runConfigSession777SelfTest() {
  const checks = [];
  const t = (name, ok, detail = "") => checks.push([name, !!ok, detail]);
  const sent = [];
  const seen = [];
  const s = new Configuration777((b) => sent.push(b), (p) => seen.push(p.name));
  s.start({ brand: "TestBrand", viewDistance: 8 });
  t("start-brand-settings", sent.length === 2 && sent.every((b) => b.length > 2));

  // select_known_packs match -> echo cached pack
  {
    const w = new Writer().varint(1).string("minecraft").string("core").string("26.3");
    const p = s.handle(CONFIG_CLIENT_IDS.SELECT_KNOWN_PACKS, w.build());
    t("known-pack-match", p.name === "select_known_packs" && s.selectedKnownPacks.length === 1 &&
      sent.length === 3, JSON.stringify(s.selectedKnownPacks));
  }
  // mismatch -> empty selection
  {
    const s2 = new Configuration777(() => {}, () => {});
    const w = new Writer().varint(1).string("minecraft").string("core").string("99.9");
    s2.handle(CONFIG_CLIENT_IDS.SELECT_KNOWN_PACKS, w.build());
    t("known-pack-mismatch", s2.selectedKnownPacks.length === 0);
  }
  // registry_data with entries + tags + features
  {
    const w = new Writer();
    w.string("minecraft:worldgen/biome").varint(1);
    w.string("minecraft:plains").bool(true);
    const tag = { t: 10, name: "", v: { has_precipitation: { t: 1, v: 1 } } };
    writeNbtAnonymous(w, tag);
    const p = s.handle(CONFIG_CLIENT_IDS.REGISTRY_DATA, w.build());
    t("registry-store", p.name === "registry_data" && s.registries.get("minecraft:worldgen/biome")?.length === 1);
    // duplicate key throws
    let dup = false;
    try {
      const w2 = new Writer();
      w2.string("minecraft:test").varint(2);
      w2.string("a").bool(false); w2.string("a").bool(false);
      s.handle(CONFIG_CLIENT_IDS.REGISTRY_DATA, w2.build());
    } catch { dup = true; }
    t("registry-dup-reject", dup);
    // omitted value without known-pack cache throws
    let omit = false;
    try {
      const w3 = new Writer();
      w3.string("minecraft:test2").varint(1);
      w3.string("b").bool(false);
      s.handle(CONFIG_CLIENT_IDS.REGISTRY_DATA, w3.build());
    } catch { omit = true; }
    t("registry-omitted-reject", omit);
  }
  // cookie round-trip + limit
  {
    const w = new Writer().string("k").varint(3).raw(new Uint8Array([1, 2, 3]));
    s.handle(CONFIG_CLIENT_IDS.STORE_COOKIE, w.build());
    t("cookie-store", s.cookies.get("k")?.length === 3);
    let big = false;
    try { buildCookieResponse777("k", new Uint8Array(5121)); } catch { big = true; }
    t("cookie-limit", big);
  }
  // keep-alive + ping answer
  {
    const n0 = sent.length;
    s.handle(CONFIG_CLIENT_IDS.KEEP_ALIVE, new Writer().i64(123n).build());
    s.handle(CONFIG_CLIENT_IDS.PING, new Writer().i32(7).build());
    t("keep-ping-answer", sent.length === n0 + 2);
  }
  // transfer validation
  {
    let bad = false;
    try { s.handle(CONFIG_CLIENT_IDS.TRANSFER, new Writer().string("h").varint(0).build()); } catch { bad = true; }
    t("transfer-port-reject", bad);
    s.handle(CONFIG_CLIENT_IDS.TRANSFER, new Writer().string("h").varint(25565).build());
    t("transfer-store", s.transfer?.port === 25565);
  }
  // finish completes; further packets throw
  {
    s.handle(CONFIG_CLIENT_IDS.FINISH_CONFIGURATION, new Uint8Array(0));
    let after = false;
    try { s.handle(CONFIG_CLIENT_IDS.PING, new Writer().i32(1).build()); } catch { after = true; }
    t("finish-locks", s.complete && after);
  }
  // trailing bytes rejected
  {
    const s3 = new Configuration777(() => {}, () => {});
    let trail = false;
    try {
      const body = new Writer().i32(1).u8(0x99).build();
      s3.handle(CONFIG_CLIENT_IDS.PING, body);
    } catch { trail = true; }
    t("trailing-reject", trail);
  }
  const failed = checks.filter(([, ok]) => !ok).map(([n, , d]) => n + (d ? " — " + d : ""));
  return { passed: checks.length - failed.length, total: checks.length, failed };
}
