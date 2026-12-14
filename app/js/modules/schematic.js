// Schematic importer: reads Sponge .schem (v1, v2, v3), MCEdit .schematic,
// Litematica .litematic and vanilla structure .nbt, and maps the build onto
// this game's block table. Also mirrors/rotates a build and reads the block
// entity contents (chest items, sign text, banner patterns, discs).
//
// Pure JS (no DOM) so tests use it in Node. The game's table is the legacy
// 1.8-shaped registry in world/blocks.js: state = (blockId << 4) | meta.
import { blocks } from '../world/blocks.js';
import { parseNbt, inflateIfGzip } from './nbt.js';

const WOOD = { oak: 0, spruce: 1, birch: 2, jungle: 3, acacia: 4, dark_oak: 5 };
const LOG2 = { acacia: 0, dark_oak: 1 };
const COLORS = {
  white: 0, orange: 1, magenta: 2, light_blue: 3, yellow: 4, lime: 5, pink: 6, gray: 7,
  light_gray: 8, cyan: 9, purple: 10, blue: 11, brown: 12, green: 13, red: 14, black: 15,
};
const FACING_META = { east: 0, west: 1, south: 2, north: 3 };
const TORCH_META = { east: 1, west: 2, south: 3, north: 4 };

let byNameCache = null;
let byNameFor = null;

// name -> block entry from the game's table (lazy, rebuilt when the table grows).
export function blockTable() {
  if (byNameCache && byNameFor === blocks) return byNameCache;
  const map = new Map();
  for (const b of blocks) if (b && b.name) map.set(b.name, b);
  byNameCache = map;
  byNameFor = blocks;
  return map;
}

const num = (v) => (typeof v === 'bigint' ? Number(v) : Number(v));
const str = (v) => (v == null ? '' : String(v));
const localName = (name) => str(name).replace(/^minecraft:/, '');

// ------------------------------------------------------------------ parse

function dims(root) {
  const w = Math.abs(num(root.Width)), h = Math.abs(num(root.Height)), l = Math.abs(num(root.Length));
  if (!w || !h || !l) throw new Error('The file has no size (Width/Height/Length missing)');
  return { x: w, y: h, z: l };
}

function paletteFrom(root) {
  const pal = root.Palette || root.palette;
  const out = [];
  if (Array.isArray(pal)) {
    for (const p of pal) out.push({ name: localName(p && (p.Name || p.name)), props: { ...((p && (p.Properties || p.properties)) || {}) } });
    return out;
  }
  if (pal && typeof pal === 'object') {
    for (const [key, idx] of Object.entries(pal)) {
      const i = num(idx);
      const [name, propsText] = key.split('[');
      const props = {};
      if (propsText) {
        for (const pair of propsText.replace(/\]$/, '').split(',')) {
          const [k, v] = pair.split('=');
          if (k) props[k.trim()] = (v || '').trim();
        }
      }
      out[i] = { name: localName(name), props };
    }
    return out;
  }
  return null;
}

function readVarInt(bytes, state) {
  let value = 0, shift = 0;
  for (;;) {
    if (state.off >= bytes.length) throw new Error('BlockData ends early');
    const b = bytes[state.off++];
    value |= (b & 0x7f) << shift;
    if (!(b & 0x80)) break;
    shift += 7;
    if (shift > 35) throw new Error('BlockData VarInt is too long');
  }
  return value >>> 0;
}

// ------------------------------------------------------------- block entities
// A schematic block entity becomes a plain object. `items` use names, not ids,
// because the paste side is the only place that knows this world's item table.
function nbtMessages(list) {
  const out = [];
  for (const m of Array.isArray(list) ? list : []) {
    if (typeof m === 'string') {
      const s = m.trim();
      if (s.startsWith('{') || s.startsWith('"')) {
        try {
          const j = JSON.parse(s.startsWith('"') ? s : s);
          out.push(typeof j === 'string' ? j : String(j && j.text != null ? j.text : (j && j.extra ? j.extra.map((e) => e && e.text || '').join('') : '')));
        } catch { out.push(s); }
      } else out.push(s);
    } else if (m && typeof m === 'object') out.push(String(m.text != null ? m.text : ''));
  }
  return out;
}

function readItems(list) {
  const out = [];
  if (!Array.isArray(list)) return out;
  let next = 0;
  for (const it of list) {
    if (!it || typeof it !== 'object') continue;
    const name = localName(it.id || it.Id || it.name);
    if (!name) continue;
    const slot = it.Slot != null ? num(it.Slot) : next;
    next = slot + 1;
    out.push({
      slot: slot & 0xff,
      id: name,
      count: Math.max(1, num(it.Count != null ? it.Count : (it.count != null ? it.count : 1))),
      damage: num(it.Damage != null ? it.Damage : (it.damage || 0)) | 0,
      tag: it.tag || it.Tag || null,
    });
  }
  return out;
}

// One raw NBT block-entity compound -> { x, y, z, id, items?, lines?, ... }
// Coordinates are the caller's space (local block coords).
function readBlockEntity(be, x, y, z, warnings) {
  if (!be || typeof be !== 'object') return null;
  const id = localName(be.id || be.Id || '');
  const out = { x, y, z, id };
  if (!id) warnings.push('a block entity has no id');
  const items = readItems(be.Items);
  if (items.length || Array.isArray(be.Items)) out.items = items;
  // 1.20+ signs keep the lines here; older files keep Text1..Text4.
  const front = be.front_text && be.front_text.messages;
  if (front) out.lines = nbtMessages(front).slice(0, 4);
  else {
    const legacy = [be.Text1, be.Text2, be.Text3, be.Text4];
    if (legacy.some((t) => t != null)) out.lines = nbtMessages(legacy).slice(0, 4);
  }
  if (be.Patterns) out.patterns = (be.Patterns || []).map((p) => ({ Pattern: String(p && p.Pattern), Color: num(p && p.Color) | 0 }));
  if (be.Base != null) out.base = num(be.Base) | 0;
  const rec = be.RecordItem && (be.RecordItem.id || be.RecordItem.Id);
  if (rec) out.record = localName(rec);
  else if (be.Record != null) out.record = num(be.Record) | 0;
  out.raw = be;
  return out;
}

function spongeEntities(root, warnings) {
  const list = root.BlockEntities || root.TileEntities;
  const out = [];
  if (!Array.isArray(list)) return out;
  for (const be of list) {
    let x, y, z;
    const p = be && (be.Pos || be.pos);
    if (p && typeof p.length === 'number' && p.length >= 3) { x = num(p[0]); y = num(p[1]); z = num(p[2]); }
    else if (be && (be.x != null || be.y != null || be.z != null)) { x = num(be.x); y = num(be.y); z = num(be.z); }
    else { warnings.push('a block entity has no position'); continue; }
    const e = readBlockEntity(be, x, y, z, warnings);
    if (e) out.push(e);
  }
  return out;
}

function parseSponge(root, warnings) {
  const size = dims(root);
  const version = num(root.Version || 1);
  const total = size.x * size.y * size.z;
  const palette = paletteFrom(root);
  const data = root.BlockData;
  const legacyBlocks = root.Blocks;
  const legacyData = root.Data;
  const add = root.AddBlocks;
  const blocksOut = [];
  const air = [];
  if (legacyBlocks && !palette) {
    // Sponge v1 / MCEdit shape: numeric ids, a Data byte per block.
    for (let i = 0; i < total; i++) {
      if (i >= legacyBlocks.length) break;
      let id = legacyBlocks[i] & 0xff;
      if (add && i < add.length) {
        const b = add[i] & 0xff;
        id |= ((i % 2 === 0 ? b >> 4 : b & 15) << 8);
      }
      const meta = legacyData && i < legacyData.length ? legacyData[i] & 15 : 0;
      const b = blocks[id];
      if (!b) { warnings.push('legacy block id ' + id + ' is not in this table'); continue; }
      const ax = i % size.x, ay = Math.floor(i / (size.x * size.z)), az = Math.floor(i / size.x) % size.z;
      if (b.name === 'air') { air.push({ x: ax, y: ay, z: az }); continue; }
      blocksOut.push({ x: ax, y: ay, z: az, name: b.name, props: {}, meta });
    }
    return { size, blocks: blocksOut, air, blockEntities: spongeEntities(root, warnings), warnings };
  }
  if (!palette) throw new Error('The file has no palette and no legacy Blocks array');
  if (!data || !data.length) throw new Error('The file has no BlockData');
  if (version >= 3) {
    const st = { off: 0 };
    for (let i = 0; i < total; i++) {
      const idx = readVarInt(data, st);
      const p = palette[idx];
      if (!p) { warnings.push('palette index ' + idx + ' is out of range'); continue; }
      const ax = i % size.x, ay = Math.floor(i / (size.x * size.z)), az = Math.floor(i / size.x) % size.z;
      if (p.name === 'air') { air.push({ x: ax, y: ay, z: az }); continue; }
      blocksOut.push({ x: ax, y: ay, z: az, name: p.name, props: p.props });
    }
    return { size, blocks: blocksOut, air, blockEntities: spongeEntities(root, warnings), warnings };
  }
  // v2: one byte per block
  for (let i = 0; i < Math.min(total, data.length); i++) {
    const p = palette[data[i] & 0xff];
    if (!p) { warnings.push('palette index ' + data[i] + ' is out of range'); continue; }
    const ax = i % size.x, ay = Math.floor(i / (size.x * size.z)), az = Math.floor(i / size.x) % size.z;
    if (p.name === 'air') { air.push({ x: ax, y: ay, z: az }); continue; }
    blocksOut.push({ x: ax, y: ay, z: az, name: p.name, props: p.props });
  }
  return { size, blocks: blocksOut, air, blockEntities: spongeEntities(root, warnings), warnings };
}

// Vanilla structure .nbt (a structure block file or a data pack worldgen
// structure): root { size:[x,y,z], palette:[{Name,Properties}], blocks:[{pos:[x,y,z], state, nbt}] }
// A file with `palettes` (a list of palettes) uses the first one.
function parseStructure(root, warnings) {
  const palettes = Array.isArray(root.palettes) ? root.palettes : (Array.isArray(root.palette) ? [root.palette] : null);
  if (!palettes || !palettes.length) throw new Error('The structure file has no palette');
  const palette = palettes[0];
  const list = Array.isArray(root.blocks) ? root.blocks : [];
  if (!list.length) throw new Error('The structure file has no blocks');
  const out = [];
  const air = [];
  const entities = [];
  let maxX = 0, maxY = 0, maxZ = 0;
  for (const e of list) {
    const p = e && (e.pos || e.Pos);
    if (!Array.isArray(p) || p.length < 3) continue;
    const x = num(p[0]), y = num(p[1]), z = num(p[2]);
    maxX = Math.max(maxX, x + 1); maxY = Math.max(maxY, y + 1); maxZ = Math.max(maxZ, z + 1);
    const pal = palette[num(e.state != null ? e.state : e.State)];
    if (!pal) { warnings.push('palette index ' + num(e.state) + ' is out of range'); continue; }
    const name = localName(pal.Name || pal.name);
    const props = { ...((pal.Properties || pal.properties) || {}) };
    if (name === 'air' || name === 'cave_air' || name === 'void_air') {
      air.push({ x, y, z });
      if (!e.nbt) continue;
    }
    if (name !== 'air' && name !== 'cave_air' && name !== 'void_air') out.push({ x, y, z, name, props });
    if (e.nbt) { const be = readBlockEntity(e.nbt, x, y, z, warnings); if (be) entities.push(be); }
  }
  let size;
  if (Array.isArray(root.size) && root.size.length >= 3) {
    size = { x: Math.abs(num(root.size[0])), y: Math.abs(num(root.size[1])), z: Math.abs(num(root.size[2])) };
  } else size = { x: maxX, y: maxY, z: maxZ };
  if (!size.x || !size.y || !size.z) throw new Error('The structure file has no size');
  return { size, blocks: out, air, blockEntities: entities, warnings };
}

function litematicRegion(name, region, warnings) {
  const pos = region.Position || {};
  const sizeRaw = region.Size || {};
  const sx = num(sizeRaw.x), sy = num(sizeRaw.y), sz = num(sizeRaw.z);
  const ox = num(pos.x), oy = num(pos.y), oz = num(pos.z);
  const ax = Math.abs(sx), ay = Math.abs(sy), az = Math.abs(sz);
  const minX = sx < 0 ? ox + sx + 1 : ox;
  const minY = sy < 0 ? oy + sy + 1 : oy;
  const minZ = sz < 0 ? oz + sz + 1 : oz;
  const palette = (region.BlockStatePalette || []).map((p) => ({
    name: localName(p && (p.Name || p.name)),
    props: { ...((p && (p.Properties || p.properties)) || {}) },
  }));
  const states = region.BlockStates || [];
  const total = ax * ay * az;
  const bits = Math.max(2, Math.ceil(Math.log2(Math.max(2, palette.length))));
  const mask = (1n << BigInt(bits)) - 1n;
  const longs = states.map((v) => BigInt(v));
  const out = [];
  const entities = [];
  const air = [];
  for (const be of Array.isArray(region.TileEntities) ? region.TileEntities : []) {
    const p = be && (be.Pos || be.pos);
    if (!p || typeof p.length !== 'number' || p.length < 3) continue;
    const e = readBlockEntity(be, num(p[0]), num(p[1]), num(p[2]), warnings);
    if (e) entities.push(e);
  }
  for (let y = 0; y < ay; y++) {
    for (let z = 0; z < az; z++) {
      for (let x = 0; x < ax; x++) {
        const i = (y * az + z) * ax + x;
        if (i >= total) break;
        const bit = i * bits;
        const li = Math.floor(bit / 64), off = bit % 64;
        let value = 0n;
        if (li < longs.length) {
          value = (longs[li] >> BigInt(off)) & mask;
          if (off + bits > 64 && li + 1 < longs.length) value |= (longs[li + 1] & ((1n << BigInt(off + bits - 64)) - 1n)) << BigInt(64 - off);
        }
        const p = palette[Number(value)];
        if (p && p.name === 'air') { air.push({ x: minX + x, y: minY + y, z: minZ + z }); continue; }
        if (!p || !p.name) continue;
        out.push({ x: minX + x, y: minY + y, z: minZ + z, name: p.name, props: p.props });
      }
    }
  }
  return { blocks: out, entities, air };
}

function parseLitematic(root, warnings) {
  const regions = root.Regions;
  if (!regions || typeof regions !== 'object') throw new Error('Litematic has no Regions');
  let all = [];
  let entities = [];
  let air = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [regionName, region] of Object.entries(regions)) {
    if (!region || typeof region !== 'object') continue;
    if (!region.BlockStates || !region.BlockStates.length) { warnings.push('region ' + regionName + ' has no blocks'); continue; }
    const part = litematicRegion(regionName, region, warnings);
    for (const b of part.blocks) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); minZ = Math.min(minZ, b.z);
      maxX = Math.max(maxX, b.x); maxY = Math.max(maxY, b.y); maxZ = Math.max(maxZ, b.z);
    }
    all = all.concat(part.blocks);
    entities = entities.concat(part.entities);
    air = air.concat(part.air || []);
  }
  if (!all.length) throw new Error('Litematic has no blocks');
  const size = { x: maxX - minX + 1, y: maxY - minY + 1, z: maxZ - minZ + 1 };
  for (const b of all) { b.x -= minX; b.y -= minY; b.z -= minZ; }
  for (const e of entities) { e.x -= minX; e.y -= minY; e.z -= minZ; }
  for (const a of air) { a.x -= minX; a.y -= minY; a.z -= minZ; }
  return { size, blocks: all, air, blockEntities: entities, warnings };
}

// parseSchematic(bytes, fileName) -> { kind, size, blocks, paletteCounts, warnings }
// blocks carry local 0-based coordinates and a full block name + properties.
export async function parseSchematic(bytes, fileName = '') {
  const raw = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const plain = await inflateIfGzip(raw);
  const { value: root } = parseNbt(plain);
  if (!root || typeof root !== 'object') throw new Error('The file is not an NBT schematic');
  const warnings = [];
  let result;
  let kind;
  if (root.Regions) {
    kind = 'litematic';
    result = parseLitematic(root, warnings);
  } else if (root.blocks && (root.palette || root.palettes)) {
    // lowercase palette + blocks: the vanilla structure file, gzip or plain
    kind = 'structure';
    result = parseStructure(root, warnings);
  } else if (root.Blocks || root.BlockData || root.Palette || root.palette) {
    kind = 'schem';
    result = parseSponge(root, warnings);
  } else {
    throw new Error('Unknown schematic format (no Regions, no palette/blocks, no Blocks/BlockData)');
  }
  const counts = new Map();
  for (const b of result.blocks) {
    const key = b.name + (Object.keys(b.props).length ? '[' + Object.entries(b.props).sort((a, c) => a[0].localeCompare(c[0])).map(([k, v]) => k + '=' + v).join(',') + ']' : '');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return {
    kind,
    file: fileName,
    size: result.size,
    blocks: result.blocks,
    air: result.air || [],
    blockEntities: result.blockEntities || [],
    paletteCounts: [...counts.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count),
    warnings,
  };
}

// ------------------------------------------------------------------ mapping

const STAIRS = new Set(['oak_stairs', 'spruce_stairs', 'birch_stairs', 'jungle_stairs', 'acacia_stairs',
  'dark_oak_stairs', 'stone_stairs', 'brick_stairs', 'stone_brick_stairs', 'nether_brick_stairs',
  'sandstone_stairs', 'quartz_stairs', 'red_sandstone_stairs', 'purpur_stairs', 'prismarine_stairs']);

function stairMeta(props, warnings) {
  let meta = FACING_META[props.facing] ?? 0;
  if (props.half === 'top') meta |= 4;
  if (props.waterlogged === 'true' || props.waterlogged === true) warnings.push('waterlogged stairs placed dry');
  return meta;
}

const FACE_META = { down: 0, up: 1, north: 2, south: 3, west: 4, east: 5 };
const REPEATER_META = { south: 0, west: 1, north: 2, east: 3 };

// Lever and button orientation: 1.8 keeps the mount side in meta 0..5, with
// bit 8 for on. The modern `facing` points away from the wall, so the mount
// side is the opposite one (see LocalServer.placeState).
function leverMeta(props) {
  if (props.face === 'floor') return 0;
  if (props.face === 'ceiling') return 5;
  if (props.face === 'wall') return { north: 4, south: 3, west: 2, east: 1 }[props.facing] ?? null;
  if (props.facing) return { north: 4, south: 3, west: 2, east: 1 }[props.facing] ?? null;
  return null;
}

function logMeta(name, props) {
  const wood = name.replace(/_log$/, '');
  const axis = props.axis === 'x' ? 4 : props.axis === 'z' ? 8 : 0;
  if (name === 'oak_log' || name === 'spruce_log' || name === 'birch_log' || name === 'jungle_log') {
    return { block: 'log', meta: WOOD[wood] + axis };
  }
  if (name === 'acacia_log' || name === 'dark_oak_log') return { block: 'log2', meta: LOG2[wood] + axis };
  return null;
}

function leavesMeta(name) {
  const wood = name.replace(/_leaves$/, '');
  if (wood in WOOD && (wood === 'oak' || wood === 'spruce' || wood === 'birch' || wood === 'jungle')) return { block: 'leaves', meta: WOOD[wood] };
  if (wood in LOG2) return { block: 'leaves2', meta: LOG2[wood] };
  return null;
}

// Map one palette entry to { block, meta } on this table, or null.
export function mapEntry(name, props = {}, warnings = []) {
  const table = blockTable();
  const n = localName(name);
  const has = (b) => table.has(b);

  // modern -> legacy names
  let block = n;
  if (n === 'grass_block') block = 'grass';
  else if (n === 'coarse_dirt') return { block: 'dirt', meta: 1 };
  else if (n === 'podzol') return { block: 'dirt', meta: 2 };
  else if (n === 'bricks') block = 'brick_block';
  else if (n === 'nether_bricks') block = 'nether_brick';
  else if (/^[a-z_]+_planks$/.test(n) && WOOD[n.replace(/_planks$/, '')] != null) return { block: 'planks', meta: WOOD[n.replace(/_planks$/, '')] };
  else if (/^[a-z_]+_log$/.test(n)) {
    const hit = logMeta(n, props);
    if (hit) return hit;
    if (has(n)) block = n;
  } else if (/^[a-z_]+_wood$/.test(n)) {
    const wood = n.replace(/_wood$/, '');
    if (WOOD[wood] != null) return { block: wood === 'acacia' || wood === 'dark_oak' ? 'log2' : 'log', meta: (LOG2[wood] ?? WOOD[wood]) + (props.axis === 'x' ? 4 : props.axis === 'z' ? 8 : 0) };
  } else if (/^[a-z_]+_leaves$/.test(n)) {
    const hit = leavesMeta(n);
    if (hit) return hit;
  } else if (/^[a-z_]+_wool$/.test(n) && COLORS[n.replace(/_wool$/, '')] != null) return { block: 'wool', meta: COLORS[n.replace(/_wool$/, '')] };
  else if (/^[a-z_]+_concrete$/.test(n) && COLORS[n.replace(/_concrete$/, '')] != null) return { block: 'concrete', meta: COLORS[n.replace(/_concrete$/, '')] };
  else if (/^[a-z_]+_terracotta$/.test(n) && COLORS[n.replace(/_terracotta$/, '')] != null) return { block: 'stained_hardened_clay', meta: COLORS[n.replace(/_terracotta$/, '')] };
  else if (/^[a-z_]+_stained_glass$/.test(n) && COLORS[n.replace(/_stained_glass$/, '')] != null) return { block: 'stained_glass', meta: COLORS[n.replace(/_stained_glass$/, '')] };
  else if (/^[a-z_]+_stained_glass_pane$/.test(n) && COLORS[n.replace(/_stained_glass_pane$/, '')] != null) return { block: 'stained_glass_pane', meta: COLORS[n.replace(/_stained_glass_pane$/, '')] };
  else if (/^[a-z_]+_carpet$/.test(n) && COLORS[n.replace(/_carpet$/, '')] != null) return { block: 'carpet', meta: COLORS[n.replace(/_carpet$/, '')] };
  else if (n === 'stone_bricks') return { block: 'stonebrick', meta: 0 };
  else if (n === 'mossy_stone_bricks') return { block: 'stonebrick', meta: 1 };
  else if (n === 'cracked_stone_bricks') return { block: 'stonebrick', meta: 2 };
  else if (n === 'chiseled_stone_bricks') return { block: 'stonebrick', meta: 3 };
  else if (n === 'snow_block') block = 'snow';
  else if (n === 'cobblestone_stairs') block = 'stone_stairs';
  else if (n === 'oak_fence') block = 'fence';
  else if (n === 'oak_fence_gate') block = 'fence_gate';
  else if (n === 'oak_trapdoor') block = 'trapdoor';
  else if (n === 'oak_door') block = 'wooden_door';

  if (STAIRS.has(block)) return { block, meta: stairMeta(props, warnings) };

  if (/_slab$/.test(n) && !/double/.test(n)) {
    const base = n.replace(/_slab$/, '');
    // 1.13+ files say type=top; older ones say half=top
    const top = (props.half === 'top' || props.type === 'top') ? 8 : 0;
    const double = props.type === 'double';
    if (base in WOOD) {
      const m = WOOD[base] + top;
      return { block: double ? 'double_wooden_slab' : 'wooden_slab', meta: m };
    }
    const stoneSlabs = { stone: 0, sandstone: 1, cobblestone: 3, brick: 4, stone_brick: 5, nether_brick: 6, quartz: 7 };
    if (base in stoneSlabs) return { block: double ? 'double_stone_slab' : 'stone_slab', meta: stoneSlabs[base] + top };
    if (base === 'red_sandstone') return { block: 'stone_slab2', meta: 0 + top };
    if (has(n)) return { block: n, meta: top };
  }

  // ---- blocks with a direction that the legacy table stores in meta ----
  // FACE index order used by the server's placement code: 0 down, 1 up,
  // 2 north, 3 south, 4 west, 5 east.
  if (n === 'ladder') {
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing];
    return { block: 'ladder', meta: m == null ? 3 : m };
  }
  if (n === 'lever') {
    const m = leverMeta(props);
    if (m != null) return { block: 'lever', meta: m | (props.powered === 'true' ? 8 : 0) };
  }
  if (/_button$/.test(n)) {
    const b = n === 'stone_button' ? 'stone_button' : n === 'oak_button' ? 'wooden_button' : (has(n) ? n : 'stone_button');
    const m = leverMeta(props);
    if (m != null) return { block: b, meta: m | (props.powered === 'true' ? 8 : 0) };
    return { block: b, meta: 0 };
  }
  if (n === 'piston' || n === 'sticky_piston' || n === 'piston_head') {
    const base = n === 'piston_head' ? 'piston_head' : n;
    if (!has(base)) return null;
    return { block: base, meta: FACE_META[props.facing] ?? 0 };
  }
  if (n === 'repeater' || n === 'comparator') {
    const on = props.powered === 'true';
    const b = n === 'repeater' ? (on ? 'powered_repeater' : 'unpowered_repeater') : (on ? 'powered_comparator' : 'unpowered_comparator');
    let meta = REPEATER_META[props.facing] ?? 0;
    if (n === 'repeater') meta |= Math.max(0, Math.min(3, (num(props.delay) || 1) - 1)) << 2;
    if (n === 'comparator' && props.mode === 'subtract') meta |= 4;
    return { block: b, meta };
  }
  if (n === 'hopper') return { block: 'hopper', meta: FACE_META[props.facing] ?? 0 };
  if (n === 'dispenser' || n === 'dropper') return { block: n, meta: FACE_META[props.facing] ?? 3 };
  if (n === 'jukebox') return { block: 'jukebox', meta: 0 };
  if (n === 'barrel') {
    // no barrel block in this table: a chest holds the same 27 slots
    warnings.push('barrel placed as chest; its contents are kept');
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing] ?? 2;
    return { block: 'chest', meta: m };
  }
  if (n === 'trapped_chest' || n === 'chest') {
    // handled below with the other containers
  }
  if (/_shulker_box$/.test(n) || n === 'shulker_box') {
    const color = n === 'shulker_box' ? -1 : COLORS[n.replace(/_shulker_box$/, '')];
    if (color == null || color < 0) return { block: 'undyed_shulker_box', meta: 0 };
    return { block: 'shulker_box', meta: color };
  }
  // signs: standing and wall forms, every wood type
  if (/_wall_sign$/.test(n) || n === 'wall_sign') {
    const wood = n === 'wall_sign' ? '' : n.replace(/_wall_sign$/, '');
    const b = wood in WOOD || wood === '' ? 'wall_sign' : (has(wood + '_wall_sign') ? wood + '_wall_sign' : 'wall_sign');
    if (!has(b)) return null;
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing] ?? 2;
    return { block: b, meta: m };
  }
  if (/_sign$/.test(n) || n === 'sign') {
    const wood = n === 'sign' ? '' : n.replace(/_sign$/, '');
    const b = wood in WOOD || wood === '' ? 'standing_sign' : (has(wood + '_sign') ? wood + '_sign' : 'standing_sign');
    if (!has(b)) return null;
    return { block: b, meta: num(props.rotation) & 15 };
  }
  // banners: base colour rides meta (15 - colour) in the legacy table
  if (/_wall_banner$/.test(n)) {
    const c = COLORS[n.replace(/_wall_banner$/, '')];
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing] ?? 2;
    return { block: 'wall_banner', meta: m, bannerColor: c };
  }
  if (/_banner$/.test(n)) {
    const c = COLORS[n.replace(/_banner$/, '')];
    return { block: 'standing_banner', meta: num(props.rotation) & 15, bannerColor: c };
  }

  if (n === 'torch') return { block: 'torch', meta: 5 };
  if (n === 'wall_torch') return { block: 'torch', meta: TORCH_META[props.facing] ?? 3 };
  if (/_door$/.test(n) && has(block)) {
    let meta = FACING_META[props.facing] ?? 0;
    if (props.open === 'true') meta |= 4;
    if (props.half === 'upper') meta |= 8;
    return { block, meta };
  }
  if (n === 'iron_door') {
    let meta = FACING_META[props.facing] ?? 0;
    if (props.open === 'true') meta |= 4;
    if (props.half === 'upper') meta |= 8;
    return { block: 'iron_door', meta };
  }
  if (/_trapdoor$/.test(n)) {
    let meta = FACING_META[props.facing] ?? 0;
    if (props.open === 'true') meta |= 4;
    if (props.half === 'top') meta |= 8;
    return { block: has(block) ? block : 'trapdoor', meta };
  }
  if (/_fence_gate$/.test(n)) {
    let meta = FACING_META[props.facing] ?? 0;
    if (props.open === 'true') meta |= 4;
    return { block: has(block) ? block : 'fence_gate', meta };
  }
  if (/_fence$/.test(n) && has(block)) return { block, meta: 0 };
  if (n === 'chest' || n === 'trapped_chest') {
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing] ?? 2;
    return { block: n, meta: m };
  }
  if (n === 'furnace' || n === 'lit_furnace') {
    const m = { north: 2, south: 3, west: 4, east: 5 }[props.facing] ?? 2;
    return { block: 'furnace', meta: m };
  }
  if (n === 'bed' || /_bed$/.test(n)) {
    let meta = FACING_META[props.facing] ?? 0;
    if (props.part === 'head' || props.occupied === 'true') meta |= 8;
    return { block: 'bed', meta };
  }
  if (/^(redstone|soul)_wall_torch$/.test(n)) {
    const b = n.startsWith('soul') ? (has('soul_torch') ? 'soul_torch' : 'torch_rs') : 'torch_rs';
    return { block: b, meta: TORCH_META[props.facing] ?? 3 };
  }
  if (/^(redstone|soul)_torch$/.test(n)) return { block: n.startsWith('soul') && has('soul_torch') ? 'soul_torch' : 'torch_rs', meta: 5 };
  if (n === 'waterlogged') {
    // not a block; handled by callers
    return null;
  }

  if ((props.waterlogged === 'true' || props.waterlogged === true) && has(block)) {
    warnings.push('waterlogged block placed dry (' + localName(block) + ')');
  }

  if (has(block)) return { block, meta: 0 };
  return null;
}

// rotateBlocks(blocks, size, degrees) -> new blocks/size rotated around Y.
export function rotateBlocks(list, size, degrees) {
  const r = ((degrees % 360) + 360) % 360;
  if (!r) return { blocks: list, size };
  const turnFacing = (f) => {
    const order = ['north', 'east', 'south', 'west'];
    const i = order.indexOf(f);
    if (i < 0) return f;
    return order[(i + (r / 90)) % 4];
  };
  const out = [];
  for (const b of list) {
    let x = b.x, z = b.z;
    if (r === 90) { x = size.z - 1 - b.z; z = b.x; }
    else if (r === 180) { x = size.x - 1 - b.x; z = size.z - 1 - b.z; }
    else if (r === 270) { x = b.z; z = size.x - 1 - b.x; }
    const props = { ...b.props };
    if (props.facing) props.facing = turnFacing(props.facing);
    if (props.axis && r % 180 === 90) props.axis = props.axis === 'x' ? 'z' : props.axis === 'z' ? 'x' : props.axis;
    out.push({ ...b, x, y: b.y, z, props });
  }
  return { blocks: out, size: r % 180 === 0 ? size : { x: size.z, y: size.y, z: size.x } };
}

// mapPalette(blocks, opts) -> { placeable, unmapped, warnings, mapped }
// opts.modBlocks: Map of a mod's qualified block name ("create:cogwheel") to
// its block id in this world. A build made of converted mod blocks pastes
// when its names are in that map, and is named plainly when they are not.
export function mapPalette(list, opts = {}) {
  const warnings = [];
  const unmapped = new Map();
  const placeable = [];
  const mods = opts.modBlocks instanceof Map ? opts.modBlocks : null;
  let mapped = 0;
  let modMapped = 0;
  for (const b of list) {
    const raw = str(b.name);
    if (localName(raw) === 'air') continue;
    // A qualified name that is not minecraft: belongs to a mod. It can only
    // paste when this world has that mod block loaded.
    if (raw.includes(':') && !raw.startsWith('minecraft:')) {
      const id = mods ? mods.get(raw) : undefined;
      if (id == null) { unmapped.set(raw, (unmapped.get(raw) || 0) + 1); continue; }
      mapped++; modMapped++;
      placeable.push({ x: b.x, y: b.y, z: b.z, state: ((id << 4) | 0) >>> 0, name: raw, meta: 0, mod: true });
      continue;
    }
    // A legacy MCEdit entry already carries its own meta from the file; keep it
    // when the block name is one this table has.
    const direct = b.meta !== undefined && blockTable().has(localName(b.name)) ? blockTable().get(localName(b.name)) : null;
    const hit = direct ? { block: localName(b.name), meta: b.meta } : mapEntry(b.name, b.props || {}, warnings);
    if (!hit) { unmapped.set(localName(raw), (unmapped.get(localName(raw)) || 0) + 1); continue; }
    const def = blockTable().get(hit.block);
    if (!def) { unmapped.set(localName(raw), (unmapped.get(localName(raw)) || 0) + 1); continue; }
    mapped++;
    const entry = { x: b.x, y: b.y, z: b.z, state: ((def.id << 4) | (hit.meta & 15)) >>> 0, name: hit.block, meta: hit.meta };
    if (hit.bannerColor != null && hit.bannerColor >= 0) entry.bannerColor = hit.bannerColor;
    placeable.push(entry);
  }
  if (unmapped.size && mods === null) {
    for (const name of unmapped.keys()) if (name.includes(':')) warnings.push('mod block ' + name + ' needs its mod loaded in this world');
  }
  return {
    placeable, mapped, modMapped,
    unmapped: [...unmapped.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    warnings: [...new Set(warnings)],
  };
}

// ---------------------------------------------------------------- mirror
// Mirror across X (east<->west) or Z (north<->south), around the build's own
// centre. Props that name a direction flip; delays, power, halves, top/bottom
// slabs and open stay. A door's upper half keeps its facing and flips its
// hinge with the lower half, so the two halves stay in step.
const MIRROR_TOKEN = {
  x: { east: 'west', west: 'east' },
  z: { north: 'south', south: 'north' },
};
const MIRROR_SHAPE = {
  outer_left: 'outer_right', outer_right: 'outer_left',
  inner_left: 'inner_right', inner_right: 'inner_left',
};

function mirrorToken(tok, axis) {
  const t = MIRROR_TOKEN[axis];
  if (tok == null) return tok;
  return String(tok).split('_').map((part) => t[part] || part).join('_');
}

export function mirrorProps(props, axis) {
  const out = { ...props };
  if (out.facing) out.facing = mirrorToken(out.facing, axis);
  if (out.axis === 'x' || out.axis === 'z') out.axis = out.axis === 'x' ? 'z' : 'x';
  // the hinge lives on a door's upper half; the lower half has none to flip
  if ((out.hinge === 'left' || out.hinge === 'right') && out.half !== 'lower') out.hinge = out.hinge === 'left' ? 'right' : 'left';
  if (out.rotation != null) out.rotation = String((16 - (Math.abs(num(out.rotation)) % 16)) % 16);
  if (out.shape) out.shape = MIRROR_SHAPE[out.shape] || mirrorToken(out.shape, axis);
  if (out.orientation) out.orientation = mirrorToken(out.orientation, axis);
  // connection flags (fences, panes, walls, redstone wire)
  const [a, b] = axis === 'x' ? ['east', 'west'] : ['north', 'south'];
  if (a in out && b in out) { const t = out[a]; out[a] = out[b]; out[b] = t; }
  return out;
}

// mirrorBlocks(list, size, axis) -> { blocks, size } mirrored around Y.
// The footprint stays the same size; the coordinates flip in place.
export function mirrorBlocks(list, size, axis = 'x') {
  if (axis !== 'x' && axis !== 'z') throw new Error('mirror axis must be x or z');
  const span = axis === 'x' ? size.x : size.z;
  const out = [];
  for (const b of list) {
    const props = mirrorProps(b.props || {}, axis);
    const x = axis === 'x' ? span - 1 - b.x : b.x;
    const z = axis === 'z' ? span - 1 - b.z : b.z;
    out.push({ ...b, x, z, props });
  }
  return { blocks: out, size: { ...size } };
}

// Block entity and air-cell coordinates follow the same rotation and mirror as
// the blocks, or a chest's items would land in the wrong cell.
export function transformEntities(list, size, degrees = 0, axis = null) {
  const r = ((degrees % 360) + 360) % 360;
  const out = (list || []).map((e) => ({ ...e }));
  for (const e of out) {
    let x = e.x, z = e.z;
    if (r === 90) { x = size.z - 1 - e.z; z = e.x; }
    else if (r === 180) { x = size.x - 1 - e.x; z = size.z - 1 - e.z; }
    else if (r === 270) { x = e.z; z = size.x - 1 - e.x; }
    e.x = x; e.z = z;
  }
  if (axis === 'x' || axis === 'z') {
    const span = axis === 'x' ? size.x : size.z;
    for (const e of out) { if (axis === 'x') e.x = span - 1 - e.x; else e.z = span - 1 - e.z; }
  }
  return out;
}

// Top-down preview data: the highest block of each column and the height of
// the column. The screen draws these as small coloured squares; a phone user
// sees the footprint before anything goes into the world.
export function previewColumns(mapped, size) {
  const w = size.x, h = size.z;
  const cells = new Array(w * h).fill(null);
  const heights = new Array(w * h).fill(0);
  for (const b of mapped.placeable) {
    if (b.x < 0 || b.z < 0 || b.x >= w || b.z >= h) continue;
    const i = b.z * w + b.x;
    if (b.y + 1 >= heights[i]) { heights[i] = b.y + 1; cells[i] = b; }
  }
  const counts = new Map();
  for (const b of mapped.placeable) counts.set(b.name, (counts.get(b.name) || 0) + 1);
  return {
    width: w, height: h, cells, heights,
    counts: [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
  };
}

export default { parseSchematic, mapPalette, mapEntry, rotateBlocks, mirrorBlocks, mirrorProps, transformEntities, previewColumns, blockTable };
