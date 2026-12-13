// Schematic importer: reads Sponge .schem (v1, v2, v3), MCEdit .schematic and
// Litematica .litematic, and maps the build onto this game's block table.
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
      if (b.name === 'air') continue;
      blocksOut.push({ x: i % size.x, y: Math.floor(i / (size.x * size.z)), z: Math.floor(i / size.x) % size.z, name: b.name, props: {}, meta });
    }
    return { size, blocks: blocksOut, warnings };
  }
  if (!palette) throw new Error('The file has no palette and no legacy Blocks array');
  if (!data || !data.length) throw new Error('The file has no BlockData');
  if (version >= 3) {
    const st = { off: 0 };
    for (let i = 0; i < total; i++) {
      const idx = readVarInt(data, st);
      const p = palette[idx];
      if (!p) { warnings.push('palette index ' + idx + ' is out of range'); continue; }
      if (p.name === 'air') continue;
      blocksOut.push({ x: i % size.x, y: Math.floor(i / (size.x * size.z)), z: Math.floor(i / size.x) % size.z, name: p.name, props: p.props });
    }
    return { size, blocks: blocksOut, warnings };
  }
  // v2: one byte per block
  for (let i = 0; i < Math.min(total, data.length); i++) {
    const p = palette[data[i] & 0xff];
    if (!p) { warnings.push('palette index ' + data[i] + ' is out of range'); continue; }
    if (p.name === 'air') continue;
    blocksOut.push({ x: i % size.x, y: Math.floor(i / (size.x * size.z)), z: Math.floor(i / size.x) % size.z, name: p.name, props: p.props });
  }
  return { size, blocks: blocksOut, warnings };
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
        if (!p || !p.name || p.name === 'air') continue;
        out.push({ x: minX + x, y: minY + y, z: minZ + z, name: p.name, props: p.props });
      }
    }
  }
  return out;
}

function parseLitematic(root, warnings) {
  const regions = root.Regions;
  if (!regions || typeof regions !== 'object') throw new Error('Litematic has no Regions');
  let all = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (const [regionName, region] of Object.entries(regions)) {
    if (!region || typeof region !== 'object') continue;
    if (!region.BlockStates || !region.BlockStates.length) { warnings.push('region ' + regionName + ' has no blocks'); continue; }
    const list = litematicRegion(regionName, region, warnings);
    for (const b of list) {
      minX = Math.min(minX, b.x); minY = Math.min(minY, b.y); minZ = Math.min(minZ, b.z);
      maxX = Math.max(maxX, b.x); maxY = Math.max(maxY, b.y); maxZ = Math.max(maxZ, b.z);
    }
    all = all.concat(list);
  }
  if (!all.length) throw new Error('Litematic has no blocks');
  const size = { x: maxX - minX + 1, y: maxY - minY + 1, z: maxZ - minZ + 1 };
  for (const b of all) { b.x -= minX; b.y -= minY; b.z -= minZ; }
  return { size, blocks: all, warnings };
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
  } else if (root.Blocks || root.BlockData || root.Palette) {
    kind = 'schem';
    result = parseSponge(root, warnings);
  } else {
    throw new Error('Unknown schematic format (no Regions, no Blocks/BlockData)');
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
    const top = props.half === 'top' ? 8 : 0;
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

// mapPalette(blocks) -> { placeable, unmapped, warnings, mapped }
export function mapPalette(list) {
  const warnings = [];
  const unmapped = new Map();
  const placeable = [];
  let mapped = 0;
  for (const b of list) {
    if (b.name === 'air') continue;
    // A legacy MCEdit entry already carries its own meta from the file; keep it
    // when the block name is one this table has.
    const direct = b.meta !== undefined && blockTable().has(localName(b.name)) ? blockTable().get(localName(b.name)) : null;
    const hit = direct ? { block: localName(b.name), meta: b.meta } : mapEntry(b.name, b.props || {}, warnings);
    if (!hit) { unmapped.set(b.name, (unmapped.get(b.name) || 0) + 1); continue; }
    const def = blockTable().get(hit.block);
    if (!def) { unmapped.set(b.name, (unmapped.get(b.name) || 0) + 1); continue; }
    mapped++;
    placeable.push({ x: b.x, y: b.y, z: b.z, state: ((def.id << 4) | (hit.meta & 15)) >>> 0, name: hit.block, meta: hit.meta });
  }
  return {
    placeable, mapped,
    unmapped: [...unmapped.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    warnings: [...new Set(warnings)],
  };
}

export default { parseSchematic, mapPalette, mapEntry, rotateBlocks, blockTable };
