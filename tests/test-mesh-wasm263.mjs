// Parity + speed gate for the ported Rust 26.3 section builder
// (k_section_build / k_section_batch_build / k_visgraph_build from
// rustcore's mc_render port of the friend's mc-render crate) against our
// JS Mesher263, on real 26.3 assets and real Java-server oracle chunks.
//
// Run: node tests/test-mesh-wasm263.mjs [--json]
import fs from 'node:fs';
import { decodePng } from '../app/js/util/png.js';
import { Atlas } from '../app/js/render/atlas.js';
import { ModelStore } from '../app/js/render/models.js';
import { initBlocks263, defaultState263 } from '../app/js/world/blocks263.js';
import { initShapes263 } from '../app/js/world/shapes263.js';
import { initRender263 } from '../app/js/world/render263.js';
import { initBiomes263 } from '../app/js/world/biomes263.js';
import { initTint263 } from '../app/js/render/tint263.js';
import { Chunk263, Section263, PalettedContainer263, MIN_Y, SECTION_COUNT, BLOCKS_PER_SECTION, BLOCK_STATE_COUNT, BIOME_COUNT } from '../app/js/world/chunk263.js';
import { World263 } from '../app/js/world/world263.js';
import { Mesher263, buildSlice263, SliceWorld263 } from '../app/js/render/mesher263.js';
import { WasmSection263 } from '../app/js/render/mesh-wasm263.js';

const root = new URL('../', import.meta.url).pathname;
const assets = root + 'tests/fixtures/assets263/';
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const jsonMode = process.argv.includes('--json');

let passed = 0, failed = 0;
const failures = [];
function check(name, cond, detail = '') {
  if (cond) { passed++; return; }
  failed++;
  failures.push(name + (detail ? ': ' + detail : ''));
}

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
const statesData = readJson(root + 'app/data/mc263-states.json');
initBlocks263(readJson(root + 'app/data/mc263-blocks.json'));
initShapes263(readJson(root + 'app/data/mc263-shapes.json'));
initRender263(readJson(root + 'app/data/mc263-render.json'));
initBiomes263(readJson(root + 'app/data/mc263-biomes.json'));
const grassPng = decodePng(fs.readFileSync(assets + 'textures/colormap/grass.png'));
const foliagePng = decodePng(fs.readFileSync(assets + 'textures/colormap/foliage.png'));
initTint263(grassPng.data, foliagePng.data);
const mesher = new Mesher263(store, statesData);

const wasmBytes = fs.readFileSync(root + 'app/mcrs/pkg/mcjs_core.wasm');
const mod = new WebAssembly.Module(wasmBytes);
const inst = new WebAssembly.Instance(mod, {});
const E = inst.exports;
const wasm = new WasmSection263(E, E.memory, mesher, {
  grassPixels: grassPng.data, foliagePixels: foliagePng.data,
});
check('wasm builder instantiates', wasm.ok, wasm.error || '');

// ---- export surface the task asks for ----
check('k_section_build exported', typeof E.k_section_build === 'function');
check('k_section_batch_build exported', typeof E.k_section_batch_build === 'function');
check('k_section_batch_size exported', typeof E.k_section_batch_size === 'function');
check('k_section_offsets exported', typeof E.k_section_offsets === 'function');
check('k_visgraph_build exported', typeof E.k_visgraph_build === 'function' || typeof E.k_vis_build === 'function');

// ---- synthetic scenes: easy first failure detail ----
function meshPair(state) {
  const w = new World263();
  const c = new Chunk263(0, 0);
  w.setChunk(c);
  c.setState(8, 4 * 16 + MIN_Y + 8, 8, state);
  const sl = buildSlice263(w, 0, 4, 0);
  const js = mesher.buildSection(new SliceWorld263(sl), 0, 4, 0);
  const rs = wasm.build(mesher, new SliceWorld263(sl), 0, 4, 0);
  return { js, rs };
}
function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}
const scenes = ['stone', 'glass', 'white_stained_glass', 'water', 'lava', 'oak_leaves',
  'short_grass', 'tall_grass', 'short_dry_grass', 'dandelion', 'redstone_wire', 'oak_slab',
  'grass_block', 'dirt'];
for (const name of scenes) {
  const st = defaultState263(name);
  if (st === undefined) continue;
  try {
    const { js, rs } = meshPair(st);
    for (const layer of ['solid', 'cutout', 'translucent']) {
      const d = firstDiff(js[layer], rs[layer]);
      check(`scene ${name} ${layer} bytes`, d < 0,
        d < 0 ? '' : `diff at ${d}: js ${js[layer][d]} rust ${rs[layer][d]} (len ${js[layer].length} vs ${rs[layer].length})`);
    }
    const dv = firstDiff(js.vis, rs.vis);
    check(`scene ${name} vis`, dv < 0, dv < 0 ? '' : `diff at ${dv}: js ${js.vis[dv]} rust ${rs.vis[dv]}`);
  } catch (e) {
    check(`scene ${name} build`, false, String(e && e.stack || e));
  }
}

// ---- oracle chunks ----
const NAME = process.env.ORACLE_NAME || 'seed42';
const manifest = readJson(root + `tests/fixtures/263-oracle-${NAME}.json`);
const bin = fs.readFileSync(root + `tests/fixtures/263-oracle-${NAME}.bin`);
if (bin.toString('ascii', 0, 8) !== 'MC263OR1') throw new Error('bad oracle magic');
const count = bin.readUInt32LE(8);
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
  }
  world.setChunk(c);
}

let sections = 0, badSections = 0, jsMs = 0, rsMs = 0, jsVerts = 0, rsVerts = 0;
const badDetails = [];
let tablesMs = 0, firstBuildExtra = 0;
// Prepare all slices once? Memory: 818 slices * (20^3*3 bytes) ~ 20 MB, fine;
// but speed measurement wants slice cost excluded. Rebuild slices per build
// for the Rust build (driver reads sl), share the slice object for both.
for (const c of world.chunksInOrder()) {
  for (let sy = 0; sy < SECTION_COUNT; sy++) {
    const sec = c.sections[sy];
    if ((sec.nonEmpty | 0) === 0 && (sec.fluids | 0) === 0) continue;
    const sl = buildSlice263(world, c.x, sy, c.z);
    const sliceJs = new SliceWorld263(sl);
    const sliceRs = new SliceWorld263(sl);
    let t0 = performance.now();
    const js = mesher.buildSection(sliceJs, c.x, sy, c.z);
    jsMs += performance.now() - t0;
    t0 = performance.now();
    const rs = wasm.build(mesher, sliceRs, c.x, sy, c.z);
    const dt = performance.now() - t0;
    rsMs += dt;
    if (!wasm._ready) firstBuildExtra += dt; else tablesMs += wasm.stats.tablesMs;
    sections++;
    jsVerts += (js.solid.length + js.cutout.length + js.translucent.length) / 20;
    rsVerts += (rs.solid.length + rs.cutout.length + rs.translucent.length) / 20;
    let bad = '';
    for (const layer of ['solid', 'cutout', 'translucent']) {
      const d = firstDiff(js[layer], rs[layer]);
      if (d >= 0) {
        bad = `${layer} diff at ${d}: js ${js[layer][d]} rust ${rs[layer][d]} (len ${js[layer].length} vs ${rs[layer].length})`;
        break;
      }
    }
    if (!bad) {
      const dv = firstDiff(js.vis, rs.vis);
      if (dv >= 0) bad = `vis diff at ${dv}: js ${js.vis[dv]} rust ${rs.vis[dv]}`;
    }
    if (bad) {
      badSections++;
      if (badDetails.length < 12) {
        badDetails.push(`chunk ${c.x},${c.z} sy ${sy} (tables=${wasm.stats.tablesMs.toFixed(0)}ms, models=${wasm.stats.models}): ${bad}`);
      }
    }
  }
}

check('oracle sections byte-identical (solid/cutout/translucent/vis)', badSections === 0, `${badSections}/${sections}`);
check('vertex totals equal', jsVerts === rsVerts, `${jsVerts} vs ${rsVerts}`);
if (!jsonMode) {
  for (const line of badDetails) console.log('  DIFF ' + line);
  console.log(`mesh-wasm263: ${sections} sections compared, js ${jsMs.toFixed(1)} ms (${(jsMs / sections).toFixed(3)} ms/section), rust ${rsMs.toFixed(1)} ms (${(rsMs / sections).toFixed(3)} ms/section, tables ${wasm.stats.tablesMs.toFixed(0)} ms once), speedup x${(jsMs / Math.max(0.001, rsMs)).toFixed(2)}`);
  console.log(`mesh-wasm263: ${passed} passed, ${failed} failed`);
}
if (jsonMode) {
  console.log(JSON.stringify({
    sections, badSections, jsMs, rsMs, speedup: jsMs / Math.max(0.001, rsMs),
    jsMsPerSection: jsMs / sections, rsMsPerSection: rsMs / sections,
    tablesMs: wasm.stats.tablesMs, verts: jsVerts, models: wasm.stats.models,
    passed, failed,
  }));
}
if (failed) {
  for (const f of failures.slice(0, 25)) console.log('  FAIL ' + f);
  process.exit(1);
}
