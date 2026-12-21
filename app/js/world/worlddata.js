// World data a vanilla Java world keeps beside its regions: the scoreboard,
// the player's advancements, filled maps and the points of interest (POI)
// region files.
//
// Every writer here produces the 1.20.4 shape (DataVersion 3953), the same
// version our level.dat and chunk NBT declare. A reader of that version can
// load the files; newer readers run their datafixers on them.
//
// NBT values go through ./nbt.js, which keeps the tag type of every field on
// the way out, so a round trip gives back the same numbers, strings, lists and
// byte arrays.
import {
  Byte, Int, Float, Double, ListTag, TAG, ByteArray, IntArray, writeNbt, readNbt, plain,
} from './nbt.js';
import { deflate, inflate } from '../lib/pako.esm.mjs';
import { nameUuid } from '../util/uuid-md5.js';
import { itemToNbt, itemFromNbt } from './itemnbt.js';

// The world version Minecraft Java 26.3 writes. Source: Mojang's client
// version.json as mirrored by misode/mcmeta on the 26.3-data branch
// (https://raw.githubusercontent.com/misode/mcmeta/26.3-data/version.json:
// data_version 5023, protocol 777), the same number horizon-rust/horizon pins
// in crates/horizon-core/src/version.rs (DATA_VERSION = 5023) and the one the
// Minecraft Wiki lists for 26.3.
export const DATA_VERSION = 5023;

// Worlds we wrote before this bump still load; the readers take any version.
export const LEGACY_DATA_VERSIONS = [3953];

// The 16 chat colours, in the order vanilla numbers them (0..15).
const TEAM_COLORS = [
  'black', 'dark_blue', 'dark_green', 'dark_aqua', 'dark_red', 'dark_purple',
  'gold', 'gray', 'dark_gray', 'blue', 'green', 'aqua', 'red', 'light_purple',
  'yellow', 'white',
];

const colorIndex = (c) => {
  if (typeof c === 'number') return c & 15;
  const i = TEAM_COLORS.indexOf(String(c || ''));
  return i < 0 ? 0 : i;
};

// Vanilla stores text as a JSON chat component. A plain string becomes
// {"text": "..."}; a string that already is a component stays as it is.
function chatJson(s) {
  const t = s === undefined || s === null ? '' : String(s);
  const c = t.trim()[0];
  if (c === '{' || c === '[' || c === '"') return t;
  return JSON.stringify({ text: t });
}

// Inverse of chatJson for the simple {"text": "..."} form.
function chatText(v) {
  if (typeof v !== 'string') return '';
  const t = v.trim();
  if (t[0] !== '{') return v;
  try {
    const j = JSON.parse(t);
    if (j && typeof j === 'object' && typeof j.text === 'string' && Object.keys(j).length === 1) return j.text;
  } catch {}
  return v;
}

// ---- 1. scoreboard (data/scoreboard.dat) -----------------------------------

// Display slot keys of the 1.20.4 file: slot_0 is the player list, sidebar and
// belowName keep their names, slot_1..slot_16 are the team sidebars. Older
// files also use "list", so the reader takes both forms.

export function scoreboardToNbt(sb) {
  const objectives = [];
  const playerScores = [];
  for (const [name, o] of (sb && sb.objectives) || []) {
    const scores = [];
    for (const [holder, value] of (o && o.scores) || []) {
      scores.push({ Name: String(holder), Score: new Int(value | 0) });
      // 1.20.4+ keeps the scores of every objective in one PlayerScores list.
      playerScores.push({ Name: String(holder), Objective: String(name), Score: new Int(value | 0) });
    }
    objectives.push({
      Name: String(name),
      DisplayName: chatJson(o && o.displayName != null ? o.displayName : name),
      CriteriaName: String((o && o.type) || 'dummy'),
      RenderType: 'integer',
      Scores: new ListTag(TAG.COMPOUND, scores), // kept for older readers
    });
  }
  const teams = [];
  for (const [name, t] of (sb && sb.teams) || []) {
    const players = [...((t && t.players) || [])].map(String);
    const team = {
      Name: String(name),
      DisplayName: chatJson((t && t.displayName != null ? t.displayName : name)),
      Color: new Int(typeof (t && t.color) === 'number' ? t.color : colorIndex(t && t.color)),
      Prefix: chatJson((t && t.prefix) || ''),
      Suffix: chatJson((t && t.suffix) || ''),
      NameTagVisibility: String((t && t.nameTagVisibility) || 'always'),
      CollisionRule: String((t && t.collisionRule) || 'always'),
      SeeFriendlyInvisibles: new Byte(t && (t.seeFriendlyInvisibles === 0 || t.seeFriendlyInvisibles === false) ? 0 : 1),
      FriendlyFire: new Byte(t && (t.friendlyFire === 0 || t.friendlyFire === false) ? 0 : 1),
      Players: new ListTag(TAG.STRING, players),
    };
    teams.push(team);
  }
  // DisplaySlots: `list`, `sidebar`, `belowName` and `slot_1`..`slot_16` for the
  // team sidebars. The player list is written both as `list` (the 26.3 name)
  // and as `slot_0` (the older name) so either reader finds it.
  const slots = {};
  if (sb && sb.sidebar) slots.sidebar = String(sb.sidebar);
  if (sb && sb.belowName) slots.belowName = String(sb.belowName);
  if (sb && sb.list) { slots.list = String(sb.list); slots.slot_0 = String(sb.list); }
  const teamSlots = (sb && sb.teamSidebars) || [];
  for (let i = 0; i < 16; i++) {
    const n = teamSlots[i];
    if (!n) continue;
    slots['slot_' + (i + 1)] = String(n);
    slots['sidebar.team.' + TEAM_SLOT_COLORS[i]] = String(n);
  }
  return {
    DataVersion: new Int(DATA_VERSION),
    Objectives: new ListTag(TAG.COMPOUND, objectives),
    PlayerScores: new ListTag(TAG.COMPOUND, playerScores),
    DisplaySlots: slots,
    Teams: new ListTag(TAG.COMPOUND, teams),
  };
}

// The team sidebar slot name by colour: slot 1 is black, slot 16 is white
// (the ChatFormatting order). 1.20.4 and later also name these slots
// `sidebar.team.<colour>`, so both names are written and both are read.
const TEAM_SLOT_COLORS = TEAM_COLORS;

// A placed shulker box as a vanilla block entity. `opts.color` adds the dye
// colour as a byte (unknown to vanilla, kept by it), and every item keeps its
// full 26.3 form through itemnbt.js.
export function shulkerBoxEntity(x, y, z, slots, opts = {}) {
  const items = [];
  const arr = Array.isArray(slots) ? slots : [];
  for (let i = 0; i < arr.length; i++) {
    if (!arr[i]) continue;
    const c = itemToNbt(arr[i], { ...opts, slot: i });
    if (c) items.push(c);
  }
  const be = {
    id: 'minecraft:shulker_box',
    x: new Int(x), y: new Int(y), z: new Int(z),
    keepPacked: new Byte(0),
    Items: new ListTag(TAG.COMPOUND, items),
  };
  if (opts.color !== undefined) be.Color = new Byte(opts.color & 15);
  return be;
}

// The block entity back to a 27-slot list (what the engine keeps per box).
export function shulkerSlotsFromEntity(be, opts = {}) {
  const out = new Array(27).fill(null);
  const list = Array.isArray(be && be.Items) ? be.Items : ((be && be.Items && be.Items.value) || []);
  let next = 0;
  for (const raw of list) {
    if (!raw) continue;
    const it = itemFromNbt(raw, opts);
    if (!it) continue;
    const s = raw.Slot !== undefined ? Number(raw.Slot.value ?? raw.Slot) : next;
    if (s >= 0 && s < 27) out[s] = it;
    next++;
  }
  return out;
}

export function scoreboardFromNbt(compound) {
  const v = plain(compound) || {};
  const objectives = new Map();
  for (const o of v.Objectives || []) {
    const scores = new Map();
    for (const s of o.Scores || []) scores.set(String(s.Name), s.Score | 0);
    objectives.set(String(o.Name), {
      displayName: chatText(o.DisplayName),
      type: String(o.CriteriaName || 'dummy'),
      scores,
    });
  }
  // 1.20.4+ keeps the scores at the top level, one entry per holder/objective.
  for (const s of v.PlayerScores || []) {
    const o = objectives.get(String(s.Objective));
    if (o) o.scores.set(String(s.Name), s.Score | 0);
  }
  const teams = new Map();
  const playerTeam = new Map();
  for (const t of v.Teams || []) {
    const players = new Set((t.Players || []).map(String));
    const color = typeof t.Color === 'number' ? t.Color : (TEAM_COLORS[colorIndex(t.Color)] || 'white');
    teams.set(String(t.Name), {
      displayName: chatText(t.DisplayName),
      prefix: chatText(t.Prefix),
      suffix: chatText(t.Suffix),
      color,
      players,
      nameTagVisibility: String(t.NameTagVisibility || 'always'),
      collisionRule: String(t.CollisionRule || 'always'),
      seeFriendlyInvisibles: t.SeeFriendlyInvisibles === undefined ? true : !!t.SeeFriendlyInvisibles,
      friendlyFire: t.FriendlyFire === undefined ? true : !!t.FriendlyFire,
    });
    for (const p of players) playerTeam.set(p, String(t.Name));
  }
  const slots = v.DisplaySlots || {};
  const teamSidebars = Array(16).fill(null);
  for (const [key, name] of Object.entries(slots)) {
    if (key === 'sidebar' || key === 'belowName' || key === 'list') continue;
    const m = /^slot_(\d+)$/.exec(key);
    if (m) {
      const i = Number(m[1]);
      if (i >= 1 && i <= 16 && !teamSidebars[i - 1]) teamSidebars[i - 1] = String(name);
      continue;
    }
    // 1.20.4+ name: sidebar.team.<colour>
    const t = /^sidebar\.team\.([a-z_]+)$/.exec(key);
    if (t) {
      const i = TEAM_SLOT_COLORS.indexOf(t[1]);
      if (i >= 0) teamSidebars[i] = String(name);
    }
  }
  return {
    objectives,
    teams,
    playerTeam,
    list: slots.list || slots.slot_0 || null,
    sidebar: slots.sidebar || null,
    belowName: slots.belowName || null,
    teamSidebars,
  };
}

// ---- 2. advancements -------------------------------------------------------

// The offline UUID of a player name, the same one vanilla uses for a player
// who is not signed in: UUID.nameUUIDFromBytes("OfflinePlayer:<name>").
export function offlineUuid(name) {
  return nameUuid(new TextEncoder().encode('OfflinePlayer:' + String(name || 'Player')));
}

// One file per player in advancements/<uuid>.json. The body maps advancement
// id -> { criteria: { <criterion name>: <epoch ms> }, done: bool }, which is the
// shape 1.20.2 and later write (no `Data` wrapper). A reader that still wants
// the old wrapper is served by advancementsFromJson, which takes both.
//
// `progress` is a Map (id -> { criteria, done }) or a Set (id -> done now).
export function advancementsToJson(progress, now = Date.now()) {
  const advancements = {};
  const put = (id, entry) => {
    const criteria = {};
    for (const [name, at] of Object.entries((entry && entry.criteria) || {})) {
      criteria[String(name)] = Math.trunc(Number(at) || now);
    }
    if (!Object.keys(criteria).length) criteria.done = now; // at least one stamp
    advancements[String(id)] = { criteria, done: true };
  };
  if (progress instanceof Map) {
    for (const [id, entry] of progress) {
      if (entry && entry.done === false) {
        // part of the way: keep the criteria, no `done`. Vanilla reads a
        // missing `done` as not complete and keeps the progress.
        const criteria = {};
        for (const [name, at] of Object.entries(entry.criteria || {})) criteria[String(name)] = Math.trunc(Number(at) || now);
        if (Object.keys(criteria).length) advancements[String(id)] = { criteria };
        continue;
      }
      put(id, entry);
    }
  } else {
    const list = progress instanceof Set ? [...progress] : Array.isArray(progress) ? progress : [];
    for (const id of list) put(id, null);
  }
  return advancements;
}

// Reads either shape: the current top-level map or the older
// { Data: { advancements: { ... } } }. Returns a Map id -> { criteria, done }.
export function advancementsFromJson(json) {
  const out = new Map();
  let adv = json;
  if (json && json.Data && json.Data.advancements && typeof json.Data.advancements === 'object') adv = json.Data.advancements;
  if (!adv || typeof adv !== 'object') return out;
  for (const [id, entry] of Object.entries(adv)) {
    if (!entry || typeof entry !== 'object') continue;
    const criteria = {};
    for (const [name, at] of Object.entries(entry.criteria || {})) criteria[String(name)] = Number(at) || 0;
    const done = !!(entry.done && entry.done !== 'false');
    if (!done && !Object.keys(criteria).length) continue;
    out.set(String(id), { criteria, done });
  }
  return out;
}

// Just the completed ids, for callers that only need that.
export function advancementsDone(map) {
  const out = new Set();
  for (const [id, entry] of map || []) if (entry && entry.done) out.add(id);
  return out;
}

// ---- 3. maps (data/map_<id>.dat) -------------------------------------------

export const MAP_COLORS = 128 * 128;

// Markers (Decorations): item frames that hold this map and banner blocks.
// `type` is the legacy icon number vanilla has always written (1 = frame,
// 20 + dye colour = banner) and is also readable as a name. x/z are map pixel
// offsets from the centre when written, and block positions when read.
const DECO_TYPES = { frame: 1, banner: 2, player: 0 };

export function mapToNbt(map) {
  const m = map || {};
  const colors = m.colors instanceof Uint8Array ? m.colors : new Uint8Array(MAP_COLORS);
  const step = 1 << (m.scale | 0);
  const decorations = [];
  for (const d of m.decorations || []) {
    if (!d || !Number.isFinite(Number(d.x)) || !Number.isFinite(Number(d.z))) continue;
    const legacy = typeof d.type === 'string' ? DECO_TYPES[d.type] : undefined;
    // Legacy frame/banner/player markers keep the numeric byte older saves
    // use; real 26.3 exploration-map target markers (red_x, mansion, ...) keep
    // their resource-name type so they survive save/reload without loss.
    const typeTag = typeof d.type === 'string' && legacy === undefined
      ? String(d.type).replace(/^minecraft:/, '')
      : new Byte((typeof d.type === 'string' ? legacy : (d.type | 0)) & 0xff);
    decorations.push({
      id: String(d.id || ('freebuff-' + decorations.length)),
      type: typeTag,
      x: new Double(Math.round(((Number(d.x) - (m.xCenter | 0)) / step) * 100) / 100 + 64),
      z: new Double(Math.round(((Number(d.z) - (m.zCenter | 0)) / step) * 100) / 100 + 64),
      rot: new Float(Number(d.rot) || 0),
    });
  }
  return {
    DataVersion: new Int(DATA_VERSION),
    Data: {
      scale: new Byte((m.scale | 0) & 0xff),
      dimension: String(m.dimension || 'minecraft:overworld'),
      xCenter: new Int(m.xCenter | 0),
      zCenter: new Int(m.zCenter | 0),
      trackingPosition: new Byte(1),
      unlimitedTracking: new Byte(0),
      locked: new Byte(m.locked ? 1 : 0),
      colors: new ByteArray(colors),
      Decorations: new ListTag(TAG.COMPOUND, decorations),
    },
  };
}

export function mapFromNbt(compound) {
  const v = plain(compound) || {};
  const d = v.Data || {};
  const colors = new Uint8Array(MAP_COLORS);
  const src = d.colors;
  if (src && ArrayBuffer.isView(src)) {
    for (let i = 0; i < colors.length && i < src.length; i++) colors[i] = src[i] & 0xff;
  } else if (src && typeof src === 'object') {
    for (let i = 0; i < colors.length; i++) if (src[i] !== undefined) colors[i] = src[i] & 0xff;
  }
  const scale = d.scale | 0;
  const step = 1 << scale;
  const xCenter = d.xCenter | 0, zCenter = d.zCenter | 0;
  const decorations = [];
  for (const dec of d.Decorations || []) {
    if (!dec) continue;
    const type = dec.type !== undefined ? dec.type : dec.Type;
    let typeName = null;
    if (typeof type === 'string') typeName = String(type).replace('minecraft:', '');
    else if (type !== undefined) typeName = (type | 0) >= 20 ? 'banner' : ((type | 0) === 1 ? 'frame' : (type | 0) === 0 ? 'player' : 'frame');
    decorations.push({
      id: String(dec.id || dec.Id || ''),
      type: typeName || 'frame',
      x: xCenter + ((Number(dec.x) || 64) - 64) * step,
      z: zCenter + ((Number(dec.z) || 64) - 64) * step,
      rot: Number(dec.rot) || 0,
    });
  }
  return {
    scale, dimension: String(d.dimension || 'minecraft:overworld'),
    xCenter, zCenter, colors,
    locked: !!d.locked,
    decorations,
  };
}

// ---- 4. points of interest (poi/r.<x>.<z>.mca) -----------------------------

const SECTOR = 4096;
const HEADER = 2 * SECTOR;

function packRegion(entries) {
  const slots = new Array(1024).fill(null);
  let offset = 2; // the two header sectors
  const now = Math.floor(Date.now() / 1000);
  for (const e of entries) {
    const packed = deflate(e.nbt, { level: 6 });
    const payload = new Uint8Array(5 + packed.length);
    const dv = new DataView(payload.buffer);
    dv.setUint32(0, packed.length + 1); // data length + the compression byte
    payload[4] = 2; // zlib
    payload.set(packed, 5);
    const sectors = Math.ceil(payload.length / SECTOR);
    slots[e.ix] = { offset, sectors, payload, time: now };
    offset += sectors;
  }
  const out = new Uint8Array(offset * SECTOR);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 1024; i++) {
    const s = slots[i];
    if (!s) continue;
    dv.setUint32(i * 4, ((s.offset & 0xffffff) << 8) | (s.sectors & 0xff));
    dv.setUint32(SECTOR + i * 4, s.time);
  }
  for (let i = 0; i < 1024; i++) {
    const s = slots[i];
    if (!s) continue;
    out.set(s.payload, s.offset * SECTOR);
  }
  return out;
}

// One POI region file holds the records of a 32x32 chunk area (512x512 blocks).
// Each chunk lists its records by 16-block section.
export function poiToRegion(points) {
  const byRegion = new Map();
  for (const p of points || []) {
    const x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
    const cx = x >> 4, cz = z >> 4;
    const rx = cx >> 5, rz = cz >> 5;
    const name = 'poi/r.' + rx + '.' + rz + '.mca';
    if (!byRegion.has(name)) byRegion.set(name, { rx, rz, chunks: new Map() });
    const region = byRegion.get(name);
    const ck = cx + ',' + cz;
    if (!region.chunks.has(ck)) region.chunks.set(ck, { cx, cz, records: [] });
    region.chunks.get(ck).records.push({ x, y, z, type: String(p.type || 'minecraft:unknown') });
  }
  const out = new Map();
  for (const [name, region] of byRegion) {
    const entries = [];
    for (const [, c] of region.chunks) {
      const bySection = new Map();
      for (const r of c.records) {
        const sy = r.y >> 4;
        if (!bySection.has(sy)) bySection.set(sy, []);
        bySection.get(sy).push(r);
      }
      const sections = [];
      for (const sy of [...bySection.keys()].sort((a, b) => a - b)) {
        const records = bySection.get(sy)
          .sort((a, b) => (a.type < b.type ? -1 : a.type > b.type ? 1 : (a.x - b.x) || (a.y - b.y) || (a.z - b.z)))
          .map((r) => ({ pos: new IntArray([r.x, r.y, r.z]), type: r.type }));
        sections.push({
          Y: new Byte(sy),
          Valid: new Byte(1),
          Records: new ListTag(TAG.COMPOUND, records),
        });
      }
      const nbt = writeNbt('', {
        DataVersion: new Int(DATA_VERSION),
        xPos: new Int(c.cx),
        zPos: new Int(c.cz),
        yPos: new Int(-4),
        Status: 'minecraft:full',
        Sections: new ListTag(TAG.COMPOUND, sections),
      });
      const ix = (c.cx & 31) + 32 * (c.cz & 31);
      entries.push({ ix, nbt });
    }
    out.set(name, packRegion(entries));
  }
  return out;
}

export function poiFromRegion(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < HEADER) throw new Error('poi: file too short');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = [];
  for (let i = 0; i < 1024; i++) {
    const loc = dv.getUint32(i * 4);
    if (!loc) continue;
    const offset = loc >>> 8, sectors = loc & 0xff;
    if (!offset || !sectors) continue;
    const start = offset * SECTOR;
    if (start + 5 > b.length) continue;
    const length = dv.getUint32(start);
    const compression = b[start + 4];
    const payload = b.subarray(start + 5, start + 4 + length);
    let raw;
    if (compression === 2) raw = inflate(payload);
    else if (compression === 3) raw = payload;
    else continue; // gzip POI files are not written here
    const v = plain(readNbt(raw).value);
    for (const s of v.Sections || []) {
      for (const r of s.Records || []) {
        const pos = r.pos || [];
        out.push({ x: pos[0] | 0, y: pos[1] | 0, z: pos[2] | 0, type: String(r.type) });
      }
    }
  }
  return out;
}
