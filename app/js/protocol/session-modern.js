// session-modern.js — 26.3 (proto 777) login → config → play driver.
//
// Context-Protocol rung 5: one unit per write. This unit is the session state
// machine only (no rendering). It reuses VanillaSocket framing/compression
// (js/net/tcp.js — version-agnostic VarInt+threshold) and the exact
// 777 codecs (proto-modern.js, config-modern.js).
//
// Frame (rung 0): joining a 26.3 server completes login hello →
// login_finished + login_acknowledged → config registries/tags/packs →
// finish_configuration → play login + chunks. Acceptance: loopback harness
// (runModernLoopback below) drives the same handlers with synthetic bytes.

import { Reader, Writer } from "../protocol/buffer.js";
import {
  NEXT_STATE, LOGIN_CLIENT_IDS, CONFIG_CLIENT_IDS, CONFIG_SERVER_IDS, PLAY_CLIENT_IDS,
  buildHandshake, buildLoginStart, buildLoginAcknowledged, buildConfigFinish,
  framePacket,
  decodePlayLogin, decodePlayPosition, decodeKeepAlive, decodeBlockUpdate,
  decodeSectionBlocksUpdate, decodeLevelChunkWithLight, parseLevelChunkSections,
} from "../protocol/proto-modern.js";
import {
  decodeRegistryData, decodeUpdateTags, decodeSelectKnownPacks,
  buildClientInformation, buildSelectKnownPacks, buildPong,
  decodeStoreCookie, decodeResourcePackPush, decodeResourcePackPop,
  decodeTransfer, decodeConfigCustomPayload, decodeConfigDisconnect,
  buildConfigKeepAlive, buildResourcePackResponse,
} from "./config-modern.js";
import { readChunkSection } from "../protocol/chunk-modern.js";

export const MODERN_SECTIONS_DEFAULT = 24; // overworld -64..384

export function createModernSession(opts = {}) {
  const s = {
    phase: "login", // login -> config -> play
    socket: opts.socket || null,
    sectionCount: opts.sectionCount || MODERN_SECTIONS_DEFAULT,
    registries: new Map(),
    tags: null,
    chunks: new Map(), // "x,z" -> {sections, blockEntities}
    entityId: -1,
    position: null,
    onEvent: opts.onEvent || (() => {}),
    send: (bytes) => { if (s.socket) s.socket._send
      ? s.socket._send(stripFrame(bytes)) : s.socket.sendBinary?.(bytes); },
  };
  return s;
}

// framePacket() output includes the length prefix; VanillaSocket._send expects
// the raw packet (id+body) and frames itself — strip the length varint here.
function stripFrame(framed) {
  let o = 0, shift = 0;
  for (;;) { const b = framed[o++]; shift += 7; if (!(b & 0x80)) break; if (shift > 35) break; }
  return framed.subarray(o);
}

function sendRaw(s, idPlusBody) { s.send(idPlusBody); }

export function modernLoginHello(s, username, uuid) {
  s.phase = "login";
  return buildLoginStart(username, uuid);
}

export function handleModernLoginPacket(s, packetId, bytes) {
  const r = new Reader(bytes);
  if (packetId === LOGIN_CLIENT_IDS.LOGIN_FINISHED) {
    // 26.3 LoginFinished: UUID + username + properties (forward-compatible: stop after the name).
    let uuid = null, username = null;
    try { uuid = r.uuid(); username = r.string(); } catch {}
    s.phase = "config";
    s.onEvent({ type: "login_finished" });
    return { name: "login_finished", uuid, username, next: [buildLoginAcknowledged()] };
  }
  if (packetId === LOGIN_CLIENT_IDS.LOGIN_COMPRESSION) {
    const threshold = r.varint();
    if (s.socket?.split) s.socket.split.threshold = threshold;
    return { name: "login_compression", threshold };
  }
  if (packetId === LOGIN_CLIENT_IDS.LOGIN_DISCONNECT) {
    return { name: "disconnect", phase: "login" };
  }
  return { name: "unknown_login", packetId };
}

export function handleModernConfigPacket(s, packetId, bytes) {
  const r = new Reader(bytes);
  switch (packetId) {
    case CONFIG_CLIENT_IDS.REGISTRY_DATA: {
      const reg = decodeRegistryData(r);
      s.registries.set(reg.registry, reg.entries);
      s.onEvent({ type: "registry", id: reg.registry, count: reg.entries.length });
      return reg;
    }
    case CONFIG_CLIENT_IDS.UPDATE_TAGS: {
      s.tags = decodeUpdateTags(r);
      return s.tags;
    }
    case CONFIG_CLIENT_IDS.SELECT_KNOWN_PACKS: {
      decodeSelectKnownPacks(r);
      return { name: "select_known_packs", next: [buildSelectKnownPacks()] };
    }
    case CONFIG_CLIENT_IDS.FINISH_CONFIGURATION: {
      // Client information belongs to the configuration state; it must go out
      // BEFORE finishing configuration. Sending it afterwards puts config id 0
      // on the play wire, where the server reads it as accept_teleportation and
      // disconnects with "failed to fill whole buffer".
      s.phase = "play";
      s.onEvent({ type: "config_finished" });
      return { name: "finish_configuration", next: [buildClientInformation(), buildConfigFinish()] };
    }
    case CONFIG_CLIENT_IDS.KEEP_ALIVE: {
      const id = Number(r.i64());
      return { name: "keep_alive", next: [buildConfigKeepAlive(id)] };
    }
    case CONFIG_CLIENT_IDS.PING: {
      const id = r.i32();
      return { name: "ping", next: [buildPong(id)] };
    }
    // Rung 1 (ported 1.20.6 lifecycle): remember + answer instead of
    // stalling the server in configuration. Cookie store is capped at the
    // native 5 KiB; resource packs are accepted-but-not-applied (download/
    // apply is its own rung); transfer/disconnect/custom payloads are
    // recorded and emitted for the UI layer.
    case CONFIG_CLIENT_IDS.STORE_COOKIE: {
      const c = decodeStoreCookie(r);
      if (c.payload.length > 5120) throw new Error("Cookie exceeds native limit");
      (s.cookies ||= new Map()).set(c.key, c.payload.slice());
      s.onEvent({ type: "cookie", key: c.key });
      return c;
    }
    case CONFIG_CLIENT_IDS.COOKIE_REQUEST: {
      const key = r.string();
      const v = s.cookies?.get(key) ?? null;
      const w = new Writer();
      w.string(key).bool(!!v);
      if (v) { w.varint(v.length); w.raw(v); }
      return { name: "cookie_request", key, next: [framePacket(CONFIG_SERVER_IDS.COOKIE_RESPONSE, w.build())] };
    }
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_PUSH: {
      const p = decodeResourcePackPush(r);
      (s.resourcePacks ||= new Map()).set(p.id, p);
      s.onEvent({ type: "resource_pack", id: p.id });
      return { name: "resource_pack_push", next: [buildResourcePackResponse(p.id, 3), buildResourcePackResponse(p.id, 4)] };
    }
    case CONFIG_CLIENT_IDS.RESOURCE_PACK_POP: {
      const p = decodeResourcePackPop(r);
      if (p.id) s.resourcePacks?.delete(p.id);
      return p;
    }
    case CONFIG_CLIENT_IDS.TRANSFER: {
      const p = decodeTransfer(r);
      if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) throw new Error("Invalid transfer port");
      s.transfer = p;
      s.onEvent({ type: "transfer", ...p });
      return p;
    }
    case CONFIG_CLIENT_IDS.CUSTOM_PAYLOAD: {
      const p = decodeConfigCustomPayload(r);
      (s.customPayloads ||= []).push(p);
      return p;
    }
    case CONFIG_CLIENT_IDS.DISCONNECT: {
      const p = decodeConfigDisconnect(r);
      s.disconnectReason = p.reason;
      return p;
    }
    case CONFIG_CLIENT_IDS.RESET_CHAT:
      return { name: "reset_chat" };
    default: return { name: "unknown_config", packetId };
  }
}

export function chunkKey(x, z) { return x + "," + z; }

export function handleModernPlayPacket(s, packetId, bytes) {
  const r = new Reader(bytes);
  switch (packetId) {
    case PLAY_CLIENT_IDS.LOGIN: {
      const login = decodePlayLogin(r);
      s.entityId = login.entityId;
      s.onEvent({ type: "play_login", login });
      return login;
    }
    case PLAY_CLIENT_IDS.PLAYER_POSITION: {
      const p = decodePlayPosition(r);
      s.position = p;
      s.onEvent({ type: "position", p });
      return p;
    }
    case PLAY_CLIENT_IDS.KEEP_ALIVE: {
      const k = decodeKeepAlive(r);
      s.onEvent({ type: "keep_alive", k });
      return k;
    }
    case PLAY_CLIENT_IDS.BLOCK_UPDATE: {
      const u = decodeBlockUpdate(r);
      applyBlockUpdate(s, u.pos, u.state);
      return u;
    }
    case PLAY_CLIENT_IDS.SECTION_BLOCKS_UPDATE: {
      const u = decodeSectionBlocksUpdate(r);
      for (const c of u.changes) applySectionChange(s, u.section, c);
      return u;
    }
    case PLAY_CLIENT_IDS.LEVEL_CHUNK_WITH_LIGHT: {
      const pkt = decodeLevelChunkWithLight(r);
      const col = parseLevelChunkSections(pkt, s.sectionCount);
      s.chunks.set(chunkKey(pkt.x, pkt.z), { x: pkt.x, z: pkt.z, col, light: pkt.light });
      s.onEvent({ type: "chunk", x: pkt.x, z: pkt.z, sections: col.count });
      return { name: "level_chunk_with_light", x: pkt.x, z: pkt.z, sections: col.count };
    }
    case PLAY_CLIENT_IDS.FORGET_LEVEL_CHUNK: {
      const x = r.i32(), z = r.i32();
      s.chunks.delete(chunkKey(x, z));
      return { name: "forget_level_chunk", x, z };
    }
    default: return { name: "unknown_modern", packetId };
  }
}

function sectionIndex(s, worldY) {
  const minY = -64;
  return Math.floor((worldY - minY) / 16);
}

export function applyBlockUpdate(s, pos, state) {
  const [x, y, z] = pos;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  const e = s.chunks.get(chunkKey(cx, cz));
  if (!e) return false;
  const si = sectionIndex(s, y);
  const sec = e.col.sections[si];
  if (!sec) return false;
  const lx = ((x % 16) + 16) % 16, ly = ((y % 16) + 16) % 16, lz = ((z % 16) + 16) % 16;
  const idx = (ly * 16 + lz) * 16 + lx;
  if (sec.blocks.indices) sec.blocks.indices[idx] = state;
  else { sec.blocks.kind = "indirect"; sec.blocks.indices = new Uint16Array(4096); sec.blocks.indices[idx] = state; }
  return true;
}

function applySectionChange(s, sectionPos, c) {
  const e = s.chunks.get(chunkKey(sectionPos[0], sectionPos[2]));
  if (!e) return false;
  // SectionPos y is blockY>>4 (negative below 0); store sections 0..23 cover -64..384.
  const sec = e.col.sections[sectionPos[1] + 4];
  if (!sec || !sec.blocks.indices) return false;
  sec.blocks.indices[(c.y * 16 + c.z) * 16 + c.x] = c.state;
  return true;
}
