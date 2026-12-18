// mesh-diff.mjs — Rust 26.3 mesher (mesher26_chunk), Rust 1.8 mesher
// (mesher18_chunk) and Rust light (light_compute) vs the current JS
// implementations, section for section.
//
//   node rustcore/tools/mesh-diff.mjs [--all] [--json]
//
// The harness builds the wasm with `node tools/build-rust.mjs`, loads the real
// 26.3 assets and the checked-in Java-server oracle chunks, bakes the same
// per-state model table the JS mesher uses, then compares:
//   * Rust mesh bytes vs app/js/render/mesher263.js (solid/cutout/translucent
//     vertex buffers and the visibility mask), and
//   * Rust light vs app/js/world/anvil.js computeLights on the same chunks
//     mapped to the 1.8 state ids the JS light pass consumes, and
//   * Rust 1.8 mesher (WasmMesh263) vs app/js/render/mesher.js on every real
//     fixture chunk (fluids, grass/leaves/tint, plants/cross, model blocks,
//     dynamic/tile-property blocks), with per-kind coverage counters.
//
// It prints chunks compared, differing vertices/quads, differing light values
// and ms/chunk for Rust vs JS, and prints PASS only when every difference is 0.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';

const ROOT = new URL('../../', import.meta.url).pathname;
const ALL = process.argv.includes('--all');
const JSON_OUT = process.argv.includes('--json');
const NO_BUILD = process.argv.includes('--no-build');

// ---- build the wasm ----
if (!NO_BUILD) execFileSync(process.execPath, ['tools/build-rust.mjs'], { cwd: ROOT, stdio: 'inherit' });
const wasmBytes = fs.readFileSync(ROOT + 'app/mcrs/pkg/mcjs_core.wasm');
globalThis.__MCRS_WASM_BYTES__ = new Uint8Array(wasmBytes);
const { instance } = await WebAssembly.instantiate(wasmBytes, {});
const ex = instance.exports;
const mem = ex.memory;
const u8 = () => new Uint8Array(mem.buffer);
const u16 = () => new Uint16Array(mem.buffer);
const u32 = () => new Uint32Array(mem.buffer);
const i32 = () => new Int32Array(mem.buffer);
const f32 = () => new Float32Array(mem.buffer);

// ---- real 26.3 assets (same setup as tests/test-mesher263.mjs) ----
const { decodePng } = await import(ROOT + 'app/js/util/png.js');
const { Atlas } = await import(ROOT + 'app/js/render/atlas.js');
const { ModelStore } = await import(ROOT + 'app/js/render/models.js');
const { initBlocks263, blockForState } = await import(ROOT + 'app/js/world/blocks263.js');
const { initShapes263 } = await import(ROOT + 'app/js/world/shapes263.js');
const {
  initRender263, emission263, renderShape263, solidRender263, faceMask263, shade263,
  renderStateCount263,
} = await import(ROOT + 'app/js/world/render263.js');
const { initBiomes263 } = await import(ROOT + 'app/js/world/biomes263.js');
const {
  initTint263, grassColor263, foliageColor263, dryFoliageColor263, waterColor263,
} = await import(ROOT + 'app/js/render/tint263.js');
const {
  Chunk263, Section263, PalettedContainer263, MIN_Y, SECTION_COUNT, BLOCKS_PER_SECTION,
  BLOCK_STATE_COUNT, BIOME_COUNT,
} = await import(ROOT + 'app/js/world/chunk263.js');
const { World263 } = await import(ROOT + 'app/js/world/world263.js');
const { Mesher263, buildSlice263, SliceWorld263 } = await import(ROOT + 'app/js/render/mesher263.js');
const { resolveState263 } = await import(ROOT + 'app/js/world/blockstates263.js');
const { computeLights } = await import(ROOT + 'app/js/world/anvil.js');
const { initBlocks, blocks: blocks18Defs, staticCollisionBoxes } = await import(ROOT + 'app/js/world/blocks.js');
const { resolveState: resolveState18 } = await import(ROOT + 'app/js/world/blockstates.js');
const { initBiomes } = await import(ROOT + 'app/js/world/biomes.js');
const { SliceWorld: SliceWorld18 } = await import(ROOT + 'app/js/world/slice.js');
const { Mesher } = await import(ROOT + 'app/js/render/mesher.js');
const { WasmMesh263, setEngineDeps } = await import(ROOT + 'app/js/local/vanilla26/engine-wasm263.js');
const { loadFixtures } = await import(ROOT + 'rustcore/tools/sim-harness.mjs');

const readJson = (p) => JSON.parse(fs.readFileSync(p.startsWith('/') ? p : ROOT + p, 'utf8'));
const assets = ROOT + 'tests/fixtures/assets263/';
const blockstates = {};
for (const f of fs.readdirSync(assets + 'blockstates')) {
  if (f.endsWith('.json')) blockstates[f.slice(0, -5)] = readJson(assets + 'blockstates/' + f);
}
const models = {};
for (const sub of ['block', 'item']) {
  for (const f of fs.readdirSync(assets + 'models/' + sub)) {
    if (f.endsWith('.json')) models[sub + '/' + f.slice(0, -5)] = readJson(assets + 'models/' + sub + '/' + f);
  }
}
const textures = [];
const mcmeta = {};
for (const f of fs.readdirSync(assets + 'textures/block')) {
  if (!f.endsWith('.png')) continue;
  const name = 'block/' + f.slice(0, -4);
  textures.push({ name, image: decodePng(fs.readFileSync(assets + 'textures/block/' + f)) });
  try { mcmeta[name] = readJson(assets + 'textures/block/' + f + '.mcmeta'); } catch {}
}
const atlas = new Atlas();
atlas.build(textures, mcmeta);
const store = new ModelStore(models, blockstates, atlas);

const statesData = readJson('app/data/mc263-states.json');
const blocksData = readJson('app/data/mc263-blocks.json');
const shapesData = readJson('app/data/mc263-shapes.json');
const renderData = readJson('app/data/mc263-render.json');
const biomesData = readJson('app/data/mc263-biomes.json');
const blocks18 = readJson('app/data/blocks.json');
const grass = decodePng(fs.readFileSync(assets + 'textures/colormap/grass.png'));
const foliage = decodePng(fs.readFileSync(assets + 'textures/colormap/foliage.png'));
initBlocks263(blocksData);
initShapes263(shapesData);
initRender263(renderData);
initBiomes263(biomesData);
initTint263(grass.data, foliage.data);
const mesher = new Mesher263(store, statesData);

// ---- oracle chunks ----
const seeds = ALL ? ['seed42', 'seed0', 'nofeat'] : ['seed42'];
const worlds = [];
const usedStates = new Set([0]);
for (const name of seeds) {
  const manifest = readJson(`tests/fixtures/263-oracle-${name}.json`);
  const bin = fs.readFileSync(ROOT + `tests/fixtures/263-oracle-${name}.bin`);
  if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('bad oracle magic');
  const count = bin.readUInt32LE(8);
  if (count !== manifest.totalChunks) throw new Error('chunk count mismatch');
  let o = 12;
  const world = new World263();
  for (let ci = 0; ci < count; ci++) {
    const x = bin.readInt32LE(o); o += 4;
    const z = bin.readInt32LE(o); o += 4;
    const c = new Chunk263(x, z);
    for (let s = 0; s < SECTION_COUNT; s++) {
      const sec = new Section263();
      sec.nonEmpty = bin.readInt16LE(o); o += 2;
      sec.fluids = bin.readInt16LE(o); o += 2;
      const st = new Uint16Array(BLOCKS_PER_SECTION);
      for (let i = 0; i < BLOCKS_PER_SECTION; i++, o += 2) st[i] = bin.readUInt16LE(o);
      const bi = new Uint16Array(64);
      for (let i = 0; i < 64; i++, o += 1) bi[i] = bin.readUInt8(o);
      sec.blocks = PalettedContainer263.fromParsed({ kind: 'indirect', indices: st }, BLOCKS_PER_SECTION, 8, BLOCK_STATE_COUNT);
      sec.biomes = PalettedContainer263.fromParsed({ kind: 'indirect', indices: bi }, 64, 3, BIOME_COUNT, 1);
      c.sections[s] = sec;
      for (let i = 0; i < BLOCKS_PER_SECTION; i++) if (st[i] !== 0) usedStates.add(st[i]);
    }
    world.setChunk(c);
  }
  worlds.push({ name, world });
}

// ---- per-state tables ----
const n = renderStateCount263();
const faceMask = new Uint8Array(n);
const shade = new Float32Array(n);
const renderShape = new Uint8Array(n);
const solidRender = new Uint8Array(n);
const emission = new Uint8Array(n);
const fluidKind = new Uint8Array(n);
const fluidLevel = new Uint8Array(n);
const fluidSource = new Uint8Array(n);
const opaqueLight = new Uint8Array(n);
const sameStateCull = new Uint8Array(n);
const tintKind = new Uint8Array(n);
const tintColor = new Uint32Array(n);
const offsetType = new Uint8Array(n);
const offsetH = new Float32Array(n);
const offsetV = new Float32Array(n);
const modelIndex = new Int32Array(n).fill(-1);
const modelRecs = [];
const variantRecs = [];
const quadData = [];

const SAME_STATE_CULL = new Set([
  'glass', 'tinted_glass', 'ice', 'frosted_ice', 'slime_block', 'honey_block',
  'white_stained_glass', 'orange_stained_glass', 'magenta_stained_glass', 'light_blue_stained_glass',
  'yellow_stained_glass', 'lime_stained_glass', 'pink_stained_glass', 'gray_stained_glass',
  'light_gray_stained_glass', 'cyan_stained_glass', 'purple_stained_glass', 'blue_stained_glass',
  'brown_stained_glass', 'green_stained_glass', 'red_stained_glass', 'black_stained_glass',
]);
const GRASS_TINT = new Set([
  'grass_block', 'short_grass', 'tall_grass', 'fern', 'large_fern', 'sugar_cane',
  'potted_fern', 'potted_short_grass',
]);
const DRY_GRASS_TINT = new Set(['short_dry_grass', 'tall_dry_grass']);

function tintKindColor(state) {
  const info = mesher.info(state);
  const name = info.name;
  if (GRASS_TINT.has(name)) return [1, 0xffffff];
  if (DRY_GRASS_TINT.has(name)) return [2, 0xffffff];
  if (name.endsWith('_leaves')) {
    if (name === 'spruce_leaves') return [4, 0x619961];
    if (name === 'birch_leaves') return [4, 0x80a755];
    return [3, 0xffffff];
  }
  if (name === 'vine') return [3, 0xffffff];
  if (name === 'lily_pad') return [4, 0x208030];
  if (name === 'pumpkin_stem' || name === 'melon_stem'
    || name === 'attached_pumpkin_stem' || name === 'attached_melon_stem') {
    const age = Math.max(0, Math.min(7, Number(info.combo.age || 0)));
    return [4, ((age * 32) << 16) | ((255 - age * 8) << 8) | (age * 4)];
  }
  if (name === 'redstone_wire') {
    const power = Math.max(0, Math.min(15, Number(info.combo.power || 0)));
    const f = power / 15;
    const r = f * 0.6 + 0.4;
    const g = Math.max(0, f * f * 0.7 - 0.5);
    const bl = Math.max(0, f * f * 0.6 - 0.7);
    return [4, ((r * 255) << 16) | ((g * 255) << 8) | (bl * 255)];
  }
  return [0, 0xffffff];
}

function addModel(state, baked, weight) {
  const qoff = quadData.length / 25;
  for (const q of baked.quads) {
    for (let i = 0; i < 12; i++) quadData.push(q.pos[i]);
    for (let i = 0; i < 8; i++) quadData.push(q.uv[i]);
    quadData.push(q.dir, q.cull, q.layer ?? (q.alpha ? 1 : 0), q.tint ?? -1, q.shade ? 1 : 0);
  }
  variantRecs.push(weight, qoff, baked.quads.length, baked.ao ? 1 : 0);
}

for (const state of usedStates) {
  faceMask[state] = faceMask263(state);
  shade[state] = shade263(state);
  renderShape[state] = renderShape263(state);
  solidRender[state] = solidRender263(state) ? 1 : 0;
  emission[state] = emission263(state);
  fluidKind[state] = mesher.fluidKind(state);
  fluidLevel[state] = mesher.fluidLevel(state);
  const info = mesher.info(state);
  fluidSource[state] = info.water || info.lava ? 1 : 0;
  opaqueLight[state] = mesher.opaqueLight[state];
  const b = blockForState(state);
  sameStateCull[state] = b && SAME_STATE_CULL.has(b.name) ? 1 : 0;
  const [tk, tc] = tintKindColor(state);
  tintKind[state] = tk;
  tintColor[state] = tc >>> 0;
  if (info.offset) {
    offsetType[state] = info.offset.type | 0;
    offsetH[state] = info.offset.horizontal || 0;
    offsetV[state] = info.offset.vertical || 0;
  }

  const rs = resolveState263(statesData, store.blockstates, state);
  if (!rs) continue;
  const file = store.resolveFile(rs.file);
  const bs = store.blockstates[file];
  if (!bs) continue;
  const voff = variantRecs.length / 4;
  let vcount = 0;
  if (bs.multipart) {
    const m = store.bakeMultipartMerged(file, store.aliasState(file, rs.props, rs.variant).props, 0);
    if (m) { addModel(state, m, 1); vcount++; }
  } else {
    const v = store.findVariant(file, rs.props, rs.variant);
    if (Array.isArray(v)) {
      for (const e of v) {
        const m = store.bakeModel(e.model, e.x || 0, e.y || 0, !!e.uvlock);
        if (m) { addModel(state, m, e.weight || 1); vcount++; }
      }
    } else if (v) {
      const m = store.bakeVariant(rs.file, rs.props, rs.variant, 0);
      if (m) { addModel(state, m, 1); vcount++; }
    }
  }
  if (vcount) {
    modelIndex[state] = modelRecs.length / 2;
    modelRecs.push(vcount, voff);
  }
}

// ---- upload tables into the wasm scratch area ----
let cursor = ex.mesher26_scratch_ptr();
const scratchEnd = cursor + ex.mesher26_scratch_len();
function alloc(bytes, align = 4) {
  cursor = (cursor + align - 1) & ~(align - 1);
  const p = cursor;
  cursor += bytes;
  if (cursor > scratchEnd) throw new Error('mesh-diff: wasm scratch overflow');
  return p;
}
function putU8(a) { const p = alloc(a.length); u8().set(a, p); return p; }
function putU32(a) { const p = alloc(a.length * 4, 4); u32().set(a, p >> 2); return p; }
function putI32(a) { const p = alloc(a.length * 4, 4); i32().set(a, p >> 2); return p; }
function putF32(a) { const p = alloc(a.length * 4, 4); f32().set(a, p >> 2); return p; }
function putU16(a) { const p = alloc(a.length * 2, 2); u16().set(a, p >> 1); return p; }

const faceMaskPtr = putU8(faceMask);
const shadePtr = putF32(shade);
const renderShapePtr = putU8(renderShape);
const solidRenderPtr = putU8(solidRender);
const emissionPtr = putU8(emission);
const fluidKindPtr = putU8(fluidKind);
const fluidLevelPtr = putU8(fluidLevel);
const fluidSourcePtr = putU8(fluidSource);
const opaqueLightPtr = putU8(opaqueLight);
const sameStateCullPtr = putU8(sameStateCull);
const tintKindPtr = putU8(tintKind);
const tintColorPtr = putU32(tintColor);
const offsetTypePtr = putU8(offsetType);
const offsetHPtr = putF32(offsetH);
const offsetVPtr = putF32(offsetV);
const modelIndexPtr = putI32(modelIndex);
const modelsPtr = putU32(Uint32Array.from(modelRecs));
const variantsPtr = putU32(Uint32Array.from(variantRecs));
const quadsPtr = putF32(Float32Array.from(quadData));
const uvPtr = (uv) => putF32(Float32Array.from(uv || [0, 0, 1, 1]));
const waterStillPtr = uvPtr(mesher.waterStill);
const waterFlowPtr = uvPtr(mesher.waterFlow);
const lavaStillPtr = uvPtr(mesher.lavaStill);
const lavaFlowPtr = uvPtr(mesher.lavaFlow);

const rcSetup = ex.mesher26_setup(
  n, faceMaskPtr, shadePtr, renderShapePtr, solidRenderPtr, emissionPtr,
  fluidKindPtr, fluidLevelPtr, fluidSourcePtr, opaqueLightPtr, sameStateCullPtr,
  tintKindPtr, tintColorPtr, offsetTypePtr, offsetHPtr, offsetVPtr,
  modelIndexPtr, modelsPtr, variantsPtr, quadsPtr,
  waterStillPtr, waterFlowPtr, lavaStillPtr, lavaFlowPtr,
  modelRecs.length / 2, variantRecs.length / 4, quadData.length / 25,
);
if (rcSetup !== 0) throw new Error('mesher26_setup failed: ' + rcSetup);

const OUT_CAP = 5 * 1024 * 1024;
const OUT_VERTS = OUT_CAP / 20;
const solidPtr = alloc(OUT_CAP, 4);
const cutoutPtr = alloc(OUT_CAP, 4);
const transPtr = alloc(OUT_CAP, 4);
const visPtr = alloc(6);
const countsPtr = alloc(12, 4);
const statesPtr = alloc(8000 * 2, 2);
const lightPtr = alloc(8000);
const biomesPtr = alloc(400);
const grassPtr = alloc(400 * 4, 4);
const foliagePtr = alloc(400 * 4, 4);
const dryPtr = alloc(400 * 4, 4);
const waterPtr = alloc(400 * 4, 4);

// ---- light tables (1.8 state ids, the JS light pass input) ----
const filterTable = new Uint8Array(65536);
const emitTable = new Uint8Array(65536);
for (let s = 0; s < 65536; s++) {
  const b = blocks18[s >> 4];
  filterTable[s] = b ? (b.filterLight === undefined ? 0 : b.filterLight) : 0;
  emitTable[s] = b ? (b.emitLight || 0) : 0;
}
const lightStatesPtr = alloc(24 * 4096 * 2, 2);
const filterPtr = putU8(filterTable);
const emitPtr = putU8(emitTable);
const skyPtr = alloc(24 * 4096);
const blkPtr = alloc(24 * 4096);
const queuePtr = alloc((1 << 20) * 4, 4);

// 26.3 state -> 1.8 state table (same mapping as app/js/local/gen263.js).
const PREFIXES = ['waxed_', 'exposed_', 'weathered_', 'oxidized_', 'cut_', 'polished_',
  'chiseled_', 'smooth_', 'mossy_', 'cracked_', 'infested_', 'stripped_', 'dead_',
  'potted_', 'snowy_'];
const NAME_ALIAS = {
  grass_block: 'grass', short_grass: 'tallgrass', tall_grass: 'double_plant',
  sugar_cane: 'reeds', cobblestone: 'cobblestone', moss_block: 'grass',
  dirt_path: 'grass_path', rooted_dirt: 'dirt', coarse_dirt: 'dirt',
  mycelium: 'mycelium', podzol: 'dirt', snow: 'snow_layer',
  snowy_grass_block: 'grass', mud: 'dirt', muddy_mangrove_roots: 'dirt',
  bamboo_block: 'planks', bamboo_planks: 'planks',
  crimson_planks: 'planks', warped_planks: 'planks',
  crimson_stem: 'log', warped_stem: 'log', stripped_crimson_stem: 'log',
  stripped_warped_stem: 'log', nether_wart_block: 'nether_wart_block',
  warped_wart_block: 'wool', shroomlight: 'glowstone', magma_block: 'magma',
  ancient_debris: 'obsidian', crying_obsidian: 'obsidian', soul_sand: 'soul_sand',
  soul_soil: 'soul_sand', basalt: 'stone', smooth_basalt: 'stone',
  blackstone: 'stone', deepslate: 'stone', cobbled_deepslate: 'stone',
  tuff: 'stone', calcite: 'stone', dripstone_block: 'stone',
  amethyst_block: 'stone', budding_amethyst: 'stone',
  copper_block: 'iron_block', exposed_copper: 'iron_block',
  weathered_copper: 'iron_block', oxidized_copper: 'iron_block',
  raw_iron_block: 'iron_block', raw_copper_block: 'iron_block',
  raw_gold_block: 'gold_block', deepslate_iron_ore: 'iron_ore',
  deepslate_gold_ore: 'gold_ore', deepslate_coal_ore: 'coal_ore',
  deepslate_diamond_ore: 'diamond_ore', deepslate_redstone_ore: 'redstone_ore',
  deepslate_lapis_ore: 'lapis_ore', deepslate_emerald_ore: 'emerald_ore',
  copper_grate: 'iron_bars',
};
const ID = {
  air: 0, stone: 1, grass: 2, dirt: 3, planks: 5, sand: 12, sandstone: 24,
  gravel: 13, water: 8, lava: 10, log: 17, leaves: 18, glass: 20,
  lapis: 21, wool: 35, gold: 14, iron: 15, coal: 16, redstone: 73, diamond: 56,
  emerald: 129, quartz: 153, clay: 82, snow: 78, ice: 79, snow_block: 80,
  packed_ice: 174, hardened_clay: 172, bricks: 45, stone_bricks: 98, obsidian: 49,
  bedrock: 7, mossy: 48, farmland: 60, gravel_path: 208, mycelium: 110,
  cobweb: 30, podzol: 3, deepslate: 1, tuff: 1, calcite: 1,
};
function familyId(name) {
  const n = name.replace(/^minecraft:/, '');
  if (n === 'air' || n === 'cave_air' || n === 'void_air') return ID.air;
  if (n.includes('water') && !n.includes('waterlogged')) return ID.water;
  if (n.includes('lava')) return ID.lava;
  if (/deepslate|tuff|calcite|dripstone|amethyst|andesite|diorite|granite/.test(n)) return ID.stone;
  if (n.includes('bedrock')) return ID.bedrock;
  if (n.includes('obsidian')) return ID.obsidian;
  if (n.includes('snow_block') || n === 'powder_snow') return ID.snow_block;
  if (n.includes('snow')) return ID.snow;
  if (n.includes('packed_ice') || n.includes('blue_ice')) return ID.packed_ice;
  if (n.includes('ice')) return ID.ice;
  if (n.includes('coal_ore')) return ID.coal;
  if (n.includes('iron_ore')) return ID.iron;
  if (n.includes('gold_ore') || n.includes('nether_gold')) return ID.gold;
  if (n.includes('diamond_ore')) return ID.diamond;
  if (n.includes('redstone_ore')) return ID.redstone;
  if (n.includes('lapis_ore')) return ID.lapis;
  if (n.includes('emerald_ore')) return ID.emerald;
  if (n.includes('quartz_ore')) return ID.quartz;
  if (n.includes('ore')) return ID.stone;
  if (n.includes('planks') || n.includes('bamboo_mosaic')) return ID.planks;
  if (n.includes('_log') || n.includes('_wood') || n.includes('stem') || n.includes('hyphae')) return ID.log;
  if (n.includes('leaves') || n.includes('azalea_leaves')) return ID.leaves;
  if (n.includes('wool') || n.includes('carpet')) return ID.wool;
  if (n.includes('terracotta') || n.includes('hardened_clay')) return ID.hardened_clay;
  if (n.includes('concrete')) return ID.wool;
  if (n.includes('glass')) return ID.glass;
  if (n.includes('sandstone') || n.includes('red_sand')) return ID.sandstone;
  if (n.includes('sand')) return ID.sand;
  if (n.includes('gravel')) return ID.gravel;
  if (n.includes('clay')) return ID.clay;
  if (n.includes('cobweb')) return ID.cobweb;
  if (n.includes('brick')) return ID.stone_bricks;
  if (n.includes('dirt') || n.includes('mud')) return ID.dirt;
  if (n.includes('grass') || n.includes('moss')) return ID.grass;
  if (n.includes('farmland')) return ID.farmland;
  if (n.includes('sculk') || n.includes('mushroom_block')) return ID.stone;
  if (n.includes('coral') || n.includes('kelp') || n.includes('seagrass')
    || n.includes('vine') || n.includes('flower') || n.includes('sapling')
    || n.includes('tallgrass') || n.includes('fern') || n.includes('bush')
    || n.includes('lichen') || n.includes('roots') || n.includes('sprouts')) return ID.air;
  return ID.stone;
}
function buildStateTable(blocks263, blocks18) {
  const byName = new Map();
  for (let i = 0; i < blocks18.length; i++) {
    const b = blocks18[i];
    if (b && !byName.has(b.name)) byName.set(b.name, b.id !== undefined ? b.id : i);
  }
  let max = 0;
  for (const b of blocks263.blocks) if (b.maxStateId > max) max = b.maxStateId;
  const table = new Uint16Array(max + 1);
  const resolveName = (raw) => {
    let n = String(raw).replace(/^minecraft:/, '');
    for (let guard = 0; guard < 4; guard++) {
      if (byName.has(n)) return byName.get(n);
      const hit = PREFIXES.find((p) => n.startsWith(p));
      if (!hit) break;
      n = n.slice(hit.length);
    }
    if (NAME_ALIAS[n] !== undefined && byName.has(NAME_ALIAS[n])) return byName.get(NAME_ALIAS[n]);
    if (byName.has(n)) return byName.get(n);
    if (n.startsWith('oak_') && byName.has(n.slice(4))) return byName.get(n.slice(4));
    return -1;
  };
  for (const b of blocks263.blocks) {
    const id = resolveName(b.name);
    const engine = id >= 0 ? id : familyId(b.name);
    const cell = (engine << 4) & 0xffff;
    for (let s = b.minStateId; s <= b.maxStateId; s++) table[s] = cell;
  }
  return table;
}
const stateTable = buildStateTable(blocksData, blocks18);

// ---- compare ----
function diffVerts(a, b) {
  const n = Math.min(a.length, b.length);
  let verts = 0;
  for (let i = 0; i < n; i += 20) {
    let d = false;
    for (let j = 0; j < 20; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
    if (d) verts++;
  }
  if (a.length !== b.length) verts += Math.abs(a.length - b.length) / 20;
  return verts;
}
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 20) {
    for (let j = 0; j < 20; j++) {
      if (a[i + j] !== b[i + j]) {
        return { vert: i / 20, byte: j, js: a[i + j], rust: b[i + j], jsHex: Array.from(a.slice(i, i + 20)), rustHex: Array.from(b.slice(i, i + 20)) };
      }
    }
  }
  return null;
}
function diffQuads(a, b) {
  const n = Math.min(a.length, b.length);
  let quads = 0;
  for (let i = 0; i < n; i += 80) {
    let d = false;
    for (let j = 0; j < 80; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
    if (d) quads++;
  }
  if (a.length !== b.length) quads += Math.abs(a.length - b.length) / 80;
  return quads;
}

let chunksCompared = 0;
let sectionsCompared = 0;
let meshDiffVerts = 0;
let meshDiffQuads = 0;
let visDiff = 0;
let lightDiffValues = 0;
let lightChunks = 0;
let rustMeshMs = 0;
let jsMeshMs = 0;
let rustLightMs = 0;
let jsLightMs = 0;
const bad = [];

for (const { name, world } of worlds) {
  for (const c of world.chunksInOrder()) {
    let anySection = false;
    for (let sy = 0; sy < SECTION_COUNT; sy++) {
      const sec = c.sections[sy];
      if ((sec.nonEmpty | 0) === 0 && (sec.fluids | 0) === 0) continue;
      const sl = buildSlice263(world, c.x, sy, c.z);
      const slice = new SliceWorld263(sl);

      const tjs = performance.now();
      const jm = mesher.buildSection(slice, c.x, sy, c.z);
      jsMeshMs += performance.now() - tjs;

      u16().set(sl.states, statesPtr >> 1);
      u8().set(sl.light, lightPtr);
      u8().set(sl.biomes, biomesPtr);
      const grassGrid = new Uint32Array(400);
      const foliageGrid = new Uint32Array(400);
      const dryGrid = new Uint32Array(400);
      const waterGrid = new Uint32Array(400);
      for (let lz = 0; lz < 20; lz++) {
        for (let lx = 0; lx < 20; lx++) {
          const x = sl.ox + lx;
          const z = sl.oz + lz;
          const b = sl.biomes[lz * 20 + lx];
          const i = lz * 20 + lx;
          grassGrid[i] = grassColor263(b, x, z);
          foliageGrid[i] = foliageColor263(b);
          dryGrid[i] = dryFoliageColor263(b);
          waterGrid[i] = waterColor263(b);
        }
      }
      u32().set(grassGrid, grassPtr >> 2);
      u32().set(foliageGrid, foliagePtr >> 2);
      u32().set(dryGrid, dryPtr >> 2);
      u32().set(waterGrid, waterPtr >> 2);

      const tr = performance.now();
      const rc = ex.mesher26_chunk(
        statesPtr, lightPtr, biomesPtr, grassPtr, foliagePtr, dryPtr, waterPtr,
        sl.ox, sl.oy, sl.oz,
        solidPtr, OUT_VERTS, cutoutPtr, OUT_VERTS, transPtr, OUT_VERTS,
        visPtr, countsPtr,
      );
      rustMeshMs += performance.now() - tr;
      if (rc !== 0) {
        bad.push(`${name} ${c.x},${c.z} sy ${sy}: mesher26_chunk rc=${rc} js=${jm.solid.length}/${jm.cutout.length}/${jm.translucent.length}`);
        continue;
      }
      const counts = new Uint32Array(mem.buffer, countsPtr, 3);
      const rs = new Uint8Array(mem.buffer, solidPtr, counts[0] * 20).slice();
      const rc2 = new Uint8Array(mem.buffer, cutoutPtr, counts[1] * 20).slice();
      const rt = new Uint8Array(mem.buffer, transPtr, counts[2] * 20).slice();
      const rv = new Uint8Array(mem.buffer, visPtr, 6).slice();

      const dv = diffVerts(jm.solid, rs) + diffVerts(jm.cutout, rc2) + diffVerts(jm.translucent, rt);
      const dq = diffQuads(jm.solid, rs) + diffQuads(jm.cutout, rc2) + diffQuads(jm.translucent, rt);
      let vd = 0;
      for (let i = 0; i < 6; i++) if (jm.vis[i] !== rv[i]) vd++;
      meshDiffVerts += dv;
      meshDiffQuads += dq;
      visDiff += vd;
      if (dv || vd) {
        const fdS = firstDiff(jm.solid, rs);
        const fdC = firstDiff(jm.cutout, rc2);
        const fdT = firstDiff(jm.translucent, rt);
        const fd = fdS || fdC || fdT;
        const layerName = fdS ? 'solid' : fdC ? 'cutout' : 'trans';
        bad.push(`${name} ${c.x},${c.z} sy ${sy}: verts=${dv} quads=${dq} vis=${vd} ` +
          `layer=${layerName} lens js=${jm.solid.length}/${jm.cutout.length}/${jm.translucent.length} ` +
          `rust=${rs.length}/${rc2.length}/${rt.length} first=${JSON.stringify(fd)}`);
      }
      sectionsCompared++;
      anySection = true;
    }
    if (!anySection) continue;
    chunksCompared++;

    // Light: map the 26.3 states to the 1.8 ids the JS light pass consumes.
    const sections18 = new Array(24);
    for (let sy = 0; sy < 24; sy++) {
      const src = c.sections[sy];
      const dst = new Uint16Array(4096);
      for (let i = 0; i < 4096; i++) dst[i] = stateTable[src.blocks.get(i)] || 0;
      sections18[sy] = dst;
    }
    const tlj = performance.now();
    const jl = computeLights({ sections: sections18 }, {
      nameForId: (id) => (blocks18[id] && blocks18[id].name) || 'stone',
      filterLight: (id, meta) => filterTable[((id << 4) | meta) & 0xffff],
      emitLight: (id, meta) => emitTable[((id << 4) | meta) & 0xffff],
    });
    jsLightMs += performance.now() - tlj;

    const flat = new Uint16Array(24 * 4096);
    for (let sy = 0; sy < 24; sy++) flat.set(sections18[sy], sy * 4096);
    u16().set(flat, lightStatesPtr >> 1);
    const tlr = performance.now();
    const lrc = ex.light_compute(lightStatesPtr, filterPtr, emitPtr, skyPtr, blkPtr, queuePtr);
    rustLightMs += performance.now() - tlr;
    if (lrc !== 0) {
      bad.push(`${name} ${c.x},${c.z}: light_compute rc=${lrc}`);
      continue;
    }
    const rsky = new Uint8Array(mem.buffer, skyPtr, 24 * 4096);
    const rblk = new Uint8Array(mem.buffer, blkPtr, 24 * 4096);
    let ld = 0;
    for (let i = 0; i < 24 * 4096; i++) {
      if (rsky[i] !== jl.sky[i]) ld++;
      if (rblk[i] !== jl.block[i]) ld++;
    }
    lightDiffValues += ld;
    lightChunks++;
    if (ld) {
      let fi = -1;
      for (let i = 0; i < 24 * 4096; i++) {
        if (rsky[i] !== jl.sky[i] || rblk[i] !== jl.block[i]) { fi = i; break; }
      }
      bad.push(`${name} ${c.x},${c.z}: light values differ=${ld} first=${fi} ` +
        `jsSky=${jl.sky[fi]} rustSky=${rsky[fi]} jsBlk=${jl.block[fi]} rustBlk=${rblk[fi]}`);
    }
  }
}


// ---- 1.8 mesher: every section kind on all real fixture chunks ----
initBlocks(readJson('app/data/blocks.json'), readJson('app/data/blockCollisionShapes.json'));
initBiomes(readJson('app/data/biomes.json'), grass.data, foliage.data);
const store18 = new ModelStore(models, blockstates, atlas);
const mesher18 = new Mesher(null, store18);
setEngineDeps({ blocks: blocks18Defs, resolveState: resolveState18, staticCollisionBoxes });
const inst18 = (await WebAssembly.instantiate(wasmBytes, {})).instance;
const wm18 = new WasmMesh263(inst18.exports, inst18.exports.memory, mesher18);
const fixtures18 = await loadFixtures();
let mesh18Sections = 0;
let mesh18Chunks = 0;
let mesh18DiffVerts = 0;
let mesh18DiffQuads = 0;
let mesh18VisDiff = 0;
let mesh18RustMs = 0;
let mesh18JsMs = 0;
const mesh18Kinds = {
  water: 0, lava: 0, grassTint: 0, leavesTint: 0, plants: 0,
  modelBlocks: 0, fullBlocks: 0, dynamicBlocks: 0,
};
const mesh18KindSections = {
  water: 0, lava: 0, grassTint: 0, leavesTint: 0, plants: 0,
  modelBlocks: 0, fullBlocks: 0, dynamicBlocks: 0,
};
const mesh18Groups = [...new Set(fixtures18.map((f) => f.name))];
for (const groupName of mesh18Groups) {
  const group = fixtures18.filter((f) => f.name === groupName);
  const chunks = new Map(group.map((f) => [f.cx + ',' + f.cz, f]));
  const stateAt = (x, y, z) => {
    if (y < -64 || y > 319) return 0;
    const c = chunks.get((x >> 4) + ',' + (z >> 4));
    if (!c) return 0;
    const sec = c.sections[(y + 64) >> 4];
    if (!sec) return 0;
    return sec[(((y + 64) & 15) << 8) | ((z & 15) << 4) | (x & 15)];
  };
  const biomeAt = (x, z) => {
    const c = chunks.get((x >> 4) + ',' + (z >> 4));
    if (!c) return 1;
    return c.biomes[(z & 15) * 16 + (x & 15)];
  };
  const makeSl = (cx, sy, cz) => {
    const ox = cx * 16 - 2, oy = sy * 16 - 64 - 2, oz = cz * 16 - 2;
    const states = new Uint16Array(8000), light = new Uint8Array(8000).fill(0xf0), biomes = new Uint8Array(400);
    for (let ly = 0; ly < 20; ly++) for (let lz = 0; lz < 20; lz++) for (let lx = 0; lx < 20; lx++) {
      states[ly * 400 + lz * 20 + lx] = stateAt(ox + lx, oy + ly, oz + lz);
    }
    for (let lz = 0; lz < 20; lz++) for (let lx = 0; lx < 20; lx++) biomes[lz * 20 + lx] = biomeAt(ox + lx, oz + lz);
    return { x: cx, y: sy, z: cz, ox, oy, oz, hasSky: true, states, light, biomes, props: null };
  };
  for (const c of group) {
    let anyChunk = false;
    for (let sy = 0; sy < 24; sy++) {
      const src = c.sections[sy];
      let any = false;
      for (let i = 0; i < 4096; i++) if (src && src[i]) { any = true; break; }
      if (!any) continue;
      anyChunk = true;
      const sl = makeSl(c.cx, sy, c.cz);
      const world = new SliceWorld18(sl);
      const seen = { water: false, lava: false, grassTint: false, leavesTint: false, plants: false, modelBlocks: false, fullBlocks: false, dynamicBlocks: false };
      for (let i = 0; i < 4096; i++) {
        const st = src[i];
        if (!st) continue;
        const id = st >> 4, b = blocks18Defs[id];
        if (!b) continue;
        const nm = b.name || '';
        if (nm.includes('water')) { mesh18Kinds.water++; seen.water = true; }
        else if (nm.includes('lava')) { mesh18Kinds.lava++; seen.lava = true; }
        if (nm === 'grass' || nm === 'tallgrass' || nm === 'reeds' || nm === 'double_plant') {
          mesh18Kinds.grassTint++; seen.grassTint = true;
        }
        if (nm === 'leaves' || nm === 'leaves2' || nm === 'vine') { mesh18Kinds.leavesTint++; seen.leavesTint = true; }
        const isPlant = b.material === 'plant' || nm === 'tallgrass' || nm === 'deadbush' || nm === 'sapling'
          || nm === 'yellow_flower' || nm === 'red_flower' || nm === 'brown_mushroom' || nm === 'red_mushroom'
          || nm === 'waterlily' || nm === 'vine' || nm === 'double_plant' || nm === 'reeds'
          || nm === 'pumpkin_stem' || nm === 'melon_stem';
        if (isPlant) { mesh18Kinds.plants++; seen.plants = true; }
        else if (b.boundingBox !== 'block' && !nm.includes('water') && !nm.includes('lava')) {
          mesh18Kinds.modelBlocks++; seen.modelBlocks = true;
        } else if (b.boundingBox === 'block') { mesh18Kinds.fullBlocks++; seen.fullBlocks = true; }
        if (wm18.dynamicMask[st]) { mesh18Kinds.dynamicBlocks++; seen.dynamicBlocks = true; }
      }
      for (const k in seen) if (seen[k]) mesh18KindSections[k]++;
      const tjs = performance.now();
      const jm = mesher18.buildSection(world, c.cx, sy, c.cz);
      mesh18JsMs += performance.now() - tjs;
      mesher18.world = world;
      const trn = performance.now();
      const rm = wm18.build(mesher18, world, c.cx, sy, c.cz);
      mesh18RustMs += performance.now() - trn;
      if (!rm) {
        bad.push(`mesh18 ${groupName} ${c.cx},${c.cz} sy ${sy}: no Rust result (${wm18.stats.error})`);
        continue;
      }
      const layers = [['solid', jm.solid, rm.solid], ['cutout', jm.cutout, rm.cutout], ['trans', jm.translucent, rm.translucent]];
      let dv = 0, dq = 0;
      for (const [ln, a, b] of layers) {
        if (a.length !== b.length) {
          dv += Math.abs(a.length - b.length) / 20;
          if (bad.length < 60) bad.push(`mesh18 ${groupName} ${c.cx},${c.cz} sy ${sy} ${ln}: len js=${a.length} rust=${b.length}`);
        }
        const nn = Math.min(a.length, b.length);
        for (let i = 0; i < nn; i += 20) {
          let d = false;
          for (let j = 0; j < 20; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
          if (d) dv++;
        }
        for (let i = 0; i < nn; i += 80) {
          let d = false;
          for (let j = 0; j < 80; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
          if (d) dq++;
        }
      }
      let vd = 0;
      for (let i = 0; i < 6; i++) if (jm.vis[i] !== rm.vis[i]) vd++;
      mesh18DiffVerts += dv;
      mesh18DiffQuads += dq;
      mesh18VisDiff += vd;
      mesh18Sections++;
      if (dv || vd) {
        if (bad.length < 60) {
          let detail = '';
          for (const [ln, a, b] of layers) {
            const nn = Math.min(a.length, b.length);
            for (let i = 0; i < nn; i += 20) {
              let d = false;
              for (let j = 0; j < 20; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
              if (d) {
                const p = (buf, k) => { const u16 = Array.from(new Uint16Array(buf.buffer, buf.byteOffset + k * 20, 10)); const u8 = Array.from(new Uint8Array(buf.buffer, buf.byteOffset + k * 20, 20)); return { u16, u8 }; };
                detail = ` first ${ln} js=${JSON.stringify(p(a, i / 20))} rust=${JSON.stringify(p(b, i / 20))}`;
                break;
              }
            }
            if (detail) break;
          }
          bad.push(`mesh18 ${groupName} ${c.cx},${c.cz} sy ${sy}: verts=${dv} quads=${dq} vis=${vd}${detail}`);
        }
      }
    }
    if (anyChunk) mesh18Chunks++;
  }
}
if (wm18.stats.builds !== mesh18Sections || wm18.stats.rust !== mesh18Sections)
  bad.push(`mesh18 stats: builds=${wm18.stats.builds} rust=${wm18.stats.rust} expected=${mesh18Sections}`);


// Extra exhaustive sweep: every valid 1.8 block state (all metadata) plus
// fluid level/falling pool scenes, so every non-full model (fences, slabs,
// stairs, torches, doors, rails, ...) and every fluid corner is compared.
let mesh18SweepSections = 0;
let mesh18SweepStates = 0;
let mesh18SweepDiffVerts = 0;
let mesh18SweepDiffQuads = 0;
let mesh18SweepVisDiff = 0;
{
  const sweepLight = new Uint8Array(8000).fill(0xf0);
  const sweepBiomes = new Uint8Array(400);
  for (let i = 0; i < 400; i++) sweepBiomes[i] = [1, 4, 6, 21][i % 4];
  const scx = 123, scz = -45, ssy = 4;
  const sweepCompare = (label, states) => {
    const sl = { x: scx, y: ssy, z: scz, ox: scx * 16 - 2, oy: ssy * 16 - 64 - 2, oz: scz * 16 - 2,
      hasSky: true, states, light: sweepLight, biomes: sweepBiomes, props: null };
    const world = new SliceWorld18(sl);
    const jm = mesher18.buildSection(world, scx, ssy, scz);
    mesher18.world = world;
    const rm = wm18.build(mesher18, world, scx, ssy, scz);
    mesh18SweepSections++;
    if (!rm) {
      bad.push(`mesh18 sweep ${label}: no Rust result (${wm18.stats.error})`);
      return;
    }
    const layers = [['solid', jm.solid, rm.solid], ['cutout', jm.cutout, rm.cutout], ['trans', jm.translucent, rm.translucent]];
    let dv = 0, dq = 0;
    for (const [ln, a, b] of layers) {
      if (a.length !== b.length) {
        dv += Math.abs(a.length - b.length) / 20;
        if (bad.length < 70) bad.push(`mesh18 sweep ${label} ${ln}: len js=${a.length} rust=${b.length}`);
      }
      const nn = Math.min(a.length, b.length);
      for (let i = 0; i < nn; i += 20) {
        let d = false;
        for (let j = 0; j < 20; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
        if (d) dv++;
      }
      for (let i = 0; i < nn; i += 80) {
        let d = false;
        for (let j = 0; j < 80; j++) if (a[i + j] !== b[i + j]) { d = true; break; }
        if (d) dq++;
      }
    }
    let vd = 0;
    for (let i = 0; i < 6; i++) if (jm.vis[i] !== rm.vis[i]) vd++;
    mesh18SweepDiffVerts += dv;
    mesh18SweepDiffQuads += dq;
    mesh18SweepVisDiff += vd;
    if (dv || vd) {
      if (bad.length < 70) bad.push(`mesh18 sweep ${label}: verts=${dv} quads=${dq} vis=${vd}`);
    }
  };
  const cross = [[8, 8, 8], [7, 8, 8], [9, 8, 8], [8, 8, 7], [8, 8, 9], [8, 9, 8], [8, 7, 8]];
  for (let id = 1; id < blocks18Defs.length; id++) {
    if (!blocks18Defs[id]) continue;
    for (let meta = 0; meta < 16; meta++) {
      const state = (id << 4) | meta;
      const states = new Uint16Array(8000);
      for (const [x, y, z] of cross) states[((y + 2) * 400) + ((z + 2) * 20) + (x + 2)] = state;
      sweepCompare(`state ${state.toString(16)}`, states);
      mesh18SweepStates++;
    }
  }
  for (const id of [8, 9, 10, 11]) for (let meta = 0; meta < 9; meta++) {
    const state = (id << 4) | meta;
    const states = new Uint16Array(8000);
    for (const [x, y, z] of [[6, 8, 8], [7, 8, 8], [8, 8, 8], [6, 7, 8], [7, 7, 8], [8, 7, 8], [7, 9, 8]])
      states[((y + 2) * 400) + ((z + 2) * 20) + (x + 2)] = state;
    for (let x = 5; x <= 9; x++) for (let z = 7; z <= 9; z++)
      states[((6 + 2) * 400) + ((z + 2) * 20) + (x + 2)] = (1 << 4);
    sweepCompare(`fluid ${id}/${meta}`, states);
  }
}

const ok = chunksCompared > 0 && meshDiffVerts === 0 && meshDiffQuads === 0
  && visDiff === 0 && lightDiffValues === 0
  && mesh18Sections > 0 && mesh18DiffVerts === 0 && mesh18DiffQuads === 0 && mesh18VisDiff === 0
  && mesh18SweepSections > 0 && mesh18SweepDiffVerts === 0 && mesh18SweepDiffQuads === 0 && mesh18SweepVisDiff === 0
  && bad.length === 0;
const out = {
  chunksCompared,
  sectionsCompared,
  meshDiffVerts,
  meshDiffQuads,
  visDiff,
  lightChunks,
  lightDiffValues,
  rustMeshMsPerChunk: chunksCompared ? +(rustMeshMs / chunksCompared).toFixed(3) : null,
  jsMeshMsPerChunk: chunksCompared ? +(jsMeshMs / chunksCompared).toFixed(3) : null,
  rustLightMsPerChunk: lightChunks ? +(rustLightMs / lightChunks).toFixed(3) : null,
  jsLightMsPerChunk: lightChunks ? +(jsLightMs / lightChunks).toFixed(3) : null,
  mesh18Chunks,
  mesh18Sections,
  mesh18DiffVerts,
  mesh18DiffQuads,
  mesh18VisDiff,
  mesh18RustMsPerSection: mesh18Sections ? +(mesh18RustMs / mesh18Sections).toFixed(3) : null,
  mesh18JsMsPerSection: mesh18Sections ? +(mesh18JsMs / mesh18Sections).toFixed(3) : null,
  mesh18Kinds,
  mesh18KindSections,
  mesh18SweepStates,
  mesh18SweepSections,
  mesh18SweepDiffVerts,
  mesh18SweepDiffQuads,
  mesh18SweepVisDiff,
  mesh18RustBuilds: wm18.stats.rust,
  mesh18Fallbacks: wm18.stats.fallback,
  mesh18DynamicModelsUsed: wm18.stats.dynamic,
  wasmBytes: wasmBytes.length,
  exports: WebAssembly.Module.exports(new WebAssembly.Module(wasmBytes)).length,
  ok,
  failures: bad.slice(0, 40),
};
if (JSON_OUT) {
  console.log(JSON.stringify(out, null, 2));
} else {
  console.log(`mesh-diff: ${chunksCompared} chunks, ${sectionsCompared} sections compared`);
  console.log(`mesh-diff: ${meshDiffVerts} vertices differ, ${meshDiffQuads} quads differ, ${visDiff} vis bytes differ`);
  console.log(`mesh-diff: ${lightChunks} light chunks, ${lightDiffValues} light values differ`);
  console.log(`mesh-diff: mesh ${out.rustMeshMsPerChunk} ms/chunk (Rust) vs ${out.jsMeshMsPerChunk} ms/chunk (JS)`);
  console.log(`mesh-diff: light ${out.rustLightMsPerChunk} ms/chunk (Rust) vs ${out.jsLightMsPerChunk} ms/chunk (JS)`);
  console.log(`mesh-diff: 1.8 mesher ${mesh18Chunks} chunks, ${mesh18Sections} sections compared`);
  console.log(`mesh-diff: 1.8 ${mesh18DiffVerts} vertices differ, ${mesh18DiffQuads} quads differ, ${mesh18VisDiff} vis bytes differ`);
  console.log(`mesh-diff: 1.8 ${out.mesh18RustMsPerSection} ms/section (Rust) vs ${out.mesh18JsMsPerSection} ms/section (JS)`);
  console.log(`mesh-diff: 1.8 sweep ${mesh18SweepStates} states + fluid pools, ${mesh18SweepSections} sections, ${mesh18SweepDiffVerts} vertices / ${mesh18SweepDiffQuads} quads / ${mesh18SweepVisDiff} vis differ`);
  console.log(`mesh-diff: 1.8 kinds blocks ${JSON.stringify(mesh18Kinds)}`);
  console.log(`mesh-diff: 1.8 kinds sections ${JSON.stringify(mesh18KindSections)}`);
  console.log(`mesh-diff: wasm ${out.wasmBytes} bytes, ${out.exports} exports`);
  if (bad.length) console.log(bad.slice(0, 20).join('\n'));
  console.log(ok ? 'PASS' : 'FAIL');
}
process.exit(ok ? 0 : 1);
