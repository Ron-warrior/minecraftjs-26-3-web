// modern-play.js — 777 play packets -> base-engine (1.8-shape) game events.
//
// Single-mode bridge: the network speaks exact 26.3 (proto 777); the world,
// renderer and physics underneath are the 1.8 base evolved rung by rung. This
// module translates each modern play packet into the legacy-shaped event
// objects game.js handlePacket already dispatches (on_login, on_position,
// on_map_chunk, ...), with global state ids mapped to base (id<<4) blocks by
// name. Height slice: modern -64..384 -> base 0..255 (below/above ignored for
// now; full-height world is its own rung).
//
// Frame: joining a 26.3 server reaches spawn with visible terrain + chat +
// time + health. Acceptance: synthetic-packet loopback test green in-page.

import { Reader, Writer } from "./buffer.js";
import {
  PLAY_CLIENT_IDS, PLAY_SERVER_IDS, unframedTeleportConfirm,
  unframedPlayerLoaded, unframedChunkBatchReceived,
  decodePlayLogin, decodePlayPosition, decodeBlockUpdate,
  decodeSectionBlocksUpdate, decodeLevelChunkWithLight, parseLevelChunkSections,
  decodeSystemChat, nbtToText, decodeSetTime, decodeSetHealth,
  decodeGameEvent, decodeSpawnPosition, decodeRespawn, decodeOpenSignEditor,
  decodeMapItemData,
} from "../protocol/proto-modern.js";
import { decode as decodeState } from "./mc-states.js";

const DIM_ID = { "minecraft:overworld": 0, "minecraft:the_nether": -1, "minecraft:the_end": 1 };
const nowMs = () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());

// New-block analogs (same-kind reuse, mirrors the P1 state-table analogs).
const ANALOG = {
  potent_sulfur: "coal_ore", sulfur_spike: "cobblestone",
  poplar_log: "log", poplar_leaves: "leaves", poplar_planks: "planks",
  poplar_stairs: "oak_stairs", poplar_slab: "wooden_slab", poplar_shelf: "bookshelf",
  shelf_mushroom: "brown_mushroom_block", straw_bed: "bed", red_shrub: "deadbush",
};

export function baseIdFor(statesData, baseByName, globalId, cache) {
  const hit = cache.get(globalId);
  if (hit !== undefined) return hit;
  let base = 0;
  try {
    const { block } = decodeState(statesData, globalId);
    let name = block;
    if (!baseByName.has(name) && ANALOG[name]) name = ANALOG[name];
    // copper family -> iron/stone analogs by shape
    if (!baseByName.has(name) && /copper/.test(name)) {
      name = /stairs|slab/.test(name) ? "stone_brick_stairs"
        : /door|trapdoor/.test(name) ? "iron_door"
        : /grate|bars/.test(name) ? "iron_bars" : "iron_block";
    }
    const id = baseByName.get(name);
    base = id === undefined ? (1 << 4) : (id << 4);
  } catch { base = 1 << 4; }
  cache.set(globalId, base);
  return base;
}

// Build a 1.8 map_chunk event (column bytes y 0..255) from a decoded modern chunk.
export function modernChunkToMapChunk(parsed, mapState) {
  // parsed = parseLevelChunkSections output ({sections[24], ...}). The chunk
  // store spans MIN_Y=-64..319 in 24 sections, matching the modern section
  // list 1:1 (no vertical shift).
  const SES = 24, OUT = new Uint8Array(SES * (8192 + 2048 + 2048) + 256);
  const present = new Uint8Array(SES);
  let bitMap = 0, o = 0;
  for (let s = 0; s < SES; s++) {
    const ms = parsed.sections[s];
    const nonEmpty = ms ? (ms.nonEmpty | 0) : 0;
    if (!ms || nonEmpty === 0) { present[s] = 0; continue; }
    present[s] = 1;
    bitMap |= 1 << s;
    if (ms.blocks.kind === "single") {
      const base = mapState(ms.blocks.value);
      for (let i = 0; i < 4096; i++) { OUT[o++] = base & 0xff; OUT[o++] = (base >> 8) & 0xff; }
      continue;
    }
    const idx = ms.blocks.indices;
    if (!idx) continue;
    for (let i = 0; i < 4096; i++) { const b = mapState(idx[i]); OUT[o++] = b & 0xff; OUT[o++] = (b >> 8) & 0xff; }
  }
  // block light: zeros; sky light: full (proper per-section light is a later rung).
  for (let s = 0; s < SES; s++) {
    if (!present[s]) continue;
    OUT.fill(0, o, o + 2048); o += 2048;
  }
  for (let s = 0; s < SES; s++) {
    if (!present[s]) continue;
    OUT.fill(0xff, o, o + 2048); o += 2048;
  }
  OUT.fill(1, o, o + 256); o += 256; // biomes: plains
  return { bitMap, chunkData: OUT.slice(0, o) };
}

// One 777 packet -> { events (legacy-shaped for handlePacket), send (unframed
// 777 packets back to the server) }. ctx: { statesData, baseByName, cache }.
// Unknown/unimplemented packets return null (ignored, never crash the game).
export function decodeModernGamePacket(packetId, bytes, ctx) {
  const r = new Reader(bytes);
  const events = [], send = [];
  try {
    switch (packetId) {
      case PLAY_CLIENT_IDS.LOGIN: {
        const p = decodePlayLogin(r);
        events.push({
          name: "login", modernJoin: true, entityId: p.entityId, gameMode: p.spawn.gameType,
          dimension: DIM_ID[p.spawn.dimension] ?? 0, difficulty: 1,
          maxPlayers: p.maxPlayers, levelType: p.spawn.flat ? "flat" : "default",
          reducedDebugInfo: p.reducedDebugInfo,
        });
        // The server holds terrain until the client says its level is ready.
        send.push(unframedPlayerLoaded());
        break;
      }
      case PLAY_CLIENT_IDS.PLAYER_POSITION: {
        const p = decodePlayPosition(r);
        // 26.3 echoes the accepted position and rotation in the confirmation.
        send.push(unframedTeleportConfirm(p.teleportId, p.x, p.y, p.z, p.yaw, p.pitch));
        // Pass through; game.js on_position needs a modern branch (next unit)
        // so it confirms via teleport instead of the 1.8 position packet.
        events.push({ name: "position", modern: true, x: p.x, y: p.y, z: p.z, yaw: p.yaw, pitch: p.pitch, flags: p.flags });
        break;
      }
      case PLAY_CLIENT_IDS.KEEP_ALIVE: break; // answered in tcp.js
      case PLAY_CLIENT_IDS.CHUNK_BATCH_START: {
        const cb = ctx.chunkBatch ||= { averageMs: 2, weight: 1, started: nowMs() };
        cb.started = nowMs();
        break;
      }
      case PLAY_CLIENT_IDS.CHUNK_BATCH_FINISHED: {
        const size = r.varint();
        const cb = ctx.chunkBatch ||= { averageMs: 2, weight: 1, started: nowMs() };
        if (size > 0) {
          const perChunk = (nowMs() - cb.started) / size;
          const sample = Math.max(cb.averageMs / 3, Math.min(cb.averageMs * 3, perChunk));
          cb.averageMs = (cb.averageMs * cb.weight + sample) / (cb.weight + 1);
          cb.weight = Math.min(49, cb.weight + 1);
        }
        send.push(unframedChunkBatchReceived(Math.fround(7 / cb.averageMs)));
        break;
      }
      case PLAY_CLIENT_IDS.BLOCK_UPDATE: {
        const u = decodeBlockUpdate(r);
        const [x, y, z] = u.pos;
        if (y < 0 || y > 255) break;
        events.push({ name: "block_change", location: { x, y, z }, state: baseIdFor(ctx.statesData, ctx.baseByName, u.state, ctx.cache) });
        break;
      }
      case PLAY_CLIENT_IDS.SECTION_BLOCKS_UPDATE: {
        const u = decodeSectionBlocksUpdate(r);
        const records = [];
        for (const c of u.changes) {
          const y = u.section[1] * 16 + c.y;
          if (y < 0 || y > 255) continue;
          records.push({ x: c.x, y, z: c.z, state: baseIdFor(ctx.statesData, ctx.baseByName, c.state, ctx.cache) });
        }
        if (records.length) events.push({ name: "multi_block_change", chunkX: u.section[0], chunkZ: u.section[2], records });
        break;
      }
      case PLAY_CLIENT_IDS.LEVEL_CHUNK_WITH_LIGHT: {
        const pkt = decodeLevelChunkWithLight(r);
        const parsed = parseLevelChunkSections(pkt, 24);
        const mapState = (g) => baseIdFor(ctx.statesData, ctx.baseByName, g, ctx.cache);
        const col = modernChunkToMapChunk(parsed, mapState);
        events.push({ name: "map_chunk", x: pkt.x, z: pkt.z, groundUp: true, bitMap: col.bitMap, chunkData: col.chunkData });
        break;
      }
      case PLAY_CLIENT_IDS.SYSTEM_CHAT: {
        const c = decodeSystemChat(r);
        events.push({ name: "chat", message: nbtToText(c.content), position: c.overlay ? 2 : 0 });
        break;
      }
      case PLAY_CLIENT_IDS.SET_TIME: {
        const t = decodeSetTime(r);
        events.push({ name: "update_time", age: t.gameTime, time: t.doCycle ? Number(t.time) : -Number(t.time) });
        break;
      }
      case PLAY_CLIENT_IDS.SET_HEALTH: {
        const h = decodeSetHealth(r);
        events.push({ name: "update_health", health: h.health, food: h.food, foodSaturation: h.saturation });
        break;
      }
      case PLAY_CLIENT_IDS.GAME_EVENT: {
        const g = decodeGameEvent(r);
        events.push({ name: "game_state_change", reason: g.reason, value: g.value });
        break;
      }
      case PLAY_CLIENT_IDS.SET_DEFAULT_SPAWN_POSITION: {
        const s = decodeSpawnPosition(r);
        events.push({ name: "spawn_position", location: { x: s.location[0], y: s.location[1], z: s.location[2] }, angle: s.yaw });
        break;
      }
      case PLAY_CLIENT_IDS.RESPAWN: {
        const p = decodeRespawn(r);
        events.push({ name: "respawn", dimension: DIM_ID[p.spawn.dimension] ?? 0, difficulty: 1, gamemode: p.spawn.gameType, levelType: p.spawn.flat ? "flat" : "default" });
        break;
      }
      case PLAY_CLIENT_IDS.OPEN_SIGN_EDITOR: {
        const p = decodeOpenSignEditor(r);
        events.push({ name: "open_sign_entity", location: p.location, side: p.side, slot: p.slot, protocol263: true });
        break;
      }
      case PLAY_CLIENT_IDS.MAP_ITEM_DATA: {
        // Exact 26.3 map-data layout -> local map event (target decorations +
        // color patch + locked flag).
        events.push(decodeMapItemData(r));
        break;
      }
      case PLAY_CLIENT_IDS.DISCONNECT:
        events.push({ name: "_modern_disconnect" });
        break;
      default: break;
    }
  } catch { return null; }
  if (!events.length && !send.length) return null;
  return { events, send };
}

// ---- client -> server movement (unframed, exact 26.3 layouts, horizon play.rs) ----
export function unframedMovePos(x, y, z, onGround) {
  return new Writer().varint(PLAY_SERVER_IDS.MOVE_PLAYER_POS).f64(x).f64(y).f64(z).u8(onGround ? 1 : 0).build();
}
export function unframedMovePosRot(x, y, z, yaw, pitch, onGround) {
  return new Writer().varint(PLAY_SERVER_IDS.MOVE_PLAYER_POS_ROT).f64(x).f64(y).f64(z).f32(yaw).f32(pitch).u8(onGround ? 1 : 0).build();
}
export function unframedMoveRot(yaw, pitch, onGround) {
  return new Writer().varint(PLAY_SERVER_IDS.MOVE_PLAYER_ROT).f32(yaw).f32(pitch).u8(onGround ? 1 : 0).build();
}
export function unframedMoveStatus(onGround) {
  return new Writer().varint(PLAY_SERVER_IDS.MOVE_PLAYER_STATUS_ONLY).u8(onGround ? 1 : 0).build();
}
// 26.3 player_command (0x2a): entityId VarInt, action VarInt, jumpBoost VarInt.
// Vanilla actions: 0 start sneaking, 1 stop sneaking, 3 start sprinting, 4 stop
// sprinting. The 1.8 C.entityAction (0x0b) collides with chunk_batch_received on
// the 777 wire, so modern movement must use this packet instead.
export function unframedPlayerCommand(entityId, action, jumpBoost = 0) {
  return new Writer().varint(PLAY_SERVER_IDS.PLAYER_COMMAND)
    .varint(entityId).varint(action).varint(jumpBoost).build();
}
