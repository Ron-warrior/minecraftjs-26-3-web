// map-packet263.js — exact 26.3 (protocol 777) map item data body codec.
//
// Source: Minecraft 26.3 decompiled source
//   net/minecraft/network/protocol/game/ClientboundMapItemDataPacket.java
//   net/minecraft/world/level/saveddata/maps/MapId.java
//   net/minecraft/world/level/saveddata/maps/MapDecoration.java
//   net/minecraft/world/level/saveddata/maps/MapDecorationType.java
//   net/minecraft/world/level/saveddata/maps/MapDecorationTypes.java
//   net/minecraft/world/level/saveddata/maps/MapItemSavedData.java (MapPatch)
//   net/minecraft/network/chat/ComponentSerialization.java
//
// Wire order (ClientboundMapItemDataPacket.STREAM_CODEC):
//   mapId       VarInt        MapId.STREAM_CODEC = ByteBufCodecs.VAR_INT
//   scale       i8            ByteBufCodecs.BYTE
//   locked      bool          ByteBufCodecs.BOOL
//   decorations optional(list(MapDecoration))
//                 bool, then VarInt count, then each:
//                   type VarInt (holderRegistry -> raw registry id 0..39)
//                   x i8, y i8 (map z), rot i8 (masked to 0..15)
//                   name optional(Component) = bool + anonymous NBT tag
//   colorPatch  MapItemSavedData.MapPatch.STREAM_CODEC
//                 width u8 (0 means empty Optional)
//                 if width > 0: height u8, startX u8, startY u8,
//                               byte[] mapColors (VarInt length + bytes)
//
// The local game packet shape (server.js / game/items.js) is kept compatible:
// itemDamage/mapId, scale, locked, icons, decorations, columns/rows/x/y/data and
// the raw 26.3 fields patch/colorPatch. 26.3 wire decorations are carried in
// `decorations` with both x/z (local) and x/y (vanilla record field names).

import { Reader, Writer } from './buffer.js';
import { readNbtAnonymous, writeNbtAnonymous, TAG, simplify } from './nbt.js';

// Exact 26.3 MapDecorationTypes registration order. `key` is the registry key
// written to saved data / map_decorations components; `assetId` is the sprite
// name used by the client renderer (MapDecorationType.assetId).
export const MAP_DECORATION_TYPES263 = Object.freeze([
  { id: 0, key: 'player', assetId: 'player', showOnItemFrame: false, trackCount: true },
  { id: 1, key: 'frame', assetId: 'frame', showOnItemFrame: true, trackCount: true },
  { id: 2, key: 'red_marker', assetId: 'red_marker', showOnItemFrame: false, trackCount: true },
  { id: 3, key: 'blue_marker', assetId: 'blue_marker', showOnItemFrame: false, trackCount: true },
  { id: 4, key: 'target_x', assetId: 'target_x', showOnItemFrame: true, trackCount: false },
  { id: 5, key: 'target_point', assetId: 'target_point', showOnItemFrame: true, trackCount: false },
  { id: 6, key: 'player_off_map', assetId: 'player_off_map', showOnItemFrame: false, trackCount: true },
  { id: 7, key: 'player_off_limits', assetId: 'player_off_limits', showOnItemFrame: false, trackCount: true },
  { id: 8, key: 'mansion', assetId: 'woodland_mansion', showOnItemFrame: true, trackCount: false },
  { id: 9, key: 'monument', assetId: 'ocean_monument', showOnItemFrame: true, trackCount: false },
  { id: 10, key: 'banner_white', assetId: 'white_banner', showOnItemFrame: true, trackCount: true },
  { id: 11, key: 'banner_orange', assetId: 'orange_banner', showOnItemFrame: true, trackCount: true },
  { id: 12, key: 'banner_magenta', assetId: 'magenta_banner', showOnItemFrame: true, trackCount: true },
  { id: 13, key: 'banner_light_blue', assetId: 'light_blue_banner', showOnItemFrame: true, trackCount: true },
  { id: 14, key: 'banner_yellow', assetId: 'yellow_banner', showOnItemFrame: true, trackCount: true },
  { id: 15, key: 'banner_lime', assetId: 'lime_banner', showOnItemFrame: true, trackCount: true },
  { id: 16, key: 'banner_pink', assetId: 'pink_banner', showOnItemFrame: true, trackCount: true },
  { id: 17, key: 'banner_gray', assetId: 'gray_banner', showOnItemFrame: true, trackCount: true },
  { id: 18, key: 'banner_light_gray', assetId: 'light_gray_banner', showOnItemFrame: true, trackCount: true },
  { id: 19, key: 'banner_cyan', assetId: 'cyan_banner', showOnItemFrame: true, trackCount: true },
  { id: 20, key: 'banner_purple', assetId: 'purple_banner', showOnItemFrame: true, trackCount: true },
  { id: 21, key: 'banner_blue', assetId: 'blue_banner', showOnItemFrame: true, trackCount: true },
  { id: 22, key: 'banner_brown', assetId: 'brown_banner', showOnItemFrame: true, trackCount: true },
  { id: 23, key: 'banner_green', assetId: 'green_banner', showOnItemFrame: true, trackCount: true },
  { id: 24, key: 'banner_red', assetId: 'red_banner', showOnItemFrame: true, trackCount: true },
  { id: 25, key: 'banner_black', assetId: 'black_banner', showOnItemFrame: true, trackCount: true },
  { id: 26, key: 'red_x', assetId: 'red_x', showOnItemFrame: true, trackCount: false },
  { id: 27, key: 'village_desert', assetId: 'desert_village', showOnItemFrame: true, trackCount: false },
  { id: 28, key: 'village_plains', assetId: 'plains_village', showOnItemFrame: true, trackCount: false },
  { id: 29, key: 'village_savanna', assetId: 'savanna_village', showOnItemFrame: true, trackCount: false },
  { id: 30, key: 'village_snowy', assetId: 'snowy_village', showOnItemFrame: true, trackCount: false },
  { id: 31, key: 'village_taiga', assetId: 'taiga_village', showOnItemFrame: true, trackCount: false },
  { id: 32, key: 'jungle_temple', assetId: 'jungle_temple', showOnItemFrame: true, trackCount: false },
  { id: 33, key: 'swamp_hut', assetId: 'swamp_hut', showOnItemFrame: true, trackCount: false },
  { id: 34, key: 'trial_chambers', assetId: 'trial_chambers', showOnItemFrame: true, trackCount: false },
  { id: 35, key: 'abandoned_camp', assetId: 'abandoned_camp', showOnItemFrame: true, trackCount: false },
  { id: 36, key: 'ancient_city', assetId: 'ancient_city', showOnItemFrame: true, trackCount: false },
  { id: 37, key: 'desert_pyramid', assetId: 'desert_pyramid', showOnItemFrame: true, trackCount: false },
  { id: 38, key: 'mineshaft', assetId: 'mineshaft', showOnItemFrame: true, trackCount: false },
  { id: 39, key: 'ocean_ruin_warm', assetId: 'warm_ocean_ruins', showOnItemFrame: true, trackCount: false },
]);

export const MAP_DECORATION_TYPE_BY_ID263 = Object.freeze(
  Object.fromEntries(MAP_DECORATION_TYPES263.map((t) => [t.id, t])));

const BY_NAME = new Map();
for (const t of MAP_DECORATION_TYPES263) {
  BY_NAME.set(t.key, t);
  BY_NAME.set(t.assetId, t);
}
export const MAP_DECORATION_TYPE_BY_NAME263 = BY_NAME;

/** Resolve a map decoration type from a numeric id, key, asset id or record. */
export function mapDecorationType263(value) {
  if (value && typeof value === 'object') {
    if (value.typeId !== undefined && value.typeId !== null) {
      const byId = MAP_DECORATION_TYPE_BY_ID263[Number(value.typeId) | 0];
      if (byId) return byId;
    }
    if (value.typeKey !== undefined && value.typeKey !== null) return BY_NAME.get(cleanName263(value.typeKey)) || null;
    return BY_NAME.get(cleanName263(value.type ?? value.id)) || null;
  }
  if (typeof value === 'number' && Number.isInteger(value)) return MAP_DECORATION_TYPE_BY_ID263[value] || null;
  if (typeof value === 'string') return BY_NAME.get(cleanName263(value)) || null;
  return null;
}

/** Resolve a registry id (0..39) or -1. */
export function mapDecorationTypeId263(value) {
  const t = mapDecorationType263(value);
  return t ? t.id : -1;
}

function cleanName263(v) {
  return String(v == null ? '' : v).trim().toLowerCase().replace(/^minecraft:/, '');
}

// ---- Component <-> anonymous NBT (ComponentSerialization) ------------------
function jsToNbtTag263(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return { t: TAG.STRING, v };
  if (typeof v === 'boolean') return { t: TAG.BYTE, v: v ? 1 : 0 };
  if (typeof v === 'number') return Number.isInteger(v) ? { t: TAG.INT, v: v | 0 } : { t: TAG.DOUBLE, v };
  if (Array.isArray(v)) {
    const items = v.filter((x) => x !== null && x !== undefined).map(jsToNbtTag263);
    return { t: TAG.LIST, et: items.length ? items[0].t : 0, items: items.map((x) => x.v) };
  }
  if (typeof v === 'object') {
    // Already a typed NBT tag { t, v }.
    if (typeof v.t === 'number' && Object.prototype.hasOwnProperty.call(v, 'v')) return v;
    const obj = {};
    for (const [k, val] of Object.entries(v)) {
      if (val === undefined) continue;
      const tag = jsToNbtTag263(val);
      if (tag) obj[k] = tag;
    }
    return { t: TAG.COMPOUND, v: obj };
  }
  return { t: TAG.STRING, v: String(v) };
}

function componentToNbtTag263(name, existingTag) {
  if (existingTag) return existingTag;
  if (name === null || name === undefined) return null;
  return jsToNbtTag263(name);
}

function nbtTagToComponent263(tag) {
  if (!tag) return null;
  if (tag.t === TAG.STRING) return tag.v;
  return simplify(tag);
}

// ---- decorations -----------------------------------------------------------
export function writeMapDecoration263(w, d) {
  if (!d) throw new Error('Map decoration is null');
  let id = -1;
  if (d.typeId !== undefined && d.typeId !== null) id = Number(d.typeId) | 0;
  if (id < 0) id = mapDecorationTypeId263(d.typeKey !== undefined && d.typeKey !== null ? d.typeKey : d.type);
  if (id < 0 || !MAP_DECORATION_TYPE_BY_ID263[id]) {
    throw new Error('Unknown 26.3 map decoration type ' + JSON.stringify(d.typeKey ?? d.type ?? d.typeId));
  }
  const x = (Number(d.x) || 0) | 0;
  const y = (Number(d.y !== undefined ? d.y : d.z) || 0) | 0;
  const rot = (Number(d.rot !== undefined ? d.rot : d.direction) || 0) & 15;
  w.varint(id).i8(x).i8(y).i8(rot);
  const tag = componentToNbtTag263(d.name, d.nameTag || null);
  w.bool(!!tag);
  if (tag) writeNbtAnonymous(w, tag);
  return w;
}

export function readMapDecoration263(r) {
  const typeId = r.varint();
  const type = MAP_DECORATION_TYPE_BY_ID263[typeId];
  if (!type) throw new Error('Unknown 26.3 map decoration type id ' + typeId);
  const x = r.i8();
  const y = r.i8();
  const rot = r.i8() & 15; // MapDecoration canonical constructor masks rot & 15
  const hasName = r.bool();
  let nameTag = null;
  let name = null;
  if (hasName) {
    nameTag = readNbtAnonymous(r);
    if (!nameTag) throw new Error('Map decoration name is missing NBT');
    name = nbtTagToComponent263(nameTag);
  }
  const out = {
    typeId,
    type: type.assetId,
    typeKey: type.key,
    x, y, z: y, rot,
  };
  if (hasName) {
    out.name = name;
    out.nameTag = nameTag;
  }
  return out;
}

// ---- map item data body ----------------------------------------------------
export function encodeMapItemDataBody263(pkt) {
  if (!pkt || typeof pkt !== 'object') throw new Error('Map packet is required');
  const w = new Writer();
  const mapId = pkt.mapId !== undefined ? (Number(pkt.mapId) | 0)
    : pkt.itemDamage !== undefined ? (Number(pkt.itemDamage) | 0) : 0;
  w.varint(mapId);
  w.i8((Number(pkt.scale) || 0) & 0xff);
  w.bool(!!pkt.locked);

  const hasIcons = Array.isArray(pkt.icons);
  const hasDecos = Array.isArray(pkt.decorations);
  let present;
  if (pkt.decorationsPresent !== undefined) present = !!pkt.decorationsPresent;
  else if (pkt.hasDecorations !== undefined) present = !!pkt.hasDecorations;
  else present = hasDecos || hasIcons;
  // A legacy 1.8 icon list has no wire-present flag; when it is re-encoded
  // for 26.3 its icons must still ride in a present decoration list.
  if (pkt.legacy18 && hasIcons && pkt.icons.length > 0) present = true;
  w.bool(present);
  if (present) {
    const list = [];
    if (hasIcons) {
      for (const ic of pkt.icons) {
        if (!ic) continue;
        let typeId = -1;
        if (typeof ic.type === 'number') typeId = ic.type | 0;
        else if (ic.type !== undefined && ic.type !== null) typeId = mapDecorationTypeId263(ic.typeKey ?? ic.type);
        if (typeId < 0) typeId = 0; // legacy icons are player arrows unless typed
        list.push({
          typeId,
          x: ic.x,
          y: ic.z !== undefined ? ic.z : ic.y,
          rot: ic.direction !== undefined ? ic.direction : ic.rot,
          name: ic.name,
          nameTag: ic.nameTag,
        });
      }
    }
    if (hasDecos) {
      for (const d of pkt.decorations) if (d) list.push(d);
    }
    w.varint(list.length);
    for (const d of list) writeMapDecoration263(w, d);
  }

  const patch = pkt.colorPatch || pkt.patch ||
    ((Number(pkt.columns) | 0) > 0 ? {
      startX: pkt.x, startY: pkt.y, width: pkt.columns, height: pkt.rows, mapColors: pkt.data,
    } : null);
  if (patch && (Number(patch.width) | 0) > 0) {
    const width = Number(patch.width) & 0xff;
    const height = Number(patch.height) & 0xff;
    const startX = Number(patch.startX !== undefined ? patch.startX : patch.x) & 0xff;
    const startY = Number(patch.startY !== undefined ? patch.startY : patch.y) & 0xff;
    const colors = patch.mapColors || patch.colors || patch.data || [];
    w.u8(width).u8(height).u8(startX).u8(startY);
    w.varint(colors.length);
    w.raw(colors instanceof Uint8Array ? colors : Uint8Array.from(colors));
  } else {
    w.u8(0);
  }
  return w.build();
}

export function decodeMapItemDataBody263(r) {
  const mapId = r.varint();
  const scale = r.i8();
  const locked = r.bool();
  const hasDecorations = r.bool();
  const decorations = [];
  if (hasDecorations) {
    const n = r.varint();
    if (n < 0 || n > 1048576) throw new Error('Invalid map decoration count ' + n);
    for (let i = 0; i < n; i++) {
      const d = readMapDecoration263(r);
      d.id = 'icon-' + i; // MapItemSavedData.addClientSideDecorations key
      decorations.push(d);
    }
  }
  const columns = r.u8();
  let patch = null;
  if (columns > 0) {
    const rows = r.u8();
    const x = r.u8();
    const y = r.u8();
    const len = r.varint();
    if (len < 0) throw new Error('Invalid map color array length ' + len);
    const mapColors = r.bytesN(len).slice();
    patch = { startX: x, startY: y, width: columns, height: rows, mapColors, colors: mapColors };
  }
  const out = {
    name: 'map',
    mapId,
    itemDamage: mapId,
    scale,
    locked,
    decorations,
    hasDecorations,
    decorationsPresent: hasDecorations,
    icons: [],
    columns,
    patch,
    colorPatch: patch,
  };
  if (patch) {
    out.rows = patch.height;
    out.x = patch.startX;
    out.y = patch.startY;
    out.data = patch.mapColors;
  }
  return out;
}

// Legacy 1.8 (protocol 47) 0x34 body decoder kept for old captures/saves.
// 1.8 has no locked / decoration list; it has a compact icon list of
// (type<<4|direction, x, z) bytes followed by the same patch bytes.
export function decodeLegacyMapItemDataBody18(r) {
  const itemDamage = r.varint();
  const scale = r.i8();
  const icons = [];
  const n = r.varint();
  if (n < 0 || n > 1048576) throw new Error('Invalid legacy map icon count ' + n);
  for (let i = 0; i < n; i++) {
    const dt = r.i8();
    icons.push({ type: (dt >> 4) & 15, direction: dt & 15, x: r.i8(), z: r.i8() });
  }
  const columns = r.u8();
  const out = {
    name: 'map', itemDamage, mapId: itemDamage, scale, locked: false,
    legacy18: true,
    icons, decorations: [], hasDecorations: false, decorationsPresent: false,
    columns, patch: null, colorPatch: null,
  };
  if (columns > 0) {
    out.rows = r.u8();
    out.x = r.u8();
    out.y = r.u8();
    const len = r.varint();
    if (len < 0) throw new Error('Invalid legacy map color array length ' + len);
    out.data = r.bytesN(len).slice();
    out.patch = { startX: out.x, startY: out.y, width: columns, height: out.rows, mapColors: out.data };
    out.colorPatch = out.patch;
  }
  return out;
}

// Read one 26.3 body from a Reader, or from raw bytes when given a byte array.
export function decodeMapItemData263(input) {
  const r = input instanceof Reader ? input : new Reader(input);
  return decodeMapItemDataBody263(r);
}

export const encodeMapDecoration263 = writeMapDecoration263;
export const decodeMapDecoration263 = readMapDecoration263;

export const api = {
  MAP_DECORATION_TYPES263,
  MAP_DECORATION_TYPE_BY_ID263,
  MAP_DECORATION_TYPE_BY_NAME263,
  mapDecorationType263,
  mapDecorationTypeId263,
  writeMapDecoration263,
  readMapDecoration263,
  encodeMapItemDataBody263,
  decodeMapItemDataBody263,
  decodeMapItemData263,
  decodeLegacyMapItemDataBody18,
};
export default api;
