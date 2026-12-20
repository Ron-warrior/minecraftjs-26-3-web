// Anvil region files: r.<x>.<z>.mca with the real layout.
//
//   0x0000  1024 little-endian location entries (3-byte sector offset + 1-byte
//           sector count), 4096 bytes total
//   0x1000  1024 little-endian timestamps, 4096 bytes total
//   0x2000  chunk payloads, each 4-byte length + 1-byte compression + zlib
//           data, padded up to a whole 4 KiB sector
//
// Chunk NBT follows the modern (1.16+) shape: xPos/zPos/yPos, Status, and a
// `sections` list whose entries carry `block_states` {palette, data} and
// `biomes`. Our own `Freebuff` compound keeps the engine palette (so a block
// with no vanilla-shaped id, like copper at 340, comes back exactly) plus the
// 256 column biomes.
import { writeNbt, readNbt, Byte, Int, Long, ListTag, TAG, LongArray, ByteArray, IntArray, plain } from './nbt.js';
import { vanillaProperties } from './blockprops.js';
import { biomeInfo } from './biomes.js';
import { deflate, inflate, ungzip } from '../lib/pako.esm.mjs';
import { codecEncodeChunk, codecDecodeChunk } from './codec-wasm263.js';

export const SECTOR = 4096;
const HEADER = 2 * SECTOR;

// The generated 26.3 block name + Properties table (vanilla 26.3 data).
import { blockStateFor } from '../lib/blocktable263.js';
import { describeState263, getBiome263, isAir263, lightOpacity263, emission263, blocks as sharedBlocks } from '../modules/shared.js';

// 26.3 dimension heights: Overworld is y -64..319 (height 384); the Nether
// and End are y 0..255 (height 256, min_y 0).
export function dimensionHeightInfo(dim) {
  const d = dim | 0;
  return (d === -1 || d === 1) ? { minY: 0, height: 256 } : { minY: -64, height: 384 };
}

function isNativeChunk(chunk) {
  return !!(chunk && Array.isArray(chunk.sections263) && chunk.sections263.some(Boolean));
}

// 1.8 registry names -> the modern names a 26.3 reader knows.
const RENAME_263 = {
  grass: 'grass_block', tallgrass: 'short_grass', double_plant: 'tall_grass',
  reeds: 'sugar_cane', log: 'oak_log', log2: 'dark_oak_log', leaves: 'oak_leaves',
  leaves2: 'dark_oak_leaves', planks: 'oak_planks', wool: 'white_wool',
  carpet: 'white_carpet', snow_layer: 'snow', water: 'water', flowing_water: 'water',
  lava: 'lava', flowing_lava: 'lava', grass_path: 'dirt_path',
  unpowered_repeater: 'repeater', powered_repeater: 'repeater',
  unpowered_comparator: 'comparator', powered_comparator: 'comparator',
  lit_redstone_ore: 'redstone_ore', lit_furnace: 'furnace',
  unlit_redstone_torch: 'redstone_torch', redstone_torch: 'redstone_torch',
  wooden_door: 'oak_door', wooden_pressure_plate: 'oak_pressure_plate',
  wooden_button: 'oak_button', double_stone_slab: 'stone_slab',
  stone_slab: 'stone_slab', double_wooden_slab: 'oak_slab', wooden_slab: 'oak_slab',
  end_portal_frame: 'end_portal_frame', mob_spawner: 'spawner',
  quartz_block: 'quartz_block', hay_block: 'hay_block', coal_block: 'coal_block',
  iron_bars: 'iron_bars', brick_block: 'bricks', nether_brick: 'nether_bricks',
  stonebrick: 'stone_bricks', flower_pot: 'flower_pot', skull: 'skeleton_skull',
  banner: 'white_banner', standing_banner: 'white_banner',
  wall_banner: 'white_banner', pufferfish: 'pufferfish', fish: 'cod', cooked_fish: 'cooked_cod',
};

// Vanilla state id for a block id: the "state" a reader sees. Our engine ids
// above the 1.8 range (340 copper, 341 deepslate copper) already have modern
// names, so they map straight through.
function modernName(id, nameForId) {
  if (id === 340) return 'minecraft:copper_ore';
  if (id === 341) return 'minecraft:deepslate_copper_ore';
  const raw = (nameForId(id) || 'stone').replace(/^minecraft:/, '');
  const n = RENAME_263[raw] || raw;
  return 'minecraft:' + n;
}

const bitsFor = (paletteLen) => Math.max(4, Math.ceil(Math.log2(Math.max(2, paletteLen))));

// Pack `count` values of `bits` bits each into longs, most significant bit
// first inside each long (the layout vanilla writes).
// A value can straddle two longs when bits does not divide 64, so both ends
// are written (and read) separately.
export function packLongs(values, bits, count) {
  const perLong = Math.floor(64 / bits);
  const longs = new BigInt64Array(Math.ceil(count / perLong));
  for (let i = 0; i < count; i++) {
    const v = BigInt(values[i] >>> 0);
    const t = i * bits;
    const li = t >> 6;
    const off = t & 63;
    if (off + bits <= 64) {
      const shift = BigInt(64 - off - bits);
      longs[li] = BigInt.asIntN(64, longs[li] | (v << shift));
    } else {
      const hi = bits - (64 - off); // bits that land in the next long
      longs[li] = BigInt.asIntN(64, longs[li] | (v >> BigInt(hi)));
      const low = v & ((1n << BigInt(hi)) - 1n);
      const rest = Number(low);
      maybeNext(longs, li + 1, rest, hi);
    }
  }
  return longs;
}

function maybeNext(longs, index, value, hiBits) {
  if (index >= longs.length) return;
  const shift = BigInt(64 - hiBits);
  longs[index] = BigInt.asIntN(64, longs[index] | (BigInt(value) << shift));
}

export function unpackLongs(longs, bits, count) {
  const out = new Uint16Array(count);
  const mask = (1n << BigInt(bits)) - 1n;
  for (let i = 0; i < count; i++) {
    const t = i * bits;
    const li = t >> 6;
    const off = t & 63;
    const cur = BigInt.asUintN(64, longs[li]);
    if (off + bits <= 64) {
      const shift = BigInt(64 - off - bits);
      out[i] = Number((cur >> shift) & mask);
    } else {
      const take = 64 - off;          // bits still inside this long
      const hiPart = cur & ((1n << BigInt(take)) - 1n);
      const nextLong = li + 1 < longs.length ? BigInt.asUintN(64, longs[li + 1]) : 0n;
      const rest = bits - take;
      const loPart = (nextLong >> BigInt(64 - rest)) & ((1n << BigInt(rest)) - 1n);
      out[i] = Number(((hiPart << BigInt(rest)) | loPart) & mask);
    }
  }
  return out;
}

// One chunk (16 sections of 4096 engine states + 256 column biomes) to NBT.
//
// The shape is the one a vanilla reader expects for a full chunk: every tag
// is present, empty lists included, so a strict reader does not reject it.
const propKey = (p) => Object.keys(p).sort().map((k) => k + '=' + p[k]).join(',');

function stateAt(chunk, x, y, z) {
  const sec = chunk.sections && chunk.sections[(y + 64) >> 4];
  return sec ? sec[(((y + 64) & 15) << 8) | (z << 4) | x] : 0;
}

// Highest non-air block + 1 per column, packed the way vanilla writes it:
// one value per column, most significant bit first, `bits` bits each.
const HEIGHT_BITS = 9; // 0..384 with a 384-block world

// Block-name classes the vanilla heightmaps care about. Names come from the
// generated table, so they are 26.3 names (`short_grass`, not `tallgrass`).
const FLUID = new Set(['water', 'lava', 'bubble_column', 'seagrass', 'tall_seagrass', 'kelp', 'kelp_plant']);
const NON_BLOCKING = /(_sapling|_flower|_torch|_sign|_banner|_carpet|_button|_pressure_plate|_rail|_vine|_grass|^short_grass$|^tall_grass$|^fern$|^large_fern$|^dandelion$|^poppy$|^dead_bush$|^brown_mushroom$|^red_mushroom$|^sugar_cane$|^lily_pad$|^snow$|^redstone_wire$|^tripwire$|^lever$|^structure_void$|^air$|^cave_air$|^void_air$|^light$)/;

function stateName(id, ctx) {
  const t = blockStateFor(id, 0);
  if (t) return t.name.replace('minecraft:', '');
  return (ctx && ctx.nameForId ? ctx.nameForId(id) : 'stone') || 'stone';
}

// Highest block + 1 per column for one vanilla heightmap kind.
//   WORLD_SURFACE  any non-air block
//   MOTION_BLOCKING blocks motion: anything but plants and the like
//   OCEAN_FLOOR    solid ground: motion blocking but not a fluid
function nativeStateAt(chunk, x, y, z) {
  const sec = chunk.sections263 && chunk.sections263[(y + 64) >> 4];
  if (!sec) return 0;
  const i = (((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15);
  if (sec.blocks && typeof sec.blocks.get === 'function') return sec.blocks.get(i) | 0;
  return (sec[i] | 0);
}

export function heightmapLongs(chunk, kind = 'WORLD_SURFACE', ctx = {}, range = null) {
  const values = new Uint16Array(256);
  const names = new Map();
  const flags = ctx.blockFlags || null;
  const flagged = new Map();
  const topY = range ? (range.maxY | 0) : 319;
  const bottomY = range ? (range.minY | 0) : -64;
  const native = isNativeChunk(chunk);
  for (let z = 0; z < 16; z++) {
    for (let x = 0; x < 16; x++) {
      let h = 0;
      for (let y = topY; y >= bottomY; y--) {
        if (native) {
          const st = nativeStateAt(chunk, x, y, z);
          if (!st || isAir263(st)) continue;
          if (kind === 'WORLD_SURFACE') { h = y + 1; break; }
          let f = names.get(st);
          if (f === undefined) {
            const d = describeState263(st);
            const name = d ? d.name.replace('minecraft:', '') : 'stone';
            f = { motion: !NON_BLOCKING.test(name), fluid: FLUID.has(name) };
            names.set(st, f);
          }
          if (kind === 'MOTION_BLOCKING') { if (f.motion) { h = y + 1; break; } }
          else if (kind === 'OCEAN_FLOOR') { if (f.motion && !f.fluid) { h = y + 1; break; } }
          continue;
        }
        const id = stateAt(chunk, x, y, z) >> 4;
        if (!id) continue;
        let f = flags ? flagged.get(id) : null;
        if (flags && f === undefined) { f = flags(id) || { motion: true, fluid: false }; flagged.set(id, f); }
        if (kind === 'WORLD_SURFACE') { h = y + 1; break; }
        if (!f) {
          let name = names.get(id);
          if (name === undefined) { name = stateName(id, ctx); names.set(id, name); }
          f = { motion: !NON_BLOCKING.test(name), fluid: FLUID.has(name) };
        }
        if (kind === 'MOTION_BLOCKING') {
          if (f.motion) { h = y + 1; break; }
        } else if (kind === 'OCEAN_FLOOR') {
          if (f.motion && !f.fluid) { h = y + 1; break; }
        }
      }
      values[z * 16 + x] = h;
    }
  }
  return packLongs(values, HEIGHT_BITS, 256);
}

const FILTER_DEFAULT = (id) => (id === 0 ? 0 : 15);
const EMIT_DEFAULT = () => 0;

// Legacy cells: light opacity from the block row's real 26.3 lightBlock
// (`opacity`, or `opacityMeta` when the mapped meta variants differ). Before
// the block table is initialized (Node unit tests without initBlocks), keep
// the old non-air default so existing byte snapshots stay identical.
function dataOpacity263(id, meta = 0) {
  const d = sharedBlocks && sharedBlocks[id];
  if (!d) return FILTER_DEFAULT(id);
  if (Array.isArray(d.opacityMeta)) {
    const v = d.opacityMeta[meta & 15];
    if (typeof v === 'number') return v;
  }
  if (typeof d.opacity === 'number') return d.opacity;
  if (d.filterLight !== undefined) return d.filterLight;
  return FILTER_DEFAULT(id);
}

// Flood-fill SkyLight and BlockLight for a whole 16x16x256 chunk. Returns
// two Uint8Arrays of length 65536 (values 0..15), indexed [y*256 + z*16 + x].
export function computeLights(chunk, ctx = {}) {
  const _core = typeof globalThis !== 'undefined' ? globalThis.__mcEngineCore : null;
  if (_core && _core.light && _core.light.ok) {
    // The wasm light bridge reads its legacy filter table from ctx.filterLight;
    // give it the data-driven opacity table when the caller set no filter.
    const coreCtx = (ctx.opacity || ctx.filterLight) ? ctx : { ...ctx, filterLight: dataOpacity263 };
    const r = _core.light.compute(chunk, coreCtx);
    if (r) return r;
  }
  const filterOf = ctx.opacity || ctx.filterLight || dataOpacity263;
  const emitOf = ctx.emitLight || EMIT_DEFAULT;
  const nameForId = ctx.nameForId || (() => 'stone');
  const sky = new Uint8Array(16 * 16 * 384);
  const blk = new Uint8Array(16 * 16 * 384);
  const idx = (x, y, z) => ((y + 64) << 8) | (z << 4) | x;
  const native = isNativeChunk(chunk);
  const stateAt2 = (x, y, z) => native
    ? nativeStateAt(chunk, x, y, z)
    : ((chunk.sections && chunk.sections[(y + 64) >> 4]) ? chunk.sections[(y + 64) >> 4][(((y + 64) & 15) << 8) | (z << 4) | x] : 0);
  const nativeOpacity = (st) => {
    try { return lightOpacity263(st) & 255; }
    catch { return st && !isAir263(st) ? 15 : 0; }
  };
  const nativeEmit = (st) => {
    try { return emission263(st) & 255; }
    catch { return 0; }
  };
  const filterOfState = (st) => native ? nativeOpacity(st) : filterOf(st >> 4, st & 15, nameForId(st >> 4));
  const emitOfState = (st) => native ? nativeEmit(st) : emitOf(st >> 4, st & 15, nameForId(st >> 4));
  const isOpaque = (st) => filterOfState(st) >= 15;
  const atten = (st) => { const f = filterOfState(st); return f + 1 < 1 ? 1 : (f + 1); };
  const inBounds = (x, y, z) => x >= 0 && x < 16 && z >= 0 && z < 16 && y >= -64 && y < 320;
  // sky light
  {
    const q = [];
    for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const st = stateAt2(x, 319, z);
      if (!isOpaque(st)) { sky[idx(x, 319, z)] = 15; q.push([x, 319, z, 15]); }
    }
    // BFS
    let head = 0;
    while (head < q.length) {
      const [x, y, z, L] = q[head++];
      if (L <= 1) continue;
      const nbrs = [[x+1,y,z],[x-1,y,z],[x,y+1,z],[x,y-1,z],[x,y,z+1],[x,y,z-1]];
      for (const [nx, ny, nz] of nbrs) {
        if (!inBounds(nx, ny, nz)) continue;
        const nst = stateAt2(nx, ny, nz);
        if (isOpaque(nst)) continue;
        const newL = L - atten(nst);
        if (newL <= 0) continue;
        const i = idx(nx, ny, nz);
        if (newL > sky[i]) { sky[i] = newL; q.push([nx, ny, nz, newL]); }
      }
    }
  }
  // block light
  {
    const q = [];
    for (let y = -64; y < 320; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const st = stateAt2(x, y, z);
      const e = emitOfState(st);
      if (e > 0) { blk[idx(x, y, z)] = e; q.push([x, y, z, e]); }
    }
    let head = 0;
    while (head < q.length) {
      const [x, y, z, L] = q[head++];
      if (L <= 1) continue;
      const nbrs = [[x+1,y,z],[x-1,y,z],[x,y+1,z],[x,y-1,z],[x,y,z+1],[x,y,z-1]];
      for (const [nx, ny, nz] of nbrs) {
        if (!inBounds(nx, ny, nz)) continue;
        const nst = stateAt2(nx, ny, nz);
        if (isOpaque(nst)) continue;
        const newL = L - atten(nst);
        if (newL <= 0) continue;
        const i = idx(nx, ny, nz);
        if (newL > blk[i]) { blk[i] = newL; q.push([nx, ny, nz, newL]); }
      }
    }
  }
  return { sky, block: blk };
}

function normalizeStructurePiece(p) {
  if (!p || typeof p !== 'object') return p;
  const out = { ...p };
  if (Array.isArray(out.BB)) out.BB = new IntArray(out.BB);
  // Wrap every bare number in a piece (kind/ty/frame/rot/depth for the
  // Nether/End structure records, plus the older GD/Depth/O fields).
  for (const key of Object.keys(out)) {
    const v = out[key];
    if (typeof v === 'number') out[key] = new Int(v);
    else if (v && typeof v === 'object' && !Array.isArray(v)
      && !(v instanceof Int) && !(v instanceof IntArray) && !(v instanceof ListTag)) {
      const nv = { ...v };
      for (const kk of Object.keys(nv)) if (typeof nv[kk] === 'number') nv[kk] = new Int(nv[kk]);
      out[key] = nv;
    }
  }
  // nested entrances (int arrays)
  if (Array.isArray(out.Entrances)) {
    out.Entrances = new ListTag(TAG.COMPOUND, out.Entrances.map((e) => (Array.isArray(e) ? new IntArray(e) : e)));
  }
  return out;
}

function normalizeStructureStart(start) {
  if (!start || typeof start !== 'object') return start;
  // INVALID / unresolved starts carry only the id tag.
  if (start.id === 'INVALID') return { id: 'INVALID' };
  const out = { ...start };
  if (typeof out.ChunkX === 'number') out.ChunkX = new Int(out.ChunkX);
  if (typeof out.ChunkZ === 'number') out.ChunkZ = new Int(out.ChunkZ);
  if (Array.isArray(out.BB)) out.BB = new IntArray(out.BB);
  if (Array.isArray(out.Children)) out.Children = new ListTag(TAG.COMPOUND, out.Children.map(normalizeStructurePiece));
  if (Array.isArray(out.pieces)) out.pieces = new ListTag(TAG.COMPOUND, out.pieces.map(normalizeStructurePiece));
  // Wrap any stray numeric fields in nested compounds (e.g. reference position).
  for (const key of Object.keys(out)) {
    const v = out[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Int) && !(v instanceof ListTag) && !(v instanceof IntArray)) {
      const nv = { ...v };
      let changed = false;
      for (const kk of Object.keys(nv)) {
        if (typeof nv[kk] === 'number') { nv[kk] = new Int(nv[kk]); changed = true; }
      }
      if (changed) out[key] = nv;
    }
  }
  // references long array if present as numbers
  if (Array.isArray(out.references) && out.references.length && typeof out.references[0] === 'number') {
    out.references = new LongArray(out.references.map((x) => BigInt(x)));
  }
  return out;
}

export function chunkToNbt(chunk, ctx = {}) {
  const nameForId = ctx.nameForId || (() => 'stone');
  const native = isNativeChunk(chunk);
  const dim = chunk.dim !== undefined ? chunk.dim : chunk.d;
  const dimInfo = dimensionHeightInfo(dim);
  const minY = native && Number.isFinite(chunk.minY) ? (chunk.minY | 0) : dimInfo.minY;
  const height = native && Number.isFinite(chunk.height) ? (chunk.height | 0) : dimInfo.height;
  const syStart = native ? (minY >> 4) : -4;
  const syEnd = native ? ((minY + height) >> 4) - 1 : 19;
  const sections = [];
  const palettes = native ? new Array(24).fill(null) : [];
  const nativeDescCache = native ? new Map() : null;
  const lights = computeLights(chunk, ctx);
  // per-chunk extras (block entities and the state the engine keeps outside
  // the meta: waterlogging, stair shape) are computed once
  const extras = ctx.extras ? ctx.extras(chunk) : {};
  for (let sy = syStart; sy <= syEnd; sy++) {
    const si = sy + 4;
    const sec = chunk.sections && chunk.sections[si];
    const nsec = native ? (chunk.sections263 && chunk.sections263[si]) : null;
    // air is palette[0] by construction, so an all-air section is one entry
    const palette = native
      ? [{ name: 'minecraft:air', meta: 0, id: 0, props: {}, legacyId: 0, legacyMeta: 0 }]
      : [{ name: 'minecraft:air', meta: 0, id: 0, props: {} }];
    const index = new Map(native ? [['minecraft:air||0', 0]] : [['minecraft:air@0', 0]]);
    const values = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      if (native) {
        const state = nsec ? (nsec[i] >>> 0) : 0;
        const lst = sec ? sec[i] : 0;
        const legacy = lst & 0xffff;
        let desc;
        if (state === 0) desc = { name: 'minecraft:air', props: {} };
        else {
          desc = nativeDescCache.get(state);
          if (desc === undefined) { desc = describeState263(state) || null; nativeDescCache.set(state, desc); }
        }
        let name, props;
        if (desc) {
          name = desc.name;
          props = { ...(desc.props || {}) };
        } else {
          const id = lst >> 4, meta = lst & 15;
          const t = blockStateFor(id, meta);
          name = t ? t.name : modernName(id, nameForId);
          props = t ? { ...t.properties } : vanillaProperties(id, meta, nameForId(id));
        }
        const ex = extras.props && extras.props.get((si * 4096) + i);
        if (ex) Object.assign(props, ex);
        if (state === 0 && legacy === 0 && !ex) { values[i] = 0; continue; }
        const key = name + '|' + propKey(props) + '|' + legacy;
        let pi = index.get(key);
        if (pi === undefined) {
          pi = palette.length;
          index.set(key, pi);
          palette.push({ name, meta: legacy & 15, id: legacy >> 4, props, legacyId: legacy >> 4, legacyMeta: legacy & 15 });
        }
        values[i] = pi;
        continue;
      }
      const st = sec ? sec[i] : 0;
      if (!st) { values[i] = 0; continue; }
      const id = st >> 4, meta = st & 15;
      // The generated table names every state the engine has with the real
      // 26.3 block and only properties that block declares. Older guesses
      // stay as the fallback for the few ids the table does not cover.
      const t = blockStateFor(id, meta);
      const name = t ? t.name : modernName(id, nameForId);
      const props = t ? { ...t.properties } : vanillaProperties(id, meta, nameForId(id));
      const ex = extras.props && extras.props.get(((sy + 4) * 4096) + i);
      if (ex) Object.assign(props, ex);
      const key = name + '@' + meta + '|' + propKey(props);
      let pi = index.get(key);
      if (pi === undefined) {
        pi = palette.length;
        index.set(key, pi);
        palette.push({ name, meta, id, props });
      }
      values[i] = pi;
    }
    const bits = bitsFor(palette.length);
    const data = packLongs(values, bits, 4096);
    // per-section biomes in the 4x4x4 form real Minecraft uses: 64 entries,
    // one per 4x4x4 cell. Native chunks read the stored 26.3 grid; legacy
    // chunks sample the 1.8 column map.
    const biomeNames = [];
    const biomeIndex = new Map();
    const biomeValues = new Uint16Array(64);
    for (let by = 0; by < 4; by++) {
      for (let bz = 0; bz < 4; bz++) {
        for (let bx = 0; bx < 4; bx++) {
          const cell = (by << 4) | (bz << 2) | bx;
          let name;
          if (native) {
            const nid = chunk.biomes263 && chunk.biomes263.length >= si * 64 + 64
              ? (chunk.biomes263[si * 64 + cell] & 0xff)
              : (chunk.biomes ? chunk.biomes[((bz * 4) << 4) | (bx * 4)] & 0xff : 1);
            let b = null; try { b = getBiome263(nid); } catch {}
            const bn = (b && b.name ? b.name : 'plains').replace(/^minecraft:/, '');
            name = 'minecraft:' + bn;
          } else {
            const col = chunk.biomes ? (chunk.biomes[(bz * 4) * 16 + (bx * 4)] & 0xff) : 1;
            name = 'minecraft:' + ((biomeInfo(col).name) || 'plains');
          }
          let pi = biomeIndex.get(name);
          if (pi === undefined) { pi = biomeNames.length; biomeIndex.set(name, pi); biomeNames.push(name); }
          biomeValues[cell] = pi;
        }
      }
    }
    const biomeBits = bitsFor(biomeNames.length);
    const biomeData = biomeNames.length <= 1 ? [] : packLongs(biomeValues, biomeBits, 64);
    // SkyLight and BlockLight per section, nibble-packed into 2048 bytes.
    const skyArr = new Uint8Array(2048);
    const blkArr = new Uint8Array(2048);
    for (let ly = 0; ly < 16; ly++) {
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const gy = (sy << 4) | ly;
          const i = native ? (((gy + 64) << 8) | (z << 4) | x) : ((gy << 8) | (z << 4) | x);
          const si = (ly << 8) | (z << 4) | x;
          const byteI = si >> 1;
          const vSky = lights.sky[i] & 15;
          const vBlk = lights.block[i] & 15;
          if (si & 1) { skyArr[byteI] |= (vSky << 4); blkArr[byteI] |= (vBlk << 4); }
          else { skyArr[byteI] = (skyArr[byteI] & 0xf0) | vSky; blkArr[byteI] = (blkArr[byteI] & 0xf0) | vBlk; }
        }
      }
    }
    sections.push({
      Y: new Byte(sy),
      block_states: {
        palette: palette.map((p) => {
          const e = { Name: p.name };
          // vanilla Properties values are NBT strings, so true/false become
          // the strings "true"/"false"
          const vals = Object.entries(p.props || {})
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => [k, v === true ? 'true' : v === false ? 'false' : String(v)]);
          if (vals.length) e.Properties = Object.fromEntries(vals);
          return e;
        }),
        data: new ListTag(TAG.LONG, Array.from(data, (v) => new Long(v))),
      },
      biomes: {
        palette: biomeNames.map((n) => ({ Name: n })),
        data: new ListTag(TAG.LONG, Array.from(biomeData, (v) => new Long(v))),
      },
      SkyLight: new ByteArray(skyArr),
      BlockLight: new ByteArray(blkArr),
    });
    if (native) {
      palettes[si] = palette.map((p) => ({ engineId: new Int(p.legacyId !== undefined ? p.legacyId : p.id), meta: new Int(p.legacyMeta !== undefined ? p.legacyMeta : p.meta) }));
    } else {
      palettes.push(palette.map((p) => ({ engineId: new Int(p.id), meta: new Int(p.meta) })));
    }
  }
  const biomes = new ListTag(TAG.BYTE, Array.from(chunk.biomes || new Uint8Array(256), (b) => new Byte(b & 0xff)));
  const hmRange = native ? { minY, maxY: minY + height - 1 } : null;
  const hmLongs = (kind) => new ListTag(TAG.LONG, Array.from(
    native ? heightmapLongs(chunk, kind, ctx, hmRange) : heightmapLongs(chunk, kind),
    (v) => new Long(v)));
  const blockEntities = extras.blockEntities || chunk.blockEntities || [];
  const rawReferences = (extras.structures && extras.structures.References) || (chunk.structures && chunk.structures.References) || {};
  const rawStarts = (extras.structures && extras.structures.starts) || (chunk.structures && chunk.structures.starts) || {};
  const references = {};
  for (const [k, v] of Object.entries(rawReferences)) {
    if (Array.isArray(v)) {
      references[k] = new LongArray(v.map((x) => BigInt(x)));
    } else {
      references[k] = v;
    }
  }
  const starts = {};
  for (const [k, v] of Object.entries(rawStarts)) {
    starts[k] = normalizeStructureStart(v);
  }
  const structures = { References: references, starts: starts };
  let nativeSections = null;
  if (native) {
    nativeSections = [];
    for (let i = 0; i < 24; i++) {
      const ns = chunk.sections263 && chunk.sections263[i];
      if (!ns) { nativeSections.push(new ByteArray(new Uint8Array(0))); continue; }
      const buf = new Uint8Array(8192);
      for (let j = 0; j < 4096; j++) {
        const v = ns[j] || 0;
        buf[j * 2] = v & 255;
        buf[j * 2 + 1] = (v >> 8) & 255;
      }
      nativeSections.push(new ByteArray(buf));
    }
  }
  const freebuff = {
    format: new Int(2),
    palettes: new ListTag(TAG.COMPOUND, palettes.map((p) => ({ entries: new ListTag(TAG.COMPOUND, p || []) }))),
    biomes: biomes,
  };
  if (native) {
    freebuff.minY = new Int(minY);
    freebuff.height = new Int(height);
    freebuff.sections263 = new ListTag(TAG.BYTE_ARRAY, nativeSections);
    const b263 = chunk.biomes263 && chunk.biomes263.length === 1536 ? chunk.biomes263 : null;
    if (b263) freebuff.biomes263 = new ByteArray(b263);
  }
  return {
    DataVersion: new Int(ctx.dataVersion ?? 5023),
    xPos: new Int(chunk.cx | 0),
    zPos: new Int(chunk.cz | 0),
    yPos: new Int(native ? (minY >> 4) : 0),
    Status: 'minecraft:full',
    LastUpdate: new Long(BigInt(ctx.lastUpdate ?? chunk.lastUpdate ?? 0)),
    InhabitedTime: new Long(BigInt(ctx.inhabitedTime ?? chunk.inhabitedTime ?? 0)),
    sections: new ListTag(TAG.COMPOUND, sections),
    Heightmaps: {
      MOTION_BLOCKING: hmLongs('MOTION_BLOCKING'),
      WORLD_SURFACE: hmLongs('WORLD_SURFACE'),
      OCEAN_FLOOR: hmLongs('OCEAN_FLOOR'),
    },
    block_entities: new ListTag(TAG.COMPOUND, blockEntities),
    entities: new ListTag(TAG.COMPOUND, extras.entities || []),
    scheduled_ticks: new ListTag(TAG.COMPOUND, extras.scheduledTicks || []),
    fluid_ticks: new ListTag(TAG.COMPOUND, extras.fluidTicks || []),
    PostProcessing: new ListTag(TAG.LIST, []),
    structures: structures,
    // our own tags: engine palettes per section and the 256 column biomes
    Freebuff: freebuff,
  };
}

// Region folder for a dimension: the overworld lives in region/, the Nether
// in DIM-1/region/ and the End in DIM1/region/ (the vanilla layout).
export function dimensionFolder(dim) {
  if (dim === -1) return 'DIM-1/region/';
  if (dim === 1) return 'DIM1/region/';
  if (dim > 1) return 'dimensions/' + dim + '/region/';
  return 'region/';
}

// Bundle chunks into region files keyed "region/r.<x>.<z>.mca" (plus the
// dimension folder).
export function writeRegions(chunks, ctx = {}) {
  const byRegion = new Map();
  for (const c of chunks) {
    const rx = c.cx >> 5, rz = c.cz >> 5;
    const key = dimensionFolder(c.dim | 0) + 'r.' + rx + '.' + rz + '.mca';
    if (!byRegion.has(key)) byRegion.set(key, { rx, rz, chunks: [] });
    byRegion.get(key).chunks.push(c);
  }
  const out = new Map();
  for (const [name, region] of byRegion) out.set(name, writeRegion(region, ctx));
  return out;
}

export function writeRegion(region, ctx = {}) {
  const slots = new Array(1024).fill(null);
  let offset = 2; // sectors; the header takes 0 and 1
  const now = Math.floor((ctx.now ?? Date.now()) / 1000);
  for (const chunk of region.chunks) {
    const ix = (chunk.cx & 31) + 32 * (chunk.cz & 31);
    // Compute extras once; both the Rust chunk encoder and the JS fallback
    // (chunkToNbt) read the same block entities, props and structures.
    const extras = ctx.extras ? (ctx.extras(chunk) || {}) : {};
    let nbt = codecEncodeChunk(chunk, extras, ctx);
    if (!nbt) {
      const ctx2 = ctx.extras ? { ...ctx, extras: () => extras } : ctx;
      nbt = writeNbt('', chunkToNbt(chunk, ctx2), {});
    }
    const packed = deflate(nbt, { level: ctx.level ?? 6 });
    const payload = new Uint8Array(5 + packed.length);
    new DataView(payload.buffer).setUint32(0, packed.length + 1);
    payload[4] = 2; // zlib
    payload.set(packed, 5);
    const sectors = Math.ceil(payload.length / SECTOR);
    slots[ix] = { offset, sectors, payload, time: now };
    offset += sectors;
  }
  const out = new Uint8Array(offset * SECTOR);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < 1024; i++) {
    const s = slots[i];
    if (!s) continue;
    // big-endian 4 bytes: 3-byte sector offset, then the sector count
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

// Read a region file back into engine chunks (sections + biomes).
export function readRegion(bytes, dim = 0) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < HEADER) throw new Error('region: file too short');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const chunks = [];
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
    let nbtBytes;
    if (compression === 2) nbtBytes = inflate(payload);
    else if (compression === 1) nbtBytes = ungzip(payload); // gzip
    else if (compression === 3) nbtBytes = payload; // uncompressed
    else continue;
    let c = codecDecodeChunk(nbtBytes);
    if (!c) {
      const { value } = readNbt(nbtBytes);
      c = nbtToChunk(plain(value));
    }
    c.dim = dim | 0;
    chunks.push(c);
  }
  return chunks;
}

const asArray = (v) => (Array.isArray(v) ? v : (v && Array.isArray(v.value) ? v.value : []));
const asNumber = (v, fallback) => {
  if (v === undefined || v === null) return fallback;
  const x = (typeof v === 'object' && v.value !== undefined) ? v.value : v;
  const n = Number(x);
  return Number.isFinite(n) ? (n | 0) : fallback;
};
const asBytes = (v) => {
  if (!v) return null;
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (ArrayBuffer.isView(v) && v.BYTES_PER_ELEMENT === 1) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (Array.isArray(v)) return Uint8Array.from(v);
  if (typeof v === 'object' && v.value !== undefined) return asBytes(v.value);
  return null;
};

function nbtToChunk(v) {
  const sections = new Array(24).fill(null);
  let chunkProps = null;
  const fb = v.Freebuff || {};
  const palettes = asArray(fb.palettes);
  const list = asArray(v.sections);
  for (const raw of list) {
    const sy = raw.Y | 0;
    if (sy < -4 || sy > 19) continue;
    const bs = raw.block_states || {};
    const pal = asArray(bs.palette);
    const ours = asArray(palettes[sy + 4] && palettes[sy + 4].entries);
    const data = asArray(bs.data);
    const bits = bitsFor(pal.length);
    const values = data.length ? unpackLongs(data.map((x) => BigInt(x)), bits, 4096) : new Uint16Array(4096);
    // An all-air section is stored as no section, like the live chunk store,
    // so a save and a reload of the same chunk hash the same.
    let any = false;
    for (let i = 0; i < 4096; i++) { if (values[i]) { any = true; break; } }
    if (!any) { sections[sy + 4] = null; continue; }
    const sec = new Uint16Array(4096);
    // extra state carried by the palette properties (waterlogging, shape)
    const myProps = new Map();
    for (let pi = 0; pi < pal.length; pi++) {
      const pr = pal[pi] && pal[pi].Properties;
      if (!pr) continue;
      const wl = String(pr.waterlogged) === 'true';
      const shape = typeof pr.shape === 'string' ? pr.shape : null;
      if (wl || shape) myProps.set(pi, { waterlogged: wl, shape });
    }
    for (let i = 0; i < 4096; i++) {
      const pi = values[i] | 0;
      const mine = ours[pi];
      sec[i] = mine ? (((mine.engineId | 0) << 4) | ((mine.meta | 0) & 15)) : 0;
      const mp = myProps.get(pi);
      if (mp) { if (!chunkProps) chunkProps = new Map(); chunkProps.set(((sy + 4) * 4096) + i, mp); }
    }
    sections[sy + 4] = sec;
  }
  const biomes = new Uint8Array(256);
  const bf = asArray(fb.biomes);
  for (let i = 0; i < 256 && i < bf.length; i++) biomes[i] = bf[i] & 0xff;
  const biomes263raw = asBytes(fb.biomes263);
  let biomes263 = biomes263raw && biomes263raw.length === 1536 ? new Uint8Array(biomes263raw) : null;
  const sectionBiomes = [];
  for (const raw of list) {
    sectionBiomes.push(raw && raw.biomes ? raw.biomes : null);
  }
  // Native 26.3 sections live beside the legacy 24-section cells so a reload
  // keeps the exact 26.3 palette copy as well as gameplay's 1.8 states.
  let nativeSections = null;
  const nativeList = asArray(fb.sections263);
  if (nativeList.length) {
    const ns = new Array(24).fill(null);
    let anyNative = false;
    for (let i = 0; i < 24 && i < nativeList.length; i++) {
      const bytes = asBytes(nativeList[i]);
      if (!bytes || bytes.length !== 8192) continue;
      const sec = new Uint16Array(4096);
      for (let j = 0; j < 4096; j++) sec[j] = bytes[j * 2] | (bytes[j * 2 + 1] << 8);
      ns[i] = sec;
      anyNative = true;
    }
    if (anyNative) nativeSections = ns;
  }
  const out = {
    cx: v.xPos | 0, cz: v.zPos | 0, sections, biomes, dim: 0,
    props: chunkProps,
    blockEntities: asArray(v.block_entities),
    entities: asArray(v.entities),
    scheduledTicks: asArray(v.scheduled_ticks),
    fluidTicks: asArray(v.fluid_ticks),
    structures: v.structures || { References: {}, starts: {} },
    sectionBiomes,
  };
  if (nativeSections) {
    if (!biomes263) {
      biomes263 = new Uint8Array(1536);
      for (let s = 0; s < 24; s++) for (let c = 0; c < 64; c++) {
        const ci = c >> 4, cz = (c >> 2) & 3, cx = c & 3;
        biomes263[s * 64 + c] = biomes[(cz * 4) * 16 + (cx * 4)] | 0;
      }
    }
    out.sections263 = nativeSections;
    out.biomes = biomes;
    out.biomes263 = biomes263;
    out.minY = asNumber(fb.minY, -64);
    out.height = asNumber(fb.height, 384);
    out.stateFormat = 'mc263';
    // Native 26.3 chunks are stored and loaded without a legacy cell copy.
    delete out.sections;
  }
  return out;
}
